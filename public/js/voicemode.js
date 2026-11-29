import { createLiveSpeaker, spokenSummary } from "./voice.js";

const LABELS = { listening: "Listening…", thinking: "Thinking…", speaking: "Speaking…" };
const MAX_MISSES = 2;

export function createVoiceMode({ root, orb, status, caption, log, closeButton, recorder, send, speak, stopSpeaking, toast }) {
  let active = false;
  let mode = "idle";
  let misses = 0;
  let token = 0;

  const plain = (md) =>
    md
      .replace(/```[\s\S]*?```/g, "")
      .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
      .replace(/^\s*\|?[\s:|-]+\|[\s:|-]*$/gm, "")
      .replace(/^\s*\|(.+)\|\s*$/gm, (_, row) => row.split("|").map((c) => c.trim()).filter(Boolean).join("  ·  "))
      .replace(/\n{3,}/g, "\n\n")
      .replace(/^#{1,6}\s*/gm, "")
      .replace(/(\*\*|__|`)/g, "")
      .replace(/^\s*[-*]\s+/gm, "• ")
      .trim();

  const addTurn = (who, text) => {
    const row = document.createElement("div");
    row.className = `vm-turn ${who}`;
    const label = document.createElement("b");
    label.textContent = who === "you" ? "You" : "Mnemorgue";
    const body = document.createElement("p");
    body.textContent = text;
    row.append(label, body);
    log.append(row);
    log.scrollTop = log.scrollHeight;
  };

  const setMode = (next) => {
    mode = next;
    root.dataset.mode = next;
    status.textContent = LABELS[next] ?? "";
    orb.style.setProperty("--level", "0");
  };

  const level = (value) => {
    if (active && mode === "listening") orb.style.setProperty("--level", value.toFixed(3));
  };

  const beat = (value) => {
    if (!active || mode !== "speaking") return;
    if (typeof value === "number") {
      orb.style.setProperty("--level", Math.min(0.9, 0.1 + value * 0.9).toFixed(3));
      return;
    }
    orb.style.setProperty("--level", "0.55");
    setTimeout(() => active && mode === "speaking" && orb.style.setProperty("--level", "0.12"), 120);
  };

  const onKey = (e) => {
    if (e.key === "Escape") close();
  };

  const listen = async () => {
    if (!active) return;
    setMode("listening");
    const ok = await recorder.start();
    if (!ok && active) close();
  };

  function close() {
    if (!active) return;
    active = false;
    token++;
    recorder.cancel();
    stopSpeaking();
    setMode("idle");
    root.hidden = true;
    document.body.classList.remove("voice-open");
    document.removeEventListener("keydown", onKey);
  }

  const open = (greeting) => {
    if (active) return;
    active = true;
    misses = 0;
    caption.textContent = "";
    log.replaceChildren();
    root.hidden = false;
    document.body.classList.add("voice-open");
    document.addEventListener("keydown", onKey);
    if (!greeting) return listen();
    addTurn("bot", greeting);
    setMode("speaking");
    const mine = ++token;
    speak(greeting, {
      onBeat: beat,
      onEnd: () => {
        if (mine === token && active && mode === "speaking") listen();
      },
    });
  };

  const heard = (text) => {
    caption.textContent = "";
    addTurn("you", text);
    setMode("thinking");
    send(text, true);
  };

  const answered = (markdown) => {
    misses = 0;
    const spoken = spokenSummary(markdown);
    caption.textContent = "";
    addTurn("bot", plain(markdown));
    setMode("speaking");
    const mine = ++token;
    speak(spoken, {
      onBeat: beat,
      onEnd: () => {
        if (mine === token && active && mode === "speaking") listen();
      },
    });
  };

  const live = () => {
    const mine = ++token;
    let began = false;
    const begin = () => {
      if (began) return;
      began = true;
      caption.textContent = "";
      setMode("speaking");
    };
    const speaker = createLiveSpeaker({
      onBeat: beat,
      onEnd: () => {
        if (mine === token && active && mode === "speaking") listen();
      },
    });
    return {
      push(markdown) {
        if (!active || mine !== token) return;
        begin();
        speaker.push(markdown);
      },
      finish(markdown) {
        if (!active || mine !== token) return;
        misses = 0;
        begin();
        addTurn("bot", plain(markdown));
        speaker.finish(markdown);
      },
    };
  };

  const failed = (message) => {
    stopSpeaking();
    toast(message);
    if (++misses >= MAX_MISSES) return close();
    setTimeout(listen, 400);
  };

  const missed = (message) => {
    if (/^Microphone/.test(message)) {
      toast(message);
      return close();
    }
    if (++misses >= MAX_MISSES) {
      toast("Voice mode ended because I could not hear you.");
      return close();
    }
    caption.textContent = message;
    listen();
  };

  orb.addEventListener("click", () => {
    if (mode === "listening") recorder.stop();
    else if (mode === "speaking") {
      token++;
      stopSpeaking();
      listen();
    }
  });
  closeButton.addEventListener("click", close);

  return {
    open,
    close,
    heard,
    answered,
    live,
    failed,
    missed,
    level,
    get active() {
      return active;
    },
  };
}
