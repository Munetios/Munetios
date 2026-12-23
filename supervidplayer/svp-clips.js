/*!
 * SuperVidPlayer Clips (components/clips.html)
 *   /supervidplayer/clips                                  your clips
 *   /supervidplayer/clips?source=VIDEO&start=63&end=95     opens Create clip with these values
 *
 * A clip is a part (start..end seconds) of a video, saved as a new video on one of your channels that credits the source.
 *   GET /api/supervidplayer/clips · POST /api/supervidplayer/clips          list / create
 *   PATCH /api/supervidplayer/videos { id, title } · DELETE /api/supervidplayer/videos?id=   rename / delete
 * Signed out, the page explains why clips need an account and links to sign in. It never redirects.
 */
(() => {
  "use strict";
  if (document.currentScript && !document.currentScript.isConnected) return;
  const page = window.SVPPages.host(document.currentScript, "[data-svp-clips-view]");
  const root = page.querySelector("[data-clips-page]");
  const ui = window.MunetiosExpressive;
  const controls = window.MunetiosUI;
  const posts = window.SVPPosts;
  const { h } = posts;
  const videos = window.SVPVideos;
  const lifecycle = new AbortController();
  const SORTS = ["newest", "oldest", "title", "longest", "shortest", "views"];
  let clips = [], channels = null, query = "", sort = "newest", channelFilter = "all", poll = null, request = null, mounted = false;
  const savedSort = window.SVPStorage.local.getItem("svp-clips-sort");
  if (SORTS.includes(savedSort)) sort = savedSort;

  const signedIn = () => Boolean(window.SVPSettings?.getAccountId?.());
  const api = (operation, path, options = {}) => window.SVPApi.request(operation, path, { signal: lifecycle.signal, ...options });
  const number = value => new Intl.NumberFormat(ui.locale).format(Number(value) || 0);
  const clock = seconds => (window.SVPPlayerTools?.clock || (s => Math.floor(s / 60) + ":" + String(Math.floor(s % 60)).padStart(2, "0")))(Math.max(0, Number(seconds) || 0));
  const length = seconds => {
    const s = Math.max(0, Math.round(Number(seconds) || 0)), parts = [[Math.floor(s / 3600), "hour"], [Math.floor(s / 60) % 60, "minute"], [s % 60, "second"]].filter(([value]) => value);
    return new Intl.ListFormat(ui.locale, { style: "narrow", type: "unit" }).format((parts.length ? parts : [[0, "second"]]).map(([value, unit]) => new Intl.NumberFormat(ui.locale, { style: "unit", unit, unitDisplay: "short" }).format(value)));
  };
  const absolute = path => new URL(path, location.origin).href;
  const clipUrl = clip => absolute(videos.watchUrl(clip));
  const momentUrl = clip => absolute(videos.watchUrl({ id: clip.clip.sourceId }, { t: String(Math.floor(clip.clip.start || 0)) }));
  const isReady = clip => clip.status === "ready";
  const isProcessing = clip => clip.status === "processing" || clip.status === "uploading" || clip.processing?.state === "processing";
  const failToast = (error, key = "svpClipsErrLoad") => { if (error?.name !== "AbortError") ui.toast(ui.t(key), { type: "error" }); };
  async function copy(text) {
    try { await navigator.clipboard.writeText(text); ui.toast(ui.t("linkCopied"), { icon: "link" }); }
    catch { ui.toast(ui.t("couldNotCopy"), { type: "error" }); }
  }
  // "83", "1:23", "1:02:03", "1:23.5" → seconds
  function parseTime(value) {
    const text = String(value || "").trim().replace(",", ".");
    if (!text) return NaN;
    if (!/^\d+(?::\d{1,2}){0,2}(?:\.\d+)?$/.test(text)) return NaN;
    return text.split(":").reduce((total, part) => total * 60 + Number(part), 0);
  }
  // A video link (watch?v=…, /shorts/…) or a bare video ID
  function videoIdFrom(value) {
    const text = String(value || "").trim();
    if (!text) return "";
    try {
      const url = new URL(text, location.origin);
      if (/^https?:$/.test(url.protocol) && (text.includes("/") || text.includes("?"))) return url.searchParams.get("v") || url.pathname.split("/").filter(Boolean).pop() || "";
    } catch { /* not a link */ }
    return text;
  }

  // ------------------------------------------------------------------ dialogs
  function dialogShell(id, icon, titleKey, body, actions, { wide = false } = {}) {
    document.querySelectorAll("#" + CSS.escape(id) + "[hidden]").forEach(node => node.remove());
    const dialog = h("div", { class: "mu-modal svp-video-dialog", id, hidden: true }, [h("div", { class: "mu-dialog liquid-glass", role: "dialog", "aria-modal": "true", "aria-labelledby": id + "Title" }, [
      h("div", { class: "mx-dialog-hero" }, [h("span", { class: "mx-shape mx-shape-cookie", "aria-hidden": "true" }, [ui.icon(icon)]), h("h2", { id: id + "Title", i18n: titleKey })]),
      body, actions ? h("div", { class: "mu-dialog-actions" }, actions) : null,
    ])]);
    if (wide) dialog.querySelector(".mu-dialog").style.inlineSize = "min(720px, calc(100vw - 24px))";
    ui.translate(dialog); ui.enhance(dialog);
    return dialog;
  }
  function onClose(dialog, callback) {
    const observer = new MutationObserver(() => { if (dialog.hidden || !dialog.isConnected) { observer.disconnect(); callback(); setTimeout(() => dialog.remove(), 400); } });
    observer.observe(dialog, { attributes: true, attributeFilter: ["hidden"] });
    observer.observe(document.body, { childList: true });
    lifecycle.signal.addEventListener("abort", () => { if (!dialog.hidden) controls.closeModal(dialog); }, { once: true });
  }
  const field = (input, labelKey) => h("label", { class: "mx-field" }, [h("span", { class: "mx-field-box" }, [h("span", { class: "mx-field-control" }, [input, h("span", { class: "mx-field-label", i18n: labelKey })])])]);
  const selectField = (select, labelKey) => h("label", { class: "mx-select-field" }, [h("span", { class: "mu-field-label", i18n: labelKey }), select]);

  function renameDialog(clip) {
    const input = h("input", { name: "title", maxlength: "100", required: true, placeholder: " ", value: clip.title || "", dir: "auto" });
    const status = h("p", { class: "svp-dialog-status", role: "status" });
    const save = h("button", { type: "submit", class: "mx-btn mx-btn-filled", form: "svpClipRenameForm" }, [h("span", { i18n: "save" })]);
    const form = h("form", { class: "svp-dialog-body", id: "svpClipRenameForm" }, [field(input, "svpClipsTitle"), status]);
    const dialog = dialogShell("svpClipRename", "pencil", "svpClipsRenameTitle", form, [h("button", { type: "button", class: "mx-btn", "data-mu-close": "" }, [h("span", { i18n: "cancel" })]), save]);
    form.addEventListener("submit", async event => {
      event.preventDefault();
      const title = input.value.trim();
      if (!title) { status.textContent = ui.t("svpClipsTitleRequired"); input.focus(); return; }
      if (title === clip.title) { controls.closeModal(dialog); return; }
      save.disabled = true; status.textContent = ui.t("svpClipsSaving");
      try {
        await api("saveChanges", "/videos", { method: "PATCH", body: { id: clip.id, title } });
        clip.title = title;
        controls.closeModal(dialog);
        ui.toast(ui.t("svpClipsRenamed"), { icon: "pencil" });
        renderGrid();
      } catch (error) {
        if (error?.name === "AbortError") return;
        status.textContent = ui.t(error?.code === "title_required" ? "svpClipsTitleRequired" : "svpClipsErrRename");
      } finally { save.disabled = false; }
    });
    onClose(dialog, () => {});
    controls.openModal(dialog);
    input.select();
  }

  async function remove(clip) {
    if (!await videos.confirm({ title: "svpClipsDeleteTitle", body: "svpClipsDeleteBody" })) return;
    try {
      await api("deleteVideo", "/videos?" + new URLSearchParams({ id: clip.id }), { method: "DELETE" });
      clips = clips.filter(item => item.id !== clip.id);
      ui.toast(ui.t("svpClipsDeleted"), { icon: "trash-2" });
      render();
    } catch (error) { failToast(error, "svpClipsErrDelete"); }
  }

  // Plays the clip in the SuperVidPlayer player: the clip itself, or its range inside the original video.
  function playDialog(clip) {
    const range = clip.clip || {};
    const ready = isReady(clip);
    const host = h("div", { class: "svp-clip-player-host" });
    let mode = ready ? "clip" : "original", loop = false;
    const player = new window.SVPPlayer(host, { editorPreview: true });
    const media = player.media;
    const segmented = ready ? h("div", { class: "mx-segmented", role: "group", label: "svpClipsPlayMode" }, [
      h("button", { type: "button", "aria-pressed": "true", value: "clip" }, [ui.icon("scissors"), h("span", { i18n: "svpClipsModeClip" })]),
      h("button", { type: "button", "aria-pressed": "false", value: "original" }, [ui.icon("film"), h("span", { i18n: "svpClipsModeOriginal" })]),
    ]) : null;
    const loopInput = h("input", { type: "checkbox", role: "switch" });
    const loopSwitch = h("label", { class: "mx-list-item", style: "padding:0;background:none" }, [h("span", { class: "mx-list-text" }, [h("span", { class: "mx-list-title", i18n: "svpClipsLoop" })]),
      h("span", { class: "mx-switch" }, [loopInput, h("span", { class: "mx-switch-track" }, [h("span", { class: "mx-switch-thumb" }, [ui.icon("check")])])])]);
    const timelineRange = h("span", { class: "svp-clip-timeline-range" }), timelineHead = h("span", { class: "svp-clip-timeline-head" });
    const timeline = h("div", { class: "svp-clip-timeline", role: "img" }, [timelineRange, timelineHead]);
    const note = h("p", { class: "svp-dialog-note" });
    const syncNote = () => {
      note.textContent = mode === "clip" ? ui.t("svpClipsPlayingClip", { length: length(clip.durationSeconds || range.end - range.start) })
        : ui.t("svpClipsPlayingRange", { start: clock(range.start), end: clock(range.end), title: range.sourceTitle || "" });
      timeline.hidden = mode !== "original";
      timeline.setAttribute("aria-label", ui.t("svpClipsRangeLabel", { start: clock(range.start), end: clock(range.end) }));
    };
    const syncTimeline = () => {
      const total = Number.isFinite(media.duration) && media.duration > 0 ? media.duration : 0;
      if (!total || mode !== "original") return;
      timelineRange.style.insetInlineStart = (range.start / total * 100) + "%";
      timelineRange.style.inlineSize = (Math.max(0, Math.min(range.end, total) - range.start) / total * 100) + "%";
      timelineHead.style.insetInlineStart = (media.currentTime / total * 100) + "%";
    };
    const watchers = new AbortController();
    media.addEventListener("timeupdate", () => {
      syncTimeline();
      if (mode !== "original" || !(range.end > range.start)) return;
      if (media.currentTime >= range.end - 0.05) { media.currentTime = range.start; if (!loop) media.pause(); }
    }, { signal: watchers.signal });
    media.addEventListener("ended", () => { if (loop && mode === "clip") { media.currentTime = 0; media.play().catch(() => {}); } }, { signal: watchers.signal });
    media.addEventListener("loadedmetadata", syncTimeline, { signal: watchers.signal });
    loopInput.addEventListener("change", () => { loop = loopInput.checked; });
    function start() {
      syncNote();
      if (mode === "clip") {
        void player.load({ video: clip, source: { kind: "segments", renditions: window.SVPPlayerTools.onlineRenditions(clip), fallback: clip.previewSrc || "/api/supervidplayer/media/" + encodeURIComponent(clip.id) + "/download.mp4" }, autoplay: true });
      } else {
        const source = { id: range.sourceId, title: range.sourceTitle || clip.title, channelName: range.sourceChannelName, durationSeconds: 0 };
        void player.load({ video: source, source: { kind: "progressive", url: "/api/supervidplayer/media/" + encodeURIComponent(range.sourceId) + "/download.mp4" }, startAt: Number(range.start) || 0, autoplay: true });
      }
    }
    segmented?.addEventListener("mx-change", event => { const next = event.detail.value === "original" ? "original" : "clip"; if (next !== mode) { mode = next; start(); } });
    const copyButton = h("button", { type: "button", class: "mx-btn mx-btn-tonal" }, [ui.icon("link"), h("span", { i18n: "svpClipsCopyLink" })]);
    copyButton.addEventListener("click", () => copy(mode === "original" ? momentUrl(clip) : clipUrl(clip)));
    const open = h("a", { class: "mx-btn", href: ready ? videos.watchUrl(clip) : videos.watchUrl({ id: range.sourceId }, { t: String(Math.floor(range.start || 0)) }) }, [ui.icon("external-link"), h("span", { i18n: "svpClipsOpenWatch" })]);
    const body = h("div", { class: "svp-dialog-body" }, [
      h("p", { class: "svp-clip-player-title", dir: "auto", text: clip.title || "" }),
      host,
      h("div", { class: "svp-clip-player-meta" }, [segmented, loopSwitch]),
      timeline, note,
    ]);
    const dialog = dialogShell("svpClipPlayer", "scissors", "svpClipsPlayTitle", body, [copyButton, open, h("button", { type: "button", class: "mx-btn mx-btn-filled", "data-mu-close": "" }, [h("span", { i18n: "close" })])]);
    dialog.querySelector(".mu-dialog").style.inlineSize = "min(960px, calc(100vw - 24px))";
    open.addEventListener("click", () => controls.closeModal(dialog));
    onClose(dialog, () => { watchers.abort(); try { media.pause(); } catch { /* nothing playing */ } player.destroy(); });
    controls.openModal(dialog);
    start();
  }

  async function createDialog(prefill = {}) {
    if (window.MunetiosOrgPolicies?.blocked("supervidplayer", "clips")) return;
    if (!signedIn()) return;
    const sourceInput = h("input", { name: "source", required: true, placeholder: " ", value: prefill.source || "", autocomplete: "off", spellcheck: "false" });
    const startInput = h("input", { name: "start", required: true, placeholder: " ", value: prefill.start !== undefined ? clock(prefill.start) : "", inputmode: "decimal", autocomplete: "off" });
    const endInput = h("input", { name: "end", required: true, placeholder: " ", value: prefill.end !== undefined ? clock(prefill.end) : "", inputmode: "decimal", autocomplete: "off" });
    const titleInput = h("input", { name: "title", required: true, maxlength: "100", placeholder: " ", dir: "auto" });
    const visibility = h("select", { class: "mu-select", name: "visibility" }, ["public", "unlisted", "private", "followers_only"].map(value => h("option", { value, i18n: "visibility_" + value })));
    const channelSelect = h("select", { class: "mu-select", name: "channel" });
    const channelSlot = h("div", { class: "svp-span-all" });
    const status = h("p", { class: "svp-dialog-status svp-span-all", role: "status" });
    const create = h("button", { type: "submit", class: "mx-btn mx-btn-filled", form: "svpClipCreateForm" }, [ui.icon("scissors"), h("span", { i18n: "svpClipsCreate" })]);
    const form = h("form", { class: "svp-dialog-body", id: "svpClipCreateForm", novalidate: true }, [
      h("div", { class: "svp-clip-fields" }, [
        h("div", { class: "svp-span-all" }, [field(sourceInput, "svpClipsSource")]),
        field(startInput, "svpClipsStart"), field(endInput, "svpClipsEnd"),
        h("p", { class: "svp-dialog-note svp-span-all", i18n: "svpClipsTimeHint" }),
        h("div", { class: "svp-span-all" }, [field(titleInput, "svpClipsTitle")]),
        channelSlot, h("div", { class: "svp-span-all" }, [selectField(visibility, "svpClipsVisibility")]),
        status,
      ]),
    ]);
    const dialog = dialogShell("svpClipCreate", "scissors", "svpClipsCreateTitle", form, [h("button", { type: "button", class: "mx-btn", "data-mu-close": "" }, [h("span", { i18n: "cancel" })]), create], { wide: true });
    onClose(dialog, () => {});
    controls.openModal(dialog);
    // Channels the clip can be saved to
    create.disabled = true;
    channelSlot.replaceChildren(h("span", { class: "mx-skeleton mx-skeleton-text" }));
    try {
      channels ||= (await api("videosLoad", "/channels")).channels || [];
      if (!channels.length) {
        channelSlot.replaceChildren(h("div", { class: "svp-lib-note", style: "flex-wrap:wrap" }, [ui.icon("info"), h("span", { i18n: "svpClipsNeedChannel" }),
          h("a", { class: "mx-btn mx-btn-tonal", href: "/supervidplayer/channel?create=1" }, [ui.icon("plus"), h("span", { i18n: "svpChCreate" })])]));
      } else {
        channelSelect.replaceChildren(...channels.map(channel => h("option", { value: channel.id, text: channel.name || channel.username || channel.id })));
        channelSlot.replaceChildren(selectField(channelSelect, "svpClipsChannel"));
        create.disabled = false;
      }
    } catch (error) {
      if (error?.name === "AbortError") return;
      channelSlot.replaceChildren(h("p", { class: "svp-dialog-status", text: ui.t("svpClipsErrChannels") }));
    }
    ui.translate(dialog); ui.enhance(dialog);
    dialog.querySelectorAll("select.mu-select").forEach(select => controls.enhanceSelect?.(select));
    (prefill.source ? titleInput : sourceInput).focus();
    form.addEventListener("submit", async event => {
      event.preventDefault();
      const sourceId = videoIdFrom(sourceInput.value), start = parseTime(startInput.value), end = parseTime(endInput.value), title = titleInput.value.trim();
      const problem = !sourceId ? [sourceInput, "svpClipsErrSourceMissing"] : !Number.isFinite(start) ? [startInput, "svpClipsErrTime"] : !Number.isFinite(end) ? [endInput, "svpClipsErrTime"]
        : end - start < 1 ? [endInput, "svpClipsErrRange"] : !title ? [titleInput, "svpClipsTitleRequired"] : null;
      if (problem) { status.textContent = ui.t(problem[1]); problem[0].focus(); return; }
      create.disabled = true; status.textContent = ui.t("svpClipsCreating");
      try {
        await api("request", "/clips", { method: "POST", body: { sourceId, start, end, title, channelId: channelSelect.value, visibility: visibility.value } });
        controls.closeModal(dialog);
        ui.toast(ui.t("svpClipsCreated"), { icon: "scissors" });
        await load();
      } catch (error) {
        if (error?.name === "AbortError") return;
        const key = { clips_disabled: "svpClipsErrDisabled", processing: "svpClipsErrProcessing", invalid_range: "svpClipsErrRange", title_required: "svpClipsTitleRequired", not_found: "svpClipsErrSource", unavailable: "svpClipsErrSource" }[error?.code]
          || (error?.status === 404 ? "svpClipsErrSource" : error?.status === 429 ? "svpClipsErrBusy" : "svpClipsErrCreate");
        status.textContent = ui.t(key);
      } finally { create.disabled = false; }
    });
  }

  // ------------------------------------------------------------------ cards
  function card(clip) {
    const range = clip.clip || {};
    const image = videos.safeMedia(clip.thumbnail);
    const thumb = h("button", { type: "button", class: "svp-clip-thumb", "aria-label": ui.t("svpClipsPlayNamed", { title: clip.title || "" }) }, [
      image ? h("img", { src: image, alt: "", loading: "lazy", decoding: "async" }) : h("span", { class: "svp-vcard-placeholder" }, [ui.icon("scissors")]),
      h("span", { class: "svp-vcard-duration", text: clock(clip.durationSeconds || (range.end - range.start)) }),
      h("span", { class: "svp-clip-play", "aria-hidden": "true" }, [ui.icon("play")]),
    ]);
    thumb.addEventListener("click", () => playDialog(clip));
    const badges = [];
    if (isProcessing(clip)) badges.push(h("span", { class: "svp-chip-status is-warning" }, [ui.icon("loader"), h("span", { text: ui.t("svpClipsProcessing", { percent: new Intl.NumberFormat(ui.locale, { style: "percent", maximumFractionDigits: 0 }).format(Math.min(1, Math.max(0, Number(clip.processing?.progress) || 0))) }) })]));
    else if (clip.status === "failed") badges.push(h("span", { class: "svp-chip-status is-danger" }, [ui.icon("circle-alert"), h("span", { i18n: "svpClipsFailed" })]));
    if (clip.visibility) badges.push(h("span", { class: "svp-chip-status" }, [ui.icon({ public: "globe", unlisted: "link", private: "lock", followers_only: "users" }[clip.visibility] || "eye"), h("span", { i18n: "visibility_" + clip.visibility })]));
    if (isReady(clip)) badges.push(h("span", { class: "svp-chip-status" }, [ui.icon("eye"), h("span", { text: ui.t("viewsCount", { n: videos.compact(clip.viewCount) }) })]));
    const id = "svpClipMenu-" + clip.id;
    const menu = h("div", { class: "mx-menu liquid-glass mx-menu-end", id, role: "menu", hidden: true }, [
      h("button", { type: "button", class: "mx-menu-item", role: "menuitem", "data-value": "rename" }, [ui.icon("pencil"), h("span", { i18n: "svpClipsRename" })]),
      h("button", { type: "button", class: "mx-menu-item", role: "menuitem", "data-value": "moment" }, [ui.icon("link-2"), h("span", { i18n: "svpClipsCopyMoment" })]),
      isReady(clip) ? h("button", { type: "button", class: "mx-menu-item", role: "menuitem", "data-value": "share" }, [ui.icon("share-2"), h("span", { i18n: "share" })]) : null,
      h("button", { type: "button", class: "mx-menu-item", role: "menuitem", "data-value": "studio" }, [ui.icon("sliders-horizontal"), h("span", { i18n: "svpClipsStudio" })]),
      h("button", { type: "button", class: "mx-menu-item is-danger", role: "menuitem", "data-value": "delete" }, [ui.icon("trash-2"), h("span", { i18n: "svpClipsDelete" })]),
    ]);
    menu.addEventListener("mx-select", event => {
      const value = event.detail.value;
      if (value === "rename") renameDialog(clip);
      else if (value === "moment") copy(momentUrl(clip));
      else if (value === "share") posts.share({ url: clipUrl(clip), title: clip.title, text: clip.channelName || "" });
      else if (value === "studio") window.SVPUploadDialog?.open({ mode: "edit", videoId: clip.id, step: "details" });
      else if (value === "delete") remove(clip);
    });
    const more = h("button", { type: "button", class: "mx-icon-btn", "data-mx-menu": id, "aria-controls": id, "aria-label": ui.t("svpClipsMoreNamed", { title: clip.title || "" }) }, [ui.icon("ellipsis-vertical")]);
    ui.bindMenu?.(more, menu, { multiple: true, boundary: page });
    const play = h("button", { type: "button", class: "mx-btn mx-btn-filled" }, [ui.icon("play"), h("span", { i18n: "svpClipsPlay" })]);
    play.addEventListener("click", () => playDialog(clip));
    const copyLink = h("button", { type: "button", class: "mx-btn mx-btn-tonal", disabled: clip.status === "failed" }, [ui.icon("link"), h("span", { i18n: "svpClipsCopyLink" })]);
    copyLink.addEventListener("click", () => copy(clipUrl(clip)));
    const source = range.sourceId ? h("p", { class: "svp-clip-source" }, [
      h("span", { i18n: "svpClipsFrom" }), " ",
      h("a", { href: videos.watchUrl({ id: range.sourceId }, { t: String(Math.floor(range.start || 0)) }), dir: "auto", text: range.sourceTitle || ui.t("svpClipsUntitledSource") }),
      range.sourceChannelName ? h("span", {}, [" · ", h("bdi", { text: range.sourceChannelName })]) : null,
    ]) : null;
    const percent = Math.min(100, Math.max(0, (Number(clip.processing?.progress) || 0) * 100));
    return h("li", {}, [h("article", { class: "svp-clip-card mx-card", "data-clip-id": clip.id }, [
      thumb,
      h("div", { class: "svp-clip-body" }, [
        h("div", { class: "svp-clip-title-row" }, [h("h3", { class: "svp-clip-title", dir: "auto", text: clip.title || "" }), h("div", { class: "mx-menu-anchor" }, [more, menu])]),
        h("span", { class: "svp-clip-range" }, [ui.icon("scissors"), h("span", { text: clock(range.start) + " – " + clock(range.end) }), h("span", { class: "mu-muted", text: "· " + length(range.end - range.start) })]),
        source,
        badges.length ? h("div", { class: "svp-vcard-badges" }, badges) : null,
        isProcessing(clip) ? h("div", { class: "svp-clip-progress", role: "progressbar", "aria-valuemin": "0", "aria-valuemax": "100", "aria-valuenow": String(Math.round(percent)), label: "svpClipsProgress" }, [h("span", { style: "inline-size:" + percent + "%" })]) : null,
        h("div", { class: "svp-clip-actions" }, [play, copyLink]),
      ]),
    ])]);
  }

  // ------------------------------------------------------------------ page
  const title = h("h1", { id: "svpClipsTitle" }, [ui.icon("scissors"), h("span", { i18n: "clips" })]);
  const subtitle = h("p", { class: "svp-page-sub" });
  const newClip = h("button", { type: "button", class: "mx-btn mx-btn-filled" }, [ui.icon("plus"), h("span", { i18n: "svpClipsNew" })]);
  newClip.addEventListener("click", () => createDialog(), { signal: lifecycle.signal });
  const refresh = h("button", { type: "button", class: "mx-icon-btn mx-icon-btn-tonal", label: "svpClipsRefresh", "data-tooltip": "" }, [ui.icon("refresh-cw")]);
  refresh.addEventListener("click", () => load(), { signal: lifecycle.signal });
  const head = h("header", { class: "svp-lib-head" }, [h("div", { class: "svp-lib-head-text" }, [title, subtitle]), h("div", { class: "svp-lib-head-actions" }, [refresh, newClip])]);
  const search = h("input", { type: "search", placeholder: " ", autocomplete: "off" });
  search.addEventListener("input", () => { query = search.value; renderGrid(); }, { signal: lifecycle.signal });
  const sortSelect = h("select", { class: "mu-select" }, SORTS.map(value => h("option", { value, i18n: "svpClipsSort_" + value })));
  sortSelect.value = sort;
  sortSelect.addEventListener("change", () => { sort = sortSelect.value; window.SVPStorage.local.setItem("svp-clips-sort", sort); renderGrid(); }, { signal: lifecycle.signal });
  const channelSelect = h("select", { class: "mu-select" });
  channelSelect.addEventListener("change", () => { channelFilter = channelSelect.value; renderGrid(); }, { signal: lifecycle.signal });
  const channelField = selectField(channelSelect, "svpClipsChannel");
  const toolbar = h("div", { class: "svp-toolbar" }, [field(search, "svpClipsSearch"), selectField(sortSelect, "sortBy"), channelField]);
  const results = h("p", { class: "mu-muted", role: "status" });
  const grid = h("ul", { class: "svp-clips-grid", "aria-labelledby": "svpClipsTitle" });
  const content = h("div", { class: "svp-page", style: "padding:0" }, [toolbar, results, grid]);

  function stateView(icon, heading, body, actions = [], alert = false) {
    return h("div", { class: "svp-empty", role: alert ? "alert" : null }, [h("span", { class: "mx-shape mx-shape-clover mx-shape-morph", "aria-hidden": "true" }, [ui.icon(icon)]),
      h("h2", { i18n: heading }), body ? h("p", { i18n: body }) : null, actions.length ? h("div", { class: "svp-toolbar", style: "justify-content:center" }, actions) : null]);
  }
  function finish() { root.removeAttribute("aria-busy"); ui.translate(root); ui.enhance(root); root.querySelectorAll("select.mu-select").forEach(select => controls.enhanceSelect?.(select)); }

  function shown() {
    const needle = query.trim().toLocaleLowerCase(ui.locale);
    const list = clips.filter(clip => (channelFilter === "all" || clip.channelId === channelFilter) &&
      (!needle || [clip.title, clip.clip?.sourceTitle, clip.clip?.sourceChannelName, clip.channelName].join(" ").toLocaleLowerCase(ui.locale).includes(needle)));
    const date = clip => Date.parse(clip.publishedAt || clip.createdAt) || 0, span = clip => (clip.clip?.end || 0) - (clip.clip?.start || 0);
    const order = { newest: (a, b) => date(b) - date(a), oldest: (a, b) => date(a) - date(b), title: (a, b) => String(a.title || "").localeCompare(String(b.title || ""), ui.locale),
      longest: (a, b) => span(b) - span(a), shortest: (a, b) => span(a) - span(b), views: (a, b) => (Number(b.viewCount) || 0) - (Number(a.viewCount) || 0) }[sort];
    return list.sort(order);
  }
  function renderGrid() {
    const list = shown();
    const own = [...new Map(clips.map(clip => [clip.channelId, clip.channelName || clip.channelId])).entries()];
    channelField.hidden = own.length < 2;
    if (!own.some(([id]) => id === channelFilter)) channelFilter = "all";
    const options = [h("option", { value: "all", i18n: "svpClipsAllChannels" }), ...own.map(([id, name]) => h("option", { value: id, text: name }))];
    const signature = own.map(([id, name]) => id + name).join("|");
    if (channelSelect.dataset.signature !== signature) { channelSelect.replaceChildren(...options); channelSelect.dataset.signature = signature; ui.translate(channelSelect); controls.enhanceSelect?.(channelSelect); }
    channelSelect.value = channelFilter;
    subtitle.textContent = posts.plural("svpClipsCount", clips.length);
    results.textContent = query.trim() || channelFilter !== "all" ? ui.t("svpClipsShowing", { n: number(list.length), total: number(clips.length) }) : "";
    grid.replaceChildren(...(list.length ? list.map(card) : [h("li", { style: "grid-column:1/-1" }, [stateView("search-x", "svpClipsNoMatch", "svpClipsNoMatchBody")])]));
    ui.translate(grid); ui.enhance(grid);
  }
  function render() {
    clearTimeout(poll);
    if (!signedIn()) {
      subtitle.textContent = "";
      newClip.hidden = true; refresh.hidden = true;
      const signIn = h("a", { class: "mx-btn mx-btn-filled", href: "/signin/?" + new URLSearchParams({ continue: location.pathname + location.search }) }, [ui.icon("log-in"), h("span", { i18n: "signIn" })]);
      root.replaceChildren(head, stateView("scissors", "svpClipsSignedOutTitle", "svpClipsSignedOutBody", [signIn,
        h("a", { class: "mx-btn mx-btn-tonal", href: "/supervidplayer/leaderboard" }, [ui.icon("trophy"), h("span", { i18n: "svpClipsBrowse" })])]),
        h("p", { class: "svp-lib-note", style: "justify-content:center" }, [ui.icon("shield-check"), h("span", { i18n: "svpClipsSignedOutNote" })]));
      return finish();
    }
    newClip.hidden = false; refresh.hidden = false;
    if (!clips.length) {
      subtitle.textContent = posts.plural("svpClipsCount", 0);
      const make = h("button", { type: "button", class: "mx-btn mx-btn-filled" }, [ui.icon("plus"), h("span", { i18n: "svpClipsNew" })]);
      make.addEventListener("click", () => createDialog());
      root.replaceChildren(head, stateView("scissors", "svpClipsEmpty", "svpClipsEmptyBody", [make, h("a", { class: "mx-btn mx-btn-tonal", href: "/supervidplayer/leaderboard" }, [ui.icon("trophy"), h("span", { i18n: "svpClipsBrowse" })])]));
      return finish();
    }
    if (!content.isConnected) root.replaceChildren(head, content);
    renderGrid();
    finish();
    schedulePoll();
  }
  // While clips are processing, check again every few seconds (only while this page is open)
  function schedulePoll() {
    clearTimeout(poll);
    if (!clips.some(isProcessing) || lifecycle.signal.aborted) return;
    poll = setTimeout(async () => {
      if (page.hidden || document.hidden || document.querySelector(".mu-modal:not([hidden]), .mx-menu:not([hidden])") || grid.contains(document.activeElement)) return schedulePoll();
      try { clips = (await api("videosLoad", "/clips")).clips || []; render(); } catch { schedulePoll(); }
    }, 5000);
  }

  async function load() {
    clearTimeout(poll);
    if (!signedIn()) { clips = []; return render(); }
    request?.abort();
    const operation = new AbortController();
    request = operation;
    root.setAttribute("aria-busy", "true");
    refresh.disabled = true;
    if (!mounted) {
      root.replaceChildren(head, h("ul", { class: "svp-clips-grid", "aria-hidden": "true" }, Array.from({ length: 6 }, () => h("li", { class: "svp-clip-skeleton mx-card" }, [
        h("span", { class: "mx-skeleton svp-lib-sk-thumb" }), h("span", { class: "mx-skeleton mx-skeleton-text" }), h("span", { class: "mx-skeleton mx-skeleton-text", style: "width:60%" }),
      ]))));
      ui.translate(root);
    }
    const done = page.hidden ? null : window.SVPProgress?.begin?.();
    try {
      const data = await window.SVPApi.request("videosLoad", "/clips", { signal: AbortSignal.any ? AbortSignal.any([operation.signal, lifecycle.signal]) : operation.signal });
      if (operation.signal.aborted) return;
      clips = Array.isArray(data?.clips) ? data.clips : [];
      mounted = true;
      render();
    } catch (error) {
      if (error?.name === "AbortError" || operation.signal.aborted) return;
      if (error?.status === 401) { render(); return; }
      const retry = h("button", { type: "button", class: "mx-btn mx-btn-filled" }, [ui.icon("refresh-cw"), h("span", { i18n: "retry" })]);
      retry.addEventListener("click", () => load());
      mounted = false;
      root.replaceChildren(head, stateView(error?.code === "offline" ? "wifi-off" : "cloud-alert", error?.code === "offline" ? "svpClipsOffline" : "svpClipsErrLoad", "svpClipsErrLoadBody", [retry], true));
      finish();
    } finally {
      if (request === operation) { request = null; refresh.disabled = false; done?.(); }
    }
  }

  document.addEventListener("svp-session-change", () => { channels = null; mounted = false; load(); }, { signal: lifecycle.signal });
  page.addEventListener("svp-view-hidden", () => { clearTimeout(poll); request?.abort(); }, { signal: lifecycle.signal });
  page.addEventListener("component-loading", () => { lifecycle.abort(); clearTimeout(poll); request?.abort(); }, { once: true });
  page.setAttribute("data-svp-clips-ready", "");
  root.replaceChildren(head);
  ui.translate(root); ui.enhance(root);
  (window.SVPSettings?.ready || Promise.resolve()).then(async () => {
    if (lifecycle.signal.aborted) return;
    await load();
    // Deep link: ?source=ID&start=…&end=… opens Create clip
    const params = new URLSearchParams(location.search);
    const source = params.get("source") || params.get("v");
    if (source && signedIn() && !lifecycle.signal.aborted) {
      const start = parseTime(params.get("start")), end = parseTime(params.get("end"));
      createDialog({ source, start: Number.isFinite(start) ? start : undefined, end: Number.isFinite(end) ? end : undefined });
    }
  });
})();
