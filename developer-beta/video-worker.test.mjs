import { readdirSync } from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import worker from './video-worker.mjs';

const origin = 'https://video.munetios.com';

test('www goes to the primary domain, and files keep their addresses', async () => {
    const redirect = await worker.fetch(new Request('https://www.supervidplayer.net/supervidplayer/watch?v=7'), {});
    assert.equal(redirect.status, 308);
    assert.equal(redirect.headers.get('Location'), 'https://supervidplayer.net/supervidplayer/watch?v=7');
    for (const path of ['/supervidplayer/svp-sw.js', '/supervidplayer/assets/supervidplayer-logo.png', '/supervidplayer/games/catalog.json', '/supervidplayer/download/SuperVidPlayer.apk', '/supervidplayer-classic/svp-shell.js', '/supervidplayer-new/sw.js', '/fonts/example.woff2']) for (const host of ['https://supervidplayer.net', 'https://studio.supervidplayer.net', origin]) {
        const response = await worker.fetch(new Request(host + path), { ASSETS: { fetch: request => new Response(new URL(request.url).pathname) } });
        assert.equal(await response.text(), path);
    }
});

test('API forwarding preserves validation errors, body, browser origin and session', async () => {
    const response = await worker.fetch(new Request(origin + '/api/supervidplayer/channels', {
        method: 'POST', headers: { Origin: origin, Cookie: 'test-session=fixture', 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'channel123' }),
    }), {
        BETA_BACKEND: { async fetch(request) {
            assert.equal(request.headers.get('Origin'), origin);
            assert.equal(request.headers.get('Cookie'), 'test-session=fixture');
            assert.deepEqual(await request.json(), { username: 'channel123' });
            return Response.json({ error: 'invalid_username' }, { status: 422 });
        } },
    });
    assert.equal(response.status, 422);
    assert.deepEqual(await response.json(), { error: 'invalid_username' });
    assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
});

test('backend failures are unavailable and static resources reject writes', async () => {
    const response = await worker.fetch(new Request(origin + '/api/supervidplayer/home'), {
        BETA_BACKEND: { fetch() { throw new Error('Unavailable'); } },
    });
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { error: 'unavailable' });
    assert.equal((await worker.fetch(new Request(origin + '/', { method: 'POST' }), {})).status, 405);
});

