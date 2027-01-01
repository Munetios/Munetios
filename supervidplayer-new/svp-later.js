/*!
 * New SuperVidPlayer Watch later (/watch-later). bootstrap.js loads it with components/later.html.
 *
 *   /watch-later                 everything saved to watch later, with what's up next above it
 *   /watch-later?show=started    just some: new (not started), started, watched, or shorts
 *   /watch-later?length=short    just the ones that fit: short (under 10 minutes), medium (10 to 30), or long
 *   /watch-later?q=              only what matches
 *
 * It's the playlist with the id "WL": svp-lists.js reads and changes it, on the account or, signed out, in this browser.
 */
import { link, note, shape } from "./svp-explore.js";
import { LATER, loadList, orderOf, putBackInList, removeFromList, updateList } from "./svp-lists.js";
import { guestWatch } from "./svp-measure.js";
import { amount, choices, shuffle, videosOf } from "./svp-playlists.js";
import { reorder } from "./svp-reorder.js";
import { badge, blocksReady, bone, channelLink, choiceChips, clock, closeMenus, confirm, el, field, goes, iconButton, listLink, menuButton, own, picture, playAll, queueAll, rail, safeMedia, swapIcon, takeAway, textButton, verified, videoCard, watch } from "./svp-videos.js";
import { whatFailed } from "./svp-search.js";

const ui = window.MunetiosExpressive;
const settings = window.SVPSettings;
const pages = window.SVPPages;
const t = (key, vars) => ui.t(key, vars);
const number = (value) => new Intl.NumberFormat(ui.locale).format(value);

const SHOWS = { all: ["layout-grid", "svpAll"], new: ["circle-dashed", "svpLtrNew"], started: ["circle-play", "svpLtrStarted"], watched: ["circle-check", "svpWatched"], shorts: ["zap", "shorts"] };
const LENGTHS = { any: "svpLtrAny", short: "svpLtrShort", medium: "svpLtrMedium", long: "svpLtrLong" };
const ORDERS = ["manual", "newest", "popular", "title"];

/* ------------------------------------------------------------- the address */
const isOpen = () => pages.page() === "later";
function readAddress() {
  const params = new URLSearchParams(location.search);
  const one = (name, from, other) => (Object.hasOwn(from, params.get(name) || "") ? params.get(name) : other);
  return { show: one("show", SHOWS, "all"), length: one("length", LENGTHS, "any"), q: (params.get("q") || "").trim() };
}
const addressOf = ({ show = "all", length = "any", q = "" }) => pages.later({ ...(show !== "all" && { show }), ...(length !== "any" && { length }), ...(q && { q }) });
/** Changes the address without a step for Back, and shows what it's for. */
function choose(values) {
  history.replaceState(history.state, "", addressOf({ ...readAddress(), ...values }));
  update();
}

/* ------------------------------------------------------------- what's known about a video */
const plain = (text) => String(text || "").normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase(ui.locale);
const lengthOf = (video) => Number(video.durationSeconds) || 0;
const placeOf = (video) => Number(video.playbackProgress?.positionSeconds) || 0;
/** "watched" when nearly all of it played, "started", or "new". */
function stateOf(video) {
  const [length, at] = [lengthOf(video), placeOf(video)];
  if (length && at >= length * 0.9) return "watched";
  return at >= 5 ? "started" : "new"; // a video starts over when it stopped before that
}
const leftOf = (video) => (stateOf(video) === "watched" ? 0 : Math.max(0, lengthOf(video) - placeOf(video)));
const bandOf = (video) => (lengthOf(video) < 600 ? "short" : lengthOf(video) <= 1800 ? "medium" : "long");
/** Such as "1 hr 40 min", or "16 sec". */
function lasts(seconds) {
  const part = (value, unit) => new Intl.NumberFormat(ui.locale, { style: "unit", unit, unitDisplay: "short" }).format(value);
  if (seconds < 59.5) return part(Math.max(1, Math.round(seconds)), "second");
  const minutes = Math.round(seconds / 60);
  const parts = [minutes >= 60 && part(Math.floor(minutes / 60), "hour"), minutes % 60 && part(minutes % 60, "minute")].filter(Boolean);
  return new Intl.ListFormat(ui.locale, { type: "unit", style: "narrow" }).format(parts);
}

