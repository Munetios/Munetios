import { createServer } from 'node:http';
import { isIP } from 'node:net';
import { lookup } from 'node:dns/promises';
import { createHash, randomBytes } from 'node:crypto';
import { httpServerHandler } from 'cloudflare:node';
import { DurableObject, WorkerEntrypoint } from 'cloudflare:workers';
import express from 'express';
import authModule from '../../auth/router.js';
import authLifecycle from '../../auth/account-lifecycle.js';
import d1Module from '../../auth/d1.js';
import webFilterModule from '../../webfilter-api/router.js';
import youtubeModule from '../../youtube/router.js';
import faviconModule from '../../favicon-proxy.js';
import collabModule from '../../collab/router.js';
import collabMedia from '../../collab/media.js';
import cloudModule from '../../cloud/router.js';
import driveModule from '../../drive-server/index.js';
import driveCrypto from '../../drive-server/crypto.js';
import driveObjects from '../../drive-server/objects.js';
import driveStore from '../../drive-server/store.js';
import driveRouter from '../../drive-server/router.js';
import driveMcp from '../../drive-server/mcp-read.cjs';
import { createDriveDatabase, createDrivePeople } from './drive-storage.mjs';
import { createClassroomDatabase } from './classroom-storage.mjs';
import classroomCrypto from '../../classroom-server/crypto.js';
import classroomStore from '../../classroom-server/store.js';
import classroomRouter from '../../classroom-server/router.js';
import { createCloudStore, moveLegacyCloudChunks, moveLegacyCloudSpaces, removeExpiredCloudObjects } from './cloud-store.mjs';
import { createSyncObjects, moveLegacySyncObjects } from './sync-objects.mjs';
import { createWebFilterDurableStore } from './webfilter-storage.mjs';
import { createCollabDirectory, createCollabStore } from './collab-storage.mjs';
import { calendarReminderRouter, sendCalendarReminders } from './calendar-reminders.mjs';
import adminModule from '../../admin-server/index.js';
import driveAdminModule from '../../drive-server/admin.js';
import accountPage from '../../account/index.html';
import mailPage from '../../mail/index.html';
import webFilterPage from '../../webfilter/index.html';

const handlers = new WeakMap();
const collabId = /^[A-Za-z0-9_-]{22}$/;
const collabObjectPrefix = 'collab:';
const collabError = (status, error) => Response.json({ error }, { status, headers: { 'Cache-Control': 'no-store' } });

async function routeCollaboration(request, pathname, env) {
    const path = pathname.replace(/\/$/, '');
    if (/^\/api\/collab\/documents$/i.test(path) && request.method === 'POST') {
        return env.WEBFILTER.getByName(collabObjectPrefix + randomBytes(16).toString('base64url')).fetch(request);
    }
    if (/^\/api\/collab\/reports$/i.test(path) && request.method === 'POST') {
        if (!request.body) return collabError(400, 'invalidRequest');
        const reader = request.body.getReader();
        const decoder = new TextDecoder();
        let size = 0;
        let text = '';
        try {
            while (true) {
                const { value, done } = await reader.read();
                if (done) break;
                size += value.byteLength;
                if (size > 64 * 1024) {
                    await reader.cancel();
                    return collabError(400, 'invalidRequest');
                }
                text += decoder.decode(value, { stream: true });
            }
            text += decoder.decode();
            const { documentId } = JSON.parse(text);
            if (typeof documentId !== 'string' || !collabId.test(documentId)) return collabError(400, 'invalidRequest');
            return env.WEBFILTER.getByName(collabObjectPrefix + documentId).fetch(new Request(request, { body: text }));
        } catch {
            return collabError(400, 'invalidRequest');
        }
    }
    const id = /^\/api\/collab\/documents\/([^/]+)(?:\/|$)/i.exec(path)?.[1];
    return id && collabId.test(id) ? env.WEBFILTER.getByName(collabObjectPrefix + id).fetch(request) : collabError(404, 'notFound');
}

