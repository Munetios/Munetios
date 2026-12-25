'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const D = require('./design-2d.js');
require('./design-templates.js');
const { qrMatrix, qrRects, buildPdf, layoutText, strokeRuns, chartData, svg, SHAPES } = D.test;
const t = key => { assert.ok(D.STRINGS[key], 'missing string ' + key); return D.STRINGS[key]; };

// ---- An independent QR reader: format bits, mask, codeword order, Reed-Solomon check, byte mode.
const EC = [10, 16, 26, 18, 24, 16, 18, 22, 22, 26], BLOCKS = [1, 1, 1, 2, 2, 4, 4, 4, 5, 5], TOTAL = [26, 44, 70, 100, 134, 172, 196, 242, 292, 346];
const ALIGN = [[], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];
const EXP = [], LOG = [];
for (let i = 0, x = 1; i < 255; i++) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x > 255) x ^= 0x11d; }
function readQr(grid) {
    const n = grid.length, v = (n - 17) / 4, at = (x, y) => grid[y][x] ? 1 : 0;
    let format = 0;
    const spots = [[0, 8], [1, 8], [2, 8], [3, 8], [4, 8], [5, 8], [7, 8], [8, 8], [8, 7], [8, 5], [8, 4], [8, 3], [8, 2], [8, 1], [8, 0]];
    for (const [x, y] of spots) format = format << 1 | at(x, y);
    format ^= 0x5412;
    assert.equal(format >> 13, 0, 'level M');
    const mask = format >> 10 & 7, reserved = (x, y) => {
        if (x < 9 && y < 9 || x >= n - 8 && y < 9 || x < 9 && y >= n - 8 || x === 6 || y === 6) return true;
        if (v > 6 && (x >= n - 11 && y < 6 || y >= n - 11 && x < 6)) return true;
        const a = ALIGN[v - 1];
        return a.some(cx => a.some(cy => !(cx === 6 && cy === 6 || cx === 6 && cy === n - 7 || cx === n - 7 && cy === 6) && Math.abs(x - cx) < 3 && Math.abs(y - cy) < 3));
    };
    const flip = [(i, j) => (i + j) % 2, i => i % 2, (i, j) => j % 3, (i, j) => (i + j) % 3, (i, j) => (Math.floor(i / 2) + Math.floor(j / 3)) % 2, (i, j) => i * j % 2 + i * j % 3, (i, j) => (i * j % 2 + i * j % 3) % 2, (i, j) => ((i + j) % 2 + i * j % 3) % 2][mask];
    const bits = [];
    let up = true;
    for (let col = n - 1; col > 0; col -= 2) {
        if (col === 6) col--;
        for (let k = 0; k < n; k++) for (const x of [col, col - 1]) { const y = up ? n - 1 - k : k; if (!reserved(x, y)) bits.push(at(x, y) ^ (flip(y, x) === 0 ? 1 : 0)); }
        up = !up;
    }
    const words = Array.from({ length: TOTAL[v - 1] }, (_, i) => parseInt(bits.slice(i * 8, i * 8 + 8).join(''), 2)), count = BLOCKS[v - 1], ec = EC[v - 1], data = TOTAL[v - 1] - count * ec, short = Math.floor(data / count), long = data % count;
    const blocks = Array.from({ length: count }, () => []);
    let p = 0;
    for (let i = 0; i <= short; i++) for (let b = 0; b < count; b++) if (i < short || b >= count - long) blocks[b].push(words[p++]);
    const plain = blocks.flat();
    for (let i = 0; i < ec; i++) for (const b of blocks) b.push(words[p++]);
    for (const b of blocks) for (let r = 0; r < ec; r++) assert.equal(b.reduce((s, c) => (s ? EXP[(LOG[s] + r) % 255] : 0) ^ c, 0), 0, 'Reed-Solomon syndrome');
    const stream = plain.map(b => b.toString(2).padStart(8, '0')).join(''), lengthBits = v < 10 ? 8 : 16;
    assert.equal(stream.slice(0, 4), '0100');
    const length = parseInt(stream.slice(4, 4 + lengthBits), 2), start = 4 + lengthBits;
    return Buffer.from(Array.from({ length }, (_, i) => parseInt(stream.slice(start + i * 8, start + i * 8 + 8), 2))).toString('utf8');
}
test('QR codes decode to the same text (versions 1 to 10, every mask)', () => {
    for (const text of ['A', 'https://www.munetios.com', 'Hola, ¿qué tal? 你好 🎉', 'x'.repeat(60), 'y'.repeat(120), 'z'.repeat(150), 'q'.repeat(200)]) {
        assert.equal(readQr(qrMatrix(text)), text);
        for (let mask = 0; mask < 8; mask++) assert.equal(readQr(qrMatrix(text, mask)), text);
    }
});
test('QR codes of all 40 versions match a second encoder', t2 => {
    let other;
    try { other = require('qrcode-generator'); other = other.default || other; } catch { return t2.skip('qrcode-generator is not installed'); }
    let version = 0;
    for (let length = 1; version < 40; length++) {
        const text = 'a'.repeat(length), grid = qrMatrix(text, 0), v = (grid.length - 17) / 4;
        if (v === version) continue;
        assert.equal(v, version + 1); version = v;
        const q = other(v, 'M'); q.addData(text, 'Byte'); q.make();
        const theirs = Array.from({ length: q.getModuleCount() }, (_, y) => Array.from({ length: q.getModuleCount() }, (_, x) => q.isDark(y, x)));
        assert.ok([0, 1, 2, 3, 4, 5, 6, 7].some(mask => JSON.stringify(qrMatrix(text, mask)) === JSON.stringify(theirs)), 'version ' + v);
    }
    assert.ok(qrMatrix('a'.repeat(2331)));
    assert.equal(qrMatrix('a'.repeat(2332)), null);
});
test('merged QR rectangles cover exactly the dark modules', () => {
    const grid = qrMatrix('hello world'), seen = grid.map(r => r.map(() => 0));
    for (const [x, y, w, h] of qrRects(grid)) for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) seen[y + j][x + i]++;
    grid.forEach((r, y) => r.forEach((on, x) => assert.equal(seen[y][x], on ? 1 : 0)));
});
test('lists use known strings, unique ids, and complete fields', () => {
    for (const list of [D.INSERTS, D.TEMPLATES, D.EXPORTS, D.TOOLS]) assert.equal(new Set(list.map(i => i.id)).size, list.length);
    for (const i of D.INSERTS) { t(i.labelKey); t(i.group); assert.match(i.icon, /^[a-z0-9_]+$/); }
    for (const i of D.TOOLS) t(i.labelKey);
    assert.ok(D.TEMPLATES.length >= 64);
    for (const [key, text] of Object.entries(D.STRINGS)) { assert.match(key, /^design_[a-z0-9_]+$/); assert.doesNotMatch(text, /[\u2014\u{1F000}-\u{1FFFF}]/u); }
    for (const [key, text] of Object.entries({ design_width: 'Width', design_height: 'Height', design_rotation: 'Rotation', design_color: 'Color', design_opacity: 'Opacity', design_position: 'Position', design_size: 'Size', design_shape: 'Shape', design_text: 'Text', design_background: 'Background', design_page: 'Page', design_group: 'Group', design_heart: 'Heart', design_star: 'Star', design_gear: 'Gear', design_image: 'Image' })) assert.equal(D.STRINGS[key], text);
});
test('templates are deterministic, survive normalizing unchanged, and export', () => {
    for (const template of D.TEMPLATES) {
        t(template.titleKey);
        const a = template.build(t);
        assert.deepEqual(a, template.build(t));
        const page = D.normalizePage(a);
        assert.equal(page.objects.length, a.objects.length, template.id);
        assert.deepEqual(page.objects.map(o => o.id), a.objects.map(o => o.id));
        assert.match(svg(page), /<\/svg>/);
    }
});
test('normalizing is stable and does not share data', () => {
    const page = D.createPage({ preset: 'story' });
    assert.deepEqual([page.width, page.height, page.kind], [1080, 1920, '2d']);
    const source = { objects: [{ type: 'group', children: [{ type: 'rect', x: 1 }, { type: 'stroke', points: [0, 0, .5, 1, 1, .5] }] }, { type: 'table', cells: [['a'], ['b', 'c']] }] };
    const once = D.normalizePage(source), twice = D.normalizePage(once);
    assert.deepEqual(twice, once);
    assert.notEqual(twice.objects[0].children, once.objects[0].children);
    assert.deepEqual(once.objects[1].cells, [['a', ''], ['b', 'c']]);
});
test('hostile pages become safe markup', () => {
    const evil = '"><script>alert(1)</script><g onload="x" a="', url = 'https://evil.example/x.png';
    const base = { id: evil, x: NaN, y: 'x', w: Infinity, h: -5, rotation: {}, opacity: evil, fill: evil, stroke: evil, strokeWidth: evil, strokeStyle: evil, font: evil + "'", fontSize: evil, weight: evil, align: evil, color: evil, text: evil + '\u0000\uD800', shape: '__proto__', points: evil, glyph: evil, asset: 'bad', data: evil + ', 5', chart: evil, cells: [[evil, null, {}], 'x'], shadow: { color: evil, blur: evil }, children: [{ type: 'text', text: evil }, null, 5], name: evil };
    const types = ['shape', 'line', 'arrow', 'text', 'stroke', 'image', 'icon', 'sticky', 'table', 'chart', 'qr', 'group', 'constructor', evil, ...SHAPES];
    const objects = types.map(type => ({ ...base, type })).concat([null, 7, 'x', [], { type: 'image', asset: 'web' }, { type: 'stroke', points: [0, 0, .5] }, { type: 'shape', fill: { from: evil, to: '#fff' } }, { type: 'shape', fill: { from: '#abc', to: '#FFF', angle: evil } }]);
    for (const page of [null, 5, 'x', [], { objects: 'x' }, { width: -1, height: 'big', background: evil, name: evil, objects }]) {
        const out = svg(page, { bad: 'data:text/html,<script>1</script>', web: url });
        assert.doesNotMatch(out, /<script|<g onload|evil\.example|text\/html|NaN|undefined|Infinity|javascript:/);
        assert.doesNotMatch(out, /[\u0000-\u0008\uD800-\uDFFF]/);
        for (const tag of out.match(/<[^>]+>/g)) assert.ok(/^<(\?xml[^>]*\?|\/?[A-Za-z]+(\s+[\w:-]+="[^"<]*")*\s*\/?)>$/.test(tag), tag);
    }
    let deep = { type: 'rect' };
    for (let i = 0; i < 3000; i++) deep = { type: 'group', children: [deep] };
    assert.ok(D.normalizePage({ objects: [deep, { type: 'rect' }] }).objects.length >= 1);
    const ids = D.normalizePage({ objects: [{ id: 'a', type: 'rect' }, { id: 'a', type: 'rect' }] }).objects.map(o => o.id);
    assert.notEqual(ids[0], ids[1]);
});
test('SVG embeds only allowed image data', () => {
    const page = { objects: [{ type: 'image', asset: 'ok', w: 100, h: 50, naturalWidth: 10, naturalHeight: 10 }] };
    assert.match(svg(page, { ok: 'data:image/png;base64,AAAA' }), /xlink:href="data:image\/png;base64,AAAA"/);
    assert.match(svg(page, new Map([['ok', 'data:image/png;base64,AAAA']])), /data:image\/png/);
    assert.match(svg(page, id => id === 'ok' ? 'data:image/webp;base64,AA' : ''), /data:image\/webp/);
    assert.doesNotMatch(svg(page, { ok: 'blob:https://x/y' }), /blob:/);
});
test('words wrap at spaces, break long words, and split CJK text', () => {
    const style = { font: 'sans-serif', fontSize: 10, weight: 400, italic: false, lineHeight: 1.2, letterSpacing: 0 }, lines = (text, w) => layoutText(text, style, w).lines.map(l => l.text);
    assert.deepEqual(lines('aaa bbb ccc', 40), ['aaa bbb', 'ccc']);
    assert.deepEqual(lines('aaaaaaaaaa', 22), ['aaaa', 'aaaa', 'aa']);
    assert.deepEqual(lines('a\n\nb\n', 40), ['a', '', 'b', '']);
    assert.deepEqual(lines('你好世界', 12), ['你好', '世界']);
    assert.equal(layoutText('a\nb', style, 50).height, 24);
});
test('chart data accepts common separators and skips broken lines', () => {
    assert.deepEqual(chartData('A, 10\nB; -2.5\nC: $1200\nno number\n7\nD, E, 3%'), [{ label: 'A', value: 10 }, { label: 'B', value: -2.5 }, { label: 'C', value: 1200 }, { label: '', value: 7 }, { label: 'D, E', value: 3 }]);
});
test('PDF files have a correct cross-reference table', () => {
    const jpeg = new Uint8Array([255, 216, 1, 2, 3, 255, 217]), sheet = { jpeg, width: 2, height: 2, pageWidth: 100, pageHeight: 50 };
    const pdf = Buffer.from(buildPdf([sheet, { ...sheet, pageWidth: 20000, pageHeight: 10000 }], 'Título (1)')), text = pdf.toString('latin1');
    assert.ok(text.startsWith('%PDF-1.4') && text.endsWith('%%EOF\n'));
    const start = Number(/startxref\n(\d+)/.exec(text)[1]);
    assert.equal(text.slice(start, start + 4), 'xref');
    const rows = text.slice(start).match(/^\d{10} \d{5} n $/gm);
    assert.equal(rows.length, 9);
    rows.forEach((row, i) => assert.ok(text.slice(parseInt(row, 10)).startsWith(i + 1 + ' 0 obj\n')));
    assert.match(text, /\/MediaBox \[0 0 14400 7200\]/);
});

const area = c => c.reduce((s, p, i) => { const q = c[(i + 1) % c.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0) / 2;
const crosses = c => {
    const side = (a, b, p) => (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
    for (let i = 0; i < c.length; i++) for (let j = i + 2; j < c.length; j++) {
        if (!i && j === c.length - 1) continue;
        const [a, b, p, q] = [c[i], c[i + 1], c[j], c[(j + 1) % c.length]];
        if (side(a, b, p) * side(a, b, q) < -1e-6 && side(p, q, a) * side(p, q, b) < -1e-6) return true;
    }
    return false;
};
test('every shape has closed, simple outlines inside its box', () => {
    for (const shape of SHAPES) for (const radius of [0, 20]) {
        const out = D.outline({ type: 'shape', shape, x: 100, y: 50, w: 200, h: 120, radius, fill: '#123456' }, {});
        assert.equal(out.length, 1, shape);
        assert.equal(out[0].color, '#123456');
        assert.equal(out[0].contours.length, ['ring', 'gear'].includes(shape) ? 2 : 1);
        for (const c of out[0].contours) { assert.ok(!crosses(c), shape + ' crosses itself'); for (const [x, y] of c) assert.ok(x >= 99.9 && x <= 300.1 && y >= 49.9 && y <= 170.1, shape + ' ' + x + ',' + y); }
        const points = out[0].contours[0], xs = points.map(p => p[0]), ys = points.map(p => p[1]);
        if (!radius && shape !== 'gear') assert.ok(Math.max(...xs) - Math.min(...xs) > 197 && Math.max(...ys) - Math.min(...ys) > 117, shape + ' fills its box');
        assert.ok(Math.abs(area(points)) > 3000, shape);
    }
});
test('outlines apply rotation, flips, and groups; words come as entries', () => {
    const [r] = D.outline({ type: 'rect', x: 0, y: 0, w: 100, h: 20, rotation: 90, fill: '#FF0000' }, {});
    assert.deepEqual([Math.min(...r.contours[0].map(p => p[0])), Math.max(...r.contours[0].map(p => p[1]))].map(Math.round), [40, 60]);
    const group = { type: 'group', x: 100, y: 100, w: 100, h: 100, rotation: 90, children: [{ type: 'rect', x: 0, y: 0, w: 20, h: 20 }, { type: 'text', text: 'Hi', x: 50, y: 50, w: 50, h: 20, fontSize: 20 }, { type: 'image', asset: 'a' }, { type: 'chart' }, { type: 'table' }, { type: 'icon', glyph: 'star', w: 30, h: 30 }] };
    const out = D.outline(group, {});
    assert.equal(out.length, 3);
    assert.ok(out[0].contours[0].every(([x, y]) => x > 179 && x < 201 && y > 99 && y < 121));
    assert.equal(out[1].text, 'Hi'); assert.equal(out[1].rotation, 90); assert.equal(out[1].size, 20);
    assert.equal(out[2].text, 'star');
    assert.ok(D.outline({ type: 'rect', fill: 'none', stroke: '#000000', strokeWidth: 10 }, {}).length > 0);
    assert.ok(D.outline({ type: 'arrow', w: 200, strokeWidth: 10 }, {}).length >= 2);
    assert.deepEqual(D.outline({ type: 'nope' }, {}), []);
});
test('pen strokes become simple outlines, also with loops and sharp turns', () => {
    const loop = Array.from({ length: 80 }, (_, i) => [100 + Math.cos(i / 6) * (20 + i), 100 + Math.sin(i / 6) * (20 + i), .5]), zigzag = [[0, 0], [50, 50], [0, 55], [50, 60], [50, 60], [0, 200]], scribble = Array.from({ length: 200 }, (_, i) => [i + Math.sin(i * 12.9898) * 6, Math.cos(i * 78.233) * 30]);
    for (const points of [loop, zigzag, scribble, [[5, 5]]]) {
        const runs = strokeRuns(points, () => 12);
        assert.ok(runs.length);
        for (const run of runs) { assert.ok(run.length > 2 && run.flat().every(Number.isFinite)); assert.ok(!crosses(run)); assert.ok(area(run) !== 0); }
        const signs = new Set(runs.map(r => Math.sign(area(r))));
        assert.equal(signs.size, 1, 'one winding direction');
    }
});
