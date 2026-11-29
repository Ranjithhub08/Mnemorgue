import { $, h } from "./dom.js";
import { icons } from "./icons.js";
import { api, getUserId, streamChat, timezone } from "./api.js";
import { createAssistant, userMessage } from "./messages.js";
import { openLedger, openTrace } from "./panels.js";
import { createLevelBar, createRecorder, micSupported, readSetting, speak, speechSupported, spokenSummary, stopSpeaking, writeSetting } from "./voice.js";
import { createVoiceMode } from "./voicemode.js";
import { createAttach } from "./attach.js";
import { dayGroup, shortDate } from "./format.js";

const SUGGESTIONS = [
  { label: "Needs a search", text: "What is the latest stable Node.js version, and when was it released?" },
  { label: "Make a call", text: "Which should I pick for a small app, Postgres or SQLite?" },
  { label: "Recall what you asked", text: "What did I ask you earlier today?", memory: true },
  { label: "Re-check an old answer", text: "Is your last answer still correct today?", memory: true },
];

const state = {
  userId: getUserId(),
  conversationId: crypto.randomUUID(),
  messages: [],
  busy: false,
  abort: null,
  total: 0,
  conversations: [],
  recording: false,
  health: null,
};

const el = {
  app: $("#app"),
  sidebar: $("#sidebar"),
  scrim: $("#scrim"),
  messages: $("#messages"),
  stream: $("#stream"),
  input: $("#input"),
  send: $("#send"),
  mic: $("#mic"),
  speakToggle: $("#speakToggle"),
  cancelRec: $("#cancelRec"),
  composer: $("#composer"),
  level: $("#level"),
  history: $("#history"),
  historyEmpty: $("#historyEmpty"),
  memCount: $("#memCount"),
  topTitle: $("#topTitle"),
  statusPill: $("#statusPill"),
  statusText: $("#statusText"),
  toLatest: $("#toLatest"),
  newChat: $("#newChat"),
  openLedger: $("#openLedger"),
  envInfo: $("#envInfo"),
  menuBtn: $("#menuBtn"),
};


const attach = createAttach({
  button: $("#attach"),
  menu: $("#attachMenu"),
  filesInput: $("#pickFiles"),
  folderInput: $("#pickFolder"),
  chips: $("#chips"),
  context: () => ({ userId: state.userId, conversationId: state.conversationId }),
  api,
  toast,
});

const isMac = /Mac|iPhone|iPad/.test(navigator.platform);
$("#brandMark").innerHTML = icons.mark;
$("#newChatIcon").innerHTML = icons.plus;
$("#newChatKey").textContent = isMac ? "⌘K" : "Ctrl K";
el.menuBtn.innerHTML = icons.menu;
el.toLatest.innerHTML = icons.down;

let stick = true;
const nearBottom = () => el.stream.scrollHeight - el.stream.scrollTop - el.stream.clientHeight < 80;
const scrollDown = (smooth = false) => el.stream.scrollTo({ top: el.stream.scrollHeight, behavior: smooth ? "smooth" : "auto" });
el.stream.addEventListener("scroll", () => {
  stick = nearBottom();
  el.toLatest.hidden = stick || !el.messages.children.length;
});
el.toLatest.addEventListener("click", () => {
  stick = true;
  scrollDown(true);
});
new MutationObserver(() => stick && !el.messages.querySelector(".hero") && scrollDown()).observe(el.messages, { childList: true, subtree: true, characterData: true });

function setBusy(busy) {
  state.busy = busy;
  el.send.classList.toggle("stop", busy);
  el.send.innerHTML = busy ? icons.stop : icons.send;
  el.send.setAttribute("aria-label", busy ? "Stop generating" : "Send");
  syncSend();
}

function syncSend() {
  el.send.disabled = !state.busy && !state.recording && !el.input.value.trim();
}

function fillInput(text) {
  el.input.value = `${el.input.value.trim()} ${text}`.trim();
  autosize();
  el.input.focus();
  el.input.setSelectionRange(el.input.value.length, el.input.value.length);
}

function autosize() {
  el.input.style.height = "auto";
  el.input.style.height = `${Math.min(el.input.scrollHeight, 200)}px`;
  syncSend();
}

function openSidebar(open) {
  el.app.classList.toggle("drawer-open", open);
}

