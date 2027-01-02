/*!
 * New SuperVidPlayer History (/history): what someone watched and searched for, by day. bootstrap.js loads it with
 * components/history.html.
 *
 *   /history                 everything watched, newest first, with Continue watching above it
 *   /history?show=videos     just videos, or shorts
 *   /history?show=searches   the search history
 *   /history?q=              only what matches (also with &show=)
 *
 * Signed in, it's the account's history. Signed out, it's the one in this browser (see svp-measure.js), and only the
 * videos' details come from the server.
 */
import { bones, isShort, link, note, retryButton, row, shape } from "./svp-explore.js";
import { voter } from "./svp-comments.js";
import { guestKeeps, guestWatch, keepsGuest, removeGuestWatch } from "./svp-measure.js";
import { bindTopbarButton } from "./svp-popover.js";
import { request, search, searchHistory, whatFailed } from "./svp-search.js";
import { badge, blocksReady, bone, clock, confirm, count, el, field, goes, iconButton, own, rail, shown, takeAway, textButton, videoCard } from "./svp-videos.js";

const ui = window.MunetiosExpressive;
const settings = window.SVPSettings;
const pages = window.SVPPages;
const t = (key, vars) => ui.t(key, vars);

const SHOWS = { all: ["layout-grid", "svpAll"], videos: ["clapperboard", "svpVideos"], shorts: ["zap", "shorts"], searches: ["search", "svpHistSearchTab"] };
const PAGE = 30; // how many load at a time

/* ------------------------------------------------------------- the address */
const isOpen = () => pages.page() === "history";
function readAddress() {
  const params = new URLSearchParams(location.search);
  const show = params.get("show") || "";
  return { show: Object.hasOwn(SHOWS, show) ? show : "all", q: (params.get("q") || "").trim() };
}
const addressOf = ({ show, q }) => pages.history({ ...(show !== "all" && { show }), ...(q && { q }) });

/* ------------------------------------------------------------- what was watched */
const plain = (text) => String(text || "").normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase(ui.locale);
const wait = (life, time = 60000) => AbortSignal.any([life.signal, AbortSignal.timeout(time)]);
let watching = null; // is watch history on? null until it's known

/** One video of a signed-out history, with where it stopped. A video that's gone still has its place. */
async function guestVideo(entry, life) {
  let video;
  try {
    const params = settings.apply(new URLSearchParams({ video: entry.id }));
    ({ video } = await request(`/watch?${params}`, { headers: voter(), signal: wait(life) }));
  } catch (error) {
    if (!(error.status >= 400 && error.status < 500) || error.status === 429) throw error;
    return { id: entry.id, unavailable: true, watchedAt: entry.watchedAt };
  }
  return { ...video, watchedAt: entry.watchedAt, playbackProgress: { positionSeconds: Number(entry.position) || 0 } };
}
export async function guestVideos(entries, life) {
  const found = [];
  for (let at = 0; at < entries.length; at += 8) found.push(...await Promise.all(entries.slice(at, at + 8).map((entry) => guestVideo(entry, life)))); // a few at a time
  return found;
}
/** The watch history, loaded a page at a time. All, Videos and Shorts show parts of the same one. */
function makeSource(q) {
  const source = { q, life: new AbortController(), items: [], known: new Set(), next: 0, total: null, removed: 0, loading: null };
  let entries = null; // signed out
  async function load() {
    await Promise.all([settings.sure(), blocksReady()]);
    let found;
    let next = null;
    if (settings.signedIn()) {
      const before = source.removed;
      const params = settings.apply(new URLSearchParams({ size: PAGE, offset: source.next, ...(q && { q }) }));
      const data = await request(`/library/history?${params}`, { signal: wait(source.life) });
      found = data.videos || [];
      // Videos removed while it loaded moved the rest up. One that comes twice is skipped below.
      if (Number.isFinite(data.nextOffset)) next = Math.max(0, data.nextOffset - (source.removed - before));
      source.total = Math.max(0, (Number(data.total) || 0) - (source.removed - before));
      watching = data.settings?.saveHistory !== false && data.settings?.paused !== true;
    } else {
      entries ||= guestWatch().sort((a, b) => String(b.watchedAt).localeCompare(String(a.watchedAt)));
      const to = q ? entries.length : source.next + PAGE;
      found = await guestVideos(entries.slice(source.next, to), source.life);
      if (q) found = found.filter((video) => !video.unavailable && plain(`${video.title} ${video.channelName}`).includes(plain(q)));
      if (to < entries.length) next = to;
      source.total ??= entries.length;
      watching = guestKeeps();
    }
    source.life.signal.throwIfAborted();
    source.next = next;
    for (const video of found) {
      const id = String(video.id);
      if (source.known.has(id)) continue;
      source.known.add(id);
      if (video.unavailable || shown(video)) source.items.push(video);
    }
  }
  /** Loads the next page. Everyone who asks while it loads gets the same one. */
  source.more = () => (source.loading ||= load().finally(() => { source.loading = null; }));
  return source;
}

