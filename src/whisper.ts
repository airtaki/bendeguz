#!/usr/bin/env -S npx tsx

// Starts whisper.cpp's server for speech recognition on 127.0.0.1:8789,
// with a model downloaded into data/models/whisper: large-v3-turbo-q5_0
// unless another is named. Ctrl+C stops it.
//
//   npm run whisper
//   npm run whisper small

import { spawn } from "node:child_process";
import {
  defaultWhisperModel,
  defaultWhisperPort,
  requireModel,
  whisperServerArgs,
} from "./integrations/whisper";

const model = process.argv[2] ?? defaultWhisperModel;
try {
  await requireModel(model);
  const args = whisperServerArgs({ model, port: defaultWhisperPort });
  const child = spawn("whisper-server", args, { stdio: "inherit" });
  // Ctrl+C reaches whisper-server too: wait for it to stop, then exit.
  process.on("SIGINT", () => {});
  process.on("SIGTERM", () => child.kill("SIGTERM"));
  child.on("error", (e: NodeJS.ErrnoException) => {
    console.error(
      e.code === "ENOENT"
        ? "whisper-server is needed: brew install whisper-cpp"
        : e.message,
    );
    process.exit(1);
  });
  child.on("exit", (code) => process.exit(code ?? 0));
} catch (e) {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
}
