// Upload manager: resumable multipart uploads straight to the Munetios Drive server.
//  - Files go up in chunks (4, 8, or 16 MB). Each chunk carries its SHA-256 and the server checks it.
//  - Several files upload at once (Settings > Uploads and downloads), with pause, resume, retry, and cancel.
//  - Progress shows speed and time left. Failed chunks retry with exponential backoff.
//  - Folder uploads keep their structure. Duplicate names ask what to do. Duplicate contents are reported.
//  - Locked files are encrypted in the browser before upload (vault.js).
//  - Unfinished uploads survive a reload: pick the same file again and it continues where it stopped.
import { state, emit } from "./state.js";
import { post, get, del, request, ApiError, backoff } from "./api.js";
import { t, formatBytes, formatDuration } from "./i18n.js";
import { el, toast, dialog, button, check, errorToast, announce } from "./ui.js";
import * as Vault from "./vault.js";
import { GUEST_QUOTA, saveFiles, createGuestFolders } from "./guest.js";
import { mediaThumbnail } from "./thumbnails.js";

const UI = window.MunetiosUI;
const Types = window.MunetiosDriveTypes;
const tasks = new Set();
const batches = [];
const completed = [];
let pending = 0, finished = 0;
const trayWindow = 16;
let tray = null, running = 0, seq = 0;

const sha256Hex = async buffer => [...new Uint8Array(await crypto.subtle.digest("SHA-256", buffer))].map(b => b.toString(16).padStart(2, "0")).join("");
const chunkBytes = () => Number(state.prefs?.uploads.chunkSizeMB || 8) * 1024 * 1024;
const fingerprint = file => `${file.name}|${file.size}|${file.lastModified}`;
const sessionsKey = () => `munetios-drive-uploads:${state.account?.id}`;
const activeAccount = id => id === state.account?.id && String(id) === String(window.MunetiosAccount?.state.account?.id) && !window.MunetiosAccount?.state.revocation;

function getTray() {
    tray = UI.uploadTray({ title: t("uploads"), closeLabel: t("close"), cancelLabel: t("cancel"), retryLabel: t("tryAgain"), collapseLabel: t("collapse"), expandLabel: t("expand"), pauseLabel: t("pause"), resumeLabel: t("resume") });
    tray.onClose = () => {
        batches.length = completed.length = 0;
        pending = finished = 0;
        tasks.clear();
        updateTitle();
    };
    return tray;
}
function updateTitle() {
    const active = activeCount();
    tray?.setTitle(active ? t("uploadingCount", { count: active }) : t("uploadedCount", { count: finished }));
    emit("uploadsChanged", active);
}
function remember(task) {
    try {
        const key = `munetios-drive-uploads:${task.accountId}`;
        const saved = JSON.parse(localStorage.getItem(key) || "{}");
        if (task.sessionId && task.status !== "done" && task.status !== "cancelled") saved[task.fingerprint] = { id: task.sessionId, parentId: task.parentId, itemId: task.itemId, name: task.name };
        else delete saved[task.fingerprint];
        localStorage.setItem(key, JSON.stringify(saved));
    } catch { /* storage blocked: resuming after reload just starts over */ }
}

