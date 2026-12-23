'use strict';
// Document model, editing, tables, pagination, and history. No browser needed: node --test omniwrite/engine/engine.test.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
for (const name of ['schema', 'model', 'editing', 'formatting-marks', 'tables', 'pagination']) require('./' + name + '.js');
const O = globalThis.OmniEngine, S = O.schema, E = O.editing, M = O.marks, T = O.tables;

const text = (tag, value, attrs) => S.textNode(tag, value ? [{ t: value, m: [] }] : [], attrs);
const model = (...blocks) => new O.DocumentModel(S.documentNode([S.sectionNode(blocks)]));
const html = doc => doc.toHtml(doc.root.children[0]);
const valid = doc => assert.deepEqual(S.validate(doc.tree()), []);
const run = (doc, change) => { const tr = new O.Transaction(doc, null); const result = change(tr); valid(doc); return { tr, result }; };
const leaf = (doc, index) => doc.allLeaves()[index];

test('validation reports broken documents', () => {
    const doc = S.documentNode([S.sectionNode([text('p', 'a')])]);
    assert.deepEqual(S.validate(doc), []);
    assert.ok(S.validate(S.documentNode([S.sectionNode([])])).length);
    const twice = text('p', 'a');
    assert.ok(S.validate(S.documentNode([S.sectionNode([twice, twice])])).some(error => /duplicate/.test(error.message)));
    assert.ok(S.validate({ ...doc, version: 99 }).length);
});
test('JSON round trip is lossless and rejects unknown versions', () => {
    const doc = S.documentNode([S.sectionNode([text('h1', 'Title'), S.boxNode('ul', [text('li', 'one')]), S.atomNode('hr', '<hr>')])]);
    assert.deepEqual(S.fromJSON(JSON.stringify(S.toJSON(doc))), doc);
    assert.throws(() => S.fromJSON({ format: 'omniwrite-engine-document', document: { ...doc, version: 7 } }));
});
test('migrations run in both directions', () => {
    S.registerMigration(0, { up: doc => ({ ...doc, attrs: { moved: true } }), down: doc => ({ ...doc, attrs: {} }) });
    const doc = S.documentNode([S.sectionNode([text('p', 'x')])]);
    const old = S.migrate(doc, 0);
    assert.equal(old.version, 0);
    assert.equal(S.migrate(old).attrs.moved, true);
});
test('text is escaped in output', () => {
    assert.equal(html(model(text('p', '<b>&"'))), '<p>&lt;b&gt;&amp;"</p>');
    assert.equal(S.nodeHtml(text('p', 'x', { title: '"><script>' })), '<p title="&quot;><script>">x</p>');
});
test('insert and delete text, including emoji and accents', () => {
    const doc = model(text('p', 'Hello'));
    const { result } = run(doc, tr => E.insertText(tr, E.at(leaf(doc, 0).id, 5), ' \u{1F468}\u200d\u{1F469}\u200d\u{1F467} e\u0301'));
    assert.equal(result.offset, S.contentSize(leaf(doc, 0).content));
    run(doc, tr => E.deleteRange(tr, E.at(leaf(doc, 0).id, 0), E.at(leaf(doc, 0).id, 6)));
    assert.equal(html(doc), '<p>\u{1F468}\u200d\u{1F469}\u200d\u{1F467} e\u0301</p>');
});
test('Enter keeps formatting; a heading continues as a paragraph', () => {
    const bold = [{ tag: 'b', attrs: {} }];
    const doc = model(S.textNode('p', [{ t: 'bold', m: bold }]));
    const { result } = run(doc, tr => E.splitBlock(tr, E.at(leaf(doc, 0).id, 4)));
    assert.equal(html(doc), '<p><b>bold</b></p><p><b><br></b></p>');
    run(doc, tr => E.insertText(tr, result, 'x'));
    assert.equal(html(doc), '<p><b>bold</b></p><p><b>x</b></p>');
    const heading = model(text('h2', 'Title'));
    run(heading, tr => E.splitBlock(tr, E.at(leaf(heading, 0).id, 5)));
    assert.equal(html(heading), '<h2>Title</h2><p><br></p>');
});
test('deleting across blocks joins them and removes what was between', () => {
    const doc = model(text('p', 'first'), S.atomNode('hr', '<hr>'), S.boxNode('ul', [text('li', 'a'), text('li', 'b')]), text('p', 'last'));
    const leaves = doc.allLeaves();
    const { result } = run(doc, tr => E.deleteRange(tr, E.at(leaves[0].id, 2), E.at(leaves.at(-1).id, 2)));
    assert.equal(html(doc), '<p>fist</p>');
    assert.equal(result.offset, 2);
});
test('lists: create, nest, un-nest, leave with Enter', () => {
    const doc = model(text('p', 'a'), text('p', 'b'), text('p', 'c'));
    run(doc, tr => E.toggleList(tr, doc.allLeaves().map(item => item.id), 'ul'));
    assert.equal(html(doc), '<ul><li>a</li><li>b</li><li>c</li></ul>');
    run(doc, tr => E.indentBlocks(tr, [leaf(doc, 1).id], 1));
    assert.equal(html(doc), '<ul><li>a<ul><li>b</li></ul></li><li>c</li></ul>');
    run(doc, tr => E.indentBlocks(tr, [leaf(doc, 1).id], -1));
    assert.equal(html(doc), '<ul><li>a</li><li>b</li><li>c</li></ul>');
    const { result } = run(doc, tr => E.splitBlock(tr, E.at(leaf(doc, 2).id, 1)));
    run(doc, tr => E.splitBlock(tr, result));
    assert.equal(html(doc), '<ul><li>a</li><li>b</li><li>c</li></ul><p><br></p>');
    run(doc, tr => E.toggleList(tr, doc.allLeaves().slice(0, 3).map(item => item.id), 'ul'));
    assert.equal(html(doc), '<p>a</p><p>b</p><p>c</p><p><br></p>');
});
test('checklists get their own checkbox on each line', () => {
    const doc = model(text('p', 'a'));
    run(doc, tr => E.toggleList(tr, [leaf(doc, 0).id], 'ul', { checklist: true }));
    run(doc, tr => E.splitBlock(tr, E.at(leaf(doc, 0).id, 2)));
    assert.equal(html(doc).match(/type="checkbox"/g).length, 2);
    run(doc, tr => E.toggleList(tr, doc.allLeaves().map(item => item.id), 'ul', { checklist: true }));
    assert.doesNotMatch(html(doc), /checkbox/);
});
test('formatting: toggles, mixed values, small sizes, and existing markup', () => {
    let marks = M.setToggle([], 'bold', true);
    marks = M.setStyle(marks, 'font-size', '6pt');
    marks = M.setStyle(marks, 'font-family', 'Georgia');
    assert.deepEqual([M.readToggle(marks, 'bold'), M.readStyle(marks, 'font-size'), M.readStyle(marks, 'font-family')], [true, '6pt', 'Georgia']);
    assert.equal(marks.length, 2);
    const old = [{ tag: 'span', attrs: { style: 'font-weight: 700; color: red;' } }, { tag: 'font', attrs: { size: '5' } }];
    assert.equal(M.readToggle(old, 'bold'), true);
    assert.equal(M.readToggle(M.setToggle(old, 'bold', false), 'bold'), false);
    assert.equal(M.readStyle(M.setStyle(old, 'font-size', '9pt'), 'font-size'), '9pt');
    const linked = M.setLink(marks, { href: 'https://example.com' });
    assert.equal(M.clear(linked).length, 1);
});
test('changing one part of a line leaves the rest alone', () => {
    const doc = model(text('p', 'one two three'));
    run(doc, tr => M.changeMarks(tr, [{ id: leaf(doc, 0).id, from: 4, to: 7 }], marks => M.setToggle(marks, 'italic', true)));
    assert.equal(html(doc), '<p>one <i>two</i> three</p>');
});
test('undo restores exactly, typing groups, and new edits clear redo', () => {
    const doc = model(text('p', '')), history = new O.HistoryManager(), before = html(doc);
    const edit = (change, options) => { const tr = new O.Transaction(doc, null); change(tr); history.record(tr.steps, { before: 'b', after: 'a', ...options }); };
    [...'word'].forEach((letter, index) => edit(tr => E.insertText(tr, E.at(leaf(doc, 0).id, index), letter), { kind: 'typing', time: 1000 + index * 50 }));
    assert.equal(history.done.length, 1);
    history.seal();
    edit(tr => E.splitBlock(tr, E.at(leaf(doc, 0).id, 2)), { time: 9000 });
    const after = html(doc), apply = steps => steps.forEach(step => doc.apply(step));
    history.undo(apply); history.undo(apply);
    assert.equal(html(doc), before);
    history.redo(apply); history.redo(apply);
    assert.equal(html(doc), after);
    history.undo(apply);
    assert.ok(history.canRedo);
    edit(tr => E.insertText(tr, E.at(leaf(doc, 0).id, 0), 'x'), { time: 20000 });
    assert.ok(!history.canRedo);
});
test('undo history is bounded by memory', () => {
    const doc = model(text('p', '')), history = new O.HistoryManager({ budget: 20000 });
    for (let index = 0; index < 200; index += 1) { const tr = new O.Transaction(doc, null); E.insertText(tr, E.at(leaf(doc, 0).id, 0), 'x'); history.record(tr.steps, { kind: 'edit' }); }
    assert.ok(history.size <= 20000 && history.done.length > 1);
});
test('a failed edit is rolled back completely', () => {
    const doc = model(text('p', 'keep'), text('p', 'this')), before = html(doc);
    const tr = new O.Transaction(doc, null);
    E.deleteRange(tr, E.at(leaf(doc, 0).id, 1), E.at(leaf(doc, 1).id, 1));
    tr.rollback();
    assert.equal(html(doc), before);
});

