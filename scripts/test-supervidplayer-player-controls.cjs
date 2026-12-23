'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const express = require('express');
const { chromium } = require(require.resolve('playwright', { paths: [process.env.NODE_PATH || __dirname] }));
const app = express();
const root = path.resolve(__dirname, '..');
app.get(/^\/supervidplayer\/(?:settings|shorts|watch)$/, (_, res) => res.sendFile(path.join(root, 'supervidplayer/index.html')));
app.use(express.static(root));
(async () => {
  const server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const origin = process.env.SVP_TEST_ORIGIN || 'http://127.0.0.1:' + server.address().port;
  const browser = await chromium.launch({ headless: true, channel: 'chrome' });
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, serviceWorkers: 'block' });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      const short = id => ({ id, title: id, status: 'failed', kind: 'short', durationSeconds: 30, width: 720, height: 1280, channelName: 'Fixture', visibility: 'public', selectedReaction: null, likeCount: 0, dislikeCount: 0 });
      if (url.pathname === '/api/supervidplayer/shorts') return route.fulfill({ json: { videos: [short('short-a'), short('short-b')], nextCursor: null } });
      if (url.pathname === '/api/supervidplayer/watch') return route.fulfill({ json: { video: short(url.searchParams.get('video') || 'short-a') } });
      if (url.pathname === '/api/supervidplayer/captions') return route.fulfill({ json: { tracks: [] } });
      if (url.pathname.startsWith('/api/')) return route.fulfill({ json: { accountId: 'qa', settings: { historyChoiceMade: true }, account: null, accounts: [], channels: [], videos: [], posts: [], items: [], total: 0, nextCursor: null } });
      return route.continue();
    });
    await page.goto(origin + '/supervidplayer/settings');
    await page.waitForFunction(() => window.SVPPlayer && window.SVPVideos && SVPSettings.isIdentityReady());
    await page.evaluate(() => {
      const content = document.querySelector('[data-svp-settings-view]');
      const panel = document.createElement('section');
      panel.id = 'controls-test';
      panel.className = 'svp-video-grid';
      content.append(panel);
      window.selectedVideos = [];
      for (const id of ['first-video', 'second-video']) {
        panel.append(SVPVideos.card({ id, title: id, durationSeconds: 120 }, { context: 'watch', sendMoment: () => selectedVideos.push(id) }));
      }
      const host = document.createElement('div');
      host.id = 'time-test';
      content.append(host);
      window.testPlayer = new SVPPlayer(host, { editorPreview: true });
      Object.defineProperty(testPlayer.media, 'duration', { configurable: true, value: 120 });
      Object.defineProperty(testPlayer.media, 'currentTime', { configurable: true, writable: true, value: 30 });
      testPlayer.tick();
    });
    const time = page.locator('#time-test .svp-time');
    assert.equal(await time.innerText(), '0:30 / 2:00');
    await time.click();
    assert.equal(await time.innerText(), '-1:30 / 2:00');
    assert.match(await time.getAttribute('aria-label'), /Time left: 1:30/);
    assert.equal(await page.evaluate(() => testPlayer.media.paused), true);
    await page.evaluate(() => { testPlayer.media.currentTime = 90; testPlayer.tick(); });
    assert.equal(await time.innerText(), '-0:30 / 2:00');
    await time.press('Enter');
    assert.equal(await time.innerText(), '1:30 / 2:00');
    await time.press('Space');
    assert.equal(await time.innerText(), '-0:30 / 2:00');
    await page.evaluate(() => { testPlayer.media.currentTime = 121; testPlayer.tick(); });
    assert.equal(await time.innerText(), '-0:00 / 2:00');
    assert.equal(await page.evaluate(() => testPlayer.media.paused), true);
    console.log('PASS timestamp toggles elapsed/time left by click, Enter and Space, updates after seeking, and clamps at zero');

    await page.evaluate(() => {
      const host = document.createElement('div');
      document.querySelector('[data-svp-settings-view]').append(host);
      const player = new SVPPlayer(host, { editorPreview: true });
      if (!player.showRemaining) throw new Error('Time display preference was not remembered');
      player.destroy(); host.remove();
    });
    const buttons = page.locator('#controls-test .svp-card-menu');
    await buttons.nth(0).click();
    await buttons.nth(1).click();
    assert.equal(await page.locator('[data-mx-panel-menu]').count(), 2);
    await buttons.nth(0).click();
    assert.equal(await page.locator('[data-mx-panel-menu]').count(), 3);
    await page.evaluate(() => {
      const menus = [...document.querySelectorAll('[data-mx-panel-menu]')];
      if (new Set(menus.map(menu => menu.id)).size !== 3) throw new Error('Duplicate menu IDs');
      menus[1].querySelector('[data-value="send-moment"]').click();
    });
    assert.equal(await page.locator('[data-mx-panel-menu]').count(), 2);
    assert.deepEqual(await page.evaluate(() => selectedVideos), ['second-video']);
    await page.evaluate(() => document.querySelector('[data-mx-panel-menu] [data-value="send-moment"]').click());
    assert.deepEqual(await page.evaluate(() => selectedVideos), ['second-video', 'first-video']);
    await page.locator('[data-mx-panel-menu] .mx-menu-item:not([hidden])').first().press('Escape');
    assert.equal(await page.locator('[data-mx-panel-menu]').count(), 0);
    console.log('PASS menus on different real video cards coexist, repeated opens create independent menus, and actions keep the correct video');
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(await time.isVisible(), false);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await page.evaluate(() => testPlayer.destroy());
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto(origin + '/supervidplayer/shorts');
    await page.locator('.svp-short [data-mx-menu="svpShortsMenu"]').nth(1).waitFor({ state: 'attached' });
    await page.evaluate(() => {
      window.copiedShorts = [];
      Object.defineProperty(navigator.clipboard, 'writeText', { configurable: true, value: async text => { copiedShorts.push(text); } });
      document.querySelectorAll('.svp-short [data-mx-menu="svpShortsMenu"]').forEach(button => button.click());
    });
    assert.equal(await page.locator('[data-mx-panel-menu]').count(), 2);
    await page.evaluate(() => {
      const menus = [...document.querySelectorAll('[data-mx-panel-menu]')];
      menus[0].querySelector('[data-value="copy"]').click();
      menus[1].querySelector('[data-value="copy"]').click();
    });
    assert.deepEqual(await page.evaluate(() => copiedShorts.map(url => new URL(url).searchParams.get('v'))), ['short-a', 'short-b']);
    assert.equal(await page.locator('[data-mx-panel-menu]').count(), 0);
    console.log('PASS multiple Shorts menus retain separate video contexts');
    assert.deepEqual(errors, []);
    console.log('PASS narrow-player timestamp hiding and mobile layout are preserved');
    await context.close();
  } finally {
    await browser.close(); server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
