import type { DatabaseSync } from "node:sqlite";
import { localIso } from "../libs/time.lib";

/** A fact the agent saved about the user, the home, plans, conversations… */
export type Fact = {
  id: number;
  text: string;
  /** Local time as ISO 8601 with the UTC offset. */
  createdAt: string;
  updatedAt: string;
};

export type MemoryUsage = { used: number; limit: number };

/**
 * The facts are part of every request, so their total size is limited, in
 * characters. The agent may change the limit, but only up to the maximum set
 * here: 2000 characters fit next to the persona, the tools and the history in
 * a local model's 8k context window; 8000 fit comfortably only on a cloud
 * model.
 */
export const defaultMemoryLimit = 2000;
export const maxMemoryLimit = 8000;

export type FactStore = {
  /** Every fact, oldest first. */
  list(): Fact[];
  /** Saves a new fact, or rewrites the one with id `replaces`. */
  remember(text: string, replaces?: number): Fact;
  /** Deletes a fact and returns it. */
  forget(id: number): Fact;
  usage(): MemoryUsage;
  setLimit(chars: number): void;
};

type FactRow = {
  id: number;
  text: string;
  created_at: string;
  updated_at: string;
};

const toFact = (row: FactRow): Fact => ({
  id: row.id,
  text: row.text,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

/** Long-term facts, kept in the `facts` table; the limit in `settings`. */
export function createFactStore(
  db: DatabaseSync,
  { now = () => new Date() }: { now?: () => Date } = {},
): FactStore {
  const find = (id: number): Fact => {
    const row = db.prepare("SELECT * FROM facts WHERE id = ?").get(id);
    if (!row) throw new Error(`No fact with id ${id}.`);
    return toFact(row as FactRow);
  };

  const list = (): Fact[] =>
    (db.prepare("SELECT * FROM facts ORDER BY id").all() as FactRow[]).map(
      toFact,
    );

  // Counted in JavaScript, like the size of a new fact: SQLite's length()
  // would count an emoji as one character, JavaScript as two.
  const usage = (): MemoryUsage => {
    const used = list().reduce((sum, f) => sum + f.text.length, 0);
    const row = db
      .prepare("SELECT value FROM settings WHERE key = 'memory_limit'")
      .get() as { value: string } | undefined;
    return { used, limit: row ? Number(row.value) : defaultMemoryLimit };
  };

  return {
    list,

    remember(text, replaces) {
      const old = replaces === undefined ? undefined : find(replaces);
      const { used, limit } = usage();
      const after = used - (old?.text.length ?? 0) + text.length;
      if (after > limit) {
        throw new Error(
          `Memory is full: this would use ${after} of ${limit} characters. ` +
            "Tell the user, and suggest merging facts, forgetting some, or a larger limit.",
        );
      }

      const at = localIso(now());
      if (old) {
        db.prepare(
          "UPDATE facts SET text = ?, updated_at = ? WHERE id = ?",
        ).run(text, at, old.id);
        return find(old.id);
      }
      const { lastInsertRowid } = db
        .prepare(
          "INSERT INTO facts (text, created_at, updated_at) VALUES (?, ?, ?)",
        )
        .run(text, at, at);
      return find(Number(lastInsertRowid));
    },

    forget(id) {
      const fact = find(id);
      db.prepare("DELETE FROM facts WHERE id = ?").run(id);
      return fact;
    },

    usage,

    setLimit(chars) {
      if (chars > maxMemoryLimit) {
        throw new Error(
          `The limit can be at most ${maxMemoryLimit} characters.`,
        );
      }
      const { used } = usage();
      if (chars < used) {
        throw new Error(
          `The limit cannot be below the ${used} characters already used: forget some facts first.`,
        );
      }
      db.prepare(
        "INSERT INTO settings (key, value) VALUES ('memory_limit', ?) " +
          "ON CONFLICT (key) DO UPDATE SET value = excluded.value",
      ).run(String(chars));
    },
  };
}
