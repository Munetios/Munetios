// DOM helpers, dialogs, toasts, loading/empty/error states, and the rich text editor for Munetios Classroom.
import { t } from "./i18n.js";

export const esc = value => String(value ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
export const icon = (name, extra = "") => `<span class="mu-icon${extra ? " " + extra : ""}" aria-hidden="true">${esc(name)}</span>`;

export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (value === null || value === undefined || value === false) continue;
    if (key === "class") node.className = value;
    else if (key === "text") node.textContent = value;
    else if (key === "html") node.innerHTML = value;
    else if (key === "dataset") Object.assign(node.dataset, value);
    else if (key.startsWith("on") && typeof value === "function") node.addEventListener(key.slice(2), value);
    else node.setAttribute(key, value === true ? "" : value);
  }
  for (const child of children.flat()) if (child !== null && child !== undefined && child !== false) node.append(child.nodeType ? child : document.createTextNode(String(child)));
  return node;
}
export function enhance(root) {
  root.querySelectorAll("select.mu-select").forEach(select => { if (!select._mu) window.MunetiosUI?.enhanceSelect?.(select); });
}

/* ------------------------------------------------------------ toasts (Material Symbols icons for each kind) */
export const toast = {
  success: (message, options = {}) => window.MunetiosUI?.toast(message, { type: "success", icon: options.icon || "check_circle", ...options }),
  error: (message, options = {}) => window.MunetiosUI?.toast(message, { type: "error", icon: options.icon || "error", duration: options.retry ? 8000 : 4000, actions: options.retry ? [{ label: t("tryAgain"), onClick: options.retry }] : undefined }),
  warning: (message, options = {}) => window.MunetiosUI?.toast(message, { type: "warning", icon: options.icon || "warning", ...options }),
  info: (message, options = {}) => window.MunetiosUI?.toast(message, { type: "info", icon: options.icon || "info", ...options }),
};
// API error codes → localized text. `fallback` is the action-specific "Failed to … Try again." message.
export function errorText(error, fallback) {
  const code = error?.code;
  const known = { offline: "errOffline", timeout: "errTimeout", signedOut: "errSignedOut", archived: "errArchived", forbidden: "errForbidden", muted: "errMuted", notFound: "errNotFound",
    rateLimited: "errRateLimited", invalidCode: "errInvalidCode", teachersOnly: "errTeachersOnly", closed: "errClosed", answerRequired: "errAnswerRequired", alreadyTurnedIn: "errAlreadyTurnedIn",
    unsubmitNotAllowed: "errUnsubmitNotAllowed", archiveFirst: "errArchiveFirst", lastAdmin: "errLastAdmin", noAccount: "errNoAccount", schoolStudent: "errSchoolStudent", invalidSchedule: "errInvalidSchedule",
    alreadyPublished: "errAlreadyPublished", tooLarge: "errTooLarge", accountChanged: "errAccountChanged" };
  if (error?.status === 429) return t("errRateLimited");
  return known[code] ? t(known[code]) : fallback || t("errGeneric");
}

/* ------------------------------------------------------------ dialogs */
// Opens a v4 modal. Returns { node, close, q, closed } where closed resolves when it's dismissed.
export function dialog({ title, iconName = "info", body = "", actions = "", size = "" }) {
  const modal = el("div", { class: "mu-modal", hidden: true });
  const titleId = "dlg" + Math.random().toString(36).slice(2, 9);
  modal.innerHTML = `<div class="mu-dialog${size ? " mu-dialog-" + size : ""}" role="dialog" aria-modal="true" aria-labelledby="${titleId}">
    <div class="mu-dialog-header"><div class="mu-dialog-heading"><span class="mu-icon-circle">${icon(iconName)}</span><h2 id="${titleId}">${esc(title)}</h2></div>
    <button type="button" class="mu-icon-btn mu-icon-btn-soft" data-mu-close aria-label="${esc(t("close"))}">${icon("close")}</button></div>
    <div class="cr-dialog-body">${body}</div>${actions ? `<div class="mu-dialog-actions">${actions}</div>` : ""}</div>`;
  let resolveClosed;
  const closed = new Promise(resolve => { resolveClosed = resolve; });
  const observer = new MutationObserver(() => { if (!modal.isConnected || modal.hidden) { observer.disconnect(); resolveClosed(); } });
  enhance(modal);
  window.MunetiosUI.openModal(modal);
  observer.observe(document.body, { childList: true });
  observer.observe(modal, { attributes: true, attributeFilter: ["hidden"] });
  return { node: modal, q: selector => modal.querySelector(selector), qa: selector => [...modal.querySelectorAll(selector)], close: () => window.MunetiosUI.closeModal(modal), closed };
}
// Confirmation for destructive or important actions. Resolves true when confirmed.
export function confirmDialog({ title, message, confirm, danger = false, iconName }) {
  return new Promise(resolve => {
    let done = false;
    const d = dialog({ title, iconName: iconName || (danger ? "warning" : "help"), body: `<p class="cr-dialog-text">${esc(message)}</p>`,
      actions: `<button type="button" class="mu-btn" data-mu-close>${esc(t("cancel"))}</button><button type="button" class="mu-btn ${danger ? "mu-btn-danger" : "mu-btn-primary"}" data-ok>${esc(confirm)}</button>` });
    d.q("[data-ok]").addEventListener("click", () => { done = true; d.close(); resolve(true); });
    d.closed.then(() => { if (!done) resolve(false); });
  });
}
// Button that shows a busy state while an async action runs, and can't be double-submitted.
export async function busy(button, work) {
  if (!button || button.dataset.busy) return;
  button.dataset.busy = "1";
  button.setAttribute("aria-busy", "true");
  button.disabled = true;
  try { return await work(); }
  finally { delete button.dataset.busy; button.removeAttribute("aria-busy"); if (button.isConnected) button.disabled = false; }
}

