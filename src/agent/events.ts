import type { Recalled } from "../memory/recall.js";
import type { ClaimStatus, Source, Verdict } from "../memory/store.js";

export type SearchStep = { query: string; since?: string; topic?: string };
export type ResultStep = { query: string; count: number; provider?: string; error?: string; relaxed?: boolean; flagged?: number };
export type ClaimView = { id: string; text: string; sourceUrl: string | null; confidence: "high" | "medium" | "low"; status: ClaimStatus };
export type VerdictView = { claimId: string; text: string; verdict: Verdict; now: string; evidenceUrl: string | null; ts: number };

export type AgentEvent =
  | { type: "memory"; recalled: Recalled[]; note?: string }
  | { type: "model"; id: string; fallback: boolean }
  | { type: "search"; queries: SearchStep[] }
  | { type: "results"; results: ResultStep[] }
  | { type: "search_failed" }
  | { type: "delta"; text: string }
  | { type: "sources"; sources: Source[] }
  | { type: "done"; ms: number; model: string; searches: number }
  | { type: "claims"; claims: ClaimView[] }
  | { type: "verdicts"; verdicts: VerdictView[] }
  | { type: "trace"; id: string }
  | { type: "error"; message: string };

export type Emit = (event: AgentEvent) => void;
