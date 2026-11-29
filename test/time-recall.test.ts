import { test } from "node:test";
import assert from "node:assert/strict";
import { dayBounds, dayKey, lastWeekday } from "../src/lib/time.js";
import { buildRecall, referencedDays } from "../src/memory/recall.js";
import { NOW, TZ, makeTurn, memoryStore } from "./helpers.js";

test("dayBounds covers exactly one local day", () => {
  const { start, end } = dayBounds("2026-11-16", TZ);
  assert.equal(start, Date.parse("2026-11-15T18:30:00Z"));
  assert.equal(end - start, 86_400_000);
  assert.equal(dayKey(new Date(start), TZ), "2026-11-16");
  assert.equal(dayKey(new Date(end - 1), TZ), "2026-11-16");
});

test("lastWeekday finds the most recent past weekday", () => {
  assert.equal(lastWeekday(NOW, TZ, 1), "2026-11-16");
  assert.equal(lastWeekday(NOW, TZ, 2), "2026-11-17");
});

test("referencedDays resolves absolute and weekday phrases", () => {
  assert.ok(referencedDays("What did I ask you on 3 November?", NOW, TZ).has("2026-11-03"));
  const monday = referencedDays("On Monday we shortlisted 5 CRM tools", NOW, TZ);
  assert.ok(monday.has("2026-11-16"));
  assert.ok(![...monday].some((d) => d > "2026-11-21"));
  assert.ok(referencedDays("Last Tuesday I asked about Postgres hosting", NOW, TZ).has("2026-11-17"));
});

function seeded() {
  const store = memoryStore();
  store.addTurn(makeTurn({ id: "notes", ts: "2026-11-03T05:00:00Z", question: "Best note taking app for offline sync?", answer: "Obsidian Sync." }));
  store.addTurn(makeTurn({ id: "crm", ts: "2026-11-16T05:30:00Z", question: "Shortlist 5 CRM tools for a sales team", answer: "HubSpot, Pipedrive, Salesforce, Zoho, Close." }));
  store.addTurn(makeTurn({ id: "pg", ts: "2026-11-17T09:00:00Z", question: "Postgres hosting pricing?", answer: "Supabase $25, Neon $19." }));
  return store;
}
const recall = (store: ReturnType<typeof seeded>, message: string, conversationId = "now") =>
  buildRecall(store, { userId: "u1", conversationId, message, now: NOW, tz: TZ });

test("recall matches by date and by topic", () => {
  const store = seeded();
  const monday = recall(store, "On Monday we shortlisted 5 CRM tools. Any changes since?");
  assert.deepEqual(monday.recalled.map((r) => r.id), ["crm"]);
  assert.equal(monday.recalled[0]?.reason, "date");
  assert.match(monday.text, /HubSpot, Pipedrive/);

  const absolute = recall(store, "What did I ask you on 3 November? Is your answer still correct today?");
  assert.equal(absolute.recalled[0]?.id, "notes");
  assert.match(absolute.text, /Best note taking app/);

  const topic = recall(store, "Neon and Supabase hosting pricing for Postgres");
  assert.equal(topic.recalled[0]?.id, "pg");
  assert.equal(topic.recalled[0]?.reason, "topic");
});

test("recall says there is no record when the day is empty", () => {
  const store = seeded();
  const r = recall(store, "What did I ask you on 5 November?");
  assert.equal(r.recalled.length, 0);
  assert.match(r.note, /no exchange is recorded/);
  assert.match(r.text, /Recall note/);
});

test("recall with an empty store flags missing memory only for memory-style questions", () => {
  const store = memoryStore();
  assert.match(recall(store, "What did I ask you last Tuesday?").note, /No earlier conversations/);
  assert.equal(recall(store, "What is the latest Node.js version?").text, "");
});

test("recall ignores unrelated questions and the current conversation", () => {
  const store = seeded();
  store.addTurn(makeTurn({ id: "cur", conversationId: "now", ts: "2026-11-21T05:00:00Z", question: "Shortlist CRM tools", answer: "x" }));
  const r = recall(store, "Shortlist CRM tools again please");
  assert.ok(!r.recalled.some((x) => x.id === "cur"));
  const unrelated = recall(store, "What is the capital of Australia?");
  assert.equal(unrelated.recalled.length, 0);
});
