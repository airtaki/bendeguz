import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import {
  databaseFile,
  installationId,
  migrations,
  openDatabase,
  schemaVersion,
} from "./database";

const version = (db: ReturnType<typeof openDatabase>) =>
  (db.prepare("PRAGMA user_version").get() as { user_version: number })
    .user_version;

let dir: string | undefined;
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = undefined;
});

/** A database file in a new temporary folder that does not exist yet. */
function tempFile() {
  dir = mkdtempSync(join(tmpdir(), "bendeguz-"));
  return pathToFileURL(join(dir, "data", "test.db"));
}

describe("openDatabase", () => {
  it("creates the schema in a new database", () => {
    const db = openDatabase(":memory:");
    expect(version(db)).toBe(schemaVersion);
    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all()
      .map((t) => t.name);
    expect(tables).toEqual(
      expect.arrayContaining([
        "facts",
        "settings",
        "conversations",
        "turns",
        "turns_fts",
      ]),
    );
  });

  it("creates the folder, and keeps the data when opened again", () => {
    const file = tempFile();
    const first = openDatabase(file);
    first.prepare("INSERT INTO settings VALUES ('k', 'v')").run();
    first.close();

    const again = openDatabase(file);
    expect(version(again)).toBe(schemaVersion);
    expect(again.prepare("SELECT value FROM settings").get()).toEqual({
      value: "v",
    });
    again.close();
  });

  it("logs ahead and waits for other writers, for a second terminal", () => {
    const first = openDatabase(tempFile());
    expect(first.prepare("PRAGMA journal_mode").get()).toEqual({
      journal_mode: "wal",
    });
    expect(first.prepare("PRAGMA busy_timeout").get()).toEqual({
      timeout: 5000,
    });
    first.close();
  });

  it("keeps each persona in a file of its own", () => {
    expect(databaseFile("proxima").pathname).toMatch(/\/data\/proxima\.db$/);
  });

  it("upgrades an older database, keeping its data", () => {
    const file = tempFile();
    openDatabase(file).close(); // creates the folder
    rmSync(file);
    const old = new DatabaseSync(fileURLToPath(file));
    old.exec(migrations[0]);
    old.exec("PRAGMA user_version = 1");
    old.exec("INSERT INTO facts VALUES (1, 'kék', 'x', 'x')");
    old.close();

    const db = openDatabase(file);
    expect(version(db)).toBe(schemaVersion);
    expect(db.prepare("SELECT text FROM facts").get()).toEqual({
      text: "kék",
    });
    db.close();
  });

  it("refuses a database made by a newer version", () => {
    const file = tempFile();
    const db = openDatabase(file);
    db.exec(`PRAGMA user_version = ${schemaVersion + 1}`);
    db.close();
    expect(() => openDatabase(file)).toThrow(/newer/);
  });
});

describe("installationId", () => {
  it("makes a random id once, and keeps it", () => {
    const file = tempFile();
    const first = openDatabase(file);
    const id = installationId(first);
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    expect(installationId(first)).toBe(id);
    first.close();

    const again = openDatabase(file);
    expect(installationId(again)).toBe(id);
    again.close();
    expect(installationId(openDatabase(":memory:"))).not.toBe(id);
  });
});
