'use strict';
// End-to-end tests for Munetios for Business and Education: the real account router and Admin API on the D1 code
// path, backed by in-memory SQLite with every D1 migration applied (developer-beta/d1/00*.sql). Never touches MySQL.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const express = require('express');
const { createAuthRouter } = require('../auth/router');
const { createD1AuthDatabase } = require('../auth/d1');
const { createAdmin } = require('./index');
const { resolvePolicy, indexRows } = require('./policies');
const { parseCsv, toCsv } = require('./csv');
const { normalizeDomain } = require('./dns');

const MIGRATIONS = path.join(__dirname, '..', 'developer-beta', 'd1');
const KEYS = () => ({ salt: randomBytes(16).toString('hex'), iv: randomBytes(12).toString('hex'), wrapped: randomBytes(48).toString('base64') });
const secret = () => randomBytes(32).toString('hex'); // what the browser sends instead of the password

function applyMigrations(db) {
    for (const file of fs.readdirSync(MIGRATIONS).filter(name => /^00\d\d_.*\.sql$/.test(name)).sort()) db.exec(fs.readFileSync(path.join(MIGRATIONS, file), 'utf8'));
}

// A D1 binding over node:sqlite (prepare/bind/run/batch), with foreign keys on like D1.
function d1Fixture() {
    const db = new DatabaseSync(':memory:');
    db.exec('PRAGMA foreign_keys = ON');
    applyMigrations(db);
    const prepared = (sql, values = []) => ({
        bind: (...next) => prepared(sql, next),
        runSync() {
            const statement = db.prepare(sql);
            if (/^\s*SELECT\b/i.test(sql)) return { results: statement.all(...values).map(row => ({ ...row })), meta: { changes: 0, last_row_id: 0 } };
            const info = statement.run(...values);
            return { results: [], meta: { changes: Number(info.changes), last_row_id: Number(info.lastInsertRowid) } };
        },
        async run() { return this.runSync(); },
    });
    return {
        db,
        binding: {
            prepare: sql => prepared(sql),
            async batch(statements) {
                db.exec('BEGIN');
                try { const results = statements.map(statement => statement.runSync()); db.exec('COMMIT'); return results; }
                catch (error) { db.exec('ROLLBACK'); throw error; }
            },
        },
    };
}

async function startServer({ txt = new Map() } = {}) {
    const fixture = d1Fixture();
    const sent = [];
    const auth = createAuthRouter({
        env: { AUTH_AUTO_MIGRATE: 'false' },
        database: createD1AuthDatabase(fixture.binding),
        signupGuard: { verify: async () => ({ nonce: randomBytes(16).toString('hex'), expires: Date.now() + 600000, captchaPassed: true }), issue: () => ({}) },
        emailVerification: { consume: async (_db, _email, code) => code === '123456', issue: async () => true },
        mailTransport: async () => ({ ok: true }),
    });
    const transfers = [];
    const admin = createAdmin({
        auth, env: {},
        // Stand-in for Drive (drive-server/admin.js has its own tests through Drive's store).
        driveAdmin: {
            usage: async ids => new Map(ids.map(id => [String(id), 1000])),
            transferAll: async (fromId, toId) => { transfers.push([String(fromId), String(toId)]); return { transferred: 2, skippedLocked: 1 }; },
        },
        resolveTxt: async domain => txt.get(domain) || [],
        mailTransport: async (action, payload) => { sent.push({ action, payload }); return { ok: true }; },
    });
    const app = express();
    app.use('/api/auth/sync', admin.enforcement.sync());
    app.use('/api/auth', auth);
    app.use('/api/admin/v1', admin.router);
    // Stand-ins for app APIs behind the real gates: they answer 200 when the gate lets a request through.
    const ok = (req, res) => res.json({ ok: true, body: req.body ?? null });
    app.use('/api/drive/v1', admin.enforcement.drive(), express.json(), ok);
    app.use('/api/meet/v1', admin.enforcement.meet(), express.json(), ok);
    app.use('/api/classroom/v1', admin.enforcement.classroom(), express.json(), ok);
    app.use('/api/webfilter', admin.enforcement.webfilter(), ok);
    // Stand-in for the Search page route (server.js and the Cloudflare frontend Worker ask the same question).
    app.get('/search-page', async (req, res) => res.json({ blocked: await admin.enforcement.pageAccess(req, 'search') }));
    const server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
    const base = `http://127.0.0.1:${server.address().port}`;
    async function call(pathname, { method = 'GET', body, cookie, headers = {} } = {}) {
        const response = await fetch(base + pathname, {
            method, redirect: 'manual',
            headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(method !== 'GET' ? { Origin: base } : {}), ...(cookie ? { Cookie: cookie } : {}), ...headers },
            body: body === undefined ? undefined : JSON.stringify(body),
        });
        const text = await response.text();
        let json = null;
        try { json = JSON.parse(text); } catch { /* CSV or empty */ }
        return { status: response.status, json, text, headers: response.headers };
    }
    const cookieOf = response => response.headers.getSetCookie().map(value => value.split(';')[0]).filter(value => value.startsWith('munetios_session=')).join('; ');
    async function signUp(email, name = 'Test Person') {
        const password = secret();
        const response = await call('/api/auth/signup', { method: 'POST', body: { email, password, keys: KEYS(), emailCode: '123456', displayName: name } });
        assert.equal(response.status, 201, JSON.stringify(response.json));
        return { id: response.json.account.id, email, password, cookie: cookieOf(response) };
    }
    async function signIn(email, password) {
        const response = await call('/api/auth/signin', { method: 'POST', body: { email, password } });
        return { status: response.status, json: response.json, cookie: response.status === 200 ? cookieOf(response) : null };
    }
    return { fixture, call, signUp, signIn, sent, transfers, close: () => new Promise(resolve => server.close(resolve)) };
}

const requestKey = () => randomBytes(12).toString('base64url');

