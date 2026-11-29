import { streamText, isStepCount, type ModelMessage, type ToolSet } from "ai";
import { randomUUID } from "node:crypto";
import type { SearchOutput } from "../tools/search.js";
import { systemPrompt } from "./prompt.js";
import type { Emit } from "./events.js";
import type { ModelEntry, Models } from "./models.js";
import { buildRecall } from "../memory/recall.js";
import { buildDocContext } from "../memory/documents.js";
import { extractClaims } from "../memory/claims.js";
import type { Source, Store } from "../memory/store.js";
import { clip } from "../lib/text.js";
import { checkCitations, citationSummary, type Evidence } from "./citations.js";
import { judgeClaims } from "../memory/verdicts.js";
import { dropRepeats } from "../memory/dedupe.js";
import { emptyTrace, traceLine, type Trace } from "./trace.js";
import { smallTalk } from "./smalltalk.js";
import { replyLanguageNote } from "../voice/lang.js";

export type ChatMessage = { role: "user" | "assistant"; content: string };

export type AgentInput = {
  messages: ChatMessage[];
  userId: string;
  conversationId: string;
  tz: string;
  now: Date;
  signal?: AbortSignal;
};

export type AgentDeps = Models & { store: Store; tools: ToolSet };

type Attempt = {
  answer: string;
  searches: string[];
  sources: Map<string, Evidence>;
  emitted: boolean;
  error?: unknown;
  ms: number;
  searchMs: number;
  searchLog: Trace["searches"];
  usage: { inputTokens: number; outputTokens: number };
  flagged: number;
};

const HISTORY_LIMIT = 16;
const ATTEMPT_TIMEOUT_MS = 75_000;
const MESSAGE_LIMIT = 6000;

export function friendlyError(e: unknown): string {
  const err = (e as { lastError?: unknown })?.lastError ?? e;
  const status = (err as { statusCode?: number })?.statusCode;
  if (status === 429) return "The model hit its rate limit. Wait a few seconds and send that again.";
  if (status === 401 || status === 403) return "The GROQ_API_KEY was rejected. Check it in your .env file.";
  const name = (err as { name?: string })?.name;
  if (name === "TimeoutError" || name === "AbortError") return "The model took too long to respond. Please try again.";
  const text = err instanceof Error ? err.message : String(err);
  return clip(text, 300) || "Something went wrong while generating the answer.";
}

async function streamOnce(entry: ModelEntry, system: string, messages: ModelMessage[], tools: ToolSet, emit: Emit, signal?: AbortSignal): Promise<Attempt> {
  const attempt: Attempt = { answer: "", searches: [], sources: new Map(), emitted: false, ms: 0, searchMs: 0, searchLog: [], usage: { inputTokens: 0, outputTokens: 0 }, flagged: 0 };
  const began = performance.now();
  let searchBegan = 0;
  const timeout = AbortSignal.timeout(ATTEMPT_TIMEOUT_MS);
  try {
    const result = streamText({
      model: entry.model,
      system,
      messages,
      tools,
      stopWhen: isStepCount(3),
      prepareStep: ({ stepNumber }) => (stepNumber >= 2 ? { toolChoice: "none" as const } : undefined),
      temperature: 0.2,
      maxRetries: 1,
      providerOptions: entry.providerOptions,
      abortSignal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      onError: () => {},
    });
    for await (const part of result.fullStream) {
      switch (part.type) {
        case "text-delta":
          attempt.answer += part.text;
          attempt.emitted = true;
          emit({ type: "delta", text: part.text });
          break;
        case "tool-call": {
          const input = part.input as { queries?: { query: string; since?: string; topic?: string }[] };
          const queries = (input.queries ?? []).map((q) => ({ query: q.query, since: q.since, topic: q.topic }));
          attempt.searches.push(...queries.map((q) => q.query));
          attempt.searchLog.push({ ms: 0, queries, results: [] });
          searchBegan = performance.now();
          emit({ type: "search", queries });
          break;
        }
        case "tool-result": {
          const output = part.output as SearchOutput;
          for (const r of output.results) {
            for (const h of r.hits) if (!attempt.sources.has(h.url)) attempt.sources.set(h.url, { title: h.title, snippet: h.snippet, kind: h.kind });
            attempt.flagged += r.flagged ?? 0;
          }
          const results = output.results.map((r) => ({ query: r.query, count: r.hits.length, provider: r.provider, error: r.error, relaxed: r.relaxedDateFilter, flagged: r.flagged }));
          const step = attempt.searchLog.at(-1);
          const took = searchBegan ? performance.now() - searchBegan : 0;
          if (step) {
            step.ms = Math.round(took);
            step.results = results;
          }
          attempt.searchMs += took;
          emit({ type: "results", results });
          break;
        }
        case "tool-error":
          emit({ type: "search_failed" });
          break;
        case "finish": {
          const usage = (part as { totalUsage?: { inputTokens?: number; outputTokens?: number } }).totalUsage;
          attempt.usage = { inputTokens: usage?.inputTokens ?? 0, outputTokens: usage?.outputTokens ?? 0 };
          break;
        }
        case "error":
          throw part.error;
      }
    }
  } catch (e) {
    attempt.error = e;
  }
  attempt.ms = Math.round(performance.now() - began);
  return attempt;
}

