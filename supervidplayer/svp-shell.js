(async () => {
  "use strict";

  const entry = window.SVPEntry;
  await window.SVPPages.ready;
  // Only the renderer fetches and mounts page markup.
  const searchURL = "/supervidplayer/search";
  const outlet = document.querySelector(".svp-body");
  const page = (name) => outlet.querySelector(`:scope > [data-svp-${name}-view]`);
  const home = page("home");
  const search = page("search");
  const settings = page("settings");
  const followers = page("followers");
  const channel = page("channel");
  const watch = page("watch");
  const playlistsView = page("playlists");
  const downloadsView = page("downloads");
  const libraryView = (name) => { const main = page(name); return { main, host: main, file: `components/${name}.html` }; };
  const content = search.querySelector("[data-svp-search-component]");
  const topbar = document.querySelector(".svp-app > .mx-topbar-sticky");
  const sidebar = document.querySelector('[data-svp-startup-component="sidebar"]');
  const mobileNav = document.querySelector("[data-svp-mobile-nav]");
  const views = {
    channel: { main: channel, host: channel, file: "components/channel.html", channel: true },
    watch: { main: watch, host: watch, file: "components/watch.html" },
    home: { main: home, host: home, file: "components/home.html" },
    search: { main: search, host: content, file: "components/search.html" },
    settings: { main: settings, host: settings, file: "components/settings.html" },
    followers: { main: followers, host: followers, file: "components/followers.html" },
    playlists: { main: playlistsView, host: playlistsView, file: "components/playlists.html", perAddress: true },
    downloads: { main: downloadsView, host: downloadsView, file: "components/downloads.html" },
    games: libraryView("games"),
    game: { ...libraryView("game"), perAddress: true },
    shorts: libraryView("shorts"),
    trending: libraryView("trending"),
    history: libraryView("history"),
    clips: libraryView("clips"),
    liked: libraryView("liked"),
    "report-history": libraryView("report-history"),
    // One page for Music, Gaming, Live, Podcasts, Learning and News; another section renders it again
    explore: { main: page("explore"), host: page("explore"), file: "components/explore.html", perAddress: true },
  };
  const addresses = new Map();
  const channelViews = new Set([views.channel]);
  const channelAliases = new Map();
  const progress = window.SVPProgress;
  let visible;
  let requested;
  let finishFirstPage;
  const firstPage = new Promise(resolve => {
    finishFirstPage = () => {
      finishFirstPage = null;
      resolve();
    };
  });
  let scrollOnReveal = false;
  let watchAddress = watch.hasAttribute("data-svp-watch-ready") ? location.search : null;
  let unmounting;
  let startupFallback = outlet.querySelector(":scope > [data-svp-startup-fallback]");
  const ui = window.MunetiosExpressive;
  for (const view of Object.values(views)) {
    view.main.setAttribute("component-base", "/supervidplayer/");
    ui.enhance(view.main);
    ui.translate(view.main);
  }

  // Hidden views are out of the accessibility tree and can't take focus or clicks
  function park(main) {
    main.hidden = true;
    main.inert = true;
  }

  function channelKey(address = new URL(location.href)) {
    const path = address.pathname.replace(/\/$/, "");
    const handle = /^\/supervidplayer\/@([^/]+)$/i.exec(path)?.[1];
    if (handle) return "handle:" + handle.toLowerCase();
    const query = address.searchParams;
    const id = query.get("id") || query.get("key") || path.split("/")[3];
    if (id) return id.startsWith("@") ? "handle:" + id.slice(1).toLowerCase() : "id:" + id;
    const settings = window.SVPSettings;
    const activeId = settings.get().activeChannelId;
    return activeId ? "id:" + activeId : "mine";
  }

  function isOwnChannelAddress(address = new URL(location.href)) {
    return /^\/supervidplayer\/channel\/?$/i.test(address.pathname) &&
      !address.searchParams.get("key") && !address.searchParams.get("id");
  }

  function dropChannel(view) {
    unmount(view, { discard: true });
    view.main.remove();
    channelViews.delete(view);
    for (const [key, cached] of channelAliases) if (cached === view) channelAliases.delete(key);
  }

  function requestChannel(address = new URL(location.href)) {
    const key = channelKey(address);
    const ownAddress = isOwnChannelAddress(address);
    let view = channelAliases.get(key);
    if (!view && ownAddress && requested?.ownAddress && !requested.channelResolved) view = requested;
    if (!view && !views.channel.channelKey && channelViews.has(views.channel)) view = views.channel;
    if (!view) {
      if (channelViews.size >= window.SVPPages.maxInstances) {
        const oldest = [...channelViews].find(item => item !== visible && item !== requested);
        if (oldest) dropChannel(oldest);
      }
      const main = document.createElement("main");
      main.className = channel.className;
      main.setAttribute("data-svp-channel-view", "");
      main.setAttribute("component-base", "/supervidplayer/");
      park(main);
      outlet.append(main);
      view = { main, host: main, file: views.channel.file, channel: true };
      bindView("channel", view);
    }
    view.channelKey ||= key;
    view.ownAddress = ownAddress;
    channelAliases.set(key, view);
    channelViews.delete(view);
    channelViews.add(view);
    return view;
  }

  function parkChannel(view) {
    ui.release(view.main);
    park(view.main);
    view.parkedIds = [...view.main.querySelectorAll("[id]")].map(node => [node, node.id]);
    for (const [node] of view.parkedIds) node.removeAttribute("id");
  }

  function restoreChannel(view) {
    for (const [node, id] of view.parkedIds || []) {
      if (view.main.contains(node)) node.id = id;
    }
    view.parkedIds = null;
  }

  function syncSearchInputs() {
    const query = requested === views.search ? new URLSearchParams(location.search).get("q") || "" : "";
    topbar.querySelectorAll("input[name=q]").forEach((input) => {
      input.value = query;
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  function syncSidebarLinks() {
    const setCurrent = (name, current) => {
      const selector = `[data-svp-${name}-link]`;
      for (const link of [sidebar.querySelector(selector), mobileNav.querySelector(selector)]) {
        if (current) link?.setAttribute("aria-current", "page");
        else link?.removeAttribute("aria-current");
      }
    };
    for (const name of ["home", "settings", "followers", "downloads", "shorts", "trending", "history", "clips", "liked", "report-history"]) {
      setCurrent(name, views[name] === visible);
    }
    const watchLater = visible === views.playlists && new URLSearchParams(location.search).get("list") === "WL";
    setCurrent("playlists", visible === views.playlists && !watchLater);
    setCurrent("watch-later", watchLater);
    setCurrent("channel", visible?.channel && visible.main.hasAttribute("data-svp-own-channel"));
    const section = visible === views.explore ? location.pathname.split("/").filter(Boolean).pop()?.toLowerCase() : null;
    sidebar.querySelectorAll("[data-svp-explore-link]").forEach(link => {
      if (link.dataset.svpExploreLink === section) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    });
    mobileNav.querySelector("[data-svp-library-trigger]").classList.toggle("is-current",
      Boolean(mobileNav.querySelector('.mx-menu [aria-current="page"]')));
  }

  function updateProgress() {
    progress.set("navigation", !requested.channel && !requested.failed && !requested.loaded);
  }

  function unmount(view, { discard = false } = {}) {
    if (!discard && view.loaded && !view.failed) { park(view.main); return; }
    unmounting = view;
    if (view.main !== startupFallback) park(view.main);
    window.SVPPages.unmount(view.host);
    view.loaded = false;
    view.failed = false;
    addresses.delete(view);
    unmounting = null;
  }

  function show(view) {
    if (visible !== view) {
      if (startupFallback) {
        startupFallback.removeAttribute("data-svp-startup-fallback");
        if (startupFallback !== view.main) park(startupFallback);
        startupFallback = null;
      }
      const previous = visible;
      if (previous === views.search) content.dispatchEvent(new Event("svp-search-hidden"));
      if (previous === views.settings) settings.dispatchEvent(new Event("svp-settings-hidden"));
      if (previous === views.followers) followers.dispatchEvent(new Event("svp-followers-hidden"));
      if (previous?.channel) previous.main.dispatchEvent(new Event("svp-channel-hidden"));
      previous?.main.dispatchEvent(new Event("svp-view-hidden"));
      if (previous === views.watch && watch.hasAttribute("data-svp-miniplayer-open")) {
        watch.dispatchEvent(new Event("svp-watch-background"));
        watch.hidden = true;
      } else if (previous?.channel) {
        if (previous.channelResolved) parkChannel(previous);
        else dropChannel(previous);
      } else if (previous) {
        if (previous === views.watch) watch.querySelector("video")?.pause();
        unmount(previous);
      }
      visible = view;
      if (view.channel) restoreChannel(view);
      view.main.hidden = false;
      view.main.inert = false;
      if (!view.main.isConnected) outlet.append(view.main);
      if (view === views.watch) watch.dispatchEvent(new Event("svp-watch-foreground"));
      ui.enhance(view.main);
      ui.translate(view.main);
    }
    syncSidebarLinks();
    finishFirstPage?.();
  }

  function reveal(view, newlyLoaded = false) {
    if (requested !== view || !view.loaded) return;
    const loadFollowers = view === views.followers && (newlyLoaded || visible !== view);
    show(view);
    if (view === views.search && !newlyLoaded) content.dispatchEvent(new Event("svp-search-change"));
    if (loadFollowers) followers.dispatchEvent(new Event("svp-followers-show"));
    if (view.channel) view.main.dispatchEvent(new CustomEvent("svp-channel-show", { detail: { cached: view.channelResolved } }));
    updateProgress();
    if (scrollOnReveal) {
      scrollOnReveal = false;
      window.scrollTo(0, 0);
    }
  }

  function renderRoute(channelView) {
    void window.SVPAccount?.check();
    const previousRequest = requested;
    const route = entry.route();
    entry.syncChannelRoute();
    requested = route === "channel" ? channelView || requestChannel() : Object.hasOwn(views, route) ? views[route] : views.home;
    if (previousRequest && previousRequest !== requested && previousRequest !== visible &&
        !(previousRequest === views.watch && watch.hasAttribute("data-svp-miniplayer-open"))) {
      if (previousRequest.channel) {
        if (!previousRequest.channelResolved && channelViews.has(previousRequest)) dropChannel(previousRequest);
      } else unmount(previousRequest);
    }
    if (requested === views.watch) {
      window.SVPEntry.preloadWatch();
      if (watchAddress !== location.search || !views.watch.loaded) window.SVPWatchLoad.prepare();
      if (requested.loaded) show(requested);
    } else {
      window.SVPWatchLoad?.cancel();
    }
    show(requested);
    syncSearchInputs();
    updateProgress();

    // The watch page reads its video once, so a different video renders it again (still no page reload)
    if (requested === views.watch && requested.host.hasAttribute("data-svp-page-active") && watchAddress !== location.search) {
      watchAddress = location.search;
      progress.set("navigation", true);
      const related = watch.querySelector("[data-watch-related-section]");
      if (related) related.hidden = true;
      window.SVPPages.render(watch);
    } else if (requested.perAddress && requested.host.hasAttribute("data-svp-page-active") && addresses.get(requested) !== location.pathname + location.search) {
      addresses.set(requested, location.pathname + location.search);
      progress.set("navigation", true);
      window.SVPPages.render(requested.host);
    } else if (requested.loaded) {
      reveal(requested);
    } else if (!requested.host.hasAttribute("data-svp-page-active")) {
      requested.host.setAttribute("data-svp-page-active", requested.file);
      window.SVPPages.mount(requested.host);
    } else if (requested.failed) {
      window.SVPPages.render(requested.host);
    }
  }

  function commitRoute(url, channelView) {
    if (location.pathname + location.search + location.hash !== url) history.pushState(null, "", url);
    scrollOnReveal = true;
    renderRoute(channelView);
  }

  function navigate(url) {
    const address = new URL(url, location.href);
    if (address.origin !== location.origin || !appRoute.test(address.pathname)) return;
    if (location.pathname + location.search + location.hash === address.pathname + address.search + address.hash && requested && !requested.failed) return;
    commitRoute(address.pathname + address.search + address.hash);
  }

  topbar.addEventListener("component-rendered", syncSearchInputs);
  sidebar.addEventListener("component-rendered", syncSidebarLinks);
  for (const host of [topbar, sidebar]) {
    for (const [type, active] of [["component-loading", true], ["component-rendered", false], ["component-error", false]]) {
      host.addEventListener(type, (event) => {
        if (event.target === host) progress.set(host, active);
      });
    }
  }
  function bindView(name, view) {
    const readyAttribute = `data-svp-${name}-ready`;
    view.loaded = view.host.hasAttribute(readyAttribute) || name === "home" && view.host.hasAttribute("data-svp-home-initialized");
    if (view.loaded) void window.SVPPages.mount(view.host);
    if (view.channel) {
      const registerChannel = () => {
        const { svpChannelId: id, svpChannelHandle: username } = view.main.dataset;
        if (!id || !username) return;
        const handle = "handle:" + username.toLowerCase();
        if (view.handle && view.handle !== handle && channelAliases.get(view.handle) === view) channelAliases.delete(view.handle);
        view.handle = handle;
        view.channelResolved = true;
        channelAliases.set("id:" + id, view);
        channelAliases.set(handle, view);
      };
      view.main.addEventListener("svp-channel-resolved", registerChannel);
      registerChannel();
    }
    view.host.addEventListener("component-loading", (event) => {
      if (event.target !== view.host || view === unmounting) return;
      if (view === views.watch) watchAddress = location.search;
      if (view.perAddress) addresses.set(view, location.pathname + location.search);
      view.loaded = false;
      view.failed = false;
      view.host.removeAttribute(readyAttribute);
      if (view === requested) updateProgress();
    });
    view.host.addEventListener("component-error", (event) => {
      if (event.target !== view.host) return;
      view.failed = true;
      if (view === requested) {
        if (!visible) show(view);
        updateProgress();
        finishFirstPage?.();
      }
    });
    view.host.addEventListener("component-rendered", (event) => {
      if (event.target !== view.host) return;
      view.loaded = view === views.home ? view.host.hasAttribute("data-svp-home-initialized") : view.host.hasAttribute(readyAttribute);
      view.failed = !view.loaded;
      if (view.loaded) view.main.removeAttribute("data-svp-startup-fallback");
      if (view === requested) {
        if (view.failed) {
          if (!visible) show(view);
          finishFirstPage?.();
        }
        updateProgress();
      }
      reveal(view, true);
    });
  }
  for (const [name, view] of Object.entries(views)) bindView(name, view);
  document.addEventListener("svp-channels-change", (event) => {
    const view = event.detail?.removedId && channelAliases.get("id:" + event.detail.removedId);
    if (view && view !== visible && view !== requested) dropChannel(view);
  });
  watch.addEventListener("svp-watch-miniplayer-closed", () => {
    if (visible !== views.watch) unmount(views.watch);
  });

  topbar.addEventListener("submit", (event) => {
    if (!event.target.matches("form.svp-search, form#svpSearchBar")) return;
    event.preventDefault();
    const query = event.target.elements.q.value.trim();
    if (!query) return;
    if (event.target.id === "svpSearchBar") {
      window.MunetiosExpressive.closeSearchBar();
      topbar.querySelector('[data-mx-search-open="svpSearchBar"]')?.focus();
    }
    const params = new URLSearchParams({ q: query });
    if (visible === views.search && new URLSearchParams(location.search).get("inside") === "1") params.set("inside", "1");
    // Ask (svp-search-ask.js): the same search, with the moments that answer the question on top
    if (event.target.dataset.svpAsk === "1") params.set("ask", "1");
    navigate(searchURL + "?" + params);
  });

  // Every SuperVidPlayer page link opens in place, so the app never reloads
  const appRoute = /^\/supervidplayer\/(?:home|search|settings|followers|watch|playlists|playlist|downloads|shorts|trending|leaderboard|history|clips|liked|report-history|music|gaming|games|game\/[^/]+|live|podcasts|learning|news|channel(?:\/[^/]+)?|@[^/]+)\/?$/i;
  document.addEventListener("click", (event) => {
    if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    const link = event.target.closest("a[href]");
    if (!link || link.target && link.target !== "_self" || link.hasAttribute("download") || link.origin !== location.origin || !appRoute.test(link.pathname)) return;
    event.preventDefault();
    navigate(link.pathname + link.search + link.hash);
  });
  window.SVPShell = Object.freeze({ navigate, syncSidebar: syncSidebarLinks });

  function preloadAll() {
    ui.preloadIcons(document, ["arrow-down", "arrow-left", "arrow-right", "bell", "bookmark", "captions", "check", "chevron-down", "chevron-left", "chevron-right", "circle-alert", "circle-check", "cloud-upload", "download", "ellipsis", "external-link", "flag", "heart", "list-plus", "lock", "maximize", "message-square", "mic", "notebook-pen", "pause", "play", "plus", "refresh-cw", "settings", "share-2", "square-user", "thumbs-down", "thumbs-up", "trash-2", "volume-2", "volume-x", "x"]);
  }
  window.addEventListener("popstate", () => {
    scrollOnReveal = false;
    renderRoute();
  });
  const pendingRoute = entry.takePendingRoute();
  if (pendingRoute) navigate(pendingRoute);
  else renderRoute();
  progress.set("startup", false);
  Promise.resolve(entry.iconsReady).then(preloadAll);
  await firstPage;
  await entry.loadChrome();
})();
