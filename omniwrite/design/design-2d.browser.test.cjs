'use strict';
// DESIGN_PLAYWRIGHT_MODULE can point to an installed Playwright. Set DESIGN_SHOTS to a folder to keep screenshots.
const { before, after, test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const express = require('express');
const { chromium } = require(process.env.DESIGN_PLAYWRIGHT_MODULE || 'playwright');
let browser, server, origin;
const harness = mode => `<!doctype html><html lang="en-US"><head><meta charset="utf-8"><link rel="icon" href="data:,"><link rel="stylesheet" href="/munetios-ui/munetios-ui-v4.css">
<style>html,body{margin:0;height:100%;overflow:hidden}body{background:${mode === 'dark' ? '#110736' : '#e8edf8'}}#host{position:fixed;inset:0;overflow:hidden}</style></head>
<body class="${mode === 'dark' ? '' : 'omni-light-mode'}"><div id="host"></div><script src="/omniwrite/design/design-2d.js"></script><script src="/omniwrite/design/design-3d.js"></script><script src="/omniwrite/design/design-templates.js"></script><script>
const D = OmniDesign2D, assets = {}, log = [], state = { readOnly: false, commits: 0 };
const ctx = { t: k => { if (!D.STRINGS[k]) throw new Error('Missing string ' + k); return D.STRINGS[k]; }, locale: () => 'en-US', asset: id => assets[id], addAsset: s => { const id = 'a' + Object.keys(assets).length; assets[id] = s; return id; }, readOnly: () => state.readOnly,
    commit: () => { state.commits++; }, selectionChanged: () => { stage && (state.properties = stage.getProperties(), stage.actions()); }, viewChanged() {}, toolChanged: x => log.push('tool ' + x), contextMenu: (x, y) => log.push('menu ' + Math.round(x) + ',' + Math.round(y)), toast: (x, y) => log.push(y + ' ' + x) };
let stage = null, page = null;
stage = D.createStage(document.getElementById('host'), ctx);
function open(objects, extra) { state.commits = 0; log.length = 0; page = D.createPage({ width: 1000, height: 800, objects, ...extra }); stage.select([]); stage.setTool('select'); stage.setPage(page); return page; }
function at(x, y) { const m = document.querySelector('.od2-scene > g').getScreenCTM(); return [m.a * x + m.e, m.d * y + m.f]; }
function handle(id) { const r = document.querySelector('[data-handle="' + id + '"]').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }
const one = i => { const o = page.objects[i || 0]; return JSON.parse(JSON.stringify(o)); };
</script></body></html>`;
before(async () => {
    const root = path.resolve(__dirname, '../..'), app = express();
    for (const folder of ['omniwrite', 'munetios-ui', 'fonts']) app.use('/' + folder, express.static(path.join(root, folder)));
    app.get('/', (request, response) => response.type('html').send(harness(request.query.mode)));
    server = app.listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    origin = 'http://127.0.0.1:' + server.address().port;
    browser = await chromium.launch({ headless: true, channel: 'chrome' });
});
after(async () => { await browser?.close(); server?.closeAllConnections(); if (server) await new Promise(resolve => server.close(resolve)); });
async function open(t, options = {}, mode = 'light') {
    const context = await browser.newContext({ viewport: { width: 1200, height: 900 }, ...options }), page = await context.newPage(), problems = [];
    page.on('pageerror', e => problems.push(String(e)));
    page.on('console', m => { if (['error', 'warning'].includes(m.type())) problems.push(m.text()); });
    page.on('request', r => { if (!/^(http:\/\/127|data:|blob:|https:\/\/api\.munetios\.com\/fonts\/)/.test(r.url())) problems.push('request ' + r.url()); });
    t.after(async () => { await context.close(); assert.deepEqual(problems, []); });
    await page.goto(origin + '/?mode=' + mode);
    await page.evaluate(() => document.fonts.ready);
    return page;
}
const near = (a, b, d = 1.5) => assert.ok(Math.abs(a - b) <= d, a + ' is not near ' + b);
async function drag(page, from, to, { steps = 8, keys = [], up = true } = {}) {
    for (const k of keys) await page.keyboard.down(k);
    await page.mouse.move(...from); await page.mouse.down(); await page.mouse.move(...to, { steps });
    if (up) await page.mouse.up();
    for (const k of keys) await page.keyboard.up(k);
}
const spot = (page, x, y) => page.evaluate(([a, b]) => at(a, b), [x, y]);
const grip = (page, id) => page.evaluate(a => handle(a), id);
const box = (x, y, w, h, extra) => ({ type: 'rect', x, y, w, h, fill: '#8F5CFF', ...extra });
const start = (page, objects, extra) => page.evaluate(([o, e]) => { open(o, e); return page.objects.map(x => x.id); }, [objects, extra]);
const get = (page, i = 0) => page.evaluate(n => one(n), i);
const commits = page => page.evaluate(() => state.commits);
async function shot(page, name) { if (process.env.DESIGN_SHOTS) await page.screenshot({ path: path.join(process.env.DESIGN_SHOTS, name + '.png') }); }

test('every item can be inserted, drawn, described, copied, and removed', async t => {
    const page = await open(t);
    const result = await page.evaluate(() => {
        open([]);
        const out = [];
        for (const item of D.INSERTS) {
            const commits = state.commits, id = stage.insert(item.id), o = page.objects.find(x => x.id === id), g = document.querySelector('[data-id="' + id + '"]').getBBox();
            const properties = stage.getProperties();
            for (const d of properties) { ctx.t(d.labelKey); ctx.t(d.section); (d.options || []).forEach(x => x.labelKey ? ctx.t(x.labelKey) : x.label); if (d.value === undefined) throw new Error(item.id + ' ' + d.key); if (d.type === 'select' && !d.options.some(x => x.value === d.value)) throw new Error(item.id + ' ' + d.key + ' ' + d.value); if (d.type === 'range' && (d.value < d.min || d.value > d.max)) throw new Error(item.id + ' range ' + d.key); }
            out.push({ id: item.id, ok: !!o && stage.getSelection()[0] === id && state.commits === commits + 1 && (g.width > 5) && o.x >= 0 && o.x + o.w <= 1000 });
            // Setting every property to its own value must not change anything.
            const before = JSON.stringify(o);
            for (const d of properties) if (!['radius'].includes(d.key)) stage.setProperty(d.key, d.value, {});
            const now = page.objects.find(x => x.id === id), same = (a, b) => typeof a === 'number' ? Math.abs(a - b) < .6 : a && typeof a === 'object' ? Object.keys(a).every(k => same(a[k], b && b[k])) : a === b;
            if (!same(JSON.parse(before), now)) out.push({ id: item.id + ' changed ' + before + JSON.stringify(now), ok: false });
            stage.duplicateSelection(); stage.deleteSelection();
        }
        const count = page.objects.length, copies = (stage.selectAll(), stage.copySelection()), added = stage.addObjects(copies);
        return { out, count, total: page.objects.length, unique: new Set(page.objects.map(o => o.id)).size, added: added.length, layers: stage.layers().length };
    });
    assert.deepEqual(result.out.filter(o => !o.ok), []);
    assert.equal(result.total, result.count * 2); assert.equal(result.unique, result.total); assert.equal(result.added, result.count); assert.equal(result.layers, result.total);
    await shot(page, 'inserts');
});
test('move, guides, copy, and multi-select with a mouse', async t => {
    const page = await open(t);
    await start(page, [box(100, 100, 200, 100), box(600, 400, 100, 100)]);
    await drag(page, await spot(page, 200, 150), await spot(page, 253, 217), { keys: ['Control'] });
    let o = await get(page); near(o.x, 153); near(o.y, 167); assert.equal(await commits(page), 1);
    // Snaps the left edge to the second object.
    await drag(page, await spot(page, 253, 217), await spot(page, 253 + 443, 260), { up: false });
    assert.ok(await page.locator('.od2-guide').count() > 0); await shot(page, 'guides');
    await page.mouse.up();
    o = await get(page); assert.equal(o.x, 600); assert.equal(await page.locator('.od2-guide').count(), 0);
    // Alt drag makes a copy and leaves the original alone.
    await drag(page, await spot(page, 700, 240), await spot(page, 300, 640), { keys: ['Alt'] });
    assert.equal(await page.evaluate(() => page.objects.length), 3); assert.equal((await get(page)).x, 600); near((await get(page, 1)).x, 200, 3);
    // Shift adds and removes; the marquee selects what it touches.
    await page.mouse.click(...await spot(page, 700, 240));
    await page.keyboard.down('Shift'); await page.mouse.click(...await spot(page, 650, 450)); await page.keyboard.up('Shift');
    assert.equal(await page.evaluate(() => stage.getSelection().length), 2);
    await page.keyboard.down('Control'); await page.mouse.click(...await spot(page, 650, 450)); await page.keyboard.up('Control');
    assert.equal(await page.evaluate(() => stage.getSelection().length), 1);
    await drag(page, await spot(page, 20, 20), await spot(page, 980, 780));
    assert.equal(await page.evaluate(() => stage.getSelection().length), 3);
    await page.mouse.click(...await spot(page, 20, 20)); assert.equal(await page.evaluate(() => stage.getSelection().length), 0);
});
test('resize and rotate, also for turned objects and several objects', async t => {
    const page = await open(t);
    await start(page, [box(300, 300, 200, 100)]);
    await page.evaluate(() => stage.selectAll());
    let g = await grip(page, 'se'), to = await spot(page, 611, 487);
    await drag(page, g, to, { keys: ['Control'] });
    let o = await get(page); near(o.w, 311); near(o.h, 187); near(o.x, 300, .01); near(o.y, 300, .01);
    await start(page, [box(300, 300, 200, 100)]); await page.evaluate(() => stage.selectAll());
    await drag(page, await grip(page, 'nw'), await spot(page, 200, 250), { keys: ['Shift'] });
    o = await get(page); near(o.w / o.h, 2, .001); near(o.x + o.w, 500, .01); near(o.y + o.h, 400, .01);
    // A turned object keeps the opposite corner in place.
    await start(page, [box(400, 300, 200, 100, { rotation: 30 })]); await page.evaluate(() => stage.selectAll());
    const corner = (b, sx, sy) => { const a = b.rotation * Math.PI / 180, x = sx * b.w / 2, y = sy * b.h / 2; return [b.x + b.w / 2 + x * Math.cos(a) - y * Math.sin(a), b.y + b.h / 2 + x * Math.sin(a) + y * Math.cos(a)]; };
    const b0 = await get(page), target = await spot(page, 720, 520);
    await drag(page, await grip(page, 'se'), target);
    o = await get(page); corner(o, -1, -1).forEach((v, i) => near(v, corner(b0, -1, -1)[i], .01)); near(corner(o, 1, 1)[0], 720, 2); near(corner(o, 1, 1)[1], 520, 2);
    await shot(page, 'turned');
    // Rotating: Shift snaps to 15 degrees; the center stays.
    await start(page, [box(400, 300, 200, 100)]); await page.evaluate(() => stage.selectAll());
    await drag(page, await grip(page, 'rotate'), await spot(page, 700, 330), { keys: ['Shift'] });
    o = await get(page); near(o.rotation % 15, 0, 1e-6); assert.ok(o.rotation > 60 && o.rotation < 100); near(o.x, 400, .01);
    // Several objects scale and turn around one frame.
    await start(page, [box(200, 200, 100, 100), box(500, 400, 100, 100, { rotation: 90 }), { type: 'line', x: 200, y: 500, w: 100, h: 0 }, { type: 'text', text: 'Hello', x: 300, y: 250, w: 200, fontSize: 40 }]);
    await page.evaluate(() => stage.selectAll()); await shot(page, 'multi');
    await drag(page, await grip(page, 'se'), await spot(page, 1000, 800), { keys: ['Control'] });
    const all = await page.evaluate(() => page.objects); near(all[0].w, 200, 6); near(all[0].x, 200, .1); near(all[1].w, 200, 6); near(all[2].w, 200, 6); near(all[3].fontSize, 80, 3); near(all[1].rotation, 90, .01);
    const before = await page.evaluate(() => page.objects.map(p => [p.x + p.w / 2, p.y + p.h / 2, p.rotation]));
    await page.evaluate(() => stage.zoomFit());
    await page.evaluate(() => { stage.setZoom(.5); });
    const centerShot = await page.evaluate(() => { const r = [...document.querySelectorAll('[data-handle]')].filter(h => ['nw', 'se'].includes(h.dataset.handle)).map(h => h.getBoundingClientRect()); return [(r[0].x + r[1].x + r[0].width) / 2, (r[0].y + r[1].y + r[0].height) / 2]; });
    const turnAt = await grip(page, 'rotate');
    await drag(page, turnAt, [centerShot[0] + (centerShot[1] - turnAt[1]) , centerShot[1]], { keys: ['Shift'], steps: 12 });
    const now = await page.evaluate(() => page.objects.map(p => [p.x + p.w / 2, p.y + p.h / 2, p.rotation]));
    now.forEach((n, i) => { near(((n[2] - before[i][2]) + 360) % 360, 90, .01); near(Math.hypot(n[0] - now[0][0], n[1] - now[0][1]), Math.hypot(before[i][0] - before[0][0], before[i][1] - before[0][1]), .01); });
});
test('line ends move alone and text corners scale the type', async t => {
    const page = await open(t);
    await start(page, [{ type: 'arrow', x: 200, y: 300, w: 300, h: 0, strokeWidth: 8 }]); await page.evaluate(() => stage.selectAll());
    assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('[data-handle]')].map(h => h.dataset.handle)), ['start', 'end']);
    await drag(page, await grip(page, 'end'), await spot(page, 420, 640), { keys: ['Control'] });
    let o = await get(page), a = o.rotation * Math.PI / 180; near(o.x + o.w / 2 - Math.cos(a) * o.w / 2, 200, .1); near(o.y - Math.sin(a) * o.w / 2, 300, .1); near(o.y + Math.sin(a) * o.w / 2, 640, 2);
    await start(page, [{ type: 'text', text: 'Hello wide world of words', x: 200, y: 200, w: 300, fontSize: 40 }]); await page.evaluate(() => stage.selectAll());
    const h0 = (await get(page)).h;
    await drag(page, await grip(page, 'e'), await spot(page, 760, 230));
    o = await get(page); near(o.w, 560, 2); assert.ok(o.h < h0); assert.equal(o.y, 200); assert.equal(o.fontSize, 40);
    await drag(page, await grip(page, 'se'), await spot(page, 480, 220));
    o = await get(page); assert.ok(o.fontSize < 30); near(o.y, 200, .1); near(o.x, 200, .1);
});
test('groups: enter with a double click, move a child, and keep positions', async t => {
    const page = await open(t);
    const ids = await start(page, [box(200, 200, 100, 100), box(400, 400, 100, 100), box(800, 100, 50, 50)]);
    await page.evaluate(i => { stage.select(i); stage.group(); stage.setProperty('rotation', 90, {}); }, ids.slice(0, 2));
    const g = await get(page, 0); assert.equal(g.type, 'group'); near(g.x, 200, .01); near(g.w, 300, .01);
    // After a 90 degree turn the first square is at the top right.
    await page.mouse.dblclick(...await spot(page, 450, 250));
    assert.deepEqual(await page.evaluate(() => stage.getSelection()), [ids[0]]); await shot(page, 'group');
    assert.deepEqual(await page.evaluate(() => { const p = Object.fromEntries(stage.getProperties().map(d => [d.key, d.value])); return [p.x, p.y, p.rotation]; }), [400, 200, 90]);
    await drag(page, await spot(page, 450, 250), await spot(page, 550, 150), { keys: ['Control'] });
    let world = await page.evaluate(() => { const p = Object.fromEntries(stage.getProperties().map(d => [d.key, d.value])); return [p.x, p.y]; }); near(world[0], 500, 2); near(world[1], 100, 2);
    await page.mouse.click(...await spot(page, 20, 700)); await page.mouse.click(...await spot(page, 550, 150));
    assert.equal((await page.evaluate(() => stage.getSelection()))[0], g.id);
    // Resizing and ungrouping keep the look.
    await drag(page, await grip(page, 'se'), await spot(page, 300, 700));
    const markup = await page.evaluate(() => { const r = [...document.querySelectorAll('.od2-scene path')].map(p => { const b = p.getBoundingClientRect(); return [b.x, b.y, b.width].map(Math.round); }); stage.ungroup(); return [r, [...document.querySelectorAll('.od2-scene path')].map(p => { const b = p.getBoundingClientRect(); return [b.x, b.y, b.width].map(Math.round); })]; });
    markup[0].sort().forEach((r, i) => r.forEach((v, k) => near(v, markup[1].sort()[i][k])));
    assert.equal(await page.evaluate(() => page.objects.length), 3);
});
test('typing in place: text, shapes, notes, tables, and empty text', async t => {
    const page = await open(t);
    await start(page, [{ type: 'text', text: 'Hello', x: 100, y: 100, w: 400, fontSize: 40, rotation: 12 }, box(100, 400, 200, 100), { type: 'table', x: 500, y: 400, w: 400, h: 200, cells: [['A', 'B'], ['1', '2']] }, { type: 'sticky', x: 600, y: 60, w: 200, h: 200 }]);
    await page.mouse.dblclick(...await spot(page, 150, 105));
    assert.equal(await page.evaluate(() => stage.isEditing()), true);
    const area = page.locator('.omni-design-2d textarea');
    const over = await page.evaluate(() => { const r = document.querySelector('textarea').getBoundingClientRect(), o = page.objects[0], [x, y] = at(o.x + o.w / 2, o.y + o.h / 2); return [r.x + r.width / 2 - x, r.y + r.height / 2 - y]; }); near(over[0], 0, 3); near(over[1], 0, 3);
    await page.keyboard.type('Good morning, this is a longer line that wraps'); await shot(page, 'typing');
    const lines = await page.evaluate(() => { const a = document.querySelector('textarea'); return [a.scrollHeight, a.clientHeight]; }); assert.ok(lines[0] <= lines[1] + 1, 'the editor does not wrap differently: ' + lines);
    assert.equal(await commits(page), 0);
    await page.keyboard.press('Escape'); assert.equal(await area.count(), 0); assert.equal(await commits(page), 1); assert.match((await get(page)).text, /^Good morning/);
    await page.mouse.dblclick(...await spot(page, 200, 450)); await page.keyboard.type('Go'); await page.mouse.click(...await spot(page, 20, 780));
    assert.equal((await get(page, 1)).text, 'Go'); assert.equal(await commits(page), 2);
    await page.mouse.dblclick(...await spot(page, 600, 450)); await page.keyboard.type('Name'); await page.keyboard.press('Tab'); await page.keyboard.type('Size'); await page.keyboard.press('Tab'); await page.keyboard.type('9'); await page.keyboard.press('Shift+Tab'); await page.keyboard.press('Escape');
    assert.deepEqual((await get(page, 2)).cells, [['Name', 'Size'], ['9', '2']]);
    const grid = await page.evaluate(() => { const size = () => { const c = page.objects[2].cells; return [c.length, c[0].length]; }, out = []; for (const id of ['addRow', 'addColumn', 'removeRow', 'removeColumn']) { stage.runAction(id); out.push(size()); } return out; });
    assert.deepEqual(grid, [[3, 2], [3, 3], [2, 3], [2, 2]]);
    await page.mouse.dblclick(...await spot(page, 700, 160)); await page.keyboard.type('A note with enough words to need more room than the little square has at first, so it grows'); await page.keyboard.press('Escape'); assert.ok((await get(page, 3)).h > 200);
    await page.mouse.dblclick(...await spot(page, 150, 125)); await page.keyboard.press('Control+A'); await page.keyboard.press('Delete'); await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(() => page.objects.length), 3);
    // Undo while typing leaves nothing behind.
    await page.mouse.dblclick(...await spot(page, 200, 450)); await page.keyboard.type('zzz');
    await page.evaluate(() => { const c = state.commits; stage.setPage(D.normalizePage(JSON.parse(JSON.stringify(page)))); if (state.commits !== c) throw new Error('committed'); });
    assert.equal(await area.count(), 0); assert.equal(await page.evaluate(() => stage.isEditing()), false);
});
test('pen, highlighter, and eraser', async t => {
    const page = await open(t);
    await start(page, []);
    await page.evaluate(() => { stage.setTool('pen'); stage.setProperty('penColor', '#FF0000', {}); });
    const draw = async pts => { await page.mouse.move(...await spot(page, ...pts[0])); await page.mouse.down(); for (const p of pts.slice(1)) await page.mouse.move(...await spot(page, ...p), { steps: 6 }); await page.mouse.up(); };
    await draw([[100, 100], [200, 200], [300, 100], [200, 60], [120, 180]]); await page.evaluate(() => stage.setTool('highlighter')); await draw([[100, 400], [600, 420]]); await page.evaluate(() => stage.setTool('pen')); await page.mouse.click(...await spot(page, 800, 600));
    const list = await page.evaluate(() => page.objects); assert.equal(list.length, 3); assert.equal(list[0].stroke, '#FF0000'); assert.equal(list[1].highlighter, true); near(list[0].x, 100, 4); assert.equal(await commits(page), 3); await shot(page, 'pen');
    await page.evaluate(() => stage.setTool('eraser')); await drag(page, await spot(page, 400, 300), await spot(page, 400, 500)); assert.equal(await page.evaluate(() => page.objects.length), 2); assert.equal(await commits(page), 4);
    await page.evaluate(() => { stage.setTool('select'); }); await page.mouse.click(...await spot(page, 150, 150)); assert.equal(await page.evaluate(() => stage.getSelection().length), 1);
    await drag(page, await grip(page, 'e'), await spot(page, 500, 130)); assert.ok((await get(page)).w > 380);
});
test('zoom, pan, fit, and the wheel', async t => {
    const page = await open(t);
    await start(page, [box(100, 100, 100, 100)]);
    const under = await spot(page, 700, 300), z = await page.evaluate(() => stage.getZoom());
    await page.mouse.move(...under); await page.keyboard.down('Control'); await page.mouse.wheel(0, -240); await page.keyboard.up('Control');
    await page.waitForFunction(v => stage.getZoom() > v, z); (await spot(page, 700, 300)).forEach((v, i) => near(v, under[i], .5));
    const a = await spot(page, 0, 0); await page.mouse.wheel(30, 50); await page.waitForTimeout(80); const b = await spot(page, 0, 0); near(b[0], a[0] - 30, .5); near(b[1], a[1] - 50, .5);
    await page.evaluate(() => stage.setTool('pan')); await drag(page, [600, 400], [650, 440]); const c = await spot(page, 0, 0); near(c[0], b[0] + 50, .5);
    await page.evaluate(() => stage.zoomFit()); near(await page.evaluate(() => stage.getZoom()), z, 1e-6);
    await page.setViewportSize({ width: 700, height: 500 }); await page.evaluate(() => stage.resize()); assert.ok(await page.evaluate(() => stage.getZoom()) < z);
    await page.mouse.move(300, 200); await page.mouse.down({ button: 'middle' }); await page.mouse.move(360, 240); await page.mouse.up({ button: 'middle' }); assert.equal(await commits(page), 0);
});
test('lost pointers, Escape, blur, and undo never leave a stuck drag', async t => {
    const page = await open(t);
    await start(page, [box(300, 300, 200, 100)]);
    const from = await spot(page, 400, 350), to = await spot(page, 600, 500), check = async () => { const o = await get(page); assert.deepEqual([o.x, o.y, o.w], [300, 300, 200]); assert.equal(await commits(page), 0); await page.mouse.up(); await page.mouse.move(700, 100); await page.mouse.move(...from); assert.deepEqual((await get(page)).x, 300); assert.equal(await page.locator('.od2-guide').count(), 0); };
    await drag(page, from, to, { up: false }); assert.notEqual((await get(page)).x, 300); assert.equal(await page.evaluate(() => stage.cancel()), true); await check();
    await drag(page, from, to, { up: false }); await page.evaluate(() => window.dispatchEvent(new Event('blur'))); await check();
    await drag(page, from, to, { up: false }); await page.evaluate(() => document.querySelector('.omni-design-2d').dispatchEvent(new PointerEvent('pointercancel', { pointerId: 1, bubbles: true }))); await check();
    await drag(page, from, to, { up: false }); await page.evaluate(() => document.querySelector('.omni-design-2d').releasePointerCapture(1)); await page.mouse.move(610, 510); await check();
    await drag(page, from, to, { up: false }); await page.evaluate(() => { const copy = JSON.parse(JSON.stringify(page)); copy.objects[0].x = 300; copy.objects[0].y = 300; page = copy; stage.setPage(page); }); await page.mouse.move(650, 600); await check();
    await drag(page, from, to, { up: false }); await page.evaluate(() => { stage.setActive(false); stage.setActive(true); }); await check();
    await drag(page, from, to, { keys: [], up: false }); await page.mouse.up(); assert.equal(await commits(page), 1);
});
test('read-only pages can be viewed and selected, not changed', async t => {
    const page = await open(t);
    const ids = await start(page, [box(300, 300, 200, 100), { type: 'text', text: 'Hi', x: 50, y: 50, w: 200 }]);
    const before = await page.evaluate(() => { state.readOnly = true; return JSON.stringify(page.objects); });
    await page.mouse.click(...await spot(page, 400, 350)); assert.deepEqual(await page.evaluate(() => stage.getSelection()), [ids[0]]); assert.equal(await page.locator('[data-handle]').count(), 0);
    await drag(page, await spot(page, 400, 350), await spot(page, 500, 400)); await page.mouse.dblclick(...await spot(page, 60, 70));
    await page.evaluate(() => { stage.selectAll(); stage.deleteSelection(); stage.nudge(5, 5); stage.insert('rect'); stage.duplicateSelection(); stage.group(); stage.setProperty('fillColor', '#000000', {}); stage.align('left'); stage.order('back'); stage.runAction('lock'); stage.addObjects([{ type: 'rect' }]); stage.setLayer(page.objects[0].id, { hidden: true }); stage.moveLayer(page.objects[0].id, page.objects[1].id, 'before'); stage.startEditing(page.objects[1].id); });
    assert.equal(await page.evaluate(() => JSON.stringify(page.objects)), before); assert.equal(await commits(page), 0); assert.equal(await page.evaluate(() => stage.isEditing()), false);
});
test('commands: align, distribute, order, lock, flip, styles, layers, properties', async t => {
    const page = await open(t);
    const result = await page.evaluate(() => {
        const out = {}, xs = () => page.objects.map(o => Math.round(o.x)), names = () => page.objects.map(o => o.name).join('');
        open([['a', 100, 100], ['b', 300, 200], ['c', 700, 150]].map(([name, x, y]) => ({ type: 'rect', name, x, y, w: 100, h: 50, fill: '#111111' })));
        const [a, b, c] = page.objects.map(o => o.id);
        stage.selectAll(); stage.distribute('x'); out.distribute = xs(); stage.align('left'); out.left = xs(); stage.select([a]); stage.align('right'); out.page = xs();
        stage.order('front'); out.front = names(); stage.order('backward'); out.backward = names(); stage.order('back'); out.back = names(); stage.order('forward'); out.forward = names();
        stage.setProperty('fillKind', 'gradient', {}); stage.setProperty('fillColor2', '#00FF00', {}); stage.setProperty('shadow', true, {}); stage.setProperty('rotation', 400, {}); stage.runAction('copyStyle'); stage.select([b, c]); out.mixed = stage.getProperties().find(d => d.key === 'fillColor').value; stage.runAction('pasteStyle'); out.pasted = page.objects.filter(o => o.fill.to === '#00FF00' && o.shadow).length;
        out.rotation = page.objects.find(o => o.id === a).rotation;
        stage.runAction('lock'); const n = page.objects.length; stage.deleteSelection(); stage.nudge(50, 0); out.locked = page.objects.length === n && stage.getProperties()[0].key === 'locked' && stage.actions().map(x => x.id).join(); stage.runAction('unlock');
        const live = state.commits; stage.setProperty('opacity', 40, { live: true }); stage.setProperty('opacity', 30, { live: true }); out.live = state.commits - live; stage.setProperty('opacity', 30, { live: false }); out.final = state.commits - live; out.opacity = page.objects.filter(o => o.opacity === .3).length;
        stage.select([a]); stage.runAction('flipH'); out.flip = page.objects.find(o => o.id === a).rotation;
        stage.select([a, b]); stage.group(); const g = stage.getSelection()[0]; stage.moveLayer(c, a, 'before'); out.moved = page.objects.length === 1 && page.objects[0].children.length === 3; stage.moveLayer(g, a, 'after'); out.self = page.objects.length;
        stage.setLayer(b, { name: 'Bee', hidden: true }); out.layers = stage.layers().map(l => [l.name, l.depth, l.hidden]); stage.select([b, a, c]); stage.deleteSelection(); out.empty = page.objects.length;
        stage.select([]); stage.setProperty('preset', 'a4', {}); out.size = [page.width, page.height]; stage.setProperty('bgKind', 'none', {}); out.bg = page.background; stage.setProperty('bgKind', 'gradient', {}); out.bg2 = page.background.type;
        out.long = stage.insert('qr', { text: 'x'.repeat(3000) }); out.toast = log.at(-1); stage.insert('icon', { glyph: 'home' }); out.icon = page.objects.at(-1).glyph; out.none = stage.insert('nope');
        return out;
    });
    assert.deepEqual(result.distribute, [100, 400, 700]); assert.deepEqual(result.left, [100, 100, 100]); assert.deepEqual(result.page, [900, 100, 100]);
    assert.deepEqual([result.front, result.backward, result.back, result.forward], ['bca', 'bac', 'abc', 'bac']);
    assert.equal(result.mixed, '#111111'); assert.equal(result.pasted, 3); assert.equal(result.rotation, 40); assert.equal(result.locked, 'unlock'); assert.deepEqual([result.live, result.final, result.opacity], [0, 1, 2]); assert.equal(result.flip, -40);
    assert.equal(result.moved, true); assert.equal(result.self, 1); assert.equal(result.layers.length, 4); assert.equal(result.empty, 0);
    assert.deepEqual(result.size, [794, 1123]); assert.equal(result.bg, 'transparent'); assert.equal(result.bg2, 'linear'); assert.equal(result.long, null); assert.match(result.toast, /^error/); assert.equal(result.icon, 'home'); assert.equal(result.none, null);
});
test('touch: tap, drag, pinch, long press, and big handles', async t => {
    const page = await open(t, { hasTouch: true, isMobile: true, viewport: { width: 400, height: 700 }, deviceScaleFactor: 2 });
    const client = await page.context().newCDPSession(page), touch = (type, ...points) => client.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) });
    await start(page, [box(300, 300, 300, 200)]);
    const p = await spot(page, 450, 400);
    await touch('touchStart', p); await touch('touchEnd'); assert.equal(await page.evaluate(() => stage.getSelection().length), 1); await shot(page, 'touch');
    assert.ok((await page.locator('[data-handle="se"]').boundingBox()).width >= 14);
    await touch('touchStart', p); for (let i = 1; i < 6; i++) await touch('touchMove', [p[0] + i * 8, p[1] + i * 5]); await touch('touchEnd'); const moved = await get(page); near(moved.x, 300 + 40 / await page.evaluate(() => stage.getZoom()), 25); assert.equal(await commits(page), 1);
    // A handle can be grabbed 18 px away.
    const h = await grip(page, 'se'); await touch('touchStart', [h[0] + 13, h[1] + 13]); for (let i = 1; i < 5; i++) await touch('touchMove', [h[0] + 13 + i * 10, h[1] + 13 + i * 10]); await touch('touchEnd'); const wide = await get(page); assert.ok(wide.w > 340, JSON.stringify([moved, wide]));
    // The second finger cancels a drag and zooms.
    const before = await get(page), z = await page.evaluate(() => stage.getZoom()), count = await commits(page), q = await spot(page, before.x + 50, before.y + 50);
    await touch('touchStart', q); await touch('touchMove', [q[0] + 30, q[1]]); await touch('touchStart', [q[0] + 30, q[1]], [q[0] - 60, q[1] + 60]); await touch('touchMove', [q[0] + 60, q[1] - 20], [q[0] - 110, q[1] + 120]); await touch('touchMove', [q[0] + 80, q[1] - 30], [q[0] - 130, q[1] + 140]); await touch('touchEnd');
    assert.equal((await get(page)).x, before.x); assert.equal(await commits(page), count); assert.ok(await page.evaluate(() => stage.getZoom()) > z * 1.5);
    await page.evaluate(() => { stage.zoomFit(); stage.select([]); log.length = 0; }); const o = await get(page), r = await spot(page, o.x + 60, o.y + 60);
    await touch('touchStart', r); await page.waitForFunction(() => log.some(x => x.startsWith('menu'))); await touch('touchEnd'); assert.deepEqual((await page.evaluate(() => log)).map(x => x.split(' ')[0]), ['menu']); assert.equal(await page.evaluate(() => stage.getSelection().length), 1);
    // Works again right after the long press.
    await touch('touchStart', r); for (let i = 1; i < 6; i++) await touch('touchMove', [r[0] - i * 8, r[1]]); await touch('touchEnd'); assert.ok((await get(page)).x < o.x - 40);
});
test('context menu and hover', async t => {
    const page = await open(t);
    const ids = await start(page, [box(300, 300, 200, 100)]);
    await page.mouse.click(...await spot(page, 350, 350), { button: 'right' }); assert.deepEqual(await page.evaluate(() => stage.getSelection()), ids); assert.match((await page.evaluate(() => log)).at(-1), /^menu/);
    await page.mouse.click(...await spot(page, 20, 20), { button: 'right' }); assert.deepEqual(await page.evaluate(() => stage.getSelection()), []);
    await page.mouse.move(...await spot(page, 350, 350)); assert.equal(await page.evaluate(() => document.querySelector('.omni-design-2d').style.cursor), 'move');
});

