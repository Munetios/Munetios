// Munetios Drive app: account session (Munetios Accounts), routing, navigation, and wiring between modules.
import { state, on, emit, byId, selectedItems } from "./state.js";
import { get, post, query, ApiError } from "./api.js";
import { t, setLanguage, formatBytes, formatNumber, formatDate, translateDom } from "./i18n.js";
import { el, icon, iconButton, button, dialog, toast, errorToast, emptyState, alertBox, menu, avatar, announce, debounce } from "./ui.js";
import { loadPreferences, savePreference } from "./customize.js";
import * as Views from "./views.js";
import * as Actions from "./actions.js";
import * as Preview from "./preview.js";
import * as Details from "./details.js";
import * as Uploads from "./uploads.js";
import * as Offline from "./offline.js";
import * as Vault from "./vault.js";
import * as Search from "./search.js";
import * as Home from "./home.js";
import * as Storage from "./storage.js";
import * as Settings from "./settings.js";
import * as Computers from "./computers.js";
import * as Shortcuts from "./shortcuts.js";
import { GUEST_ID, isGuestId } from "./guest.js";

const Account = window.MunetiosAccount;
if ("BroadcastChannel" in window) {
    const updates = new BroadcastChannel("munetios-drive-versions");
    updates.addEventListener("message", async ({ data: id }) => {
        const accountId = Account?.state.account?.id;
        if (!accountId || state.guest || typeof id !== "string" || !/^[A-Za-z0-9_-]{22}$/.test(id)) return;
        try {
            const { item } = await get(`/items/${id}`, { retry: false });
            if (Account.state.account?.id !== accountId || Account.state.revocation) return;
            Preview.refreshVersion(item);
            emit("uploaded", item);
        } catch { /* This account may not have access to the changed file. */ }
    });
}
const NAV = {
    home: ["home", "#/home"], myDrive: ["home_storage", "#/drive"], computers: ["computer", "#/computers"], sharedWithMe: ["folder_shared", "#/shared-with-me"],
    sharedByMe: ["share", "#/shared-by-me"], recent: ["schedule", "#/recent"], favorites: ["star", "#/favorites"], locked: ["lock", "#/locked"],
    offline: ["offline_pin", "#/offline"], trash: ["delete", "#/trash"], storage: ["cloud", "#/storage"],
};
const CLOUD_ROUTES = new Set(["computers", "sharedWithMe", "sharedByMe", "locked", "offline"]);
let unavailable = null;
let booted = false, initialized = false, bootedAccount = null, bootGeneration = 0, notificationsTimer = null, lastUnread = 0;

/* ---------------------------------------------------------------- boot */
setLanguage("system");
translateDom(document);

