/*!
 * New SuperVidPlayer Profile (/profile): who's using it, and everything in their library in one place.
 * bootstrap.js loads it with components/profile.html.
 *
 * Each part of the library has a tile with how much is in it, and a row with the newest. They load by themselves, so
 * one that fails doesn't take the others with it. Signed out, it's what this browser keeps.
 * Someone can hide rows; that's kept in this browser (svp-profile-hidden).
 */
import { clipCard } from "./svp-clips.js";
import { clipsAllowed, loadClips } from "./svp-clip-editor.js";
import { myChannel, voter } from "./svp-comments.js";
import { link, note, retryButton } from "./svp-explore.js";
import { askFollowed, isNew } from "./svp-follow.js";
import { guestVideos } from "./svp-history.js";
import { loadMine } from "./svp-lists.js";
import { guestKeeps, guestWatch } from "./svp-measure.js";
import * as offline from "./svp-offline.js";
import { cover, listCard, videosOf } from "./svp-playlists.js";
import { bindTopbarButton } from "./svp-popover.js";
import { request, whatFailed } from "./svp-search.js";
import { avatar, blocksReady, bone, card, channelAddress, clock, closeMenus, el, goes, iconButton, own, picture, rail, safeMedia, shown, size, textButton, videoCard } from "./svp-videos.js";

const ui = window.MunetiosExpressive;
const settings = window.SVPSettings;
const pages = window.SVPPages;
const t = (key, vars) => ui.t(key, vars);
const number = (value) => new Intl.NumberFormat(ui.locale).format(value);
const some = (key, n) => t(`${key}${new Intl.PluralRules(ui.locale).select(n) === "one" ? "One" : "Other"}`, { n: number(n) });
const IN_ROW = 12; // the newest ones; See all has everything
const HIDDEN = "svp-profile-hidden";
const isOpen = () => pages.page() === "profile";
const isShort = (video) => video.kind === "short";
const downloadsAllowed = () => window.MunetiosOrgPolicies?.allowed?.("supervidplayer", "downloads") !== false;

/* ------------------------------------------------------------- the library's parts */
const videoItem = (from) => (video) => videoCard(video, false, "home", from);
const videoArt = (video) => safeMedia(video.thumbnail);
const visible = (videos) => videos.filter((video) => !video.unavailable && shown(video));
const watched = () => guestWatch().sort((a, b) => String(b.watchedAt).localeCompare(String(a.watchedAt)));
const unfinished = (entry) => Number(entry.position) >= 1 && Number(entry.position) < Number(entry.duration) - 2;

let lists = null; // Watch later and the playlists come together
const loadLists = (life) => (lists ||= loadMine(life.signal).catch((error) => { lists = null; throw error; }));

/**
 * load(life) returns { items, words, art }: the row's cards, what the tile says, and up to 3 pictures for it.
 * A part without `tile` only has a row.
 */
