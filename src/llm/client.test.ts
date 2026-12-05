import { afterEach, describe, expect, it, vi } from "vitest";
import { createLlm } from "./client";

const fetchMock = vi.fn<typeof fetch>();
vi.stubGlobal("fetch", fetchMock);
afterEach(() => fetchMock.mockReset());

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
    const llm = createLlm({
      provider: "ollama",
      baseUrl: "http://ollama.test/v1",
      model: "bendeguz-qwen",
    });

    expect(await ask(llm)).toMatchObject(reply);
    const { url, body } = request();
    expect(url).toBe("http://ollama.test/v1/chat/completions");
    expect(body.model).toBe("bendeguz-qwen");
    expect(body).not.toHaveProperty("temperature");
    expect(body).not.toHaveProperty("reasoning_effort");
  });

  it("talks to OpenAI without thinking, with its sampling parameters", async () => {
    fetchMock.mockResolvedValue(completion());
    const llm = createLlm({
      provider: "openai",
      apiKey: "secret",
      model: "gpt-6-luna",
    });

    expect(await ask(llm)).toMatchObject(reply);
    expect(request().body).toMatchObject({
      model: "gpt-6-luna",
      reasoning_effort: "none",
      temperature: 0.75,
    });
  });
});
