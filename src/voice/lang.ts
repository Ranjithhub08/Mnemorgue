const SCRIPTS: Array<[RegExp, string]> = [
  [/[ऀ-ॿ]/, "hi-IN"],
  [/[ঀ-৿]/, "bn-IN"],
  [/[਀-੿]/, "pa-IN"],
  [/[઀-૿]/, "gu-IN"],
  [/[଀-୿]/, "od-IN"],
  [/[஀-௿]/, "ta-IN"],
  [/[ఀ-౿]/, "te-IN"],
  [/[ಀ-೿]/, "kn-IN"],
  [/[ഀ-ൿ]/, "ml-IN"],
];

const NAMES: Record<string, string> = {
  "hi-IN": "Hindi (Devanagari script)",
  "bn-IN": "Bengali (Bengali script)",
  "pa-IN": "Punjabi (Gurmukhi script)",
  "gu-IN": "Gujarati (Gujarati script)",
  "od-IN": "Odia (Odia script)",
  "ta-IN": "Tamil (Tamil script)",
  "te-IN": "Telugu (Telugu script)",
  "kn-IN": "Kannada (Kannada script)",
  "ml-IN": "Malayalam (Malayalam script)",
};

export function replyLanguageNote(text: string): string {
  const name = NAMES[speechLang(text)];
  return name ? `\n\n## Language\nThe user wrote in ${name}. Write your whole answer in that language and script, including the explanation and any table headings. You may search in English, but do not answer in English. Keep links, numbers and names as they are.` : "";
}

export function speechLang(text: string): string {
  let best = "en-IN";
  let most = 0;
  for (const [re, code] of SCRIPTS) {
    const hits = text.match(new RegExp(re.source, "g"))?.length ?? 0;
    if (hits > most) {
      most = hits;
      best = code;
    }
  }
  return most >= 2 ? best : "en-IN";
}
