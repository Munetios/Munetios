'use strict';
/*
 * Munetios Meet activities. The server holds the authoritative state of every activity and applies
 * each change in order, so everyone sees the same result. Reducers are pure: they validate an
 * operation, change the state, and say what to broadcast.
 *
 *   create(params, ctx)      → state, or throws ActivityError
 *   apply(state, op, ctx)    → { delta } (sent as-is to everyone) or { full: true } (everyone gets view())
 *   view(state, ctx)         → what one viewer sees (own votes, anonymous polls, hidden questions)
 *
 * ctx = { actor: { pid, name, moderator }, viewer, now, random(n), candidates(), attachment(id) }
 */
const { randomInt } = require('node:crypto');
const createWordGameReducer = require('./word-games');

class ActivityError extends Error {
    constructor(code) { super(code); this.code = code; }
}
const fail = code => { throw new ActivityError(code); };

const DRAW_TOOLS = ['pen', 'highlighter', 'marker', 'line', 'arrow', 'rect', 'ellipse', 'text', 'spray'];
const COLOR = /^#[0-9a-f]{6}$/i;
const ID = /^[A-Za-z0-9_-]{6,32}$/;

const text = (value, max, { required = true, multiline = false } = {}) => {
    if (typeof value !== 'string') { if (required) fail('invalidRequest'); return ''; }
    let clean = value.replace(multiline ? /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g : /[\u0000-\u001f\u007f]/g, '');
    if (!multiline) clean = clean.replace(/\s+/g, ' ');
    clean = clean.trim();
    if (required && !clean) fail('invalidRequest');
    if ([...clean].length > max) fail('tooLong');
    return clean;
};
const int = (value, min, max) => {
    const n = Number(value);
    if (!Number.isInteger(n) || n < min || n > max) fail('invalidRequest');
    return n;
};
const newId = () => randomInt(2 ** 47).toString(36) + randomInt(2 ** 47).toString(36);
const requireModerator = (ctx, state) => {
    if (!ctx.actor.moderator && ctx.actor.pid !== state.startedBy) fail('notAllowed');
};
const canEdit = (ctx, state) => state.editors === 'everyone' || ctx.actor.moderator || ctx.actor.pid === state.startedBy;

/* ------------------------------------------------------------------ drawing (whiteboard and drawing) */
function validStroke(input, ctx) {
    if (!input || typeof input !== 'object') fail('invalidRequest');
    const tool = DRAW_TOOLS.includes(input.tool) ? input.tool : fail('invalidRequest');
    const color = typeof input.color === 'string' && COLOR.test(input.color) ? input.color.toLowerCase() : fail('invalidRequest');
    const width = Number(input.width);
    if (!Number.isFinite(width) || width < 0.5 || width > 80) fail('invalidRequest');
    const points = Array.isArray(input.points) ? input.points : fail('invalidRequest');
    if (points.length < 2 || points.length % 2) fail('invalidRequest');
    const clean = points.map(value => {
        const n = Number(value);
        if (!Number.isFinite(n) || n < -0.5 || n > 1.5) fail('invalidRequest');
        return Math.round(n * 10000) / 10000;
    });
    return {
        id: typeof input.id === 'string' && ID.test(input.id) ? input.id : newId(),
        by: ctx.actor.pid, tool, color, width: Math.round(width * 10) / 10, points: clean,
        text: tool === 'text' ? text(input.text, 500) : undefined,
        opacity: tool === 'highlighter' ? 0.35 : 1,
    };
}
const drawing = background => ({
    create(params) {
        const bg = typeof params?.background === 'string' && COLOR.test(params.background) ? params.background.toLowerCase() : background;
        return { strokes: [], background: bg, editors: params?.editors === 'moderators' ? 'moderators' : 'everyone' };
    },
    apply(state, op, ctx) {
        switch (op.action) {
            case 'add': {
                if (!canEdit(ctx, state)) fail('notAllowed');
                const stroke = validStroke(op.stroke, ctx);
                if (state.strokes.some(s => s.id === stroke.id)) fail('conflict');
                state.strokes.push(stroke);
                return { delta: { action: 'add', stroke } };
            }
            case 'remove': {
                const index = state.strokes.findIndex(s => s.id === op.id);
                if (index < 0) fail('notFound');
                if (state.strokes[index].by !== ctx.actor.pid && !ctx.actor.moderator && ctx.actor.pid !== state.startedBy) fail('notAllowed');
                state.strokes.splice(index, 1);
                return { delta: { action: 'remove', id: op.id } };
            }
            case 'undo': {
                for (let i = state.strokes.length - 1; i >= 0; i--) {
                    if (state.strokes[i].by === ctx.actor.pid) {
                        const [stroke] = state.strokes.splice(i, 1);
                        return { delta: { action: 'remove', id: stroke.id } };
                    }
                }
                fail('notFound');
                break;
            }
            case 'clear':
                requireModerator(ctx, state);
                state.strokes = [];
                return { delta: { action: 'clear' } };
            case 'background':
                requireModerator(ctx, state);
                if (typeof op.color !== 'string' || !COLOR.test(op.color)) fail('invalidRequest');
                state.background = op.color.toLowerCase();
                return { delta: { action: 'background', color: state.background } };
            default:
                fail('invalidRequest');
        }
        return null;
    },
    view(state) { return { strokes: state.strokes, background: state.background, editors: state.editors }; },
});

