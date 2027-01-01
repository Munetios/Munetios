/*!
 * New SuperVidPlayer videos: the cards on Home and in search results, and their More menu.
 * A video's card opens the watch page (/watch?v=, see svp-watch.js), a Short's opens Shorts (/shorts?v=, see svp-shorts.js), and a channel's name opens its page (/channel?c=, see
 * svp-channel.js), without loading the site again.
 *
 * The queue, playlists, blocked accounts and "Not interested" are the ones the current SuperVidPlayer uses: on the
 * account when signed in, or in this browser in the same format.
 */
import { closeLayer, near, openLayer, toggle } from "./svp-popover.js";
import { changeBlock, guestBlocks, loadBlocked } from "./svp-more.js";
import { openDialog, request, timeAgo, whatFailed } from "./svp-search.js";

const ui = window.MunetiosExpressive;
const settings = window.SVPSettings;
const t = (key, vars) => ui.t(key, vars);

export function el(tag, className, children = []) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.append(...[].concat(children).filter((child) => child !== null && child !== undefined));
  return node;
}
export function textButton(className, icon, text) {
  const node = el("button", className, [icon && ui.icon(icon), el("span", "", text)]);
  node.type = "button";
  return node;
}
/** A button's words. The press effect adds its own elements, first and last, so they're found by what they are. */
export const wordsOf = (button) => [...button.children].find((node) => node.matches("span, bdi") && !node.matches(".mu-ripple-layer, .mu-press-ring"));
/** Changes a button's icon. */
export const swapIcon = (button, icon) => button.querySelector(":scope > icon").replaceWith(ui.icon(icon));
export const own = (text) => { const node = el("bdi", "", text || ""); node.dir = "auto"; return node; };


/* ------------------------------------------------------------- cards */
export const safeMedia = (url) => (typeof url === "string" && (url.startsWith("/api/supervidplayer/media/") || url.startsWith(`blob:${location.origin}/`)) ? url : ""); // blob: is one of a download
const safePicture = (url) => (/^(data:image\/(png|jpeg|webp|gif);base64,|\/(?!\/)|https:)/i.test(url || "") ? url : "");
const compact = (value) => new Intl.NumberFormat(ui.locale, { notation: "compact", maximumFractionDigits: 1 }).format(value);
export function count(value, one, other) {
  const single = new Intl.PluralRules(ui.locale).select(value) === "one";
  return t(single ? one : other, { n: compact(value) });
}
export function clock(seconds) {
  const total = Math.floor(seconds);
  const [hours, minutes, rest] = [Math.floor(total / 3600), Math.floor(total / 60) % 60, total % 60];
  return `${hours ? `${hours}:${String(minutes).padStart(2, "0")}` : minutes}:${String(rest).padStart(2, "0")}`;
}
export function picture(url, fallback) {
  if (!url) return fallback();
  const image = el("img");
  image.alt = "";
  image.loading = "lazy";
  image.decoding = "async";
  image.addEventListener("load", () => image.classList.add("is-loaded"), { once: true });
  image.addEventListener("error", () => image.replaceWith(fallback()), { once: true });
  image.src = url;
  return image;
}
export function avatar(name, url, size) {
  const letter = () => document.createTextNode(Array.from(name || "?")[0].toUpperCase());
  const node = el("span", `mx-avatar ${size}`, picture(safePicture(url), letter));
  node.setAttribute("aria-hidden", "true");
  return node;
}
export function verified() {
  const node = ui.icon("badge-check");
  node.classList.add("svp-result-verified");
  node.removeAttribute("aria-hidden");
  node.setAttribute("role", "img");
  node.setAttribute("aria-label", t("svpVerified"));
  return node;
}
export const badge = (icon, text) => el("span", "svp-result-badge", [ui.icon(icon), el("span", "", text)]);

/** The address of a video's page. */
export const watchLink = (id, time = 0) => window.SVPPages.watch({ v: id, ...(time >= 1 && { t: String(Math.floor(time)) }) });
/** The same, inside a playlist, so its next videos follow. */
export const listLink = (id, list) => window.SVPPages.watch({ v: id, list });
/** The address of a video or a Short. */
const linkOf = (video, time) => (video.kind === "short" ? window.SVPPages.shorts({ v: video.id }) : watchLink(video.id, time));
/** Opens a video's page. */
export function watch(id, list) {
  window.SVPPages.go(list ? listLink(id, list) : watchLink(id));
  scrollTo({ top: 0, behavior: "instant" });
}
const cards = new Map(); // what the cards know about their videos, so the watch page can show it right away
export const knownVideo = (id) => cards.get(String(id));

