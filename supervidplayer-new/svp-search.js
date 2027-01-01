/*!
 * New SuperVidPlayer search bar. index.html loads it, so it works in the fallback top bar and the phone search bar too.
 * Clicking the search bar opens a wrapper under it with the search history; typing shows matching searches and
 * suggestions. Feedback puts a checkbox before each row and replaces the buttons below with a reason and details.
 * Searching saves the search and closes the wrapper. `search()` puts the search in the address (/search?q=), and bootstrap.js shows the results page for it.
 *
 * Signed in, history is on the account (/library/search-history), with its own switch. Signed out, it's in this
 * browser, in the same list the current SuperVidPlayer uses.
 */
import { closeAll, closeLayer, layout as layoutPanel, markOpener, openLayer, signOf } from "./svp-popover.js";

const ui = window.MunetiosExpressive;
const settings = window.SVPSettings;
const API = "/api/supervidplayer";
const t = (key, vars) => ui.t(key, vars);
const same = (a, b) => a.toLocaleLowerCase() === b.toLocaleLowerCase();

function el(tag, className, children = []) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.append(...[].concat(children));
  return node;
}
function textButton(className, icon, label) {
  const node = el("button", className, [ui.icon(icon), el("span", "", label)]);
  node.type = "button";
  return node;
}
export async function request(path, { method = "GET", body, signal, headers } = {}) {
  const response = await fetch(API + path, {
    method,
    cache: "no-store",
    signal: signal || AbortSignal.timeout(12000),
    headers: { ...(body && { "Content-Type": "application/json" }), ...headers },
    ...(body && { body: JSON.stringify(body) }),
  });
  if (!response.ok) {
    const { error, details } = await response.json().catch(() => ({}));
    throw Object.assign(new Error(`${path} returned ${response.status}`), { status: response.status, code: typeof error === "string" ? error : "", details });
  }
  return response.json();
}

/** Someone's channels: their own, the first one they made on top, then the ones they help with. The server's order is random. */
export async function ownChannels(options) {
  const { channels = [] } = await request("/channels", options);
  const made = (channel) => Date.parse(channel.createdAt || channel.joinedAt) || 0;
  return channels.sort((a, b) => Number(b.isOwner === true) - Number(a.isOwner === true) || made(a) - made(b));
}

/** What to do after something failed: try again, unless that can't help. */
export function advice(error) {
  const status = Number(error?.status) || 0;
  if (["QuotaExceededError", "SecurityError"].includes(error?.name)) return t("svpWhyStorage");
  const key = { 401: "svpWhySignIn", 403: "svpWhyAllowed", 404: "svpWhyGone", 409: "svpWhyChanged", 410: "svpWhyGone", 413: "svpWhyTooBig", 429: "svpWhyMany" }[status];
  return t(key || "svpTryAgain");
}
/** “Failed to load blocked accounts. Try again”. The key is an svpErr… string; others already say what to do. */
export function whatFailed(key, error, vars) {
  const what = t(key, vars);
  return key.startsWith("svpErr") ? `${what}${what.endsWith("。") ? "" : " "}${advice(error)}` : what;
}

/* ------------------------------------------------------------- history */
const GUEST_LIST = "svp-guest-history-search";
const GUEST_PAUSED = "svp-guest-history-paused";
const GUEST_CHOICE = "svp-guest-search-history"; // true or false; without it, searches follow watch history

const read = (key) => { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } };
const write = (key, value) => localStorage.setItem(key, JSON.stringify(value));
const guestList = () => {
  const list = read(GUEST_LIST);
  return (Array.isArray(list) ? list : []).filter((item) => typeof item?.query === "string")
    .sort((a, b) => String(b.searchedAt).localeCompare(String(a.searchedAt)));
};
function guestEnabled() {
  const choice = read(GUEST_CHOICE);
  if (typeof choice === "boolean") return choice;
  return read(GUEST_PAUSED) !== true; // on until someone turns the watch history off
}

