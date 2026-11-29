import { h } from "./dom.js";
import { icons } from "./icons.js";
import { api } from "./api.js";
import { host, longDate, recheckPrompt, seconds, shortModel } from "./format.js";

export const VERDICT_LABEL = { unverified: "Unverified", unchanged: "Unchanged", changed: "Changed", unverifiable: "Unverifiable" };

export function badge(status) {
  return h("span", { class: `verdict ${status}` }, VERDICT_LABEL[status] ?? status);
}

function shell(title, sub, ...actions) {
  const close = () => {
    root.classList.add("leaving");
    setTimeout(() => root.remove(), 160);
    document.removeEventListener("keydown", onKey);
  };
  const onKey = (e) => e.key === "Escape" && (e.stopPropagation(), close());
  const body = h("div", { class: "panel-body" });
  const panel = h(
    "div",
    { class: "panel", role: "dialog", "aria-modal": "true", "aria-label": title },
    h("header", { class: "panel-head" }, h("div", {}, h("h2", {}, title), sub ? h("p", {}, sub) : null), h("div", { class: "panel-actions" }, ...actions, h("button", { class: "icon-btn", type: "button", "aria-label": "Close", html: icons.close, onClick: close }))),
    body,
  );
  const root = h("div", { class: "overlay" }, h("div", { class: "overlay-bg", onClick: close }), panel);
  document.body.append(root);
  document.addEventListener("keydown", onKey);
  return { body, close, setSub: (t) => (panel.querySelector(".panel-head p").textContent = t) };
}

function row(label, value) {
  return h("div", { class: "kv" }, h("span", {}, label), h("b", {}, value));
}

function section(title, ...kids) {
  return h("section", { class: "tsec" }, h("h3", {}, title), ...kids);
}

export async function openTrace(userId, id) {
  const { body } = shell("Request trace", "What the agent did for this answer");
  body.append(h("p", { class: "panel-empty" }, "Loading…"));
  try {
    const t = await api.trace(userId, id);
    const total = Math.max(1, t.phases.recallMs + t.phases.modelMs + t.phases.searchMs + t.phases.postMs);
    const parts = [
      ["recall", "Memory recall", t.phases.recallMs],
      ["search", "Web search", t.phases.searchMs],
      ["model", "Model", t.phases.modelMs],
      ["post", "Claims and checks", t.phases.postMs],
    ];
    body.replaceChildren(
      h("div", { class: "kvs" }, row("Total", seconds(t.totalMs)), row("Model", shortModel(t.model)), row("Tokens in / out", `${t.usage.inputTokens} / ${t.usage.outputTokens}`), row("Searches", String(t.searches.reduce((n, s) => n + s.queries.length, 0)))),
      section(
        "Where the time went",
        h("div", { class: "bar" }, parts.map(([k, , ms]) => h("i", { class: k, style: `width:${(ms / total) * 100}%`, title: `${ms} ms` }))),
        h("div", { class: "legend" }, parts.map(([k, label, ms]) => h("span", {}, h("i", { class: `dot ${k}` }), `${label} ${ms} ms`))),
      ),
      section(
        "Memory",
        t.recall.recalled.length
          ? h("ul", { class: "tlist" }, t.recall.recalled.map((r) => h("li", {}, h("b", {}, `${r.reason} match`), ` ${longDate(r.ts)}: ${r.question}`)))
          : h("p", { class: "muted" }, "No earlier exchange was recalled."),
        t.recall.note ? h("p", { class: "muted" }, t.recall.note) : null,
        t.recall.claimsInjected ? h("p", { class: "muted" }, `${t.recall.claimsInjected} earlier claims were handed to the model as hypotheses.`) : null,
      ),
      section("Model attempts", h("ul", { class: "tlist" }, t.attempts.map((a) => h("li", {}, h("b", {}, shortModel(a.model)), ` ${a.ok ? "ok" : "failed"} in ${seconds(a.ms)}${a.error ? `: ${a.error}` : ""}`)))),
      t.searches.length
        ? section(
            "Searches",
            h(
              "ul",
              { class: "tlist" },
              t.searches.flatMap((s) =>
                s.queries.map((q, i) => {
                  const r = s.results[i];
                  return h("li", {}, h("b", {}, q.query), q.since ? ` since ${q.since}` : "", r ? ` → ${r.error ? `failed (${r.error})` : `${r.count} results via ${r.provider ?? "?"}`}${r.relaxed ? ", date filter widened" : ""}${r.flagged ? `, ${r.flagged} poisoned removed` : ""}` : "");
                }),
              ),
            ),
          )
        : null,
      section(
        "After the answer",
        h("ul", { class: "tlist" }, h("li", {}, `Citations: ${t.citations.supported} supported, ${t.citations.weak} weak, ${t.citations.unretrieved} not retrieved`), h("li", {}, `${t.claimsLogged} claims logged`), h("li", {}, `Re-check verdicts: ${t.verdicts.unchanged} unchanged, ${t.verdicts.changed} changed, ${t.verdicts.unverifiable} unverifiable`), t.flagged ? h("li", {}, `${t.flagged} search results looked like prompt injection and were removed`) : null),
      ),
    );
  } catch (e) {
    body.replaceChildren(h("p", { class: "panel-empty" }, e.message));
  }
}

