import { z } from "zod";
import { SafetyBlockError } from "../llm/client";

/** What the HTTP and the voice routes share. */

export const maxMessageChars = 4000;

/** A question, trimmed. */
export const messageText = z.string().trim().min(1).max(maxMessageChars);

/**
 * What the client is told when an answer fails. A safety block's message
 * tells the user what to do; anything else may hold internal details
 * (addresses, paths), so it goes to the trace only.
 */
export const clientMessage = (e: unknown) =>
  e instanceof SafetyBlockError
    ? e.message
    : "The answer failed; the server's log has the details.";
