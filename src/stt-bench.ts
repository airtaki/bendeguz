#!/usr/bin/env -S npx tsx

// Measures speech recognition on a fixed sample of Common Voice's Hungarian
// test set: how many words each engine gets wrong, and how long it takes.
// A whisper.cpp model is named by its file (ggml-<name>.bin in
// data/models/whisper) and gets a server of its own, started the same way
// as by npm run whisper; "elevenlabs" measures ElevenLabs Scribe (it costs
// credits). Every engine goes through the same transcribe() as Bendegúz.
//
//   npm run stt-bench -- small large-v3-turbo-q5_0
//   npm run stt-bench -- --clips 100 elevenlabs

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { availableParallelism, cpus, totalmem } from "node:os";
import { basename, join } from "node:path";
import { parseArgs } from "node:util";
import {
  findCommonVoice,
  readCommonVoice,
  sample,
  type Clip,
} from "./bench/common-voice";
import { errorRates, score, type Score } from "./bench/wer";
import { loadConfig } from "./config";
import { startWhisperServer, createWhisperStt } from "./integrations/whisper";
import { decodeAudio } from "./libs/ffmpeg.lib";
import { trace } from "./libs/log.lib";
import { createStt, sttFormat, transcribe, type SttEngine } from "./voice/stt";

const usage =
  "Usage: npm run stt-bench -- [--clips 500] [--corpus <Common Voice language folder>] <whisper model | elevenlabs>...";
const benchDir = "data/bench";
/** This many failures in a row mean the engine is down, not unlucky. */
const maxFailuresInARow = 5;

let options;
try {
  options = parseArgs({
    allowPositionals: true,
    options: {
      clips: { type: "string", default: "500" },
      corpus: { type: "string" },
    },
  });
} catch (e) {
  console.error(`${e instanceof Error ? e.message : e}\n${usage}`);
  process.exit(1);
}
const engines = options.positionals;
const clipCount = Number(options.values.clips);
if (engines.length === 0 || !Number.isInteger(clipCount) || clipCount < 1) {
  console.error(usage);
  process.exit(1);
}

/** One clip's outcome, kept in the JSON report to look into errors. */
type ClipResult = Score & {
  clip: string;
  said: string;
  heard: string;
  audioSeconds: number;
  seconds: number;
  error?: string;
};

/** The sample's audio as the engines hear it, converted once and kept. */
async function prepareAudio(clips: Clip[]): Promise<Uint8Array[]> {
  const cache = join(benchDir, "audio");
  await mkdir(cache, { recursive: true });
  const audio: Uint8Array[] = [];
  let next = 0;
  let done = 0;
  const worker = async () => {
    while (next < clips.length) {
      const i = next++;
      const clip = clips[i]!;
      const file = join(cache, `${basename(clip.audio)}.pcm`);
      audio[i] = await readFile(file).catch(async () => {
        const pcm = await decodeAudio(clip.audio, sttFormat);
        await writeFile(file, pcm);
        return pcm;
      });
      if (++done % 100 === 0) trace(`Audio ready: ${done}/${clips.length}`);
    }
  };
  const workers = Math.max(1, availableParallelism() - 1);
  await Promise.all(Array.from({ length: workers }, worker));
  return audio;
}

/** A port nobody listens on now, for a whisper.cpp server of the bench's. */
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer().listen(0, "127.0.0.1", () => {
      const { port } = server.address() as { port: number };
      server.close(() => resolve(port));
    });
    server.on("error", reject);
  });
}

/** The engine to measure, and how to put it away afterwards. */
async function open(
  name: string,
): Promise<{ engine: SttEngine; close(): Promise<void> }> {
  if (name === "elevenlabs") {
    const env = { ...process.env, STT_ENGINE: "elevenlabs" };
    const { stt } = loadConfig({ env });
    return { engine: createStt(stt!), close: async () => {} };
  }
  const server = await startWhisperServer({
    model: name,
    port: await freePort(),
  });
  stopOnExit = server.stop;
  return {
    engine: createWhisperStt({ baseUrl: server.baseUrl }),
    close: server.stop,
  };
}

