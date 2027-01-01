/*!
 * New SuperVidPlayer pages: which one the address is for, their addresses, and the watch page's start.
 *
 *   /              Home (also ?tab= and ?feed=)
 *   /search?q=     search results
 *   /watch?v=      a video (and &t= for where it starts, &end= for where it stops, or &offline=1 for its download)
 *   /channel?c=    a channel: @username, or its id (also &tab=, and see svp-channel.js)
 *   /profile       who's using it, and their library (see svp-profile.js)
 *   /settings      Settings (also ?section=, and see svp-preferences.js)
 *   /help          Help (also ?topic= and ?article=, and see svp-help.js)
 *   /report-history  what someone reported (also ?status=, ?type= and ?q=, and see svp-reports.js)
 *   /guidelines    the Community Guidelines (also ?rule=, see svp-guidelines.js)
 *   /your-channel  someone's own channel, to look after (also ?channel= and ?show=, and see svp-yours.js)
 *   /studio        SuperVidPlayer Studio, with its own top bar and sidebar (also /studio/<section>, ?id= and ?at=, see studio-app/core.js)
 *   /signin        Sign in (also ?continue=, ?add=1 and ?forgot=1, and see svp-signin.js)
 *   /signup        Create account (the same page)
 *   /account       Account settings (also ?section=, and see svp-account.js)
 *   /embed/?v=     the player for other websites, a page of its own (see svp-embed.js). Links in it open a new tab.
 *   /shorts        Shorts (also &v= for the one to start with, and ?tab=following)
 *   /explore       Explore (also ?topic=, and see svp-explore.js)
 *   /followers     Followers: what followed channels shared (also ?show= and ?channel=, and see svp-followers.js)
 *   /history       History: what someone watched and searched for (also ?show= and ?q=, and see svp-history.js)
 *   /playlists     Playlists, or one of them (?list=, and see svp-playlists.js)
 *   /downloads     Downloads: videos saved in this browser (also ?show=, ?list= and ?q=, and see svp-downloads.js)
 *   /clips         Clips someone made (also ?show= and ?q=, and see svp-clips.js)
 *   /liked         Liked and disliked videos (also ?show=disliked, ?type= and ?q=, and see svp-liked.js)
 *   /watch-later   Watch later (also ?show=, ?length= and ?q=, and see svp-later.js)
 *
 * They're under the folder this file is in. Links with just ?v= or ?q= still work and turn into the addresses above.
 * <html data-svp-page> says which page shows, so the watch page's player and tabs, and Home's skeleton, don't need
 * bootstrap.js. If bootstrap.js doesn't load, the search results and channels start from here too. It adds everything else.
 * watch/, search/, channel/, shorts/, explore/, followers/, history/, playlists/, watch-later/, downloads/, clips/, liked/, your-channel/, profile/, settings/, help/, report-history/, guidelines/, signin/, signup/, account/, studio/ and its sections have copies of index.html, so those addresses open on any host: after changing index.html, run
 * node scripts/sync-supervidplayer-new-pages.cjs
 */
