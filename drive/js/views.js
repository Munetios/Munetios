// The file browser: virtualized grid, list, and compact views with selection, keyboard navigation,
// drag and drop between folders, breadcrumbs, sorting, and infinite loading.
import { state, emit, on, byId } from "./state.js";
import { t, formatBytes, formatRelative, formatDate, daysLeft } from "./i18n.js";
import { el, icon, iconButton, button, emptyState, onLongPress, closeAllMenus, menuOpen, segmented, menu, errorToast, announce, check, fileLayouts, fileMore } from "./ui.js";
import { savePreference } from "./customize.js";
import { mountThumbnail } from "./thumbnails.js";

const Types = window.MunetiosDriveTypes;
let config = null;          // the current list view
let scroller = null, spacer = null, layer = null, header = null, actionBar = null;
let geometry = { columns: 1, rowHeight: 64, count: 0 };
let loadingMore = false, requestId = 0, controller = null, resizeObserver = null;
let handlers = {};           // open, preview, contextMenu, move, copy, upload (set by app.js)

export function setHandlers(next) { handlers = { ...handlers, ...next }; }

export const itemIcon = item => item.locked ? "lock" : item.kind === "folder" ? (item.space === "computer" ? "computer" : item.shared ? "folder_shared" : "folder") : item.kind === "shortcut" ? (item.target ? Types.iconOf(item.target.name || item.name, item.target.category) : "shortcut") : Types.iconOf(item.name, item.category);
export const isFolderLike = item => item.kind === "folder" || (item.kind === "shortcut" && item.target?.kind === "folder");

/* ---------------------------------------------------------------- list view */
// config: { key, title, icon, crumbs, load(cursor, signal), empty: [icon, title, detail], mode, folder, toolbar, sortable, banner }
export async function showList(next) {
    config = { sortable: true, mode: "normal", ...next };
    state.items = [];
    state.cursor = null;
    state.selection.clear();
    state.anchor = null;
    state.focusId = null;
    controller?.abort();
    controller = new AbortController();
    const view = document.getElementById("driveView");
    view.replaceChildren(buildToolbar(), config.banner || null, buildScroller());
    renderSkeleton();
    await loadPage(true);
}

function buildToolbar() {
    const title = el("div", { class: "drive-view-title" });
    if (config.crumbs?.length) {
        const nav = el("nav", { class: "drive-breadcrumbs", "aria-label": t("breadcrumbs") });
        const list = el("ol");
        config.crumbs.forEach((crumb, index) => {
            const last = index === config.crumbs.length - 1;
            const node = last
                ? el("h1", { class: "mu-h-title drive-crumb is-current", "aria-current": "page", text: crumb.name, tabindex: "-1", id: "viewHeading" })
                : el("a", { class: "drive-crumb", href: crumb.href, text: crumb.name, dataset: { dropTarget: crumb.id || "" } });
            if (last && config.folderMenu) {
                node.classList.add("has-menu");
                node.setAttribute("role", "button");
                node.tabIndex = 0;
                node.append(icon("arrow_drop_down"));
                const open = () => handlers.contextMenu?.({ anchor: node, background: true });
                node.addEventListener("click", open);
                node.addEventListener("keydown", event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); open(); } });
            }
            list.append(el("li", {}, node, last ? null : icon("chevron_right")));
        });
        nav.append(list);
        title.append(nav);
    } else {
        title.append(el("span", { class: "mu-icon-circle drive-view-icon" }, icon(config.icon || "folder")), el("h1", { class: "mu-h-title", id: "viewHeading", tabindex: "-1", text: config.title }));
    }
    const viewSwitch = segmented(t("layout"), [
        ...fileLayouts(),
        { value: "compact", label: t("compactView"), icon: "view_headline", iconOnly: true },
    ], state.view, value => { state.view = value; savePreference("layout.defaultView", value); render(true); });
    const sortButton = config.sortable ? button(sortLabel(), event => openSortMenu(event.currentTarget), { iconName: state.sortDir === "asc" ? "arrow_upward" : "arrow_downward", class: "mu-btn drive-sort", "aria-haspopup": "menu" }) : null;
    const info = iconButton("info", t("details"), () => emit("toggleDetails"), { "aria-pressed": String(state.detailsOpen), class: "mu-icon-btn drive-info-toggle" });
    const heading = el("div", { class: "drive-heading-slot" }, title, buildActionBar());
    return el("div", { class: "drive-toolbar" }, heading, el("div", { class: "drive-toolbar-tools" }, config.toolbar || null, sortButton, viewSwitch, info));
}
const SORT_KEYS = { name: "sortName", size: "sortSize", created: "sortCreated", modified: "sortModified", owner: "sortOwner", type: "sortType" };
const sortLabel = () => t(SORT_KEYS[state.sort] || "sortName");
function openSortMenu(anchor) {
    menu(anchor, [
        ...Object.entries(SORT_KEYS).map(([value, key]) => ({ label: t(key), checked: state.sort === value, action: () => setSort(value, state.sortDir) })),
        "sep",
        { label: t("ascending"), icon: "arrow_upward", checked: state.sortDir === "asc", action: () => setSort(state.sort, "asc") },
        { label: t("descending"), icon: "arrow_downward", checked: state.sortDir === "desc", action: () => setSort(state.sort, "desc") },
    ], { label: t("sortBy") });
}
function setSort(sort, dir) {
    state.sort = sort; state.sortDir = dir;
    savePreference("general.sort", sort);
    savePreference("general.sortDir", dir);
    reload();
}

