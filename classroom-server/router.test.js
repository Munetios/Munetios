'use strict';
/*
 * Munetios Classroom API tests: real HTTP requests against the router with SQLite (the Cloudflare dialect).
 * Accounts come from a stand-in for the Munetios Accounts session (x-test-account header), like the Drive tests.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { randomBytes } = require('node:crypto');
const express = require('express');
const { sqliteAdapter } = require('./db');
const { createClassroomCrypto } = require('./crypto');
const { createClassroomStore } = require('./store');
const { createClassroomRouter } = require('./router');
const L = require('./logic');

test('Classroom store normalizes MySQL timestamp strings without changing IDs or nulls', async () => {
    const epoch = 1796655600000;
    const db = { all: async () => [{
        id: '123456789012345678',
        published_at: String(epoch),
        created_at: String(epoch - 1000),
        due_at: null,
    }] };
    const store = createClassroomStore({ db });
    assert.deepEqual(await store.postsFor('class'), [{
        id: '123456789012345678',
        publishedAt: epoch,
        createdAt: epoch - 1000,
        dueAt: null,
    }]);
});

const accounts = {
    teacher: { id: '101', email: 'teacher@example.com', displayName: 'Ms. Rivera' },
    coteacher: { id: '102', email: 'co@example.com', displayName: 'Mr. Chen' },
    ana: { id: '201', email: 'ana@example.com', displayName: 'Ana' },
    ben: { id: '202', email: 'ben@example.com', displayName: 'Ben' },
    cara: { id: '203', email: 'cara@example.com', displayName: 'Cara' },
    admin: { id: '301', email: 'admin@example.com', displayName: 'Principal Park' },
    outsider: { id: '401', email: 'out@example.com', displayName: 'Outsider' },
};

async function setup() {
    const db = sqliteAdapter(':memory:');
    const time = { now: Date.parse('2026-12-07T15:00:00Z') };
    const store = createClassroomStore({ db, crypto: createClassroomCrypto(randomBytes(32)), now: () => time.now });
    const app = express();
    app.use('/api/classroom/v1', createClassroomRouter({
        store, env: { CLASSROOM_JOIN_RATE_LIMIT: '5' }, now: () => time.now,
        resolveAccount: async req => accounts[req.get('x-test-account')] || null,
        lookupAccountByEmail: async email => Object.values(accounts).find(account => account.email === email) || null,
        lookupPeople: async ids => Object.values(accounts).filter(account => ids.includes(account.id)),
    }));
    const server = http.createServer(app);
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const origin = `http://127.0.0.1:${server.address().port}`;
    async function call(method, url, { as, body, origin: sentOrigin = origin } = {}) {
        const headers = { origin: sentOrigin };
        if (as) headers['x-test-account'] = as;
        if (body !== undefined) headers['content-type'] = 'application/json';
        const response = await fetch(origin + '/api/classroom/v1' + url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
        const type = response.headers.get('content-type') || '';
        return { status: response.status, headers: response.headers, body: type.includes('json') ? await response.json() : await response.text() };
    }
    return { db, store, call, time, close: () => new Promise(resolve => { server.closeAllConnections?.(); server.close(resolve); }) };
}

async function classWithStudents(t) {
    await t.call('PUT', '/profile', { as: 'teacher', body: { role: 'teacher' } });
    const created = await t.call('POST', '/classes', { as: 'teacher', body: { name: 'Biology 101', section: 'Period 2', subject: 'Biology', room: '204' } });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const cls = created.body.class;
    for (const student of ['ana', 'ben']) {
        const joined = await t.call('POST', '/join', { as: student, body: { code: cls.joinCode.toUpperCase() } });
        assert.equal(joined.status, 201, JSON.stringify(joined.body));
        assert.equal(joined.body.class.role, 'student');
    }
    return cls;
}

test('requires a Munetios account and a same-origin JSON request', async () => {
    const t = await setup();
    try {
        assert.equal((await t.call('GET', '/bootstrap')).status, 401);
        assert.equal((await t.call('PUT', '/profile', { as: 'teacher', body: { role: 'teacher' }, origin: 'https://evil.example' })).status, 403);
        const boot = await t.call('GET', '/bootstrap', { as: 'teacher' });
        assert.equal(boot.status, 200);
        assert.equal(boot.body.profile, null);
        assert.equal(boot.body.canCreate, false);
    } finally { await t.close(); }
});

test('only teachers create classes; students join with a class code', async () => {
    const t = await setup();
    try {
        await t.call('PUT', '/profile', { as: 'ana', body: { role: 'student' } });
        assert.equal((await t.call('POST', '/classes', { as: 'ana', body: { name: 'Nope' } })).body.error, 'teachersOnly');
        const cls = await classWithStudents(t);
        assert.match(cls.joinCode, /^[a-z0-9]{7}$/);
        assert.equal((await t.call('POST', '/join', { as: 'cara', body: { code: 'zzzzzzz' } })).status, 404);
        const people = await t.call('GET', `/classes/${cls.id}/people`, { as: 'ana' });
        assert.deepEqual(people.body.students.map(s => s.name).sort(), ['Ana', 'Ben']);
        assert.equal(people.body.students.find(s => s.name === 'Ben').email, undefined, 'students do not see classmates\' email addresses');
        assert.deepEqual(people.body.invites, []);
        // Non-members can't see the class at all.
        assert.equal((await t.call('GET', `/classes/${cls.id}`, { as: 'outsider' })).status, 404);
        // Resetting the code stops the old one.
        const reset = await t.call('POST', `/classes/${cls.id}/code`, { as: 'teacher', body: {} });
        assert.notEqual(reset.body.joinCode, cls.joinCode);
        assert.equal((await t.call('POST', '/join', { as: 'cara', body: { code: cls.joinCode } })).status, 404);
        assert.equal((await t.call('POST', `/classes/${cls.id}/code`, { as: 'ana', body: {} })).status, 403);
    } finally { await t.close(); }
});

test('class codes are rate limited per account', async () => {
    const t = await setup();
    try {
        let last;
        for (let i = 0; i < 6; i++) last = await t.call('POST', '/join', { as: 'cara', body: { code: 'abcdefg' } });
        assert.equal(last.status, 429);
    } finally { await t.close(); }
});

test('assignment lifecycle: publish, submit, unsubmit, grade privately, return', async () => {
    const t = await setup();
    try {
        const cls = await classWithStudents(t);
        assert.equal((await t.call('POST', `/classes/${cls.id}/posts`, { as: 'ana', body: { kind: 'assignment', title: 'Hack' } })).status, 403);
        const due = t.time.now + 2 * 86400000;
        const created = await t.call('POST', `/classes/${cls.id}/posts`, { as: 'teacher', body: {
            kind: 'assignment', title: 'Cell diagram', body: '<p>Label the <b>parts</b><script>alert(1)</script> <a href="javascript:alert(1)">x</a> <a href="https://example.com">guide</a></p>',
            points: 20, dueAt: due, status: 'published', rubric: [{ title: 'Accuracy', levels: [{ title: 'Great', points: 10 }, { title: 'Needs work', points: 4 }] }, { title: 'Neatness', levels: [{ title: 'Neat', points: 10 }, { title: 'Messy', points: 2 }] }],
        } });
        assert.equal(created.status, 201, JSON.stringify(created.body));
        const post = created.body.post;
        assert.ok(!post.body.includes('script') && !post.body.includes('javascript:') && !post.body.includes('<b>'));
        assert.ok(post.body.includes('href="https://example.com"'));

        const notes = await t.call('GET', '/notifications', { as: 'ana' });
        assert.equal(notes.body.notifications[0].kind, 'posted');

        const view = await t.call('GET', `/classes/${cls.id}/posts/${post.id}`, { as: 'ana' });
        assert.equal(view.body.submission.status, 'assigned');
        const saved = await t.call('PUT', `/classes/${cls.id}/posts/${post.id}/submission`, { as: 'ana', body: { attachments: [{ type: 'link', url: 'https://example.com/ana', name: 'My diagram' }] } });
        assert.equal(saved.status, 200);
        const turned = await t.call('POST', `/classes/${cls.id}/posts/${post.id}/submission/turn-in`, { as: 'ana', body: {} });
        assert.equal(turned.body.submission.status, 'turned_in');
        assert.equal((await t.call('PUT', `/classes/${cls.id}/posts/${post.id}/submission`, { as: 'ana', body: { attachments: [] } })).body.error, 'alreadyTurnedIn');
        const unsubmitted = await t.call('POST', `/classes/${cls.id}/posts/${post.id}/submission/unsubmit`, { as: 'ana', body: {} });
        assert.equal(unsubmitted.body.submission.status, 'assigned');
        await t.call('POST', `/classes/${cls.id}/posts/${post.id}/submission/turn-in`, { as: 'ana', body: {} });

        // Ben can't see Ana's work; the teacher can.
        assert.equal((await t.call('GET', `/classes/${cls.id}/posts/${post.id}/submissions/201`, { as: 'ben' })).status, 404);
        assert.equal((await t.call('GET', `/classes/${cls.id}/posts/${post.id}/submissions`, { as: 'ben' })).status, 403);
        const list = await t.call('GET', `/classes/${cls.id}/posts/${post.id}/submissions`, { as: 'teacher' });
        assert.deepEqual(list.body.submissions.map(s => [s.student, s.status]), [['Ana', 'turned_in'], ['Ben', 'assigned']]);

        // Rubric scoring sets a draft grade; students don't see it before the work is returned.
        const rubric = created.body.post.rubric;
        const graded = await t.call('PATCH', `/classes/${cls.id}/posts/${post.id}/submissions/201`, { as: 'teacher', body: {
            rubricScores: { [rubric[0].id]: rubric[0].levels[0].id, [rubric[1].id]: rubric[1].levels[1].id }, feedback: 'Nice labels. Tidy the lines.',
        } });
        assert.equal(graded.body.submission.draftGrade, 12);
        const early = await t.call('GET', `/classes/${cls.id}/posts/${post.id}`, { as: 'ana' });
        assert.equal(early.body.submission.grade, null);
        assert.equal(early.body.submission.feedback, '');
        assert.equal(early.body.submission.draftGrade, undefined);

        await t.call('POST', `/classes/${cls.id}/posts/${post.id}/submissions/201/private-comments`, { as: 'teacher', body: { body: 'See me about the nucleus.' } });
        assert.equal((await t.call('POST', `/classes/${cls.id}/posts/${post.id}/submissions/201/private-comments`, { as: 'ben', body: { body: 'peek' } })).status, 404);

        const returned = await t.call('POST', `/classes/${cls.id}/posts/${post.id}/return`, { as: 'teacher', body: { studentIds: ['201'] } });
        assert.equal(returned.body.returned, 1);
        const after = await t.call('GET', `/classes/${cls.id}/posts/${post.id}`, { as: 'ana' });
        assert.equal(after.body.submission.status, 'graded');
        assert.equal(after.body.submission.grade, 12);
        assert.equal(after.body.submission.feedback, 'Nice labels. Tidy the lines.');
        assert.equal(after.body.privateComments[0].body, 'See me about the nucleus.');

        // Private text is encrypted at rest.
        const raw = await t.db.all('SELECT feedback FROM classroom_submissions WHERE student_id = ?', ['201']);
        assert.match(raw[0].feedback, /^v1\./);
        const rawComment = await t.db.all('SELECT body FROM classroom_private_comments');
        assert.ok(!rawComment[0].body.includes('nucleus'));

        // Ben's grades only show Ben. Teachers see everyone.
        const benGrades = await t.call('GET', `/classes/${cls.id}/grades`, { as: 'ben' });
        assert.deepEqual(benGrades.body.rows.map(r => r.student), ['Ben']);
        const teacherGrades = await t.call('GET', `/classes/${cls.id}/grades`, { as: 'teacher' });
        assert.equal(teacherGrades.body.rows.find(r => r.student === 'Ana').overall, 60);
        assert.equal((await t.call('GET', `/classes/${cls.id}/grades.csv`, { as: 'ben' })).status, 403);
        const csv = await t.call('GET', `/classes/${cls.id}/grades.csv?student=Alumno&s_assigned=Asignado`, { as: 'teacher' });
        assert.match(csv.body, /Alumno/);
        assert.match(csv.body, /Ana,ana@example.com,60%,12/);

        // Past the due date, Ben's work is missing.
        t.time.now = due + 1000;
        const benView = await t.call('GET', `/classes/${cls.id}/classwork`, { as: 'ben' });
        assert.equal(benView.body.statuses[post.id].status, 'missing');
        const late = await t.call('POST', `/classes/${cls.id}/posts/${post.id}/submission/turn-in`, { as: 'ben', body: {} });
        assert.equal(late.body.submission.status, 'late');
    } finally { await t.close(); }
});

test('quizzes are scored automatically and hide answers until returned', async () => {
    const t = await setup();
    try {
        const cls = await classWithStudents(t);
        const quiz = await t.call('POST', `/classes/${cls.id}/posts`, { as: 'teacher', body: {
            kind: 'quiz', title: 'Cells quiz', status: 'published',
            questions: [
                { type: 'choice', prompt: 'Powerhouse of the cell?', choices: ['Nucleus', 'Mitochondria'], correct: [1], points: 5 },
                { type: 'checkbox', prompt: 'Which have cell walls?', choices: ['Plants', 'Animals', 'Fungi'], correct: [0, 2], points: 5 },
                { type: 'short', prompt: 'Basic unit of life?', accepted: ['cell', 'the cell'], points: 2 },
            ],
        } });
        assert.equal(quiz.status, 201, JSON.stringify(quiz.body));
        assert.equal(quiz.body.post.points, 12);
        const view = await t.call('GET', `/classes/${cls.id}/posts/${quiz.body.post.id}`, { as: 'ana' });
        assert.ok(view.body.post.questions.every(q => q.correct === undefined && q.accepted === undefined));
        const [q1, q2, q3] = view.body.post.questions;
        assert.equal((await t.call('POST', `/classes/${cls.id}/posts/${quiz.body.post.id}/submission/turn-in`, { as: 'ana', body: {} })).body.error, 'answerRequired');
        const turned = await t.call('POST', `/classes/${cls.id}/posts/${quiz.body.post.id}/submission/turn-in`, { as: 'ana', body: { answer: { [q1.id]: 1, [q2.id]: [2, 0], [q3.id]: ' Cell ' } } });
        assert.equal(turned.status, 200);
        assert.equal(turned.body.submission.autoScore, undefined, 'students see their score after the work is returned');
        const teacherView = await t.call('GET', `/classes/${cls.id}/posts/${quiz.body.post.id}/submissions/201`, { as: 'teacher' });
        assert.equal(teacherView.body.submission.autoScore, 12);
        assert.equal(teacherView.body.submission.draftGrade, 12);
        await t.call('POST', `/classes/${cls.id}/posts/${quiz.body.post.id}/return`, { as: 'teacher', body: { studentIds: ['201'] } });
        const after = await t.call('GET', `/classes/${cls.id}/posts/${quiz.body.post.id}`, { as: 'ana' });
        assert.equal(after.body.submission.grade, 12);
        assert.deepEqual(after.body.post.questions[0].correct, [1]);
    } finally { await t.close(); }
});

test('drafts, scheduling, and individual assignments stay private to the right people', async () => {
    const t = await setup();
    try {
        const cls = await classWithStudents(t);
        const draft = await t.call('POST', `/classes/${cls.id}/posts`, { as: 'teacher', body: { kind: 'material', title: 'Draft notes', status: 'draft' } });
        assert.equal((await t.call('GET', `/classes/${cls.id}/posts/${draft.body.post.id}`, { as: 'ana' })).status, 404);
        assert.equal((await t.call('POST', `/classes/${cls.id}/posts`, { as: 'teacher', body: { kind: 'announcement', body: '<p>Hi</p>', status: 'scheduled', scheduledAt: t.time.now - 1 } })).body.error, 'invalidSchedule');
        const scheduled = await t.call('POST', `/classes/${cls.id}/posts`, { as: 'teacher', body: { kind: 'announcement', body: '<p>Field trip Friday</p>', status: 'scheduled', scheduledAt: t.time.now + 3600000 } });
        assert.equal((await t.call('GET', `/classes/${cls.id}/stream`, { as: 'ana' })).body.items.length, 0);
        t.time.now += 3600001;
        const stream = await t.call('GET', `/classes/${cls.id}/stream`, { as: 'ana' });
        assert.equal(stream.body.items[0].id, scheduled.body.post.id);
        const only = await t.call('POST', `/classes/${cls.id}/posts`, { as: 'teacher', body: { kind: 'assignment', title: 'Extra credit for Ben', status: 'published', assignees: { mode: 'some', students: ['202'] } } });
        assert.equal((await t.call('GET', `/classes/${cls.id}/posts/${only.body.post.id}`, { as: 'ana' })).status, 404);
        assert.equal((await t.call('GET', `/classes/${cls.id}/posts/${only.body.post.id}`, { as: 'ben' })).status, 200);
        assert.equal((await t.call('POST', `/classes/${cls.id}/posts`, { as: 'teacher', body: { kind: 'assignment', title: 'Bad', assignees: { mode: 'some', students: ['999'] } } })).status, 400);
    } finally { await t.close(); }
});

test('class comments, student posting permissions, and muting', async () => {
    const t = await setup();
    try {
        const cls = await classWithStudents(t);
        assert.equal((await t.call('POST', `/classes/${cls.id}/posts`, { as: 'ana', body: { kind: 'announcement', body: '<p>Study group?</p>' } })).status, 403);
        await t.call('PATCH', `/classes/${cls.id}`, { as: 'teacher', body: { settings: { studentPosts: 'posts' } } });
        const post = await t.call('POST', `/classes/${cls.id}/posts`, { as: 'ana', body: { kind: 'announcement', body: '<p>Study group?</p>' } });
        assert.equal(post.status, 201);
        assert.equal((await t.call('POST', `/classes/${cls.id}/posts/${post.body.post.id}/comments`, { as: 'ben', body: { body: 'Yes!' } })).status, 201);
        await t.call('PATCH', `/classes/${cls.id}/members/202`, { as: 'teacher', body: { muted: true } });
        assert.equal((await t.call('POST', `/classes/${cls.id}/posts/${post.body.post.id}/comments`, { as: 'ben', body: { body: 'Me too' } })).body.error, 'muted');
        assert.equal((await t.call('PATCH', `/classes/${cls.id}/members/201`, { as: 'ben', body: { muted: true } })).status, 403);
    } finally { await t.close(); }
});

test('invitations, co-teachers, ownership, archiving, and deletion', async () => {
    const t = await setup();
    try {
        const cls = await classWithStudents(t);
        const invited = await t.call('POST', `/classes/${cls.id}/invites`, { as: 'teacher', body: { role: 'coteacher', emails: ['co@example.com', 'cara@example.com'] } });
        assert.equal(invited.status, 201);
        const boot = await t.call('GET', '/bootstrap', { as: 'coteacher' });
        assert.equal(boot.body.invites[0].className, 'Biology 101');
        assert.equal((await t.call('POST', `/invites/${boot.body.invites[0].id}/accept`, { as: 'cara', body: {} })).status, 404, 'invites belong to their email address');
        await t.call('POST', `/invites/${boot.body.invites[0].id}/accept`, { as: 'coteacher', body: {} });
        const co = await t.call('GET', `/classes/${cls.id}`, { as: 'coteacher' });
        assert.equal(co.body.class.role, 'coteacher');
        assert.equal((await t.call('DELETE', `/classes/${cls.id}/members/101`, { as: 'coteacher' })).status, 404, 'the owner can\'t be removed');
        assert.equal((await t.call('DELETE', `/classes/${cls.id}`, { as: 'coteacher' })).status, 403);

        assert.equal((await t.call('POST', `/classes/${cls.id}/archive`, { as: 'ana', body: { archived: true } })).status, 403);
        await t.call('POST', `/classes/${cls.id}/archive`, { as: 'teacher', body: { archived: true } });
        assert.equal((await t.call('POST', `/classes/${cls.id}/posts`, { as: 'teacher', body: { kind: 'material', title: 'Late' } })).body.error, 'archived');
        assert.equal((await t.call('POST', '/join', { as: 'cara', body: { code: cls.joinCode } })).status, 404);
        await t.call('POST', `/classes/${cls.id}/archive`, { as: 'teacher', body: { archived: false } });
        assert.equal((await t.call('DELETE', `/classes/${cls.id}`, { as: 'teacher' })).body.error, 'archiveFirst');
        await t.call('POST', `/classes/${cls.id}/owner`, { as: 'teacher', body: { accountId: '102' } });
        assert.equal((await t.call('GET', `/classes/${cls.id}`, { as: 'coteacher' })).body.class.permissions.owner, true);
        await t.call('POST', `/classes/${cls.id}/archive`, { as: 'coteacher', body: { archived: true } });
        assert.equal((await t.call('DELETE', `/classes/${cls.id}`, { as: 'coteacher' })).status, 200);
        assert.equal((await t.call('GET', `/classes/${cls.id}`, { as: 'ana' })).status, 404);
    } finally { await t.close(); }
});

test('school administrators can see their school\'s classes but not post in them', async () => {
    const t = await setup();
    try {
        await t.call('PUT', '/profile', { as: 'admin', body: { role: 'teacher' } });
        const school = await t.call('POST', '/schools', { as: 'admin', body: { name: 'Lincoln High' } });
        assert.equal(school.status, 201);
        await t.call('POST', `/schools/${school.body.school.id}/members`, { as: 'admin', body: { email: 'teacher@example.com', role: 'teacher' } });
        await t.call('POST', `/schools/${school.body.school.id}/members`, { as: 'admin', body: { email: 'ana@example.com', role: 'student' } });
        assert.equal((await t.call('PUT', '/profile', { as: 'ana', body: { role: 'teacher' } })).body.error, 'schoolStudent');
        const cls = await t.call('POST', '/classes', { as: 'teacher', body: { name: 'Chemistry', schoolId: school.body.school.id } });
        assert.equal(cls.status, 201);
        const seen = await t.call('GET', `/classes/${cls.body.class.id}`, { as: 'admin' });
        assert.equal(seen.body.class.role, 'admin');
        assert.equal((await t.call('POST', `/classes/${cls.body.class.id}/posts`, { as: 'admin', body: { kind: 'material', title: 'x' } })).status, 403);
        assert.equal((await t.call('GET', `/schools/${school.body.school.id}`, { as: 'teacher' })).status, 404);
        const detail = await t.call('GET', `/schools/${school.body.school.id}`, { as: 'admin' });
        assert.equal(detail.body.classes[0].name, 'Chemistry');
        assert.equal((await t.call('DELETE', `/schools/${school.body.school.id}/members/301`, { as: 'admin' })).body.error, 'lastAdmin');
    } finally { await t.close(); }
});

test('calendar feed and dashboard list due work and class events', async () => {
    const t = await setup();
    try {
        const cls = await classWithStudents(t);
        await t.call('POST', `/classes/${cls.id}/posts`, { as: 'teacher', body: { kind: 'assignment', title: 'Lab report', status: 'published', dueAt: t.time.now + 86400000, points: 10 } });
        const event = await t.call('POST', `/classes/${cls.id}/events`, { as: 'teacher', body: { title: 'Lab day', startsAt: t.time.now + 3600000, endsAt: t.time.now + 7200000, recurrence: 'weekly', meetLink: 'https://beta.munetios.com/meet/abc-defg-hij' } });
        assert.equal(event.status, 201);
        const ics = await t.call('GET', '/calendar.ics', { as: 'ana' });
        assert.match(ics.body, /SUMMARY:Lab report · Biology 101/);
        assert.match(ics.body, /RRULE:FREQ=WEEKLY/);
        const dash = await t.call('GET', '/dashboard', { as: 'ana' });
        assert.equal(dash.body.upcoming[0].title, 'Lab report');
        assert.equal(dash.body.events[0].title, 'Lab day');
        assert.equal(dash.body.classes[0].students, 2);
    } finally { await t.close(); }
});

test('logic: sanitizer, CSV formula guard, and weighted grades', () => {
    assert.equal(L.sanitizeHtml('<p onclick="x">Hi <img src=x onerror=alert(1)><u>there</u></p>'), '<p>Hi <u>there</u></p>');
    assert.equal(L.sanitizeHtml('<a href=" JaVaScRiPt:alert(1)">x</a>'), 'x');
    assert.match(L.toCsv([['=HYPERLINK("x")']]), /'=HYPERLINK/);
    const posts = [{ id: 'a', kind: 'assignment', points: 10, categoryId: 'hw' }, { id: 'b', kind: 'quiz', points: 50, categoryId: 'tests' }];
    const grades = new Map([['a', { value: 10 }], ['b', { value: 25 }]]);
    const categories = [{ id: 'hw', weight: 25 }, { id: 'tests', weight: 75 }];
    assert.equal(L.overallGrade({ method: 'weighted', posts, grades, categories }), 62.5);
    assert.equal(L.overallGrade({ method: 'total', posts, grades, categories }), 58.33);
    assert.equal(L.overallGrade({ method: 'none', posts, grades, categories }), null);
});

test('works without CLASSROOM_MASTER_KEY, and a key added later still reads earlier text', () => {
    const { createClassroomCrypto, loadClassroomKey } = require('./crypto');
    assert.equal(loadClassroomKey({}, require('node:path').join(__dirname, 'no-such-key-file')), null);
    const plain = createClassroomCrypto(null);
    assert.equal(plain.encrypted, false);
    const stored = plain.seal('v1.2 looks great', 'submission:a:feedback');
    assert.equal(stored, 'p1.v1.2 looks great');
    assert.equal(plain.open(stored, 'submission:a:feedback'), 'v1.2 looks great');
    const keyed = createClassroomCrypto(randomBytes(32));
    assert.equal(keyed.open(stored, 'submission:a:feedback'), 'v1.2 looks great');
    const sealed = keyed.seal('Private note', 'private:b');
    assert.match(sealed, /^v1\./);
    assert.equal(keyed.open(sealed, 'private:b'), 'Private note');
    assert.throws(() => plain.open(sealed, 'private:b'), /CLASSROOM_MASTER_KEY_MISSING/);
    assert.throws(() => loadClassroomKey({ CLASSROOM_MASTER_KEY: 'not-hex' }), /CLASSROOM_MASTER_KEY_INVALID/);
});

test('document access: students see only their own copy, teachers keep who has access, and students can ask for access', async () => {
    const t = await setup();
    try {
        const cls = await classWithStudents(t);
        const people = await t.call('GET', `/classes/${cls.id}/people`, { as: 'teacher' });
        const ana = people.body.students.find(s => s.name === 'Ana').id, ben = people.body.students.find(s => s.name === 'Ben').id;
        const template = 'Tmpl0000000000000000aa', anaCopy = 'AnaCopy000000000000aaa', benCopy = 'BenCopy000000000000aaa', reading = 'Reading0000000000000aa';
        const created = await t.call('POST', `/classes/${cls.id}/posts`, { as: 'teacher', body: {
            kind: 'assignment', title: 'Essay', status: 'published', attachments: [
                { type: 'drive', itemId: template, name: 'Essay.mwrite', mode: 'copy', copies: { [ana]: anaCopy, [ben]: benCopy }, sharedWith: [ana, ben, ana, 'not-an-id'] },
                { type: 'drive', itemId: reading, name: 'Reading.mwrite', mode: 'view', sharedWith: [ana] },
            ],
        } });
        assert.equal(created.status, 201, JSON.stringify(created.body));
        const post = created.body.post;
        // Teachers see every copy and who has access (duplicates and invalid IDs dropped).
        assert.deepEqual(post.attachments[0].copies, { [ana]: anaCopy, [ben]: benCopy });
        assert.deepEqual(post.attachments[0].sharedWith, [ana, ben]);
        // A student sees only their own copy, and not who else has access.
        const asAna = await t.call('GET', `/classes/${cls.id}/posts/${post.id}`, { as: 'ana' });
        assert.deepEqual(asAna.body.post.attachments[0].copies, { [ana]: anaCopy });
        assert.equal(asAna.body.post.attachments[0].sharedWith, undefined);
        assert.equal(asAna.body.post.attachments[1].sharedWith, undefined);
        const work = await t.call('GET', `/classes/${cls.id}/classwork`, { as: 'ben' });
        assert.deepEqual(work.body.posts.find(p => p.id === post.id).attachments[0].copies, { [ben]: benCopy });
        const files = await t.call('GET', `/classes/${cls.id}/files`, { as: 'ben' });
        assert.ok(!JSON.stringify(files.body).includes(anaCopy), 'students never see a classmate\'s copy');
        // Teachers keep access lists up to date when students are added later.
        const patched = await t.call('PATCH', `/classes/${cls.id}/posts/${post.id}`, { as: 'teacher', body: { attachments: [{ ...post.attachments[0] }, { ...post.attachments[1], sharedWith: [ana, ben] }] } });
        assert.equal(patched.status, 200, JSON.stringify(patched.body));
        assert.deepEqual(patched.body.post.attachments[1].sharedWith, [ana, ben]);
        // Asking for access notifies the teachers; only students may ask, and only for this post's files.
        assert.equal((await t.call('POST', `/classes/${cls.id}/posts/${post.id}/access-request`, { as: 'ana', body: { itemId: 'Unknown0000000000000aa' } })).status, 400);
        assert.equal((await t.call('POST', `/classes/${cls.id}/posts/${post.id}/access-request`, { as: 'teacher', body: { itemId: template } })).status, 403);
        assert.equal((await t.call('POST', `/classes/${cls.id}/posts/${post.id}/access-request`, { as: 'outsider', body: { itemId: template } })).status, 404);
        const asked = await t.call('POST', `/classes/${cls.id}/posts/${post.id}/access-request`, { as: 'ana', body: { itemId: template } });
        assert.equal(asked.status, 200, JSON.stringify(asked.body));
        const notes = await t.call('GET', '/notifications', { as: 'teacher' });
        const note = notes.body.notifications.find(n => n.kind === 'accessRequest');
        assert.ok(note, 'the teacher is notified');
        assert.equal(note.postId, post.id);
        assert.equal(note.data.student, 'Ana');
    } finally { await t.close(); }
});
