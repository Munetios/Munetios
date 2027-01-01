/*!
 * New SuperVidPlayer: videos saved to watch without a connection. It's the current SuperVidPlayer's engine, and the
 * downloads are the same ones, so what's saved in either one is in both.
 *
 * Storage:   IndexedDB "svp-offline" (what they are, licenses, captions, progress, small pictures), and the browser's
 *            private file system for the videos (IndexedDB where there isn't one). sw.js keeps the app itself.
 * Integrity: every piece is checked against the server's SHA-256 before it counts.
 * Licenses:  signed by the server and checked here, so playing needs no connection until one expires. After reconnecting
 *            they're renewed, and videos that aren't allowed anymore go away.
 * Accounts:  a download belongs to the account that made it, or to "guest". Every change sends "svp-offline-change".
 */
import { safeMedia, size } from "./svp-videos.js";

const ui = window.MunetiosExpressive;
const settings = window.SVPSettings;
const t = (key, vars) => ui.t(key, vars);
const problem = ({ code = "", status, cause }) => Object.assign(new Error(code || "download", { cause }), { code, status });
const LOCK = "svp-offline:";
const openPage = () => ({ label: t("svpPlsOpen"), onClick: () => { window.SVPPages.go(window.SVPPages.downloads()); scrollTo({ top: 0, behavior: "instant" }); } });
const DB_NAME = "svp-offline", DB_VERSION = 1;
let dbPromise = null, keyPromise = null;
const active = new Map(); // key -> AbortController
let pumping = false;

