/*!
 * SuperVidPlayer player extras (svp-player-extras.js), a plugin for SVPPlayer (svp-player.js)
 *
 *   A-B loop            [ sets A, ] sets B, \ clears (and Settings > A-B loop)
 *   Screenshot          Shift+S (and Settings > Save screenshot): PNG of the current frame
 *   Stats for nerds     Shift+D (and Settings): resolution, quality, codec, bandwidth, buffer, frames
 *   Volume boost        Settings > Volume boost: up to 300% through Web Audio
 *   Ambient mode        a soft glow around the player sampled from the picture (options.ambient)
 *   Shortcuts overlay   ? (and Settings > Keyboard shortcuts), works in full screen
 *   System PiP          Settings > Picture-in-picture (system)
 *   Sleep timer         window "svp-wellbeing-sleep" event fades the sound out and pauses
 * Strings live in svp-player-extra-i18n.js (svpPx* keys).
 */
(function () {
  "use strict";
  const Player = window.SVPPlayer;
  if (!Player || !Player.plugins || Player.extrasInstalled) return;
  Player.extrasInstalled = true;
  const ui = window.MunetiosExpressive;
  const { h, store, clamp, clock, rateLabel, typing } = window.SVPPlayerTools;
  const BOOSTS = [1, 1.5, 2, 2.5, 3];
  const percent = value => new Intl.NumberFormat(ui.locale, { style: "percent", maximumFractionDigits: 0 }).format(value);
  const number = (value, digits = 0) => new Intl.NumberFormat(ui.locale, { maximumFractionDigits: digits, minimumFractionDigits: digits }).format(value);
  const reduceMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
  const SHORTCUTS = [
    [["K", "Space"], "svpPxKeyPlay"],
    [["←", "→"], "svpPxKeySeek5"],
    [["J", "L"], "svpPxKeySeek10"],
    [[",", "."], "svpPxKeyFrame"],
    [["↑", "↓"], "svpPxKeyVolume"],
    [["M"], "svpPxKeyMute"],
    [["C"], "svpPxKeyCaptions"],
    [["F"], "svpPxKeyFullscreen"],
    [["T"], "svpPxKeyTheater"],
    [["I"], "svpPxKeyMini"],
    [["<", ">"], "svpPxKeySpeed"],
    [["0–9"], "svpPxKeyJump"],
    [["Home", "End"], "svpPxKeyStartEnd"],
    [["Shift+P", "Shift+N"], "svpPxKeyNextPrev"],
    [["["], "svpPxKeyLoopA"],
    [["]"], "svpPxKeyLoopB"],
    [["\\"], "svpPxKeyLoopClear"],
    [["Shift+S"], "svpPxKeyScreenshot"],
    [["Shift+D"], "svpPxStats"],
    [["?"], "svpPxKeyHelp"],
  ];

  function extras(player) {
    if (player.options.editorPreview) return null;
    const media = player.media, host = player.host;
    const listeners = new AbortController();
    const on = (target, type, handler, options = {}) => target.addEventListener(type, handler, { ...options, signal: listeners.signal });
    const state = { a: null, b: null, boost: 1, ambient: store.get("svp-ambient", true), stats: false };

    // ------------------------------------------------------------ A-B loop
    const abRange = h("span", { class: "svp-ab-range", hidden: true, "aria-hidden": "true" });
    player.seekbar.querySelector(".svp-seek-track")?.append(abRange);
    let abTimer = null;
    function syncAb() {
      const duration = player.duration();
      const active = state.a !== null && state.b !== null && duration > 0;
      abRange.hidden = state.a === null || !duration;
      if (!abRange.hidden) {
        const end = state.b ?? state.a;
        abRange.style.insetInlineStart = (state.a / duration * 100) + "%";
        abRange.style.inlineSize = Math.max(0.4, (end - state.a) / duration * 100) + "%";
      }
      clearInterval(abTimer);
      abTimer = null;
      if (active && !media.paused) abTimer = setInterval(checkAb, 80);
      if (player.menuPage) player.renderMenu(player.menuPage, false);
    }
    function checkAb() {
      if (state.a === null || state.b === null) return;
      if (media.currentTime >= state.b || media.currentTime < state.a - 0.5) media.currentTime = state.a;
    }
    function setA() {
      state.a = media.currentTime;
      if (state.b !== null && state.b <= state.a + 0.2) state.b = null;
      ui.toast(ui.t("svpPxAbStartSet", { time: clock(state.a) }), { icon: "flag" });
      syncAb();
    }
    function setB() {
      const t = media.currentTime;
      if (state.a === null || t <= state.a + 0.2) state.a = state.a !== null && t <= state.a + 0.2 ? Math.max(0, t - 5) : 0;
      state.b = Math.max(t, state.a + 0.5);
      ui.toast(ui.t("svpPxAbEndSet", { start: clock(state.a), end: clock(state.b) }), { icon: "repeat" });
      if (media.currentTime >= state.b) media.currentTime = state.a;
      syncAb();
    }
    function clearAb(quiet = false) {
      const had = state.a !== null;
      state.a = state.b = null;
      syncAb();
      if (had && !quiet) ui.toast(ui.t("svpPxAbCleared"), { icon: "repeat" });
    }
    on(media, "play", syncAb);
    on(media, "pause", syncAb);
    on(media, "timeupdate", checkAb);
    on(media, "durationchange", syncAb);

    // ------------------------------------------------------------ screenshot
    async function screenshot() {
      try {
        if (!media.videoWidth) throw new Error("not ready");
        const canvas = document.createElement("canvas");
        canvas.width = media.videoWidth; canvas.height = media.videoHeight;
        canvas.getContext("2d").drawImage(media, 0, 0, canvas.width, canvas.height);
        const blob = await new Promise((resolve, reject) => canvas.toBlob(value => value ? resolve(value) : reject(new Error("empty")), "image/png"));
        const name = String(player.video?.title || "SuperVidPlayer").replace(/[\\/:*?"<>|]+/g, " ").trim().slice(0, 80) || "SuperVidPlayer";
        const link = h("a", { href: URL.createObjectURL(blob), download: name + " " + clock(media.currentTime).replace(/:/g, "-") + ".png" });
        document.body.append(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(link.href), 4000);
        player.flashIcon("camera");
        ui.toast(ui.t("svpPxScreenshotSaved"), { icon: "camera" });
      } catch { ui.toast(ui.t("svpPxScreenshotFailed"), { type: "error" }); }
    }

    // ------------------------------------------------------------ stats for nerds
    const statsList = h("dl", { class: "svp-stats-list" });
    const statsClose = h("button", { type: "button", class: "mx-icon-btn mx-icon-btn-sm svp-stats-close", label: "close" }, [ui.icon("x")]);
    const stats = h("section", { class: "svp-stats liquid-glass", hidden: true, role: "region", "aria-labelledby": "svpStatsTitle" }, [
      h("div", { class: "svp-stats-head" }, [h("h2", { id: "svpStatsTitle", i18n: "svpPxStats" }), statsClose]),
      statsList,
    ]);
    on(stats, "click", event => event.stopPropagation());
    on(statsClose, "click", () => toggleStats(false));
    let statsTimer = null;
    function bufferAhead() {
      const ranges = media.buffered, t = media.currentTime;
      for (let i = 0; i < ranges.length; i++) if (t >= ranges.start(i) - 0.3 && t < ranges.end(i)) return ranges.end(i) - t;
      return 0;
    }
    function renderStats() {
      const stream = player.stream, quality = media.getVideoPlaybackQuality?.();
      const na = ui.t("svpPxStatsUnknown");
      const rows = [
        ["svpPxStatsVideoId", player.video?.id ?? na],
        ["svpPxStatsViewport", Math.round(host.clientWidth) + "×" + Math.round(host.clientHeight) + " · " + number(window.devicePixelRatio || 1, 2) + "×"],
        ["svpPxStatsResolution", media.videoWidth ? media.videoWidth + "×" + media.videoHeight : na],
        ["playerQuality", stream?.current ? stream.current.label + (player.quality === "auto" ? " · " + ui.t("playerQualityAuto") : "") : player.source?.kind === "progressive" ? ui.t("playerQualityOriginal") : na],
        ["svpPxStatsCodec", stream?.current?.mime || (player.source?.kind === "progressive" ? "video/mp4" : na)],
        ["svpPxStatsConnection", stream?.bandwidth ? ui.t("svpPxStatsMbps", { n: number(stream.bandwidth / 1e6, 1) }) : na],
        ["svpPxStatsBuffer", ui.t("svpPxStatsSeconds", { n: number(bufferAhead(), 1) })],
        ["svpPxStatsFrames", quality ? ui.t("svpPxStatsDroppedOf", { dropped: number(quality.droppedVideoFrames), total: number(quality.totalVideoFrames) }) : na],
        ["svpPxStatsFps", player.fps ? number(player.fps, 0) : na],
        ["playerSpeed", rateLabel(media.playbackRate)],
        ["playerVolume", media.muted ? ui.t("playerMute") : percent(media.volume * state.boost)],
      ];
      statsList.replaceChildren(...rows.flatMap(([key, value]) => [h("dt", { text: ui.t(key) }), h("dd", { dir: "ltr", text: String(value) })]));
    }
    function toggleStats(open = !state.stats) {
      state.stats = open;
      stats.hidden = !open;
      clearInterval(statsTimer);
      if (open) { renderStats(); statsTimer = setInterval(renderStats, 500); ui.translate(stats); }
      if (player.menuPage) player.renderMenu(player.menuPage, false);
    }

    // ------------------------------------------------------------ volume boost (Web Audio)
    let audio = null;
    function setBoost(value) {
      const boost = BOOSTS.includes(value) ? value : 1;
      if (boost > 1 && !audio) {
        const Context = window.AudioContext || window.webkitAudioContext;
        if (!Context) { ui.toast(ui.t("svpPxBoostUnavailable"), { type: "error" }); return; }
        try {
          const context = new Context();
          const source = context.createMediaElementSource(media);
          const gain = context.createGain();
          const limiter = context.createDynamicsCompressor();
          limiter.threshold.value = -3; limiter.knee.value = 0; limiter.ratio.value = 20; limiter.attack.value = 0.003; limiter.release.value = 0.25;
          source.connect(gain).connect(limiter).connect(context.destination);
          audio = { context, gain };
        } catch { ui.toast(ui.t("svpPxBoostUnavailable"), { type: "error" }); return; }
      }
      state.boost = boost;
      if (audio) { audio.gain.gain.value = boost; if (audio.context.state === "suspended") audio.context.resume().catch(() => {}); }
      if (player.menuPage) player.renderMenu(player.menuPage, false);
    }
    on(media, "play", () => { if (audio?.context.state === "suspended") audio.context.resume().catch(() => {}); });

    // ------------------------------------------------------------ ambient mode
    let ambient = null, ambientTimer = null;
    if (player.options.ambient && host.parentElement) {
      ambient = h("canvas", { class: "svp-ambient", width: "16", height: "9", "aria-hidden": "true" });
      host.parentElement.classList.add("has-ambient");
      host.before(ambient);
    }
    function drawAmbient() {
      if (!ambient || !state.ambient || !media.videoWidth || document.hidden) return;
      const vertical = media.videoHeight > media.videoWidth;
      const w = vertical ? 9 : 16, hgt = vertical ? 16 : 9;
      if (ambient.width !== w || ambient.height !== hgt) { ambient.width = w; ambient.height = hgt; }
      try { ambient.getContext("2d").drawImage(media, 0, 0, w, hgt); ambient.classList.add("is-on"); } catch { ambient.classList.remove("is-on"); }
    }
    function syncAmbient() {
      clearInterval(ambientTimer);
      ambientTimer = null;
      if (!ambient) return;
      ambient.hidden = !state.ambient;
      if (!state.ambient) { ambient.classList.remove("is-on"); return; }
      drawAmbient();
      if (!media.paused) ambientTimer = setInterval(drawAmbient, reduceMotion() ? 2000 : 500);
    }
    for (const type of ["play", "pause", "seeked", "loadeddata"]) on(media, type, syncAmbient);

    // ------------------------------------------------------------ keyboard shortcuts overlay
    const helpClose = h("button", { type: "button", class: "mx-btn svp-help-close" }, [h("span", { i18n: "close" })]);
    const help = h("div", { class: "svp-help liquid-glass", role: "dialog", "aria-modal": "true", "aria-labelledby": "svpPlayerHelpTitle", hidden: true }, [
      h("div", { class: "svp-help-head" }, [h("span", { class: "mx-shape mx-shape-cookie", "aria-hidden": "true" }, [ui.icon("keyboard")]), h("h2", { id: "svpPlayerHelpTitle", i18n: "svpKeyboardShortcuts" })]),
      h("ul", { class: "svp-help-list" }, SHORTCUTS.map(([keys, label]) => h("li", { class: "svp-help-row" }, [
        h("span", { class: "svp-help-label", i18n: label }),
        h("span", { class: "svp-help-keys", dir: "ltr" }, keys.map(name => h("kbd", { class: "mu-kbd", text: name }))),
      ]))),
      h("div", { class: "svp-help-actions" }, [helpClose]),
    ]);
    let helpReturn = null;
    on(help, "click", event => event.stopPropagation());
    on(helpClose, "click", () => closeHelp());
    on(help, "keydown", event => {
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); closeHelp(); return; }
      if (event.key !== "Tab") return;
      const items = [...help.querySelectorAll("button")];
      const first = items[0], last = items.at(-1);
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    });
    function openHelp() {
      player.closeMenu();
      helpReturn = document.activeElement;
      help.hidden = false;
      host.classList.add("has-overlay");
      ui.translate(help);
      player.showControls(true);
      helpClose.focus({ preventScroll: true });
    }
    function closeHelp() {
      if (help.hidden) return;
      help.hidden = true;
      host.classList.remove("has-overlay");
      (helpReturn && helpReturn.isConnected ? helpReturn : host).focus({ preventScroll: true });
      player.hideSoon();
    }
    // "?" opens the player's own list while the watch page is showing (before the site-wide shortcuts dialog)
    on(window, "keydown", event => {
      if (event.key !== "?" || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
      if (!host.isConnected || host.closest("[hidden]") && !host.classList.contains("is-miniplayer")) return;
      if (typing(event.target) || document.querySelector(".mu-modal:not([hidden]), .mx-menu:not([hidden]), .mx-sheet.is-open, .mx-side-sheet.is-open")) return;
      event.preventDefault();
      event.stopPropagation();
      if (help.hidden) openHelp(); else closeHelp();
    }, { capture: true });

    // ------------------------------------------------------------ sleep timer (Digital wellbeing)
    let fade = null;
    on(window, "svp-wellbeing-sleep", event => {
      if (!host.isConnected || media.paused || fade) return;
      const seconds = Number(event.detail?.fadeSeconds);
      const duration = Number.isFinite(seconds) ? clamp(seconds, 0, 30) : 4;
      const start = media.volume, began = performance.now();
      const finish = () => {
        fade = null;
        media.pause();
        media.volume = start;
        ui.toast(ui.t("svpPxSleepPaused"), { icon: "moon" });
      };
      if (!duration || media.muted) { finish(); return; }
      const step = () => {
        const progress = (performance.now() - began) / (duration * 1000);
        if (progress >= 1 || media.paused) { cancelAnimationFrame(fade); finish(); return; }
        media.volume = start * (1 - progress);
        fade = requestAnimationFrame(step);
      };
      fade = requestAnimationFrame(step);
    });

    host.append(stats, help);
    ui.translate(stats); ui.translate(help); ui.enhance(help);

    // ------------------------------------------------------------ extension interface
    const nativePip = () => player.nativePipMenu({ preventDefault() {}, stopPropagation() {} });
    return {
      pages: ["abloop", "boost"],
      pageTitle: page => page === "abloop" ? "svpPxAbLoop" : "svpPxBoost",
      page(page) {
        if (page === "boost") {
          return BOOSTS.map(value => player.item(h("span", { text: value === 1 ? ui.t("svpPxOff") : percent(value) }), null, () => setBoost(value), { role: "menuitemradio", checked: state.boost === value }));
        }
        return [
          player.item("svpPxKeyLoopA", state.a !== null ? clock(state.a) : null, () => setA(), { icon: "flag" }),
          player.item("svpPxKeyLoopB", state.b !== null ? clock(state.b) : null, () => setB(), { icon: "flag-triangle-right" }),
          player.item("svpPxKeyLoopClear", null, () => clearAb(), { icon: "x", disabled: state.a === null }),
        ];
      },
      menu() {
        const loop = state.a !== null && state.b !== null ? clock(state.a) + "–" + clock(state.b) : ui.t("svpPxOff");
        const items = [
          player.menuLink("abloop", "svpPxAbLoop", loop, "repeat-2"),
          player.menuLink("boost", "svpPxBoost", state.boost === 1 ? ui.t("svpPxOff") : percent(state.boost), "volume-2"),
          player.item("svpPxScreenshot", null, () => { player.closeMenu(true); void screenshot(); }, { icon: "camera" }),
          player.item("svpPxStats", null, () => toggleStats(), { icon: "activity", role: "menuitemcheckbox", checked: state.stats }),
        ];
        if (ambient) items.push(player.item("svpPxAmbient", null, () => { state.ambient = !state.ambient; store.set("svp-ambient", state.ambient); syncAmbient(); player.renderMenu("more", false); }, { icon: "sun", role: "menuitemcheckbox", checked: state.ambient }));
        if (document.pictureInPictureEnabled || media.webkitSupportsPresentationMode) items.push(player.item("svpPxNativePip", null, () => { player.closeMenu(); void nativePip(); }, { icon: "picture-in-picture" }));
        items.push(player.item("svpKeyboardShortcuts", null, () => openHelp(), { icon: "keyboard" }));
        return items;
      },
      key(event, key, lower, done) {
        if (!help.hidden) return true; // the overlay handles its own keys
        if (key === "[") { done(); setA(); return true; }
        if (key === "]") { done(); setB(); return true; }
        if (key === "\\") { done(); clearAb(); return true; }
        if (key === "S" && event.shiftKey) { done(); void screenshot(); return true; }
        if (key === "D" && event.shiftKey) { done(); toggleStats(); return true; }
        if (key === "Escape" && state.stats) { done(); toggleStats(false); return true; }
        return false;
      },
      load() { clearAb(true); if (ambient) ambient.classList.remove("is-on"); },
      reset() { clearInterval(abTimer); },
      destroy() {
        listeners.abort();
        clearInterval(abTimer); clearInterval(statsTimer); clearInterval(ambientTimer);
        if (fade) cancelAnimationFrame(fade);
        ambient?.parentElement?.classList.remove("has-ambient");
        ambient?.remove();
        audio?.context.close().catch(() => {});
      },
    };
  }

  Player.plugins.push(extras);
})();
