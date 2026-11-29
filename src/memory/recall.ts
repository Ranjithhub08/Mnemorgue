import * as chrono from "chrono-node";
import type { Claim, Store, Turn } from "./store.js";
import { DAY, dayBounds, dayKey, fmtDay, fmtLong, offsetMinutes, weekdayOf } from "../lib/time.js";
import { clip, ftsQuery, oneLine, tokens } from "../lib/text.js";

const MAX_FULL = 3;
const ANSWER_CLIP = 1300;
const LEDGER_SIZE = 12;
const MEMORY_CUE =
  /\b(did i|i asked|i told|we (discussed|talked|talk|chatted|chat|spoke|speak|shortlisted|decided|looked|picked|chose|covered)|you (said|told|recommended|answered|suggested|gave|listed)|earlier|last time|previous(ly)?|remember|recall|back then|since (then|i asked|we|that)|still (true|correct|right|valid)|that (answer|recommendation|list)|came first|was first|my (\w+ ){1,3}question)\b/i;

export type Recalled = { id: string; ts: number; question: string; reason: "date" | "topic" };
export type Recall = { text: string; recalled: Recalled[]; note: string; claims: Claim[]; urls: string[] };

export function withoutDates(message: string, now: Date, tz: string): string {
  const ref = { instant: now, timezone: offsetMinutes(now, tz) };
  let out = message;
  for (const result of chrono.parse(message, ref, { forwardDate: false })) out = out.replace(result.text, " ");
  return out;
}

export function referencedDays(message: string, now: Date, tz: string): Set<string> {
  const days = new Set<string>();
  const ref = { instant: now, timezone: offsetMinutes(now, tz) };
  for (const result of chrono.parse(message, ref, { forwardDate: false })) {
    const start = result.start;
    if (start.isCertain("weekday") && !start.isCertain("day")) {
      const wanted = start.get("weekday");
      for (let back = 1; back <= 14; back++) {
        const key = dayKey(new Date(now.getTime() - back * DAY), tz);
        if (weekdayOf(key) === wanted) days.add(key);
      }
    } else {
      let date = start.date();
      if (!start.isCertain("year") && date.getTime() > now.getTime()) {
        date = new Date(date);
        date.setUTCFullYear(date.getUTCFullYear() - 1);
      }
      days.add(dayKey(date, tz));
    }
    if (result.end) {
      let cursor = start.date().getTime();
      const end = result.end.date().getTime();
      for (let i = 0; cursor < end && i < 31; i++, cursor += DAY) days.add(dayKey(new Date(cursor), tz));
    }
  }
  return days;
}

function claimLines(claims: Claim[], tz: string): string {
  if (!claims.length) return "";
  const lines = claims.slice(0, 5).map((c) => {
    const last = c.checks.at(-1);
    const checked = last ? `; last re-check ${fmtLong(last.ts, tz)}: ${last.verdict}${last.now ? ` (${clip(last.now, 80)})` : ""}` : "";
    return `  - [${c.confidence} confidence, ${c.status}${checked}] ${clip(c.text, 160)}${c.sourceUrl ? ` (source: ${c.sourceUrl})` : " (no source)"}`;
  });
  return `Claims you made then, as of ${fmtLong(claims[0]?.asOf ?? 0, tz)}; treat as hypotheses until re-checked:\n${lines.join("\n")}`;
}

function renderFull(turn: Turn, reason: string, claims: Claim[], tz: string): string {
  const parts = [
    `### ${fmtLong(turn.ts, tz)} (${tz}), matched by ${reason}`,
    `User asked: ${clip(turn.question, 600)}`,
    `You answered:\n${clip(turn.answer, ANSWER_CLIP)}`,
    claimLines(claims, tz),
    turn.searches.length ? `Searches you ran: ${turn.searches.slice(0, 6).join(" ; ")}` : "",
  ];
  return parts.filter(Boolean).join("\n");
}

function resolvedLine(chosen: { turn: Turn; reason: "date" | "topic" }[], tz: string): string {
  const days = [...new Set(chosen.filter((c) => c.reason === "date").map((c) => fmtDay(dayKey(new Date(c.turn.ts), tz))))];
  if (!days.length) return "";
  return `The system already resolved the user's date wording to ${days.join(" and ")}. These are the exchanges the user means; do not recompute weekdays or dates yourself.\n`;
}

const COUNT_CUE = /\b(how many|how often|how much have|so far|ever asked|everything|all (my|the|of my) (questions|chats|conversations)|first (thing|question)|very first|earliest|latest question|most recent)\b/i;
const DAYS_LISTED = 10;

