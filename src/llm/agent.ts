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
import type { Llm, ModelMessage } from "./client";
import { trimHistory } from "./history";

/** What happens while the agent answers, in order. */
export type AgentEvent =
  /** A piece of the model's text, as it is written. */
  | { type: "text"; text: string }
  /** A tool call the model asked for, about to run. */
  | { type: "tool_call"; name: string; arguments: string }
  | { type: "tool_result"; name: string; result: string }
  /** The turn is over; the answer is the model's last message. */
  | { type: "done"; answer: string };

export type AskOptions = {
  /** Cancels the answer; the unfinished turn is then forgotten. */
  signal?: AbortSignal;
};

export type Agent = {
  /**
   * Sends a question and streams the answer: all of the model's text as it
   * is written (also what it says before a tool call, e.g. "I'll check"),
   * the tool calls and their results, and finally the answer. A turn that
   * fails, is cancelled, or is not read to the end is forgotten.
   */
  stream(question: string, options?: AskOptions): AsyncGenerator<AgentEvent>;
  /** Sends a question, runs the tool calls it leads to, returns the answer. */
  ask(question: string, options?: AskOptions): Promise<string>;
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
   * function is called again only when the history changes at its start
   * anyway (old turns forgotten, a turn dropped), so the prompt's text can
   * change (e.g. the memory), yet every request starts the same as the one
   * before: the model server reuses what it has already read of it, and a
   * local model answers sooner. What the agent saves meanwhile, the model
   * sees in the history, as its own tool calls.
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
  let prompt: string | undefined;
  let promptStale = true;
  const preamble = (): ChatCompletionMessageParam[] => {
    if (promptStale) {
      prompt =
        typeof systemPrompt === "function" ? systemPrompt() : systemPrompt;
      promptStale = false;
    }
    return prompt ? [{ role: "system", content: prompt }] : [];
  };

  /** How long the last finished turn took, for the trace. */
  let timing = {
    start: 0,
    firstText: undefined as number | undefined,
    calls: 0,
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

  /** Runs one turn, streaming its events; returns the answer. */
  async function* runTurn(
    question: string,
    signal: AbortSignal | undefined,
  ): AsyncGenerator<AgentEvent, string> {
    messages.push({ role: "user", content: question });
    timing = { start: performance.now(), firstText: undefined, calls: 0 };

    for (let step = 0; step < maxSteps; step++) {
      // A cancelled turn stops at the next step, even if nothing was
      // listening when the signal fired.
      signal?.throwIfAborted();
      // The last step may only answer, so the user learns in the model's own
      // words what was done and what was left undone.
      const lastStep = step === maxSteps - 1;
      let msg: ChatCompletionMessage | undefined;
      timing.calls++;
      for await (const chunk of llm.stream({
        messages: [...preamble(), ...messages],
        tools: toolDefs,
        ...(lastStep && { toolChoice: "none" as const }),
        signal,
      })) {
        if (chunk.type === "text") {
          timing.firstText ??= performance.now();
          yield chunk;
        } else msg = chunk.message;
      }
      if (!msg) throw new Error("The model's answer ended without a message.");

      // The tools run, and the trace shows, what the model actually sent.
      const calls = msg.tool_calls ?? [];
      // A model that calls tools anyway (Ollama ignores toolChoice): its
      // calls are not run, nor kept, since a call without a result would
      // break the history.
      if (lastStep && calls.length) break;
      messages.push(forHistory(msg));
      if (!calls.length) return msg.content ?? "";

      for (const c of calls) {
        if (c.type !== "function") continue;
        signal?.throwIfAborted();
        const { name, arguments: args } = c.function;
        // Announced before the trace, so a front end can end its line first.
        yield { type: "tool_call", name, arguments: args };
        trace(`→ ${name} ${args}`);
        const result = await executeTool(tools, name, args);
        trace(`← ${result}`);
        messages.push({ role: "tool", tool_call_id: c.id, content: result });
        yield { type: "tool_result", name, result };
      }
    }

    const giveUp = "Reached max steps without a definitive answer";
    yield { type: "text", text: giveUp };
    return giveUp;
  }

  /**
   * Tidies up after a finished turn. The model's thinking is dropped from the
   * turn: it was needed while the turn ran (Qwen answers empty after a tool
   * call without it), but Gemma's and Qwen's model cards both ask for final
   * answers only in the history, and kept thinking would fill the history
   * budget in a turn or two. Then the oldest turns beyond the budget go.
   */
  function endTurn(start: number) {
    let thought = 0;
    for (let i = start; i < messages.length; i++) {
      if ("reasoning" in messages[i]) {
        const { reasoning, ...rest } = messages[i] as ModelMessage;
        thought += reasoning?.length ?? 0;
        messages[i] = rest;
      }
    }
    traceTiming(thought);
    forgetOldTurns();
  }

  /**
   * How long the user waited: for the first text, for the whole answer; and
   * how much the model thought before, which is what a local model's wait is
   * mostly made of.
   */
  function traceTiming(thoughtChars: number) {
    const seconds = (t: number) =>
      `${((t - timing.start) / 1000).toFixed(1)} s`;
    const first =
      timing.firstText === undefined
        ? "no text"
        : `first text after ${seconds(timing.firstText)}`;
    const calls = `${timing.calls} model call${timing.calls > 1 ? "s" : ""}`;
    const thought = thoughtChars
      ? `thought ${thoughtChars.toLocaleString("en-US")} chars, `
      : "";
    trace(
      `Timing: ${thought}${first}, done after ${seconds(performance.now())}, ${calls}`,
    );
  }

  function forgetOldTurns() {
    const { kept, droppedTurns } = trimHistory(messages, historyBudgetChars);
    if (!droppedTurns) return;
    messages.splice(0, messages.length - kept.length);
    promptStale = true;
    trace(
      `History: forgot ${droppedTurns} old turn${droppedTurns > 1 ? "s" : ""}`,
    );
  }

  async function* stream(
    question: string,
    { signal }: AskOptions = {},
  ): AsyncGenerator<AgentEvent> {
    // If the turn does not finish (the LLM server is down, the user cancels
    // it), drop its half-written messages, so the next question does not
    // start from a broken history.
    const start = messages.length;
    let finished = false;
    try {
      const answer = yield* runTurn(question, signal);
      finished = true;
      // Before tidying up, so a front end can end its line before the trace.
      yield { type: "done", answer };
    } finally {
      if (finished) endTurn(start);
      else {
        messages.length = start;
        promptStale = true;
      }
    }
  }

  return {
    stream,
    async ask(question, options) {
      for await (const event of stream(question, options)) {
        if (event.type === "done") return event.answer;
      }
      throw new Error("The answer ended without a result.");
    },
  };
}
