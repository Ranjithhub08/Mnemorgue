import { serve } from "@hono/node-server";
import { missingKeys } from "./config.js";
import { createApp } from "./http/app.js";
import { createRuntime } from "./runtime.js";

const rt = createRuntime();
const app = createApp(rt);

serve({ fetch: app.fetch, port: rt.cfg.port }, (info) => {
  console.log(`Mnemorgue is running at http://localhost:${info.port}`);
  console.log(rt.cfg.sarvamKey ? `Main voice: Sarvam (${rt.cfg.sarvamVoice}, pitch ${rt.cfg.sarvamPitch}). Memo voice: ${rt.cfg.sarvamMemoVoice.toLowerCase() === "off" ? `Groq (${rt.cfg.memoVoiceName})` : `Sarvam (${rt.cfg.sarvamMemoVoice}, pitch ${rt.cfg.sarvamMemoPitch}), Groq backup`}` : `Main voice: Groq (${rt.cfg.voiceName}). Memo voice: Groq (${rt.cfg.memoVoiceName})`);
  const missing = missingKeys(rt.cfg);
  if (missing.length) console.log(`Missing ${missing.join(", ")}. Copy .env.example to .env and fill them in.`);
});
