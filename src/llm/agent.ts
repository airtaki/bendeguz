import type {
  ChatCompletionMessage,
  ChatCompletionMessageParam,
} from "openai/resources/chat/completions";
import {
  cleanArguments,
  executeTool,
  toOpenAITools,
  type AnyTool,
} from "../tools/define";
import { trace } from "../libs/log.lib";
import type { Llm } from "./client";
import { trimHistory } from "./history";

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
  historyBudgetChars = 12_000,
}: {
  llm: Llm;
  tools: AnyTool[];
  /**
   * Sent first in every request; not part of the stored conversation. A
   * function is called for every request, so the prompt can change between
   * them (e.g. when the agent saves a new fact to its memory).
   */
  systemPrompt?: string | (() => string);
  maxSteps?: number;
  /**
   * How much of the conversation is kept, in characters (about 3–4 characters
   * a token). The oldest whole turns are forgotten beyond it, so that the
   * system prompt, the tools, the history and the next turn fit in a local
   * model's 8k context window.
   */
  historyBudgetChars?: number;
}): Agent {
  const messages: ChatCompletionMessageParam[] = [];
  const toolDefs = toOpenAITools(tools);
  const preamble = (): ChatCompletionMessageParam[] => {
    const content =
      typeof systemPrompt === "function" ? systemPrompt() : systemPrompt;
    return content ? [{ role: "system", content }] : [];
  };

  /** The model's message as it is kept: with cleaned tool call arguments. */
  const forHistory = (msg: ChatCompletionMessage): ChatCompletionMessage =>
    msg.tool_calls
      ? {
          ...msg,
          tool_calls: msg.tool_calls.map((c) =>
            c.type === "function"
              ? {
                  ...c,
                  function: {
                    ...c.function,
                    arguments: cleanArguments(
                      tools,
                      c.function.name,
                      c.function.arguments,
                    ),
                  },
                }
              : c,
          ),
        }
      : msg;

  async function runTurn(question: string): Promise<string> {
    messages.push({ role: "user", content: question });

    for (let step = 0; step < maxSteps; step++) {
      const msg = await llm.complete({
        messages: [...preamble(), ...messages],
        tools: toolDefs,
      });
      messages.push(forHistory(msg));

      // The tools run, and the trace shows, what the model actually sent.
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

  function forgetOldTurns() {
    const { kept, droppedTurns } = trimHistory(messages, historyBudgetChars);
    if (!droppedTurns) return;
    messages.splice(0, messages.length - kept.length);
    trace(
      `History: forgot ${droppedTurns} old turn${droppedTurns > 1 ? "s" : ""}`,
    );
  }

  return {
    async ask(question) {
      // If the turn fails (e.g. the LLM server is down), drop its half-written
      // messages, so the next question does not start from a broken history.
      const start = messages.length;
      let answer: string;
      try {
        answer = await runTurn(question);
      } catch (e) {
        messages.length = start;
        throw e;
      }
      forgetOldTurns();
      return answer;
    },
  };
}
