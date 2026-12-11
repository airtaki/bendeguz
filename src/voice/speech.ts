import { trace } from "../libs/log.lib";
import { createQueue, type AsyncQueue } from "../libs/queue.lib";
import type { AgentEvent } from "../llm/agent";
import { createSentenceChunker } from "./sentences";
import type { TtsEngine } from "./tts";

/** One answer read aloud as the agent writes it. */
export type Speech = {
  /**
   * Takes the agent's events in order: text is spoken sentence by sentence,
   * a tool call first finishes what was said before it, `done` ends the
   * speech.
   */
  add(event: AgentEvent): void;
  /** The audio of everything said, in order, in the engine's format. */
  audio(): AsyncGenerator<Uint8Array>;
};

/**
 * Reads an agent's answer aloud while it is being written. The text is cut
 * into sentences, and each stretch of speech (the text between two tool
 * calls, such as "Megnézem." before one) goes to the engine as one stream:
 * what the model says before a tool call is heard while the tool runs. The
 * audio comes out stretch by stretch, so it is always in order. `signal`
 * cancels the speech; the audio then throws.
 */
export function createSpeech(
  engine: TtsEngine,
  { signal }: { signal?: AbortSignal } = {},
): Speech {
  const created = performance.now();
  const chunker = createSentenceChunker();
  const stretches = createQueue<AsyncQueue<string>>();
  let stretch: AsyncQueue<string> | undefined;

  const say = (sentences: string[]) => {
    for (const sentence of sentences) {
      if (!stretch) {
        stretch = createQueue();
        stretches.push(stretch);
      }
      stretch.push(sentence);
    }
  };
  const endStretch = () => {
    say(chunker.flush());
    stretch?.end();
    stretch = undefined;
  };

  signal?.addEventListener(
    "abort",
    () => {
      stretch?.fail(signal.reason);
      stretches.fail(signal.reason);
    },
    { once: true },
  );

  return {
    add(event) {
      if (event.type === "text") say(chunker.push(event.text));
      else if (event.type === "tool_call") endStretch();
      else if (event.type === "done") {
        endStretch();
        stretches.end();
      }
    },
    async *audio() {
      let firstAudio: number | undefined;
      let bytes = 0;
      for await (const sentences of stretches) {
        for await (const chunk of engine.synthesize(sentences, { signal })) {
          firstAudio ??= performance.now();
          bytes += chunk.length;
          yield chunk;
        }
      }
      const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
      trace(
        firstAudio === undefined
          ? "Speech: nothing to say"
          : `Speech: first audio after ${seconds(firstAudio - created)}, ` +
              `${seconds((bytes / 2 / engine.format.sampleRate) * 1000)} of audio`,
      );
    },
  };
}
