/*
 * OmniWrite Editor Engine: document schema (no DOM; also runs in Node and in workers).
 *
 * A document is a tree:
 *   doc      { id, kind:'doc', version, attrs, children:[section] }
 *   section  { id, kind:'section', attrs, children:[block] }      one stored <section class="omniwrite-page">
 *   box      { id, kind:'box',  tag, attrs, children:[block] }    lists, tables, rows, cells with blocks, quotes, figures...
 *   text     { id, kind:'text', tag, attrs, content:[item], em? } paragraphs, headings, list items, cells with only text
 *   atom     { id, kind:'atom', tag, html }                       dividers, page breaks, media players, locked blocks
 *
 * tag '' on a text node is an anonymous line: bare text beside blocks, stored without a wrapper of its own.
 * em holds the formatting of an empty line, so typing into it keeps the font, size, and color that were set.
 *
 * content items are either text runs { t:'text', m:[mark] } or inline objects { a:'img', id, html, m:[mark] }.
 * A mark is one inline wrapper { tag, attrs, k? }, listed from the outermost to the innermost.
 * k is an identity for wrappers that must not be merged with an equal neighbor (badges, comments, bookmarks).
 */
(function (root) {
    'use strict';
    const O = root.OmniEngine = root.OmniEngine || {};
    const SCHEMA_VERSION = 1;

    const session = (() => {
        const bytes = new Uint8Array(5);
        root.crypto.getRandomValues(bytes);
        return Array.from(bytes, value => value.toString(36).padStart(2, '0')).join('');
    })();
    let counter = 0;
    const createId = () => 'o' + session + (counter++).toString(36);

    const set = text => new Set(text.split(' '));
    const VOID = set('area base br col embed hr img input link meta param source track wbr');
    const MARK_TAGS = set('a abbr b bdi bdo big cite code data del dfn em font i ins kbd label mark q s samp small span strike strong sub sup time tt u var');
    const BLOCK_TAGS = set('address article aside blockquote caption center col colgroup dd details dialog div dl dt fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hgroup hr li main menu nav ol p pre section summary table tbody td tfoot th thead tr ul');
    // Always hold blocks, even when empty.
    const STRUCT_TAGS = set('ul ol menu dl table thead tbody tfoot tr colgroup');
    const HEADINGS = set('h1 h2 h3 h4 h5 h6');
    const CELL_TAGS = set('td th');
    const MEDIA_TAGS = set('video audio iframe omni-video-player omni-audio-player munetios-youtube-player supervidplayer-embed');
    // Editing never merges text across the edge of one of these.
    const ISOLATING = set('td th caption figcaption figure summary details');

    /* ------------------------------------------------------------ inline styles */
    // Reads a style attribute without the browser, so custom properties and quoted values survive untouched.
    const styleCache = new Map();
    function parseStyle(css) {
        const source = String(css || '');
        if (styleCache.has(source)) return new Map(styleCache.get(source));
        const styles = new Map();
        let quote = '', depth = 0, start = 0;
        const add = end => {
            const part = source.slice(start, end);
            const colon = part.indexOf(':');
            if (colon < 1) return;
            let name = part.slice(0, colon).trim();
            const value = part.slice(colon + 1).trim();
            if (!name.startsWith('--')) name = name.toLowerCase();
            if (name && value) { styles.delete(name); styles.set(name, value); }
        };
        for (let index = 0; index < source.length; index += 1) {
            const character = source[index];
            if (character === '\\') { index += 1; continue; }
            if (quote) { if (character === quote) quote = ''; continue; }
            if (character === '"' || character === "'") quote = character;
            else if (character === '(') depth += 1;
            else if (character === ')') depth = Math.max(0, depth - 1);
            else if (character === ';' && !depth) { add(index); start = index + 1; }
        }
        add(source.length);
        if (styleCache.size > 4000) styleCache.clear();
        styleCache.set(source, styles);
        return new Map(styles);
    }
    const stringifyStyle = styles => Array.from(styles, ([name, value]) => name + ': ' + value + ';').join(' ');
    function withStyle(attrs, changes) {
        const styles = parseStyle(attrs?.style);
        for (const [name, value] of Object.entries(changes)) {
            if (value === null || value === undefined || value === '') styles.delete(name);
            else { styles.delete(name); styles.set(name, String(value)); }
        }
        const next = { ...attrs };
        if (styles.size) next.style = stringifyStyle(styles); else delete next.style;
        return next;
    }
    const styleOf = (attrs, name) => attrs?.style ? parseStyle(attrs.style).get(name) : undefined;

    /* ------------------------------------------------------------ marks */
    const markKeys = new WeakMap();
    function markKey(mark) {
        let key = markKeys.get(mark);
        if (key === undefined) {
            const attrs = mark.attrs || {};
            key = mark.tag + '|' + Object.keys(attrs).sort().map(name => name + '=' + attrs[name]).join('|') + '|' + (mark.k || '');
            markKeys.set(mark, key);
        }
        return key;
    }
    const sameMarks = (left, right) => left === right ||
        (left.length === right.length && left.every((mark, index) => mark === right[index] || markKey(mark) === markKey(right[index])));
    const PLAIN_STYLES = set('font-family font-size font-weight font-style font-variant color letter-spacing text-decoration text-decoration-line text-decoration-color text-decoration-style vertical-align font-feature-settings font-variation-settings line-height word-spacing text-transform background-color');
    // A plain mark only changes how characters look, so equal neighbors can share one wrapper.
    function isPlainMark(tag, attrs) {
        const names = Object.keys(attrs || {});
        if (tag === 'a') return !attrs.id && !attrs.name;
        if (names.some(name => !['style', 'face', 'size', 'color'].includes(name))) return false;
        return Array.from(parseStyle(attrs?.style).keys()).every(name => PLAIN_STYLES.has(name) || name.startsWith('--'));
    }
    const createMark = (tag, attrs = {}, k) => (k ? { tag, attrs, k } : isPlainMark(tag, attrs) ? { tag, attrs } : { tag, attrs, k: createId() });

    /* ------------------------------------------------------------ inline content */
    const isText = item => typeof item.t === 'string';
    const itemSize = item => (isText(item) ? item.t.length : 1);
    const contentSize = content => content.reduce((total, item) => total + itemSize(item), 0);
    const contentText = (content, object = '\uFFFC') => content.map(item => (isText(item) ? item.t : item.a === 'br' ? '\n' : object)).join('');
    function normalizeContent(content) {
        const output = [];
        for (const item of content) {
            if (isText(item) && !item.t) continue;
            const last = output[output.length - 1];
            if (isText(item) && last && isText(last) && sameMarks(last.m, item.m)) output[output.length - 1] = { t: last.t + item.t, m: last.m };
            else output.push(item);
        }
        return output;
    }
    function sliceContent(content, from, to = Infinity) {
        const output = [];
        let position = 0;
        for (const item of content) {
            const size = itemSize(item), start = Math.max(0, from - position), end = Math.min(size, to - position);
            if (end > start) output.push(isText(item) ? (start === 0 && end === size ? item : { t: item.t.slice(start, end), m: item.m }) : item);
            position += size;
            if (position >= to) break;
        }
        return output;
    }
    // Code blocks hold line breaks as text; every other line holds them as <br>.
    function convertBreaks(content, from, to) {
        if (to === 'pre') return content.some(item => item.a === 'br') ? normalizeContent(content.map(item => (item.a === 'br' ? { t: '\n', m: item.m } : item))) : content;
        if (from !== 'pre') return content;
        return normalizeContent(content.flatMap(item => (isText(item) ? item.t.split('\n').flatMap((line, index) => [...(index ? [lineBreak(item.m)] : []), ...(line ? [{ t: line, m: item.m }] : [])]) : [item])));
    }
    function balanceSpaces(content, offset) {
        const text = contentText(content), edge = character => character === undefined || character === '\n';
        const changes = new Map();
        const look = index => {
            const now = changes.get(index) || text[index];
            if (now !== ' ' && now !== '\u00a0') return;
            const before = changes.get(index - 1) || text[index - 1], after = text[index + 1];
            const needed = edge(before) || edge(after) || before === ' ';
            if (needed && now === ' ') changes.set(index, '\u00a0');
            else if (!needed && now === '\u00a0' && before !== '\u00a0' && after !== ' ' && after !== '\u00a0') changes.set(index, ' ');
        };
        look(offset - 2); look(offset - 1); look(offset);
        if (![...changes].some(([index, value]) => text[index] !== value)) return content;
        let position = 0;
        return content.map(item => {
            const start = position;
            position += itemSize(item);
            if (!isText(item)) return item;
            let next = item.t;
            for (const [index, value] of changes) if (index >= start && index < position) next = next.slice(0, index - start) + value + next.slice(index - start + 1);
            return next === item.t ? item : { t: next, m: item.m };
        });
    }
    const spliceContent = (content, from, to, insert) => normalizeContent([...sliceContent(content, 0, from), ...insert, ...sliceContent(content, to)]);
    const sameItem = (left, right) => left === right || (isText(left)
        ? isText(right) && left.t === right.t && sameMarks(left.m, right.m)
        : !isText(right) && left.id === right.id && left.html === right.html && sameMarks(left.m, right.m));
    const sameContent = (left, right) => left === right || (left.length === right.length && left.every((item, index) => sameItem(item, right[index])));
    const sameAttrs = (left = {}, right = {}) => {
        const names = Object.keys(left);
        return names.length === Object.keys(right).length && names.every(name => left[name] === right[name]);
    };
    // Formatting that text typed at this offset takes on. A link does not grow when typing at its edge.
    function marksAt(node, offset) {
        if (!node || node.kind !== 'text') return [];
        if (!node.content.length) return node.em || [];
        let position = 0, before = null, after = null;
        for (const item of node.content) {
            const size = itemSize(item);
            if (position < offset) before = item;
            if (position + size > offset && !after) after = item;
            position += size;
        }
        const source = before && !(before.a === 'br' && after) ? before : after;
        if (!source) return [];
        if (source === before && source === after) return source.m;
        return source.m.filter(mark => mark.tag !== 'a' || (before && after && before.m.some(other => markKey(other) === markKey(mark)) && after.m.some(other => markKey(other) === markKey(mark))));
    }

    /* ------------------------------------------------------------ nodes */
    const textNode = (tag, content = [], attrs = {}, em) => {
        const node = { id: createId(), kind: 'text', tag, attrs, content: normalizeContent(content) };
        if (em?.length && !node.content.length) node.em = em;
        return node;
    };
    const boxNode = (tag, children = [], attrs = {}) => ({ id: createId(), kind: 'box', tag, attrs, children });
    const atomNode = (tag, html) => ({ id: createId(), kind: 'atom', tag, html });
    const sectionNode = (children = [], attrs = {}) => ({ id: createId(), kind: 'section', attrs, children });
    const documentNode = (children = [], attrs = {}) => ({ id: createId(), kind: 'doc', version: SCHEMA_VERSION, attrs, children });
    const inlineAtom = (tag, html, marks = []) => ({ a: tag, id: createId(), html, m: marks });
    const lineBreak = (marks = []) => inlineAtom('br', '<br>', marks);
    // Fresh ids for copied content, so a pasted block never shares an identity with its source.
    function cloneTree(node) {
        const copy = { ...node, id: createId() };
        if (node.children) copy.children = node.children.map(cloneTree);
        if (node.content) copy.content = node.content.map(item => (isText(item) ? item : { ...item, id: createId() }));
        return copy;
    }
    function typeOf(node) {
        if (node.kind === 'doc' || node.kind === 'section') return node.kind;
        const { tag } = node, classes = ' ' + (node.attrs?.class || '') + ' ';
        if (node.kind === 'atom') return tag === 'hr' ? 'divider' : tag === 'page-break' ? 'pageBreak' : MEDIA_TAGS.has(tag) ? 'embed' : 'object';
        if (HEADINGS.has(tag)) return 'heading';
        if (tag === 'li') return isChecklistItem(node) ? 'checklistItem' : 'listItem';
        if (tag === 'ul') return 'bulletList';
        if (tag === 'ol') return classes.includes(' omni-footnotes ') ? 'footnotes' : 'orderedList';
        if (tag === 'table') return 'table';
        if (tag === 'tr') return 'tableRow';
        if (CELL_TAGS.has(tag)) return 'tableCell';
        if (tag === 'blockquote') return 'quote';
        if (tag === 'pre') return 'codeBlock';
        if (tag === 'figure') return 'figure';
        if (node.kind === 'text') return 'paragraph';
        return 'container';
    }
    const isCheckbox = item => !!item && item.a === 'input' && /type="?checkbox/i.test(item.html);
    const isChecklistItem = node => isCheckbox(node.content?.find(item => !isText(item) || item.t.trim()));

    /* ------------------------------------------------------------ HTML output */
    const escapeText = value => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\u00a0/g, '&nbsp;');
    const escapeAttribute = value => String(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/\u00a0/g, '&nbsp;');
    const attributesHtml = attrs => Object.keys(attrs || {}).map(name => ' ' + name + '="' + escapeAttribute(attrs[name]) + '"').join('');
    const needsPlaceholder = (content, tag) => {
        const last = content[content.length - 1];
        return !last || last.a === 'br' || (tag === 'pre' && isText(last) && last.t.endsWith('\n'));
    };
    function contentHtml(content, em, tag) {
        let html = '';
        let open = [];
        const move = marks => {
            let shared = 0;
            while (shared < open.length && shared < marks.length && markKey(open[shared]) === markKey(marks[shared])) shared += 1;
            for (let index = open.length - 1; index >= shared; index -= 1) html += '</' + open[index].tag + '>';
            for (let index = shared; index < marks.length; index += 1) html += '<' + marks[index].tag + attributesHtml(marks[index].attrs) + '>';
            open = marks;
        };
        for (const item of content) {
            move(item.m);
            html += isText(item) ? escapeText(item.t) : item.html;
        }
        if (needsPlaceholder(content, tag)) { if (!content.length) move(em || []); html += '<br>'; }
        move([]);
        return html;
    }
    function nodeHtml(node, childHtml = nodeHtml) {
        if (node.kind === 'atom') return node.html;
        const inner = node.kind === 'text' ? contentHtml(node.content, node.em, node.tag) : node.children.map(child => childHtml(child)).join('');
        if (node.kind === 'section' || node.kind === 'doc' || !node.tag) return inner;
        // The parser drops a newline right after <pre>, so one that belongs to the text is doubled.
        const lead = node.tag === 'pre' && inner.startsWith('\n') ? '\n' : '';
        return '<' + node.tag + attributesHtml(node.attrs) + '>' + lead + inner + '</' + node.tag + '>';
    }
    // The stored OmniWrite format: one <section class="omniwrite-page"> for each page section.
    const documentHtml = (doc, childHtml = nodeHtml) => doc.children.map((section, index) =>
        '<section class="omniwrite-page" data-page-index="' + (index + 1) + '">' + childHtml(section) + '</section>').join('');

    /* ------------------------------------------------------------ validation */
    function validate(doc) {
        const errors = [], ids = new Set();
        const fail = (node, message) => errors.push({ id: node?.id || null, message });
        const own = (node) => {
            if (typeof node.id !== 'string' || !node.id) fail(node, 'missing id');
            else if (ids.has(node.id)) fail(node, 'duplicate id');
            else ids.add(node.id);
        };
        const checkMarks = (node, marks) => {
            if (!Array.isArray(marks)) return fail(node, 'marks must be a list');
            for (const mark of marks) if (!MARK_TAGS.has(mark?.tag) || typeof mark.attrs !== 'object' || !mark.attrs) fail(node, 'invalid mark');
        };
        const visit = (node, parent) => {
            if (!node || typeof node !== 'object') return fail(parent, 'invalid node');
            own(node);
            if (node.kind === 'atom') { if (typeof node.html !== 'string') fail(node, 'object without html'); return; }
            if (node.kind === 'text') {
                if (typeof node.tag !== 'string' || !Array.isArray(node.content)) return fail(node, 'invalid text block');
                if (STRUCT_TAGS.has(node.tag)) fail(node, node.tag + ' cannot hold text directly');
                for (const item of node.content) {
                    if (isText(item) ? !item.t : typeof item.html !== 'string' || !item.id) fail(node, 'invalid inline item');
                    checkMarks(node, item.m);
                    if (!isText(item)) own(item);
                }
                if (node.em) checkMarks(node, node.em);
                return;
            }
            if (!['doc', 'section', 'box'].includes(node.kind) || !Array.isArray(node.children)) return fail(node, 'invalid container');
            if (node.kind === 'section' && !node.children.length) fail(node, 'empty section');
            if (node.kind === 'doc' && node.children.some(child => child?.kind !== 'section')) fail(node, 'a document holds sections');
            if (node.tag === 'tr' && node.children.some(child => !CELL_TAGS.has(child?.tag))) fail(node, 'a row holds cells');
            if (node.tag === 'table' && !node.children.some(child => ['tr', 'tbody', 'thead', 'tfoot'].includes(child?.tag))) fail(node, 'table without rows');
            node.children.forEach(child => visit(child, node));
        };
        if (doc?.kind !== 'doc') return [{ id: null, message: 'not a document' }];
        if (doc.version !== SCHEMA_VERSION) fail(doc, 'unsupported schema version');
        visit(doc, null);
        return errors;
    }

    /* ------------------------------------------------------------ versions */
    // Each entry moves a document one version up, and back down again, so a migration can always be reversed.
    const migrations = new Map();
    function registerMigration(from, { up, down }) {
        if (typeof up !== 'function' || typeof down !== 'function') throw new TypeError('A migration needs both directions');
        migrations.set(from, { up, down });
    }
    function migrate(doc, target = SCHEMA_VERSION) {
        let current = structuredClone(doc);
        if (!Number.isInteger(current?.version)) throw new Error('Unknown document version');
        while (current.version !== target) {
            const rising = current.version < target;
            const step = migrations.get(rising ? current.version : current.version - 1);
            if (!step) throw new Error('No migration from document version ' + current.version);
            const next = (rising ? step.up : step.down)(structuredClone(current));
            next.version = current.version + (rising ? 1 : -1);
            current = next;
        }
        return current;
    }
    const FORMAT = 'omniwrite-engine-document';
    const toJSON = doc => ({ format: FORMAT, version: doc.version, document: doc });
    function fromJSON(value) {
        const data = typeof value === 'string' ? JSON.parse(value) : value;
        if (data?.format !== FORMAT || !data.document) throw new Error('Not an OmniWrite engine document');
        const doc = migrate(data.document), errors = validate(doc);
        if (errors.length) throw new Error('Invalid document: ' + errors[0].message);
        return doc;
    }

    O.schema = {
        SCHEMA_VERSION, VOID, MARK_TAGS, BLOCK_TAGS, STRUCT_TAGS, HEADINGS, CELL_TAGS, MEDIA_TAGS, ISOLATING,
        createId, parseStyle, stringifyStyle, withStyle, styleOf,
        markKey, sameMarks, isPlainMark, createMark, marksAt,
        isText, itemSize, contentSize, contentText, normalizeContent, convertBreaks, balanceSpaces, sliceContent, spliceContent, sameItem, sameContent, sameAttrs,
        textNode, boxNode, atomNode, sectionNode, documentNode, inlineAtom, lineBreak, cloneTree, typeOf, isCheckbox, isChecklistItem,
        escapeText, escapeAttribute, needsPlaceholder, contentHtml, nodeHtml, documentHtml,
        validate, registerMigration, migrate, toJSON, fromJSON
    };
    if (typeof module === 'object' && module.exports) module.exports = O;
})(typeof globalThis !== 'undefined' ? globalThis : self);
