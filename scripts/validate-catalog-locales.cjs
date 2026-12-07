'use strict';
// Checks the Munetios Classroom catalogs (classroom/i18n) and the public site catalogs (shared/site-i18n: app overviews
// and the Help Center): every language has every English key, no extra keys, the same {placeholders}, no strings
// left in English, and every key the Classroom code uses exists in English.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const LANGS = ['es', 'fr', 'de', 'it', 'pt', 'zh', 'ko', 'ar', 'hi', 'co'];
const placeholders = text => [...String(text).matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort().join(',');
// Product names, codes, units, and words that are the same in many languages.
const SAME_OK = /^(.*Munetios.*|.*WebFilter.*|.*OmniWrite.*|.*SupaNotes.*|OK|CSV|Drive|Grid|Orbit|Aurora|Total.*|Description|Notifications|Section|Classes|Calendar|Bloom|Circuit|Normal|Standard|Questions|Question|Documents|Document|Images|Videos|Agenda|Date|Photos|Mail|Meet|Maps|Tasks|Weather|Meals|Calculator|Games Hub|SafeSearch.*|Email|Online|\{.*\}.*|\d.*|.*\.ics|.*\.edu.*|.*@munetios\.com.*|Code)$/;
const SHARED_SITE_WORDS = {
    fr: new Set(['mail_demoPromotions', 'mail_c_signatures']),
    it: new Set(['nav_privacy']),
    pt: new Set(['mail_c_layout']),
};
let problems = 0;

function check(name, dir, globalName, files) {
    const context = { window: {} };
    vm.createContext(context);
    for (const file of ['en.js', ...LANGS.map(l => l + '.js')]) {
        const full = path.join(dir, file);
        if (!fs.existsSync(full)) { console.error(`${name}: missing ${file}`); problems++; continue; }
        vm.runInContext(fs.readFileSync(full, 'utf8'), context, { filename: file });
    }
    const I = context.window[globalName];
    const english = I.catalogs['en-US'];
    for (const lang of LANGS) {
        const strings = I.lang[lang];
        if (!strings) continue;
        const missing = Object.keys(english).filter(k => typeof strings[k] !== 'string');
        const extra = Object.keys(strings).filter(k => !(k in english));
        const badPlaceholders = Object.keys(english).filter(k => typeof strings[k] === 'string' && placeholders(strings[k]) !== placeholders(english[k]));
        const untranslated = Object.keys(english).filter(k => strings[k] === english[k] && english[k].length > 3 && /[a-z]{3}/.test(english[k]) && !SAME_OK.test(english[k]) && !(name === 'site' && SHARED_SITE_WORDS[lang]?.has(k)));
        const report = [];
        if (missing.length) report.push(`missing ${missing.length}: ${missing.slice(0, 25).join(', ')}`);
        if (extra.length) report.push(`extra: ${extra.join(', ')}`);
        if (badPlaceholders.length) report.push(`placeholders: ${badPlaceholders.join(', ')}`);
        if (untranslated.length) report.push(`still English: ${untranslated.join(', ')}`);
        if (report.length) { problems++; console.error(`${name} ${lang}: ${report.join(' | ')}`); }
        else console.log(`${name} ${lang}: ${Object.keys(strings).length} strings OK`);
    }
    // Keys used in code with a literal t("key") call.
    for (const file of files) {
        const source = fs.readFileSync(path.join(root, file), 'utf8');
        const used = [...source.matchAll(/\bt\("([A-Za-z0-9_-]+)"\s*[,)]/g)].map(m => m[1]);
        const unknown = [...new Set(used.filter(key => !(key in english)))];
        if (unknown.length) { problems++; console.error(`${name}: ${file} uses keys missing from en.js: ${unknown.join(', ')}`); }
    }
    return english;
}

const classroomFiles = fs.readdirSync(path.join(root, 'classroom', 'js')).map(f => 'classroom/js/' + f);
const crEnglish = check('classroom', path.join(root, 'classroom', 'i18n'), 'MunetiosClassroomI18n', classroomFiles);
// Keys built from a prefix in code (t("status_" + status) and so on) must exist for every value.
const dynamic = {
    status_: ['assigned', 'missing', 'turned_in', 'late', 'returned', 'graded', 'draft', 'scheduled'], kind_: ['assignment', 'quiz', 'question', 'material', 'project', 'ungraded', 'announcement'],
    role_: ['teacher', 'coteacher', 'student', 'admin'], schoolRole_: ['admin', 'teacher', 'student'], filter_: ['all', 'teaching', 'enrolled'], method_: ['total', 'weighted', 'none'],
    notify_: ['posted', 'announcement', 'returned', 'gradeUpdated', 'privateComment', 'turnedIn', 'invited'], qtype_: ['choice', 'checkbox', 'short'],
    repeat_: ['none', 'daily', 'weekdays', 'weekly', 'biweekly', 'monthly'], rule_: ['allow', 'always-allow', 'block', 'hard-block'], theme_: ['system', 'light', 'dark'], todo_: ['assigned', 'missing', 'done'],
    banner_: ['waves', 'aurora', 'grid', 'peaks', 'bloom', 'orbit', 'paper', 'circuit'],
};
const literalPairs = ['noClassesTeacher', 'noClassesStudent', 'classroomArchived', 'classroomRestored', 'streamEmptyTeacher', 'streamEmptyStudent', 'classworkEmptyTeacher', 'classworkEmptyStudent',
    'unmute', 'mute', 'studentUnmuted', 'studentMuted', 'gradesEmptyWork', 'gradesEmptyStudents', 'restore', 'archiveClass', 'deleteClassHint', 'leaveClassHint', 'save', 'assign', 'editKind', 'newKind',
    'inviteCoteacher', 'inviteStudent', 'inviteEmailBodyStudent', 'inviteEmailBodyCoteacher', 'inviteStudents', 'inviteCoteachers', 'noDone', 'noUpcoming', 'announcementScheduled', 'announcementPosted',
    'draftSaved', 'assignmentScheduled', 'assignmentPublished', 'changesSaved', 'resubmit', 'turnIn', 'markAsDone', 'turnedInLateOn', 'turnedInOn', 'grade', 'draftGrade', 'questions', 'question',
    'lockedNotShared', 'someFilesNotShared', 'errOffline', 'errTimeout', 'errSignedOut', 'errArchived', 'errForbidden', 'errMuted', 'errNotFound', 'errRateLimited', 'errInvalidCode', 'errTeachersOnly',
    'errClosed', 'errAnswerRequired', 'errAlreadyTurnedIn', 'errUnsubmitNotAllowed', 'errArchiveFirst', 'errLastAdmin', 'errNoAccount', 'errSchoolStudent', 'errInvalidSchedule', 'errAlreadyPublished',
    'errTooLarge', 'errAccountChanged', 'skipToContent', 'mainMenu', 'joinOrCreate', 'account', 'help', 'notifications', 'loading'];
const missingDynamic = [...Object.entries(dynamic).flatMap(([prefix, values]) => values.map(v => prefix + v)), ...literalPairs].filter(key => !(key in crEnglish));
if (missingDynamic.length) { problems++; console.error(`classroom: keys missing from en.js: ${missingDynamic.join(', ')}`); }

const siteFiles = ['shared/site-page.js', 'mail/overview.js', 'webfilter/welcome.js', 'classroom/overview.js', 'help/help.js'].filter(f => fs.existsSync(path.join(root, f)));
const siteEnglish = check('site', path.join(root, 'shared', 'site-i18n'), 'MunetiosSiteI18n', siteFiles);
// Overview configs reference keys as plain strings ("mail_heroTitle"): every one must exist.
for (const file of ['mail/overview.js', 'webfilter/welcome.js', 'classroom/overview.js']) {
    const source = fs.readFileSync(path.join(root, file), 'utf8');
    const keys = [...source.matchAll(/"((?:mail|wf|cr|nav|help)_[A-Za-z0-9_]+|featuresTitle|privacyTitle|createAccount|signIn)"/g)].map(m => m[1]);
    const unknown = [...new Set(keys.filter(key => !(key in siteEnglish)))];
    if (unknown.length) { problems++; console.error(`site: ${file} uses keys missing from en.js: ${unknown.join(', ')}`); }
}
if (problems) process.exitCode = 1;
