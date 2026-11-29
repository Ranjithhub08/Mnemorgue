const ENDPOINT = "https://api.groq.com/openai/v1/audio/transcriptions";
const FILLERS = new Set(["you", "thank you", "thanks for watching", "bye", "uh", "um", "hmm", "mm", "okay", "ok", "so", "the", "yeah"]);

export class VoiceError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export type Transcribe = (audio: Uint8Array, mime: string) => Promise<string>;

export function audioExt(mime: string): string {
  const m = mime.toLowerCase();
  if (m.includes("webm")) return "webm";
  if (m.includes("ogg")) return "ogg";
  if (m.includes("mp4") || m.includes("m4a") || m.includes("aac")) return "m4a";
  if (m.includes("wav")) return "wav";
  if (m.includes("mpeg") || m.includes("mp3")) return "mp3";
  return "webm";
}

export function cleanTranscript(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return FILLERS.has(flat.toLowerCase().replace(/[.!?,\s]+$/g, "")) ? "" : flat;
}

export type Heard = { text: string; language: string };
export type TranscribeDetailed = (audio: Uint8Array, mime: string) => Promise<Heard>;

export function createTranscriber(opts: { key: string; model: string; fetchImpl?: typeof fetch }): Transcribe {
  const detailed = createDetailedTranscriber(opts);
  return async (audio, mime) => (await detailed(audio, mime)).text;
}

export function createDetailedTranscriber(opts: { key: string; model: string; fetchImpl?: typeof fetch }): TranscribeDetailed {
  const send = opts.fetchImpl ?? fetch;
  return async (audio, mime) => {
    if (!opts.key) throw new VoiceError("Voice input needs GROQ_API_KEY.", 503);
    const form = new FormData();
    form.set("model", opts.model);
    form.set("response_format", "verbose_json");
    form.set("temperature", "0");
    form.set("file", new Blob([audio as BlobPart], { type: mime || "audio/webm" }), `speech.${audioExt(mime)}`);
    let res: Response;
    try {
      res = await send(ENDPOINT, { method: "POST", headers: { authorization: `Bearer ${opts.key}` }, body: form, signal: AbortSignal.timeout(15000) });
    } catch {
      throw new VoiceError("Could not reach the speech service. Try again.", 502);
    }
    if (res.status === 429) throw new VoiceError("Voice is rate limited. Wait a minute and try again.", 429);
    if (res.status === 401 || res.status === 403) throw new VoiceError("Groq rejected the API key.", 502);
    if (!res.ok) throw new VoiceError("The speech service failed. Try again.", 502);
    const data = (await res.json().catch(() => null)) as { text?: unknown; language?: unknown } | null;
    return { text: typeof data?.text === "string" ? cleanTranscript(data.text) : "", language: typeof data?.language === "string" ? data.language.toLowerCase() : "" };
  };
}
