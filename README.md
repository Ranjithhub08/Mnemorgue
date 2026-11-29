<div align="center">

<img src="docs/logo.svg" width="84" alt="Mnemorgue" />

# Mnemorgue

**A chat agent with one tool, web search, that remembers what you asked and when, and re-checks what it told you against the live web.**

![Node](https://img.shields.io/badge/Node-22.13%2B-339933?logo=nodedotjs&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-server-3178C6?logo=typescript&logoColor=white)
![JavaScript](https://img.shields.io/badge/JavaScript-ES%20modules-F7DF1E?logo=javascript&logoColor=black)
![SQLite](https://img.shields.io/badge/SQLite-FTS5-003B57?logo=sqlite&logoColor=white)
![Hono](https://img.shields.io/badge/Hono-API-E36002?logo=hono&logoColor=white)
![Groq](https://img.shields.io/badge/Groq-gpt--oss-F55036)
![Tavily](https://img.shields.io/badge/Search-Tavily-4F46E5)
![Sarvam](https://img.shields.io/badge/Voice-Sarvam%20AI-0EA5E9)
![Render](https://img.shields.io/badge/Deploy-Render-46E3B7?logo=render&logoColor=black)

**Live demo: https://mnemorgue.onrender.com/?demo=1**

[Quick start](#-quick-start) · [Architecture](#-architecture) · [Workflow](#-how-one-question-flows) · [Tech stack](#-tech-stack) · [API keys](#-api-keys) · [Design notes](DESIGN.md)

</div>

---

## What it does

| | |
| --- | --- |
| **Answers fast** | Streams the answer as it is written. Small talk and "what time is it?" skip the model entirely. |
| **Gets things right** | Every link is checked against the snippet it came from. Weak or unretrieved citations are flagged. |
| **Remembers what you asked and when** | "What did I ask on 3 November?" is answered from a dated SQLite record, not guessed. A day with no record says so. |
| **Re-checks itself** | Every checkable claim is logged. Press **Re-check** to get `unchanged`, `changed` or `unverifiable`, with evidence. |
| **Speaks your language** | Talk to it by voice. It detects Indian languages and answers in the same language and script. |
| **Has a guide** | **Memo**, a small robot, explains the app and chats in its own kid-like voice. |

## ⚡ Quick start

Needs Node 22.13 or newer (24 recommended).

```bash
git clone https://github.com/Ranjithhub08/Mnemorgue.git
cd Mnemorgue
npm install
cp .env.example .env
npm run dev
```

Put your keys in `.env`, then open **http://localhost:3000**. Restart after changing keys.

## 🏗 Architecture

```mermaid
flowchart LR
  subgraph Browser["Browser (vanilla JS, no build step)"]
    UI["Chat UI<br/>marked + DOMPurify"]
    MIC["Mic recorder<br/>level gate"]
    SPK["Live speaker<br/>streams audio"]
    MEMO["Memo guide"]
  end

  subgraph Server["Node server (TypeScript + Hono)"]
    API["HTTP routes<br/>SSE streaming"]
    AGENT["Agent loop<br/>Vercel AI SDK"]
    RECALL["Recall<br/>chrono-node + FTS5"]
    TOOL["web_search tool<br/>cache, dedupe, rank"]
    CHECK["Trust checks<br/>citations, injection filter"]
    CLAIMS["Claim ledger<br/>extractor + verdict judge"]
    VOICE["Voice layer<br/>STT + TTS"]
  end

  DB[("SQLite<br/>node:sqlite + FTS5")]

  subgraph External["External APIs"]
    GROQ["Groq<br/>gpt-oss-120b / 20b<br/>Whisper, Orpheus"]
    TAVILY["Tavily search"]
    EXA["Exa search (fallback)"]
    SARVAM["Sarvam AI<br/>speech-to-text, text-to-speech"]
  end

  UI -->|"/api/chat"| API
  MIC -->|"/api/transcribe"| API
  SPK -->|"/api/speak"| API
  MEMO -->|"/api/memo"| API
  API --> AGENT
  AGENT --> RECALL --> DB
  AGENT --> TOOL
  AGENT --> CHECK
  AGENT --> CLAIMS --> DB
  AGENT --> GROQ
  TOOL --> TAVILY
  TOOL -.fallback.-> EXA
  API --> VOICE
  VOICE --> SARVAM
  VOICE -.backup.-> GROQ
```

**In one line:** the browser talks to a small Hono server; the server plans with Groq models, searches the web with one tool, and keeps every exchange and claim in a local SQLite file.

## 🔄 How one question flows

```mermaid
flowchart TD
  A["You ask a question<br/>(typed or spoken)"] --> V{"Voice?"}
  V -->|yes| STT["Speech to text<br/>Sarvam auto-detects language<br/>Whisper as backup"]
  V -->|no| B
  STT --> B{"Plain small talk<br/>or time question?"}
  B -->|yes| R1["Answer by rules and the clock<br/>no model call"]
  B -->|no| C["Recall in code<br/>chrono-node reads the day<br/>FTS5 finds keyword matches"]
  C --> D["Build the prompt<br/>current date and zone<br/>recalled exchanges<br/>memory facts<br/>attached file excerpts"]
  D --> E["Groq gpt-oss-120b<br/>falls back to 20b on a limit"]
  E --> F{"Needs the web?"}
  F -->|yes| G["web_search: 1 to 4 parallel queries<br/>Tavily, Exa fallback<br/>cached, deduped, ranked"]
  G --> E
  F -->|no| H
  E --> H["Stream the answer"]
  H --> I["Trust checks<br/>link vs snippet<br/>flag weak support"]
  I --> J["Extract up to 6 claims<br/>save exchange and claims to SQLite"]
  J --> K["Trace saved<br/>timings, tokens, searches"]
  H --> S["Speak while streaming<br/>Sarvam voice, Groq backup<br/>same language as you"]
  R1 --> J
```

## 🧰 Tech stack

| Layer | What we use | Why |
| --- | --- | --- |
| **Language (server)** | TypeScript on Node 22+ | Typed code, runs with `tsx`, no compile step in dev |
| **Language (UI)** | JavaScript ES modules, CSS | No React and no build step, so `npm install && npm run dev` just works |
| **Web framework** | Hono + `@hono/node-server` | Small, fast, built-in streaming |
| **Streaming** | Server-Sent Events | Text appears as it is written |
| **LLM runtime** | Vercel AI SDK (`ai`, `@ai-sdk/groq`) | One loop for tools, streaming and fallback |
| **Models** | Groq: `openai/gpt-oss-120b` (main), `openai/gpt-oss-20b` (fallback and claim extractor) | Fast, free tier, separate quota per model |
| **Search tool** | Tavily (primary), Exa (optional fallback) | The single tool the agent may call |
| **Memory** | SQLite through `node:sqlite`, FTS5 keyword search | Exact, dated, offline, no extra service |
| **Date parsing** | `chrono-node` | Turns "last Tuesday" into a real calendar day |
| **Files** | `unpdf` for PDFs, excerpt ranking | Attach files or folders to a chat |
| **Safety** | `dompurify`, prompt-injection filter, `zod` validation | Safe rendering and untrusted-data handling |
| **Voice in** | Sarvam `saaras:v4` (auto language), Groq Whisper `whisper-large-v3-turbo` | Indian languages plus English |
| **Voice out** | Sarvam `bulbul` (main `priya`, Memo `nupur_en_kids`), Groq Orpheus, browser voice | Neural voice with two backups |
| **Tests** | Node test runner, deterministic and fixture evals | No network or keys needed for `npm test` |
| **Deploy** | Render (`render.yaml` included) | One-click Blueprint from GitHub, rate limited for public use |

## 🔑 API keys

Copy `.env.example` to `.env` and fill in what you have.

| Key | Required | What it is used for | Get it |
| --- | --- | --- | --- |
| `GROQ_API_KEY` | **Yes** | Chat models, claim extraction, Whisper speech-to-text, Orpheus voice | console.groq.com (free, no card) |
| `TAVILY_API_KEY` | **Yes**, or Exa | The `web_search` tool | tavily.com (free tier) |
| `EXA_API_KEY` | Optional | Fallback search provider | exa.ai |
| `SARVAM_API_KEY` | Optional | Main and Memo voices, Indian-language speech recognition | sarvam.ai |

Without `SARVAM_API_KEY` everything still works: voice falls back to Groq, then to your browser's voice.

<details>
<summary>All settings (all optional, defaults in <code>.env.example</code>)</summary>

| Setting | Default | Meaning |
| --- | --- | --- |
| `MODEL` | `openai/gpt-oss-120b` | Main chat model |
| `FALLBACK_MODEL` | `openai/gpt-oss-20b` | Used when the main model hits a limit |
| `EXTRACTOR_MODEL` | `openai/gpt-oss-20b` | Logs claims and judges re-checks |
| `SPEECH_MODEL` | `whisper-large-v3-turbo` | Speech-to-text on Groq |
| `TTS_MODEL` | `canopylabs/orpheus-v1-english` | Text-to-speech on Groq |
| `TTS_VOICE` | `hannah` | Groq main voice |
| `MEMO_VOICE` | `autumn` | Groq voice for Memo |
| `SARVAM_VOICE` | `priya` | Sarvam main voice |
| `SARVAM_PITCH` | `0` | Pitch, from -0.5 to 0.5 |
| `SARVAM_MEMO_VOICE` | `nupur_en_kids` | Memo's Sarvam voice, `off` uses the Groq voice |
| `SARVAM_MEMO_PITCH` | `0` | Memo's pitch |
| `PORT` | `3000` | Server port |
| `DATA_DIR` | `data` | Where the SQLite file lives |

</details>

## 🧪 Try it

A fresh install has no history. Run `npm run seed` once and refresh to plant three past exchanges, then ask:

- *What did I ask you on 3 November? Is your answer still correct today?*
- *On Monday we shortlisted 5 CRM tools. Has any pricing changed since?*
- *Last Tuesday I asked about Postgres hosting. What did you recommend?*
- *What did I ask you on 5 November?* (nothing is recorded, so it says so)
- *What is the latest stable Node.js version?*

Each reply shows what was recalled and searched, its sources (flagged official, community, weak support or not retrieved) and the claims it logged. **Trace** opens timings and tokens. The **paperclip** attaches files or a folder. **Claims ledger** in the sidebar lists every claim with its re-check history, and supports export and import.

**Voice:** the mic button records one question. **Hold it** for hands-free voice mode, where a full-screen orb listens, thinks, speaks, then listens again until you press Esc. Voice needs microphone access on `localhost` or https.

**Memo** is the small robot in the corner. It explains the app on your first visit, and you can tap it to chat out loud. For web search, memory or files it points you to the main chat.

## 📜 Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Server with reload |
| `npm start` | Server without reload |
| `npm test` | Unit and integration tests, no keys needed |
| `npm run typecheck` | TypeScript check |
| `npm run seed [userId]` | Plant the demo history |
| `npm run eval` | Deterministic recall evals at a fixed clock |
| `npm run eval -- --fixtures` | Real model on recorded search results, no search credits |
| `npm run eval -- --live` | Real agent against Groq and the search API |

## 🗂 Project layout

```
src/
  server.ts        entry point
  config.ts        environment and key checks
  runtime.ts       wires store, models, search and voice
  http/app.ts      routes: chat (SSE), transcribe, speak, memo, claims, traces, documents
  agent/           agent loop, prompt, model chain, citations, small talk, Memo
  memory/          SQLite schema, recall (dates + FTS5), documents, claims, verdicts
  tools/           web_search tool, Tavily and Exa providers, ranking
  voice/           Whisper, Sarvam speech and transcription, language detection
  lib/             time, text and safety helpers
public/            the web UI (ES modules, no build step)
test/  evals/  scripts/
docs/              logo and diagrams
```

Memory lives in `data/mnemorgue.db`. Delete the file to reset.

## ☁️ Deploy on Render

The repo includes a `render.yaml`, so Render can build it from GitHub.

1. In Render, choose **New → Blueprint** and connect `Ranjithhub08/Mnemorgue`.
2. Paste your keys when asked: `GROQ_API_KEY`, `TAVILY_API_KEY`, and optionally `EXA_API_KEY` and `SARVAM_API_KEY`.
3. Deploy. Render runs `npm install`, then `npm start`, and checks `/api/health`.

The public demo is rate limited per visitor (`RATE_LIMIT_PER_MIN` and `RATE_LIMIT_PER_DAY`, both off by default locally), so strangers cannot burn through the free API quotas.

Notes for the free plan: the service sleeps when idle, so the first visit can take about a minute to wake. Its disk is wiped on restart, so memory resets. Open the live URL (https://mnemorgue.onrender.com) with `?demo=1` on the end to load three sample past chats, or attach a persistent disk to keep memory.

---

<div align="center">

Built for the minimi Software Engineering Intern challenge. Read [DESIGN.md](DESIGN.md) for the reasoning behind every choice.

</div>
