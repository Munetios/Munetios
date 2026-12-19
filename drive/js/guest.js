// Guest Drive lives in a separate, origin-local database. No guest operation uses a cloud endpoint.
export const GUEST_QUOTA = 2_000_000_000;
export const GUEST_ID = "guest";
const ROOT = "local-guest-root";
export const isGuestId = value => value === ROOT || typeof value === "string" && /^local-[A-Za-z0-9_-]{22}$/.test(value);
const DAY = 86_400_000;
const Types = window.MunetiosDriveTypes;
const owner = { id: GUEST_ID };
const root = { id: ROOT, kind: "folder", space: "root", parentId: null, name: "", size: 0, ownedByMe: true, role: "owner", owner, local: true };
let database;

function fail(code, status = 400) { throw Object.assign(new Error(code), { code, status }); }
function open() {
    if (!database) {
        database = new Promise((resolve, reject) => {
            const request = indexedDB.open("munetios-drive-guest", 1);
            request.onupgradeneeded = () => {
                for (const name of ["items", "blobs", "prefs"]) request.result.createObjectStore(name);
            };
            request.onerror = () => reject(request.error);
            request.onsuccess = () => {
                const db = request.result;
                db.onversionchange = () => { db.close(); database = null; };
                resolve(db);
            };
        });
        database.catch(() => { database = null; });
    }
    return database;
}
const read = request => new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
});
async function transaction(mode, run) {
    const db = await open();
    const tx = db.transaction(["items", "blobs", "prefs"], mode);
    const finished = new Promise((resolve, reject) => {
        tx.oncomplete = resolve;
        tx.onabort = tx.onerror = () => reject(tx.error || new Error("storage"));
    });
    finished.catch(() => {});
    const stores = Object.fromEntries(["items", "blobs", "prefs"].map(name => [name, tx.objectStore(name)]));
    try {
        const result = await run(stores);
        await finished;
        return result;
    } catch (error) {
        try { tx.abort(); } catch { /* already closed */ }
        if (error.name === "QuotaExceededError") fail("guestDeviceStorageFull", 413);
        throw error;
    }
}
const id = () => "local-" + btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16)))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const quota = entries => ({ used: entries.reduce((sum, item) => sum + item.size, 0), reserved: 0, quota: GUEST_QUOTA });
const makeItem = (name, parentId, kind) => ({
    id: id(), name, parentId, kind, space: "drive", size: 0, local: true, owner, ownedByMe: true, role: "owner",
    createdAt: Date.now(), modifiedAt: Date.now(), version: 1, tags: [], category: kind,
});

function ancestors(item, byId) {
    const chain = [];
    while (item.parentId) {
        item = byId.get(item.parentId);
        if (!item) break;
        chain.unshift(item);
    }
    return chain;
}
function verifyQuota(used) {
    if (used > GUEST_QUOTA) fail("guestQuota", 413);
}
export async function localBlob(itemId) {
    const blob = await transaction("readonly", ({ blobs }) => read(blobs.get(itemId)));
    if (!(blob instanceof Blob)) fail("notFound", 404);
    return blob;
}
// Index existing destinations once instead of re-reading the entire guest database for every path.
export async function guestUploadIndex() {
    const stored = await transaction("readonly", ({ items }) => read(items.getAll()));
    const folders = new Map(), files = new Map();
    for (let i = 0; i < stored.length; i++) {
        if (i && i % 1000 === 0) await new Promise(resolve => setTimeout(resolve, 0));
        const item = stored[i];
        if (item.trashedAt) continue;
        if (item.kind === "folder") {
            const key = item.parentId + "/" + item.name;
            if (!folders.has(key)) folders.set(key, item.id);
        } else if (item.kind === "file") {
            if (!files.has(item.parentId)) files.set(item.parentId, new Map());
            files.get(item.parentId).set(item.name.toLowerCase(), { id: item.id, name: item.name });
        }
    }
    return { folders, files };
}

