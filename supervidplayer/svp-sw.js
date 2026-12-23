/* SuperVidPlayer service worker: keeps the app shell available offline so downloaded videos can be watched.
 * Only static app files are cached. API responses, media and account data are never cached here
 * (offline media lives in OPFS/IndexedDB, managed by svp-offline.js). */
"use strict";
const CACHE = "svp-shell-v94";
const SHELL = [
  "/supervidplayer/svp-games.js", "/supervidplayer/svp-games-page.js", "/supervidplayer/svp-games-i18n.js", "/supervidplayer/svp-games.css",
  "/supervidplayer/svp-processing-plan.js", "/supervidplayer/svp-processing-i18n.js",
  "/supervidplayer/svp-boot.js", "/supervidplayer/svp-topbar.css", "/supervidplayer/svp-startup-state.css",
  "/supervidplayer/svp-upload-checks-i18n.js",
  "/supervidplayer/svp-embed-share.js", "/supervidplayer/svp-embed-i18n.js", "/supervidplayer/svp-embed.css",
  "/supervidplayer/svp-webfilter.js",
  "/supervidplayer/svp-safety.js", "/supervidplayer/svp-safety-i18n.js",
  "/supervidplayer/svp-thumbnail.js",
  "/supervidplayer/svp-channel-guidelines.js",
  "/supervidplayer/", "/shared/test-error.js", "/supervidplayer/svp-storage.js", "/supervidplayer/svp-entry.js", "/supervidplayer/svp-account.css", "/supervidplayer/svp-posts.css", "/supervidplayer/svp-video.css",
  "/munetios-ui/munetios-ui-v4.css", "/munetios-ui/munetios-ui-v4.js", "/expressive-ui/munetios-expressive-ui-v1.css", "/expressive-ui/munetios-expressive-ui-v1.js",
  "/expressive-ui/expressive-ui-i18n.js", "/account/account-i18n.js", "/fonts/google-sans-flex/munetios-ui-v4-font.ttf",
  "/supervidplayer/svp-i18n.js", "/supervidplayer/svp-discovery-i18n.js", "/supervidplayer/svp-settings-i18n.js", "/supervidplayer/svp-channel-i18n.js", "/supervidplayer/svp-video-i18n.js", "/supervidplayer/svp-video-i18n-2.js", "/supervidplayer/svp-video-i18n-3.js", "/supervidplayer/svp-suggest-i18n.js", "/supervidplayer/svp-uploads.js", "/supervidplayer/svp-comments.js", "/supervidplayer/svp-caption-style.js",
  "/supervidplayer/svp-settings-values.js", "/supervidplayer/svp-progress.js", "/supervidplayer/svp-settings-state.js", "/supervidplayer/svp-follows.js",
  "/supervidplayer/svp-posts.js", "/supervidplayer/svp-overlays.js", "/supervidplayer/svp-history-i18n.js", "/supervidplayer/svp-account.js", "/supervidplayer/svp-more.js", "/supervidplayer/svp-shell.js", "/supervidplayer/svp-pages.js", "/supervidplayer/svp-impressions.js",
  "/supervidplayer/svp-channel.js", "/supervidplayer/svp-channel-editor.js", "/supervidplayer/svp-channel.css", "/supervidplayer/svp-sidebar.js",
  "/supervidplayer/svp-notifications.js", "/supervidplayer/svp-notifications.css", "/supervidplayer/svp-notifications-i18n.js",
  "/tone.js", "/supervidplayer/tonesounds.js",
  "/supervidplayer/svp-mic-sounds.js", "/supervidplayer/svp-voice-search.js", "/supervidplayer/svp-watch-tabs-i18n.js", "/supervidplayer/svp-premiere-i18n.js", "/supervidplayer/svp-live-i18n.js", "/supervidplayer/svp-upload-limits-i18n.js", "/supervidplayer/svp-upload-tips-i18n.js", "/supervidplayer/svp-browser-process.js", "/supervidplayer/svp-process-worker.js", "/supervidplayer/svp-fingerprint.js", "/supervidplayer/vendor/mediabunny.min.mjs", "/supervidplayer/svp-moments-cast-i18n.js", "/supervidplayer/svp-moments.js", "/supervidplayer/svp-caption-translate-i18n.js", "/supervidplayer/svp-vr-party-i18n.js", "/supervidplayer/svp-caption-translate.js", "/supervidplayer/svp-player-vr.js", "/supervidplayer/svp-watch-party.js", "/supervidplayer/svp-upload-limits.js", "/supervidplayer/svp-explore.js", "/supervidplayer/svp-explore.css", "/supervidplayer/svp-live-chat.js", "/supervidplayer/svp-sidebar-followers.js", "/supervidplayer/svp-search-ask.js", "/supervidplayer/svp-short-detect.js", "/supervidplayer/svp-premiere-music.js", "/supervidplayer/svp-search-suggest.js", "/supervidplayer/svp-render.js", "/supervidplayer/svp-errors.js", "/supervidplayer/svp-captions.js",
  "/supervidplayer/svp-player.js", "/supervidplayer/svp-transcript.js", "/supervidplayer/svp-transcript-i18n.js", "/supervidplayer/svp-guest-playlists.js", "/supervidplayer/svp-upload-dialog.js", "/supervidplayer/svp-video-actions.js", "/supervidplayer/svp-offline.js",
  // Keep route components available offline alongside the embedded Watch and Channel templates.
  ...["topbar", "sidebar", "watch", "downloads", "home", "settings", "channel", "followers", "playlists", "shorts", "trending", "history", "clips", "liked", "report-history", "search", "explore"]
    .map(name => `/supervidplayer/components/${name}.html`),
  // Studio has its own HTML shell and scripts (public static files only).
  "/supervidplayer/studio/", "/supervidplayer/studio/studio.css",
  ...["i18n", "i18n-1", "i18n-2", "i18n-3", "i18n-4", "i18n-5", "i18n-6", "i18n-7", "i18n-8", "i18n-9", "i18n-10", "i18n-11", "i18n-12", "i18n-13", "i18n-14", "i18n-15", "i18n-16", "i18n-17", "checks", "core", "upload", "composer", "dashboard", "content", "editor",
    "analytics", "community", "subtitles", "channel", "settings", "copyright", "audio", "live", "moderation", "start"].map(name => `/supervidplayer/studio/studio-${name}.js`),
  ...["brand", "ask", "copyright-link"].map(name => `/supervidplayer/studio/components/${name}.html`),
  "/supervidplayer/svp-startup.js", "/supervidplayer/svp-home.js", "/supervidplayer/svp-settings.js", "/supervidplayer/svp-settings.css", "/supervidplayer/svp-watch-load.js", "/supervidplayer/svp-watch.js", "/supervidplayer/svp-downloads.js", "/supervidplayer/assets/supervidplayer-logo.png",
];
const isScript = (request, url) => request.destination === "script" || /\.m?js$/i.test(url.pathname);
const hasJavaScript = response => /^(?:text|application)\/(?:javascript|ecmascript)(?:\s*;|$)/i.test(response?.headers.get("Content-Type") || "");