const PARTS = {
  resume: {
    icon: "play", name: "svpContinueWatching", address: () => pages.history(), tile: false,
    async load(life) {
      const videos = settings.signedIn()
        ? (await request(`/library/history?${settings.apply(new URLSearchParams({ unfinished: "1", size: IN_ROW }))}`, { signal: wait(life) })).videos || []
        : guestKeeps() ? await guestVideos(watched().filter(unfinished).slice(0, IN_ROW), life) : [];
      return { items: visible(videos) };
    },
    card: videoItem("history"),
  },
  history: {
    icon: "history", name: "history", address: () => pages.history(),
    async load(life) {
      if (!settings.signedIn()) {
        await settings.sure();
        const entries = watched();
        const items = visible(await guestVideos(entries.slice(0, IN_ROW), life));
        return { items, words: entries.length || guestKeeps() ? some("svpChVideos", entries.length) : t("svpPrfOff"), art: items.map(videoArt) };
      }
      const data = await request(`/library/history?${settings.apply(new URLSearchParams({ size: IN_ROW }))}`, { signal: wait(life) });
      const items = visible(data.videos || []);
      const off = data.settings?.saveHistory === false || data.settings?.paused === true;
      return { items, words: off && !data.total ? t("svpPrfOff") : some("svpChVideos", Number(data.total) || 0), art: items.map(videoArt) };
    },
    card: videoItem("history"),
  },
  later: {
    icon: "clock", name: "watchLater", address: () => pages.later(),
    async load(life) {
      const videos = videosOf((await loadLists(life)).later || {});
      const length = videos.reduce((sum, video) => sum + (Number(video.durationSeconds) || 0), 0);
      return { items: videos.slice(0, IN_ROW), words: [some("svpChVideos", videos.length), length && clock(length)].filter(Boolean).join(" · "), art: videos.map(videoArt) };
    },
    card: videoItem("later"),
  },
  playlists: {
    icon: "list-video", name: "playlists", address: () => pages.playlists(),
    async load(life) {
      const mine = [...(await loadLists(life)).mine || []].sort((a, b) => String(b.updatedAt || b.createdAt || "").localeCompare(String(a.updatedAt || a.createdAt || "")));
      return { items: mine.slice(0, IN_ROW), words: some("svpPlsCount", mine.length), art: mine.map((list) => cover(list).querySelector("img")?.src || "") };
    },
    card: listCard,
  },
  liked: {
    icon: "thumbs-up", name: "likedDisliked", row: "svpLikedTab", address: () => pages.liked(),
    async load(life) {
      const { videos = [] } = await request("/library/reactions", { headers: voter(), signal: wait(life) });
      const liked = visible(videos.filter((video) => video.reaction === "like"));
      return { items: liked.slice(0, IN_ROW), words: some("svpChVideos", videos.length), art: liked.map(videoArt) };
    },
    card: videoItem("liked"),
  },
  downloads: {
    icon: "download", name: "downloads", address: () => pages.downloads(), allowed: downloadsAllowed,
    async load() {
      await offline.ready;
      const ready = (await offline.list()).filter((entry) => entry.state === "done").sort((a, b) => String(b.completedAt).localeCompare(String(a.completedAt)));
      const items = await Promise.all(ready.slice(0, IN_ROW).map(async (entry) => ({ ...entry, id: entry.key, art: await savedPicture(entry) })));
      const bytes = ready.reduce((sum, entry) => sum + (Number(entry.total || entry.bytes) || 0), 0);
      return { items, words: [some("svpChVideos", ready.length), bytes && size(bytes)].filter(Boolean).join(" · "), art: items.map(({ art }) => art) };
    },
    card: downloadCard,
  },
  clips: {
    icon: "scissors", name: "clips", address: () => pages.clips(), allowed: clipsAllowed,
    async load(life) {
      const clips = [...await loadClips(life.signal)].sort((a, b) => String(b.createdAt || b.publishedAt || "").localeCompare(String(a.createdAt || a.publishedAt || "")));
      return { items: clips.slice(0, IN_ROW), words: some("svpClipsCount", clips.length), art: clips.map(({ thumbnail }) => (/^data:image\/jpeg;base64,/.test(thumbnail || "") ? thumbnail : safeMedia(thumbnail))) };
    },
    card: (clip) => clipCard(clip).node,
  },
  followers: {
    icon: "users", name: "svpFlwChannels", address: () => pages.followers({ show: "channels" }), kind: "people",
    async load(life) {
      const { channels = [] } = await askFollowed("/followers", {}, wait(life));
      const items = channels.filter((channel) => shown({ channelId: channel.id })).sort((a, b) => (Date.parse(b.lastUploadAt) || 0) - (Date.parse(a.lastUploadAt) || 0));
      return { items: items.slice(0, 24), words: some("svpFlwCount", items.length), faces: items };
    },
    card: personCard,
  },
};
const saved = new Map(); // video id -> the address of its saved picture, so it's made once
async function savedPicture({ videoId, thumbnail }) {
  if (!saved.get(videoId)) saved.set(videoId, await offline.thumbnail(videoId).catch(() => null));
  return saved.get(videoId) || safeMedia(thumbnail);
}
const wait = (life, time = 60000) => AbortSignal.any([life.signal, AbortSignal.timeout(time)]);

