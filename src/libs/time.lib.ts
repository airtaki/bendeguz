const pad = (n: number) => String(n).padStart(2, "0");

/** Local time as ISO 8601 with the UTC offset, e.g. 2026-12-05T17:30:00+01:00. */
export function localIso(d: Date): string {
  const offset = -d.getTimezoneOffset();
  const sign = offset >= 0 ? "+" : "-";
  const abs = Math.abs(offset);
  return (
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` +
    `T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}` +
    `${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`
  );
}

/** The local calendar date, e.g. 2026-12-05. */
export const localDate = (d: Date): string => localIso(d).slice(0, 10);