(() => {
  "use strict";
  const base = new URL("./", document.currentScript.src).pathname;
  const script = new URL("svp-watch.js", document.currentScript.src).href;
  // Pages that can start without bootstrap.js: their files, and their heading if they can't load
  const alone = Object.fromEntries([["search", "results", "svpSearchResults"], ["channel", "channel", "svpClipsChannel"]].map(([name, file, heading]) => [name, {
    file, heading, html: new URL(`components/${file}.html`, document.currentScript.src).href, script: new URL(`svp-${file}.js`, document.currentScript.src).href,
  }]));
  const params = () => new URLSearchParams(location.search);
  const folder = () => (location.pathname.startsWith(base) ? location.pathname.slice(base.length).replace(/\/$/, "") : "");

  const NAMES = ["watch", "search", "channel", "shorts", "explore", "followers", "history", "playlists", "watch-later", "downloads", "clips", "liked", "your-channel", "profile", "settings", "help", "report-history", "guidelines", "signin", "signup", "account"];
  /** "watch", "search", "channel", "shorts", "explore", "followers", "history", "playlists", "later", "downloads", "clips", "liked", "yours", "profile", "settings", "help", "reports", "guidelines", "signin", "account", "studio", or "home". */
  function page() {
    const name = folder();
    if (name === "embed") return "embed";
    if (name === "watch-later") return "later";
    if (name === "your-channel") return "yours";
    if (name === "report-history") return "reports";
    if (name === "signup") return "signin";
    if (name === "studio" || name.startsWith("studio/")) return "studio";
    if (["shorts", "explore", "followers", "history", "playlists", "downloads", "clips", "liked", "profile", "settings", "help", "guidelines", "signin", "account"].includes(name)) return name;
    if (name === "watch" && params().get("v")) return "watch";
    if (name === "channel" && params().get("c")?.trim()) return "channel";
    return name === "search" && params().get("q")?.trim() ? "search" : "home";
  }
  const address = (name, values) => {
    const query = new URLSearchParams(values).toString().replaceAll("%40", "@");
    return `${base}${name}${query && "?"}${query}`;
  };
  const isStudio = (path) => /^studio(\/|$)/.test(path.startsWith(base) ? path.slice(base.length) : "");
  /** What a page was opened from: "explore", "channel", "watch"… A game's page (in Explore) keeps what it was opened from while
      someone uses its tabs. It stays with the page in the browser's history, so Back and reloading don't lose it. */
  const openedFrom = () => history.state?.svpFrom || "";
  const leaving = () => (page() === "explore" && params().get("topic") === "game" ? openedFrom() : page());
  /* NotComeOne waits 30 seconds before another page opens. What's there stays until then, and choosing something else starts
     over. Tabs and filters of the same page don't wait, and neither does Studio, where someone could still be changing something. */
  const slow = /notcomeone/i.test(navigator.userAgent);
  const WAIT = 30;
  let waiting = null;
  const elsewhere = (link) => {
    const to = new URL(link, location.href), now = params();
    return to.pathname !== location.pathname || ["v", "c", "q", "list", "game"].some((name) => (to.searchParams.get(name) || "") !== (now.get(name) || ""));
  };
  function stopWaiting() {
    if (!waiting) return;
    clearTimeout(waiting.timer);
    waiting.bar.remove();
    waiting = null;
  }
  function wait(link) {
    const ui = window.MunetiosExpressive, top = scrollY;
    queueMicrotask(() => scrollTo({ top, behavior: "instant" })); // whoever asked goes to the top of the new page, which isn't here yet
    const text = ui.t("svpNavWait", { n: new Intl.NumberFormat(ui.locale).format(WAIT) });
    const bar = document.createElement("div");
    bar.className = "svp-nav-wait";
    bar.setAttribute("role", "progressbar");
    bar.setAttribute("aria-label", text);
    document.body.append(bar);
    ui.toast(text, { icon: "hourglass" });
    waiting = { bar, timer: setTimeout(() => {
      stopWaiting();
      arrive(link);
      scrollTo({ top: 0, behavior: "instant" });
    }, WAIT * 1000) };
  }
  addEventListener("popstate", stopWaiting);

  /** Goes to an address without loading the site again, except to Studio and back from it: Studio is a page of its own. */
  function go(link) {
    if (page() === "embed") return void window.open(link, "_blank", "noopener");
    stopWaiting();
    if (isStudio(new URL(link, location.href).pathname) !== (page() === "studio")) return location.assign(link);
    if (slow && page() !== "studio" && elsewhere(link)) return wait(link);
    arrive(link);
  }
  function arrive(link) {
    if (link !== location.pathname + location.search) history.pushState({ svpFrom: leaving() }, "", link);
    document.dispatchEvent(new Event("svp-route-change"));
  }

  /* Sign in, Create account and Account settings open in place from every link to them, and so do the links on those pages.
     Capturing, so a menu that closes when something in it is chosen can't take the link away first. */
  addEventListener("click", (event) => {
    const link = event.target.closest?.("a[href]");
    if (!link || event.button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || link.target && link.target !== "_self" || link.hasAttribute("download") || link.closest("[data-svp-page-link], [data-svp-side-link], [data-svp-own-link]")) return;
    const to = new URL(link.href, location.href);
    if (to.origin !== location.origin || !to.pathname.startsWith(base)) return;
    if (!/^(signin|signup|account)\/?$/.test(to.pathname.slice(base.length)) && !link.closest(".svp-acc, .svp-account")) return;
    event.preventDefault();
    // After what the page itself does with the click, like giving the link its newest address
    setTimeout(() => {
      if (link.closest(".svp-layer")) document.dispatchEvent(new Event("svp-link-chosen"));
      const to = new URL(link.href, location.href);
      const dialog = link.closest(".mu-modal");
      if (dialog) window.MunetiosUI?.closeModal(dialog);
      go(to.pathname + to.search + to.hash);
      scrollTo({ top: 0, behavior: "instant" });
    });
  }, true);

  /** Goes to Home, or to the top of it. */
  function goHome() {
    const already = page() === "home" && !location.search && !location.hash;
    if (!already) go(address("", {}));
    scrollTo({ top: 0, behavior: already && !window.SVPSettings.calm() ? "smooth" : "instant" });
  }

  /* What's on screen never depends on the connection: only a page (or a part of one) that couldn't load the first time says
     so, and everything on it that doesn't need the server stays. So testError() and going offline change nothing by
     themselves, and what failed tries again when requests work again: its Retry button has data-svp-retry. */
  const failing = () => /^(?:true|signedOut)$/.test((window.simulateErrors ?? window.testError)?.mode || "");
  /** Does the server answer? */
  async function reachable() {
    if (failing() || navigator.onLine === false) return false;
    try { return (await fetch("/api/supervidplayer/status", { cache: "no-store", signal: AbortSignal.timeout(10000) })).status < 500; } catch { return false; }
  }
  /** Loads a page again after Refresh. What's there stays when the server can't be reached. */
  async function refresh(act, loaded = true) {
    if (loaded && !(await reachable())) {
      const ui = window.MunetiosExpressive;
      return void ui.toast(ui.t("svpCheckConnection"), { type: "error" });
    }
    act();
  }
  async function recover() {
    if (failing()) return;
    await window.SVPSettings.refresh();
    for (const button of document.querySelectorAll("[data-svp-retry]")) if (button.isConnected && !button.disabled && button.checkVisibility()) button.click();
  }
  addEventListener("munetios-test-error-change", () => void recover());
  addEventListener("online", () => void recover());

  /** Without a connection, a page that couldn't load says so and leads to the downloads, which still play. `box` has a heading,
      a paragraph and its Retry button, which svp-pages.js presses when the connection is back. */
  function offline(box) {
    if (navigator.onLine !== false || box.querySelector(".svp-offline-actions")) return box;
    const ui = window.MunetiosExpressive;
    box.querySelector(".mx-shape")?.replaceChildren(ui.icon("wifi-off"));
    box.querySelector("h2, h3").textContent = ui.t("svpDlOfflineTitle");
    const text = box.querySelector("p");
    if (text) { text.removeAttribute("data-mx-i18n"); text.textContent = ui.t("svpDlOfflineBody"); }
    const link = document.createElement("a");
    link.className = "mx-btn mx-btn-filled";
    link.href = address("downloads", {});
    const words = document.createElement("span");
    words.textContent = ui.t("downloads");
    link.append(ui.icon("download"), words);
    link.addEventListener("click", (event) => {
      if (event.button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || page() === "studio") return;
      event.preventDefault();
      go(link.getAttribute("href"));
      scrollTo({ top: 0, behavior: "instant" });
    });
    const actions = document.createElement("div");
    actions.className = "svp-offline-actions";
    const retry = box.querySelector("button");
    retry?.replaceWith(actions);
    retry?.classList.remove("mx-btn-filled");
    actions.append(link, ...(retry ? [retry] : []));
    if (!retry) box.append(actions);
    return box;
  }
  /** What a page that can't load shows in its place. `retry` gets the button, `key` says what couldn't load. */
  function failed(host, retry, key = "svpPageFailed") {
    const ui = window.MunetiosExpressive;
    const box = document.createElement("div");
    box.className = "mx-empty svp-page-error";
    box.setAttribute("role", "alert");
    box.innerHTML =
      '<span class="mx-shape mx-shape-cookie" aria-hidden="true"><icon name="cloud-off"></icon></span>' +
      '<h2></h2><p data-mx-i18n="svpCheckConnection"></p>' +
      '<button type="button" class="mx-btn mx-btn-filled" data-svp-retry><icon name="refresh-cw"></icon><span data-mx-i18n="svpRetry"></span></button>';
    const button = box.querySelector("button");
    button.addEventListener("click", () => retry(button));
    ui.translate(box);
    box.querySelector("h2").textContent = ui.t(key).replace(/[.。।]$/, "");
    offline(box);
    host.replaceChildren(box);
    ui.enhance(host);
  }

  /* The watch page starts by itself */
  let started = false;
  let source = script;
  async function startWatch() {
    if (started || page() !== "watch" || document.readyState === "loading") return;
    started = true;
    const host = document.getElementById("svpWatch");
    try {
      const { default: setup } = await import(source);
      host.querySelector('[data-part="side"]').hidden = false;
      setup(host);
    } catch (error) {
      console.error("SuperVidPlayer could not load the watch page", error);
      started = false;
      source = `${script}?retry=${Date.now()}`; // some browsers remember a failed file
      host.querySelector('[data-part="side"]').hidden = true; // its tabs need the file too
      const ui = window.MunetiosExpressive;
      const box = document.createElement("div");
      box.className = "svp-player is-covered";
      box.innerHTML =
        '<div class="svp-player-cover" data-kind="error"><div class="svp-cover-box" role="alert"><span class="mx-shape mx-shape-cookie" aria-hidden="true"><icon name="cloud-off"></icon></span>' +
        '<h2 data-mx-i18n="playerFailed"></h2><p data-mx-i18n="svpCheckConnection"></p><div class="svp-cover-actions">' +
        '<button type="button" class="mx-btn mx-btn-filled" data-svp-retry><icon name="refresh-cw"></icon><span data-mx-i18n="svpRetry"></span></button></div></div></div>';
      ui.translate(box);
      const button = box.querySelector("button");
      button.addEventListener("click", () => { button.disabled = true; void startWatch(); });
      const stage = host.querySelector('[data-part="stage"]');
      stage.replaceChildren(box);
      ui.enhance(stage);
    }
  }

  /* The search results and channels, when bootstrap.js didn't load or takes long. They only need the server to answer. */
  const bootstrapped = () => document.documentElement.hasAttribute("data-svp-bootstrap");
  let waited = false; // bootstrap.js had its chance
  function startAlone() {
    if (!waited || bootstrapped()) return;
    for (const name of Object.keys(alone)) {
      const host = document.querySelector(`[data-svp-route="${name}"]`);
      if (!host) continue;
      host.hidden = page() !== name; // bootstrap.js does this once it's here
      if (!host.hidden && !host.hasAttribute("data-svp-started")) void startPage(host, alone[name]);
    }
  }
  async function startPage(host, files) {
    host.setAttribute("data-svp-started", ""); // so bootstrap.js doesn't load them again
    host.setAttribute("aria-busy", "true");
    const ui = window.MunetiosExpressive;
    try {
      const [html, { default: setup }] = await Promise.all([
        fetch(files.html).then((response) => {
          if (!response.ok) throw new Error(`${files.file}.html returned ${response.status}`);
          return response.text();
        }),
        import(files.script).catch((error) => { files.script = `${files.script.split("?")[0]}?retry=${Date.now()}`; throw error; }), // some browsers remember a failed file
      ]);
      const template = document.createElement("template");
      template.innerHTML = html;
      ui.translate(template.content);
      host.replaceChildren(template.content);
      ui.enhance(host);
      setup(host);
      host.dispatchEvent(new CustomEvent("svp-component-ready", { bubbles: true, detail: { name: files.file } }));
    } catch (error) {
      console.error(`SuperVidPlayer could not load "${files.file}"`, error);
      const title = document.createElement("h1");
      title.className = "svp-page-title";
      title.textContent = ui.t(files.heading);
      const box = document.createElement("div");
      failed(box, (button) => {
        button.disabled = true;
        host.removeAttribute("data-svp-started");
        if (bootstrapped()) document.dispatchEvent(new Event("svp-route-change")); else startAlone();
      }, files.file === "channel" ? "svpErrChannel" : undefined);
      host.replaceChildren(title, box);
    } finally { host.removeAttribute("aria-busy"); }
  }
  function giveUp() { waited = true; startAlone(); }
  document.addEventListener("DOMContentLoaded", giveUp); // bootstrap.js ran before this, or failed
  // It can also hang, which holds DOMContentLoaded back
  document.addEventListener("readystatechange", () => { if (document.readyState === "interactive") setTimeout(giveUp, 3000); });

  function show() {
    const name = page();
    document.documentElement.dataset.svpPage = name;
    if (name !== "watch" && name !== "studio") document.title = "SuperVidPlayer"; // the page changes it if it has a better one
    void startWatch();
    startAlone();
  }

  // Older links, a slash at the end, and /watch, /search or /channel with nothing to show
  function tidy() {
    const values = params();
    const name = folder();
    if (page() === "embed") return;
    if (page() === "studio") { // the rest of its address is Studio's own
      if (location.pathname !== base + name) history.replaceState(history.state, "", base + name + location.search + location.hash);
      return;
    }
    let to = ["later", "yours", "reports", "signin"].includes(page()) ? name : page();
    if (name === "channel" && to === "home" && (values.get("id") || values.get("key"))) {
      values.set("c", values.get("id") || values.get("key"));
      for (const old of ["id", "key"]) values.delete(old);
      to = "channel";
    }
    if (["playlist", "playlists"].includes(name) && values.get("list") === "WL") { values.delete("list"); to = "watch-later"; }
    else if (name === "playlist" && values.get("list")) to = "playlists"; // the older address
    else if (to === "home" && !NAMES.includes(name)) to = values.get("v") ? "watch" : values.get("q")?.trim() ? "search" : "home";
    const link = address(to === "home" ? "" : to, to === "home" && NAMES.includes(name) ? {} : values);
    const same = to === "home" ? !NAMES.includes(name) : location.pathname === `${base}${to}` && params().get("c") === values.get("c");
    if (!same) history.replaceState(history.state, "", link + location.hash);
  }

  /** Only /studio and /studio/<section> are real pages. The rest of a path goes after the "?", as Studio's own links do
   *  (studio-app/core.js): "video/ID/details" is /studio/video?id=ID&at=details. */
  function studioAddress(path, values) {
    const [section = "", ...rest] = path.split("/").filter(Boolean).map(decodeURIComponent);
    const names = { video: ["id", "at"], subtitles: ["id"] }[section] || ["at"];
    const more = Object.fromEntries(names.map((name, index) => [name, rest[index]]).filter(([, value]) => value));
    return address(section ? `studio/${section}` : "studio", { ...more, ...values });
  }

  window.SVPPages = Object.freeze({
    base,
    page,
    openedFrom,
    go,
    goHome,
    failed,
    offline,
    failing, // testError() is on
    reachable,
    refresh,
    home: (values = {}) => address("", values),
    search: (values) => address("search", values),
    watch: (values) => address("watch", values),
    channel: (values) => address("channel", values),
    shorts: (values = {}) => address("shorts", values),
    explore: (values = {}) => address("explore", values),
    followers: (values = {}) => address("followers", values),
    history: (values = {}) => address("history", values),
    playlists: (values = {}) => (values.list === "WL" ? address("watch-later", {}) : address("playlists", values)),
    profile: () => address("profile", {}),
    settings: (values = {}) => address("settings", values),
    help: (values = {}) => address("help", values),
    reports: (values = {}) => address("report-history", values),
    guidelines: (values = {}) => address("guidelines", values),
    studio: (path = "", values = {}) => (typeof path === "object" ? address("studio", path) : studioAddress(path, values)),
    signin: (values = {}) => address("signin", values),
    signup: (values = {}) => address("signup", values),
    account: (values = {}) => address("account", values),
    yours: (values = {}) => address("your-channel", values),
    liked: (values = {}) => address("liked", values),
    clips: (values = {}) => address("clips", values),
    downloads: (values = {}) => address("downloads", values),
    later: (values = {}) => address("watch-later", values),
  });
  tidy();
  show();
  document.addEventListener("svp-route-change", show);
  addEventListener("popstate", show);
  // Not DOMContentLoaded, which waits for bootstrap.js
  document.addEventListener("readystatechange", () => void startWatch());
})();
