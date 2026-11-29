import { api, timezone } from "./api.js";
import { createRecorder, speak, stopSpeaking } from "./voice.js";

const readSetting = (key, fallback) => {
  try {
    return localStorage.getItem(key) ?? fallback;
  } catch {
    return fallback;
  }
};

const writeSetting = (key, value) => {
  try {
    localStorage.setItem(key, value);
  } catch {}
};

const SEEN = "guide-seen";
const MODE = "guide-mode";

const MODES = [
  { id: "first", title: "First visit only", note: "Memo appears once, then stays in the corner." },
  { id: "open", title: "Every time I open the app", note: "Memo says hello whenever the page loads." },
  { id: "chat", title: "Every new chat", note: "Memo shows up at the start of each new chat." },
  { id: "off", title: "Off", note: "Hide Memo completely." },
];

const STEPS = [
  "Hi, I'm Memo. I'll show you around in five quick points.",
  "I search the live web and cite my sources.",
  "I remember every question with its date, so you can ask what you asked last Tuesday.",
  "I can re-check my old answers and tell you if they are still true.",
  "Attach PDFs or a whole folder with the paperclip, and I will read them too.",
  "Tap the mic to talk to me, or hold it for a hands-free voice chat.",
];

const ROBOT = `
<svg viewBox="-14 0 148 140" width="100%" height="100%" overflow="visible" aria-hidden="true">
  <defs>
    <radialGradient id="gHead" cx="0.35" cy="0.28" r="0.85"><stop offset="0" stop-color="#f6fffc"/><stop offset="0.5" stop-color="#aef5e1"/><stop offset="1" stop-color="#6fc3ea"/></radialGradient>
    <linearGradient id="gBody" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#9af0da"/><stop offset="1" stop-color="#62b4e6"/></linearGradient>
  </defs>
  <ellipse cx="60" cy="136" rx="26" ry="4" fill="#000" opacity="0.35"/>
  <g class="bot-float">
    <rect class="bot-leg bot-leg-l" x="38" y="118" width="20" height="14" rx="7" fill="#62b4e6"/>
    <rect class="bot-leg bot-leg-r" x="62" y="118" width="20" height="14" rx="7" fill="#62b4e6"/>
    <g class="bot-torso">
      <ellipse cx="60" cy="104" rx="25" ry="22" fill="url(#gBody)"/>
      <ellipse cx="60" cy="108" rx="13" ry="11" fill="#effffb" opacity="0.55"/>
    </g>
    <g class="bot-arm-left"><ellipse cx="33" cy="104" rx="7" ry="12" fill="#8fe6d6" transform="rotate(16 33 104)"/></g>
    <g class="bot-ear bot-ear-l"><ellipse cx="14" cy="56" rx="13" ry="17" fill="#8fe6d6"/><ellipse cx="13" cy="57" rx="6.5" ry="10" fill="#ffb3c7" opacity="0.85"/></g>
    <g class="bot-ear bot-ear-r"><ellipse cx="106" cy="56" rx="13" ry="17" fill="#8fe6d6"/><ellipse cx="107" cy="57" rx="6.5" ry="10" fill="#ffb3c7" opacity="0.85"/></g>
    <g class="bot-sprout"><path d="M60 22 Q58 12 66 9" stroke="#8fe6d6" stroke-width="3" fill="none" stroke-linecap="round"/><path d="M66 9 q4 -9 14 -5 q-2 9 -14 5z" fill="#c9fff0"/></g>
    <ellipse cx="60" cy="54" rx="39" ry="35" fill="url(#gHead)"/>
    <g class="bot-face">
      <g class="bot-eyes"><g class="bot-look">
        <ellipse cx="45" cy="56" rx="8.5" ry="10.5" fill="#15222d"/><ellipse cx="75" cy="56" rx="8.5" ry="10.5" fill="#15222d"/>
        <circle cx="48" cy="52" r="3.2" fill="#fff"/><circle cx="78" cy="52" r="3.2" fill="#fff"/>
        <circle cx="43" cy="60" r="1.7" fill="#fff" opacity="0.8"/><circle cx="73" cy="60" r="1.7" fill="#fff" opacity="0.8"/>
      </g></g>
      <ellipse cx="33" cy="68" rx="6.5" ry="4" fill="#ff9db8" opacity="0.6"/><ellipse cx="87" cy="68" rx="6.5" ry="4" fill="#ff9db8" opacity="0.6"/>
      <path class="bot-smile" d="M54 69 Q60 76 66 69" stroke="#15222d" stroke-width="2.6" fill="none" stroke-linecap="round"/>
      <ellipse class="bot-talk" cx="60" cy="71" rx="6" ry="4.5" fill="#15222d"/>
    </g>
    <g transform="translate(86 94)"><g class="bot-arm-wave"><animateTransform attributeName="transform" type="rotate" values="-12;-12;-12" dur="0.9s" repeatCount="indefinite"/><rect x="-6.5" y="0" width="13" height="22" rx="6.5" fill="#8fe6d6"/><circle cx="0" cy="24" r="8" fill="#d9fff5"/></g></g>
    <g class="bot-waves"><path d="M-4 40 Q-12 56 -4 72" stroke="#7fe9cf" stroke-width="2.5" fill="none" stroke-linecap="round"/><path d="M124 40 Q132 56 124 72" stroke="#7fe9cf" stroke-width="2.5" fill="none" stroke-linecap="round"/></g>
  </g>
</svg>`;

