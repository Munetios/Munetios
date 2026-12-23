'use strict';
/*
 * The engine inside the real OmniWrite page: toolbar, saving, menus, files, media, collaboration, and phones.
 *   ENGINE_PLAYWRIGHT_MODULE=<path to playwright>  ENGINE_BROWSER=chrome|chromium|webkit|firefox
 */
const { before, after, test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const express = require('express');
const playwright = require(process.env.ENGINE_PLAYWRIGHT_MODULE || 'playwright');
const choice = process.env.ENGINE_BROWSER || 'chrome', type = playwright[choice === 'chrome' ? 'chromium' : choice];
const mac = choice === 'webkit' && process.platform === 'darwin', MOD = mac ? 'Meta' : 'Control';
let browser, server, origin;
before(async () => {
    const root = path.resolve(__dirname, '../..'), app = express();
    // WebKit also upgrades localhost to HTTPS, so this server leaves out that one rule.
    app.get('/omniwrite/', (request, response) => response.type('html').send(require('node:fs').readFileSync(path.join(root, 'omniwrite/index.html'), 'utf8').replace(/upgrade-insecure-requests;?/g, '')));
    for (const folder of ['omniwrite', 'account', 'munetios-ui', 'fonts', 'shared', 'supervidplayer', 'expressive-ui']) app.use('/' + folder, express.static(path.join(root, folder)));
    server = app.listen(0, 'localhost');
    await new Promise(resolve => server.once('listening', resolve));
    origin = 'http://localhost:' + server.address().port;
    browser = await type.launch({ headless: true, ...(choice === 'chrome' ? { channel: 'chrome' } : {}) });
});
after(async () => {
    await browser?.close();
    server?.closeAllConnections();
    if (server) await new Promise(resolve => server.close(resolve));
});
async function open(t, content = '<p>Hello world</p>', { options = {}, extra = {} } = {}) {
    const context = await browser.newContext({ serviceWorkers: 'block', ...options }), errors = [];
    t.after(() => context.close());
    await context.addInitScript(() => { window.MunetiosAccountConfig = { autoSync: false }; });
    await context.route('**/api/**', route => route.fulfill({ json: { account: null, accounts: [] } }));
    await context.route(/^https:\/\//, route => route.abort());
    const page = await context.newPage();
    page.setDefaultTimeout(12000);
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => { if (/engine|earlier editor/i.test(message.text()) && ['error', 'warning'].includes(message.type())) errors.push(message.text()); });
    await page.goto(origin + '/omniwrite/');
    await page.waitForFunction(() => window.OmniEngineHost && window.OmniCollabHost && window.MunetiosAccount?.state.ready && typeof db !== 'undefined' && db);
    await page.evaluate(() => window.OmniDriveDocumentsReady);
    page.docId = await page.evaluate(({ content, extra }) => {
        const doc = OmniCollabHost.create({ title: 'Engine test', content, fontFamilyVersion: 1, open: false });
        delete doc.collab;
        Object.assign(doc, extra);
        openDocument(doc.id);
        return doc.id;
    }, { content, extra });
    await page.waitForFunction(id => document.querySelector('#editorArea')?.dataset.docId === id, page.docId);
    // Opening a document puts the cursor in it a moment later; a test that types elsewhere has to come after that.
    await page.waitForFunction(() => document.activeElement?.id === 'editorArea', null, { timeout: 2000 }).catch(() => {});
    await page.waitForTimeout(150);
    page.errors = errors;
    page.stored = () => page.evaluate(id => documents.find(doc => doc.id === id).content, page.docId);
    page.pick = (from, to = from, selector = '#editorArea') => page.evaluate(({ from, to, selector }) => {
        const root = document.querySelector(selector); root.focus();
        const place = needle => { const [text, side] = needle; const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT); while (walker.nextNode()) { const at = walker.currentNode.data.indexOf(text); if (at >= 0) return [walker.currentNode, at + (side === 'end' ? text.length : 0)]; } throw new Error('No text: ' + text); };
        getSelection().setBaseAndExtent(...place(from), ...place(to));
        return new Promise(resolve => setTimeout(resolve, 40));
    }, { from: [from, to === from ? 'end' : 'start'], to: [to, 'end'], selector });
    // A dialog takes the focus just after it opens; typing starts after that.
    page.ready = () => page.waitForFunction(() => document.activeElement?.closest('.omni-editor-dialog'));
    page.press = id => page.evaluate(id => document.getElementById(id).dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })), id);
    page.consistent = () => page.evaluate(() => { const editor = OmniEngineHost.current(); return editor ? editor.validate() : ['not managed']; });
    return page;
}
const body = html => html.replace(/^<section[^>]*>|<\/section>$/g, '');

