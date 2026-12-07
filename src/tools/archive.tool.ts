import { z } from "zod";
import type { ArchivedTurn, ConversationArchive } from "../memory/archive";
import { defineTool } from "./define";

const maxFieldChars = 300;

const clip = (s: string) =>
  s.length > maxFieldChars ? s.slice(0, maxFieldChars) + "…" : s;

/** `[2026-12-07 15:59] User: … / You: …` */
const formatTurn = (t: ArchivedTurn) =>
  `[${t.createdAt.slice(0, 10)} ${t.createdAt.slice(11, 16)}] ` +
  `User: ${clip(t.question)} / You: ${clip(t.answer)}`;

const date = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .optional()
  .describe("Local date, YYYY-MM-DD, inclusive.");

export const createArchiveSearchTool = (archive: ConversationArchive) =>
  defineTool({
    name: "search_conversations",
    description:
      "Searches your earlier conversations with the user: their questions " +
      "and your answers, with date and time. Use it when the user asks about " +
      "something you talked about before that is not in your memory, e.g. " +
      "'what did I say last week about…'. Give keywords in their base form " +
      "(e.g. 'bevásárlás piac'; they match inside longer words too), a date " +
      "range, or both; for relative dates like 'last week', get the current " +
      "date first.",
    schema: z.object({
      query: z.string().optional().describe("Keywords, any of them matching."),
      from: date,
      to: date,
    }),
    run: (search) => {
      const { turns, more } = archive.search(search);
      if (!turns.length) return "No matching conversations.";
      return [
        ...turns.map(formatTurn),
        ...(more
          ? ["(More results exist: narrow the search with keywords or dates.)"]
          : []),
      ].join("\n");
    },
  });
