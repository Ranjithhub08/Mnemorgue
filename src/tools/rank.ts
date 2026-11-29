import type { SourceKind } from "../memory/store.js";

const COMMUNITY = new Set([
  "reddit.com",
  "quora.com",
  "medium.com",
  "news.ycombinator.com",
  "g2.com",
  "capterra.com",
  "trustpilot.com",
  "facebook.com",
  "x.com",
  "twitter.com",
  "linkedin.com",
  "pinterest.com",
  "tiktok.com",
]);
const SECOND_LEVEL = new Set(["co", "com", "org", "net", "gov", "ac", "edu"]);
const PAGE_BONUS = /\/(pricing|plans?|changelog|releases?|whats-new|release-notes|docs?|download|downloads|news|newsroom|press)\b/i;

export function registrable(host: string): { label: string; domain: string } {
  const parts = host.toLowerCase().replace(/^www\./, "").split(".");
  if (parts.length <= 2) return { label: parts[0] ?? host, domain: parts.join(".") };
  const last = parts.at(-1) ?? "";
  const second = parts.at(-2) ?? "";
  if (last.length === 2 && SECOND_LEVEL.has(second)) return { label: parts.at(-3) ?? second, domain: parts.slice(-3).join(".") };
  return { label: second, domain: parts.slice(-2).join(".") };
}

export function classify(url: string, query: string): SourceKind {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return "other";
  }
  const { label, domain } = registrable(u.hostname);
  if (COMMUNITY.has(domain)) return "community";
  const flat = query.toLowerCase().replace(/[^a-z0-9]/g, "");
  const tld = u.hostname.split(".").at(-1) ?? "";
  if ((label.length >= 4 && flat.includes(label.replace(/[^a-z0-9]/g, ""))) || tld === "gov" || tld === "edu") return "official";
  return "other";
}

function score(url: string, kind: SourceKind): number {
  const base = kind === "official" ? 4 : kind === "other" ? 2 : 0;
  let path = "";
  try {
    path = new URL(url).pathname;
  } catch {}
  return base + (kind !== "community" && PAGE_BONUS.test(path) ? 1 : 0);
}

export function rankHits<T extends { url: string; kind?: SourceKind }>(hits: T[], query: string): (T & { kind: SourceKind })[] {
  return hits
    .map((h, i) => {
      const kind = classify(h.url, query);
      return { hit: { ...h, kind }, i, s: score(h.url, kind) };
    })
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .map((x) => x.hit);
}