export function memoryFacts(turns: Turn[], tz: string): string {
  if (!turns.length) return "";
  const sorted = [...turns].sort((a, b) => a.ts - b.ts);
  const first = sorted[0] as Turn;
  const last = sorted[sorted.length - 1] as Turn;
  const perDay = new Map<string, number>();
  for (const t of sorted) {
    const key = dayKey(new Date(t.ts), tz);
    perDay.set(key, (perDay.get(key) ?? 0) + 1);
  }
  const days = [...perDay.entries()].sort((a, b) => (a[0] < b[0] ? 1 : -1)).slice(0, DAYS_LISTED);
  return [
    "### Memory facts (counted by the system; use these for counts, first and last, and never count yourself)",
    `Exchanges on record outside this conversation: ${sorted.length}, across ${perDay.size} day${perDay.size === 1 ? "" : "s"}.`,
    `Earliest: ${fmtLong(first.ts, tz)} | asked: ${oneLine(first.question, 90)}`,
    `Most recent: ${fmtLong(last.ts, tz)} | asked: ${oneLine(last.question, 90)}`,
    `By day (newest first): ${days.map(([d, n]) => `${fmtDay(d)}: ${n}`).join("; ")}${perDay.size > DAYS_LISTED ? "; older days omitted" : ""}`,
  ].join("\n");
}

export function buildRecall(
  store: Store,
  args: { userId: string; conversationId: string; message: string; now: Date; tz: string },
): Recall {
  const { userId, conversationId, message, now, tz } = args;
  const todayKey = dayKey(now, tz);
  const cue = MEMORY_CUE.test(message);
  const pastDays = [...referencedDays(message, now, tz)].filter((d) => d < todayKey || (cue && d === todayKey)).sort();
  const words = tokens(withoutDates(message, now, tz));

  const candidates = new Map<string, { turn: Turn; score: number; reason: "date" | "topic" }>();
  const add = (turn: Turn, score: number, reason: "date" | "topic") => {
    const existing = candidates.get(turn.id);
    if (existing) {
      existing.score += score;
      if (reason === "date") existing.reason = "date";
    } else candidates.set(turn.id, { turn, score, reason });
  };

  for (const day of pastDays) {
    const { start, end } = dayBounds(day, tz);
    for (const turn of store.between(userId, start, end, conversationId)) add(turn, 100, "date");
  }

  const match = ftsQuery(words);
  if (match) {
    const need = words.length <= 2 || cue ? 1 : 2;
    const onDays = new Set(pastDays);
    store.search(userId, match, conversationId, 8).forEach((turn, i) => {
      if (onDays.size && !onDays.has(dayKey(new Date(turn.ts), tz))) return;
      const pool = new Set(tokens(`${turn.question} ${turn.answer} ${turn.searches.join(" ")}`));
      const overlap = words.filter((w) => pool.has(w)).length;
      if (overlap >= need || candidates.has(turn.id)) add(turn, 8 - i + overlap, "topic");
    });
  }

  const chosen = [...candidates.values()].sort((a, b) => b.score - a.score).slice(0, MAX_FULL).sort((a, b) => a.turn.ts - b.turn.ts);
  const claimsByTurn = new Map<string, Claim[]>();
  for (const claim of store.claimsFor(chosen.map((c) => c.turn.id))) {
    const list = claimsByTurn.get(claim.turnId) ?? [];
    list.push(claim);
    claimsByTurn.set(claim.turnId, list);
  }

  const chosenIds = new Set(chosen.map((c) => c.turn.id));
  const ledger = store
    .recent(userId, conversationId, LEDGER_SIZE + MAX_FULL)
    .filter((t) => !chosenIds.has(t.id))
    .slice(-LEDGER_SIZE)
    .map((t) => `- ${fmtLong(t.ts, tz)} | asked: ${oneLine(t.question, 90)} | answered: ${oneLine(t.answer, 90)}`);

  let note = "";
  if (cue || pastDays.length) {
    if (store.countOther(userId, conversationId) === 0) note = "No earlier conversations are on record for this user.";
    else if (pastDays.length && !chosen.some((c) => c.reason === "date")) {
      note = `The user refers to ${pastDays.map(fmtDay).join(" or ")}, and no exchange is recorded on that date.`;
    }
  }

  const sections = [
    chosen.length
      ? `### Most relevant earlier exchanges (verbatim records)\n${resolvedLine(chosen, tz)}${chosen.map((c) => renderFull(c.turn, c.reason, claimsByTurn.get(c.turn.id) ?? [], tz)).join("\n\n")}`
      : "",
    ledger.length ? `### Other earlier exchanges (compact)\n${ledger.join("\n")}` : "",
    note ? `### Recall note\n${note}` : "",
    cue || pastDays.length || COUNT_CUE.test(message)
      ? memoryFacts(store.allTurns(userId).filter((t) => t.conversationId !== conversationId), tz)
      : "",
  ].filter(Boolean);

  return {
    text: sections.join("\n\n"),
    recalled: chosen.map((c) => ({ id: c.turn.id, ts: c.turn.ts, question: clip(c.turn.question, 120), reason: c.reason })),
    note,
    urls: chosen.flatMap((c) => c.turn.sources.map((s) => s.url)),
    claims: chosen.flatMap((c) => (claimsByTurn.get(c.turn.id) ?? []).slice(0, 5)),
  };
}