/** Makes a link open without loading the site again. New tabs and windows still work. */
export function goes(link, address, act = () => { window.SVPPages.go(address); scrollTo({ top: 0, behavior: "instant" }); }) {
  link.href = address;
  link.addEventListener("click", (event) => {
    if (event.button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    act();
  });
  return link;
}
export const channelAddress = (id, handle, more = {}) => window.SVPPages.channel({ c: handle ? `@${handle}` : String(id), ...more });
/** A channel's name, as a link to its page. */
export const channelLink = (id, name, handle) => (id || handle ? goes(el("a", "svp-channel-link", own(name)), channelAddress(id, handle)) : own(name));
/** Its picture, as a link too. The name beside it is the one for the keyboard and screen readers. */
export function channelPicture(id, name, handle, url, size) {
  const face = avatar(name, url, size);
  if (!id && !handle) return face;
  const link = goes(el("a", `${face.className} svp-channel-face`, [...face.childNodes]), channelAddress(id, handle));
  link.tabIndex = -1;
  link.setAttribute("aria-hidden", "true");
  return link;
}

// The whole card is its title's link: to a video, or to `address`.
export function card(className, title, children, video, address) {
  const open = el("a", "svp-result-open", own(title));
  if (video) {
    cards.set(String(video.id), video);
    if (video.offline) goes(open, window.SVPPages.watch({ v: video.id, offline: "1", ...(video.list && { list: video.list }) }));
    else if (video.list) goes(open, listLink(video.id, video.list), () => watch(video.id, video.list));
    else if (video.kind === "short") goes(open, linkOf(video));
    else goes(open, watchLink(video.id), () => watch(video.id));
  } else goes(open, address);
  const item = el("li", `svp-result ${className}`, children(el("h3", "", open)));
  item.addEventListener("click", (event) => {
    if (event.target.closest(".svp-result-open")) window.MunetiosUI.press(item);
    else if (event.target.closest(".svp-result-thumb") && !event.target.closest("a, button")) open.click(); // the picture, clicked by a script
  });
  return item;
}

/** One video or Short. `from` is where it came from, for its menu, such as "queue". `page` is "home", "results", "watch" or "channel": Home's has the pieces of a grid card, and recommendation choices, and a channel's own page doesn't repeat its name. */
export function videoCard(video, short, page = "results", from = page) {
  if (short) video = { ...video, kind: "short" }; // some are only Shorts by their shape and length
  const length = Number(video.durationSeconds) || 0;
  const live = video.kind === "live" && !length;
  const soon = video.premiere === true && video.premiereStartsInMs > 0;
  const thumb = el("div", "svp-result-thumb", picture(safeMedia(video.thumbnail), () => el("span", "svp-result-blank", ui.icon(short ? "zap" : "play"))));
  if (live) thumb.append(el("span", "svp-result-time is-live", [ui.icon("radio"), el("span", "", t("live"))]));
  else if (length && !short) {
    const time = el("time", "svp-result-time", clock(length));
    time.dateTime = `PT${Math.floor(length)}S`;
    time.dir = "ltr";
    thumb.append(time);
  }
  const watched = length ? Math.min(1, (Number(video.playbackProgress?.positionSeconds) || 0) / length) : 0;
  if (watched > 0) {
    const bar = el("span", "svp-result-progress", el("span"));
    bar.firstChild.style.width = `${watched * 100}%`;
    thumb.append(bar);
  }
  const facts = [];
  if (Number.isFinite(Number(video.viewCount ?? NaN))) facts.push(count(Number(video.viewCount), "svpViewsOne", "viewsCount"));
  const when = !soon && timeAgo(video.publishedAt || video.createdAt);
  if (when) facts.push(when);
  const stats = el("p", "svp-result-facts", facts.join(" · "));
  if (short) return tag(card("svp-result-short", video.title, (title) => [thumb, el("div", "svp-result-text", [title, stats]), moreButton(video, from)], video), video);

  const match = video.transcriptMatch;
  let quote = null;
  if (match) {
    const at = el("time", "", clock(match.start));
    at.dateTime = `PT${Math.floor(match.start)}S`;
    at.dir = "ltr";
    const said = el("q", "", match.quote);
    said.dir = "auto";
    if (match.language) said.lang = match.language;
    quote = el("p", "svp-result-quote", [at, " ", said]);
  }
  const badges = [
    soon && badge("clock", t("svpPremiere")),
    video.visibility === "followers_only" && badge("users", t("visibility_followers_only")),
    video.followedGame && badge("gamepad-2", video.followedGame),
    video.captions?.length && badge("captions", t("svpWithCaptions")),
  ].filter(Boolean);
  const about = video.description?.trim() && !match ? el("p", "svp-result-about", video.description.trim()) : null;
  if (about) about.dir = "auto";
  const face = () => channelPicture(video.channelId, video.channelName, video.channelHandle, video.channelAvatar, "mx-avatar-sm");
  const channel = [channelLink(video.channelId, video.channelName, video.channelHandle), video.channelVerified ? verified() : null];
  if (page === "channel") {
    return tag(card("svp-home-card svp-ch-card liquid-glass", video.title, (title) => [thumb, el("div", "svp-home-info", [
      el("div", "svp-result-text", [title, stats, about, badges.length ? el("div", "svp-result-badges", badges) : null]),
      moreButton(video, page),
    ])], video), video);
  }
  if (page === "watch") {
    return tag(card("svp-watch-card", video.title, (title) => [thumb, el("div", "svp-result-text", [title, el("div", "svp-result-channel", channel), stats, badges.length ? el("div", "svp-result-badges", badges) : null]), moreButton(video, from)], video), video);
  }
  if (page === "home") {
    return tag(card("svp-home-card liquid-glass", video.title, (title) => [thumb, el("div", "svp-home-info", [
      face(),
      el("div", "svp-result-text", [title, el("div", "svp-result-channel", channel), stats, about, badges.length ? el("div", "svp-result-badges", badges) : null]),
      moreButton(video, from),
    ])], video), video);
  }
  return tag(card("svp-result-video liquid-glass", video.title, (title) => [thumb, el("div", "svp-result-text", [
    title,
    stats,
    el("div", "svp-result-channel", [face(), ...channel]),
    quote || about,
    badges.length ? el("div", "svp-result-badges", badges) : null,
  ]), moreButton(video, from)], video), video);
}
function tag(item, video) {
  item.dataset.video = video.id;
  item.dataset.channel = video.channelId || "";
  return item;
}
export const bone = (className) => el("span", `mx-skeleton ${className}`);
export const lines = (...names) => el("div", "svp-result-text", names.map((name) => bone(`svp-bone ${name}`)));


/* ------------------------------------------------------------- what isn't shown */
const read = (key) => { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } };
const write = (key, value) => localStorage.setItem(key, JSON.stringify(value));

const blocked = new Set(); // channel ids
let blocksLoad = null;
let blocksFor; // the account they belong to
document.addEventListener("svp-settings-change", () => {
  if (blocksFor === undefined || settings.accountId() === blocksFor) return;
  blocksFor = undefined;
  blocksLoad = null;
  for (const set of [blocked, hidden.videos, hidden.channels]) set.clear();
});
/** Resolves when the blocked accounts are known. If they can't be loaded, everything shows, and the next call tries again. */
export function blocksReady() {
  return (blocksLoad ||= settings.ready.then(async () => {
    blocksFor = settings.accountId();
    if (!settings.signedIn()) for (const kind of ["videos", "channels"]) for (const id of guestHidden()[kind]) hidden[kind].add(String(id)); // the server knows an account's
    const items = settings.signedIn() ? (await loadBlocked()).items : guestBlocks();
    for (const item of items) blocked.add(String(item.id));
  }).catch((error) => { console.error("SuperVidPlayer could not load the blocked accounts", error); blocksLoad = null; }));
}
document.addEventListener("svp-blocked-change", ({ detail }) => { blocked[detail.blocked ? "add" : "delete"](detail.id); });