/* ---------------------------------------------------------------- queueing */
// entries: [{ file, path: "folder/sub" }] (path is the folder path below the target, "" for loose files)
export async function upload(entries, { parentId = state.rootId, locked = false, itemId = null, directories = [], fresh = false, signal = null, progress = null, onComplete = null } = {}) {
    entries = entries.filter(entry => entry.file);
    if (!entries.length && !directories.length) return [];
    const accountId = state.account?.id;
    const guest = state.guest;
    const stillActive = () => !signal?.aborted && (guest ? state.guest && state.account?.id === accountId && !window.MunetiosAccount?.state.account : activeAccount(accountId));
    if (locked && !Vault.unlocked()) { toast(t("unlockVaultFirst"), "warning"); return; }
    const total = entries.reduce((sum, entry) => sum + entry.file.size, 0);
    const usage = state.usage;
    if (guest && entries.some(entry => entry.file.size > GUEST_QUOTA)) {
        errorToast("errUpload", new ApiError("guestQuota", 413));
        return;
    }
    if (!guest && usage && !itemId && total > usage.quota - usage.used - usage.reserved) {
        toast(t("errStorageFull"), "error", { actions: [{ label: t("manageStorage"), onClick: () => { location.hash = "#/storage"; } }] });
        return;
    }
    // Folder uploads: create the folder structure first (existing folders with the same names are reused).
    const folders = new Map([["", parentId]]);
    const paths = new Set(directories);
    for (const entry of entries) if (entry.path) paths.add(entry.path);
    if (guest && fresh) {
        try { await createGuestFolders(paths, folders, stillActive); }
        catch (error) { if (stillActive()) errorToast("errCreateFolder", error); return; }
    }
    for (const path of paths) {
        if (folders.has(path)) continue;
        if (!stillActive()) return;
        try {
            const { item } = await post("/folders/path", { parentId, path: path.split("/") }, { retry: true });
            folders.set(path, item.id);
        } catch (error) { errorToast("errCreateFolder", error); return; }
    }
    if (!stillActive()) return;
    if (paths.size && !fresh) emit("refresh");
    // Name conflicts in each destination folder.
    const plan = [];
    for (const entry of entries) {
        if (plan.length && plan.length % 1000 === 0) {
            await new Promise(resolve => setTimeout(resolve, 0));
            if (!stillActive()) return;
        }
        plan.push({ file: entry.file, path: entry.path, load: entry.load, parentId: folders.get(entry.path || "") || parentId,
            name: Types.cleanName(entry.file.name) || "file", itemId });
    }
    if (!itemId && !fresh) {
        const byParent = new Map();
        for (const entry of plan) { if (!byParent.has(entry.parentId)) byParent.set(entry.parentId, []); byParent.get(entry.parentId).push(entry); }
        let decision = state.prefs?.uploads.duplicates || "ask";
        for (const [folderId, list] of byParent) {
            if (!stillActive()) return;
            const conflicts = new Map();
            for (let i = 0; i < list.length; i += 100) {
                if (!stillActive()) return;
                const names = list.slice(i, i + 100).map(entry => entry.name);
                try {
                    const result = await post("/uploads/check", { parentId: folderId, names });
                    for (const item of result.conflicts) if (item.kind === "file") conflicts.set(item.name.toLowerCase(), item);
                } catch { /* checked again on upload */ }
            }
            for (const entry of list) {
                const conflict = conflicts.get(entry.name.toLowerCase());
                if (!conflict) continue;
                let choice = decision;
                if (choice === "ask") {
                    const answer = await askDuplicate(entry.name, guest);
                    if (!stillActive()) return;
                    choice = answer.choice;
                    if (answer.all) decision = choice;
                }
                if (choice === "skip") entry.skip = true;
                else if (choice === "replace") entry.itemId = conflict.id;
                else entry.name = uniqueName(entry.name, [...conflicts.keys()]);
            }
        }
    }
    if (!stillActive()) return;
    const selected = fresh ? plan : plan.filter(entry => !entry.skip);
    if (!selected.length) return [];
    const archives = fresh || locked ? [] : selected.filter(entry => !entry.path && !entry.load && /\.zip$/i.test(entry.file.name)).map(entry => entry.file);
    if (guest) {
        try {
            let index = 0;
            while (index < selected.length && stillActive()) {
                const batch = [];
                let bytes = 0;
                while (index < selected.length && batch.length < 100 && bytes < 16 * 1024 * 1024) {
                    const entry = selected[index++];
                    if (entry.load) progress?.(entry.file);
                    const file = entry.load ? await entry.load(signal) : entry.file;
                    if (!stillActive()) return;
                    batch.push({ ...entry, file });
                    bytes += file.size;
                }
                const result = await saveFiles(batch);
                if (!stillActive()) return;
                emit("usageChanged", result.usage);
                for (const item of result.items) {
                    emit("uploaded", item);
                    onComplete?.(item);
                }
                if (index < selected.length) await new Promise(resolve => setTimeout(resolve, 0));
            }
            if (stillActive()) toast(t("uploadedCount", { count: selected.length }), "success");
        } catch (error) { if (stillActive()) errorToast("errUpload", error); return []; }
        return stillActive() ? archives : [];
    }
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(sessionsKey()) || "{}"); } catch { /* none */ }
    getTray();
    batches.push({ selected, index: 0, accountId, locked, saved, onComplete });
    pending += selected.length;
    pump();
    updateTitle();
    return archives;
}
function fillTray() {
    while (batches.length && tasks.size < trayWindow) {
        const batch = batches[0];
        const { selected, accountId, locked, saved, onComplete } = batch;
        const entry = selected[batch.index];
        selected[batch.index++] = null;
        pending--;
        if (batch.index === selected.length) batches.shift();
        const task = {
            id: ++seq, load: entry.load, file: entry.file, name: entry.name, parentId: entry.parentId, itemId: entry.itemId, locked, fingerprint: entry.load ? entry.parentId + "|" + fingerprint(entry.file) : fingerprint(entry.file),
            status: "queued", sent: 0, hashes: [], received: new Set(), speed: 0, attempts: 0, controller: null, accountId, onComplete,
        };
        const previous = saved[task.fingerprint];
        if (previous && previous.parentId === task.parentId && (previous.itemId || null) === (task.itemId || null)) {
            task.sessionId = previous.id;
        }
        task.entry = tray.add({ name: task.name, icon: locked ? "lock" : itemIconFor(task.name), meta: t("waiting"), pausable: true });
        task.entry.onCancel = () => cancel(task);
        task.entry.onPause = () => pause(task);
        task.entry.onResume = () => resume(task);
        tasks.add(task);
    }
}
const itemIconFor = name => Types.ICONS[Types.categoryOf(name, "")] || "draft";
function uniqueName(name, taken) {
    const lower = new Set(taken.map(value => value.toLowerCase()));
    const dot = name.lastIndexOf(".");
    const base = dot > 0 ? name.slice(0, dot) : name, ext = dot > 0 ? name.slice(dot) : "";
    for (let n = 1; ; n++) { const candidate = `${base} (${n})${ext}`; if (!lower.has(candidate.toLowerCase())) return candidate; }
}
function askDuplicate(name, guest) {
    return new Promise(resolve => {
        let all = false, done = false;
        const finish = choice => { if (!done) { done = true; resolve({ choice, all }); d.close(); } };
        const d = dialog({
            title: t("duplicateTitle"), iconName: "file_copy", size: "mu-dialog-md",
            content: [el("p", { class: "drive-dialog-text", text: t("duplicateBody", { name }) }), check(t("applyToAll"), false, value => { all = value; })],
            onClose: () => { if (!done) { done = true; resolve({ choice: "skip", all }); } },
            actions: [button(t("skip"), () => finish("skip")), button(t(guest ? "guestReplace" : "replaceNewVersion"), () => finish("replace")), button(t("keepBoth"), () => finish("keepBoth"), { primary: true })],
        });
    });
}

