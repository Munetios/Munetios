importScripts("/shared/offline-shell.js");

const scope = new URL(self.registration.scope);
const root = scope.pathname;
const cacheName = "omniwrite-cache-v149";

self.addEventListener("install", event => {
  event.waitUntil((async () => {
    const directory = new URL("languages/", scope);
    const index = await fetch(new URL("index.json", directory), { cache: "reload" });
    if (!index.ok) throw new Error("OmniWrite language index is unavailable");
    const { languages } = await index.json();
    const cache = await caches.open(cacheName);
    const catalogs = languages.filter(locale => locale !== "en" && /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/.test(locale));
    for (let offset = 0; offset < catalogs.length; offset += 16) {
      const urls = catalogs.slice(offset, offset + 16).map(locale => new Request(new URL(locale + ".json", directory), { cache: "reload" }));
      await cache.addAll(urls);
    }
  })());
});
self.installMunetiosOfflineShell({
  cacheName,
  obsolete: (name) => name.startsWith("omniwrite-cache-"),
  required: [
    "./", "chart.js", "local-signin.js", "language-catalogs.js", "lazy-dom.js", "font-settings.js", "omniwrite-v4.js",
    "omniwrite.css", "mobile-layout.css", "omniwrite-late.css", "omniwrite-v4.css",
    "engine/engine.css", "engine/schema.js", "engine/model.js", "engine/editing.js", "engine/formatting-marks.js", "engine/tables.js",
    "engine/pagination.js", "engine/parser.js", "engine/view.js", "engine/commands.js", "engine/input.js", "engine/layout.js",
    "engine/engine.js", "engine/formats.js", "engine/docx-import.js", "engine/bridge.js", "engine/block-tools.js", "/munetios-ui/supervidplayer-embed.js",
    "video-player.js", "mobile-layout.js", "media-sync.js", "account-link.js",
    "omni-ui.js", "omni-select.js", "formatting.js", "panel-resize.js", "icon-picker.js",
    "command-palette.js", "native-files.js", "omni-ai-i18n.js", "omni-ai.js", "/shared/munetios-ai-assist.js", "/shared/munetios-locales.js", "spellcheck.js", "dictionary.js", "collab.js", "drive-bridge.js", "/shared/drive-editor-links.js",
    "languages/index.json", "languages/en.json", "material-symbols.json", "sheets/", "sheets/redirect.js",
    "/fonts/material-symbols/material-symbols-rounded.woff2", "/fonts/google-sans-flex/munetios-ui-v4-font.ttf",
    "/fonts/google-sans-code/google-sans-code.ttf", "/fonts/google-sans-code/google-sans-code-italic.ttf", "/tone.js", "spellcheck-en.txt",
    "sheets/sheets.css", "sheets/sheets-shell.css", "sheets/sheets-engine.js", "sheets/sheets-files.js", "sheets/sheets.js",
    "design/design.css", "design/design-shell.css", "design/design-2d.js", "design/design-3d.js", "design/design-templates.js", "design/design-merge.js", "design/design.js",
    "/signin/translations.js", "/munetios-ui/munetios-ui-v4.css", "/munetios-ui/munetios-ui-v4.js", "/munetios-ui/munetios-ui-v4.5.css", "/munetios-ui/munetios-ui-v4.5.js",
    "/munetios-ui/media-player-styles.js", "/munetios-ui/youtube-i18n.js", "/munetios-ui/youtube-player.js",
    "/account/account-menu.css", "/account/account-i18n.js", "/account/account-core.js", "/account/account-menu.js", "/shared/test-error.js",
  ],
  optional: [
    "site.webmanifest?v=2", "android-chrome-192x192.png?v=2", "android-chrome-512x512.png?v=2",
    "apple-touch-icon.png?v=2", "apple-touch-icon.png", "favicon-16x16.png", "favicon-32x32.png", "favicon.ico",
    "sheets-favicon.ico", "sheets-apple-touch-icon.png",
    "sheets/site.webmanifest",
    "https://www.munetios.com/munetios-pronounce.js", "https://api.munetios.com/web-protection/protection.min.js",
    "https://api.munetios.com/beautiful-css/beautiful.css?v=2026-12-29",
    "/fonts/google-sans-flex/googlesansflex.ttf",
    "https://api.munetios.com/fonts/google-sans-flex/googlesansflex.woff2",
    "https://api.munetios.com/fonts/inter/inter.woff2",
    "https://api.munetios.com/fonts/open-sans/opensans.woff2",
    "https://api.munetios.com/fonts/roboto/roboto.woff2",
    "https://api.munetios.com/fonts/google-sans/googlesans.woff2",
    "https://api.munetios.com/fonts/poppins/Poppins-Regular.woff2",
    "https://api.munetios.com/fonts/lato/Lato-Regular.woff2",
    "https://api.munetios.com/fonts/lato/Lato-Italic.woff2",
    "https://api.munetios.com/fonts/lato/Lato-Bold.woff2",
    "https://api.munetios.com/fonts/lato/Lato-BoldItalic.woff2",
    "https://api.munetios.com/fonts/montserrat/montserrat.woff2",
    "https://api.munetios.com/fonts/montserrat/montserrat-italic.woff2",
    "https://api.munetios.com/fonts/oswald/oswald.woff2",
    "https://api.munetios.com/fonts/raleway/raleway.woff2",
    "https://api.munetios.com/fonts/raleway/raleway-italic.woff2",
    "https://api.munetios.com/fonts/nunito/nunito.woff2",
    "https://api.munetios.com/fonts/nunito/nunito-italic.woff2",
    "https://api.munetios.com/fonts/merriweather/merriweather.woff2",
    "https://api.munetios.com/fonts/merriweather/merriweather-italic.woff2",
    "https://api.munetios.com/fonts/playfair-display/playfairdisplay.woff2",
    "https://api.munetios.com/fonts/playfair-display/playfairdisplay-italic.woff2",
    "https://api.munetios.com/fonts/lora/lora.woff2",
    "https://api.munetios.com/fonts/lora/lora-italic.woff2",
    "https://api.munetios.com/fonts/dm-sans/dmsans.woff2",
    "https://api.munetios.com/fonts/dm-sans/dmsans-italic.woff2",
    "https://api.munetios.com/fonts/work-sans/worksans.woff2",
    "https://api.munetios.com/fonts/work-sans/worksans-italic.woff2",
    "https://api.munetios.com/fonts/rubik/rubik.woff2",
    "https://api.munetios.com/fonts/rubik/rubik-italic.woff2",
    "https://api.munetios.com/fonts/noto-sans/notosans.woff2",
    "https://api.munetios.com/fonts/noto-sans/notosans-italic.woff2",
    "https://api.munetios.com/fonts/bebas-neue/bebasneue.woff2",
    "https://api.munetios.com/fonts/dancing-script/dancingscript.woff2",
    "https://api.munetios.com/fonts/roboto-mono/robotomono.woff2",
    "https://api.munetios.com/fonts/roboto-mono/robotomono-italic.woff2",
  ],
  documentFor(path) {
    if ([root, root + "index.html"].includes(path)) return "./";
    if ([root + "sheets", root + "sheets/", root + "sheets/index.html"].includes(path)) return "sheets/";
    return null;
  },
});
