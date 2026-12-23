'use strict';
// Watch parties kept in the store: two server instances share one party, a restart keeps it, idle parties end.
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { installWatchParty } = require('./svp-watch-party');

// The store's behavior: lists newest id first with an id cursor; change locks the record (like SELECT … FOR UPDATE)
function memoryStore() {
  const records = new Map(), locks = new Map();
  const id = (kind, value) => kind + ':' + value;
  const store = {
    records,
    async get(kind, value) { const item = records.get(id(kind, value)); return item ? structuredClone(item.document) : null; },
    async list(kind, { parent, limit = 100, cursor = '' } = {}) {
      return [...records.values()].filter(item => item.kind === kind && (parent === undefined || item.parent === parent) && (!cursor || String(item.document.id) < cursor))
        .sort((a, b) => String(a.document.id) < String(b.document.id) ? 1 : -1).slice(0, limit).map(item => structuredClone(item.document));
    },
    async put(kind, document, { parent = '' } = {}, _connection, create = false) {
      if (create && records.has(id(kind, document.id))) throw Object.assign(new Error('duplicate'), { code: 'ER_DUP_ENTRY' });
      records.set(id(kind, document.id), { kind, parent, document: structuredClone(document) });
      return document;
    },
    async remove(kind, value) { return records.delete(id(kind, value)); },
    async change(kind, value, work) {
      const key = id(kind, value), previous = locks.get(key) || Promise.resolve();
      let release; const mine = new Promise(resolve => { release = resolve; });
      locks.set(key, previous.then(() => mine));
      await previous;
      try {
        const item = records.get(key);
        if (!item) throw Object.assign(new Error('not_found'), { code: 'not_found', status: 404 });
        const document = structuredClone(item.document);
        await work(document, null);
        records.set(key, { ...item, document: structuredClone(document) });
        return document;
      } finally { release(); }
    },
  };
  return store;
}

const failure = (code, status = 400) => Object.assign(new Error(code), { code, status });
const text = (value, max) => String(value ?? '').trim().slice(0, max);
const videos = { v1: { id: 'v1', visibility: 'public' }, v2: { id: 'v2', visibility: 'unlisted' }, secret: { id: 'secret', visibility: 'private' } };

// One "server instance": its own router and memory, the shared store
async function instance(store) {
  const app = express();
  const router = express.Router();
  app.use(express.json());
  const route = handler => async (req, res) => { try { await handler(req, res); } catch (error) { if (!res.headersSent) res.status(error.status || 500).json({ error: error.code || error.message }); } };
  const access = async (_kind, value) => { if (!videos[value]) throw failure('not_found', 404); return videos[value]; };
  const party = installWatchParty(router, { store, route, access, failure, text });
  app.use('/api', router);
  const server = await new Promise(resolve => { const value = app.listen(0, '127.0.0.1', () => resolve(value)); });
  const base = 'http://127.0.0.1:' + server.address().port + '/api';
  const streams = new Set();
  return {
    party, base, server,
    async call(path, body) {
      const response = await fetch(base + path, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {});
      return { status: response.status, json: await response.json().catch(() => null) };
    },
    // Server-Sent Events reader: collects { event, data } and lets a test wait for one
    listen(query) {
      const controller = new AbortController(), events = [], waiters = [];
      const check = () => { for (const waiter of [...waiters]) { const found = events.find(waiter.match); if (found) { waiters.splice(waiters.indexOf(waiter), 1); waiter.resolve(found); } } };
      const done = fetch(base + '/parties/events?' + new URLSearchParams(query), { signal: controller.signal }).then(async response => {
        const decoder = new TextDecoder(); let buffer = '';
        for await (const chunk of response.body) {
          buffer += decoder.decode(chunk, { stream: true });
          let index;
          while ((index = buffer.indexOf('\n\n')) >= 0) {
            const block = buffer.slice(0, index); buffer = buffer.slice(index + 2);
            const event = /^event: (.*)$/m.exec(block)?.[1], data = /^data: (.*)$/m.exec(block)?.[1];
            if (event) { events.push({ event, data: JSON.parse(data) }); check(); }
          }
        }
        events.closed = true; check();
      }).catch(() => { events.closed = true; check(); });
      const stream = {
        events, done,
        wait(match, ms = 4000) {
          const found = events.find(match);
          if (found) return Promise.resolve(found);
          return new Promise((resolve, reject) => {
            const waiter = { match, resolve };
            waiters.push(waiter);
            setTimeout(() => { const at = waiters.indexOf(waiter); if (at >= 0) { waiters.splice(at, 1); reject(new Error('timed out waiting; got ' + events.map(item => item.event).join(','))); } }, ms);
          });
        },
        close() { controller.abort(); streams.delete(stream); },
      };
      streams.add(stream);
      return stream;
    },
    async stop() { for (const stream of streams) stream.close(); server.closeAllConnections?.(); await new Promise(resolve => server.close(resolve)); },
  };
}