test('typing, Enter, and toolbar formatting reach the stored document', async t => {
    const page = await open(t);
    await page.pick('world');
    await page.keyboard.type(' again');
    await page.keyboard.press('Enter');
    await page.keyboard.type('Second');
    await page.pick('Hello', 'Hello world');
    await page.pick('Second', 'Second');
    await page.evaluate(() => { const text = [...document.querySelectorAll('#editorArea p')].at(-1).firstChild; getSelection().setBaseAndExtent(text, 0, text, 6); });
    await page.press('boldBtn'); await page.press('italicBtn');
    const html = await page.stored();
    assert.match(html, /^<section class="omniwrite-page" data-page-index="1"><p>Hello world again<\/p><p>/);
    assert.match(html, /<(b|strong)>|font-weight/); assert.match(html, /<(i|em)>|font-style/);
    assert.equal(await page.evaluate(() => getSelection().toString()), 'Second');
    await page.press('undoBtn'); await page.press('undoBtn');
    assert.match(await page.stored(), /<p>Second<\/p>/);
    await page.press('redoBtn');
    assert.match(await page.stored(), /<(b|strong)>Second/);
    assert.deepEqual(await page.consistent(), []);
    assert.deepEqual(page.errors, []);
});

test('font size below 14 points applies to a selection and to what is typed next', async t => {
    const page = await open(t);
    await page.pick('Hello world');
    await page.evaluate(() => { const { doc } = getCurrentDocAndEditor(); applyEditorFontSize(doc, document.getElementById('editorArea'), document.getElementById('fontSizeDisplay') || document.createElement('span'), 9); });
    await page.keyboard.type(' tiny');
    assert.match(body(await page.stored()), /^<p>Hello world<span style="font-size: ?9pt;?">(?: |&nbsp;)tiny<\/span><\/p>$/);
    await page.keyboard.press('Enter');
    await page.keyboard.type('next');
    assert.match(await page.stored(), /font-size: ?9pt;?">next/);
    assert.deepEqual(page.errors, []);
});

test('every insert and paragraph button changes the document once and can be undone', async t => {
    const page = await open(t, '<p>One line</p><p>Other line</p>');
    const start = await page.stored();
    for (const [id, pattern] of [['bulletListBtn', /<ul><li>/], ['numberedListBtn', /<ol><li>/], ['checkboxListBtn', /type="checkbox"/], ['heading2Btn', /<h2/], ['alignCenterBtn', /text-align: ?center/], ['insertHrBtn', /<hr>/], ['insertQuoteBtn', /<blockquote/], ['insertCodeBlockBtn', /<pre/], ['insertPageBreakBtn', /page-break-block/], ['insertCalloutBtn', /callout-block/], ['highlightBtn', /background/], ['uppercaseBtn', /ONE LINE/], ['indentIncreaseBtn', /margin-left|blockquote|padding/], ['alignJustifyBtn', /justify/]]) {
        if (!await page.evaluate(id => !!document.getElementById(id), id)) continue;
        await page.pick('One line', 'One line');
        await page.evaluate(() => { const text = [...document.querySelectorAll('#editorArea p')].find(line => line.textContent === 'One line').firstChild; getSelection().setBaseAndExtent(text, 0, text, 8); return new Promise(resolve => setTimeout(resolve, 30)); });
        await page.press(id);
        await page.waitForTimeout(40);
        assert.match(await page.stored(), pattern, id);
        assert.deepEqual(await page.consistent(), [], id);
        await page.evaluate(() => { const history = OmniEngineHost.current().history; while (history.canUndo) document.execCommand('undo'); });
        assert.equal(body(await page.stored()), body(start).replace(/^$/, '') || '<p>One line</p><p>Other line</p>', id + ' undo');
    }
    assert.deepEqual(page.errors, []);
});

test('links, tables, and table typing use the engine', async t => {
    const page = await open(t);
    await page.pick('world', 'world');
    await page.evaluate(() => { const text = document.querySelector('#editorArea p').firstChild; getSelection().setBaseAndExtent(text, 6, text, 11); });
    await page.press('insertLinkBtn'); await page.ready();
    await page.fill('#linkUrlInput', 'munetios.com/help');
    await page.click('#insertLinkConfirmBtn');
    assert.match(await page.stored(), /<a [^>]*href="https:\/\/munetios\.com\/help"[^>]*>world<\/a>/);
    await page.pick('world');
    await page.press('insertTableBtn'); await page.ready();
    await page.fill('#tableRows', '2'); await page.fill('#tableCols', '2');
    await page.click('#insertTableConfirmBtn');
    assert.equal(await page.evaluate(() => document.querySelectorAll('#editorArea table tr').length), 2);
    assert.doesNotMatch(await page.stored(), /contenteditable/i);
    await page.evaluate(() => { const cell = document.querySelector('#editorArea td'); getSelection().collapse(cell, 0); });
    await page.keyboard.type('cell'); await page.keyboard.press('Tab'); await page.keyboard.type('next');
    assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('#editorArea td')].map(cell => cell.textContent)), ['cell', 'next']);
    assert.deepEqual(await page.consistent(), []);
    assert.deepEqual(page.errors, []);
});

