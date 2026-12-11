import { serveStatic } from "@hono/node-server/serve-static";
import { Hono, type MiddlewareHandler } from "hono";
import { bearerAuth } from "hono/bearer-auth";
import { cors } from "hono/cors";
import { HTTPException } from "hono/http-exception";
import { secureHeaders } from "hono/secure-headers";
import { streamSSE } from "hono/streaming";
import type { UpgradeWebSocket } from "hono/ws";
import { z } from "zod";
import type { Session } from "../app";
import { trace } from "../libs/log.lib";
import { runTurn } from "../turn";
import type { SttEngine } from "../voice/stt";
import type { TtsEngine } from "../voice/tts";
import { clientMessage, maxMessageChars, messageText } from "./protocol";
import type { SessionStore } from "./sessions";
import { createTicketStore } from "./tickets";
import { voiceSocket } from "./voice";

const messageBody = z.object({ text: messageText });

/** Every request on one trace line: method, path, status and time taken. */
const requestLog: MiddlewareHandler = async (c, next) => {
  const start = performance.now();
  await next();
  const ms = Math.round(performance.now() - start);
  trace(`${c.req.method} ${c.req.path} ${c.res.status} ${ms} ms`);
};

/**
 * The HTTP API, without a server: `server.ts` serves it, tests call its
 * `request()`. Everything under /v1 needs the bearer token, but the voice
 * socket, which takes a ticket instead; errors are JSON (`{ error }`) and
 * never show internal details.
 */
