/*!
 * New SuperVidPlayer watch page (/watch?v=<video id>, and &t=<seconds> to start there).
 * svp-pages.js starts it, so the player and the tabs work without bootstrap.js. What's under the video, and what's in
 * the tabs, wait for components/watch.html, which bootstrap.js loads.
 *
 * The player is svp-player.js. Beside it: Chat (premieres), Party (svp-party.js, while someone is in one), Videos, Transcript, Moments and Comments, each filled in
 * when it's first opened. Leaving the page pauses the video, and coming Back to it goes on from there.
 */
import { collabButton } from "./svp-collab.js";
import { Player, isReason } from "./svp-player.js";
import { fullDate, openChat, openComments, note, richText, voter } from "./svp-comments.js";
import { endItem, loadEnds } from "./svp-endscreen.js";
import { gameCard } from "./svp-game.js";
import { openMoments, openTranscript } from "./svp-transcript.js";
import { followControls, followState, guestFollowing, loadLevel } from "./svp-follow.js";
import { createList, listId, listTitle, loadList } from "./svp-lists.js";
import { createParty } from "./svp-party.js";
import * as premiereMusic from "./svp-premiere-music.js";
import { WatchMeter, guestWatch, keepGuestWatch, send } from "./svp-measure.js";
import { busyMany, freshCounts, manySetting, minusThumb, ownOf, rateMany, removeLabel } from "./svp-many-likes.js";
import { vote } from "./svp-votes.js";
import { request, search, timeAgo, openDialog, whatFailed } from "./svp-search.js";
import { avatar, badge, blocksReady, bone, channelLink, channelPicture, clippable, confirm, field, clock, count, el, goes, knownVideo, moreButton, openClip, openDownload, openPlaylists, openShare, own, picture, queued, safeMedia, shown, swapIcon, textButton, unqueue, verified, videoCard, watch, wordsOf } from "./svp-videos.js";

const ui = window.MunetiosExpressive;
const settings = window.SVPSettings;
const t = (key, vars) => ui.t(key, vars);
const compact = (value) => new Intl.NumberFormat(ui.locale, { notation: "compact", maximumFractionDigits: 1 }).format(value);
const exact = (value) => new Intl.NumberFormat(ui.locale).format(value);

let parts = {};
let player;
let party;
let page = null; // the open video's: { id, video, life, tabs, related, ... }
let adult = false; // agreed to see mature videos since the site opened
const watched = []; // ids, for Previous
const address = () => new URLSearchParams(location.search);
const tabOf = (name) => document.getElementById(`svpTab${name}`);
const panelOf = (name) => document.getElementById(`svpPanel${name}`);

/* ------------------------------------------------------------- history */
let meter; // how long the video really played
let savedAt = 0;
let savedPosition = -1;
function flush() { if (page?.counted) meter.flush(page.id, player.duration); }
function savePosition(force) {
  const video = page?.video;
  const { media } = player;
  if (!video || media.readyState < 1 || player.live) return;
  const position = Math.floor(media.currentTime);
  if (position === savedPosition || !force && Date.now() - savedAt < 15000) return;
  savedAt = Date.now();
  savedPosition = position;
  if (page.engine) void page.engine.saveProgress(page.id, position); // a download keeps its own
  if (settings.signedIn()) {
    if (video.playbackProgressEnabled && video.playbackOwner && video.playbackOwner !== "guest") void send("/progress", { videoId: page.id, accountId: video.playbackOwner, positionSeconds: position }).catch(() => { savedPosition = -1; });
  } else keepGuestWatch(page.id, position, player.duration);
}
async function countView() {
  const mine = page;
  if (!mine?.video || mine.counted || mine.counting) return;
  mine.counting = true;
  try {
    const response = await send("/watch", { action: "view", videoId: mine.id });
    mine.counted = response.ok;
    const { viewCount } = await response.json();
    if (Number.isFinite(viewCount)) { mine.video.viewCount = viewCount; if (mine === page) drawFacts(); }
  } catch { /* it's counted when it plays again */ }
  mine.counting = false;
}

