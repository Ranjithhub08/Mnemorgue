const SILENCE_MS = 1500;
const MAX_MS = 30000;
const LEVEL = 0.012;
const CALIBRATE_MS = 350;

export function createGate({ silenceMs = SILENCE_MS, idleMs = 0, minVoiceMs = 0 } = {}) {
  let begun = null;
  let last = 0;
  let floor = 0;
  let spoke = false;
  let voiced = 0;
  let quietSince = 0;
  let shown = 0;
  return {
    step(rms, now) {
      if (begun === null) {
        begun = now;
        last = now;
        quietSince = now;
        floor = rms;
      }
      const dt = Math.min(100, now - last);
      last = now;
      if (rms < floor) floor = rms;
      else floor += (rms - floor) * Math.min(1, 0.0004 * (dt / 16));
      const threshold = Math.min(0.03, Math.max(LEVEL, floor * 2.5 + 0.006));
      shown = Math.max(Math.min(1, (rms / Math.max(threshold, 0.02)) * 0.5), shown * 0.82);
      let action = null;
      if (now - begun >= CALIBRATE_MS) {
        if (rms > threshold) {
          voiced += dt;
          if (voiced >= minVoiceMs) spoke = true;
          if (spoke) quietSince = now;
        } else if (spoke && now - quietSince > silenceMs) action = "silence";
        if (!action && !spoke && idleMs && now - begun > idleMs) action = "idle";
      }
      return { level: shown, action };
    },
  };
}

export function flatten(markdown) {
  return markdown
    .replace(/```[\s\S]*?```/g, " ")
    .split("\n")
    .filter((line) => !/^\s*\|/.test(line) && !/^\s*[-*]\s*$/.test(line))
    .join(" ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/[#>*_`~]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function spokenSummary(markdown, limit = 320) {
  const text = flatten(markdown);
  const sentences = text.match(/[^.!?।]+[.!?।]+(\s|$)|[^.!?।]+$/g) ?? [];
  let out = "";
  for (const s of sentences) {
    if (out && (out + s).length > limit) break;
    out += s;
    if (out.length >= limit * 0.6) break;
  }
  return out.trim().slice(0, limit * 1.4);
}

const CHUNK_CHARS = 190;
const MAX_CHUNKS = 4;
const RETRY_AFTER_MS = 5 * 60 * 1000;
const SCRIPT_LANGS = [[/[\u0900-\u097F]/g, "hi-IN"], [/[\u0980-\u09FF]/g, "bn-IN"], [/[\u0A00-\u0A7F]/g, "pa-IN"], [/[\u0A80-\u0AFF]/g, "gu-IN"], [/[\u0B00-\u0B7F]/g, "or-IN"], [/[\u0B80-\u0BFF]/g, "ta-IN"], [/[\u0C00-\u0C7F]/g, "te-IN"], [/[\u0C80-\u0CFF]/g, "kn-IN"], [/[\u0D00-\u0D7F]/g, "ml-IN"]];
const NOVELTY = /fred|albert|bad news|bells|boing|bubbles|cellos|deranged|good news|hysterical|junior|kathy|organ|princess|ralph|trinoids|whisper|wobble|zarvox|eddy|flo\b|grandma|grandpa|reed|rocko|sandy|shelley|superstar|jester/i;

let notice = null;
let downUntil = 0;
let turn = 0;
let active = null;

export function setSpeechNotice(fn) {
  notice = fn;
}

export function speechSupported() {
  return typeof Audio !== "undefined" || ("speechSynthesis" in window && typeof SpeechSynthesisUtterance !== "undefined");
}

export function micSupported() {
  return Boolean(navigator.mediaDevices?.getUserMedia) && typeof MediaRecorder !== "undefined";
}

export function speechLang(text) {
  let best = "en-US";
  let most = 1;
  for (const [re, code] of SCRIPT_LANGS) {
    const hits = text.match(re)?.length ?? 0;
    if (hits > most) {
      most = hits;
      best = code;
    }
  }
  return best;
}

export function splitForSpeech(text, max = CHUNK_CHARS) {
  const pieces = [];
  for (const raw of text.match(/[^.!?।]+[.!?।]+["')\]]*\s*|[^.!?।]+$/g) ?? [text]) {
    let s = raw.trim();
    while (s.length > max) {
      let cut = s.lastIndexOf(", ", max);
      if (cut < 60) cut = s.lastIndexOf(" ", max);
      if (cut < 1) cut = max;
      pieces.push(s.slice(0, cut + 1).trim());
      s = s.slice(cut + 1).trim();
    }
    if (s) pieces.push(s);
  }
  const out = [];
  for (const piece of pieces) {
    const last = out.at(-1);
    if (out.length >= 2 && last !== undefined && last.length + 1 + piece.length <= max) out[out.length - 1] = `${last} ${piece}`;
    else out.push(piece);
  }
  return out;
}

function browserVoice(lang = "en-US") {
  if (!("speechSynthesis" in window)) return null;
  const prefix = lang.slice(0, 2).toLowerCase();
  const voices = window.speechSynthesis.getVoices().filter((v) => v.lang.slice(0, 2).toLowerCase() === prefix && !NOVELTY.test(v.name));
  const score = (v) =>
    (/premium|enhanced|natural|neural/i.test(v.name) ? 6 : 0) +
    (/siri/i.test(v.name) ? 5 : 0) +
    (/google (us|uk) english/i.test(v.name) ? 4 : 0) +
    (/samantha|ava|allison|susan|zoe|serena|daniel|karen|moira|tessa|stephanie/i.test(v.name) ? 3 : 0) +
    (/^en[-_]us/i.test(v.lang) ? 1 : 0) +
    (v.localService ? 0.5 : 0);
  return voices.sort((a, b) => score(b) - score(a))[0] ?? null;
}

function speakInBrowser(text, myTurn, { onEnd, onBeat, kid }) {
  if (!("speechSynthesis" in window) || typeof SpeechSynthesisUtterance === "undefined") {
    onEnd?.();
    return;
  }
  const u = new SpeechSynthesisUtterance(text);
  const lang = speechLang(text);
  const v = browserVoice(lang);
  if (v) {
    u.voice = v;
    u.lang = v.lang;
  } else u.lang = lang;
  u.rate = 0.98;
  if (kid) u.pitch = 1.15;
  let ended = false;
  const finish = () => {
    if (ended || myTurn !== turn) return;
    ended = true;
    onEnd?.();
  };
  u.onend = finish;
  u.onerror = finish;
  if (onBeat) u.onboundary = () => onBeat();
  window.speechSynthesis.speak(u);
}

async function fetchChunk(text, signal, kid) {
  const res = await fetch("/api/speak", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(kid ? { text, persona: "memo" } : { text }), signal });
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    const err = new Error(body?.error ?? "Voice output failed.");
    err.soft = res.status === 422;
    throw err;
  }
  return res.blob();
}

function playBlob(blob, audio, myTurn) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const done = (fn, arg) => {
      URL.revokeObjectURL(url);
      fn(arg);
    };
    audio.onended = () => done(resolve);
    audio.onerror = () => done(reject, new Error("playback"));
    audio.src = url;
    audio.play().catch((e) => done(reject, e));
    if (myTurn !== turn) done(resolve);
  });
}