test('several pages are kept when any button is used', async t => {
    const page = await open(t, '<section class="omniwrite-page" data-page-index="1"><p>First page</p></section><section class="omniwrite-page" data-page-index="2"><p>Second page</p></section>');
    await page.pick('First page');
    await page.press('highlightBtn'); await page.press('insertHrBtn');
    assert.match(await page.stored(), /Second page/);
    await page.press('addPageBtn');
    await page.keyboard.type('Third page');
    const html = await page.stored();
    assert.equal((html.match(/<section/g) || []).length, 3);
    assert.match(html, /data-page-index="3">.*Third page/);
    assert.deepEqual(page.errors, []);
});

test('a video from SuperVidPlayer plays in place without a click to load', async t => {
    const page = await open(t);
    await page.pick('Hello world');
    await page.evaluate(() => document.getElementById('insertVideoBtn').click());
    assert.deepEqual((await page.evaluate(() => [...document.querySelectorAll('.media-option-grid button')].map(button => button.id))).slice(-2), ['insertSuperVidPlayerBtn', 'insertYoutubeVideoBtn']);
    await page.click('#insertSuperVidPlayerBtn');
    await page.fill('#supervidplayerUrlInput', 'https://example.com/watch?v=abc');
    await page.keyboard.press('Enter');
    assert.ok((await page.textContent('#supervidplayerUrlError')).length > 5);
    await page.fill('#supervidplayerUrlInput', 'https://video.munetios.com/supervidplayer/watch/?v=vid_123-A');
    await page.keyboard.press('Enter');
    await page.waitForSelector('#editorArea supervidplayer-embed', { state: 'attached' });
    const source = await page.evaluate(() => document.querySelector('#editorArea supervidplayer-embed').shadowRoot.querySelector('iframe').src);
    assert.equal(source, origin + '/supervidplayer/embed/?v=vid_123-A');
    await page.waitForFunction(() => document.querySelector('.omni-embed-frame > supervidplayer-embed'));
    const frame = await page.waitForFunction(() => { const frame = document.querySelector('supervidplayer-embed').shadowRoot.querySelector('iframe'); return frame.contentDocument?.querySelector('[data-embed-player]') && frame.getBoundingClientRect().height > 100; });
    assert.ok(frame);
    const html = await page.stored();
    assert.match(html, /<supervidplayer-embed [^>]*video-id="vid_123-A"/); assert.doesNotMatch(html, /<iframe/);
    await page.evaluate(() => { document.execCommand('undo'); });
    assert.doesNotMatch(await page.stored(), /supervidplayer-embed/);
    await page.evaluate(() => { document.execCommand('redo'); });
    assert.match(await page.stored(), /supervidplayer-embed/);
    assert.deepEqual(await page.evaluate(() => ['vid1', 'https://video.munetios.com/supervidplayer/watch/?v=a_b', '<iframe src="https://video.munetios.com/supervidplayer/embed/?v=q1&amp;t=5"></iframe>', 'javascript:alert(1)', 'https://evil.example/supervidplayer/?v=x', '', 'https://supervidplayer.net/supervidplayer/watch?v=n1', 'supervidplayer.net/watch?v=n2', 'https://notsupervidplayer.net/watch?v=n3'].map(SuperVidPlayerEmbed.videoId)), ['vid1', 'a_b', 'q1', null, null, null, 'n1', 'n2', null]);
    assert.deepEqual(page.errors, []);
});

test('pictures: insert, align, delete, and undo with the stored file', async t => {
    const page = await open(t);
    await page.pick('Hello world');
    const kept = await page.evaluate(async () => {
        const canvas = Object.assign(document.createElement('canvas'), { width: 40, height: 20 });
        canvas.getContext('2d').fillRect(0, 0, 40, 20);
        const blob = await new Promise(resolve => canvas.toBlob(resolve));
        // Test builds of WebKit cannot keep files in IndexedDB; the picture is embedded there instead.
        const id = await addImageToDB(new File([blob], 'dot.png', { type: 'image/png' })).catch(() => null);
        const editor = document.getElementById('editorArea'), image = document.createElement('img'), url = id === null ? canvas.toDataURL() : URL.createObjectURL(blob);
        image.src = url; image.alt = 'dot';
        if (id !== null) { image.dataset.omniwriteImageId = id; image.dataset.omniwriteImageDevice = editorImageDevice(); image.dataset.omniBlobUrl = url; }
        placeNodeAtSelectionOrEnd(editor, image); saveEditorSurfaceContent(editor);
        return id !== null;
    });
    if (!kept) t.diagnostic('This browser build cannot keep files, so the stored-file part did not run.');
    assert.match(await page.stored(), kept ? /<img[^>]*data-omniwrite-image-id/ : /<img/); assert.doesNotMatch(await page.stored(), /blob:/);
    await page.evaluate(() => document.querySelector('#editorArea img').click());
    await page.click('#imgAlignCenterBtn');
    assert.match(await page.stored(), /<img[^>]*auto/);
    await page.evaluate(() => document.querySelector('#editorArea img').click());
    await page.click('#imgDeleteBtn');
    assert.doesNotMatch(await page.stored(), /<img/);
    await page.evaluate(() => document.execCommand('undo'));
    await page.waitForFunction(() => { const image = document.querySelector('#editorArea img'); return image?.complete && image.naturalWidth === 40; });
    assert.deepEqual(await page.consistent(), []);
    assert.deepEqual(page.errors, []);
});