const tableDoc = (rows = 3, columns = 3) => {
    const doc = model(T.create(rows, columns, { header: false, data: Array.from({ length: rows }, (_, y) => Array.from({ length: columns }, (_, x) => `${y}${x}`)) }), text('p', 'after'));
    return { doc, id: doc.root && doc.get(doc.root.children[0]).children[0] };
};
const shape = (doc, id) => { const grid = T.read(doc, id); grid.grid.forEach(row => assert.equal(row.filter(Boolean).length, grid.width, 'every row is complete')); return [grid.height, grid.width]; };
test('tables stay complete through every operation', () => {
    const { doc, id } = tableDoc();
    const cell = (y, x) => T.read(doc, id).grid[y][x].id;
    run(doc, tr => T.merge(tr, id, [cell(0, 0), cell(1, 1)]));
    assert.deepEqual(shape(doc, id), [3, 3]);
    run(doc, tr => T.insertRow(tr, id, 1)); assert.deepEqual(shape(doc, id), [4, 3]);
    run(doc, tr => T.insertColumn(tr, id, 1)); assert.deepEqual(shape(doc, id), [4, 4]);
    run(doc, tr => T.deleteRows(tr, id, 0, 1)); assert.deepEqual(shape(doc, id), [3, 4]);
    run(doc, tr => T.deleteColumns(tr, id, 0, 1)); assert.deepEqual(shape(doc, id), [3, 3]);
    run(doc, tr => T.split(tr, id, cell(0, 0))); assert.deepEqual(shape(doc, id), [3, 3]);
    assert.ok([...T.read(doc, id).cells.values()].every(item => item.colspan === 1 && item.rowspan === 1));
    run(doc, tr => T.deleteRows(tr, id, 0, 3));
    assert.ok(!doc.has(id));
});
test('random table operations never break the grid', () => {
    let seed = 7;
    const random = limit => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % limit; };
    const { doc, id } = tableDoc(5, 5);
    for (let index = 0; index < 400 && doc.has(id); index += 1) {
        const [height, width] = shape(doc, id), at = () => T.read(doc, id).grid[random(height)][random(width)].id;
        run(doc, tr => {
            const pick = random(6);
            if (pick === 0) T.insertRow(tr, id, random(height + 1));
            else if (pick === 1) T.insertColumn(tr, id, random(width + 1));
            else if (pick === 2 && height > 3) { const top = random(height); T.deleteRows(tr, id, top, top + 1); }
            else if (pick === 3 && width > 3) { const left = random(width); T.deleteColumns(tr, id, left, left + 1); }
            else if (pick === 4) { const box = T.rectangle(T.read(doc, id), at(), at()); if (box.ids.length < 7) T.merge(tr, id, box.ids); }
            else T.split(tr, id, at());
            T.repair(tr, id);
        });
    }
    assert.ok(doc.has(id));
});
test('pasting a grid writes cells and grows the table', () => {
    const { doc, id } = tableDoc(2, 2);
    run(doc, tr => T.pasteGrid(tr, T.read(doc, id).grid[1][1].id, [[[{ t: 'a', m: [] }], [{ t: 'b', m: [] }]], [[{ t: 'c', m: [] }], []]]));
    assert.deepEqual(shape(doc, id), [3, 3]);
    assert.match(html(doc), />a<.*>b<.*>c</);
});

