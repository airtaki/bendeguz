import { z } from "zod";

const timeoutMs = 10_000;

/**
 * fetch that fails loudly, and trusts no response: a non-2xx answer, a
 * timeout, a body that is not JSON or that does not match `schema` throws an
 * Error. The tool executor then reports it to the model as an error, instead
 * of passing an unexpected body along as if it were a result.
 */
export async function fetchJson<S extends z.ZodType>(
  url: string | URL,
  schema: S,
  init: RequestInit = {},
): Promise<z.infer<S>> {
  const res = await fetchOk(url, init);
  let json: unknown;
  try {
    json = await res.json();
  } catch {
    throw new Error(`Unexpected response from ${url}: not JSON`);
  }
  const parsed = schema.safeParse(json);
  if (!parsed.success) {
    throw new Error(
      `Unexpected response from ${url}:\n${z.prettifyError(parsed.error)}`,
    );
  }
  return parsed.data;
}

/** fetch for a binary body (e.g. audio): fails like fetchJson. */
export async function fetchBytes(
  url: string | URL,
  init: RequestInit = {},
): Promise<Uint8Array> {
  const res = await fetchOk(url, init);
  return new Uint8Array(await res.arrayBuffer());
}

/**
 * fetch with a timeout (unless the caller brings a signal of its own) that
 * throws on a non-2xx answer, with the start of its body.
 */
async function fetchOk(url: string | URL, init: RequestInit) {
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
  return res;
}
