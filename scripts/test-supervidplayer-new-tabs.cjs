'use strict';
/* Tabs in the new SuperVidPlayer: the chosen tab, the address and what shows are always the same one, also in pages that come back,
 * with the arrow keys, with a slow server, and with changes that aren't saved.
 *   node scripts/test-supervidplayer-new-tabs.cjs
 * SVP_OLD=<folder> uses the files in it instead of the ones in supervidplayer-new/, to see it fail. */
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const root = path.resolve(__dirname, '..'), work = fs.mkdtempSync(path.join(os.tmpdir(), 'svp-features-'));
process.env.SVP_MEDIA_DIR = path.join(work, 'media'); process.env.SVP_KEY_DIR = path.join(work, 'keys');
for (const name of Object.keys(process.env)) if (name.startsWith('SVP_R2_')) delete process.env[name];
const express = require('express');
const { chromium } = require(require.resolve('playwright', { paths: [process.env.NODE_PATH || __dirname, path.join(os.homedir(), '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules')] }));
(async () => {
  const app = express(); app.use(express.json({ limit: '20mb' })); let origin;
  const { store } = require('../supervidplayer-server/supervidplayer').installSuperVidPlayer(app, require('../supervidplayer-server/svp-sqlite').createSqlitePool(':memory:'), { resolveAccount: async req => req.get('test-account') ? { id: req.get('test-account') } : null, expectedOrigin: () => origin, startWorker: false });
  await store.ready();
  await store.put('channel', { id: 'qa', ownerAccountId: 'owner', name: 'QA channel', username: 'qachannel', visibility: 'public' }, { owner: 'owner' });
  await store.put('channel', { id: 'other', ownerAccountId: 'stranger', name: 'Other', username: 'other', visibility: 'public' }, { owner: 'stranger' });
  for (const [handle, channelId, owner] of [['qachannel', 'qa', 'owner'], ['other', 'other', 'stranger'], ['friendly', 'friend', 'friend']]) await store.put('handle', { id: handle, channelId }, { owner });
  for (const [id, kind] of [['501', 'video'], ['502', 'short']]) await store.put('video', { channelId: 'qa', ownerAccountId: 'owner', id, kind, title: 'Clip ' + id, status: 'ready', published: true, visibility: 'public', rating: 'general', gameId: 'steam-322170', durationSeconds: 20, safety: { state: 'completed', standard: 'allowed', strict: 'allowed' }, publishedAt: new Date().toISOString() });
  app.get('/files/:name', (req, res) => res.sendFile(path.join(work, path.basename(req.params.name))));
  if (process.env.SVP_OLD) app.use('/supervidplayer-new', express.static(path.resolve(process.env.SVP_OLD)));
  app.use(express.static(root));
  const server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); }); origin = 'http://127.0.0.1:' + server.address().port;
  const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--autoplay-policy=no-user-gesture-required', '--disable-audio-output'] }), errors = [];
  const files = new Map(); // what comes from api.munetios.com is asked for once, so a slow network doesn't decide the result
  const shared = address => { if (!files.has(address)) files.set(address, fetch(address).then(async response => ({ status: response.status, contentType: response.headers.get('content-type') || '', headers: { 'access-control-allow-origin': '*' }, body: Buffer.from(await response.arrayBuffer()) }))); return files.get(address); };
  const open = async (account, options = {}) => {
    const context = await browser.newContext({ viewport: { width: 1500, height: 1000 }, colorScheme: 'light', serviceWorkers: 'block', locale: 'en-US', ...options });
    await context.route('**/*', async route => {
      const request = route.request(), url = new URL(request.url());
      if (['blob:', 'data:'].includes(url.protocol)) return route.continue();
      if (url.hostname === 'api.munetios.com') { try { return await route.fulfill(await shared(url.href)); } catch { return; } }
      if (url.origin !== origin) return route.abort();
      if (url.pathname === '/api/auth/session') return route.fulfill({ json: { account: account ? { id: account, email: account + '@example.invalid', displayName: account } : null, accounts: [] } });
      if (url.pathname.startsWith('/api/supervidplayer/') && account) return route.continue({ headers: { ...request.headers(), 'test-account': account } });
      return route.continue();
    });
    await context.addInitScript(() => { // a device to cast to
      const remote = Object.assign(new EventTarget(), { state: 'disconnected', prompt: async () => { window.castFrom = document.querySelector('.svp-player-video').currentSrc; remote.state = 'connected'; remote.dispatchEvent(new Event('connect')); } });
      window.device = remote; Object.defineProperty(HTMLMediaElement.prototype, 'remote', { get: () => remote });
    });
    await context.route('**/captions/translate**', route => { const request = route.request();
      if (request.url().includes('/languages')) return route.fulfill({ json: { available: true, languages: ['en', 'es', 'fr', 'de'] } });
      return route.fulfill({ json: request.method() === 'POST' ? { state: 'processing', progress: 0.4 } : { state: 'ready', track: { language: 'fr', kind: 'auto', cues: [{ start: 0, end: 23, text: 'Bonjour tout le monde' }] } } }); });
    const page = await context.newPage(); page.setDefaultTimeout(8000);
    page.on('pageerror', error => errors.push(error.message + ' ' + (error.stack || '').split('\n')[1]));
    page.on('response', response => { if (response.status() >= 500 || response.status() === 404 && /\.(js|css|html|svg)$/.test(new URL(response.url()).pathname)) errors.push(response.status() + ' ' + response.url()); });
    return page;
  };
  const api = async (account, method, route, body) => { const response = await fetch(origin + '/api/supervidplayer' + route, { method, headers: { ...(account && { 'test-account': account }), Origin: origin, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) }); return [response.status, await response.json()]; };
  const to = route => origin + '/supervidplayer-new/' + route;
  const results = [], jobs = [], check = (name, run) => jobs.push(async () => { try { await run(); results.push('PASS ' + name); } catch (error) { results.push('FAIL ' + name + ': ' + String(error.stack).split('\n').filter(line => !/node_modules|^=+/.test(line)).slice(0, 6).join(' | ')); } });
  const view = '.st-view:not([hidden])';
  const chosen = page => page.locator(view + ' .mx-tabs [aria-selected=true]').first().getAttribute('data-value');
  // The mark is under the chosen tab, not under another one
  const marked = (page, bar) => page.waitForFunction(bar => { const box = [...document.querySelectorAll(bar)].find(node => node.checkVisibility()); if (!box) return false; const tab = box.querySelector('[aria-selected=true]').getBoundingClientRect(), mark = box.querySelector('.mx-tabs-indicator').getBoundingClientRect(); return Math.abs(tab.left - mark.left) < 3 && Math.abs(tab.width - mark.width) < 3; }, bar);
  const studio = async (page, route, tab) => { await page.goto(to('studio/' + route)); await page.locator(view + ' .mx-tabs [data-value=' + tab + ']').waitFor(); };
  const slowStatus = async page => { let free; const wait = new Promise(resolve => { free = resolve; }); await page.route('**/api/supervidplayer/status', async route => { await wait; await route.continue(); }); return free; };
  try {
    check('Studio: a page that comes back has its own tab chosen', async () => {
      const page = await open('owner'); await studio(page, 'content?at=videos&channel=qa', 'videos');
      for (const tab of ['shorts', 'posts', 'playlists', 'videos', 'shorts', 'videos', 'posts']) { await page.locator(view + ' .mx-tabs [data-value=' + tab + ']').click(); await page.waitForURL(url => (url.searchParams.get('at') || 'videos') === tab); await page.waitForTimeout(150); assert.equal(await chosen(page), tab); await marked(page, view + ' .mx-tabs'); }
      for (const tab of ['videos', 'shorts', 'videos']) { await page.goBack(); await page.waitForURL(url => url.searchParams.get('at') === tab); await page.waitForTimeout(150); assert.equal(await chosen(page), tab, 'after Back'); await marked(page, view + ' .mx-tabs'); }
      await page.context().close();
    });
    check('Studio: a search still waiting stays out of the next tab', async () => {
      const page = await open('owner'); await studio(page, 'content?at=videos&channel=qa', 'videos'); await page.locator(view + ' .is-search input').waitFor();
      await page.evaluate(view => { const input = document.querySelector(view + ' .is-search input'); input.value = 'zzz'; input.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector(view + ' .mx-tabs [data-value=shorts]').click(); }, view);
      await page.waitForTimeout(600); assert.equal(new URL(page.url()).searchParams.get('at'), 'shorts'); assert.equal(new URL(page.url()).searchParams.get('q'), null); assert.equal(await chosen(page), 'shorts');
      await page.context().close();
    });
    check('Studio: a refresh out of sight doesn’t bring the old tab back', async () => {
      const page = await open('owner'); await studio(page, 'analytics?channel=qa', 'overview'); await page.locator(view + ' .st-an-results .st-card').first().waitFor();
      await page.evaluate(() => window.Studio.navigate('/supervidplayer-new/studio/audio')); await page.locator(view + ' .st-toolbar').waitFor();
      let free; const wait = new Promise(resolve => { free = resolve; }); await page.route('**/studio/analytics?**', async route => { await wait; await route.continue(); });
      await page.evaluate(() => { window.Studio.state.changes++; }); await page.goBack(); await page.locator(view + ' .mx-tabs [data-value=audience]').click(); assert.equal(await chosen(page), 'audience');
      free(); await page.waitForTimeout(1500); assert.equal(await chosen(page), 'audience'); assert.equal(new URL(page.url()).searchParams.get('view'), 'audience');
      await page.context().close();
    });
    check('Studio: staying with unsaved changes keeps the tab', async () => {
      const page = await open('owner'); await studio(page, 'customization?at=profile&channel=qa', 'profile'); await page.locator(view + ' .st-card input').first().fill('Another name');
      await page.locator(view + ' .mx-tabs [data-value=branding]').click(); await page.locator('.mu-modal:not([hidden]) .mu-dialog').waitFor(); await page.waitForTimeout(100);
      assert.equal(await chosen(page), 'profile'); await page.keyboard.press('Escape'); await page.waitForTimeout(300); assert.equal(await chosen(page), 'profile'); assert.equal(new URL(page.url()).searchParams.get('at'), 'profile');
      await page.context().close();
    });
    check('Studio: the arrow keys open the tab', async () => {
      const page = await open('owner'); await studio(page, 'content?at=videos&channel=qa', 'videos'); await page.locator(view + ' .mx-tabs [data-value=videos]').focus(); await page.keyboard.press('ArrowRight');
      await page.waitForURL(url => url.searchParams.get('at') === 'shorts'); await page.waitForFunction(() => document.activeElement?.dataset.value === 'shorts' && document.activeElement.checkVisibility()); assert.equal(await chosen(page), 'shorts');
      await page.keyboard.press('ArrowRight'); await page.waitForURL(url => url.searchParams.get('at') === 'posts'); assert.equal(await chosen(page), 'posts');
      await page.context().close();
    });
    check('A game’s page: the arrow keys open the tab', async () => {
      const page = await open('owner'); await page.goto(to('explore?topic=game&game=steam-322170')); await page.locator('.svp-gm-bar [role=tab][aria-selected=true]').focus(); await page.keyboard.press('ArrowRight');
      await page.waitForURL(url => url.searchParams.get('show') === 'shorts'); await page.locator('.svp-gm-panel:not([hidden]) .svp-result').first().waitFor();
      await page.context().close();
    });
    check('Your Channel: the chosen tab doesn’t wait for the server', async () => {
      const page = await open('owner'); await page.goto(to('your-channel?show=shorts')); await page.locator('#svpYcTab-shorts[aria-selected=true]').waitFor(); await page.evaluate(() => window.SuperVidPlayer.ready);
      await page.evaluate(() => SVPPages.go(SVPPages.help())); const free = await slowStatus(page); await page.evaluate(() => SVPPages.go(SVPPages.yours()));
      await page.locator('#svpYcTab-videos[aria-selected=true]').waitFor({ timeout: 2000 }); free(); await page.waitForTimeout(700); assert.equal(await page.locator('#svpYcTab-videos').getAttribute('aria-selected'), 'true');
      await page.context().close();
    });
    check('History: the chosen tab doesn’t wait for the server', async () => {
      const page = await open('owner'); await page.goto(to('history')); await page.evaluate(() => window.SuperVidPlayer.ready); await page.locator('[data-svp-route=history] [data-part=tabs] [aria-pressed=true]').waitFor();
      await page.evaluate(() => SVPPages.go(SVPPages.help())); const free = await slowStatus(page); await page.evaluate(() => SVPPages.go(SVPPages.history({ show: 'searches' })));
      await page.locator('[data-svp-route=history] [data-part=tabs] [value=searches][aria-pressed=true]').waitFor({ timeout: 2000 }); free(); await page.waitForTimeout(500); assert.equal(await page.locator('[data-svp-route=history] [data-part=tabs] [aria-pressed=true]').getAttribute('value'), 'searches');
      await page.context().close();
    });
    check('Followers: the chosen tab doesn’t wait for the server', async () => {
      assert.equal((await api('owner', 'POST', '/channel/follow', { channelId: 'other', action: 'follow' }))[0], 200); const page = await open('owner'); await page.goto(to('followers')); await page.evaluate(() => window.SuperVidPlayer.ready); const tabs = page.locator('[data-svp-route=followers] [data-part=tabs]'); await tabs.locator('[aria-pressed=true]').waitFor();
      await page.evaluate(() => document.dispatchEvent(new CustomEvent('svp-follow-change', { detail: { id: 'nobody', following: false } }))); const free = await slowStatus(page);
      const before = await page.locator('[data-svp-route=followers] .svp-ex-view:not([hidden])').elementHandle(); await tabs.locator('[value=channels]').click();
      await page.waitForFunction(node => node.hidden || !node.isConnected, before, { timeout: 2000 }); free(); await page.waitForTimeout(700); assert.equal(await tabs.locator('[aria-pressed=true]').getAttribute('value'), 'channels');
      await page.context().close();
    });
    check('A channel’s tabs, quickly and with Back', async () => {
      const page = await open('owner'); await page.goto(to('channel?c=@qachannel')); await page.locator('#svpChTab-videos').waitFor();
      await page.evaluate(() => { for (const tab of ['videos', 'shorts', 'posts', 'videos', 'shorts']) document.getElementById('svpChTab-' + tab)?.click(); });
      const right = async tab => { await page.waitForFunction(tab => document.getElementById('svpChTab-' + tab).getAttribute('aria-selected') === 'true' && new URLSearchParams(location.search).get('tab') === tab, tab); await marked(page, '.svp-ch-tabs'); };
      await right('shorts'); await page.locator('.svp-results-shorts.is-grid [data-video="502"]').waitFor(); await page.goBack(); await right('videos'); await page.locator('#svpChannelPanel [data-video="501"]').waitFor();
      await page.context().close();
    });
    const next = async () => { while (jobs.length) await jobs.shift()(); }; await Promise.all([next(), next()]);
    console.log(results.join('\n')); assert.deepEqual(errors, []); assert.ok(!results.some(line => line.startsWith('FAIL')), 'a tab is wrong');
  } finally { await browser.close(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); fs.rmSync(work, { recursive: true, force: true, maxRetries: 5 }); }
})().then(() => process.exit(0), error => { console.error(error); process.exit(1); });
