'use strict';
/*
 * The engine in a real browser: typing, input methods, selection, clipboard, layout, and speed.
 *   ENGINE_PLAYWRIGHT_MODULE=<path to playwright>  ENGINE_BROWSER=chrome|chromium|webkit|firefox
 */
const { before, after, test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const express = require('express');
const playwright = require(process.env.ENGINE_PLAYWRIGHT_MODULE || process.env.SHEETS_PLAYWRIGHT_MODULE || 'playwright');
const NAME = process.env.ENGINE_BROWSER || 'chrome', chrome = NAME === 'chrome' || NAME === 'chromium';
const FILES = ['schema', 'model', 'editing', 'formatting-marks', 'tables', 'pagination', 'parser', 'view', 'commands', 'input', 'layout', 'engine'];
let browser, server, origin;
before(async () => {
    const app = express();
    app.use('/engine', express.static(__dirname));
    app.get('/', (_, response) => response.send('<!DOCTYPE html><meta charset="utf-8"><link rel="stylesheet" href="/engine/engine.css"><style>body{margin:20px;font:16px/1.5 Arial}#page{outline:0}</style><button id="outside">x</button><div class="document-page-shell"><div id="page" contenteditable="true"></div></div>'
        + FILES.map(name => '<script src="/engine/' + name + '.js"></script>').join('')));
    server = app.listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    origin = 'http://127.0.0.1:' + server.address().port;
    browser = await (chrome ? playwright.chromium.launch(NAME === 'chrome' ? { channel: 'chrome' } : {}) : playwright[NAME].launch());
});
after(async () => { await browser?.close(); server?.closeAllConnections(); await new Promise(resolve => server.close(resolve)); });

async function open(t, html = '<p>Hello world</p>', options = {}) {
    const context = await browser.newContext(options), page = await context.newPage(), problems = [];
    page.on('pageerror', error => problems.push(String(error)));
    page.on('console', message => { if (message.type() === 'error' && /OmniWrite/.test(message.text())) problems.push(message.text()); });
    t.after(async () => { await context.close(); assert.deepEqual(problems, []); });
    await page.goto(origin);
    await page.evaluate(value => {
        const host = document.getElementById('page');
        host.innerHTML = value;
        window.ed = new OmniEngine.Editor({ hosts: [host] });
        window.S = OmniEngine.schema;
        window.body = () => ed.sectionHtml(host);
        // Selects text by line number and character.
        window.sel = (a, b, c = a, d = b) => { const leaves = ed.model.allLeaves(); ed.select({ anchor: { id: leaves[a].id, offset: b }, head: { id: leaves[c].id, offset: d } }); };
        window.where = () => { ed.refreshSelection(); const ids = ed.model.allLeaves().map(leaf => leaf.id), { anchor, head } = ed.selection; return [ids.indexOf(anchor.id), anchor.offset, ids.indexOf(head.id), head.offset]; };
        // The page shows exactly what the model holds.
        window.check = () => {
            const copy = host.cloneNode(true);
            copy.querySelectorAll('[data-omni-decoration]').forEach(node => node.remove());
            const fresh = S.documentNode([S.sectionNode(OmniEngine.parser.parseChildren(copy.childNodes))]);
            return { errors: ed.validate(), page: S.documentHtml(fresh), model: ed.html() };
        };
    }, html);
    return page;
}
const body = page => page.evaluate(() => body());
const sel = (page, ...args) => page.evaluate(values => sel(...values), args);
const exec = (page, ...args) => page.evaluate(values => ed.exec(...values), args);
const where = page => page.evaluate(() => where());
async function consistent(page) { const result = await page.evaluate(() => check()); assert.deepEqual(result.errors, []); assert.equal(result.page, result.model); }

test('opening a document does not change it', async t => {
    const source = '<h1 style="color: red;">Title</h1><p>One <strong>two</strong><br>three</p><ul><li>a</li><li>b<ul><li>c</li></ul></li></ul><hr><table><tbody><tr><td>1</td><td>2</td></tr></tbody></table><div class="omni-callout"><p>x</p></div>';
    const page = await open(t, source);
    assert.equal(await page.evaluate(() => document.getElementById('page').innerHTML), source);
    assert.equal(await body(page), source);
    await consistent(page);
});
test('typing, Enter, and Backspace', async t => {
    const page = await open(t);
    await sel(page, 0, 5);
    await page.keyboard.type(', big');
    await page.keyboard.press('Enter');
    await page.keyboard.type('new');
    assert.equal(await body(page), '<p>Hello, big</p><p>new world</p>');
    for (let index = 0; index < 4; index += 1) await page.keyboard.press('Backspace');
    assert.equal(await body(page), '<p>Hello, big world</p>');
    assert.deepEqual(await where(page), [0, 10, 0, 10]);
    await consistent(page);
});
test('formatting stays while typing, across Enter, and after deleting everything', async t => {
    const page = await open(t, '<p><br></p>');
    await sel(page, 0, 0);
    await exec(page, 'bold'); await exec(page, 'fontSize', '8pt'); await exec(page, 'fontFamily', 'Georgia');
    await page.keyboard.type('small'); await page.keyboard.press('Enter'); await page.keyboard.type('next');
    const state = await page.evaluate(() => ed.state());
    assert.equal(state.bold, true); assert.equal(state.fontSize, '8pt'); assert.equal(state.fontFamily, 'Georgia');
    for (let index = 0; index < 4; index += 1) await page.keyboard.press('Backspace');
    await page.keyboard.type('again');
    assert.equal(await page.evaluate(() => ed.state().fontSize), '8pt');
    assert.equal(await page.evaluate(() => parseFloat(getComputedStyle(getSelection().anchorNode.parentElement).fontSize).toFixed(2)), '10.67');
    await consistent(page);
});
test('formatting at the cursor applies to the next text only, and mixed selections read as mixed', async t => {
    const page = await open(t);
    await sel(page, 0, 6); await exec(page, 'italic'); await page.keyboard.type('my '); await exec(page, 'italic'); await page.keyboard.type('own ');
    assert.equal(await body(page), '<p>Hello <i>my </i>own world</p>');
    await sel(page, 0, 0, 0, 12);
    assert.equal(await page.evaluate(() => ed.state().italic), null);
    await exec(page, 'underline');
    assert.deepEqual(await where(page), [0, 0, 0, 12]);
    await consistent(page);
});
test('a toolbar click keeps the selection', async t => {
    const page = await open(t);
    await sel(page, 0, 0, 0, 5);
    await page.click('#outside');
    await page.evaluate(() => { getSelection().removeAllRanges(); });
    await exec(page, 'bold');
    assert.equal(await body(page), '<p><b>Hello</b> world</p>');
    await page.keyboard.type('Bye');
    assert.equal(await body(page), '<p><b>Bye</b> world</p>');
});
test('undo and redo restore text and selection, and moving the cursor is not a step', async t => {
    const page = await open(t);
    await sel(page, 0, 11); await page.keyboard.type('!!'); await sel(page, 0, 0, 0, 5); await exec(page, 'bold');
    await sel(page, 0, 3); await sel(page, 0, 7);
    await page.keyboard.press('Control+z');
    assert.equal(await body(page), '<p>Hello world!!</p>');
    assert.deepEqual(await where(page), [0, 0, 0, 5]);
    await page.keyboard.press('Control+z');
    assert.equal(await body(page), '<p>Hello world</p>');
    assert.equal(await page.evaluate(() => ed.can('undo')), false);
    await page.keyboard.press('Control+y'); await page.keyboard.press('Control+Shift+z');
    assert.equal(await body(page), '<p><b>Hello</b> world!!</p>');
    await consistent(page);
});
test('emoji and combined characters are deleted whole; word delete works', async t => {
    const page = await open(t, '<p>a\u{1F468}\u200d\u{1F469}\u200d\u{1F467}</p><p>one two</p>');
    await sel(page, 0, 9);
    await page.keyboard.press('Backspace');
    assert.equal(await body(page), '<p>a</p><p>one two</p>');
    await sel(page, 1, 7);
    await page.keyboard.press(process.platform === 'darwin' ? 'Alt+Backspace' : 'Control+Backspace');
    assert.match(await body(page), /<p>one(?: |&nbsp;)?<\/p>$/);
});
test('selecting several blocks, typing over them, and formatting them', async t => {
    const page = await open(t, '<p>first</p><h2>second</h2><ul><li>third</li></ul>');
    await sel(page, 0, 2, 2, 2);
    await exec(page, 'color', '#ff0000');
    assert.equal((await body(page)).match(/color: #ff0000/g).length, 3);
    await page.keyboard.type('X');
    assert.equal(await page.evaluate(() => ed.text()), 'fiXird');
    await page.keyboard.press('Control+z');
    assert.equal(await page.evaluate(() => ed.text()), 'first\nsecond\n- third');
    await consistent(page);
});
test('backward and right-to-left selections', async t => {
    const page = await open(t, '<p dir="rtl">\u0645\u0631\u062d\u0628\u0627 hello \u0639\u0627\u0644\u0645</p>');
    await sel(page, 0, 11, 0, 6);
    assert.deepEqual(await where(page), [0, 11, 0, 6]);
    await exec(page, 'bold');
    assert.equal(await body(page), '<p dir="rtl">\u0645\u0631\u062d\u0628\u0627 <b>hello</b> \u0639\u0627\u0644\u0645</p>');
    assert.deepEqual(await where(page), [0, 11, 0, 6]);
    await exec(page, 'direction', 'ltr');
    assert.match(await body(page), /^<p dir="ltr">/);
});
test('lists with Tab, Enter, and Backspace', async t => {
    const page = await open(t, '<p>one</p>');
    await sel(page, 0, 3); await exec(page, 'bulletList');
    await page.keyboard.press('Enter'); await page.keyboard.type('two'); await page.keyboard.press('Tab');
    assert.equal(await body(page), '<ul><li>one<ul><li>two</li></ul></li></ul>');
    await page.keyboard.press('Shift+Tab'); await page.keyboard.press('Enter'); await page.keyboard.press('Enter'); await page.keyboard.type('out');
    assert.equal(await body(page), '<ul><li>one</li><li>two</li></ul><p>out</p>');
    await consistent(page);
});
test('tables: Tab moves and adds rows, cells select together, merge and undo', async t => {
    const page = await open(t, '<p>x</p>');
    await sel(page, 0, 1); await exec(page, 'insertTable', 2, 2, { header: false });
    await page.keyboard.type('a'); await page.keyboard.press('Tab'); await page.keyboard.type('b'); await page.keyboard.press('Tab'); await page.keyboard.type('c'); await page.keyboard.press('Tab'); await page.keyboard.press('Tab');
    assert.equal(await page.locator('#page tr').count(), 3);
    await sel(page, 1, 0, 4, 0);
    assert.equal(await page.locator('.omni-cell-selected').count(), 4);
    assert.doesNotMatch(await body(page), /omni-cell-selected/);
    const before = await body(page);
    await exec(page, 'mergeCells');
    assert.equal(await page.locator('#page td[colspan="2"]').count(), 1);
    await page.keyboard.press('Control+z');
    assert.equal(await body(page), before);
    await sel(page, 1, 0, 2, 1); await page.keyboard.press('Delete');
    assert.equal(await page.locator('#page tr').count(), 3);
    await consistent(page);
});
test('pasting: native, Word, plain text, cells, and dangerous HTML', async t => {
    const page = await open(t, '<p>ab</p>');
    const paste = (html, text = '', plain = false) => page.evaluate(([markup, value, only]) => {
        const data = new DataTransfer();
        if (markup) data.setData('text/html', markup);
        data.setData('text/plain', value);
        ed.clipboard.plain = only;
        document.getElementById('page').dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
    }, [html, text, plain]);
    await sel(page, 0, 1); await paste('<b>X</b>', 'X');
    assert.equal(await body(page), '<p>a<b>X</b>b</p>');
    await paste('<b>Y</b>', 'Y', true);
    assert.equal(await page.evaluate(() => ed.text()), 'aXYb');
    await paste('', 'l1\nl2');
    assert.equal(await page.evaluate(() => ed.text()), 'aXYl1\nl2b');
    await paste('<img src=x onerror="window.hacked=1"><a href="javascript:window.hacked=1">go</a><script>window.hacked=1</script><iframe src="https://evil.example"></iframe><svg onload="window.hacked=1"></svg>', 'go');
    assert.equal(await page.evaluate(() => window.hacked), undefined);
    assert.doesNotMatch(await body(page), /javascript:|onerror|<script|evil\.example|onload/);
    await sel(page, 0, 0);
    await paste('<p class=MsoListParagraph style="mso-list:l0 level1 lfo1"><span style="mso-list:Ignore">1.<span>&nbsp;</span></span>First</p><p class=MsoListParagraph style="mso-list:l0 level2 lfo1"><span style="mso-list:Ignore">a.</span>Inner</p>', 'x');
    assert.match(await body(page), /<ol[^>]*><li[^>]*>First<ol[^>]*><li[^>]*>Inner/);
    await consistent(page);
});
test('copy and cut round trip through the native format', async t => {
    const page = await open(t, '<p>a<b>bold</b>c</p><ul><li>one</li></ul><p>end</p>');
    const copied = await page.evaluate(() => {
        sel(0, 1, 1, 3);
        const data = new DataTransfer(), event = new ClipboardEvent('cut', { clipboardData: data, bubbles: true, cancelable: true });
        document.getElementById('page').dispatchEvent(event);
        return { html: data.getData('text/html'), text: data.getData('text/plain') };
    });
    assert.equal(copied.text, 'boldc\n- one');
    assert.match(copied.html, /<b>bold<\/b>c<\/p><ul><li>one/);
    assert.equal(await page.evaluate(() => ed.text()), 'a\nend');
    await page.keyboard.press('Control+z');
    assert.equal(await body(page), '<p>a<b>bold</b>c</p><ul><li>one</li></ul><p>end</p>');
});
test('find and replace never touches the document until replacing', async t => {
    const page = await open(t, '<p>cat Cat con<b>cat</b></p><p>dog</p>'), before = await body(page);
    assert.equal(await page.evaluate(() => ed.search.find('cat').length), 3);
    assert.equal(await page.evaluate(() => ed.search.find('cat', { wholeWord: true, matchCase: true }).length), 1);
    assert.equal(await page.evaluate(() => document.getElementById('page').innerHTML), before);
    await page.evaluate(() => { ed.search.find('cat'); ed.search.replaceAll('cow'); });
    assert.equal(await body(page), '<p>cow cow con<b>cow</b></p><p>dog</p>');
    await page.keyboard.press('Control+z');
    await page.evaluate(() => ed.undo());
    assert.equal(await body(page), before);
});
test('changes made by other code in the page are picked up', async t => {
    const page = await open(t, '<p>one</p><p>two</p>');
    await page.evaluate(() => { const host = document.getElementById('page'); host.lastElementChild.append(' more'); host.insertAdjacentHTML('beforeend', '<h3>added</h3>'); });
    assert.equal(await body(page), '<p>one</p><p>two more</p><h3>added</h3>');
    await page.evaluate(() => ed.undo());
    assert.equal(await body(page), '<p>one</p><p>two</p>');
    // Another person's edit cannot be undone here.
    await page.evaluate(() => { ed.remote(() => { document.getElementById('page').firstElementChild.textContent = 'theirs'; }); });
    assert.equal(await body(page), '<p>theirs</p><p>two</p>');
    assert.equal(await page.evaluate(() => ed.history.canUndo), false);
    await consistent(page);
});
test('objects: resize, wrap, alternative text, caption, delete', async t => {
    const pixel = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
    const page = await open(t, '<p>a<img src="' + pixel + '">b</p>');
    const image = (name, ...args) => page.evaluate(([command, values]) => { const node = document.querySelector('#page img'); window.first ??= node; ed.exec(command, node, ...values); return window.first === document.querySelector('#page img'); }, [name, args]);
    assert.equal(await image('resizeObject', { width: 120, height: 80 }), true);
    await image('layoutObject', 'wrap-left'); await image('altText', 'A "dot"');
    assert.match(await body(page), /width: 120px; height: auto; margin: 8px 16px 8px 0; float: left|width: 120px; height: auto; float: left/);
    assert.match(await body(page), /alt="A &quot;dot&quot;"/);
    await image('captionObject', 'Figure 1');
    assert.match(await body(page), /<figure[^>]*><img[^>]*><figcaption>Figure 1<\/figcaption><\/figure>/);
    await image('deleteObject');
    assert.doesNotMatch(await body(page), /<img/);
    await consistent(page);
});
test('plugins add commands and shortcuts through transactions, and can be removed', async t => {
    const page = await open(t);
    await page.evaluate(() => { window.off = ed.use({ name: 'stamp', keys: { 'mod+shift+l': 'stamp' }, commands: { stamp: { run: editor => editor.exec('insertText', 'STAMP') } } }); sel(0, 0); });
    await page.keyboard.press('Control+Shift+l');
    assert.equal(await body(page), '<p>STAMPHello world</p>');
    await page.evaluate(() => { off(); });
    assert.equal(await page.evaluate(() => ed.commands.has('stamp')), false);
});
test('input methods are never interrupted, and composed text takes on chosen formatting', { skip: !chrome }, async t => {
    const page = await open(t, '<p>ab</p>');
    await sel(page, 0, 1); await exec(page, 'bold');
    const client = await page.context().newCDPSession(page);
    await page.evaluate(() => { window.ended = 0; addEventListener('compositionend', () => { ended += 1; }); });
    for (const text of ['\u306b', '\u306b\u307b', '\u306b\u307b\u3093']) { await client.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length }); assert.equal(await page.evaluate(() => ended), 0); }
    await client.send('Input.insertText', { text: '\u65e5\u672c' });
    await page.waitForFunction(() => !ed.composing);
    assert.equal(await body(page), '<p>a<b>\u65e5\u672c</b>b</p>');
    assert.deepEqual(await where(page), [0, 3, 0, 3]);
    await consistent(page);
    await page.evaluate(() => ed.undo());
    assert.equal(await body(page), '<p>ab</p>');
});

/* ---------------------------------------------------------------- pages */
const settle = page => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(resolve)))));
const words = count => Array.from({ length: count }, (_, index) => 'word' + index).join(' ');
// No line of text may touch the space between two pages.
const collisions = page => page.evaluate(() => {
    const host = document.getElementById('page'), sheets = [...host.querySelector('.omni-page-layer').shadowRoot.querySelectorAll('.sheet')].map(sheet => sheet.getBoundingClientRect());
    const margin = ed.layout.settings.margins, bad = [];
    const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) { if (!walker.currentNode.data.trim()) continue; const range = document.createRange(); range.selectNodeContents(walker.currentNode); for (const box of range.getClientRects()) if (box.height && !sheets.some(sheet => box.top >= sheet.top + margin.top - 3 && box.bottom <= sheet.bottom - margin.bottom + 3)) bad.push([box.top, box.bottom, walker.currentNode.data.slice(0, 20)]); }
    return { bad, sheets: sheets.length };
});
test('pages: text flows onto new pages and back without changing the document', async t => {
    const source = '<h1>Title</h1>' + Array.from({ length: 24 }, (_, index) => '<p>' + index + ' ' + words(90) + '</p>').join('');
    const page = await open(t, source, { viewport: { width: 1200, height: 900 } });
    await page.evaluate(() => ed.layout.configure({ mode: 'paginated' }));
    await settle(page);
    const first = await page.evaluate(() => ({ count: ed.layout.pageCount, passes: ed.layout.passes }));
    assert.ok(first.count > 2, 'pages ' + first.count);
    assert.ok(first.passes < 6, 'settles, took ' + first.passes);
    assert.equal(await body(page), source);
    assert.deepEqual((await collisions(page)).bad, []);
    // Typing adds pages; undoing gives them back.
    await sel(page, 1, 0);
    await page.evaluate(text => ed.exec('insertText', text), words(1500));
    await settle(page); await settle(page);
    assert.ok(await page.evaluate(() => ed.layout.pageCount) > first.count);
    assert.deepEqual((await collisions(page)).bad, []);
    await page.evaluate(() => ed.undo());
    await settle(page); await settle(page);
    assert.equal(await page.evaluate(() => ed.layout.pageCount), first.count);
    // A selection runs across pages.
    await sel(page, 1, 0, 24, 3); await exec(page, 'italic');
    assert.equal(await page.evaluate(() => ed.state().italic), true);
    await settle(page);
    assert.deepEqual((await collisions(page)).bad, []);
    await page.evaluate(() => ed.layout.configure({ mode: 'pageless' }));
    assert.equal(await page.locator('[data-omni-decoration]').count(), 0);
    await consistent(page);
});
test('pages: long tables repeat their header; tall pictures are not cut', async t => {
    const row = index => '<tr><td>Row ' + index + '</td><td>' + words(12) + '</td></tr>';
    const page = await open(t, '<p>Intro</p><table style="width: 100%; border-collapse: collapse;"><thead><tr><th>Name</th><th>Text</th></tr></thead><tbody>' + Array.from({ length: 70 }, (_, index) => row(index)).join('') + '</tbody></table><p>After</p><div style="height: 1300px;" contenteditable="false">tall</div><p>End</p>', { viewport: { width: 1200, height: 900 } });
    const before = await body(page);
    await page.evaluate(() => ed.layout.configure({ mode: 'paginated', size: 'a4', orientation: 'landscape' }, { header: '<b>Head</b><img src=x onerror="window.hacked=1">', footer: 'Foot' }));
    await settle(page); await settle(page);
    const info = await page.evaluate(() => ({ headers: document.querySelectorAll('tr[data-omni-decoration] th').length, pages: ed.layout.pageCount, hacked: window.hacked }));
    assert.ok(info.headers >= 2, 'repeated headers: ' + info.headers);
    assert.equal(info.hacked, undefined);
    assert.deepEqual((await collisions(page)).bad, []);
    assert.equal(await body(page), before);
    await consistent(page);
});
test('pages fit a phone screen', async t => {
    const page = await open(t, '<p>' + words(900) + '</p>', { viewport: { width: 390, height: 800 }, hasTouch: true });
    await page.evaluate(() => ed.layout.configure({ mode: 'paginated' }));
    await settle(page); await settle(page);
    assert.ok(await page.evaluate(() => document.getElementById('page').getBoundingClientRect().width) <= 390);
    assert.ok(await page.evaluate(() => ed.layout.pageCount) > 1);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
});

