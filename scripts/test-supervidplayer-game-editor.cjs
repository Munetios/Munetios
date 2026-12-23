'use strict';
const assert = require('node:assert/strict');
const express = require('express');
const path = require('node:path');
const sharp = require('sharp');
const { chromium } = require(require.resolve('playwright', { paths: [process.env.NODE_PATH || __dirname] }));
const app = express();
const root = path.resolve(__dirname, '..');
app.get(/^\/supervidplayer\/(?:home|studio(?:\/.*)?)$/, (req, res, next) => path.extname(req.path) ? next() : res.sendFile(path.join(root, 'supervidplayer', req.path.includes('/studio') ? 'studio/index.html' : 'index.html')));
app.use(express.static(root));
const video = { id: 'fixture', channelId: 'a', title: 'Thumbnail fixture', description: '', status: 'uploading', visibility: 'draft', revision: 1, isOwner: true, category: 'gaming', rating: 'general', commentsEnabled: true, durationSeconds: 60, captions: [], chapters: [], autoThumbnails: [], tags: [], metadata: {} };
const channel = { id: 'a', name: 'QA channel', username: 'qa_channel', isOwner: true, role: 'owner' };
const huge = async () => sharp({ create: { width: 8100, height: 5000, channels: 3, background: '#8b36bc' } }).png().toBuffer();
(async () => {
  const server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const origin = process.env.SVP_TEST_ORIGIN || 'http://127.0.0.1:' + server.address().port;
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, serviceWorkers: 'block' });
    const page = await context.newPage();
    const errors = [], uploads = [];
    page.on('pageerror', error => { errors.push(error.message); console.error('Browser:', error.message); });
    await page.route('**/*', async route => {
      const request = route.request(), url = new URL(request.url());
      if (url.origin !== origin) return route.abort();
      if (!url.pathname.startsWith('/api/')) return route.continue();
      const endpoint = url.pathname.replace('/api/supervidplayer', '');
      const json = value => route.fulfill({ json: value });
      if (url.pathname === '/api/auth/session') return json({ account: { id: 'qa', email: 'qa@example.invalid' }, accounts: [] });
      if (endpoint === '/settings') return json({ accountId: 'qa', settings: { activeChannelId: 'a', historyChoiceMade: true } });
      if (endpoint === '/channels') return json({ channels: [channel] });
      if (endpoint === '/studio/access') return json({ channel, role: 'owner', rights: ['content', 'publish', 'profile', 'remove', 'captions', 'analytics', 'moderate'] });
      if (endpoint === '/videos') {
        if (request.method() === 'POST' && request.postDataJSON()?.action === 'thumbnail') {
          const body = request.postDataJSON();
          assert.match(body.image, /^data:image\/jpeg;base64,/);
          assert.ok(body.image.length < 11200000);
          const response = await fetch('http://127.0.0.1:8796', { method: 'POST', body: Buffer.from(body.image.split(',')[1], 'base64') });
          assert.equal(response.status, 200, await response.clone().text());
          const output = Buffer.from(await response.arrayBuffer());
          const info = await sharp(output).metadata();
          assert.ok(info.width <= 1920 && info.height <= 1080);
          uploads.push({ id: body.id, width: info.width, height: info.height });
          Object.assign(video, { customThumbnail: 'data:image/jpeg;base64,' + output.toString('base64'), thumbnailChoice: 'custom', revision: video.revision + 1 });
          video.thumbnail = video.customThumbnail;
        }
        return json({ video, captionLanguages: [] });
      }
      return json({ settings: {}, videos: [], items: [], playlists: [], notifications: [], total: 0, nextCursor: null });
    });
    await page.goto(origin + '/supervidplayer/studio/video/fixture?channel=a');
    await page.waitForFunction(() => window.Studio?.state.access);
    const input = page.getByRole('searchbox', { name: 'Search games' });
    await page.waitForTimeout(500);
    await input.waitFor();
    assert.equal(await input.isVisible(), true);
    assert.equal(await input.evaluate(node => { const group = node.closest('[data-game-category-field]'); return Boolean(group && group.querySelector('.mx-listbox') && group.querySelector('.mx-listbox').compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING); }), true);
    await input.waitFor(); await input.fill('Geometry Dash');
    await page.waitForFunction(() => [...document.querySelectorAll('select')].some(s => [...s.options].some(o => o.value === 'steam-322170')));
    console.log('PASS editor exposes searchable game title input when Gaming is selected');
    await context.close();
  } finally {
    await browser.close(); server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
})().catch(error => { console.error(error); process.exitCode = 1; });

