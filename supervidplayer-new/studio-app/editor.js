/*!
 * New SuperVidPlayer Studio › Edit (editor.js), for videos and Shorts: Details, Analytics (analytics.js), Comments
 * (community.js), Editor (video-edit.js), Subtitles (captions.js), Video file (replace.js and how
 * processing went), Copyright (copyright.js) and Clips (clips.js), listed in a second sidebar.
 * Audience, end screens, chapters and visibility are parts of Details; their own links still open them.
 * A save bar shows the save state, and edits stay on screen when a save fails. Saves carry the revision they started from;
 * if someone else saved first, the creator chooses to keep theirs or reload.
 */
(() => {
  "use strict";
  const S = window.Studio;
  const { h, icon, t, fmt, api, errorText } = S;
  const TABS = [
    { value: "details", key: "stTabDetails", icon: "type" },
    { value: "analytics", key: "stAnalytics", icon: "chart-column", right: "analytics" },
    { value: "comments", key: "stTabComments", icon: "messages-square" },
    { value: "editor", key: "stTabEditor", icon: "scissors", right: "content" },
    { value: "subtitles", key: "stTabSubtitles", icon: "captions", right: "captions" },
    { value: "file", key: "stTabFile", icon: "file-video" },
    { value: "copyright", key: "stCopyright", icon: "copyright" },
    { value: "clips", key: "stClips", icon: "clapperboard" },
  ];
  // Links to sections that are parts of another one now: [section, part]
  const PARTS = { audience: ["details", "audience"], visibility: ["details", "visibility"], chapters: ["details", "chapters"], endscreens: ["details", "endscreens"], captions: ["subtitles"], processing: ["file"] };
  const WIDE = ["analytics", "editor", "subtitles", "clips"];
  function parseClock(text) {
    const parts = String(text).trim().split(":").map((part) => part.trim());
    if (!parts.length || parts.some((part) => !/^\d+(?:[.,]\d+)?$/.test(part)) || parts.length > 3) return NaN;
    return parts.map((part) => Number(part.replace(",", "."))).reduce((total, part) => total * 60 + part, 0);
  }
  S.parseClock = parseClock;

  async function render(ctx) {
    const { view, route } = ctx;
    const videoId = route.parts[0];
    const sections = TABS.filter((item) => !item.right || S.can(item.right));
    const [wanted, part = ""] = PARTS[route.parts[1]] || [route.parts[1]];
    const tab = sections.some((item) => item.value === wanted) ? wanted : "details";
    let element = tab === "details" && ["chapters", "endscreens"].includes(part) ? part : ""; // an element's own editor, open in Details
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
    let draft = {};
    let saving = false;
    const collaboratorChannels = new Map();
    const value = (field) => (Object.hasOwn(draft, field) ? draft[field] : video[field]);
    const saveStatus = h("span", { class: "st-save-status", role: "status" }, [h("span", { i18n: "stAllSaved" })]);
    const discard = h("button", { type: "button", class: "mx-btn mx-btn-glass", disabled: true }, [h("span", { i18n: "stDiscard" })]);
    const save = h("button", { type: "button", class: "mx-btn mx-btn-filled", disabled: true }, [icon("save"), h("span", { i18n: "stSave" })]);
    function paintSaveState(errorMessage) {
      const dirty = Object.keys(draft).length > 0;
      save.disabled = !dirty || saving;
      discard.disabled = !dirty || saving;
      savebar.hidden = !dirty && !errorMessage && !["details", "comments"].includes(tab);
      saveStatus.classList.toggle("is-error", Boolean(errorMessage));
      saveStatus.replaceChildren(...[icon(errorMessage ? "circle-alert" : saving ? "loader" : dirty ? "circle-dot" : "circle-check"), h("span", { text: errorMessage || t(saving ? "stSaving" : dirty ? "stUnsavedChanges" : "stAllSaved") })].filter(Boolean));
    }
    function change(field, next) {
      const same = JSON.stringify(next) === JSON.stringify(video[field]);
      if (same) delete draft[field]; else draft[field] = next;
      paintSaveState();
    }
    let videoFile = null, tool = null; // the open section's own editor: { destroy(), dirty?() }
    ctx.setGuard(() => Object.keys(draft).length > 0 || Boolean(tool?.dirty?.()));
    // The video editor keeps its undo steps and selection when someone comes back to it
    ctx.setHold(() => Boolean(tool?.busy?.()));
    ctx.onHide(() => tool?.hide?.());
    ctx.onShow(() => tool?.show?.());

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
        head.querySelector(":scope > .st-page-icon"),
        h("div", { class: "st-stack", style: "gap:6px" }, [
          h("a", { class: "st-link st-row", style: "gap:6px", href: S.href(S.BASE + "/content/" + (video.kind === "short" ? "shorts" : "videos")) }, [icon("arrow-left"), h("span", { i18n: video.kind === "short" ? "stBackToShorts" : "stBackToVideos" })]),
          h("h1", { dir: "auto", text: video.title || t("stUntitled") }),
          h("div", { class: "st-row" }, [S.status(st.key, st.tone, st.icon), h("span", { class: "st-muted", i18n: video.kind === "short" ? "stShort" : "stVideo" }), S.deletionNote(video)].filter(Boolean)),
        ]),
        h("div", { class: "st-head-actions" }, [
          video.published ? h("a", { class: "mx-btn mx-btn-glass", href: S.SITE + "watch?v=" + encodeURIComponent(video.id) }, [icon("external-link"), h("span", { i18n: "stWatchOnSvp" })]) : null,
        ]),
      ].filter(Boolean));
    }
    paintHeader();
    const sidebar = S.subnav(sections.map((item) => ({ ...item, href: S.BASE + "/video/" + encodeURIComponent(video.id) + "/" + item.value })), tab, { label: "stEditorTabs" });
    const panel = h("div", { class: "st-stack st-edit-panel", role: "region", "aria-label": t(TABS.find((item) => item.value === tab).key) });
    const wide = WIDE.includes(tab), preview = wide ? null : S.player(video);
    const facts = h("dl", { class: "st-facts" }, [
      h("div", {}, [h("dt", { i18n: "stVideoLink" }), h("dd", {}, [h("a", { class: "st-link", href: S.SITE + "watch?v=" + encodeURIComponent(video.id), text: location.origin + S.SITE + "watch?v=" + video.id })])]),
      h("div", {}, [h("dt", { i18n: "stDuration" }), h("dd", { text: fmt.duration(video.durationSeconds) })]),
      video.width ? h("div", {}, [h("dt", { i18n: "stResolution" }), h("dd", { text: video.width + " × " + video.height })]) : null,
      h("div", {}, [h("dt", { i18n: "stFileName" }), h("dd", { dir: "auto", text: video.metadata?.fileName || video.metadata?.technical?.fileName || "—" })]),
    ]);
    const copy = h("button", { type: "button", class: "mx-btn mx-btn-glass", onClick: async () => { try { await navigator.clipboard.writeText(location.origin + S.SITE + "watch?v=" + video.id); S.toast(t("stLinkCopied"), "success"); } catch { S.toast(t("stErrCopy"), "error"); } } }, [icon("copy"), h("span", { i18n: "stCopyLink" })]);
    const side = wide ? null : h("aside", { class: "st-editor-side" }, [h("section", { class: "st-card", "aria-label": t("stPreview") }, [preview.node, facts, copy, S.can("content") && tab !== "file" ? S.linkButton("stOpenEditor", S.BASE + "/video/" + encodeURIComponent(video.id) + "/editor", "scissors", false) : null].filter(Boolean))]);
    const savebar = h("div", { class: "st-savebar" }, [saveStatus, h("div", { class: "st-row" }, [discard, save])]);
    if (tab === "editor") head.classList.add("is-compact");
    view.replaceChildren(head, h("div", { class: "st-editor" + (wide ? " is-wide" : "") + (tab === "editor" ? " is-editing" : "") }, [sidebar, h("div", { class: "st-stack st-editor-main" }, [panel, savebar]), side].filter(Boolean)));
    ctx.setTitle(video.title || t("stUntitled"), t(TABS.find((item) => item.value === tab).key));

    // ---- tabs
    // Playlists this video is in, among the channel's playlists (saved with the other edits)
    let playlistOptions = null;
    function playlistsField() {
      const labelId = S.id("pl");
      const box = h("div", { class: "st-stack st-playlist-picker", role: "group", "aria-labelledby": labelId }, [S.skeleton(2)]);
      const create = h("button", { type: "button", class: "mx-btn mx-btn-glass" }, [icon("list-plus"), h("span", { i18n: "stNewPlaylist" })]);
      function paint() {
        const chosen = new Set(value("playlistIds") || []);
        const rows = playlistOptions.map((option) => {
          return S.check({ className: "st-check-row", checked: chosen.has(option.id), text: [h("bdi", { dir: "auto", class: "st-check-title", text: option.title || t("stUntitled") }), h("span", { class: "st-muted", i18n: S.visibilityKey(option.visibility) })], onChange: (on) => {
            const next = new Set(value("playlistIds") || []);
            if (on) next.add(option.id); else next.delete(option.id);
            change("playlistIds", [...next].sort());
          } });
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
    // Other channels that made this video, found by handle, and whether they can see its analytics
    function collaboratorsField() {
      const inputId = S.id("co");
      const list = h("ul", { class: "st-list" });
      const input = h("input", { id: inputId, class: "st-input", type: "text", autocomplete: "off", dir: "ltr", placeholder: "@", "aria-describedby": inputId + "-help " + inputId + "-error" });
      const add = h("button", { type: "button", class: "mx-btn mx-btn-glass" }, [icon("user-plus"), h("span", { i18n: "stAddCollaborator" })]);
      const share = S.switchRow("stShareAnalytics", { sub: "stShareAnalyticsHelp", checked: Boolean(value("collaboratorAnalytics")), onChange: (next) => change("collaboratorAnalytics", next) });
      const current = () => value("collaborators") || [];
      const find = async (key) => { const found = (await api("channel", { query: { key }, signal: ctx.signal })).channel; collaboratorChannels.set(found.id, found); return found; };
      const answers = { new: ["stCollabNew", "", "mail"], pending: ["stCollabPending", "info", "clock"], accepted: ["stCollabAccepted", "ok", "circle-check"], declined: ["stCollabDeclined", "bad", "circle-x"] };
      function paint() {
        share.hidden = !current().length;
        list.hidden = !current().length;
        list.replaceChildren(...current().map((item) => {
          const channel = collaboratorChannels.get(item.channelId) || item;
          return h("li", { class: "st-list-item" }, [S.avatar(channel.name, channel.profilePictureUrl, "md"), h("span", { class: "st-list-text" }, [h("span", { class: "st-list-title" }, [h("bdi", { text: channel.name })]), h("span", { class: "st-list-sub" }, [h("bdi", { text: "@" + channel.username })]), S.status(...answers[item.status || "new"])]),
            h("button", { type: "button", class: "mx-icon-btn", "aria-label": t("stRemoveCollaborator", { name: channel.name }), onClick: () => { change("collaborators", current().filter((other) => other.channelId !== item.channelId)); paint(); input.focus(); } }, [icon("x")])]);
        }));
      }
      const wrap = S.field("stCollaborators", h("div", { class: "st-stack" }, [list, h("div", { class: "st-collab-add" }, [input, add]), share]), { forId: inputId, help: "stCollaboratorsHelp" });
      async function commit() {
        const handle = input.value.trim().replace(/^@/, "");
        if (!handle || add.disabled) return;
        add.disabled = true;
        wrap.setError("");
        try {
          const found = await find("@" + handle);
          if (!ctx.alive()) return;
          if (found.id === video.channelId) wrap.setError(t("stErrOwnCollaborator"));
          else {
            if (!current().some((item) => item.channelId === found.id)) change("collaborators", [...current(), (video.collaborators || []).find((item) => item.channelId === found.id) || { channelId: found.id, name: found.name, username: found.username }]);
            input.value = "";
            paint();
          }
        } catch (error) { if (!S.aborted(error) && ctx.alive()) wrap.setError(error.status === 404 ? t("stErrCollaboratorMissing") : errorText(error, "stErrCollaboratorMissing")); }
        finally { add.disabled = false; }
      }
      add.addEventListener("click", commit);
      input.addEventListener("keydown", (event) => { if (event.key === "Enter") { event.preventDefault(); void commit(); } });
      paint();
      // Current names and pictures
      for (const item of current()) if (!collaboratorChannels.has(item.channelId)) find(item.channelId).then(() => { if (ctx.alive()) paint(); }, () => {});
      return wrap;
    }
    function tabDetails() {
      const gamePicker = S.gamePicker({ category: value("category"), gameId: value("gameId"), game: video.game, gameDetection: video.gameDetection }, patch => change("gameId", patch.gameId));
      const thumbs = S.thumbnailPicker({
        video: () => video, choice: () => value("thumbnailChoice") || "auto-1", onChoose: (next) => change("thumbnailChoice", next),
        onVideo: (next) => { video = { ...next, playlistIds: video.playlistIds }; delete draft.thumbnailChoice; paintSaveState(); },
      });
      const title = S.textInput("stTitle", { value: value("title") || "", max: 100, onInput: (next) => { change("title", next); title.setError(next.trim() ? "" : t("stErrTitleRequired")); } });
      return [
        title,
        S.textInput("stDescription", { value: value("description") || "", max: 5000, multiline: true, rows: 8, onInput: (next) => change("description", next) }),
        S.field("stThumbnail", thumbs, { labelId: S.id("th"), help: "stThumbHelp" }),
        S.tagsInput("stTags", { value: value("tags") || [], help: "stTagsHelp", onChange: (next) => change("tags", next) }),
        S.can("content") ? playlistsField() : null,
        S.can("content") ? collaboratorsField() : null,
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
    // A titled card; `name` is the part's own link (/visibility, /audience)
    const card = (key, nodes, { name = "", help = "" } = {}) => h("section", { class: "st-card", "data-part": name || null }, [h("div", { class: "st-card-head" }, [h("div", {}, [h("h2", { i18n: key, tabindex: "-1" }), help ? h("p", { class: "st-muted", i18n: help }) : null])]), h("div", { class: "st-form" }, nodes.filter(Boolean))]);
    function elementsCard() {
      const ends = value("endScreens") || [], chapters = value("chapters") || [], captions = video.captions || [];
      const row = (iconName, key, help, state, action) => h("div", { class: "st-up-element" + (state ? " is-added" : "") }, [h("span", { class: "mx-shape mx-shape-cookie", "aria-hidden": "true" }, [icon(iconName)]), h("div", { class: "st-list-text" }, [h("h3", { i18n: key }), h("p", { class: "st-muted", i18n: help }), state ? h("p", { class: "st-up-state" }, [icon("circle-check"), h("span", { text: state })]) : null]), action]);
      const open = (name, has) => h("button", { type: "button", class: "mx-btn mx-btn-glass", "data-element": name, onClick: () => { element = name; renderTab(); panel.querySelector("h2")?.focus(); scrollTo({ top: 0, behavior: "instant" }); } }, [icon(has ? "pencil" : "plus"), h("span", { i18n: has ? "stEdit" : "stAdd" })]);
      return card("stStepElements", [
        row("layout-grid", "stEndScreens", "stEndScreensHelp", ends.length ? t("stElementsN", { n: fmt.number(ends.length) }) : "", open("endscreens", ends.length)),
        row("list-ordered", "stChapters", "stChaptersCardHelp", chapters.length ? t("stChaptersN", { n: fmt.number(chapters.length) }) : value("autoChapters") !== false ? t("stAutomatic") : "", open("chapters", chapters.length)),
        S.can("captions") ? row("captions", "stCaptions", "stCaptionsCardHelp", captions.length ? S.languageNames(captions) : "", S.linkButton(captions.length ? "stEdit" : "stAdd", S.BASE + "/video/" + encodeURIComponent(video.id) + "/subtitles", captions.length ? "pencil" : "plus", false)) : null,
      ], { name: "elements", help: "stElementsHelp" });
    }
    function elementEditor() {
      const back = h("button", { type: "button", class: "mx-btn mx-btn-glass", onClick: () => { const name = element; element = ""; renderTab(); const button = panel.querySelector('[data-element="' + name + '"]'); button?.focus(); button?.scrollIntoView({ block: "center" }); } }, [icon("arrow-left"), h("span", { i18n: "stBackToElements" })]);
      const mounted = element === "endscreens"
        ? S.endScreenEditor.mount({ video, items: value("endScreens") || [], channelId: ctx.channelId, enabled: value("endScreensEnabled") !== false, onChange: (items) => change("endScreens", items), onEnabled: (on) => change("endScreensEnabled", on) })
        : S.chapterEditor.mount({ video, items: value("chapters") || [], auto: value("autoChapters") !== false, onAuto: (on) => change("autoChapters", on), onChange: (items) => change("chapters", items) });
      tool = { destroy: () => mounted.destroy() };
      return [h("div", { class: "st-row" }, [back]), h("section", { class: "st-card" }, [h("h2", { i18n: element === "endscreens" ? "stEndScreens" : "stChapters", tabindex: "-1" }), mounted.element])];
    }
    function tabComments() {
      const holder = h("div", { class: "st-stack" });
      if (S.can("moderate")) void S.community.mount(ctx, holder, { videoId: String(video.id) });
      return [
        card("stCommentSettings", [
          S.switchRow("stCommentsOn", { sub: "stCommentsOnHelp", checked: value("commentsEnabled") !== false, onChange: (next) => change("commentsEnabled", next) }),
          S.select("stCommentModeration", { value: value("commentModeration") || "allow_all", items: S.moderationItems(), help: value("madeForKids") ? "stKidsModerationHelp" : "stCommentModerationHelp", onChange: (next) => change("commentModeration", next) }),
          S.switchRow("stShowCounts", { sub: "stShowCountsHelp", checked: value("showCounts") !== false, onChange: (next) => change("showCounts", next) }),
          S.multipleReactionsRow({ saved: () => video, checked: value("multipleReactions") === true, onChange: (next) => change("multipleReactions", next) }),
        ]),
        holder,
      ];
    }
    function tabSubtitles() {
      const editor = S.captionEditor.mount({ video, signal: ctx.signal, language: route.params.get("lang") || undefined, kind: route.params.get("kind") || undefined, onSaved: (next) => { video = { ...video, captions: next.captions, revision: next.revision, captionJob: next.captionJob ?? video.captionJob }; } });
      tool = { destroy: () => editor.destroy(), dirty: () => editor.dirty() };
      return [h("section", { class: "st-card" }, [editor.element]), card("stCaptionOptions", [
        S.switchRow("stAutoCaptions", { sub: "stAutoCaptionsHelp", checked: value("autoCaptions") !== false, onChange: (next) => change("autoCaptions", next) }),
        S.switchRow("stDefaultCaptions", { sub: "stDefaultCaptionsHelp", checked: Boolean(value("defaultCaptions")), onChange: (next) => change("defaultCaptions", next) }),
      ])];
    }
    function processingCard() {
      const processing = video.processing || {}, tech = video.metadata?.technical || {}, percent = Math.round((Number(processing.progress) || 0) * 100), st = S.videoState(video);
      const fact = (key, text) => h("div", {}, [h("dt", { i18n: key }), h("dd", { text })]);
      return card("stTabProcessing", [
        h("div", { class: "st-row-between" }, [S.status(st.key, st.tone, st.icon), video.status === "processing" ? h("span", { class: "st-muted", text: fmt.percent(percent / 100) }) : null]),
        video.status === "processing" ? h("div", { class: "st-progressbar", role: "progressbar", "aria-valuemin": "0", "aria-valuemax": "100", "aria-valuenow": String(percent), "aria-label": t("stStateProcessing"), style: "--value:" + percent + "%" }) : null,
        video.status === "failed" ? h("div", { class: "st-inline-error", role: "alert" }, [icon("circle-alert"), h("span", { i18n: "stErrProcessing" }), S.actionButton("stRetryProcessing", "refresh-cw", async () => {
          try { const result = await api("videos", { method: "POST", body: { id: video.id, action: "retry-processing" } }); video = result.video; S.toast(t("stRetryStarted"), "success"); paintHeader(); renderTab(); }
          catch (error) { S.toast(errorText(error, "stErrRetryProcessing"), "error"); }
        }, false)]) : null,
        video.editError && video.status === "ready" ? h("div", { class: "st-inline-error", role: "alert" }, [icon("circle-alert"), h("span", { i18n: "stErrEditFailed" })]) : null,
        h("dl", { class: "st-facts" }, [
          fact("stQualities", (video.qualities || []).map((q) => (q.height || q.label || q) + (q.height ? "p" : "")).join(", ") || "—"), fact("stContainer", tech.container || "—"), fact("stVideoCodec", tech.videoCodec || "—"),
          fact("stFrameRate", tech.frameRate ? fmt.number(tech.frameRate) : "—"), fact("stAudioTracks", fmt.number((tech.audio || []).length)), fact("stFileSize", tech.sizeBytes ? fmt.bytes(tech.sizeBytes) : "—"),
        ]),
      ], { name: "processing" });
    }
    function tabFile() {
      if (!S.can("content")) return [processingCard()];
      // The page starts over with the file the video uses now (preview, length, end screens), unless other edits would be lost
      videoFile = S.videoFile.render({ ctx, video, onSwitched: (next) => { video = { ...next, playlistIds: video.playlistIds }; if (Object.keys(draft).length) { paintHeader(); renderTab(); } else void ctx.rerender(); } });
      return [h("section", { class: "st-card" }, videoFile.nodes), processingCard()];
    }
    function tabCopyright() {
      const checks = S.contentChecks.mount(video, { signal: ctx.signal });
      tool = { destroy: () => checks.destroy() };
      const box = card("stContentChecks", [
        checks.element,
        // Where it can be seen with SafeVideo on, and asking for a review: Settings → Eligibility
        S.can("content") ? h("div", { class: "st-row" }, [h("a", { class: "st-link", href: S.href(S.BASE + "/settings/eligibility") + "#safevideo" }, [h("span", { i18n: "stSvSeeStatus" })])]) : null,
      ]);
      if (!S.can("content")) return [box];
      const holder = h("div", { class: "st-stack" });
      void S.copyright.mount({ ...ctx, videoTitle: video.title }, holder, { videoId: String(video.id), checks: box });
      return [holder];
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
      const allowed = items.filter((item) => !video.visibilityLimit || video.visibilityLimit.includes(item.value));
      return [
        S.radios("stVisibility", { name: S.id("vis"), value: current, items: allowed, onChange: (next) => {
          change("visibility", next);
          if (next !== "draft" && next !== "scheduled" && !video.published) change("publish", true); else delete draft.publish;
          if (next === "scheduled" && !value("publishAt")) change("publishAt", null);
          schedule.hidden = next !== "scheduled";
          paintSaveState();
        } }),
        video.visibilityLimit ? h("p", { class: "st-muted", style: "margin:0", i18n: "stLimitedVisibility" }) : null,
        video.visibilityLimit ? null : schedule,
        video.visibilityLimit ? null : premiere,
        video.status === "uploading" ? h("p", { class: "st-muted", style: "margin:0", i18n: "stPublishAfterUpload" }) : null,
        h("h3", { i18n: "stSharingPlayback", style: "margin:0;font-size:22px" }),
        S.switchRow("stAllowEmbedding", { checked: value("allowEmbedding") !== false, onChange: (next) => change("allowEmbedding", next) }),
        S.switchRow("stAllowDownload", { sub: ["cc-by", "cc0", "public-domain"].includes(value("license")) ? "stDownloadLicenseHelp" : null, checked: value("allowDownload") !== false, onChange: (next) => change("allowDownload", next) }),
        S.switchRow("stAllowClips", { checked: value("allowClips") !== false, onChange: (next) => change("allowClips", next) }),
        S.switchRow("stNotifyFollowers", { sub: "stNotifyFollowersHelp", checked: value("notifyFollowers") !== false, onChange: (next) => change("notifyFollowers", next) }),
      ];
    }
    function renderTab() {
      if (tab === "analytics") { if (!panel.childElementCount) void S.analytics.mount(ctx, panel, { videoId: String(video.id) }); return; }
      tool?.destroy(); tool = null;
      videoFile?.destroy(); videoFile = null;
      if (tab === "clips") { tool = S.clips.mount(ctx, panel, { video }); return; }
      if (tab === "editor") {
        tool = S.videoEdit.render({ ctx, video, onApplied: (next) => { video = next; S.emit("video-changed", next); S.navigate(S.href(S.BASE + "/video/" + encodeURIComponent(video.id) + "/file"), { replace: true }); } });
        panel.replaceChildren(h("section", { class: "st-card st-ed-card" }, tool.nodes));
      } else {
        const details = () => (element ? elementEditor() : [card("stTabDetails", tabDetails()), elementsCard(), card("stTabAudience", tabAudience(), { name: "audience" }), card("stTabVisibility", tabVisibility(), { name: "visibility" })]);
        panel.replaceChildren(...{ details, comments: tabComments, subtitles: tabSubtitles, file: tabFile, copyright: tabCopyright }[tab]());
      }
      window.MunetiosExpressive.enhance(panel);
    }
    // The part a link asked for (/visibility, /audience)
    if (part && !element && tab === "details") requestAnimationFrame(() => { const heading = panel.querySelector('[data-part="' + part + '"] h2'); if (!heading) return; heading.closest("section").scrollIntoView({ block: "start" }); heading.focus({ preventScroll: true }); });
    renderTab();
    paintSaveState();
    // Processing updates arrive without touching unsaved edits. Sections with their own editor start over only when the file changed
    const fileOf = (item) => [item.status, item.previewSrc, item.durationSeconds].join("|");
    const off = S.on("video-changed", (next) => {
      if (!ctx.alive() || String(next?.id) !== String(video.id) || next.removed || saving || Object.keys(draft).length) return;
      const changed = fileOf(next) !== fileOf(video);
      video = { ...next, playlistIds: video.playlistIds };
      paintHeader();
      if (["details", "file"].includes(tab) && !element || changed && !tool?.dirty?.() && tab !== "comments") renderTab();
    });
    let poll = 0;
    if (["processing", "uploading"].includes(video.status)) {
      poll = setInterval(async () => {
        if (!ctx.alive()) { clearInterval(poll); return; }
        if (S.idle(view)) return;
        try { const fresh = (await api("videos", { query: { id: video.id }, signal: ctx.signal })).video; if (fresh.status !== video.status || tab === "file") { if (!Object.keys(draft).length) { video = fresh; paintHeader(); renderTab(); } else Object.assign(video, { status: fresh.status, processing: fresh.processing, autoThumbnails: fresh.autoThumbnails, revision: fresh.revision }); } if (!["processing", "uploading"].includes(fresh.status)) clearInterval(poll); }
        catch { /* the next tick tries again */ }
      }, 5000);
    }
    ctx.signal.addEventListener("abort", () => { off(); clearInterval(poll); preview?.destroy(); tool?.destroy(); videoFile?.destroy(); }, { once: true });
  }
  S.register("video", { title: "stEditVideo", right: "upload", render });
})();
