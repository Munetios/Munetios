/*!
 * SuperVidPlayer playlists (components/playlists.html)
 *   /supervidplayer/playlists              your playlists, Watch later, saved playlists
 *   /supervidplayer/playlist?list=ID       one playlist (list=WL is Watch later)
 * Deleting a playlist or removing an entry never deletes the videos themselves.
 */
(() => {
  "use strict";
  if (document.currentScript && !document.currentScript.isConnected) return;
  const page = window.SVPPages.host(document.currentScript, "[data-svp-playlists-view]");
  const root = page.querySelector("[data-playlists]");
  const ui = window.MunetiosExpressive;
  const controls = window.MunetiosUI;
  const posts = window.SVPPosts;
  const { h } = posts;
  const videos = window.SVPVideos;
  const params = new URLSearchParams(location.search);
  const listId = location.pathname.replace(/\/$/, "").endsWith("/playlist") ? params.get("list") : null;
  const lifecycle = new AbortController();
  const request = (operation, path, options = {}) => window.SVPPlaylists.request(operation, path, { signal: lifecycle.signal, ...options });
  const fail = error => { if (error.name !== "AbortError") ui.toast(window.SVPErrors.text(error), { type: "error" }); };
  const signedIn = () => Boolean(window.SVPSettings.getAccountId());
  const duration = seconds => {
    const s = Math.round(seconds || 0), hours = Math.floor(s / 3600), minutes = Math.floor(s / 60) % 60;
    return new Intl.ListFormat(ui.locale, { style: "narrow", type: "unit" }).format([
      hours ? new Intl.NumberFormat(ui.locale, { style: "unit", unit: "hour", unitDisplay: "short" }).format(hours) : null,
      new Intl.NumberFormat(ui.locale, { style: "unit", unit: "minute", unitDisplay: "short" }).format(minutes),
    ].filter(Boolean));
  };
  const cover = (playlist, first) => {
    const image = /^data:image\//.test(playlist.thumbnail || "") ? playlist.thumbnail : videos.safeMedia(first?.thumbnail);
    return h("span", { class: "svp-playlist-cover" }, [image ? h("img", { src: image, alt: "", loading: "lazy" }) : ui.icon(playlist.watchLater ? "clock" : "list-video"),
      h("span", { class: "svp-playlist-count" }, [ui.icon("list-video"), h("span", { text: new Intl.NumberFormat(ui.locale).format(playlist.videoCount ?? (playlist.videos || []).length) })])]);
  };
  const visibilityIcon = { public: "globe", unlisted: "link", private: "lock", followers_only: "users" };
  function stateView(icon, title, body, actions = []) {
    return h("div", { class: "svp-empty" }, [h("span", { class: "mx-shape mx-shape-clover mx-shape-morph", "aria-hidden": "true" }, [ui.icon(icon)]), h("h2", { i18n: title }), body ? h("p", { i18n: body }) : null, actions.length ? h("div", { class: "svp-toolbar" }, actions) : null]);
  }
  function finish() { root.removeAttribute("aria-busy"); ui.translate(root); ui.enhance(root); root.querySelectorAll("select.mu-select").forEach(select => controls.enhanceSelect?.(select)); }

  // ------------------------------------------------------------------ create / edit dialog
  function readImage(file) {
    return new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = () => reject(reader.error); reader.readAsDataURL(file); });
  }
  function editDialog(playlist = null) {
    return new Promise(resolve => {
      document.querySelectorAll("#" + CSS.escape("svpPlaylistEdit") + "[hidden]").forEach(node => node.remove());
      const title = h("input", { name: "title", maxlength: "200", required: true, placeholder: " ", value: playlist?.title || playlist?.name || "" });
      const description = h("textarea", { name: "description", rows: "3", maxlength: "5000", placeholder: " " });
      description.value = playlist?.description || "";
      const visibility = h("select", { class: "mu-select", name: "visibility" }, (signedIn() ? ["public", "unlisted", "private"] : ["private"]).map(value => h("option", { value, i18n: "visibility_" + value })));
      visibility.value = playlist?.visibility || "private";
      const sort = h("select", { class: "mu-select", name: "sort" }, ["manual", "newest", "popular", "title"].map(value => h("option", { value, i18n: "playlistSort_" + value })));
      sort.value = playlist?.sort || "manual";
      const file = h("input", { type: "file", accept: "image/png,image/jpeg,image/webp,image/gif", name: "thumbnail" });
      const status = h("p", { class: "svp-dialog-status", role: "status" });
      const save = h("button", { type: "submit", class: "mx-btn mx-btn-filled" }, [h("span", { i18n: playlist ? "save" : "create" })]);
      const form = h("form", { class: "svp-dialog-body" }, [
        h("label", { class: "mx-field" }, [h("span", { class: "mx-field-box" }, [h("span", { class: "mx-field-control" }, [title, h("span", { class: "mx-field-label", i18n: "playlistTitle" })])])]),
        h("label", { class: "mx-field" }, [h("span", { class: "mx-field-box" }, [h("span", { class: "mx-field-control" }, [description, h("span", { class: "mx-field-label", i18n: "playlistDescription" })])])]),
        h("label", { class: "mx-select-field" }, [h("span", { class: "mu-field-label", i18n: "visibility" }), visibility]),
        h("label", { class: "mx-select-field" }, [h("span", { class: "mu-field-label", i18n: "playlistDefaultOrder" }), sort]),
        h("label", { class: "mu-dropzone" }, [h("span", { class: "mu-icon-circle" }, [ui.icon("image-plus")]), h("span", { i18n: "playlistThumbnail" }), file]),
        status,
        h("div", { class: "mu-dialog-actions" }, [h("button", { type: "button", class: "mx-btn", "data-mu-close": "" }, [h("span", { i18n: "cancel" })]), save]),
      ]);
      const dialog = h("div", { class: "mu-modal svp-video-dialog", id: "svpPlaylistEdit", hidden: true }, [h("div", { class: "mu-dialog liquid-glass", role: "dialog", "aria-modal": "true", "aria-labelledby": "svpPlaylistEditTitle" }, [
        h("div", { class: "mx-dialog-hero" }, [h("span", { class: "mx-shape mx-shape-cookie", "aria-hidden": "true" }, [ui.icon(playlist ? "pencil" : "list-plus")]), h("h2", { id: "svpPlaylistEditTitle", i18n: playlist ? "playlistEdit" : "createPlaylist" })]),
        form,
      ])]);
      ui.translate(dialog); ui.enhance(dialog);
      dialog.querySelectorAll("select.mu-select").forEach(select => controls.enhanceSelect?.(select));
      let result = null;
      form.addEventListener("submit", async event => {
        event.preventDefault();
        if (!title.value.trim()) return;
        save.disabled = true;
        try {
          const body = { title: title.value.trim(), description: description.value, visibility: visibility.value, sort: sort.value };
          if (file.files[0]) body.thumbnail = await readImage(file.files[0]);
          if (playlist) result = (await request(playlist.visibility !== visibility.value ? "playlistVisibility" : "playlistSave", "/playlists", { method: "POST", body: { action: "update", id: playlist.id, ...body } })).playlist;
          else {
            result = (await request("playlistCreate", "/playlists", { method: "POST", body: { action: "create", ...body } })).playlist;
            if (sort.value !== "manual") result = (await request("playlistSave", "/playlists", { method: "POST", body: { action: "update", id: result.id, sort: sort.value } })).playlist;
          }
          controls.closeModal(dialog);
        } catch (error) { status.textContent = window.SVPErrors.text(error); save.disabled = false; } // the form keeps what was typed
      });
      new MutationObserver((_, observer) => { if (dialog.hidden) { observer.disconnect(); resolve(result); setTimeout(() => dialog.remove(), 400); } }).observe(dialog, { attributes: true, attributeFilter: ["hidden"] });
      controls.openModal(dialog);
    });
  }

  // ------------------------------------------------------------------ playlist download (offline)
  async function downloadPlaylist(playlist) {
    document.getElementById("svpPlaylistDownload")?.remove();
    const eligible = playlist.videos;
    const checks = eligible.map(video => h("label", { class: "mx-check svp-playlist-choice" }, [h("input", { type: "checkbox", value: video.id, checked: true }), h("bdi", { text: video.title })]));
    const qualities = ["2160", "1440", "1080", "720", "480", "360", "240", "144", "original"];
    const quality = h("select", { class: "mu-select" }, qualities.map(value => h("option", { value, text: value === "original" ? ui.t("downloadOriginal") : value + "p" })));
    quality.value = String(window.SVPOffline.preferences().quality || "720");
    const estimate = h("p", { class: "svp-dialog-note", role: "status" });
    const skipped = playlist.videos.length - eligible.length;
    const go = h("button", { type: "button", class: "mx-btn mx-btn-filled" }, [ui.icon("arrow-down-to-line"), h("span", { i18n: "playlistDownload" })]);
    const dialog = h("div", { class: "mu-modal svp-video-dialog", id: "svpPlaylistDownload", hidden: true }, [h("div", { class: "mu-dialog liquid-glass", role: "dialog", "aria-modal": "true", "aria-labelledby": "svpPlaylistDownloadTitle" }, [
      h("div", { class: "mx-dialog-hero" }, [h("span", { class: "mx-shape mx-shape-cookie", "aria-hidden": "true" }, [ui.icon("arrow-down-to-line")]), h("h2", { id: "svpPlaylistDownloadTitle", i18n: "playlistDownload" })]),
      h("div", { class: "svp-dialog-body" }, [
        h("label", { class: "mx-select-field" }, [h("span", { class: "mu-field-label", i18n: "downloadQuality" }), quality]),
        h("div", { class: "svp-playlist-choices" }, checks),
        skipped ? h("p", { class: "svp-dialog-note", text: ui.t("playlistDownloadSkipped", { n: skipped }) }) : null,
        estimate, h("p", { class: "svp-dialog-note", i18n: "downloadOfflineNote" }),
      ]),
      h("div", { class: "mu-dialog-actions" }, [h("button", { type: "button", class: "mx-btn", "data-mu-close": "" }, [h("span", { i18n: "cancel" })]), go]),
    ])]);
    ui.translate(dialog); ui.enhance(dialog);
    controls.enhanceSelect?.(quality);
    const options = new Map();
    async function updateEstimate() {
      const chosen = checks.filter(check => check.querySelector("input").checked).map(check => check.querySelector("input").value);
      let total = 0, unknown = 0;
      await Promise.all(chosen.map(async id => {
        if (!options.has(id)) options.set(id, request("download", "/downloads/options?" + new URLSearchParams({ video: id })).catch(() => null));
        const data = await options.get(id);
        const size = quality.value === "original" ? data?.original?.size : (data?.qualities || []).filter(item => item.height <= Number(quality.value)).sort((a, b) => b.height - a.height)[0]?.size;
        if (size) total += size; else unknown++;
      }));
      estimate.textContent = ui.t("downloadEstimate", { size: videos.formatBytes(total) || "0", n: chosen.length });
    }
    for (const check of checks) check.querySelector("input").addEventListener("change", updateEstimate);
    quality.addEventListener("change", updateEstimate);
    go.addEventListener("click", async () => {
      const chosen = checks.filter(check => check.querySelector("input").checked).map(check => check.querySelector("input").value);
      if (!chosen.length) return;
      go.disabled = true;
      try {
        const result = await window.SVPOffline.downloadPlaylist(playlist, chosen, quality.value);
        controls.closeModal(dialog);
        ui.toast(ui.t("playlistDownloadQueued", { n: result.queued }), { icon: "arrow-down-to-line", actions: [{ label: ui.t("downloads"), onClick: () => window.SVPShell.navigate("/supervidplayer/downloads") }] });
      } catch (error) { estimate.textContent = window.SVPErrors.text(error, "playlistDownload"); go.disabled = false; }
    });
    controls.openModal(dialog);
    updateEstimate();
  }

  // ------------------------------------------------------------------ library
  async function library() {
    const tab = signedIn() && params.get("tab") === "saved" ? "saved" : "mine";
    const create = h("button", { type: "button", class: "mx-btn mx-btn-filled" }, [ui.icon("plus"), h("span", { i18n: "createPlaylist" })]);
    create.addEventListener("click", async () => { const playlist = await editDialog(); if (playlist) window.SVPShell.navigate("/supervidplayer/playlist?" + new URLSearchParams({ list: playlist.id })); });
    const search = h("input", { type: "search", placeholder: " " });
    const sort = h("select", { class: "mu-select" }, ["updated", "title", "count"].map(value => h("option", { value, i18n: "playlistsSort_" + value })));
    const tabs = h("div", { class: "mx-tabs", role: "tablist" }, [
      h("a", { role: "tab", href: "/supervidplayer/playlists", "aria-selected": String(tab === "mine") }, [h("span", { i18n: "playlistsMine" })]),
      h("a", { role: "tab", href: "/supervidplayer/playlists?tab=saved", "aria-selected": String(tab === "saved") }, [h("span", { i18n: "playlistsSaved" })]),
      h("span", { class: "mx-tabs-indicator" }),
    ]);
    const grid = h("div", { class: "svp-video-grid" }, Array.from({ length: 8 }, () => videos.skeleton()));
    root.replaceChildren(
      h("div", { class: "svp-page-head" }, [h("h1", { i18n: "playlists" }), create]),
      ...(signedIn() ? [tabs] : []),
      h("div", { class: "svp-toolbar" }, [h("label", { class: "mx-field" }, [h("span", { class: "mx-field-box" }, [h("span", { class: "mx-field-control" }, [search, h("span", { class: "mx-field-label", i18n: "playlistSearch" })])])]), h("label", { class: "mx-select-field" }, [h("span", { class: "mu-field-label", i18n: "sortBy" }), sort])]),
      grid,
    );
    finish();
    let items = [];
    try {
      if (tab === "saved") items = (await request("playlistsLoad", "/playlists?saved=1")).playlists;
      else {
        const [mine, later] = await Promise.all([request("playlistsLoad", "/playlists?mine=1"), request("playlistsLoad", "/playlists?watchLater=1")]);
        items = [{ ...later.playlist, id: "WL" }, ...mine.playlists];
      }
    } catch (error) {
      if (error.name === "AbortError") return;
      const retry = h("button", { type: "button", class: "mx-btn" }, [ui.icon("refresh-cw"), h("span", { i18n: "retry" })]);
      retry.addEventListener("click", () => library());
      grid.replaceWith(h("div", { class: "svp-empty", role: "alert" }, [h("p", { text: window.SVPErrors.text(error, "playlistsLoad") }), retry]));
      finish();
      return;
    }
    function render() {
      const query = search.value.trim().toLowerCase();
      let shown = items.filter(item => !query || String(item.watchLater ? ui.t("watchLater") : item.title || item.name).toLowerCase().includes(query));
      const pinned = shown.filter(item => item.watchLater), rest = shown.filter(item => !item.watchLater);
      if (sort.value === "title") rest.sort((a, b) => String(a.title || a.name).localeCompare(String(b.title || b.name), ui.locale));
      else if (sort.value === "count") rest.sort((a, b) => (b.videoCount || 0) - (a.videoCount || 0));
      else rest.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
      shown = [...pinned, ...rest];
      if (!shown.length) { grid.replaceChildren(stateView("list-video", tab === "saved" ? "playlistsSavedEmpty" : "playlistsEmpty", tab === "saved" ? "playlistsSavedEmptyBody" : "playlistsEmptyBody")); ui.translate(grid); ui.enhance(grid); return; }
      grid.replaceChildren(...shown.map(item => h("a", { class: "svp-playlist-card", href: "/supervidplayer/playlist?" + new URLSearchParams({ list: item.id }) }, [
        cover(item, item.videos?.[0]),
        h("h3", { dir: "auto" }, [item.watchLater ? h("span", { i18n: "watchLater" }) : h("bdi", { text: item.title || item.name })]),
        h("span", { class: "svp-vcard-meta" }, [ui.icon(item.watchLater ? "lock" : visibilityIcon[item.visibility] || "globe"), h("span", { i18n: item.watchLater ? "visibility_private" : "visibility_" + (item.visibility || "private") }), item.owner && tab === "saved" ? h("bdi", { text: "· " + item.owner.name }) : null]),
      ])));
      ui.translate(grid); ui.enhance(grid);
    }
    search.addEventListener("input", render);
    sort.addEventListener("change", render);
    render();
  }

  // ------------------------------------------------------------------ one playlist
  async function detail() {
    root.replaceChildren(h("div", { class: "svp-playlist-hero" }, [h("div", { class: "svp-playlist-info mx-card" }, [h("span", { class: "mx-skeleton svp-thumb" }), h("span", { class: "mx-skeleton mx-skeleton-title" }), h("span", { class: "mx-skeleton mx-skeleton-text" })]), h("div", { class: "svp-list" }, Array.from({ length: 6 }, () => videos.skeleton("row")))]));
    finish();
    let playlist;
    try { playlist = (await request("playlistsLoad", listId === "WL" ? "/playlists?watchLater=1" : "/playlists?" + new URLSearchParams({ id: listId }))).playlist; }
    catch (error) {
      if (error.name === "AbortError") return;
      const unavailable = [403, 404].includes(error.status);
      const retry = h("button", { type: "button", class: "mx-btn" }, [ui.icon("refresh-cw"), h("span", { i18n: "retry" })]);
      retry.addEventListener("click", () => detail());
      root.replaceChildren(unavailable ? stateView("eye-off", "playlistUnavailable", "playlistUnavailableBody", [h("a", { class: "mx-btn", href: "/supervidplayer/playlists" }, [h("span", { i18n: "playlists" })])])
        : h("div", { class: "svp-empty", role: "alert" }, [h("p", { text: window.SVPErrors.text(error, "playlistsLoad") }), retry]));
      finish();
      return;
    }
    const id = listId === "WL" ? "WL" : playlist.id;
    const manual = !playlist.sort || playlist.sort === "manual";
    const owner = playlist.isOwner;
    const title = playlist.watchLater ? ui.t("watchLater") : playlist.title || playlist.name;
    document.title = title + " · SuperVidPlayer";
    const updated = new Date(playlist.updatedAt);
    const play = (shuffle = false) => {
      const first = playlist.videos[shuffle ? Math.floor(Math.random() * playlist.videos.length) : 0];
      if (!first) return;
      window.SVPStorage.session.setItem("svp-list-state:" + id, JSON.stringify({ shuffle, order: null }));
      window.SVPShell.navigate("/supervidplayer/watch?" + new URLSearchParams({ v: first.id, list: id }));
    };
    const button = (key, icon, handler, classes = "mx-btn mx-btn-tonal") => { const node = h("button", { type: "button", class: classes }, [ui.icon(icon), h("span", { i18n: key })]); node.addEventListener("click", handler); return node; };
    const actions = [button("playlistPlayAll", "play", () => play(false), "mx-btn mx-btn-filled"), button("playlistShuffle", "shuffle", () => play(true))];
    if (["public", "unlisted"].includes(playlist.visibility) && !playlist.watchLater) actions.push(button("share", "share-2", () => posts.share({ url: new URL("/supervidplayer/playlist?" + new URLSearchParams({ list: playlist.id }), location.origin).href, title, text: playlist.description || "" })));
    if (playlist.videos.length) actions.push(button("playlistDownload", "arrow-down-to-line", () => downloadPlaylist(playlist)));
    if (!owner && playlist.visibility === "public" && signedIn()) {
      const save = button(playlist.saved ? "playlistUnsave" : "playlistSavePublic", playlist.saved ? "bookmark-check" : "bookmark-plus", async () => {
        try { const data = await request("playlistSave", "/playlists", { method: "POST", body: { action: playlist.saved ? "unsave" : "save", id: playlist.id } }); playlist.saved = data.saved; detail(); } catch (error) { fail(error); }
      });
      actions.push(save);
    }
    if (owner && !playlist.watchLater) {
      actions.push(button("edit", "pencil", async () => { if (await editDialog(playlist)) detail(); }));
      actions.push(button("playlistDuplicate", "copy", async () => {
        try { const { playlist: copy } = await request("playlistCreate", "/playlists", { method: "POST", body: { action: "copy", id: playlist.id, title: ui.t("playlistCopyName", { name: title }), visibility: "private" } }); window.SVPShell.navigate("/supervidplayer/playlist?" + new URLSearchParams({ list: copy.id })); } catch (error) { fail(error); }
      }));
      actions.push(button("delete", "trash-2", async () => {
        if (!await videos.confirm({ title: "playlistDeleteTitle", body: "playlistDeleteBody" })) return;
        try { await request("playlistDelete", "/playlists", { method: "POST", body: { action: "delete", id: playlist.id } }); ui.toast(ui.t("playlistDeleted"), { icon: "trash-2" }); window.SVPShell.navigate("/supervidplayer/playlists"); } catch (error) { fail(error); }
      }, "mu-btn mu-btn-danger"));
    }
    if (!owner && playlist.videos.length) actions.push(button("playlistDuplicate", "copy", async () => {
      try { const { playlist: copy } = await request("playlistCreate", "/playlists", { method: "POST", body: { action: "copy", id: playlist.id, title, visibility: "private" } }); window.SVPShell.navigate("/supervidplayer/playlist?" + new URLSearchParams({ list: copy.id })); } catch (error) { fail(error); }
    }));
    if (playlist.watchLater && signedIn()) actions.push(button("playlistRemoveWatched", "list-x", async () => {
      try { await request("playlistRemove", "/playlists", { method: "POST", body: { action: "remove-watched", id: playlist.id } }); detail(); } catch (error) { fail(error); }
    }));
    const sortSelect = owner ? h("select", { class: "mu-select" }, ["manual", "newest", "popular", "title"].map(value => h("option", { value, i18n: "playlistSort_" + value }))) : null;
    if (sortSelect) {
      sortSelect.value = playlist.sort || "manual";
      sortSelect.addEventListener("change", async () => { try { await request("playlistSave", "/playlists", { method: "POST", body: { action: "update", id: playlist.id, sort: sortSelect.value } }); detail(); } catch (error) { fail(error); sortSelect.value = playlist.sort || "manual"; } });
    }
    const list = h("ol", { class: "svp-list" });
    const info = h("div", { class: "svp-playlist-info mx-card liquid-glass" }, [
      cover(playlist, playlist.videos[0]),
      h("h1", { dir: "auto", text: title }),
      playlist.owner ? h("a", { class: "svp-vcard-channel", href: "/supervidplayer/@" + encodeURIComponent(playlist.owner.username || "") }, [posts.avatar(playlist.owner, "mx-avatar-sm"), h("bdi", { text: playlist.owner.name })]) : null,
      playlist.description ? h("p", { dir: "auto", class: "svp-watch-description-text", text: playlist.description }) : null,
      h("div", { class: "svp-playlist-meta" }, [
        h("span", { text: ui.t("playlistVideoCount", { n: new Intl.NumberFormat(ui.locale).format(playlist.videos.length) }) + " · " + duration(playlist.totalDuration) }),
        Number.isFinite(updated.getTime()) ? h("span", { text: ui.t("playlistUpdated", { date: posts.fullDate(updated) }) }) : null,
        h("span", { class: "svp-vcard-meta" }, [ui.icon(playlist.watchLater ? "lock" : visibilityIcon[playlist.visibility] || "globe"), h("span", { i18n: playlist.watchLater ? "visibility_private" : "visibility_" + (playlist.visibility || "private") })]),
        playlist.unavailableCount ? h("span", { text: ui.t("playlistUnavailableCount", { n: playlist.unavailableCount }) }) : null,
      ]),
      h("div", { class: "svp-playlist-actions" }, actions),
      sortSelect ? h("label", { class: "mx-select-field" }, [h("span", { class: "mu-field-label", i18n: "sortBy" }), sortSelect]) : null,
    ]);
    root.replaceChildren(h("div", { class: "svp-playlist-hero" }, [info, playlist.videos.length ? list : stateView("list-video", "playlistNoVideos", "playlistNoVideosBody", [h("a", { class: "mx-btn mx-btn-filled", href: "/supervidplayer/home" }, [ui.icon("house"), h("span", { i18n: "home" })])])]));

    // Entries (owner: reorder by drag and drop or keyboard, move to beginning/end, remove)
    let order = playlist.videos.map(video => String(video.id));
    async function saveOrder(next, previous) {
      order = next;
      renderEntries();
      try { await request("playlistReorder", "/playlists", { method: "POST", body: { action: "update", id: playlist.id, videoIds: next } }); }
      catch (error) { order = previous; renderEntries(); fail(error); }
    }
    let dragging = null;
    function renderEntries(focusId, focusSelector) {
      const byId = new Map(playlist.videos.map(video => [String(video.id), video]));
      list.replaceChildren(...order.map((videoId, index) => {
        const video = byId.get(videoId);
        if (!video) return null;
        const extra = [];
        if (owner) {
          const tools = h("div", { class: "svp-toolbar" }, []);
          const tool = (key, icon, handler) => { const node = h("button", { type: "button", class: "mx-icon-btn mx-icon-btn-sm", label: key, "data-tool": key }, [ui.icon(icon)]); node.addEventListener("click", handler); return node; };
          if (manual) {
            tools.append(tool("playlistMoveTop", "arrow-up-to-line", () => saveOrder([videoId, ...order.filter(item => item !== videoId)], order)));
            tools.append(tool("playlistMoveBottom", "arrow-down-to-line", () => saveOrder([...order.filter(item => item !== videoId), videoId], order)));
          }
          tools.append(tool("playlistRemoveVideo", "x", async () => {
            const previous = playlist.videos;
            playlist.videos = playlist.videos.filter(item => String(item.id) !== videoId);
            order = order.filter(item => item !== videoId);
            renderEntries();
            try {
              await request("playlistRemove", "/playlists", playlist.watchLater ? { method: "POST", body: { action: "watch-later", videoId, remove: true } } : { method: "POST", body: { action: "remove", id: playlist.id, videoId } });
              ui.toast(ui.t("playlistVideoRemoved"), { icon: "x" });
            } catch (error) { playlist.videos = previous; order = previous.map(item => String(item.id)); renderEntries(); fail(error); }
          }));
          extra.push(tools);
        }
        const card = videos.card(video, { layout: "row", context: "playlist", params: { list: id }, position: index + 1, extra });
        const entry = h("li", { class: "svp-playlist-entry", "data-id": videoId }, [card]);
        if (owner && manual) {
          const handle = h("button", { type: "button", class: "svp-drag-handle", draggable: "true", label: "playlistReorderHandle", "data-mx-i18n-name": video.title }, [ui.icon("grip-vertical")]);
          handle.addEventListener("dragstart", event => { dragging = videoId; entry.classList.add("is-dragging"); event.dataTransfer.effectAllowed = "move"; event.dataTransfer.setData("text/plain", videoId); });
          handle.addEventListener("dragend", () => { dragging = null; entry.classList.remove("is-dragging"); list.querySelectorAll(".is-drop-target").forEach(node => node.classList.remove("is-drop-target")); });
          // Keyboard: Alt+Arrow moves the entry
          handle.addEventListener("keydown", event => {
            const move = { ArrowUp: -1, ArrowDown: 1 }[event.key];
            if (!move || !event.altKey) return;
            event.preventDefault();
            const target = index + move;
            if (target < 0 || target >= order.length) return;
            const next = [...order];
            [next[index], next[target]] = [next[target], next[index]];
            saveOrder(next, order).then(() => list.querySelector(`[data-id="${CSS.escape(videoId)}"] .svp-drag-handle`)?.focus());
          });
          entry.prepend(handle);
          entry.addEventListener("dragover", event => { if (!dragging || dragging === videoId) return; event.preventDefault(); entry.classList.add("is-drop-target"); });
          entry.addEventListener("dragleave", () => entry.classList.remove("is-drop-target"));
          entry.addEventListener("drop", event => {
            event.preventDefault();
            entry.classList.remove("is-drop-target");
            if (!dragging || dragging === videoId) return;
            const next = order.filter(item => item !== dragging);
            next.splice(next.indexOf(videoId), 0, dragging);
            saveOrder(next, order);
          });
        } else entry.style.gridTemplateColumns = "minmax(0, 1fr)";
        return entry;
      }).filter(Boolean));
      ui.translate(list); ui.enhance(list);
      if (focusId) list.querySelector(`[data-id="${CSS.escape(focusId)}"] ${focusSelector}`)?.focus();
    }
    renderEntries();
    finish();
  }

  page.addEventListener("component-loading", () => { lifecycle.abort(); document.querySelectorAll("body > #svpPlaylistEdit, body > #svpPlaylistDownload").forEach(node => node.remove()); }, { once: true });
  page.setAttribute("data-svp-playlists-ready", "");
  window.SVPSettings.ready.then(() => (listId ? detail() : library()));
})();
