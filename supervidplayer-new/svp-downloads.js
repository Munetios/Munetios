/*!
 * New SuperVidPlayer Downloads (/downloads): videos saved in this browser, to watch without a connection. bootstrap.js
 * loads it with components/downloads.html, and svp-offline.js keeps and downloads them.
 *
 *   /downloads                  everything: what's downloading first, then what's ready
 *   /downloads?show=videos      just videos, or shorts, playlists, active (in progress), or failed
 *   /downloads?list=id          one downloaded playlist
 *   /downloads?q=               only what matches
 *
 * Cards stay while a download moves on, and only what changed is drawn again, so the keyboard keeps its place.
 */
import { link, note, shape } from "./svp-explore.js";
import * as offline from "./svp-offline.js";
import { bindTopbarButton } from "./svp-popover.js";
import { openDialog, whatFailed } from "./svp-search.js";
import { badge, bone, card, choiceChips, clock, closeMenus, confirm, el, field, iconButton, menuButton, openDownload, own, picture, QUALITIES, rail, size, swapIcon, textButton } from "./svp-videos.js";

const ui = window.MunetiosExpressive;
const settings = window.SVPSettings;
const pages = window.SVPPages;
const t = (key, vars) => ui.t(key, vars);
const number = (value) => new Intl.NumberFormat(ui.locale).format(value);
const some = (key, n) => t(`${key}${new Intl.PluralRules(ui.locale).select(n) === "one" ? "One" : "Other"}`, { n: number(n) });
const bytes = (value) => size(value) || new Intl.NumberFormat(ui.locale, { style: "unit", unit: "megabyte", unitDisplay: "short" }).format(0);
const day = (value) => new Intl.DateTimeFormat(ui.locale, { dateStyle: "medium" }).format(new Date(value));
const off = () => window.MunetiosOrgPolicies?.allowed?.("supervidplayer", "downloads") === false;

const WAITING = ["downloading", "queued", "paused"];
const SHOWS = {
  all: ["layout-grid", "svpDlTabAll"], active: ["arrow-down-to-line", "svpDlTabActive"], videos: ["clapperboard", "svpDlTabVideos"], shorts: ["zap", "svpDlTabShorts"],
  playlists: ["list-video", "svpDlTabPlaylists"], failed: ["circle-alert", "svpDlTabFailed"],
};
const EMPTY = { videos: "svpDlEmptyVideos", shorts: "svpDlEmptyShorts", playlists: "svpDlEmptyPlaylists", active: "svpDlEmptyActive", failed: "svpDlEmptyFailed" };
const timeOf = (entry) => Date.parse(entry.completedAt || entry.createdAt) || 0;
const byTitle = (a, b) => String(a.title).localeCompare(String(b.title), ui.locale);
const SORTS = {
  newest: ["downloadsSort_newest", (a, b) => timeOf(b) - timeOf(a)], oldest: ["svpDlSort_oldest", (a, b) => timeOf(a) - timeOf(b)], title: ["downloadsSort_title", byTitle],
  channel: ["svpDlSort_channel", (a, b) => String(a.channelName).localeCompare(String(b.channelName), ui.locale) || byTitle(a, b)],
  largest: ["svpDlSort_largest", (a, b) => usedBy(b) - usedBy(a)], smallest: ["svpDlSort_smallest", (a, b) => usedBy(a) - usedBy(b)],
};
const SEEN = { any: "downloadsFilter_all", unwatched: "svpDlFilter_unwatched", watched: "svpDlFilter_watched" };

/* ------------------------------------------------------------- the address */
const isOpen = () => pages.page() === "downloads";
function readAddress() {
  const params = new URLSearchParams(location.search);
  const show = params.get("show") || "";
  return { list: params.get("list")?.trim() || "", show: Object.hasOwn(SHOWS, show) ? show : "all", q: (params.get("q") || "").trim() };
}
const addressOf = ({ show = "all", q = "", list = "" }) => pages.downloads({ ...(list ? { list } : show !== "all" && { show }), ...(q && { q }) });

/* ------------------------------------------------------------- what's known about one */
const isFailed = (entry) => entry.state === "failed" || entry.state === "revoked";
const usedBy = (entry) => (entry.state === "done" ? entry.total || 0 : entry.state === "revoked" ? 0 : entry.bytes || 0);
function isShort(entry) {
  if (entry.kind) return entry.kind === "short";
  const { width, height } = entry.video || {};
  return entry.durationSeconds > 0 && entry.durationSeconds < 300 && width > 0 && height / width >= 1.7;
}
const qualityOf = (entry) => (entry.quality === "original" ? t("downloadOriginal") : `${entry.quality}p`);
const plain = (text) => String(text || "").normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase(ui.locale);
const watchAddress = (entry, list) => pages.watch({ v: entry.videoId, offline: "1", ...(list && { list }) });
const inShow = (entry, show) => ({ all: true, videos: entry.state === "done" && !isShort(entry), shorts: entry.state === "done" && isShort(entry), active: WAITING.includes(entry.state), failed: isFailed(entry), playlists: false })[show];
/** Such as "2 minutes left". */
function timeLeft(entry) {
  const seconds = (entry.total - entry.bytes) / entry.speed;
  if (!(entry.speed > 0) || !(seconds > 0)) return "";
  const [unit, value] = seconds >= 3600 ? ["hour", seconds / 3600] : seconds >= 60 ? ["minute", seconds / 60] : ["second", seconds];
  return t("downloadRemaining", { time: new Intl.NumberFormat(ui.locale, { style: "unit", unit, unitDisplay: "long", maximumFractionDigits: 0 }).format(Math.ceil(value)) });
}
function failedTo(what, error, key = "svpErrSave") {
  console.error(`SuperVidPlayer could not ${what}`, error);
  ui.toast(whatFailed(key, error), { type: "error" });
}