/* ------------------------------------------------------------- days and times */
const dayOf = (value) => { const date = new Date(value); return Number.isFinite(date.getTime()) ? date.setHours(0, 0, 0, 0) : 0; };
function dayName(day) {
  if (!day) return t("svpNtfEarlier");
  const back = Math.round((new Date().setHours(0, 0, 0, 0) - day) / 86400000); // rounded, because some days have 23 or 25 hours
  if (back <= 0) return t("today");
  if (back === 1) return t("svpHistYesterday");
  const date = new Date(day);
  if (back < 7) return new Intl.DateTimeFormat(ui.locale, { weekday: "long" }).format(date);
  return new Intl.DateTimeFormat(ui.locale, { weekday: "long", month: "long", day: "numeric", ...(date.getFullYear() !== new Date().getFullYear() && { year: "numeric" }) }).format(date);
}
function timeOf(key, value) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return null;
  const node = el("time", "svp-hs-when", [ui.icon("clock"), el("span", "", t(key, { time: new Intl.DateTimeFormat(ui.locale, { hour: "numeric", minute: "2-digit", hour12: true }).format(date) }))]);
  node.dateTime = date.toISOString();
  return node;
}
let sequence = 0;
/** A day and what's under it. */
function daySection(day, children) {
  const title = el("h2", "", dayName(day));
  title.id = `svpHisDay${++sequence}`;
  const node = el("section", "svp-ex-row svp-hs-day", [title, ...children]);
  node.setAttribute("aria-labelledby", title.id);
  return node;
}