// ------------------------------------------------------------------ IndexedDB
export const blocked = window.SVPStorage.blocked; // site data is blocked: there are no downloads, and there can’t be
function db() {
  return dbPromise ||= new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const d = request.result;
      d.createObjectStore("downloads", { keyPath: "key" }).createIndex("profile", "profile");
      d.createObjectStore("media", { keyPath: "id" });
      d.createObjectStore("blobs", { keyPath: "id" });
      d.createObjectStore("meta", { keyPath: "id" });
      d.createObjectStore("playlists", { keyPath: "key" }).createIndex("profile", "profile");
      d.createObjectStore("progress", { keyPath: "key" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
async function tx(store, mode, work) {
  if (blocked) throw new DOMException("Site data is blocked", "SecurityError");
  const d = await db();
  return new Promise((resolve, reject) => {
    const transaction = d.transaction(store, mode);
    let result;
    Promise.resolve(work(transaction.objectStore(store))).then(value => { result = value; });
    transaction.oncomplete = () => resolve(result);
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error || new DOMException("Aborted", "AbortError"));
  });
}
const wrap = request => new Promise((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
const get = async (store, key) => (blocked ? undefined : tx(store, "readonly", s => wrap(s.get(key))));
const put = (store, value) => tx(store, "readwrite", s => wrap(s.put(value)));
const remove = (store, key) => tx(store, "readwrite", s => wrap(s.delete(key)));
const all = async (store, index, value) => (blocked ? [] : tx(store, "readonly", s => wrap(index ? s.index(index).getAll(value) : s.getAll())));

// ------------------------------------------------------------------ profile and preferences
const OWNER = "svp-offline-owner"; // who used this browser last, for when the account can't be reached
let known = false; // did the server say who it is?
function profile() {
  if (settings.accountId()) return String(settings.accountId());
  if (known) return "guest";
  try {
    const remembered = JSON.parse(localStorage.getItem("svp-account-identity"))?.account?.id; // from the current SuperVidPlayer
    return localStorage.getItem(OWNER) || (remembered ? String(remembered) : "guest");
  } catch { return "guest"; }
}
/** An account that can't be reached isn't a sign-out, so the last one still has its downloads. */
async function knowOwner() {
  await settings.ready;
  if (!settings.signedIn()) {
    // Settings answers 401 when nobody is signed in. Anything else means that it isn't known
    try { known = (await fetch("/api/supervidplayer/settings", { cache: "no-store", signal: AbortSignal.timeout(8000) })).status === 401; } catch { known = false; }
  } else known = true;
  if (known) try { localStorage.setItem(OWNER, profile()); } catch { /* storage is blocked */ }
}
// storageWarning: bytes (0 = off). Only a nudge on the Downloads page and when queuing; downloads are never blocked by it.
const defaults = { quality: "720", askQuality: true, concurrency: 2, wifiOnly: false, pauseMetered: false, autoResume: true, captions: true, removeWatched: false, storageWarning: 0 };
function preferences() {
  try { return { ...defaults, ...JSON.parse(localStorage.getItem("svp-offline-settings:" + profile()) || "{}") }; } catch { return { ...defaults }; }
}
function setPreferences(change) {
  const next = { ...preferences(), ...change };
  localStorage.setItem("svp-offline-settings:" + profile(), JSON.stringify(next));
  emit();
  gate().catch(() => {});
  return next;
}
const connection = navigator.connection || null;
const network = {
  wifiDetectable: Boolean(connection && "type" in connection),
  onWifi: () => !connection || !("type" in connection) || ["wifi", "ethernet", "none", "unknown"].includes(connection.type),
  // Metered hints: the browser's Data Saver (saveData) or a cellular connection type
  meteredDetectable: Boolean(connection && ("saveData" in connection || "type" in connection)),
  metered: () => Boolean(connection && (connection.saveData === true || connection.type === "cellular" || connection.metered === true)),
  // Why queued downloads can't start right now: "offline" | "wifi" | "metered" | null
  blocked() {
    const prefs = preferences();
    if (navigator.onLine === false) return "offline";
    if (prefs.wifiOnly && network.wifiDetectable && !network.onWifi()) return "wifi";
    if (prefs.pauseMetered && network.meteredDetectable && network.metered()) return "metered";
    return null;
  },
};
const tabs = "BroadcastChannel" in window ? new BroadcastChannel("svp-offline") : null; // other tabs of this site
const tell = (detail) => document.dispatchEvent(new CustomEvent("svp-offline-change", { detail }));
function emit(detail = {}) { tell(detail); tabs?.postMessage({ detail }); }
tabs?.addEventListener("message", ({ data }) => {
  if (data.stop) active.get(data.stop)?.abort(); // paused or removed there, but it downloads here
  if (data.detail) tell(data.detail);
});
const stop = (key) => { active.get(key)?.abort(); tabs?.postMessage({ stop: key }); };

// ------------------------------------------------------------------ files (OPFS, IndexedDB fallback)
const opfsAvailable = () => Boolean(navigator.storage?.getDirectory);
async function directory(mediaId, create = true) {
  const root = await navigator.storage.getDirectory();
  const base = await root.getDirectoryHandle("supervidplayer", { create });
  return base.getDirectoryHandle(mediaId.replace(/[^a-z0-9_-]/gi, "_"), { create });
}
async function writeFile(media, name, bytes, offset = null) {
  if (media.storage === "opfs") {
    const dir = await directory(media.id);
    const handle = await dir.getFileHandle(name, { create: true });
    const writable = await handle.createWritable({ keepExistingData: offset !== null });
    if (offset !== null) await writable.seek(offset);
    await writable.write(bytes);
    await writable.close();
    return;
  }
  if (offset === null) await put("blobs", { id: media.id + "/" + name, blob: new Blob([bytes]) });
  else await put("blobs", { id: media.id + "/" + name + "#" + offset, blob: new Blob([bytes]) });
}
async function readFile(media, name) {
  if (media.storage === "opfs") {
    const dir = await directory(media.id, false);
    return (await dir.getFileHandle(name)).getFile();
  }
  const record = await get("blobs", media.id + "/" + name);
  if (!record) throw new Error("missing");
  return record.blob;
}
async function progressiveFile(media) {
  if (media.storage === "opfs") return readFile(media, "original.mp4");
  // Fallback: blocks stored separately, joined into one Blob (no copy into memory: Blob parts are references)
  const parts = [];
  for (let index = 0; index < media.blocks.length; index++) {
    const record = await get("blobs", media.id + "/original.mp4#" + index * media.blockSize);
    if (!record) throw new Error("missing");
    parts.push(record.blob);
  }
  return new Blob(parts, { type: "video/mp4" });
}
async function deleteMedia(media) {
  if (media.storage === "opfs") {
    try { const root = await navigator.storage.getDirectory(); const base = await root.getDirectoryHandle("supervidplayer"); await base.removeEntry(media.id.replace(/[^a-z0-9_-]/gi, "_"), { recursive: true }); } catch { /* already gone */ }
  } else {
    const keys = await tx("blobs", "readonly", s => wrap(s.getAllKeys()));
    await tx("blobs", "readwrite", s => { for (const key of keys) if (String(key).startsWith(media.id + "/")) s.delete(key); });
  }
  await remove("media", media.id);
}
async function sha256(bytes) {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}

// ------------------------------------------------------------------ licenses
async function publicKey() {
  return keyPromise ||= (async () => {
    let record = await get("meta", "license-key");
    if (navigator.onLine !== false) {
      try {
        const response = await fetch("/api/supervidplayer/offline/key", { credentials: "same-origin", cache: "no-store" });
        if (response.ok) { record = { id: "license-key", key: (await response.json()).key }; await put("meta", record); }
      } catch { /* use the stored key */ }
    }
    if (!record) throw new Error("no_key");
    return crypto.subtle.importKey("jwk", record.key, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
  })().catch(error => { keyPromise = null; throw error; });
}
const b64 = value => Uint8Array.from(atob(value.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(value.length / 4) * 4, "=")), char => char.charCodeAt(0));
async function verifyLicense(license) {
  if (!license?.body || !license?.signature) return null;
  const key = await publicKey();
  const ok = await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, b64(license.signature), new TextEncoder().encode(license.body));
  if (!ok) return null;
  return JSON.parse(new TextDecoder().decode(b64(license.body)));
}
// Checks done locally before offline playback
async function authorize(entry) {
  const payload = await verifyLicense(entry.license).catch(() => null);
  if (!payload || payload.v !== String(entry.videoId)) return { ok: false, code: "license_expired" };
  if (payload.a !== entry.profile || entry.profile !== profile()) return { ok: false, code: "other_account" };
  if (payload.exp * 1000 <= Date.now()) return { ok: false, code: "license_expired" };
  const ageGated = payload.rating === "mature" || entry.video?.ageRestricted || payload.ageVerified;
  if (ageGated && !payload.ageVerified) return { ok: false, code: "license_expired" };
  // SafeVideo rules for saved videos: not part of the public source (see supervidplayer-server/README.md)
  return { ok: false, code: "unsafe_video" };
}

// ------------------------------------------------------------------ queue
async function list({ everyone = false } = {}) {
  const items = everyone ? await all("downloads") : await all("downloads", "profile", profile());
  return items.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
}
const entryKey = videoId => profile() + ":" + videoId;
async function find(videoId) { return get("downloads", entryKey(videoId)); }

async function download(video, quality = preferences().quality, { playlistId = null, quiet = false } = {}) {
  if (!window.indexedDB || !crypto.subtle) throw problem({ code: "unsupported" });
  const key = entryKey(video.id);
  const existing = await get("downloads", key);
  if (existing && existing.quality === String(quality) && existing.state !== "failed" && existing.state !== "revoked") {
    if (playlistId && !existing.playlists?.includes(playlistId)) { existing.playlists = [...(existing.playlists || []), playlistId]; await put("downloads", existing); }
    if (!quiet) ui.toast(t(existing.state === "done" ? "downloadAlready" : "downloadAlreadyQueued"), { icon: "arrow-down-to-line", actions: [openPage()] });
    return existing;
  }
  if (navigator.storage?.persist) navigator.storage.persist().catch(() => {});
  void keepApp();
  const entry = {
    key, profile: profile(), videoId: String(video.id), quality: String(quality), state: "queued", createdAt: new Date().toISOString(),
    title: video.title || "", channelName: video.channelName || "", durationSeconds: Number(video.durationSeconds) || 0, visibility: video.visibility || "public",
    kind: video.kind || "", thumbnail: safeMedia(video.thumbnail),
    bytes: 0, total: 0, speed: 0, playlists: [...new Set([...(existing?.playlists || []), ...(playlistId ? [playlistId] : [])])], replaces: existing && existing.state === "done" ? existing.mediaId : null,
  };
  await put("downloads", entry);
  emit({ key });
  if (!quiet) ui.toast(t("downloadQueued"), { icon: "arrow-down-to-line", actions: [openPage()] });
  pump();
  nudgeStorage();
  return entry;
}

// Storage warning (user setting): a gentle reminder, never a limit
let nudged = 0;
async function nudgeStorage() {
  const limit = Number(preferences().storageWarning) || 0;
  if (!limit || Date.now() - nudged < 60000) return;
  try {
    const { used } = await storage();
    if (used <= limit) return;
    nudged = Date.now();
    ui.toast(t("svpDlStorageOver", { size: size(limit) }), { icon: "hard-drive", type: "warning" });
  } catch { /* estimate unavailable */ }
}

async function pump() {
  if (pumping) return;
  pumping = true;
  try {
    const prefs = preferences();
    if (network.blocked()) return;
    const items = (await list().catch(() => [])).sort((a, b) => rank(a) - rank(b));
    for (const entry of items) {
      if (active.size >= Math.max(1, Number(prefs.concurrency) || 1)) break;
      if (entry.state === "queued" && !active.has(entry.key)) void run(entry);
    }
  } finally { pumping = false; }
}

// Queue order: a moved entry gets an explicit rank; new entries rank by creation time, so they join the end
const rank = entry => Number.isFinite(entry.rank) ? entry.rank : Date.parse(entry.createdAt) || 0;
const pendingStates = ["downloading", "queued", "paused"];
async function queue() { return (await list()).filter(entry => pendingStates.includes(entry.state)).sort((a, b) => rank(a) - rank(b)); }
async function move(key, delta) {
  const items = await queue();
  const from = items.findIndex(entry => entry.key === key);
  if (from < 0) return;
  const to = Math.max(0, Math.min(items.length - 1, from + delta));
  if (to === from) return;
  const [moved] = items.splice(from, 1);
  items.splice(to, 0, moved);
  await tx("downloads", "readwrite", store => { items.forEach((entry, index) => { entry.rank = index; store.put(entry); }); });
  emit({ key });
  pump();
}
// Network gate: when Wi-Fi only or metered pausing applies, running downloads go back to the queue and continue later
async function gate() {
  if (!network.blocked() || navigator.onLine === false) return pump();
  for (const [key, controller] of active) {
    await update(key, current => { if (current.state === "downloading") { current.state = "queued"; current.speed = 0; } });
    controller.abort();
  }
}

async function update(key, change) {
  const entry = await get("downloads", key);
  if (!entry) return null;
  const next = typeof change === "function" ? (change(entry), entry) : Object.assign(entry, change);
  await put("downloads", next);
  emit({ key });
  return next;
}

async function license(entry, signal) {
  for (;;) {
    const response = await fetch("/api/supervidplayer/offline/license", { method: "POST", credentials: "same-origin", signal, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ videoId: entry.videoId, quality: entry.quality }) });
    if (response.status === 202) { await update(entry.key, { state: "downloading", preparing: true }); await new Promise(resolve => setTimeout(resolve, 3000)); continue; }
    if (!response.ok) {
      let code = "";
      try { code = (await response.json()).error; } catch { /* none */ }
      throw problem({ status: response.status, code });
    }
    return response.json();
  }
}

async function fetchBytes(url, { signal, range } = {}) {
  let last;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const response = await fetch(url, { signal, credentials: "same-origin", headers: range ? { Range: "bytes=" + range[0] + "-" + range[1] } : {} });
      if (!response.ok) throw Object.assign(new Error("http"), { status: response.status, permanent: [401, 403, 404, 410].includes(response.status) });
      return new Uint8Array(await response.arrayBuffer());
    } catch (error) {
      if (error.name === "AbortError" || error.permanent) throw error;
      last = error;
      await new Promise(resolve => setTimeout(resolve, 500 * 2 ** attempt));
    }
  }
  throw last;
}

