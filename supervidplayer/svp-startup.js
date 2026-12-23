(() => {
  "use strict";

  const entry = window.SVPEntry;

  function loadAsset(element, parent, signal, { keep = false } = {}) {
    return new Promise((resolve, reject) => {
      const finish = (error) => {
        signal.removeEventListener("abort", abort);
        element.onload = element.onerror = null;
        if (!keep || error) element.remove();
        if (error) reject(error);
        else resolve();
      };
      const abort = () => finish(signal.reason);
      signal.throwIfAborted();
      element.onload = () => finish();
      element.onerror = () => finish(new Error("Failed to load " + (element.src || element.href)));
      signal.addEventListener("abort", abort, { once: true });
      parent.append(element);
    });
  }

  function sameOrigin(source, base) {
    const url = new URL(source, base);
    if (url.origin !== location.origin) throw new Error("Only same-origin page assets can load");
    return url.href;
  }

  async function mount(route, page, signal) {
    const url = new URL(`/supervidplayer/components/${route}.html`, location.origin);
    const embedded = window.SVPEntry.pageTemplate?.(url);
    let content, base = url.href;
    if (embedded) {
      content = embedded.content.cloneNode(true);
    } else {
      const response = await fetch(url, { credentials: "same-origin", signal });
      if (!response.ok) throw new Error("Page component failed to load");
      const template = document.createElement("template");
      template.innerHTML = await response.text();
      content = template.content;
      base = response.url;
    }
    signal.throwIfAborted();
    const styles = [...content.querySelectorAll('link[rel~="stylesheet"][href]')];
    await Promise.all(styles.map(link => {
      link.href = sameOrigin(link.getAttribute("href"), base);
      return loadAsset(link, document.head, signal, { keep: true });
    }));

    const scripts = [...content.querySelectorAll("script")].map(script => {
      const src = script.getAttribute("src");
      if (!src) throw new Error("Page scripts must use an external source");
      script.remove();
      return sameOrigin(src, base);
    });
    signal.throwIfAborted();
    page.replaceChildren(content);
    window.MunetiosExpressive.enhance(page);
    window.MunetiosExpressive.translate(page);
    for (const src of scripts) {
      const script = document.createElement("script");
      script.src = src;
      await loadAsset(script, page, signal);
    }
    const initialized = page.hasAttribute(`data-svp-${route}-ready`) || (route === "home" && page.getAttribute("aria-busy") === "true");
    if (!initialized) throw new Error("Page failed to initialize");
    page.removeAttribute("data-svp-startup-fallback");
  }

  function start(route, page) {
    const controller = new AbortController();
    const initial = {
      route,
      page,
      address: location.search,
      path: location.pathname + location.search,
      fallback: page.innerHTML,
      cancel: () => controller.abort(),
    };
    if (route === "watch") {
      page.dataset.svpWatchAddress = initial.address;
      window.SVPWatchLoad.prepare();
    }
    initial.ready = mount(route, page, controller.signal).then(() => true, () => {
      if (!controller.signal.aborted) page.innerHTML = initial.fallback;
      return false;
    }).finally(() => {
      delete page.dataset.svpWatchAddress;
    });
    return initial;
  }

  function revealChannel(boot) {
    const { page } = boot;
    const previous = window.SVPStartup;
    if (previous && previous !== boot) {
      previous.cancel();
      previous.page.dispatchEvent(new Event("component-loading"));
      previous.page.removeAttribute(`data-svp-${previous.route}-ready`);
      previous.page.innerHTML = previous.fallback;
      window.SVPWatchLoad?.cancel();
    }
    for (const fallback of document.querySelectorAll("[data-svp-startup-fallback]")) {
      if (fallback === page) continue;
      fallback.hidden = true;
      fallback.inert = true;
      fallback.removeAttribute("data-svp-startup-fallback");
    }
    if (previous && previous !== boot) { previous.page.hidden = true; previous.page.inert = true; }
    page.hidden = false;
    page.inert = false;
    page.removeAttribute("data-svp-channel-deferred");
    window.SVPStartup = boot;
    page.dispatchEvent(new Event("svp-channel-show"));
  }

  let pending;
  function cancelPending() {
    const previous = pending;
    pending = null;
    if (!previous?.staged) return;
    const { boot } = previous;
    boot.cancel();
    boot.page.dispatchEvent(new Event("component-loading"));
    boot.page.removeAttribute("data-svp-channel-ready");
    boot.page.removeAttribute("data-svp-channel-deferred");
    boot.page.innerHTML = boot.fallback;
  }

  function stageChannel(url) {
    const page = document.querySelector("[data-svp-channel-view]");
    if (!page) return;
    cancelPending();
    const previous = window.SVPStartup;
    const staged = previous?.route !== "channel";
    if (staged) page.setAttribute("data-svp-channel-deferred", "");
    const boot = staged ? start("channel", page) : previous;
    const navigation = { url, boot, staged };
    pending = navigation;
    boot.ready.then(loaded => {
      if (pending !== navigation) return;
      if (!loaded) {
        cancelPending();
        entry.cancelEarlyChannel(url);
        const ui = window.MunetiosExpressive;
        ui.toast(ui.t("couldNotLoad"), { type: "error" });
        return;
      }
      pending = null;
      if (staged) page.dispatchEvent(new Event("component-rendered", { bubbles: true }));
      if (!entry.commitEarlyChannel(url)) return;
      boot.path = location.pathname + location.search;
      revealChannel(boot);
    });
  }

  window.addEventListener("svp-open-channel-early", event => stageChannel(event.detail));
  window.addEventListener("svp-cancel-channel-early", cancelPending);
  window.addEventListener("popstate", () => {
    if (window.SVPShell) return;
    if (pending) { entry.cancelEarlyChannel(pending.url); cancelPending(); }
    if (window.SVPStartup?.route !== "channel") return;
    if (entry.route() === "channel") window.SVPStartup.page.dispatchEvent(new Event("svp-channel-show"));
    else location.reload();
  });

  const route = entry.route();
  const page = document.querySelector(`[data-svp-startup-fallback][data-svp-${route}-view]`);
  if (entry.startupRoutes.has(route) && page) window.SVPStartup = start(route, page);
  if (entry.pendingRoute && entry.route(new URL(entry.pendingRoute, location.origin).pathname) === "channel") stageChannel(entry.pendingRoute);
})();
