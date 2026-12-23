/*!
 * SuperVidPlayer component renderer (svp-render.js)
 *
 *   <div component-render="components/header.html">
 *     ...optional fallback markup, shown while the component loads...
 *   </div>
 *
 * - Uses the page's embedded templates when available and fetches other components.
 * - Paths resolve against the page URL (or component-base="/supervidplayer/components/").
 * - Never shows a loading spinner. While loading, the element's own markup stays on screen
 *   as a temporary fallback render (empty if there is none) for at least 500ms, then the
 *   component replaces it (component-load-ms="0" on an element, or SVPRender.loadMs, changes that).
 * - If a component fails to load, the fallback stays on screen (component-error fires and a
 *   console warning explains why). SVPRender.render(el) tries again.
 * - Components can contain more component-render elements; they render too. A component
 *   that includes itself (directly or through others) fails instead of looping.
 * - Linked stylesheets load before markup is shown. Scripts run in markup order.
 *   Component files and linked stylesheets must be same-origin.
 * - Each file is fetched once and reused. Large files stream, so they never block the page.
 * - Added includes render automatically, hidden until ready. Each file can have ten mounted instances.
 * - Events on the element: component-loading, component-rendered, component-error.
 * - SVPRender.preload(el, file) fetches a component ahead of time without rendering it: the markup
 *   goes into the cache, and its stylesheets, scripts, and nested components are prefetched (not run).
 *   SVPRender.preloaded(el, file) says whether the markup is cached; mount(el, { loadMs: 0 }) then
 *   renders it right away.
 *
 * Load after munetios-ui-v4.js, expressive-ui-i18n.js, and munetios-expressive-ui-v1.js.
 */
