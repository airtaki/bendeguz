import type { WSContext, WSEvents } from "hono/ws";
import { z } from "zod";
import type { Session } from "../app";
import { trace } from "../libs/log.lib";
import type { AgentEvent } from "../llm/agent";
import { runTurn } from "../turn";
import { sttFormat, transcribe, type SttEngine } from "../voice/stt";
import type { TtsEngine } from "../voice/tts";
import { clientMessage, maxMessageChars, messageText } from "./protocol";

/** What the client sends, as JSON text, besides a recording's binary frames. */
const clientMessages = z.discriminatedUnion("type", [
  z.object({ type: z.literal("message"), text: messageText }),
  z.object({ type: z.literal("cancel") }),
  z.object({
    type: z.literal("speech_start"),
    sampleRate: z.literal(sttFormat.sampleRate),
  }),
  z.object({ type: z.literal("speech_end") }),
]);

/**
 * What the server sends, as JSON text, besides the speech's binary frames:
 * the agent's events (as in the SSE stream), around the speech
 * `audio_start` (its format) and `audio_end`, and for a spoken question
 * `transcript`, what was heard.
 */
export type ServerMessage =
  | AgentEvent
  | { type: "transcript"; text: string }
  | { type: "audio_start"; sampleRate: number }
  | { type: "audio_end" }
  | { type: "cancelled" }
  | { type: "error"; message: string };

/** WebSocket close code for a message against the protocol. */
export const policyViolation = 1008;
/** WebSocket close code once the session has ended, like HTTP's 404. */
export const sessionEnded = 4404;

/** The longest spoken question, as the web client records it. */
export const maxSpeechSeconds = 30;
const maxSpeechBytes = maxSpeechSeconds * sttFormat.sampleRate * 2;

/**
 * One session's voice socket. A message starts a turn: with an engine, the
 * turn opens with `audio_start` and ends with `audio_end`, after `done`;
 * without one, it ends with `done`. A failed turn ends with `error`, a
 * cancelled one with `cancelled`.
 *
 * With a speech engine, a question may be spoken too: `speech_start`, the
 * recording in binary frames (16-bit mono PCM at 16 kHz), `speech_end`.
 * What was heard comes back as `transcript`, then the turn as for a typed
 * question; an empty transcript (silence, or nothing understood) ends it.
 * A spoken question may follow a cancel at once: it waits for the
 * cancelled turn to wind down.
 *
 * A message the protocol does not allow (not JSON, unknown, audio outside a
 * recording, a recording too long, or a second question while one is
 * answered) closes the socket; so does the client going away, which cancels
 * the turn. Every message counts as using the session, so an open socket
 * keeps it alive; one that stays silent past the session's idle time finds
 * it ended.
 */