function pump() {
    fillTray();
    const limit = Number(state.prefs?.uploads.concurrency || 3);
    for (const task of tasks) {
        if (running >= limit) break;
        if (task.status !== "queued") continue;
        running++;
        task.status = "uploading";
        run(task).finally(() => {
            running--;
            if (task.status === "done" && tasks.delete(task)) {
                finished++;
                task.entry.onPause = task.entry.onResume = task.entry.onCancel = task.entry.retry = null;
                completed.push(task.entry);
                if (completed.length > trayWindow) completed.shift().remove();
            }
            pump();
            updateTitle();
        });
    }
}

/* ---------------------------------------------------------------- one file */
async function run(task) {
    task.controller = new AbortController();
    const signal = task.controller.signal;
    try {
        if (!activeAccount(task.accountId)) throw new ApiError("accountLocked", 401);
        if (!navigator.onLine) throw new ApiError("offline", 0);
        if (task.load) {
            const file = await task.load(signal);
            if (signal.aborted) return;
            if (!activeAccount(task.accountId)) throw new ApiError("accountLocked", 401);
            task.file = file;
            task.load = null;
            task.fromArchive = true;
        }
        let plainChunk = task.locked ? task.chunkPlain ?? chunkBytes() - Vault.OVERHEAD : chunkBytes();
        const size = task.locked ? task.file.size + Vault.OVERHEAD * Math.ceil(task.file.size / plainChunk) : task.file.size;
        if (task.sessionId) {
            try {
                const status = await get(`/uploads/${task.sessionId}`, { signal });
                if (status.status === "completed" && status.itemId) {
                    const { item } = await get(`/items/${status.itemId}`, { signal });
                    task.status = "done";
                    remember(task);
                    task.fileKey = null;
                    task.entry.done(t("uploadedSize", { size: formatBytes(task.file.size) }));
                    emit("uploaded", item);
                    task.onComplete?.(item, task.file);
                    return;
                }
                const invalidVaultSession = task.locked && (!task.fileKey || status.chunkSize !== plainChunk + Vault.OVERHEAD);
                if (status.status !== "active" || status.size !== size || status.encryption || status.locked !== task.locked || invalidVaultSession) {
                    if (status.status === "active") await del(`/uploads/${task.sessionId}`, { signal });
                    throw new ApiError("stale", 409);
                }
                if (!task.locked) plainChunk = status.chunkSize;
                task.received = new Set(status.received);
            } catch (error) {
                if (error.code === "aborted") throw error;
                if (!["notFound", "stale"].includes(error.code)) throw error;
                task.sessionId = null; task.received = new Set(); task.hashes = [];
            }
        }
        const count = Math.ceil(task.file.size / plainChunk);
        const chunkSize = task.locked ? plainChunk + Vault.OVERHEAD : plainChunk;
        if (!task.sessionId) {
            if (task.locked && !task.fileKey) {
                const { fileKey, meta } = await Vault.newFileKey(task.file.size, plainChunk, task.file.type || Types.mimeOf(task.name));
                Object.assign(task, { fileKey, lockMeta: meta, chunkPlain: plainChunk });
            }
            const created = await post("/uploads", {
                parentId: task.itemId ? undefined : task.parentId, itemId: task.itemId || undefined, name: task.name, size, chunkSize,
                mime: task.file.type || "", lastModified: state.prefs?.uploads.preserveModified === false ? undefined : task.file.lastModified,
                locked: task.locked, lockMeta: task.locked ? task.lockMeta : undefined,
            }, { signal, retry: true });
            task.sessionId = created.id;
            task.received = new Set();
            remember(task);
        }
        task.startedAt = performance.now();
        task.sent = [...task.received].reduce((sum, index) => sum + Math.min(chunkSize, size - index * chunkSize), 0);
        task.baseSent = task.sent;
        // Up to two chunks in flight per file.
        const indexes = Array.from({ length: count }, (_, index) => index);
        let next = 0;
        const worker = async () => {
            while (next < indexes.length) {
                const index = indexes[next++];
                await sendChunk(task, index, plainChunk, signal);
            }
        };
        await Promise.all([worker(), worker()]);
        // The whole-file hash is the SHA-256 of the chunk hashes (the server checks it the same way).
        const hashes = [];
        for (let index = 0; index < count; index++) hashes.push(task.hashes[index]);
        const composite = hashes.every(Boolean) ? await sha256Hex(new TextEncoder().encode(hashes.join(""))) : undefined;
        if (!activeAccount(task.accountId)) throw new ApiError("accountLocked", 401);
        const done = await post(`/uploads/${task.sessionId}/complete`, { sha256: composite }, { signal, retry: true });
        task.status = "done";
        remember(task);
        task.fileKey = null;
        task.entry.done(t("uploadedSize", { size: formatBytes(task.file.size) }));
        if (done.usage) { state.usage = done.usage; emit("usageChanged", done.usage); }
        emit("uploaded", done.item);
        task.onComplete?.(done.item, task.file);
        if (state.prefs?.accessibility.announceProgress) announce(t("uploadedNamed", { name: task.name }));
        if (done.duplicates?.length && state.prefs?.uploads.detectDuplicates !== false) {
            toast(t("duplicateContent", { name: task.name, other: done.duplicates[0].name }), "info", {
                actions: [{ label: t("moveCopyToTrash"), onClick: () => post("/items/trash", { ids: [done.item.id] }).then(() => emit("refresh")).catch(error => errorToast("errTrash", error)) }],
            });
        }
        if (!task.locked && state.prefs?.uploads.thumbnails !== false) await makeThumbnail(task.file, done.item);
        if (task.fromArchive) task.file = null;
    } catch (error) {
        if (signal.aborted || task.status === "paused" || task.status === "cancelled") return;
        if (error.code === "aborted") return;
        if (error.code === "offline" || error.code === "network") {
            task.status = "waiting";
            task.entry.setMeta(t("waitingForConnection"));
            window.addEventListener("online", () => { if (task.status === "waiting") { task.status = "queued"; pump(); } }, { once: true });
            return;
        }
        if (error.code === "storageFull") {
            task.status = "waiting";
            task.entry.fail(t("errStorageFull"), () => { task.status = "queued"; pump(); });
            toast(t("errStorageFull"), "error", { actions: [{ label: t("manageStorage"), onClick: () => { location.hash = "#/storage"; } }] });
            return;
        }
        task.status = "failed";
        task.entry.fail(t("errUpload"), () => { task.status = "queued"; task.attempts = 0; pump(); });
        errorToast("errUpload", error, () => { task.status = "queued"; task.entry.setPaused(false); pump(); });
    }
}

