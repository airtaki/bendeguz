import { describe, expect, it } from "vitest";
import type { WizslaClient } from "../integrations/wizsla/client";
import { createConversationArchive } from "../memory/archive";
import { openDatabase } from "../memory/database";
import { createFactStore } from "../memory/facts";
import { createTools } from "./index";

const db = openDatabase(":memory:");
const facts = createFactStore(db);
const archive = createConversationArchive(db);
const names = (wizsla?: WizslaClient) =>
  createTools({ facts, archive, wizsla }).map((t) => t.name);

describe("createTools", () => {
  it("includes light control when Wizsla is configured", () => {
    expect(names({} as WizslaClient)).toContain("light_control");
  });

  it("leaves light control out without Wizsla, keeping the rest", () => {
    expect(names()).toEqual([
      "calculate",
      "geocode_city",
      "get_weather",
      "get_current_datetime",
      "remember",
      "forget",
      "set_memory_limit",
      "search_conversations",
    ]);
  });
});
