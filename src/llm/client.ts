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
 * Connects to the configured provider through its OpenAI-compatible API.
 * Sampling parameters: for Ollama they live in the model's Modelfile
 * (ollama/*.Modelfile), so none are sent, and local models keep their default
 * thinking mode; OpenAI gets them here, with thinking turned off.
 */
export function createLlm(config: LlmConfig): Llm {
  const { client, params } =
    config.provider === "openai"
      ? {
          client: new OpenAI({ apiKey: config.apiKey }),
          params: { temperature: 0.75, reasoning_effort: "none" } as LlmParams,
        }
      : {
          client: new OpenAI({
            baseURL: config.baseUrl,
            apiKey: "ollama", // required by the SDK, ignored by Ollama
          }),
          params: {} as LlmParams,
        };

  return {
    provider: config.provider,
    model: config.model,
    async complete({ messages, tools }) {
      const res = await client.chat.completions.create({
        ...params,
        model: config.model,
        messages,
        tools,
      });
      return res.choices[0].message;
    },
  };
}