const HIDDEN_KEY = "svp-recommendation-feedback"; // signed out: { videos: [], channels: [] }; an account's is on the server
export const guestHidden = () => {
  const saved = read(HIDDEN_KEY);
  return { videos: Array.isArray(saved?.videos) ? saved.videos : [], channels: Array.isArray(saved?.channels) ? saved.channels : [] };
};
const hidden = { videos: new Set(), channels: new Set() }; // since this page opened
/** Is this video allowed on the page? Home also leaves out what someone isn't interested in. */
export function shown(video, page = "results") {
  if (blocked.has(String(video.channelId))) return false;
  return page !== "home" || !hidden.videos.has(String(video.id)) && !hidden.channels.has(String(video.channelId));
}
export async function recommend(action, id) {
  const kind = action.includes("channel") ? "channels" : "videos";
  const back = action.startsWith("restore");
  if (settings.signedIn()) await request("/recommendations/feedback", { method: "POST", body: { action, [kind === "channels" ? "channelId" : "videoId"]: id } });
  else {
    const saved = guestHidden();
    saved[kind] = [...saved[kind].filter((item) => item !== id), ...(back ? [] : [id])];
    write(HIDDEN_KEY, saved);
  }
  hidden[kind][back ? "delete" : "add"](String(id));
}
/** Forgets every "Not interested" and "Don't recommend channel". */
export async function forgetHidden() {
  if (settings.signedIn()) await request("/recommendations/feedback", { method: "POST", body: { action: "clear" } });
  else write(HIDDEN_KEY, { videos: [], channels: [] });
  hidden.videos.clear();
  hidden.channels.clear();
}

// Takes cards off the page, and returns what puts them back in the same places
export function takeAway(selector) {
  const quick = window.SVPSettings.calm();
  const places = [...document.querySelectorAll(selector)].map((node) => ({ node, mark: document.createComment("") }));
  let gone = false;
  let undone = false;
  const changed = () => document.dispatchEvent(new Event("svp-cards-change"));
  function remove() {
    if (undone) return;
    gone = true;
    for (const { node, mark } of places) { node.replaceWith(mark); node.classList.remove("is-leaving"); }
    changed();
  }
  for (const { node } of places) node.classList.add("is-leaving");
  if (quick) remove();
  else setTimeout(remove, 240);
  return () => {
    undone = true;
    for (const { node, mark } of places) {
      node.classList.remove("is-leaving");
      if (gone && mark.isConnected) mark.replaceWith(node);
    }
    changed();
  };
}

/* ------------------------------------------------------------- queue and playlists */
const queueKey = () => `svp-queue:${settings.accountId() || "guest"}`;
/** What plays next: [{ id, title, thumbnail, channelName, durationSeconds }] */
export const queued = () => { const saved = read(queueKey()); return Array.isArray(saved) ? saved.filter((item) => item?.id) : []; };
export function unqueue(id) {
  write(queueKey(), queued().filter((item) => String(item.id) !== String(id)));
  document.dispatchEvent(new CustomEvent("svp-queue-change"));
}
/** Adds these to the end of the queue. */
export function queueAll(videos) {
  try {
    for (const video of videos) addToQueue(video, false);
    ui.toast(t("queueAdded"), { icon: "list-end" });
  } catch (error) { failed("change the queue", error); }
}
function addToQueue(video, next) {
  const key = queueKey();
  const saved = read(key);
  const item = { id: String(video.id), title: video.title, thumbnail: safeMedia(video.thumbnail) || null, channelName: video.channelName, durationSeconds: video.durationSeconds };
  const others = (Array.isArray(saved) ? saved : []).filter((other) => other?.id !== item.id);
  write(key, next ? [item, ...others] : [...others, item]);
  document.dispatchEvent(new CustomEvent("svp-queue-change"));
}

/** Plays these videos: the first one now, and the others before what's already in the queue. */
export function playAll(videos) {
  const ids = new Set(videos.map((video) => String(video.id)));
  const next = videos.slice(1).map((video) => ({ id: String(video.id), title: video.title, thumbnail: safeMedia(video.thumbnail) || null, channelName: video.channelName, durationSeconds: video.durationSeconds }));
  try {
    write(queueKey(), [...next, ...queued().filter((item) => !ids.has(String(item.id)))]);
    document.dispatchEvent(new CustomEvent("svp-queue-change"));
  } catch (error) { return failed("change the queue", error); }
  watch(videos[0].id);
}

const GUEST_PLAYLISTS = "svp-guest-playlists"; // { id: playlist }, with Watch later under WL
export const guestLists = () => read(GUEST_PLAYLISTS) || {};
export function saveGuestList(id, change, title = "", values = {}) {
  const lists = guestLists();
  const list = lists[id] || { id, title, name: title, visibility: "private", isOwner: true, videos: [], watchLater: id === "WL", sort: "manual" };
  Object.assign(list, values);
  if (values.title) list.name = values.title;
  list.videos = change(list.videos || []);
  list.updatedAt = new Date().toISOString();
  write(GUEST_PLAYLISTS, { ...lists, [id]: list });
}
/** What a signed-out playlist keeps about a video. */
export function listSnapshot({ id, title, durationSeconds, thumbnail, channelId, channelName, channelHandle, publishedAt, kind, viewCount }) {
  return { id: String(id), title, durationSeconds, thumbnail, channelId, channelName, channelHandle, publishedAt, kind, viewCount };
}
function putInGuestList(id, video, add, title) {
  saveGuestList(id, (videos) => {
    const others = videos.filter((item) => item.id !== String(video.id));
    if (!add) return others;
    return [...others, listSnapshot(video)];
  }, title);
}
const playlists = (body) => request("/playlists", { method: "POST", body });
async function watchLater(video, add) {
  if (settings.signedIn()) await playlists({ action: "watch-later", videoId: String(video.id), ...(add ? {} : { remove: true }) });
  else putInGuestList("WL", video, add);
  listsChanged();
}
async function inPlaylist(id, video, add) {
  if (settings.signedIn()) await playlists({ action: add ? "add" : "remove", id, videoId: String(video.id), videoIds: [String(video.id)] });
  else putInGuestList(id, video, add);
  listsChanged();
}
const listsChanged = () => document.dispatchEvent(new Event("svp-playlists-change"));
async function createPlaylist(title, visibility, video) {
  if (settings.signedIn()) return (await playlists({ action: "create", title, visibility, videoIds: [String(video.id)] })).playlist;
  const id = `guest-${crypto.randomUUID()}`;
  putInGuestList(id, video, true, title);
  return guestLists()[id];
}
async function loadPlaylists(video) {
  if (settings.signedIn()) return (await request(`/playlists?${new URLSearchParams({ mine: "1", contains: video.id })}`)).playlists || [];
  return Object.values(guestLists()).filter((list) => !list.watchLater).map((list) => ({ ...list, containsVideo: list.videos.some((item) => item.id === String(video.id)) }));
}

