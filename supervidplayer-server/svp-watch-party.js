'use strict';
// Watch parties: people watch the same video together, in sync, with a chat.
//
// Someone starts a party on the watch page and shares its link (…/watch?v=ID&party=CODE). Anyone who can watch the
// video can join, signed in or not, under the name they choose. Play, pause, seek and speed are shared: the host
// always controls them, and everyone else too unless the host turns that off. The host can also move the party to
// another video, remove people and end the party.
//
// Parties are kept in the SuperVidPlayer store, so they survive a server restart and work with any number of server
// instances:
//   watch-party          id = code             the party: video state, host, settings, members (token hashes only)
//   watch-party-event    id = code:seq         every change, numbered in order (parent = code)
//   watch-party-message  id = code:seq         the chat (parent = code)
// Each change and the events it produces are written in one transaction (store.change locks the party row), so every
// instance sees the same order. An instance keeps its own members' Server-Sent Events streams (GET /parties/events),
// reads new events from the store (right away for its own changes, every half second for other instances') and
// delivers them. Members act with POST /parties/action and a member token. A party ends 10 minutes after the last
// person goes offline.
const { randomBytes, randomUUID, timingSafeEqual, createHash } = require('node:crypto');

const IDLE_MS = 10 * 60 * 1000;
const HEARTBEAT_MS = 25000;
// A member counts as online while one of their streams has checked in recently (each instance refreshes it on the heartbeat)
const ONLINE_MS = 60000;
const POLL_MS = 500;
const SWEEP_MS = 30000;
// An ended party stays readable for a while, so every instance's members get the "ended" event before it's removed
const ENDED_KEEP_MS = 2 * 60 * 1000;
// Events are only needed until every instance has delivered them (within a poll or two); older ones are removed as new ones arrive
const EVENT_KEEP = 200;
const REACTIONS = ['❤️', '😂', '😮', '👏', '🔥', '😢'];
// Everyone with the link has to be able to watch: parties are for public and unlisted videos
const shareable = video => ['public', 'unlisted'].includes(video.visibility) && !(video.kind === 'live' && ['live', 'starting'].includes(video.status));

const newCode = () => randomBytes(8).toString('base64url').replace(/[-_]/g, '').slice(0, 10).padEnd(10, 'x');
const newToken = () => randomBytes(24).toString('hex');
const hash = value => createHash('sha256').update(String(value || '')).digest('hex');
// The store only keeps a hash of each member token
const tokenMatches = (stored, given) => { const x = Buffer.from(String(stored || '')), y = Buffer.from(hash(given)); return x.length === y.length && timingSafeEqual(x, y); };
const seqId = (code, seq) => code + ':' + String(seq).padStart(12, '0');

const isOnline = (member, now = Date.now()) => Boolean(member.seenAt) && now - member.seenAt < ONLINE_MS;
const present = party => Object.values(party.members || {}).filter(member => !member.left);
const canControl = (party, memberId) => memberId === party.hostId || party.everyoneControls;
const you = (party, memberId) => ({ id: memberId, host: memberId === party.hostId, canControl: canControl(party, memberId) });

function publicState(party) {
  return { ...party.state, serverNow: Date.now() };
}
function publicMembers(party) {
  const now = Date.now();
  return present(party).sort((a, b) => a.joinedAt - b.joinedAt).map(member => ({ id: member.id, name: member.name, host: member.id === party.hostId, online: isOnline(member, now), signedIn: Boolean(member.accountId) }));
}
const membersEvent = party => ({ members: publicMembers(party), hostId: party.hostId, everyoneControls: party.everyoneControls });
function snapshot(party, member, messages) {
  return {
    code: party.code, videoId: party.state.videoId, hostId: party.hostId, everyoneControls: party.everyoneControls,
    you: member ? you(party, member.id) : null,
    state: publicState(party), members: publicMembers(party), messages, startedAt: party.createdAt,
  };
}

