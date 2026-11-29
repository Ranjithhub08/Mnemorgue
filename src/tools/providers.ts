import { postJson } from "./http.js";
import type { SourceKind } from "../memory/store.js";

export type Hit = { title: string; url: string; published?: string; snippet: string; kind?: SourceKind; flagged?: boolean };
export type Query = { query: string; since?: string; topic: "general" | "news" };
export type Provider = { name: "tavily" | "exa" | "fixtures"; search: (q: Query) => Promise<Hit[]> };

export const MAX_HITS = 4;
const SNIPPET = 420;

const tidy = (text: string | undefined) => (text ?? "").replace(/\s+/g, " ").trim().slice(0, SNIPPET);

export function tavily(key: string): Provider {
  return {
    name: "tavily",
    async search(q) {
      const body: Record<string, unknown> = {
        query: q.query,
        topic: q.topic,
        search_depth: "basic",
        max_results: MAX_HITS,
        include_answer: false,
      };
      if (q.since) body.start_date = q.since;
      const json = await postJson<{ results?: { title?: string; url: string; content?: string; published_date?: string }[] }>(
        "https://api.tavily.com/search",
        { authorization: `Bearer ${key}` },
        body,
        "Tavily",
      );
      return (json.results ?? []).map((r) => ({ title: r.title || r.url, url: r.url, published: r.published_date, snippet: tidy(r.content) }));
    },
  };
}

export function exa(key: string): Provider {
  return {
    name: "exa",
    async search(q) {
      const body: Record<string, unknown> = {
        query: q.query,
        numResults: MAX_HITS,
        type: "auto",
        contents: { text: { maxCharacters: SNIPPET } },
      };
      if (q.topic === "news") body.category = "news";
      if (q.since) body.startPublishedDate = `${q.since}T00:00:00.000Z`;
      const json = await postJson<{ results?: { title?: string; url: string; text?: string; publishedDate?: string }[] }>(
        "https://api.exa.ai/search",
        { "x-api-key": key },
        body,
        "Exa",
      );
      return (json.results ?? []).map((r) => ({ title: r.title || r.url, url: r.url, published: r.publishedDate?.slice(0, 10), snippet: tidy(r.text) }));
    },
  };
}
