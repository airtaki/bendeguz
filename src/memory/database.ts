import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

/**
 * Where a persona keeps what it remembers: one SQLite file each, not in git.
 * Each persona gets to know the user, and keeps its conversations, on its own.
 */
export const databaseFile = (persona: string) =>
  new URL(`../../data/${persona}.db`, import.meta.url);

/**
 * The schema, one step per version. A database is brought up to date by
 * running the steps it has not seen yet; `PRAGMA user_version` records how
 * many it has. Steps are only ever appended, never changed.
 */
export const migrations = [
  // 1: long-term facts and settings
  `CREATE TABLE facts (
     id         INTEGER PRIMARY KEY,
     text       TEXT NOT NULL,
     created_at TEXT NOT NULL,
     updated_at TEXT NOT NULL
   );
   CREATE TABLE settings (
     key   TEXT PRIMARY KEY,
     value TEXT NOT NULL
   );`,
  // 2: the conversation archive, with a full-text index of word parts
  // (trigrams), so a word is found inside Hungarian compounds and suffixed
  // forms too, accents ignored
  `CREATE TABLE conversations (
     id         INTEGER PRIMARY KEY,
     started_at TEXT NOT NULL
   );
   CREATE TABLE turns (
     id              INTEGER PRIMARY KEY,
     conversation_id INTEGER NOT NULL REFERENCES conversations (id),
     created_at      TEXT NOT NULL,
     question        TEXT NOT NULL,
     answer          TEXT NOT NULL
   );
   CREATE VIRTUAL TABLE turns_fts USING fts5 (
     question, answer,
     content = 'turns', content_rowid = 'id',
     tokenize = 'trigram remove_diacritics 1'
   );
   -- Turns are only ever added, so the index needs no other trigger.
   CREATE TRIGGER turns_ai AFTER INSERT ON turns BEGIN
     INSERT INTO turns_fts (rowid, question, answer)
     VALUES (new.id, new.question, new.answer);
   END;`,
];

export const schemaVersion = migrations.length;

/**
 * Opens (or creates) the database and brings its schema up to date.
 * `":memory:"` gives a private in-memory database, for tests. The same
 * persona may run in two terminals at once: write-ahead logging lets one read
 * while the other writes, and a write waits for the other instead of failing.
 */
export function openDatabase(file: URL | ":memory:"): DatabaseSync {
  let path = ":memory:";
  if (file !== ":memory:") {
    mkdirSync(new URL(".", file), { recursive: true });
    path = fileURLToPath(file);
  }
  const db = new DatabaseSync(path);
  db.exec("PRAGMA journal_mode = WAL");
  db.exec("PRAGMA busy_timeout = 5000");
  migrate(db);
  return db;
}

/**
 * A random id of this installation, made on first use and kept in
 * `settings`. It says nothing about the user, so it can be sent as is.
 */
export function installationId(db: DatabaseSync): string {
  const row = db
    .prepare("SELECT value FROM settings WHERE key = 'installation_id'")
    .get() as { value: string } | undefined;
  if (row) return row.value;
  const id = randomUUID();
  db.prepare(
    "INSERT INTO settings (key, value) VALUES ('installation_id', ?)",
  ).run(id);
  return id;
}

function migrate(db: DatabaseSync) {
  const { user_version: version } = db.prepare("PRAGMA user_version").get() as {
    user_version: number;
  };
  if (version > migrations.length) {
    throw new Error(
      `The database is newer (schema ${version}) than this version of Bendegúz (schema ${migrations.length})`,
    );
  }
  for (let v = version; v < migrations.length; v++) {
    db.exec("BEGIN");
    try {
      db.exec(migrations[v]);
      db.exec(`PRAGMA user_version = ${v + 1}`);
      db.exec("COMMIT");
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
  }
}
