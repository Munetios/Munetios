/*
 * OmniWrite Editor Engine: commands. Each is { run(editor, ...args), can?(editor), readOnly? }.
 * Toolbar buttons, menus, shortcuts, and other modules all go through these.
 */
(function (root) {
    'use strict';
    const O = root.OmniEngine = root.OmniEngine || {};
    const S = O.schema, E = O.editing, M = O.marks, T = O.tables;

    // Changes the formatting of the selected text, or of what is typed next when nothing is selected.
    function format(editor, change) {
        if (!editor.collapsed) return editor.transact(tr => { M.changeMarks(tr, editor.spans(), change); }, { inputType: 'formatOmni' });
        const { from } = editor.range(), node = editor.model.get(from.id);
        if (node.kind !== 'text') return false;
        const next = change(editor.marksHere(), node);
        if (!node.content.length) return editor.transact(tr => { tr.set(node.id, { em: next }); }, { inputType: 'formatOmni' });
        editor.pending = next;
        editor.view.writeSelection(editor.selection);
        editor.emit('formatchange');
        return true;
    }
    const toggle = name => ({
        run(editor, force) {
            const on = typeof force === 'boolean' ? force : !editor.state()[name];
            const bold = name === 'bold', italic = name === 'italic';
            return format(editor, (marks, node) => {
                const base = (bold && /^(?:bold|[6-9]\d\d)/.test(S.styleOf(node.attrs, 'font-weight') || '')) || (italic && S.styleOf(node.attrs, 'font-style') === 'italic');
                return M.setToggle(marks, name, on, base);
            });
        }
    });
    const style = (property, clean = value => value) => ({ run: (editor, value) => { const next = clean(value); return format(editor, marks => M.setStyle(marks, property, next)); } });
    const safeValue = value => { const text = String(value ?? '').trim(); return /[;{}<>]|url\(|expression/i.test(text) ? '' : text; };
    const cssSize = value => (typeof value === 'number' || /^\d+(?:\.\d+)?$/.test(value) ? value + 'pt' : safeValue(value));
    const lineStyle = property => ({ run: (editor, value) => editor.transact(tr => E.setLineStyle(tr, editor.lines(), { [property]: value === null || value === '' ? null : safeValue(value) }), { inputType: 'formatOmni' }) });
    const align = value => ({ run: editor => editor.transact(tr => {
        const cells = editor.cells();
        if (cells) T.setCellStyle(tr, cells.ids, { 'text-align': value });
        E.setLineStyle(tr, editor.lines(), { 'text-align': value === 'left' ? (editor.model.get(editor.lines()[0])?.attrs.dir === 'rtl' ? 'left' : null) : value });
        for (const id of editor.lines()) { const node = tr.get(id); if (node.attrs.align) { const { align: _, ...attrs } = node.attrs; tr.set(id, { attrs }); } if (S.CELL_TAGS.has(node.tag)) T.setCellStyle(tr, [id], { 'text-align': value }); }
    }, { inputType: 'formatJustify' }) });
    const list = (tag, options) => ({ run: editor => editor.transact(tr => E.toggleList(tr, editor.lines(), tag, options), { inputType: tag === 'ol' ? 'insertOrderedList' : 'insertUnorderedList' }) });
    const start = (editor, tr) => (editor.collapsed ? editor.range().from : editor.deleteSelection(tr));
    // Text typed over a selection looks like the first selected character.
    function typedMarks(editor) {
        if (editor.pending) return editor.pending;
        if (editor.collapsed) return undefined;
        const { from } = editor.range(), node = editor.model.get(from.id);
        return node.kind === 'text' && from.offset < S.contentSize(node.content) ? S.sliceContent(node.content, from.offset, from.offset + 1)[0].m : undefined;
    }
    const toTrees = html => (typeof html === 'string' ? O.parser.parseHtml(html) : [html]);
    const table = (change, { selects = true } = {}) => ({
        can: editor => !!T.tableOf(editor.model, editor.selection.head.id),
        run(editor, ...args) {
            const holder = T.tableOf(editor.model, editor.selection.head.id);
            if (!holder) return false;
            return editor.transact(tr => {
                const grid = T.read(tr.model, holder.id), cells = editor.cells(), own = T.cellOf(tr.model, editor.selection.head.id);
                const at = grid.cells.get(own.id), box = cells || { top: at.row, bottom: at.row + at.rowspan, left: at.column, right: at.column + at.colspan, ids: [own.id] };
                const target = change({ tr, tableId: holder.id, box, editor }, ...args);
                if (selects && typeof target === 'string' && tr.get(target)) tr.selection = E.caret(E.at(tr.model.edgeLeaf(target).id));
                else if (!tr.get(editor.selection.head.id)) { const place = tr.get(holder.id) ? tr.model.edgeLeaf(holder.id) : null; if (place) tr.selection = E.caret(E.at(place.id)); }
            }, { inputType: 'formatOmni' });
        }
    });
    const objectId = (editor, element) => (typeof element === 'string' ? element : O.parser.objectOf(element).id);
    // Finds the block that holds an inline object, or the object itself when it is a block.
    function locate(model, id) {
        if (model.has(id)) return { block: model.get(id) };
        for (const leaf of model.allLeaves()) if (leaf.kind === 'text') { const index = leaf.content.findIndex(item => item.id === id); if (index >= 0) return { block: leaf, index }; }
        return null;
    }
    function changeObject(editor, element, change) {
        const id = objectId(editor, element), place = locate(editor.model, id);
        if (!place) return false;
        return editor.transact(tr => {
            const edit = html => {
                const template = document.createElement('template');
                template.innerHTML = html;
                change(template.content.firstElementChild);
                return template.innerHTML;
            };
            if (place.index === undefined) tr.set(place.block.id, { html: edit(place.block.html) });
            else tr.set(place.block.id, { content: place.block.content.map((item, index) => (index === place.index ? { ...item, html: edit(item.html) } : item)) });
        }, { inputType: 'formatOmni', focus: false });
    }
    const LAYOUTS = {
        inline: { display: null, float: null, margin: '8px 0', 'margin-left': null, 'margin-right': null, position: null, left: null, top: null },
        left: { display: 'block', float: null, margin: '8px auto 8px 0', 'margin-left': null, 'margin-right': null, position: null, left: null, top: null },
        center: { display: 'block', float: null, margin: '8px auto', 'margin-left': null, 'margin-right': null, position: null, left: null, top: null },
        right: { display: 'block', float: null, margin: '8px 0 8px auto', 'margin-left': null, 'margin-right': null, position: null, left: null, top: null },
        'wrap-left': { display: null, float: 'left', margin: '8px 16px 8px 0', 'margin-left': null, 'margin-right': null, position: null, left: null, top: null },
        'wrap-right': { display: null, float: 'right', margin: '8px 0 8px 16px', 'margin-left': null, 'margin-right': null, position: null, left: null, top: null }
    };
    const PRETTY_CASE = { upper: text => text.toLocaleUpperCase(), lower: text => text.toLocaleLowerCase() };

    O.commands = {
        /* history */
        undo: { run: editor => editor.undo(), can: editor => editor.history.canUndo },
        redo: { run: editor => editor.redo(), can: editor => editor.history.canRedo },
        /* characters */
        bold: toggle('bold'), italic: toggle('italic'), underline: toggle('underline'), strike: toggle('strike'),
        superscript: toggle('superscript'), subscript: toggle('subscript'),
        fontFamily: style('font-family', safeValue),
        fontSize: style('font-size', cssSize),
        color: style('color', safeValue),
        highlight: style('background-color', value => (/^(?:transparent|none|)$/.test(String(value ?? '').trim()) ? '' : safeValue(value))),
        letterSpacing: style('letter-spacing', value => (typeof value === 'number' ? value + 'px' : safeValue(value))),
        clearFormatting: { run: editor => format(editor, M.clear) },
        changeCase: { run: (editor, mode) => !editor.collapsed && editor.transact(tr => {
            for (const { id, from, to } of editor.spans()) {
                const node = tr.get(id);
                if (node.kind !== 'text') continue;
                const middle = S.sliceContent(node.content, from, to).map(item => (S.isText(item) ? { ...item, t: PRETTY_CASE[mode](item.t) } : item));
                E.replaceInline(tr, id, from, to, middle);
            }
        }) },
        /* format painter: copy the look here, then apply it to a selection */
        copyFormat: { readOnly: true, run: editor => { const line = editor.model.get(editor.lines()[0]); editor.painter = { marks: M.setLink(editor.marksHere(), null).filter(mark => !mark.k), style: line && { ...E.lineAttrs(line.attrs) }, tag: line?.tag }; return editor.painter; } },
        pasteFormat: { can: editor => !!editor.painter, run: editor => {
            const { painter } = editor;
            if (!painter) return false;
            if (editor.collapsed) { editor.pending = painter.marks; editor.emit('formatchange'); return true; }
            return editor.transact(tr => {
                const whole = editor.spans().every(span => span.from === 0 && span.to === editor.model.size(span.id));
                M.changeMarks(tr, editor.spans(), marks => [...marks.filter(mark => mark.tag === 'a'), ...painter.marks]);
                if (whole && painter.style?.style) E.setLineStyle(tr, editor.lines(), Object.fromEntries(S.parseStyle(painter.style.style)));
            });
        } },
        /* links */
        link: { run(editor, { href, text = '', newTab = false } = {}) {
            const url = String(href || '').trim();
            if (!url || !O.parser.safeUrl(url, 'link')) return false;
            const attrs = newTab ? { href: url, target: '_blank', rel: 'noopener noreferrer' } : { href: url, target: '_self' };
            if (!editor.collapsed) return editor.transact(tr => { M.changeMarks(tr, editor.spans(), marks => M.setLink(marks, attrs)); });
            return editor.transact(tr => {
                const { from } = editor.range(), target = E.textPosition(tr, from), marks = editor.marksHere();
                tr.selection = E.caret(E.replaceInline(tr, target.id, target.offset, target.offset, [{ t: text || url, m: M.setLink(marks, attrs) }]));
                tr.marks = M.setLink(marks, null);
            });
        } },
        unlink: { run(editor) {
            const spans = editor.collapsed ? [linkSpan(editor.model, editor.range().from)].filter(Boolean) : editor.spans();
            return spans.length ? editor.transact(tr => { M.changeMarks(tr, spans, marks => M.setLink(marks, null)); }) : false;
        } },
        /* lines */
        alignLeft: align('left'), alignCenter: align('center'), alignRight: align('right'), justify: align('justify'),
        lineHeight: lineStyle('line-height'),
        spaceBefore: lineStyle('margin-top'), spaceAfter: lineStyle('margin-bottom'), firstLineIndent: lineStyle('text-indent'),
        keepWithNext: { run: (editor, on = true) => editor.transact(tr => E.setLineStyle(tr, editor.lines(), { 'break-after': on ? 'avoid' : null })) },
        keepLinesTogether: { run: (editor, on = true) => editor.transact(tr => E.setLineStyle(tr, editor.lines(), { 'break-inside': on ? 'avoid' : null })) },
        direction: { run: (editor, value) => editor.transact(tr => E.setLineAttribute(tr, editor.lines(), 'dir', ['rtl', 'ltr', 'auto'].includes(value) ? value : null)) },
        block: { run: (editor, tag) => editor.transact(tr => {
            const name = String(tag || 'p').replace(/[<>]/g, '').toLowerCase();
            if (!/^(?:p|div|h[1-6]|blockquote|pre)$/.test(name)) return false;
            E.setLineType(tr, editor.lines(), name);
            return undefined;
        }) },
        indent: { run: editor => editor.transact(tr => { E.indentBlocks(tr, editor.lines(), 1); }) },
        outdent: { run: editor => editor.transact(tr => { E.indentBlocks(tr, editor.lines(), -1); }) },
        bulletList: list('ul'), numberedList: list('ol'), checklist: list('ul', { checklist: true }),
        /* text */
        insertText: { run: (editor, text) => {
            const marks = typedMarks(editor), pending = editor.pending;
            return editor.transact(tr => { const from = start(editor, tr); if (String(text)) tr.selection = E.caret(E.insertText(tr, from, text, marks)); else tr.selection = E.caret(from); if (pending) tr.marks = null; }, { kind: 'typing' });
        } },
        insertHTML: { run: (editor, html) => editor.transact(tr => { const from = start(editor, tr); tr.selection = E.caret(E.insertFragment(tr, from, toTrees(html))); }) },
        insertParagraph: { run: editor => {
            const pending = editor.pending;
            return editor.transact(tr => {
                const place = E.splitBlock(tr, start(editor, tr));
                const node = tr.get(place.id);
                if (pending && node.kind === 'text' && !node.content.length) tr.set(node.id, { em: pending });
                tr.selection = E.caret(place);
            }, { inputType: 'insertParagraph' });
        } },
        insertLineBreak: { run: editor => {
            const marks = editor.marksHere();
            return editor.transact(tr => { const place = E.textPosition(tr, start(editor, tr)); tr.selection = E.caret(E.replaceInline(tr, place.id, place.offset, place.offset, [tr.get(place.id).tag === 'pre' ? { t: '\n', m: marks } : S.lineBreak(marks)])); tr.marks = marks; }, { inputType: 'insertLineBreak' });
        } },
        deleteSelection: { can: editor => !editor.collapsed, run: editor => !editor.collapsed && editor.transact(tr => { tr.selection = E.caret(editor.deleteSelection(tr)); }, { inputType: 'deleteContent' }) },
        deleteBackward: { run: editor => editor.input.remove(true) },
        deleteForward: { run: editor => editor.input.remove(false) },
        selectAll: { readOnly: true, run: editor => {
            const section = editor.model.section(editor.selection.head.id), first = editor.model.edgeLeaf(section.id), last = editor.model.edgeLeaf(section.id, true);
            return editor.select({ anchor: E.at(first.id), head: E.at(last.id, editor.model.size(last.id)) });
        } },
        /* objects */
        insertBlock: { run: (editor, html, options) => editor.transact(tr => { const from = start(editor, tr); tr.selection = E.caret(E.insertBlocks(tr, from, toTrees(html), options)); }) },
        insertInline: { run: (editor, html) => editor.transact(tr => {
            const from = E.textPosition(tr, start(editor, tr)), trees = toTrees(html), items = trees.flatMap(tree => tree.content || [S.inlineAtom(tree.tag, tree.html)]);
            tr.selection = E.caret(E.replaceInline(tr, from.id, from.offset, from.offset, items));
        }) },
        divider: { run: editor => editor.exec('insertBlock', '<hr>') },
        pageBreak: { run: (editor, label = '') => editor.exec('insertBlock', S.atomNode('page-break', '<div class="page-break-block">' + S.escapeText(label) + '</div>')) },
        quote: { run: (editor, placeholder = '', css = '') => editor.transact(tr => {
            const text = editor.collapsed ? '' : editor.selectedText(), from = start(editor, tr);
            const lines = (text || placeholder).split('\n').flatMap((line, index) => [...(index ? [S.lineBreak()] : []), ...(line ? [{ t: line, m: [] }] : [])]);
            const node = S.textNode('blockquote', lines, css ? { style: css } : {});
            tr.selection = E.caret(E.insertBlocks(tr, from, [node]));
        }) },
        codeBlock: { run: (editor, placeholder = '', css = '') => editor.transact(tr => {
            const text = editor.collapsed ? '' : editor.selectedText(), from = start(editor, tr);
            tr.selection = E.caret(E.insertBlocks(tr, from, [S.textNode('pre', [{ t: text || placeholder, m: [] }].filter(item => item.t), css ? { style: css } : {})]));
        }) },
        resizeObject: { run: (editor, element, { width, height, lockRatio = true }) => changeObject(editor, element, node => {
            const styles = S.withStyle({ style: node.getAttribute('style') || '' }, { width: Math.max(1, Math.round(width)) + 'px', height: lockRatio || !height ? 'auto' : Math.max(1, Math.round(height)) + 'px' });
            node.setAttribute('style', styles.style);
        }) },
        layoutObject: { run: (editor, element, mode) => {
            const changes = typeof mode === 'object'
                ? { ...LAYOUTS.inline, position: 'relative', left: Math.round(mode.x || 0) + 'px', top: Math.round(mode.y || 0) + 'px' } : LAYOUTS[mode];
            return !!changes && changeObject(editor, element, node => { const { style: css } = S.withStyle({ style: node.getAttribute('style') || '' }, changes); if (css) node.setAttribute('style', css); else node.removeAttribute('style'); });
        } },
        altText: { run: (editor, element, text) => changeObject(editor, element, node => node.setAttribute('alt', String(text ?? ''))) },
        captionObject: { run: (editor, element, text) => {
            const place = locate(editor.model, objectId(editor, element));
            if (!place || place.index === undefined) return false;
            return editor.transact(tr => {
                const { block, index } = place, item = block.content[index], before = block.content.slice(0, index), after = block.content.slice(index + 1);
                const figure = S.boxNode('figure', [S.textNode('', [item]), S.textNode('figcaption', text ? [{ t: String(text), m: [] }] : [])], { style: 'margin: 12px 0;' });
                const line = content => ({ ...S.textNode(block.tag || 'div', content, block.attrs) });
                if (block.tag === 'li' || S.CELL_TAGS.has(block.tag)) return false;
                tr.replace(block.id, [...(before.length ? [line(before)] : []), figure, ...(after.length ? [line(after)] : [])]);
                E.prune(tr, tr.model.parentId(figure.id));
                tr.selection = E.caret(E.at(figure.children[1].id, String(text || '').length));
                return undefined;
            });
        } },
        deleteObject: { run: (editor, element) => {
            const place = locate(editor.model, objectId(editor, element));
            if (!place) return false;
            return editor.transact(tr => {
                if (place.index === undefined) tr.selection = E.caret(E.deleteRange(tr, E.at(place.block.id, 0), E.at(place.block.id, 1)));
                else { const from = S.contentSize(place.block.content.slice(0, place.index)); tr.selection = E.caret(E.replaceInline(tr, place.block.id, from, from + 1, [])); }
            });
        } },
        /* tables */
        insertTable: { run: (editor, rows, columns, options) => editor.transact(tr => {
            const from = start(editor, tr), tree = T.create(rows, columns, options), outer = T.outerBlock(tr.model, from.id);
            if (outer) { tr.insertAfter(outer.id, [tree]); tr.selection = E.caret(E.at(tr.model.edgeLeaf(tree.id).id)); }
            else tr.selection = E.caret(E.insertBlocks(tr, from, [tree], { select: 'inside' }));
            // Leave a line after the table, so typing can continue below it.
            const siblings = tr.model.parent(tree.id).children;
            if (siblings[siblings.length - 1] === tree.id) tr.insertAfter(tree.id, [S.textNode('p', [])]);
        }) },
        moveBlock: { run: (editor, id, targetId, after = false) => editor.transact(tr => T.moveBlock(tr, id, targetId, after), { focus: false, inputType: 'insertFromDrop' }) },
        // An empty color goes back to the normal look. The text turns dark or light so it can be read on the new color.
        columnColor: {
            can: editor => T.columnCells(editor.model, editor.selection.head.id).length > 0,
            run: (editor, value, id = editor.selection.head.id) => {
                const cells = editor.model.has(id) ? T.columnCells(editor.model, id) : [], color = /^#[0-9a-f]{6}$/i.test(value || '') ? value : null;
                if (!cells.length) return false;
                const channel = at => { const part = parseInt(color.slice(at, at + 2), 16) / 255; return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4; };
                const ink = color && (0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5) > 0.179 ? '#110736' : '#ffffff');
                return editor.transact(tr => T.setCellStyle(tr, cells, { 'background-color': color, color: ink }), { focus: false, inputType: 'formatOmni' });
            }
        },
        borderColor: {
            can: editor => T.columnCells(editor.model, editor.selection.head.id).length > 0,
            run: (editor, value, id = editor.selection.head.id, draw = false) => {
                if (!editor.model.has(id) || !T.columnCells(editor.model, id).length) return false;
                return editor.transact(tr => T.setBorderColor(tr, id, /^#[0-9a-f]{6}$/i.test(value || '') ? value : null, draw), { focus: false, inputType: 'formatOmni' });
            }
        },
        rowAbove: table(({ tr, tableId, box }) => T.insertRow(tr, tableId, box.top, box.top)),
        rowBelow: table(({ tr, tableId, box }) => T.insertRow(tr, tableId, box.bottom, box.bottom - 1)),
        columnBefore: table(({ tr, tableId, box }) => T.insertColumn(tr, tableId, box.left, box.left)),
        columnAfter: table(({ tr, tableId, box }) => T.insertColumn(tr, tableId, box.right, box.right - 1)),
        deleteRows: table(({ tr, tableId, box }) => T.deleteRows(tr, tableId, box.top, box.bottom)),
        deleteColumns: table(({ tr, tableId, box }) => T.deleteColumns(tr, tableId, box.left, box.right)),
        deleteTable: table(({ tr, tableId }) => T.deleteTable(tr, tableId)),
        mergeCells: table(({ tr, tableId, box }) => T.merge(tr, tableId, box.ids)),
        splitCell: table(({ tr, tableId, box }) => { T.split(tr, tableId, box.ids[0]); }),
        cellStyle: table(({ tr, box }, changes) => T.setCellStyle(tr, box.ids, Object.fromEntries(Object.entries(changes).map(([name, value]) => [name, value === null ? null : safeValue(value)]))), { selects: false }),
        columnWidth: table(({ tr, tableId, box }, width) => T.setColumnWidth(tr, tableId, box.left, width), { selects: false }),
        rowHeight: table(({ tr, tableId, box }, height) => T.setRowHeight(tr, tableId, box.top, height), { selects: false })
    };
    function linkSpan(model, { id, offset }) {
        const node = model.get(id);
        if (node.kind !== 'text') return null;
        let position = 0, from = null, to = 0, hit = false;
        for (const item of node.content) {
            const size = S.itemSize(item), linked = !!M.readLink(item.m);
            if (linked) { if (from === null) from = position; to = position + size; if (offset >= from && offset <= to) hit = true; }
            else { if (hit) break; from = null; }
            position += size;
        }
        return hit ? { id, from, to } : null;
    }

    /* The names OmniWrite's older code uses. */
    const LEGACY = {
        bold: 'bold', italic: 'italic', underline: 'underline', strikethrough: 'strike', superscript: 'superscript', subscript: 'subscript',
        justifyleft: 'alignLeft', justifycenter: 'alignCenter', justifyright: 'alignRight', justifyfull: 'justify',
        insertunorderedlist: 'bulletList', insertorderedlist: 'numberedList', indent: 'indent', outdent: 'outdent',
        undo: 'undo', redo: 'redo', removeformat: 'clearFormatting', unlink: 'unlink', delete: 'deleteBackward', forwarddelete: 'deleteForward',
        insertparagraph: 'insertParagraph', insertlinebreak: 'insertLineBreak', inserthorizontalrule: 'divider', selectall: 'selectAll',
        formatblock: 'block', forecolor: 'color', hilitecolor: 'highlight', backcolor: 'highlight', fontname: 'fontFamily', inserttext: 'insertText', inserthtml: 'insertHTML'
    };
    O.legacyCommand = (name, value) => {
        const key = String(name || '').toLowerCase();
        if (key === 'createlink') return ['link', { href: value }];
        return LEGACY[key] ? [LEGACY[key], ...(value === null || value === undefined ? [] : [value])] : null;
    };
    O.locateObject = locate;
})(typeof globalThis !== 'undefined' ? globalThis : self);
