#!/usr/bin/env -S npx tsx

import * as readline from "node:readline/promises";
import { loadConfig, type Config } from "./config";
import { createWizslaClient } from "./integrations/wizsla/client";
import { trace } from "./libs/log.lib";
import { createAgent } from "./llm/agent";
import { createLlm } from "./llm/client";
import { loadPersona } from "./persona";
import { createTools } from "./tools";

let config: Config;
let persona: string;
try {
  config = loadConfig();
  persona = loadPersona("proxima");
} catch (e) {
  console.error(`Configuration error:\n${(e as Error).message}`);
  process.exit(1);
}

const wizsla = config.wizsla && createWizslaClient(config.wizsla);
if (!wizsla) trace("Wizsla is not configured: light control is off.");

const agent = createAgent({
  llm: createLlm(config.llm),
  tools: createTools({ wizsla }),
  systemPrompt: persona,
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
    console.log("\n" + (await agent.ask(input)));
  } catch (e) {
    // An LLM error ends only this question, not the whole session.
    console.error(`\nError: ${(e as Error).message}`);
  }
}
rl.close();
console.log("Exit.");
