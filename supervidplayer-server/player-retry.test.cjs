'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
test('playback retries temporary manifest and segment failures without retrying access restrictions', async () => {
  const calls = new Map();
  const window = { MunetiosExpressive: {}, SVPSettings: {} };
  const context = vm.createContext({ window, navigator: { userAgent: 'QA' }, console, AbortController, Intl,
    setTimeout: callback => setTimeout(callback, 0),
    fetch: async url => {
      const count = (calls.get(url) || 0) + 1; calls.set(url, count);
      const status = url.includes('restricted') ? 403 : count === 1 ? 503 : 200;
      return { ok: status === 200, status, body: { cancel: async () => {} }, json: async () => status === 403 ? { error: 'unsafe_video' } : { init: 'init.mp4', segments: [{ file: 'seg-0001.m4s', duration: 2 }] }, arrayBuffer: async () => new ArrayBuffer(8) };
    },
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../supervidplayer/svp-player.js'), 'utf8'), context);
  const [rendition] = window.SVPPlayerTools.onlineRenditions({ qualities: [{ height: 144, src: '/video/manifest.json' }] });
  await rendition.manifest(new AbortController().signal);
  await rendition.segment(0, new AbortController().signal);
  assert.equal(calls.get('/video/manifest.json'), 2);
  assert.equal(calls.get('/video/seg-0001.m4s'), 2);
  const [restricted] = window.SVPPlayerTools.onlineRenditions({ qualities: [{ height: 144, src: '/restricted/manifest.json' }] });
  await assert.rejects(restricted.manifest(new AbortController().signal), error => error.status === 403 && error.permanent);
  assert.equal(calls.get('/restricted/manifest.json'), 1);
});
