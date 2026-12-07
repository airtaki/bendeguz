import { localDate } from "../libs/time.lib";
import type { Fact, FactStore } from "./facts";

/** One fact as the agent and the user see it: `[12] 2026-12-07: …`. */
export const formatFact = (fact: Fact): string =>
  `[${fact.id}] ${localDate(new Date(fact.updatedAt))}: ${fact.text}`;

/**
 * The memory section of the system prompt: how to use the memory, how full
 * it is, and every fact with its id and the date it last changed.
 */
export function memoryPrompt(facts: FactStore): string {
  const { used, limit } = facts.usage();
  const list = facts.list().map(formatFact).join("\n") || "(nothing yet)";
  return `# Memory

Your long-term memory: facts you saved in earlier conversations, each with its id and the date it last changed. Use them naturally, the way people remember things.

Without being asked, save with \`remember\` whatever you would want to know in a later conversation: plans, events, preferences, people, decisions, what you talked about. Do it in the same turn, before you answer. Keep facts current: rewrite an outdated one with \`replaces\` instead of adding another.

Used: ${used} / ${limit} characters. When it is nearly full, tell the user and suggest merging facts, forgetting some, or a larger limit. Never forget facts on your own to make room.

${list}`;
}
