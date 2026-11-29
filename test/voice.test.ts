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

test("memo persona uses its own voice", async () => {
  const bodies: Array<{ voice: string; input: string }> = [];
  const speak = createSpeaker({
    key: "k",
    model: "m",
    voice: "hannah",
    memoVoice: "troy",
    fetchImpl: (async (_u: unknown, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)));
      return new Response(new Uint8Array([1]));
    }) as typeof fetch,
  });
  await speak("hello");
  await speak("hello", "memo");
  assert.equal(bodies[0]!.voice, "hannah");
  assert.equal(bodies[0]!.input, "hello");
  assert.equal(bodies[1]!.voice, "troy");
  assert.equal(bodies[1]!.input, "hello");
});

test("sarvam speaks the main voice, groq speaks memo and backs up failures", async () => {
  const { createSarvamSpeaker, withSarvam } = await import("../src/voice/sarvam.js");
  let sent: { speaker: string; text: string; pitch: number } | undefined;
  const ok = createSarvamSpeaker({
    key: "k",
    speaker: "Priya",
    pitch: 0.4,
    fetchImpl: (async (_u: unknown, init: RequestInit) => {
      sent = JSON.parse(String(init.body));
      return new Response(JSON.stringify({ audios: [Buffer.from([9, 8, 7]).toString("base64")] }));
    }) as typeof fetch,
  });
  assert.deepEqual([...(await ok("hi"))], [9, 8, 7]);
  assert.equal(sent?.speaker, "priya");
  assert.equal(sent?.pitch, 0.4);
  const bad = createSarvamSpeaker({ key: "k", speaker: "priya", fetchImpl: (async () => new Response("no", { status: 500 })) as typeof fetch });
  const groq = async () => new Uint8Array([1]);
  const both = withSarvam(groq, bad);
  assert.deepEqual([...(await both("hi"))], [1]);
  assert.deepEqual([...(await withSarvam(groq, ok)("hi", "memo"))], [9, 8, 7]);
  assert.deepEqual([...(await withSarvam(groq, ok, bad)("hi", "memo"))], [1]);
  assert.deepEqual([...(await withSarvam(groq, ok)("hi"))], [9, 8, 7]);
});

test("speech language follows the script and the english voice refuses other scripts", async () => {
  const { speechLang } = await import("../src/voice/lang.js");
  assert.equal(speechLang("hello there"), "en-IN");
  assert.equal(speechLang("नमस्ते, आप कैसे हैं"), "hi-IN");
  assert.equal(speechLang("మీరు ఎలా ఉన్నారు"), "te-IN");
  const speak = createSpeaker({ key: "k", model: "m", voice: "hannah", fetchImpl: (async () => new Response(new Uint8Array([1]))) as typeof fetch });
  await assert.rejects(() => speak("नमस्ते आप कैसे हैं"), /English only/);
  const { createSarvamSpeaker, withSarvam } = await import("../src/voice/sarvam.js");
  let lang = "";
  const sarvam = createSarvamSpeaker({
    key: "k",
    speaker: "priya",
    fetchImpl: (async (_u: unknown, init: RequestInit) => {
      lang = JSON.parse(String(init.body)).language_code;
      return new Response(JSON.stringify({ audios: [Buffer.from([5]).toString("base64")] }));
    }) as typeof fetch,
  });
  const groq = async () => new Uint8Array([1]);
  assert.deepEqual([...(await withSarvam(groq, sarvam)("नमस्ते आप कैसे हैं", "memo"))], [5]);
  assert.equal(lang, "hi-IN");
  assert.deepEqual([...(await withSarvam(groq, sarvam)("hello", "memo"))], [5]);
});

test("sarvam transcriber auto-detects the language and groq backs it up", async () => {
  const { createSarvamTranscriber, withSarvamTranscribe } = await import("../src/voice/sarvam.js");
  let fields: Record<string, string> = {};
  const ok = createSarvamTranscriber({
    key: "k",
    fetchImpl: (async (_u: unknown, init: RequestInit) => {
      const form = init.body as FormData;
      fields = { model: String(form.get("model")), lang: String(form.get("language_code")) };
      return new Response(JSON.stringify({ transcript: "नमस्ते", language_code: "hi-IN" }));
    }) as typeof fetch,
  });
  assert.equal(await ok(new Uint8Array([1]), "audio/webm"), "नमस्ते");
  assert.equal(fields.lang, "unknown");
  const bad = createSarvamTranscriber({ key: "k", fetchImpl: (async () => new Response("no", { status: 500 })) as typeof fetch });
  assert.equal(await withSarvamTranscribe(async () => ({ text: "hello", language: "english" }), ok)(new Uint8Array([1]), "audio/webm"), "hello");
  assert.equal(await withSarvamTranscribe(async () => ({ text: "hello", language: "hindi" }), bad)(new Uint8Array([1]), "audio/webm"), "hello");
  assert.equal(await withSarvamTranscribe(async () => ({ text: "hello", language: "hindi" }), ok)(new Uint8Array([1]), "audio/webm"), "नमस्ते");
});

