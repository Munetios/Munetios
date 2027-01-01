/*!
 * New SuperVidPlayer Shorts (/shorts). bootstrap.js loads it with components/shorts.html.
 *
 * One Short fills the page at a time. Swipes, the mouse wheel, the arrow buttons and the arrow keys go to the next one,
 * which is loaded already. The address follows along: /shorts?v=<id>, and ?tab=following for followed channels.
 * Click plays and pauses, a double click likes, and holding plays at 2×. Comments and About open beside the Short, or
 * over the lower part of it on phones.
 * The volume, captions and quality are the video player's. Going to the next Short by itself is kept in this browser.
 */
import { CaptionRenderer, applyStyle } from "./svp-captions.js";
import { swipeReader } from "./svp-swipe.js";
import { fullDate, note, openComments, richText, voter } from "./svp-comments.js";
import { followControls, followState, guestFollowing, loadLevel } from "./svp-follow.js";
import { WatchMeter, keepGuestWatch, send } from "./svp-measure.js";
import { manySetting, minusThumb, ownOf, rateMany, removeLabel } from "./svp-many-likes.js";
import { vote as saveVote } from "./svp-votes.js";
import { collabButton } from "./svp-collab.js";
import { playerOptions, rateText, savePlayerOptions, trackName, wantsCaptions } from "./svp-player.js";
import { closeLayer, near, openLayer, toggle } from "./svp-popover.js";
import { request, search, timeAgo } from "./svp-search.js";
import { SegmentStream, createScrubber, onlineRenditions } from "./svp-stream.js";
import { blocksReady, bone, channelLink, channelPicture, choiceChips, clippable, clock, closeMenus, count, el, goes, iconButton, knownVideo, lines, moreButton, openClip, openPlaylists, openShare, own, picture, safeMedia, shown, swapIcon, textButton, verified, watchLink } from "./svp-videos.js";

const ui = window.MunetiosExpressive;
const settings = window.SVPSettings;
const pages = window.SVPPages;
const t = (key, vars) => ui.t(key, vars);
const compact = (value) => new Intl.NumberFormat(ui.locale, { notation: "compact", maximumFractionDigits: 1 }).format(value);
const exact = (value) => new Intl.NumberFormat(ui.locale).format(value);
const calm = () => window.SVPSettings.calm();
const isOpen = () => pages.page() === "shorts";
const phone = matchMedia("(width < 768px)");
const RATES = [0.5, 0.75, 1, 1.25, 1.5, 2];

const KEY = "svp-shorts-options";
const options = { next: false }; // go to the next Short when one ends
try { options.next = JSON.parse(localStorage.getItem(KEY))?.next === true; } catch { /* storage is blocked */ }

let parts;
let feed = null; // what's loaded: { tab, life, slides: Map, cursor, ended, loading, failed, tail }
let active = null; // the slide on screen
let before = []; // the slides above it
let aim = null; // where a scroll is going, so pressing Next twice goes two Shorts on
let rate = 1;
let quiet = false; // the browser only plays without sound until someone clicks
let adult = false; // agreed to see mature videos since the site opened
let resume = false; // it was playing when the page was left
let optionsLayer = null;
const follows = new Map(); // channel id -> one Follow state for all of its Shorts

const readAddress = () => {
  const params = new URLSearchParams(location.search);
  return { id: params.get("v") || "", tab: params.get("tab") === "following" ? "following" : "all" };
};
const addressOf = (id, tab) => pages.shorts({ ...(id && { v: id }), ...(tab === "following" && { tab }) });
const slides = () => [...parts.feed.querySelectorAll(":scope > .svp-sh-slide")]; // and the end of the feed is one