/* ------------------------------------------------------------- the page */
let parts;
let search;
let data = null; // { entries, lists, storage, facts: Map(key -> { place, until }) }
let sort = "newest";
let seen = "any";
let rows = false; // a list instead of a grid
let picking = null; // the keys that are selected, or null
let fit = () => {};
const cards = new Map(); // key of what it is -> { node, sign, update }
const pictures = new Map(); // video id -> its address, or a promise of it
const STYLE = "svp-downloads-style";
try { rows = localStorage.getItem(STYLE) === "list"; } catch { /* storage is blocked */ }

async function pictureOf(entry) {
  const id = entry.videoId;
  if (!pictures.get(id)) pictures.set(id, offline.thumbnail(id).catch(() => null));
  const url = await pictures.get(id);
  if (!url) pictures.delete(id); // it may still come
  return url || entry.thumbnail || "";
}
function thumbOf(entry) {
  const blank = () => el("span", "svp-result-blank", ui.icon(isShort(entry) ? "zap" : "play"));
  const thumb = el("div", "svp-result-thumb", blank());
  void pictureOf(entry).then((url) => { if (url) thumb.firstChild.replaceWith(picture(url, blank)); });
  return thumb;
}
const known = (entry) => data.facts.get(entry.key) || {};
const isWatched = (entry) => entry.durationSeconds > 0 && known(entry).place >= entry.durationSeconds * 0.95;

/* ------------------------------------------------------------- one that's ready */
function readyCard(entry, list) {
  const { place = 0, until } = known(entry);
  const thumb = thumbOf(entry);
  if (entry.durationSeconds) {
    const time = el("time", "svp-result-time", clock(entry.durationSeconds));
    time.dateTime = `PT${Math.floor(entry.durationSeconds)}S`;
    time.dir = "ltr";
    thumb.append(time);
    if (place > 0) {
      const bar = el("span", "svp-result-progress", el("span"));
      bar.firstChild.style.width = `${Math.min(100, place / entry.durationSeconds * 100)}%`;
      thumb.append(bar);
    }
  }
  const soon = until && until - Date.now() < 3 * 864e5; // it's said when it matters
  const node = card("svp-home-card svp-dnl-card liquid-glass", entry.title, (title) => [
    thumb,
    el("div", "svp-home-info", [
      el("div", "svp-result-text", [
        title,
        entry.channelName ? el("p", "svp-result-facts", own(entry.channelName)) : null,
        el("p", "svp-result-facts", [qualityOf(entry), size(entry.total)].filter(Boolean).join(" · ")),
        el("div", "svp-dnl-marks", [
          !until || until <= Date.now() ? badge("refresh-cw", t("downloadRenew")) : soon ? badge("clock", t("downloadExpires", { date: day(until) })) : badge("circle-check", t("downloadReady")),
          isWatched(entry) ? badge("eye", t("svpDlWatched")) : null,
        ]),
      ]),
      menuButton(t("videoOptions", { name: entry.title }), () => readyChoices(entry, list)),
    ]),
  ], null, watchAddress(entry, list));
  node.classList.toggle("is-short", isShort(entry));
  addCheck(node, entry);
  return { node };
}
function readyChoices(entry, list) {
  return [
    ["play", "play", "playerPlay", () => pages.go(watchAddress(entry, list))],
    ["online", "globe", "downloadOpenOnline", () => { pages.go(pages.watch({ v: entry.videoId })); scrollTo({ top: 0, behavior: "instant" }); }],
    ["quality", "sliders-horizontal", "downloadChangeQuality", (button) => openDownload({ ...entry.video, id: entry.videoId, title: entry.title, channelName: entry.channelName, durationSeconds: entry.durationSeconds, visibility: entry.visibility, kind: entry.kind, thumbnail: entry.thumbnail, allowDownload: false }, button)],
    ["details", "info", "downloadDetails", (button) => openDetails(entry, button)],
    ["delete", "trash-2", "downloadRemove", (button) => askRemove([entry], button)],
  ];
}
function openDetails(entry, returnTo) {
  const { until } = known(entry);
  const facts = [
    ["downloadDetailQuality", qualityOf(entry)], ["downloadDetailSize", bytes(entry.total || entry.bytes)],
    entry.completedAt && ["downloadDetailSaved", day(entry.completedAt)], entry.checkedAt && ["downloadDetailChecked", day(entry.checkedAt)],
    until && ["downloadDetailExpires", day(until)], ["downloadDetailCaptions", number((entry.captions || []).length)],
    ["svpDlDetailType", t(isShort(entry) ? "svpDlShortBadge" : "svpDlVideoBadge")],
  ].filter(Boolean);
  openDialog("svpDownloadDetails", "info", entry.title, [
    el("dl", "svp-dnl-facts", facts.map(([key, value]) => el("div", "", [el("dt", "", t(key)), el("dd", "", value)]))),
    el("p", "svp-search-explain", t(data.storage.persisted ? "downloadPersisted" : "downloadEvictionNote")),
  ], [], returnTo, { keep: true });
}

