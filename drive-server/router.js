'use strict';
/*
 * Munetios Drive API, mounted at /api/drive/v1.
 *
 * Accounts: the existing Munetios Accounts session (auth/router.js optionalAccount). Drive never signs anyone in.
 * Authorization: every route loads the item and checks the viewer's role on the server (owner, editor, commenter,
 * viewer, inherited from folders). Items the viewer can't open answer 404, so IDs can't be probed.
 * CSRF: every non-GET request must come from the Munetios origin and use JSON (or octet-stream for chunks).
 * Content: decrypted on the fly for authorized downloads and previews, with HTTP range requests. Anything that
 * could run script (HTML, SVG, XML, JavaScript) is sent as text/plain or as a download, under a sandbox CSP.
 */
const express = require('express');
const { once } = require('node:events');
const { createHash } = require('node:crypto');
const { expectedBrowserOrigin } = require('../auth/public-hosts');
const { createRateLimit } = require('../auth/rate-limit');
const Types = require('../drive/shared/drive-types.js');
const Schema = require('../drive/shared/drive-schema.js');
const { DriveError, newId } = require('./store');
const { createZipWriter } = require('./zip');
const DriveEncryption = require('./encryption');

const ID = /^[A-Za-z0-9_-]{22}$/;
const EDITOR_ID = /^[A-Za-z0-9_.-]{1,191}$/;
const editorExtension = type => new Map([['document', 'mwrite'], ['sheet', 'msheet'], ['design', 'mdesign']]).get(type) || null;
const editorFileId = (accountId, type, id) => createHash('sha256')
    .update(JSON.stringify(['omniwrite-drive', accountId, type, id])).digest('base64url').slice(0, 22);
const ACCOUNT_ID = /^\d{1,20}$/;
const HASH = /^[a-f0-9]{64}$/;
const COLOR = /^#[0-9a-f]{6}$/i;
const ROLES = ['viewer', 'commenter', 'editor'];
const LINK_ROLES = ['viewer', 'commenter'];
const MIN_CHUNK = 256 * 1024;
const MAX_CHUNK = 16 * 1024 * 1024;
const PAGE = 100;
const MAX_PAGE = 200;
const LINK_GRANT_MS = 12 * 60 * 60 * 1000;
const ZIP_TICKET_MS = 2 * 60 * 1000;
const B64URL = /^[A-Za-z0-9_-]+$/;

const displayName = person => person?.displayName || String(person?.email || '').split('@')[0] || '';