/* ------------------------------------------------------------- loading */
const isFollowed = (video) => follows.get(video.channelId)?.following ?? (Boolean(video.following) || guestFollowing(video.channelId));
async function fetchMore(mine) {
  await Promise.all([settings.ready, blocksReady()]);
  for (;;) {
    const params = settings.apply(new URLSearchParams({ limit: mine.tab === "following" ? "100" : "12", ...(mine.cursor && { cursor: mine.cursor }) }));
    const { videos = [], nextCursor } = await request(`/shorts?${params}`, { headers: voter(), signal: AbortSignal.any([mine.life.signal, AbortSignal.timeout(60000)]) });
    mine.ended = !nextCursor || nextCursor === mine.cursor;
    mine.cursor = nextCursor;
    const found = videos.filter((video) => shown(video, "home") && !mine.slides.has(String(video.id)) && (mine.tab !== "following" || isFollowed(video)));
    if (found.length || mine.ended) return found;
  }
}
function skeleton() {
  const rail = el("div", "svp-sh-rail", Array.from({ length: 5 }, () => bone("mx-skeleton-circle svp-sh-act-bone")));
  const slide = el("div", "svp-sh-slide", [el("div", "svp-sh-stage is-bone", [bone("svp-sh-bone"), el("div", "svp-sh-info", [el("div", "svp-sh-channel", [bone("mx-avatar mx-avatar-sm"), bone("svp-bone is-name")]), lines("", "is-short")])]), rail]);
  slide.setAttribute("aria-hidden", "true");
  return slide;
}
async function start() {
  stop();
  const { id, tab } = readAddress();
  const mine = feed = { tab, life: new AbortController(), slides: new Map(), cursor: null, ended: false, loading: true };
  parts.message.hidden = true;
  parts.page.hidden = false;
  for (const button of parts.tabs.children) button.setAttribute("aria-pressed", String(button.value === tab));
  document.title = `${t("shorts")} - SuperVidPlayer`;
  const waiting = skeleton();
  const poster = safeMedia(knownVideo(id)?.thumbnail);
  if (poster) waiting.firstChild.prepend(picture(poster, () => ""));
  parts.feed.replaceChildren(waiting);
  parts.feed.setAttribute("aria-busy", "true");
  parts.moves.hidden = true;
  parts.status.textContent = t("loading");
  try {
    await settings.ready;
    const [first, videos] = await Promise.all([
      id ? request(`/watch?${settings.apply(new URLSearchParams({ video: id }))}`, { headers: voter(), signal: AbortSignal.any([mine.life.signal, AbortSignal.timeout(30000)]) }).then(({ video }) => video, (error) => {
        if (!error.status || error.status >= 500) throw error; // the connection or the server, not the Short
        return null;
      }) : null,
      fetchMore(mine),
    ]);
    if (feed !== mine) return;
    mine.loading = false;
    if (id && !first) ui.toast(t("svpShGone"), { icon: "eye-off" });
    parts.feed.replaceChildren(mine.tail = el("div", "svp-sh-slide svp-sh-end"));
    append(first ? [first, ...videos.filter((video) => String(video.id) !== String(first.id))] : videos);
    parts.feed.setAttribute("aria-busy", "false");
    parts.feed.scrollTop = 0;
    drawTail();
    settle();
  } catch (error) {
    if (feed !== mine) return;
    console.error("SuperVidPlayer could not load Shorts", error);
    stop();
    // Where the Shorts go, so For you and Following stay
    const box = el("div", "svp-sh-slide svp-sh-end");
    parts.feed.replaceChildren(box);
    parts.feed.setAttribute("aria-busy", "false");
    parts.moves.hidden = true;
    parts.status.textContent = "";
    pages.failed(box, () => void start());
  }
}
/** Forgets the feed. */
function stop() {
  feed?.life.abort();
  deactivate();
  for (const slide of feed?.slides.values() || []) detach(slide);
  feed = null;
  closeSide();
  watcher?.disconnect();
}
function append(videos) {
  const atTail = active === null && feed.slides.size && settledIndex() === feed.slides.size;
  for (const video of videos) {
    video.kind = "short"; // some are only Shorts by their shape and length
    const slide = build(video);
    feed.slides.set(String(video.id), slide);
    feed.tail.before(slide.node);
    ui.enhance(slide.node);
    watcher.observe(slide.node);
  }
  watcher.observe(feed.tail);
  if (atTail && videos.length) parts.feed.scrollTop = feed.slides.get(String(videos[0].id)).node.offsetTop;
}
async function loadMore() {
  const mine = feed;
  if (!mine || mine.loading || mine.ended) return;
  mine.loading = true;
  mine.failed = false;
  drawTail();
  try {
    const videos = await fetchMore(mine);
    if (feed !== mine) return;
    append(videos);
  } catch (error) {
    if (feed !== mine) return;
    console.error("SuperVidPlayer could not load more Shorts", error);
    mine.failed = true;
  }
  mine.loading = false;
  drawTail();
  drawMoves();
}
/** What's after the last Short. */
function drawTail() {
  const { tail, tab, failed, ended, slides: all } = feed;
  const again = (icon, text, act) => { const button = textButton("mx-btn mx-btn-filled", icon, text); button.addEventListener("click", act); return button; };
  let box;
  if (failed) {
    const retry = again("refresh-cw", t("svpRetry"), () => void loadMore());
    retry.dataset.svpRetry = ""; // svp-pages.js presses it when requests work again
    box = pages.offline(note("cloud-off", t("svpPageFailed"), t("svpCheckConnection"), retry));
  }
  else if (!ended) return void tail.replaceChildren(...skeleton().children);
  else if (all.size) box = note("party-popper", t("svpNtfEmptyTitle"), t("svpShEnd"), again("arrow-up", t("svpShAgain"), () => go(0, true)));
  else if (tab === "following") box = note("users", t("svpShNoFollowing"), t("svpShNoFollowingBody"), again("sparkles", t("svpShForYou"), () => changeTab("all")));
  else box = note("zap", t("svpShortsEmpty"), t("svpShortsEmptyBody"), goes(el("a", "mx-btn mx-btn-filled", [ui.icon("house"), el("span", "", t("home"))]), pages.home()));
  tail.replaceChildren(el("div", "svp-sh-stage is-note liquid-glass", box));
  ui.enhance(tail);
}

/* ------------------------------------------------------------- one Short */
function action(icon, key) {
  const mark = el("span", "svp-sh-round", ui.icon(icon));
  const button = el("button", "svp-sh-act", [mark, el("bdi", "", t(key))]);
  button.type = "button";
  button.title = t(key);
  return { button, mark, say(text) { labelOf(button).textContent = text ?? t(key); button.setAttribute("aria-label", text ? `${t(key)}: ${text}` : t(key)); } };
}
const labelOf = (button) => button.querySelector(":scope > bdi");

