/*
 * OmniWrite Editor Engine: rendering and selection.
 *
 * The view knows which DOM belongs to which model node and only touches what an edit changed. Text typed by the
 * browser (including IME, autocorrect, and dictation) stays in the page as is; the view reads it back into the model.
 * Changes other OmniWrite modules make to the page are picked up the same way, by a MutationObserver.
 */
(function (root) {
    'use strict';
    const O = root.OmniEngine = root.OmniEngine || {};
    const S = O.schema, P = O.parser;

    class View {
        constructor(engine) {
            this.engine = engine;
            this.elements = new Map();   // node id -> element (null for bare text)
            this.kinds = new Map();      // node id -> kind its DOM was made for
            this.runs = new Map();       // bare text id -> its top-level DOM nodes
            this.ids = new WeakMap();    // DOM node -> node id
            this.objects = new Map();    // inline or block object id -> live element, reused so players and pictures survive edits
            this.surfaces = new Map();   // section id -> editable host
            this.fresh = [];
            this.queue = [];
            this.observer = new MutationObserver(records => { this.queue.push(...records); this.engine.syncFromPage(); });
        }
        get model() { return this.engine.model; }

        /* ------------------------------------------------------------ mapping */
        bind(node, element, nodes) {
            this.kinds.set(node.id, node.kind);
            if (element) {
                this.elements.set(node.id, element);
                this.ids.set(element, node.id);
                this.runs.delete(node.id);
                if (node.kind === 'atom') { P.bindObject(element, node.id, node.html); this.objects.set(node.id, element); }
            } else {
                this.elements.set(node.id, null);
                this.runs.set(node.id, [...nodes]);
                nodes.forEach(child => this.ids.set(child, node.id));
            }
            if (node.kind === 'text') this.trackObjects(element ? element.childNodes : nodes);
        }
        trackObjects(nodes) {
            const { refs } = P.readInline(nodes);
            for (const ref of refs) if (!ref.text && ref.node.localName !== 'br') this.objects.set(P.objectOf(ref.node).id, ref.node);
        }
        unbind(id) {
            const element = this.elements.get(id);
            if (element && this.ids.get(element) === id) this.ids.delete(element);
            this.runs.get(id)?.forEach(node => { if (this.ids.get(node) === id) this.ids.delete(node); });
            this.elements.delete(id); this.runs.delete(id); this.kinds.delete(id);
        }
        host(id) { return this.surfaces.get(id) || this.elements.get(id); }
        // The DOM nodes that make up a text block's line.
        lineNodes(id) { const element = this.elements.get(id); return element ? element.childNodes : this.runs.get(id) || []; }
        surfaceOf(node) { const element = node?.nodeType === 1 ? node : node?.parentElement; for (const [, host] of this.surfaces) if (host === element || host.contains(element)) return host; return null; }
        idOf(node) {
            for (let current = node; current; current = current.parentNode) {
                const id = this.ids.get(current);
                if (id && this.model.has(id)) return id;
                for (const [section, host] of this.surfaces) if (host === current) return section;
            }
            return null;
        }

        /* ------------------------------------------------------------ attaching to a page that is already shown */
        adopt(hosts) {
            const sections = hosts.map(host => {
                P.sanitizeTree(host, true);
                const pending = [];
                const children = P.parseChildren(host.childNodes, (node, element, nodes) => pending.push([node, element, nodes]));
                const section = S.sectionNode(children);
                pending.forEach(entry => this.bind(...entry));
                this.surfaces.set(section.id, host);
                this.ids.set(host, section.id);
                return section;
            });
            return S.documentNode(sections);
        }
        observe() {
            for (const host of this.surfaces.values()) this.observer.observe(host, { childList: true, subtree: true, characterData: true, attributes: true });
        }
        disconnect() { this.observer.disconnect(); this.queue = []; }
        takeRecords() { const records = [...this.queue, ...this.observer.takeRecords()]; this.queue = []; return records; }
        // Runs a change the observer must not report back.
        quietly(change) {
            const waiting = this.observer.takeRecords();
            this.queue.push(...waiting);
            try { return change(); } finally { this.observer.takeRecords(); }
        }

        /* ------------------------------------------------------------ rendering */
        createElement(tag, attrs) {
            const element = document.createElement(tag);
            this.writeAttributes(element, attrs);
            return element;
        }
        writeAttributes(element, attrs = {}) {
            const current = P.readAttributes(element);
            for (const name of Object.keys(current)) if (!(name in attrs)) {
                if (name === 'class') element.classList.remove(...current.class.split(/\s+/)); else element.removeAttribute(name);
            }
            for (const [name, value] of Object.entries(attrs)) {
                if (current[name] === value || /^on/i.test(name) || ((name === 'href' || name === 'src') && !P.safeUrl(value, element.localName))) continue;
                if (name === 'class') { const own = P.VIEW_CLASSES.filter(item => element.classList.contains(item)); element.setAttribute('class', [value, ...own].join(' ')); }
                else element.setAttribute(name, value);
            }
            if (element.getAttribute('class') === '') element.removeAttribute('class');
        }
        objectElement(id, html) {
            const known = this.objects.get(id);
            if (known) {
                if (P.objectOf(known).html === html) return known;
                if (known.localName === 'img' && this.patchImage(known, html)) { P.bindObject(known, id, html); return known; }
            }
            const template = document.createElement('template');
            template.innerHTML = html;
            P.sanitizeTree(template.content, true);
            const element = document.importNode(template.content, true).firstElementChild || document.createElement('span');
            if (element.classList.contains('page-break-block')) element.setAttribute('contenteditable', 'false');
            P.bindObject(element, id, html);
            this.objects.set(id, element);
            if (element.localName !== 'br' && element.localName !== 'input') this.fresh.push(element);
            return element;
        }
        // Undoing a resize or crop keeps the loaded picture instead of loading it again.
        patchImage(image, html) {
            const template = document.createElement('template');
            template.innerHTML = html;
            const next = template.content.firstElementChild;
            if (next?.localName !== 'img') return false;
            const same = ['data-omniwrite-image-id', 'data-omniwrite-shared-image'].every(name => next.getAttribute(name) === image.getAttribute(name));
            if (!same) return false;
            for (const { name } of [...image.attributes]) if (!next.hasAttribute(name) && !['src', 'class', 'data-omni-blob-url'].includes(name)) image.removeAttribute(name);
            for (const { name, value } of next.attributes) if (image.getAttribute(name) !== value) image.setAttribute(name, value);
            return true;
        }
        lineFragment(node) {
            const fragment = document.createDocumentFragment();
            let open = [], hosts = [fragment];
            const move = marks => {
                let shared = 0;
                while (shared < open.length && shared < marks.length && S.markKey(open[shared]) === S.markKey(marks[shared])) shared += 1;
                hosts.length = shared + 1;
                for (const mark of marks.slice(shared)) {
                    const element = this.createElement(mark.tag, mark.attrs);
                    P.rememberMark(element, mark);
                    hosts[hosts.length - 1].append(element);
                    hosts.push(element);
                }
                open = marks;
                return hosts[hosts.length - 1];
            };
            for (const item of node.content) {
                const host = move(item.m);
                if (S.isText(item)) { host.append(document.createTextNode(item.t)); continue; }
                if (item.a === 'br') { const br = document.createElement('br'); P.bindObject(br, item.id, '<br>'); host.append(br); continue; }
                host.append(this.objectElement(item.id, item.html));
            }
            if (S.needsPlaceholder(node.content, node.tag)) (node.content.length ? fragment : move(node.em || [])).append(document.createElement('br'));
            return fragment;
        }
        createNode(node) {
            const fresh = this.model.get(node.id);
            if (fresh.kind === 'atom') { const element = this.objectElement(fresh.id, fresh.html); this.bind(fresh, element); return [element]; }
            if (fresh.kind === 'text') {
                const fragment = this.lineFragment(fresh);
                if (!fresh.tag) { const nodes = [...fragment.childNodes]; this.bind(fresh, null, nodes); return nodes; }
                const element = this.createElement(fresh.tag, fresh.attrs);
                element.append(fragment);
                this.bind(fresh, element);
                return [element];
            }
            const element = this.createElement(fresh.tag, fresh.attrs);
            this.bind(fresh, element);
            for (const id of fresh.children) element.append(...this.nodesFor(id));
            return [element];
        }
        nodesFor(id) {
            const node = this.model.get(id);
            if (this.elements.has(id) && this.kinds.get(id) === node.kind) {
                const element = this.elements.get(id);
                if (element && (node.kind === 'atom' || element.localName === node.tag)) return [element];
                if (!element && node.kind === 'text' && !node.tag) return this.runs.get(id);
            }
            return this.createNode(node);
        }
        // Puts a container's children in order without moving the ones already in place.
        renderChildren(id) {
            const node = this.model.get(id), host = this.host(id);
            if (!host) return;
            const wanted = node.children.flatMap(child => this.nodesFor(child));
            const keep = new Set(wanted);
            for (const child of [...host.childNodes]) if (!keep.has(child) && !P.isDecoration(child)) child.remove();
            let cursor = host.firstChild;
            const skip = () => { while (cursor && P.isDecoration(cursor)) cursor = cursor.nextSibling; };
            for (const child of wanted) {
                skip();
                if (cursor === child) cursor = cursor.nextSibling;
                else host.insertBefore(child, cursor);
            }
        }
        renderText(id) {
            const node = this.model.get(id), element = this.elements.get(id);
            if (element && element.localName !== node.tag) return this.renderChildren(this.model.parentId(id));
            if (element) this.writeAttributes(element, node.attrs);
            if (this.patchText(node)) return undefined;
            const old = this.runs.get(id) || [], place = element ? null : this.markPlace(old);
            const fragment = this.lineFragment(node);
            if (element) {
                for (const child of [...element.childNodes]) if (!P.isDecoration(child)) child.remove();
                element.append(fragment);
                return undefined;
            }
            const next = [...fragment.childNodes];
            if (place) place.replaceWith(...next); else return this.renderChildren(this.model.parentId(id));
            old.forEach(child => { if (!next.some(node => node.contains(child))) child.remove(); });
            this.bind(node, null, next);
            return undefined;
        }
        // Building a line takes its pictures and checkboxes out of the page, so its place is marked first.
        markPlace(nodes) {
            const anchor = nodes.find(child => child.parentNode);
            if (!anchor) return null;
            const place = document.createTextNode('');
            anchor.before(place);
            return place;
        }
        // Rebuilds one line from the model, for example to drop the temporary wrapper an input method needed.
        redrawLine(id) {
            const node = this.model.get(id), element = this.elements.get(id), old = [...this.lineNodes(id)].filter(child => !P.isDecoration(child));
            const place = element ? null : this.markPlace(old), next = [...this.lineFragment(node).childNodes];
            if (element) element.append(...next); else place?.replaceWith(...next);
            old.forEach(child => { if (!next.some(node => node.contains(child))) child.remove(); });
            if (!element) this.bind(node, null, next);
        }
        // Changes only the letters that differ when the line keeps its structure.
        patchText(node) {
            const { content, refs } = P.readInline(this.lineNodes(node.id), node.tag);
            const texts = refs.filter(ref => ref.text);
            if (refs.length !== content.length + (refs.at(-1)?.placeholder ? 1 : 0) || content.length !== node.content.length || !content.length || refs.some(ref => ref.skip)) return false;
            if (S.needsPlaceholder(node.content, node.tag) !== !!refs.at(-1)?.placeholder) return false;
            for (let index = 0; index < content.length; index += 1) {
                const now = content[index], next = node.content[index];
                if (S.isText(now) !== S.isText(next) || !S.sameMarks(now.m, next.m)) return false;
                if (!S.isText(now) && (now.id !== next.id || now.html !== next.html)) return false;
            }
            let position = 0;
            content.forEach((now, index) => {
                if (!S.isText(now)) return;
                const target = texts[position++].node, next = node.content[index].t;
                if (target.data === next) return;
                let start = 0, end = 0;
                while (start < target.data.length && start < next.length && target.data[start] === next[start]) start += 1;
                while (end < target.data.length - start && end < next.length - start && target.data[target.data.length - 1 - end] === next[next.length - 1 - end]) end += 1;
                target.replaceData(start, target.data.length - start - end, next.slice(start, next.length - end));
            });
            return true;
        }
        // Brings the page in line with an edit. Nodes in `synced` were read from the page, so they already match.
        render(tr, synced = new Set()) {
            this.quietly(() => {
                for (const id of [...this.elements.keys()]) if (!this.model.has(id)) this.unbind(id);
                for (const id of tr.spliced) if (this.model.get(id)?.children && !synced.has(id) && this.model.get(id).kind !== 'doc') this.renderChildren(id);
                // A node that was put back under its old id can still differ from what the page shows.
                for (const id of new Set([...tr.set_, ...tr.placed])) {
                    const node = this.model.get(id);
                    if (!node || synced.has(id) || !this.elements.has(id)) continue;
                    if (node.kind === 'text') this.renderText(id);
                    else if (node.kind === 'box') { this.writeAttributes(this.elements.get(id), node.attrs); if (tr.placed.has(id)) this.renderChildren(id); }
                    else if (node.kind === 'atom') this.renderChildren(this.model.parentId(id));
                }
            });
            if (this.fresh.length) { const objects = this.fresh; this.fresh = []; this.engine.emit('objectsrendered', { objects }); }
        }

        /* ------------------------------------------------------------ reading the page back */
        // Turns page changes into model changes inside `tr`. Returns the ids whose DOM already matches the model.
        read(tr, records) {
            const { model } = this, synced = new Set(), lines = new Set(), boxes = new Set(), attributes = new Set();
            for (const record of records) {
                if (record.target.nodeType === 1 && record.target.closest('[data-omni-decoration]')) continue;
                if (record.type === 'attributes' && (P.VIEW_ATTRIBUTES.has(record.attributeName) || this.isSurface(record.target))) continue;
                if (record.type === 'childList' && [...record.addedNodes, ...record.removedNodes].every(node => P.isIgnored(node))) continue;
                this.forget(record.target);
                const id = this.idOf(record.target);
                if (!id) continue;
                const node = model.get(id);
                if (node.kind === 'text') {
                    lines.add(id);
                    if (!this.elements.get(id)) boxes.add(model.parentId(id));
                } else if (node.kind === 'atom') lines.add(id);
                else if (record.type === 'attributes' && this.elements.get(id) === record.target) attributes.add(id);
                else boxes.add(id);
            }
            for (const id of attributes) if (model.has(id)) this.readAttributes(tr, id, synced);
            // Outer containers first: a rebuilt container makes changes inside it moot.
            const order = [...boxes].filter(id => model.has(id)).sort((a, b) => model.path(a).length - model.path(b).length);
            for (const id of order) if (model.has(id)) this.readChildren(tr, id, synced);
            for (const id of lines) if (model.has(id)) this.readLine(tr, id, synced);
            return synced;
        }
        isSurface(node) { for (const host of this.surfaces.values()) if (host === node) return true; return false; }
        forget(node) { for (let current = node; current && !this.isSurface(current); current = current.parentNode) if (current.nodeType === 1) P.forgetObject(current); }
        readAttributes(tr, id, synced) {
            const node = this.model.get(id), attrs = P.readAttributes(this.elements.get(id));
            if (!S.sameAttrs(attrs, node.attrs)) { tr.set(id, { attrs }); synced.add(id); }
        }
        readLine(tr, id, synced) {
            const node = this.model.get(id), element = this.elements.get(id);
            if (node.kind === 'atom') {
                if (!element?.isConnected) return;
                const { html } = P.objectOf(element);
                if (html !== node.html) { tr.set(id, { html }); synced.add(id); }
                return;
            }
            if (element && (P.isBlockObject(element) || P.hasBlocks(element))) { this.reparse(tr, id, element, synced); return; }
            const { content, em } = P.readInline(this.lineNodes(id), node.tag);
            const attrs = element ? P.readAttributes(element) : node.attrs;
            const next = content.length ? undefined : em || (node.content.length ? this.emptied(node) : node.em);
            if (S.sameContent(content, node.content) && S.sameAttrs(attrs, node.attrs) && (content.length || S.sameMarks(next || [], node.em || []))) return;
            tr.set(id, { content, attrs, em: next });
            // Formatting that the browser dropped with the last character has to be put back in the page.
            if (content.length || S.sameMarks(next || [], em || [])) synced.add(id);
            this.trackObjects(this.lineNodes(id));
        }
        emptied(node) { return S.marksAt(node, S.contentSize(node.content)).filter(mark => mark.tag !== 'a' && !mark.k); }
        reparse(tr, id, element, synced) {
            const bound = [], trees = P.parseElement(element, (node, target, nodes) => bound.push([node, target, nodes]));
            if (trees.length === 1) {
                const old = trees[0].id;
                if (trees[0].kind !== 'atom') { trees[0].id = id; const own = bound.find(([node]) => node.id === old || node === trees[0]); if (own) own[0].id = id; }
            }
            const parentId = this.model.parentId(id);
            tr.replace(id, trees);
            bound.forEach(entry => this.bind(...entry));
            if (trees.length === 1 && trees[0].kind !== 'atom') { synced.add(parentId); this.markSynced(id, synced); }
        }
        readChildren(tr, id, synced) {
            const { model } = this, node = model.get(id), host = this.host(id);
            if (!host) return;
            if (node.kind === 'box' && !S.STRUCT_TAGS.has(node.tag) && !P.hasBlocks(host)) { this.reparse(tr, id, host, synced); return; }
            const groups = P.groupChildren(host.childNodes), used = new Set(), known = new Set(node.children);
            const found = groups.map(group => {
                const candidates = group.element ? [this.ids.get(group.element)] : group.nodes.map(child => this.ids.get(child));
                const match = candidates.find(candidate => candidate && known.has(candidate) && !used.has(candidate) && this.fits(candidate, group));
                if (match) used.add(match);
                return match || null;
            });
            let clean = true;
            const next = groups.flatMap((group, index) => {
                const existing = found[index];
                if (existing) {
                    if (!group.element) this.bind(model.get(existing), null, group.nodes);
                    return [{ id: existing }];
                }
                const bound = [], bind = (child, element, nodes) => bound.push([child, element, nodes]);
                const trees = group.element ? P.parseElement(group.element, bind) : [P.parseRun(group.nodes, bind)];
                // A block that replaced another one in the same place keeps its identity, so undo and comments still find it.
                const before = index ? found[index - 1] : null, slot = node.children[before ? node.children.indexOf(before) + 1 : 0];
                const old = slot && !used.has(slot) && (!index || before) ? model.get(slot) : null;
                if (trees.length === 1 && old?.kind === trees[0].kind && (old.kind === 'atom' ? O.mediaKey([old]) && O.mediaKey([old]) === O.mediaKey(trees) : old.tag === trees[0].tag)) {
                    used.add(slot); trees[0].id = slot; found[index] = slot;
                }
                if (trees.length !== 1 || !bound.some(([child]) => child === trees[0])) clean = false;
                trees.forEach(tree => { tree.bound = bound; });
                return trees;
            });
            const same = child => child.kind === undefined;
            const current = node.children;
            let head = 0, tail = 0;
            while (head < current.length && head < next.length && same(next[head]) && next[head].id === current[head]) head += 1;
            while (tail < current.length - head && tail < next.length - head && same(next[next.length - 1 - tail]) && next[next.length - 1 - tail].id === current[current.length - 1 - tail]) tail += 1;
            const inserted = next.slice(head, next.length - tail);
            if (current.length - head - tail || inserted.length) {
                const pending = new Set();
                const trees = inserted.map(child => {
                    if (same(child)) return model.tree(child.id);
                    child.bound.forEach(entry => pending.add(entry));
                    const { bound, ...tree } = child;
                    // Bindings point at the tree object that carried them.
                    bound.forEach(entry => { if (entry[0] === child) entry[0] = tree; });
                    return tree;
                });
                tr.splice(id, head, current.length - head - tail, trees);
                pending.forEach(entry => this.bind(...entry));
                if (clean) { synced.add(id); trees.forEach(tree => this.markSynced(tree.id, synced)); }
                O.editing.prune(tr, id);
                if (!groups.length) synced.delete(id);
            }
        }
        markSynced(id, synced) { synced.add(id); this.model.get(id)?.children?.forEach(child => this.markSynced(child, synced)); }
        fits(id, group) {
            const node = this.model.get(id);
            if (!group.element) return node.kind === 'text' && !node.tag;
            return this.elements.get(id) === group.element && (node.kind === 'atom' || node.tag === group.element.localName);
        }

        /* ------------------------------------------------------------ positions */
        positionFromPage(node, offset) {
            const { model } = this;
            let id = this.idOf(node);
            if (!id) return null;
            const found = model.get(id);
            if (found.kind === 'atom') return { id, offset: node === this.elements.get(id) ? 0 : 1 };
            if (found.kind !== 'text') {
                // Between blocks: use the block right after this point, or the end of the one before it.
                const host = this.host(id), children = [...host.childNodes];
                if (node !== host) {
                    // Inside something the model does not track, such as a page gap: continue from the child that holds it.
                    let child = node;
                    while (child.parentNode && child.parentNode !== host) child = child.parentNode;
                    offset = children.indexOf(child);
                }
                for (let index = offset; index < children.length; index += 1) {
                    const child = this.ids.get(children[index]);
                    if (child && model.has(child)) { const leaf = model.edgeLeaf(child); if (leaf) return this.within(leaf, node, offset) || { id: leaf.id, offset: 0 }; }
                }
                for (let index = Math.min(offset, children.length) - 1; index >= 0; index -= 1) {
                    const child = this.ids.get(children[index]);
                    if (child && model.has(child)) { const leaf = model.edgeLeaf(child, true); if (leaf) return { id: leaf.id, offset: model.size(leaf.id) }; }
                }
                const leaf = model.edgeLeaf(id);
                return leaf ? { id: leaf.id, offset: 0 } : null;
            }
            return { id, offset: this.lineOffset(found, node, offset) };
        }
        within(leaf, node, offset) { return leaf.kind === 'text' && !leaf.tag ? { id: leaf.id, offset: this.lineOffset(leaf, node, offset) } : null; }
        lineOffset(line, node, offset) {
            const { refs } = P.readInline(this.lineNodes(line.id), line.tag);
            const point = document.createRange();
            point.setStart(node, Math.min(offset, node.nodeType === 3 ? node.length : node.childNodes.length));
            let total = 0;
            for (const ref of refs) {
                if (ref.node === node && ref.text) { total += ref.skip ? node.data.slice(0, offset).replace(/\u200b/g, '').length : Math.min(offset, ref.size); break; }
                if (!ref.text && ref.node.contains(node)) break;
                const parent = ref.node.parentNode;
                if (point.comparePoint(parent, [].indexOf.call(parent.childNodes, ref.node)) >= 0) break;
                total += ref.size;
            }
            return Math.min(total, S.contentSize(line.content));
        }
        // Prefers the end of the text in front of the cursor, so typing continues with its formatting.
        pageFromPosition({ id, offset }) {
            const node = this.model.get(id), element = this.elements.get(id);
            if (!node) return null;
            if (node.kind === 'atom') {
                if (!element?.parentNode) return null;
                return [element.parentNode, [].indexOf.call(element.parentNode.childNodes, element) + (offset ? 1 : 0)];
            }
            const { refs } = P.readInline(this.lineNodes(id), node.tag);
            const place = target => [target.parentNode, [].indexOf.call(target.parentNode.childNodes, target)];
            let total = 0;
            for (const ref of refs) {
                if (ref.text && offset <= total + ref.size && (offset > total || !total)) return [ref.node, ref.skip ? ref.node.length : offset - total];
                if (offset === total) return ref.text ? [ref.node, 0] : place(ref.node);
                total += ref.size;
            }
            const last = refs.at(-1);
            if (last) { if (last.text) return [last.node, last.node.length]; const [parent, index] = place(last.node); return [parent, index + 1]; }
            const host = element || this.lineNodes(id)[0]?.parentNode;
            return host ? [host, host.childNodes.length] : null;
        }
        readSelection() {
            const selection = root.getSelection();
            if (!selection?.rangeCount || !selection.anchorNode || !this.surfaceOf(selection.anchorNode) || !this.surfaceOf(selection.focusNode)) return null;
            const anchor = this.positionFromPage(selection.anchorNode, selection.anchorOffset);
            const head = selection.isCollapsed ? anchor : this.positionFromPage(selection.focusNode, selection.focusOffset);
            return anchor && head ? { anchor, head } : null;
        }
        writeSelection({ anchor, head }, focus = true) {
            const start = this.pageFromPosition(anchor), end = this.pageFromPosition(head);
            if (!start || !end) return false;
            const host = this.surfaceOf(end[0]);
            if (!host) return false;
            if (focus && host.isContentEditable && document.activeElement !== host) host.focus({ preventScroll: true });
            const selection = root.getSelection();
            if (selection.anchorNode === start[0] && selection.anchorOffset === start[1] && selection.focusNode === end[0] && selection.focusOffset === end[1]) return true;
            selection.setBaseAndExtent(start[0], start[1], end[0], end[1]);
            return true;
        }
        // A cursor beside the lines instead of in one (a browser can leave it next to the page gaps) moves into its line.
        settleCaret({ head }) {
            const selection = root.getSelection(), node = selection.anchorNode, line = this.model.get(head.id);
            if (!selection.isCollapsed || line?.kind !== 'text' || !line.tag) return;
            const element = node.nodeType === 1 ? node : node.parentElement;
            if (this.isSurface(node) || element?.closest('[data-omni-decoration]')) this.quietly(() => this.writeSelection({ anchor: head, head }, false));
        }
        rangeFor(from, to) {
            const start = this.pageFromPosition(from), end = this.pageFromPosition(to);
            if (!start || !end) return null;
            const range = document.createRange();
            range.setStart(...start); range.setEnd(...end);
            return range;
        }
    }

    O.View = View;
})(typeof globalThis !== 'undefined' ? globalThis : self);