function createDriveRouter({ store, resolveAccount, lookupAccountByEmail, lookupPeople, crypto, env = process.env, publicOrigin = null }) {
    const router = express.Router();
    const fail = (res, status, code, extra = {}) => res.status(status).json({ error: code, ...extra });
    const small = express.json({ limit: '256kb', strict: true });
    const raw = express.raw({ type: 'application/octet-stream', limit: MAX_CHUNK + 1024 });
    const image = express.raw({ type: ['image/webp', 'image/png', 'image/jpeg'], limit: '1mb' });
    const limitKey = req => req.driveLimitKey || null;
    const mutationLimit = createRateLimit({ limit: Number(env.DRIVE_RATE_LIMIT) || 1500, windowMs: 10 * 60 * 1000, keyFor: limitKey });
    const chunkLimit = createRateLimit({ limit: Number(env.DRIVE_CHUNK_RATE_LIMIT) || 40000, windowMs: 10 * 60 * 1000, keyFor: limitKey });
    const publicLimit = createRateLimit({ limit: 900, windowMs: 10 * 60 * 1000, keyFor: req => 'p:' + req.ip });
    const unlockLimit = createRateLimit({ limit: 10, windowMs: 15 * 60 * 1000, keyFor: req => `u:${req.ip}:${String(req.params.token || '').slice(0, 12)}` });
    const zipTickets = new Map();
    const peopleCache = new Map();

    router.use((req, res, next) => {
        res.set({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Cross-Origin-Resource-Policy': 'same-origin' });
        if (req.method !== 'GET' && req.method !== 'HEAD') {
            let expected;
            try { expected = expectedBrowserOrigin(req, env); } catch { return fail(res, 503, 'unavailable'); }
            if (req.get('origin') !== expected) return fail(res, 403, 'forbidden');
            const chunk = req.method === 'PUT' && /\/chunks\/\d+$/.test(req.path);
            const thumb = req.method === 'PUT' && /\/thumbnail$/.test(req.path);
            if (chunk ? !req.is('application/octet-stream') : thumb ? !req.is(['image/webp', 'image/png', 'image/jpeg']) : (req.method !== 'DELETE' && !req.is('application/json'))) {
                return fail(res, 415, 'invalidRequest');
            }
        }
        next();
    });
    const wrap = handler => async (req, res, next) => { try { await handler(req, res, next); } catch (error) { next(error); } };

    /* ---------------------------------------------------------------- accounts */
    async function signedIn(req, res) {
        if (req.driveViewer !== undefined) return req.driveViewer;
        const account = await resolveAccount(req, res);
        if (!account) { req.driveViewer = null; fail(res, 401, 'signedOut'); return null; }
        const expectedAccount = req.get('x-munetios-drive-account');
        if (expectedAccount && expectedAccount !== String(account.id)) {
            req.driveViewer = null;
            fail(res, 409, 'accountChanged');
            return null;
        }
        req.driveViewer = { id: String(account.id), email: account.email, displayName: account.displayName || '' };
        req.driveLimitKey = 'a:' + req.driveViewer.id;
        req.driveRoot = await store.ensureAccount(req.driveViewer.id);
        return req.driveViewer;
    }
    // Every authenticated route: session, then (for changes) the per-account rate limit.
    const authed = handler => wrap(async (req, res, next) => {
        const viewer = await signedIn(req, res);
        if (!viewer) return;
        const limiter = req.method === 'PUT' && /\/chunks\/\d+$/.test(req.path) ? chunkLimit : req.method === 'GET' || req.method === 'HEAD' ? null : mutationLimit;
        if (limiter) {
            let blocked = false;
            limiter(req, res, () => {});
            if (res.headersSent) blocked = true;
            if (blocked) return;
        }
        await handler(req, res, viewer, next);
    });

    async function people(ids) {
        const wanted = [...new Set(ids.filter(Boolean).map(String))];
        const missing = wanted.filter(id => { const hit = peopleCache.get(id); return !hit || hit.at < Date.now() - 60_000; });
        if (missing.length) {
            for (const person of await lookupPeople(missing)) peopleCache.set(String(person.id), { at: Date.now(), person: { id: String(person.id), email: person.email, name: displayName(person) } });
            if (peopleCache.size > 5000) peopleCache.clear();
        }
        return new Map(wanted.map(id => [id, peopleCache.get(id)?.person || { id, email: '', name: '' }]));
    }

    /* ---------------------------------------------------------------- items */
    // Loads an item and checks the viewer's role. Unknown or inaccessible: 404. Known but not enough: 403.
    async function load(req, res, viewer, id, minimum = 'viewer', { includeTrashed = false } = {}) {
        if (!ID.test(id || '')) { fail(res, 404, 'notFound'); return null; }
        const item = await store.getItem(id, viewer.id);
        const role = item ? await store.roleFor(item, viewer.id, { includeTrashed }) : null;
        if (!item || !role) { fail(res, 404, 'notFound'); return null; }
        if (!store.atLeast(role, minimum)) { fail(res, 403, 'noPermission'); return null; }
        return { item, role };
    }
    async function loadMany(req, res, viewer, ids, minimum, options) {
        if (!Array.isArray(ids) || !ids.length || !ids.every(id => ID.test(String(id)))) { fail(res, 400, 'invalidRequest'); return null; }
        const out = [];
        for (const id of [...new Set(ids)]) {
            const loaded = await load(req, res, viewer, id, minimum, options);
            if (!loaded) return null;
            out.push(loaded);
        }
        return out;
    }
    const contentUrl = (item, extra = '') => `/api/drive/v1/items/${item.id}/content${extra}`;
    async function serialize(items, viewer, { roles = null, tags = false } = {}) {
        // Every item carries the viewer's role, so the app can show edit actions on items shared with them.
        if (!roles) {
            roles = new Map();
            for (const item of items) roles.set(item.id, item.ownerId === viewer.id ? 'owner' : await store.roleFor(item, viewer.id, { includeTrashed: true }));
        }
        const owners = await people(items.flatMap(item => [item.ownerId, item.modifiedBy]));
        const tagMap = tags ? await store.tagsFor(items.map(item => item.id)) : null;
        const targets = new Map();
        const shortcutTargets = items.filter(item => item.kind === 'shortcut').map(item => item.targetId);
        if (shortcutTargets.length) {
            for (const target of await store.getItems(shortcutTargets, viewer.id)) {
                if (await store.roleFor(target, viewer.id)) targets.set(target.id, target);
            }
        }
        return items.map(item => {
            const target = item.kind === 'shortcut' ? targets.get(item.targetId) : null;
            return {
                id: item.id, kind: item.kind, name: item.name, ext: item.ext, mime: item.mime, category: item.category, size: DriveEncryption.accountMeta(item)?.plainSize ?? item.size,
                parentId: item.parentId, space: item.space, color: item.color, description: item.description,
                owner: owners.get(item.ownerId), ownedByMe: item.ownerId === viewer.id,
                createdAt: item.createdAt, modifiedAt: item.modifiedAt, modifiedBy: owners.get(item.modifiedBy), sourceModified: item.sourceModified,
                version: item.version, starred: item.starred, shared: item.shared, locked: item.locked, contentHash: item.contentHash,
                lockMeta: item.locked && item.ownerId === viewer.id ? item.lockMeta : null,
                encryption: DriveEncryption.accountMeta(item),
                thumbnail: item.thumbId && !item.locked ? `/api/drive/v1/items/${item.id}/thumbnail?v=${item.thumbId}` : null,
                currentVersionId: item.currentVersionId,
                trashedAt: item.trashedAt, purgeAfter: item.purgeAfter, trashRoot: item.trashRootId === item.id,
                viewedAt: item.viewedAt || null,
                role: roles?.get(item.id) || null,
                ...(tags ? { tags: tagMap.get(item.id) || [] } : {}),
                ...(item.kind === 'shortcut' ? { targetId: item.targetId, target: target ? { id: target.id, kind: target.kind, name: target.name, category: target.category, mime: target.mime, ext: target.ext, size: target.size, encryption: DriveEncryption.accountMeta(target) } : null } : {}),
            };
        });
    }
    async function one(item, viewer, role) {
        const [json] = await serialize([item], viewer, { roles: new Map([[item.id, role]]), tags: true });
        return json;
    }
    const pageOptions = (query, prefs = {}) => ({
        sort: ['name', 'size', 'created', 'modified', 'owner', 'type'].includes(query.sort) ? query.sort : prefs.sort || 'name',
        dir: query.dir === 'desc' ? 'desc' : 'asc',
        cursor: typeof query.cursor === 'string' && B64URL.test(query.cursor) ? query.cursor : null,
        limit: Math.min(MAX_PAGE, Math.max(1, Number(query.limit) || PAGE)),
        foldersFirst: query.foldersFirst !== '0',
    });
    async function sendPage(res, page, viewer) {
        res.json({ items: await serialize(page.items, viewer), cursor: page.cursor });
    }
    const cleanText = (value, max) => (typeof value === 'string' ? value.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '').trim().slice(0, max) : null);

    /* ---------------------------------------------------------------- bootstrap and sections */
    router.get('/bootstrap', authed(async (req, res, viewer) => {
        const [usage, preferences, devices, vault, uploads, notifications] = await Promise.all([
            store.usage(viewer.id), store.getPreferences(viewer.id), store.listDevices(viewer.id), store.getVault(viewer.id),
            store.listActiveUploads(viewer.id), store.listNotifications(viewer.id, 30),
        ]);
        res.json({
            account: { id: viewer.id, email: viewer.email, name: displayName(viewer) },
            rootId: req.driveRoot, usage, preferences, devices, vault: Boolean(vault),
            uploads: uploads.map(upload => ({ id: upload.id, name: upload.name, size: upload.size, parentId: upload.parentId, itemId: upload.itemId, chunkSize: upload.chunkSize, locked: upload.locked, encryption: DriveEncryption.accountMeta(upload), createdAt: upload.createdAt, expiresAt: upload.expiresAt })),
            unreadNotifications: notifications.filter(entry => !entry.read).length,
        });
    }));
    router.get('/home', authed(async (req, res, viewer) => {
        const data = await store.home(viewer.id);
        const out = {};
        for (const key of ['suggested', 'recentOpened', 'recentModified', 'suggestedFolders', 'shared', 'uploads', 'continueWorking']) out[key] = await serialize(data[key], viewer);
        res.json({ ...out, usage: data.usage });
    }));
    router.get('/recent', authed(async (req, res, viewer) => {
        const before = Number(req.query.cursor) || null;
        const page = await store.listRecent(viewer.id, { before, limit: Math.min(MAX_PAGE, Number(req.query.limit) || PAGE) });
        await sendPage(res, page, viewer);
    }));
    router.get('/starred', authed(async (req, res, viewer) => sendPage(res, await store.listStarred(viewer.id, pageOptions(req.query)), viewer)));
    router.get('/shared-with-me', authed(async (req, res, viewer) => sendPage(res, await store.listSharedWithMe(viewer.id, pageOptions(req.query)), viewer)));
    router.get('/shared-by-me', authed(async (req, res, viewer) => sendPage(res, await store.listSharedByMe(viewer.id, pageOptions(req.query)), viewer)));
    router.get('/locked', authed(async (req, res, viewer) => sendPage(res, await store.listLocked(viewer.id, pageOptions(req.query)), viewer)));
    router.get('/trash', authed(async (req, res, viewer) => {
        const options = pageOptions(req.query);
        if (!req.query.sort) { options.sort = 'modified'; options.dir = 'desc'; }
        await sendPage(res, await store.listTrash(viewer.id, options), viewer);
    }));
    router.get('/storage', authed(async (req, res, viewer) => {
        const offset = Math.max(0, Number(req.query.offset) || 0);
        const data = await store.storage(viewer.id, { offset, limit: 50 });
        res.json({ ...data, largest: await serialize(data.largest, viewer) });
    }));
    router.get('/tags', authed(async (req, res, viewer) => res.json({ tags: await store.allTags(viewer.id) })));

    /* ---------------------------------------------------------------- one item */
    router.get('/items/:id', authed(async (req, res, viewer) => {
        const loaded = await load(req, res, viewer, req.params.id, 'viewer', { includeTrashed: true });
        if (!loaded) return;
        const { item, role } = loaded;
        if (item.trashedAt && role !== 'owner') return fail(res, 404, 'notFound');
        res.json({ item: await one(item, viewer, role), breadcrumbs: await store.breadcrumbs(item, viewer.id), rootId: req.driveRoot });
    }));
    router.get('/items/:id/children', authed(async (req, res, viewer) => {
        const loaded = await load(req, res, viewer, req.params.id);
        if (!loaded) return;
        if (loaded.item.kind !== 'folder') return fail(res, 400, 'notFolder');
        const page = await store.listChildren(loaded.item, viewer.id, pageOptions(req.query));
        res.json({ items: await serialize(page.items, viewer), cursor: page.cursor, role: loaded.role });
    }));
    router.post('/items/:id/view', small, authed(async (req, res, viewer) => {
        const loaded = await load(req, res, viewer, req.params.id);
        if (!loaded) return;
        await store.recordView(viewer.id, loaded.item.id);
        res.json({ ok: true });
    }));
    router.patch('/items/:id', small, authed(async (req, res, viewer) => {
        const loaded = await load(req, res, viewer, req.params.id, 'editor');
        if (!loaded) return;
        const { item } = loaded;
        if (item.space === 'root') return fail(res, 403, 'noPermission');
        const body = req.body || {};
        const changes = {};
        if (body.name !== undefined) {
            const name = Types.cleanName(body.name);
            if (!name) return fail(res, 400, 'invalidName');
            changes.name = name;
        }
        if (body.color !== undefined) {
            if (body.color !== null && !COLOR.test(String(body.color))) return fail(res, 400, 'invalidRequest');
            changes.color = body.color ? body.color.toLowerCase() : null;
        }
        if (body.description !== undefined) changes.description = cleanText(body.description, 5000) || null;
        const baseVersion = Number.isSafeInteger(body.baseVersion) ? body.baseVersion : null;
        const updated = await store.updateItem(viewer.id, item, changes, baseVersion);
        res.json({ item: await one(updated, viewer, loaded.role) });
    }));
    router.put('/items/:id/tags', small, authed(async (req, res, viewer) => {
        const loaded = await load(req, res, viewer, req.params.id, 'editor');
        if (!loaded) return;
        if (!Array.isArray(req.body?.tags)) return fail(res, 400, 'invalidRequest');
        const tags = [...new Set(req.body.tags.map(tag => cleanText(tag, 64)).filter(Boolean))];
        await store.setTags(viewer.id, loaded.item, tags);
        res.json({ tags });
    }));
    router.post('/items/star', small, authed(async (req, res, viewer) => {
        const loaded = await loadMany(req, res, viewer, req.body?.ids, 'viewer');
        if (!loaded) return;
        await store.setStar(viewer.id, loaded.map(entry => entry.item.id), Boolean(req.body.starred));
        res.json({ ok: true });
    }));

    async function destination(req, res, viewer, id) {
        const loaded = await load(req, res, viewer, id, 'editor');
        if (!loaded) return null;
        if (loaded.item.kind !== 'folder') { fail(res, 400, 'notFolder'); return null; }
        return loaded.item;
    }
    router.post('/folders', small, authed(async (req, res, viewer) => {
        const parent = await destination(req, res, viewer, req.body?.parentId || req.driveRoot);
        if (!parent) return;
        const name = Types.cleanName(req.body?.name);
        if (!name) return fail(res, 400, 'invalidName');
        const color = req.body?.color && COLOR.test(req.body.color) ? req.body.color.toLowerCase() : null;
        const folder = await store.createFolder(viewer.id, parent, name, { color });
        res.status(201).json({ item: await one(folder, viewer, 'owner') });
    }));
    router.post('/folders/path', small, authed(async (req, res, viewer) => {
        const parent = await destination(req, res, viewer, req.body?.parentId || req.driveRoot);
        if (!parent) return;
        const segments = Array.isArray(req.body?.path) ? req.body.path.map(Types.cleanName) : null;
        if (!segments || !segments.length || segments.some(segment => !segment)) return fail(res, 400, 'invalidName');
        const folder = await store.ensurePath(viewer.id, parent, segments);
        res.json({ item: await one(folder, viewer, await store.roleFor(folder, viewer.id)) });
    }));
    router.post('/shortcuts', small, authed(async (req, res, viewer) => {
        const target = await load(req, res, viewer, req.body?.targetId);
        if (!target) return;
        if (target.item.kind === 'shortcut' || target.item.space !== 'drive') return fail(res, 400, 'invalidRequest');
        const parent = await destination(req, res, viewer, req.body?.parentId || req.driveRoot);
        if (!parent) return;
        const shortcut = await store.createShortcut(viewer.id, parent, target.item);
        res.status(201).json({ item: await one(shortcut, viewer, 'owner') });
    }));
    router.post('/items/move', small, authed(async (req, res, viewer) => {
        const items = await loadMany(req, res, viewer, req.body?.ids, 'editor');
        if (!items) return;
        const parent = await destination(req, res, viewer, req.body?.parentId);
        if (!parent) return;
        const moved = [];
        for (const { item } of items) {
            if (item.space !== 'drive') return fail(res, 403, 'noPermission');
            if (parent.path.startsWith(item.path)) return fail(res, 400, 'invalidMove');
            moved.push({ id: item.id, from: item.parentId, item: await store.move(viewer.id, item, parent, { grants: req.body?.grants }) });
        }
        res.json({ moved: moved.map(entry => ({ id: entry.id, from: entry.from })) });
    }));
    router.post('/items/copy', small, authed(async (req, res, viewer) => {
        const items = await loadMany(req, res, viewer, req.body?.ids, 'viewer');
        if (!items) return;
        const parent = await destination(req, res, viewer, req.body?.parentId);
        if (!parent) return;
        const copies = [];
        for (const { item } of items) {
            if (item.space !== 'drive') return fail(res, 403, 'noPermission');
            copies.push(await store.copy(viewer.id, item, parent, { grants: req.body?.grants }));
        }
        res.status(201).json({ items: await serialize(copies, viewer) });
    }));
    router.post('/items/:id/duplicate', small, authed(async (req, res, viewer) => {
        const loaded = await load(req, res, viewer, req.params.id, 'viewer');
        if (!loaded) return;
        const { item } = loaded;
        if (item.space !== 'drive') return fail(res, 403, 'noPermission');
        const parent = await store.getItem(item.parentId);
        const writable = parent && store.atLeast(await store.roleFor(parent, viewer.id), 'editor');
        const target = writable ? parent : await store.getItem(req.driveRoot);
        const name = Types.cleanName(cleanText(req.body?.name, 255) || '') || copyName(item.name);
        const duplicate = await store.copy(viewer.id, item, target, { name, grants: req.body?.grants });
        res.status(201).json({ item: await one(duplicate, viewer, 'owner') });
    }));
    router.post('/items/trash', small, authed(async (req, res, viewer) => {
        const items = await loadMany(req, res, viewer, req.body?.ids, 'editor');
        if (!items) return;
        for (const { item } of items) if (item.space !== 'drive') return fail(res, 403, 'noPermission');
        for (const { item } of items) await store.trash(viewer.id, item);
        res.json({ trashed: items.map(entry => entry.item.id) });
    }));
    router.post('/items/restore', small, authed(async (req, res, viewer) => {
        const items = await loadMany(req, res, viewer, req.body?.ids, 'owner', { includeTrashed: true });
        if (!items) return;
        const restored = [];
        for (const { item } of items) {
            if (!item.trashedAt) continue;
            const root = item.trashRootId === item.id ? item : await store.getItem(item.trashRootId);
            if (root) restored.push(await store.restore(viewer.id, root));
        }
        res.json({ items: await serialize(restored, viewer) });
    }));
    router.post('/items/delete', small, authed(async (req, res, viewer) => {
        const items = await loadMany(req, res, viewer, req.body?.ids, 'owner', { includeTrashed: true });
        if (!items) return;
        let bytes = 0;
        for (const { item } of items) {
            if (item.space === 'root') return fail(res, 403, 'noPermission');
            bytes += (await store.deleteForever(viewer.id, item)).bytes;
        }
        res.json({ ok: true, bytes, usage: await store.usage(viewer.id) });
    }));
    router.post('/trash/empty', small, authed(async (req, res, viewer) => {
        let count = 0, bytes = 0;
        for (;;) {
            const page = await store.listTrash(viewer.id, { limit: 200, sort: 'modified', dir: 'desc' });
            if (!page.items.length) break;
            for (const item of page.items) { const result = await store.deleteForever(viewer.id, item); count += result.items; bytes += result.bytes; }
        }
        res.json({ ok: true, count, bytes, usage: await store.usage(viewer.id) });
    }));

    // New OmniWrite documents, spreadsheets, and designs in their native formats (.mwrite, .msheet, .mdesign).
    router.get('/editor-files/:type/:editorId', authed(async (req, res, viewer) => {
        const { type, editorId } = req.params;
        const ext = editorExtension(type);
        if (!ext || !EDITOR_ID.test(editorId)) return fail(res, 400, 'invalidRequest');
        const item = await store.getItem(editorFileId(viewer.id, type, editorId));
        if (!item) return fail(res, 404, 'notFound');
        if (item.ownerId !== viewer.id || item.trashedAt || item.locked || item.kind !== 'file' || item.mime !== Types.mimeOf('file.' + ext)) {
            return fail(res, 409, 'versionChanged');
        }
        res.json({ item: await one(item, viewer, 'owner') });
    }));

    router.post('/documents', small, authed(async (req, res, viewer) => {
        const parent = await destination(req, res, viewer, req.body?.parentId || req.driveRoot);
        if (!parent) return;
        const type = req.body?.type;
        const title = Types.cleanName(req.body?.name || '') || null;
        if (!['document', 'spreadsheet', 'design'].includes(type) || !title) return fail(res, 400, 'invalidRequest');
        const ext = editorExtension(type === 'spreadsheet' ? 'sheet' : type);
        const data = type === 'document'
            ? { title, content: '<p><br></p>' }
            : type === 'design' ? { title, pages: [{ kind: '2d', objects: [] }], assets: {} }
            : { title, activeSheet: 0, sheets: [{ id: 'sheet1', name: cleanText(req.body?.sheetName, 80) || 'Sheet 1', rows: 100, cols: 26, cells: {} }] };
        const buffer = Buffer.from(JSON.stringify({ format: ext, version: 1, data }));
        const name = title.toLowerCase().endsWith('.' + ext) ? title : `${title}.${ext}`;
        const upload = await store.createUpload(viewer.id, { parent, name, mime: Types.mimeOf(name), size: buffer.length, chunkSize: Math.max(MIN_CHUNK, buffer.length) });
        if (buffer.length) await store.putChunk(upload, 0, buffer);
        const result = await store.completeUpload(viewer.id, await store.getUpload(upload.id));
        res.status(201).json({ item: await one(result.item, viewer, 'owner') });
    }));

    /* ---------------------------------------------------------------- uploads */
    const encryption = store.encryption;
    router.get('/encryption/identity', authed(async (req, res, viewer) => {
        res.json({ identity: await encryption.getIdentity(viewer.id) });
    }));
    router.put('/encryption/identity', small, authed(async (req, res, viewer) => {
        const identity = DriveEncryption.identity(req.body);
        if (!identity) return fail(res, 400, 'invalidRequest');
        res.json({ identity: await encryption.setIdentity(viewer.id, identity) });
    }));
    router.get('/encryption/recipient', authed(async (req, res) => {
        const email = String(req.query.email || '').trim().toLowerCase();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) return fail(res, 400, 'invalidRequest');
        const account = await lookupAccountByEmail(email);
        if (!account) return fail(res, 404, 'noAccount');
        const [person] = await encryption.publicIdentities([String(account.id)]);
        res.json(person);
    }));
    router.get('/encryption/audience/:id', authed(async (req, res, viewer) => {
        const loaded = await load(req, res, viewer, req.params.id, 'editor');
        if (!loaded) return;
        const { accounts, links } = await encryption.audience(loaded.item.path, viewer.id);
        res.json({ recipients: await encryption.publicIdentities(accounts), hasLinks: links.length > 0 });
    }));
    router.get('/items/:id/encryption', authed(async (req, res, viewer) => {
        const loaded = await load(req, res, viewer, req.params.id, 'viewer', { includeTrashed: true });
        if (!loaded) return;
        const versionId = typeof req.query.version === 'string' ? req.query.version : loaded.item.currentVersionId;
        const version = versionId && await store.getVersion(versionId);
        if (!version || version.itemId !== loaded.item.id) return fail(res, 404, 'notFound');
        const meta = DriveEncryption.accountMeta(version);
        const envelope = meta ? await encryption.getEnvelope(meta.keyId, viewer.id) : null;
        res.json({ encryption: meta, envelope, mime: version.mime, versionId: version.id });
    }));
    router.get('/items/:id/encryption-scope', authed(async (req, res, viewer) => {
        const loaded = await load(req, res, viewer, req.params.id);
        if (!loaded) return;
        res.json({ items: await encryption.scope(loaded.item, store.db, req.query.history === '1') });
    }));
    router.post('/uploads/check', small, authed(async (req, res, viewer) => {
        const parent = await destination(req, res, viewer, req.body?.parentId || req.driveRoot);
        if (!parent) return;
        const names = Array.isArray(req.body?.names) ? req.body.names.map(Types.cleanName).filter(Boolean) : [];
        res.json({ conflicts: await store.conflicts(parent.id, names), usage: await store.usage(viewer.id) });
    }));
    router.post('/uploads', small, authed(async (req, res, viewer) => {
        const body = req.body || {};
        const size = Number(body.size), chunkSize = Number(body.chunkSize);
        if (!Number.isSafeInteger(size) || size < 0 || !Number.isSafeInteger(chunkSize) || chunkSize < MIN_CHUNK || chunkSize > MAX_CHUNK) return fail(res, 400, 'invalidRequest');
        const locked = body.locked === true;
        const lockMeta = locked ? cleanLockMeta(body.lockMeta) : null;
        if (body.encryption !== undefined || (locked && !lockMeta)) return fail(res, 400, 'invalidRequest');
        const sourceModified = Number.isSafeInteger(body.lastModified) && body.lastModified > 0 ? body.lastModified : null;
        let parent = null, item = null, name;
        if (body.itemId) {
            const loaded = await load(req, res, viewer, body.itemId, 'editor');
            if (!loaded) return;
            if (loaded.item.kind !== 'file') return fail(res, 400, 'invalidRequest');
            if (loaded.item.locked !== locked) return fail(res, 400, 'lockedMismatch');
            item = loaded.item;
            name = item.name;
        } else {
            parent = await destination(req, res, viewer, body.parentId || req.driveRoot);
            if (!parent) return;
            name = Types.cleanName(body.name);
            if (!name) return fail(res, 400, 'invalidName');
        }
        const mime = Types.mimeOf(name, body.mime);
        const upload = await store.createUpload(viewer.id, { parent, item, name, mime, size, chunkSize, sourceModified, locked, lockMeta });
        res.status(201).json({ id: upload.id, chunkSize: upload.chunkSize, chunkCount: upload.chunkCount, received: [], expiresAt: upload.expiresAt, encryption: DriveEncryption.accountMeta(upload) });
    }));
    async function ownUpload(req, res, viewer) {
        if (!ID.test(req.params.id || '')) { fail(res, 404, 'notFound'); return null; }
        const upload = await store.getUpload(req.params.id);
        if (!upload || upload.ownerId !== viewer.id) { fail(res, 404, 'notFound'); return null; }
        return upload;
    }
    router.get('/uploads', authed(async (req, res, viewer) => {
        const uploads = await store.listActiveUploads(viewer.id);
        res.json({ uploads: uploads.map(upload => ({ id: upload.id, name: upload.name, size: upload.size, parentId: upload.parentId, itemId: upload.itemId, chunkSize: upload.chunkSize, locked: upload.locked, createdAt: upload.createdAt, expiresAt: upload.expiresAt })) });
    }));
    router.get('/uploads/:id', authed(async (req, res, viewer) => {
        const upload = await ownUpload(req, res, viewer);
        if (!upload) return;
        res.json({ id: upload.id, status: upload.status, size: upload.size, chunkSize: upload.chunkSize, chunkCount: upload.chunkCount, locked: upload.locked, encryption: DriveEncryption.accountMeta(upload), itemId: upload.itemId, received: (await store.receivedChunks(upload.id)).map(chunk => chunk.index) });
    }));
    router.put('/uploads/:id/chunks/:index', raw, authed(async (req, res, viewer) => {
        const upload = await ownUpload(req, res, viewer);
        if (!upload) return;
        const claimed = String(req.get('x-chunk-sha256') || '').toLowerCase();
        if (claimed && !HASH.test(claimed)) return fail(res, 400, 'invalidRequest');
        const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
        const sha = await store.putChunk(upload, Number(req.params.index), body, claimed || null);
        res.json({ ok: true, index: Number(req.params.index), sha256: sha });
    }));
    router.post('/uploads/:id/complete', small, authed(async (req, res, viewer) => {
        const upload = await ownUpload(req, res, viewer);
        if (!upload) return;
        const claimed = typeof req.body?.sha256 === 'string' ? req.body.sha256.toLowerCase() : null;
        if (claimed && !HASH.test(claimed)) return fail(res, 400, 'invalidRequest');
        const baseVersion = req.body?.baseVersion;
        if (baseVersion !== undefined && (!upload.itemId || typeof baseVersion !== 'string' || !ID.test(baseVersion))) return fail(res, 400, 'invalidRequest');
        const editor = req.body?.editor;
        let newItemId;
        if (editor !== undefined) {
            const ext = editorExtension(editor?.type);
            if (!ext || !EDITOR_ID.test(editor.id || '') || upload.locked || upload.parentId !== req.driveRoot ||
                Types.extOf(upload.name) !== ext) return fail(res, 400, 'invalidRequest');
            newItemId = editorFileId(viewer.id, editor.type, editor.id);
            if (upload.itemId && (upload.status !== 'completed' || upload.itemId !== newItemId)) return fail(res, 400, 'invalidRequest');
        }
        if (upload.status === 'active') {
            if (upload.itemId) {
                if (!(await load(req, res, viewer, upload.itemId, 'editor'))) return;
            } else if (!(await destination(req, res, viewer, upload.parentId))) return;
        }
        const result = await store.completeUpload(viewer.id, upload, claimed, req.body?.grants, baseVersion, newItemId);
        const role = await store.roleFor(result.item, viewer.id);
        res.json({ item: await one(result.item, viewer, role), duplicates: result.duplicates, usage: await store.usage(viewer.id) });
    }));
    router.delete('/uploads/:id', authed(async (req, res, viewer) => {
        const upload = await ownUpload(req, res, viewer);
        if (!upload) return;
        await store.cancelUpload(upload);
        res.json({ ok: true });
    }));

    /* ---------------------------------------------------------------- content */
    function contentHeaders(item, mime, download, filename) {
        const textual = ['text', 'code'].includes(item.category) || /^text\/|json|xml|javascript/.test(mime);
        const inline = !item.locked && Types.INLINE_SAFE.has(mime);
        const type = item.locked ? 'application/octet-stream' : inline ? mime : textual ? 'text/plain; charset=utf-8' : 'application/octet-stream';
        const disposition = download || (!inline && !textual) ? 'attachment' : 'inline';
        const ascii = filename.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
        return {
            'Content-Type': type,
            'Content-Disposition': `${disposition}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
            'Content-Security-Policy': mime === 'application/pdf' && !download ? "frame-ancestors 'self'" : "sandbox; default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'self'",
            'X-Content-Type-Options': 'nosniff',
            'Accept-Ranges': 'bytes',
        };
    }
    async function sendContent(req, res, { item, version, download, cache = 'private, no-cache', publicKey = null }) {
        const blob = await store.getBlob(version.blobId);
        if (!blob || blob.status !== 'ready') return fail(res, 404, 'notFound');
        const etag = `"${version.id}"`;
        const meta = DriveEncryption.accountMeta(version);
        const encryptedResponse = meta && !publicKey;
        res.set({ ...contentHeaders(encryptedResponse ? { ...item, locked: true } : item, encryptedResponse ? 'application/octet-stream' : version.mime || item.mime, download, item.name), ETag: etag, 'Cache-Control': encryptedResponse ? 'no-store' : cache, 'Last-Modified': new Date(version.createdAt).toUTCString() });
        if (req.get('if-none-match') === etag && !req.get('range')) return res.status(304).end();
        const size = meta && publicKey ? meta.plainSize : blob.size;
        let start = 0, end = size - 1, status = 200;
        const range = req.get('range');
        if (range && size > 0 && (!req.get('if-range') || req.get('if-range') === etag)) {
            const match = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
            if (match && (match[1] || match[2])) {
                if (match[1]) { start = Number(match[1]); end = match[2] ? Math.min(Number(match[2]), size - 1) : size - 1; }
                else { start = Math.max(0, size - Number(match[2])); }
                if (start > end || start >= size) { res.set('Content-Range', `bytes */${size}`); return res.status(416).end(); }
                status = 206;
                res.set('Content-Range', `bytes ${start}-${end}/${size}`);
            }
        }
        res.status(status).set('Content-Length', String(size === 0 ? 0 : end - start + 1));
        if (req.method === 'HEAD' || size === 0) return res.end();
        let closed = false;
        res.on('close', () => { closed = true; });
        try {
            const chunks = meta && publicKey ? store.readPublicBlob(blob, meta, publicKey, start, end) : store.readBlob(blob, start, end);
            for await (const chunk of chunks) {
                if (closed) return;
                if (!res.write(chunk)) await once(res, 'drain');
            }
            res.end();
        } catch (error) {
            if (!res.headersSent) throw error;
            res.destroy(error);
        }
    }
    router.get('/items/:id/content', authed(async (req, res, viewer) => {
        const loaded = await load(req, res, viewer, req.params.id);
        if (!loaded) return;
        const { item } = loaded;
        if (item.kind !== 'file') return fail(res, 400, 'invalidRequest');
        const version = await store.getVersion(typeof req.query.version === 'string' ? req.query.version : item.currentVersionId);
        if (!version || version.itemId !== item.id) return fail(res, 404, 'notFound');
        const download = req.query.download === '1';
        if (download && !req.get('range')) await store.audit(viewer.id, 'download', item.id, null);
        await sendContent(req, res, { item, version, download });
    }));
    router.get('/items/:id/thumbnail', authed(async (req, res, viewer) => {
        const loaded = await load(req, res, viewer, req.params.id);
        if (!loaded || !loaded.item.thumbId) return loaded ? fail(res, 404, 'notFound') : undefined;
        const data = await store.getThumbnail(loaded.item.thumbId);
        if (!data) return fail(res, 404, 'notFound');
        res.set({ 'Content-Type': thumbType(data), 'Cache-Control': 'private, max-age=31536000, immutable', 'Content-Security-Policy': "sandbox; default-src 'none'" }).send(data);
    }));
    router.put('/items/:id/thumbnail', image, authed(async (req, res, viewer) => {
        const loaded = await load(req, res, viewer, req.params.id, 'editor');
        if (!loaded) return;
        const data = Buffer.isBuffer(req.body) ? req.body : null;
        if (!data || !thumbType(data, true) || loaded.item.locked || DriveEncryption.accountMeta(loaded.item) || loaded.item.kind !== 'file') return fail(res, 400, 'invalidRequest');
        if (req.query.version && req.query.version !== loaded.item.currentVersionId) return fail(res, 409, 'versionChanged');
        const id = await store.putThumbnail(loaded.item, data);
        res.json({ thumbnail: id ? `/api/drive/v1/items/${loaded.item.id}/thumbnail?v=${id}` : null });
    }));

    /* ---------------------------------------------------------------- ZIP downloads */
    router.post('/zip', small, authed(async (req, res, viewer) => {
        const items = await loadMany(req, res, viewer, req.body?.ids, 'viewer');
        if (!items) return;
        for (const { item } of items) if ((await encryption.scope(item)).length) return fail(res, 409, 'clientArchive');
        const ticket = newId() + newId();
        zipTickets.set(ticket, { accountId: viewer.id, ids: items.map(entry => entry.item.id), expires: Date.now() + ZIP_TICKET_MS });
        for (const [key, value] of zipTickets) if (value.expires < Date.now()) zipTickets.delete(key);
        res.json({ url: `/api/drive/v1/zip/${ticket}` });
    }));
    router.get('/zip/:ticket', authed(async (req, res, viewer) => {
        const ticket = zipTickets.get(req.params.ticket);
        if (!ticket || ticket.accountId !== viewer.id || ticket.expires < Date.now()) return fail(res, 404, 'notFound');
        zipTickets.delete(req.params.ticket);
        const roots = [];
        for (const id of ticket.ids) {
            const item = await store.getItem(id);
            if (item && await store.roleFor(item, viewer.id)) roots.push(item);
        }
        if (!roots.length) return fail(res, 404, 'notFound');
        const archiveName = (roots.length === 1 ? roots[0].name.replace(/\.[^.]+$/, '') : 'Munetios Drive') + '.zip';
        res.set({
            'Content-Type': 'application/zip', 'Cache-Control': 'no-store',
            'Content-Disposition': `attachment; filename="${archiveName.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(archiveName)}`,
        });
        let closed = false;
        res.on('close', () => { closed = true; });
        const writer = createZipWriter(async buffer => { if (closed) throw new Error('closed'); if (!res.write(buffer)) await once(res, 'drain'); });
        const used = new Set();
        const unique = name => {
            let candidate = name, n = 1;
            while (used.has(candidate.toLowerCase())) { const dot = name.lastIndexOf('.'); candidate = dot > 0 ? `${name.slice(0, dot)} (${n})${name.slice(dot)}` : `${name} (${n})`; n++; }
            used.add(candidate.toLowerCase());
            return candidate;
        };
        try {
            for (const root of roots) await addToZip(writer, root, '', viewer, unique);
            await writer.finish();
            res.end();
        } catch (error) {
            if (!res.headersSent) throw error;
            res.destroy();
        }
        await store.audit(viewer.id, 'zipDownload', null, `${roots.length} item(s)`);
    }));
    async function addToZip(writer, item, prefix, viewer, unique) {
        if (item.kind === 'file') {
            if (item.locked || DriveEncryption.accountMeta(item)) return;
            const version = await store.getVersion(item.currentVersionId);
            const blob = version && await store.getBlob(version.blobId);
            if (!blob) return;
            await writer.addFile(unique(prefix + item.name), blob.size, item.modifiedAt, store.readBlob(blob));
        } else if (item.kind === 'folder') {
            const folder = unique(prefix + item.name) + '/';
            await writer.addDirectory(folder, item.modifiedAt);
            let cursor = null;
            do {
                const page = await store.listChildren(item, viewer.id, { limit: 200, cursor, sort: 'name' });
                for (const child of page.items) await addToZip(writer, child, folder, viewer, unique);
                cursor = page.cursor;
            } while (cursor);
        }
    }

    /* ---------------------------------------------------------------- versions */
    router.get('/items/:id/versions', authed(async (req, res, viewer) => {
        const loaded = await load(req, res, viewer, req.params.id);
        if (!loaded) return;
        const versions = await store.listVersions(loaded.item.id);
        const authors = await people(versions.map(version => version.createdBy));
        res.json({
            currentVersionId: loaded.item.currentVersionId, role: loaded.role,
            versions: versions.map(version => ({ id: version.id, size: DriveEncryption.accountMeta(version)?.plainSize ?? version.size, encryption: DriveEncryption.accountMeta(version), label: version.label, keepForever: version.keepForever, createdAt: version.createdAt, author: authors.get(version.createdBy), current: version.id === loaded.item.currentVersionId, lockMeta: loaded.item.locked && loaded.role === 'owner' ? version.lockMeta : null })),
        });
    }));
    async function loadVersion(req, res, viewer, minimum) {
        const loaded = await load(req, res, viewer, req.params.id, minimum);
        if (!loaded) return null;
        const version = ID.test(req.params.versionId || '') ? await store.getVersion(req.params.versionId) : null;
        if (!version || version.itemId !== loaded.item.id) { fail(res, 404, 'notFound'); return null; }
        return { ...loaded, version };
    }
    router.patch('/items/:id/versions/:versionId', small, authed(async (req, res, viewer) => {
        const loaded = await loadVersion(req, res, viewer, 'editor');
        if (!loaded) return;
        const label = req.body?.label === undefined ? undefined : cleanText(req.body.label, 255) || '';
        const keepForever = typeof req.body?.keepForever === 'boolean' ? req.body.keepForever : undefined;
        const version = await store.updateVersion(loaded.version, { label, keepForever });
        res.json({ id: version.id, label: version.label, keepForever: version.keepForever });
    }));
    router.post('/items/:id/versions/:versionId/restore', small, authed(async (req, res, viewer) => {
        const loaded = await loadVersion(req, res, viewer, 'editor');
        if (!loaded) return;
        const item = await store.restoreVersion(viewer.id, loaded.item, loaded.version, req.body?.grants);
        res.json({ item: await one(item, viewer, loaded.role) });
    }));
    router.delete('/items/:id/versions/:versionId', authed(async (req, res, viewer) => {
        const loaded = await loadVersion(req, res, viewer, 'editor');
        if (!loaded) return;
        if (loaded.version.keepForever && loaded.role !== 'owner') return fail(res, 403, 'noPermission');
        await store.deleteVersion(viewer.id, loaded.item, loaded.version);
        res.json({ ok: true, usage: await store.usage(viewer.id) });
    }));

    /* ---------------------------------------------------------------- activity and comments */
    router.get('/items/:id/activity', authed(async (req, res, viewer) => {
        const loaded = await load(req, res, viewer, req.params.id);
        if (!loaded) return;
        const { item } = loaded;
        let ids = [item.id];
        if (item.kind === 'folder') {
            const page = await store.listChildren(item, viewer.id, { limit: 200, sort: 'modified', dir: 'desc' });
            ids = ids.concat(page.items.map(child => child.id));
        }
        const entries = await store.listActivity(ids, { before: Number(req.query.before) || null, limit: 50 });
        const actors = await people(entries.flatMap(entry => [entry.actorId, entry.detail?.accountId, entry.detail?.from, entry.detail?.to].filter(value => ACCOUNT_ID.test(String(value || '')))));
        res.json({ activity: entries.map(entry => ({ ...entry, actor: actors.get(entry.actorId), person: entry.detail?.accountId ? actors.get(String(entry.detail.accountId)) : null })) });
    }));
    router.get('/items/:id/comments', authed(async (req, res, viewer) => {
        const loaded = await load(req, res, viewer, req.params.id);
        if (!loaded) return;
        const comments = await store.listComments(loaded.item.id);
        const authors = await people(comments.map(comment => comment.authorId));
        res.json({ role: loaded.role, comments: comments.map(comment => ({ ...comment, author: authors.get(comment.authorId), mine: comment.authorId === viewer.id })) });
    }));
    router.post('/items/:id/comments', small, authed(async (req, res, viewer) => {
        const loaded = await load(req, res, viewer, req.params.id, 'commenter');
        if (!loaded) return;
        const body = cleanText(req.body?.body, 4000);
        if (!body) return fail(res, 400, 'invalidRequest');
        let parentId = null;
        if (req.body?.parentId) {
            const parent = await store.getComment(String(req.body.parentId));
            if (!parent || parent.itemId !== loaded.item.id || parent.parentId) return fail(res, 400, 'invalidRequest');
            parentId = parent.id;
            await store.notify(parent.authorId, viewer.id, 'reply', loaded.item.id, { name: loaded.item.name });
        }
        const id = await store.addComment(viewer.id, loaded.item, body, parentId);
        await store.notify(loaded.item.ownerId, viewer.id, 'comment', loaded.item.id, { name: loaded.item.name });
        res.status(201).json({ id });
    }));
    async function loadComment(req, res, viewer) {
        const comment = ID.test(req.params.commentId || '') ? await store.getComment(req.params.commentId) : null;
        if (!comment || comment.deleted) { fail(res, 404, 'notFound'); return null; }
        const loaded = await load(req, res, viewer, comment.itemId, 'commenter');
        if (!loaded) return null;
        return { comment, ...loaded };
    }
    router.patch('/comments/:commentId', small, authed(async (req, res, viewer) => {
        const loaded = await loadComment(req, res, viewer);
        if (!loaded) return;
        const changes = {};
        if (req.body?.body !== undefined) {
            if (loaded.comment.authorId !== viewer.id) return fail(res, 403, 'noPermission');
            changes.body = cleanText(req.body.body, 4000);
            if (!changes.body) return fail(res, 400, 'invalidRequest');
        }
        if (typeof req.body?.resolved === 'boolean') {
            if (loaded.comment.authorId !== viewer.id && !store.atLeast(loaded.role, 'editor')) return fail(res, 403, 'noPermission');
            changes.resolved = req.body.resolved;
        }
        await store.editComment(loaded.comment, changes);
        res.json({ ok: true });
    }));
    router.delete('/comments/:commentId', authed(async (req, res, viewer) => {
        const loaded = await loadComment(req, res, viewer);
        if (!loaded) return;
        if (loaded.comment.authorId !== viewer.id && !store.atLeast(loaded.role, 'editor')) return fail(res, 403, 'noPermission');
        await store.deleteComment(loaded.comment);
        res.json({ ok: true });
    }));

    /* ---------------------------------------------------------------- sharing */
    const linkUrl = (req, token) => `${publicOrigin || expectedBrowserOrigin(req, env)}/drive/s/${token}`;
    function linkJson(req, link) {
        let url = null;
        try { url = linkUrl(req, crypto.openToken(link.id, link.tokenSealed)); } catch { /* sealed with another key */ }
        return { id: link.id, role: link.role, hasPassword: link.hasPassword, expiresAt: link.expiresAt, allowDownload: link.allowDownload, createdAt: link.createdAt, expired: Boolean(link.expiresAt && link.expiresAt < Date.now()), url };
    }
    router.get('/items/:id/sharing', authed(async (req, res, viewer) => {
        const loaded = await load(req, res, viewer, req.params.id);
        if (!loaded) return;
        const { item, role } = loaded;
        const canManage = store.atLeast(role, 'editor');
        // View-only and commenter access must not reveal collaborator identities or inherited permissions.
        // Enforce this in the API, not just in the sharing dialog.
        if (!canManage) {
            return res.json({ role, locked: item.locked, owner: null, people: [], inherited: [], links: [] });
        }
        const [direct, inherited] = await Promise.all([store.listPermissions(item.id), store.inheritedPermissions(item)]);
        const everyone = await people([item.ownerId, ...direct.map(entry => entry.accountId), ...inherited.map(entry => entry.accountId)]);
        res.json({
            role, locked: item.locked,
            owner: everyone.get(item.ownerId),
            people: direct.map(entry => ({ ...everyone.get(entry.accountId), role: entry.role, createdAt: entry.createdAt })),
            inherited: inherited.map(entry => ({ ...everyone.get(entry.accountId), role: entry.role, fromId: entry.fromId, fromName: entry.fromName })),
            links: (await store.listLinks(item.id)).map(link => linkJson(req, link)),
        });
    }));
    router.post('/items/:id/permissions', small, authed(async (req, res, viewer) => {
        const loaded = await load(req, res, viewer, req.params.id, 'editor');
        if (!loaded) return;
        const { item } = loaded;
        if (item.locked) return fail(res, 400, 'lockedNotShareable');
        if (item.space !== 'drive') return fail(res, 403, 'noPermission');
        const email = String(req.body?.email || '').trim().toLowerCase();
        const role = req.body?.role;
        if (!ROLES.includes(role) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) return fail(res, 400, 'invalidRequest');
        if (role === 'editor' && loaded.role !== 'owner' && loaded.role !== 'editor') return fail(res, 403, 'noPermission');
        const person = await lookupAccountByEmail(email);
        if (!person) return fail(res, 404, 'noAccount');
        if (String(person.id) === item.ownerId) return fail(res, 409, 'isOwner');
        await store.ensureAccount(String(person.id));
        await store.setPermission(viewer.id, item, String(person.id), role, req.body?.grants);
        if (req.body?.notify !== false) await store.notify(String(person.id), viewer.id, 'shared', item.id, { name: item.name, role, message: cleanText(req.body?.message, 500) || null });
        res.status(201).json({ ok: true, accountId: String(person.id) });
    }));
    router.patch('/items/:id/permissions/:accountId', small, authed(async (req, res, viewer) => {
        const loaded = await load(req, res, viewer, req.params.id, 'editor');
        if (!loaded) return;
        const role = req.body?.role;
        if (!ACCOUNT_ID.test(req.params.accountId) || !ROLES.includes(role)) return fail(res, 400, 'invalidRequest');
        if (!(await store.getPermission(loaded.item.id, req.params.accountId))) return fail(res, 404, 'notFound');
        await store.setPermission(viewer.id, loaded.item, req.params.accountId, role);
        res.json({ ok: true });
    }));
    router.delete('/items/:id/permissions/:accountId', authed(async (req, res, viewer) => {
        if (!ACCOUNT_ID.test(req.params.accountId || '')) return fail(res, 400, 'invalidRequest');
        const loaded = await load(req, res, viewer, req.params.id);
        if (!loaded) return;
        const self = req.params.accountId === viewer.id;
        if (!self && !store.atLeast(loaded.role, 'editor')) return fail(res, 403, 'noPermission');
        if (!(await store.removePermission(viewer.id, loaded.item, req.params.accountId))) return fail(res, 404, 'notFound');
        res.json({ ok: true });
    }));
    router.post('/items/:id/owner', small, authed(async (req, res, viewer) => {
        const loaded = await load(req, res, viewer, req.params.id, 'owner');
        if (!loaded) return;
        const target = String(req.body?.accountId || '');
        if (!ACCOUNT_ID.test(target) || target === viewer.id) return fail(res, 400, 'invalidRequest');
        if (loaded.item.space !== 'drive' || loaded.item.locked) return fail(res, 400, 'invalidRequest');
        if ((await store.getPermission(loaded.item.id, target)) !== 'editor') return fail(res, 409, 'mustBeEditor');
        const item = await store.transferOwnership(viewer.id, loaded.item, target);
        await store.notify(target, viewer.id, 'ownership', item.id, { name: item.name });
        res.json({ item: await one(item, viewer, await store.roleFor(item, viewer.id)) });
    }));
    function linkSettings(body, partial) {
        const out = {};
        if (body.role !== undefined || !partial) { if (!LINK_ROLES.includes(body.role ?? 'viewer')) return null; out.role = body.role ?? 'viewer'; }
        if (body.expiresAt !== undefined || !partial) {
            const value = body.expiresAt ?? null;
            if (value !== null && (!Number.isSafeInteger(value) || value <= Date.now())) return null;
            out.expiresAt = value;
        }
        if (body.allowDownload !== undefined || !partial) { if (typeof (body.allowDownload ?? true) !== 'boolean') return null; out.allowDownload = body.allowDownload ?? true; }
        if (body.password !== undefined) {
            if (body.password !== null && (typeof body.password !== 'string' || body.password.length < 4 || body.password.length > 200)) return null;
            out.password = body.password;
        }
        return out;
    }
    router.post('/items/:id/links', small, authed(async (req, res, viewer) => {
        const loaded = await load(req, res, viewer, req.params.id, 'editor');
        if (!loaded) return;
        if (loaded.item.locked) return fail(res, 400, 'lockedNotShareable');
        if (loaded.item.space !== 'drive') return fail(res, 403, 'noPermission');
        const settings = linkSettings(req.body || {}, false);
        if (!settings) return fail(res, 400, 'invalidRequest');
        const { link } = await store.createLink(viewer.id, loaded.item, { ...settings, grants: req.body?.grants });
        res.status(201).json({ link: linkJson(req, link) });
    }));
    async function loadLink(req, res, viewer) {
        const link = ID.test(req.params.linkId || '') ? await store.getLink(req.params.linkId) : null;
        if (!link || link.revokedAt) { fail(res, 404, 'notFound'); return null; }
        const loaded = await load(req, res, viewer, link.itemId, 'editor');
        return loaded ? { link, ...loaded } : null;
    }
    router.patch('/links/:linkId', small, authed(async (req, res, viewer) => {
        const loaded = await loadLink(req, res, viewer);
        if (!loaded) return;
        const settings = linkSettings(req.body || {}, true);
        if (!settings) return fail(res, 400, 'invalidRequest');
        res.json({ link: linkJson(req, await store.updateLink(viewer.id, loaded.link, settings)) });
    }));
    router.delete('/links/:linkId', authed(async (req, res, viewer) => {
        const loaded = await loadLink(req, res, viewer);
        if (!loaded) return;
        await store.revokeLink(viewer.id, loaded.link);
        res.json({ ok: true });
    }));

    /* ---------------------------------------------------------------- search */
    function parseFilters(query) {
        const filters = {};
        const q = cleanText(query.q, 200);
        if (q) filters.q = q;
        if (typeof query.type === 'string') filters.categories = query.type.split(',').filter(type => Types.CATEGORIES.includes(type));
        if (typeof query.ext === 'string' && /^[a-z0-9]{1,16}$/i.test(query.ext)) filters.ext = query.ext.toLowerCase();
        if (['folder', 'file', 'shortcut'].includes(query.kind)) filters.kind = query.kind;
        if (['me', 'others'].includes(query.owner)) filters.owner = query.owner;
        for (const key of ['modifiedAfter', 'modifiedBefore', 'createdAfter', 'createdBefore']) if (Number.isSafeInteger(Number(query[key])) && Number(query[key]) > 0) filters[key] = Number(query[key]);
        for (const key of ['minSize', 'maxSize']) if (query[key] !== undefined && Number.isSafeInteger(Number(query[key])) && Number(query[key]) >= 0) filters[key] = Number(query[key]);
        if (query.shared === '1') filters.shared = true;
        if (query.starred === '1') filters.starred = true;
        if (query.locked === '1') filters.locked = true;
        const tag = cleanText(query.tag, 64);
        if (tag) filters.tag = tag;
        return filters;
    }
    router.get('/search', authed(async (req, res, viewer) => {
        const filters = parseFilters(req.query);
        if (req.query.folder) {
            const loaded = await load(req, res, viewer, String(req.query.folder));
            if (!loaded) return;
            filters.folder = loaded.item;
        }
        const options = pageOptions(req.query);
        if (!req.query.sort) { options.sort = 'modified'; options.dir = 'desc'; options.foldersFirst = false; }
        const page = await store.search(viewer.id, filters, options);
        res.json({ items: await serialize(page.items, viewer, { tags: req.query.catalog === '1' }), cursor: page.cursor });
    }));
    router.get('/search/suggest', authed(async (req, res, viewer) => {
        const q = cleanText(req.query.q, 200);
        if (!q) return res.json({ items: [] });
        const page = await store.search(viewer.id, { q }, { sort: 'modified', dir: 'desc', limit: 8, foldersFirst: false });
        res.json({ items: await serialize(page.items, viewer) });
    }));

    /* ---------------------------------------------------------------- computers */
    router.get('/computers', authed(async (req, res, viewer) => res.json({ computers: await store.listDevices(viewer.id) })));
    router.post('/computers', small, authed(async (req, res, viewer) => {
        const name = Types.cleanName(cleanText(req.body?.name, 120) || '');
        if (!name) return fail(res, 400, 'invalidName');
        res.status(201).json({ computer: await store.createDevice(viewer.id, name) });
    }));
    router.patch('/computers/:deviceId', small, authed(async (req, res, viewer) => {
        const device = ID.test(req.params.deviceId || '') ? await store.getDevice(viewer.id, req.params.deviceId) : null;
        if (!device) return fail(res, 404, 'notFound');
        const name = req.body?.name === undefined ? null : Types.cleanName(cleanText(req.body.name, 120) || '');
        if (req.body?.name !== undefined && !name) return fail(res, 400, 'invalidName');
        res.json({ computer: await store.updateDevice(viewer.id, device, { name, synced: req.body?.synced === true }) });
    }));
    router.delete('/computers/:deviceId', authed(async (req, res, viewer) => {
        const device = ID.test(req.params.deviceId || '') ? await store.getDevice(viewer.id, req.params.deviceId) : null;
        if (!device) return fail(res, 404, 'notFound');
        await store.deleteDevice(viewer.id, device);
        res.json({ ok: true, usage: await store.usage(viewer.id) });
    }));

    /* ---------------------------------------------------------------- preferences, notifications, vault */
    router.get('/preferences', authed(async (req, res, viewer) => res.json(await store.getPreferences(viewer.id))));
    router.put('/preferences', small, authed(async (req, res, viewer) => {
        const baseVersion = Number(req.body?.baseVersion);
        if (!Number.isSafeInteger(baseVersion) || baseVersion < 0 || !req.body?.data || typeof req.body.data !== 'object') return fail(res, 400, 'invalidRequest');
        const data = Schema.sanitize(req.body.data);
        if (Array.isArray(req.body.data.themes)) data.themes = req.body.data.themes.slice(0, 50).map(theme => ({ name: cleanText(theme?.name, 80) || 'Theme', data: Schema.sanitize(theme?.data, Schema.THEME_PREFIXES) }));
        if (Array.isArray(req.body.data.recentSearches)) data.recentSearches = req.body.data.recentSearches.map(entry => cleanText(entry, 200)).filter(Boolean).slice(0, 20);
        res.json(await store.putPreferences(viewer.id, data, baseVersion));
    }));
    router.get('/notifications', authed(async (req, res, viewer) => {
        const list = await store.listNotifications(viewer.id, 50);
        const items = new Map((await store.getItems(list.map(entry => entry.itemId), viewer.id)).map(item => [item.id, item]));
        const actors = await people(list.map(entry => entry.actorId));
        res.json({ notifications: list.map(entry => ({ ...entry, actor: actors.get(entry.actorId), item: items.has(entry.itemId) ? { id: entry.itemId, name: items.get(entry.itemId).name, kind: items.get(entry.itemId).kind } : null })) });
    }));
    router.post('/notifications/read', small, authed(async (req, res, viewer) => { await store.markNotificationsRead(viewer.id); res.json({ ok: true }); }));
    router.get('/vault', authed(async (req, res, viewer) => res.json({ vault: await store.getVault(viewer.id) })));
    router.put('/vault', small, authed(async (req, res, viewer) => {
        const { salt, iterations, wrappedKey } = req.body || {};
        const baseVersion = Number(req.body?.baseVersion) || 0;
        if (typeof salt !== 'string' || !/^[A-Za-z0-9_-]{16,64}$/.test(salt) || !Number.isSafeInteger(iterations) || iterations < 100000 || iterations > 5000000
            || typeof wrappedKey !== 'string' || !/^[A-Za-z0-9_-]{40,200}$/.test(wrappedKey)) return fail(res, 400, 'invalidRequest');
        res.json({ vault: await store.putVault(viewer.id, { salt, iterations, wrappedKey }, baseVersion) });
    }));

    /* ---------------------------------------------------------------- public links */
    async function publicLink(req, res) {
        let limited = false;
        publicLimit(req, res, () => {});
        if (res.headersSent) limited = true;
        if (limited) return null;
        const link = await store.linkByToken(req.params.token);
        if (!link || link.revokedAt) { fail(res, 404, 'notFound'); return null; }
        if (link.expiresAt && link.expiresAt < Date.now()) { fail(res, 410, 'linkExpired'); return null; }
        const root = await store.getItem(link.itemId);
        if (!root || root.trashedAt || root.locked) { fail(res, 404, 'notFound'); return null; }
        if (link.hasPassword) {
            const cookie = readCookie(req, 'munetios_drive_link_' + link.id.slice(0, 10));
            if (!crypto.checkGrant(link.id, cookie)) { fail(res, 401, 'passwordRequired'); return null; }
        }
        return { link, root };
    }
    async function publicItem(req, res, access, id) {
        if (!id || id === access.root.id) return access.root;
        if (!ID.test(id)) { fail(res, 404, 'notFound'); return null; }
        const item = await store.getItem(id);
        if (!item || item.trashedAt || item.locked || !item.path.startsWith(access.root.path)) { fail(res, 404, 'notFound'); return null; }
        return item;
    }
    const publicJson = (item, access) => ({
        id: item.id, kind: item.kind, name: item.name, ext: item.ext, mime: item.mime, category: item.category, size: DriveEncryption.accountMeta(item)?.plainSize ?? item.size, modifiedAt: item.modifiedAt,
        thumbnail: item.thumbId ? `/api/drive/v1/public/${encodeURIComponent(access.token)}/items/${item.id}/thumbnail?v=${item.thumbId}` : null,
    });
    router.get('/public/:token', wrap(async (req, res) => {
        const access = await publicLink(req, res);
        if (!access) return;
        access.token = req.params.token;
        const owner = (await people([access.root.ownerId])).get(access.root.ownerId);
        res.json({ item: publicJson(access.root, access), link: { role: access.link.role, allowDownload: access.link.allowDownload, expiresAt: access.link.expiresAt }, owner: { name: owner?.name || '' } });
    }));
    router.post('/public/:token/unlock', small, unlockLimit, wrap(async (req, res) => {
        const link = await store.linkByToken(req.params.token);
        if (!link || link.revokedAt || !link.hasPassword) return fail(res, 404, 'notFound');
        if (link.expiresAt && link.expiresAt < Date.now()) return fail(res, 410, 'linkExpired');
        if (!(await crypto.verifyPassword(String(req.body?.password || ''), link.passwordHash))) {
            await store.audit(null, 'linkPasswordFailed', link.itemId, null);
            return fail(res, 403, 'wrongPassword');
        }
        const expires = Math.min(Date.now() + LINK_GRANT_MS, link.expiresAt || Infinity);
        res.cookie('munetios_drive_link_' + link.id.slice(0, 10), crypto.grant(link.id, expires), {
            httpOnly: true, sameSite: 'strict', secure: req.secure || env.NODE_ENV === 'production', path: '/api/drive/v1/public/', maxAge: Math.max(1000, expires - Date.now()),
        });
        res.json({ ok: true });
    }));
    router.get('/public/:token/children', wrap(async (req, res) => {
        const access = await publicLink(req, res);
        if (!access) return;
        access.token = req.params.token;
        const folder = await publicItem(req, res, access, req.query.folder ? String(req.query.folder) : null);
        if (!folder) return;
        if (folder.kind !== 'folder') return fail(res, 400, 'notFolder');
        const page = await store.listChildren(folder, access.root.ownerId, pageOptions(req.query));
        const crumbs = folder.path.slice(access.root.path.length - access.root.id.length - 1).split('/').filter(Boolean);
        const names = new Map((await store.getItems(crumbs, access.root.ownerId)).map(item => [item.id, item.name]));
        res.json({
            folder: publicJson(folder, access), breadcrumbs: crumbs.map(id => ({ id, name: names.get(id) || '' })),
            items: page.items.filter(item => item.kind !== 'shortcut' && !item.locked).map(item => publicJson(item, access)), cursor: page.cursor,
        });
    }));
    router.get('/public/:token/items/:id/content', wrap(async (req, res) => {
        const access = await publicLink(req, res);
        if (!access) return;
        const item = await publicItem(req, res, access, req.params.id);
        if (!item) return;
        if (item.kind !== 'file') return fail(res, 400, 'invalidRequest');
        const download = req.query.download === '1';
        if (download && !access.link.allowDownload) return fail(res, 403, 'downloadDisabled');
        const version = await store.getVersion(item.currentVersionId);
        if (!version) return fail(res, 404, 'notFound');
        const meta = DriveEncryption.accountMeta(version);
        const publicKey = meta && await encryption.getPublicKey(access.link.id, meta.keyId);
        if (meta && !publicKey) return fail(res, 404, 'notFound');
        await sendContent(req, res, { item, version, download, cache: 'no-store', publicKey });
    }));
    router.get('/public/:token/items/:id/thumbnail', wrap(async (req, res) => {
        const access = await publicLink(req, res);
        if (!access) return;
        const item = await publicItem(req, res, access, req.params.id);
        if (!item) return;
        const data = item.thumbId ? await store.getThumbnail(item.thumbId) : null;
        if (!data) return fail(res, 404, 'notFound');
        res.set({ 'Content-Type': thumbType(data), 'Cache-Control': 'no-store', 'Content-Security-Policy': "sandbox; default-src 'none'" }).send(data);
    }));

    /* ---------------------------------------------------------------- errors */
    router.use((error, req, res, next) => {
        if (res.headersSent) return next(error);
        if (error instanceof DriveError) return fail(res, error.status, error.code, error.data ? sanitizeErrorData(error.data) : {});
        if (error?.type === 'entity.too.large') return fail(res, 413, 'tooLarge');
        if (error?.type === 'entity.parse.failed') return fail(res, 400, 'invalidRequest');
        console.error('Munetios Drive request failed.', error?.code || error?.name || 'Error');
        return fail(res, 503, 'unavailable');
    });

    return router;
}

