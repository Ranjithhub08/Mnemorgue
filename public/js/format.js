export function host(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

export function shortModel(id) {
  return String(id ?? "").replace(/^openai\//, "");
}

export function seconds(ms) {
  return `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)}s`;
}

const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

export function dayGroup(ts, now = new Date()) {
  const diff = Math.round((startOfDay(now) - startOfDay(new Date(ts))) / 86_400_000);
  if (diff <= 0) return "Today";
  if (diff === 1) return "Yesterday";
  if (diff < 7) return "This week";
  if (diff < 31) return "This month";
  return "Older";
}

export function shortDate(ts) {
  return new Intl.DateTimeFormat(undefined, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(ts));
}

export function shortDay(ts) {
  return new Intl.DateTimeFormat(undefined, { weekday: "short", day: "numeric", month: "short" }).format(new Date(ts));
}

export function longDate(ts) {
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric" }).format(new Date(ts));
}

export function recheckPrompt(ts, text) {
  return `Re-check this from your answer on ${longDate(ts)}: "${text}". Is it still true today? Search for the current status and mark it unchanged, changed or unverifiable.`;
}

export function recheckAnswerPrompt(ts, question) {
  return `On ${longDate(ts)} I asked: "${question}". Is your answer still correct today? Re-check each claim against current sources.`;
}

export function sinceLabel(since) {
  if (!since) return "";
  const t = Date.parse(`${since}T12:00:00`);
  return Number.isNaN(t) ? since : shortDay(t);
}
