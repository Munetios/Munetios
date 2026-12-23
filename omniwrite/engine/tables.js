/*
 * OmniWrite Editor Engine: tables (no DOM).
 * Works on a grid that accounts for merged cells, so rows stay complete after every operation.
 */
(function (root) {
    'use strict';
    const O = root.OmniEngine = root.OmniEngine || {};
    const S = O.schema;
    const span = (node, name) => Math.max(1, parseInt(node.attrs[name], 10) || 1);
    const withSpan = (attrs, name, value) => { const next = { ...attrs }; if (value > 1) next[name] = String(value); else delete next[name]; return next; };
    const withoutId = attrs => { const { id, colspan, rowspan, ...rest } = attrs || {}; return rest; };

    const rowsOf = (model, tableId) => model.get(tableId).children.flatMap(id => {
        const node = model.get(id);
        return node.tag === 'tr' ? [node] : ['thead', 'tbody', 'tfoot'].includes(node.tag) ? node.children.map(child => model.get(child)).filter(row => row.tag === 'tr') : [];
    });
    // grid[row][column] = { id, row, column, rowspan, colspan } of the cell covering that place.
    function read(model, tableId) {
        const rows = rowsOf(model, tableId), grid = rows.map(() => []), cells = new Map();
        rows.forEach((row, rowIndex) => {
            let column = 0;
            for (const id of row.children) {
                const node = model.get(id);
                while (grid[rowIndex][column]) column += 1;
                const cell = { id, row: rowIndex, column, rowspan: Math.min(span(node, 'rowspan'), rows.length - rowIndex), colspan: span(node, 'colspan') };
                cells.set(id, cell);
                for (let y = 0; y < cell.rowspan; y += 1) for (let x = 0; x < cell.colspan; x += 1) grid[rowIndex + y][column + x] = cell;
                column += cell.colspan;
            }
        });
        return { rows, grid, cells, width: Math.max(0, ...grid.map(row => row.length)), height: rows.length };
    }
    const tableOf = (model, id) => model.closest(id, node => node.tag === 'table');
    const cellOf = (model, id) => model.closest(id, node => S.CELL_TAGS.has(node.tag));
    // Cells inside the rectangle between two cells, grown until no merged cell is cut.
    function rectangle(table, firstId, lastId) {
        const first = table.cells.get(firstId), last = table.cells.get(lastId);
        const box = {
            top: Math.min(first.row, last.row), left: Math.min(first.column, last.column),
            bottom: Math.max(first.row + first.rowspan, last.row + last.rowspan), right: Math.max(first.column + first.colspan, last.column + last.colspan)
        };
        for (let grown = true; grown;) {
            grown = false;
            for (const cell of table.cells.values()) {
                if (cell.row >= box.bottom || cell.row + cell.rowspan <= box.top || cell.column >= box.right || cell.column + cell.colspan <= box.left) continue;
                const next = { top: Math.min(box.top, cell.row), left: Math.min(box.left, cell.column), bottom: Math.max(box.bottom, cell.row + cell.rowspan), right: Math.max(box.right, cell.column + cell.colspan) };
                if (Object.keys(box).some(key => box[key] !== next[key])) { Object.assign(box, next); grown = true; }
            }
        }
        const ids = [...table.cells.values()].filter(cell => cell.row >= box.top && cell.row < box.bottom && cell.column >= box.left && cell.column < box.right).map(cell => cell.id);
        return { ...box, ids };
    }

    const CELL_STYLE = 'border: 1px solid #ffe066; padding: 8px; text-align: left;';
    const HEADER_STYLE = CELL_STYLE + ' font-weight: 400;';
    const TABLE_STYLE = 'width: 100%; border-collapse: collapse; margin: 12px 0; background: rgba(255,255,255,0.04); border-radius: 8px;';
    function create(rows, columns, { header = true, headerText = () => '', data } = {}) {
        const row = index => S.boxNode('tr', Array.from({ length: columns }, (_, column) => {
            const heading = header && index === 0, text = data ? data[index]?.[column] || '' : heading ? headerText(column + 1) : '';
            return S.textNode(heading ? 'th' : 'td', text ? [{ t: text, m: [] }] : [], { style: heading ? HEADER_STYLE : CELL_STYLE });
        }));
        const all = Array.from({ length: rows }, (_, index) => row(index));
        const body = all.slice(header ? 1 : 0);
        return S.boxNode('table', [...(header ? [S.boxNode('thead', all.slice(0, 1))] : []), ...(body.length ? [S.boxNode('tbody', body)] : [])], { style: TABLE_STYLE });
    }
    // Where a new table goes: beside a list, quote, or table that holds the cursor, never inside it. Columns keep it.
    const COLUMN_CELL = 'omni-two-column-cell';
    const isColumnCell = node => !!node && node.tag === 'div' && String(node.attrs?.class || '').split(/\s+/).includes(COLUMN_CELL);
    const WHOLE = new Set(['table', 'ul', 'ol', 'dl', 'blockquote', 'figure', 'details', 'pre']);
    function outerBlock(model, id) {
        let outer = null;
        for (let node = model.get(id); node && node.kind !== 'section' && !isColumnCell(node); node = model.parent(node.id)) {
            if (WHOLE.has(node.tag) || String(node.attrs?.class || '').split(/\s+/).includes('callout-block')) outer = node;
        }
        return outer;
    }
    // Moves a block next to another one. The place it leaves never ends up without a line to type on.
    function moveBlock(tr, id, targetId, after) {
        const { model } = tr;
        if (!model.has(id) || !model.has(targetId) || id === targetId || model.contains(id, targetId)) return false;
        const siblings = model.parent(id).children, at = siblings.indexOf(id);
        if (siblings[at + (after ? -1 : 1)] === targetId) return false;
        const tree = model.tree(id);
        if (siblings.length === 1) tr.replace(id, [S.textNode('p', [])]); else tr.remove(id);
        if (after) tr.insertAfter(targetId, [tree]); else tr.insertBefore(targetId, [tree]);
        const siblingsNow = model.parent(id).children;
        if (siblingsNow[siblingsNow.length - 1] === id) tr.insertAfter(id, [S.textNode('p', [])]);
        return true;
    }
    // The cells that share a color: a whole table column, or one side-by-side column.
    function columnCells(model, id) {
        const holder = model.closest(id, node => S.CELL_TAGS.has(node.tag) || isColumnCell(node));
        if (!holder) return [];
        if (isColumnCell(holder)) return [holder.id];
        const table = read(model, tableOf(model, holder.id).id), own = table.cells.get(holder.id);
        return [...table.cells.values()].filter(cell => cell.column >= own.column && cell.column + cell.colspan <= own.column + own.colspan).map(cell => cell.id);
    }
    // The border of a column (or of one side-by-side column). In a table the edge next to it is drawn by both columns, so the
    // facing edge of the columns beside it changes too. An empty color goes back to the border the cells had.
    const EDGES = ['border-top-color', 'border-right-color', 'border-bottom-color', 'border-left-color'];
    function setBorderColor(tr, id, color, draw = false) {
        const { model } = tr, ids = columnCells(model, id);
        if (!ids.length) return false;
        for (const cellId of ids) {
            const { attrs } = model.get(cellId), changes = { 'border-color': color };
            for (const edge of EDGES) changes[edge] = null;
            if (color && draw) Object.assign(changes, { 'border-style': 'solid', 'border-width': '1px' });
            else if (!color && S.styleOf(attrs, 'border-color') && S.styleOf(attrs, 'border-style') === 'solid' && S.styleOf(attrs, 'border-width') === '1px') Object.assign(changes, { 'border-style': null, 'border-width': null });
            setCellStyle(tr, [cellId], changes);
        }
        if (isColumnCell(model.get(ids[0]))) return true;
        const tableId = tableOf(model, ids[0]).id, cells = [...read(model, tableId).cells.values()], own = cells.filter(cell => ids.includes(cell.id));
        const left = Math.min(...own.map(cell => cell.column)), right = Math.max(...own.map(cell => cell.column + cell.colspan));
        const rtl = model.get(tableId).attrs?.dir === 'rtl';
        for (const cell of cells) {
            if (cell.column + cell.colspan === left) setCellStyle(tr, [cell.id], { [rtl ? 'border-left-color' : 'border-right-color']: color });
            else if (cell.column === right) setCellStyle(tr, [cell.id], { [rtl ? 'border-right-color' : 'border-left-color']: color });
        }
        return true;
    }
    const blankLike = node => S.textNode(node.tag, [], withoutId(S.withStyle(node.attrs, { width: null })));

    function insertRow(tr, tableId, index, sourceRow) {
        const { model } = tr, table = read(model, tableId);
        const source = Math.max(0, Math.min(table.height - 1, sourceRow ?? index));
        const cells = [];
        for (let column = 0; column < table.width; column += 1) {
            const above = index > 0 ? table.grid[index - 1][column] : null, below = index < table.height ? table.grid[index][column] : null;
            if (above && above === below) {
                // A merged cell runs through the new row: make it taller instead of adding a cell.
                if (above.column === column) tr.set(above.id, { attrs: withSpan(model.get(above.id).attrs, 'rowspan', above.rowspan + 1) });
                continue;
            }
            const like = table.grid[source][column];
            const cell = like ? blankLike(model.get(like.id)) : S.textNode('td', [], { style: CELL_STYLE });
            cells.push(index > 0 && cell.tag === 'th' && model.parent(table.rows[source].id).tag === 'thead' ? { ...cell, tag: 'td' } : cell);
        }
        const row = S.boxNode('tr', cells, withoutId(table.rows[source].attrs));
        const neighbor = table.rows[Math.min(index, table.height - 1)];
        const holder = model.parent(table.rows[source].id);
        if (holder.tag === 'thead' && index > 0) {
            const next = table.rows[index];
            if (next && model.parentId(next.id) !== holder.id) tr.insertBefore(next.id, [row]);
            else tr.insertAfter(holder.id, [S.boxNode('tbody', [row])]);
        } else if (index < table.height && model.parentId(neighbor.id) === holder.id) tr.insertBefore(neighbor.id, [row]);
        else tr.insertAfter(table.rows[source].id, [row]);
        return row.children[0]?.id;
    }
    function deleteRows(tr, tableId, top, bottom) {
        const { model } = tr, table = read(model, tableId);
        if (top <= 0 && bottom >= table.height) return deleteTable(tr, tableId);
        for (const cell of table.cells.values()) {
            const end = cell.row + cell.rowspan;
            if (cell.row >= top && cell.row < bottom && end > bottom) {
                // The cell starts in a deleted row but reaches below it: move what is left down.
                const node = model.tree(cell.id), row = table.rows[bottom];
                const next = table.grid[bottom].slice(cell.column + cell.colspan).find(other => other && other.row === bottom);
                const moved = { ...node, attrs: withSpan(node.attrs, 'rowspan', end - bottom) };
                tr.remove(cell.id);
                if (next) tr.insertBefore(next.id, [moved]); else tr.splice(row.id, model.get(row.id).children.length, 0, [moved]);
            } else if (cell.row < top && end > top) {
                tr.set(cell.id, { attrs: withSpan(model.get(cell.id).attrs, 'rowspan', cell.rowspan - (Math.min(end, bottom) - top)) });
            }
        }
        for (const row of table.rows.slice(top, bottom)) {
            const holder = model.parent(row.id);
            tr.remove(row.id);
            if (holder.tag !== 'table' && !tr.get(holder.id).children.length) tr.remove(holder.id);
        }
        return true;
    }
    const columnElements = (model, tableId) => model.get(tableId).children.map(id => model.get(id)).filter(node => node.tag === 'colgroup');
    function insertColumn(tr, tableId, index, sourceColumn) {
        const { model } = tr, table = read(model, tableId), done = new Set();
        const source = Math.max(0, Math.min(table.width - 1, sourceColumn ?? index));
        let first;
        for (let row = 0; row < table.height; row += 1) {
            const left = index > 0 ? table.grid[row][index - 1] : null, right = table.grid[row][index];
            if (left && left === right) {
                if (!done.has(left.id)) { done.add(left.id); tr.set(left.id, { attrs: withSpan(model.get(left.id).attrs, 'colspan', left.colspan + 1) }); }
                continue;
            }
            const like = table.grid[row][source];
            const cell = like ? blankLike(model.get(like.id)) : S.textNode('td', [], { style: CELL_STYLE });
            const next = table.grid[row].slice(index).find(other => other && other.row === row);
            if (next) tr.insertBefore(next.id, [cell]); else tr.splice(table.rows[row].id, model.get(table.rows[row].id).children.length, 0, [cell]);
            first = first || cell.id;
        }
        for (const group of columnElements(model, tableId)) {
            const at = Math.min(index, group.children.length);
            tr.splice(group.id, at, 0, [S.atomNode('col', '<col>')]);
        }
        return first;
    }
    function deleteColumns(tr, tableId, left, right) {
        const { model } = tr, table = read(model, tableId);
        if (left <= 0 && right >= table.width) return deleteTable(tr, tableId);
        for (const cell of table.cells.values()) {
            const overlap = Math.min(cell.column + cell.colspan, right) - Math.max(cell.column, left);
            if (overlap <= 0) continue;
            if (overlap === cell.colspan) tr.remove(cell.id);
            else tr.set(cell.id, { attrs: withSpan(model.get(cell.id).attrs, 'colspan', cell.colspan - overlap) });
        }
        for (const group of columnElements(model, tableId)) if (group.children.length > left) tr.splice(group.id, left, Math.min(right, group.children.length) - left);
        for (const row of table.rows) if (tr.get(row.id) && !tr.get(row.id).children.length) dropEmptyRow(tr, tableId, row.id);
        return true;
    }
    // A row whose places are all covered by merged cells above has no cells of its own; remove it and shorten those cells.
    function dropEmptyRow(tr, tableId, rowId) {
        const { model } = tr, table = read(model, tableId), index = table.rows.findIndex(row => row.id === rowId);
        for (const cell of new Set(table.grid[index])) if (cell && cell.row < index) tr.set(cell.id, { attrs: withSpan(model.get(cell.id).attrs, 'rowspan', cell.rowspan - 1) });
        const holder = model.parent(rowId);
        tr.remove(rowId);
        if (holder.tag !== 'table' && !tr.get(holder.id).children.length) tr.remove(holder.id);
    }
    function deleteTable(tr, tableId) {
        const parentId = tr.model.parentId(tableId), line = S.textNode('p', []);
        tr.replace(tableId, [line]);
        O.editing.prune(tr, parentId);
        return line.id;
    }
    function merge(tr, tableId, ids) {
        const { model } = tr, table = read(model, tableId);
        if (ids.length < 2) return null;
        const box = rectangle(table, ids[0], ids[ids.length - 1]);
        const [keepId, ...others] = box.ids;
        const lines = id => { const node = model.tree(id); return node.kind === 'text' ? (S.contentSize(node.content) ? [S.textNode('div', node.content)] : []) : node.children.map(child => (child.kind === 'text' && !child.tag ? { ...child, tag: 'div' } : child)); };
        const content = box.ids.flatMap(lines), keep = model.get(keepId);
        const attrs = withSpan(withSpan(keep.attrs, 'colspan', box.right - box.left), 'rowspan', box.bottom - box.top);
        others.forEach(id => tr.remove(id));
        const single = content.length === 1 && content[0].kind === 'text';
        tr.replace(keepId, [single || !content.length
            ? { id: keepId, kind: 'text', tag: keep.tag, attrs, content: content[0]?.content || [] }
            : { id: keepId, kind: 'box', tag: keep.tag, attrs, children: content.map(S.cloneTree) }]);
        for (const row of table.rows.slice(box.top, box.bottom)) if (tr.get(row.id) && !tr.get(row.id).children.length) dropEmptyRow(tr, tableId, row.id);
        return keepId;
    }
    function split(tr, tableId, cellId) {
        const { model } = tr, table = read(model, tableId), cell = table.cells.get(cellId);
        if (!cell || (cell.rowspan === 1 && cell.colspan === 1)) return false;
        const node = model.get(cellId);
        tr.set(cellId, { attrs: withSpan(withSpan(node.attrs, 'colspan', 1), 'rowspan', 1) });
        for (let y = 0; y < cell.rowspan; y += 1) {
            const count = y ? cell.colspan : cell.colspan - 1;
            if (!count) continue;
            const added = Array.from({ length: count }, () => blankLike(node));
            if (!y) { tr.insertAfter(cellId, added); continue; }
            const next = table.grid[cell.row + y].slice(cell.column + cell.colspan).find(other => other && other.row === cell.row + y);
            const row = table.rows[cell.row + y];
            if (next) tr.insertBefore(next.id, added); else tr.splice(row.id, model.get(row.id).children.length, 0, added);
        }
        return true;
    }
    function setCellStyle(tr, ids, changes) {
        for (const id of ids) tr.set(id, { attrs: S.withStyle(tr.get(id).attrs, changes) });
    }
    function setColumnWidth(tr, tableId, column, width) {
        const table = read(tr.model, tableId);
        for (const cell of table.cells.values()) if (cell.column === column && cell.colspan === 1) setCellStyle(tr, [cell.id], { width: width + 'px' });
    }
    function setRowHeight(tr, tableId, row, height) {
        const node = read(tr.model, tableId).rows[row];
        if (node) tr.set(node.id, { attrs: S.withStyle(node.attrs, { height: height + 'px' }) });
    }
    // Tab order; null past the last cell.
    function neighbor(model, cellId, backward) {
        const table = tableOf(model, cellId), cells = [...read(model, table.id).cells.keys()], index = cells.indexOf(cellId) + (backward ? -1 : 1);
        return cells[index] || null;
    }
    // Fills short rows, trims spans that run past the last row, and removes empty rows.
    function repair(tr, tableId) {
        const { model } = tr;
        if (!tr.get(tableId)) return;
        for (const row of rowsOf(model, tableId)) if (!row.children.length) dropEmptyRow(tr, tableId, row.id);
        const table = read(model, tableId);
        if (!table.height) { deleteTable(tr, tableId); return; }
        for (const cell of table.cells.values()) if (span(model.get(cell.id), 'rowspan') !== cell.rowspan) tr.set(cell.id, { attrs: withSpan(model.get(cell.id).attrs, 'rowspan', cell.rowspan) });
        table.grid.forEach((row, index) => {
            const missing = table.width - row.length;
            if (missing <= 0) return;
            const node = model.get(table.rows[index].id), like = model.get(node.children[node.children.length - 1]);
            tr.splice(node.id, node.children.length, 0, Array.from({ length: missing }, () => blankLike(like)));
        });
    }
    // Writes a pasted grid of cells over existing ones, starting at a cell, and grows the table when it does not fit.
    function pasteGrid(tr, cellId, source) {
        const { model } = tr, tableId = tableOf(model, cellId).id;
        let table = read(model, tableId);
        const start = table.cells.get(cellId), columns = Math.max(...source.map(row => row.length));
        while (read(model, tableId).height < start.row + source.length) insertRow(tr, tableId, read(model, tableId).height);
        while (read(model, tableId).width < start.column + columns) insertColumn(tr, tableId, read(model, tableId).width);
        table = read(model, tableId);
        const written = new Set();
        source.forEach((row, y) => row.forEach((content, x) => {
            const cell = table.grid[start.row + y][start.column + x];
            if (!cell || written.has(cell.id)) return;
            written.add(cell.id);
            const node = model.get(cell.id);
            tr.replace(cell.id, [{ id: cell.id, kind: 'text', tag: node.tag, attrs: node.attrs, content: S.normalizeContent(content) }]);
        }));
        return cellId;
    }
    // Cell contents of a table tree as inline content, for pasting into another table.
    function contentGrid(tree) {
        const model = new O.DocumentModel(S.documentNode([S.sectionNode([S.cloneTree(tree)])]));
        const table = read(model, model.edgeLeaf(model.rootId) && tableOf(model, model.edgeLeaf(model.rootId).id).id);
        return table.grid.map((row, y) => row.map((cell, x) => (cell.row === y && cell.column === x
            ? model.allLeaves(cell.id).filter(leaf => leaf.kind === 'text').flatMap((leaf, index) => [...(index ? [S.lineBreak()] : []), ...leaf.content]) : [])));
    }

    O.tables = { outerBlock, moveBlock, columnCells, isColumnCell, read, tableOf, cellOf, rectangle, create, insertRow, deleteRows, insertColumn, deleteColumns, deleteTable, merge, split, setCellStyle, setBorderColor, setColumnWidth, setRowHeight, neighbor, repair, pasteGrid, contentGrid };
    if (typeof module === 'object' && module.exports) module.exports = O;
})(typeof globalThis !== 'undefined' ? globalThis : self);