function buildActionBar() {
    actionBar = el("div", { class: "mu-action-bar drive-selection-bar", role: "toolbar", "aria-label": t("selectionActions"), hidden: true });
    return actionBar;
}
function renderActionBar() {
    if (!actionBar?.isConnected) return;
    const count = state.selection.size;
    actionBar.hidden = count === 0;
    if (!count) return;
    const items = [...state.selection].map(byId).filter(Boolean);
    const trash = config.mode === "trash";
    const tools = trash
        ? [iconButton("restore_from_trash", t("restore"), () => handlers.action?.("restore", items)), iconButton("delete_forever", t("deleteForever"), () => handlers.action?.("deleteForever", items), { "data-org-policy": "drive.permanentDelete" })]
        : [
            iconButton("download", t("download"), () => handlers.action?.("download", items), { "data-org-policy": "drive.downloads" }),
            !state.guest && items.length === 1 ? iconButton("person_add", t("share"), () => handlers.action?.("share", items)) : null,
            iconButton("drive_file_move", t("move"), () => handlers.action?.("move", items)),
            iconButton(items.every(item => item.starred) ? "star" : "star_outline", items.every(item => item.starred) ? t("removeFavorite") : t("addFavorite"), () => handlers.action?.("star", items)),
            iconButton("delete", t("moveToTrash"), () => handlers.action?.("trash", items)),
            iconButton("more_vert", t("moreActions"), event => handlers.contextMenu?.({ anchor: event.currentTarget, items })),
        ];
    actionBar.replaceChildren(
        iconButton("close", t("clearSelection"), () => { state.selection.clear(); updateSelection(); }),
        el("span", { class: "mu-action-bar-count", text: t("selectedCount", { count }) }),
        el("div", { class: "drive-selection-tools" }, tools));
}

function buildScroller() {
    scroller = el("div", { class: "drive-scroller mu-scroll", role: "region", "aria-labelledby": "viewHeading", tabindex: "0" });
    header = el("div", { class: "drive-list-header", role: "presentation" });
    spacer = el("div", { class: "drive-spacer" });
    layer = el("div", { class: "drive-layer", role: "list" });
    spacer.append(layer);
    scroller.append(header, spacer);
    const target = scroller;
    let scheduled = false;
    scroller.addEventListener("scroll", () => {
        if (scheduled) return;
        scheduled = true;
        requestAnimationFrame(() => {
            scheduled = false;
            if (target === scroller) render(false, true);
        });
    }, { passive: true });
    scroller.addEventListener("keydown", onKey);
    scroller.addEventListener("click", onClick);
    scroller.addEventListener("dblclick", onDoubleClick);
    scroller.addEventListener("contextmenu", onContextMenu);
    scroller.addEventListener("focus", () => { if (!state.focusId && state.items[0]) focusItem(state.items[0].id, false); });
    onLongPress(scroller, event => {
        if (event.target.closest("button, .mu-check")) return;
        const row = event.target.closest("[data-id]");
        if (row && !state.selection.has(row.dataset.id)) { state.selection.clear(); state.selection.add(row.dataset.id); updateSelection(); }
        handlers.contextMenu?.({ point: { x: event.clientX, y: event.clientY }, background: !row, items: row ? selected() : [] });
    });
    setupDrag();
    resizeObserver?.disconnect();
    resizeObserver = new ResizeObserver(() => render(true));
    resizeObserver.observe(scroller);
    return scroller;
}

