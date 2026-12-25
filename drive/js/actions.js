// File operations, context menus, Open with, clipboard (cut, copy, paste), and undo.
// Changes update the view right away and roll back if the server refuses them. While offline, supported
// changes (rename, move, favorite, color, description, Trash, new folder) are queued and sync later.
import { state, emit, byId } from "./state.js";
import { get, post, patch, contentUrl, query } from "./api.js";
import { t, formatBytes } from "./i18n.js";
import { el, icon, iconButton, button, menu, dialog, toast, errorToast, promptDialog, confirmDialog, downloadUrl, downloadBlob, pickFiles, emptyState, announce } from "./ui.js";
import { patchItems, removeItems, addItems, reload, selected, itemIcon } from "./views.js";
import * as Preview from "./preview.js";
import * as Offline from "./offline.js";
import * as Vault from "./vault.js";
import * as Uploads from "./uploads.js";
import * as Encryption from "./encryption.js";
import { loadJsZip } from "./formats.js";
import { openShare, copyText, appLink } from "./share.js";
import * as Details from "./details.js";

const Types = window.MunetiosDriveTypes;
const undoStack = [];
export const FOLDER_COLORS = ["#8f5cff", "#e05cff", "#ff5c8a", "#ff8a3d", "#ffcf4a", "#43d9a0", "#3dc7ff", "#5c7cff", "#9aa3b5"];

/* ---------------------------------------------------------------- undo */
function pushUndo(label, undo) {
    undoStack.push({ label, undo });
    if (undoStack.length > 30) undoStack.shift();
    toast(label, "success", { actions: [{ label: t("undo"), onClick: () => undoLast() }] });
}
export async function undoLast() {
    const entry = undoStack.pop();
    if (!entry) { toast(t("nothingToUndo"), "info"); return; }
    try { await entry.undo(); toast(t("undone"), "success"); emit("refresh"); }
    catch (error) { errorToast("errUndo", error); }
}
const offlineQueue = async (op, apply) => {
    await Offline.queue(op);
    apply?.();
    toast(t("savedOffline"), "info");
};
const isOfflineError = error => error?.code === "offline" || error?.code === "network";

/* ---------------------------------------------------------------- Munetios apps (only real routes) */
// OmniWrite opens documents, text, Markdown, DOCX, PDF, designs, and 3D models. Sheets (inside OmniWrite) opens MSHEET, XLSX, CSV, TSV.
export function appsFor(item) {
    if (state.guest || !item || item.kind !== "file" || item.locked || item.local) return [];
    const ext = item.ext;
    const apps = [];
    if (state.prefs?.apps.omniwrite !== false && ["mwrite", "docx", "txt", "md", "pdf", "mdesign", "obj", "stl"].includes(ext)) apps.push({ id: "omniwrite", name: "Munetios OmniWrite", icon: ["mdesign", "obj", "stl"].includes(ext) ? "design_services" : "edit_document", url: `/omniwrite/?drive=${item.id}` });
    if (state.prefs?.apps.sheets !== false && ["msheet", "xlsx", "csv", "tsv"].includes(ext)) apps.push({ id: "sheets", name: "Munetios Sheets", icon: "table_chart", url: `/omniwrite/?drive=${item.id}` });
    return apps;
}
export function openWithMenu(anchor, item, point = null) {
    const apps = appsFor(item);
    menu(anchor, [
        { icon: "visibility", label: t("preview"), action: () => Preview.open(item) },
        ...apps.map(app => ({ icon: app.icon, label: app.name, action: () => window.open(app.url, "_blank", "noopener") })),
        "sep",
        { org: "drive.downloads", icon: "download", label: t("downloadToDevice"), action: () => download([item]) },
    ], { point, label: t("openWith") });
}

/* ---------------------------------------------------------------- open */
export async function open(item) {
    if (!item) return;
    if (item.kind === "shortcut") {
        if (!item.target) { toast(t("errShortcutMissing"), "error"); return; }
        if (item.target.kind === "folder") { location.hash = `#/folder/${item.targetId}`; return; }
        try { const { item: target } = await get(`/items/${item.targetId}`); return open(target); }
        catch (error) { errorToast("errOpen", error); return; }
    }
    if (item.kind === "folder") { location.hash = `#/folder/${item.id}`; return; }
    if (item.trashedAt) { Details.openFor(item); return; }
    const apps = appsFor(item);
    if (state.prefs?.general.openFiles === "app" && apps.length) { window.open(apps[0].url, "_blank", "noopener"); recordView(item); return; }
    await Preview.open(item);
}
export function recordView(item) {
    if (state.prefs?.privacy.recordViews === false || !state.guest && !navigator.onLine) return;
    post(`/items/${item.id}/view`, {}).catch(() => {});
}

