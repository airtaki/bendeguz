import OpenAI from "openai";
import type {
  ChatCompletionChunk,
  ChatCompletionCreateParamsStreaming,
  ChatCompletionMessage,
  ChatCompletionMessageFunctionToolCall,
  ChatCompletionMessageParam,
  ChatCompletionTool,
} from "openai/resources/chat/completions";

export const providers = ["openai", "ollama"] as const;
export type Provider = (typeof providers)[number];

export type LlmConfig =
  | { provider: "openai"; apiKey: string; model: string }
  | {
      provider: "ollama";
      baseUrl: string;
      model: string;
      /**
       * Whether the local model thinks before it answers. Thinking can help
       * with tool calls, but a large model may think for a minute before its
       * first word.
       */
      thinking: boolean;
    };

export type CompletionRequest = {
  messages: ChatCompletionMessageParam[];
  tools: ChatCompletionTool[];
  /**
   * "none": the model may only answer, not call a tool. Ollama ignores it, so
   * a caller must still be ready for tool calls.
   */
  toolChoice?: "none";
  /** Cancels the call, e.g. when the user interrupts the answer. */
  signal?: AbortSignal;
};

/**
 * The model's message. A local model's thinking comes with it as `reasoning`
 * (an Ollama extension), and must stay in the history: without its earlier
 * thinking, Qwen tends to write its answer after a tool call into its
 * thinking, leaving the answer empty.
 */
export type ModelMessage = ChatCompletionMessage & { reasoning?: string };

/** A piece of the model's text as it arrives, or its whole message at the end. */
export type CompletionChunk =
  { type: "text"; text: string } | { type: "message"; message: ModelMessage };

/** A chat model: give it the conversation and the tools, get its next message. */
export type Llm = {
  provider: Provider;
  model: string;
  /**
   * Streams the model's next message: its text piece by piece as it is
   * written, then, as the last chunk, the whole message with its tool calls.
   */
  stream(request: CompletionRequest): AsyncGenerator<CompletionChunk>;
};

/** Extra request parameters sent with every chat completion call. */
type LlmParams = Partial<
  Omit<
    ChatCompletionCreateParamsStreaming,
    "model" | "messages" | "tools" | "stream"
  >
>;

/**
 * How long a model call may wait for its answer to start, and then for each
 * next piece of it; and how often a call that failed before its answer
 * started is retried. The SDK default (10 minutes, 2 retries) would leave a
 * stuck request hanging silently for half an hour. A local model thinks
 * before it answers, so it gets longer.
 */
export const timeouts = {
  openai: { timeout: 60_000, maxRetries: 1 },
  ollama: { timeout: 300_000, maxRetries: 1 },
} as const;

/**
 * Caps an OpenAI answer. An answer is a few sentences and a tool call a few
 * hundred characters, but the model sometimes degenerates while writing tool
 * arguments; without a cap it can go on for minutes. Not set for Ollama,
 * where thinking counts towards it too.
 */
export const maxCompletionTokens = 1000;

export type LlmOptions = {
  /**
   * A stable id of this installation, sent to OpenAI as `safety_identifier`:
   * if its safety system ever blocks it, it blocks this installation, not
   * the whole OpenAI account.
   */
  safetyIdentifier?: string;
};

/**
 * Connects to the configured provider through its OpenAI-compatible API.
 * Ollama's sampling parameters live in the model's Modelfile
 * (ollama/*.Modelfile), so none are sent; a local model keeps its default
 * thinking mode unless thinking is turned off, which Ollama takes as
 * `reasoning_effort: "none"`. OpenAI gets its parameters here, with thinking
 * always off: on Chat Completions, OpenAI does not let gpt-6-luna think and
 * call tools at once.
 */