/* ------------------------------------------------------------- the page */
let parts;
let search;
let data = null; // { list, rows: Map(id -> { row, video, text, check }), mover }
let loading = null;
let working = 0; // changes made here draw themselves
let here = false; // is this page the one that shows?
let picking = null; // the ids that are selected, or null
let lastPicked = null;

const failedTo = (what, error, key = "svpErrSave") => { console.error(`SuperVidPlayer could not ${what}`, error); ui.toast(whatFailed(key, error), { type: "error" }); };
async function quietly(act) {
  working++;
  try { return await act(); } finally { working--; }
}
const every = () => (data ? videosOf(data.list) : []);
function fits(video, { show, length, q }) {
  if (show === "shorts" ? video.kind !== "short" : show !== "all" && stateOf(video) !== show) return false;
  if (length !== "any" && bandOf(video) !== length) return false;
  return !q || data.rows.get(String(video.id)).text.includes(plain(q));
}
const found = () => every().filter((video) => fits(video, readAddress()));
const filtered = () => { const { show, length, q } = readAddress(); return show !== "all" || length !== "any" || Boolean(q); };
/** What plays first: the first one that isn't watched. */
const nextOf = (videos) => videos.find((video) => stateOf(video) !== "watched") || videos[0];
function play() {
  const videos = found();
  const first = nextOf(videos);
  if (!first) return;
  if (!filtered()) return watch(first.id, LATER);
  playAll(videos.slice(videos.indexOf(first))); // just the ones that show
}

/* ------------------------------------------------------------- up next */
function drawNext(videos) {
  const video = nextOf(videos);
  parts.next.hidden = !video || Boolean(picking);
  if (parts.next.hidden) return void parts.next.replaceChildren();
  const [length, at, state] = [lengthOf(video), placeOf(video), stateOf(video)];
  const thumb = el("div", "svp-result-thumb", picture(safeMedia(video.thumbnail), () => el("span", "svp-result-blank", ui.icon("play"))));
  if (length) {
    const time = el("time", "svp-result-time", clock(length));
    time.dateTime = `PT${Math.floor(length)}S`;
    time.dir = "ltr";
    thumb.append(time);
  }
  if (at && length) {
    const bar = el("span", "svp-result-progress", el("span"));
    bar.firstChild.style.width = `${Math.min(100, at / length * 100)}%`;
    thumb.append(bar);
  }
  const start = iconButton("svp-pls-play", "play", `${t("playerPlay")}: ${video.title || ""}`);
  start.addEventListener("click", play);
  const open = goes(el("a", "svp-result-open", own(video.title)), listLink(video.id, LATER), () => watch(video.id, LATER));
  const all = textButton("mx-btn mx-btn-filled", "play", state === "started" ? t("svpHistResumeAt", { time: clock(at) }) : t("svpChPlayAll"));
  all.addEventListener("click", play);
  const tools = el("div", "svp-fl-actions svp-pls-over", all);
  if (videos.length > 1) {
    const mixed = textButton("mx-btn", "shuffle", t("playlistShuffle"));
    mixed.addEventListener("click", () => shuffle({ videos: found() }));
    tools.append(mixed);
  }
  const node = el("section", "svp-result svp-pls-later svp-ltr-next liquid-glass", [
    el("div", "svp-pls-cover", [thumb, start]),
    el("div", "svp-result-text", [
      el("p", "svp-ltr-eyebrow", [ui.icon("sparkles"), el("span", "", t("svpWatchUpNext"))]),
      el("h2", "", open),
      el("div", "svp-result-channel", [channelLink(video.channelId, video.channelName, video.channelHandle), video.channelVerified ? verified() : null]),
      length ? el("p", "svp-result-facts", state === "started" ? t("svpLtrLeft", { time: lasts(leftOf(video)) }) : lasts(length)) : null,
      video.description?.trim() ? el("p", "svp-result-about", own(video.description.trim())) : null,
      tools,
    ]),
  ]);
  node.dataset.next = video.id;
  node.addEventListener("click", (event) => { // the picture, clicked by a script
    if (event.target.closest(".svp-result-thumb") && !event.target.closest("a, button")) open.click();
  });
  parts.next.replaceChildren(node);
  ui.enhance(parts.next);
}

