import { svpPage } from './svp-pages.mjs';
import { choseClassic, classicPage, classicSwitch, playerAddress, withChoice } from './svp-addresses.mjs';

const privateHeaders = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };

export function videoAssetPath(pathname) {
    if (pathname === '/' || pathname === '/index.html') return '/supervidplayer/';
    return classicPage(pathname) || svpPage(pathname) || pathname;
}

// Munetios Admin: a signed-in organization-managed account that may not use SuperVidPlayer (turned off, suspended, or
// 2-Step Verification required first) gets the Admin Console's "turned off" page. The account backend decides, and only its
// refusal (403) blocks the page. When it can't be reached the page still opens, so an outage never tells people their
// organization turned SuperVidPlayer off; the API keeps refusing what the organization doesn't allow.
const offPage = 'https://admin.munetios.com/admin/off?app=supervidplayer';
// The pages it's asked for. Every page of the new player is one, also pages added later; files (scripts, pictures) aren't.
// Sign-in and sign-up stay open in both players, so someone can change to an account that may use SuperVidPlayer.
const newPlayerPage = pathname => /^\/supervidplayer-new(?:\/(?:[^/]+\/)*(?:[^/.]+|index\.html)?)?$/.test(pathname);
function organizationPage(pathname) {
    if (/^\/supervidplayer(?:-classic)?\/(?:$|(?:studio|embed)\/?$)/.test(pathname)) return true;
    return newPlayerPage(pathname) && !/^\/supervidplayer-new\/sign(?:in|up)(?:\/|$)/.test(pathname);
}
// Pages that look for a Munetios sign-in first, when this site doesn't have one yet. Embeds don't: they'd leave the website they're in.
const checksSignIn = pathname => /^\/supervidplayer(?:-classic)?\/(?:studio\/)?$/.test(pathname) || pathname.startsWith('/signin') ||
    newPlayerPage(pathname) && !/^\/supervidplayer-new\/embed(?:\/|$)/.test(pathname);
async function organizationBlocked(request, env, url) {
    const cookies = request.headers.get('Cookie') || '';
    if (!/(?:^|;\s*)(?:__Secure-munetios-shared-session|munetios_session)=/.test(cookies)) return false;
    try {
        const verdict = await env.BETA_BACKEND.fetch(new Request(new URL('/api/admin/v1/access/check?app=supervidplayer', url), {
            headers: { Cookie: cookies, Host: url.host, 'X-Forwarded-Proto': url.protocol.slice(0, -1) },
        }));
        return verdict.status === 403;
    } catch {
        return false;
    }
}

// The new player opens everywhere, and Classic for browsers that chose it with /classic (svp-addresses.mjs).

// The sign-in check needs a short-lived cookie. When the browser blocks cookies, the check can't finish, so the page the
// person asked for travels along in "continue" and opens signed out. "svp-signin=skipped" keeps it from checking again and
// looping; the page removes it from the address before anything else runs.
const signInPaths = '/api/auth/svp-sso/';
const skipped = 'svp-signin';
const skippedScript = '<script>(()=>{const u=new URL(location.href);u.searchParams.delete("' + skipped + '");history.replaceState(history.state,"",u.pathname+u.search+u.hash)})()</script>';
function localPage(value, base) {
    if (!/^\/(?!\/)[^\s\\]*$/.test(value || '')) return null;
    const page = new URL(value, base);
    return page.origin === new URL(base).origin && !/^\/api(?:\/|$)/i.test(page.pathname) ? page : null;
}

