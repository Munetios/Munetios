'use strict';
/*
 * MySQL storage for Munetios Meet. The router only uses this interface, so tests run on
 * createMemoryStore() with the same methods. Only data that has to survive a restart is kept:
 * meetings, invitations, history, saved links, preferences, blocked people, recording metadata,
 * and chat logs for meetings whose host chose to keep chat. Media is never stored.
 */
const { readFileSync } = require('node:fs');
const path = require('node:path');

const json = (value, fallback) => {
    try { return value ? JSON.parse(value) : fallback; } catch { return fallback; }
};
const num = value => (value === null || value === undefined ? null : Number(value));

function meetingRow(row) {
    if (!row) return undefined;
    const { guestHostHash = null, ...settings } = json(row.settings, {});
    return {
        id: row.id,
        code: row.code,
        ownerId: String(row.owner_id),
        kind: row.kind,
        parentId: row.parent_id || null,
        title: row.title || '',
        description: row.description || '',
        startsAt: num(row.starts_at),
        durationMin: num(row.duration_min),
        recurrence: row.recurrence || null,
        timeZone: row.time_zone || null,
        settings,
        guestHostHash,
        createdAt: Number(row.created_at),
        lastActiveAt: num(row.last_active_at),
        endedAt: num(row.ended_at),
        expiresAt: num(row.expires_at),
    };
}
function invitationRow(row) {
    return row && {
        id: row.id,
        meetingId: row.meeting_id,
        inviterId: String(row.inviter_id),
        inviteeEmail: row.invitee_email || null,
        inviteeId: row.invitee_id === null || row.invitee_id === undefined ? null : String(row.invitee_id),
        status: row.status,
        createdAt: Number(row.created_at),
        expiresAt: Number(row.expires_at),
        respondedAt: num(row.responded_at),
    };
}
function recordingRow(row) {
    return row && {
        id: row.id, meetingId: row.meeting_id, accountId: String(row.account_id), title: row.title || '',
        startedAt: Number(row.started_at), endedAt: Number(row.ended_at), durationMs: Number(row.duration_ms),
        sizeBytes: Number(row.size_bytes), mime: row.mime, quality: row.quality, storage: row.storage, createdAt: Number(row.created_at),
    };
}
const publicPicturePredicate = 'NOT EXISTS (SELECT 1 FROM munetios_profile_picture_privacy q WHERE q.account_id = v.account_id AND q.show_to_everyone = 0)';

