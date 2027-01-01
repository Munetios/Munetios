/*!
 * New SuperVidPlayer Liked & disliked (/liked): the videos someone rated. bootstrap.js loads it with components/liked.html.
 *
 *   /liked                  what they liked, newest first
 *   /liked?show=disliked    what they disliked
 *   /liked?type=shorts      just videos, or shorts
 *   /liked?q=               only what matches
 *
 * GET /library/reactions has them. Signed out they belong to this visit's random id, as everywhere else (see voter()).
 */
import { voter } from "./svp-comments.js";
import { link, note, shape } from "./svp-explore.js";
import { createList, listId } from "./svp-lists.js";
import { ownOf } from "./svp-many-likes.js";
import { request, whatFailed } from "./svp-search.js";
import { avatar, blocksReady, bone, choiceChips, clock, closeMenus, confirm, el, field, iconButton, menuButton, own, picture, playAll, queueAll, rail, safeMedia, shown, swapIcon, textButton, videoCard } from "./svp-videos.js";

const ui = window.MunetiosExpressive;
const settings = window.SVPSettings;
const pages = window.SVPPages;
const t = (key, vars) => ui.t(key, vars);
const number = (value) => new Intl.NumberFormat(ui.locale).format(value);
const some = (key, n) => t(`${key}${new Intl.PluralRules(ui.locale).select(n) === "one" ? "One" : "Other"}`, { n: number(n) });

const SIDES = {
  like: { icon: "thumbs-up", name: "svpLikedTab", on: "svpLkdLikedOn", remove: "svpLikedRemoveLike", removed: "svpLikedRemoved", moved: "svpLkdMovedLiked", list: "svpLkdListLiked", empty: "svpLikedEmpty" },
  dislike: { icon: "thumbs-down", name: "svpLikedDislikedTab", on: "svpLkdDislikedOn", remove: "svpLikedRemoveDislike", removed: "svpLikedDislikeRemoved", moved: "svpLkdMovedDisliked", list: "svpLkdListDisliked", empty: "svpLikedDislikedEmpty" },
};
const TYPES = { all: "svpAll", videos: "svpDlTabVideos", shorts: "shorts" };
const timeOf = (video) => Date.parse(video.reactedAt) || 0;
const byText = (key) => (a, b) => String(a[key] || "").localeCompare(String(b[key] || ""), ui.locale);
const SORTS = {
  recent: (a, b) => timeOf(b) - timeOf(a), oldest: (a, b) => timeOf(a) - timeOf(b), title: byText("title"),
  channel: (a, b) => byText("channelName")(a, b) || byText("title")(a, b), duration: (a, b) => (Number(b.durationSeconds) || 0) - (Number(a.durationSeconds) || 0),
};
const PAGE = 48; // cards drawn at a time; more come while scrolling
const plain = (text) => String(text || "").normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase(ui.locale);

/* ------------------------------------------------------------- the address */
const isOpen = () => pages.page() === "liked";
function readAddress() {
  const params = new URLSearchParams(location.search);
  const type = params.get("type") || "";
  // ?tab=disliked is the older player's
  return { side: params.get("show") === "disliked" || params.get("tab") === "disliked" ? "dislike" : "like", type: Object.hasOwn(TYPES, type) ? type : "all", q: (params.get("q") || "").trim() };
}
const addressOf = ({ side = "like", type = "all", q = "" }) => pages.liked({ ...(side === "dislike" && { show: "disliked" }), ...(type !== "all" && { type }), ...(q && { q }) });
/** Changes the address without a step for Back. */
function choose(values) {
  history.replaceState(history.state, "", addressOf({ ...readAddress(), ...values }));
  drawnTo = PAGE;
  draw();
}

/* ------------------------------------------------------------- the page */
let parts;
let search;
let items = null; // every rated video that may be shown
let loading = null;
let here = false; // is this page the one that shows?
let sort = "recent";
let channel = "";
let picking = null; // the ids that are selected, or null
let lastPicked = null;
let drawnTo = PAGE;
let fit = () => {};
const cards = new Map(); // id -> { node, sign }