function build(video) {
  const slide = { video, id: String(video.id) };
  const node = slide.node = el("article", "svp-sh-slide");
  node.dataset.video = slide.id;
  node.dataset.channel = video.channelId || "";
  node.tabIndex = -1;
  node.slide = slide;

  slide.poster = picture(safeMedia(video.thumbnail), () => el("span", "svp-sh-poster"));
  slide.poster.classList.add("svp-sh-poster");
  slide.frame = el("div", "svp-sh-frame", slide.poster);
  slide.captionBox = el("div", "svp-captions svp-cap-layer");
  slide.captionBox.dir = "ltr";
  slide.captionBox.setAttribute("aria-hidden", "true");
  slide.big = iconCtl("play", "playerPlay", "svp-ctl-big");
  slide.mute = iconCtl("volume-2", "playerMute");
  slide.captionsButton = iconCtl("captions", "playerCaptions");
  slide.captionsButton.hidden = true;
  slide.settings = iconCtl("settings", "playerSettings");
  slide.settings.dataset.svpOpens = "";
  slide.settings.setAttribute("aria-haspopup", "dialog");
  slide.settings.setAttribute("aria-expanded", "false");
  slide.unmute = textButton("svp-sh-unmute svp-glass", "volume-x", t("svpShortsTapUnmute"));
  slide.unmute.hidden = true;
  slide.fast = el("div", "svp-sh-fast svp-glass", [ui.icon("fast-forward"), el("span", "", rateText(2))]);
  slide.fast.setAttribute("aria-hidden", "true");
  slide.cover = el("div", "svp-player-cover");
  slide.cover.hidden = true;

  const title = el("h2", "svp-sh-title", own(video.title));
  title.id = `svpShort-${slide.id}`;
  node.setAttribute("aria-labelledby", title.id);
  slide.facts = el("p", "svp-sh-facts");
  const about = el("button", "svp-sh-about", [title, slide.facts]);
  about.type = "button";
  about.addEventListener("click", (event) => openSide("About", event));
  const yours = video.channelOwn || video.isOwner || !video.channelId;
  const channel = el("div", "svp-sh-channel");
  const drawChannel = () => channel.replaceChildren(...(video.collaborators?.length && video.channelId ? [collabButton(video, { size: "mx-avatar-sm", state: followOf(video), left: drawChannel })] : [
    channelPicture(video.channelId, video.channelName, video.channelHandle, video.channelAvatar, "mx-avatar-sm"),
    el("div", "svp-sh-name", [channelLink(video.channelId, video.channelName, video.channelHandle), video.channelVerified ? verified() : null]),
    yours ? null : el("div", "svp-follow", followControls(followOf(video))),
  ].filter(Boolean)));
  drawChannel();

  slide.fill = el("span");
  slide.time = el("span", "svp-sh-time svp-glass");
  slide.seek = el("div", "svp-sh-seek", [el("span", "svp-sh-track", slide.fill), slide.time]);
  slide.seek.dir = "ltr";
  slide.seek.tabIndex = 0;
  slide.seek.setAttribute("role", "slider");
  slide.seek.setAttribute("aria-label", t("playerSeek"));
  slide.seek.setAttribute("aria-valuemin", "0");

  slide.stage = el("div", "svp-sh-stage", [
    slide.frame, el("div", "svp-sh-shade"), slide.captionBox, el("div", "svp-player-wait", el("span")), slide.big, slide.fast,
    el("div", "svp-sh-tools svp-glass", [slide.mute, slide.captionsButton, slide.settings]),
    slide.unmute, el("div", "svp-sh-info", [channel, about]), slide.seek, slide.cover,
  ]);

  const like = slide.like = action("thumbs-up", "watchLike");
  const dislike = slide.dislike = action("thumbs-down", "watchDislike");
  // For videos that allow more than one like or dislike; shown while there's one of this person's own to take away
  const [removeLike, removeDislike] = slide.removers = ["like", "dislike"].map((value) => {
    const one = action("minus", removeLabel(value));
    one.mark.replaceChildren(minusThumb(value));
    one.button.dataset.remove = value;
    one.button.addEventListener("click", () => many(slide, value, true));
    return one;
  });
  slide.comments = action("message-square", "svpWtComments");
  slide.comments.button.dataset.svpTalk = "";
  const share = action("share-2", "share");
  const remix = action("scissors", "svpPxRemix");
  const save = action("list-plus", "watchSave");
  like.button.addEventListener("click", () => react(slide, "like"));
  dislike.button.addEventListener("click", () => react(slide, "dislike"));
  slide.comments.button.addEventListener("click", (event) => openSide("Comments", event));
  share.button.addEventListener("click", () => openShare(video, share.button));
  // Someone's own clip of this Short: all of it, until they choose a part
  remix.button.hidden = !clippable(video);
  remix.button.classList.add("is-remix");
  remix.button.addEventListener("click", () => void openClip(video, remix.button, 0, { end: Number(video.durationSeconds) || 0, title: "svpPxClipTitle" }));
  save.button.addEventListener("click", () => openPlaylists(video, save.button));
  save.button.classList.add("is-save");
  const more = moreButton(video, "shorts");
  more.classList.add("svp-sh-round");
  const rail = el("div", "svp-sh-rail", [like.button, removeLike.button, dislike.button, removeDislike.button, slide.comments.button, share.button, remix.button, save.button, more]);
  node.append(slide.stage, rail);

  slide.big.addEventListener("click", () => playPause(slide));
  slide.mute.addEventListener("click", () => setMuted(!isMuted()));
  slide.unmute.addEventListener("click", () => setMuted(false));
  slide.captionsButton.addEventListener("click", () => chooseTrack(slide, slide.track ? null : bestTrack(slide)));
  slide.settings.addEventListener("click", (event) => toggle(event, slide.settings, (focus) => openOptions(slide, focus)));
  bindSurface(slide);
  bindSeek(slide);
  drawFacts(slide);
  drawRatings(slide);
  drawComments(slide);
  drawSound(slide);
  drawTime(slide);
  return slide;
}
function iconCtl(icon, key, className = "") {
  const button = el("button", `svp-ctl ${className}`, ui.icon(icon));
  button.type = "button";
  name(button, t(key));
  return button;
}
function name(button, label) {
  button.setAttribute("aria-label", label);
  button.title = label;
}
function followOf(video) {
  let state = follows.get(video.channelId);
  if (!state) {
    state = followState({ id: video.channelId, name: video.channelName, following: Boolean(video.following) || guestFollowing(video.channelId), followers: video.channelFollowerCount });
    follows.set(video.channelId, state);
  }
  return state;
}
function drawFacts({ video, facts }) {
  const words = [];
  if (Number.isFinite(Number(video.viewCount ?? NaN))) words.push(count(Number(video.viewCount), "svpViewsOne", "viewsCount"));
  words.push(timeAgo(video.publishedAt || video.createdAt));
  facts.textContent = words.filter(Boolean).join(" · ");
}
function drawComments({ video, comments }) { comments.say(Number.isFinite(video.commentCount) && video.commentsEnabled !== false ? compact(video.commentCount) : null); }

/* Likes */
const rated = ({ likeCount, dislikeCount }) => likeCount !== null && likeCount !== undefined && dislikeCount !== null;
// Counts on the buttons, whatever the percentage setting says; the percentage is in About
function drawRatings({ video, like, dislike, removers }) {
  for (const [value, one] of [["like", like], ["dislike", dislike]]) {
    one.say(rated(video) ? compact(Number(video[`${value}Count`]) || 0) : null);
    const mine = video.multipleReactions ? ownOf(video, value) : 0, remover = removers[Number(value === "dislike")];
    one.button.setAttribute("aria-pressed", String(video.multipleReactions ? mine > 0 : video.selectedReaction === value));
    if (!mine && remover.button === document.activeElement) one.button.focus(); // the keyboard keeps its place
    remover.button.hidden = !mine;
    remover.say(mine ? compact(mine) : null);
  }
  if (side?.slide.video === video) side.rate?.();
}
function pop({ mark }, on = true) {
  mark.classList.remove("is-popping");
  void mark.offsetWidth; // starts the animation again
  if (on) mark.classList.add("is-popping");
}
function many(slide, value, remove = false) {
  if (!remove) pop(slide[value]);
  void rateMany(slide.video, value, { remove, id: slide.id, paint: () => drawRatings(slide), message: "SuperVidPlayer could not rate the Short" });
}
async function react(slide, value, only = false) {
  const { video } = slide;
  if (video.multipleReactions) return many(slide, value);
  if (only && video.selectedReaction === value) return;
  const saving = saveVote(video, value, {
    fields: { like: "likeCount", dislike: "dislikeCount" }, message: "SuperVidPlayer could not rate the Short", paint: () => drawRatings(slide),
    async send(reaction) {
      const answer = await request("/watch", { method: "POST", headers: voter(), body: { action: "reaction", videoId: slide.id, reaction } });
      return { answer, counts: rated(video) && answer.counts && { likeCount: answer.counts.likeCount, dislikeCount: answer.counts.dislikeCount } };
    },
  });
  pop(slide[value], Boolean(video.selectedReaction));
  const answer = await saving;
  if (!answer) return;
  manySetting(video, answer.multipleReactions, answer);
  drawRatings(slide);
}

