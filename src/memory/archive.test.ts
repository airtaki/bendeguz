import { beforeEach, describe, expect, it } from "vitest";
import { localIso } from "../libs/time.lib";
import { createConversationArchive, type ConversationArchive } from "./archive";
import { openDatabase } from "./database";

let clock: Date;
let db: ReturnType<typeof openDatabase>;
let archive: ConversationArchive;

beforeEach(() => {
  clock = new Date(2026, 11, 7, 15, 0); // local time
  db = openDatabase(":memory:");
  archive = createConversationArchive(db, { now: () => clock });
});

const count = (table: string) =>
  (db.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n;

const questions = (search: Parameters<ConversationArchive["search"]>[0]) =>
  archive.search(search).turns.map((t) => t.question);

describe("createConversationArchive", () => {
  it("stores a conversation only once its first turn is saved", () => {
    const conversation = archive.startConversation();
    expect(count("conversations")).toBe(0);

    conversation.save("első", "egy");
    conversation.save("második", "kettő");
    archive.startConversation().save("harmadik", "három");

    expect(count("conversations")).toBe(2);
    expect(count("turns")).toBe(3);
  });

  it("keeps the local time of each turn", () => {
    archive.startConversation().save("Szia", "Szia!");
    expect(archive.search({ query: "szia" }).turns).toEqual([
      { createdAt: localIso(clock), question: "Szia", answer: "Szia!" },
    ]);
  });

  describe("search by keywords", () => {
    beforeEach(() => {
      const c = archive.startConversation();
      c.save("Szombaton nagybevásárlást tervezek a piacon.", "Jó ötlet!");
      c.save("Milyen idő lesz?", "Napos, de hideg.");
      c.save("A piac után futni megyek.", "Vigyél vizet.");
    });

    it("matches inside compounds and suffixed forms", () => {
      expect(questions({ query: "bevásárlás" })).toEqual([
        "Szombaton nagybevásárlást tervezek a piacon.",
      ]);
      expect(questions({ query: "piac" })).toHaveLength(2);
    });

    it("ignores accents", () => {
      expect(questions({ query: "nagybevasarlas" })).toHaveLength(1);
    });

    it("searches the answers too", () => {
      expect(questions({ query: "hideg" })).toEqual(["Milyen idő lesz?"]);
    });

    it("finds any of the words, the best match first", () => {
      expect(questions({ query: "piac nagybevásárlás" })).toEqual([
        "Szombaton nagybevásárlást tervezek a piacon.",
        "A piac után futni megyek.",
      ]);
    });

    it("is not broken by punctuation or query syntax", () => {
      expect(questions({ query: 'piac" OR -* (' })).toHaveLength(2);
    });
  });

  describe("search by date", () => {
    beforeEach(() => {
      const c = archive.startConversation();
      for (const day of [5, 6, 7]) {
        clock = new Date(2026, 11, day, 23, 30); // late evening, local time
        c.save(`december ${day}`, "ok");
      }
    });

    it("filters by local date, both ends inclusive", () => {
      expect(questions({ from: "2026-12-06", to: "2026-12-07" })).toEqual([
        "december 6",
        "december 7",
      ]);
      expect(questions({ to: "2026-12-05" })).toEqual(["december 5"]);
    });

    it("combines keywords and dates", () => {
      expect(questions({ query: "december", from: "2026-12-07" })).toEqual([
        "december 7",
      ]);
    });

    it("gives the latest turns of a period in order, and tells if there are more", () => {
      expect(archive.search({ from: "2026-12-01", limit: 2 })).toEqual({
        turns: [
          expect.objectContaining({ question: "december 6" }),
          expect.objectContaining({ question: "december 7" }),
        ],
        more: true,
      });
    });
  });

  it("needs keywords or dates", () => {
    expect(() => archive.search({})).toThrow("Give keywords, a date range");
    // Punctuation and words under 3 letters are not keywords.
    expect(() => archive.search({ query: "a, az?!" })).toThrow(/keywords/);
  });
});
