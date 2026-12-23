// SuperVidPlayer on Cloudflare: its Express API (supervidplayer-server/) runs in one SQLite Durable Object, like Drive
// and Classroom. Records live in the Object's SQLite (svp-sqlite.js translates the MySQL queries), video files in R2
// (SVP_MEDIA binding, no keys), accounts and sign-in in D1. Uploads are processed in the uploader's browser
// (WebCodecs + Mediabunny), so there is no FFmpeg here; captions, translations and the Community Guidelines and
// copyright checks run as jobs from the Object's alarm, with Workers AI (svp-edge-jobs.js).
import { createServer } from 'node:http';
import { httpServerHandler } from 'cloudflare:node';
import express from 'express';
import svpModule from '../../supervidplayer-server/supervidplayer.js';
import svpSqlite from '../../supervidplayer-server/svp-sqlite.js';
import svpR2 from '../../supervidplayer-server/svp-r2.js';
import svpR2Binding from '../../supervidplayer-server/svp-r2-binding.js';
import svpImage from '../../supervidplayer-server/svp-image.js';
import svpJobs from '../../supervidplayer-server/svp-jobs.js';
import svpSigning from '../../supervidplayer-server/svp-signing.js';
import svpEdgeJobs from '../../supervidplayer-server/svp-edge-jobs.js';
import jobBudget from '../../supervidplayer-server/svp-job-budget.js';
import visualReview from '../../supervidplayer-server/svp-visual-review.js';
import svpGames from '../../supervidplayer-server/svp-games.js';
import publicHosts from '../../auth/public-hosts.js';
import { createWasmImageCodec } from '../../supervidplayer-server/svp-image-wasm.mjs';
import jpegDec from '../../node_modules/@jsquash/jpeg/codec/dec/mozjpeg_dec.wasm';
import jpegEnc from '../../node_modules/@jsquash/jpeg/codec/enc/mozjpeg_enc.wasm';
import png from '../../node_modules/@jsquash/png/codec/pkg/squoosh_png_bg.wasm';
import webpDec from '../../node_modules/@jsquash/webp/codec/dec/webp_dec.wasm';
import webpEnc from '../../node_modules/@jsquash/webp/codec/enc/webp_enc.wasm';
import resize from '../../node_modules/@jsquash/resize/lib/resize/pkg/squoosh_resize_bg.wasm';

const apiPath = '/api/supervidplayer';
// Countries for the country picker: every ISO region the runtime can name
const regions = new Intl.DisplayNames(['en'], { type: 'region', fallback: 'none' });
const countries = Array.from({ length: 26 ** 2 }, (_, index) => String.fromCharCode(65 + Math.floor(index / 26), 65 + index % 26))
    .filter(code => !['EU', 'EZ', 'UN', 'ZZ', 'QO', 'XX', 'T1'].includes(code) && regions.of(code));
// Cloudflare's own country for the request (XX: unknown, T1: Tor)
const detectCountry = req => {
    const code = String(req.get('cf-ipcountry') || '').toUpperCase();
    return /^[A-Z]{2}$/.test(code) && !['XX', 'T1'].includes(code) ? code : null;
};

// Channel members by email, and their emails by account (channel permissions), from D1
function d1Accounts(database) {
    return {
        async emails(ids) {
            const accounts = ids.map(String).filter(id => /^\d{1,20}$/.test(id));
            const found = new Map();
            for (let offset = 0; offset < accounts.length; offset += 100) {
                const batch = accounts.slice(offset, offset + 100);
                const { results } = await database.prepare(`SELECT id, email FROM munetios_accounts WHERE id IN (${batch.map(() => '?').join(', ')})`).bind(...batch).all();
                for (const row of results) found.set(String(row.id), row.email);
            }
            return found;
        },
        async idForEmail(email) {
            const row = await database.prepare('SELECT id FROM munetios_accounts WHERE email = ? COLLATE NOCASE').bind(String(email)).first();
            return row ? String(row.id) : null;
        },
    };
}

// The media-link secret and the offline-download signing key: made once with WebCrypto and kept in the Object's own
// SQLite, so links and downloads stay valid across restarts and nobody has to manage them
async function ensureKeys(sql) {
    sql.exec('CREATE TABLE IF NOT EXISTS svp_keys (name TEXT PRIMARY KEY, value TEXT NOT NULL)');
    const has = name => sql.exec('SELECT 1 FROM svp_keys WHERE name = ?', name).toArray().length > 0;
    const save = (name, value) => sql.exec('INSERT OR IGNORE INTO svp_keys (name, value) VALUES (?, ?)', name, value);
    if (!has('media-secret.txt')) save('media-secret.txt', Buffer.from(crypto.getRandomValues(new Uint8Array(48))).toString('base64'));
    if (!has('offline-signing.pem')) {
        const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
        const pkcs8 = Buffer.from(await crypto.subtle.exportKey('pkcs8', pair.privateKey)).toString('base64');
        save('offline-signing.pem', '-----BEGIN PRIVATE KEY-----\n' + pkcs8.match(/.{1,64}/g).join('\n') + '\n-----END PRIVATE KEY-----\n');
    }
    svpSigning.useKeyStore(name => sql.exec('SELECT value FROM svp_keys WHERE name = ?', name).toArray()[0]?.value || null);
}