function createAuth(env) {
    return authModule.createAuthRouter({
        env: { ...env, NODE_ENV: 'production', AUTH_AUTO_MIGRATE: 'false' },
        database: d1Module.createD1AuthDatabase(env.ACCOUNTS_DB),
        syncObjects: createSyncObjects(env.ACCOUNTS_DB, env.CLOUD_MEDIA),
    });
}

// Munetios for Business and Education. Each Worker or Durable Object that serves an app enforces the organization's
// policies for managed accounts with its own copy of the rules (cached for 30 seconds).
function createAdmin(env, auth) {
    const drive = () => env.DRIVE_STORE.getByName('drive');
    return adminModule.createAdmin({
        auth, env: { ...env, NODE_ENV: 'production' },
        publicOrigin: env.PUBLIC_ORIGIN || null,
        driveAdmin: env.DRIVE_STORE ? {
            usage: async ids => new Map(Object.entries(await drive().adminUsage(ids.map(String)))),
            transferAll: (fromId, toId, actorId) => drive().adminTransfer(String(fromId), String(toId), String(actorId)),
        } : null,
    });
}

function accountHandler(env) {
    const app = express();
    app.disable('x-powered-by');
    app.set('trust proxy', 1);
    const auth = createAuth(env);
    const admin = createAdmin(env, auth);
    app.use('/api/youtube', youtubeModule.createYouTubeRouter({ env }));
    app.get('/api/favicon', faviconModule.createFaviconRoute({
        lookup,
        sharePending: false,
        rateLimit(ip) {
            const key = createHash('sha256').update(ip).digest('hex');
            return env.FAVICON_QUOTA.getByName(key).consume();
        },
    }));
    app.post('/api/mail/inbound', express.json({ limit: '2mb' }), auth.mailInbound);
    // Opt-in SuperVidPlayer launch notifications: the account is derived only from the
    // verified browser session, never from a client-supplied account ID.
    app.get('/api/supervidplayer/notify', auth.requireBrowserSession, async (req, res) => {
        res.set('Cache-Control', 'no-store');
        try {
            const saved = await env.ACCOUNTS_DB.prepare(
                'SELECT 1 FROM munetios_supervidplayer_notifications WHERE account_id = ?'
            ).bind(req.account.id).first();
            res.json({ enabled: Boolean(saved) });
        } catch {
            res.status(503).json({ error: 'unavailable' });
        }
    });
    app.post('/api/supervidplayer/notify', auth.requireBrowserSession, async (req, res) => {
        res.set('Cache-Control', 'no-store');
        try {
            await env.ACCOUNTS_DB.prepare(
                'INSERT OR IGNORE INTO munetios_supervidplayer_notifications (account_id) VALUES (?)'
            ).bind(req.account.id).run();
            res.json({ enabled: true });
        } catch {
            res.status(503).json({ error: 'unavailable' });
        }
    });
    app.use('/api/auth/sync', admin.enforcement.sync());
    app.use('/api/auth', auth);
    app.use('/api/admin/v1', admin.router);
    app.use('/api/cloud/calendar', admin.enforcement.calendar());
    app.use('/api/calendar-reminders', admin.enforcement.calendar());
    const mediaBucket = env.CLOUD_MEDIA;
    app.use('/api/cloud', cloudModule.createCloudRouter({
        store: createCloudStore(env.ACCOUNTS_DB, mediaBucket ? null : Number(env.CLOUD_STORAGE_QUOTA), mediaBucket),
        resolveAccount: auth.optionalAccount,
        lookupAccountByEmail: auth.lookupAccountByEmail,
        rateLimit: auth.syncRateLimit,
        env: mediaBucket ? { ...env, CLOUD_STORAGE_QUOTA: '50000000000' } : env,
    }));
    app.use('/api/calendar-reminders', calendarReminderRouter({
        env, requireBrowserSession: auth.requireBrowserSession
    }));
    app.get('/api/collab/shared', collabModule.sharedDirectoryHandler(createCollabDirectory(env.ACCOUNTS_DB), auth.optionalAccount));
    // Signed-out visitors see Mail's and WebFilter's public overviews; account settings still go to sign-in.
    const overviews = { mail: '/mail/overview', webfilter: '/webfilter/welcome' };
    for (const [page, html] of [['account', accountPage], ['mail', mailPage], ['webfilter', webFilterPage]]) {
        const canonical = '/' + page + '/';
        app.get(['/' + page, canonical, canonical + 'index.html'], auth.requireBrowserPage(canonical, { overview: overviews[page] }), (req, res) => {
            if (req.path === '/' + page) return res.redirect(canonical + req.originalUrl.slice(req.path.length));
            res.set('Cache-Control', 'no-store').type('html').send(html);
        });
    }
    return httpServerHandler(createServer(app));
}

