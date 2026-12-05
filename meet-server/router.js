'use strict';
/*
 * Munetios Meet API, mounted at /api/meet/v1.
 *
 *  - Meetings, invitations, history, saved links, preferences, blocked people, and recording
 *    metadata are stored through the store interface (MySQL in production).
 *  - Live meeting state (participants, waiting room, chat, activities, recording status) lives in
 *    memory on this server. Every permission is checked here, not only in the browser.
 *  - Real-time events use Server-Sent Events over a fetch stream, authenticated with a per-participant
 *    secret in the X-Meet-Participant header (never in URLs, never readable by other sites).
 *  - WebRTC offers, answers, and ICE candidates are relayed between admitted participants only. Media
 *    never passes through this server; it's encrypted in transit by WebRTC (DTLS-SRTP).
 */
const express = require('express');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { pipeline } = require('node:stream/promises');
const { randomBytes, randomInt, createHash, timingSafeEqual } = require('node:crypto');
const { expectedBrowserOrigin } = require('../auth/public-hosts');
const { iceConfigFromEnv } = require('./ice');
const { createMeetLimits } = require('./limits');
const { TYPES, REDUCERS, ActivityError, defaultRandom, newId: activityId } = require('./activities');

const CODE = /^[a-z]{3}-[a-z]{4}-[a-z]{3}$/;
const PID = /^[A-Za-z0-9_-]{16}$/;
const SECRET = /^[A-Za-z0-9_-]{43}$/;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const ID22 = /^[A-Za-z0-9_-]{22}$/;
const EMAIL = /^[^\s@<>()",;:]{1,64}@[^\s@<>()",;:]{1,255}$/;
const KINDS = ['instant', 'later', 'scheduled', 'recurring', 'personal'];
const RECURRENCE = ['daily', 'weekdays', 'weekly', 'biweekly', 'monthly'];
const REACTIONS = ['heart', 'thumbsUp', 'celebrate', 'laugh', 'wow', 'clap', 'think', 'sad'];
const CHAT_REACTIONS = ['thumbsUp', 'heart', 'laugh', 'celebrate', 'wow', 'sad', 'check', 'question'];
const QUALITY = ['excellent', 'good', 'fair', 'poor', 'disconnected'];
const ALLOWED_TYPES = new Map([
    ['image/png', 'png'], ['image/jpeg', 'jpg'], ['image/gif', 'gif'], ['image/webp', 'webp'],
    ['application/pdf', 'pdf'], ['text/plain', 'txt'], ['text/csv', 'csv'], ['application/zip', 'zip'],
    ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'docx'],
    ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'xlsx'],
    ['application/vnd.openxmlformats-officedocument.presentationml.presentation', 'pptx'],
]);
const DEFAULT_SETTINGS = Object.freeze({
    admission: 'invited',      // open: anyone with the link joins; invited: people without an invitation ask; everyone: everyone except hosts asks
    guests: true,              // people without a Munetios Account can ask to join
    screenShare: 'everyone',   // everyone | hosts
    multiplePresenters: false,
    chat: 'everyone',          // everyone | hosts | off
    privateChat: false,
    reactions: true,
    activities: 'everyone',    // everyone | hosts
    recording: 'hosts',        // hosts | everyone (who may record; everyone is always told)
    chatHistory: 'meeting',    // meeting: chat is deleted when the meeting ends; 30days: kept for 30 days for people who were there
    chatExport: 'hosts',       // hosts | everyone
    muteOnEntry: false,
});
const SETTING_RULES = {
    admission: ['open', 'invited', 'everyone'], guests: 'boolean', screenShare: ['everyone', 'hosts'], multiplePresenters: 'boolean',
    chat: ['everyone', 'hosts', 'off'], privateChat: 'boolean', reactions: 'boolean', activities: ['everyone', 'hosts'],
    recording: ['hosts', 'everyone'], chatHistory: ['meeting', '30days'], chatExport: ['hosts', 'everyone'], muteOnEntry: 'boolean',
};
const DAY = 24 * 3600 * 1000;
const GUEST_OWNER = '0';
const GUEST_SESSION_MS = 365 * DAY;

