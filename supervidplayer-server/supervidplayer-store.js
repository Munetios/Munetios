const { randomUUID, createHash } = require('node:crypto');
const { readFile } = require('node:fs/promises');
const path = require('node:path');
const parse = value => typeof value === 'string' ? JSON.parse(value) : value;
const key = (...values) => createHash('sha256').update(JSON.stringify(values)).digest('hex');
function failure(code, status = 400) { return Object.assign(new Error(code), { code, status }); }
class SuperVidPlayerStore {
  constructor(db) { this.db = db; this.initializing = null; }
  ready() {
    // A SQLite pool (svp-sqlite.js) makes the tables itself; the schema file is MySQL's
    if (this.db.ownsSchema) return this.initializing ??= Promise.resolve();
    return this.initializing ??= readFile(path.join(__dirname, 'supervidplayer-schema.sql'), 'utf8').then(async sql => {
      for (const statement of sql.split(';').map(value => value.trim()).filter(Boolean)) await this.db.query(statement);
    }).catch(error => { this.initializing = null; throw error; });
  }
  async get(kind, id, connection = this.db, lock = false) {
    const [rows] = await connection.execute('SELECT document FROM munetios_svp_records WHERE kind = ? AND id = ?' + (lock ? ' FOR UPDATE' : ''), [kind, String(id || '')]);
    return rows.length ? parse(rows[0].document) : null;
  }
  async list(kind, { owner, parent, limit = 100, cursor = '', query = '', captioned = false } = {}, connection = this.db) {
    const clauses = ['kind = ?'], values = [kind];
    if (owner !== undefined) { clauses.push('owner_id = ?'); values.push(String(owner)); }
    if (parent !== undefined) { clauses.push('parent_id = ?'); values.push(String(parent)); }
    if (cursor) { clauses.push('id < ?'); values.push(String(cursor)); }
    if (captioned) clauses.push("JSON_LENGTH(document, '$.captions') > 0");
    if (query) {
      const fields = ["title", "name", "username", "content"].map(field => "JSON_UNQUOTE(JSON_EXTRACT(document, '$." + field + "'))");
      clauses.push("LOWER(CONCAT_WS(' ', " + fields.join(", ") + ")) LIKE ?");
      values.push('%' + query.toLowerCase().replace(/[\\%_]/g, char => '\\' + char) + '%');
    }
    values.push(Math.min(1000, Math.max(1, Number(limit) || 100)));
    const [rows] = await connection.query('SELECT document FROM munetios_svp_records WHERE ' + clauses.join(' AND ') + ' ORDER BY id DESC LIMIT ?', values);
    return rows.map(row => parse(row.document));
  }
  async watchedVideoIds(owner) {
    const [rows] = await this.db.execute(
      "SELECT JSON_UNQUOTE(JSON_EXTRACT(document,'$.videoId')) AS videoId FROM munetios_svp_records WHERE kind='history' AND owner_id=?",
      [owner]
    );
    return new Set(rows.map(row => row.videoId));
  }
  async put(kind, document, { owner = document.ownerAccountId || '', parent = document.channelId || '' } = {}, connection = this.db, create = false) {
    if (!document.id) document.id = randomUUID();
    document.updatedAt = new Date().toISOString(); document.createdAt ||= document.updatedAt;
    await connection.execute('INSERT INTO munetios_svp_records (kind, id, owner_id, parent_id, document) VALUES (?, ?, ?, ?, ?)' + (create ? '' : ' ON DUPLICATE KEY UPDATE owner_id=VALUES(owner_id), parent_id=VALUES(parent_id), document=VALUES(document), updated_at=CURRENT_TIMESTAMP(3)'), [kind, String(document.id), String(owner), String(parent), JSON.stringify(document)]);
    return document;
  }
  async remove(kind, id, connection = this.db) { const [result] = await connection.execute('DELETE FROM munetios_svp_records WHERE kind=? AND id=?', [kind, String(id)]); return result.affectedRows > 0; }
  async transaction(work) {
    const connection = await this.db.getConnection();
    try { await connection.beginTransaction(); const result = await (this.db.within ? this.db.within(connection, () => work(connection)) : work(connection)); await connection.commit(); return result; }
    catch (error) { await connection.rollback(); throw error; } finally { connection.release(); }
  }
  async change(kind, id, work) {
    return this.transaction(async connection => {
      const [rows] = await connection.execute('SELECT document,owner_id,parent_id FROM munetios_svp_records WHERE kind=? AND id=? FOR UPDATE',[kind,String(id)]);
      if (!rows.length) throw failure('not_found', 404);
      const document = parse(rows[0].document);
      await work(document, connection);
      return this.put(kind, document, {owner:rows[0].owner_id,parent:rows[0].parent_id}, connection);
    });
  }
  async count(kind,{owner,parent}={}) {
    const clauses=['kind=?'],values=[kind];
    if(owner!==undefined){clauses.push('owner_id=?');values.push(String(owner));}
    if(parent!==undefined){clauses.push('parent_id=?');values.push(String(parent));}
    const [[row]]=await this.db.execute('SELECT COUNT(*) AS total FROM munetios_svp_records WHERE '+clauses.join(' AND '),values);return Number(row.total);
  }
  // Records of one kind under a parent that were saved or renewed in the last `days` days
  async countRecent(kind, parent, days) {
    const [[row]] = await this.db.execute('SELECT COUNT(*) AS total FROM munetios_svp_records WHERE kind=? AND parent_id=? AND updated_at >= CURRENT_TIMESTAMP(3) - INTERVAL ? DAY', [kind, String(parent), Number(days)]);
    return Number(row.total);
  }
  async publicVideoCount(channelId) {
    const field = name => "NULLIF(JSON_UNQUOTE(JSON_EXTRACT(document,'$." + name + "')),'null')";
    const visibility = field('visibility'), publishAt = field('publishAt'), expiresAt = field('expiresAt');
    const now = new Date().toISOString();
    const [[row]] = await this.db.execute(
      `SELECT COUNT(*) AS total FROM munetios_svp_records WHERE kind='video' AND parent_id=?
       AND (${visibility}='public' OR (${visibility}='scheduled' AND ${publishAt} IS NOT NULL))
       AND COALESCE(${field('status')},'ready') IN ('ready','live') AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(document,'$.guidelineCheck.state')),'')<>'blocked'
       AND COALESCE(${field('published')},'true')='true'
       AND COALESCE(${field('familyOnly')},'false')='false' AND ${field('familyId')} IS NULL
       AND (${visibility}<>'scheduled' OR ${publishAt}<=?) AND (${expiresAt} IS NULL OR ${expiresAt}>?)`,
      [channelId, now, now]
    );
    return Number(row.total);
  }
  async requireOwned(kind, id, owner, connection = this.db) {
    const document = await this.get(kind, id, connection);
    if (!document) throw failure('not_found', 404);
    if (!owner || document.ownerAccountId !== owner) throw failure('forbidden', 403);
    return document;
  }
  async nextId(name) {
    return this.transaction(async connection => {
      await connection.execute('INSERT IGNORE INTO munetios_svp_counters (name,value) VALUES (?,0)', [name]);
      await connection.execute('UPDATE munetios_svp_counters SET value=value+1 WHERE name=?', [name]);
      const [[row]] = await connection.execute('SELECT value FROM munetios_svp_counters WHERE name=?', [name]);
      return String(row.value);
    });
  }
  // Search suggestion feedback: no account id is kept, only whether the sender was signed in
  async saveSearchFeedback({ query, suggestions, reason, details, locale, signedIn }) {
    const id = randomUUID();
    await this.db.execute('INSERT INTO munetios_svp_search_feedback (id, search_query, suggestions, reason, details, locale, signed_in) VALUES (?, ?, ?, ?, ?, ?, ?)', [id, query, JSON.stringify(suggestions), reason, details, locale, signedIn ? 1 : 0]);
    return id;
  }
  // Newest first; cursor is the last item's "<createdAt>|<id>"
  async listSearchFeedback({ reason = '', cursor = '', limit = 50 } = {}) {
    const clauses = [], values = [];
    if (reason) { clauses.push('reason = ?'); values.push(reason); }
    const [at, after] = String(cursor || '').split('|');
    if (at && after && Number.isFinite(Date.parse(at))) { clauses.push('(created_at < ? OR (created_at = ? AND id < ?))'); values.push(new Date(at), new Date(at), after); }
    values.push(Math.max(1, Number(limit) || 50));
    const [rows] = await this.db.query('SELECT id, search_query, suggestions, reason, details, locale, signed_in, created_at FROM munetios_svp_search_feedback' + (clauses.length ? ' WHERE ' + clauses.join(' AND ') : '') + ' ORDER BY created_at DESC, id DESC LIMIT ?', values);
    return rows.map(row => ({ id: row.id, query: row.search_query, suggestions: typeof row.suggestions === 'string' ? JSON.parse(row.suggestions) : row.suggestions, reason: row.reason, details: row.details, locale: row.locale, signedIn: Boolean(row.signed_in), createdAt: new Date(row.created_at).toISOString() }));
  }
  async deleteSearchFeedback(id) {
    await this.db.execute('DELETE FROM munetios_svp_search_feedback WHERE id = ?', [String(id)]);
  }
  // Suggestions moderators hid from search (kind 'suggest-hidden', matched without case), cached for 30 seconds
  async hiddenSuggestions() {
    if (this.hiddenCache && Date.now() - this.hiddenCache.at < 30000) return this.hiddenCache.set;
    const [rows] = await this.db.execute("SELECT document FROM munetios_svp_records WHERE kind='suggest-hidden'");
    const set = new Set(rows.map(row => String(parse(row.document).text || '').toLocaleLowerCase()).filter(Boolean));
    this.hiddenCache = { at: Date.now(), set };
    return set;
  }
  forgetHiddenSuggestions() { this.hiddenCache = null; }
  async limitAction(account, action, maximum, seconds) {
    await this.transaction(async connection => {
      await connection.execute(
        'INSERT INTO munetios_svp_action_limits (account_id,action_name,window_start,attempts) VALUES (?,?,UTC_TIMESTAMP(),1) ON DUPLICATE KEY UPDATE attempts=IF(TIMESTAMPDIFF(SECOND,window_start,UTC_TIMESTAMP())>=?,1,attempts+1),window_start=IF(TIMESTAMPDIFF(SECOND,window_start,UTC_TIMESTAMP())>=?,UTC_TIMESTAMP(),window_start)',
        [account, action, seconds, seconds]
      );
      const [[row]] = await connection.execute('SELECT attempts FROM munetios_svp_action_limits WHERE account_id=? AND action_name=?', [account, action]);
      if (row.attempts > maximum) throw failure('rate_limited', 429);
    });
  }
}
module.exports = { SuperVidPlayerStore, key, failure };
