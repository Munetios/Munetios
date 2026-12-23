// Bundles the SuperVidPlayer web client for the apps:  node supervidplayer-apps/scripts/build-web.mjs
//   android/app/src/mobile/assets/web  the web client + web/mobile (phone layout)
//   android/app/src/tv/assets/web      web/tv + the client files the TV app uses
//   ios/SuperVidPlayer/Web             web/mobile (iOS injects it into supervidplayer.net)
import { cp, mkdir, readFile, readdir, rm, writeFile, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
const apps = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const site = path.join(apps, "..");
const out = { mobile: path.join(apps, "android/app/src/mobile/assets/web"), tv: path.join(apps, "android/app/src/tv/assets/web"), ios: path.join(apps, "ios/SuperVidPlayer/Web") };
const copy = (from, to, filter) => cp(path.join(site, from), path.join(to, from), { recursive: true, filter });
// Game artwork (30 MB), Studio's pages and the TV pages load from the network
const appFiles = source => !/[\\/]supervidplayer[\\/](?:games|embed|tv|download)(?:[\\/]|$)/.test(source) && !/\.(?:test\.\w+|map)$/.test(source);

for (const folder of Object.values(out)) { await rm(folder, { recursive: true, force: true }); await mkdir(folder, { recursive: true }); }
const fonts = async to => { for (const file of ["google-sans-flex/munetios-ui-v4-font.ttf", "google-sans-flex/OFL.txt", "material-symbols"]) await copy("fonts/" + file, to); };
const css = await fetch("https://api.munetios.com/beautiful-css/beautiful.css").then(response => { if (!response.ok) throw new Error("beautiful.css " + response.status); return response.text(); });

// ---- phones and tablets
for (const item of ["supervidplayer", "munetios-ui/munetios-ui-v4.css", "munetios-ui/munetios-ui-v4.js", "expressive-ui/munetios-expressive-ui-v1.css", "expressive-ui/munetios-expressive-ui-v1.js",
  "expressive-ui/expressive-ui-i18n.js", "expressive-ui/icons", "account/account-i18n.js", "shared/test-error.js", "tone.js"]) await copy(item, out.mobile, appFiles);
await fonts(out.mobile);
const page = path.join(out.mobile, "supervidplayer/index.html");
let html = await readFile(page, "utf8");
const place = (find, value) => { if (html.split(find).length !== 2) throw new Error("index.html changed: expected one " + find); html = html.replace(find, () => value); };
place("<title>SuperVidPlayer</title>", `<title>SuperVidPlayer</title>\n    <script src="/supervidplayer/app/svp-media-session.js"></script>\n    <script src="/supervidplayer/app/svp-app-i18n.js"></script>\n    <script src="/supervidplayer/app/svp-app.js"></script>`);
html = html.replace("</head>", `<link rel="stylesheet" href="/supervidplayer/app/svp-app.css">\n  </head>`);
await writeFile(page, html);
await cp(path.join(apps, "web/mobile"), path.join(out.mobile, "supervidplayer/app"), { recursive: true });
await cp(path.join(apps, "web/shared"), path.join(out.mobile, "supervidplayer/app"), { recursive: true });
await writeFile(path.join(out.mobile, "beautiful.css"), css);

// ---- TV: its page and exactly the client files that page names
await cp(path.join(apps, "web/tv"), path.join(out.tv, "supervidplayer/tv"), { recursive: true });
await cp(path.join(apps, "web/shared"), path.join(out.tv, "supervidplayer/tv"), { recursive: true });
const tvPage = await readFile(path.join(apps, "web/tv/index.html"), "utf8").catch(() => "");
for (const [, file] of tvPage.matchAll(/(?:src|href)="\/((?!supervidplayer\/tv\/)[^"]+\.(?:js|css|png))"/g)) await copy(file, out.tv);
await copy("expressive-ui/icons", out.tv); await fonts(out.tv);
await writeFile(path.join(out.tv, "beautiful.css"), css);

// ---- iOS
await cp(path.join(apps, "web/mobile"), out.ios, { recursive: true });

async function size(folder) { let total = 0; for (const item of await readdir(folder, { recursive: true, withFileTypes: true })) if (item.isFile()) total += (await stat(path.join(item.parentPath, item.name))).size; return (total / 1048576).toFixed(1) + " MB"; }
for (const [name, folder] of Object.entries(out)) console.log(name.padEnd(7), await size(folder));
