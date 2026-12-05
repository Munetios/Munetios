'use strict';
/*
 * In-memory token-bucket rate limits for Munetios Meet. Each bucket refills continuously.
 * Keys are IP addresses, account IDs, or participant IDs; nothing is persisted or logged.
 */
function createLimiter({ capacity, refillPerSecond }) {
    const buckets = new Map();
    let lastSweep = Date.now();
    function sweep(now) {
        if (now - lastSweep < 60000) return;
        lastSweep = now;
        for (const [key, bucket] of buckets) if (bucket.tokens >= capacity && now - bucket.at > 60000) buckets.delete(key);
    }
    return {
        // Returns 0 when allowed, or the number of seconds to wait.
        take(key, cost = 1, now = Date.now()) {
            if (!key) return 0;
            sweep(now);
            const bucket = buckets.get(key) || { tokens: capacity, at: now };
            bucket.tokens = Math.min(capacity, bucket.tokens + ((now - bucket.at) / 1000) * refillPerSecond);
            bucket.at = now;
            buckets.set(key, bucket);
            if (bucket.tokens < cost) return Math.max(1, Math.ceil((cost - bucket.tokens) / refillPerSecond));
            bucket.tokens -= cost;
            return 0;
        },
        reset() { buckets.clear(); },
    };
}

function createMeetLimits(env = process.env) {
    const scale = Math.max(0.1, Number(env.MEET_RATE_LIMIT_SCALE) || 1);
    const make = (capacity, perSecond) => createLimiter({ capacity: capacity * scale, refillPerSecond: perSecond * scale });
    return {
        create: make(30, 30 / 600),        // meetings created per account: 30 burst, 30 per 10 minutes
        join: make(40, 40 / 300),          // join and lookup attempts per IP
        lookup: make(120, 2),              // meeting code lookups per IP (slows code guessing)
        invite: make(60, 60 / 3600),       // invitations per account per hour
        signal: make(600, 60),             // WebRTC signaling messages per participant
        action: make(120, 10),             // chat, reactions, activity updates per participant
        upload: make(20, 20 / 300),        // attachments per participant
        api: make(300, 5),                 // other API calls per IP
    };
}

module.exports = { createLimiter, createMeetLimits };
