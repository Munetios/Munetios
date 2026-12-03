// Search authorized Drive metadata and file contents on the device, with suggestions, recent searches,
// filter chips, and advanced options. Operators: type:pdf owner:me is:favorite is:shared is:locked ext:png
// tag:work before:2026-01-31 after:2026-01-01 larger:10MB smaller:1GB.
import { state } from "./state.js";
import { get, query } from "./api.js";
import { t, formatDate } from "./i18n.js";
import { el, icon, button, dialog, select, field, dateField, debounce, place } from "./ui.js";
import { itemIcon, showList } from "./views.js";
import * as Offline from "./offline.js";
import { matchingItems, metadataText, normalizeSearch } from "./content-search.js";
import { isGuestId } from "./guest.js";

const TYPES = ["folder", "document", "spreadsheet", "presentation", "pdf", "image", "video", "audio", "archive", "code", "text"];
const input = () => document.getElementById("searchInput");
const panel = () => document.getElementById("searchSuggestions");
let handlers = {}, suggestionGeneration = 0, active = -1;
export function setHandlers(next) { handlers = { ...handlers, ...next }; }

const UNITS = { b: 1, kb: 1e3, mb: 1e6, gb: 1e9, tb: 1e12 };
const parseSize = text => { const match = /^(\d+(?:\.\d+)?)\s*(b|kb|mb|gb|tb)?$/i.exec(text); return match ? Math.round(Number(match[1]) * UNITS[(match[2] || "b").toLowerCase()]) : undefined; };
const parseDay = text => { const ms = Date.parse(text + "T00:00:00"); return Number.isFinite(ms) ? ms : undefined; };

