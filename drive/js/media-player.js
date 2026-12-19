// Munetios Drive media player: the SuperVidPlayer control set (svp-player.js), adapted for files in Drive.
// Kept: play/pause, back/forward 10 s, mute and volume, time, seek bar with time preview, speed menu
// (presets, slider, custom value, keep pitch), loop, picture in picture, full screen, keyboard shortcuts,
// double-tap seeking on touch, auto-hiding controls, an error screen with Try again, and captions with caption
// style. Captions use SuperVidPlayer's own renderer and styling (/supervidplayer/svp-captions.js); the tracks are
// WebVTT or SRT files saved next to the media file, such as the caption file Munetios Meet saves with a recording.
// Left out because they need SuperVidPlayer: previous/next video, theater mode, quality and adaptive streaming,
// audio tracks, autoplay next, chapters, storyboards, end screens, miniplayer, account-synced caption presets.
// The browser's native media controls are never shown.
import { t, currentLocale } from "./i18n.js";
import { el, icon, toast, menuOpen } from "./ui.js";

const MIN_RATE = 0.07, MAX_RATE = 16;
const PRESETS = [0.07, 0.1, 0.15, 0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5, 6, 8, 10, 12, 14, 16];
const store = {
    get(key, fallback) { try { const value = localStorage.getItem(key); return value === null ? fallback : JSON.parse(value); } catch { return fallback; } },
    set(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* optional */ } },
};
let sessionRate = 1;
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
export function clock(seconds) {
    if (!Number.isFinite(seconds) || seconds < 0) seconds = 0;
    const s = Math.floor(seconds), hours = Math.floor(s / 3600), minutes = Math.floor(s / 60) % 60, rest = s % 60;
    return (hours ? hours + ":" + String(minutes).padStart(2, "0") : String(minutes)) + ":" + String(rest).padStart(2, "0");
}
const rateLabel = rate => new Intl.NumberFormat(currentLocale(), { maximumFractionDigits: 2 }).format(rate) + "×";
const sliderToRate = value => Math.round(MIN_RATE * Math.pow(MAX_RATE / MIN_RATE, value / 1000) * 100) / 100;
const rateToSlider = rate => Math.round(Math.log(rate / MIN_RATE) / Math.log(MAX_RATE / MIN_RATE) * 1000);
const typing = target => target instanceof Element && target.closest("input:not([type=range]), textarea, [contenteditable=''], [contenteditable='true'], [role=textbox]") !== null;
const isRtl = node => getComputedStyle(node).direction === "rtl";
const Captions = window.SVPCaptions;
// SuperVidPlayer's default caption appearance (svp-settings-values.js) and presets (svp-caption-style.js)
const CAPTION_DEFAULTS = {
    font: "munetios", customFont: "", size: 100, weight: 380, italic: false, letterSpacing: 0, lineHeight: 135,
    color: "#FFFFFF", opacity: 100, outline: false, outlineWidth: 2, outlineColor: "#000000", shadow: true, shadowIntensity: 60,
    appearance: "solid", background: "#08060F", backgroundOpacity: 50, padding: 8, radius: 14,
    borderColor: "#FFFFFF", borderOpacity: 0, borderWidth: 0, backgroundWidth: "line",
    glassOpacity: 30, glassTint: "#1A1030", glassSaturation: 180, glassBrightness: 100, glassBlur: 2,
    offsetX: 0, offsetY: 0, safeMargin: 5, maxWidth: 80, placement: "bottom", override: false, preset: "default",
};
const CAPTION_PRESETS = {
    default: {},
    classic: { font: "munetios", appearance: "solid", background: "#000000", backgroundOpacity: 75, radius: 0, shadow: false, weight: 400 },
    contrast: { color: "#FFFF00", appearance: "solid", background: "#000000", backgroundOpacity: 100, weight: 500, size: 110, shadow: false },
    transparent: { appearance: "transparent", shadow: true, shadowIntensity: 90, outline: true, outlineWidth: 2 },
    liquid: { appearance: "liquid", glassOpacity: 30, glassTint: "#1A1030", glassSaturation: 180, glassBrightness: 100, glassBlur: 2, radius: 18 },
    frosted: { appearance: "frosted", glassOpacity: 40, glassTint: "#2A2440", glassSaturation: 160, glassBrightness: 110, glassBlur: 2, radius: 18 },
    large: { size: 150 },
    minimal: { appearance: "none", shadow: true, shadowIntensity: 80, outline: false },
};
const PRESET_LABELS = { default: "capPresetDefault", classic: "capPresetClassic", contrast: "capPresetContrast", transparent: "capPresetTransparent", liquid: "capPresetLiquid", frosted: "capPresetFrosted", large: "capPresetLarge", minimal: "capPresetMinimal" };
const FONT_LABELS = { munetios: "capFontMunetios", system: "capFontSystem", serif: "capFontSerif", mono: "capFontMono", accessible: "capFontAccessible" };
const COLORS = [["#FFFFFF", "capColorWhite"], ["#FFFF00", "capColorYellow"], ["#00FFFF", "capColorCyan"], ["#00FF66", "capColorGreen"], ["#FF66CC", "capColorPink"], ["#000000", "capColorBlack"]];
const BACKGROUNDS = { solid: "capBgSolid", transparent: "capBgTransparent", liquid: "capBgLiquid", frosted: "capBgFrosted", none: "capBgNone" };
const PLACEMENTS = { bottom: "capBottom", middle: "capMiddle", top: "capTop" };
const loadCaptionStyle = () => {
    const saved = store.get("drive-caption-style", null);
    return { ...CAPTION_DEFAULTS, ...(saved && typeof saved === "object" ? saved : {}) };
};
const paintRange = input => input.style.setProperty("--mu-fill", (Number(input.value) - Number(input.min || 0)) / ((Number(input.max || 100) - Number(input.min || 0)) || 1) * 100 + "%");

