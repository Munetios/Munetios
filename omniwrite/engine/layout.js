/*
 * OmniWrite Editor Engine: page layout.
 *
 * Pages are drawn behind one continuous editable column. The space between two pages is an empty floated strip at the
 * top of the column: the browser flows text around it, so a paragraph continues on the next page without being split in
 * the page or in the document, and a selection can run across pages. Tables cannot flow around a strip, so they get an
 * empty row there instead, followed by a copy of their header row. None of this is ever saved.
 */
(function (root) {
    'use strict';
    const O = root.OmniEngine = root.OmniEngine || {};
    const S = O.schema, P = O.parser;
    const INCH = 96, MM = 96 / 25.4;
    const SIZES = {
        letter: [8.5 * INCH, 11 * INCH], legal: [8.5 * INCH, 14 * INCH], tabloid: [11 * INCH, 17 * INCH], executive: [7.25 * INCH, 10.5 * INCH],
        a3: [297 * MM, 420 * MM], a4: [210 * MM, 297 * MM], a5: [148 * MM, 210 * MM], b5: [176 * MM, 250 * MM]
    };
    const GAP = 24, TABLE_GAPS = 'tbody[data-omni-decoration], tr[data-omni-decoration]';
    const DEFAULTS = { mode: 'pageless', size: 'letter', orientation: 'portrait', margins: { top: INCH, right: INCH, bottom: INCH, left: INCH }, pageNumbers: true, columns: 1 };
    const number = (value, fallback, min, max) => (Number.isFinite(Number(value)) ? Math.min(max, Math.max(min, Number(value))) : fallback);
    // Accepts settings from a saved document and returns a complete, valid set.
    function cleanSettings(value = {}) {
        const source = value && typeof value === 'object' ? value : {}, margins = source.margins || {};
        const size = SIZES[source.size] ? source.size : source.size && typeof source.size === 'object' && source.size.width > 0 && source.size.height > 0
            ? { width: number(source.size.width, 816, 144, 4800), height: number(source.size.height, 1056, 144, 4800) } : DEFAULTS.size;
        const settings = {
            mode: source.mode === 'paginated' ? 'paginated' : 'pageless', size,
            orientation: source.orientation === 'landscape' ? 'landscape' : 'portrait',
            margins: Object.fromEntries(Object.entries(DEFAULTS.margins).map(([side, fallback]) => [side, number(margins[side], fallback, 0, 600)])),
            pageNumbers: source.pageNumbers !== false, columns: Math.round(number(source.columns, 1, 1, 6))
        };
        const page = dimensions(settings);
        if (page.contentWidth < 72 || page.contentHeight < 72) settings.margins = { ...DEFAULTS.margins };
        return settings;
    }
    function dimensions({ size, orientation, margins }) {
        const [short, long] = SIZES[size] || [size.width, size.height];
        const width = orientation === 'landscape' ? long : short, height = orientation === 'landscape' ? short : long;
        return { width, height, contentWidth: width - margins.left - margins.right, contentHeight: height - margins.top - margins.bottom };
    }

    class LayoutEngine {
        constructor(editor) {
            this.editor = editor;
            this.settings = cleanSettings();
            this.pages = new Map();     // host -> { breaks, count }
            this.frame = 0;
            this.header = ''; this.footer = '';
            this.resize = new ResizeObserver(() => { if (this.paginated) this.schedule(); });
        }
        get paginated() { return this.settings.mode === 'paginated'; }
        get pageCount() { return this.paginated ? [...this.pages.values()].reduce((total, page) => total + page.count, 0) : this.editor.model.root.children.length; }
        configure(settings, { header = '', footer = '' } = {}) {
            this.settings = cleanSettings(settings);
            this.header = P.sanitizeHtml(header); this.footer = P.sanitizeHtml(footer);
            for (const host of this.editor.view.surfaces.values()) this.prepare(host);
            if (this.paginated) this.run(); else this.editor.emit('layoutchange', { pages: this.pageCount, mode: 'pageless' });
            return this.settings;
        }
        prepare(host) {
            const { settings } = this, page = dimensions(settings);
            this.editor.view.quietly(() => {
                host.classList.remove('omni-paginated');
                host.style.setProperty('--omni-sheet-color', this.paginated ? getComputedStyle(host).backgroundColor : '');
                host.classList.toggle('omni-paginated', this.paginated);
                host.classList.toggle('omni-columns', !this.paginated && settings.columns > 1);
                if (settings.columns > 1) host.style.setProperty('--omni-columns', settings.columns); else host.style.removeProperty('--omni-columns');
                const shell = host.closest('.document-page-shell') || host.parentElement;
                shell?.classList.toggle('omni-paginated-shell', this.paginated);
                for (const [name, value] of Object.entries({ width: page.width, 'margin-top': settings.margins.top, 'margin-right': settings.margins.right, 'margin-bottom': settings.margins.bottom, 'margin-left': settings.margins.left })) {
                    if (this.paginated) host.style.setProperty('--omni-page-' + name, value + 'px'); else host.style.removeProperty('--omni-page-' + name);
                }
                if (this.paginated) { this.resize.observe(shell); return; }
                host.style.removeProperty('--omni-page-total'); host.style.removeProperty('--omni-page-scale');
                host.querySelectorAll('[data-omni-decoration]').forEach(node => node.remove());
                this.pages.delete(host);
            });
        }
        // Takes the page gaps out, for code that compares the page with stored HTML.
        undress() {
            if (!this.paginated) return;
            this.editor.view.quietly(() => { for (const host of this.editor.view.surfaces.values()) host.querySelectorAll('[data-omni-decoration]').forEach(node => node.remove()); });
            this.pages.clear();
        }
        invalidate() { if (this.paginated) this.schedule(); else if (this.settings.columns > 1) this.editor.emit('layoutchange', { pages: this.pageCount, mode: 'pageless' }); }
        schedule() {
            if (this.frame) return;
            this.frame = root.requestAnimationFrame(() => { this.frame = 0; if (!this.editor.composing && !this.editor.destroyed) this.run(); else if (!this.editor.destroyed) root.setTimeout(() => this.schedule(), 120); });
        }
        run() {
            let number = 1, changed = false;
            this.passes = 0;
            for (const host of this.editor.view.surfaces.values()) {
                if (!host.classList.contains('omni-paginated')) this.prepare(host);
                if (!host.isConnected || !host.offsetWidth) continue;
                changed = this.layoutHost(host, number) || changed;
                number += this.pages.get(host)?.count || 1;
            }
            if (changed) this.editor.emit('layoutchange', { pages: this.pageCount, mode: 'paginated' });
        }
        layoutHost(host, firstNumber) {
            const page = dimensions(this.settings), { margins } = this.settings;
            const room = (host.closest('.document-page-shell') || host.parentElement).clientWidth;
            const scale = room && room < page.width ? Math.max(0.2, room / page.width) : 1;
            if (host.style.getPropertyValue('--omni-page-scale') !== String(scale)) this.editor.view.quietly(() => host.style.setProperty('--omni-page-scale', scale));
            const old = this.pages.get(host);
            let current = old || { gaps: [], count: 1, key: '' }, moved = false;
            // Usually settles at once. The limit only guards against two layouts that keep trading places.
            for (let pass = 0; pass < 6; pass += 1) {
                this.passes += 1;
                const flow = this.measure(host, current.gaps);
                const breaks = O.paginate(flow, { height: page.contentHeight });
                const next = this.place(breaks, flow, page, margins);
                next.key += '|' + firstNumber + '|' + this.header.length + '|' + this.footer.length + '|' + this.settings.pageNumbers;
                if (next.key === current.key) break;
                this.draw(host, next, page, margins, firstNumber);
                current = next; moved = true;
            }
            this.pages.set(host, current);
            return moved || !old;
        }

        /* ------------------------------------------------------------ measuring */
        measure(host, gaps) {
            const { view, model } = this.editor, frame = host.getBoundingClientRect(), scale = frame.width / host.offsetWidth || 1;
            const top = frame.top + (host.clientTop + this.settings.margins.top) * scale;
            const y = value => (value - top) / scale;
            const strips = gaps.filter(gap => gap.kind !== 'rows');
            const before = value => strips.reduce((total, gap) => total + (gap.end <= value + 1 ? gap.end - gap.start : 0), 0);
            const flow = [];
            let extra = 0;   // space that stale strips and table rows add on top of the strips themselves
            const section = view.ids.get(host);
            for (const id of model.get(section).children) {
                const node = model.get(id), element = view.elements.get(id);
                const boxes = element ? [element.getBoundingClientRect()] : [...rangeOf(view.lineNodes(id)).getClientRects()];
                if (!boxes.length) continue;
                const box = { top: y(Math.min(...boxes.map(item => item.top))), bottom: y(Math.max(...boxes.map(item => item.bottom))) };
                const table = node.tag === 'table';
                const crossed = !table && strips.filter(gap => gap.start < box.bottom && gap.end > box.top);
                const item = { id, top: box.top - before(box.top) - extra, bottom: 0, ...rules(node) };
                let parts = null;
                if (table) {
                    const added = [...element.querySelectorAll(TABLE_GAPS)].reduce((total, row) => total + row.getBoundingClientRect().height / scale, 0);
                    item.bottom = item.top + box.bottom - box.top - added;
                    item.parts = () => (parts = parts || this.rows(element, id, item.top, scale));
                    extra += added;
                } else {
                    let pushed = 0;
                    if (crossed.length) {
                        const lines = this.lines(node, y);
                        for (const gap of crossed) {
                            const height = gap.end - gap.start, next = lines.find(line => line.top >= gap.end - 2), index = lines.indexOf(next), last = lines[index - 1];
                            if (!next) { pushed += box.bottom > gap.end ? height : 0; continue; }
                            const middle = line => (line.top + line.bottom) / 2;
                            const natural = last ? middle(last) + (last.pitch + next.pitch) / 2 : box.top + next.pitch / 2;
                            const space = middle(next) - natural, slack = space - height;
                            pushed += Math.abs(slack) < 4 ? height : Math.max(0, space);
                            if (Math.abs(slack) >= 4) extra += slack;
                        }
                    }
                    item.bottom = item.top + box.bottom - box.top - pushed;
                    item.parts = () => {
                        if (parts) return parts.list.length > 1 ? parts : null;
                        parts = { kind: 'lines', list: this.breakable(node, element) ? this.naturalLines(node, y, box, item, strips) : [] };
                        return parts.list.length > 1 ? parts : null;
                    };
                }
                flow.push(item);
            }
            return flow;
        }
        // Blocks with their own layout (side-by-side columns, scrolling code) cannot continue on another page.
        breakable(node, element) {
            if (node.kind === 'atom') return false;
            if (!element) return true;
            const style = getComputedStyle(element);
            return !/grid|flex|inline|table/.test(style.display) && style.overflowY === 'visible' && style.float === 'none' && style.columnCount === 'auto';
        }
        // The lines of a block as the browser laid them out, from top to bottom.
        lines(node, y) {
            const { view, model } = this.editor, lines = [];
            for (const leaf of model.allLeaves(node.id)) {
                const element = view.elements.get(leaf.id);
                const boxes = leaf.kind === 'atom' ? [element.getBoundingClientRect()] : [...rangeOf(view.lineNodes(leaf.id)).getClientRects()].filter(box => box.height > 0);
                const parsed = element ? parseFloat(getComputedStyle(element).lineHeight) : parseFloat(getComputedStyle(view.lineNodes(leaf.id)[0]?.parentElement || document.body).lineHeight);
                const own = [];
                for (const box of boxes.map(item => ({ top: y(item.top), bottom: y(item.bottom) })).sort((a, b) => a.top - b.top)) {
                    const last = own[own.length - 1];
                    if (last && box.top < last.bottom - Math.min(last.bottom - last.top, box.bottom - box.top) * 0.4) { last.top = Math.min(last.top, box.top); last.bottom = Math.max(last.bottom, box.bottom); }
                    else own.push({ ...box, group: leaf.id });
                }
                own.forEach(line => { line.pitch = Math.max(parsed || 0, leaf.kind === 'atom' ? line.bottom - line.top : 0) || line.bottom - line.top; });
                lines.push(...own);
            }
            return lines;
        }
        naturalLines(node, y, box, item, strips) {
            let shift = box.top - item.top;
            const lines = this.lines(node, y);
            return lines.map((line, index) => {
                const last = lines[index - 1], gap = strips.find(strip => strip.end <= line.top + 2 && (last ? last.top < strip.start : strip.start < line.bottom && strip.end > box.top));
                if (gap) {
                    const middle = value => (value.top + value.bottom) / 2, natural = last ? middle(last) + (last.pitch + line.pitch) / 2 : box.top + line.pitch / 2, space = middle(line) - natural, height = gap.end - gap.start;
                    shift += Math.abs(space - height) < 4 ? height : Math.max(0, space);
                }
                return { top: line.top - shift, bottom: line.bottom - shift, group: line.group };
            });
        }
        rows(table, id, top, scale) {
            const { view, model } = this.editor, grid = O.tables.read(model, id), list = [];
            const frame = table.getBoundingClientRect();
            const added = [...table.querySelectorAll(TABLE_GAPS)].map(row => row.getBoundingClientRect());
            const head = model.get(id).children.map(child => model.get(child)).find(node => node.tag === 'thead');
            grid.rows.forEach((row, index) => {
                const box = view.elements.get(row.id).getBoundingClientRect(), shift = added.reduce((total, extra) => total + (extra.top < box.top ? extra.height : 0), 0);
                const joined = index > 0 && (grid.grid[index].some((cell, column) => cell && cell === grid.grid[index - 1][column]) || (head && head.children.includes(grid.rows[index - 1].id)));
                list.push({ top: top + (box.top - frame.top - shift) / scale, bottom: top + (box.bottom - frame.top - shift) / scale, group: id, joined, row: row.id });
            });
            const header = head ? view.elements.get(head.id).getBoundingClientRect().height / scale : 0;
            return { kind: 'rows', list, header: header < dimensions(this.settings).contentHeight / 3 ? header : 0 };
        }

        /* ------------------------------------------------------------ drawing */
        place(breaks, flow, page, margins) {
            const gaps = [], sheets = [];
            let shift = 0, start = 0;
            for (const point of breaks) {
                const at = point.y + shift, end = start + point.height, next = end + margins.bottom + GAP + margins.top;
                sheets.push({ top: start, height: point.height });
                const row = point.kind === 'rows' ? flow[point.item].parts().list[point.part].row : null;
                gaps.push({ start: at, end: next, kind: point.kind === 'rows' ? 'rows' : 'strip', row, table: row ? flow[point.item].id : null, header: point.header || 0 });
                start = next;
                shift = next + (point.header || 0) - point.y;
            }
            const last = flow[flow.length - 1], bottom = last ? last.bottom + shift : 0;
            sheets.push({ top: start, height: Math.max(page.contentHeight, bottom - start > page.contentHeight + 2 ? bottom - start : 0) });
            return { gaps, sheets, count: sheets.length, key: gaps.map(gap => Math.round(gap.start) + ':' + Math.round(gap.end) + ':' + (gap.row || '')).join(',') + '#' + sheets.map(sheet => Math.round(sheet.height)).join(',') };
        }
        draw(host, { gaps, sheets }, page, margins, firstNumber) {
            const { view } = this.editor;
            view.quietly(() => {
                let strips = host.querySelector(':scope > .omni-page-strips'), layer = host.querySelector(':scope > .omni-page-layer');
                if (!strips) {
                    strips = decoration('omni-page-strips'); layer = decoration('omni-page-layer');
                    layer.attachShadow({ mode: 'open' });
                    host.prepend(layer, strips);
                }
                const pieces = [];
                let from = 0;
                for (const gap of gaps) if (gap.kind === 'strip') { pieces.push([0, gap.start - from], [1, gap.end - gap.start]); from = gap.end; }
                while (strips.children.length > pieces.length) strips.lastChild.remove();
                pieces.forEach(([wide, height], index) => {
                    const piece = strips.children[index] || strips.appendChild(document.createElement('div'));
                    const css = 'float:left;clear:both;width:' + (wide ? '100%' : '0') + ';height:' + Math.max(0, height).toFixed(2) + 'px';
                    if (piece.getAttribute('style') !== css) piece.setAttribute('style', css);
                });
                host.querySelectorAll(TABLE_GAPS).forEach(node => node.remove());
                for (const gap of gaps) if (gap.kind === 'rows') this.tableGap(gap, view);
                const total = sheets.reduce((_, sheet) => sheet.top + sheet.height, 0) + margins.top + margins.bottom;
                host.style.setProperty('--omni-page-total', total + 'px');
                this.sheets(layer.shadowRoot, sheets, page, margins, firstNumber);
            });
        }
        tableGap(gap, view) {
            const row = view.elements.get(gap.row), table = view.elements.get(gap.table);
            if (!row || !table) return;
            const holder = document.createElement('tbody');
            holder.setAttribute('data-omni-decoration', ''); holder.setAttribute('contenteditable', 'false'); holder.setAttribute('aria-hidden', 'true');
            const strip = holder.insertRow(), cell = strip.insertCell();
            cell.colSpan = 1000;
            cell.setAttribute('style', 'padding:0;border:0;height:' + (gap.end - gap.start) + 'px');
            const head = gap.header && table.tHead;
            if (head) for (const line of head.rows) { const copy = line.cloneNode(true); copy.querySelectorAll('[id]').forEach(node => node.removeAttribute('id')); copy.querySelectorAll('[contenteditable]').forEach(node => node.removeAttribute('contenteditable')); holder.append(copy); }
            // The strip has to be a direct child of the table, so the body it sits in is drawn as two parts.
            const body = row.parentElement;
            if (body === table) { table.insertBefore(holder, row); return; }
            if (body.firstElementChild === row) { table.insertBefore(holder, body); return; }
            const inside = document.createElement('tr');
            inside.setAttribute('data-omni-decoration', ''); inside.setAttribute('contenteditable', 'false'); inside.setAttribute('aria-hidden', 'true');
            const space = inside.insertCell(); space.colSpan = 1000;
            space.setAttribute('style', 'padding:0;border:0;height:' + (gap.end - gap.start) + 'px');
            body.insertBefore(inside, row);
            if (head) for (const line of [...holder.rows].slice(1)) { line.setAttribute('data-omni-decoration', ''); line.setAttribute('contenteditable', 'false'); line.setAttribute('aria-hidden', 'true'); body.insertBefore(line, row); }
        }
        sheets(shadow, sheets, page, margins, firstNumber) {
            const total = sheets.length;
            if (!shadow.querySelector('style')) {
                const style = document.createElement('style');
                style.textContent = '.sheet{position:absolute;left:0;right:0;border-radius:16px;background:var(--omni-sheet-color,#fff);box-shadow:0 2px 14px rgba(20,8,48,.18)}'
                    + '.part{position:absolute;left:var(--omni-page-margin-left);right:var(--omni-page-margin-right);overflow:hidden;opacity:.72;font-size:inherit;line-height:1.4}.part *{max-width:100%}'
                    + '.number{position:absolute;inset-inline:0;bottom:10px;text-align:center;font-size:18px;line-height:1.3;opacity:.72}';
                shadow.append(style);
            }
            while (shadow.querySelectorAll('.sheet').length > total) shadow.lastElementChild.remove();
            sheets.forEach((sheet, index) => {
                const all = shadow.querySelectorAll('.sheet');
                const element = all[index] || shadow.appendChild(Object.assign(document.createElement('div'), { className: 'sheet' }));
                element.style.top = sheet.top + 'px';
                element.style.height = sheet.height + margins.top + margins.bottom + 'px';
                const parts = [['top', this.header, margins.top], ['bottom', this.footer, margins.bottom]].filter(([, html]) => html).map(([side, html, height]) => {
                    const part = document.createElement('div');
                    part.className = 'part'; part.innerHTML = html;
                    part.style[side] = Math.min(24, height / 4) + 'px'; part.style.maxHeight = Math.max(0, height * 0.7) + 'px';
                    return part;
                });
                if (this.settings.pageNumbers && margins.bottom >= 36) parts.push(Object.assign(document.createElement('div'), { className: 'number', textContent: String(firstNumber + index) }));
                element.replaceChildren(...parts);
            });
        }
        destroy() { root.cancelAnimationFrame(this.frame); this.resize.disconnect(); }
    }
    function decoration(name) {
        const element = document.createElement('div');
        element.className = name;
        element.setAttribute('data-omni-decoration', ''); element.setAttribute('contenteditable', 'false'); element.setAttribute('aria-hidden', 'true');
        return element;
    }
    function rangeOf(nodes) {
        const range = document.createRange();
        if (nodes.length) { range.setStartBefore(nodes[0]); range.setEndAfter(nodes[nodes.length - 1]); }
        return range;
    }
    function rules(node) {
        if (node.kind === 'atom') return { breakAfter: node.tag === 'page-break' };
        const styles = S.parseStyle(node.attrs.style), value = (name, legacy) => styles.get(name) || styles.get(legacy) || '';
        return {
            keepNext: S.HEADINGS.has(node.tag) || /avoid/.test(value('break-after', 'page-break-after')), keepLines: S.HEADINGS.has(node.tag) || /avoid/.test(value('break-inside', 'page-break-inside')),
            breakBefore: /page|always/.test(value('break-before', 'page-break-before')), breakAfter: /page|always/.test(value('break-after', 'page-break-after'))
        };
    }

    O.LayoutEngine = LayoutEngine;
    O.pageSizes = SIZES;
    O.pageDimensions = dimensions;
    O.cleanPageSettings = cleanSettings;
})(typeof globalThis !== 'undefined' ? globalThis : self);