test('find and replace keep formatting and can be undone at once', async t => {
    const page = await open(t, '<p>cat <b>cat</b> dog</p><p>Cat</p>');
    await page.pick('dog');
    await page.keyboard.press(MOD + '+h');
    await page.fill('#omniFindInput', 'cat');
    assert.equal(await page.textContent('#omniFindCount'), '1 / 3');
    await page.fill('#omniReplaceInput', 'bird');
    await page.click('#omniReplaceBtn');
    assert.equal(await page.textContent('#omniFindCount'), '1 / 2');
    await page.click('#omniReplaceAllBtn');
    assert.equal(body(await page.stored()), '<p>bird <b>bird</b> dog</p><p>bird</p>');
    await page.click('#omniFindCloseBtn');
    await page.evaluate(() => document.execCommand('undo'));
    assert.match(await page.stored(), /<b>cat<\/b>/);
    assert.deepEqual(page.errors, []);
});

test('files: Word, Markdown, and text come out of the live document', async t => {
    const page = await open(t, '<h1>Title</h1><p>Plain <b>bold</b> &amp; <a href="https://munetios.com/">link</a></p><ul><li>One<ul><li>Two</li></ul></li></ul><table><tbody><tr><td>A</td><td>B</td></tr></tbody></table>');
    const files = await page.evaluate(async id => {
        const doc = documents.find(entry => entry.id === id), output = {};
        for (const format of ['txt', 'md']) output[format] = await OmniEngineHost.exportDocument(doc, format);
        const bytes = await OmniEngineHost.exportDocument(doc, 'docx');
        output.again = await OmniEngine.importDocx(new File([bytes], 'x.docx'));
        output.basic = await importDocxFileToHtml(new File([bytes], 'x.docx'));
        output.magic = [...bytes.slice(0, 2)];
        return output;
    }, page.docId);
    assert.match(files.txt, /Title\nPlain bold & link\n- One\n {2}- Two\nA\tB/);
    assert.match(files.md, /^# Title\n\nPlain \*\*bold\*\* & \[link\]\(https:\/\/munetios\.com\/\)\n\n- One\n {2}- Two\n\n\| A \| B \|\n\| --- \| --- \|/);
    assert.deepEqual(files.magic, [80, 75]);
    assert.match(files.again, /<h1>.*Title.*<\/h1>/); assert.match(files.again, /<b>bold<\/b>/); assert.match(files.again, /<a href="https:\/\/munetios\.com\/">.*link/);
    assert.match(files.again, /<ul><li>One<ul><li>Two<\/li><\/ul><\/li><\/ul>/); assert.match(files.again, /<td[^>]*>A<\/td>/); assert.match(files.basic, /bold/);
    assert.deepEqual(page.errors, []);
});

test('headers, footers, and a second editor keep saving', async t => {
    const page = await open(t, '<p>Body</p>', { extra: { headersFootersEnabled: true } });
    await page.evaluate(() => { const bar = document.querySelector('#editorPagesColumn .doc-header-bar'); bar.focus(); });
    await page.keyboard.type('Head');
    await page.keyboard.press(MOD + '+a'); await page.press('boldBtn');
    assert.match(await page.evaluate(id => documents.find(doc => doc.id === id).headerHtml, page.docId), /<(b|strong)>Head/);
    await page.keyboard.press(MOD + '+a'); await page.keyboard.press('Backspace');
    await page.evaluate(() => document.getElementById('editorArea').focus());
    assert.equal(await page.evaluate(() => document.querySelector('#editorPagesColumn .doc-header-bar').innerHTML), '');
    assert.equal(body(await page.stored() ), '<p>Body</p>');
    assert.deepEqual(page.errors, []);
});

test("another person's change arrives without joining this person's undo history", async t => {
    const page = await open(t, '<p>Mine</p><p>Theirs</p>');
    await page.pick('Mine');
    await page.keyboard.type(' typed');
    await page.evaluate(id => { const doc = documents.find(entry => entry.id === id); OmniCollabHost.apply(doc, { title: doc.title, content: '<section class="omniwrite-page" data-page-index="1"><p>Mine typed</p><p>Theirs changed</p></section>', fontFamilyVersion: 1 }); }, page.docId);
    await page.keyboard.type('!');
    assert.equal(body(await page.stored()), '<p>Mine typed!</p><p>Theirs changed</p>');
    await page.evaluate(() => { const history = OmniEngineHost.current().history; while (history.canUndo) document.execCommand('undo'); });
    assert.equal(body(await page.stored()), '<p>Mine</p><p>Theirs changed</p>');
    assert.deepEqual(page.errors, []);
});

test('the document is there after a reload', async t => {
    const page = await open(t);
    await page.pick('Hello world');
    await page.keyboard.type(' saved 👩‍👩‍👧 العربية');
    await page.waitForFunction(() => isSaved && !savePending, null, { timeout: 15000 });
    await page.reload();
    await page.waitForFunction(id => document.querySelector('#editorArea')?.dataset.docId === id && document.querySelector('#editorArea').textContent.includes('saved'), page.docId);
    assert.equal(await page.evaluate(() => document.querySelector('#editorArea').textContent), 'Hello world saved 👩‍👩‍👧 العربية');
    assert.deepEqual(page.errors, []);
});

test('older documents keep their markup, and unsafe code does not run', async t => {
    const old = 'Loose text<div>Line <font color="#ff0000" size="4">red</font></div><div style="text-align:center"><b>Center</b></div><details open=""><summary>More</summary><p>Hidden</p></details><p class="custom" data-note="1">Kept</p><iframe src="https://maps.example/embed"></iframe><img src="x" onerror="window.hacked=1"><a href="javascript:window.hacked=1">bad</a><script>window.hacked=1</script>';
    const page = await open(t, old);
    await page.pick('Kept');
    await page.keyboard.type('!');
    const html = await page.stored();
    for (const part of ['Loose text', '<font color="#ff0000" size="4">red</font>', '<b>Center</b>', '<summary>More</summary>', 'class="custom" data-note="1"', 'https://maps.example/embed', 'Kept!']) assert.ok(html.includes(part), part + ' missing in ' + html);
    assert.doesNotMatch(html, /onerror|javascript:|<script/i);
    assert.equal(await page.evaluate(() => window.hacked), undefined);
    assert.deepEqual(page.errors, []);
});

test('pasted rich text keeps formatting without unsafe parts; plain paste stays plain', async t => {
    const page = await open(t);
    await page.pick('Hello world');
    const paste = data => page.evaluate(data => { const transfer = new DataTransfer(); for (const [kind, value] of Object.entries(data)) transfer.setData(kind, value); document.getElementById('editorArea').dispatchEvent(new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true })); }, data);
    await paste({ 'text/html': '<p><b onclick="x()">Bold</b><script>window.hacked=1</script></p>', 'text/plain': 'Bold' });
    assert.match(await page.stored(), /<b>Bold<\/b>/); assert.doesNotMatch(await page.stored(), /onclick|script/);
    await paste({ 'text/plain': 'a < b\nc' });
    assert.match(await page.stored(), /a &lt; b/);
    assert.deepEqual(page.errors, []);
});