test('every address opens the new player, and /classic switches to /supervidplayer-classic and back', async () => {
    const site = 'https://supervidplayer.net', studio = 'https://studio.supervidplayer.net', env = { ASSETS: { fetch: request => new Response(new URL(request.url).pathname) } };
    const open = (address, headers = {}) => worker.fetch(new Request((address.startsWith('http') ? '' : site) + address, { headers }), env);
    const goes = async (address, to, headers) => { const response = await open(address, headers); assert.equal(response.status, 302, address); assert.equal(response.headers.get('Location'), to, address); assert.match(response.headers.get('Cache-Control'), /no-store/); return response; };
    const opens = async (address, page, headers) => { const response = await open(address, headers); assert.equal(response.status, 200, address + ' ' + response.headers.get('Location')); assert.equal(await response.text(), page, address); };
    const Cookie = 'a=1; svp-player=classic';
    const pages = [['/', ''], ['/index.html', ''], ['/home', ''], ['/?tab=news', '?tab=news'], ['/watch?v=3&t=5', 'watch/?v=3&t=5'], ['/shorts', 'shorts/'], ['/search?q=a+b', 'search/?q=a+b'], ['/@sam', 'channel/?c=%40sam'], ['/channel?id=7&tab=videos', 'channel/?c=7&tab=videos'],
        ['/channel/7', 'channel/?c=7'], ['/channel/?id=7', 'channel/?c=7'], ['/playlist?list=WL', 'playlists/?list=WL'], ['/game/minecraft', 'explore/?topic=game&game=minecraft'], ['/games', 'explore/?topic=games'], ['/trending', 'explore/?topic=trending'], ['/settings', 'settings/'], ['/report-history', 'report-history/'],
        ['/studio', 'studio/'], ['/studio/content', 'studio/content/'], ['/studio/Content/drafts?channel=a', 'studio/content/?channel=a&at=drafts'], ['/studio/video/7/analytics', 'studio/video/?id=7&at=analytics'], ['/studio/subtitles/7', 'studio/subtitles/?id=7'], ['/studio/?upload=1', 'studio/?upload=1']];
    // supervidplayer.net and video.munetios.com, with and without /supervidplayer, which Classic's shared links use too
    for (const host of [site, origin]) for (const [address, to] of pages) for (const start of ['', '/supervidplayer', '/supervidplayer-classic']) await goes(host + start + address, host + '/supervidplayer-new/' + to);
    for (const host of [site, origin]) { await goes(host + '/supervidplayer', host + '/supervidplayer-new/'); await goes(host + '/supervidplayer/guidelines/?lang=fr', host + '/supervidplayer-new/guidelines/?lang=fr'); await opens(host + '/supervidplayer-new/watch/', '/supervidplayer-new/watch/'); }
    // Embeds on other websites, also in a browser that chose Classic
    for (const headers of [{}, { Cookie }]) await goes('/supervidplayer/embed/?v=3&autoplay=1&t=9', site + '/supervidplayer-new/embed/?v=3&autoplay=1&t=9', headers);
    // Studio's own address
    for (const [address, to] of [['/', ''], ['/index.html', ''], ['/?channel=a', '?channel=a'], ['/studio/content', 'content/'], ['/supervidplayer/studio/content?channel=a', 'content/?channel=a'], ['/supervidplayer-new/studio/audio/', 'audio/']]) await goes(studio + address, site + '/supervidplayer-new/studio/' + to);
    await goes(studio + '/watch?v=3', site + '/supervidplayer-new/watch/?v=3'); await goes(studio + '/supervidplayer/home', site + '/supervidplayer-new/');
    // Classic, and what it remembers
    const chosen = await goes('/classic', site + '/supervidplayer-classic/?player=classic');
    assert.match(chosen.headers.get('Set-Cookie'), /^svp-player=classic; Path=\/; Max-Age=31536000; .*Secure; Domain=supervidplayer\.net$/);
    assert.doesNotMatch((await goes(origin + '/classic', origin + '/supervidplayer-classic/?player=classic')).headers.get('Set-Cookie'), /Domain/);
    await goes('/classic/watch?v=3', site + '/supervidplayer-classic/watch?v=3&player=classic'); await goes('/classic/nothing', site + '/supervidplayer-classic/?player=classic'); await goes('/classic//evil.example', site + '/supervidplayer-classic/?player=classic');
    // The address says it only until the cookie does, and for good where cookies are blocked
    await goes('/supervidplayer-classic/watch?v=3&player=classic', site + '/supervidplayer-classic/watch?v=3', { Cookie }); await goes('/supervidplayer-classic/?player=classic', site + '/supervidplayer-classic/', { Cookie });
    for (const host of [site, origin]) await opens(host + '/supervidplayer-classic/watch?v=3&player=classic', '/supervidplayer-classic/');
    await goes('/supervidplayer-classic/studio/?player=classic', studio + '/supervidplayer-classic/studio/?player=classic');
    await goes('/watch?v=3&player=classic', site + '/supervidplayer-new/watch/?v=3&player=classic');
    const checks = await open('/supervidplayer-classic/watch?v=3', { 'Sec-Fetch-Site': 'same-origin', 'Sec-Fetch-Dest': 'document' });
    assert.equal(new URL(checks.headers.get('Location')).searchParams.get('continue'), '/supervidplayer-classic/watch?v=3&player=classic');
    for (const host of [site, origin]) {
        for (const start of ['', '/supervidplayer']) { await goes(host + start + '/', host + '/supervidplayer-classic/', { Cookie }); await goes(host + start + '/watch?v=3', host + '/supervidplayer-classic/watch?v=3', { Cookie }); }
        for (const page of ['', 'home', 'watch?v=3', '@sam', 'game/minecraft', 'settings']) await opens(host + '/supervidplayer-classic/' + page, '/supervidplayer-classic/', { Cookie });
    }
    await goes('/supervidplayer-classic/studio/content', studio + '/supervidplayer-classic/studio/content', { Cookie }); await goes('/studio', studio + '/supervidplayer-classic/studio', { Cookie }); await goes(studio + '/', studio + '/supervidplayer-classic/studio/', { Cookie });
    await opens(studio + '/supervidplayer-classic/studio/content', '/supervidplayer-classic/studio/', { Cookie }); await opens(origin + '/supervidplayer-classic/studio/content', '/supervidplayer-classic/studio/', { Cookie });
    await goes(studio + '/supervidplayer-classic/home', site + '/supervidplayer-classic/home', { Cookie });
    // Someone whose browser blocks cookies keeps Classic while moving around in it
    await opens('/supervidplayer-classic/', '/supervidplayer-classic/', { 'Sec-Fetch-Site': 'same-origin' }); await goes('/supervidplayer-classic/', site + '/supervidplayer-new/', { 'Sec-Fetch-Site': 'cross-site' });
    assert.match((await goes('/classic/off', site + '/supervidplayer-new/', { Cookie })).headers.get('Set-Cookie'), /^svp-player=; Path=\/; Max-Age=0;/);
    // The apps keep Classic's pages where they were, also when their service worker asks with the plain web view name
    const wv = 'Mozilla/5.0 (Linux; Android 16; Pixel; wv) Chrome/133.0 Mobile Safari/537.36';
    for (const agent of [wv + ' SuperVidPlayer/1.0.1', 'Mozilla/5.0 SuperVidPlayer/1.0.1', wv]) for (const page of ['', 'home', 'watch?v=3']) await opens('/supervidplayer/' + page, '/supervidplayer/', { 'User-Agent': agent });
    await opens('/', '/supervidplayer/', { 'User-Agent': wv + ' SuperVidPlayer/1.0.1' }); await opens(studio + '/supervidplayer/studio/content', '/supervidplayer/studio/', { 'User-Agent': wv + ' SuperVidPlayer/1.0.1' });
    await goes('/supervidplayer/watch?v=3', site + '/supervidplayer-new/watch/?v=3', { 'User-Agent': wv + ' [FB_IAB/FB4A;FBAV/500.0]' });
});

