'use strict';
/* SuperVidPlayer Classic has its pages at /supervidplayer-classic/, because /supervidplayer/ opens the new player. This makes Classic's
 * pages, scripts and styles for that address from supervidplayer/, which stays the only copy to edit. Pictures, sounds, games and
 * libraries aren't copied: they keep loading from /supervidplayer/.
 *   write(assets)  adds supervidplayer-classic/ to a site's files (developer-beta/build.cjs)
 *   classicFile(root, address)  one file, for server.js */
const fs = require('node:fs'), path = require('node:path');

const FOLDER = 'supervidplayer', KEPT = ['assets', 'download', 'games', 'vendor'];
const TEXT = /\.(?:js|css|html)$/;
// "/supervidplayer" in addresses and in patterns ("\/supervidplayer"), but not in /api/supervidplayer, the names of files that aren't
// copied, or embed codes, which every website keeps using. "/supervidplayer/games" without a file is a page.
const ADDRESS = /(?<!api)(?<!api\\)(\\?\/)supervidplayer(?=\\?\/|["'`]|\(\?)(?!\\?\/(?:assets\/|download\/|vendor\/|games\/|embed\/|tonesounds\.js|svp-offline-icons\.json))/g;
const SAVED = '/^\\/(?:supervidplayer|munetios-ui|';
function transform(text, name) {
    let made = text.replace(ADDRESS, '$1supervidplayer-classic');
    if (name === 'svp-sw.js') { // the offline copy has files from both folders
        if (!made.includes(SAVED)) throw new Error('svp-sw.js: the list of saved folders changed');
        made = made.replace(SAVED, '/^\\/(?:supervidplayer|supervidplayer-classic|munetios-ui|');
    }
    return made;
}
const copied = name => TEXT.test(name) && !KEPT.includes(name.split('/')[0]) && !name.startsWith('embed/') && name !== 'tonesounds.js';
function classicFile(root, name) {
    if (!copied(name) || name.split('/').includes('..')) return null;
    const file = path.join(root, FOLDER, name);
    return fs.existsSync(file) ? transform(fs.readFileSync(file, 'utf8'), name) : null;
}
function write(assets) {
    const from = path.join(assets, FOLDER), to = path.join(assets, FOLDER + '-classic');
    fs.rmSync(to, { recursive: true, force: true });
    let count = 0;
    for (const entry of fs.readdirSync(from, { recursive: true, withFileTypes: true })) {
        const full = path.join(entry.parentPath, entry.name), name = path.relative(from, full).replaceAll('\\', '/');
        if (!entry.isFile() || !copied(name)) continue;
        fs.mkdirSync(path.dirname(path.join(to, name)), { recursive: true });
        fs.writeFileSync(path.join(to, name), transform(fs.readFileSync(full, 'utf8'), name));
        count++;
    }
    return count;
}
module.exports = { write, classicFile, transform };
if (require.main === module) console.log(`Made ${write(path.resolve(process.argv[2]))} files.`);
