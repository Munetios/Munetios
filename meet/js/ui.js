// DOM helpers for Munetios Meet, built on Munetios UI v4: elements, icons, tooltips, menus,
// dialogs, toasts, and form controls. Text is always set with textContent, never parsed as HTML.
import { t } from "./i18n.js";

const UI = window.MunetiosUI;

// replaceChildren/append/prepend turn null into the text "null". Skip empty values instead,
// so optional pieces can be written inline (cond ? node : null).
for (const method of ["replaceChildren", "append", "prepend"]) {
  const native = Element.prototype[method];
  if (native.__meetSafe || native.__driveSafe) continue;
  const safe = function (...nodes) { return native.apply(this, nodes.filter(node => node !== null && node !== undefined && node !== false)); };
  safe.__meetSafe = true;
  Element.prototype[method] = safe;
}

export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (value === undefined || value === null || value === false) continue;
    if (key === "class") node.className = value;
    else if (key === "text") node.textContent = value;
    else if (key === "dataset") Object.assign(node.dataset, value);
    // Custom properties (--name) only apply through setProperty; Object.assign drops them silently.
    else if (key === "style" && typeof value === "object") for (const [prop, v] of Object.entries(value)) { if (prop.startsWith("--")) node.style.setProperty(prop, v); else node.style[prop] = v; }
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
  const { class: extra, ...rest } = attrs;
  return el("button", { type: "button", class: "mu-icon-btn" + (extra ? " " + extra : ""), "aria-label": label, "data-tooltip": label, onclick: onClick, ...rest }, icon(name));
}
export function button(text, onClick, { primary = false, danger = false, ghost = false, iconName = null, ...attrs } = {}) {
  const { class: extra, ...rest } = attrs;
  return el("button", { type: "button", class: "mu-btn" + (primary ? " mu-btn-primary" : "") + (danger ? " mu-btn-danger" : "") + (ghost ? " mu-btn-ghost" : "") + (extra ? " " + extra : ""), onclick: onClick, ...rest }, iconName ? icon(iconName) : null, el("span", { text }));
}
// level: the heading element for the title ("h1" when the empty state is the whole page).
export function emptyState(iconName, title, detail, action = null, level = "h3") {
  return el("div", { class: "mu-empty meet-empty" }, el("span", { class: "mu-icon-circle" }, icon(iconName)), el(level, { class: "meet-empty-title", text: title }), detail ? el("p", { class: "mu-muted", text: detail }) : null, action);
}
export function initialOf(name) { return ([...(name || "?").trim()][0] || "?").toLocaleUpperCase(); }
// Deterministic tint for an avatar, from the name.
export function hueOf(text) { let h = 0; for (const ch of String(text || "")) h = (h * 31 + ch.codePointAt(0)) % 360; return h; }
export function avatar(name, { size = 48, src = null } = {}) {
  const node = el("span", { class: "meet-avatar", style: { "--size": size + "px", "--hue": String(hueOf(name)) }, "aria-hidden": "true" });
  if (src) node.append(el("img", { src, alt: "", loading: "lazy", decoding: "async" }));
  else node.textContent = initialOf(name);
  return node;
}

/* ---------------------------------------------------------------- tooltips (no native title tooltips) */
let tipNode = null, tipTarget = null, keyboardUser = false;
function showTip(target) {
  const text = target.dataset.tooltip;
  if (!text) return;
  tipNode ||= document.body.appendChild(el("div", { class: "mu-tooltip mu-tooltip-floating meet-tooltip", role: "tooltip", "aria-hidden": "true" }));
  tipTarget = target;
  tipNode.textContent = text;
  const rect = target.getBoundingClientRect();
  const width = tipNode.offsetWidth, height = tipNode.offsetHeight;
  let top = rect.top - height - 10;
  if (top < 8) top = rect.bottom + 10;
  tipNode.style.left = Math.min(Math.max(8, rect.left + rect.width / 2 - width / 2), innerWidth - width - 8) + "px";
  tipNode.style.top = Math.max(8, top) + "px";
  tipNode.classList.add("is-visible");
}
function hideTip() { tipNode?.classList.remove("is-visible"); tipTarget = null; }
document.addEventListener("pointerover", event => {
  const target = event.target.closest?.("[data-tooltip]");
  if (target && target !== tipTarget && event.pointerType !== "touch") showTip(target);
  else if (!target) hideTip();
}, true);
document.addEventListener("keydown", event => { if (event.key === "Tab") keyboardUser = true; }, true);
document.addEventListener("pointerdown", () => { keyboardUser = false; }, true);
document.addEventListener("focusin", event => { const target = event.target.closest?.("[data-tooltip]"); if (target && keyboardUser) showTip(target); else hideTip(); });
for (const type of ["pointerdown", "scroll", "focusout"]) document.addEventListener(type, hideTip, true);

