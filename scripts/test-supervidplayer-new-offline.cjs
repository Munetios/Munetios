'use strict';
/* The new SuperVidPlayer without a connection, on supervidplayer.net and video.munetios.com: every address opens (short ones too), pages say
 * so and lead to Downloads, a downloaded video plays, and pages load again when the connection is back. It runs the Worker code from this folder
 * on a local port; both names point at this computer, never at the live sites. Needs Chrome and ffmpeg. SCREENSHOTS=<folder> saves one picture. */
const assert = require('node:assert/strict'), fs = require('node:fs'), http = require('node:http'), os = require('node:os'), path = require('node:path');
const { pathToFileURL } = require('node:url');
const { createHash, generateKeyPairSync, sign } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { chromium } = require(require.resolve('playwright', { paths: [process.env.NODE_PATH || __dirname, path.join(os.homedir(), '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules')] }));
const root = path.resolve(process.env.SVP_STAGE || path.join(__dirname, '..')), code = process.env.SVP_WORKER || path.join(__dirname, '../developer-beta/video-worker.mjs');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.m4a': 'audio/mp4', '.ttf': 'font/ttf', '.woff2': 'font/woff2' };
const asked = [];
let hang = false; // the connection accepts requests and never answers
const hung = new Set();

// A small video with a properly signed license, so the app's own download and playback code runs unchanged
function videoFixture() {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'svp-offline-')), 'video.mp4');
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=15:duration=20', '-f', 'lavfi', '-i', 'sine=duration=20', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-movflags', '+faststart', file]);
    const bytes = fs.readFileSync(file);
    fs.rmSync(path.dirname(file), { recursive: true });
    const keys = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const body = Buffer.from(JSON.stringify({ v: 'offline-test', a: 'guest', exp: Math.floor(Date.now() / 1000) + 86400, rating: 'general', strictAllowed: true, safety: { state: 'completed', standard: 'allowed', strict: 'allowed' } })).toString('base64url');
    const license = { body, signature: sign('sha256', Buffer.from(body), { key: keys.privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url') };
    const video = { id: 'offline-test', title: 'Offline test video', status: 'ready', visibility: 'public', kind: 'video', durationSeconds: 20, width: 320, height: 180, channelName: 'Test' };
    const files = { type: 'progressive', mime: 'video/mp4', duration: 20, size: bytes.length, blockSize: 8 * 1024 * 1024, blocks: [createHash('sha256').update(bytes).digest('hex')], url: '/api/supervidplayer/test-video.mp4' };
    return { key: keys.publicKey.export({ format: 'jwk' }), bytes, video, license: { license, video, files, captions: [], thumbnail: null, storyboard: null } };
}
const fixture = videoFixture();
function backend(request) {
    const { pathname } = new URL(request.url);
    if (pathname === '/api/supervidplayer/offline/key') return Response.json({ key: fixture.key });
    if (pathname.startsWith('/api/supervidplayer/offline/')) return Response.json(fixture.license);
    if (pathname === fixture.license.files.url) return new Response(fixture.bytes, { status: request.headers.has('Range') ? 206 : 200, headers: { 'Content-Type': 'video/mp4' } });
    if (pathname === '/api/auth/session') return Response.json({ account: null, accounts: [] });
    asked.push(pathname);
    return Response.json({ error: 'unavailable' }, { status: 503 });
}

function asset(request) {
    let name = decodeURIComponent(new URL(request.url).pathname);
    // Like Cloudflare's static assets: .html addresses redirect to the same address without it
    if (name.endsWith('.html')) return new Response('Redirecting', { status: 307, headers: { Location: name.replace(/(?:index)?\.html$/, ''), 'Content-Type': 'text/plain' } });
    if (name.endsWith('/')) name += 'index.html';
    else if (!path.extname(name)) name += fs.existsSync(path.join(root, name, 'index.html')) ? '/index.html' : '.html';
    const file = path.join(root, name);
    if (!file.startsWith(root + path.sep) || !types[path.extname(file)] || !fs.existsSync(file)) return new Response('Not found', { status: 404 });
    return new Response(fs.readFileSync(file), { headers: { 'Content-Type': types[path.extname(file)], 'Cache-Control': 'public, max-age=0, must-revalidate' } });
}

async function main() {
    const { default: worker } = await import(pathToFileURL(code).href);
    const env = { ASSETS: { fetch: asset }, BETA_BACKEND: { fetch: backend } };
    const server = http.createServer(async (req, res) => {
        if (hang) return void hung.add(res);
        const headers = new Headers(Object.entries(req.headers).filter(([name]) => !['host', 'connection'].includes(name)));
        headers.append('Cookie', 'munetios_session=test'); // skips the shared sign-in check, which needs the live account service
        // The Worker names supervidplayer.net without a port, so its redirects get this one
        const response = await worker.fetch(new Request('http://' + req.headers.host + req.url, { method: req.method, headers, redirect: 'manual' }), env);
        const out = Object.fromEntries(response.headers);
        if (out.location) out.location = out.location.replace('https://supervidplayer.net/', `http://supervidplayer.net:${port}/`);
        let body = Buffer.from(await response.arrayBuffer());
        if (req.url.endsWith('/sw-addresses.js')) body = Buffer.from(body.toString().replace("'https://supervidplayer.net'", `'http://supervidplayer.net:${port}'`));
        res.writeHead(response.status, out).end(body);
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port, origins = ['supervidplayer.net', 'video.munetios.com'].map(host => `http://${host}:${port}`);
    const browser = await chromium.launch({ channel: 'chrome', args: ['--host-resolver-rules=MAP supervidplayer.net 127.0.0.1, MAP video.munetios.com 127.0.0.1', `--unsafely-treat-insecure-origin-as-secure=${origins.join(',')}`] });
    const N = '/supervidplayer-new/';
    const pages = [['/', ''], ['/supervidplayer/', ''], ['/supervidplayer/downloads', 'downloads'], ['/downloads', 'downloads'], ['/watch?v=x', 'watch?v=x'], ['/supervidplayer/search?q=a', 'search?q=a'], ['/supervidplayer/@someone', 'channel?c=@someone'],
        ['/supervidplayer/music', 'explore?topic=music'], [N, ''], ...['shorts', 'explore', 'followers', 'history', 'playlists', 'watch-later', 'clips', 'liked', 'your-channel', 'profile', 'settings', 'help', 'report-history', 'guidelines', 'signin', 'account'].map(name => [N + name, name])];
    const saved = async (page, workers = 2) => assert.ok(await page.evaluate(async workers => {
        for (let i = 0; i < 150; i++) {
            const all = await navigator.serviceWorker.getRegistrations();
            if (all.length === workers && all.every(one => one.active?.state === 'activated') && await (await caches.open('svp-new-app')).match('/supervidplayer-new/offline-files.json')) return true;
            await new Promise(resolve => setTimeout(resolve, 200));
        }
    }, workers), 'the app was kept');
    const first = async origin => {
        const context = await browser.newContext({ viewport: { width: 1280, height: 860 }, locale: 'en-US', colorScheme: 'light' }), page = await context.newPage(); page.setDefaultTimeout(15000);
        await page.goto(origin + '/'); await saved(page);
        return { context, page };
    };
    const main = '.svp-main, main';
    async function everyPage(origin) {
        const { context, page: open } = await first(origin); await context.setOffline(true);
        const check = async ([address, end]) => {
            const page = await context.newPage(), wrong = []; page.on('pageerror', error => wrong.push(error.message));
            page.on('requestfailed', request => { const url = new URL(request.url()); if (url.origin === origin && !url.pathname.startsWith('/api/') && !request.failure().errorText.includes('ABORTED')) wrong.push(url.pathname); });
            await page.goto(origin + address, { waitUntil: 'domcontentloaded', timeout: 15000 });
            await page.waitForFunction(() => { const main = document.querySelector('main'); return main && main.innerText.trim().length > 12 && !document.querySelector('main [aria-busy=true]:not([hidden])'); }, null, { timeout: 15000 }).catch(async () => wrong.push('not ready: ' + JSON.stringify(await page.evaluate(() => [document.documentElement.hasAttribute('data-svp-bootstrap'), document.querySelector('main')?.innerText.slice(0, 200), [...document.querySelectorAll('main [aria-busy=true]')].map(node => [node.outerHTML.slice(0, 160), node.checkVisibility()])]))));
            await page.waitForTimeout(700);
            const at = new URL(page.url()); assert.equal((at.pathname + at.search).replaceAll('%40', '@').replace(/\/(?=\?|$)/, ''), (N + end).replace(/\/(?=\?|$)/, ''), address);
            const text = await page.locator('main').innerText(); assert.ok(!text.includes('Couldn’t load this page'), address + ': ' + text.slice(0, 300));
            if (!end || /^(shorts|search|explore|channel|downloads)/.test(end)) assert.match(text, /You’re offline/, address);
            if (!end || /^(shorts|search|watch\?)/.test(end)) await page.locator('main').getByText('Downloads', { exact: true }).first().waitFor({ timeout: 6000 }).catch(async () => assert.fail(address + ' doesn’t lead to Downloads: ' + await page.locator('main').innerText()));
            assert.deepEqual(wrong, [], address); await page.close();
        };
        for (let i = 0; i < pages.length; i += 6) await Promise.all(pages.slice(i, i + 6).map(check));
        // From Home to Downloads, and Home loads by itself once the connection is back
        await open.goto(origin + '/'); await open.getByText('You’re offline').first().waitFor();
        if (process.env.SCREENSHOTS && origin === origins[0]) await open.screenshot({ path: path.join(process.env.SCREENSHOTS, 'offline-home.png') });
        await open.locator('.svp-offline-actions a').first().click(); await open.waitForURL('**/downloads'); await open.goBack(); await open.getByText('You’re offline').first().waitFor();
        asked.length = 0; await context.setOffline(false); for (let i = 0; i < 50 && !asked.some(name => name.endsWith('/home')); i++) await open.waitForTimeout(100);
        assert.ok(asked.some(name => name.endsWith('/home')), 'Home loads again: ' + asked);
        await context.close(); console.log('PASS', new URL(origin).hostname, pages.length, 'addresses open offline, and Home loads again by itself');
    }
    async function downloaded(origin) {
        const { context, page: online } = await first(origin);
        const state = await online.evaluate(async video => {
            const engine = await import('/supervidplayer-new/svp-offline.js'); await engine.ready; await engine.download(video, 'original');
            for (let i = 0; i < 100; i++) { const entry = await engine.find(video.id); if (['done', 'failed'].includes(entry?.state)) return entry.state + ' ' + (entry.error || ''); await new Promise(resolve => setTimeout(resolve, 100)); }
            return 'timed out';
        }, fixture.video);
        assert.equal(state.trim(), 'done'); await online.close(); await context.setOffline(true);
        const page = await context.newPage(); await page.goto(origin + '/downloads'); await page.getByText('Offline test video').first().waitFor();
        await page.goto(origin + '/watch?v=offline-test');
        await page.waitForFunction(() => { const video = document.querySelector('.svp-player-video'); if (video?.paused && video.readyState > 2) { video.muted = true; void video.play(); } return video?.currentTime > 2 && video.videoWidth === 320; }, null, { timeout: 20000 });
        await context.close(); console.log('PASS', new URL(origin).hostname, 'a downloaded video plays offline from a short link');
    }
    async function classic() { // someone who chose Classic keeps Classic's own worker for the whole site
        const context = await browser.newContext(); await context.addCookies([{ name: 'svp-player', value: 'classic', url: origins[0] }]);
        const page = await context.newPage(); await page.goto(origins[0] + N + 'help'); await saved(page, 1); await page.waitForTimeout(800);
        assert.deepEqual(await page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).map(one => new URL(one.scope).pathname)), [N]); await context.close(); console.log('PASS Classic keeps its own offline copy');
    }
    try {
        await Promise.all([everyPage(origins[0]), downloaded(origins[1])]);
        await Promise.all([everyPage(origins[1]), downloaded(origins[0]), classic()]);
        const { context, page } = await first(origins[0]); hang = true; const started = Date.now();
        await page.goto(origins[0] + '/', { waitUntil: 'commit' }); await page.locator('#svpSidebar, .mx-sidebar').first().waitFor({ state: 'attached', timeout: 20000 });
        const took = Date.now() - started; assert.ok(took < 16000, 'a connection that hangs: ' + took + ' ms'); console.log('PASS a connection that hangs: the app opens after', took, 'ms'); for (const response of hung) response.destroy(); hang = false; await context.close();
    } finally { hang = false; await browser.close(); server.closeAllConnections(); server.close(); }
    console.log('All checks passed');
}
main().catch(error => { console.error('FAIL', error); process.exit(1); });
