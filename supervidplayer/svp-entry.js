(() => {
  "use strict";

  const base = "/supervidplayer/";
  const stageTimes = { pages: 51000, topbar: 71000, sidebar: 213000, icons: 213000 };
  const delayOverride = new AbortController();
  const root = document.documentElement;
  let rendererFailed = false;
  window.addEventListener("error", event => {
    if (event.target instanceof HTMLScriptElement && /\/svp-render\.js(?:\?|$)/.test(event.target.src)) rendererFailed = true;
  }, true);
  const delayed = /notcomeone/i.test(navigator.userAgent);
  if (delayed) { root.setAttribute("data-svp-chrome-pending", ""); root.setAttribute("data-svp-timed-startup", ""); }
  root.setAttribute("data-svp-delay-icons", "");
  root.setAttribute("data-svp-before-render", "");
  // The sidebar slot stays empty until sidebar.html loads; it keeps the collapsed width so nothing jumps
  try { if (localStorage.getItem("mx-sidebar-collapsed:svpSidebar") === "1") root.setAttribute("data-svp-sidebar-collapsed", ""); } catch { /* optional */ }

  // Theme: SuperVidPlayer's own Theme setting decides light or dark. The last one used (svp-theme) is applied here,
  // before the first paint, so Dark doesn't start light while settings load. Munetios UI v4 also sets data-mu-theme
  // (from its own preference, and again when the system switches between light and dark); while SuperVidPlayer has
  // a theme, any other value is put back. svp-settings-state.js calls SVPTheme.apply once settings are known.
  {
    const systemLight = matchMedia("(prefers-color-scheme: light)");
    const resolve = (preference, custom) => preference === "dark" || preference === "light" ? preference
      : preference === "custom" && (custom === "dark" || custom === "light") ? custom : systemLight.matches ? "light" : "dark";
    let cached = null;
    try { cached = JSON.parse(localStorage.getItem("svp-theme")); } catch { /* optional */ }
    const theme = { value: null, cached: Boolean(cached?.preference) };
    theme.apply = (preference, custom, remember = false) => {
      theme.value = resolve(preference, custom);
      if (root.getAttribute("data-mu-theme") !== theme.value) root.setAttribute("data-mu-theme", theme.value);
      if (remember) {
        try { localStorage.setItem("svp-theme", JSON.stringify({ preference, custom: preference === "custom" ? theme.value : undefined })); } catch { /* optional */ }
      }
      return theme.value;
    };
    if (theme.cached) theme.apply(cached.preference, cached.custom);
    new MutationObserver(() => {
      if (theme.value && root.getAttribute("data-mu-theme") !== theme.value) root.setAttribute("data-mu-theme", theme.value);
    }).observe(root, { attributes: true, attributeFilter: ["data-mu-theme"] });
    window.SVPTheme = theme;
  }
  if (delayed) window.addEventListener("keydown", skipDelay, true);

  function skipDelay(event) {
    if (!event.ctrlKey || !event.altKey || !event.shiftKey || event.metaKey || event.repeat) return;
    if (event.code !== "KeyT" && event.key?.toLowerCase() !== "t") return;
    event.preventDefault();
    event.stopImmediatePropagation();
    window.removeEventListener("keydown", skipDelay, true);
    delayOverride.abort();
  }

  function waitForStage(stage) {
    const remaining = stageTimes[stage] - performance.now();
    if (!delayed || delayOverride.signal.aborted || remaining <= 0) return;
    return new Promise(resolve => {
      const timer = setTimeout(finish, Math.ceil(remaining));
      delayOverride.signal.addEventListener("abort", finish, { once: true });

      function finish() {
        clearTimeout(timer);
        delayOverride.signal.removeEventListener("abort", finish);
        resolve();
      }
    });
  }

  const pagesReady = delayed ? waitForStage("pages") : undefined;
  const iconsReady = Promise.resolve(waitForStage("icons")).then(() => {
    root.removeAttribute("data-svp-delay-icons");
    const template = document.querySelector('[data-svp-icon-preloads]');
    if (template) document.head.append(template.content.cloneNode(true));
    document.dispatchEvent(new Event("svp-icons-ready"));
  });
  let markChromeReady;
  const chromeReady = new Promise(resolve => { markChromeReady = resolve; });

  async function loadChrome() {
    const topbar = document.querySelector('[data-svp-startup-component="topbar"]');
    const sidebar = document.querySelector('[data-svp-startup-component="sidebar"]');
    let sidebarReady = false;
    function syncLogo() {
      const logo = topbar.querySelector("[data-svp-home-link]");
      if (!logo) return;
      if (sidebarReady) {
        logo.setAttribute("href", base + "home");
        logo.removeAttribute("aria-disabled");
      } else {
        logo.removeAttribute("href");
        logo.setAttribute("aria-disabled", "true");
      }
    }
    topbar.addEventListener("component-rendered", syncLogo);
    for (const type of ["component-loading", "component-rendered", "component-error"]) {
      sidebar.addEventListener(type, event => {
        if (event.target !== sidebar) return;
        sidebarReady = type === "component-rendered" && Boolean(sidebar.querySelector("#svpSidebar"));
        syncLogo();
      });
    }

    const hosts = { topbar, sidebar };
    for (const stage of ["topbar", "sidebar"]) {
      await waitForStage(stage);
      const host = hosts[stage];
      if (window.SVPPages) {
        host.setAttribute("data-svp-page-active", `components/${stage}.html`);
        await window.SVPPages.mount(host);
        if (stage === "topbar") root.removeAttribute("data-svp-chrome-pending");
      }
    }
    markChromeReady();
    await waitForStage("icons");
    root.removeAttribute("data-svp-delay-icons");
    window.removeEventListener("keydown", skipDelay, true);
  }

  const preloaded = new Set();
  function preload(file, as) {
    if (!window.SVPRender) return;
    if (preloaded.has(file)) return;
    preloaded.add(file);
    const link = document.createElement("link");
    link.rel = "preload";
    link.as = as;
    link.href = base + file;
    document.head.append(link);
  }

  const EXPLORE = ["music", "gaming", "live", "podcasts", "learning", "news"];
  function route(pathname = location.pathname) {
    if (/^\/supervidplayer\/(?:@[^/]+|channel\/[^/]+)\/?$/i.test(pathname)) return "channel";
    if (/^\/supervidplayer\/game\/[^/]+\/?$/i.test(pathname)) return "game";
    const segment = /^\/supervidplayer\/([^/]+)\/?$/i.exec(pathname)?.[1].toLowerCase();
    // Music, Gaming, Live, Podcasts, Learning and News are sections of one page (components/explore.html)
    if (EXPLORE.includes(segment)) return "explore";
    // Leaderboard is the Trending page under its new name; /trending still works for older links
    if (segment === "leaderboard") return "trending";
    return segment === "playlist" ? "playlists" : segment || "home";
  }

  function pageTemplate(url) {
    if (url.origin !== location.origin || url.search) return null;
    const match = /^\/supervidplayer\/components\/([a-z-]+)\.html$/.exec(url.pathname);
    return match ? document.getElementById("svp-page-template-" + match[1]) : null;
  }

  function preloadWatch() {
    for (const file of ["svp-player.js", "svp-captions.js", "svp-watch-load.js", "svp-watch.js", "svp-comments.js", "svp-live-chat.js", "svp-caption-style.js"]) {
      preload(file, "script");
    }
    preload("svp-video.css", "style");
  }

  function preloadChannel() {
    preload("svp-channel.js", "script");
    preload("svp-channel.css", "style");
  }

  let earlyFeed;
  function prepareHome(signal) {
    const query = new URLSearchParams();
    window.SVPPreferences.apply(query);
    window.SVPVideos.excludedParams(query);
    const controller = new AbortController();
    const cancel = () => controller.abort();
    signal.addEventListener("abort", cancel, { once: true });
    const response = fetch("/api/supervidplayer/home?" + query, { signal: controller.signal });
    response.catch(() => {});
    earlyFeed = { query: String(query), controller, response, release: () => signal.removeEventListener("abort", cancel) };
  }

  function takeHome(query, signal) {
    const request = earlyFeed;
    earlyFeed = null;
    if (!request) return;
    request.release();
    if (request.query !== String(query) || request.controller.signal.aborted) {
      request.controller.abort();
      return;
    }
    const abort = () => request.controller.abort();
    if (signal.aborted) abort();
    else signal.addEventListener("abort", abort, { once: true });
    return request.response;
  }

  const startupRoutes = new Set(["watch", "channel"]);
  function syncChannelRoute() {
    root.toggleAttribute("data-svp-channel-route", route() === "channel");
    const section = location.pathname.split("/").filter(Boolean).pop()?.toLowerCase();
    const title = document.querySelector("[data-svp-explore-title]");
    if (title && EXPLORE.includes(section)) {
      title.dataset.mxI18n = section;
      title.textContent = window.MunetiosExpressive?.t(section) || section[0].toUpperCase() + section.slice(1);
    }
  }
  function setLanguage(code) {
    const ui = window.MunetiosExpressive;
    if (!ui.setLocale(code, { reload: true })) ui.toast(ui.t("couldNotLoad"), { type: "error" });
  }
  function mountFallback() {
    const name = route();
    syncChannelRoute();
    const view = document.querySelector(`.svp-body > [data-svp-${CSS.escape(name)}-view]`);
    const fallback = view || document.querySelector("[data-svp-route-fallback]");
    fallback.hidden = false;
    fallback.inert = false;
    fallback.setAttribute("data-svp-startup-fallback", "");
  }

  // Channel has its own startup path. Other routes keep the latest request for the shell.
  const appRoute = /^\/supervidplayer\/(?:home|search|settings|followers|watch|playlists|playlist|downloads|shorts|trending|leaderboard|history|clips|liked|report-history|music|gaming|games|game\/[^/]+|live|podcasts|learning|news|channel(?:\/[^/]+)?|@[^/]+)?\/?$/i;
  let pendingRoute = null;
  function queueRoute(url) {
    if (pendingRoute && pendingRoute !== url) window.dispatchEvent(new Event("svp-cancel-channel-early"));
    pendingRoute = url;
    const address = new URL(url, location.href);
    const name = route(address.pathname);
    const view = document.querySelector(`.svp-body > [data-svp-${CSS.escape(name)}-view]`);
    if (!view) return;
    for (const page of document.querySelectorAll(".svp-body > main")) {
      page.hidden = page !== view;
      page.inert = page !== view;
      page.removeAttribute("data-svp-startup-fallback");
    }
    view.setAttribute("data-svp-startup-fallback", "");
    if (location.pathname + location.search + location.hash !== url) history.pushState(null, "", url);
    syncChannelRoute();
  }
  function openChannel(url) {
    if (window.SVPShell) { window.SVPShell.navigate(url); return; }
    if (pendingRoute === url) return;
    queueRoute(url);
    preloadChannel();
    window.dispatchEvent(new CustomEvent("svp-open-channel-early", { detail: url }));
  }
  function commitEarlyChannel(url) {
    if (pendingRoute !== url) return false;
    pendingRoute = null;
    if (location.pathname + location.search + location.hash !== url) history.pushState(null, "", url);
    syncChannelRoute();
    return true;
  }
  function cancelEarlyChannel(url) {
    if (pendingRoute === url) pendingRoute = null;
  }
  function waitForShell(event) {
    if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    const link = event.target.closest?.("a[href]");
    if (!link || link.origin !== location.origin || link.hasAttribute("download") || (link.target && link.target !== "_self")) return;
    if (!appRoute.test(link.pathname)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (route(link.pathname) === "channel") {
      openChannel(link.pathname + link.search + link.hash);
      return;
    }
    queueRoute(link.pathname + link.search + link.hash);
  }
  function waitForSearch(event) {
    const form = event.target;
    if (!form.matches?.("form.svp-search, form#svpSearchBar")) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const query = form.elements.q?.value.trim();
    if (!query) return;
    if (form.id === "svpSearchBar") window.MunetiosExpressive?.closeSearchBar?.();
    queueRoute("/supervidplayer/search?" + new URLSearchParams({ q: query }));
  }
  document.addEventListener("click", waitForShell, true);
  document.addEventListener("submit", waitForSearch, true);

  function takePendingRoute() {
    document.removeEventListener("click", waitForShell, true);
    document.removeEventListener("submit", waitForSearch, true);
    const url = pendingRoute;
    pendingRoute = null;
    window.dispatchEvent(new Event("svp-cancel-channel-early"));
    return url;
  }
  window.SVPEntry = Object.freeze({
    allowOverlay: (kind, target) => Boolean(window.SVPRender) || (kind === "modal" && (route() === "settings" || target?.id === "svpCaptionStyle")),
    route, pageTemplate, preloadWatch, preloadChannel, prepareHome, takeHome, mountFallback, startupRoutes, pagesReady, iconsReady, delayed, chromeReady, loadChrome, takePendingRoute, openChannel, commitEarlyChannel, cancelEarlyChannel, syncChannelRoute, setLanguage,
    get pendingRoute() { return pendingRoute; },
    get rendererFailed() { return rendererFailed; },
  });

  const url = new URL(location.href);
  const rootPath = /^\/supervidplayer(?:\/index\.html|\/)?$/i.test(url.pathname);
  if (rootPath && ["#watch", "#channel"].includes(url.hash)) {
    url.pathname = "/supervidplayer/" + url.hash.slice(1);
    url.hash = "";
    history.replaceState(history.state, "", url);
  }
  syncChannelRoute();
  preloadChannel();
  if (/^\/supervidplayer\/watch\/?$/i.test(url.pathname)) {
    preloadWatch();
    return;
  }
  if (route() === "channel") {
    return;
  }
  const home = rootPath || /^\/supervidplayer\/home\/?$/i.test(url.pathname);
  const legacyFollowers = home && url.hash === "#followers";
  const followers = legacyFollowers || /^\/supervidplayer\/followers\/?$/i.test(url.pathname);
  const legacySettings = rootPath && (url.hash === "#settings" || url.searchParams.get("view") === "settings");
  const settings = legacySettings || /^\/supervidplayer\/settings\/?$/i.test(url.pathname);
  if (!followers && !settings && !home) return;

  url.pathname = followers ? "/supervidplayer/followers" : settings ? "/supervidplayer/settings" : "/supervidplayer/home";
  if (legacyFollowers) url.hash = "";
  else if (legacySettings) {
    if (url.hash === "#settings") url.hash = "";
    if (url.searchParams.get("view") === "settings") url.searchParams.delete("view");
  }
  if (location.href !== url.href) history.replaceState(history.state, "", url);
  if (home && !settings && !followers) preload("svp-home.js", "script");
  if (!settings || followers) return;

  preload("svp-settings.js", "script");
  preload("svp-settings.css", "style");
})();
