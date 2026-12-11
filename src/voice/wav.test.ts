import { describe, expect, it } from "vitest";
import { parseWav, wavHeader } from "./wav";

describe("wavHeader", () => {
  it("describes 16-bit mono PCM at the given rate", () => {
    const header = Buffer.from(wavHeader({ sampleRate: 24_000 }, 48_000));

    expect(header).toHaveLength(44);
    expect(header.toString("ascii", 0, 4)).toBe("RIFF");
    expect(header.readUInt32LE(4)).toBe(36 + 48_000);
    expect(header.toString("ascii", 8, 16)).toBe("WAVEfmt ");
    expect(header.readUInt16LE(20)).toBe(1); // PCM
    expect(header.readUInt16LE(22)).toBe(1); // mono
    expect(header.readUInt32LE(24)).toBe(24_000);
    expect(header.readUInt32LE(28)).toBe(48_000); // bytes a second
    expect(header.readUInt16LE(32)).toBe(2); // bytes a sample
    expect(header.readUInt16LE(34)).toBe(16); // bits a sample
    expect(header.toString("ascii", 36, 40)).toBe("data");
    expect(header.readUInt32LE(40)).toBe(48_000);
  });
});

describe("parseWav", () => {
  it("reads back what wavHeader describes", () => {
    const samples = new Uint8Array([1, 0, 2, 0, 3, 0]);
    const file = new Uint8Array([
      ...wavHeader({ sampleRate: 22_050 }, samples.length),
      ...samples,
    ]);

    const wav = parseWav(file);
    expect(wav).toMatchObject({
      encoding: 1,
      channels: 1,
      sampleRate: 22_050,
      bitsPerSample: 16,
    });
    expect([...wav.data]).toEqual([...samples]);
  });

  it("skips chunks it does not know, padding included", () => {
    const header = Buffer.from(wavHeader({ sampleRate: 16_000 }, 2));
    const list = Buffer.concat([
      Buffer.from("LIST"),
      Buffer.from([3, 0, 0, 0]), // an odd size: one byte of padding follows
      Buffer.from([9, 9, 9, 0]),
    ]);
    const file = Buffer.concat([
      header.subarray(0, 36), // RIFF, WAVE and fmt
      list,
      header.subarray(36), // data
      Buffer.from([7, 0]),
    ]);

    const wav = parseWav(file);
    expect(wav.sampleRate).toBe(16_000);
    expect([...wav.data]).toEqual([7, 0]);
  });

  it("refuses what is not a WAV file", () => {
    expect(() => parseWav(new TextEncoder().encode("<html>"))).toThrow(
      "Not a WAV file",
    );
    const noData = wavHeader({ sampleRate: 22_050 }, 0).subarray(0, 36);
    expect(() => parseWav(noData)).toThrow("A WAV file without format or data");
  });
});