function failedTo(what, error, key = "svpErrSave") {
  console.error(`SuperVidPlayer could not ${what}`, error);
  ui.toast(whatFailed(key, error), { type: "error" });
}
const ofSide = (side) => items.filter((video) => video.reaction === side);
/** What the address, the channel and the order ask for. */
function found() {
  const { side, type, q } = readAddress();
  const words = plain(q);
  return ofSide(side).filter((video) => (type === "all" || !video.unavailable && (video.kind === "short") === (type === "shorts"))
    && (!channel || String(video.channelId) === channel)
    && (!words || !video.unavailable && plain(`${video.title} ${video.channelName}`).includes(words))).sort(SORTS[sort]);
}
const playable = (videos) => videos.filter((video) => !video.unavailable);

/* ------------------------------------------------------------- rating */
/** "like", "dislike" or null for these videos, here and on the server. */
async function rate(videos, reaction) {
  for (const video of videos) {
    // Allows more than one like or dislike: only this side goes, and the other side keeps its own
    if (video.multipleReactions && reaction !== video.reaction) {
      await request(`/library/reactions?${new URLSearchParams({ video: video.id, reaction: video.reaction })}`, { method: "DELETE", headers: voter() });
      items = items?.filter((item) => item.id !== video.id || item.reaction !== video.reaction) ?? null;
      if (!reaction) continue;
    }
    // Sending the same rating again would take it away
    if (reaction && items?.some((item) => item.id === video.id && item.reaction === reaction)) continue;
    if (reaction) await request("/watch", { method: "POST", body: { action: "reaction", videoId: String(video.id), reaction }, headers: voter() });
    else await request(`/library/reactions?${new URLSearchParams({ video: video.id })}`, { method: "DELETE", headers: voter() });
    if (!items) continue;
    if (reaction) {
      const known = items.find((item) => item.id === video.id);
      if (known) known.reaction = reaction;
      else items.push({ ...video, reaction });
    } else items = items.filter((item) => item.id !== video.id);
  }
}
/** Takes ratings away, or moves a video to the other side. Undo puts everything back. */
async function change(videos, reaction, button) {
  const before = videos.map((video) => ({ ...video }));
  const side = before[0].reaction;
  if (button) button.disabled = true;
  const nodes = [...parts.view.querySelectorAll("[data-rated]")];
  const at = nodes.findIndex((node) => node.contains(button));
  const next = button?.contains(document.activeElement) && (nodes[at + 1] || nodes[at - 1])?.dataset.rated;
  let error = null;
  try { await rate(videos, reaction); } catch (problem) { error = problem; }
  if (button) button.disabled = false;
  draw();
  if (error) return failedTo("change the rating", error, "svpLikedSaveFailed");
  if (next) (cards.get(next)?.node.querySelector(".svp-lkd-rate") || parts.title).focus({ preventScroll: true }); // the keyboard keeps its place
  // Undo can only put one back, so videos that allow more than one stay out unless exactly one was removed
  const back = before.filter((video) => !video.unavailable && (!video.multipleReactions || !reaction && ownOf(video, side) === 1));
  ui.toast(reaction ? t(SIDES[reaction].moved) : before.length === 1 ? t(SIDES[side].removed) : some("svpLkdRemoved", before.length), {
    icon: SIDES[reaction || side].icon,
    actions: back.length ? [{ label: t("undo"), onClick: async () => {
      try { await rate(back, side); } catch (problem) { failedTo("put the rating back", problem, "svpErrUndo"); }
      if (isOpen() && items) draw();
    } }] : [],
  });
}

