# Mnemorgue

A chat agent with exactly one tool, web search. It remembers every conversation with its date, recalls it by day or topic ("last Tuesday I asked about Postgres hosting"), and re-checks what it told you against the live web.

See [DESIGN.md](DESIGN.md) for how it works and why.

## Run it

Needs Node 22.13 or newer (24 recommended).

```bash
npm install
cp .env.example .env
npm run dev
```

Open http://localhost:3000. Edit `.env` first and restart if you change keys.

| Key | Required | Where to get it |
| --- | --- | --- |
| `GROQ_API_KEY` | yes | console.groq.com, free tier, no card |
| `TAVILY_API_KEY` | yes (or `EXA_API_KEY`) | tavily.com, free tier |
| `EXA_API_KEY` | optional | exa.ai, used as a fallback search provider |

`MODEL`, `FALLBACK_MODEL`, `EXTRACTOR_MODEL`, `SPEECH_MODEL`, `TTS_MODEL`, `SARVAM_API_KEY` (optional: gives the main chat and voice mode a Sarvam voice and Indian-language speech recognition with automatic language detection, while Memo keeps its own Groq voice, `SARVAM_VOICE` picks the speaker, default `priya`, `SARVAM_MEMO_VOICE` and `SARVAM_MEMO_PITCH` (Memo's own Sarvam voice, default `nupur_en_kids` on Sarvam's `bulbul:v4-flash`, `off` uses the Groq voice; Groq is the backup), and `SARVAM_PITCH` (-0.5 to 0.5, default 0) shifts the voice up or down; without it Memo uses Groq), `TTS_VOICE` and `MEMO_VOICE` (autumn, diana, hannah, austin, daniel or troy), `PORT` and `DATA_DIR` are optional and have defaults in `.env.example`.

## Try it

A fresh install has no history, so memory questions start working after you have asked a few things. To try them straight away, run `npm run seed` once and refresh: it plants three past exchanges (3 November, last Monday on CRM tools, last Tuesday on Postgres hosting). Then ask:

- What did I ask you on 3 November? Is your answer still correct today?
- On Monday we shortlisted 5 CRM tools. Has any pricing changed since?
- Last Tuesday I asked about Postgres hosting. What did you recommend?
- What did I ask you on 5 November? (nothing is recorded, so it should say so)
- What is the latest stable Node.js version?

Each reply shows what was recalled and searched, its sources (flagged official, community, weak support or not retrieved), and the claims it logged. Press **Re-check** on a claim or an answer to get an unchanged, changed or unverifiable verdict with evidence. **Trace** opens timings and tokens for that request. The mic button records a question with a live level bar, transcribes it with Groq Whisper (same Groq key), and the reply is read aloud in a neural voice (Groq Orpheus, same key; falls back to the best voice your browser has); the speaker button reads every reply. **Hold the mic button** for hands-free voice mode: a full-screen orb listens, thinks, speaks the answer, then listens again until you press Esc or the close button. Voice needs a browser with microphone access, on `localhost` or https. If it cannot work, the mic button stays visible and says why.

The **paperclip** attaches files or a whole folder to the current chat. PDFs, text and code files are read on the server (folders skip `node_modules`, `.git`, `.env` and similar), stored with the chat, and for each question the most relevant excerpts are added to the prompt, so a large folder still fits the free-tier token budget. Ask about them in any later message of that chat. Remove a file with the x on its chip. **Claims ledger** in the sidebar lists every claim with its re-check history and offers delete, export and import (JSON).

## Memo

Memo is a small guide robot in the corner. On the first visit it walks in and explains the app. Tap it afterwards to chat: it has its own light chat brain (`POST /api/memo`) for small talk, jokes and questions about how the app works. For web search, memory recall or attached files it points you to the main chat. The sidebar's Memo guide button sets when Memo appears and whether it talks and listens.

## Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | server with reload |
| `npm start` | server without reload |
| `npm test` | unit and integration tests, no network or keys needed |
| `npm run typecheck` | TypeScript check |
| `npm run seed [userId]` | plant the demo history |
| `npm run eval` | deterministic recall evals at a fixed clock |
| `npm run eval -- --fixtures` | runs the real model against recorded search results, so no Tavily credits are used |
| `npm run eval -- --live` | also runs the real agent against Groq and the search API, and checks searches, `since` dates, citations and missing-memory answers |

## Layout

```
src/
  server.ts          entry point
  config.ts          environment and key checks
  runtime.ts         wires store, models and the search tool
  http/app.ts        routes: chat (SSE), conversations, claims, traces, documents, export/import, memory, demo, health
  agent/             agent loop, system prompt, model chain, event types
  memory/            SQLite schema, store, recall (dates + FTS5), attached documents (PDF reading, excerpt ranking), claim extraction, verdict judge, duplicate filter, export/import
  voice/             Groq Whisper transcription
  tools/             web_search tool, Tavily and Exa providers
  lib/               time and text helpers
public/              the web UI (ES modules, no build step)
test/  evals/  scripts/
```

Memory lives in `data/mnemorgue.db`. Delete the file to reset.
