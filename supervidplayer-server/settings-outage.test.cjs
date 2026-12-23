'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const schema = require('../supervidplayer/svp-settings-values');
const source = fs.readFileSync(path.join(__dirname, '../supervidplayer/svp-settings-state.js'), 'utf8').split('// Settings that change how other pages behave')[0];

function fixture({ storage = new Map(), accountId = 'a', down = false, failWrites = false, getGate } = {}) {
  const style = { setProperty() {}, removeProperty() {} };
  const root = { style, setAttribute() {}, toggleAttribute() {} };
  const app = { dataset: {}, querySelector: () => new EventTarget() };
  const document = Object.assign(new EventTarget(), { documentElement: root, body: { style }, querySelector: () => app, getElementById: () => null });
  const writes = [];
  let stored = schema.merge({}, { theme: 'dark', activeChannelId: 'first' });
  const server = { down, failWrites, accountId };
  const window = {
    SVPSettingsValues: schema,
    SVPStorage: { local: { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value), removeItem: key => storage.delete(key) } },
    SVPProgress: { track: work => work() },
  };
  vm.runInNewContext(source, {
    window, document, Event, CustomEvent, AbortSignal, structuredClone,
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    async fetch(_url, options = {}) {
      if (!options.method && getGate) await getGate;
      if (options.method) writes.push(JSON.parse(options.body));
      if (server.down || options.method && server.failWrites) return { ok: false, status: 503 };
      if (!server.accountId) return { ok: false, status: 401 };
      if (options.method) stored = schema.merge(stored, JSON.parse(options.body).settings);
      return { ok: true, status: 200, json: async () => ({ accountId: server.accountId, settings: stored }) };
    },
  });
  return { settings: window.SVPSettings, storage, server, writes };
}

test('appearance and local preferences work during an initial outage and survive reload', async () => {
  const first = fixture({ down: true });
  await first.settings.ready;
  const result = await first.settings.save({ theme: 'light', appearance: { reduceMotion: true }, alwaysCaptions: true });
  assert.equal(result.localOnly, true);
  assert.equal(first.settings.get().theme, 'light');
  assert.equal(first.settings.get().appearance.reduceMotion, true);
  assert.equal(first.settings.isSyncUnavailable(), true);
  assert.equal(first.writes.length, 0);
  const reload = fixture({ down: true, storage: first.storage });
  await reload.settings.ready;
  assert.equal(reload.settings.get().theme, 'light');
  assert.equal(reload.settings.get().alwaysCaptions, true);
});

test('local changes apply before the initial settings request finishes', async () => {
  let release;
  const f = fixture({ getGate: new Promise(resolve => { release = resolve; }) });
  const saved = f.settings.save({ theme: 'light' });
  assert.equal(f.settings.get().theme, 'light');
  release();
  await saved;
  assert.equal(f.settings.get().theme, 'light');
});

test('failed account sync retains preferences, retries later, and does not transfer to another account', async () => {
  const f = fixture({ failWrites: true });
  await f.settings.ready;
  await f.settings.save({ theme: 'light', captions: { size: 150 }, wellbeing: { breakReminder: 15 } });
  assert.equal(f.settings.get().theme, 'light');
  assert.equal(f.settings.isSyncUnavailable(), true);
  const offlineReload = fixture({ down: true, storage: f.storage });
  await offlineReload.settings.ready;
  assert.equal(offlineReload.settings.get().theme, 'light');
  const reload = fixture({ failWrites: true, storage: f.storage });
  await reload.settings.ready;
  assert.equal(reload.settings.get().captions.size, 150);
  assert.equal(reload.settings.isSyncUnavailable(), true);
  reload.server.failWrites = false;
  await reload.settings.retrySync();
  assert.equal(reload.settings.isSyncUnavailable(), false);
  assert.equal(reload.settings.get().theme, 'light');
  assert.equal(reload.storage.has('svp-menu-preferences:a'), false);
  const other = fixture({ accountId: 'b', storage: f.storage });
  await other.settings.ready;
  assert.equal(other.settings.get().theme, 'dark');
  assert.equal(other.writes.length, 0);
});

test('server-backed changes fail without being applied or queued locally', async () => {
  for (const down of [true, false]) {
    const f = fixture({ down, failWrites: true });
    await f.settings.ready;
    await assert.rejects(f.settings.save({ privacy: { privateFollowers: true } }));
    await assert.rejects(f.settings.save({ safeVideo: 'off' }));
    await assert.rejects(f.settings.save({ notifications: { uploads: false } }));
    assert.equal(f.settings.get().privacy.privateFollowers, false);
    assert.equal(f.settings.get().safeVideo, 'moderate');
    assert.equal(f.settings.get().notifications.uploads, true);
    assert.equal(f.storage.size, 0);
  }
});

test('a recovered guest session no longer writes settings for the previous account', async () => {
  const f = fixture();
  await f.settings.ready;
  f.server.accountId = null;
  await f.settings.retrySync();
  await f.settings.save({ theme: 'light' });
  assert.equal(f.settings.getAccountId(), null);
  assert.equal(f.writes.length, 0);
});
