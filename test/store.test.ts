import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { ftsQuery, tokens } from "../src/lib/text.js";
import { seedDemo } from "../src/demo.js";
import { NOW, TZ, makeTurn, memoryStore } from "./helpers.js";

test("store round-trips turns and searches full text with stemming", () => {
  const store = memoryStore();
  const turn = makeTurn({ id: "a", question: "Which databases are hosted on Neon?", answer: "Neon hosts Postgres.", searches: ["neon pricing"], sources: [{ title: "Neon", url: "https://neon.com" }], ts: Date.parse("2026-11-10T05:00:00Z") });
  assert.equal(store.addTurn(turn), true);
  assert.equal(store.addTurn(turn), false);
  const hits = store.search("u1", ftsQuery(tokens("hosting postgres"))!, "other", 5);
  assert.equal(hits[0]?.id, "a");
  assert.deepEqual(hits[0]?.sources, turn.sources);
  assert.equal(store.search("u2", ftsQuery(tokens("hosting postgres"))!, "other", 5).length, 0);
  assert.equal(store.search("u1", ftsQuery(tokens("hosting postgres"))!, "old", 5).length, 0);
});

test("store scopes by user and lists conversations", () => {
  const store = memoryStore();
  store.addTurn(makeTurn({ id: "1", conversationId: "c1", ts: 1000, question: "first question" }));
  store.addTurn(makeTurn({ id: "2", conversationId: "c1", ts: 2000, question: "second" }));
  store.addTurn(makeTurn({ id: "3", conversationId: "c2", ts: 3000, question: "other convo" }));
  store.addTurn(makeTurn({ id: "4", userId: "u2", conversationId: "c9", ts: 4000 }));
  const list = store.conversations("u1");
  assert.deepEqual(list.map((c) => [c.id, c.title, c.turns]), [["c2", "other convo", 1], ["c1", "first question", 2]]);
  assert.equal(store.count("u1"), 3);
  assert.equal(store.conversation("u1", "c1").length, 2);
  assert.equal(store.conversation("u2", "c1").length, 0);
});

test("claims persist with turns and cascade on delete", () => {
  const store = memoryStore();
  const turn = makeTurn({ id: "t", conversationId: "c", ts: 5000 });
  store.addTurn(turn);
  const saved = store.addClaims(turn, [{ text: "Pro costs $25", sourceUrl: "https://x.com", confidence: "medium" }], randomUUID);
  assert.equal(saved[0]?.status, "unverified");
  assert.equal(store.claimsFor(["t"]).length, 1);
  assert.equal(store.deleteConversation("u1", "c"), 1);
  assert.equal(store.claimsFor(["t"]).length, 0);
  assert.equal(store.search("u1", '"pro"', "x", 5).length, 0);
});

test("deleteAll removes only that user", () => {
  const store = memoryStore();
  store.addTurn(makeTurn({ id: "1", ts: 1 }));
  store.addTurn(makeTurn({ id: "2", userId: "u2", ts: 2 }));
  assert.equal(store.deleteAll("u1"), 1);
  assert.equal(store.count("u1"), 0);
  assert.equal(store.count("u2"), 1);
});

test("demo seed is idempotent and lands on the expected days", () => {
  const store = memoryStore();
  assert.equal(seedDemo(store, "demo", NOW, TZ, randomUUID), 3);
  assert.equal(seedDemo(store, "demo", NOW, TZ, randomUUID), 0);
  const days = store.conversations("demo").map((c) => new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date(c.ts))).sort();
  assert.deepEqual(days, ["2026-11-03", "2026-11-16", "2026-11-17"]);
  assert.ok(store.claimsFor(store.conversations("demo").flatMap((c) => store.conversation("demo", c.id).map((t) => t.id))).length >= 6);
});