/* ------------------------------------------------------------- the video and what's under it */
/** The number of the week, counted the way people do where this language is spoken. */
function weekOf(date) {
  const place = new Intl.Locale(ui.locale);
  const { firstDay = 1, minimalDays = 1 } = place.getWeekInfo?.() || place.weekInfo || {};
  const startOf = (year) => { // the first day of the year's first week
    const first = new Date(year, 0, 1);
    const before = (first.getDay() - firstDay % 7 + 7) % 7;
    return new Date(year, 0, 1 - before + (7 - before >= minimalDays ? 0 : 7));
  };
  const year = date.getFullYear();
  const start = [year + 1, year, year - 1].map(startOf).find((day) => day <= date);
  return Math.floor(Math.round((new Date(year, date.getMonth(), date.getDate()) - start) / 86400000) / 7) + 1;
}
/** The day, the date, the week and the time. */
function wholeDate(value) {
  const date = new Date(value);
  return [
    new Intl.DateTimeFormat(ui.locale, { dateStyle: "full" }).format(date),
    t("svpWtWeek", { n: new Intl.NumberFormat(ui.locale).format(weekOf(date)) }),
    new Intl.DateTimeFormat(ui.locale, { timeStyle: "short", hour12: true }).format(date),
  ].join(" · ");
}
const MARK = /#[\p{L}\p{N}\p{M}_]+/gu;
/** The first three: the creator's tags, then the ones in the description. */
function hashtags(video) {
  const tags = (Array.isArray(video.tags) ? video.tags : []).filter((tag) => typeof tag === "string").map((tag) => tag.trim().replace(/^#+/, "").replace(/\s+/g, ""));
  const found = new Map();
  for (const tag of [...tags, ...(String(video.description || "").match(MARK) || []).map((tag) => tag.slice(1))]) if (tag && !found.has(tag.toLowerCase())) found.set(tag.toLowerCase(), tag);
  return [...found.values()].slice(0, 3);
}
/** The labels under the title. Each one is made once, so the numbers can change while someone uses them. */
function drawFacts() {
  if (!whole()) return;
  const mine = page;
  const { video, watching } = mine;
  const labels = mine.labels ||= new Map();
  const nodes = [];
  const add = (key, icon, words, title = "", act) => {
    let node = labels.get(key);
    if (!node) {
      node = el(act ? "button" : "span", `svp-fact is-${key.replace(/:.*/, "")}`, [ui.icon(icon), el("span")]);
      if (act) { node.type = "button"; node.addEventListener("click", act); }
      labels.set(key, node);
    }
    const text = wordsOf(node);
    if (text.svpWords !== words) text.textContent = text.svpWords = words;
    if (node.title !== title) node.title = title;
    nodes.push(node);
    return node;
  };
  if (mine.engine) add("saved", "download", t("downloadsDownloaded"));
  if (Number.isFinite(Number(video.viewCount ?? NaN))) add("views", "eye", count(Number(video.viewCount), "svpViewsOne", "viewsCount"), exact(video.viewCount));
  const date = video.publishedAt || video.createdAt;
  const when = date && !(video.premiereStartsInMs > 0) && timeAgo(date);
  if (when) {
    const all = wholeDate(date);
    const button = add("date", "calendar", mine.wholeDate ? all : when, mine.wholeDate ? when : all, () => { mine.wholeDate = !mine.wholeDate; drawFacts(); });
    button.setAttribute("aria-pressed", String(Boolean(mine.wholeDate)));
  }
  if (video.durationSeconds > 0) add("length", "clock", `${t("svpWtLength")} ${clock(video.durationSeconds)}`);
  if (video.likeCount !== null && video.likeCount !== undefined) {
    for (const [key, icon, name, value] of [["likes", "thumbs-up", "svpWtLikes", video.likeCount], ["dislikes", "thumbs-down", "svpWtDislikes", video.dislikeCount]]) add(key, icon, `${t(name)} ${compact(Number(value) || 0)}`, exact(Number(value) || 0));
  }
  if (watching > 1) add("now", "radio", t("svpWtWatching", { n: compact(watching) }));
  for (const tag of hashtags(video)) {
    const button = add(`tag:${tag}`, "hash", tag, "", () => search(`#${tag}`));
    button.setAttribute("aria-label", `#${tag}`);
    wordsOf(button).dir = "auto";
  }
  if (video.clip?.sourceId) { // a part of another video
    const { sourceId, sourceTitle, start, end } = video.clip;
    if (!labels.has("clip")) labels.set("clip", el("span", "svp-watch-clip", [ui.icon("scissors"), el("span", "", t("svpClipsFrom")), goes(el("a", "svp-channel-link", own(sourceTitle || t("svpClipsUntitledSource"))), window.SVPPages.watch({ v: sourceId, t: String(start), end: String(end) }))]));
    nodes.push(labels.get("clip"));
  }
  if (nodes.length !== parts.facts.children.length || nodes.some((node, index) => parts.facts.children[index] !== node)) {
    parts.facts.replaceChildren(...nodes);
    ui.enhance(parts.facts);
  }
}

/* What people should know before they watch: who can see it, paid promotion, and altered content */
function drawBadges() {
  if (!parts.badges) return;
  const { video } = page;
  const all = [
    ["followers_only", "unlisted", "private"].includes(video.visibility) && [{ followers_only: "users", unlisted: "link", private: "lock" }[video.visibility], `visibility_${video.visibility}`],
    video.paidPromotion && ["info", "detailsPaidPromotion"], video.syntheticContent && ["sparkles", "detailsSynthetic"], video.premiere === true && ["clapperboard", "svpPremiere"],
  ].filter(Boolean);
  parts.badges.replaceChildren(...all.map(([icon, key]) => badge(icon, t(key))));
  parts.badges.hidden = !all.length;
}
/* The channel, and Follow. With collaborators, all their channels (svp-collab.js) */
function drawChannel() {
  const mine = page;
  const { video } = mine;
  const followers = el("span", "svp-result-facts", "");
  const face = el("div", "svp-result-text", [el("div", "svp-watch-name", [channelLink(video.channelId, video.channelName, video.channelHandle), video.channelVerified ? verified() : null]), followers]);
  const drawFollowers = () => { followers.textContent = Number.isFinite(Number(video.channelFollowerCount ?? NaN)) ? count(Number(video.channelFollowerCount), "svpFollowersOne", "svpFollowersOther") : ""; };
  const state = followState({ id: video.channelId, name: video.channelName, following: video.following, followers: video.channelFollowerCount, level: mine.level }, (next) => {
    Object.assign(video, { following: next.following, channelFollowerCount: next.followers });
    mine.level = next.level;
    drawFollowers();
  });
  drawFollowers();
  if (!mine.engine) void loadLevel(state, mine.life.signal);
  if (video.collaborators?.length && video.channelId) return void parts.channel.replaceChildren(collabButton(video, { size: "mx-avatar-md", state, left: () => { if (mine === page) drawChannel(); } }));
  const yours = video.channelOwn || video.isOwner || !video.channelId || mine.engine;
  parts.channel.replaceChildren(channelPicture(video.channelId, video.channelName, video.channelHandle, video.channelAvatar, "mx-avatar-md"), face, ...(yours ? [] : [el("div", "svp-follow", followControls(state))]));
}

const share = (value) => new Intl.NumberFormat(ui.locale, { style: "percent", minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(value);
let percentShown = settings.get().reactionPercent;
document.addEventListener("svp-settings-change", () => {
  if (settings.get().reactionPercent === percentShown) return;
  percentShown = settings.get().reactionPercent;
  page?.drawRating?.();
});
/* Like and Dislike, with the like ratio under them */
function rating() {
  const { video } = page;
  const known = () => video.likeCount !== null && video.dislikeCount !== null && video.likeCount !== undefined;
  const fill = el("span");
  const bar = el("span", "svp-ratio-bar", fill);
  bar.setAttribute("aria-hidden", "true");
  const text = el("span", "svp-ratio-text");
  const make = (value, icon, key, field) => {
    const button = el("button", "svp-rate", [ui.icon(icon), el("span")]);
    button.type = "button";
    button.addEventListener("click", () => react(value));
    return { button, draw() {
      const amount = Number(video[field]) || 0;
      button.setAttribute("aria-pressed", String(video.multipleReactions ? ownOf(video, value) > 0 : video.selectedReaction === value));
      const all = (Number(video.likeCount) || 0) + (Number(video.dislikeCount) || 0);
      wordsOf(button).textContent = !known() ? t(key) : settings.get().reactionPercent && all ? `${compact(amount)} · ${share(amount / all)}` : compact(amount);
      button.title = known() ? `${t(key)}: ${exact(amount)}` : t(key);
      button.setAttribute("aria-label", button.title);
    } };
  };
  const both = [make("like", "thumbs-up", "watchLike", "likeCount"), make("dislike", "thumbs-down", "watchDislike", "dislikeCount")];
  // Remove like and Remove dislike, while the video allows more than one: they only take this person's own away
  const removers = ["like", "dislike"].map((value) => {
    const button = el("button", "svp-rate svp-rate-remove", [minusThumb(value), el("span")]);
    button.type = "button";
    button.addEventListener("click", () => many(value, true));
    return { button, draw() {
      const own = ownOf(video, value), label = t(removeLabel(value));
      wordsOf(button).textContent = own ? `${label} · ${compact(own)}` : label;
      button.title = own ? `${label}: ${exact(own)}` : label;
      button.setAttribute("aria-label", button.title);
      button.setAttribute("aria-disabled", String(!own));
    } };
  });
  const removeRow = el("div", "svp-rate-buttons svp-rate-removes", removers.map(({ button }) => button));
  const draw = () => {
    both.forEach((one) => one.draw());
    removeRow.hidden = !video.multipleReactions;
    if (video.multipleReactions) removers.forEach((one) => one.draw());
    const [likes, dislikes] = [Number(video.likeCount) || 0, Number(video.dislikeCount) || 0];
    const total = likes + dislikes;
    bar.hidden = text.hidden = !known();
    bar.classList.toggle("is-empty", !total);
    fill.style.width = `${total ? likes / total * 100 : 0}%`;
    // Rounded down, so it only says 100% when everyone liked it
    if (page?.video === video) drawFacts();
    text.textContent = total ? t("svpWtLikedShare", { n: new Intl.NumberFormat(ui.locale, { style: "percent", minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(Math.floor(likes / total * 1000 + 1e-9) / 1000) }) : t("svpNoRatings");
  };
  const pop = (value) => { const { button } = both[Number(value === "dislike")]; button.classList.remove("is-popping"); void button.offsetWidth; button.classList.add("is-popping"); };
  function many(value, remove = false) {
    const mine = page;
    if (!remove) pop(value);
    void rateMany(video, value, { remove, id: mine.id, paint: () => { if (mine === page) draw(); }, message: "SuperVidPlayer could not rate the video" });
  }
  async function react(value) {
    if (video.multipleReactions) return many(value);
    const mine = page;
    const saving = vote(video, value, {
      fields: { like: "likeCount", dislike: "dislikeCount" }, message: "SuperVidPlayer could not rate the video", paint: () => { if (mine === page) draw(); },
      async send(reaction) {
        const answer = await request("/watch", { method: "POST", headers: voter(), body: { action: "reaction", videoId: mine.id, reaction } }); // null takes the vote back
        return { answer, counts: known() && answer.counts && { likeCount: answer.counts.likeCount, dislikeCount: answer.counts.dislikeCount } };
      },
    });
    if (video.selectedReaction) pop(value);
    const answer = await saving;
    if (!answer) return;
    manySetting(video, answer.multipleReactions, answer);
    if (mine === page) draw();
  }
  draw();
  page.drawRating = draw;
  const group = el("div", "svp-rate-box", [el("div", "svp-rate-buttons", both.map(({ button }) => button)), removeRow, bar, text]);
  group.setAttribute("role", "group");
  group.setAttribute("aria-label", t("svpWtRate"));
  return group;
}
function drawActions() {
  const { video } = page;
  const action = (icon, key, act) => {
    const button = textButton("mx-btn svp-watch-action", icon, t(key));
    button.title = t(key);
    button.addEventListener("click", async () => { await player.leaveFull(); act(button); });
    return button;
  };
  if (page.engine) { // rating and saving need the video itself
    const online = action("globe", "downloadOpenOnline", () => window.SVPPages.go(window.SVPPages.watch({ v: page.id })));
    online.hidden = navigator.onLine === false;
    return void parts.actions.replaceChildren(el("div", "svp-watch-buttons", [
      action("download", "downloads", () => { window.SVPPages.go(window.SVPPages.downloads()); scrollTo({ top: 0, behavior: "instant" }); }),
      online,
      action("share-2", "share", (button) => openShare(video, button, player.media.currentTime)),
    ]));
  }
  const downloads = window.MunetiosOrgPolicies?.allowed?.("supervidplayer", "downloads") !== false;
  parts.actions.replaceChildren(
    rating(),
    el("div", "svp-watch-buttons", [
      action("share-2", "share", (button) => openShare(video, button, player.live ? 0 : player.media.currentTime)),
      downloads ? action("download", "svpDownload", (button) => openDownload(video, button)) : null,
      action("list-plus", "watchSave", (button) => openPlaylists(video, button)),
      clippable(video) ? action("scissors", "svpClpClip", (button) => void openClip(video, button, player.media.currentTime)) : null,
      moreButton(video, "player"),
    ]),
  );
}

const LICENSES = ["cc-by", "cc0", "public-domain"]; // the standard one goes without saying
function drawAbout() {
  const { video } = page;
  const text = el("div", "svp-about-text", richText(video.description?.trim() || t("svpChNoDescription"), (time) => player.seekTo(time, true), false));
  text.dir = "auto";
  text.classList.toggle("is-none", !video.description?.trim());
  const facts = el("dl", "svp-about-facts");
  const fact = (key, value) => [el("dt", "", t(key)), el("dd", "", value)];
  const counts = video.likeCount !== null && video.likeCount !== undefined;
  const lines = (all) => el("span", "svp-about-lines", all.map(own));
  const credits = (video.credits || []).filter((one) => one?.name).map((one) => (one.role ? `${one.role}: ${one.name}` : one.name));
  const songs = (video.musicCredits || []).map((one) => [one?.title, one?.artist, one?.license].filter(Boolean).join(" · ")).filter(Boolean);
  const date = video.publishedAt || video.createdAt;
  facts.append(...[
    date ? fact("svpPublishedOn", fullDate(date)) : [],
    video.durationSeconds ? fact("svpWtDuration", clock(video.durationSeconds)) : [],
    counts ? [...fact("svpWtLikes", exact(video.likeCount || 0)), ...fact("svpWtDislikes", exact(video.dislikeCount || 0))] : [],
    typeof video.game === "string" ? fact("svpGame", own(video.game)) : [],
    credits.length ? fact("detailsCredits", lines(credits)) : [],
    songs.length ? fact("detailsMusicCredits", lines(songs)) : [],
    LICENSES.includes(video.license) ? fact("detailsMusicLicense", t(`license_${video.license.replaceAll("-", "_")}`)) : [],
  ].flat());
  const tags = (Array.isArray(video.tags) ? video.tags : []).filter((tag) => typeof tag === "string" && tag.trim());
  const chips = el("div", "svp-filter-chips", tags.map((tag) => {
    const chip = el("button", "mx-chip", own(tag));
    chip.type = "button";
    chip.addEventListener("click", () => search(`#${tag.replace(/^#+|\s+/g, "")}`));
    return chip;
  }));
  const extra = el("div", "svp-about-more", [facts, tags.length ? chips : null]);
  extra.hidden = true;
  const more = textButton("mx-btn mx-btn-text", "chevron-down", t("watchShowMore"));
  more.setAttribute("aria-expanded", "false");
  more.addEventListener("click", () => {
    const open = extra.hidden;
    extra.hidden = !open;
    parts.about.classList.toggle("is-open", open);
    more.setAttribute("aria-expanded", String(open));
    wordsOf(more).textContent = t(open ? "watchShowLess" : "watchShowMore");
    if (!open) parts.main.scrollIntoView({ block: "nearest" });
  });
  parts.about.classList.remove("is-open");
  parts.about.replaceChildren(...[text, video.game?.id ? gameCard(video.game) : null, extra, more].filter(Boolean));
  ui.enhance(parts.about);
}

/* ------------------------------------------------------------- the Videos tab */
let playlist = null; // the one that plays: { id, list, at, life }, with `list` once it's here and `at`, the place in it
const listVideos = () => (playlist?.list?.videos || []).filter((video) => shown(video));
function findPlace() {
  const at = listVideos().findIndex((video) => String(video.id) === page?.id);
  if (at >= 0) playlist.at = at; // a video from the queue in between keeps the place
}
/** Plays inside this playlist from now on, or in none. It's loaded again when it changed. */
async function useList(id, again = false) {
  if (!again && (playlist?.id || "") === id) return void (playlist && (findPlace(), page?.drawList?.()));
  const before = playlist;
  before?.life.abort();
  const mine = playlist = id ? { id, list: again ? before.list : null, at: again ? before.at : -1, life: new AbortController() } : null;
  page?.drawList?.();
  if (!mine) return;
  try {
    mine.list = await loadList(id, mine.life.signal);
    await blocksReady();
  } catch (error) {
    if (mine.life.signal.aborted) return;
    console.error("SuperVidPlayer could not load the playlist", error);
    if (![403, 404].includes(error.status)) ui.toast(t("svpPlsLoadFailed"), { type: "error" });
  }
  if (mine !== playlist) return;
  findPlace();
  page?.drawList?.();
  if (page) drawNext();
}
/* Shuffle and repeat, kept for each playlist until the browser tab closes, as in the current SuperVidPlayer */
const LIST_KEY = () => `svp-list-state:${playlist.id}`;
function listState(changes) {
  if (!playlist) return {};
  if (!playlist.state) try { playlist.state = JSON.parse(sessionStorage.getItem(LIST_KEY())) || {}; } catch { playlist.state = {}; }
  if (changes) {
    Object.assign(playlist.state, changes);
    try { sessionStorage.setItem(LIST_KEY(), JSON.stringify(playlist.state)); } catch { /* storage is blocked */ }
  }
  return playlist.state;
}
function mix(ids) { for (let at = ids.length - 1; at > 0; at--) { const other = Math.floor(Math.random() * (at + 1)); [ids[at], ids[other]] = [ids[other], ids[at]]; } return ids; }
function nextInList() {
  if (!playlist) return null;
  const videos = listVideos();
  const { shuffle, repeat } = listState();
  let list = videos;
  if (shuffle && videos.length) {
    const ids = videos.map((video) => String(video.id));
    let { order } = listState();
    if (!Array.isArray(order) || order.length !== ids.length || !ids.every((id) => order.includes(id))) { // the one that plays is the first
      const now = String(videos[playlist.at]?.id ?? "");
      order = [...ids.filter((id) => id === now), ...mix(ids.filter((id) => id !== now))];
      listState({ order });
    }
    list = order.map((id) => videos.find((video) => String(video.id) === id));
  }
  const at = shuffle ? list.indexOf(videos[playlist.at]) : playlist.at;
  return list[at + 1] || (repeat === "all" && list.length > 1 ? list[0] : null);
}
/** Repeat video: the player goes on with the same one. */
function drawRepeat() {
  player.again = listState().repeat === "one";
  player.media.loop = player.options.loop || player.again;
}
const nextVideo = () => (page?.engine ? page.related[0] || null : null) || queued().find((item) => String(item.id) !== page?.id) || nextInList() || page?.related?.[0] || null;
function drawNext() {
  drawRepeat();
  const next = page && !party?.follows && nextVideo(); // the host takes a watch party to the next video
  player.upNext = next && { title: next.title, picture: () => el("div", "svp-result-thumb", picture(safeMedia(next.thumbnail), () => el("span", "svp-result-blank", ui.icon("play")))) };
  player.sync();
}
function goNext() {
  const next = nextVideo();
  if (!next) return;
  if (party.locked) return void ui.toast(t("svpPartyNoControl"), { icon: "lock" });
  if (player.mini && window.SVPPages.page() !== "watch") void open(next.id, next.offline); // plays on in the miniplayer, whatever page is open
  else if (next.offline) window.SVPPages.go(window.SVPPages.watch({ v: next.id, offline: "1", ...(next.list && { list: next.list }) }));
  else watch(next.id, playlist?.id);
}
function goPrevious() {
  if (player.media.currentTime > 5 || watched.length < 2) return player.seekTo(0);
  watched.pop();
  const before = watched.pop();
  if (player.mini && window.SVPPages.page() !== "watch") void open(before);
  else watch(before, playlist?.id);
}
function openVideos(panel, mine) {
  const { signal } = mine.life;
  const input = el("input");
  input.type = "checkbox";
  input.checked = player.options.autoplay;
  input.setAttribute("role", "switch");
  input.addEventListener("change", () => { player.save({ autoplay: input.checked }); player.refresh(); });
  mine.autoplay = (on) => { input.checked = on; };
  const queueList = el("ul", "svp-watch-list");
  const keepQueue = el("button", "mx-icon-btn", ui.icon("list-plus"));
  keepQueue.type = "button";
  keepQueue.title = t("svpSaveQueue");
  keepQueue.setAttribute("aria-label", t("svpSaveQueue"));
  keepQueue.addEventListener("click", () => saveQueue(keepQueue));
  const queueBox = el("section", "", [el("div", "svp-tab-head", [el("h2", "", t("svpQueue")), keepQueue]), queueList]);
  const place = el("p", "svp-result-facts");
  const listName = el("h2", "");
  const listItems = el("ol", "svp-watch-list svp-watch-playlist-items");
  const mode = (icon, key) => { const button = el("button", "mx-icon-btn svp-list-mode", ui.icon(icon)); button.type = "button"; button.title = t(key); button.setAttribute("aria-label", t(key)); return button; };
  const [mixed, repeat] = [mode("shuffle", "playlistShuffle"), mode("repeat", "playlistRepeat")];
  const listBox = el("section", "svp-watch-playlist liquid-glass", [el("div", "svp-watch-playlist-head", [ui.icon("list-video"), el("div", "svp-result-text", [listName, place]), mixed, repeat]), listItems]);
  const drawModes = () => {
    const state = listState();
    mixed.setAttribute("aria-pressed", String(Boolean(state.shuffle)));
    repeat.setAttribute("aria-pressed", String(Boolean(state.repeat)));
    swapIcon(repeat, state.repeat === "one" ? "repeat-1" : "repeat");
    repeat.title = t({ one: "playlistRepeatOne", all: "playlistRepeatAll" }[state.repeat] || "playlistRepeat");
    repeat.setAttribute("aria-label", repeat.title);
  };
  mixed.addEventListener("click", () => { listState({ shuffle: !listState().shuffle, order: null }); drawModes(); drawNext(); });
  repeat.addEventListener("click", () => { listState({ repeat: { all: "one", one: null }[listState().repeat] ?? (listState().repeat ? null : "all") }); drawModes(); drawNext(); });
  mine.drawList = () => {
    const videos = listVideos();
    listBox.hidden = !videos.length;
    if (listBox.hidden) return;
    drawModes();
    const link = el("a", "svp-channel-link", own(listTitle(playlist.list)));
    link.href = window.SVPPages.playlists({ list: listId(playlist.list) });
    link.addEventListener("click", (event) => {
      if (event.button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      window.SVPPages.go(link.getAttribute("href"));
      scrollTo({ top: 0, behavior: "instant" });
    });
    listName.replaceChildren(link);
    place.textContent = playlist.at < 0 ? "" : t("svpPlsPlace", { n: exact(playlist.at + 1), total: exact(videos.length) });
    listItems.replaceChildren(...videos.map((video, index) => {
      const row = videoCard({ allowDownload: true, ...video, list: playlist.id }, false, "watch", "playlist");
      if (index === playlist.at) { row.classList.add("is-current"); row.querySelector(".svp-result-open").setAttribute("aria-current", "true"); }
      return row;
    }));
    ui.enhance(listItems);
    requestAnimationFrame(() => { // the playing one is in sight, without moving the page
      const now = listItems.querySelector(".is-current");
      if (now) listItems.scrollTop = now.offsetTop - listItems.offsetTop - 8;
    });
  };
  const list = el("ul", "svp-watch-list svp-watch-suggested");
  const end = el("div");
  panel.replaceChildren(
    el("div", "svp-tab-head", [el("h2", "", t("svpWatchUpNext")), el("label", "svp-autoplay", [el("span", "", t("playerAutoplay")), el("span", "mx-switch", [input, el("span", "mx-switch-track", el("span", "mx-switch-thumb", ui.icon("check")))])])]),
    queueBox, listBox, list, end,
  );
  const drawQueue = () => {
    const items = queued().filter((item) => String(item.id) !== mine.id);
    queueBox.hidden = !items.length;
    queueList.replaceChildren(...items.map((item) => {
      const row = videoCard({ allowDownload: true, ...item }, false, "watch", "queue");
      const off = el("button", "mx-icon-btn svp-card-more", ui.icon("x"));
      off.type = "button";
      off.title = t("svpQueueRemove");
      off.setAttribute("aria-label", `${t("svpQueueRemove")}: ${item.title || ""}`);
      off.addEventListener("click", () => unqueue(item.id));
      row.append(off);
      return row;
    }));
    drawNext();
  };
  mine.drawList();
  drawQueue();
  document.addEventListener("svp-queue-change", drawQueue, { signal });
  let loading = false;
  const seen = new Set([mine.id]);
  async function more() {
    if (mine.engine) { // the other downloads
      mine.related = mine.all = await downloaded(mine);
      if (signal.aborted) return;
      list.replaceChildren(...mine.related.map((video) => videoCard(video, false, "watch")));
      end.replaceChildren(...(mine.related.length ? [] : [note("download", t("watchOfflineNoMore"))]));
      return drawNext();
    }
    if (loading) return;
    loading = true;
    end.replaceChildren(...Array.from({ length: mine.related.length ? 2 : 6 }, () => el("div", "svp-result svp-watch-card", [bone("svp-result-thumb"), el("div", "svp-result-text", [bone("svp-bone"), bone("svp-bone is-short")])])));
    try {
      await Promise.all([settings.ready, blocksReady()]);
      const params = settings.apply(new URLSearchParams({ video: mine.id, limit: "20" }));
      if (seen.size > 1) params.set("exclude", [...seen].join(","));
      const { videos } = await request(`/related?${params}`, { headers: voter(), signal: AbortSignal.any([signal, AbortSignal.timeout(20000)]) });
      const fresh = videos.filter((video) => !seen.has(String(video.id)));
      fresh.forEach((video) => seen.add(String(video.id)));
      const wanted = fresh.filter((video) => shown(video, "home"));
      mine.all.push(...wanted);
      mine.related = mine.all.filter((video) => shown(video, "home")); // some may be dismissed by now
      list.append(...wanted.map((video) => videoCard(video, false, "watch")));
      end.replaceChildren();
      watcher.disconnect();
      if (fresh.length) watcher.observe(end);
      else if (!mine.related.length) end.replaceChildren(note("clapperboard", t("watchNoRelated")));
      drawNext();
    } catch (error) {
      if (signal.aborted) return;
      console.error("SuperVidPlayer could not load the related videos", error);
      const retry = textButton("mx-btn mx-btn-filled", "refresh-cw", t("svpRetry"));
      retry.addEventListener("click", () => void more());
      retry.dataset.svpRetry = "";
      end.replaceChildren(note("cloud-off", t("errVideosLoad"), "", retry));
    } finally { loading = false; }
  }
  const watcher = new IntersectionObserver((entries) => { if (entries.some((entry) => entry.isIntersecting)) void more(); }, { rootMargin: "500px" });
  signal.addEventListener("abort", () => watcher.disconnect());
  document.addEventListener("svp-cards-change", () => { mine.related = mine.all.filter((video) => shown(video, "home")); drawNext(); }, { signal });
  void more();
}

function saveQueue(returnTo) {
  const videos = queued();
  if (!videos.length) return;
  const name = field("input", t("playlistTitle"), t("queueTitle"));
  name.input.maxLength = 200;
  const error = el("p", "svp-dialog-error");
  error.setAttribute("role", "alert");
  const save = textButton("mx-btn mx-btn-filled", "list-plus", t("createPlaylist"));
  const modal = openDialog("svpSaveQueueModal", "list-plus", t("svpSaveQueue"), [name.box, error], [save], returnTo);
  save.addEventListener("click", async () => {
    const title = name.input.value.trim();
    if (!title) { error.textContent = t("svpNeedName"); return name.input.focus(); }
    save.disabled = true;
    try {
      await createList({ videos, title, visibility: "private" });
      window.MunetiosUI.closeModal(modal);
      ui.toast(t("playlistSavedTo", { name: title }), { icon: "check" });
    } catch (problem) {
      console.error("SuperVidPlayer could not save the queue", problem);
      error.textContent = whatFailed("svpErrPlaylist", problem);
    }
    save.disabled = false;
  });
}

/** The other downloaded videos, the ones after this in its playlist first. */
async function downloaded(mine) {
  const { engine, entry } = mine;
  const [entries, lists] = await Promise.all([engine.list(), engine.playlists()]);
  const wanted = address().get("list");
  const order = lists.find((one) => one.playlistId === wanted)?.order || [];
  const at = order.indexOf(mine.id);
  const place = ({ videoId }) => { const found = order.indexOf(videoId); return found < 0 ? Infinity : (found - at + order.length) % order.length; };
  const others = entries.filter((one) => one.state === "done" && one.key !== entry.key).sort((a, b) => (place(a) === place(b) ? 0 : place(a) - place(b)));
  return Promise.all(others.map(async (one) => ({
    ...one.video, id: one.videoId, title: one.title, channelName: one.channelName, durationSeconds: one.durationSeconds, offline: true, ...(order.includes(one.videoId) && { list: wanted }),
    captions: [], thumbnail: await mine.picture(one.videoId),
  })));
}

/* ------------------------------------------------------------- tabs */
function fitTabs() {
  const bar = parts.tabs;
  if (!bar?.clientWidth) return;
  for (const fit of ["all", "text", "open", "icons"]) {
    bar.dataset.fit = fit;
    if (bar.scrollWidth <= bar.clientWidth + 1) break;
  }
  // The highlight goes with the tab’s new size
  const open = bar.querySelector('[aria-selected="true"]');
  for (const node of [bar, bar.querySelector(".mx-tabs-indicator")]) {
    node?.style.setProperty("--mx-x", `${open.offsetLeft}px`);
    node?.style.setProperty("--mx-w", `${open.offsetWidth}px`);
  }
}
const seek = (time) => player.seekTo(time, true);
const needsOnline = (open) => (panel, mine) => (mine.engine && navigator.onLine === false ? panel.replaceChildren(note("wifi-off", t("svpDlOfflineTitle"), t("svpDnlNeedsOnline"))) : open(panel, mine));
/** &lc= is a comment that a notification or a link is about. */
const linkedComment = () => (window.SVPPages.page() === "watch" && (address().get("lc") || address().get("comment"))) || "";
const tabs = {
  Chat: (panel, mine) => openChat(panel, mine.video, { seek, signal: mine.life.signal, visible: () => !panel.hidden && !panel.closest("[hidden]"), watching: (number) => { mine.watching = number; if (mine === page) drawFacts(); } }),
  Party() {}, // svp-party.js draws it
  Videos: openVideos,
  Transcript: (panel, mine) => { mine.transcript = openTranscript(panel, { seek }); if (mine.tracks) mine.transcript.setTracks(mine.tracks); mine.transcript.time(player.media.currentTime); },
  Moments: needsOnline((panel, mine) => { mine.moments = openMoments(panel, mine.video, { seek, now: () => player.media.currentTime, chapters: player.chapters || [], signal: mine.life.signal }); mine.moments.time(player.media.currentTime); }),
  Comments: needsOnline((panel, mine) => openComments(panel, mine.video, { seek, signal: mine.life.signal, comment: linkedComment() })),
};
function openTab(name) {
  if (!page?.video || !whole()) return;
  if (!page.tabs.has(name)) { page.tabs.add(name); tabs[name](panelOf(name), page); ui.enhance(panelOf(name)); }
  if (name === "Transcript") page.transcript.shown();
  // Only the tabs scroll, never the page
  const [bar, tab] = [parts.tabs.getBoundingClientRect(), tabOf(name).getBoundingClientRect()];
  if (tab.left < bar.left || tab.right > bar.right) parts.tabs.scrollBy({ left: tab.left - bar.left - (bar.width - tab.width) / 2 });
}
/** WebFilter, a school or work turned comments or the live chat on or off while a video is open. */
function drawManaged() {
  if (!page?.video || !whole()) return;
  const { comments, chat } = settings.managed();
  for (const [name, off] of [["Comments", comments], ["Chat", chat || page.video.premiere !== true]]) {
    if (tabOf(name).hidden === off) continue;
    tabOf(name).hidden = off;
    page.tabs.delete(name);
    if (off && tabOf(name).getAttribute("aria-selected") === "true") chooseTab("Videos");
  }
  fitTabs();
}
document.addEventListener("svp-managed-change", drawManaged);
const chooseTab = (name) => { const tab = tabOf(name); if (tab.getAttribute("aria-selected") !== "true") tab.click(); else openTab(name); };

/* ------------------------------------------------------------- opening a video */
const whole = () => Boolean(parts.main); // components/watch.html is here
function drawWaiting(id) {
  const known = knownVideo(id);
  player.media.poster = safeMedia(known?.thumbnail);
  if (!whole()) return;
  parts.title.textContent = known?.title || "";
  if (parts.badges) parts.badges.hidden = true;
  if (!known) parts.title.append(bone("svp-bone is-title"));
  parts.facts.replaceChildren(bone("svp-bone is-name"));
  parts.channel.replaceChildren(bone("mx-skeleton-circle svp-channel-bone"), el("div", "svp-result-text", [bone("svp-bone is-name")]));
  parts.actions.replaceChildren(bone("svp-actions-bone"));
  parts.about.replaceChildren(bone("svp-bone"), bone("svp-bone is-short"));
  parts.title.hidden = parts.about.hidden = false;
  for (const name of Object.keys(tabs)) if (name !== "Party") panelOf(name).replaceChildren(...Array.from({ length: 4 }, () => el("div", "svp-result svp-watch-card", [bone("svp-result-thumb"), el("div", "svp-result-text", [bone("svp-bone"), bone("svp-bone is-short")])])));
}
/** Everything but the player: what's under the video, and the tabs. */
function fill(mine) {
  if (!whole()) return;
  parts.title.replaceChildren(own(mine.video.title));
  drawBadges();
  drawFacts();
  drawChannel();
  drawActions();
  drawAbout();
  ui.enhance(parts.main);
  if (!mine.tabs.has("Videos")) { mine.tabs.add("Videos"); openVideos(panelOf("Videos"), mine); } // for Up next
  openTab(parts.tabs.querySelector('[aria-selected="true"]').id.slice(6));
}
function hideRest(hidden) {
  parts.side.hidden = hidden;
  if (whole()) parts.main.hidden = hidden;
}
const wantsOffline = () => address().get("offline") === "1" && window.SVPPages.page() === "watch";
/** The download of a video, ready to play: true when it opened, or why it didn't. */
async function openOffline(mine) {
  let engine;
  let entry;
  try {
    engine = await import("./svp-offline.js");
    await engine.ready;
    entry = await engine.find(mine.id);
  } catch (error) { console.error("SuperVidPlayer could not open the downloads", error); }
  if (mine !== page) return true;
  if (entry?.state !== "done") return false;
  let allowed = await engine.authorize(entry);
  if (allowed.code === "license_expired" && navigator.onLine !== false) { // it can be renewed right now
    await engine.revalidate();
    entry = await engine.find(mine.id) || entry;
    if (entry.state !== "done") return false;
    allowed = await engine.authorize(entry);
  }
  if (mine !== page) return true;
  mine.picture = async (id) => { const url = await engine.thumbnail(id); if (url) mine.life.signal.addEventListener("abort", () => setTimeout(() => URL.revokeObjectURL(url), 1000)); return url || ""; };
  mine.engine = engine;
  mine.entry = entry;
  const board = await engine.storyboard(entry);
  mine.life.signal.addEventListener("abort", () => { for (const url of board?.sheets || []) if (url) URL.revokeObjectURL(url); });
  mine.video = { ...entry.video, id: entry.videoId, title: entry.title, channelName: entry.channelName, durationSeconds: entry.durationSeconds, thumbnail: await mine.picture(entry.videoId), status: "ready", kind: "video", ...(board && { board }) };
  if (mine !== page) return true;
  mine.tracks = (entry.captions || []).filter((track) => track.cues?.length);
  ready(mine);
  if (allowed.ok) {
    if (allowed.payload.ageVerified && !adult) askMature(mine);
    else begin(mine);
  } else player.fail(allowed.code);
  return true;
}
const opened = new Map(); // id -> the video, for when it can't be asked for again
async function open(id, offline = wantsOffline()) {
  close();
  const mine = page = { id, offline: Boolean(offline), life: new AbortController(), tabs: new Set(), all: [], related: [] };
  const { signal } = mine.life;
  void useList(offline ? "" : window.SVPPages.page() === "watch" ? address().get("list") || "" : playlist?.id || "");
  if (watched.at(-1) !== id) watched.push(id);
  if (queued().some((item) => String(item.id) === id)) unqueue(id); // it's playing now
  parts.page.hidden = false;
  parts.page.setAttribute("aria-busy", "true");
  hideRest(false);
  document.title = knownVideo(id)?.title ? `${knownVideo(id).title} - SuperVidPlayer` : "SuperVidPlayer";
  drawWaiting(id);
  player.box.classList.add("is-waiting");
  if ((offline || navigator.onLine === false) && await openOffline(mine)) return;
  if (mine !== page) return;
  try {
    await settings.ready;
    const params = settings.apply(new URLSearchParams({ video: id }));
    const { video } = await request(`/watch?${params}`, { headers: voter(), signal: AbortSignal.any([signal, AbortSignal.timeout(30000)]) });
    if (page !== mine) return;
    mine.video = video;
    opened.set(id, video);
  } catch (error) {
    if (page !== mine || signal.aborted) return;
    if (!error.status && await openOffline(mine)) return; // there's no connection, but it's downloaded
    console.error("SuperVidPlayer could not load the video", error);
    if (opened.has(id) && (!error.status || error.status >= 500 || error.status === 401)) return start(mine, opened.get(id)); // it was open before, so it still is
    parts.page.removeAttribute("aria-busy");
    const code = !error.status && navigator.onLine === false ? "offline" : isReason(error.code) ? error.code : [404, 410].includes(error.status) ? "unavailable" : error.status === 409 ? "processing" : "";
    if (!code) return videoFailed(mine);
    hideRest(true);
    player.fail(code, code === "birthday_required" || code === "age_restricted" ? birthday(error.details?.signedIn ?? settings.signedIn()) : undefined);
    return;
  }
  start(mine, mine.video);
}
function start(mine, video) {
  mine.video = video;
  if (guestFollowing(video.channelId)) video.following = true;
  ready(mine);
  scheduleStats(mine);
  const premiere = video.premiere === true;
  if (premiere && video.premiereStartsInMs > 0) return countdown(mine);
  if (["failed", "removed"].includes(video.status)) return player.fail("unavailable");
  if (video.status && !["ready", "live", "starting"].includes(video.status)) return player.fail("processing");
  if ((video.ageRestricted || video.rating === "mature") && !adult) return askMature(mine);
  begin(mine);
}
/** Shows everything around the player. */
function ready(mine) {
  const { video } = mine;
  document.title = `${video.title} - SuperVidPlayer`;
  parts.page.removeAttribute("aria-busy");
  player.video = null;
  const premiere = video.premiere === true;
  const { comments: noComments, chat: noChat } = settings.managed();
  tabOf("Chat").hidden = !premiere || noChat;
  tabOf("Comments").hidden = noComments;
  fitTabs();
  const inParty = tabOf("Party").getAttribute("aria-selected") === "true" && !tabOf("Party").hidden;
  chooseTab(linkedComment() && !noComments ? "Comments" : inParty ? "Party" : premiere && !noChat && video.liveChatEnabled !== false ? "Chat" : "Videos");
  fill(mine);
  if (!mine.engine) void party.mount(video, address().get("party") || "");
}
async function beginOffline(mine, from) {
  const { engine, entry, video } = mine;
  const wanted = Number(address().get("t"));
  try {
    const [source, saved] = await Promise.all([engine.source(entry), engine.readProgress(mine.id)]);
    if (mine !== page) return;
    const start = from ?? (wanted > 0 ? wanted : saved > 5 && saved < (video.durationSeconds || Infinity) - 5 ? saved : 0);
    void player.load({ video, source, startAt: start }).then(() => { if (mine === page && start && start === saved && from === undefined) player.say(t("svpPlResumed", { time: clock(saved) }), "history"); });
    player.setTracks(mine.tracks);
    mine.transcript?.setTracks(mine.tracks);
    drawNext();
  } catch (error) {
    if (mine !== page) return;
    console.error("SuperVidPlayer could not read the download", error);
    player.fail("offline_file");
  }
}
/** &end= is where a clip stops: once, and not when someone went on to another part. */
const endOf = () => { const [from, to] = ["t", "end"].map((name) => Number(address().get(name))); return to > 0 && to > from ? to : 0; };
function stopAtEnd(time) {
  if (!page.until) return;
  const over = time - page.until;
  if (over < 0) return;
  page.until = 0;
  if (over > 1.5 * Math.max(1, player.media.playbackRate) || player.media.paused) return;
  player.media.pause();
  player.say(t("svpClpEnded"), "scissors");
}
function begin(mine, from) {
  if (mine.engine) return void beginOffline(mine, from);
  const { video } = mine;
  const wanted = Number(address().get("t"));
  const saved = settings.signedIn() ? video.playbackProgressEnabled && Number(video.playbackProgress?.positionSeconds) || 0 : guestWatch().find((item) => item.id === mine.id)?.position || 0;
  mine.until = from === undefined ? endOf() : 0;
  const start = from ?? (wanted > 0 || mine.until ? wanted : saved > 5 && saved < (video.durationSeconds || Infinity) - 5 ? saved : 0);
  const resumed = () => { if (mine === page && start && start === saved && from === undefined) player.say(t("svpPlResumed", { time: clock(saved) }), "history"); };
  const link = player.caster.prepare(video, mine.life.signal);
  // A device that plays already goes straight on to this video’s MP4
  if (player.caster.connected) void link.then((url) => { if (mine !== page) return null; player.caster.swapped = Boolean(url); return player.load({ video, startAt: start, source: url ? { url, online: true } : null, same: true }); }).then(resumed);
  else void player.load({ video, startAt: start }).then(resumed);
  drawNext();
  void loadCaptions(mine);
  loadEnds(video, mine.life.signal).then((items) => { if (mine === page) player.setEnds(items, endItem); }, (error) => { if (mine === page) console.error("SuperVidPlayer could not load the end screen", error); });
}
async function loadCaptions(mine) {
  try {
    const params = settings.apply(new URLSearchParams({ video: mine.id }));
    const { tracks } = await request(`/captions?${params}`, { signal: AbortSignal.any([mine.life.signal, AbortSignal.timeout(30000)]) });
    if (mine !== page) return;
    mine.tracks = (tracks || []).filter((track) => track.cues?.length);
    player.setTracks(mine.tracks);
  } catch (error) {
    if (mine !== page) return;
    console.error("SuperVidPlayer could not load the captions", error);
    mine.tracks = [];
  }
  mine.transcript?.setTracks(mine.tracks);
}
/** The video's information didn't come: the player says so, and the rest of the page stays. */
function videoFailed(mine) {
  mine.lost = true;
  parts.page.removeAttribute("aria-busy");
  player.fail(navigator.onLine === false ? "offline" : "fetch");
  drawLost(mine);
}
function drawLost(mine) {
  if (!whole()) return;
  // What's known from the card that opened it
  const card = knownVideo(mine.id);
  parts.title.replaceChildren(card?.title ? own(card.title) : "");
  parts.title.hidden = !card?.title;
  if (parts.badges) parts.badges.hidden = true;
  parts.facts.replaceChildren();
  parts.actions.replaceChildren();
  parts.about.replaceChildren();
  parts.about.hidden = true;
  parts.channel.replaceChildren(card?.channelName ? el("p", "svp-result-facts", card.channelId ? channelLink(card.channelId, card.channelName, card.channelUsername) : own(card.channelName)) : "");
  for (const name of Object.keys(tabs)) {
    if (["Videos", "Party"].includes(name)) continue;
    const retry = textButton("mx-btn mx-btn-filled", "refresh-cw", t("svpRetry"));
    retry.addEventListener("click", () => void open(mine.id));
    panelOf(name).replaceChildren(note("cloud-off", whatFailed("svpErrLoad", null, { name: tabOf(name).textContent.trim() }), "", retry));
  }
  tabOf("Chat").hidden = true;
  chooseTab("Videos");
  if (!mine.tabs.has("Videos")) { mine.tabs.add("Videos"); openVideos(panelOf("Videos"), mine); }
  ui.enhance(parts.side);
}
function close() {
  if (!page) return;
  flush();
  savePosition(true);
  page.life.abort();
  clearTimeout(page.stats);
  clearInterval(page.counter);
  player.hideCover();
  page = null; // before the player stops, so its events aren't about this video
  player.unload();
  meter.reset();
  savedPosition = -1;
}
/* What shows before some videos */
function birthday(signedIn) {
  const link = el("a", "mx-btn mx-btn-filled", t(signedIn ? "matureBirthdayAction" : "signIn"));
  link.href = signedIn ? window.SVPPages.account() : window.SVPPages.signin({ continue: location.pathname + location.search });
  return [link];
}
const hero = (icon) => { const mark = el("span", "mx-shape mx-shape-cookie", ui.icon(icon)); mark.setAttribute("aria-hidden", "true"); return mark; };
function askMature(mine) {
  const go = textButton("mx-btn mx-btn-filled", "play", t("matureProceed"));
  go.addEventListener("click", () => { adult = true; player.hideCover(); begin(mine); });
  player.media.poster = "";
  player.show("mature", [hero("triangle-alert"), el("h2", "", t("matureWarning")), el("p", "", t("matureNearby")), el("div", "svp-cover-actions", [go])]);
}
function countdown(mine) {
  const { video } = mine;
  const starts = performance.now() + video.premiereStartsInMs;
  const units = [["day", 86400], ["hour", 3600], ["minute", 60], ["second", 1]].map(([unit, size]) => ({ size, unit, number: el("span", "svp-count-number"), label: el("span") }));
  const board = el("div", "svp-count", units.map(({ number, label }) => el("div", "", [number, label])));
  board.setAttribute("role", "timer");
  player.media.poster = safeMedia(video.thumbnail);
  const title = el("h2", "", t("svpPremiereIn"));
  // Music while they wait, unless someone turned it off
  const song = el("button", "mx-btn svp-premiere-music", [ui.icon("music"), el("span")]);
  song.type = "button";
  let music = null;
  const drawSong = () => {
    const state = music?.state() || "off";
    wordsOf(song).textContent = t({ playing: "svpPremiereMusicOn", blocked: "svpPremiereMusicTap" }[state] || "svpPremiereMusicOff");
    song.title = t("svpPremiereMusic");
    song.setAttribute("aria-pressed", String(state === "playing"));
  };
  const hush = () => { music?.stop(0.4); music = null; };
  const sing = () => { hush(); music = premiereMusic.create(); if (!music.supported) { song.hidden = true; return; } music.onChange(drawSong); music.start(); drawSong(); };
  song.addEventListener("click", () => { if (music?.state() === "playing") { premiereMusic.setEnabled(false); hush(); } else { premiereMusic.setEnabled(true); if (music?.state() !== "blocked") sing(); } drawSong(); });
  mine.life.signal.addEventListener("abort", () => { if (music?.state() !== "off") hush(); });
  mine.song = { hush, sing: () => { if (premiereMusic.enabled() && board.isConnected && !board.hidden) sing(); } };
  let ticked = 0;
  player.show("premiere", [title, board, song, el("p", "", t("svpPremiereStarts", { date: fullDate(Date.now() + video.premiereStartsInMs) }))]);
  const draw = () => {
    let left = Math.max(0, Math.ceil((starts - performance.now()) / 1000));
    if (!left) {
      clearInterval(mine.counter);
      title.textContent = t("svpPremiereStarting");
      board.hidden = song.hidden = true;
      music?.finale();
      music = null; // it fades out by itself
      setTimeout(() => { if (mine === page) void open(mine.id); }, 1500);
      return;
    }
    music?.final(left <= 10);
    if (left <= 10 && left !== ticked) { ticked = left; music?.tick(); }
    for (const { size, unit, number, label } of units) {
      const value = Math.floor(left / size);
      left %= size;
      // Each language has its own word for one, two, or many
      const pieces = new Intl.NumberFormat(ui.locale, { style: "unit", unit, unitDisplay: "long" }).formatToParts(value);
      number.textContent = String(value).padStart(2, "0");
      label.textContent = pieces.find((piece) => piece.type === "unit")?.value || "";
    }
  };
  drawSong();
  mine.song.sing();
  draw();
  mine.counter = setInterval(draw, 1000);
}

/* How many are watching, and the counts */
function scheduleStats(mine) {
  mine.stats = setTimeout(async () => {
    if (mine !== page) return;
    if (!document.hidden && !parts.page.closest("[hidden]")) {
      try {
        const data = await request(`/watch/stats?${new URLSearchParams({ video: mine.id })}`, { headers: voter(), signal: mine.life.signal });
        if (mine !== page) return;
        mine.watching = data.watching;
        mine.video.viewCount = data.viewCount ?? mine.video.viewCount;
        if (!busyMany(mine.video)) manySetting(mine.video, data.multipleReactions);
        if (data.likeCount !== null && data.likeCount !== undefined && !busyMany(mine.video)) freshCounts(mine.video, data);
        drawFacts();
        mine.drawRating?.();
      } catch { /* the next one tries again */ }
    }
    if (mine === page) scheduleStats(mine);
  }, mine.stats ? 20000 : 3000);
}

/* ------------------------------------------------------------- the page */
let paused = true; // before it was left
let away = false; // another page is open
function show() {
  const id = window.SVPPages.page() === "watch" && address().get("v");
  if (!id) { // another page
    if (!page) return;
    if (!away) page.song?.hush();
    if (!player.mini) party.hold(true); // pausing here isn’t for everyone
    paused = player.media.paused;
    if (document.pictureInPictureElement !== player.media && !player.mini) player.media.pause();
    away = true;
    player.closePanels();
    return;
  }
  const back = away;
  away = false;
  if (back) { // Shorts may have changed the sound, and what the keyboard’s media keys do
    player.setVolume(player.options.volume, player.options.muted, true);
    if (page?.video) player.describeMedia();
  }
  if (player.mini && (back || page?.id !== id)) { // the video goes back to its page
    if (page?.id === id) paused = true; // and it’s playing or paused already
    void player.setMini(false, true);
  }
  if (page?.id === id && page.offline === wantsOffline()) { // Back to it, or another time in it
    void useList(address().get("list") || "");
    if (page.video) document.title = `${page.video.title} - SuperVidPlayer`;
    const at = Number(address().get("t"));
    if ((at > 0 || endOf()) && page.at !== location.search) { player.seekTo(at); page.until = endOf(); }
    if (linkedComment() && !settings.managed().comments && page.at !== location.search && page.video) { page.tabs.delete("Comments"); chooseTab("Comments"); }
    page.at = location.search;
    if (back) page.song?.sing();
    if (!paused) void player.play();
    paused = true;
    party.hold(false);
    const code = address().get("party");
    if (code && page.video && !page.engine) void party.mount(page.video, code);
    return;
  }
  party.hold(false);
  void open(id).catch((error) => { console.error("SuperVidPlayer could not open the video", error); if (page?.id === id) videoFailed(page); });
  if (page) page.at = location.search;
}

export default function setup(host) {
  const find = () => { parts = Object.fromEntries(Array.from(host.querySelectorAll("[data-part]"), (node) => [node.dataset.part, node])); };
  find();
  ui.enhance(host);
  host.addEventListener("svp-component-ready", () => { // components/watch.html came after the player
    find();
    if (!page) return;
    parts.main.hidden = parts.side.hidden;
    if (page.video) fill(page);
    else { drawWaiting(page.id); if (page.lost) drawLost(page); }
  });
  player = new Player(parts.stage, {
    next: goNext,
    previous: goPrevious,
    canNext: () => Boolean(page && nextVideo()),
    canPrevious: () => watched.length > 1,
    chapter: () => { chooseTab("Moments"); if (innerWidth < 768) parts.side.scrollIntoView({ behavior: "smooth" }); },
    theater: (on) => parts.page.classList.toggle("is-theater", on),
    autoplay: (on) => page?.autoplay?.(on),
    back: () => { if (page) window.SVPPages.go(window.SVPPages.watch({ v: page.id, ...(page.offline && { offline: "1" }), ...(playlist && { list: playlist.id }) })); }, // from the miniplayer
    playing: () => void countView(),
    retry: (time) => { if (page?.video && !(page.engine && player.failed && !player.media.currentSrc)) { player.hideCover(); begin(page, time); } else if (page) void open(page.id, page.offline); },
    time(time) {
      if (!page) return;
      stopAtEnd(time);
      if (!player.media.paused) { meter.tick(); if (meter.seconds >= 15) flush(); savePosition(false); }
      page.transcript?.time(time);
      page.moments?.time(time);
    },
  });
  meter = new WatchMeter(player.media);
  party = createParty({
    player, panel: panelOf("Party"), tab: tabOf("Party"), choose: chooseTab,
    go: (id, code = address().get("party")) => window.SVPPages.go(window.SVPPages.watch({ v: id, ...(code && { party: code }) })),
    change: () => { fitTabs(); if (page) drawNext(); },
  });
  document.addEventListener("svp-party-start", ({ detail }) => void party.start(detail));
  parts.page.classList.toggle("is-theater", player.options.theater);
  for (const type of ["seeking", "pause", "waiting", "ended"]) player.media.addEventListener(type, () => {
    if (!page) return;
    if (type !== "seeking") meter.tick();
    meter.stop();
    flush();
    if (type === "pause" || type === "ended") savePosition(true);
  });
  addEventListener("pagehide", () => { if (page) { flush(); savePosition(true); } });
  for (const tab of parts.tabs.children) tab.title = tab.textContent.trim();
  // After the click that selects it, so the panel shows already
  parts.tabs.addEventListener("click", (event) => { const tab = event.target.closest("[role=tab]"); if (tab) requestAnimationFrame(() => { fitTabs(); openTab(tab.id.slice(6)); }); });
  // The arrow keys show another panel, too, so it needs what belongs in it
  parts.tabs.addEventListener("keyup", (event) => { const tab = event.target.closest("[role=tab]"); if (tab && /^(Arrow|Home|End)/.test(event.key) && tab.getAttribute("aria-selected") === "true") { fitTabs(); openTab(tab.id.slice(6)); } });
  new ResizeObserver(fitTabs).observe(parts.tabs);
  document.fonts.ready.then(fitTabs);
  document.addEventListener("mx-locale", fitTabs);
  document.addEventListener("svp-route-change", show);
  addEventListener("popstate", show);
  document.addEventListener("svp-playlists-change", () => { if (playlist) void useList(playlist.id, true); });
  const again = () => { if (!page) return; const { id, offline } = page; close(); if (window.SVPPages.page() === "watch") void open(id, offline); else void player.setMini(false); };
  document.addEventListener("svp-preferences-change", () => { opened.clear(); again(); });
  let account = settings.accountId();
  document.addEventListener("svp-settings-change", () => { // signed in or out
    if (settings.accountId() === account) return;
    const known = account !== null && account !== undefined;
    account = settings.accountId();
    if (known) again();
  });
  show();
}
