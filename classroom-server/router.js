'use strict';
/*
 * Munetios Classroom API, mounted at /api/classroom/v1.
 *
 * Accounts: the existing Munetios Accounts session (resolveAccount). Every route needs a signed-in account.
 * Roles per class: teacher (owner), coteacher, student. School administrators (classroom_school_members.role = admin)
 * get read access to their school's classes and can archive them. Permissions are enforced here, never only in the UI.
 * Students only ever receive their own submissions, grades, feedback, and private comments.
 *
 * CSRF: every non-GET request must come from the Munetios origin and use JSON.
 * Rate limits: per account for changes, and a stricter limit for class codes (to stop code guessing).
 */
const express = require('express');
const { expectedBrowserOrigin } = require('../auth/public-hosts');
const { createRateLimit } = require('../auth/rate-limit');
const L = require('./logic');

const ID = /^[A-Za-z0-9_-]{8,64}$/;
const ACCOUNT_ID = /^\d{1,20}$/;
const EXTERNAL_ID = /^[A-Za-z0-9_-]{1,64}$/;
const COLOR = /^#[0-9a-f]{6}$/i;
const BANNERS = ['waves', 'aurora', 'grid', 'peaks', 'bloom', 'orbit', 'paper', 'circuit'];
const EMAIL = /^[^\s@<>()",;:\\[\]]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/;
const DAY = 24 * 60 * 60 * 1000;
const DEFAULT_SETTINGS = Object.freeze({
    studentPosts: 'comments',      // posts | comments | none
    classworkOnStream: 'full',     // full | condensed | hidden
    gradeMethod: 'total',          // total | weighted | none
    showOverall: false,            // students see their overall grade
    missingCountsZero: false,
    notifyStudents: true,          // in-app notifications for new posts
    showJoinCode: true,
    showClassmates: true,          // students see the names of other students
});

function cleanText(value, max, { multiline = false, required = false } = {}) {
    if (value === undefined || value === null) return required ? null : '';
    if (typeof value !== 'string') return null;
    let text = value.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '');
    if (!multiline) text = text.replace(/\s+/g, ' ');
    text = text.trim();
    if ([...text].length > max || (required && !text)) return null;
    return text;
}
const isWebUrl = value => { try { const url = new URL(value); return url.protocol === 'https:' || url.protocol === 'http:'; } catch { return false; } };
const finiteTime = value => (value === null || value === undefined ? null : Number.isFinite(Number(value)) && Number(value) > 0 && Number(value) < 8.64e15 ? Math.round(Number(value)) : undefined);

function mergeSettings(current, patch) {
    const out = { ...DEFAULT_SETTINGS, ...(current || {}) };
    if (!patch) return out;
    if (patch.studentPosts !== undefined) { if (!['posts', 'comments', 'none'].includes(patch.studentPosts)) throw new Error('invalid'); out.studentPosts = patch.studentPosts; }
    if (patch.classworkOnStream !== undefined) { if (!['full', 'condensed', 'hidden'].includes(patch.classworkOnStream)) throw new Error('invalid'); out.classworkOnStream = patch.classworkOnStream; }
    if (patch.gradeMethod !== undefined) { if (!['total', 'weighted', 'none'].includes(patch.gradeMethod)) throw new Error('invalid'); out.gradeMethod = patch.gradeMethod; }
    for (const key of ['showOverall', 'missingCountsZero', 'notifyStudents', 'showJoinCode', 'showClassmates']) {
        if (patch[key] !== undefined) { if (typeof patch[key] !== 'boolean') throw new Error('invalid'); out[key] = patch[key]; }
    }
    return out;
}

function cleanAttachments(list) {
    if (list === undefined || list === null) return [];
    if (!Array.isArray(list)) return null;
    const out = [];
    for (const item of list) {
        if (!item || typeof item !== 'object') return null;
        const name = cleanText(item.name, 300, { required: true });
        if (!name) return null;
        if (item.type === 'link') {
            if (typeof item.url !== 'string' || item.url.length > 2000 || !isWebUrl(item.url)) return null;
            out.push({ type: 'link', url: item.url, name });
        } else if (item.type === 'drive') {
            if (!ID.test(item.itemId || '')) return null;
            const mime = cleanText(item.mime, 200) ?? '';
            const mode = ['view', 'edit', 'copy'].includes(item.mode) ? item.mode : 'view';
            const ownerId = ACCOUNT_ID.test(String(item.ownerId || '')) ? String(item.ownerId) : null;
            out.push({ type: 'drive', itemId: item.itemId, name, mime, mode, ...(ownerId ? { ownerId } : {}), ...(item.copies && typeof item.copies === 'object' ? { copies: cleanCopies(item.copies) } : {}), ...(Array.isArray(item.sharedWith) ? { sharedWith: cleanAccountIds(item.sharedWith) } : {}) });
        } else return null;
    }
    return out;
}
// Students who were given access to a "view" or "edit" document (kept so access can be given to anyone added later).
function cleanAccountIds(ids) {
    return [...new Set(ids.map(String).filter(id => ACCOUNT_ID.test(id)))];
}
// What a student may see of a post's attachments: their own copy only, and not who else has access.
function attachmentsFor(attachments, perms, viewerId) {
    if (perms.seeAllWork) return attachments || [];
    return (attachments || []).map(({ copies, sharedWith, ...item }) => (copies?.[viewerId] ? { ...item, copies: { [viewerId]: copies[viewerId] } } : item));
}
function cleanCopies(copies) {
    const out = {};
    for (const [studentId, itemId] of Object.entries(copies)) if (ACCOUNT_ID.test(studentId) && ID.test(String(itemId))) out[studentId] = String(itemId);
    return out;
}

function cleanRubric(list) {
    if (list === undefined || list === null) return null;
    if (!Array.isArray(list)) return undefined;
    const out = [];
    for (const criterion of list) {
        const title = cleanText(criterion?.title, 200, { required: true });
        const description = cleanText(criterion?.description, 2000, { multiline: true });
        if (!title || description === null || !Array.isArray(criterion.levels) || !criterion.levels.length) return undefined;
        const levels = [];
        for (const level of criterion.levels) {
            const points = Number(level?.points);
            const levelTitle = cleanText(level?.title, 200, { required: true });
            const levelDescription = cleanText(level?.description, 2000, { multiline: true });
            if (!Number.isFinite(points) || points < 0 || points > 10000 || !levelTitle || levelDescription === null) return undefined;
            levels.push({ id: EXTERNAL_ID.test(level.id || '') ? level.id : Math.random().toString(36).slice(2, 10), points, title: levelTitle, description: levelDescription });
        }
        out.push({ id: EXTERNAL_ID.test(criterion.id || '') ? criterion.id : Math.random().toString(36).slice(2, 10), title, description, levels });
    }
    return out.length ? out : null;
}
const rubricMax = rubric => (rubric || []).reduce((sum, criterion) => sum + Math.max(0, ...criterion.levels.map(level => level.points)), 0);

function cleanQuestions(list, kind) {
    if (list === undefined || list === null) return kind === 'quiz' || kind === 'question' ? undefined : null;
    if (!Array.isArray(list) || !list.length) return undefined;
    if (kind === 'question' && list.length !== 1) return undefined;
    const out = [];
    for (const question of list) {
        const type = question?.type;
        if (!['choice', 'checkbox', 'short'].includes(type) || (kind === 'question' && type === 'checkbox')) return undefined;
        const prompt = cleanText(question.prompt, 2000, { multiline: true, required: true });
        const points = question.points === undefined || question.points === null ? 0 : Number(question.points);
        if (!prompt || !Number.isFinite(points) || points < 0 || points > 10000) return undefined;
        const item = { id: EXTERNAL_ID.test(question.id || '') ? question.id : Math.random().toString(36).slice(2, 10), type, prompt, points };
        if (type === 'choice' || type === 'checkbox') {
            if (!Array.isArray(question.choices) || question.choices.length < 2) return undefined;
            item.choices = question.choices.map(choice => cleanText(choice, 500, { required: true }));
            if (item.choices.some(choice => !choice)) return undefined;
            const correct = Array.isArray(question.correct) ? [...new Set(question.correct)] : [];
            if (correct.some(index => !Number.isInteger(index) || index < 0 || index >= item.choices.length)) return undefined;
            if (type === 'choice' && correct.length > 1) return undefined;
            item.correct = correct;
        } else {
            item.accepted = Array.isArray(question.accepted) ? question.accepted.map(text => cleanText(text, 500)).filter(Boolean) : [];
        }
        out.push(item);
    }
    return out;
}

function cleanAnswer(post, answer) {
    if (answer === undefined) return undefined;
    if (answer === null) return null;
    if (!post.questions?.length || typeof answer !== 'object' || Array.isArray(answer)) return false;
    const out = {};
    for (const question of post.questions) {
        const value = answer[question.id];
        if (value === undefined || value === null || value === '') continue;
        if (question.type === 'choice') { if (!Number.isInteger(value) || value < 0 || value >= question.choices.length) return false; out[question.id] = value; }
        else if (question.type === 'checkbox') {
            if (!Array.isArray(value) || value.some(index => !Number.isInteger(index) || index < 0 || index >= question.choices.length)) return false;
            out[question.id] = [...new Set(value)];
        } else {
            const text = cleanText(value, 20000, { multiline: true });
            if (text === null) return false;
            out[question.id] = text;
        }
    }
    return out;
}

