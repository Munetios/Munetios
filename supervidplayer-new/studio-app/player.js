/*!
 * New SuperVidPlayer Studio preview player (player.js): a video with Studio's own controls (never the browser's).
 *   S.player(video, { src, onTime, compact })  → { node, video, box, layer, cue, setCue(cue), seek(t), duration(), setSource(src, video) }
 * `layer` covers exactly the picture (not the bars around it), for captions, end screens and anything placed on the video.
 * onTime(time, cue) runs on every frame while it plays. src can be a blob URL of a file on this device.
 */
(() => {
  "use strict";
  const S = window.Studio;
  const { h, icon, t, fmt } = S;

  S.player = function player(video, { src: given, onTime, compact = false } = {}) {
    const cue = h("div", { class: "st-player-cue", "aria-live": "off" });
    const layer = h("div", { class: "st-player-layer" }, [cue]);
    const box = h("div", { class: "st-player" + (video.kind === "short" ? " is-short" : "") });
    const node = h("div", { class: "st-preview" }, [box]);
    const src = given || video.previewSrc || (video.status === "ready" ? S.media.originalUrl(video) : "");
    const poster = () => (video.thumbnail ? h("img", { class: "st-player-poster", src: video.thumbnail, alt: "" }) : null);
    const empty = (key) => h("div", { class: "st-player-empty" }, [h("span", { i18n: key })]);
    const known = () => Number(video.durationSeconds) || 0;
    if (!src) {
      box.append(...[poster(), empty(video.status === "processing" || video.status === "uploading" ? "stPreviewSoon" : "stPreviewUnavailable"), layer].filter(Boolean));
      return { node, box, layer, cue, video: null, setCue() {}, seek() {}, duration: known, destroy() {} };
    }
    const media = h("video", { src, poster: video.thumbnail || null, preload: "metadata", playsinline: true });
    box.append(media, layer);
    const play = S.iconButton("play", "stPlay", () => toggle(), { className: "mx-icon-btn-filled" });
    const seekInput = h("input", { type: "range", min: "0", max: "1000", value: "0", step: "1", i18nLabel: "stSeek" });
    const time = h("span", { class: "st-player-time" });
    const mute = S.iconButton("volume-2", "stMute", () => { media.muted = !media.muted; });
    const full = S.iconButton("maximize", "stFullScreen", () => { if (document.fullscreenElement) void document.exitFullscreen(); else node.requestFullscreen?.().catch(() => {}); });
    const bar = h("div", { class: "st-player-bar" }, [play, h("div", { class: "mx-slider" }, [seekInput]), time, mute, compact ? null : full]);
    node.append(bar);
    const duration = () => (Number.isFinite(media.duration) && media.duration ? media.duration : known());
    function toggle() { if (media.paused) media.play().catch(() => S.toast(t("stErrPlayback"), "error")); else media.pause(); }
    let frame = 0;
    function tick() {
      const total = duration(), now = media.currentTime;
      if (document.activeElement !== seekInput || !media.paused) seekInput.value = String(total ? Math.round(now / total * 1000) : 0);
      seekInput.style.setProperty("--p", (total ? now / total * 100 : 0) + "%");
      const text = fmt.duration(now) + " / " + fmt.duration(total);
      if (time.textContent !== text) { time.textContent = text; seekInput.setAttribute("aria-valuetext", fmt.duration(now)); }
      onTime?.(now, cue);
    }
    const loop = () => { frame = 0; tick(); if (!media.paused && node.isConnected) frame = requestAnimationFrame(loop); };
    const paintPlay = () => { play.replaceChildren(icon(media.paused ? "play" : "pause")); play.dataset.mxI18nLabel = media.paused ? "stPlay" : "stPause"; play.setAttribute("aria-label", t(play.dataset.mxI18nLabel)); play.title = t(play.dataset.mxI18nLabel); if (!media.paused && !frame) loop(); };
    media.addEventListener("click", toggle);
    media.addEventListener("play", paintPlay);
    media.addEventListener("pause", paintPlay);
    media.addEventListener("volumechange", () => { mute.replaceChildren(icon(media.muted ? "volume-x" : "volume-2")); mute.setAttribute("aria-pressed", String(media.muted)); });
    for (const name of ["timeupdate", "seeked", "durationchange"]) media.addEventListener(name, tick);
    media.addEventListener("error", () => { if (box.querySelector(".st-player-empty")) return; box.insertBefore(h("div", { class: "st-player-fallback" }, [poster(), empty("stPreviewUnavailable")].filter(Boolean)), layer); bar.hidden = true; });
    seekInput.addEventListener("input", () => { media.currentTime = Number(seekInput.value) / 1000 * duration(); });
    seekInput.addEventListener("keydown", (event) => { if (event.key === " ") { event.preventDefault(); toggle(); } });
    // The picture's own area
    function fit() {
      const width = box.clientWidth, height = box.clientHeight, w = media.videoWidth || Number(video.width) || 16, tall = media.videoHeight || Number(video.height) || 9;
      const scale = Math.min(width / w, height / tall);
      layer.style.cssText = "left:" + (width - w * scale) / 2 + "px;top:" + (height - tall * scale) / 2 + "px;width:" + w * scale + "px;height:" + tall * scale + "px";
    }
    media.addEventListener("loadedmetadata", () => { if (media.videoHeight > media.videoWidth) box.classList.add("is-short"); fit(); tick(); });
    const resize = new ResizeObserver(fit);
    resize.observe(box);
    // Not right away: whoever made this player is still putting its own parts together
    queueMicrotask(tick);
    // One caption the way viewers see it: { text, speaker, position, align, x, y }
    function setCue(value) {
      if (!value?.text) { if (cue.childElementCount) cue.replaceChildren(); return; }
      const position = value.position || "bottom";
      cue.dataset.position = position;
      cue.style.cssText = position === "custom" ? "left:" + (value.x ?? 50) + "%;top:" + (value.y ?? 90) + "%" : "";
      cue.style.textAlign = value.align || "center";
      const text = (value.speaker ? value.speaker + ": " : "") + value.text;
      if (cue.firstElementChild?.textContent !== text) cue.replaceChildren(h("span", { dir: "auto", text }));
    }
    return {
      node, box, layer, cue, video: media, setCue, duration, toggle,
      seek(to) { media.currentTime = Math.max(0, Math.min(duration() || Infinity, to)); },
      destroy() { resize.disconnect(); cancelAnimationFrame(frame); media.pause(); media.removeAttribute("src"); media.load(); },
    };
  };
})();