/* ------------------------------------------------------------- one video */
function makeCard(video) {
  const { side, on } = { side: video.reaction, on: SIDES[video.reaction].on };
  let node;
  if (video.unavailable) {
    node = el("li", "svp-result svp-home-card svp-hs-gone liquid-glass", [el("div", "svp-result-thumb", el("span", "svp-result-blank", ui.icon("video-off"))), el("div", "svp-home-info", el("div", "svp-result-text", el("h3", "", t("svpHistUnavailable"))))]);
  } else node = videoCard(video, false, "home", "liked");
  node.classList.add("svp-lkd-card");
  node.classList.toggle("is-short", video.kind === "short");
  node.dataset.rated = video.id;
  const name = video.title || t("svpHistUnavailable");
  const rateButton = (value) => {
    const pressed = value === side;
    const label = pressed ? t(SIDES[value].remove, { name }) : `${t(value === "like" ? "watchLike" : "watchDislike")}: ${name}`;
    const button = iconButton("svp-lkd-rate", SIDES[value].icon, label);
    button.title = label;
    button.setAttribute("aria-pressed", String(pressed));
    button.addEventListener("click", () => void change([video], pressed ? null : value, button));
    return button;
  };
  const foot = el("div", "svp-lkd-foot", [
    el("span", "svp-result-facts", timeOf(video) ? t(on, { date: new Intl.DateTimeFormat(ui.locale, { dateStyle: "medium" }).format(new Date(video.reactedAt)) }) : ""),
    el("div", "svp-lkd-rates", video.unavailable || video.multipleReactions ? rateButton(side) : [rateButton("like"), rateButton("dislike")]),
  ]);
  const check = iconButton("svp-dnl-check", "circle", t("svpLtrSelectOne", { name }));
  check.setAttribute("role", "checkbox");
  check.setAttribute("aria-checked", "false");
  node.append(foot, check);
  // While selecting, anywhere on a card selects it
  node.addEventListener("click", (event) => {
    if (!picking) return;
    event.preventDefault();
    event.stopPropagation();
    pick(video.id, event.shiftKey);
  }, true);
  return node;
}
function cardOf(video) {
  const sign = JSON.stringify([ui.locale, video.reaction, video.multipleReactions, video.reactedAt, video.title, video.thumbnail, video.viewCount, video.playbackProgress?.positionSeconds, video.unavailable, video.channelName]);
  const known = cards.get(video.id);
  if (known?.sign === sign) return known.node;
  if (known) closeMenus(known.node);
  const node = makeCard(video);
  ui.enhance(node);
  cards.set(video.id, { node, sign });
  return node;
}

/* ------------------------------------------------------------- the two sides */
function drawSides(current) {
  for (const button of parts.sides.children) {
    const side = button.value;
    const videos = ofSide(side).sort(SORTS.recent);
    button.setAttribute("aria-pressed", String(side === current));
    const length = videos.reduce((sum, video) => sum + (Number(video.durationSeconds) || 0), 0);
    button.many.textContent = [some("svpLikedCount", videos.length), length && clock(length)].filter(Boolean).join(" · ");
    const thumbs = videos.map((video) => safeMedia(video.thumbnail)).filter(Boolean).slice(0, 4);
    const sign = thumbs.join();
    if (button.dataset.sign === sign) continue;
    button.dataset.sign = sign;
    button.art.replaceChildren(...thumbs.map((url) => el("span", "", picture(url, () => ui.icon("play")))));
  }
}