function setupVoice(serverReady) {
  state.speakOn = readSetting("mnemorgue.speak", false);
  if (speechSupported()) {
    el.speakToggle.hidden = false;
    el.speakToggle.innerHTML = icons.speaker;
    const paint = () => {
      el.speakToggle.classList.toggle("on", state.speakOn);
      el.speakToggle.setAttribute("aria-pressed", String(state.speakOn));
      el.speakToggle.title = state.speakOn ? "Reading answers aloud (click to stop)" : "Read answers aloud";
    };
    paint();
    el.speakToggle.addEventListener("click", () => {
      state.speakOn = !state.speakOn;
      writeSetting("mnemorgue.speak", state.speakOn);
      if (!state.speakOn) stopSpeaking();
      paint();
    });
  }
  el.mic.hidden = false;
  el.mic.innerHTML = icons.mic;
  if (!serverReady || !micSupported()) {
    const why = !serverReady ? "Voice input needs GROQ_API_KEY in your .env file, then restart." : "This page cannot use the microphone. Open it at http://localhost:3000 in Chrome, Edge or Safari.";
    el.mic.classList.add("off");
    el.mic.title = why;
    el.mic.addEventListener("click", () => toast(why));
    return;
  }
  const bar = createLevelBar(el.level);
  let recorder = null;
  voiceMode = createVoiceMode({
    root: $("#voiceMode"),
    orb: $("#vmOrb"),
    status: $("#vmStatus"),
    caption: $("#vmCaption"),
    log: $("#vmLog"),
    log: $("#vmLog"),
    closeButton: $("#vmClose"),
    recorder: { start: () => recorder.start(), stop: () => recorder.stop(), cancel: () => recorder.cancel() },
    send,
    speak,
    stopSpeaking,
    toast,
  });
  $("#vmClose").innerHTML = icons.close;
  recorder = createRecorder({
    onState: (s) => {
      el.mic.classList.toggle("listening", s === "listening");
      el.mic.classList.toggle("working", s === "transcribing");
      el.mic.title = s === "listening" ? "Listening… click to finish, or press send" : s === "transcribing" ? "Transcribing…" : "Click to speak, hold for voice mode";
      if (!voiceMode.active) {
        state.recording = s === "listening";
        el.composer.classList.toggle("listening", state.recording);
        el.level.hidden = !state.recording;
        el.cancelRec.hidden = !state.recording;
        el.send.setAttribute("aria-label", state.recording ? "Stop and send" : "Send");
        el.send.title = state.recording ? "Stop and send" : "";
        if (!state.recording) bar.reset();
        syncSend();
      }
    },
    onLevel: (v) => (voiceMode.active ? voiceMode.level(v) : bar.push(v)),
    onText: (text, sendAfter) => (voiceMode.active ? voiceMode.heard(text) : sendAfter ? send(text, true) : fillInput(text)),
    onError: (message) => (voiceMode.active ? voiceMode.missed(message) : toast(message)),
  });
  el.mic.title = "Click to speak, hold for voice mode";
  el.cancelRec.innerHTML = icons.close;
  el.cancelRec.addEventListener("click", () => recorder.cancel());
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && state.recording && !voiceMode.active) recorder.cancel();
  });
  stopAndSend = () => recorder.stop(true);

  let holdTimer = null;
  let held = false;
  const cancelHold = () => clearTimeout(holdTimer);
  el.mic.addEventListener("pointerdown", () => {
    held = false;
    holdTimer = setTimeout(() => {
      held = true;
      if (state.busy) return;
      stopSpeaking();
      if (recorder.active) recorder.cancel();
      navigator.vibrate?.(30);
      voiceMode.open();
    }, 550);
  });
  ["pointerup", "pointerleave", "pointercancel"].forEach((name) => el.mic.addEventListener(name, cancelHold));
  el.mic.addEventListener("contextmenu", (e) => e.preventDefault());
  el.mic.addEventListener("click", () => {
    if (held) {
      held = false;
      return;
    }
    if (state.busy) return;
    stopSpeaking();
    if (recorder.active) recorder.stop();
    else recorder.start();
  });
}

const handlers = {
  onRecheck: (text) => send(text),
  onTrace: (id) => openTrace(state.userId, id),
};

