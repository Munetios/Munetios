'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const express = require('express');
const { chromium } = require(require.resolve('playwright', { paths: [process.env.NODE_PATH || __dirname] }));
const schema = require('../supervidplayer/svp-settings-values');
(async () => {
  const app = express(); app.use(express.json());
  const account = { id: 'qa', email: 'qa@example.invalid', displayName: 'QA' };
  const channel = { id: 'qa-channel', name: 'QA', username: 'qa', role: 'owner', isOwner: true, ownerAccountId: 'qa' };
  const video = { id: 'qa-video', channelId: channel.id, ownerAccountId: 'qa', revision: 1, title: 'Synthetic QA upload', status: 'ready', visibility: 'private', published: false, autoCaptions: false, commentsEnabled: true, customThumbnail: true, durationSeconds: 30, safety: { state: 'completed' }, copyright: { state: 'pending' }, processing: { state: 'done' } };
  video.safety = { state: 'scanning', progress: 0.5 };
  video.guidelineCheck = { state: 'pending' };
  let mode = 'pending', posts = 0, gets = 0;
  app.use('/api', (req, res) => {
    const endpoint = req.path.replace(/^\/supervidplayer/, '');
    if (req.path === '/auth/session') return res.json({ account, accounts: [] });
    if (endpoint === '/session') return res.json({ success: true, user: account });
    if (endpoint === '/settings') return res.json({ accountId: account.id, settings: schema.merge({}, { activeChannelId: channel.id, historyChoiceMade: true }) });
    if (endpoint === '/channels') return res.json({ accountId: account.id, channels: [channel] });
    if (endpoint === '/videos') return res.json({ video, videos: [video] });
    if (endpoint === '/studio/access') return res.json({ channel, role: 'owner', rights: ['content', 'publish', 'captions'] });
    if (endpoint === '/studio/checks') {
      if (req.method === 'POST') { posts++; mode = 'clear'; video.safety = { state: 'completed' }; video.copyright = { state: 'completed' }; video.guidelineCheck = { state: 'clear', framesUnchecked: false }; return res.status(202).json({ queued: true }); }
      gets++;
      if (mode === 'error') return res.status(503).json({ error: 'unavailable' });
      const match = { id: 'qa-match', status: 'open', kind: 'audio_video', seconds: 12, segments: [{ start: 3, end: 15, otherStart: 6 }], other: { id: 'qa-original', title: 'Synthetic original', channelName: 'Original channel' } };
      return res.json({ videoId: video.id, copyright: { state: mode === 'matches' ? 'matches' : mode === 'clear' ? 'no_matches' : 'pending', matches: mode === 'matches' ? 1 : 0, claims: 0, list: mode === 'matches' ? [match] : [], audio: { state: mode === 'pending' ? 'pending' : mode === 'matches' ? 'recognized' : 'none', source: 'supervidplayer-library', tracks: mode === 'matches' ? [{ referenceId: 'artist-track', title: 'Synthetic song', artists: ['Synthetic artist'], policy: 'track', seconds: 12, segments: [{ start: 3, end: 15 }] }] : [] } }, guidelines: { state: mode === 'pending' ? 'pending' : 'no_signals', issues: [] } });
    }
    res.json({ videos: [], channels: [], tracks: [], items: [], playlists: [], uploads: [], notifications: [], total: 0, nextCursor: null });
  });
  app.use(express.static(path.resolve(__dirname, '..')));
  const server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const fixture = 'http://127.0.0.1:' + server.address().port, origin = process.env.SVP_CHECKS_ORIGIN || fixture;
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage({ serviceWorkers: 'block' }), errors = [];
    page.on('pageerror', error => { errors.push(error.message); console.error(error.stack); });
    if (origin !== fixture) await page.route('**/api/**', async route => { const url = new URL(route.request().url()); const response = await route.fetch({ url: fixture + url.pathname + url.search }); await route.fulfill({ response }); });
    await page.goto(origin + '/supervidplayer/');
    await page.waitForFunction(() => window.SVPUploadDialog && window.SVPShell);
    await page.evaluate(async()=>{ await SVPSettings.ready; for(const modal of document.querySelectorAll('.mu-modal:not([hidden])'))MunetiosUI.closeModal(modal); });
    await page.locator('[data-mx-menu="svpCreateMenu"]').evaluate(button=>{button.click();button.click()});
    assert.equal(await page.locator('[id^="svpCreateMenu-panel-"]:not([hidden])').count(),2);
    await page.locator('[data-mx-menu="svpMoreMenu"]').evaluate(button=>{button.click();button.click()});
    assert.equal(await page.locator('[data-svp-chrome-wrapper="more"]:not([hidden])').count(),2);
    await page.evaluate(async()=>{ await SVPUploadDialog.open({mode:'edit',videoId:'qa-video',step:'details'});await SVPUploadDialog.open({mode:'edit',videoId:'qa-video',step:'details'}); });
    const modals=page.locator('[data-svp-upload-dialog]:not([hidden])');
    assert.equal(await modals.count(),2);
    const titles=modals.locator('input[maxlength="100"]');
    await titles.nth(0).fill('First copy');await titles.nth(1).fill('Second copy');
    assert.equal(await titles.nth(0).inputValue(),'First copy');assert.equal(await titles.nth(1).inputValue(),'Second copy');
    await page.waitForTimeout(350);
    const bounds=await modals.locator('.svp-up-dialog').evaluateAll(nodes=>nodes.map(n=>{const r=n.getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height}}));
    for(const key of ['x','y','w','h'])assert.ok(Math.abs(bounds[0][key]-bounds[1][key])<2,JSON.stringify(bounds));
    assert.deepEqual(await page.locator('[data-svp-upload-dialog] [id]').evaluateAll(nodes=>nodes.map(n=>n.id).filter((id,index,all)=>all.indexOf(id)!==index)),[]);
    await page.setViewportSize({width:390,height:844});
    const mobileBounds=await modals.locator('.svp-up-dialog').evaluateAll(nodes=>nodes.map(n=>{const r=n.getBoundingClientRect();return [r.x,r.y,r.width,r.height]}));
    assert.deepEqual(mobileBounds[0],mobileBounds[1]);assert.equal(await titles.nth(1).evaluate(node=>getComputedStyle(node).fontSize),'18px');
    await page.setViewportSize({width:1440,height:900});
    await page.evaluate(()=>SVPUploadDialog.close());assert.equal(await modals.count(),1);assert.equal(await titles.nth(0).inputValue(),'First copy');
    await page.evaluate(()=>SVPUploadDialog.close());
    await page.evaluate(async()=>{await SVPUploadDialog.open();await SVPUploadDialog.open();});
    assert.equal(await modals.count(),2);
    assert.equal(await modals.locator('input[type=file]').count()>=2,true);
    await page.evaluate(()=>{SVPPosts.share({url:location.origin+'/supervidplayer/watch?v=first',title:'First share'});SVPPosts.share({url:location.origin+'/supervidplayer/watch?v=second',title:'Second share'});});
    const shares=page.locator('.mu-modal:not([hidden]) [data-share-url]');assert.equal(await shares.count(),2);
    assert.match(await shares.nth(0).inputValue(),/first/);assert.match(await shares.nth(1).inputValue(),/second/);
    await page.evaluate(()=>{const modal=document.createElement('div');modal.className='mu-modal';modal.id='duplicateFixture';modal.hidden=true;modal.innerHTML='<div class="mu-dialog" role="dialog" aria-labelledby="duplicateFixtureTitle"><h2 id="duplicateFixtureTitle">Dialog test</h2><button data-mu-close>Close</button></div>';document.body.append(modal);MunetiosUI.openModal(modal);MunetiosUI.openModal(modal)});
    assert.equal(await page.locator('[data-mu-duplicate-of="duplicateFixture"]').count(),1);
    const boxes=await page.locator('#duplicateFixture .mu-dialog,[data-mu-duplicate-of="duplicateFixture"] .mu-dialog').evaluateAll(nodes=>nodes.map(n=>n.getBoundingClientRect().toJSON()));assert.equal(boxes[0].x,boxes[1].x);assert.equal(boxes[0].y,boxes[1].y);
    assert.deepEqual(errors,[]);console.log('PASS Create/More copies; independent Upload/Edit sessions and Share data; matching modal positions and unique IDs');
  } finally { await browser.close(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
})().catch(error => { console.error(error); process.exitCode = 1; });
