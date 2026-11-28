'use strict';

const { createHash } = require('node:crypto');

const HOUR = 60 * 60 * 1000;
const SIGNUP_LIMIT = 20;
const TEMPORARY_SIGNUP_LIMIT = 2147242;
const TEMPORARY_SIGNUP_START = Date.parse('2026-11-28T00:00:00-05:00');
const TEMPORARY_SIGNUP_END = Date.parse('2026-11-29T00:00:00-05:00');
const sourceKey = req => createHash('sha256').update('signup:' + (req.ip || req.socket?.remoteAddress || 'unknown')).digest('hex');
const activityHour = now => Math.ceil(now / HOUR) * HOUR;
const signupEvent = (key, now) => ['INSERT INTO munetios_signup_events (source_key, created_at) VALUES (?, ?)', [key, now]];

class SignupLimitError extends Error {
    constructor() { super('signupRateLimited'); this.code = 'signupRateLimited'; }
}

async function signupRetryAfter(connection, key, now) {
    const limit = now >= TEMPORARY_SIGNUP_START && now < TEMPORARY_SIGNUP_END ? TEMPORARY_SIGNUP_LIMIT : SIGNUP_LIMIT;
    const [[row]] = await connection.execute(
        'SELECT created_at FROM munetios_signup_events WHERE source_key = ? AND created_at > ? ' +
        'ORDER BY created_at DESC LIMIT 1 OFFSET ' + (limit - 1),
        [key, now - HOUR]);
    return row ? Math.max(1, Math.ceil((Number(row.created_at) + HOUR - now) / 1000)) : 0;
}

async function recordMysqlSignup(connection, key, now) {
    await connection.execute(
        'INSERT INTO munetios_signup_sources (source_key, updated_at) VALUES (?, ?) ON DUPLICATE KEY UPDATE updated_at = VALUES(updated_at)',
        [key, now]);
    if (await signupRetryAfter(connection, key, now)) throw new SignupLimitError();
    await connection.execute(...signupEvent(key, now));
}

function accountActivityWrite(accountExpression, accountValue, now = Date.now()) {
    return [
        'INSERT INTO munetios_account_activity (account_id, last_active_at) VALUES (' + accountExpression + ', ?) ' +
        'ON DUPLICATE KEY UPDATE last_active_at = GREATEST(last_active_at, VALUES(last_active_at))',
        [accountValue, activityHour(now)],
    ];
}

function inactivityCutoff(now) {
    const date = new Date(now);
    const month = date.getUTCMonth();
    date.setUTCFullYear(date.getUTCFullYear() - 4);
    if (date.getUTCMonth() !== month) date.setUTCDate(0);
    return date.getTime();
}

async function sweepAccounts(connection, now = Date.now()) {
    const cutoff = inactivityCutoff(now);
    const sessionTime = new Date(now);
    await connection.execute(
        'DELETE FROM munetios_accounts WHERE id IN (SELECT account_id FROM ' +
        '(SELECT account_id FROM munetios_account_activity activity WHERE last_active_at <= ? ' +
        'AND NOT EXISTS (SELECT 1 FROM munetios_sessions WHERE account_id = activity.account_id AND expires_at > ?) ' +
        'ORDER BY last_active_at, account_id LIMIT 50) expired) ' +
        'AND EXISTS (SELECT 1 FROM munetios_account_activity WHERE account_id = munetios_accounts.id AND last_active_at <= ?) ' +
        'AND NOT EXISTS (SELECT 1 FROM munetios_sessions WHERE account_id = munetios_accounts.id AND expires_at > ?)',
        [cutoff, sessionTime, cutoff, sessionTime]);
    await connection.execute('DELETE FROM munetios_signup_events WHERE created_at <= ?', [now - HOUR]);
    if (!connection.atomic) await connection.execute('DELETE FROM munetios_signup_sources WHERE updated_at <= ?', [now - HOUR]);
}

module.exports = { sourceKey, activityHour, accountActivityWrite, signupEvent, signupRetryAfter, recordMysqlSignup, sweepAccounts };
