import type { LedgerClient } from "../integrations/ledger";
import type { TavilyClient } from "../integrations/tavily";
import type { WizslaClient } from "../integrations/wizsla/client";
import type { ConversationArchive } from "../memory/archive";
import type { FactStore } from "../memory/facts";
import { createArchiveSearchTool } from "./archive.tool";
import { calculate } from "./calculator.tool";
import type { AnyTool } from "./define";
import { getDateTime } from "./datetime.tool";
import { geocodeCity } from "./geocode.tool";
import { createLedgerTools } from "./ledger.tool";
import { createLightControlTool } from "./lights.tool";
import { createMemoryTools } from "./memory.tool";
import { wait } from "./wait.tool";
import { getWeather } from "./weather.tool";
import { createWebSearchTool } from "./web-search.tool";

/**
 * Every tool the agent can use, wired to the services they need. A tool whose
 * service is not configured is left out, so the model does not offer it.
 */
export function createTools({
  facts,
  archive,
  ledger,
  tavily,
  wizsla,
}: {
  facts: FactStore;
  archive: ConversationArchive;
  ledger?: LedgerClient;
  tavily?: TavilyClient;
  wizsla?: WizslaClient;
}): AnyTool[] {
  return [
    calculate,
    geocodeCity,
    getWeather,
    getDateTime,
    wait,
    ...createMemoryTools(facts),
    createArchiveSearchTool(archive),
    ...(ledger ? createLedgerTools(ledger) : []),
    ...(tavily ? [createWebSearchTool(tavily)] : []),
    ...(wizsla ? [createLightControlTool(wizsla)] : []),
  ];
}
