'use strict';
// OmniWrite Design in the real OmniWrite page: toolbar, Properties and Layers panel, pages, 2D/3D, saving, export.
const { before, after, test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { readFile } = require('node:fs/promises');
const express = require('express');
const { chromium } = require(process.env.DESIGN_PLAYWRIGHT_MODULE || 'playwright');
let browser, server, origin;
before(async () => {
    const root = path.resolve(__dirname, '../..'), app = express();
    for (const folder of ['omniwrite', 'account', 'munetios-ui', 'fonts', 'shared', 'signin']) app.use('/' + folder, express.static(path.join(root, folder)));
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
async function open(t, { hash = '#/design/new', storage = {}, ...options } = {}) {
    const ctx = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 1440, height: 900 }, ...options });
    t.after(() => ctx.close());
    await ctx.addInitScript(values => { window.MunetiosAccountConfig = { autoSync: false }; for (const [k, v] of Object.entries(values)) if (localStorage.getItem(k) === null) localStorage.setItem(k, v); }, storage);
    await ctx.route('**/api/auth/**', route => route.fulfill({ json: { account: null, accounts: [] } }));
    await ctx.route(/^https:\/\//, route => route.abort());
    const page = await ctx.newPage();
    page.setDefaultTimeout(8000);
    page.errors = [];
    page.on('pageerror', error => page.errors.push(error.message));
    t.after(() => assert.deepEqual(page.errors, []));
    await page.goto(origin + '/omniwrite/' + hash);
    await page.waitForFunction(() => window.OmniDesign);
    if (hash.startsWith('#/design/')) await page.waitForFunction(() => window.OmniDesign.editor.design && window.OmniDesign.isActive() && (document.getElementById('designPanel').hidden || document.querySelector('#designPanelBody > *')));
    return page;
}
const objects = page => page.evaluate(() => OmniDesign.editor.page.objects.map(o => o.type));
const kinds = page => page.evaluate(() => OmniDesign.editor.design.pages.map(p => p.kind));
const saved = page => page.waitForFunction(() => ['saved', 'e2e_encrypted', 'encrypted_at_rest'].some(key => document.getElementById('dsSavingStatus').textContent === OmniDesign.t(key)));
const canvas = async page => { const box = await page.locator('#designStage').boundingBox(); return { x: box.x + box.width / 2, y: box.y + box.height / 2 }; };

test('Design has no Split view or reading aloud, and shows the 2D and 3D buttons', async t => {
    const page = await open(t);
    assert.equal(await page.locator('#designEditorApp').locator('[id*="plitScreen"], [id*="eadingMode"], [id*="eadAloud"]').count(), 0);
    await page.locator('#dsMoreEditorBtn').click();
    const menu = await page.locator('.ds-menu').innerText();
    assert.doesNotMatch(menu, /split|read/i);
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('.ds-menu').count(), 0);
    assert.equal(await page.locator('#dsKind2D').getAttribute('aria-pressed'), 'true');
    assert.equal(await page.locator('#dsKind3D').getAttribute('aria-pressed'), 'false');
});

test('every insert works in 2D and 3D, and undo and redo restore each step', async t => {
    const page = await open(t);
    for (const kind of ['2d', '3d']) {
        if (kind === '3d') { await page.evaluate(() => { while (OmniDesign.editor.undo.length) document.getElementById('dsToolUndo').click(); }); await page.locator('#dsKind3D').click(); await page.waitForFunction(() => OmniDesign.editor.page.kind === '3d'); }
        const result = await page.evaluate(kind => {
            const engine = kind === '3d' ? OmniDesign3D : OmniDesign2D, bad = [];
            const needsData = ['image', 'icon', 'mesh'];
            const before = OmniDesign.editor.page.objects.length;
            let count = 0;
            for (const entry of engine.INSERTS) {
                if (needsData.includes(entry.id)) continue;
                const start = OmniDesign.editor.page.objects.length;
                OmniDesign.stage.insert(entry.id);
                if (OmniDesign.editor.page.objects.length <= start) bad.push(entry.id);
                if (!OmniDesign.stage.getSelection().length) bad.push(entry.id + ' not selected');
                count++;
            }
            const full = JSON.stringify(OmniDesign.editor.page.objects);
            for (let i = 0; i < count; i++) document.getElementById('dsToolUndo').click();
            const undone = OmniDesign.editor.page.objects.length === before;
            for (let i = 0; i < count; i++) document.getElementById('dsToolRedo').click();
            return { bad, undone, redone: JSON.stringify(OmniDesign.editor.page.objects) === full, count };
        }, kind);
        assert.deepEqual(result.bad, []);
        assert.ok(result.count > 10);
        assert.ok(result.undone, kind + ' undo');
        assert.ok(result.redone, kind + ' redo');
        await page.waitForTimeout(100);
    }
});

