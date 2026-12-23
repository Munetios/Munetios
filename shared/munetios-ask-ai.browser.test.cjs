'use strict';
/*
 * Ask Munetios AI inside the real Munetios Tasks and Munetios Calendar pages, with a stand-in for the AI service.
 *   ASK_AI_PLAYWRIGHT_MODULE=<path to playwright>  ASK_AI_BROWSER=chrome|chromium|webkit|firefox  ASK_AI_SHOTS=<folder>
 */
const { before, after, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const express = require('express');
const playwright = require(process.env.ASK_AI_PLAYWRIGHT_MODULE || 'playwright');
const choice = process.env.ASK_AI_BROWSER || 'chrome', type = playwright[choice === 'chrome' ? 'chromium' : choice];
const SHOTS = process.env.ASK_AI_SHOTS;
let browser, server, origin;
before(async () => {
    const root = path.resolve(__dirname, '..'), app = express();
    // WebKit also upgrades localhost to HTTPS, so this server leaves out that one rule.
    for (const name of ['tasks', 'calendar']) app.get(`/${name}/`, (request, response) => response.type('html').send(fs.readFileSync(path.join(root, name, 'index.html'), 'utf8').replace(/upgrade-insecure-requests;?/g, '')));
    for (const folder of ['tasks', 'calendar', 'account', 'munetios-ui', 'fonts', 'shared']) app.use('/' + folder, express.static(path.join(root, folder)));
    server = app.listen(0, 'localhost');
    await new Promise((resolve) => server.once('listening', resolve));
    origin = 'http://localhost:' + server.address().port;
    browser = await type.launch({ headless: true, ...(choice === 'chrome' ? { channel: 'chrome' } : {}) });
});
after(async () => {
    await browser?.close();
    server?.closeAllConnections();
    if (server) await new Promise((resolve) => server.close(resolve));
});

const sse = (event, data) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
const plan = (...items) => sse('status', { stage: 'checking' }) + sse('done', { text: JSON.stringify({ items, message: '' }) });
const task = (fields) => ({ type: 'task', title: 'Call Sam', date: '2027-03-02', time: '12:00', priority: 'high', tags: ['family'], repeat: 'none', checklist: [], ...fields });
const event = (fields) => ({ type: 'event', title: 'Lunch with Ana', date: '2027-03-05', startTime: '13:00', endTime: '14:30', location: 'Cafe Rio', repeat: { every: 'none' }, reminderMinutes: [], ...fields });

async function open(t, app, { hash = '', reply = plan(), locale = 'en-US', options = {} } = {}) {
    const context = await browser.newContext({ serviceWorkers: 'block', locale, ...options }), errors = [], requests = [];
    t.after(() => context.close());
    const page = await context.newPage();
    const state = { reply };
    await context.addInitScript(() => { window.MunetiosAccountConfig = { autoSync: false }; });
    await context.route(/^https:\/\//, (route) => (route.request().url().startsWith('https://api.munetios.com/fonts/') ? route.continue() : route.abort()));
    // Without the icon font, icon names would show as long words and push things around.
    await context.addInitScript(() => addEventListener('DOMContentLoaded', () => { const style = document.createElement('style'); style.textContent = '.mu-icon { inline-size: 1em; overflow: hidden; }'; document.head.append(style); }));
    await context.route('**/api/**', async (route) => {
        if (new URL(route.request().url()).pathname !== '/api/ai/assist') return route.fulfill({ json: { account: null, accounts: [] } });
        requests.push(route.request().postDataJSON());
        if (state.hold) await state.hold;
        if (typeof state.reply === 'number') return route.fulfill({ status: state.reply, json: { error: 'aiUnavailable' } }).catch(() => {});
        return route.fulfill({ contentType: 'text/event-stream', body: state.reply }).catch(() => {});
    });
    page.setDefaultTimeout(10000);
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(`${origin}/${app}/${hash}`);
    const input = page.locator('.ask-ai input');
    await input.waitFor({ state: 'attached' });
    await page.waitForTimeout(400);
    return Object.assign(page, {
        errors, requests, state, input, card: page.locator('.ask-ai-card'), status: page.locator('.ask-ai-status'),
        ask: async (words) => { await input.fill(words); await input.press('Enter'); },
        shot: (name) => (SHOTS ? page.screenshot({ path: path.join(SHOTS, `${choice}-${name}.png`) }) : null),
    });
}
const tasksOf = (page) => page.evaluate(() => allTasks.filter((item) => !item.deleted));

test('Tasks: a request becomes a saved task that can be edited and undone', async (t) => {
    const page = await open(t, 'tasks', { reply: plan(task({ checklist: ['Milk', 'Eggs'], estimateMinutes: 20, repeat: 'weekly' })) });
    await page.ask('Call Sam on March 2 at noon');
    await page.getByRole('button', { name: 'Undo: Call Sam' }).waitFor();
    const [saved] = await tasksOf(page);
    assert.equal(saved.title, 'Call Sam');
    assert.equal(saved.dueTime, '12:00');
    assert.deepEqual([saved.priority, saved.tags, saved.recurrence, saved.estimateMin], [3, ['family'], 'weekly', 20]);
    assert.deepEqual(saved.options.map((item) => item.text), ['Milk', 'Eggs']);
    assert.equal(await page.input.inputValue(), '');
    assert.match(await page.card.innerText(), /Added[\s\S]*Call Sam[\s\S]*Mar 2[\s\S]*#family/);
    await page.shot('tasks-added');
    const sent = page.requests[0];
    assert.deepEqual([sent.app, sent.task, sent.prompt], ['tasks', 'plan', 'Call Sam on March 2 at noon']);
    assert.deepEqual(Object.keys(sent.context).sort(), ['now', 'selectedDate', 'timeZone'], 'nothing else about the person is sent');
    await page.getByRole('button', { name: 'Edit: Call Sam' }).click();
    await page.locator('#editModal.show').waitFor();
    await page.keyboard.press('Escape');
    if (await page.locator('#editModal.show').count()) await page.locator('#editModalClose').click();
    await page.getByRole('button', { name: 'Undo: Call Sam' }).click();
    await page.waitForFunction(() => /Removed/.test(document.querySelector('.ask-ai-status').textContent));
    assert.equal((await tasksOf(page)).length, 0);
    assert.deepEqual(page.errors, []);
});
test('Tasks: an event opens in Calendar, where it is saved only after the person saves it', async (t) => {
    const page = await open(t, 'tasks', { reply: plan(task(), event()) });
    await page.ask('Call Sam and lunch with Ana');
    const link = page.getByRole('link', { name: 'Add in Calendar: Lunch with Ana' });
    await link.waitFor();
    assert.equal((await tasksOf(page)).length, 1, 'the event is not saved as a task');
    const url = new URL(await link.getAttribute('href'), origin + '/tasks/');
    assert.match(url.hash, /^#askAi=/);
    const calendar = await open(t, 'calendar', { hash: url.hash });
    await calendar.getByRole('dialog').first().waitFor();
    assert.ok(await calendar.evaluate(() => [...document.querySelectorAll('dialog input, [role=dialog] input')].some((input) => input.value === 'Lunch with Ana')));
    assert.equal(new URL(calendar.url()).hash, '');
    await calendar.shot('calendar-handoff');
    assert.deepEqual([...page.errors, ...calendar.errors], []);
});
test('Calendar: a request becomes an event that can be opened and undone', async (t) => {
    const page = await open(t, 'calendar', { reply: plan(event()) });
    await page.ask('Lunch with Ana March 5 at 1 for 90 minutes at Cafe Rio');
    const undo = page.getByRole('button', { name: 'Undo: Lunch with Ana' });
    await undo.waitFor();
    assert.match(await page.card.innerText(), /Lunch with Ana[\s\S]*Mar 5[\s\S]*Cafe Rio/);
    await page.locator('.cal-chip-title', { hasText: 'Lunch with Ana' }).first().waitFor({ state: 'attached' });
    await page.shot('calendar-added');
    assert.match(page.requests[0].context.selectedDate, /^\d{4}-\d{2}-\d{2}$/);
    await page.getByRole('button', { name: 'Edit: Lunch with Ana' }).click();
    await page.getByRole('dialog').first().waitFor();
    await page.keyboard.press('Escape');
    await undo.click();
    await page.waitForFunction(() => /Removed/.test(document.querySelector('.ask-ai-status').textContent));
    await page.reload();
    await page.input.waitFor();
    await page.waitForTimeout(500);
    assert.equal(await page.getByText('Lunch with Ana').count(), 0);
    assert.deepEqual(page.errors, []);
});
test('Calendar: repeats, days off, and a task for Tasks', async (t) => {
    const page = await open(t, 'calendar', { reply: plan(
        event({ title: 'Yoga', date: '2027-03-01', startTime: '18:00', endTime: '', location: '', repeat: { every: 'weekly', interval: 1, days: ['tue', 'thu'], until: '2027-03-31' } }),
        event({ title: 'Out of office', date: '2027-03-08', endDate: '2027-03-12', startTime: '', endTime: '', allDay: true, location: '', kind: 'outOfOffice' }),
        task({ title: 'Buy a gift' })) });
    await page.ask('Yoga, days off, and a gift');
    await page.getByRole('button', { name: 'Undo: Yoga' }).waitFor();
    const card = await page.card.innerText();
    assert.match(card, /Mar 2/, 'starts on the first Tuesday, not on Monday');
    assert.match(card, /Mar 8[^\n]*–[^\n]*Mar 12/);
    const url = new URL(await page.getByRole('link', { name: 'Add in Tasks: Buy a gift' }).getAttribute('href'), origin + '/calendar/');
    const tasks = await open(t, 'tasks', { hash: url.hash });
    const add = tasks.getByRole('button', { name: 'Add: Buy a gift' });
    await add.waitFor();
    assert.equal((await tasksOf(tasks)).length, 0, 'nothing is saved before the person presses Add');
    await tasks.shot('tasks-handoff');
    await add.click();
    await tasks.getByRole('button', { name: 'Undo: Buy a gift' }).waitFor();
    assert.equal((await tasksOf(tasks))[0].title, 'Buy a gift');
    assert.deepEqual([...page.errors, ...tasks.errors], []);
});
for (const app of ['tasks', 'calendar']) {
    test(`${app}: when the AI is unavailable the request can be added without it`, async (t) => {
        const page = await open(t, app, { reply: 503 });
        await page.ask('Water plants tomorrow');
        await page.getByRole('button', { name: 'Add without AI' }).click();
        await page.card.waitFor({ state: 'hidden' });
        await page.locator(app === 'tasks' ? '#tasksPage' : '.cal-main').getByText('Water plants').first().waitFor();
        assert.equal(await page.input.inputValue(), '');
        assert.deepEqual(page.errors, []);
    });
}
test('blocked, empty, and broken replies save nothing and say so', async (t) => {
    const page = await open(t, 'tasks');
    for (const [reply, message, fallback] of [
        [sse('blocked', { stage: 'request' }), /safety filter blocked this request/, false],
        [sse('error', { error: 'emptyReply' }), /didn't find a task/, true],
        [sse('done', { text: 'not json' }), /didn't find a task/, true],
        [plan(), /didn't find a task/, false],
        [sse('done', { text: JSON.stringify({ items: [], message: '<img src=x onerror=alert(1)>' }) }), /<img/, false],
    ]) {
        page.state.reply = reply;
        await page.ask('Something');
        await page.waitForFunction((source) => new RegExp(source).test(document.querySelector('.ask-ai-status').textContent), message.source);
        assert.equal(await page.getByRole('button', { name: 'Add without AI' }).count(), fallback ? 1 : 0);
        assert.equal(await page.input.inputValue(), 'Something', 'the words stay in the field');
    }
    assert.equal(await page.locator('.ask-ai-card img').count(), 0);
    assert.equal((await tasksOf(page)).length, 0);
    await page.ask('');
    await page.waitForFunction(() => /Describe a task/.test(document.querySelector('.ask-ai-status').textContent));
    assert.deepEqual(page.errors, []);
});
test('closing while it works saves nothing', async (t) => {
    const page = await open(t, 'tasks', { reply: plan(task()) });
    let release;
    page.state.hold = new Promise((resolve) => { release = resolve; });
    await page.ask('Call Sam');
    await page.waitForFunction(() => /Working/.test(document.querySelector('.ask-ai-status').textContent));
    await page.input.press('Escape');
    release();
    await page.waitForTimeout(400);
    assert.equal(await page.card.isHidden(), true);
    assert.equal((await tasksOf(page)).length, 0);
});
test('phones and dark mode: nothing overflows, and text stays readable', async (t) => {
    for (const app of ['tasks', 'calendar']) for (const width of [390, 1280]) {
        const page = await open(t, app, { reply: plan(app === 'tasks' ? task({ title: 'A longer title that has to wrap on a small phone screen' }) : event(), app === 'tasks' ? event() : task()), options: { viewport: { width, height: 900 }, colorScheme: width === 390 ? 'dark' : 'light' } });
        if (!await page.input.isVisible()) await page.locator('#sidebarToggle').click();
        await page.ask('Two things');
        await page.locator('.ask-ai-item').nth(1).waitFor();
        const found = await page.evaluate(() => {
            const root = document.querySelector('.ask-ai'), box = root.getBoundingClientRect(), problems = [];
            for (const node of root.querySelectorAll('*')) {
                const rect = node.getBoundingClientRect(), style = getComputedStyle(node);
                if (!rect.width) continue;
                if (rect.right > box.right + 1 || rect.left < box.left - 1) problems.push('outside: ' + (node.className || node.tagName));
                if (node.childNodes.length && [...node.childNodes].some((child) => child.nodeType === 3 && child.data.trim())) {
                    if (parseFloat(style.fontSize) < 18) problems.push('small: ' + style.fontSize + ' ' + node.className);
                    if (node.closest('.mu-btn-primary') && style.color !== 'rgb(255, 255, 255)') problems.push('unreadable: ' + style.color);
                    if (+style.fontWeight > 400) problems.push('bold: ' + node.className);
                }
            }
            return { problems, page: document.documentElement.scrollWidth - innerWidth };
        });
        assert.deepEqual(found.problems, [], `${app} at ${width}`);
        assert.ok(found.page <= 1, `${app} at ${width} scrolls sideways by ${found.page}`);
        await page.locator('.ask-ai').scrollIntoViewIfNeeded();
        await page.shot(`${app}-${width}`);
    }
});
test('the field follows the app language', async (t) => {
    for (const [locale, label] of [['fr-FR', 'Demander à Munetios AI'], ['es-MX', 'Preguntar a Munetios AI']]) for (const app of ['tasks', 'calendar']) {
        const page = await open(t, app, { locale });
        assert.equal(await page.input.getAttribute('aria-label'), label, `${app} ${locale}`);
    }
});
test('the Q shortcut in Calendar goes to the field', async (t) => {
    const page = await open(t, 'calendar');
    await page.locator('body').press('q');
    assert.equal(await page.input.evaluate((node) => node === document.activeElement), true);
    assert.equal(await page.input.inputValue(), '');
});
