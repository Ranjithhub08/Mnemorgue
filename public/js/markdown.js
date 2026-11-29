import { marked } from "/vendor/marked.js";
import DOMPurify from "/vendor/purify.js";
import { h } from "./dom.js";
import { icons } from "./icons.js";

marked.setOptions({ gfm: true, breaks: false });

DOMPurify.addHook("afterSanitizeAttributes", (node) => {
  if (node.tagName === "A") {
    node.setAttribute("target", "_blank");
    node.setAttribute("rel", "noopener noreferrer");
  }
});

export function renderMarkdown(text) {
  const html = marked.parse(text ?? "", { async: false });
  return DOMPurify.sanitize(html, { ALLOWED_URI_REGEXP: /^https?:/i, FORBID_TAGS: ["style", "form", "input", "button"], FORBID_ATTR: ["style"] });
}

function enhance(root) {
  for (const table of root.querySelectorAll("table")) {
    if (table.parentElement?.classList.contains("table-wrap")) continue;
    const wrap = h("div", { class: "table-wrap" });
    table.replaceWith(wrap);
    wrap.append(table);
  }
  for (const pre of root.querySelectorAll("pre")) {
    if (pre.parentElement?.classList.contains("code-block")) continue;
    const code = pre.querySelector("code");
    const lang = (code?.className.match(/language-([\w-]+)/) ?? [])[1] ?? "";
    const button = h("button", { class: "copy-code", type: "button", "aria-label": "Copy code", html: icons.copy });
    button.addEventListener("click", async () => {
      await navigator.clipboard?.writeText(code?.textContent ?? "").catch(() => {});
      button.classList.add("done");
      setTimeout(() => button.classList.remove("done"), 1200);
    });
    const block = h("div", { class: "code-block" }, h("div", { class: "code-head" }, h("span", {}, lang || "code"), button));
    pre.replaceWith(block);
    block.append(pre);
  }
}

export function paint(el, text) {
  el.innerHTML = renderMarkdown(text);
  enhance(el);
}
