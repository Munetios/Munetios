'use strict';
/*
 * Munetios Classroom data access. Authorization lives in router.js; every function here trusts its caller.
 * Rows come back in camelCase with JSON columns parsed. Private text is sealed with crypto.js before it is stored.
 */
const { randomBytes } = require('node:crypto');

const JOIN_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
const JSON_COLUMNS = new Set(['settings', 'webfilter', 'assignees', 'attachments', 'rubric', 'questions', 'options', 'rubric_scores', 'data']);
const TIMESTAMP_COLUMNS = new Set([
    'added_at', 'archived_at', 'created_at', 'due_at', 'ends_at', 'joined_at', 'published_at',
    'read_at', 'repeat_until', 'returned_at', 'scheduled_at', 'starts_at', 'turned_in_at', 'updated_at',
]);

const newId = () => randomBytes(12).toString('base64url');
function newJoinCode() {
    const bytes = randomBytes(7);
    return [...bytes].map(byte => JOIN_ALPHABET[byte % JOIN_ALPHABET.length]).join('');
}
const camel = name => name.replace(/_([a-z])/g, (m, c) => c.toUpperCase());
function mapRow(row) {
    if (!row) return null;
    const out = {};
    for (const [key, value] of Object.entries(row)) {
        if (JSON_COLUMNS.has(key)) {
            try { out[camel(key)] = value ? JSON.parse(value) : null; } catch { out[camel(key)] = null; }
        } else if (TIMESTAMP_COLUMNS.has(key) && typeof value === 'string' && /^-?\d+$/.test(value)) {
            out[camel(key)] = Number(value);
        } else out[camel(key)] = typeof value === 'bigint' ? Number(value) : value;
    }
    return out;
}
const json = value => (value === undefined || value === null ? null : JSON.stringify(value));
const placeholders = list => list.map(() => '?').join(', ');

