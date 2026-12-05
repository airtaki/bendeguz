import type { ChatCompletionMessageParam } from "openai/resources/chat/completions";

/** The size of a message as the model receives it, in characters. */
const sizeOf = (message: ChatCompletionMessageParam) =>
  JSON.stringify(message).length;

/**
 * Forgets the oldest turns until the conversation fits in `budgetChars`.
 *
 * A turn runs from a user message to the next one: the question, the tool
 * calls, their results and the answer. Only whole turns are dropped, so a
 * tool result is never separated from the call that asked for it (the API
 * rejects such a history). The latest turn is always kept, even when it is
 * larger than the budget on its own.
 */
export function trimHistory(
  messages: ChatCompletionMessageParam[],
  budgetChars: number,
): { kept: ChatCompletionMessageParam[]; droppedTurns: number } {
  const sizes = messages.map(sizeOf);
  const turnStarts = messages.flatMap((m, i) => (m.role === "user" ? [i] : []));
  let total = sizes.reduce((sum, size) => sum + size, 0);
  let dropped = 0;

  while (total > budgetChars && dropped < turnStarts.length - 1) {
    for (let i = turnStarts[dropped]; i < turnStarts[dropped + 1]; i++) {
      total -= sizes[i];
    }
    dropped++;
  }

  return {
    kept: dropped ? messages.slice(turnStarts[dropped]) : messages,
    droppedTurns: dropped,
  };
}
