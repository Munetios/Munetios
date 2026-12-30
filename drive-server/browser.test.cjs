'use strict';
/*
 * Munetios Drive browser checks (real Chrome through Playwright). The app runs against a local harness:
 * SQLite, encrypted objects in a temp folder, and a stand-in for the Munetios Accounts session (a test cookie),
 * so no real account data is touched.
 *
 * PowerShell:
 *   $env:PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD='1'
 *   npm install --prefix "$env:TEMP\drive-browser-check" --no-package-lock --no-audit --no-fund playwright
 *   $env:DRIVE_PLAYWRIGHT_MODULE="$env:TEMP\drive-browser-check\node_modules\playwright"
 *   npm run test:drive:browser
 * Uses installed Google Chrome (or DRIVE_BROWSER_PATH).
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const express = require('express');
const { sqliteAdapter } = require('./db');
const { diskObjects } = require('./objects');
const { createDriveCrypto } = require('./crypto');
const { createDriveStore } = require('./store');
const { createDriveRouter } = require('./router');

const modulePath = process.env.DRIVE_PLAYWRIGHT_MODULE;
const chrome = process.env.DRIVE_BROWSER_PATH || ['C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find(file => fs.existsSync(file));
const root = path.join(__dirname, '..');
const accounts = { alice: { id: '101', email: 'alice@example.com', displayName: 'Alice' }, bob: { id: '202', email: 'bob@example.com', displayName: 'Bob' } };
const who = req => accounts[/(?:^|;\s*)drive_test_account=(\w+)/.exec(req.headers.cookie || '')?.[1]] || null;

async function harness() {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'drive-browser-'));
    const db = sqliteAdapter(':memory:');
    const crypto = createDriveCrypto(randomBytes(32));
    const store = createDriveStore({ db, objects: diskObjects(dataDir), crypto });
    const app = express();
    // Stand-in for the Munetios Accounts endpoints the shared account menu calls.
    app.get('/api/auth/session', (req, res) => { const account = who(req); res.json({ account, accounts: [] }); });
    app.get('/api/auth/appearance', (req, res) => { const account = who(req); return account ? res.json({ accountId: account.id, fontFamily: '', accentColor: '' }) : res.status(401).json({ error: 'signedOut' }); });
    app.use('/api/auth', (req, res) => res.status(404).json({ error: 'notFound' }));
    app.use('/api/drive/v1', createDriveRouter({
        store, crypto, env: {},
        resolveAccount: async req => who(req),
        lookupAccountByEmail: async email => Object.values(accounts).find(account => account.email === email) || null,
        lookupPeople: async ids => Object.values(accounts).filter(account => ids.includes(account.id)),
    }));
    app.get(/^\/drive\/s\/[A-Za-z0-9_-]{43}\/?$/, (req, res) => res.sendFile(path.join(root, 'drive', 'share.html')));
    app.get('/drive/html-preview-frame/', (req, res) => {
        res.set('Content-Security-Policy', "sandbox allow-scripts; frame-ancestors 'self'").sendFile(path.join(root, 'drive', 'html-preview-frame', 'index.html'));
    });
    app.use(express.static(root, { dotfiles: 'ignore', index: 'index.html' }));
    const server = http.createServer(app);
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const origin = `http://127.0.0.1:${server.address().port}`;
    return { store, crypto, origin, close: async () => { server.closeAllConnections?.(); await new Promise(resolve => server.close(resolve)); fs.rmSync(dataDir, { recursive: true, force: true }); } };
}


test('Munetios Drive in Chrome: files, menus, previews, Locked files, offline, links, layout, accessibility', { skip: !modulePath || !chrome ? 'Set DRIVE_PLAYWRIGHT_MODULE (see the file header) to run browser checks' : false, timeout: 240_000 }, async () => {
    const { chromium } = require(modulePath);
    const h = await harness();
    const browser = await chromium.launch({ executablePath: chrome, headless: true });
    try {
        const context = await browser.newContext({ viewport: { width: 1360, height: 900 }, serviceWorkers: 'allow' });
        await context.addCookies([{ name: 'drive_test_account', value: 'alice', url: h.origin }]);
        const page = await context.newPage();
        const identityRequests = [];
        context.on('request', request => {
            if (new URL(request.url()).pathname.endsWith('/encryption/identity')) identityRequests.push(request.method());
        });
        const problems = [];
        page.on('pageerror', error => problems.push('pageerror: ' + error.message));
        page.on('console', message => { if (message.type() === 'error' && !/Failed to load resource|status of 40[14]/.test(message.text())) problems.push('console: ' + message.text()); });
        page.on('dialog', dialog => dialog.dismiss());

        // Home
        await page.goto(h.origin + '/drive/');
        await page.waitForSelector('.drive-home-title');
        assert.match(await page.textContent('.drive-home-title'), /Alice/);
        assert.equal(await page.locator('.drive-home-title').evaluate(el => getComputedStyle(el).fontFeatureSettings), '"cv11", "liga" 0', 'Munetios UI v4.5 heading settings');
        assert.equal(await page.locator('.drive-nav-item').count() >= 11, true, 'every section is in the navigation');

        // New folder in My Drive
        await page.click('a[data-nav="myDrive"]');
        await page.waitForSelector('.drive-scroller');
        await page.click('#newButton');
        await page.click('.drive-menu .mu-menu-item:has-text("New folder")');
        await page.fill('.mu-modal:not([hidden]) input.mu-input', 'Projects');
        await page.click('.mu-modal:not([hidden]) .mu-btn-primary');
        await page.waitForSelector('.drive-card:has-text("Projects")');

        // File upload through the New menu (chunked, checksummed)
        const text = 'Hello from Munetios Drive.\nSecond line.';
        await page.click('#newButton');
        const chooser = page.waitForEvent('filechooser');
        await page.click('.drive-menu .mu-menu-item:has-text("File upload")');
        await (await chooser).setFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from(text) });
        await page.waitForSelector('.drive-card:has-text("notes.txt")', { timeout: 20_000 });
        await page.waitForSelector('.mu-upload-tray-item.is-done');

        // Context menu stays inside the viewport and has the file actions
        const card = page.locator('.drive-card:has-text("notes.txt") .drive-card-name');
        await card.click({ button: 'right' });
        const menu = page.locator('.drive-menu').first();
        await menu.waitFor();
        for (const label of ['Open', 'Open with', 'Preview', 'Download', 'Share', 'Manage access', 'Copy link', 'Rename', 'Make a copy', 'Move', 'Organize', 'File information', 'Manage versions', 'Available offline', 'Move to Trash']) {
            assert.equal(await menu.locator(`.mu-menu-item:has-text("${label}")`).count() > 0, true, `menu has ${label}`);
        }
        const box = await menu.boundingBox();
        assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= 1360 && box.y + box.height <= 900, 'menu fits on screen');
        const organize = menu.getByRole('menuitem', { name: 'Organize', exact: true });
        const focused = await page.evaluate(() => document.activeElement.textContent);
        await organize.hover();
        const organizeMenu = page.getByRole('menu', { name: 'Organize', exact: true });
        await organizeMenu.getByRole('menuitem', { name: 'Copy to', exact: true }).hover();
        assert.equal(await organize.getAttribute('aria-expanded'), 'true');
        assert.equal(await page.evaluate(() => document.activeElement.textContent), focused, 'hover preserves keyboard focus');
        await organize.focus();
        await page.keyboard.press('ArrowRight');
        assert.equal(await organizeMenu.evaluate(node => node.contains(document.activeElement)), true);
        await page.keyboard.press('ArrowLeft');
        await organizeMenu.waitFor({ state: 'detached' });
        assert.equal(await organize.getAttribute('aria-expanded'), 'false');
        await page.keyboard.press('Escape');
        await card.click({ button: 'right' });
        await page.click('.drive-menu .mu-menu-item:has-text("Preview")');
        await page.waitForSelector('.drive-preview .drive-code-line');
        assert.match(await page.textContent('.drive-preview'), /Hello from Munetios Drive/);
        const preview = page.locator('.drive-preview');
        const openWith = preview.getByRole('button', { name: 'Open with', exact: true });
        await openWith.click();
        const previewMenu = preview.getByRole('menu', { name: 'Open with', exact: true });
        await previewMenu.getByRole('menuitem', { name: 'Preview', exact: true }).click();
        await previewMenu.waitFor({ state: 'detached' });
        await preview.locator('.drive-code-line').first().waitFor();
        await openWith.click();
        await page.keyboard.press('Escape');
        await previewMenu.waitFor({ state: 'detached' });
        assert.equal(await preview.isVisible(), true, 'Escape dismisses the menu before the preview');
        if (await page.evaluate(() => document.fullscreenEnabled)) {
            await preview.locator('[data-preview="fullscreen"]').click();
            await page.waitForFunction(() => document.fullscreenElement?.classList.contains('drive-preview'));
            await openWith.click();
            await previewMenu.getByRole('menuitem', { name: 'Preview', exact: true }).click();
            await page.evaluate(() => document.exitFullscreen());
        }
        await page.locator('.drive-preview').getByRole('button', { name: 'Share', exact: true }).click();
        await page.getByRole('dialog', { name: 'Share notes.txt' }).waitFor();
        assert.equal(await page.locator('.drive-preview').count(), 0, 'preview closes before Share opens');
        await page.keyboard.press('Escape');
        await page.getByRole('dialog', { name: 'Share notes.txt' }).waitFor({ state: 'hidden' });

        // Keyboard: select with arrows, rename with F2
        await card.click();
        await page.keyboard.press('F2');
        await page.fill('.mu-modal:not([hidden]) input.mu-input', 'readme.txt');
        await page.keyboard.press('Enter');
        await page.waitForSelector('.drive-card:has-text("readme.txt")');

        // Search with filter chips
        const searchCalls = [];
        page.on('request', request => { if (request.url().includes('/api/drive/v1/search')) searchCalls.push(request.url()); });
        await page.fill('#searchInput', 'Second line');
        await page.keyboard.press('Enter');
        await page.waitForSelector('.drive-chips');
        await page.waitForSelector('.drive-card:has-text("readme.txt"), .drive-row:has-text("readme.txt")');
        assert.ok(searchCalls.length && searchCalls.every(url => !new URL(url).searchParams.has('q')));

        // Locked files: set up the vault, upload, and confirm the server only has ciphertext
        await page.goto(h.origin + '/drive/#/locked');
        await page.click('.mu-alert .mu-btn-primary');
        const passes = page.locator('.mu-modal:not([hidden]) input[type=password]');
        await passes.nth(0).fill('correct horse battery');
        await passes.nth(1).fill('correct horse battery');
        await page.click('.mu-modal:not([hidden]) .mu-btn-primary');
        await page.waitForSelector('.mu-alert:has-text("unlocked")');
        const lockedChooser = page.waitForEvent('filechooser');
        await page.click('.mu-alert .mu-btn-primary');
        const secret = 'Top secret plan written in the browser.';
        await (await lockedChooser).setFiles({ name: 'plan.txt', mimeType: 'text/plain', buffer: Buffer.from(secret) });
        await page.waitForFunction(() => document.querySelectorAll('.mu-upload-tray-item.is-done').length >= 2, null, { timeout: 20_000 });
        await page.reload();
        await page.waitForSelector('.drive-card:has-text("plan.txt")');
        const locked = (await h.store.listLocked('101', { limit: 10 })).items[0];
        assert.equal(await page.locator(`.drive-card[data-id="${locked.id}"] .drive-card-media img`).count(), 0);
        const blob = await h.store.getBlob((await h.store.getVersion(locked.currentVersionId)).blobId);
        let stored = Buffer.alloc(0);
        for await (const part of h.store.readBlob(blob)) stored = Buffer.concat([stored, part]);
        assert.equal(stored.includes(Buffer.from('Top secret')), false, 'server copy is ciphertext');
        assert.equal(stored.length, secret.length + 28);

        // Offline: make a file available offline, go offline, preview it, rename it (queued), then sync
        await page.goto(h.origin + '/drive/#/drive');
        await page.waitForSelector('.drive-card:has-text("readme.txt")');
        await page.locator('.drive-card:has-text("readme.txt") .drive-card-name').click({ button: 'right' });
        await page.click('.drive-menu .mu-menu-item:has-text("Available offline")');
        await page.waitForSelector('.mu-toast:has-text("available offline")');
        await context.setOffline(true);
        await page.evaluate(() => window.dispatchEvent(new Event('offline')));
        await page.waitForSelector('#connectionStatus:not([hidden])');
        await page.locator('.drive-card:has-text("readme.txt") .drive-card-name').click({ button: 'right' });
        await page.click('.drive-menu .mu-menu-item:has-text("Preview")');
        await page.waitForSelector('.drive-preview .drive-code-line');
        assert.match(await page.textContent('.drive-preview'), /Hello from Munetios Drive/, 'offline preview from this device');
        await page.keyboard.press('Escape');
        await page.locator('.drive-card:has-text("readme.txt") .drive-card-name').click();
        await page.keyboard.press('F2');
        await page.fill('.mu-modal:not([hidden]) input.mu-input', 'offline-name.txt');
        await page.keyboard.press('Enter');
        await page.waitForSelector('.mu-toast:has-text("Saved on this device")');
        await context.setOffline(false);
        await page.evaluate(() => window.dispatchEvent(new Event('online')));
        await page.waitForFunction(async () => {
            const response = await fetch('/api/drive/v1/search?q=offline-name', { credentials: 'same-origin' });
            return (await response.json()).items.length === 1;
        }, null, { timeout: 15_000 });

        // Public link page
        const file = (await h.store.search('101', { q: 'offline-name' }, { limit: 5 })).items[0];
        assert.equal(file.lockMeta, null, 'regular uploads use server-managed encryption');
        const sharedVersion = await h.store.getVersion(file.currentVersionId);
        const storedPrivateBlob = await h.store.getBlob(sharedVersion.blobId);
        const privateBytes = await h.store.objects.get(`b/${storedPrivateBlob.id}/0`);
        assert.equal(privateBytes.includes(Buffer.from(text)), false, 'the stored object is ciphertext');
        const bob = await browser.newContext({ serviceWorkers: 'block' });
        await bob.addCookies([{ name: 'drive_test_account', value: 'bob', url: h.origin }]);
        const bobPage = await bob.newPage();
        await bobPage.goto(h.origin + '/drive/');
        assert.equal((await bobPage.request.get(h.origin + '/api/drive/v1/items/' + file.id + '/encryption')).status(), 404);
        await page.goto(h.origin + '/drive/#/file/' + file.id);
        await page.locator('.drive-preview').getByRole('button', { name: 'Share', exact: true }).click();
        const share = page.getByRole('dialog', { name: 'Share offline-name.txt' });
        await share.getByRole('textbox', { name: 'Add people' }).fill('bob@example.com');
        const shareResponse = page.waitForResponse(response => response.url().endsWith('/permissions') && response.request().method() === 'POST', { timeout: 6000 });
        await share.getByRole('button', { name: 'Share', exact: true }).click();
        const shared = await shareResponse.catch(async error => {
            throw new Error(`${error.message} ${await page.locator('.mu-toast').allTextContents()}`);
        });
        assert.equal(shared.status(), 201, await shared.text());
        await share.getByText('Bob', { exact: true }).waitFor();
        await bobPage.goto(h.origin + '/drive/#/file/' + file.id);
        await bobPage.waitForSelector('.drive-preview .drive-code-line');
        assert.match(await bobPage.textContent('.drive-preview'), /Hello from Munetios Drive/);
        await share.getByRole('button', { name: 'Create link' }).click();
        await page.getByRole('dialog', { name: 'Create link', exact: true }).getByRole('button', { name: 'Create link', exact: true }).click();
        await page.getByRole('dialog', { name: 'Create link', exact: true }).waitFor({ state: 'hidden' });
        const [link] = await h.store.listLinks(file.id);
        const publicToken = h.crypto.openToken(link.id, link.tokenSealed);
        const visitor = await browser.newContext();
        const publicPage = await visitor.newPage();
        await publicPage.goto(`${h.origin}/drive/s/${publicToken}`);
        await publicPage.waitForSelector('.drive-preview .drive-code-line');
        assert.match(await publicPage.textContent('.drive-preview'), /Hello from Munetios Drive/);
        const publicContent = `${h.origin}/api/drive/v1/public/${publicToken}/items/${file.id}/content`;
        const range = await visitor.request.get(publicContent, { headers: { range: 'bytes=1-4' } });
        assert.equal(await range.text(), text.slice(1, 5));
        await page.keyboard.press('Escape');
        const updated = 'A new version keeps named access and the public link.';
        const uploadResponse = page.waitForResponse(response => response.url().endsWith('/complete') && response.request().method() === 'POST');
        await page.evaluate(async ({ itemId, content }) => {
            const { upload } = await import('/drive/js/uploads.js');
            const file = new File([content], 'offline-name.txt', { type: 'text/plain' });
            await upload([{ file, path: '' }], { itemId });
        }, { itemId: file.id, content: updated });
        const saved = await uploadResponse;
        assert.equal(saved.status(), 200, await saved.text());
        const current = (await saved.json()).item;
        assert.equal(current.encryption, null);
        assert.equal(await (await visitor.request.get(publicContent)).text(), updated);
        const bobText = await bobPage.evaluate(async itemId => {
            const { fileBlob } = await import('/drive/js/preview.js');
            const { item } = await (await fetch('/api/drive/v1/items/' + itemId)).json();
            return (await fileBlob(item)).text();
        }, file.id);
        assert.equal(bobText, updated);
        await bob.close();
        await page.evaluate(async linkId => {
            const { del } = await import('/drive/js/api.js');
            await del('/links/' + linkId);
        }, link.id);
        assert.equal((await visitor.request.get(publicContent)).status(), 404);
        assert.deepEqual(identityRequests, [], 'regular upload, preview, and sharing require no account identity request');
        await visitor.close();

        // Settings and the appearance studio
        await page.goto(h.origin + '/drive/#/settings/appearance');
        await page.waitForSelector('.drive-settings-content .drive-settings-group');
        await page.click('#customizeButton');
        await page.waitForSelector('.drive-studio .mu-slider');
        await page.keyboard.press('Escape');

        // Layout: no horizontal scrolling from phone to desktop, and the sidebar collapses on small screens
        for (const [width, height] of [[360, 740], [768, 1024], [1024, 768], [1440, 900]]) {
            await page.setViewportSize({ width, height });
            await page.goto(h.origin + '/drive/#/drive');
            await page.waitForSelector('.drive-scroller [data-id]');
            const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
            assert.ok(overflow <= 0, `no horizontal scroll at ${width}px (overflow ${overflow})`);
            if (width <= 900) {
                await page.waitForFunction(() => getComputedStyle(document.getElementById('driveSidebar')).visibility === 'hidden', null, { timeout: 3000 });
                await page.click('#navToggle');
                await page.waitForFunction(() => getComputedStyle(document.getElementById('driveSidebar')).visibility === 'visible', null, { timeout: 3000 });
                await page.keyboard.press('Escape');
                await page.waitForFunction(() => getComputedStyle(document.getElementById('driveSidebar')).visibility === 'hidden', null, { timeout: 3000 });
                assert.equal(await page.evaluate(() => document.activeElement.id), 'navToggle', 'focus returns to the menu button');
                await page.click('#navToggle');
                await page.click('#driveScrim', { position: { x: width - 12, y: height / 2 } });
                await page.waitForFunction(() => getComputedStyle(document.getElementById('driveSidebar')).visibility === 'hidden', null, { timeout: 3000 });
            }
        }

        // Accessibility and design rules on the main views
        await page.setViewportSize({ width: 1360, height: 900 });
        for (const route of ['#/home', '#/drive', '#/storage', '#/settings/general']) {
            await page.goto(h.origin + '/drive/' + route);
            await page.waitForTimeout(600);
            const report = await page.evaluate(() => {
                const visible = node => { const r = node.getBoundingClientRect(); const s = getComputedStyle(node); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
                const unnamed = [...document.querySelectorAll('button, [role=button], a[href], input:not([type=hidden]), [role=option], [role=menuitem]')].filter(visible)
                    .filter(node => !(node.getAttribute('aria-label') || node.textContent.trim() || node.getAttribute('aria-labelledby') || node.closest('label') || node.title)).map(node => node.outerHTML.slice(0, 120));
                const noAlt = [...document.querySelectorAll('img')].filter(img => !img.hasAttribute('alt')).length;
                const small = [], heavy = [], blur = [];
                for (const node of document.querySelectorAll('body *')) {
                    if (!visible(node) || node.closest('.mu-visually-hidden, iframe')) continue;
                    const style = getComputedStyle(node);
                    const hasText = [...node.childNodes].some(child => child.nodeType === 3 && child.textContent.trim());
                    if (hasText && !node.classList.contains('mu-icon') && parseFloat(style.fontSize) < 18) small.push(`${node.className || node.tagName} ${style.fontSize}`);
                    if (hasText && Number(style.fontWeight) > 400) heavy.push(`${node.className || node.tagName} ${style.fontWeight}`);
                    const backdrop = style.backdropFilter || style.webkitBackdropFilter || '';
                    const match = /blur\(([\d.]+)px\)/.exec(backdrop);
                    if (match && Number(match[1]) > 5) blur.push(`${node.className} ${backdrop}`);
                }
                return { unnamed, noAlt, small: [...new Set(small)].slice(0, 10), heavy: [...new Set(heavy)].slice(0, 10), blur: blur.slice(0, 5), lang: document.documentElement.lang, landmarks: !!document.querySelector('main') && !!document.querySelector('nav') };
            });
            assert.deepEqual(report.unnamed, [], `${route}: every control has a name`);
            assert.equal(report.noAlt, 0, `${route}: images have alt text`);
            assert.deepEqual(report.small, [], `${route}: text is at least 18px`);
            assert.deepEqual(report.heavy, [], `${route}: no bold text`);
            assert.deepEqual(report.blur, [], `${route}: backdrop blur is 5px or less`);
            assert.ok(report.landmarks && report.lang, `${route}: landmarks and language`);
        }
        assert.deepEqual(problems, [], 'no script errors');
    } finally {
        await browser.close();
        await h.close();
    }
});
module.exports = { harness };

test('Guest Drive keeps uploads on-device, enforces 2 GB, and switches to account storage', {
    skip: !modulePath || !chrome ? 'Set DRIVE_PLAYWRIGHT_MODULE (see the file header) to run browser checks' : false,
    timeout: 60_000,
}, async () => {
    const { chromium } = require(modulePath);
    const h = await harness();
    const browser = await chromium.launch({ executablePath: chrome, headless: true });
    try {
        const context = await browser.newContext({ serviceWorkers: 'block' });
        const page = await context.newPage();
        const requests = [];
        page.on('request', request => { if (request.url().includes('/api/drive/')) requests.push(request.url()); });
        await page.goto(h.origin + '/drive/#/drive');
        await page.locator('#driveGuest').waitFor();
        await page.getByText('0 bytes of 2 GB used', { exact: true }).waitFor();

        const chooser = page.waitForEvent('filechooser');
        await page.getByRole('button', { name: 'File upload' }).click();
        await (await chooser).setFiles({ name: 'guest.txt', mimeType: 'text/plain', buffer: Buffer.from('Local-only content from the guest file') });
        const file = page.locator('.drive-card:has-text("guest.txt")');
        await file.waitFor();
        const guestThumbnail = file.locator('.drive-card-media img');
        await guestThumbnail.waitFor();
        assert.ok(await guestThumbnail.evaluate(async image => { await image.decode(); return image.naturalWidth > 0; }));
        await file.getByRole('button', { name: 'More actions for guest.txt' }).click();
        await page.getByRole('menuitem', { name: 'Preview', exact: true }).waitFor();
        assert.equal(await page.getByRole('menuitem', { name: /^(Share|Manage access|Copy link)$/ }).count(), 0);
        await page.getByRole('menuitem', { name: 'Preview', exact: true }).click();
        await page.locator('.drive-preview .drive-code-line').waitFor();
        assert.match(await page.locator('.drive-preview').textContent(), /Local-only content/);
        assert.equal(await page.locator('.drive-preview').getByRole('button', { name: 'Share', exact: true }).count(), 0);
        await page.keyboard.press('Escape');

        await page.evaluate(async () => {
            const { upload } = await import('/drive/js/uploads.js');
            const oversized = new File(['fixture'], 'oversized.txt', { type: 'text/plain' });
            Object.defineProperty(oversized, 'size', { value: 2_000_000_001 });
            await upload([{ file: oversized }]);
        });
        const quotaToast = page.locator('.mu-toast').filter({ hasText: /Guest Drive can store up to 2 GB/ });
        await quotaToast.waitFor();
        for (const width of [1280, 360]) {
            await page.setViewportSize({ width, height: 740 });
            const aligned = await quotaToast.evaluate(node => {
                const bounds = selector => node.querySelector(selector).getBoundingClientRect();
                const icon = bounds('.mu-icon-circle');
                const text = bounds('.mu-toast-text');
                const action = bounds('.mu-toast-action');
                const close = bounds('.mu-icon-btn');
                return icon.right < text.left && text.right < close.left &&
                    icon.top < text.bottom && icon.bottom > text.top &&
                    close.top < text.bottom && close.bottom > text.top &&
                    action.top >= text.bottom && Math.abs(action.left - text.left) < 1 &&
                    node.scrollWidth <= node.clientWidth;
            });
            assert.equal(aligned, true, `quota toast alignment at ${width}px`);
        }
        await quotaToast.getByRole('button', { name: 'Close', exact: true }).click();
        await quotaToast.waitFor({ state: 'detached' });
        await page.setViewportSize({ width: 1280, height: 900 });
        assert.equal(await page.locator('.drive-card:has-text("oversized.txt")').count(), 0);
        const batch = await page.evaluate(async () => {
            const { get } = await import('/drive/js/api.js');
            const { saveFiles } = await import('/drive/js/guest.js');
            const { rootId } = await get('/bootstrap');
            const entries = ['first.txt', 'second.txt'].map(name => {
                const file = new File(['fixture'], name, { type: 'text/plain' });
                Object.defineProperty(file, 'size', { value: 1_100_000_000 });
                return { file, name, parentId: rootId };
            });
            try { await saveFiles(entries); }
            catch (error) { return { code: error.code, usage: await get('/usage') }; }
        });
        assert.equal(batch.code, 'guestQuota');
        assert.equal(batch.usage.used, Buffer.byteLength('Local-only content from the guest file'));

        await page.reload();
        await file.waitFor();
        await context.setOffline(true);
        await page.fill('#searchInput', 'Local-only content');
        await page.press('#searchInput', 'Enter');
        await file.waitFor();
        assert.equal(requests.length, 0, 'guest operations make zero Drive API network calls');
        await context.setOffline(false);

        const guestFolder = await page.evaluate(async () => {
            const { post } = await import('/drive/js/api.js');
            return (await post('/folders', { name: 'Guest folder' })).item.id;
        });
        await page.goto(h.origin + '/drive/#/folder/' + guestFolder);
        await page.locator('#viewHeading', { hasText: 'Guest folder' }).waitFor();
        await context.addCookies([{ name: 'drive_test_account', value: 'alice', url: h.origin }]);
        await page.evaluate(() => window.MunetiosAccount.refresh({ deliberate: true }));
        await page.locator('#driveGuest').waitFor({ state: 'hidden' });
        await page.waitForURL('**/drive/#/drive');
        await page.getByText('0 bytes of 50 GB used', { exact: true }).waitFor();
        assert.equal(await file.count(), 0, 'guest files stay outside the signed-in account');
        const cloudChooser = page.waitForEvent('filechooser');
        await page.getByRole('button', { name: 'File upload' }).click();
        await (await cloudChooser).setFiles({ name: 'account.txt', mimeType: 'text/plain', buffer: Buffer.from('Account file') });
        await page.locator('.drive-card:has-text("account.txt")').waitFor();
        assert.ok(requests.some(url => url.endsWith('/complete')));
        await context.clearCookies();
        await page.evaluate(() => window.MunetiosAccount.refresh({ deliberate: true }));
        await page.locator('#driveGuest').waitFor();
        await file.waitFor();
        assert.equal(await page.locator('.drive-card:has-text("account.txt")').count(), 0);
    } finally {
        await browser.close();
        await h.close();
    }
});