let searches = null; // [{ query, searchedAt }], newest first; null until loaded
let enabled = false;
let failed = false;
let problem = null; // why it could not load the last time

async function loadHistory() {
  await settings.ready;
  try {
    await settings.sure();
    if (settings.signedIn()) {
      const data = await request("/library/search-history");
      searches = data.searches;
      enabled = data.enabled === true;
    } else {
      searches = guestList();
      enabled = guestEnabled();
    }
    failed = false;
    problem = null;
  } catch (error) {
    console.error("SuperVidPlayer could not load the search history", error);
    problem = error;
    failed = searches === null; // an older list stays
  }
}
async function saveSearch(query) {
  await settings.ready;
  const entry = { query, searchedAt: new Date().toISOString() };
  try {
    if (settings.signedIn()) {
      if (!(await request("/library/search-history", { method: "POST", body: { query } })).saved) return;
    } else {
      if (!guestEnabled()) return;
      write(GUEST_LIST, [entry, ...guestList().filter((item) => !same(item.query, query))]);
    }
    if (searches) searches = [entry, ...searches.filter((item) => !same(item.query, query))];
  } catch { /* history is optional: searching still works */ }
}
async function removeSearch(query) {
  if (settings.signedIn()) await request(`/search/history?${new URLSearchParams({ q: query })}`, { method: "DELETE" });
  else write(GUEST_LIST, guestList().filter((item) => item.query !== query));
}
async function clearSearches() {
  if (settings.signedIn()) await request("/search/history", { method: "DELETE" });
  else write(GUEST_LIST, []);
  searches = [];
}
async function setEnabled(value) {
  if (settings.signedIn()) await request("/library/search-history", { method: "PATCH", body: { enabled: value } });
  else write(GUEST_CHOICE, value);
  enabled = value;
}

/** For the History page. */
export const searchHistory = Object.freeze({
  load: loadHistory,
  list: () => searches || [],
  enabled: () => enabled,
  /** Was it loaded, even if it couldn't be asked for again? */
  known: () => searches !== null,
  /** The error, if it could not load. */
  failed: () => problem,
  async remove(query) {
    await removeSearch(query);
    searches = (searches || []).filter((item) => item.query !== query);
  },
  clear: clearSearches,
  setEnabled,
});

/* ------------------------------------------------------------- suggestions */
const found = new Map(); // query -> [{ text, type }]
async function loadSuggestions(query, signal) {
  if (!found.has(query)) {
    const params = settings.apply(new URLSearchParams({ q: query }));
    const { items } = await request(`/search/suggest?${params}`, { signal });
    found.set(query, items.filter((item) => typeof item?.text === "string"));
  }
  return found.get(query);
}
document.addEventListener("svp-preferences-change", () => found.clear());

/* ------------------------------------------------------------- searching */
const boxOf = (node) => node?.closest?.("#searchBox, #mobileSearchBox");
const inputOf = (box) => box?.querySelector("input");
const visibleBox = () => ["searchBox", "mobileSearchBox"].map((id) => document.getElementById(id)).find((box) => box?.offsetWidth);

const searched = () => (window.SVPPages.page() === "search" ? new URLSearchParams(location.search).get("q").trim() : "");
const asking = () => new URLSearchParams(location.search).get("ask") === "1";
/** Searches for something. `ask` also finds the moments in videos that answer it. */
export function search(query, box = visibleBox(), ask = false) {
  const text = query.trim().slice(0, 200); // the server keeps this much
  if (!text) return;
  const input = inputOf(box);
  if (input && input.value !== query) {
    input.value = query;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  }
  closeSuggestions();
  if (matchMedia("(pointer: coarse)").matches) input?.blur(); // puts the keyboard away, so the results show
  void saveSearch(text);
  window.SVPPages.go(text === searched() && ask === asking() ? location.pathname + location.search : window.SVPPages.search({ q: text, ...(ask && { ask: "1" }) }));
}
/* Signed in, the search boxes also ask Munetios AI. When the account can't be reached anymore, or its session ended, Ask stays until
   someone goes to another page, and the boxes still say so after that. Signed out, they only search. */
