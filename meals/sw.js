importScripts("/shared/offline-shell.js");

const root = new URL(self.registration.scope).pathname;
self.installMunetiosOfflineShell({
  cacheName: "munetios-meals-v2",
  obsolete: (name) => name.startsWith("munetios-meals-"),
  required: [
    "./", "meals.css", "meals-features.css", "meals-locales.js", "meals-account.js",
    "meals-features-i18n.js", "meals-features.js", "/calendar/meals/meals-sync.js", "/shared/offline-register.js",
    "/munetios-ui/munetios-ui-v4.css", "/munetios-ui/munetios-ui-v4.js", "/munetios-ui/munetios-ui-v4.5.css", "/munetios-ui/munetios-ui-v4.5.js",
    "/account/workspace-scope.js", "/account/account-menu.css", "/account/account-i18n.js",
    "/account/account-core.js", "/account/account-menu.js", "/shared/test-error.js", "/shared/munetios-locales.js",
  ],
  optional: [
    "site.webmanifest", "apple-touch-icon.png", "android-chrome-192x192.png", "favicon.ico",
    "/fonts/google-sans-flex/munetios-ui-v4-font.ttf",
    "https://api.munetios.com/beautiful-css/beautiful.css",
    "https://api.munetios.com/fonts/material-symbols/MaterialSymbolsRounded-VariableFont_FILL,GRAD,opsz,wght.ttf",
  ],
  documentFor: (path) => path === root || path === root + "index.html" ? "./" : null,
});
