import { z } from "zod";
import { fetchJson } from "../libs/http.lib";
import type { SttEngine } from "../voice/stt";

const endpoint = "https://api.elevenlabs.io/v1/speech-to-text";
/** Scribe v2: Hungarian is in its best accuracy tier. */
export const defaultElevenLabsSttModel = "scribe_v2";
/** How long one recording may take, upload included. */
const timeoutMs = 30_000;

export type ElevenLabsSttConfig = {
  apiKey: string;
  /** A Scribe model for recorded audio (not a realtime one). */
  model: string;
};

/** The answer, of which only the text is used. */
const responseSchema = z.object({ text: z.string() });

/**
 * ElevenLabs Scribe speech-to-text: one request per recording. The audio
 * goes as it is, raw 16 kHz PCM, which Scribe takes without a container,
 * in Hungarian, without tags for laughter and other sounds.
 */
export function createElevenLabsStt({
  apiKey,
  model,
}: ElevenLabsSttConfig): SttEngine {
  return {
    name: "elevenlabs",
    async transcribe(audio, { signal } = {}) {
      const form = new FormData();
      form.append("model_id", model);
      form.append("language_code", "hu");
      form.append("file_format", "pcm_s16le_16");
      form.append("tag_audio_events", "false");
      form.append("file", new Blob([new Uint8Array(audio)]), "speech.pcm");

      const timeout = AbortSignal.timeout(timeoutMs);
      const answer = await fetchJson(endpoint, responseSchema, {
        method: "POST",
        headers: { "xi-api-key": apiKey },
        body: form,
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
      return answer.text;
    },
  };
}