export async function runAgent(input: AgentInput, deps: AgentDeps, emit: Emit): Promise<void> {
  const { userId, conversationId, tz, now, signal } = input;
  const messages = input.messages.slice(-HISTORY_LIMIT);
  const last = messages.at(-1);
  if (!last || last.role !== "user" || !last.content.trim()) {
    emit({ type: "error", message: "The last message must come from the user." });
    return;
  }
  const quick = smallTalk(last.content, now, tz);
  if (quick) {
    answerQuickly({ userId, conversationId, now, tz, question: last.content, answer: quick }, deps, emit);
    return;
  }
  if (!deps.chain.length) {
    emit({ type: "error", message: "No model is configured. Set GROQ_API_KEY in your .env file." });
    return;
  }

  const started = performance.now();
  const traceId = randomUUID();
  const trace = emptyTrace(traceId, now.getTime(), last.content);
  const recallBegan = performance.now();
  const recall = buildRecall(deps.store, { userId, conversationId, message: last.content, now, tz });
  trace.phases.recallMs = Math.round(performance.now() - recallBegan);
  trace.recall = { recalled: recall.recalled, note: recall.note, claimsInjected: recall.claims.length };
  if (recall.recalled.length || recall.note) emit({ type: "memory", recalled: recall.recalled, note: recall.note || undefined });

  const docs = buildDocContext(deps.store.documents(userId, conversationId), last.content);
  const system = systemPrompt(now, tz, recall, docs.text) + replyLanguageNote(last.content);
  const modelMessages: ModelMessage[] = messages.map((m) => ({ role: m.role, content: clip(m.content, MESSAGE_LIMIT) }));

  let attempt: Attempt | undefined;
  let used = deps.chain[0] as ModelEntry;
  for (const [i, entry] of deps.chain.entries()) {
    used = entry;
    emit({ type: "model", id: entry.id, fallback: i > 0 });
    attempt = await streamOnce(entry, system, modelMessages, deps.tools, emit, signal);
    trace.attempts.push({ model: entry.id, ok: !attempt.error, ms: attempt.ms, ...(attempt.error ? { error: friendlyError(attempt.error) } : {}) });
    if (!attempt.error || attempt.emitted || signal?.aborted) break;
  }
  if (!attempt || signal?.aborted) return;
  if (attempt.error) {
    emit({ type: "error", message: friendlyError(attempt.error) });
    return;
  }
  if (!attempt.answer.trim()) {
    emit({ type: "error", message: "The model returned an empty answer. Try rephrasing, or send it again." });
    return;
  }

  const remembered = new Set<string>();
  for (const claim of recall.claims) if (claim.sourceUrl) remembered.add(claim.sourceUrl);
  for (const url of recall.urls) remembered.add(url);
  const sources: Source[] = checkCitations(attempt.answer, attempt.sources, remembered);
  const turn = { id: randomUUID(), userId, conversationId, ts: now.getTime(), question: last.content, answer: attempt.answer, searches: attempt.searches, sources };
  try {
    deps.store.addTurn(turn);
  } catch (e) {
    console.error("could not save turn:", e);
  }

  emit({ type: "sources", sources });
  const answerMs = Math.round(performance.now() - started);
  emit({ type: "done", ms: answerMs, model: used.id, searches: attempt.searches.length });
  console.log(`[timing] answer ${answerMs}ms, model ${used.id}, ${attempt.searches.length} searches`);

  trace.model = used.id;
  trace.phases.modelMs = Math.max(0, attempt.ms - Math.round(attempt.searchMs));
  trace.phases.searchMs = Math.round(attempt.searchMs);
  trace.searches = attempt.searchLog;
  trace.citations = citationSummary(sources);
  trace.usage = attempt.usage;
  trace.flagged = attempt.flagged;

  const postBegan = performance.now();
  if (deps.extractor && attempt.searches.length) {
    const urls = [...attempt.sources.keys()];
    const [claims, checks] = await Promise.all([
      extractClaims(deps.extractor, { question: last.content, answer: attempt.answer, sources: [...attempt.sources].map(([url, e]) => ({ url, title: e.title })) }),
      recall.claims.length
        ? judgeClaims(deps.extractor, { question: last.content, answer: attempt.answer, claims: recall.claims, urls, ts: now.getTime(), turnId: turn.id, newId: randomUUID })
        : Promise.resolve([]),
    ]);
    if (!signal?.aborted) {
      const fresh = dropRepeats(deps.store.allClaims(userId), claims);
      if (fresh.length) {
        try {
          const saved = deps.store.addClaims(turn, fresh, randomUUID);
          trace.claimsLogged = saved.length;
          emit({ type: "claims", claims: saved.map((c) => ({ id: c.id, text: c.text, sourceUrl: c.sourceUrl, confidence: c.confidence, status: c.status })) });
        } catch (e) {
          console.error("could not save claims:", e);
        }
      }
      if (checks.length) {
        try {
          deps.store.recordChecks(userId, checks);
          for (const c of checks) trace.verdicts[c.verdict]++;
          emit({ type: "verdicts", verdicts: checks.map((c) => ({ claimId: c.claimId, text: recall.claims.find((x) => x.id === c.claimId)?.text ?? "", verdict: c.verdict, now: c.now, evidenceUrl: c.evidenceUrl, ts: c.ts })) });
        } catch (e) {
          console.error("could not save verdicts:", e);
        }
      }
    }
  }
  trace.phases.postMs = Math.round(performance.now() - postBegan);
  trace.totalMs = Math.round(performance.now() - started);
  try {
    deps.store.addTrace({ id: traceId, userId, conversationId, ts: now.getTime(), ms: trace.totalMs, model: used.id, question: last.content, data: trace });
    emit({ type: "trace", id: traceId });
  } catch (e) {
    console.error("could not save trace:", e);
  }
  console.log(traceLine(trace));
}

