import { test } from "node:test";
import assert from "node:assert/strict";
import { memoReply, memoRules } from "../src/agent/memo.js";
import { loadConfig } from "../src/config.js";
import { createApp } from "../src/http/app.js";
import type { Runtime } from "../src/runtime.js";
import { createWebSearch } from "../src/tools/search.js";
import { jsonModel, memoryStore } from "./helpers.js";
import { MockLanguageModelV4 } from "ai/test";

const NOW = new Date("2026-11-29T13:00:00Z");
const TZ = "Asia/Calcutta";

test("memo answers greetings, identity, mood, abilities and jokes from rules", () => {
  assert.match(memoRules("Hey Memo!", NOW, TZ) ?? "", /I'm Memo/);
  assert.match(memoRules("Who are you?", NOW, TZ) ?? "", /chatbot assistant/);
  assert.match(memoRules("how are you, memo?", NOW, TZ) ?? "", /doing great/);
  assert.match(memoRules("What can you do", NOW, TZ) ?? "", /main chat/);
  assert.ok((memoRules("tell me a joke", NOW, TZ) ?? "").length > 20);
  assert.match(memoRules("who made you", NOW, TZ) ?? "", /TellR/);
});

test("memo tells the time and date in the user's zone", () => {
  assert.match(memoRules("what time is it", NOW, TZ) ?? "", /6:30\s?pm/i);
  assert.match(memoRules("what is the date", NOW, TZ) ?? "", /Sunday, 29 November 2026/);
});

test("memo sends search and memory requests to the main chat but still explains the app", () => {
  for (const q of ["search the latest node version", "what did I ask you yesterday", "latest news today", "summarize my pdf"]) {
    assert.match(memoRules(q, NOW, TZ) ?? "", /main chat/, q);
  }
  assert.equal(memoRules("how does the memory feature work", NOW, TZ), undefined);
});

test("unknown chat goes to the model with the persona and recent turns", async () => {
  let seen = "";
  const model = new MockLanguageModelV4({
    doGenerate: async (options: unknown) => {
      seen = JSON.stringify((options as { prompt: unknown }).prompt);
      return {
        content: [{ type: "text" as const, text: "**Pizza** sounds *lovely*!" }],
        finishReason: { unified: "stop" as const, raw: undefined },
        usage: { inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined }, outputTokens: { total: 1, text: 1, reasoning: undefined } },
        warnings: [],
      };
    },
  });
  const reply = await memoReply({ messages: [{ role: "user", content: "I love pizza" }], models: { chain: [{ id: "m", model }] }, now: NOW, tz: TZ });
  assert.equal(reply.source, "model");
  assert.equal(reply.text, "Pizza sounds lovely!");
  assert.match(seen, /You are Memo/);
  assert.match(seen, /I love pizza/);
});

test("without a model memo still answers rules and explains the missing key otherwise", async () => {
  const none = { chain: [] };
  assert.equal((await memoReply({ messages: [{ role: "user", content: "hello" }], models: none, now: NOW, tz: TZ })).source, "rules");
  const reply = await memoReply({ messages: [{ role: "user", content: "I love pizza" }], models: none, now: NOW, tz: TZ });
  assert.equal(reply.source, "fallback");
  assert.match(reply.text, /Groq key/);
});

test("the memo route validates input and returns a reply", async () => {
  const rt: Runtime = { cfg: loadConfig({ GROQ_API_KEY: "g", TAVILY_API_KEY: "t" }), store: memoryStore(), models: { chain: [{ id: "m", model: jsonModel({}) }] }, tools: { web_search: createWebSearch([]) }, transcribe: async () => "" };
  const app = createApp(rt);
  const post = (body: unknown) => app.request("/api/memo", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  assert.equal((await post({ messages: [] })).status, 400);
  assert.equal((await post({ messages: [{ role: "assistant", content: "hi" }] })).status, 400);
  assert.equal((await post({ messages: [{ role: "user", content: "x".repeat(501) }] })).status, 400);
  const ok = await post({ messages: [{ role: "user", content: "hi memo" }], tz: TZ });
  assert.equal(ok.status, 200);
  assert.match(((await ok.json()) as { text: string }).text, /I'm Memo/);
});