function createClassroomRouter({ store, env = {}, resolveAccount, lookupAccountByEmail, lookupPeople, now = () => Date.now() }) {
    const router = express.Router();
    const small = express.json({ limit: '512kb', strict: true });
    const limitKey = req => req.classroomViewer ? 'a:' + req.classroomViewer.id : 'ip:' + req.ip;
    const mutationLimit = createRateLimit({ limit: Number(env.CLASSROOM_RATE_LIMIT) || 900, windowMs: 10 * 60 * 1000, keyFor: limitKey });
    const joinLimit = createRateLimit({ limit: Number(env.CLASSROOM_JOIN_RATE_LIMIT) || 20, windowMs: 10 * 60 * 1000, keyFor: limitKey });
    const peopleCache = new Map();

    const fail = (res, status, error) => res.status(status).json({ error });
    router.use((req, res, next) => {
        res.set({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Cross-Origin-Resource-Policy': 'same-origin' });
        if (req.method !== 'GET' && req.method !== 'HEAD') {
            let expected;
            try { expected = expectedBrowserOrigin(req, env); } catch { return fail(res, 503, 'unavailable'); }
            if (req.get('origin') !== expected) return fail(res, 403, 'forbidden');
            if (req.method !== 'DELETE' && !req.is('application/json')) return fail(res, 415, 'invalidRequest');
        }
        next();
    });
    const wrap = handler => async (req, res, next) => { try { await handler(req, res, next); } catch (error) { next(error); } };

    async function signedIn(req, res) {
        const account = await resolveAccount(req, res);
        if (!account) { fail(res, 401, 'signedOut'); return null; }
        const expected = req.get('x-munetios-classroom-account');
        if (expected && expected !== String(account.id)) { fail(res, 409, 'accountChanged'); return null; }
        req.classroomViewer = { id: String(account.id), email: String(account.email || '').toLowerCase(), displayName: account.displayName || '' };
        return req.classroomViewer;
    }
    const authed = (handler, limiter) => wrap(async (req, res, next) => {
        const viewer = await signedIn(req, res);
        if (!viewer) return;
        const chosen = limiter || (req.method === 'GET' || req.method === 'HEAD' ? null : mutationLimit);
        if (chosen) {
            chosen(req, res, () => {});
            if (res.headersSent) return;
        }
        await handler(req, res, viewer, next);
    });

    async function people(ids) {
        const wanted = [...new Set(ids.filter(Boolean).map(String))];
        const missing = wanted.filter(id => { const hit = peopleCache.get(id); return !hit || hit.at < Date.now() - 60_000; });
        if (missing.length) {
            for (const person of await lookupPeople(missing)) peopleCache.set(String(person.id), { at: Date.now(), person: { id: String(person.id), email: person.email || '', name: person.displayName || String(person.email || '').split('@')[0] } });
            if (peopleCache.size > 5000) peopleCache.clear();
        }
        return new Map(wanted.map(id => [id, peopleCache.get(id)?.person || { id, email: '', name: '' }]));
    }
    const nameOf = (map, id) => map.get(String(id))?.name || '';

    /* ---------------------------------------------------------------- access */
    // Loads a class and the viewer's role in it. Non-members get 404 so class IDs can't be probed.
    async function access(req, res, viewer, classId, need = 'view') {
        if (!ID.test(classId || '')) { fail(res, 404, 'notFound'); return null; }
        const cls = await store.getClass(classId);
        if (!cls) { fail(res, 404, 'notFound'); return null; }
        const membership = await store.member(classId, viewer.id);
        let role = membership?.role || null;
        if (!role && cls.schoolId && (await store.schoolRole(cls.schoolId, viewer.id)) === 'admin') role = 'admin';
        if (!role) { fail(res, 404, 'notFound'); return null; }
        const settings = mergeSettings(cls.settings);
        const teach = role === 'teacher' || role === 'coteacher';
        const muted = Boolean(membership?.muted);
        const archived = Boolean(cls.archivedAt);
        const perms = {
            role, teach, owner: role === 'teacher' && cls.ownerId === viewer.id, admin: role === 'admin', student: role === 'student', muted, archived,
            manage: teach && !archived,
            archive: teach || role === 'admin',
            post: !archived && (teach || (role === 'student' && !muted && settings.studentPosts === 'posts')),
            comment: !archived && (teach || (role === 'student' && !muted && settings.studentPosts !== 'none')),
            seeAllWork: teach || role === 'admin',
        };
        const allowed = need === 'view' || (need === 'teach' && perms.teach) || (need === 'manage' && perms.manage) || (need === 'owner' && perms.owner) || (need === 'archive' && perms.archive);
        if (!allowed) { fail(res, archived && need === 'manage' && perms.teach ? 409 : 403, archived && need === 'manage' && perms.teach ? 'archived' : 'forbidden'); return null; }
        return { cls, settings, perms };
    }

    function classJson(cls, perms, extra = {}) {
        return {
            id: cls.id, name: cls.name, section: cls.section, subject: cls.subject, room: cls.room, description: cls.description || '',
            color: cls.color, banner: cls.banner, archived: Boolean(cls.archivedAt), archivedAt: cls.archivedAt, schoolId: cls.schoolId || null,
            ownerId: cls.ownerId, meetLink: cls.meetLink || '', createdAt: cls.createdAt, updatedAt: cls.updatedAt,
            settings: mergeSettings(cls.settings),
            joinCode: perms.teach || (perms.student && mergeSettings(cls.settings).showJoinCode) ? cls.joinCode : null,
            joinEnabled: Boolean(cls.joinEnabled),
            webfilter: perms.teach || perms.admin ? cls.webfilter || null : null,
            driveFolderId: perms.teach ? cls.driveFolderId || '' : '',
            role: perms.role, permissions: perms, ...extra,
        };
    }

    // Publishes scheduled posts whose time has come and notifies their students.
    async function publishDue(classIds) {
        const due = await store.duePosts(classIds, now());
        for (const post of due) {
            if (await store.markPublished(post.id, now())) await notifyPublished(await store.getPost(post.id));
        }
    }
    async function notifyPublished(post) {
        const cls = await store.getClass(post.classId);
        if (!cls || mergeSettings(cls.settings).notifyStudents === false) return;
        const students = (await store.studentIds(post.classId)).filter(id => id !== post.authorId && L.isAssignedTo(post, id));
        await store.notify(students, post.classId, post.kind === 'announcement' ? 'announcement' : 'posted', post.id, { title: post.title, kind: post.kind, className: cls.name });
    }

    function visiblePost(post, viewer, perms) {
        if (perms.seeAllWork) return true;
        if (post.authorId === viewer.id) return true;
        if (post.status !== 'published') return false;
        return post.kind === 'announcement' || L.isAssignedTo(post, viewer.id);
    }
    function postJson(post, perms, names, extra = {}, viewerId = null) {
        const reveal = perms.seeAllWork;
        return {
            id: post.id, classId: post.classId, kind: post.kind, title: post.title, body: post.body || '', topicId: post.topicId || null, categoryId: post.categoryId || null,
            points: post.points, dueAt: post.dueAt, status: post.status, scheduledAt: post.scheduledAt, publishedAt: post.publishedAt, createdAt: post.createdAt, updatedAt: post.updatedAt,
            author: { id: post.authorId, name: nameOf(names, post.authorId) },
            assignees: reveal ? post.assignees || { mode: 'all' } : { mode: post.assignees?.mode === 'some' ? 'some' : 'all' },
            attachments: attachmentsFor(post.attachments, perms, viewerId), rubric: post.rubric || null,
            questions: L.studentQuestions(post.questions, reveal || extra.revealAnswers),
            options: post.options || {}, ...extra,
        };
    }

    /* ---------------------------------------------------------------- bootstrap and profile */
    router.get('/bootstrap', authed(async (req, res, viewer) => {
        const [profile, schools, invites, unread] = await Promise.all([
            store.getProfile(viewer.id), store.schoolsFor(viewer.id), viewer.email ? store.invitesForEmail(viewer.email) : [], store.unreadCount(viewer.id),
        ]);
        const inviterNames = await people(invites.map(invite => invite.invitedBy));
        res.json({
            account: { id: viewer.id, email: viewer.email, name: viewer.displayName || viewer.email.split('@')[0] },
            profile: profile ? { role: profile.role } : null,
            schools: schools.map(school => ({ id: school.id, name: school.name, role: school.myRole, teachersOnly: Boolean(school.teachersOnly) })),
            invites: invites.map(invite => ({ id: invite.id, classId: invite.classId, className: invite.className, classSection: invite.classSection, color: invite.classColor, role: invite.role, invitedBy: nameOf(inviterNames, invite.invitedBy) })),
            unreadNotifications: unread,
            canCreate: profile?.role === 'teacher',
        });
    }));
    router.put('/profile', small, authed(async (req, res, viewer) => {
        const role = req.body?.role;
        if (!['teacher', 'student'].includes(role)) return fail(res, 400, 'invalidRequest');
        if (role === 'teacher') {
            for (const schoolId of await store.studentSchools(viewer.id)) {
                const school = await store.getSchool(schoolId);
                if (school?.teachersOnly) return fail(res, 403, 'schoolStudent');
            }
        }
        const profile = await store.setProfile(viewer.id, role);
        res.json({ profile: { role: profile.role }, canCreate: profile.role === 'teacher' });
    }));

    /* ---------------------------------------------------------------- dashboard */
    router.get('/dashboard', authed(async (req, res, viewer) => {
        const classes = await store.classesFor(viewer.id);
        const ids = classes.map(cls => cls.id);
        await publishDue(ids);
        const active = classes.filter(cls => !cls.archivedAt);
        const activeIds = active.map(cls => cls.id);
        const studentIds = active.filter(cls => cls.myRole === 'student').map(cls => cls.id);
        const teachIds = active.filter(cls => cls.myRole !== 'student').map(cls => cls.id);
        const [posts, submissions, events] = await Promise.all([store.postsForClasses(activeIds), store.submissionsForStudent(viewer.id, studentIds), store.eventsFor(activeIds)]);
        const byPost = new Map(submissions.map(sub => [sub.postId, sub]));
        const owners = await people([...classes.map(cls => cls.ownerId), ...posts.map(post => post.authorId)]);
        const classById = new Map(classes.map(cls => [cls.id, cls]));
        const t = now();
        const upcoming = [], missing = [], completed = [];
        for (const post of posts) {
            if (!studentIds.includes(post.classId) || !L.WORK_KINDS.has(post.kind) || !L.isAssignedTo(post, viewer.id)) continue;
            const { status } = L.workStatus(post, byPost.get(post.id), t);
            const item = { id: post.id, classId: post.classId, className: classById.get(post.classId).name, color: classById.get(post.classId).color, title: post.title, kind: post.kind, dueAt: post.dueAt, points: post.points, status };
            if (status === 'missing') missing.push(item);
            else if (status === 'assigned') upcoming.push(item);
            else completed.push(item);
        }
        upcoming.sort((a, b) => (a.dueAt || Infinity) - (b.dueAt || Infinity));
        missing.sort((a, b) => a.dueAt - b.dueAt);
        completed.sort((a, b) => (b.dueAt || 0) - (a.dueAt || 0));
        // Teachers: work waiting to be reviewed (turned in, not returned yet).
        const review = [];
        for (const classId of teachIds) {
            const subs = await store.submissionsForClass(classId);
            const waiting = new Map();
            for (const sub of subs) if (sub.state === 'turned_in') waiting.set(sub.postId, (waiting.get(sub.postId) || 0) + 1);
            for (const [postId, count] of waiting) {
                const post = posts.find(item => item.id === postId);
                if (post) review.push({ id: post.id, classId, className: classById.get(classId).name, color: classById.get(classId).color, title: post.title, kind: post.kind, dueAt: post.dueAt, count });
            }
        }
        const announcements = posts.filter(post => post.kind === 'announcement' && post.publishedAt > t - 30 * DAY)
            .sort((a, b) => b.publishedAt - a.publishedAt)
            .map(post => ({ id: post.id, classId: post.classId, className: classById.get(post.classId).name, color: classById.get(post.classId).color, author: nameOf(owners, post.authorId), text: L.htmlToText(post.body).slice(0, 400), publishedAt: post.publishedAt }));
        const studentCounts = new Map();
        for (const cls of classes) studentCounts.set(cls.id, (await store.studentIds(cls.id)).length);
        res.json({
            classes: classes.map(cls => ({
                id: cls.id, name: cls.name, section: cls.section, subject: cls.subject, room: cls.room, color: cls.color, banner: cls.banner,
                role: cls.myRole, archived: Boolean(cls.archivedAt), owner: nameOf(owners, cls.ownerId), students: studentCounts.get(cls.id), meetLink: cls.meetLink || '', createdAt: cls.createdAt,
            })),
            upcoming, missing, completed, review, announcements,
            events: events.map(event => ({ ...eventJson(event), className: classById.get(event.classId).name, color: classById.get(event.classId).color })),
        });
    }));

    router.get('/todo', authed(async (req, res, viewer) => {
        const classes = (await store.classesFor(viewer.id)).filter(cls => !cls.archivedAt && cls.myRole === 'student');
        const ids = classes.map(cls => cls.id);
        await publishDue(ids);
        const [posts, submissions] = await Promise.all([store.postsForClasses(ids), store.submissionsForStudent(viewer.id, ids)]);
        const byPost = new Map(submissions.map(sub => [sub.postId, sub]));
        const classById = new Map(classes.map(cls => [cls.id, cls]));
        const items = posts.filter(post => L.WORK_KINDS.has(post.kind) && L.isAssignedTo(post, viewer.id)).map(post => {
            const sub = byPost.get(post.id);
            const { status, late } = L.workStatus(post, sub, now());
            return { id: post.id, classId: post.classId, className: classById.get(post.classId).name, color: classById.get(post.classId).color, title: post.title, kind: post.kind, dueAt: post.dueAt, points: post.points, status, late, grade: sub?.state === 'returned' ? sub.grade : null };
        });
        res.json({ classes: classes.map(cls => ({ id: cls.id, name: cls.name })), items });
    }));

    /* ---------------------------------------------------------------- classes */
    function classFields(body, partial) {
        const out = {};
        for (const [key, max] of [['name', 200], ['section', 200], ['subject', 200], ['room', 200]]) {
            if (body[key] === undefined && partial) continue;
            const value = cleanText(body[key], max, { required: key === 'name' });
            if (value === null) return null;
            out[key] = value;
        }
        if (body.description !== undefined || !partial) {
            const description = cleanText(body.description, 5000, { multiline: true });
            if (description === null) return null;
            out.description = description;
        }
        if (body.color !== undefined || !partial) {
            const color = body.color === undefined ? '#8f5cff' : body.color;
            if (!COLOR.test(color)) return null;
            out.color = color.toLowerCase();
        }
        if (body.banner !== undefined || !partial) {
            const banner = body.banner === undefined ? 'waves' : body.banner;
            if (!BANNERS.includes(banner)) return null;
            out.banner = banner;
        }
        return out;
    }
    router.post('/classes', small, authed(async (req, res, viewer) => {
        const profile = await store.getProfile(viewer.id);
        if (profile?.role !== 'teacher') return fail(res, 403, 'teachersOnly');
        const fields = classFields(req.body || {}, false);
        if (!fields) return fail(res, 400, 'invalidRequest');
        if (req.body.schoolId) {
            if (!ID.test(req.body.schoolId) || !['admin', 'teacher'].includes(await store.schoolRole(req.body.schoolId, viewer.id))) return fail(res, 403, 'forbidden');
            fields.schoolId = req.body.schoolId;
        }
        fields.settings = { ...DEFAULT_SETTINGS };
        const cls = await store.createClass(viewer.id, fields);
        const loaded = await access(req, res, viewer, cls.id);
        res.status(201).json({ class: classJson(loaded.cls, loaded.perms) });
    }));

    router.post('/join', small, authed(async (req, res, viewer) => {
        const code = String(req.body?.code || '').toLowerCase().replace(/[\s-]/g, '');
        if (!/^[a-z0-9]{5,10}$/.test(code)) return fail(res, 400, 'invalidCode');
        const cls = await store.getClassByCode(code);
        if (!cls || !cls.joinEnabled || cls.archivedAt) return fail(res, 404, 'invalidCode');
        const existing = await store.member(cls.id, viewer.id);
        if (!existing) {
            await store.addMember(cls.id, viewer.id, 'student');
            const invite = viewer.email && (await store.invitesFor(cls.id)).find(item => item.email === viewer.email);
            if (invite) await store.deleteInvite(invite.id);
        }
        const loaded = await access(req, res, viewer, cls.id);
        if (!loaded) return;
        res.status(existing ? 200 : 201).json({ class: classJson(loaded.cls, loaded.perms) });
    }, joinLimit));

    router.get('/classes/:id', authed(async (req, res, viewer) => {
        const loaded = await access(req, res, viewer, req.params.id);
        if (!loaded) return;
        await publishDue([loaded.cls.id]);
        const [topics, categories, owner] = await Promise.all([store.topics(loaded.cls.id), store.categories(loaded.cls.id), people([loaded.cls.ownerId])]);
        res.json({ class: classJson(loaded.cls, loaded.perms, { owner: nameOf(owner, loaded.cls.ownerId), topics, categories }) });
    }));

    router.patch('/classes/:id', small, authed(async (req, res, viewer) => {
        const loaded = await access(req, res, viewer, req.params.id, 'manage');
        if (!loaded) return;
        const body = req.body || {};
        const fields = classFields(body, true);
        if (!fields) return fail(res, 400, 'invalidRequest');
        if (body.settings !== undefined) {
            try { fields.settings = mergeSettings(loaded.cls.settings, body.settings); } catch { return fail(res, 400, 'invalidRequest'); }
        }
        if (body.joinEnabled !== undefined) { if (typeof body.joinEnabled !== 'boolean') return fail(res, 400, 'invalidRequest'); fields.joinEnabled = body.joinEnabled; }
        if (body.meetLink !== undefined) {
            if (body.meetLink !== '' && (typeof body.meetLink !== 'string' || body.meetLink.length > 500 || !isWebUrl(body.meetLink))) return fail(res, 400, 'invalidRequest');
            fields.meetLink = body.meetLink;
        }
        if (body.driveFolderId !== undefined) {
            if (body.driveFolderId !== '' && !ID.test(body.driveFolderId)) return fail(res, 400, 'invalidRequest');
            fields.driveFolderId = body.driveFolderId;
        }
        if (body.webfilter !== undefined) {
            const link = body.webfilter;
            if (link !== null && (!link || !EXTERNAL_ID.test(link.orgId || '') || !EXTERNAL_ID.test(link.classId || ''))) return fail(res, 400, 'invalidRequest');
            fields.webfilter = link ? { orgId: link.orgId, classId: link.classId, orgName: cleanText(link.orgName, 200) || '', className: cleanText(link.className, 200) || '' } : null;
        }
        const cls = await store.updateClass(loaded.cls.id, fields);
        res.json({ class: classJson(cls, loaded.perms) });
    }));

    router.post('/classes/:id/code', small, authed(async (req, res, viewer) => {
        const loaded = await access(req, res, viewer, req.params.id, 'manage');
        if (!loaded) return;
        const cls = await store.resetJoinCode(loaded.cls.id);
        res.json({ joinCode: cls.joinCode });
    }));

    router.post('/classes/:id/archive', small, authed(async (req, res, viewer) => {
        const loaded = await access(req, res, viewer, req.params.id, 'archive');
        if (!loaded) return;
        if (typeof req.body?.archived !== 'boolean') return fail(res, 400, 'invalidRequest');
        await store.setArchived(loaded.cls.id, req.body.archived);
        res.json({ archived: req.body.archived });
    }));

    router.delete('/classes/:id', authed(async (req, res, viewer) => {
        const loaded = await access(req, res, viewer, req.params.id, 'owner');
        if (!loaded) return;
        if (!loaded.cls.archivedAt) return fail(res, 409, 'archiveFirst');
        await store.deleteClass(loaded.cls.id);
        res.json({ ok: true });
    }));

    router.post('/classes/:id/leave', small, authed(async (req, res, viewer) => {
        const loaded = await access(req, res, viewer, req.params.id);
        if (!loaded) return;
        if (loaded.perms.owner || loaded.perms.admin) return fail(res, 403, 'forbidden');
        await store.removeMember(loaded.cls.id, viewer.id);
        res.json({ ok: true });
    }));

    router.post('/classes/:id/owner', small, authed(async (req, res, viewer) => {
        const loaded = await access(req, res, viewer, req.params.id, 'owner');
        if (!loaded) return;
        const target = String(req.body?.accountId || '');
        const person = ACCOUNT_ID.test(target) && await store.member(loaded.cls.id, target);
        if (!person || person.role !== 'coteacher') return fail(res, 400, 'invalidRequest');
        await store.transferOwner(loaded.cls.id, viewer.id, target);
        res.json({ ok: true });
    }));

    /* ---------------------------------------------------------------- people and invitations */
    router.get('/classes/:id/people', authed(async (req, res, viewer) => {
        const loaded = await access(req, res, viewer, req.params.id);
        if (!loaded) return;
        const { perms, settings, cls } = loaded;
        const list = await store.members(cls.id);
        const names = await people(list.map(entry => entry.accountId));
        const show = entry => perms.seeAllWork || entry.role !== 'student' || entry.accountId === viewer.id || settings.showClassmates;
        const person = entry => ({
            id: entry.accountId, name: nameOf(names, entry.accountId), role: entry.role, owner: entry.accountId === cls.ownerId,
            ...(perms.seeAllWork || entry.role !== 'student' || entry.accountId === viewer.id ? { email: names.get(entry.accountId)?.email || '' } : {}),
            ...(perms.seeAllWork ? { muted: Boolean(entry.muted), joinedAt: entry.joinedAt } : {}),
        });
        res.json({
            teachers: list.filter(entry => entry.role !== 'student').map(person),
            students: list.filter(entry => entry.role === 'student' && show(entry)).map(person),
            studentCount: list.filter(entry => entry.role === 'student').length,
            invites: perms.teach ? (await store.invitesFor(cls.id)).map(invite => ({ id: invite.id, email: invite.email, role: invite.role, createdAt: invite.createdAt })) : [],
        });
    }));

    router.post('/classes/:id/invites', small, authed(async (req, res, viewer) => {
        const loaded = await access(req, res, viewer, req.params.id, 'manage');
        if (!loaded) return;
        const role = req.body?.role;
        const emails = Array.isArray(req.body?.emails) ? [...new Set(req.body.emails.map(email => String(email || '').trim().toLowerCase()).filter(Boolean))] : [];
        if (!['student', 'coteacher'].includes(role) || !emails.length || emails.some(email => email.length > 254 || !EMAIL.test(email))) return fail(res, 400, 'invalidRequest');
        const invites = [];
        for (const email of emails) {
            const account = await lookupAccountByEmail(email);
            if (account && await store.member(loaded.cls.id, String(account.id))) continue;
            invites.push(await store.createInvite(loaded.cls.id, email, role, viewer.id));
            if (account) await store.notify([String(account.id)], loaded.cls.id, 'invited', null, { className: loaded.cls.name, role });
        }
        res.status(201).json({ invites: invites.map(invite => ({ id: invite.id, email: invite.email, role: invite.role, createdAt: invite.createdAt })), joinCode: loaded.cls.joinCode });
    }));

    router.delete('/classes/:id/invites/:inviteId', authed(async (req, res, viewer) => {
        const loaded = await access(req, res, viewer, req.params.id, 'manage');
        if (!loaded) return;
        const invite = ID.test(req.params.inviteId || '') && await store.getInvite(req.params.inviteId);
        if (!invite || invite.classId !== loaded.cls.id) return fail(res, 404, 'notFound');
        await store.deleteInvite(invite.id);
        res.json({ ok: true });
    }));

    async function ownInvite(req, res, viewer) {
        const invite = ID.test(req.params.id || '') && await store.getInvite(req.params.id);
        if (!invite || invite.email !== viewer.email) { fail(res, 404, 'notFound'); return null; }
        return invite;
    }
    router.post('/invites/:id/accept', small, authed(async (req, res, viewer) => {
        const invite = await ownInvite(req, res, viewer);
        if (!invite) return;
        const cls = await store.getClass(invite.classId);
        if (!cls || cls.archivedAt) return fail(res, 404, 'notFound');
        if (invite.role === 'coteacher' && (await store.getProfile(viewer.id))?.role !== 'teacher') await store.setProfile(viewer.id, 'teacher');
        if (!(await store.member(cls.id, viewer.id))) await store.addMember(cls.id, viewer.id, invite.role);
        await store.deleteInvite(invite.id);
        res.json({ classId: cls.id });
    }));
    router.post('/invites/:id/decline', small, authed(async (req, res, viewer) => {
        const invite = await ownInvite(req, res, viewer);
        if (!invite) return;
        await store.deleteInvite(invite.id);
        res.json({ ok: true });
    }));

    router.patch('/classes/:id/members/:accountId', small, authed(async (req, res, viewer) => {
        const loaded = await access(req, res, viewer, req.params.id, 'manage');
        if (!loaded) return;
        const target = ACCOUNT_ID.test(req.params.accountId || '') && await store.member(loaded.cls.id, req.params.accountId);
        if (!target || target.role !== 'student') return fail(res, 404, 'notFound');
        if (typeof req.body?.muted !== 'boolean') return fail(res, 400, 'invalidRequest');
        await store.setMuted(loaded.cls.id, target.accountId, req.body.muted);
        res.json({ ok: true, muted: req.body.muted });
    }));
    router.delete('/classes/:id/members/:accountId', authed(async (req, res, viewer) => {
        const loaded = await access(req, res, viewer, req.params.id, 'manage');
        if (!loaded) return;
        const target = ACCOUNT_ID.test(req.params.accountId || '') && await store.member(loaded.cls.id, req.params.accountId);
        if (!target || target.accountId === loaded.cls.ownerId || target.accountId === viewer.id) return fail(res, 404, 'notFound');
        if (target.role === 'coteacher' && !loaded.perms.owner) return fail(res, 403, 'forbidden');
        await store.removeMember(loaded.cls.id, target.accountId);
        res.json({ ok: true });
    }));

    /* ---------------------------------------------------------------- topics and grade categories */
    router.post('/classes/:id/topics', small, authed(async (req, res, viewer) => {
        const loaded = await access(req, res, viewer, req.params.id, 'manage');
        if (!loaded) return;
        const name = cleanText(req.body?.name, 200, { required: true });
        if (!name) return fail(res, 400, 'invalidRequest');
        res.status(201).json({ topic: await store.createTopic(loaded.cls.id, name) });
    }));
    router.patch('/classes/:id/topics/:topicId', small, authed(async (req, res, viewer) => {
        const loaded = await access(req, res, viewer, req.params.id, 'manage');
        if (!loaded) return;
        const topic = ID.test(req.params.topicId || '') && await store.getTopic(req.params.topicId);
        if (!topic || topic.classId !== loaded.cls.id) return fail(res, 404, 'notFound');
        const name = req.body?.name === undefined ? topic.name : cleanText(req.body.name, 200, { required: true });
        const position = req.body?.position === undefined ? topic.position : Number(req.body.position);
        if (!name || !Number.isInteger(position) || position < 0) return fail(res, 400, 'invalidRequest');
        await store.updateTopic(topic.id, name, position);
        res.json({ topic: await store.getTopic(topic.id) });
    }));
    router.delete('/classes/:id/topics/:topicId', authed(async (req, res, viewer) => {
        const loaded = await access(req, res, viewer, req.params.id, 'manage');
        if (!loaded) return;
        const topic = ID.test(req.params.topicId || '') && await store.getTopic(req.params.topicId);
        if (!topic || topic.classId !== loaded.cls.id) return fail(res, 404, 'notFound');
        await store.deleteTopic(loaded.cls.id, topic.id);
        res.json({ ok: true });
    }));
    router.put('/classes/:id/categories', small, authed(async (req, res, viewer) => {
        const loaded = await access(req, res, viewer, req.params.id, 'manage');
        if (!loaded) return;
        const list = req.body?.categories;
        if (!Array.isArray(list)) return fail(res, 400, 'invalidRequest');
        const clean = [];
        for (const item of list) {
            const name = cleanText(item?.name, 200, { required: true });
            const weight = Number(item?.weight ?? 0);
            if (!name || !Number.isFinite(weight) || weight < 0 || weight > 100) return fail(res, 400, 'invalidRequest');
            clean.push({ id: ID.test(item.id || '') ? item.id : null, name, weight });
        }
        res.json({ categories: await store.replaceCategories(loaded.cls.id, clean) });
    }));

    /* ---------------------------------------------------------------- posts */
    async function postFields(body, loaded, viewer, existing) {
        const { perms, cls } = loaded;
        const kind = existing ? existing.kind : body.kind;
        if (!L.POST_KINDS.has(kind)) return { error: 'invalidRequest' };
        if (!perms.teach && kind !== 'announcement') return { error: 'forbidden' };
        const out = { kind };
        const has = key => body[key] !== undefined || !existing;
        if (has('title')) {
            const title = cleanText(body.title, 300, { required: kind !== 'announcement' });
            if (title === null) return { error: 'invalidRequest' };
            out.title = title;
        }
        if (has('body')) {
            const html = L.sanitizeHtml(body.body || '', { allowBold: kind === 'announcement' });
            if (html === null) return { error: 'invalidRequest' };
            out.body = html;
        }
        if (has('attachments')) {
            const attachments = cleanAttachments(body.attachments);
            if (!attachments) return { error: 'invalidRequest' };
            out.attachments = attachments;
        }
        if (kind === 'announcement' && !existing && !L.htmlToText(out.body) && !out.attachments.length) return { error: 'invalidRequest' };
        if (has('topicId')) {
            if (body.topicId) {
                const topic = ID.test(body.topicId) && await store.getTopic(body.topicId);
                if (!topic || topic.classId !== cls.id) return { error: 'invalidRequest' };
                out.topicId = topic.id;
            } else out.topicId = null;
        }
        if (has('categoryId')) {
            if (body.categoryId) {
                if (!(await store.categories(cls.id)).some(category => category.id === body.categoryId)) return { error: 'invalidRequest' };
                out.categoryId = body.categoryId;
            } else out.categoryId = null;
        }
        if (has('questions')) {
            const questions = cleanQuestions(body.questions, kind);
            if (questions === undefined) return { error: 'invalidRequest' };
            out.questions = (kind === 'quiz' || kind === 'question') ? questions : null;
        }
        if (has('rubric')) {
            const rubric = L.WORK_KINDS.has(kind) ? cleanRubric(body.rubric) : null;
            if (rubric === undefined) return { error: 'invalidRequest' };
            out.rubric = rubric;
        }
        if (has('points')) {
            if (L.GRADED_KINDS.has(kind) && body.points !== null && body.points !== undefined && body.points !== '') {
                const points = Number(body.points);
                if (!Number.isFinite(points) || points < 0 || points > 10000) return { error: 'invalidRequest' };
                out.points = points;
            } else if (kind === 'quiz' && out.questions) out.points = L.quizPoints(out.questions) || null;
            else out.points = null;
        }
        if (has('dueAt')) {
            const dueAt = L.WORK_KINDS.has(kind) ? finiteTime(body.dueAt) : null;
            if (dueAt === undefined) return { error: 'invalidRequest' };
            out.dueAt = dueAt;
        }
        if (has('assignees')) {
            const assignees = body.assignees;
            if (!assignees || assignees.mode === 'all' || kind === 'announcement') out.assignees = { mode: 'all' };
            else if (assignees.mode === 'some' && Array.isArray(assignees.students) && assignees.students.length) {
                const students = await store.studentIds(cls.id);
                const chosen = [...new Set(assignees.students.map(String))];
                if (chosen.some(id => !students.includes(id))) return { error: 'invalidRequest' };
                out.assignees = { mode: 'some', students: chosen };
            } else return { error: 'invalidRequest' };
        }
        if (has('options')) {
            const options = body.options || {};
            if (typeof options !== 'object') return { error: 'invalidRequest' };
            out.options = {
                allowUnsubmit: options.allowUnsubmit !== false,
                acceptLate: options.acceptLate !== false,
                studentsSeeAnswers: options.studentsSeeAnswers === true,
                studentsReply: options.studentsReply === true,
            };
        }
        if (body.status !== undefined || !existing) {
            const status = body.status || 'published';
            if (!['draft', 'scheduled', 'published'].includes(status)) return { error: 'invalidRequest' };
            if (!perms.teach && status !== 'published') return { error: 'forbidden' };
            if (existing && existing.status === 'published' && status !== 'published') return { error: 'alreadyPublished' };
            out.status = status;
            if (status === 'scheduled') {
                const scheduledAt = finiteTime(body.scheduledAt);
                if (!scheduledAt || scheduledAt <= now()) return { error: 'invalidSchedule' };
                out.scheduledAt = scheduledAt;
            } else out.scheduledAt = null;
            if (status === 'published' && (!existing || existing.status !== 'published')) out.publishedAt = now();
        }
        return { fields: out };
    }

    router.get('/classes/:id/stream', authed(async (req, res, viewer) => {
        const loaded = await access(req, res, viewer, req.params.id);
        if (!loaded) return;
        await publishDue([loaded.cls.id]);
        const { perms, settings } = loaded;
        const posts = (await store.postsFor(loaded.cls.id)).filter(post => visiblePost(post, viewer, perms));
        const counts = await store.commentCounts(loaded.cls.id);
        const names = await people(posts.map(post => post.authorId));
        const items = posts.filter(post => post.status === 'published' && (post.kind === 'announcement' || settings.classworkOnStream !== 'hidden'))
            .map(post => postJson(post, perms, names, { comments: counts[post.id] || 0 }, viewer.id));
        const upcoming = posts.filter(post => post.status === 'published' && L.WORK_KINDS.has(post.kind) && post.dueAt && post.dueAt > now()).sort((a, b) => a.dueAt - b.dueAt)
            .map(post => ({ id: post.id, title: post.title, dueAt: post.dueAt, kind: post.kind }));
        res.json({ items, upcoming, scheduled: perms.teach ? posts.filter(post => post.status !== 'published' && post.kind === 'announcement').map(post => postJson(post, perms, names)) : [] });
    }));

    router.get('/classes/:id/classwork', authed(async (req, res, viewer) => {
        const loaded = await access(req, res, viewer, req.params.id);
        if (!loaded) return;
        await publishDue([loaded.cls.id]);
        const { perms } = loaded;
        const posts = (await store.postsFor(loaded.cls.id)).filter(post => L.CLASSWORK_KINDS.has(post.kind) && visiblePost(post, viewer, perms));
        const names = await people(posts.map(post => post.authorId));
        let statuses = {};
        let counts = {};
        if (perms.student) {
            const subs = await store.submissionsForStudent(viewer.id, [loaded.cls.id]);
            const byPost = new Map(subs.map(sub => [sub.postId, sub]));
            for (const post of posts) if (L.WORK_KINDS.has(post.kind)) statuses[post.id] = { ...L.workStatus(post, byPost.get(post.id), now()), grade: byPost.get(post.id)?.state === 'returned' ? byPost.get(post.id).grade : null };
        } else {
            const subs = await store.submissionsForClass(loaded.cls.id);
            const students = await store.studentIds(loaded.cls.id);
            for (const post of posts) {
                if (!L.WORK_KINDS.has(post.kind)) continue;
                const assigned = students.filter(id => L.isAssignedTo(post, id));
                const mine = subs.filter(sub => sub.postId === post.id && assigned.includes(sub.studentId));
                counts[post.id] = { assigned: assigned.length - mine.filter(sub => sub.state !== 'assigned').length, turnedIn: mine.filter(sub => sub.state === 'turned_in').length, returned: mine.filter(sub => sub.state === 'returned').length };
            }
        }
        res.json({ topics: await store.topics(loaded.cls.id), posts: posts.map(post => postJson(post, perms, names, {}, viewer.id)), statuses, counts });
    }));

    router.post('/classes/:id/posts', small, authed(async (req, res, viewer) => {
        const loaded = await access(req, res, viewer, req.params.id);
        if (!loaded) return;
        if (loaded.perms.archived) return fail(res, 409, 'archived');
        const kind = req.body?.kind;
        if (kind === 'announcement' ? !loaded.perms.post : !loaded.perms.manage) return fail(res, 403, 'forbidden');
        const result = await postFields(req.body || {}, loaded, viewer, null);
        if (result.error) return fail(res, result.error === 'forbidden' ? 403 : 400, result.error);
        const post = await store.createPost(loaded.cls.id, viewer.id, result.fields);
        if (post.status === 'published') await notifyPublished(post);
        const names = await people([viewer.id]);
        res.status(201).json({ post: postJson(post, loaded.perms, names, {}, viewer.id) });
    }));

    async function loadPost(req, res, viewer, need = 'view') {
        const loaded = await access(req, res, viewer, req.params.id);
        if (!loaded) return null;
        const post = ID.test(req.params.postId || '') && await store.getPost(req.params.postId);
        if (!post || post.classId !== loaded.cls.id || !visiblePost(post, viewer, loaded.perms)) { fail(res, 404, 'notFound'); return null; }
        if (need === 'edit') {
            const own = post.authorId === viewer.id && post.kind === 'announcement';
            if (loaded.perms.archived) { fail(res, 409, 'archived'); return null; }
            if (!loaded.perms.manage && !own) { fail(res, 403, 'forbidden'); return null; }
        }
        if (need === 'teach' && !loaded.perms.teach) { fail(res, 403, 'forbidden'); return null; }
        if (need === 'grade') {
            if (!loaded.perms.teach) { fail(res, 403, 'forbidden'); return null; }
            if (loaded.perms.archived) { fail(res, 409, 'archived'); return null; }
        }
        return { ...loaded, post };
    }

    router.get('/classes/:id/posts/:postId', authed(async (req, res, viewer) => {
        await publishDue([req.params.id].filter(id => ID.test(id)));
        const loaded = await loadPost(req, res, viewer);
        if (!loaded) return;
        const { post, perms } = loaded;
        const comments = await store.comments(post.id);
        const names = await people([post.authorId, ...comments.map(comment => comment.authorId)]);
        const out = { comments: comments.map(comment => ({ id: comment.id, author: { id: comment.authorId, name: nameOf(names, comment.authorId) }, body: comment.body, createdAt: comment.createdAt, mine: comment.authorId === viewer.id })) };
        if (perms.student && L.WORK_KINDS.has(post.kind) && post.status === 'published') {
            const submission = await store.ensureSubmission(post.classId, post.id, viewer.id);
            Object.assign(out, await submissionJson(post, submission, viewer));
            out.revealAnswers = submission.state === 'returned' || (post.kind === 'question' && post.options?.studentsSeeAnswers && submission.state !== 'assigned');
            if (post.kind === 'question' && post.options?.studentsSeeAnswers && submission.state !== 'assigned') out.classAnswers = await classAnswers(post, names);
        }
        if (perms.seeAllWork && L.WORK_KINDS.has(post.kind)) {
            const subs = await store.submissionsForPost(post.id);
            const students = (await store.studentIds(post.classId)).filter(id => L.isAssignedTo(post, id));
            out.counts = { assigned: students.length - subs.filter(sub => students.includes(sub.studentId) && sub.state !== 'assigned').length, turnedIn: subs.filter(sub => sub.state === 'turned_in').length, returned: subs.filter(sub => sub.state === 'returned').length };
        }
        res.json({ post: postJson(post, perms, names, { revealAnswers: out.revealAnswers }, viewer.id), ...out });
    }));

    // Students who answered a question can see classmates' answers when the teacher allows it.
    async function classAnswers(post, names) {
        const subs = (await store.submissionsForPost(post.id)).filter(sub => sub.state !== 'assigned' && sub.answer);
        const more = await people(subs.map(sub => sub.studentId));
        const question = post.questions?.[0];
        return subs.map(sub => ({ name: nameOf(more, sub.studentId) || nameOf(names, sub.studentId), answer: question ? sub.answer[question.id] ?? null : null }));
    }

    router.patch('/classes/:id/posts/:postId', small, authed(async (req, res, viewer) => {
        const loaded = await loadPost(req, res, viewer, 'edit');
        if (!loaded) return;
        const result = await postFields(req.body || {}, loaded, viewer, loaded.post);
        if (result.error) return fail(res, result.error === 'forbidden' ? 403 : result.error === 'alreadyPublished' ? 409 : 400, result.error);
        const wasPublished = loaded.post.status === 'published';
        const post = await store.updatePost(loaded.post.id, result.fields);
        if (!wasPublished && post.status === 'published') await notifyPublished(post);
        res.json({ post: postJson(post, loaded.perms, await people([post.authorId]), {}, viewer.id) });
    }));

    // A student who can't open a document attached to their work asks the teachers for access. Teachers' Classroom then
    // shares it (or makes the student's copy) the next time it opens the class.
    router.post('/classes/:id/posts/:postId/access-request', small, authed(async (req, res, viewer) => {
        const loaded = await loadPost(req, res, viewer);
        if (!loaded) return;
        const { post, perms } = loaded;
        if (!perms.student || post.status !== 'published') return fail(res, 403, 'forbidden');
        const itemId = req.body?.itemId;
        if (!ID.test(itemId || '') || !(post.attachments || []).some(item => item.type === 'drive' && item.itemId === itemId)) return fail(res, 400, 'invalidRequest');
        await store.notify(await store.teacherIds(post.classId), post.classId, 'accessRequest', post.id, { title: post.title, student: viewer.displayName || viewer.email.split('@')[0], className: loaded.cls.name });
        res.json({ ok: true });
    }));

    router.delete('/classes/:id/posts/:postId', authed(async (req, res, viewer) => {
        const loaded = await loadPost(req, res, viewer, 'edit');
        if (!loaded) return;
        await store.deletePost(loaded.post.id);
        res.json({ ok: true });
    }));

    router.post('/classes/:id/posts/:postId/comments', small, authed(async (req, res, viewer) => {
        const loaded = await loadPost(req, res, viewer);
        if (!loaded) return;
        if (!loaded.perms.comment || loaded.post.status !== 'published') return fail(res, 403, loaded.perms.muted ? 'muted' : 'forbidden');
        const body = cleanText(req.body?.body, 5000, { multiline: true, required: true });
        if (!body) return fail(res, 400, 'invalidRequest');
        const comment = await store.addComment(loaded.cls.id, loaded.post.id, viewer.id, body);
        res.status(201).json({ comment: { id: comment.id, author: { id: viewer.id, name: viewer.displayName || viewer.email.split('@')[0] }, body: comment.body, createdAt: comment.createdAt, mine: true } });
    }));
    router.delete('/classes/:id/posts/:postId/comments/:commentId', authed(async (req, res, viewer) => {
        const loaded = await loadPost(req, res, viewer);
        if (!loaded) return;
        const comment = ID.test(req.params.commentId || '') && await store.getComment(req.params.commentId);
        if (!comment || comment.postId !== loaded.post.id) return fail(res, 404, 'notFound');
        if (comment.authorId !== viewer.id && !loaded.perms.teach) return fail(res, 403, 'forbidden');
        await store.deleteComment(comment.id);
        res.json({ ok: true });
    }));

    /* ---------------------------------------------------------------- submissions */
    async function submissionJson(post, submission, viewer) {
        const comments = await store.privateComments(submission.id);
        const names = await people([submission.studentId, ...comments.map(comment => comment.authorId)]);
        const { status, late } = L.workStatus(post, submission, now());
        const returned = submission.state === 'returned';
        const forStudent = viewer.id === submission.studentId;
        return {
            submission: {
                id: submission.id, studentId: submission.studentId, student: nameOf(names, submission.studentId), state: submission.state, status, late,
                turnedInAt: submission.turnedInAt, returnedAt: submission.returnedAt,
                grade: forStudent && !returned ? null : submission.grade,
                draftGrade: forStudent ? undefined : submission.draftGrade,
                autoScore: forStudent && !returned ? undefined : submission.autoScore,
                rubricScores: forStudent && !returned ? null : submission.rubricScores,
                feedback: forStudent && !returned ? '' : submission.feedback,
                attachments: submission.attachments || [], answer: submission.answer,
            },
            privateComments: comments.map(comment => ({ id: comment.id, author: { id: comment.authorId, name: nameOf(names, comment.authorId) }, body: comment.body, createdAt: comment.createdAt, mine: comment.authorId === viewer.id })),
        };
    }

    router.get('/classes/:id/posts/:postId/submissions', authed(async (req, res, viewer) => {
        const loaded = await loadPost(req, res, viewer);
        if (!loaded) return;
        if (!loaded.perms.seeAllWork) return fail(res, 403, 'forbidden');
        const { post } = loaded;
        const students = (await store.studentIds(post.classId)).filter(id => L.isAssignedTo(post, id));
        const subs = new Map((await store.submissionsForPost(post.id)).map(sub => [sub.studentId, sub]));
        const names = await people(students);
        res.json({
            submissions: students.map(id => {
                const sub = subs.get(id);
                const { status, late } = L.workStatus(post, sub, now());
                return { studentId: id, student: nameOf(names, id), email: names.get(id)?.email || '', state: sub?.state || 'assigned', status, late, turnedInAt: sub?.turnedInAt || null, returnedAt: sub?.returnedAt || null, grade: sub?.grade ?? null, draftGrade: sub?.draftGrade ?? null, autoScore: sub?.autoScore ?? null, attachments: sub?.attachments || [] };
            }).sort((a, b) => a.student.localeCompare(b.student)),
        });
    }));

    async function targetSubmission(req, res, viewer, loaded) {
        const studentId = req.params.studentId;
        if (!ACCOUNT_ID.test(studentId || '')) { fail(res, 404, 'notFound'); return null; }
        if (studentId !== viewer.id && !loaded.perms.seeAllWork) { fail(res, 404, 'notFound'); return null; }
        const membership = await store.member(loaded.cls.id, studentId);
        if (!membership || membership.role !== 'student' || !L.isAssignedTo(loaded.post, studentId) || !L.WORK_KINDS.has(loaded.post.kind)) { fail(res, 404, 'notFound'); return null; }
        return store.ensureSubmission(loaded.cls.id, loaded.post.id, studentId);
    }

    router.get('/classes/:id/posts/:postId/submissions/:studentId', authed(async (req, res, viewer) => {
        const loaded = await loadPost(req, res, viewer);
        if (!loaded) return;
        const submission = await targetSubmission(req, res, viewer, loaded);
        if (!submission) return;
        res.json(await submissionJson(loaded.post, submission, viewer));
    }));

    // The student's own work: save attachments and answers (not allowed while turned in).
    router.put('/classes/:id/posts/:postId/submission', small, authed(async (req, res, viewer) => {
        const loaded = await loadPost(req, res, viewer);
        if (!loaded) return;
        if (!loaded.perms.student || !L.WORK_KINDS.has(loaded.post.kind) || loaded.post.status !== 'published') return fail(res, 403, 'forbidden');
        if (loaded.perms.archived) return fail(res, 409, 'archived');
        const submission = await store.ensureSubmission(loaded.cls.id, loaded.post.id, viewer.id);
        if (submission.state === 'turned_in') return fail(res, 409, 'alreadyTurnedIn');
        const fields = {};
        if (req.body?.attachments !== undefined) {
            const attachments = cleanAttachments(req.body.attachments);
            if (!attachments) return fail(res, 400, 'invalidRequest');
            fields.attachments = attachments;
        }
        if (req.body?.answer !== undefined) {
            const answer = cleanAnswer(loaded.post, req.body.answer);
            if (answer === false) return fail(res, 400, 'invalidRequest');
            fields.answer = answer;
        }
        const updated = await store.updateSubmission(submission.id, fields);
        res.json(await submissionJson(loaded.post, updated, viewer));
    }));

    router.post('/classes/:id/posts/:postId/submission/turn-in', small, authed(async (req, res, viewer) => {
        const loaded = await loadPost(req, res, viewer);
        if (!loaded) return;
        const { post } = loaded;
        if (!loaded.perms.student || !L.WORK_KINDS.has(post.kind) || post.status !== 'published') return fail(res, 403, 'forbidden');
        if (loaded.perms.archived) return fail(res, 409, 'archived');
        if (post.options?.acceptLate === false && post.dueAt && now() > post.dueAt) return fail(res, 409, 'closed');
        const submission = await store.ensureSubmission(loaded.cls.id, post.id, viewer.id);
        if (submission.state === 'turned_in') return fail(res, 409, 'alreadyTurnedIn');
        const fields = { state: 'turned_in', turnedInAt: now() };
        if (req.body?.answer !== undefined) {
            const answer = cleanAnswer(post, req.body.answer);
            if (answer === false) return fail(res, 400, 'invalidRequest');
            fields.answer = answer;
        }
        const answer = fields.answer !== undefined ? fields.answer : submission.answer;
        if ((post.kind === 'question' || post.kind === 'quiz') && (!answer || !Object.keys(answer).length)) return fail(res, 400, 'answerRequired');
        if (post.questions?.length) {
            const { score, complete } = L.scoreQuiz(post.questions, answer);
            fields.autoScore = score;
            if (complete && post.points && submission.draftGrade === null) fields.draftGrade = Math.min(score, post.points);
        }
        const updated = await store.updateSubmission(submission.id, fields);
        await store.notify(await store.teacherIds(post.classId), post.classId, 'turnedIn', post.id, { title: post.title, student: viewer.displayName || viewer.email.split('@')[0], className: loaded.cls.name });
        res.json(await submissionJson(post, updated, viewer));
    }));

    router.post('/classes/:id/posts/:postId/submission/unsubmit', small, authed(async (req, res, viewer) => {
        const loaded = await loadPost(req, res, viewer);
        if (!loaded) return;
        const { post } = loaded;
        if (!loaded.perms.student || !L.WORK_KINDS.has(post.kind)) return fail(res, 403, 'forbidden');
        if (loaded.perms.archived) return fail(res, 409, 'archived');
        if (post.options?.allowUnsubmit === false) return fail(res, 403, 'unsubmitNotAllowed');
        const submission = await store.ensureSubmission(loaded.cls.id, post.id, viewer.id);
        if (submission.state !== 'turned_in') return fail(res, 409, 'notTurnedIn');
        const updated = await store.updateSubmission(submission.id, { state: 'assigned', turnedInAt: null });
        res.json(await submissionJson(post, updated, viewer));
    }));

    router.post('/classes/:id/posts/:postId/submissions/:studentId/private-comments', small, authed(async (req, res, viewer) => {
        const loaded = await loadPost(req, res, viewer);
        if (!loaded) return;
        if (loaded.perms.admin || loaded.perms.archived) return fail(res, loaded.perms.archived ? 409 : 403, loaded.perms.archived ? 'archived' : 'forbidden');
        const submission = await targetSubmission(req, res, viewer, loaded);
        if (!submission) return;
        const body = cleanText(req.body?.body, 5000, { multiline: true, required: true });
        if (!body) return fail(res, 400, 'invalidRequest');
        const comment = await store.addPrivateComment(submission.id, viewer.id, body);
        const recipients = viewer.id === submission.studentId ? await store.teacherIds(loaded.cls.id) : [submission.studentId];
        await store.notify(recipients.filter(id => id !== viewer.id), loaded.cls.id, 'privateComment', loaded.post.id, { title: loaded.post.title, className: loaded.cls.name, ...(viewer.id === submission.studentId ? { studentId: viewer.id } : {}) });
        res.status(201).json({ comment: { id: comment.id, author: { id: viewer.id, name: viewer.displayName || viewer.email.split('@')[0] }, body, createdAt: comment.createdAt, mine: true } });
    }));

    // Teacher grading: draft grade, feedback, and rubric scores. Students see them only after the work is returned.
    router.patch('/classes/:id/posts/:postId/submissions/:studentId', small, authed(async (req, res, viewer) => {
        const loaded = await loadPost(req, res, viewer, 'grade');
        if (!loaded) return;
        const submission = await targetSubmission(req, res, viewer, loaded);
        if (!submission) return;
        const body = req.body || {};
        const fields = {};
        const gradeValue = value => {
            if (value === null || value === '') return null;
            const number = Number(value);
            return Number.isFinite(number) && number >= 0 && number <= 100000 ? Math.round(number * 100) / 100 : undefined;
        };
        if (body.draftGrade !== undefined) { const value = gradeValue(body.draftGrade); if (value === undefined) return fail(res, 400, 'invalidRequest'); fields.draftGrade = value; }
        if (body.grade !== undefined) {
            const value = gradeValue(body.grade);
            if (value === undefined || submission.state !== 'returned') return fail(res, 400, 'invalidRequest');
            fields.grade = value;
        }
        if (body.feedback !== undefined) { const feedback = cleanText(body.feedback, 10000, { multiline: true }); if (feedback === null) return fail(res, 400, 'invalidRequest'); fields.feedback = feedback; }
        if (body.rubricScores !== undefined) {
            const rubric = loaded.post.rubric || [];
            const scores = body.rubricScores;
            if (!scores || typeof scores !== 'object' || Array.isArray(scores)) return fail(res, 400, 'invalidRequest');
            const clean = {};
            let total = 0;
            for (const [criterionId, levelId] of Object.entries(scores)) {
                const criterion = rubric.find(item => item.id === criterionId);
                const level = criterion?.levels.find(item => item.id === levelId);
                if (!level) return fail(res, 400, 'invalidRequest');
                clean[criterionId] = levelId;
                total += level.points;
            }
            fields.rubricScores = clean;
            if (body.draftGrade === undefined && Object.keys(clean).length === rubric.length && rubric.length) {
                const max = rubricMax(rubric);
                fields.draftGrade = loaded.post.points && max ? Math.round((total / max) * loaded.post.points * 100) / 100 : total;
            }
        }
        const updated = await store.updateSubmission(submission.id, fields);
        if (fields.grade !== undefined) await store.notify([submission.studentId], loaded.cls.id, 'gradeUpdated', loaded.post.id, { title: loaded.post.title, className: loaded.cls.name });
        res.json(await submissionJson(loaded.post, updated, viewer));
    }));

    router.post('/classes/:id/posts/:postId/return', small, authed(async (req, res, viewer) => {
        const loaded = await loadPost(req, res, viewer, 'grade');
        if (!loaded) return;
        const ids = Array.isArray(req.body?.studentIds) ? [...new Set(req.body.studentIds.map(String))] : [];
        if (!ids.length || ids.some(id => !ACCOUNT_ID.test(id))) return fail(res, 400, 'invalidRequest');
        const students = (await store.studentIds(loaded.cls.id)).filter(id => L.isAssignedTo(loaded.post, id));
        if (ids.some(id => !students.includes(id))) return fail(res, 400, 'invalidRequest');
        const t = now();
        for (const id of ids) {
            const submission = await store.ensureSubmission(loaded.cls.id, loaded.post.id, id);
            const grade = submission.draftGrade !== null && submission.draftGrade !== undefined ? submission.draftGrade : submission.grade;
            await store.updateSubmission(submission.id, { state: 'returned', returnedAt: t, grade: L.GRADED_KINDS.has(loaded.post.kind) ? grade ?? null : null });
        }
        await store.notify(ids, loaded.cls.id, 'returned', loaded.post.id, { title: loaded.post.title, className: loaded.cls.name });
        res.json({ ok: true, returned: ids.length });
    }));

    /* ---------------------------------------------------------------- grades */
    async function gradebook(loaded, viewer) {
        const { cls, settings, perms } = loaded;
        const posts = (await store.postsFor(cls.id)).filter(post => post.status === 'published' && L.WORK_KINDS.has(post.kind))
            .sort((a, b) => (a.dueAt || a.publishedAt) - (b.dueAt || b.publishedAt));
        const categories = await store.categories(cls.id);
        const everyone = await store.studentIds(cls.id);
        const students = perms.seeAllWork ? everyone : everyone.filter(id => id === viewer.id);
        const subs = (await store.submissionsForClass(cls.id)).filter(sub => students.includes(sub.studentId));
        const names = await people(students);
        const t = now();
        const rows = students.map(id => {
            const cells = {};
            const grades = new Map();
            for (const post of posts) {
                if (!L.isAssignedTo(post, id)) { cells[post.id] = null; continue; }
                const sub = subs.find(item => item.postId === post.id && item.studentId === id);
                const { status, late } = L.workStatus(post, sub, t);
                const returned = sub?.state === 'returned';
                const value = returned ? sub.grade : null;
                cells[post.id] = { status, late, grade: value, ...(perms.seeAllWork ? { draftGrade: sub?.draftGrade ?? null } : {}) };
                grades.set(post.id, { value, status });
            }
            const overall = L.overallGrade({ method: settings.gradeMethod, posts: posts.filter(post => L.isAssignedTo(post, id)), grades, categories, missingCountsZero: settings.missingCountsZero, now: t });
            return { studentId: id, student: nameOf(names, id), email: perms.seeAllWork ? names.get(id)?.email || '' : undefined, cells, overall: perms.seeAllWork || settings.showOverall ? overall : null };
        }).sort((a, b) => a.student.localeCompare(b.student));
        return {
            method: settings.gradeMethod, showOverall: settings.showOverall, categories,
            posts: posts.map(post => ({ id: post.id, title: post.title, kind: post.kind, points: post.points, dueAt: post.dueAt, categoryId: post.categoryId || null })),
            rows,
        };
    }
    router.get('/classes/:id/grades', authed(async (req, res, viewer) => {
        const loaded = await access(req, res, viewer, req.params.id);
        if (!loaded) return;
        res.json(await gradebook(loaded, viewer));
    }));
    router.get('/classes/:id/grades.csv', authed(async (req, res, viewer) => {
        const loaded = await access(req, res, viewer, req.params.id);
        if (!loaded) return;
        if (!loaded.perms.seeAllWork) return fail(res, 403, 'forbidden');
        const book = await gradebook(loaded, viewer);
        // Column headings come from the client (translated); the defaults are only used without them.
        const label = (key, fallback) => cleanText(req.query[key], 100) || fallback;
        const header = [label('student', 'Student'), label('email', 'Email'), label('overall', 'Overall'), ...book.posts.map(post => `${post.title}${post.points ? ` (${post.points})` : ''}`)];
        const statusLabel = status => cleanText(req.query['s_' + status], 60) || '';
        const rows = book.rows.map(row => [row.student, row.email, row.overall === null ? '' : row.overall + '%', ...book.posts.map(post => {
            const cell = row.cells[post.id];
            if (!cell) return '';
            if (cell.grade !== null && cell.grade !== undefined) return cell.grade;
            return statusLabel(cell.status);
        })]);
        const name = (loaded.cls.name || 'class').replace(/[\\/:*?"<>|]+/g, '_').slice(0, 80);
        res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(name)}.csv` }).send(L.toCsv([header, ...rows]));
    }));

    /* ---------------------------------------------------------------- calendar */
    function eventJson(event) {
        return { id: event.id, classId: event.classId, title: event.title, startsAt: event.startsAt, endsAt: event.endsAt, recurrence: event.recurrence, repeatUntil: event.repeatUntil, location: event.location, meetLink: event.meetLink };
    }
    router.get('/classes/:id/events', authed(async (req, res, viewer) => {
        const loaded = await access(req, res, viewer, req.params.id);
        if (!loaded) return;
        const events = await store.eventsFor([loaded.cls.id]);
        const posts = (await store.postsFor(loaded.cls.id)).filter(post => post.status === 'published' && post.dueAt && L.WORK_KINDS.has(post.kind) && visiblePost(post, viewer, loaded.perms));
        res.json({ events: events.map(eventJson), due: posts.map(post => ({ id: post.id, title: post.title, dueAt: post.dueAt, kind: post.kind })) });
    }));
    router.post('/classes/:id/events', small, authed(async (req, res, viewer) => {
        const loaded = await access(req, res, viewer, req.params.id, 'manage');
        if (!loaded) return;
        const body = req.body || {};
        const title = cleanText(body.title, 300, { required: true });
        const startsAt = finiteTime(body.startsAt), endsAt = finiteTime(body.endsAt);
        const recurrence = body.recurrence || 'none';
        const repeatUntil = finiteTime(body.repeatUntil);
        const location = cleanText(body.location, 500);
        const meetLink = body.meetLink || '';
        if (!title || !startsAt || !endsAt || endsAt < startsAt || !['none', 'daily', 'weekdays', 'weekly', 'biweekly', 'monthly'].includes(recurrence) || repeatUntil === undefined || location === null ||
            (meetLink && (typeof meetLink !== 'string' || meetLink.length > 500 || !isWebUrl(meetLink)))) return fail(res, 400, 'invalidRequest');
        const event = await store.createEvent(loaded.cls.id, viewer.id, { title, startsAt, endsAt, recurrence, repeatUntil, location, meetLink });
        res.status(201).json({ event: eventJson(event) });
    }));
    router.delete('/classes/:id/events/:eventId', authed(async (req, res, viewer) => {
        const loaded = await access(req, res, viewer, req.params.id, 'manage');
        if (!loaded) return;
        const event = ID.test(req.params.eventId || '') && await store.getEvent(req.params.eventId);
        if (!event || event.classId !== loaded.cls.id) return fail(res, 404, 'notFound');
        await store.deleteEvent(event.id);
        res.json({ ok: true });
    }));

    // Every due date and class event in the viewer's active classes, for Munetios Calendar or any calendar app.
    router.get('/calendar.ics', authed(async (req, res, viewer) => {
        const classes = (await store.classesFor(viewer.id)).filter(cls => !cls.archivedAt);
        const byId = new Map(classes.map(cls => [cls.id, cls]));
        const ids = classes.map(cls => cls.id);
        await publishDue(ids);
        const [posts, events] = await Promise.all([store.postsForClasses(ids), store.eventsFor(ids)]);
        const origin = (() => { try { return expectedBrowserOrigin(req, env); } catch { return ''; } })();
        const items = [];
        for (const post of posts) {
            const cls = byId.get(post.classId);
            if (!post.dueAt || !L.WORK_KINDS.has(post.kind)) continue;
            if (cls.myRole === 'student' && !L.isAssignedTo(post, viewer.id)) continue;
            items.push({ uid: 'due-' + post.id, title: `${post.title} · ${cls.name}`, startsAt: post.dueAt, endsAt: post.dueAt + 30 * 60 * 1000, url: origin ? `${origin}/classroom/#/c/${cls.id}/a/${post.id}` : '' });
        }
        for (const event of events) {
            const cls = byId.get(event.classId);
            items.push({ uid: 'event-' + event.id, title: `${event.title} · ${cls.name}`, startsAt: event.startsAt, endsAt: event.endsAt, recurrence: event.recurrence, repeatUntil: event.repeatUntil, location: event.meetLink || event.location, url: event.meetLink || '' });
        }
        res.set({ 'Content-Type': 'text/calendar; charset=utf-8', 'Content-Disposition': 'attachment; filename="munetios-classroom.ics"' }).send(L.toIcs(items));
    }));

    /* ---------------------------------------------------------------- files */
    router.get('/classes/:id/files', authed(async (req, res, viewer) => {
        const loaded = await access(req, res, viewer, req.params.id);
        if (!loaded) return;
        const posts = (await store.postsFor(loaded.cls.id)).filter(post => visiblePost(post, viewer, loaded.perms) && post.attachments?.length);
        const files = [];
        for (const post of posts) for (const attachment of attachmentsFor(post.attachments, loaded.perms, viewer.id)) files.push({ ...attachment, postId: post.id, postTitle: post.title, kind: post.kind, addedAt: post.publishedAt || post.createdAt });
        if (loaded.perms.student) {
            const subs = await store.submissionsForStudent(viewer.id, [loaded.cls.id]);
            for (const sub of subs) {
                const full = await store.getSubmission(sub.postId, viewer.id);
                const post = posts.find(item => item.id === sub.postId) || await store.getPost(sub.postId);
                for (const attachment of full?.attachments || []) files.push({ ...attachment, postId: sub.postId, postTitle: post?.title || '', kind: 'submission', addedAt: full.updatedAt });
            }
        }
        res.json({ files: files.sort((a, b) => b.addedAt - a.addedAt), driveFolderId: loaded.perms.teach ? loaded.cls.driveFolderId || '' : '' });
    }));

    /* ---------------------------------------------------------------- notifications */
    router.get('/notifications', authed(async (req, res, viewer) => {
        const list = await store.notifications(viewer.id, 100);
        res.json({ notifications: list.map(item => ({ id: item.id, classId: item.classId, kind: item.kind, postId: item.postId, data: item.data || {}, createdAt: item.createdAt, read: Boolean(item.readAt) })), unread: await store.unreadCount(viewer.id) });
    }));
    router.post('/notifications/read', small, authed(async (req, res, viewer) => {
        const ids = req.body?.ids === 'all' ? 'all' : Array.isArray(req.body?.ids) ? req.body.ids.filter(id => ID.test(String(id))) : null;
        if (!ids) return fail(res, 400, 'invalidRequest');
        await store.markRead(viewer.id, ids);
        res.json({ unread: await store.unreadCount(viewer.id) });
    }));

    /* ---------------------------------------------------------------- schools */
    async function schoolAdmin(req, res, viewer) {
        const school = ID.test(req.params.id || '') && await store.getSchool(req.params.id);
        if (!school || (await store.schoolRole(school.id, viewer.id)) !== 'admin') { fail(res, 404, 'notFound'); return null; }
        return school;
    }
    router.post('/schools', small, authed(async (req, res, viewer) => {
        if ((await store.getProfile(viewer.id))?.role !== 'teacher') return fail(res, 403, 'teachersOnly');
        const name = cleanText(req.body?.name, 200, { required: true });
        if (!name) return fail(res, 400, 'invalidRequest');
        const school = await store.createSchool(viewer.id, name);
        res.status(201).json({ school: { id: school.id, name: school.name, role: 'admin', teachersOnly: Boolean(school.teachersOnly) } });
    }));
    router.get('/schools/:id', authed(async (req, res, viewer) => {
        const school = await schoolAdmin(req, res, viewer);
        if (!school) return;
        const [members, classes] = await Promise.all([store.schoolMembers(school.id), store.classesInSchool(school.id)]);
        const names = await people([...members.map(member => member.accountId), ...classes.map(cls => cls.ownerId)]);
        const counts = new Map();
        for (const cls of classes) counts.set(cls.id, (await store.studentIds(cls.id)).length);
        res.json({
            school: { id: school.id, name: school.name, teachersOnly: Boolean(school.teachersOnly) },
            members: members.map(member => ({ id: member.accountId, name: nameOf(names, member.accountId), email: names.get(member.accountId)?.email || '', role: member.role, addedAt: member.addedAt })),
            classes: classes.map(cls => ({ id: cls.id, name: cls.name, section: cls.section, owner: nameOf(names, cls.ownerId), students: counts.get(cls.id), archived: Boolean(cls.archivedAt), color: cls.color })),
        });
    }));
    router.patch('/schools/:id', small, authed(async (req, res, viewer) => {
        const school = await schoolAdmin(req, res, viewer);
        if (!school) return;
        const name = req.body?.name === undefined ? school.name : cleanText(req.body.name, 200, { required: true });
        const teachersOnly = req.body?.teachersOnly === undefined ? Boolean(school.teachersOnly) : req.body.teachersOnly;
        if (!name || typeof teachersOnly !== 'boolean') return fail(res, 400, 'invalidRequest');
        await store.updateSchool(school.id, { name, teachersOnly });
        res.json({ school: { id: school.id, name, teachersOnly } });
    }));
    router.post('/schools/:id/members', small, authed(async (req, res, viewer) => {
        const school = await schoolAdmin(req, res, viewer);
        if (!school) return;
        const email = String(req.body?.email || '').trim().toLowerCase();
        const role = req.body?.role;
        if (!['admin', 'teacher', 'student'].includes(role) || !EMAIL.test(email) || email.length > 254) return fail(res, 400, 'invalidRequest');
        const account = await lookupAccountByEmail(email);
        if (!account) return fail(res, 404, 'noAccount');
        const id = String(account.id);
        if (id === viewer.id && role !== 'admin') return fail(res, 400, 'invalidRequest');
        await store.setSchoolMember(school.id, id, role);
        if (role === 'student' && school.teachersOnly && (await store.getProfile(id))?.role !== 'teacher') await store.setProfile(id, 'student');
        if (role !== 'student' && !(await store.getProfile(id))) await store.setProfile(id, 'teacher');
        res.status(201).json({ ok: true, id });
    }));
    router.delete('/schools/:id/members/:accountId', authed(async (req, res, viewer) => {
        const school = await schoolAdmin(req, res, viewer);
        if (!school) return;
        const id = req.params.accountId;
        if (!ACCOUNT_ID.test(id || '')) return fail(res, 404, 'notFound');
        const members = await store.schoolMembers(school.id);
        const target = members.find(member => member.accountId === id);
        if (!target) return fail(res, 404, 'notFound');
        if (target.role === 'admin' && members.filter(member => member.role === 'admin').length === 1) return fail(res, 409, 'lastAdmin');
        await store.removeSchoolMember(school.id, id);
        res.json({ ok: true });
    }));

    router.use((error, req, res, next) => {
        if (res.headersSent) return next(error);
        if (error.type === 'entity.too.large') return fail(res, 413, 'tooLarge');
        if (error.type === 'entity.parse.failed') return fail(res, 400, 'invalidRequest');
        console.error('Munetios Classroom request failed.', error.code || error.name);
        return fail(res, 500, 'serverError');
    });

    return router;
}

module.exports = { createClassroomRouter, mergeSettings, DEFAULT_SETTINGS, BANNERS };