function renderHero() {
  const missing = state.health?.missing ?? [];
  const setup = missing.length
    ? h(
        "div",
        { class: "setup" },
        h("strong", {}, "One step left"),
        h("p", {}, "Add ", ...missing.flatMap((k, i) => [i ? " and " : "", h("code", {}, k)]), " to a ", h("code", {}, ".env"), " file (copy ", h("code", {}, ".env.example"), "), then restart ", h("code", {}, "npm run dev"), "."),
      )
    : null;

  const cards = SUGGESTIONS.filter((s) => !s.memory || state.total > 0).map((s) =>
    h(
      "button",
      { class: "suggestion", type: "button", onClick: () => send(s.text) },
      h("span", { class: "suggestion-label" }, s.memory ? h("span", { html: icons.brain }) : h("span", { html: icons.search }), s.label),
      h("span", { class: "suggestion-text" }, s.text),
    ),
  );

  el.messages.replaceChildren(
    h(
      "div",
      { class: "hero" },
      h("div", { class: "hero-mark", html: icons.markLarge }),
      h("h2", {}, "Ask it. It remembers. It checks."),
      h("p", { class: "hero-sub" }, "One tool, the live web. Every exchange is stored with its date, so you can ask what it told you last Tuesday and whether that is still true."),
      setup,
      h("div", { class: "suggestions" }, cards),
    ),
  );
  el.topTitle.textContent = "New chat";
  el.stream.scrollTop = 0;
}

function renderHistory() {
  el.memCount.textContent = state.total ? `${state.total} ${state.total === 1 ? "exchange" : "exchanges"}` : "";
  el.historyEmpty.hidden = state.conversations.length > 0;
  el.history.replaceChildren();
  let group = "";
  for (const c of state.conversations) {
    const label = dayGroup(c.ts);
    if (label !== group) {
      group = label;
      el.history.append(h("div", { class: "group-label" }, label));
    }
    const item = h(
      "div",
      { class: `history-item${c.id === state.conversationId ? " active" : ""}` },
      h("button", { class: "history-open", type: "button", title: c.title, onClick: () => openConversation(c.id) }, h("span", { class: "history-title" }, c.title || "Untitled"), h("span", { class: "history-sub" }, `${shortDate(c.ts)}${c.turns > 1 ? ` · ${c.turns} exchanges` : ""}`)),
      h("button", { class: "history-del", type: "button", "aria-label": `Delete ${c.title}`, html: icons.trash, onClick: () => removeConversation(c.id) }),
    );
    el.history.append(item);
  }
}

async function refreshHistory() {
  try {
    const data = await api.conversations(state.userId);
    state.conversations = data.conversations;
    state.total = data.total;
  } catch {}
  renderHistory();
}

function newChat() {
  if (state.busy) state.abort?.abort();
  state.conversationId = crypto.randomUUID();
  state.messages = [];
  attach.reset();
  stick = true;
  renderHero();
  renderHistory();
  openSidebar(false);
  el.input.focus();
}

async function openConversation(id) {
  if (state.busy) state.abort?.abort();
  openSidebar(false);
  try {
    const data = await api.conversation(state.userId, id);
    state.conversationId = id;
    attach.load();
    state.messages = data.messages.map((m) => ({ role: m.role, content: m.content }));
    el.messages.replaceChildren();
    for (const m of data.messages) {
      if (m.role === "user") el.messages.append(userMessage(m.content));
      else {
        const ctl = createAssistant(handlers);
        ctl.hydrate(m);
        el.messages.append(ctl.el);
      }
    }
    el.topTitle.textContent = data.messages[0]?.content ?? "Conversation";
    stick = true;
    renderHistory();
    scrollDown();
  } catch (e) {
    el.messages.append(h("div", { class: "error-card" }, h("div", {}, h("strong", {}, "Could not open that conversation"), h("p", {}, e.message))));
  }
}

async function removeConversation(id) {
  await api.remove(state.userId, id).catch(() => {});
  if (id === state.conversationId) newChat();
  await refreshHistory();
  if (!state.messages.length) renderHero();
}

function toast(message) {
  const t = h("div", { class: "toast", role: "status" }, message);
  document.body.append(t);
  setTimeout(() => t.classList.add("out"), 3600);
  setTimeout(() => t.remove(), 4000);
}

let speakNext = false;
let voiceMode = null;
let stopAndSend = null;