test("the reply language note names the language the user wrote in", async () => {
  const { replyLanguageNote } = await import("../src/voice/lang.js");
  assert.equal(replyLanguageNote("what is the weather"), "");
  assert.match(replyLanguageNote("आज मौसम कैसा है"), /Hindi/);
  assert.match(replyLanguageNote("ఈ రోజు వాతావరణం ఎలా ఉంది"), /Telugu/);
});

test("the voice gate hears speech even when it starts at once, and ignores short blips", async () => {
  const { createGate } = (await import(new URL("../public/js/voice.js", import.meta.url).href)) as {
    createGate: (o: { silenceMs?: number; idleMs?: number; minVoiceMs?: number }) => { step: (rms: number, now: number) => { action: string | null } };
  };
  const run = (opts: { silenceMs?: number; idleMs?: number; minVoiceMs?: number }, plan: Array<[number, number]>) => {
    const gate = createGate(opts);
    let t = 0;
    for (const [rms, ms] of plan) {
      for (let end = t + ms; t < end; t += 16) {
        const { action } = gate.step(rms, t);
        if (action) return { action, at: t };
      }
    }
    return { action: null, at: t };
  };
  const quietFirst = run({ silenceMs: 1500, idleMs: 9000, minVoiceMs: 500 }, [[0.004, 1000], [0.08, 1200], [0.004, 3000]]);
  assert.equal(quietFirst.action, "silence");
  assert.ok(quietFirst.at > 3600 && quietFirst.at < 4200);
  const talkingAtOnce = run({ silenceMs: 1500, idleMs: 9000, minVoiceMs: 500 }, [[0.07, 1500], [0.004, 3000]]);
  assert.equal(talkingAtOnce.action, "silence");
  const blipOnly = run({ silenceMs: 1500, idleMs: 9000, minVoiceMs: 500 }, [[0.004, 800], [0.1, 200], [0.004, 12000]]);
  assert.equal(blipOnly.action, "idle");
  const nothing = run({ silenceMs: 1500, idleMs: 9000, minVoiceMs: 500 }, [[0.004, 12000]]);
  assert.equal(nothing.action, "idle");
  assert.ok(nothing.at > 8900 && nothing.at < 9300);
});

test("sarvam picks the flash persona for its own language and a normal voice otherwise", async () => {
  const { sarvamVoiceFor, createSarvamSpeaker, withSarvam } = await import("../src/voice/sarvam.js");
  assert.deepEqual(sarvamVoiceFor("priya", "hi-IN"), { model: "bulbul:v3", speaker: "priya" });
  assert.deepEqual(sarvamVoiceFor("nupur_en_kids", "en-IN"), { model: "bulbul:v4-flash", speaker: "nupur_en_kids" });
  assert.deepEqual(sarvamVoiceFor("nupur_en_kids", "hi-IN", "priya"), { model: "bulbul:v3", speaker: "priya" });
  const seen: Array<{ model: string; speaker: string; language_code: string }> = [];
  const spy = (speaker: string) =>
    createSarvamSpeaker({
      key: "k",
      speaker,
      fallbackSpeaker: "priya",
      fetchImpl: (async (_u: unknown, init: RequestInit) => {
        seen.push(JSON.parse(String(init.body)));
        return new Response(JSON.stringify({ audios: [Buffer.from([7]).toString("base64")] }));
      }) as typeof fetch,
    });
  const both = withSarvam(async () => new Uint8Array([1]), spy("priya"), spy("nupur_en_kids"));
  await both("hello there", "memo");
  await both("नमस्ते आप कैसे हैं", "memo");
  await both("hello there");
  assert.deepEqual(seen.map((s) => `${s.model}:${s.speaker}:${s.language_code}`), ["bulbul:v4-flash:nupur_en_kids:en-IN", "bulbul:v3:priya:hi-IN", "bulbul:v3:priya:en-IN"]);
});