const mixed = () => document.documentElement.hasAttribute("data-svp-test-mix"); // an internal test, see svp-test-mix.js
let asks = false; // Ask shows, and nobody went anywhere since
const canAsk = () => settings.signedIn() && (settings.reachable() || asks) && !mixed();
export function showAsk() {
  asks = canAsk();
  for (const id of ["searchBox", "mobileSearchBox"]) {
    const box = document.getElementById(id);
    const input = inputOf(box);
    if (!input) continue;
    const key = settings.remembered() || settings.invalid() || mixed() ? "svpSearchOrAsk" : "searchIn";
    if (input.dataset.mxI18nPlaceholder !== key) {
      input.dataset.mxI18nPlaceholder = input.dataset.mxI18nLabel = key;
      ui.translate(box);
    }
    box.querySelector("[data-svp-ask]").hidden = !canAsk();
  }
}
function ask(box) {
  const input = inputOf(box);
  if (!input.value.trim()) return input.focus();
  search(input.value, box, true);
}
showAsk();
document.addEventListener("svp-settings-change", showAsk);
document.addEventListener("svp-component-ready", showAsk); // the full top bar takes the place of the first one
function leftPage() {
  if (settings.reachable() && !window.SVPPages.failing()) return;
  asks = false;
  for (const button of document.querySelectorAll("[data-svp-ask]")) button.hidden = true;
}
document.addEventListener("svp-route-change", leftPage);
addEventListener("popstate", leftPage);

// The search boxes say what the page is about
function showSearched() {
  for (const id of ["searchBox", "mobileSearchBox"]) {
    const input = inputOf(document.getElementById(id));
    if (!input || input.value === searched()) continue;
    input.value = searched();
    input.dispatchEvent(new Event("input", { bubbles: true }));
  }
}
if (searched()) showSearched();
addEventListener("popstate", () => { closeSuggestions(); showSearched(); });
document.addEventListener("svp-route-change", showSearched);

/* ------------------------------------------------------------- the wrapper */
const ICONS = { history: "history", video: "clapperboard", channel: "at-sign", common: "search" };
let view = null; // the open one
export const closeSuggestions = (returnFocus) => { if (view) closeLayer(view.layer, returnFocus); };

export function timeAgo(value) {
  const seconds = Math.round((new Date(value) - Date.now()) / 1000);
  if (!Number.isFinite(seconds)) return "";
  const format = new Intl.RelativeTimeFormat(ui.locale, { numeric: "auto" });
  for (const [unit, size] of [["year", 31536000], ["month", 2592000], ["week", 604800], ["day", 86400], ["hour", 3600], ["minute", 60]]) {
    if (Math.abs(seconds) >= size) return format.format(Math.round(seconds / size), unit);
  }
  return format.format(0, "second");
}

// What was typed is muted, so what each suggestion adds stands out
function label(text, typed) {
  const node = el("bdi", "svp-search-text");
  node.dir = "auto";
  const at = typed ? text.toLocaleLowerCase().indexOf(typed.toLocaleLowerCase()) : -1;
  if (at < 0) node.append(text);
  else node.append(text.slice(0, at), el("span", "svp-search-typed", text.slice(at, at + typed.length)), text.slice(at + typed.length));
  return node;
}

const REASONS = ["Offensive", "Sexual", "Violent", "Dangerous", "Misleading", "Irrelevant", "Spam", "Other"];