/* ------------------------------------------------------------- the video file */
function attach(slide) {
  if (slide.media) return;
  const { video, frame } = slide;
  const life = slide.life = new AbortController();
  const { signal } = life;
  const media = slide.media = el("video", "svp-player-video svp-sh-video");
  Object.assign(media, { playsInline: true, preload: "auto", crossOrigin: "use-credentials", loop: !options.next });
  media.poster = safeMedia(video.thumbnail);
  frame.append(media);
  const heard = (types, act) => { for (const type of types) media.addEventListener(type, act, { signal }); };
  heard(["play", "pause", "playing", "waiting", "seeking", "seeked", "canplay", "loadeddata", "ended"], () => drawState(slide));
  heard(["timeupdate", "durationchange"], () => {
    drawTime(slide);
    if (slide === active && !media.paused) { slide.meter.tick(); if (slide.meter.seconds >= 15) flush(slide); }
  });
  heard(["playing"], () => { void countView(slide); preload(slide); draw(); });
  heard(["seeking", "pause", "waiting", "ended"], (event) => { if (event.type !== "seeking") slide.meter.tick(); slide.meter.stop(); flush(slide); });
  heard(["ended"], () => { if (slide === active && options.next) go(1); });
  heard(["error"], () => { if (media.src && !slide.stream) trouble(media.error); });
  slide.meter = new WatchMeter(media);
  slide.scrub = createScrubber(() => media);
  slide.captions = new CaptionRenderer(slide.captionBox, media);
  applyStyle(slide.captionBox, settings.captionStyle(settings.get().captions));
  slide.captions.setTrack(slide.track || null);
  const trouble = (error) => {
    if (signal.aborted) return;
    console.error("SuperVidPlayer could not play the Short", error);
    fail(slide);
  };
  void (async () => {
    try {
      const all = window.MediaSource ? onlineRenditions(video).filter((item) => MediaSource.isTypeSupported(item.mime)) : [];
      slide.qualities = all;
      if (all.length) {
        slide.stream = new SegmentStream(media, all, { onError: trouble, onQuality() {} });
        await slide.stream.start(all.some((item) => item.height === playerOptions.quality) ? playerOptions.quality : "auto");
      } else if (video.previewSrc) media.src = video.previewSrc;
      else throw new Error("no file");
      if (!signal.aborted) { setRate(slide); if (slide === active && slide.wanted) void play(slide); }
    } catch (error) { trouble(error); }
  })();
  drawSound(slide);
  drawState(slide);
}
function detach(slide) {
  if (!slide.media) return;
  flush(slide);
  slide.life.abort();
  slide.stream?.destroy();
  slide.scrub.cancel();
  slide.captions.setTrack(null);
  slide.media.pause();
  slide.media.removeAttribute("src");
  slide.media.load();
  slide.media.remove();
  slide.media = slide.stream = null;
  if (slide.failed) uncover(slide);
  drawState(slide);
}
/** The next Short loads while this one plays, and the ones further away are let go. */
function preload(slide) {
  if (slide !== active) return;
  const all = slides();
  const at = all.indexOf(slide.node);
  const next = all[at + 1]?.slide;
  if (next && !navigator.connection?.saveData && !gated(next)) attach(next);
}
const gated = ({ video }) => (video.ageRestricted || video.rating === "mature") && !adult;
function setRate({ media }) {
  if (!media) return;
  media.preservesPitch = playerOptions.pitch;
  media.defaultPlaybackRate = media.playbackRate = rate;
}
const isMuted = () => quiet || playerOptions.muted || !playerOptions.volume;
async function play(slide) {
  slide.wanted = true;
  const { media } = slide;
  if (!media || slide.failed || gated(slide)) return;
  media.volume = playerOptions.volume;
  media.muted = isMuted();
  try { await media.play(); } catch (error) {
    if (error.name === "NotAllowedError" && !media.muted && slide === active) { // no sound before a click
      quiet = true;
      drawSound(slide);
      return play(slide);
    }
    if (!["AbortError", "NotAllowedError"].includes(error.name)) console.error("SuperVidPlayer could not start the Short", error);
  }
  drawState(slide);
}
function playPause(slide) {
  if (slide !== active || slide.failed || !slide.cover.hidden) return;
  if (slide.media?.paused) void play(slide);
  else { slide.wanted = false; slide.media?.pause(); }
}
function setMuted(muted) {
  quiet = false;
  savePlayerOptions({ muted, ...(!muted && !playerOptions.volume && { volume: 0.5 }) });
  soundChanged();
}
function soundChanged() {
  if (!active) return;
  if (active.media) { active.media.volume = playerOptions.volume; active.media.muted = isMuted(); }
  drawSound(active);
}
function flush(slide) { if (slide.counted) slide.meter.flush(slide.id, slide.media.duration); }
async function countView(slide) {
  if (slide.counted || slide.counting || slide !== active) return;
  slide.counting = true;
  try {
    const response = await send("/watch", { action: "view", videoId: slide.id });
    slide.counted = response.ok;
    if (!settings.signedIn()) keepGuestWatch(slide.id, 0, slide.video.durationSeconds || 0);
    const { viewCount } = await response.json();
    if (Number.isFinite(viewCount)) { slide.video.viewCount = viewCount; drawFacts(slide); }
  } catch { /* it's counted when it plays again */ }
  slide.counting = false;
}

