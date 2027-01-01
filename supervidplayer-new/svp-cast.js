/*!
 * New SuperVidPlayer casting: Chromecast in Chrome and AirPlay in Safari, through the browser's own device picker.
 * A receiver plays one MP4 and can't sign in, so the player changes to a signed MP4 link (GET /cast) at the same point,
 * and back to the adaptive stream when casting ends. The next video goes to the same device.
 */
import { request } from "./svp-search.js";

const ui = window.MunetiosExpressive;
const t = (key, vars) => ui.t(key, vars);

export class Caster {
  constructor(player) {
    this.player = player;
    this.media = player.media;
    this.air = typeof this.media.webkitShowPlaybackTargetPicker === "function";
    this.icon = this.air ? "airplay" : "cast";
    this.supported = this.air || Boolean(this.media.remote);
    this.media.setAttribute("x-webkit-airplay", "allow");
    if (!this.supported) return;
    if (this.air) this.media.addEventListener("webkitcurrentplaybacktargetiswirelesschanged", () => this.changed());
    else for (const type of ["connecting", "connect", "disconnect"]) this.media.remote.addEventListener(type, () => { this.changed(); if (type === "connect") ui.toast(t("playerCastConnected"), { icon: "cast" }); });
  }
  get state() { return this.air ? this.media.webkitCurrentPlaybackTargetIsWireless ? "connected" : "disconnected" : this.media.remote?.state || "disconnected"; }
  get connected() { return this.state === "connected"; }
  get label() { return t(this.air ? "playerAirPlay" : this.connected ? "playerCastStop" : "playerCast"); }
  /** A video that can go to a device has its link. */
  get ready() { return this.supported && Boolean(this.url || this.connected); }
  async prepare(video, signal) {
    this.url = "";
    this.swapped = false;
    clearTimeout(this.timer);
    if (!this.supported || video.kind === "live" && !video.endedAt) return "";
    try {
      const { url } = await request(`/cast?${new URLSearchParams({ videoId: video.id })}`, { signal });
      if (!signal.aborted && typeof url === "string" && url.startsWith("/api/supervidplayer/media/")) this.url = url;
    } catch (error) { if (!signal.aborted) console.warn("SuperVidPlayer can’t cast this video", error); }
    this.player.sync();
    return signal.aborted ? "" : this.url;
  }
  changed() {
    clearTimeout(this.timer);
    this.player.box.classList.toggle("is-casting", this.connected);
    if (this.state === "disconnected") this.leave();
    this.player.sync();
    this.player.refresh();
  }
  /** Back to the adaptive stream. */
  leave() {
    clearTimeout(this.timer);
    if (!this.swapped || this.state !== "disconnected") return;
    this.swapped = false;
    void this.player.swapSource(null);
  }
  async pick() {
    if (!this.ready || this.picking) return;
    this.picking = true;
    let loaded = false;
    try {
      if (this.state === "disconnected" && !this.swapped) {
        loaded = this.swapped = true;
        await this.player.swapSource({ url: this.url, online: true });
        if (!this.air && this.media.readyState < 1) await new Promise((resolve) => { this.media.addEventListener("loadedmetadata", resolve, { once: true }); setTimeout(resolve, 4000); });
      }
      if (this.air) { this.media.webkitShowPlaybackTargetPicker(); this.soon(); }
      else {
        await this.media.remote.prompt();
        if (this.state === "disconnected") this.soon();
      }
    } catch (error) {
      // The picker only opens shortly after a tap. If the MP4 took longer, it's ready now: one more tap opens it.
      if (loaded && ["InvalidAccessError", "SecurityError"].includes(error.name)) { ui.toast(t("playerCastReady"), { icon: this.icon }); return this.soon(); }
      this.leave();
      if (["AbortError", "NotAllowedError"].includes(error.name)) return; // the picker was closed
      console.error("SuperVidPlayer could not cast", error);
      ui.toast(t(error.name === "NotFoundError" ? "playerCastNoDevices" : "playerCastUnavailable"), { type: "error" });
    } finally { this.picking = false; }
  }
  /** Nobody chose a device: the adaptive stream comes back. */
  soon() { clearTimeout(this.timer); this.timer = setTimeout(() => this.leave(), 30000); }
}
