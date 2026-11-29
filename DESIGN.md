# Mnemorgue: design

> One page. What I built, why I built it this way, what I rejected, and where it still breaks.

## The problem

The brief asks for a chat agent with **one tool (web search)** that can **answer fast, get things right, and remember what you asked and when**.

The hard part is not searching. It is questions like *"What did I ask you last Tuesday, and is your answer still correct?"* Those need three things: which day "last Tuesday" means, what was really said that day, and a fresh check against the web. A model alone guesses at all three.

## The idea

**Do the exact parts in code. Let the model do the language parts.**

| Job | Who does it | Why |
| --- | --- | --- |
| Work out which day "last Tuesday" is | Code (`chrono-node`, user's timezone) | Dates must be exact |
| Find what was said that day | Code (SQLite + FTS5) | Transcripts, not summaries, so nothing drifts |
| Count, first, last ("how many times did I ask...") | Code | Models miscount |
| Decide what to search and write the answer | Model (Groq `gpt-oss-120b`) | This is what models are good at |
| Check the answer against sources | Code + small model | Trust but verify |

## How a question flows

```mermaid
flowchart LR
  Q[Question] --> T{Small talk<br/>or time?}
  T -->|yes| R[Rules and clock<br/>no model call]
  T -->|no| M[Recall by date<br/>and keywords]
  M --> P[Prompt: date, zone,<br/>memory, file excerpts]
  P --> L[Model]
  L <-->|up to 2 rounds| S[web_search<br/>1 to 4 queries]
  L --> A[Streamed answer]
  A --> C[Check each link<br/>against its snippet]
  C --> K[Log claims<br/>save to SQLite]
```

1. **Time first.** Each request carries the browser's timezone, and the prompt states the exact date and time. "Hi", "thanks" and "what time is it?" are answered by rules with no model call, which is faster and never wrong about the date.
2. **Recall is code, not a tool.** The brief allows one tool, so memory is a step before the model runs. A day with no record produces a "Recall note", and the prompt forbids inventing what was said.
3. **One search tool, batched.** `web_search` takes 1 to 4 queries in parallel, with `since` and `topic`. Tavily is primary and Exa is the fallback. Results are cached for 10 minutes, deduplicated, and ranked official, other, community. If a dated query finds nothing, it retries without the date and says so.
4. **Two models, two quotas.** `gpt-oss-120b` answers; `gpt-oss-20b` takes over if the first hits a limit before any text streams.
5. **Claim ledger.** After each answer, a small model logs up to six checkable claims. On "is that still true?", each claim is re-searched and gets a verdict: `unchanged`, `changed` or `unverifiable`, with an evidence URL that was really retrieved.
6. **Trust checks in code.** Each cited link is compared with the snippet it came from (numbers must match, words must overlap) and flagged `weak support` or `not retrieved`. Search results that read like instructions to the AI are replaced before the model sees them.
7. **Trace.** Every request stores timings, recall matches, searches, citation counts and tokens, shown in a UI drawer.
8. **Voice.** A thin layer on the same path: speech becomes text (Sarvam, which detects Indian languages, with Groq Whisper as backup), the normal chat runs, and the reply is spoken sentence by sentence while it streams, in the user's language. Memo, a small guide robot, uses its own voice.

## Decisions I rejected

| Option | Why not |
| --- | --- |
| Vector database or Mem0 | Questions are date-exact and embeddings are fuzzy. It also adds a service and a key. FTS5 is enough. |
| Memory as a second tool | Breaks the one-tool rule and costs an extra model round trip. |
| Summaries instead of transcripts | Summaries drift, and "what did I ask on the 3rd" must be exact. |
| Copying Scira | AGPL, 20+ tools, Postgres and auth. I took ideas (dedupe, date-filter fallback, step cap) and wrote my own. |
| Agent framework or React build | One tool and one loop need neither, and a build step puts `npm install && npm run dev` at risk. |

## Where it still breaks

- No real login: the user id is a random browser id.
- FTS5 is keyword search, so a heavily reworded question can miss. Date recall is not affected.
- The injection filter and citation check are simple heuristics. They catch obvious cases only.
- A small model can miss a claim, and publish dates only approximate "changed".
- The free Groq tier allows about 8K tokens a minute, so context is kept small.
- Memory is a local SQLite file. A host that wipes disk on restart also wipes memory.

## With another week

1. Embedding rerank on top of FTS5 for reworded recall.
2. A proper entailment model for the citation check.
3. Live evals in CI (`--fixtures` already runs without search credits).
4. Scheduled re-checks and per-user login.
