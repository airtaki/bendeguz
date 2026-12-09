import { Hono, type MiddlewareHandler } from "hono";
import { bearerAuth } from "hono/bearer-auth";
import { cors } from "hono/cors";
import { HTTPException } from "hono/http-exception";
import { streamSSE } from "hono/streaming";
import { z } from "zod";
import type { Session } from "../app";
import { trace } from "../libs/log.lib";
import { SafetyBlockError } from "../llm/client";
import type { SessionStore } from "./sessions";

export const maxMessageChars = 4000;

const messageBody = z.object({
  text: z.string().trim().min(1).max(maxMessageChars),
});

/**
 * What the client is told when an answer fails. A safety block's message
 * tells the user what to do; anything else may hold internal details
 * (addresses, paths), so it goes to the trace only.
 */
const clientMessage = (e: unknown) =>
  e instanceof SafetyBlockError
    ? e.message
    : "The answer failed; the server's log has the details.";

/** Every request on one trace line: method, path, status and time taken. */
const requestLog: MiddlewareHandler = async (c, next) => {
  const start = performance.now();
  await next();
  const ms = Math.round(performance.now() - start);
  trace(`${c.req.method} ${c.req.path} ${c.res.status} ${ms} ms`);
};

/**
 * The HTTP API, without a server: `server.ts` serves it, tests call its
 * `request()`. Everything under /v1 needs the bearer token; errors are JSON
 * (`{ error }`) and never show internal details.
 */
export function createApi({
  sessions,
  token,
  corsOrigins = [],
}: {
  sessions: SessionStore;
  token: string;
  /** Web pages on other origins that may call the API; none by default. */
  corsOrigins?: string[];
}): Hono {
  const api = new Hono();
  /** Sessions answering right now: one turn at a time each. */
  const busy = new WeakSet<Session>();
  const unauthorized = { message: { error: "Unauthorized" } };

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
  api.use(
    "/v1/*",
    bearerAuth({
      token,
      noAuthenticationHeader: unauthorized,
      // Not "Bearer <token>": a malformed request (400), as RFC 6750 says.
      invalidAuthenticationHeader: {
        message: { error: "Malformed Authorization header" },
      },
      invalidToken: unauthorized,
    }),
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
        for await (const event of session.agent.stream(text, {
          signal: cancel.signal,
        })) {
          const { type, ...data } = event;
          await stream.writeSSE({ event: type, data: JSON.stringify(data) });
          if (event.type === "done") {
            session.conversation.save(text, event.answer);
          }
        }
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

  api.notFound((c) => c.json({ error: "Not found" }, 404));
  api.onError((e, c) => {
    if (e instanceof HTTPException) return e.getResponse();
    trace(`Error: ${e.stack ?? e.message}`);
    return c.json({ error: "Internal error" }, 500);
  });

  return api;
}
