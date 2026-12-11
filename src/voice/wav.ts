import type { AudioFormat } from "./tts";

/**
 * The 44-byte header of a WAV file holding `dataBytes` of 16-bit mono PCM:
 * written before the audio, it makes a file any player opens.
 */
export function wavHeader({ sampleRate }: AudioFormat, dataBytes: number) {
  const header = new DataView(new ArrayBuffer(44));
  const text = (offset: number, value: string) =>
    [...value].forEach((c, i) => header.setUint8(offset + i, c.charCodeAt(0)));
  const channels = 1;
  const bytesPerSample = 2;

  text(0, "RIFF");
  header.setUint32(4, 36 + dataBytes, true);
  text(8, "WAVE");
  text(12, "fmt ");
  header.setUint32(16, 16, true); // size of the fmt chunk
  header.setUint16(20, 1, true); // PCM
  header.setUint16(22, channels, true);
  header.setUint32(24, sampleRate, true);
  header.setUint32(28, sampleRate * channels * bytesPerSample, true);
  header.setUint16(32, channels * bytesPerSample, true);
  header.setUint16(34, bytesPerSample * 8, true);
  text(36, "data");
  header.setUint32(40, dataBytes, true);
  return new Uint8Array(header.buffer);
}

/** What a WAV file holds: its format and its raw samples. */
export type Wav = {
  /** 1 is uncompressed PCM. */
  encoding: number;
  channels: number;
  sampleRate: number;
  bitsPerSample: number;
  /** The samples, without the header. */
  data: Uint8Array;
};

/**
 * Reads a WAV file: walks its chunks to the format and the data, rather than
 * assuming the usual 44-byte header. Throws if it is not a WAV file.
 */
export function parseWav(bytes: Uint8Array): Wav {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const text = (offset: number) =>
    String.fromCharCode(...bytes.subarray(offset, offset + 4));
  if (bytes.length < 12 || text(0) !== "RIFF" || text(8) !== "WAVE") {
    throw new Error("Not a WAV file");
  }

  let format: Omit<Wav, "data"> | undefined;
  for (let offset = 12; offset + 8 <= bytes.length;) {
    const id = text(offset);
    const size = view.getUint32(offset + 4, true);
    const body = offset + 8;
    if (id === "fmt " && size >= 16) {
      format = {
        encoding: view.getUint16(body, true),
        channels: view.getUint16(body + 2, true),
        sampleRate: view.getUint32(body + 4, true),
        bitsPerSample: view.getUint16(body + 14, true),
      };
    } else if (id === "data" && format) {
      return { ...format, data: bytes.subarray(body, body + size) };
    }
    offset = body + size + (size % 2); // chunks are padded to even sizes
  }
  throw new Error("A WAV file without format or data");
}
