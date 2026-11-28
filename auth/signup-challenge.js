'use strict';

const { createHash, randomBytes, randomInt } = require('node:crypto');

const LIFETIME = 10 * 60 * 1000;
const MIN_AGE = 600;
const GOOGLE_SIGNUP_COOKIE = 'munetios-google-signup-proof';
const glyphs = {
    A: '01110 10001 10001 11111 10001 10001 10001',
    C: '01111 10000 10000 10000 10000 10000 01111',
    E: '11111 10000 10000 11110 10000 10000 11111',
    F: '11111 10000 10000 11110 10000 10000 10000',
    H: '10001 10001 10001 11111 10001 10001 10001',
    K: '10001 10010 10100 11000 10100 10010 10001',
    M: '10001 11011 10101 10101 10001 10001 10001',
    N: '10001 11001 11001 10101 10011 10011 10001',
    P: '11110 10001 10001 11110 10000 10000 10000',
    R: '11110 10001 10001 11110 10100 10010 10001',
    T: '11111 00100 00100 00100 00100 00100 00100',
    U: '10001 10001 10001 10001 10001 10001 01110',
    V: '10001 10001 10001 10001 10001 01010 00100',
    X: '10001 10001 01010 00100 01010 10001 10001',
    Y: '10001 10001 01010 00100 00100 00100 00100',
};
const alphabet = Object.keys(glyphs);

function letterImage(letters) {
    const paths = [...letters].map((letter, index) => {
        const shape = [...glyphs[letter].replaceAll(' ', '')].map((pixel, i) => (
            pixel === '1' ? `M${i % 5 * 4} ${Math.floor(i / 5) * 4}h4v4h-4z` : ''
        )).join('');
        return `<path transform="translate(${15 + index * 30} ${randomInt(12, 21)}) rotate(${randomInt(-8, 9)} 10 14)" d="${shape}"/>`;
    }).join('');
    const lines = Array.from({ length: 7 }, () =>
        `M${randomInt(0, 40)} ${randomInt(6, 50)}Q${randomInt(45, 120)} ${randomInt(0, 55)} ${randomInt(125, 166)} ${randomInt(6, 50)}`
    ).join('');
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="170" height="56" viewBox="0 0 170 56"><rect width="170" height="56" rx="8" fill="#f1ebff"/><path d="${lines}" fill="none" stroke="#aca0c2" stroke-width="1"/><g fill="#261647">${paths}</g></svg>`;
    return 'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64');
}

const challengeWrite = challenge => [
    'INSERT INTO munetios_signup_challenges (nonce, expires_at) VALUES (?, ?)',
    [challenge.nonce, challenge.expires],
];
const usedChallenge = error => error?.code === 'signupChallengeInvalid' ||
    (error?.code === 'ER_DUP_ENTRY' && /munetios_signup_challenges/.test(error.message));

function createSignupGuard(vault) {
    const purpose = (key, kind) => `signup:${kind}:${key}`;
    function read(token, key, kind) {
        if (typeof token !== 'string' || token.length > 1024) return null;
        try {
            const ticket = JSON.parse(vault.open(token, purpose(key, kind)));
            if (Date.now() < ticket.issued + MIN_AGE || ticket.expires <= Date.now()) return null;
            return ticket;
        } catch { return null; }
    }
    return {
        issue(key, captcha) {
            const issued = Date.now();
            const letters = captcha ? Array.from({ length: 5 }, () => alphabet[randomInt(alphabet.length)]).join('') : '';
            const data = { nonce: randomBytes(16).toString('hex'), issued, expires: issued + LIFETIME, letters };
            return { token: vault.seal(JSON.stringify(data), purpose(key, 'form')), expires: data.expires, wait: MIN_AGE,
                image: letters ? letterImage(letters) : null };
        },
        async verify(connection, key, body, captchaRequired = false) {
            const work = body?.signupWork;
            if (body?.companyWebsite !== '' || !Number.isInteger(work) || work < 0 || work >= 1000000 ||
                typeof body.signupToken !== 'string' || body.signupToken.length > 1024) return { error: 'signupChallengeInvalid' };
            const digest = createHash('sha256').update(body.signupToken + ':' + work).digest();
            if (digest[0] !== 0 || digest[1] > 15) return { error: 'signupChallengeInvalid' };
            const ticket = read(body.signupToken, key, 'form');
            if (!ticket) return { error: 'signupChallengeInvalid' };
            if (captchaRequired && !ticket.letters) return { error: 'signupCaptchaRequired' };
            if (ticket.letters && (typeof body.captchaAnswer !== 'string' || body.captchaAnswer.trim().toUpperCase() !== ticket.letters)) {
                try { await connection.execute(...challengeWrite(ticket)); }
                catch (error) { if (!usedChallenge(error)) throw error; }
                return { error: 'signupCaptchaInvalid' };
            }
            return { nonce: ticket.nonce, issued: ticket.issued, expires: ticket.expires, captchaPassed: Boolean(ticket.letters) };
        },
        googleProof(challenge, key) { return vault.seal(JSON.stringify(challenge), purpose(key, 'google')); },
        readGoogle(token, key) { return read(token, key, 'google'); },
    };
}

module.exports = { GOOGLE_SIGNUP_COOKIE, createSignupGuard, challengeWrite, usedChallenge };
