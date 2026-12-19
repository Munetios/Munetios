'use strict';
/*
 * Munetios Classroom wiring for the local Express server (server.js).
 *  - SQL: the existing Munetios Accounts database (MySQL or MariaDB) through auth.database.
 *    Set CLASSROOM_SQLITE_FILE to keep Classroom data in a local SQLite file instead.
 *  - Accounts and people: the Munetios Accounts session and profile names.
 *  - Optional extra encryption for private text: CLASSROOM_MASTER_KEY. Without it, Classroom stores private text
 *    as plain text and relies on the database or disk encryption at rest.
 * Cloudflare runs the same router in a Durable Object (developer-beta/d1/account-worker.mjs).
 */
const { mysqlAdapter, sqliteAdapter } = require('./db');
const { loadClassroomKey, createClassroomCrypto } = require('./crypto');
const { createClassroomStore } = require('./store');
const { createClassroomRouter } = require('./router');
const { mysqlPeople } = require('../drive-server/index');

function createMaintenance(store, { log = console } = {}) {
    let running = false;
    return async function sweep() {
        if (running) return;
        running = true;
        try { await store.pruneNotifications(); }
        catch (error) { log.error('Munetios Classroom maintenance failed.', error.code || error.name); }
        finally { running = false; }
    };
}

function createClassroom({ auth, env = process.env }) {
    const crypto = createClassroomCrypto(loadClassroomKey(env));
    const db = env.CLASSROOM_SQLITE_FILE
        ? sqliteAdapter(env.CLASSROOM_SQLITE_FILE)
        : mysqlAdapter(auth.database, { autoMigrate: env.AUTH_AUTO_MIGRATE !== 'false' && env.CLASSROOM_AUTO_MIGRATE !== 'false' });
    const store = createClassroomStore({ db, crypto });
    const router = createClassroomRouter({
        store, env,
        resolveAccount: auth.optionalAccount,
        lookupAccountByEmail: auth.lookupAccountByEmail,
        lookupPeople: mysqlPeople(auth.database),
    });
    return { router, store, sweep: createMaintenance(store) };
}

module.exports = { createClassroom, createMaintenance };
