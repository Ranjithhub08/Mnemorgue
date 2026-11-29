import { generateText, Output } from "ai";
import { z } from "zod";
import type { ModelEntry } from "../agent/models.js";
import type { Claim, ClaimCheck, Verdict } from "./store.js";
import { clip, sameUrl } from "../lib/text.js";
import { fmtLong } from "../lib/time.js";

const schema = z.object({
  verdicts: z.array(
    z.object({
      n: z.number().int().describe("The claim number from the list."),
      verdict: z.enum(["unchanged", "changed", "unverifiable"]),
      now: z.string().describe("What the evidence says today, in a few words with exact numbers. Empty if unverifiable."),
      evidenceUrl: z.string().nullable().describe("One allowed URL that supports the verdict, or null."),
    }),
  ),
});

const SYSTEM = `You record the outcome of re-checking earlier claims, using only the new answer and the sources it cites.
Respond with JSON only: {"verdicts": [{"n": number, "verdict": "unchanged" | "changed" | "unverifiable", "now": string, "evidenceUrl": string or null}]}.
Rules:
- Include a verdict only for claims the new answer actually addresses.
- unchanged: the new answer says the same thing is still true, backed by a source.
- changed: the new answer reports a different value or status, backed by a source.
- unverifiable: no source covers it, sources conflict, or the answer says it could not verify.
- evidenceUrl must be exactly one of the allowed URLs. Never invent one.
- "now" quotes the current value from the answer. Do not add facts.`;

export async function judgeClaims(
  entry: ModelEntry,
  input: { question: string; answer: string; claims: Claim[]; urls: string[]; ts: number; turnId: string; newId: () => string },
): Promise<ClaimCheck[]> {
  if (!input.claims.length) return [];
  try {
    const list = input.claims.map((c, i) => `${i + 1}. (said on ${fmtLong(c.asOf, "UTC")}) ${clip(c.text, 200)}`).join("\n");
    const { output } = await generateText({
      model: entry.model,
      providerOptions: entry.providerOptions,
      output: Output.object({ schema }),
      system: SYSTEM,
      prompt: `Earlier claims being re-checked:\n${list}\n\nUser question: ${clip(input.question, 400)}\n\nNew answer:\n${clip(input.answer, 3500)}\n\nAllowed URLs:\n${input.urls.join("\n") || "(none)"}`,
      temperature: 0,
      maxRetries: 1,
    });
    const seen = new Set<number>();
    const out: ClaimCheck[] = [];
    for (const v of output.verdicts) {
      const claim = input.claims[v.n - 1];
      if (!claim || seen.has(v.n)) continue;
      seen.add(v.n);
      const evidenceUrl = v.evidenceUrl ? (input.urls.find((u) => sameUrl(u, v.evidenceUrl as string)) ?? null) : null;
      const verdict: Verdict = v.verdict !== "unverifiable" && !evidenceUrl ? "unverifiable" : v.verdict;
      out.push({
        id: input.newId(),
        claimId: claim.id,
        turnId: input.turnId,
        ts: input.ts,
        verdict,
        now: verdict === "unverifiable" ? "" : clip(v.now.replace(/\s+/g, " "), 200),
        evidenceUrl: verdict === "unverifiable" ? null : evidenceUrl,
      });
    }
    return out;
  } catch (e) {
    console.warn("verdicts skipped:", e instanceof Error ? e.message.slice(0, 200) : e);
    return [];
  }
}
