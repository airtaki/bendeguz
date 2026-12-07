import { afterEach, describe, expect, it, vi } from "vitest";
import { findPlace, getCurrentWeather } from "./open-meteo";

const fetchMock = vi.fn<typeof fetch>();
vi.stubGlobal("fetch", fetchMock);
afterEach(() => fetchMock.mockReset());

/** The URL of the n-th fetch call, parsed. */
const requestedUrl = (n = 0) => new URL(String(fetchMock.mock.calls[n][0]));

const budapest = {
  name: "Budapest",
  country: "Hungary",
  latitude: 47.49835,
  longitude: 19.04045,
};

describe("findPlace", () => {
  it("returns the best match, without the fields it does not use", async () => {
    fetchMock.mockResolvedValue(
      Response.json({ results: [{ ...budapest, id: 3054643, elevation: 96 }] }),
    );
    expect(await findPlace("Budapest")).toEqual(budapest);
  });

  it("asks for one result and encodes the name", async () => {
    fetchMock.mockResolvedValue(Response.json({ results: [budapest] }));
    await findPlace("Székesfehérvár & co");
    const url = requestedUrl();
    expect(url.origin + url.pathname).toBe(
      "https://geocoding-api.open-meteo.com/v1/search",
    );
    expect(url.searchParams.get("name")).toBe("Székesfehérvár & co");
    expect(url.searchParams.get("count")).toBe("1");
  });

  it("returns undefined when nothing matches", async () => {
    // Open-Meteo leaves out `results` when there is no match.
    fetchMock.mockResolvedValue(Response.json({ generationtime_ms: 0.4 }));
    expect(await findPlace("Nincsilyenváros")).toBeUndefined();
  });

  it("rejects a response of unexpected shape", async () => {
    fetchMock.mockResolvedValue(
      Response.json({ results: [{ name: "Budapest" }] }),
    );
    await expect(findPlace("Budapest")).rejects.toThrow(
      /Unexpected response from .*→ at results\[0\]\.latitude/s,
    );
  });
});

describe("getCurrentWeather", () => {
  const current = {
    time: "2026-12-05T20:15",
    temperature: -0.6,
    windspeed: 6.5,
    winddirection: 7,
    weathercode: 0,
    is_day: 0,
  };

  it("returns the current weather", async () => {
    fetchMock.mockResolvedValue(
      Response.json({ latitude: 47.5, current_weather: current }),
    );
    expect(await getCurrentWeather(47.5, 19.04)).toEqual(current);
  });

  it("asks for the current weather in local time and fixed units", async () => {
    fetchMock.mockResolvedValue(Response.json({ current_weather: current }));
    await getCurrentWeather(47.5, 19.04);
    expect(Object.fromEntries(requestedUrl().searchParams)).toEqual({
      latitude: "47.5",
      longitude: "19.04",
      current_weather: "true",
      timezone: "auto",
      temperature_unit: "celsius",
      wind_speed_unit: "kmh",
    });
  });

  it("rejects a response without current weather", async () => {
    fetchMock.mockResolvedValue(Response.json({ latitude: 47.5 }));
    await expect(getCurrentWeather(47.5, 19.04)).rejects.toThrow(
      /→ at current_weather/,
    );
  });
});
