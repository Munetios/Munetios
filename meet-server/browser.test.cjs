'use strict';
/*
 * Munetios Meet browser checks: two independent Chrome sessions join one meeting and exchange real
 * WebRTC audio and video (Chrome's fake camera and microphone). Runs against an isolated server with the
 * in-memory store and a stand-in for the Munetios Accounts session cookie, so no real data is touched.
 *
 * PowerShell:
 *   $env:PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD='1'
 *   npm install --prefix "$env:TEMP\drive-browser-check" --no-package-lock --no-audit --no-fund playwright
 *   $env:MEET_PLAYWRIGHT_MODULE="$env:TEMP\drive-browser-check\node_modules\playwright"
 *   npm run test:meet:browser
 * Uses installed Google Chrome (or MEET_BROWSER_PATH).
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const express = require('express');
const { createMeetRouter } = require('./router');
const { createMemoryStore } = require('./store');

const modulePath = process.env.MEET_PLAYWRIGHT_MODULE || process.env.DRIVE_PLAYWRIGHT_MODULE;
const chrome = process.env.MEET_BROWSER_PATH || ['C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find(file => fs.existsSync(file));
const root = path.join(__dirname, '..');
const accounts = { host: { id: '501', email: 'host@example.com', displayName: 'Hana Host', picture: null } };
const who = req => accounts[/(?:^|;\s*)meet_test_account=(\w+)/.exec(req.headers.cookie || '')?.[1]] || null;

async function harness() {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'meet-browser-'));
    const store = createMemoryStore();
    for (const a of Object.values(accounts)) store.peopleDirectory.set(a.id, a);
    const router = createMeetRouter({ store, resolveAccount: async req => who(req), env: { MEET_RATE_LIMIT_SCALE: '50', MEET_RECONNECT_GRACE_MS: '4000' }, dataDir });
    const app = express();
    app.get('/api/auth/session', (req, res) => res.json({ account: who(req), accounts: [] }));
    app.get('/api/auth/appearance', (req, res) => { const account = who(req); return account ? res.json({ accountId: account.id, fontFamily: '', accentColor: '' }) : res.status(401).json({ error: 'signedOut' }); });
    app.use('/api/auth', (req, res) => res.status(404).json({ error: 'notFound' }));
    app.get('/api/favicon', (req, res) => res.status(404).end());
    app.use('/api/meet/v1', router);
    app.get(/^\/meet\/[a-z]{3}-[a-z]{4}-[a-z]{3}\/?$/, (req, res) => res.sendFile(path.join(root, 'meet', 'index.html')));
    app.use(express.static(root, { dotfiles: 'ignore', index: 'index.html' }));
    const server = http.createServer(app);
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const origin = `http://127.0.0.1:${server.address().port}`;
    return { router, origin, close: async () => { router.close(); server.closeAllConnections?.(); await new Promise(resolve => server.close(resolve)); fs.rmSync(dataDir, { recursive: true, force: true }); } };
}

// Collects RTCPeerConnections so the test can read real transport statistics.
const captureConnections = () => {
    const Native = window.RTCPeerConnection;
    window.__pcs = [];
    window.RTCPeerConnection = function (...args) { const pc = new Native(...args); window.__pcs.push(pc); return pc; };
    window.RTCPeerConnection.prototype = Native.prototype;
    Object.setPrototypeOf(window.RTCPeerConnection, Native);
};
async function inboundBytes(page) {
    return page.evaluate(async () => {
        const out = { audio: 0, video: 0, audioLevel: 0 };
        for (const pc of window.__pcs || []) {
            if (pc.connectionState === 'closed') continue;
            const stats = await pc.getStats();
            stats.forEach(s => { if (s.type === 'inbound-rtp') { out[s.kind] += s.bytesReceived || 0; if (s.kind === 'audio') out.audioLevel = Math.max(out.audioLevel, s.audioLevel || 0); } });
        }
        return out;
    });
}
const waitFor = async (fn, { timeout = 20000, interval = 250, message = 'condition' } = {}) => {
    const end = Date.now() + timeout;
    let last;
    while (Date.now() < end) { last = await fn(); if (last) return last; await new Promise(r => setTimeout(r, interval)); }
    throw new Error(`Timed out waiting for ${message}`);
};

test('Meet Settings keeps localized Appearance controls inside one scrolling pane', { skip: !modulePath || !chrome ? 'Set MEET_PLAYWRIGHT_MODULE (see the file header) to run browser checks' : false, timeout: 60_000 }, async () => {
    const { chromium } = require(modulePath);
    const h = await harness();
    let browser;
    try {
        browser = await chromium.launch({ executablePath: chrome, headless: true });
        const page = await browser.newPage({ locale: 'es-MX' });
        await page.addInitScript(() => {
            localStorage.setItem('munetiosLanguage', 'es-MX');
            localStorage.setItem('munetiosMeet:prefs', JSON.stringify({
                appearance: { theme: 'light', fontSize: innerWidth <= 320 ? 24 : 18 },
            }));
        });
        for (const viewport of [{ width: 1100, height: 880 }, { width: 860, height: 640 }, { width: 390, height: 844 }, { width: 320, height: 540 }]) {
            await page.setViewportSize(viewport);
            await page.goto(h.origin + '/meet/');
            await page.locator('#settingsButton').click();
            await page.locator('[data-section="appearance"]').click();
            await page.getByRole('heading', { name: 'Apariencia' }).waitFor();
            await page.evaluate(() => document.fonts.ready.then(() => null));
            const panel = page.locator('.meet-settings-content');
            const theme = panel.getByRole('radiogroup', { name: 'Tema' });
            const metrics = await panel.evaluate(pane => {
                const dialog = pane.closest('.meet-settings-dialog');
                const body = pane.closest('.meet-dialog-body');
                const group = pane.querySelector('.meet-segmented');
                const bounds = group.getBoundingClientRect();
                const title = dialog.querySelector('.mu-dialog-heading h2');
                const close = dialog.querySelector('.mu-dialog-header > button');
                const titleText = document.createRange();
                titleText.selectNodeContents(title);
                return {
                    horizontal: Math.max(...[pane, body, dialog].map(node => node.scrollWidth - node.clientWidth)),
                    outerVertical: Math.max(...[body, dialog].map(node => node.scrollHeight - node.clientHeight)),
                    paneVertical: pane.scrollHeight - pane.clientHeight,
                    titleFits: titleText.getBoundingClientRect().right <= close.getBoundingClientRect().left,
                    themeFits: [...group.children].every(button => {
                        const rect = button.getBoundingClientRect();
                        return rect.left >= bounds.left && rect.right <= bounds.right;
                    }),
                };
            });
            const size = `${viewport.width}×${viewport.height}`;
            assert.ok(metrics.themeFits, `theme buttons fit at ${size}: ${JSON.stringify(metrics)}`);
            assert.ok(metrics.titleFits, `title clears the close button at ${size}`);
            assert.ok(metrics.horizontal <= 1, `no horizontal overflow at ${size}: ${JSON.stringify(metrics)}`);
            assert.ok(metrics.outerVertical <= 1, `only the content scrolls vertically at ${size}: ${JSON.stringify(metrics)}`);
            assert.ok(metrics.paneVertical > 0, `appearance content can scroll at ${size}`);
            const dark = theme.getByRole('radio', { name: /Oscur/ });
            await dark.click();
            assert.equal(await dark.getAttribute('aria-checked'), 'true');
            await panel.getByRole('button', { name: 'Reducir movimiento' }).click();
            await page.getByRole('listbox').getByRole('option', { name: 'Igual que el sistema' }).click();
            const reset = panel.getByRole('button', { name: 'Restablecer esta sección' });
            await reset.scrollIntoViewIfNeeded();
            assert.ok(await panel.evaluate(pane => pane.scrollTop > 0), `the last setting is reachable at ${size}`);
        }
    } finally {
        await browser?.close();
        await h.close();
    }
});

test('Meet plays Word Hunt and Anagrams on the activity stage', { skip: !modulePath || !chrome ? 'Set MEET_PLAYWRIGHT_MODULE (see the file header) to run browser checks' : false, timeout: 90_000 }, async () => {
    const { chromium } = require(modulePath);
    const h = await harness();
    let browser;
    try {
        browser = await chromium.launch({ executablePath: chrome, headless: true,
            args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
        const hostContext = await browser.newContext({ locale: 'en-US', permissions: ['camera', 'microphone'] });
        await hostContext.addCookies([{ name: 'meet_test_account', value: 'host', url: h.origin }]);
        const guestContext = await browser.newContext({ locale: 'en-US', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, permissions: ['camera', 'microphone'] });
        const host = await hostContext.newPage();
        const guest = await guestContext.newPage();
        host.setDefaultTimeout(10000);
        guest.setDefaultTimeout(10000);
        await host.goto(h.origin + '/meet/');
        await host.getByRole('button', { name: 'New meeting' }).click();
        await host.getByRole('menuitem', { name: 'Start an instant meeting' }).click();
        await host.waitForURL(/\/meet\/[a-z]{3}-[a-z]{4}-[a-z]{3}$/);
        await host.getByRole('button', { name: 'Join now' }).click();
        await host.locator('.meet-room-shell').waitFor();
        await guest.goto(host.url());
        await guest.getByLabel('Your name').fill('Gil Guest');
        await guest.getByRole('button', { name: 'Ask to join' }).click();
        await host.getByRole('button', { name: 'Admit', exact: true }).first().click();
        await guest.locator('.meet-room-shell').waitFor();

        const startGame = async (name, field, letters) => {
            await host.locator('#ctlActivities').click();
            await host.locator('.meet-activity-tile').filter({ hasText: name }).click();
            const setup = host.getByRole('dialog', { name, exact: true });
            await setup.getByLabel(field).fill(letters);
            await setup.getByRole('button', { name: 'Start', exact: true }).click();
            await host.locator('.meet-activity-stage').getByRole('heading', { name, exact: true }).waitFor();
            await guest.locator('#ctlMore').click();
            await guest.getByRole('menuitem', { name: 'Activities', exact: true }).click();
            await guest.locator('.meet-activity-card').filter({ hasText: name }).getByRole('button', { name: 'Open' }).click();
            await guest.locator('.meet-activity-stage').getByRole('button', { name: 'Join', exact: true }).click();
        };
        const endGame = async (name, solution) => {
            await host.locator('.meet-activity-stage').getByRole('button', { name: 'End activity' }).click();
            await host.getByRole('dialog', { name: new RegExp('End ' + name) }).getByRole('button', { name: 'End activity' }).click();
            const results = guest.getByRole('dialog').filter({ has: guest.getByRole('heading', { name: 'Round results' }) });
            await results.getByText('All words', { exact: true }).click();
            await results.locator('details[open]').getByText(solution, { exact: true }).waitFor();
            await results.getByRole('button', { name: 'Close', exact: true }).last().click();
            await host.getByRole('dialog').filter({ has: host.getByRole('heading', { name: 'Round results' }) }).getByRole('button', { name: 'Close', exact: true }).last().click();
        };

        await startGame('Word Hunt', 'Custom letters', 'GAMEDATECATSRING');
        const hostTiles = host.locator('.meet-word-tiles button');
        await hostTiles.first().scrollIntoViewIfNeeded();
        const centers = await hostTiles.evaluateAll(tiles => tiles.slice(0, 4).map(tile => {
            const rect = tile.getBoundingClientRect();
            return [rect.x + rect.width / 2, rect.y + rect.height / 2];
        }));
        await host.mouse.move(...centers[0]);
        await host.mouse.down();
        for (const point of centers.slice(1)) await host.mouse.move(...point, { steps: 5 });
        await host.mouse.up();
        await host.locator('.meet-word-feedback').getByText(/Word accepted/).waitFor();
        const guestTiles = guest.locator('.meet-word-tiles button');
        for (let i = 4; i < 8; i++) await guestTiles.nth(i).tap();
        await guest.getByRole('button', { name: 'Submit word' }).tap();
        await guest.locator('.meet-word-feedback').getByText(/Word accepted/).waitFor();
        assert.ok(await guest.locator('.meet-activity-stage').evaluate(stage => stage.scrollWidth <= stage.clientWidth + 1));
        await endGame('Word Hunt', 'game');

        await startGame('Anagrams', 'Optional starting word', 'letter');
        for (const page of [host, guest]) {
            const input = page.getByRole('textbox', { name: 'Word', exact: true });
            await input.fill('tree');
            await input.press('Enter');
            await page.locator('.meet-word-feedback').getByText(/Word accepted/).waitFor();
        }
        await endGame('Anagrams', 'letter');
    } finally {
        await browser?.close();
        await h.close();
    }
});

test('Munetios Meet in Chrome: two sessions, real media, waiting room, chat, activity, recording, devices, cleanup', { skip: !modulePath || !chrome ? 'Set MEET_PLAYWRIGHT_MODULE (see the file header) to run browser checks' : false, timeout: 300_000 }, async () => {
    const { chromium } = require(modulePath);
    const h = await harness();
    const browser = await chromium.launch({
        executablePath: chrome, headless: true,
        args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required', '--auto-select-desktop-capture-source=Entire screen', '--enable-usermedia-screen-capturing'],
    });
    const errors = [];
    const watch = (page, who) => {
        page.on('pageerror', error => errors.push(`${who}: ${error.message}`));
        page.on('console', msg => { if (msg.type() === 'error' && !/Failed to load resource|404|favicon|status of 401/.test(msg.text())) errors.push(`${who} console: ${msg.text()}`); });
    };
    try {
        // Host (signed in) and guest (signed out) in separate browser contexts.
        const hostContext = await browser.newContext({ locale: 'en-US', viewport: { width: 1400, height: 900 }, permissions: ['camera', 'microphone'] });
        await hostContext.addCookies([{ name: 'meet_test_account', value: 'host', url: h.origin }]);
        const guestContext = await browser.newContext({ locale: 'en-US', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, permissions: ['camera', 'microphone'] });
        for (const context of [hostContext, guestContext]) await context.addInitScript(captureConnections);
        const host = await hostContext.newPage();
        const guest = await guestContext.newPage();
        watch(host, 'host'); watch(guest, 'guest');

        // Home page renders and creating a meeting works through the real UI.
        await host.goto(h.origin + '/meet/');
        await host.getByRole('button', { name: 'New meeting' }).click();
        await host.getByRole('menuitem', { name: 'Start an instant meeting' }).click();
        await host.waitForURL(/\/meet\/[a-z]{3}-[a-z]{4}-[a-z]{3}$/);
        const code = new URL(host.url()).pathname.split('/').pop();
        await host.getByRole('heading', { name: 'Untitled meeting' }).waitFor();

        // Pre-join: permissions are already granted in this test, so devices start without a prompt.
        await host.getByRole('button', { name: 'Turn off camera' }).waitFor({ timeout: 15000 });
        await host.getByRole('button', { name: 'Join now' }).click();
        await host.locator('.meet-room-shell').waitFor();

        // Invalid codes show a clear message.
        await guest.goto(h.origin + '/meet/aaa-bbbb-ccc');
        await guest.getByRole('heading', { name: 'Meeting not found' }).waitFor();

        // Guest asks to join; host admits from the waiting room.
        await guest.goto(`${h.origin}/meet/${code}`);
        await guest.getByLabel('Your name').fill('Gil Guest');
        await guest.getByRole('button', { name: 'Turn off camera' }).waitFor({ timeout: 15000 });
        await guest.getByRole('button', { name: 'Ask to join' }).click();
        await guest.getByRole('heading', { name: 'Asking to join…' }).waitFor();
        await host.getByRole('button', { name: 'Admit', exact: true }).first().click();
        await guest.locator('.meet-room-shell').waitFor();

        // Real audio and video both ways.
        for (const [page, name] of [[host, 'host'], [guest, 'guest']]) {
            await waitFor(async () => (await inboundBytes(page)).video > 20000, { message: `${name} receiving video` });
            await waitFor(async () => (await inboundBytes(page)).audio > 2000, { message: `${name} receiving audio` });
            await waitFor(() => page.evaluate(() => [...document.querySelectorAll('.meet-tile:not(.is-self) video')].some(v => v.videoWidth > 0 && !v.paused)), { message: `${name} rendering remote video` });
            assert.ok(await page.evaluate(() => [...document.querySelectorAll('audio[data-pid]')].some(a => a.srcObject?.getAudioTracks()[0]?.readyState === 'live')), `${name} plays remote audio`);
        }
        const hostCount = await host.locator('.meet-count-number').textContent();
        assert.equal(hostCount.trim(), '2');

        // Rapid microphone toggling ends in a consistent state on both sides.
        const micButton = host.locator('#ctlMic');
        for (let i = 0; i < 9; i++) { await micButton.click(); await host.waitForTimeout(60); }
        await host.waitForTimeout(800);
        const hostMicLive = await host.evaluate(() => document.querySelector('#ctlMic').getAttribute('aria-pressed'));
        await waitFor(() => guest.evaluate(expected => {
            const tile = [...document.querySelectorAll('.meet-tile:not(.is-self)')][0];
            return tile && tile.querySelector('.meet-tile-mic').classList.contains('is-muted') === (expected !== 'true');
        }, hostMicLive), { message: 'guest sees the host microphone state' });

        // Rapid camera toggling.
        const camButton = host.locator('#ctlCam');
        for (let i = 0; i < 4; i++) { await camButton.click(); await host.waitForTimeout(400); }
        await waitFor(async () => (await host.locator('#ctlCam').getAttribute('aria-pressed')) === 'true', { message: 'camera back on' });

        // Chat synchronization.
        await guest.locator('#ctlChat').click();
        await guest.getByLabel('Write a message').fill('Hello from the guest <b>bold?</b>');
        await guest.getByLabel('Write a message').press('Enter');
        await host.locator('#ctlChat').click();
        await host.locator('.meet-msg-text', { hasText: 'Hello from the guest <b>bold?</b>' }).waitFor();
        assert.equal(await host.locator('.meet-msg-text b').count(), 0, 'chat text is never parsed as HTML');

        // Activity: host starts a poll, guest votes, host sees the count.
        await host.locator('#ctlActivities').click();
        await host.getByRole('button', { name: /^Poll/ }).click();
        await host.getByLabel('Question').fill('Ship it?');
        const optionInputs = host.locator('.meet-poll-options-edit input');
        await optionInputs.nth(0).fill('Yes');
        await optionInputs.nth(1).fill('Not yet');
        await host.getByRole('button', { name: 'Launch poll' }).click();
        await guest.getByRole('button', { name: 'Open', exact: true }).first().click();
        await guest.getByRole('radio', { name: /Yes/ }).click();
        await guest.getByRole('button', { name: 'Vote' }).click();
        await host.locator('.meet-poll-count', { hasText: '100% · 1' }).waitFor();

        // Recording: the guest sees the indicator once the server confirms it; the host saves the file.
        await host.locator('#ctlRecord').click();
        await host.getByRole('button', { name: 'Start recording' }).click();
        await guest.locator('.meet-recording-pill:not([hidden])').waitFor();
        await host.waitForTimeout(2500);
        await host.locator('#ctlRecord').click();
        await host.getByRole('menuitem', { name: 'Stop recording' }).click();
        await guest.locator('.meet-recording-pill[hidden]').waitFor({ state: 'attached' });
        await host.locator('.mu-toast').filter({ hasText: 'Recording saved on this device' }).first().waitFor({ timeout: 20000 });

        // Interface sounds rendered from the original definitions, without errors.
        const soundStats = await host.evaluate(async () => { const m = await import('/meet/js/sounds.js'); return m.sounds.stats(); });
        assert.ok(soundStats.cached > 0, 'sounds were rendered');
        assert.ok(soundStats.voices <= 4, 'voice limit holds');

        // Guest leaves; host sees it, and the guest's camera and microphone are released.
        await guest.locator('#ctlLeave').click();
        await guest.getByRole('button', { name: 'Leave', exact: true }).click();
        await guest.getByRole('heading', { name: 'You left the meeting' }).waitFor();
        await waitFor(async () => (await host.locator('.meet-count-number').textContent()).trim() === '1', { message: 'host sees the guest leave' });
        const liveTracks = await guest.evaluate(() => (window.__pcs || []).filter(pc => pc.connectionState !== 'closed').length);
        assert.equal(liveTracks, 0, 'peer connections are closed after leaving');

        // Narrow screens: no horizontal overflow on the guest's phone-sized page.
        const overflow = await guest.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        assert.ok(overflow <= 1, `no horizontal overflow (was ${overflow}px)`);

        assert.deepEqual(errors, [], 'no page errors');
    } catch (error) {
        // Leave evidence for debugging: page errors and screenshots of both sessions.
        console.error('Page errors:', errors);
        const shots = path.join(os.tmpdir(), 'meet-browser-failure');
        fs.mkdirSync(shots, { recursive: true });
        for (const context of browser.contexts()) for (const [i, page] of context.pages().entries()) {
            await page.screenshot({ path: path.join(shots, `${browser.contexts().indexOf(context)}-${i}.png`), fullPage: true }).catch(() => {});
        }
        console.error('Screenshots saved in', shots);
        throw error;
    } finally {
        await browser.close();
        await h.close();
    }
});