test('Drive New note shows the v4 spinner and keeps SupaNotes editor controls usable', {
    skip: !modulePath || !chrome ? 'Set DRIVE_PLAYWRIGHT_MODULE (see the file header) to run browser checks' : false,
    timeout: 60_000,
}, async () => {
    const { chromium } = require(modulePath);
    const h = await harness();
    const browser = await chromium.launch({ executablePath: chrome, headless: true });
    try {
        const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' });
        const page = await context.newPage();
        let releaseNotes;
        const loadNotes = new Promise(resolve => { releaseNotes = resolve; });
        await page.route('**/supanotes/', async route => { await loadNotes; await route.continue(); });
        await page.goto(h.origin + '/drive/');
        const newNote = page.getByRole('button', { name: 'New note', exact: true });
        await newNote.click();
        const layer = page.locator('.drive-supanotes-layer');
        await layer.locator('.spinner-container .google-spinner .spinner-circle').waitFor();
        releaseNotes();

        const note = page.frameLocator('.drive-supanotes-frame');
        const title = note.locator('#noteTitleInput');
        await title.waitFor();
        await layer.locator('.spinner-container').waitFor({ state: 'detached' });
        assert.equal(await title.evaluate(input => input === document.activeElement), true);
        const picker = note.locator('.mu-list-picker');
        await note.locator('#snTemplateBtn').click();
        await picker.locator('input').press('Escape');
        await picker.waitFor({ state: 'detached' });
        await note.locator('#snTemplateBtn').click();
        await picker.locator('[data-value="b:b-meeting"]').click();
        assert.ok(await title.inputValue());
        await note.locator('#snEditorColor').click();
        await picker.locator('[data-value="purple"]').click();
        assert.equal(await note.locator('.new-note_Modal-content').getAttribute('data-color'), 'purple');

        await page.setViewportSize({ width: 360, height: 740 });
        await note.locator('#snToolMore').click();
        const tools = note.locator('#snToolMenu');
        await tools.getByRole('menuitem', { name: /Find/ }).click();
        await note.locator('#snFindInput').waitFor();
        await title.fill('Note from Drive');
        await note.locator('#noteContent').fill('This note should appear in the Drive preview.');
        await note.locator('#newNoteButton').click();
        await layer.waitFor({ state: 'detached' });
        await page.getByText('Note saved in SupaNotes', { exact: true }).waitFor();
        assert.equal(await newNote.evaluate(button => button === document.activeElement), true);
        const notesPage = await context.newPage();
        await notesPage.goto(h.origin + '/supanotes/');
        await notesPage.getByText('Note from Drive', { exact: true }).waitFor();
        const savedNote = page.locator('.drive-home-tile:has-text("Note from Drive.html")').first();
        await savedNote.locator('.drive-home-open').click();
        const notePreview = page.frameLocator('.drive-preview-html iframe');
        await notePreview.getByRole('heading', { name: 'Note from Drive' }).waitFor();
        await notePreview.getByText('This note should appear in the Drive preview.').waitFor();
    } finally {
        await browser.close();
        await h.close();
    }
});

