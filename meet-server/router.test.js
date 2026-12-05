'use strict';
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');
const express = require('express');
const { createMeetRouter, normalizeCode, nextOccurrence } = require('./router');
const { createMemoryStore } = require('./store');
const { transformSplice, REDUCERS } = require('./activities');
const { iceConfigFromEnv } = require('./ice');

const accounts = {
    host: { id: '1', email: 'host@example.com', displayName: 'Hana', picture: null },
    alex: { id: '2', email: 'alex@example.com', displayName: 'Alex', picture: null },
    blake: { id: '3', email: 'blake@example.com', displayName: 'Blake', picture: null },
};

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'meet-test-'));
let clock = Date.now();
const store = createMemoryStore();
for (const a of Object.values(accounts)) store.peopleDirectory.set(a.id, a);
const router = createMeetRouter({
    store,
    resolveAccount: async req => accounts[(req.get('cookie') || '').replace('as=', '')] || null,
    lookupAccountByEmail: async email => { const a = Object.values(accounts).find(x => x.email === email); return a ? { id: a.id, email: a.email } : null; },
    env: { MEET_RECONNECT_GRACE_MS: '1500', MEET_ROOM_IDLE_MS: '1000', MEET_RATE_LIMIT_SCALE: '50', MEET_TURN_URLS: 'turn:turn.example.test:3478', MEET_TURN_SECRET: 'test-secret' },
    now: () => clock,
    dataDir,
});
const app = express();
app.set('trust proxy', false);
app.use('/api/meet/v1', router);
const server = http.createServer(app);
const ready = new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = () => `http://127.0.0.1:${server.address().port}`;
after(() => { router.close(); server.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });

