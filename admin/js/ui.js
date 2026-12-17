// Small DOM helpers for the Admin Console, built on Munetios UI v4 components (mu-* classes, MunetiosUI).
import { t, has, formatNumber } from "./i18n.js";

const UI = () => window.MunetiosUI;
let idCounter = 0;
export const uid = prefix => `${prefix || "ad"}-${++idCounter}`;

// h("div.mu-card", { onclick, hidden: true, "aria-label": "…" }, child, "text", [children])
export function h(tag, attrs, ...children) {
  const [name, ...classes] = tag.split(".");
  const el = document.createElement(name || "div");
  if (classes.length) el.className = classes.join(" ");
  if (attrs && (typeof attrs !== "object" || attrs instanceof Node || Array.isArray(attrs))) { children.unshift(attrs); attrs = null; }
  for (const [key, value] of Object.entries(attrs || {})) {
    if (value === undefined || value === null || value === false) continue;
    if (key.startsWith("on") && typeof value === "function") el.addEventListener(key.slice(2), value);
    else if (key === "class") el.className += (el.className ? " " : "") + value;
    else if (key === "dataset") Object.assign(el.dataset, value);
    else if (key === "text") el.textContent = value;
    else if (key in el && typeof value !== "string") el[key] = value;
    else el.setAttribute(key, value === true ? "" : String(value));
  }
  append(el, children);
  return el;
}
function append(el, children) {
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    el.appendChild(child instanceof Node ? child : document.createTextNode(String(child)));
  }
}
const directionalIcons = new Set(["arrow_back", "arrow_forward", "chevron_left", "chevron_right"]);
export const icon = (name, extra = "") => h("span.mu-icon" + (extra ? "." + extra : ""), {
  "aria-hidden": "true", "data-ad-directional": directionalIcons.has(name),
}, name);
export function clear(el, ...children) { el.replaceChildren(); append(el, children); return el; }

export function button(label, { icon: iconName, kind = "", onclick, type = "button", disabled, attrs = {} } = {}) {
  return h("button.mu-btn" + (kind ? ".mu-btn-" + kind : ""), { type, onclick, disabled, ...attrs }, iconName ? icon(iconName) : null, h("span", label));
}
export function iconButton(iconName, label, onclick, extra = {}) {
  return h("button.mu-icon-btn", { type: "button", "aria-label": label, title: label, onclick, ...extra }, icon(iconName));
}
export const badge = (text, tone = "") => h("span.mu-badge" + (tone ? ".mu-badge-" + tone : ""), text);

// Errors: a specific reason when the server gives one we explain, otherwise the action's own message.
export function errorText(error, fallbackKey = "errGeneric") {
  const code = error?.code;
  if (code === "offline" || code === "network") return t("err_offline");
  if (code === "timeout") return t("err_timeout");
  if (code && has("err_" + code)) return t("err_" + code);
  return t(fallbackKey);
}
export function toast(message, type = "info") { UI()?.toast(message, { type }); }
export const toastError = (error, fallbackKey) => toast(errorText(error, fallbackKey), "error");
export const toastSuccess = message => toast(message, "success");

/* ------------------------------------------------------------------ states */

export function loading(label = t("loading")) {
  return h("div.ad-state", { role: "status" }, h("span.mu-visually-hidden", label), h("div.mu-skeleton.ad-skeleton"), h("div.mu-skeleton.ad-skeleton"), h("div.mu-skeleton.ad-skeleton.ad-skeleton-short"));
}
export function empty(iconName, text, action) {
  return h("div.mu-empty.ad-empty", h("span.mu-icon-circle", icon(iconName)), h("span", text), action || null);
}
export function errorState(message, retry) {
  return h("div.mu-alert.ad-error", { role: "alert" }, icon("error"), h("div.mu-alert-body", h("span.mu-alert-title", message)), retry ? button(t("tryAgain"), { icon: "refresh", onclick: retry }) : null);
}
export function notice(text, { tone = "info", title = "" } = {}) {
  return h("div.mu-alert.ad-notice" + (tone !== "info" ? ".ad-notice-" + tone : ""), { role: "note" },
    icon(tone === "warning" ? "warning" : tone === "success" ? "check_circle" : tone === "lock" ? "lock" : "info"),
    h("div.mu-alert-body", title ? h("span.mu-alert-title", title) : null, h("span", text)));
}

