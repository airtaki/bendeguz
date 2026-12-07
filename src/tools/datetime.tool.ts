import { z } from "zod";
import { localIso } from "../libs/time.lib";
import { defineTool } from "./define";

export const getDateTime = defineTool({
  name: "get_current_datetime",
  description:
    "Retrieves the current local date and time in ISO 8601 format. " +
    "Use it, if you need the current date and time, for example relative to some event.",
  schema: z.object({}),
  run: () => {
    const d = new Date();
    return JSON.stringify({
      datetime: localIso(d),
      weekday: d.toLocaleString("en-US", { weekday: "long" }),
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    });
  },
});
