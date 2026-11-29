import type { CitationCheck, Source, SourceKind } from "../memory/store.js";
import { tokens } from "../lib/text.js";

export type Evidence = { title: string; snippet: string; kind?: SourceKind };

const LINK = /\[([^\]]*)\]\((https?:\/\/[^)\s]+)\)/g;
const MONTH = "jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec";
const DATE_LIKE = [
  new RegExp(`\\b\\d{1,2}(?:st|nd|rd|th)?\\s+(?:${MONTH})[a-z]*\\.?(?:,?\\s+\\d{4})?`, "gi"),
  new RegExp(`\\b(?:${MONTH})[a-z]*\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?(?:,?\\s+\\d{4})?`, "gi"),
  /\b(?:19|20)\d{2}\b/g,
  /\b\d{4}-\d{2}-\d{2}\b/g,
];
const RANK: Record<CitationCheck, number> = { unretrieved: 0, weak: 1, supported: 2 };

export function numbersIn(text: string): string[] {
  let t = text;
  for (const re of DATE_LIKE) t = t.replace(re, " ");
  return (t.match(/\d[\d,]*(?:\.\d+)?/g) ?? []).map((n) => n.replace(/,/g, "")).filter((n) => n.length > 1 || Number(n) > 9);
}

function sentenceOf(line: string): string {
  return line
    .replace(LINK, "$1")
    .replace(/[|*_`#>]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function judgeSupport(sentence: string, evidence: Evidence): CitationCheck {
  const haystack = `${evidence.title} ${evidence.snippet}`.toLowerCase().replace(/,/g, "");
  const nums = numbersIn(sentence);
  if (nums.length) {
    const hit = nums.filter((n) => haystack.includes(n)).length;
    if (hit / nums.length < 0.5) return "weak";
  }
  const words = [...new Set(tokens(sentence))].filter((w) => w.length > 3);
  if (words.length >= 3) {
    const overlap = words.filter((w) => haystack.includes(w)).length / words.length;
    if (overlap < 0.2) return "weak";
  }
  return "supported";
}

export function hostLabel(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

export function checkCitations(answer: string, retrieved: Map<string, Evidence>, remembered: Set<string>): Source[] {
  const found = new Map<string, { status?: CitationCheck }>();
  const lookup = (url: string) => {
    const bare = url.replace(/\/+$/, "");
    for (const [key, value] of retrieved) if (key === url || key.replace(/\/+$/, "") === bare) return { key, value };
    return null;
  };
  const isRemembered = (url: string) => [...remembered].some((r) => r.replace(/\/+$/, "") === url.replace(/\/+$/, ""));

  for (const line of answer.split("\n")) {
    const sentence = sentenceOf(line);
    for (const match of line.matchAll(LINK)) {
      const url = match[2] as string;
      const hit = lookup(url);
      const key = hit?.key ?? url;
      let status: CitationCheck | undefined;
      if (hit) status = judgeSupport(sentence, hit.value);
      else if (!isRemembered(url)) status = "unretrieved";
      const prev = found.get(key);
      if (!prev) found.set(key, { status });
      else if (status && (!prev.status || RANK[status] < RANK[prev.status])) prev.status = status;
    }
  }

  return [...found].map(([url, { status }]) => {
    const hit = retrieved.get(url);
    const source: Source = { title: hit?.title ?? hostLabel(url), url };
    if (status) source.check = status;
    if (hit?.kind) source.kind = hit.kind;
    return source;
  });
}

export function citationSummary(sources: Source[]) {
  return {
    supported: sources.filter((s) => s.check === "supported").length,
    weak: sources.filter((s) => s.check === "weak").length,
    unretrieved: sources.filter((s) => s.check === "unretrieved").length,
  };
}