// What replaces the buttons at the bottom while someone gives feedback
function feedbackForm({ chosen, items, query, close }) {
  const title = el("h2", "svp-search-title", t("svpSuggestFeedback"));
  const closeButton = el("button", "mx-icon-btn", ui.icon("x"));
  closeButton.type = "button";
  closeButton.dataset.action = "close-feedback";
  closeButton.setAttribute("aria-label", t("close"));
  closeButton.addEventListener("click", close);

  const why = el("h3", "", t("svpSuggestFeedbackReason"));
  why.id = "svpFeedbackReason";
  const reasons = REASONS.map((name) => {
    const check = ui.icon("check");
    check.classList.add("mx-chip-check");
    const chip = el("button", "mx-chip", [check, el("span", "", t(`svpSuggestReason${name}`))]);
    chip.type = "button";
    chip.value = name.toLowerCase();
    chip.setAttribute("aria-pressed", "false");
    return chip;
  });
  const group = el("div", "svp-feedback-chips", reasons);
  group.dataset.select = "single";
  group.setAttribute("role", "group");
  group.setAttribute("aria-labelledby", why.id);

  const details = el("textarea");
  details.rows = 2;
  details.dir = "auto";
  details.placeholder = " ";
  const field = el("label", "mx-field", el("span", "mx-field-box", el("span", "mx-field-control", [details, el("span", "mx-field-label", t("svpSuggestFeedbackDetails"))])));
  const error = el("p", "svp-feedback-error");
  error.setAttribute("role", "alert");
  const send = textButton("mx-btn mx-btn-filled", "send", t("svpSuggestFeedbackSubmit"));
  send.dataset.action = "submit-feedback";
  const form = el("section", "svp-feedback", [el("div", "svp-feedback-header", [title, closeButton]), why, group, field, el("div", "svp-feedback-actions", [error, send])]);
  form.setAttribute("aria-label", t("svpSuggestFeedbackTitle"));
  form.addEventListener("click", (event) => { if (event.target.closest(".mx-chip")) error.textContent = ""; });

  send.addEventListener("click", async () => {
    const reason = reasons.find((chip) => chip.getAttribute("aria-pressed") === "true")?.value;
    const missing = items().length && !chosen.size ? "svpSuggestFeedbackNeedSuggestion" : !reason ? "svpSuggestFeedbackNeedReason" : "";
    if (missing) {
      error.textContent = t(missing);
      (missing.endsWith("Reason") ? reasons[0] : items()[0]).focus();
      return;
    }
    send.disabled = true;
    const text = details.value.trim();
    try {
      if (chosen.size) await request("/search/suggest/feedback", { method: "POST", body: { query, suggestions: [...chosen], reason, details: text, locale: ui.locale } });
      else await request("/feedback", { method: "POST", body: { feedbackType: "search", explanation: text ? `${reason}: ${text}` : reason, pageUrl: location.origin + location.pathname } });
      ui.toast(t("svpSuggestFeedbackThanks"), { type: "success", icon: "check" });
      close();
    } catch (problem) {
      console.error("SuperVidPlayer could not send the feedback", problem);
      error.textContent = t("svpSuggestFeedbackFailed");
      send.disabled = false;
    }
  });
  return { form, clearError: () => { error.textContent = ""; } };
}