function sanitizeErrorData(data) {
    const out = {};
    if (data.missing) out.missing = data.missing;
    if (data.expected !== undefined) out.expected = data.expected;
    if (data.usage) out.usage = data.usage;
    if (data.server) out.server = data.server;
    if (data.item) out.version = data.item.version;
    return out;
}

function copyName(name) {
    const dot = name.lastIndexOf('.');
    const base = dot > 0 ? name.slice(0, dot) : name;
    const ext = dot > 0 ? name.slice(dot) : '';
    return `${base} (copy)${ext}`.slice(0, 255);
}

function thumbType(data, strict = false) {
    if (data.length > 12 && data.subarray(0, 4).toString('latin1') === 'RIFF' && data.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
    if (data.length > 8 && data[0] === 0x89 && data.subarray(1, 4).toString('latin1') === 'PNG') return 'image/png';
    if (data.length > 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return 'image/jpeg';
    return strict ? null : 'application/octet-stream';
}

function cleanLockMeta(value) {
    if (!value || typeof value !== 'object') return null;
    const { v, iv, wrappedKey, plainSize, chunkPlain } = value;
    if (v !== 1 || typeof wrappedKey !== 'string' || !/^[A-Za-z0-9_-]{40,200}$/.test(wrappedKey) || typeof iv !== 'string' || !/^[A-Za-z0-9_-]{16}$/.test(iv)
        || !Number.isSafeInteger(plainSize) || plainSize < 0 || !Number.isSafeInteger(chunkPlain) || chunkPlain < 1024) return null;
    const mime = typeof value.mime === 'string' && /^[a-z0-9.+/-]{1,120}$/i.test(value.mime) ? value.mime : 'application/octet-stream';
    return JSON.stringify({ v: 1, iv, wrappedKey, plainSize, chunkPlain, mime });
}

function readCookie(req, name) {
    for (const part of String(req.headers.cookie || '').split(';')) {
        const at = part.indexOf('=');
        if (at > 0 && part.slice(0, at).trim() === name) return decodeURIComponent(part.slice(at + 1).trim());
    }
    return null;
}

module.exports = { createDriveRouter };
