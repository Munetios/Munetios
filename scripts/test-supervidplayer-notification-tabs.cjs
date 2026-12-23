'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const os = require('node:os');
const express = require('express');
const { chromium } = require(require.resolve('playwright', { paths: [process.env.NODE_PATH || __dirname] }));
(async () => {
  const app = express(); app.use(express.static(path.resolve(__dirname, '..')));
  const server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const origin = process.env.SVP_NOTIFICATION_ORIGIN || 'http://127.0.0.1:' + server.address().port;
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage({ serviceWorkers: 'block' });
    await page.route('**/api/**', route => {
      if (new URL(route.request().url()).pathname.endsWith('/notifications')) return route.fulfill({ json: { unreadCount: 30, notifications: Array.from({ length: 30 }, (_, index) => ({ id: 'qa-' + index, type: 'video', read: false, createdAt: new Date().toISOString(), video: { id: 'qa-' + index, title: 'Long synthetic notification for tab alignment ' + index }, channel: { name: 'QA channel' } })) } });
      return route.fulfill({ json: { accountId: 'qa', settings: { historyChoiceMade: true }, account: null, accounts: [], channels: [], videos: [], posts: [], items: [], total: 0, nextCursor: null } });
    });
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 800 });
      await page.goto(origin + '/supervidplayer/settings');
      await page.locator('[data-svp-notifications-open]').click();
      const panel = page.locator('#svpNotificationPanel');
      await panel.locator('.svp-notif-item').first().waitFor();
      for (const filter of ['all', 'videos', 'posts', 'mentions']) {
        await panel.locator('[role=tab][data-filter="' + filter + '"]').click();
        await page.waitForFunction(() => {
          const bar = document.querySelector('.svp-notif-tabs'), active = bar.querySelector('[aria-selected=true]'), indicator = bar.querySelector('.mx-tabs-indicator');
          const rect = active.getBoundingClientRect(), selection = indicator.getBoundingClientRect(), text = active.querySelector('span').getBoundingClientRect(), container = bar.getBoundingClientRect();
          return rect.top >= container.top && rect.bottom <= container.bottom && Math.abs(text.y + text.height / 2 - selection.y - selection.height / 2) < 2 && Math.abs(rect.x - selection.x) < 2;
        });
      }
      console.log('PASS ' + width + 'px: full and empty notification lists retain centered tab labels and aligned selected indicator');
      const fits = await panel.locator('.svp-notif-tabs').evaluate(bar => { const rect = bar.getBoundingClientRect(); return [...bar.querySelectorAll('[role=tab]')].every(tab => { const box = tab.getBoundingClientRect(); return box.left >= rect.left && box.right <= rect.right; }); });
      assert.equal(fits, true, 'All four notification tabs fit without clipping');
      if (width === 390) await page.screenshot({ path: path.join(os.tmpdir(), 'svp-notification-tabs-mobile.png') });
    }
  } finally { await browser.close(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
})().catch(error => { console.error(error); process.exitCode = 1; });
