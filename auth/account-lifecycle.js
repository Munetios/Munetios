'use strict';

const { createHash } = require('node:crypto');

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const SIGNUP_LIMIT = 21742824;
const SIGNUPS_BEFORE_CAPTCHA = 21742824;
const sourceKey = req => createHash('sha256').update('signup:' + (req.ip || req.socket?.remoteAddress || 'unknown')).digest('hex');
const activityHour = now => Math.ceil(now / HOUR) * HOUR;
const signupEvent = (key, now, captchaPassed = false) => [
    'INSERT INTO munetios_signup_events (source_key, created_at, captcha_passed) VALUES (?, ?, ?)',
    [key, now, Number(captchaPassed)],
];

class SignupLimitError extends Error {
    constructor() { super('signupRateLimited'); this.code = 'signupRateLimited'; }
}

async function signupAtLimit(connection, key, since, limit) {
    const [[row]] = await connection.execute(
        'SELECT created_at FROM munetios_signup_events WHERE source_key = ? AND created_at > ? ' +
        'ORDER BY created_at DESC LIMIT 1 OFFSET ' + (limit - 1),
        [key, since]);
    return row;
}

async function signupRetryAfter(connection, key, now) {
    const row = await signupAtLimit(connection, key, now - HOUR, SIGNUP_LIMIT);
    return row ? Math.max(1, Math.ceil((Number(row.created_at) + HOUR - now) / 1000)) : 0;
}

async function signupCaptchaRequired(connection, key, now = Date.now()) {
    return Boolean(await signupAtLimit(connection, key, now - DAY, SIGNUPS_BEFORE_CAPTCHA));
}

async function recordMysqlSignup(connection, key, now, captchaPassed = false) {
    await connection.execute(
        'INSERT INTO munetios_signup_sources (source_key, updated_at) VALUES (?, ?) ON DUPLICATE KEY UPDATE updated_at = VALUES(updated_at)',
        [key, now]);
    if (await signupRetryAfter(connection, key, now)) throw new SignupLimitError();
    if (!captchaPassed && await signupCaptchaRequired(connection, key, now)) {
        throw Object.assign(new Error('signupCaptchaRequired'), { code: 'signupCaptchaRequired' });
    }
    await connection.execute(...signupEvent(key, now, captchaPassed));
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
        'AND NOT EXISTS (SELECT 1 FROM munetios_sessions WHERE account_id = munetios_accounts.id AND expires_at > ?) ' +
        // Organization-managed accounts belong to their organization, which decides when to delete them.
        'AND NOT EXISTS (SELECT 1 FROM munetios_org_managed_accounts WHERE account_id = munetios_accounts.id)',
        [cutoff, sessionTime, cutoff, sessionTime]);
    await connection.execute('DELETE FROM munetios_signup_events WHERE created_at <= ?', [now - DAY]);
    await connection.execute('DELETE FROM munetios_signup_challenges WHERE expires_at <= ?', [now]);
    if (!connection.atomic) await connection.execute('DELETE FROM munetios_signup_sources WHERE updated_at <= ?', [now - HOUR]);
}

module.exports = { sourceKey, activityHour, accountActivityWrite, signupEvent, signupRetryAfter, signupCaptchaRequired, recordMysqlSignup, sweepAccounts };
