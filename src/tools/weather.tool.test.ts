import { afterEach, describe, expect, it, vi } from "vitest";
import { executeTool } from "./define";
import { getWeather } from "./weather.tool";

const fetchMock = vi.fn<typeof fetch>();
vi.stubGlobal("fetch", fetchMock);
afterEach(() => fetchMock.mockReset());

describe("get_weather", () => {
  it("names the units of every measurement", async () => {
    fetchMock.mockResolvedValue(
      Response.json({
        current_weather: {
          time: "2026-12-07T19:00",
          interval: 900,
          temperature: -1.3,
          windspeed: 4.3,
          winddirection: 271,
          weathercode: 0,
          is_day: 0,
        },
      }),
    );

    const out = await executeTool(
      [getWeather],
      "get_weather",
      JSON.stringify({ latitude: 47.5, longitude: 19.04 }),
    );
    expect(JSON.parse(out)).toEqual({
      time: "2026-12-07T19:00",
      temperature_celsius: -1.3,
      wind_speed_kmh: 4.3,
      wind_direction_degrees: 271,
      weathercode: 0,
      is_day: 0,
    });
  });
});
