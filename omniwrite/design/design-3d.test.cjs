'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const D = require('./design-3d.js');
require('./design-templates.js');
const C = D.core;
const near = (a, b, tolerance, message) => assert.ok(Math.abs(a - b) <= tolerance, (message || '') + ' ' + a + ' is not within ' + tolerance + ' of ' + b);
const closed = (mesh, label) => { const i = C.inspect(mesh); assert.equal(i.open, 0, label + ' has open edges'); assert.ok(i.volume > 0, label + ' has volume ' + i.volume); for (const v of mesh.pos) assert.ok(Number.isFinite(v), label); return i; };
const object = (type, extra) => D.normalizePage({ objects: [{ type, ...extra }] }).objects[0];
const solid = (type, extra) => C.flatten([object(type, extra)], () => undefined).map(p => C.snapMesh(C.transformMesh(p.shape.mesh, p.aff)))[0];
const buffer = data => { const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data; return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength); };

test('strings, inserts, templates, and exports follow the contract', () => {
    for (const [key, text] of Object.entries(D.STRINGS)) { assert.match(key, /^design_[a-z0-9_]+$/); assert.ok(text && !/[\u2013\u2014]/.test(text) && !/\p{Extended_Pictographic}/u.test(text), key); }
    const known = key => assert.ok(D.STRINGS[key], 'missing string ' + key);
    D.INSERTS.forEach(i => { known(i.labelKey); known(i.group); assert.ok(i.icon); });
    D.TEMPLATES.forEach(t => known(t.titleKey)); D.ACTIONS.forEach(a => known(a.labelKey)); D.TOOLS.forEach(a => known(a.labelKey));
    assert.equal(new Set(D.INSERTS.map(i => i.id)).size, D.INSERTS.length);
    assert.ok(D.TOOLS.some(t => t.id === 'select') && D.TOOLS.some(t => t.id === 'pan'));
    for (const e of D.EXPORTS) assert.ok(e.id && e.label && e.ext && e.mime && typeof e.raster === 'boolean');
});

test('every generator is watertight with outward faces across its parameters', () => {
    const sizes = [[20, 20, 20], [60, 12, 3], [5, 80, 40], [0.5, 0.5, 0.5], [300, 200, 1]];
    const ranges = {
        box: [{}, { radius: 2, segs: 8 }, { radius: 500, segs: 48 }, { radius: 1, segs: 128 }], sphere: [{ segs: 8 }, { segs: 128 }], cylinder: [{ segs: 8 }, { segs: 256 }], cone: [{ top: 0 }, { top: 50 }, { top: 200 }], torus: [{ segs: 8 }, { segs: 96 }], pyramid: [{}], wedge: [{}],
        tube: [{ wall: 0.4 }, { wall: 2 }, { wall: 900 }], capsule: [{}, { segs: 8 }], halfsphere: [{}, { segs: 8 }], prism: [{ sides: 3 }, { sides: 7 }, { sides: 100 }], star: [{ points: 3, inner: 5 }, { points: 5 }, { points: 40, inner: 95 }], heart: [{}, { segs: 8 }], stairs: [{ steps: 1 }, { steps: 30 }],
        ring: [{ wall: 0.4 }, { wall: 3 }, { wall: 900 }], plate: [{ radius: 0 }, { radius: 4, hole: 3 }, { radius: 900, hole: 900 }], arrow: [{}], cross: [{ wall: 0.5 }, { wall: 900 }], moon: [{}, { segs: 8 }], gear: [{ teeth: 4, hole: 0 }, { teeth: 16, hole: 6 }, { teeth: 120, hole: 900 }],
        bolt: [{}, { shaft: 3, head: 1, pitch: 0.5 }, { shaft: 900, head: 900, pitch: 5 }], nut: [{}, { hole: 3, pitch: 0.5 }, { hole: 900 }], spring: [{ turns: 0.5 }, { turns: 12, wall: 1 }], vase: [{}, { wall: 0 }, { waves: 0, twist: 360, top: 20 }, { waves: 30, top: 200, wall: 5 }]
    };
    let count = 0;
    for (const type in C.GENERATORS) for (const [w, d, h] of sizes) for (const extra of ranges[type] || assert.fail('untested ' + type)) {
        const o = object(type, { w, d, h, ...extra }), shape = C.shapeOf(o, () => undefined), i = closed(shape.mesh, type + JSON.stringify([w, d, h, extra]));
        assert.equal(i.extra, 0, type + JSON.stringify([w, d, h, extra]) + ' is not manifold');
        [w, d, h].forEach((v, a) => near(shape.size[a], v, v * 1e-6 + 1e-6, type + ' size'));
        count++;
    }
    assert.ok(count > 200);
});