test('bold headings, body text, shapes, and tables look bold on the canvas and while typing', async t => {
    const page = await open(t);
    const drawn = () => page.evaluate(() => { const el = document.querySelector('#designStage .od2-scene text'); return [getComputedStyle(el).fontWeight, el.getBBox().width]; });
    await page.evaluate(() => OmniDesign.stage.select([OmniDesign.stage.insert('heading')]));
    const light = await drawn();
    assert.equal(light[0], '300');
    await page.evaluate(() => OmniDesign.stage.setProperty('weight', 700));
    const bold = await drawn();
    assert.equal(bold[0], '700');
    assert.ok(bold[1] > light[1], 'bold words are wider');
    // Ctrl+B turns it off (back to the weight before) and on, also while typing.
    await page.evaluate(() => OmniDesign.stage.setProperty('weight', 300));
    await page.locator('#designStage .omni-design-2d').focus();
    await page.keyboard.press('Control+b');
    assert.equal((await drawn())[0], '700');
    await page.keyboard.press('Control+b');
    assert.equal((await drawn())[0], '300');
    await page.evaluate(() => OmniDesign.stage.startEditing(OmniDesign.stage.getSelection()[0]));
    const typing = page.locator('.od2-edit textarea');
    assert.equal(await typing.evaluate(el => getComputedStyle(el).fontWeight), '300');
    await page.keyboard.type('Big news');
    await page.keyboard.press('Control+b');
    assert.equal(await typing.evaluate(el => getComputedStyle(el).fontWeight), '700');
    await page.keyboard.type('!');
    await page.keyboard.press('Escape');
    assert.deepEqual(await page.evaluate(() => OmniDesign.editor.page.objects.map(o => [o.text, o.weight])), [['Big news!', 700]]);
    assert.equal((await drawn())[0], '700');
    for (const id of ['body', 'sticky', 'table']) {
        await page.evaluate(id => { OmniDesign.stage.selectAll(); OmniDesign.stage.deleteSelection(); OmniDesign.stage.select([OmniDesign.stage.insert(id)]); OmniDesign.stage.toggleBold(); }, id);
        assert.equal((await drawn())[0], '700', id);
    }
    // The interface itself stays regular.
    assert.equal(await page.locator('#dsShareDocumentBtn').evaluate(el => getComputedStyle(el).fontWeight), '400');
});

test('3D text can be bold, from Properties or with Ctrl+B, and bold 2D text stays bold in 3D', async t => {
    const page = await open(t);
    await page.evaluate(() => { OmniDesign.stage.select([OmniDesign.stage.insert('heading')]); OmniDesign.stage.toggleBold(); });
    await page.locator('#dsKind3D').click();
    // "Convert" is on by default, so the heading becomes 3D text.
    await page.locator('.mu-modal:not([hidden]) [data-act="replace"]').click();
    await page.waitForFunction(() => OmniDesign.editor.page.kind === '3d' && OmniDesign.editor.page.objects.length);
    assert.equal(await page.evaluate(() => OmniDesign.editor.page.objects[0].weight), 700);
    await page.evaluate(() => { OmniDesign.stage.selectAll(); OmniDesign.stage.deleteSelection(); });
    await page.evaluate(() => OmniDesign.stage.select([OmniDesign.stage.insert('text')]));
    // How much of the letters' own box is solid: more when they are thicker.
    const read = () => page.evaluate(() => { const o = OmniDesign.editor.page.objects[0], s = OmniDesign3D.stats(OmniDesign.editor.page, {}); return { weight: o.weight, w: o.w, d: o.d, h: o.h, fill: s.volume / (o.w * o.d * o.h) }; });
    const regular = await read();
    assert.equal(regular.weight, undefined);
    await page.evaluate(() => OmniDesign.stage.setProperty('weight', 700));
    const bold = await read();
    assert.equal(bold.weight, 700);
    assert.ok(bold.fill > regular.fill * 1.15, bold.fill + ' > ' + regular.fill);
    assert.equal(bold.h, regular.h);
    assert.ok(Math.abs(bold.d / regular.d - 1) < .1, 'the letters keep their size');
    assert.deepEqual(await page.evaluate(() => { const p = OmniDesign.stage.getProperties().find(p => p.key === 'weight'); return [p.value, p.options.map(o => o.value)]; }), [700, [300, 400, 500, 600, 700]]);
    await page.locator('#dsToolUndo').click();
    assert.equal((await read()).weight, undefined);
    await page.evaluate(() => OmniDesign.stage.select([OmniDesign.editor.page.objects[0].id]));
    await page.locator('#designStage .omni-design-3d').focus();
    await page.keyboard.press('Control+b');
    assert.equal((await read()).weight, 700);
    await page.keyboard.press('Control+b');
    const again = await read();
    assert.deepEqual([again.weight, again.w.toFixed(1), again.d.toFixed(1)], [undefined, regular.w.toFixed(1), regular.d.toFixed(1)]);
});

