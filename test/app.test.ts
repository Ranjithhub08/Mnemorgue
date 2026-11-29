import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { loadConfig } from "../src/config.js";
import { createApp } from "../src/http/app.js";
import type { Runtime } from "../src/runtime.js";
import { clearSearchCache, createWebSearch } from "../src/tools/search.js";
import { tavily } from "../src/tools/providers.js";
import { fakeSearchFetch, jsonModel, memoryStore, scriptedModel, textReply, toolCall } from "./helpers.js";

afterEach(() => clearSearchCache());

function runtime(steps: unknown[][], env: Record<string, string> = { GROQ_API_KEY: "g", TAVILY_API_KEY: "t", ALLOW_TIME_TRAVEL: "1" }): Runtime {
  const { model } = scriptedModel(steps);
  return { cfg: loadConfig(env), store: memoryStore(), models: { chain: [{ id: "mock", model }], extractor: { id: "x", model: jsonModel({ claims: [] }) } }, tools: { web_search: createWebSearch([tavily("t")]) }, transcribe: async () => "what changed in node" };
}

const post = (app: ReturnType<typeof createApp>, body: unknown, headers: Record<string, string> = {}) =>
  app.request("/api/chat", { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });

async function events(res: Response) {
  const text = await res.text();
  return text
    .split("\n\n")
    .map((b) => b.replace(/^data: /, "").trim())
    .filter(Boolean)
    .map((b) => JSON.parse(b) as { type: string; [k: string]: unknown });
}

const base = { userId: "user_1", conversationId: "conv_1", tz: "Asia/Calcutta", messages: [{ role: "user", content: "Explain what a database index is" }] };

test("health reports missing keys", async () => {
  const app = createApp(runtime([], { GROQ_API_KEY: "g" }));
  const body = (await (await app.request("/api/health")).json()) as { ok: boolean; missing: string[] };
  assert.equal(body.ok, false);
  assert.deepEqual(body.missing, ["TAVILY_API_KEY"]);
});

test("chat streams events end to end and the conversation becomes readable", async () => {
  const fake = fakeSearchFetch([{ title: "Doc", url: "https://doc.dev/x", content: "c" }]);
  try {
    const rt = runtime([toolCall({ queries: [{ query: "node release", topic: "news" }] }), textReply("Node 24 is current: [docs](https://doc.dev/x).")]);
    const app = createApp(rt);
    const res = await post(app, base, { "x-now": "2026-11-21T07:50:00Z" });
    assert.equal(res.status, 200);
    assert.match(res.headers.get("content-type") ?? "", /text\/event-stream/);
    const evs = await events(res);
    assert.deepEqual(evs.map((e) => e.type).filter((t) => t !== "delta"), ["model", "search", "results", "sources", "done", "trace"]);

    const list = (await (await app.request("/api/conversations?userId=user_1")).json()) as { conversations: { id: string; title: string }[]; total: number };
    assert.equal(list.total, 1);
    assert.equal(list.conversations[0]?.title, "Explain what a database index is");
    const convo = (await (await app.request("/api/conversations/conv_1?userId=user_1")).json()) as { messages: { role: string; sources?: unknown[] }[] };
    assert.deepEqual(convo.messages.map((m) => m.role), ["user", "assistant"]);
    assert.equal(convo.messages[1]?.sources?.length, 1);

    const other = (await (await app.request("/api/conversations?userId=user_2")).json()) as { total: number };
    assert.equal(other.total, 0);
  } finally {
    fake.restore();
  }
});

test("chat validates input and reports missing keys over SSE", async () => {
  const app = createApp(runtime([textReply("x")]));
  assert.equal((await post(app, { ...base, messages: [{ role: "assistant", content: "hi" }] })).status, 400);
  assert.equal((await post(app, { ...base, userId: "bad id!" })).status, 400);
  assert.equal((await post(app, { ...base, conversationId: "" })).status, 400);
  assert.equal((await app.request("/api/chat", { method: "POST", body: "not json" })).status, 400);

  const noKeys = createApp(runtime([textReply("x")], {}));
  const evs = await events(await post(noKeys, base));
  assert.equal(evs[0]?.type, "error");
  assert.match(String(evs[0]?.message), /GROQ_API_KEY and TAVILY_API_KEY/);
});