function meter(audio, onBeat) {
  try {
    const ctx = new AudioContext();
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 512;
    ctx.createMediaElementSource(audio).connect(analyser);
    analyser.connect(ctx.destination);
    const data = new Uint8Array(analyser.fftSize);
    let frame = 0;
    const tick = () => {
      analyser.getByteTimeDomainData(data);
      let sum = 0;
      for (const v of data) sum += ((v - 128) / 128) ** 2;
      onBeat(Math.min(1, Math.sqrt(sum / data.length) * 3.2));
      frame = requestAnimationFrame(tick);
    };
    tick();
    return () => {
      cancelAnimationFrame(frame);
      ctx.close().catch(() => {});
    };
  } catch {
    return () => {};
  }
}

export function speak(text, { onEnd, onBeat, kid } = {}) {
  if (!text || !speechSupported()) {
    if (onEnd) setTimeout(onEnd, 0);
    return false;
  }
  stopSpeaking();
  const myTurn = turn;
  const chunks = splitForSpeech(text).slice(0, MAX_CHUNKS);
  if (Date.now() < downUntil || typeof Audio === "undefined") {
    speakInBrowser(text, myTurn, { onEnd, onBeat, kid });
    return true;
  }
  const ctl = new AbortController();
  const audio = new Audio();
  const stopMeter = onBeat ? meter(audio, onBeat) : () => {};
  active = { ctl, audio, stopMeter };
  const pending = chunks.map((c) => fetchChunk(c, ctl.signal, kid));
  pending.forEach((p) => p.catch(() => {}));
  (async () => {
    let i = 0;
    try {
      for (; i < pending.length; i += 1) {
        const blob = await pending[i];
        if (myTurn !== turn) return;
        await playBlob(blob, audio, myTurn);
        if (myTurn !== turn) return;
      }
      stopMeter();
      onEnd?.();
    } catch (e) {
      stopMeter();
      if (myTurn !== turn) return;
      if (!e?.soft) downUntil = Date.now() + RETRY_AFTER_MS;
      if (e?.name !== "NotAllowedError" && !e?.soft) notice?.(e?.message && e.message !== "playback" ? e.message : "Neural voice unavailable, using the browser voice.");
      const rest = chunks.slice(i).join(" ");
      speakInBrowser(rest || text, myTurn, { onEnd, onBeat, kid });
    }
  })();
  return true;
}

