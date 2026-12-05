'use strict';
// Checks the Munetios Meet catalogs: every language has every key from en.js, no extra keys,
// the same {placeholders}, and no strings left in English (except names and universal terms).
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const dir = path.join(__dirname, '..', 'meet', 'i18n');
const LANGS = ['es', 'fr', 'de', 'it', 'pt', 'zh', 'ko', 'ar', 'hi', 'co'];
const context = { window: {} };
vm.createContext(context);
for (const file of ['en.js', ...LANGS.map(l => l + '.js')]) {
    const full = path.join(dir, file);
    if (!fs.existsSync(full)) { console.error(`Missing ${file}`); process.exitCode = 1; continue; }
    vm.runInContext(fs.readFileSync(full, 'utf8'), context, { filename: file });
}
const I = context.window.MunetiosMeetI18n;
const english = I.catalogs['en-US'];
const placeholders = text => [...String(text).matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort().join(',');
// Strings that may legitimately match English: product names, codes, units, and universal words.
const SAME_OK = /^(.*@example.com.*|Date|Option|Votes|Accessible|Option {number}|Rectangle|Ellipse|Orange|Participant|Interaction|Idea|General|Error|Color \{color\}|Pause|Image|Message|Messages|Actions|Options|Participants|Notifications|Description|Session|Sessions|Code|Zone|Menu|Mode|Note|Notes|Question|Questions|Minutes|Volume|Transparence|Contraste|Original|Video|Audio|Chat|Aurora|Studio|Wow|Total.*|Markdown|Normal|Standard.*|Codecs|Munetios.*|Ganetios.*|OK|Q&A|PNG|CSV|JSON|ISO.*|WebRTC.*|\d.*|.*\(H\.264\)|.*\(VP9\/VP8\)|.*Mbps.*|\{.*\}.*|min|fps)$/;
// Words each language really uses unchanged (loanwords), checked per language so they can't hide mistakes elsewhere.
const LANG_OK = {
    pt: new Set(['layoutChanged', 'pictureInPicture', 'layout', 'tool_spray']),
    it: new Set(['email', 'helpPrivacyTitle', 'layoutChanged', 'layout', 'activity_timer', 'activity_brainstorm', 'tool_spray']),
    de: new Set(['online', 'offline', 'name', 'text', 'live', 'layoutChanged', 'layout', 'activity_whiteboard', 'activity_timer', 'activity_brainstorm', 'whiteboardCanvas', 'tool_marker', 'tool_text', 'stat_route', 'stat_jitter', 'themeSystem']),
};
let problems = 0;
for (const lang of LANGS) {
    const strings = I.lang[lang];
    if (!strings) continue;
    const missing = Object.keys(english).filter(k => typeof strings[k] !== 'string');
    const extra = Object.keys(strings).filter(k => !(k in english));
    const badPlaceholders = Object.keys(english).filter(k => typeof strings[k] === 'string' && placeholders(strings[k]) !== placeholders(english[k]));
    const untranslated = Object.keys(english).filter(k => strings[k] === english[k] && english[k].length > 3 && /[a-z]{3}/.test(english[k]) && !SAME_OK.test(english[k]) && !LANG_OK[lang]?.has(k));
    const report = [];
    if (missing.length) report.push(`missing ${missing.length}: ${missing.slice(0, 20).join(', ')}`);
    if (extra.length) report.push(`extra: ${extra.join(', ')}`);
    if (badPlaceholders.length) report.push(`placeholders: ${badPlaceholders.join(', ')}`);
    if (untranslated.length && lang !== 'co') report.push(`still English: ${untranslated.join(', ')}`);
    if (report.length) { problems++; console.error(`${lang}: ${report.join(' | ')}`); }
    else console.log(`${lang}: ${Object.keys(strings).length} strings OK`);
}
if (problems) process.exitCode = 1;
