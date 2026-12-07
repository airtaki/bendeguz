import type { DatabaseSync } from "node:sqlite";
import { localIso } from "../libs/time.lib";

/** A question and its final answer, as kept in the archive. */
export type ArchivedTurn = {
  /** Local time as ISO 8601 with the UTC offset. */
  createdAt: string;
  question: string;
  answer: string;
};

/** One run of the agent: its turns are saved as they are answered. */
export type Conversation = {
  save(question: string, answer: string): void;
};

export type ArchiveSearch = {
  /**
   * Keywords; each matches inside words too ("bevásárlás" finds
   * "nagybevásárlást"). Words shorter than 3 letters are left out.
   */
  query?: string;
  /** Local dates, YYYY-MM-DD, both inclusive. */
  from?: string;
  to?: string;
  limit?: number;
};

export type ConversationArchive = {
  /** A new conversation; it is stored only once its first turn is saved. */
  startConversation(): Conversation;
  /**
   * Turns matching the keywords, best first; without keywords, the latest
   * ones of the period, in order. `more` tells if the limit cut any off.
   */
  search(search: ArchiveSearch): { turns: ArchivedTurn[]; more: boolean };
};

type TurnRow = { created_at: string; question: string; answer: string };

const toTurn = (row: TurnRow): ArchivedTurn => ({
  createdAt: row.created_at,
  question: row.question,
  answer: row.answer,
});

/**
 * Turns free text into an FTS5 query: any of the words, each matched anywhere
 * in the text. The trigram index cannot match words shorter than 3 letters
 * (mostly articles and conjunctions), so they are left out. Only letters and
 * digits are kept, so the text cannot break the query syntax.
 */
function ftsQuery(text: string): string | undefined {
  const words = text.match(/[\p{L}\p{N}]{3,}/gu);
  return words?.map((w) => `"${w}"`).join(" OR ");
}

/** Every answered turn of every conversation, searchable by keyword and date. */
export function createConversationArchive(
  db: DatabaseSync,
  { now = () => new Date() }: { now?: () => Date } = {},
): ConversationArchive {
  return {
    startConversation() {
      let id: number | undefined;
      return {
        save(question, answer) {
          const at = localIso(now());
          id ??= Number(
            db
              .prepare("INSERT INTO conversations (started_at) VALUES (?)")
              .run(at).lastInsertRowid,
          );
          db.prepare(
            "INSERT INTO turns (conversation_id, created_at, question, answer) VALUES (?, ?, ?, ?)",
          ).run(id, at, question, answer);
        },
      };
    },

    search({ query = "", from, to, limit = 10 }) {
      const match = ftsQuery(query);
      if (!match && !from && !to) {
        throw new Error("Give keywords, a date range, or both.");
      }

      // The local date is the first 10 characters of the local timestamp.
      const period =
        "(? IS NULL OR substr(t.created_at, 1, 10) >= ?) AND " +
        "(? IS NULL OR substr(t.created_at, 1, 10) <= ?)";
      const dates = [from ?? null, from ?? null, to ?? null, to ?? null];

      const rows = (
        match
          ? db
              .prepare(
                "SELECT t.* FROM turns t JOIN (" +
                  "  SELECT rowid, rank FROM turns_fts WHERE turns_fts MATCH ?" +
                  `) m ON m.rowid = t.id WHERE ${period} ORDER BY m.rank LIMIT ?`,
              )
              .all(match, ...dates, limit + 1)
          : db
              .prepare(
                `SELECT * FROM turns t WHERE ${period} ORDER BY t.id DESC LIMIT ?`,
              )
              .all(...dates, limit + 1)
      ) as TurnRow[];

      const turns = rows.slice(0, limit).map(toTurn);
      return {
        turns: match ? turns : turns.reverse(),
        more: rows.length > limit,
      };
    },
  };
}
