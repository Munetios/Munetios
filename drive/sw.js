/*
 * Munetios Drive service worker: keeps the app shell available offline.
 * File contents and API responses are never cached here (offline copies live in the account's IndexedDB,
 * and only for files the person marked "Available offline"). Background Sync wakes the app to send changes
 * queued while offline.
 */
const SHELL = "munetios-drive-shell-v32";
const HTML_PREVIEW_FRAME = "/drive/html-preview-frame/";
const ASSETS = [
  HTML_PREVIEW_FRAME, "/drive/js/html-preview.js", "/drive/vendor/preview-runtime.js",
  "/drive/js/font-preview.js", "/drive/js/font-preview-worker.js", "/drive/vendor/fontkit.js",
  "/drive/", "/drive/drive.css", "/drive/manifest.json",
  "/drive/munetios-drive-32.png", "/drive/munetios-drive-192.png", "/drive/munetios-drive-512.png",
  "/drive/js/thumbnails.js",
  "/drive/shared/drive-types.js", "/drive/shared/drive-schema.js",
  "/drive/js/app.js", "/drive/js/state.js", "/drive/js/api.js", "/drive/js/i18n.js", "/drive/js/ui.js", "/drive/js/customize.js", "/drive/js/views.js",
  "/drive/js/takeout.js", "/drive/vendor/zip-native.min.js", "/drive/js/actions.js", "/drive/js/preview.js", "/drive/js/design-preview.js", "/drive/js/media-player.js", "/supervidplayer/svp-captions.js", "/drive/js/formats.js", "/drive/js/sheet-preview.js", "/drive/js/details.js", "/drive/js/share.js", "/drive/js/uploads.js",
  "/drive/js/offline.js", "/drive/js/vault.js", "/drive/js/encryption.js", "/drive/js/search.js", "/drive/js/content-search.js", "/drive/js/home.js", "/drive/js/storage.js", "/drive/js/settings.js", "/photos/jszip.min.js",
  "/drive/js/computers.js", "/drive/js/shortcuts.js", "/drive/js/photos.js", "/drive/js/omniwrite.js", "/drive/js/source-picker.js", "/drive/js/source-storage.js", "/drive/js/guest.js",
  "/omniwrite/native-files.js", "/omniwrite/sheets/sheets-engine.js", "/omniwrite/design/design-2d.js", "/omniwrite/design/design-3d.js", "/shared/drive-editor-links.js",
  "/drive/i18n/en.js", "/drive/i18n/es.js", "/drive/i18n/fr.js", "/drive/i18n/de.js", "/drive/i18n/it.js", "/drive/i18n/pt.js", "/drive/i18n/zh.js",
  "/drive/i18n/ko.js", "/drive/i18n/ar.js", "/drive/i18n/hi.js", "/drive/i18n/co.js", "/drive/i18n/index.js",
  "/munetios-ui/munetios-ui-v4.css", "/munetios-ui/munetios-ui-v4.js", "/munetios-ui/munetios-ui-v4.5.css", "/munetios-ui/munetios-ui-v4.5.js", "/account/account-menu.css", "/account/account-i18n.js", "/account/account-core.js",
  "/account/account-menu.js", "/account/workspace-scope.js", "/shared/munetios-locales.js", "/shared/test-error.js", "/shared/cloud-i18n.js", "/shared/munetios-cloud.js",
  "/fonts/google-sans-flex/munetios-ui-v4-font.ttf",
];

self.addEventListener("install", event => {
  event.waitUntil(caches.open(SHELL).then(cache => Promise.all(ASSETS.map(url => cache.add(new Request(url, { credentials: "same-origin", cache: "reload" })).catch(() => {})))).then(() => self.skipWaiting()));
});
self.addEventListener("activate", event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith("munetios-drive-shell-") && key !== SHELL).map(key => caches.delete(key)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", event => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.pathname.startsWith("/api/")) return; // never cache account data or file contents
  const sameOrigin = url.origin === self.location.origin;
  const shared = sameOrigin && (url.pathname.startsWith("/drive/") || ASSETS.includes(url.pathname));
  const remoteStyle = url.origin === "https://api.munetios.com";
  if (!shared && !remoteStyle) return;
  if (request.mode === "navigate" && url.pathname !== HTML_PREVIEW_FRAME) {
    // Network first for the page (it needs a signed-in session); the cached shell opens while offline.
    event.respondWith(fetch(request).then(response => {
      if (response.ok && response.type === "basic" && !response.redirected) caches.open(SHELL).then(cache => cache.put("/drive/", response.clone()));
      return response;
    }).catch(() => caches.match("/drive/")));
    return;
  }
  // Stale-while-revalidate for scripts, styles, and fonts.
  event.respondWith(caches.open(SHELL).then(async cache => {
    const cached = await cache.match(request, { ignoreSearch: true });
    const network = fetch(request).then(response => { if (response.ok || response.type === "opaque") cache.put(request, response.clone()); return response; }).catch(() => cached);
    return cached || network;
  }));
});
self.addEventListener("sync", event => {
  if (event.tag !== "drive-sync") return;
  event.waitUntil(self.clients.matchAll({ type: "window" }).then(clients => clients.forEach(client => client.postMessage({ type: "drive-sync" }))));
});
