'use strict';

const { createDecipheriv, createPublicKey } = require('node:crypto');
const ID = /^[A-Za-z0-9_-]{22}$/;
const ACCOUNT = /^\d{1,20}$/;
const RSA_BOX = /^[A-Za-z0-9_-]{342}$/;
const RAW_KEY = /^[A-Za-z0-9_-]{43}$/;

function accountMeta(item) {
    if (!item?.lockMeta) return null;
    const meta = JSON.parse(item.lockMeta);
    return meta.v === 2 ? meta : null;
}
function identity(value) {
    try {
        const { publicKey, privateBox } = value;
        if (publicKey?.kty !== 'RSA' || publicKey.e !== 'AQAB' || !RSA_BOX.test(publicKey.n) ||
            !/^[0-9a-f]{24}$/.test(privateBox?.iv) || !/^[A-Za-z0-9+/=]{500,6000}$/.test(privateBox.ciphertext)) return null;
        const key = createPublicKey({ key: { kty: 'RSA', n: publicKey.n, e: publicKey.e }, format: 'jwk' });
        if (key.asymmetricKeyDetails.modulusLength !== 2048) return null;
        return { publicKey: JSON.stringify({ kty: 'RSA', n: publicKey.n, e: publicKey.e }),
            privateBox: JSON.stringify({ iv: privateBox.iv, ciphertext: privateBox.ciphertext }) };
    } catch { return null; }
}
function publicRaw(value) {
    return typeof value === 'string' && RAW_KEY.test(value) ? Buffer.from(value, 'base64url') : null;
}
function namedBox(value) { return typeof value === 'string' && RSA_BOX.test(value) ? value : null; }

function decryptChunk(key, keyId, index, chunk) {
    const decipher = createDecipheriv('aes-256-gcm', key, chunk.subarray(0, 12));
    decipher.setAAD(Buffer.from(`munetios-drive:file:${keyId}:${index}`));
    decipher.setAuthTag(chunk.subarray(-16));
    return Buffer.concat([decipher.update(chunk.subarray(12, -16)), decipher.final()]);
}