/* ---------------------------------------------------------------- download */
export async function download(items) {
    if (window.MunetiosOrgPolicies?.blocked("drive", "downloads")) return;
    items = items.map(item => (item.kind === "shortcut" && item.target ? { ...item.target, id: item.targetId } : item)).filter(item => item.kind !== "shortcut");
    if (!items.length) return;
    const locked = items.filter(item => item.locked);
    for (const item of locked) await downloadProtected(item);
    const plain = items.filter(item => !item.locked);
    if (!plain.length) return;
    if (plain.length === 1 && plain[0].kind === "file") {
        if (plain[0].local || plain[0].encryption || !navigator.onLine && Offline.isOffline(plain[0].id)) return downloadProtected(plain[0]);
        downloadUrl(contentUrl(plain[0].id, { download: true }));
        return;
    }
    try {
        if (state.guest) return await downloadLocalZip(plain);
        const { url } = await post("/zip", { ids: plain.map(item => item.id) });
        downloadUrl(url);
        toast(t("preparingZip"), "info");
    } catch (error) {
        if (error.code === "clientArchive") {
            try { await downloadLocalZip(plain); return; }
            catch (localError) { errorToast("errDownload", localError, () => download(plain)); return; }
        }
        errorToast("errDownload", error, () => download(plain));
    }
}
async function downloadLocalZip(items) {
    const JSZip = await loadJsZip();
    const zip = new JSZip();
    const names = new Set();
    const add = async (item, prefix) => {
        if (item.kind === "shortcut" || item.locked) return;
        const original = prefix + item.name;
        const suffix = item.kind === "file" && item.ext ? "." + item.ext : "";
        let path = original;
        for (let n = 1; names.has(path.toLowerCase()); n++) {
            path = (suffix ? original.slice(0, -suffix.length) : original) + ` (${n})` + suffix;
        }
        names.add(path.toLowerCase());
        if (item.kind === "file") {
            zip.file(path, await Preview.fileBlob(item), { date: new Date(item.modifiedAt) });
            return;
        }
        zip.folder(path);
        let cursor;
        do {
            const page = await get(`/items/${item.id}/children` + query({ cursor }));
            for (const child of page.items) await add(child, path + "/");
            cursor = page.cursor;
        } while (cursor);
    };
    toast(t("preparingZip"), "info");
    for (const item of items) await add(item, "");
    const name = items.length === 1 ? items[0].name : "Munetios Drive";
    downloadBlob(await zip.generateAsync({ type: "blob" }), name + ".zip");
}
async function downloadProtected(item, version = null) {
    if (item.locked && !Vault.unlocked()) { if (!(await unlockVault())) return; }
    try {
        const blob = await Preview.fileBlob(item, { version: version?.id || null });
        downloadBlob(blob, item.name);
    } catch (error) { errorToast("errDownload", error, () => downloadProtected(item, version)); }
}
export const downloadVersion = (item, version) => downloadProtected({ ...item, lockMeta: version.lockMeta || item.lockMeta, encryption: version.encryption }, version);