function renderSkeleton() {
    layer.replaceChildren(...Array.from({ length: 8 }, () => el("div", { class: "drive-skeleton-row" }, el("span", { class: "mu-skeleton drive-skeleton-icon" }), el("span", { class: "mu-skeleton drive-skeleton-text" }))));
    layer.style.transform = "";
    spacer.style.height = "";
}

async function loadPage(first = false) {
    if (!config || (!first && (!state.cursor || loadingMore))) return;
    loadingMore = true;
    const id = ++requestId;
    try {
        const page = await config.load(first ? null : state.cursor, controller.signal);
        if (id !== requestId) return;
        // The first listing may have been read before an upload finished in this folder.
        if (first && config.folder && state.items.length) {
            const merged = new Map(page.items.map(item => [item.id, item]));
            for (const item of state.items) if (item.parentId === config.folder.id) merged.set(item.id, item);
            state.items = [...merged.values()];
        } else if (first) state.items = page.items;
        else {
            const known = new Set(state.items.map(item => item.id));
            state.items = state.items.concat(page.items.filter(item => !known.has(item.id)));
        }
        state.cursor = page.cursor || null;
        if (page.role && state.folder) state.folder.role = page.role;
        render(true);
        emit("itemsLoaded", state.items);
    } catch (error) {
        if (error.code === "aborted" || id !== requestId) return;
        if (first) layer.replaceChildren(emptyState("cloud_off", t("errLoad"), null, button(t("tryAgain"), () => reload(), { primary: true })));
        errorToast("errLoad", error, () => reload());
    } finally {
        if (id === requestId) loadingMore = false;
    }
}
export function reload() {
    if (state.route.name === "home") { emit("refresh"); return; }
    if (config) return showList(config);
}
export function currentConfig() { return config; }
on("routeChanged", () => {
    controller?.abort();
    requestId++;
    loadingMore = false;
    resizeObserver?.disconnect();
});

/* ---------------------------------------------------------------- rendering */
function measure() {
    const view = state.view;
    const spacious = document.body.dataset.density === "spacious";
    if (view === "grid") {
        const size = Number(getComputedStyle(document.documentElement).getPropertyValue("--drive-grid-size").replace("px", "")) || 230;
        const gap = 16;
        const columns = Math.max(1, Math.floor((spacer.clientWidth - 8 + gap) / (size + gap)));
        geometry = { columns, rowHeight: size * 0.82 + 74 + gap, count: state.items.length };
    } else {
        geometry = { columns: 1, rowHeight: view === "compact" ? (spacious ? 60 : 54) : (spacious ? 80 : 68), count: state.items.length };
    }
}

