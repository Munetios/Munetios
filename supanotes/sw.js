importScripts("/shared/offline-shell.js");

const root = new URL(self.registration.scope).pathname;
self.installMunetiosOfflineShell({
  cacheName: "munetios-supanotes-v10",
  obsolete: (name) => name.startsWith("munetios-supanotes-"),
  required: [
    "./", "supanotes.css", "supanotes-features.css", "supanotes-locales.js", "supanotes-toasts-i18n.js",
    "supanotes-features-i18n.js", "supanotes-sync.js", "supanotes-features.js", "drive-embed.js", "/shared/offline-register.js", "/tone.js",
    "/munetios-ui/munetios-ui-v4.css", "/munetios-ui/munetios-ui-v4.js", "/munetios-ui/munetios-ui-v4.5.css", "/munetios-ui/munetios-ui-v4.5.js",
    "/account/workspace-scope.js", "/account/account-menu.css", "/account/account-i18n.js",
    "/account/account-core.js", "/account/account-menu.js", "/shared/test-error.js", "/shared/munetios-locales.js",
  ],
  optional: [
    "site.webmanifest", "android-chrome-192x192.png", "android-chrome-512x512.png",
    "apple-touch-icon.png", "favicon.ico", "favicon-16x16.png", "favicon-32x32.png",
    "/fonts/google-sans-flex/munetios-ui-v4-font.ttf",
    "https://api.munetios.com/beautiful-css/beautiful.css",
    "https://api.munetios.com/fonts/material-symbols/MaterialSymbolsRounded-VariableFont_FILL,GRAD,opsz,wght.ttf",
  ],
  documentFor: (path) => path === root || path === root + "index.html" ? "./" : null,
});
