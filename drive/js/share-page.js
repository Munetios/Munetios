// Public link page (/drive/s/<token>): view a shared file or browse a shared folder without an account.
// The server checks the token, password, expiry, and download setting on every request.
import { t, setLanguage, formatBytes, formatRelative } from "./i18n.js";
import { el, icon, button, emptyState, errorToast, toast, downloadUrl, announce } from "./ui.js";
import * as Preview from "./preview.js";

const Types = window.MunetiosDriveTypes;
const token = location.pathname.split("/").filter(Boolean).pop();
const API = `/api/drive/v1/public/${encodeURIComponent(token)}`;
const view = document.getElementById("driveView");
let link = null, folderRequest = 0;

setLanguage("system");
document.title = "Munetios Drive";

async function api(path = "", init = {}) {
    const response = await fetch(API + path, { credentials: "same-origin", ...init });
    const data = (response.headers.get("content-type") || "").includes("json") ? await response.json().catch(() => ({})) : {};
    if (!response.ok) throw Object.assign(new Error(data.error || "unavailable"), { code: data.error || "unavailable", status: response.status });
    return data;
}
const contentUrl = (id, download = false) => `${API}/items/${id}/content${download ? "?download=1" : ""}`;
const asItem = entry => ({ ...entry, publicUrl: contentUrl(entry.id), publicToken: token, canDownload: link?.allowDownload, kind: entry.kind, locked: false });

