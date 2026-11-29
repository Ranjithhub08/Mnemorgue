import { h } from "./dom.js";
import { icons } from "./icons.js";
import { paint } from "./markdown.js";
import { host, recheckAnswerPrompt, recheckPrompt, seconds, shortDay, shortModel, sinceLabel } from "./format.js";
import { badge } from "./panels.js";

export function userMessage(text) {
  return h("article", { class: "msg user" }, h("div", { class: "bubble" }, text));
}

const CONFIDENCE = { high: "High confidence", medium: "Medium confidence", low: "Low confidence" };

function chip(label, extra) {
  return h("span", { class: "chip" }, label, extra);
}

function copyButton(getText) {
  const label = h("span", {}, "Copy");
  const button = h("button", { class: "meta-btn", type: "button" });
  button.innerHTML = icons.copy;
  button.append(label);
  button.addEventListener("click", async () => {
    await navigator.clipboard?.writeText(getText()).catch(() => {});
    label.textContent = "Copied";
    setTimeout(() => (label.textContent = "Copy"), 1200);
  });
  return button;
}

export function createAssistant(handlers = {}) {
  const avatar = h("div", { class: "avatar", html: icons.mark });
  const status = h("div", { class: "status" }, h("span", { class: "orb" }), h("span", { class: "status-text" }, "Thinking"));
  const traceList = h("ul", { class: "trace-list" });
  const traceHead = h("button", { class: "trace-head", type: "button", "aria-expanded": "true" });
  const trace = h("div", { class: "trace", hidden: true }, traceHead, traceList);
  const body = h("div", { class: "prose" });
  const sourcesEl = h("div", { class: "sources", hidden: true });
  const rechecksEl = h("div", { class: "rechecks", hidden: true });
  const stripEl = h("div", { class: "strip", hidden: true });
  const claimsEl = h("div", { class: "claims-slot" });
  const meta = h("div", { class: "meta", hidden: true });
  const content = h("div", { class: "content" }, trace, status, body, rechecksEl, sourcesEl, stripEl, claimsEl, meta);
  const root = h("article", { class: "msg assistant streaming" }, avatar, content);

  const state = { raw: "", frame: 0, stepsOpen: true, memory: 0, notes: 0, searches: 0, sources: 0, ms: 0, searchRows: [], current: null, question: "", ts: 0, traceId: "", claimEls: new Map(), hasClaims: false, list: [], claimList: [], verdictCount: {} };
  const renderStrip = () => {
    const pills = [];
    const count = (k) => state.list.filter((s) => s.check === k).length;
    if (count("supported")) pills.push(["ok", `${count("supported")} supported ${count("supported") === 1 ? "citation" : "citations"}`]);
    if (count("weak")) pills.push(["warn", `${count("weak")} weak`]);
    if (count("unretrieved")) pills.push(["bad", `${count("unretrieved")} not retrieved`]);
    const low = state.claimList.filter((c) => c.confidence === "low").length;
    if (state.claimList.length) pills.push(["", `${state.claimList.length} ${state.claimList.length === 1 ? "claim" : "claims"} logged${low ? `, ${low} low confidence` : ""}`]);
    for (const k of ["unchanged", "changed", "unverifiable"]) if (state.verdictCount[k]) pills.push([k, `${state.verdictCount[k]} ${k}`]);
    stripEl.hidden = !pills.length;
    stripEl.replaceChildren(...pills.map(([k, t]) => h("span", { class: `pill ${k}` }, t)));
  };

  const setStatus = (text) => (status.querySelector(".status-text").textContent = text);

  const toggleTrace = (open) => {
    state.stepsOpen = open;
    trace.classList.toggle("collapsed", !open);
    traceHead.setAttribute("aria-expanded", String(open));
  };
  traceHead.addEventListener("click", () => toggleTrace(!state.stepsOpen));

  const summary = () => {
    const parts = [];
    if (state.memory) parts.push(`Recalled ${state.memory} earlier ${state.memory === 1 ? "exchange" : "exchanges"}`);
    else if (state.notes) parts.push("Checked memory");
    if (state.searches) parts.push(`${state.searches} ${state.searches === 1 ? "search" : "searches"}`);
    if (state.sources) parts.push(`${state.sources} cited`);
    return parts.join(" · ") || "Working";
  };
  const renderHead = () => {
    traceHead.replaceChildren(h("span", { class: "trace-title" }, summary()), h("span", { class: "trace-chevron", html: icons.chevron }));
  };

  const step = (icon, kind, ...kids) => {
    trace.hidden = false;
    const li = h("li", { class: `step ${kind}` }, h("span", { class: "step-icon", html: icon }), h("div", { class: "step-body" }, ...kids));
    traceList.append(li);
    renderHead();
    return li;
  };

  let lastMeta = {};
  const renderMeta = (ev) => {
    if (ev) lastMeta = ev;
    meta.hidden = false;
    const kids = [];
    if (lastMeta.stamp) kids.push(h("span", { class: "meta-item" }, lastMeta.stamp));
    if (lastMeta.model) kids.push(h("span", { class: "meta-item" }, shortModel(lastMeta.model)));
    if (lastMeta.ms) kids.push(h("span", { class: "meta-item" }, seconds(lastMeta.ms)));
    const right = h("span", { class: "meta-right" });
    if (handlers.onRecheck && state.question && state.ts) {
      right.append(h("button", { class: "meta-btn", type: "button", onClick: () => handlers.onRecheck(recheckAnswerPrompt(state.ts, state.question)) }, h("span", { html: icons.retry }), "Re-check"));
    }
    if (state.traceId && handlers.onTrace) right.append(h("button", { class: "meta-btn", type: "button", onClick: () => handlers.onTrace(state.traceId) }, h("span", { html: icons.pulse }), "Trace"));
    right.append(copyButton(() => state.raw));
    meta.replaceChildren(...kids, right);
  };

  const repaint = () => {
    state.frame = 0;
    paint(body, state.raw);
  };

  const ctl = {
    el: root,

    memory(ev) {
      state.memory = ev.recalled.length;
      state.notes += ev.note ? 1 : 0;
      if (ev.recalled.length) {
        step(
          icons.brain,
          "memory",
          h("div", { class: "step-title" }, `Recalled ${ev.recalled.length} earlier ${ev.recalled.length === 1 ? "exchange" : "exchanges"}`),
          h(
            "div",
            { class: "step-chips" },
            ev.recalled.map((r) => h("span", { class: "chip memory-chip", title: r.question }, h("b", {}, shortDay(r.ts)), r.question)),
          ),
        );
      }
      if (ev.note) step(icons.warn, "warn", h("div", { class: "step-title" }, "No matching record"), h("div", { class: "step-note" }, ev.note));
      renderHead();
    },

    model(ev) {
      if (ev.fallback) step(icons.retry, "info", h("div", { class: "step-title" }, `Primary model was busy, switched to ${shortModel(ev.id)}`));
    },

    search(ev) {
      state.searches += ev.queries.length;
      setStatus("Searching the web");
      const chips = h("div", { class: "step-chips" });
      const rows = ev.queries.map((q) => {
        const badge = h("span", { class: "badge pending" }, "…");
        const el = h("span", { class: "chip query-chip" }, q.query, q.since ? h("em", {}, `since ${sinceLabel(q.since)}`) : null, badge);
        chips.append(el);
        return { query: q.query, badge, el };
      });
      const li = step(icons.search, "search running", h("div", { class: "step-title" }, `Searching the web (${ev.queries.length} ${ev.queries.length === 1 ? "query" : "queries"})`), chips);
      state.current = { li, rows };
      renderHead();
    },

    results(ev) {
      setStatus("Reading results");
      const cur = state.current;
      if (!cur) return;
      for (const r of ev.results) {
        const row = cur.rows.find((x) => x.query === r.query) ?? cur.rows.shift();
        if (!row) continue;
        row.badge.classList.remove("pending");
        if (r.error) {
          row.el.classList.add("bad");
          row.badge.textContent = "failed";
          row.el.title = r.error;
        } else {
          row.badge.textContent = `${r.count}`;
          row.el.title = `${r.count} results${r.provider ? ` via ${r.provider}` : ""}${r.relaxed ? ". The date filter found nothing, so it was widened." : ""}`;
          if (r.relaxed) row.el.classList.add("relaxed");
        }
      }
      cur.li.classList.remove("running");
      cur.li.querySelector(".step-icon").innerHTML = icons.check;
      state.current = null;
    },

    searchFailed() {
      step(icons.warn, "warn", h("div", { class: "step-title" }, "Search failed, continuing without it"));
    },

    delta(text) {
      if (!state.raw) {
        status.hidden = true;
      }
      state.raw += text;
      if (!state.frame) state.frame = requestAnimationFrame(repaint);
    },

    sources(list) {
      state.list = list;
      renderStrip();
      state.sources = list.length;
      renderHead();
      if (!list.length) return;
      sourcesEl.hidden = false;
      sourcesEl.replaceChildren(
        h("span", { class: "sources-label" }, "Sources"),
        ...list.map((s, i) => {
          const warn = s.check === "weak" || s.check === "unretrieved";
          const note = s.check === "weak" ? "The retrieved snippet does not clearly support the sentence that cites this." : s.check === "unretrieved" ? "This URL was not in any search result." : s.title;
          return h(
            "a",
            { class: `source${warn ? " warn" : ""}${s.kind === "official" ? " official" : ""}`, href: s.url, target: "_blank", rel: "noopener noreferrer", title: note },
            h("span", { class: "source-n" }, i + 1),
            h("span", { class: "source-host" }, host(s.url)),
            s.kind === "official" ? h("span", { class: "source-flag ok" }, "official") : null,
            s.kind === "community" ? h("span", { class: "source-flag" }, "community") : null,
            warn ? h("span", { class: "source-flag bad" }, s.check === "weak" ? "weak support" : "not retrieved") : null,
          );
        }),
      );
    },

    done(ev) {
      status.hidden = true;
      cancelAnimationFrame(state.frame);
      repaint();
      root.classList.remove("streaming");
      state.ms = ev.ms;
      for (const li of traceList.querySelectorAll(".running")) li.classList.remove("running");
      if (state.memory || state.searches) toggleTrace(false);
      else trace.hidden = true;
      meta.hidden = false;
      renderMeta(ev);
    },

    claims(list) {
      if (!list.length) return;
      state.hasClaims = true;
      state.claimList = list;
      renderStrip();
      const items = list.map((c) => {
        const verdictSlot = h("span", { class: "claim-verdict" });
        const nowLine = h("span", { class: "claim-now" });
        const li = h(
          "li",
          { class: "claim" },
          h("span", { class: `conf ${c.confidence}`, title: CONFIDENCE[c.confidence] }),
          h(
            "div",
            { class: "claim-main" },
            h("span", { class: "claim-text" }, c.text),
            h("span", { class: "claim-meta" }, verdictSlot, c.sourceUrl ? h("a", { href: c.sourceUrl, target: "_blank", rel: "noopener noreferrer" }, host(c.sourceUrl)) : h("span", { class: "no-src" }, "no source"), handlers.onRecheck ? h("button", { class: "mini", type: "button", onClick: () => handlers.onRecheck(recheckPrompt(state.ts || Date.now(), c.text)) }, h("span", { html: icons.retry }), "Re-check") : null),
            nowLine,
          ),
        );
        state.claimEls.set(c.id, { verdictSlot, nowLine });
        verdictSlot.replaceChildren(badge(c.status ?? "unverified"));
        const last = c.checks?.at(-1);
        if (last) ctl.verdicts([{ claimId: c.id, verdict: last.verdict, now: last.now, evidenceUrl: last.evidenceUrl, ts: last.ts }]);
        return li;
      });
      claimsEl.replaceChildren(
        h(
          "details",
          { class: "claims" },
          h("summary", {}, h("span", { class: "claims-title" }, `${list.length} ${list.length === 1 ? "claim" : "claims"} logged for re-checking`), h("span", { class: "claims-sub" }, "unverified until checked again")),
          h("ul", {}, items),
        ),
      );
    },

    verdicts(list) {
      for (const v of list) {
        state.verdictCount[v.verdict] = (state.verdictCount[v.verdict] ?? 0) + 1;
        const slot = state.claimEls.get(v.claimId);
        if (!slot) {
          rechecksEl.hidden = false;
          if (!rechecksEl.firstChild) rechecksEl.append(h("div", { class: "rechecks-title" }, "Re-checked against today's sources"));
          rechecksEl.append(
            h(
              "div",
              { class: "recheck" },
              badge(v.verdict),
              h("div", {}, h("span", { class: "recheck-text" }, v.text || "Earlier claim"), v.now ? h("span", { class: "claim-now" }, `Now: ${v.now}`, v.evidenceUrl ? " " : "", v.evidenceUrl ? h("a", { href: v.evidenceUrl, target: "_blank", rel: "noopener noreferrer" }, host(v.evidenceUrl)) : null) : null),
            ),
          );
          continue;
        }
        slot.verdictSlot.replaceChildren(badge(v.verdict));
        slot.nowLine.replaceChildren();
        if (v.now) slot.nowLine.append(`Now: ${v.now}`);
        if (v.evidenceUrl) slot.nowLine.append(" ", h("a", { href: v.evidenceUrl, target: "_blank", rel: "noopener noreferrer" }, host(v.evidenceUrl)));
      }
      renderStrip();
      const details = claimsEl.querySelector("details");
      if (details && list.length) details.open = true;
    },

    text() {
      return state.raw;
    },

    trace(id) {
      state.traceId = id;
      renderMeta();
    },

    setContext(question, ts) {
      state.question = question;
      state.ts = ts;
    },

    error(message, onRetry) {
      status.hidden = true;
      cancelAnimationFrame(state.frame);
      root.classList.remove("streaming");
      for (const li of traceList.querySelectorAll(".running")) li.classList.remove("running");
      const retry = onRetry ? h("button", { class: "retry", type: "button", html: `${icons.retry}<span>Try again</span>`, onClick: onRetry }) : null;
      body.after(h("div", { class: "error-card", role: "alert" }, h("span", { class: "error-icon", html: icons.warn }), h("div", {}, h("strong", {}, "That did not go through"), h("p", {}, message)), retry));
    },

    stopped() {
      status.hidden = true;
      cancelAnimationFrame(state.frame);
      root.classList.remove("streaming");
      for (const li of traceList.querySelectorAll(".running")) li.classList.remove("running");
      if (state.raw) repaint();
      body.after(h("p", { class: "stopped" }, "Stopped. Nothing from this reply was saved."));
    },

    hydrate(m) {
      status.hidden = true;
      root.classList.remove("streaming");
      state.raw = m.content;
      state.ts = m.ts ?? 0;
      state.question = m.question ?? "";
      repaint();
      if (m.searches?.length) {
        state.searches = m.searches.length;
        step(icons.search, "search", h("div", { class: "step-title" }, `Searched the web (${m.searches.length} ${m.searches.length === 1 ? "query" : "queries"})`), h("div", { class: "step-chips" }, m.searches.map((s) => chip(s))));
        toggleTrace(false);
      }
      ctl.sources(m.sources ?? []);
      ctl.claims(m.claims ?? []);
      if (m.ts) {
        renderMeta({ stamp: new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(m.ts)) });
      }
    },
  };

  renderHead();
  return ctl;
}