const PICTURE = () => { const c = document.createElement('canvas'); c.width = 80; c.height = 40; const x = c.getContext('2d'); x.fillStyle = '#ff0000'; x.fillRect(0, 0, 40, 40); x.fillStyle = '#0000ff'; x.fillRect(40, 0, 40, 40); return c.toDataURL(); };
const SAMPLE = [
    { type: 'rect', x: 40, y: 40, w: 220, h: 140, radius: 30, fill: { type: 'linear', from: '#FF7AC6', to: '#4B2FD6', angle: 30 }, stroke: '#1D2433', strokeWidth: 8, strokeStyle: 'dashed', rotation: 12, text: 'Shape' },
    { type: 'star', x: 320, y: 30, w: 160, h: 160, points: 7, fill: '#F2A600', shadow: { color: '#000000', opacity: .5, blur: 20, distance: 16, angle: 45 }, opacity: .7 },
    { type: 'text', x: 520, y: 40, w: 420, text: 'Hello there, this text wraps\nand spaces', fontSize: 38, letterSpacing: 2, align: 'center', italic: true },
    { type: 'text', x: 520, y: 210, w: 300, text: 'Right side', fontSize: 60, weight: 300, align: 'right', fill: '#FFE58A', radius: 12 },
    { type: 'image', x: 40, y: 230, w: 160, h: 160, asset: 'pic', naturalWidth: 80, naturalHeight: 40, radius: 40, flipX: true },
    { type: 'image', x: 220, y: 230, w: 160, h: 160, asset: 'pic', naturalWidth: 80, naturalHeight: 40, fit: 'contain', stroke: '#00AA00', strokeWidth: 4 },
    { type: 'icon', x: 400, y: 230, w: 100, h: 100, glyph: 'favorite', color: '#D8527E' }, { type: 'sticky', x: 850, y: 180, w: 130, h: 130, text: 'Note', rotation: -8 },
    { type: 'table', x: 40, y: 430, w: 300, h: 160, cells: [['A', 'B'], ['1', '2']], radius: 24 }, { type: 'bar-x' }, { type: 'chart', chart: 'bar', x: 360, y: 420, w: 300, h: 200, fontSize: 18, data: 'A, 10\nB, -4\nC, 7' }, { type: 'chart', chart: 'pie', x: 680, y: 340, w: 300, h: 160, fontSize: 18, data: 'A, 10\nB, 4\nC, 7' }, { type: 'chart', chart: 'line', x: 680, y: 510, w: 300, h: 130, fontSize: 16, data: 'A, 1\nB, 4\nC, 2' },
    { type: 'qr', x: 40, y: 620, w: 150, h: 150, text: 'https://www.munetios.com' }, { type: 'arrow', x: 220, y: 700, w: 180, h: 0, strokeWidth: 10, rotation: -20, startHead: 'dot' }, { type: 'line', x: 220, y: 750, w: 180, h: 0, strokeWidth: 8, strokeStyle: 'dotted' },
    { type: 'stroke', x: 430, y: 660, w: 160, h: 90, strokeWidth: 12, points: [0, 0, .5, .3, 1, .9, .6, 0, .2, 1, 1, .5] },
    { type: 'group', x: 640, y: 670, w: 200, h: 100, rotation: -10, opacity: .6, shadow: { color: '#1B1238', opacity: .4, blur: 14, distance: 10, angle: 90 }, children: [{ type: 'ellipse', x: 0, y: 0, w: 100, h: 100, fill: '#00B894' }, { type: 'gear', x: 80, y: 0, w: 120, h: 100, fill: '#6A4CE2' }] }, { type: 'ring', x: 900, y: 680, w: 180, h: 180, fill: '#EE7FAC' }
];
test('exports: SVG and canvas look the same as the stage; every format is valid', async t => {
    const page = await open(t);
    await page.evaluate(([source, picture]) => { assets.pic = eval('(' + picture + ')')(); open(source); }, [SAMPLE, PICTURE.toString()]);
    await page.waitForTimeout(300);
    const live = await page.locator('.omni-design-2d').screenshot({ clip: undefined });
    const result = await page.evaluate(async shot => {
        const load = source => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error('picture')); i.src = source; });
        const pixels = (image, w, h, sx = 0, sy = 0, sw = image.width, sh = image.height) => { const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d'); x.drawImage(image, sx, sy, sw, sh, 0, 0, w, h); return x.getImageData(0, 0, w, h).data; };
        // Share of clearly different pixels, ignoring one-pixel edges.
        const differ = (a, b, w, h) => { let n = 0; for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) { let low = 1e9; for (let j = -1; j < 2; j++) for (let i = -1; i < 2; i++) { let d = 0; for (let k = 0; k < 4; k++) d += Math.abs(a[(y * w + x) * 4 + k] - b[((y + j) * w + x + i) * 4 + k]); low = Math.min(low, d); } if (low > 60) n++; } return n / w / h; };
        const out = {}, blobs = {};
        for (const f of D.EXPORTS) { const b = await D.exportPage(page, { format: f.id, scale: 2, assets, title: 'A <b> & "c"' }); blobs[f.id] = b; out[f.id] = [b.type, b.size]; }
        const png = await load(URL.createObjectURL(blobs.png)); out.pngSize = [png.width, png.height];
        const svg = await blobs.svg.text(), doc = new DOMParser().parseFromString(svg, 'image/svg+xml'); out.svgOk = !doc.querySelector('parsererror') && doc.documentElement.namespaceURI === 'http://www.w3.org/2000/svg'; out.title = doc.querySelector('title').textContent;
        out.unsafe = [...doc.querySelectorAll('*')].flatMap(e => [...(/^(script|foreignObject)$/i.test(e.tagName) ? [e.tagName] : []), ...[...e.attributes].filter(a => /^on/i.test(a.name) || /href$/.test(a.name) && !/^data:image\//.test(a.value)).map(a => a.name)]);
        // The SVG inside this document can use the page fonts, so it is compared inline through a screenshot of the stage.
        const m = document.querySelector('.od2-scene > g').getScreenCTM(), k = m.a, w = Math.round(1000 * k), h = Math.round(800 * k), screen = await load('data:image/png;base64,' + shot);
        const canvasPixels = pixels(await load(URL.createObjectURL(await D.exportPage(page, { format: 'png', scale: k, assets }))), w, h), stagePixels = pixels(screen, w, h, m.e, m.f, 1000 * k, 800 * k); out.parity = differ(canvasPixels, stagePixels, w, h);
        const clear = await load(URL.createObjectURL(await D.exportPage(page, { format: 'png', scale: 1, assets, transparent: true }))); out.clear = pixels(clear, 1000, 800)[3]; out.white = pixels(png, 1000, 800)[3];
        for (const f of ['jpg', 'webp']) { const i = await load(URL.createObjectURL(blobs[f])); out[f + 'Size'] = i.width; out[f + 'Diff'] = differ(pixels(i, w, h), pixels(png, w, h), w, h); }
        const part = await load(URL.createObjectURL(await D.exportPage(page, { format: 'png', scale: 1, assets, ids: [page.objects[5].id] }))); out.part = [part.width, part.height];
        const partSvg = await (await D.exportPage(page, { format: 'svg', assets, ids: [page.objects.find(o => o.type === 'group').children[1].id] })).text(); out.partSvg = (partSvg.match(/<path/g) || []).length;
        const pdf = new Uint8Array(await blobs.pdf.arrayBuffer()), text = new TextDecoder('latin1').decode(pdf); out.pdfInfo = [text.slice(0, 8), /\/MediaBox \[0 0 750 600\]/.test(text), text.slice(Number(/startxref\n(\d+)/.exec(text)[1])).startsWith('xref')];
        const jpegStart = text.indexOf('\u00FF\u00D8\u00FF'), length = Number(/DCTDecode \/Length (\d+)/.exec(text)[1]), inside = await load(URL.createObjectURL(new Blob([pdf.slice(jpegStart, jpegStart + length)], { type: 'image/jpeg' }))); out.pdfImage = inside.width;
        const many = await (await D.exportPdf([page, page, { canvas: document.createElement('canvas'), width: 300, height: 150 }], { assets, scale: 1 })).text(); out.pages = /\/Count (\d+)/.exec(many)[1];
        const small = await D.thumbnail(page, assets, 320, 200); out.thumb = [small.width, small.height]; out.commits = state.commits; out.images = document.querySelectorAll('.od2-scene image').length;
        // Pixels of the picture: cover crops to the middle and is mirrored, so blue is on the left.
        const px = pixels(png, 1000, 800), rgb = (x, y) => [...px.slice((y * 1000 + x) * 4, (y * 1000 + x) * 4 + 3)]; out.left = rgb(70, 310); out.right = rgb(170, 310);
        try { await D.exportPage(page, { format: 'nope' }); } catch (e) { out.unknown = true; }
        return out;
    }, live.toString('base64'));
    await shot(page, 'sample');
    for (const f of [['svg', 'image/svg+xml'], ['png', 'image/png'], ['jpg', 'image/jpeg'], ['webp', 'image/webp'], ['pdf', 'application/pdf']]) { assert.equal(result[f[0]][0], f[1]); assert.ok(result[f[0]][1] > 1000); }
    assert.deepEqual(result.pngSize, [2000, 1600]); assert.equal(result.svgOk, true); assert.equal(result.title, 'A <b> & "c"'); assert.deepEqual(result.unsafe, []);
    t.diagnostic('stage and PNG differ in ' + (result.parity * 100).toFixed(3) + '% of pixels'); assert.ok(result.parity < .004, 'parity ' + result.parity);
    assert.equal(result.clear, 0); assert.equal(result.white, 255); assert.equal(result.jpgSize, 2000); assert.equal(result.webpSize, 2000); assert.ok(result.jpgDiff < .004 && result.webpDiff < .004);
    assert.deepEqual(result.part, [164, 164]); assert.equal(result.partSvg, 1); assert.deepEqual(result.pdfInfo, ['%PDF-1.4', true, true]); assert.equal(result.pdfImage, 2000); assert.equal(result.pages, '3'); assert.deepEqual(result.thumb, [250, 200]);
    assert.equal(result.commits, 0); assert.equal(result.images, 2); assert.equal(result.unknown, true); assert.ok(result.left[2] > 240 && result.left[0] < 20); assert.ok(result.right[0] > 240 && result.right[2] < 20);
});
test('the exported SVG opened as a file matches the PNG for shapes and pictures', async t => {
    const page = await open(t);
    const share = await page.evaluate(async ([source, picture]) => {
        assets.pic = eval('(' + picture + ')')(); open(source.filter(o => !['text', 'table', 'chart', 'sticky'].includes(o.type)).map(o => ({ ...o, text: o.type === 'qr' ? o.text : '' })));
        const load = async b => { const i = new Image(); i.src = URL.createObjectURL(b); await i.decode(); const c = document.createElement('canvas'); c.width = 1000; c.height = 800; const x = c.getContext('2d'); x.drawImage(i, 0, 0, 1000, 800); return x.getImageData(0, 0, 1000, 800).data; };
        const a = await load(await D.exportPage(page, { format: 'svg', assets })), b = await load(await D.exportPage(page, { format: 'png', assets, scale: 1 })); let n = 0;
        for (let i = 0; i < a.length; i += 4) if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 90) n++;
        return n / 8e5;
    }, [SAMPLE, PICTURE.toString()]);
    t.diagnostic('SVG file and PNG differ in ' + (share * 100).toFixed(3) + '% of pixels'); assert.ok(share < .004, String(share));
});
test('templates look the same live and exported, and hostile pages open safely', async t => {
    const page = await open(t);
    const bad = await page.evaluate(async () => {
        await document.fonts.load("400 24px 'Material Symbols Rounded'", 'star');
        const wrong = [];
        for (const template of D.TEMPLATES) {
            const p = D.createPage(template.build(ctx.t)); page = p; stage.setPage(p);
            const paper = document.querySelector('.od2-paper').getBoundingClientRect();
            for (const el of document.querySelectorAll('.od2-scene text')) { const b = el.getBoundingClientRect(); if (b.left < paper.left - 1 || b.right > paper.right + 1 || b.top < paper.top - 3 || b.bottom > paper.bottom + 3) wrong.push(template.id + ': ' + el.textContent); }
        }
        const evil = '"><img src=x onerror=alert(1)>';
        open([{ type: 'text', text: evil, font: evil, color: evil }, { type: 'image', asset: 'x' }, { type: 'icon', glyph: evil }, { type: 'chart', data: evil }, null, 4], { background: evil });
        if (document.querySelector('.omni-design-2d img')) wrong.push('markup injection');
        stage.setPage({ objects: 'bad' }); stage.setPage(null); stage.insert('rect'); stage.zoomFit(); stage.getProperties(); stage.layers(); stage.setZoom(2);
        return wrong;
    });
    assert.deepEqual(bad, []);
});
test('dark mode, high density, and destroy', async t => {
    const page = await open(t, { deviceScaleFactor: 2 }, 'dark');
    await start(page, [box(300, 300, 200, 100, { rotation: 20 }), { type: 'text', text: 'Dark mode', x: 100, y: 100, w: 400, fontSize: 60 }]); await page.evaluate(() => stage.selectAll()); await shot(page, 'dark');
    await drag(page, await spot(page, 400, 350), await spot(page, 480, 420), { up: false }); await shot(page, 'dark-drag');
    const chip = await page.evaluate(() => { const c = getComputedStyle(document.querySelector('.od2-chip')); return [c.fontSize, c.fontWeight, c.backdropFilter]; }); assert.deepEqual(chip, ['18px', '400', 'blur(2px)']); await page.mouse.up();
    assert.equal(await page.evaluate(() => { stage.destroy(); stage.destroy(); stage.render(); stage.resize(); stage.setActive(true); stage.insert('rect'); window.dispatchEvent(new Event('blur')); return document.getElementById('host').children.length; }), 0);
});
