// Saves files to Munetios Drive through its upload API (chunked, resumable on the server side).
// Unlocked Drive files are encrypted at rest by Drive. Requires a signed-in account and a running Drive service.
const BASE = "/api/drive/v1";
const CHUNK = 8 * 1024 * 1024;

export async function driveAvailable() {
  try {
    const response = await fetch(BASE + "/uploads", { credentials: "same-origin", cache: "no-store" });
    if (response.ok) return "available";
    return response.status === 401 ? "signedOut" : "unavailable";
  } catch { return "unavailable"; }
}

async function sha256Hex(data) {
  const digest = await crypto.subtle.digest("SHA-256", data);
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, "0")).join("");
}
async function call(method, path, body, headers = {}) {
  const response = await fetch(BASE + path, { method, credentials: "same-origin", headers: body instanceof Blob || body instanceof ArrayBuffer ? headers : { "Content-Type": "application/json", ...headers }, body: body instanceof Blob || body instanceof ArrayBuffer ? body : body ? JSON.stringify(body) : undefined });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) { const error = new Error(data.error || "unavailable"); error.code = data.error || "unavailable"; throw error; }
  return data;
}

export async function uploadToDrive(blob, name, { onProgress = () => {}, signal } = {}) {
  const created = await call("POST", "/uploads", { name, size: blob.size, chunkSize: CHUNK, mime: blob.type || "" });
  const count = Math.max(1, Math.ceil(blob.size / CHUNK));
  const hashes = [];
  for (let index = 0; index < count; index++) {
    if (signal?.aborted) throw Object.assign(new Error("aborted"), { code: "aborted" });
    const chunk = await blob.slice(index * CHUNK, Math.min(blob.size, (index + 1) * CHUNK)).arrayBuffer();
    const hash = await sha256Hex(chunk);
    await call("PUT", `/uploads/${created.id}/chunks/${index}`, chunk, { "Content-Type": "application/octet-stream", "X-Chunk-SHA256": hash });
    hashes.push(hash);
    onProgress((index + 1) / count);
  }
  const composite = await sha256Hex(new TextEncoder().encode(hashes.join("")));
  const done = await call("POST", `/uploads/${created.id}/complete`, { sha256: composite });
  return done.item;
}
