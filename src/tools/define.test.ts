import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  cleanArguments,
  defineTool,
  executeTool,
  toOpenAITools,
} from "./define";

const echo = defineTool({
  name: "echo",
  description: "Echoes the text.",
  schema: z.object({
    text: z.string().describe("What to echo"),
    times: z.number().int().min(1).optional(),
  }),
  run: ({ text, times = 1 }) => text.repeat(times),
});

const noArgs = defineTool({
  name: "no_args",
  description: "Takes nothing.",
  schema: z.object({}),
  run: () => "done",
});

const failing = defineTool({
  name: "failing",
  description: "Always throws.",
  schema: z.object({}),
  run: async () => {
    throw new Error("boom");
  },
});

const registry = [echo, noArgs, failing];
const call = (name: string, rawArgs: string) =>
  executeTool(registry, name, rawArgs);

describe("executeTool", () => {
  it("runs the tool with the parsed arguments", async () => {
    expect(await call("echo", '{"text":"hi","times":3}')).toBe("hihihi");
  });

  it("treats empty arguments as an empty object", async () => {
    expect(await call("no_args", "")).toBe("done");
  });

  it("reports an unknown tool", async () => {
    expect(await call("nope", "{}")).toBe("Tool not found: nope");
  });

  it("reports arguments that are not JSON", async () => {
    expect(await call("echo", "{text:")).toBe(
      "Invalid arguments for tool echo: not valid JSON",
    );
  });

  it("lists every invalid argument, so the model can fix its call", async () => {
    const result = await call("echo", '{"times":0}');
    expect(result).toContain("Invalid arguments for tool echo:");
    expect(result).toContain("→ at text");
    expect(result).toContain("→ at times");
  });

  it("turns an exception into a message instead of throwing", async () => {
    expect(await call("failing", "{}")).toBe(
      "Error executing tool failing: boom",
    );
  });

  it("truncates long results to 4000 characters", async () => {
    const result = await call("echo", '{"text":"x","times":5000}');
    expect(result).toBe("x".repeat(4000) + "...");
  });
});

describe("toOpenAITools", () => {
  it("describes each tool as a function with a JSON schema", () => {
    const [tool] = toOpenAITools([echo]);
    expect(tool).toMatchObject({
      type: "function",
      function: {
        name: "echo",
        description: "Echoes the text.",
        parameters: {
          type: "object",
          properties: {
            text: { type: "string", description: "What to echo" },
            times: { type: "integer", minimum: 1 },
          },
          required: ["text"],
        },
      },
    });
  });
});

describe("cleanArguments", () => {
  const clean = (name: string, raw: string) =>
    cleanArguments([echo, noArgs], name, raw);

  it("keeps the declared fields", () => {
    expect(clean("echo", '{"text":"hi","times":2}')).toBe(
      '{"text":"hi","times":2}',
    );
  });

  it("drops fields the tool does not declare", () => {
    // Seen in practice: a stray key full of leaked text after the real ones.
    expect(clean("echo", '{"text":"hi","} to=functions.echo …":1}')).toBe(
      '{"text":"hi"}',
    );
  });

  it("keeps invalid values of declared fields, so the model sees its mistake", () => {
    expect(clean("echo", '{"times":0}')).toBe('{"times":0}');
  });

  it("replaces arguments that are not a JSON object", () => {
    expect(clean("echo", '{"text":"hi",} sorry, this is analysis…')).toBe("{}");
    expect(clean("echo", "[1, 2]")).toBe("{}");
    expect(clean("echo", "null")).toBe("{}");
  });

  it("replaces the arguments of an unknown tool", () => {
    expect(clean("missing", '{"text":"hi"}')).toBe("{}");
  });
});
