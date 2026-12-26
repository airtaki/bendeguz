import type { DatabaseSync } from "node:sqlite";
import type { Config } from "./config";
import { createLedgerClient } from "./integrations/ledger";
import { createTavilyClient } from "./integrations/tavily";
import { createWizslaClient } from "./integrations/wizsla/client";
import { trace } from "./libs/log.lib";
import { createAgent, type Agent } from "./llm/agent";
import { createLlm, type Llm } from "./llm/client";
import { createConversationArchive, type Conversation } from "./memory/archive";
import { databaseFile, installationId, openDatabase } from "./memory/database";
import { createFactStore } from "./memory/facts";
import { memoryPrompt } from "./memory/prompt";
import { loadPersona } from "./persona";
import { createTools } from "./tools";
import { createStt, type SttEngine } from "./voice/stt";
import { createTts, type TtsEngine } from "./voice/tts";

/** One conversation: its own history, archived turn by turn. */
export type Session = {
  agent: Agent;
  conversation: Conversation;
};

export type App = {
  /** The persona that talks, as chosen with PERSONA. */
  persona: string;
  /** Reads answers aloud; missing when TTS_ENGINE is not set. */
  tts?: TtsEngine;
  /** Writes down spoken questions; missing when STT_ENGINE is not set. */
  stt?: SttEngine;
  /**
   * Starts a new conversation. Every session has its own history; the
   * persona's memory (facts and archive) is shared by all of them.
   */
  newSession(): Session;
  close(): void;
};

/**
 * The composition root: builds the clients, the memory and the tools from the
 * configuration, once, for every front end. Throws if the persona or its
 * database cannot be opened. Tests pass in an in-memory database and a
 * scripted model.
 */
export function createApp(
  config: Config,
  overrides: { db?: DatabaseSync; llm?: Llm } = {},
): App {
  const persona = loadPersona(config.persona);
  const db = overrides.db ?? openDatabase(databaseFile(config.persona));

  trace(`Persona: ${config.persona}`);
  const wizsla = config.wizsla && createWizslaClient(config.wizsla);
  if (!wizsla) trace("Wizsla is not configured: light control is off.");
  const tavily = config.tavily && createTavilyClient(config.tavily);
  if (!tavily) trace("Tavily is not configured: web search is off.");
  const ledger = config.ledger && createLedgerClient(config.ledger);
  if (!ledger) trace("The ledger is not configured: club finances are off.");

  const facts = createFactStore(db);
  const archive = createConversationArchive(db);
  const llm =
    overrides.llm ??
    createLlm(config.llm, { safetyIdentifier: installationId(db) });
  const tools = createTools({ facts, archive, ledger, tavily, wizsla });
  const tts = config.tts && createTts(config.tts);
  const stt = config.stt && createStt(config.stt);

  return {
    persona: config.persona,
    ...(tts && { tts }),
    ...(stt && { stt }),
    newSession: () => ({
      agent: createAgent({
        llm,
        tools,
        // Read when a conversation starts, and again only when its history
        // is trimmed: see createAgent.
        systemPrompt: () => `${persona}\n\n${memoryPrompt(facts)}`,
      }),
      conversation: archive.startConversation(),
    }),
    close() {
      db.close();
      ledger?.close().catch((e: Error) => trace(`Ledger: ${e.message}`));
    },
  };
}
