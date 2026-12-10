import { describe, expect, it, vi } from "vitest";
import { createApp } from "../app";
import type { Config } from "../config";
import { trace } from "../libs/log.lib";
import { SafetyBlockError, type Llm } from "../llm/client";
import { answer, scriptedLlm, toolCalls } from "../llm/fake-llm";
import { openDatabase } from "../memory/database";
import { createApi, maxMessageChars } from "./routes";
import { createSessionStore } from "./sessions";

vi.mock("../libs/log.lib", () => ({ trace: vi.fn() }));

const token = "test-token-".padEnd(32, "x");
const auth = { Authorization: `Bearer ${token}` };
const config: Config = {
  persona: "bendeguz",
  llm: {
    provider: "ollama",
    baseUrl: "http://localhost:1/v1",
    model: "fake",
    thinking: true,
  },
};

/** The API over a real app, with an in-memory database and the given model. */
const setup = (llm: Llm) => {
  const db = openDatabase(":memory:");
  const app = createApp(config, { db, llm });
  const sessions = createSessionStore({ newSession: app.newSession });
  const api = createApi({ sessions, token });

  const newSession = async () => {
    const res = await api.request("/v1/sessions", {
      method: "POST",
      headers: auth,
    });
    return ((await res.json()) as { sessionId: string }).sessionId;
  };
  const send = (sessionId: string, body: unknown) =>
    api.request(`/v1/sessions/${sessionId}/messages`, {
      method: "POST",
      headers: { ...auth, "Content-Type": "application/json" },
      body: typeof body === "string" ? body : JSON.stringify(body),
    });
  const archived = () =>
    db.prepare("SELECT question, answer FROM turns").all() as {
      question: string;
      answer: string;
    }[];

  return { newSession, send, archived };
};

/** The events of a server-sent event stream, with their JSON data. */
const events = (body: string) =>
  body
    .trim()
    .split("\n\n")
    .map((block) => {
      const lines = block.split("\n");
      const field = (name: string) =>
        lines
          .filter((l) => l.startsWith(`${name}: `))
          .map((l) => l.slice(name.length + 2))
          .join("\n");
      return { event: field("event"), data: JSON.parse(field("data")) };
    });

/**
 * A model that starts its answer, then waits until released, or fails when
 * the request is cancelled.
 */
function gatedLlm() {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  const signals: AbortSignal[] = [];
  const llm: Llm = {
    provider: "ollama",
    model: "fake",
    async *stream({ signal }) {
      signals.push(signal!);
      yield { type: "text", text: "Egy pillanat" };
      signal!.throwIfAborted();
      await new Promise<void>((resolve, reject) => {
        void gate.then(resolve);
        signal!.addEventListener("abort", () => reject(signal!.reason));
      });
      yield { type: "message", message: answer("Egy pillanat") };
    },
  };
  return { llm, release, signals };
}

describe("POST /v1/sessions/:id/messages", () => {
  it("streams the answer as events, and archives the turn", async () => {
    const call = {
      ...toolCalls(["get_current_datetime", {}]),
      content: "Megnézem. ",
    };
    const { llm } = scriptedLlm(call, answer("Kedd van."));
    const { newSession, send, archived } = setup(llm);

    const res = await send(await newSession(), { text: " Milyen nap van? " });

    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("text/event-stream");
    const received = events(await res.text());
    expect(received.map((e) => e.event)).toEqual([
      "text",
      "tool_call",
      "tool_result",
      "text",
      "text",
      "done",
    ]);
    expect(received[0].data).toEqual({ text: "Megnézem. " });
    expect(received[1].data).toEqual({
      name: "get_current_datetime",
      arguments: "{}",
    });
    expect(received.at(-1)!.data).toEqual({ answer: "Kedd van." });
    expect(archived()).toEqual([
      { question: "Milyen nap van?", answer: "Kedd van." },
    ]);
  });

  it("answers 404 for a session that does not exist", async () => {
    const res = await setup(scriptedLlm().llm).send("nope", { text: "Szia" });
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "Session not found" });
  });

  it.each([
    ["not JSON", "Szia"],
    ["no text", {}],
    ["empty text", { text: "   " }],
    ["too long a text", { text: "a".repeat(maxMessageChars + 1) }],
  ])("answers 400 for %s", async (_, body) => {
    const { newSession, send } = setup(scriptedLlm().llm);
    const res = await send(await newSession(), body);

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      error: `Expected JSON: {"text": "…"}, 1–${maxMessageChars} characters`,
    });
  });

  it("answers 409 while the session is still answering", async () => {
    const { llm, release } = gatedLlm();
    const { newSession, send } = setup(llm);
    const id = await newSession();

    const first = await send(id, { text: "Első" });
    const second = await send(id, { text: "Második" });
    expect(second.status).toBe(409);
    expect(await second.json()).toEqual({
      error: "This session is still answering",
    });

    release();
    expect(events(await first.text()).at(-1)!.event).toBe("done");
    expect((await send(id, { text: "Harmadik" })).status).toBe(200);
  });

  it("reports a failure without its details, and does not archive it", async () => {
    vi.mocked(trace).mockClear();
    const { llm } = scriptedLlm(
      new Error("connect ECONNREFUSED 127.0.0.1:11434"),
    );
    const { newSession, send, archived } = setup(llm);

    const res = await send(await newSession(), { text: "Szia" });

    expect(events(await res.text())).toEqual([
      {
        event: "error",
        data: {
          message: "The answer failed; the server's log has the details.",
        },
      },
    ]);
    expect(archived()).toEqual([]);
    expect(trace).toHaveBeenCalledWith(
      expect.stringContaining("ECONNREFUSED 127.0.0.1:11434"),
    );
  });

  it("passes a safety block's advice on to the user", async () => {
    const advice = "OpenAI's safety system blocked this request. Rephrase it.";
    const { llm } = scriptedLlm(new SafetyBlockError(advice));
    const { newSession, send } = setup(llm);

    const res = await send(await newSession(), { text: "Szia" });
    expect(events(await res.text())).toEqual([
      { event: "error", data: { message: advice } },
    ]);
  });

  it("cancels and forgets the turn when the client goes away", async () => {
    vi.mocked(trace).mockClear();
    const { llm, release, signals } = gatedLlm();
    const { newSession, send, archived } = setup(llm);
    const id = await newSession();

    const res = await send(id, { text: "Elveszik" });
    const reader = res.body!.getReader();
    await reader.read(); // the answer has started
    await reader.cancel(); // and the client hangs up

    await vi.waitFor(() =>
      expect(trace).toHaveBeenCalledWith(
        "The client went away: answer cancelled.",
      ),
    );
    expect(signals[0].aborted).toBe(true);
    expect(archived()).toEqual([]);

    // The session is free again, and does not remember the lost turn.
    release();
    const next = await send(id, { text: "Megvagy?" });
    expect(next.status).toBe(200);
    expect(events(await next.text()).at(-1)!.event).toBe("done");
    expect(archived()).toEqual([
      { question: "Megvagy?", answer: "Egy pillanat" },
    ]);
  });
});
