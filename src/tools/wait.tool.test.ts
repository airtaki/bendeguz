import { afterEach, describe, expect, it, vi } from "vitest";
import { executeTool } from "./define";
import { maxWaitSeconds, wait } from "./wait.tool";

afterEach(() => vi.useRealTimers());

describe("wait", () => {
  it("returns only once the time has passed", async () => {
    vi.useFakeTimers();
    let result: string | undefined;
    void executeTool([wait], "wait", '{"seconds":5}').then((r) => (result = r));

    await vi.advanceTimersByTimeAsync(4999);
    expect(result).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    expect(result).toBe("Waited 5 s.");
  });

  it.each([0, -1, maxWaitSeconds + 1])(
    "refuses to wait %s seconds, telling the model why",
    async (seconds) => {
      const result = await executeTool(
        [wait],
        "wait",
        JSON.stringify({ seconds }),
      );
      expect(result).toMatch(
        /^Invalid arguments for tool wait:[^]*at seconds$/,
      );
    },
  );
});