/* ---------------------------------------------------------------- toasts and announcements */
export function toast(message, type = "info", options = {}) {
  return UI?.toast ? UI.toast(message, { type, ...options }) : null;
}
export function announce(text, assertive = false) {
  const region = document.getElementById(assertive ? "alertRegion" : "liveRegion");
  if (!region) return;
  region.textContent = "";
  setTimeout(() => { region.textContent = text; }, 40);
}

/* ---------------------------------------------------------------- dialogs (Munetios UI v4 modal) */
let dialogCount = 0;
// Opens a v4 modal. content: nodes; actions: nodes. Returns { node, close, body }.
export function dialog({ title, iconName = "info", content = [], actions = [], size = "md", onClose = null, className = "", dismissible = true, labelledBy = null } = {}) {
  const id = "meetDialog" + (++dialogCount);
  const titleId = id + "Title";
  const body = el("div", { class: "meet-dialog-body" }, content);
  const closeButton = dismissible ? iconButton("close", t("close"), () => close(), { class: "mu-icon-btn-soft" }) : null;
  const surface = el("div", { class: `mu-dialog mu-dialog-${size} meet-dialog ${className}`.trim(), role: "dialog", "aria-modal": "true", "aria-labelledby": labelledBy || titleId },
    el("div", { class: "mu-dialog-header" }, el("div", { class: "mu-dialog-heading" }, el("span", { class: "mu-icon-circle" }, icon(iconName)), el("h2", { id: titleId, text: title })), closeButton),
    body,
    actions.length ? el("div", { class: "mu-dialog-actions" }, actions) : null);
  const node = el("div", { class: "mu-modal meet-modal", id, hidden: true }, surface);
  document.getElementById("modalRoot").append(node);
  let closed = false;
  function close(result) {
    if (closed) return;
    closed = true;
    document.removeEventListener("keydown", onKey, true);
    if (UI?.closeModal) UI.closeModal(node); else node.hidden = true;
    setTimeout(() => node.remove(), 400);
    onClose?.(result);
  }
  function onKey(event) {
    if (event.key === "Escape" && dismissible && document.getElementById("modalRoot").lastElementChild === node) { event.stopPropagation(); close(); }
  }
  document.addEventListener("keydown", onKey, true);
  node.addEventListener("click", event => { if (event.target === node && dismissible) close(); });
  if (UI?.openModal) UI.openModal(id); else { node.hidden = false; surface.querySelector("button, input, [tabindex]")?.focus(); }
  return { node, surface, body, close };
}
export function confirmDialog({ title, message, confirm = t("confirm"), cancel = t("cancel"), danger = false, iconName = "help" }) {
  return new Promise(resolve => {
    let result = false;
    const d = dialog({
      title, iconName, size: "sm",
      content: [el("p", { class: "meet-dialog-text", text: message })],
      actions: [button(cancel, () => d.close()), button(confirm, () => { result = true; d.close(); }, { primary: !danger, danger })],
      onClose: () => resolve(result),
    });
  });
}
export function promptDialog({ title, label, value = "", confirm = t("save"), iconName = "edit", maxLength = 200, multiline = false, placeholder = "" }) {
  return new Promise(resolve => {
    let result = null;
    const input = multiline
      ? el("textarea", { class: "mu-textarea", maxlength: String(maxLength), rows: "4", placeholder })
      : el("input", { class: "mu-input", type: "text", maxlength: String(maxLength), placeholder, autocomplete: "off" });
    input.value = value;
    const submit = () => { result = input.value.trim(); d.close(); };
    input.addEventListener("keydown", event => { if (event.key === "Enter" && !multiline) { event.preventDefault(); submit(); } });
    const d = dialog({ title, iconName, size: "sm", content: [field(label, input)], actions: [button(t("cancel"), () => d.close()), button(confirm, submit, { primary: true })], onClose: () => resolve(result) });
    setTimeout(() => input.focus(), 60);
  });
}