function downloadCard(entry) {
  const thumb = el("div", "svp-result-thumb", picture(safeMedia(entry.art), () => el("span", "svp-result-blank", ui.icon(isShort(entry) ? "zap" : "play"))));
  if (entry.durationSeconds) {
    const time = el("time", "svp-result-time", clock(entry.durationSeconds));
    time.dateTime = `PT${Math.floor(entry.durationSeconds)}S`;
    time.dir = "ltr";
    thumb.append(time);
  }
  const node = card("svp-home-card liquid-glass svp-prf-download", entry.title, (title) => [thumb, el("div", "svp-home-info", el("div", "svp-result-text", [
    title, entry.channelName ? el("p", "svp-result-facts", own(entry.channelName)) : null, el("p", "svp-result-facts", size(entry.total || entry.bytes || 0)),
  ]))], null, pages.watch({ v: entry.videoId, offline: "1" }));
  node.classList.toggle("is-short", isShort(entry));
  return node;
}
function personCard(channel) {
  const face = avatar(channel.name, channel.profilePictureUrl || channel.avatar, "mx-avatar-lg");
  const live = Boolean(channel.live && channel.liveVideoId);
  const open = goes(el("a", "svp-prf-person", [face, own(channel.name)]), live ? pages.watch({ v: channel.liveVideoId }) : channelAddress(channel.id, channel.username));
  if (live) open.append(el("span", "svp-prf-live", t("live")));
  else if (isNew(channel)) {
    const dot = el("span", "svp-prf-new");
    dot.setAttribute("role", "img");
    dot.setAttribute("aria-label", t("svpSideNewVideo"));
    open.append(dot);
  }
  return el("li", "", open);
}

/* ------------------------------------------------------------- the page */
let parts;
let life = null; // ends when everything loads again
let here = false;
const state = new Map(); // part -> { data, error, sign }
const drawnRows = new Map(); // part -> its section
const names = () => Object.keys(PARTS).filter((name) => PARTS[name].allowed?.() !== false);
function hidden() {
  try { const saved = JSON.parse(localStorage.getItem(HIDDEN)); return Array.isArray(saved) ? saved : []; } catch { return []; }
}

/* ------------------------------------------------------------- who it is */
let person = null;
let known = {}; // the account and the channel the last time they answered
async function drawPerson(mine) {
  const signedIn = settings.signedIn();
  const remembered = settings.remembered();
  let channel = null;
  person = null;
  if (signedIn) {
    const [session, active] = await Promise.allSettled([
      fetch("/api/auth/session", { cache: "no-store", signal: wait(mine) }).then((response) => { if (!response.ok) throw new Error(`The session returned ${response.status}`); return response.json(); }), myChannel(),
    ]);
    if (mine !== life) return;
    const id = settings.accountId();
    if (known.id !== id) known = { id };
    if (session.value) known.person = session.value.account;
    if (!active.reason) known.channel = active.value;
    person = known.person || null;
    channel = known.channel || null;
    if (active.reason) console.error("SuperVidPlayer could not load the channel", active.reason);
  }
  const name = signedIn ? person?.displayName || channel?.name || person?.email || t("profile") : t(remembered ? "profile" : "svpPrfGuest");
  const sign = JSON.stringify([ui.locale, name, person, channel?.id, channel?.name, channel?.profilePictureUrl, signedIn, remembered]);
  if (parts.title.sign === sign) return; // the same as before
  parts.title.sign = sign;
  const face = signedIn && avatar(name, person?.picture || channel?.profilePictureUrl, "mx-avatar-xl");
  parts.face.replaceChildren(...(face ? face.childNodes : [ui.icon("circle-user")]));
  parts.title.replaceChildren(own(name));
  parts.about.replaceChildren(...(signedIn ? [person?.email && person.email !== name ? el("bdi", "", person.email) : ""] : [remembered ? "" : t(window.SVPStorage.say("svpPrfGuestBody"))]));
  const buttons = [];
  if (remembered) {
    const yours = channel ? [avatar(channel.name, channel.profilePictureUrl || channel.avatar, "mx-avatar-sm"), el("span", "", t("yourChannel"))] : signedIn && "channel" in known ? [ui.icon("user-round-plus"), el("span", "", t("svpChCreate"))] : [ui.icon("square-user"), el("span", "", t("yourChannel"))];
    buttons.push(goes(el("a", "mx-btn mx-btn-filled", yours), pages.yours()));
    const recap = textButton("mx-btn", "party-popper", t("svpRecap"));
    recap.setAttribute("data-svp-recap-open", "");
    recap.setAttribute("aria-haspopup", "dialog");
    const account = el("a", "mx-btn", [ui.icon("settings"), el("span", "", t("svpAccountSettings"))]);
    account.href = pages.account();
    buttons.push(recap, account);
  } else {
    const signIn = el("a", "mx-btn mx-btn-filled", [ui.icon("log-in"), el("span", "", t("signIn"))]);
    signIn.href = pages.signin({ continue: location.pathname });
    buttons.push(signIn);
  }
  parts.actions.replaceChildren(...buttons);
  ui.enhance(parts.actions);
}

