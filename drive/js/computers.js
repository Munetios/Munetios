// Computers: back up folders from this computer. In browsers with the File System Access API, Drive remembers
// the chosen folder on this device and "Back up now" uploads new and changed files (by size and modified time),
// keeping the folder structure. Other browsers can upload a folder into the computer's backup instead.
import { state } from "./state.js";
import { get, post, patch, del } from "./api.js";
import { t, formatRelative } from "./i18n.js";
import { el, icon, button, emptyState, errorToast, toast, promptDialog, confirmDialog, menu } from "./ui.js";
import * as Uploads from "./uploads.js";

const supported = "showDirectoryPicker" in window;
const HANDLES = "munetios-drive-handles";

function handleStore(mode, work) {
    return new Promise((resolve, reject) => {
        const request = indexedDB.open(HANDLES, 1);
        request.onupgradeneeded = () => request.result.createObjectStore("handles");
        request.onsuccess = () => {
            const transaction = request.result.transaction("handles", mode);
            const result = work(transaction.objectStore("handles"));
            transaction.oncomplete = () => resolve(result?.result);
            transaction.onerror = () => reject(transaction.error);
        };
        request.onerror = () => reject(request.error);
    });
}
const handleKey = deviceId => `${state.account.id}:${deviceId}`;

export async function show() {
    const view = document.getElementById("driveView");
    view.replaceChildren(el("div", { class: "drive-computers mu-scroll" }, el("h1", { class: "mu-h-title", id: "viewHeading", tabindex: "-1", text: t("computers") }), el("span", { class: "mu-skeleton drive-skeleton-block" })));
    let computers = [];
    try { computers = (await get("/computers")).computers; }
    catch (error) { errorToast("errLoad", error, show); return; }
    const list = el("div", { class: "drive-computer-list" });
    for (const computer of computers) {
        let handle = null;
        try { handle = await handleStore("readonly", store => store.get(handleKey(computer.id))); } catch { /* none */ }
        list.append(el("article", { class: "mu-card drive-computer" },
            el("span", { class: "mu-icon-circle" }, icon("computer")),
            el("div", { class: "drive-computer-info" },
                el("a", { class: "drive-computer-name", href: `#/folder/${computer.rootId}`, text: computer.name }),
                el("span", { class: "mu-muted", text: computer.lastSyncAt ? t("lastBackup", { date: formatRelative(computer.lastSyncAt) }) : t("neverBackedUp") }),
                handle ? el("span", { class: "mu-muted", text: t("backupFolder", { name: handle.name }) }) : null),
            el("div", { class: "drive-computer-actions" },
                handle ? button(t("backUpNow"), () => backup(computer, handle), { primary: true, iconName: "backup" }) : null,
                button(supported ? (handle ? t("changeFolder") : t("chooseFolder")) : t("folderUpload"), () => supported ? choose(computer) : uploadInto(computer), { iconName: "folder_open", "data-org-policy": "drive.computerBackups" }),
                el("button", { type: "button", class: "mu-icon-btn", "aria-label": t("moreActionsFor", { name: computer.name }), onclick: event => menu(event.currentTarget, [
                    { icon: "drive_file_rename_outline", label: t("rename"), action: () => renameComputer(computer) },
                    { icon: "folder_open", label: t("openBackup"), action: () => { location.hash = `#/folder/${computer.rootId}`; } },
                    "sep",
                    { icon: "delete_forever", label: t("removeComputer"), danger: true, action: () => removeComputer(computer) },
                ]) }, icon("more_vert")))));
    }
    view.firstChild.replaceChildren(
        el("h1", { class: "mu-h-title", id: "viewHeading", tabindex: "-1", text: t("computers") }),
        el("p", { class: "mu-muted drive-dialog-text", text: supported ? t("computersIntro") : t("computersIntroFallback") }),
        computers.length ? list : emptyState("computer", t("noComputers"), t("noComputersDetail")),
        button(t("addThisComputer"), addComputer, { primary: true, iconName: "add", "data-org-policy": "drive.computerBackups" }));
}
async function addComputer() {
    const guess = /Windows/i.test(navigator.userAgent) ? "Windows PC" : /Mac/i.test(navigator.userAgent) ? "Mac" : /Linux/i.test(navigator.userAgent) ? "Linux PC" : /Android|iPhone|iPad/i.test(navigator.userAgent) ? t("thisDevice") : t("thisComputer");
    const name = await promptDialog({ title: t("addThisComputer"), label: t("computerName"), value: guess, confirm: t("add"), iconName: "computer" });
    if (!name) return;
    try { const { computer } = await post("/computers", { name }); if (supported) await choose(computer); else await show(); }
    catch (error) { errorToast("errCreateFolder", error, addComputer); }
}
async function renameComputer(computer) {
    const name = await promptDialog({ title: t("rename"), label: t("computerName"), value: computer.name, iconName: "computer" });
    if (!name) return;
    try { await patch(`/computers/${computer.id}`, { name }); show(); } catch (error) { errorToast("errRename", error); }
}
async function removeComputer(computer) {
    if (!(await confirmDialog({ title: t("removeComputer"), message: t("removeComputerBody", { name: computer.name }), confirm: t("remove"), danger: true }))) return;
    try {
        await del(`/computers/${computer.id}`);
        await handleStore("readwrite", store => store.delete(handleKey(computer.id))).catch(() => {});
        toast(t("computerRemoved"), "success");
        show();
    } catch (error) { errorToast("errDelete", error); }
}
async function choose(computer) {
    try {
        const handle = await window.showDirectoryPicker({ mode: "read", id: "munetios-drive-backup" });
        await handleStore("readwrite", store => store.put(handle, handleKey(computer.id)));
        await backup(computer, handle);
    } catch (error) { if (error?.name !== "AbortError") errorToast("errBackup", error); }
    finally { if (state.route.name === "computers") void show(); }
}
async function uploadInto(computer) {
    const { pickFiles } = await import("./ui.js");
    const files = await pickFiles({ directory: true });
    if (!files.length) return;
    await Uploads.upload(Uploads.entriesFromPicker(files, true), { parentId: computer.rootId });
    await patch(`/computers/${computer.id}`, { synced: true }).catch(() => {});
}
// Compares the local folder with the backup and uploads what's new or changed.
async function backup(computer, handle) {
    if ((await handle.queryPermission?.({ mode: "read" })) !== "granted" && (await handle.requestPermission?.({ mode: "read" })) !== "granted") { toast(t("errFolderPermission"), "error"); return; }
    toast(t("checkingFolder", { name: handle.name }), "info");
    const local = [];
    const walk = async (dir, path) => {
        for await (const entry of dir.values()) {
            if (entry.kind === "file") local.push({ handle: entry, path });
            else if (entry.kind === "directory") await walk(entry, path ? `${path}/${entry.name}` : entry.name);
        }
    };
    try { await walk(handle, handle.name); } catch (error) { errorToast("errBackup", error); return; }
    // Existing backup: path -> { size, modified }.
    const remote = new Map();
    const index = async (folderId, path) => {
        let cursor = null;
        do {
            const page = await get(`/items/${folderId}/children?limit=200${cursor ? `&cursor=${cursor}` : ""}`);
            for (const child of page.items) {
                const childPath = path ? `${path}/${child.name}` : child.name;
                if (child.kind === "folder") await index(child.id, childPath);
                else if (child.kind === "file") remote.set(childPath, child);
            }
            cursor = page.cursor;
        } while (cursor);
    };
    try { await index(computer.rootId, ""); } catch (error) { errorToast("errBackup", error); return; }
    const changed = [], versions = [];
    for (const entry of local) {
        const file = await entry.handle.getFile();
        const existing = remote.get(`${entry.path}/${file.name}`);
        if (!existing) changed.push({ file, path: entry.path });
        else if (existing.size !== file.size || (existing.sourceModified && existing.sourceModified !== file.lastModified)) versions.push({ file, item: existing });
    }
    if (!changed.length && !versions.length) { toast(t("backupUpToDate"), "success"); await patch(`/computers/${computer.id}`, { synced: true }).catch(() => {}); return; }
    if (changed.length) await Uploads.upload(changed, { parentId: computer.rootId });
    for (const { file, item } of versions) await Uploads.upload([{ file, path: "" }], { parentId: item.parentId, itemId: item.id });
    await patch(`/computers/${computer.id}`, { synced: true }).catch(() => {});
    toast(t("backupStarted", { count: changed.length + versions.length }), "success");
}