class MediaPlayer {
    constructor({ src, title = "", kind = "video", onDownload = null, signal = null, tracks = null }) {
        this.src = src; this.title = title; this.audio = kind === "audio"; this.onDownload = onDownload;
        this.failed = false; this.idle = null; this.menuPage = null; this.pseudoFullscreen = false;
        this.preservePitch = store.get("drive-player-pitch", true);
        this.tracks = []; this.track = null; this.captionsOn = false; this.captionStyle = loadCaptionStyle(); this.previewing = false;
        this.build();
        this.keyListener = event => this.key(event);
        document.addEventListener("keydown", this.keyListener, true);
        this.fullscreenListener = () => this.syncFullscreen();
        document.addEventListener("fullscreenchange", this.fullscreenListener);
        document.addEventListener("webkitfullscreenchange", this.fullscreenListener);
        this.resizeObserver = new ResizeObserver(() => { if (this.menuPage === "main") this.renderMenu("main", false); this.renderer?.refresh(); });
        this.resizeObserver.observe(this.host);
        signal?.addEventListener("abort", () => this.destroy(), { once: true });
        this.load();
        if (tracks) Promise.resolve(tracks).then(list => { if (!this.destroyed) this.setTracks(list || []); }).catch(() => {});
    }

    button(name, iconName, labelKey, handler) {
        const node = el("button", { type: "button", class: "svp-ctl mu-icon-btn", "data-control": name }, icon(iconName));
        this.label(node, labelKey);
        node.addEventListener("click", event => { event.stopPropagation(); handler(event); });
        return node;
    }
    label(node, key) { node.dataset.labelKey = key; node.setAttribute("aria-label", t(key)); node.dataset.tooltip = t(key); }
    setIcon(node, name) { node.querySelector(".mu-icon").textContent = name; }

    build() {
        const host = this.host = el("div", { class: "svp-player" + (this.audio ? " is-audio" : ""), tabindex: "0", role: "region", "aria-label": t("playerRegion") });
        this.media = el(this.audio ? "audio" : "video", { class: "svp-player-video", playsinline: true, "webkit-playsinline": true, preload: "metadata" });
        this.media.controls = false;
        if (!this.audio) this.media.disableRemotePlayback = false;
        this.layer = el("div", { class: "svp-cap-layer", hidden: true, "aria-live": "off" });
        this.art = this.audio ? el("div", { class: "svp-audio-art", "aria-hidden": "true" }, el("span", { class: "mu-icon-circle" }, icon("music_note"))) : null;
        this.spinner = el("div", { class: "svp-player-spinner", hidden: true, role: "status", "aria-label": t("playerLoading") }, el("span", { class: "svp-spinner", "aria-hidden": "true" }));
        this.flash = el("div", { class: "svp-player-flash", "aria-hidden": "true" }, icon("play_arrow"));
        this.error = el("div", { class: "svp-player-error", hidden: true, role: "alert" },
            el("span", { class: "svp-player-error-icon", "aria-hidden": "true" }, icon("error")),
            el("h2", { class: "svp-player-error-title", text: t("playerFailed") }),
            el("p", { class: "svp-player-error-text" }),
            el("div", { class: "svp-player-error-actions" }));
        const b = this.buttons = {
            play: this.button("play", "play_arrow", "playerPlay", () => this.toggle()),
            back: this.button("back", "replay_10", "playerSeekBack", () => { this.seekBy(-10); }),
            forward: this.button("forward", "forward_10", "playerSeekForward", () => { this.seekBy(10); }),
            mute: this.button("mute", "volume_up", "playerMute", () => this.toggleMute()),
            captions: this.button("captions", "closed_caption_disabled", "playerCaptionsTurnOn", () => this.toggleCaptions()),
            settings: this.button("settings", "settings", "playerSettings", () => this.toggleMenu()),
            pip: this.button("pip", "picture_in_picture_alt", "playerPip", () => this.togglePip()),
            fullscreen: this.button("fullscreen", "fullscreen", "playerFullscreen", () => this.toggleFullscreen()),
        };
        const pipSupported = !this.audio && ((document.pictureInPictureEnabled && "requestPictureInPicture" in HTMLVideoElement.prototype) || "webkitSetPresentationMode" in HTMLVideoElement.prototype);
        b.pip.hidden = !pipSupported;
        b.fullscreen.hidden = this.audio;
        b.captions.hidden = true;
        b.settings.setAttribute("aria-haspopup", "dialog");
        b.settings.setAttribute("aria-expanded", "false");
        for (const name of ["play", "back", "forward"]) b[name].classList.add("svp-control-glass");
        this.volume = this.volumeSlider();
        this.menuVolume = this.volumeSlider();
        this.volumeGroup = el("div", { class: "svp-volume-group svp-control-glass" }, b.mute, el("div", { class: "svp-volume-slider" }, this.volume));
        this.time = el("span", { class: "svp-time svp-control-glass", "aria-hidden": "true", text: "0:00 / 0:00" });
        this.fullscreenTitle = el("div", { class: "svp-fullscreen-title svp-control-glass", dir: "auto", text: this.title });
        // Seek bar
        this.played = el("span", { class: "svp-seek-played" });
        this.buffered = el("span", { class: "svp-seek-buffered" });
        this.preview = el("div", { class: "svp-seek-preview", hidden: true }, el("span", { class: "svp-seek-time" }));
        this.seekbar = el("div", { class: "svp-seek", role: "slider", tabindex: "0", "aria-label": t("playerSeek"), "aria-valuemin": "0", "aria-valuemax": "0", "aria-valuenow": "0" },
            el("span", { class: "svp-seek-track" }, this.buffered, this.played), el("span", { class: "svp-seek-handle" }), this.preview);
        this.bindSeekbar();
        this.speedBadge = el("span", { class: "svp-speed-badge", hidden: true });
        this.controls = el("div", { class: "svp-controls" },
            this.seekbar,
            el("div", { class: "svp-controls-row" },
                el("div", { class: "svp-controls-group" }, b.play, b.back, b.forward, this.volumeGroup, this.time),
                el("div", { class: "svp-controls-group svp-controls-end svp-control-glass" }, this.speedBadge, b.captions, b.settings, b.pip, b.fullscreen)));
        this.menu = el("div", { class: "svp-player-menu", role: "dialog", "aria-label": t("playerSettings"), hidden: true });
        this.menu.addEventListener("click", event => event.stopPropagation());
        this.menu.addEventListener("keydown", event => this.menuKey(event));
        this.bigPlay = el("button", { type: "button", class: "svp-big-play mu-icon-btn svp-control-glass" }, icon("play_arrow"));
        this.label(this.bigPlay, "playerPlay");
        this.bigPlay.addEventListener("click", event => { event.stopPropagation(); this.toggle(); });
        host.replaceChildren(this.media, this.art, this.layer, this.flash, this.spinner, this.bigPlay, this.fullscreenTitle, this.controls, this.menu, this.error);
        this.bindMedia();
        this.bindPointer();
        this.media.volume = clamp(Number(store.get("drive-player-volume", 1)) || 0, 0, 1);
        this.media.muted = store.get("drive-player-muted", false) === true;
        this.syncPlay(); this.syncVolume(); this.syncRate();
        if (Captions) {
            this.renderer = new Captions.CaptionRenderer(this.layer, this.media);
            this.applyCaptionStyle();
        }
    }

