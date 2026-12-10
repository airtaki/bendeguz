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
        thinking: true,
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

  it("turns a local model's thinking off when told to", () => {
    const env = { LLM_THINKING: "off" };
    expect(loadConfig({ env, envFile: noFile }).llm).toMatchObject({
      provider: "ollama",
      thinking: false,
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
