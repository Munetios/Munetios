import { DurableObject } from 'cloudflare:workers';
import photosRoutes from './assets/photos/routes.js';
import { takeWeatherRequest, weatherApiPath, weatherResponse, weatherWindowMs } from './weather-api.mjs';
import { mapsApiPath, mapsResponse } from './maps-api.mjs';

export { MapsTraffic } from './maps-api.mjs';

const noStore = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
const accountsHost = 'accounts.munetios.com';
const denyFraming = "frame-ancestors 'none'";
const drivePageHeaders = {
    'Content-Security-Policy': denyFraming,
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
};
const appRoots = new Map([
    ['write.munetios.com', '/omniwrite'],
    [accountsHost, '/signin'],
    ['calendar.munetios.com', '/calendar'],
    ['photos.munetios.com', '/photos'],
    ['notes.munetios.com', '/supanotes'],
    ['tasks.munetios.com', '/tasks'],
    ['maps.munetios.com', '/maps'],
    ['wiki.munetios.com', '/wiki'],
    ['classroom.munetios.com', '/classroom'],
    ['help.munetios.com', '/help'],
    ['admin.munetios.com', '/admin'],
]);
const sharedAssets = /^\/(?:signin|omniwrite|account|fonts|munetios-ui|shared|blocked|mail|calendar|photos|webfilter|maps|classroom|help|admin)(?:\/|$)|^\/(?:tone\.js|ganetios-logo-icon\.png|munetios-logo(?:-icon)?\.png|404(?:\.html|\.css|-i18n\.js)?)$/;
const weatherAssets = /^\/(?:weather|fonts|munetios-ui)(?:\/|$)|^\/(?:sw\.js|404(?:\.html|\.css|-i18n\.js)?|shared\/(?:offline-(?:shell|register)|munetios-locales|test-error)\.js)$/;
const siteFiles = new Set(['/sitemap.xml', '/robots.txt']);
// Munetios Classroom and the Help Center open at /classroom and /help on every host, including weather.munetios.com,
// with the shared files and APIs they use.
const anyHostApps = /^\/(?:classroom|help|shared|munetios-ui|fonts|omniwrite|drive\/js|drive\/shared|webfilter\/webfilter-engine\.js|signin\/translations\.js|account\/(?:account-(?:i18n|core|menu)\.(?:js|css)|workspace-scope\.js)|api\/(?:classroom|auth|drive\/v1|webfilter))(?:\/|$)|^\/munetios-logo(?:-icon)?\.png$/;

export class WeatherRateLimiter extends DurableObject {
    async fetch() {
        const storage = this.ctx.storage;
        const timestamps = storage.kv.get('requests') || [];
        const { recent, retryAfter } = takeWeatherRequest(timestamps, Date.now());
        if (recent) {
            storage.kv.put('requests', recent);
            if (!timestamps.length) await storage.setAlarm(recent[0] + weatherWindowMs);
        }
        return Response.json({ retryAfter: retryAfter || 0 });
    }

    async alarm() {
        const storage = this.ctx.storage;
        const timestamps = storage.kv.get('requests') || [];
        const expires = timestamps.at(-1) + weatherWindowMs;
        if (expires > Date.now()) await storage.setAlarm(expires);
        else storage.kv.delete('requests');
    }
}

// Munetios for Business and Education: Munetios Search has no Munetios API, so an organization's "Search off" setting
// applies to its page. A signed-in managed account it doesn't allow gets /admin/off instead. The account backend
// decides (204 = allowed, 401 = the session just ended, so the page opens signed out). Fails closed.
async function appPageBlocked(request, env, url, app) {
    // Either session cookie: this host's own, or the one all Munetios hosts share
    if (!/(?:^|;\s*)(?:__Secure-munetios-shared-session|munetios_session)=/.test(request.headers.get('Cookie') || '')) return false;
    const check = new URL('/api/admin/v1/access/check?app=' + app, url);
    try {
        const verdict = await env.BETA_BACKEND.fetch(new Request(check, { method: 'GET', headers: { Cookie: request.headers.get('Cookie'), Host: url.host, 'X-Forwarded-Proto': url.protocol.slice(0, -1) } }));
        // SuperVidPlayer works through outages, and its API enforces the rules, so only a refusal blocks its page
        return app === 'supervidplayer' ? verdict.status === 403 : verdict.status !== 204 && verdict.status !== 401;
    } catch {
        return app !== 'supervidplayer';
    }
}

function unavailable(isApi) {
    if (isApi) return Response.json({ error: 'unavailable' }, { status: 503, headers: noStore });
    return new Response('The Munetios account server is unavailable.', { status: 503, headers: noStore });
}

