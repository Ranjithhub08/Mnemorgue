import { test } from "node:test";
import assert from "node:assert/strict";
import { smallTalk } from "../src/agent/smalltalk.js";
import { runAgent } from "../src/agent/agent.js";
import type { AgentEvent } from "../src/agent/events.js";
import { TZ, failingModel, memoryStore } from "./helpers.js";

const NOW = new Date("2026-11-28T18:51:00Z");

test("small talk answers greetings, identity, time, date and day from rules and the clock", () => {
  const cases: [string, RegExp][] = [
    ["Hi!", /Mnemorgue/],
    ["hey Mnemorgue, how are you?", /doing well/],
    ["Thank you so much.", /welcome/],
    ["What's your name?", /Mnemorgue/],
    ["What can you do?", /search the web/],
    ["What are you doing?", /search the web/],
    ["what time is it right now?", /12:21 AM/],
    ["What's the time?", /12:21 AM/],
    ["What is today's date?", /Sunday, 29 November 2026/],
    ["what date is it please", /29 November 2026/],
    ["what day is today", /Sunday/],
    ["ok so what time is it", /12:21 AM/],
    ["Good night", /Goodbye/],
  ];
  for (const [input, want] of cases) {
    const got = smallTalk(input, NOW, TZ);
    assert.ok(got && want.test(got), `${input} -> ${got}`);
  }
});

test("small talk leaves real questions to the model", () => {
  for (const input of [
    "What did I ask you on 3 November?",
    "What is the capital of France?",
    "hello, what is the latest Node.js version?",
    "what time is it in Tokyo",
    "How are you different from ChatGPT?",
    "thanks, now compare HubSpot and Pipedrive pricing",
    "what is the date of the next Python release",
    "",
    "   ",
    "a".repeat(200),
  ]) assert.equal(smallTalk(input, NOW, TZ), undefined, input);
});

test("a small-talk turn never calls the model, is saved to memory and has a trace", async () => {
  const store = memoryStore();
  const events: AgentEvent[] = [];
  await runAgent(
    { messages: [{ role: "user", content: "What time is it?" }], userId: "u1", conversationId: "c1", tz: TZ, now: NOW },
    { store, chain: [{ id: "main", model: failingModel(500) }], tools: {} },
    (e) => events.push(e),
  );
  assert.equal(events.some((e) => e.type === "error"), false);
  const text = events.filter((e): e is Extract<AgentEvent, { type: "delta" }> => e.type === "delta").map((e) => e.text).join("");
  assert.match(text, /12:21 AM/);
  const done = events.find((e) => e.type === "done") as Extract<AgentEvent, { type: "done" }>;
  assert.equal(done.model, "built-in");
  assert.equal(done.searches, 0);
  assert.equal(store.recent("u1", "other", 5).length, 1);
  const id = (events.find((e) => e.type === "trace") as Extract<AgentEvent, { type: "trace" }>).id;
  assert.ok(store.trace("u1", id));
});

test("small talk works even when no model is configured", async () => {
  const events: AgentEvent[] = [];
  await runAgent(
    { messages: [{ role: "user", content: "hello" }], userId: "u1", conversationId: "c1", tz: TZ, now: NOW },
    { store: memoryStore(), chain: [], tools: {} },
    (e) => events.push(e),
  );
  assert.ok(events.some((e) => e.type === "done"));
  assert.equal(events.some((e) => e.type === "error"), false);
});