test('Drive previews stay synced when OmniWrite and Sheets reopen the linked editor', {
    skip: !modulePath || !chrome ? 'Set DRIVE_PLAYWRIGHT_MODULE (see the file header) to run browser checks' : false,
    timeout: 60_000,
}, async () => {
    const { chromium } = require(modulePath);
    const h = await harness();
    const browser = await chromium.launch({ executablePath: chrome, headless: true });
    try {
        const options = { viewport: { width: 1280, height: 900 }, serviceWorkers: 'block', locale: 'en-US' };
        const context = await browser.newContext(options);
        await context.addCookies([{ name: 'drive_test_account', value: 'alice', url: h.origin }]);
        const drive = await context.newPage();
        await drive.goto(h.origin + '/drive/');
        await drive.getByRole('button', { name: 'New spreadsheet', exact: true }).click();
        const create = drive.getByRole('dialog');
        await create.getByRole('textbox').fill('Preview update');
        await create.getByRole('button', { name: 'Create', exact: true }).click();
        const tile = drive.locator('.drive-home-tile:has-text("Preview update.msheet")').first();
        await tile.locator('.drive-home-open').click();
        await drive.locator('.drive-sheet-grid').waitFor();
        assert.match(await drive.locator('.drive-preview-title .mu-muted').textContent(), /\b(?:AM|PM)\b/);
        const previewStyle = await drive.locator('.drive-sheet-grid').evaluate(grid => {
            const style = getComputedStyle(grid);
            return { background: style.background, width: grid.offsetWidth };
        });
        assert.ok(previewStyle.width > 1150 && !previewStyle.background.startsWith('rgba(0, 0, 0, 0) none'), JSON.stringify(previewStyle));
        const id = await tile.getAttribute('data-home-id');
        const sheets = await context.newPage();
        await sheets.goto(h.origin + '/omniwrite/?drive=' + id, { waitUntil: 'domcontentloaded' });
        const save = sheets.locator('#shSavingStatus').filter({ hasText: /^Saved to Drive$/ });
        await save.waitFor();
        let completeSave, saveStarted;
        const allowSave = new Promise(resolve => { completeSave = resolve; });
        const startedSaving = new Promise(resolve => { saveStarted = resolve; });
        await sheets.route('**/api/drive/v1/uploads/*/complete', async route => {
            saveStarted();
            await allowSave;
            await route.continue();
        }, { times: 1 });
        const formula = sheets.locator('#sheetsFormulaInput');
        await formula.fill('Edit from Sheets');
        await formula.press('Enter');
        await startedSaving;
        try {
            assert.equal(await sheets.locator('#shSavingStatusIcon').textContent(), 'sync');
            assert.notEqual(await sheets.locator('#shSavingStatus').textContent(), 'Saved to Drive');
        } finally { completeSave(); }
        await drive.getByRole('cell', { name: 'Edit from Sheets' }).waitFor();
        await sheets.locator('#shSavingStatus').filter({ hasText: /^Saved to Drive$/ }).waitFor();
        assert.equal((await drive.request.get(h.origin + '/api/drive/v1/items/' + id + '/versions').then(response => response.json())).versions.length, 2);
        await sheets.setViewportSize({ width: 390, height: 740 });
        await sheets.locator('#shDriveSavingStatusMobile').filter({ hasText: /^Saved to Drive$/ }).waitFor();
        const sheetRoute = new URL(sheets.url()).hash;
        await sheets.reload({ waitUntil: 'domcontentloaded' });
        await sheets.locator('#shDriveSavingStatusMobile').filter({ hasText: /^Saved to Drive$/ }).waitFor();
        assert.equal(new URL(sheets.url()).hash, sheetRoute);
        await formula.fill('Edit after reloading Sheets');
        await formula.press('Enter');
        await drive.getByRole('cell', { name: 'Edit after reloading Sheets' }).waitFor();
        await sheets.goto(h.origin + '/omniwrite/?drive=' + id, { waitUntil: 'domcontentloaded' });
        await sheets.locator('#shDriveSavingStatusMobile').filter({ hasText: /^Saved to Drive$/ }).waitFor();
        assert.equal(new URL(sheets.url()).hash, sheetRoute, 'Drive opens the same local workbook');
        await drive.keyboard.press('Escape');
        await drive.getByRole('button', { name: 'New document', exact: true }).click();
        await create.getByRole('textbox').fill('Document preview update');
        await create.getByRole('button', { name: 'Create', exact: true }).click();
        const documentTile = drive.locator('.drive-home-tile:has-text("Document preview update.mwrite")').first();
        await documentTile.locator('.drive-home-open').click();
        const documentPreview = drive.frameLocator('.drive-preview-native-doc');
        await documentPreview.locator('.document-content').waitFor();
        const documentId = await documentTile.getAttribute('data-home-id');
        const writer = await context.newPage();
        await writer.goto(h.origin + '/omniwrite/?drive=' + documentId, { waitUntil: 'domcontentloaded' });
        await writer.locator('#savingStatus').filter({ hasText: /^Saved to Drive$/ }).waitFor();
        const documentVersions = async () => (await drive.request.get(h.origin + '/api/drive/v1/items/' + documentId + '/versions').then(response => response.json())).versions;
        const initialDocumentVersion = (await documentVersions())[0].id;
        await writer.locator('.document-page-editor[contenteditable="true"]').first().fill('Edit from OmniWrite');
        await documentPreview.getByText('Edit from OmniWrite', { exact: true }).waitFor();
        await writer.locator('#savingStatus').filter({ hasText: /^Saved to Drive$/ }).waitFor();
        await writer.setViewportSize({ width: 390, height: 740 });
        await writer.locator('#driveSavingStatusMobile').filter({ hasText: /^Saved to Drive$/ }).waitFor();
        assert.notEqual((await documentVersions())[0].id, initialDocumentVersion);
        const documentRoute = new URL(writer.url()).hash;
        await writer.close();
        const reopened = await context.newPage();
        await reopened.goto(h.origin + '/omniwrite/' + documentRoute, { waitUntil: 'domcontentloaded' });
        await reopened.locator('#savingStatus').filter({ hasText: /^Saved to Drive$/ }).waitFor();
        await reopened.locator('.document-page-editor[contenteditable="true"]').first().fill('Edit after reopening OmniWrite');
        await documentPreview.getByText('Edit after reopening OmniWrite', { exact: true }).waitFor();

        const uploadContext = await browser.newContext(options);
        await uploadContext.addCookies([{ name: 'drive_test_account', value: 'alice', url: h.origin }]);
        const upload = await uploadContext.newPage();
        await upload.goto(h.origin + '/drive/');
        const chooser = upload.waitForEvent('filechooser');
        await upload.getByRole('button', { name: 'File upload', exact: true }).click();
        await (await chooser).setFiles({ name: 'Account upload.txt', mimeType: 'text/plain', buffer: Buffer.from('Encrypted without unlocking') });
        await upload.locator('.drive-home-tile:has-text("Account upload.txt")').first().waitFor();
        await drive.keyboard.press('Escape');
        await drive.reload();
        await drive.locator('.drive-home-tile:has-text("Account upload.txt")').first().locator('.drive-home-open').click();
        await drive.getByText('Encrypted without unlocking', { exact: true }).waitFor();
    } finally {
        await browser.close();
        await h.close();
    }
});

