/*!
 * New SuperVidPlayer video player: glass controls over the video, and its settings.
 *
 *   const player = new Player(stage, { next, previous, chapter, theater, time, playing, ended, retry, rate });
 *   player.load({ video, startAt, autoplay })   video is what /watch returns
 *   player.setTracks(tracks)   player.upNext = { title, picture }   player.show(cover)   player.fail(...)
 *
 * The settings are a wrapper (svp-popover.js), so they aren't cut off by a small player. In full screen they open inside it.
 * What someone chooses is kept in this browser under "svp-player-options". The speed is only kept until the page closes.
 * How captions look is in SVPSettings instead, since the current SuperVidPlayer uses the same style.
 *
 * Casting is svp-cast.js, translated captions are svp-translate.js, and end screens come from svp-endscreen.js (setEnds).
 *
 * Picture-in-picture is a miniplayer that stays while someone browses. Right-clicking its button opens the browser's own.
 */
import { CaptionRenderer, applyStyle, variableFonts, weightsOf } from "./svp-captions.js";
import { Caster } from "./svp-cast.js";
import { closeLayer, layout, near, openLayer, toggle } from "./svp-popover.js";
import { Translator } from "./svp-translate.js";
import { choiceChips, clock, el, field as textField, own, safeMedia, textButton, wordsOf } from "./svp-videos.js";
import { LiveStream, SegmentStream, createScrubber, onlineRenditions, storyboard } from "./svp-stream.js";

const ui = window.MunetiosExpressive;
const settings = window.SVPSettings;
const t = (key, vars) => ui.t(key, vars);
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

export const MIN_RATE = 0.07;
export const MAX_RATE = 16;
const RATES = [0.07, 0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 3, 4, 8, 16];
// The slider is logarithmic, so slow speeds get as much room as fast ones
const toRate = (value) => Math.round(MIN_RATE * (MAX_RATE / MIN_RATE) ** (value / 1000) * 100) / 100;
const toSlider = (rate) => Math.round(Math.log(rate / MIN_RATE) / Math.log(MAX_RATE / MIN_RATE) * 1000);
export const rateText = (rate) => `${new Intl.NumberFormat(ui.locale, { maximumFractionDigits: 2 }).format(rate)}×`;
const percent = (value) => new Intl.NumberFormat(ui.locale, { style: "percent", maximumFractionDigits: 0 }).format(value);
const number = (value, digits = 0) => new Intl.NumberFormat(ui.locale, { maximumFractionDigits: digits }).format(value);
const amount = (value, unit, unitDisplay = "short") => new Intl.NumberFormat(ui.locale, { style: "unit", unit, unitDisplay, maximumFractionDigits: 1 }).format(value);

const KEY = "svp-player-options";
const DEFAULTS = {
  volume: 1, muted: false, quality: "auto", pitch: true, autoplay: true, loop: false, skip: 10, glow: true, theater: false, left: false,
  captions: null, language: "",
  boost: 1, bass: 0, treble: 0, mono: false, even: false,
  brightness: 1, contrast: 1, saturation: 1, warmth: 0, zoom: 1, mirror: false, fit: "contain",
};
const SOUND = ["boost", "bass", "treble", "mono", "even"];
// Caption styles to start from. Each one changes this much of the default.
const CAPTION_PRESETS = {
  default: {},
  classic: { appearance: "solid", background: "#000000", backgroundOpacity: 75, radius: 0, shadow: false, weight: 400 },
  contrast: { color: "#FFFF00", appearance: "solid", background: "#000000", backgroundOpacity: 100, weight: 500, size: 110, shadow: false },
  transparent: { appearance: "transparent", shadow: true, shadowIntensity: 90, outline: true, outlineWidth: 2 },
  liquid: { appearance: "liquid", glassOpacity: 16, glassTint: "#8C5CFF", glassSaturation: 200, glassBrightness: 90, glassBlur: 2, radius: 26, padding: 11, shadowIntensity: 90 },
  frosted: { appearance: "frosted", glassOpacity: 40, glassTint: "#2A2440", glassSaturation: 160, glassBrightness: 110, glassBlur: 2, radius: 18 },
  large: { size: 150 },
  minimal: { appearance: "none", shadow: true, shadowIntensity: 80, outline: false },
};
const STILL = { currentTime: 0, paused: true, addEventListener() {} }; // in place of a video, for captions that don’t move
const PICTURE = ["brightness", "contrast", "saturation", "warmth", "zoom", "mirror", "fit"];
function readOptions() {
  const options = { ...DEFAULTS };
  try {
    const saved = JSON.parse(localStorage.getItem(KEY)) || {};
    for (const name in DEFAULTS) if (typeof saved[name] === typeof DEFAULTS[name] || name === "captions" && typeof saved[name] === "boolean" || name === "quality" && Number.isFinite(saved[name])) options[name] = saved[name];
  } catch { /* storage is blocked, or it isn't ours */ }
  return options;
}

/** What someone chose for videos. Shorts use the same volume, captions and quality. */
export const playerOptions = readOptions();
export function savePlayerOptions(changes) {
  Object.assign(playerOptions, changes);
  try { localStorage.setItem(KEY, JSON.stringify(playerOptions)); } catch { /* it still counts until the page closes */ }
}

/** Captions are on until someone turns them off, here or in the current SuperVidPlayer. */
export function wantsCaptions() {
  if (playerOptions.captions !== null) return playerOptions.captions;
  try { return localStorage.getItem("svp-captions-on") !== "false"; } catch { return true; }
}

// NotComeOne has no full screen of its own, so the player fills the page there
const pageFullOnly = /notcomeone/i.test(navigator.userAgent);
const calm = () => window.SVPSettings.calm();

function iconButton(icon, label, className = "") {
  const button = el("button", `svp-ctl ${className}`, ui.icon(icon));
  button.type = "button";
  name(button, label);
  return button;
}
function name(button, label) {
  if (button.getAttribute("aria-label") === label) return;
  button.setAttribute("aria-label", label);
  button.title = label;
}
function setIcon(button, icon) {
  if (button.dataset.icon === icon) return;
  button.dataset.icon = icon;
  button.querySelector("icon").replaceWith(ui.icon(icon));
}
export const languageName = (code) => { try { return new Intl.DisplayNames([ui.locale, "en"], { type: "language" }).of(code) || code; } catch { return code; } };
export const trackName = (track) => languageName(track.language) + (track.translated ? ` (${t("playerAutoTranslated")})` : track.autoLabel || track.kind === "auto" ? ` (${t("playerAutoGenerated")})` : "");

const SHORTCUTS = [
  [["Space", "K"], "svpPxKeyPlay"], [["←", "→"], "svpPxKeySeek5"], [["J", "L"], "svpPxKeySeek10"], [[",", "."], "svpPxKeyFrame"],
  [["↑", "↓"], "svpPxKeyVolume"], [["M"], "svpPxKeyMute"], [["C"], "svpPxKeyCaptions"], [["F"], "svpPxKeyFullscreen"], [["T"], "svpPxKeyTheater"],
  [["I"], "playerPip"], [["<", ">"], "svpPxKeySpeed"], [["0–9"], "svpPxKeyJump"], [["Shift+P", "Shift+N"], "svpPxKeyNextPrev"],
  [["["], "svpPxKeyLoopA"], [["]"], "svpPxKeyLoopB"], [["\\"], "svpPxKeyLoopClear"], [["Shift+S"], "svpPxKeyScreenshot"], [["Shift+D"], "svpPxStats"], [["?"], "svpPxKeyHelp"],
];
const VR_SHORTCUTS = [[["W", "A", "S", "D"], "svpVrHint"], [["+", "-"], "svpZoom"]];

/** The keyboard shortcuts, for Settings on the player and for Help. */
export const shortcutList = (vr = false) => el("dl", "svp-keys", [...(vr ? VR_SHORTCUTS : []), ...SHORTCUTS].map(([keys, key]) => el("div", "", [
  el("dt", "", keys.map((text) => el("kbd", "", text === "Space" ? t("svpPxKbdSpace") : text.replace("Shift", t("svpPxKbdShift"))))),
  el("dd", "", t(key)),
])));

export class Player {
  constructor(stage, on = {}) {
    this.stage = stage;
    this.on = on;
    this.options = playerOptions;
    this.rate = 1;
    this.chapters = [];
    this.tracks = [];
    this.track = null;
    this.part = { a: null, b: null };
    this.sleep = null; // { at } or { end: true }
    this.panels = new Set();
    this.audio = 0; // which of the video’s audio tracks plays
    this.build();
    this.translator = new Translator(this);
    this.bind();
    this.applyPicture();
    this.styleCaptions();
    this.setVolume(this.options.volume, this.options.muted, true);
    this.sync();
  }

  /* ----------------------------------------------------------- pieces */
  build() {
    const media = this.media = el("video", "svp-player-video");
    media.playsInline = true;
    media.preload = "auto";
    media.crossOrigin = "use-credentials";
    media.disableRemotePlayback = false;
    this.glow = el("canvas", "svp-player-glow");
    this.glow.width = 32;
    this.glow.height = 18;
    this.glow.setAttribute("aria-hidden", "true");
    this.picture = el("div", "svp-player-picture", media);
    this.captionBox = el("div", "svp-captions svp-cap-layer");
    this.captionBox.dir = "ltr"; // each line has its own direction
    this.captions = new CaptionRenderer(this.captionBox, media);
    this.captions.onRender = () => this.fitCaptions();
    this.captionBox.setAttribute("aria-hidden", "true"); // the transcript has them as text
    this.heading = el("div", "svp-player-heading");
    this.message = el("div", "svp-player-say");
    this.message.setAttribute("role", "status");
    this.spinner = el("div", "svp-player-wait", el("span"));
    this.cover = el("div", "svp-player-cover");
    this.cover.hidden = true;
    this.ends = el("div", "svp-ends");
    this.ends.hidden = true;
    this.sky = el("div", "svp-chat-sky svp-player-sky"); // reactions in a watch party
    this.sky.setAttribute("aria-hidden", "true");
    this.stats = el("div", "svp-player-stats");
    this.stats.hidden = true;
    this.skips = ["back", "forward"].map((side) => { const node = el("div", `svp-player-skip is-${side}`, [ui.icon(side === "back" ? "rewind" : "fast-forward"), el("span")]); node.setAttribute("aria-hidden", "true"); return node; });

    this.caster = new Caster(this);
    const buttons = this.buttons = {
      big: iconButton("play", "", "svp-ctl-big"),
      back: iconButton("rotate-ccw", "", "svp-ctl-side"),
      forward: iconButton("rotate-cw", "", "svp-ctl-side"),
      play: iconButton("play", ""),
      previous: iconButton("skip-back", t("playerPrevious"), "svp-ctl-wide"),
      next: iconButton("skip-forward", t("playerNext")),
      mute: iconButton("volume-2", ""),
      captions: iconButton("captions", t("playerCaptions")),
      settings: iconButton("settings", t("playerSettings")),
      pip: iconButton("picture-in-picture-2", t("playerPip"), "svp-ctl-wide"),
      cast: iconButton(this.caster.icon, this.caster.label, "svp-ctl-wide"),
      theater: iconButton("rectangle-horizontal", t("playerTheater"), "svp-ctl-wide"),
      full: iconButton("maximize", t("playerFullscreen")),
    };
    buttons.speed = el("button", "svp-ctl svp-ctl-text svp-ctl-wide", el("span"));
    buttons.speed.type = "button";
    buttons.time = el("button", "svp-ctl svp-ctl-text svp-ctl-time", el("span"));
    buttons.time.type = "button";
    buttons.chapter = el("button", "svp-ctl svp-ctl-text svp-ctl-chapter svp-ctl-wide", [ui.icon("bookmark"), own("")]);
    buttons.chapter.type = "button";
    buttons.live = textButton("svp-ctl svp-ctl-text svp-ctl-live", "radio", t("live"));
    for (const button of [buttons.settings, buttons.speed]) {
      button.dataset.svpOpens = "";
      button.setAttribute("aria-haspopup", "dialog");
      button.setAttribute("aria-expanded", "false");
    }
    buttons.captions.setAttribute("aria-pressed", "false");
    this.volume = el("input", "svp-volume");
    Object.assign(this.volume, { type: "range", min: "0", max: "1", step: "0.01" });
    this.volume.setAttribute("aria-label", t("playerVolume"));

    this.seek = el("div", "svp-seek");
    this.seek.tabIndex = 0;
    this.seek.setAttribute("role", "slider");
    this.seek.setAttribute("aria-label", t("playerSeek"));
    this.seek.setAttribute("aria-valuemin", "0");
    this.seekParts = el("div", "svp-seek-parts");
    this.seekThumb = el("span", "svp-seek-thumb");
    this.seekMarks = el("div", "svp-seek-marks");
    this.previewFrame = el("div", "svp-seek-frame");
    this.previewTitle = own("");
    this.previewTime = el("span", "svp-seek-time");
    this.preview = el("div", "svp-seek-preview", [this.previewFrame, this.previewTitle, this.previewTime]);
    this.preview.setAttribute("aria-hidden", "true");
    this.preview.hidden = true;
    this.seek.append(this.seekParts, this.seekMarks, this.seekThumb, this.preview);

    const group = (className, ...children) => el("div", `svp-glass ${className}`, children);
    this.bottom = el("div", "svp-player-bottom", [
      this.seek,
      el("div", "svp-player-bar", [
        group("is-play", buttons.previous, buttons.play, buttons.next),
        group("is-volume", buttons.mute, this.volume),
        group("is-time", buttons.time, buttons.live),
        group("is-chapter", buttons.chapter),
        el("span", "svp-player-space"),
        group("is-tools", buttons.captions, buttons.speed, buttons.settings, buttons.cast, buttons.pip, buttons.theater, buttons.full),
      ]),
    ]);
    this.bottom.dir = "ltr"; // time goes from left to right in every language
    this.center = el("div", "svp-player-center", [buttons.back, buttons.big, buttons.forward]);
    this.center.dir = "ltr";
    this.box = el("div", "svp-player", [this.picture, this.captionBox, el("div", "svp-player-shade"), this.heading, this.spinner, ...this.skips, this.center, this.ends, this.sky, this.bottom, this.message, this.stats, this.cover]);
    this.box.setAttribute("role", "region");
    this.box.setAttribute("aria-label", t("playerRegion"));
    this.stage.replaceChildren(this.glow, this.box);
    this.drawSkip();
  }
  drawSkip() {
    const seconds = this.options.skip;
    for (const [button, key] of [[this.buttons.back, "svpPlBack"], [this.buttons.forward, "svpPlForward"]]) {
      name(button, t(key, { time: amount(seconds, "second", "long") }));
      button.dataset.seconds = String(seconds);
    }
  }

