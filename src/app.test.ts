import { describe, expect, it, vi } from "vitest";
import type { ChatCompletionMessageParam } from "openai/resources/chat/completions";
import { createApp } from "./app";
import type { Config } from "./config";
import { answer, scriptedLlm, toolCalls } from "./llm/fake-llm";
import { openDatabase } from "./memory/database";

vi.mock("./libs/log.lib", () => ({ trace: vi.fn() }));

const config: Config = {
  persona: "bendeguz",
  llm: {
    provider: "ollama",
    baseUrl: "http://localhost:1/v1",
    model: "fake",
    thinking: true,
  },
};

const userTexts = (messages: ChatCompletionMessageParam[]) =>
  messages.filter((m) => m.role === "user").map((m) => m.content);

const systemPrompt = (messages: ChatCompletionMessageParam[]) =>
  messages.find((m) => m.role === "system")?.content as string;

describe("createApp", () => {
  it("gives every session a history of its own", async () => {
    const { llm, requests } = scriptedLlm(answer("Szia!"), answer("Helló!"));
    const app = createApp(config, { db: openDatabase(":memory:"), llm });

    await app.newSession().agent.ask("Az első kérdés");
    await app.newSession().agent.ask("A második kérdés");

    expect(userTexts(requests[1])).toEqual(["A második kérdés"]);
    app.close();
  });

  it("shares the persona's memory between sessions", async () => {
    const { llm, requests } = scriptedLlm(
      toolCalls(["remember", { text: "A kedvenc színe a zöld." }]),
      answer("Megjegyeztem."),
      answer("A zöld."),
    );
    const app = createApp(config, { db: openDatabase(":memory:"), llm });

    await app.newSession().agent.ask("A kedvenc színem a zöld.");
    await app.newSession().agent.ask("Mi a kedvenc színem?");

    expect(systemPrompt(requests[2])).toContain("A kedvenc színe a zöld.");
    app.close();
  });

  it("archives every session as a conversation of its own", () => {
    const db = openDatabase(":memory:");
    const app = createApp(config, { db, llm: scriptedLlm().llm });

    const first = app.newSession().conversation;
    const second = app.newSession().conversation;
    first.save("Kérdés egy", "Válasz egy");
    second.save("Kérdés kettő", "Válasz kettő");
    first.save("Kérdés három", "Válasz három");

    const rows = db
      .prepare("SELECT conversation_id, question FROM turns ORDER BY id")
      .all() as { conversation_id: number; question: string }[];
    const [a, b] = [rows[0].conversation_id, rows[1].conversation_id];
    expect(a).not.toBe(b);
    expect(rows).toEqual([
      { conversation_id: a, question: "Kérdés egy" },
      { conversation_id: b, question: "Kérdés kettő" },
      { conversation_id: a, question: "Kérdés három" },
    ]);
    app.close();
  });

  it("speaks as the configured persona", async () => {
    const { llm, requests } = scriptedLlm(answer("Szia!"));
    const app = createApp(config, { db: openDatabase(":memory:"), llm });

    await app.newSession().agent.ask("Szia!");

    expect(app.persona).toBe("bendeguz");
    expect(systemPrompt(requests[0])).toContain("Bendegúz");
    app.close();
  });

  it("builds the configured TTS engine, and none without one", () => {
    const db = openDatabase(":memory:");
    const llm = scriptedLlm().llm;
    expect(createApp(config, { db, llm }).tts).toBeUndefined();

    const tts = {
      engine: "elevenlabs",
      apiKey: "ek",
      voiceId: "v1",
      model: "eleven_flash_v2_5",
    } as const;
    const app = createApp({ ...config, tts }, { db, llm });
    expect(app.tts?.name).toBe("elevenlabs");
    const piper = {
      engine: "piper",
      baseUrl: "http://127.0.0.1:8788",
      voice: "hu_HU-imre-medium",
    } as const;
    expect(createApp({ ...config, tts: piper }, { db, llm }).tts?.name).toBe(
      "piper",
    );
    app.close();
  });

  it("refuses a persona that does not exist", () => {
    expect(() =>
      createApp(
        { ...config, persona: "nincs-ilyen" },
        { llm: scriptedLlm().llm },
      ),
    ).toThrow(/Persona "nincs-ilyen" not found/);
  });
});
