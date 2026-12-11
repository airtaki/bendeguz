import {
  createElevenLabsStt,
  type ElevenLabsSttConfig,
} from "../integrations/elevenlabs-stt";
import { createWhisperStt, type WhisperConfig } from "../integrations/whisper";
import type { AudioFormat } from "./tts";

export const sttEngines = ["whisper", "elevenlabs"] as const;

/** Which speech engine writes down what was said, with its settings. */
export type SttConfig =
  | ({ engine: "whisper" } & WhisperConfig)
  | ({ engine: "elevenlabs" } & ElevenLabsSttConfig);

/**
 * What a speech engine hears: 16-bit signed little-endian PCM, mono, at
 * 16 kHz, the rate both engines work at.
 */
export const sttFormat: AudioFormat = { sampleRate: 16_000 };

/** A speech-to-text engine: a whole recording in, its text out. */
export type SttEngine = {
  name: string;
  /**
   * Writes down what is said in `audio` (in `sttFormat`). Throws if the
   * engine fails or `signal` fires.
   */
  transcribe(
    audio: Uint8Array,
    options?: { signal?: AbortSignal },
  ): Promise<string>;
};

export function createStt(config: SttConfig): SttEngine {
  switch (config.engine) {
    case "whisper":
      return createWhisperStt(config);
    case "elevenlabs":
      return createElevenLabsStt(config);
  }
}

/** Shorter than this is a click of the button, not a question. */
export const minSpeechSeconds = 0.3;
/**
 * Quieter than this (in dB below full scale, in the loudest 20 ms) is the
 * room, not a voice: speech near a microphone is louder by 20 dB or more.
 */
export const silenceDbfs = -50;

/**
 * Whether a recording may hold speech: long and loud enough. Whisper makes
 * up a sentence for silence ("Köszönöm, hogy megnézted!") rather than
 * answering with nothing, so silence never reaches the engine.
 */
export function mayHoldSpeech(audio: Uint8Array): boolean {
  const view = new DataView(audio.buffer, audio.byteOffset, audio.length);
  const count = Math.floor(audio.length / 2);
  if (count < minSpeechSeconds * sttFormat.sampleRate) return false;
  const frame = sttFormat.sampleRate / 50; // 20 ms
  let loudest = 0;
  for (let start = 0; start < count; start += frame) {
    const end = Math.min(start + frame, count);
    let sum = 0;
    for (let i = start; i < end; i++) sum += view.getInt16(i * 2, true) ** 2;
    loudest = Math.max(loudest, Math.sqrt(sum / (end - start)));
  }
  return 20 * Math.log10(loudest / 32768) > silenceDbfs;
}

/**
 * What was said in `audio`, or "" if nothing was: silence is not sent to
 * the engine, and its answer comes back trimmed, on one line.
 */
export async function transcribe(
  engine: SttEngine,
  audio: Uint8Array,
  options: { signal?: AbortSignal } = {},
): Promise<string> {
  if (!mayHoldSpeech(audio)) return "";
  const text = await engine.transcribe(audio, options);
  return text.replace(/\s+/g, " ").trim();
}