  /* ----------------------------------------------------------- events */
  bind() {
    const { media, buttons, box } = this;
    const life = this.life = new AbortController();
    const { signal } = life;
    const click = (button, act) => button.addEventListener("click", act);
    click(buttons.play, () => this.toggle());
    click(buttons.big, () => this.toggle());
    click(buttons.back, () => this.skip(-this.options.skip));
    click(buttons.forward, () => this.skip(this.options.skip));
    click(buttons.previous, () => this.on.previous?.());
    click(buttons.next, () => this.on.next?.());
    click(buttons.mute, () => this.setVolume(this.options.volume || 0.5, !this.options.muted && this.options.volume > 0));
    click(buttons.captions, () => this.toggleCaptions());
    click(buttons.settings, (event) => this.openSettings(event, buttons.settings, "main"));
    click(buttons.speed, (event) => this.openSettings(event, buttons.speed, "speed"));
    click(buttons.cast, () => void this.caster.pick());
    click(buttons.pip, () => this.togglePip());
    buttons.pip.addEventListener("contextmenu", (event) => { event.preventDefault(); void this.nativePip(); });
    click(buttons.theater, () => this.setTheater(!this.options.theater));
    click(buttons.full, () => this.toggleFull());
    click(buttons.time, () => { this.save({ left: !this.options.left }); this.drawTime(); });
    click(buttons.chapter, () => this.on.chapter?.());
    click(buttons.live, () => this.stream?.goLive?.());
    this.volume.addEventListener("input", () => this.setVolume(Number(this.volume.value), false));
    this.volume.closest(".svp-glass").addEventListener("wheel", (event) => {
      event.preventDefault();
      this.setVolume(this.options.volume + (event.deltaY < 0 ? 0.05 : -0.05), false);
    }, { passive: false });

    const heard = (type, act) => media.addEventListener(type, act);
    for (const type of ["play", "pause", "ended", "seeked", "loadedmetadata", "durationchange", "canplay", "playing", "waiting", "seeking", "ratechange"]) heard(type, () => this.sync());
    heard("timeupdate", () => { this.tick(); this.on.time?.(media.currentTime); });
    heard("progress", () => this.tick());
    heard("playing", () => { this.on.playing?.(); this.draw(); });
    heard("pause", () => this.wake());
    heard("ended", () => this.finished());
    heard("error", () => { if (media.src && !this.stream) this.fail(media.error?.code === 4 ? "format" : "fetch"); });
    for (const type of ["enterpictureinpicture", "leavepictureinpicture"]) heard(type, () => { if (type === "enterpictureinpicture") this.setMini(false, true); this.sync(); });

    this.bindSeek();
    this.bindSurface();
    this.bindCaptions();
    addEventListener("resize", () => { if (this.mini) this.placeMini(); this.fitCaptions(); }, { signal });
    document.addEventListener("svp-settings-change", () => { if (!this.styling) this.styleCaptions(); if (this.video) this.debug(); }, { signal });
    box.addEventListener("pointermove", (event) => { if (event.pointerType !== "touch") this.wake(); });
    box.addEventListener("pointerleave", (event) => { if (event.pointerType !== "touch" && !media.paused) this.rest(400); });
    box.addEventListener("focusin", () => this.wake());
    document.addEventListener("keydown", (event) => this.key(event), { signal });
    document.addEventListener("fullscreenchange", () => { this.closePanels(); this.sync(); }, { signal });
    document.addEventListener("visibilitychange", () => this.draw(), { signal });
  }
  // The picture itself: click plays and pauses, a double click is full screen, a double tap skips, and holding plays at 2×
  bindSurface() {
    const surface = this.box;
    // The path, since a button in the cover may be gone by the time its click gets here
    const isPicture = (event) => !event.composedPath().some((node) => node.matches?.(".svp-ctl, .svp-glass, .svp-seek, .svp-player-cover, .svp-player-stats, .svp-layer, .mu-picker, .svp-mini-bar, .svp-end-item"));
    let hold = 0;
    let held = false;
    let touch = false;
    let tapped = 0;
    let timer = 0;
    this.cancelHold = () => clearTimeout(hold); // it became a drag
    const release = () => {
      clearTimeout(hold);
      hold = 0;
      if (!held) return;
      this.media.playbackRate = this.rate;
      this.box.classList.remove("is-fast");
      setTimeout(() => { held = false; });
    };
    surface.addEventListener("pointerdown", (event) => {
      if (event.button || !isPicture(event)) return;
      touch = event.pointerType === "touch";
      clearTimeout(hold);
      hold = setTimeout(() => {
        if (this.media.paused) return;
        held = true;
        this.media.playbackRate = 2;
        this.box.classList.add("is-fast");
        this.say(rateText(2), "fast-forward");
      }, 500);
    });
    for (const type of ["pointerup", "pointercancel", "pointerleave"]) surface.addEventListener(type, release);
    surface.addEventListener("contextmenu", (event) => { if (held) event.preventDefault(); });
    surface.addEventListener("click", (event) => {
      if (!isPicture(event) || held) return;
      if (!touch || !event.isTrusted) return this.toggle();
      const box = surface.getBoundingClientRect();
      const at = (event.clientX - box.left) / box.width;
      const now = event.timeStamp; // when it was tapped, however busy the page is
      if (now - tapped < 300) {
        clearTimeout(timer);
        if (at > 0.35 && at < 0.65) { tapped = 0; return this.toggle(); }
        tapped = now; // more taps skip further
        return this.skip(at < 0.5 ? -this.options.skip : this.options.skip);
      }
      tapped = now;
      timer = setTimeout(() => { if (this.box.classList.contains("is-idle")) this.wake(); else if (!this.media.paused) this.rest(0); }, 300);
    });
    surface.addEventListener("dblclick", (event) => { if (isPicture(event) && !touch) this.toggleFull(); });
  }
  bindSeek() {
    const { seek } = this;
    const scrub = this.scrub = createScrubber(() => this.media);
    const timeAt = (event) => {
      const box = this.seekParts.getBoundingClientRect();
      return clamp((event.clientX - box.left) / box.width, 0, 1) * this.duration;
    };
    let dragging = false;
    let resume = false;
    seek.addEventListener("pointerdown", (event) => {
      if (event.button || !this.duration) return;
      event.preventDefault();
      seek.focus({ preventScroll: true });
      seek.setPointerCapture(event.pointerId);
      dragging = true;
      resume = !this.media.paused;
      this.media.pause();
      seek.classList.add("is-dragging");
      scrub.move(timeAt(event));
      this.showPreview(timeAt(event));
      this.tick();
    });
    seek.addEventListener("pointermove", (event) => {
      if (!this.duration) return;
      if (dragging) { scrub.move(timeAt(event)); this.tick(); }
      this.showPreview(timeAt(event));
    });
    const end = () => {
      if (!dragging) return;
      dragging = false;
      seek.classList.remove("is-dragging");
      scrub.end();
      this.preview.hidden = true;
      if (resume) void this.play();
    };
    seek.addEventListener("pointerup", end);
    seek.addEventListener("pointercancel", end);
    seek.addEventListener("pointerleave", () => { if (!dragging) this.preview.hidden = true; });
    seek.addEventListener("click", (event) => { if (!event.isTrusted) this.skip(1); }); // a script's click has no place on the bar
  }
  showPreview(time) {
    const { preview } = this;
    const chapter = this.chapterAt(time);
    this.previewTime.textContent = clock(time);
    this.previewTitle.textContent = chapter?.title || "";
    this.previewTitle.hidden = !chapter;
    const board = this.board;
    this.previewFrame.hidden = !board;
    if (board) {
      const index = clamp(Math.floor(time / board.interval), 0, board.count - 1);
      const each = board.columns * board.rows;
      const [column, row] = [index % each % board.columns, Math.floor(index % each / board.columns)];
      const at = (place, all) => (all > 1 ? place / (all - 1) * 100 : 0);
      this.previewFrame.style.aspectRatio = `${board.width} / ${board.height}`;
      this.previewFrame.style.backgroundImage = `url("${board.sheets[Math.floor(index / each)]}")`;
      this.previewFrame.style.backgroundSize = `${board.columns * 100}% ${board.rows * 100}%`;
      this.previewFrame.style.backgroundPosition = `${at(column, board.columns)}% ${at(row, board.rows)}%`;
    }
    preview.hidden = false;
    const width = this.seek.clientWidth;
    const half = preview.offsetWidth / 2;
    preview.style.left = `${clamp(time / this.duration * width, half, Math.max(half, width - half))}px`;
  }