    // ------------------------------------------------------------------ captions
    // tracks: [{ label, language, cues, renderMode }] parsed by SVPCaptions
    setTracks(tracks) {
        this.tracks = Captions ? tracks.filter(track => track?.cues?.length) : [];
        this.buttons.captions.hidden = !this.tracks.length;
        if (!this.tracks.length) { this.track = null; this.captionsOn = false; this.syncCaptions(); return; }
        const preferred = store.get("drive-caption-language", null) || currentLocale().split("-")[0];
        this.track = this.tracks.find(track => track.language === preferred) || this.tracks[0];
        // Captions start on (Meet recordings with captions open with them showing) unless the person turned them off
        this.captionsOn = store.get("drive-captions-on", true) !== false;
        this.syncCaptions();
        if (this.menuPage) this.renderMenu(this.menuPage, false);
    }
    selectTrack(track) {
        this.track = track || this.track;
        this.captionsOn = Boolean(track);
        if (track?.language) store.set("drive-caption-language", track.language);
        store.set("drive-captions-on", this.captionsOn);
        this.syncCaptions();
        this.renderMenu("captions", false);
    }
    toggleCaptions() {
        if (!this.tracks.length) return;
        this.captionsOn = !this.captionsOn;
        store.set("drive-captions-on", this.captionsOn);
        this.syncCaptions();
        if (this.menuPage) this.renderMenu(this.menuPage, false);
    }
    syncCaptions() {
        const on = this.captionsOn && Boolean(this.track);
        this.setIcon(this.buttons.captions, on ? "closed_caption" : "closed_caption_disabled");
        this.buttons.captions.setAttribute("aria-pressed", String(on));
        this.label(this.buttons.captions, on ? "playerCaptionsTurnOff" : "playerCaptionsTurnOn");
        this.syncCaptionPreview();
    }
    // While the caption style pages are open, a sample line shows the style over the video
    syncCaptionPreview() {
        if (!this.renderer) return;
        const previewing = Boolean(this.menuPage?.startsWith("captionStyle") || this.menuPage?.startsWith("cap-"));
        this.previewing = previewing;
        const showing = this.captionsOn && this.track;
        const now = this.media.currentTime;
        const visible = showing && this.track.cues.some(cue => cue.start <= now && now < cue.end);
        if (previewing && (!showing || !visible)) this.renderer.setTrack({ cues: [{ start: 0, end: Infinity, text: t("playerCaptionSample") }], renderMode: "instant" });
        else this.renderer.setTrack(showing ? this.track : null);
    }
    applyCaptionStyle() {
        if (!Captions) return;
        Captions.applyStyle(this.layer, this.captionStyle);
        this.renderer?.refresh();
    }
    setCaptionStyle(patch, { preset = false } = {}) {
        this.captionStyle = { ...this.captionStyle, ...patch, ...(preset ? {} : { preset: "custom" }) };
        store.set("drive-caption-style", this.captionStyle);
        this.applyCaptionStyle();
    }
    applyPreset(name) {
        this.captionStyle = { ...CAPTION_DEFAULTS, ...CAPTION_PRESETS[name], preset: name };
        store.set("drive-caption-style", this.captionStyle);
        this.applyCaptionStyle();
    }

    volumeSlider() {
        const slider = el("input", { type: "range", class: "mu-range", min: "0", max: "100", step: "1", "aria-label": t("playerVolume") });
        slider.addEventListener("input", () => {
            this.media.volume = Number(slider.value) / 100;
            this.media.muted = this.media.volume === 0;
        });
        slider.addEventListener("click", event => event.stopPropagation());
        return slider;
    }

    bindMedia() {
        const m = this.media;
        m.addEventListener("play", () => { this.syncPlay(); this.wake(); });
        m.addEventListener("pause", () => { this.syncPlay(); this.showControls(true); });
        m.addEventListener("waiting", () => { if (!this.failed) this.spinner.hidden = false; });
        m.addEventListener("seeking", () => { if (!this.failed && m.readyState < 3) this.spinner.hidden = false; });
        for (const type of ["playing", "canplay", "seeked", "loadeddata", "pause"]) m.addEventListener(type, () => { this.spinner.hidden = true; });
        m.addEventListener("loadedmetadata", () => {
            if (!this.audio && m.videoWidth && m.videoHeight) this.host.style.setProperty("--svp-ratio", String(m.videoWidth / m.videoHeight));
            this.tick();
        });
        m.addEventListener("timeupdate", () => this.tick());
        m.addEventListener("progress", () => this.syncBuffered());
        m.addEventListener("durationchange", () => this.tick());
        m.addEventListener("volumechange", () => { this.syncVolume(); store.set("drive-player-volume", m.volume); store.set("drive-player-muted", m.muted); });
        m.addEventListener("ratechange", () => this.syncRate());
        m.addEventListener("ended", () => { this.syncPlay(); this.showControls(true); });
        m.addEventListener("enterpictureinpicture", () => this.syncPip());
        m.addEventListener("leavepictureinpicture", () => this.syncPip());
        m.addEventListener("webkitpresentationmodechanged", () => this.syncPip());
        m.addEventListener("error", () => {
            if (this.failed || !m.error) return;
            const code = navigator.onLine === false || m.error.code === 2 ? "network" : m.error.code === 3 ? "decode" : m.error.code === 4 ? "format" : "generic";
            this.fail(code);
        });
    }