/* ---------------------------------------------------------------- create */
export async function newFolder(parentId = currentFolderId()) {
    const name = await promptDialog({ title: t("newFolder"), label: t("folderName"), value: t("untitledFolder"), confirm: t("create"), iconName: "create_new_folder" });
    if (!name) return;
    const clean = Types.cleanName(name);
    if (!clean) { toast(t("errInvalidName"), "error"); return; }
    try {
        const { item } = await post("/folders", { parentId, name: clean });
        if (parentId === currentFolderId()) addItems([item]);
        pushUndo(t("folderCreated", { name: clean }), () => post("/items/trash", { ids: [item.id] }));
    } catch (error) {
        if (isOfflineError(error)) return offlineQueue({ type: "folder", parentId, name: clean, label: clean });
        errorToast("errCreateFolder", error, () => newFolder(parentId));
    }
}
export async function newDocument(type, parentId = currentFolderId()) {
    const name = await promptDialog({ title: type === "document" ? t("newDocument") : type === "design" ? t("newDesign") : t("newSpreadsheet"), label: t("name"), value: type === "document" ? t("untitledDocument") : type === "design" ? t("untitledDesign") : t("untitledSpreadsheet"), confirm: t("create"), iconName: type === "document" ? "edit_document" : type === "design" ? "design_services" : "table_chart" });
    if (!name) return;
    try {
        const format = type === "document" ? "mwrite" : type === "design" ? "mdesign" : "msheet";
        const filename = name.toLowerCase().endsWith("." + format) ? name : `${name}.${format}`;
        if (!Types.cleanName(filename)) { toast(t("errInvalidName"), "error"); return; }
        const data = type === "document" ? { title: name, content: "<p><br></p>" } :
            type === "design" ? { title: name, pages: [{ kind: "2d", objects: [] }], assets: {} } :
            { title: name, activeSheet: 0, sheets: [{ id: "sheet1", name: t("sheetOne"), rows: 100, cols: 26, cells: {} }] };
        const blob = window.OmniNativeFiles.encode(format, data);
        const file = new File([blob], filename, { type: blob.type });
        await Uploads.upload([{ file, path: "" }], { parentId, onComplete: item => {
            toast(t("createdNamed", { name: item.name }), "success", { actions: appsFor(item).map(app => ({ label: t("openIn", { app: app.name }), onClick: () => window.open(app.url, "_blank", "noopener") })) });
        } });
    } catch (error) { errorToast("errCreateFile", error, () => newDocument(type, parentId)); }
}
// New note: SupaNotes' own new-note modal, in a frame on the same origin. SupaNotes saves the note itself.
export function newNote() {
    Preview.close();
    const accountId = state.account?.id;
    const parentId = currentFolderId();
    const locked = state.route.name === "locked";
    // The frame stays invisible until SupaNotes has shown its note window, so its page never flashes;
    // a spinner shows while it loads.
    const frame = el("iframe", { class: "drive-supanotes-frame", src: "/supanotes/#/new-note", title: t("newNote"), allowtransparency: "true" });
    const spinner = el("div", { class: "spinner-container", role: "status", "aria-label": t("loading") });
    spinner.innerHTML = '<svg class="google-spinner" viewBox="0 0 50 50" aria-hidden="true" focusable="false"><circle class="spinner-circle" cx="25" cy="25" r="20" fill="none" stroke-width="5"></circle></svg>';
    const layer = el("div", { class: "drive-supanotes-layer is-loading", role: "dialog", tabindex: "-1", "aria-modal": "true", "aria-label": t("newNote"), "aria-busy": "true" }, spinner, frame);
    const opener = document.activeElement;
    let ready = false;
    const reveal = () => {
        if (ready) return;
        ready = true;
        clearTimeout(fallback);
        layer.classList.remove("is-loading");
        layer.removeAttribute("aria-busy");
        spinner.remove();
        frame.contentDocument?.getElementById("noteTitleInput")?.focus();
    };
    const close = () => {
        clearTimeout(fallback);
        window.removeEventListener("message", onMessage);
        layer.remove();
        (opener?.isConnected && opener !== document.body ? opener : document.getElementById("newButton"))?.focus();
    };
    const onMessage = event => {
        if (event.origin !== location.origin || event.source !== frame.contentWindow) return;
        if (event.data?.type === "munetios-supanotes-ready") reveal();
        if (event.data?.type === "munetios-supanotes-closed") {
            close();
            const note = event.data.note;
            if (!note || typeof note.html !== "string" || typeof note.name !== "string") return;
            toast(t("noteSaved"), "success", { actions: [{ label: t("openSupaNotes"), onClick: () => window.open("/supanotes/", "_blank", "noopener") }] });
            if (state.account?.id !== accountId || window.MunetiosAccount?.state.revocation) return;
            const file = new File([note.html], note.name, { type: "text/html" });
            void Uploads.upload([{ file, path: "" }], { parentId, locked });
        }
    };
    // If SupaNotes can't load, close the layer and say so instead of spinning forever.
    const fallback = setTimeout(() => { if (!ready) { close(); errorToast("errLoad", { code: "unavailable" }, newNote); } }, 20000);
    window.addEventListener("message", onMessage);
    layer.addEventListener("keydown", event => { if (event.key === "Escape") close(); });
    document.body.append(layer);
    layer.focus();
}
export async function uploadZip(parentId = currentFolderId(), archive = null) {
    if (window.MunetiosOrgPolicies?.blocked("drive", "uploads")) return;
    const accountId = state.account?.id;
    const guest = state.guest;
    const active = () => state.account?.id === accountId && state.guest === guest &&
        (guest ? !window.MunetiosAccount?.state.account : String(window.MunetiosAccount?.state.account?.id) === String(accountId) && !window.MunetiosAccount?.state.revocation);
    const [source] = archive ? [archive] : await pickFiles({ accept: ".zip,application/zip", multiple: false });
    if (!source || !active()) return;
    const name = Types.cleanName(source.name.replace(/\.zip$/i, ""));
    if (!name) return toast(t("errInvalidName"), "error");
    const directories = new Set();
    const controller = new AbortController();
    const status = el("p", { class: "drive-dialog-text", role: "status", text: t("loading") });
    const start = button(t("confirm"), submit, { primary: true, disabled: true });
    const modal = dialog({
        title: name, iconName: "folder_zip", size: "mu-dialog-md", content: [status],
        actions: [button(t("cancel"), () => modal.close()), ...(archive ? [] : [start])],
        onClose: () => controller.abort(),
    });
    let entries;
    try {
        const { scan } = await import("./takeout.js");
        entries = (await scan([source], controller.signal, directories)).get("zip") || [];
        // A ZIP exported from the same-named folder already includes the destination root.
        const underRoot = path => path === name || path.startsWith(name + "/");
        if (entries.every(entry => underRoot(entry.path)) && [...directories].every(underRoot)) {
            for (const entry of entries) entry.path = entry.path.slice(name.length + 1);
            const nested = [...directories];
            directories.clear();
            for (const path of nested) if (path !== name) directories.add(path.slice(name.length + 1));
        }
        if (!active()) return modal.close();
        const size = entries.reduce((sum, entry) => sum + entry.file.size, 0);
        const usage = state.usage;
        if (usage && size > usage.quota - usage.used - (usage.reserved || 0)) {
            status.textContent = t(guest ? "guestQuota" : "errStorageFull");
            if (archive) { modal.close(); toast(status.textContent, "error"); }
            return;
        }
        status.textContent = t("zipSummary", { count: entries.length, size: formatBytes(size) });
        if (archive) return submit();
        start.disabled = false;
    } catch {
        if (controller.signal.aborted) return;
        status.textContent = t("invalidZip");
        if (archive) { modal.close(); toast(status.textContent, "error"); }
    }
    async function submit() {
        start.disabled = true;
        if (controller.signal.aborted || !active()) return modal.close();
        if (!guest) modal.close();
        try {
            const { item } = await post("/folders", { parentId, name });
            if (!active()) return;
            if (parentId === currentFolderId()) addItems([item]);
            await Uploads.upload(entries, { parentId: item.id, directories: [...directories], fresh: true,
                signal: guest ? controller.signal : null,
                progress: file => { status.textContent = t("loading") + " " + file.name; } });
        } catch (error) { errorToast("errUpload", error); }
        finally { if (guest) modal.close(); }
    }
}
export async function uploadFiles({ folders = false, locked = false, parentId = currentFolderId() } = {}) {
    if (window.MunetiosOrgPolicies?.blocked("drive", "uploads")) return;
    const files = await pickFiles({ multiple: true, directory: folders });
    if (files.length) await uploadSelection(Uploads.entriesFromPicker(files, folders), { parentId, locked });
}
export async function uploadSelection(entries, { parentId, locked = false, directories = [] }) {
    const accountId = state.account?.id;
    const guest = state.guest;
    const archives = await Uploads.upload(entries, { parentId, locked, directories });
    if (locked || !archives) return;
    for (const file of archives) {
        if (state.account?.id !== accountId || state.guest !== guest) return;
        await uploadZip(parentId, file);
    }
}
export async function importFiles(source, parentId = currentFolderId()) {
    if (window.MunetiosOrgPolicies?.blocked("drive", "uploads")) return;
    const account = window.MunetiosAccount;
    const accountId = account.state.account?.id;
    try {
        if (source === "takeout") return (await import("./takeout.js")).openTakeout();
        const omniwrite = source === "photos" ? null : await import("./omniwrite.js");
        const files = omniwrite ? await omniwrite.pickOmniWrite() : await (await import("./photos.js")).pickPhotos();
        if (files.length && account.state.account?.id === accountId && !account.state.revocation) {
            await Uploads.upload(files.map(file => ({ file, path: "" })), {
                parentId, onComplete: omniwrite ? (item, file) => { void omniwrite.linkImportedFile(item, file, accountId).catch(() => {}); } : null,
            });
        }
    } catch (error) { errorToast("errLoad", error, () => importFiles(source, parentId)); }
}
export async function uploadVersion(item, file) {
    await Uploads.upload([{ file, path: "" }], { parentId: item.parentId, itemId: item.id, locked: item.locked });
}
export function currentFolderId() {
    const folder = state.folder;
    return folder && (folder.role === "owner" || folder.role === "editor") ? folder.id : state.rootId;
}