test('the organization migration is additive, idempotent, and keeps existing accounts', () => {
    const db = new DatabaseSync(':memory:');
    db.exec('PRAGMA foreign_keys = ON');
    const files = fs.readdirSync(MIGRATIONS).filter(name => /^00\d\d_.*\.sql$/.test(name)).sort();
    for (const file of files.filter(name => name < '0021')) db.exec(fs.readFileSync(path.join(MIGRATIONS, file), 'utf8'));
    db.exec("INSERT INTO munetios_accounts (email, password_hash) VALUES ('keep@example.com', 'x')");
    const migration = fs.readFileSync(path.join(MIGRATIONS, '0021_organizations.sql'), 'utf8');
    assert.doesNotMatch(migration, /\b(DROP\s|ALTER\s+TABLE|DELETE\s+FROM|UPDATE\s+\w+\s+SET|INSERT\s)/i, 'the migration must not change existing tables or rows');
    db.exec(migration);
    db.exec(migration); // applying it again changes nothing
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM munetios_accounts').get().n, 1);
    assert.ok(db.prepare("SELECT name FROM sqlite_master WHERE name = 'munetios_org_verified_domains'").get());
    // MySQL schema: only CREATE TABLE IF NOT EXISTS, which the account server's auto-migration accepts.
    const mysql = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8').split(';').map(sql => sql.replace(/^\s*--.*$/gm, '').trim()).filter(Boolean);
    assert.ok(mysql.length >= 15);
    for (const statement of mysql) assert.match(statement, /^CREATE TABLE IF NOT EXISTS munetios_org/);
});

test('Business and Education registration create a complete, idempotent organization', async t => {
    const s = await startServer();
    t.after(s.close);
    const owner = await s.signUp('owner@example.com', 'Olivia Owner');
    const key = requestKey();
    const created = await s.call('/api/admin/v1/organizations', { method: 'POST', cookie: owner.cookie, body: { type: 'business', name: 'Acme Corp', requestKey: key, timeZone: 'America/New_York', domain: 'acme-corp.dev' } });
    assert.equal(created.status, 201);
    assert.equal(created.json.created, true);
    const orgId = created.json.organization.id;
    // A repeated submission returns the same organization.
    const again = await s.call('/api/admin/v1/organizations', { method: 'POST', cookie: owner.cookie, body: { type: 'business', name: 'Acme Corp', requestKey: key } });
    assert.equal(again.status, 200);
    assert.equal(again.json.organization.id, orgId);
    assert.equal(s.fixture.db.prepare('SELECT COUNT(*) AS n FROM munetios_orgs').get().n, 1);

    const me = await s.call('/api/admin/v1/me', { cookie: owner.cookie });
    assert.deepEqual(me.json.organizations.map(org => [org.id, org.type, org.kind, org.admin]), [[orgId, 'business', 'personal', true]]);
    assert.ok(me.json.organizations[0].roles.some(role => role.key === 'super_admin'));
    const overview = await s.call(`/api/admin/v1/orgs/${orgId}/overview`, { cookie: owner.cookie });
    assert.equal(overview.status, 200);
    assert.equal(overview.json.stats.totalUsers, 1);
    assert.equal(overview.json.education, undefined, 'Business organizations get no education summary');
    assert.ok(overview.json.checklist.some(item => item.id === 'verifyDomain' && !item.done));
    assert.ok(overview.json.recentActivity.some(event => event.action === 'organization.create'));
    const apps = await s.call(`/api/admin/v1/orgs/${orgId}/policies/apps`, { cookie: owner.cookie });
    assert.equal(apps.json.effective.classroom, false, 'Classroom is off by default for Business');
    assert.equal((await s.call(`/api/admin/v1/orgs/${orgId}/policies/students`, { cookie: owner.cookie })).status, 404, 'student safety is Education-only');
    assert.equal((await s.call(`/api/admin/v1/orgs/${orgId}/grade-levels`, { cookie: owner.cookie })).status, 404);

    const teacher = await s.signUp('principal@example.com');
    const school = await s.call('/api/admin/v1/organizations', { method: 'POST', cookie: teacher.cookie, body: { type: 'education', name: 'Lincoln High', requestKey: requestKey() } });
    assert.equal(school.status, 201);
    const schoolId = school.json.organization.id;
    const schoolOverview = await s.call(`/api/admin/v1/orgs/${schoolId}/overview`, { cookie: teacher.cookie });
    assert.equal(schoolOverview.json.education.students, 0);
    assert.ok(schoolOverview.json.checklist.some(item => item.id === 'linkWebFilter'));
    const safety = await s.call(`/api/admin/v1/orgs/${schoolId}/policies/students`, { cookie: teacher.cookie });
    assert.equal(safety.json.effective.externalSharing, false);
    const grade = await s.call(`/api/admin/v1/orgs/${schoolId}/grade-levels`, { method: 'POST', cookie: teacher.cookie, body: { name: 'Grade 9' } });
    assert.equal(grade.status, 201);
});

test('organizations are isolated and members can switch between their own organizations only', async t => {
    const s = await startServer();
    t.after(s.close);
    const alice = await s.signUp('alice@example.com');
    const bob = await s.signUp('bob@example.com');
    const one = (await s.call('/api/admin/v1/organizations', { method: 'POST', cookie: alice.cookie, body: { type: 'business', name: 'Alpha', requestKey: requestKey() } })).json.organization.id;
    const two = (await s.call('/api/admin/v1/organizations', { method: 'POST', cookie: bob.cookie, body: { type: 'education', name: 'Beta School', requestKey: requestKey() } })).json.organization.id;
    const three = (await s.call('/api/admin/v1/organizations', { method: 'POST', cookie: alice.cookie, body: { type: 'education', name: 'Gamma School', requestKey: requestKey() } })).json.organization.id;
    assert.deepEqual((await s.call('/api/admin/v1/me', { cookie: alice.cookie })).json.organizations.map(org => org.id).sort(), [one, three].sort());
    for (const route of ['', '/overview', '/users', '/audit', '/policies/apps', '/domains', '/devices', '/groups']) {
        assert.equal((await s.call(`/api/admin/v1/orgs/${two}${route}`, { cookie: alice.cookie })).status, 404, route);
    }
    assert.equal((await s.call(`/api/admin/v1/orgs/${two}`, { method: 'PATCH', cookie: alice.cookie, body: { name: 'Stolen' } })).status, 404);
    assert.equal((await s.call(`/api/admin/v1/orgs/${one}/users`, { cookie: bob.cookie })).status, 404);
    assert.equal((await s.call(`/api/admin/v1/orgs/${one}`)).status, 401, 'signed-out requests are refused');
    const users = await s.call(`/api/admin/v1/orgs/${one}/users`, { cookie: alice.cookie });
    assert.deepEqual(users.json.users.map(user => user.email), ['alice@example.com']);
    // Cross-site writes are refused (CSRF): a request from another origin never reaches the handler.
    assert.equal((await s.call(`/api/admin/v1/orgs/${one}`, { method: 'PATCH', cookie: alice.cookie, body: { name: 'X' }, headers: { Origin: 'https://evil.example' } })).status, 403);
});