/* ------------------------------------------------------------- the videos */
function failedTo(what, error, key = "svpHistSaveFailed") {
  console.error(`SuperVidPlayer could not ${what}`, error);
  ui.toast(whatFailed(key, error), { type: "error" });
}
/** Focus goes to the next one's button, so the keyboard keeps its place. */
function focusNext(button) {
  const all = [...parts.view.querySelectorAll(".svp-hs-remove")].filter((other) => !other.closest(".is-leaving") && other.checkVisibility());
  const at = all.indexOf(button);
  (all[at + 1] || all[at - 1] || parts.title).focus({ preventScroll: true });
}
async function removeVideo(video, button) {
  const from = source;
  const id = String(video.id);
  if (document.activeElement === button) focusNext(button);
  const putBack = takeAway(`.svp-hs [data-video="${CSS.escape(id)}"]`);
  try {
    if (settings.signedIn()) await request(`/history?${new URLSearchParams({ video: id })}`, { method: "DELETE" });
    else removeGuestWatch(id);
  } catch (error) {
    putBack();
    return failedTo("remove the video from the history", error);
  }
  from.items = from.items.filter((item) => String(item.id) !== id);
  if (settings.signedIn()) {
    from.removed++;
    if (from.next && !from.q) from.next--; // the rest moved up
  }
  if (from.total) from.total--;
  drawCount();
  document.dispatchEvent(new Event("svp-cards-change"));
  document.dispatchEvent(new Event("svp-history-change"));
  ui.toast(t("svpHistRemoved"), { icon: "trash-2" });
}
function removeButton(name, act) {
  const button = iconButton("svp-hs-remove", "x", t("svpHistRemove", { name }));
  button.title = button.getAttribute("aria-label");
  button.addEventListener("click", () => void act(button));
  return button;
}
function watchedCard(video) {
  const short = isShort(video);
  let item;
  if (video.unavailable) {
    const blank = el("div", "svp-result-thumb", el("span", "svp-result-blank", ui.icon("video-off")));
    item = el("li", "svp-result svp-result-video svp-hs-gone liquid-glass", [blank, el("div", "svp-result-text", el("h3", "", t("svpHistUnavailable")))]);
    item.dataset.video = video.id;
  } else item = videoCard(video, short, "results", "history");
  const length = Number(video.durationSeconds) || 0;
  const at = Number(video.playbackProgress?.positionSeconds) || 0;
  const done = length > 0 && at >= length - 2;
  if (!short) item.querySelector(".svp-result-text").append(el("div", "svp-hs-marks", [
    timeOf("svpHistWatchedAt", video.watchedAt),
    length > 0 && at >= 1 && !done ? badge("play", t("svpHistResumeAt", { time: clock(at) })) : null,
    done ? badge("circle-check", t("svpWatched")) : null,
  ]));
  item.append(removeButton(video.title || t("svpHistUnavailable"), (button) => removeVideo(video, button)));
  return item;
}
/** Shorts of one day, in a row to scroll sideways. */
function shortsOf() {
  const list = el("ul", "svp-results-shorts");
  const [back, next] = [iconButton("svp-rail-btn", "chevron-left", t("previous")), iconButton("svp-rail-btn", "chevron-right", t("next"))];
  const box = el("div", "svp-hs-shorts", [el("div", "svp-home-row-head", [el("h3", "", [ui.icon("zap"), el("span", "", t("shorts"))]), el("div", "svp-home-row-tools", [back, next])]), list]);
  const update = rail(list, back, next);
  box.hidden = true;
  return { box, add(item) { list.append(item); box.hidden = false; update(); } };
}
const skeletons = (short, amount) => (short ? bones("short", amount) : Array.from({ length: amount }, () => {
  const item = el("li", "svp-result svp-result-video svp-home-bone liquid-glass", [bone("svp-result-thumb"), el("div", "svp-result-text", ["is-title", "is-short", "is-name"].map((name) => bone(`svp-bone ${name}`)))]);
  item.setAttribute("aria-hidden", "true");
  return item;
}));

/** The videos someone didn't finish. */
function resumeRow(view) {
  let next = null;
  async function page() {
    if (!settings.signedIn()) {
      next = null;
      const entries = guestWatch().filter(({ position, duration }) => position >= 1 && position < duration - 2);
      return (await guestVideos(entries, view.life)).filter((video) => !video.unavailable && !isShort(video) && shown(video));
    }
    const data = await request(`/library/history?${settings.apply(new URLSearchParams({ unfinished: "1", size: "20", ...(next !== null && { offset: next }) }))}`, { signal: wait(view.life) });
    next = data.nextOffset ?? null;
    return (data.videos || []).filter((video) => !video.unavailable && !isShort(video) && shown(video));
  }
  const node = row(view, {
    icon: "play", heading: t("svpContinueWatching"), kind: "video", card: (video) => videoCard(video, false, "home", "history"),
    load: async () => (guestOff() ? [] : page()), more: async () => (next === null ? [] : page()),
  });
  node.classList.add("svp-hs-resume");
  return node;
}
const guestOff = () => !settings.signedIn() && !guestKeeps();

