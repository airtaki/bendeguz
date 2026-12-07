import { afterEach, describe, expect, it, vi } from "vitest";
import { createTavilyClient } from "./tavily";

const fetchMock = vi.fn<typeof fetch>();
vi.stubGlobal("fetch", fetchMock);
afterEach(() => fetchMock.mockReset());

const tavily = createTavilyClient({ apiKey: "secret" });

const result = {
  title: "Chicago Marathon",
  url: "https://example.test/chicago",
  content: "The race starts in Grant Park.",
};

describe("createTavilyClient", () => {
  it("posts a basic search with the key, and returns the results", async () => {
    fetchMock.mockResolvedValue(
      Response.json({
        query: "chicago marathon",
        results: [{ ...result, score: 0.9, raw_content: null }],
        response_time: 0.8,
      }),
    );

    expect(await tavily.search("chicago marathon")).toEqual([result]);
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe("https://api.tavily.com/search");
    expect(init!.method).toBe("POST");
    expect((init!.headers as Record<string, string>).Authorization).toBe(
      "Bearer secret",
    );
    expect(JSON.parse(init!.body as string)).toEqual({
      query: "chicago marathon",
      search_depth: "basic",
      max_results: 5,
      include_answer: false,
    });
  });

  it("rejects a response of unexpected shape", async () => {
    fetchMock.mockResolvedValue(Response.json({ results: [{ title: "x" }] }));

    await expect(tavily.search("x")).rejects.toThrow(/Unexpected response/);
  });

  it("reports an HTTP error without the key", async () => {
    fetchMock.mockResolvedValue(
      new Response("Unauthorized: missing or invalid API key.", {
        status: 401,
        statusText: "Unauthorized",
      }),
    );

    const error = await tavily.search("x").catch((e: Error) => e);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toMatch(/^HTTP 401 Unauthorized/);
    expect((error as Error).message).not.toContain("secret");
  });
});
