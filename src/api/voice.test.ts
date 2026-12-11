import { upgradeWebSocket } from "@hono/node-server";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../app";
import type { Config } from "../config";
import type { Llm } from "../llm/client";
import { answer, gatedLlm, scriptedLlm } from "../llm/fake-llm";
import { openDatabase } from "../memory/database";
import type { TtsEngine } from "../voice/tts";
import { fakeStt, tone } from "../voice/fake-stt";
import { heard, textTts } from "../voice/fake-tts";
import type { SttEngine } from "../voice/stt";
import { listen } from "./listen";
import { createApi } from "./routes";
import { createSessionStore } from "./sessions";
import {
  maxSpeechSeconds,
  policyViolation,
  sessionEnded,
  type ServerMessage,
} from "./voice";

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

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

/** What a client got: JSON messages, and the speech's binary frames. */
type Received = ServerMessage | Uint8Array;
const isMessage = (m: Received): m is ServerMessage =>
  !(m instanceof Uint8Array);

/**
 * The real server, with the given model and engines, on a free port; `now`
 * is the sessions' clock.
 */
const start = async (
  llm: Llm,
  {
    tts,
    stt,
    now,
  }: { tts?: TtsEngine; stt?: SttEngine; now?: () => number } = {},
) => {
  const db = openDatabase(":memory:");
  const app = createApp(config, { db, llm });
  const sessions = createSessionStore({
    newSession: app.newSession,
    ...(now && { now }),
  });
  const api = createApi({
    sessions,
    token,
    voice: { upgradeWebSocket, ...(tts && { tts }), ...(stt && { stt }) },
  });
  const { server, close } = listen(api, { hostname: "127.0.0.1", port: 0 });
  await once(server, "listening");
  cleanups.push(() => db.close(), close);
  const base = `127.0.0.1:${(server.address() as AddressInfo).port}`;

  const post = (path: string) =>
    fetch(`http://${base}${path}`, { method: "POST", headers: auth });
  const newSession = async () =>
    ((await (await post("/v1/sessions")).json()) as { sessionId: string })
      .sessionId;
  const askTicket = (sessionId: string) =>
    post(`/v1/sessions/${sessionId}/voice`);
  const ticket = async (sessionId: string) =>
    ((await (await askTicket(sessionId)).json()) as { ticket: string }).ticket;

  /** Opens a voice socket with the ticket; rejects if the server refuses. */
  const open = (ticket: string) =>
    new Promise<Client>((resolve, reject) => {
      const ws = new WebSocket(`ws://${base}/v1/voice?ticket=${ticket}`);
      ws.binaryType = "arraybuffer";
      const received: Received[] = [];
      const closed = new Promise<CloseEvent>((r) =>
        ws.addEventListener("close", r),
      );
      ws.addEventListener("message", ({ data }) =>
        received.push(
          typeof data === "string"
            ? (JSON.parse(data) as ServerMessage)
            : new Uint8Array(data as ArrayBuffer),
        ),
      );
      ws.addEventListener("error", () => reject(new Error("Refused")));
      ws.addEventListener("open", () => {
        cleanups.push(() => ws.close());
        resolve({
          received,
          closed,
          send: (message: object | string) =>
            ws.send(
              typeof message === "string" ? message : JSON.stringify(message),
            ),
          speak: (audio: Uint8Array, frameBytes = 3200) => {
            ws.send(
              JSON.stringify({ type: "speech_start", sampleRate: 16_000 }),
            );
            for (let at = 0; at < audio.length; at += frameBytes) {
              ws.send(audio.slice(at, at + frameBytes));
            }
            ws.send(JSON.stringify({ type: "speech_end" }));
          },
          sendAudio: (audio: Uint8Array) => ws.send(audio.slice()),
          close: () => ws.close(),
          until: (type: ServerMessage["type"]) =>
            vi.waitFor(() =>
              expect(received.filter(isMessage).map((m) => m.type)).toContain(
                type,
              ),
            ),
        });
      });
    });

  const archived = () =>
    db.prepare("SELECT question, answer FROM turns").all() as {
      question: string;
      answer: string;
    }[];

  return { newSession, askTicket, ticket, open, archived };
};
type Client = {
  received: Received[];
  closed: Promise<CloseEvent>;
  send(message: object | string): void;
  /** Speaks `audio`: speech_start, its frames, speech_end. */
  speak(audio: Uint8Array, frameBytes?: number): void;
  sendAudio(audio: Uint8Array): void;
  close(): void;
  until(type: ServerMessage["type"]): Promise<void>;
};

