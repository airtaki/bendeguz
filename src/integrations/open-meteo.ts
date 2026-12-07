import { z } from "zod";
import { fetchJson } from "../libs/http.lib";

// Open-Meteo (https://open-meteo.com): free weather and geocoding APIs, no key.
// The schemas cover only the fields used here; anything else is dropped.

const placeSchema = z.object({
  name: z.string(),
  country: z.string().optional(),
  latitude: z.number(),
  longitude: z.number(),
});

/** Without a match the API leaves out `results` altogether. */
const searchSchema = z.object({ results: z.array(placeSchema).optional() });

const weatherSchema = z.object({
  current_weather: z.object({
    time: z.string(),
    temperature: z.number(),
    windspeed: z.number(),
    winddirection: z.number(),
    /** WMO weather interpretation code, e.g. 0 = clear sky. */
    weathercode: z.number(),
    is_day: z.number(),
  }),
});

export type Place = z.infer<typeof placeSchema>;
export type CurrentWeather = z.infer<typeof weatherSchema>["current_weather"];

/** The best match for a place name, or undefined if there is none. */
export async function findPlace(name: string): Promise<Place | undefined> {
  const url = new URL("https://geocoding-api.open-meteo.com/v1/search");
  url.search = new URLSearchParams({ name, count: "1" }).toString();
  const { results } = await fetchJson(url, searchSchema);
  return results?.[0];
}

/**
 * The current weather at a location, in the location's local time: the
 * temperature in °C, the wind speed in km/h and its direction in degrees.
 * The units are asked for explicitly, not left to the API's defaults.
 */
export async function getCurrentWeather(
  latitude: number,
  longitude: number,
): Promise<CurrentWeather> {
  const url = new URL("https://api.open-meteo.com/v1/forecast");
  url.search = new URLSearchParams({
    latitude: String(latitude),
    longitude: String(longitude),
    current_weather: "true",
    timezone: "auto",
    temperature_unit: "celsius",
    wind_speed_unit: "kmh",
  }).toString();
  const { current_weather } = await fetchJson(url, weatherSchema);
  return current_weather;
}