function openSuggestions(box) {
  if (view) return;
  const input = inputOf(box);
  if (!input) return;
  document.dispatchEvent(new Event("svp-search-open")); // voice search listens in the same place

  const title = el("h2", "svp-search-title");
  const note = el("span", "svp-search-note");
  const header = el("div", "svp-search-header", [title, note]);
  const body = el("div", "svp-search-body");
  const feedback = textButton("mx-btn", "message-square-text", t("svpSuggestFeedback"));
  feedback.dataset.action = "feedback";
  const power = textButton("mx-btn", "power", "");
  power.dataset.action = "history";
  const footer = el("div", "svp-search-footer", [feedback, power]);
  const panel = el("div", "svp-popover svp-search-panel", [header, body, footer]);
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-label", t("svpSearchSuggestions"));

  let choosing = null; // while giving feedback: { chosen, form, clearError }
  let query = "";
  let timer = 0;
  let pending = null;

  // Giving feedback: the row picks what it's about instead of searching
  function choiceRow(item, index) {
    const { chosen, clearError } = choosing;
    const box = el("span", "svp-search-check", ui.icon("check"));
    const go = el("button", "svp-search-go", [box, label(item.text, query)]);
    go.type = "button";
    go.setAttribute("role", "checkbox");
    go.setAttribute("aria-checked", String(chosen.has(item.text)));
    go.addEventListener("click", () => {
      if (!chosen.delete(item.text)) chosen.add(item.text);
      go.setAttribute("aria-checked", String(chosen.has(item.text)));
      clearError();
    });
    const node = el("li", "svp-search-row", go);
    node.style.setProperty("--row", Math.min(index, 10));
    return node;
  }

  function row(item, index) {
    if (choosing) return choiceRow(item, index);
    const go = el("button", "svp-search-go", [ui.icon(ICONS[item.type] || "search"), label(item.text, query)]);
    go.type = "button";
    if (item.at) go.append(el("span", "svp-search-when", timeAgo(item.at)));
    go.addEventListener("click", () => {
      search(item.text, box);
      if (matchMedia("(pointer: fine)").matches) input.focus({ preventScroll: true });
    });
    const node = el("li", "svp-search-row", go);
    node.style.setProperty("--row", Math.min(index, 10)); // later ones appear together
    if (item.type === "history") {
      const remove = el("button", "mx-icon-btn svp-search-remove", ui.icon("x"));
      remove.type = "button";
      remove.setAttribute("aria-label", t("svpSearchRemove", { name: item.text }));
      remove.addEventListener("click", () => void removeRow(item, node));
      node.append(remove);
    }
    return node;
  }

  async function removeRow(item, node) {
    const at = searches.findIndex((entry) => entry.query === item.text);
    if (at < 0) return;
    const [entry] = searches.splice(at, 1);
    const next = node.nextElementSibling || node.previousElementSibling;
    (next?.querySelector(".svp-search-remove") || input).focus({ preventScroll: true });
    node.classList.add("is-leaving");
    const gone = window.SVPSettings.calm() ? null : new Promise((done) => setTimeout(done, 220));
    try {
      await removeSearch(entry.query);
      await gone;
      node.remove();
      if (view?.panel === panel && !body.querySelector(".svp-search-row")) draw();
    } catch (error) {
      console.error("SuperVidPlayer could not remove the search", error);
      searches.splice(at, 0, entry);
      node.classList.remove("is-leaving");
      ui.toast(t("svpSearchHistoryFailed"), { type: "error" });
    }
  }

  function message(icon, heading, text, action) {
    const mark = el("span", "mx-shape mx-shape-cookie", ui.icon(icon));
    mark.setAttribute("aria-hidden", "true");
    body.replaceChildren(el("div", "svp-search-message", [mark, el("div", "", [el("h3", "", heading), ...(text ? [el("p", "", text)] : [])]), ...(action ? [action] : [])]));
  }

  /** Words anyone could mean, without asking the server. */
  const general = () => [query, ...["music", "live", "shorts", "gaming", "news", "podcasts", "learning"].map((key) => `${query} ${t(key).toLocaleLowerCase(ui.locale)}`)].map((text) => ({ text, type: "common" }));
  function drawMixed() {
    header.hidden = true;
    if (!query) return message("history", t("svpSearchEmpty"), t("svpSearchEmptyBody"));
    const list = el("ul", "svp-search-list", general().map(row));
    list.setAttribute("aria-label", t("svpSearchSuggestions"));
    body.replaceChildren(list);
  }

  function draw() {
    if (mixed()) return drawMixed();
    const loaded = searches !== null;
    header.hidden = Boolean(query);
    title.textContent = t("svpSearchHistory");
    note.textContent = loaded && !enabled && searches.length ? t("svpSearchOffShort") : "";
    power.hidden = !loaded;
    power.querySelector(":scope > span:not([class])").textContent = t(enabled ? "svpSearchTurnOff" : "svpSearchTurnOn");
    const past = (searches || []).filter((item) => !query || item.query.toLocaleLowerCase().includes(query.toLocaleLowerCase()))
      .map((item) => ({ text: item.query, type: "history", at: item.searchedAt }));
    const shown = query ? (found.get(query) || []).filter((item) => !past.some((other) => same(other.text, item.text))) : [];
    const items = [...past, ...shown];
    if (query && !items.length && !choosing) items.push({ text: query, type: "common" }); // what was typed can always be searched
    if (items.length) {
      const list = el("ul", "svp-search-list", items.map(row));
      list.setAttribute("aria-label", t(query ? "svpSearchSuggestions" : "svpSearchHistory"));
      body.replaceChildren(list);
    } else if (failed) {
      const retry = textButton("mx-btn", "refresh-cw", t("retry"));
      retry.addEventListener("click", () => { input.focus({ preventScroll: true }); void refresh(); });
      message("circle-alert", t("svpSearchLoadFailed"), "", retry);
    } else if (!loaded) {
      body.replaceChildren(el("div", "svp-search-loading", Array.from({ length: 4 }, () => el("span", "mx-skeleton"))));
    } else if (enabled) message("history", t("svpSearchEmpty"), t("svpSearchEmptyBody"));
    else message("power", t("svpSearchOff"), t("svpSearchOffHint"));
  }

  async function refresh() {
    failed = false;
    draw();
    await loadHistory();
    if (view?.panel === panel && !panel.querySelector(".is-leaving")) keepFocus(draw);
  }
  // Drawing the list again must not drop the keyboard's place
  function keepFocus(work) {
    const rows = () => [...body.querySelectorAll("button")];
    const at = rows().indexOf(document.activeElement);
    work();
    if (at >= 0) (rows()[at] || input).focus({ preventScroll: true });
  }

  function update() {
    const next = input.value.trim();
    if (next === query) return;
    query = next;
    endFeedback(); // it was about the rows before
    clearTimeout(timer);
    pending?.abort();
    if (!query || found.has(query) || mixed()) return draw();
    timer = setTimeout(async () => {
      const mine = pending = new AbortController();
      const asked = query;
      try { await loadSuggestions(asked, mine.signal); } catch { /* the history and what was typed are still there */ }
      if (view?.panel === panel && query === asked && pending === mine) keepFocus(draw);
    }, 120);
    // Until they arrive, the rows on screen that still match stay, so the list never blinks
    const known = [...found.keys()].filter((key) => query.startsWith(key)).sort((a, b) => b.length - a.length)[0];
    if (known) {
      const early = found.get(known).filter((item) => item.text.toLocaleLowerCase().includes(query.toLocaleLowerCase()));
      found.set(query, early);
      draw();
      found.delete(query);
    } else draw();
  }

  function endFeedback() {
    if (!choosing) return;
    const inside = panel.contains(document.activeElement);
    choosing.form.replaceWith(footer);
    choosing = null;
    panel.classList.remove("is-feedback");
    draw();
    layoutPanel();
    if (inside) feedback.focus({ preventScroll: true });
  }
  feedback.addEventListener("click", () => {
    const chosen = new Set();
    const items = () => [...body.querySelectorAll(".svp-search-go")];
    choosing = { chosen, ...feedbackForm({ chosen, items, query, close: endFeedback }) };
    panel.classList.add("is-feedback");
    footer.replaceWith(choosing.form);
    draw();
    layoutPanel();
    (items()[0] || choosing.form.querySelector(".mx-chip")).focus({ preventScroll: true });
  });
  power.addEventListener("click", () => {
    if (enabled) return confirmOff(input);
    void turnOn();
  });

  // The arrow keys go through the rows, and typing goes back to the search box
  panel.addEventListener("keydown", (event) => {
    if (event.isComposing || event.ctrlKey || event.metaKey || event.altKey || event.target.closest(".svp-feedback")) return;
    const rows = [...body.querySelectorAll(".svp-search-row:not(.is-leaving)")];
    const current = event.target.closest(".svp-search-row");
    const at = rows.indexOf(current);
    const forward = getComputedStyle(panel).direction === "rtl" ? "ArrowLeft" : "ArrowRight";
    const back = forward === "ArrowLeft" ? "ArrowRight" : "ArrowLeft";
    let to = null;
    if (event.key === "ArrowDown") to = current ? rows[at + 1]?.firstChild || (choosing ? choosing.form.querySelector(".mx-chip") : feedback) : null;
    else if (event.key === "ArrowUp") to = current ? rows[at - 1]?.firstChild || input : rows.at(-1)?.firstChild || input;
    else if (event.key === forward) to = current ? current.querySelector(".svp-search-remove") : event.target === feedback && !power.hidden ? power : null;
    else if (event.key === back) to = current ? current.firstChild : event.target === power ? feedback : null;
    else if (event.key === "Delete" && current) current.querySelector(".svp-search-remove")?.click();
    else if (event.key === "Tab" && event.shiftKey && event.target === panel.querySelector("button:not([hidden])")) to = input;
    else if (event.key.length === 1 && event.key !== " " && !choosing) return input.focus(); // the letter lands in the box
    else return;
    event.preventDefault();
    to?.focus();
    to?.scrollIntoView({ block: "nearest" });
  });

  input.setAttribute("role", "combobox");
  input.setAttribute("aria-haspopup", "dialog");
  box.setAttribute("data-mx-search-keep-open", ""); // the wrapper is outside the phone search bar
  view = { box, panel, update, redraw: () => keepFocus(draw), layer: null };
  query = input.value.trim();
  draw();
  view.layer = openLayer({
    anchor: () => inputOf(document.getElementById(box.id)),
    under: () => document.getElementById(box.id),
    panel,
    onClose() {
      view = null;
      clearTimeout(timer);
      pending?.abort();
      document.getElementById(box.id)?.removeAttribute("data-mx-search-keep-open");
    },
  });
  if (query && !found.has(query)) { query = ""; update(); }
  void refresh();
}