test('generator volumes match the formulas', () => {
    const volume = (type, extra) => C.inspect(solid(type, extra)).volume;
    near(volume('box', { w: 10, d: 20, h: 30 }), 6000, 1e-6);
    near(volume('sphere', { w: 20, d: 20, h: 20, segs: 256 }), 4188.79, 4);
    near(volume('cylinder', { w: 20, d: 20, h: 10, segs: 256 }), 3141.59, 1);
    near(volume('cone', { w: 20, d: 20, h: 30, top: 0, segs: 256 }), 3141.59, 1);
    near(volume('torus', { w: 40, d: 40, h: 10, segs: 256 }), 2 * Math.PI ** 2 * 15 * 25, 15);
    near(volume('tube', { w: 20, d: 20, h: 10, wall: 2, segs: 256 }), Math.PI * (100 - 64) * 10, 1);
    near(volume('pyramid', { w: 10, d: 10, h: 12 }), 400, 1e-6);
    near(volume('wedge', { w: 10, d: 10, h: 12 }), 600, 1e-6);
    near(volume('stairs', { w: 10, d: 10, h: 10, steps: 5 }), 600, 1e-6);
});

test('triangulates holes, islands, and spirals exactly', () => {
    const square = (r, x = 0, y = 0) => [[x - r, y - r], [x + r, y - r], [x + r, y + r], [x - r, y + r]];
    const area = contours => { const { px, py, loops } = C.nestContours(contours), out = []; C.triangulateLoops(loops, px, py, out); let total = 0; for (let i = 0; i < out.length; i += 3) { const [a, b, c] = out.slice(i, i + 3), v = ((px[b] - px[a]) * (py[c] - py[a]) - (py[b] - py[a]) * (px[c] - px[a])) / 2; assert.ok(v > -1e-9, 'inverted triangle'); total += v; } return total; };
    near(area([square(10)]), 400, 1e-9);
    near(area([square(10), square(5)]), 300, 1e-9);
    near(area([square(10), square(5).reverse(), square(2)]), 316, 1e-9);
    near(area([square(20), square(3, -10, -10), square(3, 10, 10), square(3, 10, -10), square(3, -10, 10), square(3)]), 1600 - 5 * 36, 1e-9);
    const spiral = [], turns = 6, n = 240;
    for (let i = 0; i <= n; i++) { const a = i / n * turns * 6.283; spiral.push([(5 + a) * Math.cos(a), (5 + a) * Math.sin(a)]); }
    for (let i = n; i >= 0; i--) { const a = i / n * turns * 6.283; spiral.push([(8 + a) * Math.cos(a), (8 + a) * Math.sin(a)]); }
    let expected = 0;
    spiral.forEach((p, i) => { const q = spiral[(i + 1) % spiral.length]; expected += (p[0] * q[1] - q[0] * p[1]) / 2; });
    near(area([spiral]), Math.abs(expected), 1e-6);
    closed(C.extrude([spiral], 0, 5), 'spiral');
    // A checkerboard of 100 holes that share rows and columns.
    const holes = [];
    for (let x = 0; x < 10; x++) for (let y = 0; y < 10; y++) holes.push(square(0.3, x, y));
    near(area([square(20), ...holes]), 1600 - 100 * 0.36, 1e-7);
    // Random star-shaped polygons.
    let seed = 7;
    const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
    for (let k = 0; k < 200; k++) {
        const count = 5 + Math.floor(random() * 40), points = Array.from({ length: count }, (_, i) => { const r = 1 + random() * 9, a = i / count * 6.283185; return [r * Math.cos(a), r * Math.sin(a)]; });
        let want = 0;
        points.forEach((p, i) => { const q = points[(i + 1) % count]; want += (p[0] * q[1] - q[0] * p[1]) / 2; });
        near(area([points]), want, 1e-7, 'polygon ' + k);
    }
});

