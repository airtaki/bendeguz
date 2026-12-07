#!/usr/bin/env -S npx tsx

// Prints the agent's long-term memory exactly as stored, without a model in
// between: the agent itself would tell it in its own words.

import { loadConfig } from "./config";
import { databaseFile, openDatabase } from "./memory/database";
import { createFactStore } from "./memory/facts";
import { formatFact } from "./memory/prompt";

let persona: string;
try {
  ({ persona } = loadConfig());
} catch (e) {
  console.error(`Cannot start:\n${(e as Error).message}`);
  process.exit(1);
}

const db = openDatabase(databaseFile(persona));
const facts = createFactStore(db);
const { used, limit } = facts.usage();
const list = facts.list();

console.log(
  `Memory of ${persona}: ${list.length} facts, ${used} / ${limit} characters`,
);
for (const fact of list) console.log(formatFact(fact));
db.close();