test('domains: TXT verification, one owner per domain, and safe removal', async t => {
    const txt = new Map();
    const s = await startServer({ txt });
    t.after(s.close);
    const a = await s.signUp('admin@acme.example');
    const b = await s.signUp('rival@example.com');
    const orgA = (await s.call('/api/admin/v1/organizations', { method: 'POST', cookie: a.cookie, body: { type: 'business', name: 'Acme', requestKey: requestKey() } })).json.organization.id;
    const orgB = (await s.call('/api/admin/v1/organizations', { method: 'POST', cookie: b.cookie, body: { type: 'business', name: 'Rival', requestKey: requestKey() } })).json.organization.id;
    assert.equal((await s.call(`/api/admin/v1/orgs/${orgA}/domains`, { method: 'POST', cookie: a.cookie, body: { domain: 'munetios.com' } })).status, 400, 'Munetios domains are reserved');
    const added = await s.call(`/api/admin/v1/orgs/${orgA}/domains`, { method: 'POST', cookie: a.cookie, body: { domain: 'Acme-Corp.dev' } });
    assert.equal(added.status, 201);
    assert.equal(added.json.domain.domain, 'acme-corp.dev');
    assert.equal(added.json.domain.kind, 'primary');
    const rivalAdd = await s.call(`/api/admin/v1/orgs/${orgB}/domains`, { method: 'POST', cookie: b.cookie, body: { domain: 'acme-corp.dev' } });
    assert.equal(rivalAdd.status, 201, 'anyone may start verifying, nobody owns it yet');
    // Unverified: managed accounts on the domain are refused.
    assert.equal((await s.call(`/api/admin/v1/orgs/${orgA}/users`, { method: 'POST', cookie: a.cookie, body: { email: 'jo@acme-corp.dev', firstName: 'Jo' } })).json.error, 'domainNotVerified');
    const missing = await s.call(`/api/admin/v1/orgs/${orgA}/domains/${added.json.domain.id}/verify`, { method: 'POST', cookie: a.cookie, body: {} });
    assert.equal(missing.json.error, 'recordNotFound');
    txt.set('acme-corp.dev', ['v=spf1 -all', added.json.domain.record.value]);
    const verified = await s.call(`/api/admin/v1/orgs/${orgA}/domains/${added.json.domain.id}/verify`, { method: 'POST', cookie: a.cookie, body: {} });
    assert.equal(verified.status, 200);
    assert.equal(verified.json.domain.status, 'verified');
    // The rival publishes its own token too, but the domain already has an owner.
    txt.set('acme-corp.dev', [added.json.domain.record.value, rivalAdd.json.domain.record.value]);
    const stolen = await s.call(`/api/admin/v1/orgs/${orgB}/domains/${rivalAdd.json.domain.id}/verify`, { method: 'POST', cookie: b.cookie, body: {} });
    assert.equal(stolen.json.error, 'domainClaimed');
    assert.equal((await s.call(`/api/admin/v1/orgs/${orgB}/domains`, { method: 'POST', cookie: b.cookie, body: { domain: 'ACME-CORP.dev' } })).status, 409);
    // In use: a managed account on the domain blocks removal.
    assert.equal((await s.call(`/api/admin/v1/orgs/${orgA}/users`, { method: 'POST', cookie: a.cookie, body: { email: 'jo@acme-corp.dev', firstName: 'Jo' } })).status, 201);
    assert.equal((await s.call(`/api/admin/v1/orgs/${orgA}/domains/${added.json.domain.id}`, { method: 'DELETE', cookie: a.cookie })).json.error, 'domainInUse');
    const audit = await s.call(`/api/admin/v1/orgs/${orgA}/audit?action=domain.verify`, { cookie: a.cookie });
    assert.deepEqual(audit.json.events.map(event => event.result).sort(), ['failure', 'success']);
    assert.ok(normalizeDomain('sub.school.k12.example.us'));
    assert.equal(normalizeDomain('-bad-.example'), null);
});

