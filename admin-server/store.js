'use strict';
/*
 * Data access for organizations. Works on the account database in both places it runs:
 *  - MySQL locally (mysql2 pool: execute, getConnection for transactions)
 *  - Cloudflare D1 through auth/d1.js (execute, atomic batches)
 * SQL here is portable: no ON DUPLICATE KEY, no MySQL date functions, timestamps are milliseconds, LIMIT values
 * are validated integers written into the statement. Every organization query is scoped by org_id.
 */
const { randomBytes, createHash } = require('node:crypto');
const { SYSTEM_ROLES, POLICY_KEYS, policyDefaults, APP_IDS, hasPermission } = require('./catalog');
const { unitChain, indexRows, resolvePolicy } = require('./policies');

const newId = () => randomBytes(12).toString('base64url');
const sha256 = value => createHash('sha256').update(value).digest('hex');
const num = value => (value === null || value === undefined ? null : Number(value));
const str = value => (value === null || value === undefined ? null : String(value));
const json = (value, fallback) => { try { return value ? JSON.parse(value) : fallback; } catch { return fallback; } };
// LIKE patterns: '!' escapes, so the same statement works on MySQL and SQLite.
const like = value => '%' + String(value).replace(/[!%_]/g, '!$&') + '%';

function createOrgStore({ database, syncObjects = false }) {
    async function rows(sql, params = []) {
        const [result] = await (await database()).execute(sql, params);
        return result;
    }
    async function one(sql, params = []) { return (await rows(sql, params))[0] || null; }
    async function run(sql, params = []) {
        const [result] = await (await database()).execute(sql, params);
        return { changes: Number(result?.affectedRows ?? 0) };
    }
    // Runs statements together: one D1 batch, or one MySQL transaction.
    async function transaction(statements) {
        const db = await database();
        if (db.atomic) return db.atomic(statements);
        if (db.getConnection) {
            const connection = await db.getConnection();
            try {
                await connection.beginTransaction();
                for (const [sql, params] of statements) await connection.execute(sql, params);
                await connection.commit();
            } catch (error) {
                await connection.rollback();
                throw error;
            } finally { connection.release(); }
            return;
        }
        for (const [sql, params] of statements) await db.execute(sql, params);
    }
    // Like transaction(), but only writes while guard ("SELECT 1 FROM … WHERE …") still matches a row.
    // Throws { code: 'WRITE_CONFLICT' } otherwise, so two requests can't both use one token.
    async function guardedTransaction(guard, guardParams, statements) {
        const db = await database();
        const conflict = () => Object.assign(new Error('writeConflict'), { code: 'WRITE_CONFLICT' });
        if (db.atomic) {
            try {
                return await db.atomic([['INSERT INTO munetios_write_check (value) SELECT EXISTS(' + guard + ')', guardParams], ...statements, ['DELETE FROM munetios_write_check']]);
            } catch (error) {
                if (error.code === 'D1_WRITE_CONFLICT') throw conflict();
                throw error;
            }
        }
        const connection = await db.getConnection();
        try {
            await connection.beginTransaction();
            const [found] = await connection.execute(guard + ' FOR UPDATE', guardParams);
            if (!found.length) throw conflict();
            for (const [sql, params] of statements) await connection.execute(sql, params);
            await connection.commit();
        } catch (error) {
            await connection.rollback();
            throw error;
        } finally { connection.release(); }
    }

    /* ------------------------------------------------------------ organizations */
    const orgJson = row => row && {
        id: row.id, type: row.type, name: row.name, status: row.status, contactEmail: row.contact_email, contactPhone: row.contact_phone,
        language: row.language, timeZone: row.time_zone, brandColor: row.brand_color, logo: row.logo || null,
        settings: json(row.settings, {}), createdBy: str(row.created_by), createdAt: num(row.created_at), updatedAt: num(row.updated_at),
    };
    async function getOrg(orgId) {
        return orgJson(await one('SELECT * FROM munetios_orgs WHERE id = ?', [orgId]));
    }
    async function orgByRequest(accountId, requestKey) {
        return orgJson(await one('SELECT * FROM munetios_orgs WHERE created_by = ? AND request_key = ?', [accountId, requestKey]));
    }
    // Creates the organization, its root unit, system roles, the creator's super administrator membership,
    // default policies, an optional pending primary domain, and the first audit event, all at once.
    async function createOrganization({ account, type, name, contactEmail, contactPhone, language, timeZone, domain, requestKey, userType }) {
        const now = Date.now();
        const orgId = newId();
        const rootId = newId();
        const roleIds = Object.fromEntries(SYSTEM_ROLES.map(role => [role.key, newId()]));
        const statements = [
            ['INSERT INTO munetios_orgs (id, type, name, status, contact_email, contact_phone, language, time_zone, brand_color, logo, settings, created_by, request_key, created_at, updated_at) ' +
                "VALUES (?, ?, ?, 'active', ?, ?, ?, ?, '', NULL, ?, ?, ?, ?, ?)",
            [orgId, type, name, contactEmail, contactPhone, language, timeZone, JSON.stringify({ integrations: {} }), account.id, requestKey, now, now]],
            ['INSERT INTO munetios_org_units (id, org_id, parent_id, name, description, created_at) VALUES (?, ?, \'\', ?, \'\', ?)', [rootId, orgId, name, now]],
            ...SYSTEM_ROLES.map(role => ['INSERT INTO munetios_org_roles (id, org_id, role_key, name, description, permissions, created_at, updated_at) VALUES (?, ?, ?, ?, \'\', ?, ?, ?)',
                [roleIds[role.key], orgId, role.key, role.key, JSON.stringify(role.permissions), now, now]]),
            ["INSERT INTO munetios_org_members (org_id, account_id, kind, status, user_type, ou_id, joined_at, updated_at) VALUES (?, ?, 'personal', 'active', ?, ?, ?, ?)",
                [orgId, account.id, userType, rootId, now, now]],
            ['INSERT INTO munetios_org_role_assignments (org_id, account_id, role_id, assigned_by, assigned_at) VALUES (?, ?, ?, ?, ?)', [orgId, account.id, roleIds.super_admin, account.id, now]],
            ...POLICY_KEYS.filter(key => key !== 'classroom' && key !== 'students' || type === 'education').map(key => [
                "INSERT INTO munetios_org_policies (org_id, scope_type, scope_id, policy_key, value, updated_by, updated_at) VALUES (?, 'org', '', ?, ?, NULL, ?)",
                [orgId, key, JSON.stringify(policyDefaults(key, type)), now]]),
        ];
        if (domain) statements.push(["INSERT INTO munetios_org_domains (id, org_id, domain, kind, status, token, created_at) VALUES (?, ?, ?, 'primary', 'pending', ?, ?)",
            [newId(), orgId, domain, randomBytes(24).toString('base64url'), now]]);
        statements.push(auditStatement(orgId, account, 'organization.create', { type: 'organization', id: orgId, label: name }, 'success', { type }));
        await transaction(statements);
        return getOrg(orgId);
    }
    async function updateOrg(orgId, fields) {
        const columns = { name: 'name', contactEmail: 'contact_email', contactPhone: 'contact_phone', language: 'language', timeZone: 'time_zone', brandColor: 'brand_color', logo: 'logo', type: 'type' };
        const sets = [], params = [];
        for (const [field, column] of Object.entries(columns)) if (field in fields) { sets.push(column + ' = ?'); params.push(fields[field]); }
        if ('settings' in fields) { sets.push('settings = ?'); params.push(JSON.stringify(fields.settings)); }
        if (!sets.length) return getOrg(orgId);
        sets.push('updated_at = ?');
        params.push(Date.now(), orgId);
        await run('UPDATE munetios_orgs SET ' + sets.join(', ') + ' WHERE id = ?', params);
        return getOrg(orgId);
    }

    /* ------------------------------------------------------------ memberships and permissions */
    const memberJson = row => row && {
        orgId: row.org_id, accountId: str(row.account_id), kind: row.kind, status: row.status, userType: row.user_type, ouId: row.ou_id,
        departmentId: row.department_id || null, gradeLevelId: row.grade_level_id || null, firstName: row.first_name, lastName: row.last_name,
        title: row.title, employeeId: row.employee_id, phone: row.phone, joinedAt: num(row.joined_at), updatedAt: num(row.updated_at),
    };
    async function getMember(orgId, accountId) {
        return memberJson(await one('SELECT * FROM munetios_org_members WHERE org_id = ? AND account_id = ?', [orgId, accountId]));
    }
    async function rolesFor(orgId, accountId) {
        return (await rows('SELECT r.id, r.role_key, r.name, r.permissions FROM munetios_org_role_assignments x JOIN munetios_org_roles r ON r.id = x.role_id WHERE x.org_id = ? AND x.account_id = ? AND r.org_id = ?', [orgId, accountId, orgId]))
            .map(row => ({ id: row.id, key: row.role_key || null, name: row.name, permissions: json(row.permissions, []) }));
    }
    // A member's console access: suspended or pending members have none.
    async function accessFor(orgId, accountId) {
        const member = await getMember(orgId, accountId);
        if (!member || member.status !== 'active') return null;
        const roles = await rolesFor(orgId, accountId);
        const permissions = [...new Set(roles.flatMap(role => role.permissions))];
        return { member, roles, permissions, isSuper: roles.some(role => role.key === 'super_admin'), can: permission => hasPermission(permissions, permission) };
    }
    async function organizationsFor(accountId) {
        const list = await rows('SELECT o.id, o.type, o.name, o.logo, o.brand_color, m.kind, m.status, m.user_type FROM munetios_org_members m JOIN munetios_orgs o ON o.id = m.org_id WHERE m.account_id = ? ORDER BY o.name', [accountId]);
        const out = [];
        for (const row of list) {
            const roles = row.status === 'active' ? await rolesFor(row.id, accountId) : [];
            out.push({ id: row.id, type: row.type, name: row.name, logo: row.logo || null, brandColor: row.brand_color, kind: row.kind, status: row.status, userType: row.user_type,
                roles: roles.map(role => ({ id: role.id, key: role.key, name: role.name })), admin: roles.some(role => role.permissions.length) });
        }
        return out;
    }
    async function managedOrgFor(accountId) {
        return one('SELECT org_id, status FROM munetios_org_managed_accounts WHERE account_id = ?', [accountId]);
    }

    /* ------------------------------------------------------------ organizational structure */
    async function units(orgId) {
        return (await rows('SELECT id, parent_id, name, description, created_at FROM munetios_org_units WHERE org_id = ? ORDER BY name', [orgId]))
            .map(row => ({ id: row.id, parentId: row.parent_id || null, name: row.name, description: row.description, createdAt: num(row.created_at) }));
    }
    async function rootUnit(orgId) {
        const row = await one("SELECT id, name FROM munetios_org_units WHERE org_id = ? AND parent_id = ''", [orgId]);
        return row && { id: row.id, name: row.name };
    }
    async function unitByPath(orgId, path) {
        const all = await units(orgId);
        const parts = String(path || '').split('/').map(part => part.trim()).filter(Boolean);
        const root = all.find(unit => !unit.parentId);
        // "Root name/Sales/East" and "/Sales/East" both mean the Sales → East unit.
        if (parts.length && root && parts[0].toLowerCase() === root.name.toLowerCase()) parts.shift();
        let current = root;
        for (const part of parts) {
            current = all.find(unit => unit.parentId === current.id && unit.name.toLowerCase() === part.toLowerCase());
            if (!current) return null;
        }
        return current || null;
    }
    async function groupsOf(orgId, accountId) {
        return (await rows('SELECT g.id, g.name FROM munetios_org_group_members gm JOIN munetios_org_groups g ON g.id = gm.group_id WHERE gm.org_id = ? AND gm.account_id = ? AND g.org_id = ?', [orgId, accountId, orgId]))
            .map(row => ({ id: row.id, name: row.name }));
    }

    /* ------------------------------------------------------------ policies */
    async function policyRows(orgId, key = null) {
        const list = await rows('SELECT scope_type, scope_id, policy_key, value, updated_by, updated_at FROM munetios_org_policies WHERE org_id = ?' + (key ? ' AND policy_key = ?' : ''), key ? [orgId, key] : [orgId]);
        return list.map(row => ({ scopeType: row.scope_type, scopeId: row.scope_id, key: row.policy_key, value: json(row.value, {}), updatedBy: str(row.updated_by), updatedAt: num(row.updated_at) }));
    }
    async function setPolicy(orgId, scopeType, scopeId, key, value, actorId) {
        const now = Date.now();
        await transaction([
            ['DELETE FROM munetios_org_policies WHERE org_id = ? AND scope_type = ? AND scope_id = ? AND policy_key = ?', [orgId, scopeType, scopeId, key]],
            ['INSERT INTO munetios_org_policies (org_id, scope_type, scope_id, policy_key, value, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)', [orgId, scopeType, scopeId, key, JSON.stringify(value), actorId, now]],
        ]);
    }
    async function clearPolicy(orgId, scopeType, scopeId, key) {
        return run('DELETE FROM munetios_org_policies WHERE org_id = ? AND scope_type = ? AND scope_id = ? AND policy_key = ?', [orgId, scopeType, scopeId, key]);
    }
    // Every effective policy for one member of an organization.
    async function effectiveFor(org, accountId) {
        const member = await getMember(org.id, accountId);
        if (!member) return null;
        const [allUnits, groups, policyList] = await Promise.all([units(org.id), groupsOf(org.id, accountId), policyRows(org.id)]);
        const index = indexRows(policyList);
        const chain = unitChain(allUnits, member.ouId);
        const policies = {};
        for (const key of POLICY_KEYS) policies[key] = resolvePolicy(key, org.type, index, { units: chain, groups, userId: accountId }).value;
        return { member, policies };
    }

    /* ------------------------------------------------------------ audit */
    function auditStatement(orgId, actor, action, target = {}, result = 'success', details = {}) {
        return ['INSERT INTO munetios_org_audit (id, org_id, created_at, actor_id, actor_email, action, target_type, target_id, target_label, result, details) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
            [newId(), orgId, Date.now(), actor?.id ?? null, actor?.email || '', action, target.type || '', String(target.id ?? ''), String(target.label ?? '').slice(0, 254), result, JSON.stringify(details || {})]];
    }
    async function audit(orgId, actor, action, target, result, details) {
        await run(...auditStatement(orgId, actor, action, target, result, details));
    }
    async function auditPage(orgId, { q = '', action = '', result = '', from = 0, to = 0, page = 1, pageSize = 50 } = {}) {
        const where = ['org_id = ?'], params = [orgId];
        if (q) { where.push("(actor_email LIKE ? ESCAPE '!' OR target_label LIKE ? ESCAPE '!' OR action LIKE ? ESCAPE '!')"); params.push(like(q), like(q), like(q)); }
        if (action) { where.push('action = ?'); params.push(action); }
        if (result) { where.push('result = ?'); params.push(result); }
        if (from) { where.push('created_at >= ?'); params.push(from); }
        if (to) { where.push('created_at <= ?'); params.push(to); }
        const clause = ' WHERE ' + where.join(' AND ');
        const total = num((await one('SELECT COUNT(*) AS n FROM munetios_org_audit' + clause, params)).n);
        const offset = (page - 1) * pageSize;
        const list = await rows('SELECT * FROM munetios_org_audit' + clause + ' ORDER BY created_at DESC, id DESC LIMIT ' + pageSize + ' OFFSET ' + offset, params);
        return { total, events: list.map(auditJson) };
    }
    const auditJson = row => ({
        id: row.id, createdAt: num(row.created_at), actorId: str(row.actor_id), actorEmail: row.actor_email, action: row.action,
        targetType: row.target_type, targetId: row.target_id, targetLabel: row.target_label, result: row.result, details: json(row.details, {}),
    });
    async function pruneAudit(orgId, days) {
        return run('DELETE FROM munetios_org_audit WHERE org_id = ? AND created_at < ?', [orgId, Date.now() - days * 86400000]);
    }

    /* ------------------------------------------------------------ users */
    const USER_SELECT = 'SELECT m.*, a.email, p.display_name, act.last_active_at, sec.totp_enabled FROM munetios_org_members m JOIN munetios_accounts a ON a.id = m.account_id ' +
        'LEFT JOIN munetios_profiles p ON p.account_id = m.account_id LEFT JOIN munetios_account_activity act ON act.account_id = m.account_id ' +
        'LEFT JOIN munetios_account_security sec ON sec.account_id = m.account_id';
    const userJson = row => ({
        ...memberJson(row), id: str(row.account_id), email: row.email, displayName: row.display_name || [row.first_name, row.last_name].filter(Boolean).join(' '),
        // Accounts record activity rounded up to the next hour (coarse on purpose), so cap it at the present.
        lastActiveAt: row.last_active_at == null || !Number(row.last_active_at) ? null : Math.min(Number(row.last_active_at), Date.now()), twoStep: Boolean(Number(row.totp_enabled || 0)),
    });
    const SORTS = { name: "COALESCE(NULLIF(p.display_name, ''), a.email)", email: 'a.email', lastActive: 'act.last_active_at', joined: 'm.joined_at', status: 'm.status', type: 'm.user_type' };
    async function listUsers(orgId, { q = '', status = '', kind = '', type = '', ouId = '', departmentId = '', gradeLevelId = '', groupId = '', sort = 'name', dir = 'asc', page = 1, pageSize = 25 } = {}) {
        const where = ['m.org_id = ?'], params = [orgId];
        if (q) { where.push("(a.email LIKE ? ESCAPE '!' OR p.display_name LIKE ? ESCAPE '!' OR m.first_name LIKE ? ESCAPE '!' OR m.last_name LIKE ? ESCAPE '!' OR m.employee_id LIKE ? ESCAPE '!')"); params.push(...Array(5).fill(like(q))); }
        if (status) { where.push('m.status = ?'); params.push(status); }
        if (kind) { where.push('m.kind = ?'); params.push(kind); }
        if (type) { where.push('m.user_type = ?'); params.push(type); }
        if (ouId) { where.push('m.ou_id = ?'); params.push(ouId); }
        if (departmentId) { where.push('m.department_id = ?'); params.push(departmentId); }
        if (gradeLevelId) { where.push('m.grade_level_id = ?'); params.push(gradeLevelId); }
        if (groupId) { where.push('EXISTS (SELECT 1 FROM munetios_org_group_members gm WHERE gm.group_id = ? AND gm.account_id = m.account_id AND gm.org_id = m.org_id)'); params.push(groupId); }
        const clause = ' WHERE ' + where.join(' AND ');
        const total = num((await one('SELECT COUNT(*) AS n FROM munetios_org_members m JOIN munetios_accounts a ON a.id = m.account_id LEFT JOIN munetios_profiles p ON p.account_id = m.account_id' + clause, params)).n);
        const order = (SORTS[sort] || SORTS.name) + (dir === 'desc' ? ' DESC' : ' ASC') + ', m.account_id ASC';
        const list = await rows(USER_SELECT + clause + ' ORDER BY ' + order + ' LIMIT ' + pageSize + ' OFFSET ' + (page - 1) * pageSize, params);
        const roleRows = list.length ? await rows('SELECT x.account_id, r.id, r.role_key, r.name FROM munetios_org_role_assignments x JOIN munetios_org_roles r ON r.id = x.role_id WHERE x.org_id = ?', [orgId]) : [];
        return {
            total,
            users: list.map(row => ({ ...userJson(row), roles: roleRows.filter(role => str(role.account_id) === str(row.account_id)).map(role => ({ id: role.id, key: role.role_key || null, name: role.name })) })),
        };
    }
    async function getUser(orgId, accountId) {
        const row = await one(USER_SELECT + ' WHERE m.org_id = ? AND m.account_id = ?', [orgId, accountId]);
        if (!row) return null;
        const [roles, groups, sessions] = await Promise.all([
            rolesFor(orgId, accountId), groupsOf(orgId, accountId),
            rows('SELECT s.token_hash, s.created_at, d.device FROM munetios_sessions s LEFT JOIN munetios_session_devices d ON d.token_hash = s.token_hash WHERE s.account_id = ? ORDER BY s.created_at DESC', [accountId]),
        ]);
        return {
            ...userJson(row), roles: roles.map(role => ({ id: role.id, key: role.key, name: role.name })), groups,
            sessions: sessions.map(session => ({ id: session.token_hash.slice(0, 16), device: session.device || 'Browser|Unknown', createdAt: new Date(session.created_at).getTime() })), // both drivers return a Date for created_at
        };
    }
    async function accountByEmail(email) {
        const row = await one('SELECT id, email FROM munetios_accounts WHERE email = ?', [email]);
        return row && { id: str(row.id), email: row.email };
    }
    async function superAdminIds(orgId) {
        return (await rows("SELECT x.account_id FROM munetios_org_role_assignments x JOIN munetios_org_roles r ON r.id = x.role_id JOIN munetios_org_members m ON m.org_id = x.org_id AND m.account_id = x.account_id WHERE x.org_id = ? AND r.role_key = 'super_admin' AND m.status = 'active'", [orgId]))
            .map(row => str(row.account_id));
    }

    /* ------------------------------------------------------------ invitations */
    // accountByEmail: the account doesn't have an id yet (it's created in the same batch), so look it up by email.
    async function createInvitation({ orgId, email, kind, accountId = null, accountByEmail = false, userType, ouId, invitedBy, ttlMs }) {
        const token = randomBytes(32).toString('hex');
        const id = newId();
        const now = Date.now();
        const account = accountByEmail ? '(SELECT id FROM munetios_accounts WHERE email = ?)' : '?';
        return {
            id, token,
            statement: ['INSERT INTO munetios_org_invitations (id, org_id, email, token_hash, kind, account_id, user_type, ou_id, invited_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ' + account + ', ?, ?, ?, ?, ?)',
                [id, orgId, email, sha256(token), kind, accountByEmail ? email : accountId, userType, ouId, invitedBy, now, now + ttlMs]],
        };
    }
    async function invitationByToken(token) {
        if (!/^[a-f0-9]{64}$/.test(String(token || ''))) return null;
        const row = await one('SELECT i.*, o.name AS org_name, o.type AS org_type, o.logo AS org_logo FROM munetios_org_invitations i JOIN munetios_orgs o ON o.id = i.org_id WHERE i.token_hash = ?', [sha256(token)]);
        if (!row || row.accepted_at || row.revoked_at || num(row.expires_at) <= Date.now()) return null;
        return {
            id: row.id, orgId: row.org_id, orgName: row.org_name, orgType: row.org_type, orgLogo: row.org_logo || null, email: row.email, kind: row.kind,
            accountId: str(row.account_id), userType: row.user_type, ouId: row.ou_id, expiresAt: num(row.expires_at), tokenHash: row.token_hash,
        };
    }
    async function listInvitations(orgId) {
        return (await rows('SELECT id, email, kind, user_type, created_at, expires_at, accepted_at, revoked_at FROM munetios_org_invitations WHERE org_id = ? AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > ? ORDER BY created_at DESC', [orgId, Date.now()]))
            .map(row => ({ id: row.id, email: row.email, kind: row.kind, userType: row.user_type, createdAt: num(row.created_at), expiresAt: num(row.expires_at) }));
    }

    /* ------------------------------------------------------------ storage and activity */
    // Encrypted sync storage (Tasks, SupaNotes, Calendar, Photos, OmniWrite, Sheets) per account: sizes only.
    async function syncUsage(accountIds) {
        if (!accountIds.length) return new Map();
        const marks = accountIds.map(() => '?').join(', ');
        const size = syncObjects ? 'COALESCE(i.object_bytes, OCTET_LENGTH(i.ciphertext))' : 'OCTET_LENGTH(i.ciphertext)';
        const totals = new Map(accountIds.map(id => [String(id), 0]));
        const main = await rows('SELECT i.account_id, SUM(' + size + ') AS bytes FROM munetios_sync_items i WHERE i.deleted = 0 AND i.account_id IN (' + marks + ') GROUP BY i.account_id', accountIds);
        for (const row of main) totals.set(str(row.account_id), (totals.get(str(row.account_id)) || 0) + Number(row.bytes || 0));
        const chunks = await rows('SELECT c.account_id, SUM(OCTET_LENGTH(c.ciphertext)) AS bytes FROM munetios_sync_item_chunks c WHERE c.account_id IN (' + marks + ') GROUP BY c.account_id', accountIds);
        for (const row of chunks) totals.set(str(row.account_id), (totals.get(str(row.account_id)) || 0) + Number(row.bytes || 0));
        return totals;
    }
    // Item counts per app (no contents, no names): which apps an organization's managed accounts use.
    async function syncAppCounts(accountIds) {
        if (!accountIds.length) return {};
        const marks = accountIds.map(() => '?').join(', ');
        const list = await rows('SELECT item_key FROM munetios_sync_items WHERE deleted = 0 AND account_id IN (' + marks + ')', accountIds);
        const counts = {};
        for (const { item_key: key } of list) {
            const app = appForSyncKey(key);
            if (app) counts[app] = (counts[app] || 0) + 1;
        }
        return counts;
    }

    return {
        rows, one, run, transaction, guardedTransaction, newId, sha256, like,
        getOrg, orgByRequest, createOrganization, updateOrg,
        getMember, rolesFor, accessFor, organizationsFor, managedOrgFor,
        units, rootUnit, unitByPath, groupsOf,
        policyRows, setPolicy, clearPolicy, effectiveFor,
        auditStatement, audit, auditPage, pruneAudit,
        listUsers, getUser, accountByEmail, superAdminIds,
        createInvitation, invitationByToken, listInvitations,
        syncUsage, syncAppCounts,
    };
}

// Which app a sync item belongs to. Workspace-scoped keys start with "ws.<workspace id>.".
function appForSyncKey(key) {
    const plain = String(key || '').replace(/^ws\.workspace-[A-Za-z0-9-]{1,64}\./, '');
    const provider = plain.split(':')[0];
    if (provider === 'munetios-tasks' || provider === 'munetios-tasks-extras') return 'tasks';
    if (provider === 'munetios-supanotes' || provider === 'munetios-supanotes-extras') return 'supanotes';
    if (provider === 'munetios-calendar') return 'calendar';
    if (provider === 'munetios-photos') return 'photos';
    if (provider === 'omniwrite-sheets') return 'sheets';
    if (provider === 'omniwrite' || provider === 'omniwrite-media' || provider === 'omniwrite-designs') return 'omniwrite';
    return null;
}

module.exports = { createOrgStore, appForSyncKey, APP_IDS };
