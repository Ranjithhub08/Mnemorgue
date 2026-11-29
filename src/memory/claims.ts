import { generateText, Output } from "ai";
import { z } from "zod";
import type { ModelEntry } from "../agent/models.js";
import type { NewClaim, Source } from "./store.js";
import { clip, sameUrl } from "../lib/text.js";

const schema = z.object({
  claims: z
    .array(
      z.object({
        text: z.string().describe("One self-contained, checkable factual statement with exact numbers and the entity name."),
        sourceUrl: z.string().nullable().describe("One URL from the allowed list that supports the claim, or null."),
        confidence: z.enum(["high", "medium", "low"]),
      }),
    )
    .max(6),
});

const SYSTEM = `You extract checkable claims from an assistant's answer so they can be re-verified later.
Respond with JSON only: {"claims": [{"text": string, "sourceUrl": string or null, "confidence": "high" | "medium" | "low"}]}.
Return up to 6 claims about facts that can change: prices, plans, versions, release or availability status, dates, rankings, named holders of roles.
Rules:
- Copy numbers, units and names exactly as written in the answer. Never add facts that are not in the answer.
- Each claim must make sense on its own, with the entity named.
- sourceUrl must be exactly one of the allowed URLs, and only when the answer ties the claim to that source. Otherwise null.
- confidence: high only when an official page for the entity is the source and the answer states it plainly; medium for reputable secondary sources; low when there is no source, sources conflict, or the answer hedges.
- Skip opinions, advice and general knowledge.`;

export async function extractClaims(
  entry: ModelEntry,
  input: { question: string; answer: string; sources: Source[] },
): Promise<NewClaim[]> {
  try {
    const allowed = input.sources.map((s) => s.url);
    const { output } = await generateText({
      model: entry.model,
      providerOptions: entry.providerOptions,
      output: Output.object({ schema }),
      system: SYSTEM,
      prompt: `Question: ${clip(input.question, 500)}\n\nAnswer:\n${clip(input.answer, 3500)}\n\nAllowed URLs:\n${allowed.join("\n") || "(none)"}`,
      temperature: 0,
      maxRetries: 1,
    });
    const seen = new Set<string>();
    const out: NewClaim[] = [];
    for (const raw of output.claims) {
      const text = clip(raw.text.replace(/\s+/g, " "), 240);
      if (text.length < 8 || seen.has(text.toLowerCase())) continue;
      seen.add(text.toLowerCase());
      const matched = raw.sourceUrl ? allowed.find((u) => sameUrl(u, raw.sourceUrl as string)) : undefined;
      out.push({ text, sourceUrl: matched ?? null, confidence: matched ? raw.confidence : "low" });
    }
    return out;
  } catch (e) {
    console.warn("claim extraction skipped:", e instanceof Error ? e.message.slice(0, 200) : e);
    return [];
  }
}
