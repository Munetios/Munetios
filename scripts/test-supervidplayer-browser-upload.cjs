'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs/promises');
const os = require('node:os');
const express = require('express');
const { chromium } = require(require.resolve('playwright', { paths: [process.env.NODE_PATH || __dirname] }));
(async () => {
  const source = path.resolve(process.argv[2]);
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'svp-browser-upload-'));
  process.env.SVP_MEDIA_DIR = directory;
  const pool = require('../supervidplayer-server/svp-sqlite').createSqlitePool(':memory:');
  const app = express(); app.use(express.json());
  let origin;
  const { store } = require('../supervidplayer-server/supervidplayer').installSuperVidPlayer(app, pool, {
    resolveAccount: async req => req.get('test-account') === 'owner' ? { id: 'owner' } : null,
    expectedOrigin: () => origin, startWorker: false,
  });
  await store.ready();
  await store.put('channel', { id: 'qa', ownerAccountId: 'owner', name: 'Synthetic QA', username: 'synthetic_qa', visibility: 'public' });
  app.get('/sample.mp4', (_req, res) => res.sendFile(source));
  app.get('/test.html', (_req, res) => res.type('html').send('<!doctype html><title>Upload QA</title><script src="/supervidplayer/svp-browser-process.js"></script>'));
  app.use('/supervidplayer', express.static(path.resolve(__dirname, '../supervidplayer')));
  const server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  origin = 'http://127.0.0.1:' + server.address().port;
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const context = await browser.newContext({ extraHTTPHeaders: { 'test-account': 'owner' } });
    let page = await context.newPage();
    await page.goto(origin + '/test.html');
    const saved = await page.evaluate(async () => {
      const file = new File([await (await fetch('/sample.mp4')).blob()], 'synthetic.mp4', { type: 'video/mp4', lastModified: 123456 });
      const response = await fetch('/api/supervidplayer/uploads', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'create', channelId: 'qa', fileName: file.name, size: file.size, processing: 'browser' }) });
      if (!response.ok) throw new Error(await response.text());
      const record = await response.json();
      if (!await SVPBrowserProcess.saveSource(record.id, file)) throw new Error('Source was not saved');
      return { record, name: file.name, size: file.size, lastModified: file.lastModified };
    });
    assert.equal(saved.record.received, 0);
    await page.close();
    page = await context.newPage();
    await page.goto(origin + '/test.html');
    const result = await page.evaluate(async saved => {
      const file = await SVPBrowserProcess.restoreSource(saved.record.id, saved);
      if (!file || file.size !== saved.size || file.name !== saved.name || file.lastModified !== saved.lastModified) throw new Error('Source did not survive page closure');
      const wrong = await SVPBrowserProcess.restoreSource(saved.record.id, { ...saved, size: saved.size + 1 });
      if (wrong) throw new Error('Incomplete source accepted');
      const progress = [], rungs = [];
      window.qaFinished = false;
      window.qaJob = SVPBrowserProcess.run({ file, uploadId: saved.record.id, videoId: saved.record.videoId,
        onProgress: value => progress.push(value), onRung: (quality, video) => rungs.push({ height: quality.height, state: video.processing.state, progress: video.processing.progress, status: video.status })
      }).then(result => { window.qaResult = { result, progress, rungs }; window.qaFinished = true; }, error => { window.qaResult = { error: error.message }; window.qaFinished = true; });
      return true;
    }, saved);
    assert.equal(result, true);
    const foreground = await context.newPage(); await foreground.goto(origin + '/test.html'); await foreground.bringToFront();
    await page.waitForFunction(() => window.qaFinished, null, { timeout: 180000 });
    const completed = await page.evaluate(() => window.qaResult);
    assert.equal(completed.error, undefined);
    assert.equal(completed.progress[0], 0);
    assert.deepEqual(completed.rungs.map(q => q.height), [144, 240, 360, 480, 720, 1080]);
    assert.equal(completed.rungs[0].status, 'ready');
    assert.equal(completed.rungs[0].state, 'processing');
    assert.ok(completed.rungs[0].progress < 1);
    const video = await store.get('video', saved.record.videoId), upload = await store.get('upload', saved.record.id);
    assert.equal(video.processing.state, 'done'); assert.equal(video.processing.progress, 1);
    assert.equal(upload.state, 'complete'); assert.equal(upload.received, saved.size);
    assert.equal(video.published, false);
    assert.equal((await store.get('svp-job', 'copyright:' + video.id)).state, 'queued');
    assert.equal((await store.get('svp-job', 'safety:' + video.id)).state, 'queued');
    const cleanup = await page.evaluate(async saved => { await SVPBrowserProcess.clearSource(saved.record.id); return await SVPBrowserProcess.restoreSource(saved.record.id, saved); }, saved);
    assert.equal(cleanup, null);
    console.log('PASS source survives tab closure; incomplete files rejected; real browser worker uploads all qualities while another tab is active; progress starts at zero; first quality is playable before completion; backend completes upload and queues checks; source cache cleaned');
  } finally {
    await browser.close(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); await pool.close();
    await fs.rm(directory, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
