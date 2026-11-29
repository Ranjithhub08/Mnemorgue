export type Config = ReturnType<typeof loadConfig>;

function positive(value: string | undefined, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env) {
  return {
    port: positive(env.PORT, 3000),
    dataDir: env.DATA_DIR || "data",
    rateLimitPerMin: Math.max(0, Math.floor(Number(env.RATE_LIMIT_PER_MIN) || 0)),
    rateLimitPerDay: Math.max(0, Math.floor(Number(env.RATE_LIMIT_PER_DAY) || 0)),
    groqKey: env.GROQ_API_KEY ?? "",
    tavilyKey: env.TAVILY_API_KEY ?? "",
    exaKey: env.EXA_API_KEY ?? "",
    sarvamKey: env.SARVAM_API_KEY ?? "",
    sarvamVoice: env.SARVAM_VOICE || "priya",
    sarvamMemoVoice: env.SARVAM_MEMO_VOICE || "nupur_en_kids",
    sarvamMemoPitch: Math.min(0.5, Math.max(-0.5, Number.isFinite(Number(env.SARVAM_MEMO_PITCH)) && env.SARVAM_MEMO_PITCH ? Number(env.SARVAM_MEMO_PITCH) : 0)),
    sarvamPitch: Math.min(0.5, Math.max(-0.5, Number.isFinite(Number(env.SARVAM_PITCH)) && env.SARVAM_PITCH ? Number(env.SARVAM_PITCH) : 0)),
    models: {
      primary: env.MODEL || "openai/gpt-oss-120b",
      fallback: env.FALLBACK_MODEL || "openai/gpt-oss-20b",
      extractor: env.EXTRACTOR_MODEL || "openai/gpt-oss-20b",
      speech: env.SPEECH_MODEL || "whisper-large-v3-turbo",
      voice: env.TTS_MODEL || "canopylabs/orpheus-v1-english",
    },
    voiceName: env.TTS_VOICE || "hannah",
    memoVoiceName: env.MEMO_VOICE || "autumn",
    allowTimeTravel: env.ALLOW_TIME_TRAVEL === "1",
  };
}

export function missingKeys(cfg: Config): string[] {
  const missing: string[] = [];
  if (!cfg.groqKey) missing.push("GROQ_API_KEY");
  if (!cfg.tavilyKey && !cfg.exaKey) missing.push("TAVILY_API_KEY");
  return missing;
}
