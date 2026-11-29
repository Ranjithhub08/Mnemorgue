import { createGroq } from "@ai-sdk/groq";
import type { LanguageModel } from "ai";
import type { Config } from "../config.js";

export type ProviderOptions = Record<string, Record<string, string>>;
export type ModelEntry = { id: string; model: LanguageModel; providerOptions?: ProviderOptions };
export type Models = { chain: ModelEntry[]; extractor?: ModelEntry };

export function groqModels(cfg: Config): Models {
  if (!cfg.groqKey) return { chain: [] };
  const groq = createGroq({ apiKey: cfg.groqKey });
  const entry = (id: string): ModelEntry => ({
    id,
    model: groq(id),
    providerOptions: id.startsWith("openai/gpt-oss") ? { groq: { reasoningEffort: "low" } } : undefined,
  });
  const ids = [cfg.models.primary, cfg.models.fallback].filter((id, i, all) => id && all.indexOf(id) === i);
  return { chain: ids.map(entry), extractor: entry(cfg.models.extractor) };
}