  /* ----------------------------------------------------------- loading */
  get duration() { return Number.isFinite(this.media.duration) && this.media.duration > 0 ? this.media.duration : Number(this.video?.durationSeconds) || 0; }
  /** `source` is a download’s, from svp-offline.js, or another file of this video ({ url, online }): `same` keeps the rest then. */
  async load({ video, source = null, startAt = 0, autoplay = true, same = false }) {
    this.unload(same);
    this.video = video;
    this.offline = Boolean(source && !source.online);
    this.debug();
    this.wanted = autoplay;
    const load = this.loading = new AbortController();
    this.heading.replaceChildren(own(video.title));
    this.chapters = (video.chapters || []).filter((chapter) => Number.isFinite(chapter.start) && chapter.title).sort((a, b) => a.start - b.start);
    this.live = video.kind === "live" && ["live", "starting"].includes(video.status) && !video.endedAt;
    this.box.classList.toggle("is-live", this.live);
    this.media.poster = safeMedia(video.thumbnail);
    this.drawParts();
    this.hideCover();
    void this.loadBoard(video, load.signal);
    void this.loadVr(video, load.signal);
    if (this.miniTitle) this.miniTitle.replaceChildren(own(video.title));
    this.media.dataset.svpHistoryVideo = video.id;
    // The video itself is there (/watch found it), so a missing file is the servers’ problem and worth another try
    const trouble = (error) => { if (!load.signal.aborted) { console.error("SuperVidPlayer could not play the video", error); this.fail(error.code || (error.status === 403 ? "private" : navigator.onLine === false ? "offline" : "fetch")); } };
    try {
      const all = this.live ? [] : source ? source.renditions || [] : onlineRenditions(video);
      const playable = window.MediaSource ? all.filter((item) => MediaSource.isTypeSupported(item.mime)) : [];
      if (this.live) {
        if (!window.MediaSource) throw Object.assign(new Error("format"), { code: "format" });
        this.stream = new LiveStream(this.media, { manifest: `/api/supervidplayer/live/manifest?${new URLSearchParams({ videoId: video.id })}` }, { onError: trouble, onState: () => this.sync() });
        await this.stream.start();
      } else if (playable.length) {
        this.stream = new SegmentStream(this.media, playable, { onError: trouble, onQuality: () => this.refresh() });
        const quality = playable.some((item) => item.height === this.options.quality) ? this.options.quality : "auto";
        await this.stream.start(quality, startAt);
      } else if (source?.url) {
        this.file = source.online ? null : source.url;
        this.media.src = source.url;
        if (startAt) this.media.addEventListener("loadedmetadata", () => { this.media.currentTime = startAt; }, { once: true, signal: load.signal });
      } else if (video.previewSrc) {
        this.media.src = video.previewSrc;
        if (startAt) this.media.addEventListener("loadedmetadata", () => { this.media.currentTime = startAt; }, { once: true, signal: load.signal });
      } else throw Object.assign(new Error("format"), { code: all.length ? "format" : "fetch" });
      if (load.signal.aborted) return;
      this.media.loop = this.options.loop || Boolean(this.again);
      this.applyRate();
      this.describeMedia();
      if (this.wanted) await this.play();
    } catch (error) { trouble(error); }
    this.sync();
  }
  /** Plays another file of the same video from the same point, or its own again with null. */
  swapSource(source) {
    const { video, media } = this;
    if (!video) return null;
    const playing = !media.paused;
    return this.load({ video, source, startAt: media.currentTime || 0, autoplay: playing, same: true });
  }
  unload(same = false) {
    this.loading?.abort();
    this.stream?.destroy();
    this.stream = null;
    this.vr?.destroy();
    this.vr = null;
    this.video = null;
    this.board = null;
    if (!same) {
      this.chapters = [];
      this.part = { a: null, b: null };
      this.captions.delay = 0;
      this.audio = 0;
      this.setTracks([]);
      this.setEnds([]);
      this.closePanels();
      this.seekMarks.replaceChildren();
    }
    this.scrub?.cancel();
    this.media.pause();
    if (!this.caster.connected) { // a device goes on to the next video
      this.media.removeAttribute("src");
      this.media.load();
    }
    if (this.file) URL.revokeObjectURL(this.file);
    this.file = null;
    this.ended = false;
    this.failed = false;
    this.sync();
  }
  destroy() {
    this.unload();
    clearInterval(this.statsTimer);
    clearTimeout(this.sleepTimer);
    this.life.abort();
    this.box.remove(); // wherever it is
    void this.sound?.context.close();
    if ("mediaSession" in navigator && !this.on.unseen) navigator.mediaSession.metadata = null;
    this.stage.replaceChildren();
  }
  async loadVr(video, signal) {
    if (!video.vr) return;
    try {
      const { layoutOf, openVr } = await import("./svp-vr.js");
      const layout = layoutOf(video);
      if (layout && !signal.aborted) this.vr = openVr(this, layout);
    } catch (error) {
      console.error("SuperVidPlayer could not open the 360° view", error);
      if (!signal.aborted) this.say(t("svpVrUnavailable"), "circle-alert");
    }
  }
  async loadBoard(video, signal) {
    if (video.board) return void (this.board = video.board); // a download’s
    const board = await storyboard(video, signal);
    if (board && !signal.aborted) this.board = board; // without it, the preview still says the time
  }
  describeMedia() {
    if (!("mediaSession" in navigator)) return;
    const { video } = this;
    navigator.mediaSession.metadata = new MediaMetadata({ title: video.title || "", artist: video.channelName || "", artwork: this.media.poster ? [{ src: this.media.poster }] : [] });
    const handlers = {
      play: () => this.play(), pause: () => this.media.pause(), previoustrack: () => this.on.previous?.(), nexttrack: () => this.on.next?.(),
      seekbackward: (event) => this.skip(-(event.seekOffset || this.options.skip)), seekforward: (event) => this.skip(event.seekOffset || this.options.skip), seekto: (event) => this.seekTo(event.seekTime),
    };
    for (const [action, act] of Object.entries(handlers)) try { navigator.mediaSession.setActionHandler(action, act); } catch { /* not in this browser */ }
  }

  /* ----------------------------------------------------------- playing */
  async play() {
    if (!this.video || this.failed) return;
    if (this.sound?.context.state === "suspended") void this.sound.context.resume();
    try { await this.media.play(); } catch (error) {
      if (error.name !== "NotAllowedError" && error.name !== "AbortError") console.error("SuperVidPlayer could not start the video", error);
    }
    this.sync(); // the browser may want a click first; the big button is there
  }
  toggle() {
    if (!this.video || this.failed) return;
    if (!this.cover.hidden && this.cover.dataset.kind !== "next") return;
    if (this.ended || !this.cover.hidden) { this.hideCover(); if (this.media.ended) this.media.currentTime = 0; return void this.play(); }
    if (this.media.paused) void this.play();
    else this.media.pause();
  }
  seekTo(time, play = false) {
    if (!this.video || !this.duration) return;
    this.hideCover();
    this.media.currentTime = clamp(time, 0, Math.max(0, this.duration - 0.05));
    this.tick();
    if (play) void this.play();
  }
  skip(seconds) {
    if (!this.duration || this.live) return;
    this.seekTo(this.media.currentTime + seconds);
    const forward = seconds > 0;
    const node = this.skips[Number(forward)];
    const total = this.skipped && this.skipped.forward === forward && performance.now() - this.skipped.at < 800 ? this.skipped.total + Math.abs(seconds) : Math.abs(seconds);
    this.skipped = { forward, total, at: performance.now() };
    node.lastChild.textContent = amount(total, "second");
    node.classList.remove("is-on");
    void node.offsetWidth; // starts the animation again
    node.classList.add("is-on");
    clearTimeout(node.timer);
    node.timer = setTimeout(() => node.classList.remove("is-on"), 800);
  }
  setRate(value) {
    const rate = Math.round(clamp(value, MIN_RATE, MAX_RATE) * 100) / 100;
    const before = this.rate;
    this.rate = rate;
    if (!this.applyRate()) {
      this.rate = before;
      this.applyRate();
      this.say(t("playerSpeedUnsupported", { rate: rateText(rate) }), "gauge");
    }
    this.on.rate?.(this.rate);
    this.sync();
    this.refresh();
  }
  applyRate() {
    const { media } = this;
    media.preservesPitch = this.options.pitch;
    try {
      media.defaultPlaybackRate = this.rate; // a new video starts with it
      const before = media.playbackRate;
      media.playbackRate = this.rate;
      // Chrome can freeze going from very slow to very fast, until it seeks
      if (before < 1 && this.rate > 2 && media.readyState && !this.live) media.currentTime = media.currentTime;
      return true;
    } catch { return false; }
  }
  setVolume(value, muted = false, quiet = false) {
    const volume = Math.round(clamp(value, 0, 1) * 100) / 100;
    this.save({ volume, muted });
    this.media.volume = volume;
    this.media.muted = muted;
    const shown = muted ? 0 : volume;
    this.volume.value = String(shown);
    this.volume.style.setProperty("--p", `${shown * 100}%`);
    this.volume.setAttribute("aria-valuetext", percent(shown));
    setIcon(this.buttons.mute, !shown ? "volume-x" : shown < 0.5 ? "volume-1" : "volume-2");
    name(this.buttons.mute, t(shown ? "playerMute" : "playerUnmute"));
    if (!quiet) this.wake();
  }
  finished() {
    this.ended = true;
    this.sync();
    this.on.ended?.();
    if (this.sleep?.end) { this.setSleep(null); return this.say(t("svpPxSleepPaused"), "moon"); }
    const next = this.upNext;
    if (!this.options.autoplay || !next || this.part.b !== null) return;
    if (document.hidden) return this.on.next?.(); // timers are slow in the background
    const go = textButton("mx-btn mx-btn-filled", "play", t("svpPlPlayNow"));
    const cancel = el("button", "mx-btn", t("svpCancel"));
    cancel.type = "button";
    const ring = el("span", "svp-next-ring");
    const left = el("p", "", "");
    this.show("next", [el("p", "svp-next-label", t("svpWatchUpNext")), next.picture(), el("h2", "", own(next.title)), el("div", "svp-next-count", [ring, left]), el("div", "svp-cover-actions", [cancel, go])]);
    let seconds = 6;
    const count = () => {
      seconds--;
      if (seconds <= 0) { this.hideCover(); return this.on.next?.(); }
      left.textContent = t("svpPlNextIn", { time: amount(seconds, "second", "long") });
    };
    count();
    this.coverTimer = setInterval(count, 1000);
    go.addEventListener("click", () => { this.hideCover(); this.on.next?.(); });
    cancel.addEventListener("click", () => { this.hideCover(); this.sync(); this.buttons.play.focus({ preventScroll: true }); });
  }

  /* ----------------------------------------------------------- what covers the video */
  /** Something in place of the controls, such as an error or a countdown. */
  show(kind, children, act) {
    clearInterval(this.coverTimer);
    this.cover.dataset.kind = kind;
    this.cover.replaceChildren(el("div", "svp-cover-box", children));
    this.cover.hidden = false;
    this.box.classList.add("is-covered");
    ui.enhance(this.cover);
    act?.();
    this.sync();
  }
  hideCover() {
    clearInterval(this.coverTimer);
    if (this.cover.hidden) return;
    this.cover.hidden = true;
    this.cover.replaceChildren();
    this.box.classList.remove("is-covered");
    this.failed = false;
    this.sync();
  }
  /** Says the video can't play, and why. `actions` replaces Retry. */
  fail(code, actions) {
    const [key, again] = REASONS[code] || REASONS.fetch;
    this.failed = true;
    this.media.pause();
    const mark = el("span", "mx-shape mx-shape-cookie", ui.icon(code === "offline" || again ? "cloud-off" : ICONS[code] || "circle-alert"));
    mark.setAttribute("aria-hidden", "true");
    const buttons = actions || [];
    if (!actions && again) {
      const retry = textButton("mx-btn mx-btn-filled", "refresh-cw", t("svpRetry"));
      retry.dataset.svpRetry = ""; // svp-pages.js presses it when requests work again
      retry.addEventListener("click", () => this.on.retry?.(this.media.currentTime || 0));
      buttons.push(retry);
    }
    if (!actions && code === "offline" && window.SVPPages.page() !== "embed") { // what does play without a connection
      const downloads = textButton("mx-btn", "download", t("downloads"));
      downloads.addEventListener("click", () => { window.SVPPages.go(window.SVPPages.downloads()); scrollTo({ top: 0, behavior: "instant" }); });
      buttons.push(downloads);
    }
    const [title, reason] = code === "unsafe_video" ? hiddenBySafeVideo() : [code === "safevideo_unknown" ? "svpSafeHiddenTitle" : "playerFailed", key];
    const box = [mark, el("h2", "", t(title)), el("p", "", t(reason)), buttons.length ? el("div", "svp-cover-actions", buttons) : null];
    this.show("error", box);
    this.failed = true;
    this.cover.firstChild.setAttribute("role", "alert");
    this.sync();
  }

