import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import type {
  ChatCompletionMessage,
  ChatCompletionMessageParam,
} from "openai/resources/chat/completions";
import { defineTool } from "../tools/define";
import { trace } from "../libs/log.lib";
import { createAgent, type AgentEvent } from "./agent";
import { answer, scriptedLlm, toolCalls } from "./fake-llm";

vi.mock("../libs/log.lib", () => ({ trace: vi.fn() }));

// --- helpers ---------------------------------------------------------------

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

const collect = async (events: AsyncIterable<AgentEvent>) => {
  const all: AgentEvent[] = [];
  for await (const event of events) all.push(event);
  return all;
};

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

  it("keeps a local model's thinking with its tool call in the history", async () => {
    const call = {
      ...toolCalls(["note", { text: "tej" }]),
      reasoning: "Fel kell írnom.",
    };
    const { llm, requests } = scriptedLlm(call, answer("Felírtam."));
    await createAgent({ llm, tools: [note] }).ask("Írd fel: tej");

    expect(lastRequest(requests)[1]).toMatchObject({
      role: "assistant",
      reasoning: "Fel kell írnom.",
    });
  });

  it("drops the thinking from the history once the turn is over", async () => {
    const call = {
      ...toolCalls(["note", { text: "tej" }]),
      reasoning: "Fel kell írnom.",
    };
    const done = { ...answer("Felírtam."), reasoning: "Kész vagyok." };
    const { llm, requests } = scriptedLlm(call, done, answer("Szívesen."));
    const agent = createAgent({ llm, tools: [note] });

    await agent.ask("Írd fel: tej");
    await agent.ask("Köszi");
    expect(JSON.stringify(lastRequest(requests))).not.toContain("reasoning");
    expect(lastRequest(requests)).toHaveLength(5);
  });

  it("traces forgotten turns only after the done event", async () => {
    const { llm } = scriptedLlm(answer("A".repeat(300)), answer("B"));
    const agent = createAgent({ llm, tools: [], historyBudgetChars: 200 });
    await agent.ask("első");
    vi.mocked(trace).mockClear();

    const events = agent.stream("második");
    let event = await events.next();
    while (event.value?.type !== "done") event = await events.next();
    expect(trace).not.toHaveBeenCalled();
    await events.next();
    expect(trace).toHaveBeenCalledWith("History: forgot 1 old turn");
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

  it("lets the model only answer on its last step", async () => {
    const { llm, toolChoices } = scriptedLlm(
      toolCalls(["note", { text: "1" }]),
      answer("Felírtam az egyet, a többire nem jutott idő."),
    );
    const agent = createAgent({ llm, tools: [note], maxSteps: 2 });

    expect(await agent.ask("Írj fel sokat")).toBe(
      "Felírtam az egyet, a többire nem jutott idő.",
    );
    expect(toolChoices).toEqual([undefined, "none"]);
  });

  it("does not run or keep tool calls made on the last step anyway", async () => {
    noted.length = 0;
    const { llm, requests } = scriptedLlm(
      toolCalls(["note", { text: "késő" }]),
      answer("Itt vagyok."),
    );
    const agent = createAgent({ llm, tools: [note], maxSteps: 1 });

    expect(await agent.ask("végtelen")).toBe(
      "Reached max steps without a definitive answer",
    );
    expect(noted).toEqual([]);
    await agent.ask("megvagy?");
    expect(lastRequest(requests)).toEqual([
      { role: "user", content: "végtelen" },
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
  const systemPrompts = (requests: ChatCompletionMessageParam[][]) =>
    requests.map((r) => r[0].content);

  it("keeps the prompt as it was, so requests start the same", async () => {
    let memory = "semmi";
    const { llm, requests } = scriptedLlm(
      toolCalls(["note", { text: "kék" }]),
      answer("A"),
      answer("B"),
    );
    const agent = createAgent({
      llm,
      tools: [note],
      systemPrompt: () => `Emlékeid: ${memory}`,
    });

    await agent.ask("első");
    memory = "kék";
    await agent.ask("második");
    expect(systemPrompts(requests)).toEqual([
      "Emlékeid: semmi",
      "Emlékeid: semmi",
      "Emlékeid: semmi",
    ]);
  });

  it("calls it again once old turns are forgotten", async () => {
    let memory = "semmi";
    const { llm, requests } = scriptedLlm(
      answer("A".repeat(300)),
      answer("B"),
      answer("C"),
    );
    const agent = createAgent({
      llm,
      tools: [],
      systemPrompt: () => `Emlékeid: ${memory}`,
      historyBudgetChars: 200,
    });

    await agent.ask("első");
    memory = "kék";
    await agent.ask("második");
    // The last turn is always kept: the first is forgotten after the second.
    await agent.ask("harmadik");
    expect(systemPrompts(requests)).toEqual([
      "Emlékeid: semmi",
      "Emlékeid: semmi",
      "Emlékeid: kék",
    ]);
  });

  it("calls it again after a turn that failed", async () => {
    let memory = "semmi";
    const { llm, requests } = scriptedLlm(answer("A"), answer("B"));
    const failing = {
      async *stream() {
        throw new Error("down");
      },
    };
    let down = false;
    const agent = createAgent({
      llm: { ...llm, stream: (r) => (down ? failing.stream() : llm.stream(r)) },
      tools: [],
      systemPrompt: () => `Emlékeid: ${memory}`,
    });

    await agent.ask("első");
    memory = "kék";
    down = true;
    await expect(agent.ask("második")).rejects.toThrow("down");
    down = false;
    await agent.ask("harmadik");
    expect(systemPrompts(requests)).toEqual([
      "Emlékeid: semmi",
      "Emlékeid: kék",
    ]);
  });
});

describe("createAgent timing", () => {
  it("traces how long the first text and the whole answer took", async () => {
    vi.mocked(trace).mockClear();
    const { llm } = scriptedLlm(
      toolCalls(["note", { text: "tej" }]),
      answer("Felírtam."),
    );
    await createAgent({ llm, tools: [note] }).ask("Írd fel: tej");
    expect(trace).toHaveBeenLastCalledWith(
      expect.stringMatching(
        /^Timing: first text after \d+\.\d s, done after \d+\.\d s, 2 model calls$/,
      ),
    );
  });

  it("adds how much the model thought, across its calls", async () => {
    vi.mocked(trace).mockClear();
    const call = {
      ...toolCalls(["note", { text: "tej" }]),
      reasoning: "x".repeat(1200),
    };
    const done = { ...answer("Felírtam."), reasoning: "y".repeat(34) };
    const { llm } = scriptedLlm(call, done);
    await createAgent({ llm, tools: [note] }).ask("Írd fel: tej");
    expect(trace).toHaveBeenLastCalledWith(
      expect.stringMatching(
        /^Timing: thought 1,234 chars, first text after \d+\.\d s, done after \d+\.\d s, 2 model calls$/,
      ),
    );
  });

  it("says so when the model wrote no text", async () => {
    vi.mocked(trace).mockClear();
    const { llm } = scriptedLlm(answer(""));
    await createAgent({ llm, tools: [] }).ask("?");
    expect(trace).toHaveBeenLastCalledWith(
      expect.stringMatching(
        /^Timing: no text, done after \d+\.\d s, 1 model call$/,
      ),
    );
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

describe("createAgent streaming", () => {
  it("streams the text, also before a tool call, then the call, its result and the answer", async () => {
    const call = {
      ...toolCalls(["note", { text: "tej" }]),
      content: "Felírom. ",
    };
    const { llm } = scriptedLlm(call, answer("Kész, felírtam."));
    const agent = createAgent({ llm, tools: [note] });

    expect(await collect(agent.stream("Írd fel: tej"))).toEqual([
      { type: "text", text: "Felírom. " },
      { type: "tool_call", name: "note", arguments: '{"text":"tej"}' },
      { type: "tool_result", name: "note", result: "noted: tej" },
      { type: "text", text: "Kész, " },
      { type: "text", text: "felírtam." },
      { type: "done", answer: "Kész, felírtam." },
    ]);
  });

  it("announces a tool call before tracing it, so the front end can end its line", async () => {
    vi.mocked(trace).mockClear();
    const { llm } = scriptedLlm(
      toolCalls(["note", { text: "tej" }]),
      answer("Kész."),
    );
    const events = createAgent({ llm, tools: [note] }).stream("Írd fel");

    expect((await events.next()).value).toMatchObject({ type: "tool_call" });
    expect(trace).not.toHaveBeenCalled();
    await events.next();
    expect(trace).toHaveBeenCalledWith('→ note {"text":"tej"}');
    await collect(events);
  });

  it("streams the give-up message too", async () => {
    const { llm } = scriptedLlm(toolCalls(["note", { text: "1" }]));
    const agent = createAgent({ llm, tools: [note], maxSteps: 1 });

    const events = await collect(agent.stream("végtelen"));
    expect(events.slice(-2)).toEqual([
      { type: "text", text: "Reached max steps without a definitive answer" },
      { type: "done", answer: "Reached max steps without a definitive answer" },
    ]);
  });

  it("forgets a turn that is not read to the end", async () => {
    const { llm, requests } = scriptedLlm(
      answer("Egy hosszú válasz, amit félbeszakítanak."),
      answer("Itt vagyok."),
    );
    const agent = createAgent({ llm, tools: [] });

    const events = agent.stream("első");
    await events.next();
    await events.return(undefined);
    await agent.ask("megvagy?");
    expect(lastRequest(requests)).toEqual([
      { role: "user", content: "megvagy?" },
    ]);
  });

  it("does not call the model or a tool once cancelled", async () => {
    noted.length = 0;
    const controller = new AbortController();
    const { llm, requests } = scriptedLlm(
      toolCalls(["note", { text: "egy" }], ["note", { text: "kettő" }]),
      answer("Kész."),
    );
    const events = createAgent({ llm, tools: [note] }).stream("Írd fel", {
      signal: controller.signal,
    });

    expect((await events.next()).value).toMatchObject({ type: "tool_call" });
    await events.next(); // the first note ran
    controller.abort();
    await expect(collect(events)).rejects.toThrow(/abort/i);
    expect(noted).toEqual(["egy"]);
    expect(requests).toHaveLength(1);
  });

  it("passes the signal on to the model", async () => {
    const { llm, signals } = scriptedLlm(answer("Szia!"));
    const { signal } = new AbortController();

    await createAgent({ llm, tools: [] }).ask("Szia", { signal });
    expect(signals).toEqual([signal]);
  });
});
