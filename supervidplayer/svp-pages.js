(() => {
  "use strict";
  const originals = new WeakMap(), states = new WeakMap();
  const earlyRoutes = new Set(["watch", "shorts", "settings", "trending", "channel"]);
  const ready = window.SVPRender ? Promise.resolve(window.SVPRender) : new Promise(resolve => document.addEventListener("svp-render-ready", () => resolve(window.SVPRender), { once: true }));
  const nameOf = host => /components\/([a-z-]+)\.html/.exec(host.getAttribute("data-svp-page-active"))?.[1];
  function remember(host) { if (!originals.has(host)) originals.set(host, host.innerHTML); }
  function enhance(host) { window.MunetiosExpressive.enhance(host); window.MunetiosExpressive.translate(host); host.querySelectorAll('select.mu-select').forEach(node => window.MunetiosUI.enhanceSelect(node)); }
  async function initialize(host) {
    if (states.has(host)) return states.get(host).ready;
    remember(host);
    const controller = new AbortController();
    const state = { controller, ready: null, adopted: false };
    states.set(host, state);
    state.ready = (async () => {
      try {
        for (const marker of [...host.querySelectorAll('script[data-svp-page-script]')]) {
          if (controller.signal.aborted) return false;
          const source = marker.dataset.svpPageScript;
          const script = document.createElement('script');
          script.src = source;
          await new Promise((resolve, reject) => {
            const timer = setTimeout(() => finish(new Error('Script timed out: ' + source)), 12000);
            const abort = () => finish(new DOMException('Aborted', 'AbortError'));
            function finish(error) { clearTimeout(timer); controller.signal.removeEventListener('abort', abort); script.onload = script.onerror = null; if (error) { script.remove(); reject(error); } else resolve(); }
            script.onload = () => finish(); script.onerror = () => finish(new Error('Script failed: ' + source));
            controller.signal.addEventListener('abort', abort, { once: true });
            marker.replaceWith(script);
          });
        }
        if (controller.signal.aborted) return false;
        enhance(host);
        host.dispatchEvent(new CustomEvent('component-rendered', { bubbles: true }));
        return true;
      } catch (error) {
        if (!controller.signal.aborted) { states.delete(host); host.dispatchEvent(new CustomEvent('component-error', { bubbles: true, detail: { error } })); }
        return false;
      }
    })();
    return state.ready;
  }
  async function mount(host, { force = false } = {}) {
    const renderer = await ready;
    if (!host.isConnected) return false;
    const file = host.getAttribute('data-svp-page-active'), name = nameOf(host);
    if (!host.firstElementChild && name !== 'sidebar') {
      const template = window.SVPEntry?.pageTemplate?.(new URL(file, new URL('/supervidplayer/', location.origin)));
      if (template) host.append(template.content.cloneNode(true));
    }
    remember(host);
    if (force) unmount(host, { keepInclude: true });
    if (name !== 'sidebar' && host.firstElementChild && (states.has(host) || !host.hasAttribute('data-component-url'))) {
      const success = await initialize(host);
      const state = states.get(host);
      if (!success || !state || state.controller.signal.aborted) return false;
      if (!state.adopted) { renderer.adopt(host, file, originals.get(host)); state.adopted = true; }
      return true;
    }
    host.setAttribute('component-base', '/supervidplayer/'); host.setAttribute('component-render', file);
    await renderer.mount(host, { loadMs: 0, stage: false });
    return true;
  }
  function unmount(host, { keepInclude = false } = {}) {
    states.get(host)?.controller.abort(); states.delete(host);
    if (host.hasAttribute('data-component-url')) window.SVPRender?.unmount(host);
    else host.dispatchEvent(new Event('component-loading'));
    if (originals.has(host)) host.innerHTML = originals.get(host);
    if (!keepInclude) host.removeAttribute('data-svp-page-active');
    for (const attr of [...host.attributes]) if (/^data-svp-.+-(?:ready|initialized)$/.test(attr.name)) host.removeAttribute(attr.name);
  }
  async function early(host, name) {
    if (!host || !earlyRoutes.has(name)) return;
    host.setAttribute('data-svp-page-active', 'components/' + name + '.html');
    await initialize(host);
  }
  for (const host of document.querySelectorAll('.svp-body > main, [data-svp-search-component], [data-svp-startup-component]')) remember(host);
  window.SVPPages = Object.freeze({ ready, maxInstances: 10, mount, unmount, early, render: host => mount(host, { force: true }), host: (script, selector) => script?.closest(selector) ?? window.SVPRender?.host(script, selector) });
})();
