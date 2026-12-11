import { spawn } from "node:child_process";
import type { AudioFormat } from "../voice/tts";

/** ffmpeg's arguments for raw 16-bit mono PCM in `format`, on stdout. */
export function pcmOutputArgs({ sampleRate }: AudioFormat): string[] {
  return ["-ac", "1", "-ar", String(sampleRate), "-f", "s16le", "pipe:1"];
}

/** Any audio file ffmpeg can read, as raw 16-bit mono PCM in `format`. */
export function decodeAudio(
  file: string,
  format: AudioFormat,
): Promise<Uint8Array> {
  return ffmpeg(["-nostdin", "-i", file, ...pcmOutputArgs(format)]);
}

/**
 * Runs ffmpeg and returns what it writes to stdout. `stop`, if given, is
 * called with a function that ends the recording early.
 */
export function ffmpeg(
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