describe("the voice socket", () => {
  it("streams the answer with its speech, and archives the turn", async () => {
    const { llm } = scriptedLlm(answer("Kedd van. Szép napot!"));
    const server = await start(llm, { tts: textTts().engine });
    const client = await server.open(
      await server.ticket(await server.newSession()),
    );

    client.send({ type: "message", text: " Milyen nap van? " });
    await client.until("audio_end");

    const messages = client.received.filter(isMessage);
    expect(messages[0]).toEqual({ type: "audio_start", sampleRate: 24_000 });
    expect(messages.at(-2)).toEqual({
      type: "done",
      answer: "Kedd van. Szép napot!",
    });
    expect(messages.at(-1)).toEqual({ type: "audio_end" });
    expect(
      messages
        .filter((m) => m.type === "text")
        .map((m) => m.text)
        .join(""),
    ).toBe("Kedd van. Szép napot!");
    const frames = client.received.filter((m) => m instanceof Uint8Array);
    expect(heard(frames)).toBe("Kedd van.|Szép napot!|");
    expect(server.archived()).toEqual([
      { question: "Milyen nap van?", answer: "Kedd van. Szép napot!" },
    ]);
  });

  it("streams only the text without an engine", async () => {
    const { llm } = scriptedLlm(answer("Szia!"));
    const server = await start(llm);
    const client = await server.open(
      await server.ticket(await server.newSession()),
    );

    client.send({ type: "message", text: "Szia" });
    await client.until("done");

    expect(client.received).toEqual([
      { type: "text", text: "Szia!" },
      { type: "done", answer: "Szia!" },
    ]);
  });

  it("opens only with a ticket, and each ticket only once", async () => {
    const server = await start(scriptedLlm().llm);
    const ticket = await server.ticket(await server.newSession());

    await expect(server.open("made-up")).rejects.toThrow("Refused");
    await server.open(ticket);
    await expect(server.open(ticket)).rejects.toThrow("Refused");
  });

  it("cancels and forgets the turn, and answers the next one", async () => {
    const { llm, release, signals } = gatedLlm();
    const server = await start(llm, { tts: textTts().engine });
    const client = await server.open(
      await server.ticket(await server.newSession()),
    );

    client.send({ type: "message", text: "Elveszik" });
    await client.until("text");
    client.send({ type: "cancel" });
    await client.until("cancelled");

    expect(signals[0].aborted).toBe(true);
    expect(client.received.filter(isMessage).at(-1)).toEqual({
      type: "cancelled",
    });
    expect(server.archived()).toEqual([]);

    release();
    client.send({ type: "message", text: "Megvagy?" });
    await client.until("audio_end");
    expect(server.archived()).toEqual([
      { question: "Megvagy?", answer: "Egy pillanat" },
    ]);
  });

  it("cancels the turn when the client goes away", async () => {
    const { llm, signals } = gatedLlm();
    const server = await start(llm, { tts: textTts().engine });
    const client = await server.open(
      await server.ticket(await server.newSession()),
    );

    client.send({ type: "message", text: "Elveszik" });
    await client.until("text");
    client.close();

    await vi.waitFor(() => expect(signals[0].aborted).toBe(true));
    expect(server.archived()).toEqual([]);
  });

  it("reports a failure without its details", async () => {
    const { llm } = scriptedLlm(new Error("connect ECONNREFUSED"));
    const server = await start(llm, { tts: textTts().engine });
    const client = await server.open(
      await server.ticket(await server.newSession()),
    );

    client.send({ type: "message", text: "Szia" });
    await client.until("error");

    expect(client.received).toEqual([
      { type: "audio_start", sampleRate: 24_000 },
      {
        type: "error",
        message: "The answer failed; the server's log has the details.",
      },
    ]);
    expect(server.archived()).toEqual([]);
  });

  it.each([
    ["not JSON", "Szia"],
    ["an unknown message", { type: "hello" }],
    ["an empty question", { type: "message", text: "  " }],
  ])("closes the socket on %s", async (_, message) => {
    const server = await start(scriptedLlm().llm);
    const client = await server.open(
      await server.ticket(await server.newSession()),
    );

    client.send(message);
    const { code, reason } = await client.closed;

    expect(code).toBe(policyViolation);
    expect(reason).toBe("Expected JSON: a message, a cancel or a recording");
  });

  it("closes the socket on a second question while answering", async () => {
    const { llm, release } = gatedLlm();
    const server = await start(llm);
    const client = await server.open(
      await server.ticket(await server.newSession()),
    );

    client.send({ type: "message", text: "Első" });
    await client.until("text");
    client.send({ type: "message", text: "Második" });
    const { code, reason } = await client.closed;
    release();

    expect(code).toBe(policyViolation);
    expect(reason).toBe("This session is still answering");
  });

  describe("and the session's idle time", () => {
    const minutes = (n: number) => n * 60_000;

    it("keeps the session alive while the socket is used", async () => {
      let time = 0;
      const { llm } = scriptedLlm(answer("Szia!"));
      const server = await start(llm, { now: () => time });
      const id = await server.newSession();
      const client = await server.open(await server.ticket(id));

      time = minutes(20);
      client.send({ type: "message", text: "Szia" });
      await client.until("done");

      // 40 minutes since the socket opened, 20 since its last message.
      time = minutes(40);
      expect((await server.askTicket(id)).status).toBe(201);
    });

    it("closes a socket that stayed silent past it", async () => {
      let time = 0;
      const server = await start(scriptedLlm().llm, { now: () => time });
      const client = await server.open(
        await server.ticket(await server.newSession()),
      );

      time = minutes(31);
      client.send({ type: "message", text: "Megvagy?" });
      const { code, reason } = await client.closed;

      expect(code).toBe(sessionEnded);
      expect(reason).toBe("Session not found");
    });
  });
  describe("and spoken questions", () => {
    it("writes the question down, then answers it aloud", async () => {
      const { llm } = scriptedLlm(answer("Kedd van."));
      const stt = fakeStt("Milyen nap van?");
      const server = await start(llm, {
        tts: textTts().engine,
        stt: stt.engine,
      });
      const client = await server.open(
        await server.ticket(await server.newSession()),
      );
      const audio = tone(1.5);

      client.speak(audio);
      await client.until("audio_end");

      expect(stt.recordings).toEqual([audio]);
      const messages = client.received.filter(isMessage);
      expect(messages[0]).toEqual({
        type: "transcript",
        text: "Milyen nap van?",
      });
      expect(messages[1]).toEqual({ type: "audio_start", sampleRate: 24_000 });
      expect(messages.at(-1)).toEqual({ type: "audio_end" });
      expect(server.archived()).toEqual([
        { question: "Milyen nap van?", answer: "Kedd van." },
      ]);
    });

    it("hears nothing in silence, and asks the model nothing", async () => {
      const { llm, requests } = scriptedLlm();
      const stt = fakeStt("Köszönöm, hogy megnézted!");
      const server = await start(llm, { stt: stt.engine });
      const client = await server.open(
        await server.ticket(await server.newSession()),
      );

      client.speak(tone(2, 0));
      await client.until("transcript");

      expect(client.received).toEqual([{ type: "transcript", text: "" }]);
      expect(stt.recordings).toEqual([]);
      expect(requests).toEqual([]);
    });

    it("cancels while writing the question down", async () => {
      const stt = fakeStt("Elveszik", { gated: true });
      const server = await start(scriptedLlm().llm, { stt: stt.engine });
      const client = await server.open(
        await server.ticket(await server.newSession()),
      );

      client.speak(tone(1));
      await vi.waitFor(() => expect(stt.signals).toHaveLength(1));
      client.send({ type: "cancel" });
      await client.until("cancelled");

      expect(stt.signals[0]!.aborted).toBe(true);
      expect(client.received).toEqual([{ type: "cancelled" }]);
      expect(server.archived()).toEqual([]);
    });

    it("may interrupt an answer right after cancelling it", async () => {
      const { llm, release } = gatedLlm();
      const stt = fakeStt("Inkább ezt");
      const server = await start(llm, { stt: stt.engine });
      const client = await server.open(
        await server.ticket(await server.newSession()),
      );

      client.send({ type: "message", text: "Elveszik" });
      await client.until("text");
      client.send({ type: "cancel" });
      client.speak(tone(1));
      await client.until("transcript");
      release();
      await client.until("done");

      expect(client.received.filter(isMessage).map((m) => m.type)).toEqual([
        "text",
        "cancelled",
        "transcript",
        "text",
        "done",
      ]);
      expect(server.archived()).toEqual([
        { question: "Inkább ezt", answer: "Egy pillanat" },
      ]);
    });

    it("reports a failed recognition, and keeps the socket", async () => {
      const { llm } = scriptedLlm(answer("Szia!"));
      const stt = fakeStt(new Error("whisper.cpp: 500"));
      const server = await start(llm, { stt: stt.engine });
      const client = await server.open(
        await server.ticket(await server.newSession()),
      );

      client.speak(tone(1));
      await client.until("error");
      client.send({ type: "message", text: "Szia" });
      await client.until("done");

      expect(client.received.filter(isMessage)[0]).toEqual({
        type: "error",
        message: "The answer failed; the server's log has the details.",
      });
    });

    it.each([
      [
        "audio outside a recording",
        (c: Client) => c.sendAudio(tone(0.1)),
        "Audio is only expected while recording",
      ],
      [
        "the end of a recording never started",
        (c: Client) => c.send({ type: "speech_end" }),
        "Not recording",
      ],
      [
        "a second start",
        (c: Client) => {
          c.send({ type: "speech_start", sampleRate: 16_000 });
          c.send({ type: "speech_start", sampleRate: 16_000 });
        },
        "Already recording",
      ],
      [
        "a recording longer than allowed",
        (c: Client) => c.speak(tone(maxSpeechSeconds + 1, 0), 60_000),
        `A question may be spoken for ${maxSpeechSeconds} seconds`,
      ],
    ])("closes the socket on %s", async (_, act, expected) => {
      const stt = fakeStt("Szia");
      const server = await start(scriptedLlm().llm, { stt: stt.engine });
      const client = await server.open(
        await server.ticket(await server.newSession()),
      );

      act(client);
      const { code, reason } = await client.closed;

      expect(code).toBe(policyViolation);
      expect(reason).toBe(expected);
      expect(stt.recordings).toEqual([]);
    });

    it("refuses a recording without a speech engine", async () => {
      const server = await start(scriptedLlm().llm);
      const client = await server.open(
        await server.ticket(await server.newSession()),
      );

      client.send({ type: "speech_start", sampleRate: 16_000 });
      const { code, reason } = await client.closed;

      expect(code).toBe(policyViolation);
      expect(reason).toBe("This server cannot hear");
    });

    it("refuses a recording at another sample rate", async () => {
      const server = await start(scriptedLlm().llm, {
        stt: fakeStt("Szia").engine,
      });
      const client = await server.open(
        await server.ticket(await server.newSession()),
      );

      client.send({ type: "speech_start", sampleRate: 48_000 });
      const { code } = await client.closed;

      expect(code).toBe(policyViolation);
    });
  });
});
