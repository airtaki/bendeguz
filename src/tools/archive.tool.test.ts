import { beforeEach, describe, expect, it } from "vitest";
import { createConversationArchive } from "../memory/archive";
import { openDatabase } from "../memory/database";
import { createArchiveSearchTool } from "./archive.tool";
import { executeTool, type AnyTool } from "./define";

let tools: AnyTool[];
let save: (question: string, answer: string) => void;
const search = (args: object) =>
  executeTool(tools, "search_conversations", JSON.stringify(args));

beforeEach(() => {
  const at = new Date(2026, 11, 7, 15, 59); // local time
  const archive = createConversationArchive(openDatabase(":memory:"), {
    now: () => at,
  });
  const conversation = archive.startConversation();
  save = conversation.save;
  tools = [createArchiveSearchTool(archive)];
});

describe("search_conversations", () => {
  it("lists the matching turns with their local date and time", async () => {
    save("Szombaton piacra megyek.", "Jó vásárlást!");
    expect(await search({ query: "piac" })).toBe(
      "[2026-12-07 15:59] User: Szombaton piacra megyek. / You: Jó vásárlást!",
    );
  });

  it("clips long texts", async () => {
    save("piac " + "x".repeat(400), "ok");
    const result = await search({ query: "piac" });
    expect(result).toContain("x".repeat(295) + "…");
    expect(result.length).toBeLessThan(400);
  });

  it("says when nothing matches", async () => {
    expect(await search({ query: "piac" })).toBe("No matching conversations.");
  });

  it("tells the model when results were left out", async () => {
    for (let i = 0; i < 11; i++) save(`piac ${i}`, "ok");
    expect(await search({ query: "piac" })).toMatch(
      /\n\(More results exist: narrow the search with keywords or dates\.\)$/,
    );
  });

  it("rejects a malformed date", async () => {
    expect(await search({ from: "december 7" })).toMatch(
      /^Invalid arguments for tool search_conversations:/,
    );
  });

  it("asks for keywords or dates instead of failing", async () => {
    expect(await search({})).toBe(
      "Error executing tool search_conversations: Give keywords, a date range, or both.",
    );
  });
});
