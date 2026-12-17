'use strict';
/*
 * Munetios Admin Console API: /api/admin/v1
 *
 * Security model
 *  - Every route checks the signed-in account's membership and permissions on the server. Hiding a button is never
 *    the only protection. Organizations are isolated: every query is scoped by the organization in the URL, and a
 *    signed-in account that isn't an active member gets 404 (an organization's existence isn't revealed).
 *  - Writes need the browser's own origin (CSRF) and JSON bodies, and are rate limited per account.
 *  - Administrators never see or set passwords, encryption keys, session tokens, or private content. Managed accounts
 *    set their own password through a one-time setup link (the browser derives the login secret and wraps a fresh
 *    data key, exactly like sign-up), so data keys stay end-to-end encrypted.
 *  - Audit events hold who, what, which target, when, and the result: never passwords, tokens, keys, or contents.
 */
const express = require('express');
const { randomBytes } = require('node:crypto');
const { expectedBrowserOrigin } = require('../auth/public-hosts');
const { createMailTransport } = require('../auth/mail');
const {
    ORG_TYPES, PERMISSIONS, SUPER_ONLY, SYSTEM_ROLES, USER_TYPES, ALL_USER_TYPES, APPS, APP_IDS, POLICIES, POLICY_KEYS,
    validatePolicy, definitionJson, hasPermission,
} = require('./catalog');
const { unitChain, indexRows, resolvePolicy, resolveScope } = require('./policies');
const { normalizeDomain, verifyDomainToken, RECORD_PREFIX } = require('./dns');
const { parseCsv, toCsv } = require('./csv');

const ORG_ID = /^[A-Za-z0-9_-]{16}$/;
const ACCOUNT_ID = /^[1-9]\d{0,19}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const HEX64 = /^[a-f0-9]{64}$/;
const DAY = 86400000;
const LANGUAGES = ['en-US', 'en-GB', 'es-419', 'es-ES', 'es-US', 'fr-FR', 'fr-CA', 'de', 'it', 'pt-BR', 'pt-PT', 'zh-CN', 'zh-TW', 'ko', 'ar', 'hi', 'co'];
const PLATFORMS = ['windows', 'macos', 'chromeos', 'linux', 'ios', 'ipados', 'android', 'other'];
const SETUP_TTL = 7 * DAY;
const RESET_TTL = 3 * DAY;
const JOIN_TTL = 14 * DAY;
const PAGE_SIZES = [10, 25, 50, 100];

function cleanText(value, max, { required = false, multiline = false } = {}) {
    if (value === undefined || value === null) return required ? null : '';
    if (typeof value !== 'string') return null;
    const text = (multiline ? value.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '') : value.replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ')).trim();
    if (required && !text) return null;
    return [...text].length <= max ? text : null;
}
const cleanEmail = value => {
    const email = typeof value === 'string' ? value.trim().toLowerCase() : '';
    return email.length <= 254 && EMAIL.test(email) && /^[\x21-\x7e]+$/.test(email) ? email : null;
};
const domainOf = email => email.slice(email.lastIndexOf('@') + 1);
const validKeys = keys => keys && /^[a-f0-9]{32}$/.test(keys.salt || '') && /^[a-f0-9]{24}$/.test(keys.iv || '') && /^[A-Za-z0-9+/]{40,124}={0,2}$/.test(keys.wrapped || '') ? keys : null;
const validTimeZone = zone => {
    if (zone === 'UTC') return true;
    try { new Intl.DateTimeFormat('en-US', { timeZone: zone }); return /^[A-Za-z_]+(?:\/[A-Za-z0-9_+-]+){0,2}$/.test(zone); } catch { return false; }
};
const intParam = (value, fallback, min, max) => {
    const number = Number.parseInt(value, 10);
    return Number.isInteger(number) && number >= min && number <= max ? number : fallback;
};
const pageParams = query => ({
    page: intParam(query.page, 1, 1, 1_000_000),
    pageSize: PAGE_SIZES.includes(Number(query.pageSize)) ? Number(query.pageSize) : 25,
});

// Fixed-window rate limits kept in memory (per process or Worker isolate).
function limiter(limit, windowMs) {
    const hits = new Map();
    return key => {
        const now = Date.now();
        for (const [name, value] of hits) if (value.until <= now) hits.delete(name);
        const value = hits.get(key) || { count: 0, until: now + windowMs };
        value.count++;
        hits.set(key, value);
        return value.count > limit ? Math.max(1, Math.ceil((value.until - now) / 1000)) : 0;
    };
}

