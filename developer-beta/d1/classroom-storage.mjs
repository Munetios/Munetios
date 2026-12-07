import schema from '../../classroom-server/schema.sql';
import database from '../../drive-server/db.js';

// Munetios Classroom on Cloudflare: the Durable Object's SQLite storage (encrypted at rest by Cloudflare),
// with the same schema and queries as the local SQLite and MySQL adapters.
const statements = schema.split(';').map(sql => sql.replace(/^\s*--.*$/gm, '').trim()).filter(Boolean);
const bindings = values => values.map(value => typeof value === 'boolean' ? Number(value) : value ?? null);

export function createClassroomDatabase(storage) {
    const sql = storage.sql;
    storage.transactionSync(() => {
        for (const statement of statements) sql.exec(statement);
    });
    const scoped = {
        ...database.helpers('sqlite'),
        all: async (query, values = []) => sql.exec(query, ...bindings(values)).toArray(),
        run: async (query, values = []) => ({ changes: sql.exec(query, ...bindings(values)).rowsWritten }),
        tx: work => work(scoped),
    };
    return { ...scoped, tx: work => storage.transaction(() => work(scoped)) };
}
