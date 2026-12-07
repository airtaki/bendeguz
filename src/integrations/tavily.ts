import { z } from "zod";
import { fetchJson } from "../libs/http.lib";

const endpoint = "https://api.tavily.com/search";

/** Response of POST /search: only the fields used here. */
const searchResponseSchema = z.object({
  results: z.array(
    z.object({
      title: z.string(),
      url: z.string(),
      content: z.string(),
    }),
  ),
});

export type SearchResult = z.infer<
  typeof searchResponseSchema
>["results"][number];

export type TavilyConfig = { apiKey: string };

export type TavilyClient = {
  /** The best few pages for a query, each with a relevant excerpt. */
  search(query: string): Promise<SearchResult[]>;
};

/**
 * Client for the Tavily web search API. A basic search with five results
 * costs one credit. Tavily's own generated answer is not asked for: the model
 * answers from the sources itself.
 */
export function createTavilyClient({ apiKey }: TavilyConfig): TavilyClient {
  return {
    async search(query) {
      const { results } = await fetchJson(endpoint, searchResponseSchema, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          query,
          search_depth: "basic",
          max_results: 5,
          include_answer: false,
        }),
      });
      return results;
    },
  };
}
