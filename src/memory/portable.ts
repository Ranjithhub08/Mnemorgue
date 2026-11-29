import type { Claim, ClaimCheck, Confidence, Source, Store, Turn, Verdict } from "./store.js";

const ID = /^[A-Za-z0-9_-]{1,80}$/;
const CONFIDENCE = new Set<Confidence>(["high", "medium", "low"]);
const STATUS = new Set(["unverified", "unchanged", "changed", "unverifiable"]);
const VERDICT = new Set<Verdict>(["unchanged", "changed", "unverifiable"]);

const str = (v: unknown, max: number): string | null => (typeof v === "string" && v.length <= max ? v : null);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

function toSource(raw: unknown): Source | null {
  const r = (raw ?? {}) as Record<string, unknown>;
  const title = str(r.title, 300);
  const url = str(r.url, 2000);
  return title !== null && url !== null && /^https?:\/\//.test(url) ? { title, url } : null;
}

function toTurn(raw: unknown, userId: string): Turn | null {
  const r = (raw ?? {}) as Record<string, unknown>;
  const id = str(r.id, 80);
  const conversationId = str(r.conversationId, 80);
  const question = str(r.question, 20000);
  const answer = str(r.answer, 60000);
  const ts = num(r.ts);
  if (!id || !ID.test(id) || !conversationId || !ID.test(conversationId) || question === null || answer === null || ts === null) return null;
  const searches = Array.isArray(r.searches) ? r.searches.filter((s): s is string => typeof s === "string").slice(0, 20) : [];
  const sources = Array.isArray(r.sources) ? r.sources.map(toSource).filter((s): s is Source => s !== null).slice(0, 40) : [];
  return { id, userId, conversationId, ts, question, answer, searches, sources };
}

function toCheck(raw: unknown, claimId: string): ClaimCheck | null {
  const r = (raw ?? {}) as Record<string, unknown>;
  const id = str(r.id, 80);
  const turnId = str(r.turnId, 80);
  const now = str(r.now, 400);
  const ts = num(r.ts);
  if (!id || !ID.test(id) || !turnId || !ID.test(turnId) || now === null || ts === null || !VERDICT.has(r.verdict as Verdict)) return null;
  const evidence = typeof r.evidenceUrl === "string" && /^https?:\/\//.test(r.evidenceUrl) ? r.evidenceUrl.slice(0, 2000) : null;
  return { id, claimId, turnId, ts, verdict: r.verdict as Verdict, now, evidenceUrl: evidence };
}

function toClaim(raw: unknown): Claim | null {
  const r = (raw ?? {}) as Record<string, unknown>;
  const id = str(r.id, 80);
  const turnId = str(r.turnId, 80);
  const text = str(r.text, 600);
  const asOf = num(r.asOf);
  if (!id || !ID.test(id) || !turnId || !ID.test(turnId) || !text || asOf === null) return null;
  if (!CONFIDENCE.has(r.confidence as Confidence) || !STATUS.has(r.status as string)) return null;
  const sourceUrl = typeof r.sourceUrl === "string" && /^https?:\/\//.test(r.sourceUrl) ? r.sourceUrl.slice(0, 2000) : null;
  const checks = Array.isArray(r.checks) ? r.checks.map((c) => toCheck(c, id)).filter((c): c is ClaimCheck => c !== null) : [];
  return { id, turnId, text, sourceUrl, confidence: r.confidence as Confidence, status: r.status as Claim["status"], asOf, checks };
}

export function importMemory(store: Store, userId: string, turns: unknown[], claims: unknown[]) {
  const result = { turns: 0, claims: 0, skipped: 0 };
  const known = new Set<string>();
  for (const raw of turns.slice(0, 5000)) {
    const turn = toTurn(raw, userId);
    if (!turn) {
      result.skipped++;
      continue;
    }
    known.add(turn.id);
    if (store.addTurn(turn)) result.turns++;
  }
  for (const raw of claims.slice(0, 20000)) {
    const claim = toClaim(raw);
    if (!claim || !known.has(claim.turnId)) {
      result.skipped++;
      continue;
    }
    if (store.importClaim(userId, claim)) result.claims++;
  }
  return result;
}
