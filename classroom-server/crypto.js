'use strict';
/*
 * Optional extra encryption for private Classroom text: submission answers, teacher feedback, and private comments.
 *
 * CLASSROOM_MASTER_KEY is optional. Classroom works without it.
 *  - Without a key: values are stored as plain text (prefix "p1.") and rely on the storage's own encryption at rest
 *    (Cloudflare encrypts Durable Object storage; for MySQL, use disk or database encryption).
 *  - With a key (64 hex characters): values are sealed with AES-256-GCM (prefix "v1."), bound to their row and column
 *    so ciphertext can't be moved between records. This adds a layer on top of storage encryption.
 * Adding a key later keeps old plain-text values readable; new values are sealed. Removing a key after values were
 * sealed makes those values unreadable, so keep a key once you set one.
 * Either way this is server-side protection, not end-to-end encryption: the server reads the text to show it to the
 * student and their teachers.
 */
const { randomBytes, createCipheriv, createDecipheriv, createHmac } = require('node:crypto');
const { readFileSync } = require('node:fs');
const path = require('node:path');

// The key from CLASSROOM_MASTER_KEY, or a local development key file if one already exists, or null (no extra layer).
// Cloudflare Workers have no __dirname or local files, so the key-file lookup only runs on Node.js servers.
function loadClassroomKey(env = (typeof process !== 'undefined' && process.env) || {}, file) {
    if (env.CLASSROOM_MASTER_KEY) {
        if (!/^[a-f0-9]{64}$/i.test(env.CLASSROOM_MASTER_KEY)) throw new Error('CLASSROOM_MASTER_KEY_INVALID');
        return Buffer.from(env.CLASSROOM_MASTER_KEY, 'hex');
    }
    try {
        file ??= typeof __dirname === 'string' ? path.join(__dirname, '.master-key') : null;
        if (!file) return null;
        const key = readFileSync(file);
        return key.length === 32 ? key : null;
    } catch {
        return null;
    }
}

function createClassroomCrypto(masterKey = null) {
    if (masterKey !== null && (!Buffer.isBuffer(masterKey) || masterKey.length !== 32)) throw new Error('CLASSROOM_MASTER_KEY_INVALID');
    const key = masterKey ? createHmac('sha256', masterKey).update('munetios-classroom:text').digest() : null;
    return {
        encrypted: Boolean(key),
        seal(plain, context) {
            if (plain === null || plain === undefined || plain === '') return null;
            if (!key) return 'p1.' + String(plain);
            const iv = randomBytes(12);
            const cipher = createCipheriv('aes-256-gcm', key, iv);
            cipher.setAAD(Buffer.from(context));
            const sealed = Buffer.concat([iv, cipher.update(Buffer.from(String(plain), 'utf8')), cipher.final(), cipher.getAuthTag()]);
            return 'v1.' + sealed.toString('base64url');
        },
        open(value, context) {
            if (!value) return '';
            const text = String(value);
            if (text.startsWith('p1.')) return text.slice(3);
            if (!text.startsWith('v1.')) return text;
            if (!key) throw new Error('CLASSROOM_MASTER_KEY_MISSING');
            const sealed = Buffer.from(text.slice(3), 'base64url');
            const decipher = createDecipheriv('aes-256-gcm', key, sealed.subarray(0, 12));
            decipher.setAAD(Buffer.from(context));
            decipher.setAuthTag(sealed.subarray(-16));
            return Buffer.concat([decipher.update(sealed.subarray(12, -16)), decipher.final()]).toString('utf8');
        },
    };
}

module.exports = { loadClassroomKey, createClassroomCrypto };