/* ------------------------------------------------------------------ polls */
const poll = {
    create(params) {
        const question = text(params?.question, 300);
        const options = Array.isArray(params?.options) ? params.options.map(o => text(o, 200)).filter(Boolean) : [];
        if (options.length < 2) fail('invalidRequest');
        return { question, options, multiple: Boolean(params.multiple), anonymous: params.anonymous !== false, votes: options.map(() => []), closed: false, showResults: params.showResults !== false };
    },
    apply(state, op, ctx) {
        switch (op.action) {
            case 'vote': {
                if (state.closed) fail('closed');
                const choices = Array.isArray(op.choices) ? [...new Set(op.choices.map(c => int(c, 0, state.options.length - 1)))] : fail('invalidRequest');
                if (!choices.length || (!state.multiple && choices.length > 1)) fail('invalidRequest');
                state.votes = state.votes.map((voters, index) => voters.filter(v => v.pid !== ctx.actor.pid).concat(choices.includes(index) ? [{ pid: ctx.actor.pid, name: ctx.actor.name }] : []));
                return { full: true };
            }
            case 'retract':
                state.votes = state.votes.map(voters => voters.filter(v => v.pid !== ctx.actor.pid));
                return { full: true };
            case 'close': requireModerator(ctx, state); state.closed = true; state.showResults = true; return { full: true };
            case 'reopen': requireModerator(ctx, state); state.closed = false; return { full: true };
            case 'results': requireModerator(ctx, state); state.showResults = Boolean(op.show); return { full: true };
            default: fail('invalidRequest');
        }
        return null;
    },
    view(state, ctx) {
        const moderator = ctx.viewer?.moderator || ctx.viewer?.pid === state.startedBy;
        const reveal = state.showResults || moderator || state.ended;
        return {
            question: state.question, options: state.options, multiple: state.multiple, anonymous: state.anonymous, closed: state.closed, showResults: state.showResults,
            counts: reveal ? state.votes.map(v => v.length) : null,
            total: new Set(state.votes.flat().map(v => v.pid)).size,
            mine: state.votes.map((voters, index) => (voters.some(v => v.pid === ctx.viewer?.pid) ? index : -1)).filter(i => i >= 0),
            voters: !state.anonymous && reveal ? state.votes.map(v => v.map(x => x.name)) : null,
        };
    },
};