export function createApi({
  sessions,
  token,
  corsOrigins = [],
  voice,
  webRoot,
}: {
  sessions: SessionStore;
  token: string;
  /** Web pages on other origins that may call the API; none by default. */
  corsOrigins?: string[];
  /**
   * The voice socket: the server's WebSocket upgrade, the engine that reads
   * the answers aloud (text only without one), and the one that writes down
   * spoken questions (typed ones only without it). No socket without it.
   */
  voice?: {
    upgradeWebSocket: UpgradeWebSocket;
    tts?: TtsEngine;
    stt?: SttEngine;
  };
  /** The web client's folder, served at /; no web client without it. */
  webRoot?: string;
}): Hono {
  const api = new Hono();
  /** Sessions answering right now: one turn at a time each. */
  const busy = new WeakSet<Session>();
  const tickets = createTicketStore();
  const unauthorized = { message: { error: "Unauthorized" } };
  const voicePath = "/v1/voice";

  api.use(requestLog);
  // Before the token check: a browser's preflight request carries no token.
  if (corsOrigins.length > 0) {
    api.use(
      "/v1/*",
      cors({
        origin: corsOrigins,
        allowMethods: ["GET", "POST", "DELETE"],
        allowHeaders: ["Authorization", "Content-Type"],
      }),
    );
  }
  const tokenAuth = bearerAuth({
    token,
    noAuthenticationHeader: unauthorized,
    // Not "Bearer <token>": a malformed request (400), as RFC 6750 says.
    invalidAuthenticationHeader: {
      message: { error: "Malformed Authorization header" },
    },
    invalidToken: unauthorized,
  });
  // The voice socket checks its ticket itself.
  api.use("/v1/*", (c, next) =>
    c.req.path === voicePath ? next() : tokenAuth(c, next),
  );

  api.get("/health", (c) => c.json({ status: "ok" }));

  api.post("/v1/sessions", (c) => {
    const created = sessions.create();
    if (!created) return c.json({ error: "Too many sessions" }, 503);
    return c.json({ sessionId: created.id }, 201);
  });

  api.delete("/v1/sessions/:id", (c) =>
    sessions.delete(c.req.param("id"))
      ? c.body(null, 204)
      : c.json({ error: "Session not found" }, 404),
  );

  /**
   * Sends a message and streams the answer as server-sent events, named as
   * the agent's events: text, tool_call, tool_result, done, or error. If the
   * client goes away, the turn is cancelled and forgotten.
   */
  api.post("/v1/sessions/:id/messages", async (c) => {
    const session = sessions.get(c.req.param("id"));
    if (!session) return c.json({ error: "Session not found" }, 404);
    const body = messageBody.safeParse(await c.req.json().catch(() => null));
    if (!body.success) {
      return c.json(
        {
          error: `Expected JSON: {"text": "…"}, 1–${maxMessageChars} characters`,
        },
        400,
      );
    }
    if (busy.has(session)) {
      return c.json({ error: "This session is still answering" }, 409);
    }

    const { text } = body.data;
    const cancel = new AbortController();
    busy.add(session);
    return streamSSE(c, async (stream) => {
      stream.onAbort(() => cancel.abort());
      try {
        await runTurn(session, text, {
          onEvent: ({ type, ...data }) =>
            stream.writeSSE({ event: type, data: JSON.stringify(data) }),
          signal: cancel.signal,
        });
      } catch (e) {
        if (cancel.signal.aborted) {
          trace("The client went away: answer cancelled.");
        } else {
          trace(`Error: ${(e as Error).stack ?? e}`);
          await stream.writeSSE({
            event: "error",
            data: JSON.stringify({ message: clientMessage(e) }),
          });
        }
      } finally {
        busy.delete(session);
      }
    });
  });

  if (voice) {
    /**
     * A ticket to open the session's voice socket, within 30 seconds, and
     * whether the socket takes spoken questions too.
     */
    api.post("/v1/sessions/:id/voice", (c) => {
      const id = c.req.param("id");
      if (!sessions.get(id)) return c.json({ error: "Session not found" }, 404);
      return c.json({ ticket: tickets.issue(id), listen: !!voice.stt }, 201);
    });

    /**
     * The voice socket of the session the ticket was issued for: questions
     * in, the answer's events and speech out. See voiceSocket.
     */
    api.get(voicePath, async (c, next) => {
      if (c.req.header("Upgrade")?.toLowerCase() !== "websocket") {
        return c.json({ error: "Expected a WebSocket upgrade" }, 426);
      }
      const id = tickets.redeem(c.req.query("ticket") ?? "");
      if (!id) return c.json({ error: "Unauthorized" }, 401);
      if (!sessions.get(id)) {
        return c.json({ error: "Session not found" }, 404);
      }
      const upgrade = voice.upgradeWebSocket(() =>
        voiceSocket({
          findSession: () => sessions.get(id),
          tts: voice.tts,
          stt: voice.stt,
          busy,
        }),
      );
      return (await upgrade(c, next)) ?? c.body(null, 500);
    });
  }

  if (webRoot) {
    /**
     * The web client: anyone may load it, only the token makes it work. Its
     * scripts, styles and connections come from this origin only, and no
     * other page may frame it.
     */
    const pageHeaders = secureHeaders({
      contentSecurityPolicy: {
        defaultSrc: ["'self'"],
        connectSrc: ["'self'"],
        objectSrc: ["'none'"],
        baseUri: ["'none'"],
        formAction: ["'none'"],
        frameAncestors: ["'none'"],
      },
      referrerPolicy: "no-referrer",
    });
    api.use("*", async (c, next) => {
      if (c.req.path === "/health" || c.req.path.startsWith("/v1/")) {
        return next();
      }
      await pageHeaders(c, next);
      // Always checked again: a new version is used at the next load.
      if (c.res.ok) c.header("Cache-Control", "no-cache");
    });
    api.get("*", serveStatic({ root: webRoot }));
  }

  api.notFound((c) => c.json({ error: "Not found" }, 404));
  api.onError((e, c) => {
    if (e instanceof HTTPException) return e.getResponse();
    trace(`Error: ${e.stack ?? e.message}`);
    return c.json({ error: "Internal error" }, 500);
  });

  return api;
}