/** Only one tab downloads each video. */
function run(queued) {
  const controller = new AbortController();
  active.set(queued.key, controller);
  const work = async (lock) => {
    const now = lock && await get("downloads", queued.key);
    if (now?.state === "queued") return fetchAll(now, controller);
    active.delete(queued.key); // another tab has it
  };
  const job = navigator.locks ? navigator.locks.request(LOCK + queued.key, { ifAvailable: true }, work) : work(true);
  return job.catch((error) => { active.delete(queued.key); console.error("SuperVidPlayer could not start the download", error); });
}
async function fetchAll(queued, controller) {
  const signal = controller.signal;
  let entry = await update(queued.key, { state: "downloading", error: null, preparing: true });
  try {
    const data = await license(entry, signal);
    // Offline playback checks the license with this key, so it has to be saved while there's a connection
    await publicKey();
    const mediaId = entry.videoId + "-" + entry.quality;
    let media = await get("media", mediaId);
    if (!media) {
      media = { id: mediaId, refs: [], storage: opfsAvailable() ? "opfs" : "idb", type: data.files.type, mime: data.files.mime, duration: data.files.duration || entry.durationSeconds, size: data.files.size || 0 };
      if (media.type === "segments") { media.init = { size: data.files.init.size, sha256: data.files.init.sha256, done: false }; media.segments = data.files.segments.map(segment => ({ duration: segment.duration, size: segment.size, sha256: segment.sha256, done: false })); }
      else { media.blockSize = data.files.blockSize; media.blocks = data.files.blocks.map(hash => ({ sha256: hash, done: false })); }
    }
    media.refs = [...new Set([...(media.refs || []), entry.key])];
    await put("media", media);
    // Quota: check before writing
    const remaining = media.size - doneBytes(media);
    if (navigator.storage?.estimate) {
      const { usage = 0, quota = 0 } = await navigator.storage.estimate();
      if (quota && usage + remaining > quota * 0.95) throw problem({ code: "quota" });
    }
    entry = await update(entry.key, { preparing: false, total: media.size, bytes: doneBytes(media), mediaId, license: data.license, video: data.video, captions: preferences().captions ? data.captions : [], storyboard: data.storyboard ? { ...data.storyboard, sheets: [] } : null });
    // Small images: thumbnail and storyboard sheets
    if (data.thumbnail) { try { await put("blobs", { id: "thumb/" + entry.videoId, blob: new Blob([await fetchBytes(data.thumbnail, { signal })], { type: "image/jpeg" }) }); } catch (error) { if (error.name === "AbortError") throw error; } }
    if (data.storyboard?.sheets?.length) {
      const sheets = [];
      for (const [index, sheet] of data.storyboard.sheets.entries()) { try { await put("blobs", { id: "storyboard/" + entry.videoId + "/" + index, blob: new Blob([await fetchBytes(sheet, { signal })], { type: "image/jpeg" }) }); sheets.push(index); } catch (error) { if (error.name === "AbortError") throw error; } }
      await update(entry.key, current => { current.storyboard.sheets = sheets; });
    }
    let started = performance.now(), startedBytes = doneBytes(media);
    const progress = async () => {
      const bytes = doneBytes(media), elapsed = (performance.now() - started) / 1000;
      await update(entry.key, { bytes, speed: elapsed > 0.5 ? (bytes - startedBytes) / elapsed : 0 });
      if (elapsed > 8) { started = performance.now(); startedBytes = bytes; }
    };
    if (media.type === "segments") {
      if (!media.init.done) {
        const bytes = await fetchBytes(data.files.init.url, { signal });
        if (bytes.length !== media.init.size || await sha256(bytes) !== media.init.sha256) throw problem({ code: "integrity" });
        await writeFile(media, "init.mp4", bytes);
        media.init.done = true; await put("media", media);
      }
      for (const [index, segment] of media.segments.entries()) {
        if (segment.done) continue;
        if (signal.aborted) throw new DOMException("Aborted", "AbortError");
        const bytes = await fetchBytes(data.files.segments[index].url, { signal });
        if (bytes.length !== segment.size || await sha256(bytes) !== segment.sha256) throw problem({ code: "integrity" });
        await writeFile(media, "segment-" + index, bytes);
        segment.done = true;
        if (index % 5 === 0 || index === media.segments.length - 1) await put("media", media);
        await progress();
      }
    } else {
      for (const [index, block] of media.blocks.entries()) {
        if (block.done) continue;
        if (signal.aborted) throw new DOMException("Aborted", "AbortError");
        const start = index * media.blockSize, end = Math.min(media.size, start + media.blockSize) - 1;
        const bytes = await fetchBytes(data.files.url, { signal, range: [start, end] });
        if (bytes.length !== end - start + 1 || await sha256(bytes) !== block.sha256) throw problem({ code: "integrity" });
        await writeFile(media, "original.mp4", bytes, media.storage === "opfs" ? start : start);
        block.done = true;
        await put("media", media);
        await progress();
      }
    }
    await put("media", media);
    if (!await verify(media)) throw problem({ code: "integrity" });
    const finished = await update(entry.key, { state: "done", bytes: media.size, speed: 0, completedAt: new Date().toISOString(), checkedAt: new Date().toISOString() });
    if (finished?.replaces && finished.replaces !== mediaId) await release(finished.replaces, entry.key);
    notify(finished);
  } catch (error) {
    if (error.name === "AbortError") {
      const current = await get("downloads", queued.key);
      if (current && current.state === "downloading") await update(queued.key, { state: "paused", speed: 0 });
    } else {
      const code = error.code || (error.status ? "http_" + error.status : navigator.onLine === false ? "offline" : "network");
      await update(queued.key, { state: "failed", speed: 0, error: code, errorKey: error.messageKey || (navigator.onLine === false ? "errDownloadResume" : "errDownload") });
    }
  } finally {
    active.delete(queued.key);
    pump();
  }
}
const doneBytes = media => media.type === "segments" ? (media.init?.done ? media.init.size : 0) + media.segments.reduce((sum, item) => sum + (item.done ? item.size : 0), 0)
  : media.blocks.reduce((sum, item, index) => sum + (item.done ? Math.min(media.blockSize, media.size - index * media.blockSize) : 0), 0);