test('a party is shared across server instances, survives a restart and keeps tokens hashed', async () => {
  const store = memoryStore();
  const a = await instance(store), b = await instance(store);
  try {
    // Host starts on instance A, guest joins through instance B
    const started = await a.call('/parties', { videoId: 'v1', name: 'Riley', position: 12 });
    assert.equal(started.status, 201);
    const code = started.json.party.code, host = started.json.member;
    assert.equal((await a.call('/parties', { videoId: 'secret', name: 'x' })).status, 409);
    const joined = await b.call('/parties/join', { code, name: 'Sam' });
    assert.equal(joined.status, 200);
    const guest = joined.json.member;
    assert.equal(joined.json.party.members.length, 2);
    // Tokens are never stored, only their hashes
    const saved = JSON.stringify(await store.get('watch-party', code));
    assert.ok(!saved.includes(host.token) && !saved.includes(guest.token));

    const hostEvents = a.listen({ code, member: host.id, token: host.token });
    const guestEvents = b.listen({ code, member: guest.id, token: guest.token });
    const hostSnapshot = await hostEvents.wait(item => item.event === 'snapshot');
    assert.equal(hostSnapshot.data.state.position, 12);
    await guestEvents.wait(item => item.event === 'snapshot');
    // Both online, as seen from the other instance
    await hostEvents.wait(item => item.event === 'members' && item.data.members.filter(member => member.online).length === 2);

    // Host on A plays from 30: the guest on B follows
    assert.equal((await a.call('/parties/action', { code, member: host.id, token: host.token, action: 'state', playing: true, position: 30, rate: 1 })).status, 200);
    const state = await guestEvents.wait(item => item.event === 'state' && item.data.position === 30);
    assert.equal(state.data.playing, true);
    assert.ok(Math.abs(state.data.serverNow - Date.now()) < 1000);
    // Guest on B chats: the host on A gets it, in order with the next state change
    await b.call('/parties/action', { code, member: guest.id, token: guest.token, action: 'message', text: 'Hi from B' });
    await b.call('/parties/action', { code, member: guest.id, token: guest.token, action: 'state', playing: false, position: 31 });
    await hostEvents.wait(item => item.event === 'state' && item.data.position === 31);
    const order = hostEvents.events.map(item => item.event === 'message' ? 'message' : item.event === 'state' ? 'state:' + item.data.position : null).filter(Boolean);
    assert.deepEqual(order, ['state:30', 'message', 'state:31']);
    // Reactions and host-only settings
    await b.call('/parties/action', { code, member: guest.id, token: guest.token, action: 'react', reaction: '🔥' });
    await hostEvents.wait(item => item.event === 'react' && item.data.reaction === '🔥');
    assert.equal((await b.call('/parties/action', { code, member: guest.id, token: guest.token, action: 'settings', everyoneControls: false })).status, 403);
    await a.call('/parties/action', { code, member: host.id, token: host.token, action: 'settings', everyoneControls: false });
    const members = await guestEvents.wait(item => item.event === 'members' && item.data.everyoneControls === false);
    assert.deepEqual(members.data.you, { id: guest.id, host: false, canControl: false });
    assert.equal((await b.call('/parties/action', { code, member: guest.id, token: guest.token, action: 'state', playing: true, position: 5 })).json.error, 'party_no_control');
    // A wrong token is refused
    assert.equal((await b.call('/parties/action', { code, member: guest.id, token: 'nope', action: 'message', text: 'x' })).status, 403);

    // Instance A restarts: the host reconnects to a new instance with the same token and keeps everything
    hostEvents.close();
    await a.stop();
    const c = await instance(store);
    try {
      const back = await c.call('/parties/join', { code, member: host.id, token: host.token, name: 'Riley' });
      assert.equal(back.status, 200);
      assert.equal(back.json.party.you.host, true);
      assert.deepEqual(back.json.party.messages.map(item => item.text), ['Hi from B']);
      const again = c.listen({ code, member: host.id, token: host.token });
      const snap = await again.wait(item => item.event === 'snapshot');
      assert.equal(snap.data.state.position, 31);
      assert.equal(snap.data.messages.length, 1);
      // Moving the party to another video reaches the guest on B
      await c.call('/parties/action', { code, member: host.id, token: host.token, action: 'video', videoId: 'v2' });
      const moved = await guestEvents.wait(item => item.event === 'video');
      assert.equal(moved.data.videoId, 'v2');
      assert.equal(moved.data.byName, 'Riley');
      // Removing the guest closes their stream with "removed"
      await c.call('/parties/action', { code, member: host.id, token: host.token, action: 'remove', memberId: guest.id });
      await guestEvents.wait(item => item.event === 'removed');
      assert.equal((await b.call('/parties/action', { code, member: guest.id, token: guest.token, action: 'message', text: 'x' })).status, 403);
      // Ending reaches everyone, then the party is gone
      await c.call('/parties/action', { code, member: host.id, token: host.token, action: 'end' });
      assert.equal((await again.wait(item => item.event === 'ended')).data.reason, 'host');
      assert.equal((await b.call('/parties?code=' + code)).status, 404);
      again.close();
    } finally { await c.stop(); }
    guestEvents.close();
  } finally {
    await b.stop();
  }
});

