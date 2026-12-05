import { describe, expect, it } from "vitest";
import type { ChatCompletionMessageParam } from "openai/resources/chat/completions";
import { trimHistory } from "./history";

const user = (content: string): ChatCompletionMessageParam => ({
  role: "user",
  content,
});
const assistant = (content: string): ChatCompletionMessageParam => ({
  role: "assistant",
  content,
});
const toolCall = (id: string): ChatCompletionMessageParam => ({
  role: "assistant",
  content: null,
  tool_calls: [
    { id, type: "function", function: { name: "note", arguments: "{}" } },
  ],
});
const toolResult = (
  id: string,
  content: string,
): ChatCompletionMessageParam => ({
  role: "tool",
  tool_call_id: id,
  content,
});

const size = (messages: ChatCompletionMessageParam[]) =>
  messages.reduce((sum, m) => sum + JSON.stringify(m).length, 0);

const turn1 = [user("első"), assistant("egy")];
const turn2 = [
  user("második"),
  toolCall("call_1"),
  toolResult("call_1", "x".repeat(200)),
  assistant("kettő"),
];
const turn3 = [user("harmadik"), assistant("három")];
const history = [...turn1, ...turn2, ...turn3];

describe("trimHistory", () => {
  it("keeps everything that fits in the budget", () => {
    expect(trimHistory(history, size(history))).toEqual({
      kept: history,
      droppedTurns: 0,
    });
  });

  it("forgets the oldest whole turns first", () => {
    const budget = size([...turn2, ...turn3]);
    expect(trimHistory(history, budget)).toEqual({
      kept: [...turn2, ...turn3],
      droppedTurns: 1,
    });
  });

  it("never separates a tool result from its call", () => {
    // One character short of keeping turn 2: it goes as a whole, never just
    // its first messages.
    const budget = size([...turn2, ...turn3]) - 1;
    expect(trimHistory(history, budget)).toEqual({
      kept: turn3,
      droppedTurns: 2,
    });
  });

  it("keeps the latest turn even when it is over the budget alone", () => {
    expect(trimHistory(history, 0)).toEqual({ kept: turn3, droppedTurns: 2 });
  });

  it("handles an empty history", () => {
    expect(trimHistory([], 0)).toEqual({ kept: [], droppedTurns: 0 });
  });
});