test('OmniWrite and Sheets create and update Drive files while signed in without opening Drive first', {
    skip: !modulePath || !chrome ? 'Set DRIVE_PLAYWRIGHT_MODULE (see the file header) to run browser checks' : false,
    timeout: 75_000,
}, async () => {
    const { chromium } = require(modulePath);
    const h = await harness();
    const browser = await chromium.launch({ executablePath: chrome, headless: true });
    try {
        const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block', locale: 'en-US' });
        await context.addCookies([{ name: 'drive_test_account', value: 'alice', url: h.origin }]);
        const page = await context.newPage();
        await page.goto(h.origin + '/omniwrite/', { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => window.MunetiosAccount?.state?.account?.id === '101' && window.OmniImportFile);
        const docId = await page.evaluate(async () => {
            await window.OmniDriveDocumentsReady;
            const data = window.OmniNativeFiles.encode('mwrite', { title: 'Direct OmniWrite', content: '<p>Direct OmniWrite text</p>' });
            return (await window.OmniImportFile(new File([data], 'Direct OmniWrite.mwrite', { type: data.type }))).id;
        });
        const status = page.locator('#savingStatus').filter({ hasText: /^Saved to Drive$/ });
        await status.waitFor();
        const itemFor = async (type, id) => {
            const response = await page.request.get(h.origin + '/api/drive/v1/editor-files/' + type + '/' + id);
            assert.equal(response.status(), 200);
            return (await response.json()).item;
        };
        const content = async id => (await page.request.get(h.origin + '/api/drive/v1/items/' + id + '/content')).json();
        const document = await itemFor('document', docId);
        assert.equal(document.name, 'Direct OmniWrite.mwrite');
        assert.match((await content(document.id)).data.content, /Direct OmniWrite text/);
        await page.reload({ waitUntil: 'domcontentloaded' });
        await status.waitFor();
        await page.locator('.document-page-editor[contenteditable="true"]').first().fill('Direct document edit');
        await status.waitFor({ state: 'hidden' });
        await status.waitFor();
        assert.equal((await itemFor('document', docId)).id, document.id);
        assert.match((await content(document.id)).data.content, /Direct document edit/);

        const driveOrigin = h.origin.replace("127.0.0.1", "localhost");
        await context.addCookies([{ name: 'drive_test_account', value: 'alice', url: driveOrigin }]);
        const drive = await context.newPage();
        await drive.goto(driveOrigin + '/drive/');
        await drive.getByRole('button', { name: 'New spreadsheet', exact: true }).waitFor();
        await page.bringToFront();
        const sheetId = await page.evaluate(async () => {
            await window.OmniSheets.ready;
            return window.OmniSheets.create().id;
        });
        const sheetStatus = page.locator('#shSavingStatus').filter({ hasText: /^Saved to Drive$/ });
        await sheetStatus.waitFor();
        const sheet = await itemFor('sheet', sheetId);
        const formula = page.locator('#sheetsFormulaInput');
        await formula.fill('Direct cell edit');
        await formula.press('Enter');
        await sheetStatus.waitFor({ state: 'hidden' });
        await sheetStatus.waitFor();
        assert.equal((await itemFor('sheet', sheetId)).id, sheet.id);
        assert.match(JSON.stringify((await content(sheet.id)).data.sheets[0].cells), /Direct cell edit/);
        const homeResponse = drive.waitForResponse(response => response.url().endsWith('/api/drive/v1/home'));
        await drive.bringToFront();
        // Headless tabs can both report visible, so exercise the window focus event explicitly.
        await drive.evaluate(() => window.dispatchEvent(new Event('focus')));
        const home = await (await homeResponse).json();
        assert.ok(home.recentModified.some(item => item.id === sheet.id));
        const savedSheet = drive.locator(`[data-home-id="${sheet.id}"] .drive-home-open`).first();
        await savedSheet.click();
        await drive.getByRole('cell', { name: 'Direct cell edit' }).waitFor();
    } finally {
        await browser.close();
        await h.close();
    }
});

test('OmniWrite picker offers sync unlock and can import Drive copies without the sync key', {
    skip: !modulePath || !chrome ? 'Set DRIVE_PLAYWRIGHT_MODULE (see the file header) to run browser checks' : false,
    timeout: 45_000,
}, async () => {
    const { chromium } = require(modulePath);
    const h = await harness();
    const browser = await chromium.launch({ executablePath: chrome, headless: true });
    try {
        const context = await browser.newContext({ serviceWorkers: 'block', locale: 'en-US' });
        await context.addCookies([{ name: 'drive_test_account', value: 'alice', url: h.origin }]);
        const page = await context.newPage();
        await page.goto(h.origin + '/drive/');
        const open = page.getByRole('button', { name: 'Import from OmniWrite' });
        const dialog = page.getByRole('dialog');
        await open.click();
        await dialog.getByRole('button', { name: 'Turn on sync' }).waitFor();
        await dialog.getByRole('button', { name: 'Cancel' }).click();
        for (const [type, name] of [['document', 'Drive copy document'], ['spreadsheet', 'Drive copy spreadsheet']]) {
            const created = await page.request.post(h.origin + '/api/drive/v1/documents', { data: { type, name }, headers: { origin: h.origin } });
            assert.equal(created.status(), 201);
        }
        await page.evaluate(async () => {
            const { pickOmniWrite } = await import('/drive/js/omniwrite.js');
            window.importedCopies = pickOmniWrite();
        });
        await dialog.getByRole('checkbox', { name: 'Select Drive copy document.mwrite' }).check();
        await dialog.getByRole('checkbox', { name: 'Select Drive copy spreadsheet.msheet' }).check();
        await dialog.getByRole('button', { name: 'Import selected' }).click();
        await dialog.waitFor({ state: 'hidden' });
        const contents = await page.evaluate(async () => {
            const files = await window.importedCopies;
            return Promise.all(files.map(async file => JSON.parse(await file.text()).format));
        });
        assert.deepEqual(contents, ['mwrite', 'msheet']);
    } finally {
        await browser.close();
        await h.close();
    }
});

test('Drive imports the Photos and OmniWrite libraries and exposes file controls in both layouts', {
    skip: !modulePath || !chrome ? 'Set DRIVE_PLAYWRIGHT_MODULE (see the file header) to run browser checks' : false,
    timeout: 60_000,
}, async () => {
    const { chromium } = require(modulePath);
    const h = await harness();
    const browser = await chromium.launch({ executablePath: chrome, headless: true });
    try {
        const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' });
        await context.addCookies([{ name: 'drive_test_account', value: 'alice', url: h.origin }]);
        const page = await context.newPage();
        const thumbnail = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRuoAAAAASUVORK5CYII=';
        const photoBytes = Buffer.from(thumbnail.split(',')[1], 'base64');
        const key = randomBytes(32);
        const cloudKey = randomBytes(32);
        const cloudIv = Buffer.alloc(12);
        const cloudRef = { blobId: 'cloud-photo', key: cloudKey.toString('base64'), iv: cloudIv.toString('base64'), plainSize: photoBytes.length, chunkCount: 1 };
        const mediaId = 'a'.repeat(32);
        const mediaBytes = thumbnail.split(',')[1];
        const { createCipheriv } = require('node:crypto');
        const encrypt = (secret, iv, aad, body) => {
            const cipher = createCipheriv('aes-256-gcm', secret, iv);
            cipher.setAAD(Buffer.from(aad));
            return Buffer.concat([cipher.update(body), cipher.final(), cipher.getAuthTag()]);
        };
        const fixtures = [
            ['munetios-photos:item:cloud', { name: 'Cloud photo.png', type: 'image/png', thumb: thumbnail, cloud: cloudRef }],
            ['omniwrite:doc:cloud', { id: 'cloud', title: 'Cloud document', headerHtml: '<p>Quarterly report</p>',
                footerHtml: '<p>Report footer</p>', headersFootersEnabled: true, watermarkText: 'Draft',
                content: `<section class="omniwrite-page" data-page-index="1"><p>From the encrypted library</p><img data-omniwrite-image-sync-id="${mediaId}" alt="Embedded photo"></section><section class="omniwrite-page" data-page-index="2"><h2>Second page</h2></section>` }],
            ['omniwrite-sheets:book:cloud-sheet', { id: 'cloud-sheet', title: 'Cloud spreadsheet', activeSheet: 'sheet1',
                sheets: [{ id: 'sheet1', name: 'Sheet 1', rows: 100, cols: 26, cells: {} }] }],
            [`omniwrite-media:image:${mediaId}:0`, { kind: 'image', syncId: mediaId, index: 0, total: 1,
                size: Buffer.from(mediaBytes, 'base64').length, type: 'image/png', bytes: mediaBytes }],
        ].map(([keyName, data], index) => {
            if (keyName === 'omniwrite:doc:cloud') {
                return { key: keyName, version: String(index + 1), atRest: true, data, updatedAt: 0 };
            }
            const iv = randomBytes(12);
            return { key: keyName, version: String(index + 1), iv: iv.toString('hex'),
                ciphertext: encrypt(key, iv, '101|' + keyName, JSON.stringify({ d: data })).toString('base64') };
        });
        fixtures.unshift({ key: 'omniwrite:doc:unreadable', version: '1', iv: '0'.repeat(24), ciphertext: 'AAAA' });
        await page.route('**/api/auth/sync/items?*', route => {
            const params = new URL(route.request().url()).searchParams;
            const items = fixtures.filter(item => item.key.startsWith(params.get('prefix')));
            if (items.some(item => item.atRest) && params.get('format') !== 'omni-v1') return route.fulfill({ status: 409 });
            return route.fulfill({ json: { items } });
        });
        await page.route('**/blobs/cloud-photo/chunks/0', route => route.fulfill({
            contentType: 'application/octet-stream',
            body: encrypt(cloudKey, Buffer.alloc(12), 'cloud-photo:0:1', photoBytes),
        }));
        await page.goto(h.origin + '/drive/');
        await page.getByRole('button', { name: 'Import from OmniWrite' }).waitFor();
        await page.evaluate(async ({ bytes, thumbnail }) => {
            const save = (name, stores, entries) => new Promise((resolve, reject) => {
                const open = indexedDB.open(name);
                open.onupgradeneeded = () => {
                    for (const [store, keyPath] of Object.entries(stores)) open.result.createObjectStore(store, { keyPath });
                };
                open.onerror = () => reject(open.error);
                open.onsuccess = () => {
                    const db = open.result;
                    const transaction = db.transaction(Object.keys(stores), 'readwrite');
                    for (const [store, records] of Object.entries(entries)) for (const record of records) transaction.objectStore(store).put(record);
                    transaction.oncomplete = () => { db.close(); resolve(); };
                    transaction.onerror = () => { db.close(); reject(transaction.error); };
                };
            });
            const raw = new Uint8Array(bytes);
            const key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
            const iv = crypto.getRandomValues(new Uint8Array(12));
            const enc = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify({
                id: 'local-sheet', title: 'Local spreadsheet', activeSheet: 'sheet2', sheets: [
                    { id: 'sheet1', name: 'Sheet 1', rows: 100, cols: 26, cells: { '0:0': { v: 'hello' } } },
                    { id: 'sheet2', name: 'Budget', rows: 1000, cols: 26, colWidths: { 0: 200 },
                        cells: { '0:0': { v: '=SUM(8,12)' }, '24:0': { v: 'Later row' } } },
                    { id: 'empty', name: 'Blank', rows: 100, cols: 26, cells: {} },
                ],
            })));
            await Promise.all([
                save('munetios-account', { keys: 'accountId' }, { keys: [{ accountId: '101', key, passwordProtected: true }] }),
                save('munetios_photos', { photos: 'id' }, { photos: [
                    { id: 1, name: 'Local photo.png', type: 'image/png', thumb: thumbnail, data: Uint8Array.from(atob(thumbnail.split(',')[1]), character => character.charCodeAt(0)) },
                    { id: 2, name: 'Locked photo.png', type: 'image/png', locked: true },
                ] }),
                save('omniwrite-sheets', { keys: 'name', books: 'id' }, { keys: [{ name: 'main', key: raw }], books: [{ id: 'local-sheet', iv, data: enc }] }),
            ]);
        }, { bytes: [...key], thumbnail });
        await page.reload();
        const dialog = page.getByRole('dialog');
        await page.getByRole('button', { name: 'Import from Munetios Photos' }).click();
        await dialog.getByRole('checkbox', { name: 'Select Cloud photo.png' }).waitFor();
        assert.equal(await dialog.locator('.drive-source-preview img').count(), 2);
        assert.equal(await dialog.getByRole('checkbox', { name: /Locked photo/ }).count(), 0);
        await dialog.getByRole('radio', { name: 'List', exact: true }).click();
        await dialog.getByRole('checkbox', { name: 'Select Local photo.png' }).check();
        await dialog.getByRole('checkbox', { name: 'Select Cloud photo.png' }).check();
        await dialog.getByRole('button', { name: 'Import selected' }).click();
        await page.waitForSelector('.drive-home-tile:has-text("Local photo.png")');
        await page.waitForSelector('.drive-home-tile:has-text("Cloud photo.png")');

        await page.getByRole('button', { name: 'Import from OmniWrite' }).click();
        await dialog.getByRole('checkbox', { name: 'Select Cloud document' }).check();
        await dialog.getByRole('checkbox', { name: 'Select Cloud spreadsheet' }).waitFor();
        await dialog.getByRole('checkbox', { name: 'Select Local spreadsheet' }).check();
        await dialog.getByRole('button', { name: 'Import selected' }).click();
        const sheet = page.locator('.drive-home-tile:has-text("Local spreadsheet.msheet")').first();
        await sheet.waitFor();
        await page.waitForSelector('.drive-home-tile:has-text("Cloud document.mwrite")');
        for (const name of ['Local spreadsheet.msheet', 'Cloud document.mwrite', 'Local photo.png', 'Cloud photo.png']) {
            const card = page.locator('.drive-home-tile').filter({ hasText: name }).first();
            await card.scrollIntoViewIfNeeded();
            const thumbnail = card.locator('.drive-home-thumb img');
            await thumbnail.waitFor();
            assert.ok(await thumbnail.evaluate(async image => { await image.decode(); return image.naturalWidth > 0; }), name);
        }
        await sheet.locator('.drive-home-open').click();
        const spreadsheet = page.locator('.drive-preview .drive-sheets');
        const budget = spreadsheet.getByRole('table', { name: 'Budget' });
        await budget.getByRole('cell', { name: '20', exact: true }).waitFor();
        assert.equal(await spreadsheet.getByRole('tab', { name: 'Budget' }).getAttribute('aria-selected'), 'true');
        const gridBounds = await budget.boundingBox();
        assert.ok(gridBounds.width > 850 && gridBounds.height > 500);
        assert.equal(await budget.getByRole('columnheader', { name: 'A', exact: true }).evaluate(node => getComputedStyle(node).width), '200px');
        await budget.evaluate(node => { node.scrollTop = 24 * 36; });
        await budget.getByRole('cell', { name: 'Later row' }).waitFor();
        await spreadsheet.getByRole('tab', { name: 'Budget' }).focus();
        await page.keyboard.press('ArrowRight');
        const blank = spreadsheet.getByRole('table', { name: 'Blank' });
        await blank.getByRole('columnheader', { name: 'C', exact: true }).waitFor();
        assert.equal(await blank.getAttribute('aria-rowcount'), '101');
        await page.setViewportSize({ width: 360, height: 740 });
        assert.ok((await blank.boundingBox()).width < 360);
        await page.locator('.drive-preview').getByRole('button', { name: 'File information', exact: true }).click();
        await page.setViewportSize({ width: 320, height: 740 });
        const details = page.locator('#detailsPane');
        const detailsTabs = details.getByRole('tablist');
        const detailsTab = detailsTabs.getByRole('tab', { name: 'Details' });
        const comments = detailsTabs.getByRole('tab', { name: 'Comments' });
        await detailsTab.waitFor();
        assert.equal(await details.getByRole('heading', { name: 'Local spreadsheet.msheet' }).evaluate(heading =>
            getComputedStyle(heading).whiteSpace === 'normal' && heading.scrollWidth <= heading.clientWidth), true);
        assert.equal(await detailsTabs.getByRole('tab').evaluateAll(tabs =>
            tabs.length === 4 && tabs.every(tab => tab.offsetTop === tabs[0].offsetTop)), true);
        assert.ok(await detailsTabs.evaluate(strip => strip.scrollWidth > strip.clientWidth));
        await detailsTab.press('End');
        assert.equal(await comments.getAttribute('aria-selected'), 'true');
        assert.equal(await comments.evaluate(tab => {
            const bounds = tab.getBoundingClientRect();
            const strip = tab.parentElement.getBoundingClientRect();
            return document.activeElement === tab && bounds.left >= strip.left - 1 && bounds.right <= strip.right + 1;
        }), true);
        await comments.press('Home');
        assert.equal(await detailsTab.getAttribute('aria-selected'), 'true');
        await page.setViewportSize({ width: 1280, height: 900 });
        const desktopTabs = await detailsTabs.evaluate(strip => ({
            available: strip.clientWidth,
            content: strip.scrollWidth,
        }));
        assert.ok(desktopTabs.content <= desktopTabs.available, JSON.stringify(desktopTabs));
        await details.getByRole('button', { name: 'Close details', exact: true }).click();
        await page.setViewportSize({ width: 360, height: 740 });
        await page.locator('#driveSidebar').waitFor({ state: 'hidden' }); // it fades out after the resize
        const doc = page.locator('.drive-home-tile:has-text("Cloud document.mwrite")').first();
        await doc.locator('.drive-home-open').click();
        const frame = page.locator('.drive-preview-native-doc');
        await frame.waitFor();
        const mobileWidth = (await frame.boundingBox()).width;
        assert.ok(mobileWidth > 300 && mobileWidth < 360);
        await page.setViewportSize({ width: 1280, height: 900 });
        const paperBounds = await frame.boundingBox();
        assert.ok(paperBounds.width > 850 && paperBounds.height > 500);
        const paper = page.frameLocator('.drive-preview-native-doc');
        await paper.getByRole('heading', { name: 'Second page' }).waitFor();
        assert.equal(await paper.locator('.document-page').count(), 2);
        assert.equal(await paper.getByText('Quarterly report', { exact: true }).count(), 2);
        assert.equal(await paper.getByText('Report footer', { exact: true }).count(), 2);
        assert.equal(await paper.getByRole('img', { name: 'Embedded photo' }).evaluate(async image => {
            await image.decode();
            return image.naturalWidth > 0;
        }), true);
        await page.locator('.drive-preview').getByRole('button', { name: 'Close', exact: true }).click();
        assert.ok(await sheet.locator('.drive-home-thumb').evaluate(node => node.clientWidth > 150 && node.clientHeight > 100));
        assert.ok(await sheet.locator('.drive-home-name').evaluate(node => node.clientWidth > 120));
        await page.getByRole('radio', { name: 'List', exact: true }).click();
        assert.ok(await sheet.locator('.drive-home-thumb').evaluate(node => node.clientWidth === 44));
        await sheet.getByRole('checkbox').check();
        assert.equal(await page.locator('.drive-home-tile.is-selected:has-text("Local spreadsheet.msheet")').count(), 2);
        await sheet.getByRole('button', { name: /More actions/ }).click();
        await page.getByRole('menuitem', { name: 'Preview' }).waitFor();
        await page.keyboard.press('Escape');
        await page.click('a[data-nav="myDrive"]');
        const row = page.locator('.drive-row:has-text("Local spreadsheet.msheet")');
        await row.getByRole('checkbox').check();
        assert.equal(await row.getByRole('checkbox').isChecked(), true);
        assert.equal(await row.getByRole('button', { name: /More actions/ }).isVisible(), true);
        await page.getByRole('radio', { name: 'Grid', exact: true }).click();
        await page.locator('.drive-card:has-text("Local spreadsheet.msheet")').getByRole('checkbox').waitFor();
        const contents = await page.evaluate(async () => {
            const { fileBlob } = await import('/drive/js/preview.js');
            const response = await fetch('/api/drive/v1/search?limit=20');
            const { items } = await response.json();
            const entries = await Promise.all(items.map(async item => {
                const blob = await fileBlob(item);
                return [item.name, item.ext === 'png' ? [...new Uint8Array(await blob.arrayBuffer())] : JSON.parse(await blob.text())];
            }));
            return Object.fromEntries(entries);
        });
        assert.deepEqual(contents['Local photo.png'], [...photoBytes]);
        assert.deepEqual(contents['Cloud photo.png'], [...photoBytes]);
        assert.equal(contents['Local spreadsheet.msheet'].data.sheets[0].cells['0:0'].v, 'hello');
        assert.match(contents['Cloud document.mwrite'].data.content, /From the encrypted library/);
        assert.ok(contents['Cloud document.mwrite'].data.content.includes(thumbnail));
        const { createZipWriter } = require('./zip');
        const officeFile = async (name, parts) => {
            const chunks = [], zip = createZipWriter(chunk => { chunks.push(chunk); });
            for (const [path, xml] of Object.entries(parts)) {
                const bytes = Buffer.from(xml);
                await zip.addFile(path, bytes.length, Date.now(), [bytes]);
            }
            await zip.finish();
            return { name, mimeType: 'application/octet-stream', buffer: Buffer.concat(chunks) };
        };
        const exports = await Promise.all([
            officeFile('Office sheet.xlsx', {
                'xl/workbook.xml': '<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Export" r:id="rId1"/></sheets></workbook>',
                'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
                'xl/worksheets/sheet1.xml': '<worksheet><sheetData><row><c r="A1"><f>SUM(1,2)</f><v>3</v></c><c r="B1" t="inlineStr"><is><t>Office cell</t></is></c></row></sheetData><mergeCells><mergeCell ref="B1:C1"/></mergeCells></worksheet>',
            }),
            officeFile('Office document.docx', {
                'word/document.xml': '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Line one</w:t><w:br/></w:r><w:r><w:t>Line two</w:t></w:r></w:p></w:body></w:document>',
            }),
        ]);
        await page.click('#newButton');
        const officeChooser = page.waitForEvent('filechooser');
        await page.getByRole('menuitem', { name: 'File upload', exact: true }).click();
        await (await officeChooser).setFiles(exports);
        await page.locator('.drive-card:has-text("Office document.docx")').waitFor();
        await page.locator('.mu-upload-tray [data-tray="close"]').click();
        await page.locator('.drive-card:has-text("Office sheet.xlsx")').dblclick();
        await page.locator('.drive-preview').getByRole('cell', { name: '3', exact: true }).waitFor();
        assert.equal(await page.locator('.drive-preview').getByRole('cell', { name: 'Office cell' }).getAttribute('aria-colspan'), '2');
        await page.keyboard.press('Escape');
        await page.locator('.drive-card:has-text("Office document.docx")').dblclick();
        const officeParagraph = page.locator('.drive-preview .drive-document p');
        await officeParagraph.waitFor();
        assert.equal(await officeParagraph.textContent(), 'Line one\nLine two');
        await page.keyboard.press('Escape');
        await page.setViewportSize({ width: 360, height: 740 });
        await page.goto(h.origin + '/drive/#/home');
        await sheet.waitFor();
        const dimensions = await sheet.evaluate(node => ({
            card: node.getBoundingClientRect().right,
            row: node.parentElement.getBoundingClientRect().right,
            menu: node.querySelector('.drive-more').getBoundingClientRect().right,
        }));
        assert.ok(dimensions.menu <= dimensions.card && dimensions.card <= dimensions.row);
        const linkedId = await sheet.getAttribute('data-home-id');
        await page.waitForFunction(id => window.MunetiosDriveEditorLinks.list('101')['local-sheet']?.driveId === id, linkedId);
        await sheet.locator('.drive-home-open').click();
        const original = await context.newPage();
        await original.goto(h.origin + '/omniwrite/#/sheet/local-sheet', { waitUntil: 'domcontentloaded' });
        await original.locator('#shSavingStatus').filter({ hasText: /^Saved to Drive$/ }).waitFor();
        const formula = original.locator('#sheetsFormulaInput');
        await formula.fill('Edit in the imported source workbook');
        await formula.press('Enter');
        await page.getByRole('cell', { name: 'Edit in the imported source workbook' }).waitFor();
    } finally {
        await browser.close();
        await h.close();
    }
});