test('view-only documents cannot be changed', async t => {
    const page = await open(t);
    await page.evaluate(id => OmniCollabHost.setReadOnly(documents.find(doc => doc.id === id), true), page.docId);
    await page.evaluate(() => { const text = document.querySelector('#editorArea p').firstChild; getSelection().setBaseAndExtent(text, 0, text, 5); });
    await page.press('boldBtn'); await page.press('insertHrBtn');
    assert.equal(await page.evaluate(() => document.querySelector('#editorArea').innerHTML), '<p>Hello world</p>');
    assert.deepEqual(page.errors, []);
});

test('phone: typing works and the document fits the screen', async t => {
    if (choice === 'firefox') return t.skip('Firefox has no phone emulation');
    const page = await open(t, '<p>Hello world</p>'.repeat(80), { options: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true } });
    await page.evaluate(() => document.querySelector('#editorArea p').scrollIntoView({ block: 'center' }));
    const box = await page.locator('#editorArea p').first().boundingBox();
    await page.touchscreen.tap(box.x + 20, box.y + box.height / 2);
    await page.waitForFunction(() => document.activeElement?.id === 'editorArea' && getSelection().rangeCount);
    await page.waitForTimeout(100);
    await page.keyboard.type('X');
    assert.match(await page.stored(), /X/);
    const fit = await page.evaluate(() => { const box = document.getElementById('editorArea').getBoundingClientRect(); return { right: box.right, left: box.left, width: innerWidth }; });
    assert.ok(fit.right <= fit.width + 1 && fit.left >= -1, JSON.stringify(fit));
    assert.deepEqual(await page.consistent(), []);
    assert.deepEqual(page.errors, []);
});

