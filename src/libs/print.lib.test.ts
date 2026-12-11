import { describe, expect, it } from "vitest";
import { createAnswerPrinter } from "./print.lib";

describe("createAnswerPrinter", () => {
  it("prints the text, with a line break before a tool call and at the end", () => {
    let out = "";
    const print = createAnswerPrinter((text) => (out += text));

    print({ type: "tool_call", name: "a", arguments: "{}" });
    print({ type: "text", text: "Megnézem." });
    print({ type: "tool_call", name: "b", arguments: "{}" });
    print({ type: "tool_result", name: "b", result: "{}" });
    print({ type: "tool_call", name: "c", arguments: "{}" });
    print({ type: "text", text: "Kész" });
    print({ type: "text", text: "." });
    print({ type: "done", answer: "Kész." });

    expect(out).toBe("Megnézem.\nKész.\n");
  });
});
