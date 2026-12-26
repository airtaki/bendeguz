import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { z } from "zod";
import { defaultElevenLabsModel } from "./integrations/elevenlabs";
import { defaultElevenLabsSttModel } from "./integrations/elevenlabs-stt";
import { defaultWhisperPort } from "./integrations/whisper";
import type { LedgerConfig } from "./integrations/ledger";
import type { TavilyConfig } from "./integrations/tavily";
import type { WizslaConfig } from "./integrations/wizsla/client";
import { providers, type LlmConfig } from "./llm/client";
import { personaName } from "./persona";
import { sttEngines, type SttConfig } from "./voice/stt";
import { ttsEngines, type TtsConfig } from "./voice/tts";

/** The API server's settings; see `npm run server`. */
export type ServerConfig = {
  host: string;
  port: number;
  /** The bearer token every /v1 request must carry. */
  token: string;
  /** Web pages on other origins that may call the API. */
  corsOrigins: string[];
};

export type Config = {
  /** Which persona talks; each has a memory of its own. */
  persona: string;
  llm: LlmConfig;
  /** Missing when Wizsla is not configured: the light tool is then left out. */
  wizsla?: WizslaConfig;
  /** Missing when Tavily is not configured: web search is then left out. */
  tavily?: TavilyConfig;
  /** Missing when LEDGER_URL is not set: club finances are then left out. */
  ledger?: LedgerConfig;
  /** Missing when API_TOKEN is not set: only the command line can run then. */
  server?: ServerConfig;
  /** Missing when TTS_ENGINE is not set: answers are then text only. */
  tts?: TtsConfig;
  /** Missing when STT_ENGINE is not set: questions are then typed only. */
  stt?: SttConfig;
};

const defaultModels = {
  openai: "gpt-6-luna",
  ollama: "bendeguz-qwen",
} as const;
const defaultOllamaUrl = "http://localhost:11434/v1";
/** Port 5000, Piper's own default, is taken by AirPlay on macOS. */
const defaultPiperUrl = "http://127.0.0.1:8788";
const defaultWhisperUrl = `http://127.0.0.1:${defaultWhisperPort}`;

/** An empty value (e.g. `LLM_MODEL=`) counts as not set. */
const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess((v) => (v === "" ? undefined : v), schema);

const url = z.url({ error: "must be a valid URL" });

const envSchema = z
  .object({
    PERSONA: optional(
      z
        .string()
        .regex(personaName, {
          error: "must be lowercase letters, digits and hyphens",
        })
        .default("bendeguz"),
    ),
    LLM_PROVIDER: optional(z.enum(providers).default("ollama")),
    LLM_MODEL: optional(z.string().optional()),
    OPENAI_API_KEY: optional(z.string().optional()),
    LOCAL_LLM_URL: optional(url.default(defaultOllamaUrl)),
    LLM_THINKING: optional(
      z.enum(["on", "off"], { error: 'must be "on" or "off"' }).default("off"),
    ),
    WIZSLA_URL: optional(url.optional()),
    WIZSLA_API_KEY: optional(z.string().optional()),
    TAVILY_API_KEY: optional(z.string().optional()),
    LEDGER_URL: optional(
      z
        .url({
          protocol: /^postgres(ql)?$/,
          error: "must be a postgres:// URL",
        })
        .optional(),
    ),
    TTS_ENGINE: optional(
      z
        .enum(ttsEngines, { error: `must be one of: ${ttsEngines.join(", ")}` })
        .optional(),
    ),
    ELEVENLABS_API_KEY: optional(z.string().optional()),
    ELEVENLABS_VOICE_ID: optional(z.string().optional()),
    ELEVENLABS_MODEL: optional(z.string().default(defaultElevenLabsModel)),
    PIPER_URL: optional(url.default(defaultPiperUrl)),
    PIPER_VOICE: optional(z.string().default("hu_HU-imre-medium")),
    STT_ENGINE: optional(
      z
        .enum(sttEngines, { error: `must be one of: ${sttEngines.join(", ")}` })
        .optional(),
    ),
    WHISPER_URL: optional(url.default(defaultWhisperUrl)),
    ELEVENLABS_STT_MODEL: optional(
      z.string().default(defaultElevenLabsSttModel),
    ),
    API_TOKEN: optional(
      z
        .string()
        .min(32, {
          error:
            "must be at least 32 characters; generate one with: openssl rand -base64 32",
        })
        .optional(),
    ),
    API_HOST: optional(z.string().default("127.0.0.1")),
    API_PORT: optional(
      z.coerce
        .number({ error: "must be a port number" })
        .int({ error: "must be a port number" })
        .min(1, { error: "must be a port number" })
        .max(65535, { error: "must be a port number" })
        .default(8787),
    ),
    API_CORS_ORIGINS: optional(
      z
        .string()
        .transform((list) =>
          list
            .split(",")
            .map((origin) => origin.trim())
            .filter(Boolean),
        )
        .pipe(
          z.array(z.url({ error: "must be a comma-separated list of URLs" })),
        )
        .default([]),
    ),
  })
  .superRefine(
    (env, ctx) => {
      if (env.LLM_PROVIDER === "openai" && !env.OPENAI_API_KEY) {
        ctx.addIssue({
          code: "custom",
          path: ["OPENAI_API_KEY"],
          message: "is required when LLM_PROVIDER=openai",
        });
      }
      // Wizsla is optional, but half a configuration is a mistake.
      if (env.WIZSLA_URL && !env.WIZSLA_API_KEY) {
        ctx.addIssue({
          code: "custom",
          path: ["WIZSLA_API_KEY"],
          message: "is required when WIZSLA_URL is set",
        });
      }
      if (env.WIZSLA_API_KEY && !env.WIZSLA_URL) {
        ctx.addIssue({
          code: "custom",
          path: ["WIZSLA_URL"],
          message: "is required when WIZSLA_API_KEY is set",
        });
      }
      if (env.TTS_ENGINE === "elevenlabs") {
        for (const key of [
          "ELEVENLABS_API_KEY",
          "ELEVENLABS_VOICE_ID",
        ] as const) {
          if (!env[key]) {
            ctx.addIssue({
              code: "custom",
              path: [key],
              message: "is required when TTS_ENGINE=elevenlabs",
            });
          }
        }
      }
      if (env.STT_ENGINE === "elevenlabs" && !env.ELEVENLABS_API_KEY) {
        ctx.addIssue({
          code: "custom",
          path: ["ELEVENLABS_API_KEY"],
          message: "is required when STT_ENGINE=elevenlabs",
        });
      }
    },
    // Run even if a field failed, to report every problem at once.
    { when: () => true },
  );