test('new browser navigations use the Munetios handoff once while signed-in requests stay direct', async () => {
    for (const host of ['supervidplayer.net', 'studio.supervidplayer.net']) {
        const response = await worker.fetch(new Request('https://' + host + '/supervidplayer-classic/' + (host.startsWith('studio') ? 'studio/' : ''), { headers: { 'Sec-Fetch-Dest': 'document', Cookie: 'svp-player=classic' } }), {});
        assert.equal(response.status, 302);
        assert.equal(new URL(response.headers.get('Location')).pathname, '/api/auth/svp-sso/start');
        for (const Cookie of ['__Host-svp-sso-checked=1', '__Secure-munetios-shared-session=fixture']) {
            const direct = await worker.fetch(new Request('https://' + host + '/supervidplayer-classic/' + (host.startsWith('studio') ? 'studio/' : ''), { headers: { 'Sec-Fetch-Dest': 'document', Cookie: Cookie + '; svp-player=classic' } }), { ASSETS: { fetch: () => new Response('app') }, BETA_BACKEND: { fetch: () => new Response(null, { status: 204 }) } });
            assert.equal(direct.status, 200);
        }
    }
});

test('the new player’s pages check for a Munetios sign-in, and its files and embeds don’t', async () => {
    const env = { ASSETS: { fetch: () => new Response('app') } };
    const open = (path, dest = 'document') => worker.fetch(new Request('https://supervidplayer.net' + path, { headers: { 'Sec-Fetch-Dest': dest } }), env);
    for (const path of ['/supervidplayer-new/', '/supervidplayer-new/watch/?v=11&t=5', '/supervidplayer-new/channel?c=@some.one', '/supervidplayer-new/studio/content/', '/supervidplayer-new/signin/?continue=%2F', '/supervidplayer-new/account/']) {
        const response = await open(path), start = new URL(response.headers.get('Location'));
        assert.equal(response.status, 302, path); assert.equal(start.pathname, '/api/auth/svp-sso/start');
        assert.equal(start.searchParams.get('continue'), path);
    }
    for (const path of ['/supervidplayer-new/embed/?v=11', '/supervidplayer-new/embed?v=11', '/supervidplayer-new/sw.js', '/supervidplayer-new/components/home.html', '/supervidplayer-new/?svp-signin=skipped']) assert.equal((await open(path)).status, 200, path);
    assert.equal((await open('/supervidplayer-new/', 'iframe')).status, 200);
    assert.equal((await open('/supervidplayer-new/', 'empty')).status, 200);
});