test('idle parties end and ended parties are cleaned up', async () => {
  const store = memoryStore();
  const a = await instance(store);
  try {
    const started = await a.call('/parties', { videoId: 'v1', name: 'Riley' });
    const code = started.json.party.code, host = started.json.member;
    await a.call('/parties/action', { code, member: host.id, token: host.token, action: 'message', text: 'hello' });
    // Nobody online for longer than the idle time
    const party = await store.get('watch-party', code);
    party.activeAt = Date.now() - 11 * 60 * 1000;
    await store.put('watch-party', party);
    await a.party.sweep();
    const ended = await store.get('watch-party', code);
    assert.equal(ended.ended, true);
    assert.equal((await a.call('/parties?code=' + code)).status, 404);
    // Two minutes later its records are removed
    ended.endedAt = Date.now() - 3 * 60 * 1000;
    await store.put('watch-party', ended);
    await a.party.sweep();
    assert.equal(await store.get('watch-party', code), null);
    assert.equal([...store.records.keys()].filter(key => key.includes(code)).length, 0);
  } finally { await a.stop(); }
});

test('an online member keeps the party going', async () => {
  const store = memoryStore();
  const a = await instance(store);
  try {
    const started = await a.call('/parties', { videoId: 'v1', name: 'Riley' });
    const code = started.json.party.code, host = started.json.member;
    const events = a.listen({ code, member: host.id, token: host.token });
    await events.wait(item => item.event === 'snapshot');
    const party = await store.get('watch-party', code);
    party.activeAt = Date.now() - 11 * 60 * 1000;
    await store.put('watch-party', party);
    await a.party.sweep();
    assert.equal((await store.get('watch-party', code)).ended, false);
    events.close();
  } finally { await a.stop(); }
});
