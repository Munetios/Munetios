/*!
 * New SuperVidPlayer: two settings that count on every page. index.html loads it.
 *   Video previews (General)            resting on a card on Home plays a moment of it without sound, or while it has the keyboard
 *   Sync between tabs (Advanced)        tabs with the same video share its position, and only one of them plays
 */
import { request } from "./svp-search.js";
import { safeMedia } from "./svp-videos.js";

const settings = window.SVPSettings;
const pages = window.SVPPages;

/* ------------------------------------------------------------- previews on Home */
const sources = new Map(); // video id -> a promise of its preview
let over = null; // the card
let timer = 0;
function sourceOf(id) {
  if (!sources.has(id)) {
    sources.set(id, request(`/watch?${settings.apply(new URLSearchParams({ video: id }))}`)
      .then(({ video }) => (video?.ageRestricted || video?.rating === "mature" || video?.vr ? "" : safeMedia(video?.previewSrc)), () => { sources.delete(id); return ""; }));
  }
  return sources.get(id);
}
function stop() {
  clearTimeout(timer);
  const video = over?.querySelector("video[data-svp-preview]");
  if (video) { video.pause(); video.removeAttribute("src"); video.load(); video.remove(); }
  over = null;
}
function start(card) {
  if (card === over) return;
  stop();
  if (!settings.get().videoPreviews || settings.calm() || navigator.connection?.saveData || pages.page() !== "home") return;
  const link = card.querySelector("a.svp-result-open");
  const thumb = card.querySelector(".svp-result-thumb");
  const id = link && new URL(link.href).searchParams.get("v");
  if (!id || !thumb || thumb.querySelector(".is-live")) return;
  over = card;
  timer = setTimeout(async () => {
    const source = await sourceOf(id);
    if (!source || over !== card || !card.isConnected) return;
    const video = document.createElement("video");
    Object.assign(video, { muted: true, playsInline: true, loop: true, preload: "auto", disablePictureInPicture: true });
    video.dataset.svpPreview = "";
    video.setAttribute("aria-hidden", "true");
    video.tabIndex = -1;
    video.addEventListener("playing", () => video.classList.add("is-playing"), { once: true });
    video.src = source;
    thumb.firstElementChild.after(video); // over the picture, and under the length
    video.play().catch(() => video.remove());
  }, 700);
}
const cardOf = (node) => node.closest?.(".svp-home .svp-home-card, .svp-home .svp-result-short");
document.addEventListener("pointerover", (event) => {
  if (event.pointerType === "touch") return;
  const card = cardOf(event.target);
  if (card) start(card);
  else if (over && !over.contains(document.activeElement)) stop();
});
document.addEventListener("focusin", (event) => {
  const card = event.target.matches(":focus-visible") && cardOf(event.target);
  if (card) start(card);
  else if (over && !over.matches(":hover")) stop();
});
document.addEventListener("svp-route-change", stop);
document.addEventListener("svp-settings-change", () => { if (!settings.get().videoPreviews) stop(); });

/* ------------------------------------------------------------- the same video in more than one tab */
const channel = "BroadcastChannel" in window ? new BroadcastChannel("svp-sync-duration") : null; // the current SuperVidPlayer's, too
const tab = Math.random().toString(36).slice(2);
const current = () => (pages.page() === "watch" ? new URLSearchParams(location.search).get("v") : null);
const main = () => document.querySelector("#svpWatch video.svp-player-video");
let sent = 0;
function tell(type, video) {
  if (settings.get().advanced.syncDuration && video === main() && current()) channel.postMessage({ tab, type, id: current(), time: video.currentTime, playing: !video.paused });
}
if (channel) {
  for (const type of ["play", "pause", "seeked"]) document.addEventListener(type, ({ target }) => tell(type, target), true);
  document.addEventListener("timeupdate", ({ target }) => {
    if (target.paused || Date.now() - sent < 1000) return;
    sent = Date.now();
    tell("time", target);
  }, true);
  channel.addEventListener("message", ({ data }) => {
    if (!settings.get().advanced.syncDuration || !data || data.tab === tab || !data.id || data.id !== current()) return;
    const video = main();
    if (!video || !Number.isFinite(data.time)) return;
    if (data.playing && !video.paused) video.pause();
    if (Math.abs(video.currentTime - data.time) > 2 && (video.paused || data.type === "seeked")) video.currentTime = data.time;
  });
}