/* ------------------------------------------------------------- rows that scroll sideways */
/** Makes two arrow buttons scroll a row. They hide when everything fits, and Previous only shows after scrolling. */
export function rail(row, back, next) {
  const update = () => {
    const room = row.scrollWidth - row.clientWidth;
    const at = Math.abs(row.scrollLeft);
    const focused = document.activeElement === back;
    next.hidden = room < 2;
    next.disabled = at > room - 2;
    back.hidden = next.hidden || at < 2;
    if (focused && back.hidden) next.focus({ preventScroll: true });
  };
  const move = (way) => row.scrollBy({
    left: way * (getComputedStyle(row).direction === "rtl" ? -1 : 1) * row.clientWidth * 0.8,
    behavior: window.SVPSettings.calm() ? "instant" : "smooth",
  });
  back.addEventListener("click", () => move(-1));
  next.addEventListener("click", () => move(1));
  row.addEventListener("scroll", update, { passive: true });
  new ResizeObserver(update).observe(row);
  return update;
}
export function iconButton(className, icon, label) {
  const button = el("button", `mx-icon-btn ${className}`, ui.icon(icon));
  button.type = "button";
  button.setAttribute("aria-label", label);
  return button;
}

/* ------------------------------------------------------------- dialogs */
/** A text box with its label. */
export function field(tag, label, value = "", help = "") {
  const input = el(tag);
  if (tag === "input") input.type = "text";
  else input.rows = 3;
  input.dir = "auto";
  input.placeholder = " ";
  input.value = value;
  const box = el("label", "mx-field", [el("span", "mx-field-box", el("span", "mx-field-control", [input, el("span", "mx-field-label", label)])), help ? el("span", "mx-field-help", help) : null]);
  return { box, input };
}
export function choiceChips(label, choices, chosen, onChoose) {
  const group = el("div", "svp-filter-chips", choices.map(([value, text]) => {
    const check = ui.icon("check");
    check.classList.add("mx-chip-check");
    const chip = el("button", "mx-chip", [check, el("span", "", text)]);
    chip.type = "button";
    chip.value = value;
    chip.setAttribute("aria-pressed", String(value === chosen));
    if (onChoose) chip.addEventListener("click", () => onChoose(value));
    return chip;
  }));
  group.dataset.select = "single";
  group.setAttribute("role", "group");
  group.setAttribute("aria-label", label);
  return group;
}
const note = () => { const node = el("p", "svp-dialog-error"); node.setAttribute("role", "alert"); return node; };
const close = (modal) => window.MunetiosUI.closeModal(modal);
const main = (icon, text) => textButton("mx-btn mx-btn-filled", icon, text);
function failed(what, error, key = "svpErrSave") {
  console.error(`SuperVidPlayer could not ${what}`, error);
  ui.toast(whatFailed(key, error), { type: "error" });
}
/** Asks first. `act` runs when the person agrees; if it fails, the dialog stays and says why. `fail` is what it says, or a
    function that says it. */
export function confirm({ id, icon, title, body, action, act, returnTo, fail = "svpErrRemove" }) {
  const yes = main(icon, action);
  const error = note();
  const modal = openDialog(id, icon, title, [el("p", "svp-search-explain", body), error], [yes], returnTo);
  yes.addEventListener("click", async () => {
    yes.disabled = true;
    error.textContent = "";
    try {
      await act();
      close(modal);
    } catch (problem) {
      console.error("SuperVidPlayer could not do that", problem);
      if (typeof fail === "function") fail(problem); else error.textContent = whatFailed(fail, problem);
      yes.disabled = false;
    }
  });
}

export function openPlaylists(video, returnTo) {
  const list = el("ul", "svp-playlist-list", Array.from({ length: 3 }, () => el("li", "", bone("svp-playlist-bone"))));
  const error = note();
  const name = field("input", t("playlistTitle"));
  const access = settings.signedIn() ? choiceChips(t("visibility"), ["private", "unlisted", "public"].map((value) => [value, t(`visibility_${value}`)]), "private") : null;
  const make = main("plus", t("createPlaylist"));
  const form = el("section", "svp-playlist-new", [el("h3", "", t("playlistCreateNew")), name.box, access, make]);
  const modal = openDialog("svpPlaylistModal", "list-plus", t("svpAddToPlaylist"), [list, error, form], [], returnTo);
  modal.querySelector("[data-mu-close]").textContent = t("done");
  const attempt = async (work, undo) => {
    error.textContent = "";
    try { await work(); } catch (problem) {
      console.error("SuperVidPlayer could not change the playlist", problem);
      error.textContent = whatFailed("svpErrPlaylist", problem);
      undo?.();
    }
  };
  const row = (playlist) => {
    const box = el("input");
    box.type = "checkbox";
    box.checked = Boolean(playlist.containsVideo);
    box.addEventListener("change", async () => {
      box.disabled = true;
      await attempt(() => inPlaylist(playlist.id, video, box.checked), () => { box.checked = !box.checked; });
      box.disabled = false;
    });
    return el("li", "", el("label", "mx-check", [box, own(playlist.title || playlist.name)]));
  };
  const load = () => attempt(async () => {
    const found = await loadPlaylists(video);
    list.replaceChildren(...(found.length ? found.map(row) : [el("li", "svp-search-explain", t("playlistsEmpty"))]));
  }, () => {
    const retry = textButton("mx-btn", "refresh-cw", t("retry"));
    retry.addEventListener("click", load);
    list.replaceChildren(el("li", "", retry));
  });
  make.addEventListener("click", async () => {
    const title = name.input.value.trim();
    if (!title) { error.textContent = t("svpNeedName"); return name.input.focus(); }
    make.disabled = true;
    await attempt(async () => {
      const playlist = await createPlaylist(title, access?.querySelector("[aria-pressed=true]")?.value || "private", video);
      listsChanged();
      if (!list.querySelector("input")) list.replaceChildren();
      list.prepend(row({ ...playlist, containsVideo: true }));
      name.input.value = "";
      ui.toast(t("playlistSavedTo", { name: title }), { icon: "check" });
    });
    make.disabled = false;
  });
  void load();
}