async function send(text, spoken = false) {
  text = text.trim();
  if (!text || state.busy) return;
  speakNext = spoken;
  stopSpeaking();
  if (!state.messages.length) {
    el.messages.replaceChildren();
    el.topTitle.textContent = text;
  }
  stick = true;
  const history = [...state.messages, { role: "user", content: text }];
  el.messages.append(userMessage(text));
  const ctl = createAssistant(handlers);
  ctl.setContext(text, Date.now());
  el.messages.append(ctl.el);
  el.input.value = "";
  autosize();
  setBusy(true);

  const abort = new AbortController();
  state.abort = abort;
  let answer = "";
  let finished = false;

  const retry = () => {
    ctl.el.previousElementSibling?.remove();
    ctl.el.remove();
    send(text);
  };

  try {
    await streamChat(
      { messages: history, userId: state.userId, conversationId: state.conversationId, tz: timezone() },
      (ev) => {
        switch (ev.type) {
          case "memory": ctl.memory(ev); break;
          case "model": ctl.model(ev); break;
          case "search": ctl.search(ev); break;
          case "results": ctl.results(ev); break;
          case "search_failed": ctl.searchFailed(); break;
          case "delta": answer += ev.text; ctl.delta(ev.text); break;
          case "sources": ctl.sources(ev.sources); break;
          case "done":
            finished = true;
            ctl.done(ev);
            if (voiceMode?.active) voiceMode.answered(ctl.text());
            else if (speakNext || state.speakOn) {
              speak(spokenSummary(ctl.text()));
              stick = false;
              ctl.el.scrollIntoView({ block: "start", behavior: "smooth" });
            }
            speakNext = false;
            state.messages = [...history, { role: "assistant", content: answer }];
            setBusy(false);
            refreshHistory();
            break;
          case "claims": ctl.claims(ev.claims); break;
          case "verdicts": ctl.verdicts(ev.verdicts); break;
          case "trace": ctl.trace(ev.id); break;
          case "error":
            finished = true;
            ctl.error(ev.message, retry);
            setBusy(false);
            if (voiceMode?.active) voiceMode.failed(ev.message);
            break;
        }
      },
      abort.signal,
    );
    if (!finished) ctl.error("The connection closed before the answer finished.", retry);
  } catch (e) {
    if (e.name === "AbortError") ctl.stopped();
    else {
      ctl.error(e.message || "Could not reach the server.", retry);
      if (voiceMode?.active) voiceMode.failed(e.message || "Could not reach the server.");
    }
  } finally {
    if (state.abort === abort) {
      state.abort = null;
      setBusy(false);
    }
    refreshHistory();
  }
}

el.composer.addEventListener("submit", (e) => {
  e.preventDefault();
  if (state.recording && stopAndSend) stopAndSend();
  else if (state.busy) state.abort?.abort();
  else send(el.input.value);
});
el.input.addEventListener("input", autosize);
el.input.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    if (!state.busy) send(el.input.value);
  }
});
el.newChat.addEventListener("click", newChat);
el.openLedger.addEventListener("click", () => {
  openSidebar(false);
  openLedger(state.userId, { onRecheck: (text) => send(text), onChange: refreshHistory });
});
el.menuBtn.addEventListener("click", () => openSidebar(true));
el.scrim.addEventListener("click", () => openSidebar(false));

document.addEventListener("keydown", (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
    e.preventDefault();
    newChat();
  } else if (e.key === "Escape") {
    if (state.busy) state.abort?.abort();
    openSidebar(false);
  } else if (e.key === "/" && document.activeElement !== el.input && !/INPUT|TEXTAREA/.test(document.activeElement?.tagName ?? "")) {
    e.preventDefault();
    el.input.focus();
  }
});

async function init() {
  setBusy(false);
  renderHero();
  try {
    state.health = await api.health();
    setupVoice(state.health.voice);
    const { ok, models, search, missing } = state.health;
    el.statusPill.classList.toggle("warn", !ok);
    el.statusText.textContent = ok ? `Ready · ${(models[0] ?? "").replace(/^openai\//, "")}` : "Setup needed";
    el.envInfo.textContent = ok ? `Groq · ${search.join(" + ")}` : `Missing ${missing.join(", ")}`;
  } catch {
    el.statusPill.classList.add("warn");
    el.statusText.textContent = "Server unreachable";
  }
  await refreshHistory();
  if (!state.messages.length) renderHero();
}

init();
