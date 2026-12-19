'use strict';
/*
 * Pure Classroom rules: assignment status, quiz scoring, overall grades, rich-text sanitizing, CSV, and iCalendar.
 */

const GRADED_KINDS = new Set(['assignment', 'quiz', 'question', 'project']);
const WORK_KINDS = new Set(['assignment', 'quiz', 'question', 'project', 'ungraded']);
const CLASSWORK_KINDS = new Set([...WORK_KINDS, 'material']);
const POST_KINDS = new Set([...CLASSWORK_KINDS, 'announcement']);

/*
 * Status of one student's work:
 *   assigned   not turned in, not past due
 *   missing    not turned in and past the due date
 *   turned_in  turned in on time        late  turned in after the due date
 *   returned   returned without a grade graded  returned with a grade
 */
function workStatus(post, submission, now = Date.now()) {
    const due = post.dueAt || null;
    const state = submission?.state || 'assigned';
    if (state === 'returned') return { status: submission.grade !== null && submission.grade !== undefined ? 'graded' : 'returned', late: Boolean(due && submission.turnedInAt && submission.turnedInAt > due) };
    if (state === 'turned_in') {
        const late = Boolean(due && submission.turnedInAt > due);
        return { status: late ? 'late' : 'turned_in', late };
    }
    return { status: due && now > due ? 'missing' : 'assigned', late: false };
}

function isAssignedTo(post, studentId) {
    const assignees = post.assignees;
    if (!assignees || assignees.mode !== 'some') return true;
    return Array.isArray(assignees.students) && assignees.students.includes(studentId);
}

// Quiz answers: { [questionId]: number (choice) | number[] (checkboxes) | string (short answer) }.
function scoreQuiz(questions, answers) {
    let score = 0;
    let gradable = true;
    for (const question of questions || []) {
        const answer = answers?.[question.id];
        const points = Number(question.points) || 0;
        if (question.type === 'choice') {
            if (Number.isInteger(answer) && answer === question.correct?.[0]) score += points;
        } else if (question.type === 'checkbox') {
            const wanted = [...(question.correct || [])].sort().join(',');
            const given = Array.isArray(answer) ? [...new Set(answer)].sort().join(',') : '';
            if (wanted && wanted === given) score += points;
        } else if (question.type === 'short') {
            const accepted = (question.accepted || []).map(text => String(text).trim().toLowerCase()).filter(Boolean);
            if (!accepted.length) gradable = false;
            else if (typeof answer === 'string' && accepted.includes(answer.trim().toLowerCase())) score += points;
        }
    }
    return { score, complete: gradable };
}

function quizPoints(questions) {
    return (questions || []).reduce((sum, question) => sum + (Number(question.points) || 0), 0);
}

// Questions as a student sees them before their work is returned: no correct answers.
function studentQuestions(questions, reveal) {
    if (reveal) return questions || [];
    return (questions || []).map(({ correct, accepted, ...rest }) => rest);
}

/*
 * Overall grade for one student.
 *  method "total":    sum of grades / sum of points for graded work
 *  method "weighted": average per category (grade / points), weighted by the category weights that have graded work
 *  method "none":     no overall grade
 * Only work with a grade counts. Missing work counts as zero only when the class setting missingCountsZero is on.
 */
function overallGrade({ method, posts, grades, categories, missingCountsZero = false, now = Date.now() }) {
    if (method === 'none') return null;
    const entries = [];
    for (const post of posts) {
        if (!GRADED_KINDS.has(post.kind) || !(Number(post.points) > 0)) continue;
        const grade = grades.get(post.id);
        if (grade && grade.value !== null && grade.value !== undefined) entries.push({ post, earned: Number(grade.value), possible: Number(post.points) });
        else if (missingCountsZero && post.dueAt && post.dueAt < now && (!grade || grade.status === 'missing')) entries.push({ post, earned: 0, possible: Number(post.points) });
    }
    if (!entries.length) return null;
    if (method === 'weighted') {
        const byCategory = new Map();
        for (const entry of entries) {
            const key = entry.post.categoryId || '';
            const bucket = byCategory.get(key) || { earned: 0, possible: 0 };
            bucket.earned += entry.earned; bucket.possible += entry.possible;
            byCategory.set(key, bucket);
        }
        let weightSum = 0, total = 0;
        for (const [key, bucket] of byCategory) {
            const weight = Number(categories.find(category => category.id === key)?.weight) || 0;
            if (!weight || !bucket.possible) continue;
            weightSum += weight;
            total += weight * (bucket.earned / bucket.possible);
        }
        return weightSum ? Math.round((total / weightSum) * 10000) / 100 : null;
    }
    const earned = entries.reduce((sum, entry) => sum + entry.earned, 0);
    const possible = entries.reduce((sum, entry) => sum + entry.possible, 0);
    return possible ? Math.round((earned / possible) * 10000) / 100 : null;
}

