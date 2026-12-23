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
export function svpPage(pathname) {
    if (STUDIO.some(pattern => pattern.test(pathname))) return '/supervidplayer/studio/';
    if (APP.some(pattern => pattern.test(pathname))) return '/supervidplayer/';
    return null;
}