test('managed accounts: setup link, own password and keys, sign-in, suspension, and secure reset', async t => {
    const txt = new Map();
    const s = await startServer({ txt });
    t.after(s.close);
    const owner = await s.signUp('owner@example.com');
    const orgId = (await s.call('/api/admin/v1/organizations', { method: 'POST', cookie: owner.cookie, body: { type: 'education', name: 'Hill School', requestKey: requestKey() } })).json.organization.id;
    const domain = (await s.call(`/api/admin/v1/orgs/${orgId}/domains`, { method: 'POST', cookie: owner.cookie, body: { domain: 'hill-school.edu.example' } })).json.domain;
    txt.set('hill-school.edu.example', [domain.record.value]);
    await s.call(`/api/admin/v1/orgs/${orgId}/domains/${domain.id}/verify`, { method: 'POST', cookie: owner.cookie, body: {} });

    const created = await s.call(`/api/admin/v1/orgs/${orgId}/users`, { method: 'POST', cookie: owner.cookie, body: { email: 'Sam@Hill-School.edu.example', firstName: 'Sam', lastName: 'Student', userType: 'student' } });
    assert.equal(created.status, 201, JSON.stringify(created.json));
    assert.ok(s.sent.some(item => item.action === 'org-invitation' && item.payload.kind === 'setup'));
    const token = new URL(created.json.setupLink).hash.slice('#token='.length);
    assert.match(token, /^[a-f0-9]{64}$/);
    // Before setup the account can't sign in with anything, and nobody knows a password for it.
    assert.equal((await s.signIn('sam@hill-school.edu.example', secret())).status, 401);
    assert.equal((await s.call(`/api/admin/v1/orgs/${orgId}/users/${created.json.accountId}`, { cookie: owner.cookie })).json.user.status, 'pending');
    const preview = await s.call(`/api/admin/v1/invitations/${token}`);
    assert.equal(preview.json.invitation.email, 'sam@hill-school.edu.example');
    assert.equal(preview.json.invitation.kind, 'setup');
    const password = secret();
    const done = await s.call('/api/admin/v1/setup/complete', { method: 'POST', body: { token, password, keys: KEYS(), displayName: 'Sam S.' } });
    assert.equal(done.status, 200, JSON.stringify(done.json));
    assert.equal((await s.call('/api/admin/v1/setup/complete', { method: 'POST', body: { token, password: secret(), keys: KEYS() } })).status, 404, 'a setup link works once');
    const signedIn = await s.signIn('sam@hill-school.edu.example', password);
    assert.equal(signedIn.status, 200);
    assert.equal((await s.call('/api/admin/v1/me', { cookie: signedIn.cookie })).json.managed, true);
    // Managed members can't open the console without a role.
    assert.equal((await s.call(`/api/admin/v1/orgs/${orgId}/users`, { cookie: signedIn.cookie })).status, 403);
    assert.equal((await s.call(`/api/admin/v1/orgs/${orgId}/directory`, { cookie: signedIn.cookie })).status, 200);
    // A managed account can't register its own organization.
    assert.equal((await s.call('/api/admin/v1/organizations', { method: 'POST', cookie: signedIn.cookie, body: { type: 'business', name: 'Side Gig', requestKey: requestKey() } })).json.error, 'managedAccount');

    // Suspension ends every session and blocks sign-in.
    const suspended = await s.call(`/api/admin/v1/orgs/${orgId}/users/${created.json.accountId}/suspend`, { method: 'POST', cookie: owner.cookie, body: {} });
    assert.equal(suspended.status, 200);
    assert.equal((await s.call('/api/auth/session', { cookie: signedIn.cookie })).json.account, null);
    assert.equal((await s.signIn('sam@hill-school.edu.example', password)).json.error, 'accountSuspended');
    await s.call(`/api/admin/v1/orgs/${orgId}/users/${created.json.accountId}/reactivate`, { method: 'POST', cookie: owner.cookie, body: {} });
    const back = await s.signIn('sam@hill-school.edu.example', password);
    assert.equal(back.status, 200);

    // Secure reset: sessions end, a one-time link replaces the password and keys. The admin never sees either.
    const reset = await s.call(`/api/admin/v1/orgs/${orgId}/users/${created.json.accountId}/reset-password`, { method: 'POST', cookie: owner.cookie, body: {} });
    assert.equal(reset.status, 200);
    assert.equal((await s.call('/api/auth/session', { cookie: back.cookie })).json.account, null);
    const resetToken = new URL(reset.json.setupLink).hash.slice('#token='.length);
    const newPassword = secret();
    assert.equal((await s.call('/api/admin/v1/setup/complete', { method: 'POST', body: { token: resetToken, password: newPassword, keys: KEYS() } })).status, 200);
    assert.equal((await s.signIn('sam@hill-school.edu.example', password)).status, 401);
    assert.equal((await s.signIn('sam@hill-school.edu.example', newPassword)).status, 200);
    // No audit event carries a token or a password.
    const everything = JSON.stringify(s.fixture.db.prepare('SELECT * FROM munetios_org_audit').all());
    for (const value of [token, resetToken, password, newPassword]) assert.ok(!everything.includes(value));
    // Deleting a managed account needs its email typed back.
    assert.equal((await s.call(`/api/admin/v1/orgs/${orgId}/users/${created.json.accountId}/delete`, { method: 'POST', cookie: owner.cookie, body: { confirm: 'wrong' } })).json.error, 'confirmationRequired');
    // Drive policy "transfer files on removal" (on by default): a recipient is required, and the files move first.
    assert.equal((await s.call(`/api/admin/v1/orgs/${orgId}/users/${created.json.accountId}/delete`, { method: 'POST', cookie: owner.cookie, body: { confirm: 'sam@hill-school.edu.example' } })).json.error, 'transferRecipientRequired');
    assert.equal((await s.call(`/api/admin/v1/orgs/${orgId}/users/${created.json.accountId}/delete`, { method: 'POST', cookie: owner.cookie, body: { confirm: 'sam@hill-school.edu.example', transferTo: owner.id } })).status, 200);
    assert.deepEqual(s.transfers, [[String(created.json.accountId), String(owner.id)]]);
    assert.equal(s.fixture.db.prepare("SELECT COUNT(*) AS n FROM munetios_accounts WHERE email = 'sam@hill-school.edu.example'").get().n, 0);
});

test('invitations keep personal accounts personal and check the invited address', async t => {
    const s = await startServer();
    t.after(s.close);
    const owner = await s.signUp('owner@example.com');
    const guest = await s.signUp('guest@example.com');
    const other = await s.signUp('other@example.com');
    const orgId = (await s.call('/api/admin/v1/organizations', { method: 'POST', cookie: owner.cookie, body: { type: 'business', name: 'Co', requestKey: requestKey() } })).json.organization.id;
    const invited = await s.call(`/api/admin/v1/orgs/${orgId}/users/invite`, { method: 'POST', cookie: owner.cookie, body: { emails: ['Guest@Example.com'], userType: 'employee' } });
    assert.equal(invited.status, 201);
    const token = new URL(invited.json.results[0].joinLink).hash.slice('#token='.length);
    assert.equal((await s.call('/api/admin/v1/invitations/accept', { method: 'POST', cookie: other.cookie, body: { token } })).json.error, 'invitationEmailMismatch');
    const accepted = await s.call('/api/admin/v1/invitations/accept', { method: 'POST', cookie: guest.cookie, body: { token } });
    assert.equal(accepted.status, 200);
    const user = (await s.call(`/api/admin/v1/orgs/${orgId}/users/${guest.id}`, { cookie: owner.cookie })).json.user;
    assert.equal(user.kind, 'personal');
    assert.equal((await s.call('/api/admin/v1/me', { cookie: guest.cookie })).json.managed, false);
    // Admins can't reset, revoke, delete, or transfer a personal account's data, only remove the membership.
    for (const action of ['reset-password', 'revoke-sessions', 'transfer-files']) {
        assert.equal((await s.call(`/api/admin/v1/orgs/${orgId}/users/${guest.id}/${action}`, { method: 'POST', cookie: owner.cookie, body: { toAccountId: owner.id } })).json.error, 'personalAccount', action);
    }
    assert.equal((await s.call(`/api/admin/v1/orgs/${orgId}/users/${guest.id}/membership`, { method: 'DELETE', cookie: owner.cookie })).status, 200);
    assert.equal((await s.signIn('guest@example.com', guest.password)).status, 200, 'the personal account still works');
    // CSV import reports each row.
    const csv = toCsv(['email', 'first name', 'mode'], [['nobody', 'X', 'invite'], ['other@example.com', 'Ola', 'invite']]);
    const imported = await s.call(`/api/admin/v1/orgs/${orgId}/users/import`, { method: 'POST', cookie: owner.cookie, body: { csv } });
    assert.deepEqual(imported.json.results.map(row => row.error || 'ok'), ['invalidEmail', 'ok']);
    assert.deepEqual(parseCsv('a,"b ""c""",d\r\n1,2,3\n'), [['a', 'b "c"', 'd'], ['1', '2', '3']]);
    assert.equal(toCsv(['x'], [['=1+1']]), "x\r\n'=1+1\r\n", 'exports never start a cell with a formula');
});

