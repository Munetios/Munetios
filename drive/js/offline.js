// Offline access. IndexedDB (one database per Munetios account) caches folder listings and item details,
// keeps copies of files the person marks "Available offline", and queues changes made while offline.
// Queued changes sync after reconnecting; if the file changed elsewhere, the person picks which change to keep.
// The cloud copy on the server is always the primary storage; this is a cache.
import { state, emit } from "./state.js";
import { get, post, patch, ApiError, contentUrl } from "./api.js";
import { t } from "./i18n.js";
import { toast, dialog, button, el, errorToast } from "./ui.js";
import { keyInfo } from "./encryption.js";

const KNOWN = "munetios-drive-offline-accounts";
let db = null, dbAccount = null;
const offlineIds = new Set();

function dbName(accountId) { return `munetios-drive-${accountId}`; }
function openDb(accountId) {
    return new Promise((resolve, reject) => {
        const request = indexedDB.open(dbName(accountId), 1);
        request.onupgradeneeded = () => {
            const d = request.result;
            if (!d.objectStoreNames.contains("lists")) d.createObjectStore("lists");
            if (!d.objectStoreNames.contains("items")) d.createObjectStore("items", { keyPath: "id" });
            if (!d.objectStoreNames.contains("files")) d.createObjectStore("files", { keyPath: "id" });
            if (!d.objectStoreNames.contains("ops")) d.createObjectStore("ops", { keyPath: "seq", autoIncrement: true });
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
}
function tx(storeName, mode, work) {
    if (!db) return Promise.resolve(null);
    return new Promise((resolve, reject) => {
        const transaction = db.transaction(storeName, mode);
        const store = transaction.objectStore(storeName);
        let result;
        Promise.resolve(work(store)).then(value => { result = value; });
        transaction.oncomplete = () => resolve(result);
        transaction.onerror = () => reject(transaction.error);
        transaction.onabort = () => reject(transaction.error);
    });
}
const wrap = request => new Promise((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });

export async function start(accountId) {
    if (dbAccount === accountId && db) return;
    db?.close();
    db = null; dbAccount = accountId; offlineIds.clear();
    try {
        db = await openDb(accountId);
        const known = new Set(JSON.parse(localStorage.getItem(KNOWN) || "[]"));
        known.add(String(accountId));
        localStorage.setItem(KNOWN, JSON.stringify([...known]));
        for (const id of await tx("files", "readonly", store => wrap(store.getAllKeys())) || []) offlineIds.add(id);
    } catch { db = null; }
    // Organization policy (managed accounts): offline files off removes the copies kept on this device.
    const removeAll = () => { if (window.MunetiosOrgPolicies?.allowed("drive", "offlineFiles") === false) for (const id of [...offlineIds]) void removeOffline(id).catch(() => {}); };
    removeAll();
    window.MunetiosOrgPolicies?.ready.then(removeAll);
}
// Signing out removes that account's offline data. Switching keeps the other signed-in accounts' data.
export async function forgetAccountsExcept(activeIds) {
    let known = [];
    try { known = JSON.parse(localStorage.getItem(KNOWN) || "[]"); } catch { /* storage blocked */ }
    const keep = new Set(activeIds.map(String));
    for (const id of known) {
        if (keep.has(id)) continue;
        if (id === dbAccount) { db?.close(); db = null; dbAccount = null; offlineIds.clear(); }
        await new Promise(resolve => { const r = indexedDB.deleteDatabase(dbName(id)); r.onsuccess = r.onerror = r.onblocked = () => resolve(); });
    }
    try { localStorage.setItem(KNOWN, JSON.stringify(known.filter(id => keep.has(id)))); } catch { /* storage blocked */ }
}

/* ---------------------------------------------------------------- metadata cache */
export async function cacheList(key, items) {
    if (!db || !state.prefs?.offline.metadata) return;
    try {
        await tx("lists", "readwrite", store => store.put({ items, at: Date.now() }, key));
        await tx("items", "readwrite", store => { for (const item of items) store.put(item); });
    } catch { /* quota or private mode: caching is optional */ }
}
export async function readList(key) {
    try { return await tx("lists", "readonly", store => wrap(store.get(key))); } catch { return null; }
}
export async function cachedItem(id) {
    try { return await tx("items", "readonly", store => wrap(store.get(id))); } catch { return null; }
}
export async function cachedItems() {
    try { return await tx("items", "readonly", store => wrap(store.getAll())) || []; } catch { return []; }
}

/* ---------------------------------------------------------------- offline files */
export const isOffline = id => offlineIds.has(id);
export async function makeAvailable(item, { quiet = false } = {}) {
    if (window.MunetiosOrgPolicies?.blocked("drive", "offlineFiles")) return false;
    if (!db) { toast(t("errOfflineUnavailable"), "error"); return false; }
    try {
        const version = item.currentVersionId;
        const info = item.encryption ? await keyInfo(item.id, { version }) : null;
        if (item.encryption && !info?.envelope) throw new ApiError("encryptionKeyMissing", 403);
        const response = await fetch(contentUrl(item.id, { version }), { credentials: "same-origin" });
        if (!response.ok) throw new ApiError(response.status === 404 ? "notFound" : "unavailable", response.status);
        const blob = await response.blob();
        const cached = info ? { ...item, encryption: info.encryption, encryptionEnvelope: info.envelope, mime: info.mime } : item;
        await tx("files", "readwrite", store => store.put({ id: item.id, versionId: item.currentVersionId, blob, item: cached, savedAt: Date.now() }));
        offlineIds.add(item.id);
        emit("offlineChanged");
        if (!quiet) toast(t("nowOffline", { name: item.name }), "success");
        return true;
    } catch (error) {
        if (!quiet) errorToast("errMakeOffline", error, () => makeAvailable(item));
        return false;
    }
}
export async function removeOffline(id) {
    await tx("files", "readwrite", store => store.delete(id));
    offlineIds.delete(id);
    emit("offlineChanged");
}
export async function offlineFile(id) {
    try { return await tx("files", "readonly", store => wrap(store.get(id))); } catch { return null; }
}
export async function listOffline() {
    try { return (await tx("files", "readonly", store => wrap(store.getAll()))) || []; } catch { return []; }
}
// Background refresh: re-downloads offline copies whose file changed on another device.
export async function refreshOffline() {
    if (!navigator.onLine) return;
    for (const entry of await listOffline()) {
        try {
            const { item } = await get(`/items/${entry.id}`);
            if (item.trashedAt) { await removeOffline(entry.id); continue; }
            if (item.currentVersionId !== entry.versionId) await makeAvailable(item, { quiet: true });
        } catch (error) {
            if (error.code === "notFound") await removeOffline(entry.id);
        }
    }
}
export async function offlineUsage() {
    const files = await listOffline();
    return { count: files.length, bytes: files.reduce((sum, entry) => sum + (entry.blob?.size || 0), 0) };
}

/* ---------------------------------------------------------------- pending operations */
// Supported offline changes: rename, describe, color, star, move, trash, new folder.
export async function queue(op) {
    if (!db) throw new ApiError("offline", 0);
    await tx("ops", "readwrite", store => store.add({ ...op, createdAt: Date.now() }));
    emit("pendingChanged", await pendingCount());
    if ("serviceWorker" in navigator && navigator.serviceWorker.ready) {
        navigator.serviceWorker.ready.then(registration => registration.sync?.register("drive-sync")).catch(() => {});
    }
}
export async function pendingCount() {
    try { return (await tx("ops", "readonly", store => wrap(store.count()))) || 0; } catch { return 0; }
}
let flushing = false;
export async function flush() {
    if (flushing || !db || !navigator.onLine) return;
    flushing = true;
    let synced = 0;
    try {
        const ops = (await tx("ops", "readonly", store => wrap(store.getAll()))) || [];
        for (const op of ops) {
            try {
                await run(op);
                synced++;
            } catch (error) {
                if (error.code === "offline" || error.code === "network") break;
                if (error.code === "conflict") {
                    const keepMine = await resolveConflict(op);
                    if (keepMine) { try { await run({ ...op, baseVersion: null }); synced++; } catch (again) { errorToast("errSync", again); } }
                } else errorToast("errSync", error);
            }
            await tx("ops", "readwrite", store => store.delete(op.seq));
        }
    } finally {
        flushing = false;
        emit("pendingChanged", await pendingCount());
        if (synced) { toast(t("syncedChanges", { count: synced }), "success"); emit("refresh"); }
    }
}
function run(op) {
    switch (op.type) {
        case "update": return patch(`/items/${op.id}`, { ...op.changes, ...(op.baseVersion ? { baseVersion: op.baseVersion } : {}) });
        case "star": return post("/items/star", { ids: op.ids, starred: op.starred });
        case "move": return post("/items/move", { ids: op.ids, parentId: op.parentId });
        case "trash": return post("/items/trash", { ids: op.ids });
        case "folder": return post("/folders", { parentId: op.parentId, name: op.name });
        default: return Promise.resolve();
    }
}
function resolveConflict(op) {
    return new Promise(resolve => {
        let done = false;
        const finish = value => { if (!done) { done = true; resolve(value); d.close(); } };
        const d = dialog({
            title: t("conflictTitle"), iconName: "sync_problem", size: "mu-dialog-md",
            content: [el("p", { class: "drive-dialog-text", text: t("conflictBody", { name: op.label || "" }) })],
            onClose: () => { if (!done) { done = true; resolve(false); } },
            actions: [button(t("keepDriveVersion"), () => finish(false)), button(t("keepMyChange"), () => finish(true), { primary: true })],
        });
    });
}

window.addEventListener("online", () => { void flush(); void refreshOffline(); });
navigator.serviceWorker?.addEventListener("message", event => { if (event.data?.type === "drive-sync") void flush(); });