const SEND = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5M5 12l7-7 7 7"/></svg>';
const GREETING = "How can I help you?";
const SPOKEN_MAX = 180;
const LISTEN_GAP_MS = 600;

const brief = (text) => {
  const parts = text.match(/[^.!?।]+[.!?।]+|[^.!?।]+$/g) ?? [text];
  let out = "";
  for (const p of parts) {
    if (out && (out + p).length > SPOKEN_MAX) break;
    out += p;
  }
  return (out || text).trim().slice(0, SPOKEN_MAX);
};
const VOICE = "guide-voice";
const PEEK_MS = 1500;
const WALK_MS = 1950;
const DISMISS_PX = 60;
const MAX_MISSES = 3;

const ARMS = {
  rest: ["-12;-12;-12", "1s"],
  wave: ["-150;-105;-150", "0.9s"],
  walk: ["22;-28;22", "0.62s"],
  hear: ["-166;-158;-166", "1.4s"],
  talk: ["-72;-38;-72", "0.8s"],
};

export function createGuide(host, settingsButton, { talk, voiceReady, blocked } = {}) {
  const shade = document.createElement("div");
  shade.className = "guide-shade";
  host.append(shade);

  const root = document.createElement("div");
  root.className = "guide";
  root.innerHTML = `
    <div class="guide-bubble" role="status" aria-live="polite" hidden>
      <p class="guide-you"></p>
      <p class="guide-text"></p>
      <div class="guide-dots"></div>
      <div class="guide-actions">
        <button type="button" class="guide-skip">Skip</button>
        <button type="button" class="guide-next">Next</button>
      </div>
      <form class="guide-ask">
        <input type="text" placeholder="Ask me anything…" aria-label="Ask Memo" autocomplete="off" maxlength="500">
        <button type="submit" aria-label="Send">${SEND}</button>
      </form>
      <button type="button" class="guide-end">End chat</button>
    </div>
    <div class="guide-stage">
      <button type="button" class="guide-x" aria-label="Hide Memo" title="Hide Memo">×</button>
      <div class="guide-bot" role="button" tabindex="0" aria-label="Talk to Memo" title="Tap to talk, drag down to hide"><span class="guide-art">${ROBOT}</span></div>
    </div>`;
  host.append(root);

  const bubble = root.querySelector(".guide-bubble");
  const you = root.querySelector(".guide-you");
  const text = root.querySelector(".guide-text");
  const dots = root.querySelector(".guide-dots");
  const next = root.querySelector(".guide-next");
  const skip = root.querySelector(".guide-skip");
  const form = root.querySelector(".guide-ask");
  const field = form.querySelector("input");
  const endButton = root.querySelector(".guide-end");
  const hideButton = root.querySelector(".guide-x");
  const bot = root.querySelector(".guide-bot");
  const armAnim = root.querySelector("animateTransform");

  const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  let index = 0;
  let typing = null;
  let touring = false;
  let asking = false;
  let session = false;
  let phase = "idle";
  let misses = 0;
  let lastUser = "";
  let recorder = null;
  let timers = [];
  const chat = [];

  const later = (fn, ms) => timers.push(setTimeout(fn, ms));
  const clearTimers = () => {
    timers.forEach(clearTimeout);
    timers = [];
  };

  const arm = (name) => {
    const [values, dur] = ARMS[name];
    armAnim.setAttribute("values", values);
    armAnim.setAttribute("dur", dur);
  };

  const setLevel = (v) => root.style.setProperty("--lvl", Math.max(0, Math.min(1, v)).toFixed(2));

  const pose = (name) => {
    phase = name;
    root.classList.remove("hear", "think", "talk");
    if (name === "hear" || name === "think" || name === "talk") root.classList.add(name);
    setLevel(0);
    arm(name === "hear" ? "hear" : name === "talk" ? "talk" : "rest");
  };

  const type = (line, onDone) => {
    clearInterval(typing);
    text.textContent = "";
    let i = 0;
    typing = setInterval(() => {
      text.textContent = line.slice(0, ++i);
      if (i >= line.length) {
        clearInterval(typing);
        onDone?.();
      }
    }, 18);
  };

  const dotsInText = () => {
    clearInterval(typing);
    const wrap = document.createElement("span");
    wrap.className = "think-dots";
    wrap.append(document.createElement("i"), document.createElement("i"), document.createElement("i"));
    text.replaceChildren(wrap);
  };

  const show = (n) => {
    index = n;
    type(STEPS[n]);
    dots.replaceChildren(
      ...STEPS.map((_, i) => {
        const d = document.createElement("i");
        if (i === n) d.className = "on";
        return d;
      }),
    );
    next.textContent = n === STEPS.length - 1 ? "Got it" : "Next";
  };

  const reset = () => {
    clearTimers();
    clearInterval(typing);
    stopSpeaking();
    recorder?.cancel();
    touring = false;
    asking = false;
    session = false;
    misses = 0;
    pose("idle");
    arm("rest");
    you.textContent = "";
    field.value = "";
    bubble.hidden = true;
    shade.classList.remove("on");
    root.classList.remove("open", "peek", "walk", "ask", "chat");
  };

  const close = () => {
    reset();
    writeSetting(SEEN, "1");
  };

  const start = () => {
    clearTimers();
    arm("wave");
    touring = true;
    asking = false;
    root.classList.remove("peek", "walk", "ask", "chat");
    root.classList.add("open");
    shade.classList.remove("on");
    you.textContent = "";
    bubble.hidden = false;
    show(0);
  };

  const enter = () => {
    if (reduced) return start();
    reset();
    root.hidden = false;
    touring = true;
    root.classList.add("open", "peek");
    shade.classList.add("on");
    later(() => {
      void root.offsetWidth;
      root.classList.remove("peek");
      root.classList.add("walk");
      arm("walk");
    }, PEEK_MS);
    later(() => {
      root.classList.remove("walk");
      start();
    }, PEEK_MS + WALK_MS);
  };

  const mode = () => {
    const m = readSetting(MODE, "first");
    return MODES.some((x) => x.id === m) ? m : "first";
  };

  const voiceOn = () => readSetting(VOICE, "0") === "1";

  const apply = () => {
    root.hidden = mode() === "off";
    if (root.hidden) reset();
  };

  const openCloud = (line) => {
    clearTimers();
    touring = false;
    root.classList.remove("peek", "walk");
    root.classList.add("open");
    bubble.hidden = false;
    type(line);
  };

  const openAsk = (line = GREETING) => {
    asking = true;
    root.classList.remove("chat");
    root.classList.add("ask");
    arm("wave");
    you.textContent = "";
    openCloud(line);
    later(() => field.focus(), 350);
    later(() => arm("rest"), 2500);
  };

  const closeAsk = () => {
    clearTimers();
    clearInterval(typing);
    asking = false;
    pose("idle");
    field.value = "";
    you.textContent = "";
    bubble.hidden = true;
    root.classList.remove("ask", "open");
  };

  const converse = async (userText) => {
    lastUser = userText;
    you.textContent = userText;
    pose("think");
    dotsInText();
    let reply;
    try {
      const res = await api.memo([...chat.slice(-6), { role: "user", content: userText }], timezone());
      reply = res.text;
    } catch {
      reply = "I couldn't reach my brain just now. Could you try again in a moment?";
    }
    chat.push({ role: "user", content: userText }, { role: "assistant", content: reply });
    if (!session && !asking) return;
    if (!session) {
      pose("idle");
      type(reply);
      return;
    }
    pose("talk");
    type(reply);
    speak(brief(reply), {
      kid: true,
      onBeat: setLevel,
      onEnd: () => {
        if (!session) return;
        setLevel(0);
        if (/\b(bye|goodbye|see you|take care)\b/i.test(lastUser)) return endSession();
        later(listen, LISTEN_GAP_MS);
      },
    });
  };

  const ensureRecorder = () => {
    if (recorder) return recorder;
    recorder = createRecorder({
      onState: (s) => {
        if (!session) return;
        if (s === "transcribing") {
          pose("think");
          dotsInText();
        }
      },
      onLevel: (v) => session && phase === "hear" && setLevel(v),
      silenceMs: 1800,
      minVoiceMs: 500,
      idleMs: 9000,
      onIdle: () => session && endSession("I didn't hear anything, so I stopped listening. Tap me when you want to chat."),
      onText: (t) => {
        if (!session) return;
        misses = 0;
        converse(t);
      },
      onError: (message) => {
        if (!session) return;
        if (/^Microphone/.test(message)) return endSession(message);
        if (++misses >= MAX_MISSES) return endSession("I couldn't hear you. Tap me whenever you want to chat.");
        pose("idle");
        type("Sorry, I didn't catch that.", () => later(listen, 300));
      },
    });
    return recorder;
  };

  const listen = async () => {
    if (!session) return;
    pose("hear");
    type("Listening…");
    const ok = await ensureRecorder().start();
    if (!ok && session) endSession("I couldn't open the microphone.");
  };

  const endSession = (note) => {
    if (!session) return;
    reset();
    if (!note) return;
    root.classList.add("open");
    bubble.hidden = false;
    type(note);
    later(() => {
      bubble.hidden = true;
      root.classList.remove("open");
    }, 2600);
  };

  const beginSession = () => {
    reset();
    session = true;
    misses = 0;
    root.classList.add("chat");
    openCloud(GREETING);
    pose("talk");
    speak(GREETING, { kid: true, onBeat: setLevel, onEnd: () => session && later(listen, LISTEN_GAP_MS) });
  };

  const sessionTap = () => {
    if (phase === "hear") return recorder?.stop(true);
    if (phase === "talk") {
      stopSpeaking();
      return listen();
    }
  };

  const letsTalk = () => {
    if (session) return sessionTap();
    if (asking) return closeAsk();
    if (voiceOn() && talk) {
      if (voiceReady?.() && !blocked?.()) return beginSession();
      return openAsk("Voice needs a microphone and a Groq key. You can type to me here instead.");
    }
    openAsk();
  };

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const q = field.value.trim();
    if (!q || phase === "think") return;
    field.value = "";
    converse(q);
  });

  next.addEventListener("click", () => (index >= STEPS.length - 1 ? close() : show(index + 1)));
  skip.addEventListener("click", close);
  endButton.addEventListener("click", () => endSession());

  const dismiss = () => {
    reset();
    writeSetting(SEEN, "1");
    root.classList.add("leaving");
    later(() => {
      writeSetting(MODE, "off");
      apply();
      root.classList.remove("leaving");
      bot.style.removeProperty("--dy");
    }, 260);
  };

  hideButton.addEventListener("click", (e) => {
    e.stopPropagation();
    dismiss();
  });

  let drag = null;
  bot.addEventListener("pointerdown", (e) => {
    drag = { y: e.clientY, dy: 0, moved: false };
    bot.setPointerCapture?.(e.pointerId);
    bot.classList.add("dragging");
  });
  bot.addEventListener("pointermove", (e) => {
    if (!drag) return;
    drag.dy = Math.max(0, e.clientY - drag.y);
    if (Math.abs(e.clientY - drag.y) > 6) drag.moved = true;
    bot.style.setProperty("--dy", `${drag.dy}px`);
  });
  bot.addEventListener("pointerup", () => {
    if (!drag) return;
    const { dy, moved } = drag;
    drag = null;
    bot.classList.remove("dragging");
    if (dy > DISMISS_PX) return dismiss();
    bot.style.setProperty("--dy", "0px");
    if (!moved && !touring) letsTalk();
  });
  bot.addEventListener("pointercancel", () => {
    drag = null;
    bot.classList.remove("dragging");
    bot.style.setProperty("--dy", "0px");
  });
  bot.addEventListener("keydown", (e) => {
    if ((e.key === "Enter" || e.key === " ") && !touring) {
      e.preventDefault();
      letsTalk();
    }
  });

  const menu = document.createElement("div");
  menu.className = "guide-menu";
  menu.hidden = true;
  menu.setAttribute("role", "radiogroup");
  menu.innerHTML = `<p class="guide-menu-title">When should Memo appear?</p>`;
  MODES.forEach((m) => {
    const label = document.createElement("label");
    label.className = "guide-opt";
    label.innerHTML = `<input type="radio" name="guide-mode" value="${m.id}"><span><b>${m.title}</b><small>${m.note}</small></span>`;
    label.querySelector("input").addEventListener("change", () => {
      writeSetting(MODE, m.id);
      apply();
      menu.hidden = true;
      if (m.id !== "off" && !touring && !session) enter();
    });
    menu.append(label);
  });
  const sep = document.createElement("div");
  sep.className = "guide-sep";
  menu.append(sep);
  const voiceLabel = document.createElement("label");
  voiceLabel.className = "guide-opt";
  voiceLabel.innerHTML = `<input type="checkbox" class="guide-voice"><span><b>Memo talks and listens</b><small>When I tap Memo, it listens and answers out loud. Off: it shows a cloud I can type in.</small></span>`;
  const voiceBox = voiceLabel.querySelector("input");
  voiceBox.addEventListener("change", () => writeSetting(VOICE, voiceBox.checked ? "1" : "0"));
  menu.append(voiceLabel);
  const replay = document.createElement("button");
  replay.type = "button";
  replay.className = "guide-replay";
  replay.textContent = "Replay the tour";
  replay.addEventListener("click", () => {
    menu.hidden = true;
    if (mode() === "off") {
      writeSetting(MODE, "first");
      apply();
    }
    enter();
  });
  menu.append(replay);
  host.append(menu);

  const sync = () => {
    menu.querySelectorAll('input[type="radio"]').forEach((i) => (i.checked = i.value === mode()));
    voiceBox.checked = voiceOn();
  };

  settingsButton?.addEventListener("click", (e) => {
    e.stopPropagation();
    sync();
    menu.hidden = !menu.hidden;
  });
  document.addEventListener("click", (e) => {
    if (!menu.hidden && !menu.contains(e.target)) menu.hidden = true;
    if (asking && !root.contains(e.target) && !menu.contains(e.target)) closeAsk();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    if (!menu.hidden) menu.hidden = true;
    else if (session) endSession();
    else if (asking) closeAsk();
    else if (touring) close();
  });

  apply();
  const m = mode();
  if (m === "open" || m === "chat" || (m === "first" && !readSetting(SEEN, ""))) setTimeout(() => !root.hidden && enter(), 700);

  return {
    start,
    close,
    newChat() {
      if (mode() === "chat" && !touring && !session) enter();
    },
  };
}
