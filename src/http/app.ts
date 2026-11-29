import { Hono, type Context, type Next } from "hono";
import { bodyLimit } from "hono/body-limit";
import { streamSSE } from "hono/streaming";
import { serveStatic } from "@hono/node-server/serve-static";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { missingKeys } from "../config.js";
import { runAgent, type ChatMessage } from "../agent/agent.js";
import { seedDemo } from "../demo.js";
import { validTz } from "../lib/time.js";
import { memoReply, type MemoTurn } from "../agent/memo.js";
import type { Runtime } from "../runtime.js";
import { importMemory } from "../memory/portable.js";
import { VoiceError } from "../voice/transcribe.js";
import { MAX_SPEAK_CHARS } from "../voice/speak.js";
import { createLimiter, clientKey } from "./limit.js";
import { MAX_FILES, MAX_FILE_BYTES, MAX_TOTAL_BYTES, extractFile, wanted } from "../memory/documents.js";

const ID = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_MESSAGES = 40;
const MAX_CONTENT = 8000;

const VENDOR: Record<string, string> = {
  "marked.js": "node_modules/marked/lib/marked.esm.js",
  "purify.js": "node_modules/dompurify/dist/purify.es.mjs",
};

type ChatBody = { messages?: unknown; userId?: unknown; conversationId?: unknown; tz?: unknown };

function parseMessages(raw: unknown): ChatMessage[] | null {
  if (!Array.isArray(raw) || !raw.length || raw.length > MAX_MESSAGES * 4) return null;
  const out: ChatMessage[] = [];
  for (const m of raw.slice(-MAX_MESSAGES)) {
    const { role, content } = (m ?? {}) as { role?: unknown; content?: unknown };
    if ((role !== "user" && role !== "assistant") || typeof content !== "string") return null;
    out.push({ role, content: content.slice(0, MAX_CONTENT) });
  }
  const last = out.at(-1);
  return last?.role === "user" && last.content.trim() ? out : null;
}