export function voiceSocket({
  findSession,
  tts,
  stt,
  busy,
}: {
  /** Looks the session up, which counts as using it; undefined once ended. */
  findSession: () => Session | undefined;
  tts?: TtsEngine;
  stt?: SttEngine;
  /** Sessions answering right now, shared with the other routes. */
  busy: WeakSet<Session>;
}): WSEvents {
  /** The turn in progress: cancelled with `cancel`, done when it settles. */
  let turn: { cancel: AbortController; done: Promise<void> } | undefined;
  /** The spoken question being recorded. */
  let recording: { chunks: Uint8Array[]; bytes: number } | undefined;

  /** Runs a turn: `work` with a signal, then the turn's end messages. */
  const start = (
    ws: WSContext,
    session: Session,
    work: (
      signal: AbortSignal,
      send: (m: ServerMessage) => void,
    ) => Promise<void>,
  ) => {
    const cancel = new AbortController();
    busy.add(session);
    const send = (message: ServerMessage) => {
      if (ws.readyState === 1) ws.send(JSON.stringify(message));
    };
    const done = (async () => {
      try {
        await work(cancel.signal, send);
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
        if (turn?.cancel === cancel) turn = undefined;
      }
    })();
    turn = { cancel, done };
  };

  /** Answers `question`, read aloud if there is an engine. */
  const answer = async (
    session: Session,
    question: string,
    signal: AbortSignal,
    send: (m: ServerMessage) => void,
    ws: WSContext,
  ) => {
    if (tts) send({ type: "audio_start", sampleRate: tts.format.sampleRate });
    await runTurn(session, question, {
      onEvent: send,
      tts,
      // A copy: a frame needs an ArrayBuffer of its own.
      onAudio: (chunk) => ws.readyState === 1 && ws.send(chunk.slice()),
      signal,
    });
    if (tts) send({ type: "audio_end" });
  };

  /** The session, if it still lives and is free; closes the socket if not. */
  const freeSession = (ws: WSContext): Session | undefined => {
    const session = findSession();
    if (!session) {
      ws.close(sessionEnded, "Session not found");
      return undefined;
    }
    if (busy.has(session)) {
      ws.close(policyViolation, "This session is still answering");
      return undefined;
    }
    return session;
  };

  const onSpeechEnd = async (ws: WSContext, audio: Uint8Array) => {
    // A spoken question may interrupt an answer: the client cancels it
    // first, and it has to wind down before the next turn.
    if (turn) {
      if (!turn.cancel.signal.aborted) {
        ws.close(policyViolation, "This session is still answering");
        return;
      }
      await turn.done;
    }
    const session = freeSession(ws);
    if (!session) return;
    start(ws, session, async (signal, send) => {
      const started = performance.now();
      const heard = (await transcribe(stt!, audio, { signal })).slice(
        0,
        maxMessageChars,
      );
      const ms = Math.round(performance.now() - started);
      trace(
        `Voice: ${heard ? "heard a question" : "heard nothing"} in ${ms} ms`,
      );
      send({ type: "transcript", text: heard });
      if (heard) await answer(session, heard, signal, send, ws);
    });
  };

  return {
    onMessage(event, ws) {
      if (typeof event.data !== "string") {
        if (!recording) {
          ws.close(policyViolation, "Audio is only expected while recording");
          return;
        }
        const chunk = toBytes(event.data);
        recording.bytes += chunk.length;
        if (recording.bytes > maxSpeechBytes) {
          recording = undefined;
          ws.close(
            policyViolation,
            `A question may be spoken for ${maxSpeechSeconds} seconds`,
          );
          return;
        }
        recording.chunks.push(chunk);
        return;
      }
      const message = clientMessages.safeParse(parseJson(event.data));
      if (!message.success) {
        ws.close(
          policyViolation,
          "Expected JSON: a message, a cancel or a recording",
        );
        return;
      }
      switch (message.data.type) {
        case "cancel":
          turn?.cancel.abort();
          recording = undefined;
          return;
        case "speech_start":
          if (!stt) {
            ws.close(policyViolation, "This server cannot hear");
            return;
          }
          if (recording) {
            ws.close(policyViolation, "Already recording");
            return;
          }
          recording = { chunks: [], bytes: 0 };
          return;
        case "speech_end": {
          if (!recording) {
            ws.close(policyViolation, "Not recording");
            return;
          }
          const audio = concat(recording.chunks, recording.bytes);
          recording = undefined;
          void onSpeechEnd(ws, audio);
          return;
        }
        case "message": {
          if (turn) {
            ws.close(policyViolation, "This session is still answering");
            return;
          }
          const session = freeSession(ws);
          if (!session) return;
          const question = message.data.text;
          start(ws, session, (signal, send) =>
            answer(session, question, signal, send, ws),
          );
          return;
        }
      }
    },
    onClose() {
      turn?.cancel.abort();
      recording = undefined;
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

/** A binary frame's bytes: the Node adapter hands over an ArrayBuffer. */
const toBytes = (data: unknown): Uint8Array =>
  data instanceof Uint8Array ? data : new Uint8Array(data as ArrayBuffer);

const concat = (
  chunks: Uint8Array[],
  bytes = chunks.reduce((n, c) => n + c.length, 0),
): Uint8Array => {
  const all = new Uint8Array(bytes);
  let at = 0;
  for (const chunk of chunks) {
    all.set(chunk, at);
    at += chunk.length;
  }
  return all;
};