export function render(full = false, scrolling = false) {
    if (!config || !scroller?.isConnected) return;
    if (full) measure();
    document.body.dataset.view = state.view;
    scroller.dataset.view = state.view;
    header.hidden = state.view === "grid" || !state.items.length;
    if (full) renderHeader();
    if (!state.items.length) {
        if (!loadingMore || state.cursor === null) {
            const [iconName, title, detail, action] = config.empty || ["folder_open", t("emptyFolder"), null];
            layer.replaceChildren(emptyState(iconName, title, detail, action || null));
            spacer.style.height = "";
            layer.style.transform = "";
        }
        renderActionBar();
        return;
    }
    const rows = Math.ceil(state.items.length / geometry.columns);
    const headerHeight = header.offsetHeight;
    spacer.style.height = rows * geometry.rowHeight + "px";
    const top = Math.max(0, scroller.scrollTop - headerHeight);
    const first = Math.max(0, Math.floor(top / geometry.rowHeight) - 3);
    const last = Math.min(rows, Math.ceil((top + scroller.clientHeight) / geometry.rowHeight) + 3);
    const range = first + ":" + Math.min(state.items.length, last * geometry.columns);
    if (scrolling && layer.dataset.range === range) {
        if (!state.cursor && layer.dataset.total !== String(state.items.length)) {
            layer.dataset.total = String(state.items.length);
            for (const row of layer.children) row.setAttribute("aria-setsize", layer.dataset.total);
        }
        return;
    }
    layer.dataset.total = String(state.items.length);
    layer.dataset.range = range;
    const fragment = document.createDocumentFragment();
    layer.style.transform = `translateY(${first * geometry.rowHeight}px)`;
    layer.style.setProperty("--columns", geometry.columns);
    for (let row = first; row < last; row++) {
        for (let col = 0; col < geometry.columns; col++) {
            const index = row * geometry.columns + col;
            const item = state.items[index];
            if (!item) break;
            fragment.append(state.view === "grid" ? card(item, index) : listRow(item, index));
        }
    }
    layer.replaceChildren(fragment);
    if (state.cursor && last >= rows - 4) void loadPage(false);
    renderActionBar();
}

function renderHeader() {
    const column = (key, label, className) => {
        const active = state.sort === key;
        const b = el("button", { type: "button", class: "drive-col " + className + (active ? " is-sorted" : ""), "aria-label": t("sortByColumn", { column: label }) },
            el("span", { text: label }), active ? icon(state.sortDir === "asc" ? "arrow_upward" : "arrow_downward") : null);
        if (config.sortable) b.addEventListener("click", () => setSort(key, active && state.sortDir === "asc" ? "desc" : "asc"));
        else b.disabled = true;
        return b;
    };
    const trash = config.mode === "trash";
    header.replaceChildren(el("span", { class: "drive-col-check" }), column("name", t("name"), "drive-col-name"),
        column("owner", t("owner"), "drive-col-owner"), trash ? el("span", { class: "drive-col drive-col-date", text: t("deletesIn") }) : column("modified", t("modified"), "drive-col-date"),
        column("size", t("size"), "drive-col-size"), el("span", { class: "drive-col-more" }));
}