/* ------------------------------------------------------------- one that isn't ready yet, or failed */
function reasonOf(entry) {
  if (entry.state === "revoked") return t("downloadRevoked");
  if (entry.error === "quota") return t("downloadQuota");
  if (entry.error === "integrity") return t("errDownloadChunks");
  return t(["offline", "network"].includes(entry.error) ? "errDownloadResume" : "errDownload");
}
function workCard(entry, at, total) {
  const act = (icon, key, run) => {
    const button = iconButton("svp-dnl-act", icon, `${t(key)}: ${entry.title}`);
    button.title = t(key);
    button.addEventListener("click", async () => { try { await run(button); } catch (error) { failedTo("change the download", error, "errDownload"); } });
    return button;
  };
  const failed = isFailed(entry);
  const percent = el("span", "svp-dnl-percent");
  const facts = el("p", "svp-result-facts");
  const fill = el("span");
  const bar = el("div", "svp-dnl-bar", fill);
  bar.setAttribute("role", "progressbar");
  bar.setAttribute("aria-label", `${t("downloadProgress")}: ${entry.title}`);
  bar.setAttribute("aria-valuemin", "0");
  bar.setAttribute("aria-valuemax", "100");
  const thumb = thumbOf(entry);
  if (!failed) thumb.append(percent);
  const state = failed ? badge(entry.state === "revoked" ? "ban" : "circle-alert", reasonOf(entry))
    : badge({ downloading: "arrow-down-to-line", paused: "circle-pause", queued: "clock" }[entry.state], t({ downloading: "downloadsDownloading", paused: "downloadsPaused", queued: "downloadsQueued" }[entry.state]));
  const node = el("li", "svp-result svp-dnl-work liquid-glass", [
    thumb,
    el("div", "svp-result-text", [el("h3", "", own(entry.title)), el("div", "svp-dnl-marks", [state, facts]), failed ? null : bar]),
    el("div", "svp-dnl-acts", [
      entry.state === "failed" ? act("refresh-cw", "svpRetry", () => offline.resume(entry.key)) : null,
      ["downloading", "queued"].includes(entry.state) ? act("pause", "downloadPause", () => offline.pause(entry.key)) : null,
      entry.state === "paused" ? act("play", "downloadResume", () => offline.resume(entry.key)) : null,
      total > 1 ? menuButton(`${t("svpDlQueueOrder")}: ${entry.title}`, () => [
        at > 1 && ["first", "arrow-up-to-line", "svpDlMoveFirst", () => offline.move(entry.key, -Infinity)],
        at > 0 && ["up", "arrow-up", "svpDlMoveUp", () => offline.move(entry.key, -1)],
        at < total - 1 && ["down", "arrow-down", "svpDlMoveDown", () => offline.move(entry.key, 1)],
      ].filter(Boolean)) : null,
      act("x", failed ? "downloadRemove" : "svpCancel", () => removeNow([entry])),
    ]),
  ]);
  node.dataset.state = entry.state;
  addCheck(node, entry);
  /** The numbers change many times, without a new card. */
  function update(next) {
    const share = next.total ? Math.min(1, next.bytes / next.total) : 0;
    const said = new Intl.NumberFormat(ui.locale, { style: "percent", maximumFractionDigits: 0 }).format(share);
    percent.textContent = said;
    fill.style.width = `${share * 100}%`;
    bar.setAttribute("aria-valuenow", String(Math.round(share * 100)));
    bar.classList.toggle("is-preparing", next.state === "downloading" && Boolean(next.preparing));
    const blocked = next.state === "queued" && offline.network.blocked();
    facts.textContent = failed ? qualityOf(next)
      : next.state === "downloading" && next.preparing ? t("downloadPreparing")
        : blocked ? t({ offline: "svpDlWaitingOffline", wifi: "svpDlWaitingWifi", metered: "svpDlWaitingMetered" }[blocked])
          : [qualityOf(next), next.total ? `${bytes(next.bytes)} / ${bytes(next.total)}` : "", next.state === "downloading" && next.speed ? t("downloadSpeed", { speed: bytes(next.speed) }) : "", next.state === "downloading" ? timeLeft(next) : ""].filter(Boolean).join(" · ");
  }
  return { node, update };
}

/* ------------------------------------------------------------- a playlist */
const videosIn = (list) => data.entries.filter((entry) => entry.playlists?.includes(list.playlistId)).sort((a, b) => list.order.indexOf(a.videoId) - list.order.indexOf(b.videoId));
const listOpen = (id) => data.lists.find((list) => list.playlistId === id);
const listName = (list) => (list.playlistId === "WL" ? t("watchLater") : list.title);
const doneOf = (list) => videosIn(list).filter((entry) => entry.state === "done");
function playList(list) {
  const first = doneOf(list)[0];
  if (first) { pages.go(watchAddress(first, list.playlistId)); scrollTo({ top: 0, behavior: "instant" }); }
}
const askRemoveList = (list, button) => confirm({
  id: "svpDownloadRemove", icon: "trash-2", title: t("downloadRemoveTitle"), body: t("downloadRemovePlaylistBody"), action: t("downloadRemove"), returnTo: button, fail: "errDownloadRemove",
  async act() {
    await offline.removePlaylist(list.playlistId);
    if (readAddress().list) pages.go(addressOf({ show: "playlists" }));
    parts.title.focus({ preventScroll: true });
  },
});
function listCard(list) {
  const all = videosIn(list);
  const title = listName(list);
  const done = doneOf(list).length;
  const cover = thumbOf(all[0]);
  cover.append(el("span", "svp-result-time", [ui.icon("list-video"), el("span", "", some("svpDlPlaylistVideos", all.length))]));
  const go = iconButton("svp-pls-play", "play", `${t("svpChPlayAll")}: ${title}`);
  go.hidden = !done;
  go.addEventListener("click", () => playList(list));
  const node = card("svp-home-card svp-pls-card svp-dnl-list liquid-glass", title, (heading) => [
    el("div", "svp-pls-cover", [el("div", "svp-ch-stack", cover), go]),
    el("div", "svp-home-info", [
      el("div", "svp-result-text", [heading, el("p", "svp-result-facts", bytes(all.reduce((sum, entry) => sum + usedBy(entry), 0))), el("div", "svp-dnl-marks", done === all.length ? badge("circle-check", t("downloadReady")) : badge("arrow-down-to-line", t("downloadPlaylistDone", { n: number(done), total: number(all.length) })))]),
      menuButton(t("videoOptions", { name: title }), () => [
        done && ["play", "play", "svpChPlayAll", () => playList(list)],
        ["delete", "trash-2", "downloadRemove", (button) => askRemoveList(list, button)],
      ].filter(Boolean)),
    ]),
  ], null, addressOf({ list: list.playlistId }));
  return { node };
}