test('Drive previews isolated HTML scripts and the controls supported by an uploaded font', {
    skip: !modulePath || !chrome ? 'Set DRIVE_PLAYWRIGHT_MODULE (see the file header) to run browser checks' : false,
    timeout: 60000,
}, async () => {
    const { chromium } = require(modulePath);
    const h = await harness();
    const browser = await chromium.launch({ executablePath: chrome, headless: true });
    try {
        const page = await browser.newPage();
        const outbound = [];
        page.on('request', request => {
            if (new URL(request.url()).pathname.startsWith('/preview-network-check')) outbound.push(request.url());
        });
        await page.goto(h.origin + '/drive/#/drive');
        await page.locator('#driveGuest').waitFor();
        const html = [
            '<meta http-equiv="refresh" content="0; url=/preview-network-check/refresh">',
            '<iframe src="/preview-network-check/frame"></iframe>',
            '<a href="/preview-network-check/link">External link</a>',
            '<p id="status">Starting</p><button id="run">Update</button>',
            '<script src="/preview-network-check/script"></script>',
            '<script>',
            'const status = document.getElementById("status");',
            'status.textContent = typeof fetch === "undefined" ? "Ready offline" : "Fetch exposed";',
            'document.getElementById("run").addEventListener("click", () => {',
            '  status.textContent = "Updated";',
            '  status.insertAdjacentHTML("afterend", \'<iframe src="/preview-network-check/dynamic"></iframe>\');',
            '});',
            '</script>',
            '<script>import(' + JSON.stringify(h.origin + '/preview-network-check/module.js') + ').catch(() => {});</script>',
            '<script>try { document.defaultView.Function(' + JSON.stringify('return import("' + h.origin + '/preview-network-check/eval.js")') + ')(); } catch {}</script>',
        ].join('\n');
        const uploads = page.waitForEvent('filechooser');
        await page.getByRole('button', { name: 'File upload' }).click();
        await (await uploads).setFiles([
            { name: 'interactive.html', mimeType: 'text/html', buffer: Buffer.from(html) },
            { name: 'munetios-ui-v4-font.ttf', mimeType: 'font/ttf', buffer: fs.readFileSync(path.join(root, 'fonts/google-sans-flex/munetios-ui-v4-font.ttf')) },
        ]);
        async function open(name) {
            const file = page.locator('.drive-card').filter({ hasText: name });
            await file.getByRole('button', { name: 'More actions for ' + name }).click();
            await page.getByRole('menuitem', { name: 'Preview', exact: true }).click();
        }
        await open('interactive.html');
        const preview = page.locator('.drive-preview');
        await preview.locator('.drive-code-line').first().waitFor();
        await preview.getByRole('radio', { name: 'Rendered', exact: true }).click();
        const frame = preview.frameLocator('iframe');
        await frame.getByText('Ready offline', { exact: true }).waitFor({ timeout: 12000 });
        assert.equal(await frame.locator('body').evaluate(() => self.origin), 'null');
        assert.equal(await frame.locator('iframe, meta[http-equiv="refresh"]').count(), 0);
        assert.equal(await frame.getByText('External link').getAttribute('href'), null);
        await frame.getByRole('button', { name: 'Update', exact: true }).click();
        await frame.getByText('Updated', { exact: true }).waitFor();
        assert.equal(await frame.locator('iframe').count(), 0);
        assert.deepEqual(outbound, []);
        await preview.getByRole('button', { name: 'Close preview', exact: true }).click();

        await open('munetios-ui-v4-font.ttf');
        const sample = preview.getByRole('textbox', { name: 'Preview text' });
        await sample.waitFor();
        const weight = preview.getByRole('slider', { name: /\(wght\)/ });
        assert.ok(await weight.count());
        await weight.fill('650');
        assert.match(await sample.evaluate(node => node.style.fontVariationSettings), /"wght" 650/);
        await preview.getByRole('checkbox', { name: 'SS02', exact: true }).click({ force: true });
        assert.match(await sample.evaluate(node => node.style.fontFeatureSettings), /"ss02"/);
        assert.equal(await preview.getByRole('checkbox', { name: 'SS01', exact: true }).count(), 0);
        assert.match(await sample.evaluate(node => node.style.fontFamily), /^DrivePreviewFont/);
        await preview.getByRole('button', { name: 'Close preview', exact: true }).click();
        await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
        await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
        await page.context().setOffline(true);
        await open('interactive.html');
        await preview.getByRole('radio', { name: 'Rendered', exact: true }).click();
        await preview.frameLocator('iframe').getByText('Ready offline', { exact: true }).waitFor({ timeout: 10000 });

    } finally {
        await browser.close();
        await h.close();
    }
});