/* ------------------------------------------------------------- what shows over it */
function cover(slide, kind, children) {
  slide.cover.dataset.kind = kind;
  slide.cover.replaceChildren(el("div", "svp-cover-box", children));
  slide.cover.hidden = false;
  slide.stage.classList.add("is-covered");
  ui.enhance(slide.cover);
}
function uncover(slide) {
  slide.failed = false;
  slide.cover.hidden = true;
  slide.cover.replaceChildren();
  slide.stage.classList.remove("is-covered");
}
const hero = (icon) => { const mark = el("span", "mx-shape mx-shape-cookie", ui.icon(icon)); mark.setAttribute("aria-hidden", "true"); return mark; };
function fail(slide) {
  slide.failed = true;
  slide.media?.pause();
  const retry = textButton("mx-btn mx-btn-filled", "refresh-cw", t("svpRetry"));
  retry.dataset.svpRetry = "";
  retry.addEventListener("click", () => { slide.wanted = true; detach(slide); uncover(slide); attach(slide); });
  cover(slide, "error", [hero("cloud-off"), el("h2", "", t("svpShortsPlayFailed")), el("p", "", t("svpCheckConnection")), el("div", "svp-cover-actions", retry)]);
  slide.cover.firstChild.setAttribute("role", "alert");
  drawState(slide);
}
function askMature(slide) {
  const agree = textButton("mx-btn mx-btn-filled", "play", t("matureProceed"));
  agree.addEventListener("click", () => {
    adult = true;
    for (const other of feed.slides.values()) if (other.cover.dataset.kind === "mature") uncover(other);
    slide.node.classList.remove("is-gated");
    attach(slide);
    void play(slide);
  });
  slide.node.classList.add("is-gated");
  cover(slide, "mature", [hero("triangle-alert"), el("h2", "", t("matureWarning")), el("p", "", t("matureNearby")), el("div", "svp-cover-actions", agree)]);
}
function drawState(slide) {
  const { media, stage, big } = slide;
  const paused = !media || media.paused;
  const waiting = Boolean(media) && slide === active && slide.wanted && !slide.failed && !media.ended && media.readyState < 3;
  stage.classList.toggle("is-waiting", waiting);
  stage.classList.toggle("is-paused", paused && !waiting);
  stage.classList.toggle("is-ready", Boolean(media) && media.readyState >= 2);
  const icon = paused ? "play" : "pause";
  if (big.dataset.icon !== icon) { big.dataset.icon = icon; swapIcon(big, icon); name(big, t(paused ? "playerPlay" : "playerPause")); }
  if (slide === active && "mediaSession" in navigator) navigator.mediaSession.playbackState = paused ? "paused" : "playing";
}
function drawSound(slide) {
  const muted = isMuted();
  swapIcon(slide.mute, muted ? "volume-x" : "volume-2");
  name(slide.mute, t(muted ? "playerUnmute" : "playerMute"));
  slide.unmute.hidden = !quiet || slide.video.hasAudio === false;
}
function drawTime(slide, time = slide.scrub?.time ?? slide.media?.currentTime ?? 0) {
  const total = Number.isFinite(slide.media?.duration) && slide.media.duration > 0 ? slide.media.duration : Number(slide.video.durationSeconds) || 0;
  slide.fill.style.width = `${total ? Math.min(1, time / total) * 100 : 0}%`;
  slide.time.textContent = `${clock(time)} / ${clock(total)}`;
  slide.seek.setAttribute("aria-valuemax", String(Math.round(total)));
  slide.seek.setAttribute("aria-valuenow", String(Math.round(time)));
  slide.seek.setAttribute("aria-valuetext", t("playerTimeOf", { current: clock(time), duration: clock(total) }));
}
// The bar follows smoothly, and the Short's colors fill the page behind it
let frame = 0;
function draw() {
  cancelAnimationFrame(frame);
  let painted = 0;
  const step = (now) => {
    const slide = active;
    if (!slide?.media || slide.media.paused || document.hidden || !isOpen()) return;
    drawTime(slide);
    if (now - painted > 160) { painted = now; paint(slide.media, calm() ? 0.05 : 0.3); }
    frame = requestAnimationFrame(step);
  };
  frame = requestAnimationFrame(step);
}
function paint(source, strength) {
  try {
    const brush = parts.glow.getContext("2d", { alpha: false });
    brush.globalAlpha = strength;
    brush.drawImage(source, 0, 0, 18, 32);
  } catch { /* no picture yet */ }
}

/* Click plays and pauses, a double click likes (and leaves it playing as it was), and holding is 2× */
function bindSurface(slide) {
  const { stage } = slide;
  const isPicture = (event) => !event.target.closest("button, a, .svp-sh-seek, .svp-player-cover, .svp-follow, .svp-sh-tools");
  let hold = 0;
  let held = false;
  let last = 0;
  const release = () => {
    clearTimeout(hold);
    if (!held) return;
    if (slide.media) slide.media.playbackRate = rate;
    stage.classList.remove("is-fast");
    setTimeout(() => { held = false; });
  };
  stage.addEventListener("pointerdown", (event) => {
    if (event.button || !isPicture(event)) return;
    clearTimeout(hold);
    hold = setTimeout(() => {
      if (!slide.media || slide.media.paused || slide !== active) return;
      held = true;
      slide.media.playbackRate = 2;
      stage.classList.add("is-fast");
    }, 450);
  });
  for (const type of ["pointerup", "pointercancel", "pointerleave"]) stage.addEventListener(type, release);
  stage.addEventListener("contextmenu", (event) => { if (held) event.preventDefault(); });
  stage.addEventListener("click", (event) => {
    if (!isPicture(event) || held || slide !== active) return;
    playPause(slide);
    if (event.timeStamp - last > 320) { last = event.timeStamp; return; }
    last = 0;
    const box = stage.getBoundingClientRect();
    const burst = el("span", "svp-sh-burst", ui.icon("thumbs-up"));
    burst.setAttribute("aria-hidden", "true");
    burst.style.left = `${event.clientX - box.left}px`;
    burst.style.top = `${event.clientY - box.top}px`;
    burst.addEventListener("animationend", () => burst.remove());
    stage.append(burst);
    void react(slide, "like", true);
  });
}
function bindSeek(slide) {
  const { seek } = slide;
  const track = seek.firstChild;
  let dragging = false;
  let playing = false;
  const timeAt = (event) => { const box = track.getBoundingClientRect(); return Math.min(1, Math.max(0, (event.clientX - box.left) / box.width)) * slide.media.duration; };
  const move = (event) => { slide.scrub.move(timeAt(event)); drawTime(slide); };
  seek.addEventListener("pointerdown", (event) => {
    if (event.button || !(slide.media?.duration > 0)) return;
    event.preventDefault();
    seek.focus({ preventScroll: true });
    seek.setPointerCapture(event.pointerId);
    dragging = true;
    playing = !slide.media.paused;
    slide.media.pause();
    stageDrag(true);
    move(event);
  });
  const stageDrag = (on) => slide.stage.classList.toggle("is-seeking", on);
  seek.addEventListener("pointermove", (event) => { if (dragging) move(event); });
  const end = () => {
    if (!dragging) return;
    dragging = false;
    stageDrag(false);
    slide.scrub?.end();
    if (playing && slide === active) void play(slide);
  };
  seek.addEventListener("pointerup", end);
  seek.addEventListener("pointercancel", end);
  seek.addEventListener("click", (event) => { if (!event.isTrusted && slide === active) skip(1); }); // a script's click has no place on the bar
}
function skip(seconds) {
  const { media } = active;
  if (!(media?.duration > 0)) return;
  media.currentTime = Math.min(media.duration - 0.05, Math.max(0, media.currentTime + seconds));
  drawTime(active);
}

/* ------------------------------------------------------------- captions */
const bestTrack = ({ tracks = [] }) => tracks.find((track) => track.language === playerOptions.language) || tracks.find((track) => track.language?.split("-")[0] === ui.locale.split("-")[0]) || tracks[0] || null;
function drawTrack(slide) {
  slide.captions?.setTrack(slide.track);
  slide.captionsButton.hidden = !slide.tracks?.length;
  slide.captionsButton.setAttribute("aria-pressed", String(Boolean(slide.track)));
}
function chooseTrack(slide, track) {
  slide.track = track;
  savePlayerOptions({ captions: Boolean(track), ...(track && { language: track.language }) });
  drawTrack(slide);
}
async function loadCaptions(slide) {
  if (slide.tracks) {
    slide.track = wantsCaptions() ? bestTrack(slide) : null;
    return drawTrack(slide);
  }
  try {
    const { tracks } = await request(`/captions?${settings.apply(new URLSearchParams({ video: slide.id }))}`, { signal: AbortSignal.any([feed.life.signal, AbortSignal.timeout(30000)]) });
    slide.tracks = (tracks || []).filter((track) => track.cues?.length);
    await loadCaptions(slide);
  } catch (error) { if (error.name !== "AbortError") console.error("SuperVidPlayer could not load the captions", error); }
}

