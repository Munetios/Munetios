'use strict';
// Signing for media delivery:
// - Short-lived media tokens (HMAC-SHA256) authorize MP4 and offline segment downloads already checked by access rules.
// - Offline licenses (ECDSA P-256) let the browser verify, without a network connection, that a downloaded video
//   was authorized for this account and until when. Only the public key is sent to browsers.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

// No __dirname in a Cloudflare Worker bundle: the folder is only a default there (nothing is written to disk)
const here = typeof __dirname === 'string' ? __dirname : '/supervidplayer-server';
const keyDirectory = path.resolve(process.env.SVP_KEY_DIR || path.join(here, 'data', 'keys'));
let secret, privateKey, publicJwk, keyStore = null;

// Somewhere other than a disk folder for the keys: SuperVidPlayer on Cloudflare keeps them in its Durable Object's
// storage (created there once, developer-beta/d1/supervidplayer-storage.mjs). read(file) → the saved text, or null.
function useKeyStore(read) { keyStore = read; secret = privateKey = publicJwk = undefined; }

function persisted(file, create) {
  const stored = keyStore?.(file);
  if (stored) return stored;
  if (keyStore) throw new Error('missing_key ' + file);
  const target = path.join(keyDirectory, file);
  try { return fs.readFileSync(target, 'utf8'); }
  catch {
    fs.mkdirSync(keyDirectory, { recursive: true, mode: 0o700 });
    const value = create();
    fs.writeFileSync(target, value, { mode: 0o600, flag: 'wx' });
    return value;
  }
}
function mediaSecret() {
  return secret ??= Buffer.from(process.env.SVP_MEDIA_SIGNING_SECRET || persisted('media-secret.txt', () => crypto.randomBytes(48).toString('base64')), 'utf8');
}
function licenseKey() {
  if (!privateKey) {
    const pem = process.env.SVP_OFFLINE_SIGNING_KEY?.replace(/\\n/g, '\n') || persisted('offline-signing.pem', () =>
      crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ type: 'pkcs8', format: 'pem' }));
    privateKey = crypto.createPrivateKey(pem);
    const { kty, crv, x, y } = crypto.createPublicKey(privateKey).export({ format: 'jwk' });
    publicJwk = { kty, crv, x, y, ext: true, key_ops: ['verify'] };
  }
  return privateKey;
}
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');

// token = base64url(payload).base64url(hmac)
function mediaToken(payload, seconds) {
  const body = encode({ ...payload, exp: Math.floor(Date.now() / 1000) + seconds });
  return body + '.' + crypto.createHmac('sha256', mediaSecret()).update(body).digest('base64url');
}
function verifyMediaToken(token) {
  const [body, mac] = String(token || '').split('.');
  if (!body || !mac) return null;
  const expected = crypto.createHmac('sha256', mediaSecret()).update(body).digest();
  const given = Buffer.from(mac, 'base64url');
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    return payload.exp > Date.now() / 1000 ? payload : null;
  } catch { return null; }
}

// Signed with IEEE P1363 (r||s) so WebCrypto's ECDSA verify accepts it directly
function signLicense(payload) {
  const body = encode(payload);
  const signature = crypto.sign('sha256', Buffer.from(body), { key: licenseKey(), dsaEncoding: 'ieee-p1363' }).toString('base64url');
  return { body, signature };
}
function verifyLicense({ body, signature }) {
  try {
    if (!crypto.verify('sha256', Buffer.from(body), { key: licenseKey(), dsaEncoding: 'ieee-p1363' }, Buffer.from(signature, 'base64url'))) return null;
    return JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  } catch { return null; }
}
function licensePublicKey() { licenseKey(); return publicJwk; }

module.exports = { useKeyStore, mediaToken, verifyMediaToken, signLicense, verifyLicense, licensePublicKey };