async function sendChunk(task, index, plainChunk, signal) {
    if (task.received.has(index)) return;
    const slice = task.file.slice(index * plainChunk, Math.min(task.file.size, (index + 1) * plainChunk));
    let bytes = new Uint8Array(await slice.arrayBuffer());
    if (task.locked) bytes = await Vault.encryptChunk(task.fileKey, index, bytes);
    const hash = await sha256Hex(bytes);
    task.hashes[index] = hash;
    for (let attempt = 0; ; attempt++) {
        if (signal.aborted) throw new ApiError("aborted", 0);
        if (!activeAccount(task.accountId)) throw new ApiError("accountLocked", 401);
        try {
            await request("PUT", `/uploads/${task.sessionId}/chunks/${index}`, { body: bytes, signal, headers: { "x-chunk-sha256": hash }, retry: false });
            break;
        } catch (error) {
            if (error.code === "aborted" || ["storageFull", "notFound", "uploadClosed", "invalidChunkSize"].includes(error.code)) throw error;
            if (attempt >= 5 || error.code === "offline") throw error;
            task.entry.setMeta(t("retrying"));
            await new Promise(resolve => setTimeout(resolve, backoff(attempt)));
        }
    }
    task.received.add(index);
    task.sent += bytes.length;
    const seconds = (performance.now() - task.startedAt) / 1000;
    const rate = (task.sent - task.baseSent) / Math.max(0.25, seconds);
    task.speed = task.speed ? task.speed * 0.7 + rate * 0.3 : rate;
    const total = task.locked ? task.file.size + Vault.OVERHEAD * Math.ceil(task.file.size / plainChunk) : task.file.size;
    const remaining = (total - task.sent) / Math.max(1, task.speed);
    task.entry.progress(total ? task.sent / total : 1, `${formatBytes(task.sent)} / ${formatBytes(total)} · ${formatBytes(task.speed)}/s · ${formatDuration(remaining)}`);
}

