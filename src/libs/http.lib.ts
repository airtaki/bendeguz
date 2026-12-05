const timeoutMs = 10_000;

/**
 * fetch + JSON parse that fails loudly: a non-2xx answer or a timeout throws
 * an Error, so the tool executor reports it to the model as an error instead
 * of passing an error body along as if it were a result.
 */
export async function fetchJson<T = any>(
  url: string | URL,
  init: RequestInit = {},
): Promise<T> {
  const res = await fetch(url, {
    ...init,
    signal: init.signal ?? AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    const body = (await res.text().catch(() => "")).slice(0, 500);
    throw new Error(
      `HTTP ${res.status} ${res.statusText} from ${url}${body ? `: ${body}` : ""}`,
    );
  }
  return (await res.json()) as T;
}
