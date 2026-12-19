// Command palette (Ctrl+K, ⌘K, or /): jump to any console page, a quick action, a person, or a group.
// Pages and actions come from the navigation the administrator can use; people and groups are searched live with the
// administrator's own permissions, so the palette never shows anything the console itself wouldn't.
import { t } from "./i18n.js";
import { orgApi, query } from "./api.js";
import { h, icon, clear } from "./ui.js";

let dialogEl = null;
let input = null;
let list = null;
let status = null;
let options = [];
let active = -1;
let searchToken = 0;
let timer = 0;
let source = { ctx: null, pages: () => [], actions: () => [] };

const normalize = text => String(text || "").toLocaleLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");

function build() {
  input = h("input", {
    type: "search", autocomplete: "off", spellcheck: "false", role: "combobox", "aria-expanded": "true", "aria-controls": "adPaletteList",
    "aria-autocomplete": "list", "aria-label": t("commandPlaceholder"), placeholder: t("commandPlaceholder"),
  });
  list = h("div.mu-palette-list", { id: "adPaletteList", role: "listbox", "aria-label": t("commandPalette") });
  status = h("p.mu-visually-hidden", { role: "status", "aria-live": "polite" });
  dialogEl = h("dialog.ad-palette-dialog", { "aria-label": t("commandPalette") },
    h("div.mu-palette.liquid-glass.ad-palette", h("label.mu-search", icon("search"), input), list, status));
  // Handled here rather than by the shared palette behavior, because results load as you type.
  input.addEventListener("input", event => { event.stopPropagation(); refresh(); });
  input.addEventListener("keydown", event => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      event.stopPropagation();
      if (!options.length) return;
      select((active + (event.key === "ArrowDown" ? 1 : -1) + options.length) % options.length);
    } else if (event.key === "Enter") {
      event.preventDefault();
      if (options[active]) go(options[active].href);
    }
  });
  dialogEl.addEventListener("click", event => {
    if (event.target === dialogEl) { dialogEl.close(); return; }
    const option = event.target.closest(".mu-palette-item");
    if (option) go(option.dataset.href);
  });
  dialogEl.addEventListener("close", () => { searchToken++; clearTimeout(timer); });
  document.body.appendChild(dialogEl);
}

function select(index) {
  active = index;
  options.forEach((option, i) => option.el.setAttribute("aria-selected", String(i === index)));
  const current = options[index];
  if (current) {
    input.setAttribute("aria-activedescendant", current.el.id);
    current.el.scrollIntoView({ block: "nearest" });
  } else input.removeAttribute("aria-activedescendant");
}

function go(href) {
  dialogEl.close();
  if (!href) return;
  if (location.hash === href) window.dispatchEvent(new HashChangeEvent("hashchange"));
  else location.hash = href;
}

function render(groups, searching = false) {
  options = [];
  const nodes = [];
  for (const [title, items] of groups) {
    if (!items.length) continue;
    nodes.push(h("div.ad-palette-group", { role: "presentation" }, title));
    for (const item of items) {
      const el = h("div.mu-palette-item", { id: "adPaletteOption" + options.length, role: "option", "aria-selected": "false", "data-href": item.href },
        icon(item.icon), h("span.mu-palette-label", item.label), item.hint ? h("span.mu-palette-hint", item.hint) : null);
      options.push({ el, href: item.href });
      nodes.push(el);
    }
  }
  if (!options.length) nodes.push(h("p.ad-palette-empty", searching ? t("commandSearching") : t("commandNoResults")));
  clear(list, nodes);
  select(options.length ? 0 : -1);
  status.textContent = searching ? t("commandSearching") : options.length ? t("resultsCount", { count: options.length }) : t("commandNoResults");
}

function localMatches(q) {
  const match = item => !q || normalize(item.label + " " + (item.hint || "")).includes(q);
  return [[t("commandActions"), source.actions().filter(match).slice(0, q ? 6 : 4)], [t("commandPages"), source.pages().filter(match).slice(0, q ? 12 : 8)]];
}

function refresh() {
  const raw = input.value.trim();
  const q = normalize(raw);
  const local = localMatches(q);
  const ctx = source.ctx;
  const canPeople = ctx.can("users.read");
  const canGroups = ctx.can("groups.read");
  clearTimeout(timer);
  const token = ++searchToken;
  if (raw.length < 2 || (!canPeople && !canGroups)) { render(local); return; }
  render(local, true);
  timer = setTimeout(async () => {
    const [people, groups] = await Promise.all([
      canPeople ? orgApi(ctx.org.id, "/users" + query({ q: raw.slice(0, 40), pageSize: 6 })).then(data => data.users).catch(() => []) : [],
      canGroups ? orgApi(ctx.org.id, "/groups" + query({ q: raw.slice(0, 40) })).then(data => data.groups.slice(0, 6)).catch(() => []) : [],
    ]);
    if (token !== searchToken || !dialogEl.open) return;
    render([
      ...local,
      [t("commandPeople"), people.map(user => ({ icon: user.kind === "managed" ? "badge" : "person", label: user.displayName || user.email, hint: user.displayName ? user.email : "", href: `#/directory/users/${encodeURIComponent(user.id)}` }))],
      [t("commandGroups"), groups.map(group => ({ icon: "group", label: group.name, hint: group.email || "", href: `#/directory/groups/${encodeURIComponent(group.id)}` }))],
    ]);
  }, 200);
}

export function openPalette() {
  if (!source.ctx?.org) return;
  if (!dialogEl) build();
  if (dialogEl.open) { input.select(); return; }
  input.value = "";
  dialogEl.showModal();
  input.focus();
  refresh();
}

// pages() and actions() return [{ icon, label, hint, href }] the administrator may open.
export function initPalette(ctx, { pages, actions }) {
  source = { ctx, pages, actions };
  document.addEventListener("keydown", event => {
    if (!ctx.org) return;
    const typing = event.target.closest?.("input, textarea, select, [contenteditable='true'], [contenteditable='']");
    if ((event.key === "k" || event.key === "K") && (event.ctrlKey || event.metaKey) && !event.altKey) {
      event.preventDefault();
      openPalette();
    } else if (event.key === "/" && !typing && !event.ctrlKey && !event.metaKey && !event.altKey && !document.querySelector("dialog[open]")) {
      event.preventDefault();
      openPalette();
    }
  });
}