test('lines, underlines, and links show on the paper in both themes', async t => {
    const page = await open(t, '<p><u>Text</u> <a href="https://munetios.com/">link</a></p>');
    await page.pick('Text');
    await page.press('insertHrBtn');
    for (const paper of ['#ffffff', '#101020']) for (const light of [true, false]) {
        await page.evaluate(({ id, paper }) => { documents.find(doc => doc.id === id).backgroundColor = paper; openDocument(id); }, { id: page.docId, paper });
        await page.waitForFunction(tone => document.getElementById('editorArea').dataset.bgTone === tone, paper === '#ffffff' ? 'light' : 'dark');
        const weakest = await page.evaluate(({ light }) => {
            document.body.classList.toggle('omni-light-mode', light);
            const host = document.getElementById('editorArea'), parts = value => value.match(/[\d.]+/g).map(Number), under = parts(getComputedStyle(host).backgroundColor);
            const luminance = color => color.map(part => part / 255).map(part => (part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4)).reduce((total, part, index) => total + part * [0.2126, 0.7152, 0.0722][index], 0);
            const contrast = value => { const [r, g, b, alpha = 1] = parts(value), a = luminance([r, g, b].map((part, index) => part * alpha + under[index] * (1 - alpha))), b2 = luminance(under.slice(0, 3)); return (Math.max(a, b2) + 0.05) / (Math.min(a, b2) + 0.05); };
            return Math.min(contrast(getComputedStyle(host.querySelector('hr')).borderTopColor), contrast(getComputedStyle(host.querySelector('u')).textDecorationColor), contrast(getComputedStyle(host.querySelector('a')).textDecorationColor));
        }, { paper, light });
        assert.ok(weakest >= 3, paper + (light ? ' light' : ' dark') + ' theme: contrast ' + weakest.toFixed(2));
    }
    assert.deepEqual(page.errors, []);
});

const insertTable = async (page, rows = '2', columns = '3') => {
    await page.press('insertTableBtn'); await page.ready();
    await page.fill('#tableRows', rows); await page.fill('#tableCols', columns);
    await page.click('#insertTableConfirmBtn');
    await page.waitForSelector('#editorArea table');
};
const layout = page => page.evaluate(() => [...document.querySelectorAll('#editorArea > *:not([data-omni-decoration])')].map(node => (node.localName === 'table' ? 'table' : node.textContent)));

test('callouts and new tables have no bold text, and tables land in a sensible place', async t => {
    const page = await open(t, '<p>First</p><ul><li>Item</li></ul><p>Last</p>');
    await page.pick('Last');
    await page.press('insertCalloutBtn');
    await page.pick('Item');
    await insertTable(page);
    assert.deepEqual((await layout(page)).slice(0, 3), ['First', 'Item', 'table'], 'after the list, not inside it');
    // With the cursor in the table, another table goes after it.
    await page.evaluate(() => getSelection().collapse(document.querySelector('#editorArea td'), 0));
    await insertTable(page);
    assert.equal(await page.evaluate(() => document.querySelectorAll('#editorArea > table').length), 2);
    const weights = await page.evaluate(() => [...document.querySelectorAll('#editorArea .callout-block, #editorArea .callout-block *, #editorArea th')].map(node => getComputedStyle(node).fontWeight));
    assert.ok(weights.length > 6 && weights.every(weight => Number(weight) <= 400), weights.join());
    // Bold still works in a header cell.
    await page.evaluate(() => getSelection().selectAllChildren(document.querySelector('#editorArea th')));
    await page.press('boldBtn');
    assert.ok(await page.evaluate(() => Number(getComputedStyle(document.querySelector('#editorArea th').querySelector('b, strong, span')).fontWeight) >= 600));
    assert.deepEqual(await page.consistent(), []);
    assert.deepEqual(page.errors, []);
});

