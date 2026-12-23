'use strict';

const express = require('express');
const { randomBytes } = require('node:crypto');
const { readFile } = require('node:fs/promises');
const path = require('node:path');
const { expectedBrowserOrigin } = require('../auth/public-hosts');
const { installSuperVidPlayer } = require('./supervidplayer');
const { installSuperVidPlayerPages } = require('./supervidplayer-pages');

const root = path.join(__dirname, '..');
const appPath = '/apps/supervidplayer';
const apiPath = '/api/supervidplayer';
const json = express.json({ limit: '50mb' });

// organizationGate: Munetios Admin's checks for managed accounts (admin-server/enforcement.js), before everything else
function install(app, auth, env, { serveLegacyPages = true, organizationGate = null } = {}) {
    const resolveAccount = auth.optionalAccount;
    const expectedOrigin = req => expectedBrowserOrigin(req, env);
    const db = {
        async query(...args) { return (await auth.database()).query(...args); },
        async execute(...args) { return (await auth.database()).execute(...args); },
        async getConnection() { return (await auth.database()).getConnection(); },
    };
    const hasTwoFactor = async id => {
        const [[row]] = await db.execute('SELECT totp_enabled FROM munetios_account_security WHERE account_id = ?', [id]);
        return Boolean(row?.totp_enabled);
    };

    if (organizationGate) app.use(apiPath, organizationGate);
    app.use(apiPath, json);
    app.delete(apiPath + '/channel', auth.requireSensitiveAction);
    app.delete(apiPath + '/account', auth.requireSensitiveAction);
    app.post(apiPath + '/channel/transfer', auth.requireSensitiveAction);
    app.get(apiPath + '/session', async (req, res) => {
        res.set('Cache-Control', 'private, no-store');
        const account = await resolveAccount(req, res);
        const user = account && {
            id: account.id,
            name: account.displayName || account.email.split('@')[0],
            email: account.email,
            avatar: { url: account.picture || '' },
        };
        res.set('X-Munetios-Auth-State', account ? 'valid' : 'guest');
        res.json({ success: true, user });
    });
    const regions = new Intl.DisplayNames(['en'], { type: 'region', fallback: 'none' });
    const countries = Array.from({ length: 26 ** 2 }, (_, index) =>
        String.fromCharCode(65 + Math.floor(index / 26), 65 + index % 26)
    ).filter(code => !['EU', 'EZ', 'UN', 'ZZ', 'QO'].includes(code) && regions.of(code));
    const detectCountry = req => {
        const address = req.ip?.replace(/^::ffff:/, '');
        return address ? require('geoip-lite').lookup(address)?.country || null : null;
    };
    app.get(apiPath + '/country', (req, res) => {
        const detectedCountry = detectCountry(req);
        res.set('Cache-Control', 'private, no-store').json({ success: true, countries, detectedCountry });
    });

    if (serveLegacyPages) installSuperVidPlayerPages(app, { resolveAccount, expectedOrigin, sendPage });
    const administrators = (env.SVP_PLATFORM_ADMIN_ACCOUNT_IDS || '').split(',').map(id => id.trim()).filter(Boolean);
    installSuperVidPlayer(app, db, { resolveAccount, expectedOrigin, hasTwoFactor, detectCountry, administrators });
}

async function sendPage(res, next, file) {
    try {
        const nonce = randomBytes(16).toString('base64');
        const args = JSON.stringify([null, Boolean(res.locals.svpSignedIn), res.locals.svpOwner ?? null]).replace(/</g, '\u003c');
        const html = (await readFile(path.join(root, file), 'utf8'))
            .replace(/<script\b/g, '<script nonce="' + nonce + '"')
            .replace(/<body\b/, '<body data-signed-in="' + Boolean(res.locals.svpSignedIn) + '"' +
                (res.statusCode === 404 ? ' data-svp-page-status="404"' : ''))
            .replace('</head>', '<script nonce="' + nonce + '" type="module">' +
                'import { startWatchBootstrap } from "' + appPath + '/watchBootstrap.js";' +
                'startWatchBootstrap(.../*svp-watch-context*/' + args + '/*svp-watch-context-end*/);</script></head>');
        res.set({
            'Cache-Control': 'private, no-store',
            'X-Content-Type-Options': 'nosniff',
            'Content-Security-Policy': [
                "default-src 'self'",
                "script-src 'self' blob: 'nonce-" + nonce + "'",
                "style-src 'self' 'unsafe-inline' https://api.munetios.com",
                "font-src 'self' https://api.munetios.com",
                "img-src 'self' data: blob: https://api.munetios.com",
                "connect-src 'self' blob:",
                "media-src 'self' blob:",
                "object-src 'none'",
                "base-uri 'self'",
                "form-action 'self'",
                "frame-ancestors 'self'",
            ].join('; '),
        }).type('html').send(html);
    } catch (error) { next(error); }
}

function clearOfflineAccess(res) {
    res.clearCookie('svp_offline_access', { path: appPath, sameSite: 'lax', secure: res.req.secure });
}

module.exports = { install, clearOfflineAccess };
