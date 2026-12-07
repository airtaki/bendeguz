import { describe, expect, it } from "vitest";
import { localDate } from "../libs/time.lib";
import { openDatabase } from "./database";
import { createFactStore } from "./facts";
import { memoryPrompt } from "./prompt";

describe("memoryPrompt", () => {
  it("lists every fact with its id and local date, and the usage", () => {
    const at = new Date("2026-12-07T10:00:00Z");
    const facts = createFactStore(openDatabase(":memory:"), { now: () => at });
    facts.remember("A felhasználó kedvenc színe a kék.");
    facts.remember("A felhasználó szombaton nagybevásárlást tervez.");

    const prompt = memoryPrompt(facts);
    expect(prompt).toContain(`Used: 81 / 2000 characters.`);
    expect(prompt).toMatch(
      new RegExp(
        `\\[1\\] ${localDate(at)}: A felhasználó kedvenc színe a kék\\.\n` +
          `\\[2\\] ${localDate(at)}: A felhasználó szombaton nagybevásárlást tervez\\.$`,
      ),
    );
  });

  it("says so when there is nothing to remember yet", () => {
    const facts = createFactStore(openDatabase(":memory:"));
    expect(memoryPrompt(facts)).toMatch(/\(nothing yet\)$/);
  });
});