export function pause(task) {
    if (task.status !== "uploading" && task.status !== "queued") return;
    task.status = "paused";
    task.controller?.abort();
    task.entry.setPaused(true);
    task.entry.setMeta(t("paused"));
    updateTitle();
}
export function resume(task) {
    if (task.status !== "paused") return;
    task.status = "queued";
    task.entry.setPaused(false);
    task.entry.setMeta(t("resuming"));
    pump();
}
async function cancel(task) {
    const wasActive = task.status;
    task.status = "cancelled";
    task.controller?.abort();
    task.fileKey = null;
    tasks.delete(task);
    queueMicrotask(pump);
    remember(task);
    if (task.sessionId && wasActive !== "done" && activeAccount(task.accountId)) { try { await del(`/uploads/${task.sessionId}`); } catch { /* expires on its own */ } }
    updateTitle();
}
export const pauseAll = () => { for (const task of tasks) pause(task); };
export const resumeAll = () => { for (const task of tasks) resume(task); };
export const activeCount = () => pending + [...tasks].filter(task => ["queued", "uploading", "paused", "waiting"].includes(task.status)).length;

/* ---------------------------------------------------------------- thumbnails (made in the browser) */
async function makeThumbnail(file, item) {
    const kind = Types.previewKind(file.name, file.type);
    if (!["image", "video"].includes(kind) || file.size > 200 * 1024 * 1024) return;
    try {
        const canvas = await mediaThumbnail(file, kind);
        if (!canvas) return;
        const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/webp", 0.8));
        if (!blob) return;
        const result = await request("PUT", `/items/${item.id}/thumbnail?version=${encodeURIComponent(item.currentVersionId)}`, { body: blob, headers: { "content-type": blob.type } });
        if (result.thumbnail) emit("thumbnail", { id: item.id, thumbnail: result.thumbnail });
    } catch { /* thumbnails are optional */ }
}