const sha256 = value => createHash('sha256').update(value).digest('hex');
const token = (bytes = 32) => randomBytes(bytes).toString('base64url');
const newMeetingId = () => randomBytes(16).toString('base64url').slice(0, 22);
function newCode() {
    const letters = 'abcdefghijklmnopqrstuvwxyz';
    const pick = n => Array.from({ length: n }, () => letters[randomInt(26)]).join('');
    return `${pick(3)}-${pick(4)}-${pick(3)}`;
}
// Accepts "abc-defg-hij", "ABCDEFGHIJ", or a full meeting link.
function normalizeCode(input) {
    if (typeof input !== 'string') return null;
    let value = input.trim();
    const fromLink = value.match(/\/meet\/([A-Za-z-]{10,14})(?:[/?#]|$)/);
    if (fromLink) value = fromLink[1];
    const letters = value.toLowerCase().replace(/[^a-z]/g, '');
    if (letters.length !== 10) return null;
    const code = `${letters.slice(0, 3)}-${letters.slice(3, 7)}-${letters.slice(7)}`;
    return CODE.test(code) ? code : null;
}
function cleanText(value, max, { multiline = false } = {}) {
    if (typeof value !== 'string') return null;
    let clean = value.replace(multiline ? /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g : /[\u0000-\u001f\u007f]/g, '');
    if (!multiline) clean = clean.replace(/\s+/g, ' ');
    clean = clean.trim();
    return [...clean].length <= max ? clean : null;
}
const displayName = account => (account?.displayName || String(account?.email || '').split('@')[0] || '').slice(0, 80);
function secureEqualHex(a, b) {
    if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
    return timingSafeEqual(Buffer.from(a), Buffer.from(b));
}
function mergeSettings(base, patch) {
    const out = { ...DEFAULT_SETTINGS, ...(base || {}) };
    if (!patch || typeof patch !== 'object') return out;
    for (const [key, rule] of Object.entries(SETTING_RULES)) {
        if (!(key in patch)) continue;
        const value = patch[key];
        if (rule === 'boolean' ? typeof value !== 'boolean' : !rule.includes(value)) throw Object.assign(new Error('invalidRequest'), { status: 400 });
        out[key] = value;
    }
    return out;
}
// Next start time of a scheduled or recurring meeting, at or after `from`.
function nextOccurrence(meeting, from) {
    if (!meeting.startsAt) return null;
    const duration = (meeting.durationMin || 60) * 60000;
    if (!meeting.recurrence) return meeting.startsAt;
    let start = new Date(meeting.startsAt);
    for (let guard = 0; guard < 5000 && start.getTime() + duration < from; guard++) {
        switch (meeting.recurrence) {
            case 'daily': start.setDate(start.getDate() + 1); break;
            case 'weekdays': do { start.setDate(start.getDate() + 1); } while ([0, 6].includes(start.getDay())); break;
            case 'weekly': start.setDate(start.getDate() + 7); break;
            case 'biweekly': start.setDate(start.getDate() + 14); break;
            case 'monthly': start.setMonth(start.getMonth() + 1); break;
            default: return meeting.startsAt;
        }
    }
    return start.getTime();
}
function expiryFor(meeting, now) {
    if (meeting.kind === 'personal' || meeting.recurrence) return meeting.guestHostHash
        ? Math.max(now + GUEST_SESSION_MS, (meeting.startsAt || now) + 30 * DAY) : null;
    if (meeting.kind === 'breakout') return now + DAY;
    if (meeting.startsAt) return Math.max(meeting.startsAt + (meeting.durationMin || 60) * 60000, now) + 30 * DAY;
    return now + (meeting.kind === 'instant' ? 30 : 365) * DAY;
}
function sniffImage(buffer, type) {
    const b = buffer;
    if (type === 'image/png') return b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47;
    if (type === 'image/jpeg') return b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
    if (type === 'image/gif') return b.length > 6 && b.slice(0, 3).toString('ascii') === 'GIF';
    if (type === 'image/webp') return b.length > 12 && b.slice(0, 4).toString('ascii') === 'RIFF' && b.slice(8, 12).toString('ascii') === 'WEBP';
    if (type === 'application/pdf') return b.length > 4 && b.slice(0, 5).toString('ascii') === '%PDF-';
    return true;
}

function filesystemAttachments(root) {
    return {
        async put(meetingId, id, buffer) {
            const dir = path.join(root, meetingId);
            await fsp.mkdir(dir, { recursive: true });
            await fsp.writeFile(path.join(dir, id), buffer, { mode: 0o600 });
        },
        async get(meetingId, id) {
            const file = path.join(root, meetingId, id);
            return fs.existsSync(file) ? fs.createReadStream(file) : null;
        },
        remove: (meetingId, id) => fsp.rm(path.join(root, meetingId, id), { force: true }),
        removeMeeting: meetingId => fsp.rm(path.join(root, meetingId), { recursive: true, force: true }),
    };
}

function createMeetRouter({
    store, resolveAccount, lookupAccountByEmail = async () => null, env = process.env,
    now = () => Date.now(), ice = iceConfigFromEnv(env), limits = createMeetLimits(env),
    dataDir = env.MEET_DATA_DIR || path.join(__dirname, 'data'), random = defaultRandom,
    publicOrigin = env.MEET_PUBLIC_ORIGIN || env.PUBLIC_ORIGIN || '',
    attachmentStorage = filesystemAttachments(path.join(dataDir, 'attachments')),
}) {
    const router = express.Router();
    const rooms = new Map();            // meeting code -> live room
    const passes = new Map();           // breakout pass token hash -> { code, expires }
    const graceMs = Math.max(1000, Number(env.MEET_RECONNECT_GRACE_MS) || 30000);
    const idleMs = Math.max(1000, Number(env.MEET_ROOM_IDLE_MS) || 60000);
    const attachmentMax = Math.max(1024, Number(env.MEET_ATTACHMENT_MAX_BYTES) || 25 * 1024 * 1024);
    const waitingRtc = (pid, time) => (ice.forWaitingParticipant || ice.forParticipant)(pid, time);
    const fail = (res, status, code, extra = {}) => res.status(status).json({ error: code, ...extra });
    const small = express.json({ limit: '64kb', strict: true });
    const medium = express.json({ limit: '512kb', strict: true });

    router.use((req, res, next) => {
        res.set({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' });
        if (req.method !== 'GET' && req.method !== 'HEAD') {
            let expected;
            try { expected = expectedBrowserOrigin(req, env); } catch { return fail(res, 503, 'unavailable'); }
            if (req.get('origin') !== expected) return fail(res, 403, 'forbidden');
            const raw = /\/attachments$/.test(req.path) && req.method === 'POST';
            if (req.method !== 'DELETE' && !raw && !req.is('application/json')) return fail(res, 415, 'invalidRequest');
        }
        if (limits.api.take(`ip:${req.ip}`)) return res.set('Retry-After', '10') && fail(res, 429, 'rateLimited');
        next();
    });
    const wrap = handler => async (req, res, next) => {
        try { await handler(req, res, next); } catch (error) { next(error); }
    };
    const limited = (res, wait) => { res.set('Retry-After', String(wait)); fail(res, 429, 'rateLimited'); };
    async function viewerOf(req, res) {
        if (req.meetViewer !== undefined) return req.meetViewer;
        try { req.meetViewer = (await resolveAccount(req, res)) || null; }
        catch (error) { if (error.message === 'AUTH_NOT_CONFIGURED') req.meetViewer = null; else throw error; }
        return req.meetViewer;
    }
    async function signedIn(req, res) {
        const viewer = await viewerOf(req, res);
        if (!viewer) { fail(res, 401, 'signedOut'); return null; }
        return viewer;
    }
    const guestCookieName = req => req.secure ? '__Host-munetios-meet-guest' : 'munetios-meet-guest';
    function readGuestToken(req) {
        const name = guestCookieName(req);
        const value = (req.get('cookie') || '').split(';').map(part => part.trim())
            .find(part => part.startsWith(name + '='))?.slice(name.length + 1);
        return TOKEN.test(value || '') ? value : null;
    }
    const guestHash = req => {
        const secret = readGuestToken(req);
        return secret ? sha256(secret) : null;
    };
    function ownsMeeting(meeting, viewer, hostHash) {
        return meeting.guestHostHash
            ? secureEqualHex(hostHash, meeting.guestHostHash)
            : Boolean(viewer && viewer.id === meeting.ownerId);
    }
    const linkFor = code => `${publicOrigin ? new URL(publicOrigin).origin : ''}/meet/${code}`;

    /* ================================================================ live rooms */
    function getRoom(meeting) {
        let room = rooms.get(meeting.code);
        if (!room) {
            room = {
                meeting, code: meeting.code, participants: new Map(), chat: [], pinned: [], attachments: new Map(),
                activities: new Map(), recording: { status: 'off' }, locked: false, settings: mergeSettings(meeting.settings),
                cohostAccounts: new Set(), startedAt: now(), ended: false, idleTimer: null, seq: 0, chatLoaded: false,
            };
            rooms.set(meeting.code, room);
        }
        if (room.idleTimer) { clearTimeout(room.idleTimer); room.idleTimer = null; }
        return room;
    }
    const isModerator = p => p && (p.role === 'host' || p.role === 'cohost');
    const joined = room => [...room.participants.values()].filter(p => p.status === 'joined' && p.visible);
    const moderatorsPresent = room => joined(room).some(isModerator);

    function publicParticipant(p) {
        return {
            pid: p.pid, name: p.name, role: p.role, guest: p.guest, signedIn: Boolean(p.accountId), mic: p.mic, cam: p.cam, screen: p.screen,
            screenAudio: p.screenAudio, hand: p.hand, joinedAt: p.joinedAt, connected: p.connected, quality: p.quality, hasPicture: Boolean(p.picture),
            captions: p.captions, audioOnly: p.audioOnly,
        };
    }
    function waitingList(room) {
        return [...room.participants.values()].filter(p => p.status === 'waiting' && p.visible)
            .map(p => ({ pid: p.pid, name: p.name, guest: p.guest, signedIn: Boolean(p.accountId), since: p.joinedAt }));
    }
    function send(p, event) {
        const res = p?.conn;
        if (!res || res.writableEnded || res.destroyed) return;
        try { res.write(`data: ${JSON.stringify(event)}\n\n`); } catch { /* the stream closed */ }
    }
    function broadcast(room, event, filter = () => true) {
        room.seq++;
        for (const p of room.participants.values()) if (p.status === 'joined' && p.visible && filter(p)) send(p, event);
    }
    function broadcastEach(room, build, filter = () => true) {
        room.seq++;
        for (const p of room.participants.values()) if (p.status === 'joined' && p.visible && filter(p)) send(p, build(p));
    }
    const notifyModerators = room => broadcast(room, { type: 'waiting', list: waitingList(room) }, isModerator);
    const viewerCtx = p => ({ pid: p.pid, moderator: isModerator(p) });

    function chatVisibleTo(message, p) {
        return !message.to || message.from === p.pid || message.to === p.pid;
    }
    function messageView(message) {
        return { ...message, reactions: Object.fromEntries(Object.entries(message.reactions).map(([kind, list]) => [kind, list.map(x => x.pid)])), reactionNames: Object.fromEntries(Object.entries(message.reactions).map(([kind, list]) => [kind, list.map(x => x.name)])) };
    }
    function activityView(room, activity, p) {
        return {
            id: activity.id, type: activity.type, startedBy: activity.startedBy, startedByName: activity.startedByName, startedAt: activity.startedAt,
            participants: [...activity.participants].map(pid => ({ pid, name: room.participants.get(pid)?.name || activity.names.get(pid) || '' })),
            joined: activity.participants.has(p.pid),
            view: REDUCERS[activity.type].view(activity.state, { viewer: viewerCtx(p), now: now() }),
        };
    }
    function recordingView(room) {
        const r = room.recording;
        if (r.status === 'off') return { status: 'off' };
        return { status: r.status, by: r.by, byName: r.byName, startedAt: r.startedAt, activeMs: r.activeMs + (r.status === 'recording' ? now() - r.resumedAt : 0), quality: r.quality, serverNow: now() };
    }
    function snapshotFor(room, p) {
        const base = {
            type: 'snapshot',
            ...(p.rtc ? { rtc: p.rtc } : {}),
            self: { pid: p.pid, role: p.role, status: p.status, name: p.name, guest: p.guest, mic: p.mic, cam: p.cam, hand: p.hand },
            meeting: { code: room.code, title: room.meeting.title, kind: room.meeting.kind, link: linkFor(room.code), startedAt: room.startedAt, parentCode: room.parentCode || null },
        };
        if (p.status !== 'joined') return base;
        return {
            ...base,
            settings: room.settings, locked: room.locked,
            participants: joined(room).map(publicParticipant),
            waiting: isModerator(p) ? waitingList(room) : [],
            chat: room.chat.filter(m => chatVisibleTo(m, p)).map(messageView),
            pinned: room.pinned,
            activities: [...room.activities.values()].map(a => activityView(room, a, p)),
            recording: recordingView(room),
            serverNow: now(),
        };
    }

    async function admit(room, p) {
        if (p.status !== 'waiting') return;
        p.pendingRtc ||= Promise.resolve(ice.forParticipant(p.pid, now()));
        const rtc = await p.pendingRtc;
        if (room.ended || room.participants.get(p.pid) !== p || p.status !== 'waiting') return;
        p.rtc = rtc;
        p.status = 'joined';
        p.joinedAt = now();
        if (room.settings.muteOnEntry && !isModerator(p)) p.mic = false;
        if (p.visible) {
            send(p, snapshotFor(room, p));
            broadcast(room, { type: 'participantJoined', participant: publicParticipant(p) }, other => other !== p);
            notifyModerators(room);
        }
        if (p.accountId) {
            p.historyJoinedAt = p.joinedAt;
            try { await store.addHistory(room.meeting.id, p.accountId, p.joinedAt); } catch { /* history is best effort */ }
        }
        if (room.chatLoaded === false && room.settings.chatHistory === '30days') {
            room.chatLoaded = true;
            try {
                const log = await store.getChatLog(room.meeting.id, now());
                if (log?.length && !room.chat.length) room.chat = log.map(m => ({ ...m, restored: true, attachments: [] }));
            } catch { /* chat history is optional */ }
        }
    }

    function stopRecording(room, reason) {
        if (room.recording.status === 'off') return;
        const view = recordingView(room);
        room.recording = { status: 'off' };
        broadcast(room, { type: 'recording', recording: { status: 'off', reason, activeMs: view.activeMs, by: view.by } });
    }

    function removeParticipant(room, p, reason) {
        if (!room.participants.has(p.pid)) return;
        room.participants.delete(p.pid);
        if (p.graceTimer) clearTimeout(p.graceTimer);
        const wasVisible = p.visible;
        if (p.conn) {
            if (reason !== 'disconnected') send(p, { type: reason === 'removed' ? 'removed' : reason === 'denied' ? 'denied' : reason === 'ended' ? 'ended' : 'left' });
            try { p.conn.end(); } catch { /* already closed */ }
            p.conn = null;
        }
        if (p.status === 'waiting') {
            if (wasVisible) notifyModerators(room);
        } else if (wasVisible) {
            if (room.recording.status !== 'off' && room.recording.by === p.pid) stopRecording(room, 'recorderLeft');
            for (const activity of room.activities.values()) {
                if (activity.participants.delete(p.pid)) broadcast(room, { type: 'activity', event: 'left', id: activity.id, pid: p.pid, name: p.name });
            }
            broadcast(room, { type: 'participantLeft', pid: p.pid, reason: reason === 'removed' ? 'removed' : 'left' });
            if (p.accountId && p.historyJoinedAt) store.closeHistory(room.meeting.id, p.accountId, p.historyJoinedAt, now()).catch(() => {});
        }
        if (!room.participants.size) scheduleIdle(room);
    }

    function scheduleIdle(room) {
        if (room.idleTimer) clearTimeout(room.idleTimer);
        room.idleTimer = setTimeout(() => { void disposeRoom(room); }, room.ended ? 1 : idleMs);
        room.idleTimer.unref?.();
    }
    async function disposeRoom(room) {
        if (room.participants.size && !room.ended) return;
        rooms.delete(room.code);
        if (room.idleTimer) clearTimeout(room.idleTimer);
        const t = now();
        try {
            if (room.settings.chatHistory === '30days' && room.chat.some(m => !m.to && !m.deleted)) {
                const publicChat = room.chat.filter(m => !m.to && !m.deleted).map(m => ({ id: m.id, name: m.name, text: m.text, at: m.at, announcement: m.announcement, edited: m.edited || null }));
                await store.saveChatLog(room.meeting.id, publicChat, t, t + 30 * DAY);
            }
            await store.updateMeeting(room.meeting.id, { lastActiveAt: t, expiresAt: expiryFor(room.meeting, t), ...(room.ended ? { endedAt: t } : {}) });
        } catch { /* best effort */ }
        await attachmentStorage.removeMeeting(room.meeting.id).catch(() => {});
    }

    function endRoom(room, reason = 'ended') {
        room.ended = true;
        for (const p of [...room.participants.values()]) removeParticipant(room, p, 'ended');
        void reason;
        scheduleIdle(room);
        // Breakout rooms end with their parent meeting.
        for (const activity of room.activities.values()) {
            if (activity.type !== 'breakout') continue;
            for (const r of activity.state.rooms) { const child = r.code && rooms.get(r.code); if (child) endRoom(child); }
        }
    }

    // One heartbeat for every open stream keeps proxies from closing idle connections.
    const heartbeat = setInterval(() => {
        for (const room of rooms.values()) for (const p of room.participants.values()) {
            if (p.conn && !p.conn.writableEnded) { try { p.conn.write(': ping\n\n'); } catch { /* closed */ } }
        }
    }, 20000);
    heartbeat.unref?.();

    /* ================================================================ participant auth */
    function participantFrom(req, res, room) {
        const header = req.get('x-meet-participant') || '';
        const [pid, secret] = header.split('.');
        if (!PID.test(pid || '') || !SECRET.test(secret || '')) { fail(res, 401, 'notJoined'); return null; }
        const p = room?.participants.get(pid);
        if (!p || !secureEqualHex(sha256(secret), p.secretHash)) { fail(res, 401, 'notJoined'); return null; }
        p.lastSeen = now();
        return p;
    }
    // Loads the live room for :code and the calling participant.
    function live(req, res, { requireJoined = true } = {}) {
        const code = normalizeCode(req.params.code);
        const room = code && rooms.get(code);
        if (!room || room.ended) { fail(res, 404, 'notJoined'); return null; }
        const p = participantFrom(req, res, room);
        if (!p) return null;
        if (requireJoined && p.status !== 'joined') { fail(res, 403, 'waiting'); return null; }
        return { room, p };
    }
    const requireModeratorOf = (res, p) => { if (!isModerator(p)) { fail(res, 403, 'notAllowed'); return false; } return true; };

    /* ================================================================ configuration */
    router.get('/config', wrap(async (req, res) => {
        res.json({
            ice: { configured: ice.configured, turn: ice.turnConfigured },
            sfu: null,
            transport: 'mesh',
            attachmentMaxBytes: attachmentMax,
            recording: { server: false, local: true },
            persistent: store.persistent !== false,
            reactions: REACTIONS, chatReactions: CHAT_REACTIONS, activities: TYPES,
        });
    }));

    /* ================================================================ meetings */
    async function publicMeeting(meeting, viewer, hostHash) {
        const room = rooms.get(meeting.code);
        const [owner] = meeting.guestHostHash ? [] : await store.people([meeting.ownerId]);
        const isHost = ownsMeeting(meeting, viewer, hostHash);
        return {
            code: meeting.code, link: linkFor(meeting.code), title: meeting.title, description: meeting.description || '', kind: meeting.kind,
            startsAt: meeting.startsAt, nextStart: nextOccurrence(meeting, now()), durationMin: meeting.durationMin, recurrence: meeting.recurrence, timeZone: meeting.timeZone,
            organizer: owner ? { name: owner.displayName || owner.email.split('@')[0] } : null,
            isHost,
            live: Boolean(room && !room.ended && joined(room).length),
            locked: Boolean(room?.locked),
            guests: mergeSettings(meeting.settings).guests,
            admission: mergeSettings(meeting.settings).admission,
            settings: isHost ? mergeSettings(meeting.settings) : undefined,
            endedAt: meeting.endedAt,
        };
    }
    async function loadMeeting(req, res) {
        const code = normalizeCode(req.params.code);
        if (!code) { fail(res, 404, 'notFound'); return null; }
        const meeting = await store.getMeetingByCode(code);
        if (!meeting) { fail(res, 404, 'notFound'); return null; }
        if (meeting.expiresAt && meeting.expiresAt < now() && !rooms.has(code)) { fail(res, 410, 'expired'); return null; }
        return meeting;
    }
    function validSchedule(body) {
        const out = {};
        if (body.startsAt !== undefined && body.startsAt !== null) {
            const startsAt = Number(body.startsAt);
            if (!Number.isFinite(startsAt) || startsAt < now() - 400 * DAY || startsAt > now() + 5 * 365 * DAY) return null;
            out.startsAt = Math.round(startsAt);
        } else out.startsAt = null;
        if (body.durationMin !== undefined && body.durationMin !== null) {
            const d = Number(body.durationMin);
            if (!Number.isInteger(d) || d < 5 || d > 24 * 60) return null;
            out.durationMin = d;
        } else out.durationMin = out.startsAt ? 60 : null;
        if (body.recurrence) { if (!RECURRENCE.includes(body.recurrence) || !out.startsAt) return null; out.recurrence = body.recurrence; } else out.recurrence = null;
        if (body.timeZone !== undefined && body.timeZone !== null) {
            if (typeof body.timeZone !== 'string' || body.timeZone.length > 64 || !/^[A-Za-z0-9_+\-/]+$/.test(body.timeZone)) return null;
            out.timeZone = body.timeZone;
        } else out.timeZone = null;
        return out;
    }

    router.post('/meetings', small, wrap(async (req, res) => {
        const viewer = await viewerOf(req, res);
        const guestToken = viewer ? null : readGuestToken(req) || token();
        const hostHash = guestToken ? sha256(guestToken) : null;
        const ownerId = viewer?.id || GUEST_OWNER;
        const wait = limits.create.take(viewer ? 'a:' + viewer.id : 'ip:' + req.ip);
        if (wait) return limited(res, wait);
        const body = req.body || {};
        const kind = KINDS.includes(body.kind) ? body.kind : 'instant';
        if (kind === 'personal') {
            const existing = await store.getPersonalRoom(ownerId, hostHash);
            if (existing) return res.json(await publicMeeting(existing, viewer, hostHash));
        }
        const title = cleanText(body.title ?? '', 200);
        const description = cleanText(body.description ?? '', 4000, { multiline: true });
        if (title === null || description === null) return fail(res, 400, 'invalidRequest');
        const schedule = validSchedule(body);
        if (!schedule) return fail(res, 400, 'invalidRequest');
        if ((kind === 'scheduled' || kind === 'recurring') && !schedule.startsAt) return fail(res, 400, 'invalidRequest');
        if (kind === 'recurring' && !schedule.recurrence) return fail(res, 400, 'invalidRequest');
        let settings;
        try { settings = mergeSettings({}, body.settings); } catch { return fail(res, 400, 'invalidRequest'); }
        const t = now();
        let meeting;
        for (let attempt = 0; attempt < 5; attempt++) {
            const code = newCode();
            if (await store.getMeetingByCode(code)) continue;
            meeting = { id: newMeetingId(), code, ownerId, guestHostHash: hostHash, kind, title, description, ...schedule, settings, createdAt: t };
            meeting.expiresAt = expiryFor(meeting, t);
            await store.createMeeting(meeting);
            break;
        }
        if (!meeting) return fail(res, 503, 'unavailable');
        if (guestToken) res.cookie(guestCookieName(req), guestToken, {
            httpOnly: true, secure: req.secure, sameSite: 'lax', path: '/', maxAge: GUEST_SESSION_MS,
        });
        res.status(201).json(await publicMeeting(await store.getMeetingByCode(meeting.code), viewer, hostHash));
    }));

    router.get('/meetings/:code', wrap(async (req, res) => {
        const wait = limits.lookup.take(`ip:${req.ip}`);
        if (wait) return limited(res, wait);
        const meeting = await loadMeeting(req, res);
        if (!meeting) return;
        res.json(await publicMeeting(meeting, await viewerOf(req, res), guestHash(req)));
    }));

    router.post('/meetings/:code/update', small, wrap(async (req, res) => {
        const viewer = await viewerOf(req, res);
        const hostHash = guestHash(req);
        if (!viewer && !hostHash) return fail(res, 401, 'signedOut');
        const meeting = await loadMeeting(req, res);
        if (!meeting) return;
        if (!ownsMeeting(meeting, viewer, hostHash)) return fail(res, 403, 'notAllowed');
        const body = req.body || {};
        const fields = {};
        if ('title' in body) { const title = cleanText(body.title, 200); if (title === null) return fail(res, 400, 'invalidRequest'); fields.title = title; }
        if ('description' in body) { const d = cleanText(body.description, 4000, { multiline: true }); if (d === null) return fail(res, 400, 'invalidRequest'); fields.description = d; }
        if ('startsAt' in body || 'recurrence' in body || 'durationMin' in body) {
            const schedule = validSchedule({ startsAt: meeting.startsAt, durationMin: meeting.durationMin, recurrence: meeting.recurrence, timeZone: meeting.timeZone, ...body });
            if (!schedule) return fail(res, 400, 'invalidRequest');
            Object.assign(fields, schedule);
        }
        if ('settings' in body) { try { fields.settings = mergeSettings(meeting.settings, body.settings); } catch { return fail(res, 400, 'invalidRequest'); } }
        const updated = { ...meeting, ...fields };
        fields.expiresAt = expiryFor(updated, now());
        await store.updateMeeting(meeting.id, fields, meeting.guestHostHash);
        const room = rooms.get(meeting.code);
        if (room) {
            room.meeting = { ...room.meeting, ...fields };
            if (fields.settings) { room.settings = fields.settings; broadcast(room, { type: 'settings', settings: room.settings, locked: room.locked }); }
            if ('title' in fields) broadcast(room, { type: 'meeting', title: fields.title });
        }
        res.json(await publicMeeting(await store.getMeetingByCode(meeting.code), viewer, hostHash));
    }));

    router.delete('/meetings/:code', wrap(async (req, res) => {
        const viewer = await viewerOf(req, res);
        const hostHash = guestHash(req);
        if (!viewer && !hostHash) return fail(res, 401, 'signedOut');
        const code = normalizeCode(req.params.code);
        const meeting = code && await store.getMeetingByCode(code);
        if (!meeting) return fail(res, 404, 'notFound');
        if (!ownsMeeting(meeting, viewer, hostHash)) return fail(res, 403, 'notAllowed');
        const room = rooms.get(code);
        if (room) endRoom(room);
        await store.deleteMeeting(meeting.id);
        res.json({ ok: true });
    }));

    /* ---------------- dashboard */
    router.get('/dashboard', wrap(async (req, res) => {
        const viewer = await viewerOf(req, res);
        const hostHash = guestHash(req);
        const t = now();
        const [accountMeetings, guestMeetings, invitations, history, saved] = await Promise.all([
            viewer ? store.listOwnedMeetings(viewer.id) : [],
            hostHash ? store.listOwnedMeetings(GUEST_OWNER, hostHash) : [],
            viewer ? store.listInvitationsFor(viewer.id) : [],
            viewer ? store.listHistory(viewer.id) : [],
            viewer ? store.listSaved(viewer.id) : [],
        ]);
        const owned = [...accountMeetings, ...guestMeetings].filter(meeting => !meeting.expiresAt || meeting.expiresAt >= t || rooms.has(meeting.code));
        const invitedMeetings = await store.listMeetingsByIds(invitations.map(i => i.meetingId));
        const historyMeetings = await store.listMeetingsByIds(history.map(h => h.meetingId));
        const blockedChecks = await Promise.all(invitations.map(i => store.isBlocked(viewer.id, i.inviterId)));
        const visibleInvitations = invitations.filter((inv, index) => !blockedChecks[index] && inv.expiresAt > t);
        const people = await store.people([...owned, ...invitedMeetings, ...historyMeetings].map(m => m.ownerId).concat(visibleInvitations.map(i => i.inviterId)));
        const nameOf = id => { const p = people.find(x => x.accountId === String(id)); return p ? (p.displayName || p.email.split('@')[0]) : ''; };
        const card = m => {
            const room = rooms.get(m.code);
            const isHost = ownsMeeting(m, viewer, hostHash);
            return {
                code: m.code, link: linkFor(m.code), title: m.title, description: m.description, kind: m.kind, startsAt: m.startsAt, nextStart: nextOccurrence(m, t), durationMin: m.durationMin, timeZone: m.timeZone,
                recurrence: m.recurrence, organizer: nameOf(m.ownerId), isHost, live: Boolean(room && !room.ended && joined(room).length),
                participants: room && isHost ? joined(room).length : undefined, createdAt: m.createdAt, lastActiveAt: m.lastActiveAt,
            };
        };
        const scheduled = owned.filter(m => m.startsAt || m.recurrence || m.kind === 'later').map(card);
        const invitedCards = visibleInvitations.map(inv => {
            const m = invitedMeetings.find(x => x.id === inv.meetingId);
            return m && { ...card(m), invitationId: inv.id, status: inv.status, inviter: nameOf(inv.inviterId), invitedAt: inv.createdAt, expiresAt: inv.expiresAt };
        }).filter(Boolean);
        const upcomingPool = [...scheduled, ...invitedCards.filter(c => c.status !== 'declined')];
        const seen = new Set();
        const upcoming = upcomingPool.filter(c => c.nextStart && c.nextStart + (c.durationMin || 60) * 60000 >= t && !seen.has(c.code) && seen.add(c.code))
            .sort((a, b) => a.nextStart - b.nextStart);
        const recent = history.map(h => { const m = historyMeetings.find(x => x.id === h.meetingId); return m && { ...card(m), joinedAt: h.joinedAt, leftAt: h.leftAt }; }).filter(Boolean);
        const savedMeetings = await Promise.all(saved.map(async s => {
            const m = await store.getMeetingByCode(s.code);
            return { code: s.code, label: s.label, link: linkFor(s.code), title: m?.title || '', available: Boolean(m && !(m.expiresAt && m.expiresAt < t)), live: Boolean(rooms.get(s.code) && joined(rooms.get(s.code)).length) };
        }));
        const personal = owned.find(m => m.kind === 'personal');
        res.json({ upcoming, scheduled, recent, invitations: invitedCards.filter(c => c.status === 'pending'), saved: savedMeetings, personal: personal ? card(personal) : null, serverNow: t });
    }));

    /* ---------------- invitations */
    router.get('/meetings/:code/invitations', wrap(async (req, res) => {
        const viewer = await signedIn(req, res);
        if (!viewer) return;
        const meeting = await loadMeeting(req, res);
        if (!meeting) return;
        if (meeting.ownerId !== viewer.id) return fail(res, 403, 'notAllowed');
        const list = await store.listInvitationsForMeeting(meeting.id);
        res.json({ invitations: list.map(i => ({ id: i.id, email: i.inviteeEmail, status: i.status, createdAt: i.createdAt, expiresAt: i.expiresAt, respondedAt: i.respondedAt })) });
    }));
    router.post('/meetings/:code/invitations', small, wrap(async (req, res) => {
        const viewer = await signedIn(req, res);
        if (!viewer) return;
        const meeting = await loadMeeting(req, res);
        if (!meeting) return;
        const room = rooms.get(meeting.code);
        const caller = room && [...room.participants.values()].find(p => p.accountId === viewer.id && p.status === 'joined');
        if (meeting.ownerId !== viewer.id && !isModerator(caller)) return fail(res, 403, 'notAllowed');
        const emails = Array.isArray(req.body?.emails) ? [...new Set(req.body.emails.map(e => String(e).trim().toLowerCase()))] : [];
        if (!emails.length || emails.some(e => !EMAIL.test(e))) return fail(res, 400, 'invalidRequest');
        const hours = req.body.expiresInHours === undefined ? 24 * 7 : Number(req.body.expiresInHours);
        if (!Number.isFinite(hours) || hours < 1 || hours > 24 * 90) return fail(res, 400, 'invalidRequest');
        const wait = limits.invite.take(`a:${viewer.id}`, emails.length);
        if (wait) return limited(res, wait);
        const t = now();
        const created = [];
        for (const email of emails) {
            const account = await lookupAccountByEmail(email).catch(() => null);
            if (account && await store.isBlocked(account.id, viewer.id)) { created.push({ email, status: 'unavailable' }); continue; }
            const secret = token();
            const inv = { id: newMeetingId(), tokenHash: sha256(secret), meetingId: meeting.id, inviterId: viewer.id, inviteeEmail: email, inviteeId: account?.id || null, createdAt: t, expiresAt: t + hours * 3600000 };
            await store.createInvitation(inv);
            created.push({ id: inv.id, email, link: `${linkFor(meeting.code)}?invite=${secret}`, expiresAt: inv.expiresAt, hasAccount: Boolean(account), status: 'pending' });
        }
        res.status(201).json({ invitations: created });
    }));
    router.post('/invitations/:id/revoke', small, wrap(async (req, res) => {
        const viewer = await signedIn(req, res);
        if (!viewer) return;
        const inv = ID22.test(req.params.id) ? await store.getInvitation(req.params.id) : null;
        if (!inv) return fail(res, 404, 'notFound');
        const meeting = await store.getMeetingById(inv.meetingId);
        if (!meeting || (meeting.ownerId !== viewer.id && inv.inviterId !== viewer.id)) return fail(res, 403, 'notAllowed');
        await store.setInvitationStatus(inv.id, 'revoked', now());
        res.json({ ok: true });
    }));
    router.post('/invitations/:id/respond', small, wrap(async (req, res) => {
        const viewer = await signedIn(req, res);
        if (!viewer) return;
        const inv = ID22.test(req.params.id) ? await store.getInvitation(req.params.id) : null;
        if (!inv || inv.inviteeId !== viewer.id) return fail(res, 404, 'notFound');
        if (inv.expiresAt < now() || ['revoked', 'expired'].includes(inv.status)) return fail(res, 410, 'expired');
        const response = req.body?.response;
        if (!['accept', 'decline'].includes(response)) return fail(res, 400, 'invalidRequest');
        await store.setInvitationStatus(inv.id, response === 'accept' ? 'accepted' : 'declined', now());
        const meeting = await store.getMeetingById(inv.meetingId);
        const room = meeting && rooms.get(meeting.code);
        if (room && response === 'decline') broadcast(room, { type: 'invitationDeclined', name: displayName(viewer) }, isModerator);
        res.json({ ok: true, code: meeting?.code || null });
    }));

    /* ================================================================ joining */
    router.post('/meetings/:code/join', small, wrap(async (req, res) => {
        const wait = limits.join.take(`ip:${req.ip}`);
        if (wait) return limited(res, wait);
        const meeting = await loadMeeting(req, res);
        if (!meeting) return;
        const viewer = await viewerOf(req, res);
        const body = req.body || {};
        const hostHash = guestHash(req);
        const isOwner = ownsMeeting(meeting, viewer, hostHash);
        const existingRoom = rooms.get(meeting.code);

        // Resume after a reload or a network change, within the reconnection grace period.
        if (body.resume && existingRoom && !existingRoom.ended) {
            const [pid, secret] = String(body.resume).split('.');
            const p = PID.test(pid || '') && SECRET.test(secret || '') ? existingRoom.participants.get(pid) : null;
            if (p && secureEqualHex(sha256(secret), p.secretHash) && (p.accountId || null) === (viewer?.id || null) && (p.role !== 'host' || isOwner)) {
                return res.json({ pid: p.pid, secret, status: p.status, rtc: p.rtc || await waitingRtc(p.pid, now()), resumed: true, meeting: await publicMeeting(meeting, viewer, hostHash) });
            }
        }
        if (meeting.endedAt && meeting.kind === 'breakout') return fail(res, 410, 'ended');
        const settings = mergeSettings(meeting.settings);
        if (!viewer && !settings.guests && !isOwner) return fail(res, 403, 'guestsNotAllowed');
        if (viewer && !isOwner && !meeting.guestHostHash && await store.isBlocked(meeting.ownerId, viewer.id)) return fail(res, 403, 'notAllowed');
        let name = viewer ? displayName(viewer) : cleanText(body.name ?? '', 60);
        if (!viewer && !name) return fail(res, 400, 'nameRequired');
        if (!name) name = 'Munetios';

        const room = getRoom(meeting);
        room.settings = settings;
        if (room.locked && !isOwner && !(viewer && room.cohostAccounts.has(viewer.id))) return fail(res, 423, 'locked');

        // Who joins directly: the host, co-hosts, people with a valid invitation or breakout pass, or anyone when admission is open.
        let direct = isOwner || Boolean(viewer && room.cohostAccounts.has(viewer.id));
        let inviteUsed = null;
        if (!direct && typeof body.invite === 'string' && TOKEN.test(body.invite)) {
            const inv = await store.getInvitationByToken(sha256(body.invite));
            if (!inv || inv.meetingId !== meeting.id || ['revoked', 'declined'].includes(inv.status)) return fail(res, 403, 'invitationInvalid');
            if (inv.expiresAt < now() || inv.status === 'expired') return fail(res, 410, 'invitationExpired');
            if (inv.inviteeId && viewer && inv.inviteeId !== viewer.id) return fail(res, 403, 'invitationInvalid');
            direct = settings.admission !== 'everyone';
            inviteUsed = inv;
        }
        if (!direct && typeof body.pass === 'string' && TOKEN.test(body.pass)) {
            const pass = passes.get(sha256(body.pass));
            if (pass && pass.code === meeting.code && pass.expires > now()) direct = true;
        }
        if (!direct && settings.admission === 'open') direct = true;
        if (!direct && settings.admission === 'invited' && viewer && await store.hasInvitation(meeting.id, viewer.id, now())) direct = true;

        const secret = token();
        const p = {
            pid: token(12), secretHash: '', accountId: viewer?.id || null, name, guest: !viewer, picture: viewer?.picture && viewer.showProfilePictureToEveryone !== false ? viewer.picture : null,
            role: isOwner ? 'host' : viewer && room.cohostAccounts.has(viewer.id) ? 'cohost' : 'participant',
            status: 'waiting', visible: false, connected: false, conn: null, mic: false, cam: false, screen: false, screenAudio: false, hand: null,
            quality: null, captions: false, audioOnly: false, joinedAt: now(), lastSeen: now(), graceTimer: null, historyJoinedAt: null,
        };
        p.secretHash = sha256(secret);
        room.participants.set(p.pid, p);
        if (inviteUsed && inviteUsed.status === 'pending') {
            store.setInvitationStatus(inviteUsed.id, 'accepted', now()).catch(() => {});
        }
        if (direct) await admit(room, p);
        // A waiting participant who never connects is removed after the grace period.
        p.graceTimer = setTimeout(() => { if (!p.connected) removeParticipant(room, p, 'disconnected'); }, graceMs);
        p.graceTimer.unref?.();
        res.status(201).json({ pid: p.pid, secret, status: p.status, rtc: p.rtc || await waitingRtc(p.pid, now()), meeting: await publicMeeting(meeting, viewer, hostHash), hostPresent: moderatorsPresent(room) });
    }));

    router.get('/meetings/:code/stream', wrap(async (req, res) => {
        const access = live(req, res, { requireJoined: false });
        if (!access) return;
        const { room, p } = access;
        if (p.conn) { try { p.conn.end(); } catch { /* replaced */ } }
        if (p.graceTimer) { clearTimeout(p.graceTimer); p.graceTimer = null; }
        res.status(200).set({ 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store, no-transform', 'X-Accel-Buffering': 'no', Connection: 'keep-alive' });
        res.flushHeaders?.();
        res.write(': connected\n\n');
        p.conn = res;
        p.connected = true;
        const firstConnection = !p.visible;
        p.visible = true;
        send(p, snapshotFor(room, p));
        if (firstConnection) {
            if (p.status === 'joined') { broadcast(room, { type: 'participantJoined', participant: publicParticipant(p) }, other => other !== p); }
            else notifyModerators(room);
        } else if (p.status === 'joined') {
            broadcast(room, { type: 'participantUpdated', participant: publicParticipant(p) }, other => other !== p);
        }
        req.on('close', () => {
            if (p.conn !== res) return;
            p.conn = null;
            p.connected = false;
            if (!room.participants.has(p.pid)) return;
            if (p.status === 'joined') broadcast(room, { type: 'participantUpdated', participant: publicParticipant(p) }, other => other !== p);
            p.graceTimer = setTimeout(() => { if (!p.connected) removeParticipant(room, p, 'disconnected'); }, graceMs);
            p.graceTimer.unref?.();
        });
    }));

    router.post('/meetings/:code/leave', small, wrap(async (req, res) => {
        const access = live(req, res, { requireJoined: false });
        if (!access) return;
        removeParticipant(access.room, access.p, 'left');
        res.json({ ok: true });
    }));

    router.get('/meetings/:code/participants/:pid/picture', wrap(async (req, res) => {
        const access = live(req, res);
        if (!access) return;
        const target = access.room.participants.get(req.params.pid);
        if (!target?.picture) return fail(res, 404, 'notFound');
        const match = /^data:image\/png;base64,([A-Za-z0-9+/]+=*)$/.exec(target.picture);
        if (!match) return fail(res, 404, 'notFound');
        res.set({ 'Content-Type': 'image/png', 'Cache-Control': 'private, max-age=300', 'Content-Security-Policy': "default-src 'none'; sandbox" }).send(Buffer.from(match[1], 'base64'));
    }));

    /* ================================================================ signaling and self state */
    router.post('/meetings/:code/signal', small, wrap(async (req, res) => {
        const access = live(req, res);
        if (!access) return;
        const { room, p } = access;
        const wait = limits.signal.take(`p:${p.pid}`);
        if (wait) return limited(res, wait);
        const { to, payload } = req.body || {};
        const target = typeof to === 'string' ? room.participants.get(to) : null;
        if (!target || target.status !== 'joined' || !target.visible || target === p) return fail(res, 404, 'gone');
        if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return fail(res, 400, 'invalidRequest');
        send(target, { type: 'signal', from: p.pid, payload });
        res.json({ ok: true, delivered: target.connected });
    }));

    router.post('/meetings/:code/state', small, wrap(async (req, res) => {
        const access = live(req, res);
        if (!access) return;
        const { room, p } = access;
        const body = req.body || {};
        if ('screen' in body) {
            if (typeof body.screen !== 'boolean') return fail(res, 400, 'invalidRequest');
            if (body.screen && !p.screen) {
                if (room.settings.screenShare === 'hosts' && !isModerator(p)) return fail(res, 403, 'screenShareRestricted');
                const other = joined(room).find(x => x !== p && x.screen);
                if (other && !room.settings.multiplePresenters) return fail(res, 409, 'someoneIsPresenting', { name: other.name });
            }
            p.screen = body.screen;
            if (!p.screen) p.screenAudio = false;
        }
        if ('screenAudio' in body) p.screenAudio = Boolean(body.screenAudio) && p.screen;
        if ('mic' in body) { if (typeof body.mic !== 'boolean') return fail(res, 400, 'invalidRequest'); p.mic = body.mic; }
        if ('cam' in body) { if (typeof body.cam !== 'boolean') return fail(res, 400, 'invalidRequest'); p.cam = body.cam; }
        if ('hand' in body) { if (typeof body.hand !== 'boolean') return fail(res, 400, 'invalidRequest'); p.hand = body.hand ? (p.hand || now()) : null; }
        if ('quality' in body) { if (body.quality !== null && !QUALITY.includes(body.quality)) return fail(res, 400, 'invalidRequest'); p.quality = body.quality; }
        if ('captions' in body) p.captions = Boolean(body.captions);
        if ('audioOnly' in body) p.audioOnly = Boolean(body.audioOnly);
        broadcast(room, { type: 'participantUpdated', participant: publicParticipant(p) });
        res.json({ participant: publicParticipant(p) });
    }));

    router.post('/meetings/:code/reaction', small, wrap(async (req, res) => {
        const access = live(req, res);
        if (!access) return;
        const { room, p } = access;
        if (!room.settings.reactions && !isModerator(p)) return fail(res, 403, 'reactionsRestricted');
        if (!REACTIONS.includes(req.body?.kind)) return fail(res, 400, 'invalidRequest');
        const wait = limits.action.take(`p:${p.pid}`);
        if (wait) return limited(res, wait);
        broadcast(room, { type: 'reaction', pid: p.pid, name: p.name, kind: req.body.kind, id: activityId() });
        res.json({ ok: true });
    }));

    router.post('/meetings/:code/captions', small, wrap(async (req, res) => {
        const access = live(req, res);
        if (!access) return;
        const { room, p } = access;
        const wait = limits.signal.take(`p:${p.pid}`);
        if (wait) return limited(res, wait);
        const text = cleanText(req.body?.text ?? '', 1000);
        const lang = typeof req.body?.lang === 'string' && /^[A-Za-z-]{2,16}$/.test(req.body.lang) ? req.body.lang : '';
        const id = typeof req.body?.id === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(req.body.id) ? req.body.id : null;
        if (text === null || !id) return fail(res, 400, 'invalidRequest');
        broadcast(room, { type: 'caption', pid: p.pid, name: p.name, id, text, final: Boolean(req.body.final), lang, at: now() });
        res.json({ ok: true });
    }));

    /* ================================================================ host controls (checked here) */
    router.post('/meetings/:code/host', small, wrap(async (req, res) => {
        const access = live(req, res);
        if (!access) return;
        const { room, p } = access;
        if (!requireModeratorOf(res, p)) return;
        const { action, pid, value } = req.body || {};
        const target = typeof pid === 'string' ? room.participants.get(pid) : null;
        const needTarget = () => { if (!target) { fail(res, 404, 'gone'); return false; } return true; };
        const outranks = () => {
            if (target.role === 'host' || (target.role === 'cohost' && p.role !== 'host')) { fail(res, 403, 'notAllowed'); return false; }
            return true;
        };
        switch (action) {
            case 'admit':
                if (!needTarget()) return;
                if (target.status !== 'waiting') return fail(res, 409, 'conflict');
                await admit(room, target);
                break;
            case 'admitAll':
                for (const w of [...room.participants.values()].filter(x => x.status === 'waiting' && x.visible)) await admit(room, w);
                break;
            case 'deny':
                if (!needTarget()) return;
                if (target.status !== 'waiting') return fail(res, 409, 'conflict');
                removeParticipant(room, target, 'denied');
                break;
            case 'remove':
                if (!needTarget() || !outranks()) return;
                removeParticipant(room, target, 'removed');
                break;
            case 'mute':
                if (!needTarget() || !outranks()) return;
                target.mic = false;
                send(target, { type: 'muted', by: p.name });
                broadcast(room, { type: 'participantUpdated', participant: publicParticipant(target) });
                break;
            case 'muteAll':
                for (const x of joined(room)) {
                    if (x === p || isModerator(x) || !x.mic) continue;
                    x.mic = false;
                    send(x, { type: 'muted', by: p.name });
                    broadcast(room, { type: 'participantUpdated', participant: publicParticipant(x) });
                }
                break;
            case 'stopScreen':
                if (!needTarget() || !outranks()) return;
                send(target, { type: 'stopScreen', by: p.name });
                break;
            case 'askUnmute':
            case 'askCamera':
                // Only a request: the participant decides. Nobody can turn on someone else's microphone or camera.
                if (!needTarget()) return;
                send(target, { type: 'request', kind: action === 'askUnmute' ? 'unmute' : 'camera', by: p.name });
                break;
            case 'lowerHand':
                if (!needTarget()) return;
                target.hand = null;
                broadcast(room, { type: 'participantUpdated', participant: publicParticipant(target) });
                break;
            case 'lowerAllHands':
                for (const x of joined(room)) if (x.hand) { x.hand = null; broadcast(room, { type: 'participantUpdated', participant: publicParticipant(x) }); }
                break;
            case 'cohost':
            case 'uncohost':
                if (p.role !== 'host') return fail(res, 403, 'notAllowed');
                if (!needTarget()) return;
                if (target.role === 'host' || target.status !== 'joined') return fail(res, 409, 'conflict');
                if (action === 'cohost' && !target.accountId) return fail(res, 409, 'guestCannotCohost');
                target.role = action === 'cohost' ? 'cohost' : 'participant';
                if (target.accountId) { if (action === 'cohost') room.cohostAccounts.add(target.accountId); else room.cohostAccounts.delete(target.accountId); }
                send(target, { type: 'role', role: target.role, waiting: target.role === 'cohost' ? waitingList(room) : [] });
                broadcast(room, { type: 'participantUpdated', participant: publicParticipant(target) });
                break;
            case 'lock':
                room.locked = Boolean(value);
                broadcast(room, { type: 'settings', settings: room.settings, locked: room.locked });
                break;
            case 'settings': {
                let next;
                try { next = mergeSettings(room.settings, value); } catch { return fail(res, 400, 'invalidRequest'); }
                room.settings = next;
                room.meeting = { ...room.meeting, settings: next };
                store.updateMeeting(room.meeting.id, { settings: next }, room.meeting.guestHostHash).catch(() => {});
                broadcast(room, { type: 'settings', settings: room.settings, locked: room.locked });
                if (next.screenShare === 'hosts') for (const x of joined(room)) if (x.screen && !isModerator(x)) send(x, { type: 'stopScreen', by: p.name });
                break;
            }
            case 'end':
                broadcast(room, { type: 'ended', by: p.name });
                endRoom(room);
                break;
            default:
                return fail(res, 400, 'invalidRequest');
        }
        res.json({ ok: true });
    }));

    /* ================================================================ chat */
    function chatAllowed(room, p) {
        if (isModerator(p)) return true;
        return room.settings.chat === 'everyone';
    }
    const sendChatEvent = (room, message, event) => broadcast(room, event, other => chatVisibleTo(message, other));

    router.post('/meetings/:code/chat', small, wrap(async (req, res) => {
        const access = live(req, res);
        if (!access) return;
        const { room, p } = access;
        const wait = limits.action.take(`p:${p.pid}`);
        if (wait) return limited(res, wait);
        const body = req.body || {};
        const find = () => room.chat.find(m => m.id === body.id && chatVisibleTo(m, p));
        switch (body.action) {
            case 'send': {
                if (!chatAllowed(room, p)) return fail(res, 403, 'chatRestricted');
                const text = cleanText(body.text ?? '', 4000, { multiline: true });
                const attachmentIds = Array.isArray(body.attachments) ? [...new Set(body.attachments)] : [];
                const attachments = attachmentIds.map(id => room.attachments.get(id)).filter(a => a && a.owner === p.pid && !a.messageId);
                if (text === null || attachments.length !== attachmentIds.length || (!text && !attachments.length)) return fail(res, 400, 'invalidRequest');
                let to = null;
                if (body.to) {
                    const recipient = room.participants.get(body.to);
                    if (!recipient || recipient.status !== 'joined' || recipient === p) return fail(res, 404, 'gone');
                    if (!room.settings.privateChat && !isModerator(p) && !isModerator(recipient)) return fail(res, 403, 'privateChatRestricted');
                    to = recipient;
                }
                const announcement = Boolean(body.announcement);
                if (announcement && (!isModerator(p) || to)) return fail(res, 403, 'notAllowed');
                let replyTo = null;
                if (body.replyTo) {
                    const original = room.chat.find(m => m.id === body.replyTo && chatVisibleTo(m, p));
                    if (!original) return fail(res, 404, 'notFound');
                    replyTo = { id: original.id, name: original.name, text: original.deleted ? '' : original.text.slice(0, 200) };
                }
                const mentions = Array.isArray(body.mentions) ? [...new Set(body.mentions)].filter(pid => room.participants.get(pid)?.status === 'joined' && (!to || pid === to.pid)) : [];
                const message = {
                    id: activityId(), from: p.pid, name: p.name, role: p.role, text, at: now(), replyTo, to: to?.pid || null, toName: to?.name || null,
                    attachments: attachments.map(a => ({ id: a.id, name: a.name, type: a.type, size: a.size })), reactions: {}, edited: null, deleted: false,
                    announcement, mentions, client: typeof body.client === 'string' ? body.client.slice(0, 40) : null,
                };
                for (const a of attachments) { a.messageId = message.id; a.audience = to ? [p.pid, to.pid] : null; }
                room.chat.push(message);
                sendChatEvent(room, message, { type: 'chat', message: messageView(message) });
                return res.status(201).json({ message: messageView(message) });
            }
            case 'edit': {
                const message = find();
                if (!message || message.deleted) return fail(res, 404, 'notFound');
                if (message.from !== p.pid) return fail(res, 403, 'notAllowed');
                const text = cleanText(body.text ?? '', 4000, { multiline: true });
                if (!text) return fail(res, 400, 'invalidRequest');
                message.text = text;
                message.edited = now();
                sendChatEvent(room, message, { type: 'chatUpdated', message: messageView(message) });
                return res.json({ message: messageView(message) });
            }
            case 'delete': {
                const message = find();
                if (!message) return fail(res, 404, 'notFound');
                if (message.from !== p.pid && !isModerator(p)) return fail(res, 403, 'notAllowed');
                message.deleted = true;
                message.deletedBy = message.from === p.pid ? 'author' : 'moderator';
                message.text = '';
                for (const a of message.attachments) {
                    room.attachments.delete(a.id);
                    await attachmentStorage.remove(room.meeting.id, a.id).catch(() => {});
                }
                message.attachments = [];
                message.reactions = {};
                room.pinned = room.pinned.filter(id => id !== message.id);
                sendChatEvent(room, message, { type: 'chatUpdated', message: messageView(message) });
                broadcast(room, { type: 'pinned', pinned: room.pinned });
                return res.json({ ok: true });
            }
            case 'react': {
                if (!room.settings.reactions && !isModerator(p)) return fail(res, 403, 'reactionsRestricted');
                const message = find();
                if (!message || message.deleted) return fail(res, 404, 'notFound');
                if (!CHAT_REACTIONS.includes(body.kind)) return fail(res, 400, 'invalidRequest');
                const list = message.reactions[body.kind] || [];
                const index = list.findIndex(x => x.pid === p.pid);
                if (index >= 0) list.splice(index, 1); else list.push({ pid: p.pid, name: p.name });
                if (list.length) message.reactions[body.kind] = list; else delete message.reactions[body.kind];
                sendChatEvent(room, message, { type: 'chatUpdated', message: messageView(message) });
                return res.json({ ok: true });
            }
            case 'pin':
            case 'unpin': {
                if (!isModerator(p)) return fail(res, 403, 'notAllowed');
                const message = find();
                if (!message || message.deleted || message.to) return fail(res, 404, 'notFound');
                room.pinned = room.pinned.filter(id => id !== message.id);
                if (body.action === 'pin') room.pinned.unshift(message.id);
                broadcast(room, { type: 'pinned', pinned: room.pinned });
                return res.json({ ok: true });
            }
            default:
                return fail(res, 400, 'invalidRequest');
        }
    }));

    router.get('/meetings/:code/chat/export', wrap(async (req, res) => {
        const access = live(req, res);
        if (!access) return;
        const { room, p } = access;
        if (room.settings.chatExport !== 'everyone' && !isModerator(p)) return fail(res, 403, 'notAllowed');
        const lines = room.chat.filter(m => chatVisibleTo(m, p) && !m.deleted).map(m => ({
            at: new Date(m.at).toISOString(), name: m.name, to: m.toName, text: m.text, announcement: m.announcement, attachments: m.attachments.map(a => a.name),
        }));
        res.json({ title: room.meeting.title, code: room.code, exportedAt: new Date(now()).toISOString(), messages: lines });
    }));

    /* ---------------- attachments (deleted when the meeting ends) */
    router.post('/meetings/:code/attachments', express.raw({ type: () => true, limit: attachmentMax }), wrap(async (req, res) => {
        const access = live(req, res);
        if (!access) return;
        const { room, p } = access;
        if (!chatAllowed(room, p) && !isModerator(p)) return fail(res, 403, 'chatRestricted');
        const wait = limits.upload.take(`p:${p.pid}`);
        if (wait) return limited(res, wait);
        const type = String(req.get('content-type') || '').split(';')[0].trim().toLowerCase();
        if (!ALLOWED_TYPES.has(type)) return fail(res, 415, 'fileTypeNotAllowed');
        let name;
        try { name = cleanText(decodeURIComponent(req.get('x-file-name') || ''), 200); } catch { name = null; }
        if (!name) return fail(res, 400, 'invalidRequest');
        const buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
        if (!buffer.length) return fail(res, 400, 'invalidRequest');
        if (!sniffImage(buffer, type)) return fail(res, 415, 'fileTypeNotAllowed');
        const id = token(12);
        await attachmentStorage.put(room.meeting.id, id, buffer);
        room.attachments.set(id, { id, owner: p.pid, name: name.replace(/[\\/]/g, '_'), type, size: buffer.length, messageId: null, audience: [p.pid], at: now() });
        res.status(201).json({ id, name, type, size: buffer.length });
    }));
    router.get('/meetings/:code/attachments/:id', wrap(async (req, res) => {
        const access = live(req, res);
        if (!access) return;
        const { room, p } = access;
        const a = room.attachments.get(req.params.id);
        if (!a || (a.audience && !a.audience.includes(p.pid))) return fail(res, 404, 'notFound');
        const body = await attachmentStorage.get(room.meeting.id, a.id);
        if (!body) return fail(res, 404, 'notFound');
        const inline = a.type.startsWith('image/');
        res.set({
            'Content-Type': a.type, 'Content-Length': String(a.size), 'Cache-Control': 'private, no-store',
            'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(a.name)}`,
            'Content-Security-Policy': "default-src 'none'; sandbox", 'Cross-Origin-Resource-Policy': 'same-origin',
        });
        await pipeline(body, res);
    }));

    /* ================================================================ activities */
    function candidatesFor(room, activity) {
        return pool => joined(room).filter(x => pool !== 'activity' || activity.participants.has(x.pid)).map(x => ({ pid: x.pid, name: x.name, moderator: isModerator(x) }));
    }
    function ctxFor(room, activity, p) {
        return {
            actor: { pid: p.pid, name: p.name, moderator: isModerator(p) }, viewer: viewerCtx(p), now: now(), random,
            candidates: candidatesFor(room, activity),
            attachment: id => { const a = room.attachments.get(id); return a && (!a.audience || a.audience.includes(p.pid)) ? a : null; },
        };
    }
    function broadcastActivity(room, activity, event, extra = {}) {
        broadcastEach(room, viewer => ({ type: 'activity', event, activity: activityView(room, activity, viewer), ...extra }));
    }
    async function openBreakouts(room, activity, p) {
        const t = now();
        for (const r of activity.state.rooms) {
            if (!r.code) {
                let code;
                for (let attempt = 0; attempt < 5 && !code; attempt++) { const c = newCode(); if (!(await store.getMeetingByCode(c))) code = c; }
                if (!code) throw new ActivityError('unavailable');
                const child = { id: newMeetingId(), code, ownerId: room.meeting.ownerId, guestHostHash: room.meeting.guestHostHash, kind: 'breakout', parentId: room.meeting.id, title: `${room.meeting.title || ''}${room.meeting.title ? ' · ' : ''}${r.name}`.slice(0, 200), description: '', startsAt: null, durationMin: null, recurrence: null, timeZone: null, settings: { ...room.settings, admission: 'everyone', guests: true, chatHistory: 'meeting' }, createdAt: t };
                child.expiresAt = expiryFor(child, t);
                await store.createMeeting(child);
                r.code = code;
                const childRoom = getRoom(await store.getMeetingByCode(code));
                childRoom.parentCode = room.code;
                for (const accountId of room.cohostAccounts) childRoom.cohostAccounts.add(accountId);
            }
        }
        activity.state.status = 'open';
        const moderatorPasses = new Map();
        for (const viewer of joined(room)) {
            const target = activity.state.rooms.find(r => r.members.includes(viewer.pid));
            if (!target) continue;
            const pass = token();
            passes.set(sha256(pass), { code: target.code, expires: t + DAY });
            send(viewer, { type: 'breakout', code: target.code, pass, name: target.name, activityId: activity.id, endsAt: activity.state.endsAt });
        }
        // Moderators get a pass for every room so they can visit.
        for (const moderator of joined(room).filter(isModerator)) {
            const list = activity.state.rooms.map(r => { const pass = token(); passes.set(sha256(pass), { code: r.code, expires: t + DAY }); return { roomId: r.id, code: r.code, pass }; });
            moderatorPasses.set(moderator.pid, list);
            send(moderator, { type: 'breakoutPasses', activityId: activity.id, passes: list });
        }
        void p;
    }
    function closeBreakouts(room, activity) {
        activity.state.status = 'closed';
        const t = now();
        for (const r of activity.state.rooms) {
            const child = r.code && rooms.get(r.code);
            if (!child) continue;
            for (const x of joined(child)) {
                const pass = token();
                passes.set(sha256(pass), { code: room.code, expires: t + DAY });
                send(x, { type: 'breakoutClosed', code: room.code, pass });
            }
            setTimeout(() => endRoom(child), 1500).unref?.();
        }
    }

    router.post('/meetings/:code/activities', medium, wrap(async (req, res) => {
        const access = live(req, res);
        if (!access) return;
        const { room, p } = access;
        const wait = limits.action.take(`p:${p.pid}`);
        if (wait) return limited(res, wait);
        const body = req.body || {};
        try {
            if (body.action === 'start') {
                if (!TYPES.includes(body.type)) return fail(res, 400, 'invalidRequest');
                if (room.settings.activities === 'hosts' && !isModerator(p)) return fail(res, 403, 'activitiesRestricted');
                if (body.type === 'breakout' && !isModerator(p)) return fail(res, 403, 'notAllowed');
                const activity = { id: activityId(), type: body.type, startedBy: p.pid, startedByName: p.name, startedAt: now(), participants: new Set([p.pid]), names: new Map([[p.pid, p.name]]), state: null };
                activity.state = REDUCERS[body.type].create(body.params || {}, ctxFor(room, activity, p));
                activity.state.startedBy = p.pid;
                room.activities.set(activity.id, activity);
                broadcastActivity(room, activity, 'started');
                return res.status(201).json({ activity: activityView(room, activity, p) });
            }
            const activity = room.activities.get(body.id);
            if (!activity) return fail(res, 404, 'notFound');
            const reducer = REDUCERS[activity.type];
            switch (body.action) {
                case 'view':
                    return res.json({ activity: activityView(room, activity, p) });
                case 'join':
                    if (!activity.participants.has(p.pid)) {
                        if (reducer.join?.(activity.state, ctxFor(room, activity, p)) === false) {
                            return res.json({ activity: activityView(room, activity, p) });
                        }
                        activity.participants.add(p.pid);
                        activity.names.set(p.pid, p.name);
                        broadcast(room, { type: 'activity', event: 'joined', id: activity.id, pid: p.pid, name: p.name });
                    }
                    return res.json({ activity: activityView(room, activity, p) });
                case 'leave':
                    if (activity.participants.delete(p.pid)) broadcast(room, { type: 'activity', event: 'left', id: activity.id, pid: p.pid, name: p.name });
                    return res.json({ ok: true });
                case 'end':
                    if (activity.startedBy !== p.pid && !isModerator(p)) return fail(res, 403, 'notAllowed');
                    if (activity.type === 'breakout' && activity.state.status === 'open') closeBreakouts(room, activity);
                    activity.state.ended = true;
                    room.activities.delete(activity.id);
                    broadcastActivity(room, activity, 'ended');
                    return res.json({ ok: true });
                case 'op': {
                    const op = body.op || {};
                    const ctx = ctxFor(room, activity, p);
                    if (activity.type === 'breakout' && ['open', 'close', 'message', 'choose'].includes(op.action)) {
                        if (op.action === 'choose') {
                            if (activity.state.status !== 'open' || !activity.state.allowChoose) return fail(res, 403, 'notAllowed');
                            const target = activity.state.rooms.find(r => r.id === op.roomId);
                            if (!target) return fail(res, 404, 'notFound');
                            for (const r of activity.state.rooms) r.members = r.members.filter(m => m !== p.pid);
                            target.members.push(p.pid);
                            const pass = token();
                            passes.set(sha256(pass), { code: target.code, expires: now() + DAY });
                            send(p, { type: 'breakout', code: target.code, pass, name: target.name, activityId: activity.id, endsAt: activity.state.endsAt });
                        } else {
                            if (!isModerator(p)) return fail(res, 403, 'notAllowed');
                            if (op.action === 'open') { if (activity.state.status !== 'draft') return fail(res, 409, 'conflict'); await openBreakouts(room, activity, p); }
                            if (op.action === 'close') { if (activity.state.status !== 'open') return fail(res, 409, 'conflict'); closeBreakouts(room, activity); }
                            if (op.action === 'message') {
                                const text = cleanText(op.text ?? '', 1000, { multiline: true });
                                if (!text) return fail(res, 400, 'invalidRequest');
                                for (const r of activity.state.rooms) {
                                    const child = r.code && rooms.get(r.code);
                                    if (!child) continue;
                                    const message = { id: activityId(), from: p.pid, name: p.name, role: p.role, text, at: now(), replyTo: null, to: null, toName: null, attachments: [], reactions: {}, edited: null, deleted: false, announcement: true, mentions: [], client: null };
                                    child.chat.push(message);
                                    broadcast(child, { type: 'chat', message: messageView(message) });
                                }
                            }
                        }
                        broadcastActivity(room, activity, 'updated');
                        return res.json({ ok: true });
                    }
                    if (!activity.participants.has(p.pid)) {
                        if (reducer.join) return fail(res, 403, 'notAllowed');
                        activity.participants.add(p.pid);
                        activity.names.set(p.pid, p.name);
                        broadcast(room, { type: 'activity', event: 'joined', id: activity.id, pid: p.pid, name: p.name });
                    }
                    const result = reducer.apply(activity.state, op, ctx);
                    if (result?.attempt) {
                        return res.json({ attempt: result.attempt, activity: activityView(room, activity, p) });
                    }
                    if (result?.delta) broadcast(room, { type: 'activity', event: 'delta', id: activity.id, delta: result.delta });
                    else broadcastActivity(room, activity, 'updated');
                    return res.json({ ok: true, delta: result?.delta || null });
                }
                default:
                    return fail(res, 400, 'invalidRequest');
            }
        } catch (error) {
            if (error instanceof ActivityError) {
                const status = { notAllowed: 403, notFound: 404, conflict: 409, closed: 409, resync: 409, empty: 409, tooLong: 413, unavailable: 503 }[error.code] || 400;
                return fail(res, status, error.code);
            }
            throw error;
        }
    }));

    /* ================================================================ recording status */
    router.post('/meetings/:code/recording', small, wrap(async (req, res) => {
        const access = live(req, res);
        if (!access) return;
        const { room, p } = access;
        const action = req.body?.action;
        const r = room.recording;
        const owner = () => r.by === p.pid || isModerator(p);
        switch (action) {
            case 'start':
                if (room.settings.recording === 'hosts' && !isModerator(p)) return fail(res, 403, 'recordingRestricted');
                if (r.status !== 'off') return fail(res, 409, 'alreadyRecording', { by: r.byName });
                room.recording = { status: 'recording', by: p.pid, byName: p.name, startedAt: now(), resumedAt: now(), activeMs: 0, quality: ['standard', 'high', 'low'].includes(req.body.quality) ? req.body.quality : 'standard' };
                break;
            case 'pause':
                if (r.status !== 'recording') return fail(res, 409, 'conflict');
                if (!owner()) return fail(res, 403, 'notAllowed');
                r.activeMs += now() - r.resumedAt; r.status = 'paused';
                break;
            case 'resume':
                if (r.status !== 'paused') return fail(res, 409, 'conflict');
                if (!owner()) return fail(res, 403, 'notAllowed');
                r.resumedAt = now(); r.status = 'recording';
                break;
            case 'stop':
                if (r.status === 'off') return res.json({ recording: { status: 'off' } });
                if (!owner()) return fail(res, 403, 'notAllowed');
                stopRecording(room, req.body.failed ? 'failed' : r.by === p.pid ? 'stopped' : 'stoppedByHost');
                return res.json({ recording: { status: 'off' } });
            default:
                return fail(res, 400, 'invalidRequest');
        }
        broadcast(room, { type: 'recording', recording: recordingView(room) });
        res.json({ recording: recordingView(room) });
    }));

    /* ================================================================ account data */
    router.get('/recordings', wrap(async (req, res) => {
        const viewer = await signedIn(req, res);
        if (!viewer) return;
        res.json({ recordings: await store.listRecordings(viewer.id) });
    }));
    router.post('/recordings', small, wrap(async (req, res) => {
        const viewer = await signedIn(req, res);
        if (!viewer) return;
        const b = req.body || {};
        const code = normalizeCode(b.code);
        const meeting = code && await store.getMeetingByCode(code);
        const title = cleanText(b.title ?? '', 200);
        const nums = ['startedAt', 'endedAt', 'durationMs', 'sizeBytes'].map(k => Number(b[k]));
        if (!meeting || title === null || nums.some(n => !Number.isFinite(n) || n < 0) || typeof b.mime !== 'string' || !/^[a-z]+\/[a-z0-9.+-]+(;[^"]{0,60})?$/i.test(b.mime) || !ID22.test(b.id || '')) return fail(res, 400, 'invalidRequest');
        await store.addRecording({ id: b.id, meetingId: meeting.id, accountId: viewer.id, title, startedAt: nums[0], endedAt: nums[1], durationMs: nums[2], sizeBytes: nums[3], mime: b.mime.slice(0, 80), quality: ['standard', 'high', 'low'].includes(b.quality) ? b.quality : 'standard', storage: b.storage === 'drive' ? 'drive' : 'device', createdAt: now() });
        res.status(201).json({ ok: true });
    }));
    router.delete('/recordings/:id', wrap(async (req, res) => {
        const viewer = await signedIn(req, res);
        if (!viewer) return;
        if (!ID22.test(req.params.id)) return fail(res, 404, 'notFound');
        if (!(await store.deleteRecording(viewer.id, req.params.id))) return fail(res, 404, 'notFound');
        res.json({ ok: true });
    }));

    router.get('/saved', wrap(async (req, res) => {
        const viewer = await signedIn(req, res);
        if (!viewer) return;
        res.json({ saved: await store.listSaved(viewer.id) });
    }));
    router.post('/saved', small, wrap(async (req, res) => {
        const viewer = await signedIn(req, res);
        if (!viewer) return;
        const code = normalizeCode(req.body?.code);
        const label = cleanText(req.body?.label ?? '', 200);
        if (!code || label === null) return fail(res, 400, 'invalidRequest');
        await store.saveLink(viewer.id, code, label, now());
        res.status(201).json({ ok: true, code });
    }));
    router.delete('/saved/:code', wrap(async (req, res) => {
        const viewer = await signedIn(req, res);
        if (!viewer) return;
        const code = normalizeCode(req.params.code);
        if (!code) return fail(res, 404, 'notFound');
        await store.removeSaved(viewer.id, code);
        res.json({ ok: true });
    }));

    router.get('/preferences', wrap(async (req, res) => {
        const viewer = await signedIn(req, res);
        if (!viewer) return;
        res.json((await store.getPreferences(viewer.id)) || { prefs: null, updatedAt: 0 });
    }));
    router.put('/preferences', small, wrap(async (req, res) => {
        const viewer = await signedIn(req, res);
        if (!viewer) return;
        const prefs = req.body?.prefs;
        if (!prefs || typeof prefs !== 'object' || Array.isArray(prefs)) return fail(res, 400, 'invalidRequest');
        const t = now();
        await store.savePreferences(viewer.id, prefs, t);
        res.json({ ok: true, updatedAt: t });
    }));

    router.get('/blocked', wrap(async (req, res) => {
        const viewer = await signedIn(req, res);
        if (!viewer) return;
        res.json({ blocked: await store.listBlocked(viewer.id) });
    }));
    router.post('/blocked', small, wrap(async (req, res) => {
        const viewer = await signedIn(req, res);
        if (!viewer) return;
        let otherId = null;
        if (req.body?.email) {
            const email = String(req.body.email).trim().toLowerCase();
            if (!EMAIL.test(email)) return fail(res, 400, 'invalidRequest');
            otherId = (await lookupAccountByEmail(email).catch(() => null))?.id || null;
        } else if (req.body?.code && req.body?.pid) {
            const room = rooms.get(normalizeCode(req.body.code));
            const self = room && [...room.participants.values()].find(x => x.accountId === viewer.id);
            const target = room && self ? room.participants.get(req.body.pid) : null;
            otherId = target?.accountId || null;
        }
        if (!otherId) return fail(res, 404, 'notFound');
        if (otherId === viewer.id) return fail(res, 400, 'invalidRequest');
        await store.block(viewer.id, otherId, now());
        res.status(201).json({ ok: true });
    }));
    router.delete('/blocked/:id', wrap(async (req, res) => {
        const viewer = await signedIn(req, res);
        if (!viewer) return;
        if (!/^\d{1,20}$/.test(req.params.id)) return fail(res, 404, 'notFound');
        await store.unblock(viewer.id, req.params.id);
        res.json({ ok: true });
    }));
    router.delete('/history', wrap(async (req, res) => {
        const viewer = await signedIn(req, res);
        if (!viewer) return;
        await store.clearHistory(viewer.id);
        res.json({ ok: true });
    }));
    router.delete('/data', wrap(async (req, res) => {
        const viewer = await signedIn(req, res);
        if (!viewer) return;
        await Promise.all([store.clearHistory(viewer.id), store.clearRecordings(viewer.id), store.clearPreferences(viewer.id)]);
        res.json({ ok: true });
    }));

    router.use((error, req, res, next) => {
        void next;
        if (error.type === 'entity.too.large') return fail(res, 413, 'tooLarge');
        if (error.type === 'entity.parse.failed') return fail(res, 400, 'invalidRequest');
        if (error.message === 'AUTH_NOT_CONFIGURED') return fail(res, 503, 'unavailable');
        console.error('Munetios Meet request failed.', error.code || error.name);
        fail(res, 503, 'unavailable');
    });

    router.sweep = async () => {
        const t = now();
        for (const [hash, pass] of passes) if (pass.expires < t) passes.delete(hash);
        return store.sweepExpired(t);
    };
    router.rooms = rooms;
    router.close = () => {
        clearInterval(heartbeat);
        for (const room of rooms.values()) { if (room.idleTimer) clearTimeout(room.idleTimer); for (const p of room.participants.values()) { if (p.graceTimer) clearTimeout(p.graceTimer); try { p.conn?.end(); } catch { /* closed */ } } }
        rooms.clear();
    };
    return router;
}

module.exports = { createMeetRouter, normalizeCode, mergeSettings, nextOccurrence, DEFAULT_SETTINGS };