/* ---------------------------------------------------------------- menus */
let openMenuState = null;
export function closeMenu(restoreFocus = true) {
  if (!openMenuState) return;
  const { node, anchor, cleanup } = openMenuState;
  openMenuState = null;
  cleanup();
  node.remove();
  anchor?.setAttribute?.("aria-expanded", "false");
  if (restoreFocus) anchor?.focus?.({ preventScroll: true });
}
// items: [{ icon, label, action, danger, checked, disabled, hint }] or "sep" or { heading }.
export function menu(anchor, items, { label = "", className = "", placement = "auto" } = {}) {
  closeMenu(false);
  const node = el("div", { class: `mu-menu mu-menu-floating meet-menu ${className}`.trim(), role: "menu", "aria-label": label || undefined });
  const buttons = [];
  for (const item of items) {
    if (!item) continue;
    if (item === "sep") { node.append(el("div", { class: "mu-menu-sep", role: "separator" })); continue; }
    if (item.heading) { node.append(el("div", { class: "meet-menu-heading", role: "presentation", text: item.heading })); continue; }
    const b = el("button", {
      type: "button", class: "mu-menu-item" + (item.danger ? " is-danger" : "") + (item.checked ? " is-selected" : ""),
      role: item.checked !== undefined ? "menuitemradio" : "menuitem", "aria-checked": item.checked !== undefined ? String(Boolean(item.checked)) : undefined,
      disabled: item.disabled || undefined,
    }, item.icon ? icon(item.icon) : null, el("span", { class: "meet-menu-label", text: item.label }), item.hint ? el("span", { class: "meet-menu-hint mu-muted", text: item.hint }) : null, item.checked ? el("span", { class: "mu-icon mu-menu-check", "aria-hidden": "true", text: "check" }) : null);
    b.addEventListener("click", () => { closeMenu(item.keepFocus !== true); item.action?.(); });
    buttons.push(b);
    node.append(b);
  }
  document.body.append(node);
  const rect = anchor.getBoundingClientRect();
  const width = node.offsetWidth, height = node.offsetHeight;
  let left = rect.left + rect.width / 2 - width / 2;
  left = Math.min(Math.max(8, left), innerWidth - width - 8);
  let top = placement === "below" || rect.top < height + 16 ? rect.bottom + 8 : rect.top - height - 8;
  if (top + height > innerHeight - 8) top = Math.max(8, innerHeight - height - 8);
  node.style.left = left + "px";
  node.style.top = Math.max(8, top) + "px";
  anchor.setAttribute("aria-expanded", "true");
  const onKey = event => {
    const index = buttons.indexOf(document.activeElement);
    if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); closeMenu(); }
    else if (event.key === "ArrowDown") { event.preventDefault(); buttons[(index + 1) % buttons.length]?.focus(); }
    else if (event.key === "ArrowUp") { event.preventDefault(); buttons[(index - 1 + buttons.length) % buttons.length]?.focus(); }
    else if (event.key === "Home") { event.preventDefault(); buttons[0]?.focus(); }
    else if (event.key === "End") { event.preventDefault(); buttons[buttons.length - 1]?.focus(); }
    else if (event.key === "Tab") closeMenu(false);
  };
  const onDown = event => { if (!node.contains(event.target) && !anchor.contains(event.target)) closeMenu(false); };
  const onResize = () => closeMenu(false);
  document.addEventListener("keydown", onKey, true);
  document.addEventListener("pointerdown", onDown, true);
  window.addEventListener("resize", onResize);
  openMenuState = { node, anchor, cleanup: () => { document.removeEventListener("keydown", onKey, true); document.removeEventListener("pointerdown", onDown, true); window.removeEventListener("resize", onResize); } };
  (buttons.find(b => b.classList.contains("is-selected") && !b.disabled) || buttons.find(b => !b.disabled))?.focus({ preventScroll: true });
  return node;
}

