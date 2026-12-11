// A scripted stand-in for a chat model, for tests only.

import type {
  ChatCompletionMessage,
  ChatCompletionMessageParam,
} from "openai/resources/chat/completions";
import type { CompletionRequest, Llm } from "./client";

/** A model message with an answer. */
export const answer = (content: string): ChatCompletionMessage => ({
  role: "assistant",
  content,
  refusal: null,
});

let callId = 0;

/** A model message with tool calls. */
export const toolCalls = (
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

/**
 * A model that plays back the given replies, one per call, and records what
 * it was sent. A reply's text is streamed word by word before the message;
 * an Error is thrown instead of replying.
 */
export function scriptedLlm(...replies: (ChatCompletionMessage | Error)[]) {
  const requests: ChatCompletionMessageParam[][] = [];
  const signals: (AbortSignal | undefined)[] = [];
  const toolChoices: (string | undefined)[] = [];
  const llm: Llm = {
    provider: "ollama",
    model: "fake",
    async *stream({ messages, toolChoice, signal }: CompletionRequest) {
      requests.push(structuredClone(messages));
      signals.push(signal);
      toolChoices.push(toolChoice);
      const reply = replies.shift();
      if (!reply) throw new Error("no scripted reply left");
      if (reply instanceof Error) throw reply;
      for (const text of reply.content?.match(/\S+\s*/g) ?? []) {
        yield { type: "text", text };
      }
      yield { type: "message", message: reply };
    },
  };
  return { llm, requests, signals, toolChoices };
}

/**
 * A model that starts its answer with `text`, then waits until released, or
 * fails when the request is cancelled; released, it answers `text`.
 */
export function gatedLlm(text = "Egy pillanat") {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  const signals: AbortSignal[] = [];
  const llm: Llm = {
    provider: "ollama",
    model: "fake",
    async *stream({ signal }) {
      signals.push(signal!);
      yield { type: "text", text };
      signal!.throwIfAborted();
      await new Promise<void>((resolve, reject) => {
        void gate.then(resolve);
        signal!.addEventListener("abort", () => reject(signal!.reason));
      });
      yield { type: "message", message: answer(text) };
    },
  };
  return { llm, release, signals };
}
