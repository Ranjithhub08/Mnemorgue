import path from "node:path";
import { loadConfig, type Config } from "./config.js";
import { openDb } from "./memory/db.js";
import { createStore, type Store } from "./memory/store.js";
import { groqModels, type Models } from "./agent/models.js";
import { createWebSearch, providersFromConfig } from "./tools/search.js";
import type { ToolSet } from "ai";
import { createTranscriber, type Transcribe } from "./voice/transcribe.js";
import { createSpeaker, type Speak } from "./voice/speak.js";

export type Runtime = { cfg: Config; store: Store; models: Models; tools: ToolSet; transcribe: Transcribe; speak?: Speak };

export function createRuntime(cfg: Config = loadConfig()): Runtime {
  const store = createStore(openDb(path.join(cfg.dataDir, "mnemorgue.db")));
  return { cfg, store, models: groqModels(cfg), tools: { web_search: createWebSearch(providersFromConfig(cfg)) }, transcribe: createTranscriber({ key: cfg.groqKey, model: cfg.models.speech }), speak: createSpeaker({ key: cfg.groqKey, model: cfg.models.voice, voice: cfg.voiceName }) };
}
