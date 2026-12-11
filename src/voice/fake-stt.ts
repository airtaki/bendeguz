// A stand-in for a speech recognition engine, and audio for it, for tests.

import { sttFormat, type SttEngine } from "./stt";

/**
 * An engine that hears `text`, or fails with it if it is an Error; it
 * records what it was given. With `gated`, it waits until released, or
 * fails when cancelled.
 */
export function fakeStt(text: string | Error, { gated = false } = {}) {
  const recordings: Uint8Array[] = [];
  const signals: AbortSignal[] = [];
  let release!: () => void;
  const gate = gated
    ? new Promise<void>((resolve) => (release = resolve))
    : Promise.resolve();
  const engine: SttEngine = {
    name: "fake",
    async transcribe(audio, { signal } = {}) {
      recordings.push(audio);
      if (signal) signals.push(signal);
      await new Promise<void>((resolve, reject) => {
        void gate.then(resolve);
        signal?.addEventListener("abort", () => reject(signal.reason));
      });
      if (text instanceof Error) throw text;
      return text;
    },
  };
  return { engine, recordings, signals, release };
}

/**
 * `seconds` of a 220 Hz tone loud enough to pass the silence check, in
 * `sttFormat`; `amplitude` 0 makes it silence.
 */
export function tone(seconds: number, amplitude = 8000): Uint8Array {
  const count = Math.round(seconds * sttFormat.sampleRate);
  const audio = new Uint8Array(count * 2);
  const view = new DataView(audio.buffer);
  for (let i = 0; i < count; i++) {
    const t = i / sttFormat.sampleRate;
    view.setInt16(i * 2, amplitude * Math.sin(2 * Math.PI * 220 * t), true);
  }
  return audio;
}
