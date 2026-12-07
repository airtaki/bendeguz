import { beforeEach, describe, expect, it } from "vitest";
import { localIso } from "../libs/time.lib";
import { openDatabase } from "./database";
import {
  createFactStore,
  defaultMemoryLimit,
  maxMemoryLimit,
  type FactStore,
} from "./facts";

let clock: Date;
let db: ReturnType<typeof openDatabase>;
let facts: FactStore;

beforeEach(() => {
  clock = new Date("2026-12-07T10:00:00Z");
  db = openDatabase(":memory:");
  facts = createFactStore(db, { now: () => clock });
});

describe("createFactStore", () => {
  it("starts empty, with the default limit", () => {
    expect(facts.list()).toEqual([]);
    expect(facts.usage()).toEqual({ used: 0, limit: defaultMemoryLimit });
  });

  it("remembers facts in order, with their time, and counts their size", () => {
    facts.remember("A felhasználó kedvenc színe a kék.");
    facts.remember("A konyhai izzók neve Nokedli és Pörkölt.");

    expect(facts.list()).toEqual([
      {
        id: 1,
        text: "A felhasználó kedvenc színe a kék.",
        createdAt: localIso(clock),
        updatedAt: localIso(clock),
      },
      expect.objectContaining({ id: 2 }),
    ]);
    expect(facts.usage().used).toBe(
      "A felhasználó kedvenc színe a kék.".length +
        "A konyhai izzók neve Nokedli és Pörkölt.".length,
    );
  });

  it("rewrites a fact in place, keeping when it was first saved", () => {
    facts.remember("A felhasználó kedvenc színe a kék.");
    const saved = clock;
    clock = new Date("2026-12-08T10:00:00Z");

    expect(facts.remember("A felhasználó kedvenc színe a zöld.", 1)).toEqual({
      id: 1,
      text: "A felhasználó kedvenc színe a zöld.",
      createdAt: localIso(saved),
      updatedAt: localIso(clock),
    });
    expect(facts.list()).toHaveLength(1);
  });

  it("forgets a fact and returns it", () => {
    facts.remember("egy");
    facts.remember("kettő");
    expect(facts.forget(1)).toMatchObject({ id: 1, text: "egy" });
    expect(facts.list().map((f) => f.text)).toEqual(["kettő"]);
  });

  it("reports an unknown id", () => {
    expect(() => facts.forget(42)).toThrow("No fact with id 42.");
    expect(() => facts.remember("x", 42)).toThrow("No fact with id 42.");
  });

  describe("the limit", () => {
    const fill = (chars: number) => facts.remember("x".repeat(chars));

    it("refuses a fact that does not fit, saving nothing", () => {
      facts.setLimit(100);
      fill(90);
      expect(() => fill(11)).toThrow(
        /Memory is full: this would use 101 of 100 characters/,
      );
      expect(facts.list()).toHaveLength(1);
    });

    it("counts sizes the same way for stored and new facts", () => {
      facts.setLimit(4);
      facts.remember("🙂"); // two UTF-16 code units, one SQLite character
      expect(facts.usage().used).toBe(2);
      expect(() => facts.remember("🙂x")).toThrow(/Memory is full/);
    });

    it("counts a rewrite by its change in size", () => {
      facts.setLimit(100);
      fill(90);
      expect(facts.remember("y".repeat(100), 1).text).toHaveLength(100);
    });

    it("is kept in the database", () => {
      facts.setLimit(3000);
      expect(createFactStore(db).usage().limit).toBe(3000);
    });

    it("cannot go above the maximum", () => {
      expect(() => facts.setLimit(maxMemoryLimit + 1)).toThrow(
        `at most ${maxMemoryLimit}`,
      );
      facts.setLimit(maxMemoryLimit);
      expect(facts.usage().limit).toBe(maxMemoryLimit);
    });

    it("cannot go below what is already used", () => {
      fill(50);
      expect(() => facts.setLimit(49)).toThrow(/below the 50 characters/);
      facts.setLimit(50);
      expect(facts.usage()).toEqual({ used: 50, limit: 50 });
    });
  });
});