self.addEventListener("install", event => {
  event.waitUntil(caches.open(CACHE).then(cache => Promise.allSettled(SHELL.map(async path => {
    const url = new URL(path, self.location.origin);
    const request = new Request(url, { credentials: "same-origin", cache: "reload" });
    const response = await fetch(request);
    if (response.ok && (!isScript(request, url) || hasJavaScript(response))) await cache.put(request, response);
  }))).then(() => self.skipWaiting()));
});
self.addEventListener("activate", event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith("svp-shell-") && key !== CACHE).map(key => caches.delete(key)))).then(() => self.clients.claim()));
});
const isStatic = url => url.origin === self.location.origin && !url.pathname.startsWith("/api/") && !url.pathname.endsWith(".apk") &&
  (/^\/(?:supervidplayer|munetios-ui|expressive-ui|fonts|account)\//.test(url.pathname) || ["/tone.js", "/shared/test-error.js"].includes(url.pathname));
self.addEventListener("fetch", event => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (!isStatic(url)) return;
  const script = isScript(request, url);
  // App pages share one HTML shell
  const navigation = !script && request.mode === "navigate" && url.pathname.startsWith("/supervidplayer/");
  // Studio pages use their own shell, so they never overwrite the main app's cached page
  const studio = navigation && /^\/supervidplayer\/studio(?:\/|$)/i.test(url.pathname);
  const key = navigation ? (studio ? "/supervidplayer/studio/" : "/supervidplayer/") : request;
  // Network first (updates arrive right away), cached copy when offline
  event.respondWith(fetch(request).then(response => {
    if (response.status >= 500) throw new Error("Static asset temporarily unavailable");
    if (script && (!response.ok || !hasJavaScript(response))) throw new Error("JavaScript unavailable");
    if (response.ok && response.type === "basic") {
      const copy = response.clone();
      caches.open(CACHE).then(cache => cache.put(key, copy)).catch(() => {});
    }
    return response;
  }).catch(async () => {
    try {
      const cache = await caches.open(CACHE);
      const response = await cache.match(key, { ignoreSearch: navigation }) || await cache.match(request, { ignoreSearch: true });
      if (response && (!script || hasJavaScript(response))) return response;
    } catch { /* cache storage unavailable */ }
    return Response.error();
  }));
});