test('a table at the end leaves a line to type on, and can be dragged or moved with the keyboard', async t => {
    const page = await open(t, '<p>One</p><p>Two</p><p>Three</p>');
    await page.pick('Three');
    await insertTable(page);
    assert.deepEqual(await layout(page), ['One', 'Two', 'Three', 'table', '']);
    await page.hover('#editorArea td');
    await page.waitForSelector('.omni-block-move:not([hidden])');
    const handle = await page.locator('.omni-block-move').boundingBox(), two = await page.locator('#editorArea p', { hasText: 'Two' }).boundingBox();
    await page.mouse.move(handle.x + 20, handle.y + 20); await page.mouse.down();
    await page.mouse.move(two.x + 60, two.y - 30, { steps: 4 }); await page.mouse.move(two.x + 60, two.y + 1, { steps: 4 });
    assert.ok(await page.isVisible('.omni-drop-line'));
    await page.mouse.up();
    assert.deepEqual(await layout(page), ['One', 'table', 'Two', 'Three', '']);
    assert.match(await page.stored(), /One<\/p><table/);
    await page.focus('.omni-block-move');
    await page.keyboard.press('ArrowDown');
    assert.deepEqual(await layout(page), ['One', 'Two', 'table', 'Three', '']);
    await page.evaluate(() => { document.execCommand('undo'); document.execCommand('undo'); });
    assert.deepEqual(await layout(page), ['One', 'Two', 'Three', 'table', '']);
    // Escape leaves everything where it was.
    await page.hover('#editorArea td');
    const again = await page.locator('.omni-block-move').boundingBox();
    await page.mouse.move(again.x + 20, again.y + 20); await page.mouse.down(); await page.mouse.move(two.x + 60, two.y, { steps: 4 });
    await page.keyboard.press('Escape'); await page.mouse.up();
    assert.deepEqual(await layout(page), ['One', 'Two', 'Three', 'table', '']);
    assert.deepEqual(await page.consistent(), []);
    assert.deepEqual(page.errors, []);
});

test('columns: choose how many, change the color, and undo', async t => {
    const page = await open(t, '<p>One</p><p>Two</p>');
    const before = await page.stored();
    const cells = () => page.evaluate(() => [...document.querySelectorAll('#editorArea .omni-two-column-cell')].map(cell => { const box = cell.getBoundingClientRect(), style = getComputedStyle(cell); return { top: Math.round(box.top), left: box.left, color: style.backgroundColor, ink: getComputedStyle(cell.firstElementChild).color }; }));
    await page.pick('One');
    await page.press('insertColumnsBtn'); await page.ready();
    await page.click('.omni-column-choice[data-count="4"]');
    await page.click('#insertColumnsConfirmBtn');
    let list = await cells();
    assert.equal(list.length, 4);
    assert.ok(list.every((cell, index) => cell.top === list[0].top && (!index || cell.left > list[index - 1].left)), 'side by side');
    await page.keyboard.type('Typed');
    assert.match(await page.stored(), /omni-two-column-cell"><p>Typed<\/p>/);
    await page.hover('#editorArea .omni-two-column-cell:nth-child(2)');
    await page.click('.omni-column-color');
    await page.click('.mu-color-picker .mu-swatch:last-child');
    list = await cells();
    assert.equal(list[1].color, 'rgb(17, 7, 54)'); assert.equal(list[1].ink, 'rgb(255, 255, 255)');
    assert.notEqual(list[0].color, list[1].color);
    assert.match(await page.stored(), /background-color: ?#110736/i);
    await page.evaluate(() => document.execCommand('undo'));
    assert.doesNotMatch(await page.stored(), /background-color/);
    // The same button colors a whole table column.
    await page.pick('Two');
    await insertTable(page, '3', '3');
    await page.hover('#editorArea tbody td:nth-child(2)');
    await page.click('.omni-column-color');
    await page.click('.mu-color-picker .mu-swatch:nth-child(4)');
    assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('#editorArea tr')].map(row => [...row.cells].map(cell => getComputedStyle(cell).backgroundColor === 'rgb(255, 243, 205)'))), Array(3).fill([false, true, false]));
    await page.hover('#editorArea tbody td:nth-child(2)');
    await page.click('.omni-column-color');
    await page.click('.mu-color-picker .mu-btn-ghost');
    assert.doesNotMatch(await page.stored(), /background-color/);
    // The border has its own color, also on the edges a table column shares with the columns beside it.
    await page.hover('#editorArea tbody td:nth-child(2)');
    await page.click('.omni-border-color');
    await page.click('.mu-color-picker .mu-swatch:nth-child(10)');
    const edges = selector => page.evaluate(selector => [...document.querySelectorAll(selector)].map(cell => { const style = getComputedStyle(cell); return ['Top', 'Right', 'Bottom', 'Left'].map(side => Number(style['border' + side + 'Color'] === 'rgb(26, 115, 232)')).join(''); }), selector);
    assert.deepEqual(await edges('#editorArea tr:nth-child(2) > *'), ['0100', '1111', '0001']);
    await page.hover('#editorArea tbody td:nth-child(2)');
    await page.click('.omni-border-color');
    await page.click('.mu-color-picker .mu-btn-ghost');
    assert.doesNotMatch(await page.stored(), /border-(?:\w+-)?color/);
    await page.hover('#editorArea .omni-two-column-cell:nth-child(2)');
    await page.click('.omni-border-color');
    await page.click('.mu-color-picker .mu-swatch:nth-child(10)');
    assert.deepEqual(await edges('#editorArea .omni-two-column-cell'), ['0000', '1111', '0000', '0000']);
    assert.match(await page.stored(), /border-color: ?#1a73e8/i);
    // More columns than the choices show.
    await page.pick('Two');
    await page.press('insertColumnsBtn'); await page.ready();
    await page.fill('#columnCountInput', '9');
    await page.click('#insertColumnsConfirmBtn');
    assert.equal(await page.evaluate(() => [...document.querySelectorAll('#editorArea .omni-two-columns')].at(-1).children.length), 9);
    await page.evaluate(() => { const { history } = OmniEngineHost.current(); while (history.canUndo) document.execCommand('undo'); });
    assert.equal(body(await page.stored()), body(before));
    assert.deepEqual(await page.consistent(), []);
    assert.deepEqual(page.errors, []);
});