async function start() {
    view.replaceChildren(el("span", { class: "mu-skeleton drive-skeleton-block" }));
    let data;
    try { data = await api(); }
    catch (error) {
        if (error.code === "passwordRequired") return askPassword();
        if (error.code === "linkExpired") return view.replaceChildren(emptyState("timer_off", t("linkExpiredTitle"), t("linkExpiredDetail")));
        if (error.status === 429) return view.replaceChildren(emptyState("hourglass", t("errRateLimited"), null, button(t("tryAgain"), start, { primary: true })));
        return view.replaceChildren(emptyState("link_off", t("linkUnavailableTitle"), t("linkUnavailableDetail")));
    }
    link = data.link;
    document.title = `${data.item.name} - Munetios Drive`;
    Preview.setHandlers({ download: link.allowDownload ? item => downloadUrl(contentUrl(item.id, true)) : null });
    const actions = document.getElementById("publicActions");
    actions.replaceChildren(el("span", { class: "mu-muted drive-public-owner", text: data.owner?.name ? t("sharedBy", { name: data.owner.name }) : t("sharedFile") }),
        el("a", { class: "mu-btn", href: "/drive/" }, icon("cloud"), t("openMunetiosDrive")));
    if (data.item.kind === "folder") return openFolder(null);
    showFile(data.item);
}
function showFile(item) {
    view.replaceChildren(el("div", { class: "drive-public-file" },
        el("span", { class: "mu-icon-circle drive-public-icon" }, icon(Types.iconOf(item.name, item.category))),
        el("h1", { class: "mu-h-title", id: "viewHeading", text: item.name }),
        el("p", { class: "mu-muted", text: `${formatBytes(item.size)} · ${formatRelative(item.modifiedAt)}` }),
        el("div", { class: "drive-button-row" },
            button(t("preview"), () => Preview.open(asItem(item), [asItem(item)]), { primary: true, iconName: "visibility" }),
            link.allowDownload ? button(t("download"), () => downloadUrl(contentUrl(item.id, true)), { iconName: "download" }) : el("span", { class: "mu-muted", text: t("downloadsOff") })),
        el("p", { class: "mu-muted drive-dialog-text" }, icon("shield"), t("publicLinkNote"))));
    void Preview.open(asItem(item), [asItem(item)]);
}
async function openFolder(folderId, cursor = null, previous = []) {
    const request = ++folderRequest;
    let data;
    try { data = await api(`/children?${new URLSearchParams({ ...(folderId ? { folder: folderId } : {}), ...(cursor ? { cursor } : {}), sort: "name", limit: "200" })}`); }
    catch (error) { if (request === folderRequest) errorToast("errLoad", error, () => openFolder(folderId, cursor, previous)); return; }
    if (request !== folderRequest) return;
    const items = data.items;
    const crumbs = el("nav", { class: "drive-breadcrumbs", "aria-label": t("breadcrumbs") }, el("ol", {}, data.breadcrumbs.map((crumb, index) => el("li", {},
        index < data.breadcrumbs.length - 1 ? el("button", { type: "button", class: "drive-crumb", text: crumb.name, onclick: () => openFolder(index === 0 ? null : crumb.id) }) : el("h1", { class: "mu-h-title drive-crumb is-current", id: "viewHeading", text: crumb.name }),
        index < data.breadcrumbs.length - 1 ? icon("chevron_right") : null))));
    const openItem = item => (item.kind === "folder" ? openFolder(item.id) : Preview.open(asItem(item), items.filter(entry => entry.kind === "file").map(asItem)));
    const list = el("ul", { class: "drive-public-list", role: "list" }, items.map(item => el("li", { class: "drive-public-item" },
        el("button", { type: "button", class: "drive-row drive-public-row", onclick: () => openItem(item) },
            el("span", { class: "drive-row-name" }, el("span", { class: "drive-thumb", "data-category": item.kind === "folder" ? "folder" : item.category }, item.thumbnail ? el("img", { src: item.thumbnail, alt: "", loading: "lazy" }) : icon(item.kind === "folder" ? "folder" : Types.iconOf(item.name, item.category), item.kind === "folder")),
                el("span", { class: "drive-row-title", text: item.name })),
            el("span", { class: "drive-row-date mu-muted", text: formatRelative(item.modifiedAt) }),
            el("span", { class: "drive-row-size mu-muted", text: item.kind === "folder" ? "—" : formatBytes(item.size) })),
        item.kind === "file" && link.allowDownload ? el("button", { type: "button", class: "mu-icon-btn", "aria-label": t("downloadNamed", { name: item.name }), "data-tooltip": t("download"), onclick: () => downloadUrl(contentUrl(item.id, true)) }, icon("download")) : null)));
    view.replaceChildren(el("div", { class: "drive-toolbar" }, crumbs, link.allowDownload ? null : el("span", { class: "mu-muted", text: t("downloadsOff") })),
        items.length ? list : emptyState("folder_open", t("emptyFolder"), null),
        previous.length || data.cursor ? el("div", { class: "drive-quick" },
            previous.length ? button(t("previousPage"), () => openFolder(folderId, previous.at(-1), previous.slice(0, -1))) : null,
            data.cursor ? button(t("nextPage"), () => openFolder(folderId, data.cursor, [...previous, cursor])) : null) : null);
    view.scrollTop = 0;
    announce(data.folder.name);
}
function askPassword() {
    const input = el("input", { class: "mu-input", type: "password", autocomplete: "current-password", "aria-label": t("password") });
    const submit = async () => {
        try {
            await api("/unlock", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: input.value }) });
            start();
        } catch (error) {
            toast(error.code === "wrongPassword" ? t("errWrongPassword") : error.status === 429 ? t("errRateLimited") : t("errLoad"), "error");
            input.select();
        }
    };
    input.addEventListener("keydown", event => { if (event.key === "Enter") submit(); });
    view.replaceChildren(el("div", { class: "drive-public-file" },
        el("span", { class: "mu-icon-circle drive-public-icon" }, icon("lock")),
        el("h1", { class: "mu-h-title", id: "viewHeading", text: t("passwordProtectedTitle") }),
        el("p", { class: "mu-muted", text: t("passwordProtectedDetail") }),
        el("label", { class: "mu-field drive-public-password" }, el("span", { class: "mu-field-label", text: t("password") }), input),
        button(t("open"), submit, { primary: true, iconName: "lock_open" })));
    input.focus();
}
start();
