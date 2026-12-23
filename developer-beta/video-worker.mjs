import { svpPage } from './svp-pages.mjs';

const privateHeaders = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };

export function videoAssetPath(pathname) {
    if (pathname === '/' || pathname === '/index.html') return '/supervidplayer/';
    return svpPage(pathname) || pathname;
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
