/*
 * OmniWrite Editor Engine: HTML in, document model out. Also removes anything unsafe from stored and pasted HTML.
 */
(function (root) {
    'use strict';
    const O = root.OmniEngine = root.OmniEngine || {};
    const S = O.schema;
    const TEXT = 3, ELEMENT = 1;

    /* ------------------------------------------------------------ what the editor adds to the page but never stores */
    const VIEW_CLASSES = ['omni-selected', 'omni-image-selected', 'omni-media-selected', 'omni-cell-selected', 'omni-object-selected'];
    const VIEW_ATTRIBUTES = new Set(['data-omni-blob-url', 'data-omni-a11y', 'data-omni-caret']);
    const isDecoration = node => node.nodeType === ELEMENT && node.hasAttribute('data-omni-decoration');
    const isTransparent = node => node.nodeType === ELEMENT && node.localName === 'mark' && node.classList.contains('find-highlight');
    const isIgnored = node => (node.nodeType !== TEXT && node.nodeType !== ELEMENT) || isDecoration(node);

    function readAttributes(element) {
        const attrs = {};
        for (const { name, value } of element.attributes) {
            if (VIEW_ATTRIBUTES.has(name) || name.startsWith('on')) continue;
            if (name === 'class') {
                const classes = value.split(/\s+/).filter(item => item && !VIEW_CLASSES.includes(item));
                if (classes.length) attrs.class = classes.join(' ');
            } else if (name === 'style') {
                if (value.trim()) attrs.style = value;
            } else if ((name === 'href' || name === 'src') && !safeUrl(value, element.localName)) continue;
            else attrs[name] = value;
        }
        return attrs;
    }

    /* ------------------------------------------------------------ safety */
    const UNSAFE_TAGS = 'script, object, embed, applet, base, meta, link, style, noscript, template, frame, frameset, form, svg script, math';
    function safeUrl(value, tag) {
        const url = String(value || '').replace(/[\u0000-\u0020\u00a0\u200b-\u200f\u2028\u2029\ufeff]/g, '').toLowerCase();
        if (!/^[a-z][a-z0-9+.-]*:/.test(url)) return true;
        if (/^(?:https?|mailto|tel|blob):/.test(url)) return true;
        if (tag === 'a') return /^data:application\/pdf[;,]/.test(url);
        return /^data:(?:image\/(?!svg)|audio\/|video\/|application\/pdf[;,])/.test(url);
    }
    const FRAME_HOSTS = [/(^|\.)munetios\.com$/, /(^|\.)youtube-nocookie\.com$/, /(^|\.)youtube\.com$/, /(^|\.)youtu\.be$/, /(^|\.)openstreetmap\.org$/];
    function safeFrame(value) {
        if (/^(?:blob:|data:application\/pdf[;,])/i.test(value || '')) return true;
        try {
            const url = new URL(value, root.location?.href);
            return /^https?:$/.test(url.protocol) && (url.origin === root.location?.origin || FRAME_HOSTS.some(host => host.test(url.hostname)));
        } catch { return false; }
    }
    const CODE_TAGS = 'script, object, embed, applet, base, meta, link, frame, frameset, svg script';
    // Pasted and imported HTML loses everything unsafe. A saved document (stored) keeps all its markup except code that
    // could run; frames from other sites stay in it, and the page's security policy keeps them from loading.
    function sanitizeTree(container, stored = false) {
        container.querySelectorAll(stored ? CODE_TAGS : UNSAFE_TAGS).forEach(node => node.remove());
        for (const element of container.querySelectorAll('*')) {
            for (const { name, value } of [...element.attributes]) {
                if (/^on/i.test(name) || name === 'srcdoc' || name === 'formaction' || name === 'ping') element.removeAttribute(name);
                else if (['href', 'src', 'xlink:href', 'action', 'poster', 'background', 'data'].includes(name) && !safeUrl(value, element.localName)) element.removeAttribute(name);
                else if (name === 'style' && /expression\s*\(|javascript:|-moz-binding|behavior\s*:/i.test(value)) element.removeAttribute(name);
            }
            if (!stored && element.localName === 'iframe' && element.hasAttribute('src') && !safeFrame(element.getAttribute('src'))) element.remove();
            if (element.localName === 'a' && element.getAttribute('target') === '_blank') element.setAttribute('rel', 'noopener noreferrer');
        }
        return container;
    }
    function sanitizeHtml(html, stored = false) {
        const template = document.createElement('template');
        template.innerHTML = String(html ?? '');
        sanitizeTree(template.content, stored);
        return template.innerHTML;
    }

    /* Pasted HTML: keeps structure and compatible formatting, drops the source page's layout. */
    const PASTE_TAGS = new Set('a b blockquote br caption code col colgroup dd del dl dt em figcaption figure h1 h2 h3 h4 h5 h6 hr i img ins li mark ol p pre s span strike strong sub sup table tbody td tfoot th thead tr u ul div input'.split(' '));
    const PASTE_ATTRIBUTES = new Set('href title alt src width height colspan rowspan start reversed type value dir lang checked'.split(' '));
    const PASTE_STYLES = new Set('font-family font-size font-weight font-style text-decoration text-decoration-line color background-color letter-spacing vertical-align text-align line-height text-indent margin-left margin-right border border-top border-right border-bottom border-left border-color border-style border-width border-collapse padding width height list-style-type white-space'.split(' '));
    const NATIVE_MARKER = 'data-omniwrite-fragment';
    function cleanPaste(html) {
        const source = String(html || '');
        const page = new DOMParser().parseFromString(source, 'text/html');
        const native = page.body.querySelector('[' + NATIVE_MARKER + ']');
        const body = native || page.body;
        convertWordLists(body);
        sanitizeTree(body);
        body.querySelectorAll('title, head, button, select, textarea, option').forEach(node => node.remove());
        if (native) return body.innerHTML;
        // Google Docs wraps the whole clipboard in one <b> that is not bold.
        body.querySelectorAll('b[id^="docs-internal-guid"]').forEach(node => node.replaceWith(...node.childNodes));
        const comments = document.createTreeWalker(body, NodeFilter.SHOW_COMMENT), dropped = [];
        while (comments.nextNode()) dropped.push(comments.currentNode);
        dropped.forEach(node => node.remove());
        for (const element of [...body.querySelectorAll('*')].reverse()) {
            const tag = element.localName;
            if (tag === 'font') {
                const styles = new Map();
                if (element.getAttribute('face')) styles.set('font-family', element.getAttribute('face'));
                if (element.getAttribute('color')) styles.set('color', element.getAttribute('color'));
                const next = document.createElement('span');
                if (styles.size) next.setAttribute('style', S.stringifyStyle(styles));
                next.append(...element.childNodes); element.replaceWith(next); continue;
            }
            if (!PASTE_TAGS.has(tag)) {
                if (S.BLOCK_TAGS.has(tag)) { const next = document.createElement('div'); next.append(...element.childNodes); element.replaceWith(next); }
                else if (S.MEDIA_TAGS.has(tag)) { if (!element.getAttribute('src') && !element.getAttribute('video-id')) element.remove(); }
                else element.replaceWith(...element.childNodes);
                continue;
            }
            const styles = S.parseStyle(element.getAttribute('style'));
            const block = S.BLOCK_TAGS.has(tag), cell = S.CELL_TAGS.has(tag) || tag === 'table' || tag === 'col';
            for (const [name, value] of styles) {
                const drop = !PASTE_STYLES.has(name) || /^(?:inherit|initial|unset|auto|normal|none|transparent|windowtext)$/i.test(value) && !['font-weight', 'font-style'].includes(name)
                    || (name === 'background-color' && /^(?:#fff(?:fff)?|white|rgba?\(255, ?255, ?255(?:, ?1)?\))$/i.test(value))
                    || (name === 'color' && /^(?:#000(?:000)?|black|rgb\(0, ?0, ?0\))$/i.test(value))
                    || (/^(?:border|padding|width|height)/.test(name) && !cell && tag !== 'img')
                    || (name === 'white-space' && !/pre/.test(value));
                if (drop) styles.delete(name);
            }
            // Inherited formatting that says nothing on a heading or bold tag.
            if (['b', 'strong'].includes(tag) && /^(?:normal|400)$/.test(styles.get('font-weight') || '')) { const next = document.createElement('span'); next.append(...element.childNodes); element.replaceWith(next); continue; }
            if (/^(?:normal|400)$/.test(styles.get('font-weight') || '') && !block) styles.delete('font-weight');
            if (styles.get('font-style') === 'normal') styles.delete('font-style');
            for (const { name } of [...element.attributes]) if (!PASTE_ATTRIBUTES.has(name)) element.removeAttribute(name);
            if (styles.size) element.setAttribute('style', S.stringifyStyle(styles));
            if (tag === 'input' && element.type !== 'checkbox') element.remove();
            if (tag === 'img' && !element.getAttribute('src')) element.remove();
            if (tag === 'span' && !element.attributes.length) element.replaceWith(...element.childNodes);
        }
        return body.innerHTML.replace(/<br class="Apple-interchange-newline">/g, '');
    }
    // Word saves list items as styled paragraphs with a typed bullet or number.
    function convertWordLists(body) {
        let lists = [];
        for (const line of [...body.querySelectorAll('p, h1, h2, h3, h4, h5, h6')]) {
            const match = /mso-list:\s*l(\d+)\s+level(\d+)/i.exec(line.getAttribute('style') || '');
            if (!match) { lists = []; continue; }
            const level = Number(match[2]);
            let marker = '';
            line.querySelectorAll('span[style*="mso-list:Ignore" i], span[style*="mso-list: Ignore" i]').forEach(node => { marker += node.textContent; node.remove(); });
            const tag = /^\s*(?:\d+|[a-z]{1,4}|[ivxlc]+)[.)]/i.test(marker) ? 'ol' : 'ul';
            const item = document.createElement('li');
            item.append(...line.childNodes);
            lists.length = Math.min(lists.length, level);
            if (!lists.length || lists[0].previous !== line.previousElementSibling && lists[0].list !== line.previousElementSibling) {
                const list = document.createElement(tag);
                line.replaceWith(list);
                list.append(item); lists = [{ list }];
                continue;
            }
            while (lists.length < level) {
                const list = document.createElement(tag), parent = lists[lists.length - 1].list;
                (parent.lastElementChild || parent.appendChild(document.createElement('li'))).append(list);
                lists.push({ list });
            }
            lists[level - 1].list.append(item);
            line.remove();
        }
    }

    /* ------------------------------------------------------------ element kinds */
    const blockCache = new WeakMap();
    function hasBlocks(element) {
        for (const child of element.children) {
            if (isDecoration(child)) continue;
            if (isBlock(child)) return true;
        }
        return false;
    }
    function isObject(element) {
        const tag = element.localName;
        if (S.VOID.has(tag) || S.MEDIA_TAGS.has(tag)) return true;
        if (element.getAttribute('contenteditable') === 'false' || element.classList.contains('omni-doc-icon') || element.classList.contains('page-break-block')) return true;
        return !S.MARK_TAGS.has(tag) && !S.BLOCK_TAGS.has(tag);
    }
    function isBlock(element) {
        const tag = element.localName;
        if (S.BLOCK_TAGS.has(tag)) return true;
        if (isObject(element) || !S.MARK_TAGS.has(tag)) return false;
        return element.firstElementChild ? hasBlocks(element) : false;
    }
    // A bookmark or other empty wrapper that carries information is kept as an object.
    const isEmptyWrapper = element => !element.firstChild || (!element.textContent && !element.querySelector('*'));

    /* ------------------------------------------------------------ inline content */
    // Lists the text nodes and objects of a line in order. This one walk defines what an offset means everywhere.
    function walkInline(nodes, visit, marks = [], markOf = createMarkOf()) {
        for (const node of nodes) {
            if (isIgnored(node)) continue;
            if (node.nodeType === TEXT) { if (node.data) visit(node, marks, true); continue; }
            if (isTransparent(node)) { walkInline(node.childNodes, visit, marks, markOf); continue; }
            if (isObject(node)) { visit(node, marks, false); continue; }
            if (isEmptyWrapper(node)) {
                const attrs = readAttributes(node);
                if (Object.keys(attrs).some(name => !['style', 'face', 'size', 'color'].includes(name))) visit(node, marks, false);
                continue;
            }
            const caretHost = node.hasAttribute('data-omni-caret') || node.hasAttribute('data-omni-caret-size');
            walkInline(node.childNodes, caretHost ? (child, all, text) => visit(child, all, text, true) : visit, node.hasAttribute('data-omni-caret') ? marks : [...marks, markOf(node)], markOf);
        }
    }
    function createMarkOf() {
        return element => {
            const attrs = readAttributes(element);
            delete attrs['data-omni-caret-size'];
            const known = blockCache.get(element);
            const plain = S.isPlainMark(element.localName, attrs);
            const mark = known && known.tag === element.localName && S.sameAttrs(known.attrs, attrs) ? known
                : plain ? { tag: element.localName, attrs } : { tag: element.localName, attrs, k: known?.k || S.createId() };
            blockCache.set(element, mark);
            return mark;
        };
    }
    /* Objects are compared and stored by a cleaned copy of their HTML, not by the live element. */
    const objects = new WeakMap();
    let objectCleaner = null;
    function cleanObject(element) {
        if (!element.firstElementChild && element.localName !== 'img' && !S.MEDIA_TAGS.has(element.localName)) {
            return S.VOID.has(element.localName) ? '<' + element.localName + attributesOf(element) + '>' : '<' + element.localName + attributesOf(element) + '>' + element.innerHTML + '</' + element.localName + '>';
        }
        // An inert document: copying a picture or player here neither loads nor starts it.
        const inert = document.createElement('template').content.ownerDocument, holder = inert.createElement('div');
        holder.append(inert.importNode(element, true));
        const custom = objectCleaner?.(holder);
        const content = document.createElement('template');
        content.innerHTML = custom ?? holder.innerHTML;
        for (const node of content.content.querySelectorAll('*')) {
            VIEW_CLASSES.forEach(name => node.classList.remove(name));
            if (node.getAttribute('class') === '') node.removeAttribute('class');
            if (node.getAttribute('style') === '') node.removeAttribute('style');
            for (const name of [...VIEW_ATTRIBUTES]) node.removeAttribute(name);
            for (const { name } of [...node.attributes]) if (/^on/i.test(name)) node.removeAttribute(name);
        }
        return content.innerHTML;
    }
    const attributesOf = element => Object.entries(readAttributes(element)).filter(([name, value]) => !(element.localName === 'div' && name === 'contenteditable' && value === 'false' && element.classList.contains('page-break-block')))
        .map(([name, value]) => ' ' + name + '="' + S.escapeAttribute(value) + '"').join('');
    function objectOf(element) {
        let entry = objects.get(element);
        if (!entry) { entry = { id: S.createId(), html: null }; objects.set(element, entry); }
        if (entry.html === null) entry.html = cleanObject(element);
        return entry;
    }
    const bindObject = (element, id, html) => objects.set(element, { id, html });
    const forgetObject = element => { const entry = objects.get(element); if (entry) entry.html = null; };

    // Reads a line. With refs, each entry also carries its DOM node and length, for cursor positions.
    function readInline(nodes, tag = '') {
        const content = [], refs = [];
        walkInline(nodes, (node, marks, text, caretHost) => {
            if (text) {
                const value = caretHost ? node.data.replace(/\u200b/g, '') : node.data;
                refs.push({ node, text: true, size: value.length, skip: caretHost && value.length !== node.data.length, marks });
                if (value) content.push({ t: value, m: marks });
            } else {
                const br = node.localName === 'br';
                const entry = br ? objects.get(node) || (objects.set(node, { id: S.createId(), html: '<br>' }), objects.get(node)) : objectOf(node);
                refs.push({ node, text: false, size: 1, marks });
                content.push({ a: br ? 'br' : node.localName, id: entry.id, html: entry.html ?? '<br>', m: marks });
            }
        });
        // The last <br> only holds the line open; it is not part of the text.
        let em;
        const last = content[content.length - 1];
        if (last?.a === 'br') {
            content.pop(); refs[refs.length - 1].size = 0; refs[refs.length - 1].placeholder = true;
            if (!content.length) em = last.m;
        } else if (!content.length && refs.length) em = refs[refs.length - 1].marks;
        const pre = tag === 'pre';
        // Source line breaks inside an otherwise empty block are not text.
        if (!pre && content.length === 1 && S.isText(content[0]) && /^[ \t\r\n]*\n[ \t\r\n]*$/.test(content[0].t)) content.pop();
        return { content: S.normalizeContent(pre ? content.map(item => (item.a === 'br' ? { t: '\n', m: item.m } : item)) : content), em: em?.length ? em : undefined, refs };
    }

    /* ------------------------------------------------------------ blocks */
    const NO_TEXT = S.STRUCT_TAGS;
    // Splits the child nodes of a container into blocks and runs of bare text.
    function groupChildren(nodes) {
        const groups = [];
        let run = null;
        for (const node of nodes) {
            if (isIgnored(node)) continue;
            const block = node.nodeType === ELEMENT && !isTransparent(node) && (isBlock(node) || S.MEDIA_TAGS.has(node.localName) || (isObject(node) && (node.classList.contains('page-break-block') || S.BLOCK_TAGS.has(node.localName))));
            if (block) { run = null; groups.push({ element: node }); continue; }
            if (!run) { run = { nodes: [] }; groups.push(run); }
            run.nodes.push(node);
        }
        return groups.filter(group => group.element || group.nodes.some(node => (node.nodeType === TEXT ? /[^ \t\r\n\f]/.test(node.data) : true)));
    }
    const objectTag = element => (element.classList.contains('page-break-block') ? 'page-break' : element.localName);
    const isBlockObject = element => isObject(element) || element.localName === 'hr';

    /* bind(node, element | null, nodes) lets the view remember which DOM belongs to which model node. */
    function parseElement(element, bind) {
        if (isBlockObject(element)) {
            const entry = objectOf(element), node = { id: entry.id, kind: 'atom', tag: objectTag(element), html: entry.html };
            bind?.(node, element);
            return [node];
        }
        const tag = element.localName, attrs = readAttributes(element);
        if (!NO_TEXT.has(tag) && !hasBlocks(element)) {
            const { content, em } = readInline(element.childNodes, tag);
            const node = S.textNode(tag, content, attrs, em);
            bind?.(node, element);
            return [node];
        }
        // HTML does not allow blocks inside a paragraph or heading; saving that would break on the next load. Split it.
        if (tag === 'p' || S.HEADINGS.has(tag)) {
            return groupChildren(element.childNodes).flatMap(group => {
                if (group.element) return parseElement(group.element, bind);
                const { content, em } = readInline(group.nodes, tag);
                return content.length ? [S.textNode(tag, content, { ...attrs }, em)] : [];
            });
        }
        const node = S.boxNode(tag, parseChildren(element.childNodes, bind), attrs);
        if (!node.children.length && !NO_TEXT.has(tag)) { const text = S.textNode(tag, [], attrs); bind?.(text, element); return [text]; }
        bind?.(node, element);
        return [node];
    }
    function parseRun(nodes, bind) {
        const { content, em } = readInline(nodes);
        const node = S.textNode('', content, {}, em);
        bind?.(node, null, nodes);
        return node;
    }
    const parseChildren = (nodes, bind) => groupChildren(nodes).flatMap(group => (group.element ? parseElement(group.element, bind) : [parseRun(group.nodes, bind)]));
    function parseHtml(html) {
        const template = document.createElement('template');
        template.innerHTML = sanitizeHtml(html);
        return parseChildren(template.content.childNodes);
    }
    // Reads the stored format: page sections, or older documents saved as one block of HTML.
    function parseDocument(html) {
        const template = document.createElement('template');
        template.innerHTML = sanitizeHtml(html, true);
        const pages = [...template.content.querySelectorAll('.omniwrite-page')];
        const sections = (pages.length ? pages : [template.content]).map(page => {
            const children = parseChildren(page.childNodes);
            return S.sectionNode(children.length ? children : [S.textNode('p')]);
        });
        return S.documentNode(sections);
    }

    O.parser = {
        VIEW_CLASSES, VIEW_ATTRIBUTES, NATIVE_MARKER, isDecoration, isTransparent, isIgnored, isObject, isBlock, isBlockObject, hasBlocks, readAttributes, readInline, groupChildren,
        parseElement, parseRun, parseChildren, parseHtml, parseDocument, sanitizeHtml, sanitizeTree, cleanPaste, safeUrl, safeFrame,
        objectOf, bindObject, forgetObject, cleanObject, objectTag,
        rememberMark: (element, mark) => blockCache.set(element, mark),
        setObjectCleaner: cleaner => { objectCleaner = cleaner; }
    };
})(typeof globalThis !== 'undefined' ? globalThis : self);