async function verify(media) {
  try {
    if (media.type === "segments") {
      if (!media.init.done || media.segments.some(item => !item.done)) return false;
      if (media.storage === "opfs") {
        if ((await readFile(media, "init.mp4")).size !== media.init.size) return false;
        for (const [index, segment] of media.segments.entries()) if ((await readFile(media, "segment-" + index)).size !== segment.size) return false;
      }
      return true;
    }
    if (media.blocks.some(item => !item.done)) return false;
    return (await progressiveFile(media)).size === media.size;
  } catch { return false; }
}
function notify(entry) {
  if (!entry) return;
  const message = t("downloadComplete", { title: entry.title });
  if (document.visibilityState === "hidden" && "Notification" in window && Notification.permission === "granted") {
    try { new Notification(message, { icon: `${window.SVPPages.base}assets/supervidplayer-logo.png`, tag: "svp-download-" + entry.videoId }); return; } catch { /* fall back */ }
  }
  if (window.SVPPages.page() !== "downloads") ui.toast(message, { icon: "circle-check", type: "success" });
}

function pause(key) { stop(key); return update(key, current => { if (["queued", "downloading"].includes(current.state)) { current.state = "paused"; current.speed = 0; } }); }
async function resume(key) { await update(key, current => { if (["paused", "failed"].includes(current.state)) { current.state = "queued"; current.error = null; } }); pump(); }
async function release(mediaId, key) {
  const media = await get("media", mediaId);
  if (!media) return;
  media.refs = (media.refs || []).filter(ref => ref !== key);
  if (media.refs.length) await put("media", media);
  else await deleteMedia(media);
}
// Removes the local copy only: the video on the server is never touched
async function removeDownload(key) {
  stop(key);
  const entry = await get("downloads", key);
  if (!entry) return;
  try {
    const mediaId = entry.mediaId || entry.videoId + "-" + entry.quality;
    await release(mediaId, key);
    await remove("downloads", key);
    // Images are shared only by entries of the same video
    const others = (await all("downloads")).filter(item => item.videoId === entry.videoId);
    if (!others.length) {
      await remove("blobs", "thumb/" + entry.videoId);
      for (const index of entry.storyboard?.sheets || []) await remove("blobs", "storyboard/" + entry.videoId + "/" + index);
    }
  } catch (cause) { throw problem({ cause }); }
  emit({ key, removed: true });
}
async function removeAll() { for (const entry of await list()) await removeDownload(entry.key); }
async function removeMany(keys) { let removed = 0; for (const key of keys) { await removeDownload(key); removed++; } return removed; }
// Watched: offline playback reached 95% of the video
async function isWatched(entry) {
  if (!entry?.durationSeconds) return false;
  return await readProgress(entry.videoId) >= entry.durationSeconds * 0.95;
}
async function watched() {
  const result = [];
  for (const entry of await list()) if (entry.state === "done" && await isWatched(entry)) result.push(entry);
  return result;
}
async function removeWatched() { return removeMany((await watched()).map(entry => entry.key)); }
// "Remove watched downloads automatically": runs at startup, after revalidation, and when the Downloads page opens
async function cleanupWatched() {
  if (!preferences().removeWatched) return 0;
  try { return await removeWatched(); } catch { return 0; }
}
async function changeQuality(key, quality) {
  const entry = await get("downloads", key);
  if (!entry) return;
  return download({ id: entry.videoId, title: entry.title, channelName: entry.channelName, durationSeconds: entry.durationSeconds, visibility: entry.visibility, kind: entry.kind, thumbnail: entry.thumbnail }, quality, { quiet: true });
}

