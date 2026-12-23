'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const express = require('express');
const { catalog, find } = require('./svp-games');
test('catalog has over 1,000 unique real titles with bundled icons and banners', () => {
  assert.ok(catalog.length > 1000); assert.equal(new Set(catalog.map(game => game.id)).size, catalog.length);
  for (const game of catalog) for (const field of ['icon', 'banner']) assert.ok(fs.statSync(path.join(__dirname, '..', game[field])).size > 100);
  assert.equal(find('Geometry Dash').id, 'steam-322170'); assert.equal(find('MunetDash').id, 'munet-dash');
});
test('game video feeds filter before pagination, apply Strict and privacy, and follows persist idempotently', async () => {
  const pool = require('./svp-sqlite').createSqlitePool(':memory:');
  const app = express(); app.use(express.json()); let origin;
  const { store } = require('./supervidplayer').installSuperVidPlayer(app, pool, { resolveAccount: async req => req.get('test-account') ? { id: req.get('test-account') } : null, expectedOrigin: () => origin, startWorker: false });
  const server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); }); origin = 'http://127.0.0.1:' + server.address().port;
  try {
    await store.put('channel', { id: 'publisher', ownerAccountId: 'publisher', name: 'QA', username: 'qa' });
    const base = { channelId: 'publisher', ownerAccountId: 'publisher', status: 'ready', published: true, visibility: 'public', category: 'gaming', rating: 'general', title: 'Game QA', safety: { state: 'completed', standard: 'allowed', strict: 'allowed' } };
    await store.put('video', { ...base, id: '000-match', gameId: 'steam-322170' });
    await store.put('video', { ...base, id: '000-hidden', gameId: 'steam-322170', visibility: 'draft', published: false });
    await store.put('video', { ...base, id: '000-restricted', gameId: 'steam-322170', safety: { state: 'restricted_standard', standard: 'restricted', strict: 'restricted' } });
    for (let index = 0; index < 1001; index++) await store.put('video', { ...base, id: 'zzz-' + String(index).padStart(4, '0'), gameId: 'steam-730' });
    const response = await fetch(origin + '/api/supervidplayer/games/steam-322170/videos?safevideo=strict'); assert.equal(response.status, 200);
    assert.deepEqual((await response.json()).videos.map(video => video.id), ['000-match']);
    const follow = state => fetch(origin + '/api/supervidplayer/games/steam-322170/follow', { method: 'POST', headers: { 'test-account': 'viewer', Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ follow: state }) });
    assert.equal((await follow(true)).status, 200); assert.equal((await follow(true)).status, 200);
    const status = await (await fetch(origin + '/api/supervidplayer/games/steam-322170', { headers: { 'test-account': 'viewer' } })).json(); assert.equal(status.following, true); assert.equal(status.followers, 1);
    assert.equal((await follow(false)).status, 200); assert.equal(await store.count('game-follow', { parent: 'steam-322170' }), 0);
  } finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); await pool.close(); }
});

test('recognition submits title, sampled frames and local logo references, rejects uncertain matches and preserves creator choices', async () => {
  const media = require('./svp-media'), originalRead = media.readMedia, originalFetch = global.fetch;
  const records = new Map();
  const store = { get: async (_kind, id) => structuredClone(records.get(id)), change: async (_kind, id, mutate) => { const video = structuredClone(records.get(id)); await mutate(video); records.set(id, video); return video; } };
  const frame = await require('sharp')({ create: { width: 320, height: 180, channels: 3, background: '#7211a0' } }).jpeg().toBuffer();
  media.readMedia = async (_id, file) => file === 'storyboard.json' ? JSON.stringify({ sheets: ['storyboard-001.jpg'] }) : frame;
  global.fetch = async url => new Response(fs.readFileSync(path.join(__dirname, '..', new URL(url).pathname)), { headers: { 'Content-Type': 'image/webp' } });
  let confidence = 0.95, chooseDuringScan = false;
  const handlers = require('./svp-edge-jobs').createEdgeHandlers(store, { ai: { run: async (_model, input) => {
    const content = input.messages[0].content;
    assert.match(content[0].text, /textures, HUD, recognizable logos/);
    assert.ok(content.filter(item => item.type === 'image_url').length >= 2);
    if (chooseDuringScan) records.set('v', { ...records.get('v'), gameId: 'munet-dash' });
    return { response: JSON.stringify({ title: 'Geometry Dash', confidence, evidence: 'Recognizable HUD and geometric gameplay textures' }) };
  } } });
  try {
    const seed = () => records.set('v', { id: 'v', status: 'ready', category: 'gaming', title: 'Geometry Dash gameplay' });
    seed(); await handlers.game({ videoId: 'v' }); assert.equal(records.get('v').gameDetection.gameId, 'steam-322170');
    seed(); confidence = 0.4; await handlers.game({ videoId: 'v' }); assert.equal(records.get('v').gameDetection.state, 'none');
    seed(); confidence = 0.95; chooseDuringScan = true; await handlers.game({ videoId: 'v' }); assert.equal(records.get('v').gameId, 'munet-dash');
  } finally { media.readMedia = originalRead; global.fetch = originalFetch; }
});

test('game ages apply Standard and Strict boundaries, including unrated entries', () => { const { allowed } = require('./svp-games'); for (const age of [0, 12, 16, 18, null]) { assert.equal(allowed({minimumAge:age},'off'),true); assert.equal(allowed({minimumAge:age},'moderate'),age!==null&&age<18); assert.equal(allowed({minimumAge:age},'strict'),age!==null&&age<16); } });