/* ------------------------------------------------------------- turning it off */
window.MunetiosUI.keepOverlays(); // closed dialogs stay in the page, hidden
/**
 * With `keep`, the one from before opens again if it says the same. Only for dialogs whose words say everything they act on:
 * "Delete post?" reads the same for every post. `keep` can also be a text that says what it's for, when part of it changes.
 * What comes back is the dialog that opened.
 */
export function openDialog(id, icon, heading, content, actions, returnTo, { keep = false } = {}) {
  closeAll();
  if (returnTo?.isConnected && returnTo.offsetWidth) returnTo.focus({ preventScroll: true }); // it goes back there when the dialog closes
  const mark = el("span", "mx-shape mx-shape-cookie", ui.icon(icon));
  mark.setAttribute("aria-hidden", "true");
  const title = el("h2", "", heading);
  title.id = `${id}Title`;
  const cancel = el("button", "mx-btn", t(actions.length ? "svpCancel" : "close"));
  cancel.type = "button";
  cancel.setAttribute("data-mu-close", "");
  const dialog = el("div", "mu-dialog liquid-glass svp-search-dialog", [el("div", "svp-search-hero", [mark, title]), ...content, el("div", "mu-dialog-actions", [cancel, ...actions])]);
  dialog.setAttribute("role", "dialog");
  dialog.setAttribute("aria-modal", "true");
  dialog.setAttribute("aria-labelledby", title.id);
  const sign = keep === true ? signOf(dialog) : keep && `${ui.locale} ${keep}`;
  const before = keep && document.getElementById(id);
  if (before?.hidden && before.svpSign === sign) {
    window.MunetiosUI.openModal(before);
    return before;
  }
  const modal = el("div", "mu-modal", dialog);
  modal.id = id;
  modal.svpSign = sign;
  modal.hidden = true;
  window.MunetiosUI.openModal(modal);
  return modal;
}