export async function openLedger(userId, { onRecheck, onChange }) {
  const file = h("input", { type: "file", accept: "application/json", hidden: true });
  const exportLink = h("a", { class: "panel-btn", href: api.exportUrl(userId), download: "mnemorgue-memory.json" }, h("span", { html: icons.download }), "Export");
  const importBtn = h("button", { class: "panel-btn", type: "button", onClick: () => file.click() }, h("span", { html: icons.upload }), "Import");
  const { body, close, setSub } = shell("Claims ledger", "Every claim the agent has logged, with its re-check history", exportLink, importBtn, file);

  const render = (claims) => {
    setSub(`${claims.length} ${claims.length === 1 ? "claim" : "claims"} logged`);
    if (!claims.length) {
      body.replaceChildren(h("p", { class: "panel-empty" }, "No claims yet. After a search-backed answer, the agent logs the checkable facts here."));
      return;
    }
    body.replaceChildren(
      h(
        "ul",
        { class: "ledger" },
        claims.map((c) => {
          const last = c.checks.at(-1);
          const item = h(
            "li",
            { class: "ledger-item" },
            h(
              "div",
              { class: "ledger-main" },
              h("div", { class: "ledger-top" }, badge(c.status), h("span", { class: `conf ${c.confidence}` }), h("span", { class: "ledger-date" }, longDate(c.asOf))),
              h("p", { class: "ledger-text" }, c.text),
              h("p", { class: "ledger-q" }, `From: ${c.question}`),
              c.sourceUrl ? h("a", { class: "ledger-src", href: c.sourceUrl, target: "_blank", rel: "noopener noreferrer" }, host(c.sourceUrl)) : h("span", { class: "no-src" }, "no source"),
              c.checks.length
                ? h(
                    "ul",
                    { class: "history-checks" },
                    h("li", {}, h("span", { class: "verdict unverified" }, "Said"), h("span", {}, `${longDate(c.asOf)}: ${c.text}`)),
                    c.checks.map((k) => h("li", {}, badge(k.verdict), h("span", {}, `${longDate(k.ts)}${k.now ? `: ${k.now}` : ""}`), k.evidenceUrl ? h("a", { href: k.evidenceUrl, target: "_blank", rel: "noopener noreferrer" }, host(k.evidenceUrl)) : null)),
                  )
                : null,
            ),
            h(
              "div",
              { class: "ledger-actions" },
              h("button", { class: "mini", type: "button", onClick: () => { close(); onRecheck(recheckPrompt(c.asOf, c.text)); } }, h("span", { html: icons.retry }), last ? "Re-check again" : "Re-check"),
              h("button", { class: "mini danger", type: "button", "aria-label": "Delete claim", html: icons.trash, onClick: async () => { await api.deleteClaim(userId, c.id).catch(() => {}); item.remove(); onChange?.(); refresh(); } }),
            ),
          );
          return item;
        }),
      ),
    );
  };

  const refresh = async () => {
    try {
      render((await api.claims(userId)).claims);
    } catch (e) {
      body.replaceChildren(h("p", { class: "panel-empty" }, e.message));
    }
  };

  file.addEventListener("change", async () => {
    const f = file.files?.[0];
    if (!f) return;
    try {
      const result = await api.import(userId, JSON.parse(await f.text()));
      setSub(`Imported ${result.turns} exchanges and ${result.claims} claims (${result.skipped} skipped)`);
      onChange?.();
      setTimeout(refresh, 1400);
    } catch (e) {
      setSub(`Import failed: ${e.message}`);
    }
    file.value = "";
  });

  body.append(h("p", { class: "panel-empty" }, "Loading…"));
  await refresh();
}