/* ------------------------------------------------------------- the videos */
function makeRow(video, mover) {
  const id = String(video.id);
  const row = videoCard({ ...video, list: LATER }, false, "results", "later");
  row.classList.add("svp-pls-row");
  row.classList.toggle("is-short", video.kind === "short");
  const place = el("span", "svp-pls-place");
  place.setAttribute("aria-hidden", "true");
  const check = iconButton("svp-ltr-check", "circle", t("svpLtrSelectOne", { name: video.title || "" }));
  check.setAttribute("role", "checkbox");
  check.setAttribute("aria-checked", "false");
  row.prepend(el("div", "svp-pls-lead", [place, mover?.handle(video, row), check]));
  const state = stateOf(video);
  if (state !== "new") row.querySelector(".svp-result-text").append(el("div", "svp-hs-marks", state === "watched"
    ? badge("circle-check", t("svpWatched"))
    : [badge("play", t("svpHistResumeAt", { time: clock(placeOf(video)) })), el("span", "svp-result-facts", t("svpLtrLeft", { time: lasts(leftOf(video)) }))]));
  const gone = iconButton("svp-hs-remove", "x", `${t("svpLtrRemove")}: ${video.title || ""}`);
  gone.title = t("svpLtrRemove");
  gone.addEventListener("click", () => void remove([video], gone));
  row.append(gone);
  // While selecting, anywhere on a row selects it
  row.addEventListener("click", (event) => {
    if (!picking) return;
    event.preventDefault();
    event.stopPropagation();
    pick(id, event.shiftKey);
  }, true);
  return { row, video, check, text: plain(`${video.title} ${video.channelName}`) };
}
/** Draws everything again, for a new or a changed list. */
function draw() {
  const { list } = data;
  const videos = every();
  const manual = (list.sort || "manual") === "manual";
  data.mover = manual && videos.length > 1 ? reorder(list, parts.rows, {
    moved: update,
    save: (videoIds) => quietly(() => updateList(list, { videoIds })),
    failed(error) { failedTo("save the order", error, "svpErrOrder"); void load(true); },
    status: parts.status,
  }) : null;
  closeMenus(parts.rows);
  data.rows = new Map(videos.map((video) => [String(video.id), makeRow(video, data.mover)]));
  parts.rows.replaceChildren(...[...data.rows.values()].map(({ row }) => row));
  if (picking) for (const id of picking) if (!data.rows.has(id)) picking.delete(id);
  drawChoices(videos);
  update();
  ui.enhance(parts.rows);
}
function drawChoices(videos) {
  const row = (icon, chips) => { const mark = ui.icon(icon); mark.setAttribute("aria-hidden", "true"); return el("div", "svp-ltr-choice", [mark, chips]); };
  const lengths = choiceChips(t("svpLtrTime"), Object.entries(LENGTHS).map(([id, key]) => [id, t(key)]), readAddress().length, (length) => choose({ length }));
  lengths.dataset.part = "lengths";
  const order = choiceChips(t("svpSortBy"), ORDERS.map((kind) => [kind, t(`playlistSort_${kind}`)]), data.list.sort || "manual", (kind) => void sort(kind, order));
  const time = row("timer", lengths);
  time.title = t("svpLtrTime");
  time.hidden = new Set(videos.map(bandOf)).size < 2 && readAddress().length === "any";
  parts.choices.replaceChildren(time, row("arrow-up-down", order));
  ui.enhance(parts.choices);
}
async function sort(kind, chips) {
  const { list } = data;
  if (kind === (list.sort || "manual")) return;
  try {
    await data.mover?.saved();
    const next = await quietly(() => updateList(list, { sort: kind }));
    if (data?.list !== list) return;
    data.list = withPlaces(next);
    draw();
    parts.choices.querySelector(`[value="${kind}"]`)?.focus({ preventScroll: true });
  } catch (error) {
    failedTo("change the order", error, "svpErrOrder");
    for (const chip of chips.children) chip.setAttribute("aria-pressed", String(chip.value === (list.sort || "manual")));
  }
}
/** Shows what the address is for, from what's already loaded. */
function update() {
  if (!data) return;
  const state = readAddress();
  const videos = every();
  const some = found();
  const ids = new Set(some.map((video) => String(video.id)));
  videos.forEach((video, index) => { data.rows.get(String(video.id)).row.querySelector(".svp-pls-place").textContent = number(index + 1); });
  for (const [id, { row }] of data.rows) row.hidden = !ids.has(id);
  parts.rows.classList.toggle("is-found", filtered()); // part of the list can't be put in order

  const watched = videos.filter((video) => stateOf(video) === "watched").length;
  const left = videos.reduce((sum, video) => sum + leftOf(video), 0);
  parts.count.hidden = !videos.length;
  parts.count.textContent = [amount(data.list), watched && t("svpLtrWatchedCount", { n: number(watched) }), left && t("svpLtrLeft", { time: lasts(left) })].filter(Boolean).join(" · ");
  parts.tools.hidden = videos.length < 2 && !filtered();
  parts.select.hidden = !videos.length;
  data.more.hidden = !videos.length;
  for (const chip of parts.tabs.children) {
    const many = chip.value === "all" ? videos.length : videos.filter((video) => fits(video, { show: chip.value, length: "any", q: "" })).length;
    chip.hidden = chip.value !== "all" && chip.value !== state.show && (!many || many === videos.length && chip.value === "new");
    chip.querySelector(".svp-ltr-many").textContent = number(many);
    chip.setAttribute("aria-pressed", String(chip.value === state.show));
  }
  parts.tabs.hidden = [...parts.tabs.children].filter((chip) => !chip.hidden).length < 2;
  parts.fit();
  for (const chip of parts.choices.querySelectorAll('[data-part="lengths"] > *')) chip.setAttribute("aria-pressed", String(chip.value === state.length));
  if (search.input.value.trim() !== state.q) search.input.value = state.q;

  drawNext(some);
  const none = !videos.length ? "empty" : some.length ? "" : "nothing";
  if (parts.none.dataset.what === none) { /* it's there */ } else if (!videos.length) parts.none.replaceChildren(note("clock", t("svpPlsLaterEmpty"), t("svpPlsLaterBody"), link("mx-btn mx-btn-filled", "compass", t("svpExplore"), pages.explore())));
  else if (!some.length) {
    const all = textButton("mx-btn mx-btn-filled", "list-video", t("svpLtrShowAll"));
    all.addEventListener("click", () => { choose({ show: "all", length: "any", q: "" }); parts.title.focus({ preventScroll: true }); });
    parts.none.replaceChildren(note("search-x", t("svpNoResults"), t("svpNoResultsHint"), all));
  } else parts.none.replaceChildren();
  parts.none.dataset.what = none;
  ui.enhance(parts.none);
  if (!videos.length && picking) return stopPicking();
  drawBar();
}