/* ------------------------------------------------------------- drawing */
/** Puts these in a box, without touching the ones that are there already. */
function fill(box, nodes) {
  for (const node of [...box.children]) if (!nodes.includes(node)) node.remove();
  nodes.forEach((node, index) => { if (box.children[index] !== node) box.insertBefore(node, box.children[index] || null); });
}
const groups = new Map(); // heading -> its section
/** By month when they're in the order of rating, or all together. */
function grouped(videos) {
  if (!["recent", "oldest"].includes(sort)) return videos.length ? [["", videos]] : [];
  const months = new Map();
  for (const video of videos) {
    const date = new Date(timeOf(video));
    const name = timeOf(video) ? new Intl.DateTimeFormat(ui.locale, { month: "long", year: "numeric" }).format(date) : "";
    if (!months.has(name)) months.set(name, []);
    months.get(name).push(video);
  }
  return [...months];
}
function draw() {
  if (!items) return;
  const state = readAddress();
  const all = ofSide(state.side);
  if (channel && !all.some((video) => String(video.channelId) === channel)) channel = "";
  const videos = found();
  const focused = document.activeElement;
  const nodes = grouped(videos.slice(0, drawnTo)).map(([name, those]) => {
    let group = groups.get(name);
    if (!group) {
      const heading = el("h2", "", name);
      heading.hidden = !name;
      group = { node: el("section", "svp-lkd-month", [heading, el("ul", "svp-home-videos")]) };
      groups.set(name, group);
    }
    fill(group.node.lastChild, those.map(cardOf));
    return group.node;
  });
  if (!nodes.length) nodes.push(emptyNote(state, all));
  fill(parts.view, nodes);
  const ids = new Set(items.map((video) => video.id));
  for (const [id, { node }] of cards) if (!ids.has(id)) { closeMenus(node); cards.delete(id); }
  if (focused !== document.body && !focused?.isConnected) parts.title.focus({ preventScroll: true });
  parts.end.hidden = videos.length <= drawnTo;
  parts.body.append(parts.end, parts.bar);

  drawSides(state.side);
  parts.select.hidden = !all.length;
  parts.tools.hidden = !all.length;
  const ready = playable(videos).length;
  parts.start.disabled = !ready;
  parts.mixed.disabled = false;
  parts.mixed.hidden = ready < 2;
  parts.choices.hidden = all.length < 2;
  const shorts = all.filter((video) => video.kind === "short").length;
  parts.types.parentElement.hidden = state.type === "all" && (!shorts || shorts === all.length);
  for (const chip of parts.types.children) chip.setAttribute("aria-pressed", String(chip.value === state.type));
  drawChannels(all);
  if (search.input.value.trim() !== state.q) search.input.value = state.q;
  if (picking && !all.length) picking = null;
  drawBar();
}
/** The channels with more than one of these videos, the most first. */
function drawChannels(all) {
  const many = new Map();
  for (const video of all) if (video.channelId) {
    const id = String(video.channelId);
    const known = many.get(id) || { id, name: video.channelName, art: video.channelAvatar, n: 0 };
    known.n++;
    many.set(id, known);
  }
  const top = [...many.values()].filter((one) => one.n > 1 || one.id === channel).sort((a, b) => b.n - a.n);
  parts.people.hidden = !top.length || many.size < 2;
  const sign = JSON.stringify([ui.locale, readAddress().side, top.map(({ id, name, n }) => [id, name, n])]);
  if (parts.people.dataset.sign !== sign) {
    parts.people.dataset.sign = sign;
    const chip = (id, content) => {
      const button = el("button", "mx-chip", content);
      button.type = "button";
      button.value = id;
      button.addEventListener("click", () => { channel = id; drawnTo = PAGE; draw(); });
      return button;
    };
    parts.channels.replaceChildren(chip("", [ui.icon("users"), el("span", "", t("svpClipsAllChannels"))]), ...top.map((one) => chip(one.id, [avatar(one.name, one.art, "mx-avatar-sm"), own(one.name), el("span", "svp-ltr-many", number(one.n))])));
    ui.enhance(parts.channels);
  }
  for (const button of parts.channels.children) button.setAttribute("aria-pressed", String(button.value === channel));
  fit();
}
let empty = { sign: "", node: null };
function emptyNote({ side, type, q }, all) {
  const sign = JSON.stringify([ui.locale, side, type, q, channel, all.length > 0]);
  if (empty.sign === sign) return empty.node;
  let node;
  if (all.length) {
    const button = textButton("mx-btn mx-btn-filled", "layout-grid", t("svpLtrShowAll"));
    button.addEventListener("click", () => { channel = ""; choose({ type: "all", q: "" }); parts.title.focus({ preventScroll: true }); });
    node = note("search-x", t("svpLikedNoMatch"), "", button);
  } else node = note(SIDES[side].icon, t(SIDES[side].empty), t(`${SIDES[side].empty}Body`), side === "like" ? link("mx-btn mx-btn-filled", "compass", t("svpExplore"), pages.explore()) : null);
  ui.enhance(node);
  empty = { sign, node };
  return node;
}

