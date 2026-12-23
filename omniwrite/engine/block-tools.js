/*
 * OmniWrite Editor Engine: controls beside tables and side-by-side columns.
 *
 * A handle moves a table to another place (drag it, or focus it and press the up and down arrows). The color buttons above a
 * column change its color and the color of its border. Both float over the page and are never part of the document.
 */
(function (root) {
    'use strict';
    const O = root.OmniEngine, Host = root.OmniEngineHost;
    if (!O?.Editor || !Host || root.OmniBlockTools) return;
    const T = O.tables;
    const CELLS = 'td, th, .omni-two-column-cell', SIZE = 44;
    const COLORS = ['#f0e9ff', '#e1efff', '#dff5ee', '#fff3cd', '#ffe5d1', '#ffe0e4', '#e8eaed', '#ffffff', '#8f5cff', '#1a73e8', '#188038', '#b06000', '#c5221f', '#a50e5c', '#5f6368', '#110736'];
    const t = key => { const value = typeof root._t === 'function' ? root._t(key) : key; return value || key; };
    const icon = name => '<span class="mu-icon" aria-hidden="true">' + name + '</span>';

    const layer = document.createElement('div');
    layer.className = 'omni-block-tools';
    layer.innerHTML = '<button type="button" class="mu-icon-btn omni-block-move" hidden>' + icon('drag_indicator') + '</button>'
        + '<button type="button" class="mu-icon-btn omni-column-color" aria-haspopup="dialog" aria-expanded="false" hidden>' + icon('palette') + '</button>'
        + '<button type="button" class="mu-icon-btn omni-border-color" aria-haspopup="dialog" aria-expanded="false" hidden>' + icon('border_color') + '</button>'
        + '<div class="omni-drop-line" hidden></div><div class="omni-drag-shape" hidden></div>';
    document.body.appendChild(layer);
    const [move, color, border, line, shape] = layer.children;
    let cell = null, drag = null, picking = null, frame = 0;

    const editorOf = node => { const host = node?.closest?.('.editor-surface, .document-page-editor, .split-editor'); return host?.isContentEditable ? Host.editorFor(host) : null; };
    const cellAt = node => { const found = (node?.nodeType === 1 ? node : node?.parentElement)?.closest?.(CELLS); return found && editorOf(found) ? found : null; };
    const visible = () => drag || picking || (cell?.isConnected && editorOf(cell));

    /* ------------------------------------------------------------ placing */
    // The part of the window where the document scrolls, so controls never cover the toolbar.
    function viewport(node) {
        let top = 0, bottom = root.innerHeight;
        for (let parent = node.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
            if (!/auto|scroll|hidden/.test(getComputedStyle(parent).overflowY)) continue;
            const box = parent.getBoundingClientRect();
            top = Math.max(top, box.top); bottom = Math.min(bottom, box.bottom);
        }
        const bar = document.querySelector('#editorContent .toolbar')?.getBoundingClientRect();
        if (bar?.height && bar.bottom < root.innerHeight / 2) top = Math.max(top, bar.bottom);
        return { top, bottom };
    }
    const put = (element, left, top) => { element.style.left = Math.max(4, Math.min(root.innerWidth - element.offsetWidth - 4, left)) + 'px'; element.style.top = top + 'px'; };
    function place() {
        frame = 0;
        if (!visible()) { cell = null; move.hidden = color.hidden = border.hidden = true; close(); return; }
        const table = cell.closest('table'), block = table || cell.closest('.omni-two-columns') || cell;
        const box = block.getBoundingClientRect(), own = cell.getBoundingClientRect(), view = viewport(block);
        const shown = box.bottom > view.top + SIZE && box.top < view.bottom;
        move.hidden = !table || !shown; color.hidden = border.hidden = !shown;
        if (!shown) { close(); return; }
        const top = Math.max(view.top + 4, box.top - SIZE - 4);
        const rtl = getComputedStyle(block).direction === 'rtl';
        // The handle sits in the margin beside the first row, or above the table when the margin is too narrow.
        const beside = rtl ? box.right - 6 : box.left - SIZE + 6, fits = beside >= 4 && beside + SIZE <= root.innerWidth - 4;
        put(move, fits ? beside : rtl ? box.right - SIZE : box.left, fits ? Math.max(view.top + 4, box.top - 4) : top);
        // Two color buttons above the end of the column, clear of the handle when it is above the table too.
        const step = SIZE + 6, clear = table ? fits ? 8 : step : 0;
        const end = rtl ? Math.min(own.left, box.right - clear - step - SIZE) : Math.max(own.right - SIZE, box.left + clear + step);
        put(color, Math.max(rtl ? 4 : 4 + step, Math.min(root.innerWidth - SIZE - 4 - (rtl ? step : 0), end)), top);
        put(border, color.offsetLeft + (rtl ? step : -step), top);
    }
    const schedule = () => { frame = frame || root.requestAnimationFrame(place); };
    function label() {
        move.title = t('move_table'); move.setAttribute('aria-label', t('move_table')); move.setAttribute('aria-keyshortcuts', 'ArrowUp ArrowDown');
        color.title = t('column_color'); color.setAttribute('aria-label', t('column_color'));
        border.title = t('border_color'); border.setAttribute('aria-label', t('border_color'));
    }
    function show(next) { if (drag || picking || next === cell) return; cell = next; label(); schedule(); }

    document.addEventListener('pointerover', event => {
        if (event.pointerType === 'touch' || layer.contains(event.target)) return;
        const next = cellAt(event.target);
        if (next) show(next);
        else if (cell) {
            // Leave time and room to reach the controls above the table.
            const box = (cell.closest('table, .omni-two-columns') || cell).getBoundingClientRect();
            if (event.clientY < box.top - SIZE - 12 || event.clientY > box.bottom + 12 || event.clientX < box.left - SIZE || event.clientX > box.right + SIZE) show(caretCell());
        }
    });
    const caretCell = () => cellAt(document.getSelection()?.focusNode);
    document.addEventListener('selectionchange', () => { const next = caretCell(); if (next || !cell?.matches(':hover')) if (!layer.contains(document.activeElement)) show(next); });
    document.addEventListener('scroll', () => { if (cell) schedule(); }, true);
    document.addEventListener('input', () => { if (cell) schedule(); });
    root.addEventListener('resize', () => { if (cell) schedule(); });
    // The document keeps its cursor while a control is pressed.
    layer.addEventListener('mousedown', event => event.preventDefault());

    /* ------------------------------------------------------------ column and border color: the Munetios UI v4 color picker */
    function paint(command, target, value) {
        const editor = editorOf(target), id = editor && editor.view.idOf(target);
        if (!id) return;
        // A cell without a visible border gets one, so its new color shows.
        editor.exec(command, value || '', id, command === 'borderColor' && getComputedStyle(target).borderTopStyle === 'none');
        // The cell can be drawn again by the edit.
        cell = editor.view.elements.get(id) || target;
        schedule();
    }
    function close() { if (picking) root.MunetiosUI?.closePicker(); }
    function pick(button, key, command, property) {
        const again = picking === button;
        close();
        const target = cell, editor = editorOf(target), node = editor?.model.get(editor.view.idOf(target));
        if (again || !node || !root.MunetiosUI?.pickColor) return;
        const name = t(key);
        root.MunetiosUI.pickColor({
            anchor: button, value: O.schema.styleOf(node.attrs, property) || '',
            swatches: COLORS.map((value, index) => [value, name + ' ' + (index + 1)]),
            labels: { color: name, done: t('sheets_done'), cancel: t('cancel'), reset: t('reset'), hex: t('sheets_hex_color'), hue: t('sheets_hue'), area: t('sheets_color_area'), eyedropper: t('sheets_eyedropper') },
            onPick: value => paint(command, target, value),
            onClose: () => { picking = null; schedule(); }
        });
        picking = button;
    }
    color.addEventListener('click', () => pick(color, 'column_color', 'columnColor', 'background-color'));
    border.addEventListener('click', () => pick(border, 'border_color', 'borderColor', 'border-color'));
    document.addEventListener('keydown', event => {
        if (event.key !== 'Escape' || !drag) return;
        event.preventDefault(); event.stopPropagation();
        finish(false);
    }, true);

    /* ------------------------------------------------------------ moving a table */
    const boxOf = (editor, id) => {
        const element = editor.view.elements.get(id);
        if (element) return element.getBoundingClientRect();
        const nodes = [...editor.view.lineNodes(id)], range = document.createRange();
        if (!nodes.length) return null;
        range.setStartBefore(nodes[0]); range.setEndAfter(nodes[nodes.length - 1]);
        return range.getBoundingClientRect();
    };
    // The gap between two blocks nearest to the pointer. Blocks inside a side-by-side column count when the pointer is over it.
    function dropAt(x, y) {
        const { editor, id } = drag, { model, view } = editor;
        const inside = document.elementsFromPoint(x, y).map(node => node.closest?.('.omni-two-column-cell')).find(node => node && view.surfaceOf(node));
        const holder = inside && model.get(view.idOf(inside));
        const lists = holder?.kind === 'box' && !model.contains(id, holder.id) ? [holder.children] : model.root.children.map(section => model.get(section).children);
        let best = null;
        for (const list of lists) for (const target of list) {
            if (target === id) continue;
            const box = boxOf(editor, target);
            if (!box || (!box.height && !box.width)) continue;
            for (const after of [false, true]) {
                const edge = after ? box.bottom : box.top, distance = Math.abs(y - edge);
                if (!best || distance < best.distance) best = { target, after, distance, edge, left: box.left, width: box.width };
            }
        }
        return best;
    }
    function track(x, y) {
        Object.assign(drag, { x, y });
        drag.drop = dropAt(x, y);
        line.hidden = !drag.drop; shape.hidden = false;
        if (drag.drop) line.style.cssText = 'left:' + drag.drop.left + 'px;top:' + (drag.drop.edge - 2) + 'px;width:' + drag.drop.width + 'px';
        shape.style.cssText = 'left:' + (x + 8) + 'px;top:' + (y + 8) + 'px;width:' + Math.min(320, drag.box.width / 2) + 'px;height:' + Math.min(140, drag.box.height / 2) + 'px';
    }
    function autoScroll() {
        if (!drag) return;
        if (drag.moved) {
            const view = viewport(drag.table), by = drag.y < view.top + 60 ? -14 : drag.y > view.bottom - 60 ? 14 : 0;
            if (by) {
                let scroller = drag.table.parentElement;
                while (scroller && !(scroller.scrollHeight > scroller.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(scroller).overflowY))) scroller = scroller.parentElement;
                (scroller || document.scrollingElement).scrollTop += by;
                track(drag.x, drag.y);
            }
        }
        root.requestAnimationFrame(autoScroll);
    }
    function finish(apply) {
        if (!drag) return;
        const { editor, id, drop, moved } = drag;
        drag = null;
        line.hidden = shape.hidden = true;
        document.body.classList.remove('omni-moving-block');
        if (apply && moved && drop) moveTo(editor, id, drop.target, drop.after);
        schedule();
    }
    function moveTo(editor, id, target, after) {
        const result = editor.exec('moveBlock', id, target, after);
        cell = editor.view.elements.get(id)?.querySelector('td, th') || null;
        return result;
    }
    move.addEventListener('pointerdown', event => {
        const table = cell?.closest('table'), editor = editorOf(table);
        if (event.button || !table || !editor) return;
        editor.sync();
        close();
        drag = { editor, table, id: editor.view.idOf(table), startX: event.clientX, startY: event.clientY, x: event.clientX, y: event.clientY, box: table.getBoundingClientRect(), moved: false, drop: null };
        move.setPointerCapture(event.pointerId);
        root.requestAnimationFrame(autoScroll);
    });
    move.addEventListener('pointermove', event => {
        if (!drag) return;
        if (!drag.moved && Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < 5) return;
        drag.moved = true;
        document.body.classList.add('omni-moving-block');
        track(event.clientX, event.clientY);
    });
    move.addEventListener('pointerup', () => finish(true));
    move.addEventListener('pointercancel', () => finish(false));
    move.addEventListener('keydown', event => {
        const step = event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0, table = cell?.closest('table'), editor = editorOf(table);
        if (!step || !editor) return;
        event.preventDefault();
        const id = editor.view.idOf(table), siblings = editor.model.parent(id).children, target = siblings[siblings.indexOf(id) + step];
        if (!target) return;
        moveTo(editor, id, target, step > 0);
        editor.view.elements.get(id)?.scrollIntoView({ block: 'nearest' });
        schedule();
        move.focus();
    });

    root.OmniBlockTools = { refresh: schedule };
})(window);