function nothing(view) {
  const { show, q } = view.state;
  if (q) return note("search-x", t("svpHistNoMatch"), t("svpNoResultsHint"));
  if (show !== "all" && source.items.length) return note(SHOWS[show][0], t(show === "shorts" ? "svpHisNoShorts" : "svpHisNoVideos"));
  if (watching === false) return offNote("history", "svpHistOffTitle", "svpHisOffBody", () => setWatching(true));
  return note("history", t("svpHistEmpty"), t("svpHistEmptyBody"), link("mx-btn mx-btn-filled", "house", t("svpHistBrowse"), pages.home()));
}
function offNote(icon, title, body, act) {
  const on = textButton("mx-btn mx-btn-filled", "power", t("svpHistTurnOn"));
  on.addEventListener("click", act);
  return note(icon, t(title), t(body), on);
}

/** The history by day. It keeps loading while someone scrolls. */
function drawWatched(view) {
  const { show, q } = view.state;
  const mine = source;
  const only = show === "shorts";
  const flow = el("div", "svp-fl-flow");
  const wait = el("ul", only ? "svp-results-shorts is-grid" : "svp-hs-list");
  const end = el("div", "svp-results-end");
  if (show === "all" && !q) view.node.append(resumeRow(view));
  view.node.append(flow, wait, end);
  const days = new Map();
  let used = 0; // how many of the loaded ones were looked at
  let busy = false;
  let stuck = false;
  const watcher = new IntersectionObserver((entries) => { if (entries.some((entry) => entry.isIntersecting) && !stuck) void more(); }, { rootMargin: "800px" });
  view.life.signal.addEventListener("abort", () => watcher.disconnect());

  function add(video) {
    if (show === "videos" && (isShort(video) || video.unavailable) || only && !isShort(video)) return;
    const day = dayOf(video.watchedAt);
    let group = days.get(day);
    if (!group) {
      const list = el("ul", only ? "svp-results-shorts is-grid" : "svp-hs-list");
      const shorts = only ? null : shortsOf();
      group = { list, shorts };
      days.set(day, group);
      flow.append(daySection(day, [list, shorts?.box]));
    }
    if (isShort(video) && group.shorts) group.shorts.add(watchedCard(video));
    else group.list.append(watchedCard(video));
  }
  function draw() {
    const items = mine.items.slice(used);
    used = mine.items.length;
    items.forEach(add);
    ui.enhance(flow);
  }
  function finish() {
    watcher.disconnect();
    end.replaceChildren();
    if (mine.next !== null) return watcher.observe(end); // asks again whether the end is in view
    if (!flow.querySelector("li")) {
      end.append(nothing(view));
      ui.enhance(end);
    }
  }
  async function more() {
    if (busy) return;
    busy = true;
    stuck = false;
    end.replaceChildren();
    wait.replaceChildren(...skeletons(only, flow.querySelector("li") ? 2 : only ? 12 : 6));
    view.node.setAttribute("aria-busy", "true");
    if (!used) parts.status.textContent = t("loading");
    let failed = null;
    try { await mine.more(); } catch (error) { failed = error; }
    busy = false;
    if (view.life.signal.aborted) return;
    view.node.removeAttribute("aria-busy");
    wait.replaceChildren();
    parts.status.textContent = "";
    if (failed && !mine.items.length) return showFailed(failed);
    if (!failed) {
      drawCount();
      drawOff();
      draw();
      return finish();
    }
    console.error("SuperVidPlayer could not load more of the history", failed);
    stuck = true;
    const retry = note("cloud-off", t("errVideosLoad"), t("svpCheckConnection"), retryButton(() => void more()));
    end.replaceChildren(retry);
    ui.enhance(end);
  }
  view.changed = () => { used = Math.min(used, mine.items.length); if (!busy && !stuck) finish(); };
  draw();
  if (mine.items.length || mine.next === null) finish();
  else void more();
}