function thumb(item, large) {
    const holder = el("span", { class: "drive-thumb" + (item.kind === "folder" ? " is-folder" : "") + (item.locked ? " is-locked" : ""), "data-category": item.kind === "folder" ? "folder" : item.category, style: item.color ? `--folder-color:${item.color}` : undefined });
    holder.append(icon(itemIcon(item), item.kind === "folder"));
    if (large) mountThumbnail(holder, item);
    if (item.kind === "shortcut") holder.append(el("span", { class: "drive-thumb-badge", "aria-hidden": "true" }, icon("shortcut")));
    return holder;
}
function badges(item) {
    return el("span", { class: "drive-badges" },
        item.starred ? el("span", { class: "drive-badge-icon", "data-tooltip": t("favorite") }, icon("star", true)) : null,
        item.shared ? el("span", { class: "drive-badge-icon", "data-tooltip": t("shared") }, icon("group")) : null,
        item.locked ? el("span", { class: "drive-badge-icon is-locked", "data-tooltip": t("lockedE2ee") }, icon("lock")) : null,
        handlers.isOffline?.(item.id) ? el("span", { class: "drive-badge-icon is-offline", "data-tooltip": t("availableOffline") }, icon("offline_pin", true)) : null);
}
function common(node, item, index) {
    const selected = state.selection.has(item.id);
    node.setAttribute("role", "listitem");
    node.setAttribute("aria-posinset", String(index + 1));
    node.setAttribute("aria-setsize", String(state.cursor ? -1 : state.items.length));
    node.setAttribute("aria-label", accessibleName(item));
    node.dataset.id = item.id;
    node.tabIndex = state.focusId === item.id ? 0 : -1;
    node.classList.toggle("is-selected", selected);
    node.classList.toggle("is-cut", state.clipboard?.mode === "cut" && state.clipboard.ids.includes(item.id));
    if (config.mode !== "trash" && config.mode !== "public") node.draggable = true;
    if (isFolderLike(item)) node.dataset.dropTarget = item.kind === "folder" ? item.id : item.targetId;
    return node;
}
function accessibleName(item) {
    const parts = [item.name, item.kind === "folder" ? t("folder") : item.kind === "shortcut" ? t("shortcut") : t("category_" + item.category)];
    if (item.starred) parts.push(t("favorite"));
    if (item.shared) parts.push(t("shared"));
    if (item.locked) parts.push(t("lockedE2ee"));
    return parts.join(", ");
}
function checkBox(item) {
    const control = check(t("selectFile", { name: item.name }), state.selection.has(item.id), checked => {
        if (checked) state.selection.add(item.id); else state.selection.delete(item.id);
        state.anchor = item.id;
        state.focusId = item.id;
        updateSelection();
    }, { iconOnly: true });
    control.classList.add("drive-check");
    return control;
}
function card(item, index) {
    return common(el("div", { class: "drive-card" },
        el("div", { class: "drive-card-media" }, thumb(item, true), checkBox(item)),
        el("div", { class: "drive-card-body" },
            el("span", { class: "drive-card-icon" }, icon(itemIcon(item), item.kind === "folder")),
            el("span", { class: "drive-card-name", text: item.name }),
            fileMore(item, event => handlers.contextMenu?.({ anchor: event.currentTarget, items: [item] }))),
        el("div", { class: "drive-card-meta mu-muted" }, badges(item), el("span", { text: metaLine(item) }))), item, index);
}
function metaLine(item) {
    if (config.mode === "trash" && item.purgeAfter) return t("deletesInDays", { count: daysLeft(item.purgeAfter) });
    if (config.mode === "recent" && item.viewedAt) return t("openedOn", { date: formatRelative(item.viewedAt) });
    return item.kind === "folder" ? formatRelative(item.modifiedAt) : `${formatBytes(item.size)} · ${formatRelative(item.modifiedAt)}`;
}
function listRow(item, index) {
    const trash = config.mode === "trash";
    return common(el("div", { class: "drive-row" },
        checkBox(item),
        el("span", { class: "drive-row-name" }, thumb(item, false), el("span", { class: "drive-row-text" }, el("span", { class: "drive-row-title", text: item.name }), badges(item))),
        el("span", { class: "drive-row-owner mu-muted", text: item.ownedByMe ? t("me") : item.owner?.name || item.owner?.email || "" }),
        el("span", { class: "drive-row-date mu-muted", text: trash && item.purgeAfter ? t("deletesInDays", { count: daysLeft(item.purgeAfter) }) : config.mode === "recent" && item.viewedAt ? formatRelative(item.viewedAt) : formatRelative(item.modifiedAt), "data-tooltip": formatDate(item.modifiedAt, { withTime: true }) }),
        el("span", { class: "drive-row-size mu-muted", text: item.kind === "folder" ? "—" : formatBytes(item.size) }),
        fileMore(item, event => handlers.contextMenu?.({ anchor: event.currentTarget, items: [item] }))), item, index);
}