/* ------------------------------------------------------------- playing them */
function play(videos, mixed) {
  const list = playable(videos);
  if (mixed) for (let at = list.length - 1; at > 0; at--) {
    const other = Math.floor(Math.random() * (at + 1));
    [list[at], list[other]] = [list[other], list[at]];
  }
  if (list.length) playAll(list);
}
async function save(videos) {
  try {
    const list = await createList({ title: t(SIDES[readAddress().side].list), visibility: "private", videos: playable(videos) });
    ui.toast(t("svpPlsCreated"), { icon: "list-video", actions: [{ label: t("svpPlsOpen"), onClick: () => { pages.go(pages.playlists({ list: listId(list) })); scrollTo({ top: 0, behavior: "instant" }); } }] });
  } catch (error) { failedTo("save the playlist", error, "svpErrPlaylistNew"); }
}

/* ------------------------------------------------------------- selecting several */
function stopPicking(focus) {
  picking = null;
  drawBar();
  if (focus) parts.select.focus({ preventScroll: true });
}
/** Selects a video, or stops. With Shift, also the ones between it and the last one. */
function pick(id, range) {
  const on = !picking.has(id);
  const ids = found().map((video) => video.id);
  const [from, to] = [ids.indexOf(lastPicked), ids.indexOf(id)];
  for (const one of range && from >= 0 ? ids.slice(Math.min(from, to), Math.max(from, to) + 1) : [id]) picking[on ? "add" : "delete"](one);
  lastPicked = id;
  drawBar();
}
const picked = () => found().filter((video) => picking.has(video.id));
function drawBar() {
  parts.bar.hidden = !picking;
  parts.view.classList.toggle("is-picking", Boolean(picking));
  parts.select.setAttribute("aria-pressed", String(Boolean(picking)));
  for (const [id, { node }] of cards) {
    const on = Boolean(picking?.has(id));
    node.classList.toggle("is-picked", on);
    const check = node.querySelector(".svp-dnl-check");
    if (check.getAttribute("aria-checked") === String(on)) continue;
    check.setAttribute("aria-checked", String(on));
    swapIcon(check, on ? "circle-check" : "circle");
  }
  if (!picking) return;
  const chosen = picked();
  const said = t("svpLtrSelected", { n: number(chosen.length) });
  if (parts.bar.count.textContent !== said) parts.bar.count.textContent = said;
  for (const button of parts.bar.acts) button.disabled = !chosen.length;
}
function setupBar() {
  const act = (icon, key, run, className = "mx-btn") => {
    const button = textButton(className, icon, t(key));
    button.title = t(key);
    button.addEventListener("click", () => run(button));
    return button;
  };
  const count = parts.bar.count = el("p", "svp-ltr-count");
  count.setAttribute("aria-live", "polite");
  const close = iconButton("", "x", t("done"));
  close.title = t("done");
  close.addEventListener("click", () => stopPicking(true));
  const all = act("check-check", "svpLtrSelectAll", () => { const ids = found().map((video) => video.id); picking = new Set(picked().length === ids.length ? [] : ids); drawBar(); });
  const start = act("play", "playerPlay", () => play(picked()), "mx-btn mx-btn-filled");
  const queue = act("list-end", "menuAddQueue", () => { queueAll(playable(picked())); stopPicking(true); });
  const keep = act("list-plus", "svpLkdSave", () => { const videos = picked(); stopPicking(true); void save(videos); });
  const gone = act("trash-2", "remove", (button) => {
    const videos = picked();
    confirm({ id: "svpLikedRemove", icon: "trash-2", title: t("svpLkdRemoveTitle"), body: t("svpLkdRemoveBody"), action: t("remove"), returnTo: button, fail: "svpLikedSaveFailed", async act() {
      stopPicking();
      void change(videos, null);
      parts.title.focus({ preventScroll: true });
    } });
  });
  parts.bar.acts = [start, queue, keep, gone];
  parts.bar.append(close, count, all, el("div", "svp-ltr-acts", parts.bar.acts));
}