/* ------------------------------------------------------------- the searches */
function searchRow(entry) {
  const open = goes(el("a", "svp-result-open", own(entry.query)), pages.search({ q: entry.query }), () => { search(entry.query); scrollTo({ top: 0, behavior: "instant" }); });
  const mark = el("span", "svp-hs-mark", ui.icon("search"));
  mark.setAttribute("aria-hidden", "true");
  const item = el("li", "svp-result svp-hs-search liquid-glass", [
    mark, el("div", "svp-result-text", [el("h3", "", open), timeOf("svpHistSearchedAt", entry.searchedAt)]),
    removeButton(entry.query, async (button) => {
      item.dataset.leaving = "";
      if (document.activeElement === button) focusNext(button);
      const putBack = takeAway(".svp-hs-search[data-leaving]");
      delete item.dataset.leaving;
      try { await searchHistory.remove(entry.query); } catch (error) {
        putBack();
        return failedTo("remove the search", error, "svpSearchHistoryFailed");
      }
      document.dispatchEvent(new Event("svp-cards-change"));
      ui.toast(t("svpHistSearchRemoved"), { icon: "trash-2" });
    }),
  ]);
  return item;
}
async function drawSearches(view) {
  const list = el("ul", "svp-hs-searches", Array.from({ length: 8 }, () => el("li", "svp-result svp-hs-search svp-home-bone liquid-glass", [bone("svp-hs-mark"), el("div", "svp-result-text", [bone("svp-bone is-title"), bone("svp-bone is-short")])])));
  view.node.append(list);
  view.node.setAttribute("aria-busy", "true");
  parts.status.textContent = t("loading");
  await searchHistory.load();
  if (view.life.signal.aborted) return;
  view.node.removeAttribute("aria-busy");
  parts.status.textContent = "";
  const failed = searchHistory.failed();
  if (failed && !searchHistory.known()) return showFailed(failed);
  drawOff();
  const words = plain(view.state.q);
  const days = new Map();
  for (const entry of searchHistory.list()) {
    if (!plain(entry.query).includes(words)) continue;
    const day = dayOf(entry.searchedAt);
    if (!days.has(day)) days.set(day, el("ul", "svp-hs-searches"));
    days.get(day).append(searchRow(entry));
  }
  const flow = el("div", "svp-fl-flow", [...days].map(([day, items]) => daySection(day, [items])));
  const end = el("div", "svp-results-end");
  view.node.replaceChildren(flow, end);
  view.changed = () => {
    if (flow.querySelector("li")) return end.replaceChildren();
    end.replaceChildren(view.state.q && searchHistory.list().length ? note("search-x", t("svpHistNoMatch"), t("svpNoResultsHint"))
      : searchHistory.enabled() ? note("search", t("svpHistSearchEmpty"), t("svpHistSearchEmptyBody"))
        : offNote("search", "svpSearchOff", "svpSearchOffHint", () => setSearching(true)));
    ui.enhance(end);
  };
  view.changed();
  ui.enhance(flow);
}

