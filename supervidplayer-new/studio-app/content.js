/*!
 * New SuperVidPlayer Studio content (content.js): Videos, Shorts and Posts with search, sorting and status and
 * visibility filters (all in the URL, so links and refresh keep them), a table on wide screens and cards on phones,
 * and row actions by role. Playlists: the channel's playlists, made and deleted here and edited on the playlist page.
 * Also Studio's Ask: answers from moments in the channel's own videos (never Munetios AI).
 */
(() => {
  "use strict";
  const S = window.Studio;
  const { h, icon, t, fmt, api, errorText } = S;
  const PAGE = 30;

  // ---------------------------------------------------------------- playlists (also used by the video editor)
  const playlistVisibility = () => [{ value: "public", key: "stVisPublic" }, { value: "unlisted", key: "stVisUnlisted" }, { value: "private", key: "stVisPrivate" }, { value: "followers_only", key: "stVisFollowers" }];
  async function allPlaylists(channelId, { videoId, signal } = {}) {
    const result = [];
    let cursor = "";
    do {
      const data = await api("studio/playlists", { query: { channelId, cursor, ...(videoId ? { videoId } : {}) }, signal });
      result.push(...(data.playlists || []));
      cursor = data.nextCursor || "";
    } while (cursor);
    return result;
  }
  // A new playlist on the channel (optionally starting with one video); resolves with it, or null when canceled
  function createPlaylist(channelId, { videoId } = {}) {
    return new Promise((resolve) => {
      let done = false;
      const title = S.textInput("stPlaylistTitle", { max: 200 });
      const description = S.textInput("stPlaylistDescription", { multiline: true, rows: 3, max: 5000 });
      const visibility = S.select("stVisibility", { value: "public", items: playlistVisibility() });
      const yes = h("button", { type: "button", class: "mx-btn mx-btn-filled" }, [h("span", { i18n: "stCreatePlaylist" })]);
      const no = h("button", { type: "button", class: "mx-btn mx-btn-glass" }, [h("span", { i18n: "stCancel" })]);
      const d = S.dialog({ title: "stNewPlaylist", icon: "list-plus", body: [title, description, visibility], foot: [h("div", { class: "st-row" }, [no, yes])], onClose: () => { if (!done) resolve(null); } });
      yes.addEventListener("click", async () => {
        const name = title.input.value.trim();
        if (!name) { title.setError(t("stErrPlaylistTitle")); title.input.focus(); return; }
        yes.disabled = true;
        try {
          const { playlist } = await api("playlists", { method: "POST", body: { action: "create", channelId, title: name, description: description.input.value.trim(), visibility: visibility.box.value || "public", ...(videoId ? { videoIds: [String(videoId)] } : {}) } });
          done = true;
          d.close();
          S.toast(t("stPlaylistCreated"), "success");
          S.emit("playlists-changed");
          resolve(playlist);
        } catch (error) { S.toast(errorText(error, "stErrPlaylistSave"), "error"); }
        finally { yes.disabled = false; }
      });
      no.addEventListener("click", () => { done = true; d.close(); resolve(null); });
      d.open();
      requestAnimationFrame(() => title.input.focus());
    });
  }
  S.playlists = { all: allPlaylists, create: createPlaylist };

  async function playlistsTab(ctx, view) {
    const results = h("div", { class: "st-stack", "aria-live": "polite" }, [S.skeleton(4)]);
    view.append(h("section", { class: "st-card st-stack", "aria-label": t("stTabPlaylists") }, [results]));
    let playlists = [];
    async function remove(playlist) {
      if (!(await S.confirm({ title: t("stDeletePlaylistTitle"), body: t("stDeletePlaylistBody", { title: playlist.title || t("stUntitled") }), confirmLabel: t("stDelete"), danger: true, icon: "trash-2" }))) return;
      try {
        await api("playlists", { method: "POST", body: { action: "delete", id: playlist.id } });
        playlists = playlists.filter((item) => item !== playlist);
        S.toast(t("stPlaylistDeleted"), "success");
        paint();
      } catch (error) { S.toast(errorText(error, "stErrPlaylistDelete"), "error"); }
    }
    const row = (playlist) => {
      const href = S.SITE + "playlists?list=" + encodeURIComponent(playlist.id);
      return h("div", { class: "st-list-item st-playlist-row" }, [
        playlist.thumbnail ? h("img", { class: "st-thumb", src: playlist.thumbnail, alt: "", loading: "lazy" }) : h("span", { class: "st-thumb", "aria-hidden": "true" }, [icon("list-video")]),
        h("div", { class: "st-list-text" }, [
          h("a", { class: "st-list-title st-link", href }, [h("bdi", { dir: "auto", text: playlist.title || t("stUntitled") })]),
          h("span", { class: "st-list-sub" }, [
            t("stPlaylistVideoCount", { n: fmt.number(playlist.videoCount) }), " · ", h("span", { i18n: S.visibilityKey(playlist.visibility) }),
            playlist.updatedAt ? " · " + t("stPlaylistUpdated", { date: fmt.date(playlist.updatedAt) }) : "",
          ]),
        ]),
        h("div", { class: "st-row" }, [
          h("a", { class: "mx-btn mx-btn-glass", href }, [icon("pencil"), h("span", { i18n: "stEdit" })]),
          S.can("tidy") ? h("button", { type: "button", class: "mx-icon-btn", "aria-label": t("stDeletePlaylistFor", { title: playlist.title || t("stUntitled") }), onClick: () => remove(playlist) }, [icon("trash-2")]) : null,
        ]),
      ]);
    };
    function paint() {
      if (!playlists.length) {
        results.replaceChildren(S.stateView({ icon: "list-video", title: "stNoPlaylistsYet", body: "stNoPlaylistsBody", headingLevel: "h2", actions: S.can("content") ? [S.actionButton("stNewPlaylist", "list-plus", () => createPlaylist(ctx.channelId))] : [] }));
        return;
      }
      results.replaceChildren(...playlists.map(row));
    }
    async function load() {
      try {
        playlists = await allPlaylists(ctx.channelId, { signal: ctx.signal });
        if (ctx.alive()) paint();
      } catch (error) { if (!S.aborted(error) && ctx.alive()) S.failure(results, error, "stErrLoadPlaylists", load); }
    }
    await load();
    const off = S.on("playlists-changed", () => { if (ctx.alive()) void load(); });
    ctx.signal.addEventListener("abort", () => off(), { once: true });
  }

  const sortItems = () => [{ value: "newest", key: "stSortNewest" }, { value: "oldest", key: "stSortOldest" }, { value: "views", key: "stSortViews" }, { value: "title", key: "stSortTitle" }];
  const videoStatusItems = () => [{ value: "", key: "stAllStatuses" }, { value: "published", key: "stStatePublished" }, { value: "scheduled", key: "stStateScheduled" }, { value: "draft", key: "stStateDraft" }, { value: "uploading", key: "stStateUploading" }, { value: "processing", key: "stStateProcessing" }, { value: "failed", key: "stStateFailed" }];
  const postStatusItems = () => [{ value: "", key: "stAllStatuses" }, { value: "published", key: "stStatePublished" }, { value: "scheduled", key: "stStateScheduled" }, { value: "expired", key: "stStateExpired" }];
  const visibilityItems = () => [{ value: "", key: "stAllVisibility" }, { value: "public", key: "stVisPublic" }, { value: "unlisted", key: "stVisUnlisted" }, { value: "private", key: "stVisPrivate" }, { value: "followers_only", key: "stVisFollowers" }, { value: "draft", key: "stVisDraft" }, { value: "scheduled", key: "stVisScheduled" }];
  const textOf = (post) => post.type === "supanote" ? [post.note?.title, post.note?.text].filter(Boolean).join(" — ") : post.content || "";
  const dateOf = (item) => item.publishedAt || item.publishAt || item.createdAt;

  function sorter(sort) {
    if (sort === "oldest") return (a, b) => String(dateOf(a)).localeCompare(String(dateOf(b)));
    if (sort === "views") return (a, b) => (Number(b.viewCount) || 0) - (Number(a.viewCount) || 0);
    if (sort === "title") return (a, b) => String(a.title || textOf(a)).localeCompare(String(b.title || textOf(b)), S.locale(), { sensitivity: "base" });
    return (a, b) => String(dateOf(b)).localeCompare(String(dateOf(a)));
  }
  function setParams(ctx, changes) {
    const url = new URL(location.href);
    for (const [key, value] of Object.entries(changes)) { if (value) url.searchParams.set(key, value); else url.searchParams.delete(key); }
    S.replaceUrl(url.pathname + url.search, ctx);
  }

  async function render(ctx) {
    const { view, route } = ctx;
    ctx.signal.addEventListener("abort", () => window.MunetiosExpressive.release(view), { once: true });
    // Moderators see their own uploads only: no posts or playlists
    const tabs = S.can("content") ? ["videos", "shorts", "posts", "playlists"] : ["videos", "shorts"];
    const tab = tabs.includes(route.parts[0]) ? route.parts[0] : "videos";
    const params = route.params;
    let defaultsSort = "newest";
    try { defaultsSort = (await S.settings())?.settings?.general?.contentSort || "newest"; } catch { /* the default stays */ }
    if (!ctx.alive()) return;
    const filters = { q: params.get("q") || "", sort: params.get("sort") || defaultsSort, status: params.get("status") || "", visibility: params.get("visibility") || "" };
    ctx.setTitle("stContent", t({ videos: "stTabVideos", shorts: "stTabShorts", posts: "stTabPosts", playlists: "stTabPlaylists" }[tab]));
    view.append(...[h("header", { class: "st-page-head" }, [
      h("div", {}, [h("h1", { i18n: "stContentTitle" }), h("p", { text: S.channel().name })]),
      h("div", { class: "st-head-actions" }, [
        S.can("upload") && ["videos", "shorts"].includes(tab) ? S.actionButton("stUploadVideo", "upload", () => S.upload.open()) : null,
        S.can("content") && tab === "playlists" ? S.actionButton("stNewPlaylist", "list-plus", () => createPlaylist(ctx.channelId)) : null,
        S.can("publish") && tab === "posts" ? S.actionButton("stCreatePost", "square-pen", () => S.composer.open()) : null,
      ]),
    ])].filter(Boolean));
    view.append(S.tabs([
      { value: "videos", key: "stTabVideos", icon: "clapperboard", href: S.BASE + "/content/videos" },
      { value: "shorts", key: "stTabShorts", icon: "zap", href: S.BASE + "/content/shorts" },
      { value: "posts", key: "stTabPosts", icon: "square-pen", href: S.BASE + "/content/posts" },
      { value: "playlists", key: "stTabPlaylists", icon: "list-video", href: S.BASE + "/content/playlists" },
    ].filter((item) => tabs.includes(item.value)), tab, { label: "stContentTabs" }));
    if (!S.can("content")) view.append(h("p", { class: "st-muted", style: "margin:0", i18n: "stLimitedUploads" }));
    if (tab === "playlists") { await playlistsTab(ctx, view); return; }

    const search = S.textInput("stSearchContent", { value: filters.q, type: "search" });
    search.classList.add("is-search");
    const sort = S.select("stSortBy", { value: filters.sort, items: sortItems(), onChange: (value) => { filters.sort = value; setParams(ctx, { sort: value }); paint(true); } });
    const status = S.select("stStatus", { value: filters.status, items: tab === "posts" ? postStatusItems() : videoStatusItems(), onChange: (value) => { filters.status = value; setParams(ctx, { status: value }); paint(true); } });
    const visibility = S.select("stVisibility", { value: filters.visibility, items: visibilityItems(), onChange: (value) => { filters.visibility = value; setParams(ctx, { visibility: value }); paint(true); } });
    let debounce = 0;
    search.input.addEventListener("input", () => { clearTimeout(debounce); debounce = setTimeout(() => { filters.q = search.input.value.trim(); setParams(ctx, { q: filters.q }); paint(true); }, 200); });
    ctx.onHide(() => { clearTimeout(debounce); search.input.value = filters.q; }); // a search that didn't start yet isn't for the next tab
    const topSearch = document.querySelector("[data-st-search] input");
    if (topSearch && filters.q) topSearch.value = filters.q;
    const card = h("section", { class: "st-card", "aria-label": t({ videos: "stTabVideos", shorts: "stTabShorts", posts: "stTabPosts" }[tab]) }, [h("div", { class: "st-toolbar" }, [search, sort, status, visibility])]);
    const results = h("div", { class: "st-stack", "aria-live": "polite" }, [S.skeleton(5)]);
    const summary = h("p", { class: "st-muted", style: "margin:0", role: "status" });
    card.append(summary, results);
    view.append(card);

    let items = [];
    let shown = PAGE;
    function filtered() {
      const q = filters.q.toLocaleLowerCase();
      return items.filter((item) => {
        if (q && !String(item.title || "").toLocaleLowerCase().includes(q) && !textOf(item).toLocaleLowerCase().includes(q) && !String(item.description || "").toLocaleLowerCase().includes(q)) return false;
        if (filters.visibility && (item.published === false && tab !== "posts" ? "draft" : item.visibility) !== filters.visibility) return false;
        if (filters.status) {
          const state = tab === "posts" ? item.state : S.videoState(item).filter;
          if (state !== filters.status) return false;
        }
        return true;
      }).sort(sorter(filters.sort));
    }
    function actionsMenu(item, entries) {
      const menuId = S.id("rowmenu");
      const menu = h("div", { class: "mx-menu mx-menu-end", id: menuId, hidden: true }, entries.map((entry) => entry.href
        ? h("a", { class: "mx-menu-item", href: entry.href, role: "menuitem", tabindex: "-1" }, [icon(entry.icon), h("span", { i18n: entry.key })])
        : h("button", { type: "button", class: "mx-menu-item" + (entry.danger ? " is-danger" : ""), role: "menuitem", tabindex: "-1", "data-value": entry.value }, [icon(entry.icon), h("span", { i18n: entry.key })])));
      menu.addEventListener("mx-select", (event) => { const entry = entries.find((candidate) => candidate.value === event.detail.value); entry?.run?.(); });
      // The menu opens over the page (a scrolling table would clip it)
      const trigger = h("button", { type: "button", class: "mx-icon-btn", "data-mx-menu": menuId, "aria-controls": menuId, "aria-label": t("stMoreActionsFor", { title: item.title || textOf(item) || t("stUntitled") }) }, [icon("ellipsis-vertical")]);
      window.MunetiosExpressive.bindMenu(trigger, menu, { portal: true, multiple: true, boundary: view });
      return trigger;
    }
    async function removeVideo(video, row) {
      if (!(await S.confirm({ title: t("stDeleteVideoTitle"), body: t("stDeleteVideoBody", { title: video.title || t("stUntitled") }), confirmLabel: t("stDelete"), danger: true, icon: "trash-2" }))) return;
      try {
        await api("videos", { method: "DELETE", query: { id: video.id } });
        items = items.filter((item) => item !== video);
        row.remove();
        S.toast(t("stVideoDeleted"), "success");
        paint(false);
      } catch (error) { S.toast(errorText(error, "stErrDeleteVideo"), "error"); }
    }
    async function postAction(post, action) {
      try {
        if (action === "delete") {
          if (!(await S.confirm({ title: t("stDeletePostTitle"), body: t("stDeletePostBody"), confirmLabel: t("stDelete"), danger: true, icon: "trash-2" }))) return;
          await api("posts", { method: "DELETE", query: { postId: post.id } });
          items = items.filter((item) => item !== post);
          S.toast(t("stPostDeleted"), "success");
        } else {
          await api("posts", { method: "PATCH", body: { postId: post.id, action } });
          post.pinned = action === "pin";
          S.toast(t(action === "pin" ? "stPostPinned" : "stPostUnpinned"), "success");
        }
        paint(false);
      } catch (error) { S.toast(errorText(error, action === "delete" ? "stErrDeletePost" : "stErrPinPost"), "error"); }
    }
    function videoRow(video) {
      const st = S.videoState(video);
      const short = video.kind === "short";
      const editHref = S.href(S.BASE + "/video/" + encodeURIComponent(video.id));
      const vis = video.published === false && video.visibility !== "scheduled" ? "draft" : video.visibility;
      const likes = Number(video.likeCount) || 0, dislikes = Number(video.dislikeCount) || 0;
      const row = h("tr", {});
      const entries = [{ key: "stEdit", icon: "pencil", href: editHref }];
      if (video.published && ["public", "unlisted", "followers_only", "private"].includes(video.visibility)) entries.push({ key: "stWatchOnSvp", icon: "external-link", href: S.SITE + "watch?v=" + encodeURIComponent(video.id) });
      if (S.can("captions")) entries.push({ key: "stEditSubtitles", icon: "captions", href: S.href(S.BASE + "/subtitles/" + encodeURIComponent(video.id)) });
      const session = S.upload.forVideo(video.id);
      if (session) entries.push({ key: "stShowUpload", icon: "upload", value: "upload", run: () => S.upload.open(session.key) });
      if (S.can("remove")) entries.push({ key: "stDelete", icon: "trash-2", value: "delete", danger: true, run: () => removeVideo(video, row) });
      row.append(...[
        h("td", {}, [h("div", { class: "st-cell-main" }, [
          h("a", { class: "st-thumb" + (short ? " is-short" : ""), href: editHref, tabindex: "-1", "aria-hidden": "true" }, [video.thumbnail ? h("img", { src: video.thumbnail, alt: "", loading: "lazy" }) : icon(short ? "zap" : "film")]),
          h("span", { class: "st-list-text" }, [h("a", { class: "st-title-link st-list-title", href: editHref }, [h("bdi", { text: video.title || t("stUntitled") })]), h("span", { class: "st-list-sub", dir: "auto", text: video.description || t("stNoDescription") })]),
        ])]),
        h("td", { "data-label": t("stVisibility") }, [h("span", { class: "st-row", style: "gap:6px;flex-wrap:nowrap" }, [icon(S.visibilityIcon(vis)), h("span", { i18n: S.visibilityKey(vis) })])]),
        h("td", { "data-label": t("stStatus") }, [h("div", { class: "st-stack", style: "gap:4px;justify-items:start" }, [S.status(st.key, st.tone, st.icon), S.deletionNote(video)].filter(Boolean))]),
        h("td", { "data-label": t("stDate"), text: video.visibility === "scheduled" ? t("stScheduledFor", { date: fmt.dateTime(video.publishAt) }) : fmt.date(dateOf(video)) }),
        h("td", { class: "st-num", "data-label": t("stViews"), text: fmt.number(video.viewCount) }),
        h("td", { class: "st-num", "data-label": t("stComments"), text: fmt.number(video.commentCount) }),
        h("td", { class: "st-num", "data-label": t("stLikes"), text: fmt.number(likes) }),
        h("td", { class: "st-num", "data-label": t("stDislikes"), text: fmt.number(dislikes) }),
        h("td", { class: "st-num", "data-label": t("stLikeRatio"), text: likes + dislikes ? fmt.ratio(likes / (likes + dislikes)) : "—" }),
        h("td", { class: "st-cell-actions" }, [h("div", { class: "st-row-actions" }, [h("a", { class: "mx-icon-btn", href: editHref, "aria-label": t("stEditTitle", { title: video.title || t("stUntitled") }) }, [icon("pencil")]), actionsMenu(video, entries)])]),
      ].filter(Boolean));
      return row;
    }
    function postRow(post) {
      const text = textOf(post);
      const row = h("tr", {});
      const entries = [];
      if (S.can("publish") && post.type !== "repost") entries.push({ key: "stEdit", icon: "pencil", value: "edit", run: () => S.composer.open(post) });
      if (S.can("moderate")) entries.push(post.pinned ? { key: "stUnpin", icon: "pin-off", value: "unpin", run: () => postAction(post, "unpin") } : { key: "stPin", icon: "pin", value: "pin", run: () => postAction(post, "pin") });
      if (post.state === "published") entries.push({ key: "stViewOnChannel", icon: "external-link", href: S.publicChannelUrl(undefined, { tab: "posts" }) });
      if (S.can("tidy")) entries.push({ key: "stDelete", icon: "trash-2", value: "delete", danger: true, run: () => postAction(post, "delete") });
      row.append(...[
        h("td", {}, [h("div", { class: "st-cell-main" }, [
          post.image || post.images?.[0] ? h("span", { class: "st-thumb" }, [h("img", { src: post.image || post.images[0], alt: "", loading: "lazy" })]) : h("span", { class: "st-thumb" }, [icon({ poll: "list-checks", quiz: "circle-help", supanote: "notebook-pen", video: "film", repost: "repeat-2" }[post.type] || "type")]),
          h("span", { class: "st-list-text" }, [h("bdi", { class: "st-list-title", dir: "auto", text: text || t("stPostNoText") }), h("span", { class: "st-list-sub" }, [h("span", { i18n: "stPostType_" + (post.type || "text") }), post.pinned ? " · " : "", post.pinned ? h("span", { i18n: "stPinned" }) : ""])]),
        ])]),
        h("td", { "data-label": t("stVisibility") }, [h("span", { class: "st-row", style: "gap:6px;flex-wrap:nowrap" }, [icon(S.visibilityIcon(post.visibility)), h("span", { i18n: S.visibilityKey(post.visibility) })])]),
        h("td", { "data-label": t("stStatus") }, [S.status(post.state === "scheduled" ? "stStateScheduled" : post.state === "expired" ? "stStateExpired" : post.state === "draft" ? "stStateDraft" : "stStatePublished", post.state === "scheduled" ? "info" : post.state === "published" ? "ok" : "")]),
        h("td", { "data-label": t("stDate"), text: post.state === "scheduled" ? t("stScheduledFor", { date: fmt.dateTime(post.publishAt) }) : fmt.date(post.createdAt) }),
        h("td", { class: "st-num", "data-label": t("stLikes"), text: fmt.number(post.likeCount) }),
        h("td", { class: "st-num", "data-label": t("stComments"), text: fmt.number(post.commentCount) }),
        h("td", { class: "st-cell-actions" }, [h("div", { class: "st-row-actions" }, entries.length ? [actionsMenu(post, entries)] : [])]),
      ].filter(Boolean));
      return row;
    }
    function paint(reset) {
      if (reset) shown = PAGE;
      const list = filtered();
      summary.textContent = items.length ? t("stShowingCount", { shown: fmt.number(Math.min(shown, list.length)), total: fmt.number(list.length) }) : "";
      if (!items.length) {
        results.replaceChildren(...[S.stateView({ icon: tab === "posts" ? "square-pen" : tab === "shorts" ? "zap" : "clapperboard", title: tab === "posts" ? "stNoPostsYet" : tab === "shorts" ? "stNoShortsYet" : "stNoVideosYet", body: tab === "posts" ? "stNoPostsBody" : "stNoVideosBody", headingLevel: "h2",
          actions: [tab === "posts" ? (S.can("publish") ? S.actionButton("stCreatePost", "square-pen", () => S.composer.open()) : null) : S.actionButton("stUploadVideo", "upload", () => S.upload.open())].filter(Boolean) })].filter(Boolean));
        return;
      }
      if (!list.length) { results.replaceChildren(h("p", { class: "st-muted", style: "margin:0", i18n: "stNoMatches" }), S.actionButton("stClearFilters", "x", () => { Object.assign(filters, { q: "", status: "", visibility: "" }); setParams({ q: "", status: "", visibility: "" }); search.input.value = ""; status.box.value = ""; visibility.box.value = ""; paint(true); }, false)); return; }
      const headers = tab === "posts" ? ["stPost", "stVisibility", "stStatus", "stDate", "stLikes", "stComments", ""] : [tab === "shorts" ? "stShort" : "stVideo", "stVisibility", "stStatus", "stDate", "stViews", "stComments", "stLikes", "stDislikes", "stLikeRatio", ""];
      const table = h("table", { class: "st-table" }, [
        h("thead", {}, [h("tr", {}, headers.map((key, index) => h("th", { scope: "col", class: index >= 4 && key ? "st-num" : null }, key ? [h("span", { i18n: key })] : [h("span", { class: "mx-visually-hidden", i18n: "stActions" })])))]),
        h("tbody", {}, list.slice(0, shown).map(tab === "posts" ? postRow : videoRow)),
      ]);
      const more = list.length > shown ? h("button", { type: "button", class: "mx-btn mx-btn-glass st-more", onClick: () => { shown += PAGE; paint(false); } }, [h("span", { text: t("stShowMoreCount", { n: fmt.number(Math.min(PAGE, list.length - shown)) }) })]) : null;
      results.replaceChildren(...[h("div", { class: "st-table-wrap" }, [table]), more].filter(Boolean));
      window.MunetiosExpressive.enhance(results);
    }
    async function load() {
      results.replaceChildren(S.skeleton(5));
      try {
        if (tab === "posts") items = (await api("studio/posts", { query: { channelId: ctx.channelId }, signal: ctx.signal })).posts || [];
        else items = ((await api("videos", { query: { channelId: ctx.channelId, kind: tab === "shorts" ? "short" : "video" }, signal: ctx.signal })).videos || []);
        if (!ctx.alive()) return;
        paint(true);
      } catch (error) {
        if (S.aborted(error) || !ctx.alive()) return;
        S.failure(results, error, tab === "posts" ? "stErrLoadPosts" : "stErrLoadVideos", load);
      }
    }
    await load();
    const offs = [
      S.on("posts-changed", () => { if (ctx.alive() && tab === "posts") void load(); }),
      S.on("video-changed", (video) => {
        if (!ctx.alive() || tab === "posts") return;
        const found = items.find((item) => String(item.id) === String(video?.id));
        if (video?.removed) items = items.filter((item) => item !== found);
        else if (found) Object.assign(found, video);
        else if (video?.channelId === ctx.channelId && (tab === "shorts") === (video.kind === "short")) items.unshift(video);
        paint(false);
      }),
    ];
    ctx.signal.addEventListener("abort", () => offs.forEach((off) => off()), { once: true });
  }
  S.register("content", { title: "stContent", right: "upload", render });

  // ------------------------------------------------------------------ Ask (from moments in this channel's videos)
  async function renderAsk(ctx) {
    const { view, route } = ctx;
    const q = route.params.get("q") || "";
    const input = document.querySelector("[data-st-search] input");
    if (input && q) input.value = q;
    view.append(...[h("header", { class: "st-page-head" }, [h("div", {}, [h("h1", { i18n: "stAskTitle" }), h("p", { dir: "auto", text: q ? t("stAskQuestion", { q }) : t("stAskHelp") })])])].filter(Boolean));
    const card = h("section", { class: "st-card", "aria-live": "polite" }, [S.skeleton(4)]);
    view.append(card);
    if (!q) { card.replaceChildren(h("p", { class: "st-muted", style: "margin:0", i18n: "stAskHelp" })); return; }
    async function load() {
      card.replaceChildren(h("p", { class: "st-muted", style: "margin:0", i18n: "stAskSearching" }), S.skeleton(3));
      try {
        const data = await api("ask", { query: { q, channel: ctx.channelId }, signal: ctx.signal });
        if (!ctx.alive()) return;
        const terms = (data.terms || []).filter(Boolean);
        const highlight = (text) => {
          const node = h("p", { dir: "auto", style: "margin:0" });
          if (!terms.length) { node.textContent = text; return node; }
          const pattern = new RegExp("(" + terms.map((term) => term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|") + ")", "giu");
          String(text).split(pattern).forEach((part, index) => node.append(...[index % 2 ? h("mark", { text: part }) : part].filter(Boolean)));
          return node;
        };
        const moments = data.moments || [];
        if (!moments.length) { card.replaceChildren(S.stateView({ icon: "search-x", title: "stAskNoAnswers", body: "stAskNoAnswersBody", headingLevel: "h2" })); return; }
        card.replaceChildren(...[h("ol", { class: "st-list" }, moments.map((moment) => h("li", { class: "st-list-item", style: "align-items:flex-start" }, [
          h("span", { class: "st-thumb" }, [moment.thumbnail ? h("img", { src: moment.thumbnail, alt: "" }) : icon("film")]),
          h("span", { class: "st-list-text", style: "gap:6px" }, [
            h("a", { class: "st-title-link st-list-title", href: S.SITE + "watch?" + new URLSearchParams({ v: moment.id, t: String(Math.floor(moment.start || 0)), transcript: moment.language || "" }) }, [h("bdi", { text: moment.title })]),
            h("span", { class: "st-list-sub", text: t("stAskAt", { time: fmt.duration(moment.start) }) }),
            highlight(moment.quote || ""),
          ]),
          S.can("content") ? h("a", { class: "mx-icon-btn", href: S.href(S.BASE + "/video/" + encodeURIComponent(moment.id)), "aria-label": t("stEditTitle", { title: moment.title }) }, [icon("pencil")]) : null,
        ])))].filter(Boolean));
      } catch (error) {
        if (S.aborted(error) || !ctx.alive()) return;
        S.failure(card, error, "stErrAsk", load);
      }
    }
    await load();
  }
  S.register("ask", { title: "stAskTitle", render: renderAsk });
})();