/* ------------------------------------------------------------ states */
export const loading = (rows = 3) => `<div class="cr-loading" role="status" aria-live="polite"><span class="mu-visually-hidden">${esc(t("loading"))}</span>${Array.from({ length: rows }, () => '<div class="mu-skeleton cr-skeleton"></div>').join("")}</div>`;
export function empty(iconName, title, text = "", action = "") {
  return `<div class="mu-empty cr-empty"><span class="mu-icon-circle">${icon(iconName)}</span><span class="cr-empty-title">${esc(title)}</span>${text ? `<span class="mu-muted">${esc(text)}</span>` : ""}${action}</div>`;
}
export function errorState(node, message, retry) {
  node.innerHTML = `<div class="mu-alert is-danger" role="alert">${icon("error")}<div class="mu-alert-body"><span class="mu-alert-title">${esc(message)}</span></div><button type="button" class="mu-btn" data-retry>${icon("refresh")}${esc(t("tryAgain"))}</button></div>`;
  node.querySelector("[data-retry]").addEventListener("click", retry);
}

/* ------------------------------------------------------------ menus */
// A small floating menu next to a button. items: [{ icon, label, run, danger }] (null = separator).
export function menu(anchor, items) {
  // Entries the organization turned off (org: "classroom.classCodes") aren't shown. An empty entry is a separator.
  items = window.MunetiosOrgPolicies?.menu(items, item => !item) || items;
  if (!items.length) return;
  document.querySelectorAll(".cr-menu").forEach(node => node.remove());
  const list = el("div", { class: "mu-menu mu-menu-floating cr-menu mu-glass", role: "menu" });
  for (const item of items) {
    if (!item) { list.append(el("div", { class: "mu-menu-sep", role: "separator" })); continue; }
    const button = el("button", { type: "button", class: "mu-menu-item" + (item.danger ? " is-danger" : ""), role: "menuitem", html: icon(item.icon) + `<span>${esc(item.label)}</span>` });
    button.addEventListener("click", () => { close(); item.run(); });
    list.append(button);
  }
  document.body.append(list);
  const rect = anchor.getBoundingClientRect();
  const width = Math.min(320, innerWidth - 24);
  list.style.minWidth = "240px";
  list.style.position = "fixed";
  const rtl = document.documentElement.dir === "rtl";
  const left = rtl ? rect.left : Math.min(rect.right - width, innerWidth - width - 12);
  list.style.left = Math.max(12, left) + "px";
  const below = rect.bottom + 8;
  list.style.top = (below + list.offsetHeight > innerHeight - 12 ? Math.max(12, rect.top - list.offsetHeight - 8) : below) + "px";
  anchor.setAttribute("aria-expanded", "true");
  list.querySelector("button")?.focus();
  const onKey = event => {
    const buttons = [...list.querySelectorAll("button")];
    const index = buttons.indexOf(document.activeElement);
    if (event.key === "Escape") { close(); anchor.focus(); }
    else if (event.key === "ArrowDown") { event.preventDefault(); buttons[(index + 1) % buttons.length]?.focus(); }
    else if (event.key === "ArrowUp") { event.preventDefault(); buttons[(index - 1 + buttons.length) % buttons.length]?.focus(); }
  };
  const onClick = event => { if (!list.contains(event.target) && event.target !== anchor && !anchor.contains(event.target)) close(); };
  function close() { list.remove(); anchor.setAttribute("aria-expanded", "false"); document.removeEventListener("keydown", onKey); document.removeEventListener("click", onClick, true); }
  setTimeout(() => { document.addEventListener("keydown", onKey); document.addEventListener("click", onClick, true); });
  return close;
}

