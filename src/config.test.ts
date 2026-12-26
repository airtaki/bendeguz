import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { loadConfig } from "./config";

const dir = mkdtempSync(join(tmpdir(), "bendeguz-config-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

let fileNo = 0;
/** Writes an env file with the given lines and returns its path. */
const envFile = (...lines: string[]) => {
  const path = join(dir, `${++fileNo}.env`);
  writeFileSync(path, lines.join("\n"));
  return path;
};
const noFile = join(dir, "does-not-exist.env");

const wizsla = { WIZSLA_URL: "https://wizsla.test", WIZSLA_API_KEY: "wk" };

/** The error message of a failing loadConfig call. */
const errorOf = (...args: Parameters<typeof loadConfig>) => {
  try {
    loadConfig(...args);
  } catch (e) {
    return (e as Error).message;
  }
  throw new Error("loadConfig did not throw");
};

describe("loadConfig", () => {
  it("defaults to the local Ollama model", () => {
    expect(loadConfig({ env: wizsla, envFile: noFile })).toEqual({
      persona: "bendeguz",
      llm: {
        provider: "ollama",
        baseUrl: "http://localhost:11434/v1",
        model: "bendeguz-qwen",
        thinking: false,
      },
      wizsla: { baseUrl: "https://wizsla.test", apiKey: "wk" },
    });
  });

  it("configures OpenAI with its key and default model", () => {
    const env = { ...wizsla, LLM_PROVIDER: "openai", OPENAI_API_KEY: "ok" };
    expect(loadConfig({ env, envFile: noFile }).llm).toEqual({
      provider: "openai",
      apiKey: "ok",
      model: "gpt-6-luna",
    });
  });

  it("reads the env file", () => {
    const file = envFile(
      "WIZSLA_URL=https://from-file.test",
      "WIZSLA_API_KEY=file-key",
      "LLM_MODEL=qwen3.5:9b",
    );
    const config = loadConfig({ env: {}, envFile: file });
    expect(config.wizsla).toEqual({
      baseUrl: "https://from-file.test",
      apiKey: "file-key",
    });
    expect(config.llm.model).toBe("qwen3.5:9b");
  });

  it("lets the environment override the env file", () => {
    const file = envFile(
      "LLM_PROVIDER=openai",
      "WIZSLA_URL=https://from-file.test",
      "WIZSLA_API_KEY=file-key",
    );
    const config = loadConfig({
      env: { LLM_PROVIDER: "ollama" },
      envFile: file,
    });
    expect(config.llm.provider).toBe("ollama");
  });

  it("treats an empty value as not set", () => {
    const env = { ...wizsla, LLM_MODEL: "", LOCAL_LLM_URL: "" };
    expect(loadConfig({ env, envFile: noFile }).llm).toMatchObject({
      baseUrl: "http://localhost:11434/v1",
      model: "bendeguz-qwen",
    });
  });

  it("requires an OpenAI key for the openai provider", () => {
    const env = { ...wizsla, LLM_PROVIDER: "openai" };
    expect(errorOf({ env, envFile: noFile })).toBe(
      "✖ is required when LLM_PROVIDER=openai\n  → at OPENAI_API_KEY",
    );
  });

  it("selects a persona", () => {
    expect(
      loadConfig({ env: { PERSONA: "luna" }, envFile: noFile }).persona,
    ).toBe("luna");
  });

  it("rejects a persona name that could leave the personas folder", () => {
    expect(errorOf({ env: { PERSONA: "../x" }, envFile: noFile })).toContain(
      "must be lowercase letters, digits and hyphens\n  → at PERSONA",
    );
  });

  it("configures Tavily when its key is set", () => {
    const env = { TAVILY_API_KEY: "tk" };
    expect(loadConfig({ env, envFile: noFile }).tavily).toEqual({
      apiKey: "tk",
    });
  });

  it("configures the ledger when its URL is set", () => {
    const env = { LEDGER_URL: "postgres://reader@localhost:5432/club" };
    expect(loadConfig({ env, envFile: noFile }).ledger).toEqual({
      url: "postgres://reader@localhost:5432/club",
    });
    expect(loadConfig({ env: {}, envFile: noFile })).not.toHaveProperty(
      "ledger",
    );
  });

  it("accepts only a PostgreSQL URL for the ledger", () => {
    const env = { LEDGER_URL: "https://localhost/club" };
    expect(errorOf({ env, envFile: noFile })).toBe(
      "✖ must be a postgres:// URL\n  → at LEDGER_URL",
    );
  });

  it("leaves Tavily out when it is not configured", () => {
    expect(loadConfig({ env: {}, envFile: noFile })).not.toHaveProperty(
      "tavily",
    );
  });

  it("leaves Wizsla out when it is not configured", () => {
    expect(loadConfig({ env: {}, envFile: noFile })).not.toHaveProperty(
      "wizsla",
    );
  });

  it.each([
    [{ WIZSLA_URL: "https://wizsla.test" }, "WIZSLA_API_KEY"],
    [{ WIZSLA_API_KEY: "wk" }, "WIZSLA_URL"],
  ])("rejects half a Wizsla configuration: %j", (env, missing) => {
    expect(errorOf({ env, envFile: noFile })).toMatch(
      new RegExp(`is required when WIZSLA_\\w+ is set\\n  → at ${missing}`),
    );
  });

  it("lets a local model think when told to", () => {
    const env = { LLM_THINKING: "on" };
    expect(loadConfig({ env, envFile: noFile }).llm).toMatchObject({
      provider: "ollama",
      thinking: true,
    });
  });

  it("rejects a thinking setting other than on or off", () => {
    const env = { LLM_THINKING: "igen" };
    expect(errorOf({ env, envFile: noFile })).toMatch(
      /must be "on" or "off"[^]*→ at LLM_THINKING/,
    );
  });

  it("leaves the server out without an API token", () => {
    expect(loadConfig({ env: {}, envFile: noFile }).server).toBeUndefined();
  });

  it("configures the server with its defaults: localhost only, no CORS", () => {
    const env = { API_TOKEN: "t".repeat(32) };
    expect(loadConfig({ env, envFile: noFile }).server).toEqual({
      host: "127.0.0.1",
      port: 8787,
      token: "t".repeat(32),
      corsOrigins: [],
    });
  });

  it("reads the server's host, port and allowed origins", () => {
    const env = {
      API_TOKEN: "t".repeat(32),
      API_HOST: "0.0.0.0",
      API_PORT: "9000",
      API_CORS_ORIGINS: "https://a.test, https://b.test,",
    };
    expect(loadConfig({ env, envFile: noFile }).server).toMatchObject({
      host: "0.0.0.0",
      port: 9000,
      corsOrigins: ["https://a.test", "https://b.test"],
    });
  });

  it("rejects a short API token, a bad port and a bad origin", () => {
    const env = {
      API_TOKEN: "short",
      API_PORT: "99999",
      API_CORS_ORIGINS: "not an origin",
    };
    const message = errorOf({ env, envFile: noFile });
    expect(message).toMatch(/at least 32 characters[^]*→ at API_TOKEN/);
    expect(message).toMatch(/must be a port number[^]*→ at API_PORT/);
    expect(message).toMatch(
      /comma-separated list of URLs[^]*→ at API_CORS_ORIGINS/,
    );
  });

  it("leaves speech out without a TTS engine, even with an ElevenLabs key", () => {
    const env = { ELEVENLABS_API_KEY: "ek", ELEVENLABS_VOICE_ID: "v1" };
    expect(loadConfig({ env, envFile: noFile }).tts).toBeUndefined();
  });

  it("configures ElevenLabs as the TTS engine, with its fastest model", () => {
    const env = {
      TTS_ENGINE: "elevenlabs",
      ELEVENLABS_API_KEY: "ek",
      ELEVENLABS_VOICE_ID: "v1",
      ELEVENLABS_MODEL: "",
    };
    expect(loadConfig({ env, envFile: noFile }).tts).toEqual({
      engine: "elevenlabs",
      apiKey: "ek",
      voiceId: "v1",
      model: "eleven_flash_v2_5",
    });
  });

  it("reads the ElevenLabs model", () => {
    const env = {
      TTS_ENGINE: "elevenlabs",
      ELEVENLABS_API_KEY: "ek",
      ELEVENLABS_VOICE_ID: "v1",
      ELEVENLABS_MODEL: "eleven_multilingual_v2",
    };
    expect(loadConfig({ env, envFile: noFile }).tts).toMatchObject({
      model: "eleven_multilingual_v2",
    });
  });

  it("configures Piper as the TTS engine, with its defaults", () => {
    expect(
      loadConfig({ env: { TTS_ENGINE: "piper" }, envFile: noFile }).tts,
    ).toEqual({
      engine: "piper",
      baseUrl: "http://127.0.0.1:8788",
      voice: "hu_HU-imre-medium",
    });
  });

  it("reads Piper's address and voice", () => {
    const env = {
      TTS_ENGINE: "piper",
      PIPER_URL: "http://max.local:9000",
      PIPER_VOICE: "hu_HU-anna-medium",
    };
    expect(loadConfig({ env, envFile: noFile }).tts).toEqual({
      engine: "piper",
      baseUrl: "http://max.local:9000",
      voice: "hu_HU-anna-medium",
    });
    expect(
      errorOf({ env: { ...env, PIPER_URL: "nowhere" }, envFile: noFile }),
    ).toMatch(/must be a valid URL[^]*→ at PIPER_URL/);
  });

  it("requires the ElevenLabs key and voice, and a known TTS engine", () => {
    const message = errorOf({
      env: { TTS_ENGINE: "elevenlabs" },
      envFile: noFile,
    });
    expect(message).toMatch(
      /required when TTS_ENGINE=elevenlabs[^]*→ at ELEVENLABS_API_KEY/,
    );
    expect(message).toMatch(
      /required when TTS_ENGINE=elevenlabs[^]*→ at ELEVENLABS_VOICE_ID/,
    );
    expect(errorOf({ env: { TTS_ENGINE: "google" }, envFile: noFile })).toMatch(
      /must be one of: elevenlabs, piper[^]*→ at TTS_ENGINE/,
    );
  });

  it("leaves speech recognition out without an STT engine", () => {
    const env = { ELEVENLABS_API_KEY: "ek" };
    expect(loadConfig({ env, envFile: noFile }).stt).toBeUndefined();
  });

  it("configures whisper.cpp as the STT engine, with its address", () => {
    expect(
      loadConfig({ env: { STT_ENGINE: "whisper" }, envFile: noFile }).stt,
    ).toEqual({ engine: "whisper", baseUrl: "http://127.0.0.1:8789" });
    const env = { STT_ENGINE: "whisper", WHISPER_URL: "http://max.local:9001" };
    expect(loadConfig({ env, envFile: noFile }).stt).toEqual({
      engine: "whisper",
      baseUrl: "http://max.local:9001",
    });
    expect(
      errorOf({ env: { ...env, WHISPER_URL: "nowhere" }, envFile: noFile }),
    ).toMatch(/must be a valid URL[^]*→ at WHISPER_URL/);
  });

  it("configures ElevenLabs Scribe as the STT engine, with its model", () => {
    const env = { STT_ENGINE: "elevenlabs", ELEVENLABS_API_KEY: "ek" };
    expect(loadConfig({ env, envFile: noFile }).stt).toEqual({
      engine: "elevenlabs",
      apiKey: "ek",
      model: "scribe_v2",
    });
    expect(
      loadConfig({
        env: { ...env, ELEVENLABS_STT_MODEL: "scribe_v1" },
        envFile: noFile,
      }).stt,
    ).toMatchObject({ model: "scribe_v1" });
  });

  it("requires the ElevenLabs key for Scribe, and a known STT engine", () => {
    expect(
      errorOf({ env: { STT_ENGINE: "elevenlabs" }, envFile: noFile }),
    ).toMatch(/required when STT_ENGINE=elevenlabs[^]*→ at ELEVENLABS_API_KEY/);
    expect(errorOf({ env: { STT_ENGINE: "google" }, envFile: noFile })).toMatch(
      /must be one of: whisper, elevenlabs[^]*→ at STT_ENGINE/,
    );
  });

  it("reports every problem at once", () => {
    const env = {
      LLM_PROVIDER: "gemini",
      LOCAL_LLM_URL: "not a url",
      WIZSLA_URL: "not a url either",
    };
    const message = errorOf({ env, envFile: noFile });
    for (const field of [
      "LLM_PROVIDER",
      "LOCAL_LLM_URL",
      "WIZSLA_URL",
      "WIZSLA_API_KEY",
    ]) {
      expect(message).toContain(`→ at ${field}`);
    }
    expect(message).toContain("must be a valid URL");
  });
});
