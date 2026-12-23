'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const schema = require('../supervidplayer/svp-settings-values');

const deferred = () => {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
};
async function fixture() {
  const writes = [];
  let stored = { alwaysCaptions: false, activeChannelId: 'a' };
  const style = { setProperty() {}, removeProperty() {} };
  const root = { style, setAttribute() {}, toggleAttribute() {} };
  const app = { dataset: {}, querySelector: () => new EventTarget() };
  const document = Object.assign(new EventTarget(), {
    documentElement: root, body: { style }, querySelector: () => app, getElementById: () => null,
  });
  const storage = { getItem: () => null, setItem() {}, removeItem() {} };
  const window = {
    SVPSettingsValues: schema, SVPStorage: { local: storage },
    SVPProgress: { track: work => Promise.resolve().then(work) },
  };
  const context = vm.createContext({
    window, document, Event, CustomEvent, console, AbortSignal, structuredClone,
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    async fetch(_url, options = {}) {
      if (!options.method) return { ok: true, json: async () => ({ accountId: 'account', settings: stored }) };
      const gate = deferred();
      const entry = { gate, patch: JSON.parse(options.body).settings };
      writes.push(entry);
      const failed = await gate.promise;
      if (!failed) stored = { ...stored, ...entry.patch };
      return { ok: !failed, json: async () => ({ settings: stored }) };
    },
  });
  const source = fs.readFileSync(path.join(__dirname, '../supervidplayer/svp-settings-state.js'), 'utf8').split('// Settings that change how other pages behave')[0];
  vm.runInContext(source, context);
  await window.SVPSettings.ready;
  const waitForWrite = async count => {
    for (let at = 0; writes.length < count && at < 100; at++) await new Promise(resolve => setImmediate(resolve));
    assert.equal(writes.length, count);
    return writes[count - 1];
  };
  return { settings: window.SVPSettings, writes, waitForWrite };
}

test('selection changes immediately and new actions wait for its save', async () => {
  const { settings, waitForWrite } = await fixture();
  const saved = settings.save({ activeChannelId: 'b' }, { expectedAccountId: 'account' });
  assert.equal(settings.get().activeChannelId, 'b');
  let settled = false;
  const action = settings.resolveChannel([{ id: 'a' }, { id: 'b' }]).then(channel => { settled = true; return channel; });
  const write = await waitForWrite(1);
  assert.equal(settled, false);
  write.gate.resolve(false);
  await saved;
  assert.equal((await action).id, 'b');
});

test('earlier saves cannot replace the most recently selected channel', async () => {
  const { settings, waitForWrite } = await fixture();
  const theme = settings.save({ theme: 'dark' });
  const first = settings.save({ activeChannelId: 'b' });
  const last = settings.save({ activeChannelId: 'a' });
  (await waitForWrite(1)).gate.resolve(false);
  await theme;
  assert.equal(settings.get().activeChannelId, 'a');
  (await waitForWrite(2)).gate.resolve(false);
  await first;
  assert.equal(settings.get().activeChannelId, 'a');
  (await waitForWrite(3)).gate.resolve(false);
  await last;
  assert.equal(await settings.whenChannelReady(), 'a');
});

test('a failed switch stops pending actions instead of silently using the old channel', async () => {
  const { settings, waitForWrite } = await fixture();
  const saved = settings.save({ activeChannelId: 'b' });
  const action = settings.whenChannelReady();
  const rejectedSave = assert.rejects(saved);
  const rejectedAction = assert.rejects(action);
  (await waitForWrite(1)).gate.resolve(true);
  await Promise.all([rejectedSave, rejectedAction]);
  assert.equal(settings.get().activeChannelId, 'a');
  assert.equal(await settings.whenChannelReady(), 'a');
});

test('an unavailable selected channel never falls back to another channel', async () => {
  const { settings, waitForWrite } = await fixture();
  const saved = settings.save({ activeChannelId: 'removed' });
  (await waitForWrite(1)).gate.resolve(false);
  await saved;
  assert.equal(await settings.resolveChannel([{ id: 'a' }, { id: 'b' }]), null);
});