function createMysqlStore({ database, accountDatabase = database, env = process.env }) {
    let schemaReady;
    async function pool() {
        const connection = await database();
        if (!schemaReady) {
            schemaReady = (async () => {
                if (env.AUTH_AUTO_MIGRATE === 'false') return;
                const statements = readFileSync(path.join(__dirname, 'schema.sql'), 'utf8')
                    .split(';').map(sql => sql.replace(/^\s*--.*$/gm, '').trim()).filter(Boolean);
                for (const sql of statements) await connection.query(sql);
            })().catch(error => { schemaReady = null; throw error; });
        }
        await schemaReady;
        return connection;
    }
    const run = async (sql, params = []) => (await pool()).execute(sql, params);
    const guestHostFilter = " AND JSON_UNQUOTE(JSON_EXTRACT(settings, '$.guestHostHash')) = ?";
    const serializeSettings = (settings, guestHostHash) => JSON.stringify(guestHostHash ? { ...settings, guestHostHash } : settings || {});
    const meetingColumns = 'id, code, owner_id, kind, parent_id, title, description, starts_at, duration_min, recurrence, time_zone, settings, created_at, last_active_at, ended_at, expires_at';

    return {
        async createMeeting(m) {
            await run(`INSERT INTO munetios_meet_meetings (${meetingColumns}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, [
                m.id, m.code, m.ownerId, m.kind, m.parentId || null, m.title || '', m.description || '', m.startsAt ?? null, m.durationMin ?? null,
                m.recurrence || null, m.timeZone || null, serializeSettings(m.settings, m.guestHostHash), m.createdAt, null, null, m.expiresAt ?? null,
            ]);
        },
        async getMeetingByCode(code) {
            const [rows] = await run(`SELECT ${meetingColumns} FROM munetios_meet_meetings WHERE code = ?`, [code]);
            return meetingRow(rows[0]);
        },
        async getMeetingById(id) {
            const [rows] = await run(`SELECT ${meetingColumns} FROM munetios_meet_meetings WHERE id = ?`, [id]);
            return meetingRow(rows[0]);
        },
        async getPersonalRoom(ownerId, guestHostHash = null) {
            const filter = guestHostHash ? guestHostFilter : '';
            const params = guestHostHash ? [ownerId, guestHostHash] : [ownerId];
            const [rows] = await run(`SELECT ${meetingColumns} FROM munetios_meet_meetings WHERE owner_id = ? AND kind = 'personal'${filter} ORDER BY created_at LIMIT 1`, params);
            return meetingRow(rows[0]);
        },
        async updateMeeting(id, fields, guestHostHash = null) {
            const map = { title: 'title', description: 'description', startsAt: 'starts_at', durationMin: 'duration_min', recurrence: 'recurrence', timeZone: 'time_zone', lastActiveAt: 'last_active_at', endedAt: 'ended_at', expiresAt: 'expires_at' };
            const sets = [], values = [];
            for (const [key, column] of Object.entries(map)) if (key in fields) { sets.push(`${column} = ?`); values.push(fields[key] ?? null); }
            if ('settings' in fields) { sets.push('settings = ?'); values.push(serializeSettings(fields.settings, guestHostHash)); }
            if (!sets.length) return;
            await run(`UPDATE munetios_meet_meetings SET ${sets.join(', ')} WHERE id = ?`, [...values, id]);
        },
        async deleteMeeting(id) {
            const db = await pool();
            await db.execute('DELETE FROM munetios_meet_invitations WHERE meeting_id = ?', [id]);
            await db.execute('DELETE FROM munetios_meet_chat_logs WHERE meeting_id = ?', [id]);
            await db.execute('DELETE FROM munetios_meet_meetings WHERE id = ?', [id]);
        },
        async listOwnedMeetings(ownerId, guestHostHash = null) {
            const filter = guestHostHash ? guestHostFilter : '';
            const params = guestHostHash ? [ownerId, guestHostHash] : [ownerId];
            const [rows] = await run(`SELECT ${meetingColumns} FROM munetios_meet_meetings WHERE owner_id = ? AND kind <> 'breakout'${filter} ORDER BY COALESCE(starts_at, created_at) DESC`, params);
            return rows.map(meetingRow);
        },
        async listMeetingsByIds(ids) {
            const list = [...new Set(ids)].filter(Boolean);
            if (!list.length) return [];
            const meetings = [];
            for (let i = 0; i < list.length; i += 80) {
                const batch = list.slice(i, i + 80);
                const [rows] = await run(`SELECT ${meetingColumns} FROM munetios_meet_meetings WHERE id IN (${batch.map(() => '?').join(', ')})`, batch);
                meetings.push(...rows.map(meetingRow));
            }
            return meetings;
        },
        async sweepExpired(now) {
            const db = await pool();
            const [rows] = await db.execute('SELECT id FROM munetios_meet_meetings WHERE expires_at IS NOT NULL AND expires_at < ?', [now]);
            for (const row of rows) {
                await db.execute('DELETE FROM munetios_meet_invitations WHERE meeting_id = ?', [row.id]);
                await db.execute('DELETE FROM munetios_meet_chat_logs WHERE meeting_id = ?', [row.id]);
                await db.execute('DELETE FROM munetios_meet_meetings WHERE id = ?', [row.id]);
            }
            await db.execute('DELETE FROM munetios_meet_chat_logs WHERE expires_at < ?', [now]);
            await db.execute("UPDATE munetios_meet_invitations SET status = 'expired' WHERE status = 'pending' AND expires_at < ?", [now]);
            return rows.length;
        },

        /* invitations */
        async createInvitation(inv) {
            await run('INSERT INTO munetios_meet_invitations (id, token_hash, meeting_id, inviter_id, invitee_email, invitee_id, status, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
                [inv.id, inv.tokenHash, inv.meetingId, inv.inviterId, inv.inviteeEmail || null, inv.inviteeId || null, 'pending', inv.createdAt, inv.expiresAt]);
        },
        async getInvitationByToken(tokenHash) {
            const [rows] = await run('SELECT * FROM munetios_meet_invitations WHERE token_hash = ?', [tokenHash]);
            return invitationRow(rows[0]);
        },
        async getInvitation(id) {
            const [rows] = await run('SELECT * FROM munetios_meet_invitations WHERE id = ?', [id]);
            return invitationRow(rows[0]);
        },
        async listInvitationsFor(accountId) {
            const [rows] = await run("SELECT * FROM munetios_meet_invitations WHERE invitee_id = ? AND status IN ('pending', 'accepted') ORDER BY created_at DESC", [accountId]);
            return rows.map(invitationRow);
        },
        async listInvitationsForMeeting(meetingId) {
            const [rows] = await run('SELECT * FROM munetios_meet_invitations WHERE meeting_id = ? ORDER BY created_at DESC', [meetingId]);
            return rows.map(invitationRow);
        },
        async hasInvitation(meetingId, accountId, now) {
            const [rows] = await run("SELECT 1 FROM munetios_meet_invitations WHERE meeting_id = ? AND invitee_id = ? AND status IN ('pending', 'accepted') AND expires_at > ? LIMIT 1", [meetingId, accountId, now]);
            return rows.length > 0;
        },
        async setInvitationStatus(id, status, now) {
            await run('UPDATE munetios_meet_invitations SET status = ?, responded_at = ? WHERE id = ?', [status, now, id]);
        },

        /* history */
        async addHistory(meetingId, accountId, joinedAt) {
            await run('INSERT IGNORE INTO munetios_meet_history (meeting_id, account_id, joined_at) VALUES (?, ?, ?)', [meetingId, accountId, joinedAt]);
        },
        async closeHistory(meetingId, accountId, joinedAt, leftAt) {
            await run('UPDATE munetios_meet_history SET left_at = ? WHERE meeting_id = ? AND account_id = ? AND joined_at = ?', [leftAt, meetingId, accountId, joinedAt]);
        },
        async listHistory(accountId) {
            const [rows] = await run('SELECT meeting_id, MAX(joined_at) AS joined_at, MAX(left_at) AS left_at FROM munetios_meet_history WHERE account_id = ? GROUP BY meeting_id ORDER BY MAX(joined_at) DESC', [accountId]);
            return rows.map(row => ({ meetingId: row.meeting_id, joinedAt: Number(row.joined_at), leftAt: num(row.left_at) }));
        },
        async clearHistory(accountId) { await run('DELETE FROM munetios_meet_history WHERE account_id = ?', [accountId]); },

        /* saved links */
        async listSaved(accountId) {
            const [rows] = await run('SELECT code, label, created_at FROM munetios_meet_saved_links WHERE account_id = ? ORDER BY created_at DESC', [accountId]);
            return rows.map(row => ({ code: row.code, label: row.label, createdAt: Number(row.created_at) }));
        },
        async saveLink(accountId, code, label, now) {
            await run('INSERT INTO munetios_meet_saved_links (account_id, code, label, created_at) VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE label = VALUES(label)', [accountId, code, label, now]);
        },
        async removeSaved(accountId, code) { await run('DELETE FROM munetios_meet_saved_links WHERE account_id = ? AND code = ?', [accountId, code]); },

        /* preferences */
        async getPreferences(accountId) {
            const [rows] = await run('SELECT prefs, updated_at FROM munetios_meet_preferences WHERE account_id = ?', [accountId]);
            return rows[0] ? { prefs: json(rows[0].prefs, {}), updatedAt: Number(rows[0].updated_at) } : null;
        },
        async savePreferences(accountId, prefs, now) {
            await run('INSERT INTO munetios_meet_preferences (account_id, prefs, updated_at) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE prefs = VALUES(prefs), updated_at = VALUES(updated_at)', [accountId, JSON.stringify(prefs), now]);
        },
        async clearPreferences(accountId) { await run('DELETE FROM munetios_meet_preferences WHERE account_id = ?', [accountId]); },

        /* blocked people */
        async listBlocked(accountId) {
            const [rows] = await run('SELECT blocked_id, created_at FROM munetios_meet_blocked WHERE account_id = ? ORDER BY created_at DESC', [accountId]);
            const people = new Map((await this.people(rows.map(row => row.blocked_id))).map(person => [person.accountId, person]));
            return rows.map(row => {
                const accountId = String(row.blocked_id);
                const person = people.get(accountId);
                return { accountId, email: person?.email || '', name: person?.displayName || '', createdAt: Number(row.created_at) };
            });
        },
        async isBlocked(accountId, otherId) {
            const [rows] = await run('SELECT 1 FROM munetios_meet_blocked WHERE account_id = ? AND blocked_id = ? LIMIT 1', [accountId, otherId]);
            return rows.length > 0;
        },
        async block(accountId, otherId, now) { await run('INSERT IGNORE INTO munetios_meet_blocked (account_id, blocked_id, created_at) VALUES (?, ?, ?)', [accountId, otherId, now]); },
        async unblock(accountId, otherId) { await run('DELETE FROM munetios_meet_blocked WHERE account_id = ? AND blocked_id = ?', [accountId, otherId]); },

        /* recordings (metadata only; the files stay on the recorder's device) */
        async addRecording(rec) {
            await run('INSERT INTO munetios_meet_recordings (id, meeting_id, account_id, title, started_at, ended_at, duration_ms, size_bytes, mime, quality, storage, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
                [rec.id, rec.meetingId, rec.accountId, rec.title, rec.startedAt, rec.endedAt, rec.durationMs, rec.sizeBytes, rec.mime, rec.quality, rec.storage, rec.createdAt]);
        },
        async listRecordings(accountId) {
            const [rows] = await run('SELECT * FROM munetios_meet_recordings WHERE account_id = ? ORDER BY created_at DESC', [accountId]);
            return rows.map(recordingRow);
        },
        async deleteRecording(accountId, id) {
            const [result] = await run('DELETE FROM munetios_meet_recordings WHERE account_id = ? AND id = ?', [accountId, id]);
            return result.affectedRows > 0;
        },
        async clearRecordings(accountId) { await run('DELETE FROM munetios_meet_recordings WHERE account_id = ?', [accountId]); },

        /* chat logs (only when the host keeps chat after the meeting) */
        async saveChatLog(meetingId, data, now, expiresAt) {
            await run('INSERT INTO munetios_meet_chat_logs (meeting_id, data, updated_at, expires_at) VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE data = VALUES(data), updated_at = VALUES(updated_at), expires_at = VALUES(expires_at)',
                [meetingId, JSON.stringify(data), now, expiresAt]);
        },
        async getChatLog(meetingId, now) {
            const [rows] = await run('SELECT data FROM munetios_meet_chat_logs WHERE meeting_id = ? AND expires_at > ?', [meetingId, now]);
            return rows[0] ? json(rows[0].data, []) : null;
        },
        async deleteChatLog(meetingId) { await run('DELETE FROM munetios_meet_chat_logs WHERE meeting_id = ?', [meetingId]); },

        /* people */
        async people(accountIds) {
            const ids = [...new Set(accountIds.map(String))].filter(id => /^\d+$/.test(id));
            if (!ids.length) return [];
            const connection = await accountDatabase();
            const [rows] = await connection.execute(
                'SELECT a.id AS account_id, a.email, p.display_name, (v.account_id IS NOT NULL) AS has_picture FROM munetios_accounts a ' +
                'LEFT JOIN munetios_profiles p ON p.account_id = a.id LEFT JOIN munetios_profile_pictures v ON v.account_id = a.id AND ' + publicPicturePredicate + ' ' +
                'WHERE a.id IN (' + ids.map(() => '?').join(', ') + ')', ids);
            return rows.map(row => ({ accountId: String(row.account_id), email: row.email, displayName: row.display_name || '', hasPicture: Boolean(row.has_picture) }));
        },
    };
}

// In-memory store with the same interface. Used by the tests, and when no database is configured
// (local development without MySQL), so meetings work but don't survive a restart.
function createMemoryStore() {
    const meetings = new Map(), invitations = new Map(), history = [], saved = new Map(), prefs = new Map(), blocked = new Map(), recordings = new Map(), chatLogs = new Map();
    const peopleDirectory = new Map();
    const copy = value => (value ? JSON.parse(JSON.stringify(value)) : value ?? null);
    return {
        persistent: false,
        meetings, invitations, peopleDirectory,
        async createMeeting(m) { meetings.set(m.id, copy({ parentId: null, description: '', lastActiveAt: null, endedAt: null, ...m, ownerId: String(m.ownerId) })); },
        async getMeetingByCode(code) { return copy([...meetings.values()].find(m => m.code === code)); },
        async getMeetingById(id) { return copy(meetings.get(id)); },
        async getPersonalRoom(ownerId, guestHostHash = null) { return copy([...meetings.values()].find(m => m.ownerId === String(ownerId) && (m.guestHostHash || null) === guestHostHash && m.kind === 'personal')); },
        async updateMeeting(id, fields) { const m = meetings.get(id); if (m) Object.assign(m, copy(fields)); },
        async deleteMeeting(id) {
            meetings.delete(id); chatLogs.delete(id);
            for (const [key, inv] of invitations) if (inv.meetingId === id) invitations.delete(key);
        },
        async listOwnedMeetings(ownerId, guestHostHash = null) { return [...meetings.values()].filter(m => m.ownerId === String(ownerId) && (m.guestHostHash || null) === guestHostHash && m.kind !== 'breakout').map(copy); },
        async listMeetingsByIds(ids) { return ids.map(id => meetings.get(id)).filter(Boolean).map(copy); },
        async sweepExpired(now) {
            let removed = 0;
            for (const m of [...meetings.values()]) if (m.expiresAt && m.expiresAt < now) { await this.deleteMeeting(m.id); removed++; }
            for (const [id, log] of chatLogs) if (log.expiresAt < now) chatLogs.delete(id);
            for (const inv of invitations.values()) if (inv.status === 'pending' && inv.expiresAt < now) inv.status = 'expired';
            return removed;
        },
        async createInvitation(inv) { invitations.set(inv.id, copy({ ...inv, inviterId: String(inv.inviterId), inviteeId: inv.inviteeId ? String(inv.inviteeId) : null, status: 'pending', respondedAt: null })); },
        async getInvitationByToken(tokenHash) { return copy([...invitations.values()].find(i => i.tokenHash === tokenHash)); },
        async getInvitation(id) { return copy(invitations.get(id)); },
        async listInvitationsFor(accountId) { return [...invitations.values()].filter(i => i.inviteeId === String(accountId) && ['pending', 'accepted'].includes(i.status)).map(copy); },
        async listInvitationsForMeeting(meetingId) { return [...invitations.values()].filter(i => i.meetingId === meetingId).map(copy); },
        async hasInvitation(meetingId, accountId, now) { return [...invitations.values()].some(i => i.meetingId === meetingId && i.inviteeId === String(accountId) && ['pending', 'accepted'].includes(i.status) && i.expiresAt > now); },
        async setInvitationStatus(id, status, now) { const inv = invitations.get(id); if (inv) { inv.status = status; inv.respondedAt = now; } },
        async addHistory(meetingId, accountId, joinedAt) { history.push({ meetingId, accountId: String(accountId), joinedAt, leftAt: null }); },
        async closeHistory(meetingId, accountId, joinedAt, leftAt) { const h = history.find(x => x.meetingId === meetingId && x.accountId === String(accountId) && x.joinedAt === joinedAt); if (h) h.leftAt = leftAt; },
        async listHistory(accountId) {
            const latest = new Map();
            for (const h of history) if (h.accountId === String(accountId) && (!latest.has(h.meetingId) || latest.get(h.meetingId).joinedAt < h.joinedAt)) latest.set(h.meetingId, h);
            return [...latest.values()].sort((a, b) => b.joinedAt - a.joinedAt).map(h => ({ meetingId: h.meetingId, joinedAt: h.joinedAt, leftAt: h.leftAt }));
        },
        async clearHistory(accountId) { for (let i = history.length - 1; i >= 0; i--) if (history[i].accountId === String(accountId)) history.splice(i, 1); },
        async listSaved(accountId) { return [...(saved.get(String(accountId)) || new Map()).values()].sort((a, b) => b.createdAt - a.createdAt).map(copy); },
        async saveLink(accountId, code, label, now) {
            if (!saved.has(String(accountId))) saved.set(String(accountId), new Map());
            const list = saved.get(String(accountId));
            list.set(code, { code, label, createdAt: list.get(code)?.createdAt || now });
        },
        async removeSaved(accountId, code) { saved.get(String(accountId))?.delete(code); },
        async getPreferences(accountId) { return copy(prefs.get(String(accountId))); },
        async savePreferences(accountId, value, now) { prefs.set(String(accountId), { prefs: copy(value), updatedAt: now }); },
        async clearPreferences(accountId) { prefs.delete(String(accountId)); },
        async listBlocked(accountId) {
            return [...(blocked.get(String(accountId)) || new Map()).entries()].map(([id, createdAt]) => {
                const person = peopleDirectory.get(id);
                return { accountId: id, email: person?.email || '', name: person?.displayName || '', createdAt };
            });
        },
        async isBlocked(accountId, otherId) { return Boolean(blocked.get(String(accountId))?.has(String(otherId))); },
        async block(accountId, otherId, now) { if (!blocked.has(String(accountId))) blocked.set(String(accountId), new Map()); blocked.get(String(accountId)).set(String(otherId), now); },
        async unblock(accountId, otherId) { blocked.get(String(accountId))?.delete(String(otherId)); },
        async addRecording(rec) { recordings.set(rec.id, copy({ ...rec, accountId: String(rec.accountId) })); },
        async listRecordings(accountId) { return [...recordings.values()].filter(r => r.accountId === String(accountId)).sort((a, b) => b.createdAt - a.createdAt).map(copy); },
        async deleteRecording(accountId, id) { const r = recordings.get(id); if (!r || r.accountId !== String(accountId)) return false; recordings.delete(id); return true; },
        async clearRecordings(accountId) { for (const [id, r] of recordings) if (r.accountId === String(accountId)) recordings.delete(id); },
        async saveChatLog(meetingId, data, now, expiresAt) { chatLogs.set(meetingId, { data: copy(data), updatedAt: now, expiresAt }); },
        async getChatLog(meetingId, now) { const log = chatLogs.get(meetingId); return log && log.expiresAt > now ? copy(log.data) : null; },
        async deleteChatLog(meetingId) { chatLogs.delete(meetingId); },
        async people(ids) {
            return [...new Set(ids.map(String))].map(id => peopleDirectory.get(id)).filter(Boolean)
                .map(p => ({ accountId: p.id, email: p.email, displayName: p.displayName || '', hasPicture: Boolean(p.picture) }));
        },
    };
}

module.exports = { createMysqlStore, createMemoryStore };
