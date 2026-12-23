/*!
 * SuperVidPlayer for Android and iOS (svp-app.js). Runs before the web client's own scripts, on both platforms:
 *   - Android bundles it into the page (scripts/build-web.mjs); iOS injects it at document start.
 *   - Rebuilds the bottom navigation with Expressive UI, adds the Library sheet and the minimize button,
 *     and connects what a WebView lacks (sharing, voice search, saving files) to the native shell.
 * Native shell → page: window.SVPApp.back(), .setInsets(), .setPictureInPicture(), .toggle(), .open(), .saved().
 */
(() => {
  "use strict";
  if (window.SVPApp || window.top !== window || !/^\/supervidplayer(?:\/|$)/.test(location.pathname) || /^\/supervidplayer\/(?:studio|embed|tv)(?:\/|$)/.test(location.pathname)) return;
  const doc = document, root = doc.documentElement;
  const android = window.SVPNative; // JavascriptInterface
  const ios = window.webkit?.messageHandlers?.svp;
  const send = (name, value = "") => { if (android) android[name]?.(String(value)); else ios?.postMessage({ name, value: String(value) }); };
  const ui = () => window.MunetiosExpressive;
  const t = key => ui().t(key);

  root.classList.add("svp-native");
  root.dataset.svpPlatform = android ? "android" : "ios";

  // ------------------------------------------------------------------ browser features a WebView doesn't have
  if (android) window.SVPMediaSession(value => send("setMedia", value));
  if (android) {
    let pendingShare = null;
    const share = data => new Promise((resolve, reject) => {
      if (pendingShare) { reject(new DOMException("Share already open", "InvalidStateError")); return; }
      pendingShare = resolve;
      setTimeout(() => { pendingShare?.(); pendingShare = null; }, 800);
      send("share", JSON.stringify({ title: data?.title || "", text: data?.text || "", url: data?.url ? new URL(data.url, location.href).href : "" }));
    });
    if (!navigator.share) Object.defineProperty(navigator, "share", { value: share, configurable: true });
    if (!window.SpeechRecognition && !window.webkitSpeechRecognition && android.hasSpeech?.()) {
      let active = null;
      class NativeSpeechRecognition extends EventTarget {
        lang = ""; interimResults = false; continuous = false;
        emit(type, detail = {}) { const event = Object.assign(new Event(type), detail); this["on" + type]?.(event); this.dispatchEvent(event); }
        start() { active = this; send("startSpeech", this.lang || root.lang || navigator.language); }
        stop() { send("stopSpeech"); }
        abort() { send("cancelSpeech"); active = null; this.emit("end"); }
      }
      window.webkitSpeechRecognition = NativeSpeechRecognition;
      window.SVPAppSpeech = (type, value) => {
        const target = active;
        if (!target) return;
        if (type === "result" || type === "partial") {
          const result = Object.assign([{ transcript: value, confidence: 1 }], { isFinal: type === "result" });
          target.emit("result", { resultIndex: 0, results: [result] });
        } else if (type === "error") target.emit("error", { error: value });
        else target.emit(type);
        if (type === "end") active = null;
      };
    }
  }
  // iPhone has no MediaSource: play a video's HLS files, so videos without an MP4 copy still work
  if (!android && !window.MediaSource) {
    let Player;
    Object.defineProperty(window, "SVPPlayer", {
      configurable: true, get: () => Player,
      set(value) {
        Player = value;
        const load = value.prototype.load;
        value.prototype.load = function (options) {
          const list = options.source?.kind === "segments" ? (options.video?.qualities || []).filter(item => /\/manifest\.json$/.test(item.src || "")) : [];
          const wanted = this.quality === "auto" ? 720 : Number(this.quality) || 720;
          const best = [...list].sort((a, b) => a.height - b.height).filter(item => item.height <= wanted).at(-1) || list[0];
          if (best) options = { ...options, source: { ...options.source, fallback: best.src.replace(/manifest\.json$/, "index.m3u8") } };
          return load.call(this, options);
        };
      },
    });
  }

  // Files made in the page (captions, transcripts, screenshots) can't be saved by a WebView on its own
  if (android) doc.addEventListener("click", async event => {
    const link = event.target.closest?.("a[download][href^='blob:'], a[download][href^='data:']");
    if (!link) return;
    event.preventDefault(); event.stopImmediatePropagation();
    try {
      const blob = await (await fetch(link.href)).blob();
      const data = await new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = reject; reader.readAsDataURL(blob); });
      android.saveFile(link.download || "supervidplayer", blob.type || "application/octet-stream", data.slice(data.indexOf(",") + 1));
    } catch { api.saved(false); }
  }, true);

  // ------------------------------------------------------------------ which page is open
  function view() {
    const path = location.pathname.replace(/\/$/, "").split("/")[2]?.toLowerCase() || "home";
    return path;
  }
  const syncView = () => { root.dataset.svpView = view(); };
  syncView();
  for (const name of ["pushState", "replaceState"]) {
    const original = history[name];
    history[name] = function (...args) { const result = original.apply(this, args); syncView(); return result; };
  }
  window.addEventListener("popstate", syncView, true);

  // ------------------------------------------------------------------ layout
  const el = (tag, attributes = {}, children = []) => {
    const node = doc.createElement(tag);
    for (const [name, value] of Object.entries(attributes)) if (value !== false && value != null) node.setAttribute(name, value === true ? "" : value);
    node.append(...children);
    return node;
  };
  const icon = name => el("icon", { name });
  const label = key => el("span", { "data-mx-i18n": key });
  const base = "/supervidplayer/";
  const library = [
    ["history", "history", "history"], ["playlist?list=WL", "clock", "watchLater"], ["playlists", "list-video", "playlists"],
    ["downloads", "download", "downloads"], ["clips", "scissors", "clips"], ["liked", "thumbs-up", "likedDisliked"], ["channel", "square-user", "yourChannel"],
  ];
  const explore = [
    ["leaderboard", "trophy", "trending"], ["games", "gamepad", "svpGames"], ["music", "music", "music"], ["gaming", "gamepad-2", "gaming"],
    ["live", "radio", "live"], ["podcasts", "podcast", "podcasts"], ["learning", "graduation-cap", "learning"], ["news", "newspaper", "news"],
  ];
  const more = [["settings", "settings", "settings"], ["report-history", "flag", "reportHistory"], ["guidelines/", "shield-check", "svpCommunityGuidelines"]];
  const list = items => el("div", { class: "mx-list" }, items.map(([href, symbol, key]) =>
    el("a", { class: "mx-list-item", href: base + href }, [el("span", { class: "mx-list-lead" }, [icon(symbol)]), el("span", { class: "mx-list-text" }, [el("span", { class: "mx-list-title", "data-mx-i18n": key })])])));

  const policies = [["svpPolicyPrivacy", "shield-check", "privacy"], ["svpPolicyTerms", "file-text", "terms"], ["svpPolicyContact", "mail", "contact"]];
  const row = (tag, attributes, symbol, key) => el(tag, { class: "mx-list-item", ...attributes }, [el("span", { class: "mx-list-lead" }, [icon(symbol)]), el("span", { class: "mx-list-text" }, [el("span", { class: "mx-list-title", "data-mx-i18n": key })])]);
  let sheet, offlineBar, deleteRow;
  function buildNavigation() {
    const nav = doc.querySelector("[data-svp-mobile-nav]");
    if (!nav) return;
    const item = (href, symbol, key, attributes) => el("a", { class: "mx-navbar-item", href: base + href, "data-mx-i18n-label": key, ...attributes }, [icon(symbol), label(key)]);
    const trigger = el("button", { type: "button", class: "mx-navbar-item", "data-svp-library-trigger": true, "data-mx-i18n-label": "svpLibrary", "aria-haspopup": "dialog", "aria-controls": "svpAppLibrary" }, [icon("library"), label("svpLibrary")]);
    const links = nav.querySelector(".mx-menu"); // the shell marks the current Library page here
    nav.className = "mx-navbar svp-mobile-nav";
    nav.replaceChildren(
      item("home", "house", "home", { "data-svp-home-link": true }), item("shorts", "zap", "svpAppShorts", { "data-svp-shorts-link": true }),
      item("followers", "users", "followers", { "data-svp-followers-link": true }), trigger, ...(links ? [links] : []));
    trigger.addEventListener("click", () => { deleteRow.hidden = !window.SVPSettings?.getAccountId?.(); ui().openSheet(sheet, trigger); });
    new MutationObserver(() => {
      const current = trigger.classList.contains("is-current");
      if (current !== (trigger.getAttribute("aria-current") === "page")) current ? trigger.setAttribute("aria-current", "page") : trigger.removeAttribute("aria-current");
    }).observe(trigger, { attributes: true, attributeFilter: ["class"] });
    nav.before(el("div", { class: "svp-app-fade", "aria-hidden": "true" }));
    // Tapping the current tab goes back to the top
    nav.addEventListener("click", event => { if (event.target.closest('a[aria-current="page"]')) window.scrollTo({ top: 0, behavior: "smooth" }); });
  }
  function buildSheet() {
    sheet = el("div", { class: "mx-sheet svp-app-sheet", id: "svpAppLibrary", "aria-labelledby": "svpAppLibraryTitle" }, [
      el("button", { type: "button", class: "mx-sheet-grip", "data-mx-close": true, "data-mx-i18n-label": "close" }),
      el("div", { class: "mx-sheet-head" }, [el("h2", { id: "svpAppLibraryTitle", "data-mx-i18n": "svpLibrary" }), el("button", { type: "button", class: "mx-icon-btn mx-icon-btn-tonal", "data-mx-close": true, "data-mx-i18n-label": "close" }, [icon("x")])]),
      list(library),
      el("h3", { "data-mx-i18n": "svpAppExplore" }),
      el("div", { class: "svp-app-tiles" }, explore.map(([href, symbol, key]) => el("a", { class: "mx-chip", href: base + href }, [icon(symbol), label(key)]))),
      el("h3", { "data-mx-i18n": "more" }), list(more),
      el("h3", { "data-mx-i18n": "svpPolicyTitle", "data-app-policies": true }),
      el("div", { class: "mx-list", "data-app-policies": true }, [row("button", { type: "button", "data-app-blocked": true }, "user-x", "svpBlockManage"),
        ...policies.map(([key, symbol, name]) => row("a", { "data-policy": name, target: "_blank", rel: "noopener noreferrer" }, symbol, key)),
        deleteRow = row("button", { type: "button", "data-app-delete": true, hidden: true }, "trash-2", "svpDeleteAccount")]),
    ]);
    const then = action => { sheet._mxOpener = null; ui().closeSheet(sheet); action(); };
    sheet.querySelector("[data-app-blocked]").addEventListener("click", () => then(() => window.SVPSafety.openBlocked()));
    deleteRow.addEventListener("click", () => then(() => window.SVPSafety.openDelete()));
    sheet.addEventListener("click", event => { if (event.target.closest("a[href]")) { sheet._mxOpener = null; ui().closeSheet(sheet); } });
    offlineBar = el("div", { class: "svp-app-offline", role: "status", hidden: true }, [icon("wifi-off"), label("svpAppOffline"), el("a", { class: "mx-btn mx-btn-text", href: base + "downloads" }, [label("svpAppOpenDownloads")])]);
    doc.body.append(sheet, offlineBar);
    const online = () => { offlineBar.hidden = navigator.onLine !== false; };
    window.addEventListener("online", online); window.addEventListener("offline", online); online();
  }
  // Watch: a button that shrinks the video into the miniplayer and returns to the page before
  function buildMinimize() {
    const watch = doc.querySelector(".svp-body > [data-svp-watch-view]");
    if (!watch) return;
    const add = () => {
      const stage = watch.querySelector(".svp-watch-stage");
      if (!stage || stage.querySelector(".svp-app-minimize")) return;
      const button = el("button", { type: "button", class: "mx-icon-btn mx-icon-btn-glass svp-app-minimize", "data-mx-i18n-label": "svpAppMinimize" }, [icon("chevron-down")]);
      button.addEventListener("click", minimize);
      stage.append(button);
      ui()?.enhance(button); ui()?.translate(stage);
    };
    new MutationObserver(add).observe(watch, { childList: true, subtree: true });
    add();
  }
  function minimize() {
    const player = doc.querySelector("[data-svp-watch-view] .svp-player:not(.is-miniplayer)");
    const media = player?.querySelector("video");
    if (media && !media.paused && !media.ended) player.querySelector('[data-control="pip"]')?.click();
    leave();
  }
  let depth = 0;
  { const push = history.pushState; history.pushState = function (...args) { depth++; return push.apply(this, args); }; window.addEventListener("popstate", () => { depth = Math.max(0, depth - 1); }); }
  function leave() { if (depth > 0) history.back(); else window.SVPShell?.navigate(base + "home"); }

  // "interactive" comes before the client's deferred scripts, so the shell sees the rebuilt navigation
  function build() {
    const viewport = doc.querySelector('meta[name="viewport"]');
    viewport?.setAttribute("content", "width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content");
    buildNavigation(); buildSheet(); buildMinimize();
  }
  function start() {
    const X = ui();
    if (window.SVPAppStrings) X.addStrings(window.SVPAppStrings);
    for (const link of sheet.querySelectorAll("[data-policy]")) link.href = window.SVPSafety?.policies[link.dataset.policy] || "";
    // The iOS app shows supervidplayer.net, which may still run a version without svp-safety.js
    if (!window.SVPSafety) for (const node of sheet.querySelectorAll("[data-app-policies]")) node.hidden = true;
    for (const node of [sheet, offlineBar, doc.querySelector("[data-svp-mobile-nav]")]) if (node) { X.enhance(node); X.translate(node); }
    // On phones the video (Watch, Shorts) reaches behind the status bar, so its icons stay white there
    const theme = () => {
      const light = root.dataset.muTheme === "light", dark = innerWidth < 600 && ["watch", "shorts"].includes(root.dataset.svpView);
      send("setTheme", light ? dark ? "light-under-video" : "light" : "dark");
    };
    new MutationObserver(theme).observe(root, { attributes: true, attributeFilter: ["data-mu-theme", "data-svp-view"] });
    addEventListener("resize", theme);
    theme();
    // Media events don't bubble; the native shell keeps the screen on and allows picture-in-picture while playing
    let playing = null;
    const state = event => {
      const media = event.target;
      if (!(media instanceof HTMLVideoElement) || !media.closest("[data-svp-watch-view], .is-miniplayer, [data-svp-miniplayer]")) return;
      const next = media.paused || media.ended ? "0" : `${media.videoWidth || 16}:${media.videoHeight || 9}`;
      if (next !== playing) { playing = next; send("setPlaying", next); }
    };
    for (const type of ["playing", "pause", "ended", "emptied"]) doc.addEventListener(type, state, true);
    // The keyboard: hide the navigation bar while typing, so it doesn't sit on top of the keyboard
    const full = { height: 0, width: 0 };
    const viewport = window.visualViewport;
    const keyboard = () => {
      if (innerWidth !== full.width) { full.width = innerWidth; full.height = 0; }
      const height = viewport?.height || innerHeight;
      full.height = Math.max(full.height, height);
      const typing = doc.activeElement?.matches?.("input:not([type=checkbox]):not([type=radio]):not([type=range]), textarea, [contenteditable=true]");
      root.classList.toggle("svp-keyboard-open", Boolean(typing && full.height - height > 140));
    };
    viewport?.addEventListener("resize", keyboard); doc.addEventListener("focusin", keyboard); doc.addEventListener("focusout", () => setTimeout(keyboard, 60));
    // iPhone: text follows the size chosen in iOS Settings (Dynamic Type). Android does this with the WebView's text zoom.
    if (ios) {
      const probe = el("span", { style: "font: -apple-system-body; position: absolute; visibility: hidden; -webkit-text-size-adjust: none", "aria-hidden": "true" });
      const measure = () => {
        doc.body.append(probe);
        const scale = parseFloat(getComputedStyle(probe).fontSize) / 17;
        probe.remove();
        if (!(scale > 0) || !CSS.supports("font", "-apple-system-body")) return;
        root.style.webkitTextSizeAdjust = Math.round(scale * 100) + "%"; api.setTextScale(scale);
      };
      measure(); doc.addEventListener("visibilitychange", () => { if (!doc.hidden) measure(); });
    }
    send("ready");
  }
  // Each step runs once, as soon as the parts it needs exist
  let built = false, started = false;
  const advance = () => {
    if (!built && doc.readyState !== "loading" && doc.body) { built = true; build(); }
    if (built && !started && ui()) { started = true; start(); }
  };
  for (const name of ["readystatechange", "DOMContentLoaded"]) doc.addEventListener(name, advance);
  window.addEventListener("load", advance);
  advance();

  // ------------------------------------------------------------------ called by the native shell
  const visible = node => node && !node.hidden && node.getClientRects().length > 0;
  const api = {
    // The Back button or gesture: true when the page used it
    back() {
      if (doc.fullscreenElement) { void doc.exitFullscreen(); return true; }
      const open = doc.querySelector(".mx-sheet.is-open");
      if (open) { ui().closeSheet(open); return true; }
      const dialogs = [...doc.querySelectorAll(".mu-modal:not([hidden]), [role=dialog]:not([hidden]):not(.mx-sheet):not(.svp-cap-layer), .mx-menu:not([hidden]), .mx-side-sheet.is-open, .mx-sidebar.is-open, form#svpSearchBar:not([hidden])")].filter(visible);
      if (dialogs.length) {
        const target = dialogs.at(-1).contains(doc.activeElement) ? doc.activeElement : dialogs.at(-1);
        const before = dialogs.length;
        target.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true, cancelable: true }));
        const after = dialogs.filter(node => node.isConnected && visible(node)).length;
        if (after < before) return true;
        const close = dialogs.at(-1).querySelector("[data-mu-close], [data-mx-close], .mu-topbar-search-close, .mu-modal-close");
        if (close) { close.click(); return true; }
      }
      if (view() === "watch") { minimize(); return true; }
      if (depth > 0) { history.back(); return true; }
      if (view() !== "home" && window.SVPShell) { window.SVPShell.navigate(base + "home"); depth = 0; return true; }
      return false;
    },
    open(url) { const address = new URL(url, location.href); if (window.SVPShell) window.SVPShell.navigate(address.href); else location.assign(address.href); },
    setInsets(top, right, bottom, left) { for (const [name, value] of Object.entries({ top, right, bottom, left })) root.style.setProperty("--svp-inset-" + name, value + "px"); },
    // Tab labels keep their size, like the system's own tab bars; everything else grows
    setTextScale(scale) { root.style.setProperty("--svp-text-scale", String(scale)); },
    media(action, value) { window.SVPMediaSession.run?.(action, value); },
    setPictureInPicture(active) { root.classList.toggle("svp-native-pip", active); },
    toggle() { const media = [...doc.querySelectorAll("video")].find(item => item.closest("[data-svp-watch-view], .is-miniplayer")); if (media) media.paused ? void media.play() : media.pause(); },
    saved(ok) { ui().toast(t(ok ? "svpAppSaved" : "svpAppSaveFailed"), { type: ok ? "success" : "error" }); },
  };
  window.SVPApp = Object.freeze(api);
})();