async function call(method, url, { as, body, participant, headers = {}, raw } = {}) {
    await ready;
    const response = await fetch(origin() + '/api/meet/v1' + url, {
        method,
        headers: {
            origin: origin(),
            ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
            ...(as ? { cookie: 'as=' + as } : {}),
            ...(participant ? { 'x-meet-participant': `${participant.pid}.${participant.secret}` } : {}),
            ...headers,
        },
        body: raw !== undefined ? raw : body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await response.text();
    let data = null;
    try { data = JSON.parse(text); } catch { data = text; }
    return { status: response.status, data, cookie: response.headers.get('set-cookie') };
}

// Opens an SSE stream and collects events.
async function stream(code, participant) {
    await ready;
    const events = [];
    const waiters = [];
    const req = http.get(`${origin()}/api/meet/v1/meetings/${code}/stream`, { headers: { 'x-meet-participant': `${participant.pid}.${participant.secret}` } });
    const opened = new Promise((resolve, reject) => {
        req.on('response', res => {
            if (res.statusCode !== 200) { reject(new Error('status ' + res.statusCode)); return; }
            let buffer = '';
            res.setEncoding('utf8');
            res.on('data', chunk => {
                buffer += chunk;
                let index;
                while ((index = buffer.indexOf('\n\n')) >= 0) {
                    const block = buffer.slice(0, index);
                    buffer = buffer.slice(index + 2);
                    const line = block.split('\n').find(l => l.startsWith('data: '));
                    if (!line) continue;
                    const event = JSON.parse(line.slice(6));
                    events.push(event);
                    for (const w of [...waiters]) if (w.match(event)) { waiters.splice(waiters.indexOf(w), 1); w.resolve(event); }
                }
            });
            resolve(res);
        });
        req.on('error', reject);
    });
    const res = await opened;
    return {
        events,
        next(match, timeout = 2000) {
            const found = events.find(match);
            if (found) { events.splice(events.indexOf(found), 1); return Promise.resolve(found); }
            return new Promise((resolve, reject) => {
                const w = { match, resolve: event => { clearTimeout(timer); events.splice(events.indexOf(event), 1); resolve(event); } };
                const timer = setTimeout(() => { waiters.splice(waiters.indexOf(w), 1); reject(new Error('timed out waiting for event: ' + match.toString() + ' have: ' + JSON.stringify(events.map(e => e.type + (e.recording ? ':' + e.recording.status : ''))))); }, timeout);
                waiters.push(w);
            });
        },
        has: match => events.some(match),
        close() { req.destroy(); res.destroy(); },
    };
}
const type = name => event => event.type === name;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

async function meetingWithHost(settings = {}) {
    const created = await call('POST', '/meetings', { as: 'host', body: { kind: 'instant', title: 'Planning', settings } });
    assert.equal(created.status, 201);
    const join = await call('POST', `/meetings/${created.data.code}/join`, { as: 'host', body: {} });
    assert.equal(join.status, 201);
    assert.equal(join.data.status, 'joined');
    const hostStream = await stream(created.data.code, join.data);
    const snapshot = await hostStream.next(type('snapshot'));
    assert.equal(snapshot.self.role, 'host');
    return { code: created.data.code, host: join.data, hostStream };
}

test('meeting codes are normalized and validated', () => {
    assert.equal(normalizeCode('ABC-DEFG-HIJ'), 'abc-defg-hij');
    assert.equal(normalizeCode('abcdefghij'), 'abc-defg-hij');
    assert.equal(normalizeCode('https://beta.munetios.com/meet/abc-defg-hij?invite=x'), 'abc-defg-hij');
    assert.equal(normalizeCode('abc-defg-hi1'), null);
    assert.equal(normalizeCode('<script>'), null);
});

test('signed-in members can create secure codes and reuse a personal room', async () => {
    const created = await call('POST', '/meetings', { as: 'host', body: { kind: 'later', title: 'Roadmap' } });
    assert.equal(created.status, 201);
    assert.match(created.data.code, /^[a-z]{3}-[a-z]{4}-[a-z]{3}$/);
    assert.ok(created.data.link.endsWith('/meet/' + created.data.code));
    assert.equal(created.data.organizer.name, 'Hana');
    const personal1 = await call('POST', '/meetings', { as: 'host', body: { kind: 'personal' } });
    const personal2 = await call('POST', '/meetings', { as: 'host', body: { kind: 'personal' } });
    assert.equal(personal1.data.code, personal2.data.code);
});

test('guest creators keep host permissions in their browser and can manage every meeting kind', async () => {
    const now = Date.now();
    const options = [
        { kind: 'instant' },
        { kind: 'later' },
        { kind: 'scheduled', startsAt: now + 60000 },
        { kind: 'recurring', startsAt: now + 60000, recurrence: 'weekly' },
        { kind: 'personal' },
    ];
    const first = await call('POST', '/meetings', { body: { ...options[0], settings: { guests: false } } });
    assert.equal(first.status, 201);
    assert.equal(first.data.isHost, true);
    assert.match(first.cookie, /HttpOnly; SameSite=Lax/);
    const headers = { cookie: first.cookie.split(';', 1)[0] };
    const path = '/meetings/' + first.data.code;
    assert.equal((await call('GET', path, { headers })).data.isHost, true);
    assert.equal((await call('GET', path)).data.isHost, false);
    assert.equal((await call('GET', path)).data.settings, undefined);
    assert.equal((await call('POST', path + '/join', { body: { name: 'Visitor' } })).status, 403);
    assert.equal((await call('POST', path + '/update', { as: 'alex', body: { title: 'Someone else' } })).status, 403);
    const updated = await call('POST', path + '/update', { headers, body: { title: 'Guest meeting', settings: { admission: 'everyone' } } });
    assert.equal(updated.status, 200);
    assert.equal(updated.data.isHost, true);
    assert.equal(JSON.stringify(updated.data).includes(headers.cookie.split('=')[1]), false);
    assert.equal(Object.hasOwn(updated.data.settings, 'guestHostHash'), false);

    const join = await call('POST', path + '/join', { headers, body: { name: 'Guest host' } });
    assert.equal(join.status, 201);
    assert.equal(join.data.status, 'joined');
    const hostStream = await stream(first.data.code, join.data);
    try {
        assert.equal((await hostStream.next(type('snapshot'))).self.role, 'host');
        assert.equal((await call('POST', path + '/host', { participant: join.data, body: { action: 'lock', value: true } })).status, 200);
        const resume = join.data.pid + '.' + join.data.secret;
        assert.equal((await call('POST', path + '/join', { body: { resume, name: 'Visitor' } })).status, 403);
        assert.equal((await call('POST', path + '/join', { headers, body: { resume } })).data.resumed, true);
    } finally {
        hostStream.close();
    }

    for (const body of options.slice(1)) {
        const created = await call('POST', '/meetings', { headers, body });
        assert.equal(created.status, 201);
        assert.equal(created.data.kind, body.kind);
        assert.equal(created.data.isHost, true);
    }
    const dashboard = await call('GET', '/dashboard', { headers });
    assert.equal(dashboard.data.scheduled.length, 3);
    assert.ok(dashboard.data.personal.isHost);
    const personal = await call('POST', '/meetings', { headers, body: { kind: 'personal' } });
    assert.equal(personal.data.code, dashboard.data.personal.code);
    assert.equal((await call('GET', '/dashboard')).data.personal, null);
    assert.equal((await call('DELETE', path, { headers })).status, 200);
});

test('invalid and unknown meeting codes are rejected', async () => {
    assert.equal((await call('GET', '/meetings/not-a-code')).status, 404);
    assert.equal((await call('GET', '/meetings/aaa-aaaa-aaa')).status, 404);
    assert.equal((await call('POST', '/meetings/aaa-aaaa-aaa/join', { body: { name: 'X' } })).status, 404);
});

test('cross-site requests and unauthenticated streams are refused', async () => {
    await ready;
    const response = await fetch(origin() + '/api/meet/v1/meetings', { method: 'POST', headers: { origin: 'https://evil.example', 'content-type': 'application/json', cookie: 'as=host' }, body: '{}' });
    assert.equal(response.status, 403);
    const { code, host, hostStream } = await meetingWithHost();
    assert.equal((await call('GET', `/meetings/${code}/stream`)).status, 401);
    assert.equal((await call('POST', `/meetings/${code}/signal`, { participant: { pid: host.pid, secret: 'A'.repeat(43) }, body: { to: host.pid, payload: {} } })).status, 401);
    assert.equal((await call('POST', `/meetings/${code}/host`, { body: { action: 'end' } })).status, 401);
    hostStream.close();
});

test('waiting room: guests ask to join, the host admits or denies, and signaling stays between admitted people', async () => {
    const { code, host, hostStream } = await meetingWithHost();
    assert.equal((await call('POST', `/meetings/${code}/join`, { body: {} })).data.error, 'nameRequired');
    const guest = (await call('POST', `/meetings/${code}/join`, { body: { name: 'Guest Gil' } })).data;
    assert.equal(guest.status, 'waiting');
    assert.ok(guest.rtc.iceServers.some(s => s.username && s.credential), 'joined people get short-lived TURN credentials');
    const guestStream = await stream(code, guest);
    const waitingSnapshot = await guestStream.next(type('snapshot'));
    assert.equal(waitingSnapshot.self.status, 'waiting');
    assert.equal(waitingSnapshot.participants, undefined, 'waiting people see nobody in the meeting');
    const knock = await hostStream.next(e => e.type === 'waiting' && e.list.length === 1);
    assert.equal(knock.list[0].name, 'Guest Gil');

    // A waiting guest can't signal or chat.
    assert.equal((await call('POST', `/meetings/${code}/signal`, { participant: guest, body: { to: host.pid, payload: { sdp: 'x' } } })).status, 403);
    assert.equal((await call('POST', `/meetings/${code}/chat`, { participant: guest, body: { action: 'send', text: 'hi' } })).status, 403);

    assert.equal((await call('POST', `/meetings/${code}/host`, { participant: host, body: { action: 'admit', pid: guest.pid } })).status, 200);
    const admitted = await guestStream.next(e => e.type === 'snapshot' && e.self.status === 'joined');
    assert.ok(admitted.participants.some(p => p.pid === host.pid));
    const joinedEvent = await hostStream.next(type('participantJoined'));
    assert.equal(joinedEvent.participant.pid, guest.pid);

    assert.equal((await call('POST', `/meetings/${code}/signal`, { participant: guest, body: { to: host.pid, payload: { description: { type: 'offer', sdp: 'v=0' } } } })).status, 200);
    const signal = await hostStream.next(type('signal'));
    assert.equal(signal.from, guest.pid);
    assert.equal(signal.payload.description.type, 'offer');

    // A second guest is denied.
    const other = (await call('POST', `/meetings/${code}/join`, { body: { name: 'Denied Dana' } })).data;
    const otherStream = await stream(code, other);
    await hostStream.next(e => e.type === 'waiting' && e.list.some(w => w.pid === other.pid));
    await call('POST', `/meetings/${code}/host`, { participant: host, body: { action: 'deny', pid: other.pid } });
    await otherStream.next(type('denied'));
    assert.equal((await call('POST', `/meetings/${code}/signal`, { participant: other, body: { to: host.pid, payload: {} } })).status, 401);
    guestStream.close(); hostStream.close(); otherStream.close();
});

test('host controls are enforced on the server', async () => {
    const { code, host, hostStream } = await meetingWithHost({ admission: 'open' });
    const alex = (await call('POST', `/meetings/${code}/join`, { as: 'alex', body: {} })).data;
    const blake = (await call('POST', `/meetings/${code}/join`, { as: 'blake', body: {} })).data;
    assert.equal(alex.status, 'joined');
    const alexStream = await stream(code, alex);
    const blakeStream = await stream(code, blake);
    await alexStream.next(type('snapshot'));
    await blakeStream.next(type('snapshot'));

    for (const action of ['remove', 'mute', 'lock', 'end', 'cohost', 'admitAll']) {
        assert.equal((await call('POST', `/meetings/${code}/host`, { participant: alex, body: { action, pid: blake.pid, value: true } })).status, 403, action);
    }
    // Asking to unmute is only a request.
    await call('POST', `/meetings/${code}/state`, { participant: blake, body: { mic: false } });
    await call('POST', `/meetings/${code}/host`, { participant: host, body: { action: 'askUnmute', pid: blake.pid } });
    const request = await blakeStream.next(type('request'));
    assert.equal(request.kind, 'unmute');
    assert.equal(router.rooms.get(code).participants.get(blake.pid).mic, false, 'the microphone stays off until the participant unmutes');

    await call('POST', `/meetings/${code}/state`, { participant: blake, body: { mic: true } });
    await call('POST', `/meetings/${code}/host`, { participant: host, body: { action: 'mute', pid: blake.pid } });
    await blakeStream.next(type('muted'));
    assert.equal(router.rooms.get(code).participants.get(blake.pid).mic, false);

    // Co-hosts can moderate participants but not the host.
    await call('POST', `/meetings/${code}/host`, { participant: host, body: { action: 'cohost', pid: alex.pid } });
    assert.equal((await alexStream.next(type('role'))).role, 'cohost');
    assert.equal((await call('POST', `/meetings/${code}/host`, { participant: alex, body: { action: 'remove', pid: host.pid } })).status, 403);

    // Screen sharing restricted to hosts.
    await call('POST', `/meetings/${code}/host`, { participant: host, body: { action: 'settings', value: { screenShare: 'hosts' } } });
    assert.equal((await call('POST', `/meetings/${code}/state`, { participant: blake, body: { screen: true } })).data.error, 'screenShareRestricted');
    assert.equal((await call('POST', `/meetings/${code}/state`, { participant: alex, body: { screen: true } })).status, 200);
    assert.equal((await call('POST', `/meetings/${code}/host`, { participant: host, body: { action: 'settings', value: { screenShare: 'nobody' } } })).status, 400);

    // Lock: nobody new can join or ask.
    await call('POST', `/meetings/${code}/host`, { participant: host, body: { action: 'lock', value: true } });
    assert.equal((await call('POST', `/meetings/${code}/join`, { body: { name: 'Late Lee' } })).status, 423);

    await call('POST', `/meetings/${code}/host`, { participant: alex, body: { action: 'remove', pid: blake.pid } });
    await blakeStream.next(type('removed'));
    const left = await hostStream.next(type('participantLeft'));
    assert.equal(left.reason, 'removed');

    await call('POST', `/meetings/${code}/host`, { participant: host, body: { action: 'end' } });
    await alexStream.next(type('ended'));
    assert.equal((await call('POST', `/meetings/${code}/chat`, { participant: alex, body: { action: 'send', text: 'x' } })).status, 404);
    alexStream.close(); blakeStream.close(); hostStream.close();
});

test('chat: private messages reach only the two people, edits and moderation work, content stays text', async () => {
    const { code, host, hostStream } = await meetingWithHost({ admission: 'open' });
    const alex = (await call('POST', `/meetings/${code}/join`, { as: 'alex', body: {} })).data;
    const blake = (await call('POST', `/meetings/${code}/join`, { as: 'blake', body: {} })).data;
    const alexStream = await stream(code, alex), blakeStream = await stream(code, blake);
    await alexStream.next(type('snapshot')); await blakeStream.next(type('snapshot'));

    // Private chat is off by default between participants.
    assert.equal((await call('POST', `/meetings/${code}/chat`, { participant: alex, body: { action: 'send', text: 'psst', to: blake.pid } })).data.error, 'privateChatRestricted');
    await call('POST', `/meetings/${code}/host`, { participant: host, body: { action: 'settings', value: { privateChat: true } } });
    const sent = await call('POST', `/meetings/${code}/chat`, { participant: alex, body: { action: 'send', text: '<img src=x onerror=alert(1)>', to: blake.pid } });
    assert.equal(sent.status, 201);
    const received = await blakeStream.next(type('chat'));
    assert.equal(received.message.text, '<img src=x onerror=alert(1)>', 'stored as plain text; the client renders it with textContent');
    await wait(150);
    assert.equal(hostStream.has(e => e.type === 'chat' && e.message.id === sent.data.message.id), false, 'the host never receives a private message between two others');

    const pub = await call('POST', `/meetings/${code}/chat`, { participant: alex, body: { action: 'send', text: 'Hello @Blake', mentions: [blake.pid] } });
    await hostStream.next(e => e.type === 'chat' && e.message.id === pub.data.message.id);
    assert.equal((await call('POST', `/meetings/${code}/chat`, { participant: blake, body: { action: 'edit', id: pub.data.message.id, text: 'hijack' } })).status, 403);
    assert.equal((await call('POST', `/meetings/${code}/chat`, { participant: alex, body: { action: 'edit', id: pub.data.message.id, text: 'Hello everyone' } })).status, 200);
    assert.equal((await call('POST', `/meetings/${code}/chat`, { participant: blake, body: { action: 'react', id: pub.data.message.id, kind: 'heart' } })).status, 200);
    assert.equal((await call('POST', `/meetings/${code}/chat`, { participant: blake, body: { action: 'pin', id: pub.data.message.id } })).status, 403);
    assert.equal((await call('POST', `/meetings/${code}/chat`, { participant: host, body: { action: 'pin', id: pub.data.message.id } })).status, 200);
    assert.equal((await call('POST', `/meetings/${code}/chat`, { participant: blake, body: { action: 'send', text: 'Notice', announcement: true } })).status, 403);
    assert.equal((await call('POST', `/meetings/${code}/chat`, { participant: host, body: { action: 'delete', id: pub.data.message.id } })).status, 200);
    const exportDenied = await call('GET', `/meetings/${code}/chat/export`, { participant: alex });
    assert.equal(exportDenied.status, 403);
    const exported = await call('GET', `/meetings/${code}/chat/export`, { participant: host });
    assert.equal(exported.status, 200);
    assert.equal(exported.data.messages.some(m => m.text === 'Hello everyone'), false);

    // Restrict chat to hosts.
    await call('POST', `/meetings/${code}/host`, { participant: host, body: { action: 'settings', value: { chat: 'hosts' } } });
    assert.equal((await call('POST', `/meetings/${code}/chat`, { participant: alex, body: { action: 'send', text: 'x' } })).data.error, 'chatRestricted');

    // Attachments: images are checked, private attachments stay private.
    await call('POST', `/meetings/${code}/host`, { participant: host, body: { action: 'settings', value: { chat: 'everyone' } } });
    const fake = await call('POST', `/meetings/${code}/attachments`, { participant: alex, headers: { 'content-type': 'image/png', 'x-file-name': 'x.png' }, raw: Buffer.from('<html>') });
    assert.equal(fake.status, 415);
    const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
    const upload = await call('POST', `/meetings/${code}/attachments`, { participant: alex, headers: { 'content-type': 'image/png', 'x-file-name': encodeURIComponent('chart.png') }, raw: png });
    assert.equal(upload.status, 201);
    assert.equal((await call('GET', `/meetings/${code}/attachments/${upload.data.id}`, { participant: host })).status, 404, 'unsent attachments are only visible to the uploader');
    await call('POST', `/meetings/${code}/chat`, { participant: alex, body: { action: 'send', text: '', attachments: [upload.data.id], to: blake.pid } });
    assert.equal((await call('GET', `/meetings/${code}/attachments/${upload.data.id}`, { participant: blake })).status, 200);
    assert.equal((await call('GET', `/meetings/${code}/attachments/${upload.data.id}`, { participant: host })).status, 404);
    alexStream.close(); blakeStream.close(); hostStream.close();
});

test('activities synchronize, respect permissions, and report joins and leaves', async () => {
    const { code, host, hostStream } = await meetingWithHost({ admission: 'open' });
    const alex = (await call('POST', `/meetings/${code}/join`, { as: 'alex', body: {} })).data;
    const alexStream = await stream(code, alex);
    await alexStream.next(type('snapshot'));

    const started = await call('POST', `/meetings/${code}/activities`, { participant: host, body: { action: 'start', type: 'poll', params: { question: 'Lunch?', options: ['Tacos', 'Ramen'], anonymous: true, showResults: false } } });
    assert.equal(started.status, 201);
    const id = started.data.activity.id;
    const seen = await alexStream.next(e => e.type === 'activity' && e.event === 'started');
    assert.equal(seen.activity.view.counts, null, 'results stay hidden until the host shows them');
    await call('POST', `/meetings/${code}/activities`, { participant: alex, body: { action: 'op', id, op: { action: 'vote', choices: [1] } } });
    const joinedEvent = await hostStream.next(e => e.type === 'activity' && e.event === 'joined');
    assert.equal(joinedEvent.pid, alex.pid);
    const update = await hostStream.next(e => e.type === 'activity' && e.event === 'updated');
    assert.deepEqual(update.activity.view.counts, [0, 1]);
    assert.equal(update.activity.view.voters, null, 'anonymous polls never reveal voters');
    assert.equal((await call('POST', `/meetings/${code}/activities`, { participant: alex, body: { action: 'op', id, op: { action: 'close' } } })).status, 403);
    assert.equal((await call('POST', `/meetings/${code}/activities`, { participant: alex, body: { action: 'end', id } })).status, 403);

    // Whiteboard deltas.
    const wb = await call('POST', `/meetings/${code}/activities`, { participant: alex, body: { action: 'start', type: 'whiteboard', params: {} } });
    await call('POST', `/meetings/${code}/activities`, { participant: alex, body: { action: 'op', id: wb.data.activity.id, op: { action: 'add', stroke: { tool: 'pen', color: '#8f5cff', width: 4, points: [0.1, 0.1, 0.2, 0.25] } } } });
    const delta = await hostStream.next(e => e.type === 'activity' && e.event === 'delta');
    assert.equal(delta.delta.stroke.points.length, 4);
    assert.equal((await call('POST', `/meetings/${code}/activities`, { participant: alex, body: { action: 'op', id: wb.data.activity.id, op: { action: 'add', stroke: { tool: 'pen', color: 'red;', width: 4, points: [0, 0] } } } })).status, 400);

    // Restricting activities to hosts.
    await call('POST', `/meetings/${code}/host`, { participant: host, body: { action: 'settings', value: { activities: 'hosts' } } });
    assert.equal((await call('POST', `/meetings/${code}/activities`, { participant: alex, body: { action: 'start', type: 'timer', params: {} } })).data.error, 'activitiesRestricted');

    // Leaving and ending.
    await call('POST', `/meetings/${code}/activities`, { participant: alex, body: { action: 'leave', id } });
    await hostStream.next(e => e.type === 'activity' && e.event === 'left' && e.pid === alex.pid);
    await call('POST', `/meetings/${code}/activities`, { participant: host, body: { action: 'end', id } });
    const ended = await alexStream.next(e => e.type === 'activity' && e.event === 'ended' && e.activity.id === id);
    assert.deepEqual(ended.activity.view.counts, [0, 1]);
    alexStream.close(); hostStream.close();
});

test('word games validate moves, keep scores private, and reveal finished rounds', async () => {
    const { code, host, hostStream } = await meetingWithHost({ admission: 'open' });
    const alex = (await call('POST', `/meetings/${code}/join`, { as: 'alex', body: {} })).data;
    const alexStream = await stream(code, alex);
    await alexStream.next(type('snapshot'));
    const activity = (participant, body) => call('POST', `/meetings/${code}/activities`, { participant, body });
    const play = (participant, id, move) => activity(participant, { action: 'op', id, op: { action: 'submit', ...move } });
    try {
        const hunt = await activity(host, { action: 'start', type: 'wordhunt',
            params: { durationSeconds: 60, boardSize: 4, customBoard: 'GAMEDATECATSRING', customWords: 'gama' } });
        assert.equal(hunt.status, 201);
        const id = hunt.data.activity.id;
        assert.equal((await play(alex, id, { path: [0, 1] })).status, 403);
        await activity(alex, { action: 'join', id });
        assert.equal((await play(host, id, { path: [0, 3] })).data.attempt.status, 'invalid');
        assert.equal((await play(host, id, { path: [1, 2, 1] })).data.attempt.status, 'invalid');
        assert.equal((await play(host, id, { path: [0, 1, 2, 3] })).data.activity.view.player.score, 400);
        assert.equal((await play(alex, id, { path: [0, 1, 2, 3] })).data.attempt.status, 'duplicate');
        const during = (await activity(alex, { action: 'view', id })).data.activity.view;
        assert.deepEqual(during.player.words, []);
        assert.equal(during.results, undefined);
        assert.equal(during.allWords, undefined);
        const originalClock = clock;
        try {
            clock += 60000;
            assert.equal((await play(alex, id, { path: [4, 5, 6, 7] })).data.error, 'closed');
            const final = (await activity(alex, { action: 'view', id })).data.activity.view;
            assert.equal(final.ended, true);
            assert.deepEqual(final.results.map(player => player.score), [400, 0]);
            assert.ok(final.allWords.includes('game'));
            assert.ok(final.allWords.includes('gama'));
        } finally { clock = originalClock; }

        const anagrams = await activity(host, { action: 'start', type: 'anagrams', params: { creatorWord: 'letter' } });
        assert.equal(anagrams.status, 201);
        const anagramsId = anagrams.data.activity.id;
        await activity(alex, { action: 'join', id: anagramsId });
        assert.equal((await play(host, anagramsId, { word: 'tree' })).data.attempt.status, 'accepted');
        assert.equal((await play(alex, anagramsId, { word: 'tree' })).data.attempt.status, 'accepted');
        assert.equal((await play(host, anagramsId, { word: 'tree' })).data.attempt.status, 'duplicate');
        assert.equal((await play(host, anagramsId, { word: 'reel' })).data.attempt.status, 'accepted');
        assert.equal((await play(host, anagramsId, { word: 'eerie' })).data.attempt.status, 'invalid');
        assert.equal((await activity(alex, { action: 'end', id: anagramsId })).status, 403);
        await activity(host, { action: 'end', id: anagramsId });
        const ended = await alexStream.next(event => event.type === 'activity' && event.event === 'ended' && event.activity.id === anagramsId);
        assert.ok(ended.activity.view.allWords.includes('letter'));
        assert.deepEqual(ended.activity.view.results.map(player => player.score), [800, 400]);

        const privateRound = await activity(host, { action: 'start', type: 'anagrams', params: { allowOthers: false } });
        assert.equal((await activity(alex, { action: 'join', id: privateRound.data.activity.id })).status, 403);
    } finally {
        alexStream.close();
        hostStream.close();
    }
});

test('recording status is shared with everyone and restricted to hosts by default', async () => {
    const { code, host, hostStream } = await meetingWithHost({ admission: 'open' });
    const alex = (await call('POST', `/meetings/${code}/join`, { as: 'alex', body: {} })).data;
    const alexStream = await stream(code, alex);
    await alexStream.next(type('snapshot'));
    assert.equal((await call('POST', `/meetings/${code}/recording`, { participant: alex, body: { action: 'start' } })).data.error, 'recordingRestricted');
    assert.equal((await call('POST', `/meetings/${code}/recording`, { participant: host, body: { action: 'start' } })).status, 200);
    assert.equal((await alexStream.next(type('recording'))).recording.status, 'recording');
    assert.equal((await call('POST', `/meetings/${code}/recording`, { participant: host, body: { action: 'start' } })).status, 409);

    // Someone joining during a recording learns about it right away.
    const blake = (await call('POST', `/meetings/${code}/join`, { as: 'blake', body: {} })).data;
    const blakeStream = await stream(code, blake);
    assert.equal((await blakeStream.next(type('snapshot'))).recording.status, 'recording');

    clock += 5000;
    await call('POST', `/meetings/${code}/recording`, { participant: host, body: { action: 'pause' } });
    const paused = await alexStream.next(e => e.type === 'recording' && e.recording.status === 'paused');
    assert.equal(paused.recording.activeMs, 5000);
    await call('POST', `/meetings/${code}/recording`, { participant: host, body: { action: 'resume' } });
    await alexStream.next(e => e.type === 'recording' && e.recording.status === 'recording');
    // The recording stops for everyone when the recorder leaves.
    await call('POST', `/meetings/${code}/leave`, { participant: host, body: {} });
    const stopped = await alexStream.next(e => e.type === 'recording' && e.recording.status === 'off');
    assert.equal(stopped.recording.reason, 'recorderLeft');
    alexStream.close(); blakeStream.close(); hostStream.close();
});

test('invitations: valid links skip the waiting room, expired and foreign links are refused', async () => {
    const { code, host, hostStream } = await meetingWithHost();
    const invited = await call('POST', `/meetings/${code}/invitations`, { as: 'host', body: { emails: ['alex@example.com', 'someone@else.test'], expiresInHours: 1 } });
    assert.equal(invited.status, 201);
    assert.equal((await call('POST', `/meetings/${code}/invitations`, { as: 'alex', body: { emails: ['x@y.z'] } })).status, 403);
    const link = invited.data.invitations.find(i => i.email === 'alex@example.com').link;
    const tokenValue = new URL(link, 'http://x').searchParams.get('invite');

    const dash = await call('GET', '/dashboard', { as: 'alex' });
    assert.equal(dash.data.invitations.length, 1);
    assert.equal(dash.data.invitations[0].inviter, 'Hana');

    assert.equal((await call('POST', `/meetings/${code}/join`, { as: 'blake', body: { invite: tokenValue } })).data.error, 'invitationInvalid', 'invitations for someone else are refused');
    const joinedWithInvite = await call('POST', `/meetings/${code}/join`, { as: 'alex', body: { invite: tokenValue } });
    assert.equal(joinedWithInvite.data.status, 'joined');

    const guestLink = invited.data.invitations.find(i => i.email === 'someone@else.test').link;
    clock += 2 * 3600 * 1000;
    const expired = await call('POST', `/meetings/${code}/join`, { body: { name: 'Sam', invite: new URL(guestLink, 'http://x').searchParams.get('invite') } });
    assert.equal(expired.status, 410);
    assert.equal(expired.data.error, 'invitationExpired');
    void host;
    hostStream.close();
});

test('reconnecting within the grace period keeps the seat without a leave event', async () => {
    const { code, hostStream } = await meetingWithHost({ admission: 'open' });
    const alex = (await call('POST', `/meetings/${code}/join`, { as: 'alex', body: {} })).data;
    let alexStream = await stream(code, alex);
    await alexStream.next(type('snapshot'));
    await hostStream.next(type('participantJoined'));
    alexStream.close();
    await hostStream.next(e => e.type === 'participantUpdated' && e.participant.pid === alex.pid && !e.participant.connected);
    const resumed = await call('POST', `/meetings/${code}/join`, { as: 'alex', body: { resume: `${alex.pid}.${alex.secret}` } });
    assert.equal(resumed.data.pid, alex.pid);
    alexStream = await stream(code, alex);
    await alexStream.next(type('snapshot'));
    await hostStream.next(e => e.type === 'participantUpdated' && e.participant.pid === alex.pid && e.participant.connected);
    await wait(1700);
    assert.equal(hostStream.has(e => e.type === 'participantLeft' && e.pid === alex.pid), false);
    // A resume token can't be used from another account.
    assert.notEqual((await call('POST', `/meetings/${code}/join`, { as: 'blake', body: { resume: `${alex.pid}.${alex.secret}` } })).data.pid, alex.pid);
    alexStream.close();
    await hostStream.next(e => e.type === 'participantLeft' && e.pid === alex.pid, 4000);
    hostStream.close();
});

test('blocked people cannot join meetings hosted by the person who blocked them', async () => {
    await store.block(accounts.host.id, accounts.blake.id, clock);
    const created = await call('POST', '/meetings', { as: 'host', body: { kind: 'instant', settings: { admission: 'open' } } });
    assert.equal((await call('POST', `/meetings/${created.data.code}/join`, { as: 'blake', body: {} })).status, 403);
    await store.unblock(accounts.host.id, accounts.blake.id);
});

test('guest access can be turned off', async () => {
    const created = await call('POST', '/meetings', { as: 'host', body: { kind: 'instant', settings: { guests: false } } });
    assert.equal((await call('POST', `/meetings/${created.data.code}/join`, { body: { name: 'Guest' } })).data.error, 'guestsNotAllowed');
});

test('notes use operational transform so concurrent edits converge', () => {
    const state = REDUCERS.notes.create({ text: 'hello world' });
    const ctx = pid => ({ actor: { pid, name: pid, moderator: false }, now: 0 });
    REDUCERS.notes.apply(state, { action: 'splice', base: 0, pos: 0, del: 0, ins: 'Say: ' }, ctx('a'));
    REDUCERS.notes.apply(state, { action: 'splice', base: 0, pos: 11, del: 0, ins: '!' }, ctx('b'));
    assert.equal(state.text, 'Say: hello world!');
    REDUCERS.notes.apply(state, { action: 'splice', base: 2, pos: 5, del: 5, ins: 'HELLO' }, ctx('a'));
    REDUCERS.notes.apply(state, { action: 'splice', base: 2, pos: 16, del: 1, ins: '?' }, ctx('b'));
    assert.equal(state.text, 'Say: HELLO world?');
    assert.deepEqual(transformSplice({ pos: 5, del: 2, ins: '', tie: 'x' }, { pos: 0, del: 0, ins: 'abc', tie: 'y' }), { pos: 8, del: 2, ins: '', tie: 'x' });
});

test('recurring meetings compute their next occurrence', () => {
    const start = new Date('2026-01-05T15:00:00Z').getTime();
    const next = nextOccurrence({ startsAt: start, durationMin: 30, recurrence: 'weekly' }, new Date('2026-01-20T00:00:00Z').getTime());
    assert.equal(new Date(next).toISOString(), '2026-01-26T15:00:00.000Z');
});

test('ICE servers come only from environment variables', () => {
    assert.deepEqual(iceConfigFromEnv({}).forParticipant('p').iceServers, []);
    const config = iceConfigFromEnv({ MEET_STUN_URLS: 'stun:stun.example.test:3478, http://bad', MEET_TURN_URLS: 'turns:turn.example.test:5349', MEET_TURN_SECRET: 's', MEET_ICE_TRANSPORT: 'relay' }).forParticipant('abc', 1_000_000);
    assert.deepEqual(config.iceServers[0].urls, ['stun:stun.example.test:3478']);
    assert.match(config.iceServers[1].username, /^\d+:abc$/);
    assert.equal(config.iceTransportPolicy, 'relay');
});