test('formatting a checklist line that holds only its checkbox', async t => {
    const page = await open(t, '<ul><li><hr><input type="checkbox"></li></ul><p>after</p>');
    const result = await page.evaluate(() => {
        const line = ed.model.allLeaves()[1];
        ed.select({ anchor: { id: line.id, offset: 0 }, head: { id: line.id, offset: 1 } });
        ed.exec('fontSize', 9);
        const state = check();
        ed.undo();
        return { errors: state.errors, same: state.page === state.model, boxes: document.querySelectorAll('#page input').length, back: check().page === check().model };
    });
    assert.deepEqual(result, { errors: [], same: true, boxes: 1, back: true });
});
test('random edits: the page always matches the document, and undoing everything restores the original', async t => {
    const source = '<h2>Head</h2><p>one <b>two</b> three</p><ul><li>a</li><li>b<ul><li>c</li><li>d</li></ul></li></ul><hr><table><tbody><tr><td>1</td><td>2</td></tr><tr><td>3</td><td>4</td></tr></tbody></table><blockquote>quote</blockquote><pre>code\nline</pre>bare<p>end</p>';
    for (const start of [11, 42, 77, 123, 2024, 9001]) {
        const page = await open(t, source);
        const problem = await page.evaluate(([html, first]) => {
            let seed = first;
            const random = limit => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 2147483648 * limit); };
            ed.history.pause = -1;
            const place = () => { const leaves = ed.model.allLeaves(), leaf = leaves[random(leaves.length)]; return { id: leaf.id, offset: random(ed.model.size(leaf.id) + 1) }; };
            const simple = ['bold', 'italic', 'underline', 'strike', 'superscript', 'clearFormatting', 'alignCenter', 'alignLeft', 'indent', 'outdent', 'bulletList', 'numberedList', 'checklist', 'insertParagraph', 'insertParagraph', 'insertLineBreak', 'deleteBackward', 'deleteBackward', 'deleteForward', 'deleteSelection', 'divider', 'rowAbove', 'rowBelow', 'columnBefore', 'columnAfter', 'deleteRows', 'deleteColumns', 'mergeCells', 'splitCell', 'pageBreak'];
            const more = [['insertText', 'xy z'], ['block', 'h1'], ['block', 'p'], ['block', 'blockquote'], ['block', 'pre'], ['fontSize', 9], ['color', '#123456'], ['insertTable', 2, 3], ['insertHTML', '<p>p1</p><ul><li>i1</li></ul><p>p2</p>'], ['insertHTML', '<b>inline</b>'], ['link', { href: 'https://example.com', text: 'link' }], ['quote', 'q'], ['codeBlock', 'c']];
            const log = [];
            for (let index = 0; index < 220; index += 1) {
                const anchor = place(), command = random(3) ? [simple[random(simple.length)]] : more[random(more.length)];
                const before = ed.html();
                ed.select({ anchor, head: random(2) ? anchor : place() });
                log.push(command.join(' ') + ' ' + JSON.stringify(ed.range()));
                if (ed.exec(...command) === false && ed.html() !== before) return ['refused but changed', command, index];
                const state = check();
                if (state.errors.length) return ['invalid', command, index, state.errors[0], before, state.model];
                if (state.page !== state.model) return ['page differs', command, index, before, state.model, state.page];
                if (!ed.clamp(ed.selection)) return ['selection lost', command, index];
            }
            const final = ed.html();
            while (ed.history.canUndo) { ed.undo(); const state = check(); if (state.page !== state.model) return ['undo: page differs', state.model, state.page]; }
            if (body() !== html) return ['undo did not restore', body()];
            while (ed.history.canRedo) ed.redo();
            return ed.html() === final && check().page === final ? null : ['redo differs', final, ed.html()];
        }, [source, start]);
        assert.equal(problem, null, 'seed ' + start + ': ' + JSON.stringify(problem, null, 1));
    }
});
test('speed in a large document (measured)', async t => {
    const blocks = Array.from({ length: 5000 }, (_, index) => '<p>' + index + ' ' + words(20) + '</p>').join('');
    const page = await open(t, '<p>x</p>');
    const result = await page.evaluate(html => {
        ed.destroy();
        const host = document.getElementById('page'), times = {};
        const time = (name, run, count = 1) => { const start = performance.now(); for (let index = 0; index < count; index += 1) run(index); times[name] = +((performance.now() - start) / count).toFixed(2); };
        host.innerHTML = html;
        host.getBoundingClientRect();
        time('open', () => { window.ed = new OmniEngine.Editor({ hosts: [host] }); });
        time('first save', () => ed.html());
        const leaves = ed.model.allLeaves(), middle = leaves[2500].id;
        ed.select({ anchor: { id: middle, offset: 3 }, head: { id: middle, offset: 3 } });
        time('type a letter', () => ed.exec('insertText', 'a'), 50);
        time('press Enter', () => ed.exec('insertParagraph'), 20);
        ed.select({ anchor: { id: leaves[0].id, offset: 0 }, head: { id: leaves[4999].id, offset: 3 } });
        time('bold everything', () => { ed.exec('bold'); });
        ed.undo();
        ed.select({ anchor: { id: middle, offset: 3 }, head: { id: middle, offset: 3 } });
        time('save after an edit', () => { ed.exec('insertText', 'b'); ed.html(); }, 10);
        time('undo', () => ed.undo(), 10);
        ed.layout.configure({ mode: 'paginated' });
        times.pages = ed.layout.pageCount;
        time('lay out all pages again', () => ed.layout.run(), 3);
        return times;
    }, blocks);
    t.diagnostic(NAME + ' 5,000 paragraphs, milliseconds: ' + JSON.stringify(result));
    assert.ok(result['type a letter'] < 50, JSON.stringify(result));
});