test('Drive plays video and audio with SuperVidPlayer controls, Meet recording captions, and caption style', {
    skip: !modulePath || !chrome ? 'Set DRIVE_PLAYWRIGHT_MODULE (see the file header) to run browser checks' : false,
    timeout: 120000,
}, async t => {
    const { execFileSync } = require('node:child_process');
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'drive-media-'));
    try {
        execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=25', '-f', 'lavfi', '-i', 'sine=frequency=440', '-t', '12', '-c:v', 'libvpx', '-b:v', '300k', '-c:a', 'libopus', path.join(work, 'clip.webm')]);
        execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=330', '-t', '8', '-c:a', 'libopus', path.join(work, 'tone.webm')]);
    } catch { t.skip('ffmpeg is needed to make test media'); fs.rmSync(work, { recursive: true, force: true }); return; }
    const { chromium } = require(modulePath);
    const h = await harness();
    const browser = await chromium.launch({ executablePath: chrome, headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });
    try {
        const context = await browser.newContext({ viewport: { width: 1360, height: 900 } });
        await context.addCookies([{ name: 'drive_test_account', value: 'alice', url: h.origin }]);
        const page = await context.newPage();
        const problems = [];
        page.on('pageerror', error => problems.push('pageerror: ' + error.message));
        await page.goto(h.origin + '/drive/#/drive');
        await page.locator('.drive-preview, #driveMain, main').first().waitFor();
        const parent = await h.store.getItem(await h.store.ensureAccount(accounts.alice.id));
        const save = async (name, mime, bytes) => {
            const upload = await h.store.createUpload(accounts.alice.id, { parent, name, mime, size: bytes.length, chunkSize: bytes.length });
            await h.store.putChunk(upload, 0, bytes);
            return (await h.store.completeUpload(accounts.alice.id, upload)).item;
        };
        const vtt = 'WEBVTT\n\n1\n00:00:00.000 --> 00:00:06.000\n<v Alice>Hello from the meeting\n\n2\n00:00:06.000 --> 00:00:11.000\n<v Bob>Second caption line\n';
        const recording = await save('Team sync.webm', 'video/webm', fs.readFileSync(path.join(work, 'clip.webm')));
        await save('Team sync.vtt', 'text/vtt', Buffer.from(vtt));
        const tone = await save('Tone.weba', 'audio/webm', fs.readFileSync(path.join(work, 'tone.webm')));
        await page.goto(h.origin + '/drive/#/file/' + recording.id);
        const player = page.locator('.drive-preview .svp-player');
        await player.waitFor();
        assert.equal(await page.locator('video[controls], audio[controls]').count(), 0, 'native controls stay off');
        const media = player.locator('video');
        const captionsButton = player.getByRole('button', { name: 'Turn off captions' });
        await captionsButton.waitFor({ timeout: 10000 });
        await player.getByRole('button', { name: 'Play', exact: true }).first().click();
        await page.waitForFunction(() => document.querySelector('.svp-player video').currentTime > 0.3, null, { timeout: 15000 });
        const layer = player.locator('.svp-cap-layer');
        await page.waitForFunction(() => /Alice: Hello from the meeting/.test(document.querySelector('.svp-cap-layer')?.textContent || ''), null, { timeout: 5000 });
        assert.equal(await layer.isVisible(), true);
        // Pause, seek, mute
        await player.focus();
        await page.keyboard.press('k');
        assert.equal(await media.evaluate(node => node.paused), true);
        const before = await media.evaluate(node => node.currentTime);
        await player.getByRole('button', { name: 'Forward 10 seconds' }).click();
        assert.ok(await media.evaluate(node => node.currentTime) >= Math.min(11.9, before + 9));
        await page.waitForFunction(() => /Bob: Second caption line/.test(document.querySelector('.svp-cap-layer')?.textContent || ''));
        await player.getByRole('button', { name: 'Mute', exact: true }).click();
        assert.equal(await media.evaluate(node => node.muted), true);
        await player.getByRole('button', { name: 'Unmute', exact: true }).click();
        // Seek bar click goes to the start
        const bar = player.getByRole('slider', { name: 'Seek' });
        const box = await bar.boundingBox();
        await page.mouse.click(box.x + 2, box.y + box.height / 2);
        assert.ok(await media.evaluate(node => node.currentTime) < 1);
        // Speed and loop from the settings menu
        await player.getByRole('button', { name: 'Player settings' }).click();
        const menu = player.getByRole('dialog', { name: 'Player settings' });
        await menu.getByRole('menuitem', { name: /Playback speed/ }).click();
        await menu.getByRole('menuitemradio', { name: '2×', exact: true }).click();
        assert.equal(await media.evaluate(node => node.playbackRate), 2);
        assert.equal(await player.locator('.svp-speed-badge').textContent(), '2×');
        await menu.getByRole('button', { name: 'Playback speed' }).click();
        await menu.getByRole('menuitemcheckbox', { name: 'Loop' }).click();
        assert.equal(await media.evaluate(node => node.loop), true);
        // Caption style: preview line, color, size, background, position, reset
        await menu.getByRole('menuitem', { name: /Caption style/ }).click();
        await menu.getByRole('menuitem', { name: /Text color/ }).click();
        await menu.getByRole('menuitemradio', { name: 'Yellow' }).click();
        assert.match(await layer.evaluate(node => node.style.getPropertyValue('--svp-cap-color')), /255,\s*255,\s*0/);
        await page.keyboard.press('Escape');
        await menu.getByRole('slider', { name: 'Text size' }).fill('150');
        assert.equal(await layer.evaluate(node => node.style.getPropertyValue('--svp-cap-scale')), '1.5');
        await menu.getByRole('menuitem', { name: /Position/ }).click();
        await menu.getByRole('menuitemradio', { name: 'Top' }).click();
        assert.equal(await layer.getAttribute('data-placement'), 'top');
        await menu.getByRole('button', { name: 'Position' }).click();
        await menu.getByRole('menuitem', { name: /Background/ }).click();
        await menu.getByRole('menuitemradio', { name: 'Liquid Glass' }).click();
        assert.match(await layer.evaluate(node => node.style.getPropertyValue('--svp-cap-backdrop')), /blur\(2px\)/);
        await menu.getByRole('button', { name: 'Background' }).click();
        assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('drive-caption-style')).color), '#FFFF00');
        await menu.getByRole('menuitem', { name: 'Reset caption style' }).click();
        assert.equal(await layer.getAttribute('data-placement'), 'bottom');
        await page.keyboard.press('Escape');
        await page.keyboard.press('Escape');
        assert.equal(await menu.isVisible(), false);
        // Captions off and on
        await captionsButton.click();
        await player.getByRole('button', { name: 'Turn on captions' }).waitFor();
        assert.equal(await layer.isVisible(), false);
        await page.keyboard.press('c');
        await captionsButton.waitFor();
        // Full screen
        await player.getByRole('button', { name: 'Full screen', exact: true }).click();
        await page.waitForFunction(() => document.fullscreenElement?.classList.contains('svp-player'));
        await player.getByRole('button', { name: 'Exit full screen' }).click();
        await page.waitForFunction(() => !document.fullscreenElement);
        await page.keyboard.press('Escape');
        await page.locator('.drive-preview').waitFor({ state: 'detached' });

        // Audio uses the same controls without video-only buttons
        await page.evaluate(async id => {
            const Preview = await import('/drive/js/preview.js');
            const { item } = await (await fetch('/api/drive/v1/items/' + id)).json();
            await Preview.open(item, [item]);
        }, tone.id);
        const audioPlayer = page.locator('.drive-preview .svp-player.is-audio');
        await audioPlayer.waitFor();
        assert.equal(await page.locator('audio[controls]').count(), 0);
        assert.equal(await audioPlayer.getByRole('button', { name: 'Full screen', exact: true }).count(), 0);
        await audioPlayer.getByRole('button', { name: 'Play', exact: true }).click();
        await page.waitForFunction(() => document.querySelector('.svp-player audio').currentTime > 0.3, null, { timeout: 15000 });
        await audioPlayer.getByRole('button', { name: 'Pause', exact: true }).click();
        assert.equal(await audioPlayer.locator('audio').evaluate(node => node.paused), true);
        const { token } = await h.store.createLink(accounts.alice.id, recording, { allowDownload: false });
        const publicPage = await browser.newPage({ viewport: { width: 390, height: 844 } });
        await publicPage.goto(h.origin + '/drive/s/' + token);
        const sharedPlayer = publicPage.locator('.drive-preview .svp-player');
        await sharedPlayer.getByRole('button', { name: 'Play', exact: true }).first().click();
        await publicPage.waitForFunction(() => document.querySelector('.svp-player video').currentTime > 0.3);
        assert.equal(await sharedPlayer.locator('video').evaluate(node => node.controls), false);
        assert.deepEqual(problems, []);
    } finally {
        await browser.close();
        await h.close();
        fs.rmSync(work, { recursive: true, force: true });
    }
});

