'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const express = require('express');
const { chromium } = require(require.resolve('playwright', { paths: [process.env.NODE_PATH || __dirname] }));
const schema = require('../supervidplayer/svp-settings-values');
const root = path.resolve(__dirname, '..');
const app = express();
app.get(/^\/supervidplayer\/(?:settings|watch|shorts)$/, (_, res) => res.sendFile(path.join(root, 'supervidplayer/index.html')));
app.use(express.static(root));

(async () => {
  const server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const origin = process.env.SVP_TEST_ORIGIN || 'http://127.0.0.1:' + server.address().port;
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    let down = true, failWrites = true, failReactions = true, selected = null, likes = 10, dislikes = 2;
    let settings = schema.merge({}, { theme: 'dark', historyChoiceMade: true });
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, serviceWorkers: 'block' });
    await context.addInitScript(() => localStorage.setItem('svp-history-choice', '1'));
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (!url.pathname.startsWith('/api/')) return route.continue();
      const endpoint = url.pathname.replace('/api/supervidplayer', '');
      const method = route.request().method();
      const body = method === 'GET' ? {} : route.request().postDataJSON() || {};
      const json = value => route.fulfill({ json: value });
      if (url.pathname === '/api/auth/session') return json({ account: null, accounts: [] });
      if (endpoint === '/settings') {
        if (down || method === 'PATCH' && failWrites) return route.fulfill({ status: 503, json: { error: 'unavailable' } });
        if (method === 'PATCH') settings = schema.merge(settings, body.settings);
        return json({ accountId: 'qa', settings });
      }
      if (endpoint === '/watch') {
        if (method === 'POST' && body.action === 'reaction') {
          if (failReactions) return route.fulfill({ status: 503, json: { error: 'unavailable' } });
          const next = selected === body.reaction ? null : body.reaction;
          likes += (next === 'like') - (selected === 'like');
          dislikes += (next === 'dislike') - (selected === 'dislike');
          selected = next;
          return json({ counts: { likeCount: likes, dislikeCount: dislikes } });
        }
        return json({ video: { id: 'qa-video', title: 'Reaction fixture', status: 'failed', kind: 'short', durationSeconds: 30, width: 720, height: 1280, channelName: 'Fixture', visibility: 'public', description: '', selectedReaction: selected, likeCount: likes, dislikeCount: dislikes } });
      }
      if (endpoint === '/captions') return json({ tracks: [] });
      if (endpoint === '/stats') return json({ selectedReaction: selected, likeCount: likes, dislikeCount: dislikes });
      return json({ videos: [], channels: [], items: [], comments: [], posts: [], playlists: [], nextCursor: null, total: 0 });
    });

    await page.goto(origin + '/supervidplayer/settings#appearance');
    await page.waitForFunction(() => window.SVPSettings?.isIdentityReady());
    const theme = () => page.locator('[data-setting="theme"] select');
    await theme().selectOption('custom', { force: true });
    await page.waitForFunction(() => SVPSettings.get().theme === 'custom');
    await page.locator('[data-setting="appearance.reduceMotion"] input').check({ force: true });
    await page.waitForFunction(() => document.documentElement.hasAttribute('data-svp-reduce-motion'));
    assert.match(await page.locator('[data-svp-settings-sync-status]').innerText(), /Couldn't sync/);
    await page.reload();
    await page.waitForFunction(() => SVPSettings.isIdentityReady());
    assert.equal(await theme().inputValue(), 'custom');
    assert.equal(await page.locator('[data-setting="appearance.reduceMotion"] input').isChecked(), true);
    console.log('PASS appearance and preferences work during an outage, show sync status, and survive reload');

    down = false;
    await page.evaluate(() => SVPSettings.retrySync());
    failWrites = true;
    await theme().selectOption('light', { force: true });
    await page.waitForFunction(() => SVPSettings.isSyncUnavailable());
    assert.equal(await theme().inputValue(), 'light');
    await page.reload();
    await page.waitForFunction(() => SVPSettings.isIdentityReady());
    assert.equal(await theme().inputValue(), 'light');
    failWrites = false;
    await page.evaluate(() => SVPSettings.retrySync());
    await page.locator('[data-svp-settings-sync-status]').waitFor({ state: 'detached' });
    assert.equal(settings.theme, 'light');
    console.log('PASS failed account sync keeps local preferences and retry syncs them after recovery');

    failWrites = true;
    await page.locator('[data-svp-settings-nav] [data-section="privacy"]').click();
    const privacy = page.locator('[data-setting="privacy.privateFollowers"] input');
    await privacy.check({ force: true });
    await page.waitForFunction(() => SVPSettings.isSyncUnavailable());
    assert.equal(await privacy.isChecked(), false);
    assert.equal(settings.privacy.privateFollowers, false);
    console.log('PASS server-backed privacy changes fail without appearing saved');

    for (const surface of ['watch', 'shorts']) {
      selected = null; likes = 10; dislikes = 2; failReactions = true;
      await page.goto(origin + '/supervidplayer/' + surface + '?v=qa-video');
      await page.waitForFunction(() => SVPSettings.isIdentityReady());
      const history = page.locator('#svpHistoryChoice');
      if (await history.isVisible()) await page.getByRole('button', { name: 'No thanks', exact: true }).click();
      const like = surface === 'watch' ? page.locator('[data-watch-like]') : page.locator('.svp-short-rail button[data-mx-i18n-label="watchLike"]');
      const dislike = surface === 'watch' ? page.locator('[data-watch-dislike]') : page.locator('.svp-short-rail button[data-mx-i18n-label="watchDislike"]');
      const likeCount = surface === 'watch' ? page.locator('[data-watch-like-count]') : like.locator('..').locator('.svp-short-count');
      const dislikeCount = surface === 'watch' ? page.locator('[data-watch-dislike-count]') : dislike.locator('..').locator('.svp-short-count');
      await like.waitFor({ state: 'visible' });
      async function clickAndWait(button) {
        const response = page.waitForResponse(response => response.url().includes('/api/supervidplayer/watch') && response.request().method() === 'POST' && response.request().postDataJSON()?.action === 'reaction');
        await button.click();
        await response;
        await page.waitForTimeout(50);
      }
      await page.evaluate(() => { window.reactionToasts = []; const original = MunetiosExpressive.toast; MunetiosExpressive.toast = (...args) => { reactionToasts.push(args); return original(...args); }; });
      await clickAndWait(like);
      await clickAndWait(like);
      assert.equal(await likeCount.innerText(), '12');
      assert.equal(await like.getAttribute('aria-pressed'), 'false');
      await clickAndWait(dislike);
      assert.equal(await dislikeCount.innerText(), '3');
      assert.equal(await page.evaluate(() => reactionToasts.length), 0);
      await page.reload();
      await like.waitFor({ state: 'visible' });
      await page.waitForFunction(() => SVPSettings.isIdentityReady());
      assert.equal(await likeCount.innerText(), '10');
      assert.equal(await dislikeCount.innerText(), '2');
      failReactions = false;
      await clickAndWait(like);
      assert.equal(await like.getAttribute('aria-pressed'), 'true');
      assert.equal(await likeCount.innerText(), '11');
      await clickAndWait(like);
      assert.equal(await like.getAttribute('aria-pressed'), 'false');
      assert.equal(await likeCount.innerText(), '10');
      await clickAndWait(dislike);
      await clickAndWait(dislike);
      assert.equal(await dislike.getAttribute('aria-pressed'), 'false');
      assert.equal(await dislikeCount.innerText(), '2');
      console.log('PASS ' + surface + ' failed clicks increase local counts and successful likes/dislikes toggle off');
    }
    assert.deepEqual(errors, []);
    await context.close();
  } finally {
    await browser.close();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