// Loads data into a container with loading, error, and retry states. render(data) returns nodes.
const pendingLoads = new WeakMap();
export async function loadInto(container, loader, render, fallbackKey) {
  const request = {};
  const wasConnected = container.isConnected;
  pendingLoads.set(container, request);
  const isCurrent = () => pendingLoads.get(container) === request && (!wasConnected || container.isConnected);
  clear(container, loading());
  try {
    const data = await loader();
    if (!isCurrent()) return null;
    clear(container, render(data));
    return data;
  } catch (error) {
    if (!isCurrent()) return null;
    if (error?.status === 401) { location.assign("/signin?continue=" + encodeURIComponent(location.pathname + location.hash)); return null; }
    clear(container, errorState(errorText(error, fallbackKey), () => loadInto(container, loader, render, fallbackKey)));
    return null;
  } finally {
    if (pendingLoads.get(container) === request) pendingLoads.delete(container);
  }
}

/* ------------------------------------------------------------------ page parts */

export function pageHeader(title, { subtitle = "", actions = [] } = {}) {
  return h("header.ad-page-header",
    h("div.ad-page-heading", h("h1.mu-h-display.ad-title", { tabindex: "-1" }, title), subtitle ? h("p.mu-muted.ad-subtitle", subtitle) : null),
    actions.length ? h("div.ad-page-actions", actions) : null);
}
export function section(title, ...children) {
  return h("section.mu-card.ad-section", title ? h("h2.mu-h-title.ad-section-title", title) : null, ...children);
}
export function stat(iconName, value, label, href) {
  const body = [h("span.mu-icon-circle", icon(iconName)), h("div", h("div.mu-stat-value", typeof value === "number" ? formatNumber(value) : value), h("div.mu-stat-label", label))];
  return href ? h("a.mu-stat.ad-stat", { href }, body) : h("div.mu-stat.ad-stat", body);
}
// Comparison bars (one series, one hue): each row shows its label and value as text, so the numbers never rely on the
// bar alone. Hovering a bar shows the share of the whole. rows = [[label, value, href?]], max = the 100% value.
export function bars(rows, max, format = formatNumber) {
  return h("ul.mu-comparison-bars.ad-bars", rows.map(([label, value, href]) => {
    const share = max ? Math.min(1, value / max) : 0;
    const percent = formatNumber(share, { style: "percent", maximumFractionDigits: 0 });
    const name = href ? h("a.ad-link", { href }, label) : h("span", label);
    return h("li.ad-bar-row",
      name,
      h("span.mu-progress.mu-meter.ad-bar", {
        role: "meter", "aria-label": label, "aria-valuemin": "0", "aria-valuemax": String(max || 0), "aria-valuenow": String(value),
        "aria-valuetext": `${format(value)} (${percent})`, title: `${label}: ${format(value)} (${percent})`,
      }, h("span", { style: `--mu-meter-value:${Math.round(share * 1000) / 10}%;width:${Math.round(share * 1000) / 10}%` })),
      h("span.ad-bar-value", format(value)));
  }));
}

// Breadcrumbs for pages inside a section: [[label, href], …, [current label]].
export function breadcrumbs(items) {
  return h("nav.ad-breadcrumbs", { "aria-label": t("breadcrumb") }, h("ol.mu-breadcrumbs", items.map(([label, href], index) =>
    h("li", href && index < items.length - 1 ? h("a", { href }, label) : h("span", { "aria-current": "page" }, label)))));
}

export function definitionList(rows) {
  return h("dl.mu-definition-grid.ad-definitions", rows.filter(Boolean).map(([term, value]) =>
    h("div", h("dt", term), h("dd", value === "" || value === null || value === undefined ? "—" : value))));
}

/* ------------------------------------------------------------------ form controls */