const SENTENCE_BREAK = /(?<=[.!?।])\s+/;

export function createLiveSpeaker({ onBeat, onEnd, kid, limit = 320 } = {}) {
  stopSpeaking();
  const myTurn = turn;
  const neural = typeof Audio !== "undefined" && Date.now() >= downUntil;
  const texts = [];
  const queue = [];
  let ctl = null;
  let audio = null;
  let stopMeter = () => {};
  let closed = false;
  let started = false;
  let ended = false;
  let wake = null;
  let taken = 0;
  let spoken = 0;
  let full = false;
  let buffer = "";
  let early = "";

  if (neural) {
    ctl = new AbortController();
    audio = new Audio();
    stopMeter = onBeat ? meter(audio, onBeat) : stopMeter;
    active = { ctl, audio, stopMeter };
  }

  const finishOnce = () => {
    if (ended || myTurn !== turn) return;
    ended = true;
    onEnd?.();
  };

  const run = async () => {
    let i = 0;
    try {
      for (;;) {
        if (myTurn !== turn) return;
        if (i < queue.length) {
          const blob = await queue[i];
          if (myTurn !== turn) return;
          await playBlob(blob, audio, myTurn);
          if (myTurn !== turn) return;
          i += 1;
        } else if (closed) break;
        else await new Promise((resolve) => (wake = resolve));
      }
      stopMeter();
      finishOnce();
    } catch (e) {
      stopMeter();
      if (myTurn !== turn) return;
      if (!e?.soft) downUntil = Date.now() + RETRY_AFTER_MS;
      if (e?.name !== "NotAllowedError" && !e?.soft) notice?.(e?.message && e.message !== "playback" ? e.message : "Neural voice unavailable, using the browser voice.");
      speakInBrowser(texts.slice(i).join(" ") || texts.join(" "), myTurn, { onEnd: finishOnce, onBeat, kid });
    }
  };

  const enqueue = (piece) => {
    for (const part of splitForSpeech(piece)) {
      texts.push(part);
      const p = fetchChunk(part, ctl.signal, kid);
      p.catch(() => {});
      queue.push(p);
    }
    if (!started) {
      started = true;
      run();
    }
    const w = wake;
    wake = null;
    w?.();
  };

  const take = (sentences, final) => {
    for (; taken < sentences.length && !full; taken += 1) {
      const s = sentences[taken].trim();
      if (!s) continue;
      if (spoken && spoken + s.length > limit) {
        full = true;
        break;
      }
      buffer = buffer ? `${buffer} ${s}` : s;
      spoken += s.length;
      if (buffer.length >= 28) {
        enqueue(buffer);
        buffer = "";
      }
      if (spoken >= limit * 0.6) full = true;
    }
    if ((final || full) && buffer) {
      enqueue(buffer);
      buffer = "";
    }
  };

  return {
    push(markdown) {
      if (closed || !neural) return;
      let flat = flatten(markdown);
      if (early && flat.startsWith(early)) flat = flat.slice(early.length).trimStart();
      const sentences = flat.split(SENTENCE_BREAK);
      if (!started && !early && !buffer && sentences.length === 1 && flat.length >= 40) {
        const cut = Math.max(flat.lastIndexOf(", "), flat.lastIndexOf("; "), flat.lastIndexOf(": "), flat.lastIndexOf(" — "), flat.lastIndexOf("، "));
        if (cut >= 24) {
          early = flat.slice(0, cut + 1);
          spoken += early.length;
          enqueue(early);
          return;
        }
      }
      take(sentences.slice(0, -1), false);
    },
    finish(markdown) {
      if (closed) return;
      closed = true;
      if (!neural) {
        speak(spokenSummary(markdown), { onEnd, onBeat, kid });
        return;
      }
      let flat = flatten(markdown);
      if (early && flat.startsWith(early)) flat = flat.slice(early.length).trimStart();
      take(flat.split(SENTENCE_BREAK), true);
      if (!started) finishOnce();
      const w = wake;
      wake = null;
      w?.();
    },
  };
}

