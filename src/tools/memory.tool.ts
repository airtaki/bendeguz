import { z } from "zod";
import { maxMemoryLimit, type FactStore } from "../memory/facts";
import { defineTool, type AnyTool } from "./define";

/** The agent's own long-term memory: it decides what to keep. */
export function createMemoryTools(facts: FactStore): AnyTool[] {
  const usage = () => {
    const { used, limit } = facts.usage();
    return `Memory: ${used} / ${limit} characters.`;
  };

  return [
    defineTool({
      name: "remember",
      description:
        "Saves a fact to your long-term memory, which you will see in every " +
        "later conversation. Save on your own what will matter later – about " +
        "the user, people, the home, plans, preferences, what you talked " +
        "about – and always what the user asks you to remember. Write one " +
        "short, self-contained fact in the language of the conversation, with " +
        "its context (who, when). To correct, update or merge facts, rewrite " +
        "an existing one with `replaces` instead of adding a duplicate.",
      schema: z.object({
        text: z.string().trim().min(1).max(300),
        replaces: z
          .number()
          .int()
          .optional()
          .describe("The id of the fact this one rewrites."),
      }),
      run: ({ text, replaces }) => {
        const fact = facts.remember(text, replaces);
        return `${replaces === undefined ? "Remembered" : "Updated"} as [${fact.id}]. ${usage()}`;
      },
    }),

    defineTool({
      name: "forget",
      description:
        "Deletes a fact from your long-term memory. Only when the user asks " +
        "you to forget something; to correct a fact, use `remember` with " +
        "`replaces`.",
      schema: z.object({ id: z.number().int() }),
      run: ({ id }) => {
        const fact = facts.forget(id);
        return `Forgot [${fact.id}]: ${fact.text} ${usage()}`;
      },
    }),

    defineTool({
      name: "set_memory_limit",
      description:
        "Changes how many characters your long-term memory may hold. Only " +
        "when the user explicitly asks for it; never on your own.",
      schema: z.object({
        chars: z.number().int().positive().max(maxMemoryLimit),
      }),
      run: ({ chars }) => {
        facts.setLimit(chars);
        return `Memory limit set. ${usage()}`;
      },
    }),
  ];
}
