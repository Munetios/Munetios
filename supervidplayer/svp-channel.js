/*!
 * SuperVidPlayer channel page (components/channel.html).
 *
 * URLs: /supervidplayer/@username (canonical), /supervidplayer/channel (your active channel),
 * /supervidplayer/channel/?id=… (older links). Home is the default.
 * ?create=1 opens Create channel, ?compose=1 focuses the post composer. The page never reloads:
 * the shell fires svp-channel-show on every visit, and this script reloads only when the channel changes.
 */
(() => {
  "use strict";
  if (document.currentScript && !document.currentScript.isConnected) return;

  const page = window.SVPRender?.host(document.currentScript, "[data-svp-channel-view]") ??
    document.currentScript?.closest("[data-svp-channel-view]");
  if (!page?.isConnected) return;
  const ui = window.MunetiosExpressive;
  const controls = window.MunetiosUI;
  const posts = window.SVPPosts;
  const { h, request } = posts;
  const imagePattern = /^data:image\/(?:png|jpeg|webp|gif);base64,/i;
  const find = (selector) => page.querySelector(selector);
  const lifecycle = new AbortController();
  const on = (target, type, handler, options = {}) => target.addEventListener(type, handler, { ...options, signal: lifecycle.signal });

  // Modals and menus live in <body> once opened; keep references and drop leftovers from an earlier render
  const ids = ["svpChNotifyMenu", "svpChMoreMenu", "svpChAbout", "svpChReportDialog", "svpChUnfollowDialog"];
  for (const id of ids) document.querySelectorAll("body > #" + id).forEach((node) => node.remove());
  const notifyMenu = find("#svpChNotifyMenu");
  const moreMenu = find("#svpChMoreMenu");
  const aboutModal = find("#svpChAbout");
  const reportModal = find("#svpChReportDialog");
  const unfollowModal = find("#svpChUnfollowDialog");
  for (const menu of [notifyMenu, moreMenu]) {
    page.querySelectorAll(`[data-mx-menu="${menu.id}"]`).forEach(trigger => ui.bindMenu(trigger, menu, { portal: true }));
    menu.remove();
  }
  const modals = [aboutModal, reportModal, unfollowModal];
  modals.forEach(modal => modal.remove());

  const loading = find("[data-ch-loading]");
  const state = find("[data-ch-state]");
  const view = find("[data-ch-page]");
  const composer = find("[data-ch-composer]");
  const feed = find("[data-ch-posts]");
  const tabs = find("[data-ch-tabs]");

  let channel = null;
  let signedIn = true; // false: a guest, whose follows live in this browser (svp-follows.js)
  let videos = [], shorts = [], playlists = [], home = {};
  // Uploads split into Videos and Shorts with the same rule as the Shorts feed (vertical, under 5 minutes)
  const isShort = video => (window.SVPShortDetect ? window.SVPShortDetect.isShort(video) : video.kind === "short");
  function splitUploads(list, extra = {}) {
    const all = Array.isArray(list) ? list.map(video => ({ ...video, ...extra })) : [];
    shorts = all.filter(isShort);
    videos = all.filter(video => !isShort(video) && video.kind !== "short");
  }
  let loadedPath = "";
  let canonicalPath = "";
  let aliasPath = ""; // the address this channel was opened from (for example /supervidplayer/channel)
  let pendingWork = null; // a dialog or focus waiting for the page to be on screen
  let request$ = null;

  // ------------------------------------------------------------- helpers
  const number = posts.number;
  const plural = posts.plural;
  function fillAvatar(node, source, name) {
    node.replaceChildren();
    if (imagePattern.test(source || "")) node.append(h("img", { src: source, alt: "" }));
    else node.textContent = Array.from(name || "?")[0].toUpperCase();
  }
  function regionName(code) {
    if (!code) return "";
    try { return new Intl.DisplayNames([ui.locale, "en"], { type: "region" }).of(code) || code; } catch { return code; }
  }
  function languageName(code) {
    if (!code) return "";
    try { return new Intl.DisplayNames([ui.locale, "en"], { type: "language" }).of(code) || code; } catch { return code; }
  }
  function channelPath(value) { return "/supervidplayer/@" + encodeURIComponent(value.username); }
  function currentTab() {
    const params = new URLSearchParams(location.search);
    if (params.get("compose") === "1" || location.hash.startsWith("#post-")) return "posts";
    return ["home", "videos", "shorts", "playlists", "posts"].includes(params.get("tab")) ? params.get("tab") : "home";
  }
  const tabQuery = tab => tab === "home" ? "" : "?tab=" + tab;
  function routeKey() {
    const handle = /^\/supervidplayer\/@([^/]+)\/?$/i.exec(location.pathname);
    if (handle) return { key: "@" + decodeURIComponent(handle[1]) };
    const params = new URLSearchParams(location.search);
    const segment = /^\/supervidplayer\/channel\/([^/]+)\/?$/i.exec(location.pathname);
    const key = params.get("id") || params.get("key") || (segment && decodeURIComponent(segment[1]));
    return key ? { key } : { mine: true };
  }
  function signInUrl() {
    return "/signin/?" + new URLSearchParams({ continue: location.pathname + location.search });
  }
  function navigate(url) {
    if (window.SVPShell) window.SVPShell.navigate(url);
    else location.assign(url);
  }

  // ------------------------------------------------------------- states
  function showState({ shape = "flower", iconName = "square-user", title, body, actions = [] }) {
    restoreComposer();
    composer.hidden = true;
    loading.hidden = true;
    view.hidden = true;
    state.hidden = false;
    const shapeNode = find("[data-ch-state-shape]");
    shapeNode.className = "mx-shape mx-shape-" + shape + " mx-shape-morph";
    shapeNode.replaceChildren(ui.icon(iconName));
    find("[data-ch-state-title]").dataset.mxI18n = title;
    const bodyNode = find("[data-ch-state-body]");
    bodyNode.hidden = !body;
    if (body) bodyNode.dataset.mxI18n = body;
    find("[data-ch-state-actions]").replaceChildren(...actions);
    ui.enhance(state);
    ui.translate(state);
  }
  function button(key, iconName, onClick, classes = "mx-btn mx-btn-filled") {
    const node = h("button", { type: "button", class: classes }, [ui.icon(iconName), h("span", { i18n: key })]);
    node.addEventListener("click", onClick);
    return node;
  }
  function link(key, iconName, href, classes = "mx-btn mx-btn-filled") {
    return h("a", { class: classes, href }, [ui.icon(iconName), h("span", { i18n: key })]);
  }

  // ------------------------------------------------------------- composer preload
  // Your own channel on Posts: the composer shows (not a skeleton) while the channel loads.
  // "Your own" comes from the identity svp-account.js remembers (your active channel), so it's known before any request.
  const postsPanel = find("#svpChPostsPanel");
  const composerSlot = find("[data-ch-composer-slot]");
  let composerPreloaded = false;
  function cachedOwnChannel() {
    try { return JSON.parse(localStorage.getItem("svp-account-identity"))?.channel || null; }
    catch { return null; }
  }
  function preloadComposer(route, tab) {
    const own = cachedOwnChannel();
    if (tab !== "posts" || !own?.username) return;
    const key = route.mine ? "" : String(route.key).replace(/^@/, "").toLowerCase();
    if (!route.mine && key !== String(own.username).toLowerCase() && route.key !== own.id) return;
    if (composer.parentElement !== composerSlot) {
      if (!composerPreloaded && !composer.contains(document.activeElement)) resetComposer();
      composerSlot.append(composer);
    }
    fillAvatar(find("[data-composer-avatar]"), own.avatar, own.name);
    composer.hidden = false;
    composer.querySelector("[data-composer-submit]").disabled = true; // Post waits for the channel
    composerPreloaded = true;
    ui.enhance(composer);
    requestAnimationFrame(placeSegment);
  }
  function restoreComposer() {
    if (composer.parentElement === composerSlot) postsPanel.prepend(composer);
    composer.querySelector("[data-composer-submit]").disabled = false;
    composerPreloaded = false;
  }

  // ------------------------------------------------------------- load
  async function load() {
    request$?.abort();
    const controller = new AbortController();
    request$ = controller;
    // Everything about this visit is read now: the person may leave before it finishes loading
    const startPath = location.pathname + location.search;
    const startTab = currentTab();
    const startHash = location.hash;
    loadedPath = aliasPath = startPath.replace(/[?&](create|compose)=1/g, "");
    channel = null;
    state.hidden = true;
    view.hidden = true;
    loading.hidden = false;
    preloadComposer(routeKey(), startTab);
    if (!window.SVPRender) {
      window.SVPInitial?.fill(find("[data-ch-home]"));
      window.SVPInitial?.fill(feed);
      selectTab(startTab, false);
      for (const target of [find("[data-ch-avatar]"), find("[data-ch-name]")]) {
        target.classList.add("mx-skeleton"); target.dataset.svpStartupSkeleton = "";
      }
      const composer = find("[data-ch-composer]");
      if (routeKey().mine && composer) { composer.hidden = false; composer.querySelector("[data-composer-submit]").disabled = true; }
      return;
    }
    page.querySelectorAll("[data-svp-startup-skeleton]").forEach(target => { target.classList.remove("mx-skeleton"); delete target.dataset.svpStartupSkeleton; });
    const route = routeKey();
    const params = new URLSearchParams(location.search);
    const stillHere = () => !page.hidden && location.pathname + location.search === startPath;
    // Dialogs and focus only happen on screen; if the page is hidden they wait for the next visit
    const whenVisible = (work) => { if (page.isConnected) work(); else pendingWork = work; };
    try {
      const url = new URL("/api/supervidplayer/channel", location.origin);
      if (route.mine) url.searchParams.set("mine", "1");
      else url.searchParams.set("key", route.key);
      url.searchParams.set("tab", "home");
      const guestHeaders = window.SVPFollows.list().length ? window.SVPFollows.headers() : undefined;
      const response = await fetch(url, { signal: controller.signal, cache: "no-store", headers: guestHeaders });
      if (route.mine && response.status === 401) {
        // Invalid session (not signed out): your channel still shows its posts and videos from public data;
        // uploading, editing and deleting fail with their own errors when tried
        const session = await window.SVPAccount?.check?.().catch(() => null);
        const cached = cachedOwnChannel() || window.SVPAccount?.cachedChannel?.();
        if (session?.revoked && cached?.id && !controller.signal.aborted) {
          const fallback = new URL("/api/supervidplayer/channel", location.origin);
          fallback.searchParams.set("key", cached.id);
          fallback.searchParams.set("tab", "home");
          const publicResponse = await fetch(fallback, { signal: controller.signal, cache: "no-store" });
          if (publicResponse.ok) {
            const data = await publicResponse.json();
            const postData = await request("GET", "/posts?" + new URLSearchParams({ channel: data.channel.id })).catch(() => ({ posts: [] }));
            if (controller.signal.aborted) return;
            // Shown like a visitor sees it: Follow instead of Customize, no composer, no owner tools on videos.
            // Following needs a valid session, so Follow fails (see follow())
            signedIn = true;
            channel = { ...data.channel, isOwner: false, following: false, sessionInvalid: true };
            playlists = data.playlists || [];
            home = data.home || {};
            splitUploads(data.videos, { isOwner: false, canManage: false });
            canonicalPath = channelPath(channel);
            loadedPath = startPath;
            render(postData.posts || [], startTab);
            return;
          }
        }
        signedIn = false;
        const create = button("svpChCreate", "plus", () => window.SVPChannelEditor.openCreate());
        create.hidden = true;
        create.dataset.chCreate = "";
        showState({ iconName: "log-in", title: "svpChSignInToCreate", actions: [link("signIn", "log-in", signInUrl()), create] });
        if (params.get("create") === "1") whenVisible(() => window.SVPChannelEditor.openCreate());
        return;
      }
      if (response.status === 404) {
        if (route.mine) { signedIn = true; showCreateState(); }
        else showState({ shape: "clover", iconName: "eye-off", title: "svpChNotFound", body: "svpChNotFoundBody", actions: [link("home", "house", "/supervidplayer/home", "mx-btn")] });
        if (route.mine && params.get("create") === "1") whenVisible(() => window.SVPChannelEditor.openCreate());
        return;
      }
      if (!response.ok) throw new Error("Channel request failed");
      const data = await response.json();
      const postData = await request("GET", "/posts?" + new URLSearchParams({ channel: data.channel.id })).catch(() => ({ posts: data.posts || [] }));
      if (controller.signal.aborted) return;
      signedIn = data.signedIn !== false;
      channel = data.channel;
      playlists = data.playlists || [];
      home = data.home || {};
      if (!signedIn) channel.following = window.SVPFollows.has(channel.id);
      splitUploads(data.videos);
      // The address is always /@username (keeping the tab), but only rewritten while this is still the page on screen
      canonicalPath = channelPath(channel);
      const canonical = new URL(canonicalPath, location.origin);
      if (startTab !== "home") canonical.searchParams.set("tab", startTab);
      canonical.hash = startHash;
      if (stillHere() && startPath !== canonical.pathname + canonical.search) history.replaceState(history.state, "", canonical);
      loadedPath = canonical.pathname + canonical.search;
      render(postData.posts || [], startTab);
      if (params.get("create") === "1") whenVisible(() => window.SVPChannelEditor.openCreate());
      if (params.get("compose") === "1" && channel.isOwner) whenVisible(() => requestAnimationFrame(() => find("[data-composer-text]").focus()));
    } catch (error) {
      if (controller.signal.aborted) return;
      showState({ shape: "clover", iconName: "cloud-off", title: "couldNotLoad", actions: [button("retry", "refresh-cw", load, "mx-btn")] });
    } finally {
      if (request$ === controller) request$ = null;
      window.SVPShell?.syncSidebar();
    }
  }

  function showCreateState() {
    showState({
      shape: "flower", iconName: "user-round-plus", title: "svpChCreateTitle", body: "svpChCreateBody",
      actions: [button("svpChCreate", "plus", () => window.SVPChannelEditor.openCreate())],
    });
  }

  // ------------------------------------------------------------- render
  function render(list, tab = currentTab()) {
    loading.hidden = true;
    state.hidden = true;
    view.hidden = false;
    page.toggleAttribute("data-svp-own-channel", Boolean(channel.isOwner));
    page.dataset.svpChannelId = channel.id;
    page.dataset.svpChannelHandle = channel.username;

    const banner = find("[data-ch-banner-image]");
    banner.hidden = !imagePattern.test(channel.banner || "");
    if (!banner.hidden) banner.src = channel.banner;
    fillAvatar(find("[data-ch-avatar]"), channel.profilePictureUrl || channel.avatar, channel.name);
    find("[data-ch-name]").textContent = channel.name;
    find("[data-ch-verified]").hidden = !channel.verified;
    find("[data-ch-handle]").textContent = "@" + channel.username;
    renderCounts();
    const description = find("[data-ch-desc]");
    description.textContent = channel.description || "";
    description.classList.toggle("is-empty", !channel.description);
    if (!channel.description) description.dataset.mxI18n = "svpChNoDescription";
    else delete description.dataset.mxI18n;

    // Owners and members with a Studio role (Manager, Editor and so on) get Studio tools; members still see Follow
    const member = !channel.isOwner && Boolean(channel.studioRole) && !channel.sessionInvalid;
    const customize = find("[data-ch-customize]");
    customize.hidden = !(channel.isOwner || (member && channel.canCustomize));
    customize.className = member ? "mx-btn mx-btn-tonal" : "mx-btn mx-btn-filled";
    const studio = find("[data-ch-studio]");
    studio.hidden = !(channel.isOwner || member);
    studio.href = "/supervidplayer/studio?channel=" + encodeURIComponent(channel.id);
    find("[data-ch-follow]").hidden = channel.isOwner;
    find("[data-ch-more]").hidden = channel.isOwner;
    find("[data-ch-notify-anchor]").hidden = true;
    renderFollow();

    // Composer (owners) and posts. A composer preloaded while loading keeps what was typed.
    const keepDraft = composerPreloaded && channel.isOwner;
    restoreComposer();
    composer.hidden = !channel.isOwner;
    if (channel.isOwner) fillAvatar(find("[data-composer-avatar]"), channel.profilePictureUrl || channel.avatar, channel.name);
    if (!keepDraft) resetComposer();
    feed.replaceChildren(...list.map((post) => posts.card(post, { onRemove: updateEmpty })));
    updateEmpty();
    renderVideos();
    renderShorts();
    renderHome();
    selectTab(tab, false);
    ui.enhance(view);
    ui.translate(view);
    scrollToPost();
    page.dispatchEvent(new Event("svp-channel-resolved"));
  }

  function scrollToPost() {
    const hash = location.hash;
    if (!page.hidden && hash.startsWith("#post-")) requestAnimationFrame(() => {
      if (!page.hidden && location.hash === hash) find("#" + CSS.escape(hash.slice(1)))?.scrollIntoView({ block: "center" });
    });
  }

  function renderCounts() {
    const followers = find("[data-ch-followers]");
    followers.hidden = channel.followerCount == null;
    followers.previousElementSibling.hidden = followers.hidden;
    if (!followers.hidden) followers.textContent = plural("svpChFollowers", channel.followerCount);
    find("[data-ch-videos]").textContent = plural("svpChVideos", Number(channel.publicVideoCount) || 0);
  }

  function renderFollow() {
    const follow = find("[data-ch-follow]");
    if (channel.isOwner) return;
    follow.className = channel.following ? "mx-btn mx-btn-tonal svp-ch-following" : "mx-btn mx-btn-filled";
    const level = channel.notificationLevel || "few";
    const levelIcon = { all: "bell-ring", few: "bell", none: "bell-off" }[level] || "bell";
    follow.replaceChildren(ui.icon(channel.following ? levelIcon : "user-plus"), h("span", { i18n: channel.following ? "svpChFollowing" : "svpChFollow" }));
    if (channel.following) {
      follow.append(ui.icon("chevron-down"));
      follow.setAttribute("data-mx-menu", "svpChNotifyMenu");
      ui.bindMenu(follow, notifyMenu, { portal: true });
      follow.setAttribute("aria-controls", "svpChNotifyMenu");
      follow.setAttribute("aria-haspopup", "menu");
      follow.setAttribute("aria-expanded", "false");
    } else {
      for (const name of ["data-mx-menu", "aria-controls", "aria-haspopup", "aria-expanded"]) follow.removeAttribute(name);
    }
    for (const item of notifyMenu.querySelectorAll("[role=menuitemradio]")) item.setAttribute("aria-checked", String(item.dataset.value === level));
    ui.translate(follow);
  }

  function updateEmpty() {
    const empty = find("[data-ch-posts-empty]");
    empty.hidden = feed.childElementCount > 0;
    const body = find("[data-ch-posts-empty-body]");
    body.dataset.mxI18n = channel?.isOwner ? "svpChNoPostsOwner" : "svpChNoPostsVisitor";
    ui.translate(empty);
  }

  function renderVideos() {
    const list = find("[data-ch-videos-list]");
    // The shared video card and three-dot menu (owner tools appear on your own channel)
    if (window.SVPVideos) {
      list.replaceChildren(...videos.map((video) => window.SVPVideos.card({ ...video, isOwner: video.isOwner || channel.isOwner, canManage: video.canManage || channel.isOwner }, { context: "channel" })));
      find("[data-ch-videos-empty]").hidden = videos.length > 0;
      return;
    }
    const dates = new Intl.DateTimeFormat(ui.locale, { dateStyle: "medium" });
    list.replaceChildren(...videos.map((video) => {
      const art = h("div", { class: "mx-media-art svp-ch-video-art" }, [ui.icon("play")]);
      try {
        const thumb = new URL(video.thumbnail || "", location.origin);
        if (video.thumbnail && thumb.origin === location.origin && thumb.pathname.startsWith("/api/supervidplayer/media/")) {
          art.replaceChildren(h("img", { src: thumb.href, alt: "", loading: "lazy" }));
        }
      } catch { /* No thumbnail: keep the generated art. */ }
      const date = new Date(video.publishedAt || video.createdAt);
      return h("a", { class: "mx-card mx-media-card mx-card-interactive svp-ch-video", href: "/supervidplayer/watch?v=" + encodeURIComponent(video.id) }, [
        art,
        h("div", { class: "mx-media-body" }, [
          h("h3", { dir: "auto", text: video.title || "" }),
          Number.isFinite(date.getTime()) ? h("p", { text: dates.format(date) }) : null,
        ]),
      ]);
    }));
    find("[data-ch-videos-empty]").hidden = videos.length > 0;
  }

  // Shorts: a 9:16 card per short (thumbnail, title, views) that opens it in the Shorts player
  function shortCard(video) {
    const tools = window.SVPVideos;
    const image = tools?.safeMedia ? tools.safeMedia(video.thumbnail) : "";
    const art = h("span", { class: "svp-ch-short-art" }, [image ? h("img", { src: image, alt: "", loading: "lazy" }) : ui.icon("zap")]);
    const views = Number(video.viewCount);
    return h("a", { class: "mx-card mx-card-interactive svp-ch-short", href: "/supervidplayer/shorts?" + new URLSearchParams({ v: video.id }) }, [
      art,
      h("span", { class: "svp-ch-short-body" }, [
        h("bdi", { class: "svp-ch-short-title", dir: "auto", text: video.title || "" }),
        Number.isFinite(views) ? h("span", { class: "svp-ch-short-views", text: ui.t("viewsCount", { n: tools?.compact ? tools.compact(views) : String(views) }) }) : null,
      ]),
    ]);
  }
  function renderShorts() {
    const list = find("[data-ch-shorts-list]");
    list.replaceChildren(...shorts.map(shortCard));
    find("[data-ch-shorts-empty]").hidden = shorts.length > 0;
    ui.translate(list);
  }

  function selectTab(name, updateUrl = true) {
    const tab = [...tabs.querySelectorAll("[data-tab]")].find(item => item.dataset.tab === name);
    if (!tab) return;
    ui.selectTab(tab);
    if (!updateUrl || !channel) return;
    const url = new URL(channelPath(channel), location.origin);
    if (name !== "home") url.searchParams.set("tab", name);
    if (location.pathname + location.search !== url.pathname + url.search) history.replaceState(history.state, "", url);
    loadedPath = location.pathname + location.search;
  }
  on(tabs, "click", (event) => {
    const tab = event.target.closest("[data-tab]");
    if (tab) selectTab(tab.dataset.tab);
  });
  on(tabs, "keydown", event => {
    const current = event.target.closest("[data-tab]");
    if (!current || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    const options = [...tabs.querySelectorAll("[data-tab]")];
    const direction = getComputedStyle(tabs).direction === "rtl" ? -1 : 1;
    const index = options.indexOf(current);
    const next = event.key === "Home" ? options[0] : event.key === "End" ? options.at(-1) :
      options[(index + (event.key === "ArrowRight" ? direction : -direction) + options.length) % options.length];
    event.preventDefault();
    event.stopPropagation();
    selectTab(next.dataset.tab);
    next.focus();
  });

  const homeTypes = { latest: "svpLayout_latest", popular: "svpLayout_popular", shorts: "shorts", playlists: "playlists", posts: "svpChPosts",
    featured: "svpLayout_featured", trailer: "svpLayout_trailer", upcoming: "svpLayout_upcoming", pastLive: "svpLayout_pastLive",
    playlist: "svpLayout_playlist", channels: "svpLayout_channels", podcasts: "svpLayout_podcasts", recommendations: "svpLayout_recommendations" };
  function homeItem(item) {
    if (item.kind === "video" || !item.kind) return window.SVPVideos.card(item, { menu: false });
    const href = item.kind === "playlist" ? "/supervidplayer/playlist?list=" + encodeURIComponent(item.id) :
      item.kind === "post" ? channelPath(channel) + "?tab=posts#post-" + encodeURIComponent(item.id) :
      "/supervidplayer/channel?id=" + encodeURIComponent(item.id);
    return h("a", { class: "mx-card mx-card-interactive svp-upload-item", href }, [ui.icon(item.kind === "playlist" ? "list-video" : item.kind === "post" ? "message-square" : "users"), h("bdi", { text: item.title || item.name })]);
  }
  function renderHome() {
    const playlistGrid = find("[data-ch-playlists]");
    playlistGrid.replaceChildren(...(playlists.length ? playlists.map(item => homeItem({ ...item, kind: "playlist" })) : [h("p", { class: "mu-muted", i18n: "playlistsEmpty" })]));
    find("[data-ch-layout]").hidden = !channel.isOwner;
    const defaults = [
      { type: "latest", items: (home.videos || videos.slice(0, 6)).map(item => ({ ...item, kind: "video" })) },
      { type: "playlists", items: playlists.map(item => ({ ...item, kind: "playlist" })) },
    ];
    const sections = channel.renderedSections ?? defaults;
    const panel = find("[data-ch-home]");
    const visible = sections.filter(section => section.items.length);
    panel.replaceChildren(...(visible.length ? visible.map(section => h("section", { class: "svp-ch-home-section" }, [
      h("h3", section.title ? { text: section.title, dir: "auto" } : { i18n: homeTypes[section.type] || "home" }),
      h("div", { class: "svp-video-grid" }, section.items.map(homeItem)),
    ])) : [h("p", { class: "mu-muted", i18n: "svpChNoVideos" })]));
    ui.translate(panel); ui.enhance(panel);
    ui.translate(playlistGrid); ui.enhance(playlistGrid);
  }
  on(find("[data-ch-layout]"), "click", async event => {
    const trigger = event.currentTarget;
    const channelId = channel.id;
    trigger.disabled = true;
    try {
      const data = await window.SVPApi.request("videosLoad", "/channel/layout?" + new URLSearchParams({ channelId }), { signal: lifecycle.signal });
      if (page.hidden || channel?.id !== channelId || lifecycle.signal.aborted) return;
      const layout = data.draft || data.published;
      const sections = layout.sections.length ? layout.sections : channel.homeSections ? [] : ["latest", "playlists"].map(type => ({ type, title: "", ids: [] }));
      const rows = h("div", { class: "svp-list" });
      const add = h("button", { class: "mx-btn mx-btn-tonal", type: "button", i18n: "svpLayoutAdd" });
      const save = h("button", { class: "mx-btn mx-btn-filled", type: "button", i18n: "svpLayoutPublish" });
      const close = h("button", { class: "mx-btn", type: "button", "data-mu-close": "", i18n: "close" });
      const modal = h("div", { id: "svpChannelHomeLayout", class: "mu-modal svp-video-dialog", hidden: true }, [
        h("div", { class: "mu-dialog liquid-glass", role: "dialog", "aria-modal": "true", "aria-labelledby": "svpChannelHomeLayoutTitle" }, [
          h("h2", { id: "svpChannelHomeLayoutTitle", i18n: "channelHomeCustomize" }),
          rows, add, h("div", { class: "mu-dialog-actions" }, [close, save]),
        ]),
      ]);
      const paint = () => {
        rows.replaceChildren(...sections.map((section, index) => {
          const type = h("select", { class: "mu-select", label: "svpLayoutSection", onchange: event => { section.type = event.target.value; section.ids = []; ids.value = ""; idsField.hidden = !hasIds(); } },
            [...new Set([...Object.keys(homeTypes), section.type])].map(value => h("option", { value, i18n: homeTypes[value] || "home" })));
          type.value = section.type;
          const title = h("input", { class: "svp-style-input", label: "playlistTitle", maxlength: 160, value: section.title, oninput: event => { section.title = event.target.value; } });
          const hasIds = () => ["featured", "trailer", "playlist", "playlists", "channels"].includes(section.type);
          const ids = h("input", { class: "svp-style-input", label: "svpLayoutIds", value: section.ids.join(", "), oninput: event => {
            section.ids = event.target.value.split(",").map(value => value.trim()).filter(Boolean);
          } });
          const idsField = h("label", { class: "mu-field", hidden: !hasIds() }, [h("span", { class: "mu-field-label", i18n: "svpLayoutIds" }), ids]);
          const move = (delta, icon, label) => h("button", { class: "mx-icon-btn", type: "button", label, disabled: !sections[index + delta], onclick: () => {
            [sections[index], sections[index + delta]] = [sections[index + delta], section];
            paint();
            rows.children[index + delta].querySelector("button[data-move]")?.focus();
          }, "data-move": "" }, [ui.icon(icon)]);
          return h("div", { class: "mx-card svp-upload-item" }, [
            h("label", { class: "mx-select-field" }, [h("span", { class: "mu-field-label", i18n: "svpLayoutSection" }), type]),
            h("label", { class: "mu-field" }, [h("span", { class: "mu-field-label", i18n: "playlistTitle" }), title]),
            idsField,
            h("div", { class: "svp-toolbar" }, [move(-1, "arrow-up", "previous"), move(1, "arrow-down", "next"),
              h("button", { class: "mx-icon-btn", type: "button", label: "remove", onclick: () => { sections.splice(index, 1); paint(); add.focus(); } }, [ui.icon("x")])]),
          ]);
        }));
        ui.translate(rows); ui.enhance(rows);
        rows.querySelectorAll("select").forEach(node => controls.enhanceSelect(node));
      };
      add.addEventListener("click", () => { sections.push({ type: "latest", title: "", ids: [] }); paint(); rows.lastElementChild.querySelector("input").focus(); });
      save.addEventListener("click", async () => {
        save.disabled = true;
        try {
          await window.SVPApi.request("saveChanges", "/channel/layout", { method: "POST", body: { action: "publish", revision: data.revision, channelId, layout: { ...layout, sections } }, signal: lifecycle.signal });
          controls.closeModal(modal);
          if (!page.hidden && channel?.id === channelId) load();
        } catch (error) { ui.toast(window.SVPErrors.text(error), { type: "error" }); }
        finally { save.disabled = false; }
      });
      document.querySelectorAll("#" + CSS.escape(modal.id) + "[hidden]").forEach(node => node.remove());
      paint(); ui.translate(modal); ui.enhance(modal); controls.openModal(modal);
    } catch (error) { if (error.name !== "AbortError") ui.toast(window.SVPErrors.text(error), { type: "error" }); }
    finally { trigger.disabled = false; }
  });

  // ------------------------------------------------------------- follow and notifications
  async function follow(action, level) {
    if (await window.SVPAccount?.requireFollow?.() === false) return;
    const button = find("[data-ch-follow]");
    // An invalid session (expired or revoked token) can't follow, and isn't treated as a guest either.
    // Guests (no session at all) still follow from this browser below.
    if (channel?.sessionInvalid || window.SVPAccount?.revoked) {
      window.SVPAccount?.showInvalidFollow();
      return;
    }
    button.disabled = true;
    try {
      // Guests follow from this browser (svp-follows.js); the count still includes them
      if (!signedIn) {
        const follows = window.SVPFollows;
        const next = await (action === "level" ? follows.setLevel(channel, level)
          : action === "follow" ? follows.follow(channel) : follows.unfollow(channel));
        channel = { ...channel, ...next, following: window.SVPFollows.has(channel.id), publicVideoCount: channel.publicVideoCount };
        renderFollow();
        renderCounts();
        return;
      }
      const response = await fetch("/api/supervidplayer/channel/follow", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ channelId: channel.id, action, ...(level ? { level } : {}) }),
      });
      if (response.status === 401) { ui.toast(ui.t("svpChSignInToFollow"), { type: "warning" }); return; }
      if (!response.ok) throw new Error("Follow failed");
      const data = await response.json();
      channel = { ...channel, ...data.channel, publicVideoCount: channel.publicVideoCount };
      renderFollow();
      renderCounts();
      document.dispatchEvent(new CustomEvent("svp-follows-changed"));
    } catch {
      ui.toast(ui.t("svpChFollowFailed"), { type: "error" });
    } finally { button.disabled = false; }
  }
  on(find("[data-ch-follow]"), "click", () => { if (channel && !channel.following) follow("follow"); });
  // Unfollow always asks first
  function confirmUnfollow() {
    if (!channel?.following) return;
    const title = unfollowModal.querySelector("[data-unfollow-title]");
    title.setAttribute("data-mx-i18n-name", channel.name);
    unfollowModal.querySelector("[data-unfollow-body]").dataset.mxI18n = signedIn ? "svpChUnfollowBody" : "svpChUnfollowGuestBody";
    ui.translate(unfollowModal);
    controls.openModal(unfollowModal);
  }
  on(unfollowModal.querySelector("[data-unfollow-confirm]"), "click", async (event) => {
    const confirm = event.currentTarget;
    confirm.disabled = true;
    try { await follow("unfollow"); }
    finally { confirm.disabled = false; controls.closeModal(unfollowModal); }
  });
  on(notifyMenu, "mx-select", (event) => {
    const value = event.detail.value;
    if (value === "unfollow") queueMicrotask(confirmUnfollow);
    else if (["all", "few", "none"].includes(value) && value !== channel?.notificationLevel) follow("level", value);
  });
  on(moreMenu, "mx-select", (event) => {
    if (event.detail.value === "block") { queueMicrotask(async () => { if (await window.SVPSafety.toggle({ id: channel.id, name: channel.name })) location.reload(); }); return; }
    if (event.detail.value !== "report") return;
    if (!signedIn) { window.SVPVideos.signInToReport(); return; }
    reportModal.querySelector("form").reset();
    controls.refreshSelect(reportModal.querySelector("select"));
    queueMicrotask(() => controls.openModal(reportModal));
  });
  on(reportModal.querySelector("form"), "submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const submit = form.querySelector("[type=submit]");
    submit.disabled = true;
    try {
      const response = await fetch("/api/supervidplayer/channel/report", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ channelId: channel.id, reason: form.elements.reason.value, explanation: form.elements.explanation.value }),
      });
      if (!response.ok) throw new Error("Report failed");
      controls.closeModal(reportModal);
      ui.toast(ui.t("svpPostReportSent"), { type: "success" });
    } catch {
      ui.toast(ui.t("svpPostReportFailed"), { type: "error" });
    } finally { submit.disabled = false; }
  });

  // ------------------------------------------------------------- share and View channel
  function share() {
    if (!channel) return;
    if (!aboutModal.hidden) controls.closeModal(aboutModal);
    posts.share({ url: new URL(channelPath(channel), location.origin).href, title: channel.name, text: channel.description || "", channel });
  }
  on(find("[data-ch-share]"), "click", share);
  on(aboutModal.querySelector("[data-about-share]"), "click", share);

  function fact(iconName, content, extra) {
    return h("li", {}, [h("div", { class: "mx-list-item" }, [
      h("span", { class: "mx-list-lead", "aria-hidden": "true" }, [ui.icon(iconName)]),
      h("span", { class: "mx-list-text" }, [content]),
      extra || null,
    ])]);
  }
  function openAbout() {
    if (!channel) return;
    const modal = aboutModal;
    fillAvatar(modal.querySelector("[data-about-avatar]"), channel.profilePictureUrl || channel.avatar, channel.name);
    modal.querySelector("[data-about-name]").textContent = channel.name;
    modal.querySelector("[data-about-handle]").textContent = "@" + channel.username;
    const description = modal.querySelector("[data-about-desc]");
    description.textContent = channel.description || ui.t("svpChNoDescription");
    description.classList.toggle("is-empty", !channel.description);

    const links = [];
    for (const item of channel.links || []) {
      try {
        const url = new URL(typeof item === "string" ? item : item.url);
        if (!["https:", "http:"].includes(url.protocol)) continue;
        links.push(h("li", {}, [h("a", { class: "mx-list-item", href: url.href, target: "_blank", rel: "noopener noreferrer" }, [
          h("span", { class: "mx-list-lead", "aria-hidden": "true" }, [ui.icon("link")]),
          h("span", { class: "mx-list-text" }, [h("bdi", { class: "mx-list-title", text: item.title || url.hostname }), h("bdi", { class: "mx-list-sub", dir: "ltr", text: url.host + (url.pathname === "/" ? "" : url.pathname) })]),
          h("span", { class: "mx-list-meta", "aria-hidden": "true" }, [ui.icon("external-link")]),
        ])]));
      } catch { continue; }
    }
    modal.querySelector("[data-about-links]").replaceChildren(...links);
    modal.querySelector("[data-about-links-section]").hidden = !links.length;

    const facts = [];
    const url = new URL(channelPath(channel), location.origin).href;
    const copy = h("button", { type: "button", class: "mx-icon-btn mx-icon-btn-sm", label: "svpChCopyLink" }, [ui.icon("copy")]);
    copy.addEventListener("click", async () => {
      try { await navigator.clipboard.writeText(url); ui.toast(ui.t("svpChLinkCopied"), { type: "success" }); }
      catch { ui.toast(ui.t("svpChCopyFailed"), { type: "error" }); }
    });
    facts.push(fact("globe", h("span", {}, [h("span", { class: "mx-list-title", i18n: "svpChChannelUrl" }), h("bdi", { class: "mx-list-sub", dir: "ltr", text: url.replace(/^https?:\/\//, "") })]), copy));
    const joined = new Date(channel.joinedAt || channel.createdAt);
    if (Number.isFinite(joined.getTime())) facts.push(fact("calendar", h("span", { text: ui.t("svpChJoined", { date: new Intl.DateTimeFormat(ui.locale, { dateStyle: "long" }).format(joined) }) })));
    if (channel.country) facts.push(fact("map-pin", h("span", {}, [h("span", { class: "mx-list-title", i18n: "svpChCountry" }), h("span", { class: "mx-list-sub", text: regionName(channel.country) })])));
    if (channel.language) facts.push(fact("languages", h("span", {}, [h("span", { class: "mx-list-title", i18n: "svpChLanguage" }), h("span", { class: "mx-list-sub", text: languageName(channel.language) })])));
    if (channel.followerCount != null) facts.push(fact("users", h("span", { text: plural("svpChFollowers", channel.followerCount) })));
    facts.push(fact("clapperboard", h("span", { text: plural("svpChVideos", Number(channel.publicVideoCount) || 0) })));
    if (channel.contactEmail && (channel.isOwner || channel.contactVisible !== false)) {
      facts.push(h("li", {}, [h("a", { class: "mx-list-item", href: "mailto:" + channel.contactEmail }, [
        h("span", { class: "mx-list-lead", "aria-hidden": "true" }, [ui.icon("mail")]),
        h("span", { class: "mx-list-text" }, [h("span", { class: "mx-list-title", i18n: "svpChContact" }), h("bdi", { class: "mx-list-sub", dir: "ltr", text: channel.contactEmail })]),
      ])]));
    }
    modal.querySelector("[data-about-facts]").replaceChildren(...facts);
    ui.enhance(modal);
    ui.translate(modal);
    controls.openModal(modal);
  }
  on(find("[data-ch-view]"), "click", openAbout);
  on(find("[data-ch-desc-button]"), "click", openAbout);

  on(find("[data-ch-customize]"), "click", () => {
    // Members customize in Studio, which checks their role on the server
    if (channel && !channel.isOwner && channel.canCustomize) {
      location.assign("/supervidplayer/studio/customization?channel=" + encodeURIComponent(channel.id));
      return;
    }
    if (!channel?.isOwner) return;
    const id = channel.id;
    void window.SVPChannelEditor.openCustomize(channel, {
      canEdit: () => !lifecycle.signal.aborted && channel?.isOwner && channel.id === id,
      onSaved: (updated) => {
        if (lifecycle.signal.aborted || channel?.id !== id) return;
        const renamed = updated.username !== channel.username;
        channel = { ...channel, ...updated, publicVideoCount: channel.publicVideoCount };
        if (renamed) history.replaceState(history.state, "", channelPath(channel) + tabQuery(currentTab()));
        loadedPath = location.pathname + location.search;
        render([...feed.children].map((node) => node._svp?.state.post).filter(Boolean));
      },
    });
  });

  // ------------------------------------------------------------- composer
  const types = composer.querySelector("[data-composer-types]");
  const optionList = composer.querySelector("[data-composer-option-list]");
  const optionTemplate = page.querySelector("[data-composer-option-template]");
  const textBox = composer.querySelector("[data-composer-text]");
  let postType = "text";
  // Image posts take up to 20 images; a Poll or Quiz takes one image for its question
  const imageSets = { gallery: [], question: [] };
  const imageLimit = { gallery: 20, question: 1 };
  const imageSet = () => (postType === "image" ? "gallery" : "question");
  let postNote = null;

  function setType(type) {
    postType = type;
    for (const item of types.querySelectorAll("button")) item.setAttribute("aria-pressed", String(item.value === type));
    composer.querySelector("[data-composer-image]").hidden = !["image", "poll", "quiz"].includes(type);
    paintImages();
    composer.querySelector("[data-composer-options]").hidden = !["poll", "quiz"].includes(type);
    composer.querySelector("[data-composer-note]").hidden = type !== "supanote";
    composer.querySelector("[data-composer-quiz-hint]").hidden = type !== "quiz";
    const label = composer.querySelector("[data-composer-label]");
    label.dataset.mxI18n = ["poll", "quiz"].includes(type) ? "svpPostQuestion" : "svpPostPlaceholder";
    ui.translate(label);
    if (["poll", "quiz"].includes(type)) {
      while (optionList.childElementCount < 2) addOption();
      syncOptions();
    }
    requestAnimationFrame(placeSegment);
  }
  // Expressive moves the segmented thumb on clicks; a type set from code moves it here
  function placeSegment() {
    const pressed = types.querySelector(":scope > [aria-pressed='true']");
    const thumb = types.querySelector(":scope > .mx-tabs-indicator");
    if (!pressed || !thumb) return;
    for (const node of [types, thumb]) {
      node.style.setProperty("--mx-x", pressed.offsetLeft + "px");
      node.style.setProperty("--mx-w", pressed.offsetWidth + "px");
    }
  }
  on(types, "mx-change", (event) => setType(event.detail.value));
  on(types, "click", (event) => {
    const item = event.target.closest("button[value]");
    if (item && item.value !== postType) setType(item.value);
  });

  function addOption(value = "") {
    const row = optionTemplate.content.firstElementChild.cloneNode(true);
    row.querySelector("[data-option-input]").value = value;
    row.querySelector("[data-option-remove]").addEventListener("click", () => {
      row.remove();
      syncOptions();
      optionList.querySelector("[data-option-input]")?.focus();
    });
    optionList.append(row);
    ui.enhance(row);
    syncOptions();
    return row;
  }
  // Numbers, labels, and which controls show (quiz: the correct-answer radio; 3+ options: remove)
  function syncOptions() {
    const rows = [...optionList.children];
    rows.forEach((row, index) => {
      const n = number(index + 1);
      row.querySelector("[data-option-label]").textContent = ui.t("svpPostOption", { n });
      const remove = row.querySelector("[data-option-remove]");
      remove.hidden = rows.length <= 2;
      remove.setAttribute("aria-label", ui.t("svpPostRemoveOption", { n }));
      const correct = row.querySelector(".svp-composer-correct");
      correct.hidden = postType !== "quiz";
      correct.querySelector("input").value = String(index);
      correct.querySelector("[data-correct-label]").textContent = ui.t("svpPostMarkCorrect", { n });
    });
    if (postType === "quiz" && rows.length && !optionList.querySelector("input[name=correct]:checked")) rows[0].querySelector("input[name=correct]").checked = true;
  }
  on(composer.querySelector("[data-composer-add-option]"), "click", () => addOption().querySelector("[data-option-input]").focus());

  // Photos are scaled down in the browser first (longest side 2560px, WebP), so 20 of them upload quickly
  async function shrinkImage(file) {
    try {
      const bitmap = await createImageBitmap(file);
      const scale = Math.min(1, 2560 / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      bitmap.close?.();
      const data = canvas.toDataURL("image/webp", 0.86);
      if (data.startsWith("data:image/webp")) return data;
    } catch { /* Fall back to the original file below. */ }
    return readImage(file);
  }
  async function addImages(fileList) {
    const files = [...fileList].filter((file) => ["image/png", "image/jpeg", "image/webp", "image/gif"].includes(file.type));
    if (!files.length) return;
    const set = imageSet();
    const max = imageLimit[set];
    const room = max - imageSets[set].length;
    if (files.length > room) ui.toast(ui.t(max === 1 ? "svpPostOneImage" : "svpPostImagesMax", { max: number(max) }), { type: "warning" });
    const chosen = max === 1 ? files.slice(0, 1) : files.slice(0, Math.max(0, room));
    try {
      const images = await Promise.all(chosen.map(shrinkImage));
      if (max === 1) imageSets[set] = images.slice(0, 1);
      else imageSets[set].push(...images);
      paintImages();
    } catch { ui.toast(ui.t("svpPostUploadFailed"), { type: "error" }); }
  }
  function paintImages() {
    const set = imageSet();
    const list = imageSets[set];
    const max = imageLimit[set];
    const gallery = composer.querySelector("[data-composer-gallery]");
    gallery.hidden = !list.length;
    gallery.classList.toggle("is-single", max === 1);
    gallery.replaceChildren(...list.map((src, index) => {
      const remove = h("button", { type: "button", class: "mx-icon-btn mx-icon-btn-filled mx-icon-btn-sm svp-composer-gallery-remove", "aria-label": ui.t("svpChRemoveImage") }, [ui.icon("x")]);
      remove.addEventListener("click", () => {
        imageSets[set].splice(index, 1);
        paintImages();
        (composer.querySelectorAll(".svp-composer-gallery-remove")[Math.min(index, imageSets[set].length - 1)] || fileInput).focus();
      });
      return h("li", { class: "svp-composer-gallery-item" }, [h("img", { src, alt: "" }), remove]);
    }));
    const drop = composer.querySelector("[data-composer-drop]");
    drop.hidden = list.length >= max;
    fileInput.multiple = max > 1;
    const label = composer.querySelector("[data-composer-drop-label]");
    label.dataset.mxI18n = max > 1 ? "svpPostAddImages" : "svpPostAddImage";
    ui.translate(label);
    composer.querySelector("[data-composer-drop-hint]").textContent = "PNG, JPEG, WebP, GIF" +
      (max > 1 ? " · " + ui.t("svpPostImagesCount", { n: number(list.length), max: number(max) }) : "");
  }
  const fileInput = composer.querySelector("[data-composer-file]");
  on(fileInput, "change", async () => {
    const files = [...fileInput.files];
    fileInput.value = "";
    await addImages(files);
  });
  const drop = composer.querySelector("[data-composer-drop]");
  on(drop, "dragover", (event) => { event.preventDefault(); drop.classList.add("is-dragover"); });
  on(drop, "dragleave", () => drop.classList.remove("is-dragover"));
  on(drop, "drop", async (event) => {
    event.preventDefault();
    drop.classList.remove("is-dragover");
    await addImages(event.dataTransfer?.files || []);
  });

  function paintNote() {
    const preview = composer.querySelector("[data-composer-note-preview]");
    preview.hidden = !postNote;
    composer.querySelector("[data-composer-note] > [data-composer-pick-note]").hidden = Boolean(postNote);
    if (!postNote) return;
    const title = composer.querySelector("[data-composer-note-title]");
    title.textContent = postNote.title;
    title.hidden = !postNote.title;
    composer.querySelector("[data-composer-note-text]").textContent = postNote.text;
  }
  for (const pick of composer.querySelectorAll("[data-composer-pick-note]")) {
    pick.disabled = !window.SVPRender;
    if (pick.disabled) on(document, "svp-render-ready", () => { pick.disabled = false; }, { once: true });
    on(pick, "click", async () => {
      const note = await posts.pickNote();
      if (note && (note.title || note.text)) { postNote = note; paintNote(); }
    });
  }
  on(composer.querySelector("[data-composer-note-remove]"), "click", () => { postNote = null; paintNote(); });

  function resetComposer() {
    composer.reset();
    imageSets.gallery = [];
    imageSets.question = [];
    postNote = null;
    optionList.replaceChildren();
    paintNote();
    setType("text");
  }

  on(composer, "submit", async (event) => {
    event.preventDefault();
    const submit = composer.querySelector("[data-composer-submit]");
    if (submit.disabled) return;
    if (!channel?.isOwner) { ui.toast(ui.t("svpPostUploadFailed"), { type: "error" }); return; }
    const content = textBox.value.trim();
    const body = { channelId: channel.id, type: postType, content, visibility: "public" };
    let complete = true;
    if (postType === "text") complete = Boolean(content);
    else if (postType === "image") {
      const images = imageSets.gallery;
      complete = images.length > 0;
      if (images.length === 1) body.image = images[0];
      else { body.type = "images"; body.images = images; }
    }
    else if (postType === "supanote") { body.note = postNote; complete = Boolean(postNote); }
    else {
      body.options = [...optionList.querySelectorAll("[data-option-input]")].map((input) => input.value.trim());
      if (imageSets.question[0]) body.image = imageSets.question[0];
      complete = body.options.length >= 2 && body.options.every(Boolean);
      if (postType === "quiz") {
        body.correctOption = Number(optionList.querySelector("input[name=correct]:checked")?.value);
        complete &&= Number.isInteger(body.correctOption);
      }
    }
    if (!complete) { ui.toast(ui.t("svpPostIncomplete"), { type: "warning" }); return; }
    submit.disabled = true;
    try {
      const { post } = await request("POST", "/posts", body);
      feed.prepend(posts.card(post, { onRemove: updateEmpty }));
      updateEmpty();
      resetComposer();
      ui.toast(ui.t("svpPostPublished"), { type: "success" });
    } catch {
      ui.toast(ui.t("svpPostUploadFailed"), { type: "error" });
    } finally {
      submit.disabled = false;
    }
  });

  // A repost made from this page lands at the top when it's this channel
  on(document, "svp-post-created", (event) => {
    const post = event.detail?.post;
    if (!post || !channel || post.channelId !== channel.id || [...feed.children].some(item => item._svp?.state.post.id === post.id)) return;
    feed.prepend(posts.card(post, { onRemove: updateEmpty }));
    updateEmpty();
  });
  on(document, "svp-post-deleted", updateEmpty);
  // Following from another page (or tab) as a guest updates the button here
  on(document, "svp-guest-follows-change", () => { if (channel && !signedIn && !channel.isOwner) { channel.following = window.SVPFollows.has(channel.id); renderFollow(); } });

  // ------------------------------------------------------------- language and navigation
  const stopLocale = ui.onLocale(() => {
    if (!page.isConnected) return;
    if (channel) { renderCounts(); syncOptions(); renderVideos(); renderShorts(); }
  });

  // The shell fires this on every visit; reload only when it's a different channel (or a create/compose request)
  on(page, "svp-channel-hidden", () => {
    window.SVPChannelEditor.close();
    modals.forEach(modal => { if (!modal.hidden) controls.closeModal(modal); });
  });
  on(page, "svp-channel-show", (event) => {
    const params = new URLSearchParams(location.search);
    const path = location.pathname + location.search;
    const plain = path.replace(/[?&](create|compose)=1/g, "");
    const creating = params.get("create") === "1";
    const composing = params.get("compose") === "1";
    const sameChannel = Boolean(channel || request$) && (event.detail?.cached && Boolean(channel) || path === loadedPath || plain === aliasPath || location.pathname.replace(/\/$/, "") === canonicalPath);
    if (sameChannel && pendingWork) { const work = pendingWork; pendingWork = null; work(); return; }
    if (sameChannel && channel && (creating || composing)) {
      history.replaceState(history.state, "", channelPath(channel) + (composing && channel.isOwner ? tabQuery("posts") : ""));
      loadedPath = location.pathname + location.search;
      if (creating) window.SVPChannelEditor.openCreate();
      if (composing && channel.isOwner) { selectTab("posts"); requestAnimationFrame(() => textBox.focus()); }
      return;
    }
    // Back on the address this channel was opened from: show its /@username address again
    if (sameChannel && channel && (plain === aliasPath || event.detail?.cached) && location.pathname !== canonicalPath) {
      history.replaceState(history.state, "", canonicalPath + tabQuery(currentTab()) + location.hash);
      loadedPath = location.pathname + location.search;
    }
    if (sameChannel && !params.has("create") && !params.has("compose")) {
      if (channel) {
        selectTab(currentTab(), false);
        scrollToPost();
      }
      return;
    }
    load();
  });
  on(page, "component-loading", () => {
    request$?.abort();
    stopLocale();
    modals.forEach(modal => { if (!modal.hidden) controls.closeModal(modal); });
    lifecycle.abort();
    notifyMenu.remove();
    moreMenu.remove();
  });

  page.setAttribute("data-svp-channel-ready", "");
  if (!page.hasAttribute("data-svp-channel-deferred")) load();
  on(document, "svp-render-ready", () => { if (!lifecycle.signal.aborted) load(); }, { once: true });
})();
