import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { z } from "zod";
import type { TavilyConfig } from "./integrations/tavily";
import type { WizslaConfig } from "./integrations/wizsla/client";
import { providers, type LlmConfig } from "./llm/client";
import { personaName } from "./persona";

export type Config = {
  /** Which persona talks; each has a memory of its own. */
  persona: string;
  llm: LlmConfig;
  /** Missing when Wizsla is not configured: the light tool is then left out. */
  wizsla?: WizslaConfig;
  /** Missing when Tavily is not configured: web search is then left out. */
  tavily?: TavilyConfig;
};

const defaultModels = {
  openai: "gpt-6-luna",
  ollama: "bendeguz-qwen",
} as const;
const defaultOllamaUrl = "http://localhost:11434/v1";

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
    WIZSLA_URL: optional(url.optional()),
    WIZSLA_API_KEY: optional(z.string().optional()),
    TAVILY_API_KEY: optional(z.string().optional()),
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
    },
    // Run even if a field failed, to report every problem at once.
    { when: () => true },
  );

/**
 * Reads the settings from the environment, falling back to the project's
 * .env file (the environment wins, so `LLM_PROVIDER=ollama npm run agent`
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
        };

  const wizsla =
    e.WIZSLA_URL && e.WIZSLA_API_KEY
      ? { baseUrl: e.WIZSLA_URL, apiKey: e.WIZSLA_API_KEY }
      : undefined;

  const tavily = e.TAVILY_API_KEY ? { apiKey: e.TAVILY_API_KEY } : undefined;

  return {
    persona: e.PERSONA,
    llm,
    ...(wizsla && { wizsla }),
    ...(tavily && { tavily }),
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
