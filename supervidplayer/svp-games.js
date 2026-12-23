(() => {
  'use strict';
  if (window.SVPGames) return;
  let catalog;
  const ui = window.MunetiosExpressive;
  const load = () => catalog ||= fetch('/supervidplayer/games/catalog.json').then(response => { if (!response.ok) throw new Error('catalog_unavailable'); return response.json(); }).catch(error => { catalog = null; throw error; });
  const url = game => '/supervidplayer/game/' + encodeURIComponent(game.id);
  function card(game) {
    const link = document.createElement('a'); link.href = url(game); link.className = 'mu-game-card mx-card mx-card-interactive';
    const image = document.createElement('img'); image.src = game.icon; image.alt = ''; image.loading = 'lazy'; image.width = image.height = 64; image.className = 'mu-avatar';
    const text = document.createElement('span'); text.textContent = game.title; text.dir = 'auto';
    link.append(image, text); return link;
  }
  async function loadVisible() { const entries = []; let cursor = ''; do { const params = new URLSearchParams({ limit: '100' }); window.SVPPreferences?.apply(params); if (cursor) params.set('cursor', cursor); const result = await window.SVPApi.request('videosLoad', '/games?' + params); entries.push(...result.games); cursor = result.nextCursor; } while (cursor); return entries; }
  function paintFollow(button, following) {
    button.className = following ? 'mx-btn mx-btn-tonal' : 'mx-btn mx-btn-filled';
    const label = document.createElement('span'); label.className = 'svp-follow-label'; label.dataset.mxI18n = following ? 'svpChFollowing' : 'svpChFollow';
    button.removeAttribute('data-mx-i18n'); button.replaceChildren(ui.icon(following ? 'user-check' : 'user-plus'), label);
    button.dataset.mxI18nLabel = label.dataset.mxI18n; button.setAttribute('data-tooltip', ''); button.setAttribute('aria-pressed', String(following)); ui.translate(button);
  }
  function picker(video, onChange) {
    const box = document.createElement('div'); box.className = 'mu-field'; box.hidden = video.category !== 'gaming';
    const label = document.createElement('span'); label.className = 'mu-field-label'; label.textContent = ui.t('svpGame');
    const search = document.createElement('input'); search.type = 'search'; search.className = 'mu-input'; search.placeholder = ui.t('svpGamesSearch'); search.setAttribute('aria-label', ui.t('svpGamesSearch'));
    const select = document.createElement('select'); select.className = 'mu-select'; select.setAttribute('aria-label', ui.t('svpGame'));
    select.append(new Option(ui.t('svpGameAutomatic'), ''));
    const preview = document.createElement('div'); preview.className = 'mu-list';
    const help = document.createElement('p'); help.className = 'mu-muted'; help.textContent = ui.t('svpGameDetectionHelp');
    box.append(label, search, select, preview, help);
    window.MunetiosUI.enhanceSelect(select);
    let entries = [], selected = video.gameId || video.game?.id || video.gameDetection?.gameId || '';
    function paint() {
      const needle = search.value.trim().toLocaleLowerCase();
      select.replaceChildren(new Option(ui.t('svpGameAutomatic'), ''), ...entries.filter(game => game.id === selected || [game.title, ...(game.aliases || [])].join(' ').toLocaleLowerCase().includes(needle)).map(game => new Option(game.title, game.id)));
      select.value = selected;
      if (!select._mu) window.MunetiosUI.enhanceSelect(select);
      select.dispatchEvent(new Event('change'));
      preview.replaceChildren(); const game = entries.find(game => game.id === selected); if (game) preview.append(card(game));
      ui.enhance(box);
    }
    select.addEventListener('change', event => { if (!event.isTrusted && select.value === selected) return; selected = select.value; onChange({ gameId: selected || null }); preview.replaceChildren(); const game = entries.find(game => game.id === selected); if (game) preview.append(card(game)); });
    search.addEventListener('input', paint);
    load().then(games => { entries = games; paint(); }).catch(() => { help.textContent = ui.t('couldNotLoad'); });
    box.setCategory = category => { box.hidden = category !== 'gaming'; };
    return box;
  }
  window.SVPGames = Object.freeze({ load, loadVisible, paintFollow, url, card, picker });
})();
