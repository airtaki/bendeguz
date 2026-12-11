import { describe, expect, it, vi } from "vitest";
import {
  createChunker,
  createDownsampler,
  maxSpeechSeconds,
  speechRate,
  toPcm,
} from "../public/recorder.js";

/** The sample values of 16-bit little-endian PCM. */
const values = (bytes: Uint8Array) => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  return Array.from({ length: bytes.length / 2 }, (_, i) =>
    view.getInt16(i * 2, true),
  );
};

/** `count` samples of a sine wave at `hz`, sampled at `rate`. */
const sine = (count: number, hz: number, rate: number) =>
  Float32Array.from({ length: count }, (_, i) =>
    Math.sin((2 * Math.PI * hz * i) / rate),
  );

describe("toPcm", () => {
  it("turns samples into 16-bit numbers, clipping the loud ones", () => {
    expect(values(toPcm([0, 0.5, -1, 1, 2, -3]))).toEqual([
      0, 16384, -32767, 32767, 32767, -32767,
    ]);
  });
});

describe("createDownsampler", () => {
  it.each([48_000, 44_100, 16_000])(
    "turns a second at %i Hz into a second at 16 kHz",
    (rate) => {
      const out = createDownsampler(rate).push(new Float32Array(rate));
      expect(out.length / 2).toBe(speechRate);
    },
  );

  it("keeps a steady level", () => {
    const out = createDownsampler(48_000).push(new Float32Array(480).fill(0.5));
    expect(new Set(values(out))).toEqual(new Set([16384]));
  });

  it("gives the same samples however the input is cut", () => {
    const input = sine(4410, 440, 44_100);
    const whole = values(createDownsampler(44_100).push(input));

    const downsampler = createDownsampler(44_100);
    const pieces: number[] = [];
    for (let at = 0; at < input.length; at += 128) {
      pieces.push(...values(downsampler.push(input.subarray(at, at + 128))));
    }

    expect(pieces).toEqual(whole);
  });

  it("keeps speech, and weakens what is too high for 16 kHz", () => {
    const loudness = (hz: number) => {
      const out = values(
        createDownsampler(48_000).push(sine(4800, hz, 48_000)),
      );
      return Math.max(...out.map(Math.abs)) / 32767;
    };
    expect(loudness(300)).toBeGreaterThan(0.95);
    expect(loudness(15_000)).toBeLessThan(0.3);
  });
});

describe("createChunker", () => {
  const chunkBytes = (speechRate / 10) * 2;

  it("sends chunks of 100 ms, and the rest when flushed", () => {
    const chunks: Uint8Array[] = [];
    const chunker = createChunker((c) => chunks.push(c), vi.fn());

    chunker.push(new Uint8Array(chunkBytes * 2 + 10));
    expect(chunks.map((c) => c.length)).toEqual([chunkBytes, chunkBytes]);
    chunker.flush();
    expect(chunks.map((c) => c.length)).toEqual([chunkBytes, chunkBytes, 10]);
  });

  it("stops at the longest question, once", () => {
    const chunks: Uint8Array[] = [];
    const onFull = vi.fn();
    const chunker = createChunker((c) => chunks.push(c), onFull);
    const maxBytes = maxSpeechSeconds * speechRate * 2;

    chunker.push(new Uint8Array(maxBytes - 100));
    expect(onFull).not.toHaveBeenCalled();
    chunker.push(new Uint8Array(1000));
    chunker.push(new Uint8Array(1000));
    chunker.flush();

    expect(onFull).toHaveBeenCalledOnce();
    expect(chunks.reduce((n, c) => n + c.length, 0)).toBe(maxBytes);
  });
});
