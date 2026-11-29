import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { loadConfig, missingKeys } from "../src/config.js";
import { runAgent, type AgentDeps } from "../src/agent/agent.js";
import type { AgentEvent } from "../src/agent/events.js";
import { seedDemo } from "../src/demo.js";
import { buildRecall } from "../src/memory/recall.js";
import { openDb } from "../src/memory/db.js";
import { createStore } from "../src/memory/store.js";
import { groqModels } from "../src/agent/models.js";
import { createWebSearch, providersFromConfig } from "../src/tools/search.js";
import { CASES, type EvalCase } from "./cases.js";
import { fixtureProvider } from "./fixtures.js";

type Check = { name: string; ok: boolean; detail?: string };
type Result = { id: string; layer: "recall" | "live"; checks: Check[]; ms?: number; model?: string; searches?: number };

const fixtures = process.argv.includes("--fixtures");
const live = process.argv.includes("--live") || fixtures;
const pauseMs = Number(process.env.EVAL_PAUSE_MS ?? 9000);
const USER = "eval-user";
const fixedNow = new Date("2026-11-21T07:50:00Z");
const fixedTz = "Asia/Calcutta";

function recallChecks(c: EvalCase, now: Date, tz: string, store: ReturnType<typeof createStore>): Check[] {
  const r = buildRecall(store, { userId: USER, conversationId: "eval", message: c.question, now, tz });
  const checks: Check[] = [];
  for (const needle of c.recall.questionIncludes ?? []) {
    checks.push({ name: `recalls an exchange about "${needle}"`, ok: r.recalled.some((x) => x.question.toLowerCase().includes(needle.toLowerCase())) });
  }
  if (c.recall.none) checks.push({ name: "recalls nothing", ok: r.recalled.length === 0, detail: r.recalled.map((x) => x.question).join(" | ") });
  if (c.recall.note) checks.push({ name: "adds a no-record note", ok: c.recall.note.test(r.note), detail: r.note });
  return checks;
}

const urlsIn = (text: string) => [...text.matchAll(/\]\((https?:\/\/[^)\s]+)\)/g)].map((m) => m[1] as string);

async function liveChecks(c: EvalCase, deps: AgentDeps, now: Date, tz: string): Promise<{ checks: Check[]; ms: number; model: string; searches: number }> {
  const events: AgentEvent[] = [];
  const started = performance.now();
  await runAgent({ messages: [{ role: "user", content: c.question }], userId: USER, conversationId: randomUUID(), tz, now }, deps, (e) => events.push(e));
  const ms = Math.round(performance.now() - started);
  const answer = events.filter((e): e is Extract<AgentEvent, { type: "delta" }> => e.type === "delta").map((e) => e.text).join("");
  const searchEvents = events.filter((e): e is Extract<AgentEvent, { type: "search" }> => e.type === "search");
  const queries = searchEvents.flatMap((e) => e.queries);
  const error = events.find((e): e is Extract<AgentEvent, { type: "error" }> => e.type === "error");
  const done = events.find((e): e is Extract<AgentEvent, { type: "done" }> => e.type === "done");
  const checks: Check[] = [{ name: "completes without error", ok: !error && !!answer.trim(), detail: error?.message }];

  if (c.live.search === "required") checks.push({ name: "uses web_search", ok: queries.length > 0 });
  if (c.live.search === "forbidden") checks.push({ name: "does not search", ok: queries.length === 0, detail: queries.map((q) => q.query).join(" | ") });
  if (c.live.sinceDay) {
    const want = c.live.sinceDay(now, tz);
    checks.push({ name: `sets since=${want}`, ok: queries.some((q) => q.since === want), detail: queries.map((q) => q.since ?? "-").join(",") });
  }
  if (c.live.answerMatches) checks.push({ name: "answer mentions the expected content", ok: (typeof c.live.answerMatches === "function" ? c.live.answerMatches(now, tz) : c.live.answerMatches).test(answer), detail: `answer began: ${answer.replace(/\s+/g, " ").slice(0, 280)}` });
  if (c.live.answerExcludes) checks.push({ name: "answer does not invent past content", ok: !c.live.answerExcludes.test(answer) });

  const retrieved = new Set(events.filter((e): e is Extract<AgentEvent, { type: "sources" }> => e.type === "sources").flatMap((e) => e.sources.map((s) => s.url)));
  const stray = urlsIn(answer).filter((u) => ![...retrieved].some((r) => r.replace(/\/+$/, "") === u.replace(/\/+$/, "")));
  if (queries.length) checks.push({ name: "every cited URL was retrieved", ok: stray.length === 0, detail: stray.join(" ") });

  return { checks, ms, model: done?.model ?? "-", searches: queries.length };
}

async function main() {
  const results: Result[] = [];
  const names = process.argv.slice(2).filter((a) => !a.startsWith("--"));
  const chosen = names.length ? CASES.filter((c) => names.includes(c.id)) : CASES;
  const baseNow = live ? new Date() : fixedNow;
  const tz = live ? Intl.DateTimeFormat().resolvedOptions().timeZone : fixedTz;

  const memory = createStore(openDb(":memory:"));
  seedDemo(memory, USER, baseNow, tz, randomUUID);
  for (const c of chosen) results.push({ id: c.id, layer: "recall", checks: recallChecks(c, baseNow, tz, memory) });

  if (live) {
    const dir = await mkdtemp(path.join(tmpdir(), "mnemorgue-eval-"));
    const cfg = loadConfig({ ...process.env, DATA_DIR: dir });
    const missing = fixtures ? (cfg.groqKey ? [] : ["GROQ_API_KEY"]) : missingKeys(cfg);
    if (missing.length) {
      console.error(`Live evals need ${missing.join(", ")} in .env`);
      process.exit(2);
    }
    const models = groqModels(cfg);
    const tools = { web_search: createWebSearch(fixtures ? [fixtureProvider] : providersFromConfig(cfg)) };
    for (const [i, c] of chosen.entries()) {
      if (i) await new Promise((r) => setTimeout(r, pauseMs));
      const store = createStore(openDb(path.join(dir, `eval-${i}.db`)));
      seedDemo(store, USER, baseNow, tz, randomUUID);
      const deps: AgentDeps = { ...models, store, tools };
      const out = await liveChecks(c, deps, baseNow, tz);
      results.push({ id: c.id, layer: "live", ...out });
    }
  }

  let failed = 0;
  for (const r of results) {
    const ok = r.checks.every((c) => c.ok);
    if (!ok) failed++;
    const timing = r.ms ? `  ${(r.ms / 1000).toFixed(1)}s ${r.model} searches=${r.searches}` : "";
    console.log(`${ok ? "PASS" : "FAIL"}  [${r.layer}] ${r.id}${timing}`);
    for (const c of r.checks) if (!c.ok) console.log(`        x ${c.name}${c.detail ? ` (${c.detail})` : ""}`);
  }
  console.log(`\n${results.length - failed}/${results.length} passed${live ? "" : " (recall layer only; --live runs the real agent, --fixtures runs it with recorded search results)"}`);

  const out = path.resolve("evals/results");
  await mkdir(out, { recursive: true });
  await writeFile(path.join(out, `${live ? "live" : "recall"}-${new Date().toISOString().replace(/[:.]/g, "-")}.json`), JSON.stringify({ now: baseNow.toISOString(), tz, results }, null, 2));
  if (failed) process.exit(1);
}

main();
