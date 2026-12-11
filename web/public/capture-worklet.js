// @ts-check

// Runs on the audio thread: passes the microphone's samples (the first
// channel, 128 at a time) to the page, which turns them into what the voice
// socket expects. The audio worklet's globals are not in TypeScript's DOM
// types, hence the casts.

const { AudioWorkletProcessor, registerProcessor } = /** @type {any} */ (
  globalThis
);

registerProcessor(
  "pcm-capture",
  class extends AudioWorkletProcessor {
    /** @param {Float32Array[][]} inputs */
    process(inputs) {
      const samples = inputs[0]?.[0];
      if (samples) this.port.postMessage(samples.slice());
      return true;
    }
  },
);
