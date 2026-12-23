"use strict";
const fs = require("node:fs"), path = require("node:path");
const directory = path.join(__dirname, "..", "supervidplayer");
const indexPath = path.join(directory, "index.html"), index = fs.readFileSync(indexPath, "utf8");
const names = ["home", "settings", "followers", "channel", "watch", "playlists", "downloads", "shorts", "trending", "history", "clips", "liked", "report-history", "explore", "search", "games", "game"];
const styles = new Set();
function markup(name) {
  return fs.readFileSync(path.join(directory, "components", name + ".html"), "utf8").trim().replace(/\r\n/g, "\n")
    .replace(/<link\b[^>]*rel="stylesheet"[^>]*>/g, link => { styles.add(link); return ""; })
    .replace(/<script\s+src="([^"]+)"\s*><\/script>/g, (_, src) => '<script type="application/x-svp-page" data-svp-page-script="' + src + '"></script>');
}
const pages = Object.fromEntries([...names, "topbar"].map(name => [name, markup(name)]));
const topbarStyles = [...pages.topbar.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/g)].map(match => match[1].trim()).join("\n") + "\n";
const stylePath = path.join(directory, "svp-topbar.css");
if (process.argv.includes("--check")) {
  if (!fs.existsSync(stylePath) || fs.readFileSync(stylePath, "utf8") !== topbarStyles) { console.error("Shared topbar styles need syncing"); process.exitCode = 1; }
} else fs.writeFileSync(stylePath, topbarStyles);
const templates = names.map(name => '<template id="svp-page-template-' + name + '">' + pages[name] + '</template>').join("\n");
let updated = index.replace(/    <!-- BEGIN GENERATED PAGE TEMPLATES -->[\s\S]*?    <!-- END GENERATED PAGE TEMPLATES -->/, '    <!-- BEGIN GENERATED PAGE TEMPLATES -->\n    <!-- Identical component DOM is reused during reduced startup and after renderer readiness. -->\n' + templates + '\n    <!-- END GENERATED PAGE TEMPLATES -->');
updated = updated.replace(/<!-- BEGIN GENERATED PAGE STYLES -->[\s\S]*?<!-- END GENERATED PAGE STYLES -->/, '<!-- BEGIN GENERATED PAGE STYLES -->\n<link rel="stylesheet" href="/supervidplayer/svp-topbar.css">\n<link rel="stylesheet" href="/supervidplayer/svp-startup-state.css">\n' + [...styles].join("\n") + '\n<!-- END GENERATED PAGE STYLES -->');
for (const name of ["topbar", "sidebar"]) {
 const marker = name.toUpperCase();
 const html = name === "topbar" ? pages.topbar : '<nav class="mx-sidebar" id="svpSidebar" aria-label="Menu" data-mx-i18n-label="menu"></nav>';
 updated = updated.replace(new RegExp('<!-- BEGIN GENERATED ' + marker + ' -->[\\s\\S]*?<!-- END GENERATED ' + marker + ' -->'), '<!-- BEGIN GENERATED ' + marker + ' -->' + html + '<!-- END GENERATED ' + marker + ' -->');
}
for (const name of names) {
 const view = new RegExp('(<main\\b[^>]*data-svp-' + name + '-view[^>]*>)[\\s\\S]*?(</main>)');
 updated = updated.replace(view, (_, open, close) => open + (name === "search" ? '<div data-svp-search-component>' + pages[name] + '</div>' : pages[name]) + close);
}
updated = updated.replace('<script>window.SVPOverlays.mount(); window.SVPPosts.preloadNotes();</script>', '<script defer src="/supervidplayer/svp-boot.js"></script>');
const runtimeAt = updated.indexOf('<script>window.SVPEntry.mountFallback();</script>');
updated = updated.slice(0, runtimeAt) + updated.slice(runtimeAt).replace(/<script\b([^>]*\bsrc="[^"]+"[^>]*)><\/script>/g, (tag, attrs) => /\bdefer\b/.test(attrs) ? tag : '<script defer' + attrs + '></script>');
updated = updated.replace(/\s*<script\b[^>]*src="\/supervidplayer\/svp-render.js"[^>]*><\/script>/g, '');
const iconNames = [...new Set(names.flatMap(name => [...pages[name].matchAll(/<icon\b[^>]*name="([^"]+)"/g)].map(match => match[1])))];
const iconPreloads = '<template data-svp-icon-preloads>' + iconNames.map(name => '<link rel="preload" as="image" href="/expressive-ui/icons/lucide/' + name + '.svg">').join('') + '</template>';
updated = updated.replace(/<template data-svp-icon-preloads>[\s\S]*?<\/template>\s*/g, '');
updated = updated.replace(/\s*<\/body>/, '\n    ' + iconPreloads + '\n    <script async src="/supervidplayer/svp-render.js"></script>\n  </body>');
updated = updated.replace(/\r?\n/g, index.includes("\r\n") ? "\r\n" : "\n");
if (process.argv.includes("--check")) { if (updated !== index) { console.error("SuperVidPlayer component DOM needs syncing"); process.exitCode = 1; } }
else fs.writeFileSync(indexPath, updated);