async function changeEnabled(value) {
  try {
    await setEnabled(value);
    return true;
  } catch (error) {
    console.error("SuperVidPlayer could not change the search history setting", error);
    ui.toast(t("svpSearchHistoryFailed"), { type: "error" });
    return false;
  }
}

async function turnOn() {
  if (!(await changeEnabled(true))) return;
  ui.toast(t("svpSearchOnToast"), { icon: "history" });
  view?.redraw();
}

function confirmOff(input) {
  const box = el("input");
  box.type = "checkbox";
  const also = el("label", "mx-check", [box, el("span", "", t("svpSearchAlsoRemove"))]);
  const turnOff = textButton("mx-btn mx-btn-filled", "power", t("svpSearchTurnOffConfirm"));
  const modal = openDialog("svpSearchOffModal", "history", t("svpSearchOffTitle"),
    [el("p", "svp-search-explain", t("svpSearchOffBody")), ...(searches?.length ? [also] : [])], [turnOff], input);
  turnOff.addEventListener("click", async () => {
    turnOff.disabled = true;
    const clear = box.checked;
    if (!(await changeEnabled(false))) { turnOff.disabled = false; return; }
    window.MunetiosUI.closeModal(modal);
    if (clear) {
      try { await clearSearches(); } catch (error) {
        console.error("SuperVidPlayer could not remove the saved searches", error);
        return ui.toast(t("svpSearchHistoryFailed"), { type: "error" });
      }
    }
    ui.toast(t("svpSearchOffToast"), {
      icon: "power",
      actions: clear ? [] : [{ label: t("undo"), onClick: () => void turnOn() }],
    });
  });
}