/** Stops the bench's own whisper.cpp server on Ctrl+C. */
let stopOnExit: (() => Promise<void>) | undefined;
process.on("SIGINT", () => {
  void (stopOnExit?.() ?? Promise.resolve()).finally(() => process.exit(130));
});

async function measure(
  name: string,
  clips: Clip[],
  audio: Uint8Array[],
): Promise<ClipResult[]> {
  trace(`${name}: starting`);
  const { engine, close } = await open(name);
  try {
    // The first request also loads and compiles: not part of the timing.
    await transcribe(engine, audio[0]!);
    const results: ClipResult[] = [];
    let failuresInARow = 0;
    for (const [i, clip] of clips.entries()) {
      const started = performance.now();
      let heard = "";
      let error: string | undefined;
      try {
        heard = await transcribe(engine, audio[i]!);
        failuresInARow = 0;
      } catch (e) {
        error = e instanceof Error ? e.message : String(e);
        if (++failuresInARow >= maxFailuresInARow) {
          throw new Error(`${name} failed ${failuresInARow} times: ${error}`);
        }
      }
      results.push({
        clip: basename(clip.audio),
        said: clip.sentence,
        heard,
        audioSeconds: audio[i]!.length / 2 / sttFormat.sampleRate,
        seconds: (performance.now() - started) / 1000,
        ...(error && { error }),
        ...score(clip.sentence, heard),
      });
      if ((i + 1) % 25 === 0) trace(`${name}: ${i + 1}/${clips.length}`);
    }
    return results;
  } finally {
    await close();
    stopOnExit = undefined;
  }
}

/** The figures of one engine, for the table and the report. */
function summarize(results: ClipResult[]) {
  const measured = results.filter((r) => !r.error);
  const times = measured.map((r) => r.seconds).sort((a, b) => a - b);
  const at = (q: number) =>
    times[Math.min(times.length - 1, Math.floor(q * times.length))] ?? NaN;
  const total = (key: "seconds" | "audioSeconds") =>
    measured.reduce((sum, r) => sum + r[key], 0);
  return {
    clips: results.length,
    ...errorRates(measured),
    medianSeconds: at(0.5),
    p90Seconds: at(0.9),
    realTimeFactor: total("seconds") / total("audioSeconds"),
    empty: measured.filter((r) => !r.heard).length,
    withDigits: measured.filter((r) => /\d/.test(r.heard)).length,
    failed: results.length - measured.length,
  };
}

const percent = (x: number) => `${(x * 100).toFixed(1)}%`;

try {
  // The newest release unpacked in data/, unless another folder is named.
  const corpus = options.values.corpus ?? (await findCommonVoice("data"));
  const clips = sample(await readCommonVoice(corpus), clipCount);
  trace(`Sample: ${clips.length} clips of ${corpus}`);
  const audio = await prepareAudio(clips);
  const report = [];
  for (const name of engines) {
    const results = await measure(name, clips, audio);
    report.push({ engine: name, ...summarize(results), results });
  }

  console.log(
    "| Engine | WER | CER | Median | p90 | RTF | Empty | Digits | Failed |",
  );
  console.log("| --- | --- | --- | --- | --- | --- | --- | --- | --- |");
  for (const r of report) {
    console.log(
      `| ${r.engine} | ${percent(r.wer)} | ${percent(r.cer)} | ` +
        `${r.medianSeconds.toFixed(2)} s | ${r.p90Seconds.toFixed(2)} s | ` +
        `${r.realTimeFactor.toFixed(2)} | ${r.empty} | ${r.withDigits} | ${r.failed} |`,
    );
  }

  await mkdir(benchDir, { recursive: true });
  const file = join(
    benchDir,
    `stt-${new Date().toISOString().replace(/[:.]/g, "-")}.json`,
  );
  const machine = {
    cpu: cpus()[0]?.model,
    memoryGb: Math.round(totalmem() / 2 ** 30),
    platform: process.platform,
  };
  await writeFile(
    file,
    JSON.stringify({ machine, clips: clips.length, report }, null, 2),
  );
  trace(`Every clip, with what was heard: ${file}`);
} catch (e) {
  console.error(`Error: ${e instanceof Error ? e.message : e}`);
  await stopOnExit?.();
  process.exit(1);
}