/* ------------------------------------------------------------- turning it on and off, and clearing it */
const announce = () => document.dispatchEvent(new Event("svp-history-state")); // open settings wrappers show the same choices
export async function setWatching(on) {
  try {
    await settings.ready;
    if (settings.signedIn()) await request("/history", { method: "PATCH", body: { accountId: settings.accountId(), saveHistory: true, paused: !on } });
    else keepsGuest(on);
  } catch (error) {
    announce();
    return failedTo("change the history setting", error);
  }
  watching = on;
  ui.toast(t(on ? "svpHisOnToast" : "svpHisOffToast"), { icon: on ? "history" : "power" });
  await searchHistory.load(); // it can change with it
  changedSetting();
}
export async function setSearching(on) {
  try { await searchHistory.setEnabled(on); } catch (error) {
    announce();
    return failedTo("change the search history setting", error, "svpSearchHistoryFailed");
  }
  ui.toast(t(on ? "svpSearchOnToast" : "svpSearchOffToast"), { icon: on ? "history" : "power" });
  changedSetting();
}
function changedSetting() {
  announce();
  if (!isOpen()) return;
  drawOff();
  view?.changed?.();
}
const settingsButton = () => document.getElementById("svpHistorySettingsBtn");
function clearAll(searches) {
  confirm({
    id: searches ? "svpClearSearchesModal" : "svpClearHistoryModal", icon: "trash-2", returnTo: settingsButton(), action: t("svpHistClear"), fail: searches ? "svpSearchHistoryFailed" : "svpHistSaveFailed",
    title: t(searches ? "svpHistClearSearchTitle" : "svpHistClearWatchTitle"), body: t(searches ? "svpHistClearSearchBody" : "svpHistClearWatchBody"),
    async act() {
      if (searches) await searchHistory.clear();
      else if (settings.signedIn()) await request("/history", { method: "DELETE" });
      else removeGuestWatch();
      if (!searches) document.dispatchEvent(new Event("svp-history-change"));
      ui.toast(t(searches ? "svpHistSearchCleared" : "svpHistCleared"), { icon: "trash-2" });
      restart();
    },
  });
}
const panel = bindTopbarButton("svpHistorySettingsBtn", (wrapper) => {
  const close = iconButton("", "x", t("close"));
  close.addEventListener("click", () => wrapper.close(true));
  const choice = (icon, label, about, act) => {
    const input = el("input");
    input.type = "checkbox";
    input.setAttribute("role", "switch");
    input.addEventListener("change", async () => { input.disabled = true; await act(input.checked); input.disabled = false; });
    return { input, node: el("li", "", el("label", "mx-list-item", [
      el("span", "mx-list-lead", ui.icon(icon)),
      el("span", "mx-list-text", [el("span", "mx-list-title", t(label)), about ? el("span", "mx-list-sub", t(about)) : null]),
      el("span", "mx-switch", [input, el("span", "mx-switch-track", el("span", "mx-switch-thumb", ui.icon("check")))]),
    ])) };
  };
  const watch = choice("history", "svpHisSaveWatch", "svpHisSaveWatchNote", setWatching);
  const searches = choice("search", "svpHisSaveSearch", "", setSearching);
  const clear = (icon, key, all) => { const button = textButton("mx-btn", icon, t(key)); button.addEventListener("click", () => clearAll(all)); return button; };
  const box = el("div", "svp-popover svp-filter-panel svp-home-panel svp-hs-panel", [
    el("div", "svp-filter-header", [el("h2", "svp-search-title", t("svpHisSettings")), close]),
    el("ul", "mx-list", [watch.node, searches.node]),
    el("div", "svp-hs-clear", [clear("trash-2", "svpHistClearWatch", false), clear("trash-2", "svpHistClearSearch", true)]),
  ]);
  box.setAttribute("role", "dialog");
  box.setAttribute("aria-label", t("svpHisSettings"));
  const sync = () => {
    watch.input.checked = watching === true;
    searches.input.checked = searchHistory.enabled();
  };
  let life;
  return {
    panel: box,
    onOpen() {
      const { signal } = life = new AbortController();
      document.addEventListener("svp-history-state", sync, { signal });
      sync();
      // Until both are known, they can't be changed
      watch.input.disabled = searches.input.disabled = true;
      void Promise.all([knowWatching(), searchHistory.load()]).then(() => {
        if (signal.aborted) return;
        sync();
        watch.input.disabled = watching === null;
        searches.input.disabled = Boolean(searchHistory.failed());
      });
    },
    onClose: () => life.abort(),
  };
});
/** Whether what someone watches is saved: true, false, or null when that can't be known now. */
export async function knowWatching() {
  await settings.ready;
  if (!settings.remembered()) watching = guestKeeps();
  if (watching !== null) return watching;
  try {
    const { settings: policy } = await request("/library/history?size=1");
    watching = policy?.saveHistory !== false && policy?.paused !== true;
  } catch (error) { console.error("SuperVidPlayer could not load the history setting", error); }
  return watching;
}