const BUILT_IN = "built-in";

function answerQuickly(args: { userId: string; conversationId: string; now: Date; tz: string; question: string; answer: string }, deps: AgentDeps, emit: Emit): void {
  const { userId, conversationId, now, question, answer } = args;
  const began = performance.now();
  const traceId = randomUUID();
  const trace = emptyTrace(traceId, now.getTime(), question);
  trace.model = BUILT_IN;
  emit({ type: "model", id: BUILT_IN, fallback: false });
  emit({ type: "delta", text: answer });
  try {
    deps.store.addTurn({ id: randomUUID(), userId, conversationId, ts: now.getTime(), question, answer, searches: [], sources: [] });
  } catch (e) {
    console.error("could not save turn:", e);
  }
  emit({ type: "sources", sources: [] });
  const ms = Math.round(performance.now() - began);
  emit({ type: "done", ms, model: BUILT_IN, searches: 0 });
  trace.totalMs = ms;
  trace.attempts.push({ model: BUILT_IN, ok: true, ms });
  try {
    deps.store.addTrace({ id: traceId, userId, conversationId, ts: now.getTime(), ms, model: BUILT_IN, question, data: trace });
    emit({ type: "trace", id: traceId });
  } catch (e) {
    console.error("could not save trace:", e);
  }
  console.log(traceLine(trace));
}