(async function () {
  "use strict";
  if (window.SVPEntry && !window.SVPInitial) await new Promise(resolve => document.addEventListener("svp-initial-ready", resolve, { once: true }));
  if (window.SVPEntry?.pagesReady) await window.SVPEntry.pagesReady;
  if (window.SVPInitial?.ready) await window.SVPInitial.ready;
  if (window.SVPInitial?.primary) await window.SVPInitial.primary;
  if (window.SVPRender) return;

  const ATTR = "component-render";
  const MAX_INSTANCES = 10;
  const doc = document;
  const cache = new Map(); // url -> Promise<string>
  const cached = new Set(); // urls whose markup has arrived
  const preloads = new Map(); // url -> Promise<boolean>
  const prefetched = new Set();
  const styles = new Map();
  const state = new WeakMap();
  const failures = new WeakMap();
  const X = () => window.MunetiosExpressive;
  const fallbacks = new WeakMap(); // element -> its original fallback markup
  const showingFallback = new WeakSet(); // elements currently showing their fallback
  const staged = new WeakSet();
  const scriptHosts = new WeakMap();
  const componentOverlays = new WeakMap();
  const prepared = new Map();
  let preloadRoot;

  function resolve(el, file) {
    const baseEl = el.closest("[component-base]");
    const base = baseEl ? new URL(baseEl.getAttribute("component-base"), location.href).href : location.href;
    return new URL(file, base);
  }

  function hasRoom(el, path) {
    let instances = 0;
    for (const host of doc.querySelectorAll("[data-component-url]")) {
      if (host !== el && state.get(host)?.path === path && ++instances >= MAX_INSTANCES) return false;
    }
    return true;
  }

  function finishStaging(el) {
    if (staged.delete(el)) el.hidden = false;
  }

  // Fetch API, streamed so large components arrive in chunks without blocking
  function load(url) {
    if (cache.has(url)) return cache.get(url);
    const p = (async () => {
      for (let attempt = 0; attempt < 2; attempt++) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 10000);
        try {
          const res = await fetch(url, { credentials: "same-origin", signal: controller.signal });
          if (!res.ok) {
            if ([502, 503, 504].includes(res.status) && attempt === 0) { await res.body?.cancel(); continue; }
            throw Object.assign(new Error(res.status + " " + res.statusText), { permanent: res.status >= 400 && res.status < 500 });
          }
          return await res.text();
        } catch (error) { if (attempt || error.permanent) throw error; }
        finally { clearTimeout(timer); }
      }
    })()
      .then((html) => { if (cache.get(url) === p) cached.add(url); return html; })
      .catch((err) => { if (cache.get(url) === p) cache.delete(url); throw err; });
    cache.set(url, p);
    return p;
  }

  function forget(url) {
    cache.delete(url);
    cached.delete(url);
    preloads.delete(url);
    prepared.get(url)?.host.remove();
    prepared.delete(url);
  }

  async function componentContent(url) {
    const embedded = window.SVPEntry?.pageTemplate?.(url);
    const template = doc.createElement("template");
    template.innerHTML = embedded ? embedded.innerHTML : await load(url.href);
    return template.content;
  }

  async function stage(el, file) {
    const url = resolve(el, file);
    if (url.origin !== location.origin || prepared.has(url.href) || state.get(el)) return false;
    if (!await preload(el, file) || prepared.has(url.href) || state.get(el) || !hasRoom(el, url.pathname)) return false;
    const content = await componentContent(url);
    if (prepared.has(url.href) || state.get(el) || !hasRoom(el, url.pathname)) return false;
    if (!preloadRoot) {
      preloadRoot = doc.createElement("div");
      preloadRoot.hidden = true;
      preloadRoot.inert = true;
      preloadRoot.setAttribute("data-svp-component-preloads", "");
      doc.body.append(preloadRoot);
    }
    const host = doc.createElement("div");
    host.hidden = true;
    host.inert = true;
    host.setAttribute("data-component-url", url.href);
    state.set(host, { url: url.href, path: url.pathname });
    const ids = [...content.querySelectorAll("[id]")].map(node => [node, node.id]);
    for (const [node] of ids) node.removeAttribute("id");
    const assets = [...content.querySelectorAll('script, link[rel~="stylesheet"][href]')].map(node => {
      const marker = doc.createComment("component asset");
      node.replaceWith(marker);
      return [marker, node];
    });
    X()?.preloadIcons(content);
    host.append(content);
    preloadRoot.append(host);
    prepared.set(url.href, { host, ids, assets });
    return true;
  }

  function takePrepared(url) {
    const entry = prepared.get(url.href);
    if (!entry) return null;
    prepared.delete(url.href);
    entry.host.remove();
    const content = doc.createDocumentFragment();
    content.append(...entry.host.childNodes);
    for (const [node, id] of entry.ids) node.id = id;
    for (const [marker, node] of entry.assets) marker.replaceWith(node);
    return content;
  }

  // Warm the HTTP cache for a component's assets without applying or running them
  function prefetch(url, as) {
    if (url.origin !== location.origin || prefetched.has(url.href)) return;
    prefetched.add(url.href);
    const inUse = as === "script"
      ? [...doc.scripts].some((s) => s.src === url.href)
      : [...doc.querySelectorAll('link[rel~="stylesheet"][href]')].some((l) => l.href === url.href);
    if (inUse) return;
    const link = doc.createElement("link");
    link.rel = "prefetch";
    link.as = as;
    link.href = url.href;
    doc.head.append(link);
  }

  function preload(el, file) {
    let url;
    try { url = resolve(el, file); } catch { return Promise.resolve(false); }
    if (url.origin !== location.origin) return Promise.resolve(false);
    if (preloads.has(url.href)) return preloads.get(url.href);
    const p = componentContent(url).then((content) => {
      content.querySelectorAll('link[rel~="stylesheet"][href]').forEach((link) => prefetch(new URL(link.getAttribute("href"), url), "style"));
      content.querySelectorAll("script[src]").forEach((script) => prefetch(new URL(script.getAttribute("src"), url), "script"));
      // Nested components warm up too (not awaited, so a component that includes itself can't stall)
      content.querySelectorAll("[" + ATTR + "]").forEach((inner) => {
        const nested = (inner.getAttribute(ATTR) || "").trim();
        if (nested) preload(el, nested);
      });
      return true;
    }, () => {
      preloads.delete(url.href);
      return false;
    });
    preloads.set(url.href, p);
    return p;
  }

  function preloaded(el, file) {
    try {
      const url = resolve(el, file);
      return Boolean(window.SVPEntry?.pageTemplate?.(url)) || cached.has(url.href);
    } catch { return false; }
  }

  function minLoadMs(el) {
    const own = el.getAttribute("component-load-ms");
    if (own !== null && own !== "" && !isNaN(own)) return Math.max(0, Number(own));
    return api.loadMs;
  }

  // No spinner: the element's own fallback markup is the temporary render while loading.
  // The first time, it's already on screen; on a retry or a new file, it comes back.
  function rememberFallback(el) {
    if (!fallbacks.has(el)) { fallbacks.set(el, el.innerHTML); showingFallback.add(el); }
  }
  function restoreFallback(el) {
    rememberFallback(el);
    if (showingFallback.has(el)) return; // already on screen; leave it untouched
    el.innerHTML = fallbacks.get(el);
    showingFallback.add(el);
    if (X()) { X().enhance(el); X().translate(el); }
  }
  function showFallback(el) {
    el.setAttribute("aria-busy", "true");
    restoreFallback(el);
  }

  function mountOverlays(el) {
    const UI = window.MunetiosUI;
    const menus = X();
    const modals = [...el.querySelectorAll(".mu-modal[id][hidden]")];
    for (const modal of modals) {
      el.querySelectorAll(`[data-mu-open="${CSS.escape(modal.id)}"]`).forEach(trigger => UI?.bindModal(trigger, modal));
      UI.mountModal(modal);
    }
    const attachedMenus = [];
    for (const menu of el.querySelectorAll(".mx-menu[id][hidden]")) {
      el.querySelectorAll(`[data-mx-menu="${CSS.escape(menu.id)}"]`).forEach(trigger => {
        menus?.bindMenu(trigger, menu, { portal: true, keepMounted: true });
      });
      doc.body.append(menu);
      attachedMenus.push(menu);
    }
    componentOverlays.set(el, { modals, menus: attachedMenus });
  }

  function release(el) {
    X()?.release(el);
    const overlays = componentOverlays.get(el);
    for (const modal of overlays?.modals || []) {
      if (!modal.hidden) window.MunetiosUI.closeModal(modal);
      modal.remove();
    }
    overlays?.menus.forEach(menu => menu.remove());
    componentOverlays.delete(el);
  }

  // A failed component keeps showing its fallback; nothing replaces it
  function showError(el, err, retain = false) {
    el.removeAttribute("aria-busy");
    if (!retain) restoreFallback(el);
    if (el.dataset.svpStartupComponent !== "sidebar" && !el.querySelector("[data-svp-component-retry]")) {
      const retry = doc.createElement("button");
      retry.type = "button";
      retry.className = "mx-btn mx-btn-tonal";
      retry.dataset.svpComponentRetry = "";
      retry.dataset.mxI18n = "retry";
      retry.textContent = X()?.t("retry") || "Retry";
      retry.addEventListener("click", () => { retry.remove(); void api.render(el, { loadMs: 0, stage: false }); });
      el.append(retry);
    }
    const file = el.getAttribute(ATTR);
    console.warn("svp-render: couldn't load " + file + ", showing its fallback.", err);
    el.dispatchEvent(new CustomEvent("component-error", { bubbles: true, detail: { file, error: err } }));
  }

  // innerHTML doesn't run scripts, so recreate each one, in order
  async function runScripts(el, signal) {
    for (const old of el.querySelectorAll("script")) {
      if (signal.aborted) return;
      const s = doc.createElement("script");
      for (const a of old.attributes) s.setAttribute(a.name, a.value);
      const detached = !el.isConnected;
      if (detached) scriptHosts.set(s, el);
      const insert = () => detached ? doc.head.append(s) : old.replaceWith(s);
      try {
        if (old.src) {
          await new Promise((done, reject) => {
            const timer = setTimeout(() => finish(new Error("Script timed out: " + old.src)), 10000);
            const abort = () => finish(signal.reason || new DOMException("Aborted", "AbortError"));
            const error = event => { if (event.filename === s.src) finish(event.error || new Error(event.message)); };
            function finish(failure) {
              clearTimeout(timer); signal.removeEventListener("abort", abort); window.removeEventListener("error", error);
              s.onload = s.onerror = null;
              if (failure) { s.remove(); reject(failure); } else done();
            }
            s.onload = () => finish();
            s.onerror = () => finish(new Error("Script failed: " + old.src));
            signal.addEventListener("abort", abort, { once: true });
            window.addEventListener("error", error);
            insert();
          });
        } else {
          s.textContent = old.textContent;
          insert();
        }
      } finally {
        if (detached) {
          s.remove();
          old.remove();
        }
      }
    }
  }

  async function prepareMarkup(content, base) {
    await Promise.all([...content.querySelectorAll('link[rel~="stylesheet"][href]')].map((link) => {
      const url = new URL(link.getAttribute("href"), base);
      if (url.origin !== location.origin) throw new Error("Only same-origin component stylesheets can load");
      link.remove();
      link.href = url.href;
      const key = link.outerHTML;
      if ([...doc.head.querySelectorAll('link[rel~="stylesheet"][href]')].some(existing => existing.sheet && existing.outerHTML === key)) return;
      if (!styles.has(key)) {
        const ready = new Promise((resolve, reject) => {
          const timer = setTimeout(fail, 10000);
          function fail() {
            clearTimeout(timer);
            styles.delete(key);
            link.remove();
            reject(new Error("Stylesheet failed to load: " + url.pathname));
          }
          link.addEventListener("load", () => { clearTimeout(timer); resolve(); }, { once: true });
          link.addEventListener("error", fail, { once: true });
          doc.head.append(link);
        });
        styles.set(key, ready);
      }
      return styles.get(key);
    }));
    return content;
  }

  async function render(el, opts) {
    const file = (el.getAttribute(ATTR) || "").trim();
    if (!file || !el.isConnected) return;
    if (failures.get(el) === file && !opts?.force) return;
    if (opts?.force) failures.delete(el);
    let url;
    try { url = resolve(el, file); } catch (e) { showError(el, e); return; }
    if (url.origin !== location.origin) { showError(el, new Error("Only same-origin components can render")); return; }
    const key = url.href;
    const prev = state.get(el);
    if (prev && prev.url === key && !(opts && opts.force)) return;

    // A component that contains itself would loop forever
    for (let p = el.parentElement; p; p = p.parentElement) {
      if (state.get(p)?.path === url.pathname) { failures.set(el, file); showError(el, new Error("Component includes itself: " + file)); return; }
    }
    if (!hasRoom(el, url.pathname)) {
      failures.set(el, file);
      showError(el, new Error("Component instance limit reached: " + file), Boolean(prev));
      return;
    }

    prev?.controller?.abort();
    if (!prev && opts?.stage && !el.hidden && !el.firstElementChild) {
      staged.add(el);
      el.hidden = true;
    }

    const controller = new AbortController();
    state.set(el, { url: key, path: url.pathname, controller });
    el.setAttribute("data-component-url", key);
    const retain = opts?.retain === true && !showingFallback.has(el);
    if (opts?.force && !retain) forget(key);
    const loading = () => el.dispatchEvent(new CustomEvent("component-loading", { bubbles: true, detail: { file } }));
    if (retain) el.setAttribute("aria-busy", "true");
    else { release(el); loading(); showFallback(el); }

    const loadMs = opts?.loadMs ?? minLoadMs(el);
    const wait = loadMs > 0 ? new Promise((resolve) => setTimeout(resolve, loadMs)) : undefined;
    let markup;
    try {
      [markup] = await Promise.all([
        Promise.resolve(takePrepared(url) || componentContent(url)).then((content) => controller.signal.aborted ? null : prepareMarkup(content, url)),
        wait,
      ]);
    } catch (err) {
      if (err?.name === "AbortError" || state.get(el)?.controller !== controller) return;
      failures.set(el, file);
      if (!retain) {
        state.delete(el);
        el.removeAttribute("data-component-url");
      }
      finishStaging(el);
      showError(el, err, retain);
      return;
    }
    if (state.get(el)?.controller !== controller) return;

    el.removeAttribute("aria-busy");
    if (retain) loading();
    release(el);
    el.replaceChildren(markup);
    showingFallback.delete(el);
    if (X()) { X().enhance(el); X().translate(el); }
    // v4 only scans for these at page load, so set up the ones inside this component
    const UI = window.MunetiosUI;
    if (UI && UI.enhanceSelect) el.querySelectorAll("select.mu-select").forEach((s) => UI.enhanceSelect(s));
    if (UI && UI.enhanceTopbarSearch) el.querySelectorAll(".mu-topbar-search").forEach((s) => UI.enhanceTopbarSearch(s));
    try { await runScripts(el, controller.signal); }
    catch (error) {
      if (controller.signal.aborted || state.get(el)?.controller !== controller) return;
      failures.set(el, file);
      release(el); loading(); state.delete(el); finishStaging(el); showError(el, error); return;
    }
    if (state.get(el)?.controller !== controller) return;
    mountOverlays(el);
    state.set(el, { url: key, path: url.pathname, controller: null });
    finishStaging(el);
    el.dispatchEvent(new CustomEvent("component-rendered", { bubbles: true, detail: { file } }));
    renderAll(el); // nested components
  }

  function renderAll(scope, recheck = false) {
    const root = scope || doc;
    if (root.closest?.("[data-svp-component-preloads]")) return Promise.resolve();
    const list = [...root.querySelectorAll("[" + ATTR + "]")].filter(el => !el.closest("[data-svp-component-preloads]"));
    if (root !== doc && root.matches?.("[" + ATTR + "]")) list.unshift(root);
    return Promise.all(list.filter((el) => !state.get(el)).map((el) => render(el, { stage: root !== doc })));
  }

  // Render elements added later, and re-render when component-render changes
  const observer = new MutationObserver((records) => {
    for (const r of records) {
      if (r.type === "attributes") { if (r.target.isConnected) render(r.target); continue; }
      r.addedNodes.forEach((n) => {
        if (n.nodeType !== 1 || !n.isConnected) return;
        renderAll(n, true);
      });
    }
  });

  const api = {
    version: "1.0.0",
    maxInstances: MAX_INSTANCES,
    loadMs: 500,
    mount: (el, options = {}) => render(el, { stage: true, ...options }),
    adopt(el, file, fallback) {
      const url = resolve(el, file);
      if (!hasRoom(el, url.pathname)) throw new Error("Component instance limit reached: " + file);
      fallbacks.set(el, fallback);
      state.set(el, { url: url.href, path: url.pathname, controller: null });
      el.setAttribute("data-component-url", url.href);
      el.setAttribute(ATTR, file);
    },
    render: (el, options = {}) => render(el, { stage: true, ...options, force: true }),
    host: (script, selector) => script?.closest(selector) ?? scriptHosts.get(script)?.closest(selector),
    unmount(el, { keepInclude = false } = {}) {
      failures.delete(el);
      state.get(el)?.controller?.abort();
      state.delete(el);
      release(el);
      el.dispatchEvent(new Event("component-loading"));
      if (!keepInclude) el.removeAttribute(ATTR);
      el.removeAttribute("data-component-url");
      el.removeAttribute("aria-busy");
      finishStaging(el);
      restoreFallback(el);
    },
    renderAll,
    preload,
    stage,
    preloaded,
    clearCache() {
      cache.clear();
      cached.clear();
      preloads.clear();
      for (const entry of prepared.values()) entry.host.remove();
      prepared.clear();
    },
  };
  window.SVPRender = api;
  doc.dispatchEvent(new Event("svp-render-ready"));

  function init() {
    renderAll(doc);
    observer.observe(doc.body, { childList: true, subtree: true, attributes: true, attributeFilter: [ATTR] });
  }
  if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", init);
  else init();
})();