// ------------------------------------------------------------------ playlists
async function downloadPlaylist(playlist, videoIds, quality) {
  const chosen = new Set(videoIds.map(String));
  const record = { key: profile() + ":" + playlist.id, profile: profile(), playlistId: String(playlist.id), title: playlist.title || playlist.name || "", order: (playlist.videos || []).map(video => String(video.id)).filter(id => chosen.has(id)), savedAt: new Date().toISOString() };
  let queued = 0, skipped = 0;
  try {
    await put("playlists", record);
    for (const video of playlist.videos || []) {
      if (!chosen.has(String(video.id))) continue;
      await download(video, typeof quality === "function" ? quality(video) : quality, { playlistId: String(playlist.id), quiet: true });
      queued++;
    }
  } catch (cause) { throw problem({ cause }); }
  emit();
  return { queued, skipped };
}
const playlists = () => all("playlists", "profile", profile());
async function removePlaylist(playlistId) {
  await remove("playlists", profile() + ":" + playlistId);
  for (const entry of await list()) {
    if (!entry.playlists?.includes(String(playlistId))) continue;
    const rest = entry.playlists.filter(id => id !== String(playlistId));
    if (rest.length) await update(entry.key, { playlists: rest });
    else await removeDownload(entry.key);
  }
}

// ------------------------------------------------------------------ playback
async function source(entry) {
  const media = await get("media", entry.mediaId);
  if (!media || !await verify(media)) throw Object.assign(new Error("offline_file"), { code: "offline_file" });
  if (media.type === "progressive") {
    const file = await progressiveFile(media);
    return { kind: "progressive", url: URL.createObjectURL(file), label: "original", revoke: true };
  }
  const info = { duration: media.duration, init: "init.mp4", segments: media.segments.map((segment, index) => ({ duration: segment.duration, file: "segment-" + index })) };
  const read = async name => {
    try { return await (await readFile(media, name)).arrayBuffer(); }
    catch { throw Object.assign(new Error("offline_file"), { code: "offline_file", permanent: true }); }
  };
  return { kind: "segments", renditions: [{ height: Number(entry.quality) || 0, label: entry.quality + "p", mime: media.mime, bandwidth: 1, manifest: async () => info, init: () => read("init.mp4"), segment: index => read("segment-" + index) }] };
}
async function thumbnail(videoId) {
  const record = await get("blobs", "thumb/" + videoId).catch(() => null);
  return record ? URL.createObjectURL(record.blob) : null;
}
async function storyboard(entry) {
  if (!entry.storyboard?.sheets?.length) return null;
  const sheets = [];
  for (const index of entry.storyboard.sheets) { const record = await get("blobs", "storyboard/" + entry.videoId + "/" + index).catch(() => null); sheets.push(record ? URL.createObjectURL(record.blob) : null); }
  return { ...entry.storyboard, sheets };
}
const progressKey = videoId => profile() + ":" + videoId;
const saveProgress = (videoId, positionSeconds) => put("progress", { key: progressKey(videoId), positionSeconds, updatedAt: new Date().toISOString() }).catch(() => {});
const readProgress = async videoId => (await get("progress", progressKey(videoId)).catch(() => null))?.positionSeconds || 0;

