// Made from developer-beta/svp-pages.mjs and svp-addresses.mjs by scripts/sync-supervidplayer-new-pages.cjs. Change those instead.
self.playerAddress = (() => {
// SuperVidPlayer's page addresses on Cloudflare: each one opens the app's page (or Studio's), as server.js does locally.
const STUDIO = [
    /^\/supervidplayer\/studio\/?$/i,
    /^\/supervidplayer\/studio\/(?:dashboard|analytics|community|create-channel|audio|ask|live)\/?$/i,
    /^\/supervidplayer\/studio\/moderation(?:\/[^/]+)?\/?$/i,
    /^\/supervidplayer\/studio\/(?:content|customization|settings|copyright|subtitles)(?:\/[^/]+)?\/?$/i,
    /^\/supervidplayer\/studio\/video(?:\/[^/]+(?:\/[^/]+)?)?\/?$/i,
];
const APP = [
    /^\/supervidplayer\/game\/[^/]+\/?$/i,
    /^\/supervidplayer\/(?:home|search|settings|followers|playlists|playlist|downloads|shorts|trending|leaderboard|music|gaming|games|live|podcasts|learning|news|history|clips|liked|report-history|watch|channel)\/?$/i,
    /^\/supervidplayer\/channel\/[^/]+\/?$/i,
    /^\/supervidplayer\/@[^/]+\/?$/i,
];
function svpPage(pathname) {
    if (STUDIO.some(pattern => pattern.test(pathname))) return '/supervidplayer/studio/';
    if (APP.some(pattern => pattern.test(pathname))) return '/supervidplayer/';
    return null;
}
// Which SuperVidPlayer an address opens: the new player (/supervidplayer-new/), or Classic (/supervidplayer-classic/) in a browser
// where someone chose it. Used by video-worker.mjs on Cloudflare and by server.js on this computer.
//
// /supervidplayer/… and the short addresses (/, /watch, /@name…) belong to whichever player is chosen. The files in /supervidplayer/
// stay where they are: both players and the apps load them. The Android, TV and iOS apps are made for Classic's own pages there.

const NEW = '/supervidplayer-new/', CLASSIC = '/supervidplayer-classic';
const OLD = '/supervidplayer';
const choseClassic = cookies => /(?:^|;\s*)svp-player=classic(?:;|$)/.test(cookies || '');
const choice = (value, hostname) => `svp-player=${value}; Path=/; Max-Age=${value ? 31536000 : 0}; SameSite=Lax${hostname === 'localhost' ? '' : '; Secure'}${/(?:^|\.)supervidplayer\.net$/.test(hostname) ? '; Domain=supervidplayer.net' : ''}`;

// Where the browser blocks cookies, the choice can't be kept, so Classic's first address says it: ?player=classic. Browsers that
// keep the cookie go on to the same address without it.
const CHOSEN = 'player';
const choosesClassic = search => new URLSearchParams(search).get(CHOSEN) === 'classic';
function withChoice(address) { const url = new URL(address); url.searchParams.set(CHOSEN, 'classic'); return url.href; }
const withoutChoice = search => { const query = new URLSearchParams(search); query.delete(CHOSEN); return query.size ? '?' + query : ''; };

/** An address without its player ("/watch", "/studio/content", "/"), or null when it's not one of the pages. */
function pageOf(pathname) {
    const rest = (/^\/supervidplayer(?:-classic)?(\/.*)?$/i.exec(pathname)?.[1] ?? (/^\/supervidplayer(?:-classic)?$/i.test(pathname) ? '/' : pathname)).replace(/\/index\.html$/i, '/');
    return rest === '/' || svpPage(OLD + rest) || rest !== pathname && /^\/(?:guidelines|embed)\/?$/i.test(rest) ? rest : null;
}
const isStudio = page => /^\/studio(?:\/|$)/i.test(page);

const TOPICS = { trending: 'trending', leaderboard: 'trending', music: 'music', gaming: 'gaming', games: 'games', live: 'live', podcasts: 'podcasts', learning: 'learning', news: 'news' };
/** The same page in the new player. */
function inNew(page, search) {
    const query = new URLSearchParams(search), to = (name, values = query) => { const text = new URLSearchParams(values).toString(); return NEW + name + (text && '?' + text); };
    const [name = '', ...parts] = page.slice(1).replace(/\/$/, '').split('/'), id = parts[0] || '', key = name.toLowerCase();
    if (key === 'studio') {
        const [section = '', ...rest] = parts;
        const video = ['video', 'subtitles'].includes(section.toLowerCase()) ? rest.shift() : '';
        if (video) query.set('id', video);
        if (rest[0]) query.set('at', rest[0]);
        return to('studio/' + (section && section.toLowerCase() + '/'));
    }
    if (!key || key === 'home') return to('');
    if (name.startsWith('@')) return to('channel/', { c: name });
    if (key === 'channel') return to('channel/', { c: id || query.get('id') || query.get('c') || '', ...(query.has('tab') && { tab: query.get('tab') }) });
    if (key === 'playlist') return to('playlists/');
    if (key === 'game') return to('explore/', { topic: 'game', game: id });
    if (Object.hasOwn(TOPICS, key)) return to('explore/', { topic: TOPICS[key] });
    return to(key + '/');
}

/** Where a page address goes, or null when it opens right there (or isn't a page).
 *  "inSite": the person came from a page of this site, so Classic stays Classic also when the browser blocks cookies. */
function playerAddress(url, pathname, { classic = false, inSite = false } = {}) {
    const studioHost = url.hostname === 'studio.supervidplayer.net', ownSite = /(?:^|\.)supervidplayer\.net$/.test(url.hostname);
    // Everything of the new player is on supervidplayer.net, its Studio too, so settings and unfinished uploads are the same ones
    const site = ownSite ? 'https://supervidplayer.net' : url.origin;
    if (studioHost && /^\/supervidplayer-new(?:\/(?:[^/]+\/)*(?:[^/.]+|index\.html)?)?$/.test(pathname)) return site + pathname + url.search;
    let page = pageOf(pathname);
    if (page === null) return null;
    if (studioHost && page === '/' && !/^\/supervidplayer/i.test(pathname)) page = '/studio/';
    const here = /^\/supervidplayer-classic(?:\/|$)/i.test(pathname);
    // A link someone shared from Classic opens the new player for everyone who didn't choose Classic. So do embeds.
    const said = here && choosesClassic(url.search), search = classic && said ? withoutChoice(url.search) : url.search;
    if (!(classic || here && (inSite || said)) || /^\/embed\/?$/i.test(page)) return site + inNew(page, search);
    const host = ownSite && isStudio(page) ? 'https://studio.supervidplayer.net' : site;
    const location = host + CLASSIC + page + search;
    return search === url.search && here && host === url.origin && page === pathname.slice(CLASSIC.length) ? null : location;
}

/** /classic opens Classic and remembers it, and /classic/off forgets it: { location, cookie }, or null. */
function classicSwitch(url, pathname) {
    const [, rest] = /^\/classic(\/.*)?$/i.exec(pathname) || [null, null];
    if (rest === null) return null;
    if (/^\/off\/?$/i.test(rest || '')) return { location: new URL(NEW, url).href, cookie: choice('', url.hostname) };
    const page = rest && svpPage(OLD + rest) ? rest : '/';
    return { location: withChoice(new URL(CLASSIC + page + url.search, url)), cookie: choice('classic', url.hostname) };
}
/** The file folder a Classic address is served from, or null: pages open the app's page or Studio's. */
function classicPage(pathname) {
    if (!/^\/supervidplayer-classic\//i.test(pathname)) return null;
    const page = svpPage(OLD + pathname.slice(CLASSIC.length));
    return page && page.replace(OLD, CLASSIC);
}
return playerAddress;
})();