test('solid operations give known volumes and stay closed', () => {
    const box = (x, y, z, extra) => solid('box', { w: 10, d: 10, h: 10, x, y, z, ...extra }), run = (a, b, op) => { const m = C.csgPair(a, b, op), i = C.inspect(m); assert.equal(i.open, 0); return i.volume; };
    for (const [b, union, minus, both] of [[box(5, 5, 5), 1875, 875, 125], [box(0, 0, 0), 1000, 0, 1000], [box(10, 0, 0), 2000, 1000, 0], [box(5, 0, 0), 1500, 500, 500], [box(10, 10, 0), 2000, 1000, 0], [box(40, 0, 0), 2000, 1000, 0], [solid('box', { w: 4, d: 4, h: 4 }), 1000, 936, 64], [solid('box', { w: 4, d: 4, h: 30 }), 1320, 840, 160]]) {
        near(run(box(0, 0, 0), b, 0), union, 1e-6); near(run(box(0, 0, 0), b, 1), minus, 1e-6); near(run(box(0, 0, 0), b, 2), both, 1e-6);
    }
    const cylinder = solid('cylinder', { w: 4, d: 4, h: 30, segs: 256 });
    near(run(box(0, 0, 0), cylinder, 1), 1000 - Math.PI * 40, 0.1);
});

test('volume identities hold for every pair of shapes, turned every which way', () => {
    const types = Object.keys(C.GENERATORS), turned = [[0, 0, 0], [90, 0, 0], [17, 33, 71]];
    let pairs = 0;
    for (let i = 0; i < types.length; i++) for (const [k, r] of turned.entries()) {
        const other = types[(i * 7 + k * 5 + 3) % types.length], a = solid(types[i], { w: 30, d: 28, h: 20 }), b = solid(other, { w: 24, d: 26, h: 22, x: 5, y: 3, z: 2, rx: r[0], ry: r[1], rz: r[2] });
        const va = C.volumeOf(a), vb = C.volumeOf(b), result = [0, 1, 2].map(op => { const m = C.csgPair(a, b, op), s = C.inspect(m); assert.equal(s.open, 0, types[i] + ' ' + other + ' ' + op); return s.volume; });
        near(result[0], va + vb - result[2], 0.02, types[i] + ' and ' + other); near(result[1], va - result[2], 0.02, types[i] + ' minus ' + other);
        pairs++;
    }
    assert.equal(pairs, types.length * 3);
});

test('combined objects keep their position, color, and children', () => {
    const page = D.normalizePage({ objects: [{ type: 'bool', op: 'subtract', x: 0, y: 0, z: 0, children: [{ type: 'box', w: 20, d: 20, h: 20, x: 30, z: 10, color: '#ff0000' }, { type: 'cylinder', w: 8, d: 8, h: 40, x: 30, z: 10, color: '#0000ff' }] }] }), o = page.objects[0], get = () => undefined;
    const before = C.worldBounds(o, get);
    assert.ok(C.resolve(o, get));
    assert.deepEqual([o.x, o.y, o.z, o.w, o.d, o.h], [30, 0, 10, 20, 20, 20]);
    assert.deepEqual(C.worldBounds(o, get), before);
    assert.deepEqual([...new Set(C.flatten([o], get)[0].palette)], ['#ff0000']);
    o.cutColor = true;
    assert.deepEqual(C.flatten([o], get)[0].palette, ['#ff0000', '#0000ff']);
    const s = D.stats(page, {});
    near(s.volume, (8000 - Math.PI * 16 * 20) / 1000, 0.01);
    assert.deepEqual(s.size, { w: 20, d: 20, h: 20 });
});

test('overlapping solids count once in the volume', () => {
    const s = D.stats(D.normalizePage({ objects: [{ type: 'box', w: 10, d: 10, h: 10, z: 5 }, { type: 'box', w: 10, d: 10, h: 10, x: 5, z: 5 }] }), {});
    near(s.volume, 1.5, 1e-9);
    assert.equal(s.triangles, 24);
});

test('every template prints: normalized, closed, on the plate, and deterministic', () => {
    assert.ok(D.TEMPLATES.length >= 60);
    for (const t of D.TEMPLATES) {
        const raw = t.build(k => D.STRINGS[k]), page = D.normalizePage(raw);
        assert.deepEqual(t.build(k => D.STRINGS[k]), raw, t.id);
        assert.equal(page.objects.length, raw.objects.length, t.id);
        assert.deepEqual(D.printCheck(page, {}).map(c => c.key), ['design_check_ok'], t.id);
        for (const p of C.flatten(page.objects, () => undefined)) closed(p.shape.mesh, t.id);
        assert.ok(D.stats(page, {}).volume > 0.3, t.id);
    }
});