// ------------------------------------------------------------------ revalidation after reconnecting
let revalidating = null;
function revalidate() {
  if (navigator.onLine === false) return Promise.resolve();
  return revalidating ||= (async () => {
    try {
      const items = (await list()).filter(entry => entry.state === "done" && entry.license);
      for (let start = 0; start < items.length; start += 50) {
        const batch = items.slice(start, start + 50);
        const response = await fetch("/api/supervidplayer/offline/revalidate", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ items: batch.map(entry => ({ videoId: entry.videoId, license: entry.license })) }) });
        if (!response.ok) return;
        const { results } = await response.json();
        for (const result of results) {
          const entry = batch.find(item => item.videoId === String(result.videoId));
          if (!entry) continue;
          if (result.status === "valid") await update(entry.key, { license: result.license, visibility: result.visibility || entry.visibility, checkedAt: new Date().toISOString(), revoked: false });
          else if (result.status === "revoked") { await update(entry.key, { state: "revoked", revokedReason: result.reason }); await release(entry.mediaId, entry.key); }
          // "unverified" / "other_account": an expired session isn't a revocation; the local license still applies until it expires
        }
      }
      await cleanupWatched();
    } catch { /* try again on the next reconnect */ }
    finally { revalidating = null; }
  })();
}

async function storage() {
  const estimate = navigator.storage?.estimate ? await navigator.storage.estimate().catch(() => null) : null;
  const persisted = navigator.storage?.persisted ? await navigator.storage.persisted().catch(() => false) : false;
  const used = (await list()).reduce((sum, entry) => sum + (entry.state === "done" ? entry.total || 0 : entry.bytes || 0), 0);
  return { used, quota: estimate?.quota || null, usage: estimate?.usage || null, persisted, opfs: opfsAvailable() };
}

