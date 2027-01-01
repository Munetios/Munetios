/*
 * Copies supervidplayer-new/index.html to watch/, search/, channel/, shorts/, explore/, followers/, history/, playlists/, watch-later/, downloads/, clips/, liked/, your-channel/, profile/, settings/, help/, report-history/, guidelines/, signin/, signup/, account/ and studio/ (with its sections), so /watch?v=, /search?q=, /channel?c=, /shorts, /explore, /followers, /history, /playlists, /watch-later and /downloads open on any static host.
 * Also makes offline-files.json: the files and icons sw.js keeps, so downloads can be watched without a connection.
 * Run it after changing files in supervidplayer-new/. With --check it only says whether the copies are current.
 */
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '../supervidplayer-new');
const page = fs.readFileSync(path.join(root, 'index.html'), 'utf8')
  .replace(/(<!doctype html>\r?\n)/i, '$1<!-- A copy of ../index.html made by scripts/sync-supervidplayer-new-pages.cjs. Change that file instead. -->\n');
const check = process.argv.includes('--check');
let old = 0;
// Studio and its sections (studio-app/ has its code)
const studio = ['studio', ...['dashboard', 'content', 'analytics', 'community', 'subtitles', 'customization', 'audio', 'settings', 'copyright', 'moderation', 'video', 'create-channel', 'ask', 'live'].map(name => `studio/${name}`)];
for (const name of ['watch', 'search', 'channel', 'shorts', 'explore', 'followers', 'history', 'playlists', 'watch-later', 'downloads', 'clips', 'liked', 'your-channel', 'profile', 'settings', 'help', 'report-history', 'guidelines', 'signin', 'signup', 'account', ...studio]) {
  const file = path.join(root, name, 'index.html');
  if (fs.existsSync(file) && fs.readFileSync(file, 'utf8') === page) continue;
  old++;
  if (check) { console.error(`${name}/index.html is out of date.`); continue; }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, page);
}

/* Where short addresses go, for sw.js: the same code as on the server, as a script it can load */
{
  const [pages, addresses] = ['svp-pages', 'svp-addresses'].map(name => fs.readFileSync(path.join(root, '../developer-beta', name + '.mjs'), 'utf8').replace(/\r\n/g, '\n').replace(/^import .*\n/gm, '').replace(/^export /gm, ''));
  const code = `// Made from developer-beta/svp-pages.mjs and svp-addresses.mjs by scripts/sync-supervidplayer-new-pages.cjs. Change those instead.\nself.playerAddress = (() => {\n${pages}${addresses}return playerAddress;\n})();\n`;
  const file = path.join(root, 'sw-addresses.js');
  if (!fs.existsSync(file) || fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n') !== code) {
    old++;
    if (check) console.error('sw-addresses.js is out of date.');
    else fs.writeFileSync(file, code);
  }
}

/* What the app needs without a connection */
const { createHash } = require('node:crypto');
const site = path.resolve(root, '..');
const at = url => path.join(site, url);
const base = '/supervidplayer-new/';
const isFile = url => fs.existsSync(at(url)) && fs.statSync(at(url)).isFile();
const list = (folder, pattern) => fs.readdirSync(at(folder)).filter(name => pattern.test(name)).map(name => folder + name);
const files = new Set([...list(base, /\.(?:js|css)$/), ...list(`${base}components/`, /\.html$/), ...list(`${base}assets/`, /\.png$/)].filter(file => ![`${base}sw.js`, `${base}sw-addresses.js`].includes(file)));
// Shared files they name (Munetios UI, Expressive UI, fonts...), and the ones those name
files.add(`${base}index.html`);
for (const file of files) { // it grows while it runs
  if (!/\.(?:js|css|html)$/.test(file)) continue;
  for (const [, url] of fs.readFileSync(at(file), 'utf8').matchAll(/["'(](\/[^"'()?#\s$]+\.(?:js|css|ttf|woff2|png|svg))["')]/g)) {
    if (url.startsWith('/fonts/material-symbols/')) continue; // 5 MB that nothing here shows: the icons are Lucide's
    if (!url.startsWith('/expressive-ui/icons/') && !url.startsWith('/supervidplayer/') && isFile(url) && path.basename(url) !== 'sw.js') files.add(url);
  }
}
const names = new Set(fs.readdirSync(at('/expressive-ui/icons/lucide')).filter(name => name.endsWith('.svg')).map(name => name.slice(0, -4)));
const icons = {};
const hash = createHash('sha256');
for (const file of [...files].sort()) {
  const data = fs.readFileSync(at(file));
  hash.update(file).update(data);
  if (!/\.(?:js|css|html)$/.test(file)) continue;
  for (const [, name] of data.toString('utf8').matchAll(/["'`/]([a-z0-9][a-z0-9-]*)(?:\.svg)?(?=["'`])/g)) if (names.has(name)) icons[name] ??= fs.readFileSync(at(`/expressive-ui/icons/lucide/${name}.svg`), 'utf8');
}
const offline = JSON.stringify({ version: hash.digest('hex').slice(0, 16), files: [...files].sort(), icons: Object.fromEntries(Object.entries(icons).sort(([a], [b]) => (a < b ? -1 : 1))) });
const listFile = path.join(root, 'offline-files.json');
if (!fs.existsSync(listFile) || fs.readFileSync(listFile, 'utf8') !== offline) {
  old++;
  if (check) console.error('offline-files.json is out of date.');
  else fs.writeFileSync(listFile, offline);
}
if (check && old) process.exitCode = 1;
else console.log(old ? `Updated ${old} file${old === 1 ? '' : 's'}.` : 'The pages are current.');