/* ------------------------------------------------------------- removing */
/** Removes unfinished ones right away. Their files aren't worth asking about. */
async function removeNow(entries) {
  try {
    await offline.removeMany(entries.map((entry) => entry.key));
    if (document.activeElement === document.body) parts.title.focus({ preventScroll: true });
  } catch (error) { failedTo("remove the download", error, "errDownloadRemove"); }
}
const askRemove = (entries, button, [title, body] = entries.length > 1 ? ["svpDlDeleteSelectedTitle", "svpDlDeleteSelectedBody"] : ["downloadRemoveTitle", "downloadRemoveBody"]) => confirm({
  id: "svpDownloadRemove", icon: "trash-2", title: t(title), body: t(body), action: t("remove"), returnTo: button, fail: "errDownloadRemove",
  async act() {
    const n = await offline.removeMany(entries.map((entry) => entry.key));
    ui.toast(some("svpDlDeleted", n), { icon: "trash-2" });
    if (picking) stopPicking();
    parts.title.focus({ preventScroll: true });
  },
});

/* ------------------------------------------------------------- selecting several */
function addCheck(node, entry) {
  const check = iconButton("svp-dnl-check", "circle", entry.title);
  check.setAttribute("role", "checkbox");
  check.setAttribute("aria-checked", "false");
  node.append(check);
  node.dataset.download = entry.key;
  node.addEventListener("click", (event) => {
    if (!picking) return;
    event.preventDefault();
    event.stopPropagation();
    picking[picking.has(entry.key) ? "delete" : "add"](entry.key);
    drawPicked();
  }, true);
}
const shownCards = () => [...parts.view.querySelectorAll("[data-download]")];
function drawPicked() {
  parts.view.classList.toggle("is-picking", Boolean(picking));
  parts.select.setAttribute("aria-pressed", String(Boolean(picking)));
  parts.bar.hidden = !picking;
  const keys = new Set();
  for (const node of shownCards()) {
    const { download: key } = node.dataset;
    const on = Boolean(picking?.has(key));
    if (on) keys.add(key);
    node.classList.toggle("is-picked", on);
    const check = node.querySelector(".svp-dnl-check");
    if (check.getAttribute("aria-checked") === String(on)) continue;
    check.setAttribute("aria-checked", String(on));
    swapIcon(check, on ? "circle-check" : "circle");
  }
  if (!picking) return;
  picking = keys;
  const said = some("svpDlSelected", keys.size);
  if (parts.bar.count.textContent !== said) parts.bar.count.textContent = said;
  parts.bar.remove_.disabled = !keys.size;
}
function stopPicking(focus) {
  picking = null;
  drawPicked();
  if (focus) parts.select.focus({ preventScroll: true });
}
function setupBar() {
  const count = parts.bar.count = el("p", "svp-ltr-count");
  count.setAttribute("aria-live", "polite");
  const close = iconButton("", "x", t("svpDlSelectDone"));
  close.title = t("svpDlSelectDone");
  close.addEventListener("click", () => stopPicking(true));
  const all = textButton("mx-btn", "check-check", t("svpDlSelectAll"));
  all.addEventListener("click", () => {
    const keys = shownCards().map((node) => node.dataset.download);
    picking = new Set(picking.size === new Set(keys).size ? [] : keys);
    drawPicked();
  });
  const gone = parts.bar.remove_ = textButton("mx-btn mx-btn-filled", "trash-2", t("remove"));
  gone.addEventListener("click", () => askRemove(data.entries.filter((entry) => picking.has(entry.key)), gone));
  parts.bar.append(close, count, all, gone);
}

/* ------------------------------------------------------------- storage */
function drawStorage() {
  const { entries, storage } = data;
  const sum = (all) => all.reduce((total, entry) => total + usedBy(entry), 0);
  const done = entries.filter((entry) => entry.state === "done");
  const pieces = [
    ["videos", "svpDlTabVideos", sum(done.filter((entry) => !isShort(entry)))], ["shorts", "svpDlTabShorts", sum(done.filter(isShort))],
    ["partial", "svpDlStoragePartial", sum(entries.filter((entry) => entry.state !== "done"))],
  ].filter(([, , value]) => value > 0);
  const used = pieces.reduce((total, [, , value]) => total + value, 0);
  const free = storage.quota ? Math.max(0, storage.quota - (storage.usage || 0)) : null;
  parts.storage.hidden = !entries.length;
  const sign = JSON.stringify([ui.locale, pieces.map(([kind, , value]) => [kind, size(value)]), size(free), storage.persisted]);
  if (parts.storage.hidden || parts.storage.dataset.sign === sign) return;
  parts.storage.dataset.sign = sign;
  const title = el("h2", "", [ui.icon("hard-drive"), el("span", "", t("downloadsStorage"))]);
  title.id = "svpDownloadsStorage";
  // Next to the space that's free, what's used can be too small to see, so each piece has some width
  const meter = el("div", "svp-dnl-meter", pieces.map(([kind, , value]) => { const piece = el("span", `is-${kind}`); piece.style.flexGrow = String(value); return piece; }));
  const room = el("span", "is-free");
  room.style.flexGrow = String(free ?? 0);
  meter.append(room);
  meter.setAttribute("aria-hidden", "true");
  const legend = [...pieces, ...(free === null ? [] : [["free", "svpDlStorageFree", free]])];
  parts.storage.replaceChildren(
    el("div", "svp-dnl-storage-head", [title, el("p", "svp-dnl-used", t("downloadsStorageUsed", { size: bytes(used) }))]),
    meter,
    el("ul", "svp-dnl-legend", legend.map(([kind, key, value]) => el("li", "", [el("span", `svp-dnl-dot is-${kind}`), el("span", "", t(key)), el("span", "svp-result-facts", bytes(value))]))),
    el("p", "svp-result-facts", t(storage.persisted ? "downloadPersisted" : "downloadEvictionNote")),
  );
}
function drawAlerts() {
  const { entries, storage } = data;
  const say = (icon, title, text, button) => el("div", "svp-fl-guest liquid-glass", [ui.icon(icon), el("div", "svp-result-text", [el("p", "", title), text ? el("p", "svp-result-facts", text) : null]), button]);
  const reason = offline.network.blocked();
  const limit = Number(offline.preferences().storageWarning) || 0;
  const over = limit && storage.used > limit;
  const waits = reason && reason !== "offline" && entries.some((entry) => entry.state === "queued");
  const sign = JSON.stringify([ui.locale, reason === "offline", waits && reason, over && limit]);
  if (parts.alerts.dataset.sign === sign) return;
  parts.alerts.dataset.sign = sign;
  parts.alerts.replaceChildren(...[
    reason === "offline" && say("wifi-off", t("svpDlOfflineTitle"), t("svpDlOfflineBody")),
    waits && say(reason === "wifi" ? "wifi" : "gauge", t(reason === "wifi" ? "svpDlWaitingWifi" : "svpDlWaitingMetered"), t("svpDlWaitingBody")),
    over && say("hard-drive", t("svpDlStorageOver", { size: bytes(limit) }), t("svpDlStorageOverBody")),
  ].filter(Boolean));
}

