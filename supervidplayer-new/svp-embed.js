/*!
 * New SuperVidPlayer: the player in other websites, /embed/?v=ID
 *   autoplay=1  muted=1  loop=1  details=0 (no title and channel)  t=seconds  control=1&origin=… (see below)
 * These are the same as in the current SuperVidPlayer's embeds. Links open SuperVidPlayer in a new tab (svp-pages.js).
 * What someone chooses for sound here stays here: it doesn't change SuperVidPlayer itself.
 */
import { endItem, loadEnds } from "./svp-endscreen.js";
import { Player, isReason, playerOptions } from "./svp-player.js";
import { request } from "./svp-search.js";
import { avatar, channelAddress, el, own, textButton, watchLink } from "./svp-videos.js";

const ui = window.MunetiosExpressive;
const settings = window.SVPSettings;
const t = (...words) => ui.t(...words);
const params = new URLSearchParams(location.search);
const on = (name) => params.get(name) === "1";
const id = params.get("v") || params.get("video") || "";
const life = new AbortController();
const HERE = ["volume", "muted", "theater", "autoplay", "loop"]; // only for this frame

class EmbedPlayer extends Player {
  save(changes) {
    const kept = Object.fromEntries(Object.entries(changes).filter(([name]) => !HERE.includes(name)));
    Object.assign(playerOptions, changes);
    if (Object.keys(kept).length) super.save(kept);
  }
  togglePip() { void this.nativePip(); } // the miniplayer would stay in the frame
  setTheater() { /* the frame is as big as the website makes it */ }
  fail(code, actions) {
    super.fail(code, actions);
    tell?.("state", code);
  }
}
let tell = null; // while the page around the frame controls it
const player = new EmbedPlayer(document.getElementById("svpEmbed"), {
  retry: (time) => void load(time),
  chapter: () => { const now = player.chapterAt(player.media.currentTime); if (now) player.seekTo(now.start); },
});
player.buttons.theater.remove();
player.buttons.speed.classList.add("svp-embed-speed");
player.again = on("loop");
player.setVolume(playerOptions.volume || 1, on("muted"), true);

/* ------------------------------------------------------------- SafeVideo */
/** The viewer's level. In another website's frame their settings can't be read, so svp-settings.js also keeps it in a cookie.
    When the browser hides that too, nobody knows the level, and only what Strict allows plays. */
async function safeVideo() {
  await settings.ready;
  const level = settings.get().safeVideo;
  if (window.top === window) return level;
  try { if (window.top.location.origin === location.origin) return level; } catch { /* another website */ }
  try {
    const saved = /(?:^|;\s*)svp-safevideo=(off|moderate|strict)(?:;|$)/.exec(document.cookie)?.[1];
    // WebFilter, a school or work can ask for a stricter one
    if (saved) return settings.allows(saved) ? saved : level;
    if (await document.hasStorageAccess()) return level; // it would be there: they never chose one
  } catch { /* storage is blocked */ }
  return "";
}

/* ------------------------------------------------------------- the video */
function newTab(link) {
  link.target = "_blank";
  link.rel = "noopener";
  return link;
}
function watchThere() {
  const link = newTab(el("a", "mx-btn mx-btn-filled", [ui.icon("external-link"), el("span", "", t("svpEmbedWatch"))]));
  link.href = watchLink(id);
  return link;
}
function drawHead(video) {
  document.querySelector(".svp-embed-head")?.remove();
  document.title = `${video.title} - SuperVidPlayer`;
  if (params.get("details") === "0") return;
  const name = video.channelName || video.channel?.name || "";
  const about = newTab(el("a", "svp-glass svp-embed-about", [
    avatar(name, video.channelAvatar || video.channel?.profilePictureUrl || video.channel?.avatar, "mx-avatar-md"),
    el("span", "svp-embed-words", [own(video.title), own(name)]),
  ]));
  about.href = watchLink(id);
  const logo = el("img");
  Object.assign(logo, { src: new URL("assets/supervidplayer-logo.png", import.meta.url).href, alt: "" });
  const home = newTab(el("a", "svp-glass svp-embed-home", logo));
  home.href = window.SVPPages.home();
  home.title = "SuperVidPlayer";
  home.setAttribute("aria-label", "SuperVidPlayer");
  player.box.append(el("div", "svp-embed-head", [about, home]));
}
/** Before a video for adults, as on the watch page. */
function askMature(begin) {
  const go = textButton("mx-btn mx-btn-filled", "play", t("matureProceed"));
  go.addEventListener("click", () => { player.hideCover(); begin(true); });
  const mark = el("span", "mx-shape mx-shape-cookie", ui.icon("triangle-alert"));
  mark.setAttribute("aria-hidden", "true");
  player.media.poster = "";
  player.show("mature", [mark, el("h2", "", t("matureWarning")), el("p", "", t("matureNearby")), el("div", "svp-cover-actions", [go])]);
}
/** Starts it. Browsers can refuse sound before someone clicks in the frame: then it starts without it until they do. */
async function start() {
  await player.play();
  const { media } = player;
  if (!media.paused || media.ended || player.failed || media.muted) return;
  media.muted = true;
  await player.play();
  if (media.paused) { media.muted = false; return; }
  player.say(t("playerUnmute"), "volume-x");
}
/** True when this click gave the sound back. */
function soundBack() {
  if (!player.media.muted || playerOptions.muted) return false;
  player.setVolume(playerOptions.volume, false);
  return true;
}
async function load(from) {
  let unknown = false;
  try {
    player.hideCover();
    if (!/^[a-z0-9_-]+$/i.test(id)) return player.fail("not_found");
    const level = await safeVideo();
    unknown = !level;
    const query = settings.apply(new URLSearchParams({ video: id, embed: "1" }));
    query.set("safevideo", level || "strict");
    const signal = () => AbortSignal.any([life.signal, AbortSignal.timeout(30000)]);
    const { video } = await request(`/watch?${query}`, { signal: signal() });
    // A premiere that hasn't started, a live stream, or one that's still processing
    if (video.premiereStartsInMs > 0 || video.status && video.status !== "ready") return player.fail("unavailable", [watchThere()]);
    drawHead(video);
    const begin = (now) => {
      void player.load({ video, startAt: from ?? Math.max(0, Number(params.get("t")) || 0), autoplay: false }).then(() => { if (now || from !== undefined) void start(); });
      request(`/captions?${query}`, { signal: signal() }).then(({ tracks }) => player.setTracks((tracks || []).filter((track) => track.cues?.length)))
        .catch((error) => { if (!life.signal.aborted) console.error("SuperVidPlayer could not load the captions", error); });
      if (!tell && !player.again) loadEnds(video, life.signal).then((items) => player.setEnds(items, endItem)).catch((error) => { if (!life.signal.aborted) console.error("SuperVidPlayer could not load the end screen", error); });
    };
    if (video.ageRestricted || video.rating === "mature") askMature(begin);
    else begin(on("autoplay"));
  } catch (error) {
    if (life.signal.aborted) return;
    console.error("SuperVidPlayer could not load the video", error);
    if (error.code === "unsafe_video" && unknown) return player.fail("safevideo_unknown", [watchThere()]);
    if (["embedding_disabled", "birthday_required", "age_restricted"].includes(error.code)) return player.fail(error.code, [watchThere()]);
    player.fail(!error.status && navigator.onLine === false ? "offline" : isReason(error.code) ? error.code : [404, 410].includes(error.status) ? "unavailable" : error.status === 409 ? "processing" : "fetch");
  }
}

