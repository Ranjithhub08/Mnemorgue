import { fmtFull } from "../lib/time.js";

type Kind = "greeting" | "howAreYou" | "thanks" | "bye" | "name" | "capabilities" | "time" | "date" | "day";

const PHRASES: Record<Kind, string[]> = {
  greeting: ["hi", "hii", "hello", "hey", "hey there", "hi there", "hello there", "yo", "hola", "namaste", "good morning", "good afternoon", "good evening"],
  howAreYou: [
    "how are you", "how are you doing", "how do you do", "how is it going", "hows it going", "whats up", "what is up", "sup",
    "how have you been", "are you fine", "are you okay", "how are you today", "hello how are you", "hi how are you", "hey how are you",
  ],
  thanks: ["thanks", "thank you", "thank you so much", "thanks a lot", "thanks so much", "thank you very much", "many thanks", "thx", "thank u", "cheers", "much appreciated"],
  bye: ["bye", "goodbye", "good bye", "bye bye", "see you", "see you later", "see you soon", "talk to you later", "catch you later", "take care", "good night"],
  name: [
    "what is your name", "whats your name", "who are you", "your name", "tell me your name", "may i know your name", "what should i call you",
    "introduce yourself", "tell me about yourself", "what are you", "who am i talking to",
  ],
  capabilities: [
    "what can you do", "what do you do", "what is your work", "whats your work", "what is your job", "how can you help me", "how can you help",
    "can you help me", "help", "help me", "what are your features", "how do you work", "how do i use you", "what can i ask you", "what are you doing",
  ],
  time: [
    "what time is it", "what is the time", "whats the time", "current time", "time now", "tell me the time", "what is the time now",
    "what is the current time", "whats the time now", "time please", "can you tell me the time", "do you know the time", "what time is it now", "the time", "time",
  ],
  date: [
    "what is the date", "whats the date", "what is the date today", "whats the date today", "todays date", "what is todays date",
    "whats todays date", "what date is it", "what date is today", "tell me the date", "current date", "date today", "date",
  ],
  day: ["what day is it", "what day is today", "which day is today", "what day is it today", "what is today", "whats today", "which day is it", "today is which day", "day today"],
};

const TABLE = new Map<string, Kind>();
for (const [kind, phrases] of Object.entries(PHRASES) as [Kind, string[]][]) for (const p of phrases) TABLE.set(p, kind);

const NAMES = new Set(["mnemorgue", "mnemo"]);
const LEADING = new Set(["hey", "ok", "okay", "oh", "so", "um", "well"]);
const TRAILING = [/ right now$/, / please$/, / now$/, / today$/];
const MAX_LENGTH = 60;

export function normalizeTalk(text: string): string {
  const cleaned = text
    .toLowerCase()
    .replace(/['’`]/g, "")
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ")
    .trim();
  return cleaned
    .split(" ")
    .filter((w) => w && !NAMES.has(w))
    .join(" ");
}

function lookup(norm: string): Kind | undefined {
  const direct = TABLE.get(norm);
  if (direct) return direct;
  const words = norm.split(" ");
  let skip = 0;
  while (skip < words.length - 1 && LEADING.has(words[skip] as string)) {
    skip++;
    const rest = TABLE.get(words.slice(skip).join(" "));
    if (rest) return rest;
  }
  for (const tail of TRAILING) {
    const trimmed = norm.replace(tail, "");
    if (trimmed !== norm && TABLE.has(trimmed)) return TABLE.get(trimmed);
  }
  return undefined;
}

function clock(now: Date, tz: string): string {
  return new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit" }).format(now);
}

export function smallTalk(text: string, now: Date, tz: string): string | undefined {
  const norm = normalizeTalk(text);
  if (!norm || norm.length > MAX_LENGTH) return undefined;
  const kind = lookup(norm);
  if (!kind) return undefined;
  const ms = now.getTime();
  switch (kind) {
    case "greeting":
      return "Hello! I'm Mnemorgue. Ask me anything. I search the web for things that change, and I remember our earlier conversations.";
    case "howAreYou":
      return "I'm doing well, thanks for asking. What would you like to look up, or revisit from an earlier chat?";
    case "thanks":
      return "You're welcome. Ask again whenever you like.";
    case "bye":
      return "Goodbye. Our conversations stay saved, so you can pick up where you left off.";
    case "name":
      return "I'm Mnemorgue, a chat assistant with web search and a memory of our earlier conversations.";
    case "capabilities":
      return 'I answer questions and search the web for anything that can change, like prices, versions and news. I also keep our past chats, so you can ask "what did I ask you on 3 November?" or "is that answer still correct today?" and I will check.';
    case "time":
      return `It's ${clock(now, tz)} (${tz}).`;
    case "date":
      return `Today is ${fmtFull(ms, tz)}.`;
    case "day":
      return `Today is ${new Intl.DateTimeFormat("en-GB", { timeZone: tz, weekday: "long" }).format(now)}.`;
  }
}