test('shelf and vending machine print as one piece, and candy fits through every lane', () => {
    for (const id of ['shelf', 'vending-machine']) {
        const page = D.normalizePage(D.TEMPLATES.find(t => t.id === id).build(k => k)), parts = C.flatten(page.objects, () => undefined);
        const [body, ...rest] = page.objects, size = D.stats(page, {}).size;
        assert.ok(size.w <= page.plate.w && size.d <= page.plate.d && size.h <= page.plate.h, id);
        // Everything else overlaps the body, so nothing is loose after printing.
        const volume = objects => D.stats(D.normalizePage({ objects }), {}).volume;
        for (const o of rest) assert.ok(volume([{ id: 'j', type: 'bool', op: 'intersect', x: 0, y: 0, z: 0, children: [body, o] }]) > 0.0005 || rest.some(p => p !== o && volume([{ id: 'j', type: 'bool', op: 'intersect', x: 0, y: 0, z: 0, children: [p, o] }]) > 0.0005), id + ' ' + o.type);
        assert.ok(parts.length);
        if (id === 'shelf') continue;
        // An 18 mm candy placed along the way from the top opening to the tray never touches the machine.
        for (const x of [-41, -11, 19]) for (const [y, z] of [[-3, 150], [-3, 120], [-3, 104], [11, 85], [12, 70], [10, 60], [2, 48], [-4, 42], [-15, 36], [-20, 32]]) {
            assert.ok(volume([{ id: 'j', type: 'bool', op: 'intersect', x: 0, y: 0, z: 0, children: [body, { id: 'c', type: 'sphere', w: 18, d: 18, h: 18, x, y, z }] }]) < 0.0005, x + ' ' + y + ' ' + z);
        }
    }
});

test('print check reports each problem on the right objects', () => {
    const check = (objects, plate) => Object.fromEntries(D.printCheck(D.normalizePage({ objects, plate }), {}).map(c => [c.key.replace('design_check_', ''), c.ids.join()]));
    const box = (id, extra) => ({ id, type: 'box', w: 20, d: 20, h: 20, z: 10, ...extra });
    assert.deepEqual(check([]), { empty: '' });
    assert.deepEqual(check([box('a', { hidden: true })]), { empty: '' });
    assert.deepEqual(check([box('a')]), { ok: '' });
    assert.deepEqual(check([box('a', { x: 105 }), box('b')]), { outside: 'a' });
    assert.deepEqual(check([box('a', { h: 300, z: 150 })]), { outside: 'a' });
    assert.deepEqual(check([box('a', { z: 11 })]), { floating: 'a' });
    assert.deepEqual(check([box('a'), box('b', { z: 30 })]), { ok: '' });
    assert.deepEqual(check([box('a', { z: 5 })]), { below: 'a' });
    assert.deepEqual(check([box('a', { h: 0.4, z: 0.2 })]), { thin: 'a' });
    assert.deepEqual(check([{ id: 't', type: 'tube', w: 20, d: 20, h: 20, z: 10, wall: 0.4 }]), { thin: 't' });
    assert.deepEqual(check([{ id: 'm', type: 'mesh', asset: 'gone', w: 10, d: 10, h: 10, z: 5 }]), { missing: 'm' });
});

test('STL and OBJ survive a round trip', async () => {
    const page = D.normalizePage(D.TEMPLATES.find(t => t.id === 'gear').build(k => k)), before = D.stats(page, {});
    for (const format of ['stl', 'obj']) {
        const blob = await D.exportPage(page, { format, assets: {}, title: 'Gear\nsecond line' }), model = D.importModel('gear.' + format.toUpperCase(), await blob.arrayBuffer());
        assert.equal(blob.type, 'model/' + format);
        near(model.size.w, before.size.w, 0.02); near(model.size.d, before.size.d, 0.02); near(model.size.h, before.size.h, 0.02);
        const i = C.inspect(C.decodeMesh(model.assetString));
        assert.equal(i.open, 0, format);
        assert.ok(i.volume > 0);
        const placed = D.normalizePage({ objects: [{ type: 'mesh', asset: 'a', ...model.size, z: model.size.h / 2 }] });
        assert.deepEqual(D.printCheck(placed, { a: model.assetString }).map(c => c.key), ['design_check_ok']);
    }
});

test('exports only the requested and visible objects', async () => {
    const page = D.normalizePage({ objects: [{ id: 'a', type: 'box' }, { id: 'b', type: 'box' }, { id: 'c', type: 'box', hidden: true }] }), count = async o => new DataView(await (await D.exportPage(page, { format: 'stl', assets: {}, ...o })).arrayBuffer()).getUint32(80, true);
    assert.equal(await count({}), 24); assert.equal(await count({ ids: ['b'] }), 12);
    await assert.rejects(D.exportPage(page, { format: 'exe' }));
});