/* ---------------------------------------------------------------- form controls */
export function switchControl(label, checked, onChange, { id } = {}) {
  const input = el("input", { type: "checkbox", role: "switch", "aria-label": label, id });
  input.checked = Boolean(checked);
  input.addEventListener("change", () => onChange(input.checked));
  const node = el("label", { class: "mu-switch" }, input, el("span", { class: "mu-switch-track" }));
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
  const enhance = () => { if (node.isConnected && !node._muEnhanced && UI?.enhanceSelect) { node._muEnhanced = true; UI.enhanceSelect(node); } };
  queueMicrotask(enhance);
  setTimeout(enhance, 60);
  node.refresh = () => UI?.refreshSelect?.(node);
  return node;
}
export function settingRow(title, subtitle, control) {
  // The control gets its own box so enhanced selects (which insert a button next to the hidden
  // native select) stay inside the row instead of spilling over the next one.
  return el("div", { class: "mu-row meet-setting" }, el("div", { class: "mu-row-info" }, el("span", { class: "mu-row-title", text: title }), subtitle ? el("span", { class: "mu-row-subtitle", text: subtitle }) : null), el("div", { class: "meet-setting-control" + (control?.matches?.("select, .mu-segmented, .mu-slider, .meet-select-slot") ? " is-wide" : "") }, control));
}
export function field(label, input, help) {
  return el("label", { class: "mu-field" }, el("span", { class: "mu-field-label", text: label }), input, help ? el("span", { class: "mu-field-help", text: help }) : null);
}
let sliderCount = 0;
export function slider(label, { min = 0, max = 100, step = 1 }, value, onInput, format = v => v) {
  const id = "meetSlider" + (++sliderCount);
  const output = el("output", { class: "mu-slider-value", for: id, text: format(value) });
  const input = el("input", { id, class: "mu-range", type: "range", min: String(min), max: String(max), step: String(step), value: String(value) });
  input.addEventListener("input", () => { output.textContent = format(Number(input.value)); onInput(Number(input.value)); });
  const node = el("div", { class: "mu-slider" }, el("label", { class: "mu-slider-head", for: id }, el("span", { text: label }), output), input);
  node.input = input;
  return node;
}
export function segmented(label, options, value, onChange) {
  const node = el("div", { class: "mu-segmented meet-segmented", role: "radiogroup", "aria-label": label });
  for (const option of options) {
    const b = el("button", { type: "button", role: "radio", "aria-checked": String(option.value === value), "aria-pressed": String(option.value === value), "aria-label": option.iconOnly ? option.label : undefined, "data-tooltip": option.iconOnly ? option.label : undefined },
      option.icon ? icon(option.icon) : null, option.iconOnly ? null : el("span", { text: option.label }));
    b.addEventListener("click", () => {
      node.querySelectorAll("button").forEach(other => { other.setAttribute("aria-checked", String(other === b)); other.setAttribute("aria-pressed", String(other === b)); });
      onChange(option.value);
    });
    node.append(b);
  }
  return node;
}

// Copies text, with a toast either way.
export async function copyText(text, success = t("linkCopied")) {
  try { await navigator.clipboard.writeText(text); toast(success, "success"); return true; }
  catch { toast(t("errCopy"), "error"); return false; }
}
// Downloads a Blob as a file without leaving object URLs behind.
export function downloadBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = el("a", { href: url, download: name, hidden: true });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
export function safeFileName(name, fallback = "Munetios Meet") {
  return (String(name || "").replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim() || fallback).slice(0, 120);
}