function createAdminRouter({ auth, store, env = process.env, resolveTxt, hashPassword, mailTransport = createMailTransport(env), driveAdmin = null, publicOrigin = null, onPolicyChange = () => {}, admitApp = null, evaluateApp = null }) {
    const router = express.Router();
    const small = express.json({ limit: '64kb', strict: true });
    const medium = express.json({ limit: '1mb', strict: true });
    const limits = {
        write: limiter(600, 10 * 60 * 1000),
        sensitive: limiter(120, 10 * 60 * 1000),
        register: limiter(20, 60 * 60 * 1000),
        token: limiter(60, 10 * 60 * 1000),
        verify: limiter(30, 10 * 60 * 1000),
    };
    const fail = (res, status, error, extra = {}) => res.status(status).json({ error, ...extra });
    const limited = (res, seconds) => { res.set('Retry-After', String(seconds)); return fail(res, 429, 'rateLimited'); };
    const throttle = (name, keyOf) => (req, res, next) => {
        const wait = limits[name](keyOf(req));
        return wait ? limited(res, wait) : next();
    };
    const perAccount = name => throttle(name, req => 'a:' + (req.account?.id || req.ip));
    const perIp = name => throttle(name, req => 'ip:' + req.ip);

    router.use((req, res, next) => {
        res.set({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
        if (req.method !== 'GET' && req.method !== 'HEAD') {
            let expected;
            try { expected = expectedBrowserOrigin(req, env); } catch { return fail(res, 503, 'unavailable'); }
            if (req.get('origin') !== expected) return fail(res, 403, 'forbidden');
            const bodiless = req.method === 'DELETE' && !req.get('transfer-encoding') && (req.get('content-length') || '0') === '0';
            if (!bodiless && !req.is('application/json')) return fail(res, 415, 'invalidRequest');
        }
        next();
    });
    const signedIn = auth.requireBrowserSession;
    const appOrigin = req => publicOrigin || env.PUBLIC_ORIGIN || `${req.protocol}://${req.get('host')}`;

    // Loads the organization and the caller's access. Non-members get 404.
    const withOrg = (permission, { superOnly = false } = {}) => async (req, res, next) => {
        if (!ORG_ID.test(req.params.orgId || '')) return fail(res, 404, 'notFound');
        const access = await store.accessFor(req.params.orgId, req.account.id);
        if (!access) return fail(res, 404, 'notFound');
        const org = await store.getOrg(req.params.orgId);
        if (!org) return fail(res, 404, 'notFound');
        req.org = org;
        req.access = access;
        if ((superOnly && !access.isSuper) || (permission && !access.can(permission))) {
            if (req.method !== 'GET') await store.audit(org.id, req.account, 'access.denied', { type: 'route', id: req.route?.path || '', label: req.method + ' ' + (req.route?.path || '') }, 'denied', { permission: permission || 'super_admin' });
            return fail(res, 403, 'forbidden');
        }
        next();
    };
    const audit = (req, action, target, result = 'success', details = {}) => store.audit(req.org.id, req.account, action, target, result, details);

    async function targetMember(req, res) {
        const id = req.params.accountId;
        if (!ACCOUNT_ID.test(id || '')) { fail(res, 404, 'notFound'); return null; }
        const user = await store.getUser(req.org.id, id);
        if (!user) { fail(res, 404, 'notFound'); return null; }
        return user;
    }
    // Only a super administrator may act on another super administrator.
    function protectSuper(req, res, user) {
        if (user.roles.some(role => role.key === 'super_admin') && !req.access.isSuper && user.id !== req.account.id) {
            fail(res, 403, 'forbidden');
            return false;
        }
        return true;
    }
    async function lastSuperAdmin(orgId, accountId) {
        const ids = await store.superAdminIds(orgId);
        return ids.length === 1 && ids[0] === String(accountId);
    }
    async function domainVerified(orgId, domain) {
        return Boolean(await store.one('SELECT 1 AS ok FROM munetios_org_verified_domains WHERE domain = ? AND org_id = ?', [domain, orgId]));
    }
    async function validUnit(orgId, ouId) {
        return ORG_ID.test(ouId || '') && Boolean(await store.one('SELECT 1 AS ok FROM munetios_org_units WHERE id = ? AND org_id = ?', [ouId, orgId]));
    }
    async function validRef(table, orgId, id) {
        if (id === null || id === undefined || id === '') return true;
        return ORG_ID.test(id) && Boolean(await store.one('SELECT 1 AS ok FROM ' + table + ' WHERE id = ? AND org_id = ?', [id, orgId]));
    }
    const userTypesFor = org => USER_TYPES[org.type];
    const revokeSessions = accountId => store.run('DELETE FROM munetios_sessions WHERE account_id = ?', [accountId]);

    async function sendInvitationEmail(org, email, kind, token, req) {
        try {
            await mailTransport('org-invitation', { recipient: email, organization: org.name, kind, token });
            return true;
        } catch { return false; }
    }
    const setupLink = (req, token) => appOrigin(req) + '/admin/setup#token=' + token;
    const joinLink = (req, token) => appOrigin(req) + '/admin/join#token=' + token;

    /* ================================================================ signed-in account */

    router.get('/me', signedIn, async (req, res) => {
        res.json({
            account: { id: req.account.id, email: req.account.email, displayName: req.account.displayName || '' },
            organizations: await store.organizationsFor(req.account.id),
            managed: Boolean(await store.managedOrgFor(req.account.id)),
        });
    });

    // Organization registration (Munetios for Business or Munetios for Education). Idempotent per requestKey.
    router.post('/organizations', small, signedIn, throttle('register', req => 'r:' + req.account.id + ':' + req.ip), async (req, res) => {
        const body = req.body || {};
        const type = body.type;
        const name = cleanText(body.name, 120, { required: true });
        const requestKey = typeof body.requestKey === 'string' && /^[A-Za-z0-9_-]{16,64}$/.test(body.requestKey) ? body.requestKey : null;
        const contactEmail = body.contactEmail ? cleanEmail(body.contactEmail) : req.account.email;
        const contactPhone = cleanText(body.contactPhone, 40);
        const language = LANGUAGES.includes(body.language) ? body.language : 'en-US';
        const timeZone = typeof body.timeZone === 'string' && validTimeZone(body.timeZone) ? body.timeZone : 'UTC';
        const domain = body.domain ? normalizeDomain(body.domain) : null;
        if (!ORG_TYPES.includes(type) || !name || [...name].length < 2 || !requestKey || !contactEmail || contactPhone === null || (body.domain && !domain)) {
            return fail(res, 400, 'invalidRequest');
        }
        if (await store.managedOrgFor(req.account.id)) return fail(res, 403, 'managedAccount');
        const existing = await store.orgByRequest(req.account.id, requestKey);
        if (existing) return res.json({ organization: existing, created: false });
        let organization;
        try {
            organization = await store.createOrganization({
                account: req.account, type, name, contactEmail, contactPhone, language, timeZone, domain, requestKey,
                userType: type === 'education' ? 'staff' : 'employee',
            });
        } catch (error) {
            // A repeated submission raced this one: return the organization it created.
            const raced = await store.orgByRequest(req.account.id, requestKey);
            if (raced) return res.json({ organization: raced, created: false });
            throw error;
        }
        res.status(201).json({ organization, created: true });
    });

    // Effective app access for the signed-in account (launchers hide apps an organization turned off).
    router.get('/access', signedIn, async (req, res) => {
        const managed = await store.managedOrgFor(req.account.id);
        if (!managed) return res.json({ managed: false, apps: Object.fromEntries(APP_IDS.map(id => [id, true])) });
        const org = await store.getOrg(managed.org_id);
        const effective = await store.effectiveFor(org, req.account.id);
        res.json({ managed: true, orgId: org.id, orgName: org.name, apps: effective?.policies.apps || {}, twoStepRequired: Boolean(effective?.policies.security.twoStepRequired) });
    });

    // Used by the Cloudflare frontend Worker before it forwards a request to an app that runs in another Worker
    // (Munetios Mail): 204 when the signed-in account may use the app, otherwise the same error the app would get.
    router.get('/access/check', async (req, res) => {
        const app = APP_IDS.includes(req.query.app) ? req.query.app : null;
        if (!app || !admitApp) return fail(res, 400, 'invalidRequest');
        const result = await admitApp(req, res, app);
        if (result.ok) res.status(204).end();
    });
    // Meet on Cloudflare runs in its own Worker, which forwards each Meet API request's method, path, and (for meeting
    // creation and updates) JSON body here. 200 { body } = allowed, with the body the policy may have changed.
    router.post('/access/gate/meet', medium, async (req, res) => {
        if (!evaluateApp) return fail(res, 400, 'invalidRequest');
        const { method, path, body } = req.body || {};
        if (!['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(method) || typeof path !== 'string' || !path.startsWith('/') || path.length > 500) {
            return fail(res, 400, 'invalidRequest');
        }
        const target = await evaluateApp(req, res, 'meet', { method, path, body: body === null ? undefined : body });
        if (target) res.json({ body: target.body ?? null });
    });

    // Internal directory for members of an organization (no admin role needed). Students follow the student privacy policy.
    router.get('/orgs/:orgId/directory', signedIn, withOrg(null), async (req, res) => {
        const { page, pageSize } = pageParams(req.query);
        const q = cleanText(req.query.q, 40) || '';
        const viewer = req.access.member;
        let hideStudents = false;
        if (req.org.type === 'education' && !['teacher', 'staff'].includes(viewer.userType) && !req.access.permissions.length) {
            const effective = await store.effectiveFor(req.org, req.account.id);
            hideStudents = effective.policies.students.directoryVisibility !== 'everyone';
        }
        const { users, total } = await store.listUsers(req.org.id, { q, status: 'active', page, pageSize: hideStudents ? 100 : pageSize });
        const visible = users.filter(user => !hideStudents || user.userType !== 'student');
        const departments = new Map((await store.rows('SELECT id, name FROM munetios_org_departments WHERE org_id = ?', [req.org.id])).map(row => [row.id, row.name]));
        res.json({
            total: hideStudents ? visible.length : total,
            people: visible.map(user => ({ id: user.id, name: user.displayName, email: user.email, title: user.title, department: departments.get(user.departmentId) || '', userType: user.userType })),
        });
    });

    /* ================================================================ invitations and managed-account setup */

    router.get('/invitations/:token', perIp('token'), async (req, res) => {
        const invitation = await store.invitationByToken(req.params.token);
        if (!invitation) return fail(res, 404, 'invitationInvalid');
        let minLength = 12;
        if (invitation.kind !== 'join' && invitation.accountId) {
            const org = await store.getOrg(invitation.orgId);
            const effective = await store.effectiveFor(org, invitation.accountId);
            minLength = effective?.policies.security.passwordMinLength || 12;
        }
        res.json({ invitation: { organization: invitation.orgName, organizationType: invitation.orgType, logo: invitation.orgLogo, email: invitation.email, kind: invitation.kind, expiresAt: invitation.expiresAt, passwordMinLength: minLength } });
    });

    router.post('/invitations/accept', small, signedIn, perAccount('sensitive'), async (req, res) => {
        const invitation = await store.invitationByToken(req.body?.token);
        if (!invitation || invitation.kind !== 'join') return fail(res, 404, 'invitationInvalid');
        if (invitation.email.toLowerCase() !== req.account.email.toLowerCase()) return fail(res, 403, 'invitationEmailMismatch');
        const managed = await store.managedOrgFor(req.account.id);
        if (managed && managed.org_id !== invitation.orgId) return fail(res, 403, 'managedAccount');
        const existing = await store.getMember(invitation.orgId, req.account.id);
        const now = Date.now();
        const statements = [['UPDATE munetios_org_invitations SET accepted_at = ? WHERE id = ?', [now, invitation.id]]];
        if (!existing) {
            const ouId = await validUnit(invitation.orgId, invitation.ouId) ? invitation.ouId : (await store.rootUnit(invitation.orgId)).id;
            statements.push(["INSERT INTO munetios_org_members (org_id, account_id, kind, status, user_type, ou_id, joined_at, updated_at) VALUES (?, ?, 'personal', 'active', ?, ?, ?, ?)",
                [invitation.orgId, req.account.id, invitation.userType, ouId, now, now]]);
        }
        statements.push(store.auditStatement(invitation.orgId, req.account, 'user.join', { type: 'user', id: req.account.id, label: req.account.email }, 'success', { kind: 'personal' }));
        try {
            await store.guardedTransaction('SELECT 1 FROM munetios_org_invitations WHERE id = ? AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > ?', [invitation.id, now], statements);
        } catch (error) {
            if (error.code === 'WRITE_CONFLICT') return fail(res, 404, 'invitationInvalid');
            throw error;
        }
        res.json({ organization: { id: invitation.orgId, name: invitation.orgName, type: invitation.orgType } });
    });

    // A managed account sets (or, after an administrator-started reset, replaces) its password and encryption keys.
    router.post('/setup/complete', small, perIp('token'), async (req, res) => {
        const { token, password, keys, displayName } = req.body || {};
        const invitation = await store.invitationByToken(token);
        if (!invitation || !['setup', 'reset'].includes(invitation.kind) || !invitation.accountId) return fail(res, 404, 'invitationInvalid');
        if (!HEX64.test(String(password || '')) || !validKeys(keys)) return fail(res, 400, 'invalidRequest');
        const name = cleanText(displayName, 80);
        if (name === null) return fail(res, 400, 'invalidRequest');
        const managed = await store.managedOrgFor(invitation.accountId);
        if (!managed || managed.org_id !== invitation.orgId) return fail(res, 404, 'invitationInvalid');
        if (managed.status === 'suspended') return fail(res, 403, 'accountSuspended');
        const now = Date.now();
        const passwordHash = await hashPassword(password);
        const statements = [
            ['UPDATE munetios_accounts SET password_hash = ? WHERE id = ?', [passwordHash, invitation.accountId]],
            ['DELETE FROM munetios_account_keys WHERE account_id = ?', [invitation.accountId]],
            ['INSERT INTO munetios_account_keys (account_id, kdf_salt, wrap_iv, wrapped_key) VALUES (?, ?, ?, ?)', [invitation.accountId, keys.salt, keys.iv, keys.wrapped]],
            ['DELETE FROM munetios_sessions WHERE account_id = ?', [invitation.accountId]],
            ["UPDATE munetios_org_managed_accounts SET status = 'active' WHERE account_id = ? AND status = 'pending'", [invitation.accountId]],
            ["UPDATE munetios_org_members SET status = 'active', updated_at = ? WHERE org_id = ? AND account_id = ? AND status = 'pending'", [now, invitation.orgId, invitation.accountId]],
            ['UPDATE munetios_org_invitations SET accepted_at = ? WHERE id = ?', [now, invitation.id]],
            store.auditStatement(invitation.orgId, { id: invitation.accountId, email: invitation.email }, invitation.kind === 'reset' ? 'user.password_reset_complete' : 'user.setup_complete', { type: 'user', id: invitation.accountId, label: invitation.email }),
        ];
        if (name) {
            statements.push(['DELETE FROM munetios_profiles WHERE account_id = ?', [invitation.accountId]],
                ['INSERT INTO munetios_profiles (account_id, display_name) VALUES (?, ?)', [invitation.accountId, name]]);
        }
        try {
            await store.guardedTransaction("SELECT 1 FROM munetios_org_invitations WHERE id = ? AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > ?", [invitation.id, now], statements);
        } catch (error) {
            if (error.code === 'WRITE_CONFLICT') return fail(res, 404, 'invitationInvalid');
            throw error;
        }
        res.json({ ok: true, email: invitation.email });
    });

    /* ================================================================ organization profile and dashboard */

    router.get('/orgs/:orgId', signedIn, withOrg('org.read'), async (req, res) => {
        const domains = await store.rows("SELECT domain FROM munetios_org_domains WHERE org_id = ? AND kind = 'primary'", [req.org.id]);
        res.json({
            organization: { ...req.org, primaryDomain: domains[0]?.domain || null },
            access: { roles: req.access.roles.map(role => ({ id: role.id, key: role.key, name: role.name })), permissions: req.access.isSuper ? ['*'] : req.access.permissions, isSuper: req.access.isSuper },
            catalog: { apps: APPS, userTypes: userTypesFor(req.org), permissions: PERMISSIONS, policies: POLICY_KEYS.map(definitionJson) },
        });
    });

    router.patch('/orgs/:orgId', small, signedIn, withOrg('org.read'), perAccount('write'), async (req, res) => {
        const body = req.body || {};
        const fields = {};
        const settingsFields = ['name', 'contactEmail', 'contactPhone', 'language', 'timeZone'];
        const brandingFields = ['brandColor', 'logo'];
        if (settingsFields.some(field => field in body) && !req.access.can('org.settings.manage')) return fail(res, 403, 'forbidden');
        if (brandingFields.some(field => field in body) && !req.access.can('org.branding.manage')) return fail(res, 403, 'forbidden');
        if ('name' in body) { fields.name = cleanText(body.name, 120, { required: true }); if (!fields.name || [...fields.name].length < 2) return fail(res, 400, 'invalidRequest'); }
        if ('contactEmail' in body) { fields.contactEmail = cleanEmail(body.contactEmail); if (!fields.contactEmail) return fail(res, 400, 'invalidRequest'); }
        if ('contactPhone' in body) { fields.contactPhone = cleanText(body.contactPhone, 40); if (fields.contactPhone === null) return fail(res, 400, 'invalidRequest'); }
        if ('language' in body) { if (!LANGUAGES.includes(body.language)) return fail(res, 400, 'invalidRequest'); fields.language = body.language; }
        if ('timeZone' in body) { if (typeof body.timeZone !== 'string' || !validTimeZone(body.timeZone)) return fail(res, 400, 'invalidRequest'); fields.timeZone = body.timeZone; }
        if ('brandColor' in body) { if (body.brandColor !== '' && !/^#[0-9a-f]{6}$/i.test(body.brandColor || '')) return fail(res, 400, 'invalidRequest'); fields.brandColor = (body.brandColor || '').toLowerCase(); }
        if ('logo' in body) {
            const logo = body.logo;
            if (logo !== null && (typeof logo !== 'string' || !/^data:image\/(?:png|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(logo) || logo.length > 400_000)) return fail(res, 400, 'logoInvalid');
            fields.logo = logo;
        }
        if ('type' in body) {
            // Changing between Business and Education changes defaults and terminology: super administrators only, typed confirmation.
            if (!req.access.isSuper) return fail(res, 403, 'forbidden');
            if (!ORG_TYPES.includes(body.type) || body.confirm !== req.org.name) return fail(res, 400, 'confirmationRequired');
            fields.type = body.type;
        }
        const organization = await store.updateOrg(req.org.id, fields);
        await audit(req, 'type' in fields ? 'organization.type_change' : brandingFields.some(f => f in fields) ? 'organization.branding_update' : 'organization.update',
            { type: 'organization', id: req.org.id, label: organization.name }, 'success', { fields: Object.keys(fields).filter(field => field !== 'logo').concat('logo' in fields ? ['logo'] : []) });
        res.json({ organization });
    });

    async function overview(org) {
        const now = Date.now();
        const [counts, invitations, groups, devices, recent, members, apps] = await Promise.all([
            store.rows("SELECT m.status, m.user_type, m.kind, COUNT(*) AS n, SUM(CASE WHEN act.last_active_at >= ? THEN 1 ELSE 0 END) AS active FROM munetios_org_members m LEFT JOIN munetios_account_activity act ON act.account_id = m.account_id WHERE m.org_id = ? GROUP BY m.status, m.user_type, m.kind", [now - 30 * DAY, org.id]),
            store.one('SELECT COUNT(*) AS n FROM munetios_org_invitations WHERE org_id = ? AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > ?', [org.id, now]),
            store.one('SELECT COUNT(*) AS n FROM munetios_org_groups WHERE org_id = ?', [org.id]),
            store.one("SELECT COUNT(*) AS n FROM munetios_org_devices WHERE org_id = ? AND status = 'active'", [org.id]),
            store.auditPage(org.id, { page: 1, pageSize: 10 }),
            store.rows("SELECT account_id FROM munetios_org_members WHERE org_id = ? AND kind = 'managed'", [org.id]),
            store.policyRows(org.id, 'apps'),
        ]);
        const sum = filter => counts.filter(filter).reduce((total, row) => total + Number(row.n), 0);
        const managedIds = members.map(row => String(row.account_id));
        const sync = await store.syncUsage(managedIds);
        let driveBytes = 0, driveAvailable = Boolean(driveAdmin);
        if (driveAdmin && managedIds.length) {
            try { for (const value of (await driveAdmin.usage(managedIds)).values()) driveBytes += value; } catch { driveAvailable = false; }
        }
        const orgApps = resolvePolicy('apps', org.type, indexRows(apps)).value;
        const stats = {
            totalUsers: sum(() => true),
            activeUsers: counts.filter(row => row.status === 'active').reduce((total, row) => total + Number(row.active || 0), 0),
            suspendedUsers: sum(row => row.status === 'suspended'),
            pendingSetup: sum(row => row.status === 'pending'),
            managedUsers: sum(row => row.kind === 'managed'),
            pendingInvitations: Number(invitations.n),
            groups: Number(groups.n),
            devices: Number(devices.n),
            storage: { syncBytes: [...sync.values()].reduce((a, b) => a + b, 0), driveBytes, driveAvailable },
            enabledApps: APP_IDS.filter(id => orgApps[id]).length,
            totalApps: APP_IDS.length,
        };
        const result = { stats, recentActivity: recent.events, alerts: await alerts(org), checklist: await checklist(org, stats) };
        if (org.type === 'education') {
            const [grades] = await Promise.all([store.one('SELECT COUNT(*) AS n FROM munetios_org_grade_levels WHERE org_id = ?', [org.id])]);
            result.education = {
                students: sum(row => row.user_type === 'student'), teachers: sum(row => row.user_type === 'teacher'), staff: sum(row => row.user_type === 'staff'),
                gradeLevels: Number(grades.n), classroomSchoolId: org.settings.integrations?.classroomSchoolId || null, webfilterOrgId: org.settings.integrations?.webfilterOrgId || null,
            };
        }
        return result;
    }
    // Setup checklist, computed from the organization's real records.
    async function checklist(org, stats) {
        const [verified, policies] = await Promise.all([
            store.one('SELECT COUNT(*) AS n FROM munetios_org_verified_domains WHERE org_id = ?', [org.id]),
            store.rows("SELECT policy_key, updated_by FROM munetios_org_policies WHERE org_id = ? AND scope_type = 'org'", [org.id]),
        ]);
        const saved = key => policies.some(row => row.policy_key === key && row.updated_by !== null);
        const items = [
            { id: 'verifyDomain', done: Number(verified.n) > 0, route: 'organization/domains' },
            { id: 'addUsers', done: stats.totalUsers > 1 || stats.pendingInvitations > 0, route: 'directory/users' },
            { id: 'createGroup', done: stats.groups > 0, route: 'directory/groups' },
            { id: 'reviewApps', done: saved('apps'), route: 'apps/access' },
            { id: 'configureSecurity', done: saved('security'), route: 'security/authentication' },
            { id: 'branding', done: Boolean(org.logo || org.brandColor), route: 'organization/branding' },
        ];
        if (org.type === 'education') {
            const grades = await store.one('SELECT COUNT(*) AS n FROM munetios_org_grade_levels WHERE org_id = ?', [org.id]);
            items.push(
                { id: 'gradeLevels', done: Number(grades.n) > 0, route: 'education/grades' },
                { id: 'studentSafety', done: saved('students'), route: 'education/safety' },
                { id: 'linkClassroom', done: Boolean(org.settings.integrations?.classroomSchoolId), route: 'education/classrooms' },
                { id: 'linkWebFilter', done: Boolean(org.settings.integrations?.webfilterOrgId), route: 'webfilter/policies' },
            );
        }
        return items;
    }
    // Security alerts derived from the organization's records (nothing is invented).
    async function alerts(org) {
        const now = Date.now();
        const list = [];
        const supers = await store.rows("SELECT x.account_id, a.email, sec.totp_enabled FROM munetios_org_role_assignments x JOIN munetios_org_roles r ON r.id = x.role_id JOIN munetios_accounts a ON a.id = x.account_id LEFT JOIN munetios_account_security sec ON sec.account_id = x.account_id JOIN munetios_org_members m ON m.org_id = x.org_id AND m.account_id = x.account_id WHERE x.org_id = ? AND r.role_key = 'super_admin' AND m.status = 'active'", [org.id]);
        const withoutTwoStep = supers.filter(row => !Number(row.totp_enabled || 0));
        if (withoutTwoStep.length) list.push({ id: 'superAdminTwoStep', severity: 'high', count: withoutTwoStep.length, route: 'security/two-step' });
        if (supers.length === 1) list.push({ id: 'singleSuperAdmin', severity: 'medium', count: 1, route: 'organization/roles' });
        const security = resolvePolicy('security', org.type, indexRows(await store.policyRows(org.id, 'security'))).value;
        if (security.twoStepRequired) {
            const missing = await store.one("SELECT COUNT(*) AS n FROM munetios_org_members m LEFT JOIN munetios_account_security sec ON sec.account_id = m.account_id WHERE m.org_id = ? AND m.kind = 'managed' AND m.status = 'active' AND (sec.totp_enabled IS NULL OR sec.totp_enabled = 0)", [org.id]);
            if (Number(missing.n)) list.push({ id: 'twoStepNotEnrolled', severity: 'medium', count: Number(missing.n), route: 'security/two-step' });
        }
        const pending = await store.one("SELECT COUNT(*) AS n FROM munetios_org_domains WHERE org_id = ? AND status = 'pending' AND created_at < ?", [org.id, now - 3 * DAY]);
        if (Number(pending.n)) list.push({ id: 'domainPending', severity: 'low', count: Number(pending.n), route: 'organization/domains' });
        const denied = await store.one("SELECT COUNT(*) AS n FROM munetios_org_audit WHERE org_id = ? AND result IN ('denied', 'failure') AND created_at > ?", [org.id, now - DAY]);
        if (Number(denied.n)) list.push({ id: 'failedActions', severity: Number(denied.n) >= 10 ? 'high' : 'medium', count: Number(denied.n), route: 'reporting/audit' });
        const suspended = await store.one("SELECT COUNT(*) AS n FROM munetios_org_members WHERE org_id = ? AND status = 'suspended'", [org.id]);
        if (Number(suspended.n)) list.push({ id: 'suspendedAccounts', severity: 'low', count: Number(suspended.n), route: 'directory/users' });
        return list;
    }

    router.get('/orgs/:orgId/overview', signedIn, withOrg('org.read'), async (req, res) => res.json(await overview(req.org)));
    router.get('/orgs/:orgId/alerts', signedIn, withOrg('security.read'), async (req, res) => res.json({ alerts: await alerts(req.org) }));

    /* ================================================================ users */

    router.get('/orgs/:orgId/users', signedIn, withOrg('users.read'), async (req, res) => {
        const q = cleanText(req.query.q, 40) || '';
        const filters = {
            q, ...pageParams(req.query),
            status: ['active', 'suspended', 'pending'].includes(req.query.status) ? req.query.status : '',
            kind: ['managed', 'personal'].includes(req.query.kind) ? req.query.kind : '',
            type: ALL_USER_TYPES.includes(req.query.type) ? req.query.type : '',
            ouId: ORG_ID.test(req.query.ouId || '') ? req.query.ouId : '',
            departmentId: ORG_ID.test(req.query.departmentId || '') ? req.query.departmentId : '',
            gradeLevelId: ORG_ID.test(req.query.gradeLevelId || '') ? req.query.gradeLevelId : '',
            groupId: ORG_ID.test(req.query.groupId || '') ? req.query.groupId : '',
            sort: ['name', 'email', 'lastActive', 'joined', 'status', 'type'].includes(req.query.sort) ? req.query.sort : 'name',
            dir: req.query.dir === 'desc' ? 'desc' : 'asc',
        };
        res.json(await store.listUsers(req.org.id, filters));
    });

    router.get('/orgs/:orgId/users/:accountId', signedIn, withOrg('users.read'), async (req, res) => {
        const user = await targetMember(req, res);
        if (!user) return;
        if (!req.access.can('users.sessions')) delete user.sessions;
        res.json({ user });
    });

    // Details shared by create, import, and edit.
    async function memberFields(req, body, { partial }) {
        const out = {};
        for (const [field, max] of [['firstName', 80], ['lastName', 80], ['title', 120], ['employeeId', 64], ['phone', 40]]) {
            if (field in body || !partial) {
                const value = cleanText(body[field], max);
                if (value === null) return null;
                out[field] = value;
            }
        }
        if ('userType' in body || !partial) {
            const type = body.userType || userTypesFor(req.org)[0];
            if (!userTypesFor(req.org).includes(type)) return null;
            out.userType = type;
        }
        if ('ouId' in body || !partial) {
            const ouId = body.ouId || (await store.rootUnit(req.org.id)).id;
            if (!(await validUnit(req.org.id, ouId))) return null;
            out.ouId = ouId;
        }
        if ('departmentId' in body) { if (!(await validRef('munetios_org_departments', req.org.id, body.departmentId))) return null; out.departmentId = body.departmentId || null; }
        if ('gradeLevelId' in body) {
            if (req.org.type !== 'education' && body.gradeLevelId) return null;
            if (!(await validRef('munetios_org_grade_levels', req.org.id, body.gradeLevelId))) return null;
            out.gradeLevelId = body.gradeLevelId || null;
        }
        return out;
    }

    // Creates an organization-managed account. The email must be on a domain this organization has verified.
    async function createManaged(req, email, fields) {
        if (!(await domainVerified(req.org.id, domainOf(email)))) return { error: 'domainNotVerified', status: 403 };
        if (await store.accountByEmail(email)) return { error: 'accountExists', status: 409 };
        const now = Date.now();
        const account = '(SELECT id FROM munetios_accounts WHERE email = ?)';
        const placeholder = 'managed-setup$' + store.newId();
        const invitation = await store.createInvitation({ orgId: req.org.id, email, kind: 'setup', accountByEmail: true, userType: fields.userType, ouId: fields.ouId, invitedBy: req.account.id, ttlMs: SETUP_TTL });
        const displayName = [fields.firstName, fields.lastName].filter(Boolean).join(' ').slice(0, 80);
        const statements = [
            ['INSERT INTO munetios_accounts (email, password_hash) VALUES (?, ?)', [email, placeholder]],
            ['INSERT INTO munetios_account_activity (account_id, last_active_at) VALUES (' + account + ', ?)', [email, 0]],
            ["INSERT INTO munetios_org_managed_accounts (account_id, org_id, status, created_at) VALUES (" + account + ", ?, 'pending', ?)", [email, req.org.id, now]],
            ['INSERT INTO munetios_org_members (org_id, account_id, kind, status, user_type, ou_id, department_id, grade_level_id, first_name, last_name, title, employee_id, phone, joined_at, updated_at) ' +
                "VALUES (?, " + account + ", 'managed', 'pending', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            [req.org.id, email, fields.userType, fields.ouId, fields.departmentId || null, fields.gradeLevelId || null, fields.firstName, fields.lastName, fields.title, fields.employeeId, fields.phone, now, now]],
            invitation.statement,
            store.auditStatement(req.org.id, req.account, 'user.create', { type: 'user', id: '', label: email }, 'success', { kind: 'managed', userType: fields.userType }),
        ];
        if (displayName) statements.push(['INSERT INTO munetios_profiles (account_id, display_name) VALUES (' + account + ', ?)', [email, displayName]]);
        try {
            await store.transaction(statements);
        } catch (error) {
            if (error.code === 'ER_DUP_ENTRY') return { error: 'accountExists', status: 409 };
            throw error;
        }
        const created = await store.accountByEmail(email);
        const emailed = await sendInvitationEmail(req.org, email, 'setup', invitation.token, req);
        return { accountId: created.id, setupLink: setupLink(req, invitation.token), emailed, expiresAt: Date.now() + SETUP_TTL };
    }
    // Invites an existing Munetios account to join with its personal account (nothing it owns moves).
    async function invitePersonal(req, email, fields) {
        const account = await store.accountByEmail(email);
        if (account && await store.getMember(req.org.id, account.id)) return { error: 'alreadyMember', status: 409 };
        if (account) {
            const managed = await store.managedOrgFor(account.id);
            if (managed && managed.org_id !== req.org.id) return { error: 'managedElsewhere', status: 409 };
        }
        await store.run('UPDATE munetios_org_invitations SET revoked_at = ? WHERE org_id = ? AND email = ? AND accepted_at IS NULL AND revoked_at IS NULL', [Date.now(), req.org.id, email]);
        const invitation = await store.createInvitation({ orgId: req.org.id, email, kind: 'join', userType: fields.userType, ouId: fields.ouId, invitedBy: req.account.id, ttlMs: JOIN_TTL });
        await store.transaction([invitation.statement, store.auditStatement(req.org.id, req.account, 'user.invite', { type: 'invitation', id: invitation.id, label: email }, 'success', { userType: fields.userType })]);
        const emailed = await sendInvitationEmail(req.org, email, 'join', invitation.token, req);
        return { invitationId: invitation.id, joinLink: joinLink(req, invitation.token), emailed, accountExists: Boolean(account) };
    }

    router.post('/orgs/:orgId/users', small, signedIn, withOrg('users.create'), perAccount('sensitive'), async (req, res) => {
        const email = cleanEmail(req.body?.email);
        const fields = await memberFields(req, req.body || {}, { partial: false });
        if (!email || !fields) return fail(res, 400, 'invalidRequest');
        const result = await createManaged(req, email, { ...fields, departmentId: fields.departmentId ?? null, gradeLevelId: fields.gradeLevelId ?? null });
        if (result.error) {
            await audit(req, 'user.create', { type: 'user', label: email }, 'failure', { reason: result.error });
            return fail(res, result.status, result.error);
        }
        res.status(201).json(result);
    });

    router.post('/orgs/:orgId/users/invite', small, signedIn, withOrg('users.create'), perAccount('sensitive'), async (req, res) => {
        const emails = Array.isArray(req.body?.emails) ? [...new Set(req.body.emails.map(cleanEmail))] : [];
        const fields = await memberFields(req, { userType: req.body?.userType, ouId: req.body?.ouId }, { partial: false });
        if (!emails.length || emails.includes(null) || !fields) return fail(res, 400, 'invalidRequest');
        const results = [];
        for (const email of emails) results.push({ email, ...(await invitePersonal(req, email, fields)) });
        res.status(201).json({ results });
    });

    // CSV import: email, first name, last name, user type, organizational unit path, department, title, employee ID, phone, mode
    // (mode "managed" creates a managed account, "invite" invites an existing account). Each row reports its own result.
    router.post('/orgs/:orgId/users/import', medium, signedIn, withOrg('users.create'), perAccount('sensitive'), async (req, res) => {
        if (typeof req.body?.csv !== 'string') return fail(res, 400, 'invalidRequest');
        const table = parseCsv(req.body.csv);
        if (!table.length) return fail(res, 400, 'csvEmpty');
        const header = table[0].map(value => value.trim().toLowerCase().replace(/[^a-z]/g, ''));
        const column = names => header.findIndex(value => names.includes(value));
        const columns = {
            email: column(['email', 'emailaddress']), firstName: column(['firstname', 'givenname']), lastName: column(['lastname', 'familyname', 'surname']),
            userType: column(['usertype', 'type', 'role']), ou: column(['organizationalunit', 'orgunit', 'ou', 'orgunitpath', 'unit']), department: column(['department']),
            title: column(['title', 'jobtitle']), employeeId: column(['employeeid', 'studentid', 'id']), phone: column(['phone', 'phonenumber']), mode: column(['mode', 'accounttype', 'action']),
        };
        if (columns.email < 0) return fail(res, 400, 'csvMissingEmail');
        const departments = await store.rows('SELECT id, name FROM munetios_org_departments WHERE org_id = ?', [req.org.id]);
        const results = [];
        for (const [index, row] of table.slice(1).entries()) {
            const get = key => (columns[key] >= 0 ? String(row[columns[key]] || '').trim() : '');
            const line = index + 2;
            const email = cleanEmail(get('email'));
            if (!email) { results.push({ line, email: get('email'), error: 'invalidEmail' }); continue; }
            const ou = get('ou') ? await store.unitByPath(req.org.id, get('ou')) : await store.rootUnit(req.org.id);
            if (!ou) { results.push({ line, email, error: 'unitNotFound' }); continue; }
            const typeText = get('userType').toLowerCase();
            const department = get('department') ? departments.find(item => item.name.toLowerCase() === get('department').toLowerCase()) : null;
            if (get('department') && !department) { results.push({ line, email, error: 'departmentNotFound' }); continue; }
            const fields = await memberFields(req, {
                firstName: get('firstName'), lastName: get('lastName'), title: get('title'), employeeId: get('employeeId'), phone: get('phone'),
                userType: typeText || undefined, ouId: ou.id, departmentId: department?.id || null,
            }, { partial: false });
            if (!fields) { results.push({ line, email, error: 'invalidRow' }); continue; }
            const mode = get('mode').toLowerCase() === 'invite' ? 'invite' : 'managed';
            const result = mode === 'invite' ? await invitePersonal(req, email, fields) : await createManaged(req, email, { ...fields, departmentId: fields.departmentId ?? null, gradeLevelId: null });
            results.push({ line, email, mode, ...result });
        }
        await audit(req, 'user.import', { type: 'import', label: results.length + ' rows' }, results.some(row => row.error) ? 'partial' : 'success',
            { rows: results.length, failed: results.filter(row => row.error).length });
        res.json({ results });
    });

    router.patch('/orgs/:orgId/users/:accountId', small, signedIn, withOrg('users.update'), perAccount('write'), async (req, res) => {
        const user = await targetMember(req, res);
        if (!user || !protectSuper(req, res, user)) return;
        const fields = await memberFields(req, req.body || {}, { partial: true });
        if (!fields || !Object.keys(fields).length) return fail(res, 400, 'invalidRequest');
        const columns = { firstName: 'first_name', lastName: 'last_name', title: 'title', employeeId: 'employee_id', phone: 'phone', userType: 'user_type', ouId: 'ou_id', departmentId: 'department_id', gradeLevelId: 'grade_level_id' };
        const sets = Object.keys(fields).map(field => columns[field] + ' = ?');
        await store.transaction([
            ['UPDATE munetios_org_members SET ' + sets.join(', ') + ', updated_at = ? WHERE org_id = ? AND account_id = ?', [...Object.values(fields), Date.now(), req.org.id, user.id]],
            store.auditStatement(req.org.id, req.account, fields.ouId && fields.ouId !== user.ouId ? 'user.move' : 'user.update', { type: 'user', id: user.id, label: user.email }, 'success', { fields: Object.keys(fields) }),
        ]);
        onPolicyChange(req.org.id);
        res.json({ user: await store.getUser(req.org.id, user.id) });
    });

    async function setStatus(req, res, user, status) {
        if (status === 'suspended') {
            if (user.id === req.account.id) return fail(res, 400, 'cannotSuspendSelf');
            if (await lastSuperAdmin(req.org.id, user.id)) {
                await audit(req, 'user.suspend', { type: 'user', id: user.id, label: user.email }, 'denied', { reason: 'lastSuperAdmin' });
                return fail(res, 409, 'lastSuperAdmin');
            }
        }
        if (user.status === 'pending' && status === 'active') return fail(res, 409, 'setupPending');
        const statements = [
            ['UPDATE munetios_org_members SET status = ?, updated_at = ? WHERE org_id = ? AND account_id = ?', [status, Date.now(), req.org.id, user.id]],
            store.auditStatement(req.org.id, req.account, status === 'suspended' ? 'user.suspend' : 'user.reactivate', { type: 'user', id: user.id, label: user.email }),
        ];
        // A managed account is suspended everywhere: it can't sign in, and its sessions end now.
        if (user.kind === 'managed') {
            statements.push(['UPDATE munetios_org_managed_accounts SET status = ? WHERE account_id = ? AND org_id = ?', [status, user.id, req.org.id]]);
            if (status === 'suspended') statements.push(['DELETE FROM munetios_sessions WHERE account_id = ?', [user.id]]);
        }
        await store.transaction(statements);
        onPolicyChange(req.org.id);
        return null;
    }
    for (const [path, status] of [['suspend', 'suspended'], ['reactivate', 'active']]) {
        router.post('/orgs/:orgId/users/:accountId/' + path, small, signedIn, withOrg('users.suspend'), perAccount('sensitive'), async (req, res) => {
            const user = await targetMember(req, res);
            if (!user || !protectSuper(req, res, user)) return;
            if (await setStatus(req, res, user, status) !== null) return;
            res.json({ user: await store.getUser(req.org.id, user.id) });
        });
    }

    // Secure password reset for a managed account: every session ends, and a one-time link lets the person choose a
    // new password. The administrator never sees or sets it.
    router.post('/orgs/:orgId/users/:accountId/reset-password', small, signedIn, withOrg('users.password'), perAccount('sensitive'), async (req, res) => {
        const user = await targetMember(req, res);
        if (!user || !protectSuper(req, res, user)) return;
        if (user.kind !== 'managed') return fail(res, 409, 'personalAccount');
        if (user.status === 'suspended') return fail(res, 409, 'accountSuspended');
        const kind = user.status === 'pending' ? 'setup' : 'reset';
        const invitation = await store.createInvitation({ orgId: req.org.id, email: user.email, kind, accountId: user.id, userType: user.userType, ouId: user.ouId, invitedBy: req.account.id, ttlMs: kind === 'setup' ? SETUP_TTL : RESET_TTL });
        await store.transaction([
            ["UPDATE munetios_org_invitations SET revoked_at = ? WHERE org_id = ? AND account_id = ? AND kind IN ('setup', 'reset') AND accepted_at IS NULL AND revoked_at IS NULL", [Date.now(), req.org.id, user.id]],
            invitation.statement,
            ['DELETE FROM munetios_sessions WHERE account_id = ?', [user.id]],
            store.auditStatement(req.org.id, req.account, 'user.password_reset', { type: 'user', id: user.id, label: user.email }),
        ]);
        const emailed = await sendInvitationEmail(req.org, user.email, kind, invitation.token, req);
        res.json({ setupLink: setupLink(req, invitation.token), emailed, expiresAt: Date.now() + (kind === 'setup' ? SETUP_TTL : RESET_TTL) });
    });

    router.post('/orgs/:orgId/users/:accountId/revoke-sessions', small, signedIn, withOrg('users.sessions'), perAccount('sensitive'), async (req, res) => {
        const user = await targetMember(req, res);
        if (!user || !protectSuper(req, res, user)) return;
        if (user.kind !== 'managed') return fail(res, 409, 'personalAccount');
        const sessionId = req.body?.sessionId;
        if (sessionId !== undefined && !/^[a-f0-9]{16}$/.test(String(sessionId))) return fail(res, 400, 'invalidRequest');
        const sessions = await store.rows('SELECT token_hash FROM munetios_sessions WHERE account_id = ?', [user.id]);
        const targets = sessions.map(row => row.token_hash).filter(hash => !sessionId || hash.startsWith(sessionId));
        for (const hash of targets) await store.run('DELETE FROM munetios_sessions WHERE token_hash = ? AND account_id = ?', [hash, user.id]);
        await audit(req, 'user.sessions_revoke', { type: 'user', id: user.id, label: user.email }, 'success', { sessions: targets.length });
        res.json({ revoked: targets.length });
    });

    router.put('/orgs/:orgId/users/:accountId/roles', small, signedIn, withOrg('roles.assign'), perAccount('sensitive'), async (req, res) => {
        const user = await targetMember(req, res);
        if (!user || !protectSuper(req, res, user)) return;
        const roleIds = Array.isArray(req.body?.roleIds) ? [...new Set(req.body.roleIds)] : null;
        if (!roleIds || roleIds.some(id => !ORG_ID.test(id))) return fail(res, 400, 'invalidRequest');
        const all = await store.rows('SELECT id, role_key, name, permissions FROM munetios_org_roles WHERE org_id = ?', [req.org.id]);
        const wanted = roleIds.map(id => all.find(role => role.id === id));
        if (wanted.includes(undefined)) return fail(res, 400, 'invalidRequest');
        if (user.status !== 'active' && wanted.length) return fail(res, 409, 'memberNotActive');
        const current = user.roles.map(role => role.id);
        const added = wanted.filter(role => !current.includes(role.id));
        const removed = all.filter(role => current.includes(role.id) && !roleIds.includes(role.id));
        // No privilege escalation: a non-super administrator can only hand out or take away roles whose permissions they hold.
        const within = role => {
            if (role.role_key === 'super_admin') return req.access.isSuper;
            return req.access.isSuper || JSON.parse(role.permissions).every(permission => permission !== '*' && !SUPER_ONLY.has(permission) && req.access.can(permission));
        };
        if ([...added, ...removed].some(role => !within(role))) {
            await audit(req, 'user.roles_update', { type: 'user', id: user.id, label: user.email }, 'denied', { reason: 'escalation' });
            return fail(res, 403, 'forbidden');
        }
        if (removed.some(role => role.role_key === 'super_admin') && await lastSuperAdmin(req.org.id, user.id)) {
            await audit(req, 'user.roles_update', { type: 'user', id: user.id, label: user.email }, 'denied', { reason: 'lastSuperAdmin' });
            return fail(res, 409, 'lastSuperAdmin');
        }
        const now = Date.now();
        await store.transaction([
            ...removed.map(role => ['DELETE FROM munetios_org_role_assignments WHERE org_id = ? AND account_id = ? AND role_id = ?', [req.org.id, user.id, role.id]]),
            ...added.map(role => ['INSERT INTO munetios_org_role_assignments (org_id, account_id, role_id, assigned_by, assigned_at) VALUES (?, ?, ?, ?, ?)', [req.org.id, user.id, role.id, req.account.id, now]]),
            store.auditStatement(req.org.id, req.account, 'user.roles_update', { type: 'user', id: user.id, label: user.email }, 'success', { added: added.map(role => role.role_key || role.name), removed: removed.map(role => role.role_key || role.name) }),
        ]);
        res.json({ user: await store.getUser(req.org.id, user.id) });
    });

    // Moves a managed account's Drive files (not Locked files, which only its owner's keys can open) to another member.
    router.post('/orgs/:orgId/users/:accountId/transfer-files', small, signedIn, withOrg('users.delete'), perAccount('sensitive'), async (req, res) => {
        const user = await targetMember(req, res);
        if (!user || !protectSuper(req, res, user)) return;
        if (user.kind !== 'managed') return fail(res, 409, 'personalAccount');
        const toId = String(req.body?.toAccountId || '');
        const recipient = ACCOUNT_ID.test(toId) && toId !== user.id ? await store.getMember(req.org.id, toId) : null;
        if (!recipient || recipient.status !== 'active') return fail(res, 400, 'invalidRecipient');
        if (!driveAdmin) return fail(res, 503, 'driveUnavailable');
        let result;
        try { result = await driveAdmin.transferAll(user.id, toId, req.account.id); }
        catch (error) {
            await audit(req, 'user.files_transfer', { type: 'user', id: user.id, label: user.email }, 'failure', { reason: error.code || 'error' });
            return fail(res, error.status === 413 ? 409 : 503, error.status === 413 ? 'recipientStorageFull' : 'transferFailed');
        }
        await audit(req, 'user.files_transfer', { type: 'user', id: user.id, label: user.email }, 'success', { to: toId, items: result.transferred, skippedLocked: result.skippedLocked });
        res.json(result);
    });

    // Removes a personal account's membership. Its files, mail, and documents stay with the person.
    router.delete('/orgs/:orgId/users/:accountId/membership', signedIn, withOrg('users.delete'), perAccount('sensitive'), async (req, res) => {
        const user = await targetMember(req, res);
        if (!user || !protectSuper(req, res, user)) return;
        if (user.kind === 'managed') return fail(res, 409, 'managedUseDelete');
        if (await lastSuperAdmin(req.org.id, user.id)) {
            await audit(req, 'user.remove', { type: 'user', id: user.id, label: user.email }, 'denied', { reason: 'lastSuperAdmin' });
            return fail(res, 409, 'lastSuperAdmin');
        }
        await store.transaction([
            ['DELETE FROM munetios_org_members WHERE org_id = ? AND account_id = ?', [req.org.id, user.id]],
            ['UPDATE munetios_org_devices SET assigned_account_id = NULL WHERE org_id = ? AND assigned_account_id = ?', [req.org.id, user.id]],
            store.auditStatement(req.org.id, req.account, 'user.remove', { type: 'user', id: user.id, label: user.email }),
        ]);
        onPolicyChange(req.org.id);
        res.json({ ok: true });
    });

    // Deletes a managed account and everything the account database holds for it. Needs the email typed back.
    router.post('/orgs/:orgId/users/:accountId/delete', small, signedIn, withOrg('users.delete'), perAccount('sensitive'), async (req, res) => {
        const user = await targetMember(req, res);
        if (!user || !protectSuper(req, res, user)) return;
        if (user.kind !== 'managed') return fail(res, 409, 'personalAccount');
        if (String(req.body?.confirm || '').trim().toLowerCase() !== user.email) return fail(res, 400, 'confirmationRequired');
        if (user.id === req.account.id) return fail(res, 400, 'cannotDeleteSelf');
        if (await lastSuperAdmin(req.org.id, user.id)) {
            await audit(req, 'user.delete', { type: 'user', id: user.id, label: user.email }, 'denied', { reason: 'lastSuperAdmin' });
            return fail(res, 409, 'lastSuperAdmin');
        }
        // Drive policy "transfer files on removal": the account's Drive files (not Locked files) move to another member first.
        const effective = await store.effectiveFor(req.org, user.id);
        if (effective?.policies.drive.transferOnRemoval) {
            const toId = String(req.body?.transferTo || '');
            const recipient = ACCOUNT_ID.test(toId) && toId !== user.id ? await store.getMember(req.org.id, toId) : null;
            if (!recipient || recipient.status !== 'active') return fail(res, 400, 'transferRecipientRequired');
            if (!driveAdmin) return fail(res, 503, 'driveUnavailable');
            try {
                const moved = await driveAdmin.transferAll(user.id, toId, req.account.id);
                await audit(req, 'user.files_transfer', { type: 'user', id: user.id, label: user.email }, 'success', { to: toId, items: moved.transferred, skippedLocked: moved.skippedLocked });
            } catch (error) {
                await audit(req, 'user.files_transfer', { type: 'user', id: user.id, label: user.email }, 'failure', { reason: error.code || 'error' });
                return fail(res, error.status === 413 ? 409 : 503, error.status === 413 ? 'recipientStorageFull' : 'transferFailed');
            }
        }
        await store.transaction([
            ['UPDATE munetios_org_devices SET assigned_account_id = NULL WHERE org_id = ? AND assigned_account_id = ?', [req.org.id, user.id]],
            ['DELETE FROM munetios_accounts WHERE id = ?', [user.id]], // memberships, roles, sessions, and keys cascade
            store.auditStatement(req.org.id, req.account, 'user.delete', { type: 'user', id: user.id, label: user.email }, 'success', { kind: 'managed' }),
        ]);
        onPolicyChange(req.org.id);
        res.json({ ok: true });
    });

    router.post('/orgs/:orgId/users/bulk', small, signedIn, withOrg('users.read'), perAccount('sensitive'), async (req, res) => {
        const { action, ids } = req.body || {};
        const required = { suspend: 'users.suspend', reactivate: 'users.suspend', revokeSessions: 'users.sessions', move: 'users.update', addToGroup: 'groups.manage', remove: 'users.delete' }[action];
        if (!required || !Array.isArray(ids) || !ids.length || ids.some(id => !ACCOUNT_ID.test(String(id)))) return fail(res, 400, 'invalidRequest');
        if (!req.access.can(required)) return fail(res, 403, 'forbidden');
        if (action === 'move' && !(await validUnit(req.org.id, req.body.ouId))) return fail(res, 400, 'invalidRequest');
        const group = action === 'addToGroup' ? await store.one('SELECT id, name FROM munetios_org_groups WHERE id = ? AND org_id = ?', [String(req.body.groupId || ''), req.org.id]) : null;
        if (action === 'addToGroup' && !group) return fail(res, 400, 'invalidRequest');
        const results = [];
        for (const id of [...new Set(ids.map(String))]) {
            const user = await store.getUser(req.org.id, id);
            if (!user) { results.push({ id, error: 'notFound' }); continue; }
            if (user.roles.some(role => role.key === 'super_admin') && !req.access.isSuper && user.id !== req.account.id) { results.push({ id, error: 'forbidden' }); continue; }
            if (action === 'suspend' || action === 'reactivate') {
                if (action === 'suspend' && user.id === req.account.id) { results.push({ id, error: 'cannotSuspendSelf' }); continue; }
                if (action === 'suspend' && await lastSuperAdmin(req.org.id, id)) { results.push({ id, error: 'lastSuperAdmin' }); continue; }
                if (action === 'reactivate' && user.status === 'pending') { results.push({ id, error: 'setupPending' }); continue; }
                const status = action === 'suspend' ? 'suspended' : 'active';
                const statements = [['UPDATE munetios_org_members SET status = ?, updated_at = ? WHERE org_id = ? AND account_id = ?', [status, Date.now(), req.org.id, id]],
                    store.auditStatement(req.org.id, req.account, action === 'suspend' ? 'user.suspend' : 'user.reactivate', { type: 'user', id, label: user.email })];
                if (user.kind === 'managed') {
                    statements.push(['UPDATE munetios_org_managed_accounts SET status = ? WHERE account_id = ? AND org_id = ?', [status, id, req.org.id]]);
                    if (status === 'suspended') statements.push(['DELETE FROM munetios_sessions WHERE account_id = ?', [id]]);
                }
                await store.transaction(statements);
            } else if (action === 'revokeSessions') {
                if (user.kind !== 'managed') { results.push({ id, error: 'personalAccount' }); continue; }
                await revokeSessions(id);
                await audit(req, 'user.sessions_revoke', { type: 'user', id, label: user.email });
            } else if (action === 'move') {
                await store.transaction([['UPDATE munetios_org_members SET ou_id = ?, updated_at = ? WHERE org_id = ? AND account_id = ?', [req.body.ouId, Date.now(), req.org.id, id]],
                    store.auditStatement(req.org.id, req.account, 'user.move', { type: 'user', id, label: user.email }, 'success', { ouId: req.body.ouId })]);
            } else if (action === 'addToGroup') {
                if (user.groups.some(item => item.id === group.id)) { results.push({ id, ok: true }); continue; }
                await store.transaction([['INSERT INTO munetios_org_group_members (group_id, org_id, account_id, role, added_at) VALUES (?, ?, ?, \'member\', ?)', [group.id, req.org.id, id, Date.now()]],
                    store.auditStatement(req.org.id, req.account, 'group.member_add', { type: 'group', id: group.id, label: group.name }, 'success', { accountId: id })]);
            } else if (action === 'remove') {
                if (user.kind === 'managed') { results.push({ id, error: 'managedUseDelete' }); continue; }
                if (await lastSuperAdmin(req.org.id, id)) { results.push({ id, error: 'lastSuperAdmin' }); continue; }
                await store.transaction([['DELETE FROM munetios_org_members WHERE org_id = ? AND account_id = ?', [req.org.id, id]],
                    store.auditStatement(req.org.id, req.account, 'user.remove', { type: 'user', id, label: user.email })]);
            }
            results.push({ id, ok: true });
        }
        onPolicyChange(req.org.id);
        res.json({ results });
    });

    router.get('/orgs/:orgId/invitations', signedIn, withOrg('users.read'), async (req, res) => res.json({ invitations: await store.listInvitations(req.org.id) }));
    router.post('/orgs/:orgId/invitations/:id/revoke', small, signedIn, withOrg('users.create'), perAccount('write'), async (req, res) => {
        const invitation = ORG_ID.test(req.params.id) && await store.one('SELECT id, email, kind, account_id FROM munetios_org_invitations WHERE id = ? AND org_id = ? AND accepted_at IS NULL AND revoked_at IS NULL', [req.params.id, req.org.id]);
        if (!invitation) return fail(res, 404, 'notFound');
        await store.transaction([['UPDATE munetios_org_invitations SET revoked_at = ? WHERE id = ? AND org_id = ?', [Date.now(), invitation.id, req.org.id]],
            store.auditStatement(req.org.id, req.account, 'invitation.revoke', { type: 'invitation', id: invitation.id, label: invitation.email })]);
        res.json({ ok: true });
    });

    /* ================================================================ roles */

    router.get('/orgs/:orgId/roles', signedIn, withOrg('roles.read'), async (req, res) => {
        const [roles, counts] = await Promise.all([
            store.rows('SELECT id, role_key, name, description, permissions, created_at FROM munetios_org_roles WHERE org_id = ? ORDER BY role_key IS NULL, name', [req.org.id]),
            store.rows('SELECT role_id, COUNT(*) AS n FROM munetios_org_role_assignments WHERE org_id = ? GROUP BY role_id', [req.org.id]),
        ]);
        const typeCounts = await store.rows('SELECT user_type, COUNT(*) AS n FROM munetios_org_members WHERE org_id = ? GROUP BY user_type', [req.org.id]);
        res.json({
            roles: roles.map(role => ({ id: role.id, key: role.role_key || null, name: role.name, description: role.description, system: Boolean(role.role_key), permissions: JSON.parse(role.permissions), members: Number(counts.find(row => row.role_id === role.id)?.n || 0) })),
            memberRoles: userTypesFor(req.org).map(type => ({ key: type, members: Number(typeCounts.find(row => row.user_type === type)?.n || 0) })),
            permissions: PERMISSIONS,
        });
    });
    function rolePermissions(value) {
        if (!Array.isArray(value)) return null;
        const list = [...new Set(value)];
        return list.length && list.every(permission => PERMISSIONS.includes(permission)) ? list : null;
    }
    router.post('/orgs/:orgId/roles', small, signedIn, withOrg(null, { superOnly: true }), perAccount('write'), async (req, res) => {
        const name = cleanText(req.body?.name, 80, { required: true });
        const description = cleanText(req.body?.description, 300);
        const permissions = rolePermissions(req.body?.permissions);
        if (!name || description === null || !permissions || SYSTEM_ROLES.some(role => role.key === name.toLowerCase())) return fail(res, 400, 'invalidRequest');
        const id = store.newId();
        const now = Date.now();
        try {
            await store.transaction([['INSERT INTO munetios_org_roles (id, org_id, role_key, name, description, permissions, created_at, updated_at) VALUES (?, ?, NULL, ?, ?, ?, ?, ?)', [id, req.org.id, name, description, JSON.stringify(permissions), now, now]],
                store.auditStatement(req.org.id, req.account, 'role.create', { type: 'role', id, label: name }, 'success', { permissions })]);
        } catch (error) {
            if (error.code === 'ER_DUP_ENTRY') return fail(res, 409, 'duplicateName');
            throw error;
        }
        res.status(201).json({ role: { id, key: null, name, description, system: false, permissions, members: 0 } });
    });
    router.patch('/orgs/:orgId/roles/:roleId', small, signedIn, withOrg(null, { superOnly: true }), perAccount('write'), async (req, res) => {
        const role = ORG_ID.test(req.params.roleId) && await store.one('SELECT * FROM munetios_org_roles WHERE id = ? AND org_id = ?', [req.params.roleId, req.org.id]);
        if (!role) return fail(res, 404, 'notFound');
        if (role.role_key) return fail(res, 409, 'systemRole');
        const name = 'name' in (req.body || {}) ? cleanText(req.body.name, 80, { required: true }) : role.name;
        const description = 'description' in (req.body || {}) ? cleanText(req.body.description, 300) : role.description;
        const permissions = 'permissions' in (req.body || {}) ? rolePermissions(req.body.permissions) : JSON.parse(role.permissions);
        if (!name || description === null || !permissions) return fail(res, 400, 'invalidRequest');
        try {
            await store.transaction([['UPDATE munetios_org_roles SET name = ?, description = ?, permissions = ?, updated_at = ? WHERE id = ? AND org_id = ?', [name, description, JSON.stringify(permissions), Date.now(), role.id, req.org.id]],
                store.auditStatement(req.org.id, req.account, 'role.update', { type: 'role', id: role.id, label: name }, 'success', { permissions })]);
        } catch (error) {
            if (error.code === 'ER_DUP_ENTRY') return fail(res, 409, 'duplicateName');
            throw error;
        }
        res.json({ ok: true });
    });
    router.delete('/orgs/:orgId/roles/:roleId', signedIn, withOrg(null, { superOnly: true }), perAccount('write'), async (req, res) => {
        const role = ORG_ID.test(req.params.roleId) && await store.one('SELECT id, role_key, name FROM munetios_org_roles WHERE id = ? AND org_id = ?', [req.params.roleId, req.org.id]);
        if (!role) return fail(res, 404, 'notFound');
        if (role.role_key) return fail(res, 409, 'systemRole');
        await store.transaction([['DELETE FROM munetios_org_roles WHERE id = ? AND org_id = ?', [role.id, req.org.id]],
            store.auditStatement(req.org.id, req.account, 'role.delete', { type: 'role', id: role.id, label: role.name })]);
        res.json({ ok: true });
    });

    /* ================================================================ organizational units, departments, grade levels */

    router.get('/orgs/:orgId/ous', signedIn, withOrg('ous.read'), async (req, res) => {
        const [list, counts] = await Promise.all([store.units(req.org.id), store.rows('SELECT ou_id, COUNT(*) AS n FROM munetios_org_members WHERE org_id = ? GROUP BY ou_id', [req.org.id])]);
        res.json({ units: list.map(unit => ({ ...unit, members: Number(counts.find(row => row.ou_id === unit.id)?.n || 0) })) });
    });
    router.post('/orgs/:orgId/ous', small, signedIn, withOrg('ous.manage'), perAccount('write'), async (req, res) => {
        const name = cleanText(req.body?.name, 120, { required: true });
        const description = cleanText(req.body?.description, 500);
        const parentId = req.body?.parentId;
        if (!name || name.includes('/') || description === null || !(await validUnit(req.org.id, parentId))) return fail(res, 400, 'invalidRequest');
        const id = store.newId();
        try {
            await store.transaction([['INSERT INTO munetios_org_units (id, org_id, parent_id, name, description, created_at) VALUES (?, ?, ?, ?, ?, ?)', [id, req.org.id, parentId, name, description, Date.now()]],
                store.auditStatement(req.org.id, req.account, 'ou.create', { type: 'ou', id, label: name })]);
        } catch (error) {
            if (error.code === 'ER_DUP_ENTRY') return fail(res, 409, 'duplicateName');
            throw error;
        }
        res.status(201).json({ unit: { id, parentId, name, description } });
    });
    router.patch('/orgs/:orgId/ous/:id', small, signedIn, withOrg('ous.manage'), perAccount('write'), async (req, res) => {
        const list = await store.units(req.org.id);
        const unit = list.find(item => item.id === req.params.id);
        if (!unit) return fail(res, 404, 'notFound');
        const name = 'name' in (req.body || {}) ? cleanText(req.body.name, 120, { required: true }) : unit.name;
        const description = 'description' in (req.body || {}) ? cleanText(req.body.description, 500) : unit.description;
        let parentId = unit.parentId || '';
        if ('parentId' in (req.body || {})) {
            if (!unit.parentId) return fail(res, 400, 'invalidRequest'); // the root unit stays the root
            parentId = req.body.parentId;
            // A unit can't move under itself or one of its own children.
            if (!list.some(item => item.id === parentId) || unitChain(list, parentId).some(item => item.id === unit.id)) return fail(res, 400, 'invalidRequest');
        }
        if (!name || name.includes('/') || description === null) return fail(res, 400, 'invalidRequest');
        try {
            await store.transaction([['UPDATE munetios_org_units SET name = ?, description = ?, parent_id = ? WHERE id = ? AND org_id = ?', [name, description, parentId, unit.id, req.org.id]],
                store.auditStatement(req.org.id, req.account, 'ou.update', { type: 'ou', id: unit.id, label: name }, 'success', { moved: parentId !== (unit.parentId || '') })]);
        } catch (error) {
            if (error.code === 'ER_DUP_ENTRY') return fail(res, 409, 'duplicateName');
            throw error;
        }
        onPolicyChange(req.org.id);
        res.json({ ok: true });
    });
    router.delete('/orgs/:orgId/ous/:id', signedIn, withOrg('ous.manage'), perAccount('write'), async (req, res) => {
        const list = await store.units(req.org.id);
        const unit = list.find(item => item.id === req.params.id);
        if (!unit) return fail(res, 404, 'notFound');
        if (!unit.parentId) return fail(res, 409, 'rootUnit');
        if (list.some(item => item.parentId === unit.id)) return fail(res, 409, 'unitHasChildren');
        const [members, devices] = await Promise.all([
            store.one('SELECT COUNT(*) AS n FROM munetios_org_members WHERE org_id = ? AND ou_id = ?', [req.org.id, unit.id]),
            store.one('SELECT COUNT(*) AS n FROM munetios_org_devices WHERE org_id = ? AND ou_id = ?', [req.org.id, unit.id]),
        ]);
        if (Number(members.n) || Number(devices.n)) return fail(res, 409, 'unitNotEmpty');
        await store.transaction([
            ["DELETE FROM munetios_org_policies WHERE org_id = ? AND scope_type = 'ou' AND scope_id = ?", [req.org.id, unit.id]],
            ['DELETE FROM munetios_org_units WHERE id = ? AND org_id = ?', [unit.id, req.org.id]],
            store.auditStatement(req.org.id, req.account, 'ou.delete', { type: 'ou', id: unit.id, label: unit.name }),
        ]);
        res.json({ ok: true });
    });

    function simpleCollection(path, table, { read, manage, education = false, extra = [] }) {
        const guard = (req, res) => {
            if (education && req.org.type !== 'education') { fail(res, 404, 'notFound'); return false; }
            return true;
        };
        router.get('/orgs/:orgId/' + path, signedIn, withOrg(read), async (req, res) => {
            if (!guard(req, res)) return;
            const column = path === 'departments' ? 'department_id' : 'grade_level_id';
            const [list, counts] = await Promise.all([
                store.rows('SELECT * FROM ' + table + ' WHERE org_id = ? ORDER BY ' + (education ? 'position, name' : 'name'), [req.org.id]),
                store.rows('SELECT ' + column + ' AS ref, COUNT(*) AS n FROM munetios_org_members WHERE org_id = ? GROUP BY ' + column, [req.org.id]),
            ]);
            res.json({ items: list.map(row => ({ id: row.id, name: row.name, description: row.description ?? '', position: row.position ?? 0, members: Number(counts.find(item => item.ref === row.id)?.n || 0) })) });
        });
        router.post('/orgs/:orgId/' + path, small, signedIn, withOrg(manage), perAccount('write'), async (req, res) => {
            if (!guard(req, res)) return;
            const name = cleanText(req.body?.name, education ? 80 : 120, { required: true });
            const description = cleanText(req.body?.description, 500);
            if (!name || description === null) return fail(res, 400, 'invalidRequest');
            const id = store.newId();
            const position = education ? Number((await store.one('SELECT COUNT(*) AS n FROM ' + table + ' WHERE org_id = ?', [req.org.id])).n) : 0;
            try {
                await store.transaction([
                    education
                        ? ['INSERT INTO ' + table + ' (id, org_id, name, position, created_at) VALUES (?, ?, ?, ?, ?)', [id, req.org.id, name, position, Date.now()]]
                        : ['INSERT INTO ' + table + ' (id, org_id, name, description, created_at) VALUES (?, ?, ?, ?, ?)', [id, req.org.id, name, description, Date.now()]],
                    store.auditStatement(req.org.id, req.account, extra[0] + '.create', { type: extra[0], id, label: name }),
                ]);
            } catch (error) {
                if (error.code === 'ER_DUP_ENTRY') return fail(res, 409, 'duplicateName');
                throw error;
            }
            res.status(201).json({ item: { id, name, description, position, members: 0 } });
        });
        router.patch('/orgs/:orgId/' + path + '/:id', small, signedIn, withOrg(manage), perAccount('write'), async (req, res) => {
            if (!guard(req, res)) return;
            const row = ORG_ID.test(req.params.id) && await store.one('SELECT * FROM ' + table + ' WHERE id = ? AND org_id = ?', [req.params.id, req.org.id]);
            if (!row) return fail(res, 404, 'notFound');
            const name = 'name' in (req.body || {}) ? cleanText(req.body.name, education ? 80 : 120, { required: true }) : row.name;
            const description = 'description' in (req.body || {}) ? cleanText(req.body.description, 500) : row.description;
            const position = education && 'position' in (req.body || {}) ? (Number.isInteger(req.body.position) && req.body.position >= 0 ? req.body.position : null) : row.position;
            if (!name || description === null || position === null) return fail(res, 400, 'invalidRequest');
            try {
                await store.transaction([
                    education
                        ? ['UPDATE ' + table + ' SET name = ?, position = ? WHERE id = ? AND org_id = ?', [name, position, row.id, req.org.id]]
                        : ['UPDATE ' + table + ' SET name = ?, description = ? WHERE id = ? AND org_id = ?', [name, description, row.id, req.org.id]],
                    store.auditStatement(req.org.id, req.account, extra[0] + '.update', { type: extra[0], id: row.id, label: name }),
                ]);
            } catch (error) {
                if (error.code === 'ER_DUP_ENTRY') return fail(res, 409, 'duplicateName');
                throw error;
            }
            res.json({ ok: true });
        });
        router.delete('/orgs/:orgId/' + path + '/:id', signedIn, withOrg(manage), perAccount('write'), async (req, res) => {
            if (!guard(req, res)) return;
            const row = ORG_ID.test(req.params.id) && await store.one('SELECT id, name FROM ' + table + ' WHERE id = ? AND org_id = ?', [req.params.id, req.org.id]);
            if (!row) return fail(res, 404, 'notFound');
            const column = path === 'departments' ? 'department_id' : 'grade_level_id';
            await store.transaction([
                ['UPDATE munetios_org_members SET ' + column + ' = NULL WHERE org_id = ? AND ' + column + ' = ?', [req.org.id, row.id]],
                ['DELETE FROM ' + table + ' WHERE id = ? AND org_id = ?', [row.id, req.org.id]],
                store.auditStatement(req.org.id, req.account, extra[0] + '.delete', { type: extra[0], id: row.id, label: row.name }),
            ]);
            res.json({ ok: true });
        });
    }
    simpleCollection('departments', 'munetios_org_departments', { read: 'users.read', manage: 'departments.manage', extra: ['department'] });
    simpleCollection('grade-levels', 'munetios_org_grade_levels', { read: 'education.read', manage: 'education.manage', education: true, extra: ['grade_level'] });

    /* ================================================================ groups */

    router.get('/orgs/:orgId/groups', signedIn, withOrg('groups.read'), async (req, res) => {
        const q = cleanText(req.query.q, 40) || '';
        const [list, counts] = await Promise.all([
            store.rows('SELECT * FROM munetios_org_groups WHERE org_id = ?' + (q ? " AND (name LIKE ? ESCAPE '!' OR email LIKE ? ESCAPE '!')" : '') + ' ORDER BY name', q ? [req.org.id, store.like(q), store.like(q)] : [req.org.id]),
            store.rows('SELECT group_id, COUNT(*) AS n FROM munetios_org_group_members WHERE org_id = ? GROUP BY group_id', [req.org.id]),
        ]);
        res.json({ groups: list.map(row => ({ id: row.id, name: row.name, email: row.email || null, description: row.description, createdAt: Number(row.created_at), members: Number(counts.find(item => item.group_id === row.id)?.n || 0) })) });
    });
    async function groupEmail(req, value, currentId = null) {
        if (value === undefined || value === null || value === '') return { email: null };
        const email = cleanEmail(value);
        if (!email) return { error: 'invalidRequest' };
        if (!(await domainVerified(req.org.id, domainOf(email)))) return { error: 'domainNotVerified' };
        const taken = await store.one('SELECT id FROM munetios_org_groups WHERE email = ?', [email]);
        if ((taken && taken.id !== currentId) || (await store.accountByEmail(email))) return { error: 'emailInUse' };
        return { email };
    }
    router.post('/orgs/:orgId/groups', small, signedIn, withOrg('groups.manage'), perAccount('write'), async (req, res) => {
        const name = cleanText(req.body?.name, 120, { required: true });
        const description = cleanText(req.body?.description, 500);
        if (!name || description === null) return fail(res, 400, 'invalidRequest');
        const { email, error } = await groupEmail(req, req.body?.email);
        if (error) return fail(res, error === 'invalidRequest' ? 400 : 409, error);
        const id = store.newId();
        try {
            await store.transaction([['INSERT INTO munetios_org_groups (id, org_id, name, email, description, created_at) VALUES (?, ?, ?, ?, ?, ?)', [id, req.org.id, name, email, description, Date.now()]],
                store.auditStatement(req.org.id, req.account, 'group.create', { type: 'group', id, label: name })]);
        } catch (err) {
            if (err.code === 'ER_DUP_ENTRY') return fail(res, 409, 'duplicateName');
            throw err;
        }
        res.status(201).json({ group: { id, name, email, description, members: 0 } });
    });
    async function loadGroup(req, res) {
        const group = ORG_ID.test(req.params.groupId || '') && await store.one('SELECT * FROM munetios_org_groups WHERE id = ? AND org_id = ?', [req.params.groupId, req.org.id]);
        if (!group) { fail(res, 404, 'notFound'); return null; }
        return group;
    }
    router.patch('/orgs/:orgId/groups/:groupId', small, signedIn, withOrg('groups.manage'), perAccount('write'), async (req, res) => {
        const group = await loadGroup(req, res);
        if (!group) return;
        const name = 'name' in (req.body || {}) ? cleanText(req.body.name, 120, { required: true }) : group.name;
        const description = 'description' in (req.body || {}) ? cleanText(req.body.description, 500) : group.description;
        if (!name || description === null) return fail(res, 400, 'invalidRequest');
        let email = group.email;
        if ('email' in (req.body || {})) {
            const result = await groupEmail(req, req.body.email, group.id);
            if (result.error) return fail(res, result.error === 'invalidRequest' ? 400 : 409, result.error);
            email = result.email;
        }
        try {
            await store.transaction([['UPDATE munetios_org_groups SET name = ?, email = ?, description = ? WHERE id = ? AND org_id = ?', [name, email, description, group.id, req.org.id]],
                store.auditStatement(req.org.id, req.account, 'group.update', { type: 'group', id: group.id, label: name })]);
        } catch (err) {
            if (err.code === 'ER_DUP_ENTRY') return fail(res, 409, 'duplicateName');
            throw err;
        }
        onPolicyChange(req.org.id);
        res.json({ ok: true });
    });
    router.delete('/orgs/:orgId/groups/:groupId', signedIn, withOrg('groups.manage'), perAccount('write'), async (req, res) => {
        const group = await loadGroup(req, res);
        if (!group) return;
        await store.transaction([
            ["DELETE FROM munetios_org_policies WHERE org_id = ? AND scope_type = 'group' AND scope_id = ?", [req.org.id, group.id]],
            ['DELETE FROM munetios_org_groups WHERE id = ? AND org_id = ?', [group.id, req.org.id]],
            store.auditStatement(req.org.id, req.account, 'group.delete', { type: 'group', id: group.id, label: group.name }),
        ]);
        onPolicyChange(req.org.id);
        res.json({ ok: true });
    });
    router.get('/orgs/:orgId/groups/:groupId/members', signedIn, withOrg('groups.read'), async (req, res) => {
        const group = await loadGroup(req, res);
        if (!group) return;
        const list = await store.rows("SELECT gm.account_id, gm.role, gm.added_at, a.email, p.display_name, m.first_name, m.last_name, m.status FROM munetios_org_group_members gm JOIN munetios_accounts a ON a.id = gm.account_id LEFT JOIN munetios_profiles p ON p.account_id = gm.account_id JOIN munetios_org_members m ON m.org_id = gm.org_id AND m.account_id = gm.account_id WHERE gm.group_id = ? AND gm.org_id = ? ORDER BY a.email", [group.id, req.org.id]);
        res.json({ group: { id: group.id, name: group.name, email: group.email || null, description: group.description }, members: list.map(row => ({ id: String(row.account_id), email: row.email, name: row.display_name || [row.first_name, row.last_name].filter(Boolean).join(' '), role: row.role, status: row.status, addedAt: Number(row.added_at) })) });
    });
    router.post('/orgs/:orgId/groups/:groupId/members', small, signedIn, withOrg('groups.manage'), perAccount('write'), async (req, res) => {
        const group = await loadGroup(req, res);
        if (!group) return;
        const emails = Array.isArray(req.body?.emails) ? [...new Set(req.body.emails.map(cleanEmail))] : [];
        const role = req.body?.role === 'manager' ? 'manager' : 'member';
        if (!emails.length || emails.includes(null)) return fail(res, 400, 'invalidRequest');
        const results = [];
        for (const email of emails) {
            const account = await store.accountByEmail(email);
            const member = account && await store.getMember(req.org.id, account.id);
            if (!member) { results.push({ email, error: 'notMember' }); continue; }
            if (await store.one('SELECT 1 AS ok FROM munetios_org_group_members WHERE group_id = ? AND account_id = ?', [group.id, account.id])) { results.push({ email, ok: true }); continue; }
            await store.transaction([['INSERT INTO munetios_org_group_members (group_id, org_id, account_id, role, added_at) VALUES (?, ?, ?, ?, ?)', [group.id, req.org.id, account.id, role, Date.now()]],
                store.auditStatement(req.org.id, req.account, 'group.member_add', { type: 'group', id: group.id, label: group.name }, 'success', { member: email, role })]);
            results.push({ email, ok: true });
        }
        onPolicyChange(req.org.id);
        res.json({ results });
    });
    router.patch('/orgs/:orgId/groups/:groupId/members/:accountId', small, signedIn, withOrg('groups.manage'), perAccount('write'), async (req, res) => {
        const group = await loadGroup(req, res);
        if (!group) return;
        const role = req.body?.role;
        if (!['member', 'manager'].includes(role) || !ACCOUNT_ID.test(req.params.accountId)) return fail(res, 400, 'invalidRequest');
        const { changes } = await store.run('UPDATE munetios_org_group_members SET role = ? WHERE group_id = ? AND org_id = ? AND account_id = ?', [role, group.id, req.org.id, req.params.accountId]);
        if (!changes) return fail(res, 404, 'notFound');
        await audit(req, 'group.member_update', { type: 'group', id: group.id, label: group.name }, 'success', { accountId: req.params.accountId, role });
        res.json({ ok: true });
    });
    router.delete('/orgs/:orgId/groups/:groupId/members/:accountId', signedIn, withOrg('groups.manage'), perAccount('write'), async (req, res) => {
        const group = await loadGroup(req, res);
        if (!group) return;
        if (!ACCOUNT_ID.test(req.params.accountId)) return fail(res, 404, 'notFound');
        const { changes } = await store.run('DELETE FROM munetios_org_group_members WHERE group_id = ? AND org_id = ? AND account_id = ?', [group.id, req.org.id, req.params.accountId]);
        if (!changes) return fail(res, 404, 'notFound');
        await audit(req, 'group.member_remove', { type: 'group', id: group.id, label: group.name }, 'success', { accountId: req.params.accountId });
        onPolicyChange(req.org.id);
        res.json({ ok: true });
    });

    /* ================================================================ policies */

    const PERMISSION_ROOT = { apps: 'apps', security: 'security', devices: 'devices', data: 'data', education: 'education' };
    function policyAllowed(req, key) {
        const definition = POLICIES[key];
        if (!definition) return false;
        if (definition.education && req.org.type !== 'education' && !(key === 'classroom')) return false;
        return true;
    }
    async function scopeExists(req, scopeType, scopeId) {
        if (scopeType === 'org') return scopeId === '';
        if (scopeType === 'ou') return validUnit(req.org.id, scopeId);
        if (scopeType === 'group') return ORG_ID.test(scopeId) && Boolean(await store.one('SELECT 1 AS ok FROM munetios_org_groups WHERE id = ? AND org_id = ?', [scopeId, req.org.id]));
        if (scopeType === 'user') return ACCOUNT_ID.test(scopeId) && Boolean(await store.one("SELECT 1 AS ok FROM munetios_org_members WHERE org_id = ? AND account_id = ? AND kind = 'managed'", [req.org.id, scopeId]));
        return false;
    }
    router.get('/orgs/:orgId/policies/:key', signedIn, withOrg('org.read'), async (req, res) => {
        const key = req.params.key;
        if (!policyAllowed(req, key)) return fail(res, 404, 'notFound');
        if (!req.access.can(PERMISSION_ROOT[POLICIES[key].permission] + '.read')) return fail(res, 403, 'forbidden');
        const scopeType = ['org', 'ou', 'group', 'user'].includes(req.query.scopeType) ? req.query.scopeType : 'org';
        const scopeId = scopeType === 'org' ? '' : String(req.query.scopeId || '');
        if (!POLICIES[key].scopes.includes(scopeType) || !(await scopeExists(req, scopeType, scopeId))) return fail(res, 400, 'invalidRequest');
        const [rowsForKey, allUnits, groupList] = await Promise.all([store.policyRows(req.org.id, key), store.units(req.org.id), store.rows('SELECT id, name FROM munetios_org_groups WHERE org_id = ?', [req.org.id])]);
        const index = indexRows(rowsForKey);
        let member = null;
        if (scopeType === 'user') {
            const m = await store.getMember(req.org.id, scopeId);
            member = { ouId: m.ouId, groups: await store.groupsOf(req.org.id, scopeId) };
        }
        const { value, sources } = resolveScope(key, req.org.type, index, scopeType, scopeId, { units: allUnits, groups: groupList.map(g => ({ id: g.id, name: g.name })), member });
        const local = rowsForKey.find(row => row.scopeType === scopeType && row.scopeId === scopeId);
        const names = { ou: new Map(allUnits.map(unit => [unit.id, unit.name])), group: new Map(groupList.map(group => [group.id, group.name])) };
        res.json({
            definition: definitionJson(key), effective: value, sources, local: local?.value || null,
            overrides: rowsForKey.filter(row => row.scopeType !== 'org').map(row => ({ scopeType: row.scopeType, scopeId: row.scopeId, name: names[row.scopeType]?.get(row.scopeId) || '', fields: Object.keys(row.value), updatedAt: row.updatedAt })),
        });
    });
    router.put('/orgs/:orgId/policies/:key', small, signedIn, withOrg('org.read'), perAccount('write'), async (req, res) => {
        const key = req.params.key;
        if (!policyAllowed(req, key)) return fail(res, 404, 'notFound');
        if (!req.access.can(PERMISSION_ROOT[POLICIES[key].permission] + '.manage')) return fail(res, 403, 'forbidden');
        const { scopeType, value } = req.body || {};
        const scopeId = scopeType === 'org' ? '' : String(req.body?.scopeId || '');
        if (!POLICIES[key].scopes.includes(scopeType) || !(await scopeExists(req, scopeType, scopeId))) return fail(res, 400, 'invalidRequest');
        const clean = validatePolicy(key, value);
        if (!clean || (scopeType === 'org' && !Object.keys(clean).length)) return fail(res, 400, 'invalidRequest');
        const existing = (await store.policyRows(req.org.id, key)).find(row => row.scopeType === scopeType && row.scopeId === scopeId);
        // The organization level always holds a complete policy, so new fields never silently fall back.
        const merged = scopeType === 'org' ? { ...(existing?.value || {}), ...clean } : clean;
        await store.setPolicy(req.org.id, scopeType, scopeId, key, merged, req.account.id);
        await audit(req, key === 'apps' ? 'apps.access_update' : key === 'security' ? 'security.policy_update' : 'policy.update', { type: 'policy', id: key, label: key + (scopeType === 'org' ? '' : ' · ' + scopeType) }, 'success', { scopeType, scopeId, value: merged, previous: existing?.value || null });
        onPolicyChange(req.org.id);
        res.json({ ok: true, value: merged });
    });
    router.delete('/orgs/:orgId/policies/:key', signedIn, withOrg('org.read'), perAccount('write'), async (req, res) => {
        const key = req.params.key;
        if (!policyAllowed(req, key)) return fail(res, 404, 'notFound');
        if (!req.access.can(PERMISSION_ROOT[POLICIES[key].permission] + '.manage')) return fail(res, 403, 'forbidden');
        const scopeType = req.query.scopeType;
        const scopeId = String(req.query.scopeId || '');
        if (!['ou', 'group', 'user'].includes(scopeType) || !(await scopeExists(req, scopeType, scopeId))) return fail(res, 400, 'invalidRequest');
        await store.clearPolicy(req.org.id, scopeType, scopeId, key);
        await audit(req, key === 'apps' ? 'apps.access_update' : 'policy.update', { type: 'policy', id: key, label: key + ' · ' + scopeType }, 'success', { scopeType, scopeId, cleared: true });
        onPolicyChange(req.org.id);
        res.json({ ok: true });
    });

    /* ================================================================ domains */

    const domainJson = row => ({ id: row.id, domain: row.domain, kind: row.kind, status: row.status, createdAt: Number(row.created_at), verifiedAt: row.verified_at === null ? null : Number(row.verified_at), checkedAt: row.checked_at === null ? null : Number(row.checked_at), record: { type: 'TXT', host: '@', value: RECORD_PREFIX + row.token } });
    router.get('/orgs/:orgId/domains', signedIn, withOrg('domains.read'), async (req, res) => {
        const list = await store.rows('SELECT * FROM munetios_org_domains WHERE org_id = ? ORDER BY kind, domain', [req.org.id]);
        // Munetios Mail serves @munetios.com addresses only, so no email DNS records apply to custom domains yet.
        res.json({ domains: list.map(domainJson), mailCustomDomains: false });
    });
    router.post('/orgs/:orgId/domains', small, signedIn, withOrg('domains.manage'), perAccount('write'), async (req, res) => {
        const domain = normalizeDomain(req.body?.domain);
        if (!domain) return fail(res, 400, 'domainInvalid');
        const existing = await store.rows('SELECT kind FROM munetios_org_domains WHERE org_id = ?', [req.org.id]);
        const kind = existing.some(row => row.kind === 'primary') ? (req.body?.kind === 'alias' ? 'alias' : 'secondary') : 'primary';
        const claimed = await store.one('SELECT org_id FROM munetios_org_verified_domains WHERE domain = ?', [domain]);
        if (claimed && claimed.org_id !== req.org.id) return fail(res, 409, 'domainClaimed');
        const id = store.newId();
        try {
            await store.transaction([["INSERT INTO munetios_org_domains (id, org_id, domain, kind, status, token, created_at) VALUES (?, ?, ?, ?, 'pending', ?, ?)", [id, req.org.id, domain, kind, randomBytes(24).toString('base64url'), Date.now()]],
                store.auditStatement(req.org.id, req.account, 'domain.add', { type: 'domain', id, label: domain }, 'success', { kind })]);
        } catch (error) {
            if (error.code === 'ER_DUP_ENTRY') return fail(res, 409, 'domainExists');
            throw error;
        }
        res.status(201).json({ domain: domainJson(await store.one('SELECT * FROM munetios_org_domains WHERE id = ?', [id])) });
    });
    async function loadDomain(req, res) {
        const row = ORG_ID.test(req.params.id || '') && await store.one('SELECT * FROM munetios_org_domains WHERE id = ? AND org_id = ?', [req.params.id, req.org.id]);
        if (!row) { fail(res, 404, 'notFound'); return null; }
        return row;
    }
    router.post('/orgs/:orgId/domains/:id/verify', small, signedIn, withOrg('domains.manage'), throttle('verify', req => 'v:' + req.params.orgId), async (req, res) => {
        const row = await loadDomain(req, res);
        if (!row) return;
        if (row.status === 'verified') return res.json({ domain: domainJson(row) });
        const now = Date.now();
        let found;
        try { found = await verifyDomainToken(resolveTxt, row.domain, row.token); }
        catch {
            await audit(req, 'domain.verify', { type: 'domain', id: row.id, label: row.domain }, 'failure', { reason: 'dnsUnavailable' });
            return fail(res, 503, 'dnsUnavailable');
        }
        await store.run('UPDATE munetios_org_domains SET checked_at = ? WHERE id = ? AND org_id = ?', [now, row.id, req.org.id]);
        if (!found) {
            await audit(req, 'domain.verify', { type: 'domain', id: row.id, label: row.domain }, 'failure', { reason: 'recordNotFound' });
            return fail(res, 409, 'recordNotFound');
        }
        try {
            // The verified-domain table's primary key is the domain: a second organization can never claim it.
            await store.transaction([
                ['INSERT INTO munetios_org_verified_domains (domain, org_id, verified_at) VALUES (?, ?, ?)', [row.domain, req.org.id, now]],
                ["UPDATE munetios_org_domains SET status = 'verified', verified_at = ? WHERE id = ? AND org_id = ?", [now, row.id, req.org.id]],
                store.auditStatement(req.org.id, req.account, 'domain.verify', { type: 'domain', id: row.id, label: row.domain }),
            ]);
        } catch (error) {
            if (error.code === 'ER_DUP_ENTRY') {
                await audit(req, 'domain.verify', { type: 'domain', id: row.id, label: row.domain }, 'failure', { reason: 'domainClaimed' });
                return fail(res, 409, 'domainClaimed');
            }
            throw error;
        }
        res.json({ domain: domainJson(await store.one('SELECT * FROM munetios_org_domains WHERE id = ?', [row.id])) });
    });
    router.patch('/orgs/:orgId/domains/:id', small, signedIn, withOrg('domains.manage'), perAccount('write'), async (req, res) => {
        const row = await loadDomain(req, res);
        if (!row) return;
        const kind = req.body?.kind;
        if (!['primary', 'secondary', 'alias'].includes(kind)) return fail(res, 400, 'invalidRequest');
        if (kind === 'primary' && row.status !== 'verified') return fail(res, 409, 'domainNotVerified');
        if (row.kind === 'primary' && kind !== 'primary') return fail(res, 409, 'primaryRequired');
        const statements = [];
        if (kind === 'primary') statements.push(["UPDATE munetios_org_domains SET kind = 'secondary' WHERE org_id = ? AND kind = 'primary'", [req.org.id]]);
        statements.push(['UPDATE munetios_org_domains SET kind = ? WHERE id = ? AND org_id = ?', [kind, row.id, req.org.id]],
            store.auditStatement(req.org.id, req.account, 'domain.update', { type: 'domain', id: row.id, label: row.domain }, 'success', { kind }));
        await store.transaction(statements);
        res.json({ ok: true });
    });
    router.delete('/orgs/:orgId/domains/:id', signedIn, withOrg('domains.manage'), perAccount('write'), async (req, res) => {
        const row = await loadDomain(req, res);
        if (!row) return;
        // Accounts and group addresses on the domain must move first, so nobody is left on an unowned domain.
        const suffix = '%@' + row.domain.replace(/[!%_]/g, '!$&');
        const [users, groups] = await Promise.all([
            store.one("SELECT COUNT(*) AS n FROM munetios_org_members m JOIN munetios_accounts a ON a.id = m.account_id WHERE m.org_id = ? AND m.kind = 'managed' AND a.email LIKE ? ESCAPE '!'", [req.org.id, suffix]),
            store.one("SELECT COUNT(*) AS n FROM munetios_org_groups WHERE org_id = ? AND email LIKE ? ESCAPE '!'", [req.org.id, suffix]),
        ]);
        if (Number(users.n) || Number(groups.n)) return fail(res, 409, 'domainInUse', { users: Number(users.n), groups: Number(groups.n) });
        const others = await store.rows("SELECT id FROM munetios_org_domains WHERE org_id = ? AND id <> ? AND status = 'verified' ORDER BY created_at", [req.org.id, row.id]);
        const statements = [
            ['DELETE FROM munetios_org_verified_domains WHERE domain = ? AND org_id = ?', [row.domain, req.org.id]],
            ['DELETE FROM munetios_org_domains WHERE id = ? AND org_id = ?', [row.id, req.org.id]],
            store.auditStatement(req.org.id, req.account, 'domain.remove', { type: 'domain', id: row.id, label: row.domain }),
        ];
        if (row.kind === 'primary' && others.length) statements.push(["UPDATE munetios_org_domains SET kind = 'primary' WHERE id = ? AND org_id = ?", [others[0].id, req.org.id]]);
        await store.transaction(statements);
        res.json({ ok: true });
    });

    /* ================================================================ devices */

    const deviceJson = row => ({ id: row.id, name: row.name, platform: row.platform, serial: row.serial, assetTag: row.asset_tag, assignedAccountId: row.assigned_account_id === null ? null : String(row.assigned_account_id), assignedEmail: row.email || null,
        ouId: row.ou_id, status: row.status, source: row.source, externalId: row.external_id || null, notes: row.notes, enrolledAt: Number(row.enrolled_at), lastSeenAt: row.last_seen_at === null ? null : Number(row.last_seen_at), updatedAt: Number(row.updated_at) });
    router.get('/orgs/:orgId/devices', signedIn, withOrg('devices.read'), async (req, res) => {
        const q = cleanText(req.query.q, 40) || '';
        const where = ['d.org_id = ?'], params = [req.org.id];
        if (q) { where.push("(d.name LIKE ? ESCAPE '!' OR d.serial LIKE ? ESCAPE '!' OR d.asset_tag LIKE ? ESCAPE '!' OR a.email LIKE ? ESCAPE '!')"); params.push(...Array(4).fill(store.like(q))); }
        if (['active', 'retired'].includes(req.query.status)) { where.push('d.status = ?'); params.push(req.query.status); }
        if (['manual', 'webfilter'].includes(req.query.source)) { where.push('d.source = ?'); params.push(req.query.source); }
        if (ORG_ID.test(req.query.ouId || '')) { where.push('d.ou_id = ?'); params.push(req.query.ouId); }
        const { page, pageSize } = pageParams(req.query);
        const from = ' FROM munetios_org_devices d LEFT JOIN munetios_accounts a ON a.id = d.assigned_account_id WHERE ' + where.join(' AND ');
        const total = Number((await store.one('SELECT COUNT(*) AS n' + from, params)).n);
        const list = await store.rows('SELECT d.*, a.email' + from + ' ORDER BY d.status, d.name LIMIT ' + pageSize + ' OFFSET ' + (page - 1) * pageSize, params);
        res.json({ total, devices: list.map(deviceJson) });
    });
    async function deviceFields(req, body, partial) {
        const out = {};
        if ('name' in body || !partial) { out.name = cleanText(body.name, 120, { required: true }); if (!out.name) return null; }
        if ('platform' in body || !partial) { if (!PLATFORMS.includes(body.platform)) return null; out.platform = body.platform; }
        for (const [field, max] of [['serial', 120], ['assetTag', 120], ['notes', 500]]) if (field in body || !partial) { out[field] = cleanText(body[field], max); if (out[field] === null) return null; }
        if ('ouId' in body || !partial) { const ouId = body.ouId || (await store.rootUnit(req.org.id)).id; if (!(await validUnit(req.org.id, ouId))) return null; out.ouId = ouId; }
        if ('assignedAccountId' in body) {
            const id = body.assignedAccountId;
            if (id !== null && id !== '' && !(ACCOUNT_ID.test(String(id)) && await store.getMember(req.org.id, String(id)))) return null;
            out.assignedAccountId = id ? String(id) : null;
        }
        return out;
    }
    router.post('/orgs/:orgId/devices', small, signedIn, withOrg('devices.manage'), perAccount('write'), async (req, res) => {
        const fields = await deviceFields(req, req.body || {}, false);
        if (!fields) return fail(res, 400, 'invalidRequest');
        const policy = resolvePolicy('devices', req.org.type, indexRows(await store.policyRows(req.org.id, 'devices')), { units: unitChain(await store.units(req.org.id), fields.ouId) }).value;
        if (policy.requireAssetTag && !fields.assetTag) return fail(res, 400, 'assetTagRequired');
        const id = store.newId();
        const now = Date.now();
        await store.transaction([['INSERT INTO munetios_org_devices (id, org_id, name, platform, serial, asset_tag, assigned_account_id, ou_id, status, source, external_id, notes, enrolled_by, enrolled_at, last_seen_at, updated_at) ' +
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', 'manual', NULL, ?, ?, ?, NULL, ?)", [id, req.org.id, fields.name, fields.platform, fields.serial, fields.assetTag, fields.assignedAccountId ?? null, fields.ouId, fields.notes, req.account.id, now, now]],
        store.auditStatement(req.org.id, req.account, 'device.enroll', { type: 'device', id, label: fields.name }, 'success', { platform: fields.platform })]);
        res.status(201).json({ device: deviceJson(await store.one('SELECT d.*, a.email FROM munetios_org_devices d LEFT JOIN munetios_accounts a ON a.id = d.assigned_account_id WHERE d.id = ?', [id])) });
    });
    async function loadDevice(req, res) {
        const row = ORG_ID.test(req.params.id || '') && await store.one('SELECT * FROM munetios_org_devices WHERE id = ? AND org_id = ?', [req.params.id, req.org.id]);
        if (!row) { fail(res, 404, 'notFound'); return null; }
        return row;
    }
    router.patch('/orgs/:orgId/devices/:id', small, signedIn, withOrg('devices.manage'), perAccount('write'), async (req, res) => {
        const row = await loadDevice(req, res);
        if (!row) return;
        const fields = await deviceFields(req, req.body || {}, true);
        if (!fields || !Object.keys(fields).length) return fail(res, 400, 'invalidRequest');
        const columns = { name: 'name', platform: 'platform', serial: 'serial', assetTag: 'asset_tag', notes: 'notes', ouId: 'ou_id', assignedAccountId: 'assigned_account_id' };
        await store.transaction([['UPDATE munetios_org_devices SET ' + Object.keys(fields).map(field => columns[field] + ' = ?').join(', ') + ', updated_at = ? WHERE id = ? AND org_id = ?', [...Object.values(fields), Date.now(), row.id, req.org.id]],
            store.auditStatement(req.org.id, req.account, 'device.update', { type: 'device', id: row.id, label: fields.name || row.name }, 'success', { fields: Object.keys(fields) })]);
        res.json({ ok: true });
    });
    for (const [path, status, action] of [['retire', 'retired', 'device.retire'], ['restore', 'active', 'device.restore']]) {
        router.post('/orgs/:orgId/devices/:id/' + path, small, signedIn, withOrg('devices.manage'), perAccount('write'), async (req, res) => {
            const row = await loadDevice(req, res);
            if (!row) return;
            await store.transaction([['UPDATE munetios_org_devices SET status = ?, updated_at = ? WHERE id = ? AND org_id = ?', [status, Date.now(), row.id, req.org.id]],
                store.auditStatement(req.org.id, req.account, action, { type: 'device', id: row.id, label: row.name })]);
            res.json({ ok: true });
        });
    }
    router.delete('/orgs/:orgId/devices/:id', signedIn, withOrg('devices.manage'), perAccount('write'), async (req, res) => {
        const row = await loadDevice(req, res);
        if (!row) return;
        await store.transaction([['DELETE FROM munetios_org_devices WHERE id = ? AND org_id = ?', [row.id, req.org.id]],
            store.auditStatement(req.org.id, req.account, 'device.remove', { type: 'device', id: row.id, label: row.name })]);
        res.json({ ok: true });
    });
    // Managed browsers reported by the organization's linked WebFilter workspace. The console reads them with the
    // administrator's own WebFilter access and records the inventory here (names, platforms, last seen only).
    router.post('/orgs/:orgId/devices/webfilter-sync', medium, signedIn, withOrg('devices.manage'), perAccount('write'), async (req, res) => {
        const list = Array.isArray(req.body?.devices) ? req.body.devices : null;
        if (!list || !req.org.settings.integrations?.webfilterOrgId) return fail(res, 400, 'invalidRequest');
        const root = await store.rootUnit(req.org.id);
        const now = Date.now();
        let added = 0, updated = 0;
        for (const device of list) {
            const externalId = typeof device?.id === 'string' && /^[A-Za-z0-9_.:-]{1,120}$/.test(device.id) ? device.id : null;
            const name = cleanText(device?.name, 120) || externalId;
            const platform = PLATFORMS.includes(device?.platform) ? device.platform : 'other';
            const lastSeen = Number.isSafeInteger(device?.lastSeen) && device.lastSeen > 0 && device.lastSeen <= now + DAY ? device.lastSeen : null;
            if (!externalId) continue;
            const existing = await store.one("SELECT id FROM munetios_org_devices WHERE org_id = ? AND source = 'webfilter' AND external_id = ?", [req.org.id, externalId]);
            if (existing) {
                await store.run('UPDATE munetios_org_devices SET name = ?, platform = ?, last_seen_at = ?, updated_at = ? WHERE id = ? AND org_id = ?', [name, platform, lastSeen, now, existing.id, req.org.id]);
                updated++;
            } else {
                await store.run("INSERT INTO munetios_org_devices (id, org_id, name, platform, serial, asset_tag, assigned_account_id, ou_id, status, source, external_id, notes, enrolled_by, enrolled_at, last_seen_at, updated_at) VALUES (?, ?, ?, ?, '', '', NULL, ?, 'active', 'webfilter', ?, '', ?, ?, ?, ?)",
                    [store.newId(), req.org.id, name, platform, root.id, externalId, req.account.id, now, lastSeen, now]);
                added++;
            }
        }
        await audit(req, 'device.webfilter_sync', { type: 'device', label: 'WebFilter' }, 'success', { added, updated });
        res.json({ added, updated });
    });

    /* ================================================================ security: sessions */

    router.get('/orgs/:orgId/sessions', signedIn, withOrg('security.read'), async (req, res) => {
        const { page, pageSize } = pageParams(req.query);
        const from = " FROM munetios_sessions s JOIN munetios_org_members m ON m.account_id = s.account_id JOIN munetios_accounts a ON a.id = s.account_id LEFT JOIN munetios_session_devices d ON d.token_hash = s.token_hash WHERE m.org_id = ? AND m.kind = 'managed'";
        const total = Number((await store.one('SELECT COUNT(*) AS n' + from, [req.org.id])).n);
        const list = await store.rows('SELECT s.token_hash, s.created_at, s.account_id, a.email, d.device' + from + ' ORDER BY s.created_at DESC LIMIT ' + pageSize + ' OFFSET ' + (page - 1) * pageSize, [req.org.id]);
        res.json({ total, sessions: list.map(row => ({ id: row.token_hash.slice(0, 16), accountId: String(row.account_id), email: row.email, device: row.device || 'Browser|Unknown', createdAt: new Date(row.created_at).getTime() })) });
    });

    /* ================================================================ reporting */

    function auditFilters(query) {
        return {
            q: cleanText(query.q, 40) || '',
            action: /^[a-z_.]{1,64}$/.test(query.action || '') ? query.action : '',
            result: ['success', 'failure', 'denied', 'partial'].includes(query.result) ? query.result : '',
            from: intParam(query.from, 0, 0, 8.64e15),
            to: intParam(query.to, 0, 0, 8.64e15),
        };
    }
    router.get('/orgs/:orgId/audit', signedIn, withOrg('audit.read'), async (req, res) => {
        res.json(await store.auditPage(req.org.id, { ...auditFilters(req.query), ...pageParams(req.query) }));
    });
    router.get('/orgs/:orgId/reports/accounts', signedIn, withOrg('reports.read'), async (req, res) => {
        const now = Date.now();
        const rows = await store.rows('SELECT m.status, m.kind, m.user_type, act.last_active_at, sec.totp_enabled FROM munetios_org_members m LEFT JOIN munetios_account_activity act ON act.account_id = m.account_id LEFT JOIN munetios_account_security sec ON sec.account_id = m.account_id WHERE m.org_id = ?', [req.org.id]);
        const activeWithin = days => rows.filter(row => row.status === 'active' && Number(row.last_active_at || 0) >= now - days * DAY).length;
        const byType = {};
        for (const row of rows) byType[row.user_type] = (byType[row.user_type] || 0) + 1;
        res.json({
            total: rows.length, active7: activeWithin(7), active30: activeWithin(30), active90: activeWithin(90),
            neverSignedIn: rows.filter(row => row.status === 'pending').length, suspended: rows.filter(row => row.status === 'suspended').length,
            managed: rows.filter(row => row.kind === 'managed').length, personal: rows.filter(row => row.kind === 'personal').length,
            twoStep: rows.filter(row => Number(row.totp_enabled || 0)).length, byType,
        });
    });
    router.get('/orgs/:orgId/reports/apps', signedIn, withOrg('reports.read'), async (req, res) => {
        const members = await store.rows("SELECT account_id FROM munetios_org_members WHERE org_id = ? AND kind = 'managed' AND status = 'active'", [req.org.id]);
        const ids = members.map(row => String(row.account_id));
        const access = Object.fromEntries(APP_IDS.map(id => [id, 0]));
        for (const id of ids) {
            const effective = await store.effectiveFor(req.org, id);
            for (const app of APP_IDS) if (effective.policies.apps[app]) access[app]++;
        }
        let drive = null;
        if (driveAdmin && ids.length) {
            try { drive = [...(await driveAdmin.usage(ids)).values()].reduce((a, b) => a + b, 0); } catch { drive = null; }
        }
        res.json({ managedUsers: ids.length, access, syncItems: await store.syncAppCounts(ids), driveBytes: drive });
    });
    router.get('/orgs/:orgId/reports/security', signedIn, withOrg('reports.read'), async (req, res) => {
        const since = Date.now() - 30 * DAY;
        const events = await store.rows("SELECT action, result, COUNT(*) AS n FROM munetios_org_audit WHERE org_id = ? AND created_at >= ? AND (action LIKE 'security.%' OR action LIKE 'user.sessions%' OR action LIKE 'user.password%' OR action LIKE 'user.suspend' OR action LIKE 'user.roles%' OR action = 'access.denied' OR action LIKE 'domain.%') GROUP BY action, result", [req.org.id, since]);
        const sessions = await store.one("SELECT COUNT(*) AS n FROM munetios_sessions s JOIN munetios_org_members m ON m.account_id = s.account_id WHERE m.org_id = ? AND m.kind = 'managed'", [req.org.id]);
        res.json({ since, events: events.map(row => ({ action: row.action, result: row.result, count: Number(row.n) })), activeSessions: Number(sessions.n), alerts: await alerts(req.org) });
    });

    /* ================================================================ data and privacy */

    router.get('/orgs/:orgId/storage', signedIn, withOrg('data.read'), async (req, res) => {
        const { page, pageSize } = pageParams(req.query);
        const all = await store.rows("SELECT m.account_id, a.email FROM munetios_org_members m JOIN munetios_accounts a ON a.id = m.account_id WHERE m.org_id = ? AND m.kind = 'managed' ORDER BY a.email", [req.org.id]);
        const ids = all.map(row => String(row.account_id));
        const sync = await store.syncUsage(ids);
        let drive = new Map(), driveAvailable = Boolean(driveAdmin);
        if (driveAdmin && ids.length) { try { drive = await driveAdmin.usage(ids); } catch { driveAvailable = false; } }
        const people = all.map(row => ({ id: String(row.account_id), email: row.email, syncBytes: sync.get(String(row.account_id)) || 0, driveBytes: drive.get(String(row.account_id)) || 0 }))
            .sort((a, b) => (b.syncBytes + b.driveBytes) - (a.syncBytes + a.driveBytes));
        res.json({
            total: people.length, driveAvailable,
            totals: { syncBytes: people.reduce((sum, p) => sum + p.syncBytes, 0), driveBytes: people.reduce((sum, p) => sum + p.driveBytes, 0) },
            people: people.slice((page - 1) * pageSize, page * pageSize),
        });
    });

    const exportsCsv = {
        async users(org) {
            const departments = new Map((await store.rows('SELECT id, name FROM munetios_org_departments WHERE org_id = ?', [org.id])).map(row => [row.id, row.name]));
            const unitList = await store.units(org.id);
            const path = id => unitChain(unitList, id).map(unit => unit.name).join('/');
            const all = [];
            for (let page = 1; ; page++) {
                const { users } = await store.listUsers(org.id, { page, pageSize: 100 });
                all.push(...users);
                if (users.length < 100) break;
            }
            return toCsv(['email', 'first name', 'last name', 'user type', 'account type', 'status', 'organizational unit', 'department', 'title', 'employee id', 'roles', 'two-step verification', 'last active'],
                all.map(user => [user.email, user.firstName, user.lastName, user.userType, user.kind, user.status, path(user.ouId), departments.get(user.departmentId) || '', user.title, user.employeeId,
                    user.roles.map(role => role.key || role.name).join(' '), user.twoStep ? 'on' : 'off', user.lastActiveAt ? new Date(user.lastActiveAt).toISOString() : '']));
        },
        async groups(org) {
            const list = await store.rows('SELECT g.name, g.email, g.description, a.email AS member, gm.role FROM munetios_org_groups g LEFT JOIN munetios_org_group_members gm ON gm.group_id = g.id LEFT JOIN munetios_accounts a ON a.id = gm.account_id WHERE g.org_id = ? ORDER BY g.name, a.email', [org.id]);
            return toCsv(['group', 'group email', 'description', 'member', 'member role'], list.map(row => [row.name, row.email || '', row.description, row.member || '', row.role || '']));
        },
        async devices(org) {
            const list = await store.rows('SELECT d.*, a.email FROM munetios_org_devices d LEFT JOIN munetios_accounts a ON a.id = d.assigned_account_id WHERE d.org_id = ? ORDER BY d.name', [org.id]);
            return toCsv(['name', 'platform', 'serial', 'asset tag', 'assigned to', 'status', 'source', 'enrolled', 'last seen'],
                list.map(row => [row.name, row.platform, row.serial, row.asset_tag, row.email || '', row.status, row.source, new Date(Number(row.enrolled_at)).toISOString(), row.last_seen_at ? new Date(Number(row.last_seen_at)).toISOString() : '']));
        },
        async audit(org, query) {
            const events = [];
            const filters = auditFilters(query);
            for (let page = 1; ; page++) {
                const result = await store.auditPage(org.id, { ...filters, page, pageSize: 100 });
                events.push(...result.events);
                if (result.events.length < 100) break;
            }
            return toCsv(['time (UTC)', 'actor', 'action', 'target type', 'target', 'result', 'details'],
                events.map(event => [new Date(event.createdAt).toISOString(), event.actorEmail, event.action, event.targetType, event.targetLabel, event.result, JSON.stringify(event.details)]));
        },
    };
    router.get('/orgs/:orgId/exports/:file', signedIn, withOrg('data.export'), async (req, res) => {
        const kind = /^(users|groups|devices|audit)\.csv$/.exec(req.params.file)?.[1];
        if (!kind) return fail(res, 404, 'notFound');
        if (kind === 'audit' && !req.access.can('audit.read')) return fail(res, 403, 'forbidden');
        const csv = await exportsCsv[kind](req.org, req.query);
        await audit(req, 'data.export', { type: 'export', id: kind, label: kind + '.csv' });
        res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${kind}.csv"` }).send('﻿' + csv);
    });

    /* ================================================================ integrations and support */

    router.put('/orgs/:orgId/integrations/:name', small, signedIn, withOrg('org.read'), perAccount('write'), async (req, res) => {
        const name = req.params.name;
        const permission = { classroom: 'education.manage', webfilter: 'webfilter.manage' }[name];
        if (!permission) return fail(res, 404, 'notFound');
        if (!req.access.can(permission)) return fail(res, 403, 'forbidden');
        const id = req.body?.id;
        const valid = id === null || (name === 'classroom' ? typeof id === 'string' && /^[A-Za-z0-9_-]{6,40}$/.test(id) : typeof id === 'string' && /^[0-9a-f-]{36}$/.test(id));
        if (!valid) return fail(res, 400, 'invalidRequest');
        const key = name === 'classroom' ? 'classroomSchoolId' : 'webfilterOrgId';
        const settings = { ...req.org.settings, integrations: { ...(req.org.settings.integrations || {}), [key]: id } };
        await store.updateOrg(req.org.id, { settings });
        await audit(req, 'integration.' + (id ? 'link' : 'unlink'), { type: 'integration', id: name, label: name }, 'success', { id });
        res.json({ ok: true, integrations: settings.integrations });
    });

    router.get('/orgs/:orgId/support', signedIn, withOrg('org.read'), async (req, res) => {
        const started = Date.now();
        await store.one('SELECT 1 AS ok FROM munetios_orgs WHERE id = ?', [req.org.id]);
        res.json({ database: { ok: true, latencyMs: Date.now() - started }, drive: Boolean(driveAdmin), mail: Boolean(env.MAIL_BRIDGE_SECRET && (env.MAIL_WORKER_URL || env.MUNETIOS_MAIL)), contactEmail: req.org.contactEmail, organizationId: req.org.id });
    });

    router.use((error, req, res, next) => {
        if (res.headersSent) return next(error);
        if (error.type === 'entity.too.large') return fail(res, 413, 'tooLarge');
        if (error.type === 'entity.parse.failed') return fail(res, 400, 'invalidRequest');
        if (error.message === 'AUTH_NOT_CONFIGURED') return fail(res, 503, 'unavailable');
        console.error('Munetios Admin request failed.', error.code || error.name);
        return fail(res, 500, 'serverError');
    });
    return router;
}

module.exports = { createAdminRouter, LANGUAGES, PLATFORMS };
