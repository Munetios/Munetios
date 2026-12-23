(() => {
  'use strict';
  window.SVPOverlays?.mount();
  const skeleton = document.querySelector('[data-svp-home-view] [data-svp-skeleton]');
  function fill(target, count = 3) {
    if (!target || !skeleton || target.childElementCount) return;
    for (let i = 0; i < count; i++) target.append(window.SVPVideos?.skeleton ? window.SVPVideos.skeleton('grid') : skeleton.content.lastElementChild.cloneNode(true));
  }
  function paint() {
    const home = document.querySelector('[data-svp-home-view]');
    if (!home.hasAttribute('data-svp-home-initialized')) {
      home.querySelector('[data-svp-feed-state]').hidden = true;
      home.querySelector('[data-svp-feed-content]').hidden = false;
      fill(home.querySelector('[data-svp-feed-results]'), 6);
    }
    const search = document.querySelector('[data-svp-search-view]');
    if (!search.querySelector('[data-svp-search-ready]')) {
      const placeholder = search.querySelector('[data-svp-search-placeholder]');
      const list = search.querySelector('[data-svp-result-list]');
      if (placeholder && list && !list.childElementCount) for (let i = 0; i < 3; i++) list.append(placeholder.content.lastElementChild.cloneNode(true));
    }
  }
  let current = null;
  let finishPrimary;
  const primaryRoute = ['watch', 'shorts'].includes(window.SVPEntry.route());
  const primary = primaryRoute ? new Promise(resolve => { finishPrimary = resolve; }) : Promise.resolve();
  let primaryTimer;
  if (primaryRoute) {
    primaryTimer = setTimeout(() => finishPrimary(), 10000);
    document.addEventListener('loadeddata', event => {
      if (!(event.target instanceof HTMLVideoElement) || !event.target.closest('[data-svp-watch-view], [data-svp-shorts-view]')) return;
      clearTimeout(primaryTimer); finishPrimary();
    }, true);
  }
  async function activate() {
    if (window.SVPShell) return;
    const name = window.SVPEntry.route();
    const host = document.querySelector('[data-svp-' + name + '-view]');
    if (!host) return;
    if (current && current !== host && current.hasAttribute('data-svp-page-active')) window.SVPPages.unmount(current);
    current = host;
    paint();
    if (window.SVPEntry.delayed && !["watch", "shorts"].includes(name)) await window.SVPEntry.pagesReady;
    if (current !== host || window.SVPShell) return;
    await window.SVPPages.early(host, name);
  }
  window.SVPInitial = { fill, ready: activate(), primary };
  document.dispatchEvent(new Event('svp-initial-ready'));
  window.MunetiosExpressive.enhance(document.body);
  window.MunetiosExpressive.translate(document.body);
  document.querySelectorAll('.mu-topbar-search').forEach(form => window.MunetiosUI.enhanceTopbarSearch(form));
  window.addEventListener('svp-early-route', () => { void activate(); });
  document.addEventListener('svp-render-ready', () => {
    document.documentElement.removeAttribute('data-svp-before-render');
    if (!window.SVPEntry.delayed) document.documentElement.removeAttribute('data-svp-delay-icons');
    window.SVPPosts?.preloadNotes();
  }, { once: true });
  let attempts = 0, timer;
  let rendererStageReady = !window.SVPEntry.delayed;
  Promise.resolve(window.SVPEntry.pagesReady).then(() => { rendererStageReady = true; });
  function recover() {
    if (!rendererStageReady) { Promise.resolve(window.SVPEntry.pagesReady).then(recover); return; }
    if (window.SVPRender || attempts >= 2) return;
    clearTimeout(timer); attempts++;
    const script = document.createElement('script');
    script.src = '/supervidplayer/svp-render.js?retry=' + attempts;
    script.async = true; script.onerror = () => script.remove(); document.head.append(script);
    timer = setTimeout(recover, 10000);
  }
  document.querySelector('script[src="/supervidplayer/svp-render.js"]')?.addEventListener('error', recover, { once: true });
  if (window.SVPEntry.rendererFailed) recover();
  else Promise.resolve(window.SVPEntry.pagesReady).then(() => { if (!window.SVPRender) timer = setTimeout(recover, 10000); });
  document.addEventListener('svp-render-ready', () => clearTimeout(timer), { once: true });
})();
