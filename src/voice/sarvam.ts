import { VoiceError, audioExt, cleanTranscript, type Transcribe, type TranscribeDetailed } from "./transcribe.js";
import { MAX_SPEAK_CHARS, type Persona } from "./speak.js";
import { speechLang } from "./lang.js";

const ENDPOINT = "https://api.sarvam.ai/text-to-speech";

export function sarvamVoiceFor(speaker: string, lang: string, fallback = "priya"): { model: string; speaker: string } {
  const parts = speaker.split("_");
  if (parts.length < 3) return { model: "bulbul:v3", speaker };
  if (parts[1] === lang.slice(0, 2)) return { model: "bulbul:v4-flash", speaker };
  return { model: "bulbul:v3", speaker: fallback };
}

export function createSarvamSpeaker(opts: { key: string; speaker: string; pitch?: number; fallbackSpeaker?: string; fetchImpl?: typeof fetch }) {
  const send = opts.fetchImpl ?? fetch;
  const speaker = opts.speaker.trim().toLowerCase() || "priya";
  return async (text: string, _persona?: Persona): Promise<Uint8Array> => {
    const input = text.replace(/\s+/g, " ").trim().slice(0, MAX_SPEAK_CHARS);
    if (!input) throw new VoiceError("Nothing to say.", 400);
    const lang = speechLang(input);
    const voice = sarvamVoiceFor(speaker, lang, opts.fallbackSpeaker);
    let res: Response;
    try {
      res = await send(ENDPOINT, {
        method: "POST",
        headers: { "api-subscription-key": opts.key, "content-type": "application/json" },
        body: JSON.stringify({ text: input, language_code: lang, model: voice.model, speaker: voice.speaker, pitch: opts.pitch ?? 0 }),
        signal: AbortSignal.timeout(20000),
      });
    } catch {
      throw new VoiceError("Could not reach the Sarvam voice service.", 502);
    }
    if (!res.ok) {
      const detail = (await res.text().catch(() => "")).replace(/\s+/g, " ").slice(0, 200);
      throw new VoiceError(`Sarvam returned ${res.status}: ${detail}`, res.status === 429 ? 429 : 502);
    }
    const body = (await res.json().catch(() => null)) as { audios?: unknown } | null;
    const audio = Array.isArray(body?.audios) && typeof body.audios[0] === "string" ? body.audios[0] : "";
    if (!audio) throw new VoiceError("The Sarvam voice returned no audio.", 502);
    return new Uint8Array(Buffer.from(audio, "base64"));
  };
}

export function withSarvam(groq: (text: string, persona?: Persona) => Promise<Uint8Array>, sarvam?: (text: string, persona?: Persona) => Promise<Uint8Array>, memo?: (text: string, persona?: Persona) => Promise<Uint8Array>) {
  const lead = (text: string, persona?: Persona) => (persona === "memo" && speechLang(text) === "en-IN" ? (memo ?? sarvam) : sarvam ?? memo);
  if (!sarvam && !memo) return groq;
  return async (text: string, persona?: Persona) => {
    const first = lead(text, persona);
    if (!first) return groq(text, persona);
    try {
      return await first(text, persona);
    } catch (e) {
      console.warn("[voice] Sarvam failed, using Groq:", e instanceof Error ? e.message : e);
      return groq(text, persona);
    }
  };
}

const STT_ENDPOINT = "https://api.sarvam.ai/speech-to-text";

export function createSarvamTranscriber(opts: { key: string; fetchImpl?: typeof fetch }): Transcribe {
  const send = opts.fetchImpl ?? fetch;
  return async (audio, mime) => {
    const form = new FormData();
    form.set("model", "saaras:v4");
    form.set("mode", "transcribe");
    form.set("language_code", "unknown");
    form.set("file", new Blob([audio as BlobPart], { type: mime || "audio/webm" }), `speech.${audioExt(mime)}`);
    let res: Response;
    try {
      res = await send(STT_ENDPOINT, { method: "POST", headers: { "api-subscription-key": opts.key }, body: form, signal: AbortSignal.timeout(20000) });
    } catch {
      throw new VoiceError("Could not reach the Sarvam speech service.", 502);
    }
    if (!res.ok) {
      const detail = (await res.text().catch(() => "")).replace(/\s+/g, " ").slice(0, 200);
      throw new VoiceError(`Sarvam speech returned ${res.status}: ${detail}`, 502);
    }
    const data = (await res.json().catch(() => null)) as { transcript?: unknown } | null;
    return typeof data?.transcript === "string" ? cleanTranscript(data.transcript) : "";
  };
}

export function withSarvamTranscribe(groq: TranscribeDetailed, sarvam?: Transcribe): Transcribe {
  if (!sarvam) return async (audio, mime) => (await groq(audio, mime)).text;
  return async (audio, mime) => {
    const indian = sarvam(audio, mime);
    indian.catch(() => {});
    const quick = await groq(audio, mime).catch(() => null);
    if (quick?.text && quick.language === "english") return quick.text;
    try {
      return await indian;
    } catch (e) {
      console.warn("[speech] Sarvam failed, using Groq:", e instanceof Error ? e.message : e);
      if (quick) return quick.text;
      throw e;
    }
  };
}
