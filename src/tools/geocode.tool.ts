import { z } from "zod";
import { findPlace } from "../integrations/open-meteo";
import { defineTool } from "./define";

export const geocodeCity = defineTool({
  name: "geocode_city",
  description:
    "Retrieves the geographical coordinates (latitude and longitude) of a specified city. " +
    "Use it to get accurate location data for cities.",
  schema: z.object({ city: z.string() }),
  run: async ({ city }) => {
    const place = await findPlace(city);
    return place ? JSON.stringify(place) : `City not found: ${city}`;
  },
});
