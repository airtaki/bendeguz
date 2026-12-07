import { afterEach, describe, expect, it, vi } from "vitest";
import { createLlm, maxCompletionTokens, timeouts } from "./client";

const fetchMock = vi.fn<typeof fetch>();
vi.stubGlobal("fetch", fetchMock);
afterEach(() => {
  fetchMock.mockReset();
  vi.useRealTimers();
});

const reply = { role: "assistant", content: "Szia!", refusal: null };

const completion = () =>
  Response.json({
    id: "chatcmpl-1",
    object: "chat.completion",
    created: 0,
    model: "fake",
    choices: [{ index: 0, message: reply, finish_reason: "stop" }],
  });

/** The URL and JSON body of the first request. */
const request = () => {
  const [url, init] = fetchMock.mock.calls[0];
  return { url: String(url), body: JSON.parse(init!.body as string) };
};

const ask = (llm: ReturnType<typeof createLlm>) =>
  llm.complete({ messages: [{ role: "user", content: "Szia" }], tools: [] });

describe("createLlm", () => {
  it("talks to Ollama, leaving its parameters to the Modelfile", async () => {
    fetchMock.mockResolvedValue(completion());
    const llm = createLlm(
      {
        provider: "ollama",
        baseUrl: "http://ollama.test/v1",
        model: "bendeguz-qwen",
      },
      { safetyIdentifier: "install-1" },
    );

    expect(await ask(llm)).toMatchObject(reply);
    const { url, body } = request();
    expect(url).toBe("http://ollama.test/v1/chat/completions");
    expect(body.model).toBe("bendeguz-qwen");
    expect(body).not.toHaveProperty("temperature");
    expect(body).not.toHaveProperty("reasoning_effort");
    expect(body).not.toHaveProperty("safety_identifier");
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

    await expect(ask(llm)).rejects.toThrow(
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
});