export async function copy(text) {
  try { await navigator.clipboard.writeText(text); toast.success(t("linkCopied"), { icon: "content_copy" }); }
  catch { toast.error(t("errCopy")); }
}

/* ------------------------------------------------------------ rich text editor */
export function richEditor(initial = "", { label, placeholder = "", allowBold = false } = {}) {
  const wrap = el("div", { class: "cr-editor" });
  const tools = [["format_italic", "italic", "italic"], ["format_underlined", "underline", "underline"], ["strikethrough_s", "strikeThrough", "strikethrough"],
    ["format_list_bulleted", "insertUnorderedList", "bulletList"], ["format_list_numbered", "insertOrderedList", "numberedList"], ["link", "link", "addLink"], ["format_clear", "removeFormat", "clearFormatting"]];
  if (allowBold) tools.unshift(["format_bold", "bold", "bold"]);
  const bar = el("div", { class: "cr-editor-bar", role: "toolbar", "aria-label": t("formatting") });
  const area = el("div", { class: "cr-editor-area", contenteditable: "true", role: "textbox", "aria-multiline": "true", "aria-label": label || placeholder, "data-placeholder": placeholder, html: initial || "" });
  for (const [name, command, key] of tools) {
    const button = el("button", { type: "button", class: "mu-icon-btn mu-icon-btn-sm", "aria-label": t(key), "data-tooltip": t(key), html: icon(name) });
    button.addEventListener("mousedown", event => event.preventDefault());
    button.addEventListener("click", () => {
      area.focus();
      if (command === "link") {
        const selection = getSelection();
        const range = selection.rangeCount && area.contains(selection.anchorNode) ? selection.getRangeAt(0).cloneRange() : null;
        const d = dialog({ title: t("addLink"), iconName: "link", body: `<label class="mu-field"><span class="mu-field-label">${esc(t("linkPrompt"))}</span><input class="mu-input" type="url" value="https://" data-url></label>`,
          actions: `<button type="button" class="mu-btn" data-mu-close>${esc(t("cancel"))}</button><button type="button" class="mu-btn mu-btn-primary" data-ok>${esc(t("add"))}</button>` });
        const input = d.q("[data-url]");
        const apply = () => {
          const url = input.value.trim();
          if (!/^(https?:\/\/\S+|mailto:\S+)$/i.test(url)) { input.setAttribute("aria-invalid", "true"); input.focus(); return; }
          d.close();
          area.focus();
          if (range) { selection.removeAllRanges(); selection.addRange(range); }
          if (range && !range.collapsed) document.execCommand("createLink", false, url);
          else document.execCommand("insertHTML", false, `<a href="${esc(url)}">${esc(url)}</a>`);
        };
        d.q("[data-ok]").addEventListener("click", apply);
        input.addEventListener("keydown", event => { if (event.key === "Enter") { event.preventDefault(); apply(); } });
        return;
      }
      document.execCommand(command, false, null);
    });
    bar.append(button);
  }
  area.addEventListener("paste", event => {
    event.preventDefault();
    const text = event.clipboardData?.getData("text/plain") || "";
    document.execCommand("insertText", false, text);
  });
  area.addEventListener("keydown", event => {
    if (!allowBold && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "b") event.preventDefault();
  });
  wrap.append(bar, area);
  return { node: wrap, area, get value() { return area.innerHTML.trim() === "<br>" ? "" : area.innerHTML; }, get text() { return area.textContent.trim(); }, set value(html) { area.innerHTML = html || ""; } };
}

export function initials(name) {
  return (String(name || "?").trim().split(/\s+/).map(part => part[0]).join("").slice(0, 2) || "?").toUpperCase();
}
export function avatar(name, color) {
  return `<span class="mu-avatar" aria-hidden="true"${color ? ` style="background:${esc(color)}"` : ""}>${esc(initials(name))}</span>`;
}