// Recovery: interrupted downloads continue (or wait paused) after a reload or restart
async function recover() {
  try {
    await knowOwner();
    const prefs = preferences();
    const held = navigator.locks && !blocked ? new Set((await navigator.locks.query()).held.map((lock) => lock.name)) : new Set(); // downloading in another tab
    const items = await list();
    for (const entry of items) if (entry.state === "downloading" && !active.has(entry.key) && !held.has(LOCK + entry.key)) await update(entry.key, { state: prefs.autoResume ? "queued" : "paused", speed: 0 });
    void pump();
    void revalidate();
    await cleanupWatched();
    void keepApp(items.length > 0);
    emit();
  } catch (error) { console.error("SuperVidPlayer could not read the downloads", error); }
}
window.addEventListener("online", () => { pump(); revalidate(); emit({ network: true }); });
connection?.addEventListener?.("change", () => { gate().catch(() => {}); emit({ network: true }); });
window.addEventListener("offline", () => emit({ network: true }));
export const ready = recover();
let owner = settings.accountId();
document.addEventListener("svp-settings-change", () => { // signed in or out
  if (settings.accountId() === owner) return;
  owner = settings.accountId();
  for (const controller of active.values()) controller.abort(); // they wait for the account they belong to
  void recover();
});
// Videos downloaded before the key was saved with them get it on the next visit
if (navigator.onLine !== false && window.indexedDB && window.crypto?.subtle) {
  Promise.all([get("meta", "license-key"), list({ everyone: true })])
    .then(([key, items]) => { if (!key && items.some(entry => entry.license)) return publicKey(); }).catch(() => {});
}