export const canDownload = (video) => video.allowDownload !== false || video.isOwner || video.canManage;
/** Such as "1.2 GB". */
export function size(bytes) {
  if (!(bytes > 0)) return "";
  const units = ["byte", "kilobyte", "megabyte", "gigabyte", "terabyte"];
  const step = Math.min(units.length - 1, Math.floor(Math.log10(bytes) / 3));
  return new Intl.NumberFormat(ui.locale, { style: "unit", unit: units[step], unitDisplay: "short", maximumFractionDigits: 1 }).format(bytes / 1000 ** step);
}
/** Downloads for watching in SuperVidPlayer without a connection, or an MP4 file. */
export function openDownload(video, returnTo) {
  const mp4 = canDownload(video);
  let offline = true;
  let options = null;
  let engine = null;
  const list = el("div", "svp-choice-list", Array.from({ length: 3 }, () => bone("svp-playlist-bone")));
  list.setAttribute("role", "radiogroup");
  list.setAttribute("aria-label", t("downloadQuality"));
  const status = note();
  const go = main("download", t("svpDownload"));
  go.disabled = true;
  const about = el("p", "svp-search-explain");
  const kinds = choiceChips(t("svpDownload"), [["offline", t("downloadOffline")], ["mp4", t("downloadMp4")]], "offline", (kind) => { offline = kind === "offline"; draw(); });
  kinds.hidden = !mp4;
  const modal = openDialog("svpDownloadModal", "download", t("svpDownload"), [kinds, list, about, status], [go], returnTo);
  function draw() {
    about.textContent = t(offline ? "downloadOfflineNote" : "downloadMp4Note");
    status.textContent = "";
    if (!options) return;
    go.disabled = !(offline ? options.offline : options.mp4) || !list.querySelector("input");
    if (go.disabled) status.textContent = t(offline ? "downloadOfflineUnavailable" : "downloadMp4Unavailable");
  }
  draw();
  void (async () => {
    try {
      [options, engine] = await Promise.all([request(`/downloads/options?${new URLSearchParams({ video: video.id })}`), import("./svp-offline.js")]);
      const choices = [...options.qualities].sort((a, b) => b.height - a.height).map((item) => [item.quality, item.label, item.size]);
      if (options.original) choices.unshift(["original", t("downloadOriginal"), options.original.size]);
      const fit = fitting(choices.map(([value]) => value), engine.preferences().quality);
      list.replaceChildren(...choices.map(([value, label, bytes]) => {
        const radio = el("input");
        radio.type = "radio";
        radio.name = "svpDownloadQuality";
        radio.value = value;
        radio.checked = value === fit;
        return el("label", "mx-radio", [radio, el("span", "", label), el("span", "svp-choice-note", size(bytes))]);
      }));
      draw();
      if (!options.offline && options.mp4 && mp4) kinds.querySelector('[value="mp4"]')?.click(); // the only one there is
    } catch (error) {
      console.error("SuperVidPlayer could not load the download options", error);
      list.replaceChildren();
      status.textContent = t("errDownload");
    }
  })();
  go.addEventListener("click", async () => {
    const quality = list.querySelector("input:checked").value;
    go.disabled = true;
    try {
      if (offline) {
        await engine.ready;
        await engine.download(video, quality);
        return close(modal);
      }
      while (modal.isConnected && !modal.hidden) {
        const file = await request("/downloads/mp4", { method: "POST", body: { videoId: String(video.id), quality } });
        if (file.state === "ready") {
          const link = el("a");
          link.href = file.url;
          link.download = "";
          document.body.append(link);
          link.click();
          link.remove();
          close(modal);
          return ui.toast(t("downloadMp4Started"), { icon: "download" });
        }
        status.textContent = t("downloadPreparing");
        await new Promise((next) => setTimeout(next, 3000));
      }
    } catch (error) {
      console.error("SuperVidPlayer could not download the video", error);
      status.textContent = t("errDownload");
      go.disabled = false;
    }
  });
}

/** The quality someone wants, or the closest one below it. */
const fitting = (qualities, wanted) => qualities.find((one) => one === String(wanted)) || qualities.find((one) => Number(one) <= (Number(wanted) || Infinity)) || qualities.at(-1);
/** The words for one, where there are some. */
const wordsFor = (key, n) => (new Intl.PluralRules(ui.locale).select(n) === "one" ? `${key}One` : key);
/** Downloads a playlist's videos, each in the chosen quality or the closest one below it. */
export async function openDownloadList(playlist, videos, returnTo) {
  const engine = await import("./svp-offline.js");
  await engine.ready;
  const known = new Map(); // video id -> its options
  const status = note();
  const guess = el("p", "svp-search-explain", t("loading"));
  guess.setAttribute("role", "status");
  let quality = String(engine.preferences().quality);
  const chips = choiceChips(t("downloadQuality"), QUALITIES.map((one) => [one, one === "original" ? t("downloadOriginal") : `${one}p`]), quality, (one) => { quality = one; estimate(); });
  const go = main("download", t("playlistDownload"));
  go.disabled = true;
  const modal = openDialog("svpDownloadListModal", "download", t("playlistDownload"), [chips, guess, el("p", "svp-search-explain", t("downloadOfflineNote")), status], [go], returnTo);
  const ready = () => videos.filter((video) => known.get(String(video.id))?.offline);
  const choiceOf = (video) => {
    const options = known.get(String(video.id));
    if (quality === "original" && options.original) return ["original", options.original.size];
    const sorted = [...options.qualities].sort((a, b) => b.height - a.height);
    const one = fitting(sorted.map((item) => item.quality), quality === "original" ? Infinity : quality);
    return one ? [one, sorted.find((item) => item.quality === one).size] : ["original", options.original?.size];
  };
  function estimate() {
    const some = ready();
    guess.textContent = t(wordsFor("downloadEstimate", some.length), { n: new Intl.NumberFormat(ui.locale).format(some.length), size: size(some.reduce((sum, video) => sum + (Number(choiceOf(video)[1]) || 0), 0)) || size(1) });
    const left = videos.length - some.length;
    status.textContent = left ? t(wordsFor("playlistDownloadSkipped", left), { n: new Intl.NumberFormat(ui.locale).format(left) }) : "";
    go.disabled = !some.length;
  }
  for (let at = 0; at < videos.length && modal.isConnected && !modal.hidden; at += 6) { // a few at a time
    await Promise.all(videos.slice(at, at + 6).map(async (video) => {
      try { known.set(String(video.id), await request(`/downloads/options?${new URLSearchParams({ video: video.id })}`)); } catch (error) { console.error("SuperVidPlayer could not load the download options", error); }
    }));
  }
  estimate();
  go.addEventListener("click", async () => {
    go.disabled = true;
    try {
      const some = ready();
      const { queued } = await engine.downloadPlaylist({ ...playlist, videos: some }, some.map((video) => video.id), (video) => choiceOf(video)[0]);
      close(modal);
      ui.toast(t(wordsFor("playlistDownloadQueued", queued), { n: new Intl.NumberFormat(ui.locale).format(queued) }), { icon: "download", actions: [{ label: t("svpPlsOpen"), onClick: () => window.SVPPages.go(window.SVPPages.downloads({ show: "playlists" })) }] });
    } catch (error) {
      console.error("SuperVidPlayer could not download the playlist", error);
      status.textContent = whatFailed("svpErrDownloadList", error);
      go.disabled = false;
    }
  });
}
export const QUALITIES = ["2160", "1440", "1080", "720", "480", "360", "240", "144", "original"];

