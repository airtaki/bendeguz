#!/usr/bin/env -S npx tsx

// Asks one question and reads the answer aloud, to try a speech engine: the
// text is printed as on the command line, the speech is saved as a WAV file
// and, on macOS, played with afplay. The turn is archived like any other.
//
//   npm run speak -- "Milyen idő van Budapesten?"

import { execFile } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { createApp, type App } from "./app";
import { loadConfig } from "./config";
import { trace } from "./libs/log.lib";
import { createAnswerPrinter } from "./libs/print.lib";
import { runTurn } from "./turn";
import { wavHeader } from "./voice/wav";

const question = process.argv.slice(2).join(" ").trim();
if (!question) {
  console.error('Usage: npm run speak -- "Milyen idő van Budapesten?"');
  process.exit(1);
}

let app: App;
try {
  app = createApp(loadConfig());
} catch (e) {
  console.error(`Cannot start:\n${(e as Error).message}`);
  process.exit(1);
}
const tts = app.tts;
if (!tts) {
  console.error("Cannot speak: set TTS_ENGINE in .env (e.g. elevenlabs).");
  app.close();
  process.exit(1);
}

const chunks: Uint8Array[] = [];

try {
  process.stdout.write("\n");
  await runTurn(app.newSession(), question, {
    onEvent: createAnswerPrinter(),
    tts,
    onAudio: (chunk) => chunks.push(chunk),
  });
  const pcm = Buffer.concat(chunks);
  if (pcm.length) {
    const file = join(tmpdir(), "bendeguz-speak.wav");
    await writeFile(file, [wavHeader(tts.format, pcm.length), pcm]);
    trace(`Audio: ${file}`);
    if (process.platform === "darwin") {
      await promisify(execFile)("afplay", [file]);
    }
  }
} catch (e) {
  console.error(`\nError: ${(e as Error).message}`);
  process.exitCode = 1;
} finally {
  app.close();
}