/* ------------------------------------------------------------- removing */
async function remove(videos, button) {
  const { list, mover } = data;
  await mover?.saved();
  const order = orderOf(list);
  const ids = new Set(videos.map((video) => String(video.id)));
  if (button) { // focus goes to the next one's button, so the keyboard keeps its place
    const others = [...parts.rows.querySelectorAll(".svp-pls-row:not([hidden], .is-leaving) .svp-hs-remove")];
    const at = others.indexOf(button);
    (others[at + 1] || others[at - 1] || parts.title).focus({ preventScroll: true });
  } else parts.title.focus({ preventScroll: true });
  const putBack = takeAway([...ids].map((id) => `.svp-ltr .svp-pls-list > [data-video="${CSS.escape(id)}"]`).join());
  try { await quietly(() => removeFromList(list, [...ids])); } catch (error) {
    putBack();
    return failedTo("remove from Watch later", error, "svpErrRemoveVideo");
  }
  if (data?.list === list) {
    list.videos = list.videos.filter((video) => !ids.has(String(video.id)));
    if (list.allVideoIds) list.allVideoIds = order.filter((id) => !ids.has(id));
    setTimeout(() => { // after the cards are gone
      if (data?.list !== list) return;
      for (const id of ids) data.rows.delete(id);
      drawChoices(every());
      update();
    }, 260);
  }
  ui.toast(ids.size === 1 ? t("svpLtrRemoved") : t("svpLtrRemovedMany", { n: number(ids.size) }), { icon: "trash-2", actions: [{ label: t("undo"), onClick: async () => {
    try {
      await quietly(() => putBackInList(list, videos, order));
      await load(true);
    } catch (error) { failedTo("put the videos back", error, "svpErrUndo"); }
  } }] });
}
const clear = (button) => confirm({
  id: "svpLaterClear", icon: "trash-2", title: t("svpLtrClearTitle"), body: t("svpLtrClearBody"), action: t("svpLtrClear"), returnTo: button, fail: "svpErrClearLater",
  async act() {
    const { list } = data;
    await quietly(() => removeFromList(list, orderOf(list)));
    ui.toast(t("svpLtrCleared"), { icon: "trash-2" });
    await load(true);
    parts.title.focus({ preventScroll: true });
  },
});