export function createApp(rt: Runtime) {
  const app = new Hono();
  const userOf = (raw: string | undefined) => (raw && ID.test(raw) ? raw : null);
  const limiter = createLimiter({ perMinute: rt.cfg.rateLimitPerMin, perDay: rt.cfg.rateLimitPerDay });
  if (rt.cfg.rateLimitPerMin > 0 || rt.cfg.rateLimitPerDay > 0) {
    app.use("/api/chat", guard);
    app.use("/api/speak", guard);
    app.use("/api/transcribe", guard);
    app.use("/api/memo", guard);
  }
  async function guard(c: Context, next: Next) {
    const result = limiter(clientKey(c.req.header("x-forwarded-for"), c.req.header("x-real-ip")));
    if (result.ok) return next();
    c.header("retry-after", String(result.retryAfter));
    return c.json({ error: `Too many requests. This public demo is rate limited, please try again in ${result.retryAfter} seconds.` }, 429);
  }

  app.get("/vendor/:file", async (c) => {
    const rel = VENDOR[c.req.param("file")];
    if (!rel) return c.notFound();
    const body = await readFile(rel, "utf8").catch(() => null);
    if (body === null) return c.notFound();
    return c.body(body, 200, { "content-type": "text/javascript; charset=utf-8", "cache-control": "public, max-age=3600" });
  });

  app.get("/api/health", (c) => {
    const missing = missingKeys(rt.cfg);
    return c.json({
      ok: missing.length === 0,
      missing,
      models: rt.models.chain.map((m) => m.id),
      voice: Boolean(rt.cfg.groqKey),
      search: [rt.cfg.tavilyKey && "tavily", rt.cfg.exaKey && "exa"].filter(Boolean),
    });
  });

  app.post("/api/memo", bodyLimit({ maxSize: 16 * 1024, onError: (c) => c.json({ error: "Too much text." }, 413) }), async (c) => {
    const body = (await c.req.json().catch(() => null)) as { messages?: unknown; tz?: unknown } | null;
    const raw = Array.isArray(body?.messages) ? body.messages : null;
    if (!raw || !raw.length || raw.length > 12) return c.json({ error: "Send between 1 and 12 messages." }, 400);
    const messages: MemoTurn[] = [];
    for (const m of raw as { role?: unknown; content?: unknown }[]) {
      if ((m?.role !== "user" && m?.role !== "assistant") || typeof m.content !== "string" || !m.content.trim() || m.content.length > 500) return c.json({ error: "Each message needs a role and up to 500 characters." }, 400);
      messages.push({ role: m.role, content: m.content.trim() });
    }
    if (messages[messages.length - 1]!.role !== "user") return c.json({ error: "The last message must be from the user." }, 400);
    const reply = await memoReply({ messages, models: rt.models, now: new Date(), tz: validTz(body?.tz) });
    return c.json(reply);
  });

  app.post("/api/transcribe", bodyLimit({ maxSize: 4 * 1024 * 1024, onError: (c) => c.json({ error: "Recording too large" }, 413) }), async (c) => {
    const mime = c.req.header("content-type") ?? "";
    if (!/^(audio|video)\//i.test(mime)) return c.json({ error: "Send the recording as audio." }, 415);
    const audio = new Uint8Array(await c.req.arrayBuffer());
    if (audio.byteLength < 800) return c.json({ text: "" });
    const began = performance.now();
    try {
      const text = await rt.transcribe(audio, mime);
      console.log(`[timing] transcribe ${Math.round(performance.now() - began)}ms, ${audio.byteLength} bytes, heard "${text.slice(0, 50)}"`);
      return c.json({ text });
    } catch (e) {
      if (e instanceof VoiceError) return c.json({ error: e.message }, e.status as 429 | 502 | 503);
      return c.json({ error: "Voice input failed." }, 502);
    }
  });

  app.post("/api/speak", bodyLimit({ maxSize: 4 * 1024, onError: (c) => c.json({ error: "Text too long" }, 413) }), async (c) => {
    const body = (await c.req.json().catch(() => null)) as { text?: unknown; persona?: unknown } | null;
    const text = typeof body?.text === "string" ? body.text.trim() : "";
    if (!text || text.length > MAX_SPEAK_CHARS * 2) return c.json({ error: "Send a short piece of text to speak." }, 400);
    if (!rt.speak) return c.json({ error: "Voice output is not configured." }, 503);
    try {
      const began = performance.now();
      const audio = await rt.speak(text, body?.persona === "memo" ? "memo" : undefined);
      console.log(`[timing] speak ${Math.round(performance.now() - began)}ms`);
      return new Response(audio as BodyInit, { headers: { "content-type": "audio/wav", "cache-control": "no-store" } });
    } catch (e) {
      console.warn(`[speak] failed: ${e instanceof Error ? e.message : e}`);
      if (e instanceof VoiceError) return c.json({ error: e.message }, e.status as 400 | 422 | 429 | 502 | 503);
      return c.json({ error: "Voice output failed." }, 502);
    }
  });

  app.post("/api/chat", bodyLimit({ maxSize: 512 * 1024, onError: (c) => c.json({ error: "Request too large" }, 413) }), async (c) => {
    const body = (await c.req.json().catch(() => null)) as ChatBody | null;
    const userId = typeof body?.userId === "string" ? userOf(body.userId) : null;
    const conversationId = typeof body?.conversationId === "string" && ID.test(body.conversationId) ? body.conversationId : null;
    const messages = parseMessages(body?.messages);
    if (!body || !userId || !conversationId || !messages) {
      return c.json({ error: "Expected messages ending with a user message, plus userId and conversationId." }, 400);
    }

    const stamp = c.req.header("x-now");
    const now = rt.cfg.allowTimeTravel && stamp && !Number.isNaN(Date.parse(stamp)) ? new Date(stamp) : new Date();
    const tz = validTz(body.tz);
    const missing = missingKeys(rt.cfg);

    return streamSSE(c, async (stream) => {
      const controller = new AbortController();
      stream.onAbort(() => controller.abort());
      let chain: Promise<unknown> = Promise.resolve();
      const send = (event: unknown) => {
        chain = chain.then(() => stream.writeSSE({ data: JSON.stringify(event) })).catch(() => {});
      };
      if (missing.length) {
        send({ type: "error", message: `Add ${missing.join(" and ")} to your .env file, then restart.` });
      } else {
        await runAgent({ messages, userId, conversationId, tz, now, signal: controller.signal }, { ...rt.models, store: rt.store, tools: rt.tools }, send).catch((e) => {
          console.error("agent failed:", e);
          send({ type: "error", message: "The agent failed unexpectedly. Please try again." });
        });
      }
      await chain;
    });
  });

  app.get("/api/documents", (c) => {
    const userId = userOf(c.req.query("userId"));
    const conversationId = c.req.query("conversationId") ?? "";
    if (!userId || !ID.test(conversationId)) return c.json({ error: "userId and conversationId required" }, 400);
    return c.json({ documents: rt.store.documents(userId, conversationId).map(({ text, ...d }) => ({ ...d, chars: text.length })) });
  });

  app.post("/api/documents", bodyLimit({ maxSize: MAX_TOTAL_BYTES + 1024 * 1024, onError: (c) => c.json({ error: "Those files are too large to attach." }, 413) }), async (c) => {
    const userId = userOf(c.req.query("userId"));
    const conversationId = c.req.query("conversationId") ?? "";
    if (!userId || !ID.test(conversationId)) return c.json({ error: "userId and conversationId required" }, 400);
    const form = await c.req.formData().catch(() => null);
    if (!form) return c.json({ error: "Send the files as a form upload." }, 400);
    const files = form.getAll("files").filter((f): f is File => typeof f !== "string");
    const paths = form.getAll("paths").map(String);
    if (!files.length) return c.json({ error: "No files were sent." }, 400);

    const existing = rt.store.documents(userId, conversationId);
    const added: { id: string; name: string; pages: number; chars: number; bytes: number }[] = [];
    const skipped: { name: string; reason: string }[] = [];
    let total = 0;
    for (const [i, file] of files.entries()) {
      const name = (paths[i] || file.name).replace(/^\/+/, "").slice(0, 200);
      if (!wanted(name)) {
        skipped.push({ name, reason: "unsupported type" });
        continue;
      }
      if (existing.length + added.length >= MAX_FILES) {
        skipped.push({ name, reason: `limit of ${MAX_FILES} files per chat` });
        continue;
      }
      if (file.size > MAX_FILE_BYTES || total + file.size > MAX_TOTAL_BYTES) {
        skipped.push({ name, reason: "too large" });
        continue;
      }
      total += file.size;
      try {
        const { text, pages } = await extractFile(name, new Uint8Array(await file.arrayBuffer()));
        if (!text.trim()) {
          skipped.push({ name, reason: "no readable text (a scanned PDF?)" });
          continue;
        }
        for (const old of existing.filter((d) => d.name === name)) rt.store.deleteDocument(userId, old.id);
        const doc = { id: randomUUID(), name, text, pages, bytes: file.size, ts: Date.now() };
        rt.store.addDocument(userId, conversationId, doc);
        added.push({ id: doc.id, name, pages, chars: text.length, bytes: file.size });
      } catch {
        skipped.push({ name, reason: "could not be read" });
      }
    }
    return c.json({ documents: added, skipped });
  });

  app.delete("/api/documents/:id", (c) => {
    const userId = userOf(c.req.query("userId"));
    if (!userId) return c.json({ error: "userId required" }, 400);
    return c.json({ removed: rt.store.deleteDocument(userId, c.req.param("id")) });
  });

  app.get("/api/conversations", (c) => {
    const userId = userOf(c.req.query("userId"));
    if (!userId) return c.json({ error: "userId required" }, 400);
    return c.json({ conversations: rt.store.conversations(userId), total: rt.store.count(userId) });
  });

  app.get("/api/conversations/:id", (c) => {
    const userId = userOf(c.req.query("userId"));
    const id = c.req.param("id");
    if (!userId || !ID.test(id)) return c.json({ error: "userId required" }, 400);
    const turns = rt.store.conversation(userId, id);
    const claims = rt.store.claimsFor(turns.map((t) => t.id));
    const messages = turns.flatMap((t) => [
      { role: "user" as const, content: t.question },
      {
        role: "assistant" as const,
        content: t.answer,
        ts: t.ts,
        question: t.question,
        sources: t.sources,
        searches: t.searches,
        claims: claims.filter((cl) => cl.turnId === t.id).map((cl) => ({ id: cl.id, text: cl.text, sourceUrl: cl.sourceUrl, confidence: cl.confidence, status: cl.status, checks: cl.checks })),
      },
    ]);
    return c.json({ id, messages });
  });

  app.delete("/api/conversations/:id", (c) => {
    const userId = userOf(c.req.query("userId"));
    const id = c.req.param("id");
    if (!userId || !ID.test(id)) return c.json({ error: "userId required" }, 400);
    return c.json({ deleted: rt.store.deleteConversation(userId, id) });
  });

  app.get("/api/claims", (c) => {
    const userId = userOf(c.req.query("userId"));
    if (!userId) return c.json({ error: "userId required" }, 400);
    return c.json({ claims: rt.store.ledger(userId) });
  });

  app.delete("/api/claims/:id", (c) => {
    const userId = userOf(c.req.query("userId"));
    const id = c.req.param("id");
    if (!userId || !ID.test(id)) return c.json({ error: "userId required" }, 400);
    return c.json({ deleted: rt.store.deleteClaim(userId, id) });
  });

  app.get("/api/traces", (c) => {
    const userId = userOf(c.req.query("userId"));
    if (!userId) return c.json({ error: "userId required" }, 400);
    return c.json({ traces: rt.store.traces(userId) });
  });

  app.get("/api/traces/:id", (c) => {
    const userId = userOf(c.req.query("userId"));
    const id = c.req.param("id");
    if (!userId || !ID.test(id)) return c.json({ error: "userId required" }, 400);
    const trace = rt.store.trace(userId, id);
    return trace ? c.json(trace) : c.json({ error: "Not found" }, 404);
  });

  app.get("/api/export", (c) => {
    const userId = userOf(c.req.query("userId"));
    if (!userId) return c.json({ error: "userId required" }, 400);
    return c.body(JSON.stringify({ version: 1, turns: rt.store.allTurns(userId), claims: rt.store.allClaims(userId) }, null, 2), 200, {
      "content-type": "application/json",
      "content-disposition": 'attachment; filename="mnemorgue-memory.json"',
    });
  });

  app.post("/api/import", bodyLimit({ maxSize: 8 * 1024 * 1024, onError: (c) => c.json({ error: "File too large" }, 413) }), async (c) => {
    const userId = userOf(c.req.query("userId"));
    if (!userId) return c.json({ error: "userId required" }, 400);
    const body = (await c.req.json().catch(() => null)) as { version?: unknown; turns?: unknown; claims?: unknown } | null;
    if (!body || body.version !== 1 || !Array.isArray(body.turns) || !Array.isArray(body.claims)) return c.json({ error: "Not a Mnemorgue export." }, 400);
    const result = importMemory(rt.store, userId, body.turns, body.claims);
    return c.json(result);
  });

  app.delete("/api/memory", (c) => {
    const userId = userOf(c.req.query("userId"));
    if (!userId) return c.json({ error: "userId required" }, 400);
    return c.json({ deleted: rt.store.deleteAll(userId) });
  });

  app.post("/api/demo", async (c) => {
    const body = (await c.req.json().catch(() => null)) as { userId?: unknown; tz?: unknown } | null;
    const userId = typeof body?.userId === "string" ? userOf(body.userId) : null;
    if (!userId) return c.json({ error: "userId required" }, 400);
    const added = seedDemo(rt.store, userId, new Date(), validTz(body?.tz), randomUUID);
    return c.json({ added });
  });

  app.use("/*", async (c, next) => {
    await next();
    if (!c.req.path.startsWith("/api/") && !c.req.path.startsWith("/vendor/")) c.res.headers.set("Cache-Control", "no-cache");
  });
  app.use("/*", serveStatic({ root: "./public" }));
  return app;
}