async function boot() {
    const account = Account?.state.account;
    const accountId = account?.id || GUEST_ID;
    if (bootedAccount === accountId) return;
    bootedAccount = accountId;
    const generation = ++bootGeneration;
    booted = false;
    resetState();
    state.guest = !account;
    clearInterval(notificationsTimer);
    if (account) await Offline.start(account.id);
    if (generation !== bootGeneration) return;
    unavailable = null;
    if (!initialized) {
        // Wire up the interface now, so every button works while Drive loads (or if it can't).
        // Saved preferences from the last visit keep the appearance steady until Drive answers.
        const saved = account ? await Offline.readList("bootstrap").catch(() => null) : null;
        if (generation !== bootGeneration) return;
        if (!state.prefs) loadPreferences(saved?.items?.preferences?.data ?? null);
        init();
        initialized = true;
        renderNav();
        renderGuest();
    }
    let data;
    // Two tries, so a failure shows the Drive-unavailable screen (with every button working) within seconds.
    try { data = await get("/bootstrap", { attempts: 2 }); }
    catch (error) {
        if (generation !== bootGeneration) return;
        if (state.guest || error.code === "signedOut") { startUnavailable(error); return; }
        const cached = await Offline.readList("bootstrap");
        if (!cached) { startUnavailable(error); return; }
        data = cached.items;
        toast(t("showingOfflineData"), "warning");
    }
    if (generation !== bootGeneration || Account?.state.account?.id !== account?.id) return;
    state.boot = data;
    state.account = data.account;
    state.rootId = data.rootId;
    state.usage = data.usage;
    loadPreferences(data.preferences.data);
    state.view = state.prefs.layout.defaultView;
    state.sort = state.prefs.general.sort;
    state.sortDir = state.prefs.general.sortDir;
    if (account) void Offline.cacheList("bootstrap", data);
    if (!initialized) { init(); initialized = true; }
    booted = true;
    renderNav();
    renderStorageMini();
    renderGuest();
    const takeout = new URLSearchParams(location.search).get("import") === "takeout";
    if (takeout) history.replaceState(null, "", location.pathname + location.hash);
    route();
    if (takeout) void Actions.importFiles("takeout");
    if (!account) return;
    void Offline.flush();
    void Offline.refreshOffline();
    void Uploads.offerResume(data.uploads);
    updateBadge(data.unreadNotifications);
    clearInterval(notificationsTimer);
    notificationsTimer = setInterval(pollNotifications, 60_000);
}
function resetState() {
    Preview.close();
    Views.closeAllMenus();
    if (state.detailsOpen) Details.toggle(false);
    document.getElementById("detailsPane").replaceChildren();
    document.getElementById("driveView").replaceChildren();
    emit("routeChanged", null);
    state.account = null;
    state.boot = null;
    state.items = []; state.selection.clear(); state.folder = null; state.clipboard = null; state.vaultKey = null;
    Vault.lock();
}
// Drive couldn't load, and there's no saved copy. The interface still works: New, Settings, Customize, Help,
// Notifications, and the navigation all open, and anything that needs Drive says why it can't instead of doing nothing.
function startUnavailable(error) {
    unavailable = error;
    if (!state.prefs) loadPreferences(null);
    if (!initialized) { init(); initialized = true; }
    renderNav();
    renderStorageMini();
    renderGuest();
    routeBeforeBoot();
}
// Before Drive has loaded (or when it can't): Settings opens, and other pages show loading or the error.
function routeBeforeBoot() {
    const next = parseHash();
    Preview.close();
    toggleSidebar(false);
    state.route = next;
    highlightNav();
    document.body.dataset.route = next.name || "home";
    if (next.name === "settings") {
        document.title = `${t("settings")} - Munetios Drive`;
        Promise.resolve().then(() => Settings.show(next.id || "general")).catch(() => showFatal(unavailable));
        return;
    }
    document.title = "Munetios Drive";
    if (unavailable) showFatal(unavailable);
    else document.getElementById("driveView").replaceChildren(el("div", { class: "drive-loading", role: "status", "aria-busy": "true" }, el("span", { class: "mu-visually-hidden", text: t("loading") }), el("span", { class: "mu-skeleton drive-skeleton-block" })));
}
function showFatal(error) {
    document.getElementById("driveView").replaceChildren(emptyState("cloud_off", t("errLoad"),
        state.guest ? t("errOfflineUnavailable") : error.code === "unavailable" ? t("driveUnavailable") : null,
        button(t("tryAgain"), () => { booted = false; bootedAccount = null; boot(); }, { primary: true })));
}
function renderGuest() {
    const banner = document.getElementById("driveGuest");
    banner.hidden = !state.guest;
    document.getElementById("notificationsButton").hidden = state.guest;
    banner.replaceChildren(state.guest ? el("span", { class: "mu-muted", text: t("guestLocal") }) : null,
        state.guest ? el("a", { class: "mu-btn", href: "/signin?continue=" + encodeURIComponent("/drive/") }, t("signIn")) : null);
}

// The Munetios account button handles sign-in, switching, and sign-out. Drive follows it.
Account?.on(async accountState => {
    if (!accountState.ready) return;
    const ids = [accountState.account?.id, ...(accountState.accounts || []).map(item => item.id)].filter(Boolean);
    if (!accountState.offline && !accountState.revocation) await Offline.forgetAccountsExcept(ids);
    await boot();
});
if (Account?.state.ready) void boot();