/* ------------------------------------------------------------- around them */
const NOTE = "svp-history-note"; // "1" after someone closes it
function drawGuestNote() {
  let closed = false;
  try { closed = localStorage.getItem(NOTE) === "1"; } catch { /* storage is blocked */ }
  parts.guest.hidden = closed || settings.remembered();
  if (parts.guest.hidden || parts.guest.childElementCount) return;
  const signIn = el("a", "mx-btn", [ui.icon("log-in"), el("span", "", t("signIn"))]);
  signIn.href = pages.signin({ continue: location.pathname });
  const close = iconButton("", "x", t("close"));
  close.addEventListener("click", () => {
    parts.guest.hidden = true;
    try { localStorage.setItem(NOTE, "1"); } catch { /* storage is blocked */ }
  });
  parts.guest.append(ui.icon("info"), el("p", "", t(window.SVPStorage.say("svpHistGuestBody"))), signIn, close);
  ui.enhance(parts.guest);
}
/** Says that new ones aren't saved, above the ones that are there. When there are none, the page says it instead. */
function drawOff() {
  const { show } = readAddress();
  const searches = show === "searches";
  const off = searches ? searchHistory.list().length && !searchHistory.enabled() : watching === false && source?.items.length;
  parts.off.hidden = !off;
  if (!off) return;
  const on = textButton("mx-btn mx-btn-filled", "power", t("svpHistTurnOn"));
  on.addEventListener("click", () => (searches ? setSearching(true) : setWatching(true)));
  parts.off.replaceChildren(ui.icon("circle-pause"), el("p", "", searches ? t("svpSearchOffToast") : t("svpHisOffToast")), on);
  ui.enhance(parts.off);
}
function drawCount() {
  const { show, q } = readAddress();
  parts.count.hidden = !source?.total || Boolean(q) || show !== "all";
  if (!parts.count.hidden) parts.count.textContent = count(source.total, "svpLikedCountOne", "svpLikedCountOther");
}

/* ------------------------------------------------------------- showing them */
let source = null;
let view = null; // what shows now: { key, state, node, life, changed }
let stale = false; // it's opened again from another page, so there may be more
let parts = null;
let updateTabs = () => {};
function drop() {
  view?.stop();
  view = null;
}
function build(state, key) {
  const watchers = new Map();
  const seen = new IntersectionObserver((entries) => {
    for (const { isIntersecting, target } of entries) if (isIntersecting) { seen.unobserve(target); void watchers.get(target)(); }
  }, { rootMargin: "500px" });
  const life = new AbortController();
  return {
    key, state, life, node: el("div", "svp-ex-view"), changed: null,
    near(node, act) { watchers.set(node, act); seen.observe(node); },
    stop() { life.abort(); seen.disconnect(); },
  };
}
function showFailed(error) {
  console.error("SuperVidPlayer could not load the history", error);
  drop();
  parts.view.replaceChildren();
  parts.status.textContent = "";
  parts.message.hidden = false;
  pages.failed(parts.message, restart);
}
function drawBar(state) {
  for (const chip of parts.tabs.children) {
    const chosen = chip.value === state.show;
    chip.setAttribute("aria-pressed", String(chosen));
    if (!chosen) continue;
    const [item, frame] = [chip.getBoundingClientRect(), parts.tabs.getBoundingClientRect()];
    if (item.left < frame.left || item.right > frame.right) parts.tabs.scrollLeft += item.left - frame.left - (frame.width - item.width) / 2;
  }
  updateTabs();
  find.box.querySelector(".mx-field-label").textContent = t(state.show === "searches" ? "svpHistSearchSearches" : "svpHistSearchWatch");
  if (find.input.value.trim() !== state.q) find.input.value = state.q;
  find.clear.hidden = !find.input.value;
}
let find = null;
let typing = 0;
function setUpFind() {
  find = field("input", t("svpHistSearchWatch"));
  find.input.enterKeyHint = "search";
  find.input.autocomplete = "off";
  find.box.classList.add("svp-hs-find");
  parts.find.setAttribute("role", "search");
  find.clear = iconButton("", "x", t("svpHistClear"));
  find.clear.hidden = true;
  find.box.querySelector(".mx-field-box").prepend(ui.icon("search"));
  find.box.querySelector(".mx-field-box").append(find.clear);
  parts.find.append(find.box);
  const look = () => {
    clearTimeout(typing);
    if (!isOpen()) return;
    const state = { ...readAddress(), q: find.input.value.trim() };
    history.replaceState(history.state, "", addressOf(state)); // typing isn't a new page
    void show();
  };
  find.input.addEventListener("input", () => {
    find.clear.hidden = !find.input.value;
    clearTimeout(typing);
    typing = setTimeout(look, 300);
  });
  find.input.addEventListener("keydown", (event) => { if (event.key === "Enter" && !event.isComposing) look(); });
  find.clear.addEventListener("click", (event) => { event.preventDefault(); find.input.value = ""; find.input.focus(); look(); });
}
async function show() {
  if (!isOpen()) {
    stale = true;
    clearTimeout(typing);
    panel.close();
    return;
  }
  document.title = `${t("history")} - SuperVidPlayer`;
  const state = readAddress();
  drawBar(state);
  const key = JSON.stringify(state);
  if (view?.key === key) return; // back from another page
  drop();
  parts.message.hidden = true;
  parts.message.replaceChildren();
  parts.off.hidden = true;
  const mine = view = build(state, key);
  parts.view.replaceChildren(mine.node);
  const searches = state.show === "searches";
  if (!searches && source?.q !== state.q) {
    source?.life.abort();
    source = makeSource(state.q);
  }
  drawCount();
  if (searches) void drawSearches(mine);
  else { drawWatched(mine); drawOff(); }
  ui.enhance(mine.node);
  await settings.ready;
  drawGuestNote();
}
function restart() {
  drop();
  source?.life.abort();
  source = null;
  watching = null;
  stale = false;
  void show();
}