/* ------------------------------------------------------------- the tiles */
function drawTiles() {
  const wanted = names().filter((name) => PARTS[name].tile !== false);
  for (const node of [...parts.tiles.children]) if (!wanted.includes(node.dataset.tile)) node.remove();
  wanted.forEach((name, index) => {
    const { icon, name: label, address } = PARTS[name];
    let node = parts.tiles.querySelector(`[data-tile="${name}"]`);
    if (!node) {
      const words = el("span", "svp-result-facts");
      const art = el("span", "svp-prf-art");
      art.setAttribute("aria-hidden", "true");
      node = el("li", "", goes(el("a", "svp-prf-tile liquid-glass", [el("span", "svp-prf-icon", ui.icon(icon)), el("span", "svp-prf-words", [el("span", "svp-prf-name", t(label)), words]), art]), address()));
      node.dataset.tile = name;
      Object.assign(node, { words, art });
      ui.enhance(node);
    }
    if (parts.tiles.children[index] !== node) parts.tiles.insertBefore(node, parts.tiles.children[index] || null);
    const { data, error } = state.get(name) || {};
    if (data) {
      node.words.textContent = data.words;
      const faces = data.faces?.slice(0, 3);
      const art = faces ? [] : [...new Set((data.art || []).filter(Boolean))].slice(0, 3);
      const sign = JSON.stringify(faces?.map((one) => [one.id, one.profilePictureUrl]) || art);
      if (node.sign !== sign) {
        node.sign = sign;
        node.art.classList.toggle("is-faces", Boolean(faces));
        node.art.replaceChildren(...(faces ? faces.map((one) => avatar(one.name, one.profilePictureUrl || one.avatar, "mx-avatar-md")) : art.map((url) => el("span", "", picture(url, () => ui.icon(icon))))));
      }
    } else if (error) node.words.textContent = t("svpPrfNotLoaded");
    else node.words.replaceChildren(bone("svp-bone"));
  });
}