/* ---------------------------------------------------------------- selection */
export const selected = () => state.items.filter(item => state.selection.has(item.id));
function selectOnly(id) { if (!state.selection.has(id)) { state.selection.clear(); state.selection.add(id); state.anchor = id; updateSelection(); } }
export function updateSelection() {
    for (const node of layer?.querySelectorAll("[data-id]") || []) {
        const on = state.selection.has(node.dataset.id);
        node.classList.toggle("is-selected", on);
        const input = node.querySelector(".drive-check input");
        if (input) input.checked = on;
    }
    renderActionBar();
    emit("selectionChanged", selected());
}
export function selectAll() {
    for (const item of state.items) state.selection.add(item.id);
    if (state.route.name === "home") emit("homeSelectionChanged"); else updateSelection();
    announce(t("selectedCount", { count: state.selection.size }));
}
function selectRange(toId) {
    const ids = state.items.map(item => item.id);
    const from = ids.indexOf(state.anchor ?? toId), to = ids.indexOf(toId);
    if (from < 0 || to < 0) return;
    state.selection.clear();
    for (let i = Math.min(from, to); i <= Math.max(from, to); i++) state.selection.add(ids[i]);
}
function onClick(event) {
    if (event.target.closest("button, .mu-check")) return;
    const row = event.target.closest("[data-id]");
    if (!row) { if (!event.ctrlKey && !event.metaKey && !event.shiftKey) { state.selection.clear(); updateSelection(); } return; }
    const id = row.dataset.id;
    if (event.shiftKey) selectRange(id);
    else if (event.ctrlKey || event.metaKey) {
        if (state.selection.has(id)) state.selection.delete(id); else state.selection.add(id);
        state.anchor = id;
    } else {
        // Touch: a tap opens (unless items are already being selected).
        if (event.pointerType === "touch" || matchMedia("(hover: none)").matches) {
            if (state.selection.size) { if (state.selection.has(id)) state.selection.delete(id); else state.selection.add(id); updateSelection(); return; }
            handlers.open?.(byId(id));
            return;
        }
        state.selection.clear(); state.selection.add(id); state.anchor = id;
    }
    focusItem(id, false);
    updateSelection();
}
function onDoubleClick(event) {
    const row = event.target.closest("[data-id]");
    if (row && !event.target.closest("button, .mu-check")) handlers.open?.(byId(row.dataset.id));
}
function onContextMenu(event) {
    event.preventDefault();
    const row = event.target.closest("[data-id]");
    if (row) selectOnly(row.dataset.id);
    handlers.contextMenu?.({ point: { x: event.clientX, y: event.clientY }, background: !row, items: row ? selected() : [] });
}

export function focusItem(id, scroll = true) {
    state.focusId = id;
    const index = state.items.findIndex(item => item.id === id);
    if (index < 0) return;
    if (scroll) {
        const row = Math.floor(index / geometry.columns);
        const headerHeight = header.offsetHeight;
        const top = row * geometry.rowHeight + headerHeight;
        if (top < scroller.scrollTop + headerHeight) scroller.scrollTop = top - headerHeight;
        else if (top + geometry.rowHeight > scroller.scrollTop + scroller.clientHeight) scroller.scrollTop = top + geometry.rowHeight - scroller.clientHeight;
        render(false);
    }
    for (const node of layer.querySelectorAll("[data-id]")) node.tabIndex = node.dataset.id === id ? 0 : -1;
    layer.querySelector(`[data-id="${CSS.escape(id)}"]`)?.focus({ preventScroll: true });
}
function onKey(event) {
    if (menuOpen() || event.target.closest("button, input, textarea, [contenteditable]")) return;
    const ids = state.items.map(item => item.id);
    if (!ids.length) return;
    let index = Math.max(0, ids.indexOf(state.focusId));
    const cols = geometry.columns;
    const rtl = document.documentElement.dir === "rtl";
    const moves = { ArrowDown: cols, ArrowUp: -cols, ArrowRight: state.view === "grid" ? (rtl ? -1 : 1) : 0, ArrowLeft: state.view === "grid" ? (rtl ? 1 : -1) : 0, Home: -Infinity, End: Infinity, PageDown: cols * 8, PageUp: -cols * 8 };
    if (event.key in moves && !event.altKey) {
        event.preventDefault();
        const delta = moves[event.key];
        if (!delta) return;
        const target = delta === -Infinity ? 0 : delta === Infinity ? ids.length - 1 : Math.min(ids.length - 1, Math.max(0, index + delta));
        const id = ids[target];
        if (event.shiftKey) { state.anchor ??= ids[index]; selectRange(id); }
        else if (!event.ctrlKey && !event.metaKey) { state.selection.clear(); state.selection.add(id); state.anchor = id; }
        focusItem(id);
        updateSelection();
        return;
    }
    if ((event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey)) && state.focusId) {
        event.preventDefault();
        selectOnly(state.focusId);
        const node = layer.querySelector(`[data-id="${CSS.escape(state.focusId)}"]`);
        handlers.contextMenu?.({ anchor: node || scroller, items: selected() });
        return;
    }
    if (event.key === " " && (event.ctrlKey || event.metaKey) && state.focusId) {
        event.preventDefault();
        if (state.selection.has(state.focusId)) state.selection.delete(state.focusId); else state.selection.add(state.focusId);
        updateSelection();
    }
}

