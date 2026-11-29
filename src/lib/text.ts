const STOP = new Set(
  "the a an and or of to in on for with is are was were be been it this that what which who how when did do does you your i me my we our about any has have had since then still now today ask asked tell last next from at by as can could should would please yesterday monday tuesday wednesday thursday friday saturday sunday week month ago answer correct changed change update anything there their they them not but all some into over also just more most than too very".split(
    " ",
  ),
);

export function tokens(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length > 2 && !STOP.has(t));
}

export function clip(text: string, max: number): string {
  const flat = text.trim();
  return flat.length > max ? `${flat.slice(0, max).trimEnd()}…` : flat;
}

export function oneLine(text: string, max: number): string {
  return clip(text.replace(/\s+/g, " "), max);
}

export function ftsQuery(words: string[], max = 10): string | null {
  const unique = [...new Set(words)].slice(0, max);
  return unique.length ? unique.map((w) => `"${w}"`).join(" OR ") : null;
}

export function sameUrl(a: string, b: string): boolean {
  const norm = (u: string) => u.replace(/#.*$/, "").replace(/\/+$/, "");
  return norm(a) === norm(b);
}

export function cites(answer: string, url: string): boolean {
  const bare = url.replace(/#.*$/, "").replace(/\/+$/, "");
  return answer.includes(url) || answer.includes(bare);
}
