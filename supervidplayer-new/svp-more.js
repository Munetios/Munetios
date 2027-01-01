/*!
 * New SuperVidPlayer More menu. index.html loads it, so the More button works in the fallback top bar too.
 * Theme, SafeVideo and Country are saved by svp-settings.js and apply right away. Language reloads the page.
 * Choosing something keeps the menu open. Blocked accounts lists the accounts you blocked, and Unblock removes them.
 */
import { bindGroup, bindTopbarButton, closeAll } from "./svp-popover.js";
import { whatFailed } from "./svp-search.js";

const ui = window.MunetiosExpressive;
const API = "/api/supervidplayer";
const BLOCKED_KEY = "svp-blocked-accounts"; // signed out: { guest: [{ id, name }] }, shared with the current SuperVidPlayer
const t = (key, vars) => ui.t(key, vars);

function el(tag, className, children = []) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.append(...[].concat(children));
  return node;
}
function stored(key) {
  try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
}
async function request(path, body) {
  const response = await fetch(API + path, {
    cache: "no-store",
    signal: AbortSignal.timeout(12000),
    ...(body && { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
  });
  if (!response.ok) throw Object.assign(new Error(`${path} returned ${response.status}`), { status: response.status });
  return response.json();
}

/* ------------------------------------------------------------- choices */
const settings = window.SVPSettings;
let countries = null;

async function loadCountries() {
  if (countries) return;
  try {
    const codes = (await request("/country")).countries.filter((code) => /^[A-Z]{2}$/.test(code));
    if (codes.length) countries = codes;
  } catch { /* the browser's own list is used */ }
}

function countryNames() {
  const names = new Intl.DisplayNames([ui.locale], { type: "region", fallback: "none" });
  const letters = Array.from({ length: 26 }, (_, index) => String.fromCharCode(65 + index));
  const codes = countries || letters.flatMap((first) => letters.map((second) => first + second))
    .filter((code) => !["EU", "EZ", "UN", "ZZ", "QO"].includes(code) && names.of(code));
  return codes.map((code) => [code, names.of(code) || code]).sort((a, b) => a[1].localeCompare(b[1], ui.locale));
}

async function setLanguage(code) {
  if (!window.SVPLanguages.choose(code)) throw new Error("The language couldn't be saved in this browser");
}

export { countryNames, loadCountries, setLanguage };

// icon, name, choices, the current one, what choosing does, and a note
const GROUPS = [
  ["sun-moon", "theme", () => [["system", t("system"), "monitor"], ["light", t("light"), "sun"], ["dark", t("dark"), "moon"]], () => settings.get().theme, (value) => settings.save("theme", value)],
  ["shield-check", "svpSafeVideo", () => [["strict", t("svpSafeStrict")], ["moderate", t("svpSafeModerate")], ["off", t("svpSafeOff")]], () => settings.get().safeVideo, (value) => settings.save("safeVideo", value)],
  ["languages", "language", window.SVPLanguages.list, window.SVPLanguages.chosen, setLanguage, "svpReloadNeeded"],
  ["globe", "svpCountry", () => [["auto", t("svpCountryAuto")], ...countryNames()], () => settings.get().country, (value) => settings.save("country", value)],
];

function menuPanel(className, label) {
  const panel = el("div", `mx-menu svp-topbar-menu ${className}`);
  panel.setAttribute("role", "menu");
  panel.setAttribute("aria-label", label);
  return panel;
}

function groupPanel([, key, options, current, choose]) {
  const panel = menuPanel("svp-more-group", t(key));
  panel.append(...options().map(([value, label, icon]) => {
    const item = el("button", "mx-menu-item", [...(icon ? [ui.icon(icon)] : []), el("bdi", "", label)]);
    item.type = "button";
    item.dataset.value = value;
    item.setAttribute("role", "menuitemradio");
    item.addEventListener("click", async () => {
      try {
        await choose(value);
      } catch (error) {
        console.error("SuperVidPlayer could not save the choice", error);
        ui.toast(t("svpSavePreferenceFailed"), { type: "error" });
      }
    });
    return item;
  }));
  if (key === "svpSafeVideo") panel.append(el("p", "svp-menu-note", t("svpManagedSetting")));
  panel.dataset.choices = key;
  mark(panel, current());
  return panel;
}

// Shows the current choice, and turns off the SafeVideo levels a managed account doesn't allow
function mark(panel, chosen) {
  const safeVideo = panel.dataset.choices === "svpSafeVideo";
  for (const item of panel.querySelectorAll("[data-value]")) {
    item.setAttribute("aria-checked", String(item.dataset.value === chosen));
    if (safeVideo) item.disabled = !settings.allows(item.dataset.value);
  }
  if (safeVideo) panel.querySelector(".svp-menu-note").hidden = settings.allows("off");
}
document.addEventListener("svp-settings-change", () => {
  for (const [, key, , current] of GROUPS) { // every open copy
    for (const panel of document.querySelectorAll(`.svp-more-group[data-choices="${key}"]`)) mark(panel, current());
  }
});

function menuItem(icon, label, note, tail) {
  const text = el("span", "svp-menu-text", el("span", "", label));
  if (note) text.append(el("span", "svp-menu-sub", note));
  const item = el("button", "mx-menu-item", [ui.icon(icon), text]);
  if (tail) {
    const arrow = ui.icon(tail);
    arrow.classList.add("svp-more-arrow", "mx-icon-flip");
    item.append(arrow);
  }
  item.type = "button";
  item.setAttribute("role", "menuitem");
  return item;
}

bindTopbarButton("moreBtn", (own) => {
  const panel = menuPanel("svp-more-menu", t("more"));
  for (const group of GROUPS) {
    const [icon, key, , , , note] = group;
    const item = menuItem(icon, t(key), note && t(note), "chevron-right");
    item.dataset.group = key;
    bindGroup(item, () => own.layer, () => groupPanel(group));
    panel.append(item);
  }
  const separator = el("div", "mx-menu-sep");
  separator.setAttribute("role", "separator");
  const blocked = menuItem("user-x", t("svpBlockManage"));
  blocked.dataset.item = "blocked";
  blocked.addEventListener("click", () => {
    closeAll();
    document.getElementById("moreBtn")?.focus({ preventScroll: true }); // it goes back there when the dialog closes
    openBlocked();
  });
  panel.append(separator, blocked);
  return { panel, onOpen: () => { void settings.refresh(); void loadCountries(); } };
});

/* ------------------------------------------------------------- blocked accounts */
export const guestBlocks = () => (stored(BLOCKED_KEY)?.guest || []).filter((item) => item && typeof item.id === "string");

export async function loadBlocked() {
  try {
    return { items: (await request("/blocks")).blocks || [], guest: false };
  } catch (error) {
    if (error.status !== 401) throw error;
    return { items: guestBlocks(), guest: true };
  }
}
export async function changeBlock(guest, account, action) {
  if (!guest) await request("/blocks", { channelId: account.id, action });
  else saveGuestBlock(account, action);
  document.dispatchEvent(new CustomEvent("svp-blocked-change", { detail: { id: String(account.id), blocked: action === "block" } }));
}
function saveGuestBlock(account, action) {
  const others = guestBlocks().filter((item) => item.id !== account.id);
  localStorage.setItem(BLOCKED_KEY, JSON.stringify({ ...stored(BLOCKED_KEY), guest: action === "block" ? [account, ...others] : others }));
}

function openBlocked() {
  if (document.querySelector("#svpBlockedModal:not([hidden])")) return;
  let items = [];
  let guest = false;

  const title = el("h2", "", t("svpBlockManage"));
  title.id = "svpBlockedTitle";
  const close = el("button", "mx-icon-btn", ui.icon("x"));
  close.type = "button";
  close.setAttribute("aria-label", t("close"));
  close.setAttribute("data-mu-close", "");
  const body = el("div", "svp-blocked-body");
  const dialog = el("div", "mu-dialog liquid-glass svp-blocked-dialog", [el("div", "mu-dialog-header", [title, close]), body]);
  dialog.setAttribute("role", "dialog");
  dialog.setAttribute("aria-modal", "true");
  dialog.setAttribute("aria-labelledby", title.id);
  const modal = el("div", "mu-modal", dialog);
  modal.id = "svpBlockedModal";
  modal.hidden = true;

  function message(icon, text, action) {
    const mark = el("span", "mx-shape mx-shape-cookie", ui.icon(icon));
    mark.setAttribute("aria-hidden", "true");
    body.replaceChildren(el("div", "mx-empty", [mark, el("h3", "", text), ...(action ? [action] : [])]));
  }

  function draw() {
    if (!items.length) return message("user-check", t("svpBlockNone"));
    body.replaceChildren(el("ul", "svp-blocked-list", items.map((account) => {
      const name = account.name || account.id;
      const face = el("span", "svp-account-face", Array.from(name)[0].toUpperCase());
      face.setAttribute("aria-hidden", "true");
      const remove = el("button", "mx-btn", t("svpUnblock"));
      remove.type = "button";
      remove.setAttribute("aria-label", `${t("svpUnblock")}: ${name}`);
      remove.addEventListener("click", () => void unblock(account, remove));
      return el("li", "svp-blocked-row", [face, el("bdi", "svp-blocked-name", name), remove]);
    })));
  }

  async function unblock(account, button) {
    button.disabled = true;
    const index = items.indexOf(account);
    try {
      await changeBlock(guest, account, "unblock");
    } catch (error) {
      console.error("SuperVidPlayer could not unblock the account", error);
      button.disabled = false;
      return ui.toast(t("svpUnblockRequestFailed"), { type: "error" });
    }
    items = items.filter((item) => item !== account);
    draw();
    const buttons = body.querySelectorAll(".svp-blocked-row button");
    (buttons[Math.min(index, buttons.length - 1)] || close).focus();
    ui.toast(t("svpBlockUndone", { name: account.name || account.id }), {
      icon: "user-check",
      actions: [{ label: t("undo"), onClick: async () => {
        try {
          await changeBlock(guest, account, "block");
          items.splice(index, 0, account);
          draw();
        } catch (error) { console.error("SuperVidPlayer could not block the account", error); ui.toast(t("svpBlockRequestFailed"), { type: "error" }); }
      } }],
    });
  }

  async function load() {
    const loading = el("p", "svp-menu-note", t("loading"));
    loading.setAttribute("role", "status");
    body.replaceChildren(loading);
    try {
      ({ items, guest } = await loadBlocked());
      draw();
    } catch (error) {
      console.error("SuperVidPlayer could not load the blocked accounts", error);
      const retry = el("button", "mx-btn", t("retry"));
      retry.type = "button";
      retry.addEventListener("click", load);
      message("circle-alert", whatFailed("svpErrBlocked", error), retry);
    }
  }

  window.MunetiosUI.openModal(modal);
  void load();
}
