#!/usr/bin/env -S npx tsx

// A conversation on the command line: one question per line, an empty line
// exits.

import * as readline from "node:readline/promises";
import { createApp, type App } from "./app";
import { loadConfig } from "./config";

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
    let midLine = false; // text was written since the last line break
    for await (const event of agent.stream(input)) {
      if (event.type === "text") {
        process.stdout.write(event.text);
        midLine = true;
      } else if (event.type === "tool_call" && midLine) {
        // What the model said before a tool call ("Megnézem…") keeps its
        // own line, apart from the tool's trace and the answer after it.
        process.stdout.write("\n");
        midLine = false;
      } else if (event.type === "done") {
        process.stdout.write("\n");
        conversation.save(input, event.answer);
      }
    }
  } catch (e) {
    // An LLM error ends only this question, not the whole session.
    console.error(`\nError: ${(e as Error).message}`);
  }
}
rl.close();
app.close();
console.log("Exit.");