    bindPointer() {
        const host = this.host;
        host.addEventListener("pointermove", event => { if (event.pointerType === "mouse") this.wake(); });
        host.addEventListener("focusin", () => this.wake());
        host.addEventListener("mouseleave", () => { if (!this.media.paused) this.hideSoon(600); });
        let lastTap = 0, tapTimer = null;
        host.addEventListener("click", event => {
            if (event.target.closest(".svp-controls, .svp-player-menu, .svp-player-error, .svp-big-play")) return;
            if (!this.menu.hidden) { this.closeMenu(); return; }
            const touch = event.pointerType === "touch" || matchMedia("(pointer: coarse)").matches;
            if (!touch || this.audio) { this.toggle(); return; }
            // Touch: double-tap the sides to seek, a single tap shows or hides the controls
            const now = Date.now(), rect = host.getBoundingClientRect(), x = (event.clientX - rect.left) / rect.width;
            if (now - lastTap < 300 && (x < 0.35 || x > 0.65)) {
                clearTimeout(tapTimer);
                const forward = (x > 0.5) !== isRtl(host);
                this.seekBy(forward ? 10 : -10);
                this.flashIcon(forward ? "fast_forward" : "fast_rewind", forward ? "end" : "start");
                lastTap = 0;
                return;
            }
            lastTap = now;
            tapTimer = setTimeout(() => { if (host.classList.contains("is-idle") || this.media.paused) this.wake(); else this.hideSoon(0); }, 260);
        });
        host.addEventListener("dblclick", event => {
            if (this.audio || matchMedia("(pointer: coarse)").matches || event.target.closest(".svp-controls, .svp-player-menu, .svp-player-error")) return;
            this.toggleFullscreen();
        });
    }

    bindSeekbar() {
        const bar = this.seekbar;
        let dragging = false;
        const at = event => {
            const rect = bar.getBoundingClientRect();
            let fraction = clamp((event.clientX - rect.left) / rect.width, 0, 1);
            if (isRtl(bar)) fraction = 1 - fraction;
            return fraction * this.duration();
        };
        bar.addEventListener("pointerdown", event => {
            if (!this.duration() || this.failed) return;
            dragging = true;
            bar.setPointerCapture(event.pointerId);
            this.media.currentTime = at(event);
            this.tick();
        });
        bar.addEventListener("pointermove", event => { if (dragging) { this.media.currentTime = at(event); this.tick(); } this.showPreview(at(event), event); });
        bar.addEventListener("pointerup", () => { dragging = false; });
        bar.addEventListener("pointercancel", () => { dragging = false; });
        bar.addEventListener("pointerleave", () => { if (!dragging) this.preview.hidden = true; });
        bar.addEventListener("click", event => event.stopPropagation());
        bar.addEventListener("keydown", event => {
            const step = { ArrowLeft: -5, ArrowRight: 5, PageDown: -10, PageUp: 10 }[event.key];
            if (step === undefined) return;
            event.preventDefault(); event.stopPropagation();
            this.seekBy(isRtl(bar) && event.key.startsWith("Arrow") ? -step : step);
        });
    }

    load(startAt = 0, autoplay = false) {
        this.failed = false;
        this.error.hidden = true;
        this.host.classList.remove("has-error");
        this.spinner.hidden = false;
        this.media.src = this.src;
        if (startAt > 0) this.media.addEventListener("loadedmetadata", () => { this.media.currentTime = startAt; }, { once: true });
        this.media.load();
        this.setRate(sessionRate, { quiet: true });
        if (autoplay) void this.play();
        this.syncPlay(); this.tick();
    }
    destroy() {
        if (this.destroyed) return;
        this.destroyed = true;
        clearTimeout(this.idle);
        this.closeMenu();
        this.resizeObserver.disconnect();
        document.removeEventListener("keydown", this.keyListener, true);
        document.removeEventListener("fullscreenchange", this.fullscreenListener);
        document.removeEventListener("webkitfullscreenchange", this.fullscreenListener);
        if ((document.fullscreenElement || document.webkitFullscreenElement) === this.host) (document.exitFullscreen || document.webkitExitFullscreen)?.call(document)?.catch?.(() => {});
        if (document.pictureInPictureElement === this.media) document.exitPictureInPicture().catch(() => {});
        try { this.media.pause(); this.media.removeAttribute("src"); this.media.load(); } catch { /* nothing loaded */ }
        this.host.classList.remove("is-pseudo-fullscreen");
        document.documentElement.classList.remove("svp-pseudo-fullscreen-open");
    }
    duration() { return Number.isFinite(this.media.duration) ? this.media.duration : 0; }

    // Error screen: same size as the player, controls hidden
    fail(code) {
        this.failed = true;
        try { this.media.pause(); } catch { /* not playing */ }
        this.spinner.hidden = true; this.bigPlay.hidden = true; this.closeMenu();
        this.host.classList.add("has-error");
        const messages = { format: "playerErrFormat", decode: "playerErrDecode", network: "playerErrNetwork", generic: "playerErrGeneric" };
        this.error.querySelector(".svp-player-error-text").textContent = t(messages[code] || messages.generic);
        const actions = [];
        if (code !== "format") {
            actions.push(el("button", { type: "button", class: "mu-btn mu-btn-primary", onclick: () => this.retry() }, icon("refresh"), t("playerRetry")));
        }
        if (this.onDownload) actions.push(el("button", { type: "button", class: "mu-btn", onclick: () => this.onDownload() }, icon("download"), t("download")));
        this.error.querySelector(".svp-player-error-actions").replaceChildren(...actions);
        this.error.hidden = false;
    }
    retry() { this.load(this.media.currentTime || 0, true); }

