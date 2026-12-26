'use strict';
/* Run: DESIGN_PLAYWRIGHT_MODULE=<path to playwright> node --test omniwrite/design/design-3d.browser.test.cjs
 * DESIGN_SHOTS=<folder> also saves screenshots. */
const { before, after, test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const express = require('express');
const { chromium } = require(process.env.DESIGN_PLAYWRIGHT_MODULE || 'playwright');
let browser, server, origin;
const HARNESS = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>3D harness</title><link rel="icon" href="data:,"><link rel="stylesheet" href="/munetios-ui/munetios-ui-v4.css">
<style>html,body{margin:0;height:100%;overflow:hidden}#host{position:relative;width:100vw;height:100vh;overflow:hidden;background:var(--mu-bg)}</style></head><body><div id="host"></div>
<script src="/omniwrite/design/design-3d.js"></script><script>
window.D = OmniDesign3D; window.log = []; window.assets = {}; window.locked = false; let next = 0;
window.ctx = { t: k => D.STRINGS[k] || 'MISSING ' + k, locale: () => 'en-US', asset: id => assets[id], addAsset: s => { const id = 'a' + ++next; assets[id] = s; return id; }, readOnly: () => locked,
  commit: () => log.push('commit'), selectionChanged: () => log.push('selection'), viewChanged: () => log.push('view'), toolChanged: t => log.push('tool ' + t), contextMenu: (x, y) => log.push('menu'), toast: m => log.push('toast ' + m) };
window.start = objects => { window.page = D.createPage({ id: 'p1', objects }); stage.setPage(page); return page.objects.map(o => o.id); };
window.count = name => log.filter(l => l === name).length;
window.point = p => { const v = D.core.viewOf(D.normalizePage(page).camera, host.clientWidth, host.clientHeight, 2000).project(p); return [v[0], v[1]]; };
window.stage = D.createStage(host, ctx); start([]);
</script></body></html>`;
before(async () => {
    const root = path.resolve(__dirname, '../..'), app = express();
    for (const folder of ['omniwrite', 'munetios-ui', 'fonts']) app.use('/' + folder, express.static(path.join(root, folder)));
    app.get('/harness', (request, response) => response.type('html').send(HARNESS));
    server = app.listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    origin = 'http://127.0.0.1:' + server.address().port;
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'], ...(process.env.DESIGN_BROWSER_PATH ? { executablePath: process.env.DESIGN_BROWSER_PATH } : { channel: 'chrome' }) });
});
after(async () => {
    await browser?.close();
    server?.closeAllConnections();
    if (server) await new Promise(resolve => server.close(resolve));
});
async function open(t, options = {}, init) {
    const context = await browser.newContext({ viewport: { width: 1000, height: 700 }, reducedMotion: 'reduce', ...options }), page = await context.newPage(), errors = [];
    page.on('pageerror', e => errors.push(e.stack || e.message));
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    t.after(async () => { await context.close(); assert.deepEqual(errors, []); });
    if (init) await page.addInitScript(init);
    await page.goto(origin + '/harness');
    await page.evaluate(() => document.fonts.ready);
    await frame(page);
    return page;
}
const frame = page => page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(done)))));
const shot = async (page, name) => { if (process.env.DESIGN_SHOTS) await page.screenshot({ path: path.join(process.env.DESIGN_SHOTS, name + '.png') }); };
const BOX = { id: 'box', type: 'box', w: 30, d: 30, h: 30, z: 15, color: '#ff0000' };
// Shows the objects from the home view with the camera stored, so points can be projected.
async function scene(page, objects) { await page.evaluate(o => { start(o); stage.runAction('view-home'); log.length = 0; }, objects); await frame(page); }
const at = (page, p) => page.evaluate(q => point(q), p);
const object = (page, id = 'box') => page.evaluate(i => page.objects.find(o => o.id === i), id);
const camera = page => page.evaluate(() => ({ ...page.camera }));
const counted = (page, name) => page.evaluate(n => count(n), name);
async function drag(page, from, to, options = {}) {
    await page.mouse.move(...from);
    for (const k of options.keys || []) await page.keyboard.down(k);
    await page.mouse.down({ button: options.button || 'left' });
    for (let i = 1; i <= 6; i++) await page.mouse.move(from[0] + (to[0] - from[0]) * i / 6, from[1] + (to[1] - from[1]) * i / 6);
    if (options.hold) return;
    await page.mouse.up({ button: options.button || 'left' });
    for (const k of options.keys || []) await page.keyboard.up(k);
    await frame(page);
}
// The color drawn at a point of the solid layer.
const pixel = (page, x, y) => page.evaluate(([x, y]) => new Promise(done => { stage.render(); requestAnimationFrame(() => requestAnimationFrame(() => {
    const c = document.querySelector('.od3-solid'), k = c.width / host.clientWidth, out = document.createElement('canvas'); out.width = c.width; out.height = c.height;
    stage.resize(); const g = out.getContext('2d'); stage.render(); requestAnimationFrame(() => { g.drawImage(c, 0, 0); done([...g.getImageData(Math.round(x * k), Math.round(y * k), 1, 1).data]); });
})); }), [x, y]);

test('click selects, Shift adds, and empty space clears', async t => {
    const page = await open(t);
    await scene(page, [BOX, { ...BOX, id: 'two', x: 45 }, { ...BOX, id: 'lock', x: -45, locked: true }]);
    const selection = () => page.evaluate(() => stage.getSelection());
    await page.mouse.click(...await at(page, [0, 0, 30])); assert.deepEqual(await selection(), ['box']);
    await page.mouse.click(...await at(page, [45, 0, 30]), {}); assert.deepEqual(await selection(), ['two']);
    await page.keyboard.down('Shift'); await page.mouse.click(...await at(page, [0, 0, 30])); await page.keyboard.up('Shift'); assert.deepEqual(await selection(), ['two', 'box']);
    await page.keyboard.down('Control'); await page.mouse.click(...await at(page, [45, 0, 30])); await page.keyboard.up('Control'); assert.deepEqual(await selection(), ['box']);
    await page.mouse.click(...await at(page, [-45, 0, 30])); assert.deepEqual(await selection(), ['lock']);
    await page.mouse.click(30, 30); assert.deepEqual(await selection(), []);
    assert.equal(await counted(page, 'commit'), 0);
    await page.evaluate(() => stage.selectAll()); assert.deepEqual(await selection(), ['box', 'two']);
});

test('dragging an object slides it on the plate and commits once', async t => {
    const page = await open(t);
    await scene(page, [BOX]);
    const from = await at(page, [0, 0, 30]), to = await at(page, [25.4, 10.3, 30]);
    await drag(page, from, to, { hold: true });
    assert.equal(await counted(page, 'commit'), 0);
    assert.match(await page.locator('.od3-readout').innerText(), /X 25\s+Y 10 mm/);
    assert.ok(await page.locator('.od3-readout').evaluate(e => parseFloat(getComputedStyle(e).fontSize) >= 18));
    await shot(page, 'move');
    await page.mouse.up(); await frame(page);
    const o = await object(page);
    assert.deepEqual([o.x, o.y, o.z], [25, 10, 15]);
    assert.equal(await counted(page, 'commit'), 1);
    assert.equal(await page.locator('.od3-readout').isVisible(), false);
    // Alt turns snapping off.
    await drag(page, await at(page, [25, 10, 30]), await at(page, [30.5, 14.25, 30]), { keys: ['Alt'] });
    const free = await object(page);
    assert.ok(Math.abs(free.x - 30.5) < 0.05 && Math.abs(free.y - 14.25) < 0.05, JSON.stringify(free));
});

test('empty space orbits, right drag pans, the wheel zooms to the pointer', async t => {
    const page = await open(t);
    await scene(page, [BOX]);
    const a = await camera(page);
    await drag(page, [60, 600], [160, 640]);
    const b = await camera(page);
    assert.ok(Math.abs(b.yaw - (a.yaw - 40 + 360) % 360) < 0.1, a.yaw + ' ' + b.yaw); assert.ok(Math.abs(b.pitch - a.pitch - 16) < 0.1); assert.equal(b.dist, a.dist);
    await drag(page, [60, 600], [160, 640], { button: 'right' });
    const c = await camera(page);
    assert.equal(c.yaw, b.yaw); assert.notEqual(c.x, b.x);
    assert.equal(await counted(page, 'menu'), 0);
    const corner = await at(page, [15, -15, 30]), before = await page.evaluate(() => stage.getZoom());
    await page.mouse.move(...corner); await page.mouse.wheel(0, -300); await frame(page);
    const after = await at(page, [15, -15, 30]);
    assert.ok(Math.hypot(after[0] - corner[0], after[1] - corner[1]) < 6, 'the point under the pointer moved'); assert.ok(await page.evaluate(() => stage.getZoom()) > before);
    await page.mouse.click(...await at(page, [0, 0, 30]), { button: 'right' });
    assert.equal(await counted(page, 'menu'), 1); assert.deepEqual(await page.evaluate(() => stage.getSelection()), ['box']); assert.equal(await counted(page, 'commit'), 0);
    await page.evaluate(() => stage.setZoom(2)); assert.ok(Math.abs(await page.evaluate(() => stage.getZoom()) - 2) < 1e-6);
});

test('arrows, rings, and size handles change the object', async t => {
    const page = await open(t);
    await scene(page, [{ ...BOX, w: 40 }]);
    await page.evaluate(() => { stage.setTool('move'); stage.select(['box']); }); await frame(page);
    // Find each handle by its color on the overlay.
    const find = (color, low) => page.evaluate(([color, low]) => { const c = document.querySelector('.od3-surface'), g = c.getContext('2d'), d = g.getImageData(0, 0, c.width, c.height).data; let x = 0, y = 0, n = 0; for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 250 && Math.abs(d[i] - color[0]) + Math.abs(d[i + 1] - color[1]) + Math.abs(d[i + 2] - color[2]) < 9) { const px = i / 4 % c.width, py = Math.floor(i / 4 / c.width); if (low) { let k = 0; for (let a = -4; a <= 4; a++) for (let b = -4; b <= 4; b++) { const j = ((py + b) * c.width + px + a) * 4; if (d[j + 3] > 250 && Math.abs(d[j] - color[0]) + Math.abs(d[j + 1] - color[1]) + Math.abs(d[j + 2] - color[2]) < 9) k++; } if (k < 81) continue; } x += px; y += py; n++; } const r = c.width / host.clientWidth; return n ? [x / n / r, y / n / r] : null; }, [color, low]);
    const RED = [240, 80, 110], GREEN = [47, 181, 115], BLUE = [61, 139, 255];
    const up = await find(BLUE);
    assert.ok(up, 'no lift arrow');
    await drag(page, up, [up[0], up[1] - 60]);
    let o = await object(page);
    assert.ok(o.z > 15 && Number.isInteger(o.z - 15) && o.x === 0 && o.y === 0, JSON.stringify(o)); assert.equal(await counted(page, 'commit'), 1);
    await page.evaluate(() => { stage.runAction('drop'); stage.setTool('rotate'); }); await frame(page); await shot(page, 'rotate');
    const ring = await find(BLUE, true);
    assert.ok(ring, 'no ring');
    await drag(page, ring, [ring[0] + 90, ring[1] - 5]);
    o = await object(page);
    assert.ok(o.rz > 0 && o.rz % 15 === 0 && o.rx === 0 && o.ry === 0 && o.z === 15, JSON.stringify(o));
    await page.evaluate(() => { stage.setProperty('rz', 0, { live: false }); }); await frame(page);
    const tilt = await find(RED, true);
    await drag(page, tilt, [tilt[0], tilt[1] - 45]);
    o = await object(page);
    assert.ok(o.rx !== 0 && o.rx % 15 === 0, JSON.stringify(o));
    assert.ok(Math.abs(await page.evaluate(() => D.core.worldBounds(page.objects[0], ctx.asset).min[2])) < 1e-3, 'a tilted object keeps standing on the plate');
    await page.evaluate(() => { stage.setProperty('rx', 0, { live: false }); stage.setTool('scale'); log.length = 0; }); await frame(page); await shot(page, 'scale');
    const side = await find(RED, true), base = await object(page), a = await at(page, [0, 0, 15]), b = await at(page, [10, 0, 15]);
    await drag(page, side, [side[0] + b[0] - a[0], side[1] + b[1] - a[1]]);
    o = await object(page);
    assert.ok(o.w > base.w + 5 && o.w < base.w + 14 && Number.isInteger(o.w) && o.d === base.d && o.h === base.h, JSON.stringify(o));
    assert.ok(Math.abs(o.x - o.w / 2 - (base.x - base.w / 2)) < 1e-6, 'the opposite side stays put');
    await page.evaluate(() => { stage.setProperty('keep', true); }); await frame(page);
    const front = await find(GREEN, true), c = await at(page, [0, -10, 15]);
    await drag(page, front, [front[0] + c[0] - a[0], front[1] + c[1] - a[1]]);
    const p = await object(page);
    assert.ok(p.d > o.d && Math.abs(p.w / p.d - o.w / o.d) < 0.01 && Math.abs(p.h / p.d - o.h / o.d) < 0.01, JSON.stringify(p));
    assert.equal(await counted(page, 'commit'), 2);
});

test('a cancelled or interrupted drag restores the object and never sticks', async t => {
    const page = await open(t);
    await scene(page, [BOX]);
    const from = await at(page, [0, 0, 30]);
    for (const stop of [() => window.dispatchEvent(new Event('blur')), () => { const s = document.querySelector('.od3-surface'); s.dispatchEvent(new PointerEvent('pointercancel', { pointerId: 1, bubbles: true })); }, () => { const s = document.querySelector('.od3-surface'); s.releasePointerCapture(1); }]) {
        await drag(page, from, [from[0] + 120, from[1] + 30], { hold: true });
        assert.notEqual((await object(page)).x, 0);
        await page.evaluate(stop);
        await page.mouse.move(from[0] + 150, from[1] + 90); await page.mouse.move(from[0] + 10, from[1] + 90); await frame(page);
        assert.equal((await object(page)).x, 0); assert.equal((await object(page)).y, 0);
        await page.mouse.up();
        assert.equal(await counted(page, 'commit'), 0); assert.equal(await page.locator('.od3-readout').isVisible(), false);
    }
    await drag(page, from, await at(page, [20, 0, 30]));
    assert.equal((await object(page)).x, 20);
});

test('read-only pages can be viewed and selected but not changed', async t => {
    const page = await open(t);
    await scene(page, [BOX]);
    const before = JSON.stringify(await page.evaluate(() => page.objects));
    await page.evaluate(() => { locked = true; });
    const from = await at(page, [0, 0, 30]);
    await drag(page, from, [from[0] + 100, from[1]]);
    await page.evaluate(() => { stage.select(['box']); stage.insert('sphere'); stage.deleteSelection(); stage.nudge(1, 1, true); stage.setProperty('w', 99, { live: false }); stage.runAction('mirror-x'); stage.runAction('lock'); stage.duplicateSelection(); stage.setLayer('box', { hidden: true }); stage.align('left'); stage.runAction('arrange'); stage.runAction('view-top'); });
    assert.equal(JSON.stringify(await page.evaluate(() => page.objects)), before); assert.equal(await counted(page, 'commit'), 0);
    assert.deepEqual(await page.evaluate(() => [stage.getSelection(), stage.canGroup(), stage.actions().length]), [['box'], false, 0]);
});

test('every insert lands on the plate without overlapping, and undo-style pages work', async t => {
    const page = await open(t);
    const result = await page.evaluate(() => { const ids = D.INSERTS.map(i => stage.insert(i.id)); return { ids, commits: count('commit'), check: D.printCheck(page, assets), copy: JSON.stringify(page), layers: stage.layers().length, normal: JSON.stringify(D.normalizePage(page)) === JSON.stringify(page) }; });
    assert.equal(new Set(result.ids).size, result.ids.length); assert.ok(result.ids.every(Boolean)); assert.equal(result.commits, result.ids.length); assert.deepEqual(result.check.map(c => c.key), ['design_check_ok']); assert.equal(result.layers, result.ids.length);
    await frame(page); await shot(page, 'inserts');
    const undone = await page.evaluate(copy => { stage.select([page.objects[3].id, page.objects[4].id]); const view = { ...page.camera }; const next = JSON.parse(copy); next.objects.splice(4, 1); delete next.camera; window.page = next; log.length = 0; stage.setPage(next); return { selection: stage.getSelection(), expected: [next.objects[3].id], camera: next.camera, view, commits: count('commit') }; }, result.copy);
    assert.deepEqual(undone.selection, undone.expected); assert.deepEqual(undone.camera ?? {}, undone.view); assert.equal(undone.commits, 0);
    await frame(page);
});

test('combining, separating, grouping, and mirroring keep the geometry in place', async t => {
    const page = await open(t);
    const result = await page.evaluate(() => {
        const out = {}, volume = () => D.stats(page, assets).volume, box = () => { const b = page.objects.map(o => D.core.worldBounds(o, ctx.asset)); return [0, 1, 2].map(a => [Math.min(...b.map(q => q.min[a])), Math.max(...b.map(q => q.max[a]))].map(v => +v.toFixed(3))); };
        start([{ id: 'a', type: 'box', w: 40, d: 20, h: 20, z: 10, rz: 30, color: '#ff0000' }, { id: 'b', type: 'cylinder', w: 10, d: 10, h: 60, z: 10, x: 4, rx: 20, color: '#00ff00' }]);
        const before = box(), first = volume();
        stage.select(['a', 'b']); stage.runAction('subtract'); out.cut = [page.objects.length, volume() < first, page.objects[0].type]; out.actions = stage.actions().map(a => a.id);
        stage.runAction('separate'); out.back = [page.objects.length, JSON.stringify(box()) === JSON.stringify(before), Math.abs(volume() - first) < 1e-6];
        stage.selectAll(); stage.group(); out.group = [page.objects.length, page.objects[0].type, JSON.stringify(box()) === JSON.stringify(before)];
        // Stretching a group across a turned child bakes that child to a mesh when the group is taken apart.
        stage.setProperty('w', page.objects[0].w * 2, { live: false }); const wide = box(), v = volume(); stage.ungroup(); out.stretched = [page.objects.map(o => o.type), JSON.stringify(box()) === JSON.stringify(wide), Math.abs(volume() - v) < 0.01];
        start([{ id: 'w', type: 'wedge', w: 20, d: 30, h: 10, z: 5, rz: 20, rx: 0 }]); stage.select(['w']); const w = volume(); stage.runAction('mirror-x'); out.mirror = [Math.abs(volume() - w) < 1e-6, page.objects[0].rz]; stage.runAction('mirror-x'); out.mirrorBack = [page.objects[0].rz, page.objects[0].fx];
        start([{ id: 'p', type: 'plate', w: 40, d: 30, h: 4, z: 30, rx: 50, ry: 20, rz: 10 }]); stage.select(['p']); stage.runAction('lay-flat'); out.flat = box()[2];
        start([{ id: 'a', type: 'box', z: 10 }, { id: 'b', type: 'box', z: 10, x: 50 }]); stage.selectAll(); log.length = 0; stage.runAction('intersect'); out.apart = [page.objects.length, log.join()]; stage.runAction('subtract'); out.apart.push(page.objects.length);
        stage.align('left'); out.left = page.objects.map(o => o.x); stage.runAction('center'); stage.nudge(1, 1, true); out.nudge = page.objects.map(o => [o.x, o.y]);
        stage.runAction('lock'); out.locked = [page.objects.every(o => o.locked), stage.actions().map(a => a.id).at(-1)]; stage.deleteSelection(); out.locked.push(page.objects.length); stage.runAction('unlock'); stage.runAction('arrange'); out.arranged = D.printCheck(page, assets).map(c => c.key); stage.deleteSelection(); out.locked.push(page.objects.length);
        return out;
    });
    assert.deepEqual(result.cut, [1, true, 'bool']); assert.ok(result.actions.includes('separate')); assert.deepEqual(result.back, [2, true, true]); assert.deepEqual(result.group, [1, 'group', true]);
    assert.deepEqual(result.stretched, [['mesh', 'cylinder'], true, true]); assert.deepEqual(result.mirror, [true, -20]); assert.equal(result.mirrorBack[0], 20); assert.ok(!result.mirrorBack[1]);
    assert.deepEqual(result.flat, [0, 4]); assert.deepEqual(result.apart, [2, 'toast These objects do not overlap', 2]); assert.deepEqual(result.left, [0, 0]); assert.deepEqual(result.nudge, [[10, 10], [10, 10]]);
    assert.deepEqual(result.locked, [true, 'unlock', 2, 0]); assert.deepEqual(result.arranged, ['design_check_ok']);
});

test('properties read, preview live, and write back', async t => {
    const page = await open(t);
    const result = await page.evaluate(() => {
        const out = {}, get = key => stage.getProperties().find(p => p.key === key), set = (k, v, live = false) => stage.setProperty(k, v, { live });
        const types = new Set(['number', 'range', 'color', 'select', 'segmented', 'toggle', 'text']); out.valid = [];
        const audit = () => { for (const p of stage.getProperties()) if (!types.has(p.type) || !D.STRINGS[p.labelKey] || !D.STRINGS[p.section] || (p.options || []).some(o => !o.label && !D.STRINGS[o.labelKey])) out.valid.push(p.key); };
        audit(); set('platePreset', '1'); out.plate = { ...page.plate }; set('plateW', 200); out.preset = get('platePreset').value; set('background', '#ABCDEF'); out.background = page.background; set('background', 'none'); set('grid', false); out.grid = page.grid; set('grid', true);
        for (const i of D.INSERTS) { stage.insert(i.id); audit(); }
        start([{ id: 'g', type: 'gear', w: 40, d: 40, h: 8, z: 4 }, { id: 'b', type: 'box', w: 10, d: 10, h: 10, z: 5, x: 50 }]); stage.select(['g']); log.length = 0;
        for (let v = 10; v <= 60; v += 10) set('h', v, true); out.live = [page.objects[0].h, page.objects[0].z, count('commit')]; set('h', 20); out.final = [page.objects[0].h, page.objects[0].z, count('commit')];
        set('keep', true); set('w', 80); out.keep = [page.objects[0].w, page.objects[0].d, page.objects[0].h, page.objects[0].hole]; set('keep', false);
        set('teeth', '24'); out.teeth = page.objects[0].teeth; set('teeth', NaN); set('bottom', 7); out.bottom = page.objects[0].z; set('opacity', 40); out.opacity = page.objects[0].opacity;
        stage.select(['g', 'b']); out.mixed = [get('w').value === undefined, get('teeth') === undefined]; audit(); set('color', '#00ff00'); out.colors = page.objects.map(o => o.color);
        stage.insert('text', { text: 'Hey', height: 4 }); const o = page.objects.at(-1), a = [o.w, o.d, o.h]; set('text', 'Hey there'); out.text = [o.w > a[0] * 1.8, o.d >= a[1] * 0.99, o.h === a[2]]; set('text', ''); set('text', 'Hey'); out.again = Math.abs(o.w - a[0]) < 0.1;
        out.zero = D.stats(page, assets).triangles > 0; return out;
    });
    assert.deepEqual(result.valid, []); assert.deepEqual(result.plate, { w: 256, d: 256, h: 256 }); assert.equal(result.preset, 'custom'); assert.equal(result.background, '#abcdef'); assert.equal(result.grid, false);
    assert.deepEqual(result.live, [60, 30, 0]); assert.deepEqual(result.final, [20, 10, 1]); assert.deepEqual(result.keep, [80, 80, 40, 16]); assert.equal(result.teeth, 24); assert.equal(result.bottom, 27); assert.equal(result.opacity, 0.4);
    assert.deepEqual(result.mixed, [true, true]); assert.deepEqual(result.colors, ['#00ff00', '#00ff00']); assert.deepEqual(result.text, [true, true, true]); assert.ok(result.again);
});

test('text becomes watertight solids in every font', async t => {
    const page = await open(t);
    const result = await page.evaluate(async () => { const out = []; for (const f of D.FONTS) for (const weight of [400, 700]) { await document.fonts.load(weight + ' 100px ' + f.value, 'A'); const p = D.normalizePage({ objects: [{ type: 'text', text: 'Bag8% \u00e9i\n@&$', font: f.value, weight, size: 20, h: 3, z: 1.5 }] }); await D.exportPage(p, { format: 'stl', assets: {} }); const s = D.core.shapeOf(p.objects[0], () => {}), i = D.core.inspect(s.mesh); out.push([f.label, i.open, i.extra, i.volume > 0, i.triangles, D.printCheck(p, {})[0].key]); } return out; });
    for (const [label, open_, extra, positive, triangles, check] of result) { assert.equal(open_, 0, label); assert.equal(extra, 0, label); assert.ok(positive && triangles > 500, label); assert.equal(check, 'design_check_ok'); }
});

test('all formats export in the browser with the right content', async t => {
    const page = await open(t);
    const result = await page.evaluate(async () => {
        const out = {}, p = D.createPage(D.TEMPLATES.find(q => q.id === 'house').build(k => D.STRINGS[k]));
        for (const e of D.EXPORTS) { const b = await D.exportPage(p, { format: e.id, scale: 0.5, transparent: true, assets: {}, title: 'A < B' }), bytes = new Uint8Array(await b.arrayBuffer()); out[e.id] = { type: b.type, size: b.size, head: [...bytes.slice(0, 4)] }; if (e.raster) { const i = await createImageBitmap(b), c = document.createElement('canvas'); c.width = i.width; c.height = i.height; const g = c.getContext('2d'); g.drawImage(i, 0, 0); out[e.id].dims = [i.width, i.height]; out[e.id].corner = g.getImageData(2, 2, 1, 1).data[3]; out[e.id].middle = [...g.getImageData(i.width / 2, i.height / 2, 1, 1).data]; } if (e.id === 'svg') out.markup = new TextDecoder().decode(bytes); }
        const d = new DOMParser().parseFromString(out.markup, 'image/svg+xml'); out.svgOk = [!d.querySelector('parsererror'), d.querySelector('title').textContent, d.querySelectorAll('path').length > 50, /NaN|Infinity|undefined/.test(out.markup)]; delete out.markup;
        const c = await D.thumbnail(p, {}, 320, 240); out.thumb = [c.width, c.height]; return out;
    });
    for (const [id, e] of Object.entries(result)) if (e.type) assert.ok(e.size > 1000, id);
    assert.deepEqual(result.png.dims, [800, 600]); assert.equal(result.png.corner, 0); assert.equal(result.webp.corner, 0); assert.equal(result.jpg.corner, 255); assert.equal(result.png.middle[3], 255);
    assert.deepEqual(result.svgOk, [true, 'A < B', true, false]); assert.deepEqual(result.thumb, [320, 240]); assert.deepEqual(result['3mf'].head, [80, 75, 3, 4]); assert.deepEqual(result.glb.head, [103, 108, 84, 70]);
});

test('touch: tap selects, one finger moves, two fingers pan and zoom, long press opens the menu', async t => {
    const page = await open(t, { hasTouch: true, isMobile: true, viewport: { width: 390, height: 700 }, deviceScaleFactor: 3 }), cdp = await page.context().newCDPSession(page);
    const touch = (type, points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) });
    await scene(page, [BOX]);
    const top = await at(page, [0, 0, 30]);
    await page.touchscreen.tap(...top); assert.deepEqual(await page.evaluate(() => stage.getSelection()), ['box']);
    await shot(page, 'phone');
    const to = await at(page, [20, 0, 30]);
    await touch('touchStart', [top]); for (let i = 1; i <= 5; i++) await touch('touchMove', [[top[0] + (to[0] - top[0]) * i / 5, top[1] + (to[1] - top[1]) * i / 5]]); await touch('touchEnd', []); await frame(page);
    assert.equal((await object(page)).x, 20); assert.equal(await counted(page, 'commit'), 1);
    // A second finger cancels the move and starts a pinch.
    const a = await at(page, [20, 0, 30]), before = await camera(page);
    await touch('touchStart', [a]); await touch('touchMove', [[a[0] + 30, a[1]]]); await touch('touchStart', [[a[0] + 30, a[1]], [100, 600]]);
    await touch('touchMove', [[a[0] + 40, a[1] - 20], [80, 640]]); await touch('touchMove', [[a[0] + 60, a[1] - 40], [60, 670]]); await touch('touchEnd', []); await frame(page);
    assert.equal((await object(page)).x, 20); assert.ok((await camera(page)).dist < before.dist); assert.equal(await counted(page, 'commit'), 1);
    const c = await at(page, [20, 0, 30]);
    await touch('touchStart', [c]); await page.waitForFunction(() => count('menu') === 1); assert.equal(await counted(page, 'menu'), 1); await touch('touchMove', [[c[0] + 50, c[1]]]); await touch('touchEnd', []); await frame(page);
    assert.equal((await object(page)).x, 20); assert.equal(await counted(page, 'commit'), 1);
});

test('light and dark mode, view buttons, and short hosts', async t => {
    const page = await open(t);
    await scene(page, [BOX]);
    assert.deepEqual(await page.locator('.od3-view').evaluateAll(list => list.map(b => [b.offsetWidth, b.offsetHeight, b.getAttribute('aria-label')])), [[48, 48, 'Home view'], [48, 48, 'Top view'], [48, 48, 'Front view'], [48, 48, 'Right view'], [48, 48, 'Perspective']]);
    await page.getByRole('button', { name: 'Top view' }).click(); assert.equal((await camera(page)).pitch, 90); await shot(page, 'top');
    await page.getByRole('button', { name: 'Right view' }).click(); assert.deepEqual([(await camera(page)).yaw, (await camera(page)).pitch], [90, 0]);
    await page.getByRole('button', { name: 'Perspective' }).click(); assert.equal((await camera(page)).ortho, true); assert.equal(await page.getByRole('button', { name: 'Perspective' }).getAttribute('aria-pressed'), 'false');
    await page.getByRole('button', { name: 'Home view' }).click(); await frame(page); await shot(page, 'ortho');
    const [x, y] = await at(page, [0, 0, 30]), dark = await pixel(page, 40, 650), red = await pixel(page, x, y);
    assert.ok(red[0] > 180 && red[1] < 120, red.join());
    await page.evaluate(() => { document.documentElement.dataset.muTheme = 'light'; document.body.classList.add('omni-light-mode'); }); await frame(page); await shot(page, 'light');
    const [px, py] = await at(page, [30, -30, 0]), plate = await pixel(page, px, py);
    assert.ok(plate[3] > 100, plate.join() + ' ' + dark.join());
    await page.evaluate(() => { host.style.height = '260px'; }); await page.waitForTimeout(100); await frame(page); await shot(page, 'short');
    const box = await page.locator('.od3-views').boundingBox(); assert.ok(box.y + box.height < 260 && box.width > box.height);
    await page.evaluate(() => { host.style.height = '0px'; stage.resize(); host.style.height = '100vh'; stage.resize(); }); await frame(page);
});

test('draws only when something changes and rests when inactive', async t => {
    const page = await open(t, {}, () => { window.frames_ = 0; const real = window.requestAnimationFrame; window.requestAnimationFrame = f => { window.frames_++; return real.call(window, f); }; });
    await scene(page, [BOX]);
    await page.waitForTimeout(200); const start = await page.evaluate(() => frames_); await page.waitForTimeout(400); assert.equal(await page.evaluate(() => frames_), start);
    await page.evaluate(() => { stage.setActive(false); stage.render(); stage.setProperty('grid', false, { live: false }); document.body.classList.toggle('omni-light-mode'); }); await page.waitForTimeout(100); assert.equal(await page.evaluate(() => frames_), start);
    await page.evaluate(() => stage.setActive(true)); await frame(page); assert.ok(await page.evaluate(() => frames_) > start);
});

test('recovers from a lost WebGL context', async t => {
    const page = await open(t);
    await scene(page, [BOX]);
    const [x, y] = await at(page, [0, 0, 30]);
    await page.evaluate(() => { const c = document.querySelector('.od3-solid'); window.original = c; window.lose = (c.getContext('webgl2') || c.getContext('webgl')).getExtension('WEBGL_lose_context'); lose.loseContext(); }); await page.waitForTimeout(150); await frame(page);
    assert.equal(await page.evaluate(() => document.querySelector('.od3-solid') !== original), true);
    let p = await pixel(page, x, y); assert.ok(p[0] > 180 && p[1] < 120, 'software picture: ' + p);
    await page.evaluate(() => lose.restoreContext()); await page.waitForTimeout(150); await frame(page);
    assert.equal(await page.evaluate(() => document.querySelector('.od3-solid') === original), true);
    p = await pixel(page, x, y); assert.ok(p[0] > 180 && p[1] < 120, 'restored picture: ' + p);
});

test('works without WebGL', async t => {
    const page = await open(t, {}, () => { const real = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function (type, ...rest) { return /webgl/.test(type) ? null : real.call(this, type, ...rest); }; });
    await page.evaluate(() => { start(D.TEMPLATES.find(q => q.id === 'house').build(k => k).objects); stage.runAction('view-home'); }); await frame(page); await shot(page, 'software');
    await scene(page, [BOX, { ...BOX, id: 'glass', x: 40, opacity: 0.4 }]);
    const [x, y] = await at(page, [0, 0, 30]), p = await pixel(page, x, y); assert.ok(p[0] > 180 && p[1] < 120, p.join());
    await drag(page, [x, y], await at(page, [-20, 0, 30])); assert.equal((await object(page)).x, -20); await shot(page, 'software-box');
    const image = await page.evaluate(async () => { const c = await D.thumbnail(page, assets, 200, 150), b = await D.exportPage(page, { format: 'png', scale: 0.25, assets }); return [c.width, c.height, b.size > 500, D.stats(page, assets).triangles]; }); assert.deepEqual(image, [200, 150, true, 24]);
});

test('destroy releases everything and stages can be recreated', async t => {
    const page = await open(t);
    const left = await page.evaluate(async () => { for (let i = 0; i < 25; i++) { stage.destroy(); window.stage = D.createStage(host, ctx); start([{ type: 'box' }]); await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))); } const alive = document.querySelectorAll('.omni-design-3d').length; stage.destroy(); stage.destroy(); stage.render(); stage.resize(); return [alive, host.childElementCount]; });
    assert.deepEqual(left, [1, 0]);
});

test('imported models insert, draw, and stay in assets', async t => {
    const page = await open(t);
    const result = await page.evaluate(async () => { start([{ type: 'gear', z: 4 }]); const blob = await D.exportPage(page, { format: 'stl', assets }), m = D.importModel('g.stl', await blob.arrayBuffer()), id = ctx.addAsset(m.assetString), o = stage.insert('mesh', { asset: id, name: 'Gear copy', ...m.size }), added = page.objects.find(q => q.id === o); await new Promise(r => requestAnimationFrame(r)); return [added.w, added.d, added.h, added.z, added.name, JSON.stringify(page).length < 3000, D.printCheck(page, assets)[0].key]; });
    assert.deepEqual(result, [40, 40, 8, 4, 'Gear copy', true, 'design_check_ok']);
});
