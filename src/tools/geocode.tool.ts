import { z } from "zod";
import { defineTool } from "./define";
import { fetchJson } from "../libs/http.lib";

export const geocodeCity = defineTool({
  name: "geocode_city",
  description:
    "Retrieves the geographical coordinates (latitude and longitude) of a specified city. " +
    "Use it to get accurate location data for cities.",
  schema: z.object({ city: z.string() }),
  run: async ({ city }) => {
    const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}&count=1`;
    const data = await fetchJson(url);
    const r = data.results?.[0];
    if (!r) return `City not found: ${city}`;
    return JSON.stringify({
      name: r.name,
      country: r.country,
      latitude: r.latitude,
      longitude: r.longitude,
    });
  },
});