  /* ----------------------------------------------------------- drawing */
  sync() {
    const { media, buttons } = this;
    const waiting = Boolean(this.video) && !this.failed && this.cover.hidden && !media.ended && (media.seeking || media.readyState < 3) && (!media.paused || media.readyState < 2);
    this.ended = media.ended;
    this.box.classList.toggle("is-waiting", waiting);
    this.box.classList.toggle("is-paused", media.paused);
    const icon = this.ended ? "rotate-ccw" : media.paused ? "play" : "pause";
    const label = t(this.ended ? "svpPlReplay" : media.paused ? "playerPlay" : "playerPause");
    for (const button of [buttons.play, buttons.big]) { setIcon(button, icon); name(button, label); }
    buttons.next.hidden = !this.on.canNext?.();
    buttons.previous.hidden = !this.on.canPrevious?.();
    buttons.cast.hidden = !this.video || this.offline || !this.caster.ready;
    buttons.cast.setAttribute("aria-pressed", String(this.caster.connected));
    name(buttons.cast, this.caster.label);
    buttons.captions.hidden = !this.tracks.length;
    buttons.captions.setAttribute("aria-pressed", String(Boolean(this.track)));
    const speed = rateText(this.rate);
    wordsOf(buttons.speed).textContent = speed;
    name(buttons.speed, `${t("playerSpeed")}: ${speed}`);
    const inPip = this.mini || document.pictureInPictureElement === media;
    setIcon(buttons.pip, inPip ? "picture-in-picture" : "picture-in-picture-2");
    name(buttons.pip, t(inPip ? "playerExitPip" : "playerPip"));
    const full = this.isFull();
    this.box.classList.toggle("is-full", full);
    setIcon(buttons.full, full ? "minimize" : "maximize");
    name(buttons.full, t(full ? "playerExitFullscreen" : "playerFullscreen"));
    const { theater } = this.options;
    setIcon(buttons.theater, theater ? "square" : "rectangle-horizontal");
    name(buttons.theater, t(theater ? "playerExitTheater" : "playerTheater"));
    if ("mediaSession" in navigator) navigator.mediaSession.playbackState = !this.video ? "none" : media.paused ? "paused" : "playing";
    this.tick();
    this.draw();
    if (media.paused) this.box.classList.remove("is-idle");
    else this.rest();
  }
  // The seek bar is one piece for each chapter
  drawParts() {
    const { duration } = this;
    const starts = this.chapters.map((chapter) => chapter.start).filter((start) => start > 0 && start < duration);
    const edges = [0, ...new Set(starts), duration || 1];
    this.pieces = edges.slice(0, -1).map((from, index) => {
      const node = el("span", "svp-seek-part", [el("span", "is-buffered"), el("span", "is-played")]);
      const to = edges[index + 1];
      node.style.flexGrow = String(to - from);
      return { from, to, node };
    });
    this.partsFor = duration;
    this.seekParts.replaceChildren(...this.pieces.map(({ node }) => node));
  }
  drawMarks() {
    const { duration, part } = this;
    this.seekMarks.replaceChildren(...["a", "b"].filter((side) => part[side] !== null && duration).map((side) => {
      const node = el("span", "", side.toUpperCase());
      node.style.left = `${part[side] / duration * 100}%`;
      return node;
    }));
  }
  chapterAt(time) { return this.chapters?.findLast((chapter) => chapter.start <= time + 0.01); }
  tick() {
    const { media, duration } = this;
    if (this.partsFor !== duration) this.drawParts();
    const time = this.scrub?.time ?? media.currentTime;
    const { a, b } = this.part;
    if (a !== null && b !== null && !media.paused && (time >= b || time < a - 0.5)) media.currentTime = a;
    let buffered = 0;
    for (let index = 0; index < media.buffered.length; index++) if (media.buffered.start(index) <= time + 0.3) buffered = media.buffered.end(index);
    for (const { from, to, node } of this.pieces || []) {
      node.children[0].style.scale = `${clamp((buffered - from) / (to - from), 0, 1)} 1`;
      node.children[1].style.scale = `${clamp((time - from) / (to - from), 0, 1)} 1`;
    }
    this.seekThumb.style.left = `${duration ? clamp(time / duration, 0, 1) * 100 : 0}%`;
    this.seek.setAttribute("aria-valuemax", String(Math.round(duration)));
    this.seek.setAttribute("aria-valuenow", String(Math.round(time)));
    this.seek.setAttribute("aria-valuetext", t("playerTimeOf", { current: clock(time), duration: clock(duration) }));
    const chapter = this.chapterAt(time);
    const box = this.buttons.chapter.closest(".svp-glass");
    box.hidden = !chapter;
    if (chapter && wordsOf(this.buttons.chapter).textContent !== chapter.title) {
      wordsOf(this.buttons.chapter).textContent = chapter.title;
      name(this.buttons.chapter, `${t("watchChapters")}: ${chapter.title}`);
    }
    this.drawEnds(time);
    this.drawTime(time);
  }
  /** End screens: [{ id, start, end, ... }], and what makes one. */
  setEnds(items, make) {
    this.endItems = items.map((item) => ({ item, make }));
    this.endsShown = "";
    this.ends.replaceChildren();
    this.ends.hidden = true;
    if (items.length) this.tick();
  }
  drawEnds(time) {
    const { duration } = this;
    const now = (this.endItems || []).filter(({ item }) => duration && time >= (Number.isFinite(item.start) ? item.start : duration - 20) && time <= (Number.isFinite(item.end) ? item.end : Infinity));
    const sign = now.map(({ item }) => item.id).join();
    if (sign === this.endsShown) return;
    this.endsShown = sign;
    this.ends.replaceChildren(...now.map((one) => (one.node ||= one.make(one.item))).filter(Boolean)); // the same one comes back
    this.ends.hidden = !this.ends.childElementCount;
    ui.enhance(this.ends);
  }
  drawTime(time = this.media.currentTime) {
    const { duration, options, buttons } = this;
    const left = `−${clock(Math.max(0, duration - time))}`;
    const text = options.left ? `${left} / ${clock(duration)}` : `${clock(time)} / ${clock(duration)}`;
    const words = wordsOf(buttons.time);
    if (words.textContent === text) return;
    words.textContent = text;
    name(buttons.time, options.left ? t("playerTimeRemaining", { time: clock(Math.max(0, duration - time)) }) : t("playerTimeElapsed", { time: clock(time) }));
  }
  // Follows the video smoothly while it plays, and colors the glow behind it
  draw() {
    cancelAnimationFrame(this.frame);
    if (this.media.paused || document.hidden || !this.stage.isConnected) { this.paintGlow(); return; }
    let painted = 0;
    const step = (now) => {
      if (this.media.paused || document.hidden) return;
      if (now - painted > 160) { painted = now; this.paintGlow(); }
      if (!this.box.classList.contains("is-idle") || this.part.b !== null) this.tick();
      this.frame = requestAnimationFrame(step);
    };
    this.frame = requestAnimationFrame(step);
  }
  paintGlow() {
    const on = this.options.glow && !this.isFull() && !this.mini;
    this.glow.hidden = !on;
    if (!on || this.media.readyState < 2) return;
    try {
      const paint = this.glow.getContext("2d", { alpha: false });
      paint.globalAlpha = calm() ? 0.05 : 0.35; // eases from one color to the next
      paint.drawImage(this.media, 0, 0, 32, 18);
    } catch { /* no frame yet */ }
  }
  wake() {
    this.box.classList.remove("is-idle");
    this.rest();
  }
  rest(wait = 2800) {
    clearTimeout(this.restTimer);
    if (this.media.paused) return;
    this.restTimer = setTimeout(() => {
      const using = this.seek.classList.contains("is-dragging") || this.panels.size || this.box.querySelector(".svp-ctl:focus-visible, .svp-volume:active");
      if (this.media.paused || using) return this.rest();
      this.box.classList.add("is-idle");
      this.preview.hidden = true;
    }, wait);
  }
  /** A short message over the video. Toasts can't be seen in full screen. */
  say(text, icon) {
    this.message.replaceChildren(icon ? ui.icon(icon) : "", el("span", "", text));
    this.message.classList.add("is-on");
    clearTimeout(this.sayTimer);
    this.sayTimer = setTimeout(() => this.message.classList.remove("is-on"), 1600);
  }

  /* ----------------------------------------------------------- captions */
  setTracks(tracks) {
    this.tracks = tracks;
    const { language } = this.options;
    const show = tracks.length && wantsCaptions();
    this.track = show ? tracks.find((track) => track.language === language) || tracks.find((track) => track.language?.split("-")[0] === ui.locale.split("-")[0]) || tracks[0] : null;
    this.captions.setTrack(this.track);
    this.translator?.arrived();
    this.sync();
    this.refresh();
  }
  /** Shows these without changing the language someone chose. */
  showTrack(track) {
    this.track = track;
    this.save({ captions: true });
    this.captions.setTrack(track);
    this.sync();
    this.refresh();
  }
  chooseTrack(track) {
    if (track?.translated) return this.showTrack(track);
    this.translator.picked(track);
    this.track = track;
    this.save({ captions: Boolean(track), ...(track && { language: track.language }) });
    this.captions.setTrack(this.track);
    this.sync();
    this.refresh();
  }
  toggleCaptions() {
    if (!this.tracks.length) return;
    const { language } = this.options;
    this.chooseTrack(this.track ? null : this.translator.track || this.tracks.find((track) => track.language === language) || this.tracks[0]);
    this.say(this.track ? `${t("playerCaptions")}: ${trackName(this.track)}` : `${t("playerCaptions")}: ${t("playerCaptionsOff")}`, this.track ? "captions" : "captions-off");
  }
  /** The video’s audio tracks: the first is in the video itself, the others are files of their own. */
  get audioTracks() { return this.offline || this.live ? [] : (this.video?.audioTracks || []).filter((track, index) => !index || safeMedia(track.src)); }
  setAudio(index) {
    const track = this.audioTracks[index];
    if (!track || index === this.audio) return;
    this.audio = index;
    void this.swapSource(index ? { url: track.src, online: true } : null);
    this.refresh();
  }
  audioName(track, index) {
    const words = track.title || (track.language && !/^(und|zxx)$/i.test(track.language) ? languageName(track.language) : "") || t("playerAudioTrackNumber", { n: number(index + 1) });
    return index ? words : `${words} · ${t("playerAudioDefault")}`;
  }

  /* How they look: the same style as the current SuperVidPlayer, kept with the account or in this browser */
  get captionStyle() { return this.styling || settings.captionStyle(settings.get().captions); }
  styleCaptions() {
    applyStyle(this.captionBox, this.captionStyle);
    this.captions.refresh(); // automatic captions break their lines by size, spacing and width
    this.fitCaptions();
    for (const layer of this.panels) layer.demo?.paint();
  }
  /** The preview at the top of the caption style pages. */
  buildDemo() {
    const canvas = el("canvas");
    canvas.width = 640;
    const layer = el("div", "svp-cap-layer");
    layer.dir = "ltr";
    const box = el("div", "svp-cap-demo", [canvas, layer]);
    box.setAttribute("role", "img");
    box.setAttribute("aria-label", t("svpCapPreview"));
    const captions = new CaptionRenderer(layer, STILL);
    captions.onRender = () => this.fitCaptions(undefined, undefined, layer, box);
    const picture = () => {
      const { media } = this;
      if (box.hidden || !box.offsetWidth || media.readyState < 2 || !media.videoWidth) return;
      canvas.height = Math.round(640 * box.offsetHeight / box.offsetWidth);
      const scale = Math.max(640 / media.videoWidth, canvas.height / media.videoHeight);
      const [width, height] = [media.videoWidth * scale, media.videoHeight * scale];
      const context = canvas.getContext("2d");
      context.filter = this.filter || "none";
      context.drawImage(media, (640 - width) / 2, (canvas.height - height) / 2, width, height);
    };
    const paint = () => {
      if (box.hidden) return;
      const auto = this.captions.progressive();
      const text = t("svpCapSample");
      applyStyle(layer, this.captionStyle);
      captions.setTrack({ language: ui.locale, renderMode: auto ? "progressive" : "instant", cues: [{ start: 0, end: 1, text, words: [{ start: 0, end: 1, text }] }] });
      picture();
    };
    const timer = setInterval(picture, 200);
    return { box, paint, stop: () => clearInterval(timer) };
  }
  /** Shows it right away, and saves it once it stops changing. */
  setCaptionStyle(changes, whole = false) {
    this.styling = settings.captionStyle(whole ? changes : { ...this.captionStyle, preset: "custom", ...changes });
    this.styleCaptions();
    clearTimeout(this.styleTimer);
    this.styleTimer = setTimeout(() => void this.saveCaptionStyle(), 350);
  }
  async saveCaptionStyle() {
    clearTimeout(this.styleTimer);
    const style = this.styling;
    if (!style) return;
    const saving = this.saveStyle({ captions: style });
    this.styling = null; // SVPSettings has it from here
    await saving;
  }
  async saveStyle(changes) {
    try {
      for (const [name, value] of Object.entries(changes)) await settings.save(name, value);
      return true;
    } catch (error) {
      console.error("SuperVidPlayer could not save the caption style", error);
      this.say(t("errCaptionPrefs"), "circle-alert");
      return false;
    }
  }
  /** Keeps captions inside the video: a spot that would push them past an edge is pulled back. Returns the spot used. */
  fitCaptions(x = this.captionStyle.offsetX, y = this.captionStyle.offsetY, layer = this.captionBox, holder = this.box) {
    const move = () => { layer.style.setProperty("--svp-cap-dx", `${x}%`); layer.style.setProperty("--svp-cap-dy", `${y}%`); };
    move();
    const boxes = layer.hidden ? [] : [...layer.querySelectorAll(".svp-cap-box")].map((node) => node.getBoundingClientRect()).filter((rect) => rect.width);
    if (!boxes.length || !layer.offsetWidth || !layer.offsetHeight) return [x, y];
    const frame = holder.getBoundingClientRect();
    const all = (side, pick) => pick(...boxes.map((rect) => rect[side]));
    const push = (low, high, from, to) => (low < from || high - low > to - from ? from - low : high > to ? to - high : 0);
    const [right, down] = [push(all("left", Math.min), all("right", Math.max), frame.left, frame.right), push(all("top", Math.min), all("bottom", Math.max), frame.top, frame.bottom)];
    if (Math.abs(right) < 0.5 && Math.abs(down) < 0.5) return [x, y];
    x = Math.round((x + right / layer.offsetWidth * 100) * 10) / 10;
    y = Math.round((y + down / layer.offsetHeight * 100) * 10) / 10;
    move();
    return [x, y];
  }
  // Captions can be dragged anywhere on the video. A double click puts them back.
  bindCaptions() {
    const layer = this.captionBox;
    const limit = (value) => clamp(Math.round(value * 10) / 10, -40, 40);
    let drag = null;
    let dropped = 0;
    layer.addEventListener("pointerdown", (event) => {
      if (event.button || drag || !event.target.closest(".svp-cap-box")) return;
      const shown = (name) => parseFloat(layer.style.getPropertyValue(name)) || 0;
      drag = { id: event.pointerId, x: event.clientX, y: event.clientY, from: [shown("--svp-cap-dx"), shown("--svp-cap-dy")], at: null };
      const life = new AbortController();
      const options = { signal: life.signal };
      addEventListener("pointermove", (move) => {
        if (move.pointerId !== drag.id) return;
        const [right, down] = [move.clientX - drag.x, move.clientY - drag.y];
        if (!drag.at && Math.hypot(right, down) < 6) return;
        this.cancelHold();
        layer.classList.add("is-dragging");
        drag.at = this.fitCaptions(limit(drag.from[0] + right / layer.offsetWidth * 100), limit(drag.from[1] + down / layer.offsetHeight * 100));
      }, options);
      const end = (up) => {
        if (up.pointerId !== drag.id) return;
        life.abort();
        layer.classList.remove("is-dragging");
        const { at } = drag;
        drag = null;
        if (!at) return;
        dropped = performance.now();
        this.setCaptionStyle({ offsetX: limit(at[0]), offsetY: limit(at[1]) });
        this.refresh();
      };
      addEventListener("pointerup", end, options);
      addEventListener("pointercancel", end, options);
    });
    // Moving them isn't a click, which would pause
    this.box.addEventListener("click", (event) => { if (performance.now() - dropped < 400) event.stopPropagation(); }, { capture: true, signal: this.life.signal });
    layer.addEventListener("dblclick", (event) => {
      if (!event.target.closest(".svp-cap-box")) return;
      event.stopPropagation();
      this.setCaptionStyle({ offsetX: 0, offsetY: 0 });
      this.refresh();
    });
  }

