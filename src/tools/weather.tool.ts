import { z } from "zod";
import { defineTool } from "./define";
import { fetchJson } from "../libs/http.lib";

export const getWeather = defineTool({
  name: "get_weather",
  description:
    "Retrieves the current weather for a specified city. " +
    "Use it to get accurate weather data for cities. " +
    "The latitude and longitude can be obtained using the geocode_city tool.",
  schema: z.object({
    latitude: z.coerce.number(),
    longitude: z.coerce.number(),
  }),
  run: async ({ latitude, longitude }) => {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${latitude}&longitude=${longitude}&current_weather=true&timezone=auto`;
    const data = await fetchJson(url);
    const weather = data.current_weather;
    if (!weather)
      return `Weather not found for coordinates: ${latitude}, ${longitude}`;
    return JSON.stringify(weather);
  },
});