/* ------------------------------------------------------------- watching together */
/* Munetios Orbit keeps everyone at the same place: ?control=1&origin=<the page around the frame>. Only a Munetios page may do
   this, and only the page that holds the frame. It can play, pause, seek and set the volume, and hears about the time and
   the state. Nothing about the viewer is sent. */
const CONTROLLERS = [location.origin, "https://orbit.munetios.com", "https://www.munetios.com", "https://beta.munetios.com"];
const local = (address) => /^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/.test(address);
function share(controller) {
  const { media } = player;
  let error = "";
  document.documentElement.classList.add("svp-embed-controlled");
  tell = (event, code) => {
    if (code) error = code;
    else if (!player.failed) error = "";
    window.parent.postMessage({
      svpEmbed: 1, event, ready: media.readyState >= 1, time: media.currentTime, duration: Number.isFinite(media.duration) ? media.duration : 0,
      paused: media.paused, ended: media.ended, waiting: media.readyState < 3, muted: media.muted, title: player.video?.title || "", error,
    }, controller);
  };
  const actions = {
    hello() {},
    play() { if (!media.ended) void start().then(() => tell("state")); },
    pause() { media.pause(); },
    seek(value) { if (Number.isFinite(value)) player.seekTo(Math.max(0, value)); },
    volume(value) { if (Number.isFinite(value)) player.setVolume(value, value <= 0, true); },
  };
  addEventListener("message", (event) => {
    if (event.source !== window.parent || event.origin !== controller || event.data?.svpEmbed !== 1 || !Object.hasOwn(actions, event.data.do)) return;
    actions[event.data.do](event.data.value);
    tell("state");
  });
  for (const type of ["loadedmetadata", "durationchange", "timeupdate", "play", "playing", "pause", "waiting", "seeked", "ended", "volumechange"]) media.addEventListener(type, () => tell("state"));
  // Everyone sees the same moment, so the speed stays normal
  media.addEventListener("ratechange", () => { if (media.playbackRate !== 1) media.playbackRate = 1; });
  // Playing and pausing is up to the page around the frame, so a click on the picture only asks it
  const mine = ".svp-player-bar, .svp-player-cover, .svp-layer, .svp-embed-head, .mu-picker";
  const stop = (event) => { if (!event.target.closest?.(mine)) event.stopImmediatePropagation(); };
  addEventListener("click", (event) => {
    if (event.target.closest?.(mine)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (!soundBack()) tell("click");
  }, true);
  for (const type of ["pointerdown", "dblclick"]) addEventListener(type, stop, true);
  addEventListener("keydown", (event) => { if (!["Tab", "Escape", "c", "C", "f", "F"].includes(event.key) && !event.target.closest?.(".svp-layer, .svp-player-bar button")) event.stopImmediatePropagation(); }, true);
  tell("hello");
}
const controller = on("control") && window.parent !== window ? params.get("origin") : null;
if (controller && (CONTROLLERS.includes(controller) || local(controller) && local(location.origin))) share(controller);
else addEventListener("click", (event) => { // the first click only gives the sound back
  if (!event.isTrusted || event.target.closest?.(".svp-player-bar, .svp-player-cover, .svp-layer, .svp-embed-head, .svp-ends") || !soundBack()) return;
  event.stopImmediatePropagation();
}, true);

document.addEventListener("svp-preferences-change", () => void load(player.media.currentTime || undefined)); // SafeVideo or the country
addEventListener("pagehide", (event) => { if (!event.persisted) { life.abort(); player.destroy(); } });
void load();
