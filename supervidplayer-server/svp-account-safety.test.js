'use strict';
// SVP_TEST_SQLITE: always SQLite in memory, never a real database.   node --test supervidplayer-server/svp-account-safety.test.js
const test = require('node:test'), assert = require('node:assert/strict'), express = require('express');
const db = require('./svp-sqlite').createSqlitePool(':memory:');

test('blocked accounts and account deletion', async t => {
  let origin;
  const app = express(); app.use(express.json());
  app.use((req, _res, next) => { if (req.get('test-reauth')) req.session = { account: { id: req.get('test-user') } }; next(); });
  const { store } = require('./supervidplayer').installSuperVidPlayer(app, db, { resolveAccount: async req => req.get('test-user') ? { id: req.get('test-user') } : null, expectedOrigin: () => origin, startWorker: false });
  await store.ready();
  const server = app.listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve)); t.after(() => server.close());
  origin = 'http://127.0.0.1:' + server.address().port;
  const api = async (user, method, path, body, reauth) => {
    const response = await fetch(origin + '/api/supervidplayer' + path, { method, headers: { origin, 'Content-Type': 'application/json', ...(user ? { 'test-user': user } : {}), ...(reauth ? { 'test-reauth': '1' } : {}) }, body: body && JSON.stringify(body) });
    return [response.status, await response.json().catch(() => null)];
  };
  const channel = async (user, username) => { const [status, data] = await api(user, 'POST', '/channels', { name: username, username }); assert.equal(status, 201, JSON.stringify(data)); return data.channel; };
  const first = await channel('first', 'firstchannel'), second = await channel('second', 'secondchannel');

  assert.equal((await api(null, 'GET', '/blocks'))[0], 401);
  assert.equal((await api('second', 'POST', '/blocks', { channelId: second.id, action: 'block' }))[0], 400);
  assert.equal((await api('second', 'POST', '/blocks', { channelId: 'missing', action: 'block' }))[0], 404);
  await api('second', 'POST', '/blocks', { channelId: first.id, action: 'block' });
  assert.deepEqual((await api('second', 'POST', '/blocks', { channelId: first.id, action: 'block' }))[1].blocks, [{ id: first.id, name: 'firstchannel' }]);
  assert.deepEqual((await api('first', 'GET', '/blocks'))[1].blocks, []);
  assert.deepEqual((await api('second', 'POST', '/blocks', { channelId: first.id, action: 'unblock' }))[1].blocks, []);

  const post = async (user, target) => { const [status, data] = await api(user, 'POST', '/posts', { channelId: target.id, type: 'text', content: 'Hello' }); assert.equal(status, 201, JSON.stringify(data)); return data.post; };
  const mine = await post('first', first), theirs = await post('second', second);
  for (const [user, target, as] of [['second', mine, second], ['first', theirs, first]]) { const [status, data] = await api(user, 'POST', '/comments', { postId: target.id, channelId: as.id, content: 'Nice' }); assert.ok(status < 300, JSON.stringify(data)); }
  await store.put('video', { id: 'video-1', channelId: first.id, ownerAccountId: 'first', title: 'Mine', metadata: {} }, { owner: 'first', parent: first.id });
  await store.put('video', { id: 'video-2', channelId: second.id, ownerAccountId: 'second', title: 'Theirs', metadata: {} }, { owner: 'second', parent: second.id });
  await api('second', 'POST', '/channel/follow', { channelId: first.id, action: 'follow' });
  await api('first', 'POST', '/channel/follow', { channelId: second.id, action: 'follow' });

  assert.equal((await api('first', 'DELETE', '/account', { confirmation: 'DELETE' }))[0], 403, 'needs the password check');
  assert.equal((await api('first', 'DELETE', '/account', { confirmation: 'yes' }, true))[0], 422);
  assert.equal((await api('second', 'GET', '/channel?key=' + first.id))[0], 200);
  const [status, result] = await api('first', 'DELETE', '/account', { confirmation: 'DELETE' }, true);
  assert.equal(status, 200, JSON.stringify(result)); assert.deepEqual(result, { deleted: true, channels: 1, videos: 1 });

  const [left] = await db.execute("SELECT kind,id FROM munetios_svp_records WHERE (owner_id='first' OR parent_id=?) AND kind NOT IN ('channel-audit','moderation-audit','report')", [first.id]);
  assert.deepEqual(left, []);
  assert.equal(await store.get('video', 'video-1') || null, null);
  assert.ok(await store.get('video', 'video-2')); assert.ok(await store.get('channel', second.id)); assert.ok(await store.get('post', theirs.id));
  assert.equal((await api('second', 'GET', '/channel?key=' + second.id))[1].channel.followerCount, 0);
  assert.equal((await api('first', 'GET', '/channel/handle?handle=firstchannel'))[1].available, true, 'the handle is free again');
  assert.equal((await api('first', 'DELETE', '/account', { confirmation: 'DELETE' }, true))[0], 200, 'trying again is safe');
});
