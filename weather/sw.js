importScripts("/shared/offline-shell.js");

const root = new URL(self.registration.scope).pathname;
self.installMunetiosOfflineShell({
  cacheName: "munetios-weather-v3",
  obsolete: (name) => name.startsWith("munetios-weather-v"),
  required: [
    "./", "/weather/weather.css", "/weather/weather.js?v=20261206-fallback-daylight-v3", "/weather/weather-i18n.js",
    "/weather/weather-sun.js", "/weather/weather-sky.js", "/weather/weather-map.js",
    "/shared/offline-register.js", "/shared/test-error.js", "/shared/munetios-locales.js",
    "/munetios-ui/munetios-ui-v4.css", "/munetios-ui/munetios-ui-v4.js", "/weather/weather-icon.png",
  ],
  optional: [
    "/weather/weather-apple-touch-icon.png", "/weather/weather-favicon.png",
    "/fonts/google-sans-flex/munetios-ui-v4-font.ttf",
    "https://api.munetios.com/beautiful-css/beautiful.css",
    "https://api.munetios.com/fonts/material-symbols/MaterialSymbolsRounded-VariableFont_FILL,GRAD,opsz,wght.ttf",
  ],
  documentFor: (path) => path === root || path === root + "index.html" ? "./" : null,
});
