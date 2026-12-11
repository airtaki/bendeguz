import { describe, expect, it, vi } from "vitest";
import {
  mayHoldSpeech,
  silenceDbfs,
  sttFormat,
  transcribe,
  type SttEngine,
} from "./stt";

/** `seconds` of 16 kHz PCM: a 200 Hz tone at `dbfs`, or silence. */
const pcm = (seconds: number, dbfs?: number) => {
  const count = Math.round(seconds * sttFormat.sampleRate);
  const view = new DataView(new ArrayBuffer(count * 2));
  const amplitude = dbfs === undefined ? 0 : 32767 * 10 ** (dbfs / 20);
  for (let i = 0; i < count; i++) {
    const t = i / sttFormat.sampleRate;
    view.setInt16(
      i * 2,
      Math.round(amplitude * Math.sin(2 * Math.PI * 200 * t)),
      true,
    );
  }
  return new Uint8Array(view.buffer);
};

const engine = (text = " Kapcsold fel\n a lámpát. ") => {
  const transcribe = vi.fn<SttEngine["transcribe"]>(async () => text);
  return { name: "fake", transcribe } satisfies SttEngine;
};

describe("mayHoldSpeech", () => {
  it("hears a voice-loud second", () => {
    expect(mayHoldSpeech(pcm(1, -20))).toBe(true);
  });

  it("does not hear silence, or the room", () => {
    expect(mayHoldSpeech(pcm(1))).toBe(false);
    expect(mayHoldSpeech(pcm(1, silenceDbfs - 6))).toBe(false);
  });

  it("does not take a click of the button for a question", () => {
    expect(mayHoldSpeech(pcm(0.2, -20))).toBe(false);
  });

  it("hears a short word in a long, quiet recording", () => {
    const audio = new Uint8Array([...pcm(2), ...pcm(0.1, -25), ...pcm(1)]);
    expect(mayHoldSpeech(audio)).toBe(true);
  });

  it("copes with a recording that ends in half a sample", () => {
    const audio = pcm(1, -20);
    expect(mayHoldSpeech(audio.subarray(1))).toBe(true);
  });
});

describe("transcribe", () => {
  it("passes speech to the engine, and returns its text on one line", async () => {
    const stt = engine();
    const audio = pcm(1, -20);
    const signal = new AbortController().signal;
    expect(await transcribe(stt, audio, { signal })).toBe(
      "Kapcsold fel a lámpát.",
    );
    expect(stt.transcribe).toHaveBeenCalledWith(audio, { signal });
  });

  it("returns nothing for silence, without asking the engine", async () => {
    const stt = engine();
    expect(await transcribe(stt, pcm(1))).toBe("");
    expect(stt.transcribe).not.toHaveBeenCalled();
  });

  it("returns nothing if the engine heard nothing", async () => {
    expect(await transcribe(engine("  "), pcm(1, -20))).toBe("");
  });
});
