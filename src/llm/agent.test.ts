import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import type {
  ChatCompletionMessage,
  ChatCompletionMessageParam,
} from "openai/resources/chat/completions";
import { defineTool } from "../tools/define";
import { trace } from "../libs/log.lib";
import { createAgent } from "./agent";
import type { Llm } from "./client";

vi.mock("../libs/log.lib", () => ({ trace: vi.fn() }));

// --- helpers ---------------------------------------------------------------

const answer = (content: string): ChatCompletionMessage => ({
  role: "assistant",
  content,
  refusal: null,
});

let callId = 0;
const toolCalls = (
  ...calls: [name: string, args: object][]
): ChatCompletionMessage => ({
  role: "assistant",
  content: null,
  refusal: null,
  tool_calls: calls.map(([name, args]) => ({
    id: `call_${++callId}`,
    type: "function" as const,
    function: { name, arguments: JSON.stringify(args) },
  })),
});

/** An LLM that plays back the given replies and records what it was sent. */
function scriptedLlm(...replies: (ChatCompletionMessage | Error)[]) {
  const requests: ChatCompletionMessageParam[][] = [];
  const llm: Llm = {
    provider: "ollama",
    model: "fake",
    async complete({ messages }) {
      requests.push(structuredClone(messages));
      const reply = replies.shift();
      if (!reply) throw new Error("no scripted reply left");
      if (reply instanceof Error) throw reply;
      return reply;
    },
  };
  return { llm, requests };
}

const noted: string[] = [];
const note = defineTool({
  name: "note",
  description: "Writes down a text.",
  schema: z.object({ text: z.string() }),
  run: ({ text }) => {
    noted.push(text);
    return `noted: ${text}`;
  },
});

const lastRequest = (requests: ChatCompletionMessageParam[][]) =>
  requests[requests.length - 1];

// --- tests -----------------------------------------------------------------

describe("createAgent", () => {
  it("returns a plain answer and sends the question to the model", async () => {
    const { llm, requests } = scriptedLlm(answer("Szia!"));
    const agent = createAgent({ llm, tools: [note] });

    expect(await agent.ask("Szia")).toBe("Szia!");
    expect(requests).toEqual([[{ role: "user", content: "Szia" }]]);
  });

  it("runs a tool call and sends its result back to the model", async () => {
    const call = toolCalls(["note", { text: "tej" }]);
    const { llm, requests } = scriptedLlm(call, answer("Felírtam."));
    const agent = createAgent({ llm, tools: [note] });

    expect(await agent.ask("Írd fel: tej")).toBe("Felírtam.");
    expect(lastRequest(requests).slice(-1)).toEqual([
      {
        role: "tool",
        tool_call_id: call.tool_calls![0].id,
        content: "noted: tej",
      },
    ]);
  });

  it("keeps tool calls with cleaned arguments, but runs what was sent", async () => {
    noted.length = 0;
    const garbled: ChatCompletionMessage = {
      role: "assistant",
      content: null,
      refusal: null,
      tool_calls: [
        {
          id: "call_a",
          type: "function",
          function: {
            name: "note",
            arguments: '{"text":"tej","} sorry, this is analysis":1}',
          },
        },
        {
          id: "call_b",
          type: "function",
          function: { name: "note", arguments: '{"text":"x",} oops' },
        },
      ],
    };
    const { llm, requests } = scriptedLlm(garbled, answer("Kész."));
    await createAgent({ llm, tools: [note] }).ask("Írd fel: tej");

    expect(noted).toEqual(["tej"]);
    const stored = lastRequest(requests)[1] as ChatCompletionMessage;
    expect(
      stored.tool_calls!.map(
        (c) => c.type === "function" && c.function.arguments,
      ),
    ).toEqual(['{"text":"tej"}', "{}"]);
    expect(lastRequest(requests).at(-1)).toMatchObject({
      role: "tool",
      tool_call_id: "call_b",
      content: "Invalid arguments for tool note: not valid JSON",
    });
  });

  it("runs several tool calls of one message in order", async () => {
    noted.length = 0;
    const { llm } = scriptedLlm(
      toolCalls(["note", { text: "egy" }], ["note", { text: "kettő" }]),
      answer("Kész."),
    );
    await createAgent({ llm, tools: [note] }).ask("Írd fel mindkettőt");
    expect(noted).toEqual(["egy", "kettő"]);
  });

  it("reports a failing tool call to the model instead of failing", async () => {
    const { llm, requests } = scriptedLlm(
      toolCalls(["missing_tool", {}]),
      answer("Ez nem sikerült."),
    );
    const agent = createAgent({ llm, tools: [note] });

    expect(await agent.ask("Próbáld")).toBe("Ez nem sikerült.");
    expect(lastRequest(requests).at(-1)).toMatchObject({
      role: "tool",
      content: "Tool not found: missing_tool",
    });
  });

  it("keeps the conversation between questions", async () => {
    const { llm, requests } = scriptedLlm(answer("391"), answer("782"));
    const agent = createAgent({ llm, tools: [] });

    await agent.ask("17 × 23?");
    await agent.ask("És a duplája?");
    expect(lastRequest(requests)).toEqual([
      { role: "user", content: "17 × 23?" },
      answer("391"),
      { role: "user", content: "És a duplája?" },
    ]);
  });

  it("does not share the conversation between agents", async () => {
    const { llm, requests } = scriptedLlm(answer("A"), answer("B"));
    await createAgent({ llm, tools: [] }).ask("első");
    await createAgent({ llm, tools: [] }).ask("második");
    expect(lastRequest(requests)).toEqual([
      { role: "user", content: "második" },
    ]);
  });

  it("drops a failed turn from the conversation", async () => {
    const { llm, requests } = scriptedLlm(
      toolCalls(["note", { text: "x" }]),
      new Error("connection lost"),
      answer("Itt vagyok."),
    );
    const agent = createAgent({ llm, tools: [note] });

    await expect(agent.ask("elveszik")).rejects.toThrow("connection lost");
    await agent.ask("megvagy?");
    expect(lastRequest(requests)).toEqual([
      { role: "user", content: "megvagy?" },
    ]);
  });

  it("gives up after maxSteps model calls", async () => {
    const { llm, requests } = scriptedLlm(
      toolCalls(["note", { text: "1" }]),
      toolCalls(["note", { text: "2" }]),
      toolCalls(["note", { text: "3" }]),
    );
    const agent = createAgent({ llm, tools: [note], maxSteps: 3 });

    expect(await agent.ask("végtelen")).toBe(
      "Reached max steps without a definitive answer",
    );
    expect(requests).toHaveLength(3);
  });
});

