// DOM helpers built on Munetios UI v4: elements, icons, tooltips, menus, dialogs, prompts, and toasts.
import { t } from "./i18n.js";

const UI = window.MunetiosUI;

for (const method of ["replaceChildren", "append", "prepend"]) {
    const native = Element.prototype[method];
    if (native.__driveSafe) continue;
    const safe = function (...nodes) { return native.apply(this, nodes.filter(node => node !== null && node !== undefined && node !== false)); };
    safe.__driveSafe = true;
    Element.prototype[method] = safe;
}

export function el(tag, attrs = {}, ...children) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(attrs || {})) {
        if (value === undefined || value === null || value === false) continue;
        if (key === "class") node.className = value;
        else if (key === "text") node.textContent = value;
        else if (key === "dataset") Object.assign(node.dataset, value);
        else if (key === "style" && typeof value === "object") Object.assign(node.style, value);
        else if (key.startsWith("on") && typeof value === "function") node.addEventListener(key.slice(2).toLowerCase(), value);
        else if (value === true) node.setAttribute(key, "");
        else node.setAttribute(key, value);
    }
    for (const child of children.flat(Infinity)) {
        if (child === null || child === undefined || child === false) continue;
        node.append(child instanceof Node ? child : document.createTextNode(String(child)));
    }
    return node;
}
export const icon = (name, filled = false) => el("span", { class: "mu-icon" + (filled ? " mu-icon-filled" : ""), "aria-hidden": "true", text: name });
export function iconButton(name, label, onClick, attrs = {}) {
    return el("button", { type: "button", class: "mu-icon-btn", "aria-label": label, "data-tooltip": label, onclick: onClick, ...attrs }, icon(name));
}
export function button(text, onClick, { primary = false, danger = false, iconName = null, ...attrs } = {}) {
    return el("button", { type: "button", class: "mu-btn" + (primary ? " mu-btn-primary" : "") + (danger ? " mu-btn-danger" : ""), onclick: onClick, ...attrs }, iconName ? icon(iconName) : null, text);
}

/* ---------------------------------------------------------------- tooltips (Munetios UI v4, no native title tooltips) */
let tipNode = null, tipTarget = null, keyboardUser = false;
function showTip(target) {
    if (target.hasAttribute("title")) { target.dataset.tooltip ||= target.getAttribute("title"); target.removeAttribute("title"); }
    const text = target.dataset.tooltip;
    if (!text) return;
    tipNode ||= document.body.appendChild(el("div", { class: "mu-tooltip mu-tooltip-floating", role: "tooltip", "aria-hidden": "true" }));
    tipTarget = target;
    tipNode.textContent = text;
    const rect = target.getBoundingClientRect();
    const width = tipNode.offsetWidth, height = tipNode.offsetHeight;
    let top = rect.bottom + 8;
    if (top + height > innerHeight - 8) top = rect.top - height - 8;
    tipNode.style.left = Math.min(Math.max(8, rect.left + rect.width / 2 - width / 2), innerWidth - width - 8) + "px";
    tipNode.style.top = Math.max(8, top) + "px";
    tipNode.style.opacity = "1";
    tipNode.style.transform = "none";
}
function hideTip() { if (tipNode) { tipNode.style.opacity = "0"; tipNode.style.transform = ""; } tipTarget = null; }
document.addEventListener("pointerover", event => {
    // Frames keep their title for screen readers and never get a floating tooltip.
    const target = event.target.closest?.("[data-tooltip], [title]:not(iframe)");
    if (target && target !== tipTarget && event.pointerType !== "touch") showTip(target);
    else if (!target) hideTip();
}, true);
document.addEventListener("keydown", event => { if (event.key === "Tab") keyboardUser = true; }, true);
document.addEventListener("pointerdown", () => { keyboardUser = false; }, true);
document.addEventListener("focusin", event => { const target = event.target.closest?.("[data-tooltip]"); if (target && keyboardUser) showTip(target); else hideTip(); });
for (const type of ["pointerdown", "scroll", "focusout"]) document.addEventListener(type, hideTip, true);

