#!/usr/bin/env -S npx tsx

// A conversation on the command line: one question per line, an empty line
// exits.

import * as readline from "node:readline/promises";
import { createApp, type App } from "./app";
import { loadConfig } from "./config";
import { createAnswerPrinter } from "./libs/print.lib";

let app: App;
try {
  app = createApp(loadConfig());
} catch (e) {
  console.error(`Cannot start:\n${(e as Error).message}`);
  process.exit(1);
}

const { agent, conversation } = app.newSession();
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
    process.stdout.write("\n");
    const print = createAnswerPrinter();
    for await (const event of agent.stream(input)) {
      print(event);
      if (event.type === "done") conversation.save(input, event.answer);
    }
  } catch (e) {
    // An LLM error ends only this question, not the whole session.
    console.error(`\nError: ${(e as Error).message}`);
  }
}
rl.close();
app.close();
console.log("Exit.");
