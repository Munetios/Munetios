/*!
 * New SuperVidPlayer: views, how long people watch, and what someone signed out watched. The watch page and Shorts use it.
 * How long people watch is what a channel's analytics and Recap are made of.
 */
import { voter } from "./svp-comments.js";

/** Arrives even when the page closes. */
export const send = (path, body) => fetch(`/api/supervidplayer${path}`, { method: "POST", keepalive: true, headers: { "Content-Type": "application/json", ...voter() }, body: JSON.stringify(body) });

/** Counts the seconds `media` really plays: call tick() while it does, and stop() when it pauses, waits or seeks. */
export class WatchMeter {
  constructor(media) { this.media = media; this.reset(); }
  reset() { this.seconds = this.mediaSeconds = 0; this.stop(); }
  stop() { this.clockAt = undefined; }
  tick() {
    const { media } = this;
    const now = performance.now();
    if (this.clockAt !== undefined && !media.seeking) {
      const elapsed = (now - this.clockAt) / 1000;
      const advanced = media.currentTime - this.mediaAt;
      if (elapsed > 0 && elapsed <= 5 && advanced > 0 && advanced <= elapsed * media.playbackRate + 0.25) {
        this.seconds += Math.min(elapsed, advanced / media.playbackRate);
        this.mediaSeconds += Math.min(advanced, elapsed * media.playbackRate);
      }
    }
    this.clockAt = now;
    this.mediaAt = media.currentTime;
  }
  flush(videoId, duration) {
    if (this.seconds < 0.5 || !(duration > 0)) return;
    const seconds = Math.min(30, this.seconds);
    void send("/watch", { action: "playback", videoId, sampleId: crypto.randomUUID(), seconds, mediaSeconds: Math.min(this.mediaSeconds, seconds * 16), fraction: Math.min(1, this.media.currentTime / duration) }).catch(() => {});
    this.seconds = this.mediaSeconds = 0;
  }
}

// Signed in, the server keeps the history. Signed out, this browser does, in the current SuperVidPlayer's format. Both until someone turns it off.
const GUEST_WATCH = "svp-guest-history-watch";
const read = (key) => { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } };
export const guestWatch = () => { const saved = read(GUEST_WATCH); return Array.isArray(saved) ? saved.filter((item) => item?.id) : []; };
export const guestKeeps = () => { const paused = read("svp-guest-history-paused"); return paused !== true; };
export function keepGuestWatch(id, position, duration) {
  if (!guestKeeps()) return;
  const entry = { id, watchedAt: new Date().toISOString(), position, duration: Math.floor(duration) };
  try { localStorage.setItem(GUEST_WATCH, JSON.stringify([entry, ...guestWatch().filter((item) => item.id !== id)])); } catch { /* storage is full */ }
}
/** Turns the signed-out watch history on or off. Turning it off stops searches from being saved, too, as it does for an account. */
export function keepsGuest(on) {
  localStorage.setItem("svp-guest-history-paused", JSON.stringify(!on));
  if (!on && read("svp-guest-search-history") === true) localStorage.removeItem("svp-guest-search-history");
}
/** Removes one video from the signed-out history, or everything without an id. */
export function removeGuestWatch(id) {
  // The current SuperVidPlayer takes an empty list for nobody having chosen, so what's chosen now is kept
  if (typeof read("svp-guest-history-paused") !== "boolean") localStorage.setItem("svp-guest-history-paused", JSON.stringify(!guestKeeps()));
  localStorage.setItem(GUEST_WATCH, JSON.stringify(id === undefined ? [] : guestWatch().filter((item) => String(item.id) !== String(id))));
}
