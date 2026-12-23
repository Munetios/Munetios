'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const express = require('express');
const { chromium } = require(process.env.SVP_PLAYWRIGHT_MODULE || require.resolve('playwright', {
  paths: [process.env.NODE_PATH || __dirname],
}));
const schema = require('../supervidplayer/svp-settings-values');
const root = path.resolve(__dirname, '..');
const channels = [
  { id: 'a', username: 'alpha', name: 'Channel Alpha', isOwner: true, role: 'owner', ownerAccountId: 'qa' },
  { id: 'b', username: 'beta', name: 'Channel Beta', isOwner: true, role: 'owner', ownerAccountId: 'qa' },
];
const account = { id: 'qa', email: 'qa@example.invalid', displayName: 'QA' };
const video = { id: 'fixture', title: 'Fixture', commentsEnabled: true, channelId: 'owner' };
let settings = schema.merge({}, { activeChannelId: 'a', historyChoiceMade: true });
let holdSettings = false;
const pending = [], posted = [], uploaded = [];
const comments = [{
  id: 'seed', content: 'Original comment', authorName: 'Original author', authorHandle: 'owner',
  channel: { id: 'owner', name: 'Original author', username: 'owner' }, authorChannelId: 'owner',
  createdAt: new Date().toISOString(), likes: 0, dislikes: 0, replies: [], replyCount: 0,
}];
const app = express();
app.use(express.json());
app.use('/api', async (req, res) => {
  const endpoint = req.path.replace(/^\/supervidplayer/, '');
  if (req.path === '/auth/session') return res.json({ account, accounts: [], sessionRevoked: false });
  if (endpoint === '/session') return res.json({ success: true, user: account });
  if (endpoint === '/settings') {
    if (req.method === 'PATCH') {
      if (holdSettings) await new Promise(resolve => pending.push(resolve));
      settings = schema.merge(settings, req.body.settings);
    }
    return res.json({ accountId: 'qa', settings });
  }
  if (endpoint === '/channels') return res.json({ accountId: 'qa', channels });
  if (endpoint === '/video-comments') {
    if (req.method === 'POST') {
      posted.push(req.body);
      const channel = channels.find(item => item.id === req.body.channelId);
      const comment = { ...comments[0], ...req.body, id: 'comment-' + posted.length, channel, authorName: channel.name, authorHandle: channel.username, isOwner: true, replies: [] };
      if (!comment.parentId) comments.push(comment);
      return res.status(201).json({ comment, held: false });
    }
    return res.json({ comments, total: comments.length, nextCursor: null, video, safeComments: { effective: false } });
  }
  if (endpoint === '/uploads') {
    if (req.method === 'POST') { uploaded.push(req.body); return res.status(503).json({ error: 'test_upload_capture' }); }
    return res.json({ uploads: [] });
  }
  if (endpoint === '/studio/access') return res.json({ channel: channels.find(item => item.id === req.query.channelId), role: 'owner', rights: ['content', 'publish', 'profile', 'remove', 'analytics', 'moderate', 'captions'] });
  if (endpoint === '/studio/settings') return res.json({ settings: {} });
  res.json({ videos: [], shorts: [], items: [], playlists: [], notifications: [], unreadCount: 0, total: 0, nextCursor: null });
});
app.get('/supervidplayer/home', (_, res) => res.sendFile(path.join(root, 'supervidplayer/index.html')));
app.use((req, res, next) => {
  if (req.path.startsWith('/supervidplayer/studio') && !path.extname(req.path)) return res.sendFile(path.join(root, 'supervidplayer/studio/index.html'));
  next();
});
app.use(express.static(root));
const tick = () => new Promise(resolve => setTimeout(resolve, 10));
async function until(check, message) {
  for (let attempt = 0; attempt < 1000; attempt++) { if (check()) return; await tick(); }
  throw new Error(message);
}

