import { createServer } from 'node:http';
import { Readable } from 'node:stream';
import { httpServerHandler } from 'cloudflare:node';
import { DurableObject } from 'cloudflare:workers';
import express from 'express';
import meetRouter from '../meet-server/router.js';
import meetStore from '../meet-server/store.js';
import meetIce from '../meet-server/ice.js';
import schema from './meet-schema.sql';

const origin = 'https://meet.munetios.com';
const beta = 'https://beta.munetios.com';
const accountOrigin = 'https://accounts.munetios.com';
const attachmentPrefix = 'meet/attachments/';
const roomDirectory = 'meet-v1';

const pageHeaders = {
    'Cache-Control': 'no-cache',
    'Content-Security-Policy': "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline' https://api.munetios.com; font-src 'self' https://api.munetios.com; img-src 'self' data: blob:; media-src 'self' blob: mediastream:; connect-src 'self'; frame-src https://www.munetios.com/apps/; worker-src 'self' blob:; manifest-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Permissions-Policy': 'camera=(self), microphone=(self), display-capture=(self), speaker-selection=(self), fullscreen=(self), picture-in-picture=(self), geolocation=(), payment=(), usb=()',
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
};
const noStore = { 'Cache-Control': 'no-store' };

function sqliteDatabase(storage) {
    return {
        async execute(statement, params) {
            const query = statement.replace(/^INSERT IGNORE /, 'INSERT OR IGNORE ')
                .replace("JSON_UNQUOTE(JSON_EXTRACT(settings, '$.guestHostHash'))", "JSON_EXTRACT(settings, '$.guestHostHash')")
                .replace('ON DUPLICATE KEY UPDATE', 'ON CONFLICT DO UPDATE SET')
                .replace(/VALUES\((\w+)\)/g, 'excluded.$1');
            try {
                const result = storage.sql.exec(query, ...params);
                if (/^SELECT\b/.test(query)) return [result.toArray()];
                return [{ affectedRows: result.rowsWritten }];
            } catch (error) {
                if (error.message.includes('UNIQUE constraint failed')) error.code = 'ER_DUP_ENTRY';
                throw error;
            }
        },
    };
}

function accountDatabase(db) {
    return {
        async execute(statement, params) {
            const rows = [];
            for (let i = 0; i < params.length; i += 80) {
                const batch = params.slice(i, i + 80);
                const query = batch.length === params.length ? statement
                    : statement.slice(0, statement.lastIndexOf('(') + 1) + batch.map(() => '?').join(', ') + ')';
                const result = await db.prepare(query).bind(...batch).all();
                rows.push(...result.results);
            }
            return [rows];
        },
    };
}

function attachments(bucket) {
    const key = (meeting, id = '') => attachmentPrefix + meeting + '/' + id;
    return {
        put: (meeting, id, data) => bucket.put(key(meeting, id), data),
        async get(meeting, id) {
            const object = await bucket.get(key(meeting, id));
            return object ? Readable.fromWeb(object.body) : null;
        },
        remove: (meeting, id) => bucket.delete(key(meeting, id)),
        async removeMeeting(meeting) {
            let cursor;
            do {
                const page = await bucket.list({ prefix: key(meeting), cursor });
                if (page.objects.length) await bucket.delete(page.objects.map(object => object.key));
                cursor = page.truncated ? page.cursor : undefined;
            } while (cursor);
        },
    };
}

function cloudflareIce(env) {
    const fallback = meetIce.iceConfigFromEnv(env);
    if (!env.MEET_CLOUDFLARE_TURN) return fallback;
    const { key, secret } = JSON.parse(env.MEET_CLOUDFLARE_TURN);
    return {
        configured: true,
        turnConfigured: true,
        forWaitingParticipant: fallback.forParticipant,
        async forParticipant(id, now) {
            const local = fallback.forParticipant(id, now);
            try {
                const response = await fetch('https://rtc.live.cloudflare.com/v1/turn/keys/' + key + '/credentials/generate-ice-servers', {
                    method: 'POST',
                    headers: { Authorization: 'Bearer ' + secret, 'Content-Type': 'application/json' },
                    body: JSON.stringify({ ttl: 86400 }),
                    signal: AbortSignal.timeout(2500),
                });
                if (response.ok) {
                    const { iceServers } = await response.json();
                    if (Array.isArray(iceServers) && iceServers.length) return { ...local, iceServers };
                }
                console.warn('Meet TURN credential request returned ' + response.status);
            } catch {
                console.warn('Meet TURN credential request failed');
            }
            return local;
        },
    };
}