function existingCollabId(ctx, env) {
    const name = ctx.id.name;
    if (name) return name.startsWith(collabObjectPrefix) ? name.slice(collabObjectPrefix.length) : null;
    const sql = ctx.storage.sql;
    if (!sql.exec("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'records'").toArray().length) return null;
    const savedId = sql.exec("SELECT value FROM records WHERE key = 'collab-id'").toArray()[0]?.value;
    const doc = sql.exec("SELECT value FROM records WHERE key = 'document'").toArray()[0]?.value;
    const queued = sql.exec("SELECT key FROM records WHERE key GLOB 'r2-delete:collab/*' LIMIT 1").toArray()[0]?.key;
    const id = savedId ? JSON.parse(savedId) : doc ? JSON.parse(doc)?.id : queued?.split('/')[1];
    return collabId.test(id || '') && env.WEBFILTER.idFromName(collabObjectPrefix + id).toString() === ctx.id.toString() ? id : null;
}

export class MunetiosFaviconQuota extends DurableObject {
    consume() {
        return faviconModule.consumeFaviconQuota(this.ctx.storage.kv, 'window');
    }
}

export class MunetiosWebFilterStorage extends DurableObject {
    constructor(ctx, env) {
        super(ctx, env);
        const app = express();
        app.disable('x-powered-by');
        app.set('trust proxy', 1);
        const auth = createAuth(env);
        const policy = createAdmin(env, auth).enforcement;
        const id = existingCollabId(ctx, env);
        if (id) {
            app.use('/api/collab', policy.collab());
            this.collabStore = createCollabStore(ctx.storage, env.ACCOUNTS_DB, id, env.CLOUD_MEDIA);
            app.use('/api/collab', collabModule.createCollabRouter({
                store: this.collabStore,
                media: env.CLOUD_MEDIA && collabMedia.createCollabMedia(driveObjects.r2Objects(env.CLOUD_MEDIA, 'drive')),
                allocateDocumentId: () => id,
                resolveAccount: auth.optionalAccount,
                lookupAccountByEmail: auth.lookupAccountByEmail,
                env,
            }));
        } else {
            app.use('/api/webfilter', policy.webfilter());
            app.use('/api/webfilter', webFilterModule.createWebFilterRouter({
                store: createWebFilterDurableStore(ctx.storage),
                requireDashboardSession: auth.requireBrowserSession,
                lookupAccountByEmail: auth.lookupAccountByEmail,
                publicOrigin: env.PUBLIC_ORIGIN,
            }));
        }
        this.handler = httpServerHandler(createServer(app));
    }

    fetch(request) {
        return this.handler.fetch(request, this.env, this.ctx);
    }

    alarm() {
        return this.collabStore?.cleanObjects();
    }

}

export class MunetiosAccountsMcp extends WorkerEntrypoint {
    async hasAccount(accountId) {
        if (typeof accountId !== 'string' || !/^[1-9]\d{0,19}$/.test(accountId)) return false;
        return Boolean(await this.env.ACCOUNTS_DB.prepare('SELECT 1 FROM munetios_accounts WHERE id = ?').bind(accountId).first());
    }

    findDriveItems(accountId, query, limit) {
        return this.env.DRIVE_STORE.getByName('drive').mcpFind(accountId, query, limit);
    }

    readDriveItem(accountId, id) {
        return this.env.DRIVE_STORE.getByName('drive').mcpRead(accountId, id);
    }
}

