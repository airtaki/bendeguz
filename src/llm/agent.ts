import type { ChatCompletionMessageParam } from "openai/resources/chat/completions";
import { executeTool, toOpenAITools, type AnyTool } from "../tools/define";
import { trace } from "../libs/log.lib";
import type { Llm } from "./client";

export type Agent = {
  /** Sends a question, runs the tool calls it leads to, returns the answer. */
  ask(question: string): Promise<string>;
};

/** A conversation with its own history, running tool calls in a loop. */
export function createAgent({
  llm,
  tools,
  systemPrompt,
  maxSteps = 8,
}: {
  llm: Llm;
  tools: AnyTool[];
  /** Sent first in every request; not part of the stored conversation. */
  systemPrompt?: string;
  maxSteps?: number;
}): Agent {
  const messages: ChatCompletionMessageParam[] = [];
  const toolDefs = toOpenAITools(tools);
  const preamble: ChatCompletionMessageParam[] = systemPrompt
    ? [{ role: "system", content: systemPrompt }]
    : [];

  async function runTurn(question: string): Promise<string> {
    messages.push({ role: "user", content: question });

    for (let step = 0; step < maxSteps; step++) {
      const msg = await llm.complete({
        messages: [...preamble, ...messages],
        tools: toolDefs,
      });
      messages.push(msg);

      const calls = msg.tool_calls ?? [];
      if (!calls.length) return msg.content ?? "";

      for (const c of calls) {
        if (c.type !== "function") continue;
        trace(`→ ${c.function.name} ${c.function.arguments}`);
        const result = await executeTool(
          tools,
          c.function.name,
          c.function.arguments,
        );
        trace(`← ${result}`);
        messages.push({ role: "tool", tool_call_id: c.id, content: result });
      }
    }

    return `Reached max steps without a definitive answer`;
  }

  return {
    async ask(question) {
      // If the turn fails (e.g. the LLM server is down), drop its half-written
      // messages, so the next question does not start from a broken history.
      const start = messages.length;
      try {
        return await runTurn(question);
      } catch (e) {
        messages.length = start;
        throw e;
      }
    },
  };
}