/* ---------------------------------------------------------------- rename, color, describe */
export async function rename(item) {
    const name = await promptDialog({ title: t("rename"), label: t("name"), value: item.name, confirm: t("rename"), iconName: "drive_file_rename_outline", selectBase: item.kind === "file" });
    if (!name || name === item.name) return;
    const clean = Types.cleanName(name);
    if (!clean) { toast(t("errInvalidName"), "error"); return; }
    const before = item.name;
    patchItems([{ id: item.id, name: clean }]);
    try {
        const { item: updated } = await patch(`/items/${item.id}`, { name: clean, baseVersion: item.version });
        patchItems([updated]);
        pushUndo(t("renamedTo", { name: clean }), () => patch(`/items/${item.id}`, { name: before }));
    } catch (error) {
        if (isOfflineError(error)) return offlineQueue({ type: "update", id: item.id, changes: { name: clean }, baseVersion: item.version, label: before });
        patchItems([{ id: item.id, name: before }]);
        errorToast("errRename", error, () => rename(item));
    }
}
export async function setColor(items, color) {
    const previous = items.map(item => ({ id: item.id, color: item.color }));
    patchItems(items.map(item => ({ id: item.id, color })));
    try {
        for (const item of items) await patch(`/items/${item.id}`, { color });
        pushUndo(t("colorChanged"), async () => { for (const entry of previous) await patch(`/items/${entry.id}`, { color: entry.color || null }); });
    } catch (error) {
        if (isOfflineError(error)) { for (const item of items) await Offline.queue({ type: "update", id: item.id, changes: { color }, label: item.name }); return; }
        patchItems(previous);
        errorToast("errSave", error);
    }
}
export async function star(items) {
    const starred = !items.every(item => item.starred);
    patchItems(items.map(item => ({ id: item.id, starred })));
    try {
        await post("/items/star", { ids: items.map(item => item.id), starred });
        announce(starred ? t("addedToFavorites") : t("removedFromFavorites"));
        if (!starred && state.route.name === "favorites") removeItems(items.map(item => item.id));
    } catch (error) {
        if (isOfflineError(error)) return offlineQueue({ type: "star", ids: items.map(item => item.id), starred });
        patchItems(items.map(item => ({ id: item.id, starred: !starred })));
        errorToast("errSave", error, () => star(items));
    }
}

