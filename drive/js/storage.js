// Storage: 50 GB per account, what uses it (by type, Trash, earlier versions), and the largest files.
// No plans, upgrades, or ads.
import { state, emit } from "./state.js";
import { get } from "./api.js";
import { t, formatBytes, formatNumber, formatRelative } from "./i18n.js";
import { el, icon, button, fileMore, emptyState, errorToast } from "./ui.js";
import { itemIcon } from "./views.js";
import * as Offline from "./offline.js";

let handlers = {};
export function setHandlers(next) { handlers = { ...handlers, ...next }; }
const GROUPS = [["documents", "description", "var(--drive-c1)"], ["images", "image", "var(--drive-c2)"], ["videos", "movie", "var(--drive-c3)"], ["audio", "music_note", "var(--drive-c4)"], ["archives", "folder_zip", "var(--drive-c5)"], ["other", "draft", "var(--drive-c6)"], ["versions", "history", "var(--drive-c7)"], ["trash", "delete", "var(--drive-c8)"]];

export async function show() {
    const view = document.getElementById("driveView");
    view.replaceChildren(el("div", { class: "drive-storage mu-scroll" }, el("h1", { class: "mu-h-title", id: "viewHeading", tabindex: "-1", text: t("storage") }), el("span", { class: "mu-skeleton drive-skeleton-block" })));
    let data, offset = 0;
    try { data = await get("/storage"); }
    catch (error) { view.firstChild.lastChild.replaceWith(emptyState("cloud_off", t("errLoad"), null, button(t("tryAgain"), show, { primary: true }))); errorToast("errLoad", error, show); return; }
    state.usage = data.usage;
    emit("usageChanged", data.usage);
    const { quota, used, reserved } = data.usage;
    const values = { ...Object.fromEntries(Object.entries(data.groups).map(([key, value]) => [key, value.bytes])), versions: data.versions.bytes, trash: data.trash.bytes };
    const percent = quota ? (used / quota) * 100 : 0;
    const bar = el("div", { class: "mu-storage-bar drive-storage-bar", role: "img", "aria-label": t("storageBreakdown") },
        GROUPS.filter(([key]) => values[key] > 0).map(([key, , color]) => el("span", { style: `width:${Math.max(0.4, (values[key] / quota) * 100)}%;background:${color}`, "data-tooltip": `${t("storage_" + key)}: ${formatBytes(values[key])}` })));
    const legend = el("ul", { class: "mu-storage-legend drive-storage-legend" }, GROUPS.map(([key, iconName, color]) => el("li", {},
        el("span", { class: "mu-storage-key", style: `background:${color}`, "aria-hidden": "true" }), icon(iconName),
        el("span", { class: "drive-legend-name", text: t("storage_" + key) }),
        el("span", { class: "mu-muted", text: formatBytes(values[key] || 0) }),
        key === "trash" && values.trash ? el("a", { class: "mu-btn drive-text-btn", href: "#/trash", text: t("openTrash") }) : null)));
    const summary = el("div", { class: "drive-storage-stats" },
        stat(t("totalCapacity"), formatBytes(quota)), stat(t("usedStorage"), formatBytes(used)), stat(t("availableStorage"), formatBytes(Math.max(0, quota - used - reserved))),
        stat(t("percentUsed"), formatNumber(percent, { maximumFractionDigits: 1 }) + "%"), reserved ? stat(t("uploadingNow"), formatBytes(reserved)) : null);
    const offline = state.guest ? null : await Offline.offlineUsage();
    const largest = el("ul", { class: "drive-largest" });
    const addLargest = items => {
        for (const item of items) {
            const row = el("li", { class: "drive-largest-row" }, el("button", { type: "button", class: "drive-largest-item", onclick: () => handlers.open?.(item) },
                el("span", { class: "drive-thumb is-small", "data-category": item.category }, icon(itemIcon(item))),
                el("span", { class: "drive-largest-name", text: item.name }), el("span", { class: "mu-muted", text: formatRelative(item.modifiedAt) }), el("span", { class: "drive-largest-size", text: formatBytes(item.size) })),
                fileMore(item, event => handlers.contextMenu?.({ anchor: event.currentTarget, items: [item] })));
            row.addEventListener("contextmenu", event => { event.preventDefault(); handlers.contextMenu?.({ point: { x: event.clientX, y: event.clientY }, items: [item] }); });
            largest.append(row);
        }
    };
    addLargest(data.largest);
    const more = button(t("showMore"), async () => {
        offset += 50;
        try { const next = await get(`/storage?offset=${offset}`); addLargest(next.largest); more.hidden = !next.more; } catch (error) { errorToast("errLoad", error); }
    }, { class: "mu-btn drive-more-button" });
    more.hidden = !data.more;
    view.firstChild.replaceChildren(
        el("h1", { class: "mu-h-title", id: "viewHeading", tabindex: "-1", text: t("storage") }),
        el("section", { class: "mu-card drive-storage-card" },
            el("p", { class: "drive-storage-big", text: t("usedOf", { used: formatBytes(used), total: formatBytes(quota), percent: formatNumber(percent, { maximumFractionDigits: 1 }) }) }),
            bar, summary, legend,
            state.guest ? null : el("p", { class: "mu-muted drive-dialog-text", text: t("storageNote") })),
        el("section", { class: "mu-card drive-storage-card" }, el("h2", { class: "mu-h-section", text: t("largestFiles") }), data.largest.length ? largest : emptyState("folder_open", t("noFiles"), null), more),
        offline ? el("section", { class: "mu-card drive-storage-card" }, el("h2", { class: "mu-h-section", text: t("onThisDevice") }),
            el("p", { class: "mu-muted", text: t("offlineUsage", { count: offline.count, size: formatBytes(offline.bytes) }) }), el("a", { class: "mu-btn", href: "#/offline" }, icon("offline_pin"), t("offline"))) : null);
}
const stat = (label, value) => el("div", { class: "mu-stat" }, el("span", { class: "mu-stat-label", text: label }), el("span", { class: "mu-stat-value", text: value }));