// organizationGate: Munetios Admin's checks for managed accounts (admin-server/enforcement.js), before everything else
export function createSuperVidPlayer(ctx, env, auth, organizationGate = null) {
    ctx.blockConcurrencyWhile(() => ensureKeys(ctx.storage.sql));
    // Runtime settings for the server code (read through process.env there)
    process.env.SVP_PROCESSING = 'browser';
    process.env.SVP_LIVE_ENABLED ||= env.SVP_LIVE_ENABLED || '';
    if (env.SVP_PLATFORM_ADMIN_ACCOUNT_IDS) process.env.SVP_PLATFORM_ADMIN_ACCOUNT_IDS = env.SVP_PLATFORM_ADMIN_ACCOUNT_IDS;
    if (env.SVP_MEDIA_SECRET) process.env.SVP_MEDIA_SECRET = env.SVP_MEDIA_SECRET;
    svpR2.useBinding(svpR2Binding.createBindingR2(env.SVP_MEDIA, { name: 'supervidplayer-media' }));
    svpImage.useImageCodec(createWasmImageCodec({ jpegDec, jpegEnc, png, webpDec, webpEnc, resize }));
    const db = svpSqlite.createDurableObjectPool(ctx.storage);

    const app = express();
    app.disable('x-powered-by');
    app.set('trust proxy', 1);
    const resolveAccount = auth.optionalAccount;
    const expectedOrigin = req => publicHosts.expectedBrowserOrigin(req, env);
    const hasTwoFactor = async id => Boolean((await env.ACCOUNTS_DB.prepare('SELECT totp_enabled FROM munetios_account_security WHERE account_id = ?').bind(id).first())?.totp_enabled);
    if (organizationGate) app.use(apiPath, organizationGate);
    app.use(apiPath, express.json({ limit: '50mb' }));
    app.delete(apiPath + '/channel', auth.requireSensitiveAction);
    app.delete(apiPath + '/account', auth.requireSensitiveAction);
    app.post(apiPath + '/channel/transfer', auth.requireSensitiveAction);
    app.get(apiPath + '/session', async (req, res) => {
        res.set('Cache-Control', 'private, no-store');
        const account = await resolveAccount(req, res);
        const user = account && { id: account.id, name: account.displayName || account.email.split('@')[0], email: account.email, avatar: { url: account.picture || '' } };
        res.set('X-Munetios-Auth-State', account ? 'valid' : 'guest');
        res.json({ success: true, user });
    });
    app.get(apiPath + '/country', (req, res) => {
        res.set('Cache-Control', 'private, no-store').json({ success: true, countries, detectedCountry: detectCountry(req) });
    });
    const administrators = String(env.SVP_PLATFORM_ADMIN_ACCOUNT_IDS || '').split(',').map(id => id.trim()).filter(Boolean);
    const { store } = svpModule.installSuperVidPlayer(app, db, {
        resolveAccount, expectedOrigin, hasTwoFactor, detectCountry, administrators,
        accounts: d1Accounts(env.ACCOUNTS_DB), startWorker: false,
    });
    const handlers = Object.fromEntries(Object.entries(svpEdgeJobs.createEdgeHandlers(store, { ai: env.AI })).map(([type, handler]) => [type, (...args) => jobBudget.withinBudget(12000, () => handler(...args))]));
    ctx.waitUntil(store.ready().then(async () => {
        await svpGames.queueExisting(store, svpJobs.enqueue);
        if (await visualReview.recheckLegacy(store, svpJobs.enqueue)) await wake();
        await wake();
    }).catch(error => console.error('SuperVidPlayer visual recheck unavailable:', error.code || error.name)));
    const handler = httpServerHandler(createServer(app));

    // Jobs: the alarm runs what is due and sets itself for the next one; a request that may have queued work
    // makes sure an alarm is set
    async function wake() {
        const next = await svpJobs.nextRun(store);
        if (!next) return;
        const target = Math.max(Date.now() + 1000, new Date(next).getTime());
        const current = await ctx.storage.getAlarm();
        if (current == null || current > target) await ctx.storage.setAlarm(target);
    }
    async function alarm() {
        await ctx.storage.setAlarm(Date.now() + 90000);
        const { next } = await svpJobs.runDue(store, handlers, { budgetMs: 15000, maxJobs: 1, leaseMs: 90000 });
        if (next) await ctx.storage.setAlarm(Math.max(Date.now() + 1000, new Date(next).getTime()));
        else await ctx.storage.deleteAlarm();
    }
    let lastWake = 0;
    async function fetch(request) {
        const response = await handler.fetch(request, env, ctx);
        if (request.method !== 'GET' && request.method !== 'HEAD' || Date.now() - lastWake > 30000) { lastWake = Date.now(); ctx.waitUntil(wake().catch(() => {})); }
        return response;
    }
    return { fetch, alarm, store };
}
