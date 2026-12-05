import { describe, expect, it } from "vitest";
import { calculate } from "./calculator.tool";
import { executeTool } from "./define";

const run = (expression: string) =>
  executeTool([calculate], "calculate", JSON.stringify({ expression }));

describe("calculate", () => {
  it.each([
    ["17 * 23", "391"],
    ["2^10 / 4", "256"],
    ["sqrt(2) * sqrt(2)", "2.0000000000000004"],
    ["0.1 + 0.2", "0.30000000000000004"],
    ["5 cm to mm", "50 mm"],
  ])("evaluates %s", async (expression, result) => {
    expect(await run(expression)).toBe(result);
  });

  it("reports an invalid expression instead of failing", async () => {
    expect(await run("2 +* 3")).toMatch(
      /^Error executing tool calculate: Value expected/,
    );
  });
});
