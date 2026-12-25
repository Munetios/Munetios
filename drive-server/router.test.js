'use strict';
/*
 * Munetios Drive API tests: real HTTP requests against the router with SQLite (the D1 dialect) and in-memory
 * object storage. Accounts come from a stand-in for the Munetios Accounts session (x-test-account header),
 * the same way the existing Cloud tests do.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { createCipheriv, createHash, randomBytes } = require('node:crypto');
const express = require('express');
const { sqliteAdapter } = require('./db');
const { memoryObjects, diskObjects } = require('./objects');
const { createDriveCrypto, compositeHash } = require('./crypto');
const { createDriveStore } = require('./store');
const { createDriveRouter } = require('./router');
const { createMaintenance } = require('./index');
const { crc32 } = require('./zip');

const accounts = {
    alice: { id: '101', email: 'alice@example.com', displayName: 'Alice' },
    bob: { id: '202', email: 'bob@example.com', displayName: 'Bob' },
    carol: { id: '303', email: 'carol@example.com', displayName: '' },
};
const CHUNK = 256 * 1024;
const sha = buffer => createHash('sha256').update(buffer).digest('hex');

async function setup({ quota = 50_000_000_000, clock = null } = {}) {
    const db = sqliteAdapter(':memory:');
    const objects = memoryObjects();
    const crypto = createDriveCrypto(randomBytes(32));
    const time = { now: Date.now() };
    const store = createDriveStore({ db, objects, crypto, quota, now: clock || (() => time.now) });
    const app = express();
    app.use('/api/drive/v1', createDriveRouter({
        store, crypto, env: {},
        resolveAccount: async req => accounts[req.get('x-test-account')] || null,
        lookupAccountByEmail: async email => Object.values(accounts).find(account => account.email === email) || null,
        lookupPeople: async ids => Object.values(accounts).filter(account => ids.includes(account.id)),
    }));
    const server = http.createServer(app);
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const origin = `http://127.0.0.1:${server.address().port}`;
    async function call(method, url, { as, body, bytes, headers: extra = {}, origin: sentOrigin = origin, contentType } = {}) {
        const headers = { origin: sentOrigin, ...extra };
        if (as) headers['x-test-account'] = as;
        if (body !== undefined) headers['content-type'] = 'application/json';
        if (bytes !== undefined) headers['content-type'] = contentType || 'application/octet-stream';
        const response = await fetch(origin + '/api/drive/v1' + url, { method, headers, body: bytes ?? (body === undefined ? undefined : JSON.stringify(body)), redirect: 'manual' });
        const type = response.headers.get('content-type') || '';
        return { status: response.status, headers: response.headers, body: type.includes('json') ? await response.json() : Buffer.from(await response.arrayBuffer()) };
    }
    async function upload(as, parentId, name, data, { itemId, chunkSize = CHUNK, finish = true, mime = '' } = {}) {
        const created = await call('POST', '/uploads', { as, body: { parentId, itemId, name, size: data.length, chunkSize, mime } });
        if (created.status !== 201) return created;
        const hashes = [];
        for (let index = 0; index < created.body.chunkCount; index++) {
            const part = data.subarray(index * chunkSize, (index + 1) * chunkSize);
            hashes.push(sha(part));
            const sent = await call('PUT', `/uploads/${created.body.id}/chunks/${index}`, { as, bytes: part, headers: { 'x-chunk-sha256': sha(part) } });
            assert.equal(sent.status, 200, JSON.stringify(sent.body));
        }
        if (!finish) return created;
        const done = await call('POST', `/uploads/${created.body.id}/complete`, { as, body: { sha256: compositeHash(hashes) } });
        return { ...done, uploadId: created.body.id };
    }
    const boot = async as => (await call('GET', '/bootstrap', { as })).body;
    return { db, store, objects, crypto, call, upload, boot, time, origin, close: () => new Promise(resolve => { server.closeAllConnections?.(); server.close(resolve); }) };
}

test('uses the existing Munetios Accounts session and gives each account a private 50 GB drive', async () => {
    const t = await setup();
    try {
        assert.equal((await t.call('GET', '/bootstrap')).status, 401);
        const a = await t.boot('alice');
        assert.equal(a.account.id, '101');
        assert.equal(a.account.email, 'alice@example.com');
        assert.equal(a.usage.quota, 50_000_000_000);
        assert.equal(a.usage.used, 0);
        const b = await t.boot('bob');
        assert.notEqual(a.rootId, b.rootId);
        assert.equal((await t.boot('alice')).rootId, a.rootId, 'the root is created once');
    } finally { await t.close(); }
});

test('editor autosave creates one native file per account and retries safely across tabs', async () => {
    const t = await setup();
    try {
        const editor = { type: 'document', id: 'local-editor-id' };
        const path = '/editor-files/document/' + editor.id;
        const bytes = Buffer.from('editor fixture');
        const finish = { editor, sha256: compositeHash([sha(bytes)]) };
        const headers = { 'x-munetios-drive-account': '101' };
        const { rootId } = await t.boot('alice');
        const [first, second] = await Promise.all([1, 2].map(() =>
            t.upload('alice', rootId, 'Editor fixture.mwrite', bytes, { finish: false })));
        const complete = ({ body }, as = 'alice') => t.call('POST', `/uploads/${body.id}/complete`, { as, body: finish, headers });
        const results = await Promise.all([complete(first), complete(second)]);
        assert.deepEqual(results.map(result => result.status).sort(), [200, 409]);
        const winner = results[0].status === 200 ? first : second;
        const saved = (await complete(winner)).body.item;
        assert.equal((await t.call('GET', path, { as: 'alice', headers })).body.item.id, saved.id);
        assert.equal((await t.call('GET', path, { as: 'bob' })).status, 404);
        assert.equal((await complete(winner, 'bob')).body.error, 'accountChanged');
        assert.equal((await t.call('GET', `/items/${saved.id}/versions`, { as: 'alice' })).body.versions.length, 1);
    } finally { await t.close(); }
});

test('uploads in chunks with integrity checks, then downloads with range requests', async () => {
    const t = await setup();
    try {
        const { rootId } = await t.boot('alice');
        const data = randomBytes(CHUNK * 3 + 1234);
        const done = await t.upload('alice', rootId, 'big.bin', data);
        assert.equal(done.status, 200, JSON.stringify(done.body));
        assert.equal(done.body.item.size, data.length);
        assert.equal(done.body.usage.used, data.length);
        assert.equal(done.body.usage.reserved, 0);
        const id = done.body.item.id;
        const full = await t.call('GET', `/items/${id}/content`, { as: 'alice' });
        assert.equal(full.status, 200);
        assert.ok(full.body.equals(data));
        const part = await t.call('GET', `/items/${id}/content`, { as: 'alice', headers: { range: `bytes=${CHUNK - 10}-${CHUNK + 9}` } });
        assert.equal(part.status, 206);
        assert.equal(part.headers.get('content-range'), `bytes ${CHUNK - 10}-${CHUNK + 9}/${data.length}`);
        assert.ok(part.body.equals(data.subarray(CHUNK - 10, CHUNK + 10)));
        const suffix = await t.call('GET', `/items/${id}/content`, { as: 'alice', headers: { range: 'bytes=-100' } });
        assert.ok(suffix.body.equals(data.subarray(-100)));
        assert.equal((await t.call('GET', `/items/${id}/content`, { as: 'alice', headers: { range: `bytes=${data.length + 5}-` } })).status, 416);
        const download = await t.call('GET', `/items/${id}/content?download=1`, { as: 'alice' });
        assert.match(download.headers.get('content-disposition'), /^attachment; filename="big\.bin"/);

        // A corrupted chunk is rejected, and a wrong whole-file hash is rejected.
        const session = await t.call('POST', '/uploads', { as: 'alice', body: { parentId: rootId, name: 'x.bin', size: 300000, chunkSize: CHUNK } });
        const piece = randomBytes(CHUNK);
        assert.equal((await t.call('PUT', `/uploads/${session.body.id}/chunks/0`, { as: 'alice', bytes: piece, headers: { 'x-chunk-sha256': sha(Buffer.from('other')) } })).body.error, 'checksumMismatch');
        assert.equal((await t.call('PUT', `/uploads/${session.body.id}/chunks/0`, { as: 'alice', bytes: piece.subarray(0, 100) })).body.error, 'invalidChunkSize');
        await t.call('PUT', `/uploads/${session.body.id}/chunks/0`, { as: 'alice', bytes: piece });
        await t.call('PUT', `/uploads/${session.body.id}/chunks/1`, { as: 'alice', bytes: randomBytes(300000 - CHUNK) });
        assert.equal((await t.call('POST', `/uploads/${session.body.id}/complete`, { as: 'alice', body: { sha256: 'a'.repeat(64) } })).body.error, 'checksumMismatch');

        // Empty files work too.
        const empty = await t.upload('alice', rootId, 'empty.txt', Buffer.alloc(0));
        assert.equal(empty.status, 200);
        assert.equal((await t.call('GET', `/items/${empty.body.item.id}/content`, { as: 'alice' })).body.length, 0);
    } finally { await t.close(); }
});

test('stores file contents encrypted at rest', async () => {
    const t = await setup();
    try {
        const { rootId } = await t.boot('alice');
        const secret = Buffer.from('Quarterly plan: this sentence must never be stored in plaintext. '.repeat(50));
        await t.upload('alice', rootId, 'plan.txt', secret);
        const stored = [...t.objects.map.values()];
        assert.ok(stored.length > 0);
        for (const bytes of stored) assert.equal(bytes.includes(Buffer.from('Quarterly plan')), false);
    } finally { await t.close(); }
});

test('replacing a legacy end-to-end encrypted file keeps its history and existing link', async () => {
    const t = await setup();
    try {
        const { rootId } = await t.boot('alice');
        const original = Buffer.from('Legacy file contents');
        const keyId = t.store.newId();
        const key = randomBytes(32);
        const iv = randomBytes(12);
        const cipher = createCipheriv('aes-256-gcm', key, iv);
        cipher.setAAD(Buffer.from(`munetios-drive:file:${keyId}:0`));
        const bytes = Buffer.concat([iv, cipher.update(original), cipher.final(), cipher.getAuthTag()]);
        const encryption = { v: 2, keyId, plainSize: original.length, chunkPlain: CHUNK - 28 };
        const parent = await t.store.getItem(rootId);
        const legacyUpload = await t.store.createUpload('101', {
            parent, name: 'legacy.txt', mime: 'text/plain', size: bytes.length, chunkSize: CHUNK,
            lockMeta: JSON.stringify(encryption),
        });
        await t.store.putChunk(legacyUpload, 0, bytes, sha(bytes));
        const envelope = randomBytes(256).toString('base64url');
        const { item } = await t.store.completeUpload('101', await t.store.getUpload(legacyUpload.id), null, { boxes: { '101': envelope } });
        const link = await t.call('POST', `/items/${item.id}/links`, { as: 'alice', body: {
            grants: { [keyId]: { publicKey: key.toString('base64url') } },
        } });
        assert.equal(link.status, 201);
        const token = link.body.link.url.split('/drive/s/')[1];
        const publicPath = `/public/${token}/items/${item.id}/content`;
        assert.deepEqual((await t.call('GET', publicPath)).body, original);
        const rejected = await t.call('POST', '/uploads', { as: 'alice', body: {
            itemId: item.id, chunkSize: CHUNK, size: bytes.length,
            encryption: { v: 2, plainSize: original.length, chunkPlain: CHUNK - 28 },
        } });
        assert.equal(rejected.status, 400);

        const replacement = Buffer.from('New version encrypted at rest');
        const saved = await t.upload('alice', rootId, item.name, replacement, { itemId: item.id, mime: 'text/plain' });
        assert.equal(saved.status, 200);
        assert.equal(saved.body.item.encryption, null);
        assert.deepEqual((await t.call('GET', publicPath)).body, replacement);
        const oldVersion = `?version=${item.currentVersionId}`;
        assert.deepEqual((await t.call('GET', `/items/${item.id}/content` + oldVersion, { as: 'alice' })).body, bytes);
        const info = await t.call('GET', `/items/${item.id}/encryption` + oldVersion, { as: 'alice' });
        assert.deepEqual(info.body.encryption, encryption);
        assert.equal(info.body.envelope, envelope);
    } finally { await t.close(); }
});

test('resumes interrupted uploads and completes idempotently', async () => {
    const t = await setup();
    try {
        const { rootId } = await t.boot('alice');
        const data = randomBytes(CHUNK * 4);
        const created = await t.upload('alice', rootId, 'resume.bin', data, { finish: false });
        const id = created.body.id;
        // Pretend the connection dropped after two chunks: start a fresh session and ask what arrived.
        const session = await t.call('POST', '/uploads', { as: 'alice', body: { parentId: rootId, name: 'resume2.bin', size: data.length, chunkSize: CHUNK } });
        for (const index of [0, 2]) await t.call('PUT', `/uploads/${session.body.id}/chunks/${index}`, { as: 'alice', bytes: data.subarray(index * CHUNK, (index + 1) * CHUNK) });
        const status = await t.call('GET', `/uploads/${session.body.id}`, { as: 'alice' });
        assert.deepEqual(status.body.received, [0, 2]);
        const early = await t.call('POST', `/uploads/${session.body.id}/complete`, { as: 'alice', body: {} });
        assert.equal(early.status, 409);
        assert.deepEqual(early.body.missing, [1, 3]);
        for (const index of [1, 3]) await t.call('PUT', `/uploads/${session.body.id}/chunks/${index}`, { as: 'alice', bytes: data.subarray(index * CHUNK, (index + 1) * CHUNK) });
        const first = await t.call('POST', `/uploads/${session.body.id}/complete`, { as: 'alice', body: {} });
        assert.equal(first.status, 200);
        const again = await t.call('POST', `/uploads/${session.body.id}/complete`, { as: 'alice', body: {} });
        assert.equal(again.status, 200);
        assert.equal(again.body.item.id, first.body.item.id);
        // The listed active uploads include the unfinished one, so the app can offer to resume it.
        const active = await t.call('GET', '/uploads', { as: 'alice' });
        assert.deepEqual(active.body.uploads.map(upload => upload.id), [id]);
        // Cancelling releases its reservation.
        assert.equal((await t.boot('alice')).usage.reserved, data.length);
        await t.call('DELETE', `/uploads/${id}`, { as: 'alice' });
        assert.equal((await t.boot('alice')).usage.reserved, 0);
    } finally { await t.close(); }
});

test('enforces the quota on the server, including simultaneous uploads', async () => {
    const t = await setup({ quota: 1_000_000 });
    try {
        const { rootId } = await t.boot('alice');
        const a = await t.call('POST', '/uploads', { as: 'alice', body: { parentId: rootId, name: 'a.bin', size: 600_000, chunkSize: CHUNK } });
        assert.equal(a.status, 201);
        const b = await t.call('POST', '/uploads', { as: 'alice', body: { parentId: rootId, name: 'b.bin', size: 600_000, chunkSize: CHUNK } });
        assert.equal(b.status, 413);
        assert.equal(b.body.error, 'storageFull');
        // Many uploads at once never exceed the quota together.
        const racing = await Promise.all(Array.from({ length: 8 }, (_, n) => t.call('POST', '/uploads', { as: 'alice', body: { parentId: rootId, name: `r${n}.bin`, size: 100_000, chunkSize: CHUNK } })));
        assert.equal(racing.filter(result => result.status === 201).length, 4);
        const usage = (await t.boot('alice')).usage;
        assert.ok(usage.used + usage.reserved <= usage.quota);
        await t.call('DELETE', `/uploads/${a.body.id}`, { as: 'alice' });
        const c = await t.call('POST', '/uploads', { as: 'alice', body: { parentId: rootId, name: 'c.bin', size: 500_000, chunkSize: CHUNK } });
        assert.equal(c.status, 201);
        // Copies count too.
        for (const result of racing) if (result.status === 201) await t.call('DELETE', `/uploads/${result.body.id}`, { as: 'alice' });
        await t.call('DELETE', `/uploads/${c.body.id}`, { as: 'alice' });
        const file = await t.upload('alice', rootId, 'f.bin', randomBytes(400_000));
        assert.equal((await t.call('POST', '/items/copy', { as: 'alice', body: { ids: [file.body.item.id], parentId: rootId } })).status, 201);
        assert.equal((await t.call('POST', '/items/copy', { as: 'alice', body: { ids: [file.body.item.id], parentId: rootId } })).body.error, 'storageFull');
    } finally { await t.close(); }
});

test('one account cannot reach another account’s private files by changing IDs', async () => {
    const t = await setup();
    try {
        const { rootId } = await t.boot('alice');
        const bob = await t.boot('bob');
        const folder = (await t.call('POST', '/folders', { as: 'alice', body: { parentId: rootId, name: 'Private' } })).body.item;
        const file = (await t.upload('alice', folder.id, 'secret.txt', Buffer.from('top secret'))).body.item;
        const pending = await t.call('POST', '/uploads', { as: 'alice', body: { parentId: rootId, name: 'p.bin', size: 10, chunkSize: CHUNK } });
        const checks = [
            ['GET', `/items/${file.id}`], ['GET', `/items/${file.id}/content`], ['GET', `/items/${folder.id}/children`], ['GET', `/items/${rootId}/children`],
            ['GET', `/items/${file.id}/versions`], ['GET', `/items/${file.id}/sharing`], ['GET', `/items/${file.id}/activity`], ['GET', `/items/${file.id}/comments`],
            ['PATCH', `/items/${file.id}`, { name: 'mine.txt' }], ['POST', '/items/trash', { ids: [file.id] }], ['POST', '/items/delete', { ids: [file.id] }],
            ['POST', '/items/move', { ids: [file.id], parentId: bob.rootId }], ['POST', '/items/copy', { ids: [file.id], parentId: bob.rootId }],
            ['POST', '/folders', { parentId: folder.id, name: 'x' }], ['POST', '/uploads', { parentId: folder.id, name: 'y', size: 1, chunkSize: CHUNK }],
            ['POST', '/uploads', { itemId: file.id, size: 1, chunkSize: CHUNK }], ['GET', `/uploads/${pending.body.id}`], ['DELETE', `/uploads/${pending.body.id}`],
            ['POST', `/items/${file.id}/links`, {}], ['POST', `/items/${file.id}/permissions`, { email: 'bob@example.com', role: 'editor' }],
            ['POST', '/zip', { ids: [file.id] }], ['POST', '/shortcuts', { targetId: file.id }], ['POST', '/items/star', { ids: [file.id], starred: true }],
            ['GET', `/search?folder=${folder.id}`], ['POST', `/items/${file.id}/duplicate`, {}],
        ];
        for (const [method, url, body] of checks) {
            const result = await t.call(method, url, { as: 'bob', body });
            assert.equal(result.status, 404, `${method} ${url} returned ${result.status}`);
        }
        const chunk = await t.call('PUT', `/uploads/${pending.body.id}/chunks/0`, { as: 'bob', bytes: Buffer.alloc(10) });
        assert.equal(chunk.status, 404);
        const search = await t.call('GET', '/search?q=secret', { as: 'bob' });
        assert.equal(search.body.items.length, 0);
        assert.equal((await t.call('GET', '/search?q=secret', { as: 'alice' })).body.items.length, 1);
    } finally { await t.close(); }
});

test('folders: nested creation, folder upload paths, moves, copies, and breadcrumbs', async () => {
    const t = await setup();
    try {
        const { rootId } = await t.boot('alice');
        const path = await t.call('POST', '/folders/path', { as: 'alice', body: { parentId: rootId, path: ['Projects', '2026', 'Drive'] } });
        assert.equal(path.status, 200);
        const again = await t.call('POST', '/folders/path', { as: 'alice', body: { parentId: rootId, path: ['Projects', '2026', 'Drive'] } });
        assert.equal(again.body.item.id, path.body.item.id, 'existing folders are reused');
        const drive = path.body.item;
        const file = (await t.upload('alice', drive.id, 'notes.md', Buffer.from('# Notes'))).body.item;
        const details = await t.call('GET', `/items/${file.id}`, { as: 'alice' });
        assert.deepEqual(details.body.breadcrumbs.map(crumb => crumb.name), ['My Drive', 'Projects', '2026', 'Drive']);
        const projects = (await t.call('GET', `/items/${rootId}/children`, { as: 'alice' })).body.items[0];
        assert.equal((await t.call('POST', '/items/move', { as: 'alice', body: { ids: [projects.id], parentId: drive.id } })).body.error, 'invalidMove');
        const archive = (await t.call('POST', '/folders', { as: 'alice', body: { parentId: rootId, name: 'Archive', color: '#FF00AA' } })).body.item;
        assert.equal(archive.color, '#ff00aa');
        await t.call('POST', '/items/move', { as: 'alice', body: { ids: [drive.id], parentId: archive.id } });
        const moved = await t.call('GET', `/items/${file.id}`, { as: 'alice' });
        assert.deepEqual(moved.body.breadcrumbs.map(crumb => crumb.name), ['My Drive', 'Archive', 'Drive']);
        const copied = await t.call('POST', '/items/copy', { as: 'alice', body: { ids: [archive.id], parentId: rootId } });
        assert.equal(copied.status, 201);
        const copyChildren = await t.call('GET', `/items/${copied.body.items[0].id}/children`, { as: 'alice' });
        assert.equal(copyChildren.body.items[0].name, 'Drive');
        const inner = await t.call('GET', `/items/${copyChildren.body.items[0].id}/children`, { as: 'alice' });
        assert.equal(inner.body.items[0].name, 'notes.md');
        assert.equal((await t.call('GET', `/items/${inner.body.items[0].id}/content`, { as: 'alice' })).body.toString(), '# Notes');
        assert.equal((await t.boot('alice')).usage.used, 14, 'the copy is counted');
        const renamed = await t.call('PATCH', `/items/${file.id}`, { as: 'alice', body: { name: 'readme.md', description: 'Docs', baseVersion: moved.body.item.version } });
        assert.equal(renamed.body.item.name, 'readme.md');
        assert.equal((await t.call('PATCH', `/items/${file.id}`, { as: 'alice', body: { name: 'stale.md', baseVersion: moved.body.item.version } })).status, 409);
        assert.equal((await t.call('PATCH', `/items/${file.id}`, { as: 'alice', body: { name: '../evil' } })).body.error, 'invalidName');
        await t.call('PUT', `/items/${file.id}/tags`, { as: 'alice', body: { tags: ['work', 'docs', 'work'] } });
        assert.deepEqual((await t.call('GET', `/items/${file.id}`, { as: 'alice' })).body.item.tags, ['docs', 'work']);
        assert.equal((await t.call('GET', '/search?q=docs', { as: 'alice' })).body.items.length >= 1, true);
        const shortcut = await t.call('POST', '/shortcuts', { as: 'alice', body: { targetId: file.id, parentId: rootId } });
        assert.equal(shortcut.body.item.target.id, file.id);
        const duplicate = await t.call('POST', `/items/${file.id}/duplicate`, { as: 'alice', body: {} });
        assert.equal(duplicate.body.item.name, 'readme (copy).md');
        // Pagination returns every child exactly once.
        for (let n = 0; n < 7; n++) await t.call('POST', '/folders', { as: 'alice', body: { parentId: archive.id, name: `Folder ${n}` } });
        const seen = [];
        let cursor = null;
        do {
            const page = await t.call('GET', `/items/${archive.id}/children?limit=3${cursor ? `&cursor=${cursor}` : ''}`, { as: 'alice' });
            seen.push(...page.body.items.map(item => item.name));
            cursor = page.body.cursor;
        } while (cursor);
        assert.equal(seen.length, 8);
        assert.equal(new Set(seen).size, 8);
    } finally { await t.close(); }
});

test('sharing: roles, inherited folder permissions, comments, ownership, and revoking access', async () => {
    const t = await setup();
    try {
        const { rootId } = await t.boot('alice');
        await t.boot('bob');
        const folder = (await t.call('POST', '/folders', { as: 'alice', body: { parentId: rootId, name: 'Team' } })).body.item;
        const file = (await t.upload('alice', folder.id, 'plan.txt', Buffer.from('plan'))).body.item;
        assert.equal((await t.call('POST', `/items/${folder.id}/permissions`, { as: 'alice', body: { email: 'nobody@example.com', role: 'viewer' } })).body.error, 'noAccount');
        assert.equal((await t.call('POST', `/items/${folder.id}/permissions`, { as: 'alice', body: { email: 'alice@example.com', role: 'viewer' } })).body.error, 'isOwner');
        assert.equal((await t.call('POST', `/items/${folder.id}/permissions`, { as: 'alice', body: { email: 'bob@example.com', role: 'viewer' } })).status, 201);
        // Bob reads the file through the folder permission but can't change it or comment.
        assert.equal((await t.call('GET', `/items/${file.id}/content`, { as: 'bob' })).body.toString(), 'plan');
        assert.equal((await t.call('PATCH', `/items/${file.id}`, { as: 'bob', body: { name: 'x.txt' } })).status, 403);
        assert.equal((await t.call('POST', `/items/${file.id}/comments`, { as: 'bob', body: { body: 'Hi' } })).status, 403);
        assert.equal((await t.call('POST', `/items/${file.id}/links`, { as: 'bob', body: {} })).status, 403);
        const shared = await t.call('GET', '/shared-with-me', { as: 'bob' });
        assert.deepEqual(shared.body.items.map(item => item.id), [folder.id]);
        const notes = await t.call('GET', '/notifications', { as: 'bob' });
        assert.equal(notes.body.notifications[0].kind, 'shared');
        assert.equal((await t.call('GET', '/shared-by-me', { as: 'alice' })).body.items[0].id, folder.id);
        // Commenter, then editor.
        await t.call('PATCH', `/items/${folder.id}/permissions/202`, { as: 'alice', body: { role: 'commenter' } });
        const comment = await t.call('POST', `/items/${file.id}/comments`, { as: 'bob', body: { body: 'Looks good' } });
        assert.equal(comment.status, 201);
        await t.call('POST', `/items/${file.id}/comments`, { as: 'alice', body: { body: 'Thanks', parentId: comment.body.id } });
        const comments = await t.call('GET', `/items/${file.id}/comments`, { as: 'bob' });
        assert.deepEqual(comments.body.comments.map(entry => [entry.body, entry.parentId]), [['Looks good', null], ['Thanks', comment.body.id]]);
        assert.equal((await t.call('PATCH', `/items/${file.id}`, { as: 'bob', body: { name: 'x.txt' } })).status, 403);
        await t.call('PATCH', `/items/${folder.id}/permissions/202`, { as: 'alice', body: { role: 'editor' } });
        assert.equal((await t.call('PATCH', `/items/${file.id}`, { as: 'bob', body: { name: 'plan-v2.txt' } })).status, 200);
        const bobsUpload = await t.upload('bob', folder.id, 'bob.txt', Buffer.from('from bob'));
        assert.equal(bobsUpload.status, 200);
        assert.equal(bobsUpload.body.item.owner.id, '202');
        // Alice owns the folder, so she can edit what Bob added there.
        assert.equal((await t.call('PATCH', `/items/${bobsUpload.body.item.id}`, { as: 'alice', body: { name: 'from-bob.txt' } })).status, 200);
        const sharing = await t.call('GET', `/items/${file.id}/sharing`, { as: 'alice' });
        assert.equal(sharing.body.inherited[0].fromName, 'Team');
        // Ownership moves only to an editor with direct access.
        assert.equal((await t.call('POST', `/items/${file.id}/owner`, { as: 'alice', body: { accountId: '202' } })).body.error, 'mustBeEditor');
        await t.call('POST', `/items/${file.id}/permissions`, { as: 'alice', body: { email: 'bob@example.com', role: 'editor' } });
        const transferred = await t.call('POST', `/items/${file.id}/owner`, { as: 'alice', body: { accountId: '202' } });
        assert.equal(transferred.status, 200);
        assert.equal(transferred.body.item.owner.id, '202');
        assert.equal((await t.boot('bob')).usage.used, 4 + 8);
        // Revoking the folder permission removes access to everything inside, including in search.
        await t.call('DELETE', `/items/${folder.id}/permissions/202`, { as: 'alice' });
        assert.equal((await t.call('GET', `/items/${folder.id}/children`, { as: 'bob' })).status, 404);
        assert.equal((await t.call('GET', '/search?q=from', { as: 'bob' })).body.items.length, 1, 'Bob still owns his own upload');
        // Locked (end-to-end encrypted) files can't be shared.
        const meta = { v: 1, iv: 'AAAAAAAAAAAAAAAA', wrappedKey: 'k'.repeat(60), plainSize: 1, chunkPlain: CHUNK - 28 };
        const locked = await t.call('POST', '/uploads', { as: 'alice', body: { parentId: rootId, name: 'vault.bin', size: 29, chunkSize: CHUNK, locked: true, lockMeta: meta } });
        await t.call('PUT', `/uploads/${locked.body.id}/chunks/0`, { as: 'alice', bytes: randomBytes(29) });
        const lockedItem = (await t.call('POST', `/uploads/${locked.body.id}/complete`, { as: 'alice', body: {} })).body.item;
        assert.equal(lockedItem.locked, true);
        assert.equal((await t.call('POST', `/items/${lockedItem.id}/links`, { as: 'alice', body: {} })).body.error, 'lockedNotShareable');
        assert.equal((await t.call('POST', `/items/${lockedItem.id}/permissions`, { as: 'alice', body: { email: 'bob@example.com', role: 'viewer' } })).body.error, 'lockedNotShareable');
        assert.equal((await t.call('GET', `/items/${lockedItem.id}/content`, { as: 'alice' })).headers.get('content-type'), 'application/octet-stream');
    } finally { await t.close(); }
});

test('view-only and commenter shares cannot inspect editor collaborators through the sharing API', async () => {
    const t = await setup();
    try {
        const { rootId } = await t.boot('alice');
        await t.boot('bob');
        await t.boot('carol');
        const folder = (await t.call('POST', '/folders', { as: 'alice', body: { parentId: rootId, name: 'Private roster' } })).body.item;
        const file = (await t.upload('alice', folder.id, 'notes.txt', Buffer.from('private roster'))).body.item;
        await t.call('POST', `/items/${folder.id}/permissions`, { as: 'alice', body: { email: 'bob@example.com', role: 'viewer' } });
        await t.call('POST', `/items/${file.id}/permissions`, { as: 'alice', body: { email: 'carol@example.com', role: 'editor' } });

        const editor = await t.call('GET', `/items/${file.id}/sharing`, { as: 'carol' });
        assert.equal(editor.status, 200);
        assert.equal(editor.body.people.some(person => person.role === 'editor'), true);

        for (const role of ['viewer', 'commenter']) {
            if (role === 'commenter') {
                await t.call('PATCH', `/items/${folder.id}/permissions/202`, { as: 'alice', body: { role } });
            }
            const sharing = await t.call('GET', `/items/${file.id}/sharing`, { as: 'bob' });
            assert.equal(sharing.status, 200);
            assert.equal(sharing.body.role, role);
            assert.equal(sharing.body.owner, null);
            assert.deepEqual(sharing.body.people, []);
            assert.deepEqual(sharing.body.inherited, []);
            assert.deepEqual(sharing.body.links, []);
            assert.equal(JSON.stringify(sharing.body).includes('carol@example.com'), false);
            assert.equal(JSON.stringify(sharing.body).includes('303'), false);
        }

        const publicLink = await t.call('POST', `/items/${file.id}/links`, { as: 'alice', body: { role: 'viewer' } });
        assert.equal(publicLink.status, 201);
        const token = publicLink.body.link.url.split('/drive/s/')[1];
        const publicResult = await t.call('GET', `/public/${token}`);
        assert.equal(publicResult.status, 200);
        assert.equal(JSON.stringify(publicResult.body).includes('carol@example.com'), false);
        assert.equal(Object.hasOwn(publicResult.body, 'people'), false);
    } finally { await t.close(); }
});

test('public links: unpredictable tokens, passwords, expiry, revocation, download limits, and folder scope', async () => {
    const t = await setup();
    try {
        const { rootId } = await t.boot('alice');
        const folder = (await t.call('POST', '/folders', { as: 'alice', body: { parentId: rootId, name: 'Public' } })).body.item;
        const inside = (await t.upload('alice', folder.id, 'photo.png', Buffer.from('89504e470d0a1a0a', 'hex'))).body.item;
        const outside = (await t.upload('alice', rootId, 'private.txt', Buffer.from('no'))).body.item;
        const link = (await t.call('POST', `/items/${folder.id}/links`, { as: 'alice', body: { role: 'viewer', allowDownload: false } })).body.link;
        const token = link.url.split('/drive/s/')[1];
        assert.match(token, /^[A-Za-z0-9_-]{43}$/);
        assert.equal((await t.call('GET', '/public/' + 'A'.repeat(43))).status, 404);
        const opened = await t.call('GET', `/public/${token}`);
        assert.equal(opened.body.item.name, 'Public');
        const listing = await t.call('GET', `/public/${token}/children`);
        assert.deepEqual(listing.body.items.map(item => item.name), ['photo.png']);
        assert.equal((await t.call('GET', `/public/${token}/items/${inside.id}/content`)).status, 200);
        assert.equal((await t.call('GET', `/public/${token}/items/${inside.id}/content?download=1`)).body.error, 'downloadDisabled');
        assert.equal((await t.call('GET', `/public/${token}/items/${outside.id}/content`)).status, 404, 'files outside the shared folder stay private');
        // Passwords
        await t.call('PATCH', `/links/${link.id}`, { as: 'alice', body: { password: 'correct horse' } });
        assert.equal((await t.call('GET', `/public/${token}`)).body.error, 'passwordRequired');
        assert.equal((await t.call('POST', `/public/${token}/unlock`, { body: { password: 'wrong' } })).body.error, 'wrongPassword');
        const unlocked = await t.call('POST', `/public/${token}/unlock`, { body: { password: 'correct horse' } });
        const cookie = unlocked.headers.get('set-cookie').split(';')[0];
        assert.equal((await t.call('GET', `/public/${token}`, { headers: { cookie } })).status, 200);
        const invalidCookie = cookie.replace(/\.(.)/, (_, character) => character === 'A' ? '.B' : '.A');
        assert.equal((await t.call('GET', `/public/${token}`, { headers: { cookie: invalidCookie } })).status, 401);
        // Expiry and revocation
        await t.call('PATCH', `/links/${link.id}`, { as: 'alice', body: { password: null, expiresAt: Date.now() + 50 } });
        await new Promise(resolve => setTimeout(resolve, 80));
        assert.equal((await t.call('GET', `/public/${token}`)).status, 410);
        await t.call('PATCH', `/links/${link.id}`, { as: 'alice', body: { expiresAt: null } });
        assert.equal((await t.call('GET', `/public/${token}`)).status, 200);
        await t.call('DELETE', `/links/${link.id}`, { as: 'alice' });
        assert.equal((await t.call('GET', `/public/${token}`)).status, 404);
        assert.equal((await t.call('GET', `/items/${folder.id}/sharing`, { as: 'alice' })).body.links.length, 0);
    } finally { await t.close(); }
});

test('version history: new versions, labels, restore, delete, and quota', async () => {
    const t = await setup();
    try {
        const { rootId } = await t.boot('alice');
        await t.boot('bob');
        const v1 = (await t.upload('alice', rootId, 'doc.txt', Buffer.from('one'))).body.item;
        await t.call('POST', `/items/${v1.id}/permissions`, { as: 'alice', body: { email: 'bob@example.com', role: 'editor' } });
        const v2 = await t.upload('bob', null, 'ignored', Buffer.from('two!!'), { itemId: v1.id });
        assert.equal(v2.status, 200);
        const stale = await t.upload('alice', rootId, 'ignored', Buffer.from('stale draft'), { itemId: v1.id, finish: false });
        const conflict = await t.call('POST', `/uploads/${stale.body.id}/complete`, { as: 'alice', body: { baseVersion: v1.currentVersionId } });
        assert.equal(conflict.status, 409);
        assert.equal(conflict.body.error, 'versionChanged');
        await t.call('DELETE', `/uploads/${stale.body.id}`, { as: 'alice' });
        assert.equal((await t.call('GET', `/items/${v1.id}/content`, { as: 'alice' })).body.toString(), 'two!!');
        const list = await t.call('GET', `/items/${v1.id}/versions`, { as: 'alice' });
        assert.equal(list.body.versions.length, 2);
        assert.equal(list.body.versions[0].author.id, '202', 'shows who changed a shared file');
        assert.equal((await t.boot('alice')).usage.used, 8, 'every retained version counts toward the owner');
        const old = list.body.versions[1];
        await t.call('PATCH', `/items/${v1.id}/versions/${old.id}`, { as: 'alice', body: { label: 'First draft', keepForever: true } });
        assert.equal((await t.call('GET', `/items/${v1.id}/content?version=${old.id}`, { as: 'alice' })).body.toString(), 'one');
        const restored = await t.call('POST', `/items/${v1.id}/versions/${old.id}/restore`, { as: 'alice', body: {} });
        assert.equal(restored.body.item.size, 3);
        assert.equal((await t.call('GET', `/items/${v1.id}/content`, { as: 'alice' })).body.toString(), 'one');
        assert.equal((await t.call('DELETE', `/items/${v1.id}/versions/${old.id}`, { as: 'alice' })).body.error, 'currentVersion');
        const newer = list.body.versions[0];
        const removed = await t.call('DELETE', `/items/${v1.id}/versions/${newer.id}`, { as: 'alice' });
        assert.equal(removed.body.usage.used, 3);
        const activity = await t.call('GET', `/items/${v1.id}/activity`, { as: 'alice' });
        assert.ok(activity.body.activity.some(entry => entry.action === 'version' && entry.actor.id === '202'));
    } finally { await t.close(); }
});

test('Trash: hides contents, restores to the original place, frees storage, and purges after 30 days', async () => {
    const time = { now: Date.now() };
    const t = await setup({ clock: () => time.now });
    try {
        const { rootId } = await t.boot('alice');
        const folder = (await t.call('POST', '/folders', { as: 'alice', body: { parentId: rootId, name: 'Old' } })).body.item;
        const file = (await t.upload('alice', folder.id, 'a.txt', Buffer.from('12345'))).body.item;
        await t.call('POST', '/items/trash', { as: 'alice', body: { ids: [folder.id] } });
        assert.equal((await t.call('GET', `/items/${rootId}/children`, { as: 'alice' })).body.items.length, 0);
        assert.equal((await t.call('GET', '/search?q=a.txt', { as: 'alice' })).body.items.length, 0);
        const trash = await t.call('GET', '/trash', { as: 'alice' });
        assert.deepEqual(trash.body.items.map(item => item.id), [folder.id]);
        assert.ok(Math.abs(trash.body.items[0].purgeAfter - time.now - 30 * 86_400_000) < 1000);
        assert.equal((await t.boot('alice')).usage.used, 5, 'Trash still counts');
        await t.call('POST', '/items/restore', { as: 'alice', body: { ids: [folder.id] } });
        assert.equal((await t.call('GET', `/items/${folder.id}/children`, { as: 'alice' })).body.items[0].id, file.id);
        // Restoring a file whose folder is gone puts it in My Drive.
        await t.call('POST', '/items/trash', { as: 'alice', body: { ids: [file.id] } });
        await t.call('POST', '/items/trash', { as: 'alice', body: { ids: [folder.id] } });
        await t.call('POST', '/items/restore', { as: 'alice', body: { ids: [file.id] } });
        assert.equal((await t.call('GET', `/items/${file.id}`, { as: 'alice' })).body.item.parentId, rootId);
        // Permanent deletion frees storage at once.
        const deleted = await t.call('POST', '/items/delete', { as: 'alice', body: { ids: [file.id] } });
        assert.equal(deleted.body.usage.used, 0);
        assert.equal(t.objects.map.size, 0, 'encrypted objects are removed');
        // Scheduled cleanup after 30 days.
        const other = (await t.upload('alice', rootId, 'b.txt', Buffer.from('xyz'))).body.item;
        await t.call('POST', '/items/trash', { as: 'alice', body: { ids: [other.id] } });
        time.now += 31 * 86_400_000;
        await createMaintenance(t.store, { log: { error() {} } })();
        assert.equal((await t.call('GET', '/trash', { as: 'alice' })).body.items.length, 0);
        assert.equal((await t.boot('alice')).usage.used, 0);
        // Abandoned uploads are cleaned up and release their reservation.
        const abandoned = await t.call('POST', '/uploads', { as: 'alice', body: { parentId: rootId, name: 'z.bin', size: 1000, chunkSize: CHUNK } });
        assert.equal(abandoned.status, 201);
        time.now += 8 * 86_400_000;
        await createMaintenance(t.store, { log: { error() {} } })();
        assert.equal((await t.boot('alice')).usage.reserved, 0);
        await t.call('POST', '/trash/empty', { as: 'alice', body: {} });
        assert.equal((await t.call('GET', '/trash', { as: 'alice' })).body.items.length, 0);
    } finally { await t.close(); }
});

test('security: CSRF, content types, sandboxed previews, path traversal, and safe errors', async () => {
    const t = await setup();
    try {
        const { rootId } = await t.boot('alice');
        assert.equal((await t.call('POST', '/folders', { as: 'alice', body: { parentId: rootId, name: 'x' }, origin: 'https://evil.example' })).status, 403);
        assert.equal((await t.call('POST', '/folders', { as: 'alice', bytes: Buffer.from('{}'), contentType: 'text/plain' })).status, 415);
        const html = (await t.upload('alice', rootId, 'page.html', Buffer.from('<script>alert(1)</script>'))).body.item;
        const served = await t.call('GET', `/items/${html.id}/content`, { as: 'alice' });
        assert.equal(served.headers.get('content-type'), 'text/plain; charset=utf-8');
        assert.match(served.headers.get('content-security-policy'), /sandbox/);
        assert.equal(served.headers.get('x-content-type-options'), 'nosniff');
        const svg = (await t.upload('alice', rootId, 'img.svg', Buffer.from('<svg onload="alert(1)"/>'))).body.item;
        assert.notEqual((await t.call('GET', `/items/${svg.id}/content`, { as: 'alice' })).headers.get('content-type'), 'image/svg+xml');
        const png = (await t.upload('alice', rootId, 'ok.png', Buffer.from('89504e47', 'hex'))).body.item;
        assert.equal((await t.call('GET', `/items/${png.id}/content`, { as: 'alice' })).headers.get('content-type'), 'image/png');
        const objects = diskObjects(require('node:os').tmpdir());
        await assert.rejects(objects.get('../etc/passwd'), /invalidObjectKey/);
        await assert.rejects(objects.put('b/../../x/0', Buffer.alloc(1)), /invalidObjectKey/);
        assert.equal((await t.call('GET', '/items/..%2F..%2Fetc/content', { as: 'alice' })).status, 404);
        assert.equal((await t.call('POST', '/folders', { as: 'alice', body: { parentId: rootId, name: 'a/b' } })).body.error, 'invalidName');
        // Thumbnails must really be images.
        assert.equal((await t.call('PUT', `/items/${png.id}/thumbnail`, { as: 'alice', bytes: Buffer.from('<svg/>'), contentType: 'image/png' })).status, 400);
        const thumb = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), randomBytes(40)]);
        const saved = await t.call('PUT', `/items/${png.id}/thumbnail`, { as: 'alice', bytes: thumb, contentType: 'image/png' });
        assert.ok((await t.call('GET', saved.body.thumbnail.replace('/api/drive/v1', ''), { as: 'alice' })).body.equals(thumb));
        // Errors never include stack traces or server details.
        const bad = await t.call('POST', '/folders', { as: 'alice', body: null, bytes: Buffer.from('{"oops'), contentType: 'application/json' });
        assert.deepEqual(Object.keys(bad.body), ['error']);
        // Preferences are validated and versioned across devices.
        const saved1 = await t.call('PUT', '/preferences', { as: 'alice', body: { baseVersion: 0, data: { appearance: { accent: '#123456', glass: { blur: 9 } }, evil: '<script>' } } });
        assert.equal(saved1.body.data.appearance.glass.blur, 2, 'blur stays at 2px or less');
        assert.equal(saved1.body.data.evil, undefined);
        assert.equal((await t.call('PUT', '/preferences', { as: 'alice', body: { baseVersion: 0, data: {} } })).body.error, 'preferencesConflict');
    } finally { await t.close(); }
});

test('downloads several files and folders as one ZIP archive', async () => {
    const t = await setup();
    try {
        const { rootId } = await t.boot('alice');
        const folder = (await t.call('POST', '/folders', { as: 'alice', body: { parentId: rootId, name: 'Pack' } })).body.item;
        const a = Buffer.from('alpha');
        const b = randomBytes(CHUNK + 10);
        await t.upload('alice', folder.id, 'a.txt', a);
        const sub = (await t.call('POST', '/folders', { as: 'alice', body: { parentId: folder.id, name: 'Sub' } })).body.item;
        await t.upload('alice', sub.id, 'b.bin', b);
        const lone = (await t.upload('alice', rootId, 'c.txt', Buffer.from('gamma'))).body.item;
        const ticket = await t.call('POST', '/zip', { as: 'alice', body: { ids: [folder.id, lone.id] } });
        assert.equal((await t.call('GET', ticket.body.url.replace('/api/drive/v1', ''), { as: 'bob' })).status, 404, 'tickets belong to one account');
        const zip = await t.call('GET', ticket.body.url.replace('/api/drive/v1', ''), { as: 'alice' });
        assert.equal(zip.headers.get('content-type'), 'application/zip');
        const entries = readZip(zip.body);
        assert.deepEqual(entries.map(entry => entry.name).sort(), ['Pack/', 'Pack/Sub/', 'Pack/Sub/b.bin', 'Pack/a.txt', 'c.txt']);
        assert.ok(entries.find(entry => entry.name === 'Pack/Sub/b.bin').data.equals(b));
        assert.equal(entries.find(entry => entry.name === 'c.txt').data.toString(), 'gamma');
        assert.equal((await t.call('GET', ticket.body.url.replace('/api/drive/v1', ''), { as: 'alice' })).status, 404, 'tickets work once');
    } finally { await t.close(); }
});

test('home, recent, favorites, search filters, storage breakdown, and computers use real activity', async () => {
    const t = await setup();
    try {
        const { rootId } = await t.boot('alice');
        const doc = (await t.upload('alice', rootId, 'report.docx', randomBytes(2000))).body.item;
        const pic = (await t.upload('alice', rootId, 'cat.jpg', randomBytes(5000))).body.item;
        await t.upload('alice', rootId, 'song.mp3', randomBytes(3000));
        const dup = await t.upload('alice', rootId, 'report copy.docx', (await t.call('GET', `/items/${doc.id}/content`, { as: 'alice' })).body);
        assert.equal(dup.body.duplicates[0].id, doc.id, 'duplicate files are detected');
        await t.call('POST', `/items/${doc.id}/view`, { as: 'alice', body: {} });
        await t.call('POST', `/items/${doc.id}/view`, { as: 'alice', body: {} });
        await t.call('POST', '/items/star', { as: 'alice', body: { ids: [pic.id], starred: true } });
        const home = await t.call('GET', '/home', { as: 'alice' });
        assert.equal(home.body.suggested[0].id, doc.id);
        assert.equal(home.body.continueWorking[0].id, doc.id);
        assert.ok(home.body.uploads.length >= 4);
        assert.equal((await t.call('GET', '/starred', { as: 'alice' })).body.items[0].id, pic.id);
        assert.ok((await t.call('GET', '/recent', { as: 'alice' })).body.items.some(item => item.id === doc.id));
        assert.deepEqual((await t.call('GET', '/search?type=image', { as: 'alice' })).body.items.map(item => item.name), ['cat.jpg']);
        assert.deepEqual((await t.call('GET', '/search?minSize=4000', { as: 'alice' })).body.items.map(item => item.name), ['cat.jpg']);
        assert.deepEqual((await t.call('GET', '/search?starred=1', { as: 'alice' })).body.items.map(item => item.name), ['cat.jpg']);
        assert.equal((await t.call('GET', '/search?ext=mp3&owner=me', { as: 'alice' })).body.items.length, 1);
        assert.equal((await t.call('GET', `/search?modifiedAfter=${Date.now() + 60_000}`, { as: 'alice' })).body.items.length, 0);
        assert.equal((await t.call('GET', '/search/suggest?q=rep', { as: 'alice' })).body.items.length, 2);
        const storage = await t.call('GET', '/storage', { as: 'alice' });
        assert.equal(storage.body.groups.documents.bytes, 4000);
        assert.equal(storage.body.groups.images.bytes, 5000);
        assert.equal(storage.body.groups.audio.bytes, 3000);
        assert.equal(storage.body.largest[0].name, 'cat.jpg');
        const computer = await t.call('POST', '/computers', { as: 'alice', body: { name: 'Work laptop' } });
        assert.equal(computer.status, 201);
        await t.upload('alice', computer.body.computer.rootId, 'backup.txt', Buffer.from('b'));
        assert.equal((await t.call('GET', '/computers', { as: 'alice' })).body.computers[0].name, 'Work laptop');
        assert.equal((await t.call('GET', `/items/${computer.body.computer.rootId}/children`, { as: 'bob' })).status, 404);
        const created = await t.call('POST', '/documents', { as: 'alice', body: { parentId: rootId, type: 'document', name: 'Ideas' } });
        assert.equal(created.body.item.name, 'Ideas.mwrite');
        const native = JSON.parse((await t.call('GET', `/items/${created.body.item.id}/content`, { as: 'alice' })).body.toString());
        assert.equal(native.format, 'mwrite');
        assert.equal(native.data.title, 'Ideas');
        const design = await t.call('POST', '/documents', { as: 'alice', body: { parentId: rootId, type: 'design', name: 'Poster' } });
        assert.equal(design.status, 201);
        assert.equal(design.body.item.name, 'Poster.mdesign');
        const drawn = JSON.parse((await t.call('GET', `/items/${design.body.item.id}/content`, { as: 'alice' })).body.toString());
        assert.equal(drawn.format, 'mdesign');
        assert.deepEqual(drawn.data, { title: 'Poster', pages: [{ kind: '2d', objects: [] }], assets: {} });
        assert.equal((await t.call('POST', '/documents', { as: 'alice', body: { parentId: rootId, type: 'constructor', name: 'No' } })).status, 400);
    } finally { await t.close(); }
});

test('OmniWrite designs autosave to their own file, separate from documents with the same ID', async () => {
    const t = await setup();
    try {
        const { rootId } = await t.boot('alice');
        const save = async (type, name) => {
            const bytes = Buffer.from(JSON.stringify({ format: type, name }));
            const upload = await t.upload('alice', rootId, name, bytes, { finish: false });
            return t.call('POST', `/uploads/${upload.body.id}/complete`, { as: 'alice', body: { editor: { type, id: 'same-id' }, sha256: compositeHash([sha(bytes)]) } });
        };
        const design = await save('design', 'Poster.mdesign'), documentFile = await save('document', 'Notes.mwrite');
        assert.equal(design.status, 200);
        assert.notEqual(design.body.item.id, documentFile.body.item.id);
        assert.equal((await t.call('GET', '/editor-files/design/same-id', { as: 'alice' })).body.item.name, 'Poster.mdesign');
        assert.equal((await t.call('GET', '/editor-files/design/same-id', { as: 'bob' })).status, 404);
        assert.equal((await save('design', 'Wrong.mwrite')).status, 400);
        assert.equal((await t.call('GET', '/editor-files/constructor/same-id', { as: 'alice' })).status, 400);
    } finally { await t.close(); }
});

// Minimal ZIP reader for the test (central directory, stored entries).
function readZip(buffer) {
    const end = buffer.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
    const count = buffer.readUInt16LE(end + 10);
    let at = buffer.readUInt32LE(end + 16);
    const entries = [];
    for (let i = 0; i < count; i++) {
        assert.equal(buffer.readUInt32LE(at), 0x02014b50);
        const crc = buffer.readUInt32LE(at + 16), size = buffer.readUInt32LE(at + 24), nameLength = buffer.readUInt16LE(at + 28);
        const extra = buffer.readUInt16LE(at + 30), comment = buffer.readUInt16LE(at + 32), offset = buffer.readUInt32LE(at + 42);
        const name = buffer.subarray(at + 46, at + 46 + nameLength).toString('utf8');
        const localName = buffer.readUInt16LE(offset + 26), localExtra = buffer.readUInt16LE(offset + 28);
        const data = buffer.subarray(offset + 30 + localName + localExtra, offset + 30 + localName + localExtra + size);
        assert.equal(crc32(data), crc, `CRC for ${name}`);
        entries.push({ name, data });
        at += 46 + nameLength + extra + comment;
    }
    return entries;
}