export function field(label, control, { help = "", id } = {}) {
  const controlId = id || control.id || uid("f");
  const helpId = help ? uid("field-help") : "";
  if (!(control instanceof DocumentFragment)) {
    control.id = controlId;
    if (helpId) {
      const descriptions = [control.getAttribute("aria-describedby"), helpId].filter(Boolean);
      control.setAttribute("aria-describedby", descriptions.join(" "));
    }
  }
  return h("div.mu-field", h("label.mu-field-label", { for: controlId }, label), control,
    help ? h("span.mu-field-help", { id: helpId }, help) : null);
}
export function input(attrs = {}) { return h("input.mu-input", { type: "text", ...attrs }); }
export function textarea(attrs = {}) { return h("textarea.mu-textarea", attrs); }
export function fileInput(label, accept, { help = "" } = {}) {
  const nameId = uid("file-name");
  const helpId = help ? uid("file-help") : "";
  const emptyName = t("noFileSelected");
  const input = h("input", { type: "file", accept, hidden: true });
  const choose = button(label, { icon: "upload_file", attrs: {
    "data-mu-file-choose": "", "aria-describedby": [helpId, nameId].filter(Boolean).join(" "),
  } });
  const control = h("div.mu-file-input", choose, input,
    h("span.mu-muted", { id: nameId, "data-mu-file-name": "", "data-empty": emptyName, role: "status", dir: "auto" }, emptyName));
  return {
    element: help ? h("div.mu-field", h("span.mu-field-help", { id: helpId }, help), control) : control,
    input, choose,
    reset() { input.value = ""; input.dispatchEvent(new Event("change", { bubbles: true })); },
  };
}
// Never a native select: select.mu-select is replaced by the Munetios UI v4 select.
export function select(options, value, attrs = {}) {
  const el = h("select.mu-select", attrs, options.map(([optionValue, label]) => h("option", { value: optionValue, selected: String(optionValue) === String(value ?? "") }, label)));
  queueMicrotask(() => {
    UI()?.enhanceSelect?.(el);
    const trigger = el._mu?.button;
    if (!trigger) return;
    const describedBy = el.getAttribute("aria-describedby");
    if (describedBy) trigger.setAttribute("aria-describedby", describedBy);
    for (const label of el.labels) {
      label.addEventListener("click", event => {
        event.preventDefault();
        trigger.focus();
      });
    }
  });
  return el;
}
export function refreshSelect(el) { UI()?.refreshSelect?.(el); }
export function toggle(label, checked, onchange, attrs = {}) {
  const box = h("input", { type: "checkbox", checked: Boolean(checked), "aria-label": label, onchange, ...attrs });
  return h("label.mu-switch", box, h("span.mu-switch-track"));
}
export function checkbox(label, checked, attrs = {}) {
  return h("label.mu-check", h("input", { type: "checkbox", checked: Boolean(checked), ...attrs }), label);
}

/* ------------------------------------------------------------------ dialogs */

// Opens an accessible dialog. fields: nodes. submit(form) → truthy to close; throwing shows the error inline.
export function dialog({ title, iconName = "edit", body = [], submitLabel, submitKind = "primary", cancelLabel = t("cancel"), submit, size = "md", onClose } = {}) {
  const titleId = uid("dlg");
  const errorBox = h("p.mu-inline-error.ad-dialog-error", { role: "alert", hidden: true });
  const submitButton = submitLabel ? button(submitLabel, { kind: submitKind, type: "submit" }) : null;
  const form = h("form.ad-dialog-form", { novalidate: true },
    h("div.ad-dialog-body", body),
    errorBox,
    h("div.mu-dialog-actions", h("button.mu-btn", { type: "button", "data-mu-close": "" }, submitLabel ? cancelLabel : t("close")), submitButton));
  const modal = h("div.mu-modal", { hidden: true },
    h("div.mu-dialog.liquid-glass.mu-dialog-" + size, { role: "dialog", "aria-labelledby": titleId },
      h("div.mu-dialog-header",
        h("div.mu-dialog-heading", h("span.mu-icon-circle" + (submitKind === "danger" ? ".mu-icon-circle-danger" : ""), icon(iconName)), h("h2", { id: titleId }, title)),
        h("button.mu-icon-btn.mu-icon-btn-soft", { type: "button", "data-mu-close": "", "aria-label": t("close") }, icon("close"))),
      form));
  let busy = false;
  const close = () => { if (modal.isConnected && !modal.hidden) UI().closeModal(modal); };
  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (busy || !submit) return;
    busy = true;
    errorBox.hidden = true;
    if (submitButton) submitButton.disabled = true;
    try {
      const done = await submit(form, { close, showError: message => { errorBox.textContent = message; errorBox.hidden = false; } });
      if (done) close();
    } catch (error) {
      errorBox.textContent = typeof error === "string" ? error : errorText(error);
      errorBox.hidden = false;
    } finally {
      busy = false;
      if (submitButton) submitButton.disabled = false;
    }
  });
  new MutationObserver((records, observer) => { if (!modal.isConnected || modal.hidden) { observer.disconnect(); onClose?.(); } }).observe(modal, { attributes: true, attributeFilter: ["hidden"] });
  UI().openModal(modal);
  queueMicrotask(() => (form.querySelector("input:not([hidden]):not([type=hidden]):not([disabled]), textarea, .mu-select-button, [data-mu-file-choose]") || submitButton)?.focus());
  return { modal, form, close };
}

