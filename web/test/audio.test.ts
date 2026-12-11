import { describe, expect, it, vi } from "vitest";
import {
  createPcmDecoder,
  createSpeechPlayer,
  startDelay,
  type AudioOutput,
} from "../public/audio.js";

/** 16-bit little-endian PCM of the given sample values. */
const pcm = (...values: number[]) => {
  const bytes = new Uint8Array(values.length * 2);
  const view = new DataView(bytes.buffer);
  values.forEach((v, i) => view.setInt16(i * 2, v, true));
  return bytes;
};

describe("createPcmDecoder", () => {
  it("turns 16-bit samples into numbers between -1 and 1", () => {
    const samples = createPcmDecoder().decode(pcm(0, 16384, -32768, 32767));
    expect(Array.from(samples)).toEqual([0, 0.5, -1, 32767 / 32768]);
  });

  it("keeps a half sample for the next chunk", () => {
    const decoder = createPcmDecoder();
    const bytes = pcm(1000, -1000, 2000);

    const first = decoder.decode(bytes.subarray(0, 3));
    const second = decoder.decode(bytes.subarray(3));

    expect([...first, ...second].map((s) => s * 32768)).toEqual([
      1000, -1000, 2000,
    ]);
  });

  it("forgets the half sample when reset", () => {
    const decoder = createPcmDecoder();
    decoder.decode(new Uint8Array([1]));
    decoder.reset();
    expect(Array.from(decoder.decode(pcm(-2)))).toEqual([-2 / 32768]);
  });
});

/** An audio output with a clock the test sets, recording what is played. */
const fakeOutput = () => {
  const sources: {
    at: number;
    samples: number;
    stopped: boolean;
    end(): void;
  }[] = [];
  const output = {
    currentTime: 0,
    destination: {},
    createBuffer: (_channels: number, length: number, rate: number) => ({
      duration: length / rate,
      copyToChannel: () => undefined,
    }),
    createBufferSource() {
      const record = {
        at: -1,
        samples: 0,
        stopped: false,
        end: () => node.onended?.(),
      };
      const node = {
        buffer: null as { duration: number } | null,
        onended: null as (() => void) | null,
        connect: () => undefined,
        start(at: number) {
          record.at = at;
          record.samples = Math.round(node.buffer!.duration * 1000);
          sources.push(record);
        },
        stop: () => (record.stopped = true),
      };
      return node;
    },
  };
  return { output: output as unknown as AudioOutput, clock: output, sources };
};

describe("createSpeechPlayer", () => {
  it("plays the chunks one right after the other", () => {
    const { output, sources } = fakeOutput();
    const player = createSpeechPlayer(output);

    player.start(1000);
    player.play(pcm(...Array(500).fill(0))); // half a second
    player.play(pcm(...Array(250).fill(0)));

    expect(sources.map((s) => s.at)).toEqual([startDelay, startDelay + 0.5]);
    expect(player.playing).toBe(true);
  });

  it("starts a chunk that comes late at once", () => {
    const { output, clock, sources } = fakeOutput();
    const player = createSpeechPlayer(output);

    player.start(1000);
    player.play(pcm(...Array(100).fill(0))); // ends at 0.15 s
    clock.currentTime = 2;
    player.play(pcm(...Array(100).fill(0)));

    expect(sources[1].at).toBe(2 + startDelay);
  });

  it("says when the last chunk has finished", () => {
    const { output, sources } = fakeOutput();
    const onIdle = vi.fn();
    const player = createSpeechPlayer(output, { onIdle });

    player.start(1000);
    player.play(pcm(1, 2));
    player.play(pcm(3, 4));
    sources[0].end();
    expect(onIdle).not.toHaveBeenCalled();
    sources[1].end();

    expect(onIdle).toHaveBeenCalledOnce();
    expect(player.playing).toBe(false);
  });

  it("silences what is scheduled ahead, and starts afresh", () => {
    const { output, clock, sources } = fakeOutput();
    const onIdle = vi.fn();
    const player = createSpeechPlayer(output, { onIdle });

    player.start(1000);
    player.play(pcm(...Array(5000).fill(0))); // five seconds ahead
    player.play(new Uint8Array([1])); // a half sample
    player.stop();

    expect(sources[0].stopped).toBe(true);
    expect(player.playing).toBe(false);
    expect(onIdle).not.toHaveBeenCalled();

    clock.currentTime = 1;
    player.start(1000);
    player.play(pcm(7));
    expect(sources[1].at).toBe(1 + startDelay);
  });

  it("plays nothing for an empty chunk", () => {
    const { output, sources } = fakeOutput();
    const player = createSpeechPlayer(output);
    player.start(1000);
    player.play(new Uint8Array([1]));
    expect(sources).toEqual([]);
  });
});
