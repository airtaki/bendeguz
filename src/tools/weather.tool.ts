import { z } from "zod";
import { getCurrentWeather } from "../integrations/open-meteo";
import { defineTool } from "./define";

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
    const w = await getCurrentWeather(latitude, longitude);
    // The names carry the units: without them a model guessed m/s for km/h.
    return JSON.stringify({
      time: w.time,
      temperature_celsius: w.temperature,
      wind_speed_kmh: w.windspeed,
      wind_direction_degrees: w.winddirection,
      weathercode: w.weathercode,
      is_day: w.is_day,
    });
  },
});
