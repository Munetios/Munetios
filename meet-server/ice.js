'use strict';
/*
 * ICE server configuration for Munetios Meet, from environment variables only.
 * Nothing here is a built-in server or credential: with no variables set, browsers use
 * host candidates only (same machine or same network).
 *
 *   MEET_STUN_URLS        comma-separated stun:/stuns: URLs of your own STUN servers
 *   MEET_TURN_URLS        comma-separated turn:/turns: URLs of your TURN servers (for example coturn)
 *   MEET_TURN_SECRET      coturn "use-auth-secret" shared secret: short-lived credentials are minted per participant
 *   MEET_TURN_USERNAME    static TURN username (only when MEET_TURN_SECRET isn't used)
 *   MEET_TURN_CREDENTIAL  static TURN password (only when MEET_TURN_SECRET isn't used)
 *   MEET_TURN_TTL_SECONDS lifetime of minted credentials (default 43200 = 12 hours)
 *   MEET_ICE_TRANSPORT    "relay" to force every connection through TURN (hides participant IP addresses from each other)
 */
const { createHmac } = require('node:crypto');

const list = value => String(value || '').split(',').map(item => item.trim()).filter(Boolean);
const valid = (urls, schemes) => urls.filter(url => schemes.some(scheme => url.toLowerCase().startsWith(scheme + ':')));

function iceConfigFromEnv(env = process.env) {
    const stun = valid(list(env.MEET_STUN_URLS), ['stun', 'stuns']);
    const turn = valid(list(env.MEET_TURN_URLS), ['turn', 'turns']);
    const ttl = Math.max(300, Number(env.MEET_TURN_TTL_SECONDS) || 43200);
    const relayOnly = env.MEET_ICE_TRANSPORT === 'relay' && turn.length > 0;
    return {
        configured: stun.length > 0 || turn.length > 0,
        turnConfigured: turn.length > 0 && Boolean(env.MEET_TURN_SECRET || (env.MEET_TURN_USERNAME && env.MEET_TURN_CREDENTIAL)),
        // Builds the RTCConfiguration for one participant. Credentials are never sent to people who haven't joined.
        forParticipant(participantId, now = Date.now()) {
            const iceServers = [];
            if (stun.length) iceServers.push({ urls: stun });
            if (turn.length) {
                if (env.MEET_TURN_SECRET) {
                    // TURN REST API (draft-uberti-behave-turn-rest): username "<expiry>:<id>", password HMAC-SHA1(secret, username).
                    const username = `${Math.floor(now / 1000) + ttl}:${participantId}`;
                    const credential = createHmac('sha1', env.MEET_TURN_SECRET).update(username).digest('base64');
                    iceServers.push({ urls: turn, username, credential });
                } else if (env.MEET_TURN_USERNAME && env.MEET_TURN_CREDENTIAL) {
                    iceServers.push({ urls: turn, username: env.MEET_TURN_USERNAME, credential: env.MEET_TURN_CREDENTIAL });
                }
            }
            return { iceServers, iceTransportPolicy: relayOnly ? 'relay' : 'all', bundlePolicy: 'max-bundle', rtcpMuxPolicy: 'require' };
        },
    };
}

module.exports = { iceConfigFromEnv };
