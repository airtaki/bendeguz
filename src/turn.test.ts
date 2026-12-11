import { describe, expect, it, vi } from "vitest";
import { createApp } from "./app";
import type { Config } from "./config";
import type { AgentEvent } from "./llm/agent";
import type { Llm } from "./llm/client";
import { answer, gatedLlm, scriptedLlm, toolCalls } from "./llm/fake-llm";
import { openDatabase } from "./memory/database";
import { runTurn } from "./turn";
import { heard, textTts } from "./voice/fake-tts";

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

/** A session of a real app, with an in-memory database and the given model. */
const setup = (llm: Llm) => {
  const db = openDatabase(":memory:");
  const session = createApp(config, { db, llm }).newSession();
  const archived = () =>
    db.prepare("SELECT question, answer FROM turns").all() as {
      question: string;
      answer: string;
    }[];
  const events: AgentEvent[] = [];
  const audio: Uint8Array[] = [];
  const recorders = {
    onEvent: (event: AgentEvent) => void events.push(event),
    onAudio: (chunk: Uint8Array) => void audio.push(chunk),
  };
  return { session, archived, events, audio, recorders };
};

describe("runTurn", () => {
  it("streams the answer, reads it aloud, and archives the turn", async () => {
    const call = {
      ...toolCalls(["get_current_datetime", {}]),
      content: "Megnézem. ",
    };
    const { llm } = scriptedLlm(call, answer("Kedd van. Szép napot!"));
    const { session, archived, events, audio, recorders } = setup(llm);

    await runTurn(session, "Milyen nap van?", {
      ...recorders,
      tts: textTts().engine,
    });

    expect(events.map((e) => e.type)).toEqual([
      "text",
      "tool_call",
      "tool_result",
      "text",
      "text",
      "text",
      "text",
      "done",
    ]);
    expect(heard(audio)).toBe("Megnézem.|Kedd van.|Szép napot!|");
    expect(archived()).toEqual([
      { question: "Milyen nap van?", answer: "Kedd van. Szép napot!" },
    ]);
  });

  it("only streams the answer without an engine", async () => {
    const { llm } = scriptedLlm(answer("Szia!"));
    const { session, archived, events, audio, recorders } = setup(llm);

    await runTurn(session, "Szia", recorders);

    expect(events.at(-1)).toEqual({ type: "done", answer: "Szia!" });
    expect(audio).toEqual([]);
    expect(archived()).toEqual([{ question: "Szia", answer: "Szia!" }]);
  });

  it("stops the answer when the speech fails", async () => {
    const { llm, signals } = gatedLlm("Megnézem. Egy pillanat");
    const { session, archived, recorders } = setup(llm);

    await expect(
      runTurn(session, "Milyen idő van?", {
        ...recorders,
        tts: textTts({ failOn: "Megnézem." }).engine,
      }),
    ).rejects.toThrow("Cannot say: Megnézem.");
    expect(signals[0].aborted).toBe(true);
    expect(archived()).toEqual([]);
  });

  it("stops the speech when the answer fails", async () => {
    const { llm } = scriptedLlm(new Error("connect ECONNREFUSED"));
    const { session, archived, audio, recorders } = setup(llm);

    await expect(
      runTurn(session, "Szia", { ...recorders, tts: textTts().engine }),
    ).rejects.toThrow("ECONNREFUSED");
    expect(audio).toEqual([]);
    expect(archived()).toEqual([]);
  });

  it("cancels and forgets the turn", async () => {
    const { llm, signals } = gatedLlm();
    const { session, archived, events, recorders } = setup(llm);
    const cancel = new AbortController();

    const turn = runTurn(session, "Elveszik", {
      ...recorders,
      tts: textTts().engine,
      signal: cancel.signal,
    });
    await vi.waitFor(() => expect(events).toHaveLength(1));
    cancel.abort();

    await expect(turn).rejects.toThrow();
    expect(signals[0].aborted).toBe(true);
    expect(archived()).toEqual([]);
  });
});