/* ------------------------------------------------------------- playback settings, in a wrapper */
function openOptions(slide, focus) {
  if (optionsLayer) closeLayer(optionsLayer);
  const chips = (label, choices, value, act) => {
    const group = choiceChips(label, choices, value, (next) => { for (const chip of group.children) chip.setAttribute("aria-pressed", String(chip.value === next)); act(next); });
    return el("section", "svp-set-chips", [el("h3", "", label), group]);
  };
  const volume = el("input");
  Object.assign(volume, { type: "range", min: "0", max: "1", step: "0.01", value: String(isMuted() ? 0 : playerOptions.volume) });
  const shownVolume = el("span", "svp-set-value");
  const drawVolume = () => {
    const text = new Intl.NumberFormat(ui.locale, { style: "percent" }).format(Number(volume.value));
    shownVolume.textContent = text;
    volume.setAttribute("aria-valuetext", text);
    volume.style.setProperty("--p", `${volume.value * 100}%`);
  };
  volume.addEventListener("input", () => { quiet = false; savePlayerOptions({ volume: Number(volume.value), muted: false }); soundChanged(); drawVolume(); });
  drawVolume();
  const next = el("input");
  next.type = "checkbox";
  next.checked = options.next;
  next.setAttribute("role", "switch");
  next.addEventListener("change", () => {
    options.next = next.checked;
    try { localStorage.setItem(KEY, JSON.stringify(options)); } catch { /* it still counts until the page closes */ }
    for (const other of feed.slides.values()) if (other.media) other.media.loop = !options.next;
  });
  const tracks = slide.tracks || [];
  const qualities = [...slide.qualities || []].sort((a, b) => b.height - a.height);
  const quality = qualities.some((item) => item.height === playerOptions.quality) ? playerOptions.quality : "auto";
  const full = el("a", "mx-btn", [ui.icon("maximize"), el("span", "", t("svpShortsOpenPlayer"))]);
  goes(full, watchLink(slide.id, slide.media?.currentTime));
  const close = iconButton("", "x", t("close"));
  const panel = el("div", "svp-popover svp-player-panel svp-sh-options", [
    el("div", "svp-filter-header", [el("h2", "svp-search-title", t("playerSettings")), close]),
    el("div", "svp-set-body", [
      el("label", "mx-list-item", [el("span", "mx-list-lead", ui.icon("chevrons-down")), el("span", "mx-list-text", el("span", "mx-list-title", t("svpShAutoNext"))), el("span", "mx-switch", [next, el("span", "mx-switch-track", el("span", "mx-switch-thumb", ui.icon("check")))])]),
      el("label", "mx-slider", [el("span", "mx-slider-head", [el("span", "", t("playerVolume")), shownVolume]), volume]),
      chips(t("playerSpeed"), RATES.map((value) => [String(value), rateText(value)]), String(rate), (value) => { rate = Number(value); setRate(slide); }),
      tracks.length ? chips(t("playerCaptions"), [["", t("playerCaptionsOff")], ...tracks.map((track, index) => [String(index), trackName(track)])], slide.track ? String(tracks.indexOf(slide.track)) : "", (value) => chooseTrack(slide, value === "" ? null : tracks[value])) : null,
      qualities.length > 1 ? chips(t("playerQuality"), [["auto", t("playerQualityAuto")], ...qualities.map((item) => [String(item.height), item.label])], String(quality), (value) => {
        const chosen = value === "auto" ? value : Number(value);
        savePlayerOptions({ quality: chosen });
        void slide.stream?.setQuality(chosen);
      }) : null,
      full,
    ].filter(Boolean)),
  ]);
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-label", t("playerSettings"));
  ui.enhance(panel);
  const layer = optionsLayer = openLayer({ anchor: () => slide.settings, panel, place: near, onClose: () => { if (optionsLayer === layer) optionsLayer = null; } });
  close.addEventListener("click", () => closeLayer(layer, true));
  if (focus) next.focus({ preventScroll: true });
}

