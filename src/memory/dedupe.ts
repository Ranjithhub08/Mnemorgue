import { numbersIn } from "../agent/citations.js";
import { tokens } from "../lib/text.js";
import type { Claim, NewClaim } from "./store.js";

const THRESHOLD = 0.7;

function similarity(a: string, b: string): number {
  const x = new Set(tokens(a));
  const y = new Set(tokens(b));
  if (!x.size || !y.size) return 0;
  let shared = 0;
  for (const t of x) if (y.has(t)) shared++;
  return shared / (x.size + y.size - shared);
}

function sameNumbers(a: string, b: string): boolean {
  const x = numbersIn(a).sort().join(",");
  const y = numbersIn(b).sort().join(",");
  return x === y;
}

export function isRepeat(existing: Claim[], text: string): boolean {
  return existing.some((c) => sameNumbers(c.text, text) && similarity(c.text, text) >= THRESHOLD);
}

export function dropRepeats(existing: Claim[], incoming: NewClaim[]): NewClaim[] {
  const kept: NewClaim[] = [];
  for (const claim of incoming) {
    if (isRepeat(existing, claim.text) || kept.some((k) => isRepeat([{ text: k.text } as Claim], claim.text))) continue;
    kept.push(claim);
  }
  return kept;
}