test('blocked cookies open the requested page signed out instead of an error or a loop', async () => {
    const hex = 'a'.repeat(64);
    for (const site of ['https://supervidplayer.net', 'https://studio.supervidplayer.net']) for (const agent of ['Desktop', 'Android Chrome']) for (const player of site.includes('studio') ? ['supervidplayer'] : ['supervidplayer', 'supervidplayer-new']) {
        const page = player === 'supervidplayer-new' ? '/supervidplayer-new/watch/?v=11&t=5' : site.includes('studio') ? '/supervidplayer-classic/studio/' : '/supervidplayer-classic/watch?v=11&t=5';
        const env = {
            ASSETS: { fetch: () => new Response('<!doctype html><html><head><title>x</title>', { headers: { 'Content-Type': 'text/html' } }) },
            BETA_BACKEND: { fetch(request) {
                const url = new URL(request.url);
                if (url.pathname.endsWith('/start')) return new Response(null, { status: 303, headers: { Location: origin + '/api/auth/svp-sso/authorize?target=' + encodeURIComponent(site) + '&state=' + hex + '&challenge=' + hex, 'Set-Cookie': 'state=1' } });
                if (url.pathname.endsWith('/authorize')) return new Response(null, { status: 303, headers: { Location: site + '/api/auth/svp-sso/callback?state=' + hex + '&code=' + hex } });
                return Response.json({ error: 'invalidRequest' }, { status: 400 });
            } },
        };
        let address = site + page, response, hops = 0;
        do {
            response = await worker.fetch(new Request(address, { headers: { 'Sec-Fetch-Dest': 'document', 'User-Agent': agent, ...(player === 'supervidplayer' && { Cookie: 'svp-player=classic' }) } }), env);
            if (response.status >= 300 && response.status < 400) address = response.headers.get('Location');
        } while (response.status >= 300 && response.status < 400 && ++hops < 10);
        assert.equal(response.status, 200);
        assert.equal(hops, 4);
        const opened = new URL(address);
        assert.equal(opened.searchParams.get('svp-signin'), 'skipped');
        opened.searchParams.delete('svp-signin');
        assert.equal(opened.href, site + page);
        assert.match(await response.text(), /<head><script>.*replaceState/);
    }
});

test('a failed sign-in check only returns to a page on the same site', async () => {
    const site = 'https://supervidplayer.net';
    const env = { BETA_BACKEND: { fetch: () => Response.json({ error: 'invalidRequest' }, { status: 400 }) } };
    for (const page of ['//evil.example', 'https://evil.example', '/\\evil.example', '/api/auth/signout', '/x/../api/auth', '']) {
        const response = await worker.fetch(new Request(site + '/api/auth/svp-sso/callback?state=x&continue=' + encodeURIComponent(page)), env);
        assert.equal(response.status, 400, page);
    }
});

test('the offline worker may cover the whole site, and no other file can', async () => {
    const env = { ASSETS: { fetch: () => new Response('', { headers: { 'Content-Type': 'text/javascript' } }) } };
    const allowed = async path => (await worker.fetch(new Request(origin + path), env)).headers.get('Service-Worker-Allowed');
    assert.equal(await allowed('/supervidplayer/svp-sw.js'), '/');
    assert.equal(await allowed('/supervidplayer-classic/svp-sw.js'), '/');
    assert.equal(await allowed('/supervidplayer/svp-offline.js'), null);
});

