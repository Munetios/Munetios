'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { SuperVidPlayerStore } = require('./supervidplayer-store');
const { createSqlitePool } = require('./svp-sqlite');
const media = require('./svp-media');
const { installBrowserUploads } = require('./svp-browser-uploads');
test('slow fingerprint storage does not hold the shared database lock or expose completed upload rewrites', async () => {
  const pool = createSqlitePool(':memory:'), store = new SuperVidPlayerStore(pool);
  const original = { saveMedia: media.saveMedia, statMedia: media.statMedia, offload: media.offload };
  let enter, release;
  const entered = new Promise(resolve => { enter = resolve; });
  const released = new Promise(resolve => { release = resolve; });
  let writes = 0;
  media.statMedia = async () => ({ size: 1 });
  media.offload = async () => {};
  media.saveMedia = async () => { writes++; enter(); await released; };
  const app = express(); app.use(express.json());
  installBrowserUploads(app, { store, requireAccount: () => 'owner', managed: value => value,
    route: handler => (req, res, next) => Promise.resolve(handler(req, res)).catch(next),
    failure: (code, status = 400) => Object.assign(new Error(code), { status }),
  });
  const server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  try {
    await store.put('upload', { id: 'u', videoId: 'v', channelId: 'c', ownerAccountId: 'owner', mode: 'browser', state: 'uploading', size: 1 });
    await store.put('video', { id: 'v', channelId: 'c', ownerAccountId: 'owner', status: 'processing', published: false, autoCaptions: false });
    const post = () => fetch('http://127.0.0.1:' + server.address().port + '/uploads/browser', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'processed', uploadId: 'u', result: { fingerprint: {}, qualities: [{ height: 144 }], thumbnails: [] } }) });
    const pending = post(); await entered;
    let timer;
    const readable = await Promise.race([store.get('video', 'v'), new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Video reads blocked behind R2 storage')), 300); })]).finally(() => clearTimeout(timer));
    assert.equal(readable.status, 'processing');
    release();
    assert.equal((await pending).status, 200);
    assert.equal((await store.get('upload', 'u')).state, 'complete');
    assert.equal((await post()).status, 200);
    assert.equal(writes, 1, 'Completed uploads cannot replace the fingerprint');
  } finally {
    release(); Object.assign(media, original);
    server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); await pool.close();
  }
});
