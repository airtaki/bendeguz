import { z } from "zod";
import type { ChatCompletionTool } from "openai/resources/chat/completions";

const maxResultChars = 4000;

/**
 * A tool with its argument type erased, so tools of different types fit in
 * one registry. `defineTool` checks `run` against `schema` when the tool is
 * written; `executeTool` only calls `run` with what `schema` has parsed.
 */
export type AnyTool = {
  name: string;
  description: string;
  schema: z.ZodObject;
  run: (args: any) => Promise<string> | string;
};

/** Typed helper: `run` gets its arguments already parsed by `schema`. */
export function defineTool<S extends z.ZodObject>(def: {
  name: string;
  description: string;
  schema: S;
  run: (args: z.infer<S>) => Promise<string> | string;
}): AnyTool {
  return def;
}

/** The tool definitions in the format the chat completions API expects. */
export const toOpenAITools = (registry: AnyTool[]): ChatCompletionTool[] =>
  registry.map((t) => ({
    type: "function",
    function: {
      name: t.name,
      description: t.description,
      parameters: z.toJSONSchema(t.schema) as Record<string, unknown>,
    },
  }));

/**
 * Runs a tool call coming from the model. Never throws: every problem
 * (unknown tool, bad JSON, invalid arguments, runtime error) comes back as a
 * message the model can read and react to. The result is truncated.
 */
export async function executeTool(
  registry: AnyTool[],
  name: string,
  rawArgs: string,
): Promise<string> {
  return truncate(await execute(registry, name, rawArgs));
}

async function execute(
  registry: AnyTool[],
  name: string,
  rawArgs: string,
): Promise<string> {
  const tool = registry.find((t) => t.name === name);
  if (!tool) return `Tool not found: ${name}`;
  const args = parseArgs(rawArgs);
  if (args === undefined)
    return `Invalid arguments for tool ${name}: not valid JSON`;
  const parsed = tool.schema.safeParse(args);
  if (!parsed.success) {
    return `Invalid arguments for tool ${name}:\n${z.prettifyError(parsed.error)}`;
  }
  try {
    return await tool.run(parsed.data);
  } catch (e) {
    return `Error executing tool ${name}: ${(e as Error).message}`;
  }
}

function parseArgs(raw: string): unknown {
  try {
    return raw ? JSON.parse(raw) : {};
  } catch {
    return undefined;
  }
}

const truncate = (s: string) =>
  s.length > maxResultChars ? s.slice(0, maxResultChars) + "..." : s;