function signInStep(url, response) {
    const step = url.pathname.startsWith(signInPaths) ? url.pathname.slice(signInPaths.length) : '';
    // An expired or unfinished sign-in opens Home, where signing in can start again, instead of raw error text
    const page = url.searchParams.get('continue') ?? (step === 'callback' ? '/supervidplayer/home' : null);
    if (!page) return null;
    let location;
    if (step === 'callback' && response.status === 400) {
        location = localPage(page, url.origin);
        location?.searchParams.set(skipped, 'skipped');
    } else if (['start', 'authorize'].includes(step) && response.status === 303) {
        location = new URL(response.headers.get('Location') || '/', url);
        if (location.pathname !== signInPaths + (step === 'start' ? 'authorize' : 'callback')) return null;
        location.searchParams.set('continue', page);
    }
    if (!location) return null;
    const headers = new Headers(response.headers);
    for (const name of ['Content-Type', 'Content-Length', 'Content-Encoding', 'ETag']) headers.delete(name);
    for (const [name, value] of Object.entries(privateHeaders)) headers.set(name, value);
    headers.set('Location', location.href);
    return new Response(null, { status: 303, headers });
}

const appReturnPath = '/supervidplayer/android-return.html';
const playerWebView = request => /SuperVidPlayer\/[^ ]+$/.test(request.headers.get('User-Agent') || '');
// The app's service worker opens /supervidplayer/ pages, and Android sends its requests with the plain web view name, without
// "SuperVidPlayer/x". The callback still checks the state cookie, so any web view may be sent on to it.
const anyWebView = request => playerWebView(request) || /; wv\)/i.test(request.headers.get('User-Agent') || '');
// Web views of other apps (links opened in Facebook or Instagram) aren't the SuperVidPlayer app
const fromApp = request => playerWebView(request) || anyWebView(request) && !/FB_IAB|FBAN|FBAV|Instagram|Line\/|Snapchat|Pinterest|Twitter|TikTok|musical_ly|BytedanceWebview|LinkedInApp|GSA\//i.test(request.headers.get('User-Agent') || '');
function validReturn(params) {
    const valid = key => params.getAll(key).length === 1 && /^[a-f0-9]{64}$/.test(params.get(key));
    return valid('state') && (!params.has('code') || valid('code')) &&
        [...params.keys()].every(key => key === 'state' || key === 'code');
}

function appLanding(request, url) {
    if (url.origin !== 'https://supervidplayer.net' || url.pathname !== appReturnPath) return null;
    if (request.method !== 'GET' || !validReturn(url.searchParams)) return new Response(null, { status: 400, headers: privateHeaders });
    const dest = new URL('/api/auth/svp-sso/callback', url);
    dest.search = url.search;
    if (anyWebView(request)) return new Response(null, { status: 303, headers: {
        ...privateHeaders, Location: dest.href, 'Referrer-Policy': 'no-referrer'
    } });
    return androidReturn(request, dest, new Response(null, { status: 400 }), true) ||
        new Response(null, { status: 400, headers: privateHeaders });
}

// Keep a plain document in the WebView so a returning intent uses location.assign,
// even on APKs whose bundled video router silently ignores non-video paths.
function waitingPage(request, url, response) {
    if (!playerWebView(request) || request.method !== 'GET' || response.status !== 303 ||
        url.origin + url.pathname !== 'https://supervidplayer.net/api/auth/svp-sso/start' ||
        url.searchParams.get('native') === '1') return null;
    const auth = new URL(response.headers.get('Location') || '/', url);
    if (auth.origin + auth.pathname !== 'https://video.munetios.com/api/auth/svp-sso/authorize' ||
        auth.searchParams.get('target') !== url.origin || auth.username || auth.password) return null;
    const link = new URL(auth.pathname, auth.origin);
    for (const key of ['state', 'challenge']) {
        const value = auth.searchParams.get(key);
        if (!/^[a-f0-9]{64}$/.test(value || '')) return null;
        link.searchParams.set(key, value);
    }
    link.searchParams.set('target', url.origin);
    link.searchParams.set('android', 'legacy');
    return signInPage(response, link.href.replaceAll('&', '&amp;'), true, true);
}

