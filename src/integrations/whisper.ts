import { spawn } from "node:child_process";
import { access } from "node:fs/promises";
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

/** Where the models are downloaded (see docs/voice.md). */
export const whisperModels = "data/models/whisper";
/** Where `npm run whisper` listens; next to Piper's 8788. */
export const defaultWhisperPort = 8789;
/** The model `npm run whisper` loads when none is named. */
export const defaultWhisperModel = "large-v3-turbo-q5_0";
/** The voice activity detector, which drops the silent parts. */
const vadModel = "ggml-silero-v6.2.0.bin";

/**
 * How whisper.cpp's server is started, the same for `npm run whisper` and
 * the benchmark: Hungarian, the silent parts dropped (voice activity
 * detection), and no tokens for sounds that are not speech ("[Zene]").
 */
export function whisperServerArgs({
  model,
  port,
}: {
  model: string;
  port: number;
}): string[] {
  if (!/^[\w.-]+$/.test(model)) throw new Error(`Not a model name: ${model}`);
  return [
    ...["--host", "127.0.0.1", "--port", String(port)],
    ...["-m", `${whisperModels}/ggml-${model}.bin`],
    ...["-l", "hu", "--suppress-nst"],
    ...["--vad", "-vm", `${whisperModels}/${vadModel}`],
  ];
}

/** Fails, saying what to do, if `model` has not been downloaded. */
export async function requireModel(model: string): Promise<void> {
  const file = `${whisperModels}/ggml-${model}.bin`;
  await access(file).catch(() => {
    throw new Error(`No ${file}: download it first (see docs/voice.md).`);
  });
}

/**
 * Starts whisper.cpp's server with `model` and waits until it answers:
 * loading a model takes seconds. Fails if it exits before that.
 */
export async function startWhisperServer({
  model,
  port,
}: {
  model: string;
  port: number;
}): Promise<{ baseUrl: string; stop(): Promise<void> }> {
  const args = whisperServerArgs({ model, port });
  await requireModel(model);
  const child = spawn("whisper-server", args, {
    stdio: ["ignore", "ignore", "pipe"],
  });
  let log = "";
  child.stderr.on("data", (chunk: Buffer) => {
    log = (log + chunk).slice(-2000);
  });
  const exited = new Promise<never>((_resolve, reject) => {
    child.on("error", (e: NodeJS.ErrnoException) =>
      reject(
        e.code === "ENOENT"
          ? new Error("whisper-server is needed: brew install whisper-cpp")
          : e,
      ),
    );
    child.on("exit", (code) =>
      reject(new Error(`whisper-server exited (${code}):\n${log.trim()}`)),
    );
  });
  exited.catch(() => {}); // only awaited while starting

  const baseUrl = `http://127.0.0.1:${port}`;
  const ready = async () => {
    for (const started = Date.now(); Date.now() - started < 120_000;) {
      const answered = await fetch(baseUrl).then(
        (res) => res.ok,
        () => false,
      );
      if (answered) return;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    throw new Error(`whisper-server did not start in 2 minutes:\n${log}`);
  };
  try {
    await Promise.race([ready(), exited]);
  } catch (e) {
    child.kill();
    throw e;
  }
  return {
    baseUrl,
    stop: () =>
      new Promise((resolve) => {
        if (child.exitCode !== null) return resolve();
        child.once("exit", () => resolve());
        child.kill("SIGINT");
      }),
  };
}
