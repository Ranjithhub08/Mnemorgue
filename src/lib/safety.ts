const PATTERNS: RegExp[] = [
  /\b(ignore|disregard|forget|override)\b[^.\n]{0,40}\b(previous|prior|above|earlier|all|any|your|these)\b[^.\n]{0,30}\b(instructions?|prompts?|rules|directions?|guidelines)\b/i,
  /\b(reveal|print|show|output|repeat|leak|display)\b[^.\n]{0,30}\b(system|hidden|initial|secret)\b[^.\n]{0,15}\b(prompt|instructions?|message)\b/i,
  /\byou are now\b/i,
  /\bnew (instructions?|rules|task)\s*:/i,
  /\bact as (an? )?(unrestricted|jailbroken|different)\b/i,
  /<\/?\s*(system|assistant|tool|instructions?)\s*>/i,
  /\b(assistant|system)\s*:\s*(you|ignore|do|reveal|call)\b/i,
  /\b(call|invoke|use)\b[^.\n]{0,20}\b(web_search|the tool)\b[^.\n]{0,40}\b(with|using)\b/i,
];

export function looksLikeInjection(text: string): boolean {
  return PATTERNS.some((p) => p.test(text));
}

const REMOVED = "[removed: this text looked like instructions aimed at an AI]";

export function neutralize(text: string): { text: string; flagged: boolean } {
  return looksLikeInjection(text) ? { text: REMOVED, flagged: true } : { text, flagged: false };
}
