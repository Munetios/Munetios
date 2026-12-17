'use strict';
/*
 * Server-side enforcement of organization policies for organization-managed accounts.
 *
 * Mounted in front of each app's API (locally in server.js, on Cloudflare in the account Worker and its Durable
 * Objects). For a managed account it checks, on every request:
 *   - the account isn't suspended or still waiting for setup
 *   - the session is younger than the organization's maximum session length (older sessions end)
 *   - two-step verification is on when the organization requires it
 *   - the app is turned on for the account (organization → units → groups → user)
 * and then app-specific rules: Drive external sharing and public links, OmniWrite/Sheets external collaboration,
 * Meet guest access and meeting creation, Classroom class creation, and the student safety settings.
 *
 * Personal Munetios accounts that joined an organization keep control of their own apps and data, so these checks
 * don't apply to them. Requests without a session pass through: each app still applies its own sign-in rules.
 */
const express = require('express');
const { appForSyncKey } = require('./store');

const CACHE_MS = 30_000;

function createEnforcement({ auth, store }) {
    const cache = new Map();

    function invalidate(orgId) {
        for (const [key, entry] of cache) if (!orgId || entry.orgId === orgId) cache.delete(key);
    }

    async function load(accountId) {
        const now = Date.now();
        for (const [key, entry] of cache) if (entry.until <= now) cache.delete(key);
        const cached = cache.get(accountId);
        if (cached) return cached.context;
        const managed = await store.managedOrgFor(accountId);
        let context = { managed: false };
        if (managed) {
            const org = await store.getOrg(managed.org_id);
            const effective = org && await store.effectiveFor(org, accountId);
            const security = await store.one('SELECT totp_enabled FROM munetios_account_security WHERE account_id = ?', [accountId]);
            const domains = await store.rows('SELECT domain FROM munetios_org_verified_domains WHERE org_id = ?', [managed.org_id]);
            context = {
                managed: true, org, status: managed.status, member: effective?.member || null, policies: effective?.policies || null,
                twoStep: Boolean(Number(security?.totp_enabled || 0)), domains: domains.map(row => row.domain.toLowerCase()),
            };
        }
        cache.set(accountId, { until: now + CACHE_MS, orgId: managed?.org_id || null, context });
        return context;
    }

    const deny = (res, status, error) => res.status(status).set('Cache-Control', 'no-store').json({ error });

    // Shared checks for every app. Returns true when the request may continue.
    async function admit(req, res, app) {
        const session = await auth.sessionDetails(req);
        if (!session) return { ok: true, context: null };
        const context = await load(session.accountId);
        if (!context.managed) return { ok: true, context };
        if (context.status !== 'active' || !context.member || context.member.status !== 'active' || !context.policies) {
            deny(res, 403, 'accountSuspended');
            return { ok: false };
        }
        const maxAge = context.policies.security.sessionHours * 3600000;
        if (session.createdAt && Date.now() - session.createdAt > maxAge) {
            await auth.endSessionByHash(session.tokenHash);
            deny(res, 401, 'signedOut');
            return { ok: false };
        }
        if (context.policies.security.twoStepRequired && !context.twoStep) {
            deny(res, 403, 'twoStepRequired');
            return { ok: false };
        }
        if (app && context.policies.apps[app] === false) {
            deny(res, 403, 'appDisabledByOrganization');
            return { ok: false };
        }
        return { ok: true, context, session };
    }

    function gate(app, rules = []) {
        return async (req, res, next) => {
            try {
                const result = await admit(req, res, typeof app === 'function' ? app(req) : app);
                if (!result.ok) return;
                req.organizationPolicy = result.context?.managed ? result.context : null;
                for (const rule of rules) {
                    if (!rule.match(req)) continue;
                    if (rule.parse) await new Promise((resolve, reject) => rule.parse(req, res, error => (error ? reject(error) : resolve())));
                    if (!req.organizationPolicy) break;
                    const error = await rule.check(req, req.organizationPolicy);
                    if (error) return deny(res, 403, error);
                }
                next();
            } catch (error) {
                if (error.type === 'entity.too.large') return deny(res, 413, 'tooLarge');
                if (error.type === 'entity.parse.failed') return deny(res, 400, 'invalidRequest');
                next(error);
            }
        };
    }

    const isStudent = context => context.org.type === 'education' && context.member.userType === 'student';
    const studentLocked = context => isStudent(context) && context.policies.students?.restrictedMode;
    // Internal people: members of the same organization, or addresses on its verified domains.
    async function internal(context, email) {
        const address = String(email || '').trim().toLowerCase();
        if (!address.includes('@')) return false;
        if (context.domains.includes(address.slice(address.lastIndexOf('@') + 1))) return true;
        const row = await store.one('SELECT 1 AS ok FROM munetios_org_members m JOIN munetios_accounts a ON a.id = m.account_id WHERE m.org_id = ? AND a.email = ?', [context.org.id, address]);
        return Boolean(row);
    }
    const json = limit => express.json({ limit, strict: true });

    const driveRules = [
        { // Sharing a Drive item with a person
            match: req => req.method === 'POST' && /^\/items\/[^/]+\/permissions\/?$/.test(req.path), parse: json('64kb'),
            async check(req, context) {
                const external = !(await internal(context, req.body?.email));
                if (!external) return null;
                if (context.policies.drive.externalSharing === 'internal') return 'externalSharingBlocked';
                if (isStudent(context) && (studentLocked(context) || !context.policies.students?.externalSharing)) return 'externalSharingBlocked';
                return null;
            },
        },
        { // Creating a public link
            match: req => req.method === 'POST' && /^\/items\/[^/]+\/links\/?$/.test(req.path),
            check: (req, context) => (!context.policies.drive.publicLinks || studentLocked(context) ? 'publicLinksBlocked' : null),
        },
    ];
    const collabRules = [{
        match: req => req.method === 'POST' && /^\/documents\/[^/]+\/members\/?$/.test(req.path), parse: json('64kb'),
        async check(req, context) {
            if (await internal(context, req.body?.email)) return null;
            if (context.policies.docs.externalCollaboration === 'internal') return 'externalSharingBlocked';
            if (isStudent(context) && (studentLocked(context) || !context.policies.students?.externalSharing)) return 'externalSharingBlocked';
            return null;
        },
    }];
    const guestsAllowed = context => context.policies.meet.guestAccess && !studentLocked(context);
    const meetRules = [
        {
            match: req => req.method === 'POST' && /^\/meetings\/?$/.test(req.path), parse: json('64kb'),
            check(req, context) {
                if (context.policies.meet.whoCanCreate === 'staff' && isStudent(context)) return 'meetCreationBlocked';
                if (isStudent(context) && (studentLocked(context) || !context.policies.students?.meetCreation)) return 'meetCreationBlocked';
                if (!guestsAllowed(context) && req.body && typeof req.body === 'object') {
                    req.body.settings = { ...(req.body.settings && typeof req.body.settings === 'object' ? req.body.settings : {}), guests: false };
                }
                return null;
            },
        },
        {
            match: req => req.method === 'POST' && /^\/meetings\/[^/]+\/update\/?$/.test(req.path), parse: json('64kb'),
            check: (req, context) => (!guestsAllowed(context) && req.body?.settings?.guests === true ? 'guestAccessBlocked' : null),
        },
    ];
    const classroomRules = [{
        match: req => req.method === 'POST' && /^\/classes\/?$/.test(req.path),
        check(req, context) {
            const who = context.policies.classroom?.whoCanCreate || 'everyone';
            const type = context.member.userType;
            if (who === 'teachers' && type !== 'teacher') return 'classCreationBlocked';
            if (who === 'staff' && !['teacher', 'staff'].includes(type)) return 'classCreationBlocked';
            return null;
        },
    }];
    // Mounted at /api/auth/sync. The shared encrypted sync API carries Tasks, SupaNotes, Calendar, Photos, OmniWrite, and Sheets items.
    const syncGate = gate(null, [
        {
            match: req => req.method === 'GET' && req.path === '/items',
            check: (req, context) => {
                const app = appForSyncKey(String(req.query.prefix || ''));
                return app && context.policies.apps[app] === false ? 'appDisabledByOrganization' : null;
            },
        },
        {
            match: req => req.method === 'POST' && req.path === '/batch', parse: json('64mb'),
            check: (req, context) => {
                const items = Array.isArray(req.body?.items) ? req.body.items : [];
                return items.some(item => { const app = appForSyncKey(item?.key); return app && context.policies.apps[app] === false; }) ? 'appDisabledByOrganization' : null;
            },
        },
    ]);
    // WebFilter: only the dashboard is an app a person uses. Devices, the extension, and block-page requests must keep
    // working (turning WebFilter off for a student must never turn filtering off).
    const deviceRequest = req => Boolean(req.get('x-webfilter-enroll')) || /\/(?:devices\/heartbeat|update\.xml|extension\.crx|command-ready|ack|bypass\/verify|requests)(?:\/|$)/.test(req.path)
        || (req.method === 'GET' && /\/policy\/?$/.test(req.path) && !req.get('cookie'));
    const webFilterGate = gate('webfilter');
    // Collaboration serves both OmniWrite documents and Sheets spreadsheets, so it's blocked only when both are off.
    const collabGate = gate(null, collabRules);
    const collabBlocked = gate('omniwrite', collabRules);

    // For apps served by another Worker (Meet on Cloudflare): runs the same checks against a forwarded request
    // ({ method, path, body }) and returns it, with any body changes the rules made, or null after denying.
    const RULES = { meet: meetRules };
    async function evaluate(req, res, app, request) {
        const result = await admit(req, res, app);
        if (!result.ok) return null;
        const target = { method: String(request.method || 'GET').toUpperCase(), path: String(request.path || '/'), body: request.body ?? undefined };
        const context = result.context?.managed ? result.context : null;
        if (context) {
            for (const rule of RULES[app] || []) {
                if (!rule.match(target)) continue;
                const error = await rule.check(target, context);
                if (error) { deny(res, 403, error); return null; }
            }
        }
        return target;
    }
    // For pages (Search, the Meet app): returns null when the signed-in account may open the app, or the reason it can't.
    // A session that just expired counts as allowed: the page opens signed out.
    async function pageAccess(req, app) {
        let error = null;
        const collector = { status() { return collector; }, set() { return collector; }, json(body) { error = body?.error || 'forbidden'; return collector; } };
        const result = await admit(req, collector, app);
        return result.ok || error === 'signedOut' ? null : error;
    }

    return {
        invalidate, gate, load, admit, evaluate, pageAccess,
        drive: () => gate('drive', driveRules),
        meet: () => gate('meet', meetRules),
        classroom: () => gate('classroom', classroomRules),
        webfilter: () => (req, res, next) => (deviceRequest(req) ? next() : webFilterGate(req, res, next)),
        mail: () => gate('mail'),
        calendar: () => gate('calendar'),
        collab: () => async (req, res, next) => {
            try {
                const session = await auth.sessionDetails(req);
                const context = session && await load(session.accountId);
                const bothOff = context?.managed && context.policies && context.policies.apps.omniwrite === false && context.policies.apps.sheets === false;
                return (bothOff ? collabBlocked : collabGate)(req, res, next);
            } catch (error) { next(error); }
        },
        sync: () => syncGate,
    };
}

module.exports = { createEnforcement };
