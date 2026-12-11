import type { Session } from "./app";
import type { AgentEvent } from "./llm/agent";
import { createSpeech } from "./voice/speech";
import type { TtsEngine } from "./voice/tts";

export type TurnOptions = {
  /** Gets the agent's events in order; awaited before the next one. */
  onEvent: (event: AgentEvent) => void | Promise<void>;
  /** Reads the answer aloud while it is written; no speech without it. */
  tts?: TtsEngine;
  /** Gets the speech, in order, in the engine's format. */
  onAudio?: (chunk: Uint8Array) => void;
  /** Cancels the turn: the answer, if unfinished, is forgotten. */
  signal?: AbortSignal;
};

/**
 * Answers one question in a session, for every front end that streams: the
 * agent's events go to `onEvent` as they come, the speech (with an engine) to
 * `onAudio`, and the finished turn is archived. Whichever side fails first,
 * the answer or the speech, stops the other, and the turn rejects with its
 * error; so does a cancelled turn.
 */
export async function runTurn(
  { agent, conversation }: Session,
  question: string,
  { onEvent, tts, onAudio, signal }: TurnOptions,
): Promise<void> {
  const failed = new AbortController();
  const stop = signal
    ? AbortSignal.any([signal, failed.signal])
    : failed.signal;
  const speech = tts && createSpeech(tts, { signal: stop });

  const answer = async () => {
    for await (const event of agent.stream(question, { signal: stop })) {
      await onEvent(event);
      speech?.add(event);
      if (event.type === "done") conversation.save(question, event.answer);
    }
  };
  const speak = async () => {
    if (!speech) return;
    for await (const chunk of speech.audio()) onAudio?.(chunk);
  };
  const stopOnError = (e: unknown) => {
    failed.abort(e);
    throw e;
  };

  await Promise.all([answer().catch(stopOnError), speak().catch(stopOnError)]);
}