  /* ----------------------------------------------------------- picture and sound */
  applyPicture() {
    const { brightness, contrast, saturation, warmth, zoom, mirror, fit } = this.options;
    const { style } = this.media;
    const filters = [[brightness, "brightness"], [contrast, "contrast"], [saturation, "saturate"]].filter(([value]) => value !== 1).map(([value, filter]) => `${filter}(${value})`);
    if (warmth) filters.push(warmth > 0 ? `sepia(${warmth * 0.6})` : `hue-rotate(${warmth * -18}deg)`);
    this.filter = filters.join(" ");
    style.filter = this.filter;
    style.scale = zoom === 1 && !mirror ? "" : `${mirror ? -zoom : zoom} ${zoom}`;
    style.objectFit = fit;
    if (this.vr) Object.assign(this.vr.canvas.style, { filter: style.filter, scale: style.scale });
  }
  applySound() {
    const { options } = this;
    if (!this.sound) {
      if (SOUND.every((key) => options[key] === DEFAULTS[key])) return;
      try {
        const context = new AudioContext();
        const source = context.createMediaElementSource(this.media);
        const bass = new BiquadFilterNode(context, { type: "lowshelf", frequency: 180 });
        const treble = new BiquadFilterNode(context, { type: "highshelf", frequency: 3500 });
        const even = new DynamicsCompressorNode(context, { threshold: -34, knee: 24, ratio: 6, attack: 0.004, release: 0.25 });
        this.sound = { context, source, bass, treble, even, boost: new GainNode(context), mono: new GainNode(context) };
      } catch (error) {
        console.error("SuperVidPlayer could not change the sound", error);
        return this.say(t("svpPxBoostUnavailable"), "volume-x");
      }
    }
    const { context, source, bass, treble, even, boost, mono } = this.sound;
    bass.gain.value = options.bass;
    treble.gain.value = options.treble;
    boost.gain.value = options.boost;
    mono.channelCount = options.mono ? 1 : 2;
    mono.channelCountMode = options.mono ? "explicit" : "max";
    for (const node of [source, bass, treble, even, boost, mono]) node.disconnect();
    const chain = [source, bass, treble, ...(options.even ? [even] : []), boost, mono, context.destination];
    chain.reduce((from, to) => from.connect(to));
    if (context.state === "suspended") void context.resume();
  }

