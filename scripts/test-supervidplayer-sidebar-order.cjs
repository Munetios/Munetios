'use strict';
const assert = require('node:assert/strict');
const express = require('express');
const path = require('node:path');
const { chromium } = require(require.resolve('playwright', { paths: [process.env.NODE_PATH || __dirname] }));
const app = express(), root = path.resolve(__dirname, '..');
app.get('/supervidplayer/settings', (_, res) => res.sendFile(path.join(root, 'supervidplayer/index.html')));
app.use(express.static(root));
(async () => {
  const server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const origin = process.env.SVP_TEST_ORIGIN || 'http://127.0.0.1:' + server.address().port;
  const browser = await chromium.launch({ headless: true, channel: 'chrome' });
  try {
    const context = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 1440, height: 1000 } });
    const page = await context.newPage(), errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (url.pathname.endsWith('/settings') && url.pathname.startsWith('/api/')) return route.fulfill({ status: 401, json: {} });
      if (url.pathname.startsWith('/api/')) return route.fulfill({ json: { account: null, accounts: [], channels: [], videos: [], items: [], total: 0 } });
      return route.continue();
    });
    await page.goto(origin + '/supervidplayer/settings#appearance');
    await page.waitForFunction(() => SVPSettings.isIdentityReady() && document.querySelector('#svpSidebar [data-svp-sidebar-id="trending"]'));
    await page.evaluate(async () => {
      await SVPOverlays.ready;
      SVPGuestHistory.setPaused(false);
      const choice = document.getElementById('svpWatchHistoryChoice');
      if (choice && !choice.hidden) MunetiosUI.closeModal(choice);
    });
    const snapshot = () => page.evaluate(() => [...document.querySelector('#svpSidebar').children].map(node => node.tagName === 'A' ? new URL(node.href).pathname.split('/').filter(Boolean).at(-1) : node.tagName === 'HR' ? 'divider' : 'Library'));
    const original = await snapshot();
    await page.getByRole('button', { name: 'Customize sidebar', exact: true }).click();
    const row = page.locator('#svpCustomizeSidebar [data-id="trending"]');
    await row.getByRole('button', { name: /up/ }).click();
    await page.locator('#svpCustomizeSidebar [data-svp-sidebar-save]').click();
    const moved = await snapshot();
    assert.equal(moved.indexOf('leaderboard'), 1);
    assert.ok(moved.indexOf('home') < moved.indexOf('Library'));
    assert.ok(moved.indexOf('followers') < moved.indexOf('Library'));
    assert.ok(moved.indexOf('history') > moved.indexOf('Library'));
    assert.equal(moved.filter(id => id === 'divider').length, original.filter(id => id === 'divider').length);
    await page.reload();
    await page.waitForFunction(() => SVPSettings.isIdentityReady() && document.querySelector('#svpSidebar'));
    assert.deepEqual(await snapshot(), moved);
    await page.getByRole('button', { name: 'Customize sidebar', exact: true }).click();
    await page.locator('#svpCustomizeSidebar [data-id="trending"] input').uncheck();
    assert.equal(await page.locator('#svpCustomizeSidebar [data-id="followers"] button').last().isDisabled(), true);
    await page.locator('#svpCustomizeSidebar [data-svp-sidebar-save]').click();
    assert.equal(await page.locator('#svpSidebar [data-svp-trending-link]').isHidden(), true);
    await page.evaluate(() => SVPSettings.save({ appearance: { sidebarOrder: [], hiddenSidebar: [] } }));
    assert.deepEqual(await snapshot(), original);
    assert.equal(await page.locator('#svpSidebar [data-svp-trending-link]').isVisible(), true);
    await page.setViewportSize({ width: 900, height: 1000 });
    await page.evaluate(() => SVPSettings.save({ appearance: { sidebarOrder: ['trending', 'home', 'shorts', 'followers'] } }));
    await page.waitForFunction(() => document.querySelector('#svpSidebarMini a')?.dataset.svpSidebarId === 'trending');
    assert.deepEqual(errors, []);
    console.log('PASS Leaderboard moves and hides, category boundaries remain, saved order survives reload, reset restores default, and compact sidebar follows');
    await context.close();
  } finally {
    await browser.close(); server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
