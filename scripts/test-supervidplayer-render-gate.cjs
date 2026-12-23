'use strict';
const assert = require('node:assert/strict');
const express = require('express');
const path = require('node:path');
const { chromium } = require(require.resolve('playwright', { paths: [process.env.NODE_PATH || __dirname] }));
(async () => {
  const app = express(), root = path.resolve(__dirname, '..');
  app.get(/^\/supervidplayer\/(?:home|search|settings|watch|channel|followers|playlists|downloads|history|leaderboard)$/, (_, res) => res.sendFile(path.join(root, 'supervidplayer/index.html')));
  app.use('/api', async (req, res) => {
    if (req.method !== 'GET') return res.json({});
    try { const r = await fetch('https://video.munetios.com/api' + req.url); res.status(r.status).type(r.headers.get('content-type') || 'application/json').send(Buffer.from(await r.arrayBuffer())); }
    catch { res.status(503).json({ error: 'unavailable' }); }
  });
  app.use(express.static(root));
  const server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const origin = process.env.SVP_GATE_ORIGIN || 'http://127.0.0.1:' + server.address().port;
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    for (const mode of ['blocked', 'delayed', 'failed']) {
      const context = await browser.newContext({ serviceWorkers: 'block' });
      const page = await context.newPage(), components = [], errors = [];
      let release;
      const gate = new Promise(resolve => { release = resolve; });
      let releaseComponents;
      const componentGate = new Promise(resolve => { releaseComponents = resolve; });
      let releaseVideo;
      const videoGate = new Promise(resolve => { releaseVideo = resolve; });
      if (mode === 'delayed') await page.route('**/api/supervidplayer/watch?*', async route => { await videoGate; await route.continue(); });
      page.on('pageerror', error => { errors.push(error.message); console.error(error.stack); });
      await page.route('**/svp-render.js*', async route => { if (mode === 'blocked') return route.abort(); if (mode === 'delayed') await gate; return route.continue(); });
      await page.route('**/components/**', async route => { if (mode === 'failed') return route.abort(); if (mode === 'delayed') await componentGate; return route.continue(); });
      page.on('request', request => { if (new URL(request.url()).pathname.includes('/components/')) components.push(request.url()); });
      try {
        const response = await page.goto(origin + '/supervidplayer/watch?v=3', { waitUntil: 'commit' });
        const html = await response.text();
        assert.ok(!html.includes('svp-page-sources') && !html.includes('svp-page-template-watch'));
        await page.waitForFunction(() => window.SVPPages && window.SVPSettings);
        assert.equal(await page.locator('[data-svp-startup-component=topbar] [data-svp-component-fallback]').isVisible(), true);
        assert.equal(await page.locator('[data-svp-startup-component=sidebar] > *').count(), 0);
        assert.equal(await page.locator('[data-svp-watch-view] [data-svp-component-fallback]').isVisible(), true);
        assert.equal(await page.locator('[data-watch]').count(), 0);
        if (mode !== 'failed') assert.deepEqual(components, []);
        console.log('PASS', mode, 'renderer keeps lightweight chrome and page fallbacks visible without embedded full components');
        if (mode === 'delayed') {
          release();
          await page.waitForFunction(() => window.SVPRender && document.querySelector('[data-svp-watch-view]').hasAttribute('aria-busy'));
          assert.equal(await page.locator('[data-svp-watch-view] [data-svp-component-fallback]').isVisible(), true);
          assert.equal(await page.locator('[data-svp-startup-component=topbar] [data-svp-component-fallback]').isVisible(), true);
          releaseComponents();
          await page.locator('[data-svp-watch-ready]').waitFor();
          assert.equal(await page.locator('[data-watch-share]').isVisible(), true);
          assert.equal(await page.locator('[data-watch-share]').getAttribute('data-mu-ripple'), '');
          assert.equal(await page.locator('.svp-player [data-control=play]').isVisible(), true);
          releaseVideo();
          await page.locator('[data-watch-title]').filter({ hasText: /./ }).waitFor();
          await page.locator('[data-svp-notifications-open]').waitFor();
          await page.locator('#svpSidebar').waitFor();
          await page.evaluate(async () => { await SVPSettings.ready; for (const modal of document.querySelectorAll('.mu-modal:not([hidden])')) MunetiosUI.closeModal(modal); });
          await page.evaluate(() => SVPShell.navigate('/supervidplayer/settings#advanced'));
          await page.locator('[data-setting="micSound.stopSecond"] input[type=file]').waitFor({ state: 'attached' });
          await page.evaluate(() => SVPShell.navigate('/supervidplayer/home'));
          await page.locator('[data-svp-home-initialized]').waitFor();
          await page.evaluate(() => SVPShell.navigate('/supervidplayer/search?q=guide'));
          await page.locator('[data-svp-search-ready]').waitFor();
          for (const name of ['channel', 'followers', 'playlists', 'downloads', 'shorts', 'trending', 'history', 'clips', 'liked', 'report-history']) {
            await page.evaluate(name => SVPShell.navigate('/supervidplayer/' + name), name);
            await page.locator('[data-svp-' + name + '-ready]').waitFor({ state: 'attached' });
          }
          assert.ok(components.some(url => url.endsWith('/components/topbar.html')));
          assert.ok(components.some(url => url.endsWith('/components/sidebar.html')));
          assert.deepEqual(errors, []);
          console.log('PASS renderer release fetches chrome and Watch; navigation through all library pages, Channel, Home, Search and Settings works');
        } else if (mode === 'failed') {
          await page.waitForFunction(() => window.SVPRender && !document.querySelector('[data-svp-watch-view]').hasAttribute('aria-busy'));
          assert.equal(await page.locator('[data-svp-watch-view] [data-svp-component-fallback]').isVisible(), true);
          assert.equal(await page.locator('[data-svp-startup-component=topbar] [data-svp-component-fallback]').isVisible(), true);
          assert.deepEqual(errors, []);
          console.log('PASS failed component requests retain visible fallbacks');
        }
      } finally { release(); releaseComponents(); releaseVideo(); await context.close(); }
    }
  } finally { await browser.close(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
})().catch(error => { console.error(error); process.exitCode = 1; });
