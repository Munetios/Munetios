import { svpPage } from './svp-pages.mjs';

const privateHeaders = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };

export function videoAssetPath(pathname) {
    if (pathname === '/' || pathname === '/index.html') return '/supervidplayer/';
    return svpPage(pathname) || pathname;
}

function androidReturn(request, url, response) {
    if (request.method !== 'GET' || request.headers.get('Sec-Fetch-Dest') !== 'document' ||
        !/Android/i.test(request.headers.get('User-Agent') || '') ||
        /; wv\)/i.test(request.headers.get('User-Agent') || '')) return null;
    const callback = 'https://supervidplayer.net/api/auth/svp-sso/callback';
    const appRequest = url.origin + url.pathname === 'https://video.munetios.com/api/auth/svp-sso/authorize' &&
        url.searchParams.get('android') === '1' && response.status === 303;
    if (!appRequest && !(url.origin + url.pathname === callback && response.status === 400)) return null;
    const target = appRequest ? new URL(response.headers.get('Location') || '/', url) : url;
    if (target.origin + target.pathname !== callback || target.searchParams.get('state') !== url.searchParams.get('state')) return null;
    const params = target.searchParams;
    const valid = key => params.getAll(key).length === 1 && /^[a-f0-9]{64}$/.test(params.get(key));
    if (!valid('state') || (params.has('code') && !valid('code')) ||
        [...params.keys()].some(key => key !== 'state' && key !== 'code')) return null;
    const href = 'intent://supervidplayer.net/api/auth/svp-sso/callback?' +
        params.toString().replaceAll('&', '&amp;') + '&amp;fromBrowser=1#Intent;scheme=https;package=net.supervidplayer.app;end';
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
<p>Open SuperVidPlayer on this device to continue. If the link has expired, start again in the app.</p>
<a id="app" href="${href}">Open SuperVidPlayer</a>
<a href="https://supervidplayer.net/api/auth/svp-sso/start?continue=/supervidplayer/home">Sign in on the web</a>
</main>
${appRequest ? '<script nonce="' + nonce + '">location.replace(document.getElementById("app").href)</script>' : ''}</body></html>`, { headers });
}

export default {
    async fetch(request, env) {
        const url = new URL(request.url);
        if (url.hostname === 'www.supervidplayer.net') {
            url.hostname = 'supervidplayer.net';
            return Response.redirect(url.href, 308);
        }
        if (url.hostname === 'supervidplayer.net' && /^\/supervidplayer\/studio(?:\/|$)/.test(url.pathname) && !/\.[a-z0-9]+$/i.test(url.pathname)) {
            url.hostname = 'studio.supervidplayer.net';
            return Response.redirect(url.href, 308);
        }
        if (url.hostname === 'studio.supervidplayer.net' && /^\/supervidplayer(?:\/(?:home|watch|search|shorts|channel|games|game\/[^/]+|@[^/]+))?\/?$/.test(url.pathname)) {
            url.hostname = 'supervidplayer.net';
            return Response.redirect(url.href, 308);
        }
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
                const handoff = androidReturn(request, url, result);
                if (handoff) return handoff;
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
        const alias = '/supervidplayer' + pathname;
        if (!pathname.startsWith('/supervidplayer') && svpPage(alias)) {
            url.pathname = alias;
            return Response.redirect(url.href, 308);
        }
        const target = new URL(request.url);
        target.pathname = url.hostname === 'studio.supervidplayer.net' && (pathname === '/' || pathname === '/index.html') ? '/supervidplayer/studio/' : videoAssetPath(pathname);
        const cookies = request.headers.get('Cookie') || '';
        if (['supervidplayer.net', 'studio.supervidplayer.net'].includes(url.hostname) && request.headers.get('Sec-Fetch-Dest') === 'document' &&
            (target.pathname === '/supervidplayer/' || target.pathname === '/supervidplayer/studio/' || pathname.startsWith('/signin')) &&
            !/(?:^|;\s*)(?:__Secure-munetios-shared-session|munetios_session|__Host-svp-sso-checked)=/.test(cookies)) {
            const start = new URL('/api/auth/svp-sso/start', url);
            start.searchParams.set('continue', url.pathname + url.search);
            return Response.redirect(start.href, 302);
        }
        const asset = await env.ASSETS.fetch(new Request(target, request));
        const response = new Response(asset.body, asset);
        response.headers.set('X-Content-Type-Options', 'nosniff');
        if (pathname.endsWith('.apk') && asset.ok) {
            response.headers.set('Content-Type', 'application/vnd.android.package-archive');
            response.headers.set('Content-Disposition', 'attachment; filename="SuperVidPlayer.apk"');
            response.headers.set('Cache-Control', 'no-cache');
        }
        if (response.headers.get('Content-Type')?.startsWith('text/html')) {
            response.headers.set('Cache-Control', 'no-store, no-transform');
        }
        return response;
    },
};