test('a managed account whose organization turned SuperVidPlayer off gets the Admin Console page', async () => {
    // Every page the new player has, from its folders, so a new one can't be forgotten
    const folder = new URL('../supervidplayer-new/', import.meta.url);
    const newPages = readdirSync(folder, { recursive: true }).map(name => name.replaceAll('\\', '/')).filter(name => /(?:^|\/)index\.html$/.test(name) && !/^sign(?:in|up)\//.test(name))
        .flatMap(name => ['/supervidplayer-new/' + name, '/supervidplayer-new/' + name.slice(0, -10), ('/supervidplayer-new/' + name.slice(0, -10)).slice(0, -1)]);
    assert.ok(newPages.length > 90);
    const run = (status, { path = '/supervidplayer-classic/', cookie = '__Secure-munetios-shared-session=a' } = {}) => {
        const asked = [];
        const env = {
            ASSETS: { fetch: () => new Response('SuperVidPlayer', { headers: { 'Content-Type': 'text/html' } }) },
            BETA_BACKEND: { fetch: request => { asked.push(request.url); if (!status) throw new Error('down'); return new Response(null, { status }); } },
        };
        return worker.fetch(new Request(origin + path, { headers: cookie ? { Cookie: cookie + '; svp-player=classic' } : {} }), env).then(response => ({ response, asked }));
    };
    for (const path of ['/supervidplayer-classic/', '/supervidplayer-classic/watch?v=1', '/supervidplayer-classic/studio/content',
        '/supervidplayer-new/embed/?v=1', '/supervidplayer-new/embed?v=1', '/supervidplayer-new/embed/index.html?v=1', '/supervidplayer-new//embed/?v=1', ...newPages]) {
        const { response, asked } = await run(403, { path });
        assert.equal(response.status, 302, path);
        assert.equal(response.headers.get('Location'), 'https://admin.munetios.com/admin/off?app=supervidplayer');
        assert.equal(asked[0], origin + '/api/admin/v1/access/check?app=supervidplayer');
    }
    // An outage isn't a refusal: the page opens, and the API keeps enforcing the rules
    assert.equal((await run(0)).response.status, 200);
    assert.equal((await run(503)).response.status, 200);
    assert.equal((await run(403, { cookie: 'munetios_session=a' })).response.status, 302);
    assert.equal((await run(204)).response.status, 200);
    assert.equal((await run(401)).response.status, 200);
    assert.equal((await run(403, { path: '/supervidplayer/svp-shell.js' })).response.status, 200);
    for (const path of ['/supervidplayer-new/bootstrap.js', '/supervidplayer-new/sw.js', '/supervidplayer-new/components/home.html', '/supervidplayer-new/assets/supervidplayer-logo.png', '/supervidplayer-new/signin/', '/supervidplayer-new/signup', '/supervidplayer-new-other/']) {
        const { response, asked } = await run(403, { path });
        assert.equal(response.status, 200, path); assert.equal(asked.length, 0, path);
    }
    for (const path of ['/supervidplayer-new/', '/supervidplayer-new/watch/?v=1']) for (const status of [0, 204]) assert.equal((await run(status, { path })).response.status, 200);
    const signedOut = await run(403, { path: '/supervidplayer-new/', cookie: '' });
    assert.equal(signedOut.response.status, 200); assert.equal(signedOut.asked.length, 0);
});

test('Android SSO returns the validated callback to the app without bypassing redemption', async () => {
    const state = 'a'.repeat(64), code = 'b'.repeat(64);
    const callback = 'https://supervidplayer.net/api/auth/svp-sso/callback?state=' + state + '&code=' + code;
    const authorize = origin + '/api/auth/svp-sso/authorize?android=1&state=' + state;
    const run = (url, status, location = callback, agent = 'Android Firefox') => worker.fetch(
        new Request(url, { headers: { 'User-Agent': agent, 'Sec-Fetch-Dest': 'document' } }),
        { BETA_BACKEND: { fetch: () => new Response(null, { status, headers: { Location: location } }) } });
    const page = await run(authorize, 303);
    assert.equal(page.status, 200);
    assert.equal(page.headers.get('location'), null);
    assert.equal(page.headers.get('referrer-policy'), 'no-referrer');
    const html = await page.text();
    assert.ok(html.includes('code=' + code + '&amp;fromBrowser=1#Intent;scheme=https;package=net.supervidplayer.app;end'));
    assert.match(html, /location.replace/);
    assert.ok(html.includes('https://api.munetios.com/beautiful-css/beautiful.css'));
    assert.ok(html.includes('class="liquid-glass"'));
    assert.ok(html.includes('munetios-ui-v4-font.ttf'));
    assert.doesNotMatch(html, /system-ui|beacon|cloudflareinsights/i);
    assert.match(page.headers.get('cache-control'), /no-transform/);
    const policy = page.headers.get('content-security-policy');
    assert.ok(policy.includes("connect-src 'none'"));
    assert.ok(policy.includes('font-src https://api.munetios.com'));
    assert.ok(policy.includes('style-src https://api.munetios.com'));
    assert.doesNotMatch(await (await run(callback, 400)).text(), /location.replace/);
    assert.equal((await run(callback, 400)).status, 200);
    assert.equal((await run(callback, 303)).status, 303);
    assert.equal((await run(callback, 400, callback, 'Android; wv)')).status, 303);
    assert.equal((await run(callback + '&code=bad', 400)).status, 303);
    assert.equal((await run(authorize, 303, callback.replace(state, code))).status, 303);
    assert.equal((await run(authorize.replace('android=1', 'android=0'), 303)).status, 303);
});

test('legacy app keeps verifier, opens browser and receives a network route within the installed intent filter', async () => {
    const site = 'https://supervidplayer.net';
    const state = 'a'.repeat(64), challenge = 'c'.repeat(64), code = 'b'.repeat(64);
    const auth = origin + '/api/auth/svp-sso/authorize?state=' + state + '&challenge=' + challenge + '&target=' + site;
    const callback = site + '/api/auth/svp-sso/callback?state=' + state + '&code=' + code;
    const run = (url, app, location) => worker.fetch(new Request(url, { headers: {
        'User-Agent': app ? 'Android; wv) SuperVidPlayer/1.0.0' : 'Android Firefox', 'Sec-Fetch-Dest': 'document'
    } }), { BETA_BACKEND: { fetch() {
        assert.ok(location);
        return new Response(null, {status:303, headers:{Location:location,'Set-Cookie':'test=1; HttpOnly'}});
    } } });
    const start = site + '/api/auth/svp-sso/start';
    assert.equal((await run(start + '?native=1', true, auth)).status, 303);
    const waiting = await run(start, true, auth);
    assert.equal(waiting.headers.get('set-cookie'), 'test=1; HttpOnly');
    const link = html => html.match(/id="app" href="([^"]+)"/)[1].replaceAll('&amp;', '&');
    const browser = link(await waiting.text());
    assert.ok(browser.endsWith('android=legacy'));
    const intent = link(await (await run(browser, false, callback)).text());
    assert.ok(intent.startsWith('intent://supervidplayer.net/supervidplayer/android-return.html?'));
    const route = intent.split('#')[0].replace('intent:', 'https:');
    assert.equal((await run(route, true)).headers.get('location'), callback);
    assert.equal((await run(route, false)).status, 200);
    // The app's service worker asks with the plain web view name and no document destination
    const throughServiceWorker = await worker.fetch(new Request(route, { headers: { 'User-Agent': 'Mozilla/5.0 (Linux; Android 16; Pixel; wv) Chrome/133.0 Mobile Safari/537.36' } }), {});
    assert.equal(throughServiceWorker.status, 303);
    assert.equal(throughServiceWorker.headers.get('location'), callback);
    assert.equal((await run(route + '&state=bad', true)).status, 400);
});

