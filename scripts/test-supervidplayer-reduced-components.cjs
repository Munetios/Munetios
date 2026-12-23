'use strict';
const assert = require('node:assert/strict');
const express = require('express');
const path = require('node:path');
const { chromium } = require(require.resolve('playwright', { paths: [process.env.NODE_PATH || __dirname] }));
(async () => {
  const root = path.resolve(__dirname, '..'), app = express();
  let baseVideo;
  app.get(/^\/supervidplayer\/(?:home|search|watch|shorts|settings|leaderboard|channel)$/, (_, res) => res.sendFile(path.join(root, 'supervidplayer/index.html')));
  const apiRequests = [];
  app.use('/api', async (req, res) => {
    apiRequests.push(req.method + ' ' + req.path);
    if (req.method !== 'GET') return res.json({});
    if (req.path.endsWith('/shorts')) return res.json({ videos: [{ ...baseVideo, width: 360, height: 640, kind: 'short', format: 'short', isShort: true }], nextCursor: null });
    try { const r = await fetch('https://video.munetios.com/api' + req.url); res.status(r.status).type(r.headers.get('content-type') || 'application/json').send(Buffer.from(await r.arrayBuffer())); }
    catch { res.status(503).json({ error: 'unavailable' }); }
  });
  app.use(express.static(root));
  const server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const origin = process.env.SVP_REDUCED_ORIGIN || 'http://127.0.0.1:' + server.address().port;
  baseVideo = (await (await fetch('https://video.munetios.com/api/supervidplayer/watch?video=3&safevideo=off')).json()).video;
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    for (const route of ['home', 'search?q=must-not-render', 'leaderboard', 'channel?tab=posts', 'settings#advanced', 'watch?v=3', 'shorts']) {
      const ctx = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 1280, height: 900 } });
      const page = await ctx.newPage(), errors = [];
      page.on('request', request => { const url = new URL(request.url()); if (url.pathname.startsWith('/api/')) apiRequests.push(request.method() + ' ' + url.pathname); });
      await page.route('**/api/supervidplayer/shorts?*', route => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ videos: [{ ...baseVideo, width: 360, height: 640, kind: 'short', format: 'short', isShort: true }], nextCursor: null }) }));
      await page.route('**/api/supervidplayer/watch', route => route.request().method() === 'POST' ? route.fulfill({ contentType: 'application/json', body: '{}' }) : route.continue());
      page.on('pageerror', e => { errors.push(e.message); console.error(e.stack); });
      let release;
      const gate = new Promise(resolve => { release = resolve; });
      await page.route('**/svp-render.js*', async r => { await gate; return r.continue(); });
      try {
        await page.goto(origin + '/supervidplayer/' + route, { waitUntil: 'commit' });
        await page.waitForFunction(() => window.SVPInitial);
        await page.evaluate(async () => { await SVPInitial.ready; await SVPSettings.ready;  for (const modal of document.querySelectorAll('.mu-modal:not([hidden])')) MunetiosUI.closeModal(modal); });
        assert.equal(await page.locator('#svpSidebar > *').count(), 0);
        assert.equal(await page.locator('[data-svp-startup-component=topbar] [data-svp-notifications-open]').isVisible(), false);
        assert.equal(await page.locator('[data-svp-startup-component=topbar] [data-svp-voice-open]').first().isVisible(), true);
        if (route === 'home') {
          assert.ok(await page.locator('[data-svp-home-view] [data-svp-feed-results] .mx-skeleton').count());
          assert.equal(await page.locator('#svpSuggestFeedbackDialog').count(), 0);
          await page.locator('[data-mx-sidebar-toggle=svpSidebar]').click();
          assert.equal(await page.locator('#svpSidebar > *').count(), 0);
          await page.keyboard.press('Escape');
        } else if (route.startsWith('search')) {
          assert.equal(await page.locator('.svp-search input').first().inputValue(), '');
          assert.equal(await page.getByText('must-not-render', { exact: true }).count(), 0);
          assert.ok(await page.locator('[data-svp-search-view] .mx-skeleton').count());
        } else if (route === 'leaderboard') {
          assert.equal(await page.locator('.svp-lib-tabs [role=tab]').count(), 4);
          assert.ok(await page.locator('.svp-lib-chips button').count() > 5);
          assert.ok(await page.locator('.svp-trend-skeleton').count());
        } else if (route.startsWith('channel')) {
          assert.equal(await page.locator('[data-ch-tabs] [role=tab]').count(), 5);
          assert.equal(await page.locator('[data-ch-tabs]').isVisible(), true);
          assert.equal(await page.locator('[data-ch-composer]').isVisible(), true);
          assert.ok(await page.locator('[data-ch-posts] .mx-skeleton').count());
        } else if (route.startsWith('settings')) await page.locator('[data-setting="micSound.stopSecond"] input').waitFor({ state: 'attached' });
        else if (route.startsWith('watch')) {
          await page.locator('[data-watch-title]').filter({ hasText: /./ }).waitFor();
          await page.waitForFunction(() => document.querySelector('[data-watch-player] video')?.readyState >= 2);
          assert.equal(await page.locator('[data-watch-share]').isVisible(), true);
          assert.equal(await page.locator('[data-watch-secondary]').isVisible(), false);
          assert.equal(await page.locator('[data-watch-download]').isVisible(), false);
          assert.equal(await page.locator('[data-watch-channel]').getAttribute('href'), null);
        } else if (route === 'shorts') {
          await page.waitForFunction(() => document.querySelector('.svp-short-video')?.readyState >= 2);
          assert.ok(await page.locator('.svp-short button').count());
        }
        assert.equal(await page.locator('[data-svp-fallback-key]').count(), 0);
        assert.deepEqual(errors, []);
        console.log('PASS reduced real component', route);
        const identity = await page.evaluate(() => { window.__originalTopbarInput = document.querySelector('.svp-search input'); window.__originalPlayer = document.querySelector('[data-watch-player] video'); return true; });
        release();
        await page.waitForFunction(() => window.SVPShell);
        await page.locator('#svpSidebar a').first().waitFor({ state: 'attached' });
        assert.equal(await page.evaluate(() => __originalTopbarInput === document.querySelector('.svp-search input')), identity);
        if (route.startsWith('watch')) assert.equal(await page.evaluate(() => __originalPlayer === document.querySelector('[data-watch-player] video')), true);
        assert.deepEqual(errors, []);
        console.log('PASS renderer promotes existing DOM', route);
      } finally { release(); await ctx.close(); }
    }
    const mobile = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 390, height: 844 } });
    const page = await mobile.newPage();
    await page.route('**/svp-render.js*', route => route.abort());
    await page.goto(origin + '/supervidplayer/home', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.SVPInitial);
    await page.evaluate(async () => { await SVPSettings.ready; for (const modal of document.querySelectorAll('.mu-modal:not([hidden])')) MunetiosUI.closeModal(modal); });
    await page.locator('[data-mx-search-open=svpSearchBar]').click();
    await page.locator('#svpSearchBar').waitFor();
    assert.equal(await page.locator('#svpSearchBar [data-svp-voice-open]').isVisible(), true);
    assert.equal(await page.locator('#svpSearchBar [data-mx-search-close]').isVisible(), true);
    await page.locator('#svpSearchBar input').fill('guide');
    await page.locator('#svpSearchBar [type=submit]').click();
    await page.waitForURL('**/search?q=guide', { waitUntil: 'commit' });
    assert.equal(await page.locator('[data-svp-search-ready]').count(), 0);
    assert.equal(await page.locator('#svpSidebar > *').count(), 0);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await mobile.close();
    console.log('PASS blocked renderer on mobile keeps existing Close/Mic controls and permits reduced Search navigation');
  } finally { await browser.close(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
})().catch(e => { console.error(e); process.exitCode = 1; });