/* ---------------------------------------------------------------- one-time setup */
function init() {
    Search.init();
    Shortcuts.init();
    const handlers = {
        open: item => Actions.open(item), contextMenu: options => Actions.contextMenu(options),
        move: (ids, parentId) => Actions.move(ids, parentId), copy: (ids, parentId) => Actions.copy(ids, parentId),
        action: (name, items) => Actions.handleAction(name, items), isOffline: id => Offline.isOffline(id),
    };
    Views.setHandlers(handlers);
    Home.setHandlers({ ...handlers, newFolder: () => Actions.newFolder(), upload: () => Actions.uploadFiles(), uploadZip: () => Actions.uploadZip(), uploadFolder: () => Actions.uploadFiles({ folders: true }), newDocument: type => Actions.newDocument(type), newNote: () => Actions.newNote(), importFiles: source => Actions.importFiles(source) });
    Storage.setHandlers(handlers);
    Search.setHandlers({ ...handlers, pickFolder: () => Actions.pickFolder({ title: t("chooseFolder"), confirm: t("select") }) });
    Settings.setHandlers({ unlockVault: () => Actions.unlockVault() });
    Details.setHandlers({ share: item => import("./share.js").then(module => module.openShare(item)), uploadVersion: (item, file) => Actions.uploadVersion(item, file), menu: (anchor, items) => menu(anchor, items), downloadVersion: Actions.downloadVersion });
    Preview.setHandlers({
        share: item => import("./share.js").then(module => module.openShare(item)), download: item => Actions.download([item]), details: item => Details.openFor(item),
        viewed: item => Actions.recordView(item), unlockVault: () => Actions.unlockVault(), openWith: item => Actions.appsFor(item).length > 0, openWithMenu: (anchor, item) => Actions.openWithMenu(anchor, item),
    });
    Shortcuts.setActions({
        selectAll: () => Views.selectAll(), copy: items => Actions.clipboard("copy", items), cut: items => Actions.clipboard("cut", items), paste: () => Actions.paste(),
        trash: items => items.length && (state.route.name === "trash" ? Actions.deleteForever(items) : Actions.trash(items)),
        rename: items => items.length === 1 && Actions.rename(items[0]), search: () => Search.focus(),
        open: items => { const item = items[0] || byId(state.focusId); if (item) Actions.open(item); },
        preview: items => { const item = items[0] || byId(state.focusId); if (item && item.kind !== "folder") Preview.open(item); },
        undo: () => Actions.undoLast(), newFolder: () => Actions.newFolder(), upload: () => Actions.uploadFiles(),
        back: () => history.back(), forward: () => history.forward(), details: () => Details.toggle(), star: items => items.length && Actions.star(items), help: () => Shortcuts.showHelp(),
    });
    on("selectAll", () => Views.selectAll());
    on("refresh", () => { if (["folder", "myDrive", "recent", "favorites", "sharedWithMe", "sharedByMe", "trash", "locked", "search"].includes(state.route.name)) Views.reload(); else route(); });
    on("itemChanged", update => Views.patchItems([update]));
    on("thumbnail", update => Views.patchItems([update]));
    on("offlineChanged", () => Views.render(false));
    let storageFrame = 0;
    on("usageChanged", usage => {
        if (usage) state.usage = usage;
        if (!storageFrame) storageFrame = requestAnimationFrame(() => {
            storageFrame = 0;
            renderStorageMini();
        });
    });
    const incoming = new Map();
    let uploadFrame = 0;
    on("routeChanged", () => incoming.clear());
    on("uploaded", item => {
        if (!item.parentId || item.parentId !== state.folder?.id) return;
        incoming.set(item.id, item);
        if (!uploadFrame) uploadFrame = requestAnimationFrame(() => {
            uploadFrame = 0;
            if (!incoming.size) return;
            let redraw = !state.items.length;
            for (const existing of state.items) {
                const update = incoming.get(existing.id);
                if (update) {
                    redraw = true;
                    Object.assign(existing, update);
                    incoming.delete(existing.id);
                }
            }
            for (const entry of incoming.values()) if (entry.parentId === state.folder?.id) state.items.push(entry);
            incoming.clear();
            Views.render(redraw, !redraw);
        });
    });
    on("pendingChanged", count => { document.getElementById("connectionStatus").dataset.pending = count ? String(count) : ""; });
    on("rerenderSettings", () => route());
    on("vaultChanged", () => { if (state.route.name === "locked") route(); });
    on("prefsChanged", path => { if (path === "*" || path?.startsWith("layout.nav") || path?.startsWith("language.") || path === "layout.showStorageMeter") { renderNav(); renderStorageMini(); renderGuest(); } });

    document.getElementById("newButton").addEventListener("click", event => Actions.newMenu(event.currentTarget));
    document.getElementById("navToggle").addEventListener("click", toggleSidebar);
    document.getElementById("driveScrim").addEventListener("click", () => toggleSidebar(false));
    document.addEventListener("keydown", event => {
        if (event.key === "Escape" && document.body.classList.contains("sidebar-open")) { toggleSidebar(false); document.getElementById("navToggle").focus(); }
    });
    document.getElementById("settingsButton").addEventListener("click", () => { location.hash = "#/settings/general"; });
    document.getElementById("customizeButton").addEventListener("click", () => Settings.openStudio());
    document.getElementById("helpButton").addEventListener("click", () => Shortcuts.showHelp());
    document.getElementById("notificationsButton").addEventListener("click", event => openNotifications(event.currentTarget));
    document.getElementById("appLauncherButton").addEventListener("click", openLauncher);
    window.addEventListener("hashchange", route);
    const refreshAfterReturning = debounce(() => {
        if (document.visibilityState !== "visible" || state.guest || !navigator.onLine) return;
        if (state.route.name === "home") emit("refreshHome");
        else if (state.route.name === "myDrive" || state.route.name === "folder") Views.reload();
    }, 150);
    window.addEventListener("focus", refreshAfterReturning);
    document.addEventListener("visibilitychange", refreshAfterReturning);
    window.addEventListener("online", () => setOnline(true));
    window.addEventListener("offline", () => setOnline(false));
    setOnline(navigator.onLine);
    setupDropUploads();
    document.getElementById("drivePane").addEventListener("contextmenu", event => {
        if (event.target.closest(".drive-scroller, input, textarea, a, button, .drive-home-tile, .drive-settings, .drive-storage")) return;
        event.preventDefault();
        Actions.contextMenu({ point: { x: event.clientX, y: event.clientY }, background: true });
    });
    if ("serviceWorker" in navigator) navigator.serviceWorker.register("/drive/sw.js", { scope: "/drive/" }).catch(() => {});
    window.addEventListener("beforeunload", event => { if (Uploads.activeCount()) { event.preventDefault(); event.returnValue = ""; } });
    matchMedia("(max-width: 900px)").addEventListener("change", () => toggleSidebar(false));
}
function setOnline(online) {
    state.offline = !online;
    document.getElementById("connectionStatus").hidden = online;
    document.body.classList.toggle("is-offline", !online);
    if (online && booted && !state.guest) void Offline.flush();
}