test('switching to 3D asks for Replace page or New page only when the page has objects', async t => {
    const page = await open(t);
    await page.locator('#dsKind3D').click();
    await page.waitForFunction(() => OmniDesign.editor.page.kind === '3d');
    assert.deepEqual(await kinds(page), ['3d']);
    await page.locator('#dsKind2D').click();
    await page.waitForFunction(() => OmniDesign.editor.page.kind === '2d');
    await page.locator('#dsToolInsertrect').click();

    await page.locator('#dsKind3D').click();
    const dialog = page.locator('.ds-modal');
    await dialog.waitFor();
    assert.match(await dialog.innerText(), /Replace page/);
    assert.match(await dialog.innerText(), /New page/);
    await dialog.locator('[data-act=cancel]').click();
    await dialog.waitFor({ state: 'detached' });
    assert.deepEqual(await kinds(page), ['2d']);
    assert.equal(await page.locator('#dsKind2D').getAttribute('aria-pressed'), 'true');

    await page.locator('#dsKind3D').click();
    await dialog.locator('[data-convert]').uncheck({ force: true });
    await dialog.locator('[data-act=new]').click();
    await page.waitForFunction(() => OmniDesign.editor.design.pages.length === 2);
    assert.deepEqual(await kinds(page), ['2d', '3d']);
    assert.deepEqual(await objects(page), []);

    await page.locator('#designPages [data-page]').first().click();
    await page.locator('#dsKind3D').click();
    await dialog.locator('[data-act=replace]').click();
    await page.waitForFunction(() => OmniDesign.editor.design.pages[0].kind === '3d');
    assert.deepEqual(await kinds(page), ['3d', '3d']);
    assert.ok((await objects(page)).length > 0, 'the rectangle became a 3D object');
    await page.keyboard.press('Control+z');
    await page.waitForFunction(() => OmniDesign.editor.design.pages[0].kind === '2d');
    assert.deepEqual(await objects(page), ['shape']);
});

test('the right panel is Properties, manages the selected object, and has Layers', async t => {
    const page = await open(t);
    const stage = await page.locator('#designStage').boundingBox(), panel = await page.locator('#designPanel').boundingBox();
    assert.ok(panel.x >= stage.x + stage.width, 'panel is to the right of the canvas');
    assert.equal(await page.locator('#dsTabProperties').getAttribute('aria-selected'), 'true');
    await page.locator('#dsToolInsertrect').click();
    await page.locator('#designPanelBody .ds-stepper').first().waitFor();
    const width = page.locator('#designPanelBody [data-prop="w"] input, #designPanelBody [data-prop="width"] input').first();
    await width.fill('321');
    await width.press('Enter');
    await page.waitForFunction(() => Math.round(OmniDesign.editor.page.objects[0].w) === 321);
    assert.equal(await width.inputValue(), '321');
    await page.locator('#dsTabLayers').click();
    const layer = page.locator('.ds-layer').first();
    await layer.locator('[data-act=hidden]').click();
    await page.waitForFunction(() => OmniDesign.editor.page.objects[0].hidden === true);
    await layer.locator('[data-act=more]').click();
    await page.locator('.ds-menu').getByText('Rename', { exact: true }).click();
    await page.locator('.ds-modal input').fill('Front plate');
    await page.locator('.ds-modal [type=submit]').click();
    await page.waitForFunction(() => document.querySelector('.ds-layer-name')?.innerText.includes('Front plate'));
});

