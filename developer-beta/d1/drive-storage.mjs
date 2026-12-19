import schema from '../../drive-server/schema.sqlite.sql';
import database from '../../drive-server/db.js';

const statements = schema.split(';').map(sql => sql.replace(/^\s*--.*$/gm, '').trim()).filter(Boolean);
const bindings = values => values.map(value => typeof value === 'boolean' ? Number(value) : value ?? null);

export function createDriveDatabase(storage) {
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

export function createDrivePeople(database) {
    return async ids => {
        const accounts = ids.filter(id => /^\d{1,20}$/.test(String(id)));
        const people = [];
        for (let offset = 0; offset < accounts.length; offset += 100) {
            const batch = accounts.slice(offset, offset + 100);
            const { results } = await database.prepare(
                `SELECT a.id, a.email, p.display_name FROM munetios_accounts a
                LEFT JOIN munetios_profiles p ON p.account_id = a.id
                WHERE a.id IN (${batch.map(() => '?').join(', ')})`
            ).bind(...batch).all();
            people.push(...results.map(row => ({ id: String(row.id), email: row.email, displayName: row.display_name || '' })));
        }
        return people;
    };
}
