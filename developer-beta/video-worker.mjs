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
    headers.set('Cache-Control', 'private, no-store');
    headers.set('Referrer-Policy', 'no-referrer');
    headers.set('Content-Security-Policy', "default-src 'none'; base-uri 'none'; frame-ancestors 'none'; style-src 'unsafe-inline'; script-src 'nonce-" + nonce + "'");
    return new Response(`<!doctype html><html lang="en"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>SuperVidPlayer sign-in</title><style>body{color-scheme:light dark;background:Canvas;color:CanvasText;font:18px/1.5 system-ui;margin:12vh auto;padding:24px;max-width:28em}h1{font-weight:300}a{color:inherit}#app{display:inline-block;background:#6626a7;color:white;padding:12px 22px;border-radius:32px;text-decoration:none}</style>
<h1>Finish signing in</h1><p>Return to SuperVidPlayer on this device to finish signing in. If the link has expired, start again in the app.</p>
<a id="app" href="${href}">Open SuperVidPlayer</a><p><a href="https://supervidplayer.net/api/auth/svp-sso/start?continue=/supervidplayer/home">Sign in on the web</a></p>
${appRequest ? '<script nonce="' + nonce + '">location.replace(document.getElementById("app").href)</script>' : ''}</html>`, { headers });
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