// The longest-present remaining member becomes host (someone online first)
function passHost(party) {
  const now = Date.now();
  const next = present(party).filter(member => member.id !== party.hostId).sort((a, b) => isOnline(b, now) - isOnline(a, now) || a.joinedAt - b.joinedAt)[0];
  if (next) party.hostId = next.id;
  return next;
}
function endParty(party, emit, reason) {
  party.ended = true;
  party.endedAt = Date.now();
  emit('ended', { reason });
}

function send(response, event, data) {
  try { response.write('event: ' + event + '\ndata: ' + JSON.stringify(data) + '\n\n'); } catch { /* closed */ }
}
const close = response => { try { response.end(); } catch { /* closed */ } };

function installWatchParty(router, { store, route, access, failure, text }) {
  const nameOf = value => text(value, 40).replace(/\s+/g, ' ') || null;
  const codeOf = values => text(values.code, 20);

  async function load(code) {
    const party = code ? await store.get('watch-party', code) : null;
    if (!party || party.ended) throw failure('party_not_found', 404);
    return party;
  }
  function memberOf(party, values) {
    const member = party.members[text(values.member, 64)];
    if (!member || member.left || !tokenMatches(member.tokenHash, values.token)) throw failure('party_member_unknown', 403);
    return member;
  }

  // ---------------------------------------------------------------- changes
  // One change at a time per party on this instance; across instances the row lock in store.change orders them
  const queues = new Map();
  function serial(code, work) {
    const previous = queues.get(code) || Promise.resolve();
    const run = previous.catch(() => {}).then(work);
    const tail = run.catch(() => {});
    queues.set(code, tail);
    tail.then(() => { if (queues.get(code) === tail) queues.delete(code); });
    return run;
  }
  // work(party, emit) changes the party and emits events; both are saved together. Returns the saved party.
  async function update(code, work, { allowEnded = false } = {}) {
    const saved = await serial(code, async () => {
      let events = [];
      try {
        return await store.change('watch-party', code, async (party, connection) => {
          events = [];
          if (party.ended && !allowEnded) throw failure('party_not_found', 404);
          await work(party, (event, data, to = null) => events.push({ event, data, to }));
          for (const item of events) {
            party.seq = (Number(party.seq) || 0) + 1;
            const at = Date.now();
            await store.put('watch-party-event', { id: seqId(code, party.seq), party: code, seq: party.seq, event: item.event, data: item.data, to: item.to, at }, { owner: '', parent: code }, connection);
            if (item.event === 'message') await store.put('watch-party-message', { ...item.data, id: seqId(code, party.seq), party: code, seq: party.seq }, { owner: '', parent: code }, connection);
            if (party.seq > EVENT_KEEP) await store.remove('watch-party-event', seqId(code, party.seq - EVENT_KEEP), connection);
          }
        });
      } catch (error) {
        if (error.code === 'not_found' || error.message === 'not_found') throw failure('party_not_found', 404);
        throw error;
      }
    });
    wake(code);
    return saved;
  }

  async function listAll(kind, parent) {
    const all = [];
    for (let cursor = '';;) {
      const page = await store.list(kind, { parent, limit: 1000, cursor });
      all.push(...page);
      if (page.length < 1000) return all;
      cursor = String(page.at(-1).id);
    }
  }
  const chat = async (code, upTo) => (await listAll('watch-party-message', code)).filter(item => item.seq <= upTo).sort((a, b) => a.seq - b.seq)
    .map(({ id, memberId, name, text: content, at }) => ({ id, memberId, name, text: content, at }));

  // ---------------------------------------------------------------- delivery to this instance's streams
  // code -> { streams: Set<{ res, memberId, startSeq }>, lastSeq, timer, running, again }
  const channels = new Map();
  function channel(code, seq) {
    let entry = channels.get(code);
    if (!entry) {
      entry = { streams: new Set(), lastSeq: seq, timer: null, running: false, again: false };
      entry.timer = setInterval(() => void poll(code), POLL_MS);
      entry.timer.unref?.();
      channels.set(code, entry);
    }
    return entry;
  }
  function dropChannel(code) {
    const entry = channels.get(code);
    if (!entry || entry.streams.size || entry.running) return;
    clearInterval(entry.timer);
    channels.delete(code);
  }
  const wake = code => { if (channels.has(code)) void poll(code); };

  // Events after `after`, oldest first (event ids sort by sequence; the store lists newest first)
  async function eventsAfter(code, after, upTo) {
    const found = [];
    for (let cursor = seqId(code, upTo + 1);;) {
      const page = await store.list('watch-party-event', { parent: code, limit: 100, cursor });
      found.push(...page.filter(item => item.seq > after && item.seq <= upTo));
      if (page.length < 100 || page.every(item => item.seq <= after)) break;
      cursor = String(page.at(-1).id);
    }
    return found.sort((a, b) => a.seq - b.seq);
  }
  async function poll(code) {
    const entry = channels.get(code);
    if (!entry) return;
    if (entry.running) { entry.again = true; return; }
    entry.running = true;
    try {
      do {
        entry.again = false;
        const party = await store.get('watch-party', code);
        if (!party) {
          for (const stream of entry.streams) { send(stream.res, 'ended', { reason: 'gone' }); close(stream.res); }
          entry.streams.clear();
          break;
        }
        const seq = Number(party.seq) || 0;
        if (seq <= entry.lastSeq) continue;
        for (const item of await eventsAfter(code, entry.lastSeq, seq)) deliver(entry, item);
        entry.lastSeq = seq;
      } while (entry.again);
    } catch (error) {
      console.error('SuperVidPlayer watch party update failed:', error.message);
    } finally {
      entry.running = false;
      dropChannel(code);
    }
  }
  function deliver(entry, item) {
    for (const stream of [...entry.streams]) {
      if (item.seq <= stream.startSeq || (item.to && item.to !== stream.memberId)) continue;
      // The member's own leave closes their streams without a message
      if (item.event === 'leave') { entry.streams.delete(stream); close(stream.res); continue; }
      let data = item.data;
      if (item.event === 'members') data = { ...data, you: you(data, stream.memberId) };
      else if (data && typeof data === 'object' && 'serverNow' in data) data = { ...data, serverNow: Date.now() };
      send(stream.res, item.event, data);
      if (item.event === 'removed' || item.event === 'ended') { entry.streams.delete(stream); close(stream.res); }
    }
  }

  // ---------------------------------------------------------------- idle parties and cleanup (any instance may do it)
  async function sweep() {
    const now = Date.now();
    for (const party of await listAll('watch-party')) {
      try {
        if (party.ended) {
          if (now - (party.endedAt || 0) < ENDED_KEEP_MS) continue;
          for (const kind of ['watch-party-event', 'watch-party-message']) for (const item of await listAll(kind, party.code)) await store.remove(kind, item.id);
          await store.remove('watch-party', party.code);
          continue;
        }
        if (present(party).some(member => isOnline(member, now))) continue;
        if (now - (party.activeAt || Date.parse(party.createdAt) || 0) < IDLE_MS) continue;
        await update(party.code, (current, emit) => {
          if (present(current).some(member => isOnline(member))) return;
          endParty(current, emit, 'idle');
        });
      } catch (error) {
        if (error.status !== 404) console.error('SuperVidPlayer watch party cleanup failed:', error.message);
      }
    }
  }
  const sweeper = setInterval(() => void sweep().catch(error => console.error('SuperVidPlayer watch party cleanup failed:', error.message)), SWEEP_MS);
  sweeper.unref?.();

  function addMember(party, req, name) {
    const token = newToken();
    const member = { id: randomUUID(), tokenHash: hash(token), name, accountId: req.svpAccount || null, joinedAt: Date.now(), seenAt: 0, left: false };
    party.members[member.id] = member;
    return { member, token };
  }

  // ---------------------------------------------------------------- routes
  // Start a party for a video you can watch
  router.post('/parties', route(async (req, res) => {
    const body = req.body || {};
    const video = await access('video', text(body.videoId, 160), req);
    if (!shareable(video)) throw failure('party_video', 409);
    const now = Date.now();
    const party = {
      code: newCode(), createdAt: new Date(now).toISOString(), activeAt: now, everyoneControls: body.everyoneControls !== false, members: {}, hostId: null, ended: false, seq: 0,
      state: { videoId: String(video.id), playing: false, position: Math.max(0, Number(body.position) || 0), rate: 1, at: now, by: null },
    };
    const { member, token } = addMember(party, req, nameOf(body.name) || nameOf(req.svpUser?.displayName) || 'Host');
    party.hostId = member.id;
    party.state.by = member.id;
    for (let attempt = 0; ; attempt++) {
      party.id = party.code;
      try { await store.put('watch-party', party, { owner: '', parent: '' }, undefined, true); break; }
      catch (error) { if (error.code !== 'ER_DUP_ENTRY' || attempt > 5) throw error; party.code = newCode(); }
    }
    res.status(201).json({ party: snapshot(party, member, []), member: { id: member.id, token } });
  }));

  // Join with a link: the party's video has to be one you can watch too
  router.post('/parties/join', route(async (req, res) => {
    const body = req.body || {};
    const code = codeOf(body);
    const current = await load(code);
    await access('video', current.state.videoId, req);
    // Coming back (a reload, the watch page opened again, or after a server restart) keeps your place
    const returningId = text(body.member, 64);
    const returning = returningId && current.members[returningId];
    if (returning && !returning.left && tokenMatches(returning.tokenHash, body.token)) {
      const name = nameOf(body.name);
      const party = name && name !== returning.name ? await update(code, (party, emit) => { party.members[returningId].name = name; emit('members', membersEvent(party)); }) : current;
      return res.json({ party: snapshot(party, party.members[returningId], await chat(code, Number(party.seq) || 0)), member: { id: returningId, token: body.token } });
    }
    let joined;
    const party = await update(code, (party, emit) => {
      joined = addMember(party, req, nameOf(body.name) || nameOf(req.svpUser?.displayName) || 'Guest');
      emit('members', membersEvent(party));
    });
    res.json({ party: snapshot(party, party.members[joined.member.id], await chat(code, Number(party.seq) || 0)), member: { id: joined.member.id, token: joined.token } });
  }));

  // Live events for one member
  router.get('/parties/events', route(async (req, res) => {
    const code = codeOf(req.query);
    const member = memberOf(await load(code), req.query);
    const party = await update(code, (party, emit) => {
      const current = party.members[member.id];
      if (!current || current.left) throw failure('party_member_unknown', 403);
      const wasOnline = isOnline(current);
      current.seenAt = party.activeAt = Date.now();
      if (!wasOnline) emit('members', membersEvent(party));
    });
    const seq = Number(party.seq) || 0;
    const messages = await chat(code, seq);
    res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.flushHeaders?.();
    res.write('retry: 3000\n\n');
    send(res, 'snapshot', snapshot(party, party.members[member.id], messages));
    const entry = channel(code, seq);
    const stream = { res, memberId: member.id, startSeq: seq };
    entry.streams.add(stream);
    // Keeps the connection open and the member online
    const beat = setInterval(() => {
      try { res.write(': keep-alive\n\n'); } catch { /* closed */ }
      void update(code, party => { const current = party.members[member.id]; if (current && !current.left) current.seenAt = party.activeAt = Date.now(); }).catch(() => {});
    }, HEARTBEAT_MS);
    beat.unref?.();
    req.on('close', () => {
      clearInterval(beat);
      entry.streams.delete(stream);
      const stillHere = [...entry.streams].some(other => other.memberId === member.id);
      dropChannel(code);
      if (stillHere) return;
      void update(code, (party, emit) => {
        const current = party.members[member.id];
        if (!current || current.left) return;
        current.seenAt = 0;
        emit('members', membersEvent(party));
      }).catch(() => {});
    });
  }));

  router.post('/parties/action', route(async (req, res) => {
    const body = req.body || {};
    const code = codeOf(body);
    const actor = memberOf(await load(code), body);
    // Checks that need the store or the video come before the party is locked
    let nextVideo = null;
    if (body.action === 'video') {
      nextVideo = await access('video', text(body.videoId, 160), req);
      if (!shareable(nextVideo)) throw failure('party_video', 409);
    }
    const party = await update(code, (party, emit) => {
      const member = party.members[actor.id];
      if (!member || member.left) throw failure('party_member_unknown', 403);
      const host = member.id === party.hostId;
      const needHost = () => { if (!host) throw failure('party_host_only', 403); };
      const needControl = () => { if (!canControl(party, member.id)) throw failure('party_no_control', 403); };
      switch (body.action) {
        case 'state': {
          needControl();
          const position = Number(body.position), rate = Number(body.rate);
          party.state = { ...party.state, playing: body.playing === true, position: Number.isFinite(position) && position >= 0 ? position : party.state.position, rate: Number.isFinite(rate) && rate > 0 && rate <= 16 ? rate : party.state.rate, at: Date.now(), by: member.id, reason: text(body.reason, 20) || null };
          emit('state', publicState(party));
          break;
        }
        case 'video': {
          needControl();
          party.state = { videoId: String(nextVideo.id), playing: true, position: 0, rate: 1, at: Date.now(), by: member.id, reason: 'video' };
          emit('video', { ...publicState(party), byName: member.name });
          break;
        }
        case 'message': {
          const content = text(body.text, 500);
          if (!content) throw failure('party_message_empty', 422);
          emit('message', { id: randomUUID(), memberId: member.id, name: member.name, text: content, at: new Date().toISOString() });
          break;
        }
        case 'react': {
          if (!REACTIONS.includes(body.reaction)) throw failure('party_reaction', 422);
          emit('react', { memberId: member.id, name: member.name, reaction: body.reaction });
          break;
        }
        case 'rename': {
          const name = nameOf(body.name);
          if (!name) throw failure('party_name', 422);
          member.name = name;
          emit('members', membersEvent(party));
          break;
        }
        case 'settings': {
          needHost();
          if (typeof body.everyoneControls === 'boolean') party.everyoneControls = body.everyoneControls;
          emit('members', membersEvent(party));
          break;
        }
        case 'host': {
          needHost();
          const next = party.members[text(body.memberId, 64)];
          if (!next || next.left) throw failure('party_member_unknown', 404);
          party.hostId = next.id;
          emit('members', membersEvent(party));
          break;
        }
        case 'remove': {
          needHost();
          const target = party.members[text(body.memberId, 64)];
          if (!target || target.left || target.id === member.id) throw failure('party_member_unknown', 404);
          target.left = true;
          target.seenAt = 0;
          emit('removed', {}, target.id);
          emit('members', membersEvent(party));
          break;
        }
        case 'leave': {
          member.left = true;
          member.seenAt = 0;
          emit('leave', {}, member.id);
          if (host && !passHost(party)) { endParty(party, emit, 'empty'); break; }
          emit('members', membersEvent(party));
          break;
        }
        case 'end': {
          needHost();
          endParty(party, emit, 'host');
          break;
        }
        default: throw failure('invalid_action', 422);
      }
    });
    res.json({ ok: true, state: party.ended ? null : publicState(party) });
  }));

  // Is a party still going? (the link opened later)
  router.get('/parties', route(async (req, res) => {
    const party = await load(codeOf(req.query));
    await access('video', party.state.videoId, req);
    res.set('Cache-Control', 'no-store').json({ code: party.code, videoId: party.state.videoId, members: present(party).length });
  }));

  return { sweep, channels };
}

module.exports = { installWatchParty, REACTIONS, IDLE_MS, ONLINE_MS };