test('roles: server-side permissions, no privilege escalation, and the last super administrator is protected', async t => {
    const s = await startServer();
    t.after(s.close);
    const owner = await s.signUp('owner@example.com');
    const helper = await s.signUp('helper@example.com');
    const viewer = await s.signUp('viewer@example.com');
    const orgId = (await s.call('/api/admin/v1/organizations', { method: 'POST', cookie: owner.cookie, body: { type: 'business', name: 'Co', requestKey: requestKey() } })).json.organization.id;
    for (const person of [helper, viewer]) {
        const token = new URL((await s.call(`/api/admin/v1/orgs/${orgId}/users/invite`, { method: 'POST', cookie: owner.cookie, body: { emails: [person.email] } })).json.results[0].joinLink).hash.slice(7);
        await s.call('/api/admin/v1/invitations/accept', { method: 'POST', cookie: person.cookie, body: { token } });
    }
    const roles = (await s.call(`/api/admin/v1/orgs/${orgId}/roles`, { cookie: owner.cookie })).json.roles;
    const role = key => roles.find(item => item.key === key).id;
    assert.equal((await s.call(`/api/admin/v1/orgs/${orgId}/users/${helper.id}/roles`, { method: 'PUT', cookie: owner.cookie, body: { roleIds: [role('user_admin')] } })).status, 200);
    assert.equal((await s.call(`/api/admin/v1/orgs/${orgId}/users/${viewer.id}/roles`, { method: 'PUT', cookie: owner.cookie, body: { roleIds: [role('reports_viewer')] } })).status, 200);

    // Reports viewer: audit yes, users no.
    assert.equal((await s.call(`/api/admin/v1/orgs/${orgId}/audit`, { cookie: viewer.cookie })).status, 200);
    assert.equal((await s.call(`/api/admin/v1/orgs/${orgId}/users`, { cookie: viewer.cookie })).status, 403);
    assert.equal((await s.call(`/api/admin/v1/orgs/${orgId}/policies/apps`, { method: 'PUT', cookie: viewer.cookie, body: { scopeType: 'org', value: { drive: false } } })).status, 403);
    // User admin: can't assign roles at all, can't touch the super administrator, can't create roles.
    assert.equal((await s.call(`/api/admin/v1/orgs/${orgId}/users/${viewer.id}/roles`, { method: 'PUT', cookie: helper.cookie, body: { roleIds: [role('super_admin')] } })).status, 403);
    assert.equal((await s.call(`/api/admin/v1/orgs/${orgId}/users/${owner.id}/suspend`, { method: 'POST', cookie: helper.cookie, body: {} })).status, 403);
    assert.equal((await s.call(`/api/admin/v1/orgs/${orgId}/roles`, { method: 'POST', cookie: helper.cookie, body: { name: 'Mine', permissions: ['users.read'] } })).status, 403);
    // An organization administrator can assign roles, but never super administrator.
    assert.equal((await s.call(`/api/admin/v1/orgs/${orgId}/users/${helper.id}/roles`, { method: 'PUT', cookie: owner.cookie, body: { roleIds: [role('org_admin')] } })).status, 200);
    assert.equal((await s.call(`/api/admin/v1/orgs/${orgId}/users/${viewer.id}/roles`, { method: 'PUT', cookie: helper.cookie, body: { roleIds: [role('super_admin')] } })).status, 403);
    assert.equal((await s.call(`/api/admin/v1/orgs/${orgId}/users/${viewer.id}/roles`, { method: 'PUT', cookie: helper.cookie, body: { roleIds: [role('security_admin')] } })).status, 200);
    // Custom roles: super administrators only, from the permission list.
    const custom = await s.call(`/api/admin/v1/orgs/${orgId}/roles`, { method: 'POST', cookie: owner.cookie, body: { name: 'Help desk', permissions: ['users.read', 'users.password'] } });
    assert.equal(custom.status, 201);
    assert.equal((await s.call(`/api/admin/v1/orgs/${orgId}/roles`, { method: 'POST', cookie: owner.cookie, body: { name: 'Bad', permissions: ['*'] } })).status, 400);
    // The last active super administrator can't be removed, demoted, or suspended.
    assert.equal((await s.call(`/api/admin/v1/orgs/${orgId}/users/${owner.id}/roles`, { method: 'PUT', cookie: owner.cookie, body: { roleIds: [] } })).json.error, 'lastSuperAdmin');
    assert.equal((await s.call(`/api/admin/v1/orgs/${orgId}/users/${owner.id}/membership`, { method: 'DELETE', cookie: owner.cookie })).json.error, 'lastSuperAdmin');
    assert.equal((await s.call(`/api/admin/v1/orgs/${orgId}/users/${owner.id}/suspend`, { method: 'POST', cookie: owner.cookie, body: {} })).json.error, 'cannotSuspendSelf');
    // With a second super administrator, the first may step down.
    assert.equal((await s.call(`/api/admin/v1/orgs/${orgId}/users/${helper.id}/roles`, { method: 'PUT', cookie: owner.cookie, body: { roleIds: [role('super_admin')] } })).status, 200);
    assert.equal((await s.call(`/api/admin/v1/orgs/${orgId}/users/${owner.id}/roles`, { method: 'PUT', cookie: owner.cookie, body: { roleIds: [] } })).status, 200);
    const denied = await s.call(`/api/admin/v1/orgs/${orgId}/audit?result=denied`, { cookie: helper.cookie });
    assert.ok(denied.json.total >= 3, 'denied attempts are audited');
});