/* ---------------------------------------------------------------- move, copy, shortcuts */
export async function move(ids, parentId) {
    const items = ids.map(id => byId(id)).filter(Boolean);
    const leaving = ["folder", "myDrive"].includes(state.route.name) && parentId !== state.folder?.id;
    if (leaving) removeItems(ids);
    try {
        const result = await moveTo(ids, parentId);
        pushUndo(t("movedCount", { count: ids.length }), async () => {
            const groups = new Map();
            for (const entry of result.moved) { if (!groups.has(entry.from)) groups.set(entry.from, []); groups.get(entry.from).push(entry.id); }
            for (const [parent, list] of groups) await moveTo(list, parent);
        });
    } catch (error) {
        if (isOfflineError(error)) return offlineQueue({ type: "move", ids, parentId, label: items[0]?.name });
        if (leaving && items.length) addItems(items);
        errorToast("errMove", error, () => move(ids, parentId));
    }
}
export async function copy(ids, parentId) {
    try {
        const { items } = await post("/items/copy", { ids, parentId, grants: state.guest ? undefined : await Encryption.destinationGrants(ids, parentId) });
        if (parentId === state.folder?.id) addItems(items);
        pushUndo(t("copiedCount", { count: ids.length }), () => post("/items/trash", { ids: items.map(item => item.id) }));
    } catch (error) { errorToast("errCopy", error, () => copy(ids, parentId)); }
}
export async function duplicate(item) {
    try {
        const parent = item.parentId && await get(`/items/${item.parentId}`).then(data => data.item).catch(() => null);
        const target = parent && ["owner", "editor"].includes(parent.role) ? parent.id : state.rootId;
        const { item: copyItem } = await post(`/items/${item.id}/duplicate`, { grants: state.guest ? undefined : await Encryption.destinationGrants([item.id], target) });
        if (copyItem.parentId === state.folder?.id) addItems([copyItem]);
        pushUndo(t("copyCreated", { name: copyItem.name }), () => post("/items/trash", { ids: [copyItem.id] }));
    } catch (error) { errorToast("errCopy", error, () => duplicate(item)); }
}
async function moveTo(ids, parentId) {
    return post("/items/move", { ids, parentId, grants: state.guest ? undefined : await Encryption.destinationGrants(ids, parentId) });
}
export async function addShortcut(item) {
    const parentId = await pickFolder({ title: t("addShortcutTo"), confirm: t("addShortcut") });
    if (!parentId) return;
    try { await post("/shortcuts", { targetId: item.id, parentId }); toast(t("shortcutAdded"), "success"); }
    catch (error) { errorToast("errShortcut", error); }
}
export async function moveDialog(items) {
    const parentId = await pickFolder({ title: items.length > 1 ? t("moveCount", { count: items.length }) : t("moveNamed", { name: items[0].name }), confirm: t("moveHere"), exclude: items.map(item => item.id) });
    if (parentId) await move(items.map(item => item.id), parentId);
}
export async function copyDialog(items) {
    const parentId = await pickFolder({ title: t("copyTo"), confirm: t("copyHere") });
    if (parentId) await copy(items.map(item => item.id), parentId);
}
// Folder picker: browse My Drive, shared folders, and computers.
export function pickFolder({ title, confirm, exclude = [] }) {
    return new Promise(resolve => {
        let done = false, folderId = state.rootId, crumbs = [];
        const finish = value => { if (!done) { done = true; resolve(value); } };
        const list = el("ul", { class: "drive-picker-list", role: "listbox", "aria-label": t("folders") });
        const path = el("nav", { class: "drive-breadcrumbs drive-picker-path", "aria-label": t("breadcrumbs") });
        const confirmButton = button(confirm, () => { finish(folderId); d.close(); }, { primary: true });
        const load = async id => {
            folderId = id;
            list.replaceChildren(el("li", {}, el("span", { class: "mu-skeleton drive-skeleton-text" })));
            try {
                const [{ item, breadcrumbs }, children] = await Promise.all([get(`/items/${id}`), get(`/items/${id}/children?sort=name&limit=200`)]);
                crumbs = [...breadcrumbs, { id: item.id, name: item.space === "root" ? t("myDrive") : item.name }];
                path.replaceChildren(el("ol", {}, crumbs.map((crumb, index) => el("li", {}, index < crumbs.length - 1 ? el("button", { type: "button", class: "drive-crumb", text: crumb.space === "root" ? t("myDrive") : crumb.name, onclick: () => load(crumb.id) }) : el("span", { class: "drive-crumb is-current", text: crumb.name }), index < crumbs.length - 1 ? icon("chevron_right") : null))));
                const folders = children.items.filter(child => child.kind === "folder" && !exclude.includes(child.id));
                list.replaceChildren(...(folders.length ? folders.map(folder => el("li", {}, el("button", { type: "button", class: "drive-picker-item", role: "option", onclick: () => load(folder.id) }, icon("folder", true), el("span", { text: folder.name }), icon("chevron_right")))) : [el("li", { class: "mu-muted drive-picker-empty", text: t("noSubfolders") })]));
                confirmButton.disabled = exclude.includes(id) || !["owner", "editor"].includes(children.role);
            } catch (error) { errorToast("errLoad", error, () => load(id)); }
        };
        const places = el("div", { class: "drive-picker-places" },
            button(t("myDrive"), () => load(state.rootId), { iconName: "home_storage" }),
            !state.guest ? button(t("sharedWithMe"), async () => {
                try {
                    const { items } = await get("/shared-with-me?limit=200");
                    path.replaceChildren(el("span", { class: "drive-crumb is-current", text: t("sharedWithMe") }));
                    confirmButton.disabled = true;
                    list.replaceChildren(...items.filter(item => item.kind === "folder").map(folder => el("li", {}, el("button", { type: "button", class: "drive-picker-item", role: "option", onclick: () => load(folder.id) }, icon("folder_shared", true), el("span", { text: folder.name }), icon("chevron_right")))));
                } catch (error) { errorToast("errLoad", error); }
            }, { iconName: "folder_shared" }) : null);
        const d = dialog({
            title, iconName: "drive_file_move", size: "mu-dialog-lg", onClose: () => finish(null),
            content: [places, path, list],
            actions: [button(t("newFolder"), async () => {
                const name = await promptDialog({ title: t("newFolder"), label: t("folderName"), value: t("untitledFolder"), confirm: t("create"), iconName: "create_new_folder" });
                if (!name) return;
                try { const { item } = await post("/folders", { parentId: folderId, name }); await load(item.id); } catch (error) { errorToast("errCreateFolder", error); }
            }, { iconName: "create_new_folder" }), button(t("cancel"), () => d.close()), confirmButton],
        });
        void load(state.folder && state.folder.kind === "folder" ? state.folder.id : state.rootId);
    });
}