/** `time` adds a choice to start there. Without a video, `other` says what it is: { link, title, by, art }. */
export function openShare(video, returnTo, time = 0, other = null) {
  let url = other?.link || new URL(linkOf(video), location.origin).href;
  const title = (other || video).title || "SuperVidPlayer";
  const preview = el("div", `svp-share-preview${other ? " is-other" : ""}`, [
    other ? other.art : el("div", "svp-result-thumb", picture(safeMedia(video.thumbnail), () => el("span", "svp-result-blank", ui.icon("play")))),
    el("div", "svp-result-text", [el("h3", "", own(title)), el("p", "svp-result-facts", own(other ? other.by : video.channelName))]),
  ]);
  const link = el("input");
  link.type = "text";
  link.readOnly = true;
  link.dir = "ltr";
  link.value = url;
  link.setAttribute("aria-label", t("svpShareLink"));
  link.addEventListener("click", () => link.select());
  const copy = main("copy", t("svpShareCopy"));
  copy.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(url);
      copy.replaceChildren(ui.icon("check"), el("span", "", t("svpShareCopied")));
      ui.toast(t("linkCopied"), { icon: "link" });
      setTimeout(() => copy.replaceChildren(ui.icon("copy"), el("span", "", t("svpShareCopy"))), 1800);
    } catch {
      link.focus();
      link.select();
      ui.toast(t("couldNotCopy"), { type: "error" });
    }
  });
  const target = (icon, label, href) => {
    const mark = el("span", "mx-shape mx-shape-cookie", ui.icon(icon));
    mark.setAttribute("aria-hidden", "true");
    const node = el(href ? "a" : "button", "svp-share-target", [mark, el("span", "", label)]);
    if (href) node.href = href;
    else node.type = "button";
    return node;
  };
  const open = target("external-link", t("svpShareOpen"), url);
  open.target = "_blank";
  open.rel = "noopener";
  const [email, text] = [target("mail", t("svpShareEmail"), "#"), target("message-circle", t("svpShareMessage"), "#")];
  const targets = [email, text, open];
  const point = () => {
    const message = encodeURIComponent(`${title}\n${url}`);
    link.value = url;
    email.href = `mailto:?subject=${encodeURIComponent(title)}&body=${message}`;
    text.href = `sms:?&body=${message}`;
    open.href = url;
  };
  point();
  const at = el("input");
  at.type = "checkbox";
  at.addEventListener("change", () => { url = new URL(linkOf(video, at.checked ? time : 0), location.origin).href; point(); });
  const start = el("label", "mx-check", [at, el("span")]);
  // The video goes on while the dialog is closed
  const startAt = (next) => { time = next; start.hidden = !(time >= 1); at.checked = false; start.lastChild.textContent = t("svpShareAt", { time: clock(time) }); url = other?.link || new URL(linkOf(video), location.origin).href; point(); };
  // A post on their channel, with the video in it
  if (video && !video.offline && ["public", "unlisted", undefined].includes(video.visibility)) {
    const post = target("square-pen", t("svpPostCreate"));
    post.dataset.value = "post";
    post.addEventListener("click", async () => {
      try { await (await import("./svp-posts.js")).openPostFromVideo(video, post); }
      catch (error) { failed("open the post", error, "svpErrOpenPost"); }
    });
    targets.unshift(post);
  }
  if (video && !other && !video.offline && video.allowEmbedding !== false && ["public", "unlisted", undefined].includes(video.visibility)) {
    const embed = target("code", t("svpEmbed"));
    embed.dataset.value = "embed";
    embed.addEventListener("click", () => openEmbed(video, returnTo));
    targets.push(embed);
  }
  if (navigator.share) {
    const system = target("ellipsis", t("more"));
    system.addEventListener("click", () => navigator.share({ title, url }).catch(() => {})); // closing it isn't a problem
    targets.push(system);
  }
  const modal = openDialog("svpShareModal", "share-2", t("share"), [preview, el("div", "svp-share-link", [link, copy]), start, el("div", "svp-share-targets", targets)], [], returnTo, { keep: url });
  modal.startAt ||= startAt;
  modal.startAt(time);
  modal.querySelector("[data-mu-close]").textContent = t("close");
  requestAnimationFrame(() => { copy.focus({ preventScroll: true }); link.scrollLeft = 0; });
}