test('3MF is a valid package with correct checksums, colors, and units', async () => {
    assert.equal(C.crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
    const page = D.normalizePage(D.TEMPLATES.find(t => t.id === 'dice').build(k => k)), bytes = new Uint8Array(await (await D.exportPage(page, { format: '3mf', assets: {}, title: '<b>&"' })).arrayBuffer()), view = new DataView(bytes.buffer), files = {};
    const end = bytes.length - 22;
    assert.equal(view.getUint32(end, true), 0x06054b50);
    let at = view.getUint32(end + 16, true);
    for (let i = 0; i < view.getUint16(end + 10, true); i++) {
        assert.equal(view.getUint32(at, true), 0x02014b50);
        const crc = view.getUint32(at + 16, true), size = view.getUint32(at + 24, true), n = view.getUint16(at + 28, true), name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + n)), local = view.getUint32(at + 42, true);
        assert.equal(view.getUint32(local, true), 0x04034b50);
        const data = bytes.subarray(local + 30 + view.getUint16(local + 26, true), local + 30 + view.getUint16(local + 26, true) + size);
        assert.equal(C.crc32(data), crc, name);
        files[name] = new TextDecoder().decode(data);
        at += 46 + n;
    }
    assert.deepEqual(Object.keys(files), ['[Content_Types].xml', '_rels/.rels', '3D/3dmodel.model']);
    const model = files['3D/3dmodel.model'];
    assert.match(model, /<model unit="millimeter"/);
    assert.match(model, /<metadata name="Title">&lt;b&gt;&amp;&quot;<\/metadata>/);
    assert.match(model, /displaycolor="#E5383BFF"/); assert.match(model, /displaycolor="#FFFFFFFF"/);
    const n = (model.match(/<vertex /g) || []).length, tri = [...model.matchAll(/<triangle v1="(\d+)" v2="(\d+)" v3="(\d+)"/g)].flatMap(m => [+m[1], +m[2], +m[3]]), pos = [...model.matchAll(/<vertex x="([^"]+)" y="([^"]+)" z="([^"]+)"/g)].flatMap(m => [+m[1], +m[2], +m[3]]);
    assert.ok(tri.every(i => i < n));
    closed({ pos, tri }, '3mf');
});

test('GLB has valid structure, bounds, units, and materials', async () => {
    const page = D.normalizePage({ objects: [{ type: 'box', w: 10, d: 20, h: 30, z: 15, color: '#ff0000' }, { type: 'sphere', x: 40, z: 10, color: '#00ff00', opacity: 0.5 }] }), bytes = new Uint8Array(await (await D.exportPage(page, { format: 'glb', assets: {} })).arrayBuffer()), view = new DataView(bytes.buffer);
    assert.equal(view.getUint32(0, true), 0x46546c67); assert.equal(view.getUint32(4, true), 2); assert.equal(view.getUint32(8, true), bytes.length);
    const size = view.getUint32(12, true), json = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + size)));
    assert.equal(view.getUint32(16, true), 0x4e4f534a); assert.equal(size % 4, 0);
    const bin = 28 + size;
    assert.equal(view.getUint32(20 + size, true), json.buffers[0].byteLength); assert.equal(view.getUint32(24 + size, true), 0x004e4942);
    assert.equal(json.nodes.length, 2); assert.equal(json.materials.length, 2); assert.equal(json.materials[1].alphaMode, 'BLEND');
    for (const mesh of json.meshes) for (const p of mesh.primitives) {
        const read = i => json.accessors[i], pos = read(p.attributes.POSITION), idx = read(p.indices);
        const o = bin + json.bufferViews[idx.bufferView].byteOffset;
        for (let i = 0; i < idx.count; i++) assert.ok(view.getUint32(o + i * 4, true) < pos.count);
        const q = bin + json.bufferViews[pos.bufferView].byteOffset, min = [9, 9, 9], max = [-9, -9, -9];
        for (let i = 0; i < pos.count * 3; i++) { const v = view.getFloat32(q + i * 4, true); min[i % 3] = Math.min(min[i % 3], v); max[i % 3] = Math.max(max[i % 3], v); }
        assert.deepEqual(min, pos.min); assert.deepEqual(max, pos.max);
        const nor = bin + json.bufferViews[read(p.attributes.NORMAL).bufferView].byteOffset;
        for (let i = 0; i < pos.count; i++) near(Math.hypot(view.getFloat32(nor + i * 12, true), view.getFloat32(nor + i * 12 + 4, true), view.getFloat32(nor + i * 12 + 8, true)), 1, 1e-4);
    }
    const box = json.accessors[json.meshes[0].primitives[0].attributes.POSITION];
    [0.005, 0.03, 0.01].forEach((v, a) => near(box.max[a], v, 1e-6)); near(box.min[1], 0, 1e-6);
    const empty = new Uint8Array(await (await D.exportPage(D.createPage({}), { format: 'glb', assets: {} })).arrayBuffer());
    assert.doesNotThrow(() => JSON.parse(new TextDecoder().decode(empty.subarray(20))));
});

