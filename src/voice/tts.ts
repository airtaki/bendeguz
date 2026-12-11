import {
  createElevenLabsTts,
  type ElevenLabsConfig,
} from "../integrations/elevenlabs";
import { createPiperTts, type PiperConfig } from "../integrations/piper";

export const ttsEngines = ["elevenlabs", "piper"] as const;

/** Which speech engine reads the answers aloud, with its settings. */
export type TtsConfig =
  | ({ engine: "elevenlabs" } & ElevenLabsConfig)
  | ({ engine: "piper" } & PiperConfig);

/** Raw audio: 16-bit signed little-endian PCM, mono, at this sample rate. */
export type AudioFormat = { sampleRate: number };

/** A text-to-speech engine: sentences in, audio out, both streamed. */
export type TtsEngine = {
  name: string;
  /** The format of all the audio it yields. */
  format: AudioFormat;
  /**
   * Reads the sentences aloud as they arrive, and yields the audio as it is
   * made, in order. Ends once the sentences have ended and all their audio
   * is out; throws if the engine fails or `signal` fires.
   */
  synthesize(
    sentences: AsyncIterable<string>,
    options?: { signal?: AbortSignal },
  ): AsyncGenerator<Uint8Array>;
};

export function createTts(config: TtsConfig): TtsEngine {
  switch (config.engine) {
    case "elevenlabs":
      return createElevenLabsTts(config);
    case "piper":
      return createPiperTts(config);
  }
}