function createEncryptionStore(db, crypto, DriveError) {
    async function lockPaths(q, ...paths) {
        if (!q.forUpdate) return;
        const ids = [...new Set(paths.flatMap(path => path.split('/').filter(Boolean)))];
        if (ids.length) {
            await q.all(`SELECT id FROM drive_items WHERE id IN (${ids.map(() => '?').join(',')}) ORDER BY id${q.forUpdate}`, ids);
        }
    }
    async function getIdentity(accountId, q = db) {
        const [row] = await q.all('SELECT public_key, private_box FROM drive_encryption_identities WHERE account_id = ?', [accountId]);
        return row ? { publicKey: JSON.parse(row.public_key), privateBox: JSON.parse(row.private_box) } : null;
    }
    async function setIdentity(accountId, value) {
        await db.run(`${db.insertIgnore} INTO drive_encryption_identities (account_id, public_key, private_box) VALUES (?, ?, ?)`, [accountId, value.publicKey, value.privateBox]);
        return getIdentity(accountId);
    }
    async function getEnvelope(keyId, accountId, q = db) {
        const [row] = await q.all('SELECT envelope FROM drive_encryption_grants WHERE key_id = ? AND account_id = ?', [keyId, accountId]);
        return row?.envelope || null;
    }
    async function saveEnvelope(q, keyId, accountId, envelope) {
        await q.run(`${db.insertIgnore} INTO drive_encryption_grants (key_id, account_id, envelope) VALUES (?, ?, ?)`, [keyId, accountId, envelope]);
    }
    async function savePublicKey(q, linkId, keyId, key) {
        await q.run(`${db.insertIgnore} INTO drive_public_keys (link_id, key_id, sealed_key) VALUES (?, ?, ?)`,
            [linkId, keyId, crypto.wrapBlobKey(`drive-link:${linkId}:${keyId}`, key)]);
    }
    async function getPublicKey(linkId, keyId, q = db) {
        const [row] = await q.all('SELECT sealed_key FROM drive_public_keys WHERE link_id = ? AND key_id = ?', [linkId, keyId]);
        return row ? crypto.unwrapBlobKey(`drive-link:${linkId}:${keyId}`, row.sealed_key) : null;
    }
    async function audience(path, ownerId, q = db) {
        const ids = path.split('/').filter(Boolean);
        const slots = ids.map(() => '?').join(',');
        const accounts = new Set(ownerId ? [String(ownerId)] : []);
        if (!ids.length) return { accounts: [...accounts], links: [] };
        for (const row of await q.all(`SELECT owner_id FROM drive_items WHERE id IN (${slots})`, ids)) accounts.add(String(row.owner_id));
        for (const row of await q.all(`SELECT account_id FROM drive_permissions WHERE item_id IN (${slots})`, ids)) accounts.add(String(row.account_id));
        const links = await q.all(`SELECT id FROM drive_links WHERE item_id IN (${slots}) AND revoked_at IS NULL`, ids);
        return { accounts: [...accounts], links: links.map(row => row.id) };
    }
    async function publicIdentities(accounts) {
        return Promise.all(accounts.map(async accountId => ({ accountId, publicKey: (await getIdentity(accountId))?.publicKey || null })));
    }
    async function scope(item, q = db, history = false) {
        const folder = item.kind === 'folder';
        const versions = history ? "JOIN drive_versions v ON v.item_id = i.id" : "JOIN drive_versions v ON v.id = i.current_version_id";
        const filter = folder ? "i.path LIKE ? ESCAPE '!' AND i.trashed_at IS NULL" : 'i.id = ?';
        const value = folder ? item.path.replace(/[!%_]/g, '!$&') + '%' : item.id;
        const rows = await q.all(`SELECT i.id, i.current_version_id, v.id AS version_id, v.lock_meta FROM drive_items i ${versions}
            WHERE ${filter} AND i.kind = 'file' AND v.lock_meta IS NOT NULL AND i.locked = 0 ORDER BY CASE WHEN v.id = i.current_version_id THEN 0 ELSE 1 END`, [value]);
        return rows.flatMap(({ id, current_version_id: currentId, version_id: versionId, lock_meta: lockMeta }) => {
            const meta = accountMeta({ lockMeta });
            return meta ? [{ id, keyId: meta.keyId, versionId, current: currentId === versionId }] : [];
        });
    }
    async function saveAccess(q, keyId, allowed, { boxes, publicKey } = {}) {
        for (const accountId of allowed.accounts) {
            if (await getEnvelope(keyId, accountId, q)) continue;
            const box = ACCOUNT.test(accountId) && namedBox(boxes?.[accountId]);
            if (!box) throw new DriveError(409, 'encryptionAccessChanged');
            await saveEnvelope(q, keyId, accountId, box);
        }
        for (const linkId of allowed.links) {
            if (await getPublicKey(linkId, keyId, q)) continue;
            const key = publicRaw(publicKey);
            if (!key) throw new DriveError(409, 'encryptionAccessChanged');
            await savePublicKey(q, linkId, keyId, key);
        }
    }
    async function saveScopeAccess(q, item, allowed, grants) {
        const entries = await scope(item, q, allowed.accounts.length > 0);
        for (const { keyId, current } of entries) {
            await saveAccess(q, keyId, { accounts: allowed.accounts, links: current ? allowed.links : [] }, grants?.[keyId]);
        }
    }
    return { getIdentity, setIdentity, getEnvelope, getPublicKey, publicIdentities, audience, scope, saveAccess, saveScopeAccess, lockPaths };
}

module.exports = { accountMeta, identity, publicRaw, namedBox, decryptChunk, createEncryptionStore };
