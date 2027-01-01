/*!
 * New SuperVidPlayer bootstrap.
 * Fills every <div data-svp-component="name"> with components/name.html, then sets up its behavior.
 * To add a component: create components/name.html and put data-svp-component="name" where it goes.
 * With data-svp-fallback, the markup already inside the div shows until the component is ready, and
 * stays if it can't load. Without it, a failed component shows an error with a retry button.
 * With data-svp-route="name", it's a page: it only loads and shows while the address is for it (see `route`), and if it
 * can't load, "Couldn't load this page" shows in its place.
 * The watch page's player and tabs, and Home's skeleton, are in index.html and work without this file. If it doesn't load,
 * svp-pages.js loads the search results and channels, and the top bar works without icons.
 * If it needs behavior, add a function with the same name to `setup`, or a module to `modules`:
 * it loads together with the component and its default export runs on it.
 */
(() => {
  "use strict";
  // NotComeOne gets everything here 93 seconds later. Until then it has what index.html shows without this file.
  const self = document.currentScript;
  if (/notcomeone/i.test(navigator.userAgent) && !self.hasAttribute("data-svp-delayed")) {
    setTimeout(() => {
      const again = document.createElement("script");
      again.src = self.src;
      again.setAttribute("data-svp-delayed", "");
      document.head.append(again);
    }, 93000);
    return;
  }
  document.documentElement.setAttribute("data-svp-bootstrap", ""); // the top bar has its icons now (svp-topbar.css)
  const base = new URL("components/", document.currentScript.src);
  const ui = window.MunetiosExpressive;
  const pages = window.SVPPages; // svp-pages.js: the addresses, and what shows without this file

  const modules = {
    topbar: new URL("svp-topbar.js", document.currentScript.src).href,
    home: new URL("svp-home.js", document.currentScript.src).href,
    results: new URL("svp-results.js", document.currentScript.src).href,
    channel: new URL("svp-channel.js", document.currentScript.src).href,
    shorts: new URL("svp-shorts.js", document.currentScript.src).href,
    explore: new URL("svp-explore.js", document.currentScript.src).href,
    followers: new URL("svp-followers.js", document.currentScript.src).href,
    history: new URL("svp-history.js", document.currentScript.src).href,
    playlists: new URL("svp-playlists.js", document.currentScript.src).href,
    later: new URL("svp-later.js", document.currentScript.src).href,
    downloads: new URL("svp-downloads.js", document.currentScript.src).href,
    clips: new URL("svp-clips.js", document.currentScript.src).href,
    liked: new URL("svp-liked.js", document.currentScript.src).href,
    yours: new URL("svp-yours.js", document.currentScript.src).href,
    profile: new URL("svp-profile.js", document.currentScript.src).href,
    preferences: new URL("svp-preferences.js", document.currentScript.src).href,
    help: new URL("svp-help.js", document.currentScript.src).href,
    reports: new URL("svp-reports.js", document.currentScript.src).href,
    guidelines: new URL("svp-guidelines.js", document.currentScript.src).href,
    signin: new URL("svp-signin.js", document.currentScript.src).href,
    account: new URL("svp-account.js", document.currentScript.src).href,
    studio: new URL("studio-app/start.js", document.currentScript.src).href,
  };

  const sideFollowers = new URL("svp-side-followers.js", document.currentScript.src).href;
  const offline = new URL("svp-offline.js", document.currentScript.src).href;

  const setup = {
    sidebar(host) {
      const sidebar = host.querySelector("#svpNewSidebar");
      markPage();
      makeRoom();
      for (const link of sidebar.querySelectorAll("[data-svp-page-link]")) {
        const { svpPageLink: name, svpTopic: topic } = link.dataset;
        link.href = pages[name](topic ? { topic } : {});
      }
      // The followed channels under Followers. The rest of the sidebar works without them.
      import(sideFollowers).then((module) => module.default(sidebar)).catch((error) => console.error("SuperVidPlayer could not load the followed channels", error));
      sidebar.addEventListener("click", (event) => {
        const link = event.target.closest("[data-svp-page-link], [data-svp-side-link]");
        if (link) {
          if (event.button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return event.stopPropagation(); // a new tab or window
          event.preventDefault(); // Expressive UI closes the sidebar on phones after this
          ui.closeSearchBar();
          setTimeout(markPage); // after the shared sidebar marks what was clicked
          if (link.dataset.svpPageLink === "home") return pages.goHome();
          pages.go(link.getAttribute("href"));
          return scrollTo({ top: 0, behavior: "instant" });
        }
        const arrow = event.target.closest("[data-svp-side-toggle]");
        if (arrow) {
          const open = arrow.getAttribute("aria-expanded") !== "true";
          arrow.setAttribute("aria-expanded", String(open));
          document.getElementById(arrow.getAttribute("aria-controls")).classList.toggle("is-open", open);
          return;
        }
      });
    },
  };

  // Swapping the fallback while someone types in it, or while its menu button has the sidebar open or voice search listens,
  // would interrupt them, so this waits until they're done
  const busy = (host) =>
    host.contains(document.activeElement) || document.querySelector("#svpNewSidebar:is(.is-open, .is-expanded), .svp-voice:not([hidden]), .svp-search-panel:not([hidden])");
  function whenIdle(host) {
    if (!busy(host)) return Promise.resolve();
    return new Promise((resolve) => {
      const events = ["focusout", "click", "keydown"];
      const check = () =>
        setTimeout(() => {
          if (busy(host)) return;
          for (const type of events) document.removeEventListener(type, check, true);
          resolve();
        });
      for (const type of events) document.addEventListener(type, check, true);
    });
  }

  const HEADINGS = { home: "home", results: "svpSearchResults", channel: "svpClipsChannel", shorts: "shorts", explore: "svpExplore", followers: "followers", history: "history", playlists: "playlists", later: "watchLater", downloads: "downloads", clips: "clips", liked: "likedDisliked", yours: "yourChannel", profile: "profile", preferences: "settings", help: "svpHelp", reports: "reportHistory", guidelines: "svpCommunityGuidelines", signin: "signIn", account: "svpAccountSettings", studio: "svpStudio" };
  // A page whose files can't load says so in the middle, with an icon, under its name
  function showPageError(host) {
    const box = document.createElement("div");
    pages.failed(box, async (button) => {
      button.disabled = true;
      loaded.add(host);
      if (await load(host)) return;
      loaded.delete(host);
      host.querySelector(".svp-page-error button")?.focus({ preventScroll: true });
    });
    const title = document.createElement("h1");
    title.className = "svp-page-title";
    title.textContent = ui.t(HEADINGS[host.dataset.svpComponent] || "home");
    if (host.dataset.svpComponent === "channel") box.querySelector("h2").textContent = ui.t("svpErrChannel").replace(/[.。।]$/, "");
    host.replaceChildren(title, box);
    if (host.dataset.svpComponent === "studio") document.documentElement.setAttribute("data-svp-studio-off", ""); // its own top bar is missing, so this one stays
  }

  function showError(host) {
    if (host.dataset.svpRoute && host.dataset.svpRoute !== "watch") return showPageError(host); // the player still works
    const box = document.createElement("div");
    box.className = "svp-load-error liquid-glass";
    box.setAttribute("role", "alert");
    box.innerHTML =
      '<span></span><button type="button" class="mx-btn" data-mx-i18n="retry"></button>';
    box.querySelector("button").addEventListener("click", () => load(host));
    box.firstChild.textContent = `${ui.t(host.dataset.svpRoute === "watch" ? "svpErrDetails" : "svpErrMenu")} ${ui.t("svpTryAgain")}`;
    ui.translate(box);
    host.replaceChildren(box);
  }

  const texts = new Map(); // component -> its markup, or its promise
  function read(name) {
    if (!texts.has(name)) texts.set(name, fetch(new URL(`${name}.html`, base)).then((response) => {
      if (!response.ok) throw new Error(`${name}.html returned ${response.status}`);
      return response.text();
    }).catch((error) => { texts.delete(name); throw error; }));
    return texts.get(name);
  }
  async function load(host) {
    const name = host.dataset.svpComponent;
    const fallback = host.hasAttribute("data-svp-fallback");
    if (!fallback) host.setAttribute("aria-busy", "true");
    try {
      const [html, module] = await Promise.all([
        read(name),
        modules[name] && import(modules[name]).catch((error) => {
          // Some browsers remember a failed file, so the next try asks for it under another address
          modules[name] = `${modules[name].split("?")[0]}?retry=${Date.now()}`;
          throw error;
        }),
      ]);
      if (fallback) await whenIdle(host);
      const template = document.createElement("template");
      template.innerHTML = html;
      ui.translate(template.content); // before it shows, so English never flashes first
      ui.release(host);
      const typed = Array.from(host.querySelectorAll("input"), (input) => input.value);
      host.replaceChildren(template.content);
      host.querySelectorAll("input").forEach((input, index) => {
        if (!typed[index]) return;
        input.value = typed[index];
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
      host.removeAttribute("data-svp-fallback");
      if (name === "studio") document.documentElement.removeAttribute("data-svp-studio-off");
      ui.enhance(host);
      setup[name]?.(host);
      module?.default(host);
      host.dispatchEvent(new CustomEvent("svp-component-ready", { bubbles: true, detail: { name } }));
      return true;
    } catch (error) {
      console.error(`SuperVidPlayer could not load "${name}"`, error);
      if (!host.hasAttribute("data-svp-fallback")) showError(host);
    } finally {
      host.removeAttribute("aria-busy");
    }
  }

  /* ------------------------------------------------------------- pages */
  const route = pages.page;
  const loaded = new Set(); // page components that loaded or are loading
  function markPage() {
    const topic = route() === "explore" && new URLSearchParams(location.search).get("topic") || "";
    const links = [...document.querySelectorAll("#svpNewSidebar [data-svp-page-link]")].filter((link) => link.dataset.svpPageLink === route());
    const chosen = links.find((link) => (link.dataset.svpTopic || "") === topic) || links[0];
    for (const link of document.querySelectorAll("#svpNewSidebar .mx-sidebar-item")) {
      if (link === chosen) link.setAttribute("aria-current", "page");
      else if (links.includes(link) && !link.dataset.svpTopic) link.setAttribute("aria-current", "true"); // it's inside this one
      else link.removeAttribute("aria-current");
    }
    // A topic's group opens, so where you are shows
    const arrow = chosen?.dataset.svpTopic && document.querySelector(`[aria-controls="${chosen.closest(".svp-side-panel").id}"]`);
    if (arrow && arrow.dataset.topic !== topic) {
      arrow.setAttribute("aria-expanded", "true");
      chosen.closest(".svp-side-panel").classList.add("is-open");
    }
    const group = document.querySelector('[aria-controls="svpSideExplore"]');
    if (group) group.dataset.topic = chosen?.dataset.svpTopic || ""; // closing it on that page keeps it closed
  }
  // The sidebar is just its icons beside a video, so the video is bigger. The menu button still opens it, and other pages
  // have it the way it was.
  let roomFor = "";
  function makeRoom() {
    const sidebar = document.querySelector("#svpNewSidebar");
    const page = route() === "watch" ? "watch" : "other";
    if (!sidebar || page === (roomFor || "other")) return;
    roomFor = page;
    let kept = null;
    try { kept = localStorage.getItem(`mx-sidebar-collapsed:${sidebar.id}`); } catch { /* storage is blocked */ }
    const small = page === "watch" || kept === "1";
    sidebar.classList.toggle("is-collapsed", small);
    if (matchMedia("(width >= 1190px)").matches) for (const button of document.querySelectorAll(`[data-mx-sidebar-toggle="${sidebar.id}"]`)) button.setAttribute("aria-expanded", String(!small));
  }
  function showRoute() {
    markPage();
    makeRoom();
    return Promise.all(Array.from(document.querySelectorAll("[data-svp-route]"), async (host) => {
      host.hidden = host.dataset.svpRoute !== route();
      if (host.hidden || loaded.has(host) || host.hasAttribute("data-svp-started")) return; // svp-pages.js can start search and channels
      loaded.add(host);
      if (!(await load(host))) loaded.delete(host); // the next visit tries again
    }));
  }
  document.addEventListener("svp-route-change", showRoute);
  // Back and Forward go to where the page was scrolled. The browser can't, because the page isn't there yet when it tries.
  const places = new Map(); // address -> scrollY
  const here = () => location.pathname + location.search;
  addEventListener("scroll", () => places.set(here(), scrollY), { passive: true });
  addEventListener("popstate", () => {
    const top = places.get(here());
    void showRoute();
    if (top !== undefined) requestAnimationFrame(() => scrollTo({ top, behavior: "instant" }));
  });

  const ready = Promise.all([...Array.from(document.querySelectorAll("[data-svp-component]:not([data-svp-route])"), load), showRoute()]);
  // Downloads that were interrupted go on, on any page
  ready.then(() => import(offline)).catch((error) => console.error("SuperVidPlayer could not load the downloads", error));
  // The other pages' files, once this one is done, so they open without a connection too
  ready.then(() => new Promise((done) => (window.requestIdleCallback ? requestIdleCallback(done, { timeout: 8000 }) : setTimeout(done, 3000)))).then(async () => {
    if (navigator.connection?.saveData) return;
    for (const { dataset: { svpComponent: name } } of document.querySelectorAll("[data-svp-route]")) {
      if (name === "studio") continue; // it's big, and needs a connection anyway
      try { await read(name); if (modules[name]) await import(modules[name]); } catch { /* it's asked for again when someone goes there */ }
    }
  });
  window.SuperVidPlayer = Object.freeze({ load, ready });
})();
