import { afterEach, describe, expect, it, vi } from "vitest";
import type { ChatCompletionChunk } from "openai/resources/chat/completions";
import {
  createLlm,
  createMessageBuilder,
  maxCompletionTokens,
  timeouts,
  type CompletionChunk,
  type CompletionRequest,
  SafetyBlockError,
} from "./client";

const fetchMock = vi.fn<typeof fetch>();
vi.stubGlobal("fetch", fetchMock);
afterEach(() => {
  fetchMock.mockReset();
  vi.useRealTimers();
});

const reply = { role: "assistant", content: "Szia!", refusal: null };

/** One streamed chunk carrying the given delta. */
const chunk = (
  delta: ChatCompletionChunk.Choice.Delta,
): ChatCompletionChunk => ({
  id: "chatcmpl-1",
  object: "chat.completion.chunk",
  created: 0,
  model: "fake",
  choices: [{ index: 0, delta, finish_reason: null }],
});

/** A streamed answer, as server-sent events. */
const sse = (...chunks: ChatCompletionChunk[]) =>
  new Response(
    chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join("") +
      "data: [DONE]\n\n",
    { headers: { "content-type": "text/event-stream" } },
  );

/** An answer that starts with "Sz", then never goes on. */
const stalledAnswer: typeof fetch = async (_url, init) => {
  const first = `data: ${JSON.stringify(chunk({ content: "Sz" }))}\n\n`;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(first));
      init!.signal!.addEventListener("abort", () =>
        controller.error(init!.signal!.reason),
      );
    },
  });
  return new Response(body, {
    headers: { "content-type": "text/event-stream" },
  });
};

const completion = () =>
  sse(chunk({ role: "assistant", content: "Sz" }), chunk({ content: "ia!" }));

/** The URL and JSON body of the first request. */
const request = () => {
  const [url, init] = fetchMock.mock.calls[0];
  return { url: String(url), body: JSON.parse(init!.body as string) };
};

const collect = async (
  llm: ReturnType<typeof createLlm>,
  signal?: AbortSignal,
) => {
  const chunks: CompletionChunk[] = [];
  const request: CompletionRequest = {
    messages: [{ role: "user", content: "Szia" }],
    tools: [],
    signal,
  };
  for await (const c of llm.stream(request)) {
    chunks.push(c);
  }
  return chunks;
};

/** The whole message the model sent. */
const ask = async (llm: ReturnType<typeof createLlm>, signal?: AbortSignal) => {
  const last = (await collect(llm, signal)).at(-1);
  if (last?.type !== "message") throw new Error("no message at the end");
  return last.message;
};

