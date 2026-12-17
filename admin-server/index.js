'use strict';
/*
 * Munetios for Business and Munetios for Education: the organization platform behind the Admin Console.
 *   createAdmin({ auth, env, driveAdmin }) → { router, enforcement, sweep }
 *     router       /api/admin/v1
 *     enforcement  middleware for each app's API (see enforcement.js)
 *     sweep        removes audit events older than each organization's retention setting
 */
const { createOrgStore } = require('./store');
const { createAdminRouter } = require('./router');
const { createEnforcement } = require('./enforcement');
const { createTxtResolver } = require('./dns');
const { hashPassword } = require('../auth/router');
const { indexRows, resolvePolicy } = require('./policies');

function createAdmin({ auth, env = process.env, driveAdmin = null, resolveTxt = createTxtResolver(), mailTransport, publicOrigin = null }) {
    const store = createOrgStore({ database: auth.database, syncObjects: Boolean(auth.syncObjects) });
    const enforcement = createEnforcement({ auth, store });
    const router = createAdminRouter({
        auth, store, env, resolveTxt, hashPassword, driveAdmin, publicOrigin,
        ...(mailTransport ? { mailTransport } : {}),
        onPolicyChange: orgId => enforcement.invalidate(orgId),
        admitApp: (req, res, app) => enforcement.admit(req, res, app),
        evaluateApp: (req, res, app, request) => enforcement.evaluate(req, res, app, request),
    });
    async function sweep() {
        const orgs = await store.rows('SELECT id, type FROM munetios_orgs');
        for (const org of orgs) {
            const days = resolvePolicy('retention', org.type, indexRows(await store.policyRows(org.id, 'retention'))).value.auditDays;
            await store.pruneAudit(org.id, days);
        }
        await store.run('DELETE FROM munetios_org_invitations WHERE expires_at < ? AND accepted_at IS NULL', [Date.now() - 30 * 86400000]);
    }
    return { router, enforcement, store, sweep };
}

module.exports = { createAdmin };