// "fromApp": the address itself shows that the app started this sign-in. Browsers on tablets, on foldables, and with
// "Desktop site" on don't say they run on Android, so their name only decides for addresses that don't show it.
function androidReturn(request, url, response, fromApp = false) {
    if (request.method !== 'GET') return null;
    const callback = 'https://supervidplayer.net/api/auth/svp-sso/callback';
    const appRequest = url.origin + url.pathname === 'https://video.munetios.com/api/auth/svp-sso/authorize' &&
        ['1', 'legacy'].includes(url.searchParams.get('android')) && response.status === 303;
    const agent = request.headers.get('User-Agent') || '';
    if (!appRequest && !fromApp && (request.headers.get('Sec-Fetch-Dest') !== 'document' || !/Android/i.test(agent) || /; wv\)/i.test(agent))) return null;
    if (!appRequest && !(url.origin + url.pathname === callback && response.status === 400)) return null;
    const target = appRequest ? new URL(response.headers.get('Location') || '/', url) : url;
    if (target.origin + target.pathname !== callback || target.searchParams.get('state') !== url.searchParams.get('state')) return null;
    const params = target.searchParams;
    if (!validReturn(params)) return null;
    const direct = appRequest && url.searchParams.get('android') === '1';
    const route = direct ? target.pathname : appReturnPath;
    const query = params.toString().replaceAll('&', '&amp;') + (direct ? '&amp;fromBrowser=1' : '');
    const href = 'intent://supervidplayer.net' + route + '?' + query + '#Intent;scheme=https;package=net.supervidplayer.app;end';
    return signInPage(response, href, appRequest, false, 'https://supervidplayer.net' + route + '?' + query);
}

function signInPage(response, href, automatic, waiting, alternate = '') {
    const nonce = crypto.randomUUID();
    const headers = new Headers(response.headers);
    for (const name of ['Location', 'Content-Length', 'Content-Encoding', 'ETag']) headers.delete(name);
    headers.set('Content-Type', 'text/html; charset=utf-8');
    headers.set('Cache-Control', 'private, no-store, no-transform');
    headers.set('Referrer-Policy', 'no-referrer');
    headers.set('Content-Security-Policy', "default-src 'none'; connect-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'; img-src https://supervidplayer.net; font-src https://api.munetios.com; style-src https://api.munetios.com 'nonce-" + nonce + "'; script-src 'nonce-" + nonce + "'");
    return new Response(`<!doctype html>
<html lang="en"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>Finish signing in · SuperVidPlayer</title>
<link rel="preload" href="https://api.munetios.com/fonts/google-sans-flex/munetios-ui-v4-font.ttf" as="font" type="font/ttf" crossorigin>
<link rel="stylesheet" href="https://api.munetios.com/beautiful-css/beautiful.css">
<style nonce="${nonce}">
@font-face{font-family:"Munetios UI v4 Font";src:url("https://api.munetios.com/fonts/google-sans-flex/munetios-ui-v4-font.ttf") format("truetype");font-weight:100 1000;font-display:swap}
*{box-sizing:border-box}
html,body,body *{font-family:"Munetios UI v4 Font",sans-serif!important;font-feature-settings:"ss01" 1}
body{--ink:#2d1839;--soft:#58435f;--accent:#981453;--on:#fff;--base:#fbf6ff;--glow:#e6d6ff;--rose:#ffdbe9;--glass:#ffffff96;--edge:#ffffffcf;margin:0;min-height:100vh;min-height:100svh;padding:clamp(16px,4vw,40px);display:grid;place-items:center;color:var(--ink);font-size:18px;line-height:1.5;background:radial-gradient(ellipse at 10% 15%,var(--glow),transparent 60%),radial-gradient(ellipse at 90% 85%,var(--rose),transparent 60%),var(--base)}
@media(prefers-color-scheme:dark){body{--ink:#fff3fc;--soft:#e0cfe7;--accent:#ffafd3;--on:#4b0027;--base:#140e1c;--glow:#392452;--rose:#451b35;--glass:#21182aab;--edge:#ffffff2e}}
main.liquid-glass{width:min(100%,30rem);padding:clamp(22px,6vw,48px);border-radius:38px;text-align:center;color:var(--ink);background:linear-gradient(145deg,var(--glass),transparent),var(--glass);border:1px solid var(--edge);box-shadow:0 18px 60px #35073f14,inset 0 1px 1px var(--edge);backdrop-filter:blur(2px) saturate(180%)}
header{display:flex;align-items:center;justify-content:center;gap:10px;font-weight:600;font-size:20px}
h1{font-size:clamp(32px,6vw,44px);font-weight:300;letter-spacing:-.035em;line-height:1.13;margin:32px 0 16px}
p{font-weight:400;color:var(--soft);margin:0 auto 28px;text-wrap:pretty}
a{display:block;font-size:18px;font-weight:600;color:var(--accent);padding:13px 12px;border-radius:50px;text-decoration:none}
#app{color:var(--on);background:var(--accent);margin-bottom:6px}
a:focus-visible{outline:3px solid var(--ink);outline-offset:3px}
a:hover{text-decoration:underline;text-underline-offset:4px}
</style></head><body>
<main class="liquid-glass">
<header><img width="38" height="38" alt="" src="https://supervidplayer.net/supervidplayer/assets/supervidplayer-logo.png">SuperVidPlayer</header>
<h1>Finish signing in</h1>
<p>${waiting ? 'Continue in your browser, then return to this app.' : 'Open SuperVidPlayer on this device to continue. If the link has expired, start again in the app.'}</p>
<a id="app" href="${href}">${waiting ? 'Continue in browser' : 'Open SuperVidPlayer'}</a>
${alternate ? '<details><summary>App didn’t open?</summary><p>In Firefox, set Open links in apps to Ask before opening or Always. Then try the link below.</p><a href="' + alternate + '">Try Android App Link</a></details>' : ''}
<a href="https://supervidplayer.net/api/auth/svp-sso/start?continue=/supervidplayer/home">Sign in on the web</a>
</main>
${automatic ? '<script nonce="' + nonce + '">window.addEventListener("load",()=>location.replace(document.getElementById("app").href),{once:true})</script>' : ''}</body></html>`, { headers });
}

