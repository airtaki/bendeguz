import type { WSContext, WSEvents } from "hono/ws";
import { z } from "zod";
import type { Session } from "../app";
import { trace } from "../libs/log.lib";
import type { AgentEvent } from "../llm/agent";
import { runTurn } from "../turn";
import type { TtsEngine } from "../voice/tts";
import { clientMessage, messageText } from "./protocol";

/** What the client sends, as JSON text. */
const clientMessages = z.discriminatedUnion("type", [
  z.object({ type: z.literal("message"), text: messageText }),
  z.object({ type: z.literal("cancel") }),
]);

/**
 * What the server sends, as JSON text, besides the speech's binary frames:
 * the agent's events (as in the SSE stream), and around the speech
 * `audio_start` (its format) and `audio_end`.
 */
export type ServerMessage =
  | AgentEvent
  | { type: "audio_start"; sampleRate: number }
  | { type: "audio_end" }
  | { type: "cancelled" }
  | { type: "error"; message: string };

/** WebSocket close code for a message against the protocol. */
export const policyViolation = 1008;
/** WebSocket close code once the session has ended, like HTTP's 404. */
export const sessionEnded = 4404;

/**
 * One session's voice socket. A message starts a turn: with an engine, the
 * turn opens with `audio_start` and ends with `audio_end`, after `done`;
 * without one, it ends with `done`. A failed turn ends with `error`, a
 * cancelled one with `cancelled`. A message the protocol does not allow
 * (not JSON, unknown, or a second question while one is answered) closes the
 * socket; so does the client going away, which cancels the turn. Every
 * message counts as using the session, so an open socket keeps it alive;
 * one that stays silent past the session's idle time finds it ended.
 */
export function voiceSocket({
  findSession,
  tts,
  busy,
}: {
  /** Looks the session up, which counts as using it; undefined once ended. */
  findSession: () => Session | undefined;
  tts?: TtsEngine;
  /** Sessions answering right now, shared with the other routes. */
  busy: WeakSet<Session>;
}): WSEvents {
  let turn: AbortController | undefined;

  const answer = async (ws: WSContext, session: Session, question: string) => {
    const cancel = new AbortController();
    turn = cancel;
    busy.add(session);
    const send = (message: ServerMessage) => {
      if (ws.readyState === 1) ws.send(JSON.stringify(message));
    };
    try {
      if (tts) send({ type: "audio_start", sampleRate: tts.format.sampleRate });
      await runTurn(session, question, {
        onEvent: send,
        tts,
        // A copy: a frame needs an ArrayBuffer of its own.
        onAudio: (chunk) => ws.readyState === 1 && ws.send(chunk.slice()),
        signal: cancel.signal,
      });
      if (tts) send({ type: "audio_end" });
    } catch (e) {
      if (cancel.signal.aborted) {
        trace("Voice: answer cancelled.");
        send({ type: "cancelled" });
      } else {
        trace(`Error: ${(e as Error).stack ?? e}`);
        send({ type: "error", message: clientMessage(e) });
      }
    } finally {
      busy.delete(session);
      turn = undefined;
    }
  };

  return {
    onMessage(event, ws) {
      const message =
        typeof event.data === "string"
          ? clientMessages.safeParse(parseJson(event.data))
          : undefined;
      if (!message?.success) {
        ws.close(policyViolation, "Expected JSON: a message or a cancel");
        return;
      }
      if (message.data.type === "cancel") {
        turn?.abort();
        return;
      }
      const session = findSession();
      if (!session) {
        ws.close(sessionEnded, "Session not found");
        return;
      }
      if (busy.has(session)) {
        ws.close(policyViolation, "This session is still answering");
        return;
      }
      void answer(ws, session, message.data.text);
    },
    onClose() {
      turn?.abort();
    },
  };
}

const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};
