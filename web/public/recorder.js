// @ts-check

// Records a spoken question from the microphone for the voice socket:
// 16-bit mono PCM at 16 kHz, in chunks of about 100 ms, while it is spoken.

/** What the server's speech engines hear. */
export const speechRate = 16_000;
/** The longest question, as the server allows it. */
export const maxSpeechSeconds = 30;
/** Samples in a chunk sent on: 100 ms. */
const chunkSamples = speechRate / 10;

/**
 * Turns the microphone's samples (between -1 and 1, at `fromRate`) into
 * 16-bit little-endian PCM at `speechRate`. Each output sample is the mean
 * of the input samples it covers, which also filters out most of what is
 * too high for the lower rate. Samples left over wait for the next chunk.
 * @param {number} fromRate
 */
export function createDownsampler(fromRate) {
  const step = fromRate / speechRate;
  /** @type {number[]} */
  let pending = [];
  /** Where `pending` starts in the whole input. */
  let offset = 0;
  /** Output samples made so far: the next covers input from produced × step. */
  let produced = 0;
  return {
    /**
     * @param {Float32Array} samples
     * @returns {Uint8Array<ArrayBuffer>}
     */
    push(samples) {
      for (const s of samples) pending.push(s);
      /** @type {number[]} */
      const out = [];
      // Counted from the start of the input, so that rounding is the same
      // however it comes in chunks.
      while (Math.floor((produced + 1) * step) <= offset + pending.length) {
        const start = Math.floor(produced * step) - offset;
        const end = Math.max(
          start + 1,
          Math.floor((produced + 1) * step) - offset,
        );
        let sum = 0;
        for (let i = start; i < end; i++) sum += pending[i] ?? 0;
        out.push(sum / (end - start));
        produced++;
      }
      const used = Math.floor(produced * step) - offset;
      pending = pending.slice(used);
      offset += used;
      return toPcm(out);
    },
  };
}

/**
 * Samples between -1 and 1 as 16-bit little-endian PCM; louder is clipped.
 * @param {number[]} samples
 */
export function toPcm(samples) {
  const bytes = new Uint8Array(samples.length * 2);
  const view = new DataView(bytes.buffer);
  samples.forEach((s, i) => {
    const clipped = Math.max(-1, Math.min(1, s));
    view.setInt16(i * 2, Math.round(clipped * 32767), true);
  });
  return bytes;
}

/**
 * Collects PCM into chunks of `chunkSamples` for `onChunk`, and stops at
 * `maxSpeechSeconds`: what would go past it is dropped, and `onFull` is
 * called once.
 * @param {(chunk: Uint8Array<ArrayBuffer>) => void} onChunk
 * @param {() => void} onFull
 */
export function createChunker(onChunk, onFull) {
  const chunkBytes = chunkSamples * 2;
  const maxBytes = maxSpeechSeconds * speechRate * 2;
  let sent = 0;
  let buffer = new Uint8Array(0);
  let full = false;
  /** @param {Uint8Array} bytes */
  const append = (bytes) => {
    const joined = new Uint8Array(buffer.length + bytes.length);
    joined.set(buffer);
    joined.set(bytes, buffer.length);
    buffer = joined;
  };
  return {
    /** @param {Uint8Array} pcm */
    push(pcm) {
      if (full) return;
      append(pcm.subarray(0, maxBytes - sent - buffer.length));
      while (buffer.length >= chunkBytes) {
        onChunk(buffer.slice(0, chunkBytes));
        sent += chunkBytes;
        buffer = buffer.slice(chunkBytes);
      }
      if (sent + buffer.length >= maxBytes) {
        full = true;
        onFull();
      }
    },
    /** Sends what is left, a shorter chunk. */
    flush() {
      if (buffer.length) onChunk(buffer);
      sent += buffer.length;
      buffer = new Uint8Array(0);
    },
  };
}

/** Audio outputs that have loaded the worklet: once is enough. */
const withWorklet = new WeakSet();

/**
 * Starts recording the microphone through `audio`'s worklet, in chunks of
 * PCM for `onChunk`; at `maxSpeechSeconds` it calls `onFull`. `stop()`
 * sends what is left and lets the microphone go, so that a phone plays the
 * answer on its loudspeaker again, not on the earpiece. Throws if the
 * microphone may not be used.
 * @param {AudioContext} audio
 * @param {{ onChunk: (chunk: Uint8Array<ArrayBuffer>) => void, onFull: () => void }} handlers
 */
export async function startRecording(audio, { onChunk, onFull }) {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      channelCount: 1,
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    },
  });
  try {
    if (!withWorklet.has(audio)) {
      await audio.audioWorklet.addModule(
        new URL("capture-worklet.js", import.meta.url),
      );
      withWorklet.add(audio);
    }
  } catch (e) {
    for (const track of stream.getTracks()) track.stop();
    throw e;
  }
  const source = audio.createMediaStreamSource(stream);
  // The worklet writes nothing: connected only so that it is run.
  const capture = new AudioWorkletNode(audio, "pcm-capture");
  const downsampler = createDownsampler(audio.sampleRate);
  const chunker = createChunker(onChunk, onFull);
  capture.port.onmessage = ({ data }) => chunker.push(downsampler.push(data));
  source.connect(capture).connect(audio.destination);
  return {
    stop() {
      capture.port.onmessage = null;
      source.disconnect();
      capture.disconnect();
      for (const track of stream.getTracks()) track.stop();
      chunker.flush();
    },
  };
}