test('ZIP folder upload preserves paths and empty folders, rejects traversal and supports revocable sharing', {
    skip: !modulePath || !chrome, timeout: 60000,
}, async () => {
    const h = await harness();
    const browser = await require(modulePath).chromium.launch({ executablePath: chrome, headless: true });
    try {
        const page = await browser.newPage();
        await page.context().addCookies([{ name: 'drive_test_account', value: 'alice', url: h.origin }]);
        await page.goto(h.origin + '/drive/');
        await page.click('a[data-nav="myDrive"]');
        const JSZip = require('../photos/jszip.min.js');
        async function choose(zip) {
            await page.click('#newButton');
            const picker = page.waitForEvent('filechooser');
            await page.getByText('Upload ZIP as folder', { exact: true }).click();
            await (await picker).setFiles({ name: 'Bundle.zip', mimeType: 'application/zip',
                buffer: await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }) });
        }
        await choose(new JSZip().file('../bad.txt', 'invalid'));
        await page.getByText(/Choose a valid, unencrypted ZIP/).waitFor();
        await page.getByRole('button', { name: 'Cancel', exact: true }).click();
        const zip = new JSZip();
        zip.folder('Empty');
        zip.file('Takeout/notes.txt', 'Shared ZIP content');
        await choose(zip);
        await page.getByRole('dialog', { name: 'Bundle' }).getByRole('button', { name: 'Confirm' }).click();
        await page.waitForSelector('.mu-upload-tray-item.is-done');
        const bundles = (await h.store.search('101', { q: 'Bundle' }, { limit: 5 })).items;
        assert.equal(bundles.length, 1);
        const folder = bundles[0];
        assert.ok(await h.store.childNamed(folder.id, 'Empty', 'folder'));
        const nested = await h.store.childNamed(folder.id, 'Takeout', 'folder');
        const file = await h.store.childNamed(nested.id, 'notes.txt', 'file');
        const api = h.origin + '/api/drive/v1';
        const { link } = await page.evaluate(async id => {
            const { post } = await import('/drive/js/api.js');
            return post('/items/' + id + '/links', { role: 'viewer', allowDownload: true });
        }, folder.id);
        const visitor = await browser.newContext();
        const url = api + '/public/' + link.url.split('/drive/s/')[1] + '/items/' + file.id + '/content';
        assert.equal(await (await visitor.request.get(url)).text(), 'Shared ZIP content');
        await page.evaluate(async id => (await import('/drive/js/api.js')).del('/links/' + id), link.id);
        assert.equal((await visitor.request.get(url)).status(), 404);
    } finally {
        await browser.close();
        await h.close();
    }
});

test('Drive uploads both ZIP and contents, bounds tray rows and pages large ZIP previews', {
    skip: !modulePath || !chrome, timeout: 120000,
}, async () => {
    const h = await harness();
    const browser = await require(modulePath).chromium.launch({ executablePath: chrome, headless: true });
    const JSZip = require('../photos/jszip.min.js');
    try {
        const page = await browser.newPage({ serviceWorkers: 'block' });
        await page.context().addCookies([{ name: 'drive_test_account', value: 'alice', url: h.origin }]);
        await page.goto(h.origin + '/drive/#/drive');
        await page.waitForSelector('.drive-scroller');
        const zip = new JSZip();
        for (let n = 0; n < 210; n++) zip.file('nested/item' + n + '.txt', 'content ' + n);
        const buffer = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
        await page.click('#newButton');
        const picker = page.waitForEvent('filechooser');
        await page.click('.drive-menu .mu-menu-item:has-text("File upload")');
        await (await picker).setFiles({ name: 'Many.zip', mimeType: 'application/zip', buffer });
        await page.waitForFunction(() => document.querySelector('.mu-upload-tray-title')?.textContent.includes('211') &&
            !document.querySelector('.mu-upload-tray-item:not(.is-done)'), null, { timeout: 60000 });
        assert.ok(await page.locator('.mu-upload-tray-item').count() <= 16);
        const rootId = await page.evaluate(async () => (await import('/drive/js/state.js')).state.rootId);
        const archive = await h.store.childNamed(rootId, 'Many.zip', 'file');
        assert.equal(archive.size, buffer.length);
        const folder = await h.store.childNamed(rootId, 'Many', 'folder');
        const nested = await h.store.childNamed(folder.id, 'nested', 'folder');
        for (let n = 0; n < 210; n++) assert.ok(await h.store.childNamed(nested.id, 'item' + n + '.txt', 'file'));
        await page.locator('.drive-card').filter({ hasText: 'Many.zip' }).dblclick();
        await page.getByRole('button', { name: 'Next page', exact: true }).click();
        await page.getByText('nested/item109.txt', { exact: true }).waitFor();
        assert.equal(await page.locator('.drive-zip tbody tr').count(), 100);
        await page.getByRole('button', { name: 'Next page', exact: true }).click();
        await page.getByText('nested/item209.txt', { exact: true }).waitFor();
        assert.equal(await page.locator('.drive-zip tbody tr').count(), 11);
        await page.getByRole('button', { name: 'Previous page', exact: true }).click();
        await page.getByText('nested/item109.txt', { exact: true }).waitFor();
        await page.getByRole('button', { name: 'Previous page', exact: true }).click();
        await page.getByText('nested/item0.txt', { exact: true }).waitFor();
        assert.equal(await page.locator('.drive-zip tbody tr').count(), 100);

        const { link } = await page.evaluate(async id => {
            const { post } = await import('/drive/js/api.js');
            return post('/items/' + id + '/links', { role: 'viewer', allowDownload: true });
        }, nested.id);
        const visitor = await browser.newPage();
        await visitor.goto(h.origin + new URL(link.url, h.origin).pathname);
        await visitor.getByRole('button', { name: 'Next page', exact: true }).click();
        await visitor.getByRole('button', { name: 'Previous page', exact: true }).waitFor();
        assert.equal(await visitor.locator('.drive-public-item').count(), 10);
        await visitor.getByRole('button', { name: 'Previous page', exact: true }).click();
        await visitor.getByRole('button', { name: 'Next page', exact: true }).waitFor();
        assert.equal(await visitor.locator('.drive-public-item').count(), 200);

        const large = new JSZip();
        for (let n = 0; n < 20001; n++) large.file('entry-' + n + '.txt', '');
        const bytes = await large.generateAsync({ type: 'nodebuffer' });
        const ranges = [];
        await page.route('**/large.zip', route => {
            const match = /^bytes=(\d+)-(\d+)$/.exec(route.request().headers().range || '');
            if (!match) return route.abort();
            const part = bytes.subarray(+match[1], +match[2] + 1);
            ranges.push(part.length);
            return route.fulfill({ status: 206, body: part, headers: { 'Content-Range': match[0].replace('=', ' ') + '/' + bytes.length } });
        });
        await page.evaluate(async size => {
            const preview = await import('/drive/js/preview.js');
            await preview.open({ kind: 'file', id: 'large', name: 'large.zip', ext: 'zip', mime: 'application/zip',
                publicUrl: '/large.zip', publicToken: 'test', size });
        }, bytes.length);
        await page.getByText('entry-0.txt', { exact: true }).waitFor();
        assert.ok(ranges.length > 2 && Math.max(...ranges) <= 512 * 1024);
        assert.equal(await page.locator('.drive-zip tbody tr').count(), 100);
        await page.getByRole('button', { name: 'Next page', exact: true }).click();
        await page.getByText('entry-199.txt', { exact: true }).waitFor();
        assert.equal(await page.locator('.drive-zip tbody tr').count(), 100);
    } finally {
        await browser.close();
        await h.close();
    }
});