test('keyboard: move, duplicate, group, copy, paste, delete', async t => {
    const page = await open(t);
    await page.locator('#dsToolInsertrect').click();
    const x = await page.evaluate(() => OmniDesign.editor.page.objects[0].x);
    await page.keyboard.press('ArrowRight');
    assert.ok(await page.evaluate(() => OmniDesign.editor.page.objects[0].x) > x);
    await page.keyboard.press('Control+d');
    assert.equal((await objects(page)).length, 2);
    await page.keyboard.press('Control+a');
    await page.keyboard.press('Control+g');
    assert.deepEqual(await objects(page), ['group']);
    await page.keyboard.press('Control+Shift+g');
    assert.equal((await objects(page)).length, 2);
    await page.keyboard.press('Control+c');
    await page.keyboard.press('Control+v');
    await page.waitForFunction(() => OmniDesign.editor.page.objects.length === 4);
    await page.keyboard.press('Delete');
    assert.equal((await objects(page)).length, 2);
});

test('dragging on the canvas moves an object as one undo step', async t => {
    const page = await open(t);
    await page.locator('#dsToolInsertrect').click();
    const at = await canvas(page), before = await page.evaluate(() => ({ x: OmniDesign.editor.page.objects[0].x, undo: OmniDesign.editor.undo.length }));
    await page.mouse.move(at.x, at.y);
    await page.mouse.down();
    await page.mouse.move(at.x + 60, at.y + 40, { steps: 6 });
    await page.mouse.up();
    const after = await page.evaluate(() => ({ x: OmniDesign.editor.page.objects[0].x, undo: OmniDesign.editor.undo.length }));
    assert.ok(after.x > before.x);
    assert.equal(after.undo, before.undo + 1);
});

test('designs are saved encrypted, reopen, and appear in the sidebar, search, and trash', async t => {
    const page = await open(t);
    await page.locator('#dsEditableTitle').fill('Rocket plan');
    await page.locator('#dsEditableTitle').press('Enter');
    await page.locator('#dsToolInsertellipse').click();
    await page.evaluate(() => OmniDesign.flush());
    await saved(page);
    const raw = await page.evaluate(() => new Promise(resolve => { const r = indexedDB.open('omniwrite-designs'); r.onsuccess = () => { const q = r.result.transaction('designs').objectStore('designs').getAll(); q.onsuccess = () => { resolve(q.result.map(rec => Object.keys(rec).sort().join())); r.result.close(); }; }; }));
    assert.deepEqual(raw, ['data,id,iv']);
    await page.reload();
    await page.waitForFunction(() => window.OmniDesign?.editor.design && OmniDesign.isActive());
    assert.deepEqual(await objects(page), ['shape']);
    assert.equal(await page.title(), 'Rocket plan - Munetios OmniWrite');
    assert.equal(await page.locator('.document-item[data-design-id]').count(), 1);
    assert.equal(await page.evaluate(() => OmniDesign.search('rocket').length), 1);
    await page.locator('#dsMoreEditorBtn').click();
    await page.locator('.ds-menu .is-danger').click();
    await page.waitForFunction(() => !OmniDesign.isActive() && OmniDesign.trashed().length === 1);
    assert.equal(await page.locator('.document-item[data-design-id]').count(), 0);
});

test('exports SVG, PNG, PDF, and every 3D format', async t => {
    const page = await open(t);
    await page.locator('#dsToolInsertrect').click();
    const exportAs = async format => {
        await page.locator('#dsToolExport').click();
        await page.locator(`.ds-modal [data-format="${format}"]`).click();
        const [file] = await Promise.all([page.waitForEvent('download'), page.locator('.ds-modal [data-act=export]').click()]);
        await page.locator('.ds-modal').waitFor({ state: 'detached' });
        return { name: file.suggestedFilename(), data: await readFile(await file.path()) };
    };
    const svg = await exportAs('svg');
    assert.match(svg.name, /\.svg$/);
    assert.match(svg.data.toString(), /<svg/);
    assert.equal((await exportAs('png')).data.subarray(1, 4).toString(), 'PNG');
    assert.equal((await exportAs('pdf')).data.subarray(0, 5).toString(), '%PDF-');
    assert.equal(JSON.parse((await exportAs('mdesign')).data).format, 'mdesign');
    await page.locator('#dsKind3D').click();
    await page.locator('.ds-modal [data-act=new]').click();
    await page.waitForFunction(() => OmniDesign.editor.page.kind === '3d' && OmniDesign.editor.page.objects.length);
    const obj = await exportAs('obj');
    assert.match(obj.name, /\.obj$/);
    assert.match(obj.data.toString(), /^v /m);
    assert.match(obj.data.toString(), /^f /m);
    for (const format of ['stl', '3mf', 'glb', 'png']) assert.ok((await exportAs(format)).data.length > 100, format);
});

