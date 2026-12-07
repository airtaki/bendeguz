#!/usr/bin/env -S npx tsx

import type { DatabaseSync } from "node:sqlite";
import * as readline from "node:readline/promises";
import { loadConfig, type Config } from "./config";
import { createTavilyClient } from "./integrations/tavily";
import { createWizslaClient } from "./integrations/wizsla/client";
import { trace } from "./libs/log.lib";
import { createAgent } from "./llm/agent";
import { createLlm } from "./llm/client";
import { createConversationArchive } from "./memory/archive";
import { databaseFile, installationId, openDatabase } from "./memory/database";
import { createFactStore } from "./memory/facts";
import { memoryPrompt } from "./memory/prompt";
import { loadPersona } from "./persona";
import { createTools } from "./tools";

let config: Config;
let persona: string;
let db: DatabaseSync;
try {
  config = loadConfig();
  persona = loadPersona(config.persona);
  db = openDatabase(databaseFile(config.persona));
} catch (e) {
  console.error(`Cannot start:\n${(e as Error).message}`);
  process.exit(1);
}

trace(`Persona: ${config.persona}`);
const wizsla = config.wizsla && createWizslaClient(config.wizsla);
if (!wizsla) trace("Wizsla is not configured: light control is off.");
const tavily = config.tavily && createTavilyClient(config.tavily);
if (!tavily) trace("Tavily is not configured: web search is off.");

const facts = createFactStore(db);
const archive = createConversationArchive(db);
const conversation = archive.startConversation();
const agent = createAgent({
  llm: createLlm(config.llm, { safetyIdentifier: installationId(db) }),
  tools: createTools({ facts, archive, tavily, wizsla }),
  // Read for every request, so a fact saved a moment ago is already known.
  systemPrompt: () => `${persona}\n\n${memoryPrompt(facts)}`,
});

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout,
});

while (true) {
  let input: string;
  try {
    input = (await rl.question("\n> ")).trim();
  } catch {
    break; // Ctrl+C / Ctrl+D closes the prompt
  }
  if (!input) break;
  try {
    const answer = await agent.ask(input);
    console.log("\n" + answer);
    conversation.save(input, answer);
  } catch (e) {
    // An LLM error ends only this question, not the whole session.
    console.error(`\nError: ${(e as Error).message}`);
  }
}
rl.close();
db.close();
console.log("Exit.");
