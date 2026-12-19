'use strict';
/*
 * SQL adapters for Munetios Drive. The store only uses this interface:
 *   all(sql, params) -> rows, run(sql, params) -> { changes }, tx(work) -> result, dialect, sql helpers.
 *  - mysqlAdapter: the account database (MySQL or MariaDB) through auth's connection pool.
 *  - sqliteAdapter: node:sqlite, used by the tests. Its SQL matches Cloudflare D1.
 * Queries are written once. The few dialect differences (upserts, string concatenation) go through helpers.
 */
const { readFileSync } = require('node:fs');
const path = require('node:path');

function statements(file) {
    return readFileSync(path.join(__dirname, file), 'utf8')
        .split(';').map(sql => sql.replace(/^\s*--.*$/gm, '').trim()).filter(Boolean);
}

const helpers = dialect => ({
    dialect,
    concat: (...parts) => dialect === 'mysql' ? `CONCAT(${parts.join(', ')})` : `(${parts.join(' || ')})`,
    insertIgnore: dialect === 'mysql' ? 'INSERT IGNORE' : 'INSERT OR IGNORE',
    // upsert('drive_views', ['account_id', 'item_id', 'viewed_at'], ['account_id', 'item_id'], 'viewed_at = EXCLUDED_viewed_at')
    upsert(table, columns, keys, updates) {
        const head = `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`;
        const set = updates.replace(/EXCLUDED_(\w+)/g, (m, column) => dialect === 'mysql' ? `VALUES(${column})` : `excluded.${column}`);
        return dialect === 'mysql' ? `${head} ON DUPLICATE KEY UPDATE ${set}` : `${head} ON CONFLICT(${keys.join(', ')}) DO UPDATE SET ${set}`;
    },
    greatest: (a, b) => dialect === 'mysql' ? `GREATEST(${a}, ${b})` : `MAX(${a}, ${b})`,
    forUpdate: dialect === 'mysql' ? ' FOR UPDATE' : '',
});

function mysqlAdapter(getPool, { autoMigrate = true } = {}) {
    let ready;
    async function pool() {
        const db = await getPool();
        if (!ready) {
            ready = (async () => {
                if (!autoMigrate) return;
                for (const sql of statements('schema.mysql.sql')) await db.query(sql);
            })().catch(error => { ready = null; throw error; });
        }
        await ready;
        return db;
    }
    const scoped = run => ({
        ...helpers('mysql'),
        all: async (sql, params = []) => (await run(sql, params))[0],
        run: async (sql, params = []) => ({ changes: (await run(sql, params))[0].affectedRows }),
    });
    const adapter = {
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
                try { await connection.rollback(); } catch { /* the connection is released below */ }
                throw error;
            } finally {
                connection.release();
            }
        },
        ready: () => pool(),
    };
    return adapter;
}

// node:sqlite runs synchronously on one connection, so transactions are serialized with a queue:
// statements from other requests wait until the open transaction finishes.
function sqliteAdapter(file = ':memory:') {
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(file);
    db.exec('PRAGMA journal_mode = WAL');
    for (const sql of statements('schema.sqlite.sql')) db.exec(sql);
    let queue = Promise.resolve();
    const clean = params => params.map(value => (typeof value === 'boolean' ? Number(value) : value === undefined ? null : value));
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
        ready: async () => adapter,
        close: () => db.close(),
    };
    return adapter;
}

module.exports = { mysqlAdapter, sqliteAdapter, helpers, statements };
