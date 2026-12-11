// @ts-check

// Plays the speech of the voice socket: 16-bit mono PCM in binary frames.

/**
 * Turns 16-bit little-endian PCM into samples between -1 and 1. A chunk may
 * end in the middle of a sample: its last byte waits for the next chunk.
 */
export function createPcmDecoder() {
  /** @type {number | undefined} */
  let carry;
  return {
    /**
     * @param {Uint8Array} bytes
     * @returns {Float32Array<ArrayBuffer>}
     */
    decode(bytes) {
      let data = bytes;
      if (carry !== undefined) {
        data = new Uint8Array(bytes.length + 1);
        data[0] = carry;
        data.set(bytes, 1);
        carry = undefined;
      }
      const count = Math.floor(data.length / 2);
      if (data.length % 2) carry = data[data.length - 1];
      const view = new DataView(data.buffer, data.byteOffset, count * 2);
      const samples = new Float32Array(count);
      for (let i = 0; i < count; i++) {
        samples[i] = view.getInt16(i * 2, true) / 32768;
      }
      return samples;
    },
    /** Forgets a half sample, for the next answer. */
    reset() {
      carry = undefined;
    },
  };
}

/** How far ahead a chunk is scheduled when nothing is playing, in seconds. */
export const startDelay = 0.05;

/**
 * @typedef {Pick<BaseAudioContext,
 *   "currentTime" | "destination" | "createBuffer" | "createBufferSource">
 * } AudioOutput
 */

/**
 * Plays speech as it arrives. Each chunk is scheduled right after the one
 * before, so the pieces join without a gap; one that comes late starts at
 * once. `stop()` silences what is already scheduled too, which can be
 * seconds ahead of what the server has sent. `onIdle` is called when the
 * last scheduled chunk has finished.
 *
 * @param {AudioOutput} output
 * @param {{ onIdle?: () => void }} [options]
 */
export function createSpeechPlayer(output, { onIdle } = {}) {
  const decoder = createPcmDecoder();
  /** @type {Set<AudioBufferSourceNode>} */
  const scheduled = new Set();
  let sampleRate = 24_000;
  let next = 0;

  return {
    /**
     * Starts an answer's speech, at its sample rate.
     * @param {number} rate
     */
    start(rate) {
      sampleRate = rate;
      decoder.reset();
    },
    /** @param {Uint8Array} bytes */
    play(bytes) {
      const samples = decoder.decode(bytes);
      if (samples.length === 0) return;
      const buffer = output.createBuffer(1, samples.length, sampleRate);
      buffer.copyToChannel(samples, 0);
      const source = output.createBufferSource();
      source.buffer = buffer;
      source.connect(output.destination);
      const at = Math.max(next, output.currentTime + startDelay);
      source.start(at);
      next = at + buffer.duration;
      scheduled.add(source);
      source.onended = () => {
        scheduled.delete(source);
        if (scheduled.size === 0) onIdle?.();
      };
    },
    /** Silences the speech, also what is scheduled ahead. */
    stop() {
      for (const source of scheduled) {
        source.onended = null;
        source.stop();
      }
      scheduled.clear();
      decoder.reset();
      next = 0;
    },
    /** Whether speech is playing or scheduled. */
    get playing() {
      return scheduled.size > 0;
    },
  };
}
