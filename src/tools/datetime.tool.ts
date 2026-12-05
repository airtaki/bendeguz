import { z } from "zod";
import { defineTool } from "./define";

const pad = (n: number) => String(n).padStart(2, "0");

/** Local time as ISO 8601 with the UTC offset, e.g. 2026-12-05T17:30:00+01:00. */
function localIso(d: Date): string {
  const offset = -d.getTimezoneOffset();
  const sign = offset >= 0 ? "+" : "-";
  const abs = Math.abs(offset);
  return (
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` +
    `T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}` +
    `${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`
  );
}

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