/* ---------------------------------------------------------------- drag and drop between folders */
const DRAG_TYPE = "application/x-munetios-drive";
function setupDrag() {
    scroller.addEventListener("dragstart", event => {
        const row = event.target.closest("[data-id]");
        if (!row) return;
        selectOnly(row.dataset.id);
        const ids = [...state.selection];
        event.dataTransfer.setData(DRAG_TYPE, JSON.stringify(ids));
        event.dataTransfer.effectAllowed = "copyMove";
        const label = el("div", { class: "drive-drag-ghost", text: ids.length > 1 ? t("itemsCount", { count: ids.length }) : byId(ids[0])?.name || "" });
        document.body.append(label);
        event.dataTransfer.setDragImage(label, 16, 16);
        setTimeout(() => label.remove());
    });
}
// Folder rows, breadcrumbs, and sidebar entries with data-drop-target accept dragged items (Ctrl or Alt copies).
document.addEventListener("dragover", event => {
    const target = event.target.closest?.("[data-drop-target]");
    if (target && target.dataset.dropTarget && event.dataTransfer.types.includes(DRAG_TYPE)) {
        event.preventDefault();
        event.dataTransfer.dropEffect = event.ctrlKey || event.altKey ? "copy" : "move";
        document.querySelectorAll(".is-drop-target").forEach(node => node !== target && node.classList.remove("is-drop-target"));
        target.classList.add("is-drop-target");
    }
});
document.addEventListener("dragleave", event => event.target.closest?.("[data-drop-target]")?.classList.remove("is-drop-target"));
document.addEventListener("drop", event => {
    const target = event.target.closest?.("[data-drop-target]");
    document.querySelectorAll(".is-drop-target").forEach(node => node.classList.remove("is-drop-target"));
    if (!target?.dataset.dropTarget || !event.dataTransfer.types.includes(DRAG_TYPE)) return;
    event.preventDefault();
    event.stopPropagation();
    let ids = [];
    try { ids = JSON.parse(event.dataTransfer.getData(DRAG_TYPE)); } catch { return; }
    ids = ids.filter(id => id !== target.dataset.dropTarget);
    if (!ids.length) return;
    if (event.ctrlKey || event.altKey) handlers.copy?.(ids, target.dataset.dropTarget);
    else handlers.move?.(ids, target.dataset.dropTarget);
}, true);

/* ---------------------------------------------------------------- local updates (optimistic UI) */
export function patchItems(updates) {
    let changed = false;
    for (const update of updates) {
        const item = state.items.find(entry => entry.id === update.id);
        if (item) { Object.assign(item, update); changed = true; }
    }
    if (changed) render(false);
    if (state.route.name === "home") emit("homeItemsChanged");
}
export function removeItems(ids) {
    const set = new Set(ids);
    const before = state.items.length;
    state.items = state.items.filter(item => !set.has(item.id));
    for (const id of ids) state.selection.delete(id);
    if (state.items.length !== before) render(true);
    if (state.route.name === "home") emit("homeItemsChanged");
}
export function addItems(items) {
    const known = new Set(state.items.map(item => item.id));
    const fresh = items.filter(item => !known.has(item.id));
    if (!fresh.length) return;
    state.items = state.items.concat(fresh);
    render(true);
}
on("prefsChanged", path => { if (path === "*" || path?.startsWith("layout.") || path?.startsWith("typography.")) render(true); });
document.addEventListener("keydown", event => { if (event.key === "Escape" && !menuOpen() && state.selection.size && !document.querySelector(".mu-modal:not([hidden])")) { state.selection.clear(); if (state.route.name === "home") emit("homeSelectionChanged"); else updateSelection(); } });
export { closeAllMenus };