/* ---------------------------------------------------------------- Trash */
export async function trash(items) {
    if (state.prefs?.general.confirmTrash && !(await confirmDialog({ title: t("moveToTrash"), message: t("trashConfirm", { count: items.length }), confirm: t("moveToTrash"), danger: true }))) return;
    const ids = items.map(item => item.id);
    removeItems(ids);
    try {
        await post("/items/trash", { ids });
        pushUndo(items.length === 1 ? t("movedToTrashNamed", { name: items[0].name }) : t("movedToTrash", { count: items.length }), () => post("/items/restore", { ids }));
    } catch (error) {
        if (isOfflineError(error)) return offlineQueue({ type: "trash", ids, label: items[0]?.name });
        addItems(items);
        errorToast("errTrash", error, () => trash(items));
    }
}
export async function restore(items) {
    const ids = items.map(item => item.id);
    removeItems(ids);
    try {
        await post("/items/restore", { ids });
        toast(t("restoredCount", { count: ids.length }), "success", { actions: items.length === 1 ? [{ label: t("showFileLocation"), onClick: () => { location.hash = `#/file/${ids[0]}`; } }] : [] });
    } catch (error) { addItems(items); errorToast("errRestore", error, () => restore(items)); }
}
export async function deleteForever(items) {
    if (window.MunetiosOrgPolicies?.blocked("drive", "permanentDelete")) return;
    if (!(await confirmDialog({ title: t("deleteForever"), message: t("deleteForeverConfirm", { count: items.length }), confirm: t("deleteForever"), danger: true }))) return;
    const ids = items.map(item => item.id);
    removeItems(ids);
    try {
        const result = await post("/items/delete", { ids });
        emit("usageChanged", result.usage);
        toast(t("deletedForever", { size: formatBytes(result.bytes) }), "success");
    } catch (error) { addItems(items); errorToast("errDelete", error, () => deleteForever(items)); }
}
export async function emptyTrash() {
    if (window.MunetiosOrgPolicies?.blocked("drive", "permanentDelete")) return;
    if (!(await confirmDialog({ title: t("emptyTrash"), message: t("emptyTrashConfirm"), confirm: t("emptyTrash"), danger: true }))) return;
    try {
        const result = await post("/trash/empty", {});
        emit("usageChanged", result.usage);
        toast(t("trashEmptied", { size: formatBytes(result.bytes) }), "success");
        reload();
    } catch (error) { errorToast("errDelete", error, () => emptyTrash()); }
}

/* ---------------------------------------------------------------- clipboard */
export function clipboard(mode, items) {
    if (!items.length) return;
    state.clipboard = { mode, ids: items.map(item => item.id) };
    announce(mode === "cut" ? t("cutCount", { count: items.length }) : t("copiedToClipboard", { count: items.length }));
    toast(mode === "cut" ? t("cutCount", { count: items.length }) : t("copiedToClipboard", { count: items.length }), "info");
    emit("clipboardChanged");
}
export async function paste(parentId = currentFolderId()) {
    const clip = state.clipboard;
    if (!clip?.ids.length) { toast(t("clipboardEmpty"), "info"); return; }
    if (clip.mode === "cut") { state.clipboard = null; await move(clip.ids, parentId); reload(); }
    else await copy(clip.ids, parentId);
}

/* ---------------------------------------------------------------- Locked files */
export function unlockVault() {
    return new Promise(async resolve => {
        let exists = false;
        try { exists = await Vault.hasVault(); } catch (error) { errorToast("errLoad", error); resolve(false); return; }
        const pass = el("input", { class: "mu-input", type: "password", autocomplete: exists ? "current-password" : "new-password", "aria-label": t("vaultPassphrase") });
        const confirmInput = el("input", { class: "mu-input", type: "password", autocomplete: "new-password", "aria-label": t("confirmPassphrase") });
        let done = false;
        const finish = value => { if (!done) { done = true; resolve(value); } };
        const submit = async () => {
            try {
                if (exists) await Vault.unlock(pass.value);
                else {
                    if (pass.value.length < 8) { toast(t("errPassphraseShort"), "error"); return; }
                    if (pass.value !== confirmInput.value) { toast(t("errPassphraseMatch"), "error"); return; }
                    await Vault.create(pass.value);
                }
                finish(true);
                d.close();
                toast(t("vaultUnlocked"), "success");
            } catch (error) { toast(error.message === "wrongPassphrase" ? t("errWrongPassphrase") : t("errVault"), "error"); }
        };
        pass.addEventListener("keydown", event => { if (event.key === "Enter") void submit(); });
        confirmInput.addEventListener("keydown", event => { if (event.key === "Enter") void submit(); });
        const d = dialog({
            title: exists ? t("unlockLockedFiles") : t("setUpLockedFiles"), iconName: "lock", size: "mu-dialog-md", onClose: () => finish(false),
            content: [
                el("p", { class: "drive-dialog-text", text: exists ? t("unlockBody") : t("setUpBody") }),
                el("label", { class: "mu-field" }, el("span", { class: "mu-field-label", text: t("vaultPassphrase") }), pass),
                exists ? null : el("label", { class: "mu-field" }, el("span", { class: "mu-field-label", text: t("confirmPassphrase") }), confirmInput),
                exists ? null : el("p", { class: "mu-alert is-warning drive-dialog-text" }, icon("warning"), t("passphraseWarning")),
            ],
            actions: [button(t("cancel"), () => d.close()), button(exists ? t("unlock") : t("createVault"), submit, { primary: true })],
        });
        setTimeout(() => pass.focus(), 60);
    });
}

