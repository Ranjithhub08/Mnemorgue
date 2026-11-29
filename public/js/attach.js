import { h } from "./dom.js";
import { icons } from "./icons.js";

const TEXT_EXT = new Set(
  "txt md markdown rst csv tsv json jsonl yaml yml toml ini cfg conf xml html htm css scss log sql sh bash zsh js mjs cjs jsx ts tsx py rb go rs java kt swift c h cc cpp hpp cs php lua r tex srt vtt pdf".split(" "),
);
const SKIP_DIRS = new Set(["node_modules", ".git", "dist", "build", ".next", "__pycache__", ".venv", "venv", "coverage", ".idea", ".vscode"]);
const SKIP_FILES = /^(\.env.*|package-lock\.json|yarn\.lock|pnpm-lock\.yaml|\.ds_store)$/i;
const MAX_FILES = 60;

function usable(path) {
  const parts = path.split("/").filter(Boolean);
  if (parts.slice(0, -1).some((p) => SKIP_DIRS.has(p) || p.startsWith("."))) return false;
  const file = parts.at(-1) ?? "";
  if (!file || file.startsWith(".") || SKIP_FILES.test(file)) return false;
  const dot = file.lastIndexOf(".");
  return dot > 0 && TEXT_EXT.has(file.slice(dot + 1).toLowerCase());
}

function groupOf(docs) {
  const groups = new Map();
  for (const d of docs) {
    const slash = d.name.indexOf("/");
    const key = slash > 0 ? d.name.slice(0, slash) : d.name;
    const g = groups.get(key) ?? { label: key, folder: slash > 0, ids: [] };
    g.ids.push(d.id);
    groups.set(key, g);
  }
  return [...groups.values()];
}

export function createAttach({ button, menu, filesInput, folderInput, chips, context, api, toast }) {
  let groups = [];

  const paint = () => {
    chips.hidden = groups.length === 0;
    chips.replaceChildren(
      ...groups.map((g) =>
        h(
          "span",
          { class: "chip", title: g.folder ? `${g.label}/ (${g.ids.length} files)` : g.label },
          h("span", { class: "chip-icon", html: g.folder ? icons.folder : icons.file }),
          h("span", { class: "chip-name" }, g.folder ? `${g.label} · ${g.ids.length} ${g.ids.length === 1 ? "file" : "files"}` : g.label),
          h("button", { class: "chip-x", type: "button", "aria-label": `Remove ${g.label}`, html: icons.close, onClick: () => remove(g) }),
        ),
      ),
    );
  };

  async function remove(g) {
    const { userId } = context();
    groups = groups.filter((x) => x !== g);
    paint();
    await Promise.all(g.ids.map((id) => api.removeDocument(userId, id).catch(() => {})));
  }

  async function load() {
    const { userId, conversationId } = context();
    try {
      const { documents } = await api.documents(userId, conversationId);
      groups = groupOf(documents);
    } catch {
      groups = [];
    }
    paint();
  }

  function reset() {
    groups = [];
    paint();
  }

  async function upload(fileList) {
    const all = [...fileList];
    const entries = all.map((file) => ({ file, path: file.webkitRelativePath || file.name })).filter((e) => usable(e.path));
    if (!entries.length) {
      toast(all.length ? "None of those files can be read. PDFs and text or code files work." : "Nothing was selected.");
      return;
    }
    const picked = entries.slice(0, MAX_FILES);
    toast(`Reading ${picked.length} ${picked.length === 1 ? "file" : "files"}…`);
    const { userId, conversationId } = context();
    try {
      const out = await api.uploadDocuments(userId, conversationId, picked);
      const known = new Set(groups.flatMap((g) => g.ids));
      const fresh = out.documents.filter((d) => !known.has(d.id));
      const merged = new Map(groups.map((g) => [g.label, g]));
      for (const g of groupOf(fresh)) {
        const old = merged.get(g.label);
        if (old) old.ids.push(...g.ids);
        else merged.set(g.label, g);
      }
      groups = [...merged.values()];
      paint();
      const dropped = all.length - out.documents.length;
      if (!out.documents.length) toast(out.skipped[0] ? `Could not attach: ${out.skipped[0].reason}.` : "Nothing could be attached.");
      else toast(dropped > 0 ? `Attached ${out.documents.length}. Skipped ${dropped} that could not be used.` : `Attached ${out.documents.length} ${out.documents.length === 1 ? "file" : "files"}.`);
    } catch (e) {
      toast(e.message || "Upload failed.");
    }
  }

  const close = () => {
    menu.hidden = true;
    button.setAttribute("aria-expanded", "false");
  };

  button.innerHTML = icons.clip;
  button.setAttribute("aria-haspopup", "menu");
  button.setAttribute("aria-expanded", "false");
  button.addEventListener("click", (e) => {
    e.stopPropagation();
    menu.hidden = !menu.hidden;
    button.setAttribute("aria-expanded", String(!menu.hidden));
  });
  menu.querySelector("[data-pick=files]").addEventListener("click", () => {
    close();
    filesInput.click();
  });
  menu.querySelector("[data-pick=folder]").addEventListener("click", () => {
    close();
    folderInput.click();
  });
  menu.querySelector("[data-pick=files] .menu-icon").innerHTML = icons.file;
  menu.querySelector("[data-pick=folder] .menu-icon").innerHTML = icons.folder;
  for (const input of [filesInput, folderInput]) {
    input.addEventListener("change", async () => {
      const list = [...input.files];
      input.value = "";
      if (list.length) await upload(list);
    });
  }
  document.addEventListener("click", (e) => {
    if (!menu.hidden && !menu.contains(e.target)) close();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") close();
  });

  return { load, reset };
}