test('a browser in desktop mode still returns the sign-in to the app', async () => {
    const state = 'a'.repeat(64), code = 'b'.repeat(64), query = '?state=' + state + '&code=' + code;
    const headers = { 'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) Chrome/140.0 Safari/537.36' };
    const env = { BETA_BACKEND: { fetch: () => new Response(null, { status: 303, headers: { Location: 'https://supervidplayer.net/api/auth/svp-sso/callback' + query } }) } };
    const authorize = origin + '/api/auth/svp-sso/authorize?state=' + state;
    const page = await worker.fetch(new Request(authorize + '&android=legacy', { headers }), env);
    assert.equal(page.status, 200);
    assert.match(await page.text(), /intent:\/\/supervidplayer\.net\/supervidplayer\/android-return\.html/);
    assert.equal((await worker.fetch(new Request('https://supervidplayer.net/supervidplayer/android-return.html' + query, { headers }), {})).status, 200);
    // An ordinary desktop sign-in keeps its redirect
    assert.equal((await worker.fetch(new Request(authorize, { headers }), env)).status, 303);
});

test('an expired sign-in link in the app opens Home instead of raw error text', async () => {
    const run = agent => worker.fetch(new Request('https://supervidplayer.net/api/auth/svp-sso/callback?state=' + 'a'.repeat(64), { headers: { 'User-Agent': agent } }),
        { BETA_BACKEND: { fetch: () => Response.json({ error: 'invalidRequest' }, { status: 400 }) } });
    const app = await run('Android; wv) SuperVidPlayer/1.0.0');
    assert.equal(app.status, 303);
    assert.equal(app.headers.get('location'), 'https://supervidplayer.net/supervidplayer/home?svp-signin=skipped');
    assert.equal((await run('Firefox')).headers.get('location'), 'https://supervidplayer.net/supervidplayer/home?svp-signin=skipped');
});
