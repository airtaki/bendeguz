import type { AgentEvent } from "../llm/agent";

/**
 * Writes an agent's answer to stdout as it is streamed. What the model says
 * before a tool call ("Megnézem…") keeps its own line, apart from the tool's
 * trace (on stderr) and the answer after it.
 */
export function createAnswerPrinter(
  write: (text: string) => void = (text) => process.stdout.write(text),
): (event: AgentEvent) => void {
  let midLine = false; // text was written since the last line break
  return (event) => {
    if (event.type === "text") {
      write(event.text);
      midLine = true;
    } else if (event.type === "tool_call" && midLine) {
      write("\n");
      midLine = false;
    } else if (event.type === "done") {
      write("\n");
      midLine = false;
    }
  };
}
