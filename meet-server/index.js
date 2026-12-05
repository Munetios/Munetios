'use strict';
/*
 * Munetios Meet server entry point. server.js mounts the router at /api/meet/v1 and serves /meet/.
 * Uses the existing Munetios Accounts sessions (auth.optionalAccount) and the shared MySQL pool.
 * Without a configured database it falls back to an in-memory store (meetings don't survive restarts).
 */
const { createMeetRouter } = require('./router');
const { createMysqlStore, createMemoryStore } = require('./store');

function createMeet({ auth, env = process.env }) {
    const databaseConfigured = Boolean(env.MYSQL_HOST && env.MYSQL_USER && env.MYSQL_DATABASE);
    const store = databaseConfigured ? createMysqlStore({ database: auth.database, env }) : createMemoryStore();
    const router = createMeetRouter({
        store,
        resolveAccount: databaseConfigured ? auth.optionalAccount : async () => null,
        lookupAccountByEmail: databaseConfigured ? auth.lookupAccountByEmail : async () => null,
        env,
    });
    return { router, store, sweep: () => router.sweep().catch(error => console.error('Munetios Meet maintenance failed.', error.code || error.name)) };
}

module.exports = { createMeet };
