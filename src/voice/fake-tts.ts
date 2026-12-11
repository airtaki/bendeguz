// A stand-in for a speech engine, for tests only.

import type { TtsEngine } from "./tts";

/**
 * An engine whose "audio" is the text it reads, a sentence and a "|" at a
 * time; it fails on the sentence `failOn`, and records the sentences it got.
 */
export function textTts({ failOn }: { failOn?: string } = {}) {
  const sentences: string[] = [];
  const engine: TtsEngine = {
    name: "fake",
    format: { sampleRate: 24_000 },
    async *synthesize(input, { signal } = {}) {
      for await (const sentence of input) {
        signal?.throwIfAborted();
        if (sentence === failOn) throw new Error(`Cannot say: ${sentence}`);
        sentences.push(sentence);
        yield new TextEncoder().encode(`${sentence}|`);
      }
    },
  };
  return { engine, sentences };
}

/** The text of `textTts`'s audio. */
export const heard = (chunks: Uint8Array[]) =>
  chunks.map((chunk) => new TextDecoder().decode(chunk)).join("");