/* ---------------------------------------------------------------- navigation */
function renderNav() {
    const nav = document.getElementById("driveNav");
    const order = state.prefs.layout.navOrder, hidden = new Set(state.prefs.layout.navHidden);
    const list = el("ul", { class: "drive-nav-list" });
    for (const key of order) {
        if (hidden.has(key) || !NAV[key] || state.guest && CLOUD_ROUTES.has(key)) continue;
        const [iconName, href] = NAV[key];
        const link = el("a", { class: "mu-nav-item drive-nav-item", href, dataset: { nav: key, dropTarget: key === "myDrive" ? state.rootId : "" } }, icon(iconName), el("span", { text: t("nav_" + key) }));
        if (key === "trash") {
            link.addEventListener("dragover", event => { if (event.dataTransfer.types.includes("application/x-munetios-drive")) { event.preventDefault(); link.classList.add("is-drop-target"); } });
            link.addEventListener("dragleave", () => link.classList.remove("is-drop-target"));
            link.addEventListener("drop", event => {
                event.preventDefault(); link.classList.remove("is-drop-target");
                try { const ids = JSON.parse(event.dataTransfer.getData("application/x-munetios-drive")); Actions.trash(ids.map(byId).filter(Boolean)); } catch { /* ignored */ }
            });
        }
        list.append(el("li", {}, link));
    }
    list.append(el("li", { class: "drive-nav-sep", role: "separator" }), el("li", {}, el("a", { class: "mu-nav-item drive-nav-item", href: "#/settings/general", dataset: { nav: "settings" } }, icon("settings"), el("span", { text: t("settings") }))));
    nav.replaceChildren(list);
    highlightNav();
}
function highlightNav() {
    const name = state.route.name === "folder" ? state.route.section || "myDrive" : state.route.name;
    document.querySelectorAll(".drive-nav-item").forEach(link => {
        const on = link.dataset.nav === name || (name === "myDrive" && link.dataset.nav === "myDrive");
        link.classList.toggle("is-active", on);
        if (on) link.setAttribute("aria-current", "page"); else link.removeAttribute("aria-current");
    });
}
function renderStorageMini() {
    const node = document.getElementById("storageMini");
    if (!state.usage || state.prefs?.layout.showStorageMeter === false) { node.replaceChildren(); return; }
    const { used, quota } = state.usage;
    const percent = quota ? Math.min(100, (used / quota) * 100) : 0;
    const meter = node.querySelector(".drive-meter");
    if (meter && meter.getAttribute("aria-label") === t("storageUsed")) {
        meter.setAttribute("aria-valuenow", String(Math.round(percent)));
        meter.classList.toggle("is-danger", percent > 90);
        meter.classList.toggle("is-warning", percent > 75 && percent <= 90);
        meter.firstElementChild.style.width = percent + "%";
        node.querySelector(".drive-storage-text").textContent = t("usedOfShort", { used: formatBytes(used), total: formatBytes(quota) });
        return;
    }
    node.replaceChildren(el("a", { class: "drive-storage-link", href: "#/storage" },
        el("span", { class: "drive-storage-label" }, icon("cloud"), t("storage")),
        el("span", { class: "mu-meter drive-meter" + (percent > 90 ? " is-danger" : percent > 75 ? " is-warning" : ""), role: "meter", "aria-valuemin": "0", "aria-valuemax": "100", "aria-valuenow": String(Math.round(percent)), "aria-label": t("storageUsed") }, el("span", { style: `width:${percent}%` })),
        el("span", { class: "mu-muted drive-storage-text", text: t("usedOfShort", { used: formatBytes(used), total: formatBytes(quota) }) })));
}
function toggleSidebar(force) {
    const narrow = matchMedia("(max-width: 900px)").matches;
    if (narrow) {
        const open = typeof force === "boolean" ? force : !document.body.classList.contains("sidebar-open");
        document.body.classList.toggle("sidebar-open", open);
        document.getElementById("driveScrim").hidden = !open;
        document.getElementById("navToggle").setAttribute("aria-expanded", String(open));
        if (open) document.querySelector(".drive-nav-item")?.focus();
    } else if (typeof force !== "boolean") savePreference("layout.sidebarCollapsed", !state.prefs.layout.sidebarCollapsed);
}

