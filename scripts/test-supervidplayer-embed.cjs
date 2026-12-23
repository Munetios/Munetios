'use strict';
const assert = require('node:assert/strict');
const express = require('express');
const path = require('node:path');
const { chromium } = require(require.resolve('playwright', { paths: [process.env.NODE_PATH || __dirname] }));
(async () => {
  const app = express();
  app.use('/api', async (req, res) => {
    if (req.method !== 'GET') return res.json({});
    try {
      const upstream = await fetch('https://video.munetios.com/api' + req.url);
      res.status(upstream.status).set('Content-Type', upstream.headers.get('Content-Type') || 'application/json').send(Buffer.from(await upstream.arrayBuffer()));
    } catch { res.status(503).json({ error: 'unavailable' }); }
  });
  app.use(express.static(path.resolve(__dirname, '..')));
  const server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const origin = process.env.SVP_EMBED_ORIGIN || 'http://127.0.0.1:' + server.address().port;
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const context = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 1000, height: 700 } });
    const page = await context.newPage(), errors = [];
    page.on('pageerror', e => { errors.push(e.message); console.error(e.stack); });
    await page.goto(origin + '/supervidplayer/embed/?v=3&muted=1&loop=1&t=2');
    await page.waitForFunction(() => window.SVPEmbedPlayer?.media.readyState >= 2, { timeout: 30000 });
    assert.ok(await page.locator('[data-embed-title]').textContent());
    assert.ok(await page.locator('[data-embed-channel]').textContent());
    await page.evaluate(() => SVPEmbedPlayer.play());
    await page.waitForFunction(() => SVPEmbedPlayer.media.currentTime > 3);
    assert.equal(await page.evaluate(() => SVPEmbedPlayer.media.loop), true);
    await page.evaluate(() => { SVPEmbedPlayer.media.pause(); SVPEmbedPlayer.setRate(1.5); SVPEmbedPlayer.seekTo(5); SVPEmbedPlayer.buttons.settings.click(); });
    assert.equal(await page.evaluate(() => SVPEmbedPlayer.media.playbackRate), 1.5);
    await page.setViewportSize({ width: 390, height: 220 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    assert.deepEqual(errors, []);
    console.log('PASS embedded playback, title/channel, loop, seek, speed, settings and responsive frame');
    await page.setViewportSize({ width: 1000, height: 900 });
    await page.goto(origin + '/supervidplayer/');
    await page.waitForFunction(() => window.SVPEmbed && window.SVPPosts);
    await page.evaluate(() => SVPPosts.share({ url: location.origin + '/supervidplayer/watch?v=3', title: 'QA embed' }));
    await page.locator('[data-share-embed]').click();
    const iframe = page.locator('[data-embed-preview]');
    await iframe.waitFor();
    await page.locator('label').filter({ has: page.locator('[data-embed-option=Loop]') }).click();
    await page.locator('[data-embed-start]').fill('5');
    await page.locator('[data-embed-start]').dispatchEvent('change');
    const code = await page.locator('[data-embed-code]').inputValue();
    assert.match(code, /<iframe/); assert.match(code, /loop=1/); assert.match(code, /t=5/);
    await page.frameLocator('[data-embed-preview]').locator('[data-embed-title]').filter({ hasText: /./ }).waitFor();
    await page.locator('.svp-embed-dialog [data-mu-close]').click();
    await page.waitForFunction(() => !document.querySelector('[data-embed-preview]') || document.querySelector('[data-embed-preview]').src === 'about:blank');
    console.log('PASS Share → Embed, real iframe preview, options, code and playback cleanup');
    const external = await context.newPage();
    await external.setContent('<iframe title="External embed" width="560" height="315" src="' + origin + '/supervidplayer/embed/?v=3&amp;muted=1" allow="autoplay; fullscreen; picture-in-picture" allowfullscreen></iframe>');
    await external.frameLocator('iframe').locator('[data-embed-title]').filter({ hasText: /./ }).waitFor();
    console.log('PASS embedding from an external parent document');
    await context.close();
  } finally { await browser.close(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
})().catch(error => { console.error(error); process.exitCode = 1; });