    // ------------------------------------------------------------------ playback
    async play() {
        try { await this.media.play(); }
        catch (error) {
            if (error.name === "NotSupportedError") this.fail("format");
            else if (error.name === "NotAllowedError" && !this.media.muted) {
                this.media.muted = true;
                try { await this.media.play(); } catch { /* the person starts it */ }
            }
        }
    }
    toggle() {
        if (this.failed) return;
        if (this.media.paused || this.media.ended) void this.play();
        else this.media.pause();
        this.flashIcon(this.media.paused ? "pause" : "play_arrow");
    }
    seekBy(seconds) { if (this.failed || !this.duration()) return; this.media.currentTime = clamp(this.media.currentTime + seconds, 0, this.duration()); this.tick(); this.wake(); }
    seekTo(seconds) { if (this.failed || !this.duration()) return; this.media.currentTime = clamp(seconds, 0, this.duration()); this.tick(); this.wake(); }
    toggleMute() {
        this.media.muted = !this.media.muted;
        if (!this.media.muted && this.media.volume === 0) this.media.volume = 0.5;
    }
    flashIcon(name, side = "center") {
        this.flash.replaceChildren(icon(name));
        this.flash.dataset.side = side;
        this.flash.classList.remove("is-on"); void this.flash.offsetWidth; this.flash.classList.add("is-on");
    }
    // Speed: only reported as applied when the browser really plays at it
    setRate(value, { quiet = false } = {}) {
        const rate = Math.round(clamp(Number(value) || 1, MIN_RATE, MAX_RATE) * 100) / 100;
        const previous = this.media.playbackRate;
        let applied = true;
        try {
            for (const name of ["preservesPitch", "mozPreservesPitch", "webkitPreservesPitch"]) if (name in this.media) this.media[name] = this.preservePitch;
            this.media.defaultPlaybackRate = rate;
            this.media.playbackRate = rate;
        } catch { applied = false; }
        if (!applied || Math.abs(this.media.playbackRate - rate) > 0.001) {
            try { this.media.playbackRate = previous; } catch { this.media.playbackRate = 1; }
            if (!quiet) toast(t("playerSpeedUnsupported", { rate: rateLabel(rate) }), "error");
            this.syncRate();
            return false;
        }
        sessionRate = rate;
        this.syncRate();
        return true;
    }
    fullscreenElement() { return document.fullscreenElement || document.webkitFullscreenElement; }
    toggleFullscreen() {
        if (this.audio || this.failed && !this.isFullscreen()) return;
        if (this.pseudoFullscreen) { this.setPseudoFullscreen(false); return; }
        if (this.fullscreenElement() === this.host) { (document.exitFullscreen || document.webkitExitFullscreen).call(document)?.catch?.(() => {}); return; }
        if (this.host.requestFullscreen) this.host.requestFullscreen().catch(() => this.setPseudoFullscreen(true));
        else if (this.host.webkitRequestFullscreen) this.host.webkitRequestFullscreen();
        else this.setPseudoFullscreen(true); // iPhone: element full screen isn't available; fill the window instead of the native player
    }
    isFullscreen() { return this.pseudoFullscreen || this.fullscreenElement() === this.host; }
    setPseudoFullscreen(on) {
        this.pseudoFullscreen = on;
        this.host.classList.toggle("is-pseudo-fullscreen", on);
        document.documentElement.classList.toggle("svp-pseudo-fullscreen-open", on);
        this.syncFullscreen();
    }
    async togglePip() {
        const m = this.media;
        try {
            if (document.pictureInPictureElement === m) await document.exitPictureInPicture();
            else if (document.pictureInPictureEnabled && !m.disablePictureInPicture && m.requestPictureInPicture) {
                if (m.readyState < 1) await new Promise(resolve => m.addEventListener("loadedmetadata", resolve, { once: true }));
                await m.requestPictureInPicture();
            } else if (m.webkitSupportsPresentationMode?.("picture-in-picture")) {
                m.webkitSetPresentationMode(m.webkitPresentationMode === "picture-in-picture" ? "inline" : "picture-in-picture");
            } else toast(t("playerPipUnavailable"));
        } catch { toast(t("playerPipUnavailable")); }
        this.syncPip();
    }

    // ------------------------------------------------------------------ state sync
    showPreview(time, event) {
        const duration = this.duration();
        if (!duration) return;
        this.preview.hidden = false;
        this.preview.querySelector(".svp-seek-time").textContent = clock(time);
        const rect = this.seekbar.getBoundingClientRect(), width = this.preview.offsetWidth || 120;
        this.preview.style.left = clamp(event.clientX - rect.left - width / 2, 0, Math.max(0, rect.width - width)) + "px";
    }
    tick() {
        const time = this.media.currentTime || 0, duration = this.duration();
        const fraction = duration ? clamp(time / duration, 0, 1) : 0;
        this.played.style.inlineSize = fraction * 100 + "%";
        this.seekbar.style.setProperty("--progress", fraction);
        this.time.textContent = clock(time) + " / " + clock(duration);
        this.seekbar.setAttribute("aria-valuemax", String(Math.floor(duration)));
        this.seekbar.setAttribute("aria-valuenow", String(Math.floor(time)));
        this.seekbar.setAttribute("aria-valuetext", t("playerTimeOf", { current: clock(time), duration: clock(duration) }));
        this.syncBuffered();
        if (this.bigPlay && !this.media.paused) this.bigPlay.hidden = true;
    }
    syncBuffered() {
        const ranges = this.media.buffered, duration = this.duration(), time = this.media.currentTime;
        let end = 0;
        for (let i = 0; i < ranges.length; i++) if (ranges.start(i) <= time + 0.5) end = Math.max(end, ranges.end(i));
        this.buffered.style.inlineSize = duration ? Math.min(100, end / duration * 100) + "%" : "0";
    }
    syncPlay() {
        const paused = this.media.paused || this.media.ended;
        this.setIcon(this.buttons.play, paused ? "play_arrow" : "pause");
        this.label(this.buttons.play, paused ? "playerPlay" : "playerPause");
        this.bigPlay.hidden = this.audio || !paused || this.failed || this.media.currentTime > 0.1;
        this.host.classList.toggle("is-paused", paused);
    }
    syncVolume() {
        const m = this.media, level = m.muted ? 0 : m.volume;
        this.setIcon(this.buttons.mute, level === 0 ? "volume_off" : level < 0.5 ? "volume_down" : "volume_up");
        this.label(this.buttons.mute, m.muted ? "playerUnmute" : "playerMute");
        const value = String(Math.round(level * 100));
        for (const slider of [this.volume, this.menuVolume]) { slider.value = value; paintRange(slider); }
    }
    syncRate() {
        const rate = this.media.playbackRate;
        this.speedBadge.hidden = Math.abs(rate - 1) < 0.001;
        this.speedBadge.textContent = rateLabel(rate);
        if (this.menuPage === "speed") this.renderMenu("speed", false);
    }
    syncPip() {
        const on = document.pictureInPictureElement === this.media || this.media.webkitPresentationMode === "picture-in-picture";
        this.buttons.pip.setAttribute("aria-pressed", String(on));
        this.label(this.buttons.pip, on ? "playerExitPip" : "playerPip");
    }
    syncFullscreen() {
        const on = this.isFullscreen();
        this.host.classList.toggle("is-fullscreen", on);
        this.setIcon(this.buttons.fullscreen, on ? "fullscreen_exit" : "fullscreen");
        this.label(this.buttons.fullscreen, on ? "playerExitFullscreen" : "playerFullscreen");
        this.wake();
    }