/* ---------------------------------------------------------------- drag and drop, folder walking */
export async function entriesFromDrop(dataTransfer) {
    const out = [];
    const items = [...(dataTransfer.items || [])].filter(item => item.kind === "file");
    const walk = async (entry, path) => {
        if (entry.isFile) {
            const file = await new Promise((resolve, reject) => entry.file(resolve, reject)).catch(() => null);
            if (file) out.push({ file, path });
        } else if (entry.isDirectory) {
            const reader = entry.createReader();
            const folder = path ? `${path}/${entry.name}` : entry.name;
            for (;;) {
                const batch = await new Promise(resolve => reader.readEntries(resolve, () => resolve([])));
                if (!batch.length) break;
                for (const child of batch) await walk(child, folder);
            }
        }
    };
    const roots = items.map(item => item.webkitGetAsEntry?.()).filter(Boolean);
    if (roots.length) { for (const entry of roots) await walk(entry, ""); }
    else for (const file of dataTransfer.files || []) out.push({ file, path: "" });
    return out;
}
export const entriesFromPicker = (files, folders = false) => files.map(file => ({ file, path: folders && file.webkitRelativePath ? file.webkitRelativePath.split("/").slice(0, -1).join("/") : "" }));

/* ---------------------------------------------------------------- unfinished uploads from earlier visits */
export async function offerResume(uploads) {
    if (!uploads?.length) return;
    toast(t("unfinishedUploads", { count: uploads.length }), "info", {
        duration: 12000,
        actions: [
            { label: t("resume"), onClick: () => resumeEarlier(uploads) },
            { label: t("discard"), onClick: async () => { for (const upload of uploads) await del(`/uploads/${upload.id}`).catch(() => {}); try { localStorage.removeItem(sessionsKey()); } catch { /* blocked */ } } },
        ],
    });
}
async function resumeEarlier(uploads) {
    const { pickFiles } = await import("./ui.js");
    const files = await pickFiles({ multiple: true });
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(sessionsKey()) || "{}"); } catch { /* none */ }
    for (const file of files) {
        const key = fingerprint(file);
        if (saved[key] && uploads.some(entry => entry.id === saved[key].id)) continue;
        const upload = uploads.find(entry => entry.name === file.name && (entry.size === file.size || entry.encryption?.plainSize === file.size || entry.locked));
        if (upload) saved[key] = { id: upload.id, parentId: upload.parentId, itemId: upload.itemId, name: upload.name };
    }
    try { localStorage.setItem(sessionsKey(), JSON.stringify(saved)); } catch { /* blocked */ }
    const byParent = new Map();
    for (const file of files) {
        const match = saved[fingerprint(file)];
        const locked = uploads.find(entry => entry.id === match?.id)?.locked || false;
        const key = match ? `${match.parentId || ""}|${match.itemId || ""}|${locked}` : `${state.rootId}||false`;
        if (!byParent.has(key)) byParent.set(key, []);
        byParent.get(key).push(file);
    }
    for (const [key, list] of byParent) {
        const [parentId, itemId, locked] = key.split("|");
        await upload(list.map(file => ({ file, path: "" })), { parentId: parentId || state.rootId, itemId: itemId || null, locked: locked === "true" });
    }
}
window.addEventListener("offline", () => { for (const task of tasks) if (task.status === "uploading") task.entry?.setMeta(t("waitingForConnection")); });
