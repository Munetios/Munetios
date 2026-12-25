// Home: suggestions and recents built only from this account's real activity (opens, edits, uploads, shares).
import { state, emit, on, selectedItems } from "./state.js";
import { get } from "./api.js";
import { t, formatBytes, formatRelative, formatNumber } from "./i18n.js";
import { el, icon, button, iconButton, check, segmented, fileLayouts, fileMore, emptyState, errorToast } from "./ui.js";
import { itemIcon } from "./views.js";
import { savePreference } from "./customize.js";
import { mountThumbnail } from "./thumbnails.js";

let handlers = {};
export function setHandlers(next) { handlers = { ...handlers, ...next }; }

function tile(item, subtitle) {
    const selection = check(t("selectFile", { name: item.name }), state.selection.has(item.id), checked => {
        if (checked) state.selection.add(item.id); else state.selection.delete(item.id);
        syncSelection();
    }, { iconOnly: true });
    const thumbnail = el("span", { class: "drive-home-thumb", "data-category": item.kind === "folder" ? "folder" : item.category, style: item.color ? `--folder-color:${item.color}` : undefined },
        icon(itemIcon(item), item.kind === "folder"));
    mountThumbnail(thumbnail, item, state.view === "grid");
    const node = el("div", { class: "drive-home-tile mu-tile", dataset: { homeId: item.id } },
        thumbnail,
        el("div", { class: "drive-home-file" },
            el("button", { type: "button", class: "drive-home-open", onclick: () => handlers.open?.(item) },
                el("span", { class: "drive-home-name", text: item.name }),
                el("span", { class: "mu-muted drive-home-sub", text: subtitle })),
            fileMore(item, event => handlers.contextMenu?.({ anchor: event.currentTarget, items: [item] }))),
        selection);
    node.addEventListener("click", event => {
        if (!event.target.closest("button, .mu-check")) handlers.open?.(item);
    });
    node.addEventListener("contextmenu", event => { event.preventDefault(); handlers.contextMenu?.({ point: { x: event.clientX, y: event.clientY }, items: [item] }); });
    return node;
}

function syncSelection() {
    const home = document.querySelector(".drive-home");
    if (!home) return;
    const items = selectedItems();
    for (const tile of home.querySelectorAll("[data-home-id]")) {
        const selected = state.selection.has(tile.dataset.homeId);
        tile.classList.toggle("is-selected", selected);
        tile.querySelector("input").checked = selected;
    }
    const bar = home.querySelector(".drive-home-selection");
    if (!bar) return;
    bar.hidden = !items.length;
    bar.querySelector(".mu-action-bar-count").textContent = t("selectedCount", { count: items.length });
    emit("selectionChanged", items);
}
on("homeSelectionChanged", syncSelection);
function section(title, iconName, items, subtitle, empty) {
    if (!items.length && !empty) return null;
    return el("section", { class: "drive-home-section", "aria-label": title },
        el("h2", { class: "mu-h-section drive-home-heading" }, icon(iconName), title),
        items.length ? el("div", { class: "drive-home-row" }, items.map(item => tile(item, subtitle(item)))) : el("p", { class: "mu-muted", text: empty }));
}

