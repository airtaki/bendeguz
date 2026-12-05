import { styleText } from "node:util";

const maxTraceChars = 300;

/**
 * Prints a dimmed trace line to stderr, so stdout carries only the answers.
 * styleText drops the colour when stderr is not a terminal or NO_COLOR is set.
 */
export function trace(line: string): void {
  const short =
    line.length > maxTraceChars ? line.slice(0, maxTraceChars) + "…" : line;
  console.error(styleText("dim", short, { stream: process.stderr }));
}