test('templates: 2D and 3D gallery, and Replace page or New page inside a design', async t => {
    const page = await open(t);
    await page.locator('#dsToolTemplates').click();
    await page.locator('.ds-modal [data-kind="3d"]').click();
    await page.locator('.ds-template').first().click();
    await page.waitForFunction(() => OmniDesign.editor.page.kind === '3d' && OmniDesign.editor.page.objects.length);
    await page.locator('#dsToolTemplates').click();
    await page.locator('.ds-modal [data-kind="2d"]').click();
    await page.locator('.ds-template').first().click();
    await page.locator('.ds-modal [data-act=new]').click();
    await page.waitForFunction(() => OmniDesign.editor.design.pages.length === 2);
    const failures = await page.evaluate(async () => {
        const bad = [];
        for (const tpl of OmniDesign.templates()) { const box = document.createElement('div'); await OmniDesign.fillTemplatePreview(box, tpl.id); if (!box.querySelector('canvas')) bad.push(tpl.id); }
        return bad;
    });
    assert.deepEqual(failures, []);
    await page.evaluate(() => { location.hash = '#/design/templates'; });
    await page.locator('.omni-tpl-design-card').first().waitFor();
    const chips = page.locator('.omni-tpl-chip');
    assert.deepEqual((await chips.allInnerTexts()).map(text => text.match(/All|2D|3D/)[0]), ['All', '2D', '3D']);
    await chips.nth(2).click();
    const names = await page.locator('.omni-tpl-design-card').count();
    assert.equal(names, await page.evaluate(() => OmniDesign3D.TEMPLATES.length + 1));
});

test('a design file and an OBJ model import as designs', async t => {
    const page = await open(t);
    await page.locator('#dsToolInsertrect').click();
    const cube = 'v 0 0 0\nv 10 0 0\nv 10 10 0\nv 0 10 0\nv 0 0 10\nv 10 0 10\nv 10 10 10\nv 0 10 10\nf 4 3 2 1\nf 5 6 7 8\nf 1 2 6 5\nf 2 3 7 6\nf 3 4 8 7\nf 4 1 5 8\n';
    await page.evaluate(text => OmniDesign.importFile(new File([text], 'cube.obj')), cube);
    await page.waitForFunction(() => OmniDesign.editor.page?.kind === '3d' && OmniDesign.editor.page.objects[0]?.type === 'mesh');
    assert.equal(await page.evaluate(() => OmniDesign.editor.design.title), 'cube');
    assert.ok(await page.evaluate(() => Object.keys(OmniDesign.editor.design.assets).length) === 1);
    await page.evaluate(() => OmniDesign.importFile(new File([JSON.stringify({ format: 'mdesign', version: 1, data: { title: 'Shared', pages: [{ kind: '2d', objects: [{ type: 'shape', shape: 'rect', x: 1, y: 1, w: 50, h: 50 }, { type: 'nonsense' }] }], assets: {} } })], 'x.mdesign')));
    await page.waitForFunction(() => OmniDesign.editor.design?.title === 'Shared');
    assert.deepEqual(await objects(page), ['shape']);
});