/* ------------------------------------------------------------------ rich text */
// Allowed formatting: paragraphs, line breaks, italic, underline, strikethrough, lists, links, quotes, and code.
const ALLOWED = new Set(['p', 'br', 'i', 'em', 'u', 's', 'ul', 'ol', 'li', 'a', 'blockquote', 'code', 'pre', 'h3', 'div']);
const VOID = new Set(['br']);
function escapeText(text) {
    return String(text).replace(/&(?!(?:[a-z]+|#\d+|#x[0-9a-f]+);)/gi, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
function escapeAttr(text) {
    return String(text).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
function decodeEntities(text) {
    return String(text).replace(/&#(\d+);?/g, (m, n) => String.fromCodePoint(Number(n))).replace(/&#x([0-9a-f]+);?/gi, (m, n) => String.fromCodePoint(parseInt(n, 16)))
        .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
}
function safeHref(value) {
    const href = decodeEntities(value).trim().replace(/[\u0000-\u001f\u007f\s]+/g, '');
    return /^(https?:|mailto:)/i.test(href) ? href : null;
}
function sanitizeHtml(input, { maxLength = 100000, allowBold = false } = {}) {
    let html = String(input || '').slice(0, maxLength * 2);
    html = html.replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style|iframe|object|embed|template|svg|math|noscript|textarea|select|button|form)\b[\s\S]*?<\/\1\s*>/gi, '');
    const out = [];
    const stack = [];
    const pattern = /<(\/?)([a-zA-Z][a-zA-Z0-9]*)\b([^>]*)>|<[^>]*>?/g;
    let last = 0;
    let match;
    while ((match = pattern.exec(html))) {
        out.push(escapeText(html.slice(last, match.index)));
        last = pattern.lastIndex;
        if (!match[2]) continue;
        const closing = match[1] === '/';
        let tag = match[2].toLowerCase();
        if (tag === 'b') tag = 'strong';
        if (tag === 'h1' || tag === 'h2' || tag === 'h4' || tag === 'h5' || tag === 'h6') tag = 'h3';
        if (!ALLOWED.has(tag) && !(allowBold && tag === 'strong')) continue;
        if (closing) {
            const at = stack.lastIndexOf(tag);
            if (at < 0) continue;
            while (stack.length > at) out.push(`</${stack.pop()}>`);
            continue;
        }
        if (VOID.has(tag)) { out.push('<br>'); continue; }
        if (tag === 'a') {
            const hrefMatch = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(match[3]);
            const href = hrefMatch ? safeHref(hrefMatch[1] ?? hrefMatch[2] ?? hrefMatch[3]) : null;
            if (!href) continue;
            out.push(`<a href="${escapeAttr(href)}" target="_blank" rel="noopener noreferrer nofollow">`);
        } else out.push(`<${tag}>`);
        stack.push(tag);
    }
    out.push(escapeText(html.slice(last)));
    while (stack.length) out.push(`</${stack.pop()}>`);
    const result = out.join('');
    return result.length > maxLength ? null : result;
}
function htmlToText(html) {
    return decodeEntities(String(html || '').replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|li|h3|blockquote|pre)>/gi, '\n').replace(/<[^>]+>/g, '')).replace(/\n{3,}/g, '\n\n').trim();
}

/* ------------------------------------------------------------------ CSV and iCalendar */
function csvCell(value) {
    let text = value === null || value === undefined ? '' : String(value);
    // Spreadsheet formula injection: prefix cells that start with a formula character.
    if (/^[=+\-@\t\r]/.test(text)) text = "'" + text;
    return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}
function toCsv(rows) {
    return '\uFEFF' + rows.map(row => row.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

function icsText(text) {
    return String(text || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
}
function icsDate(ms) {
    return new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}
function fold(line) {
    const out = [];
    let rest = line;
    while (Buffer.byteLength(rest) > 74) {
        let cut = 74;
        while (Buffer.byteLength(rest.slice(0, cut)) > 74) cut--;
        out.push(rest.slice(0, cut));
        rest = ' ' + rest.slice(cut);
    }
    out.push(rest);
    return out.join('\r\n');
}
const RRULE = { daily: 'FREQ=DAILY', weekdays: 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR', weekly: 'FREQ=WEEKLY', biweekly: 'FREQ=WEEKLY;INTERVAL=2', monthly: 'FREQ=MONTHLY' };
// items: [{ uid, title, description, url, startsAt, endsAt, recurrence, repeatUntil, location }]
function toIcs(items, name = 'Munetios Classroom') {
    const stamp = icsDate(Date.now());
    const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Munetios//Munetios Classroom//EN', 'CALSCALE:GREGORIAN', `X-WR-CALNAME:${icsText(name)}`];
    for (const item of items) {
        lines.push('BEGIN:VEVENT', `UID:${item.uid}@classroom.munetios.com`, `DTSTAMP:${stamp}`, `DTSTART:${icsDate(item.startsAt)}`, `DTEND:${icsDate(item.endsAt || item.startsAt + 30 * 60 * 1000)}`, `SUMMARY:${icsText(item.title)}`);
        if (item.description) lines.push(`DESCRIPTION:${icsText(item.description)}`);
        if (item.location) lines.push(`LOCATION:${icsText(item.location)}`);
        if (item.url) lines.push(`URL:${item.url}`);
        if (item.recurrence && RRULE[item.recurrence]) lines.push(`RRULE:${RRULE[item.recurrence]}${item.repeatUntil ? ';UNTIL=' + icsDate(item.repeatUntil) : ''}`);
        lines.push('CATEGORIES:Munetios Classroom', 'END:VEVENT');
    }
    lines.push('END:VCALENDAR');
    return lines.map(fold).join('\r\n') + '\r\n';
}

module.exports = { GRADED_KINDS, WORK_KINDS, CLASSWORK_KINDS, POST_KINDS, workStatus, isAssignedTo, scoreQuiz, quizPoints, studentQuestions, overallGrade, sanitizeHtml, htmlToText, toCsv, toIcs };