// Confirmation for sensitive actions. With typed, the person must type that exact text first.
export function confirmAction({ title, message, confirmLabel, danger = true, iconName = "warning", typed = "", run }) {
  const typedInput = typed ? input({ autocomplete: "off", spellcheck: "false", "aria-describedby": "" }) : null;
  return new Promise(resolve => {
    let resolved = false;
    dialog({
      title, iconName, submitLabel: confirmLabel, submitKind: danger ? "danger" : "primary",
      body: [h("p.ad-dialog-text", message), typed ? field(t("typeToConfirm", { text: typed }), typedInput) : null],
      async submit() {
        if (typed && typedInput.value.trim().toLowerCase() !== typed.toLowerCase()) throw t("err_confirmationRequired");
        const result = run ? await run() : true;
        resolved = true;
        resolve(result ?? true);
        return true;
      },
      onClose() { if (!resolved) resolve(false); },
    });
  });
}

// A read-only field with a copy button (for one-time links and DNS records).
export function copyField(value, label) {
  const box = h("input", { type: "text", readonly: true, value, "aria-label": label, spellcheck: "false" });
  return h("div.mu-copy-field.ad-copy",
    box,
    h("button.mu-icon-btn", {
      type: "button", "aria-label": t("copy"), title: t("copy"),
      async onclick() {
        try { await navigator.clipboard.writeText(value); toastSuccess(t("copied")); }
        catch { box.select(); toast(t("copyManually")); }
      },
    }, icon("content_copy")));
}

/* ------------------------------------------------------------------ tables */

// columns: [{ label, render(row) → node|text, className, sortKey }]. options: { selectable, onSelect, sort, onSort, caption }
export function table(columns, rows, { selectable = false, selected = new Set(), onSelect, sort, onSort, caption, rowLabel = row => row.id } = {}) {
  const head = h("tr");
  const rowChecks = [];
  let all;
  function syncAll() {
    const count = rows.filter(row => selected.has(row.id)).length;
    all.checked = count > 0 && count === rows.length;
    all.indeterminate = count > 0 && count < rows.length;
  }
  if (selectable) {
    all = h("input", { type: "checkbox", "aria-label": t("selectAll"), disabled: !rows.length });
    syncAll();
    all.addEventListener("change", () => {
      for (const { row, box, tr } of rowChecks) {
        if (all.checked) selected.add(row.id);
        else selected.delete(row.id);
        box.checked = all.checked;
        tr.classList.toggle("is-selected", all.checked);
      }
      onSelect?.(selected);
    });
    head.appendChild(h("th.ad-col-check", { scope: "col" }, h("label.mu-check", all)));
  }
  for (const column of columns) {
    if (column.sortKey && onSort) {
      const active = sort?.key === column.sortKey;
      head.appendChild(h("th", { scope: "col", "aria-sort": active ? (sort.dir === "desc" ? "descending" : "ascending") : null, class: column.className || "" },
        h("button.ad-sort", { type: "button", onclick: () => onSort(column.sortKey, active && sort.dir === "asc" ? "desc" : "asc") },
          column.label, icon(active ? (sort.dir === "desc" ? "arrow_downward" : "arrow_upward") : "unfold_more"))));
    } else head.appendChild(h("th", { scope: "col", class: column.className || "" }, column.label));
  }
  const body = h("tbody", rows.map(row => {
    const tr = h("tr", { class: selectable && selected.has(row.id) ? "is-selected" : "" });
    if (selectable) {
      const box = h("input", { type: "checkbox", checked: selected.has(row.id), "aria-label": t("selectRow", { name: rowLabel(row) }) });
      rowChecks.push({ row, box, tr });
      box.addEventListener("change", () => {
        if (box.checked) selected.add(row.id);
        else selected.delete(row.id);
        tr.classList.toggle("is-selected", box.checked);
        syncAll();
        onSelect?.(selected);
      });
      tr.appendChild(h("td.ad-col-check", h("label.mu-check", box)));
    }
    for (const column of columns) {
      const value = column.render(row);
      // data-label lets narrow screens show each row as a card with its column names.
      tr.appendChild(h("td", { class: column.className || "", "data-label": typeof column.label === "string" ? column.label : null }, value === "" || value === null || value === undefined ? "—" : value));
    }
    return tr;
  }));
  return h("div.mu-table-wrap.ad-table-wrap", { tabindex: 0, role: caption ? "region" : null, "aria-label": caption },
    h("table.mu-table.ad-table", caption ? h("caption.mu-visually-hidden", caption) : null, h("thead", head), body));
}

