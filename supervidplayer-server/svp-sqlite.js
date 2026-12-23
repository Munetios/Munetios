'use strict';
// SuperVidPlayer on SQLite: a drop-in for the mysql2 pool the server uses (query, execute, getConnection), used on
// Cloudflare, where it runs on a SQLite Durable Object's storage (createDurableObjectPool), and in tests (createSqlitePool).
// It translates the MySQL the server writes (JSON_EXTRACT, ON DUPLICATE KEY UPDATE, INTERVAL, ...) into SQLite and keeps
// MySQL's results: JSON columns come back parsed, DATETIME columns as Dates, writes as { affectedRows, insertId }.
// SQLite has one writer, so a transaction holds the database until it ends; other work waits its turn.
const { AsyncLocalStorage } = require('node:async_hooks');
const fs = require('node:fs');
const path = require('node:path');

const NOW = "strftime('%Y-%m-%d %H:%M:%f','now')";
const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS munetios_svp_records (kind TEXT NOT NULL, id TEXT NOT NULL, owner_id TEXT NOT NULL DEFAULT '',
    parent_id TEXT NOT NULL DEFAULT '', document TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (${NOW}),
    updated_at TEXT NOT NULL DEFAULT (${NOW}), PRIMARY KEY (kind, id))`,
  'CREATE INDEX IF NOT EXISTS svp_owner ON munetios_svp_records (kind, owner_id, updated_at)',
  'CREATE INDEX IF NOT EXISTS svp_parent ON munetios_svp_records (kind, parent_id, created_at)',
  `CREATE TABLE IF NOT EXISTS munetios_svp_import_rows (source_id TEXT NOT NULL, table_name TEXT NOT NULL, row_id TEXT NOT NULL,
    document TEXT NOT NULL, PRIMARY KEY (source_id, table_name, row_id))`,
  'CREATE TABLE IF NOT EXISTS munetios_svp_counters (name TEXT NOT NULL PRIMARY KEY, value INTEGER NOT NULL DEFAULT 0)',
  `CREATE TABLE IF NOT EXISTS munetios_svp_action_limits (account_id TEXT NOT NULL, action_name TEXT NOT NULL,
    window_start TEXT NOT NULL, attempts INTEGER NOT NULL, PRIMARY KEY (account_id, action_name))`,
  `CREATE TABLE IF NOT EXISTS munetios_svp_search_feedback (id TEXT NOT NULL PRIMARY KEY, search_query TEXT NOT NULL,
    suggestions TEXT NOT NULL, reason TEXT NOT NULL, details TEXT NOT NULL, locale TEXT NOT NULL DEFAULT '',
    signed_in INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT (${NOW}))`,
  'CREATE INDEX IF NOT EXISTS svp_search_feedback_reason ON munetios_svp_search_feedback (reason, created_at)',
];
// The unique key each table's ON DUPLICATE KEY UPDATE hits
const KEYS = {
  munetios_svp_records: 'kind, id', munetios_svp_import_rows: 'source_id, table_name, row_id', munetios_svp_counters: 'name',
  munetios_svp_action_limits: 'account_id, action_name', munetios_svp_search_feedback: 'id',
};
const JSON_COLUMNS = new Set(['document', 'suggestions']);
const DATE_COLUMNS = new Set(['created_at', 'updated_at', 'window_start']);
const UNITS = { SECOND: 'seconds', MINUTE: 'minutes', HOUR: 'hours', DAY: 'days', MONTH: 'months', YEAR: 'years' };

// MySQL's JSON_UNQUOTE(JSON_EXTRACT()) gives text: true/false/null as words, strings without quotes
const unquote = (doc, at) => `(CASE json_type(${doc},${at}) WHEN 'true' THEN 'true' WHEN 'false' THEN 'false' WHEN 'null' THEN 'null' ELSE json_extract(${doc},${at}) END)`;
const shift = (base, sign, amount, unit) => `strftime('%Y-%m-%d %H:%M:%f',${base},'${sign}'||(${amount})||' ${UNITS[unit.toUpperCase()]}')`;
const TIME = String.raw`(\?|CURRENT_TIMESTAMP\(3\)|UTC_TIMESTAMP\(\)|NOW\(\)|[\w.]+)`;
const cache = new Map();

// Rewrites every call of a function (case-insensitive), with its arguments split at top-level commas
function calls(sql, name, rewrite) {
  const pattern = new RegExp('(?<![\\w.])' + name + '\\s*\\(', 'gi');
  let out = '', last = 0, match;
  while ((match = pattern.exec(sql))) {
    let depth = 1, quote = null, index = match.index + match[0].length;
    const args = []; let start = index;
    for (; index < sql.length && depth; index++) {
      const char = sql[index];
      if (quote) { if (char === quote) quote = null; continue; }
      if (char === "'" || char === '"') quote = char;
      else if (char === '(') depth++;
      else if (char === ')') { if (--depth === 0) args.push(sql.slice(start, index).trim()); }
      else if (char === ',' && depth === 1) { args.push(sql.slice(start, index).trim()); start = index + 1; }
    }
    out += sql.slice(last, match.index) + rewrite(args.map(arg => calls(arg, name, rewrite)));
    last = index; pattern.lastIndex = index;
  }
  return last ? out + sql.slice(last) : sql;
}
// JSON_UNQUOTE(JSON_EXTRACT(doc, path)): a literal path is read twice; a ? path once, through a subquery
function unquoteCall([inner]) {
  const extract = /^JSON_EXTRACT\(\s*([\s\S]+?)\s*,\s*('[^']*'|\?)\s*\)$/i.exec(inner);
  if (!extract) return 'json_extract(' + inner + ",'$')";
  const [, doc, at] = extract;
  if (at !== '?') return unquote(doc, at);
  return `(SELECT CASE v WHEN 'true' THEN 'true' WHEN 'false' THEN 'false' WHEN 'null' THEN 'null' ELSE json_extract(v,'$') END FROM (SELECT (${doc} -> ?) AS v))`;
}

function translate(sql) {
  let out = cache.get(sql);
  if (out !== undefined) return out;
  out = calls(calls(sql, 'JSON_UNQUOTE', unquoteCall), 'LOCATE', ([needle, haystack]) => 'instr(' + haystack + ',' + needle + ')')
    .replace(/JSON_EXTRACT\(\s*'(true|false|null)'\s*,\s*'\$'\s*\)/gi, "json('$1')")
    .replace(/\bJSON_EXTRACT\(/gi, 'json_extract(')
    .replace(/\bJSON_SET\(/gi, 'json_set(')
    .replace(/\bJSON_OBJECT\(/gi, 'json_object(')
    .replace(/\bJSON_LENGTH\(/gi, 'json_array_length(')
    .replace(/TIMESTAMPDIFF\(\s*SECOND\s*,\s*([\w.]+)\s*,\s*UTC_TIMESTAMP\(\)\s*\)/gi, "(unixepoch('now')-unixepoch($1))")
    .replace(new RegExp(String.raw`\bDATE_(ADD|SUB)\(\s*${TIME}\s*,\s*INTERVAL\s+(\?|\d+)\s+(\w+)\s*\)`, 'gi'), (_, op, base, amount, unit) => shift(base, op.toUpperCase() === 'ADD' ? '+' : '-', amount, unit))
    .replace(new RegExp(String.raw`${TIME}\s*([-+])\s*INTERVAL\s+(\?|\d+)\s+(\w+)`, 'gi'), (_, base, sign, amount, unit) => shift(base, sign, amount, unit))
    .replace(/\bDATE_FORMAT\(\s*([\w.]+)\s*,\s*('[^']*')\s*\)/gi, 'strftime($2,$1)')
    .replace(/\bCURRENT_TIMESTAMP\(3\)|\bNOW\(\)/gi, NOW)
    .replace(/\bUTC_TIMESTAMP\(\)/gi, "strftime('%Y-%m-%d %H:%M:%S','now')")
    .replace(/(?<![\w])IF\(/g, 'iif(')
    .replace(/\bLEAST\(/gi, 'min(').replace(/\bGREATEST\(/gi, 'max(')
    .replace(/\bAS\s+(UN)?SIGNED\b/gi, 'AS INTEGER')
    .replace(/\s+FOR\s+UPDATE(?:\s+(?:SKIP\s+LOCKED|NOWAIT))?\b/gi, '')
    .replace(/\bINSERT\s+IGNORE\s+INTO\b/gi, 'INSERT OR IGNORE INTO')
    .replace(/\bLIKE\s+\?/gi, "LIKE ? ESCAPE '\\'");
  const upsert = /\bON\s+DUPLICATE\s+KEY\s+UPDATE\s+([\s\S]*)$/i.exec(out);
  if (upsert) {
    const table = /INSERT\s+(?:OR\s+IGNORE\s+)?INTO\s+(\w+)/i.exec(out)?.[1];
    const assignments = upsert[1].trim();
    const noOp = /^(\w+)\s*=\s*(?:\1|VALUES\(\1\))$/i.test(assignments);
    if (!noOp && !KEYS[table]) throw new Error('svp-sqlite: no unique key known for ' + table);
    // INSERT ... SELECT needs a WHERE before ON CONFLICT, or SQLite reads ON as a join
    let head = out.slice(0, upsert.index).trimEnd();
    if (/\bSELECT\b/i.test(head) && !/\bWHERE\b/i.test(head)) head += ' WHERE true';
    out = head + (noOp ? ' ON CONFLICT DO NOTHING' : ' ON CONFLICT (' + KEYS[table] + ') DO UPDATE SET ' + assignments.replace(/\bVALUES\((\w+)\)/gi, 'excluded.$1'));
  }
  cache.set(sql, out);
  return out;
}

// Dates and ISO times as SQLite text ("YYYY-MM-DD HH:MM:SS.sss", UTC), booleans as 1/0 like mysql2
function param(value) {
  if (value instanceof Date) return value.toISOString().replace('T', ' ').replace('Z', '');
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (value === undefined) return null;
  if (typeof value === 'bigint' || typeof value === 'number' || typeof value === 'string' || value === null || value instanceof Uint8Array) return value;
  return JSON.stringify(value);
}

// mysql2's query() expands an array for IN (?)
function expand(sql, params) {
  if (!params.some(Array.isArray)) return [sql, params];
  let index = 0, quote = null, out = '';
  const values = [];
  for (const char of sql) {
    if (quote) { if (char === quote) quote = null; out += char; continue; }
    if (char === "'" || char === '"') { quote = char; out += char; continue; }
    if (char !== '?') { out += char; continue; }
    const value = params[index++];
    if (Array.isArray(value)) { out += value.length ? value.map(() => '?').join(',') : 'NULL'; values.push(...value); }
    else { out += '?'; values.push(value); }
  }
  return [out, values];
}

// The errors the server checks for, with MySQL's codes: a duplicate key is ER_DUP_ENTRY (1062)
function mysqlError(error, sql) {
  const extended = Number(error.errcode);
  if (extended === 1555 || extended === 2067 || /UNIQUE constraint failed|PRIMARY KEY/i.test(error.message)) {
    return Object.assign(new Error('Duplicate entry: ' + error.message), { code: 'ER_DUP_ENTRY', errno: 1062, sql });
  }
  if (process.env.SVP_SQLITE_DEBUG) console.error('svp-sqlite:', error.message, '\n', sql);
  error.sql = sql;
  return error;
}

function shape(row) {
  for (const column of Object.keys(row)) {
    const value = row[column];
    if (typeof value !== 'string') continue;
    if (JSON_COLUMNS.has(column)) { try { row[column] = JSON.parse(value); } catch { /* not JSON: leave it */ } }
    else if (DATE_COLUMNS.has(column) && /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d/.test(value)) row[column] = new Date(value.replace(' ', 'T') + 'Z');
  }
  return { ...row };
}

// The pool, over an engine: { all(sql, values), write(sql, values) -> { changes, lastId }, begin(), commit(), rollback(),
// savepoint(name), release(name), rollbackTo(name) } for Node's SQLite, or { ..., atomic(work) } for a Durable Object,
// whose SQL can't run BEGIN/COMMIT: there a transaction is ctx.storage.transaction(work).
function createPool(engine) {
  const statementsSeen = new Set();
  function run(sql, params = []) {
    // The MySQL schema file (store.ready) is already covered by SCHEMA
    if (/^\s*CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+munetios_svp_/i.test(sql)) return [{ affectedRows: 0, insertId: 0 }, undefined];
    const [text, values] = expand(sql, params || []);
    const translated = translate(text);
    const bound = values.map(param);
    try {
      if (/^\s*(SELECT|WITH|PRAGMA)\b/i.test(translated) || /\bRETURNING\b/i.test(translated)) return [engine.all(translated, bound).map(shape), []];
      const result = engine.write(translated, bound);
      return [{ affectedRows: Number(result.changes), insertId: Number(result.lastId || 0) }, undefined];
    } catch (error) {
      if (!statementsSeen.has(translated) && process.env.SVP_SQLITE_DEBUG) console.error('svp-sqlite:', error.message, '\n', translated);
      throw mysqlError(error, translated);
    } finally { statementsSeen.add(translated); }
  }

  // One writer: a transaction owns the database until it ends, and work from other requests waits its turn.
  // Work inside the transaction (store.transaction runs it through within()) goes straight through.
  const scope = new AsyncLocalStorage();
  let locked = false, holder = null;
  const waiters = [];
  const acquire = () => locked ? new Promise(resolve => waiters.push(resolve)) : (locked = true, Promise.resolve());
  const unlock = () => { const next = waiters.shift(); if (next) next(); else locked = false; };
  async function call(sql, params) {
    if (holder && scope.getStore() === holder) return run(sql, params);
    await acquire();
    try { return run(sql, params); } finally { unlock(); }
  }

  let nextConnection = 0;
  async function getConnection() {
    // Whether this is a transaction inside another is decided when it begins: code may start one without awaiting it,
    // and the outer transaction can be over by then.
    const self = { id: ++nextConnection, open: false, parent: null, savepoint: null };
    const finish = () => { if (self.open) { self.open = false; holder = null; unlock(); } };
    const insideOpen = () => Boolean(self.parent && self.parent === holder && self.parent.open && self.savepoint);
    const active = () => self.open || insideOpen();
    const direct = (sql, params) => active() ? run(sql, params) : call(sql, params);
    return {
      get self() { return self.parent || self; },
      get nested() { return Boolean(self.parent); },
      execute: direct, query: direct,
      async beginTransaction() {
        const inside = scope.getStore();
        if (inside && inside === holder && inside.open) {
          self.parent = inside; self.savepoint = 'svp_' + self.id;
          if (!engine.atomic) engine.savepoint(self.savepoint);
          return;
        }
        await acquire();
        holder = self; self.open = true;
        if (!engine.atomic) { try { engine.begin(); } catch (error) { finish(); throw error; } }
      },
      async commit() {
        if (self.parent) { if (insideOpen() && !engine.atomic) engine.release(self.savepoint); self.savepoint = null; return; }
        try { if (!engine.atomic) engine.commit(); } finally { finish(); }
      },
      async rollback() {
        if (self.parent) {
          if (insideOpen() && !engine.atomic) { engine.rollbackTo(self.savepoint); engine.release(self.savepoint); }
          self.savepoint = null; return;
        }
        try { if (!engine.atomic) engine.rollback(); } finally { finish(); }
      },
      release() { if (self.open) { try { if (!engine.atomic) engine.rollback(); } finally { finish(); } } },
    };
  }

  return {
    query: call, execute: call, getConnection,
    ownsSchema: true, // SCHEMA is applied when the pool opens (store.ready skips the MySQL file)
    // Runs a transaction's work so that pool queries made inside it belong to it. On a Durable Object the work runs
    // inside ctx.storage.transaction, which undoes every write if it throws.
    within(connection, work) {
      const run = () => scope.run(connection.self, work);
      return engine.atomic && !connection.nested ? engine.atomic(run) : run();
    },
    close() { engine.close?.(); },
  };
}

// Node's built-in SQLite (tests, and any server without MySQL)
function createSqlitePool(file = process.env.SVP_SQLITE_PATH || path.join(__dirname, 'data', 'svp.db')) {
  const { DatabaseSync } = require('node:sqlite');
    if (file !== ':memory:') fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  const database = new DatabaseSync(file);
  database.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA busy_timeout=5000;');
  for (const statement of SCHEMA) database.exec(statement);
  const statements = new Map();
  const prepare = sql => { let statement = statements.get(sql); if (!statement) { statement = database.prepare(sql); statements.set(sql, statement); } return statement; };
  // ROLLBACK after an error SQLite already undid would fail; that's fine (Node 22 has no isTransaction to ask first)
  const quietly = sql => { try { database.exec(sql); } catch { /* nothing open */ } };
  return createPool({
    all: (sql, values) => prepare(sql).all(...values),
    write: (sql, values) => { const result = prepare(sql).run(...values); return { changes: result.changes, lastId: result.lastInsertRowid }; },
    begin: () => database.exec('BEGIN IMMEDIATE'), commit: () => database.exec('COMMIT'), rollback: () => quietly('ROLLBACK'),
    savepoint: name => database.exec('SAVEPOINT ' + name), release: name => database.exec('RELEASE ' + name),
    rollbackTo: name => database.exec('ROLLBACK TO ' + name),
    close: () => database.close(),
  });
}

// A SQLite-backed Durable Object's storage (ctx.storage): SuperVidPlayer on Cloudflare
function createDurableObjectPool(storage) {
  const sql = storage.sql;
  storage.transactionSync(() => { for (const statement of SCHEMA) sql.exec(statement); });
  return createPool({
    all: (query, values) => sql.exec(query, ...values).toArray(),
    write: (query, values) => { sql.exec(query, ...values).toArray(); return { changes: sql.exec('SELECT changes() AS n').one().n, lastId: 0 }; },
    atomic: work => storage.transaction(work),
  });
}

module.exports = { createSqlitePool, createDurableObjectPool, createPool, translate, SCHEMA };
