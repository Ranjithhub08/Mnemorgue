import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { runAgent, friendlyError, type AgentDeps } from "../src/agent/agent.js";
import type { AgentEvent } from "../src/agent/events.js";
import { extractClaims } from "../src/memory/claims.js";
import { clearSearchCache, createWebSearch } from "../src/tools/search.js";
import { tavily } from "../src/tools/providers.js";
import { NOW, TZ, failingModel, fakeSearchFetch, jsonModel, makeTurn, memoryStore, scriptedModel, textReply, toolCall } from "./helpers.js";

const tools = { web_search: createWebSearch([tavily("test")]) };
let restore = () => {};
afterEach(() => {
  restore();
  clearSearchCache();
});

const HUB = { title: "HubSpot pricing", url: "https://hubspot.com/pricing", content: "Professional $90 per seat", published_date: "2026-11-18" };

async function run(deps: Omit<AgentDeps, "tools">, content: string, conversationId = "new", signal?: AbortSignal) {
  const events: AgentEvent[] = [];
  await runAgent({ messages: [{ role: "user", content }], userId: "u1", conversationId, tz: TZ, now: NOW, signal }, { ...deps, tools }, (e) => events.push(e));
  return events;
}

test("claim extraction keeps only claims tied to retrieved URLs and marks the rest low confidence", async () => {
  const model = jsonModel({
    claims: [
      { text: "HubSpot Professional costs $90 per seat per month", sourceUrl: "https://hubspot.com/pricing/", confidence: "high" },
      { text: "Pipedrive is cheaper than HubSpot overall", sourceUrl: "https://invented.example.com", confidence: "high" },
      { text: "short", sourceUrl: null, confidence: "low" },
    ],
  });
  const claims = await extractClaims({ id: "x", model }, { question: "q", answer: "a", sources: [{ title: "HubSpot", url: "https://hubspot.com/pricing" }] });
  assert.equal(claims.length, 2);
  assert.deepEqual([claims[0]?.sourceUrl, claims[0]?.confidence], ["https://hubspot.com/pricing", "high"]);
  assert.deepEqual([claims[1]?.sourceUrl, claims[1]?.confidence], [null, "low"]);
  assert.deepEqual(await extractClaims({ id: "x", model: jsonModel({ nope: 1 }) }, { question: "q", answer: "a", sources: [] }), []);
});

test("agent searches, answers, persists the turn, logs claims, and sends memory to the model", async () => {
  const fake = fakeSearchFetch([HUB]);
  restore = fake.restore;
  const store = memoryStore();
  store.addTurn(makeTurn({ id: "crm", ts: "2026-11-16T05:30:00Z", question: "Shortlist 5 CRM tools", answer: "HubSpot, Pipedrive, Salesforce, Zoho, Close." }));
  const { model, calls } = scriptedModel([
    toolCall({ queries: [{ query: "HubSpot pricing change", since: "2026-11-16", topic: "news" }] }),
    textReply("HubSpot is unchanged: [pricing](https://hubspot.com/pricing)."),
  ]);
  const extractor = { id: "x", model: jsonModel({ claims: [{ text: "HubSpot Professional costs $90 per seat per month", sourceUrl: "https://hubspot.com/pricing", confidence: "high" }] }) };

  const events = await run({ store, chain: [{ id: "main", model }], extractor }, "On Monday we shortlisted 5 CRM tools. Any changes since?");
  assert.deepEqual(events.map((e) => e.type).filter((t) => t !== "delta"), ["memory", "model", "search", "results", "sources", "done", "claims", "trace"]);
  const memory = events[0] as Extract<AgentEvent, { type: "memory" }>;
  assert.equal(memory.recalled[0]?.id, "crm");
  assert.equal(fake.requests[0]?.body.start_date, "2026-11-16");

  const prompt = JSON.stringify((calls[0] as { prompt: unknown }).prompt);
  assert.match(prompt, /HubSpot, Pipedrive/);
  assert.match(prompt, /Saturday 21 November 2026|Saturday, 21 November 2026/);

  const saved = store.conversation("u1", "new");
  assert.equal(saved.length, 1);
  assert.equal(saved[0]?.sources[0]?.url, "https://hubspot.com/pricing");
  assert.deepEqual(saved[0]?.searches, ["HubSpot pricing change"]);
  assert.equal(store.claimsFor([saved[0]!.id]).length, 1);
});

test("a missing-memory question reaches the model with a recall note and no invented records", async () => {
  const store = memoryStore();
  store.addTurn(makeTurn({ id: "x", ts: "2026-11-17T05:00:00Z", question: "Postgres hosting?", answer: "Neon." }));
  const { model, calls } = scriptedModel([textReply("I have no record of that.")]);
  await run({ store, chain: [{ id: "main", model }] }, "What did I ask you on 5 November?");
  const prompt = JSON.stringify((calls[0] as { prompt: unknown }).prompt);
  assert.match(prompt, /no exchange is recorded on that date/);
  assert.equal(store.count("u1"), 2);
});

test("falls back to the next model when the first fails before streaming", async () => {
  const { model } = scriptedModel([textReply("Fallback answer.")]);
  const events = await run({ store: memoryStore(), chain: [{ id: "primary", model: failingModel(429) }, { id: "backup", model }] }, "Explain what a database index is");
  const models = events.filter((e) => e.type === "model");
  assert.deepEqual(models.map((e) => (e as { id: string }).id), ["primary", "backup"]);
  assert.equal(events.find((e) => e.type === "done") !== undefined, true);
  assert.equal(events.some((e) => e.type === "error"), false);
});

test("reports a friendly error when every model fails, and saves nothing", async () => {
  const store = memoryStore();
  const events = await run({ store, chain: [{ id: "a", model: failingModel(429) }] }, "Explain what a database index is");
  const err = events.find((e) => e.type === "error") as { message: string };
  assert.match(err.message, /rate limit/);
  assert.equal(store.count("u1"), 0);
  assert.match(friendlyError({ statusCode: 401 }), /GROQ_API_KEY/);
});

test("rejects bad input and missing models", async () => {
  const store = memoryStore();
  const none = await run({ store, chain: [] }, "Explain what a database index is");
  assert.match((none[0] as { message: string }).message, /GROQ_API_KEY/);
  const events: AgentEvent[] = [];
  await runAgent({ messages: [{ role: "assistant", content: "x" }], userId: "u", conversationId: "c", tz: TZ, now: NOW }, { store, chain: [], tools }, (e) => events.push(e));
  assert.equal(events[0]?.type, "error");
});