const REPORTS = ["reportSexual", "reportViolent", "reportHateful", "reportHarassment", "reportDangerous", "reportMisinformation", "reportChild", "reportSpam", "reportLegal", "reportCaptions"];
/** `send(reason, explanation)` reports something else than the video. */
export function openReport(video, returnTo, report = (reason, explanation) => request("/watch", { method: "POST", body: { action: "report", videoId: String(video.id), reason, explanation } })) {
  if (!settings.signedIn()) {
    const signIn = el("a", "mx-btn mx-btn-filled", t("signIn"));
    signIn.href = window.SVPPages.signin({ continue: location.pathname + location.search });
    return openDialog("svpReportModal", "flag", t("signInToReport"), [], [signIn], returnTo);
  }
  const reasons = el("div", "svp-choice-list", REPORTS.map((reason) => {
    const radio = el("input");
    radio.type = "radio";
    radio.name = "svpReportReason";
    radio.value = reason;
    return el("label", "mx-radio", [radio, el("span", "", t(reason))]);
  }));
  reasons.setAttribute("role", "radiogroup");
  reasons.setAttribute("aria-label", t("reportTitle"));
  const details = field("textarea", t("reportDetails"));
  const error = note();
  const send = main("flag", t("reportSend"));
  const modal = openDialog("svpReportModal", "flag", t("reportTitle"), [reasons, details.box, error], [send], returnTo);
  reasons.addEventListener("change", () => { error.textContent = ""; });
  send.addEventListener("click", async () => {
    const reason = reasons.querySelector("input:checked")?.value;
    if (!reason) { error.textContent = t("reportChooseReason"); return reasons.querySelector("input").focus(); }
    send.disabled = true;
    try {
      await report(reason, details.input.value.trim());
      close(modal);
      ui.toast(t("reportSent"), { icon: "check", actions: [{ label: t("reportHistory"), onClick: () => { window.SVPPages.go(window.SVPPages.reports()); scrollTo({ top: 0, behavior: "instant" }); } }] });
    } catch (problem) {
      console.error("SuperVidPlayer could not send the report", problem);
      error.textContent = whatFailed("svpErrReport", problem);
      send.disabled = false;
    }
  });
}

export function openBlock(video, returnTo) {
  const account = { id: String(video.channelId), name: video.channelName || "" };
  confirm({
    id: "svpBlockModal", icon: "shield-ban", title: t("svpBlockTitle"), body: t("svpBlockBody"), action: t("svpBlock"), returnTo,
    fail: () => ui.toast(t("svpBlockRequestFailed"), { type: "error" }),
    async act() {
      const guest = !settings.signedIn();
      await changeBlock(guest, account, "block");
      const putBack = takeAway(`[data-channel="${CSS.escape(account.id)}"]`);
      ui.toast(t("svpBlockDone", { name: account.name }), { icon: "shield-ban", actions: [{ label: t("undo"), onClick: async () => {
        try { await changeBlock(guest, account, "unblock"); putBack(); } catch (error) { failed("unblock the account", error, "svpUnblockRequestFailed"); }
      } }] });
    },
  });
}

async function hide(video, channel) {
  const id = String(channel ? video.channelId : video.id);
  const putBack = takeAway(`:is(.svp-home, .svp-watch-suggested, .svp-sh-feed) [data-${channel ? "channel" : "video"}="${CSS.escape(id)}"]`);
  try {
    await recommend(channel ? "dont-recommend-channel" : "not-interested", id);
  } catch (error) {
    putBack();
    return failed("change the recommendations", error, "svpErrRecommend");
  }
  document.dispatchEvent(new Event("svp-cards-change")); // Up next leaves it out as well
  ui.toast(t(channel ? "feedbackChannelRemoved" : "feedbackVideoRemoved"), { icon: channel ? "user-x" : "ban", actions: [{ label: t("undo"), onClick: async () => {
    try { await recommend(channel ? "restore-channel" : "restore-video", id); putBack(); } catch (error) { failed("change the recommendations", error, "svpErrUndo"); }
  } }] });
}

async function saveForLater(video) {
  try {
    await watchLater(video, true);
    ui.toast(t("savedWatchLater"), { icon: "clock", actions: [{ label: t("undo"), onClick: () => watchLater(video, false).catch((error) => failed("change Watch later", error, "svpErrUndo")) }] });
  } catch (error) { failed("save the video", error, "svpErrPlaylist"); }
}
function queue(video, next) {
  try {
    addToQueue(video, next);
    ui.toast(t(next ? "queuePlayNext" : "queueAdded"), { icon: next ? "list-start" : "list-end" });
  } catch (error) { failed("change the queue", error); }
}

/* The same as canClip in svp-clip-editor.js, which is only loaded when it's needed */
export const clippable = (video) => window.MunetiosOrgPolicies?.allowed?.("supervidplayer", "clips") !== false && !video.offline && video.kind !== "live" && !(video.premiereStartsInMs > 0) && (video.allowClips !== false || Boolean(video.isOwner || video.canManage));
/** Makes a clip of a video, from `start` on. `more`: its end, and the dialog’s title. */
export async function openClip(video, returnTo, start = 0, more = {}) {
  try { (await import("./svp-clip-editor.js")).openClipEditor(video, { ...more, start }, returnTo); } catch (error) { failed("open the clip editor", error, "svpErrOpenClip"); }
}