/* ------------------------------------------------------------- Comments and About */
let side = null; // { slide, tabs: Set, life }
let sideTimer = 0;
const sideTab = () => parts.side.querySelector('[aria-selected="true"]').id.slice(8);
function openSide(tab, event) {
  const same = !parts.side.hidden && sideTab() === tab;
  if (same && event?.isTrusted) return closeSide(true);
  parts.side.hidden = false;
  parts.page.classList.add("is-open");
  ui.selectTab(document.getElementById(`svpShTab${tab}`));
  drawSide();
  if (event?.isTrusted && !event.detail) document.getElementById(`svpShTab${tab}`).focus({ preventScroll: true }); // the keyboard
  drawOpen();
}
function closeSide(focus = false) {
  if (!parts || parts.side.hidden) return;
  const inside = parts.side.contains(document.activeElement);
  parts.side.hidden = true;
  parts.side.style.translate = "";
  parts.page.classList.remove("is-open");
  side?.life.abort();
  side = null;
  drawOpen();
  if ((focus || inside) && active) active.comments.button.focus({ preventScroll: true });
}
document.addEventListener("svp-managed-change", () => { if (parts && !parts.side.hidden && settings.managed().comments && sideTab() === "Comments") openSide("About"); });
const drawOpen = () => active?.comments.button.setAttribute("aria-expanded", String(!parts.side.hidden && sideTab() === "Comments"));
function drawSide() {
  if (parts.side.hidden || !active) return;
  if (side?.slide !== active) {
    side?.life.abort();
    side = { slide: active, tabs: new Set(), life: new AbortController() };
    for (const id of ["svpShComments", "svpShAbout"]) { const box = document.getElementById(id); box.replaceChildren(); box.scrollTop = 0; }
  }
  const tab = sideTab();
  if (side.tabs.has(tab)) return;
  side.tabs.add(tab);
  const { slide, life } = side;
  const panel = document.getElementById(`svpSh${tab}`);
  const seek = (time) => { if (slide.media) { slide.media.currentTime = time; void play(slide); } };
  if (tab === "Comments") openComments(panel, slide.video, { seek, signal: life.signal, onCount: (total) => { if (Number.isFinite(total)) { slide.video.commentCount = total; drawComments(slide); } } });
  else drawAbout(panel, slide.video, seek);
  ui.enhance(panel);
}
function drawAbout(panel, video, seek) {
  const text = el("div", "svp-about-text", richText(video.description?.trim() || t("svpChNoDescription"), seek, false));
  text.dir = "auto";
  text.classList.toggle("is-none", !video.description?.trim());
  const facts = el("dl", "svp-about-facts");
  const fact = (key, value) => [el("dt", "", t(key)), el("dd", "", value)];
  const date = video.publishedAt || video.createdAt;
  facts.append(...[
    date ? fact("svpPublishedOn", fullDate(date)) : [],
    video.durationSeconds ? fact("svpWtDuration", clock(video.durationSeconds)) : [],
  ].flat());
  // Likes, dislikes, and the share of likes, kept right while someone rates the Short
  let ratings = [];
  side.rate = () => {
    for (const node of ratings) node.remove();
    const [likes, all] = [Number(video.likeCount) || 0, (Number(video.likeCount) || 0) + (Number(video.dislikeCount) || 0)];
    ratings = !rated(video) ? [] : [
      ...fact("svpWtLikes", exact(likes)), ...fact("svpWtDislikes", exact(all - likes)),
      ...(all ? fact("svpShLikeRatio", new Intl.NumberFormat(ui.locale, { style: "percent", minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(likes / all)) : []),
    ];
    facts.append(...ratings);
  };
  side.rate();
  const tags = (Array.isArray(video.tags) ? video.tags : []).filter((tag) => typeof tag === "string" && tag.trim()).map((tag) => {
    const chip = el("button", "mx-chip", own(tag));
    chip.type = "button";
    chip.addEventListener("click", () => search(`#${tag.replace(/^#+|\s+/g, "")}`));
    return chip;
  });
  panel.replaceChildren(...[el("h2", "", own(video.title)), text, facts, tags.length ? el("div", "svp-filter-chips", tags) : null].filter(Boolean));
}
// On phones, pulling the top of the panel down closes it
function bindSide() {
  const { side: box, handle } = parts;
  let from = null;
  handle.addEventListener("pointerdown", (event) => { if (phone.matches && !event.button) from = { y: event.clientY, id: event.pointerId }; });
  addEventListener("pointermove", (event) => {
    if (event.pointerId !== from?.id) return;
    const down = Math.max(0, event.clientY - from.y);
    box.style.translate = `0 ${down > 8 ? down : 0}px`;
    if (down > 8) box.classList.add("is-pulled");
  });
  const end = (event) => {
    if (event.pointerId !== from?.id) return;
    const down = event.clientY - from.y;
    from = null;
    box.classList.remove("is-pulled");
    if (event.type === "pointerup" && down > 90) closeSide();
    else box.style.translate = "";
  };
  addEventListener("pointerup", end);
  addEventListener("pointercancel", end);
  handle.addEventListener("click", (event) => { const tab = event.target.closest("[role=tab]"); if (tab) requestAnimationFrame(() => { drawSide(); drawOpen(); }); });
  handle.addEventListener("keyup", (event) => { if (event.target.closest("[role=tab]")) { drawSide(); drawOpen(); } });
  parts.close.addEventListener("click", () => closeSide(true));
}

/* ------------------------------------------------------------- moving between Shorts */
let watcher;
const settledIndex = () => Math.round(parts.feed.scrollTop / (parts.feed.clientHeight || 1));
/** Goes some Shorts on or back, or to one of them. */
function go(step, exactly = false) {
  const all = slides();
  const from = aim ?? settledIndex();
  const to = Math.min(all.length - 1, Math.max(0, exactly ? step : from + step));
  if (to === from && settledIndex() === to) return;
  aim = to;
  const far = Math.abs(to - settledIndex()) > 3;
  parts.feed.scrollTo({ top: all[to].offsetTop, behavior: calm() || far ? "instant" : "smooth" });
}
function drawMoves() {
  if (!feed) return;
  const [back, next] = parts.moves.children;
  const at = settledIndex();
  parts.moves.hidden = !feed.slides.size;
  const focused = document.activeElement;
  back.disabled = at <= 0;
  next.disabled = at >= slides().length - 1;
  if (focused === back && back.disabled) next.focus({ preventScroll: true });
  if (focused === next && next.disabled) back.focus({ preventScroll: true });
}
/** The Short that's on screen now is the one that plays. */
function settle() {
  if (!feed?.tail || !isOpen()) return;
  const slide = slides()[settledIndex()]?.slide || null;
  if (slide !== active) { deactivate(); if (slide) activate(slide); }
  drawMoves();
  if (slides().length - 1 - settledIndex() <= 3) void loadMore();
}
function deactivate() {
  if (!active) return;
  const slide = active;
  active = null;
  if (optionsLayer) closeLayer(optionsLayer);
  closeMenus(slide.node);
  slide.wanted = false;
  if (slide.media) { slide.media.pause(); slide.media.currentTime = 0; }
  slide.node.classList.remove("is-active");
  clearTimeout(slide.countTimer);
}
function activate(slide) {
  active = slide;
  const { video, id } = slide;
  slide.node.classList.add("is-active");
  const link = addressOf(id, feed.tab);
  if (location.pathname + location.search !== link) history.replaceState(history.state, "", link);
  document.title = `${video.title || t("shorts")} - SuperVidPlayer`;
  parts.status.textContent = video.title || "";
  // Only the ones beside it stay loaded
  const all = slides();
  const at = all.indexOf(slide.node);
  before = all.slice(0, at);
  for (const [index, node] of all.entries()) if (node.slide?.media && Math.abs(index - at) > 1) detach(node.slide);
  drawSound(slide);
  if (slide.poster.complete && slide.poster.naturalWidth) paint(slide.poster, 1);
  else slide.poster.addEventListener?.("load", () => { if (slide === active) paint(slide.poster, 1); }, { once: true });
  if (gated(slide)) askMature(slide);
  else {
    if (slide.failed) { detach(slide); uncover(slide); }
    attach(slide);
    setRate(slide);
    void play(slide);
  }
  void loadCaptions(slide);
  if (video.channelId) void loadLevel(followOf(video), feed.life.signal);
  describe(slide);
  drawOpen();
  clearTimeout(sideTimer);
  sideTimer = setTimeout(drawSide, 250); // not for the ones someone swipes past
  if (video.commentCount === undefined && video.commentsEnabled !== false) slide.countTimer = setTimeout(() => void countComments(slide), 900);
}
async function countComments(slide) {
  if (slide !== active || settings.managed().comments || side?.slide === slide && side.tabs.has("Comments")) return;
  try {
    const { total } = await request(`/video-comments?${settings.comments(new URLSearchParams({ videoId: slide.id, sort: "top" }))}`, { headers: voter(), signal: feed.life.signal });
    if (Number.isFinite(total)) { slide.video.commentCount = total; drawComments(slide); }
  } catch { /* the button still opens them */ }
}
// The keyboard's media keys, and what the system shows
function describe({ video }) {
  if (!("mediaSession" in navigator)) return;
  const art = safeMedia(video.thumbnail);
  navigator.mediaSession.metadata = new MediaMetadata({ title: video.title || "", artist: video.channelName || "", artwork: art ? [{ src: art }] : [] });
  const acts = {
    play: () => active && play(active), pause: () => { if (active) { active.wanted = false; active.media?.pause(); } }, previoustrack: () => go(-1), nexttrack: () => go(1),
    seekbackward: () => active && skip(-5), seekforward: () => active && skip(5), seekto: ({ seekTime }) => active && skip(seekTime - active.media.currentTime),
  };
  for (const [type, act] of Object.entries(acts)) try { navigator.mediaSession.setActionHandler(type, act); } catch { /* not in this browser */ }
}
function changeTab(tab) {
  if (feed?.tab === tab) return go(0, true);
  pages.go(addressOf("", tab));
}

/* One turn of the wheel, or one swipe on a touchpad, is one Short (svp-swipe.js). */
const swiped = swipeReader();
function wheel(event) {
  if (event.ctrlKey || !feed || parts.side.contains(event.target)) return;
  event.preventDefault();
  const step = swiped(event);
  if (step) go(step);
}
function key(event) {
  if (!isOpen() || !feed || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
  const { target } = event;
  if (event.key === "Escape" && parts.handle.contains(target)) { event.preventDefault(); return closeSide(true); }
  if (target.closest?.("input, textarea, [contenteditable], [role=menu], [role=tablist], .svp-popover, .mu-picker, .svp-player.is-mini") || document.querySelector(".mu-modal:not([hidden])")) return;
  const reading = parts.side.contains(target) || target.closest?.(".svp-sidebar, .svp-topbar");
  const pressing = target.closest?.("button, a");
  const acts = {
    ArrowDown: () => (reading ? false : go(1)), ArrowUp: () => (reading ? false : go(-1)), PageDown: () => (reading ? false : go(1)), PageUp: () => (reading ? false : go(-1)),
    ArrowLeft: () => active && skip(-5), ArrowRight: () => active && skip(5), j: () => active && skip(-10), l: () => active && skip(10),
    " ": () => (pressing || !active ? false : playPause(active)), k: () => active && playPause(active),
    m: () => setMuted(!isMuted()), c: () => { if (active?.tracks?.length) active.captionsButton.click(); },
    Home: () => (reading ? false : go(0, true)),
    Escape: () => (parts.side.hidden ? false : closeSide(true)),
  };
  const act = acts[event.key] || acts[event.key.toLowerCase()];
  if (!act || act() === false) return;
  event.preventDefault();
}

/* ------------------------------------------------------------- the page */
function show() {
  if (!isOpen()) {
    if (!feed || !active) return;
    resume = Boolean(active.media && !active.media.paused) || resume && !active.media;
    active.wanted = false;
    active.media?.pause();
    if (optionsLayer) closeLayer(optionsLayer);
    parts.left = true;
    return;
  }
  const { id, tab } = readAddress();
  if (!feed || feed.tab !== tab || !feed.tail) {
    if (feed && !feed.tail && feed.tab === tab && feed.id === id) return;
    void start();
    if (feed) feed.id = id;
    parts.left = false;
    return;
  }
  const slide = feed.slides.get(id);
  if (id && !slide?.node.isConnected) { parts.left = false; return void start(); }
  const back = parts.left;
  parts.left = false;
  if (!id && !back) return go(0, true); // Shorts in the sidebar, while they're open: from the top
  // Hidden pages lose where they were scrolled
  aim = null;
  parts.feed.scrollTop = (slide || active)?.node.offsetTop ?? 0;
  if (!active || slide && slide !== active) return settle();
  history.replaceState(history.state, "", addressOf(active.id, feed.tab));
  document.title = `${active.video.title || t("shorts")} - SuperVidPlayer`;
  drawSound(active);
  describe(active);
  if (resume) void play(active);
  resume = false;
}

export default function setup(host) {
  parts = Object.fromEntries(Array.from(host.querySelectorAll("[data-part]"), (node) => [node.dataset.part, node]));
  watcher = new IntersectionObserver((entries) => { if (entries.some((entry) => entry.isIntersecting && entry.intersectionRatio > 0.6)) { settle(); if (aim === settledIndex()) aim = null; } }, { root: parts.feed, threshold: [0.61, 0.95] });
  parts.feed.addEventListener("scrollend", () => { aim = null; settle(); });
  new ResizeObserver(() => { if (active && isOpen()) parts.feed.scrollTop = active.node.offsetTop; }).observe(parts.feed); // stays on the same one
  parts.page.addEventListener("wheel", wheel, { passive: false });
  for (const button of parts.moves.children) button.addEventListener("click", () => go(Number(button.value)));
  for (const button of parts.tabs.children) button.addEventListener("click", () => changeTab(button.value));
  bindSide();
  document.addEventListener("keydown", key);
  document.addEventListener("visibilitychange", draw);
  // One video at a time: the miniplayer stops for a Short, and a Short for the miniplayer
  document.addEventListener("play", ({ target }) => {
    if (!target.matches?.(".svp-player-video")) return;
    if (target.matches(".svp-sh-video")) { for (const other of document.querySelectorAll(".svp-player-video")) if (other !== target) other.pause(); }
    else if (active?.media && !active.media.paused) { active.wanted = false; active.media.pause(); }
  }, true);
  document.addEventListener("svp-cards-change", () => { // Not interested, a blocked channel, or Undo
    if (!feed?.tail) return;
    // What's next takes its place, and the one that's playing stays where it is
    const all = slides();
    const at = active?.node.isConnected ? all.indexOf(active.node) : active ? before.filter((node) => node.isConnected).length : settledIndex();
    if (active && !active.node.isConnected) { const gone = active; deactivate(); detach(gone); }
    aim = null;
    parts.feed.scrollTo({ top: all[Math.min(at, all.length - 1)].offsetTop, behavior: "instant" });
    settle();
  });
  document.addEventListener("svp-settings-change", () => { for (const slide of feed?.slides.values() || []) if (slide.media) { applyStyle(slide.captionBox, settings.captionStyle(settings.get().captions)); slide.captions.refresh(); } });
  addEventListener("pagehide", () => { if (active?.media) flush(active); });
  document.addEventListener("svp-route-change", show);
  addEventListener("popstate", show);
  const again = () => { follows.clear(); if (isOpen()) void start(); else stop(); };
  document.addEventListener("svp-preferences-change", again);
  let account = settings.accountId();
  document.addEventListener("svp-settings-change", () => { // signed in or out
    if (settings.accountId() === account) return;
    const known = account !== null && account !== undefined;
    account = settings.accountId();
    if (known) again();
  });
  show();
}