test('policy inheritance: organization → unit → group → user, with sources', async t => {
    const txt = new Map();
    const s = await startServer({ txt });
    t.after(s.close);
    const owner = await s.signUp('owner@example.com');
    const orgId = (await s.call('/api/admin/v1/organizations', { method: 'POST', cookie: owner.cookie, body: { type: 'business', name: 'Co', requestKey: requestKey() } })).json.organization.id;
    const domain = (await s.call(`/api/admin/v1/orgs/${orgId}/domains`, { method: 'POST', cookie: owner.cookie, body: { domain: 'co.example' } })).json.domain;
    txt.set('co.example', [domain.record.value]);
    await s.call(`/api/admin/v1/orgs/${orgId}/domains/${domain.id}/verify`, { method: 'POST', cookie: owner.cookie, body: {} });
    // User-level policies apply to managed accounts (personal accounts keep their own settings).
    const member = { email: 'member@co.example', id: (await s.call(`/api/admin/v1/orgs/${orgId}/users`, { method: 'POST', cookie: owner.cookie, body: { email: 'member@co.example', firstName: 'M' } })).json.accountId };
    const root = (await s.call(`/api/admin/v1/orgs/${orgId}/ous`, { cookie: owner.cookie })).json.units[0];
    const sales = (await s.call(`/api/admin/v1/orgs/${orgId}/ous`, { method: 'POST', cookie: owner.cookie, body: { name: 'Sales', parentId: root.id } })).json.unit;
    const east = (await s.call(`/api/admin/v1/orgs/${orgId}/ous`, { method: 'POST', cookie: owner.cookie, body: { name: 'East', parentId: sales.id } })).json.unit;
    assert.equal((await s.call(`/api/admin/v1/orgs/${orgId}/ous/${sales.id}`, { method: 'PATCH', cookie: owner.cookie, body: { parentId: east.id } })).status, 400, 'no cycles');
    await s.call(`/api/admin/v1/orgs/${orgId}/users/${member.id}`, { method: 'PATCH', cookie: owner.cookie, body: { ouId: east.id } });
    await s.call(`/api/admin/v1/orgs/${orgId}/policies/apps`, { method: 'PUT', cookie: owner.cookie, body: { scopeType: 'ou', scopeId: sales.id, value: { drive: false, meet: false } } });
    let view = (await s.call(`/api/admin/v1/orgs/${orgId}/policies/apps?scopeType=user&scopeId=${member.id}`, { cookie: owner.cookie })).json;
    assert.equal(view.effective.drive, false);
    assert.deepEqual(view.sources.drive, { scopeType: 'ou', scopeId: sales.id, name: 'Sales' });
    assert.equal(view.effective.mail, true);
    assert.equal(view.sources.mail.scopeType, 'org');
    // A group can grant an app back (group-based app access).
    const group = (await s.call(`/api/admin/v1/orgs/${orgId}/groups`, { method: 'POST', cookie: owner.cookie, body: { name: 'Drive pilots' } })).json.group;
    await s.call(`/api/admin/v1/orgs/${orgId}/groups/${group.id}/members`, { method: 'POST', cookie: owner.cookie, body: { emails: [member.email] } });
    await s.call(`/api/admin/v1/orgs/${orgId}/policies/apps`, { method: 'PUT', cookie: owner.cookie, body: { scopeType: 'group', scopeId: group.id, value: { drive: true } } });
    view = (await s.call(`/api/admin/v1/orgs/${orgId}/policies/apps?scopeType=user&scopeId=${member.id}`, { cookie: owner.cookie })).json;
    assert.equal(view.effective.drive, true);
    assert.equal(view.sources.drive.scopeType, 'group');
    assert.equal(view.effective.meet, false);
    assert.deepEqual(view.overrides.map(item => item.scopeType).sort(), ['group', 'ou']);
    // Clearing the unit override restores inheritance.
    await s.call(`/api/admin/v1/orgs/${orgId}/policies/apps?scopeType=ou&scopeId=${sales.id}`, { method: 'DELETE', cookie: owner.cookie });
    view = (await s.call(`/api/admin/v1/orgs/${orgId}/policies/apps?scopeType=ou&scopeId=${east.id}`, { cookie: owner.cookie })).json;
    assert.equal(view.effective.meet, true);
    assert.equal((await s.call(`/api/admin/v1/orgs/${orgId}/policies/security`, { method: 'PUT', cookie: owner.cookie, body: { scopeType: 'org', value: { sessionHours: 99999 } } })).status, 400, 'values are validated');
    // Pure resolver: later groups (by name) override earlier ones for non-app policies.
    const index = indexRows([{ key: 'drive', scopeType: 'group', scopeId: 'g1', value: { publicLinks: false } }, { key: 'drive', scopeType: 'group', scopeId: 'g2', value: { publicLinks: true } }]);
    assert.equal(resolvePolicy('drive', 'business', index, { groups: [{ id: 'g2', name: 'Zeta' }, { id: 'g1', name: 'Alpha' }] }).value.publicLinks, true);
});

