import { afterEach, describe, expect, it, vi } from "vitest";
import { createQueue } from "../libs/queue.lib";
import { createElevenLabsTts, type Socket } from "./elevenlabs";

/** A WebSocket stand-in: records what is sent, plays the server's part. */
class FakeSocket implements Socket {
  onopen: Socket["onopen"] = null;
  onmessage: Socket["onmessage"] = null;
  onerror: Socket["onerror"] = null;
  onclose: Socket["onclose"] = null;
  sent: Record<string, unknown>[] = [];
  closed = false;

  constructor(readonly url: string) {}

  send(data: string) {
    this.sent.push(JSON.parse(data));
  }
  close() {
    this.closed = true;
  }
  open() {
    this.onopen?.(new Event("open"));
  }
  receive(message: object) {
    this.onmessage?.(
      new MessageEvent("message", { data: JSON.stringify(message) }),
    );
  }
  serverClose(code: number, reason = "") {
    this.onclose?.(new CloseEvent("close", { code, reason }));
  }
}

let sockets: FakeSocket[] = [];
/** The engine with a model, its sockets collected in `sockets`. */
const engine = (model: string) =>
  createElevenLabsTts(
    { apiKey: "secret", voiceId: "voice-1", model },
    {
      openSocket: (url) => {
        const socket = new FakeSocket(url);
        sockets.push(socket);
        return socket;
      },
    },
  );
const tts = engine("eleven_flash_v2_5");
afterEach(() => {
  sockets = [];
  vi.useRealTimers();
});

const b64 = (...bytes: number[]) => Buffer.from(bytes).toString("base64");
const audio = (...bytes: number[]) => ({ audio: b64(...bytes), isFinal: null });
const final = { audio: null, isFinal: true };

/** Lets pending promises and generator steps run. */
const settle = () => new Promise((resolve) => setImmediate(resolve));

/** Starts reading the audio of the sentences; resolves to all of it. */
const synthesize = (
  sentences: AsyncIterable<string>,
  signal?: AbortSignal,
  engine = tts,
) => {
  const chunks: number[][] = [];
  const done = (async () => {
    for await (const chunk of engine.synthesize(sentences, { signal })) {
      chunks.push([...chunk]);
    }
    return chunks;
  })();
  return { chunks, done };
};

