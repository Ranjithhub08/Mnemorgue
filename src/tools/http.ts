export class SearchError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
  }
}

export async function postJson<T>(url: string, headers: Record<string, string>, body: unknown, label: string): Promise<T> {
  let last = new SearchError(`${label} failed`);
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json", ...headers },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(12_000),
      });
      if (res.ok) return (await res.json()) as T;
      last = new SearchError(`${label} returned ${res.status}`, res.status);
      if (res.status === 401 || res.status === 403) last = new SearchError(`${label} rejected the API key`, res.status);
      if (res.status < 500 && res.status !== 429) break;
    } catch (e) {
      last = new SearchError(`${label} unreachable: ${e instanceof Error ? e.message : String(e)}`);
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  throw last;
}