/* ---------------------------------------------------------------- information */
export function info(item, tab = "details") { Details.openFor(item, tab); }
export async function copyItemLink(item) {
    if (await copyText(appLink(item.kind === "shortcut" ? { kind: item.target?.kind, id: item.targetId } : item))) toast(t("linkCopied"), "success");
}
export async function emailLink(item) {
    const body = `${item.name}\n${appLink(item)}`;
    window.open(`/mail/#compose&subject=${encodeURIComponent(item.name)}&body=${encodeURIComponent(body)}`, "_blank", "noopener");
}
export async function toggleOffline(item) {
    if (Offline.isOffline(item.id)) { await Offline.removeOffline(item.id); toast(t("offlineRemoved", { name: item.name }), "success"); }
    else await Offline.makeAvailable(item);
    patchItems([{ id: item.id }]);
}

/* ---------------------------------------------------------------- context menus */
export function contextMenu({ anchor = null, point = null, items = [], background = false }) {
    if (background || !items.length) return backgroundMenu(anchor, point);
    const trashView = state.route.name === "trash";
    const single = items.length === 1 ? items[0] : null;
    const all = fn => items.every(fn);
    if (trashView) {
        return menu(anchor, [
            { icon: "restore_from_trash", label: t("restore"), action: () => restore(items) },
            { org: "drive.permanentDelete", icon: "delete_forever", label: t("deleteForever"), danger: true, action: () => deleteForever(items) },
            single ? "sep" : null,
            single ? { icon: "info", label: t("fileInformation"), action: () => info(single) } : null,
        ], { point, label: t("actions") });
    }
    const canEdit = all(item => item.role === "owner" || item.role === "editor" || item.ownedByMe || state.folder?.role === "owner" || state.folder?.role === "editor");
    const target = single?.kind === "shortcut" ? single.target : single;
    const isFile = target?.kind === "file";
    const folders = items.filter(item => item.kind === "folder");
    const apps = single ? appsFor(target ? { ...target, id: single.kind === "shortcut" ? single.targetId : single.id, locked: single.locked } : null) : [];
    const resolved = single?.kind === "shortcut" ? { ...single.target, id: single.targetId } : single;
    menu(anchor, [
        single ? { icon: single.kind === "folder" ? "folder_open" : "open_in_new", label: t("open"), shortcut: "Enter", action: () => open(single) } : null,
        single && isFile ? { icon: "apps", label: t("openWith"), children: [
            { icon: "visibility", label: t("preview"), action: () => Preview.open(resolved) },
            ...apps.map(app => ({ icon: app.icon, label: app.name, action: () => { recordView(resolved); window.open(app.url, "_blank", "noopener"); } })),
            "sep", { org: "drive.downloads", icon: "download", label: t("downloadToDevice"), action: () => download([single]) },
        ] } : null,
        single && isFile ? { icon: "visibility", label: t("preview"), shortcut: t("keySpace"), action: () => Preview.open(resolved) } : null,
        single && isFile && Preview.canCopyText(resolved) ? { org: "drive.downloads", icon: "content_copy", label: t("copyAllText"), action: () => Preview.copyAllText(resolved) } : null,
        { org: "drive.downloads", icon: "download", label: items.length > 1 || folders.length ? t("downloadZip") : t("download"), action: () => download(items) },
        "sep",
        !state.guest && single && !single.locked ? { icon: "person_add", label: t("share"), action: () => openShare(single) } : null,
        !state.guest && single && !single.locked ? { icon: "manage_accounts", label: t("manageAccess"), action: () => openShare(single) } : null,
        !state.guest && single ? { icon: "link", label: t("copyLink"), action: () => copyItemLink(single) } : null,
        !state.guest && single && !single.locked && state.prefs?.apps.mail !== false ? { icon: "mail", label: t("emailLink"), action: () => emailLink(resolved) } : null,
        "sep",
        single && canEdit ? { icon: "drive_file_rename_outline", label: t("rename"), shortcut: "F2", action: () => rename(single) } : null,
        single?.kind === "file" ? { icon: "file_copy", label: t("makeCopy"), action: () => duplicate(single) } : null,
        canEdit ? { icon: "drive_file_move", label: t("move"), action: () => moveDialog(items) } : null,
        { icon: "folder_special", label: t("organize"), children: [
            canEdit ? { icon: "drive_file_move", label: t("moveTo"), action: () => moveDialog(items) } : null,
            { icon: "content_copy", label: t("copyTo"), action: () => copyDialog(items) },
            !state.guest && single && single.kind !== "shortcut" ? { icon: "add_to_drive", label: t("addShortcut"), action: () => addShortcut(single) } : null,
            { icon: all(item => item.starred) ? "star" : "star_outline", label: all(item => item.starred) ? t("removeFavorite") : t("addFavorite"), action: () => star(items) },
            folders.length === items.length && canEdit ? { icon: "palette", label: t("folderColor"), children: [
                ...FOLDER_COLORS.map(color => ({ swatch: color, label: t("color_" + color.slice(1)), checked: folders.every(folder => folder.color === color), action: () => setColor(folders, color) })),
                { icon: "format_color_reset", label: t("defaultColor"), action: () => setColor(folders, null) },
            ] } : null,
            single && canEdit ? { icon: "sell", label: t("descriptionAndTags"), action: () => info(single, "details") } : null,
            "sep",
            { icon: "content_cut", label: t("cut"), shortcut: "Ctrl+X", action: () => clipboard("cut", items) },
            { icon: "content_copy", label: t("copy"), shortcut: "Ctrl+C", action: () => clipboard("copy", items) },
        ].filter(Boolean) },
        "sep",
        single ? { icon: "info", label: single.kind === "folder" ? t("folderInformation") : t("fileInformation"), shortcut: "i", action: () => info(single) } : null,
        !state.guest && single?.kind === "file" ? { org: "drive.versionHistory", icon: "history", label: t("manageVersions"), action: () => info(single, "versions") } : null,
        !state.guest && single?.kind === "file" ? { icon: "forum", label: t("comments"), action: () => info(single, "comments") } : null,
        !state.guest && single?.kind === "file" && state.prefs?.offline.enabled !== false ? { icon: "offline_pin", label: t("availableOffline"), checked: Offline.isOffline(single.id), action: () => toggleOffline(single) } : null,
        "sep",
        canEdit ? { icon: "delete", label: t("moveToTrash"), danger: true, shortcut: "Del", action: () => trash(items) } : null,
    ], { point, label: t("actions") });
}
function backgroundMenu(anchor, point) {
    const canWrite = state.route.name === "myDrive" || (state.route.name === "folder" && ["owner", "editor"].includes(state.folder?.role));
    if (state.route.name === "trash") {
        return menu(anchor || document.body, [{ org: "drive.permanentDelete", icon: "delete_sweep", label: t("emptyTrash"), danger: true, action: emptyTrash }], { point, label: t("actions") });
    }
    menu(anchor || document.body, [
        canWrite ? { icon: "create_new_folder", label: t("newFolder"), action: () => newFolder() } : null,
        canWrite ? { org: "drive.uploads", icon: "upload_file", label: t("fileUpload"), action: () => uploadFiles() } : null,
        canWrite ? { org: "drive.uploads", icon: "folder_zip", label: t("uploadZip"), action: () => uploadZip() } : null,
        canWrite ? { org: "drive.uploads", icon: "drive_folder_upload", label: t("folderUpload"), action: () => uploadFiles({ folders: true }) } : null,
        canWrite && state.clipboard ? { icon: "content_paste", label: t("paste"), shortcut: "Ctrl+V", action: () => paste() } : null,
        canWrite ? "sep" : null,
        state.folder && state.route.name === "folder" ? { icon: "info", label: t("folderInformation"), action: () => info(state.folder) } : null,
        !state.guest && state.folder && state.route.name === "folder" && state.folder.role !== "viewer" ? { icon: "person_add", label: t("share"), action: () => openShare(state.folder) } : null,
        state.folder && state.route.name === "folder" ? { org: "drive.downloads", icon: "download", label: t("downloadZip"), action: () => download([state.folder]) } : null,
        { icon: "select_all", label: t("selectAll"), shortcut: "Ctrl+A", action: () => emit("selectAll") },
        { icon: "refresh", label: t("refresh"), action: () => reload() },
    ], { point, label: t("actions") });
}

