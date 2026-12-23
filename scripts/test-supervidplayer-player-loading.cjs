'use strict';
const assert = require('node:assert/strict');
const express = require('express');
const path = require('node:path');
const { chromium } = require(require.resolve('playwright', { paths: [process.env.NODE_PATH || __dirname] }));
(async () => {
  const app = express();
  app.get('/supervidplayer/watch', (_, res) => res.sendFile(path.resolve(__dirname, '../supervidplayer/index.html')));
  app.use('/api', async (req, res) => {
    if (req.method !== 'GET') return res.json({});
    try { const r = await fetch('https://video.munetios.com/api' + req.url); res.status(r.status).type(r.headers.get('Content-Type') || 'application/json').send(Buffer.from(await r.arrayBuffer())); }
    catch { res.status(503).json({ error: 'unavailable' }); }
  });
  app.use(express.static(path.resolve(__dirname, '..')));
  const server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const origin = process.env.SVP_LOADING_ORIGIN || 'http://127.0.0.1:' + server.address().port;
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const ctx = await browser.newContext({ serviceWorkers: 'block', userAgent: process.env.SVP_TEST_UA || undefined }), page = await ctx.newPage(), errors = [];
    page.on('pageerror', e => errors.push(e.message));
    let releaseMetadata, releaseMedia;
    const metadata = new Promise(resolve => { releaseMetadata = resolve; }), media = new Promise(resolve => { releaseMedia = resolve; });
    await page.route('**/svp-render.js*', route => route.abort());
    await page.route('**/api/supervidplayer/watch?*', async route => { await metadata; return route.continue(); });
    await page.route('**/api/supervidplayer/media/**', async route => { await media; return route.continue(); });
    await page.route('**/api/supervidplayer/watch', route => route.request().method() === 'POST' ? route.fulfill({ contentType: 'application/json', body: '{}' }) : route.continue());
    try {
      await page.goto(origin + '/supervidplayer/watch?v=3', { waitUntil: 'commit' });
      const player = page.locator('[data-watch-player]'), spinner = player.locator('.svp-player-spinner');
      await spinner.waitFor();
      const box = await player.boundingBox();
      assert.ok(box.width > 200 && box.height > 100);
      await page.locator('[data-svp-watch-ready]').waitFor();
      assert.equal(await spinner.isVisible(), true);
      assert.equal(await player.locator('[data-control=play]').isVisible(), true);
      console.log('PASS visible player and shared spinner before metadata arrives, including blocked renderer');
      releaseMetadata();
      await page.locator('[data-watch-title]').filter({ hasText: /./ }).waitFor();
      assert.equal(await spinner.isVisible(), true);
      assert.equal(await player.locator('.svp-big-play').isVisible(), false);
      releaseMedia();
      await page.waitForFunction(() => document.querySelector('[data-watch-player] video')?.readyState >= 3);
      await spinner.waitFor({ state: 'hidden' });
      assert.equal(await player.getAttribute('aria-busy'), null);
      assert.deepEqual(errors, []);
      console.log('PASS spinner stays while media is delayed and clears when video is ready');
      await page.unroute('**/api/supervidplayer/watch?*');
      await page.route('**/api/supervidplayer/watch?*', route => route.fulfill({ status: 403, contentType: 'application/json', body: '{"error":"unsafe_video"}' }));
      await page.reload({ waitUntil: 'commit' });
      await player.locator('.svp-player-error').waitFor();
      assert.equal(await spinner.isVisible(), false);
      console.log('PASS failed video replaces spinner with the existing error screen');
    } finally { releaseMetadata(); releaseMedia(); await ctx.close(); }
  } finally { await browser.close(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
})().catch(e => { console.error(e); process.exitCode = 1; });