  /* ----------------------------------------------------------- windows */
  isFull() { return document.fullscreenElement === this.box || this.box.classList.contains("is-page-full"); }
  async toggleFull() {
    this.closePanels();
    if (this.box.classList.contains("is-page-full")) {
      this.box.classList.remove("is-page-full");
      if (this.box.popover) { this.box.hidePopover(); this.box.popover = null; }
      return this.sync();
    }
    if (document.fullscreenElement) return void document.exitFullscreen();
    try {
      if (pageFullOnly || !this.box.requestFullscreen) throw new Error("no full screen");
      await this.box.requestFullscreen({ navigationUI: "hide" });
      if (this.media.videoWidth > this.media.videoHeight) await screen.orientation?.lock?.("landscape").catch(() => {}); // phones
    } catch {
      if (document.fullscreenElement) return;
      if (this.media.webkitEnterFullscreen && !pageFullOnly) return this.media.webkitEnterFullscreen(); // iPhone
      this.box.classList.add("is-page-full");
      if (this.box.showPopover) { this.box.popover = "manual"; this.box.showPopover(); }
      this.sync();
    }
  }
  async leaveFull() { if (this.isFull()) await this.toggleFull(); }
  /* The miniplayer: a small player in the corner that stays while someone browses. It can be moved and resized. */
  togglePip() {
    if (document.pictureInPictureElement === this.media) return void document.exitPictureInPicture().catch(() => {});
    void this.setMini(!this.mini);
  }
  /** `keep` leaves the video playing when its page isn't open. */
  async setMini(on, keep = false) {
    if (Boolean(this.mini) === on || on && !this.video) return;
    if (on) { this.closePanels(); await this.leaveFull(); }
    else this.closePanels();
    this.mini = on;
    if (!this.miniBar) this.buildMini();
    const playing = !this.media.paused;
    const { box, stage } = this;
    const focused = box.contains(document.activeElement);
    const into = on ? document.body : stage;
    // Moving a playing video stops it in some browsers
    if (into.moveBefore) into.moveBefore(box, null);
    else into.append(box);
    box.classList.toggle("is-mini", on);
    this.miniBar.hidden = !on;
    this.away.hidden = !on;
    const open = Boolean(stage.offsetWidth); // its page
    if (!on && !open && !keep) this.media.pause();
    else if (playing && this.media.paused) void this.play();
    if (on) this.placeMini();
    if (focused || on) (on ? this.miniBar.querySelector("button") : this.buttons.settings).focus({ preventScroll: true });
    this.sync();
    this.wake();
    this.styleCaptions();
    this.on.mini?.(on);
  }
  buildMini() {
    const button = (icon, key, act) => { const node = iconButton(icon, t(key)); if (act) node.addEventListener("click", act); return node; };
    const move = button("grip-horizontal", "miniMove");
    const size = button("move-diagonal-2", "miniResize");
    this.miniTitle = el("button", "svp-mini-title", own(this.video?.title));
    this.miniTitle.type = "button";
    const back = () => { if (this.stage.offsetWidth) void this.setMini(false); else this.on.back?.(); };
    this.miniTitle.addEventListener("click", back);
    this.miniBar = el("div", "svp-glass svp-mini-bar", [move, this.miniTitle, size, button("maximize-2", "playerExitPip", back), button("x", "close", () => void this.setMini(false))]);
    this.box.append(this.miniBar);
    this.bindMini(move, false);
    this.bindMini(size, true);
    // Where the video was
    const here = textButton("mx-btn", "maximize-2", t("playerExitPip"));
    here.addEventListener("click", () => void this.setMini(false));
    this.away = el("div", "svp-player-away liquid-glass", [ui.icon("picture-in-picture-2"), here]);
    this.stage.append(this.away);
    ui.enhance(this.stage);
  }
  placeMini({ left, top, width } = this.miniSpot || {}) {
    const edge = 12;
    const widest = Math.max(1, Math.min(innerWidth - 2 * edge, (innerHeight - 2 * edge) * 16 / 9));
    width = clamp(width || 420, Math.min(260, widest), widest);
    const height = width * 9 / 16;
    left = clamp(left ?? (document.documentElement.dir === "rtl" ? edge : Infinity), edge, Math.max(edge, innerWidth - width - edge));
    top = clamp(top ?? Infinity, edge, Math.max(edge, innerHeight - height - edge));
    this.miniSpot = { left, top, width };
    for (const [name, value] of Object.entries(this.miniSpot)) this.box.style.setProperty(`--svp-mini-${name}`, `${value}px`);
  }
  bindMini(handle, resize) {
    handle.addEventListener("pointerdown", (event) => {
      if (event.button) return;
      handle.setPointerCapture(event.pointerId);
      const from = { ...this.miniSpot };
      const drag = (move) => {
        const [right, down] = [move.clientX - event.clientX, move.clientY - event.clientY];
        // The corner across from the handle stays where it is
        if (!resize) return this.placeMini({ left: from.left + right, top: from.top + down, width: from.width });
        const width = from.width + (Math.abs(right) >= Math.abs(down) ? right : down * 16 / 9);
        this.placeMini({ ...from, width });
      };
      handle.addEventListener("pointermove", drag);
      handle.addEventListener("lostpointercapture", () => handle.removeEventListener("pointermove", drag), { once: true });
    });
    handle.addEventListener("keydown", (event) => {
      const by = { ArrowLeft: [-16, 0], ArrowRight: [16, 0], ArrowUp: [0, -16], ArrowDown: [0, 16] }[event.key];
      if (!by) return;
      event.preventDefault();
      event.stopPropagation();
      const { left, top, width } = this.miniSpot;
      this.placeMini(resize ? { left, top, width: width + (by[0] || by[1]) } : { left: left + by[0], top: top + by[1], width });
    });
  }
  /** The browser's own picture-in-picture, outside the page. */
  async nativePip() {
    const { media } = this;
    try {
      if (document.pictureInPictureElement === media) await document.exitPictureInPicture();
      else if (document.pictureInPictureEnabled) await media.requestPictureInPicture();
      else if (media.webkitSupportsPresentationMode?.("picture-in-picture")) media.webkitSetPresentationMode(media.webkitPresentationMode === "picture-in-picture" ? "inline" : "picture-in-picture"); // iPhone
      else throw new Error("no picture-in-picture");
    } catch (error) {
      console.error("SuperVidPlayer could not open the browser’s picture-in-picture", error);
      this.say(t("nativePipUnavailable"), "picture-in-picture-2");
    }
  }
  setTheater(on) {
    this.save({ theater: on });
    this.on.theater?.(on);
    this.sync();
  }
  setPart(side) {
    const { part, media } = this;
    if (!side) {
      this.part = { a: null, b: null };
      this.say(t("svpPxAbCleared"), "repeat");
    } else {
      part[side] = media.currentTime;
      if (part.a !== null && part.b !== null && part.b - part.a < 0.2) part[side === "a" ? "b" : "a"] = null;
      if (part.a === null && part.b !== null) part.a = 0;
      this.say(part.b === null ? t("svpPxAbStartSet", { time: clock(part.a) }) : t("svpPxAbEndSet", { start: clock(part.a), end: clock(part.b) }), "repeat");
    }
    this.drawMarks();
    this.refresh();
  }
  /** `minutes`, "end" for the end of the video, or null. */
  setSleep(minutes) {
    clearTimeout(this.sleepTimer);
    this.sleep = !minutes ? null : minutes === "end" ? { end: true, value: "end" } : { at: Date.now() + minutes * 60000, value: String(minutes) };
    if (this.sleep?.at) this.sleepTimer = setTimeout(() => this.fallAsleep(), minutes * 60000);
    this.refresh();
  }
  async fallAsleep() {
    const { volume } = this.media;
    for (let step = 20; step > 0 && !this.media.paused; step--) { // fades out
      this.media.volume = volume * step / 20;
      await new Promise((next) => setTimeout(next, 150));
    }
    this.media.pause();
    this.media.volume = volume;
    this.setSleep(null);
    this.say(t("svpPxSleepPaused"), "moon");
  }
  saveFrame() {
    const { media } = this;
    try {
      const canvas = el("canvas");
      const source = this.vr?.canvas || media; // a 360° video as it's seen
      [canvas.width, canvas.height] = this.vr ? [source.width, source.height] : [media.videoWidth, media.videoHeight];
      const paint = canvas.getContext("2d");
      if (this.filter) paint.filter = this.filter;
      this.vr?.paint();
      if (this.options.mirror) { paint.translate(canvas.width, 0); paint.scale(-1, 1); }
      paint.drawImage(source, 0, 0);
      canvas.toBlob((blob) => {
        if (!blob) return this.say(t("svpPxScreenshotFailed"), "camera-off");
        const link = el("a");
        link.href = URL.createObjectURL(blob);
        link.download = `${(this.video.title || "SuperVidPlayer").replace(/[\\/:*?"<>|]+/g, " ").trim()} ${clock(media.currentTime).replaceAll(":", ".")}.png`;
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 10000);
        this.say(t("svpPxScreenshotSaved"), "camera");
      }, "image/png");
    } catch (error) {
      console.error("SuperVidPlayer could not save the picture", error);
      this.say(t("svpPxScreenshotFailed"), "camera-off");
    }
  }
  toggleStats() {
    this.stats.hidden = !this.stats.hidden;
    clearInterval(this.statsTimer);
    if (this.stats.hidden) return;
    const close = iconButton("x", t("close"));
    close.addEventListener("click", () => this.toggleStats());
    const list = el("dl");
    this.stats.replaceChildren(el("div", "svp-stats-head", [el("span", "", t("svpPxStats")), close]), list);
    let last = null;
    const draw = () => {
      const { media, stream } = this;
      const quality = media.getVideoPlaybackQuality?.();
      let ahead = 0;
      for (let index = 0; index < media.buffered.length; index++) if (media.buffered.start(index) <= media.currentTime + 0.3) ahead = media.buffered.end(index) - media.currentTime;
      const now = performance.now();
      const fps = last && quality ? Math.max(0, (quality.totalVideoFrames - last.frames) / (now - last.now) * 1000) : 0;
      last = quality ? { frames: quality.totalVideoFrames, now } : null;
      const none = t("svpPxStatsUnknown");
      const facts = [
        ["svpPxStatsVideoId", this.video?.id],
        ["svpPxStatsResolution", media.videoWidth ? `${media.videoWidth} × ${media.videoHeight}` : none],
        ["svpPxStatsViewport", `${this.box.clientWidth} × ${this.box.clientHeight} (${number(devicePixelRatio, 2)}×)`],
        ["playerQuality", stream?.current?.label || t("playerQualityOriginal")],
        ["svpPxStatsCodec", stream?.current?.mime?.match(/codecs="?([^"]+)/)?.[1] || none],
        ["svpPxStatsConnection", stream?.bandwidth ? t("svpPxStatsMbps", { n: number(stream.bandwidth / 1e6, 1) }) : none],
        ["svpPxStatsBuffer", amount(Math.max(0, ahead), "second")],
        ["svpPxStatsFps", fps ? number(fps) : none],
        ["svpPxStatsFrames", quality ? t("svpPxStatsDroppedOf", { dropped: number(quality.droppedVideoFrames), total: number(quality.totalVideoFrames) }) : none],
        ["playerSpeed", rateText(media.playbackRate)],
      ];
      list.replaceChildren(...facts.flatMap(([key, value]) => [el("dt", "", t(key)), el("dd", "", own(value))]));
    };
    draw();
    this.statsTimer = setInterval(draw, 1000);
  }

  /** Debug mode: the statistics show by themselves. */
  debug() {
    const on = settings.get().advanced.debugVideo;
    if (on !== this.debugging && (this.debugging || on) && this.stats.hidden === on) this.toggleStats();
    this.debugging = on;
  }

  /* ----------------------------------------------------------- keyboard */
  key(event) {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || !this.video || !this.box.offsetWidth) return;
    const { target } = event;
    if (this.mini && !this.stage.offsetWidth && !this.box.contains(target)) return; // on another page, keys are for that page
    const inside = this.box.contains(target) || this.isFull();
    if (target.closest?.("[role=tablist]") && (event.key.startsWith("Arrow") || ["Home", "End"].includes(event.key))) return; // moves between the tabs
    if (target.closest?.("input:not(.svp-volume), textarea, [contenteditable], [role=menu], .svp-layer, .mu-picker") || document.querySelector(".mu-modal:not([hidden])")) return;
    if (target === this.volume && event.key.startsWith("Arrow")) return;
    const pressing = target.closest?.("button, a, [role=button]");
    const { media } = this;
    const step = (by) => { const rates = RATES; const next = by > 0 ? rates.find((rate) => rate > this.rate + 0.001) : rates.findLast((rate) => rate < this.rate - 0.001); if (next) { this.setRate(next); } this.say(rateText(this.rate), "gauge"); };
    const loud = (by) => {
      const { muted, volume } = this.options;
      if (!muted || by > 0) this.setVolume(muted ? volume : volume + by, false); // louder also turns the sound back on
      this.say(percent(this.options.muted ? 0 : this.options.volume), this.options.muted ? "volume-x" : "volume-2");
    };
    const acts = {
      " ": () => (pressing ? false : this.toggle()), k: () => this.toggle(),
      ArrowLeft: () => this.skip(-5), ArrowRight: () => this.skip(5), j: () => this.skip(-10), l: () => this.skip(10),
      ArrowUp: () => (inside ? loud(0.05) : false), ArrowDown: () => (inside ? loud(-0.05) : false),
      Home: () => (inside ? this.seekTo(0) : false), End: () => (inside ? this.seekTo(this.duration) : false),
      ",": () => (media.paused ? this.seekTo(media.currentTime - 1 / 30) : false), ".": () => (media.paused ? this.seekTo(media.currentTime + 1 / 30) : false),
      m: () => { this.buttons.mute.click(); this.say(t(media.muted ? "playerMute" : "playerUnmute"), media.muted ? "volume-x" : "volume-2"); },
      c: () => this.toggleCaptions(), f: () => this.toggleFull(), t: () => (this.isFull() ? false : this.setTheater(!this.options.theater)), i: () => this.togglePip(),
      "<": () => step(-1), ">": () => step(1), "[": () => this.setPart("a"), "]": () => this.setPart("b"), "\\": () => this.setPart(null),
      "?": () => this.openPage("keys"),
    };
    let act = this.vr?.key(event) || acts[event.key] || acts[event.key.toLowerCase()];
    if (event.shiftKey && /^[a-z]$/i.test(event.key)) act = { n: () => this.on.next?.(), p: () => this.on.previous?.(), s: () => this.saveFrame(), d: () => this.toggleStats() }[event.key.toLowerCase()];
    if (/^\d$/.test(event.key)) act = () => this.seekTo(this.duration * Number(event.key) / 10);
    if (event.key === "Escape" && this.box.classList.contains("is-page-full")) act = () => this.toggleFull();
    if (!act || act() === false) return;
    event.preventDefault();
    this.wake();
  }

  /* ----------------------------------------------------------- settings */
  save(changes) { savePlayerOptions(changes); }
  closePanels() { for (const layer of [...this.panels]) closeLayer(layer); }
  // While someone changes how captions look, there's always one to see
  drawSample() { this.captions.sample = [...this.panels].some((layer) => layer.page?.startsWith("cap-")) ? t("svpCapSample") : ""; this.captions.refresh(); }
  refresh() { for (const layer of this.panels) layer.draw(); }
  openPage(page) {
    this.wake();
    if (!this.panels.size) this.buildPanel(this.buttons.settings, page, true);
  }
  openSettings(event, button, page) {
    toggle(event, button, (focus) => {
      if (event.isTrusted) this.closePanels(); // one at a time for a person; a script can open more
      this.buildPanel(button, page, focus);
    });
  }
  buildPanel(button, first, focus) {
    const pages = [first];
    const title = el("h2", "svp-search-title");
    const back = el("button", "mx-icon-btn", ui.icon("arrow-left"));
    back.firstChild.classList.add("mx-icon-flip");
    back.type = "button";
    back.setAttribute("aria-label", t("back"));
    const close = el("button", "mx-icon-btn", ui.icon("x"));
    close.type = "button";
    close.setAttribute("aria-label", t("close"));
    const body = el("div", "svp-set-body");
    const demo = this.buildDemo();
    const panel = el("div", "svp-popover svp-player-panel", [el("div", "svp-filter-header", [back, title, close]), demo.box, body]);
    panel.setAttribute("role", "dialog");
    let layer;
    let dragging = false; // drawing again would drop the slider someone holds
    body.addEventListener("pointerdown", (event) => { dragging = event.target.matches("input[type=range]"); });
    const draw = (moved = false) => {
      if (!moved && (dragging || body.contains(document.activeElement) && document.activeElement.dataset.typing)) return;
      const page = pages.at(-1);
      const all = () => [...body.querySelectorAll("button, input")];
      const at = all().indexOf(document.activeElement);
      const { scrollTop } = body;
      const [key, content] = this.pages(page, (next) => { pages.push(next); draw(true); }, () => { pages.pop(); draw(true); });
      title.textContent = t(key);
      panel.setAttribute("aria-label", t(key));
      back.hidden = pages.length < 2 && first === "main";
      demo.box.hidden = !page.startsWith("cap-") || page === "cap-name" || page === "cap-delete";
      body.replaceChildren(...content.filter(Boolean));
      ui.enhance(body);
      body.scrollTop = moved ? 0 : scrollTop;
      if (moved) (all().find((node) => !node.disabled) || close).focus({ preventScroll: true });
      else if (at >= 0) all()[at]?.focus({ preventScroll: true });
      if (!layer) return;
      layout();
      if (layer.page !== page) { layer.page = page; this.drawSample(); }
      demo.paint();
    };
    const life = new AbortController();
    addEventListener("pointerup", () => { if (dragging) { dragging = false; draw(); } }, { signal: life.signal });
    back.addEventListener("click", () => { if (pages.length > 1) pages.pop(); else pages[0] = "main"; draw(true); });
    close.addEventListener("click", () => closeLayer(layer, true));
    draw();
    layer = openLayer({ anchor: () => button, panel, place: near, onClose: () => { life.abort(); demo.stop(); this.panels.delete(layer); this.drawSample(); void this.saveCaptionStyle(); this.rest(); } });
    layer.page = first;
    layer.draw = draw;
    layer.demo = demo;
    demo.paint();
    this.panels.add(layer);
    if (focus) (body.querySelector("button, input") || close).focus({ preventScroll: true });
  }
  pages(page, go, leave) {
    const { options, media } = this;
    const list = (...rows) => el("ul", "mx-list", rows.filter(Boolean).map((row) => el("li", "", row)));
    const row = (icon, label, value, act, { more = false, checked } = {}) => {
      const button = el("button", "mx-list-item", [
        icon ? el("span", "mx-list-lead", ui.icon(icon)) : null,
        el("span", "mx-list-text", el("span", "mx-list-title", label)),
        value ? el("span", "svp-set-value", own(value)) : null,
        more ? ui.icon("chevron-right") : checked ? ui.icon("check") : null,
      ]);
      if (more) button.lastChild.classList.add("mx-icon-flip");
      button.type = "button";
      if (checked !== undefined) button.setAttribute("aria-pressed", String(checked));
      button.addEventListener("click", act);
      return button;
    };
    const link = (id, icon, label, value) => { const node = row(icon, label, value, () => go(id), { more: true }); node.dataset.page = id; return node; };
    const flip = (icon, label, value, act) => {
      const input = el("input");
      input.type = "checkbox";
      input.checked = value;
      input.setAttribute("role", "switch");
      input.addEventListener("change", () => { act(input.checked); this.refresh(); });
      return el("label", "mx-list-item", [el("span", "mx-list-lead", ui.icon(icon)), el("span", "mx-list-text", el("span", "mx-list-title", label)), el("span", "mx-switch", [input, el("span", "mx-switch-track", el("span", "mx-switch-thumb", ui.icon("check")))])]);
    };
    const slider = (label, min, max, step, value, text, act) => {
      const input = el("input");
      Object.assign(input, { type: "range", min: String(min), max: String(max), step: String(step), value: String(value) });
      const shown = el("span", "svp-set-value", "");
      const paint = () => { const now = Number(input.value); shown.textContent = text(now); input.setAttribute("aria-valuetext", text(now)); input.style.setProperty("--p", `${(now - min) / (max - min) * 100}%`); };
      input.addEventListener("input", () => { paint(); act(Number(input.value)); });
      paint();
      return el("label", "mx-slider", [el("span", "mx-slider-head", [el("span", "", label), shown]), input]);
    };
    const chips = (label, choices, value, act) => el("section", "svp-set-chips", [el("h3", "", label), choiceChips(label, choices, value, act)]);
    const picture = (label, key, min, max, text = percent) => slider(label, min, max, 0.01, options[key], text, (value) => { this.save({ [key]: value }); this.applyPicture(); });
    const sound = (label, key, min, max, step, text) => slider(label, min, max, step, options[key], text, (value) => { this.save({ [key]: value }); this.applySound(); });
    const reset = (names, apply) => {
      const button = textButton("mx-btn svp-set-reset", "undo-2", t("captionReset"));
      button.disabled = names.every((key) => options[key] === DEFAULTS[key]);
      button.addEventListener("click", () => { this.save(Object.fromEntries(names.map((key) => [key, DEFAULTS[key]]))); apply(); this.refresh(); });
      return button;
    };
    const decibels = (value) => `${value > 0 ? "+" : ""}${number(value)} dB`;
    const stream = this.live ? null : this.stream;
    const now = stream?.current?.label || "";
    const sleepText = (value) => (value === "end" ? t("svpPlEndOfVideo") : value ? amount(Number(value), "minute", "long") : t("svpPxOff"));

    if (page === "speed") {
      const shown = el("output", "svp-speed-now", rateText(this.rate));
      const input = el("input");
      Object.assign(input, { type: "text", inputMode: "decimal", value: number(this.rate, 2), placeholder: " ", dir: "ltr" });
      const error = el("span", "svp-dialog-error");
      error.setAttribute("role", "alert");
      const field = el("label", "mx-field", [el("span", "mx-field-box", el("span", "mx-field-control", [input, el("span", "mx-field-label", t("svpPlTypeSpeed"))])), el("span", "mx-field-help", t("svpPlSpeedRange", { min: rateText(MIN_RATE), max: rateText(MAX_RATE) }))]);
      input.addEventListener("input", () => { input.dataset.typing = "1"; });
      const typed = () => {
        delete input.dataset.typing;
        const value = Number(input.value.trim().replace(/[×x]$/i, "").trim().replace(",", "."));
        if (!(value >= MIN_RATE && value <= MAX_RATE)) { error.textContent = t("svpPlSpeedRange", { min: rateText(MIN_RATE), max: rateText(MAX_RATE) }); return; }
        error.textContent = "";
        if (value !== this.rate) this.setRate(value);
      };
      input.addEventListener("keydown", (event) => { if (event.key === "Enter") { event.preventDefault(); typed(); } });
      input.addEventListener("change", typed);
      const slide = el("input");
      Object.assign(slide, { type: "range", min: "0", max: "1000", step: "1", value: String(toSlider(this.rate)) });
      slide.setAttribute("aria-label", t("playerSpeed"));
      const paint = () => { slide.style.setProperty("--p", `${slide.value / 10}%`); slide.setAttribute("aria-valuetext", rateText(this.rate)); };
      paint();
      slide.addEventListener("input", () => { this.rate = toRate(Number(slide.value)); this.applyRate(); shown.textContent = rateText(this.rate); paint(); input.value = number(this.rate, 2); });
      slide.addEventListener("change", () => this.setRate(this.rate));
      const nudge = (icon, key, by) => {
        const button = el("button", "mx-icon-btn", ui.icon(icon));
        button.type = "button";
        button.setAttribute("aria-label", t(key));
        button.addEventListener("click", () => this.setRate(this.rate + by));
        return button;
      };
      const holder = el("span", "mx-slider", slide);
      return ["playerSpeed", [
        el("div", "svp-speed-head", [nudge("minus", "svpPlSlower", -0.01), shown, nudge("plus", "svpPlFaster", 0.01)]),
        holder,
        choiceChips(t("playerSpeed"), RATES.map((rate) => [String(rate), rate === 1 ? t("playerSpeedNormal") : rateText(rate)]), String(this.rate), (value) => this.setRate(Number(value))),
        el("div", "svp-speed-type", [field, error]),
        list(flip("audio-lines", t("playerPreservePitch"), options.pitch, (pitch) => { this.save({ pitch }); this.applyRate(); })),
      ]];
    }
    if (page === "quality") {
      const choose = (quality) => { this.save({ quality }); void stream?.setQuality(quality); this.refresh(); };
      return ["playerQuality", [stream ? list(
        row(null, t("playerQualityAuto"), stream.mode === "auto" ? now : "", () => choose("auto"), { checked: stream.mode === "auto" }),
        ...[...stream.renditions].reverse().map((item) => row(null, item.label, item.height >= 2160 ? "4K" : item.height >= 1440 ? "QHD" : item.height >= 720 ? "HD" : "", () => choose(item.height), { checked: stream.mode === item.height })),
      ) : el("p", "svp-search-explain", t("playerQualityOriginal"))]];
    }
    if (page === "captions") {
      const style = this.captionStyle;
      return ["playerCaptions", [
        this.tracks.length ? list(row(null, t("playerCaptionsOff"), "", () => this.chooseTrack(null), { checked: !this.track }), ...this.tracks.map((track) => row(null, trackName(track), "", () => this.chooseTrack(track), { checked: this.track === track }))) : el("p", "svp-search-explain", t("svpPlNoCaptions")),
        list(this.translator.available ? link("translate", "languages", t("playerAutoTranslate"), this.translator.value) : null, link("cap-style", "palette", t("playerCaptionStyle"), t(`preset_${style.preset}`))),
        slider(t("svpPlCaptionDelay"), -10, 10, 0.1, this.captions.delay, (value) => `${value > 0 ? "+" : ""}${amount(value, "second")}`, (delay) => { this.captions.delay = delay; this.captions.schedule(); }),
      ]];
    }
    if (page === "translate") return ["playerAutoTranslate", this.translator.page({ row, list })];
    if (page === "audio") return ["playerAudioTrack", [list(...this.audioTracks.map((track, index) => row(null, this.audioName(track, index), "", () => this.setAudio(index), { checked: this.audio === index })))]];
    if (page.startsWith("cap-")) return this.captionPages(page, go, leave, { list, row, link, flip, slider, chips });
    if (page === "sound") {
      return ["svpPlSound", [
        slider(t("playerVolume"), 0, 1, 0.01, options.muted ? 0 : options.volume, percent, (value) => this.setVolume(value, false)),
        sound(t("svpPxBoost"), "boost", 1, 4, 0.05, percent),
        sound(t("svpPlBass"), "bass", -12, 12, 1, decibels),
        sound(t("svpPlTreble"), "treble", -12, 12, 1, decibels),
        list(flip("scale", t("svpPlEven"), options.even, (even) => { this.save({ even }); this.applySound(); }), flip("ear", t("svpPlMono"), options.mono, (mono) => { this.save({ mono }); this.applySound(); })),
        reset(SOUND, () => this.applySound()),
      ]];
    }
    if (page === "picture") {
      return ["svpPlPicture", [
        chips(t("svpPlFit"), [["contain", t("svpPlFitAll")], ["cover", t("svpPlFill")], ["fill", t("svpPlStretch")]], options.fit, (fit) => { this.save({ fit }); this.applyPicture(); this.refresh(); }),
        picture(t("svpZoom"), "zoom", 1, 4),
        picture(t("captionGlassBrightness"), "brightness", 0.2, 2),
        picture(t("svpPlContrast"), "contrast", 0.2, 2),
        picture(t("captionGlassSaturation"), "saturation", 0, 3),
        picture(t("svpPlWarmth"), "warmth", -1, 1),
        list(flip("flip-horizontal-2", t("svpPlMirror"), options.mirror, (mirror) => { this.save({ mirror }); this.applyPicture(); }), flip("sparkles", t("svpPxAmbient"), options.glow, (glow) => { this.save({ glow }); this.paintGlow(); })),
        reset(PICTURE, () => this.applyPicture()),
      ]];
    }
    if (page === "playback") {
      const { a, b } = this.part;
      const partText = a === null ? t("svpPxOff") : b === null ? `${clock(a)} –` : `${clock(a)} – ${clock(b)}`;
      return ["svpPlPlayback", [
        list(flip("circle-play", t("playerAutoplay"), options.autoplay, (autoplay) => { this.save({ autoplay }); this.on.autoplay?.(autoplay); }), flip("repeat", t("playerLoop"), options.loop, (loop) => { this.save({ loop }); media.loop = loop || Boolean(this.again); })),
        chips(t("svpPlSkip"), [5, 10, 15, 30, 60].map((value) => [String(value), amount(value, "second")]), String(options.skip), (value) => { this.save({ skip: Number(value) }); this.drawSkip(); }),
        el("section", "svp-set-chips", [el("h3", "", [t("svpPxAbLoop"), " ", el("span", "svp-set-value", own(partText))]), el("div", "svp-filter-chips", [["a", "svpPxKeyLoopA", "arrow-right-from-line"], ["b", "svpPxKeyLoopB", "arrow-right-to-line"], [null, "svpPxKeyLoopClear", "x"]].map(([side, key, icon]) => {
          const button = textButton("mx-btn", icon, t(key));
          button.disabled = !side && a === null;
          button.addEventListener("click", () => this.setPart(side));
          return button;
        }))]),
        chips(t("svpWbSleepTimer"), ["", "15", "30", "45", "60", "end"].map((value) => [value, sleepText(value)]), this.sleep?.value || "", (value) => this.setSleep(value === "end" ? "end" : Number(value))),
      ]];
    }
    if (page === "keys") {
      return ["svpPlShortcuts", [shortcutList(this.vr)]];
    }
    const pip = row("picture-in-picture-2", t(this.mini || document.pictureInPictureElement === media ? "playerExitPip" : "playerPip"), "", () => { this.closePanels(); this.togglePip(); });
    pip.addEventListener("contextmenu", (event) => { event.preventDefault(); this.closePanels(); void this.nativePip(); });
    const changed = (names) => names.some((key) => options[key] !== DEFAULTS[key]) ? t("preset_custom") : "";
    return ["playerSettings", [list(
      link("speed", "gauge", t("playerSpeed"), rateText(this.rate)),
      this.live ? null : link("quality", "sliders-horizontal", t("playerQuality"), stream ? stream.mode === "auto" ? t("playerQualityAutoCurrent", { quality: now }) : now : t("playerQualityOriginal")),
      link("captions", "captions", t("playerCaptions"), this.track ? trackName(this.track) : t("playerCaptionsOff")),
      this.audioTracks.length > 1 ? link("audio", "music-2", t("playerAudioTrack"), this.audioName(this.audioTracks[this.audio], this.audio)) : null,
      link("sound", "audio-lines", t("svpPlSound"), changed(SOUND)),
      link("picture", "palette", t("svpPlPicture"), changed(PICTURE)),
      link("playback", "circle-play", t("svpPlPlayback"), this.sleep ? t("svpWbSleepTimer") : ""),
      this.vr ? row("compass", t("svpVrReset"), "", () => this.vr.reset()) : null,
      this.offline || !this.caster.ready ? null : row(this.caster.icon, this.caster.label, "", () => { this.closePanels(); void this.caster.pick(); }),
      pip,
      row("camera", t("svpPxScreenshot"), "", () => { this.closePanels(); this.saveFrame(); }),
      row("activity", t("svpPxStats"), "", () => { this.closePanels(); this.toggleStats(); }),
      link("keys", "keyboard", t("svpPlShortcuts")),
    )]];
  }
  /** Caption style: presets, and a page each for the text, the background, the glass, and the position. */
  captionPages(page, go, leave, { list, link, flip, slider, chips }) {
    const style = this.captionStyle;
    const { ranges, choices } = settings.captionRules;
    const set = (name) => (value) => this.setCaptionStyle({ [name]: value });
    const units = { "%": (value) => percent(value / 100), px: (value) => `${number(value, 1)} px`, "": (value) => number(value) };
    const slide = (name, key, unit = "%", step = 1, [low, high] = ranges[name], act = set(name)) => slider(t(key), low, high, step, clamp(style[name], low, high), units[unit], act);
    const pick = (name, key, prefix) => chips(t(key), choices[name].map((value) => [value, t(prefix + value)]), style[name], (value) => { set(name)(value); this.refresh(); });
    const onOff = (name, key, icon) => flip(icon, t(key), style[name], set(name));
    const color = (name, key, act = set(name)) => {
      const swatch = el("span", "svp-set-swatch");
      const code = el("span", "svp-set-value");
      const show = (value) => { swatch.style.backgroundColor = value; code.textContent = value; };
      show(style[name]);
      const button = el("button", "mx-list-item", [el("span", "mx-list-lead", swatch), el("span", "mx-list-text", el("span", "mx-list-title", t(key))), code]);
      button.type = "button";
      button.setAttribute("aria-haspopup", "dialog");
      button.addEventListener("click", () => {
        const wrapper = button.closest(".svp-player-panel");
        const header = wrapper.querySelector(".svp-filter-header");
        const demo = wrapper.querySelector(".svp-cap-demo");
        let ready = false; // it reports the color it opens with too
        window.MunetiosUI.pickColor({
          anchor: button, value: style[name], locale: ui.locale, allowReset: false, swatchNames: t("svpPickNames").split("|"),
          labels: { color: t(key), done: t("done"), hex: t("svpPickHex"), hue: t("svpPickHue"), area: t("svpPickArea"), eyedropper: t("svpPickScreen") },
          onClose: () => header.after(demo),
          onInput: (picked) => { if (ready) { show(picked.toUpperCase()); act(picked.toUpperCase()); } },
          onPick: (picked) => { act(picked.toUpperCase()); this.refresh(); },
        });
        ready = true;
        const picker = document.querySelector(".mu-picker");
        if (this.box.popover) this.box.append(picker); // over the player when it fills the page
        // Beside the wrapper when there's room, so the preview stays in sight. Otherwise the picker borrows the preview.
        const beside = () => {
          const panel = button.closest(".svp-player-panel")?.getBoundingClientRect();
          if (!panel || !picker.isConnected) return;
          const width = picker.offsetWidth;
          const left = panel.left - width - 8 >= 8 ? panel.left - width - 8 : panel.right + width + 16 <= innerWidth ? panel.right + 8 : null;
          if (left === null) picker.prepend(demo);
          const height = picker.offsetHeight;
          const top = left === null ? innerHeight - height - 8 : clamp(button.getBoundingClientRect().top, 8, Math.max(8, innerHeight - height - 8));
          picker.style.left = `${left ?? clamp(panel.left + (panel.width - width) / 2, 8, Math.max(8, innerWidth - width - 8))}px`;
          picker.style.top = `${Math.max(8, top)}px`;
        };
        beside();
      });
      return button;
    };
    const plain = ({ preset, ...rest }) => JSON.stringify(rest);

    if (page === "cap-text") {
      const variable = variableFonts.has(style.font);
      const custom = style.font === "custom" ? textField("input", t("captionCustomFont"), style.customFont) : null;
      if (custom) {
        const typed = () => set("customFont")(custom.input.value.replace(/[^\p{L}\p{N} ._-]/gu, "").trim().slice(0, 80));
        custom.input.addEventListener("input", () => { custom.input.dataset.typing = "1"; typed(); });
        custom.input.addEventListener("change", () => { delete custom.input.dataset.typing; typed(); this.refresh(); });
      }
      // Captions are never smaller than 18px, so the slider starts at the first size that makes a difference on this player
      const base = clamp(this.box.clientWidth * 0.024, 18, 48);
      const weights = variable ? [] : weightsOf(style);
      const heavy = weights.findLast((weight) => weight <= Math.round(style.weight / 100) * 100) ?? weights[0];
      return ["captionText", [
        pick("font", "captionFont", "font_"),
        custom?.box,
        slide("size", "captionSize", "%", 1, [clamp(Math.ceil(1800 / base), ranges.size[0], 100), ranges.size[1]]),
        variable ? slide("weight", "captionWeight", "", 10) : weights.length > 1 ? chips(t("captionWeight"), weights.map((weight) => [String(weight), number(weight)]), String(heavy), (value) => { set("weight")(Number(value)); this.refresh(); }) : null,
        slide("letterSpacing", "captionLetterSpacing"),
        slide("lineHeight", "captionLineSpacing"),
        list(color("color", "captionColor")),
        slide("opacity", "captionOpacity"),
        list(onOff("outline", "captionOutline", "type-outline"), style.outline ? color("outlineColor", "captionOutlineColor") : null),
        style.outline ? slide("outlineWidth", "captionOutlineWidth", "px") : null,
        list(onOff("shadow", "captionShadow", "layers-2")),
        style.shadow ? slide("shadowIntensity", "captionShadowIntensity") : null,
      ]];
    }
    if (page === "cap-back") {
      const { appearance } = style;
      // A border needs a width and an opacity to be seen, so changing one part of it turns the rest on
      const border = (name) => (value) => {
        const now = { ...this.captionStyle, [name]: value };
        this.setCaptionStyle({ [name]: value, ...(value && { borderWidth: now.borderWidth || 2, borderOpacity: now.borderOpacity || 100 }) });
        this.refresh();
      };
      return ["captionBackground", [
        pick("appearance", "captionAppearance", "appearance_"),
        ["solid", "transparent"].includes(appearance) ? list(color("background", "captionBgColor")) : null,
        appearance === "solid" ? slide("backgroundOpacity", "captionBgOpacity") : null,
        ...(appearance === "none" ? [] : [
          pick("backgroundWidth", "captionBgWidth", "bgWidth_"),
          slide("padding", "captionPadding", "px"),
          slide("radius", "captionRadius", "px"),
          list(color("borderColor", "captionBorderColor", (value) => { // drawing again would drop the color picker
            const { borderWidth, borderOpacity } = this.captionStyle;
            this.setCaptionStyle({ borderColor: value, borderWidth: borderWidth || 2, borderOpacity: borderOpacity || 100 });
          })),
          slide("borderOpacity", "captionBorderOpacity", "%", 1, ranges.borderOpacity, border("borderOpacity")),
          slide("borderWidth", "captionBorderWidth", "px", 1, ranges.borderWidth, border("borderWidth")),
        ]),
      ]];
    }
    if (page === "cap-glass") {
      return ["captionGlass", [
        slide("glassOpacity", "captionGlassOpacity"),
        list(color("glassTint", "captionGlassTint")),
        slide("glassSaturation", "captionGlassSaturation"),
        slide("glassBrightness", "captionGlassBrightness"),
        slide("glassBlur", "captionGlassBlur", "px", 0.5),
      ]];
    }
    if (page === "cap-place") {
      // Captions stay inside the video, so each slider goes as far as they can: past the margin toward the edge they sit at
      const { placement, safeMargin } = style;
      const margin = Math.ceil(safeMargin / (1 - safeMargin / 50));
      const [low, high] = ranges.offsetY;
      const down = placement === "bottom" ? [low, margin] : placement === "top" ? [-margin, high] : [low, high];
      const along = this.captions.progressive() ? [-margin - 4, ranges.offsetX[1]] : ranges.offsetX; // automatic ones start at the left
      return ["captionPosition", [
        pick("placement", "captionPlacement", "placement_"),
        slide("offsetX", "captionOffsetX", "%", 1, along),
        slide("offsetY", "captionOffsetY", "%", 1, down),
        slide("safeMargin", "captionSafeMargin"),
        slide("maxWidth", "captionMaxWidth"),
        list(onOff("override", "captionOverride", "move")),
        el("p", "svp-search-explain", t("captionAutoLeftNote")),
      ]];
    }
    const saved = settings.get().captionPresets;
    if (page === "cap-name") { // a new preset, or another name for one
      const { naming } = this;
      const name = textField("input", t("captionPresetName"), naming?.name || "");
      name.input.dataset.typing = "1"; // drawing again would lose it
      const error = el("p", "svp-dialog-error");
      error.setAttribute("role", "alert");
      const save = textButton("mx-btn mx-btn-filled svp-set-reset", "check", t("save"));
      const act = async () => {
        const text = name.input.value.trim();
        if (!text) return name.input.focus();
        save.disabled = true;
        const { preset, ...look } = style;
        const entry = naming ? { ...naming, name: text } : { id: crypto.randomUUID(), name: text, style: look };
        const done = await this.saveStyle({ captionPresets: naming ? saved.map((item) => (item.id === naming.id ? entry : item)) : [...saved, entry] });
        save.disabled = false;
        if (done) leave();
        else error.textContent = t("errCaptionPrefs");
      };
      save.addEventListener("click", () => void act());
      name.input.addEventListener("keydown", (event) => { if (event.key === "Enter") { event.preventDefault(); void act(); } });
      return [naming ? "captionRenamePreset" : "captionSavePreset", [name.box, error, save]];
    }
    if (page === "cap-delete") {
      const { naming } = this;
      const yes = textButton("mx-btn mx-btn-filled svp-set-reset", "trash-2", t("captionDeletePreset"));
      yes.addEventListener("click", async () => { if (await this.saveStyle({ captionPresets: saved.filter((item) => item.id !== naming.id) })) leave(); });
      return ["captionDeletePreset", [el("p", "svp-speed-head", own(naming?.name)), yes]];
    }
    const use = (look, preset) => { this.setCaptionStyle({ ...look, preset }, true); this.refresh(); };
    const small = (icon, key, preset, next) => {
      const button = el("button", "mx-icon-btn", ui.icon(icon));
      button.type = "button";
      button.title = t(key);
      button.setAttribute("aria-label", `${t(key)}: ${preset.name}`);
      button.addEventListener("click", () => { this.naming = preset; go(next); });
      return button;
    };
    const mine = saved.map((preset) => {
      const button = el("button", "mx-list-item", [el("span", "mx-list-lead", ui.icon("bookmark")), el("span", "mx-list-text", el("span", "mx-list-title", own(preset.name)))]);
      button.type = "button";
      button.setAttribute("aria-pressed", String(style.preset === "custom" && plain(settings.captionStyle(preset.style)) === plain(style)));
      button.addEventListener("click", () => use(preset.style, "custom"));
      return el("div", "svp-set-preset", [button, small("pencil", "captionRenamePreset", preset, "cap-name"), small("trash-2", "captionDeletePreset", preset, "cap-delete")]);
    });
    const keep = textButton("mx-btn", "plus", t("captionSavePreset"));
    keep.addEventListener("click", () => { this.naming = null; go("cap-name"); });
    const back = textButton("mx-btn", "undo-2", t("captionReset"));
    back.disabled = plain(style) === plain(settings.captionStyle({}));
    back.addEventListener("click", () => use({}, "default"));
    return ["playerCaptionStyle", [
      chips(t("captionPresets"), Object.keys(CAPTION_PRESETS).map((id) => [id, t(`preset_${id}`)]), style.preset, (id) => use(CAPTION_PRESETS[id], id)),
      mine.length ? list(...mine) : null,
      el("div", "svp-filter-chips", [keep, back]),
      list(
        link("cap-text", "type", t("captionText"), percent(style.size / 100)),
        link("cap-back", "square", t("captionBackground"), t(`appearance_${style.appearance}`)),
        ["liquid", "frosted"].includes(style.appearance) ? link("cap-glass", "sparkles", t("captionGlass"), percent(style.glassOpacity / 100)) : null,
        link("cap-place", "move", t("captionPosition"), t(`placement_${style.placement}`)),
      ),
      el("p", "svp-search-explain", t("svpCapDragHint")),
    ]];
  }
}