    // ------------------------------------------------------------------ controls visibility
    showControls(stay) { this.host.classList.remove("is-idle"); clearTimeout(this.idle); if (!stay) this.hideSoon(); }
    wake() { this.showControls(this.media.paused); }
    hideSoon(delay = 3000) {
        clearTimeout(this.idle);
        if (this.audio) return;
        this.idle = setTimeout(() => {
            // Controls stay while paused, while the menu is open, or while keyboard focus is in them
            if (this.media.paused || !this.menu.hidden || this.controls.contains(document.activeElement) && document.activeElement.matches(":focus-visible")) return;
            this.host.classList.add("is-idle");
        }, delay);
    }

    // ------------------------------------------------------------------ keyboard
    key(event) {
        const host = this.host;
        if (this.destroyed || !host.isConnected || host.closest("[hidden]") || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
        // Only while this player's preview has focus, and never while typing or in a dialog or menu above it
        const scope = host.closest(".drive-preview") || host;
        if (!scope.contains(event.target) && event.target !== document.body) return;
        if (typing(event.target) || this.menu.contains(event.target) || menuOpen()) return;
        const inside = host.contains(event.target);
        const key = event.key, lower = key.length === 1 ? key.toLowerCase() : key;
        const done = () => { event.preventDefault(); event.stopPropagation(); this.wake(); };
        if (this.failed && lower !== "f") return;
        if (key === " " && event.target.closest("button, a, [role=slider], input")) return;
        const onRange = event.target.closest?.("input[type=range]");
        if (key === " " || lower === "k") { done(); this.toggle(); }
        else if (lower === "j") { done(); this.seekBy(-10); this.flashIcon("fast_rewind", "start"); }
        else if (lower === "l") { done(); this.seekBy(10); this.flashIcon("fast_forward", "end"); }
        // Arrows seek inside the player; outside it they keep moving between files
        else if (inside && key === "ArrowLeft" && event.target !== this.seekbar && !onRange) { done(); this.seekBy(isRtl(host) ? 5 : -5); }
        else if (inside && key === "ArrowRight" && event.target !== this.seekbar && !onRange) { done(); this.seekBy(isRtl(host) ? -5 : 5); }
        else if (inside && key === "ArrowUp" && !onRange) { done(); this.media.muted = false; this.media.volume = clamp(this.media.volume + 0.05, 0, 1); }
        else if (inside && key === "ArrowDown" && !onRange) { done(); this.media.volume = clamp(this.media.volume - 0.05, 0, 1); }
        else if (lower === "m") { done(); this.toggleMute(); }
        else if (lower === "c" && this.tracks.length) { done(); this.toggleCaptions(); }
        else if (lower === "f" && !this.audio) { done(); this.toggleFullscreen(); }
        else if (key === "Escape" && this.pseudoFullscreen) { done(); this.setPseudoFullscreen(false); }
        else if (inside && key === "Home") { done(); this.seekTo(0); }
        else if (inside && key === "End") { done(); this.seekTo(this.duration()); }
        else if (/^[0-9]$/.test(key)) { done(); this.seekTo(this.duration() * Number(key) / 10); }
        else if (key === ">") { done(); this.setRate(PRESETS.find(item => item > this.media.playbackRate + 0.001) || MAX_RATE); }
        else if (key === "<") { done(); this.setRate([...PRESETS].reverse().find(item => item < this.media.playbackRate - 0.001) || MIN_RATE); }
    }

    // ------------------------------------------------------------------ settings menu
    toggleMenu() { this.menu.hidden ? this.renderMenu("main", true) : this.closeMenu(true); }
    closeMenu(focus = false) {
        if (this.menu.hidden) return;
        this.menu.hidden = true; this.menuPage = null;
        if (this.outsideListener) { document.removeEventListener("pointerdown", this.outsideListener, true); this.outsideListener = null; }
        if (this.menu.parentNode !== this.host) this.host.append(this.menu);
        this.menu.classList.remove("svp-menu-sheet");
        this.menu.style.maxBlockSize = "";
        this.host.closest(".drive-preview")?.classList.remove("svp-sheet-open");
        if (this.previewing) this.syncCaptionPreview();
        this.buttons.settings.setAttribute("aria-expanded", "false");
        if (focus) this.buttons.settings.focus();
        this.hideSoon();
    }
    menuKey(event) {
        const items = [...this.menu.querySelectorAll(".svp-menu-item:not([disabled]), .svp-menu-back")];
        if (event.target.matches?.("input[type=range]") && ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) { event.stopPropagation(); return; }
        const index = items.indexOf(document.activeElement);
        if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); if (this.menuPage !== "main") this.renderMenu(this.menuPage.startsWith("cap-") ? "captionStyle" : "main", true); else this.closeMenu(true); }
        else if (event.key === "ArrowDown" && index >= 0) { event.preventDefault(); event.stopPropagation(); items[(index + 1) % items.length].focus(); }
        else if (event.key === "ArrowUp" && index >= 0) { event.preventDefault(); event.stopPropagation(); items[(index - 1 + items.length) % items.length].focus(); }
        else if (["ArrowLeft", "ArrowRight"].includes(event.key)) event.stopPropagation();
    }
    item(label, value, onClick, { iconName, iconNode, checked, submenu = false, role = "menuitem" } = {}) {
        const rtl = isRtl(this.host);
        const node = el("button", { type: "button", class: "svp-menu-item", role, "aria-checked": checked === undefined ? null : String(checked) },
            iconNode || (iconName ? icon(iconName) : null),
            el("span", { class: "svp-menu-label", text: label }),
            value !== undefined && value !== null ? el("span", { class: "svp-menu-value", text: value }) : null,
            submenu ? icon(rtl ? "chevron_left" : "chevron_right") : checked ? icon("check") : null);
        node.addEventListener("click", onClick);
        return node;
    }
    // A short player (a phone in portrait) shows the menu as a sheet over the preview so it has room
    placeMenu() {
        const sheet = this.host.clientHeight < 380 && !this.isFullscreen();
        const parent = sheet ? (this.host.closest(".drive-preview") || document.body) : this.host;
        this.menu.classList.toggle("svp-menu-sheet", sheet);
        if (this.menu.parentNode !== parent) parent.append(this.menu);
        // The player moves to the top and the sheet fills the space below it, so the video stays clear
        const overlay = this.host.closest(".drive-preview");
        overlay?.classList.toggle("svp-sheet-open", sheet);
        this.menu.style.maxBlockSize = "";
        if (sheet) requestAnimationFrame(() => {
            const room = innerHeight - this.host.getBoundingClientRect().bottom - 16;
            this.menu.style.maxBlockSize = Math.max(260, Math.min(room, innerHeight * 0.7)) + "px";
        });
        if (sheet && !this.outsideListener) {
            this.outsideListener = event => { if (!this.menu.contains(event.target) && !this.buttons.settings.contains(event.target)) this.closeMenu(); };
            document.addEventListener("pointerdown", this.outsideListener, true);
        }
    }
    renderMenu(page, focus = true) {
        this.menuPage = page;
        if (this.menu.hidden) this.placeMenu();
        this.menu.hidden = false;
        this.buttons.settings.setAttribute("aria-expanded", "true");
        this.showControls(true);
        const nodes = [];
        const rtl = isRtl(this.host);
        if (page === "main") {
            // Controls that don't fit the bar at this size move into the menu
            const displaced = (button, handler) => {
                if (button.hidden || button.getClientRects().length) return;
                nodes.push(this.item(t(button.dataset.labelKey), null, () => { this.closeMenu(true); handler(); }, { iconNode: button.querySelector(".mu-icon").cloneNode(true) }));
            };
            displaced(this.buttons.back, () => this.seekBy(-10));
            displaced(this.buttons.forward, () => this.seekBy(10));
            displaced(this.buttons.mute, () => this.toggleMute());
            displaced(this.buttons.pip, () => this.togglePip());
            if (!this.volume.getClientRects().length) nodes.push(el("label", { class: "svp-menu-volume" }, el("span", { text: t("playerVolume") }), this.menuVolume));
            nodes.push(this.item(t("playerSpeed"), Math.abs(this.media.playbackRate - 1) < 0.001 ? t("playerSpeedNormal") : rateLabel(this.media.playbackRate), () => this.renderMenu("speed"), { iconName: "speed", submenu: true }));
            if (this.tracks.length) nodes.push(this.item(t("playerCaptions"), this.captionsOn && this.track ? this.track.label : t("playerCaptionsOff"), () => this.renderMenu("captions"), { iconName: "closed_caption", submenu: true }));
            if (this.tracks.length) nodes.push(this.item(t("playerCaptionStyle"), null, () => this.renderMenu("captionStyle"), { iconName: "format_size", submenu: true }));
            nodes.push(this.item(t("playerLoop"), null, () => { this.media.loop = !this.media.loop; this.renderMenu("main", false); }, { iconName: "repeat", role: "menuitemcheckbox", checked: this.media.loop }));
        } else if (page === "speed") {
            nodes.push(this.back("playerSpeed", "main"), this.speedPanel());
            for (const rate of PRESETS) nodes.push(this.item(rate === 1 ? t("playerSpeedNormal") : rateLabel(rate), null, () => this.setRate(rate), { role: "menuitemradio", checked: Math.abs(this.media.playbackRate - rate) < 0.001 }));
        } else if (page === "captions") {
            nodes.push(this.back("playerCaptions", "main"));
            nodes.push(this.item(t("playerCaptionsOff"), null, () => this.selectTrack(null), { role: "menuitemradio", checked: !this.captionsOn }));
            for (const track of this.tracks) nodes.push(this.item(track.label, null, () => this.selectTrack(track), { role: "menuitemradio", checked: this.captionsOn && this.track === track }));
        } else if (page === "captionStyle") {
            nodes.push(...this.captionStylePage());
        } else if (page.startsWith("cap-")) {
            nodes.push(...this.captionChoicePage(page));
        }
        const active = focus ? -1 : this.menu.contains(document.activeElement) ? [...this.menu.querySelectorAll("button, input")].indexOf(document.activeElement) : -1;
        this.menu.replaceChildren(...nodes);
        this.menu.dataset.page = page;
        this.syncCaptionPreview();
        const focusables = [...this.menu.querySelectorAll("button, input")];
        if (focus) (this.menu.querySelector("[aria-checked=true]") || focusables[page === "main" ? 0 : 1] || focusables[0])?.focus();
        else if (active >= 0) focusables[active]?.focus();
    }
    back(titleKey, target) {
        const node = el("button", { type: "button", class: "svp-menu-back" }, icon(isRtl(this.host) ? "chevron_right" : "chevron_left"), el("span", { text: t(titleKey) }));
        node.addEventListener("click", () => this.renderMenu(target, true));
        return node;
    }
    styleSlider(labelKey, name, min, max, step, format) {
        const value = el("output", { class: "svp-menu-value", text: format(this.captionStyle[name]) });
        const input = el("input", { type: "range", class: "mu-range", min: String(min), max: String(max), step: String(step), value: String(this.captionStyle[name]), "aria-label": t(labelKey) });
        paintRange(input);
        input.addEventListener("input", () => { value.textContent = format(Number(input.value)); paintRange(input); this.setCaptionStyle({ [name]: Number(input.value) }); });
        return el("label", { class: "svp-menu-slider" }, el("span", { class: "svp-menu-slider-head" }, el("span", { text: t(labelKey) }), value), input);
    }
    styleSwitch(labelKey, name) {
        const input = el("input", { type: "checkbox", role: "switch", checked: this.captionStyle[name] ? true : undefined });
        input.addEventListener("change", () => this.setCaptionStyle({ [name]: input.checked }));
        return el("label", { class: "svp-speed-pitch svp-menu-switch" }, el("span", { class: "mu-switch" }, input, el("span", { class: "mu-switch-track" })), el("span", { text: t(labelKey) }));
    }
    captionStylePage() {
        const s = this.captionStyle;
        const percent = value => new Intl.NumberFormat(currentLocale(), { style: "percent" }).format(value / 100);
        const colorName = COLORS.find(([hex]) => hex.toLowerCase() === String(s.color).toLowerCase())?.[1];
        const nodes = [
            this.back("playerCaptionStyle", "main"),
            this.item(t("capPreset"), t(PRESET_LABELS[s.preset] || "capPresetCustom"), () => this.renderMenu("cap-preset"), { iconName: "style", submenu: true }),
            this.styleSlider("capSize", "size", 50, 200, 10, percent),
            this.item(t("capFont"), t(FONT_LABELS[s.font] || "capFontMunetios"), () => this.renderMenu("cap-font"), { iconName: "font_download", submenu: true }),
            this.item(t("capColor"), colorName ? t(colorName) : s.color, () => this.renderMenu("cap-color"), { iconName: "format_color_text", submenu: true }),
            this.item(t("capBackground"), t(BACKGROUNDS[s.appearance] || "capBgSolid"), () => this.renderMenu("cap-background"), { iconName: "format_color_fill", submenu: true }),
        ];
        if (s.appearance === "solid") nodes.push(this.styleSlider("capBgOpacity", "backgroundOpacity", 0, 100, 5, percent));
        nodes.push(
            this.item(t("capPosition"), t(PLACEMENTS[s.placement] || "capBottom"), () => this.renderMenu("cap-position"), { iconName: "vertical_align_bottom", submenu: true }),
            this.styleSwitch("capShadow", "shadow"),
            this.styleSwitch("capOutline", "outline"),
            this.item(t("capReset"), null, () => { this.applyPreset("default"); this.renderMenu("captionStyle", false); }, { iconName: "restart_alt" }));
        return nodes;
    }
    captionChoicePage(page) {
        const s = this.captionStyle;
        const choose = (patch, preset = false) => () => { if (preset) this.applyPreset(patch); else this.setCaptionStyle(patch); this.renderMenu(page, false); };
        const radio = (label, checked, onClick, extra = {}) => this.item(label, null, onClick, { role: "menuitemradio", checked, ...extra });
        if (page === "cap-preset") return [this.back("capPreset", "captionStyle"), ...Object.entries(PRESET_LABELS).map(([name, key]) => radio(t(key), s.preset === name, choose(name, true)))];
        if (page === "cap-font") return [this.back("capFont", "captionStyle"), ...Object.entries(FONT_LABELS).map(([name, key]) => {
            const node = radio(t(key), s.font === name, choose({ font: name }));
            node.querySelector(".svp-menu-label").style.fontFamily = Captions?.fonts?.[name] || "";
            return node;
        })];
        if (page === "cap-color") return [this.back("capColor", "captionStyle"), ...COLORS.map(([hex, key]) =>
            radio(t(key), String(s.color).toLowerCase() === hex.toLowerCase(), choose({ color: hex }), { iconNode: el("span", { class: "svp-color-dot", style: { background: hex }, "aria-hidden": "true" }) }))];
        if (page === "cap-background") return [this.back("capBackground", "captionStyle"), ...Object.entries(BACKGROUNDS).map(([name, key]) => radio(t(key), s.appearance === name, choose({ appearance: name })))];
        if (page === "cap-position") return [this.back("capPosition", "captionStyle"), ...Object.entries(PLACEMENTS).map(([name, key]) => radio(t(key), s.placement === name, choose({ placement: name })))];
        return [this.back("playerCaptionStyle", "main")];
    }
    speedPanel() {
        const rate = this.media.playbackRate;
        const output = el("output", { class: "svp-speed-value", text: rateLabel(rate) });
        const slider = el("input", { type: "range", class: "mu-range svp-speed-slider", min: "0", max: "1000", step: "1", value: String(rateToSlider(rate)), "aria-label": t("playerSpeed") });
        paintRange(slider);
        slider.addEventListener("input", () => { output.textContent = rateLabel(sliderToRate(Number(slider.value))); paintRange(slider); });
        slider.addEventListener("change", () => this.setRate(sliderToRate(Number(slider.value))));
        const input = el("input", { type: "number", class: "mu-input svp-speed-input", min: String(MIN_RATE), max: String(MAX_RATE), step: "0.01", value: String(rate), inputmode: "decimal", "aria-label": t("playerSpeedCustom") });
        input.addEventListener("change", () => { const value = Number(input.value); if (Number.isFinite(value) && value >= MIN_RATE && value <= MAX_RATE) this.setRate(value); else input.value = String(this.media.playbackRate); });
        input.addEventListener("keydown", event => { if (event.key === "Enter") input.dispatchEvent(new Event("change")); });
        const step = delta => this.setRate(Math.round((this.media.playbackRate + delta) * 100) / 100);
        const minus = el("button", { type: "button", class: "mu-icon-btn svp-speed-step", "aria-label": t("playerSlower"), "data-tooltip": t("playerSlower") }, icon("remove"));
        minus.addEventListener("click", () => step(this.media.playbackRate <= 1 ? -0.05 : -0.25));
        const plus = el("button", { type: "button", class: "mu-icon-btn svp-speed-step", "aria-label": t("playerFaster"), "data-tooltip": t("playerFaster") }, icon("add"));
        plus.addEventListener("click", () => step(this.media.playbackRate < 1 ? 0.05 : 0.25));
        const reset = el("button", { type: "button", class: "mu-btn svp-speed-reset", text: t("playerSpeedReset") });
        reset.addEventListener("click", () => this.setRate(1));
        const toggle = el("input", { type: "checkbox", role: "switch", checked: this.preservePitch || undefined });
        toggle.addEventListener("change", () => {
            this.preservePitch = toggle.checked;
            store.set("drive-player-pitch", this.preservePitch);
            this.setRate(this.media.playbackRate, { quiet: true });
        });
        const pitch = el("label", { class: "svp-speed-pitch" }, el("span", { class: "mu-switch" }, toggle, el("span", { class: "mu-switch-track" })), el("span", { text: t("playerPreservePitch") }));
        return el("div", { class: "svp-speed-panel" }, el("div", { class: "svp-speed-head" }, minus, output, plus), slider, el("div", { class: "svp-speed-row" }, input, reset), pitch);
    }
}

// Returns the player element. Aborting `signal` stops playback and removes its listeners.
export function mediaPlayer(options) {
    return new MediaPlayer(options).host;
}