/* ------------------------------------------------------------- drawing */
/** The card for something, made again only when more than its numbers changed. */
function cardFor(id, sign, make) {
  const before = cards.get(id);
  if (before?.sign === sign) { before.used = true; return before; }
  if (before) closeMenus(before.node);
  const next = { ...make(), sign, used: true, was: before?.node };
  ui.enhance(next.node);
  cards.set(id, next);
  return next;
}
const inOrder = (a, b) => offline.rank(a) - offline.rank(b);
const signOf = (entry) => JSON.stringify([ui.locale, entry.state, entry.title, entry.quality, entry.error, entry.total && entry.state === "done", known(entry), entry.checkedAt]);
const ready = (entry, list = "") => cardFor(`${list}:${entry.key}`, signOf(entry), () => readyCard(entry, list)).node;
function work(entry, queue) {
  const at = queue.findIndex((one) => one.key === entry.key);
  const made = cardFor(`work:${entry.key}`, `${signOf(entry)}${at}/${queue.length}`, () => workCard(entry, at, at < 0 ? 0 : queue.length));
  made.update(entry);
  return made.node;
}
/** Puts these in a box, without touching the ones that are there already. */
function fill(box, nodes) {
  for (const node of [...box.children]) if (!nodes.includes(node)) node.remove();
  nodes.forEach((node, index) => { if (box.children[index] !== node) box.insertBefore(node, box.children[index] || null); });
}
const boxes = new Map(); // the sections of the view, by name
function section(name, heading, nodes, className, tools = []) {
  let box = boxes.get(name);
  if (!box) {
    const title = el("h2", "");
    title.id = `svpDownloads-${name}`;
    const node = el("section", "svp-ex-row svp-dnl-part", [el("div", "svp-home-row-head", [title, el("div", "svp-home-row-tools")]), el("ul", className)]);
    node.setAttribute("aria-labelledby", title.id);
    box = { node, title, tools: node.querySelector(".svp-home-row-tools"), list: node.lastChild, sign: "" };
    boxes.set(name, box);
  }
  box.title.textContent = heading;
  box.title.parentElement.hidden = !heading;
  const sign = JSON.stringify([ui.locale, tools.map(([key]) => key)]);
  if (box.sign !== sign) {
    box.sign = sign;
    box.tools.replaceChildren(...tools.map(([key, icon, act]) => { const button = textButton("mx-btn", icon, t(key)); button.addEventListener("click", () => void act(button)); return button; }));
    ui.enhance(box.tools);
  }
  fill(box.list, nodes);
  return box.node;
}
const inTurn = async (entries, act) => { try { for (const entry of entries) await act(entry.key); } catch (error) { failedTo("change the downloads", error, "errDownload"); } };

