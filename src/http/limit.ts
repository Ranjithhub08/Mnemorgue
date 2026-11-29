export type Limit = { ok: true } | { ok: false; retryAfter: number };

export function createLimiter(opts: { perMinute: number; perDay: number }) {
  const minute = new Map<string, number[]>();
  const day = new Map<string, number[]>();
  const trim = (list: number[], now: number, span: number) => {
    while (list.length && now - (list[0] as number) >= span) list.shift();
  };
  return (key: string, now: number = Date.now()): Limit => {
    const m = minute.get(key) ?? [];
    const d = day.get(key) ?? [];
    trim(m, now, 60_000);
    trim(d, now, 86_400_000);
    if (opts.perMinute > 0 && m.length >= opts.perMinute) return { ok: false, retryAfter: Math.ceil((60_000 - (now - (m[0] as number))) / 1000) };
    if (opts.perDay > 0 && d.length >= opts.perDay) return { ok: false, retryAfter: Math.ceil((86_400_000 - (now - (d[0] as number))) / 1000) };
    m.push(now);
    d.push(now);
    minute.set(key, m);
    day.set(key, d);
    if (minute.size > 5000) for (const [k, v] of minute) if (!v.length || now - (v.at(-1) as number) > 60_000) minute.delete(k);
    return { ok: true };
  };
}

export function clientKey(forwardedFor: string | undefined, realIp: string | undefined): string {
  const first = forwardedFor?.split(",")[0]?.trim();
  return first || realIp?.trim() || "local";
}