/* ------------------------------------------------------------------ questions and answers */
const qa = {
    create(params) { return { questions: [], allowAnonymous: params?.allowAnonymous !== false, moderated: Boolean(params?.moderated) }; },
    apply(state, op, ctx) {
        const find = () => state.questions.find(q => q.id === op.id) || fail('notFound');
        switch (op.action) {
            case 'ask': {
                const anonymous = Boolean(op.anonymous) && state.allowAnonymous;
                state.questions.push({ id: newId(), text: text(op.text, 1000, { multiline: true }), by: ctx.actor.pid, name: anonymous ? null : ctx.actor.name, at: ctx.now, votes: [], answered: false, answer: '', hidden: state.moderated && !ctx.actor.moderator, approved: !state.moderated || ctx.actor.moderator });
                return { full: true };
            }
            case 'upvote': { const q = find(); if (!q.votes.includes(ctx.actor.pid)) q.votes.push(ctx.actor.pid); return { full: true }; }
            case 'unvote': { const q = find(); q.votes = q.votes.filter(v => v !== ctx.actor.pid); return { full: true }; }
            case 'answer': { requireModerator(ctx, state); const q = find(); q.answered = op.answered !== false; q.answer = text(op.answer ?? '', 2000, { required: false, multiline: true }); return { full: true }; }
            case 'approve': { requireModerator(ctx, state); const q = find(); q.hidden = false; q.approved = true; return { full: true }; }
            case 'hide': { requireModerator(ctx, state); const q = find(); q.hidden = op.hidden !== false; return { full: true }; }
            case 'remove': {
                const q = find();
                if (q.by !== ctx.actor.pid && !ctx.actor.moderator && ctx.actor.pid !== state.startedBy) fail('notAllowed');
                state.questions = state.questions.filter(x => x !== q);
                return { full: true };
            }
            default: fail('invalidRequest');
        }
        return null;
    },
    view(state, ctx) {
        const moderator = ctx.viewer?.moderator || ctx.viewer?.pid === state.startedBy;
        return {
            allowAnonymous: state.allowAnonymous, moderated: state.moderated,
            questions: state.questions.filter(q => moderator || !q.hidden || q.by === ctx.viewer?.pid).map(q => ({
                id: q.id, text: q.text, name: q.name, mine: q.by === ctx.viewer?.pid, at: q.at, votes: q.votes.length,
                voted: q.votes.includes(ctx.viewer?.pid), answered: q.answered, answer: q.answer, hidden: q.hidden, approved: q.approved,
            })),
        };
    },
};

/* ------------------------------------------------------------------ collaborative notes (operational transform on splices) */
const NOTES_MAX = 200000;
const HISTORY_WINDOW = 500;
function transformSplice(op, applied) {
    const insLen = applied.ins.length;
    const aEnd = applied.pos + applied.del;
    if (aEnd <= op.pos && !(applied.del === 0 && applied.pos === op.pos && op.del > 0)) {
        if (applied.pos === op.pos && applied.del === 0 && op.del === 0 && op.tie < applied.tie) return op;
        return { ...op, pos: op.pos - applied.del + insLen };
    }
    if (applied.pos >= op.pos + op.del) return op;
    // Overlapping deletions: drop what was already deleted and keep text the other edit inserted.
    const start = Math.min(op.pos, applied.pos);
    const opEnd = op.pos + op.del;
    const before = Math.max(0, applied.pos - op.pos);
    const after = Math.max(0, opEnd - aEnd);
    return { ...op, pos: op.pos < applied.pos ? op.pos : start + insLen, del: before + after };
}
const notes = {
    create(params) {
        const initial = typeof params?.text === 'string' ? params.text.slice(0, NOTES_MAX) : '';
        return { text: initial, version: 0, history: [], editors: params?.editors === 'moderators' ? 'moderators' : 'everyone', title: text(params?.title ?? '', 200, { required: false }) };
    },
    apply(state, op, ctx) {
        if (op.action === 'title') {
            if (!canEdit(ctx, state)) fail('notAllowed');
            state.title = text(op.title ?? '', 200, { required: false });
            return { delta: { action: 'title', title: state.title } };
        }
        if (op.action !== 'splice') fail('invalidRequest');
        if (!canEdit(ctx, state)) fail('notAllowed');
        const base = int(op.base, 0, Number.MAX_SAFE_INTEGER);
        if (base > state.version) fail('invalidRequest');
        if (state.version - base > state.history.length) fail('resync');
        let splice = { pos: int(op.pos, 0, NOTES_MAX), del: int(op.del, 0, NOTES_MAX), ins: typeof op.ins === 'string' ? op.ins : fail('invalidRequest'), tie: ctx.actor.pid };
        for (const applied of state.history.slice(state.history.length - (state.version - base))) splice = transformSplice(splice, applied);
        splice.pos = Math.min(splice.pos, state.text.length);
        splice.del = Math.min(splice.del, state.text.length - splice.pos);
        const next = state.text.slice(0, splice.pos) + splice.ins + state.text.slice(splice.pos + splice.del);
        if (next.length > NOTES_MAX) fail('tooLong');
        state.text = next;
        state.version++;
        state.history.push(splice);
        if (state.history.length > HISTORY_WINDOW) state.history.splice(0, state.history.length - HISTORY_WINDOW);
        return { delta: { action: 'splice', version: state.version, pos: splice.pos, del: splice.del, ins: splice.ins, by: ctx.actor.pid, client: typeof op.client === 'string' ? op.client.slice(0, 40) : undefined } };
    },
    view(state) { return { text: state.text, version: state.version, editors: state.editors, title: state.title }; },
};

