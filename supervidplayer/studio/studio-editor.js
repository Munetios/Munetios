/*!
 * SuperVidPlayer Studio video editor (studio-editor.js), for videos and Shorts:
 * Details, Audience, Comments, Captions, Chapters, End screens, Editor (trim, cut, blur: studio-video-edit.js), Processing and Visibility, with a preview player
 * (custom controls), a save bar that shows the save state, and edits that stay on screen when a save fails.
 * Saves carry the revision they started from; if someone else saved first, the creator chooses to keep theirs or reload.
 */
(() => {
  "use strict";
  const S = window.Studio;
  const { h, icon, t, fmt, api, errorText } = S;
  const TABS = [
    { value: "details", key: "stTabDetails", icon: "type" },
    { value: "audience", key: "stTabAudience", icon: "users" },
    { value: "comments", key: "stTabComments", icon: "messages-square" },
    { value: "captions", key: "stTabCaptions", icon: "captions" },
    { value: "chapters", key: "stTabChapters", icon: "list-ordered" },
    { value: "endscreens", key: "stTabEndScreens", icon: "layout-grid" },
    { value: "editor", key: "stTabEditor", icon: "scissors" },
    { value: "processing", key: "stTabProcessing", icon: "cpu" },
    { value: "visibility", key: "stTabVisibility", icon: "globe" },
  ];
  function parseClock(text) {
    const parts = String(text).trim().split(":").map((part) => part.trim());
    if (!parts.length || parts.some((part) => !/^\d+(?:[.,]\d+)?$/.test(part)) || parts.length > 3) return NaN;
    return parts.map((part) => Number(part.replace(",", "."))).reduce((total, part) => total * 60 + part, 0);
  }
  S.parseClock = parseClock;

  // Preview with Studio's own controls (no native media controls)
  function player(video, { onTime } = {}) {
    const short = video.kind === "short";
    const box = h("div", { class: "st-player" + (short ? " is-short" : "") });
    const wrap = h("div", { class: "st-preview" }, [box]);
    const src = video.previewSrc || (video.status === "ready" ? "/api/supervidplayer/media/" + encodeURIComponent(video.id) + "/download.mp4" : "");
    if (!src) {
      box.append(...[video.thumbnail ? h("img", { class: "st-player-poster", src: video.thumbnail, alt: "" }) : null, h("div", { class: "st-player-empty" }, [h("span", { i18n: video.status === "processing" || video.status === "uploading" ? "stPreviewSoon" : "stPreviewUnavailable" })])].filter(Boolean));
      return { node: wrap, video: null };
    }
    const media = h("video", { src, poster: video.thumbnail || null, preload: "metadata", playsinline: true });
    const cue = h("div", { class: "st-player-cue", "aria-live": "off" });
    box.append(media, cue);
    const play = h("button", { type: "button", class: "mx-icon-btn mx-icon-btn-filled", "aria-label": t("stPlay") }, [icon("play")]);
    const seek = h("input", { type: "range", min: "0", max: "1000", value: "0", step: "1", "aria-label": t("stSeek") });
    const time = h("span", { class: "st-player-time", text: "0:00 / " + fmt.duration(video.durationSeconds) });
    const bar = h("div", { class: "st-player-bar" }, [play, h("div", { class: "mx-slider" }, [seek]), time]);
    wrap.append(bar);
    const paintPlay = () => { play.replaceChildren(...[icon(media.paused ? "play" : "pause")].filter(Boolean)); play.setAttribute("aria-label", t(media.paused ? "stPlay" : "stPause")); };
    play.addEventListener("click", () => { if (media.paused) media.play().catch(() => S.toast(t("stErrPlayback"), "error")); else media.pause(); });
    media.addEventListener("click", () => play.click());
    media.addEventListener("play", paintPlay);
    media.addEventListener("pause", paintPlay);
    media.addEventListener("error", () => { box.append(h("div", { class: "st-player-empty" }, [h("span", { i18n: "stPreviewUnavailable" })])); bar.hidden = true; });
    media.addEventListener("timeupdate", () => {
      const duration = media.duration || video.durationSeconds || 0;
      if (document.activeElement !== seek && duration) { seek.value = String(Math.round((media.currentTime / duration) * 1000)); seek.dispatchEvent(new Event("input", { bubbles: true })); }
      time.textContent = fmt.duration(media.currentTime) + " / " + fmt.duration(duration);
      seek.setAttribute("aria-valuetext", fmt.duration(media.currentTime));
      onTime?.(media.currentTime, cue);
    });
    seek.addEventListener("change", () => { const duration = media.duration || video.durationSeconds || 0; media.currentTime = (Number(seek.value) / 1000) * duration; });
    seek.addEventListener("keydown", (event) => { if (event.key === " ") { event.preventDefault(); play.click(); } });
    return { node: wrap, video: media, cue };
  }
  S.player = player;

  async function render(ctx) {
    const { view, route } = ctx;
    const videoId = route.parts[0];
    const tab = TABS.some((item) => item.value === route.parts[1]) ? route.parts[1] : "details";
    if (!videoId) { await S.navigate(S.BASE + "/content/videos", { replace: true }); return; }
    view.append(S.skeleton(6));
    let data;
    try { data = await api("videos", { query: { id: videoId }, signal: ctx.signal }); }
    catch (error) {
      if (S.aborted(error) || !ctx.alive()) return;
      view.replaceChildren(...[S.stateView({ icon: error.status === 404 || error.status === 403 ? "search-x" : "circle-alert", tone: "error", title: error.status === 404 || error.status === 403 ? "stVideoMissingTitle" : "stErrVideoTitle", body: errorText(error, "stErrLoadVideo"), actions: [S.actionButton("stTryAgain", "refresh-cw", ctx.rerender), S.linkButton("stBackToContent", S.BASE + "/content/videos", "arrow-left", false)] })].filter(Boolean));
      return;
    }
    if (!ctx.alive()) return;
    if (data.video.channelId !== ctx.channelId) { view.replaceChildren(S.stateView({ icon: "lock", tone: "error", title: "stOtherChannelTitle", body: "stOtherChannelBody", actions: [S.actionButton("stSwitchToItsChannel", "repeat-2", () => S.selectChannel(data.video.channelId)), S.linkButton("stBackToContent", S.BASE + "/content/videos", "arrow-left", false)] })); return; }
    let video = data.video;
    const captionLanguages = data.captionLanguages;
    let draft = {};
    let saving = false;
    const value = (field) => (Object.hasOwn(draft, field) ? draft[field] : video[field]);
    const saveStatus = h("span", { class: "st-save-status", role: "status" }, [h("span", { i18n: "stAllSaved" })]);
    const discard = h("button", { type: "button", class: "mx-btn mx-btn-glass", disabled: true }, [h("span", { i18n: "stDiscard" })]);
    const save = h("button", { type: "button", class: "mx-btn mx-btn-filled", disabled: true }, [icon("save"), h("span", { i18n: "stSave" })]);
    function paintSaveState(errorMessage) {
      const dirty = Object.keys(draft).length > 0;
      save.disabled = !dirty || saving;
      discard.disabled = !dirty || saving;
      saveStatus.classList.toggle("is-error", Boolean(errorMessage));
      saveStatus.replaceChildren(...[icon(errorMessage ? "circle-alert" : saving ? "loader" : dirty ? "circle-dot" : "circle-check"), h("span", { text: errorMessage || t(saving ? "stSaving" : dirty ? "stUnsavedChanges" : "stAllSaved") })].filter(Boolean));
    }
    function change(field, next) {
      const same = JSON.stringify(next) === JSON.stringify(video[field]);
      if (same) delete draft[field]; else draft[field] = next;
      paintSaveState();
    }
    let videoEdit = null; // the Editor tab keeps its own unsaved edits
    S.setGuard(() => Object.keys(draft).length > 0 || Boolean(videoEdit?.dirty()));

    // Adds the video to the playlists newly checked and removes it from the ones unchecked
    async function savePlaylists(next) {
      const before = new Set(video.playlistIds || []), after = new Set(next);
      for (const id of after) if (!before.has(id)) await api("playlists", { method: "POST", body: { action: "add", id, videoId: String(video.id) } });
      for (const id of before) if (!after.has(id)) await api("playlists", { method: "POST", body: { action: "remove", id, videoId: String(video.id) } });
      for (const option of playlistOptions || []) option.contains = after.has(option.id);
    }
    async function doSave(force = false) {
      if (!Object.keys(draft).length || saving) return;
      const problem = validate();
      if (problem) { paintSaveState(problem); return; }
      saving = true;
      paintSaveState();
      const { playlistIds, ...fields } = draft;
      const body = { id: video.id, baseRevision: video.revision || 0, ...fields, ...(force ? { force: true } : {}) };
      if (body.visibility === "scheduled") body.publishAt = draft.publishAt ?? video.publishAt;
      try {
        if (playlistIds) { await savePlaylists(playlistIds); video.playlistIds = playlistIds; delete draft.playlistIds; }
        const result = Object.keys(fields).length ? await api("videos", { method: "PATCH", body }) : { video };
        if (!ctx.alive()) return;
        const kept = video.playlistIds;
        video = result.video;
        video.playlistIds = kept;
        draft = {};
        saving = false;
        paintSaveState();
        S.toast(t("stChangesSaved"), "success");
        S.emit("video-changed", video);
        paintHeader();
        renderTab();
      } catch (error) {
        saving = false;
        if (error.code === "edit_conflict" && error.data?.current) {
          paintSaveState(t("stErrConflict"));
          const keepMine = await S.confirm({ title: t("stConflictTitle"), body: t("stConflictBody"), confirmLabel: t("stKeepMine"), cancelLabel: t("stLoadLatest"), icon: "git-compare" });
          if (keepMine) { video.revision = error.data.current.revision; await doSave(true); }
          else { video = error.data.current; draft = {}; paintSaveState(); paintHeader(); renderTab(); }
          return;
        }
        // The edits stay on screen, so nothing is lost; Save tries again
        paintSaveState(errorText(error, "stErrSaveVideo") + " " + t("stEditsKept"));
      }
    }
    save.addEventListener("click", () => doSave());
    discard.addEventListener("click", () => { draft = {}; paintSaveState(); renderTab(); });

    function validate() {
      const title = value("title");
      if (!String(title || "").trim()) return t("stErrTitleRequired");
      if (draft.chapters) {
        const list = draft.chapters;
        if (list.length && (list[0].start !== 0 || list.some((item, index) => !Number.isFinite(item.start) || !item.title.trim() || (video.durationSeconds && item.start >= video.durationSeconds) || (index && item.start - list[index - 1].start < 1)))) return t("stErrChapters");
      }
      const visibility = value("visibility");
      if (visibility === "scheduled" && Object.hasOwn(draft, "publishAt") && !(Date.parse(draft.publishAt) > Date.now())) return t("stErrPublishDate");
      if (visibility === "scheduled" && !Object.hasOwn(draft, "publishAt") && !(Date.parse(video.publishAt) > Date.now())) return t("stErrPublishDate");
      return "";
    }

    // ---- layout
    const head = h("header", { class: "st-page-head" });
    function paintHeader() {
      const st = S.videoState(video);
      head.replaceChildren(...[
        h("div", { class: "st-stack", style: "gap:6px" }, [
          h("a", { class: "st-link st-row", style: "gap:6px", href: S.href(S.BASE + "/content/" + (video.kind === "short" ? "shorts" : "videos")) }, [icon("arrow-left"), h("span", { i18n: video.kind === "short" ? "stBackToShorts" : "stBackToVideos" })]),
          h("h1", { dir: "auto", text: video.title || t("stUntitled") }),
          h("div", { class: "st-row" }, [S.status(st.key, st.tone, st.icon), h("span", { class: "st-muted", i18n: video.kind === "short" ? "stShort" : "stVideo" }), S.deletionNote(video)].filter(Boolean)),
        ]),
        h("div", { class: "st-head-actions" }, [
          video.published ? h("a", { class: "mx-btn mx-btn-glass", href: "/supervidplayer/watch?v=" + encodeURIComponent(video.id) }, [icon("external-link"), h("span", { i18n: "stWatchOnSvp" })]) : null,
          S.can("captions") ? h("a", { class: "mx-btn mx-btn-glass", href: S.href(S.BASE + "/subtitles/" + encodeURIComponent(video.id)) }, [icon("captions"), h("span", { i18n: "stEditSubtitles" })]) : null,
        ]),
      ].filter(Boolean));
    }
    paintHeader();
    const tabBar = S.tabs(TABS.map((item) => ({ ...item, href: S.BASE + "/video/" + encodeURIComponent(video.id) + "/" + item.value })), tab, { label: "stEditorTabs" });
    const panel = h("section", { class: "st-card", role: "tabpanel", "aria-label": t(TABS.find((item) => item.value === tab).key) });
    const preview = player(video);
    const facts = h("dl", { class: "st-facts" }, [
      h("div", {}, [h("dt", { i18n: "stVideoLink" }), h("dd", {}, [h("a", { class: "st-link", href: "/supervidplayer/watch?v=" + encodeURIComponent(video.id), text: location.origin + "/supervidplayer/watch?v=" + video.id })])]),
      h("div", {}, [h("dt", { i18n: "stDuration" }), h("dd", { text: fmt.duration(video.durationSeconds) })]),
      video.width ? h("div", {}, [h("dt", { i18n: "stResolution" }), h("dd", { text: video.width + " × " + video.height })]) : null,
      h("div", {}, [h("dt", { i18n: "stFileName" }), h("dd", { dir: "auto", text: video.metadata?.fileName || video.metadata?.technical?.fileName || "—" })]),
    ]);
    const copy = h("button", { type: "button", class: "mx-btn mx-btn-glass", onClick: async () => { try { await navigator.clipboard.writeText(location.origin + "/supervidplayer/watch?v=" + video.id); S.toast(t("stLinkCopied"), "success"); } catch { S.toast(t("stErrCopy"), "error"); } } }, [icon("copy"), h("span", { i18n: "stCopyLink" })]);
    const side = h("aside", { class: "st-editor-side" }, [h("section", { class: "st-card", "aria-label": t("stPreview") }, [preview.node, facts, copy])]);
    const savebar = h("div", { class: "st-savebar" }, [saveStatus, h("div", { class: "st-row" }, [discard, save])]);
    view.replaceChildren(head, h("div", { class: "st-editor" }, [h("div", { class: "st-stack" }, [tabBar, panel, savebar]), side]));
    S.setTitle(video.title || t("stUntitled"), t(TABS.find((item) => item.value === tab).key));

    // ---- tabs
    let thumbs;
    function paintThumbs() {
      const choice = value("thumbnailChoice") || "auto-1";
      const items = (video.autoThumbnails || []).map((src, index) => h("button", { type: "button", class: "st-thumb-choice", "aria-pressed": String(choice === "auto-" + (index + 1)), "aria-label": t("stThumbAuto", { n: fmt.number(index + 1) }), onClick: () => { change("thumbnailChoice", "auto-" + (index + 1)); paintThumbs(); } }, [h("img", { src, alt: "" })]));
      if (video.customThumbnail) items.push(h("button", { type: "button", class: "st-thumb-choice", "aria-pressed": String(choice === "custom"), "aria-label": t("stThumbCustom"), onClick: () => { change("thumbnailChoice", "custom"); paintThumbs(); } }, [h("img", { src: video.customThumbnail, alt: "" })]));
      const file = h("input", { type: "file", accept: "image/png,image/jpeg,image/webp", hidden: true });
      file.addEventListener("change", async () => {
        const picked = file.files[0];
        file.value = "";
        if (!picked) return;
        try {
          const image = await S.readThumbnail(picked);
          if (!ctx.alive()) return;
          const result = await api("videos", { method: "POST", body: { id: video.id, action: "thumbnail", image } });
          if (!ctx.alive()) return;
          video = { ...result.video, revision: result.video.revision };
          delete draft.thumbnailChoice;
          paintThumbs(); paintSaveState();
          S.toast(t("stThumbSaved"), "success");
          S.emit("video-changed", video);
        } catch (error) { S.toast(errorText(error, "stErrThumb"), "error"); }
      });
      thumbs.replaceChildren(...[h("div", { class: "st-thumb-choices" }, [...items, h("button", { type: "button", class: "st-thumb-choice is-upload", onClick: () => file.click() }, [icon("image-up"), h("span", { i18n: "stUploadThumb" })])]), file, !(video.autoThumbnails || []).length ? h("p", { class: "st-muted", style: "margin:0", i18n: "stThumbsAfterProcessing" }) : null].filter(Boolean));
    }
    // Playlists this video is in, among the channel's playlists (saved with the other edits)
    let playlistOptions = null;
    function playlistsField() {
      const labelId = S.id("pl");
      const box = h("div", { class: "st-stack st-playlist-picker", role: "group", "aria-labelledby": labelId }, [S.skeleton(2)]);
      const create = h("button", { type: "button", class: "mx-btn mx-btn-glass" }, [icon("list-plus"), h("span", { i18n: "stNewPlaylist" })]);
      function paint() {
        const chosen = new Set(value("playlistIds") || []);
        const rows = playlistOptions.map((option) => {
          const input = h("input", { type: "checkbox", class: "st-check-input", checked: chosen.has(option.id) });
          input.addEventListener("change", () => {
            const next = new Set(value("playlistIds") || []);
            if (input.checked) next.add(option.id); else next.delete(option.id);
            change("playlistIds", [...next].sort());
          });
          return h("label", { class: "st-check-row" }, [input, h("bdi", { dir: "auto", class: "st-check-title", text: option.title || t("stUntitled") }), h("span", { class: "st-muted", i18n: S.visibilityKey(option.visibility) })]);
        });
        box.replaceChildren(...(rows.length ? rows : [h("p", { class: "st-muted", style: "margin:0", i18n: "stNoPlaylistsYet" })]), h("div", { class: "st-row" }, [create]));
        window.MunetiosExpressive.translate?.(box);
      }
      create.addEventListener("click", async () => {
        const playlist = await S.playlists.create(ctx.channelId, { videoId: video.id });
        if (!playlist || !ctx.alive()) return;
        playlistOptions.push({ id: playlist.id, title: playlist.title, visibility: playlist.visibility, contains: true });
        video.playlistIds = [...new Set([...(video.playlistIds || []), playlist.id])].sort();
        if (Object.hasOwn(draft, "playlistIds")) change("playlistIds", [...new Set([...draft.playlistIds, playlist.id])].sort());
        paint();
      });
      (async () => {
        try {
          if (!playlistOptions) {
            playlistOptions = await S.playlists.all(ctx.channelId, { videoId: video.id, signal: ctx.signal });
            video.playlistIds = playlistOptions.filter((option) => option.contains).map((option) => option.id).sort();
          }
          if (ctx.alive()) paint();
        } catch (error) { if (!S.aborted(error) && ctx.alive()) S.failure(box, error, "stErrLoadPlaylists", () => renderTab()); }
      })();
      return S.field("stPlaylists", box, { labelId, help: "stPlaylistsHelp" });
    }
    function tabDetails() {
      const gamePicker = window.SVPGames.picker({ category: value("category"), gameId: value("gameId"), game: video.game, gameDetection: video.gameDetection }, patch => change("gameId", patch.gameId));
      thumbs = h("div", { class: "st-stack" });
      paintThumbs();
      const title = S.textInput("stTitle", { value: value("title") || "", max: 100, onInput: (next) => { change("title", next); title.setError(next.trim() ? "" : t("stErrTitleRequired")); } });
      return [
        title,
        S.textInput("stDescription", { value: value("description") || "", max: 5000, multiline: true, rows: 8, onInput: (next) => change("description", next) }),
        S.field("stThumbnail", thumbs, { labelId: S.id("th"), help: "stThumbHelp" }),
        S.tagsInput("stTags", { value: value("tags") || [], help: "stTagsHelp", onChange: (next) => change("tags", next) }),
        S.can("content") ? playlistsField() : null,
        h("div", { class: "st-field-row" }, [
          h("div", { class: "st-stack", "data-game-category-field": "" }, [S.select("stCategory", { value: value("category") || "standard", items: S.categoryItems(), onChange: (next) => { change("category", next); gamePicker.setCategory(next); } }), gamePicker]),
          S.select("stVideoLanguage", { value: value("language") || "", items: S.languageItems(), onChange: (next) => change("language", next || null) }),
        ]),
        h("div", { class: "st-field-row" }, [
          S.picker("stRecordingDate", { kind: "date", value: value("recordingDate") || "", clearable: true, onChange: (next) => change("recordingDate", next || null) }),
          S.select("stLicense", { value: value("license") || "standard", items: S.licenseItems(), onChange: (next) => change("license", next) }),
        ]),
        S.textInput("stLocation", { value: value("location") || "", max: 200, onInput: (next) => change("location", next) }),
        vrField(),
      ];
    }
    // 360° and VR: found in the file's information, or set here (svp-vr.js on the server)
    function vrField() {
      const saved = video.vrChoice || "auto";
      const items = ["auto", "flat", "360", "360-tb", "360-sbs", "180", "180-sbs", "180-tb"].map((code) => ({ value: code, key: "stVr_" + code.replace(/-/g, "_") }));
      return S.select("stVr", { value: Object.hasOwn(draft, "vr") ? draft.vr : saved, items, help: video.vrDetected ? "stVrHelpDetected" : "stVrHelp", onChange: (next) => {
        if (next === saved) delete draft.vr; else draft.vr = next;
        paintSaveState();
      } });
    }
    function tabAudience() {
      const age = S.switchRow("stAgeRestricted", { sub: "stAgeRestrictedHelp", checked: Boolean(value("ageRestricted")), disabled: Boolean(value("madeForKids")), onChange: (next) => change("ageRestricted", next) });
      return [
        S.radios("stMadeForKidsQuestion", { name: S.id("kids"), value: value("madeForKids") ? "yes" : "no", items: [{ value: "yes", key: "stMadeForKidsYes", sub: "stMadeForKidsYesHelp" }, { value: "no", key: "stMadeForKidsNo" }], onChange: (next) => { change("madeForKids", next === "yes"); if (next === "yes") { change("ageRestricted", false); age.input.checked = false; } age.input.disabled = next === "yes"; } }),
        age,
        S.select("stRating", { value: value("rating") || "general", items: S.ratingItems(), onChange: (next) => change("rating", next) }),
        S.switchRow("stPaidPromotion", { sub: "stPaidPromotionHelp", checked: Boolean(value("paidPromotion")), onChange: (next) => change("paidPromotion", next) }),
        S.switchRow("stSynthetic", { sub: "stSyntheticHelp", checked: Boolean(value("syntheticContent")), onChange: (next) => change("syntheticContent", next) }),
      ];
    }
    function tabComments() {
      return [
        S.switchRow("stCommentsOn", { sub: "stCommentsOnHelp", checked: value("commentsEnabled") !== false, onChange: (next) => change("commentsEnabled", next) }),
        S.select("stCommentModeration", { value: value("commentModeration") || "allow_all", items: S.moderationItems(), help: value("madeForKids") ? "stKidsModerationHelp" : "stCommentModerationHelp", onChange: (next) => change("commentModeration", next) }),
        S.switchRow("stShowCounts", { sub: "stShowCountsHelp", checked: value("showCounts") !== false, onChange: (next) => change("showCounts", next) }),
      ];
    }
    function languageLabel(code) {
      const match = Array.isArray(captionLanguages) ? captionLanguages.find((item) => (item.code || item.value || item) === code) : null;
      try { return match?.name || new Intl.DisplayNames([window.MunetiosExpressive.locale], { type: "language" }).of(code) || code; } catch { return code; }
    }
    function tabCaptions() {
      const list = h("ul", { class: "st-list" });
      const job = video.captionJob;
      const paintTracks = () => {
        list.replaceChildren(...[...(video.captions || []).map((track) => h("li", { class: "st-list-item" }, [
          icon("captions"),
          h("span", { class: "st-list-text" }, [h("span", { class: "st-list-title", text: languageLabel(track.language) }), h("span", { class: "st-list-sub" }, [h("span", { i18n: track.kind === "auto" ? "stCaptionAuto" : "stCaptionManual" }), track.status === "draft" ? " · " : "", track.status === "draft" ? h("span", { i18n: "stStateDraft" }) : ""])]),
          S.can("captions") ? h("a", { class: "mx-btn mx-btn-glass", href: S.href(S.BASE + "/subtitles/" + encodeURIComponent(video.id), { lang: track.language, kind: track.kind }) }, [icon("pencil"), h("span", { i18n: "stEdit" })]) : null,
          S.can("captions") ? h("button", { type: "button", class: "mx-icon-btn", "aria-label": t("stRemoveTrack", { language: languageLabel(track.language) }), onClick: async () => {
            if (!(await S.confirm({ title: t("stRemoveTrackTitle"), body: t("stRemoveTrackBody", { language: languageLabel(track.language) }), confirmLabel: t("stRemove"), danger: true, icon: "trash-2" }))) return;
            try { const result = await api("videos", { method: "POST", body: { id: video.id, action: "remove-captions", language: track.language, kind: track.kind } }); video = { ...video, captions: result.video.captions, revision: result.video.revision }; paintTracks(); S.toast(t("stTrackRemoved"), "success"); }
            catch (error) { S.toast(errorText(error, "stErrRemoveTrack"), "error"); }
          } }, [icon("trash-2")]) : null,
        ]))].filter(Boolean));
        if (!(video.captions || []).length) list.append(h("li", { class: "st-muted", i18n: "stNoCaptions" }));
      };
      paintTracks();
      const language = S.select("stCaptionLanguage", { value: video.language || "en", items: S.languageItems(S.LANGS, { none: false }) });
      const status = h("p", { class: "st-muted", style: "margin:0", role: "status" });
      const file = h("input", { type: "file", accept: ".vtt,.srt,text/vtt", hidden: true });
      file.addEventListener("change", async () => {
        const picked = file.files[0];
        file.value = "";
        if (!picked) return;
        status.textContent = t("stSaving");
        try {
          const cues = S.parseCaptions(await picked.text());
          const result = await api("videos", { method: "POST", body: { id: video.id, action: "captions", language: language.box.value || "en", kind: "manual", cues, publish: true } });
          video = { ...video, captions: result.video.captions, revision: result.video.revision };
          paintTracks();
          status.textContent = t("stCaptionAdded", { n: fmt.number(cues.length) });
        } catch (error) { status.textContent = errorText(error, "stErrCaptionsSave"); }
      });
      const generate = h("button", { type: "button", class: "mx-btn mx-btn-glass", disabled: video.status !== "ready" || ["queued", "processing"].includes(job?.state) }, [icon("sparkles"), h("span", { i18n: "stGenerateCaptions" })]);
      generate.addEventListener("click", async () => {
        try { const result = await api("videos", { method: "POST", body: { id: video.id, action: "auto-captions", language: language.box.value || undefined } }); video.captionJob = result.captionJob; generate.disabled = true; status.textContent = t("stCaptionsQueued"); }
        catch (error) { status.textContent = errorText(error, "stErrGenerateCaptions"); }
      });
      if (job && ["queued", "processing"].includes(job.state)) status.textContent = t("stCaptionsRunning", { percent: fmt.percent(Number(job.progress) || 0) });
      else if (job?.state === "failed") status.textContent = t("stErrGenerateCaptions");
      else if (job?.state === "no_speech") status.textContent = t("stCaptionsNoSpeech");
      return [
        S.switchRow("stAutoCaptions", { sub: "stAutoCaptionsHelp", checked: value("autoCaptions") !== false, onChange: (next) => change("autoCaptions", next) }),
        S.switchRow("stDefaultCaptions", { sub: "stDefaultCaptionsHelp", checked: Boolean(value("defaultCaptions")), onChange: (next) => change("defaultCaptions", next) }),
        h("h3", { i18n: "stCaptionTracks", style: "margin:0;font-size:22px" }),
        list,
        S.can("captions") ? h("div", { class: "st-field-row", style: "align-items:end" }, [language, h("div", { class: "st-row" }, [h("button", { type: "button", class: "mx-btn mx-btn-glass", onClick: () => file.click() }, [icon("file-up"), h("span", { i18n: "stUploadCaptionFile" })]), generate, file])]) : null,
        status,
        h("p", { class: "st-muted", style: "margin:0", i18n: "stCaptionsSaveNow" }),
      ];
    }
    function tabChapters() {
      const rows = h("div", { class: "st-repeat" });
      const list = () => (value("chapters") || []).map((item) => ({ ...item }));
      const paint = () => {
        const chapters = list();
        rows.replaceChildren(...[...chapters.map((chapter, index) => {
          const start = h("input", { class: "st-input", type: "text", inputmode: "numeric", value: fmt.duration(chapter.start), "aria-label": t("stChapterStartN", { n: fmt.number(index + 1) }) });
          const title = h("input", { class: "st-input", type: "text", maxlength: 100, dir: "auto", value: chapter.title || "", "aria-label": t("stChapterTitleN", { n: fmt.number(index + 1) }) });
          const commit = () => {
            const next = list();
            const seconds = parseClock(start.value);
            start.setAttribute("aria-invalid", String(!Number.isFinite(seconds)));
            next[index] = { ...next[index], start: Number.isFinite(seconds) ? seconds : NaN, title: title.value };
            change("chapters", next.sort((a, b) => a.start - b.start));
          };
          start.addEventListener("change", () => { commit(); paint(); });
          title.addEventListener("input", commit);
          const remove = h("button", { type: "button", class: "mx-icon-btn", "aria-label": t("stRemoveChapterN", { n: fmt.number(index + 1) }), onClick: () => { const next = list(); next.splice(index, 1); change("chapters", next); paint(); } }, [icon("trash-2")]);
          return h("div", { class: "st-repeat-row" }, [start, title, remove]);
        })].filter(Boolean));
        rows.append(...[h("button", { type: "button", class: "mx-btn mx-btn-glass", style: "justify-self:start", onClick: () => {
          const next = list();
          const last = next.at(-1)?.start ?? -10;
          next.push({ start: next.length ? Math.min((video.durationSeconds || last + 20) - 1, last + 10) : 0, title: "" });
          change("chapters", next); paint();
          rows.querySelectorAll(".st-repeat-row input[dir]")[next.length - 1]?.focus();
        } }, [icon("plus"), h("span", { i18n: "stAddChapter" })])].filter(Boolean));
      };
      paint();
      return [
        S.switchRow("stAutoChapters", { sub: "stAutoChaptersHelp", checked: value("autoChapters") !== false, onChange: (next) => change("autoChapters", next) }),
        h("h3", { i18n: "stChapters", style: "margin:0;font-size:22px" }),
        h("p", { class: "st-muted", style: "margin:0", i18n: "stChaptersHelp" }),
        rows,
      ];
    }
    function tabEndScreens() {
      const rows = h("div", { class: "st-stack" });
      const duration = Number(video.durationSeconds) || 0;
      const corners = { "top-start": [4, 6], "top-end": [66, 6], "bottom-start": [4, 62], "bottom-end": [66, 62] };
      const cornerOf = (item) => Object.entries(corners).sort(([, a], [, b]) => Math.hypot(a[0] - item.x, a[1] - item.y) - Math.hypot(b[0] - item.x, b[1] - item.y))[0][0];
      const list = () => (value("endScreens") || []).map((item) => ({ ...item }));
      const typeItems = [{ value: "video", key: "stEsVideo" }, { value: "latest", key: "stEsLatest" }, { value: "recommended", key: "stEsRecommended" }, { value: "playlist", key: "stEsPlaylist" }, { value: "channel", key: "stEsChannel" }, { value: "follow", key: "stEsFollow" }, { value: "link", key: "stEsLink" }];
      const paint = () => {
        const items = list();
        rows.replaceChildren(...[...items.map((item, index) => {
          const update = (changes) => { const next = list(); next[index] = { ...next[index], ...changes }; change("endScreens", next); };
          const target = S.textInput(item.type === "link" ? "stEsUrl" : item.type === "video" ? "stEsVideoId" : item.type === "playlist" ? "stEsPlaylistId" : "stEsChannelId", { value: item.target || "", max: 2048, onInput: (next) => update({ target: next }) });
          target.hidden = ["latest", "recommended"].includes(item.type);
          const start = S.textInput("stEsAppears", { value: fmt.duration(item.start ?? Math.max(0, duration - 20)), help: "stEsAppearsHelp" });
          start.input.addEventListener("change", () => { const seconds = parseClock(start.input.value); start.setError(Number.isFinite(seconds) && (!duration || seconds < duration) ? "" : t("stErrTime")); if (Number.isFinite(seconds)) update({ start: seconds, end: duration || null }); });
          return h("div", { class: "st-card", style: "padding:16px;border-radius:24px" }, [
            h("div", { class: "st-row-between" }, [h("strong", { text: t("stElementN", { n: fmt.number(index + 1) }) }), h("button", { type: "button", class: "mx-icon-btn", "aria-label": t("stRemoveElementN", { n: fmt.number(index + 1) }), onClick: () => { const next = list(); next.splice(index, 1); change("endScreens", next); paint(); } }, [icon("trash-2")])]),
            h("div", { class: "st-field-row" }, [
              S.select("stEsType", { value: item.type, items: typeItems, onChange: (next) => { update({ type: next, target: "" }); paint(); } }),
              S.select("stEsPosition", { value: cornerOf(item), items: [{ value: "top-start", key: "stPosTopStart" }, { value: "top-end", key: "stPosTopEnd" }, { value: "bottom-start", key: "stPosBottomStart" }, { value: "bottom-end", key: "stPosBottomEnd" }], onChange: (next) => update({ x: corners[next][0], y: corners[next][1] }) }),
            ]),
            target,
            start,
            item.draft ? h("p", { class: "st-inline-error", style: "margin:0", i18n: "stEsUnavailable" }) : null,
          ]);
        })].filter(Boolean));
        rows.append(...[h("button", { type: "button", class: "mx-btn mx-btn-glass", style: "justify-self:start", disabled: duration > 0 && duration < 25, onClick: () => { const next = list(); const free = Object.values(corners)[next.length % 4]; next.push({ type: "latest", target: "", x: free[0], y: free[1], w: 30, h: 30, start: Math.max(0, duration - 20), end: duration || null }); change("endScreens", next); paint(); } }, [icon("plus"), h("span", { i18n: "stAddElement" })])].filter(Boolean));
      };
      paint();
      return [
        S.switchRow("stEndScreens", { sub: "stEndScreensHelp", checked: value("endScreensEnabled") !== false, onChange: (next) => change("endScreensEnabled", next) }),
        h("h3", { i18n: "stEndScreenElements", style: "margin:0;font-size:22px" }),
        duration > 0 && duration < 25 ? h("p", { class: "st-muted", style: "margin:0", i18n: "stEsTooShort" }) : null,
        rows,
      ];
    }
    let contentChecks = null;
    function tabProcessing() {
      const processing = video.processing || {};
      const tech = video.metadata?.technical || {};
      const percent = Math.round((Number(processing.progress) || 0) * 100);
      const st = S.videoState(video);
      const parts = [
        h("div", { class: "st-row-between" }, [S.status(st.key, st.tone, st.icon), video.status === "processing" ? h("span", { class: "st-muted", text: fmt.percent(percent / 100) }) : null]),
        video.status === "processing" ? h("div", { class: "st-progressbar", role: "progressbar", "aria-valuemin": "0", "aria-valuemax": "100", "aria-valuenow": String(percent), "aria-label": t("stStateProcessing"), style: "--value:" + percent + "%" }) : null,
        video.status === "failed" ? h("div", { class: "st-inline-error", role: "alert" }, [icon("circle-alert"), h("span", { i18n: "stErrProcessing" }), S.actionButton("stRetryProcessing", "refresh-cw", async () => {
          try { const result = await api("videos", { method: "POST", body: { id: video.id, action: "retry-processing" } }); video = result.video; S.toast(t("stRetryStarted"), "success"); paintHeader(); renderTab(); }
          catch (error) { S.toast(errorText(error, "stErrRetryProcessing"), "error"); }
        }, false)]) : null,
        video.editError && video.status === "ready" ? h("div", { class: "st-inline-error", role: "alert" }, [icon("circle-alert"), h("span", { i18n: "stErrEditFailed" })]) : null,
        h("dl", { class: "st-facts" }, [
          h("div", {}, [h("dt", { i18n: "stQualities" }), h("dd", { text: (video.qualities || []).map((q) => (q.height || q.label || q) + (q.height ? "p" : "")).join(", ") || "—" })]),
          h("div", {}, [h("dt", { i18n: "stContainer" }), h("dd", { text: tech.container || "—" })]),
          h("div", {}, [h("dt", { i18n: "stVideoCodec" }), h("dd", { text: tech.videoCodec || "—" })]),
          h("div", {}, [h("dt", { i18n: "stFrameRate" }), h("dd", { text: tech.frameRate ? fmt.number(tech.frameRate) : "—" })]),
          h("div", {}, [h("dt", { i18n: "stAudioTracks" }), h("dd", { text: fmt.number((tech.audio || []).length) })]),
          h("div", {}, [h("dt", { i18n: "stFileSize" }), h("dd", { text: tech.sizeBytes ? fmt.bytes(tech.sizeBytes) : "—" })]),
          h("div", {}, [h("dt", { i18n: "stContentChecks" }), h("dd", { class: "st-stack", style: "gap:6px" }, [
            h("span", { i18n: video.safety?.state === "flagged" || video.safety?.state === "restricted" || ["restricted_standard", "restricted_strict", "manual_review", "failed"].includes(video.safety?.state) ? "stCheckIssues" : ["passed", "clear", "completed"].includes(video.safety?.state) ? "stCheckNoIssues" : "stCheckWaiting" }),
            // Where it can be seen with SafeVideo on, and asking for a review: Settings → Eligibility
            S.can("content") ? h("a", { class: "st-title-link", href: S.href(S.BASE + "/settings/eligibility") + "#safevideo" }, [h("span", { i18n: "stSvSeeStatus" })]) : null,
          ].filter(Boolean))]),
        ]),
      ];
      contentChecks = S.contentChecks.mount(video, { signal: ctx.signal });
      parts.push(contentChecks.element);
      return parts;
    }
    function tabVisibility() {
      const current = Object.hasOwn(draft, "visibility") ? draft.visibility : video.visibility === "scheduled" ? "scheduled" : video.published ? video.visibility : "draft";
      const schedule = h("div", { class: "st-stack", hidden: current !== "scheduled" });
      const when = S.picker("stPublishAt", { kind: "datetime", value: S.localDateTime(value("publishAt")), onChange: (next) => { const iso = S.fromLocalDateTime(next); change("publishAt", iso); when.setError(iso && Date.parse(iso) > Date.now() ? "" : t("stErrPublishDate")); } });
      schedule.append(when, S.select("stScheduledVisibility", { value: value("scheduledVisibility") || "public", items: [{ value: "public", key: "stVisPublic" }, { value: "unlisted", key: "stVisUnlisted" }, { value: "followers_only", key: "stVisFollowers" }], onChange: (next) => change("scheduledVisibility", next) }));
      const premiereLocked = video.published && video.visibility !== "scheduled";
      const premiere = S.switchRow("stPremiere", { sub: premiereLocked ? "stPremiereLocked" : "stPremiereHelp", checked: Boolean(value("premiere")), disabled: premiereLocked, onChange: (next) => change("premiere", next) });
      const items = [
        { value: "draft", key: "stVisDraft", sub: "stVisDraftHelp", icon: "file-pen" },
        { value: "private", key: "stVisPrivate", sub: "stVisPrivateHelp", icon: "lock" },
        { value: "unlisted", key: "stVisUnlisted", sub: "stVisUnlistedHelp", icon: "link" },
        { value: "followers_only", key: "stVisFollowers", sub: "stVisFollowersHelp", icon: "users" },
        { value: "public", key: "stVisPublic", sub: "stVisPublicHelp", icon: "globe" },
        { value: "scheduled", key: "stVisScheduled", sub: "stVisScheduledHelp", icon: "calendar-clock" },
      ];
      return [
        S.radios("stVisibility", { name: S.id("vis"), value: current, items, onChange: (next) => {
          change("visibility", next);
          if (next !== "draft" && next !== "scheduled" && !video.published) change("publish", true); else delete draft.publish;
          if (next === "scheduled" && !value("publishAt")) change("publishAt", null);
          schedule.hidden = next !== "scheduled";
          paintSaveState();
        } }),
        schedule,
        premiere,
        video.status === "uploading" ? h("p", { class: "st-muted", style: "margin:0", i18n: "stPublishAfterUpload" }) : null,
        h("h3", { i18n: "stSharingPlayback", style: "margin:0;font-size:22px" }),
        S.switchRow("stAllowEmbedding", { checked: value("allowEmbedding") !== false, onChange: (next) => change("allowEmbedding", next) }),
        S.switchRow("stAllowDownload", { sub: ["cc-by", "cc0", "public-domain"].includes(value("license")) ? "stDownloadLicenseHelp" : null, checked: value("allowDownload") !== false, onChange: (next) => change("allowDownload", next) }),
        S.switchRow("stAllowClips", { checked: value("allowClips") !== false, onChange: (next) => change("allowClips", next) }),
        S.switchRow("stNotifyFollowers", { sub: "stNotifyFollowersHelp", checked: value("notifyFollowers") !== false, onChange: (next) => change("notifyFollowers", next) }),
      ];
    }
    function tabEditor() {
      videoEdit = S.videoEdit.render({ ctx, video, onApplied: (next) => { videoEdit = null; video = next; S.emit("video-changed", next); S.navigate(S.href(S.BASE + "/video/" + encodeURIComponent(video.id) + "/processing"), { replace: true }); } });
      return videoEdit.nodes;
    }
    function renderTab() {
      contentChecks?.destroy(); contentChecks = null;
      videoEdit?.destroy(); videoEdit = null;
      const builders = { details: tabDetails, audience: tabAudience, comments: tabComments, captions: tabCaptions, chapters: tabChapters, endscreens: tabEndScreens, editor: tabEditor, processing: tabProcessing, visibility: tabVisibility };
      panel.replaceChildren(h("div", { class: "st-form" }, builders[tab]()));
      window.MunetiosExpressive.enhance(panel);
    }
    renderTab();
    paintSaveState();
    // The Editor tab has its own Save edits; the page's bar stays only for unsaved changes from other tabs
    savebar.hidden = tab === "editor" && !Object.keys(draft).length;
    // Processing updates arrive without touching unsaved edits
    const off = S.on("video-changed", (next) => { if (ctx.alive() && String(next?.id) === String(video.id) && !next.removed && !Object.keys(draft).length && !saving) { video = next; paintHeader(); if (tab === "processing" || tab === "details" || tab === "editor" && !videoEdit?.dirty()) renderTab(); } });
    let poll = 0;
    if (["processing", "uploading"].includes(video.status)) {
      poll = setInterval(async () => {
        if (!ctx.alive()) { clearInterval(poll); return; }
        try { const fresh = (await api("videos", { query: { id: video.id }, signal: ctx.signal })).video; if (fresh.status !== video.status || tab === "processing") { if (!Object.keys(draft).length) { video = fresh; paintHeader(); renderTab(); } else Object.assign(video, { status: fresh.status, processing: fresh.processing, autoThumbnails: fresh.autoThumbnails, revision: fresh.revision }); } if (!["processing", "uploading"].includes(fresh.status)) clearInterval(poll); }
        catch { /* the next tick tries again */ }
      }, 5000);
    }
    ctx.signal.addEventListener("abort", () => { off(); clearInterval(poll); preview.video?.pause(); videoEdit?.destroy(); }, { once: true });
  }
  S.register("video", { title: "stEditVideo", right: "content", render });
})();
