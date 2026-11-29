import { test } from "node:test";
import assert from "node:assert/strict";
import { loadConfig } from "../src/config.js";
import { createApp } from "../src/http/app.js";
import type { Runtime } from "../src/runtime.js";
import { createSpeaker, MAX_SPEAK_CHARS } from "../src/voice/speak.js";
import { VoiceError } from "../src/voice/transcribe.js";
import { jsonModel, memoryStore, scriptedModel, textReply } from "./helpers.js";

type Split = (text: string, max?: number) => string[];
const { splitForSpeech } = (await import(new URL("../public/js/voice.js", import.meta.url).href)) as { splitForSpeech: Split };

function fakeFetch(res: Response) {
  const calls: { url: string; body: Record<string, unknown> }[] = [];
  const impl = (async (url: string, init: RequestInit) => {
    calls.push({ url, body: JSON.parse(String(init.body)) });
    return res.clone();
  }) as unknown as typeof fetch;
  return { impl, calls };
}

test("the speaker asks Groq for a WAV in the chosen Orpheus voice and caps the text", async () => {
  const { impl, calls } = fakeFetch(new Response(new Uint8Array([82, 73, 70, 70]), { status: 200 }));
  const speak = createSpeaker({ key: "k", model: "canopylabs/orpheus-v1-english", voice: "Troy", fetchImpl: impl });
  const audio = await speak(`Hello   there. ${"x".repeat(400)}`);
  assert.deepEqual([...audio], [82, 73, 70, 70]);
  assert.equal(calls[0]?.url, "https://api.groq.com/openai/v1/audio/speech");
  assert.equal(calls[0]?.body.voice, "troy");
  assert.equal(calls[0]?.body.response_format, "wav");
  assert.equal(String(calls[0]?.body.input).length, MAX_SPEAK_CHARS);
  assert.match(String(calls[0]?.body.input), /^Hello there\./);
});

test("an unknown voice name falls back to hannah", async () => {
  const { impl, calls } = fakeFetch(new Response(new Uint8Array([1]), { status: 200 }));
  await createSpeaker({ key: "k", model: "m", voice: "nobody", fetchImpl: impl })("Hi");
  assert.equal(calls[0]?.body.voice, "hannah");
});

test("speaker errors become clear messages", async () => {
  const make = (res: Response) => createSpeaker({ key: "k", model: "canopylabs/orpheus-v1-english", voice: "hannah", fetchImpl: fakeFetch(res).impl });
  await assert.rejects(make(new Response("{}", { status: 429 }))("Hi"), (e: VoiceError) => e.status === 429);
  const terms = new Response(JSON.stringify({ error: { message: "model terms acceptance required", code: "model_terms_required" } }), { status: 400 });
  await assert.rejects(make(terms)("Hi"), (e: VoiceError) => /Accept the voice model terms/.test(e.message) && e.status === 503);
  await assert.rejects(createSpeaker({ key: "", model: "m", voice: "hannah" })("Hi"), (e: VoiceError) => e.status === 503);
});

test("long replies are split into short sentences-first chunks that each fit the limit", () => {
  const text = "First sentence is short. The second one is a little longer than the first one, with a comma. Third. " + "Another long clause that keeps going and going without any stop ".repeat(6);
  const chunks = splitForSpeech(text);
  assert.equal(chunks[0], "First sentence is short.");
  assert.ok(chunks.length >= 3);
  assert.ok(chunks.every((c) => c.length <= 190));
  assert.equal(chunks.join(" ").replace(/\s+/g, " ").length >= text.replace(/\s+/g, " ").trim().length - 4, true);
  assert.deepEqual(splitForSpeech("Just one."), ["Just one."]);
});

test("the speak route returns audio, validates input and reports a missing voice", async () => {
  const { model } = scriptedModel([textReply("x")]);
  const base: Runtime = {
    cfg: loadConfig({ GROQ_API_KEY: "g", TAVILY_API_KEY: "t" }),
    store: memoryStore(),
    models: { chain: [{ id: "mock", model }], extractor: { id: "x", model: jsonModel({ claims: [] }) } },
    tools: {},
    transcribe: async () => "",
  };
  const app = createApp({ ...base, speak: async () => new Uint8Array([1, 2, 3, 4]) });
  const ok = await app.request("/api/speak", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: "Hello" }) });
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get("content-type"), "audio/wav");
  assert.equal((await ok.arrayBuffer()).byteLength, 4);
  const empty = await app.request("/api/speak", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: " " }) });
  assert.equal(empty.status, 400);
  const failing = createApp({ ...base, speak: async () => Promise.reject(new VoiceError("Accept the voice model terms once", 503)) });
  const bad = await failing.request("/api/speak", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: "Hello" }) });
  assert.equal(bad.status, 503);
  assert.match(((await bad.json()) as { error: string }).error, /Accept the voice/);
  const none = await createApp(base).request("/api/speak", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: "Hello" }) });
  assert.equal(none.status, 503);
});
