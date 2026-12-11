import { z } from "zod";
import { createQueue } from "../libs/queue.lib";
import type { TtsEngine } from "../voice/tts";

const endpoint = "wss://api.elevenlabs.io/v1/text-to-speech";
/** ElevenLabs' fastest model; it speaks Hungarian too. */
export const defaultElevenLabsModel = "eleven_flash_v2_5";
/**
 * The models that take a fixed language. The others guess it from the text,
 * and refuse the connection if one is given.
 */
const fixedLanguageModels = new Set(["eleven_flash_v2_5", "eleven_turbo_v2_5"]);
/** The highest PCM sample rate every plan gets. */
const sampleRate = 24_000;
/** How long to wait for ElevenLabs to connect, or to finish the audio. */
const stallMs = 10_000;
/**
 * How long ElevenLabs keeps a connection open with no text coming (180 s at
 * most): longer than a slow local model's pause in the middle of an answer.
 */
const inactivitySeconds = 180;

export type ElevenLabsConfig = {
  apiKey: string;
  voiceId: string;
  /** A model that can stream over the WebSocket (eleven_v3 cannot). */
  model: string;
};

/** The parts of a WebSocket used here: the standard one, or a test's fake. */
export type Socket = {
  onopen: ((event: Event) => void) | null;
  onmessage: ((event: MessageEvent) => void) | null;
  onerror: ((event: Event) => void) | null;
  onclose: ((event: CloseEvent) => void) | null;
  send(data: string): void;
  close(): void;
};

/**
 * A message on the stream-input WebSocket: base64 audio, the end of the
 * audio, or an error (the connection is closed after it). Only the fields
 * used here.
 */
const messageSchema = z.object({
  audio: z.string().nullish(),
  isFinal: z.boolean().nullish(),
  error: z.string().optional(),
  message: z.string().optional(),
});

/**
 * ElevenLabs text-to-speech over its stream-input WebSocket. Each sentence is
 * sent as it arrives and generated at once (`flush`), so the first one is
 * heard while the model is still writing the next. One connection serves one
 * stretch of speech, and it is opened only when its first sentence arrives:
 * no connection idles while a tool runs. Node's WebSocket cannot send
 * headers, so the key goes in the first message.
 */
export function createElevenLabsTts(
  { apiKey, voiceId, model }: ElevenLabsConfig,
  { openSocket = (url: string): Socket => new WebSocket(url) } = {},
): TtsEngine {
  const url = new URL(
    `${endpoint}/${encodeURIComponent(voiceId)}/stream-input`,
  );
  url.search = new URLSearchParams({
    model_id: model,
    output_format: `pcm_${sampleRate}`,
    ...(fixedLanguageModels.has(model) && { language_code: "hu" }),
    // Numbers, units and dates read out in Hungarian words ("4,8 °C" →
    // "négy vessző nyolc Celsius-fok"); without it the models say "degC".
    apply_text_normalization: "on",
    inactivity_timeout: String(inactivitySeconds),
  }).toString();

  return {
    name: "elevenlabs",
    format: { sampleRate },
    async *synthesize(sentences, { signal } = {}) {
      signal?.throwIfAborted();
      const audio = createQueue<Uint8Array>();
      const fail = (message: string) => audio.fail(new Error(message));

      let stall: NodeJS.Timeout | undefined;
      /** Expects an answer within stallMs, again after every message. */
      const watch = () => {
        clearTimeout(stall);
        stall = setTimeout(
          () =>
            fail(
              `ElevenLabs stopped answering: nothing arrived for ${stallMs / 1000} s.`,
            ),
          stallMs,
        );
      };
      const unwatch = () => {
        clearTimeout(stall);
        stall = undefined;
      };

      const receive = (data: unknown) => {
        let json: unknown;
        try {
          json = JSON.parse(String(data));
        } catch {
          return fail("Unexpected message from ElevenLabs: not JSON");
        }
        const parsed = messageSchema.safeParse(json);
        if (!parsed.success) {
          return fail(
            `Unexpected message from ElevenLabs:\n${z.prettifyError(parsed.error)}`,
          );
        }
        const { audio: chunk, isFinal, error, message } = parsed.data;
        if (error) return fail(`ElevenLabs: ${message ?? error} (${error})`);
        if (chunk) audio.push(Buffer.from(chunk, "base64"));
        if (isFinal) {
          unwatch();
          audio.end();
        }
      };

      let socket: Socket | undefined;
      const connect = () =>
        new Promise<Socket>((resolve, reject) => {
          const failed = (message: string) => {
            reject(new Error(message));
            fail(message);
          };
          watch();
          socket = openSocket(url.href);
          socket.onopen = () => {
            unwatch();
            socket!.send(JSON.stringify({ text: " ", "xi-api-key": apiKey }));
            resolve(socket!);
          };
          socket.onmessage = (event) => {
            if (stall) watch();
            receive(event.data);
          };
          // A model that cannot stream fails here too, with no reason given.
          socket.onerror = () =>
            failed(
              `Cannot reach ElevenLabs, or its model ${model} cannot stream over a WebSocket.`,
            );
          socket.onclose = ({ code, reason }) =>
            failed(
              `ElevenLabs closed the connection (code ${code}${reason ? `: ${reason}` : ""}).`,
            );
        });

      let stopped = false;
      const send = async () => {
        let connected: Promise<Socket> | undefined;
        for await (const sentence of sentences) {
          if (stopped) return;
          connected ??= connect();
          // A space ends every piece of text, as ElevenLabs asks.
          (await connected).send(
            JSON.stringify({ text: `${sentence} `, flush: true }),
          );
        }
        if (stopped) return;
        if (!connected) return audio.end(); // nothing to say
        // An empty text ends the input; the rest of the audio follows.
        (await connected).send(JSON.stringify({ text: "" }));
        watch();
      };

      const abort = () => audio.fail(signal!.reason);
      signal?.addEventListener("abort", abort, { once: true });
      send().catch((e) => audio.fail(e));
      try {
        yield* audio;
      } finally {
        stopped = true;
        unwatch();
        signal?.removeEventListener("abort", abort);
        socket?.close();
      }
    },
  };
}
