'use strict';
// Checks the Munetios Drive catalogs: every language has every string, placeholders match, no English is left
// in other languages, every key the app uses exists, and all 17 locales are produced with the regional rules.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const root = path.join(__dirname, '..');
const context = { window: {}, console };
vm.createContext(context);
const run = file => vm.runInContext(fs.readFileSync(path.join(root, file), 'utf8'), context, { filename: file });
run('shared/munetios-locales.js');
run('drive/i18n/en.js');
const languages = ['es', 'fr', 'de', 'it', 'pt', 'zh', 'ko', 'ar', 'hi', 'co'];
for (const code of languages) run(`drive/i18n/${code}.js`);
run('drive/i18n/index.js');
const I = context.window.MunetiosDriveI18n;
const placeholders = text => [...String(text).matchAll(/\{(\w+)\}/g)].map(match => match[1]).sort().join(',');
const english = I.catalogs['en-US'];
const problems = [];
// Brand and product names may stay the same in every language.
const sameAllowed = /^(Munetios|OmniWrite|Sheets|SupaNotes|Photos|Mail|PDF|PDFs|ZIP|SHA-256|HTML|Drive|OK)\b|^(\{\w+\}[\s·/]*)+$/;
for (const code of languages) {
  const groups = I.lang[code];
  assert.ok(groups, `${code}: missing language file`);
  for (const [group, strings] of Object.entries(I.groups)) {
    const keys = Object.keys(strings);
    const values = groups[group];
    if (!Array.isArray(values)) { problems.push(`${code}.${group}: missing group`); continue; }
    if (values.length !== keys.length) { problems.push(`${code}.${group}: ${values.length} strings, expected ${keys.length}`); continue; }
    keys.forEach((key, index) => {
      const value = values[index];
      if (typeof value !== 'string' || !value.trim()) problems.push(`${code}.${key}: empty`);
      else if (placeholders(value) !== placeholders(strings[key])) problems.push(`${code}.${key}: placeholders "${value}" vs "${strings[key]}"`);
      else if (value === strings[key] && (strings[key].match(/[A-Za-z]{2,}/g) || []).length >= 3 && !sameAllowed.test(strings[key])) problems.push(`${code}.${key}: still English "${value}"`);
    });
  }
}
// Keys used in the app code exist in English.
const used = new Set();
for (const file of fs.readdirSync(path.join(root, 'drive/js'))) {
  const source = fs.readFileSync(path.join(root, 'drive/js', file), 'utf8');
  for (const match of source.matchAll(/(?<!\.)\bt\(\s*"([A-Za-z0-9_]+)"/g)) used.add(match[1]);
  for (const match of source.matchAll(/errorToast\(\s*"([A-Za-z0-9_]+)"/g)) used.add(match[1]);
}
for (const match of fs.readFileSync(path.join(root, 'drive/index.html'), 'utf8').matchAll(/data-label(?:-aria|-placeholder)?="([A-Za-z0-9_]+)"/g)) used.add(match[1]);
const Schema = require(path.join(root, 'drive/shared/drive-schema.js'));
for (const key of Object.keys(Schema.SCHEMA)) used.add('pref_' + key.replace(/\./g, '_'));
for (const rule of Object.values(Schema.SCHEMA)) if (rule.type === 'enum' && !Object.keys(Schema.SCHEMA).find(p => Schema.SCHEMA[p] === rule && p === 'uploads.chunkSizeMB')) rule.values.forEach(value => used.add('opt_' + value));
for (const key of used) if (!key.endsWith("_") && typeof english[key] !== "string") problems.push(`en-US: missing ${key}`);
const out = context.window.MunetiosDriveTranslations;
assert.equal(Object.keys(out).length, 17, 'all 17 locales');
assert.equal(out['es-ES'].nav_home, 'Inicio');
assert.equal(out['es-419'].nav_home, 'Principal');
assert.equal(out['es-US'].nav_home, 'Principal');
assert.match(out['es-419'].settings, /Configuración/);
assert.match(out['es-ES'].settings, /Ajustes/);
assert.match(out['pt-BR'].settings, /Configurações/);
assert.match(out['pt-PT'].settings, /Ajustes/);
assert.match(out['pt-BR'].search, /Buscar/);
assert.match(out['pt-PT'].search, /Pesquisar/);
assert.match(out['en-GB'].errUpload, /^Could not/);
assert.match(out['en-GB'].folderColor, /colour/);
if (problems.length) { console.error(problems.join('\n')); process.exit(1); }
console.log(`Munetios Drive locales OK: ${Object.keys(english).length} strings in 17 locales`);
