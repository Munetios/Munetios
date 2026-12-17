'use strict';
/*
 * Munetios Drive data store. Metadata lives in SQL (drive-server/db.js), encrypted bytes in object storage
 * (drive-server/objects.js). The router checks who may do what; this module keeps the data consistent:
 *  - quotas: reservations and charges are single conditional UPDATEs, so they're atomic everywhere
 *  - paths: every item stores its ancestor IDs, so moves, inherited sharing, and Trash work on whole subtrees
 *  - blobs: versions reference encrypted blobs, copies share them, and objects are removed at zero references
 */
const { randomBytes } = require('node:crypto');
const Types = require('../drive/shared/drive-types.js');
const { sha256, compositeHash } = require('./crypto');
const { accountMeta, decryptChunk, createEncryptionStore } = require('./encryption');

const DAY = 86_400_000;
const TRASH_MS = 30 * DAY;
const UPLOAD_TTL = 7 * DAY;
const RANK = { viewer: 1, commenter: 2, editor: 3, owner: 4 };
const ROLE_BY_RANK = ['', 'viewer', 'commenter', 'editor', 'owner'];
const SORTS = { name: 'i.name', size: 'i.size', created: 'i.created_at', modified: 'i.modified_at', owner: 'i.owner_id', type: 'i.category' };
const BATCH = 400;

const newId = () => randomBytes(16).toString('base64url').slice(0, 22);
const num = value => (value === null || value === undefined ? null : Number(value));
const str = value => (value === null || value === undefined ? null : String(value));
const ph = list => list.map(() => '?').join(', ');
const escapeLike = text => String(text).replace(/[!%_]/g, '!$&');
const likePrefix = prefix => escapeLike(prefix) + '%';
const likeAny = text => '%' + escapeLike(text) + '%';
const batches = list => { const out = []; for (let i = 0; i < list.length; i += BATCH) out.push(list.slice(i, i + BATCH)); return out; };

class DriveError extends Error {
    constructor(status, code, data) { super(code); this.status = status; this.code = code; this.data = data; }
}

function itemRow(r) {
    if (!r) return null;
    return {
        id: r.id, ownerId: String(r.owner_id), parentId: r.parent_id, space: r.space, kind: r.kind, name: r.name, ext: r.ext || '', mime: r.mime || '',
        category: r.category, size: num(r.size) || 0, currentVersionId: r.current_version_id, contentHash: r.content_hash, thumbId: r.thumb_id,
        color: r.color, description: r.description || '', path: r.path, depth: num(r.depth), targetId: r.target_id, locked: Boolean(Number(r.locked)),
        lockMeta: r.lock_meta, shared: Boolean(Number(r.shared)), version: num(r.version), sourceModified: num(r.source_modified),
        createdAt: num(r.created_at), createdBy: str(r.created_by), modifiedAt: num(r.modified_at), modifiedBy: str(r.modified_by),
        trashedAt: num(r.trashed_at), trashedBy: str(r.trashed_by), trashRootId: r.trash_root_id, originalParentId: r.original_parent_id,
        purgeAfter: num(r.purge_after), starred: r.starred === undefined ? false : Boolean(Number(r.starred)),
        viewedAt: num(r.recent_at ?? r.viewed_at), sortRank: num(r.sort_rank),
    };
}
const blobRow = r => r && ({ id: r.id, ownerId: String(r.owner_id), size: num(r.size), chunkSize: num(r.chunk_size), chunkCount: num(r.chunk_count), wrappedKey: r.wrapped_key, contentHash: r.content_hash, refs: num(r.refs), status: r.status });
const uploadRow = r => r && ({
    id: r.id, ownerId: String(r.owner_id), blobId: r.blob_id, parentId: r.parent_id, itemId: r.item_id, name: r.name, mime: r.mime, size: num(r.size),
    chunkSize: num(r.chunk_size), chunkCount: num(r.chunk_count), reserved: num(r.reserved_bytes), sourceModified: num(r.source_modified),
    locked: Boolean(Number(r.locked)), lockMeta: r.lock_meta, status: r.status, createdAt: num(r.created_at), expiresAt: num(r.expires_at),
});
const versionRow = r => r && ({ id: r.id, itemId: r.item_id, blobId: r.blob_id, size: num(r.size), contentHash: r.content_hash, mime: r.mime, label: r.label || '', keepForever: Boolean(Number(r.keep_forever)), lockMeta: r.lock_meta, createdAt: num(r.created_at), createdBy: String(r.created_by) });
const linkRow = r => r && ({ id: r.id, itemId: r.item_id, tokenHash: r.token_hash, tokenSealed: r.token_sealed, role: r.role, hasPassword: Boolean(r.password_hash), passwordHash: r.password_hash, expiresAt: num(r.expires_at), allowDownload: Boolean(Number(r.allow_download)), createdBy: String(r.created_by), createdAt: num(r.created_at), revokedAt: num(r.revoked_at) });

const ITEM_COLUMNS = ['id', 'owner_id', 'parent_id', 'space', 'kind', 'name', 'ext', 'mime', 'category', 'size', 'current_version_id', 'content_hash', 'thumb_id', 'color', 'description', 'path', 'depth', 'target_id', 'locked', 'lock_meta', 'shared', 'version', 'source_modified', 'created_at', 'created_by', 'modified_at', 'modified_by'];