test('controls are Munetios UI v4 controls, never the browser\'s own', async t => {
    const page = await open(t, '<ul><li><input type="checkbox">Task</li></ul><table><tbody><tr><td>Cell</td></tr></tbody></table>');
    const native = where => page.evaluate(where => {
        const shown = element => { const box = element.getBoundingClientRect(), style = getComputedStyle(element); return box.width > 2 && box.height > 2 && style.opacity !== '0' && style.visibility !== 'hidden'; };
        return [...document.querySelectorAll('input, select')].filter(element => element.type !== 'file' && shown(element)).filter(element => {
            if (/^(?:color|date|time|datetime-local|month|week)$/.test(element.type)) return true;
            if (element.type === 'number') return !element.closest('.mu-stepper');
            if (element.localName === 'select') return !element.closest('.mu-select-wrap, .omni-select') && getComputedStyle(element).appearance !== 'none' && getComputedStyle(element).clipPath === 'none' && element.getBoundingClientRect().width > 8;
            return /^(?:checkbox|radio|range)$/.test(element.type) && getComputedStyle(element).appearance !== 'none';
        }).map(element => where + ': ' + element.outerHTML.slice(0, 140));
    }, where);
    const found = [...await native('document')];
    const dialogs = {
        link: () => document.getElementById('insertLinkBtn').dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })),
        table: () => document.getElementById('insertTableBtn').dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })),
        columns: () => document.getElementById('insertColumnsBtn').dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })),
        chart: () => document.getElementById('insertChartBtn').dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })),
        dropdown: () => openInsertDropdownModal(), width: () => openDocumentCustomWidthModal(), zoom: () => openZoomPicker(document.getElementById('documentZoomBtn') || document.body),
        lock: () => showLockDocumentModal(documents.at(-1)), folder: () => showMoveToFolderModal(documents.at(-1).id), trash: () => document.getElementById('trashSettingsBtn').click(),
        handwriting: () => { const button = document.getElementById('handwritingBtn'); button.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })); button.click(); },
        settings: () => document.querySelector('.settings-item').click()
    };
    await page.evaluate(() => {
        window.clearDialogs = () => {
            document.querySelectorAll('.omni-workspace-modal').forEach(modal => MunetiosUI.closeModal(modal));
            document.querySelectorAll('.modal, .omni-workspace-modal').forEach(modal => modal.remove());
            closeFloatingDropdown(document.getElementById('documentZoomPicker'));
        };
        folders.push({ id: 'folder-1', name: 'Folder', workspaceId: getActiveWorkspaceId(), docIds: [] });
    });
    const opened = [];
    for (const [name, show] of Object.entries(dialogs)) {
        await page.evaluate(() => { clearDialogs(); });
        await page.pick('Task');
        const error = await page.evaluate('(async () => { try { await (' + show + ')(); return ""; } catch (error) { return error.message; } })()');
        if (error) { found.push(name + ' did not open: ' + error); continue; }
        await page.waitForTimeout(150);
        if (name === 'folder') await page.waitForFunction(() => { const box = getComputedStyle(document.querySelector('[name="moveToFolderChoice"]:checked')); return box.backgroundColor === box.borderTopColor; });
        if (name === 'settings') assert.ok(await page.isVisible('.omni-settings-modal'));
        opened.push(name);
        if (process.env.ENGINE_SHOTS) await page.screenshot({ path: process.env.ENGINE_SHOTS + '/' + name + '.png' });
        found.push(...await native(name));
    }
    // The zoom stepper changes the zoom and stays open.
    await page.evaluate(() => clearDialogs());
    await page.waitForTimeout(500);
    await page.evaluate(() => { clearDialogs(); openZoomPicker(document.body); });
    const zoom = await page.inputValue('#documentZoomNumberInput');
    await page.click('#documentZoomPicker [data-mu-step="1"]');
    assert.equal(Number(await page.inputValue('#documentZoomNumberInput')), Number(zoom) + 1);
    assert.ok(await page.isVisible('#documentZoomPicker'));
    assert.deepEqual([...new Set(found)], []);
    assert.equal(opened.length, Object.keys(dialogs).length);
});