test("time travel header is ignored unless enabled", async () => {
  const rt = runtime([textReply("ok")], { GROQ_API_KEY: "g", TAVILY_API_KEY: "t" });
  const app = createApp(rt);
  await events(await post(app, base, { "x-now": "2020-01-01T00:00:00Z" }));
  const turn = rt.store.conversation("user_1", "conv_1")[0];
  assert.ok(turn && turn.ts > Date.parse("2026-01-01"));
});

test("demo seeding, deleting a conversation and wiping memory", async () => {
  const app = createApp(runtime([textReply("x")]));
  const seed = await app.request("/api/demo", { method: "POST", body: JSON.stringify({ userId: "user_1", tz: "Asia/Calcutta" }) });
  assert.deepEqual(await seed.json(), { added: 3 });
  const list = (await (await app.request("/api/conversations?userId=user_1")).json()) as { conversations: { id: string }[] };
  assert.equal(list.conversations.length, 3);
  const del = await app.request(`/api/conversations/${list.conversations[0]?.id}?userId=user_1`, { method: "DELETE" });
  assert.deepEqual(await del.json(), { deleted: 1 });
  const wipe = await app.request("/api/memory?userId=user_1", { method: "DELETE" });
  assert.deepEqual(await wipe.json(), { deleted: 2 });
  assert.equal((await app.request("/api/memory", { method: "DELETE" })).status, 400);
});

test("serves the app shell and vendor scripts, and rejects unknown vendor files", async () => {
  const app = createApp(runtime([]));
  const page = await app.request("/");
  assert.equal(page.status, 200);
  assert.match(await page.text(), /Mnemorgue/);
  assert.equal((await app.request("/vendor/marked.js")).status, 200);
  assert.equal((await app.request("/vendor/purify.js")).status, 200);
  assert.equal((await app.request("/vendor/../package.json")).status, 404);
  assert.equal((await app.request("/vendor/nope.js")).status, 404);
});

test("claims, traces, export and import routes are scoped to the user", async () => {
  const fake = fakeSearchFetch([{ title: "Doc", url: "https://doc.dev/x", content: "c" }]);
  try {
    const rt = runtime(
      [toolCall({ queries: [{ query: "node release", topic: "news" }] }), textReply("Node 24 is current: [docs](https://doc.dev/x).")],
      undefined,
    );
    const app = createApp(rt);
    const evs = await events(await post(app, base, { "x-now": "2026-11-21T07:50:00Z" }));
    const traceId = String(evs.find((e) => e.type === "trace")?.id);
    const trace = (await (await app.request(`/api/traces/${traceId}?userId=user_1`)).json()) as { totalMs: number; citations: { supported: number } };
    assert.equal(typeof trace.totalMs, "number");
    assert.equal((await app.request(`/api/traces/${traceId}?userId=user_2`)).status, 404);
    assert.equal((await app.request("/api/claims")).status, 400);

    const dump = await (await app.request("/api/export?userId=user_1")).json();
    const again = await app.request("/api/import?userId=user_1", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(dump) });
    assert.equal(((await again.json()) as { turns: number }).turns, 0);
    const other = await app.request("/api/import?userId=user_2", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(dump) });
    assert.equal(((await other.json()) as { turns: number }).turns, 0);
    assert.equal(rt.store.count("user_2"), 0);
    const bad = await app.request("/api/import?userId=user_2", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ nope: true }) });
    assert.equal(bad.status, 400);
  } finally {
    fake.restore();
  }
});

test("transcribe route validates input and returns text", async () => {
  const app = createApp(runtime([]));
  const audio = new Uint8Array(2000);
  const ok = await app.request("/api/transcribe", { method: "POST", headers: { "content-type": "audio/webm;codecs=opus" }, body: audio });
  assert.deepEqual(await ok.json(), { text: "what changed in node" });
  const wrong = await app.request("/api/transcribe", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
  assert.equal(wrong.status, 415);
  const tiny = await app.request("/api/transcribe", { method: "POST", headers: { "content-type": "audio/webm" }, body: new Uint8Array(10) });
  assert.deepEqual(await tiny.json(), { text: "" });
});

test("static files are revalidated so a stale script never runs against a new page", async () => {
  const app = createApp(runtime([textReply("x")]));
  const res = await app.request("/js/main.js");
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("cache-control"), "no-cache");
});