/* ------------------------------------------------------------- the rows */
let sequence = 0;
function makeRow(name) {
  const { icon, name: label, row, address, kind } = PARTS[name];
  const words = t(row || label);
  const title = el("h2", "", [ui.icon(icon), el("span", "", words)]);
  title.id = `svpProfileRow${++sequence}`;
  const [back, next] = [iconButton("svp-rail-btn", "chevron-left", t("previous")), iconButton("svp-rail-btn", "chevron-right", t("next"))];
  const all = link("mx-btn svp-ex-all", null, t("svpExSeeAll"), address());
  all.setAttribute("aria-label", `${t("svpExSeeAll")}: ${words}`);
  const list = el("ul", kind === "people" ? "svp-prf-people" : "svp-home-resume");
  const node = el("section", "svp-prf-row", [el("div", "svp-home-row-head", [title, el("div", "svp-home-row-tools", [all, back, next])]), list]);
  node.setAttribute("aria-labelledby", title.id);
  node.dataset.row = name;
  const fit = rail(list, back, next);
  ui.enhance(node);
  return { node, list, fit, sign: "" };
}
function fillRow(name, { data, error }) {
  let row = drawnRows.get(name);
  if (!row) drawnRows.set(name, row = makeRow(name));
  const sign = error && !data ? "error" : JSON.stringify([ui.locale, data.items]);
  if (row.sign === sign) return row.node;
  row.sign = sign;
  closeMenus(row.list);
  const held = row.list.contains(document.activeElement);
  row.node.querySelector(".svp-ex-row-error")?.remove();
  row.list.hidden = sign === "error";
  if (sign === "error") row.node.append(note("cloud-off", whatFailed("svpErrLoad", error, { name: t(PARTS[name].row || PARTS[name].name) }), "", retryButton(() => { state.delete(name); draw(); void load(name, life); }), "svp-ex-row-error liquid-glass"));
  else row.list.replaceChildren(...data.items.map(PARTS[name].card));
  ui.enhance(row.node);
  if (held) row.node.querySelector(".svp-ex-all").focus({ preventScroll: true }); // the card that had it was replaced
  requestAnimationFrame(() => row.fit?.());
  return row.node;
}
function boneRow() {
  const node = el("section", "svp-prf-row", [bone("svp-bone svp-prf-title-bone"), el("ul", "svp-home-resume", Array.from({ length: 5 }, () => el("li", "svp-result svp-home-card svp-home-bone liquid-glass", [bone("svp-result-thumb"), el("div", "svp-result-text", [bone("svp-bone is-title"), bone("svp-bone is-short")])])))]);
  node.setAttribute("aria-hidden", "true");
  return node;
}
function draw() {
  if (!isOpen()) return;
  drawTiles();
  const down = allFailed();
  if (parts.message.hidden === down) {
    parts.message.hidden = !down;
    if (down) pages.failed(parts.message, () => restart()); else parts.message.replaceChildren();
  }
  const all = names();
  const off = hidden();
  const waiting = all.some((name) => !state.has(name));
  const nodes = all.filter((name) => !off.includes(name)).map((name) => {
    const found = state.get(name);
    return found && (found.data?.items.length || found.error && !found.data && !down) ? fillRow(name, found) : null;
  }).filter(Boolean);
  if (waiting) nodes.push(parts.bones ||= boneRow());
  else if (!down && !nodes.length && all.every((name) => !state.get(name).data?.items.length)) nodes.push(parts.empty ||= note("library", t("svpPrfEmpty"), t("svpPrfEmptyBody"), link("mx-btn mx-btn-filled", "compass", t("svpExplore"), pages.explore())));
  for (const node of [...parts.rows.children]) if (!nodes.includes(node)) { closeMenus(node); node.remove(); }
  nodes.forEach((node, index) => { if (parts.rows.children[index] !== node) parts.rows.insertBefore(node, parts.rows.children[index] || null); });
  parts.status.textContent = waiting ? t("loading") : "";
}

/* ------------------------------------------------------------- choosing the rows */
bindTopbarButton("svpProfileRowsBtn", (wrapper) => {
  const close = iconButton("", "x", t("close"));
  close.addEventListener("click", () => wrapper.close(true));
  const box = el("div", "svp-popover svp-filter-panel svp-home-panel", [
    el("div", "svp-filter-header", [el("h2", "svp-search-title", t("svpPrfRows")), close]),
    el("ul", "mx-list", names().map((name) => {
      const input = el("input");
      input.type = "checkbox";
      input.setAttribute("role", "switch");
      input.checked = !hidden().includes(name);
      input.dataset.name = name;
      input.addEventListener("change", () => {
        const next = hidden().filter((one) => one !== name);
        if (!input.checked) next.push(name);
        try { localStorage.setItem(HIDDEN, JSON.stringify(next)); } catch (error) { console.error("SuperVidPlayer could not save the rows", error); input.checked = !input.checked; return ui.toast(whatFailed("svpErrSave", error), { type: "error" }); }
        for (const other of document.querySelectorAll(`.svp-home-panel input[data-name="${name}"]`)) other.checked = input.checked; // other open copies
        draw();
      });
      return el("li", "", el("label", "mx-list-item", [
        el("span", "mx-list-lead", ui.icon(PARTS[name].icon)), el("span", "mx-list-text", el("span", "mx-list-title", t(PARTS[name].row || PARTS[name].name))),
        el("span", "mx-switch", [input, el("span", "mx-switch-track", el("span", "mx-switch-thumb", ui.icon("check")))]),
      ]));
    })),
  ]);
  box.setAttribute("role", "dialog");
  box.setAttribute("aria-label", t("svpPrfRows"));
  return { panel: box };
});

