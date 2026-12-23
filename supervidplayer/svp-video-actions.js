/*!
 * SuperVidPlayer video cards and actions (svp-video-actions.js)
 *
 *   SVPVideos.card(video, { context: "home" | "channel" | "search" | "playlist" | "related", layout: "grid" | "row", onRemove })
 *   SVPVideos.confirm({ title, body, action, danger })   -> Promise<boolean>   (Liquid Glass dialog, never confirm())
 *   SVPVideos.saveToPlaylist(video) / download(video, "offline" | "mp4") / report(video)
 *   SVPQueue: play next, keep the queue on this device, and save it as a playlist
 *
 * Each three-dot click opens its own menu. Video management rows stay hidden for viewers without management access.
 */
(function () {
  "use strict";
  if (window.SVPVideos) return;
  const ui = window.MunetiosExpressive;
  const controls = window.MunetiosUI;
  const posts = window.SVPPosts;
  const { h } = posts;
  const settings = window.SVPSettings;
  const signedIn = () => Boolean(settings.getAccountId());
  const mediaPattern = /^\/api\/supervidplayer\/media\//;
  const safeMedia = value => typeof value === "string" && mediaPattern.test(value.split("?")[0]) ? value : null;
  const watchUrl = (video, params = {}) => "/supervidplayer/watch?" + new URLSearchParams({ v: video.id, ...params });
  const channelHref = video => video.channelHandle ? "/supervidplayer/@" + encodeURIComponent(video.channelHandle) : "/supervidplayer/channel/?id=" + encodeURIComponent(video.channelId || "");
  const compact = value => new Intl.NumberFormat(ui.locale, { notation: "compact", maximumFractionDigits: 1 }).format(Number(value) || 0);
  const clock = window.SVPPlayerTools?.clock || (s => String(Math.floor(s / 60)) + ":" + String(Math.floor(s % 60)).padStart(2, "0"));
  const toast = (key, options) => ui.toast(typeof key === "string" ? ui.t(key) : key, options);
  const failToast = error => ui.toast(window.SVPErrors.text(error), { type: "error" });

  // ------------------------------------------------------------------ queue
  const queueKey = "svp-queue";
  const queueStorageKey = () => queueKey + ":" + (settings.getAccountId() || "guest");
  const queueChanged = () => document.dispatchEvent(new CustomEvent("svp-queue-change"));
  function readQueue(value) {
    try {
      const items = JSON.parse(value);
      return Array.isArray(items) ? items.filter(item => item && typeof item.id === "string") : [];
    } catch { return []; }
  }
  const SVPQueue = {
    read() {
      if (!settings.isIdentityReady()) return [];
      const stored = window.SVPStorage.local.getItem(queueStorageKey());
      const legacy = window.SVPStorage.session.getItem(queueKey);
      if (legacy !== null) {
        window.SVPStorage.session.removeItem(queueKey);
        if (stored === null) {
          window.SVPStorage.local.setItem(queueStorageKey(), legacy);
          return readQueue(legacy);
        }
      }
      return readQueue(stored);
    },
    write(items) { window.SVPStorage.local.setItem(queueStorageKey(), JSON.stringify(items)); queueChanged(); },
    add(video, next = false) {
      const item = { id: String(video.id), title: video.title, thumbnail: safeMedia(video.thumbnail), channelName: video.channelName, durationSeconds: video.durationSeconds };
      const items = this.read().filter(entry => entry.id !== item.id);
      if (next) items.unshift(item); else items.push(item);
      this.write(items);
    },
    shift() { const items = this.read(); const first = items.shift(); this.write(items); return first || null; },
    remove(id) { this.write(this.read().filter(entry => entry.id !== String(id))); },
    clear() { this.write([]); },
  };
  addEventListener("storage", event => {
    if (event.key === queueStorageKey() || event.key === null) queueChanged();
  });
  settings.ready.then(queueChanged);

  // ------------------------------------------------------------------ recommendation feedback for signed-out viewers (this browser)
  const feedbackKey = "svp-recommendation-feedback";
  const localFeedback = {
    read() { try { const value = JSON.parse(window.SVPStorage.local.getItem(feedbackKey)); return { videos: Array.isArray(value?.videos) ? value.videos : [], channels: Array.isArray(value?.channels) ? value.channels : [] }; } catch { return { videos: [], channels: [] }; } },
    write(value) { window.SVPStorage.local.setItem(feedbackKey, JSON.stringify(value)); },
  };
  async function feedback(action, id) {
    if (signedIn()) {
      const body = action.includes("channel") ? { action, channelId: id } : { action, videoId: id };
      return window.SVPApi.request(action.startsWith("restore") ? (action === "restore-channel" ? "restoreChannels" : "restoreVideos") : "recommendationSave", "/recommendations/feedback", { method: "POST", body });
    }
    const value = localFeedback.read();
    const list = action.includes("channel") ? "channels" : "videos";
    if (action.startsWith("restore")) value[list] = value[list].filter(item => item !== id);
    else value[list] = [...new Set([...value[list], id])];
    localFeedback.write(value);
    return { recommendations: value };
  }
  function excludedParams(params) {
    if (signedIn()) return params;
    const value = localFeedback.read();
    if (value.videos.length) params.set("excludeVideos", value.videos.join(","));
    if (value.channels.length) params.set("excludeChannels", value.channels.join(","));
    return params;
  }

  // ------------------------------------------------------------------ dialogs
  function modal(id, heroIcon, titleKey, body, actions) {
    document.getElementById(id)?.remove();
    const dialog = h("div", { class: "mu-modal svp-video-dialog", id, hidden: true }, [
      h("div", { class: "mu-dialog liquid-glass", role: "dialog", "aria-modal": "true", "aria-labelledby": id + "Title" }, [
        h("div", { class: "mx-dialog-hero" }, [h("span", { class: "mx-shape mx-shape-cookie", "aria-hidden": "true" }, [ui.icon(heroIcon)]), h("h2", { id: id + "Title", i18n: titleKey })]),
        body,
        h("div", { class: "mu-dialog-actions" }, actions),
      ]),
    ]);
    ui.translate(dialog); ui.enhance(dialog);
    return dialog;
  }
  const button = (key, classes = "mx-btn", attrs = {}) => h("button", { type: "button", class: classes, ...attrs }, [h("span", { i18n: key })]);
  function open(dialog) { controls.openModal(dialog); }
  function close(dialog) { if (!dialog.hidden) controls.closeModal(dialog); }

  function saveQueue() {
    const items = SVPQueue.read();
    if (!items.length) return;
    const title = h("input", { name: "title", maxlength: "200", required: true, placeholder: " ", value: ui.t("queueTitle") });
    const field = h("label", { class: "mx-field" }, [
      h("span", { class: "mx-field-box" }, [h("span", { class: "mx-field-control" }, [title, h("span", { class: "mx-field-label", i18n: "playlistTitle" })])]),
    ]);
    const status = h("p", { class: "svp-dialog-status", role: "status" });
    const submit = h("button", { type: "submit", class: "mx-btn mx-btn-filled" }, [h("span", { i18n: "save" })]);
    const form = h("form", { class: "svp-dialog-body" }, [field, status,
      h("div", { class: "mu-dialog-actions" }, [button("cancel", "mx-btn", { "data-mu-close": "" }), submit]),
    ]);
    const dialog = modal("svpSaveQueueDialog", "list-plus", "svpSaveQueue", form, []);
    dialog.querySelector(".mu-dialog > .mu-dialog-actions").remove();
    form.addEventListener("submit", async event => {
      event.preventDefault();
      if (!title.value.trim() || submit.disabled) return;
      submit.disabled = true;
      try {
        const { playlist } = await window.SVPPlaylists.request("playlistCreate", "/playlists", {
          method: "POST",
          body: { action: "create", visibility: "private", title: title.value.trim(), videoIds: items.map(item => item.id) },
        });
        close(dialog);
        ui.toast(ui.t("playlistSavedTo", { name: playlist.title }), { icon: "check" });
      } catch (error) {
        status.textContent = window.SVPErrors.text(error, "playlistCreate");
      } finally {
        submit.disabled = false;
      }
    });
    open(dialog);
  }

  function confirm({ title, body, action = "delete", danger = true, icon = "trash-2" }) {
    return new Promise(resolve => {
      const ok = button(action, danger ? "mu-btn mu-btn-danger" : "mx-btn mx-btn-filled");
      const cancel = button("cancel", "mx-btn", { "data-mu-close": "" });
      const text = h("p", { class: "svp-dialog-text" });
      if (body) text.textContent = typeof body === "string" ? ui.t(body) : "";
      const dialog = modal("svpConfirmDialog", icon, title, text, [cancel, ok]);
      let answered = false;
      ok.addEventListener("click", () => { answered = true; close(dialog); resolve(true); });
      const observer = new MutationObserver(() => { if (dialog.hidden) { observer.disconnect(); if (!answered) resolve(false); setTimeout(() => dialog.remove(), 400); } });
      observer.observe(dialog, { attributes: true, attributeFilter: ["hidden"] });
      open(dialog);
    });
  }

  const reportReasons = ["reportSexual", "reportViolent", "reportHateful", "reportHarassment", "reportDangerous", "reportMisinformation", "reportChild", "reportSpam", "reportLegal", "reportCaptions"];
  function signInToReport() {
    const signIn = h("a", { class: "mx-btn mx-btn-filled", href: "/signin/?" + new URLSearchParams({ continue: location.pathname + location.search + location.hash }), i18n: "signIn" });
    open(modal("svpReportDialog", "flag", "signInToReport", null, [button("cancel", "mx-btn", { "data-mu-close": "" }), signIn]));
  }
  function reportDialog({ operation, send }) {
    if (!signedIn()) { signInToReport(); return; }
    const list = h("div", { class: "mx-choice-group svp-report-reasons", role: "radiogroup" }, reportReasons.map((key, index) =>
      h("label", { class: "mx-radio" }, [h("input", { type: "radio", name: "svpReportReason", value: key, required: index === 0 }), h("span", { i18n: key })])));
    const explanation = h("label", { class: "mx-field" }, [h("span", { class: "mx-field-box" }, [h("span", { class: "mx-field-control" }, [h("textarea", { name: "explanation", rows: "3", maxlength: "2000", placeholder: " " }), h("span", { class: "mx-field-label", i18n: "reportDetails" })])])]);
    const status = h("p", { class: "svp-dialog-status", role: "status" });
    const submit = button("reportSend", "mx-btn mx-btn-filled");
    const dialog = modal("svpReportDialog", "flag", "reportTitle", h("div", { class: "svp-dialog-body" }, [list, explanation, status]), [button("cancel", "mx-btn", { "data-mu-close": "" }), submit]);
    submit.addEventListener("click", async () => {
      const reason = dialog.querySelector("input[name=svpReportReason]:checked")?.value;
      if (!reason) { status.textContent = ui.t("reportChooseReason"); return; }
      submit.disabled = true;
      try { await send(reason, dialog.querySelector("textarea").value); close(dialog); toast("reportSent", { icon: "check" }); }
      catch (error) { status.textContent = window.SVPErrors.text(error, operation); }
      finally { submit.disabled = false; }
    });
    open(dialog);
  }
  const report = video => reportDialog({ operation: "videoReport", send: (reason, explanation) => window.SVPApi.request("videoReport", "/watch", { method: "POST", body: { action: "report", videoId: video.id, reason, explanation } }) });

  // Save to playlist: Watch later, your playlists (checkboxes), and Create new playlist
  async function saveToPlaylist(video) {
    await settings.ready;
    const search = h("input", { type: "search", class: "svp-dialog-search", label: "playlistSearch", placeholder: " " });
    const searchField = h("label", { class: "mx-field" }, [h("span", { class: "mx-field-box" }, [h("span", { class: "mx-field-control" }, [search, h("span", { class: "mx-field-label", i18n: "playlistSearch" })])])]);
    const list = h("ul", { class: "mx-list mx-list-plain svp-playlist-choices", "aria-busy": "true" });
    const status = h("p", { class: "svp-dialog-status", role: "status" });
    const createToggle = h("button", { type: "button", class: "mx-btn mx-btn-tonal" }, [ui.icon("plus"), h("span", { i18n: "playlistCreateNew" })]);
    const title = h("input", { name: "title", maxlength: "200", required: true, placeholder: " " });
    const visibility = h("select", { class: "mu-select", name: "visibility" }, (signedIn() ? ["public", "unlisted", "private"] : ["private"]).map(value => h("option", { value, i18n: "visibility_" + value })));
    visibility.value = "private";
    const createForm = h("form", { class: "svp-playlist-create", hidden: true }, [
      h("label", { class: "mx-field" }, [h("span", { class: "mx-field-box" }, [h("span", { class: "mx-field-control" }, [title, h("span", { class: "mx-field-label", i18n: "playlistTitle" })])])]),
      h("label", { class: "mx-select-field" }, [h("span", { class: "mu-field-label", i18n: "visibility" }), visibility]),
      h("button", { type: "submit", class: "mx-btn mx-btn-filled" }, [h("span", { i18n: "create" })]),
    ]);
    const dialog = modal("svpSavePlaylistDialog", "list-plus", "playlistSaveTo", h("div", { class: "svp-dialog-body" }, [searchField, list, status, createToggle, createForm]), [button("done", "mx-btn mx-btn-filled", { "data-mu-close": "" })]);
    controls.enhanceSelect?.(visibility);
    ui.translate(dialog);
    let playlists = [], watchLater = null;
    function row(playlist, isWatchLater) {
      const check = h("input", { type: "checkbox", checked: isWatchLater ? playlist.videoIds?.includes(String(video.id)) : playlist.containsVideo });
      const label = h("label", { class: "mx-check svp-playlist-choice" }, [check, isWatchLater ? h("span", { i18n: "watchLater" }) : h("bdi", { text: playlist.title || playlist.name }), ui.icon(isWatchLater ? "clock" : playlist.visibility === "private" ? "lock" : playlist.visibility === "unlisted" ? "link" : "globe")]);
      check.addEventListener("change", async () => {
        const adding = check.checked;
        check.disabled = true;
        try {
          if (isWatchLater) await window.SVPPlaylists.request(adding ? "playlistAdd" : "playlistRemove", "/playlists", { method: "POST", body: { action: "watch-later", videoId: video.id, remove: !adding } });
          else await window.SVPPlaylists.request(adding ? "playlistAdd" : "playlistRemove", "/playlists", { method: "POST", body: { action: adding ? "add" : "remove", id: playlist.id, videoId: video.id, videoIds: [video.id] } });
          if (isWatchLater) playlist.videoIds = adding ? [...(playlist.videoIds || []), String(video.id)] : (playlist.videoIds || []).filter(id => id !== String(video.id));
          else playlist.containsVideo = adding;
          status.textContent = "";
        } catch (error) { check.checked = !adding; status.textContent = window.SVPErrors.text(error); }
        finally { check.disabled = false; }
      });
      return h("li", { "data-name": (playlist.title || playlist.name || ui.t("watchLater")).toLowerCase() }, [label]);
    }
    function render() {
      const query = search.value.trim().toLowerCase();
      const rows = [];
      if (watchLater && (!query || ui.t("watchLater").toLowerCase().includes(query))) rows.push(row(watchLater, true));
      for (const playlist of playlists) if (!query || String(playlist.title || playlist.name).toLowerCase().includes(query)) rows.push(row(playlist, false));
      list.replaceChildren(...rows);
      ui.translate(list); ui.enhance(list);
    }
    search.addEventListener("input", render);
    createToggle.addEventListener("click", () => { createForm.hidden = false; createToggle.hidden = true; title.focus(); });
    createForm.addEventListener("submit", async event => {
      event.preventDefault();
      if (!title.value.trim()) return;
      const submit = createForm.querySelector("[type=submit]");
      submit.disabled = true;
      try {
        const { playlist } = await window.SVPPlaylists.request("playlistCreate", "/playlists", { method: "POST", body: { action: "create", title: title.value.trim(), visibility: visibility.value } });
        await window.SVPPlaylists.request("playlistAdd", "/playlists", { method: "POST", body: { action: "add", id: playlist.id, videoIds: [video.id] } });
        playlists.unshift({ ...playlist, containsVideo: true });
        createForm.reset(); visibility.value = "private"; controls.refreshSelect?.(visibility);
        createForm.hidden = true; createToggle.hidden = false;
        render();
        status.textContent = ui.t("playlistSavedTo", { name: playlist.title });
      } catch (error) { status.textContent = window.SVPErrors.text(error); }
      finally { submit.disabled = false; }
    });
    open(dialog);
    try {
      const [mine, later] = await Promise.all([
        window.SVPPlaylists.request("playlistsLoad", "/playlists?" + new URLSearchParams({ mine: "1", contains: video.id })),
        window.SVPPlaylists.request("playlistsLoad", "/playlists?watchLater=1"),
      ]);
      playlists = mine.playlists || []; watchLater = later.playlist;
      render();
    } catch (error) { status.textContent = window.SVPErrors.text(error); }
    finally { list.removeAttribute("aria-busy"); }
  }

  // Download: for offline (stays in SuperVidPlayer) or as an MP4 file
  const formatBytes = bytes => {
    if (!Number.isFinite(bytes) || bytes <= 0) return "";
    const units = ["byte", "kilobyte", "megabyte", "gigabyte", "terabyte"];
    let index = 0, value = bytes;
    while (value >= 1000 && index < units.length - 1) { value /= 1000; index++; }
    return new Intl.NumberFormat(ui.locale, { style: "unit", unit: units[index], unitDisplay: "short", maximumFractionDigits: value < 10 ? 1 : 0 }).format(value);
  };
  async function download(video, mode = "offline") {
    if (window.MunetiosOrgPolicies?.blocked("supervidplayer", "downloads")) return;
    const list = h("div", { class: "mx-choice-group svp-quality-choices", role: "radiogroup", "aria-busy": "true" });
    const status = h("p", { class: "svp-dialog-status", role: "status" });
    const remember = h("label", { class: "mx-check", hidden: mode !== "offline" }, [h("input", { type: "checkbox", name: "remember" }), h("span", { i18n: "downloadRemember" })]);
    const note = h("p", { class: "mu-muted svp-dialog-note", i18n: mode === "offline" ? "downloadOfflineNote" : "downloadMp4Note" });
    const go = h("button", { type: "button", class: "mx-btn mx-btn-filled", disabled: true }, [ui.icon("download"), h("span", { i18n: mode === "offline" ? "downloadOffline" : "downloadMp4" })]);
    const dialog = modal("svpDownloadDialog", mode === "offline" ? "arrow-down-to-line" : "file-down", mode === "offline" ? "downloadOffline" : "downloadMp4", h("div", { class: "svp-dialog-body" }, [list, remember, note, status]), [button("cancel", "mx-btn", { "data-mu-close": "" }), go]);
    open(dialog);
    let options;
    try { options = await window.SVPApi.request("download", "/downloads/options?" + new URLSearchParams({ video: video.id })); }
    catch (error) { status.textContent = window.SVPErrors.text(error); list.removeAttribute("aria-busy"); return; }
    const choices = [];
    for (const quality of [...options.qualities].sort((a, b) => b.height - a.height)) choices.push({ value: quality.quality, label: quality.label, size: quality.size });
    if (options.original) choices.unshift({ value: "original", label: ui.t("downloadOriginal"), size: options.original.size });
    const preferred = mode === "offline" ? window.SVPOffline?.preferences().quality : null;
    // Always one selected choice: the preferred quality, else the closest one below it, else the first
    const exact = choices.findIndex(item => item.value === String(preferred)), below = choices.findIndex(item => Number(item.value) <= (Number(preferred) || 720));
    const chosen = mode !== "offline" ? 0 : Math.max(0, exact >= 0 ? exact : below);
    list.replaceChildren(...choices.map((choice, index) => h("label", { class: "mx-radio svp-quality-choice" }, [
      h("input", { type: "radio", name: "svpDownloadQuality", value: choice.value, checked: index === chosen }),
      h("span", { class: "svp-quality-label", text: choice.label }), h("span", { class: "svp-quality-size", text: formatBytes(choice.size) }),
    ])));
    list.removeAttribute("aria-busy");
    go.disabled = !choices.length || (mode === "mp4" ? !options.mp4 : !options.offline);
    if (go.disabled) status.textContent = ui.t(mode === "mp4" ? "downloadMp4Unavailable" : "downloadOfflineUnavailable");
    go.addEventListener("click", async () => {
      const quality = list.querySelector("input:checked")?.value;
      if (!quality) return;
      go.disabled = true;
      if (mode === "offline") {
        try {
          if (remember.querySelector("input").checked) window.SVPOffline.setPreferences({ quality, askQuality: false });
          await window.SVPOffline.download(video, quality);
          close(dialog);
        } catch (error) { status.textContent = window.SVPErrors.text(error, "download"); go.disabled = false; }
        return;
      }
      try {
        for (;;) {
          const result = await window.SVPApi.request("download", "/downloads/mp4", { method: "POST", body: { videoId: video.id, quality } });
          if (result.state === "ready") {
            const link = h("a", { href: result.url, download: "", hidden: true });
            document.body.append(link); link.click(); link.remove();
            close(dialog);
            toast("downloadMp4Started", { icon: "download" });
            return;
          }
          status.textContent = ui.t("downloadPreparing");
          await new Promise(resolve => setTimeout(resolve, 3000));
          if (dialog.hidden) return;
        }
      } catch (error) { status.textContent = window.SVPErrors.text(error, "download"); go.disabled = false; }
    });
  }

  // ------------------------------------------------------------------ the shared three-dot menu
  const videoManagement = {
    edit: { icon: "pencil", key: "menuEditVideo", separator: true },
    captions: { icon: "captions", key: "menuManageCaptions" },
    visibility: { icon: "eye", key: "menuChangeVisibility" },
    comments: { icon: "message-square", key: "menuManageComments" },
    delete: { icon: "trash-2", key: "menuDeleteVideo", danger: true },
  };
  const canManageVideo = video => Boolean(video.isOwner || video.canManage);
  function menuItems(video, options) {
    const items = [];
    const add = (value, icon, key, extra = {}) => items.push({ value, icon, key, ...extra });
    const owner = canManageVideo(video);
    add("play-next", "list-start", "menuPlayNext");
    add("queue", "list-end", "menuAddQueue");
    add("watch-later", "clock", "menuWatchLater"); add("playlist", "list-plus", "menuSavePlaylist");
    add("offline", "arrow-down-to-line", "menuDownloadOffline", { separator: true });
    if (video.allowDownload !== false || owner) add("mp4", "file-down", "menuDownloadMp4", { separator: false });
    add("share", "share-2", "share", { separator: true }); add("copy", "link", "menuCopyLink");
    if (options.context === "watch") {
      if (options.sendMoment) add("send-moment", "notebook-pen", "svpSaveMoment", { separator: true });
      if (options.startParty) add("watch-party", "party-popper", "svpParty");
    }
    if (["home", "related", "watch-next"].includes(options.context) && !owner) {
      add("not-interested", "ban", "menuNotInterested", { separator: true });
      add("dont-recommend", "user-x", "menuDontRecommend");
    }
    if (!owner) add("report", "flag", signedIn() ? "menuReport" : "signInToReport", { separator: true });
    if (!owner && video.channelId) add("block", window.SVPSafety.has(video.channelId) ? "user-check" : "user-x", window.SVPSafety.has(video.channelId) ? "svpUnblock" : "svpBlock");
    for (const [value, { icon, key, separator, danger }] of Object.entries(videoManagement)) {
      add(value, icon, key, { separator, danger, hidden: !owner });
    }
    return items;
  }
  function createVideoMenu(video, card, options) {
    const menu = h("div", { class: "mx-menu liquid-glass svp-video-menu", id: "svpVideoMenu", role: "menu", label: "more", hidden: true });
    menu.addEventListener("mx-select", event => { void act(event.detail.value, video, card, options); });
    const nodes = [];
    for (const item of menuItems(video, options)) {
      if (item.separator && nodes.length) nodes.push(h("hr", { class: "mx-menu-sep", hidden: item.hidden }));
      nodes.push(h("button", { type: "button", class: "mx-menu-item" + (item.danger ? " is-danger" : ""), role: "menuitem", tabindex: "-1", "data-value": item.value, hidden: item.hidden }, [ui.icon(item.icon), h("span", { i18n: item.key })]));
    }
    menu.replaceChildren(...nodes);
    ui.translate(menu); ui.enhance(menu);
    return menu;
  }
  function menuButton(video, card, options) {
    const trigger = h("button", { type: "button", class: "mx-icon-btn mx-icon-btn-sm svp-card-menu", label: "videoOptions", "data-mx-menu": "svpVideoMenu", "aria-haspopup": "menu", "aria-expanded": "false", "aria-controls": "svpVideoMenu" }, [ui.icon("ellipsis-vertical")]);
    trigger.dataset.mxI18nName = video.title || "";
    ui.bindMenu(trigger, null, {
      portal: true,
      multiple: true,
      boundary: () => trigger.closest(".svp-up-dialog, [data-svp-video-panel], .svp-content, [data-watch]") || card?.parentElement || card || trigger.parentElement,
      createMenu: () => createVideoMenu(video, card, options || {}),
    });
    return trigger;
  }

  async function act(action, video, card, options) {
    if (!video) return;
    const href = new URL(watchUrl(video), location.origin).href;
    try {
      switch (action) {
        case "play-next": case "queue":
          await settings.ready;
          await window.SVPApi.request("queueAdd", "/watch?" + new URLSearchParams({ video: video.id }));
          SVPQueue.add(video, action === "play-next");
          toast(action === "play-next" ? "queuePlayNext" : "queueAdded", { icon: "list-end" });
          break;
        case "watch-later":
          await window.SVPPlaylists.request("playlistAdd", "/playlists", { method: "POST", body: { action: "watch-later", videoId: video.id } });
          ui.toast(ui.t("savedWatchLater"), { icon: "clock", actions: [{ label: ui.t("undo"), onClick: () => window.SVPPlaylists.request("playlistRemove", "/playlists", { method: "POST", body: { action: "watch-later", videoId: video.id, remove: true } }).catch(failToast) }] });
          break;
        case "playlist": await saveToPlaylist(video); break;
        case "send-moment": await options.sendMoment?.(); break;
        case "watch-party": await options.startParty?.(); break;
        case "offline": {
          const preferences = window.SVPOffline.preferences();
          if (!preferences.askQuality && preferences.quality) await window.SVPOffline.download(video, String(preferences.quality));
          else await download(video, "offline");
          break;
        }
        case "mp4": await download(video, "mp4"); break;
        case "share": posts.share({ url: href, title: video.title, text: video.channelName || "" }); break;
        case "copy":
          await navigator.clipboard.writeText(href).then(() => toast("linkCopied", { icon: "link" }), () => toast("couldNotCopy", { type: "error" }));
          break;
        case "not-interested": case "dont-recommend": {
          const channelLevel = action === "dont-recommend";
          const container = card?.parentElement;
          const removed = [];
          const take = node => { removed.push({ node, parent: node.parentElement, next: node.nextSibling }); node.remove(); };
          if (channelLevel && container) container.querySelectorAll("[data-channel-id]").forEach(node => { if (node.dataset.channelId === String(video.channelId)) take(node); });
          else if (card) take(card);
          const restoreUi = () => { for (const item of removed.reverse()) item.parent?.insertBefore(item.node, item.next?.parentElement === item.parent ? item.next : null); options.onRemove?.(null); };
          try { await feedback(channelLevel ? "dont-recommend-channel" : "not-interested", channelLevel ? video.channelId : video.id); }
          catch (error) { restoreUi(); failToast(error); break; }
          options.onRemove?.(card);
          ui.toast(ui.t(channelLevel ? "feedbackChannelRemoved" : "feedbackVideoRemoved"), {
            icon: channelLevel ? "user-x" : "ban",
            actions: [{ label: ui.t("undo"), onClick: async () => {
              try { await feedback(channelLevel ? "restore-channel" : "restore-video", channelLevel ? video.channelId : video.id); restoreUi(); }
              catch (error) { failToast(error); }
            } }],
          });
          break;
        }
        case "report": report(video); break;
        case "block": await window.SVPSafety.toggle({ id: video.channelId, name: video.channelName }); break;
        // Editing happens in the upload dialog's edit mode, at the matching step
        case "edit": case "captions": case "visibility": case "comments":
          await window.SVPUploadDialog?.open({ mode: "edit", videoId: video.id, step: action === "edit" ? "details" : action, publicVideo: canManageVideo(video) ? null : video });
          break;
        case "delete":
          if (!await confirm({ title: "deleteVideoTitle", body: "deleteVideoBody" })) break;
          if (!canManageVideo(video)) { toast("errDeleteVideo", { type: "error" }); break; }
          await window.SVPApi.request("deleteVideo", "/videos?" + new URLSearchParams({ id: video.id }), { method: "DELETE" });
          card?.remove(); options.onRemove?.(card);
          toast("videoDeleted", { icon: "trash-2" });
          break;
      }
    } catch (error) { failToast(error); }
  }

  // ------------------------------------------------------------------ cards
  function card(video, options = {}) {
    const layout = options.layout || "grid";
    const article = h("article", { class: "svp-vcard svp-vcard-" + layout, "data-video-id": video.id, "data-channel-id": video.channelId || "" });
    const thumb = h("a", { class: "svp-vcard-thumb", href: options.href || watchUrl(video, options.params || {}), tabindex: "-1", "aria-hidden": "true" });
    const image = safeMedia(video.thumbnail);
    if (image) thumb.append(h("img", { src: image, alt: "", loading: "lazy", decoding: "async" }));
    else thumb.append(h("span", { class: "svp-vcard-placeholder" }, [ui.icon("play")]));
    if (Number(video.durationSeconds) > 0) thumb.append(h("span", { class: "svp-vcard-duration", text: clock(Number(video.durationSeconds)) }));
    const progress = video.playbackProgress?.positionSeconds;
    if (progress > 0 && video.durationSeconds > 0) thumb.append(h("span", { class: "svp-vcard-progress", "aria-hidden": "true" }, [h("span", { style: "inline-size:" + Math.min(100, progress / video.durationSeconds * 100) + "%" })]));
    if (options.position !== undefined) thumb.append(h("span", { class: "svp-vcard-position", text: String(options.position) }));
    const title = h("h3", { class: "svp-vcard-title" }, [h("a", { href: options.href || watchUrl(video, options.params || {}), dir: "auto", text: video.title || "" })]);
    const avatar = h("a", { class: "svp-vcard-avatar", href: channelHref(video), tabindex: "-1", "aria-hidden": "true" }, [posts.avatar({ name: video.channelName, profilePictureUrl: video.channelAvatar }, "mx-avatar-sm")]);
    const channel = h("a", { class: "svp-vcard-channel", href: channelHref(video) }, [h("bdi", { text: video.channelName || "" })]);
    if (video.channelVerified) { const badge = ui.icon("badge-check"); badge.setAttribute("aria-label", ui.t("svpVerified")); channel.append(badge); }
    const meta = [];
    if (Number.isFinite(Number(video.viewCount))) meta.push(ui.t("viewsCount", { n: compact(video.viewCount) }));
    const date = new Date(video.publishedAt || video.createdAt);
    if (Number.isFinite(date.getTime())) meta.push(posts.timeAgo(date));
    const badges = [];
    if (video.visibility === "followers_only") badges.push(h("span", { class: "svp-chip-followers" }, [ui.icon("users"), h("span", { i18n: "visibility_followers_only" })]));
    if (video.unavailable) badges.push(h("span", { class: "svp-chip-unavailable", i18n: "videoUnavailable" }));
    const body = h("div", { class: "svp-vcard-body" }, [
      layout === "grid" ? avatar : null,
      h("div", { class: "svp-vcard-text" }, [title, h("div", { class: "svp-vcard-meta" }, [channel, h("span", { class: "svp-vcard-stats", text: meta.join(" · ") })]), badges.length ? h("div", { class: "svp-vcard-badges" }, badges) : null, ...(options.extra || [])]),
      options.menu === false || video.unavailable ? null : menuButton(video, article, options),
    ]);
    article.append(thumb, body);
    ui.translate(article); ui.enhance(article);
    return article;
  }
  function skeleton(layout = "grid") {
    return h("div", { class: "svp-video-skeleton svp-vcard-" + layout, "aria-hidden": "true" }, [h("span", { class: "mx-skeleton svp-thumb" }), h("div", { class: "svp-video-meta" }, [h("span", { class: "mx-skeleton mx-skeleton-circle" }), h("div", { class: "svp-video-lines" }, [h("span", { class: "mx-skeleton mx-skeleton-text" }), h("span", { class: "mx-skeleton mx-skeleton-text", style: "width:60%" })])])]);
  }

  window.SVPQueue = SVPQueue;
  window.SVPVideos = Object.freeze({ card, skeleton, menuButton, confirm, report, reportDialog, signInToReport, saveToPlaylist, saveQueue, download, act, feedback, excludedParams, localFeedback, formatBytes, watchUrl, channelHref, compact, safeMedia });
})();