/* ---------------------------------------------------------------- form controls */
function pickerField(kind, label, value, onChange, attrs = {}) {
    const node = el("button", { type: "button", class: "mu-picker-field", "data-mu-picker": kind, "data-value": value || "", "aria-label": label, ...attrs });
    node.addEventListener("mu-pick", event => onChange(event.detail.value || ""));
    return node;
}
export const colorField = (label, value, onChange) => pickerField("color", label, value, onChange);
export const dateField = (label, value, onChange) => pickerField("date", label, value, onChange, { "data-clearable": "" });
export function switchControl(label, checked, onChange) {
    const input = el("input", { type: "checkbox", "aria-label": label });
    input.checked = Boolean(checked);
    input.addEventListener("change", () => onChange(input.checked));
    return el("label", { class: "mu-switch" }, input, el("span", { class: "mu-switch-track" }));
}
export function check(label, checked, onChange, { iconOnly = false } = {}) {
    const input = el("input", { type: "checkbox" });
    if (iconOnly) input.setAttribute("aria-label", label);
    input.checked = Boolean(checked);
    input.addEventListener("change", () => onChange?.(input.checked));
    const node = el("label", { class: "mu-check" }, input, iconOnly ? null : label);
    node.input = input;
    return node;
}
export function select(label, options, value, onChange) {
    const node = el("select", { class: "mu-select", "aria-label": label });
    for (const option of options) {
        const item = el("option", { value: option.value, text: option.label });
        if (String(option.value) === String(value)) item.selected = true;
        node.append(item);
    }
    node.addEventListener("change", () => onChange(node.value));
    queueMicrotask(() => { if (node.isConnected) UI.enhanceSelect(node); });
    setTimeout(() => { if (node.isConnected && !node._mu) UI.enhanceSelect(node); }, 50);
    return node;
}
export function settingRow(title, subtitle, control) {
    return el("div", { class: "mu-row" }, el("div", { class: "mu-row-info" }, el("span", { class: "mu-row-title", text: title }), subtitle ? el("span", { class: "mu-row-subtitle", text: subtitle }) : null), control);
}
export function field(label, input, help) {
    return el("label", { class: "mu-field" }, el("span", { class: "mu-field-label", text: label }), input, help ? el("span", { class: "mu-field-help", text: help }) : null);
}
export function slider(label, rule, value, onInput, format = v => v) {
    const id = "s" + Math.random().toString(36).slice(2, 9);
    const output = el("output", { class: "mu-slider-value", for: id, text: format(value) });
    const input = el("input", { id, class: "mu-range", type: "range", min: rule.min, max: rule.max, step: rule.step, value });
    input.addEventListener("input", () => { output.textContent = format(Number(input.value)); onInput(Number(input.value)); });
    return el("div", { class: "mu-slider" }, el("label", { class: "mu-slider-head", for: id }, el("span", { text: label }), output), input);
}
export function segmented(label, options, value, onChange) {
    const node = el("div", { class: "mu-segmented", role: "radiogroup", "aria-label": label });
    for (const option of options) {
        const b = el("button", { type: "button", role: "radio", "aria-checked": String(option.value === value), class: option.value === value ? "is-active" : "", "aria-label": option.label, "data-tooltip": option.iconOnly ? option.label : undefined },
            option.icon ? icon(option.icon) : null, option.iconOnly ? null : el("span", { text: option.label }));
        b.addEventListener("click", () => {
            node.querySelectorAll("button").forEach(other => { other.classList.toggle("is-active", other === b); other.setAttribute("aria-checked", String(other === b)); });
            onChange(option.value);
        });
        node.append(b);
    }
    return node;
}

export const fileLayouts = () => [
    { value: "grid", label: t("gridView"), icon: "grid_view", iconOnly: true },
    { value: "list", label: t("listView"), icon: "view_list", iconOnly: true },
];

export function fileMore(item, onClick) {
    return iconButton("more_vert", t("moreActionsFor", { name: item.name }), onClick,
        { class: "mu-icon-btn mu-icon-btn-sm drive-more", "aria-haspopup": "menu" });
}

