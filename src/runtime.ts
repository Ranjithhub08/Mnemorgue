import path from "node:path";
import { loadConfig, type Config } from "./config.js";
import { openDb } from "./memory/db.js";
import { createStore, type Store } from "./memory/store.js";
import { groqModels, type Models } from "./agent/models.js";
import { createWebSearch, providersFromConfig } from "./tools/search.js";
import type { ToolSet } from "ai";
import { createDetailedTranscriber, type Transcribe } from "./voice/transcribe.js";
import { createSpeaker, type Speak } from "./voice/speak.js";
import { createSarvamSpeaker, createSarvamTranscriber, withSarvam, withSarvamTranscribe } from "./voice/sarvam.js";

export type Runtime = { cfg: Config; store: Store; models: Models; tools: ToolSet; transcribe: Transcribe; speak?: Speak };

export function createRuntime(cfg: Config = loadConfig()): Runtime {
  const store = createStore(openDb(path.join(cfg.dataDir, "mnemorgue.db")));
  return { cfg, store, models: groqModels(cfg), tools: { web_search: createWebSearch(providersFromConfig(cfg)) }, transcribe: withSarvamTranscribe(createDetailedTranscriber({ key: cfg.groqKey, model: cfg.models.speech }), cfg.sarvamKey ? createSarvamTranscriber({ key: cfg.sarvamKey }) : undefined), speak: withSarvam(createSpeaker({ key: cfg.groqKey, model: cfg.models.voice, voice: cfg.voiceName, memoVoice: cfg.memoVoiceName }), cfg.sarvamKey ? createSarvamSpeaker({ key: cfg.sarvamKey, speaker: cfg.sarvamVoice, pitch: cfg.sarvamPitch, fallbackSpeaker: "priya" }) : undefined, cfg.sarvamKey && cfg.sarvamMemoVoice.toLowerCase() !== "off" ? createSarvamSpeaker({ key: cfg.sarvamKey, speaker: cfg.sarvamMemoVoice, pitch: cfg.sarvamMemoPitch, fallbackSpeaker: cfg.sarvamVoice }) : undefined) };
}