/* ------------------------------------------------------------- selecting several */
function startPicking() {
  picking = new Set();
  lastPicked = null;
  drawPicking();
  update();
}
function stopPicking(focus) {
  picking = null;
  drawPicking();
  update();
  if (focus) parts.select.focus({ preventScroll: true });
}
function drawPicking() {
  parts.rows.classList.toggle("is-picking", Boolean(picking));
  parts.select.setAttribute("aria-pressed", String(Boolean(picking)));
}
/** Selects a video, or stops. With Shift, also the ones between it and the last one. */
function pick(id, range) {
  const on = !picking.has(id);
  const ids = found().map((video) => String(video.id));
  const [from, to] = [ids.indexOf(lastPicked), ids.indexOf(id)];
  const these = range && from >= 0 ? ids.slice(Math.min(from, to), Math.max(from, to) + 1) : [id];
  for (const one of these) picking[on ? "add" : "delete"](one);
  lastPicked = id;
  drawBar();
}
/** The selected videos that show. */
const picked = () => found().filter((video) => picking.has(String(video.id)));
function drawBar() {
  parts.bar.hidden = !picking;
  for (const [id, { row, check }] of data.rows) {
    const on = Boolean(picking?.has(id));
    row.classList.toggle("is-picked", on);
    if (check.getAttribute("aria-checked") === String(on)) continue;
    check.setAttribute("aria-checked", String(on));
    swapIcon(check, on ? "circle-check" : "circle");
  }
  if (!picking) return;
  const chosen = picked();
  const { count, all, top, acts } = parts.bar.parts;
  count.textContent = t("svpLtrSelected", { n: number(chosen.length) });
  all.setAttribute("aria-pressed", String(chosen.length > 0 && chosen.length === found().length));
  top.hidden = (data.list.sort || "manual") !== "manual";
  for (const button of acts) button.disabled = !chosen.length;
}
function setupBar() {
  const count = el("p", "svp-ltr-count");
  count.setAttribute("aria-live", "polite");
  const act = (icon, key, run, className = "mx-btn") => {
    const button = textButton(className, icon, t(key));
    button.title = t(key);
    button.addEventListener("click", () => run(button));
    return button;
  };
  const all = act("check-check", "svpLtrSelectAll", () => {
    const ids = found().map((video) => String(video.id));
    const on = picked().length < ids.length;
    for (const id of ids) picking[on ? "add" : "delete"](id);
    drawBar();
  });
  const start = act("play", "playerPlay", () => playAll(picked()), "mx-btn mx-btn-filled");
  const queue = act("list-end", "menuAddQueue", () => { queueAll(picked()); stopPicking(true); });
  const top = act("arrow-up-to-line", "playlistMoveTop", () => void moveToTop());
  const gone = act("trash-2", "remove", () => { const videos = picked(); stopPicking(); void remove(videos); });
  const close = iconButton("", "x", t("done"));
  close.title = t("done");
  close.addEventListener("click", () => stopPicking(true));
  parts.bar.append(close, count, all, el("div", "svp-ltr-acts", [start, queue, top, gone]));
  parts.bar.parts = { count, all, top, acts: [start, queue, top, gone] };
  ui.enhance(parts.bar);
}
async function moveToTop() {
  const { list, mover } = data;
  const ids = picked().map((video) => String(video.id));
  stopPicking(true);
  try {
    await mover?.saved();
    const next = await quietly(() => updateList(list, { videoIds: [...ids, ...orderOf(list).filter((id) => !ids.includes(id))] }));
    if (data?.list !== list) return;
    data.list = withPlaces(next);
    draw();
    parts.rows.firstElementChild?.scrollIntoView({ block: "nearest", behavior: "instant" });
  } catch (error) { failedTo("save the order", error, "svpErrOrder"); }
}

