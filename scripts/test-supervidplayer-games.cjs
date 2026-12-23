'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const express = require('express');
const { chromium } = require(require.resolve('playwright', { paths: [process.env.NODE_PATH || __dirname] }));
const catalog = require('../supervidplayer/games/catalog.json');
(async () => {
  const app = express(); app.use(express.json());
  app.get(/^\/supervidplayer\/(?:games|game\/[^/]+)$/, (_req, res) => res.sendFile(path.resolve(__dirname, '../supervidplayer/index.html')));
  const game = catalog.find(game => game.id === 'steam-322170'); let following = false;
  app.use('/api', (req, res) => {
    if (req.path.endsWith('/games')) return res.json({ games: catalog.slice(Number(req.query.cursor) || 0, (Number(req.query.cursor) || 0) + 100), nextCursor: (Number(req.query.cursor) || 0) + 100 < catalog.length ? String((Number(req.query.cursor) || 0) + 100) : null });
    if (req.path.endsWith('/games/steam-322170/follow')) { following = req.body.follow; return res.json({ following }); }
    if (req.path.endsWith('/games/steam-322170/videos')) return res.json({ videos: [{ id: 'game-qa', title: 'Geometry Dash QA video', channelId: 'qa', channelName: 'QA', thumbnail: game.banner, durationSeconds: 30, game }], nextCursor: null });
    if (req.path.endsWith('/games/steam-322170')) return res.json({ game, following });
    return res.json({ accountId: 'qa', settings: { historyChoiceMade: true }, account: null, accounts: [], channels: [], videos: [], items: [], notifications: [], total: 0, nextCursor: null });
  });
  app.use(express.static(path.resolve(__dirname, '..')));
  const server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const origin = process.env.SVP_GAMES_ORIGIN || 'http://127.0.0.1:' + server.address().port;
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage({ serviceWorkers: 'block' }), errors = [];
    page.on('pageerror', error => errors.push(error.message));
    if (process.env.SVP_GAMES_ORIGIN) await page.route('**/api/**', async route => { const url = new URL(route.request().url()); const response = await route.fetch({ url: 'http://127.0.0.1:' + server.address().port + url.pathname + url.search }); await route.fulfill({ response }); });
    await page.goto(origin + '/supervidplayer/games');
    const search = page.locator('[data-svp-games-view] [data-games-search]'); await search.fill('Geometry Dash');
    await page.locator('[data-svp-games-view] a[href="/supervidplayer/game/steam-322170"]').click();
    await page.locator('[data-game-title]').filter({ hasText: 'Geometry Dash' }).waitFor();
    await page.getByText('Geometry Dash QA video', { exact: true }).waitFor();
    assert.equal(await page.locator('[data-game-follow] icon, [data-game-follow] svg, [data-game-follow] img').count() > 0, true);
    assert.equal(await page.locator('[data-game-tab]').count(), 2);
    assert.equal(await page.locator('[data-game-banner]').evaluate(image => image.complete && image.naturalWidth > 0), true);
    await page.locator('[data-game-follow]').click(); await page.getByRole('button', { name: 'Following', exact: true }).waitFor();
    await page.reload(); await page.getByRole('button', { name: 'Following', exact: true }).waitFor();
    for (let index = 0; index < 4; index++) {
      await page.evaluate(() => SVPShell.navigate('/supervidplayer/games'));
      await search.waitFor(); await search.fill('Geometry Dash');
      await page.locator('[data-svp-games-view] a[href="/supervidplayer/game/steam-322170"]').click();
      await page.getByText('Geometry Dash QA video', { exact: true }).waitFor();
      assert.equal(await page.locator('[data-svp-game-view] [data-game-root]').count(), 1);
      assert.equal(await page.locator('[data-svp-game-view] [data-game-videos] > *').count(), 1);
    }
    await page.evaluate(() => {
      const picker = SVPGames.picker({ category: 'gaming' }, patch => { window.gameSelection = patch; }); document.body.append(picker); window.gamePicker = picker;
    });
    await page.waitForFunction(() => document.querySelector('body > .mu-field select')?.options.length > 1000);
    await page.locator('body > .mu-field select').selectOption('steam-322170', { force: true });
    assert.equal(await page.evaluate(() => gameSelection.gameId), 'steam-322170');
    assert.equal(await page.locator('body > .mu-field .mu-game-card img').getAttribute('src'), game.icon);
    assert.deepEqual(errors, []);
    console.log('PASS searchable 1,204-game catalog, artwork, game-specific videos, follow/reload, repeat navigation without duplicate DOM, and game picker');
  } finally { await browser.close(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
})().catch(error => { console.error(error); process.exitCode = 1; });
