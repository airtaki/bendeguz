#!/usr/bin/env -S npx tsx

// Prints the agent's long-term memory exactly as stored, without a model in
// between: the agent itself would tell it in its own words.

import { openDatabase } from "./memory/database";
import { createFactStore } from "./memory/facts";
import { formatFact } from "./memory/prompt";

const db = openDatabase();
const facts = createFactStore(db);
const { used, limit } = facts.usage();
const list = facts.list();

console.log(`Memory: ${list.length} facts, ${used} / ${limit} characters`);
for (const fact of list) console.log(formatFact(fact));
db.close();
