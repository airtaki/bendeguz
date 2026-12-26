import { describe, expect, it } from "vitest";
import type { LedgerClient } from "../integrations/ledger";
import type { TavilyClient } from "../integrations/tavily";
import type { WizslaClient } from "../integrations/wizsla/client";
import { createConversationArchive } from "../memory/archive";
import { openDatabase } from "../memory/database";
import { createFactStore } from "../memory/facts";
import { createTools } from "./index";

const db = openDatabase(":memory:");
const facts = createFactStore(db);
const archive = createConversationArchive(db);
const names = (services: {
  ledger?: LedgerClient;
  tavily?: TavilyClient;
  wizsla?: WizslaClient;
}) => createTools({ facts, archive, ...services }).map((t) => t.name);

describe("createTools", () => {
  it("includes what is configured", () => {
    expect(
      names({
        ledger: {} as LedgerClient,
        tavily: {} as TavilyClient,
        wizsla: {} as WizslaClient,
      }),
    ).toEqual(
      expect.arrayContaining([
        "club_finances",
        "club_report",
        "web_search",
        "light_control",
      ]),
    );
  });

  it("leaves out what is not configured, keeping the rest", () => {
    expect(names({})).toEqual([
      "calculate",
      "geocode_city",
      "get_weather",
      "get_current_datetime",
      "wait",
      "remember",
      "forget",
      "set_memory_limit",
      "search_conversations",
    ]);
  });
});