function draw() {
  if (!data) return;
  const state = readAddress();
  const { entries, lists } = data;
  const words = plain(state.q);
  const matches = (entry) => !words || plain(`${entry.title} ${entry.channelName}`).includes(words);
  const fitsSeen = (entry) => seen === "any" || isWatched(entry) === (seen === "watched");
  const focus = document.activeElement?.closest?.("[data-download]")?.dataset.download;
  const place = focus && [...document.activeElement.closest("[data-download]").querySelectorAll("a, button")].indexOf(document.activeElement);
  for (const one of cards.values()) one.used = false;

  const queue = entries.filter((entry) => WAITING.includes(entry.state)).sort(inOrder);
  const failed = entries.filter((entry) => isFailed(entry) && matches(entry));
  const done = entries.filter((entry) => entry.state === "done" && matches(entry) && fitsSeen(entry)).sort(SORTS[sort][1]);
  const list = state.list && listOpen(state.list);
  const some_ = lists.filter((one) => videosIn(one).length && (!words || plain(listName(one)).includes(words)));
  const grid = `svp-home-videos svp-dnl-grid`;
  const nodes = [];
  const add = (name, heading, items, className, tools) => { if (items.length) nodes.push(section(name, heading, items, className, tools)); };
  const active = () => {
    const shown = queue.filter(matches);
    const running = shown.filter((entry) => entry.state !== "paused");
    const paused = shown.filter((entry) => entry.state === "paused");
    add("active", t("svpDlTabActive"), shown.map((entry) => work(entry, queue)), "svp-dnl-works", [
      running.length && ["svpDlPauseAll", "pause", () => inTurn(data.entries.filter((entry) => ["downloading", "queued"].includes(entry.state)), offline.pause)],
      paused.length && ["svpDlResumeAll", "play", () => inTurn(data.entries.filter((entry) => entry.state === "paused"), offline.resume)],
    ].filter(Boolean));
  };
  const broken = () => add("failed", t("svpDlTabFailed"), failed.map((entry) => work(entry, [])), "svp-dnl-works", [
    failed.some((entry) => entry.state === "failed") && ["svpDlRetryAll", "refresh-cw", () => inTurn(data.entries.filter((entry) => entry.state === "failed"), offline.resume)],
    ["svpDlClearFailed", "trash-2", () => removeNow(data.entries.filter(isFailed))],
  ].filter(Boolean));
  if (list) {
    const inside = videosIn(list).filter(matches);
    add("list-work", "", inside.filter((entry) => entry.state !== "done").map((entry) => work(entry, isFailed(entry) ? [] : queue)), "svp-dnl-works");
    add("list", "", inside.filter((entry) => entry.state === "done").map((entry) => ready(entry, list.playlistId)), grid);
  } else {
    if (["all", "active"].includes(state.show)) active();
    if (["all", "failed"].includes(state.show)) broken();
    if (state.show === "playlists" || state.show === "all" && seen === "any") add("lists", state.show === "all" ? t("svpDlTabPlaylists") : "", some_.map((one) => {
      const inside = videosIn(one);
      return cardFor(`list:${one.key}`, JSON.stringify([ui.locale, one, inside.map((entry) => [entry.key, entry.state])]), () => listCard(one)).node;
    }), "svp-home-videos svp-pls-grid");
    if (["all", "videos", "shorts"].includes(state.show)) add("done", nodes.length ? t("downloadsDownloaded") : "", done.filter((entry) => inShow(entry, state.show)).map((entry) => ready(entry)), grid);
  }
  if (!nodes.length) nodes.push(emptyNote(state, list));
  drawListHead(list, nodes);
  fill(parts.view, nodes);
  parts.view.classList.toggle("is-rows", rows);
  for (const [id, one] of cards) if (!one.used) { closeMenus(one.node); cards.delete(id); }

  drawTop(state, queue);
  drawPicked();
  if (focus && !document.activeElement.closest("[data-download]")) { // its card was made again
    const node = parts.view.querySelector(`[data-download="${CSS.escape(focus)}"]`);
    const all = node ? [...node.querySelectorAll("a, button")].filter((one) => one.checkVisibility()) : [];
    (all[Math.min(place, all.length - 1)] || parts.title).focus({ preventScroll: true });
  }
}
let empty = { sign: "", node: null };
function emptyNote({ show, q, list: wanted }, list) {
  const sign = JSON.stringify([ui.locale, show, q, wanted, seen, data.entries.length > 0]);
  if (empty.sign === sign) return empty.node;
  const browse = () => link("mx-btn mx-btn-filled", show === "shorts" ? "zap" : "house", t("downloadsBrowse"), show === "shorts" ? pages.shorts() : pages.home());
  const node = wanted && !list ? note("list-video", t("svpDlEmptyPlaylists"), "", link("mx-btn mx-btn-filled", "download", t("downloads"), addressOf({})))
    : q || seen !== "any" && data.entries.length ? note("search-x", t("downloadsNoMatch"))
      : show === "all" ? note("download", t("downloadsEmpty"), t(offline.blocked ? "svpNoSaveDownloads" : "downloadsEmptyBody"), browse())
        : note(SHOWS[show][0], t(EMPTY[show]), t(`${EMPTY[show]}Body`), ["videos", "shorts"].includes(show) ? browse() : null);
  ui.enhance(node);
  empty = { sign, node };
  return node;
}
let listHead = { sign: "", node: null };
function drawListHead(list, nodes) {
  if (!list) return;
  const done = doneOf(list).length;
  const sign = JSON.stringify([ui.locale, list.playlistId, listName(list), done, videosIn(list).length]);
  if (listHead.sign !== sign) {
    const play = textButton("mx-btn mx-btn-filled", "play", t("svpChPlayAll"));
    play.disabled = !done;
    play.addEventListener("click", () => playList(list));
    const gone = textButton("mx-btn", "trash-2", t("downloadRemove"));
    gone.addEventListener("click", () => askRemoveList(list, gone));
    listHead = { sign, node: el("div", "svp-dnl-list-head", [
      link("mx-btn mx-btn-text svp-pls-back", "arrow-left", t("svpDlTabPlaylists"), addressOf({ show: "playlists" })),
      el("h2", "", own(listName(list))), el("p", "svp-result-facts", t("downloadPlaylistDone", { n: number(done), total: number(videosIn(list).length) })), el("div", "svp-fl-actions", [play, gone]),
    ]) };
    ui.enhance(listHead.node);
  }
  nodes.unshift(listHead.node);
}
function drawTop({ show, q, list }, queue) {
  const { entries, lists } = data;
  const done = entries.filter((entry) => entry.state === "done");
  parts.count.hidden = !entries.length;
  parts.count.textContent = [some("svpDlPlaylistVideos", done.length), queue.length && `${t("svpDlTabActive")}: ${number(queue.length)}`].filter(Boolean).join(" · ");
  parts.select.hidden = !entries.length;
  parts.tools.hidden = !entries.length || Boolean(list);
  const amounts = Object.fromEntries(Object.keys(SHOWS).map((id) => [id, id === "playlists" ? lists.filter((one) => videosIn(one).length).length : entries.filter((entry) => inShow(entry, id)).length]));
  for (const chip of parts.tabs.children) {
    chip.hidden = chip.value !== "all" && chip.value !== show && !amounts[chip.value];
    chip.querySelector(".svp-ltr-many").textContent = number(amounts[chip.value]);
    chip.setAttribute("aria-pressed", String(chip.value === show));
  }
  fit();
  parts.choices.hidden = done.length < 2 && seen === "any" || ["active", "failed", "playlists"].includes(show);
  parts.seen.hidden = seen === "any" && !done.some(isWatched);
  parts.clear.hidden = !done.some(isWatched);
  if (search.input.value.trim() !== q) search.input.value = q;
  drawStorage();
  drawAlerts();
}

