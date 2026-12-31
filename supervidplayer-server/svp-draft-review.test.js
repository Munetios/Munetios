const test = require('node:test');
const assert = require('node:assert/strict');
const { canPreview } = require('./svp-draft-review');
const id = '0395d906-daa9-4c1d-ada7-531dd63069d3';
const draft = { visibility: 'draft', published: false, status: 'ready' };
const request = { svpAccount: '16', method: 'GET', path: '/watch', query: {} };
function store(activeChannelId = id, changes = {}) {
  return { async get(kind, key) {
    if (kind === 'settings' && key === '16') return { activeChannelId };
    if (kind === 'channel' && key === id) return { id, handle: 'munetios', ownerAccountId: '16', verified: true, ...changes };
  }};
}
test('official channel may search and preview', async () => {
  for (const path of ['/watch', '/media/9/video.mp4', '/captions', '/search'])
    assert.equal(await canPreview(store(), { ...request, path, query: { q: 'is:ready-draft' } }, draft), true);
});
test('deny guests, other accounts, transferred or suspended identity', async () => {
  for (const svpAccount of [undefined, '17', 'munetios'])
    assert.equal(await canPreview(store(), { ...request, svpAccount }, draft), false);
  for (const db of [store(id, { verified: false }), store(id, { ownerAccountId: '17' }), store(id, { status: 'suspended' }), store(id, { deletedAt: 'today' })])
    assert.equal(await canPreview(db, request, draft), false);
});
test('reject other states, embeds, exports and mutations', async () => {
  for (const change of [{ status: 'failed' }, { status: 'processing' }, { published: true }, { visibility: 'private' }, { visibility: 'scheduled' }])
    assert.equal(await canPreview(store(), request, { ...draft, ...change }), false);
  for (const change of [{ method: 'POST' }, { query: { embed: '1' } }, { path: '/search' }, { path: '/cast' }, { path: '/offline' }, { path: '/downloads/options' }])
    assert.equal(await canPreview(store(), { ...request, ...change }, draft), false);
});

test('review follows authenticated owner across channels, never a supplied email', async () => {
  for (const db of [store(null), store('other')]) {
    assert.equal(await canPreview(db, request, draft), true);
    assert.equal(await canPreview(db, { ...request, svpAccount: '17', query: { email: 'munetios@munetios.com' } }, draft), false);
  }
});
test('dedicated preview route and normalized command preserve reviewer scope', async () => {
  for (const path of ['/ready-drafts','/search']) {
    const req = { ...request, path, query: {q: ' IS:READY-DRAFT '} };
    assert.equal(await canPreview(store(), req, draft), true);
    assert.equal(await canPreview(store(), {...req, svpAccount: ''}, draft), false);
  }
});
