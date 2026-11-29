# Mnemorgue: design

A chat agent with exactly one tool, `web_search`. It remembers every exchange with its date and re-checks what it told you against the live web.

## How it works

1. **Time first.** Each request carries the browser's timezone; the prompt states the current date, time and zone. Exact-match small talk ("hi", "thanks", "what time is it?") is answered by rules and the clock with no model call, saves free-tier quota and is never wrong about the date; anything longer or different goes to the agent.
2. **Recall is code, not a tool.** The brief allows one tool, so memory is a deterministic pre-step. `chrono-node` turns "on Monday", "3 November", "last Tuesday" into calendar days in the user's timezone. SQLite (`node:sqlite`) returns those days' exchanges plus FTS5 keyword matches (bm25, two shared terms minimum). Up to three go into the prompt verbatim with their claims, plus a compact ledger of the last twelve. A day with no record produces a "Recall note", and the prompt forbids reconstructing what was said. Counts, first and last are computed in code and handed over as "Memory facts", because models miscount.
3. **One batched search tool.** `web_search` takes 1 to 4 parallel queries, each with `since` and `topic`. Tavily is primary, Exa an optional fallback. Results are cached 10 minutes, deduplicated, and ranked official, other, community. A dated query that finds nothing retries undated and says so. At most two tool rounds.
4. **Models.** Groq via the Vercel AI SDK: `gpt-oss-120b`, falling back to `gpt-oss-20b` on a rate limit or tool failure before any text streamed (limits are per model, so the fallback has its own quota).
5. **Claim ledger and verdicts.** After the answer, a small model logs up to six checkable claims (source URL must be one actually retrieved). Near-duplicates are dropped; a changed number is kept. On "is that still true?", recalled claims go in as hypotheses and each gets `unchanged`, `changed` or `unverifiable` with an evidence URL that must have been retrieved, else it degrades to `unverifiable`. Every re-check is appended to the claim's history.
6. **Trust checks in code.** Each cited link is compared with its retrieved snippet (numbers must match, words must overlap) and flagged `weak support` or `not retrieved`. Snippets that read like instructions to an AI are replaced before the model sees them.
7. **Trace and voice.** Each request stores timings, recall matches, attempts, searches, citation counts and tokens, shown in a UI drawer. Voice is a thin layer: the browser records, `/api/transcribe` returns text (Groq Whisper, or Sarvam when its key is set, which also detects Indian languages), the text takes the normal chat path, and the reply is spoken sentence by sentence while it streams, in the user's language (Sarvam, Groq Orpheus as backup, then the browser voice). Memo, the small guide character, uses its own voice and the same path. Attachments are not a second tool: PDFs, files and folders are extracted on the server, stored per chat, and for each question the best-matching 12K characters go into the prompt as untrusted data.

## Why this shape

The hard part of the test questions is knowing which day the user means and what was actually said then, not retrieval. Doing that in code makes it testable offline and hard to hallucinate. The model only plans searches and writes evidence-based answers.

## Considered and rejected

- **Vector database or Mem0.** Questions are date-exact, where embeddings are fuzzy; it adds a service and a key. FTS5 is enough here.
- **Memory as a second tool.** Breaks the one-tool rule and costs a model round trip.
- **Copying Scira.** It is AGPL with 20+ tools, Postgres and auth. I took ideas (dedupe, date-filter fallback, step cap) and wrote my own.
- **Summaries instead of transcripts.** They drift, and "what did I ask on the 3rd" must be exact.
- **An agent framework or React build.** One tool and one loop need neither, and a build step risks `npm install && npm run dev`.

## Known limits

- The user id is a random browser id with no authentication.
- FTS5 is keyword search, so heavy paraphrase can be missed (date recall is unaffected).
- The injection filter is a heuristic and the citation check is lexical; they catch blatant cases only.
- A small model can miss claims, and publish dates only approximate "changed".
- Free-tier Groq allows about 8K tokens a minute, so context is kept small. Voice needs a Groq key (Sarvam optional) and microphone access.

## With another week

- Embedding rerank on top of FTS5 for paraphrased recall.
- An entailment model for the citation check and a learned injection filter.
- Live evals in CI (`--fixtures` already runs them without search credits).
- Scheduled re-checks and per-user auth.