/* ------------------------------------------------------------- reading them */
let reading = null;
let again = false;
/** Reads everything from this browser. While it reads, more changes wait for one more time. */
async function read() {
  if (reading) { again = true; return reading; }
  reading = (async () => {
    do {
      again = false;
      const [entries, lists, storage] = await Promise.all([offline.list(), offline.playlists(), offline.storage()]);
      const facts = new Map(await Promise.all(entries.filter((entry) => entry.state === "done").map(async (entry) => {
        const [place, license] = await Promise.all([offline.readProgress(entry.videoId), offline.verifyLicense(entry.license).catch(() => null)]);
        return [entry.key, { place, until: license ? license.exp * 1000 : 0 }];
      })));
      data = { entries, lists, storage, facts };
      const ids = new Set(entries.map((entry) => entry.videoId));
      for (const [id, url] of pictures) if (!ids.has(id)) { pictures.delete(id); void Promise.resolve(url).then((address) => address && URL.revokeObjectURL(address)); }
    } while (again);
  })().finally(() => { reading = null; });
  return reading;
}
function drawBones() {
  parts.view.replaceChildren(el("ul", "svp-home-videos svp-dnl-grid", Array.from({ length: 8 }, () => {
    const item = el("li", "svp-result svp-home-card svp-home-bone liquid-glass", [bone("svp-result-thumb"), el("div", "svp-result-text", [bone("svp-bone is-title"), bone("svp-bone is-short")])]);
    item.setAttribute("aria-hidden", "true");
    return item;
  })));
  parts.status.textContent = t("loading");
}
function problem(error) {
  console.error("SuperVidPlayer could not load the downloads", error);
  data = null;
  parts.body.hidden = true;
  parts.status.textContent = "";
  parts.message.hidden = false;
  pages.failed(parts.message, () => void show());
}
let timer = 0;
/** Something changed: at most a few times a second. */
function changed() {
  if (!isOpen() || timer || !data) return;
  timer = setTimeout(async () => {
    timer = 0;
    if (!isOpen() || !data) return;
    try { await read(); if (isOpen()) draw(); } catch (error) { problem(error); }
  }, 300);
}
async function show() {
  if (!isOpen()) {
    panel.close();
    if (picking) stopPicking();
    return;
  }
  document.title = `${t("downloads")} - SuperVidPlayer`;
  parts.message.hidden = true;
  parts.message.replaceChildren();
  parts.body.hidden = false;
  const blocked = off();
  parts.settings.hidden = blocked;
  if (blocked) { // someone's organization turned downloads off
    data = null;
    parts.count.hidden = parts.select.hidden = parts.tools.hidden = parts.storage.hidden = true;
    return parts.view.replaceChildren(note("ban", t("downloadsEmpty"), window.MunetiosOrgPolicies.message?.("off") || t("downloadRevoked")));
  }
  if (data) draw(); else drawBones();
  try {
    await offline.ready;
    await read();
    parts.status.textContent = "";
    if (isOpen()) draw();
  } catch (error) { problem(error); }
}

/* ------------------------------------------------------------- settings */
const GB = 1000 ** 3;
/** The groups of download settings, also for the Settings page. `returnTo` gets the keyboard back after a dialog. */
export function settingGroups(returnTo) {
  const prefs = offline.preferences();
  const set = (change) => offline.setPreferences(change);
  const group = (icon, key, ...content) => el("section", "svp-dnl-group", [el("h3", "", [ui.icon(icon), el("span", "", t(key))]), ...content]);
  const chips = (key, choices, chosen, act, about) => {
    const box = el("div", "svp-dnl-choice", [el("p", "", t(key)), choiceChips(t(key), choices, String(chosen), act), about ? el("p", "svp-result-facts", t(about)) : null]);
    return box;
  };
  const toggle = (key, about, on, act, able = true) => {
    const input = el("input");
    input.type = "checkbox";
    input.setAttribute("role", "switch");
    input.checked = on && able;
    input.disabled = !able;
    input.addEventListener("change", () => void act(input.checked));
    return el("li", "", el("label", "mx-list-item", [
      el("span", "mx-list-text", [el("span", "mx-list-title", t(key)), el("span", "mx-list-sub", t(able ? about : "downloadNetworkUnsupported"))]),
      el("span", "mx-switch", [input, el("span", "mx-switch-track", el("span", "mx-switch-thumb", ui.icon("check")))]),
    ]));
  };
  const notes = el("div", "svp-dnl-notes");
  const drawNotes = () => {
    if (!("Notification" in window)) return;
    if (Notification.permission !== "default") return notes.replaceChildren(el("p", "svp-result-facts", t(Notification.permission === "granted" ? "svpDlNotifyOn" : "svpDlNotifyBlocked")));
    const ask = textButton("mx-btn", "bell", t("downloadNotify"));
    ask.addEventListener("click", async () => { await Notification.requestPermission(); drawNotes(); });
    notes.replaceChildren(ask);
  };
  drawNotes();
  const keep = el("div", "svp-dnl-notes");
  void offline.storage().then(({ persisted }) => {
    if (persisted || !navigator.storage?.persist) return keep.replaceChildren(el("p", "svp-result-facts", t(persisted ? "downloadPersisted" : "downloadEvictionNote")));
    const button = textButton("mx-btn", "shield-check", t("svpDlPersist"));
    button.addEventListener("click", async () => {
      const granted = await navigator.storage.persist().catch(() => false);
      ui.toast(t(granted ? "downloadPersisted" : "svpDlPersistDenied"), { icon: granted ? "shield-check" : "info" });
      if (granted) keep.replaceChildren(el("p", "svp-result-facts", t("downloadPersisted")));
      changed();
    });
    keep.replaceChildren(button);
    ui.enhance(keep);
  }).catch(() => {});
  const all = textButton("mx-btn", "trash-2", t("downloadsRemoveAll"));
  all.disabled = true;
  void offline.list().then((entries) => { all.disabled = !entries.length; }, () => {});
  all.addEventListener("click", () => confirm({
    id: "svpDownloadRemoveAll", icon: "trash-2", title: t("downloadsRemoveAllTitle"), body: t("downloadsRemoveAllBody"), action: t("remove"), returnTo: returnTo(), fail: "errDownloadRemove",
    async act() { await offline.removeAll(); ui.toast(t("svpDlRemovedAll"), { icon: "trash-2" }); },
  }));
  const { network } = offline;
  return [
    group("sliders-horizontal", "svpDlGroupQuality",
      chips("downloadDefaultQuality", QUALITIES.map((one) => [one, one === "original" ? t("downloadOriginal") : `${one}p`]), prefs.quality, (quality) => set({ quality })),
      chips("downloadConcurrent", [1, 2, 3, 4, 6, 8].map((n) => [String(n), number(n)]), prefs.concurrency, (n) => set({ concurrency: Number(n) }))),
    group("wifi", "svpDlGroupNetwork", el("ul", "mx-list", [
      toggle("downloadWifiOnly", "svpDlWifiNote", prefs.wifiOnly, (wifiOnly) => set({ wifiOnly }), network.wifiDetectable),
      toggle("downloadPauseMetered", "svpDlMeteredNote", prefs.pauseMetered, (pauseMetered) => set({ pauseMetered }), network.meteredDetectable),
      toggle("downloadAutoResume", "svpDlAutoResumeNote", prefs.autoResume, (autoResume) => set({ autoResume })),
    ])),
    group("hard-drive", "svpDlGroupStorage",
      el("ul", "mx-list", toggle("downloadRemoveWatched", "svpDlRemoveWatchedNote", prefs.removeWatched, async (removeWatched) => {
        set({ removeWatched });
        const n = await offline.cleanupWatched();
        if (n) ui.toast(some("svpDlDeleted", n), { icon: "trash-2" });
      })),
      chips("svpDlStorageWarn", [0, 1, 2, 5, 10, 25, 50, 100, 250].map((n) => [String(n * GB), n ? size(n * GB) : t("svpDlStorageWarnOff")]), prefs.storageWarning || 0, (limit) => set({ storageWarning: Number(limit) }), "svpDlStorageWarnNote"),
      keep, el("div", "svp-dnl-notes", all)),
    group("captions", "svpDlGroupMore", el("ul", "mx-list", toggle("downloadCaptions", "svpDlCaptionsNote", prefs.captions, (captions) => set({ captions }))), notes),
  ];
}
const panel = bindTopbarButton("svpDownloadSettingsBtn", (wrapper) => {
  const close = iconButton("", "x", t("close"));
  close.addEventListener("click", () => wrapper.close(true));
  const box = el("div", "svp-popover svp-filter-panel svp-home-panel svp-dnl-panel", [
    el("div", "svp-filter-header", [el("h2", "svp-search-title", t("downloadSettings")), close]),
    ...settingGroups(() => parts.settings),
  ]);
  box.setAttribute("role", "dialog");
  box.setAttribute("aria-label", t("downloadSettings"));
  return { panel: box };
});