export function pagination({ page, pageSize, total, onPage }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (pages <= 1) return h("p.mu-muted.ad-count", t("resultsCount", { count: total }));
  const numbers = [...new Set([1, page - 1, page, page + 1, pages])].filter(n => n >= 1 && n <= pages).sort((a, b) => a - b);
  const items = [];
  numbers.forEach((n, i) => {
    if (i && n - numbers[i - 1] > 1) items.push(h("span.ad-ellipsis", { "aria-hidden": "true" }, "…"));
    items.push(h("button", { type: "button", "aria-current": n === page ? "page" : null, "aria-label": t("pageNumber", { page: n }), onclick: () => onPage(n) }, formatNumber(n)));
  });
  return h("div.ad-pager",
    h("p.mu-muted.ad-count", t("resultsRange", { from: (page - 1) * pageSize + 1, to: Math.min(total, page * pageSize), total })),
    h("nav.mu-pagination", { "aria-label": t("pages") },
      h("button", { type: "button", "aria-label": t("previousPage"), disabled: page <= 1, onclick: () => onPage(page - 1) }, icon("chevron_left")),
      items,
      h("button", { type: "button", "aria-label": t("nextPage"), disabled: page >= pages, onclick: () => onPage(page + 1) }, icon("chevron_right"))));
}

export function searchBox(value, onSearch, label = t("search")) {
  const box = h("input", { type: "search", value: value || "", "aria-label": label, placeholder: label, maxlength: 40 });
  let timer = 0;
  const search = () => { if (box.isConnected) onSearch(box.value.trim()); };
  box.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(search, 300); });
  box.addEventListener("keydown", event => {
    if (event.key === "Enter" && !event.isComposing) { clearTimeout(timer); search(); }
  });
  return h("label.mu-search.ad-search", icon("search"), box);
}

export function initials(name, email) {
  const source = (name || email || "?").trim();
  const parts = source.split(/\s+/).filter(Boolean);
  return (parts.length > 1 ? parts[0][0] + parts[parts.length - 1][0] : source.slice(0, 2)).toUpperCase();
}
export const avatar = (name, email) => h("span.mu-avatar.ad-avatar", { "aria-hidden": "true" }, initials(name, email));

// Reads a file as a data URL (for the organization logo).
export function readDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

// Parameters after "?" in the hash route (#/directory/users?status=pending).
export const hashParams = () => new URLSearchParams(location.hash.split("?")[1] || "");
export function setHashParams(values) {
  const params = hashParams();
  for (const [key, value] of Object.entries(values)) (value === "" || value === null || value === undefined) ? params.delete(key) : params.set(key, String(value));
  const base = location.hash.split("?")[0] || "#/home";
  const text = params.toString();
  history.replaceState(null, "", location.pathname + location.search + base + (text ? "?" + text : ""));
}