test('app access and app policies are enforced by the server for managed accounts only', async t => {
    const txt = new Map();
    const s = await startServer({ txt });
    t.after(s.close);
    const owner = await s.signUp('owner@example.com');
    const orgId = (await s.call('/api/admin/v1/organizations', { method: 'POST', cookie: owner.cookie, body: { type: 'education', name: 'Hill', requestKey: requestKey() } })).json.organization.id;
    const domain = (await s.call(`/api/admin/v1/orgs/${orgId}/domains`, { method: 'POST', cookie: owner.cookie, body: { domain: 'hill.example' } })).json.domain;
    txt.set('hill.example', [domain.record.value]);
    await s.call(`/api/admin/v1/orgs/${orgId}/domains/${domain.id}/verify`, { method: 'POST', cookie: owner.cookie, body: {} });
    async function managed(email, userType) {
        const created = await s.call(`/api/admin/v1/orgs/${orgId}/users`, { method: 'POST', cookie: owner.cookie, body: { email, firstName: 'X', userType } });
        const token = new URL(created.json.setupLink).hash.slice(7);
        const password = secret();
        await s.call('/api/admin/v1/setup/complete', { method: 'POST', body: { token, password, keys: KEYS() } });
        return { id: created.json.accountId, cookie: (await s.signIn(email, password)).cookie };
    }
    const student = await managed('kid@hill.example', 'student');
    const teacher = await managed('teach@hill.example', 'teacher');
    const drivePost = (who, pathname, body) => s.call('/api/drive/v1' + pathname, { method: 'POST', cookie: who.cookie, body });

    // Education defaults: students can't share outside the school or create meetings; guests get forced off.
    assert.equal((await drivePost(student, '/items/abc/permissions', { email: 'stranger@example.com', role: 'viewer' })).json.error, 'externalSharingBlocked');
    assert.equal((await drivePost(student, '/items/abc/permissions', { email: 'teach@hill.example', role: 'viewer' })).status, 200);
    assert.equal((await drivePost(student, '/items/abc/links', {})).json.error, 'publicLinksBlocked');
    assert.equal((await s.call('/api/meet/v1/meetings', { method: 'POST', cookie: student.cookie, body: {} })).json.error, 'meetCreationBlocked');
    const meeting = await s.call('/api/meet/v1/meetings', { method: 'POST', cookie: teacher.cookie, body: { settings: { guests: true } } });
    assert.equal(meeting.status, 200);
    assert.equal(meeting.json.body.settings.guests, false, 'guest access is off for this school');
    assert.equal((await s.call('/api/classroom/v1/classes', { method: 'POST', cookie: student.cookie, body: {} })).json.error, 'classCreationBlocked');
    assert.equal((await s.call('/api/classroom/v1/classes', { method: 'POST', cookie: teacher.cookie, body: {} })).status, 200);
    // The owner's personal account isn't restricted by the organization.
    assert.equal((await s.call('/api/drive/v1/items/abc/links', { method: 'POST', cookie: owner.cookie, body: {} })).status, 200);

    // Turning Drive off for the organization blocks every Drive request from managed accounts.
    await s.call(`/api/admin/v1/orgs/${orgId}/policies/apps`, { method: 'PUT', cookie: owner.cookie, body: { scopeType: 'org', value: { drive: false, tasks: false } } });
    assert.equal((await s.call('/api/drive/v1/items', { cookie: teacher.cookie })).json.error, 'appDisabledByOrganization');
    assert.equal((await s.call('/api/drive/v1/items', { cookie: owner.cookie })).status, 200);
    assert.equal((await s.call('/api/auth/sync/batch', { method: 'POST', cookie: teacher.cookie, body: { items: [{ key: 'munetios-tasks:1', baseVersion: 0, deleted: true }] } })).json.error, 'appDisabledByOrganization');
    assert.equal((await s.call('/api/auth/sync/items?prefix=munetios-tasks:', { cookie: teacher.cookie })).json.error, 'appDisabledByOrganization');
    const access = await s.call('/api/admin/v1/access', { cookie: teacher.cookie });
    assert.equal(access.json.apps.drive, false);
    assert.equal((await s.call('/api/admin/v1/access/check?app=drive', { cookie: teacher.cookie })).status, 403);
    assert.equal((await s.call('/api/admin/v1/access/check?app=mail', { cookie: teacher.cookie })).status, 204);
    // WebFilter devices keep working even with WebFilter off: filtering must never stop.
    await s.call(`/api/admin/v1/orgs/${orgId}/policies/apps`, { method: 'PUT', cookie: owner.cookie, body: { scopeType: 'org', value: { webfilter: false } } });
    assert.equal((await s.call('/api/webfilter/orgs/x/status', { cookie: teacher.cookie })).json.error, 'appDisabledByOrganization');
    assert.equal((await s.call('/api/webfilter/orgs/x/policy', { cookie: student.cookie, headers: { 'X-WebFilter-Enroll': 'token' } })).status, 200);

    // Two-step verification required: managed accounts without it are stopped until they turn it on.
    await s.call(`/api/admin/v1/orgs/${orgId}/policies/security`, { method: 'PUT', cookie: owner.cookie, body: { scopeType: 'org', value: { twoStepRequired: true } } });
    assert.equal((await s.call('/api/meet/v1/meetings', { method: 'POST', cookie: teacher.cookie, body: {} })).json.error, 'twoStepRequired');
    const alerts = (await s.call(`/api/admin/v1/orgs/${orgId}/alerts`, { cookie: owner.cookie })).json.alerts.map(alert => alert.id);
    assert.ok(alerts.includes('twoStepNotEnrolled') && alerts.includes('superAdminTwoStep'));
    await s.call(`/api/admin/v1/orgs/${orgId}/policies/security`, { method: 'PUT', cookie: owner.cookie, body: { scopeType: 'org', value: { twoStepRequired: false, sessionHours: 1 } } });
    // Maximum session length: an older session ends.
    s.fixture.db.prepare("UPDATE munetios_sessions SET created_at = datetime('now', '-2 hours') WHERE account_id = ?").run(Number(teacher.id));
    assert.equal((await s.call('/api/meet/v1/meetings', { method: 'POST', cookie: teacher.cookie, body: {} })).status, 401);
    assert.equal(s.fixture.db.prepare('SELECT COUNT(*) AS n FROM munetios_sessions WHERE account_id = ?').get(Number(teacher.id)).n, 0);

    // Audit trail and CSV export.
    const audit = await s.call(`/api/admin/v1/orgs/${orgId}/audit?q=apps`, { cookie: owner.cookie });
    assert.ok(audit.json.events.some(event => event.action === 'apps.access_update' && event.actorEmail === 'owner@example.com' && event.result === 'success'));
    const exported = await s.call(`/api/admin/v1/orgs/${orgId}/exports/audit.csv`, { cookie: owner.cookie });
    assert.equal(exported.status, 200);
    assert.match(exported.headers.get('content-type'), /text\/csv/);
    assert.match(exported.text, /time \(UTC\),actor,action/);
    const users = await s.call(`/api/admin/v1/orgs/${orgId}/exports/users.csv`, { cookie: owner.cookie });
    assert.match(users.text, /kid@hill\.example/);
    const paged = await s.call(`/api/admin/v1/orgs/${orgId}/audit?page=1&pageSize=10`, { cookie: owner.cookie });
    assert.equal(paged.json.events.length, 10);
    assert.ok(paged.json.total > 10);
});