test('reads OBJ files with polygons, negative indexes, and quads', () => {
    const cube = 'v 0 0 0\nv 10 0 0\nv 10 10 0\nv 0 10 0\nv 0 0 10\nv 10 0 10\nv 10 10 10\nv 0 10 10\n';
    const a = D.importModel('a.obj', buffer(cube + 'f 4 3 2 1\nf 5/1 6/2 7/3 8/4\nf 1//1 2//1 6//1 5//1\nf 2 3 7 6\nf -6 -5 -1 -2\nf 4 1 5 8 # end\n'));
    assert.equal(a.triangles, 12); assert.deepEqual(a.size, { w: 10, d: 10, h: 10 });
    const i = C.inspect(C.decodeMesh(a.assetString)); assert.equal(i.open, 0); near(i.volume, 1000, 1e-3);
    // Inside out models are turned right side out.
    near(C.inspect(C.decodeMesh(D.importModel('a.obj', buffer(cube + 'f 1 2 3 4\nf 8 7 6 5\nf 5 6 2 1\nf 6 7 3 2\nf 7 8 4 3\nf 8 5 1 4')).assetString)).volume, 1000, 1e-3);
    // A concave pentagon keeps its area.
    const c = C.decodeMesh(D.importModel('c.obj', buffer('v 0 0 0\nv 10 0 0\nv 10 10 0\nv 5 2 0\nv 0 10 0\nf 1 2 3 4 5\n')).assetString);
    assert.equal(c.tri.length, 9);
    const ascii = 'solid x\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 1e1 0 0\nvertex 0 10 0\nendloop\nendfacet\nendsolid x';
    assert.equal(D.importModel('x.stl', buffer(ascii)).triangles, 1);
});

test('open meshes are reported and can still be cut', () => {
    const open = D.importModel('open.obj', buffer('v 0 0 0\nv 20 0 0\nv 20 20 0\nv 0 20 0\nv 0 0 20\nv 20 0 20\nv 20 20 20\nv 0 20 20\nf 4 3 2 1\nf 1 2 6 5\nf 2 3 7 6\nf 3 4 8 7\nf 4 1 5 8\n')), assets = { a: open.assetString };
    const page = D.normalizePage({ objects: [{ id: 'm', type: 'mesh', asset: 'a', ...open.size, z: 10 }] });
    assert.deepEqual(D.printCheck(page, assets).map(c => c.key), ['design_check_open']);
    const cut = D.normalizePage({ objects: [{ type: 'bool', op: 'subtract', children: [page.objects[0], { type: 'cylinder', w: 6, d: 6, h: 60, z: 10, segs: 64 }] }] }), mesh = C.flatten(cut.objects, C.lookup(assets))[0].shape.mesh;
    near(closed(mesh, 'cut').volume, 8000 - Math.PI * 9 * 20, 2);
});

