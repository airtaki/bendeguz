import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { fetchBytes, fetchJson } from "./http.lib";

const fetchMock = vi.fn<typeof fetch>();
vi.stubGlobal("fetch", fetchMock);
afterEach(() => fetchMock.mockReset());

const url = "https://api.test/things";
const thing = z.object({ id: z.number() });
const anything = z.unknown();

describe("fetchJson", () => {
  it("returns the parsed and validated JSON of a successful answer", async () => {
    fetchMock.mockResolvedValue(Response.json({ id: 1, extra: "dropped" }));
    expect(await fetchJson(url, thing)).toEqual({ id: 1 });
  });

  it("throws when the answer does not match the schema", async () => {
    fetchMock.mockResolvedValue(Response.json({ id: "one" }));
    await expect(fetchJson(url, thing)).rejects.toThrow(
      new RegExp(`^Unexpected response from ${url}:\\n.*\\n  → at id$`),
    );
  });

  it("throws when the answer is not JSON", async () => {
    fetchMock.mockResolvedValue(new Response("<html>oops</html>"));
    await expect(fetchJson(url, thing)).rejects.toThrow(
      `Unexpected response from ${url}: not JSON`,
    );
  });

  it("throws with status and body on a non-2xx answer", async () => {
    fetchMock.mockResolvedValue(
      new Response('{"message":"Unknown scene"}', {
        status: 400,
        statusText: "Bad Request",
      }),
    );
    await expect(fetchJson(url, anything)).rejects.toThrow(
      `HTTP 400 Bad Request from ${url}: {"message":"Unknown scene"}`,
    );
  });

  it("keeps at most 500 characters of the error body", async () => {
    fetchMock.mockResolvedValue(
      new Response("x".repeat(2000), { status: 500 }),
    );
    const error = await fetchJson(url, anything).catch((e: Error) => e);
    expect((error as Error).message).toMatch(/: x{500}$/);
  });

  it("adds a timeout when the caller gives no signal", async () => {
    fetchMock.mockResolvedValue(Response.json({}));
    await fetchJson(url, anything, { method: "PATCH" });
    const init = fetchMock.mock.calls[0][1]!;
    expect(init.method).toBe("PATCH");
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it("keeps the caller's own signal", async () => {
    fetchMock.mockResolvedValue(Response.json({}));
    const { signal } = new AbortController();
    await fetchJson(url, anything, { signal });
    expect(fetchMock.mock.calls[0][1]!.signal).toBe(signal);
  });
});

describe("fetchBytes", () => {
  it("returns the body of a successful answer as bytes", async () => {
    fetchMock.mockResolvedValue(new Response(new Uint8Array([1, 2, 3])));
    expect([...(await fetchBytes(url))]).toEqual([1, 2, 3]);
    expect(fetchMock.mock.calls[0][1]!.signal).toBeInstanceOf(AbortSignal);
  });

  it("throws with status and body on a non-2xx answer", async () => {
    fetchMock.mockResolvedValue(
      new Response("No text provided", {
        status: 500,
        statusText: "Internal Server Error",
      }),
    );
    await expect(fetchBytes(url)).rejects.toThrow(
      `HTTP 500 Internal Server Error from ${url}: No text provided`,
    );
  });
});