(async () => {
  const server = await new Promise(resolve => { const server = app.listen(0, '127.0.0.1', () => resolve(server)); });
  const fixtureOrigin = 'http://127.0.0.1:' + server.address().port;
  const origin = process.env.SVP_TEST_ORIGIN || fixtureOrigin;
  const browser = await chromium.launch({ headless: true, channel: 'chrome' });
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, serviceWorkers: 'block' });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => { errors.push(error.message); console.error('Browser error:', error.message); });
    await page.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (origin !== fixtureOrigin && url.pathname.startsWith('/api/')) {
        const response = await route.fetch({ url: fixtureOrigin + url.pathname + url.search });
        return route.fulfill({ response });
      }
      return route.continue();
    });
    await page.goto(origin + '/supervidplayer/home');
    console.log('Loaded home');
    await page.waitForFunction(() => SVPSettings.getAccountId() === 'qa' && Boolean(window.SVPPosts && window.SVPUploadDialog));
    await page.addScriptTag({ url: origin + '/supervidplayer/svp-comments.js' });
    console.log('Loaded channel controls');
    await page.evaluate(async video => {
      const section = document.createElement('section');
      section.id = 'switch-comments';
      document.body.append(section);
      await SVPComments.mount(section, video);
      await SVPComments.reload();
    }, video);
    console.log('Mounted comments');
    const composer = page.locator('#switch-comments [data-comments-composer] textarea');
    await composer.fill('Draft survives channel switching');
    await page.locator('#comment-seed').getByRole('button', { name: 'Reply', exact: true }).click();
    const reply = page.locator('#comment-seed .svp-comment-form textarea');
    await reply.fill('Reply draft survives channel switching');

    await page.locator('[data-svp-account]').click();
    const beta = page.locator('#svpAccountMenu [data-value="channel"][data-id="b"]');
    await beta.waitFor({ state: 'visible' });
    holdSettings = true;
    await beta.click();
    await until(() => pending.length === 1, 'channel switch did not reach settings endpoint');
    assert.equal(await page.evaluate(() => SVPSettings.get().activeChannelId), 'b');
    assert.equal(await composer.inputValue(), 'Draft survives channel switching');
    assert.equal(await reply.inputValue(), 'Reply draft survives channel switching');
    await composer.press('Control+Enter');
    await page.waitForTimeout(100);
    assert.equal(posted.length, 0, 'comment posted before pending channel switch finished');
    holdSettings = false;
    pending.shift()();
    await until(() => posted.length === 1, 'comment did not post');
    assert.equal(posted[0].channelId, 'b');
    console.log('PASS delayed account-menu switch keeps the draft and posts as the newly selected channel');

    await page.locator('#comment-seed').getByRole('button', { name: 'Reply', exact: true }).click();
    const secondReply = page.locator('#comment-seed .svp-comment-form textarea');
    await secondReply.fill('Reply uses latest channel');
    await page.evaluate(() => SVPSettings.save({ activeChannelId: 'a' }));
    assert.equal(await secondReply.inputValue(), 'Reply uses latest channel');
    await secondReply.press('Control+Enter');
    await until(() => posted.length === 2, 'reply did not post');
    assert.equal(posted[1].channelId, 'a');
    assert.equal(posted[1].parentId, 'seed');
    console.log('PASS an already-open reply uses the latest channel without losing its draft');

    await page.evaluate(() => SVPUploadDialog.open());
    const picker = page.locator('#svpUploadDialog .svp-up-step select').first();
    await picker.waitFor({ state: 'attached' });
    assert.equal(await picker.inputValue(), 'a');
    await page.evaluate(() => SVPSettings.save({ activeChannelId: 'b' }));
    assert.equal(await picker.inputValue(), 'b');
    await page.locator('#svpUploadDialog .svp-up-drop input[type=file]').setInputFiles({ name: 'capture.mp4', mimeType: 'video/mp4', buffer: Buffer.from('test routing only') });
    await until(() => uploaded.length === 1, 'upload draft was not requested');
    assert.equal(uploaded[0].channelId, 'b');
    console.log('PASS an open default upload picker follows the active channel and sends the correct draft owner');
    await page.evaluate(() => SVPSettings.save({ activeChannelId: 'a' }));
    assert.equal(await picker.inputValue(), 'b', 'an upload already started changed its destination');
    await page.evaluate(() => SVPSettings.save({ activeChannelId: 'b' }));
    console.log('PASS switching after upload starts keeps its original destination');
    await page.evaluate(() => SVPUploadDialog.close());
    await page.evaluate(() => SVPUploadDialog.open('a'));
    await picker.waitFor({ state: 'attached' });
    assert.equal(await picker.inputValue(), 'a');
    await page.locator('#svpUploadDialog .svp-up-drop input[type=file]').setInputFiles({ name: 'explicit.mp4', mimeType: 'video/mp4', buffer: Buffer.from('explicit channel routing') });
    await until(() => uploaded.length === 2, 'explicit upload draft was not requested');
    assert.equal(uploaded[1].channelId, 'a');
    console.log('PASS an explicitly chosen upload channel stays pinned');
    await page.evaluate(() => SVPUploadDialog.close());

    await page.goto(origin + '/supervidplayer/studio?channel=a');
    await page.waitForFunction(() => window.Studio?.state.access?.channel?.id === 'a' && Boolean(Studio.upload));
    await page.evaluate(() => Studio.upload.open());
    await page.locator('.st-file-drop input[type=file]').waitFor({ state: 'attached' });
    await page.evaluate(() => Studio.selectChannel('b'));
    assert.equal(await page.locator('[data-upload-channel-name]').innerText(), 'Uploading to Channel Beta');
    await page.locator('.st-file-drop input[type=file]').setInputFiles({ name: 'studio.mp4', mimeType: 'video/mp4', buffer: Buffer.from('studio routing only') });
    await until(() => uploaded.length === 3, 'Studio upload draft was not requested');
    assert.equal(uploaded[2].channelId, 'b');
    console.log('PASS a Studio upload opened before switching uses the newly selected channel');
    assert.deepEqual(errors, []);
    await context.close();
  } finally {
    pending.splice(0).forEach(resolve => resolve());
    await browser.close();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
