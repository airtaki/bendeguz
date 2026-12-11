import { z } from "zod";
import { fetchJson } from "../libs/http.lib";
import type { SttEngine } from "../voice/stt";
import { wavHeader } from "../voice/wav";

/** The rate an SttEngine hears at (sttFormat), and whisper.cpp works at. */
const sampleRate = 16_000;
/** How long one recording may take: a large model on a slow machine. */
const timeoutMs = 30_000;

export type WhisperConfig = {
  /** Where whisper.cpp's server listens. */
  baseUrl: string;
};

/**
 * POST /inference with response_format=json: the text, or an error, which
 * the server sends with a 200 for some failures.
 */
const responseSchema = z.union([
  z.object({ text: z.string() }),
  z.object({ error: z.string() }),
]);

/**
 * whisper.cpp speech-to-text, through its own HTTP server (whisper-server),
 * which keeps the model loaded between requests. Each recording is one
 * request, sent as a WAV file, in Hungarian: the server's own language
 * setting is not relied on.
 */
export function createWhisperStt({ baseUrl }: WhisperConfig): SttEngine {
  const base = baseUrl.replace(/\/+$/, "");
  return {
    name: "whisper",
    async transcribe(audio, { signal } = {}) {
      const form = new FormData();
      const header = wavHeader({ sampleRate }, audio.length);
      const wav = new Blob([header, new Uint8Array(audio)], {
        type: "audio/wav",
      });
      form.append("file", wav, "speech.wav");
      form.append("language", "hu");
      form.append("response_format", "json");

      const timeout = AbortSignal.timeout(timeoutMs);
      const answer = await fetchJson(`${base}/inference`, responseSchema, {
        method: "POST",
        body: form,
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      }).catch((e: unknown) => {
        // fetch throws a TypeError when nothing listens at the address.
        if (!(e instanceof TypeError)) throw e;
        throw new Error(
          `Cannot reach whisper.cpp at ${base}: is it running (npm run whisper)?`,
          { cause: e },
        );
      });
      if ("error" in answer) throw new Error(`whisper.cpp: ${answer.error}`);
      return answer.text;
    },
  };
}