/* ------------------------------------------------------------------ timer and stopwatch */
const timer = {
    create(params) {
        const durationMs = int(params?.durationMs ?? 300000, 1000, 24 * 3600 * 1000);
        return { durationMs, remainingMs: durationMs, endsAt: null, running: false };
    },
    apply(state, op, ctx) {
        requireModerator(ctx, state);
        const now = ctx.now;
        const remaining = () => (state.running ? Math.max(0, state.endsAt - now) : state.remainingMs);
        switch (op.action) {
            case 'start': case 'resume': if (!state.running) { state.endsAt = now + remaining(); state.running = true; } break;
            case 'pause': if (state.running) { state.remainingMs = remaining(); state.running = false; state.endsAt = null; } break;
            case 'reset': state.running = false; state.endsAt = null; state.remainingMs = state.durationMs; break;
            case 'set': state.durationMs = int(op.durationMs, 1000, 24 * 3600 * 1000); state.remainingMs = state.durationMs; state.running = false; state.endsAt = null; break;
            case 'add': { const extra = int(op.ms, -3600000, 3600000); if (state.running) state.endsAt = Math.max(now, state.endsAt + extra); else state.remainingMs = Math.max(0, state.remainingMs + extra); break; }
            default: fail('invalidRequest');
        }
        return { full: true };
    },
    view(state, ctx) { return { durationMs: state.durationMs, remainingMs: state.running ? Math.max(0, state.endsAt - ctx.now) : state.remainingMs, endsAt: state.endsAt, running: state.running, serverNow: ctx.now }; },
};
const stopwatch = {
    create() { return { elapsedMs: 0, startedAt: null, running: false, laps: [] }; },
    apply(state, op, ctx) {
        requireModerator(ctx, state);
        const now = ctx.now;
        const elapsed = () => state.elapsedMs + (state.running ? now - state.startedAt : 0);
        switch (op.action) {
            case 'start': if (!state.running) { state.startedAt = now; state.running = true; } break;
            case 'pause': if (state.running) { state.elapsedMs = elapsed(); state.running = false; state.startedAt = null; } break;
            case 'reset': state.elapsedMs = 0; state.running = false; state.startedAt = null; state.laps = []; break;
            case 'lap': state.laps.push(elapsed()); break;
            default: fail('invalidRequest');
        }
        return { full: true };
    },
    view(state, ctx) { return { elapsedMs: state.elapsedMs + (state.running ? ctx.now - state.startedAt : 0), startedAt: state.startedAt, running: state.running, laps: state.laps, serverNow: ctx.now }; },
};

/* ------------------------------------------------------------------ random participant picker */
const picker = {
    create(params) { return { picks: [], excludePicked: params?.excludePicked !== false, pool: params?.pool === 'activity' ? 'activity' : 'meeting' }; },
    apply(state, op, ctx) {
        requireModerator(ctx, state);
        if (op.action === 'reset') { state.picks = []; return { full: true }; }
        if (op.action === 'options') { state.excludePicked = Boolean(op.excludePicked); state.pool = op.pool === 'activity' ? 'activity' : 'meeting'; return { full: true }; }
        if (op.action !== 'pick') fail('invalidRequest');
        let pool = ctx.candidates(state.pool);
        if (state.excludePicked) pool = pool.filter(p => !state.picks.some(x => x.pid === p.pid));
        if (!pool.length) fail('empty');
        const chosen = pool[ctx.random(pool.length)];
        state.picks.push({ pid: chosen.pid, name: chosen.name, at: ctx.now });
        return { full: true };
    },
    view(state) { return { picks: state.picks, excludePicked: state.excludePicked, pool: state.pool }; },
};