test('Guest ZIP drop saves the archive and nested files in batches and keeps Home responsive', {
    skip: !modulePath || !chrome, timeout: 90000,
}, async () => {
    const h = await harness();
    const browser = await require(modulePath).chromium.launch({ executablePath: chrome, headless: true });
    try {
        const page = await browser.newPage({ serviceWorkers: 'block' });
        const calls = [];
        page.on('request', request => { if (request.url().includes('/api/drive/')) calls.push(request.url()); });
        await page.goto(h.origin + '/drive/');
        await page.waitForSelector('.drive-home-title');
        const zip = new (require('../photos/jszip.min.js'))();
        for (let n = 0; n < 501; n++) zip.file('folder' + n + '/note.txt', 'guest' + n);
        zip.folder('Empty');
        const bytes = await zip.generateAsync({ type: 'base64' });
        await page.evaluate(data => {
            const transfer = new DataTransfer();
            transfer.items.add(new File([Uint8Array.from(atob(data), c => c.charCodeAt(0))], 'Dropped.ZIP', { type: 'application/zip' }));
            document.dispatchEvent(new DragEvent('drop', { dataTransfer: transfer, bubbles: true, cancelable: true }));
        }, bytes);
        await page.waitForFunction(() => document.querySelector('.drive-home-files')?.innerText.includes('note.txt')
            && !document.querySelector('.mu-modal:not([hidden])'), null, { timeout: 45000 });
        assert.ok(await page.locator('.drive-home-row > *').count() <= 24);
        const stored = await page.evaluate(async () => {
            const { guestRequest, localBlob } = await import('/drive/js/guest.js');
            const { rootId } = await guestRequest('GET', '/bootstrap');
            const children = async id => (await guestRequest('GET', '/items/' + id + '/children?limit=1000')).items;
            const root = await children(rootId);
            const entries = await children(root.find(item => item.name === 'Dropped').id);
            const [file] = await children(entries.find(item => item.name === 'folder500').id);
            return [root.some(item => item.name === 'Dropped.ZIP'), entries.length, await (await localBlob(file.id)).text()];
        });
        assert.deepEqual(stored, [true, 502, 'guest500']);
        assert.deepEqual(calls, []);
    } finally {
        await browser.close();
        await h.close();
    }
});

test('Folder double-click opens the same folder in List, Compact and Grid', {
    skip: !modulePath || !chrome, timeout: 60000,
}, async () => {
    const h = await harness();
    const browser = await require(modulePath).chromium.launch({ executablePath: chrome, headless: true });
    try {
        const page = await browser.newPage({ serviceWorkers: 'block' });
        await page.context().addCookies([{ name: 'drive_test_account', value: 'alice', url: h.origin }]);
        await page.goto(h.origin + '/drive/');
        await page.waitForSelector('.drive-home-title');
        const id = await page.evaluate(async () => {
            const { post } = await import('/drive/js/api.js');
            const { item } = await post('/folders', { name: 'Projects' });
            await post('/folders', { name: 'Inside', parentId: item.id });
            await post('/folders', { name: 'Another' });
            return item.id;
        });
        for (const [layout, width] of [['List', 1280], ['Compact', 1280], ['Grid', 1280], ['List', 390], ['Compact', 720]]) {
            await page.setViewportSize({ width, height: 850 });
            await page.goto(h.origin + '/drive/#/drive');
            const folder = page.locator('[data-id="' + id + '"]');
            await folder.waitFor();
            await page.getByRole('radio', { name: layout, exact: true }).click();
            const name = folder.getByText('Projects', { exact: true });
            await name.click();
            assert.ok(await folder.evaluate(node => node.classList.contains('is-selected')));
            assert.ok(page.url().endsWith('#/drive'));
            await page.keyboard.press('Escape');
            await page.locator('.drive-selection-bar').waitFor({ state: 'hidden' });
            const box = await name.boundingBox();
            const x = box.x + box.width / 2, y = box.y + box.height / 2;
            await page.mouse.click(x, y);
            await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
            assert.equal(await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.closest('[data-id]')?.dataset.id, [x, y]), id, layout);
            await page.mouse.click(x, y, { clickCount: 2 });
            await page.locator('#viewHeading', { hasText: 'Projects' }).waitFor({ timeout: 4000 });
            assert.ok(page.url().endsWith('#/folder/' + id));
            await page.locator('[data-id]').getByText('Inside', { exact: true }).waitFor();
        }
    } finally {
        await browser.close();
        await h.close();
    }
});

test('Folder upload keeps DOM work bounded on Home while preserving every file', {
    skip: !modulePath || !chrome, timeout: 120000,
}, async () => {
    const h = await harness();
    const browser = await require(modulePath).chromium.launch({ executablePath: chrome, headless: true });
    const source = fs.mkdtempSync(path.join(os.tmpdir(), 'drive-many-'));
    try {
        const count = 240;
        for (let i = 0; i < count; i++) fs.writeFileSync(path.join(source, 'sample-' + i + '.bin'), 'copy ' + (i % 30));
        const page = await browser.newPage({ serviceWorkers: 'block' });
        await page.context().addCookies([{ name: 'drive_test_account', value: 'alice', url: h.origin }]);
        await page.goto(h.origin + '/drive/');
        await page.getByRole('button', { name: 'Folder upload', exact: true }).waitFor();
        await page.evaluate(() => {
            const metrics = window.folderMetrics = { peakToasts: 0, trayRows: 0, homeRenders: 0 };
            new MutationObserver(records => {
                for (const record of records) {
                    if (record.target.matches?.('.drive-home-files')) metrics.homeRenders++;
                    for (const node of record.addedNodes) if (node.matches?.('.mu-upload-tray-item')) metrics.trayRows++;
                }
                metrics.peakToasts = Math.max(metrics.peakToasts, document.querySelectorAll('.mu-toast').length);
            }).observe(document.body, { childList: true, subtree: true });
        });
        const chooser = page.waitForEvent('filechooser');
        await page.getByRole('button', { name: 'Folder upload', exact: true }).click();
        await (await chooser).setFiles(source);
        await page.waitForFunction(n => document.querySelector('.mu-upload-tray-title')?.textContent === n + ' uploads complete', count, { timeout: 90000 });
        const metrics = await page.evaluate(() => window.folderMetrics);
        assert.ok(metrics.homeRenders > 0);
        const rootId = await page.evaluate(async () => (await import('/drive/js/state.js')).state.rootId);
        const folder = await h.store.childNamed(rootId, path.basename(source), 'folder');
        for (let i = 0; i < count; i++) assert.ok(await h.store.childNamed(folder.id, 'sample-' + i + '.bin', 'file'));
        assert.ok(metrics.trayRows <= 16);
        assert.ok(metrics.peakToasts <= 2);
        assert.ok(metrics.homeRenders < 30);
        const notice = page.locator('.mu-toast').filter({ hasText: 'Duplicate files: 210' });
        await notice.getByRole('button', { name: 'Show more' }).click();
        const review = page.getByRole('dialog', { name: 'Uploads', exact: true });
        await review.getByRole('button', { name: 'Next page' }).click();
        await review.getByText('2 of 210', { exact: true }).waitFor();
        await review.getByRole('button', { name: 'Previous page' }).click();
        await review.getByText('1 of 210', { exact: true }).waitFor();
    } finally {
        await browser.close();
        await h.close();
        fs.rmSync(source, { recursive: true, force: true });
    }
});

test('Folder and ZIP imports keep nested paths and repeated names under the chosen parent', {
    skip: !modulePath || !chrome, timeout: 90000,
}, async () => {
    const h = await harness();
    const browser = await require(modulePath).chromium.launch({ executablePath: chrome, headless: true });
    const source = fs.mkdtempSync(path.join(os.tmpdir(), 'drive-path-'));
    try {
        const zip = new (require('../photos/jszip.min.js'))();
        const paths = ['Zulu/common/item.txt', 'Alpha/common/item.txt', 'Alpha/common/deep/item.txt', 'top.txt'];
        for (const file of paths) {
            const target = path.join(source, 'Picked', file);
            fs.mkdirSync(path.dirname(target), { recursive: true });
            fs.writeFileSync(target, file);
            zip.file('Packed/' + file, file, { createFolders: false });
        }
        zip.folder('Packed/Empty');
        zip.file('Packed/zero.txt', '');
        const buffer = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
        for (const guest of [true, false]) {
            const page = await browser.newPage({ serviceWorkers: 'block' });
            if (!guest) await page.context().addCookies([{ name: 'drive_test_account', value: 'alice', url: h.origin }]);
            await page.goto(h.origin + '/drive/');
            await page.waitForSelector('.drive-home-title');
            const parentId = await page.evaluate(async () => {
                const { post } = await import('/drive/js/api.js');
                return (await post('/folders', { name: 'Destination' })).item.id;
            });
            await page.goto(h.origin + '/drive/#/folder/' + parentId);
            await page.locator('#viewHeading', { hasText: 'Destination' }).waitFor();
            for (const name of ['Picked', 'Packed']) {
                await page.click('#newButton');
                const chooser = page.waitForEvent('filechooser');
                await page.getByRole('menuitem', { name: name === 'Picked' ? /Folder upload/ : /File upload/ }).click();
                await (await chooser).setFiles(name === 'Picked' ? path.join(source, name) : { name: 'Packed.zip', mimeType: 'application/zip', buffer });
                await page.locator('.drive-scroller').getByText(name, { exact: true }).waitFor();
                if (guest) {
                    await page.getByText(name === 'Picked' ? '4 uploads complete' : '5 uploads complete', { exact: true }).waitFor();
                } else {
                    await page.locator('.mu-upload-tray-title').filter({ hasText: name === 'Picked' ? /^4 uploads complete$/ : /^10 uploads complete$/ }).waitFor();
                }
                const tree = await page.evaluate(async ({ name, parentId }) => {
                    const { get } = await import('/drive/js/api.js');
                    const { fileBlob } = await import('/drive/js/preview.js');
                    const children = async id => (await get('/items/' + id + '/children')).items;
                    const folder = (await children(parentId)).find(item => item.name === name);
                    const result = [];
                    async function walk(id, prefix) {
                        const list = await children(id);
                        if (!list.length) result.push(prefix);
                        for (const item of list) {
                            if (item.kind === 'folder') await walk(item.id, prefix + item.name + '/');
                            else result.push(prefix + item.name + '=' + await (await fileBlob(item)).text());
                        }
                    }
                    await walk(folder.id, '');
                    return result.sort();
                }, { name, parentId });
                const expected = paths.map(file => file + '=' + file);
                if (name === 'Packed') expected.push('Empty/', 'zero.txt=');
                assert.deepEqual(tree, expected.sort());
            }
            await page.close();
        }
    } finally {
        await browser.close();
        await h.close();
        fs.rmSync(source, { recursive: true, force: true });
    }
});

test('Opening a folder during upload retains files completed after the initial listing was read', {
    skip: !modulePath || !chrome, timeout: 45000,
}, async () => {
    const h = await harness();
    const browser = await require(modulePath).chromium.launch({ executablePath: chrome, headless: true });
    try {
        const page = await browser.newPage({ serviceWorkers: 'block' });
        await page.context().addCookies([{ name: 'drive_test_account', value: 'alice', url: h.origin }]);
        await page.goto(h.origin + '/drive/');
        await page.waitForSelector('.drive-home-title');
        const id = await page.evaluate(async () => {
            const { post } = await import('/drive/js/api.js');
            return (await post('/folders', { name: 'In progress' })).item.id;
        });
        let release, captured;
        const ready = new Promise(resolve => { captured = resolve; });
        const gate = new Promise(resolve => { release = resolve; });
        await page.route('**/items/' + id + '/children*', async route => {
            const response = await route.fetch();
            captured();
            await gate;
            await route.fulfill({ response });
        });
        await page.goto(h.origin + '/drive/#/folder/' + id);
        await ready;
        await page.evaluate(async parentId => {
            const { upload } = await import('/drive/js/uploads.js');
            await upload([{ file: new File(['kept'], 'ready.txt'), path: '' }], { parentId });
        }, id);
        const file = page.locator('.drive-scroller').getByText('ready.txt', { exact: true });
        await file.waitFor({ timeout: 7000 });
        await page.evaluate(async () => {
            const { on } = await import('/drive/js/state.js');
            window.finishedListing = new Promise(resolve => on('itemsLoaded', () => resolve(true)));
        });
        release();
        await page.evaluate(() => window.finishedListing);
        assert.equal(await file.count(), 1);
    } finally {
        await browser.close();
        await h.close();
    }
});
