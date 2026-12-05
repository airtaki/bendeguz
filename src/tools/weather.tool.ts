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
  run: async ({ latitude, longitude }) =>
    JSON.stringify(await getCurrentWeather(latitude, longitude)),
});
