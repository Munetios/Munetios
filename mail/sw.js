importScripts("/shared/offline-shell.js");

const dedicatedHost = new URL(self.registration.scope).hostname === "mail.munetios.com";

self.installMunetiosOfflineShell({
    cacheName: "munetios-mail-shell-v26",
    obsolete: (name) => name.startsWith("munetios-mail-shell-"),
    assetsOnly: true,
    required: [
        "/mail/", "/mail/mail.css", "/mail/manifest.json", "/munetios-ui/munetios-ui-v4.css", "/munetios-ui/munetios-ui-v4.js", "/munetios-ui/munetios-ui-v4.5.css", "/munetios-ui/munetios-ui-v4.5.js", "/account/account-menu.css", "/account/account-i18n.js",
        "/account/account-core.js", "/account/account-menu.js", "/account/workspace-scope.js", "/shared/munetios-locales.js", "/shared/cloud-i18n.js", "/shared/munetios-cloud.js", "/mail/strings.js",
        "/mail/i18n/core.js", "/mail/i18n/fr.js", "/mail/i18n/es.js", "/mail/i18n/de.js", "/mail/i18n/it.js", "/mail/i18n/pt.js", "/mail/i18n/zh.js", "/mail/i18n/ko.js", "/mail/i18n/ar.js",
        "/mail/i18n/hi.js", "/mail/i18n/ai.js", "/shared/munetios-ai-assist.js", "/mail/js/ai.js", "/mail/js/app.js", "/mail/js/api.js", "/mail/js/state.js", "/mail/js/i18n.js", "/mail/js/ui.js", "/mail/js/theme-schema.js", "/mail/js/customize.js",
        "/mail/js/list.js", "/mail/js/reader.js", "/mail/js/sidebar.js", "/mail/js/actions.js", "/mail/js/sync.js", "/mail/js/offline.js", "/mail/js/search.js", "/mail/js/render-email.js",
        "/mail/js/compose.js", "/mail/js/editor.js", "/mail/js/code-editor.js", "/mail/js/designer.js", "/mail/js/html-tools.js", "/mail/js/photos-picker.js", "/mail/js/settings.js",
        "/mail/js/studio.js", "/mail/js/storage-view.js", "/mail/js/notification-sound.js", "/fonts/google-sans-flex/munetios-ui-v4-font.ttf", "/fonts/google-sans-flex/googlesansflex.ttf",
        "/shared/test-error.js", "/wiki/images/logos/mail.png",
    ],
    optional: [
        "https://api.munetios.com/beautiful-css/beautiful.css",
        "https://api.munetios.com/beautiful-css/beautiful.css?v=944f2a07a27b",
        "https://api.munetios.com/fonts/material-symbols/MaterialSymbolsRounded-VariableFont_FILL,GRAD,opsz,wght.ttf",
    ],
    documentFor(path) {
        if (path === "/mail/" || path === "/mail" || path === "/mail/index.html"
            || (dedicatedHost && (path === "/" || path === "/index.html"))) return "/mail/";
        return null;
    },
});