test('damaged model files fail cleanly', () => {
    const fail = (name, data, key) => assert.throws(() => D.importModel(name, buffer(data)), e => e.key === key && !!D.STRINGS[e.key], name);
    fail('a.txt', 'hello', 'design_import_type'); fail('', '', 'design_import_type');
    fail('a.obj', '', 'design_import_empty'); fail('a.obj', 'v 1 2 3\n', 'design_import_empty');
    fail('a.obj', 'v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 9\n', 'design_import_read'); fail('a.obj', 'v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 -9\n', 'design_import_read'); fail('a.obj', 'v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 x\n', 'design_import_read'); fail('a.obj', 'v 0 0 0\nv 1 0 0\nf 1 2\n', 'design_import_read');
    fail('a.obj', 'v 0 0 zero\nv 1 0 0\nv 0 1 0\nf 1 2 3\n', 'design_import_read'); fail('a.obj', 'v 0 0 1e30\nv 1 0 0\nv 0 1 0\nf 1 2 3\n', 'design_import_read'); fail('a.obj', 'v 0 0 0\nv 0 0 0\nv 0 0 0\nf 1 2 3\n', 'design_import_empty');
    fail('a.stl', '', 'design_import_read'); fail('a.stl', 'solid nothing', 'design_import_empty'); fail('a.stl', 'solid x\nfacet\nvertex 1 2 3\nvertex 1 2 3\n', 'design_import_read'); fail('a.stl', 'random bytes that are not a model '.repeat(9), 'design_import_read');
    const lies = new Uint8Array(200); new DataView(lies.buffer).setUint32(80, 0xffffffff, true); fail('a.stl', lies, 'design_import_read');
    const nan = new Uint8Array(134); new DataView(nan.buffer).setUint32(80, 1, true); new DataView(nan.buffer).setFloat32(96, NaN, true); fail('a.stl', nan, 'design_import_read');
    for (const bad of ['', 'omni-mesh:1:1:1:', 'omni-mesh:1:999999999:1:AAAA', 'omni-mesh:1:3:1:!!!!', 'data:image/png;base64,AAAA']) assert.equal(C.decodeMesh(bad), null);
});

test('normalizePage survives hostile data and is stable', () => {
    for (const v of [null, undefined, 5, 'x', [], { objects: 'no' }, { objects: [null, 1, 'a', [], {}, { type: 'constructor' }, { type: '__proto__' }, { type: 'script' }] }]) { const p = D.normalizePage(v); assert.equal(p.kind, '3d'); assert.deepEqual(p.objects, []); assert.ok(p.id && p.plate.w === 220); }
    const evil = '"><script>alert(1)</script>', page = D.normalizePage({
        id: evil, name: evil, background: 'url(x)', plate: { w: -5, d: Infinity, h: '9' }, camera: { yaw: NaN, dist: -4, ortho: 'yes' }, extra: evil,
        objects: [
            { id: evil, type: 'box', w: NaN, d: -3, h: 1e99, x: 'a', color: evil, opacity: 90, radius: -5, segs: 1e9, onclick: evil }, { id: 'same', type: 'text', text: 'Hi', font: "x; } body { color: red", w: 10, d: 5, h: 2 }, { id: 'same', type: 'text', text: 7 },
            { type: 'extrude', contours: [[[0, 0], [1, 'x'], [1, 1]]] }, { type: 'extrude', contours: [[[0, 0], [5, 0], [5, 5]], 'x', [[NaN, 1]]], height: 4 }, { type: 'mesh' }, { type: 'group', children: [] }, { type: 'group', children: [{ type: 'nope' }] }, { type: 'bool', op: evil, children: [{ type: 'box' }] }
        ]
    });
    assert.ok(!JSON.stringify({ ...page, name: '' }).includes('script'));
    assert.deepEqual(page.objects.map(o => o.type), ['box', 'text', 'text', 'extrude', 'bool']);
    assert.equal(new Set(page.objects.map(o => o.id)).size, 5);
    assert.equal(page.objects[4].op, 'union'); assert.equal(page.objects[0].w, 20); assert.equal(page.background, 'auto'); assert.equal(page.plate.w, 10); assert.equal(page.plate.d, 220);
    assert.deepEqual(D.normalizePage(JSON.parse(JSON.stringify(page))), page);
    let deep = { type: 'box' };
    for (let i = 0; i < 3000; i++) deep = { type: 'group', children: [deep] };
    assert.doesNotThrow(() => D.normalizePage({ objects: [deep, { type: 'box' }] }));
    for (const t of D.TEMPLATES) { const p = D.normalizePage(t.build(k => k)); assert.deepEqual(D.normalizePage(JSON.parse(JSON.stringify(p))), p, t.id); }
});

test('3D text keeps its weight, and regular text stores none', () => {
    const weights = [300, 700, 400, undefined, 'x', 5000, 650].map(weight => D.normalizePage({ objects: [{ type: 'text', text: 'A', weight }] }).objects[0].weight);
    assert.deepEqual(weights, [300, 700, undefined, undefined, undefined, undefined, 700]);
    const from = weight => D.fromOutline([{ text: 'A', x: 0, y: 0, width: 50, height: 50, size: 40, weight }], { pageWidth: 100, pageHeight: 100, targetSize: 80, height: 3 })[0].weight;
    assert.deepEqual([from(700), from(300), from(undefined)], [700, undefined, undefined]);
});