function createClassroomStore({ db, crypto, now = () => Date.now() }) {
    const all = async (sql, params) => (await db.all(sql, params)).map(mapRow);
    const one = async (sql, params) => (await all(sql, params))[0] || null;

    /* ------------------------------------------------------------ profiles */
    const getProfile = accountId => one('SELECT * FROM classroom_profiles WHERE account_id = ?', [accountId]);
    async function setProfile(accountId, role) {
        const t = now();
        await db.run(db.upsert('classroom_profiles', ['account_id', 'role', 'created_at', 'updated_at'], ['account_id'], 'role = EXCLUDED_role, updated_at = EXCLUDED_updated_at'), [accountId, role, t, t]);
        return getProfile(accountId);
    }

    /* ------------------------------------------------------------ schools */
    async function createSchool(accountId, name) {
        const id = newId();
        const t = now();
        await db.tx(async tx => {
            await tx.run('INSERT INTO classroom_schools (id, name, teachers_only, created_by, created_at) VALUES (?, ?, 1, ?, ?)', [id, name, accountId, t]);
            await tx.run('INSERT INTO classroom_school_members (school_id, account_id, role, added_at) VALUES (?, ?, ?, ?)', [id, accountId, 'admin', t]);
        });
        return getSchool(id);
    }
    const getSchool = id => one('SELECT * FROM classroom_schools WHERE id = ?', [id]);
    const updateSchool = (id, { name, teachersOnly }) => db.run('UPDATE classroom_schools SET name = ?, teachers_only = ? WHERE id = ?', [name, teachersOnly ? 1 : 0, id]);
    const schoolRole = async (schoolId, accountId) => (await one('SELECT role FROM classroom_school_members WHERE school_id = ? AND account_id = ?', [schoolId, accountId]))?.role || null;
    const schoolsFor = accountId => all('SELECT s.*, m.role AS my_role FROM classroom_schools s JOIN classroom_school_members m ON m.school_id = s.id WHERE m.account_id = ? ORDER BY s.name', [accountId]);
    const schoolMembers = schoolId => all('SELECT * FROM classroom_school_members WHERE school_id = ? ORDER BY added_at', [schoolId]);
    async function setSchoolMember(schoolId, accountId, role) {
        await db.run(db.upsert('classroom_school_members', ['school_id', 'account_id', 'role', 'added_at'], ['school_id', 'account_id'], 'role = EXCLUDED_role'), [schoolId, accountId, role, now()]);
    }
    const removeSchoolMember = (schoolId, accountId) => db.run('DELETE FROM classroom_school_members WHERE school_id = ? AND account_id = ?', [schoolId, accountId]);
    const classesInSchool = schoolId => all('SELECT * FROM classroom_classes WHERE school_id = ? ORDER BY name', [schoolId]);
    const studentSchools = async accountId => (await all("SELECT school_id FROM classroom_school_members WHERE account_id = ? AND role = 'student'", [accountId])).map(row => row.schoolId);

    /* ------------------------------------------------------------ classes */
    async function createClass(ownerId, fields) {
        const id = newId();
        const t = now();
        for (let attempt = 0; attempt < 8; attempt++) {
            const code = newJoinCode();
            try {
                await db.tx(async tx => {
                    await tx.run(`INSERT INTO classroom_classes (id, owner_id, school_id, name, section, subject, room, description, color, banner, join_code, join_enabled, settings, created_at, updated_at)
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`,
                    [id, ownerId, fields.schoolId || null, fields.name, fields.section, fields.subject, fields.room, fields.description, fields.color, fields.banner, code, json(fields.settings), t, t]);
                    await tx.run('INSERT INTO classroom_members (class_id, account_id, role, muted, joined_at) VALUES (?, ?, ?, 0, ?)', [id, ownerId, 'teacher', t]);
                });
                return getClass(id);
            } catch (error) {
                if (!/unique|duplicate/i.test(String(error.message || error.code))) throw error;
            }
        }
        throw new Error('joinCodeExhausted');
    }
    const getClass = id => one('SELECT * FROM classroom_classes WHERE id = ?', [id]);
    const getClassByCode = code => one('SELECT * FROM classroom_classes WHERE join_code = ?', [code]);
    async function updateClass(id, fields) {
        const columns = { name: 'name', section: 'section', subject: 'subject', room: 'room', description: 'description', color: 'color', banner: 'banner', joinEnabled: 'join_enabled', meetLink: 'meet_link', driveFolderId: 'drive_folder_id', schoolId: 'school_id' };
        const sets = [], values = [];
        for (const [key, column] of Object.entries(columns)) if (fields[key] !== undefined) { sets.push(`${column} = ?`); values.push(typeof fields[key] === 'boolean' ? Number(fields[key]) : fields[key]); }
        if (fields.settings !== undefined) { sets.push('settings = ?'); values.push(json(fields.settings)); }
        if (fields.webfilter !== undefined) { sets.push('webfilter = ?'); values.push(json(fields.webfilter)); }
        if (!sets.length) return getClass(id);
        sets.push('updated_at = ?'); values.push(now());
        await db.run(`UPDATE classroom_classes SET ${sets.join(', ')} WHERE id = ?`, [...values, id]);
        return getClass(id);
    }
    async function resetJoinCode(id) {
        for (let attempt = 0; attempt < 8; attempt++) {
            try {
                await db.run('UPDATE classroom_classes SET join_code = ?, updated_at = ? WHERE id = ?', [newJoinCode(), now(), id]);
                return getClass(id);
            } catch (error) {
                if (!/unique|duplicate/i.test(String(error.message || error.code))) throw error;
            }
        }
        throw new Error('joinCodeExhausted');
    }
    const setArchived = (id, archived) => db.run('UPDATE classroom_classes SET archived_at = ?, updated_at = ? WHERE id = ?', [archived ? now() : null, now(), id]);
    async function deleteClass(id) {
        await db.tx(async tx => {
            const submissions = await tx.all('SELECT id FROM classroom_submissions WHERE class_id = ?', [id]);
            for (let i = 0; i < submissions.length; i += 200) {
                const batch = submissions.slice(i, i + 200).map(row => row.id);
                await tx.run(`DELETE FROM classroom_private_comments WHERE submission_id IN (${placeholders(batch)})`, batch);
            }
            for (const table of ['classroom_submissions', 'classroom_comments', 'classroom_posts', 'classroom_topics', 'classroom_categories', 'classroom_events', 'classroom_invites', 'classroom_members', 'classroom_notifications']) {
                await tx.run(`DELETE FROM ${table} WHERE class_id = ?`, [id]);
            }
            await tx.run('DELETE FROM classroom_classes WHERE id = ?', [id]);
        });
    }
    const classesFor = accountId => all('SELECT c.*, m.role AS my_role, m.muted AS my_muted FROM classroom_classes c JOIN classroom_members m ON m.class_id = c.id WHERE m.account_id = ? ORDER BY c.created_at DESC', [accountId]);

    /* ------------------------------------------------------------ members */
    const member = (classId, accountId) => one('SELECT * FROM classroom_members WHERE class_id = ? AND account_id = ?', [classId, accountId]);
    const members = classId => all('SELECT * FROM classroom_members WHERE class_id = ? ORDER BY joined_at', [classId]);
    const studentIds = async classId => (await all("SELECT account_id FROM classroom_members WHERE class_id = ? AND role = 'student'", [classId])).map(row => row.accountId);
    const teacherIds = async classId => (await all("SELECT account_id FROM classroom_members WHERE class_id = ? AND role IN ('teacher', 'coteacher')", [classId])).map(row => row.accountId);
    async function addMember(classId, accountId, role) {
        await db.run(`${db.insertIgnore} INTO classroom_members (class_id, account_id, role, muted, joined_at) VALUES (?, ?, ?, 0, ?)`, [classId, accountId, role, now()]);
        return member(classId, accountId);
    }
    const removeMember = (classId, accountId) => db.run('DELETE FROM classroom_members WHERE class_id = ? AND account_id = ?', [classId, accountId]);
    const setMuted = (classId, accountId, muted) => db.run('UPDATE classroom_members SET muted = ? WHERE class_id = ? AND account_id = ?', [muted ? 1 : 0, classId, accountId]);
    async function transferOwner(classId, fromId, toId) {
        await db.tx(async tx => {
            await tx.run("UPDATE classroom_members SET role = 'coteacher' WHERE class_id = ? AND account_id = ?", [classId, fromId]);
            await tx.run("UPDATE classroom_members SET role = 'teacher' WHERE class_id = ? AND account_id = ?", [classId, toId]);
            await tx.run('UPDATE classroom_classes SET owner_id = ?, updated_at = ? WHERE id = ?', [toId, now(), classId]);
        });
    }

    /* ------------------------------------------------------------ invitations */
    async function createInvite(classId, email, role, invitedBy) {
        await db.run(db.upsert('classroom_invites', ['id', 'class_id', 'email', 'role', 'invited_by', 'created_at'], ['class_id', 'email'], 'role = EXCLUDED_role, invited_by = EXCLUDED_invited_by, created_at = EXCLUDED_created_at'),
            [newId(), classId, email, role, invitedBy, now()]);
        return one('SELECT * FROM classroom_invites WHERE class_id = ? AND email = ?', [classId, email]);
    }
    const invitesFor = classId => all('SELECT * FROM classroom_invites WHERE class_id = ? ORDER BY created_at', [classId]);
    const invitesForEmail = email => all('SELECT i.*, c.name AS class_name, c.section AS class_section, c.color AS class_color FROM classroom_invites i JOIN classroom_classes c ON c.id = i.class_id WHERE i.email = ? AND c.archived_at IS NULL ORDER BY i.created_at DESC', [email]);
    const getInvite = id => one('SELECT * FROM classroom_invites WHERE id = ?', [id]);
    const deleteInvite = id => db.run('DELETE FROM classroom_invites WHERE id = ?', [id]);

    /* ------------------------------------------------------------ topics and grade categories */
    const topics = classId => all('SELECT * FROM classroom_topics WHERE class_id = ? ORDER BY position, name', [classId]);
    async function createTopic(classId, name) {
        const id = newId();
        const position = (await one('SELECT COUNT(*) AS n FROM classroom_topics WHERE class_id = ?', [classId]))?.n || 0;
        await db.run('INSERT INTO classroom_topics (id, class_id, name, position) VALUES (?, ?, ?, ?)', [id, classId, name, Number(position)]);
        return one('SELECT * FROM classroom_topics WHERE id = ?', [id]);
    }
    const getTopic = id => one('SELECT * FROM classroom_topics WHERE id = ?', [id]);
    const updateTopic = (id, name, position) => db.run('UPDATE classroom_topics SET name = ?, position = ? WHERE id = ?', [name, position, id]);
    async function deleteTopic(classId, id) {
        await db.tx(async tx => {
            await tx.run('UPDATE classroom_posts SET topic_id = NULL WHERE class_id = ? AND topic_id = ?', [classId, id]);
            await tx.run('DELETE FROM classroom_topics WHERE id = ? AND class_id = ?', [id, classId]);
        });
    }
    const categories = classId => all('SELECT * FROM classroom_categories WHERE class_id = ? ORDER BY name', [classId]);
    async function replaceCategories(classId, list) {
        await db.tx(async tx => {
            const existing = (await tx.all('SELECT id FROM classroom_categories WHERE class_id = ?', [classId])).map(row => row.id);
            const keep = new Set(list.filter(item => item.id && existing.includes(item.id)).map(item => item.id));
            for (const id of existing) if (!keep.has(id)) {
                await tx.run('UPDATE classroom_posts SET category_id = NULL WHERE class_id = ? AND category_id = ?', [classId, id]);
                await tx.run('DELETE FROM classroom_categories WHERE id = ?', [id]);
            }
            for (const item of list) {
                if (item.id && keep.has(item.id)) await tx.run('UPDATE classroom_categories SET name = ?, weight = ? WHERE id = ?', [item.name, item.weight, item.id]);
                else await tx.run('INSERT INTO classroom_categories (id, class_id, name, weight) VALUES (?, ?, ?, ?)', [newId(), classId, item.name, item.weight]);
            }
        });
        return categories(classId);
    }

    /* ------------------------------------------------------------ posts */
    const POST_FIELDS = { kind: 'kind', title: 'title', body: 'body', topicId: 'topic_id', categoryId: 'category_id', points: 'points', dueAt: 'due_at', status: 'status', scheduledAt: 'scheduled_at', publishedAt: 'published_at' };
    const POST_JSON = { assignees: 'assignees', attachments: 'attachments', rubric: 'rubric', questions: 'questions', options: 'options' };
    async function createPost(classId, authorId, fields) {
        const id = newId();
        const t = now();
        await db.run(`INSERT INTO classroom_posts (id, class_id, author_id, kind, title, body, topic_id, category_id, points, due_at, status, scheduled_at, published_at, assignees, attachments, rubric, questions, options, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [id, classId, authorId, fields.kind, fields.title, fields.body, fields.topicId, fields.categoryId, fields.points, fields.dueAt, fields.status, fields.scheduledAt, fields.status === 'published' ? t : null,
            json(fields.assignees), json(fields.attachments), json(fields.rubric), json(fields.questions), json(fields.options), t, t]);
        return getPost(id);
    }
    const getPost = id => one('SELECT * FROM classroom_posts WHERE id = ?', [id]);
    async function updatePost(id, fields) {
        const sets = [], values = [];
        for (const [key, column] of Object.entries(POST_FIELDS)) if (fields[key] !== undefined) { sets.push(`${column} = ?`); values.push(fields[key]); }
        for (const [key, column] of Object.entries(POST_JSON)) if (fields[key] !== undefined) { sets.push(`${column} = ?`); values.push(json(fields[key])); }
        sets.push('updated_at = ?'); values.push(now());
        await db.run(`UPDATE classroom_posts SET ${sets.join(', ')} WHERE id = ?`, [...values, id]);
        return getPost(id);
    }
    const postsFor = classId => all('SELECT * FROM classroom_posts WHERE class_id = ? ORDER BY COALESCE(published_at, scheduled_at, created_at) DESC', [classId]);
    const postsForClasses = classIds => classIds.length ? all(`SELECT * FROM classroom_posts WHERE class_id IN (${placeholders(classIds)}) AND status = 'published'`, classIds) : Promise.resolve([]);
    async function deletePost(id) {
        await db.tx(async tx => {
            const submissions = (await tx.all('SELECT id FROM classroom_submissions WHERE post_id = ?', [id])).map(row => row.id);
            for (let i = 0; i < submissions.length; i += 200) {
                const batch = submissions.slice(i, i + 200);
                await tx.run(`DELETE FROM classroom_private_comments WHERE submission_id IN (${placeholders(batch)})`, batch);
            }
            await tx.run('DELETE FROM classroom_submissions WHERE post_id = ?', [id]);
            await tx.run('DELETE FROM classroom_comments WHERE post_id = ?', [id]);
            await tx.run('DELETE FROM classroom_notifications WHERE post_id = ?', [id]);
            await tx.run('DELETE FROM classroom_posts WHERE id = ?', [id]);
        });
    }
    // Scheduled posts whose time has come. The caller publishes them (and sends notifications).
    const duePosts = (classIds, time) => classIds.length
        ? all(`SELECT * FROM classroom_posts WHERE status = 'scheduled' AND scheduled_at <= ? AND class_id IN (${placeholders(classIds)})`, [time, ...classIds])
        : all("SELECT * FROM classroom_posts WHERE status = 'scheduled' AND scheduled_at <= ?", [time]);
    async function markPublished(id, time) {
        const result = await db.run("UPDATE classroom_posts SET status = 'published', published_at = ?, updated_at = ? WHERE id = ? AND status = 'scheduled'", [time, time, id]);
        return result.changes > 0;
    }

    /* ------------------------------------------------------------ class comments */
    async function addComment(classId, postId, authorId, body) {
        const id = newId();
        await db.run('INSERT INTO classroom_comments (id, class_id, post_id, author_id, body, created_at) VALUES (?, ?, ?, ?, ?, ?)', [id, classId, postId, authorId, body, now()]);
        return one('SELECT * FROM classroom_comments WHERE id = ?', [id]);
    }
    const comments = postId => all('SELECT * FROM classroom_comments WHERE post_id = ? ORDER BY created_at', [postId]);
    const commentCounts = async classId => Object.fromEntries((await all('SELECT post_id, COUNT(*) AS n FROM classroom_comments WHERE class_id = ? GROUP BY post_id', [classId])).map(row => [row.postId, Number(row.n)]));
    const getComment = id => one('SELECT * FROM classroom_comments WHERE id = ?', [id]);
    const deleteComment = id => db.run('DELETE FROM classroom_comments WHERE id = ?', [id]);

    /* ------------------------------------------------------------ submissions */
    function openSubmission(row) {
        if (!row) return null;
        const context = column => `submission:${row.id}:${column}`;
        return { ...row, answer: row.answer ? JSON.parse(crypto.open(row.answer, context('answer'))) : null, feedback: crypto.open(row.feedback, context('feedback')) };
    }
    async function ensureSubmission(classId, postId, studentId) {
        await db.run(`${db.insertIgnore} INTO classroom_submissions (id, class_id, post_id, student_id, state, updated_at) VALUES (?, ?, ?, ?, 'assigned', ?)`, [newId(), classId, postId, studentId, now()]);
        return getSubmission(postId, studentId);
    }
    const getSubmission = async (postId, studentId) => openSubmission(await one('SELECT * FROM classroom_submissions WHERE post_id = ? AND student_id = ?', [postId, studentId]));
    const submissionsForPost = async postId => (await all('SELECT * FROM classroom_submissions WHERE post_id = ?', [postId])).map(openSubmission);
    const submissionsForClass = async classId => (await all('SELECT id, post_id, student_id, state, turned_in_at, returned_at, grade, draft_grade, auto_score, updated_at FROM classroom_submissions WHERE class_id = ?', [classId]));
    const submissionsForStudent = (studentId, classIds) => classIds.length
        ? all(`SELECT id, class_id, post_id, student_id, state, turned_in_at, returned_at, grade, draft_grade, updated_at FROM classroom_submissions WHERE student_id = ? AND class_id IN (${placeholders(classIds)})`, [studentId, ...classIds])
        : Promise.resolve([]);
    async function updateSubmission(id, fields) {
        const sets = [], values = [];
        const plain = { state: 'state', turnedInAt: 'turned_in_at', returnedAt: 'returned_at', grade: 'grade', draftGrade: 'draft_grade', autoScore: 'auto_score' };
        for (const [key, column] of Object.entries(plain)) if (fields[key] !== undefined) { sets.push(`${column} = ?`); values.push(fields[key]); }
        if (fields.attachments !== undefined) { sets.push('attachments = ?'); values.push(json(fields.attachments)); }
        if (fields.rubricScores !== undefined) { sets.push('rubric_scores = ?'); values.push(json(fields.rubricScores)); }
        if (fields.answer !== undefined) { sets.push('answer = ?'); values.push(fields.answer === null ? null : crypto.seal(JSON.stringify(fields.answer), `submission:${id}:answer`)); }
        if (fields.feedback !== undefined) { sets.push('feedback = ?'); values.push(crypto.seal(fields.feedback, `submission:${id}:feedback`)); }
        sets.push('updated_at = ?'); values.push(now());
        await db.run(`UPDATE classroom_submissions SET ${sets.join(', ')} WHERE id = ?`, [...values, id]);
        return openSubmission(await one('SELECT * FROM classroom_submissions WHERE id = ?', [id]));
    }

    /* ------------------------------------------------------------ private comments */
    async function addPrivateComment(submissionId, authorId, body) {
        const id = newId();
        await db.run('INSERT INTO classroom_private_comments (id, submission_id, author_id, body, created_at) VALUES (?, ?, ?, ?, ?)', [id, submissionId, authorId, crypto.seal(body, `private:${id}`), now()]);
        return { id, submissionId, authorId, body, createdAt: now() };
    }
    const privateComments = async submissionId => (await all('SELECT * FROM classroom_private_comments WHERE submission_id = ? ORDER BY created_at', [submissionId]))
        .map(row => ({ ...row, body: crypto.open(row.body, `private:${row.id}`) }));

    /* ------------------------------------------------------------ class events */
    async function createEvent(classId, createdBy, fields) {
        const id = newId();
        await db.run('INSERT INTO classroom_events (id, class_id, title, starts_at, ends_at, recurrence, repeat_until, location, meet_link, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
            [id, classId, fields.title, fields.startsAt, fields.endsAt, fields.recurrence, fields.repeatUntil, fields.location, fields.meetLink, createdBy, now()]);
        return one('SELECT * FROM classroom_events WHERE id = ?', [id]);
    }
    const eventsFor = classIds => classIds.length ? all(`SELECT * FROM classroom_events WHERE class_id IN (${placeholders(classIds)}) ORDER BY starts_at`, classIds) : Promise.resolve([]);
    const getEvent = id => one('SELECT * FROM classroom_events WHERE id = ?', [id]);
    const deleteEvent = id => db.run('DELETE FROM classroom_events WHERE id = ?', [id]);

    /* ------------------------------------------------------------ notifications */
    async function notify(accountIds, classId, kind, postId, data) {
        const t = now();
        for (const accountId of new Set(accountIds)) {
            await db.run('INSERT INTO classroom_notifications (id, account_id, class_id, kind, post_id, data, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', [newId(), accountId, classId, kind, postId || null, json(data || {}), t]);
        }
    }
    const notifications = (accountId, limit = 50) => all(`SELECT * FROM classroom_notifications WHERE account_id = ? ORDER BY created_at DESC LIMIT ${Math.max(1, Math.min(200, Number(limit) || 50))}`, [accountId]);
    const unreadCount = async accountId => Number((await one('SELECT COUNT(*) AS n FROM classroom_notifications WHERE account_id = ? AND read_at IS NULL', [accountId]))?.n || 0);
    async function markRead(accountId, ids) {
        if (ids === 'all') return db.run('UPDATE classroom_notifications SET read_at = ? WHERE account_id = ? AND read_at IS NULL', [now(), accountId]);
        if (!ids.length) return { changes: 0 };
        return db.run(`UPDATE classroom_notifications SET read_at = ? WHERE account_id = ? AND id IN (${placeholders(ids)})`, [now(), accountId, ...ids]);
    }
    // Old read notifications are removed after 90 days.
    const pruneNotifications = () => db.run('DELETE FROM classroom_notifications WHERE read_at IS NOT NULL AND created_at < ?', [now() - 90 * 24 * 60 * 60 * 1000]);

    return {
        newId, getProfile, setProfile,
        createSchool, getSchool, updateSchool, schoolRole, schoolsFor, schoolMembers, setSchoolMember, removeSchoolMember, classesInSchool, studentSchools,
        createClass, getClass, getClassByCode, updateClass, resetJoinCode, setArchived, deleteClass, classesFor,
        member, members, studentIds, teacherIds, addMember, removeMember, setMuted, transferOwner,
        createInvite, invitesFor, invitesForEmail, getInvite, deleteInvite,
        topics, createTopic, getTopic, updateTopic, deleteTopic, categories, replaceCategories,
        createPost, getPost, updatePost, postsFor, postsForClasses, deletePost, duePosts, markPublished,
        addComment, comments, commentCounts, getComment, deleteComment,
        ensureSubmission, getSubmission, submissionsForPost, submissionsForClass, submissionsForStudent, updateSubmission,
        addPrivateComment, privateComments,
        createEvent, eventsFor, getEvent, deleteEvent,
        notify, notifications, unreadCount, markRead, pruneNotifications,
    };
}

module.exports = { createClassroomStore, newJoinCode, JOIN_ALPHABET };