/* ------------------------------------------------------------- loading */
function drawBones() {
  groups.clear();
  parts.view.replaceChildren(el("ul", "svp-home-videos", Array.from({ length: 8 }, () => {
    const item = el("li", "svp-result svp-home-card svp-home-bone liquid-glass", [bone("svp-result-thumb"), el("div", "svp-result-text", [bone("svp-bone is-title"), bone("svp-bone is-short")])]);
    item.setAttribute("aria-hidden", "true");
    return item;
  })));
  for (const button of parts.sides.children) { button.setAttribute("aria-pressed", String(button.value === readAddress().side)); button.many.textContent = ""; }
  parts.tools.hidden = parts.select.hidden = parts.end.hidden = true;
  parts.status.textContent = t("loading");
}
/** `silent` keeps what's on screen until it's here. */
async function load(silent = false, say = true) {
  loading?.abort();
  const mine = loading = new AbortController();
  silent &&= Boolean(items);
  parts.message.hidden = true;
  parts.message.replaceChildren();
  parts.body.hidden = false;
  if (!silent) { items = null; picking = null; cards.clear(); drawBar(); drawBones(); }
  try {
    await Promise.all([settings.sure(), blocksReady()]);
    const { videos = [] } = await request("/library/reactions", { headers: voter(), signal: AbortSignal.any([mine.signal, AbortSignal.timeout(60000)]) });
    if (loading !== mine) return;
    items = videos.filter((video) => Object.hasOwn(SIDES, video.reaction) && (video.unavailable || shown(video))).map((video) => ({ ...video, id: String(video.id) }));
    parts.status.textContent = "";
    if (isOpen()) draw();
  } catch (error) {
    if (loading !== mine) return;
    if (silent) return say ? failedTo("load the rated videos", error, "svpLikedLoadFailed") : console.error("SuperVidPlayer could not load the rated videos", error);
    console.error("SuperVidPlayer could not load the rated videos", error);
    drawUnknown();
    parts.status.textContent = "";
    parts.message.hidden = false;
    pages.failed(parts.message, () => void load());
  }
}
/** Both sides, the search and the orders, without any videos. */
function drawUnknown() {
  const state = readAddress();
  parts.view.replaceChildren();
  parts.tools.hidden = parts.choices.hidden = parts.types.parentElement.hidden = false;
  parts.people.hidden = true;
  parts.start.disabled = parts.mixed.disabled = true;
  for (const chip of parts.types.children) chip.setAttribute("aria-pressed", String(chip.value === state.type));
  if (search.input.value.trim() !== state.q) search.input.value = state.q;
}
function drawGuest() {
  parts.guest.hidden = settings.remembered();
  if (parts.guest.hidden || parts.guest.childElementCount) return;
  const signIn = el("a", "mx-btn", [ui.icon("log-in"), el("span", "", t("signIn"))]);
  signIn.href = pages.signin({ continue: location.pathname });
  parts.guest.append(ui.icon("info"), el("p", "", t("svpLikedGuestBody")), signIn);
  ui.enhance(parts.guest);
}
let side = "";
async function show() {
  if (!isOpen()) {
    if (here && picking) stopPicking();
    here = false;
    return;
  }
  document.title = `${t("likedDisliked")} - SuperVidPlayer`;
  const came = !here;
  here = true;
  await settings.ready;
  if (!isOpen()) return;
  drawGuest();
  if (side !== readAddress().side) { // the other side
    side = readAddress().side;
    channel = "";
    drawnTo = PAGE;
    picking = null;
  }
  if (items) draw();
  if (came || !items) await load(true, false); // something may have been rated since
}
function restart() {
  loading?.abort();
  items = null;
  here = false;
  parts.guest.replaceChildren();
  void show();
}