export default function setup(host) {
  parts = Object.fromEntries(Array.from(host.querySelectorAll("[data-part]"), (node) => [node.dataset.part, node]));
  parts.title = host.querySelector("h1");
  parts.head.prepend(shape("history"));
  setUpFind();
  parts.tabs.append(...Object.entries(SHOWS).map(([id, [icon, key]]) => {
    const chip = textButton("mx-chip", icon, t(key));
    chip.value = id;
    chip.addEventListener("click", () => {
      const { show: before, q } = readAddress();
      pages.go(addressOf({ show: id, q: (before === "searches") === (id === "searches") ? q : "" }));
    });
    return chip;
  }));
  ui.enhance(host);
  updateTabs = rail(parts.tabs, parts.back, parts.next);
  parts.refresh.addEventListener("click", () => void pages.refresh(restart, Boolean(view)));

  document.addEventListener("svp-route-change", async () => {
    if (!isOpen() || !stale || !view) return void show();
    void show(); // the chosen tab doesn't wait for the server
    if (await pages.reachable() && stale && isOpen()) restart(); // otherwise what's here stays
  });
  addEventListener("popstate", () => { if (isOpen()) stale = false; void show(); }); // Back and Forward keep what was there
  document.addEventListener("svp-preferences-change", restart);
  const changed = () => {
    if (!view) return;
    for (const node of view.node.querySelectorAll(".svp-hs-shorts")) node.hidden = !node.querySelector("li");
    for (const node of view.node.querySelectorAll(".svp-ex-row")) node.hidden = !node.querySelector("li, .svp-ex-row-error"); // nothing left in it
    view.changed?.();
  };
  document.addEventListener("svp-cards-change", changed);
  document.addEventListener("svp-blocked-change", () => setTimeout(changed, 350)); // after the cards are gone
  let account = settings.accountId();
  document.addEventListener("svp-settings-change", () => { // signed in or out
    if (settings.accountId() === account) return;
    const known = account !== null;
    account = settings.accountId();
    if (known || source?.items.length) restart();
  });
  void show();
}