describe("createLlm", () => {
  it("talks to Ollama, leaving its parameters to the Modelfile", async () => {
    fetchMock.mockResolvedValue(completion());
    const llm = createLlm(
      {
        provider: "ollama",
        baseUrl: "http://ollama.test/v1",
        model: "bendeguz-qwen",
        thinking: true,
      },
      { safetyIdentifier: "install-1" },
    );

    expect(await ask(llm)).toMatchObject(reply);
    const { url, body } = request();
    expect(url).toBe("http://ollama.test/v1/chat/completions");
    expect(body.model).toBe("bendeguz-qwen");
    expect(body.stream).toBe(true);
    expect(body).not.toHaveProperty("tool_choice");
    expect(body).not.toHaveProperty("temperature");
    expect(body).not.toHaveProperty("reasoning_effort");
    expect(body).not.toHaveProperty("safety_identifier");
  });

  it("turns a local model's thinking off when told to", async () => {
    fetchMock.mockResolvedValue(completion());
    const llm = createLlm({
      provider: "ollama",
      baseUrl: "http://ollama.test/v1",
      model: "bendeguz-qwen",
      thinking: false,
    });

    await ask(llm);
    expect(request().body.reasoning_effort).toBe("none");
  });

  it("talks to OpenAI without thinking, with its sampling parameters and the safety identifier", async () => {
    fetchMock.mockResolvedValue(completion());
    const llm = createLlm(
      { provider: "openai", apiKey: "secret", model: "gpt-6-luna" },
      { safetyIdentifier: "install-1" },
    );

    expect(await ask(llm)).toMatchObject(reply);
    const { body } = request();
    expect(body).toMatchObject({
      model: "gpt-6-luna",
      reasoning_effort: "none",
      temperature: 0.75,
      max_completion_tokens: maxCompletionTokens,
      safety_identifier: "install-1",
    });
  });

  it("sends no safety identifier when it has none", async () => {
    fetchMock.mockResolvedValue(completion());
    const llm = createLlm({ provider: "openai", apiKey: "secret", model: "m" });

    await ask(llm);
    expect(request().body).not.toHaveProperty("safety_identifier");
  });

  it("explains a safety block, once, with its request id", async () => {
    fetchMock.mockResolvedValue(
      Response.json(
        {
          error: {
            message: "Your request was flagged by our safety system.",
            type: "invalid_request_error",
            param: null,
            code: "pc_blocked",
          },
        },
        { status: 400, headers: { "x-request-id": "req_123" } },
      ),
    );
    const llm = createLlm({ provider: "openai", apiKey: "secret", model: "m" });

    const error = await ask(llm).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(SafetyBlockError);
    expect((error as Error).message).toMatch(
      /^OpenAI's safety system blocked this request\. Rephrase rather than repeat it; .* request id req_123\.$/,
    );
    expect(fetchMock).toHaveBeenCalledTimes(1); // a 400 is not retried
  });

  it("passes other API errors through", async () => {
    fetchMock.mockResolvedValue(
      Response.json(
        {
          error: {
            message: "Invalid model",
            type: "x",
            code: "model_not_found",
          },
        },
        { status: 404 },
      ),
    );
    const llm = createLlm({ provider: "openai", apiKey: "secret", model: "m" });
    await expect(ask(llm)).rejects.toThrow(/^404 Invalid model$/);
  });

  it("gives up on a request that never answers, after one retry", async () => {
    vi.useFakeTimers();
    // A server that accepts the request and never answers.
    fetchMock.mockImplementation(
      (_url, init) =>
        new Promise((_resolve, reject) =>
          init!.signal!.addEventListener("abort", () =>
            reject(init!.signal!.reason),
          ),
        ),
    );
    const llm = createLlm({ provider: "openai", apiKey: "secret", model: "m" });

    const failed = expect(ask(llm)).rejects.toThrow(/timed out/i);
    // Both tries time out; the retry waits less than a minute before it.
    await vi.advanceTimersByTimeAsync(3 * timeouts.openai.timeout);
    await failed;
    expect(fetchMock).toHaveBeenCalledTimes(1 + timeouts.openai.maxRetries);
  });

  it("asks for an answer without tool calls when told to", async () => {
    fetchMock.mockResolvedValue(completion());
    const llm = createLlm({ provider: "openai", apiKey: "secret", model: "m" });

    const chunks = llm.stream({
      messages: [{ role: "user", content: "Szia" }],
      tools: [],
      toolChoice: "none",
    });
    for await (const _ of chunks);
    expect(request().body.tool_choice).toBe("none");
  });

  it("streams the text piece by piece, then the whole message", async () => {
    fetchMock.mockResolvedValue(completion());
    const llm = createLlm({ provider: "openai", apiKey: "secret", model: "m" });

    expect(await collect(llm)).toEqual([
      { type: "text", text: "Sz" },
      { type: "text", text: "ia!" },
      { type: "message", message: reply },
    ]);
  });

  it("cancels a stream that stops sending", async () => {
    vi.useFakeTimers();
    fetchMock.mockImplementation(stalledAnswer);
    const llm = createLlm({ provider: "openai", apiKey: "secret", model: "m" });

    const failed = expect(collect(llm)).rejects.toThrow(
      `The model stopped answering: nothing arrived for ${timeouts.openai.timeout / 1000} s.`,
    );
    await vi.advanceTimersByTimeAsync(timeouts.openai.timeout);
    await failed;
  });

  it("does not start when the caller has already cancelled", async () => {
    fetchMock.mockResolvedValue(completion());
    const llm = createLlm({ provider: "openai", apiKey: "secret", model: "m" });

    await expect(ask(llm, AbortSignal.abort())).rejects.toThrow(/abort/i);
  });

  it("fails, rather than ends, when the caller cancels mid-answer", async () => {
    fetchMock.mockImplementation(stalledAnswer);
    const llm = createLlm({ provider: "openai", apiKey: "secret", model: "m" });
    const controller = new AbortController();
    const request: CompletionRequest = {
      messages: [{ role: "user", content: "Szia" }],
      tools: [],
      signal: controller.signal,
    };

    const chunks = llm.stream(request);
    expect((await chunks.next()).value).toEqual({ type: "text", text: "Sz" });
    controller.abort();
    await expect(chunks.next()).rejects.toThrow(/abort/i);
  });
});

describe("createMessageBuilder", () => {
  it("puts tool calls together from their pieces, keeping the text before them", () => {
    const message = createMessageBuilder();
    for (const delta of [
      { role: "assistant", content: "Megnézem. " },
      {
        tool_calls: [
          {
            index: 0,
            id: "call_a",
            type: "function",
            function: { name: "weather", arguments: '{"ci' },
          },
        ],
      },
      { tool_calls: [{ index: 0, function: { arguments: 'ty":"Pécs"}' } }] },
      {
        tool_calls: [
          {
            index: 1,
            id: "call_b",
            type: "function",
            function: { name: "datetime", arguments: "{}" },
          },
        ],
      },
    ] as ChatCompletionChunk.Choice.Delta[]) {
      message.add(chunk(delta));
    }

    expect(message.build()).toEqual({
      role: "assistant",
      content: "Megnézem. ",
      refusal: null,
      tool_calls: [
        {
          id: "call_a",
          type: "function",
          function: { name: "weather", arguments: '{"city":"Pécs"}' },
        },
        {
          id: "call_b",
          type: "function",
          function: { name: "datetime", arguments: "{}" },
        },
      ],
    });
  });

  it("keeps a local model's thinking with the message, but not as text", () => {
    const message = createMessageBuilder();
    const thinking = (reasoning: string) =>
      chunk({ reasoning } as ChatCompletionChunk.Choice.Delta);

    expect(message.add(thinking("A user az időt "))).toBeUndefined();
    expect(message.add(thinking("kérdezi."))).toBeUndefined();
    expect(message.add(chunk({ content: "Tíz óra van." }))).toBe(
      "Tíz óra van.",
    );
    expect(message.build()).toEqual({
      role: "assistant",
      content: "Tíz óra van.",
      refusal: null,
      reasoning: "A user az időt kérdezi.",
    });
  });

  it("returns only the text a chunk carried", () => {
    const message = createMessageBuilder();
    expect(message.add(chunk({ content: "Szia" }))).toBe("Szia");
    expect(message.add(chunk({ role: "assistant" }))).toBeUndefined();
    expect(message.build()).toEqual({
      role: "assistant",
      content: "Szia",
      refusal: null,
    });
  });
});