export class MeetRooms extends DurableObject {
    constructor(ctx, env) {
        super(ctx, env);
        const database = sqliteDatabase(ctx.storage);
        for (const statement of schema.split(';').map(query => query.trim()).filter(Boolean)) ctx.storage.sql.exec(statement);
        const directory = accountDatabase(env.ACCOUNTS_DB);
        const settings = {
            ...env,
            PUBLIC_ORIGIN: origin,
            MEET_PUBLIC_ORIGIN: origin,
            AUTH_AUTO_MIGRATE: 'false',
            AUTH_SHARE_MUNETIOS_SESSION: 'true',
            MEET_DATA_DIR: '/tmp/meet',
        };
        this.router = meetRouter.createMeetRouter({
            store: meetStore.createMysqlStore({ database: () => database, accountDatabase: () => directory, env: settings }),
            attachmentStorage: attachments(env.ATTACHMENTS),
            ice: cloudflareIce(settings),
            env: settings,
            async resolveAccount(req, res) {
                const cookie = req.get('cookie');
                if (!cookie) return null;
                const response = await env.ACCOUNTS.fetch(origin + '/api/auth/session', {
                    headers: { Cookie: cookie, 'X-Forwarded-Proto': 'https' },
                    redirect: 'manual',
                });
                if (!response.ok) throw new Error('Meet account session lookup failed');
                for (const cookie of response.headers.getSetCookie()) res.append('Set-Cookie', cookie);
                return (await response.json()).account;
            },
            lookupAccountByEmail: email => env.ACCOUNTS_DB.prepare('SELECT CAST(id AS TEXT) AS id, email FROM munetios_accounts WHERE email = ?').bind(email).first(),
        });
        const app = express();
        app.disable('x-powered-by');
        app.set('trust proxy', 1);
        app.use('/api/meet/v1', this.router);
        app.use((req, res) => res.status(404).set(noStore).json({ error: 'notFound' }));
        this.handler = httpServerHandler(createServer(app));
    }

    fetch(request) {
        return this.handler.fetch(request, this.env, this.ctx);
    }

    async sweep() {
        await this.router.sweep();
        const active = new Set([...this.router.rooms.values()].map(room => room.meeting.id));
        const cutoff = Date.now() - 24 * 60 * 60 * 1000;
        let cursor;
        do {
            const page = await this.env.ATTACHMENTS.list({ prefix: attachmentPrefix, cursor });
            const expired = page.objects.filter(object => object.uploaded.getTime() < cutoff
                && !active.has(object.key.slice(attachmentPrefix.length).split('/', 1)[0]));
            if (expired.length) await this.env.ATTACHMENTS.delete(expired.map(object => object.key));
            cursor = page.truncated ? page.cursor : undefined;
        } while (cursor);
    }
}

function redirect(url) {
    return new Response(null, { status: 302, headers: { ...noStore, Location: url } });
}

function upstream(request, target) {
    const headers = new Headers(request.headers);
    headers.set('Host', new URL(target).host);
    headers.set('X-Forwarded-Proto', 'https');
    const ip = request.headers.get('CF-Connecting-IP');
    headers.delete('X-Forwarded-For');
    if (ip) headers.set('X-Forwarded-For', ip);
    return new Request(target, new Request(request, { headers, redirect: 'manual' }));
}

export default {
    async fetch(request, env) {
        const url = new URL(request.url);
        const path = url.pathname;
        const suffix = path + url.search;
        if (/^\/api\/meet\/v1(?:\/|$)/.test(path)) {
            return env.ROOMS.getByName(roomDirectory).fetch(upstream(request, origin + suffix));
        }
        if (/^\/api\/(?:auth|drive\/v1)(?:\/|$)|^\/api\/favicon$/.test(path)) {
            return env.ACCOUNTS.fetch(upstream(request, origin + suffix));
        }
        if (request.method !== 'GET' && request.method !== 'HEAD') return new Response(null, { status: 405, headers: noStore });
        if (path === '/' || path === '/meet' || path === '/meet/index.html') return redirect(origin + '/meet/' + url.search);
        const roomCode = path.match(/^\/([a-z]{3}-?[a-z]{4}-?[a-z]{3})\/?$/i);
        if (roomCode) return redirect(origin + '/meet/' + roomCode[1] + url.search);
        if (/^\/meet\/(?:history\/?|[a-z]{3}-?[a-z]{4}-?[a-z]{3}\/?|)$/i.test(path)) {
            const asset = await env.ASSETS.fetch(new Request(origin + '/index.html', { method: request.method }));
            const response = new Response(asset.body, asset);
            for (const [name, value] of Object.entries(pageHeaders)) response.headers.set(name, value);
            return response;
        }
        if (path.startsWith('/meet/')) {
            url.pathname = path.slice('/meet'.length);
            return env.ASSETS.fetch(new Request(url, request));
        }
        if (/^\/account(?:\/|\/index\.html)?$/.test(path)) return redirect(accountOrigin + suffix);
        if (/^\/mail(?:\/|$)/.test(path)) return redirect('https://mail.munetios.com' + suffix);
        if (/^\/omniwrite(?:\/|$)/.test(path) && path !== '/omniwrite/local-signin.js') {
            return redirect('https://write.munetios.com' + suffix);
        }
        if (/^\/(?:signin|account|munetios-ui|fonts|shared)(?:\/|$)|^\/(?:omniwrite\/local-signin\.js|tone\.js|munetios-logo(?:-icon)?\.png)$/.test(path)) {
            const headers = new Headers(request.headers);
            headers.delete('Cookie');
            headers.delete('Authorization');
            const asset = await fetch(beta + suffix, { method: request.method, headers, redirect: 'manual' });
            const location = asset.headers.get('Location');
            if (!location) return asset;
            const target = new URL(location, beta);
            return redirect(target.origin === beta ? origin + target.pathname + target.search + target.hash : target.href);
        }
        return new Response('Not found', { status: 404, headers: noStore });
    },
    async scheduled(event, env) {
        await env.ROOMS.getByName(roomDirectory).sweep();
    },
};