/** The creator's own video, for good. */
const deleteVideo = (video, page, returnTo) => confirm({
  id: "svpDeleteVideoModal", icon: "trash-2", title: t("deleteVideoTitle"), body: t("deleteVideoBody"), action: t("menuDeleteVideo"), returnTo, fail: "svpErrRemove",
  async act() {
    await request(`/videos?${new URLSearchParams({ id: video.id })}`, { method: "DELETE" });
    unqueue(video.id);
    takeAway(`[data-video="${CSS.escape(String(video.id))}"]`);
    document.dispatchEvent(new Event("svp-channel-saved"));
    ui.toast(t("videoDeleted"), { icon: "trash-2" });
    if (page === "player") window.SVPPages.goHome();
  },
});
/** The player for other websites. */
function openEmbed(video, returnTo) {
  const choices = { autoplay: ["svpEmbedAutoplay", false], muted: ["svpEmbedMuted", false], loop: ["svpEmbedLoop", false], details: ["svpEmbedDetails", true] };
  const frame = el("iframe", "svp-embed-frame");
  Object.assign(frame, { title: video.title || "SuperVidPlayer", allow: "autoplay; fullscreen; picture-in-picture; encrypted-media", referrerPolicy: "strict-origin-when-cross-origin" });
  const boxes = Object.entries(choices).map(([name, [key, on]]) => { const input = el("input"); Object.assign(input, { type: "checkbox", checked: on, name }); return { name, input, row: el("label", "mx-check", [input, el("span", "", t(key))]) }; });
  const from = field("input", t("svpEmbedStart"), "0");
  Object.assign(from.input, { inputMode: "numeric", dir: "ltr" });
  const code = field("textarea", t("svpEmbedCode"));
  Object.assign(code.input, { readOnly: true, rows: 4, dir: "ltr" });
  code.input.addEventListener("click", () => code.input.select());
  const draw = () => {
    const link = new URL(`${window.SVPPages.base}embed/`, location.origin);
    link.searchParams.set("v", video.id);
    for (const { name, input } of boxes) link.searchParams.set(name, input.checked ? "1" : "0");
    link.searchParams.set("t", String(Math.max(0, Math.floor(Number(from.input.value) || 0))));
    if (frame.src !== link.href) frame.src = link.href;
    code.input.value = `<iframe width="560" height="315" src="${link.href.replaceAll("&", "&amp;")}" title="SuperVidPlayer video player" style="border:0;max-width:100%;aspect-ratio:16/9" allow="autoplay; fullscreen; picture-in-picture; encrypted-media" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe>`;
  };
  for (const input of [...boxes.map((one) => one.input), from.input]) input.addEventListener("change", draw);
  draw();
  const copy = main("copy", t("svpShareCopy"));
  copy.addEventListener("click", async () => {
    draw();
    try { await navigator.clipboard.writeText(code.input.value); ui.toast(t("svpShareCopied"), { icon: "code" }); } catch { code.input.focus(); code.input.select(); }
  });
  const modal = openDialog("svpEmbedModal", "code", t("svpEmbed"), [frame, el("div", "svp-embed-choices", boxes.map(({ row }) => row)), from.box, code.box], [copy], returnTo);
  modal.querySelector("[data-mu-close]").textContent = t("close");
  new MutationObserver((_, watcher) => { if (modal.hidden) { frame.remove(); watcher.disconnect(); } }).observe(modal, { attributeFilter: ["hidden"] }); // it stops playing
}

/* ------------------------------------------------------------- the More menu */
function actions(video, page) {
  const mine = Boolean(video.isOwner || video.canManage);
  const suggested = ["home", "watch", "shorts"].includes(page); // videos nobody asked for
  const downloads = window.MunetiosOrgPolicies?.allowed?.("supervidplayer", "downloads") !== false;
  return [
    ["queue", "list-end", "menuAddQueue", () => queue(video, false)],
    ["playlist", "list-plus", "svpAddToPlaylist", (button) => openPlaylists(video, button)],
    page !== "later" && ["later", "clock", "menuWatchLater", () => saveForLater(video)],
    ["next", "list-start", "menuPlayNext", () => queue(video, true)],
    page === "player" && video.status === "ready" && ["public", "unlisted"].includes(video.visibility) && ["party", "party-popper", "svpParty", (button) => document.dispatchEvent(new CustomEvent("svp-party-start", { detail: button }))],
    page !== "player" && clippable(video) && ["clip", "scissors", "svpClipsCreate", (button) => openClip(video, button)],
    downloads && ["download", "download", "svpDownload", (button) => openDownload(video, button)],
    ["share", "share-2", "share", (button) => openShare(video, button)],
    ...(mine ? video.offline ? [] : [
      ["edit", "pencil", "menuEditVideo", () => { window.SVPPages.go(window.SVPPages.studio(`video/${encodeURIComponent(video.id)}/details`, video.channelId ? { channel: video.channelId } : {})); scrollTo({ top: 0, behavior: "instant" }); }],
      ["delete", "trash-2", "menuDeleteVideo", (button) => deleteVideo(video, page, button)],
    ] : [
      suggested && ["dismiss", "ban", "menuNotInterested", () => hide(video, false)],
      suggested && video.channelId && ["channel", "user-x", "svpDontRecommend", () => hide(video, true)],
      video.channelId && ["block", "shield-ban", "svpBlock", (button) => openBlock(video, button)],
      ["report", "flag", "menuReport", (button) => openReport(video, button)],
    ]),
  ].filter(Boolean);
}
const SEPARATED = ["download", "dismiss", "block", "delete"]; // a line before these

const menus = new Set(); // open ones, on any card
/** Closes the More menus of what's inside `box`. */
export function closeMenus(box) { for (const other of [...menus]) if (box.contains(other.anchor())) closeLayer(other); }
export const moreButton = (video, page) => menuButton(t("videoOptions", { name: video.title || "" }), () => actions(video, page));
/** A More button. `items()` returns the choices: [[value, icon, key, act(button)]]. */
export function menuButton(label, items) {
  const button = el("button", "mx-icon-btn svp-card-more", ui.icon("more-vertical"));
  button.type = "button";
  button.dataset.svpOpens = "";
  button.setAttribute("aria-label", label);
  button.setAttribute("aria-haspopup", "menu");
  button.setAttribute("aria-expanded", "false");
  function open(focus) {
    const panel = el("div", "mx-menu svp-topbar-menu svp-card-menu");
    panel.setAttribute("role", "menu");
    panel.setAttribute("aria-label", label);
    let layer;
    for (const [value, icon, key, act] of items()) {
      if (SEPARATED.includes(value)) {
        const line = el("div", "mx-menu-sep");
        line.setAttribute("role", "separator");
        panel.append(line);
      }
      const item = textButton("mx-menu-item", icon, t(key));
      item.setAttribute("role", "menuitem");
      item.dataset.value = value;
      item.addEventListener("click", () => { for (const other of [...menus]) if (other.anchor() === button) closeLayer(other, true); void act(button); });
      panel.append(item);
    }
    layer = openLayer({ anchor: () => button, panel, place: near, focus, onClose: () => menus.delete(layer), keep: true });
    menus.add(layer);
  }
  button.addEventListener("click", (event) => {
    // One card's menu at a time for a person; a script can open more
    if (event.isTrusted) for (const other of [...menus]) if (other.anchor() !== button) closeLayer(other);
    toggle(event, button, open);
  });
  return button;
}
