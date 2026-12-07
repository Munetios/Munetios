'use strict';
/*
 * Munetios Classroom browser test: the real app and API in Chrome, with SQLite and stand-in accounts
 * (a test_account cookie instead of a Munetios session), so no account database is touched.
 *   CLASSROOM_PLAYWRIGHT_MODULE=<path to playwright> npm run test:classroom:browser
 * Covers: role choice, creating a class, an assignment with a rubric, a student joining with the class code,
 * turning work in, grading with the rubric, returning, the student seeing the grade, privacy between students,
 * and the signed-out redirect to the public overview.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const http = require('node:http');
const { randomBytes } = require('node:crypto');
const express = require('express');
const { sqliteAdapter } = require('./db');
const { createClassroomCrypto } = require('./crypto');
const { createClassroomStore } = require('./store');
const { createClassroomRouter } = require('./router');

const ROOT = path.join(__dirname, '..');
const accounts = {
    teacher: { id: '101', email: 'rivera@example.com', displayName: 'Ms. Rivera' },
    ana: { id: '201', email: 'ana@example.com', displayName: 'Ana Lopez' },
    ben: { id: '202', email: 'ben@example.com', displayName: 'Ben Okafor' },
};
const cookieAccount = req => accounts[/(?:^|;\s*)test_account=(\w+)/.exec(req.get('cookie') || '')?.[1]] || null;
let server, origin, chromium;

before(async () => {
    chromium = require(process.env.CLASSROOM_PLAYWRIGHT_MODULE || 'playwright').chromium;
    const store = createClassroomStore({ db: sqliteAdapter(':memory:'), crypto: createClassroomCrypto(randomBytes(32)) });
    const app = express();
    app.get('/api/auth/session', (req, res) => { const account = cookieAccount(req); res.json({ account, accounts: [], ...(account ? {} : { sessionRevoked: false }) }); });
    app.get('/api/auth/appearance', (req, res) => res.status(401).json({ error: 'signedOut' }));
    app.post('/api/auth/signout', (req, res) => res.json({ ok: true }));
    app.use('/api/classroom/v1', createClassroomRouter({
        store, env: {},
        resolveAccount: async req => cookieAccount(req),
        lookupAccountByEmail: async email => Object.values(accounts).find(a => a.email === email) || null,
        lookupPeople: async ids => Object.values(accounts).filter(a => ids.includes(a.id)),
    }));
    app.use('/api', (req, res) => res.status(404).json({ error: 'notFound' }));
    app.get('/classroom/overview', (req, res) => res.sendFile(path.join(ROOT, 'classroom', 'overview.html')));
    app.use(express.static(ROOT, { dotfiles: 'ignore' }));
    server = http.createServer(app);
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    origin = `http://127.0.0.1:${server.address().port}`;
});
after(() => new Promise(resolve => { server?.closeAllConnections?.(); server ? server.close(resolve) : resolve(); }));

async function page(browser, who) {
    const context = await browser.newContext({ viewport: { width: 1360, height: 900 } });
    if (who) await context.addCookies([{ name: 'test_account', value: who, url: origin }]);
    const p = await context.newPage();
    p.errors = [];
    p.on('pageerror', error => p.errors.push(error.message));
    p.on('console', message => { if (message.type() === 'error' && !/401|404/.test(message.text())) p.errors.push(message.text()); });
    return p;
}
const shot = async (p, name) => { if (process.env.CLASSROOM_SHOTS) { await p.waitForTimeout(400); await p.screenshot({ path: path.join(process.env.CLASSROOM_SHOTS, name + '.png') }); } };
const toast = (p, text) => p.locator('.mu-toast', { hasText: text }).first().waitFor({ timeout: 8000 });

test('teacher and student complete an assignment end to end', async () => {
    const browser = await chromium.launch({ channel: 'chrome' }).catch(() => chromium.launch());
    try {
        // Signed out → public overview.
        const visitor = await page(browser, null);
        await visitor.goto(origin + '/classroom/');
        await visitor.waitForURL(/\/classroom\/overview/, { timeout: 10000 });
        await visitor.getByRole('heading', { level: 1 }).waitFor();

        const teacher = await page(browser, 'teacher');
        await teacher.goto(origin + '/classroom/');
        await teacher.getByRole('button', { name: /I'm a teacher/ }).click();
        await toast(teacher, 'Changes saved.');
        await teacher.getByRole('button', { name: 'Create class' }).first().click();
        await teacher.locator('.mu-modal input[name="name"]').fill('Biology 101');
        await teacher.locator('.mu-modal input[name="section"]').fill('Period 2');
        await teacher.locator('.mu-modal [data-ok]').click();
        await toast(teacher, 'Classroom created.');
        await teacher.locator('.cr-banner-title', { hasText: 'Biology 101' }).waitFor();
        const code = (await teacher.locator('.cr-code-value').textContent()).trim();
        assert.match(code, /^[a-z0-9]{7}$/);
        await shot(teacher, 'class-stream');

        await teacher.locator('[data-compose]').click();
        const announcement = teacher.getByRole('textbox', { name: 'Announcement', exact: true });
        await announcement.fill('Important reminder');
        await announcement.press('ControlOrMeta+a');
        await teacher.getByRole('button', { name: 'Bold', exact: true }).click();
        await teacher.locator('.cr-composer-form').getByRole('button', { name: 'Post', exact: true }).click();
        await toast(teacher, 'Announcement posted.');
        const boldReminder = teacher.locator('.cr-stream-items .cr-rich strong', { hasText: 'Important reminder' });
        await boldReminder.waitFor();
        assert.equal(await boldReminder.evaluate(element => getComputedStyle(element).fontWeight), '700');

        // Assignment with a rubric.
        await teacher.getByRole('tab', { name: 'Classwork' }).click();
        await teacher.locator('[data-create]').click();
        await teacher.getByRole('menuitem', { name: 'Assignment' }).click();
        await teacher.locator('input[name="title"]').fill('Cell diagram');
        await teacher.locator('.cr-editor-area').fill('Label every part of the cell.');
        await teacher.locator('input[name="points"]').fill('20');
        await teacher.locator('[data-add-criterion]').click();
        await teacher.locator('[data-ctitle]').fill('Accuracy');
        await teacher.locator('button[type="submit"]', { hasText: 'Assign' }).click();
        await toast(teacher, 'Assignment published.');
        await teacher.locator('#postTitle', { hasText: 'Cell diagram' }).waitFor();
        await shot(teacher, 'post-teacher');

        // Students join with the code.
        for (const who of ['ana', 'ben']) {
            const s = await page(browser, who);
            await s.goto(origin + '/classroom/');
            await s.getByRole('button', { name: /I'm a student/ }).click();
            await toast(s, 'Changes saved.');
            await s.goto(origin + '/classroom/#/join/' + code);
            await s.locator('.mu-modal [data-ok]').click();
            await toast(s, 'Classroom joined.');
            await s.locator('.cr-banner-title', { hasText: 'Biology 101' }).waitFor();
            if (who === 'ana') {
                await s.getByRole('tab', { name: 'Classwork' }).click();
                await s.getByRole('link', { name: /Cell diagram/ }).click();
                await s.locator('#crYourWork').waitFor();
                await s.locator('#crYourWork [data-turn-in]').click();
                await s.locator('.mu-modal [data-ok]').click();
                await toast(s, 'Assignment turned in.');
                await s.locator('#crYourWork .mu-badge', { hasText: 'Turned in' }).waitFor();
                await s.locator('#crPrivate input').fill('I finished early.');
                await s.locator('#crPrivate button[type="submit"]').click();
                await s.locator('#crPrivate', { hasText: 'I finished early.' }).waitFor();
                await shot(s, 'post-student');
            }
            assert.deepEqual(s.errors, [], `${who} page errors`);
            await s.context().close();
        }

        // Teacher grades with the rubric and returns.
        await teacher.reload();
        await teacher.getByRole('link', { name: 'Review work' }).click();
        await teacher.getByRole('link', { name: 'Ana Lopez' }).click();
        await teacher.locator('#crPrivate', { hasText: 'I finished early.' }).waitFor();
        await teacher.locator('[data-criterion]').selectOption({ index: 1 });
        await teacher.locator('[data-feedback]').fill('Great labels.');
        await shot(teacher, 'grading');
        await teacher.locator('[data-return]').click();
        await toast(teacher, 'Assignment returned.');
        assert.deepEqual(teacher.errors, [], 'teacher page errors');
        await teacher.goto(origin + '/classroom/#/'); await teacher.locator('.cr-class-card').first().waitFor(); await shot(teacher, 'dashboard');
        await teacher.locator('.cr-class-card a.cr-class-banner').first().click(); await teacher.getByRole('tab', { name: 'Grades' }).click(); await teacher.locator('.cr-gradebook tbody tr').first().waitFor(); await shot(teacher, 'gradebook');
        await teacher.getByRole('tab', { name: 'Settings' }).click(); await teacher.locator('#set-appearance').waitFor(); await shot(teacher, 'settings');

        const timestamp = Date.now();
        await teacher.route('**/api/classroom/v1/classes/*/stream', async route => {
            const response = await route.fetch();
            const data = await response.json();
            const announcement = { kind: 'announcement', author: { id: accounts.teacher.id, name: accounts.teacher.displayName }, attachments: [], comments: 0 };
            data.items.unshift(
                { ...announcement, id: 'numeric-date', body: '<p>Numeric timestamp</p>', publishedAt: timestamp },
                { ...announcement, id: 'mysql-date', body: '<p>MySQL timestamp</p>', publishedAt: String(timestamp) },
                { ...announcement, id: 'legacy-date', body: '<p>Legacy timestamp</p>', publishedAt: 'invalid', createdAt: timestamp },
                { ...announcement, id: 'missing-date', body: '<p>Missing timestamp</p>', publishedAt: null },
            );
            await route.fulfill({ response, json: data });
        });
        await teacher.getByRole('tab', { name: 'Stream' }).click();
        const dateFor = label => teacher.locator('.cr-stream-item', { hasText: label }).locator('.cr-post-head .mu-row-subtitle').textContent();
        const numericDate = await dateFor('Numeric timestamp');
        assert.ok(numericDate.trim());
        assert.equal(await dateFor('MySQL timestamp'), numericDate);
        assert.equal(await dateFor('Legacy timestamp'), numericDate);
        assert.equal(await dateFor('Missing timestamp'), '');
        assert.deepEqual(teacher.errors, [], 'stream page errors');

        // Ana sees her grade; Ben can't open Ana's work.
        const ana = await page(browser, 'ana');
        await ana.goto(origin + '/classroom/#/todo/done');
        await ana.getByRole('link', { name: /Cell diagram/ }).click();
        await ana.locator('.cr-grade', { hasText: '20/20' }).waitFor();
        await ana.locator('#crYourWork', { hasText: 'Great labels.' }).waitFor();
        const ben = await page(browser, 'ben');
        const response = await ben.request.get(origin + '/api/classroom/v1/classes/' + (await ana.evaluate(() => location.hash.split('/')[2])) + '/grades');
        const grades = await response.json();
        assert.deepEqual(grades.rows.map(row => row.student), ['Ben Okafor']);
        assert.deepEqual(ana.errors, [], 'ana page errors');

        const classId = await ana.evaluate(() => location.hash.split('/')[2]);
        const driveId = 'A1b2C3d4E5f6G7h8I9j0Kl';
        const file = { id: driveId, kind: 'file', name: 'Shared work.mwrite' };
        const shares = [];
        let shareFails = true;
        await teacher.route('**/api/drive/v1/recent?*', route => route.fulfill({ json: { items: [file] } }));
        await teacher.route(`**/api/drive/v1/items/${driveId}`, route => route.fulfill({ json: { item: { ...file, role: 'owner', ownedByMe: true, encryption: null } } }));
        await teacher.route(`**/api/drive/v1/items/${driveId}/permissions`, route => {
            if (shareFails) return route.fulfill({ status: 404, json: { error: 'notFound' } });
            shares.push(route.request().postDataJSON());
            return route.fulfill({ status: 201, json: { ok: true } });
        });
        let scheduledShareCount;
        await teacher.route(`**/api/classroom/v1/classes/${classId}/posts`, route => {
            if (route.request().postDataJSON()?.status === 'scheduled') scheduledShareCount = shares.length;
            return route.continue();
        });
        await teacher.goto(`${origin}/classroom/#/c/${classId}/new/assignment`);
        await teacher.locator('input[name="title"]').fill('Shared assignment');
        await teacher.getByRole('button', { name: 'Drive', exact: true }).click();
        await teacher.getByRole('option', { name: /Shared work.mwrite/ }).click();
        await teacher.getByRole('dialog').getByRole('button', { name: 'Add', exact: true }).click();
        await teacher.locator('.cr-attachment-mode select').selectOption('edit', { force: true });

        const schedule = async () => {
            await teacher.locator('[data-schedule]').click();
            const modal = teacher.getByRole('dialog');
            await modal.locator('[data-at]').evaluate(button => {
                const date = new Date(Date.now() + 7 * 86400000);
                button.dataset.value = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}T12:00`;
            });
            await modal.locator('[data-ok]').click();
        };
        // Sharing that can't happen yet doesn't block posting; the teacher's Classroom keeps trying.
        const scheduled = teacher.waitForResponse(res => res.url().endsWith(`/classes/${classId}/posts`) && res.request().method() === 'POST');
        await schedule();
        await toast(teacher, "Some students don't have access to assignment documents yet.");
        const { post: pendingPost } = await (await scheduled).json();
        assert.equal(pendingPost.status, 'scheduled');
        assert.equal(scheduledShareCount, 0);

        // Once Drive can share, the next teacher visit gives every student access.
        shareFails = false;
        await teacher.goto(`${origin}/classroom/#/c/${classId}/stream`);
        await teacher.reload();
        await toast(teacher, 'Shared assignment documents with students (2).');
        // A sync still running from the page before the reload may share again; Drive keeps one permission per person.
        assert.deepEqual([...new Set(shares.map(share => share.email))].sort(), ['ana@example.com', 'ben@example.com']);
        assert.ok(shares.every(share => share.role === 'editor'));

        const published = await teacher.request.patch(`${origin}/api/classroom/v1/classes/${classId}/posts/${pendingPost.id}`, {
            headers: { origin }, data: { status: 'published' },
        });
        assert.equal(published.status(), 200);
        const { post } = await published.json();
        assert.deepEqual(post.attachments[0].sharedWith?.length, 2);
        // Students open documents inside Classroom.
        await ana.goto(`${origin}/classroom/#/c/${classId}/classwork`);
        const sharedWork = ana.getByRole('link', { name: /Shared assignment/ });
        assert.equal(await sharedWork.getAttribute('href'), `#/c/${classId}/p/${post.id}/doc/${driveId}`);
        assert.equal(await sharedWork.getAttribute('target'), null);
    } finally {
        await browser.close();
    }
});