/* ------------------------------------------------------------------ shared presentation (images shared in the meeting) */
const presentation = {
    create(params, ctx) {
        const state = { slides: [], index: 0, title: text(params?.title ?? '', 200, { required: false }) };
        for (const id of Array.isArray(params?.slides) ? params.slides : []) state.slides.push(slideFor(id, ctx));
        return state;
    },
    apply(state, op, ctx) {
        requireModerator(ctx, state);
        switch (op.action) {
            case 'add': state.slides.push(slideFor(op.attachmentId, ctx)); break;
            case 'remove': { const index = int(op.index, 0, state.slides.length - 1); state.slides.splice(index, 1); state.index = Math.min(state.index, Math.max(0, state.slides.length - 1)); break; }
            case 'move': { const from = int(op.from, 0, state.slides.length - 1), to = int(op.to, 0, state.slides.length - 1); const [slide] = state.slides.splice(from, 1); state.slides.splice(to, 0, slide); break; }
            case 'goto': state.index = int(op.index, 0, Math.max(0, state.slides.length - 1)); break;
            default: fail('invalidRequest');
        }
        return { full: true };
    },
    view(state) { return { slides: state.slides, index: state.index, title: state.title }; },
};
function slideFor(id, ctx) {
    const attachment = typeof id === 'string' ? ctx.attachment(id) : null;
    if (!attachment || !attachment.type.startsWith('image/')) fail('invalidRequest');
    return { attachmentId: attachment.id, name: attachment.name, type: attachment.type };
}

/* ------------------------------------------------------------------ meeting agenda */
const agenda = {
    create(params) {
        const items = (Array.isArray(params?.items) ? params.items : []).map(item => ({ id: newId(), text: text(item?.text ?? item, 300), minutes: Number.isInteger(item?.minutes) ? Math.max(0, Math.min(600, item.minutes)) : 0, done: false }));
        return { items, current: items[0]?.id || null, editors: params?.editors === 'everyone' ? 'everyone' : 'moderators' };
    },
    apply(state, op, ctx) {
        if (!canEdit(ctx, state)) fail('notAllowed');
        const find = () => state.items.find(i => i.id === op.id) || fail('notFound');
        switch (op.action) {
            case 'add': { const item = { id: newId(), text: text(op.text, 300), minutes: op.minutes === undefined ? 0 : int(op.minutes, 0, 600), done: false }; state.items.push(item); state.current ||= item.id; break; }
            case 'edit': { const item = find(); if (op.text !== undefined) item.text = text(op.text, 300); if (op.minutes !== undefined) item.minutes = int(op.minutes, 0, 600); break; }
            case 'toggle': { const item = find(); item.done = !item.done; break; }
            case 'remove': { const item = find(); state.items = state.items.filter(i => i !== item); if (state.current === item.id) state.current = state.items.find(i => !i.done)?.id || null; break; }
            case 'move': { const item = find(); const to = int(op.to, 0, state.items.length - 1); state.items.splice(state.items.indexOf(item), 1); state.items.splice(to, 0, item); break; }
            case 'current': state.current = find().id; break;
            default: fail('invalidRequest');
        }
        return { full: true };
    },
    view(state) { return { items: state.items, current: state.current, editors: state.editors }; },
};

