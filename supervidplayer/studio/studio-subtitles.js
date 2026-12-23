/*!
 * SuperVidPlayer Studio subtitles (studio-subtitles.js): the channel's videos with their caption languages, and a
 * subtitle editor for one video and language: cue times and text, a preview that shows the current line, add and
 * remove lines, import a .vtt/.srt file, save a draft or publish. Subtitle editors (the 'captions' right) use it too.
 */
(() => {
  "use strict";
  const S = window.Studio;
  const { h, icon, t, fmt, api, errorText } = S;
  const langName = (code) => { try { return new Intl.DisplayNames([window.MunetiosExpressive.locale], { type: "language" }).of(code) || code; } catch { return code; } };
  const clock = (seconds) => { const whole = Math.floor(seconds); const ms = Math.round((seconds - whole) * 1000); return fmt.duration(whole) + "." + String(ms).padStart(3, "0"); };

  async function renderList(ctx) {
    const { view } = ctx;
    view.append(h("header", { class: "st-page-head" }, [h("div", {}, [h("h1", { i18n: "stSubtitlesTitle" }), h("p", { text: S.channel().name })])]));
    const card = h("section", { class: "st-card" }, [S.skeleton(5)]);
    view.append(card);
    async function load() {
      try {
        const data = await api("videos", { query: { channelId: ctx.channelId, scope: "captions" }, signal: ctx.signal });
        if (!ctx.alive()) return;
        const videos = (data.videos || []).filter((video) => video.status !== "uploading").sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
        if (!videos.length) { card.replaceChildren(S.stateView({ icon: "captions", title: "stNoVideosYet", body: "stSubtitlesEmpty", headingLevel: "h2" })); return; }
        card.replaceChildren(...[h("ul", { class: "st-list" }, videos.map((video) => h("li", {}, [h("a", { class: "st-list-item", href: S.href(S.BASE + "/subtitles/" + encodeURIComponent(video.id)) }, [
          h("span", { class: "st-thumb" + (video.kind === "short" ? " is-short" : "") }, [video.thumbnail ? h("img", { src: video.thumbnail, alt: "", loading: "lazy" }) : icon("film")]),
          h("span", { class: "st-list-text" }, [h("bdi", { class: "st-list-title", text: video.title || t("stUntitled") }), h("span", { class: "st-list-sub", text: (video.captions || []).length ? (video.captions || []).map((track) => langName(track.language) + (track.kind === "auto" ? " (" + t("stCaptionAuto") + ")" : "")).join(", ") : t("stNoCaptions") })]),
          h("span", { class: "mx-btn mx-btn-glass", "aria-hidden": "true" }, [icon("pencil"), h("span", { i18n: "stEdit" })]),
        ])])))].filter(Boolean));
      } catch (error) {
        if (S.aborted(error) || !ctx.alive()) return;
        S.failure(card, error, "stErrLoadVideos", load);
      }
    }
    await load();
  }

  async function renderEditor(ctx, videoId) {
    const { view, route } = ctx;
    view.append(S.skeleton(6));
    let video;
    try { video = (await api("videos", { query: { id: videoId, scope: "captions" }, signal: ctx.signal })).video; }
    catch (error) {
      if (S.aborted(error) || !ctx.alive()) return;
      view.replaceChildren(S.stateView({ icon: "circle-alert", tone: "error", title: "stErrVideoTitle", body: errorText(error, "stErrLoadVideo"), actions: [S.actionButton("stTryAgain", "refresh-cw", ctx.rerender), S.linkButton("stBackToSubtitles", S.BASE + "/subtitles", "arrow-left", false)] }));
      return;
    }
    if (!ctx.alive()) return;
    if (video.channelId !== ctx.channelId) { view.replaceChildren(S.stateView({ icon: "lock", tone: "error", title: "stOtherChannelTitle", body: "stOtherChannelBody", actions: [S.linkButton("stBackToSubtitles", S.BASE + "/subtitles", "arrow-left", false)] })); return; }
    const tracks = video.captions || [];
    let language = route.params.get("lang") || tracks[0]?.language || video.language || "en";
    let kind = route.params.get("kind") || tracks.find((track) => track.language === language)?.kind || "manual";
    let cues = [];
    let dirty = false;
    S.setGuard(() => dirty);
    const status = h("span", { class: "st-save-status", role: "status" });
    const preview = S.player(video, { onTime: (time, cueNode) => {
      const index = cues.findIndex((cue) => time >= cue.start && time < cue.end);
      cueNode.replaceChildren(...[index >= 0 ? h("span", { dir: "auto", text: cues[index].text }) : ""].filter(Boolean));
      list.querySelectorAll(".st-cue").forEach((node, i) => node.classList.toggle("is-current", i === index));
    } });
    const list = h("div", { class: "st-cues" });
    const trackItems = () => {
      const items = tracks.map((track) => ({ value: track.language + ":" + track.kind, label: langName(track.language) + " · " + t(track.kind === "auto" ? "stCaptionAuto" : "stCaptionManual") }));
      if (!items.some((item) => item.value === language + ":" + kind)) items.unshift({ value: language + ":" + kind, label: langName(language) + " · " + t("stNewTrack") });
      return items;
    };
    const trackSelect = S.select("stTrack", { value: language + ":" + kind, items: trackItems(), onChange: async (next) => {
      if (dirty && !(await S.confirm({ title: t("stUnsavedTitle"), body: t("stUnsavedBody"), confirmLabel: t("stDiscard"), danger: true }))) { trackSelect.box.value = language + ":" + kind; return; }
      [language, kind] = next.split(":");
      await loadTrack();
    } });
    const newLanguage = S.select("stAddLanguage", { value: "", items: [{ value: "", key: "stChooseLanguage" }, ...S.languageItems(S.LANGS, { none: false }).filter((item) => !tracks.some((track) => track.language === item.value && track.kind === "manual"))], onChange: async (next) => {
      if (!next) return;
      if (dirty && !(await S.confirm({ title: t("stUnsavedTitle"), body: t("stUnsavedBody"), confirmLabel: t("stDiscard"), danger: true }))) { newLanguage.box.value = ""; return; }
      language = next; kind = "manual"; cues = []; dirty = false;
      trackSelect.setItems(trackItems()); trackSelect.box.value = language + ":" + kind;
      newLanguage.box.value = "";
      paintCues(); paintStatus();
    } });
    function paintStatus(message, isError = false) {
      status.classList.toggle("is-error", isError);
      status.textContent = message || t(dirty ? "stUnsavedChanges" : "stAllSaved");
    }
    function setCue(index, changes) { cues[index] = { ...cues[index], ...changes }; dirty = true; paintStatus(); }
    function paintCues() {
      list.replaceChildren(...cues.map((cue, index) => {
        const start = h("input", { class: "st-input", type: "text", inputmode: "decimal", value: clock(cue.start), "aria-label": t("stCueStartN", { n: fmt.number(index + 1) }) });
        const end = h("input", { class: "st-input", type: "text", inputmode: "decimal", value: clock(cue.end), "aria-label": t("stCueEndN", { n: fmt.number(index + 1) }) });
        const text = h("textarea", { class: "st-textarea", rows: 2, dir: "auto", "aria-label": t("stCueTextN", { n: fmt.number(index + 1) }) });
        text.value = cue.text;
        const commitTime = (input, field) => { const seconds = S.parseClock(input.value); const ok = Number.isFinite(seconds); input.setAttribute("aria-invalid", String(!ok)); if (ok) setCue(index, { [field]: seconds }); };
        start.addEventListener("change", () => commitTime(start, "start"));
        end.addEventListener("change", () => commitTime(end, "end"));
        text.addEventListener("input", () => setCue(index, { text: text.value }));
        const remove = h("button", { type: "button", class: "mx-icon-btn", "aria-label": t("stRemoveCueN", { n: fmt.number(index + 1) }), onClick: () => { cues.splice(index, 1); dirty = true; paintCues(); paintStatus(); } }, [icon("trash-2")]);
        return h("div", { class: "st-cue" }, [start, end, text, remove]);
      }));
      if (!cues.length) list.append(h("p", { class: "st-muted", style: "margin:0", i18n: "stNoCues" }));
    }
    async function loadTrack() {
      list.replaceChildren(S.skeleton(4));
      const exists = tracks.some((track) => track.language === language && track.kind === kind);
      if (!exists) { cues = []; dirty = false; paintCues(); paintStatus(); return; }
      try {
        const data = await api("videos", { query: { id: video.id, captions: language, kind }, signal: ctx.signal });
        if (!ctx.alive()) return;
        cues = (data.cues || []).map((cue) => ({ start: cue.start, end: cue.end, text: cue.text, ...(cue.speaker ? { speaker: cue.speaker } : {}), ...(cue.words ? { words: cue.words } : {}) }));
        dirty = false;
        paintCues(); paintStatus();
      } catch (error) {
        if (S.aborted(error) || !ctx.alive()) return;
        S.failure(list, error, "stErrLoadCaptions", loadTrack);
      }
    }
    function validate() {
      for (const [index, cue] of cues.entries()) {
        if (!Number.isFinite(cue.start) || !Number.isFinite(cue.end) || cue.end <= cue.start || cue.start < 0) return t("stErrCueTime", { n: fmt.number(index + 1) });
        if (!cue.text.trim()) return t("stErrCueText", { n: fmt.number(index + 1) });
      }
      return "";
    }
    async function store(publish) {
      const problem = validate();
      if (problem) { paintStatus(problem, true); return; }
      paintStatus(t("stSaving"));
      try {
        const sorted = cues.slice().sort((a, b) => a.start - b.start);
        const result = await api("videos", { method: "POST", body: { id: video.id, action: "captions", language, kind, cues: sorted, publish } });
        if (!ctx.alive()) return;
        video = result.video;
        tracks.splice(0, tracks.length, ...(video.captions || []));
        cues = sorted;
        dirty = false;
        trackSelect.setItems(trackItems()); trackSelect.box.value = language + ":" + kind;
        paintCues(); paintStatus();
        S.toast(t(publish ? "stSubtitlesPublished" : "stSubtitlesDraftSaved"), "success");
      } catch (error) { paintStatus(errorText(error, "stErrCaptionsSave") + " " + t("stEditsKept"), true); }
    }
    const fileInput = h("input", { type: "file", accept: ".vtt,.srt,text/vtt", hidden: true });
    fileInput.addEventListener("change", async () => {
      const file = fileInput.files[0];
      fileInput.value = "";
      if (!file) return;
      try { cues = S.parseCaptions(await file.text()); dirty = true; paintCues(); paintStatus(t("stImportedCues", { n: fmt.number(cues.length) })); }
      catch (error) { paintStatus(errorText(error, "stErrCaptionsFile"), true); }
    });
    const addCue = h("button", { type: "button", class: "mx-btn mx-btn-glass", onClick: () => {
      const at = preview.video ? preview.video.currentTime : (cues.at(-1)?.end || 0);
      cues.push({ start: at, end: at + 2, text: "" });
      cues.sort((a, b) => a.start - b.start);
      dirty = true; paintCues(); paintStatus();
      list.querySelectorAll("textarea")[cues.findIndex((cue) => cue.start === at && !cue.text)]?.focus();
    } }, [icon("plus"), h("span", { i18n: "stAddLine" })]);
    view.replaceChildren(
      h("header", { class: "st-page-head" }, [h("div", { class: "st-stack", style: "gap:6px" }, [
        h("a", { class: "st-link st-row", style: "gap:6px", href: S.href(S.BASE + "/subtitles") }, [icon("arrow-left"), h("span", { i18n: "stBackToSubtitles" })]),
        h("h1", { dir: "auto", text: video.title || t("stUntitled") }),
        h("p", { i18n: "stSubtitleEditorHelp" }),
      ])]),
      h("div", { class: "st-editor" }, [
        h("div", { class: "st-stack" }, [
          h("section", { class: "st-card" }, [h("div", { class: "st-field-row" }, [trackSelect, newLanguage]), h("div", { class: "st-row" }, [addCue, h("button", { type: "button", class: "mx-btn mx-btn-glass", onClick: () => fileInput.click() }, [icon("file-up"), h("span", { i18n: "stImportFile" })]), fileInput]), list]),
          h("div", { class: "st-savebar" }, [status, h("div", { class: "st-row" }, [
            h("button", { type: "button", class: "mx-btn mx-btn-glass", onClick: () => store(false) }, [icon("save"), h("span", { i18n: "stSaveDraft" })]),
            h("button", { type: "button", class: "mx-btn mx-btn-filled", onClick: () => store(true) }, [icon("send"), h("span", { i18n: "stPublish" })]),
          ])]),
        ]),
        h("aside", { class: "st-editor-side" }, [h("section", { class: "st-card", "aria-label": t("stPreview") }, [preview.node, h("p", { class: "st-muted", style: "margin:0", i18n: "stCuePreviewHelp" })])]),
      ]),
    );
    S.setTitle("stSubtitles", video.title);
    await loadTrack();
    ctx.signal.addEventListener("abort", () => preview.video?.pause(), { once: true });
  }

  S.register("subtitles", { title: "stSubtitles", right: "captions", render: (ctx) => (ctx.route.parts[0] ? renderEditor(ctx, ctx.route.parts[0]) : renderList(ctx)) });
})();
