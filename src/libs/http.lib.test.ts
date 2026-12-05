import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchJson } from "./http.lib";

const fetchMock = vi.fn<typeof fetch>();
vi.stubGlobal("fetch", fetchMock);
afterEach(() => fetchMock.mockReset());

const url = "https://api.test/things";

describe("fetchJson", () => {
  it("returns the parsed JSON of a successful answer", async () => {
    fetchMock.mockResolvedValue(Response.json({ id: 1 }));
    expect(await fetchJson(url)).toEqual({ id: 1 });
  });

  it("throws with status and body on a non-2xx answer", async () => {
    fetchMock.mockResolvedValue(
      new Response('{"message":"Unknown scene"}', {
        status: 400,
        statusText: "Bad Request",
      }),
    );
    await expect(fetchJson(url)).rejects.toThrow(
      `HTTP 400 Bad Request from ${url}: {"message":"Unknown scene"}`,
    );
  });

  it("keeps at most 500 characters of the error body", async () => {
    fetchMock.mockResolvedValue(
      new Response("x".repeat(2000), { status: 500 }),
    );
    const error = await fetchJson(url).catch((e: Error) => e);
    expect((error as Error).message).toMatch(/: x{500}$/);
  });

  it("adds a timeout when the caller gives no signal", async () => {
    fetchMock.mockResolvedValue(Response.json({}));
    await fetchJson(url, { method: "PATCH" });
    const init = fetchMock.mock.calls[0][1]!;
    expect(init.method).toBe("PATCH");
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it("keeps the caller's own signal", async () => {
    fetchMock.mockResolvedValue(Response.json({}));
    const { signal } = new AbortController();
    await fetchJson(url, { signal });
    expect(fetchMock.mock.calls[0][1]!.signal).toBe(signal);
  });
});