describe("createAgent with a system prompt", () => {
  const system = { role: "system", content: "Te Proxima vagy." } as const;

  it("sends the system prompt first in every request", async () => {
    const { llm, requests } = scriptedLlm(
      toolCalls(["note", { text: "x" }]),
      answer("Kész."),
    );
    const agent = createAgent({
      llm,
      tools: [note],
      systemPrompt: "Te Proxima vagy.",
    });

    await agent.ask("Írd fel");
    expect(requests).toHaveLength(2);
    for (const request of requests) expect(request[0]).toEqual(system);
  });

  it("keeps it out of the conversation, so it is never repeated", async () => {
    const { llm, requests } = scriptedLlm(answer("A"), answer("B"));
    const agent = createAgent({
      llm,
      tools: [],
      systemPrompt: "Te Proxima vagy.",
    });

    await agent.ask("első");
    await agent.ask("második");
    expect(lastRequest(requests)).toEqual([
      system,
      { role: "user", content: "első" },
      answer("A"),
      { role: "user", content: "második" },
    ]);
  });
});

describe("createAgent with a system prompt function", () => {
  it("calls it for every request, so the prompt can change", async () => {
    let memory = "semmi";
    const { llm, requests } = scriptedLlm(answer("A"), answer("B"));
    const agent = createAgent({
      llm,
      tools: [],
      systemPrompt: () => `Emlékeid: ${memory}`,
    });

    await agent.ask("első");
    memory = "kék";
    await agent.ask("második");
    expect(requests.map((r) => r[0])).toEqual([
      { role: "system", content: "Emlékeid: semmi" },
      { role: "system", content: "Emlékeid: kék" },
    ]);
  });
});

describe("createAgent with a history budget", () => {
  it("forgets the oldest turns, keeping the system prompt first", async () => {
    const { llm, requests } = scriptedLlm(
      answer("A"),
      toolCalls(["note", { text: "x".repeat(300) }]),
      answer("B"),
      answer("C"),
      answer("D"),
    );
    const agent = createAgent({
      llm,
      tools: [note],
      systemPrompt: "Te Proxima vagy.",
      historyBudgetChars: 200,
    });

    await agent.ask("első");
    await agent.ask("második"); // a large turn, over the budget on its own
    await agent.ask("harmadik");
    await agent.ask("negyedik");

    expect(lastRequest(requests)).toEqual([
      { role: "system", content: "Te Proxima vagy." },
      { role: "user", content: "harmadik" },
      answer("C"),
      { role: "user", content: "negyedik" },
    ]);
    // Trimmed after every turn, so one turn goes at a time.
    expect(trace).toHaveBeenCalledWith("History: forgot 1 old turn");
  });
});