/* ---------------------------------------------------------------- toasts */
// Every message is a Munetios toast. Errors can carry recovery actions (Try again, Undo, Open).
export function toast(message, type = "info", options = {}) {
    return UI.toast(message, { type, ...options });
}
const ERROR_MESSAGES = {
    storageFull: "errStorageFull", recipientStorageFull: "errRecipientFull", noPermission: "errNoPermission", notFound: "errNotFound",
    offline: "errOffline", network: "errNetwork", rateLimited: "errRateLimited", invalidName: "errInvalidName", conflict: "errConflict",
    noAccount: "errNoAccount", isOwner: "errIsOwner", lockedNotShareable: "errLockedNotShareable", mustBeEditor: "errMustBeEditor",
    invalidMove: "errInvalidMove", checksumMismatch: "errChecksum", tooLarge: "errTooLarge", linkExpired: "errLinkExpired", signedOut: "errSignedOut",
    accountLocked: "driveAccountLocked", encryptionKeyMissing: "driveEncryptionKeyMissing", recipientEncryptionUnavailable: "driveRecipientEncryptionUnavailable", encryptionAccessChanged: "driveEncryptionAccessChanged",
    guestQuota: "guestQuota", guestDeviceStorageFull: "guestDeviceStorageFull",
};
// action: a translation key such as "errUpload" ("Couldn't upload the file. Try again").
export function errorToast(action, error, retry = null) {
    const code = error?.code;
    const key = code === "notFound" && error?.status === 404 && action === "errOpen" ? "errNoPermission" : ERROR_MESSAGES[code];
    const message = key && key !== "errNotFound" ? t(key) : t(action);
    const actions = retry && !["noPermission", "invalidName", "storageFull", "noAccount", "isOwner"].includes(code) ? [{ label: t("tryAgain"), onClick: retry }] : [];
    if (code === "storageFull") actions.push({ label: t("manageStorage"), onClick: () => { location.hash = "#/storage"; } });
    if (code === "signedOut") actions.push({ label: t("signIn"), onClick: () => { location.href = "/signin?continue=" + encodeURIComponent(location.pathname + location.hash); } });
    if (code === "accountLocked") actions.unshift({ label: t("signIn"), onClick: () => { location.href = "/signin?continue=" + encodeURIComponent(location.pathname + location.hash); } });
    if (code === "guestQuota" || code === "guestDeviceStorageFull") actions.push({ label: t("signIn"), onClick: () => { location.href = "/signin?continue=%2Fdrive%2F"; } });
    return toast(message, "error", { actions });
}
// Accepts text, or a promise for text that is still loading: the browser then keeps the click's permission to copy.
export async function copyText(text) {
    if (typeof text !== "string") {
        const loading = Promise.resolve(text);
        try {
            const blob = loading.then(value => new Blob([value], { type: "text/plain" }));
            blob.catch(() => {});
            await navigator.clipboard.write([new ClipboardItem({ "text/plain": blob })]);
            return true;
        } catch { text = await loading; }
    }
    try { await navigator.clipboard.writeText(text); return true; }
    catch {
        const area = el("textarea", { style: "position:fixed;left:-9999px" });
        area.value = text;
        document.body.append(area);
        area.select();
        const ok = document.execCommand("copy");
        area.remove();
        return ok;
    }
}
export function announce(text) {
    const region = document.getElementById("liveRegion");
    if (!region) return;
    region.textContent = "";
    setTimeout(() => { region.textContent = text; }, 30);
}

