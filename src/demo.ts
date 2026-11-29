import { dayBounds, dayKey, lastWeekday } from "./lib/time.js";
import type { Source, Store } from "./memory/store.js";

type Demo = {
  key: string;
  day: (now: Date, tz: string) => string;
  hour: number;
  question: string;
  answer: string;
  searches: string[];
  sources: Source[];
  claims: { text: string; sourceUrl: string | null; confidence: "high" | "medium" | "low" }[];
};

const DEMOS: Demo[] = [
  {
    key: "notes",
    day: (now, tz) => {
      const year = Number(dayKey(now, tz).slice(0, 4));
      const thisYear = `${year}-11-03`;
      return thisYear < dayKey(now, tz) ? thisYear : `${year - 1}-11-03`;
    },
    hour: 10,
    question: "Which note-taking app has the best offline sync for a small team?",
    answer:
      "For a small team that needs reliable offline sync, Obsidian with Obsidian Sync is the safest pick: notes live as local files, so everything works offline and syncs when you reconnect. Obsidian Sync costs about $4 per user per month billed annually. Notion's offline mode is newer and still less dependable for large workspaces.",
    searches: ["best note taking app offline sync team", "Obsidian Sync pricing"],
    sources: [{ title: "Obsidian Sync", url: "https://obsidian.md/sync" }],
    claims: [
      { text: "Obsidian Sync costs about $4 per user per month billed annually", sourceUrl: "https://obsidian.md/sync", confidence: "medium" },
      { text: "Notion's offline mode is less dependable than Obsidian for large workspaces", sourceUrl: null, confidence: "low" },
    ],
  },
  {
    key: "crm",
    day: (now, tz) => lastWeekday(now, tz, 1),
    hour: 11,
    question: "We're a 20-person sales team. Shortlist 5 CRM tools for us.",
    answer:
      "Shortlist for a 20-person sales team:\n\n1. **HubSpot Sales Hub Professional**, about $90 per seat per month.\n2. **Pipedrive Advanced**, about $34 per seat per month.\n3. **Salesforce Sales Cloud Pro Suite**, about $100 per seat per month.\n4. **Zoho CRM Enterprise**, about $40 per seat per month.\n5. **Close Scale**, about $99 per seat per month.\n\nPipedrive and Zoho are the cheapest; HubSpot has the strongest built-in marketing tools.",
    searches: ["best CRM for 20 person sales team pricing", "HubSpot Sales Hub pricing", "Pipedrive pricing"],
    sources: [
      { title: "HubSpot Sales Hub pricing", url: "https://www.hubspot.com/pricing/sales" },
      { title: "Pipedrive pricing", url: "https://www.pipedrive.com/en/pricing" },
    ],
    claims: [
      { text: "HubSpot Sales Hub Professional costs about $90 per seat per month", sourceUrl: "https://www.hubspot.com/pricing/sales", confidence: "medium" },
      { text: "Pipedrive Advanced costs about $34 per seat per month", sourceUrl: "https://www.pipedrive.com/en/pricing", confidence: "medium" },
      { text: "Salesforce Sales Cloud Pro Suite costs about $100 per seat per month", sourceUrl: null, confidence: "low" },
    ],
  },
  {
    key: "postgres",
    day: (now, tz) => lastWeekday(now, tz, 2),
    hour: 16,
    question: "Which managed Postgres hosting should I use for a small SaaS? Compare pricing.",
    answer:
      "For a small SaaS:\n\n- **Supabase Pro**: from $25 per month per project, includes auth and storage.\n- **Neon Launch**: usage-based, about $19 per month to start, with branching and scale-to-zero.\n- **AWS RDS** db.t4g.micro: about $12 per month plus storage, more setup.\n- **Render Postgres** Basic-256mb: about $6 per month.\n\nNeon or Supabase are the easiest starting points.",
    searches: ["managed postgres hosting pricing small SaaS", "Neon pricing", "Supabase pricing"],
    sources: [
      { title: "Supabase pricing", url: "https://supabase.com/pricing" },
      { title: "Neon pricing", url: "https://neon.com/pricing" },
    ],
    claims: [
      { text: "Supabase Pro starts at $25 per month per project", sourceUrl: "https://supabase.com/pricing", confidence: "medium" },
      { text: "Neon Launch plan starts at about $19 per month", sourceUrl: "https://neon.com/pricing", confidence: "medium" },
      { text: "Render Postgres Basic-256mb costs about $6 per month", sourceUrl: null, confidence: "low" },
    ],
  },
];

export function seedDemo(store: Store, userId: string, now: Date, tz: string, newId: () => string): number {
  let added = 0;
  for (const demo of DEMOS) {
    const day = demo.day(now, tz);
    const ts = dayBounds(day, tz).start + demo.hour * 3_600_000 + 20 * 60_000;
    const turn = {
      id: `${userId}-demo-${demo.key}`,
      userId,
      conversationId: `demo-${demo.key}-${userId.slice(0, 40)}`,
      ts,
      question: demo.question,
      answer: demo.answer,
      searches: demo.searches,
      sources: demo.sources,
    };
    if (store.addTurn(turn)) {
      store.addClaims(turn, demo.claims, newId);
      added++;
    }
  }
  return added;
}
