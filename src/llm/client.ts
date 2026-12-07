import OpenAI from "openai";
import type {
  ChatCompletionCreateParamsNonStreaming,
  ChatCompletionMessage,
  ChatCompletionMessageParam,
  ChatCompletionTool,
} from "openai/resources/chat/completions";

export const providers = ["openai", "ollama"] as const;
export type Provider = (typeof providers)[number];

export type LlmConfig =
  | { provider: "openai"; apiKey: string; model: string }
  | { provider: "ollama"; baseUrl: string; model: string };

export type CompletionRequest = {
  messages: ChatCompletionMessageParam[];
  tools: ChatCompletionTool[];
};

/** A chat model: give it the conversation and the tools, get its next message. */
export type Llm = {
  provider: Provider;
  model: string;
  complete(request: CompletionRequest): Promise<ChatCompletionMessage>;
};

/** Extra request parameters sent with every chat completion call. */
type LlmParams = Partial<
  Omit<ChatCompletionCreateParamsNonStreaming, "model" | "messages" | "tools">
>;

/**
 * How long one model call may take, and how often a failed one is retried.
 * The SDK default (10 minutes, 2 retries) would leave a stuck request
 * hanging silently for half an hour. A local model thinks before it answers,
 * so it gets longer.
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
 * (ollama/*.Modelfile), so none are sent, and local models keep their default
 * thinking mode. OpenAI gets them here, with thinking turned off: on Chat
 * Completions, OpenAI does not let gpt-6-luna think and call tools at once.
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
          params: {} as LlmParams,
        };

  return {
    provider: config.provider,
    model: config.model,
    async complete({ messages, tools }) {
      try {
        const res = await client.chat.completions.create({
          ...params,
          model: config.model,
          messages,
          tools,
        });
        return res.choices[0].message;
      } catch (e) {
        throw explainSafetyBlock(e);
      }
    },
  };
}

/**
 * OpenAI answers a request its safety system blocked with a terse 400. It
 * should not be sent again unchanged: repeated blocks can cost the account
 * its access. The request id is what OpenAI support asks for.
 */
function explainSafetyBlock(e: unknown): unknown {
  if (!(e instanceof OpenAI.APIError) || e.code !== "pc_blocked") return e;
  return new Error(
    "OpenAI's safety system blocked this request. Rephrase rather than " +
      `repeat it; if it keeps happening, report it to OpenAI with the request id ${e.requestID ?? "(none)"}.`,
    { cause: e },
  );
}
