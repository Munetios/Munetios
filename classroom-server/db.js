'use strict';
/*
 * SQL adapters for Munetios Classroom. The store only uses: all(sql, params), run(sql, params), tx(work), helpers.
 *  - mysqlAdapter: the Munetios Accounts database (MySQL or MariaDB) through auth's connection pool.
 *  - sqliteAdapter: node:sqlite, used by tests and local runs without MySQL. Its SQL matches Cloudflare storage.
 * Cloudflare uses developer-beta/d1/classroom-storage.mjs (Durable Object SQLite) with the same schema.sql.
 */
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { helpers } = require('../drive-server/db');

const SCHEMA = path.join(__dirname, 'schema.sql');

function statements(text = readFileSync(SCHEMA, 'utf8')) {
    return text.split(';').map(sql => sql.replace(/^\s*--.*$/gm, '').trim()).filter(Boolean);
}

const clean = params => params.map(value => (typeof value === 'boolean' ? Number(value) : value === undefined ? null : value));

function mysqlAdapter(getPool, { autoMigrate = true } = {}) {
    let ready;
    async function pool() {
        const db = await getPool();
        if (!ready) {
            ready = (async () => {
                if (!autoMigrate) return;
                for (const sql of statements()) {
                    // MySQL has no CREATE INDEX IF NOT EXISTS: create it and ignore "duplicate key name".
                    const statement = sql.replace(/CREATE INDEX IF NOT EXISTS/i, 'CREATE INDEX');
                    try { await db.query(statement); }
                    catch (error) { if (error.code !== 'ER_DUP_KEYNAME') throw error; }
                }
            })().catch(error => { ready = null; throw error; });
        }
        await ready;
        return db;
    }
    const scoped = run => ({
        ...helpers('mysql'),
        all: async (sql, params = []) => (await run(sql, clean(params)))[0],
        run: async (sql, params = []) => ({ changes: (await run(sql, clean(params)))[0].affectedRows }),
    });
    return {
        ...scoped(async (sql, params) => (await pool()).query(sql, params)),
        async tx(work) {
            const connection = await (await pool()).getConnection();
            try {
                await connection.beginTransaction();
                const inner = scoped((sql, params) => connection.query(sql, params));
                inner.tx = next => next(inner);
                const result = await work(inner);
                await connection.commit();
                return result;
            } catch (error) {
                try { await connection.rollback(); } catch { /* released below */ }
                throw error;
            } finally {
                connection.release();
            }
        },
    };
}

// node:sqlite is synchronous on one connection, so statements are queued behind open transactions.
function sqliteAdapter(file = ':memory:') {
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(file);
    if (file !== ':memory:') db.exec('PRAGMA journal_mode = WAL');
    for (const sql of statements()) db.exec(sql);
    let queue = Promise.resolve();
    const raw = {
        all: (sql, params = []) => db.prepare(sql).all(...clean(params)).map(row => ({ ...row })),
        run: (sql, params = []) => ({ changes: Number(db.prepare(sql).run(...clean(params)).changes) }),
    };
    const locked = fn => {
        const next = queue.then(fn, fn);
        queue = next.catch(() => {});
        return next;
    };
    const adapter = {
        ...helpers('sqlite'),
        all: (sql, params) => locked(() => raw.all(sql, params)),
        run: (sql, params) => locked(() => raw.run(sql, params)),
        tx(work) {
            return locked(async () => {
                db.exec('BEGIN IMMEDIATE');
                const inner = { ...helpers('sqlite'), all: async (s, p) => raw.all(s, p), run: async (s, p) => raw.run(s, p) };
                inner.tx = next => next(inner);
                try {
                    const result = await work(inner);
                    db.exec('COMMIT');
                    return result;
                } catch (error) {
                    db.exec('ROLLBACK');
                    throw error;
                }
            });
        },
        close: () => db.close(),
    };
    return adapter;
}

module.exports = { mysqlAdapter, sqliteAdapter, statements, SCHEMA };
