import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { clearSearchCache, normalizeSince, runQueries } from "../src/tools/search.js";
import { exa, tavily } from "../src/tools/providers.js";
import { fakeSearchFetch } from "./helpers.js";

beforeEach(() => clearSearchCache());
let restore = () => {};
afterEach(() => restore());

test("normalizeSince accepts past dates and drops future or invalid ones", () => {
  assert.equal(normalizeSince("2026-11-16", Date.parse("2026-11-21")), "2026-11-16");
  assert.equal(normalizeSince("2027-01-01", Date.parse("2026-11-21")), undefined);
  assert.equal(normalizeSince("last monday", Date.parse("2026-11-21")), undefined);
});

test("tavily receives start_date and topic and results are mapped", async () => {
  const fake = fakeSearchFetch([{ title: "HubSpot", url: "https://hubspot.com/pricing", content: "Pro  $90\nper seat", published_date: "2026-11-18" }]);
  restore = fake.restore;
  const out = await runQueries([tavily("k")], [{ query: "hubspot pricing", since: "2026-11-16", topic: "news" }]);
  assert.equal(fake.requests[0]?.body.start_date, "2026-11-16");
  assert.equal(fake.requests[0]?.body.topic, "news");
  assert.equal(out.results[0]?.hits[0]?.snippet, "Pro $90 per seat");
  assert.equal(out.results[0]?.provider, "tavily");
});

test("dedupes URLs across queries and caches repeats", async () => {
  const fake = fakeSearchFetch([{ title: "A", url: "https://a.com", content: "x" }]);
  restore = fake.restore;
  const out = await runQueries([tavily("k")], [
    { query: "alpha", topic: "general" },
    { query: "beta", topic: "general" },
  ]);
  assert.equal(out.results[0]?.hits.length, 1);
  assert.equal(out.results[1]?.hits.length, 0);
  await runQueries([tavily("k")], [{ query: "alpha", topic: "general" }]);
  assert.equal(fake.requests.length, 2);
});

test("retries without the date filter when a dated search is empty", async () => {
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async (_u: unknown, init?: RequestInit) => {
    calls++;
    const body = JSON.parse(String(init?.body));
    const results = body.start_date ? [] : [{ title: "T", url: "https://t.com", content: "c" }];
    return new Response(JSON.stringify({ results }));
  }) as typeof fetch;
  restore = () => void (globalThis.fetch = original);
  const out = await runQueries([tavily("k")], [{ query: "q", since: "2026-11-16", topic: "general" }]);
  assert.equal(calls, 2);
  assert.equal(out.results[0]?.relaxedDateFilter, true);
  assert.equal(out.results[0]?.hits.length, 1);
});

test("falls back to Exa when Tavily fails, and reports errors when both fail", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = (async (url: string | URL | Request) => {
    if (String(url).includes("tavily")) return new Response("{}", { status: 401 });
    return new Response(JSON.stringify({ results: [{ title: "E", url: "https://e.com", text: "t", publishedDate: "2026-11-18T00:00:00.000Z" }] }));
  }) as typeof fetch;
  restore = () => void (globalThis.fetch = original);
  const ok = await runQueries([tavily("k"), exa("k")], [{ query: "q", topic: "news" }]);
  assert.equal(ok.results[0]?.provider, "exa");
  assert.equal(ok.results[0]?.hits[0]?.published, "2026-11-18");

  clearSearchCache();
  globalThis.fetch = (async () => new Response("{}", { status: 401 })) as typeof fetch;
  const bad = await runQueries([tavily("k")], [{ query: "q2", topic: "general" }]);
  assert.match(bad.results[0]?.error ?? "", /rejected the API key/);
  const none = await runQueries([], [{ query: "q3", topic: "general" }]);
  assert.match(none.results[0]?.error ?? "", /No search provider/);
});
