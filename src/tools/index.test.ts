import { describe, expect, it } from "vitest";
import type { WizslaClient } from "../integrations/wizsla/client";
import { createTools } from "./index";

const names = (wizsla?: WizslaClient) =>
  createTools({ wizsla }).map((t) => t.name);

describe("createTools", () => {
  it("includes light control when Wizsla is configured", () => {
    expect(names({} as WizslaClient)).toContain("light_control");
  });

  it("leaves light control out without Wizsla, keeping the rest", () => {
    expect(names()).toEqual([
      "calculate",
      "geocode_city",
      "get_weather",
      "get_current_datetime",
    ]);
  });
});