/* ------------------------------------------------------------- loading */
/** Signed out, where each video stopped is in this browser. */
function withPlaces(list) {
  if (settings.signedIn()) return list;
  const places = new Map(guestWatch().map((entry) => [String(entry.id), Number(entry.position) || 0]));
  return { ...list, videos: list.videos.map((video) => (places.has(String(video.id)) ? { ...video, playbackProgress: { positionSeconds: places.get(String(video.id)) } } : video)) };
}
const sameAs = (list) => JSON.stringify([list.sort || "manual", orderOf(list), list.videos.map((video) => [video.id, video.title, video.thumbnail, placeOf(video)])]);
function drawBones() {
  parts.next.hidden = false;
  parts.next.replaceChildren(el("div", "svp-pls-later svp-ltr-next svp-home-bone liquid-glass", [bone("svp-result-thumb"), el("div", "svp-result-text", ["is-short", "is-title", "is-name", ""].map((name) => bone(`svp-bone ${name}`)))]));
  parts.rows.replaceChildren(...Array.from({ length: 6 }, () => {
    const item = el("li", "svp-result svp-result-video svp-pls-row svp-home-bone liquid-glass", [bone("svp-result-thumb"), el("div", "svp-result-text", [bone("svp-bone is-title"), bone("svp-bone is-short"), bone("svp-bone is-name")])]);
    item.setAttribute("aria-hidden", "true");
    return item;
  }));
  parts.none.replaceChildren();
  parts.none.dataset.what = "";
  parts.tools.hidden = parts.count.hidden = parts.select.hidden = parts.bar.hidden = true;
  parts.status.textContent = t("loading");
}
/** `silent` keeps what's on screen until it's here, and leaves it if nothing changed. */
async function load(silent = false, say = true) {
  loading?.abort();
  const mine = loading = new AbortController();
  silent &&= Boolean(data);
  parts.message.hidden = true;
  parts.message.replaceChildren();
  parts.body.hidden = false;
  if (!silent) { data = null; picking = null; drawPicking(); drawBones(); }
  try {
    await Promise.all([settings.ready, blocksReady()]);
    const list = withPlaces(await loadList(LATER, mine.signal));
    if (loading !== mine) return;
    if (!silent) parts.status.textContent = "";
    if (data && sameAs(list) === sameAs(data.list) && data.rows.size === videosOf(list).length) return;
    const top = scrollY;
    data = { list, rows: new Map(), mover: null, more: parts.more };
    draw();
    if (silent && isOpen()) scrollTo({ top, behavior: "instant" });
  } catch (error) {
    if (loading !== mine) return;
    if (silent) return say ? failedTo("load Watch later", error, "svpErrRefresh") : console.error("SuperVidPlayer could not load Watch later", error);
    console.error("SuperVidPlayer could not load Watch later", error);
    data = null;
    drawUnknown();
    parts.status.textContent = "";
    parts.message.hidden = false;
    pages.failed(parts.message, () => void load());
  }
}
/** The tabs and the search, without any videos. */
function drawUnknown() {
  const state = readAddress();
  parts.next.hidden = true;
  parts.next.replaceChildren();
  parts.rows.replaceChildren();
  parts.choices.replaceChildren();
  parts.tools.hidden = false;
  for (const chip of parts.tabs.children) {
    chip.hidden = false;
    chip.querySelector(".svp-ltr-many").textContent = "";
    chip.setAttribute("aria-pressed", String(chip.value === state.show));
  }
  if (search.input.value.trim() !== state.q) search.input.value = state.q;
  parts.fit();
}
function drawGuest() {
  parts.guest.hidden = settings.remembered();
  if (parts.guest.hidden || parts.guest.childElementCount) return;
  const signIn = el("a", "mx-btn", [ui.icon("log-in"), el("span", "", t("signIn"))]);
  signIn.href = pages.signin({ continue: location.pathname });
  parts.guest.append(ui.icon("info"), el("p", "", t(window.SVPStorage.say("svpLtrGuest"))), signIn);
  ui.enhance(parts.guest);
}
async function show() {
  if (!isOpen()) {
    if (here && picking) stopPicking();
    here = false;
    return;
  }
  document.title = `${t("watchLater")} - SuperVidPlayer`;
  const came = !here;
  here = true;
  await settings.ready;
  if (!isOpen()) return;
  drawGuest();
  if (!came && data) return update();
  update();
  await load(true, false); // someone may have watched some of it since
}
function restart() {
  loading?.abort();
  data = null;
  here = false;
  parts.guest.replaceChildren();
  void show();
}