/* ---------------------------------------------------------------- menus */
let openMenu = null;
export function closeMenu() {
    if (!openMenu) return;
    const { node, restore, cleanup, parent } = openMenu;
    openMenu = parent || null;
    cleanup();
    const hadFocus = node.contains(document.activeElement);
    node.remove();
    if (restore?.hasAttribute("aria-expanded")) restore.setAttribute("aria-expanded", "false");
    if (!parent || hadFocus) restore?.focus?.({ preventScroll: true });
}
// items: [{ icon, label, action, danger, checked, disabled, shortcut, children, color }] or "sep".
// Menus open at a point (right-click, long-press) or below an anchor and always stay inside the viewport.
export function menu(anchor, items, { point = null, label = "", focus = true, className = "", submenu = false } = {}) {
    if (!submenu) closeAllMenus();
    else while (openMenu && !openMenu.node.contains(anchor)) closeMenu();
    const node = el("div", { class: `mu-menu mu-menu-floating mu-menu-context drive-menu ${className}`.trim(), role: "menu", "aria-label": label || undefined });
    const buttons = [];
    let menuState, hoverTimer;
    const clearHover = () => clearTimeout(hoverTimer);
    const childMenu = () => {
        let child = openMenu;
        while (child && child.parent !== menuState) child = child.parent;
        return child;
    };
    const closeChildren = () => {
        if (!node.isConnected) return;
        while (openMenu && openMenu !== menuState) closeMenu();
    };
    // Entries the organization turned off (org: "drive.downloads") aren't shown.
    for (const item of (window.MunetiosOrgPolicies?.menu(items) || items).filter(Boolean)) {
        if (item === "sep") { if (buttons.length) node.append(el("div", { class: "mu-menu-sep", role: "separator" })); continue; }
        if (item.heading) { node.append(el("div", { class: "drive-menu-heading", text: item.heading })); continue; }
        const entry = el("button", {
            type: "button", class: "mu-menu-item" + (item.danger ? " is-danger" : "") + (item.checked ? " is-selected" : ""),
            role: item.checked !== undefined ? "menuitemcheckbox" : "menuitem", "aria-checked": item.checked !== undefined ? String(Boolean(item.checked)) : undefined,
            "aria-haspopup": item.children ? "menu" : undefined, "aria-expanded": item.children ? "false" : undefined,
            disabled: item.disabled || undefined,
        }, item.swatch ? el("span", { class: "drive-swatch-dot", style: `background:${item.swatch}`, "aria-hidden": "true" }) : item.icon ? icon(item.icon, item.filled) : el("span", { class: "mu-icon", "aria-hidden": "true" }),
            el("span", { class: "drive-menu-label", text: item.label }),
            item.shortcut ? el("kbd", { class: "mu-kbd", "aria-hidden": "true", text: item.shortcut }) : null,
            item.children ? icon(document.documentElement.dir === "rtl" ? "chevron_left" : "chevron_right") : null,
            item.checked ? el("span", { class: "mu-icon mu-menu-check", "aria-hidden": "true", text: "check" }) : null);
        const openChildren = focus => {
            clearHover();
            const child = childMenu();
            if (child?.restore === entry) {
                if (focus) {
                    while (openMenu !== child) closeMenu();
                    child.focusFirst();
                }
                return;
            }
            if (node.isConnected) menu(entry, item.children, { label: item.label, submenu: true, className, focus });
        };
        entry.addEventListener("pointerenter", event => {
            if (event.pointerType !== "mouse") return;
            clearHover();
            if (item.children) hoverTimer = setTimeout(() => openChildren(false), 120);
            else if (childMenu()) hoverTimer = setTimeout(closeChildren, 180);
        });
        entry.addEventListener("click", event => {
            event.stopPropagation();
            if (item.children) { openChildren(true); return; }
            closeAllMenus();
            item.action?.();
        });
        entry.addEventListener("keydown", event => {
            const forward = document.documentElement.dir === "rtl" ? "ArrowLeft" : "ArrowRight";
            if (item.children && event.key === forward) { event.preventDefault(); event.stopPropagation(); openChildren(true); }
        });
        node.append(entry);
        buttons.push(entry);
    }
    const host = (submenu && openMenu?.node.parentElement) || anchor?.closest(".drive-preview") || document.body;
    host.append(node);
    place(node, anchor, point, submenu);
    const enabled = buttons.filter(button => !button.disabled);
    const focusAt = index => enabled[(index + enabled.length) % enabled.length]?.focus();
    const onKey = event => {
        const index = enabled.indexOf(document.activeElement);
        const back = document.documentElement.dir === "rtl" ? "ArrowRight" : "ArrowLeft";
        if (event.key === "ArrowDown") { event.preventDefault(); focusAt(index + 1); }
        else if (event.key === "ArrowUp") { event.preventDefault(); focusAt(index - 1); }
        else if (event.key === "Home") { event.preventDefault(); focusAt(0); }
        else if (event.key === "End") { event.preventDefault(); focusAt(-1); }
        else if (event.key === back && submenu) { event.preventDefault(); closeMenu(); anchor.focus(); }
        else if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); if (submenu) { closeMenu(); anchor.focus(); } else closeAllMenus(); }
        else if (event.key === "Tab") { event.preventDefault(); closeAllMenus(); }
        else if (event.key.length === 1 && /\S/.test(event.key)) {
            const start = index + 1;
            const match = [...enabled.slice(start), ...enabled.slice(0, start)].find(b => b.querySelector(".drive-menu-label").textContent.toLowerCase().startsWith(event.key.toLowerCase()));
            match?.focus();
        }
    };
    const onDown = event => { if (!event.target.closest(".drive-menu")) closeAllMenus(); };
    node.addEventListener("pointerleave", clearHover);
    node.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onDown, true);
    const onResize = () => closeAllMenus();
    window.addEventListener("resize", onResize);
    menuState = { node, restore: anchor, parent: submenu ? openMenu : null, focusFirst: () => focusAt(0), cleanup: () => {
        clearHover();
        document.removeEventListener("pointerdown", onDown, true);
        window.removeEventListener("resize", onResize);
    } };
    openMenu = menuState;
    if (anchor?.hasAttribute("aria-expanded")) anchor.setAttribute("aria-expanded", "true");
    if (focus) menuState.focusFirst();
    return node;
}
export function closeAllMenus() { while (openMenu) closeMenu(); }
export const menuOpen = () => Boolean(openMenu);
// Positions a floating panel at a point or next to an anchor, flipping to stay fully on screen.
export function place(node, anchor, point = null, side = false) {
    node.style.maxHeight = `calc(100dvh - 16px)`;
    const rect = point ? { left: point.x, right: point.x, top: point.y, bottom: point.y, width: 0, height: 0 } : anchor.getBoundingClientRect();
    const width = node.offsetWidth, height = Math.min(node.offsetHeight, innerHeight - 16);
    const rtl = document.documentElement.dir === "rtl";
    let left, top;
    if (side) {
        left = rtl ? rect.left - width + 4 : rect.right - 4;
        if (left + width > innerWidth - 8 || left < 8) left = rtl ? rect.right - 4 : rect.left - width + 4;
        top = rect.top - 8;
    } else {
        left = point ? (rtl ? rect.left - width : rect.left) : (rtl ? rect.right - width : rect.left);
        top = rect.bottom + (point ? 2 : 6);
        if (top + height > innerHeight - 8) top = Math.max(8, (point ? rect.top : rect.top - 6) - height);
    }
    left = Math.min(Math.max(8, left), Math.max(8, innerWidth - width - 8));
    top = Math.min(Math.max(8, top), Math.max(8, innerHeight - height - 8));
    node.style.left = left + "px";
    node.style.top = top + "px";
}