/* ------------------------------------------------------------------ brainstorming board */
const NOTE_COLORS = ['purple', 'pink', 'blue', 'green', 'yellow', 'orange'];
const brainstorm = {
    create(params) { return { prompt: text(params?.prompt ?? '', 300, { required: false }), notes: [], anonymous: Boolean(params?.anonymous) }; },
    apply(state, op, ctx) {
        const find = () => state.notes.find(n => n.id === op.id) || fail('notFound');
        switch (op.action) {
            case 'add': state.notes.push({ id: newId(), text: text(op.text, 500, { multiline: true }), color: NOTE_COLORS.includes(op.color) ? op.color : 'purple', by: ctx.actor.pid, name: state.anonymous ? null : ctx.actor.name, votes: [], at: ctx.now }); break;
            case 'edit': { const n = find(); if (n.by !== ctx.actor.pid) fail('notAllowed'); n.text = text(op.text, 500, { multiline: true }); if (NOTE_COLORS.includes(op.color)) n.color = op.color; break; }
            case 'remove': { const n = find(); if (n.by !== ctx.actor.pid && !ctx.actor.moderator && ctx.actor.pid !== state.startedBy) fail('notAllowed'); state.notes = state.notes.filter(x => x !== n); break; }
            case 'vote': { const n = find(); if (!n.votes.includes(ctx.actor.pid)) n.votes.push(ctx.actor.pid); break; }
            case 'unvote': { const n = find(); n.votes = n.votes.filter(v => v !== ctx.actor.pid); break; }
            case 'prompt': requireModerator(ctx, state); state.prompt = text(op.prompt ?? '', 300, { required: false }); break;
            default: fail('invalidRequest');
        }
        return { full: true };
    },
    view(state, ctx) {
        return { prompt: state.prompt, anonymous: state.anonymous, notes: state.notes.map(n => ({ id: n.id, text: n.text, color: n.color, name: n.name, mine: n.by === ctx.viewer?.pid, votes: n.votes.length, voted: n.votes.includes(ctx.viewer?.pid), at: n.at })) };
    },
};

/* ------------------------------------------------------------------ breakout rooms (the router creates the rooms) */
const breakout = {
    create(params) {
        const count = int(params?.rooms ?? 2, 1, 1000);
        return { rooms: Array.from({ length: count }, (_, i) => ({ id: newId(), name: text(params?.names?.[i] ?? '', 80, { required: false }), code: null, members: [] })), status: 'draft', endsAt: null, allowChoose: Boolean(params?.allowChoose) };
    },
    apply(state, op, ctx) {
        requireModerator(ctx, state);
        if (state.status === 'closed') fail('closed');
        switch (op.action) {
            case 'assign': {
                const pid = typeof op.pid === 'string' ? op.pid : fail('invalidRequest');
                for (const room of state.rooms) room.members = room.members.filter(m => m !== pid);
                if (op.roomId) (state.rooms.find(r => r.id === op.roomId) || fail('notFound')).members.push(pid);
                break;
            }
            case 'shuffle': {
                const people = ctx.candidates('meeting').filter(p => !p.moderator).map(p => p.pid);
                for (let i = people.length - 1; i > 0; i--) { const j = ctx.random(i + 1); [people[i], people[j]] = [people[j], people[i]]; }
                state.rooms.forEach(room => { room.members = []; });
                people.forEach((pid, i) => state.rooms[i % state.rooms.length].members.push(pid));
                break;
            }
            case 'addRoom': state.rooms.push({ id: newId(), name: text(op.name ?? '', 80, { required: false }), code: null, members: [] }); break;
            case 'rename': { const room = state.rooms.find(r => r.id === op.roomId) || fail('notFound'); room.name = text(op.name ?? '', 80, { required: false }); break; }
            case 'removeRoom': { if (state.status !== 'draft') fail('notAllowed'); state.rooms = state.rooms.filter(r => r.id !== op.roomId); break; }
            case 'duration': state.endsAt = op.minutes ? ctx.now + int(op.minutes, 1, 600) * 60000 : null; break;
            default: fail('invalidRequest');
        }
        return { full: true };
    },
    view(state, ctx) {
        return {
            status: state.status, endsAt: state.endsAt, allowChoose: state.allowChoose,
            rooms: state.rooms.map(r => ({ id: r.id, name: r.name, code: state.status === 'open' && (ctx.viewer?.moderator || r.members.includes(ctx.viewer?.pid) || state.allowChoose) ? r.code : null, members: r.members })),
            myRoom: state.rooms.find(r => r.members.includes(ctx.viewer?.pid))?.id || null,
        };
    },
};

const REDUCERS = {
    whiteboard: drawing('#ffffff'), drawing: drawing('#1b0b3a'), poll, qa, notes, breakout, timer, stopwatch, picker, presentation, agenda, brainstorm,
    wordhunt: createWordGameReducer('wordhunt', fail),
    anagrams: createWordGameReducer('anagrams', fail),
};
const TYPES = Object.keys(REDUCERS);

const defaultRandom = n => randomInt(n);

module.exports = { TYPES, REDUCERS, ActivityError, transformSplice, defaultRandom, newId };