export default function setup(host) {
  parts = Object.fromEntries(Array.from(host.querySelectorAll("[data-part]"), (node) => [node.dataset.part, node]));
  parts.title = host.querySelector("h1");
  parts.settings = host.querySelector("#svpDownloadSettingsBtn");
  parts.head.prepend(shape("download"));
  for (const [id, [icon, key]] of Object.entries(SHOWS)) {
    const chip = textButton("mx-chip", icon, t(key));
    chip.append(el("span", "svp-ltr-many"));
    chip.value = id;
    chip.addEventListener("click", () => pages.go(addressOf({ show: id, q: readAddress().q })));
    parts.tabs.append(chip);
  }
  fit = rail(parts.tabs, parts.back, parts.forward);
  search = field("input", t("downloadsSearch"));
  search.box.classList.add("svp-ch-find");
  search.box.setAttribute("role", "search");
  search.input.autocomplete = "off";
  search.input.enterKeyHint = "search";
  search.box.querySelector(".mx-field-box").prepend(ui.icon("search"));
  search.input.addEventListener("input", () => { // without a step for Back at every letter
    history.replaceState(history.state, "", addressOf({ ...readAddress(), q: search.input.value.trim() }));
    draw();
  });
  parts.find.append(search.box);

  const choice = (icon, chips) => { const mark = ui.icon(icon); mark.setAttribute("aria-hidden", "true"); return el("div", "svp-ltr-choice", [mark, chips]); };
  parts.seen = choice("eye", choiceChips(t("downloadsFilter"), Object.entries(SEEN).map(([id, key]) => [id, t(key)]), seen, (id) => { seen = id; draw(); }));
  const look = iconButton("svp-dnl-look", rows ? "layout-grid" : "layout-list", "");
  const sayLook = () => { look.title = t(rows ? "downloadsView_grid" : "downloadsView_list"); look.setAttribute("aria-label", `${t("downloadsView")}: ${look.title}`); };
  sayLook();
  look.addEventListener("click", () => {
    rows = !rows;
    try { localStorage.setItem(STYLE, rows ? "list" : "grid"); } catch { /* storage is blocked */ }
    swapIcon(look, rows ? "layout-grid" : "layout-list");
    sayLook();
    draw();
  });
  parts.clear = textButton("mx-btn", "eye-off", t("svpDlDeleteWatched"));
  parts.clear.addEventListener("click", () => askRemove(data.entries.filter((entry) => entry.state === "done" && isWatched(entry)), parts.clear, ["svpDlDeleteWatchedTitle", "svpDlDeleteWatchedBody"]));
  parts.choices.append(choice("arrow-up-down", choiceChips(t("svpSortBy"), Object.entries(SORTS).map(([id, [key]]) => [id, t(key)]), sort, (id) => { sort = id; draw(); })), parts.seen, el("div", "svp-dnl-end", [parts.clear, look]));
  parts.select.addEventListener("click", () => { if (picking) return stopPicking(); picking = new Set(); drawPicked(); });
  setupBar();
  ui.enhance(host);
  addEventListener("keydown", (event) => { // a menu or a dialog closes first
    if (event.key === "Escape" && picking && isOpen() && !event.defaultPrevented && !document.querySelector(".svp-card-menu:not([hidden]), .mu-modal:not([hidden]), .svp-popover:not([hidden])")) stopPicking(true);
  });

  document.addEventListener("svp-route-change", () => void show());
  addEventListener("popstate", () => void show());
  document.addEventListener("svp-offline-change", changed);
  addEventListener("munetios-org-policies", () => void show());
  void show();
}
