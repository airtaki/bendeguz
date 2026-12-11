#!/usr/bin/env -S npx tsx

// Writes down what is said in a recording, to try a speech recognition
// engine: any audio file ffmpeg can read, or the Mac's microphone until
// Enter is pressed. Nothing is sent to the model.
//
//   npm run transcribe -- recording.m4a
//   npm run transcribe -- --mic

import { spawn } from "node:child_process";
import { createInterface } from "node:readline/promises";
import { loadConfig } from "./config";
import { trace } from "./libs/log.lib";
import { createStt, sttFormat, transcribe, type SttEngine } from "./voice/stt";

/** The longest recording from the microphone, as in the web client. */
const maxMicSeconds = 30;
/** ffmpeg's output: raw PCM in the format a speech engine hears. */
const pcmOutput = [
  ...["-ac", "1", "-ar", String(sttFormat.sampleRate)],
  ...["-f", "s16le", "pipe:1"],
];

const [source, ...rest] = process.argv.slice(2);
if (!source || rest.length > 0) {
  console.error("Usage: npm run transcribe -- <audio file> | --mic");
  process.exit(1);
}

let engine: SttEngine;
try {
  const { stt } = loadConfig();
  if (!stt) throw new Error("Cannot transcribe: set STT_ENGINE in .env");
  engine = createStt(stt);
} catch (e) {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
}

/**
 * Runs ffmpeg and returns what it writes to stdout. `stop`, if given, is
 * called with a function that ends the recording early.
 */
function ffmpeg(
  args: string[],
  stop?: (end: () => void) => void,
): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      "ffmpeg",
      ["-hide_banner", "-loglevel", "error", ...args],
      {
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    const out: Buffer[] = [];
    let errors = "";
    child.stdout.on("data", (chunk: Buffer) => out.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => (errors += chunk));
    child.on("error", (e: NodeJS.ErrnoException) =>
      reject(
        e.code === "ENOENT"
          ? new Error("ffmpeg is needed: brew install ffmpeg")
          : e,
      ),
    );
    child.on("close", (code, signal) => {
      // Stopped by us (SIGINT): ffmpeg finishes the recording and exits 255.
      if (code === 0 || signal || code === 255) {
        resolve(new Uint8Array(Buffer.concat(out)));
      } else {
        reject(new Error(`ffmpeg failed: ${errors.trim() || `exit ${code}`}`));
      }
    });
    stop?.(() => child.kill("SIGINT"));
  });
}

/** Records the Mac's default microphone until Enter, or 30 seconds. */
async function record(): Promise<Uint8Array> {
  if (process.platform !== "darwin") {
    throw new Error("--mic works on macOS only; give an audio file instead.");
  }
  const input = ["-f", "avfoundation", "-i", ":default"];
  const limit = ["-t", String(maxMicSeconds)];
  const lines = createInterface({ input: process.stdin });
  console.error(`Listening… press Enter to stop (${maxMicSeconds} s at most).`);
  try {
    return await ffmpeg([...input, ...limit, ...pcmOutput], (end) => {
      // Closed unanswered when the 30 seconds are up: nothing to stop then.
      lines.question("").then(end, () => {});
    });
  } finally {
    lines.close();
  }
}

try {
  const audio =
    source === "--mic"
      ? await record()
      : await ffmpeg(["-nostdin", "-i", source, ...pcmOutput]);
  const seconds = audio.length / 2 / sttFormat.sampleRate;
  const started = performance.now();
  const text = await transcribe(engine, audio);
  const took = (performance.now() - started) / 1000;
  trace(
    `Transcribed ${seconds.toFixed(1)} s of audio with ${engine.name} ` +
      `in ${took.toFixed(2)} s.`,
  );
  if (text) console.log(text);
  else console.error("Nothing heard: silence, or too short.");
} catch (e) {
  console.error(`Error: ${e instanceof Error ? e.message : e}`);
  process.exit(1);
}
