/*!
 * SuperVidPlayer auto-translated captions (svp-caption-translate.js), a plugin for SVPPlayer (svp-player.js).
 *
 * Settings › Captions › Auto-translate lists every language the translation model knows. Picking one asks the
 * server to translate the video's captions (the chosen track, or the creator's own captions first); the
 * translation is made once on the processing worker, shared by every viewer, and appears as
 * "French (Auto-translated)" when it's ready. The choice is remembered, so the next video with captions in another
 * language is translated too. A video that already has captions in that language uses them instead.
 * Strings: svp-caption-translate-i18n.js (playerAutoTranslate*, playerTranslate*).
 */
(function () {
  "use strict";
  const Player = window.SVPPlayer;
  if (!Player || !Player.plugins || Player.translateInstalled) return;
  Player.translateInstalled = true;
  const ui = window.MunetiosExpressive;
  const { h, store, languageName } = window.SVPPlayerTools;
  const API = "/api/supervidplayer/captions/translate";
  const PREF = "svp-caption-translate";
  let catalog = null;
  const loadCatalog = () => catalog ||= fetch(API + "/languages", { credentials: "same-origin" })
    .then(response => response.ok ? response.json() : { available: false, languages: [] })
    .catch(() => { catalog = null; return { available: false, languages: [] }; });

  // Same rules as the server (svp-translate.js normalize): zh-TW -> zh-Hant, pt-BR -> pt, pt-PT stays pt-PT
  function base(code) {
    const [first, ...rest] = String(code || "").split(/[-_]/);
    const lower = first.toLowerCase();
    if (lower === "zh") return /hant|tw|hk|mo/i.test(rest.join("-")) ? "zh-Hant" : "zh-Hans";
    if (lower === "pt") return /^pt$/i.test(rest[0] || "") ? "pt-PT" : "pt";
    return { nb: "no", nn: "no", iw: "he", in: "id", fil: "tl" }[lower] || lower;
  }
  const percent = value => new Intl.NumberFormat(ui.locale, { style: "percent", maximumFractionDigits: 0 }).format(value);

  function translate(player) {
    const state = { target: null, status: "idle", progress: 0, videoId: null, from: null, controller: null, timer: 0, announced: false };
    const originals = () => player.tracks.filter(track => !track.translated);
    // The track to translate from: the one being watched, else the creator's own captions, else the first
    function source() {
      const current = player.track && !player.track.translated && player.tracks.includes(player.track) ? player.track : null;
      return current || state.from && originals().find(track => track.language === state.from.language && track.kind === state.from.kind) ||
        originals().find(track => track.kind === "manual") || originals()[0] || null;
    }
    const native = to => originals().find(track => base(track.language) === to && track.kind === "manual") || originals().find(track => base(track.language) === to);
    function stop() {
      state.controller?.abort();
      state.controller = null;
      clearTimeout(state.timer);
    }
    function repaint() { if (!player.menu.hidden && ["captions", "translate"].includes(player.menuPage)) player.renderMenu(player.menuPage, false); }
    function fail(error, quiet) {
      state.status = "failed";
      repaint();
      if (quiet) return;
      const key = error?.code === "translation_unavailable" ? "playerTranslateUnavailable" : error?.code === "unsupported_language" ? "playerTranslateUnsupported" : "playerTranslateFailed";
      ui.toast(ui.t(key), { type: "error" });
    }
    async function call(method, values, signal) {
      const query = method === "GET" ? "?" + new URLSearchParams(values) : "";
      const response = await fetch(API + query, {
        method, signal, credentials: "same-origin", cache: "no-store",
        headers: method === "GET" ? {} : { "Content-Type": "application/json" }, body: method === "GET" ? undefined : JSON.stringify(values),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw Object.assign(new Error(data.error || "request"), { code: data.error || "request", status: response.status });
      return data;
    }

    // Off: back to the original captions
    function off() {
      stop();
      state.target = null; state.status = "idle";
      store.set(PREF, null);
      if (player.track?.translated) player.selectTrack(source());
      repaint();
    }

    async function choose(to, { quiet = false } = {}) {
      stop();
      const video = player.video;
      if (!video?.id || player.offline) return;
      if (!quiet) store.set(PREF, to);
      // Captions already made in that language are better than a translation
      const existing = native(to);
      if (existing) { state.target = null; state.status = "idle"; player.selectTrack(existing); repaint(); return; }
      const from = source();
      if (!from) return;
      if (base(from.language) === to) { state.target = null; player.selectTrack(from); repaint(); return; }
      state.target = to; state.status = "working"; state.progress = 0; state.videoId = video.id; state.from = { language: from.language, kind: from.kind };
      state.announced = quiet;
      const controller = state.controller = new AbortController();
      const values = { video: video.id, language: from.language, kind: from.kind === "auto" ? "auto" : "manual", to };
      repaint();
      const current = () => !controller.signal.aborted && state.target === to && player.video?.id === video.id;
      try {
        let data = await call("POST", values, controller.signal);
        while (current() && data.state !== "ready") {
          if (data.state === "failed") throw Object.assign(new Error("failed"), { code: "failed" });
          if (data.state === "none") data = await call("POST", values, controller.signal);
          state.progress = Number(data.progress) || 0;
          if (!state.announced) { state.announced = true; ui.toast(ui.t("playerTranslating", { language: languageName(to) }), { icon: "languages" }); }
          repaint();
          await new Promise(resolve => { state.timer = setTimeout(resolve, 2000); });
          if (!current()) return;
          data = await call("GET", values, controller.signal);
        }
        if (!current()) return;
        state.status = "ready";
        player.selectTrack({ ...data.track, renderMode: data.track.renderMode || "instant" });
        if (!quiet || state.announced) ui.toast(ui.t("playerTranslateReady", { language: languageName(to) }), { type: "success", icon: "languages" });
      } catch (error) {
        if (error?.name === "AbortError" || !current()) return;
        fail(error, quiet && error.status !== 503);
      }
    }

    async function pagesLanguages() {
      const data = await loadCatalog();
      const own = base(ui.locale);
      const collator = new Intl.Collator(ui.locale);
      const list = [...new Set(data.languages || [])].map(code => ({ code, name: languageName(code) })).sort((a, b) => collator.compare(a.name, b.name));
      const first = list.findIndex(item => item.code === own);
      if (first > 0) list.unshift(...list.splice(first, 1));
      return { available: data.available !== false, list };
    }
    let languages = null;

    const value = () => {
      if (!state.target) return ui.t("playerTranslateOff");
      if (state.status === "working") return ui.t("playerTranslatingShort", { percent: percent(state.progress) });
      if (state.status === "failed") return ui.t("playerTranslateFailedShort");
      return languageName(state.target);
    };

    return {
      pages: ["translate"],
      parentPage: () => "captions",
      pageTitle: () => "playerAutoTranslate",
      page() {
        const from = source();
        const nodes = [];
        if (from) nodes.push(h("p", { class: "svp-menu-note", text: ui.t("playerTranslateNote", { language: languageName(from.language) }) }));
        nodes.push(player.item("playerTranslateOff", null, () => off(), { role: "menuitemradio", checked: !state.target }));
        if (!languages) {
          nodes.push(h("p", { class: "svp-menu-note", role: "status", text: ui.t("playerTranslateLoading") }));
          void pagesLanguages().then(result => { languages = result; repaint(); });
          return nodes;
        }
        if (!languages.available) { nodes.push(h("p", { class: "svp-menu-note", role: "status", text: ui.t("playerTranslateUnavailable") })); return nodes; }
        for (const { code, name } of languages.list) {
          if (from && base(from.language) === code) continue;
          const working = state.target === code && state.status === "working";
          nodes.push(player.item(h("span", { text: name }), working ? percent(state.progress) : null, () => void choose(code), { role: "menuitemradio", checked: state.target === code }));
        }
        return nodes;
      },
      captionsMenu() {
        if (player.offline || player.options.editorPreview || !originals().length) return [];
        return [player.menuLink("translate", "playerAutoTranslate", value(), "languages")];
      },
      // A new set of tracks: carry the remembered language over to this video
      tracks(preserved) {
        if (preserved && state.target && state.videoId === player.video?.id) return;
        const wanted = store.get(PREF, null);
        if (!wanted || !player.captionsOn || player.offline || player.options.editorPreview || !originals().length) {
          if (!preserved) { stop(); state.target = null; state.status = "idle"; }
          return;
        }
        if (player.track && !player.track.translated && base(player.track.language) === wanted) return;
        void choose(wanted, { quiet: true });
      },
      // (A new video's tracks arrive through tracks(), which starts over)
      reset() { stop(); },
      destroy() { stop(); },
    };
  }

  Player.plugins.push(translate);
})();