/* ---------------------------------------------------------------- New menu */
export function newMenu(anchor) {
    const parentId = currentFolderId();
    anchor.setAttribute("aria-expanded", "true");
    const node = menu(anchor, [
        { icon: "create_new_folder", label: t("newFolder"), shortcut: "Shift+F", action: () => newFolder(parentId) },
        "sep",
        { org: "drive.uploads", icon: "upload_file", label: t("fileUpload"), shortcut: "Shift+U", action: () => uploadFiles({ parentId }) },
        { org: "drive.uploads", icon: "folder_zip", label: t("takeout"), action: () => importFiles("takeout") },
        { org: "drive.uploads", icon: "folder_zip", label: t("uploadZip"), action: () => uploadZip(parentId) },
        { org: "drive.uploads", icon: "drive_folder_upload", label: t("folderUpload"), action: () => uploadFiles({ folders: true, parentId }) },
        "sep",
        state.prefs?.apps.omniwrite !== false ? { icon: "edit_document", label: t("newDocument"), action: () => newDocument("document", parentId) } : null,
        state.prefs?.apps.sheets !== false ? { icon: "table_chart", label: t("newSpreadsheet"), action: () => newDocument("spreadsheet", parentId) } : null,
        state.prefs?.apps.omniwrite !== false ? { icon: "design_services", label: t("newDesign"), action: () => newDocument("design", parentId) } : null,
        state.prefs?.apps.supanotes !== false ? { icon: "sticky_note_2", label: t("newNote"), action: newNote } : null,
        "sep",
        { icon: "more_horiz", label: t("moreOptions"), children: [
            !state.guest ? { org: "drive.uploads", icon: "lock", label: t("uploadLocked"), action: async () => { if (!Vault.unlocked()) await unlockVault(); if (Vault.unlocked()) await uploadFiles({ locked: true, parentId }); } } : null,
            state.prefs?.apps.photos !== false ? { org: "drive.uploads", icon: "photo_library", label: t("importFromPhotos"), action: () => importFiles("photos", parentId) } : null,
            state.prefs?.apps.omniwrite !== false || state.prefs?.apps.sheets !== false ? { org: "drive.uploads", icon: "docs", label: t("importFromOmniWrite"), action: () => importFiles("omniwrite", parentId) } : null,
            !state.guest ? { org: "drive.computerBackups", icon: "computer", label: t("backUpComputer"), action: () => { location.hash = "#/computers"; } } : null,
            !state.guest ? { icon: "add_to_drive", label: t("newShortcutHelp"), action: () => toast(t("shortcutHelp"), "info", { duration: 6000 }) } : null,
        ].filter(Boolean) },
    ], { label: t("new") });
    const observer = new MutationObserver(() => { if (!node.isConnected) { anchor.setAttribute("aria-expanded", "false"); observer.disconnect(); } });
    observer.observe(document.body, { childList: true });
}

/* ---------------------------------------------------------------- views route actions to here */
export function handleAction(name, items) {
    const map = { download, share: list => openShare(list[0]), move: moveDialog, star, trash, restore, deleteForever };
    return map[name]?.(items);
}
export { selected };
