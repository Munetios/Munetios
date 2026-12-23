(() => {
  'use strict';
  const host = window.SVPPages.host(document.currentScript, '[data-svp-games-view], [data-svp-game-view]');
  if (!host || host.hasAttribute('data-svp-games-ready')) return;
  host.setAttribute('data-svp-games-ready', '');
  const lifecycle = new AbortController(), { signal } = lifecycle;
  host.addEventListener('component-loading', () => lifecycle.abort(), { once: true });
  const ui = window.MunetiosExpressive, games = window.SVPGames, api = window.SVPApi;
  const root = host.querySelector('[data-games-root], [data-game-root]');
  const finish = () => { root.setAttribute('aria-busy', 'false'); ui.enhance(root); ui.translate(root); };
  const failure = error => { if (!signal.aborted) { ui.toast(window.SVPErrors.text(error, 'videosLoad'), { type: 'error' }); finish(); } };
  if (root.matches('[data-games-root]')) {
    const search = root.querySelector('[data-games-search]'), list = root.querySelector('[data-games-list]'), more = root.querySelector('[data-games-more]');
    let entries = [], shown = 0;
    function paint(reset = true) {
      if (reset) { shown = 0; list.replaceChildren(); }
      const needle = search.value.trim().toLocaleLowerCase(), matches = entries.filter(game => [game.title, ...(game.aliases || [])].join(' ').toLocaleLowerCase().includes(needle));
      list.append(...matches.slice(shown, shown + 48).map(games.card)); shown += 48; more.hidden = shown >= matches.length;
      root.querySelector('[data-games-empty]').hidden = matches.length > 0; finish();
    }
    search.addEventListener('input', () => paint(), { signal }); more.addEventListener('click', () => paint(false), { signal });
    games.loadVisible().then(result => { if (!signal.aborted) { entries = result; paint(); } }).catch(failure);
  } else {
    const id = decodeURIComponent(location.pathname.split('/').filter(Boolean).at(-1)), list = root.querySelector('[data-game-videos]'), more = root.querySelector('[data-game-more]'), follow = root.querySelector('[data-game-follow]');
    let cursor = '', following = false, count = 0, tab = 'videos', generation = 0;
    const seen = new Set();
    function paintFollow() { games.paintFollow(follow, following); }
    async function loadVideos(append = false) {
      const current = ++generation; const params = new URLSearchParams({ tab }); window.SVPPreferences?.apply(params); if (append && cursor) params.set('cursor', cursor);
      const data = await api.request('videosLoad', '/games/' + encodeURIComponent(id) + '/videos?' + params, { signal });
      if (signal.aborted) return;
      if (!append) { list.replaceChildren(); count = 0; seen.clear(); }
      const cards = (data.videos || []).filter(video => { if (seen.has(video.id)) return false; seen.add(video.id); return true; }).map(video => window.SVPVideos.card(video, { context: 'game' }));
      list.append(...cards); count += cards.length; root.querySelector('[data-game-empty]').hidden = count > 0;
      cursor = data.nextCursor && data.nextCursor !== cursor ? data.nextCursor : ''; more.hidden = !cursor; finish();
    }
    root.querySelectorAll('[data-game-tab]').forEach(button => button.addEventListener('click', () => { tab = button.dataset.gameTab; cursor = ''; root.querySelectorAll('[data-game-tab]').forEach(item => item.setAttribute('aria-selected', String(item === button))); loadVideos().catch(failure); }, { signal }));
    more.addEventListener('click', () => { more.disabled = true; loadVideos(true).catch(failure).finally(() => { more.disabled = false; }); }, { signal });
    follow.addEventListener('click', async () => {
      follow.disabled = true;
      try { const result = await api.request('follow', '/games/' + encodeURIComponent(id) + '/follow', { method: 'POST', body: { follow: !following }, signal }); following = result.following; paintFollow(); }
      catch (error) { if (!signal.aborted) ui.toast(ui.t(error.status === 401 ? 'signIn' : 'couldNotLoad'), { type: 'error' }); }
      finally { follow.disabled = false; }
    }, { signal });
    api.request('videosLoad', '/games/' + encodeURIComponent(id), { signal }).then(async data => {
      if (signal.aborted) return;
      const title = root.querySelector('[data-game-title]'); title.removeAttribute('data-mx-i18n'); title.textContent = data.game.title; document.title = data.game.title + ' · SuperVidPlayer';
      for (const [key, source] of [['banner', data.game.banner], ['icon', data.game.icon]]) { const image = root.querySelector('[data-game-' + key + ']'); image.src = source; image.hidden = false; }
      following = data.following; paintFollow(); await loadVideos();
    }).catch(failure);
  }
})();
