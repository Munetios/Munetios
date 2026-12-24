import test from 'node:test';
import assert from 'node:assert/strict';
import worker from './video-worker.mjs';

const origin = 'https://video.munetios.com';

test('SuperVidPlayer custom domain serves Home and www redirects to the primary domain', async () => {
    const response = await worker.fetch(new Request('https://supervidplayer.net/'), {
        ASSETS: { fetch(request) {
            assert.equal(new URL(request.url).pathname, '/supervidplayer/');
            return new Response('SuperVidPlayer', { headers: { 'Content-Type': 'text/html' } });
        } },
    });
    assert.equal(response.status, 200);
    const redirect = await worker.fetch(new Request('https://www.supervidplayer.net/supervidplayer/watch?v=7'), {});
    assert.equal(redirect.status, 308);
    assert.equal(redirect.headers.get('Location'), 'https://supervidplayer.net/supervidplayer/watch?v=7');
    const studio = await worker.fetch(new Request('https://studio.supervidplayer.net/'), {
        ASSETS: { fetch(request) {
            assert.equal(new URL(request.url).pathname, '/supervidplayer/studio/');
            return new Response('Studio');
        } },
    });
    assert.equal(await studio.text(), 'Studio');
    const studioLink = await worker.fetch(new Request('https://supervidplayer.net/supervidplayer/studio/content?channel=a'), {});
    assert.equal(studioLink.headers.get('Location'), 'https://studio.supervidplayer.net/supervidplayer/studio/content?channel=a');
    const homeLink = await worker.fetch(new Request('https://studio.supervidplayer.net/supervidplayer/home'), {});
    assert.equal(homeLink.headers.get('Location'), 'https://supervidplayer.net/supervidplayer/home');
});

test('root and deep links serve the app while assets retain their paths', async () => {
    const cases = new Map([
        ['/', '/supervidplayer/'],
        ['/index.html', '/supervidplayer/'],
        ['/supervidplayer/home', '/supervidplayer/'],
        ['/supervidplayer/watch?v=123', '/supervidplayer/?v=123'],
        ['/supervidplayer/@channel', '/supervidplayer/'],
        ['/supervidplayer/studio/content', '/supervidplayer/studio/'],
        ['/supervidplayer/svp-sw.js', '/supervidplayer/svp-sw.js'],
        ['/fonts/example.woff2', '/fonts/example.woff2'],
    ]);
    for (const [path, expected] of cases) {
        const response = await worker.fetch(new Request(origin + path), {
            ASSETS: { fetch(request) {
                const target = new URL(request.url);
                assert.equal(target.pathname + target.search, expected);
                return new Response('SuperVidPlayer', { headers: { 'Content-Type': 'text/html' } });
            } },
        });
        assert.equal(response.status, 200);
        assert.equal(await response.text(), 'SuperVidPlayer');
        assert.equal(response.headers.get('Cache-Control'), 'no-store, no-transform');
    }
});

test('short page addresses redirect to canonical app URLs', async () => {
    const response = await worker.fetch(new Request(origin + '/watch?v=123'), {});
    assert.equal(response.status, 308);
    assert.equal(response.headers.get('Location'), origin + '/supervidplayer/watch?v=123');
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

test('new browser navigations use the Munetios handoff once while signed-in requests stay direct', async () => {
    for (const host of ['supervidplayer.net', 'studio.supervidplayer.net']) {
        const response = await worker.fetch(new Request('https://' + host + '/', { headers: { 'Sec-Fetch-Dest': 'document' } }), {});
        assert.equal(response.status, 302);
        assert.equal(new URL(response.headers.get('Location')).pathname, '/api/auth/svp-sso/start');
        for (const Cookie of ['__Host-svp-sso-checked=1', '__Secure-munetios-shared-session=fixture']) {
            const direct = await worker.fetch(new Request('https://' + host + '/', { headers: { 'Sec-Fetch-Dest': 'document', Cookie } }), { ASSETS: { fetch: () => new Response('app') }, BETA_BACKEND: { fetch: () => new Response(null, { status: 204 }) } });
            assert.equal(direct.status, 200);
        }
    }
});

test('blocked cookies open the requested page signed out instead of an error or a loop', async () => {
    const hex = 'a'.repeat(64);
    for (const site of ['https://supervidplayer.net', 'https://studio.supervidplayer.net']) for (const agent of ['Desktop', 'Android Chrome']) {
        const page = site.includes('studio') ? '/' : '/supervidplayer/watch?v=11&t=5';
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
            response = await worker.fetch(new Request(address, { headers: { 'Sec-Fetch-Dest': 'document', 'User-Agent': agent } }), env);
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
    assert.equal(await allowed('/supervidplayer/svp-offline.js'), null);
});

test('a managed account whose organization turned SuperVidPlayer off gets the Admin Console page', async () => {
    const run = (status, { path = '/', cookie = '__Secure-munetios-shared-session=a' } = {}) => {
        const asked = [];
        const env = {
            ASSETS: { fetch: () => new Response('SuperVidPlayer', { headers: { 'Content-Type': 'text/html' } }) },
            BETA_BACKEND: { fetch: request => { asked.push(request.url); if (!status) throw new Error('down'); return new Response(null, { status }); } },
        };
        return worker.fetch(new Request(origin + path, { headers: cookie ? { Cookie: cookie } : {} }), env).then(response => ({ response, asked }));
    };
    for (const path of ['/', '/supervidplayer/watch?v=1', '/supervidplayer/studio/content', '/supervidplayer/embed/?v=1']) {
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
    const signedOut = await run(403, { cookie: '' });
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
    assert.equal((await run(callback, 400, callback, 'Android; wv)')).status, 400);
    assert.equal((await run(callback + '&code=bad', 400)).status, 400);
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
    assert.equal((await run(route + '&state=bad', true)).status, 400);
});
