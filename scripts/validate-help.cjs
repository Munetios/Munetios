'use strict';
// Checks Munetios Help Center articles: unique slugs, related links and in-article links that exist,
// required fields, and article counts per category.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const dir = path.join(__dirname, '..', 'help', 'articles');
const all = [];
const context = { window: { MunetiosHelp: { add: (category, list) => list.forEach(a => all.push({ ...a, category })) } } };
vm.createContext(context);
for (const file of fs.readdirSync(dir).filter(f => f.endsWith('.js'))) vm.runInContext(fs.readFileSync(path.join(dir, file), 'utf8'), context, { filename: file });
let problems = 0;
const slugs = new Set();
for (const a of all) {
    if (slugs.has(a.s)) { problems++; console.error('duplicate slug', a.s); }
    slugs.add(a.s);
    if (!a.s || !a.t || !a.d || !a.b) { problems++; console.error('missing fields', a.s); }
}
for (const a of all) {
    for (const r of a.r || []) if (!slugs.has(r)) { problems++; console.error(`${a.s}: related "${r}" doesn't exist`); }
    for (const m of String(a.b).matchAll(/\]\(#\/a\/([a-z0-9-]+)\)/g)) if (!slugs.has(m[1])) { problems++; console.error(`${a.s}: link to "${m[1]}" doesn't exist`); }
}
const counts = {};
for (const a of all) counts[a.category] = (counts[a.category] || 0) + 1;
console.log(`${all.length} articles`, counts);
for (const file of ['help/help.js', 'shared/site-page.js', 'mail/overview.js', 'webfilter/welcome.js', 'classroom/overview.js']) {
    const source = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
    for (const m of source.matchAll(/#\/a\/([a-z0-9-]+)/g)) if (m[1] !== "slug" && !slugs.has(m[1])) { problems++; console.error(`${file}: link to "${m[1]}" doesn't exist`); }
    for (const m of source.matchAll(/\["[a-z]+_h\d", "([a-z0-9-]+)"\]/g)) if (!slugs.has(m[1])) { problems++; console.error(`${file}: help link "${m[1]}" doesn't exist`); }
}
if (problems) process.exitCode = 1;
