'use strict';
/*
 * Encryption at rest for Munetios Drive.
 *  - Every blob gets its own random AES-256-GCM key. That key is wrapped with the master key
 *    (DRIVE_MASTER_KEY, 64 hex characters) and stored next to the blob record.
 *  - Each stored chunk is IV (12 bytes) | ciphertext | tag (16 bytes). The blob ID and chunk index are
 *    authenticated, so chunks can't be swapped between files or positions.
 *  - Link tokens are only looked up by SHA-256. The owner can copy a link again because the token is also
 *    sealed with a key derived from the master key.
 *  - Link passwords use scrypt.
 * The server decrypts only to answer an authorized download or preview request. Locked files are encrypted
 * in the browser before upload as well, so the server can't read those at all.
 */
const { randomBytes, createCipheriv, createDecipheriv, createHash, createHmac, scrypt, timingSafeEqual } = require('node:crypto');
const { readFileSync, writeFileSync } = require('node:fs');
const path = require('node:path');

const CHUNK_OVERHEAD = 28;

function loadMasterKey(env = process.env, file) {
    if (env.DRIVE_MASTER_KEY) {
        if (!/^[a-f0-9]{64}$/i.test(env.DRIVE_MASTER_KEY)) throw new Error('DRIVE_MASTER_KEY_INVALID');
        return Buffer.from(env.DRIVE_MASTER_KEY, 'hex');
    }
    if (env.NODE_ENV === 'production') throw new Error('DRIVE_MASTER_KEY_REQUIRED');
    file ??= path.join(__dirname, '.master-key');
    // Local development: create a key file once (ignored by Git). Keep it, or existing files can't be decrypted.
    try { writeFileSync(file, randomBytes(32), { flag: 'wx', mode: 0o600 }); } catch (error) { if (error.code !== 'EEXIST') throw error; }
    const key = readFileSync(file);
    if (key.length !== 32) throw new Error('DRIVE_MASTER_KEY_INVALID');
    return key;
}

function createDriveCrypto(masterKey) {
    if (!Buffer.isBuffer(masterKey) || masterKey.length !== 32) throw new Error('DRIVE_MASTER_KEY_INVALID');
    const derive = label => createHmac('sha256', masterKey).update('munetios-drive:' + label).digest();
    const wrapKey = derive('wrap'), linkKey = derive('links'), grantKey = derive('grants');

    function seal(key, plain, aad) {
        const iv = randomBytes(12);
        const cipher = createCipheriv('aes-256-gcm', key, iv);
        cipher.setAAD(Buffer.from(aad));
        return Buffer.concat([iv, cipher.update(plain), cipher.final(), cipher.getAuthTag()]);
    }
    function open(key, sealed, aad) {
        const decipher = createDecipheriv('aes-256-gcm', key, sealed.subarray(0, 12));
        decipher.setAAD(Buffer.from(aad));
        decipher.setAuthTag(sealed.subarray(-16));
        return Buffer.concat([decipher.update(sealed.subarray(12, -16)), decipher.final()]);
    }

    return {
        newBlobKey() {
            return randomBytes(32);
        },
        wrapBlobKey(blobId, key) {
            return 'v1.' + seal(wrapKey, key, 'blob:' + blobId).toString('base64url');
        },
        unwrapBlobKey(blobId, wrapped) {
            if (!String(wrapped).startsWith('v1.')) throw new Error('unsupportedKey');
            return open(wrapKey, Buffer.from(wrapped.slice(3), 'base64url'), 'blob:' + blobId);
        },
        encryptChunk(key, blobId, index, plain) {
            return seal(key, plain, `chunk:${blobId}:${index}`);
        },
        decryptChunk(key, blobId, index, sealed) {
            return open(key, sealed, `chunk:${blobId}:${index}`);
        },
        newToken() {
            return randomBytes(32).toString('base64url');
        },
        tokenHash(token) {
            return createHash('sha256').update(String(token)).digest('hex');
        },
        sealToken(linkId, token) {
            return seal(linkKey, Buffer.from(token), 'link:' + linkId).toString('base64url');
        },
        openToken(linkId, sealed) {
            return open(linkKey, Buffer.from(sealed, 'base64url'), 'link:' + linkId).toString();
        },
        // A signed, expiring grant for a password-protected link (stored in an HttpOnly cookie).
        grant(linkId, expiresAt) {
            const mac = createHmac('sha256', grantKey).update(`${linkId}:${expiresAt}`).digest('base64url');
            return `${expiresAt}.${mac}`;
        },
        checkGrant(linkId, value, now = Date.now()) {
            const [expires, mac] = String(value || '').split('.');
            const expiresAt = Number(expires);
            if (!Number.isSafeInteger(expiresAt) || expiresAt < now || !mac) return false;
            const expected = createHmac('sha256', grantKey).update(`${linkId}:${expiresAt}`).digest();
            const given = Buffer.from(mac, 'base64url');
            return given.length === expected.length && timingSafeEqual(given, expected);
        },
        async hashPassword(password) {
            const salt = randomBytes(16);
            const hash = await scryptAsync(String(password), salt);
            return `scrypt$16384$8$1$${salt.toString('base64url')}$${hash.toString('base64url')}`;
        },
        async verifyPassword(password, stored) {
            const [kind, n, r, p, salt, hash] = String(stored || '').split('$');
            if (kind !== 'scrypt' || n !== '16384' || r !== '8' || p !== '1' || !salt || !hash) return false;
            const expected = Buffer.from(hash, 'base64url');
            const actual = await scryptAsync(String(password), Buffer.from(salt, 'base64url'));
            return actual.length === expected.length && timingSafeEqual(actual, expected);
        },
    };
}

function scryptAsync(password, salt) {
    return new Promise((resolve, reject) => scrypt(password, salt, 32, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }, (error, key) => (error ? reject(error) : resolve(key))));
}

const sha256 = buffer => createHash('sha256').update(buffer).digest('hex');
// The file hash is the SHA-256 of the chunk hashes in order. The browser and the server compute it the
// same way, so the server can verify a whole upload from its stored chunk hashes without rereading it.
const compositeHash = chunkHashes => createHash('sha256').update(chunkHashes.join('')).digest('hex');

module.exports = { loadMasterKey, createDriveCrypto, sha256, compositeHash, CHUNK_OVERHEAD };
