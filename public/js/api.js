const ID = /^[A-Za-z0-9_-]{1,64}$/;

export function getUserId() {
  const fromUrl = new URLSearchParams(location.search).get("user");
  try {
    if (fromUrl && ID.test(fromUrl)) {
      localStorage.setItem("mnemorgue.user", fromUrl);
      return fromUrl;
    }
    let id = localStorage.getItem("mnemorgue.user");
    if (!id || !ID.test(id)) {
      id = crypto.randomUUID();
      localStorage.setItem("mnemorgue.user", id);
    }
    return id;
  } catch {
    return fromUrl && ID.test(fromUrl) ? fromUrl : crypto.randomUUID();
  }
}

export const timezone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

async function json(res) {
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `Request failed (${res.status})`);
  return body;
}

const q = (userId) => `userId=${encodeURIComponent(userId)}`;

export const api = {
  memo: (messages, tz) => fetch("/api/memo", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ messages, tz }) }).then(json),
  health: () => fetch("/api/health").then(json),
  conversations: (userId) => fetch(`/api/conversations?${q(userId)}`).then(json),
  conversation: (userId, id) => fetch(`/api/conversations/${encodeURIComponent(id)}?${q(userId)}`).then(json),
  remove: (userId, id) => fetch(`/api/conversations/${encodeURIComponent(id)}?${q(userId)}`, { method: "DELETE" }).then(json),
  claims: (userId) => fetch(`/api/claims?${q(userId)}`).then(json),
  deleteClaim: (userId, id) => fetch(`/api/claims/${encodeURIComponent(id)}?${q(userId)}`, { method: "DELETE" }).then(json),
  trace: (userId, id) => fetch(`/api/traces/${encodeURIComponent(id)}?${q(userId)}`).then(json),
  exportUrl: (userId) => `/api/export?${q(userId)}`,
  import: (userId, payload) =>
    fetch(`/api/import?${q(userId)}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) }).then(json),
  documents: (userId, conversationId) => fetch(`/api/documents?${q(userId)}&conversationId=${encodeURIComponent(conversationId)}`).then(json),
  removeDocument: (userId, id) => fetch(`/api/documents/${encodeURIComponent(id)}?${q(userId)}`, { method: "DELETE" }).then(json),
  uploadDocuments: (userId, conversationId, entries) => {
    const form = new FormData();
    for (const { file, path } of entries) {
      form.append("files", file, file.name);
      form.append("paths", path);
    }
    return fetch(`/api/documents?${q(userId)}&conversationId=${encodeURIComponent(conversationId)}`, { method: "POST", body: form }).then(json);
  },
};

export async function streamChat(payload, onEvent, signal) {
  const res = await fetch("/api/chat", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
    signal,
  });
  if (!res.ok || !res.body) await json(res);

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  const flush = (block) => {
    const data = block
      .split("\n")
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trimStart())
      .join("\n");
    if (!data) return;
    try {
      onEvent(JSON.parse(data));
    } catch {}
  };
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let cut;
    while ((cut = buffer.indexOf("\n\n")) !== -1) {
      flush(buffer.slice(0, cut));
      buffer = buffer.slice(cut + 2);
    }
  }
  if (buffer.trim()) flush(buffer);
}
