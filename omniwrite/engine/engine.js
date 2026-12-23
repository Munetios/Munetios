/*
 * OmniWrite Editor Engine: core. Coordinates the model, view, selection, history, and events for one document.
 *
 *   const editor = new OmniEngine.Editor({ hosts: [element] });
 *   editor.exec('bold');  editor.state().bold;  editor.on('change', ({ origin }) => ...);  editor.html();
 *
 * Events: change, selectionchange, formatchange, historychange, layoutchange, savestatus, objectsrendered, error.
 */
(function (root) {
    'use strict';
    const O = root.OmniEngine = root.OmniEngine || {};
    const S = O.schema, E = O.editing, M = O.marks;
    const samePosition = (a, b) => a === b || (!!a && !!b && a.id === b.id && a.offset === b.offset);
    const sameSelection = (a, b) => a === b || (!!a && !!b && samePosition(a.anchor, b.anchor) && samePosition(a.head, b.head));

    class Editor {
        constructor({ hosts, history, importImage, plugins = [] }) {
            this.listeners = new Map();
            this.view = new O.View(this);
            this.history = new O.HistoryManager(history);
            this.importImage = importImage || null;
            this.commands = new Map(Object.entries(O.commands));
            this.keys = new Map();
            this.plugins = [];
            this.pending = null;      // formatting chosen at the cursor, waiting for the next character
            this.composing = false;
            this.origin = null;       // who is changing the page right now ('remote' while collaboration applies an update)
            this.expected = null;     // the kind of edit the browser is about to make itself
            this.selection = null;
            this.active = null;
            this.destroyed = false;
            this.model = new O.DocumentModel(this.view.adopt(hosts));
            // A page that is empty still needs a line, both here and in the page.
            const empty = this.model.root.children.filter(id => !this.model.get(id).children.length);
            if (empty.length) {
                const tr = new O.Transaction(this.model, null);
                empty.forEach(id => tr.splice(id, 0, 0, [S.textNode('p')]));
                this.view.render(tr);
            }
            const leaf = this.model.edgeLeaf(this.model.rootId);
            this.selection = E.caret(E.at(leaf.id));
            this.input = new O.InputManager(this);
            this.clipboard = new O.ClipboardManager(this);
            this.search = new O.SearchManager(this);
            this.layout = new O.LayoutEngine(this);
            this.view.observe();
            plugins.forEach(plugin => this.use(plugin));
        }

        /* ------------------------------------------------------------ events */
        on(name, listener) {
            if (!this.listeners.has(name)) this.listeners.set(name, new Set());
            this.listeners.get(name).add(listener);
            return () => this.listeners.get(name)?.delete(listener);
        }
        emit(name, detail = {}) {
            for (const listener of [...(this.listeners.get(name) || [])]) {
                try { listener(detail); } catch (error) { console.error('OmniWrite engine listener failed:', error); }
            }
        }

        /* ------------------------------------------------------------ transactions */
        // Runs an edit as one unit. If it fails, the document is exactly as it was.
        transact(change, { kind = 'edit', join = false, history = true, origin = 'user', focus = true, inputType = 'insertText' } = {}) {
            if (this.active) return change(this.active);
            this.sync();
            const before = this.selection, tr = new O.Transaction(this.model, before);
            this.active = tr;
            let result;
            try {
                result = change(tr);
                if (tr.changed) this.normalize(tr);
            } catch (error) {
                tr.rollback();
                this.emit('error', { error });
                console.error('OmniWrite edit was not applied:', error);
                return false;
            } finally { this.active = null; }
            this.commit(tr, { before, kind, join, history, origin, focus, inputType });
            return result === undefined ? tr.changed : result;
        }
        commit(tr, { before, kind, join, history, origin, focus, inputType, synced }) {
            if (tr.changed) this.view.render(tr, synced);
            this.pending = tr.marks === undefined ? (tr.changed ? null : this.pending) : tr.marks;
            this.selection = this.clamp(tr.selection) || this.clamp(before) || this.firstCaret();
            if (origin !== 'page' && origin !== 'remote') this.view.quietly(() => this.view.writeSelection(this.selection, focus));
            this.markCells();
            if (tr.changed) {
                if (history) this.history.record(tr.steps, { before, after: this.selection, kind, join });
                this.emit('change', { origin, kind, changed: tr.set_, structure: tr.spliced });
                if (history) this.emit('historychange', this.historyState());
                if (origin === 'user' || origin === 'history') this.announce(inputType);
                this.layout.invalidate(tr);
            }
            this.emit('selectionchange', { selection: this.selection });
            this.emit('formatchange');
        }
        // The rest of OmniWrite (line numbers, spelling, collaboration, autosave) listens for normal input events.
        announce(inputType) {
            const host = this.host();
            if (!host) return;
            const event = new InputEvent('input', { bubbles: true, inputType });
            this.input.own.add(event);
            host.dispatchEvent(event);
        }
        normalize(tr) {
            for (const id of tr.spliced) {
                const node = this.model.get(id);
                if (!node) continue;
                if (node.kind === 'section' && !node.children.length) tr.splice(id, 0, 0, [S.textNode('p')]);
                const table = ['table', 'tbody', 'thead', 'tfoot', 'tr'].includes(node.tag) && O.tables.tableOf(this.model, id);
                if (table) O.tables.repair(tr, table.id);
            }
            for (const plugin of this.plugins) plugin.transform?.(tr, this);
        }
        // Picks up changes made directly in the page: typing, input methods, and other OmniWrite modules.
        syncFromPage() { if (!this.destroyed) this.sync(); }
        sync() {
            if (this.active || this.syncing || this.destroyed) return false;
            const records = this.view.takeRecords();
            if (!records.length) return false;
            this.syncing = true;
            const before = this.selection, tr = new O.Transaction(this.model, before);
            const origin = this.origin === 'remote' ? 'remote' : 'page', expected = this.expected;
            this.expected = null;
            try {
                this.active = tr;
                const synced = this.view.quietly(() => this.view.read(tr, records));
                if (!tr.changed) return false;
                const read = tr.steps.length;
                this.normalize(tr);
                tr.steps.slice(read).forEach(step => { synced.delete(step.op === 'set' ? step.id : step.parent); step.inserted?.forEach(tree => synced.delete(tree.id)); });
                const clean = [...tr.set_, ...tr.spliced, ...tr.placed].every(id => synced.has(id) || !this.model.has(id));
                if (!clean && this.composing) {
                    // Changing the page now would interrupt the input method. Try again when it finishes.
                    tr.rollback();
                    this.view.queue.push(...records);
                    return false;
                }
                const background = !expected && tr.steps.every(isBackground);
                const selection = this.view.readSelection();
                tr.selection = selection || before;
                this.active = null;
                this.commit(tr, {
                    before, synced, origin, focus: false,
                    kind: expected?.kind || 'edit', join: !expected && origin === 'page', history: origin === 'page' && !background
                });
                if (!clean && selection && !this.composing) this.view.quietly(() => this.view.writeSelection(this.selection, false));
                return true;
            } catch (error) {
                tr.rollback();
                this.emit('error', { error });
                console.error('OmniWrite could not read a page change:', error);
                return false;
            } finally { this.active = null; this.syncing = false; }
        }
        // Applies changes from another person: they are not part of this person's undo history.
        remote(change) {
            this.sync();
            this.origin = 'remote';
            try { return change(); } finally { this.sync(); this.origin = null; }
        }
        undo() { return this.travel('undo'); }
        redo() { return this.travel('redo'); }
        travel(direction) {
            this.sync();
            const done = this.history[direction]((steps, selection) => {
                const before = this.selection, tr = new O.Transaction(this.model, before);
                for (const step of steps) { try { tr.push(step); } catch { /* someone else removed what this step changed */ } }
                this.active = tr;
                try { if (tr.changed) this.normalize(tr); } finally { this.active = null; }
                tr.selection = this.clamp(selection) || before;
                this.commit(tr, { before, origin: 'history', history: false, focus: true, inputType: direction === 'undo' ? 'historyUndo' : 'historyRedo' });
            });
            if (done) this.emit('historychange', this.historyState());
            this.scrollToSelection();
            return done;
        }
        historyState() { return { canUndo: this.history.canUndo, canRedo: this.history.canRedo }; }

        /* ------------------------------------------------------------ selection */
        firstCaret() { return E.caret(E.at(this.model.edgeLeaf(this.model.rootId).id)); }
        clamp(selection) {
            if (!selection) return null;
            const fix = position => { const node = this.model.get(position.id); return node && this.model.isLeaf(node) ? E.at(node.id, Math.max(0, Math.min(position.offset, this.model.size(node.id)))) : null; };
            const anchor = fix(selection.anchor), head = fix(selection.head);
            return anchor && head ? { anchor, head } : anchor || head ? E.caret(anchor || head) : null;
        }
        // Uses what is selected in the page now; when a toolbar field has focus, the last selection still applies.
        refreshSelection() {
            this.sync();
            const current = this.view.readSelection();
            if (current) this.view.settleCaret(current);
            if (current && !sameSelection(current, this.selection)) { this.selection = current; this.pending = null; this.history.seal(); this.markCells(); }
            return this.selection;
        }
        selectionMoved() {
            if (this.composing || this.active) return;
            const old = this.selection;
            this.sync();
            const current = this.view.readSelection();
            if (current) this.view.settleCaret(current);
            if (!current || (sameSelection(current, this.selection) && sameSelection(old, current))) return;
            if (!sameSelection(current, this.selection)) { this.pending = null; this.history.seal(); }
            this.selection = current;
            this.markCells();
            this.emit('selectionchange', { selection: current });
            this.emit('formatchange');
        }
        select(selection, { focus = true } = {}) {
            const next = this.clamp(selection);
            if (!next) return false;
            this.selection = next; this.pending = null; this.history.seal();
            this.view.writeSelection(next, focus);
            this.markCells();
            this.emit('selectionchange', { selection: next });
            this.emit('formatchange');
            return true;
        }
        get collapsed() { return E.collapsed(this.selection); }
        range() { return E.ordered(this.model, this.selection); }
        host() { const section = this.model.section(this.selection.head.id); return section ? this.view.surfaces.get(section.id) : null; }
        get editable() { return !!this.host()?.isContentEditable; }
        // Selecting from one cell to another selects whole cells.
        cells() {
            const { anchor, head } = this.selection;
            const first = O.tables.cellOf(this.model, anchor.id), last = O.tables.cellOf(this.model, head.id);
            if (!first || !last || first.id === last.id) return null;
            const table = O.tables.tableOf(this.model, first.id);
            if (O.tables.tableOf(this.model, last.id).id !== table.id) return null;
            const grid = O.tables.read(this.model, table.id);
            return { tableId: table.id, ...O.tables.rectangle(grid, first.id, last.id) };
        }
        markCells() {
            const ids = new Set(this.selection ? this.cells()?.ids : []);
            if (!ids.size && !this.markedCells?.size) return;
            this.view.quietly(() => {
                this.markedCells?.forEach(id => { if (!ids.has(id)) { const element = this.view.elements.get(id); element?.classList.remove('omni-cell-selected'); if (element?.getAttribute('class') === '') element.removeAttribute('class'); } });
                ids.forEach(id => this.view.elements.get(id)?.classList.add('omni-cell-selected'));
            });
            this.markedCells = ids;
        }
        // Text covered by the selection, line by line.
        spans() {
            const cells = this.cells();
            if (cells) return cells.ids.flatMap(id => this.model.allLeaves(id)).map(leaf => ({ id: leaf.id, from: 0, to: this.model.size(leaf.id) }));
            const { from, to } = this.range(), leaves = this.model.leaves(from.id, to.id);
            return leaves.map((leaf, index) => ({ id: leaf.id, from: index ? 0 : from.offset, to: index === leaves.length - 1 ? to.offset : this.model.size(leaf.id) }))
                .filter((span, index, all) => all.length === 1 || span.to > span.from || (!this.model.size(span.id) && index < all.length - 1));
        }
        lines() {
            const spans = this.spans(), ids = spans.map(span => span.id).filter(id => this.model.get(id).kind === 'text');
            return ids.length ? ids : [this.range().from.id].filter(id => this.model.get(id).kind === 'text');
        }
        selectedText() {
            const cells = this.cells();
            if (cells) return this.clipboard.gridText(cells);
            const { from, to } = this.range();
            return this.clipboard.textOf(E.sliceRange(this.model, from, to));
        }
        deleteSelection(tr) {
            const cells = this.cells();
            if (cells) { cells.ids.forEach(id => E.clearCell(tr, id)); return E.at(this.model.edgeLeaf(cells.ids[0]).id); }
            const { from, to } = this.range();
            return E.deleteRange(tr, from, to);
        }
        scrollToSelection() {
            const range = this.view.rangeFor(this.selection.head, this.selection.head);
            if (!range) return;
            const host = range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement;
            const box = range.getClientRects()[0] || host?.getBoundingClientRect();
            if (box && (box.top < 0 || box.bottom > root.innerHeight)) host.scrollIntoView({ block: 'center' });
        }

        /* ------------------------------------------------------------ commands and state */
        exec(name, ...args) {
            const command = this.commands.get(name);
            if (!command) throw new Error('Unknown OmniWrite command: ' + name);
            this.refreshSelection();
            if (!command.readOnly && !this.editable) return false;
            return command.run(this, ...args) ?? true;
        }
        can(name) { const command = this.commands.get(name); return !!command && (command.readOnly || this.editable) && (command.can?.(this) ?? true); }
        marksHere() {
            if (this.pending) return this.pending;
            const { from } = this.range();
            return S.marksAt(this.model.get(from.id), from.offset);
        }
        // Formatting of the selection. A value is null when the selection mixes several.
        state() {
            const { from } = this.range(), spans = this.collapsed ? [] : this.spans();
            const runs = spans.flatMap(span => { const node = this.model.get(span.id); return node.kind === 'text' ? S.sliceContent(node.content, span.from, span.to).filter(S.isText).map(item => item.m) : []; });
            const sets = (runs.length ? runs : [this.marksHere()]).map(M.describe), state = { ...sets[0] };
            for (const other of sets) for (const name of Object.keys(state)) if (state[name] !== other[name]) state[name] = null;
            const line = this.model.get(this.lines()[0] || from.id), item = E.listItem(this.model, line.id), list = item && this.model.parent(item.id);
            const align = S.styleOf(line.attrs, 'text-align') || (line.attrs?.align ?? '');
            return {
                ...state, block: line.kind === 'text' ? (item ? 'li' : line.tag || 'div') : line.tag, type: S.typeOf(line),
                align, lineHeight: S.styleOf(line.attrs, 'line-height') || '', direction: line.attrs?.dir || '',
                list: list ? (S.isChecklistItem(this.model.get(this.model.edgeLeaf(item.id).id)) ? 'check' : list.tag) : null,
                table: !!O.tables.tableOf(this.model, line.id), collapsed: this.collapsed, ...this.historyState()
            };
        }

        /* ------------------------------------------------------------ extensions */
        /* A plugin is { name, commands?, keys?, transform?(tr, editor), init?(api), destroy?() }. It never gets the internals
           of the view; it changes the document through commands and transactions, so undo and saving keep working. */
        use(plugin) {
            if (!plugin?.name || this.plugins.some(other => other.name === plugin.name)) throw new Error('A plugin needs a unique name');
            for (const [name, command] of Object.entries(plugin.commands || {})) {
                if (this.commands.has(name)) throw new Error('Command already exists: ' + name);
                this.commands.set(name, command);
            }
            for (const [key, name] of Object.entries(plugin.keys || {})) this.keys.set(key.toLowerCase(), name);
            this.plugins.push(plugin);
            const offs = [];
            plugin.init?.(Object.freeze({
                on: (name, listener) => { const off = this.on(name, listener); offs.push(off); return off; },
                exec: (name, ...args) => this.exec(name, ...args),
                state: () => this.state(),
                document: () => structuredClone(this.model.tree()),
                html: () => this.html(),
                selection: () => structuredClone(this.selection),
                transact: (change, options) => this.transact(change, options)
            }));
            return () => {
                offs.forEach(off => off());
                plugin.destroy?.();
                Object.keys(plugin.commands || {}).forEach(name => this.commands.delete(name));
                Object.keys(plugin.keys || {}).forEach(key => this.keys.delete(key.toLowerCase()));
                this.plugins = this.plugins.filter(other => other !== plugin);
            };
        }

        /* ------------------------------------------------------------ output */
        // The stored format. Unchanged blocks come from a cache, so this stays quick in long documents.
        html() { this.sync(); return this.model.documentHtml(); }
        sectionHtml(host) { this.sync(); for (const [id, element] of this.view.surfaces) if (element === host) return this.model.toHtml(id); return null; }
        toJSON() { this.sync(); return S.toJSON(this.model.tree()); }
        text() { this.sync(); return this.clipboard.textOf(this.model.root.children.map(id => this.model.tree(id))); }
        validate() { return S.validate(this.model.tree()); }
        // The last words in a page, without reading the whole page.
        tailText(host = this.host()) {
            this.sync();
            for (const [id, element] of this.view.surfaces) if (element === host) for (let leaf = this.model.edgeLeaf(id, true); leaf && this.model.section(leaf.id).id === id; leaf = this.model.neighborLeaf(leaf.id, true)) {
                const text = leaf.kind === 'text' ? S.contentText(leaf.content, ' ').trim() : '';
                if (text) return text;
            }
            return '';
        }
        // Adds an editable page that OmniWrite created after this editor started.
        addSurface(host) {
            this.sync();
            this.view.disconnect();
            const tree = this.view.adopt([host]).children[0];
            const filled = tree.children.length > 0;
            this.model.apply({ op: 'splice', parent: this.model.rootId, index: this.model.root.children.length, prev: this.model.root.children.at(-1) || null, removed: [], inserted: [tree] });
            if (!filled) { const tr = new O.Transaction(this.model, null); tr.splice(tree.id, 0, 0, [S.textNode('p')]); this.view.render(tr); }
            this.view.observe();
            this.emit('change', { origin: 'page', kind: 'edit', changed: new Set(), structure: new Set([this.model.rootId]) });
        }
        destroy() {
            if (this.destroyed) return;
            this.sync();
            this.destroyed = true;
            this.plugins.forEach(plugin => plugin.destroy?.());
            this.view.disconnect();
            this.input.destroy(); this.clipboard.destroy(); this.search.clear(); this.layout.destroy();
            this.listeners.clear();
        }
    }

    // A picture that finished loading or uploading is not something a person would undo.
    const LOOK = ['style', 'width', 'height', 'alt'];
    const look = html => { const template = document.createElement('template'); template.innerHTML = html; const element = template.content.firstElementChild; return element ? element.localName + LOOK.map(name => '|' + (element.getAttribute(name) || '')).join('') : ''; };
    const mediaKey = trees => { const html = trees.map(tree => S.nodeHtml(tree)).join(''); return /<(?:video|audio|iframe|omni-|munetios-|supervidplayer-)/.test(html) ? (html.match(/(?:data-omniwrite-(?:video|audio)-id|video-id|\ssrc)="[^"]*"/g) || []).join() + trees.map(textOf).join('') : null; };
    const textOf = tree => (tree.kind === 'text' ? S.contentText(tree.content, '') : (tree.children || []).map(textOf).join(''));
    function isBackground(step) {
        if (step.op === 'splice') { const before = step.removed.length && mediaKey(step.removed); return !!before && before === mediaKey(step.inserted); }
        const { before, after } = step;
        if (before.kind === 'atom') return look(before.html) === look(after.html);
        if (before.kind !== 'text' || !S.sameAttrs(before.attrs, after.attrs) || before.content.length !== after.content.length) return false;
        return before.content.every((item, index) => {
            const next = after.content[index];
            if (S.sameItem(item, next)) return true;
            return !S.isText(item) && !S.isText(next) && item.id === next.id && S.sameMarks(item.m, next.m) && item.a === 'img' && look(item.html) === look(next.html);
        });
    }

    O.mediaKey = mediaKey;
    O.Editor = Editor;
    O.sameSelection = sameSelection;
})(typeof globalThis !== 'undefined' ? globalThis : self);