export default function setup(host) {
  parts = Object.fromEntries(Array.from(host.querySelectorAll("[data-part]"), (node) => [node.dataset.part, node]));
  parts.title = host.querySelector("h1");
  parts.head.prepend(shape("clock"));
  for (const [id, [icon, key]] of Object.entries(SHOWS)) {
    const chip = textButton("mx-chip", icon, t(key));
    chip.append(el("span", "svp-ltr-many"));
    chip.value = id;
    chip.addEventListener("click", () => pages.go(addressOf({ ...readAddress(), show: id })));
    parts.tabs.append(chip);
  }
  parts.fit = rail(parts.tabs, parts.back, parts.forward);
  search = field("input", t("svpLtrFind"));
  search.box.classList.add("svp-ch-find");
  search.box.setAttribute("role", "search");
  search.input.autocomplete = "off";
  search.input.enterKeyHint = "search";
  search.box.querySelector(".mx-field-box").prepend(ui.icon("search"));
  search.input.addEventListener("input", () => choose({ q: search.input.value.trim() }));
  parts.find.append(search.box);
  parts.more = menuButton(t("videoOptions", { name: t("watchLater") }), () => {
    const watched = every().filter((video) => stateOf(video) === "watched");
    return [
      ...choices(data.list, () => {}).filter(([value]) => ["queue", "offline", "copy"].includes(value)),
      watched.length && ["watched", "eye-off", "playlistRemoveWatched", () => void remove(watched)],
      ["delete", "trash-2", "svpLtrClear", clear],
    ].filter(Boolean);
  });
  parts.more.hidden = true;
  parts.actions.append(parts.more);
  parts.select.addEventListener("click", () => (picking ? stopPicking() : startPicking()));
  parts.refresh.addEventListener("click", () => void pages.refresh(() => void load(), Boolean(data)));
  setupBar();
  ui.enhance(host);
  addEventListener("keydown", (event) => { // a menu or a dialog closes first
    if (event.key === "Escape" && picking && isOpen() && !event.defaultPrevented && !document.querySelector(".svp-card-menu:not([hidden]), .mu-modal:not([hidden]), .svp-popover:not([hidden])")) stopPicking(true);
  });

  document.addEventListener("svp-route-change", () => void show());
  addEventListener("popstate", () => void show());
  document.addEventListener("svp-preferences-change", restart);
  let again = 0;
  document.addEventListener("svp-playlists-change", () => { // from a video's menu
    if (working || !isOpen()) return;
    clearTimeout(again);
    again = setTimeout(() => { if (isOpen()) void load(true); }, 250);
  });
  document.addEventListener("svp-blocked-change", restart);
  let account = settings.accountId();
  document.addEventListener("svp-settings-change", () => { // signed in or out
    if (settings.accountId() === account) return;
    account = settings.accountId();
    restart();
  });
  void show();
}
