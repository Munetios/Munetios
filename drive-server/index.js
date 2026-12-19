'use strict';
/*
 * Munetios Drive wiring for the local Express server (server.js) and the Workers deployment.
 *  - SQL: the existing Munetios Accounts database (auth.database), no separate account database.
 *  - Objects: encrypted chunks on disk in DRIVE_DATA_DIR (or an R2 bucket on Workers).
 *  - Maintenance: purges Trash after 30 days, cancels expired uploads (releasing their reserved storage),
 *    and recomputes storage counters.
 */
const path = require('node:path');
const { mysqlAdapter } = require('./db');
const { diskObjects } = require('./objects');
const { loadMasterKey, createDriveCrypto } = require('./crypto');
const { createDriveStore } = require('./store');
const { createDriveRouter } = require('./router');

const DEFAULT_QUOTA = 50_000_000_000; // 50 GB per Munetios account

function quotaFrom(env) {
    const value = Number(env.DRIVE_STORAGE_QUOTA);
    return Number.isSafeInteger(value) && value > 0 ? value : DEFAULT_QUOTA;
}

// Display names come from the account database (munetios_profiles). Only id, email, and display name are read.
function mysqlPeople(database) {
    return async ids => {
        const list = ids.filter(id => /^\d{1,20}$/.test(String(id)));
        if (!list.length) return [];
        const db = await database();
        const [rows] = await db.query(`SELECT a.id, a.email, p.display_name FROM munetios_accounts a LEFT JOIN munetios_profiles p ON p.account_id = a.id WHERE a.id IN (${list.map(() => '?').join(', ')})`, list);
        return rows.map(row => ({ id: String(row.id), email: row.email, displayName: row.display_name || '' }));
    };
}

function createMaintenance(store, { log = console } = {}) {
    let running = false;
    let lastReconcile = 0;
    return async function sweep() {
        if (running) return;
        running = true;
        try {
            for (let round = 0; round < 50; round++) {
                const expired = await store.expiredTrash(100);
                if (!expired.length) break;
                for (const item of expired) await store.deleteForever(item.ownerId, item);
            }
            for (let round = 0; round < 50; round++) {
                const uploads = await store.expiredUploads(100);
                if (!uploads.length) break;
                for (const upload of uploads) await store.cancelUpload(upload);
            }
            if (Date.now() - lastReconcile > 24 * 60 * 60 * 1000) {
                let after = '';
                for (;;) {
                    const ids = await store.accountsWithDrive(after, 200);
                    if (!ids.length) break;
                    for (const id of ids) await store.reconcile(id);
                    after = ids[ids.length - 1];
                }
                lastReconcile = Date.now();
            }
        } catch (error) {
            log.error('Munetios Drive maintenance failed.', error.code || error.name);
        } finally {
            running = false;
        }
    };
}

function createDrive({ auth, env = process.env }) {
    const crypto = createDriveCrypto(loadMasterKey(env));
    const db = mysqlAdapter(auth.database, { autoMigrate: env.AUTH_AUTO_MIGRATE !== 'false' && env.DRIVE_AUTO_MIGRATE !== 'false' });
    const objects = diskObjects(env.DRIVE_DATA_DIR || path.join(__dirname, 'data', 'objects'));
    const store = createDriveStore({ db, objects, crypto, quota: quotaFrom(env) });
    const router = createDriveRouter({
        store, crypto, env,
        resolveAccount: auth.optionalAccount,
        lookupAccountByEmail: auth.lookupAccountByEmail,
        lookupPeople: mysqlPeople(auth.database),
    });
    return { router, store, sweep: createMaintenance(store) };
}

module.exports = { createDrive, createMaintenance, mysqlPeople, quotaFrom, DEFAULT_QUOTA };
