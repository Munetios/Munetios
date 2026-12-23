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
const video = { id: 'fixture', channelId: 'a', title: 'Thumbnail fixture', description: '', status: 'uploading', visibility: 'draft', revision: 1, isOwner: true, category: 'standard', rating: 'general', commentsEnabled: true, durationSeconds: 60, captions: [], chapters: [], autoThumbnails: [], tags: [], metadata: {} };
const channel = { id: 'a', name: 'QA channel', username: 'qa_channel', isOwner: true, role: 'owner' };
const huge = async () => sharp({ create: { width: 8100, height: 5000, channels: 3, background: '#8b36bc' } }).png().toBuffer();
(async () => {
  const original = await huge();
  const rejected = await fetch('http://127.0.0.1:8796', { method: 'POST', body: original });
  assert.equal(rejected.status, 422, 'The original oversized image must reproduce the existing server rejection');
  assert.equal((await rejected.json()).error, 'invalid_image');
  console.log('REPRODUCED original 40.5 megapixel PNG returns invalid_image');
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
    await page.goto(origin + '/supervidplayer/home');
    await page.waitForFunction(() => window.SVPUploadDialog && window.SVPThumbnail && SVPSettings.isIdentityReady());
    await page.evaluate(() => SVPUploadDialog.open({ mode: 'edit', videoId: 'fixture', step: 'thumbnail' }));
    const picker = page.locator('#svpUploadDialog .svp-up-thumb-add input');
    await picker.setInputFiles({ name: 'large.png', mimeType: 'image/png', buffer: original });
    await page.waitForFunction(() => document.querySelector('#svpUploadDialog .svp-up-thumb[aria-checked="true"] img')?.naturalWidth > 0);
    assert.equal(uploads.length, 1);
    assert.equal(uploads[0].id, 'fixture');
    console.log('PASS main upload converts the rejected large PNG and displays its saved custom thumbnail');
    for (const [format, mimeType] of [['jpeg', 'image/jpeg'], ['png', ''], ['webp', 'image/webp'], ['gif', 'image/gif']]) {
      const input = await sharp({ create: { width: 600, height: 900, channels: 4, background: { r: 120, g: 30, b: 190, alpha: 0.5 } } })[format]().toBuffer();
      const before = uploads.length;
      await picker.setInputFiles({ name: 'thumbnail.' + format, mimeType, buffer: input });
      await page.waitForResponse(response => response.url().includes('/api/supervidplayer/videos') && response.request().method() === 'POST');
      await page.waitForTimeout(50);
      assert.equal(uploads.length, before + 1);
      console.log('PASS main upload saves ' + format + (mimeType ? '' : ' with missing MIME type'));
    }
    const beforeInvalid = uploads.length;
    await picker.setInputFiles({ name: 'broken.png', mimeType: 'image/png', buffer: Buffer.from('not an image') });
    await page.waitForTimeout(200);
    assert.equal(uploads.length, beforeInvalid, 'Corrupt input reached the thumbnail endpoint');
    assert.equal(await page.locator('#svpUploadDialog .svp-up-thumb[aria-checked="true"] img').count(), 1);
    console.log('PASS corrupt images are rejected locally and keep the previous thumbnail');
    await page.evaluate(() => SVPUploadDialog.close());
    await page.goto(origin + '/supervidplayer/studio/video/fixture?channel=a');
    await page.waitForFunction(() => window.Studio?.state.access);
    const studioPicker = page.locator('[data-st-view] input[type=file][accept="image/png,image/jpeg,image/webp"]');
    await studioPicker.waitFor({ state: 'attached' });
    const saved = page.waitForResponse(response => response.url().includes('/api/supervidplayer/videos') && response.request().method() === 'POST');
    await studioPicker.setInputFiles({ name: 'no-mime.png', mimeType: '', buffer: original });
    await saved;
    await page.waitForFunction(() => document.querySelector('.st-thumb-choice img')?.naturalWidth > 0);
    await page.waitForTimeout(150);
    assert.equal(uploads.length, beforeInvalid + 1);
    assert.deepEqual(errors, []);
    console.log('PASS Studio editor saves the same large thumbnail with missing MIME type');
    await context.close();
  } finally {
    await browser.close(); server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