const site = {
    async fetch(request, env) {
        const url = new URL(request.url);
        let pathname;
        try {
            const canonical = new URL(url.origin);
            canonical.pathname = decodeURIComponent(url.pathname).replaceAll('\\', '/').replace(/\/{2,}/g, '/');
            pathname = canonical.pathname;
        } catch {
            return new Response('Bad request', { status: 400, headers: noStore });
        }
        if (url.hostname === 'beta.munetios.com' && (pathname === '/' || pathname === '/index.html')
            && ['GET', 'HEAD'].includes(request.method) && await appPageBlocked(request, env, url, 'search')) {
            return new Response(null, { status: 302, headers: { ...noStore, Location: '/admin/off?app=search' } });
        }
        if (url.hostname === 'accounts.munetios.com' && pathname === '/supervidplayer-return'
            && ['GET', 'HEAD'].includes(request.method)) {
            return new Response(null, { status: 303, headers: {
                ...noStore, Location: 'https://video.munetios.com/', 'Referrer-Policy': 'no-referrer',
            } });
        }
        const isWeather = url.hostname === 'weather.munetios.com';
        const isWebFilter = url.hostname === 'webfilter.munetios.com';
        if (url.hostname === 'drive.munetios.com' && ['/', '/index.html'].includes(pathname)) {
            url.pathname = '/drive/';
            return Response.redirect(url.href, 308);
        }
        if ((isWeather || url.hostname === 'beta.munetios.com') && weatherApiPath.test(pathname)) {
            url.pathname = pathname;
            return weatherResponse(url, request.method, async () => {
                const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
                const limiter = env.WEATHER_RATE_LIMITER.getByName(ip);
                const result = await limiter.fetch('https://weather-limiter/take', { method: 'POST' });
                if (!result.ok) throw new Error('Weather rate limiter is unavailable');
                return (await result.json()).retryAfter;
            });
        }
        if ((isWeather || isWebFilter) && (pathname === '/index.html' || (isWeather && /^\/weather(?:\/index\.html|\/)?$/.test(pathname)))) {
            url.pathname = '/';
            return Response.redirect(url.href, 308);
        }
        if (pathname === '/favicon.ico' && ['GET', 'HEAD'].includes(request.method)) {
            const icon = appRoots.get(url.hostname);
            const target = new URL(icon === '/maps' ? '/maps/favicon-new.ico' : (icon || '') + '/favicon.ico', url);
            if (icon) {
                const response = await env.ASSETS.fetch(new Request(target, request));
                if (response.status !== 404) return response;
            }
            target.pathname = '/favicon-ganetios.ico';
            return env.ASSETS.fetch(new Request(target, request));
        }
        if (isWeather && !weatherAssets.test(pathname) && !siteFiles.has(pathname) && pathname !== '/' && !anyHostApps.test(pathname)) {
            return new Response('Not found', { status: 404, headers: noStore });
        }
        // Munetios Maps: satellite tiles and live traffic.
        if ((url.hostname === 'maps.munetios.com' || url.hostname === 'beta.munetios.com') && mapsApiPath.test(pathname)) {
            return mapsResponse(request, env, pathname);
        }
        // The new Meals lives at /calendar/meals.
        if (url.hostname === 'calendar.munetios.com' && /^\/new\/meals(?:\/|$)/.test(pathname)) {
            url.pathname = '/calendar/meals/' + pathname.replace(/^\/new\/meals\/?/, '').replace(/^index\.html$/, '');
            return Response.redirect(url.href, 308);
        }
        if (url.hostname === 'calendar.munetios.com' && (pathname === '/new' || pathname === '/new/')) {
            url.pathname = '/';
            return Response.redirect(url.href, 308);
        }
        if (url.hostname === 'write.munetios.com' && (pathname === '/overview/' || pathname === '/overview.html')) {
            url.pathname = '/overview';
            return Response.redirect(url.href, 308);
        }
        if (['mail.munetios.com', 'beta.munetios.com'].includes(url.hostname)
            && ['/emailto', '/emailto/'].includes(pathname) && ['GET', 'HEAD'].includes(request.method)) {
            url.pathname = '/mail/';
            url.searchParams.set('compose', '1');
            return new Response(null, { status: 302, headers: { ...noStore, Location: url.href, 'Referrer-Policy': 'no-referrer' } });
        }
        // Munetios Mail at mail.munetios.com: the root opens Mail, which the account backend serves after its session check.
        if (url.hostname === 'mail.munetios.com' && (pathname === '/' || pathname === '/index.html')) {
            const target = new URL(request.url);
            target.pathname = '/mail/';
            try { return await env.BETA_BACKEND.fetch(new Request(target, request)); } catch { return unavailable(false); }
        }
        if (url.hostname === 'drive.munetios.com' && pathname.startsWith('/cdn/')) {
            try { return await env.BETA_BACKEND.fetch(request); } catch { return unavailable(true); }
        }
        const isApi = /^\/api(?:\/|$)/i.test(pathname);
        const isProtectedPage = /^\/(?:account|mail|webfilter)(?:\/index\.html|\/)?$/i.test(pathname);
        if (!isApi && !isProtectedPage) {
            const root = appRoots.get(url.hostname);
            const target = new URL(request.url);
            const isDriveShare = /^\/drive\/s\/[A-Za-z0-9_-]{43}\/?$/.test(pathname) && ['GET', 'HEAD'].includes(request.method);
            if ((isWeather || isWebFilter) && siteFiles.has(pathname)) target.pathname = (isWeather ? '/weather' : '/webfilter') + pathname;
            else if (isWeather && pathname === '/') target.pathname = '/weather/';
            else if (isWeather && pathname === '/sw.js') target.pathname = '/weather/sw.js';
            else if (isWebFilter && pathname === '/') target.pathname = '/webfilter/welcome';
            else if (isDriveShare) target.pathname = '/drive/share';
            else if (photosRoutes.pathPattern.test(pathname) && ['GET', 'HEAD'].includes(request.method)) target.pathname = '/photos/';
            else if (root && !sharedAssets.test(pathname) && pathname !== root && !pathname.startsWith(root + '/')) target.pathname = root + (pathname === '/index.html' ? '/' : pathname);
            const asset = await env.ASSETS.fetch(target.href === request.url ? request : new Request(target, request));
            if (asset.ok && (isDriveShare || ['/drive/', '/drive/share'].includes(target.pathname))) {
                const response = new Response(asset.body, asset);
                for (const [name, value] of Object.entries(drivePageHeaders)) response.headers.set(name, value);
                if (isDriveShare) response.headers.set('Cache-Control', 'no-store');
                return response;
            }
            if (asset.status !== 404 || !['GET', 'HEAD'].includes(request.method)) return asset;
            const accept = request.headers.get('Accept');
            const destination = request.headers.get('Sec-Fetch-Dest');
            if ((accept && !accept.includes('text/html') && !accept.includes('*/*')) ||
                (destination && destination !== 'document' && destination !== 'iframe')) return asset;
            const page = await env.ASSETS.fetch(new URL('/404', url), { method: request.method });
            if (!page.ok) return asset;
            const response = new Response(page.body, { status: 404, headers: page.headers });
            response.headers.set('Cache-Control', 'no-store, no-transform');
            return response;
        }
        // Munetios AI (Help me write and AI overviews in Mail and OmniWrite) runs in the munetios-ai Worker on Cloudflare
        // Workers AI, reached over a private service binding (entrypoint Assist).
        if (/^\/api\/ai\/assist(?:\/|$)/.test(pathname) && env.AI_ASSIST) {
            try { return await env.AI_ASSIST.fetch(request); } catch { return unavailable(true); }
        }
        // Munetios Mail API (mail-worker) is a separate Worker reached over a service binding.
        if (/^\/api\/mail\/v1(?:\/|$)/.test(pathname) && env.MAIL_API) {
            // Munetios for Business and Education: an organization can turn Mail off for its managed accounts. The account
            // backend decides (204 = allowed), because Mail's Worker doesn't hold organization policies. Fails closed.
            if (request.headers.get('Cookie')) {
                const check = new URL('/api/admin/v1/access/check?app=mail', url);
                let verdict;
                try {
                    verdict = await env.BETA_BACKEND.fetch(new Request(check, { method: 'GET', headers: { Cookie: request.headers.get('Cookie'), Host: url.host, 'X-Forwarded-Proto': url.protocol.slice(0, -1) } }));
                } catch { return unavailable(true); }
                if (verdict.status !== 204) {
                    return new Response(verdict.body, { status: verdict.status, headers: { ...noStore, 'Content-Type': 'application/json' } });
                }
            }
            try { return await env.MAIL_API.fetch(request); } catch { return unavailable(true); }
        }
        try {
            const upstream = await env.BETA_BACKEND.fetch(request);
            const response = new Response(upstream.body, upstream);
            response.headers.set('X-Munetios-Backend', 'd1');
            if (response.headers.get('Content-Type')?.startsWith('text/html')) {
                response.headers.append('Cache-Control', 'no-transform');
            }
            return response;
        } catch {
            return unavailable(isApi);
        }
    },
};

export default {
    async fetch(request, env) {
        const response = await site.fetch(request, env);
        const { hostname, pathname } = new URL(request.url);
        if (hostname !== accountsHost) return response;
        if (pathname === '/account/key-hub' || pathname === '/account/supervidplayer-connect') return response;

        const isHtml = response.headers.get('Content-Type')?.startsWith('text/html');
        const isRedirect = response.status >= 300 && response.status < 400 && response.headers.has('Location');
        if (!isHtml && !isRedirect) return response;
        if (response.headers.get('X-Frame-Options') === 'DENY') return response;

        const protectedResponse = new Response(response.body, response);
        protectedResponse.headers.append('Content-Security-Policy', denyFraming);
        protectedResponse.headers.set('X-Frame-Options', 'DENY');
        return protectedResponse;
    },
};