export class MunetiosDriveStorage extends DurableObject {
    constructor(ctx, env) {
        super(ctx, env);
        if (!env.CLOUD_MEDIA || !/^[a-f0-9]{64}$/i.test(env.DRIVE_MASTER_KEY || '')) return;
        const db = createDriveDatabase(ctx.storage);
        const objects = driveObjects.r2Objects(env.CLOUD_MEDIA, 'drive');
        const crypto = driveCrypto.createDriveCrypto(driveCrypto.loadMasterKey(env));
        const store = driveStore.createDriveStore({ db, objects, crypto, quota: driveModule.quotaFrom(env) });
        const auth = createAuth(env);
        const app = express();
        app.disable('x-powered-by');
        app.set('trust proxy', 1);
        app.use('/api/drive/v1', createAdmin(env, auth).enforcement.drive());
        app.use('/api/drive/v1', driveRouter.createDriveRouter({
            store, crypto, env,
            resolveAccount: auth.optionalAccount,
            lookupAccountByEmail: auth.lookupAccountByEmail,
            lookupPeople: createDrivePeople(env.ACCOUNTS_DB),
        }));
        this.handler = httpServerHandler(createServer(app));
        this.maintenance = driveModule.createMaintenance(store);
        this.store = store;
        this.admin = driveAdminModule.createDriveAdmin(store);
    }

    // Admin Console: Drive storage used by organization members, and file transfer when an admin removes a managed account.
    async adminUsage(accountIds) {
        if (!this.admin) throw new Error('Drive unavailable');
        return Object.fromEntries(await this.admin.usage(accountIds));
    }

    adminTransfer(fromId, toId, actorId) {
        if (!this.admin) throw new Error('Drive unavailable');
        return this.admin.transferAll(fromId, toId, actorId);
    }

