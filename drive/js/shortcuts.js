// Keyboard shortcuts (customizable in Settings). Shortcuts only run while focus isn't in a text field, so typing
// and essential browser shortcuts keep working. Ctrl+A/C/X/V are used only when the file list has focus.
import { state, emit, selectedItems } from "./state.js";
import { t } from "./i18n.js";
import { el, dialog, button, menuOpen, closeAllMenus } from "./ui.js";

let actions = {};
export function setActions(next) { actions = { ...actions, ...next }; }

const LIST_ONLY = new Set(["selectAll", "copy", "cut", "paste", "open", "preview", "trash", "rename", "star", "details"]);
function combo(event) {
    const parts = [];
    if (event.ctrlKey || event.metaKey) parts.push("Ctrl");
    if (event.altKey) parts.push("Alt");
    let key = event.key === " " ? "Space" : event.key.length === 1 ? event.key.toLowerCase() : event.key;
    if (event.shiftKey && (key.length > 1 || /[a-z]/.test(key))) parts.push("Shift");
    if (key === "?") parts.length = 0;
    parts.push(key.length === 1 ? key : key);
    return parts.join("+");
}
const normalize = value => String(value || "").split("+").map(part => (part.length === 1 ? part.toLowerCase() : part)).join("+");

export function init() {
    document.addEventListener("keydown", event => {
        if (!state.prefs?.shortcuts.enabled) return;
        if (event.defaultPrevented || event.isComposing) return;
        if (event.target.closest("input, textarea, select, [contenteditable], .drive-supanotes-layer, iframe")) return;
        if (document.querySelector(".mu-modal:not([hidden])") || document.querySelector(".drive-preview")) {
            return; // dialogs and the preview handle their own keys (Escape closes them)
        }
        if (menuOpen()) return;
        const pressed = combo(event);
        const map = state.prefs.shortcuts.map;
        const action = Object.keys(map).find(name => map[name] && normalize(map[name]) === normalize(pressed));
        if (!action) return;
        // File actions run only when focus is in the file list (or on the page itself), so Enter and Space
        // still press focused buttons and links, and Ctrl+C/V/A keep working everywhere else.
        const inList = Boolean(event.target.closest(".drive-scroller"));
        const onPage = event.target === document.body || event.target === document.documentElement || event.target.id === "driveMain";
        if (LIST_ONLY.has(action) && !inList && !(onPage && !["selectAll", "copy", "cut", "paste"].includes(action))) return;
        if (event.target.closest("button, a[href], [role=button], [role=tab]") && ["Enter", " "].includes(event.key)) return;
        const handler = actions[action];
        if (!handler) return;
        event.preventDefault();
        handler(selectedItems());
    });
}

export function showHelp() {
    closeAllMenus();
    const map = state.prefs?.shortcuts.map || {};
    const rows = Object.keys(map).map(action => el("div", { class: "mu-shortcut" }, el("span", { text: t("shortcut_" + action) }), map[action] ? el("kbd", { class: "mu-kbd", text: map[action].replace("Ctrl", navigator.platform?.includes("Mac") ? "⌘" : "Ctrl") }) : el("span", { class: "mu-muted", text: t("off") })));
    rows.push(el("div", { class: "mu-shortcut" }, el("span", { text: t("shortcut_close") }), el("kbd", { class: "mu-kbd", text: "Esc" })));
    rows.push(el("div", { class: "mu-shortcut" }, el("span", { text: t("shortcut_contextMenu") }), el("kbd", { class: "mu-kbd", text: "Shift+F10" })));
    rows.push(el("div", { class: "mu-shortcut" }, el("span", { text: t("shortcut_extend") }), el("kbd", { class: "mu-kbd", text: "Shift+↑↓" })));
    rows.push(el("div", { class: "mu-shortcut" }, el("span", { text: t("shortcut_browserBack") }), el("kbd", { class: "mu-kbd", text: "Alt+←/→" })));
    const d = dialog({ title: t("keyboardShortcuts"), iconName: "keyboard", size: "mu-dialog-lg",
        content: [el("p", { class: "mu-muted drive-dialog-text", text: state.prefs?.shortcuts.enabled ? t("shortcutsHelp") : t("shortcutsOff") }), el("div", { class: "mu-shortcuts drive-shortcuts" }, rows)],
        actions: [button(t("customizeShortcuts"), () => { d.close(); location.hash = "#/settings/shortcuts"; }), button(t("done"), () => d.close(), { primary: true })] });
}
void emit;
