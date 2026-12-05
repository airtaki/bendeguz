import type { WizslaClient } from "../integrations/wizsla/client";
import { calculate } from "./calculator.tool";
import type { AnyTool } from "./define";
import { getDateTime } from "./datetime.tool";
import { geocodeCity } from "./geocode.tool";
import { createLightControlTool } from "./lights.tool";
import { getWeather } from "./weather.tool";

/**
 * Every tool the agent can use, wired to the services they need. A tool whose
 * service is not configured is left out, so the model does not offer it.
 */
export function createTools({ wizsla }: { wizsla?: WizslaClient }): AnyTool[] {
  return [
    calculate,
    geocodeCity,
    getWeather,
    getDateTime,
    ...(wizsla ? [createLightControlTool(wizsla)] : []),
  ];
}
