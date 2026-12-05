import { afterEach, describe, expect, it, vi } from "vitest";
import { getDateTime } from "./datetime.tool";

afterEach(() => vi.useRealTimers());

describe("get_current_datetime", () => {
  it("returns the local time with its offset, weekday and time zone", async () => {
    const now = new Date("2026-12-05T17:30:45Z");
    vi.useFakeTimers({ now });

    const result = JSON.parse(await getDateTime.run({}));

    expect(result.datetime).toMatch(
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/,
    );
    // Whatever the machine's time zone, it must be the same instant.
    expect(new Date(result.datetime).getTime()).toBe(now.getTime());
    expect(result.weekday).toBe(
      now.toLocaleString("en-US", { weekday: "long" }),
    );
    expect(result.timezone).toBe(
      Intl.DateTimeFormat().resolvedOptions().timeZone,
    );
  });
});