test('groups, devices, departments, and bulk actions are organization-scoped and audited', async t => {
    const s = await startServer();
    t.after(s.close);
    const owner = await s.signUp('owner@example.com');
    const orgId = (await s.call('/api/admin/v1/organizations', { method: 'POST', cookie: owner.cookie, body: { type: 'business', name: 'Co', requestKey: requestKey() } })).json.organization.id;
    const dept = await s.call(`/api/admin/v1/orgs/${orgId}/departments`, { method: 'POST', cookie: owner.cookie, body: { name: 'Finance' } });
    assert.equal(dept.status, 201);
    assert.equal((await s.call(`/api/admin/v1/orgs/${orgId}/departments`, { method: 'POST', cookie: owner.cookie, body: { name: 'finance' } })).status, 409);
    assert.equal((await s.call(`/api/admin/v1/orgs/${orgId}/groups`, { method: 'POST', cookie: owner.cookie, body: { name: 'All', email: 'all@unverified.example' } })).json.error, 'domainNotVerified');
    const device = await s.call(`/api/admin/v1/orgs/${orgId}/devices`, { method: 'POST', cookie: owner.cookie, body: { name: 'Front desk laptop', platform: 'windows', serial: 'SN1', assignedAccountId: owner.id } });
    assert.equal(device.status, 201);
    assert.equal(device.json.device.assignedEmail, 'owner@example.com');
    await s.call(`/api/admin/v1/orgs/${orgId}/policies/devices`, { method: 'PUT', cookie: owner.cookie, body: { scopeType: 'org', value: { requireAssetTag: true } } });
    assert.equal((await s.call(`/api/admin/v1/orgs/${orgId}/devices`, { method: 'POST', cookie: owner.cookie, body: { name: 'No tag', platform: 'macos' } })).json.error, 'assetTagRequired');
    assert.equal((await s.call(`/api/admin/v1/orgs/${orgId}/devices/${device.json.device.id}/retire`, { method: 'POST', cookie: owner.cookie, body: {} })).status, 200);
    const list = await s.call(`/api/admin/v1/orgs/${orgId}/devices?status=retired`, { cookie: owner.cookie });
    assert.equal(list.json.total, 1);
    const bulk = await s.call(`/api/admin/v1/orgs/${orgId}/users/bulk`, { method: 'POST', cookie: owner.cookie, body: { action: 'suspend', ids: [owner.id, '999'] } });
    assert.deepEqual(bulk.json.results.map(row => row.error), ['cannotSuspendSelf', 'notFound']);
    const actions = (await s.call(`/api/admin/v1/orgs/${orgId}/audit?pageSize=50`, { cookie: owner.cookie })).json.events.map(event => event.action);
    for (const action of ['department.create', 'device.enroll', 'device.retire', 'policy.update']) assert.ok(actions.includes(action), action);
    const support = await s.call(`/api/admin/v1/orgs/${orgId}/support`, { cookie: owner.cookie });
    assert.equal(support.json.database.ok, true);
});

test('Meet in its own Worker and the Search page follow the same organization rules', async t => {
    const txt = new Map();
    const s = await startServer({ txt });
    t.after(s.close);
    const owner = await s.signUp('owner@example.com');
    const orgId = (await s.call('/api/admin/v1/organizations', { method: 'POST', cookie: owner.cookie, body: { type: 'education', name: 'Vale', requestKey: requestKey() } })).json.organization.id;
    const domain = (await s.call(`/api/admin/v1/orgs/${orgId}/domains`, { method: 'POST', cookie: owner.cookie, body: { domain: 'vale.example' } })).json.domain;
    txt.set('vale.example', [domain.record.value]);
    await s.call(`/api/admin/v1/orgs/${orgId}/domains/${domain.id}/verify`, { method: 'POST', cookie: owner.cookie, body: {} });
    async function managed(email, userType) {
        const created = await s.call(`/api/admin/v1/orgs/${orgId}/users`, { method: 'POST', cookie: owner.cookie, body: { email, firstName: 'X', userType } });
        const token = new URL(created.json.setupLink).hash.slice(7);
        const password = secret();
        await s.call('/api/admin/v1/setup/complete', { method: 'POST', body: { token, password, keys: KEYS() } });
        return { id: created.json.accountId, cookie: (await s.signIn(email, password)).cookie };
    }
    const student = await managed('kid@vale.example', 'student');
    const teacher = await managed('teach@vale.example', 'teacher');
    const gate = (who, request, headers) => s.call('/api/admin/v1/access/gate/meet', { method: 'POST', cookie: who?.cookie, body: request, headers });

    // The same Meet rules as the local gate: students can't start meetings, and guests are forced off.
    assert.equal((await gate(student, { method: 'POST', path: '/meetings', body: {} })).json.error, 'meetCreationBlocked');
    const created = await gate(teacher, { method: 'POST', path: '/meetings', body: { title: 'Class', settings: { guests: true } } });
    assert.equal(created.status, 200);
    assert.deepEqual(created.json.body, { title: 'Class', settings: { guests: false } });
    assert.equal((await gate(teacher, { method: 'POST', path: '/meetings/abc/update', body: { settings: { guests: true } } })).json.error, 'guestAccessBlocked');
    assert.equal((await gate(teacher, { method: 'GET', path: '/meetings', body: null })).json.body, null);
    // Personal accounts and signed-out requests pass unchanged; malformed requests are refused.
    assert.deepEqual((await gate(owner, { method: 'POST', path: '/meetings', body: { settings: { guests: true } } })).json.body, { settings: { guests: true } });
    assert.equal((await gate(null, { method: 'GET', path: '/meetings', body: null })).status, 200);
    assert.equal((await gate(teacher, { method: 'TRACE', path: '/meetings' })).status, 400);
    assert.equal((await gate(teacher, { method: 'GET', path: 'meetings' })).status, 400);
    // A page on another site can't use it (same-origin check on every POST).
    assert.equal((await gate(teacher, { method: 'GET', path: '/meetings' }, { Origin: 'https://evil.example' })).status, 403);

    // Turning Meet and Search off for the organization.
    await s.call(`/api/admin/v1/orgs/${orgId}/policies/apps`, { method: 'PUT', cookie: owner.cookie, body: { scopeType: 'org', value: { meet: false, search: false } } });
    assert.equal((await gate(teacher, { method: 'GET', path: '/meetings', body: null })).json.error, 'appDisabledByOrganization');
    assert.equal((await gate(owner, { method: 'GET', path: '/meetings', body: null })).status, 200);
    assert.equal((await s.call('/search-page', { cookie: teacher.cookie })).json.blocked, 'appDisabledByOrganization');
    assert.equal((await s.call('/search-page', { cookie: owner.cookie })).json.blocked, null);
    assert.equal((await s.call('/search-page')).json.blocked, null);
    assert.equal((await s.call('/api/admin/v1/access/check?app=search', { cookie: teacher.cookie })).status, 403);
    // Turned back on for one teacher: the person's setting wins over the organization's.
    await s.call(`/api/admin/v1/orgs/${orgId}/policies/apps`, { method: 'PUT', cookie: owner.cookie, body: { scopeType: 'user', scopeId: teacher.id, value: { search: true } } });
    assert.equal((await s.call('/search-page', { cookie: teacher.cookie })).json.blocked, null);
    assert.equal((await s.call('/search-page', { cookie: student.cookie })).json.blocked, 'appDisabledByOrganization');
});