describe("createElevenLabsTts", () => {
  it("speaks 24 kHz PCM", () => {
    expect(tts.format).toEqual({ sampleRate: 24_000 });
  });

  it("sends each sentence as it arrives, and yields the audio in order", async () => {
    const sentences = createQueue<string>();
    const { chunks, done } = synthesize(sentences);
    await settle();
    expect(sockets).toHaveLength(0); // no sentence, no connection yet

    sentences.push("Megnézem.");
    await settle();
    const [socket] = sockets;
    const url = new URL(socket.url);
    expect(url.origin + url.pathname).toBe(
      "wss://api.elevenlabs.io/v1/text-to-speech/voice-1/stream-input",
    );
    expect(Object.fromEntries(url.searchParams)).toEqual({
      model_id: "eleven_flash_v2_5",
      output_format: "pcm_24000",
      language_code: "hu",
      apply_text_normalization: "on",
      inactivity_timeout: "180",
    });

    socket.open();
    await settle();
    socket.receive(audio(1, 2));
    await settle();
    expect(chunks).toEqual([[1, 2]]); // heard before the next sentence

    sentences.push("Derült idő van.");
    sentences.end();
    await settle();
    socket.receive(audio(3));
    socket.receive(final);

    expect(await done).toEqual([[1, 2], [3]]);
    expect(socket.sent).toEqual([
      { text: " ", "xi-api-key": "secret" },
      { text: "Megnézem. ", flush: true },
      { text: "Derült idő van. ", flush: true },
      { text: "" },
    ]);
    expect(socket.closed).toBe(true);
  });

  it("fixes the language only for the models that take one", async () => {
    const params = async (model: string) => {
      const sentences = createQueue<string>();
      sentences.push("Szia.");
      synthesize(sentences, undefined, engine(model));
      await settle();
      return Object.fromEntries(new URL(sockets.at(-1)!.url).searchParams);
    };

    expect(await params("eleven_turbo_v2_5")).toMatchObject({
      model_id: "eleven_turbo_v2_5",
      language_code: "hu",
    });
    const multilingual = await params("eleven_multilingual_v2");
    expect(multilingual).toMatchObject({
      model_id: "eleven_multilingual_v2",
      apply_text_normalization: "on",
    });
    expect(multilingual).not.toHaveProperty("language_code");
  });

  it("names the model when the connection fails", async () => {
    const sentences = createQueue<string>();
    sentences.push("Szia.");
    const { done } = synthesize(sentences, undefined, engine("eleven_v3"));
    await settle();
    sockets[0].onerror?.(new Event("error"));
    sockets[0].serverClose(1006);

    await expect(done).rejects.toThrow(
      "Cannot reach ElevenLabs, or its model eleven_v3 cannot stream over a WebSocket.",
    );
  });

  it("connects to nobody when there is nothing to say", async () => {
    const sentences = createQueue<string>();
    sentences.end();
    expect(await synthesize(sentences).done).toEqual([]);
    expect(sockets).toHaveLength(0);
  });

  it("reports ElevenLabs' error without the key", async () => {
    const sentences = createQueue<string>();
    sentences.push("Szia.");
    const { done } = synthesize(sentences);
    await settle();
    sockets[0].open();
    sockets[0].receive({
      message: "Invalid API key",
      error: "invalid_api_key",
      code: 1008,
    });
    sockets[0].serverClose(1008, "Invalid API key");

    const error = await done.catch((e: Error) => e);
    expect((error as Error).message).toBe(
      "ElevenLabs: Invalid API key (invalid_api_key)",
    );
    expect((error as Error).message).not.toContain("secret");
  });

  it("fails if the connection closes before the audio is over", async () => {
    const sentences = createQueue<string>();
    sentences.push("Szia.");
    const { done } = synthesize(sentences);
    await settle();
    sockets[0].open();
    sockets[0].serverClose(1011, "Internal error");

    await expect(done).rejects.toThrow(
      "ElevenLabs closed the connection (code 1011: Internal error).",
    );
  });

  it("rejects a message of unexpected shape", async () => {
    const sentences = createQueue<string>();
    sentences.push("Szia.");
    const { done } = synthesize(sentences);
    await settle();
    sockets[0].open();
    sockets[0].receive({ audio: 42 });

    await expect(done).rejects.toThrow(/Unexpected message from ElevenLabs/);
  });

  it("gives up if the audio does not finish in time", async () => {
    vi.useFakeTimers();
    const sentences = createQueue<string>();
    sentences.push("Szia.");
    sentences.end();
    const { done } = synthesize(sentences);
    const failed = expect(done).rejects.toThrow(
      "ElevenLabs stopped answering: nothing arrived for 10 s.",
    );
    await vi.advanceTimersByTimeAsync(0);
    sockets[0].open();
    await vi.advanceTimersByTimeAsync(9_000);
    sockets[0].receive(audio(1)); // a message restarts the wait
    await vi.advanceTimersByTimeAsync(9_000);
    sockets[0].receive(audio(2));
    await vi.advanceTimersByTimeAsync(10_000);

    await failed;
    expect(sockets[0].closed).toBe(true);
  });

  it("waits for the model as long as it takes before the input ends", async () => {
    vi.useFakeTimers();
    const sentences = createQueue<string>();
    sentences.push("Megnézem.");
    const { done } = synthesize(sentences);
    await vi.advanceTimersByTimeAsync(0);
    sockets[0].open();
    sockets[0].receive(audio(1));
    await vi.advanceTimersByTimeAsync(60_000); // a tool or a slow model
    sentences.end();
    await vi.advanceTimersByTimeAsync(0);
    sockets[0].receive(final);

    expect(await done).toEqual([[1]]);
  });

  it("stops and closes the connection when cancelled", async () => {
    const sentences = createQueue<string>();
    sentences.push("Szia.");
    const controller = new AbortController();
    const { done } = synthesize(sentences, controller.signal);
    await settle();
    sockets[0].open();
    controller.abort(new Error("cancelled"));

    await expect(done).rejects.toThrow("cancelled");
    expect(sockets[0].closed).toBe(true);
  });
});
