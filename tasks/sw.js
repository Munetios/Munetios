importScripts("/shared/offline-shell.js");

const root = new URL(self.registration.scope).pathname;
self.installMunetiosOfflineShell({
  cacheName: "munetios-tasks-v12",
  obsolete: (name) => name.startsWith("munetios-tasks-"),
  required: [
    "./", "tasks-sync.js", "tasks-account-i18n.js", "tasks.css", "tasks-features.css",
    "tasks-features.js", "tasks-features-i18n.js", "tasks-locales.js",
    "/munetios-ui/munetios-ui-v4.css", "/munetios-ui/munetios-ui-v4.js", "/munetios-ui/munetios-ui-v4.5.css", "/munetios-ui/munetios-ui-v4.5.js",
    "/account/workspace-scope.js", "/account/account-menu.css", "/account/account-i18n.js",
    "/account/account-core.js", "/account/account-menu.js", "/shared/test-error.js", "/shared/munetios-locales.js",
    "/shared/app-links.js", "/shared/munetios-ai-assist.js", "/shared/munetios-ask-ai-i18n.js", "/shared/munetios-ask-ai.js", "/shared/munetios-ask-ai.css",
  ],
  optional: [
    "manifest.webmanifest", "favicon.ico", "favicon-16x16.png", "favicon-32x32.png",
    "android-chrome-192x192.png", "android-chrome-512x512.png", "apple-touch-icon.png",
    "/fonts/google-sans-flex/munetios-ui-v4-font.ttf",
    "https://api.munetios.com/beautiful-css/beautiful.css",
    "https://api.munetios.com/fonts/material-symbols/MaterialSymbolsRounded-VariableFont_FILL,GRAD,opsz,wght.ttf",
  ],
  documentFor: (path) => path === root || path === root + "index.html" ? "./" : null,
});