export async function show() {
    const view = document.getElementById("driveView");
    const name = state.account?.name || "";
    const home = el("div", { class: "drive-home mu-scroll", dataset: { layout: state.view } },
        el("h1", { class: "mu-h-display drive-home-title", id: "viewHeading", tabindex: "-1", text: name ? t("welcomeName", { name }) : t("welcome") }),
        el("div", { class: "drive-home-skeleton" }, Array.from({ length: 6 }, () => el("span", { class: "mu-skeleton drive-skeleton-tile" }))));
    let renderFiles, stopUploads, stopRefresh;
    const unsub = on("homeItemsChanged", () => { if (home.isConnected) renderFiles?.(); });
    const stop = on("routeChanged", () => { unsub(); stopUploads?.(); stopRefresh?.(); stop(); });
    view.replaceChildren(home);
    let data;
    try { data = await get("/home"); }
    catch (error) {
        home.querySelector(".drive-home-skeleton")?.replaceWith(emptyState("cloud_off", t("errLoad"), null, button(t("tryAgain"), () => emit("refresh"), { primary: true })));
        errorToast("errLoad", error, () => emit("refresh"));
        return;
    }
    if (!home.isConnected || state.route.name !== "home") return;
    state.usage = data.usage;
    emit("usageChanged", data.usage);
    const usage = data.usage;
    const percent = usage.quota ? Math.min(100, (usage.used / usage.quota) * 100) : 0;
    const quick = el("section", { class: "drive-home-section", "aria-label": t("quickActions") },
        el("h2", { class: "mu-h-section drive-home-heading" }, icon("bolt"), t("quickActions")),
        el("div", { class: "drive-quick" },
            button(t("newFolder"), () => handlers.newFolder?.(), { iconName: "create_new_folder" }),
            button(t("fileUpload"), () => handlers.upload?.(), { iconName: "upload_file", "data-org-policy": "drive.uploads" }),
            button(t("takeout"), () => handlers.importFiles?.("takeout"), { iconName: "folder_zip", "data-org-policy": "drive.uploads" }),
            button(t("uploadZip"), () => handlers.uploadZip?.(), { iconName: "folder_zip", "data-org-policy": "drive.uploads" }),
            button(t("folderUpload"), () => handlers.uploadFolder?.(), { iconName: "drive_folder_upload", "data-org-policy": "drive.uploads" }),
            state.prefs?.apps.omniwrite !== false ? button(t("newDocument"), () => handlers.newDocument?.("document"), { iconName: "edit_document" }) : null,
            state.prefs?.apps.sheets !== false ? button(t("newSpreadsheet"), () => handlers.newDocument?.("spreadsheet"), { iconName: "table_chart" }) : null,
            state.prefs?.apps.omniwrite !== false ? button(t("newDesign"), () => handlers.newDocument?.("design"), { iconName: "design_services" }) : null,
            state.prefs?.apps.supanotes !== false ? button(t("newNote"), () => handlers.newNote?.(), { iconName: "sticky_note_2" }) : null,
            state.prefs?.apps.photos !== false ? button(t("importFromPhotos"), () => handlers.importFiles?.("photos"), { iconName: "photo_library" }) : null,
            state.prefs?.apps.omniwrite !== false || state.prefs?.apps.sheets !== false ? button(t("importFromOmniWrite"), () => handlers.importFiles?.("omniwrite"), { iconName: "docs" }) : null));
    const storage = el("section", { class: "drive-home-section drive-home-storage mu-card", "aria-label": t("storage") },
        el("div", { class: "drive-home-storage-head" }, el("h2", { class: "mu-h-section drive-home-heading" }, icon("cloud"), t("storage")), el("a", { class: "mu-btn", href: "#/storage" }, t("manageStorage"))),
        el("div", { class: "mu-meter drive-meter", role: "meter", "aria-valuemin": "0", "aria-valuemax": "100", "aria-valuenow": String(Math.round(percent)), "aria-label": t("storageUsed") }, el("span", { style: `width:${percent}%` })),
        el("p", { class: "mu-muted", text: t("usedOf", { used: formatBytes(usage.used), total: formatBytes(usage.quota), percent: formatNumber(percent, { maximumFractionDigits: 1 }) }) }));
    const files = el("div", { class: "drive-home-files" });
    const controls = el("div", { class: "drive-home-controls" },
        el("div", { class: "mu-action-bar drive-home-selection", role: "group", "aria-label": t("selectionActions"), hidden: true },
            iconButton("close", t("clearSelection"), () => { state.selection.clear(); syncSelection(); }),
            el("span", { class: "mu-action-bar-count", "aria-live": "polite" }),
            iconButton("more_vert", t("moreActions"), event => handlers.contextMenu?.({ anchor: event.currentTarget, items: selectedItems() }), { "aria-haspopup": "menu" })),
        segmented(t("layout"), fileLayouts(), state.view === "grid" ? "grid" : "list", value => {
            home.dataset.layout = state.view = value;
            renderFiles?.();
            savePreference("layout.defaultView", value);
        }));
    const sections = items => [
        section(t("continueWorking"), "play_circle", items.continueWorking, item => t("openedOn", { date: formatRelative(item.viewedAt) })),
        section(t("suggestedFiles"), "auto_awesome", items.suggested, item => t("openedOn", { date: formatRelative(item.viewedAt) }), t("suggestionsEmpty")),
        section(t("suggestedFolders"), "folder_special", items.suggestedFolders, item => formatRelative(item.modifiedAt)),
        section(t("recentlyOpened"), "history", items.recentOpened, item => formatRelative(item.viewedAt)),
        section(t("recentlyModified"), "edit_calendar", items.recentModified, item => `${formatRelative(item.modifiedAt)} · ${item.modifiedBy?.name || ""}`.replace(/ · $/, "")),
        section(t("sharedFiles"), "folder_shared", items.shared, item => item.owner?.name || item.owner?.email || ""),
        section(t("uploadActivity"), "cloud_upload", items.uploads, item => `${formatBytes(item.size)} · ${formatRelative(item.viewedAt || item.modifiedAt)}`),
    ].filter(Boolean);
    const groups = ["continueWorking", "suggested", "suggestedFolders", "recentOpened", "recentModified", "shared", "uploads"];
    const setItems = () => {
        state.items = [...new Map(groups.flatMap(key => data[key]).map(item => [item.id, item])).values()];
    };
    setItems();
    let uploadsSinceRefresh = null, timer = 0, firstPending = 0;
    function recordUpload(item) {
        // Match the recent activity windows returned by /home.
        for (const key of ["recentModified", "uploads"]) {
            data[key] = [item, ...data[key].filter(entry => entry.id !== item.id)].slice(0, 12);
        }
    }
    stopRefresh = on("refreshHome", async () => {
        if (uploadsSinceRefresh) return;
        const uploads = new Map();
        uploadsSinceRefresh = uploads;
        try {
            const fresh = await get("/home", { retry: false });
            if (!home.isConnected) return;
            data = fresh;
            for (const item of uploads.values()) recordUpload(item);
            setItems();
            if (state.items.length) home.querySelector(".drive-home-intro")?.remove();
            renderFiles();
        } catch { /* Keep the current files if Drive is temporarily unavailable. */ }
        finally { uploadsSinceRefresh = null; }
    });
    renderFiles = () => {
        const current = new Map(state.items.map(item => [item.id, item]));
        const visible = Object.fromEntries(groups.map(key => [key, data[key].filter(item => current.has(item.id))
            .map(item => ({ ...current.get(item.id), viewedAt: item.viewedAt }))]));
        files.replaceChildren(...sections(visible));
        syncSelection();
    };
    stopUploads = on("uploaded", item => {
        if (!home.isConnected) return;
        if (uploadsSinceRefresh) {
            uploadsSinceRefresh.delete(item.id);
            uploadsSinceRefresh.set(item.id, item);
            if (uploadsSinceRefresh.size > 12) uploadsSinceRefresh.delete(uploadsSinceRefresh.keys().next().value);
        }
        recordUpload(item);
        // Paint a burst once, with periodic updates for long transfers.
        const now = performance.now();
        if (!timer) firstPending = now;
        clearTimeout(timer);
        timer = setTimeout(() => {
            timer = 0;
            if (!home.isConnected) return;
            setItems();
            home.querySelector(".drive-home-intro")?.remove();
            renderFiles();
        }, Math.min(180, Math.max(0, firstPending + 1500 - now)));
    });
    home.querySelector(".drive-home-skeleton").replaceWith(quick, controls, files, storage);
    renderFiles();
    if (!data.recentOpened.length && !data.recentModified.length && !data.shared.length) {
        view.querySelector(".drive-home").insertBefore(el("div", { class: "drive-home-intro" }, emptyState("waving_hand", t("homeEmptyTitle"), t("homeEmptyDetail"))), quick.nextSibling);
    }
}
