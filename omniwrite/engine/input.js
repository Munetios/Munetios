/*
 * OmniWrite Editor Engine: keyboard and text input, clipboard, and find.
 *
 * Plain typing inside a line is left to the browser, so spelling, autocorrect, dictation, input methods, and mobile
 * keyboards behave normally; the engine reads the result. Everything that changes structure is done by the engine.
 */
(function (root) {
    'use strict';
    const O = root.OmniEngine = root.OmniEngine || {};
    const S = O.schema, E = O.editing, P = O.parser, T = O.tables;
    const FORMATS = {
        formatBold: 'bold', formatItalic: 'italic', formatUnderline: 'underline', formatStrikeThrough: 'strike', formatSuperscript: 'superscript', formatSubscript: 'subscript',
        formatJustifyLeft: 'alignLeft', formatJustifyCenter: 'alignCenter', formatJustifyRight: 'alignRight', formatJustifyFull: 'justify', formatIndent: 'indent', formatOutdent: 'outdent',
        formatRemove: 'clearFormatting', insertOrderedList: 'numberedList', insertUnorderedList: 'bulletList', insertHorizontalRule: 'divider',
        insertParagraph: 'insertParagraph', insertLineBreak: 'insertLineBreak', historyUndo: 'undo', historyRedo: 'redo'
    };
    const KEYS = { 'mod+z': 'undo', 'mod+shift+z': 'redo', 'mod+y': 'redo', 'mod+b': 'bold', 'mod+i': 'italic', 'mod+u': 'underline' };
    const segmenter = root.Intl?.Segmenter ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;
    // Length of the last (or first) visible character: an emoji family or an accented letter counts as one.
    function characterSize(text, last) {
        if (!text) return 0;
        const part = last ? text.slice(-64) : text.slice(0, 64);
        const all = segmenter ? Array.from(segmenter.segment(part), entry => entry.segment) : Array.from(part);
        return (last ? all[all.length - 1] : all[0]).length;
    }

    class InputManager {
        constructor(editor) {
            this.editor = editor;
            this.own = new WeakSet();
            this.abort = new AbortController();
            const { signal } = this.abort;
            // On window, after the listeners other modules have on the document (personal dictionary, suggestions).
            root.addEventListener('beforeinput', event => this.beforeInput(event), { signal });
            root.addEventListener('keydown', event => this.keyDown(event), { signal });
            // Before them, so saving and collaboration see the finished edit.
            root.addEventListener('input', event => { if (this.handles(event) && !this.own.has(event)) editor.sync(); }, { signal, capture: true });
            root.addEventListener('compositionstart', event => this.compositionStart(event), { signal, capture: true });
            root.addEventListener('compositionend', event => this.compositionEnd(event), { signal, capture: true });
            document.addEventListener('selectionchange', () => editor.selectionMoved(), { signal });
        }
        destroy() { this.abort.abort(); }
        // Events from players, pickers, and form fields inside the document are not text input.
        handles(event) { return !this.editor.destroyed && [...this.editor.view.surfaces.values()].includes(event.target); }

        beforeInput(event) {
            if (event.defaultPrevented || !this.handles(event)) return;
            const { editor } = this, type = event.inputType;
            editor.expected = null;
            if (event.isComposing || editor.composing || type === 'insertCompositionText') { editor.expected = { kind: 'typing' }; return; }
            editor.refreshSelection();
            const run = (name, ...args) => { event.preventDefault(); editor.exec(name, ...args); };
            if (FORMATS[type]) { run(FORMATS[type]); return; }
            if (type === 'insertText' || type === 'insertReplacementText') {
                const text = event.data ?? event.dataTransfer?.getData('text/plain');
                const { from } = editor.range(), node = editor.model.get(from.id);
                const simple = editor.collapsed && !editor.pending && node.kind === 'text' && node.content.length > 0;
                if (type === 'insertReplacementText') {
                    // A spelling suggestion replaces one word in place.
                    const [target] = event.getTargetRanges?.() || [];
                    const start = target && editor.view.positionFromPage(target.startContainer, target.startOffset), end = target && editor.view.positionFromPage(target.endContainer, target.endOffset);
                    if (start && end && text && event.cancelable) { event.preventDefault(); editor.select({ anchor: start, head: end }); editor.exec('insertText', text); } else editor.expected = { kind: 'edit' };
                    return;
                }
                if (simple || !event.cancelable || text === null || text === undefined) { editor.expected = { kind: 'typing' }; return; }
                run('insertText', text);
                return;
            }
            if (type.startsWith('delete')) {
                if (!event.cancelable) { editor.expected = { kind: 'deleting' }; return; }
                if (type === 'deleteByCut' || type === 'deleteByDrag' || !editor.collapsed) { event.preventDefault(); editor.exec('deleteSelection'); return; }
                const [target] = event.getTargetRanges?.() || [];
                const start = target && editor.view.positionFromPage(target.startContainer, target.startOffset), end = target && editor.view.positionFromPage(target.endContainer, target.endOffset);
                event.preventDefault();
                this.remove(!/Forward/.test(type), start && end && !(start.id === end.id && start.offset === end.offset) ? { from: start, to: end } : null);
                return;
            }
            if (type === 'insertFromPaste' || type === 'insertFromDrop' || type === 'insertFromYank' || type === 'insertLink') { event.preventDefault(); return; }
            editor.expected = { kind: 'edit' };
        }
        // Deletes one unit next to the cursor. `span` is the browser's word, line, or character range when it has one.
        remove(backward, span) {
            const { editor } = this;
            if (!editor.collapsed) return editor.exec('deleteSelection');
            const { from } = editor.range(), node = editor.model.get(from.id);
            const edge = node.kind === 'atom' ? true : backward ? from.offset === 0 : from.offset === S.contentSize(node.content);
            return editor.transact(tr => {
                let place;
                if (edge) place = backward ? E.joinBackward(tr, from) : E.joinForward(tr, from);
                else if (span && span.from.id === from.id && span.to.id === from.id) place = E.deleteRange(tr, span.from, span.to);
                else {
                    const text = S.contentText(node.content);
                    const size = characterSize(backward ? text.slice(0, from.offset) : text.slice(from.offset), backward);
                    place = backward ? E.replaceInline(tr, from.id, from.offset - size, from.offset, []) : E.replaceInline(tr, from.id, from.offset, from.offset + size, []);
                }
                tr.selection = E.caret(place);
            }, { kind: 'deleting', inputType: backward ? 'deleteContentBackward' : 'deleteContentForward' });
        }
        keyDown(event) {
            if (event.defaultPrevented || event.isComposing || !this.handles(event) || !event.key) return;
            const { editor } = this;
            const name = (event.ctrlKey || event.metaKey ? 'mod+' : '') + (event.altKey ? 'alt+' : '') + (event.shiftKey ? 'shift+' : '') + event.key.toLowerCase();
            editor.clipboard.plain = name === 'mod+shift+v';
            if (event.key === 'Tab' && !event.ctrlKey && !event.metaKey && !event.altKey) { if (this.tab(event.shiftKey)) event.preventDefault(); return; }
            const command = editor.keys.get(name) || KEYS[name];
            if (!command || event.getModifierState?.('AltGraph')) return;
            event.preventDefault();
            editor.exec(command);
        }
        tab(backward) {
            const { editor } = this;
            editor.refreshSelection();
            if (!editor.editable) return false;
            const { head } = editor.selection, cell = T.cellOf(editor.model, head.id);
            if (E.listItem(editor.model, head.id)) { editor.exec(backward ? 'outdent' : 'indent'); return true; }
            if (!cell) return false;
            const next = T.neighbor(editor.model, cell.id, backward);
            if (next) {
                const first = editor.model.edgeLeaf(next), last = editor.model.edgeLeaf(next, true);
                editor.select({ anchor: E.at(first.id), head: E.at(last.id, editor.model.size(last.id)) });
            } else if (!backward) editor.exec('rowBelow');
            return true;
        }

        /* ------------------------------------------------------------ input methods */
        compositionStart(event) {
            if (!this.handles(event)) return;
            const { editor } = this;
            editor.refreshSelection();
            editor.composing = true;
            root.__omniComposing = true;
            editor.history.seal();
            if (editor.pending && editor.collapsed) this.placeCaretHost();
        }
        // Formatting chosen at the cursor needs a wrapper in the page for composed text to land in.
        placeCaretHost() {
            const { editor } = this, selection = root.getSelection();
            if (!selection.rangeCount) return;
            editor.view.quietly(() => {
                const text = document.createTextNode('\u200b');
                let node = text;
                for (const mark of [...editor.pending].reverse()) { const element = editor.view.createElement(mark.tag, mark.attrs); P.rememberMark(element, mark); element.append(node); node = element; }
                const holder = document.createElement('span');
                holder.setAttribute('data-omni-caret', '');
                holder.append(node);
                const range = selection.getRangeAt(0);
                range.insertNode(holder);
                selection.collapse(text, 1);
                this.caretHost = holder;
            });
            editor.pending = null;
        }
        compositionEnd(event) {
            const { editor } = this;
            if (!editor.composing || !this.handles(event)) return;
            const finish = () => {
                editor.composing = false;
                root.__omniComposing = false;
                editor.expected = { kind: 'typing' };
                editor.sync();
                editor.expected = null;
                if (this.caretHost) {
                    const id = editor.view.idOf(this.caretHost), selection = editor.view.readSelection() || editor.selection;
                    this.caretHost = null;
                    if (id && editor.model.get(id)?.kind === 'text') editor.view.quietly(() => { editor.view.redrawLine(id); editor.view.writeSelection(selection, false); });
                }
                editor.history.seal();
            };
            // Safari sends the last input event after this one.
            setTimeout(finish, 0);
        }
    }

    /* ------------------------------------------------------------ clipboard */
    class ClipboardManager {
        constructor(editor) {
            this.editor = editor;
            this.plain = false;
            this.abort = new AbortController();
            const options = { signal: this.abort.signal, capture: true };
            root.addEventListener('copy', event => this.copy(event, false), options);
            root.addEventListener('cut', event => this.copy(event, true), options);
            root.addEventListener('paste', event => this.paste(event), options);
            root.addEventListener('dragstart', event => { this.dragging = this.inside(event.target) ? editor : null; if (this.dragging && !editor.collapsed && event.target.nodeType === 3) this.fill(event.dataTransfer); }, options);
            root.addEventListener('drop', event => this.drop(event), options);
            root.addEventListener('dragend', () => { this.dragging = null; }, options);
        }
        destroy() { this.abort.abort(); }
        inside(target) {
            const element = target?.nodeType === 1 ? target : target?.parentElement;
            if (this.editor.destroyed || !element || !this.editor.view.surfaceOf(element)) return false;
            return !element.closest('input, textarea, select') && !(element.closest('omni-video-player, omni-audio-player, munetios-youtube-player, supervidplayer-embed'));
        }
        // Selected content as standalone nodes; selected cells become a table of just those cells.
        selected() {
            const { editor } = this, cells = editor.cells();
            if (!cells) { const { from, to } = editor.range(); return E.sliceRange(editor.model, from, to); }
            const grid = T.read(editor.model, cells.tableId), rows = [];
            for (let row = cells.top; row < cells.bottom; row += 1) rows.push(S.boxNode('tr', cells.ids.filter(id => grid.cells.get(id).row === row).map(id => editor.model.tree(id)), { ...grid.rows[row].attrs }));
            return [{ ...S.boxNode('table', [S.boxNode('tbody', rows.filter(row => row.children.length))], editor.model.get(cells.tableId).attrs) }];
        }
        fill(data) {
            const trees = this.selected();
            data.setData('text/html', '<div ' + P.NATIVE_MARKER + '="1">' + trees.map(tree => S.nodeHtml(tree)).join('') + '</div>');
            data.setData('text/plain', this.textOf(trees));
        }
        copy(event, cut) {
            const { editor } = this;
            if (!this.inside(event.target)) return;
            editor.refreshSelection();
            if (editor.collapsed || !event.clipboardData) return;
            this.fill(event.clipboardData);
            event.preventDefault();
            if (cut && editor.editable) editor.exec('deleteSelection');
        }
        textOf(trees) {
            const lines = [];
            const visit = (node, prefix = '') => {
                if (node.kind === 'text') { lines.push(prefix + S.contentText(node.content, '')); return; }
                if (node.kind === 'atom') { if (node.tag === 'hr') lines.push('---'); return; }
                if (node.tag === 'tr') { lines.push(node.children.map(cell => plain(cell).replace(/\n/g, ' ')).join('\t')); return; }
                if (node.tag === 'ul' || node.tag === 'ol') { node.children.forEach((item, index) => visit(item, prefix + (node.tag === 'ol' ? (Number(node.attrs.start) || 1) + index + '. ' : '- '))); return; }
                node.children.forEach((child, index) => visit(child, index && node.tag === 'li' ? '  ' + prefix.replace(/\S+ $/, '') : prefix));
            };
            const plain = node => this.textOf([{ kind: 'box', tag: 'div', attrs: {}, children: node.kind === 'text' ? [node] : node.children }]);
            trees.forEach(tree => visit(tree));
            return lines.join('\n');
        }
        gridText(cells) { const [table] = this.selected(); return cells && this.textOf([table]); }
        paste(event) {
            const { editor } = this, plain = this.plain;
            this.plain = false;
            if (!this.inside(event.target) || !event.clipboardData) return;
            editor.refreshSelection();
            event.preventDefault();
            event.stopImmediatePropagation();
            if (!editor.editable) return;
            this.insert(event.clipboardData, plain);
        }
        insert(data, plain = false) {
            const { editor } = this;
            const html = plain ? '' : data.getData('text/html'), text = data.getData('text/plain');
            const pictures = plain ? [] : [...(data.files || [])].filter(file => /^image\/(?!svg)/.test(file.type));
            const onlyPicture = html && !text.trim() && /<img/i.test(html);
            if (pictures.length && (!html || onlyPicture) && editor.importImage) { this.insertPictures(pictures); return true; }
            const cell = T.cellOf(editor.model, editor.selection.head.id);
            if (html && !(editor.model.get(editor.range().from.id).tag === 'pre')) {
                const trees = P.parseHtml(P.cleanPaste(html)).filter(tree => !(tree.kind === 'text' && !tree.content.length && !tree.tag));
                if (cell && trees.length === 1 && trees[0].tag === 'table') { const first = editor.cells()?.ids[0] || cell.id; return editor.transact(tr => { T.pasteGrid(tr, first, T.contentGrid(trees[0])); }, { inputType: 'insertFromPaste' }); }
                if (trees.length) return editor.transact(tr => {
                    const from = editor.collapsed ? editor.range().from : editor.deleteSelection(tr);
                    tr.selection = E.caret(E.insertFragment(tr, from, trees.map(S.cloneTree)));
                }, { inputType: 'insertFromPaste' });
            }
            const value = text || (html ? new DOMParser().parseFromString(html, 'text/html').body.textContent : '');
            if (!value) return false;
            if (cell && /\t/.test(value)) {
                const first = editor.cells()?.ids[0] || cell.id, grid = value.replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n').map(line => line.split('\t').map(part => (part ? [{ t: part, m: [] }] : [])));
                return editor.transact(tr => { T.pasteGrid(tr, first, grid); }, { inputType: 'insertFromPaste' });
            }
            return this.pasteText(value);
        }
        // Each line of plain text becomes a line of the document and keeps the formatting at the cursor.
        pasteText(value) {
            const { editor } = this, marks = editor.marksHere(), lines = value.replace(/\r\n?/g, '\n').split('\n');
            return editor.transact(tr => {
                const from = E.textPosition(tr, editor.collapsed ? editor.range().from : editor.deleteSelection(tr));
                if (lines.length === 1 || tr.get(from.id).tag === 'pre') { tr.selection = E.caret(E.insertText(tr, from, value, marks)); return; }
                let place = E.insertText(tr, from, lines[0], marks);
                for (const line of lines.slice(1)) {
                    const rest = E.splitBlock(tr, place);
                    place = line ? E.insertText(tr, rest, line, marks) : rest;
                }
                tr.selection = E.caret(place);
            }, { inputType: 'insertFromPaste' });
        }
        async insertPictures(files) {
            const { editor } = this;
            for (const file of files) {
                try { const html = await editor.importImage(file); if (html && !editor.destroyed) editor.exec('insertInline', html); }
                catch (error) { editor.emit('error', { error }); }
            }
        }
        drop(event) {
            const { editor } = this;
            if (!this.inside(event.target) || !editor.view.surfaceOf(event.target).isContentEditable) return;
            const caret = document.caretPositionFromPoint ? document.caretPositionFromPoint(event.clientX, event.clientY) : document.caretRangeFromPoint?.(event.clientX, event.clientY);
            const node = caret?.offsetNode || caret?.startContainer, offset = caret?.offset ?? caret?.startOffset;
            const place = node && editor.view.positionFromPage(node, offset);
            event.preventDefault();
            if (!place) return;
            const moving = this.dragging === editor && !event.ctrlKey && !event.altKey && !editor.collapsed;
            if (moving) {
                const { from, to } = editor.range();
                if (editor.model.comparePositions(place, from) >= 0 && editor.model.comparePositions(place, to) <= 0) return;
                const trees = this.selected().map(S.cloneTree);
                editor.transact(tr => {
                    // Mark the drop place with a temporary object so it survives the deletion.
                    const target = E.textPosition(tr, place), marker = S.inlineAtom('span', '<span></span>');
                    const shift = target.id === from.id && target.offset < from.offset ? 1 : 0, last = target.id === to.id && target.offset <= to.offset ? 1 : 0;
                    E.replaceInline(tr, target.id, target.offset, target.offset, [marker]);
                    E.deleteRange(tr, E.at(from.id, from.offset + shift), E.at(to.id, to.offset + last));
                    const holder = editor.model.allLeaves().find(leaf => leaf.content?.some(item => item.id === marker.id));
                    const at = S.contentSize(holder.content.slice(0, holder.content.findIndex(item => item.id === marker.id)));
                    E.replaceInline(tr, holder.id, at, at + 1, []);
                    tr.selection = E.caret(E.insertFragment(tr, E.at(holder.id, at), trees));
                }, { inputType: 'insertFromDrop' });
                return;
            }
            editor.select(E.caret(place));
            this.insert(event.dataTransfer);
        }
    }

    /* ------------------------------------------------------------ find and replace */
    // Matches are painted with the browser's highlight layer, so searching never changes the document.
    class SearchManager {
        constructor(editor) { this.editor = editor; this.matches = []; this.index = -1; }
        find(term, { matchCase = false, wholeWord = false } = {}) {
            const { editor } = this;
            editor.sync();
            this.clear();
            const query = String(term || '').replace(/\u00a0/g, ' ');
            if (!query) return this.matches;
            const source = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            const pattern = new RegExp(wholeWord ? '(?<![\\p{L}\\p{N}_])' + source + '(?![\\p{L}\\p{N}_])' : source, matchCase ? 'gu' : 'giu');
            for (const leaf of editor.model.allLeaves()) if (leaf.kind === 'text') for (const match of S.contentText(leaf.content).replace(/\u00a0/g, ' ').matchAll(pattern)) this.matches.push({ id: leaf.id, from: match.index, to: match.index + match[0].length });
            this.index = this.matches.length ? 0 : -1;
            this.paint();
            return this.matches;
        }
        range(match) { return this.editor.view.rangeFor(E.at(match.id, match.from), E.at(match.id, match.to)); }
        paint(scroll = false) {
            const ranges = this.matches.map(match => (this.editor.model.has(match.id) ? this.range(match) : null)), current = ranges[this.index];
            if (root.CSS?.highlights && root.Highlight) {
                CSS.highlights.set('omni-find', new Highlight(...ranges.filter(range => range && range !== current)));
                if (current) CSS.highlights.set('omni-find-active', new Highlight(current)); else CSS.highlights.delete('omni-find-active');
            } else if (current && scroll) { const selection = root.getSelection(); selection.removeAllRanges(); selection.addRange(current); }
            if (scroll && current) (current.startContainer.nodeType === 1 ? current.startContainer : current.startContainer.parentElement)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
        step(direction) {
            if (!this.matches.length) return -1;
            this.index = (this.index + direction + this.matches.length) % this.matches.length;
            this.paint(true);
            return this.index;
        }
        replace(text) {
            const match = this.matches[this.index], { editor } = this;
            if (!match || !editor.editable) return false;
            return editor.transact(tr => this.swap(tr, match, text), { focus: false });
        }
        replaceAll(text) {
            const { editor } = this, matches = [...this.matches].reverse();
            if (!matches.length || !editor.editable) return 0;
            editor.transact(tr => { matches.forEach(match => this.swap(tr, match, text)); }, { focus: false });
            return matches.length;
        }
        swap(tr, match, text) {
            const [first] = S.sliceContent(tr.get(match.id).content, match.from, match.to);
            E.replaceInline(tr, match.id, match.from, match.to, text ? [{ t: String(text), m: first.m }] : []);
        }
        clear() {
            this.matches = []; this.index = -1;
            root.CSS?.highlights?.delete('omni-find'); root.CSS?.highlights?.delete('omni-find-active');
        }
    }

    O.InputManager = InputManager;
    O.ClipboardManager = ClipboardManager;
    O.SearchManager = SearchManager;
    O.characterSize = characterSize;
})(typeof globalThis !== 'undefined' ? globalThis : self);