export function stopSpeaking() {
  turn += 1;
  if (active) {
    active.ctl.abort();
    active.audio.pause();
    active.stopMeter();
    active = null;
  }
  if ("speechSynthesis" in window) window.speechSynthesis.cancel();
}

export function readSetting(key, fallback) {
  try {
    const v = localStorage.getItem(key);
    return v === null ? fallback : v === "1";
  } catch {
    return fallback;
  }
}

export function writeSetting(key, value) {
  try {
    localStorage.setItem(key, value ? "1" : "0");
  } catch {}
}

function pickMime() {
  for (const m of ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"]) {
    if (MediaRecorder.isTypeSupported?.(m)) return m;
  }
  return "";
}

export function createLevelBar(root, count = 36) {
  const history = new Array(count).fill(0);
  const bars = history.map(() => {
    const bar = document.createElement("i");
    root.append(bar);
    return bar;
  });
  const paint = () => bars.forEach((bar, i) => (bar.style.transform = `scaleY(${Math.max(0.1, history[i])})`));
  paint();
  return {
    push(level) {
      history.push(level);
      history.shift();
      paint();
    },
    reset() {
      history.fill(0);
      paint();
    },
  };
}

export function createRecorder({ onState, onText, onError, onLevel, onIdle, silenceMs = SILENCE_MS, idleMs = 0, minVoiceMs = 0 }) {
  let current = null;

  const cleanup = (s) => {
    s.timers.forEach(clearTimeout);
    s.timers = [];
    s.stream?.getTracks().forEach((t) => t.stop());
    s.ctx?.close().catch(() => {});
    s.stream = s.ctx = null;
  };

  const finish = async (s, mime) => {
    const blob = new Blob(s.chunks, { type: mime || "audio/webm" });
    s.chunks = [];
    cleanup(s);
    if (s.cancelled) return;
    if (current === s) current = null;
    if (s.idle) {
      onState("idle");
      onIdle?.();
      return;
    }
    onState("transcribing");
    try {
      const res = await fetch("/api/transcribe", { method: "POST", headers: { "content-type": blob.type }, body: blob });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? "Voice input failed.");
      onState("idle");
      if (data.text) onText(data.text, s.sendAfter);
      else onError("I didn't catch that. Try again.");
    } catch (e) {
      onState("idle");
      onError(e.message);
    }
  };

  const halt = (s) => {
    if (s.recorder && s.recorder.state !== "inactive") s.recorder.stop();
  };

  const watchSilence = (s) => {
    s.ctx = new AudioContext();
    const analyser = s.ctx.createAnalyser();
    analyser.fftSize = 1024;
    s.ctx.createMediaStreamSource(s.stream).connect(analyser);
    const buf = new Uint8Array(analyser.fftSize);
    const gate = createGate({ silenceMs, idleMs, minVoiceMs });
    const tick = () => {
      if (current !== s || !s.recorder || s.recorder.state === "inactive") return;
      analyser.getByteTimeDomainData(buf);
      let sum = 0;
      for (const v of buf) sum += ((v - 128) / 128) ** 2;
      const { level, action } = gate.step(Math.sqrt(sum / buf.length), performance.now());
      onLevel?.(level);
      if (action === "silence") {
        s.sendAfter = true;
        return halt(s);
      }
      if (action === "idle") {
        s.idle = true;
        return halt(s);
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  };

  return {
    get active() {
      return current !== null;
    },
    async start() {
      if (current) return true;
      const s = { recorder: null, stream: null, ctx: null, timers: [], chunks: [], cancelled: false, sendAfter: false, idle: false };
      current = s;
      try {
        s.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
      } catch {
        if (current === s) current = null;
        onError("Microphone access was blocked. Allow it in the browser and try again.");
        return false;
      }
      if (current !== s) {
        cleanup(s);
        return false;
      }
      const mime = pickMime();
      s.recorder = new MediaRecorder(s.stream, mime ? { mimeType: mime } : undefined);
      s.recorder.ondataavailable = (e) => e.data.size && s.chunks.push(e.data);
      s.recorder.onstop = () => finish(s, s.recorder?.mimeType || mime);
      s.recorder.start();
      onState("listening");
      watchSilence(s);
      s.timers.push(setTimeout(() => {
        s.sendAfter = true;
        halt(s);
      }, MAX_MS));
      return true;
    },
    stop(sendAfter = false) {
      const s = current;
      if (!s) return;
      if (sendAfter) s.sendAfter = true;
      halt(s);
    },
    cancel() {
      const s = current;
      if (!s) return;
      s.cancelled = true;
      current = null;
      halt(s);
      cleanup(s);
      onState("idle");
    },
  };
}
