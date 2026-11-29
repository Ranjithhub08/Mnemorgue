# Mnemorgue: design

**Live:** https://mnemorgue.onrender.com/?demo=1 · **Code:** https://github.com/Ranjithhub08/Mnemorgue

## The one idea

The brief: a chat agent with **one tool (web search)** that answers fast, gets things right, and **remembers what you asked and when**.

Most agents "remember" by stuffing old chat into the prompt and hoping the model finds the right part. That fails on exactly the questions a user cares about: *"What did I ask on 3 November? Is that answer still correct?"* A model will confidently guess the day, the content, and whether it changed.

So I split the work:

> **Code does everything that must be exact: dates, retrieval, counting, checking. The model only does what it is good at: planning searches and writing the answer from evidence.**

## One question, end to end

*"What did I ask you on 3 November? Is your answer still correct today?"*

| Step | What happens | Done by |
| --- | --- | --- |
| 1 | "3 November" becomes the calendar day `2026-11-03` in the user's own timezone | `chrono-node` (code) |
| 2 | That day's real exchange is pulled from SQLite: the question, the full answer, the sources | SQL (code) |
| 3 | The answer's checkable claims (e.g. "Obsidian Sync costs about $4 per user per month") are loaded as **hypotheses**, not facts | claim ledger (code) |
| 4 | The model searches the web for each claim | `gpt-oss-120b` + `web_search` |
| 5 | Each claim gets a verdict, `unchanged`, `changed` or `unverifiable`, with an evidence URL. If the URL was not actually retrieved, the verdict is downgraded to `unverifiable` | judge + code check |
| 6 | Every link in the reply is compared with its retrieved snippet and flagged `weak support` or `not retrieved` | citation check (code) |

Ask about a day with no record (*"What did I ask on 5 November?"*) and the prompt receives a **Recall note** saying nothing exists, and forbids reconstructing it. It answers "nothing recorded" instead of inventing something.

## Architecture

```mermaid
flowchart LR
  U[Browser<br/>vanilla JS, SSE] --> H[Hono server]
  H --> A[Agent loop<br/>Vercel AI SDK]
  A --> R[Recall in code<br/>chrono-node + FTS5]
  R --> D[(SQLite<br/>turns, claims, traces)]
  A --> M[Groq gpt-oss-120b<br/>fallback 20b]
  M <-->|max 2 rounds| S[web_search<br/>Tavily, Exa fallback]
  A --> C[Trust checks<br/>citations, injection]
  A --> L[Claim ledger<br/>extract and re-check]
  L --> D
  H --> V[Voice<br/>Sarvam, Groq backup]
```

## Decisions and why

| Decision | Reason | Rejected alternative |
| --- | --- | --- |
| **Memory is a code step, not a second tool** | The brief allows one tool. Code is also testable offline and cannot hallucinate a date. | Memory as a tool: breaks the rule and adds a model round trip |
| **Store full transcripts, retrieve by date first, keywords second** | Questions are date-exact; "what did I ask on the 3rd" must be verbatim | Summaries (drift), vector DB or Mem0 (fuzzy for dates, extra service and key) |
| **Counts, first and last computed in code** | Models miscount | Letting the model count |
| **Verdicts need a retrieved URL** | An unsupported "still true" is worse than "unverifiable" | Trusting the model's verdict |
| **Treat search results as untrusted data** | Snippets that read like instructions to an AI are replaced before the model sees them | Passing results through raw |
| **One batched search tool, 1 to 4 parallel queries, cached 10 min, max 2 rounds** | Fast and cheap on a free tier | Many tools, unbounded loops |
| **Two models with separate quotas** | When the 120b model hits a limit before streaming, the 20b model takes over seamlessly | Single model |
| **Small talk answered by rules, no model call** | Instant, saves quota, never wrong about the time | Everything through the LLM |
| **Plain JS UI, SQLite from Node, no build step** | `npm install && npm run dev` must just work | React and a bundler, an agent framework, Postgres |

## Proof

- **88 automated tests**, offline, no keys needed (`npm test`): date parsing across timezones (including the just-before-midnight IST case), recall, citations, injection filter, rate limiting, voice logic.
- **Evals at a fixed clock** (`npm run eval`), plus `--fixtures` to replay real model runs on saved search results without spending search credits.
- **Every request is traced**: timings, recall matches, searches, citation counts, tokens, shown in a drawer in the UI. A searched answer typically takes about 5 to 7 seconds in my runs, and streams from the first words.
- **Bugs found by using it**, then fixed with a test each: today's chats not recalled; a question about 21 November returning today's chat as if it were that date.

## What is not solved

| Limit | Next step |
| --- | --- |
| Identity is a random browser id, not a login | Real auth |
| Keyword recall misses heavy rewording (date recall is unaffected) | Embedding rerank on top of FTS5 |
| Citation check and injection filter are heuristics | Entailment model, learned filter |
| A small model can miss a claim, and publish dates only approximate "changed" | Stronger extractor on important chats |
| The free Groq tier is about 8K tokens a minute, so context is kept small | Paid tier or token budgeting |
| Memory is one SQLite file, wiped on free hosting restarts | Persistent disk or hosted database |
| Re-checks run only on request | Scheduled re-checks, live evals in CI |

## Memo, the guide robot

Memo is a small robot in the corner of the app. On a first visit it walks in and explains what Mnemorgue does, so a new user (or a reviewer) is never left guessing. Tap it later and you can talk to it out loud.

- **Separate brain, on purpose.** Memo has its own light endpoint (`POST /api/memo`) for small talk, jokes and "how does this app work?". The main agent keeps exactly one tool and one job. For anything needing web search, memory recall or attached files, Memo hands the user to the main chat instead of pretending.
- **Its own voice.** Memo speaks in a child-like voice (Sarvam `nupur_en_kids`), different from the main assistant's voice, so you always know who is talking. Groq and the browser voice are backups, and replies are kept to one or two short sentences.
- **Listening that stops.** Memo calibrates to room noise, waits for you to start speaking, and stops about 1.8 seconds after you finish. If it hears nothing for 9 seconds it ends the session politely.
- **Your language.** It detects the language you spoke and answers in the same one.
- **Optional.** A settings menu controls when Memo appears and whether it talks and listens, and it can be hidden with a swipe.

## Beyond the brief

Voice in and out (Sarvam detects Indian languages and answers in the same language; Groq and the browser voice are backups), file and folder attachments, and a claims ledger with export. All of it reuses the same chat path, so none of it adds a second tool.