/* ------------------------------------------------------------- the search bars */
markOpener("searchBox");
markOpener("mobileSearchBox");

document.addEventListener("click", (event) => {
  const box = boxOf(event.target);
  if (!box) return;
  const button = event.target.closest("button");
  if (!button) {
    const input = inputOf(box);
    if (event.isTrusted && event.target !== input) input.focus(); // the space around the text belongs to it too
    if (view && view.box !== box) closeSuggestions();
    return openSuggestions(box);
  }
  if (button.id === "searchBtn") search(inputOf(box).value, box);
  else if (button.matches("[data-svp-ask]") && canAsk()) ask(box);
});
document.addEventListener("input", (event) => {
  const box = boxOf(event.target);
  if (!box) return;
  if (!view && event.isTrusted) openSuggestions(box);
  else if (view?.box === box) view.update();
});
document.addEventListener("keydown", (event) => {
  const box = boxOf(event.target);
  if (!box || event.isComposing || event.target !== inputOf(box)) return;
  if (event.key === "Enter") {
    event.preventDefault();
    if ((event.ctrlKey || event.metaKey) && canAsk()) ask(box);
    else search(event.target.value, box);
  } else if (event.key === "ArrowDown") {
    event.preventDefault();
    if (!view) openSuggestions(box);
    else view.panel.querySelector(".svp-search-go, .svp-search-body button, .svp-search-footer button")?.focus();
  } else if (event.key === "Tab" && !event.shiftKey && view) {
    event.preventDefault();
    view.panel.querySelector("button:not([hidden])")?.focus();
  }
});
document.addEventListener("mx-search-open", (event) => { if (boxOf(event.target)) openSuggestions(boxOf(event.target)); });
document.addEventListener("mx-search-close", () => closeSuggestions());
document.addEventListener("svp-voice-open", () => closeSuggestions());
document.addEventListener("svp-voice-result", (event) => search(event.detail.query));
matchMedia("(width < 768px)").addEventListener("change", () => closeSuggestions()); // the other search bar takes over
addEventListener("pagehide", () => closeSuggestions());
addEventListener("storage", (event) => {
  if (![GUEST_LIST, GUEST_CHOICE, GUEST_PAUSED].includes(event.key) || settings.signedIn()) return;
  searches = guestList(); // changed in another tab
  enabled = guestEnabled();
});