const REASONS = { // code: [string, whether trying again can help]
  offline_file: ["reasonOfflineFile", true], license_expired: ["reasonLicense", true], other_account: ["reasonLicense"],
  fetch: ["reasonFetch", true], offline: ["reasonOffline", true], processing: ["reasonProcessing", true], chunks: ["reasonChunks", true],
  private: ["reasonPrivate"], forbidden: ["reasonPrivate"], family_only: ["reasonPrivate"], followers_only: ["reasonFollowers"],
  unavailable: ["reasonUnavailable"], not_found: ["reasonUnavailable"], channel_unavailable: ["reasonUnavailable"],
  organization_video_blocked: ["reasonUnavailable"], organization_blocked: ["reasonUnavailable"], webfilter_video_blocked: ["reasonUnavailable"],
  unsafe_video: ["reasonSafeVideo"], country_restricted: ["reasonRegion"], format: ["reasonFormat"], age_restricted: ["reasonAge"], birthday_required: ["matureBirthday"],
  embedding_disabled: ["svpEmbedDisabled"], safevideo_unknown: ["svpEmbedSafeUnknown"], // in other websites
};
const ICONS = { private: "lock", forbidden: "lock", family_only: "lock", followers_only: "users", unsafe_video: "shield", safevideo_unknown: "shield", country_restricted: "globe", age_restricted: "triangle-alert", birthday_required: "cake" };
// Says what to change, or that someone else decides it
const hiddenBySafeVideo = () => !settings.allows("off") ? ["svpSafeLockedTitle", "svpSafeLocked"]
  : ["svpSafeHiddenTitle", settings.get().safeVideo === "strict" ? "svpSafeHiddenStrict" : "svpSafeHiddenModerate"];
export const isReason = (code) => Object.hasOwn(REASONS, code);