/* ---------------------------------------------------------------- dialogs */
let dialogCount = 0;
export function dialog({ title, iconName = "cloud", size = "", content = [], actions = [], onClose = null, className = "" }) {
    const id = "driveDialog" + ++dialogCount;
    let closed = false;
    const close = () => {
        if (closed) return;
        closed = true;
        UI.closeModal(id);
        setTimeout(() => modal.remove(), 220);
        onClose?.();
    };
    const heading = el("h2", { id: id + "Title", text: title });
    const body = el("div", { class: "drive-dialog-body" }, content);
    const dialogNode = el("div", { class: `mu-dialog ${size} ${className}`.trim(), role: "dialog", "aria-modal": "true", "aria-labelledby": id + "Title" },
        el("div", { class: "mu-dialog-header" }, el("div", { class: "mu-dialog-heading" }, el("span", { class: "mu-icon-circle" }, icon(iconName)), heading),
            iconButton("close", t("close"), close, { class: "mu-icon-btn mu-icon-btn-soft" })),
        body, actions.length ? el("div", { class: "mu-dialog-actions" }, actions) : null);
    const modal = el("div", { class: "mu-modal", id, hidden: true }, dialogNode);
    modal.addEventListener("keydown", event => { if (event.key === "Escape" && !event.defaultPrevented) { event.stopPropagation(); close(); } });
    modal.addEventListener("click", event => { if (event.target === modal) close(); });
    document.getElementById("modalRoot").append(modal);
    UI.openModal(id);
    return { modal, dialog: dialogNode, body, close, setTitle: text => { heading.textContent = text; } };
}
export function confirmDialog({ title, message, confirm = t("confirm"), danger = false, iconName = danger ? "warning" : "help" }) {
    return new Promise(resolve => {
        let settled = false;
        const finish = value => { if (!settled) { settled = true; resolve(value); } };
        const d = dialog({
            title, iconName, size: "mu-dialog-md", content: [el("p", { class: "mu-muted drive-dialog-text", text: message })], onClose: () => finish(false),
            actions: [button(t("cancel"), () => d.close()), button(confirm, () => { finish(true); d.close(); }, { primary: !danger, danger })],
        });
    });
}
export function promptDialog({ title, label, value = "", confirm = t("save"), iconName = "edit", type = "text", multiline = false, placeholder = "", selectBase = false, help = "" }) {
    return new Promise(resolve => {
        let settled = false;
        const finish = result => { if (!settled) { settled = true; resolve(result); } };
        const input = multiline ? el("textarea", { class: "mu-textarea", rows: 5, placeholder }) : el("input", { class: "mu-input", type, placeholder, autocomplete: "off", spellcheck: "false" });
        input.value = value;
        const submit = () => { finish(input.value.trim()); d.close(); };
        input.addEventListener("keydown", event => { if (event.key === "Enter" && !multiline) { event.preventDefault(); submit(); } });
        const d = dialog({ title, iconName, size: "mu-dialog-md", content: [field(label, input, help)], onClose: () => finish(null), actions: [button(t("cancel"), () => d.close()), button(confirm, submit, { primary: true })] });
        setTimeout(() => {
            input.focus();
            if (selectBase && !multiline) { const dot = value.lastIndexOf("."); input.setSelectionRange(0, dot > 0 ? dot : value.length); }
            else input.select?.();
        }, 60);
    });
}
export function emptyState(iconName, title, detail, actionButton = null) {
    return el("div", { class: "mu-empty drive-empty" }, el("span", { class: "mu-icon-circle" }, icon(iconName)), el("span", { class: "drive-empty-title", text: title }),
        detail ? el("span", { class: "mu-muted", text: detail }) : null, actionButton);
}
export function alertBox(kind, iconName, title, detail, actions = []) {
    return el("div", { class: "mu-alert" + (kind ? " is-" + kind : ""), role: kind === "danger" ? "alert" : "status" }, icon(iconName),
        el("div", { class: "mu-alert-body" }, el("span", { class: "mu-alert-title", text: title }), detail ? el("span", { class: "mu-muted", text: detail }) : null), actions);
}
export function avatar(person, size = 40) {
    const name = person?.name || person?.email || "?";
    let hash = 0;
    for (const char of String(person?.email || name)) hash = (hash * 31 + char.codePointAt(0)) >>> 0;
    return el("span", { class: "drive-avatar", style: `--size:${size}px;background:hsl(${hash % 360} 58% 46%)`, "aria-hidden": "true", text: ([...name.trim()][0] || "?").toLocaleUpperCase() });
}