export default {
    async fetch(request, env) {
        const url = new URL(request.url);
        if (url.hostname === 'www.supervidplayer.net') {
            url.hostname = 'supervidplayer.net';
            return Response.redirect(url.href, 308);
        }
        // The apps keep Classic's pages in /supervidplayer/
        const app = playerWebView(request) || /^\/supervidplayer(?:\/|$)/.test(url.pathname) && fromApp(request);
        if (app && url.hostname === 'supervidplayer.net' && /^\/supervidplayer\/studio(?:\/|$)/.test(url.pathname) && !/\.[a-z0-9]+$/i.test(url.pathname)) {
            url.hostname = 'studio.supervidplayer.net';
            return Response.redirect(url.href, 308);
        }
        if (app && url.hostname === 'studio.supervidplayer.net' && /^\/supervidplayer(?:\/(?:home|watch|search|shorts|channel|games|game\/[^/]+|@[^/]+))?\/?$/.test(url.pathname)) {
            url.hostname = 'supervidplayer.net';
            return Response.redirect(url.href, 308);
        }
        const landing = appLanding(request, url);
        if (landing) return landing;
        let pathname;
        try {
            pathname = decodeURIComponent(url.pathname).replaceAll('\\', '/').replace(/\/{2,}/g, '/');
        } catch {
            return new Response('Bad request', { status: 400, headers: privateHeaders });
        }
        if (/^\/api(?:\/|$)/i.test(pathname)) {
            const target = new URL(request.url);
            target.pathname = pathname;
            const upstream = /^\/api\/ai\/assist(?:\/|$)/.test(pathname) && env.AI_ASSIST ? env.AI_ASSIST : env.BETA_BACKEND;
            try {
                const result = await upstream.fetch(new Request(target, request));
                const handoff = waitingPage(request, url, result) || androidReturn(request, url, result);
                if (handoff) return handoff;
                const step = request.method === 'GET' && signInStep(url, result);
                if (step) return step;
                const response = new Response(result.body, result);
                for (const [name, value] of Object.entries(privateHeaders)) response.headers.set(name, value);
                return response;
            } catch {
                return Response.json({ error: 'unavailable' }, { status: 503, headers: privateHeaders });
            }
        }
        if (!['GET', 'HEAD'].includes(request.method)) {
            return new Response(null, { status: 405, headers: { ...privateHeaders, Allow: 'GET, HEAD' } });
        }
        const change = classicSwitch(url, pathname);
        if (change) return new Response(null, { status: 302, headers: { ...privateHeaders, Location: change.location, 'Set-Cookie': change.cookie } });
        const location = app ? null : playerAddress(url, pathname, { classic: choseClassic(request.headers.get('Cookie')), inSite: ['same-origin', 'same-site'].includes(request.headers.get('Sec-Fetch-Site')) });
        if (location) return new Response(null, { status: 302, headers: { ...privateHeaders, Location: location } });
        const alias = '/supervidplayer' + pathname;
        if (!pathname.startsWith('/supervidplayer') && svpPage(alias)) {
            url.pathname = alias;
            return Response.redirect(url.href, url.hostname.endsWith('supervidplayer.net') ? 302 : 308); // there it depends on the player chosen
        }
        const target = new URL(request.url);
        target.pathname = url.hostname === 'studio.supervidplayer.net' && (pathname === '/' || pathname === '/index.html') ? '/supervidplayer/studio/' : videoAssetPath(pathname);
        const cookies = request.headers.get('Cookie') || '';
        if (['supervidplayer.net', 'studio.supervidplayer.net'].includes(url.hostname) && request.headers.get('Sec-Fetch-Dest') === 'document' && !url.searchParams.has(skipped) &&
            checksSignIn(target.pathname) &&
            !/(?:^|;\s*)(?:__Secure-munetios-shared-session|munetios_session|__Host-svp-sso-checked)=/.test(cookies)) {
            const start = new URL('/api/auth/svp-sso/start', url);
            // It comes back from another site, so Classic says that it was chosen (svp-addresses.mjs)
            const back = /^\/supervidplayer-classic\//.test(pathname) && !choseClassic(cookies) ? new URL(withChoice(url)) : url;
            start.searchParams.set('continue', back.pathname + back.search);
            return Response.redirect(start.href, 302);
        }
        if (organizationPage(target.pathname) && await organizationBlocked(request, env, url)) {
            return new Response(null, { status: 302, headers: { ...privateHeaders, Location: offPage } });
        }
        const asset = await env.ASSETS.fetch(new Request(target, request));
        const response = new Response(asset.body, asset);
        response.headers.set('X-Content-Type-Options', 'nosniff');
        // The offline worker also covers the root address and short links
        if (/^\/supervidplayer(?:(?:-classic)?\/svp-sw|-new\/sw)\.js$/.test(pathname)) response.headers.set('Service-Worker-Allowed', '/');
        if (pathname.endsWith('.apk') && asset.ok) {
            response.headers.set('Content-Type', 'application/vnd.android.package-archive');
            response.headers.set('Content-Disposition', 'attachment; filename="SuperVidPlayer.apk"');
            response.headers.set('Cache-Control', 'no-cache');
        }
        if (response.headers.get('Content-Type')?.startsWith('text/html')) {
            response.headers.set('Cache-Control', 'no-store, no-transform');
            if (request.method === 'GET' && response.status === 200 && url.searchParams.has(skipped)) {
                for (const name of ['Content-Length', 'ETag']) response.headers.delete(name);
                return new Response((await response.text()).replace(/<head[^>]*>/i, head => head + skippedScript), response);
            }
        }
        return response;
    },
};
