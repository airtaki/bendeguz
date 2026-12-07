import { beforeEach, describe, expect, it } from "vitest";
import { openDatabase } from "../memory/database";
import { createFactStore, type FactStore } from "../memory/facts";
import { executeTool, type AnyTool } from "./define";
import { createMemoryTools } from "./memory.tool";

let facts: FactStore;
let tools: AnyTool[];
const call = (name: string, args: object) =>
  executeTool(tools, name, JSON.stringify(args));

beforeEach(() => {
  facts = createFactStore(openDatabase(":memory:"));
  tools = createMemoryTools(facts);
});

describe("memory tools", () => {
  it("remember saves a trimmed fact and reports the usage", async () => {
    expect(
      await call("remember", { text: "  A felhasználó szereti a kéket. " }),
    ).toBe("Remembered as [1]. Memory: 30 / 2000 characters.");
    expect(facts.list()[0].text).toBe("A felhasználó szereti a kéket.");
  });

  it("remember with replaces rewrites a fact", async () => {
    await call("remember", { text: "A felhasználó szereti a kéket." });
    expect(
      await call("remember", {
        text: "A felhasználó szereti a zöldet.",
        replaces: 1,
      }),
    ).toBe("Updated as [1]. Memory: 31 / 2000 characters.");
  });

  it("remember refuses an empty fact", async () => {
    expect(await call("remember", { text: "   " })).toMatch(
      /^Invalid arguments for tool remember:/,
    );
  });

  it("forget deletes a fact and tells which", async () => {
    await call("remember", { text: "egy" });
    expect(await call("forget", { id: 1 })).toBe(
      "Forgot [1]: egy Memory: 0 / 2000 characters.",
    );
  });

  it("set_memory_limit changes the limit within the maximum", async () => {
    expect(await call("set_memory_limit", { chars: 4000 })).toBe(
      "Memory limit set. Memory: 0 / 4000 characters.",
    );
    expect(await call("set_memory_limit", { chars: 100_000 })).toMatch(
      /^Invalid arguments for tool set_memory_limit:/,
    );
    expect(facts.usage().limit).toBe(4000);
  });

  it("reports a full memory to the model instead of failing", async () => {
    await call("set_memory_limit", { chars: 10 });
    expect(await call("remember", { text: "x".repeat(11) })).toMatch(
      /^Error executing tool remember: Memory is full/,
    );
  });
});
