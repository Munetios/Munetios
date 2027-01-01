'use strict';
/* Makes supervidplayer-new/assets/emoji/: the emojis in the comment box (list.json), and their names and search words in each language.
 *   node scripts/build-svp-emoji.cjs <folder>
 * The folder has Unicode's emoji-test.txt (dl/) and the CLDR annotations of each language (cldr/<language>.a.json and .d.json, from
 * github.com/unicode-org/cldr-json: cldr-annotations-full and cldr-annotations-derived-full). Both are under the Unicode License. */
const fs = require('node:fs'), path = require('node:path');
const from = process.argv[2], out = path.resolve(__dirname, '../supervidplayer-new/assets/emoji');
// Left out: the middle finger and the swearing face
const PROFANE = new Set(['\u{1F595}', '\u{1F92C}']);
// Symbols that interfaces use as text aren't in the emoji font (scripts/build-noto-color-emoji.py)
const TEXT = /[\u00A9\u00AE\u203C\u2049\u2122\u2139\u24C2\u25AA\u25AB\u25B6\u25C0\u25FB\u25FC\u2611\u2714\u2716\u2934\u2935\u2B05-\u2B07\u3030\u303D\u3297\u3299\u21A9\u21AA\u2194-\u2199]/u;
const GROUPS = { 'Smileys & Emotion': 'smileys', 'People & Body': 'people', 'Animals & Nature': 'nature', 'Food & Drink': 'food', 'Activities': 'activities', 'Travel & Places': 'travel', 'Objects': 'objects', 'Symbols': 'symbols', 'Flags': 'flags' };
const TONE = /[\u{1F3FB}-\u{1F3FF}]/gu, bare = text => text.replace(/\uFE0F/g, '');
const groups = {}, light = new Map();
let group = '';
for (const line of fs.readFileSync(path.join(from, 'dl/emoji-test.txt'), 'utf8').split('\n')) {
    if (line.startsWith('# group: ')) group = GROUPS[line.slice(9).trim()] || '';
    const found = /^([0-9A-F ]+?)\s*; fully-qualified/.exec(line);
    if (!found || !group) continue;
    const emoji = String.fromCodePoint(...found[1].split(' ').map(code => parseInt(code, 16))), tones = emoji.match(TONE);
    if (PROFANE.has(bare(emoji).replace(TONE, '')) || TEXT.test(emoji)) continue;
    if (!tones) (groups[group] ||= []).push([emoji]);
    else if (tones.every(tone => tone === '\u{1F3FB}')) { const key = bare(emoji).replace(TONE, ''); if (!light.has(key)) light.set(key, emoji); }
}
// [emoji, the same one with the lightest skin tone]
for (const all of Object.values(groups)) for (const one of all) if (light.has(bare(one[0]))) one.push(light.get(bare(one[0])));
// Couples and handshakes of two people are written in another way with skin tones
fs.rmSync(out, { recursive: true, force: true }); fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, 'list.json'), JSON.stringify(groups));
const read = name => { const file = path.join(from, 'cldr', name + '.json'); if (!fs.existsSync(file)) return {}; const data = JSON.parse(fs.readFileSync(file, 'utf8')); return Object.values(data)[0].annotations; };
// Each language, and where its missing names come from. Unicode has none in Corsican: French ones are used
const LANGUAGES = { 'en-US': ['en'], 'en-GB': ['en', 'en-GB'], 'es-419': ['es', 'es-419'], 'es-US': ['es', 'es-419', 'es-US'], 'es-ES': ['es'], 'fr-FR': ['fr'], 'fr-CA': ['fr', 'fr-CA'], de: ['de'], it: ['it'], 'pt-BR': ['pt'], 'pt-PT': ['pt', 'pt-PT'], 'zh-CN': ['zh'], 'zh-TW': ['zh-Hant'], ko: ['ko'], ar: ['ar'], hi: ['hi'], co: ['fr'] };
for (const [language, sources] of Object.entries(LANGUAGES)) {
    const words = {}; // a regional language only says what's different
    for (const name of sources) for (const part of [read(name + '.d'), read(name + '.a')]) for (const [emoji, one] of Object.entries(part)) for (const field of ['tts', 'default']) if (one[field]?.length && !one[field][0].includes('↑')) (words[emoji] ||= {})[field] = one[field];
    const names = {};
    let missing = 0;
    for (const [key, all] of Object.entries(groups)) names[key] = all.map(([emoji]) => {
        const found = words[emoji] || words[bare(emoji)];
        if (!found?.tts) { missing++; return [emoji]; }
        const name = found.tts[0].replaceAll("'", '’'), more = (found.default || []).map(word => word.replaceAll("'", '’')).filter(word => !name.toLowerCase().includes(word.toLowerCase()));
        return more.length ? [name, more.join(' ')] : [name];
    });
    fs.writeFileSync(path.join(out, language + '.json'), JSON.stringify(names));
    console.log(language, Math.round(fs.statSync(path.join(out, language + '.json')).size / 1024) + ' KB', missing ? missing + ' without a name' : '');
}
console.log(Object.entries(groups).map(([key, all]) => key + ' ' + all.length).join(', '), '| with skin tones:', Object.values(groups).flat().filter(one => one[1]).length);
