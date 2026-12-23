'use strict';
// Casting links (GET /cast): node --test supervidplayer-server/cast.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const media = fs.mkdtempSync(path.join(os.tmpdir(), 'svp-cast-media-'));
process.env.SVP_MEDIA_DIR = media;
process.env.SVP_KEY_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'svp-cast-keys-'));
const { installVideoSystem } = require('./svp-video-system');
const { verifyMediaToken } = require('./svp-signing');

function setup(videos) {
  const routes = new Map(), records = new Map();
  const router = new Proxy({}, { get: (_, method) => (route, handler) => routes.set(method + ' ' + route, handler) });
  const store = {
    records,
    async get(kind, id) { return records.get(kind + ':' + id) || null; },
    async put(kind, value) { records.set(kind + ':' + value.id, value); return value; },
    async transaction(work) { return work(null); },
  };
  const failure = (code, status) => Object.assign(new Error(code), { code, status });
  installVideoSystem(router, {
    store, route: handler => handler, failure, text: value => String(value ?? ''), key: value => value,
    video: async id => { if (!videos[id]) throw failure('not_found', 404); return videos[id]; },
    requireAccount: () => 'viewer', access: async () => ({}), accessible: async () => true, settings: async () => ({}), updateSettings: async () => ({}),
    managedChannel: async () => { throw failure('forbidden', 403); },
  });
  const cast = async videoId => {
    let body, status = 200; const headers = {};
    const res = { set(name, value) { if (typeof name === 'object') Object.assign(headers, name); else headers[name] = value; return this; }, status(code) { status = code; return this; }, json(value) { body = value; return this; } };
    try { await routes.get('get /cast')({ query: { videoId }, svpAccount: 'viewer' }, res); }
    catch (error) { return { status: error.status, code: error.code }; }
    return { status, body, headers };
  };
  return { cast, records };
}

test('a cast link is a signed MP4 that a receiver (no session) can play for 6 hours', async () => {
  const { cast } = setup({ v1: { id: 'v1', status: 'ready', qualities: [{ height: 720 }, { height: 360 }] } });
  const result = await cast('v1');
  assert.equal(result.status, 200);
  assert.equal(result.body.type, 'video/mp4');
  assert.equal(result.headers['Cache-Control'], 'private, no-store');
  const url = new URL(result.body.url, 'https://example.test');
  assert.equal(url.pathname, '/api/supervidplayer/media/v1/download.mp4');
  const token = verifyMediaToken(url.searchParams.get('token'));
  assert.equal(token.v, 'v1');
  assert.equal(token.f, 'download.mp4');
  assert.equal(token.a, ''); // not tied to the viewer's account: the receiver has no session
  const hours = (token.exp - Date.now() / 1000) / 3600;
  assert.ok(hours > 5.9 && hours <= 6, String(hours));
});

test('videos above 1080p cast their 1080p MP4 (queued the first time)', async () => {
  const video = { id: 'v4k', status: 'ready', qualities: [{ height: 2160 }, { height: 1080 }, { height: 720 }] };
  const { cast, records } = setup({ v4k: video });
  let result = await cast('v4k');
  assert.match(result.body.url, /\/media\/v4k\/download\.mp4\?token=/);
  const job = [...records.values()].find(record => record.type === 'mp4-export');
  assert.equal(job?.videoId, 'v4k');
  assert.deepEqual(job.payload, { height: 1080 });
  fs.mkdirSync(path.join(media, 'v4k'), { recursive: true });
  fs.writeFileSync(path.join(media, 'v4k', 'mp4-1080.mp4'), 'mp4');
  result = await cast('v4k');
  const url = new URL(result.body.url, 'https://example.test');
  assert.equal(url.pathname, '/api/supervidplayer/media/v4k/mp4-1080.mp4');
  assert.equal(verifyMediaToken(url.searchParams.get('token')).f, 'mp4-1080.mp4');
});

test('no cast link while processing, while live, or for a video the viewer can\'t open', async () => {
  const { cast } = setup({
    processing: { id: 'processing', status: 'processing' },
    live: { id: 'live', status: 'ready', live: { state: 'live' } },
    ended: { id: 'ended', status: 'ready', live: { state: 'ended' } },
  });
  assert.equal((await cast('processing')).code, 'processing');
  assert.equal((await cast('live')).code, 'cast_unavailable');
  assert.equal((await cast('ended')).status, 200);
  assert.equal((await cast('missing')).status, 404);
});