test('phones: nothing overflows, and the panel opens over the canvas', async t => {
    const page = await open(t, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    const overflow = await page.evaluate(() => [...document.querySelectorAll('#designEditorApp .ds-workspace, #designEditorApp .omni-toolbar-shell, #designEditorApp .ds-pages-bar, #designStage')].filter(el => { const r = el.getBoundingClientRect(); return r.right > innerWidth + 1 || r.left < -1; }).map(el => el.className));
    assert.deepEqual(overflow, []);
    assert.ok(await page.locator('#designPanel').isHidden());
    await page.evaluate(() => document.getElementById('dsToolPanel').click());
    assert.ok(await page.locator('#designPanel').isVisible());
    const box = await page.locator('#designPanel').boundingBox();
    assert.ok(box.x >= 0 && box.x + box.width <= 391);
});

test('a French page has no English design text', async t => {
    const page = await open(t, { storage: { 'omniwrite-lang': 'fr-FR' }, locale: 'fr-FR' });
    await page.waitForFunction(() => document.getElementById('dsTabProperties').innerText.trim() === 'Propriétés');
    const missing = await page.evaluate(async () => {
        const [en, fr] = await Promise.all(['en', 'fr'].map(l => fetch('languages/' + l + '.json').then(r => r.json())));
        return Object.keys({ ...OmniDesign2D.STRINGS, ...OmniDesign3D.STRINGS }).filter(key => !en[key] || !fr[key]);
    });
    assert.deepEqual(missing, []);
});

test('3D: turning 2D artwork into 3D objects, then arranging everything on the plate', async t => {
    const page = await open(t);
    await page.evaluate(() => { OmniDesign.stage.insert('rect'); OmniDesign.stage.insert('ellipse'); });
    await page.locator('#dsKind3D').click();
    await page.locator('.ds-modal').getByRole('button', { name: 'New page' }).click();
    await page.waitForFunction(() => OmniDesign.editor.page.kind === '3d');
    assert.deepEqual(await objects(page), ['extrude', 'extrude']);
    await page.evaluate(() => { OmniDesign.stage.insert('box'); OmniDesign.stage.insert('gear'); OmniDesign.stage.select([]); });
    const before = await page.evaluate(() => JSON.stringify(OmniDesign.editor.page.objects));
    await page.waitForFunction(() => document.getElementById('dsToolArrange').getAttribute('aria-disabled') === 'false');
    await page.locator('#dsToolArrange').click();
    await page.locator('.ds-menu').getByText('Arrange on plate').click();
    assert.notEqual(await page.evaluate(() => JSON.stringify(OmniDesign.editor.page.objects)), before);
    assert.deepEqual(await page.evaluate(() => OmniDesign3D.printCheck(OmniDesign.editor.page, OmniDesign.editor.design.assets).map(r => r.key)), ['design_check_ok']);
    await page.waitForFunction(() => document.getElementById('dsToolUndo').getAttribute('aria-disabled') === 'false');
    await page.locator('#dsToolUndo').click();
    assert.equal(await page.evaluate(() => JSON.stringify(OmniDesign.editor.page.objects)), before);
});

test('3D: objects resize on the canvas with the Select tool while the panel is closed', async t => {
    const page = await open(t);
    await page.locator('#dsKind3D').click();
    await page.waitForFunction(() => OmniDesign.editor.page.kind === '3d');
    await page.evaluate(() => { OmniDesign.stage.insert('box'); if (!document.getElementById('designPanel').hidden) document.getElementById('dsPanelBtn')?.click(); });
    await page.waitForTimeout(700);
    assert.equal(await page.evaluate(() => OmniDesign.stage.getTool()), 'select');
    const size = () => page.evaluate(() => { const o = OmniDesign.editor.page.objects[0]; return [o.w, o.d, o.h]; }), before = await size(), box = await page.locator('#designStage canvas').first().boundingBox();
    // The red and green dots stretch one side: find one on the overlay.
    const dot = await page.evaluate(() => { const c = document.querySelector('.od3-surface'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let x = 0, y = 0, n = 0, top = -1; for (let i = d.length - 4; i >= 0; i -= 4) if (Math.abs(d[i] - 240) < 6 && Math.abs(d[i + 1] - 80) < 6 && Math.abs(d[i + 2] - 110) < 6 && d[i + 3] > 250) { const py = Math.floor(i / 4 / c.width); if (top < 0) top = py; if (top - py > 14) break; x += i / 4 % c.width; y += py; n++; } const r = c.getBoundingClientRect(); return n ? [r.x + x / n * r.width / c.width, r.y + y / n * r.height / c.height] : null; });
    assert.ok(dot, 'no size dot');
    const middle = { x: box.x + box.width / 2, y: box.y + box.height / 2 }, away = [dot[0] - middle.x, dot[1] - middle.y], length = Math.hypot(...away);
    await page.mouse.move(...dot); await page.mouse.down();
    await page.mouse.move(dot[0] + away[0] / length * 60, dot[1] + away[1] / length * 60, { steps: 6 }); await page.mouse.up();
    assert.notDeepEqual(await size(), before);
    await page.locator('#dsToolUndo').click();
    assert.deepEqual(await size(), before);
});

test('the quick bar starts a design, then sizes, duplicates, and deletes', async t => {
    const page = await open(t);
    assert.equal(await page.locator('.ds-quick-start').isVisible(), true);
    await page.locator('[data-quick="rect"]').click();
    assert.equal((await objects(page)).length, 1);
    assert.equal(await page.locator('.ds-quick-start').count(), 0);
    await page.locator('[data-quick="duplicate"]').click();
    assert.equal((await objects(page)).length, 2);
    await page.locator('[data-quick="delete"]').click();
    assert.equal((await objects(page)).length, 1);
    await page.evaluate(() => OmniDesign.stage.selectAll());
    await page.locator('[data-quick="delete"]').click();
    await page.locator('#dsKind3D').click();
    await page.locator('[data-quick="box"]').click();
    if (!await page.locator('.ds-quick-size input').count()) await page.locator('[data-quick="size"]').click();
    const width = page.locator('.ds-quick input').first();
    await width.fill('55'); await width.press('Enter');
    assert.ok(await page.evaluate(() => { const o = OmniDesign.editor.page.objects[0]; return [o.w, o.d, o.h].includes(55); }));
});

test('Preview is a slideshow of every page with its controls', async t => {
    const page = await open(t);
    await page.evaluate(() => OmniDesign.stage.insert('rect'));
    await page.locator('#dsKind3D').click();
    await page.locator('.ds-modal [data-act="new"]').click();
    await page.evaluate(() => OmniDesign.stage.insert('box'));
    await page.locator('#dsPreviewBtn').click();
    const show = page.locator('.ds-show'), control = name => show.locator(`[data-show="${name}"]`), at = n => page.waitForFunction(n => new RegExp('(^|\\D)' + n + '\\D+2(\\D|$)').test(document.querySelector('.ds-show').innerText), n);
    for (const name of ['previous', 'play', 'next', 'speed', 'repeat', 'full', 'exit']) assert.equal(await control(name).count(), 1, name);
    await at(1);
    if (await control('play').getAttribute('aria-label') === await page.evaluate(() => OmniDesign.t('design_show_pause'))) await control('play').click();
    await page.mouse.move(400, 400);
    await control('next').click(); await at(2);
    await page.keyboard.press('ArrowLeft'); await at(1);
    await page.keyboard.press('End'); await at(2);
    await page.waitForFunction(() => document.querySelector('.ds-show canvas, .ds-show img, .ds-show svg'));
    await control('exit').click();
    await page.waitForFunction(() => !document.querySelector('.ds-show'));
    assert.deepEqual(await kinds(page), ['2d', '3d']);
});

test('Image to 3D: a picture becomes an object, with styles, preview, undo, and saving', async t => {
    const page = await open(t);
    await page.locator('#dsKind3D').click();
    await page.waitForFunction(() => OmniDesign.editor.page.kind === '3d');
    const buffer = Buffer.from(await page.evaluate(() => { const c = document.createElement('canvas'); c.width = 400; c.height = 300; const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, 400, 300); g.fillStyle = '#e0304a'; g.beginPath(); g.arc(200, 150, 110, 0, 7); g.fill(); g.fillStyle = '#2050d0'; g.fillRect(160, 110, 80, 80); return c.toDataURL().split(',')[1]; }), 'base64');
    const pick = async () => { const chooser = page.waitForEvent('filechooser'); await page.locator('#dsToolImage').click(); await (await chooser).setFiles({ name: 'Logo.png', mimeType: 'image/png', buffer }); await page.locator('.ds-convert-view canvas').waitFor(); };
    const add = page.locator('.ds-modal [data-act="add"]');
    await pick();
    assert.equal(await page.locator('[data-style="layers"]').getAttribute('aria-checked'), 'true');
    await page.waitForFunction(() => !document.querySelector('.ds-modal [data-act="add"]').disabled);
    await add.click();
    await page.waitForFunction(() => OmniDesign.editor.page.objects.length === 1);
    assert.deepEqual(await page.evaluate(() => { const o = OmniDesign.editor.page.objects[0]; return [o.type, o.children.length, o.name]; }), ['group', 2, 'Logo']);
    await page.locator('#dsToolUndo').click();
    assert.deepEqual(await objects(page), []);
    await pick();
    await page.locator('[data-style="relief"]').click();
    await page.waitForFunction(() => !document.querySelector('.ds-modal [data-act="add"]').disabled);
    await add.click();
    await page.waitForFunction(() => OmniDesign.editor.page.objects[0]?.type === 'mesh');
    assert.ok(await page.evaluate(() => { const { design, page } = OmniDesign.editor; return design.assets[page.objects[0].asset].startsWith('omni-mesh:'); }));
    await saved(page);
    await page.reload();
    await page.waitForFunction(() => window.OmniDesign?.editor.design?.pages[0].objects[0]?.type === 'mesh');
});

test('the font field opens OmniWrite\'s font picker with Design\'s own text settings', async t => {
    const page = await open(t);
    await page.evaluate(() => OmniDesign.stage.insert('body'));
    const field = page.locator('#designPanelBody [data-prop="font"] .ds-font-field'), picker = page.locator('#designFontPicker');
    const prop = key => page.evaluate(key => OmniDesign.stage.getProperties().find(d => d.key === key)?.value, key);
    const names = () => picker.locator('#designFontPicker-coreFontsInPicker .menu-text').allInnerTexts();
    await field.click();
    assert.deepEqual((await names()).slice(0, 2), ['Munetios UI v4 Font', 'Google Sans Flex']);
    for (const name of ['Lato', 'Montserrat', 'Oswald', 'Raleway', 'Nunito', 'Merriweather', 'Playfair Display', 'Lora', 'DM Sans', 'Work Sans', 'Rubik', 'Noto Sans', 'Bebas Neue', 'Dancing Script', 'Roboto Mono', 'Georgia', 'Impact']) assert.ok((await names()).includes(name), name);
    // Search, then Enter chooses and closes.
    await page.keyboard.type('playf');
    assert.equal(await picker.locator('.omni-font-option:visible').count(), 1);
    await page.keyboard.press('Enter');
    assert.equal(await prop('font'), "'Playfair Display', serif");
    await picker.waitFor({ state: 'hidden' });
    await page.waitForFunction(() => document.querySelector('.ds-font-field .mu-picker-value').textContent === 'Playfair Display');
    // Tune keeps the picker open; its right pane edits the selected text.
    await field.click();
    await picker.locator('.omni-font-option', { hasText: 'Lora' }).locator('.omni-font-tune').click();
    assert.equal(await prop('font'), "'Lora', serif");
    assert.equal(await picker.isVisible(), true);
    await picker.locator('[data-font-prop="weight"] button').last().click();
    assert.equal(await prop('weight'), 700);
    await picker.locator('[data-font-prop="italic"]').click();
    assert.equal(await prop('italic'), true);
    await page.waitForFunction(() => { const s = getComputedStyle(document.querySelector('#designFontPicker .omni-fs-preview')); return s.fontWeight === '700' && s.fontStyle === 'italic' && /Lora/.test(s.fontFamily); });
    await picker.locator('.omni-fs-reset').click();
    assert.deepEqual([await prop('weight'), await prop('italic')], [400, false]);
    // Pinning never changes the font. Escape closes and returns focus.
    await picker.locator('.omni-font-option', { hasText: 'Rubik' }).locator('.omni-font-pin').click();
    assert.equal(await picker.locator('.omni-pinned-font-list .menu-text').innerText(), 'Rubik');
    assert.equal(await prop('font'), "'Lora', serif");
    await page.keyboard.press('Escape');
    assert.equal(await picker.isVisible(), false);
    assert.equal(await field.evaluate(el => el === document.activeElement), true);
    // The interface font is stored the way Design always stored it, and undo works.
    await field.click();
    await picker.locator('#designFontPicker-coreFontsInPicker .menu-text', { hasText: 'Munetios UI v4 Font' }).click();
    assert.equal(await prop('font'), "'Munetios UI v4 Font', sans-serif");
    await page.locator('#dsToolUndo').click();
    assert.equal(await prop('font'), "'Lora', serif");
    // Uploaded fonts really load, although the page's security policy blocks data: fonts in stylesheets.
    await field.click();
    await picker.locator('input[type="file"]').setInputFiles(path.resolve(__dirname, '../../fonts/google-sans-code/google-sans-code.ttf'));
    await page.waitForFunction(() => [...document.fonts].some(face => /google-sans-code/.test(face.family) && face.status === 'loaded'));
    await picker.locator('.omni-font-option[data-font-source="uploaded"] .menu-text').click();
    assert.equal(await prop('font'), "'google-sans-code', sans-serif");
    await page.locator('#dsToolUndo').click();
    // 3D text uses the same picker.
    await page.evaluate(() => { while (OmniDesign.editor.undo.length) document.getElementById('dsToolUndo').click(); });
    await page.locator('#dsKind3D').click();
    await page.waitForFunction(() => OmniDesign.editor.page.kind === '3d');
    await page.evaluate(() => OmniDesign.stage.insert('text'));
    await field.click();
    await picker.locator('.omni-font-option', { hasText: 'Oswald' }).locator('.menu-text').click();
    assert.equal(await prop('font'), "'Oswald', sans-serif");
});
