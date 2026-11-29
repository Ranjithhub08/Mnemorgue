import type { Recalled } from "../memory/recall.js";

export type TraceSearch = {
  ms: number;
  queries: { query: string; since?: string; topic?: string }[];
  results: { query: string; count: number; provider?: string; error?: string; relaxed?: boolean; flagged?: number }[];
};

export type Trace = {
  id: string;
  ts: number;
  question: string;
  model: string;
  totalMs: number;
  phases: { recallMs: number; modelMs: number; searchMs: number; postMs: number };
  recall: { recalled: Recalled[]; note: string; claimsInjected: number };
  attempts: { model: string; ok: boolean; error?: string; ms: number }[];
  searches: TraceSearch[];
  citations: { supported: number; weak: number; unretrieved: number };
  claimsLogged: number;
  verdicts: { unchanged: number; changed: number; unverifiable: number };
  usage: { inputTokens: number; outputTokens: number };
  flagged: number;
};

export function emptyTrace(id: string, ts: number, question: string): Trace {
  return {
    id,
    ts,
    question,
    model: "",
    totalMs: 0,
    phases: { recallMs: 0, modelMs: 0, searchMs: 0, postMs: 0 },
    recall: { recalled: [], note: "", claimsInjected: 0 },
    attempts: [],
    searches: [],
    citations: { supported: 0, weak: 0, unretrieved: 0 },
    claimsLogged: 0,
    verdicts: { unchanged: 0, changed: 0, unverifiable: 0 },
    usage: { inputTokens: 0, outputTokens: 0 },
    flagged: 0,
  };
}

export function traceLine(t: Trace): string {
  const searches = t.searches.reduce((n, s) => n + s.queries.length, 0);
  const tokens = t.usage.inputTokens + t.usage.outputTokens;
  return `[trace] ${(t.totalMs / 1000).toFixed(1)}s ${t.model} recalled=${t.recall.recalled.length} searches=${searches} cites=${t.citations.supported}/${t.citations.weak}/${t.citations.unretrieved} tokens=${tokens}${t.flagged ? ` flagged=${t.flagged}` : ""}`;
}
