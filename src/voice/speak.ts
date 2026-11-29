import { VoiceError } from "./transcribe.js";
import { speechLang } from "./lang.js";

const ENDPOINT = "https://api.groq.com/openai/v1/audio/speech";
export const MAX_SPEAK_CHARS = 200;
export const VOICES = ["autumn", "diana", "hannah", "austin", "daniel", "troy"];

export type Persona = "memo";
export type Speak = (text: string, persona?: Persona) => Promise<Uint8Array>;

export function createSpeaker(opts: { key: string; model: string; voice: string; memoVoice?: string; fetchImpl?: typeof fetch }): Speak {
  const send = opts.fetchImpl ?? fetch;
  const voice = VOICES.includes(opts.voice.toLowerCase()) ? opts.voice.toLowerCase() : "hannah";
  const kid = VOICES.includes((opts.memoVoice ?? "").toLowerCase()) ? (opts.memoVoice as string).toLowerCase() : "autumn";
  return async (text, persona) => {
    if (!opts.key) throw new VoiceError("Voice output needs GROQ_API_KEY.", 503);
    const clean = text.replace(/\s+/g, " ").trim().slice(0, MAX_SPEAK_CHARS);
    const input = clean;
    if (!input) throw new VoiceError("Nothing to say.", 400);
    if (speechLang(input) !== "en-IN") throw new VoiceError("This voice speaks English only.", 422);
    let res: Response;
    try {
      res = await send(ENDPOINT, {
        method: "POST",
        headers: { authorization: `Bearer ${opts.key}`, "content-type": "application/json" },
        body: JSON.stringify({ model: opts.model, voice: persona === "memo" ? kid : voice, input, response_format: "wav" }),
        signal: AbortSignal.timeout(20000),
      });
    } catch {
      throw new VoiceError("Could not reach the voice service.", 502);
    }
    if (res.status === 429) throw new VoiceError("The voice is rate limited. Wait a minute.", 429);
    if (res.status === 401 || res.status === 403) throw new VoiceError("Groq rejected the API key.", 502);
    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as { error?: { message?: string; code?: string } } | null;
      const code = body?.error?.code ?? "";
      if (/terms/i.test(code) || /terms/i.test(body?.error?.message ?? "")) {
        throw new VoiceError(`Accept the voice model terms once at console.groq.com/playground?model=${opts.model}`, 503);
      }
      throw new VoiceError("The voice service failed.", 502);
    }
    return new Uint8Array(await res.arrayBuffer());
  };
}