export function createLlm(config: LlmConfig, options: LlmOptions = {}): Llm {
  const { client, params } =
    config.provider === "openai"
      ? {
          client: new OpenAI({ apiKey: config.apiKey, ...timeouts.openai }),
          params: {
            temperature: 0.75,
            reasoning_effort: "none",
            max_completion_tokens: maxCompletionTokens,
            ...(options.safetyIdentifier && {
              safety_identifier: options.safetyIdentifier,
            }),
          } as LlmParams,
        }
      : {
          client: new OpenAI({
            baseURL: config.baseUrl,
            apiKey: "ollama", // required by the SDK, ignored by Ollama
            ...timeouts.ollama,
          }),
          params: (config.thinking
            ? {}
            : { reasoning_effort: "none" }) as LlmParams,
        };

  return {
    provider: config.provider,
    model: config.model,
    async *stream({ messages, tools, toolChoice, signal }) {
      // The SDK's timeout ends once the answer starts; from then on, a stream
      // that stops sending is cancelled here.
      const { timeout } = timeouts[config.provider];
      const stalled = new AbortController();
      let timer: NodeJS.Timeout | undefined;
      const restartTimer = () => {
        clearTimeout(timer);
        timer = setTimeout(() => stalled.abort(), timeout);
      };
      const message = createMessageBuilder();
      try {
        const chunks = await client.chat.completions.create(
          {
            ...params,
            model: config.model,
            messages,
            tools,
            ...(toolChoice && { tool_choice: toolChoice }),
            stream: true,
          },
          {
            signal: signal
              ? AbortSignal.any([signal, stalled.signal])
              : stalled.signal,
          },
        );
        restartTimer();
        for await (const chunk of chunks) {
          restartTimer();
          const text = message.add(chunk);
          if (text) yield { type: "text", text };
        }
        // The SDK ends an aborted stream quietly, as if the answer were whole.
        stalled.signal.throwIfAborted();
        signal?.throwIfAborted();
      } catch (e) {
        if (stalled.signal.aborted) {
          throw new Error(
            `The model stopped answering: nothing arrived for ${timeout / 1000} s.`,
            { cause: e },
          );
        }
        throw explainSafetyBlock(e);
      } finally {
        clearTimeout(timer);
      }
      yield { type: "message", message: message.build() };
    },
  };
}

/**
 * Puts a streamed message back together. Its text and every tool call's
 * arguments arrive in pieces; a tool call's id and name come with its first
 * piece. The SDK's own stream helper is not used: it parses the arguments as
 * they arrive, and a model sometimes sends garbled ones, which the agent
 * cleans up itself (see cleanArguments).
 */
export function createMessageBuilder() {
  let content = "";
  let reasoning = "";
  const calls: ChatCompletionMessageFunctionToolCall[] = [];
  return {
    /** Adds a chunk; returns the piece of text it carried, if any. */
    add(chunk: ChatCompletionChunk): string | undefined {
      const delta = chunk.choices[0]?.delta as
        (ChatCompletionChunk.Choice.Delta & { reasoning?: string }) | undefined;
      if (!delta) return;
      // Kept with the message, but never shown: it is not the answer.
      if (delta.reasoning) reasoning += delta.reasoning;
      for (const piece of delta.tool_calls ?? []) {
        const call = (calls[piece.index] ??= {
          id: "",
          type: "function",
          function: { name: "", arguments: "" },
        });
        if (piece.id) call.id = piece.id;
        if (piece.function?.name) call.function.name = piece.function.name;
        call.function.arguments += piece.function?.arguments ?? "";
      }
      if (delta.content) content += delta.content;
      return delta.content ?? undefined;
    },
    build(): ModelMessage {
      const toolCalls = calls.filter(Boolean);
      return {
        role: "assistant",
        content: content || null,
        refusal: null,
        ...(reasoning && { reasoning }),
        ...(toolCalls.length > 0 && { tool_calls: toolCalls }),
      };
    },
  };
}

/**
 * A request OpenAI's safety system blocked. Its message tells the user what
 * to do, so a front end may show it as it is.
 */
export class SafetyBlockError extends Error {
  override name = "SafetyBlockError";
}

/**
 * OpenAI answers a request its safety system blocked with a terse 400. It
 * should not be sent again unchanged: repeated blocks can cost the account
 * its access. The request id is what OpenAI support asks for.
 */
function explainSafetyBlock(e: unknown): unknown {
  if (!(e instanceof OpenAI.APIError) || e.code !== "pc_blocked") return e;
  return new SafetyBlockError(
    "OpenAI's safety system blocked this request. Rephrase rather than " +
      `repeat it; if it keeps happening, report it to OpenAI with the request id ${e.requestID ?? "(none)"}.`,
    { cause: e },
  );
}