// Turns "budget type:pdf is:shared after:2026-01-01" into API filters.
export function parse(text) {
    const filters = {};
    const words = [];
    for (const token of String(text || "").match(/(?:[^\s"]+|"[^"]*")+/g) || []) {
        const match = /^([a-z-]+):(.+)$/i.exec(token);
        const value = match ? match[2].replace(/^"|"$/g, "") : null;
        const key = match ? match[1].toLowerCase() : null;
        if (key === "type" && TYPES.includes(value)) { if (value === "folder") filters.kind = "folder"; else filters.type = [filters.type, value].filter(Boolean).join(","); }
        else if (key === "owner" && ["me", "others"].includes(value)) filters.owner = value;
        else if (key === "is" && ["favorite", "starred"].includes(value)) filters.starred = true;
        else if (key === "is" && value === "shared") filters.shared = true;
        else if (key === "is" && value === "locked") filters.locked = true;
        else if (key === "ext") filters.ext = value.replace(/^\./, "");
        else if (key === "tag") filters.tag = value;
        else if (key === "before" && parseDay(value)) filters.modifiedBefore = parseDay(value) + 86_400_000;
        else if (key === "after" && parseDay(value)) filters.modifiedAfter = parseDay(value);
        else if (key === "created-before" && parseDay(value)) filters.createdBefore = parseDay(value) + 86_400_000;
        else if (key === "created-after" && parseDay(value)) filters.createdAfter = parseDay(value);
        else if (key === "larger" && parseSize(value) !== undefined) filters.minSize = parseSize(value);
        else if (key === "smaller" && parseSize(value) !== undefined) filters.maxSize = parseSize(value);
        else if (key === "in" && (state.guest ? isGuestId(value) : /^[A-Za-z0-9_-]{22}$/.test(value))) filters.folder = value;
        else words.push(token.replace(/^"|"$/g, ""));
    }
    if (words.length) filters.q = words.join(" ");
    return filters;
}

const historyKey = () => `munetios-drive-search:${state.account?.id}`;
function recent() {
    if (!state.account || state.prefs?.privacy.searchHistory === false) return [];
    try {
        const entries = JSON.parse(localStorage.getItem(historyKey()) || "[]");
        return Array.isArray(entries) ? entries.filter(entry => typeof entry === "string") : [];
    } catch { return []; }
}
export function clearHistory() {
    try { localStorage.removeItem(historyKey()); } catch { /* private browser storage */ }
}
function remember(text) {
    if (!text || !state.account || state.prefs?.privacy.searchHistory === false) return;
    try { localStorage.setItem(historyKey(), JSON.stringify([text, ...recent().filter(entry => entry !== text)].slice(0, 20))); }
    catch { /* private browser storage */ }
}
export function run(text) {
    const value = String(text ?? input().value).trim();
    closePanel();
    if (!value) return;
    remember(value);
    const hash = "#/search?" + new URLSearchParams({ q: value });
    // Searching the same words again refreshes the results (the hash doesn't change).
    if (location.hash === hash) void showResults(value);
    else location.hash = hash;
}

/* ---------------------------------------------------------------- results */
export async function showResults(text) {
    input().value = text;
    const filters = parse(text);
    const chips = el("div", { class: "drive-chips", role: "toolbar", "aria-label": t("searchFilters") });
    const toggle = (token, on) => {
        const parts = text.split(/\s+/).filter(part => part && part !== token);
        run(on ? [...parts, token].join(" ") : parts.join(" "));
    };
    const chip = (label, token, iconName) => {
        const on = text.split(/\s+/).includes(token);
        return el("button", { type: "button", class: "mu-chip" + (on ? " is-active" : ""), "aria-pressed": String(on), onclick: () => toggle(token, !on) }, icon(on ? "check" : iconName), label);
    };
    chips.append(
        chip(t("filterFolders"), "type:folder", "folder"), chip(t("filterDocuments"), "type:document", "description"), chip(t("filterSpreadsheets"), "type:spreadsheet", "table_chart"),
        chip(t("filterPdfs"), "type:pdf", "picture_as_pdf"), chip(t("filterImages"), "type:image", "image"), chip(t("filterVideos"), "type:video", "movie"), chip(t("filterAudio"), "type:audio", "music_note"),
        chip(t("filterOwnedByMe"), "owner:me", "person"), chip(t("filterShared"), "is:shared", "group"), chip(t("filterFavorites"), "is:favorite", "star"), chip(t("filterLocked"), "is:locked", "lock"),
        button(t("advancedSearch"), () => advanced(text), { iconName: "tune", class: "mu-btn drive-chip-advanced" }));
    await showList({
        key: "search:" + text, title: t("searchResultsFor", { query: filters.q || text }), icon: "search", mode: "search", banner: chips,
        empty: ["search_off", t("noResults"), t("noResultsDetail")],
        load: async (cursor, signal) => {
            if (!state.guest && !navigator.onLine) return offlineSearch(filters, signal);
            const { q: words, tag, ...metadataFilters } = filters;
            const params = { ...metadataFilters, cursor, limit: 100, catalog: true, sort: state.sort, dir: state.sortDir };
            do {
                const page = await get("/search" + query(params), { signal });
                const candidates = tag ? page.items.filter(item => item.tags?.some(entry => normalizeSearch(entry) === normalizeSearch(tag))) : page.items;
                const items = await matchingItems(candidates, words, signal);
                if (items.length || !page.cursor) return { items, cursor: page.cursor };
                params.cursor = page.cursor;
            } while (!signal.aborted);
            signal.throwIfAborted();
        },
    });
}
// Offline: search the cached metadata on this device.
async function offlineSearch(filters, signal) {
    const [cached, offline] = await Promise.all([Offline.cachedItems(), Offline.listOffline()]);
    const byId = new Map(offline.map(entry => [entry.id, entry.item]));
    for (const item of cached) byId.set(item.id, item);
    const within = item => {
        const visited = new Set();
        while (item?.parentId && !visited.has(item.parentId)) {
            if (item.parentId === filters.folder) return true;
            visited.add(item.parentId);
            item = byId.get(item.parentId);
        }
        return false;
    };
    const items = [...byId.values()].filter(item => !item.trashedAt &&
        (!filters.type || filters.type.split(",").includes(item.category)) &&
        (!filters.kind || filters.kind === item.kind) && (!filters.ext || filters.ext === item.ext) &&
        (!filters.tag || item.tags?.some(tag => normalizeSearch(tag) === normalizeSearch(filters.tag))) && (!filters.folder || within(item)) &&
        (!filters.owner || (filters.owner === "me") === item.ownedByMe) &&
        (!filters.shared || item.shared) && (!filters.starred || item.starred) && (!filters.locked || item.locked) &&
        (filters.modifiedAfter === undefined || item.modifiedAt >= filters.modifiedAfter) &&
        (filters.modifiedBefore === undefined || item.modifiedAt < filters.modifiedBefore) &&
        (filters.createdAfter === undefined || item.createdAt >= filters.createdAfter) &&
        (filters.createdBefore === undefined || item.createdAt < filters.createdBefore) &&
        (filters.minSize === undefined || item.size >= filters.minSize) && (filters.maxSize === undefined || item.size <= filters.maxSize));
    const dir = state.sortDir === "desc" ? -1 : 1;
    const sortKey = { name: "name", size: "size", created: "createdAt", modified: "modifiedAt", type: "category" }[state.sort];
    const sortValue = item => sortKey ? item[sortKey] : item.owner?.name;
    items.sort((a, b) => {
        if ((a.kind === "folder") !== (b.kind === "folder")) return a.kind === "folder" ? -1 : 1;
        const left = sortValue(a), right = sortValue(b);
        return dir * (typeof left === "number" && typeof right === "number" ? left - right : String(left || "").localeCompare(String(right || ""))) || a.name.localeCompare(b.name);
    });
    return { items: await matchingItems(items, filters.q, signal), cursor: null };
}

/* ---------------------------------------------------------------- suggestions */
function closePanel() { suggestionGeneration++; const node = panel(); node.hidden = true; node.replaceChildren(); input().setAttribute("aria-expanded", "false"); input().removeAttribute("aria-activedescendant"); active = -1; }
function option(id, iconName, label, detail, onPick) {
    const node = el("li", { class: "mu-menu-item drive-suggestion", role: "option", id, "aria-selected": "false" }, icon(iconName), el("span", { class: "drive-suggestion-text" }, el("span", { text: label }), detail ? el("span", { class: "mu-muted", text: detail }) : null));
    node.addEventListener("pointerdown", event => event.preventDefault());
    node.addEventListener("click", onPick);
    return node;
}
const suggest = debounce(async () => {
    const value = input().value.trim();
    const node = panel();
    const generation = ++suggestionGeneration;
    const entries = [];
    if (!value) {
        recent().slice(0, 8).forEach((text, index) => entries.push(option("sg-r" + index, "history", text, null, () => run(text))));
        if (!entries.length) { closePanel(); return; }
        if (entries.length) entries.unshift(el("li", { class: "drive-menu-heading", role: "presentation", text: t("recentSearches") }));
    } else {
        entries.push(option("sg-q", "search", t("searchFor", { query: value }), null, () => run(value)));
        recent().filter(text => text.toLowerCase().includes(value.toLowerCase()) && text !== value).slice(0, 3).forEach((text, index) => entries.push(option("sg-h" + index, "history", text, null, () => run(text))));
        const words = normalizeSearch(parse(value).q || value);
        const cached = state.guest ? [] : await Offline.cachedItems();
        if (generation !== suggestionGeneration || input().value.trim() !== value || document.activeElement !== input()) return;
        const items = [...new Map([...cached, ...state.items].map(item => [item.id, item])).values()];
        items.filter(item => !item.trashedAt && metadataText(item).includes(words)).slice(0, 8)
            .forEach((item, index) => entries.push(option("sg-i" + index, itemIcon(item), item.name, `${item.owner?.name || ""} · ${formatDate(item.modifiedAt)}`, () => { closePanel(); handlers.open?.(item); })));
    }
    node.replaceChildren(...entries);
    node.hidden = false;
    input().setAttribute("aria-expanded", "true");
    node.style.width = input().closest(".drive-command").offsetWidth + "px";
    place(node, input().closest(".drive-command"));
    active = -1;
}, 200);
function move(delta) {
    const options = [...panel().querySelectorAll("[role=option]")];
    if (!options.length) return;
    active = (active + delta + options.length) % options.length;
    options.forEach((node, index) => node.setAttribute("aria-selected", String(index === active)));
    input().setAttribute("aria-activedescendant", options[active].id);
    options[active].scrollIntoView({ block: "nearest" });
}

export function init() {
    const box = input();
    box.addEventListener("input", suggest);
    box.addEventListener("focus", suggest);
    box.addEventListener("blur", () => setTimeout(closePanel, 120));
    box.addEventListener("keydown", event => {
        if (event.key === "ArrowDown") { event.preventDefault(); if (panel().hidden) suggest(); else move(1); }
        else if (event.key === "ArrowUp") { event.preventDefault(); move(-1); }
        else if (event.key === "Enter") {
            event.preventDefault();
            const options = [...panel().querySelectorAll("[role=option]")];
            if (active >= 0 && options[active]) options[active].click(); else run();
        } else if (event.key === "Escape") { if (!panel().hidden) { event.preventDefault(); event.stopPropagation(); closePanel(); } else box.blur(); }
    });
    document.getElementById("advancedSearchButton").addEventListener("click", () => advanced(box.value));
}
export const focus = () => { input().focus(); input().select(); };

/* ---------------------------------------------------------------- advanced search */
async function advanced(text = "") {
    const current = parse(text);
    const toIso = ms => (ms ? new Date(ms).toISOString().slice(0, 10) : "");
    const values = {
        q: current.q || "", type: current.kind === "folder" ? "folder" : (current.type || "").split(",")[0] || "", owner: current.owner || "", ext: current.ext || "", tag: current.tag || "",
        after: toIso(current.modifiedAfter), before: current.modifiedBefore ? toIso(current.modifiedBefore - 86_400_000) : "", cafter: toIso(current.createdAfter), cbefore: current.createdBefore ? toIso(current.createdBefore - 86_400_000) : "",
        larger: current.minSize ? String(current.minSize / 1e6) : "", smaller: current.maxSize ? String(current.maxSize / 1e6) : "",
        shared: Boolean(current.shared), starred: Boolean(current.starred), locked: Boolean(current.locked), folder: current.folder || "",
    };
    const words = el("input", { class: "mu-input", value: values.q, "aria-label": t("hasWords") });
    const ext = el("input", { class: "mu-input", value: values.ext, placeholder: "pdf", "aria-label": t("extension") });
    const tag = el("input", { class: "mu-input", value: values.tag, "aria-label": t("tag") });
    const larger = el("input", { class: "mu-input", type: "number", min: "0", step: "any", value: values.larger, "aria-label": t("largerThanMb") });
    const smaller = el("input", { class: "mu-input", type: "number", min: "0", step: "any", value: values.smaller, "aria-label": t("smallerThanMb") });
    let folderName = t("anywhere");
    if (values.folder) { try { folderName = (await get(`/items/${values.folder}`)).item.name; } catch { values.folder = ""; } }
    const folderButton = button(folderName, async () => {
        const id = await handlers.pickFolder?.();
        if (id) { values.folder = id; try { folderButton.lastChild.textContent = (await get(`/items/${id}`)).item.name; } catch { /* keeps the label */ } }
    }, { iconName: "folder" });
    const check = (key, label) => { const box = el("input", { type: "checkbox" }); box.checked = values[key]; box.addEventListener("change", () => { values[key] = box.checked; }); return el("label", { class: "mu-check" }, box, label); };
    const d = dialog({
        title: t("advancedSearch"), iconName: "manage_search", size: "mu-dialog-lg",
        content: [el("div", { class: "drive-advanced-grid" },
            field(t("hasWords"), words, t("hasWordsHelp")),
            field(t("type"), select(t("type"), [{ value: "", label: t("anyType") }, ...TYPES.map(type => ({ value: type, label: t("category_" + type) }))], values.type, value => { values.type = value; })),
            field(t("owner"), select(t("owner"), [{ value: "", label: t("anyone") }, { value: "me", label: t("ownedByMe") }, { value: "others", label: t("notOwnedByMe") }], values.owner, value => { values.owner = value; })),
            field(t("location"), folderButton),
            field(t("extension"), ext), field(t("tag"), tag),
            field(t("modifiedAfter"), dateField(t("modifiedAfter"), values.after, value => { values.after = value; })),
            field(t("modifiedBefore"), dateField(t("modifiedBefore"), values.before, value => { values.before = value; })),
            field(t("createdAfter"), dateField(t("createdAfter"), values.cafter, value => { values.cafter = value; })),
            field(t("createdBefore"), dateField(t("createdBefore"), values.cbefore, value => { values.cbefore = value; })),
            field(t("largerThanMb"), larger), field(t("smallerThanMb"), smaller)),
            el("div", { class: "drive-advanced-checks" }, check("shared", t("filterShared")), check("starred", t("filterFavorites")), check("locked", t("filterLocked")))],
        actions: [button(t("reset"), () => { d.close(); advanced(""); }), button(t("cancel"), () => d.close()), button(t("search"), () => {
            const parts = [words.value.trim()];
            if (values.type) parts.push("type:" + values.type);
            if (values.owner) parts.push("owner:" + values.owner);
            if (ext.value.trim()) parts.push("ext:" + ext.value.trim().replace(/^\./, ""));
            if (tag.value.trim()) parts.push(`tag:"${tag.value.trim()}"`);
            if (values.after) parts.push("after:" + values.after);
            if (values.before) parts.push("before:" + values.before);
            if (values.cafter) parts.push("created-after:" + values.cafter);
            if (values.cbefore) parts.push("created-before:" + values.cbefore);
            if (larger.value) parts.push(`larger:${larger.value}MB`);
            if (smaller.value) parts.push(`smaller:${smaller.value}MB`);
            if (values.shared) parts.push("is:shared");
            if (values.starred) parts.push("is:favorite");
            if (values.locked) parts.push("is:locked");
            if (values.folder) parts.push("in:" + values.folder);
            d.close();
            run(parts.filter(Boolean).join(" "));
        }, { primary: true, iconName: "search" })],
    });
    setTimeout(() => words.focus(), 60);
}