export default function setup(host) {
  parts = Object.fromEntries(Array.from(host.querySelectorAll("[data-part]"), (node) => [node.dataset.part, node]));
  parts.title = host.querySelector("h1");
  parts.head.prepend(shape("thumbs-up"));
  for (const [value, { icon, name }] of Object.entries(SIDES)) {
    const many = el("span", "svp-result-facts");
    const art = el("span", "svp-lkd-art");
    art.setAttribute("aria-hidden", "true");
    const button = el("button", `svp-lkd-side is-${value} liquid-glass`, [el("span", "svp-lkd-mark", ui.icon(icon)), el("span", "svp-lkd-words", [el("span", "svp-lkd-name", t(name)), many]), art]);
    Object.assign(button, { type: "button", value, many, art });
    button.addEventListener("click", () => pages.go(addressOf({ side: value })));
    parts.sides.append(button);
  }
  parts.start = textButton("mx-btn mx-btn-filled", "play", t("svpChPlayAll"));
  parts.start.addEventListener("click", () => play(found()));
  parts.mixed = textButton("mx-btn", "shuffle", t("playlistShuffle"));
  parts.mixed.addEventListener("click", () => play(found(), true));
  parts.play.append(parts.start, parts.mixed, menuButton(t("videoOptions", { name: t("likedDisliked") }), () => [
    ["queue", "list-end", "menuAddQueue", () => queueAll(playable(found()))],
    ["save", "list-plus", "svpLkdSave", () => void save(found())],
  ]));
  search = field("input", t("svpLikedSearch"));
  search.box.classList.add("svp-ch-find");
  search.box.setAttribute("role", "search");
  search.input.autocomplete = "off";
  search.input.enterKeyHint = "search";
  search.box.querySelector(".mx-field-box").prepend(ui.icon("search"));
  search.input.addEventListener("input", () => choose({ q: search.input.value.trim() }));
  parts.find.append(search.box);
  const choice = (icon, chips) => { const mark = ui.icon(icon); mark.setAttribute("aria-hidden", "true"); return el("div", "svp-ltr-choice", [mark, chips]); };
  parts.types = choiceChips(t("svpDlTabsLabel"), Object.entries(TYPES).map(([id, key]) => [id, t(key)]), "all", (type) => choose({ type }));
  parts.types.setAttribute("aria-label", t("svpLkdTypes"));
  parts.choices.append(choice("clapperboard", parts.types), choice("arrow-up-down", choiceChips(t("svpSortBy"), Object.keys(SORTS).map((id) => [id, t(`svpLikedSort_${id}`)]), sort, (id) => { sort = id; drawnTo = PAGE; draw(); })));
  fit = rail(parts.channels, parts.back, parts.forward);
  parts.end = el("div", "svp-lkd-end");
  new IntersectionObserver(([entry]) => { if (entry.isIntersecting && items && !parts.end.hidden) { drawnTo += PAGE; draw(); } }, { rootMargin: "900px" }).observe(parts.end);
  parts.body.append(parts.end);
  parts.select.addEventListener("click", () => { if (picking) return stopPicking(); picking = new Set(); lastPicked = null; drawBar(); });
  parts.refresh.addEventListener("click", () => void pages.refresh(() => void load(), Boolean(items)));
  setupBar();
  ui.enhance(host);
  addEventListener("keydown", (event) => { // a menu or a dialog closes first
    if (event.key === "Escape" && picking && isOpen() && !event.defaultPrevented && !document.querySelector(".svp-card-menu:not([hidden]), .mu-modal:not([hidden]), .svp-popover:not([hidden])")) stopPicking(true);
  });

  document.addEventListener("svp-route-change", () => void show());
  addEventListener("popstate", () => void show());
  document.addEventListener("svp-preferences-change", restart);
  document.addEventListener("svp-blocked-change", restart);
  let account = settings.accountId();
  document.addEventListener("svp-settings-change", () => { // signed in or out
    if (settings.accountId() === account) return;
    account = settings.accountId();
    restart();
  });
  void show();
}