export async function createGuestFolders(paths, folders, active, existing) {
    const pending = [];
    const flush = () => transaction("readwrite", async ({ items }) => {
        if (!active()) throw new DOMException("Cancelled", "AbortError");
        const parents = new Set(pending.map(item => item.parentId));
        for (const item of pending) parents.delete(item.id);
        for (const id of parents) {
            if (id === ROOT) continue;
            const parent = await read(items.get(id));
            if (parent?.kind !== "folder" || parent.trashedAt) fail("notFound", 404);
        }
        for (const item of pending) items.add(item, item.id);
        pending.length = 0;
    });
    for (const path of paths) {
        let key = "";
        for (const part of path.split("/")) {
            const parent = folders.get(key);
            const name = Types.cleanName(part);
            if (!name) fail("invalidName");
            key = key ? key + "/" + name : name;
            if (folders.has(key)) continue;
            const previous = existing?.get(parent + "/" + name);
            if (previous) { folders.set(key, previous); continue; }
            const item = makeItem(name, parent, "folder");
            folders.set(key, item.id);
            pending.push(item);
            if (pending.length >= 100) await flush();
        }
    }
    if (pending.length) await flush();
}
export async function saveFiles(entries) {
    return transaction("readwrite", async ({ items, blobs, prefs }) => {
        // Keep the byte total transactional across batches and tabs. Other writes invalidate it.
        let used = await read(prefs.get("usedBytes"));
        if (used == null) used = quota(await read(items.getAll())).used;
        const ids = new Set(entries.flatMap(entry => [entry.parentId, entry.itemId]).filter(id => id && id !== ROOT));
        const byId = new Map([[ROOT, root]]);
        await Promise.all([...ids].map(async id => byId.set(id, await read(items.get(id)))));
        for (const entry of entries) {
            const previous = entry.itemId && byId.get(entry.itemId);
            if (previous && !byId.has(previous.parentId)) byId.set(previous.parentId, await read(items.get(previous.parentId)));
        }
        const changes = [];
        for (const entry of entries) {
            if (entry.file.size > GUEST_QUOTA) fail("guestQuota", 413);
            const previous = entry.itemId && byId.get(entry.itemId);
            const parent = byId.get(previous?.parentId || entry.parentId);
            if (parent?.kind !== "folder" || parent.trashedAt || (entry.itemId && (previous?.kind !== "file" || previous.trashedAt))) fail("notFound", 404);
            used += entry.file.size - (previous?.size || 0);
            const next = { ...(previous || makeItem(entry.name, parent.id, "file")), size: entry.file.size,
                ext: Types.extOf(entry.name), mime: Types.mimeOf(entry.name, entry.file.type),
                category: Types.categoryOf(entry.name, entry.file.type), modifiedAt: Date.now(), uploadedAt: Date.now(), currentVersionId: id() };
            byId.set(next.id, next);
            changes.push({ item: next, file: entry.file });
        }
        verifyQuota(used);
        prefs.put(used, "usedBytes");
        for (const { item, file } of changes) {
            items.put(item, item.id);
            blobs.put(file, item.id);
        }
        return { items: changes.map(change => change.item), usage: { quota: GUEST_QUOTA, used, reserved: 0 } };
    });
}

function sortPage(items, params, defaultSort = "name") {
    const offset = Math.max(0, Number(params.get("cursor") || params.get("offset")) || 0);
    const limit = Math.max(1, Number(params.get("limit")) || 100);
    const sort = { name: "name", size: "size", created: "createdAt", modified: "modifiedAt", owner: "name", type: "category", recent: "viewedAt" };
    const key = sort[params.get("sort") || defaultSort] || "name";
    const dir = (params.get("dir") || (defaultSort === "recent" ? "desc" : "asc")) === "desc" ? -1 : 1;
    items.sort((a, b) => {
        if (params.get("foldersFirst") !== "0" && (a.kind === "folder") !== (b.kind === "folder")) return a.kind === "folder" ? -1 : 1;
        const left = a[key], right = b[key];
        const order = typeof left === "number" && typeof right === "number" ? left - right : String(left ?? "").localeCompare(String(right ?? ""));
        return dir * order || a.id.localeCompare(b.id);
    });
    return { items: items.slice(offset, offset + limit), cursor: offset + limit < items.length ? String(offset + limit) : null };
}

function searchItems(visible, params, byId) {
    const caps = { modifiedAfter: ["modifiedAt", true], modifiedBefore: ["modifiedAt", false],
        createdAfter: ["createdAt", true], createdBefore: ["createdAt", false], minSize: ["size", true], maxSize: ["size", false] };
    return visible.filter(item => {
        if (params.get("owner") === "others" || params.has("shared") || params.has("locked")) return false;
        if (params.has("type") && !params.get("type").split(",").includes(item.category)) return false;
        if (params.has("kind") && params.get("kind") !== item.kind || params.has("ext") && params.get("ext") !== item.ext) return false;
        if (params.has("starred") && !item.starred || params.has("folder") && !ancestors(item, byId).some(parent => parent.id === params.get("folder"))) return false;
        if (params.has("q") && !item.name.toLowerCase().includes(params.get("q").toLowerCase())) return false;
        return Object.entries(caps).every(([filter, [key, lower]]) => !params.has(filter) ||
            (lower ? item[key] >= Number(params.get(filter)) : item[key] <= Number(params.get(filter))));
    });
}