test('turns 2D outlines into solids that fit and stand on the plate', () => {
    const rect = (x, y, w, h) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
    const objects = D.fromOutline([{ contours: [rect(100, 100, 400, 200)], color: '#112233' }, { contours: [rect(150, 120, 100, 100), rect(170, 140, 20, 20)], color: '#abc' }, { text: 'Hello', font: 'Arial', x: 300, y: 150, width: 150, height: 40, rotation: 30, color: 'red', size: 32 }, { contours: 'bad' }, null], { pageWidth: 800, pageHeight: 600, targetSize: 80, height: 3 });
    assert.deepEqual(objects.map(o => [o.type, o.h]), [['extrude', 3], ['extrude', 6], ['text', 6]]);
    const page = D.normalizePage({ objects }), b = objects.map(o => C.worldBounds(o, () => undefined));
    assert.deepEqual([b[0].min.map(v => +v.toFixed(3)), b[0].max.map(v => +v.toFixed(3))], [[-40, -20, 0], [40, 20, 3]]);
    // Page y points down, so artwork near the top of the page is at the back of the plate.
    near(b[1].min[0], -30, 1e-6); near(b[1].max[1], 16, 1e-6);
    assert.equal(objects[2].rz, -30); assert.equal(objects[1].color, '#aabbcc');
    assert.deepEqual(D.printCheck(page, {}).map(c => c.key), ['design_check_ok']);
    assert.deepEqual(D.fromOutline(null, {}), []);
});

test('rotation angles survive conversion, including straight up', () => {
    for (let x = -180; x <= 180; x += 45) for (let y = -180; y <= 180; y += 45) for (let z = -180; z <= 180; z += 45) { const m = C.eulerToMat(x, y, z), n = C.eulerToMat(...C.matToEuler(m)); m.forEach((v, i) => near(n[i], v, 1e-5, [x, y, z].join())); }
});

test('pictures become closed solids: cutout, color layers, and raised picture', () => {
    const W = 120, H = 80, make = pixel => { const data = new Uint8ClampedArray(W * H * 4); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) data.set(pixel(x, y), (y * W + x) * 4); return { data, width: W, height: H }; };
    const logo = make((x, y) => { const r = Math.hypot(x - 60, y - 40); return r < 16 ? [40, 90, 220, 255] : r < 32 ? [230, 40, 60, 255] : [255, 255, 255, 255]; });
    const clear = make((x, y) => [20, 160, 90, Math.hypot(x - 60, y - 40) < 30 ? 255 : 0]);
    const photo = make((x, y) => [x * 2, y * 3, 128, 255]);
    assert.equal(D.pictureInfo(logo).suggested, 'layers');
    assert.equal(D.pictureInfo(clear).transparent, true);
    assert.equal(D.pictureInfo(photo).suggested, 'relief');
    for (const picture of [logo, clear, photo]) for (const style of ['cutout', 'layers', 'relief']) {
        const made = D.fromImage(picture, { style, size: 60, height: 5 }), page = D.normalizePage({ objects: made.objects }), assets = { picture: made.assetString };
        for (const o of D.core.flatten(page.objects, id => assets[id])) { const check = D.core.inspect(o.shape.mesh); assert.ok(check.open === 0 && check.volume > 0, style); }
        assert.deepEqual(D.printCheck(page, assets).map(c => c.key), ['design_check_ok'], style);
    }
    const layers = D.fromImage(logo, { style: 'layers', size: 60, height: 5 }).objects[0].children;
    assert.equal(layers.length, 2);
    assert.match(layers[0].color, /^#e/); assert.match(layers[1].color, /d.$/);
    const relief = D.fromImage(photo, { style: 'relief', size: 60, height: 5 }).objects[0];
    assert.ok(Math.abs(relief.h - 5) < 0.01 && Math.abs(relief.w - 60) < 0.01);
    const [cut] = D.normalizePage({ objects: D.fromImage(clear, { style: 'cutout', size: 60, height: 5 }).objects }).objects, bounds = C.worldBounds(cut, () => undefined);
    assert.ok(Math.abs(bounds.max[0] - bounds.min[0] - 60) < 0.1, 'the size leaves out the empty margin');
    assert.throws(() => D.fromImage(make(() => [255, 255, 255, 255]), { style: 'cutout' }), error => error.key === 'design_image_empty');
});