/**
 * Reads the settings from the environment, falling back to the project's
 * .env file (the environment wins, so `LLM_PROVIDER=ollama npm run cli`
 * works). process.env itself is left untouched. Reports every problem at once.
 */
export function loadConfig({
  env = process.env,
  envFile = new URL("../.env", import.meta.url),
}: {
  env?: NodeJS.ProcessEnv;
  envFile?: string | URL;
} = {}): Config {
  const parsed = envSchema.safeParse({ ...readEnvFile(envFile), ...env });
  if (!parsed.success) throw new Error(z.prettifyError(parsed.error));
  const e = parsed.data;

  const llm: LlmConfig =
    e.LLM_PROVIDER === "openai"
      ? {
          provider: "openai",
          apiKey: e.OPENAI_API_KEY!,
          model: e.LLM_MODEL ?? defaultModels.openai,
        }
      : {
          provider: "ollama",
          baseUrl: e.LOCAL_LLM_URL,
          model: e.LLM_MODEL ?? defaultModels.ollama,
          thinking: e.LLM_THINKING === "on",
        };

  const wizsla =
    e.WIZSLA_URL && e.WIZSLA_API_KEY
      ? { baseUrl: e.WIZSLA_URL, apiKey: e.WIZSLA_API_KEY }
      : undefined;

  const tavily = e.TAVILY_API_KEY ? { apiKey: e.TAVILY_API_KEY } : undefined;

  const ledger = e.LEDGER_URL ? { url: e.LEDGER_URL } : undefined;

  const server = e.API_TOKEN
    ? {
        host: e.API_HOST,
        port: e.API_PORT,
        token: e.API_TOKEN,
        corsOrigins: e.API_CORS_ORIGINS,
      }
    : undefined;

  const tts: TtsConfig | undefined =
    e.TTS_ENGINE === "elevenlabs"
      ? {
          engine: "elevenlabs",
          apiKey: e.ELEVENLABS_API_KEY!,
          voiceId: e.ELEVENLABS_VOICE_ID!,
          model: e.ELEVENLABS_MODEL,
        }
      : e.TTS_ENGINE === "piper"
        ? { engine: "piper", baseUrl: e.PIPER_URL, voice: e.PIPER_VOICE }
        : undefined;

  const stt: SttConfig | undefined =
    e.STT_ENGINE === "whisper"
      ? { engine: "whisper", baseUrl: e.WHISPER_URL }
      : e.STT_ENGINE === "elevenlabs"
        ? {
            engine: "elevenlabs",
            apiKey: e.ELEVENLABS_API_KEY!,
            model: e.ELEVENLABS_STT_MODEL,
          }
        : undefined;

  return {
    persona: e.PERSONA,
    llm,
    ...(wizsla && { wizsla }),
    ...(tavily && { tavily }),
    ...(ledger && { ledger }),
    ...(server && { server }),
    ...(tts && { tts }),
    ...(stt && { stt }),
  };
}

/** The variables in an env file, or none if there is no such file. */
function readEnvFile(path: string | URL): Record<string, string> {
  try {
    return parseEnv(readFileSync(path, "utf8")) as Record<string, string>;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw e;
  }
}
