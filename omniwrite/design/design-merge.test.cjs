'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { merge, mergePage, changes } = require('./design-merge.js');

const object = (id, fields) => ({ id, type: 'shape', x: 0, y: 0, w: 10, h: 10, fill: '#111111', ...fields });
const page = (id, objects, fields) => ({ id, kind: '2d', width: 100, height: 100, background: '#ffffff', objects, ...fields });
const design = (pages, fields) => ({ title: 'Poster', pages, assets: {}, ...fields });
const ids = list => list.map(item => item.id).join('');

test('edits to different objects and different properties of one object are combined', () => {
    const base = design([page('p', [object('a'), object('b')])]);
    const mine = design([page('p', [object('a', { x: 50 }), object('b', { fill: '#ff0000' })])]);
    const theirs = design([page('p', [object('a', { fill: '#00ff00' }), object('b')])], { title: 'Flyer' });
    const out = merge(base, mine, theirs);
    assert.equal(out.title, 'Flyer');
    assert.deepEqual(out.pages[0].objects, [object('a', { x: 50, fill: '#00ff00' }), object('b', { fill: '#ff0000' })]);
    assert.equal(merge(base, design([page('p', [object('a', { x: 5 }), object('b')])]), design([page('p', [object('a', { x: 9 }), object('b')])])).pages[0].objects[0].x, 5);
});

test('additions from both people stay, deletions win, and removed properties go away', () => {
    const base = design([page('p', [object('a', { shadow: 1 }), object('b'), object('c')])]);
    const mine = design([page('p', [object('a', { shadow: 1 }), object('m'), object('c', { x: 3 })])]);
    const theirs = design([page('p', [object('a'), object('b', { x: 8 }), object('t')])]);
    const out = merge(base, mine, theirs).pages[0].objects;
    assert.deepEqual(new Set(ids(out)), new Set('amt'));
    assert.equal('shadow' in out.find(item => item.id === 'a'), false);
});

test('layer and page order follow the person who moved something', () => {
    const list = text => [...text].map(id => object(id));
    const order = (b, m, th) => ids(merge(design([page('p', list(b))]), design([page('p', list(m))]), design([page('p', list(th))])).pages[0].objects);
    assert.equal(order('abc', 'cab', 'abc'), 'cab');
    assert.equal(order('abc', 'abc', 'bca'), 'bca');
    assert.equal(order('abc', 'cab', 'abxc'), 'cabx');
    assert.equal(order('abc', 'abcm', 'abct'), 'abctm');
    const pages = text => design([...text].map(id => page(id, [])));
    assert.equal(ids(merge(pages('ab'), pages('ba'), pages('abc')).pages), 'bca');
    assert.equal(ids(merge(pages('ab'), pages('a'), pages('b')).pages), 'b', 'a design never ends up without pages');
});

test('groups merge inside and never duplicate an object', () => {
    const group = (children, fields) => ({ id: 'g', type: 'group', children, ...fields });
    const inside = merge(design([page('p', [group([object('a'), object('b')])])]), design([page('p', [group([object('a', { x: 4 }), object('b')])])]), design([page('p', [group([object('a'), object('b', { y: 6 })])])]));
    assert.deepEqual(inside.pages[0].objects[0].children, [object('a', { x: 4 }), object('b', { y: 6 })]);
    const base = design([page('p', [object('a'), object('b')])]);
    const both = merge(base, design([page('p', [group([object('a'), object('b')])])]), design([page('p', [{ ...group([object('a'), object('b')]), id: 'h' }])]));
    assert.equal(JSON.stringify(both).match(/"id":"a"/g).length, 1);
    assert.equal(both.pages[0].objects.length, 1, 'an emptied group is dropped');
});

test('replacing a 2D page with 3D wins over edits to the old page', () => {
    const base = design([page('p', [object('a')])]), solid = design([page('p', [], { kind: '3d' })]);
    const edited = design([page('p', [object('a', { x: 7 })])]);
    assert.equal(merge(base, edited, solid).pages[0].kind, '3d');
    assert.equal(merge(base, solid, edited).pages[0].kind, '3d');
});

test('text both people typed in is merged by the caller’s text merge', () => {
    const say = text => design([page('p', [object('a', { type: 'text', text })])]);
    const out = merge(say('one'), say('one two'), say('zero one'), { text: () => 'zero one two' });
    assert.equal(out.pages[0].objects[0].text, 'zero one two');
});

test('without a shared starting point both sides are kept', () => {
    const out = merge(null, design([page('p', [object('m')])]), design([page('p', [object('t')])]));
    assert.deepEqual(new Set(ids(out.pages[0].objects)), new Set('mt'));
});

test('only pictures in use are kept, and an uploaded reference replaces the full copy', () => {
    const reference = 'omni-shared:' + 'A'.repeat(22) + '.bin';
    const pages = [page('p', [object('a', { asset: 'pic1' })])];
    const out = merge(null, design(pages, { assets: { pic1: 'data:image/png;base64,AA', old: 'x' } }), design(pages, { assets: { pic1: reference } }));
    assert.deepEqual(out.assets, { pic1: reference });
});

test('undo keeps what someone else changed after my edit', () => {
    // I moved "a" (from entry to committed), then someone recolored it (committed to now). Undo brings back only my move.
    const entry = page('p', [object('a')]), committed = page('p', [object('a', { x: 40 })]);
    const now = page('p', [object('a', { x: 40, fill: '#0000ff' }), object('n')]);
    assert.deepEqual(mergePage(committed, entry, now).objects, [object('a', { fill: '#0000ff' }), object('n')]);
});

test('changes lists what a suggestion touches', () => {
    const base = design([page('p', [object('a'), object('b')]), page('q', [])]);
    const proposed = design([page('p', [object('a', { x: 1 }), object('c')], { background: '#000000' }), page('r', [])]);
    assert.deepEqual(changes(base, proposed).map(entry => [entry.page.id, entry.object?.id || '', entry.change]),
        [['p', '', 'changed'], ['p', 'a', 'changed'], ['p', 'c', 'added'], ['p', 'b', 'removed'], ['r', '', 'added'], ['q', '', 'removed']]);
    assert.deepEqual(changes(base, base), []);
});
