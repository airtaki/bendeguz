import { z } from "zod";
import { fetchBytes, fetchJson } from "../libs/http.lib";
import type { TtsEngine } from "../voice/tts";
import { parseWav } from "../voice/wav";

/** Piper's medium and high quality voices, the Hungarian ones too. */
const sampleRate = 22_050;
/** How long one sentence may take to synthesize. */
const timeoutMs = 10_000;

export type PiperConfig = {
  /** Where Piper's HTTP server listens. */
  baseUrl: string;
  /** A voice in Piper's data folder, such as hu_HU-imre-medium. */
  voice: string;
};

/** GET /voices: the downloaded voices with their configs; only what is used. */
const voicesSchema = z.record(
  z.string(),
  z.object({ audio: z.object({ sample_rate: z.number() }) }),
);

/**
 * Piper text-to-speech, through Piper's own HTTP server, which keeps its
 * voices loaded between requests. Each sentence is one request, answered
 * with a WAV file once it is synthesized; the next sentence is asked for
 * after it, since synthesis is faster than speech. Piper falls back to its
 * default voice, quietly, for a voice it does not have, so the voice is
 * checked once, before the first sentence.
 */
export function createPiperTts({ baseUrl, voice }: PiperConfig): TtsEngine {
  const base = baseUrl.replace(/\/+$/, "");
  let voiceChecked: Promise<void> | undefined;

  const checkVoice = async () => {
    const voices = await fetchJson(`${base}/voices`, voicesSchema).catch(
      (e: unknown) => {
        // fetch throws a TypeError when nothing listens at the address.
        if (!(e instanceof TypeError)) throw e;
        throw new Error(
          `Cannot reach Piper at ${base}: is it running (npm run piper)?`,
          { cause: e },
        );
      },
    );
    const config = voices[voice];
    if (!config) {
      const known = Object.keys(voices).join(", ") || "none";
      throw new Error(`Piper has no voice ${voice} (it has: ${known}).`);
    }
    if (config.audio.sample_rate !== sampleRate) {
      throw new Error(
        `Piper's voice ${voice} speaks at ${config.audio.sample_rate} Hz; ` +
          `only ${sampleRate} Hz voices (medium or high quality) can be used.`,
      );
    }
  };

  return {
    name: "piper",
    format: { sampleRate },
    async *synthesize(sentences, { signal } = {}) {
      for await (const sentence of sentences) {
        signal?.throwIfAborted();
        // Checked again next time if it failed: Piper may start later.
        voiceChecked ??= checkVoice().catch((e) => {
          voiceChecked = undefined;
          throw e;
        });
        await voiceChecked;

        const timeout = AbortSignal.timeout(timeoutMs);
        const wav = parseWav(
          await fetchBytes(`${base}/synthesize`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ text: sentence, voice }),
            signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
          }),
        );
        if (
          wav.encoding !== 1 ||
          wav.channels !== 1 ||
          wav.bitsPerSample !== 16 ||
          wav.sampleRate !== sampleRate
        ) {
          throw new Error(
            `Piper sent ${wav.bitsPerSample}-bit, ${wav.channels}-channel audio ` +
              `at ${wav.sampleRate} Hz; expected 16-bit mono PCM at ${sampleRate} Hz.`,
          );
        }
        yield wav.data;
      }
    },
  };
}