    fetch(request) {
        return this.handler
            ? this.handler.fetch(request, this.env, this.ctx)
            : Response.json({ error: 'unavailable' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
    }

    mcpFind(accountId, query, limit) {
        if (!this.store) throw new Error('Drive unavailable');
        return driveMcp.findDriveItems(this.store, accountId, query, limit);
    }

    mcpRead(accountId, id) {
        if (!this.store) throw new Error('Drive unavailable');
        return driveMcp.readDriveItem(this.store, accountId, id);
    }

    sweep() {
        return this.maintenance?.();
    }
}

export class MunetiosClassroomStorage extends DurableObject {
    constructor(ctx, env) {
        super(ctx, env);
        // CLASSROOM_MASTER_KEY is optional: without it, private text relies on Durable Object storage encryption.
        const db = createClassroomDatabase(ctx.storage);
        const crypto = classroomCrypto.createClassroomCrypto(classroomCrypto.loadClassroomKey(env));
        const store = classroomStore.createClassroomStore({ db, crypto });
        const auth = createAuth(env);
        const app = express();
        app.disable('x-powered-by');
        app.set('trust proxy', 1);
        app.use('/api/classroom/v1', createAdmin(env, auth).enforcement.classroom());
        app.use('/api/classroom/v1', classroomRouter.createClassroomRouter({
            store, env,
            resolveAccount: auth.optionalAccount,
            lookupAccountByEmail: auth.lookupAccountByEmail,
            lookupPeople: createDrivePeople(env.ACCOUNTS_DB),
        }));
        this.handler = httpServerHandler(createServer(app));
        this.store = store;
    }

    fetch(request) {
        return this.handler
            ? this.handler.fetch(request, this.env, this.ctx)
            : Response.json({ error: 'unavailable' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
    }

    sweep() {
        return this.store?.pruneNotifications();
    }
}

export default {
    scheduled(controller, env, ctx) {
        ctx.waitUntil(authLifecycle.sweepAccounts(d1Module.createD1AuthDatabase(env.ACCOUNTS_DB), controller.scheduledTime));
        ctx.waitUntil(sendCalendarReminders(env, controller.scheduledTime));
        if (Math.floor(controller.scheduledTime / 60_000) % 1440 === 30) {
            ctx.waitUntil(createAdmin(env, createAuth(env)).sweep().catch(error => console.error('Organization maintenance failed.', error?.code || error?.name)));
        }
        if (Math.floor(controller.scheduledTime / 60_000) % 60 === 0) {
            ctx.waitUntil(env.DRIVE_STORE.getByName('drive').sweep());
        }
        if (Math.floor(controller.scheduledTime / 60_000) % 1440 === 0 && env.CLASSROOM_STORE) {
            ctx.waitUntil(env.CLASSROOM_STORE.getByName('classroom').sweep());
        }
        if (env.CLOUD_MEDIA) ctx.waitUntil(removeExpiredCloudObjects(env.ACCOUNTS_DB, env.CLOUD_MEDIA, controller.scheduledTime));
        if (env.CLOUD_MEDIA && env.CLOUD_MEDIA_BACKFILL === 'true') {
            ctx.waitUntil(moveLegacyCloudChunks(env.ACCOUNTS_DB, env.CLOUD_MEDIA));
            ctx.waitUntil(moveLegacyCloudSpaces(env.ACCOUNTS_DB, env.CLOUD_MEDIA));
        }
        if (env.CLOUD_MEDIA && env.SYNC_R2_BACKFILL === 'true') {
            ctx.waitUntil(moveLegacySyncObjects(env.ACCOUNTS_DB, env.CLOUD_MEDIA));
        }
    },
    fetch(request, env, ctx) {
        const url = new URL(request.url);
        const headers = new Headers(request.headers);
        const ip = headers.get('CF-Connecting-IP');
        headers.delete('Forwarded');
        headers.delete('X-Forwarded-For');
        headers.delete('X-Forwarded-Host');
        headers.set('Host', url.host);
        if (isIP(ip || '')) headers.set('X-Forwarded-For', ip);
        headers.set('X-Forwarded-Proto', url.protocol.slice(0, -1));
        const cdnPath = url.hostname === 'drive.munetios.com' && collabMedia.collabMediaPath(url.pathname);
        if (cdnPath) {
            const cors = collabMedia.mediaCorsHeaders(headers.get('Origin'));
            if (request.method === 'OPTIONS' && cors) {
                return new Response(null, { status: 204, headers: {
                    ...cors, 'Cache-Control': 'no-store',
                    'Access-Control-Allow-Methods': 'GET, HEAD', 'Access-Control-Allow-Headers': 'Authorization',
                } });
            }
            if (!['GET', 'HEAD'].includes(request.method) || !collabMedia.requestMediaProof(headers.get('Authorization'))) {
                return Response.json({ error: 'notFound' }, {
                    status: 404, headers: { ...(cors || { Vary: 'Origin' }), 'Cache-Control': 'no-store' }
                });
            }
            url.pathname = cdnPath;
            url.search = '';
            return routeCollaboration(new Request(url, { method: request.method, headers }), cdnPath, env);
        }
        const sanitized = new Request(request, { headers });
        if (/^\/api\/drive\/v1(?:\/|$)/i.test(url.pathname)) {
            return env.DRIVE_STORE.getByName('drive').fetch(sanitized);
        }
        if (/^\/api\/classroom\/v1(?:\/|$)/i.test(url.pathname)) {
            return env.CLASSROOM_STORE.getByName('classroom').fetch(sanitized);
        }
        if (/^\/api\/webfilter(?:\/|$)/i.test(url.pathname)) {
            return env.WEBFILTER.getByName('beta').fetch(sanitized);
        }
        if (/^\/api\/collab(?:\/|$)/i.test(url.pathname) && !/^\/api\/collab\/shared\/?$/i.test(url.pathname)) {
            return routeCollaboration(sanitized, url.pathname, env);
        }
        let handler = handlers.get(env.ACCOUNTS_DB);
        if (!handler) {
            handler = accountHandler(env);
            handlers.set(env.ACCOUNTS_DB, handler);
        }
        return handler.fetch(sanitized, env, ctx);
    },
};