/* ------------------------------------------------------------- loading */
async function load(name, mine) {
  let found;
  try { found = { data: await PARTS[name].load(mine) }; }
  catch (error) {
    if (mine !== life) return;
    console.error(`SuperVidPlayer could not load “${name}”`, error);
    found = { error, data: state.get(name)?.data }; // what was there before stays
  }
  if (mine !== life) return;
  state.set(name, found);
  draw();
}
/** Nothing that needs the server could be loaded: that's the connection, not one part. */
function allFailed() {
  const local = (name) => name === "downloads" || name === "clips" && !settings.remembered();
  const asked = names().filter((name) => !local(name));
  return asked.length > 0 && asked.every((name) => state.get(name)?.error && !state.get(name).data);
}
/** Loads everything. What's on screen stays until something newer is here. */
async function loadAll() {
  life?.abort();
  const mine = life = new AbortController();
  lists = null;
  draw();
  await Promise.all([settings.ready, blocksReady()]);
  if (mine !== life) return;
  void drawPerson(mine);
  for (const name of names()) void load(name, mine);
}
/** Something changed: only these parts are asked for again. */
const waitingFor = new Set();
let timer = 0;
function again(...changed) {
  for (const name of changed) waitingFor.add(name);
  clearTimeout(timer);
  timer = setTimeout(() => {
    const now = [...waitingFor].filter((name) => names().includes(name));
    waitingFor.clear();
    if (!here || !life) return; // it loads everything when it opens
    if (now.includes("later") || now.includes("playlists")) lists = null;
    for (const name of now) void load(name, life);
  }, 250);
}
function restart() {
  life?.abort();
  state.clear();
  drawnRows.clear();
  parts.rows.replaceChildren();
  parts.tiles.replaceChildren();
  parts.empty = null;
  here = false;
  show();
}
function show() {
  if (!isOpen()) { here = false; return; }
  document.title = `${t("profile")} - SuperVidPlayer`;
  if (here) return;
  here = true;
  void loadAll();
}

export default function setup(host) {
  parts = Object.fromEntries(Array.from(host.querySelectorAll("[data-part]"), (node) => [node.dataset.part, node]));
  parts.refresh.addEventListener("click", () => void pages.refresh(restart, [...state.values()].some(({ data }) => data)));
  document.addEventListener("svp-route-change", show);
  addEventListener("popstate", show);
  document.addEventListener("svp-playlists-change", () => again("later", "playlists"));
  document.addEventListener("svp-clips-change", () => again("clips"));
  document.addEventListener("svp-follow-change", () => again("followers"));
  document.addEventListener("svp-history-change", () => again("history", "resume"));
  document.addEventListener("svp-offline-change", () => again("downloads"));
  document.addEventListener("svp-channel-change", () => { if (here && life) void drawPerson(life); });
  document.addEventListener("svp-blocked-change", () => setTimeout(() => { if (here) void loadAll(); }, 350)); // after the cards are gone
  document.addEventListener("svp-preferences-change", restart);
  let account = settings.accountId();
  document.addEventListener("svp-settings-change", () => { // signed in or out
    if (settings.accountId() === account) return;
    account = settings.accountId();
    restart();
  });
  show();
}