/* ---------------------------------------------------------------- routing */
function parseHash() {
    const hash = location.hash.replace(/^#\/?/, "");
    const [path, search = ""] = hash.split("?");
    const parts = path.split("/").filter(Boolean);
    const params = Object.fromEntries(new URLSearchParams(search));
    const names = { "": null, home: "home", drive: "myDrive", folder: "folder", file: "file", computers: "computers", "shared-with-me": "sharedWithMe", "shared-by-me": "sharedByMe", recent: "recent", favorites: "favorites", locked: "locked", offline: "offline", trash: "trash", storage: "storage", settings: "settings", search: "search" };
    return { name: names[parts[0] || ""] ?? null, id: parts[1] || null, params };
}
async function route() {
    if (!booted) { if (initialized) routeBeforeBoot(); return; }
    let next = parseHash();
    const wrongWorkspace = ["file", "folder"].includes(next.name) && isGuestId(next.id) !== state.guest;
    if (wrongWorkspace || state.guest && CLOUD_ROUTES.has(next.name)) {
        history.replaceState(null, "", "#/drive");
        next = parseHash();
    }
    if (!next.name) {
        const start = { home: "#/home", myDrive: "#/drive", recent: "#/recent", favorites: "#/favorites" }[state.prefs.general.startPage] || "#/home";
        history.replaceState(null, "", start);
        next = parseHash();
    }
    Preview.close();
    toggleSidebar(false);
    state.route = next;
    emit("routeChanged", next);
    state.selection.clear();
    state.items = [];
    state.folder = null;
    highlightNav();
    document.body.dataset.route = next.name;
    const title = viewTitle(next);
    document.title = `${title} - Munetios Drive`;
    try {
        switch (next.name) {
            case "home": await Home.show(); break;
            case "myDrive": await openFolder(state.rootId); break;
            case "folder": await openFolder(next.id); break;
            case "file": await openFile(next.id); break;
            case "computers": await Computers.show(); break;
            case "storage": await Storage.show(); break;
            case "settings": await Settings.show(next.id || "general"); break;
            case "search": await Search.showResults(next.params.q || ""); break;
            case "offline": await showOffline(); break;
            case "locked": await showLocked(); break;
            default: await showSection(next.name);
        }
    } catch (error) { errorToast("errLoad", error, route); }
    document.getElementById("viewHeading")?.focus({ preventScroll: true });
    announce(title);
}
function viewTitle(r) { return r.name === "folder" ? t("folder") : r.name === "search" ? t("searchResults") : r.name === "settings" ? t("settings") : t("nav_" + r.name); }

const SECTION_LOADERS = {
    recent: { path: "/recent", icon: "schedule", empty: ["schedule", () => t("recentEmpty"), () => t("recentEmptyDetail")], mode: "recent", sortable: false },
    favorites: { path: "/starred", icon: "star", empty: ["star", () => t("favoritesEmpty"), () => t("favoritesEmptyDetail")] },
    sharedWithMe: { path: "/shared-with-me", icon: "folder_shared", empty: ["folder_shared", () => t("sharedWithMeEmpty"), () => t("sharedWithMeEmptyDetail")] },
    sharedByMe: { path: "/shared-by-me", icon: "share", empty: ["share", () => t("sharedByMeEmpty"), () => t("sharedByMeEmptyDetail")] },
    trash: { path: "/trash", icon: "delete", empty: ["delete", () => t("trashEmpty"), () => t("trashEmptyDetail")], mode: "trash" },
};
async function showSection(name) {
    const config = SECTION_LOADERS[name];
    if (!config) { location.hash = "#/home"; return; }
    const toolbar = name === "trash" ? button(t("emptyTrash"), () => Actions.emptyTrash(), { iconName: "delete_sweep", class: "mu-btn mu-btn-danger-outline", "data-org-policy": "drive.permanentDelete" }) : null;
    const banner = name === "trash" ? el("p", { class: "drive-banner mu-muted" }, icon("info"), t("trashRetention")) : null;
    await Views.showList({
        key: name, title: t("nav_" + name), icon: config.icon, mode: config.mode || "normal", sortable: config.sortable !== false, toolbar, banner,
        empty: [config.empty[0], config.empty[1](), config.empty[2]()],
        load: async (cursor, signal) => {
            if (!state.guest && !navigator.onLine) { const cached = await Offline.readList(name); return { items: cached?.items || [], cursor: null }; }
            const page = await get(config.path + query({ cursor, sort: config.sortable === false ? undefined : state.sort, dir: state.sortDir, limit: 100, foldersFirst: state.prefs.layout.foldersFirst ? undefined : "0" }), { signal });
            if (!state.guest && !cursor) void Offline.cacheList(name, page.items);
            return page;
        },
    });
}
async function openFolder(id) {
    let data;
    try { data = state.guest || navigator.onLine ? await get(`/items/${id}`) : null; }
    catch (error) {
        if (error.code === "notFound") { document.getElementById("driveView").replaceChildren(emptyState("folder_off", t("errNoPermission"), t("errNoPermissionDetail"), el("a", { class: "mu-btn mu-btn-primary", href: "#/drive" }, t("goToMyDrive")))); return; }
        if (!(error instanceof ApiError) || !["offline", "network"].includes(error.code)) throw error;
    }
    const cachedFolder = data ? null : await Offline.cachedItem(id);
    const folder = data?.item || cachedFolder || { id, name: t("folder"), kind: "folder", role: "viewer" };
    if (folder.kind !== "folder") { await openFile(id); return; }
    state.folder = folder;
    if (folder.space === "computer") state.route.section = "computers";
    else if (folder.space === "root" || (data?.breadcrumbs?.[0]?.space === "root")) state.route.section = "myDrive";
    else state.route.section = "sharedWithMe";
    highlightNav();
    const crumbs = (data?.breadcrumbs || []).map(crumb => ({ id: crumb.id, name: crumb.space === "root" ? t("myDrive") : crumb.name, href: crumb.space === "root" ? "#/drive" : `#/folder/${crumb.id}` }));
    crumbs.push({ id: folder.id, name: folder.space === "root" ? t("myDrive") : folder.name });
    if (folder.space !== "root" && !data?.breadcrumbs?.length && folder.space === "drive" && !folder.ownedByMe) crumbs.unshift({ id: null, name: t("sharedWithMe"), href: "#/shared-with-me" });
    if (folder.space === "computer") crumbs.unshift({ id: null, name: t("computers"), href: "#/computers" });
    document.title = `${crumbs[crumbs.length - 1].name} - Munetios Drive`;
    const canWrite = folder.role === "owner" || folder.role === "editor";
    await Views.showList({
        key: "folder:" + id, crumbs, folder, folderMenu: true,
        empty: ["folder_open", t("emptyFolder"), canWrite ? t("emptyFolderDetail") : null, canWrite ? button(t("fileUpload"), () => Actions.uploadFiles({ parentId: id }), { iconName: "upload_file", primary: true, "data-org-policy": "drive.uploads" }) : null],
        load: async (cursor, signal) => {
            if (!state.guest && !navigator.onLine) { const cached = await Offline.readList("folder:" + id); return { items: cached?.items || [], cursor: null }; }
            const page = await get(`/items/${id}/children` + query({ cursor, sort: state.sort, dir: state.sortDir, limit: 100, foldersFirst: state.prefs.layout.foldersFirst ? undefined : "0" }), { signal });
            if (!state.guest && !cursor) { void Offline.cacheList("folder:" + id, page.items); void Offline.cacheList("item:" + id, [folder]); }
            return page;
        },
    });
    if (state.prefs.layout.showDetails && !state.detailsOpen) Details.toggle(true);
}
async function openFile(id) {
    let item;
    try { item = (await get(`/items/${id}`)).item; }
    catch (error) {
        item = state.guest ? null : await Offline.cachedItem(id);
        if (!item) { document.getElementById("driveView").replaceChildren(emptyState("lock", t("errNoPermission"), t("errNoPermissionDetail"), el("a", { class: "mu-btn mu-btn-primary", href: "#/drive" }, t("goToMyDrive")))); return; }
    }
    if (item.kind === "folder") { history.replaceState(null, "", `#/folder/${id}`); return route(); }
    const parent = item.parentId;
    history.replaceState(null, "", parent ? `#/folder/${parent}` : "#/shared-with-me");
    state.route = parseHash();
    if (parent) { try { await openFolder(parent); } catch { await showSection("sharedWithMe"); } } else await showSection("sharedWithMe");
    state.selection.clear(); state.selection.add(item.id); Views.updateSelection();
    if (item.trashedAt) Details.openFor(item); else await Preview.open(item, [item]);
}
async function showOffline() {
    await Views.showList({
        key: "offline", title: t("nav_offline"), icon: "offline_pin", sortable: false,
        banner: el("p", { class: "drive-banner mu-muted" }, icon("info"), t("offlineIntro")),
        empty: ["offline_pin", t("offlineEmpty"), t("offlineEmptyDetail")],
        load: async () => ({ items: (await Offline.listOffline()).map(entry => entry.item).filter(Boolean), cursor: null }),
    });
}
async function showLocked() {
    const unlocked = Vault.unlocked();
    const banner = unlocked
        ? alertBox("success", "lock_open", t("vaultUnlockedTitle"), t("lockedIntro"), [button(t("uploadLocked"), () => Actions.uploadFiles({ locked: true, parentId: state.rootId }), { iconName: "upload", primary: true, "data-org-policy": "drive.uploads" }), button(t("lockNow"), () => { Vault.lock(); route(); }, { iconName: "lock" })])
        : alertBox("info", "lock", t("lockedFilesTitle"), t("lockedIntro"), [button(t("unlock"), async () => { await Actions.unlockVault(); route(); }, { iconName: "lock_open", primary: true })]);
    await Views.showList({
        key: "locked", title: t("nav_locked"), icon: "lock", banner,
        empty: ["lock", t("lockedEmpty"), t("lockedEmptyDetail")],
        load: async (cursor, signal) => get("/locked" + query({ cursor, sort: state.sort, dir: state.sortDir, limit: 100 }), { signal }),
    });
}

/* ---------------------------------------------------------------- uploads by drag and drop */
function setupDropUploads() {
    const hint = document.getElementById("dropHint");
    let depth = 0;
    const hasFiles = event => [...(event.dataTransfer?.types || [])].includes("Files");
    document.addEventListener("dragenter", event => { if (!hasFiles(event)) return; depth++; hint.hidden = false; });
    document.addEventListener("dragleave", event => { if (!hasFiles(event)) return; depth = Math.max(0, depth - 1); if (!depth) hint.hidden = true; });
    document.addEventListener("dragover", event => { if (hasFiles(event)) { event.preventDefault(); event.dataTransfer.dropEffect = "copy"; } });
    document.addEventListener("drop", async event => {
        if (!hasFiles(event)) return;
        event.preventDefault();
        depth = 0; hint.hidden = true;
        const folderTarget = event.target.closest?.("[data-drop-target]")?.dataset.dropTarget;
        const parentId = folderTarget || Actions.currentFolderId();
        const accountId = state.account?.id;
        const locked = state.route.name === "locked" && Vault.unlocked();
        const directories = [];
        try {
            const entries = await Uploads.entriesFromDrop(event.dataTransfer, directories);
            if (state.account?.id === accountId) await Actions.uploadSelection(entries, { parentId, locked, directories });
        } catch (error) { errorToast("errUpload", error); }
    });
}

/* ---------------------------------------------------------------- notifications */
function updateBadge(count) {
    const badge = document.getElementById("notificationBadge");
    badge.hidden = !count;
    badge.textContent = count > 99 ? "99+" : String(count || "");
    document.getElementById("notificationsButton").setAttribute("aria-label", count ? t("notificationsUnread", { count }) : t("notifications"));
}
async function pollNotifications() {
    if (document.visibilityState !== "visible" || !navigator.onLine) return;
    try {
        const { notifications } = await get("/notifications", { retry: false });
        const unread = notifications.filter(entry => !entry.read && wanted(entry));
        if (unread.length > lastUnread && state.prefs.notifications.desktop && "Notification" in window && Notification.permission === "granted") {
            const latest = unread[0];
            new Notification("Munetios Drive", { body: notificationText(latest), tag: latest.id });
        }
        lastUnread = unread.length;
        updateBadge(unread.length);
    } catch { /* tries again next minute */ }
}
const wanted = entry => (entry.kind === "shared" || entry.kind === "ownership") ? state.prefs.notifications.shares : state.prefs.notifications.comments;
const notificationText = entry => t("notify_" + entry.kind, { person: entry.actor?.name || entry.actor?.email || t("someone"), name: entry.item?.name || entry.detail?.name || "" });
async function openNotifications(anchor) {
    const d = dialog({ title: t("notifications"), iconName: "notifications", size: "mu-dialog-md", content: [el("span", { class: "mu-skeleton drive-skeleton-block" })] });
    try {
        const { notifications } = await get("/notifications");
        const list = notifications.filter(wanted);
        d.body.replaceChildren(list.length ? el("ul", { class: "mu-notifications drive-notifications" }, list.map(entry => el("li", { class: "mu-notification" + (entry.read ? "" : " is-unread") },
            avatar(entry.actor, 40),
            el("div", {}, el("span", { text: notificationText(entry) }), entry.detail?.message ? el("q", { class: "mu-muted drive-note-message", text: entry.detail.message }) : null, el("span", { class: "mu-notification-time mu-muted", text: formatDate(entry.createdAt, { withTime: true }) })),
            entry.item ? button(t("open"), () => { d.close(); location.hash = `#/${entry.item.kind === "folder" ? "folder" : "file"}/${entry.item.id}`; }) : null))) : emptyState("notifications_off", t("noNotifications"), null));
        if (notifications.some(entry => !entry.read)) { await post("/notifications/read", {}); updateBadge(0); lastUnread = 0; }
    } catch (error) { d.close(); errorToast("errLoad", error); }
    void anchor;
}

/* ---------------------------------------------------------------- Munetios app launcher (same as Mail) */
function openLauncher() {
    const launcher = document.getElementById("appLauncherButton");
    const content = navigator.onLine
        ? el("iframe", { class: "drive-app-launcher-frame", src: "https://www.munetios.com/apps/", title: t("appLauncher"), loading: "lazy", referrerpolicy: "no-referrer" })
        : el("p", { class: "mu-muted", text: t("appLauncherOffline") });
    dialog({ title: t("appLauncher"), iconName: "apps", className: "drive-app-launcher-dialog", content: [content], onClose: () => launcher.focus() });
}
void selectedItems; void formatNumber; void iconButton; void emit;
