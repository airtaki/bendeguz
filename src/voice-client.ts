#!/usr/bin/env -S npx tsx

// Tries the voice socket of a running server (npm run server) as a client
// would: asks one question, prints the answer as it comes, saves the speech
// as a WAV file and, on macOS, plays it. Ctrl+C cancels the answer. It uses
// the server's settings and token from .env.
//
//   npm run voice -- "Milyen idő van Budapesten?"

import { execFile } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import type { ServerMessage } from "./api/voice";
import { loadConfig, type ServerConfig } from "./config";
import { fetchJson } from "./libs/http.lib";
import { trace } from "./libs/log.lib";
import { createAnswerPrinter } from "./libs/print.lib";
import { wavHeader } from "./voice/wav";

const question = process.argv.slice(2).join(" ").trim();
if (!question) {
  console.error('Usage: npm run voice -- "Milyen idő van Budapesten?"');
  process.exit(1);
}

let settings: ServerConfig;
try {
  const { server } = loadConfig();
  if (!server) throw new Error("API_TOKEN is required, as for the server.");
  settings = server;
} catch (e) {
  console.error(`Cannot start:\n${(e as Error).message}`);
  process.exit(1);
}

/** What the server may send, checked: see ServerMessage. */
const serverMessage = z.discriminatedUnion("type", [
  z.object({ type: z.literal("text"), text: z.string() }),
  z.object({
    type: z.literal("tool_call"),
    name: z.string(),
    arguments: z.string(),
  }),
  z.object({
    type: z.literal("tool_result"),
    name: z.string(),
    result: z.string(),
  }),
  z.object({ type: z.literal("done"), answer: z.string() }),
  z.object({
    type: z.literal("audio_start"),
    sampleRate: z.number().int().positive(),
  }),
  z.object({ type: z.literal("audio_end") }),
  z.object({ type: z.literal("cancelled") }),
  z.object({ type: z.literal("error"), message: z.string() }),
]);

// A server listening on every address is reached on this machine.
const host = ["0.0.0.0", "::"].includes(settings.host)
  ? "127.0.0.1"
  : settings.host;
const base = `${host}:${settings.port}`;
const auth = { Authorization: `Bearer ${settings.token}` };

/** Calls the HTTP API; a server that is not running gets a clear error. */
const call = <S extends z.ZodType>(
  method: string,
  path: string,
  schema: S,
): Promise<z.infer<S>> =>
  fetchJson(`http://${base}${path}`, schema, { method, headers: auth }).catch(
    (e: unknown) => {
      throw e instanceof TypeError
        ? new Error(
            `Cannot reach http://${base}: is it running (npm run server)?`,
          )
        : e;
    },
  );

type Outcome = {
  cancelled: boolean;
  sampleRate?: number;
  audio: Uint8Array[];
};

/**
 * Asks the question on the session's voice socket, printing the answer as
 * it comes; resolves when the turn is over, rejects on an error or if the
 * socket closes first.
 */
const ask = (ticket: string) =>
  new Promise<Outcome>((resolve, reject) => {
    const ws = new WebSocket(
      `ws://${base}/v1/voice?ticket=${encodeURIComponent(ticket)}`,
    );
    ws.binaryType = "arraybuffer";
    const print = createAnswerPrinter();
    const outcome: Outcome = { cancelled: false, audio: [] };
    let sent = 0;
    let firstText: number | undefined;
    let firstAudio: number | undefined;
    let over = false;
    let cancelling = false;

    const seconds = (ms?: number) =>
      ms === undefined ? "–" : `${((ms - sent) / 1000).toFixed(1)} s`;
    const cancel = () => {
      // What the server still sends until it stops is not printed.
      cancelling = true;
      process.stdout.write("\n");
      trace("Cancelling…");
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: "cancel" }));
      } else process.exit(130);
    };
    const finish = (error?: Error) => {
      over = true;
      process.off("SIGINT", cancel);
      ws.close();
      trace(
        `Voice: first text after ${seconds(firstText)}, ` +
          `first audio after ${seconds(firstAudio)}`,
      );
      if (error) reject(error);
      else resolve(outcome);
    };

    process.on("SIGINT", cancel);
    ws.addEventListener("open", () => {
      sent = performance.now();
      ws.send(JSON.stringify({ type: "message", text: question }));
    });
    ws.addEventListener("message", ({ data }) => {
      if (typeof data !== "string") {
        firstAudio ??= performance.now();
        outcome.audio.push(new Uint8Array(data as ArrayBuffer));
        return;
      }
      const parsed = serverMessage.safeParse(JSON.parse(data));
      if (!parsed.success) {
        finish(new Error(`Unexpected message: ${data}`));
        return;
      }
      const message: ServerMessage = parsed.data;
      switch (message.type) {
        case "audio_start":
          outcome.sampleRate = message.sampleRate;
          break;
        case "text":
          firstText ??= performance.now();
          if (!cancelling) print(message);
          break;
        case "tool_call":
          print(message);
          trace(`→ ${message.name} ${message.arguments}`);
          break;
        case "tool_result":
          break;
        case "done":
          print(message);
          // Without speech, the turn ends here.
          if (outcome.sampleRate === undefined) finish();
          break;
        case "audio_end":
          finish();
          break;
        case "cancelled":
          outcome.cancelled = true;
          finish();
          break;
        case "error":
          finish(new Error(message.message));
          break;
      }
    });
    ws.addEventListener("close", ({ code, reason }) => {
      if (over) return;
      over = true;
      process.off("SIGINT", cancel);
      reject(
        new Error(
          `The voice socket closed (code ${code}${reason ? `: ${reason}` : ""}).`,
        ),
      );
    });
  });

let sessionId: string | undefined;
try {
  ({ sessionId } = await call(
    "POST",
    "/v1/sessions",
    z.object({ sessionId: z.string() }),
  ));
  const { ticket } = await call(
    "POST",
    `/v1/sessions/${sessionId}/voice`,
    z.object({ ticket: z.string() }),
  );
  process.stdout.write("\n");
  const { cancelled, sampleRate, audio } = await ask(ticket);
  const pcm = Buffer.concat(audio);
  if (cancelled) {
    trace("Cancelled: the turn is forgotten.");
    process.exitCode = 130;
  } else if (sampleRate !== undefined && pcm.length) {
    const file = join(tmpdir(), "bendeguz-voice.wav");
    await writeFile(file, [wavHeader({ sampleRate }, pcm.length), pcm]);
    trace(`Audio: ${file}`);
    if (process.platform === "darwin") {
      await promisify(execFile)("afplay", [file]);
    }
  } else {
    trace("No speech: the server has no TTS_ENGINE.");
  }
} catch (e) {
  console.error(`\nError: ${(e as Error).message}`);
  process.exitCode = 1;
} finally {
  // The client is done with its session; the turn stays in the archive.
  if (sessionId) {
    await fetch(`http://${base}/v1/sessions/${sessionId}`, {
      method: "DELETE",
      headers: auth,
    }).catch(() => undefined);
  }
}