// The app itself opens without a connection: sw.js keeps its files. On SuperVidPlayer's own addresses it also answers for the
// short ones (/, /watch, /supervidplayer/…), which lead to this folder's pages, unless someone chose Classic, which has its own.
// With Data Saver on, it only keeps them when there are downloads.
let kept = null;
function keepApp(downloads = true) {
  if (!("serviceWorker" in navigator) || !isSecureContext || blocked || window.SVPPages.page() === "embed") return null;
  if (!downloads && navigator.connection?.saveData) return null;
  return (kept ||= (async () => {
    const registration = await navigator.serviceWorker.register(`${window.SVPPages.base}sw.js`);
    const worker = registration.active || registration.waiting || registration.installing;
    if (worker.state !== "activated") await new Promise((done) => worker.addEventListener("statechange", () => { if (["activated", "redundant"].includes(worker.state)) done(); }));
    registration.active?.postMessage({ type: "svp-save" });
    if (["supervidplayer.net", "video.munetios.com"].includes(location.hostname) && !/(?:^|;\s*)svp-player=classic(?:;|$)/.test(document.cookie)) {
      await navigator.serviceWorker.register(`${window.SVPPages.base}sw.js`, { scope: "/" });
    }
  })().catch((error) => { kept = null; console.error("SuperVidPlayer could not keep the app for offline use", error); }));
}

export {
  download, downloadPlaylist, list, find, pause, resume, removeDownload, removeMany, removeAll, changeQuality, playlists, removePlaylist,
  source, authorize, thumbnail, storyboard, saveProgress, readProgress, revalidate, storage, preferences, setPreferences, network,
  profile, verifyLicense, move, rank, isWatched, cleanupWatched,
};