function createDriveStore({ db, objects, crypto, quota = 50_000_000_000, now: clock = () => Date.now() }) {
    const encryption = createEncryptionStore(db, crypto, DriveError);
    // Strictly increasing timestamps, so versions, comments, and activity keep their order within one millisecond.
    let lastStamp = 0;
    const now = () => { const t = clock(); lastStamp = t > lastStamp ? t : lastStamp + 1; return lastStamp; };
    const roots = new Map();
    const keyCache = new Map();

    /* ---------------------------------------------------------------- helpers */
    function blobKey(blob) {
        let key = keyCache.get(blob.id);
        if (!key) {
            key = crypto.unwrapBlobKey(blob.id, blob.wrappedKey);
            keyCache.set(blob.id, key);
            if (keyCache.size > 512) keyCache.delete(keyCache.keys().next().value);
        }
        return key;
    }
    async function insertItem(q, fields) {
        const t = now();
        const row = {
            space: 'drive', ext: '', mime: '', category: fields.kind === 'folder' ? 'folder' : 'other', size: 0, current_version_id: null, content_hash: null,
            thumb_id: null, color: null, description: null, depth: 0, target_id: null, locked: 0, lock_meta: null, shared: 0, version: 1, source_modified: null,
            created_at: t, modified_at: t, ...fields,
        };
        row.created_by ??= row.owner_id;
        row.modified_by ??= row.created_by;
        await q.run(`INSERT INTO drive_items (${ITEM_COLUMNS.join(', ')}) VALUES (${ph(ITEM_COLUMNS)})`, ITEM_COLUMNS.map(column => row[column] ?? null));
        return row;
    }
    async function activity(q, itemId, ownerId, actorId, action, detail = null) {
        await q.run('INSERT INTO drive_activity (id, item_id, owner_id, actor_id, action, detail, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
            [newId(), itemId, ownerId, actorId, action, detail ? JSON.stringify(detail).slice(0, 2000) : null, now()]);
    }

    /* ---------------------------------------------------------------- accounts and quotas */
    async function ensureAccount(accountId) {
        accountId = String(accountId);
        if (roots.has(accountId)) return roots.get(accountId);
        const t = now();
        await db.run(`${db.insertIgnore} INTO drive_quotas (account_id, quota_bytes, used_bytes, reserved_bytes, updated_at) VALUES (?, ?, 0, 0, ?)`, [accountId, quota, t]);
        await db.run('UPDATE drive_quotas SET quota_bytes = ? WHERE account_id = ? AND quota_bytes <> ?', [quota, accountId, quota]);
        let [row] = await db.all('SELECT root_id FROM drive_quotas WHERE account_id = ?', [accountId]);
        if (!row?.root_id) {
            const id = newId();
            await db.tx(async q => {
                const { changes } = await q.run('UPDATE drive_quotas SET root_id = ? WHERE account_id = ? AND root_id IS NULL', [id, accountId]);
                if (changes) await insertItem(q, { id, owner_id: accountId, parent_id: null, space: 'root', kind: 'folder', name: 'My Drive', path: `/${id}/`, depth: 0 });
            });
            [row] = await db.all('SELECT root_id FROM drive_quotas WHERE account_id = ?', [accountId]);
        }
        roots.set(accountId, row.root_id);
        return row.root_id;
    }
    async function usage(accountId, q = db) {
        const [row] = await q.all('SELECT quota_bytes, used_bytes, reserved_bytes FROM drive_quotas WHERE account_id = ?', [String(accountId)]);
        return row ? { quota: num(row.quota_bytes), used: num(row.used_bytes), reserved: num(row.reserved_bytes) } : { quota, used: 0, reserved: 0 };
    }
    // Each quota change is one statement, so concurrent uploads and copies can't exceed the quota together.
    async function reserve(q, accountId, bytes) {
        if (bytes <= 0) return true;
        const { changes } = await q.run('UPDATE drive_quotas SET reserved_bytes = reserved_bytes + ?, updated_at = ? WHERE account_id = ? AND used_bytes + reserved_bytes + ? <= quota_bytes', [bytes, now(), String(accountId), bytes]);
        return changes > 0;
    }
    async function release(q, accountId, bytes) {
        if (bytes <= 0) return;
        await q.run('UPDATE drive_quotas SET reserved_bytes = CASE WHEN reserved_bytes > ? THEN reserved_bytes - ? ELSE 0 END, updated_at = ? WHERE account_id = ?', [bytes, bytes, now(), String(accountId)]);
    }
    async function commitReserved(q, accountId, bytes) {
        await q.run('UPDATE drive_quotas SET reserved_bytes = CASE WHEN reserved_bytes > ? THEN reserved_bytes - ? ELSE 0 END, used_bytes = used_bytes + ?, updated_at = ? WHERE account_id = ?', [bytes, bytes, bytes, now(), String(accountId)]);
    }
    async function charge(q, accountId, bytes) {
        if (bytes <= 0) return true;
        const { changes } = await q.run('UPDATE drive_quotas SET used_bytes = used_bytes + ?, updated_at = ? WHERE account_id = ? AND used_bytes + reserved_bytes + ? <= quota_bytes', [bytes, now(), String(accountId), bytes]);
        return changes > 0;
    }
    async function uncharge(q, accountId, bytes) {
        if (bytes <= 0) return;
        await q.run('UPDATE drive_quotas SET used_bytes = CASE WHEN used_bytes > ? THEN used_bytes - ? ELSE 0 END, updated_at = ? WHERE account_id = ?', [bytes, bytes, now(), String(accountId)]);
    }
    // Recomputes usage from versions and active uploads (scheduled maintenance keeps counters exact).
    async function reconcile(accountId) {
        accountId = String(accountId);
        const [used] = await db.all('SELECT COALESCE(SUM(v.size), 0) AS bytes FROM drive_versions v JOIN drive_items i ON i.id = v.item_id WHERE i.owner_id = ?', [accountId]);
        const [reserved] = await db.all("SELECT COALESCE(SUM(u.reserved_bytes), 0) AS bytes FROM drive_uploads u JOIN drive_blobs b ON b.id = u.blob_id WHERE b.owner_id = ? AND u.status = 'active'", [accountId]);
        await db.run('UPDATE drive_quotas SET used_bytes = ?, reserved_bytes = ?, updated_at = ? WHERE account_id = ?', [num(used.bytes), num(reserved.bytes), now(), accountId]);
        return usage(accountId);
    }

    /* ---------------------------------------------------------------- items and access */
    async function getItem(id, viewerId = null, q = db) {
        if (typeof id !== 'string') return null;
        const rows = viewerId
            ? await q.all('SELECT i.*, (s.item_id IS NOT NULL) AS starred FROM drive_items i LEFT JOIN drive_stars s ON s.item_id = i.id AND s.account_id = ? WHERE i.id = ?', [String(viewerId), id])
            : await q.all('SELECT * FROM drive_items WHERE id = ?', [id]);
        return itemRow(rows[0]);
    }
    async function getItems(ids, viewerId) {
        const out = [];
        for (const group of batches([...new Set(ids)])) {
            const rows = await db.all(`SELECT i.*, (s.item_id IS NOT NULL) AS starred FROM drive_items i LEFT JOIN drive_stars s ON s.item_id = i.id AND s.account_id = ? WHERE i.id IN (${ph(group)})`, [String(viewerId), ...group]);
            out.push(...rows.map(itemRow));
        }
        return out;
    }
    // Owner, an inherited or direct permission, or ownership of a containing folder (which grants editing).
    async function roleFor(item, accountId, { includeTrashed = false, q = db } = {}) {
        if (!item || !accountId) return null;
        accountId = String(accountId);
        if (item.ownerId === accountId) return 'owner';
        if (item.space !== 'drive') return null;
        if (item.trashedAt && !includeTrashed) return null;
        const ids = item.path.split('/').filter(Boolean);
        let best = 0;
        const perms = await q.all(`SELECT role FROM drive_permissions WHERE account_id = ? AND item_id IN (${ph(ids)})`, [accountId, ...ids]);
        for (const perm of perms) best = Math.max(best, RANK[perm.role] || 0);
        const ancestors = ids.slice(0, -1);
        if (best < RANK.editor && ancestors.length) {
            const owned = await q.all(`SELECT id FROM drive_items WHERE owner_id = ? AND id IN (${ph(ancestors)}) LIMIT 1`, [accountId, ...ancestors]);
            if (owned.length) best = RANK.editor;
        }
        return ROLE_BY_RANK[best] || null;
    }
    const atLeast = (role, minimum) => Boolean(role) && RANK[role] >= RANK[minimum];

    // Ancestors the viewer can open, for breadcrumbs (a shared item starts at the highest shared folder).
    async function breadcrumbs(item, viewerId) {
        const ids = item.path.split('/').filter(Boolean).slice(0, -1);
        if (!ids.length) return [];
        const rows = (await db.all(`SELECT * FROM drive_items WHERE id IN (${ph(ids)})`, ids)).map(itemRow);
        const byId = new Map(rows.map(row => [row.id, row]));
        const out = [];
        for (const id of ids) {
            const row = byId.get(id);
            if (!row) continue;
            if (await roleFor(row, viewerId)) out.push({ id: row.id, name: row.name, space: row.space });
            else out.length = 0;
        }
        return out;
    }

    /* ---------------------------------------------------------------- listing */
    function cursorValue(item, sort) {
        return { name: item.name, size: item.size, created: item.createdAt, modified: item.modifiedAt, owner: item.ownerId, type: item.category }[sort] ?? item.name;
    }
    const encodeCursor = value => Buffer.from(JSON.stringify(value)).toString('base64url');
    function decodeCursor(cursor) {
        try {
            const value = JSON.parse(Buffer.from(String(cursor), 'base64url').toString());
            return Array.isArray(value) && value.length === 3 ? value : null;
        } catch { return null; }
    }
    // Keyset pagination: (folders first, sort column, id). Stays fast deep into very large folders.
    async function pageQuery({ where, params, viewerId, sort = 'name', dir = 'asc', cursor = null, limit = 100, foldersFirst = true, select = '', join = '' }) {
        if (!SORTS[sort]) sort = 'name';
        const key = SORTS[sort];
        const desc = dir === 'desc';
        const rank = foldersFirst ? "(CASE WHEN i.kind = 'folder' THEN 0 ELSE 1 END)" : '0';
        let condition = '', extra = [];
        const decoded = cursor ? decodeCursor(cursor) : null;
        if (decoded) {
            const [r, k, id] = decoded;
            condition = ` AND (${rank} > ? OR (${rank} = ? AND (${key} ${desc ? '<' : '>'} ? OR (${key} = ? AND i.id > ?))))`;
            extra = [r, r, k, k, id];
        }
        const rows = await db.all(
            `SELECT i.*, (s.item_id IS NOT NULL) AS starred, ${rank} AS sort_rank${select} FROM drive_items i LEFT JOIN drive_stars s ON s.item_id = i.id AND s.account_id = ? ${join}` +
            `WHERE ${where}${condition} ORDER BY sort_rank ASC, ${key} ${desc ? 'DESC' : 'ASC'}, i.id ASC LIMIT ?`,
            [String(viewerId), ...params, ...extra, limit + 1]);
        const items = rows.slice(0, limit).map(itemRow);
        const last = items[items.length - 1];
        return { items, cursor: rows.length > limit && last ? encodeCursor([last.sortRank, cursorValue(last, sort), last.id]) : null };
    }
    function listChildren(folder, viewerId, options) {
        return pageQuery({ ...options, viewerId, where: 'i.parent_id = ? AND i.trashed_at IS NULL', params: [folder.id] });
    }
    async function childNamed(parentId, name, kind) {
        const rows = await db.all('SELECT * FROM drive_items WHERE parent_id = ? AND name = ? AND trashed_at IS NULL' + (kind ? ' AND kind = ?' : '') + ' ORDER BY created_at LIMIT 1', kind ? [parentId, name, kind] : [parentId, name]);
        return itemRow(rows[0]);
    }
    async function conflicts(parentId, names) {
        const out = [];
        for (const group of batches([...new Set(names)])) {
            const rows = await db.all(`SELECT id, name, kind FROM drive_items WHERE parent_id = ? AND trashed_at IS NULL AND name IN (${ph(group)})`, [parentId, ...group]);
            out.push(...rows.map(row => ({ id: row.id, name: row.name, kind: row.kind })));
        }
        return out;
    }

    /* ---------------------------------------------------------------- folders and metadata */
    async function createFolder(actorId, parent, name, { color = null, description = null } = {}) {
        const id = newId();
        await db.tx(async q => {
            await insertItem(q, { id, owner_id: String(actorId), parent_id: parent.id, kind: 'folder', name, path: parent.path + id + '/', depth: parent.depth + 1, color, description, category: 'folder' });
            await activity(q, id, String(actorId), String(actorId), 'create', { name });
        });
        return getItem(id, actorId);
    }
    // Folder uploads: finds or creates each folder in "a/b/c" below the parent.
    async function ensurePath(actorId, parent, segments) {
        let current = parent;
        for (const segment of segments) {
            current = (await childNamed(current.id, segment, 'folder')) || (await createFolder(actorId, current, segment));
        }
        return current;
    }
    async function createShortcut(actorId, parent, target) {
        const id = newId();
        await db.tx(async q => {
            await insertItem(q, { id, owner_id: String(actorId), parent_id: parent.id, kind: 'shortcut', name: target.name, category: target.category, ext: target.ext, mime: target.mime, target_id: target.id, path: parent.path + id + '/', depth: parent.depth + 1 });
            await activity(q, target.id, target.ownerId, String(actorId), 'shortcut', { name: target.name });
        });
        return getItem(id, actorId);
    }
    async function updateItem(actorId, item, changes, baseVersion = null) {
        const sets = [], params = [];
        if (changes.name !== undefined) {
            sets.push('name = ?'); params.push(changes.name);
            if (item.kind === 'file') {
                const mime = Types.mimeOf(changes.name, item.mime);
                sets.push('ext = ?', 'category = ?', 'mime = ?');
                params.push(Types.extOf(changes.name), Types.categoryOf(changes.name, mime), item.locked ? item.mime : mime);
            }
        }
        if (changes.color !== undefined) { sets.push('color = ?'); params.push(changes.color); }
        if (changes.description !== undefined) { sets.push('description = ?'); params.push(changes.description); }
        if (!sets.length) return item;
        const where = baseVersion === null ? 'id = ?' : 'id = ? AND version = ?';
        const { changes: updated } = await db.run(`UPDATE drive_items SET ${sets.join(', ')}, version = version + 1 WHERE ${where}`, [...params, item.id, ...(baseVersion === null ? [] : [baseVersion])]);
        if (!updated) throw new DriveError(409, 'conflict', { item: await getItem(item.id, actorId) });
        if (changes.name !== undefined && changes.name !== item.name) await activity(db, item.id, item.ownerId, String(actorId), 'rename', { from: item.name, to: changes.name });
        else if (changes.description !== undefined || changes.color !== undefined) await activity(db, item.id, item.ownerId, String(actorId), 'edit');
        return getItem(item.id, actorId);
    }
    async function setTags(actorId, item, tags) {
        await db.tx(async q => {
            await q.run('DELETE FROM drive_tags WHERE item_id = ?', [item.id]);
            for (const tag of tags) await q.run(`${q.insertIgnore} INTO drive_tags (item_id, tag) VALUES (?, ?)`, [item.id, tag]);
            await q.run('UPDATE drive_items SET version = version + 1 WHERE id = ?', [item.id]);
            await activity(q, item.id, item.ownerId, String(actorId), 'tags', { count: tags.length });
        });
    }
    async function tagsFor(ids) {
        const map = new Map();
        for (const group of batches(ids)) {
            if (!group.length) continue;
            for (const row of await db.all(`SELECT item_id, tag FROM drive_tags WHERE item_id IN (${ph(group)}) ORDER BY tag`, group)) {
                if (!map.has(row.item_id)) map.set(row.item_id, []);
                map.get(row.item_id).push(row.tag);
            }
        }
        return map;
    }
    async function allTags(viewerId) {
        const rows = await db.all('SELECT DISTINCT t.tag FROM drive_tags t JOIN drive_items i ON i.id = t.item_id WHERE i.owner_id = ? AND i.trashed_at IS NULL ORDER BY t.tag', [String(viewerId)]);
        return rows.map(row => row.tag);
    }
    async function setStar(accountId, ids, starred) {
        accountId = String(accountId);
        for (const id of ids) {
            if (starred) await db.run(`${db.insertIgnore} INTO drive_stars (account_id, item_id, created_at) VALUES (?, ?, ?)`, [accountId, id, now()]);
            else await db.run('DELETE FROM drive_stars WHERE account_id = ? AND item_id = ?', [accountId, id]);
        }
    }

    /* ---------------------------------------------------------------- move and copy */
    async function move(actorId, item, destination, { grants } = {}) {
        if (destination.path.startsWith(item.path)) throw new DriveError(400, 'invalidMove');
        if (item.parentId === destination.id) return item;
        const newPath = destination.path + item.id + '/';
        const delta = destination.depth + 1 - item.depth;
        await db.tx(async q => {
            await encryption.lockPaths(q, item.path, destination.path);
            if ((await getItem(item.id, null, q))?.path !== item.path || (await getItem(destination.id, null, q))?.path !== destination.path) throw new DriveError(409, 'encryptionAccessChanged');
            await encryption.saveScopeAccess(q, item, await encryption.audience(destination.path, null, q), grants);
            await q.run(`UPDATE drive_items SET path = ${q.concat('?', `SUBSTR(path, ${item.path.length + 1})`)}, depth = depth + ? WHERE path LIKE ? ESCAPE '!'`, [newPath, delta, likePrefix(item.path)]);
            await q.run('UPDATE drive_items SET parent_id = ?, version = version + 1 WHERE id = ?', [destination.id, item.id]);
            await activity(q, item.id, item.ownerId, String(actorId), 'move', { name: item.name, to: destination.name, from: item.parentId });
        });
        return getItem(item.id, actorId);
    }
    async function copy(actorId, item, destination, { name = null, grants } = {}) {
        actorId = String(actorId);
        const source = item.kind === 'folder'
            ? (await db.all("SELECT * FROM drive_items WHERE path LIKE ? ESCAPE '!' AND trashed_at IS NULL ORDER BY depth, created_at", [likePrefix(item.path)])).map(itemRow)
            : [item];
        if (destination.path.startsWith(item.path)) throw new DriveError(400, 'invalidMove');
        const files = source.filter(row => row.kind === 'file');
        const versions = new Map();
        for (const group of batches(files.map(file => file.currentVersionId).filter(Boolean))) {
            for (const row of await db.all(`SELECT * FROM drive_versions WHERE id IN (${ph(group)})`, group)) versions.set(row.id, versionRow(row));
        }
        const total = files.reduce((sum, file) => sum + (versions.get(file.currentVersionId)?.size || 0), 0);
        const ids = new Map(), paths = new Map(), thumbs = [];
        const t = now();
        await db.tx(async q => {
            await encryption.lockPaths(q, item.path, destination.path);
            if ((await getItem(destination.id, null, q))?.path !== destination.path) throw new DriveError(409, 'encryptionAccessChanged');
            const current = item.kind === 'folder'
                ? await q.all("SELECT id, path, current_version_id FROM drive_items WHERE path LIKE ? ESCAPE '!' AND trashed_at IS NULL", [likePrefix(item.path)])
                : [await getItem(item.id, null, q)].filter(Boolean).map(row => ({ id: row.id, path: row.path, current_version_id: row.currentVersionId }));
            const rowsById = new Map(current.map(row => [row.id, row]));
            if (current.length !== source.length || source.some(row => {
                const latest = rowsById.get(row.id);
                return latest?.path !== row.path || latest?.current_version_id !== row.currentVersionId;
            })) throw new DriveError(409, 'encryptionAccessChanged');
            await encryption.saveScopeAccess(q, item, await encryption.audience(destination.path, actorId, q), grants);
            if (!(await charge(q, actorId, total))) throw new DriveError(413, 'storageFull');
            for (const row of source) {
                const id = newId();
                ids.set(row.id, id);
                const parentPath = row.id === item.id ? destination.path : paths.get(row.parentId);
                const parentId = row.id === item.id ? destination.id : ids.get(row.parentId);
                if (!parentPath) continue; // its folder was skipped
                paths.set(row.id, parentPath + id + '/');
                const version = row.kind === 'file' ? versions.get(row.currentVersionId) : null;
                const versionId = version ? newId() : null;
                const thumbId = row.thumbId ? newId() : null;
                if (thumbId) thumbs.push([row.thumbId, thumbId]);
                await insertItem(q, {
                    id, owner_id: actorId, parent_id: parentId, kind: row.kind, name: row.id === item.id && name ? name : row.name, ext: row.ext, mime: row.mime,
                    category: row.category, size: version?.size || 0, current_version_id: versionId, content_hash: row.contentHash, thumb_id: thumbId, color: row.color,
                    description: row.description || null, path: parentPath + id + '/', depth: (row.depth - item.depth) + destination.depth + 1, target_id: row.targetId,
                    locked: row.locked ? 1 : 0, lock_meta: row.lockMeta, source_modified: row.sourceModified, created_at: t, modified_at: t,
                });
                if (version) {
                    await q.run('INSERT INTO drive_versions (id, item_id, blob_id, size, content_hash, mime, label, keep_forever, lock_meta, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?, NULL, 0, ?, ?, ?)',
                        [versionId, id, version.blobId, version.size, version.contentHash, version.mime, version.lockMeta, t, actorId]);
                    await q.run('UPDATE drive_blobs SET refs = refs + 1 WHERE id = ?', [version.blobId]);
                }
            }
            for (const [from, to] of (await tagRows(q, source.map(row => row.id)))) await q.run(`${q.insertIgnore} INTO drive_tags (item_id, tag) VALUES (?, ?)`, [ids.get(from), to]);
            await activity(q, ids.get(item.id), actorId, actorId, 'copy', { name: item.name });
        });
        for (const [from, to] of thumbs) {
            try { const data = await objects.get('t/' + from); if (data) await objects.put('t/' + to, data); } catch { /* thumbnails are optional */ }
        }
        return getItem(ids.get(item.id), actorId);
    }
    async function tagRows(q, ids) {
        const out = [];
        for (const group of batches(ids)) for (const row of await q.all(`SELECT item_id, tag FROM drive_tags WHERE item_id IN (${ph(group)})`, group)) out.push([row.item_id, row.tag]);
        return out;
    }

    /* ---------------------------------------------------------------- Trash */
    async function trash(actorId, item) {
        const t = now();
        await db.tx(async q => {
            await encryption.lockPaths(q, item.path);
            await q.run("UPDATE drive_items SET trashed_at = ?, trashed_by = ?, trash_root_id = ? WHERE path LIKE ? ESCAPE '!' AND trashed_at IS NULL", [t, String(actorId), item.id, likePrefix(item.path)]);
            await q.run('UPDATE drive_items SET original_parent_id = parent_id, purge_after = ?, version = version + 1 WHERE id = ?', [t + TRASH_MS, item.id]);
            await activity(q, item.id, item.ownerId, String(actorId), 'trash', { name: item.name });
        });
    }
    async function restore(actorId, item) {
        let parent = item.originalParentId ? await getItem(item.originalParentId) : null;
        if (!parent || parent.trashedAt || !atLeast(await roleFor(parent, item.ownerId), 'editor')) parent = await getItem(await ensureAccount(item.ownerId));
        if (parent.id !== item.parentId) await move(actorId, item, parent);
        await db.tx(async q => {
            await q.run('UPDATE drive_items SET trashed_at = NULL, trashed_by = NULL, trash_root_id = NULL, purge_after = NULL, original_parent_id = NULL WHERE trash_root_id = ?', [item.id]);
            await q.run('UPDATE drive_items SET version = version + 1 WHERE id = ?', [item.id]);
            await activity(q, item.id, item.ownerId, String(actorId), 'restore', { name: item.name });
        });
        return getItem(item.id, actorId);
    }
    async function listTrash(viewerId, options) {
        return pageQuery({ ...options, sort: options.sort || 'modified', viewerId, where: 'i.owner_id = ? AND i.trash_root_id = i.id', params: [String(viewerId)] });
    }
    // Permanent deletion of an item and everything inside it. Storage is released right away.
    async function deleteForever(actorId, item) {
        const rows = await db.all("SELECT id, owner_id, kind, thumb_id FROM drive_items WHERE path LIKE ? ESCAPE '!'", [likePrefix(item.path)]);
        const ids = rows.map(row => row.id);
        const versions = [];
        for (const group of batches(ids)) {
            versions.push(...await db.all(`SELECT v.id, v.blob_id, v.size, i.owner_id FROM drive_versions v JOIN drive_items i ON i.id = v.item_id WHERE v.item_id IN (${ph(group)})`, group));
        }
        const blobRefs = new Map(), charges = new Map();
        for (const v of versions) {
            blobRefs.set(v.blob_id, (blobRefs.get(v.blob_id) || 0) + 1);
            charges.set(String(v.owner_id), (charges.get(String(v.owner_id)) || 0) + num(v.size));
        }
        await db.tx(async q => {
            for (const group of batches(ids)) {
                const list = ph(group);
                for (const table of ['drive_versions', 'drive_permissions', 'drive_links', 'drive_stars', 'drive_tags', 'drive_comments', 'drive_views', 'drive_activity']) {
                    await q.run(`DELETE FROM ${table} WHERE item_id IN (${list})`, group);
                }
                await q.run(`DELETE FROM drive_items WHERE id IN (${list})`, group);
            }
            for (const [blobId, count] of blobRefs) await q.run('UPDATE drive_blobs SET refs = CASE WHEN refs > ? THEN refs - ? ELSE 0 END WHERE id = ?', [count, count, blobId]);
            for (const [ownerId, bytes] of charges) await uncharge(q, ownerId, bytes);
        });
        await collectBlobs([...blobRefs.keys()]);
        for (const row of rows) if (row.thumb_id) await objects.remove('t/' + row.thumb_id).catch(() => {});
        await audit(actorId, 'deleteForever', item.id, `${ids.length} item(s)`);
        return { items: ids.length, bytes: [...charges.values()].reduce((a, b) => a + b, 0) };
    }
    async function collectBlobs(blobIds) {
        for (const group of batches(blobIds)) {
            if (!group.length) continue;
            const unused = await db.all(`SELECT id FROM drive_blobs WHERE id IN (${ph(group)}) AND refs <= 0 AND status = 'ready'`, group);
            for (const row of unused) {
                await objects.removePrefix('b/' + row.id);
                await db.run('DELETE FROM drive_blobs WHERE id = ? AND refs <= 0', [row.id]);
                keyCache.delete(row.id);
            }
        }
    }
    async function expiredTrash(limit = 200) {
        return (await db.all('SELECT * FROM drive_items WHERE purge_after IS NOT NULL AND purge_after < ? AND trash_root_id = id ORDER BY purge_after LIMIT ?', [now(), limit])).map(itemRow);
    }

    /* ---------------------------------------------------------------- uploads */
    async function createUpload(actorId, { parent = null, item = null, name, mime, size, chunkSize, sourceModified = null, locked = false, lockMeta = null }) {
        const chargeTo = item ? item.ownerId : String(actorId);
        const chunkCount = size === 0 ? 0 : Math.ceil(size / chunkSize);
        const id = newId(), blobId = newId(), t = now();
        const wrapped = crypto.wrapBlobKey(blobId, crypto.newBlobKey());
        await db.tx(async q => {
            if (!(await reserve(q, chargeTo, size))) throw new DriveError(413, 'storageFull', { usage: await usage(chargeTo, q) });
            await q.run("INSERT INTO drive_blobs (id, owner_id, size, chunk_size, chunk_count, wrapped_key, content_hash, refs, status, created_at) VALUES (?, ?, ?, ?, ?, ?, NULL, 0, 'uploading', ?)", [blobId, chargeTo, size, chunkSize, chunkCount, wrapped, t]);
            await q.run("INSERT INTO drive_uploads (id, owner_id, blob_id, parent_id, item_id, name, mime, size, chunk_size, chunk_count, reserved_bytes, source_modified, locked, lock_meta, status, created_at, updated_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)",
                [id, String(actorId), blobId, parent?.id || null, item?.id || null, name, mime, size, chunkSize, chunkCount, size, sourceModified, locked ? 1 : 0, lockMeta, t, t, t + UPLOAD_TTL]);
        });
        return getUpload(id);
    }
    async function getUpload(id) {
        if (typeof id !== 'string') return null;
        return uploadRow((await db.all('SELECT * FROM drive_uploads WHERE id = ?', [id]))[0]);
    }
    async function listActiveUploads(accountId) {
        return (await db.all("SELECT * FROM drive_uploads WHERE owner_id = ? AND status = 'active' ORDER BY created_at", [String(accountId)])).map(uploadRow);
    }
    async function receivedChunks(uploadId) {
        return (await db.all('SELECT chunk_index, bytes, sha256 FROM drive_upload_chunks WHERE upload_id = ? ORDER BY chunk_index', [uploadId]))
            .map(row => ({ index: num(row.chunk_index), bytes: num(row.bytes), sha256: row.sha256 }));
    }
    async function putChunk(upload, index, buffer, claimedHash) {
        if (upload.status !== 'active') throw new DriveError(409, 'uploadClosed');
        if (!Number.isSafeInteger(index) || index < 0 || index >= upload.chunkCount) throw new DriveError(400, 'invalidRequest');
        const expected = index < upload.chunkCount - 1 ? upload.chunkSize : upload.size - upload.chunkSize * (upload.chunkCount - 1);
        if (buffer.length !== expected) throw new DriveError(400, 'invalidChunkSize', { expected });
        const actual = sha256(buffer);
        if (claimedHash && claimedHash !== actual) throw new DriveError(422, 'checksumMismatch');
        const blob = blobRow((await db.all('SELECT * FROM drive_blobs WHERE id = ?', [upload.blobId]))[0]);
        if (!blob) throw new DriveError(409, 'uploadClosed');
        await objects.put(`b/${blob.id}/${index}`, crypto.encryptChunk(blobKey(blob), blob.id, index, buffer));
        const t = now();
        await db.run(db.upsert('drive_upload_chunks', ['upload_id', 'chunk_index', 'bytes', 'sha256'], ['upload_id', 'chunk_index'], 'bytes = EXCLUDED_bytes, sha256 = EXCLUDED_sha256'), [upload.id, index, buffer.length, actual]);
        await db.run('UPDATE drive_uploads SET updated_at = ?, expires_at = ? WHERE id = ?', [t, t + UPLOAD_TTL, upload.id]);
        return actual;
    }
    async function completeUpload(actorId, upload, claimedHash, grants, baseVersion, newItemId) {
        actorId = String(actorId);
        // A repeated "complete" (the first response was lost) returns the saved file instead of an error.
        if (upload.status === 'completed' && upload.itemId) {
            const saved = await getItem(upload.itemId, actorId);
            if (saved) return { item: saved, duplicates: [], contentHash: saved.contentHash, repeated: true };
        }
        if (upload.status !== 'active') throw new DriveError(409, 'uploadClosed');
        const chunks = await receivedChunks(upload.id);
        const missing = [];
        for (let index = 0, at = 0; index < upload.chunkCount; index++) {
            if (chunks[at]?.index === index) at++;
            else missing.push(index);
        }
        if (missing.length) throw new DriveError(409, 'incomplete', { missing });
        if (chunks.reduce((sum, chunk) => sum + chunk.bytes, 0) !== upload.size) throw new DriveError(409, 'sizeMismatch');
        const hash = compositeHash(chunks.map(chunk => chunk.sha256));
        if (claimedHash && claimedHash !== hash) throw new DriveError(422, 'checksumMismatch');
        const blob = blobRow((await db.all('SELECT * FROM drive_blobs WHERE id = ?', [upload.blobId]))[0]);
        const t = now();
        let itemId = upload.itemId, oldThumb = null;
        const versionId = newId();
        const meta = accountMeta(upload);
        const target = await getItem(itemId || upload.parentId);
        await db.tx(async q => {
            if (target) await encryption.lockPaths(q, target.path);
            if (newItemId && await getItem(newItemId, null, q)) throw new DriveError(409, 'versionChanged');
            const { changes } = await q.run("UPDATE drive_uploads SET status = 'completed', updated_at = ? WHERE id = ? AND status = 'active'", [t, upload.id]);
            if (!changes) throw new DriveError(409, 'uploadClosed');
            await q.run("UPDATE drive_blobs SET status = 'ready', refs = 1, content_hash = ? WHERE id = ?", [hash, blob.id]);
            await commitReserved(q, blob.ownerId, upload.size);
            const mime = upload.locked ? 'application/octet-stream' : Types.mimeOf(upload.name, upload.mime);
            if (itemId) {
                const item = await getItem(itemId, null, q);
                if (!item || item.trashedAt) throw new DriveError(404, 'notFound');
                if (item.path !== target?.path) throw new DriveError(409, 'encryptionAccessChanged');
                if (!atLeast(await roleFor(item, actorId, { q }), 'editor')) throw new DriveError(403, 'noPermission');
                if (baseVersion && item.currentVersionId !== baseVersion) throw new DriveError(409, 'versionChanged');
                if (item.locked !== upload.locked || (meta && !accountMeta(item))) throw new DriveError(409, 'encryptionAccessChanged');
                if (meta) await encryption.saveAccess(q, meta.keyId, await encryption.audience(item.path, item.ownerId, q), grants);
                oldThumb = item.thumbId;
                await q.run('UPDATE drive_items SET current_version_id = ?, size = ?, content_hash = ?, mime = ?, thumb_id = NULL, locked = ?, lock_meta = ?, modified_at = ?, modified_by = ?, source_modified = COALESCE(?, source_modified), version = version + 1 WHERE id = ?',
                    [versionId, upload.size, hash, item.locked ? item.mime : mime, upload.locked ? 1 : 0, upload.lockMeta, t, actorId, upload.sourceModified, itemId]);
                await activity(q, itemId, item.ownerId, actorId, 'version', { name: item.name, size: upload.size });
            } else {
                const parent = await getItem(upload.parentId, null, q);
                if (!parent || parent.trashedAt) throw new DriveError(404, 'notFound');
                if (parent.path !== target?.path) throw new DriveError(409, 'encryptionAccessChanged');
                if (!atLeast(await roleFor(parent, actorId, { q }), 'editor')) throw new DriveError(403, 'noPermission');
                if (meta) await encryption.saveAccess(q, meta.keyId, await encryption.audience(parent.path, actorId, q), grants);
                itemId = newItemId || newId();
                await insertItem(q, {
                    id: itemId, owner_id: actorId, parent_id: parent.id, kind: 'file', name: upload.name, ext: Types.extOf(upload.name), mime,
                    category: Types.categoryOf(upload.name, upload.mime), size: upload.size, current_version_id: versionId, content_hash: hash,
                    path: parent.path + itemId + '/', depth: parent.depth + 1, locked: upload.locked ? 1 : 0, lock_meta: upload.lockMeta,
                    source_modified: upload.sourceModified, created_at: t, modified_at: t,
                });
                await activity(q, itemId, actorId, actorId, 'upload', { name: upload.name, size: upload.size });
                await q.run('UPDATE drive_uploads SET item_id = ? WHERE id = ?', [itemId, upload.id]);
            }
            await q.run('INSERT INTO drive_versions (id, item_id, blob_id, size, content_hash, mime, label, keep_forever, lock_meta, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?, NULL, 0, ?, ?, ?)',
                [versionId, itemId, blob.id, upload.size, hash, mime, upload.lockMeta, t, actorId]);
            await q.run('DELETE FROM drive_upload_chunks WHERE upload_id = ?', [upload.id]);
        });
        if (oldThumb) await objects.remove('t/' + oldThumb).catch(() => {});
        const item = await getItem(itemId, actorId);
        const duplicates = upload.locked || meta || upload.size === 0 ? [] : (await db.all(
            'SELECT id, name, parent_id FROM drive_items WHERE owner_id = ? AND content_hash = ? AND size = ? AND id <> ? AND trashed_at IS NULL AND locked = 0 AND kind = ?',
            [item.ownerId, hash, upload.size, itemId, 'file'])).map(row => ({ id: row.id, name: row.name, parentId: row.parent_id }));
        return { item, duplicates, contentHash: hash };
    }
    async function cancelUpload(upload) {
        const blob = blobRow((await db.all('SELECT * FROM drive_blobs WHERE id = ?', [upload.blobId]))[0]);
        const done = await db.tx(async q => {
            const { changes } = await q.run("UPDATE drive_uploads SET status = 'cancelled', updated_at = ? WHERE id = ? AND status = 'active'", [now(), upload.id]);
            if (!changes) return false;
            if (blob) {
                await release(q, blob.ownerId, upload.reserved);
                await q.run("DELETE FROM drive_blobs WHERE id = ? AND status = 'uploading'", [blob.id]);
            }
            await q.run('DELETE FROM drive_upload_chunks WHERE upload_id = ?', [upload.id]);
            return true;
        });
        if (done) await objects.removePrefix('b/' + upload.blobId);
        return done;
    }
    async function expiredUploads(limit = 200) {
        return (await db.all("SELECT * FROM drive_uploads WHERE status = 'active' AND expires_at < ? ORDER BY expires_at LIMIT ?", [now(), limit])).map(uploadRow);
    }

    /* ---------------------------------------------------------------- content */
    async function getVersion(id) {
        if (typeof id !== 'string') return null;
        return versionRow((await db.all('SELECT * FROM drive_versions WHERE id = ?', [id]))[0]);
    }
    async function getBlob(id) {
        return blobRow((await db.all('SELECT * FROM drive_blobs WHERE id = ?', [id]))[0]);
    }
    // Yields decrypted bytes [start, end] one stored chunk at a time (HTTP range requests and streaming).
    async function* readBlob(blob, start = 0, end = blob.size - 1) {
        if (blob.size === 0 || end < start) return;
        const key = blobKey(blob);
        const first = Math.floor(start / blob.chunkSize), last = Math.min(blob.chunkCount - 1, Math.floor(end / blob.chunkSize));
        for (let index = first; index <= last; index++) {
            const sealed = await objects.get(`b/${blob.id}/${index}`);
            if (!sealed) throw new DriveError(500, 'missingChunk');
            const plain = crypto.decryptChunk(key, blob.id, index, sealed);
            const offset = index * blob.chunkSize;
            yield plain.subarray(Math.max(0, start - offset), Math.min(plain.length, end - offset + 1));
        }
    }
    async function* readPublicBlob(blob, meta, key, start, end) {
        const first = Math.floor(start / meta.chunkPlain), last = Math.floor(end / meta.chunkPlain);
        let index = first;
        for await (const chunk of readBlob(blob, first * blob.chunkSize, Math.min(blob.size - 1, (last + 1) * blob.chunkSize - 1))) {
            const bytes = decryptChunk(key, meta.keyId, index, chunk);
            const offset = index * meta.chunkPlain;
            yield bytes.subarray(Math.max(0, start - offset), Math.min(bytes.length, end - offset + 1));
            index++;
        }
    }
    async function putThumbnail(item, buffer) {
        const id = newId();
        const key = crypto.newBlobKey();
        await objects.put('t/' + id, Buffer.concat([Buffer.from(crypto.wrapBlobKey(id, key) + '\n'), crypto.encryptChunk(key, id, 0, buffer)]));
        const { changes } = await db.run('UPDATE drive_items SET thumb_id = ? WHERE id = ? AND current_version_id = ?', [id, item.id, item.currentVersionId]);
        if (!changes) { await objects.remove('t/' + id); return null; }
        if (item.thumbId) await objects.remove('t/' + item.thumbId).catch(() => {});
        return id;
    }
    async function getThumbnail(thumbId) {
        const data = await objects.get('t/' + thumbId);
        if (!data) return null;
        const split = data.indexOf(10);
        const key = crypto.unwrapBlobKey(thumbId, data.subarray(0, split).toString());
        return crypto.decryptChunk(key, thumbId, 0, data.subarray(split + 1));
    }

    /* ---------------------------------------------------------------- versions */
    async function listVersions(itemId) {
        return (await db.all('SELECT * FROM drive_versions WHERE item_id = ? ORDER BY created_at DESC, id', [itemId])).map(versionRow);
    }
    async function updateVersion(version, { label, keepForever }) {
        const sets = [], params = [];
        if (label !== undefined) { sets.push('label = ?'); params.push(label || null); }
        if (keepForever !== undefined) { sets.push('keep_forever = ?'); params.push(keepForever ? 1 : 0); }
        if (sets.length) await db.run(`UPDATE drive_versions SET ${sets.join(', ')} WHERE id = ?`, [...params, version.id]);
        return getVersion(version.id);
    }
    async function restoreVersion(actorId, item, version, grants) {
        await db.tx(async q => {
            await encryption.lockPaths(q, item.path);
            if ((await getItem(item.id, null, q))?.path !== item.path) throw new DriveError(409, 'encryptionAccessChanged');
            const meta = accountMeta(version);
            if (meta) await encryption.saveAccess(q, meta.keyId, await encryption.audience(item.path, item.ownerId, q), grants);
            await q.run('UPDATE drive_items SET current_version_id = ?, size = ?, content_hash = ?, mime = ?, lock_meta = ?, thumb_id = NULL, modified_at = ?, modified_by = ?, version = version + 1 WHERE id = ?',
                [version.id, version.size, version.contentHash, item.locked ? item.mime : version.mime, version.lockMeta, now(), String(actorId), item.id]);
            await activity(q, item.id, item.ownerId, String(actorId), 'restoreVersion', { name: item.name, label: version.label || null, at: version.createdAt });
        });
        if (item.thumbId) await objects.remove('t/' + item.thumbId).catch(() => {});
        return getItem(item.id, actorId);
    }
    async function deleteVersion(actorId, item, version) {
        if (version.id === item.currentVersionId) throw new DriveError(409, 'currentVersion');
        await db.tx(async q => {
            await q.run('DELETE FROM drive_versions WHERE id = ?', [version.id]);
            await q.run('UPDATE drive_blobs SET refs = CASE WHEN refs > 0 THEN refs - 1 ELSE 0 END WHERE id = ?', [version.blobId]);
            await uncharge(q, item.ownerId, version.size);
            await activity(q, item.id, item.ownerId, String(actorId), 'deleteVersion', { name: item.name, at: version.createdAt });
        });
        await collectBlobs([version.blobId]);
    }

    /* ---------------------------------------------------------------- sharing */
    async function listPermissions(itemId) {
        return (await db.all('SELECT account_id, role, granted_by, created_at FROM drive_permissions WHERE item_id = ? ORDER BY created_at', [itemId]))
            .map(row => ({ accountId: String(row.account_id), role: row.role, grantedBy: String(row.granted_by), createdAt: num(row.created_at) }));
    }
    // Permissions on folders above the item (shown as "Inherited from …").
    async function inheritedPermissions(item) {
        const ids = item.path.split('/').filter(Boolean).slice(0, -1);
        if (!ids.length) return [];
        const rows = await db.all(`SELECT p.item_id, p.account_id, p.role, i.name FROM drive_permissions p JOIN drive_items i ON i.id = p.item_id WHERE p.item_id IN (${ph(ids)})`, ids);
        return rows.map(row => ({ accountId: String(row.account_id), role: row.role, fromId: row.item_id, fromName: row.name }));
    }
    async function refreshShared(itemId, q = db) {
        await q.run("UPDATE drive_items SET shared = CASE WHEN EXISTS (SELECT 1 FROM drive_permissions p WHERE p.item_id = ?) OR EXISTS (SELECT 1 FROM drive_links l WHERE l.item_id = ? AND l.revoked_at IS NULL AND (l.expires_at IS NULL OR l.expires_at > ?)) THEN 1 ELSE 0 END WHERE id = ?", [itemId, itemId, now(), itemId]);
    }
    async function setPermission(actorId, item, accountId, role, grants) {
        await db.tx(async q => {
            await encryption.lockPaths(q, item.path);
            const current = await getItem(item.id, null, q);
            if (current?.path !== item.path || current.trashedAt) throw new DriveError(409, 'encryptionAccessChanged');
            if (!atLeast(await roleFor(current, actorId, { q }), 'editor')) throw new DriveError(403, 'noPermission');
            await encryption.saveScopeAccess(q, current, { accounts: [String(accountId)], links: [] }, grants);
            await q.run(q.upsert('drive_permissions', ['item_id', 'account_id', 'role', 'granted_by', 'created_at'], ['item_id', 'account_id'], 'role = EXCLUDED_role'), [item.id, String(accountId), role, String(actorId), now()]);
            await refreshShared(item.id, q);
            await activity(q, item.id, item.ownerId, String(actorId), 'share', { accountId: String(accountId), role });
        });
        await audit(actorId, 'permissionSet', item.id, `${accountId}:${role}`);
    }
    async function removePermission(actorId, item, accountId) {
        const removed = await db.tx(async q => {
            await encryption.lockPaths(q, item.path);
            const { changes } = await q.run('DELETE FROM drive_permissions WHERE item_id = ? AND account_id = ?', [item.id, String(accountId)]);
            await refreshShared(item.id, q);
            if (changes) await activity(q, item.id, item.ownerId, String(actorId), 'unshare', { accountId: String(accountId) });
            return changes > 0;
        });
        if (removed) await audit(actorId, 'permissionRemoved', item.id, String(accountId));
        return removed;
    }
    async function getPermission(itemId, accountId) {
        const [row] = await db.all('SELECT role FROM drive_permissions WHERE item_id = ? AND account_id = ?', [itemId, String(accountId)]);
        return row?.role || null;
    }
    // Ownership moves to someone who already has editor access. Its storage moves to their quota.
    async function transferOwnership(actorId, item, newOwnerId) {
        newOwnerId = String(newOwnerId);
        const oldOwner = item.ownerId;
        const rows = (await db.all("SELECT id, kind FROM drive_items WHERE id = ?", [item.id]));
        if (!rows.length) throw new DriveError(404, 'notFound');
        const [sum] = await db.all('SELECT COALESCE(SUM(size), 0) AS bytes FROM drive_versions WHERE item_id = ?', [item.id]);
        const bytes = num(sum.bytes);
        await ensureAccount(newOwnerId);
        await db.tx(async q => {
            if (!(await charge(q, newOwnerId, bytes))) throw new DriveError(413, 'recipientStorageFull');
            await uncharge(q, oldOwner, bytes);
            await q.run('UPDATE drive_items SET owner_id = ?, version = version + 1 WHERE id = ?', [newOwnerId, item.id]);
            await q.run('DELETE FROM drive_permissions WHERE item_id = ? AND account_id = ?', [item.id, newOwnerId]);
            await q.run(q.upsert('drive_permissions', ['item_id', 'account_id', 'role', 'granted_by', 'created_at'], ['item_id', 'account_id'], 'role = EXCLUDED_role'), [item.id, oldOwner, 'editor', newOwnerId, now()]);
            await q.run('UPDATE drive_blobs SET owner_id = ? WHERE id IN (SELECT blob_id FROM drive_versions WHERE item_id = ?)', [newOwnerId, item.id]);
            await refreshShared(item.id, q);
            await activity(q, item.id, newOwnerId, String(actorId), 'transfer', { from: oldOwner, to: newOwnerId });
        });
        await audit(actorId, 'ownershipTransferred', item.id, `${oldOwner}->${newOwnerId}`);
        return getItem(item.id, actorId);
    }
    async function createLink(actorId, item, { role = 'viewer', password = null, expiresAt = null, allowDownload = true, grants }) {
        const id = newId();
        const token = crypto.newToken();
        const passwordHash = password ? await crypto.hashPassword(password) : null;
        await db.tx(async q => {
            await encryption.lockPaths(q, item.path);
            const current = await getItem(item.id, null, q);
            if (current?.path !== item.path || current.trashedAt) throw new DriveError(409, 'encryptionAccessChanged');
            if (!atLeast(await roleFor(current, actorId, { q }), 'editor')) throw new DriveError(403, 'noPermission');
            await q.run('INSERT INTO drive_links (id, item_id, token_hash, token_sealed, role, password_hash, expires_at, allow_download, created_by, created_at, revoked_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)',
                [id, item.id, crypto.tokenHash(token), crypto.sealToken(id, token), role, passwordHash, expiresAt, allowDownload ? 1 : 0, String(actorId), now()]);
            await encryption.saveScopeAccess(q, current, { accounts: [], links: [id] }, grants);
            await refreshShared(item.id, q);
            await activity(q, item.id, item.ownerId, String(actorId), 'linkCreated', { role });
        });
        await audit(actorId, 'linkCreated', item.id, `${role}${password ? ' password' : ''}${expiresAt ? ' expires' : ''}`);
        return { link: await getLink(id), token };
    }
    async function getLink(id) {
        if (typeof id !== 'string') return null;
        return linkRow((await db.all('SELECT * FROM drive_links WHERE id = ?', [id]))[0]);
    }
    async function listLinks(itemId) {
        return (await db.all('SELECT * FROM drive_links WHERE item_id = ? AND revoked_at IS NULL ORDER BY created_at', [itemId])).map(linkRow);
    }
    async function linkByToken(token) {
        if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
        return linkRow((await db.all('SELECT * FROM drive_links WHERE token_hash = ?', [crypto.tokenHash(token)]))[0]);
    }
    async function updateLink(actorId, link, changes) {
        const sets = [], params = [];
        if (changes.role !== undefined) { sets.push('role = ?'); params.push(changes.role); }
        if (changes.expiresAt !== undefined) { sets.push('expires_at = ?'); params.push(changes.expiresAt); }
        if (changes.allowDownload !== undefined) { sets.push('allow_download = ?'); params.push(changes.allowDownload ? 1 : 0); }
        if (changes.password !== undefined) { sets.push('password_hash = ?'); params.push(changes.password ? await crypto.hashPassword(changes.password) : null); }
        if (sets.length) await db.run(`UPDATE drive_links SET ${sets.join(', ')} WHERE id = ?`, [...params, link.id]);
        await refreshShared(link.itemId);
        await audit(actorId, 'linkUpdated', link.itemId, Object.keys(changes).join(','));
        return getLink(link.id);
    }
    async function revokeLink(actorId, link) {
        const item = await getItem(link.itemId);
        await db.tx(async q => {
            if (item) await encryption.lockPaths(q, item.path);
            await q.run('UPDATE drive_links SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL', [now(), link.id]);
            await q.run('DELETE FROM drive_public_keys WHERE link_id = ?', [link.id]);
            await refreshShared(link.itemId, q);
        });
        if (item) await activity(db, item.id, item.ownerId, String(actorId), 'linkRevoked');
        await audit(actorId, 'linkRevoked', link.itemId, link.id);
    }

    /* ---------------------------------------------------------------- comments, activity, views */
    async function listComments(itemId) {
        return (await db.all('SELECT * FROM drive_comments WHERE item_id = ? ORDER BY created_at, id', [itemId])).map(row => ({
            id: row.id, itemId: row.item_id, parentId: row.parent_id, authorId: String(row.author_id), body: row.deleted_at ? '' : row.body,
            resolved: Boolean(Number(row.resolved)), createdAt: num(row.created_at), editedAt: num(row.edited_at), deleted: Boolean(row.deleted_at),
        }));
    }
    async function getComment(id) {
        if (typeof id !== 'string') return null;
        const [row] = await db.all('SELECT * FROM drive_comments WHERE id = ?', [id]);
        return row && { id: row.id, itemId: row.item_id, parentId: row.parent_id, authorId: String(row.author_id), deleted: Boolean(row.deleted_at) };
    }
    async function addComment(actorId, item, body, parentId = null) {
        const id = newId();
        await db.tx(async q => {
            await q.run('INSERT INTO drive_comments (id, item_id, parent_id, author_id, body, resolved, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)', [id, item.id, parentId, String(actorId), body, now()]);
            await activity(q, item.id, item.ownerId, String(actorId), parentId ? 'reply' : 'comment', { name: item.name });
        });
        return id;
    }
    async function editComment(comment, changes) {
        if (changes.body !== undefined) await db.run('UPDATE drive_comments SET body = ?, edited_at = ? WHERE id = ?', [changes.body, now(), comment.id]);
        if (changes.resolved !== undefined) await db.run('UPDATE drive_comments SET resolved = ? WHERE id = ?', [changes.resolved ? 1 : 0, comment.id]);
    }
    async function deleteComment(comment) {
        await db.run("UPDATE drive_comments SET deleted_at = ?, body = '' WHERE id = ?", [now(), comment.id]);
    }
    async function listActivity(itemIds, { before = null, limit = 50 } = {}) {
        const ids = [...new Set(itemIds)];
        if (!ids.length) return [];
        const rows = await db.all(`SELECT * FROM drive_activity WHERE item_id IN (${ph(ids)})${before ? ' AND created_at < ?' : ''} ORDER BY created_at DESC, id LIMIT ?`, [...ids, ...(before ? [before] : []), limit]);
        return rows.map(row => ({ id: row.id, itemId: row.item_id, actorId: String(row.actor_id), action: row.action, detail: safeJson(row.detail), createdAt: num(row.created_at) }));
    }
    async function recordView(accountId, itemId) {
        await db.run(db.upsert('drive_views', ['account_id', 'item_id', 'viewed_at', 'open_count'], ['account_id', 'item_id'], 'viewed_at = EXCLUDED_viewed_at, open_count = open_count + 1'), [String(accountId), itemId, now(), 1]);
    }

    /* ---------------------------------------------------------------- views (sections) */
    // SQL condition: the viewer owns the item or has a permission on it or a folder above it.
    const accessSql = q => `(i.owner_id = ? OR EXISTS (SELECT 1 FROM drive_permissions p JOIN drive_items a ON a.id = p.item_id WHERE p.account_id = ? AND a.trashed_at IS NULL AND i.path LIKE ${q.concat("REPLACE(REPLACE(REPLACE(a.path, '!', '!!'), '%', '!%'), '_', '!_')", "'%'")} ESCAPE '!'))`;
    const visible = "i.trashed_at IS NULL AND i.space = 'drive'";

    function listStarred(viewerId, options) {
        return pageQuery({ ...options, viewerId, join: '', where: `s.item_id IS NOT NULL AND ${visible} AND ${accessSql(db)}`, params: [String(viewerId), String(viewerId)] });
    }
    function listSharedWithMe(viewerId, options) {
        return pageQuery({ ...options, sort: options.sort || 'modified', dir: options.dir || 'desc', viewerId, where: `${visible} AND i.owner_id <> ? AND EXISTS (SELECT 1 FROM drive_permissions p WHERE p.item_id = i.id AND p.account_id = ?)`, params: [String(viewerId), String(viewerId)] });
    }
    function listSharedByMe(viewerId, options) {
        return pageQuery({ ...options, sort: options.sort || 'modified', dir: options.dir || 'desc', viewerId, where: `${visible} AND i.owner_id = ? AND i.shared = 1`, params: [String(viewerId)] });
    }
    function listLocked(viewerId, options) {
        return pageQuery({ ...options, viewerId, where: `${visible} AND i.owner_id = ? AND i.locked = 1`, params: [String(viewerId)] });
    }
    async function listRecent(viewerId, { limit = 50, before = null } = {}) {
        viewerId = String(viewerId);
        const rows = await db.all(
            `SELECT i.*, (s.item_id IS NOT NULL) AS starred, ${db.greatest('COALESCE(v.viewed_at, 0)', `CASE WHEN i.modified_by = ? THEN i.modified_at ELSE 0 END`)} AS recent_at FROM drive_items i ` +
            'LEFT JOIN drive_stars s ON s.item_id = i.id AND s.account_id = ? LEFT JOIN drive_views v ON v.item_id = i.id AND v.account_id = ? ' +
            `WHERE ${visible} AND i.kind <> 'folder' AND (v.account_id IS NOT NULL OR i.modified_by = ?) AND ${accessSql(db)}` +
            (before ? ` AND ${db.greatest('COALESCE(v.viewed_at, 0)', 'CASE WHEN i.modified_by = ? THEN i.modified_at ELSE 0 END')} < ?` : '') +
            ' ORDER BY recent_at DESC, i.id LIMIT ?',
            [viewerId, viewerId, viewerId, viewerId, viewerId, viewerId, ...(before ? [viewerId, before] : []), limit + 1]);
        const items = rows.slice(0, limit).map(itemRow);
        return { items, cursor: rows.length > limit ? String(items[items.length - 1].viewedAt) : null };
    }

    // Search across everything the viewer can open. Names, descriptions, tags, types, owners, dates, sizes,
    // shared and starred status, and folder location. File contents aren't indexed: Munetios doesn't read files.
    function search(viewerId, filters, options) {
        viewerId = String(viewerId);
        const where = [visible, accessSql(db)];
        const params = [viewerId, viewerId];
        if (filters.q) {
            where.push("(i.name LIKE ? ESCAPE '!' OR i.description LIKE ? ESCAPE '!' OR EXISTS (SELECT 1 FROM drive_tags t WHERE t.item_id = i.id AND t.tag LIKE ? ESCAPE '!'))");
            params.push(likeAny(filters.q), likeAny(filters.q), likeAny(filters.q));
        }
        if (filters.categories?.length) { where.push(`i.category IN (${ph(filters.categories)})`); params.push(...filters.categories); }
        if (filters.ext) { where.push('i.ext = ?'); params.push(filters.ext); }
        if (filters.kind) { where.push('i.kind = ?'); params.push(filters.kind); }
        if (filters.owner === 'me') { where.push('i.owner_id = ?'); params.push(viewerId); }
        else if (filters.owner === 'others') { where.push('i.owner_id <> ?'); params.push(viewerId); }
        else if (filters.ownerId) { where.push('i.owner_id = ?'); params.push(filters.ownerId); }
        if (filters.modifiedAfter) { where.push('i.modified_at >= ?'); params.push(filters.modifiedAfter); }
        if (filters.modifiedBefore) { where.push('i.modified_at < ?'); params.push(filters.modifiedBefore); }
        if (filters.createdAfter) { where.push('i.created_at >= ?'); params.push(filters.createdAfter); }
        if (filters.createdBefore) { where.push('i.created_at < ?'); params.push(filters.createdBefore); }
        if (filters.minSize !== undefined) { where.push('i.size >= ?'); params.push(filters.minSize); }
        if (filters.maxSize !== undefined) { where.push('i.size <= ?'); params.push(filters.maxSize); }
        if (filters.shared) where.push('i.shared = 1');
        if (filters.starred) where.push('s.item_id IS NOT NULL');
        if (filters.locked) where.push('i.locked = 1');
        if (filters.connector) where.push("i.locked = 0 AND i.kind <> 'shortcut'");
        if (filters.tag) { where.push('EXISTS (SELECT 1 FROM drive_tags t WHERE t.item_id = i.id AND t.tag = ?)'); params.push(filters.tag); }
        if (filters.folder) { where.push("i.path LIKE ? ESCAPE '!' AND i.id <> ?"); params.push(likePrefix(filters.folder.path), filters.folder.id); }
        return pageQuery({ ...options, viewerId, where: where.join(' AND '), params });
    }

    async function home(viewerId) {
        viewerId = String(viewerId);
        const access = accessSql(db);
        const base = 'SELECT i.*, (s.item_id IS NOT NULL) AS starred FROM drive_items i LEFT JOIN drive_stars s ON s.item_id = i.id AND s.account_id = ? ';
        const opened = (await db.all(`${base.replace('AS starred', 'AS starred, v.viewed_at, v.open_count')}JOIN drive_views v ON v.item_id = i.id AND v.account_id = ? WHERE ${visible} AND i.kind <> 'folder' AND ${access} ORDER BY v.viewed_at DESC LIMIT 60`, [viewerId, viewerId, viewerId, viewerId]))
            .map(row => ({ ...itemRow(row), openCount: num(row.open_count) }));
        const modified = (await db.all(`${base}WHERE ${visible} AND i.kind = 'file' AND ${access} ORDER BY i.modified_at DESC LIMIT 12`, [viewerId, viewerId, viewerId])).map(itemRow);
        const shared = (await db.all(`${base.replace('AS starred', 'AS starred, p.created_at AS viewed_at')}JOIN drive_permissions p ON p.item_id = i.id AND p.account_id = ? WHERE ${visible} AND i.owner_id <> ? ORDER BY p.created_at DESC LIMIT 12`, [viewerId, viewerId, viewerId])).map(itemRow);
        const uploads = (await db.all(`${base.replace('AS starred', 'AS starred, a.created_at AS viewed_at')}JOIN drive_activity a ON a.item_id = i.id WHERE a.actor_id = ? AND a.action IN ('upload', 'version') AND a.created_at > ? AND ${visible} ORDER BY a.created_at DESC LIMIT 12`, [viewerId, viewerId, now() - 14 * DAY])).map(itemRow);
        // Suggestions come from this account's own opens: frequency weighted by how recent they were.
        const t = now();
        const suggested = opened.filter(item => t - item.viewedAt < 30 * DAY)
            .map(item => ({ item, score: item.openCount / (1 + (t - item.viewedAt) / DAY) }))
            .sort((a, b) => b.score - a.score).slice(0, 8).map(entry => entry.item);
        const folderCounts = new Map();
        for (const item of [...opened, ...modified, ...uploads]) if (item.parentId) folderCounts.set(item.parentId, (folderCounts.get(item.parentId) || 0) + 1);
        const folders = (await getItems([...folderCounts.keys()], viewerId)).filter(folder => folder.space === 'drive' && !folder.trashedAt)
            .sort((a, b) => folderCounts.get(b.id) - folderCounts.get(a.id)).slice(0, 8);
        const continueWorking = opened.filter(item => ['document', 'spreadsheet', 'presentation', 'text', 'code', 'pdf'].includes(item.category)).slice(0, 6);
        return { suggested, recentOpened: opened.slice(0, 12), recentModified: modified, suggestedFolders: folders, shared, uploads, continueWorking, usage: await usage(viewerId) };
    }

    async function storage(viewerId, { offset = 0, limit = 50 } = {}) {
        viewerId = String(viewerId);
        const groups = Object.fromEntries(['documents', 'images', 'videos', 'audio', 'archives', 'other'].map(key => [key, { bytes: 0, count: 0 }]));
        for (const row of await db.all("SELECT category, COALESCE(SUM(size), 0) AS bytes, COUNT(*) AS n FROM drive_items WHERE owner_id = ? AND kind = 'file' AND trashed_at IS NULL GROUP BY category", [viewerId])) {
            const group = groups[Types.STORAGE_GROUP[row.category] || 'other'];
            group.bytes += num(row.bytes); group.count += num(row.n);
        }
        const [trashRow] = await db.all('SELECT COALESCE(SUM(v.size), 0) AS bytes, COUNT(DISTINCT i.id) AS n FROM drive_versions v JOIN drive_items i ON i.id = v.item_id WHERE i.owner_id = ? AND i.trashed_at IS NOT NULL', [viewerId]);
        const [versionRow2] = await db.all('SELECT COALESCE(SUM(v.size), 0) AS bytes, COUNT(*) AS n FROM drive_versions v JOIN drive_items i ON i.id = v.item_id WHERE i.owner_id = ? AND i.trashed_at IS NULL AND v.id <> i.current_version_id', [viewerId]);
        const largest = (await db.all("SELECT i.*, (s.item_id IS NOT NULL) AS starred FROM drive_items i LEFT JOIN drive_stars s ON s.item_id = i.id AND s.account_id = ? WHERE i.owner_id = ? AND i.kind = 'file' AND i.trashed_at IS NULL ORDER BY i.size DESC, i.id LIMIT ? OFFSET ?", [viewerId, viewerId, limit + 1, offset])).map(itemRow);
        return {
            usage: await usage(viewerId), groups,
            trash: { bytes: num(trashRow.bytes), count: num(trashRow.n) },
            versions: { bytes: num(versionRow2.bytes), count: num(versionRow2.n) },
            largest: largest.slice(0, limit), more: largest.length > limit,
        };
    }

    /* ---------------------------------------------------------------- preferences, notifications, vault, devices, audit */
    async function getPreferences(accountId) {
        const [row] = await db.all('SELECT data, version FROM drive_preferences WHERE account_id = ?', [String(accountId)]);
        return row ? { data: safeJson(row.data) || {}, version: num(row.version) } : { data: {}, version: 0 };
    }
    async function putPreferences(accountId, data, baseVersion) {
        accountId = String(accountId);
        const json = JSON.stringify(data);
        if (baseVersion === 0) {
            const { changes } = await db.run(`${db.insertIgnore} INTO drive_preferences (account_id, data, version, updated_at) VALUES (?, ?, 1, ?)`, [accountId, json, now()]);
            if (changes) return { data, version: 1 };
        } else {
            const { changes } = await db.run('UPDATE drive_preferences SET data = ?, version = version + 1, updated_at = ? WHERE account_id = ? AND version = ?', [json, now(), accountId, baseVersion]);
            if (changes) return { data, version: baseVersion + 1 };
        }
        throw new DriveError(409, 'preferencesConflict', { server: await getPreferences(accountId) });
    }
    async function notify(accountId, actorId, kind, itemId, detail = null) {
        if (String(accountId) === String(actorId)) return;
        await db.run('INSERT INTO drive_notifications (id, account_id, actor_id, kind, item_id, detail, created_at, read_at) VALUES (?, ?, ?, ?, ?, ?, ?, NULL)',
            [newId(), String(accountId), String(actorId), kind, itemId, detail ? JSON.stringify(detail).slice(0, 1000) : null, now()]);
    }
    async function listNotifications(accountId, limit = 50) {
        return (await db.all('SELECT * FROM drive_notifications WHERE account_id = ? ORDER BY created_at DESC LIMIT ?', [String(accountId), limit]))
            .map(row => ({ id: row.id, actorId: String(row.actor_id), kind: row.kind, itemId: row.item_id, detail: safeJson(row.detail), createdAt: num(row.created_at), read: Boolean(row.read_at) }));
    }
    async function markNotificationsRead(accountId) {
        await db.run('UPDATE drive_notifications SET read_at = ? WHERE account_id = ? AND read_at IS NULL', [now(), String(accountId)]);
    }
    async function getVault(accountId) {
        const [row] = await db.all('SELECT salt, iterations, wrapped_key, version FROM drive_vaults WHERE account_id = ?', [String(accountId)]);
        return row ? { salt: row.salt, iterations: num(row.iterations), wrappedKey: row.wrapped_key, version: num(row.version) } : null;
    }
    async function putVault(accountId, vault, baseVersion) {
        accountId = String(accountId);
        if (!baseVersion) {
            const { changes } = await db.run(`${db.insertIgnore} INTO drive_vaults (account_id, salt, iterations, wrapped_key, version, updated_at) VALUES (?, ?, ?, ?, 1, ?)`, [accountId, vault.salt, vault.iterations, vault.wrappedKey, now()]);
            if (!changes) throw new DriveError(409, 'conflict');
        } else {
            const { changes } = await db.run('UPDATE drive_vaults SET salt = ?, iterations = ?, wrapped_key = ?, version = version + 1, updated_at = ? WHERE account_id = ? AND version = ?', [vault.salt, vault.iterations, vault.wrappedKey, now(), accountId, baseVersion]);
            if (!changes) throw new DriveError(409, 'conflict');
        }
        await audit(accountId, baseVersion ? 'vaultPassphraseChanged' : 'vaultCreated', null, null);
        return getVault(accountId);
    }
    async function listDevices(accountId) {
        return (await db.all('SELECT d.*, i.name AS root_name FROM drive_devices d JOIN drive_items i ON i.id = d.root_id WHERE d.owner_id = ? AND i.trashed_at IS NULL ORDER BY d.created_at', [String(accountId)]))
            .map(row => ({ id: row.id, name: row.name, rootId: row.root_id, createdAt: num(row.created_at), lastSyncAt: num(row.last_sync_at) }));
    }
    async function createDevice(accountId, name) {
        accountId = String(accountId);
        const id = newId(), rootId = newId(), t = now();
        await db.tx(async q => {
            await insertItem(q, { id: rootId, owner_id: accountId, parent_id: null, space: 'computer', kind: 'folder', name, path: `/${rootId}/`, depth: 0 });
            await q.run('INSERT INTO drive_devices (id, owner_id, name, root_id, created_at, last_sync_at) VALUES (?, ?, ?, ?, ?, NULL)', [id, accountId, name, rootId, t]);
        });
        return (await listDevices(accountId)).find(device => device.id === id);
    }
    async function getDevice(accountId, id) {
        return (await listDevices(accountId)).find(device => device.id === id) || null;
    }
    async function updateDevice(accountId, device, { name, synced }) {
        if (name) {
            await db.run('UPDATE drive_devices SET name = ? WHERE id = ? AND owner_id = ?', [name, device.id, String(accountId)]);
            await db.run('UPDATE drive_items SET name = ?, version = version + 1 WHERE id = ?', [name, device.rootId]);
        }
        if (synced) await db.run('UPDATE drive_devices SET last_sync_at = ? WHERE id = ? AND owner_id = ?', [now(), device.id, String(accountId)]);
        return getDevice(accountId, device.id);
    }
    async function deleteDevice(actorId, device) {
        const root = await getItem(device.rootId);
        if (root) await deleteForever(actorId, root);
        await db.run('DELETE FROM drive_devices WHERE id = ?', [device.id]);
    }
    async function audit(accountId, action, itemId = null, detail = null) {
        try {
            await db.run('INSERT INTO drive_audit (id, account_id, action, item_id, detail, created_at) VALUES (?, ?, ?, ?, ?, ?)', [newId(), accountId == null ? null : String(accountId), action, itemId, detail ? String(detail).slice(0, 400) : null, now()]);
        } catch { /* auditing never blocks the request */ }
    }
    async function accountsWithDrive(afterId = '', limit = 200) {
        return (await db.all('SELECT account_id FROM drive_quotas WHERE account_id > ? ORDER BY account_id LIMIT ?', [afterId, limit])).map(row => String(row.account_id));
    }

    return {
        db, objects, newId, ensureAccount, usage, reconcile, getItem, getItems, roleFor, atLeast, breadcrumbs, encryption, readPublicBlob,
        listChildren, conflicts, childNamed, createFolder, ensurePath, createShortcut, updateItem, setTags, tagsFor, allTags, setStar,
        move, copy, trash, restore, listTrash, deleteForever, expiredTrash,
        createUpload, getUpload, listActiveUploads, receivedChunks, putChunk, completeUpload, cancelUpload, expiredUploads,
        getVersion, getBlob, readBlob, putThumbnail, getThumbnail, listVersions, updateVersion, restoreVersion, deleteVersion,
        listPermissions, inheritedPermissions, setPermission, removePermission, getPermission, transferOwnership,
        createLink, getLink, listLinks, linkByToken, updateLink, revokeLink, refreshShared,
        listComments, getComment, addComment, editComment, deleteComment, listActivity, recordView,
        listStarred, listSharedWithMe, listSharedByMe, listLocked, listRecent, search, home, storage,
        getPreferences, putPreferences, notify, listNotifications, markNotificationsRead, getVault, putVault,
        listDevices, createDevice, getDevice, updateDevice, deleteDevice, audit, accountsWithDrive,
    };
}

function safeJson(text) {
    if (!text) return null;
    try { return JSON.parse(text); } catch { return null; }
}

module.exports = { createDriveStore, DriveError, RANK, newId };