/* ---------------------------------------------------------------- pagination */
const line = (count, group, top, size = 20) => Array.from({ length: count }, (_, index) => ({ top: top + index * size, bottom: top + (index + 1) * size, group }));
const paragraph = (top, count, extra = {}) => ({ top, bottom: top + count * 20, parts: () => ({ kind: 'lines', list: line(count, 'p' + top, top) }), ...extra });
test('pages: nothing to break, empty, and exact fit', () => {
    assert.deepEqual(O.paginate([], { height: 100 }), []);
    assert.deepEqual(O.paginate([paragraph(0, 5)], { height: 100 }), []);
});
test('pages: long paragraphs continue; widows and orphans are avoided', () => {
    const breaks = O.paginate([paragraph(0, 12)], { height: 100 });
    assert.deepEqual(breaks.map(item => item.y), [100, 200]);
    // Six lines on a five-line page would leave one line alone at the top of the next page.
    assert.deepEqual(O.paginate([paragraph(0, 6)], { height: 100 }).map(item => item.y), [80]);
    // One line at the bottom of a page moves on with the rest.
    assert.deepEqual(O.paginate([paragraph(0, 4), paragraph(80, 4)], { height: 100 }).map(item => item.y), [80]);
});
test('pages: headings stay with what follows, and forced breaks work', () => {
    const flow = [paragraph(0, 3), paragraph(60, 1, { keepNext: true, keepLines: true }), paragraph(80, 2, { keepLines: true })];
    assert.deepEqual(O.paginate(flow, { height: 100 }).map(item => item.y), [60]);
    assert.deepEqual(O.paginate([paragraph(0, 1, { breakAfter: true }), paragraph(20, 1)], { height: 100 }).map(item => item.y), [20]);
    assert.deepEqual(O.paginate([paragraph(0, 1), paragraph(20, 1, { breakBefore: true })], { height: 100 }).map(item => item.y), [20]);
});
test('pages: oversized objects grow their page instead of looping or clipping', () => {
    const breaks = O.paginate([paragraph(0, 1), { top: 20, bottom: 400 }, paragraph(400, 1)], { height: 100 });
    assert.deepEqual(breaks.map(item => [item.y, item.height]), [[20, 100], [400, 380]]);
    assert.equal(O.paginate(Array.from({ length: 50 }, (_, index) => paragraph(index * 20, 1, { keepNext: true })), { height: 100 }).length < 50, true);
});
test('pages: tables break between rows and leave room for the repeated header', () => {
    const rows = Array.from({ length: 12 }, (_, index) => ({ top: index * 20, bottom: index * 20 + 20, group: 't', joined: index === 1 }));
    const breaks = O.paginate([{ top: 0, bottom: 240, parts: () => ({ kind: 'rows', list: rows, header: 20 }) }], { height: 100 });
    assert.deepEqual(breaks.map(item => item.y), [100, 180]);
    assert.ok(breaks.every(item => item.header === 20));
});
test('pages: random documents always end and never lose content', () => {
    let seed = 3;
    const random = limit => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % limit; };
    for (let round = 0; round < 300; round += 1) {
        let top = 0;
        const flow = Array.from({ length: 1 + random(30) }, () => {
            const count = 1 + random(9), item = random(5) ? paragraph(top, count, { keepNext: !random(4), keepLines: !random(4), breakAfter: !random(12) }) : { top, bottom: top + count * 45 };
            top = item.bottom;
            return item;
        });
        const breaks = O.paginate(flow, { height: 130 });
        breaks.reduce((previous, item) => { assert.ok(item.y > previous, 'moves forward'); assert.ok(item.y < top); return item.y; }, 0);
        let start = 0;
        for (const item of [...breaks, null]) { if (item) { assert.ok(item.y - start <= item.height + 2); start = item.y; } }
    }
});
