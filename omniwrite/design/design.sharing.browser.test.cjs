'use strict';
// Design's live collaboration and Munetios Drive support in real Chrome, against the real collaboration and Drive
// routers with in-memory storage and made-up accounts. No real account data is used.
const { before, after, test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const express = require('express');
const { chromium } = require(process.env.DESIGN_PLAYWRIGHT_MODULE || 'playwright');
const { createCollabRouter } = require('../../collab/router');
const { createCollabMedia } = require('../../collab/media');
const { accounts, memoryStore } = require('../../collab/test-store');
const { memoryObjects } = require('../../drive-server/objects');
const { sqliteAdapter } = require('../../drive-server/db');
const { createDriveCrypto } = require('../../drive-server/crypto');
const { createDriveStore } = require('../../drive-server/store');
const { createDriveRouter } = require('../../drive-server/router');
const root = path.resolve(__dirname, '../..');
let browser, server, origin, media, contentPuts;
const who = req => accounts[/(?:^|;\s*)test_account=(\w+)/.exec(req.headers.cookie || '')?.[1]] || null;
const byEmail = async email => Object.values(accounts).find(account => account.email === email) || null;

before(async () => {
    const app = express();
    media = memoryObjects();
    contentPuts = [];
    app.get('/api/auth/session', (req, res) => res.json({ account: who(req), accounts: [] }));
    app.use('/api/auth', (req, res) => res.status(404).json({ error: 'notFound' }));
    app.use('/api/collab', (req, res, next) => { if (req.method === 'PUT' && req.path.endsWith('/content')) contentPuts.push(Number(req.get('content-length'))); next(); });
    app.use('/api/collab', createCollabRouter({ store: memoryStore(), media: createCollabMedia(media), resolveAccount: async req => who(req), lookupAccountByEmail: byEmail, env: {} }));
    const crypto = createDriveCrypto(randomBytes(32));
    app.use('/api/drive/v1', createDriveRouter({
        store: createDriveStore({ db: sqliteAdapter(':memory:'), objects: memoryObjects(), crypto }), crypto, env: {},
        resolveAccount: async req => who(req), lookupAccountByEmail: byEmail,
        lookupPeople: async ids => Object.values(accounts).filter(account => ids.includes(account.id))
    }));
    for (const folder of ['omniwrite', 'account', 'munetios-ui', 'fonts', 'shared', 'signin', 'drive', 'supervidplayer']) app.use('/' + folder, express.static(path.join(root, folder)));
    server = app.listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    origin = 'http://127.0.0.1:' + server.address().port;
    browser = await chromium.launch({ headless: true, ...(process.env.DESIGN_BROWSER_PATH ? { executablePath: process.env.DESIGN_BROWSER_PATH } : { channel: 'chrome' }) });
});
after(async () => {
    await browser?.close();
    server?.closeAllConnections();
    if (server) await new Promise(resolve => server.close(resolve));
});
async function person(t, account, url = '/omniwrite/#/design/new', options = {}) {
    const ctx = await browser.newContext({ serviceWorkers: 'block', locale: 'en-US', viewport: { width: 1440, height: 900 }, ...options });
    t.after(() => ctx.close());
    if (account) await ctx.addCookies([{ name: 'test_account', value: account, url: origin }]);
    await ctx.route(/^https:\/\//, route => route.abort());
    await ctx.addInitScript(() => { for (const kind of ['2d', '3d']) localStorage.setItem('omniwrite-design-tip-' + kind, 'done'); });
    const page = await ctx.newPage();
    page.setDefaultTimeout(12000);
    page.errors = [];
    page.on('pageerror', error => page.errors.push(error.message));
    t.after(() => assert.deepEqual(page.errors, []));
    await page.goto(origin + url);
    if (url.startsWith('/omniwrite/')) await page.waitForFunction(account => window.OmniDesign && (!account || window.MunetiosAccount?.state?.account), account);
    return page;
}
const opened = page => page.waitForFunction(() => window.OmniDesign?.editor.design && OmniDesign.isActive());
const live = page => page.waitForFunction(() => window.OmniCollab.session?.ready && window.OmniCollab.session.status === 'live');
const state = page => page.evaluate(() => OmniDesign.editor.page.objects.map(o => ({ id: o.id, x: o.x, fill: o.fill, text: o.text })));
const insert = (page, id, props) => page.evaluate(([id, props]) => OmniDesign.stage.insert(id, props), [id, props]);
const setProp = (page, id, key, value) => page.evaluate(([id, key, value]) => { OmniDesign.stage.select([id]); OmniDesign.stage.setProperty(key, value); }, [id, key, value]);
const sees = (page, test, arg) => page.waitForFunction(test, arg);
// The same pages and picture references on both sides.
async function agree(...pages) {
    const read = page => page.evaluate(() => JSON.stringify(OmniDesign.collab.snapshot(OmniDesign.editor.design)));
    const end = Date.now() + 12000;
    for (;;) {
        const all = await Promise.all(pages.map(read));
        if (all.every(text => text === all[0])) return JSON.parse(all[0]);
        if (Date.now() > end) assert.equal(all[1], all[0]);
        await new Promise(resolve => setTimeout(resolve, 150));
    }
}
async function until(check, what) {
    const end = Date.now() + 12000;
    while (!(await check())) { if (Date.now() > end) assert.fail('Timed out: ' + what); await new Promise(resolve => setTimeout(resolve, 200)); }
}
async function share(owner, role) {
    await owner.locator('#dsShareDocumentBtn').click();
    await owner.locator('#omniCollabShareModal [data-action="start"]').click();
    await owner.locator('#omniCollabShareModal [data-action="copy"]').waitFor();
    if (role) await owner.evaluate(async role => {
        const { collab } = OmniDesign.editor.design;
        const response = await fetch('/api/collab/documents/' + collab.id, { method: 'PATCH', headers: { 'Content-Type': 'application/json', 'X-Collab-Client': 'test-client-0001' }, body: JSON.stringify({ linkAccess: role, contentKey: collab.key }) });
        if (!response.ok) throw new Error('link ' + response.status);
    }, role);
    await owner.keyboard.press('Escape');
    await owner.locator('#omniCollabShareModal').waitFor({ state: 'hidden' });
    await live(owner);
    return owner.evaluate(() => '/omniwrite/#/shared/' + OmniDesign.editor.design.collab.id + '/' + OmniDesign.editor.design.collab.key);
}

test('two people edit one design at the same time, and undo only takes back your own steps', async t => {
    const owner = await person(t, 'owner');
    await opened(owner);
    const [a, b] = [await insert(owner, 'rect'), await insert(owner, 'ellipse')];
    // A picture large enough to be stored separately.
    await owner.evaluate(async () => {
        const canvas = new OffscreenCanvas(160, 160), g = canvas.getContext('2d'), data = g.createImageData(160, 160);
        crypto.getRandomValues(new Uint8Array(data.data.buffer, 0, 65536));
        for (let i = 3; i < data.data.length; i += 4) data.data[i] = 255;
        g.putImageData(data, 0, 0);
        const reader = new FileReader();
        reader.readAsDataURL(await canvas.convertToBlob());
        await new Promise(resolve => { reader.onload = resolve; });
        OmniDesign.editor.design.assets.apicture = reader.result;
        OmniDesign.stage.insert('image', { asset: 'apicture', naturalWidth: 160, naturalHeight: 160 });
    });
    const url = await share(owner, 'edit');
    const editor = await person(t, null, url);
    await opened(editor);
    await live(editor);
    await sees(editor, () => /^data:image\/png/.test(OmniDesign.editor.design.assets.apicture || ''));
    assert.equal(await editor.evaluate(() => OmniDesign.editor.design.collab.assets.apicture.startsWith('omni-shared:')), true);
    assert.equal(media.map.size, 1, 'the picture is uploaded once');
    // At the same moment: one moves the rectangle, the other recolors it and adds text.
    const before = await state(owner);
    await Promise.all([
        setProp(owner, a, 'x', before[0].x + 120),
        editor.evaluate(id => { OmniDesign.stage.select([id]); OmniDesign.stage.setProperty('fillColor', '#ff0000'); OmniDesign.stage.insert('heading'); }, a)
    ]);
    await sees(owner, () => OmniDesign.editor.page.objects.some(o => o.type === 'text'));
    let shared = await agree(owner, editor);
    const rect = shared.pages[0].objects.find(o => o.id === a);
    assert.equal(rect.x, before[0].x + 120);
    assert.match(JSON.stringify(rect.fill), /ff0000/i);
    // Undo on one side takes back the move, not the other person's color or text. Redo brings the move back.
    await owner.locator('#dsToolUndo').click();
    shared = await agree(owner, editor);
    assert.equal(shared.pages[0].objects.find(o => o.id === a).x, before[0].x);
    assert.match(JSON.stringify(shared.pages[0].objects.find(o => o.id === a).fill), /ff0000/i);
    assert.equal(shared.pages[0].objects.some(o => o.type === 'text'), true);
    await owner.locator('#dsToolRedo').click();
    assert.equal((await agree(owner, editor)).pages[0].objects.find(o => o.id === a).x, before[0].x + 120);
    // Deleting, renaming, and new pages (2D and 3D) arrive too.
    await editor.evaluate(id => { OmniDesign.stage.select([id]); OmniDesign.stage.deleteSelection(); }, b);
    await owner.locator('#dsEditableTitle').fill('Shared poster');
    await owner.keyboard.press('Enter');
    await owner.locator('#dsKind3D').click();
    await owner.locator('.mu-modal:not([hidden]) [data-act="new"]').click();
    await sees(owner, () => OmniDesign.editor.page.kind === '3d');
    await insert(owner, 'box');
    shared = await agree(owner, editor);
    assert.equal(shared.title, 'Shared poster');
    assert.equal(await editor.locator('#dsEditableTitle').textContent(), 'Shared poster');
    assert.deepEqual(shared.pages.map(page => page.kind), ['2d', '3d']);
    assert.equal(shared.pages[0].objects.some(o => o.id === b), false);
    assert.equal(await editor.evaluate(() => OmniDesign.editor.page.kind), '2d', 'the page you look at does not change');
    assert.equal(media.map.size, 1);
    assert.ok(Math.max(...contentPuts) < 40000, 'edits stay small: ' + Math.max(...contentPuts));
    // Turning the 3D view is personal: nothing is sent.
    const sent = contentPuts.length;
    await owner.evaluate(() => OmniDesign.stage.setZoom(2));
    await owner.waitForTimeout(900);
    assert.equal(contentPuts.length, sent);
});

test('changes wait for a drag to finish and are then combined with it', async t => {
    const owner = await person(t, 'owner');
    await opened(owner);
    const a = await insert(owner, 'rect'), b = await insert(owner, 'ellipse');
    await owner.evaluate(([a, b]) => { OmniDesign.stage.select([a]); OmniDesign.stage.setProperty('x', 100); OmniDesign.stage.select([b]); OmniDesign.stage.setProperty('x', 1200); OmniDesign.stage.select([]); }, [a, b]);
    const url = await share(owner, 'edit');
    const editor = await person(t, null, url);
    await opened(editor); await live(editor);
    const box = await owner.evaluate(id => { const r = document.querySelector('#designStage [data-kind="2d"]').getBoundingClientRect(), q = OmniDesign.stage.boxOf([id]); return { x: r.x + q.x + q.w / 2, y: r.y + q.y + q.h / 2 }; }, a);
    await owner.mouse.move(box.x, box.y);
    await owner.mouse.down();
    await owner.mouse.move(box.x + 40, box.y + 30, { steps: 4 });
    for (const x of [900, 1000]) { await setProp(editor, b, 'x', x); await editor.waitForTimeout(700); }
    assert.equal((await state(owner)).find(o => o.id === b).x, 1200, 'nothing jumps while dragging');
    await owner.mouse.move(box.x + 90, box.y + 60, { steps: 4 });
    await owner.mouse.up();
    await sees(owner, b => OmniDesign.editor.page.objects.find(o => o.id === b).x === 1000, b);
    const shared = await agree(owner, editor);
    assert.equal(shared.pages[0].objects.find(o => o.id === b).x, 1000);
    assert.ok(shared.pages[0].objects.find(o => o.id === a).x > 150, 'the drag is kept');
});

test('people see each other’s selections, and comments stay on their objects', async t => {
    const owner = await person(t, 'owner');
    await opened(owner);
    const a = await insert(owner, 'rect');
    const url = await share(owner, 'suggest');
    const guest = await person(t, null, url);
    await opened(guest); await live(guest);
    await guest.evaluate(id => OmniDesign.stage.select([id]), a);
    await owner.evaluate(() => OmniDesign.stage.select([]));
    const outline = owner.locator('.omni-design-cursor');
    await outline.waitFor();
    const aligned = async () => { const [box, r] = [await outline.boundingBox(), await owner.evaluate(id => { const s = document.querySelector('#designStage').getBoundingClientRect(), q = OmniDesign.stage.boxOf([id]); return { x: s.x + q.x, y: s.y + q.y, w: q.w }; }, a)]; return Math.abs(box.x + 6 - r.x) < 4 && Math.abs(box.y + 6 - r.y) < 4 && Math.abs(box.width - 12 - r.w) < 4; };
    assert.equal(await aligned(), true);
    await owner.evaluate(() => OmniDesign.stage.setZoom(OmniDesign.stage.getZoom() * 1.3));
    await owner.waitForTimeout(150);
    assert.equal(await aligned(), true, 'the outline follows zooming');
    // Comment on the selected object.
    await guest.locator('#designEditorApp .omni-comments-btn').click();
    const panel = guest.locator('#omniCommentsPanel');
    assert.match(await panel.locator('.omni-comment-anchor-text').textContent(), /Page 1 · /);
    await panel.locator('input[name="name"]').fill('Gwen');
    await panel.locator('textarea[name="text"]').fill('Make it rounder?');
    await panel.locator('.omni-comment-composer button[type="submit"]').click();
    const mark = owner.locator('.omni-design-comment-mark');
    await mark.waitFor();
    await mark.click();
    await owner.locator('#omniCommentsPanel .omni-comment-text', { hasText: 'Make it rounder?' }).waitFor();
    await owner.locator('#omniCommentsPanel .omni-comment-quote').click();
    assert.deepEqual(await owner.evaluate(() => OmniDesign.stage.getSelection()), [a]);
    // A suggestion lists what changes, and accepting it applies it.
    await setProp(guest, a, 'fillColor', '#00aa55');
    await sees(guest, () => window.OmniCollab.session.pendingSuggestionId);
    assert.doesNotMatch(JSON.stringify((await state(owner))[0].fill), /00aa55/i);
    await owner.locator('#dsShareDocumentBtn').click();
    await owner.locator('#omniCollabShareModal [data-preview]').click();
    await owner.locator('#omniCollabShareModal .omni-collab-change', { hasText: /Changed: / }).waitFor();
    await owner.locator('#omniCollabShareModal [data-resolve="accepted"]').click();
    await sees(owner, () => /00aa55/i.test(JSON.stringify(OmniDesign.editor.page.objects[0].fill)));
    await agree(owner, guest);
});

test('view-only people can look and export but not change anything', async t => {
    const owner = await person(t, 'owner');
    await opened(owner);
    const a = await insert(owner, 'rect');
    const url = await share(owner, 'view');
    const viewer = await person(t, null, url);
    await opened(viewer); await live(viewer);
    await viewer.locator('#designEditorApp .omni-collab-role[data-role="view"]').waitFor();
    await viewer.waitForTimeout(500);
    const before = JSON.stringify(await state(viewer));
    await viewer.evaluate(id => { OmniDesign.stage.select([id]); OmniDesign.stage.setProperty('x', 5); OmniDesign.stage.deleteSelection(); }, a);
    assert.equal(JSON.stringify(await state(viewer)), before);
    assert.equal(await viewer.locator('#dsToolDelete').getAttribute('aria-disabled') === 'true' || await viewer.locator('#dsToolDelete').isDisabled(), true);
    assert.equal(await viewer.locator('#dsEditableTitle').getAttribute('contenteditable'), 'false');
    await viewer.locator('#dsMoreEditorBtn').click();
    assert.equal(await viewer.locator('.ds-menu').getByText('Report', { exact: false }).count() > 0, true);
    await viewer.keyboard.press('Escape');
    await setProp(owner, a, 'x', 321);
    await sees(viewer, () => OmniDesign.editor.page.objects[0].x === 321);
    // A copy is private and editable, and the owner can stop sharing.
    await viewer.evaluate(() => { document.querySelector('#dsMoreEditorBtn').click(); });
    await viewer.locator('.ds-menu').getByText('Make a Copy').click();
    assert.equal(await viewer.evaluate(() => OmniDesign.designs.filter(d => !d.collab).length), 1);
    await owner.locator('#dsShareDocumentBtn').click();
    await owner.locator('#omniCollabShareModal [data-action="stop"]').click();
    await owner.locator('#omniCollabConfirmModal [data-answer="yes"]').click();
    await sees(owner, () => !OmniDesign.editor.design.collab);
    await sees(viewer, () => OmniDesign.editor.design.collab.inaccessible && !window.OmniCollab.session);
});

test('a design saves to Munetios Drive, and Drive previews, creates, and opens designs', async t => {
    const page = await person(t, 'editor');
    await opened(page);
    const status = page.locator('#dsSavingStatus').filter({ hasText: /^Saved to Drive$/ });
    await status.waitFor();
    const id = await page.evaluate(() => OmniDesign.editor.design.id);
    const item = async () => (await (await page.request.get(origin + '/api/drive/v1/editor-files/design/' + id)).json()).item;
    const first = await item();
    assert.equal(first.name, 'Untitled design.mdesign');
    await insert(page, 'rect');
    await until(async () => (await item()).currentVersionId !== first.currentVersionId, 'a new version');
    await status.waitFor();
    const second = await item();
    assert.equal(second.id, first.id);
    const content = await (await page.request.get(`${origin}/api/drive/v1/items/${first.id}/content`)).json();
    assert.equal(content.format, 'mdesign');
    assert.ok(content.data.pages[0].objects.length >= 1);
    // Zooming or looking around is not an edit, so there is no new version.
    await page.evaluate(() => { OmniDesign.stage.setZoom(0.4); OmniDesign.collab.save(OmniDesign.editor.design); });
    await page.waitForTimeout(2200);
    assert.equal((await item()).currentVersionId, second.currentVersionId);
    // Renaming the design renames the file.
    await page.locator('#dsEditableTitle').fill('Launch poster');
    await page.keyboard.press('Enter');
    await until(async () => (await item()).name === 'Launch poster.mdesign', 'the file is renamed');

    const drive = await person(t, 'editor', '/drive/');
    const tile = drive.locator('.drive-home-tile:has-text("Launch poster.mdesign")').first();
    await tile.waitFor();
    await tile.locator('.drive-thumb img, .drive-home-thumb img, img').first().waitFor();
    await tile.locator('.drive-home-open').click();
    const picture = drive.locator('.drive-preview-design canvas');
    await picture.waitFor();
    assert.equal(await picture.evaluate(canvas => { const p = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data; const seen = new Set(); for (let i = 0; i < p.length; i += 4004) seen.add(p[i] + ',' + p[i + 1] + ',' + p[i + 2]); return seen.size > 1; }), true, 'the preview is not blank');
    await drive.keyboard.press('Escape');
    // New design in Drive, opened on another device.
    await drive.getByRole('button', { name: 'New design', exact: true }).click();
    await drive.locator('.mu-modal:not([hidden]) input.mu-input').fill('Made in Drive');
    await drive.locator('.mu-modal:not([hidden]) .mu-btn-primary').click();
    await drive.locator('.mu-toast, .drive-toast').filter({ hasText: 'Made in Drive' }).first().waitFor();
    const found = (await (await drive.request.get(origin + '/api/drive/v1/search?q=Made&kind=file')).json()).items.find(entry => entry.name === 'Made in Drive.mdesign');
    const other = await person(t, 'editor', '/omniwrite/?drive=' + found.id);
    await opened(other);
    assert.equal(await other.evaluate(() => OmniDesign.editor.design.title), 'Made in Drive');
    await other.locator('#dsSavingStatus').filter({ hasText: /^Saved to Drive$/ }).waitFor();
    await insert(other, 'heading');
    await until(async () => (await (await other.request.get(origin + '/api/drive/v1/items/' + found.id)).json()).item.currentVersionId !== found.currentVersionId, 'edits go back to the same file');
});
