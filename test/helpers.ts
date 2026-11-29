import { MockLanguageModelV4 } from "ai/test";
import { simulateReadableStream } from "ai";
import { openDb } from "../src/memory/db.js";
import { createStore, type Turn } from "../src/memory/store.js";

export const TZ = "Asia/Calcutta";
export const NOW = new Date("2026-11-21T07:50:00Z");

export const memoryStore = () => createStore(openDb(":memory:"));

export function makeTurn(overrides: Omit<Partial<Turn>, "ts"> & { ts: string | number }): Turn {
  const ts = typeof overrides.ts === "string" ? Date.parse(overrides.ts) : overrides.ts;
  return {
    id: overrides.id ?? `t-${ts}-${Math.random().toString(36).slice(2, 7)}`,
    userId: overrides.userId ?? "u1",
    conversationId: overrides.conversationId ?? "old",
    ts,
    question: overrides.question ?? "q",
    answer: overrides.answer ?? "a",
    searches: overrides.searches ?? [],
    sources: overrides.sources ?? [],
  };
}

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 1, text: 1, reasoning: undefined },
};
export const finish = (reason: "stop" | "tool-calls") => ({ type: "finish" as const, finishReason: { unified: reason, raw: undefined }, usage });

export const toolCall = (input: unknown, id = "call1") => [
  { type: "tool-call" as const, toolCallId: id, toolName: "web_search", input: JSON.stringify(input) },
  finish("tool-calls"),
];

export const textReply = (text: string) => [
  { type: "text-start" as const, id: "t" },
  { type: "text-delta" as const, id: "t", delta: text },
  { type: "text-end" as const, id: "t" },
  finish("stop"),
];

export function scriptedModel(steps: unknown[][], chunkDelayInMs: number | null = null) {
  let i = 0;
  const calls: unknown[] = [];
  const model = new MockLanguageModelV4({
    doStream: async (options: unknown) => {
      calls.push(options);
      const chunks = steps[Math.min(i++, steps.length - 1)] as never[];
      return { stream: simulateReadableStream({ chunks, chunkDelayInMs }) };
    },
  });
  return { model, calls };
}

export function failingModel(statusCode: number, message = "boom") {
  return new MockLanguageModelV4({
    doStream: async () => {
      throw Object.assign(new Error(message), { statusCode });
    },
  });
}

export function jsonModel(payload: unknown | ((prompt: string) => unknown)) {
  return new MockLanguageModelV4({
    doGenerate: async (options: unknown) => ({
      content: [{ type: "text" as const, text: JSON.stringify(typeof payload === "function" ? (payload as (p: string) => unknown)(JSON.stringify((options as { prompt: unknown }).prompt)) : payload) }],
      finishReason: { unified: "stop" as const, raw: undefined },
      usage,
      warnings: [],
    }),
  });
}

export function fakeSearchFetch(results: { title: string; url: string; content?: string; published_date?: string }[]) {
  const original = globalThis.fetch;
  const requests: { url: string; body: Record<string, unknown> }[] = [];
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    requests.push({ url: String(url), body: JSON.parse(String(init?.body ?? "{}")) });
    return new Response(JSON.stringify({ results }), { status: 200 });
  }) as typeof fetch;
  return { requests, restore: () => void (globalThis.fetch = original) };
}