export async function guestRequest(method, path, body, signal) {
    signal?.throwIfAborted();
    const url = new URL(path, location.origin);
    const params = url.searchParams;
    const [group, action, sub] = url.pathname.split("/").filter(Boolean);
    const result = await transaction(method === "GET" && group !== "bootstrap" ? "readonly" : "readwrite", async ({ items, blobs, prefs }) => {
        if (method !== "GET" || group === "bootstrap") prefs.delete("usedBytes");
        let stored = await read(items.getAll());
        if (group === "bootstrap") {
            const now = Date.now();
            stored = stored.filter(item => {
                if (!item.purgeAfter || item.purgeAfter > now) return true;
                items.delete(item.id);
                blobs.delete(item.id);
                return false;
            });
        }
        const visible = stored.filter(item => !item.trashedAt);
        const byId = new Map([[ROOT, root], ...stored.map(item => [item.id, item])]);
        const usage = quota(stored);
        const resolve = (value, kind = null, allowTrash = false) => {
            const item = byId.get(value);
            if (!item || kind && item.kind !== kind || !allowTrash && item.trashedAt) fail("notFound", 404);
            return item;
        };
        const put = item => { items.put(item, item.id); byId.set(item.id, item); };
        const list = (entries, key) => sortPage(entries, params, key);
        if (group === "bootstrap" || group === "preferences") {
            const previous = (await read(prefs.get("settings"))) || { version: 0, data: {} };
            if (method === "PUT") {
                const next = { version: previous.version + 1, data: body.data };
                prefs.put(next, "settings");
                return next;
            }
            return group === "preferences" ? previous : { account: owner, rootId: ROOT, usage, preferences: previous, uploads: [], unreadNotifications: 0 };
        }
        if (group === "home" && method === "GET") {
            const files = visible.filter(item => item.kind === "file");
            const recentOpened = files.filter(item => item.viewedAt).sort((a, b) => b.viewedAt - a.viewedAt).slice(0, 12);
            return { usage, recentOpened, suggested: recentOpened.slice(0, 8), suggestedFolders: [], shared: [],
                continueWorking: recentOpened.filter(item => ["document", "spreadsheet"].includes(item.category)),
                recentModified: files.slice().sort((a, b) => b.modifiedAt - a.modifiedAt).slice(0, 12),
                uploads: files.filter(item => item.uploadedAt).sort((a, b) => b.uploadedAt - a.uploadedAt).slice(0, 12) };
        }
        if (group === "usage" && method === "GET") return usage;
        if (group === "storage" && method === "GET") {
            const groups = {}, trash = { bytes: 0 };
            for (const item of stored) {
                if (item.trashedAt) { trash.bytes += item.size; continue; }
                const key = Types.STORAGE_GROUP[item.category] || "other";
                groups[key] ||= { bytes: 0 };
                groups[key].bytes += item.size;
            }
            const offset = Math.max(0, Number(params.get("offset")) || 0);
            const files = visible.filter(item => item.kind === "file").sort((a, b) => b.size - a.size);
            return { usage, groups, trash, versions: { bytes: 0 }, largest: files.slice(offset, offset + 50), more: files.length > offset + 50 };
        }
        if (group === "recent" && method === "GET") return list(visible.filter(item => item.viewedAt), "recent");
        if (group === "starred" && method === "GET") return list(visible.filter(item => item.starred));
        if (group === "trash" && method === "GET") return list(stored.filter(item => item.trashRoot));
        if (group === "search" && method === "GET") return list(searchItems(visible, params, byId));
        if (group === "folders" && method === "POST") {
            let folder = resolve(body.parentId || ROOT, "folder");
            for (const segment of action === "path" ? body.path : [body.name]) {
                const name = Types.cleanName(segment);
                if (!name) fail("invalidName");
                const existing = action === "path" && [...byId.values()].find(item => item.kind === "folder" && !item.trashedAt && item.parentId === folder.id && item.name === name);
                folder = existing || makeItem(name, folder.id, "folder");
                if (!existing) put(folder);
            }
            return { item: folder };
        }
        if (group === "uploads" && action === "check" && method === "POST") {
            const names = new Set(body.names.map(name => name.toLowerCase()));
            return { usage, conflicts: visible.filter(item => item.parentId === body.parentId && names.has(item.name.toLowerCase())) };
        }
        if (group === "items" && method === "GET") {
            const item = resolve(action, null, true);
            if (!sub) return { item, breadcrumbs: ancestors(item, byId), rootId: ROOT };
            if (sub === "children" && item.kind === "folder" && !item.trashedAt) return { ...list(visible.filter(child => child.parentId === item.id)), role: item.role };
        }
        if (group === "items" && (method === "PATCH" && !sub || method === "PUT" && sub === "tags" || method === "POST" && sub === "view")) {
            const item = resolve(action);
            const changes = sub === "tags" ? { tags: body.tags } : sub === "view" ? { viewedAt: Date.now() } :
                Object.fromEntries(["name", "description", "color"].filter(key => key in body).map(key => [key, body[key]]));
            if ("name" in changes && !(changes.name = Types.cleanName(changes.name))) fail("invalidName");
            const next = { ...item, ...changes };
            put(next);
            return { item: next, tags: next.tags };
        }
        if (group === "items" && method === "POST" && action === "star") {
            for (const itemId of body.ids) put({ ...resolve(itemId), starred: Boolean(body.starred) });
            return { ok: true };
        }
        if (group === "items" && method === "POST" && (["move", "copy"].includes(action) || sub === "duplicate")) {
            const source = sub === "duplicate" ? [resolve(action)] : body.ids.map(itemId => resolve(itemId));
            const destination = resolve(sub === "duplicate" ? source[0].parentId : body.parentId, "folder");
            const moved = [], copies = [];
            const copy = async (item, parent, name = item.name) => {
                const next = { ...item, ...makeItem(name, parent, item.kind), size: item.size, ext: item.ext, mime: item.mime, category: item.category, tags: item.tags,
                    currentVersionId: item.kind === "file" ? id() : undefined };
                put(next);
                if (next.kind === "file") {
                    verifyQuota(usage.used += item.size);
                    blobs.put(await read(blobs.get(item.id)), next.id);
                } else for (const child of visible.filter(entry => entry.parentId === item.id)) await copy(child, next.id);
                return next;
            };
            for (const item of source) {
                if (item.id === ROOT || item.id === destination.id || ancestors(destination, byId).some(node => node.id === item.id)) fail("invalidMove");
                if (action === "move") {
                    moved.push({ id: item.id, from: item.parentId });
                    put({ ...item, parentId: destination.id });
                } else {
                    const name = sub === "duplicate" && Types.cleanName(body.name);
                    copies.push(await copy(item, destination.id, name || item.name));
                }
            }
            return { moved, items: copies, item: copies[0] };
        }
        if (method === "POST" && (group === "trash" && action === "empty" || group === "items" && ["trash", "restore", "delete"].includes(action))) {
            const selected = new Set(group === "trash" ? stored.filter(item => item.trashRoot).map(item => item.id) : body.ids);
            const affected = stored.filter(item => selected.has(item.id) || ancestors(item, byId).some(parent => selected.has(parent.id)));
            let bytes = 0;
            for (const item of affected) {
                if (action === "trash" && !item.trashedAt) {
                    const trashRootId = ancestors(item, byId).find(parent => selected.has(parent.id))?.id || item.id;
                    put({ ...item, trashedAt: Date.now(), purgeAfter: Date.now() + 30 * DAY, trashRootId, trashRoot: trashRootId === item.id });
                } else if (action === "restore" && item.trashedAt && selected.has(item.trashRootId)) {
                    const parent = byId.get(item.parentId);
                    put({ ...item, parentId: parent && (!parent.trashedAt || selected.has(parent.trashRootId)) ? parent.id : ROOT, trashedAt: null, purgeAfter: null, trashRootId: null, trashRoot: false });
                } else if (["delete", "empty"].includes(action) && item.trashedAt) {
                    bytes += item.size;
                    items.delete(item.id);
                    blobs.delete(item.id);
                }
            }
            return { bytes, usage: { ...usage, used: usage.used - bytes } };
        }
        fail("notFound", 404);
    });
    signal?.throwIfAborted();
    return result;
}