/* ---------------------------------------------------------------- files */
export function downloadUrl(url) {
    const link = el("a", { href: url, download: "", rel: "noopener", style: "display:none" });
    document.body.append(link);
    link.click();
    link.remove();
}
export function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const link = el("a", { href: url, download: filename, style: "display:none" });
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
export function pickFiles({ accept = "", multiple = true, directory = false } = {}) {
    return new Promise(resolve => {
        const input = el("input", { type: "file", accept: accept || undefined, multiple: multiple || undefined, style: "position:fixed;left:-9999px" });
        if (directory) { input.webkitdirectory = true; input.setAttribute("webkitdirectory", ""); }
        input.addEventListener("change", () => { resolve([...input.files]); input.remove(); });
        input.addEventListener("cancel", () => { resolve([]); input.remove(); });
        document.body.append(input);
        input.click();
    });
}
export function debounce(fn, ms) {
    let timer;
    const wrapped = (...args) => { clearTimeout(timer); timer = setTimeout(() => fn(...args), ms); };
    wrapped.cancel = () => clearTimeout(timer);
    return wrapped;
}
// Long-press on touch opens the context menu (500 ms, cancelled by movement).
export function onLongPress(node, handler) {
    let timer = null, start = null;
    node.addEventListener("pointerdown", event => {
        if (event.pointerType !== "touch") return;
        start = { x: event.clientX, y: event.clientY };
        timer = setTimeout(() => { timer = null; handler(event); }, 500);
    });
    const cancel = event => {
        if (!timer) return;
        if (event.type === "pointermove" && Math.hypot(event.clientX - start.x, event.clientY - start.y) < 10) return;
        clearTimeout(timer); timer = null;
    };
    for (const type of ["pointerup", "pointercancel", "pointermove", "pointerleave"]) node.addEventListener(type, cancel);
}
