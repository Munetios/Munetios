/*
 * OmniWrite Editor Engine: structural editing (no DOM).
 * Every function takes a Transaction and changes the model through it; positions are { id, offset } in a leaf block.
 */
(function (root) {
    'use strict';
    const O = root.OmniEngine = root.OmniEngine || {};
    const S = O.schema;
    const at = (id, offset = 0) => ({ id, offset });
    const caret = position => ({ anchor: position, head: position });
    const withoutId = attrs => { const { id, ...rest } = attrs || {}; return rest; };
    const LINE_STYLES = ['text-align', 'line-height', 'text-indent', 'margin-left', 'margin-right', 'margin-top', 'margin-bottom'];
    // Paragraph settings that carry over when a line changes its type.
    function lineAttrs(attrs) {
        const styles = S.parseStyle(attrs?.style), kept = new Map(LINE_STYLES.filter(name => styles.has(name)).map(name => [name, styles.get(name)]));
        const next = {};
        if (attrs?.dir) next.dir = attrs.dir;
        if (attrs?.lang) next.lang = attrs.lang;
        if (kept.size) next.style = S.stringifyStyle(kept);
        return next;
    }

    function ordered(model, selection) {
        const { anchor, head } = selection;
        return model.comparePositions(anchor, head) <= 0 ? { from: anchor, to: head } : { from: head, to: anchor };
    }
    const collapsed = selection => selection.anchor.id === selection.head.id && selection.anchor.offset === selection.head.offset;
    const isolatingRoot = (model, id) => model.closest(id, node => node.kind === 'section' || S.ISOLATING.has(node.tag)).id;
    const listItem = (model, id) => model.closest(id, node => node.tag === 'li');
    const isList = node => node?.tag === 'ul' || node?.tag === 'ol' || node?.tag === 'menu';
    const emptyLine = (tag = 'p', attrs = {}, em) => S.textNode(tag, [], attrs, em);

    /* ------------------------------------------------------------ keeping the structure valid */
    // Removes containers that lost their content and gives an empty section a line to type in.
    function prune(tr, id) {
        for (let current = id; current;) {
            const node = tr.get(current);
            if (!node) return;
            if (node.kind === 'section') { if (!node.children.length) tr.splice(node.id, 0, 0, [emptyLine()]); return; }
            if (node.kind === 'doc' || node.children?.length) return;
            const parentId = tr.model.parentId(current);
            if (S.CELL_TAGS.has(node.tag) || node.tag === 'caption') { tr.splice(node.id, 0, 0, [emptyLine('')]); return; }
            tr.remove(current);
            current = parentId;
        }
    }
    // A text block that has to hold several blocks (a quote, a cell, a styled box) becomes a container of lines.
    function toBox(tr, id, lineTag = 'div') {
        const node = tr.get(id);
        if (node.kind !== 'text') return tr.model.edgeLeaf(id).id;
        const line = { ...S.textNode(lineTag, node.content, {}, node.em) };
        tr.replace(id, [{ id, kind: 'box', tag: node.tag, attrs: node.attrs, children: [line] }]);
        return line.id;
    }
    // Two equal lists that end up next to each other become one.
    function joinLists(tr, id) {
        const node = tr.get(id);
        if (!isList(node)) return;
        const parent = tr.model.parent(id), index = tr.model.index(id), next = tr.get(parent.children[index + 1]), previous = tr.get(parent.children[index - 1]);
        const same = other => other && other.tag === node.tag && S.sameAttrs(other.attrs, node.attrs);
        if (same(next)) {
            const items = next.children.map(child => tr.model.tree(child));
            tr.remove(next.id);
            tr.splice(id, tr.get(id).children.length, 0, items);
        }
        if (same(previous)) {
            const items = tr.get(id).children.map(child => tr.model.tree(child));
            tr.remove(id);
            tr.splice(previous.id, previous.children.length, 0, items);
        }
    }

    /* ------------------------------------------------------------ text */
    function replaceInline(tr, id, from, to, items) {
        const node = tr.get(id);
        let content = S.spliceContent(node.content, from, to, items);
        if (node.tag !== 'pre') {
            // Runs of spaces inside inserted text, then the two places where it meets the rest of the line.
            const end = from + S.contentSize(items), text = S.contentText(items);
            for (let index = text.indexOf('  '); index >= 0; index = text.indexOf('  ', index + 1)) content = S.balanceSpaces(content, from + index + 2);
            content = S.balanceSpaces(S.balanceSpaces(content, from), end);
        }
        // An emptied line remembers how its text looked.
        const em = content.length ? undefined : (node.content.length ? S.marksAt(node, Math.min(from + 1, S.contentSize(node.content))) : node.em)?.filter(mark => mark.tag !== 'a' && !mark.k);
        tr.set(id, { content, em });
        return at(id, from + S.contentSize(items));
    }
    // Finds a text line for a position on a block object, creating one beside it when needed.
    function textPosition(tr, position) {
        const node = tr.get(position.id);
        if (node.kind === 'text') return position;
        const line = emptyLine();
        if (position.offset) tr.insertAfter(node.id, [line]); else tr.insertBefore(node.id, [line]);
        return at(line.id);
    }
    function insertText(tr, position, text, marks) {
        const target = textPosition(tr, position), node = tr.get(target.id);
        const used = marks || S.marksAt(node, target.offset);
        const lines = String(text).replace(/\r\n?/g, '\n').split('\n');
        const inPre = node.tag === 'pre' || /pre/.test(S.styleOf(node.attrs, 'white-space') || '');
        const items = inPre ? [{ t: lines.join('\n'), m: used }] : lines.flatMap((line, index) => [...(index ? [S.lineBreak(used)] : []), ...(line ? [{ t: line, m: used }] : [])]);
        return replaceInline(tr, target.id, target.offset, target.offset, items);
    }

    /* ------------------------------------------------------------ deleting */
    function deleteRange(tr, from, to) {
        const { model } = tr;
        if (model.comparePositions(from, to) >= 0) return from;
        const first = tr.get(from.id), last = tr.get(to.id);
        if (first.id === last.id) {
            if (first.kind === 'text') return replaceInline(tr, first.id, from.offset, to.offset, []);
            const line = emptyLine();
            tr.replace(first.id, [line]);
            return at(line.id);
        }
        const middle = model.leaves(first.id, last.id).slice(1, -1).map(leaf => leaf.id);
        if (first.kind === 'atom' && from.offset === 0) middle.unshift(first.id);
        if (last.kind === 'atom' && to.offset === 1) middle.push(last.id);
        const inside = new Set(middle);
        const covered = node => (model.isLeaf(node) ? inside.has(node.id) : node.children.length > 0 && node.children.every(child => covered(tr.get(child))));
        const sameTable = model.closest(first.id, node => node.tag === 'table');
        const tableId = sameTable && model.contains(sameTable.id, last.id) ? sameTable.id : null;
        const merge = first.kind === 'text' && last.kind === 'text' && isolatingRoot(model, first.id) === isolatingRoot(model, last.id);
        let result = first.kind === 'text' ? from : null;
        let tail = [];
        if (first.kind === 'text') replaceInline(tr, first.id, from.offset, model.size(first.id), []);
        if (last.kind === 'text') { tail = S.convertBreaks(S.sliceContent(last.content, to.offset), last.tag, first.tag); replaceInline(tr, last.id, 0, to.offset, []); }

        const done = new Set();
        for (const id of middle) {
            if (!tr.get(id) || done.has(id)) continue;
            let target = id;
            while (true) {
                const parent = model.parent(target);
                if (!parent || parent.kind === 'section' || parent.id === tableId || !covered(parent)) break;
                target = parent.id;
            }
            // Part of a table is selected: empty its cells and keep the grid.
            const node = tr.get(target), grid = ['tr', 'tbody', 'thead', 'tfoot', 'td', 'th', 'caption', 'colgroup', 'col'].includes(node.tag);
            const cell = model.closest(id, item => S.CELL_TAGS.has(item.tag));
            if (grid && cell) {
                model.allLeaves(target).forEach(leaf => done.add(leaf.id));
                const cells = S.CELL_TAGS.has(node.tag) ? [node] : model.allLeaves(target).map(leaf => model.closest(leaf.id, item => S.CELL_TAGS.has(item.tag))).filter((item, index, list) => item && list.indexOf(item) === index);
                cells.forEach(item => clearCell(tr, item.id));
                continue;
            }
            model.allLeaves(target).forEach(leaf => done.add(leaf.id));
            const parentId = model.parentId(target);
            tr.remove(target);
            prune(tr, parentId);
        }
        if (merge && tr.get(last.id) && tr.get(first.id)) {
            replaceInline(tr, first.id, from.offset, from.offset, tail);
            removeLeaf(tr, last.id);
        }
        if (!result || !tr.get(result.id)) {
            if (last.kind === 'text' && tr.get(last.id)) result = at(last.id, 0);
            else { const leaf = model.edgeLeaf(model.rootId); result = at(leaf.id, 0); }
        }
        return result;
    }
    function clearCell(tr, id) {
        const node = tr.get(id);
        if (node.kind === 'text') { if (node.content.length) tr.set(id, { content: [] }); return; }
        tr.replace(id, [{ id, kind: 'text', tag: node.tag, attrs: node.attrs, content: [] }]);
    }
    function removeLeaf(tr, id) {
        const parentId = tr.model.parentId(id);
        tr.remove(id);
        prune(tr, parentId);
    }

    /* ------------------------------------------------------------ Enter */
    function splitBlock(tr, position) {
        const { model } = tr;
        let { id, offset } = position;
        let node = tr.get(id);
        if (node.kind === 'atom') {
            const line = emptyLine();
            if (offset) tr.insertAfter(id, [line]); else tr.insertBefore(id, [line]);
            return at(offset ? line.id : id, 0);
        }
        const empty = !node.content.length, atEnd = offset === S.contentSize(node.content);
        const item = listItem(model, id);
        const onlyBox = item && S.isCheckbox(node.content.find(entry => !S.isText(entry) || entry.t.trim())) && !S.contentText(node.content, '').trim();
        if (item && (empty || onlyBox) && isolatingRoot(model, id) === isolatingRoot(model, item.id) && model.edgeLeaf(item.id).id === id) return outdentItem(tr, item.id, id);
        if (node.tag === 'pre') {
            const text = S.contentText(node.content);
            if (atEnd && /\n$/.test(text)) {
                replaceInline(tr, id, offset - 1, offset, []);
                const line = emptyLine();
                tr.insertAfter(id, [line]);
                return at(line.id);
            }
            return insertText(tr, position, '\n');
        }
        const parent = model.parent(id);
        const leavable = parent.kind === 'box' && (parent.tag === 'blockquote' || (parent.tag === 'div' && parent.attrs.class && !/two-column/.test(parent.attrs.class)));
        if (empty && leavable && parent.children[parent.children.length - 1] === id && parent.children.length > 1) {
            tr.remove(id);
            const line = emptyLine('p', {}, node.em);
            tr.insertAfter(parent.id, [line]);
            return at(line.id);
        }
        // Quotes, cells, and styled boxes grow a second line instead of being cut in two.
        if (S.CELL_TAGS.has(node.tag) || ['blockquote', 'figcaption', 'caption', 'dd', 'dt', 'summary'].includes(node.tag) || (node.tag === 'div' && node.attrs.class)) {
            id = toBox(tr, id); node = tr.get(id);
        }
        const marks = S.marksAt(node, offset).filter(mark => mark.tag !== 'a' && !mark.k);
        const head = S.sliceContent(node.content, 0, offset), rest = S.balanceSpaces(S.sliceContent(node.content, offset), 0);
        if (node.tag === 'li' || (item && !node.tag)) {
            const checklist = S.isChecklistItem(node);
            const content = checklist && rest.length !== node.content.length ? [freshCheckbox(node), ...rest] : rest;
            const following = node.tag === 'li' ? [] : model.parent(id).children.slice(model.index(id) + 1).map(child => model.tree(child));
            const attrs = checklist ? S.withStyle(withoutId(item.attrs), { 'text-decoration': null, opacity: null }) : withoutId(item.attrs);
            const next = following.length ? S.boxNode('li', [S.textNode('', content, {}, marks), ...following], attrs) : S.textNode('li', content, attrs, marks);
            if (following.length) tr.splice(item.id, model.index(id) + 1, following.length);
            tr.set(id, { content: S.balanceSpaces(head, offset), em: marks });
            tr.insertAfter(item.id, [next]);
            return at(following.length ? next.children[0].id : next.id, checklist ? 1 : 0);
        }
        const heading = S.HEADINGS.has(node.tag);
        if (heading && offset === 0 && !empty) {
            tr.insertBefore(id, [emptyLine('p', lineAttrs(node.attrs))]);
            return at(id, 0);
        }
        const tag = heading && atEnd ? 'p' : node.tag || 'div';
        const next = S.textNode(tag, rest, heading && atEnd ? lineAttrs(node.attrs) : withoutId(node.attrs), heading && atEnd ? [] : marks);
        tr.set(id, { content: S.balanceSpaces(head, offset), em: marks });
        tr.insertAfter(id, [next]);
        return at(next.id);
    }
    const CHECKBOX = '<input type="checkbox" style="margin-right: 8px; cursor: pointer;">';
    const freshCheckbox = node => S.inlineAtom('input', (node?.content.find(S.isCheckbox)?.html || CHECKBOX).replace(/\s+checked(="[^"]*")?/i, ''));

    /* ------------------------------------------------------------ Backspace and Delete at a block edge */
    function joinBackward(tr, position) {
        const { model } = tr;
        const node = tr.get(position.id);
        if (node.kind === 'atom') return position.offset ? deleteRange(tr, at(node.id, 0), at(node.id, 1)) : stepBack(tr, node);
        const item = listItem(model, node.id);
        if (item && model.edgeLeaf(item.id).id === node.id) return outdentItem(tr, item.id, node.id);
        if (parseFloat(S.styleOf(node.attrs, 'margin-left') || S.styleOf(node.attrs, 'margin-right')) > 0 && indentBlocks(tr, [node.id], -1)) return position;
        return stepBack(tr, node);
    }
    function stepBack(tr, node) {
        const { model } = tr, previous = model.neighborLeaf(node.id, true);
        const here = at(node.id, 0);
        if (!previous || model.section(previous.id).id !== model.section(node.id).id) return here;
        if (isolatingRoot(model, previous.id) !== isolatingRoot(model, node.id)) return at(previous.id, model.size(previous.id));
        if (previous.kind === 'atom') { removeLeaf(tr, previous.id); return here; }
        if (node.kind === 'atom') {
            if (!previous.content.length) { removeLeaf(tr, previous.id); return here; }
            return at(previous.id, model.size(previous.id));
        }
        // Backspace after an empty line removes that line and leaves this one, with its formatting, alone.
        if (!previous.content.length && !listItem(model, previous.id)) { removeLeaf(tr, previous.id); return here; }
        return mergeInto(tr, previous.id, node.id);
    }
    function mergeInto(tr, targetId, sourceId) {
        const target = tr.get(targetId), source = tr.get(sourceId), offset = S.contentSize(target.content);
        const joined = S.normalizeContent([...target.content, ...S.convertBreaks(source.content, source.tag, target.tag)]);
        tr.set(targetId, { content: target.tag === 'pre' ? joined : S.balanceSpaces(joined, offset), em: target.em || source.em });
        removeLeaf(tr, sourceId);
        return at(targetId, offset);
    }
    function joinForward(tr, position) {
        const { model } = tr, node = tr.get(position.id);
        if (node.kind === 'atom' && !position.offset) return deleteRange(tr, at(node.id, 0), at(node.id, 1));
        const next = model.neighborLeaf(node.id);
        if (!next || model.section(next.id).id !== model.section(node.id).id || isolatingRoot(model, next.id) !== isolatingRoot(model, node.id)) return position;
        if (next.kind === 'atom') { removeLeaf(tr, next.id); return position; }
        if (node.kind === 'atom') return at(next.id, 0);
        if (!node.content.length && !listItem(model, node.id)) { removeLeaf(tr, node.id); return at(next.id, 0); }
        return mergeInto(tr, node.id, next.id);
    }

    /* ------------------------------------------------------------ lists */
    // Moves an item out one level. At the top level it leaves the list and becomes a paragraph.
    function outdentItem(tr, itemId, leafId) {
        const { model } = tr, list = model.parent(itemId), index = model.index(itemId), holder = model.parent(list.id);
        const after = list.children.slice(index + 1).map(id => model.tree(id)), tree = model.tree(itemId);
        let offset = 0;
        if (holder.tag === 'li') {
            tr.splice(list.id, index, after.length + 1);
            const moved = after.length ? withNested(tree, S.boxNode(list.tag, after, withoutId(list.attrs))) : tree;
            if (!tr.get(list.id).children.length) tr.remove(list.id);
            collapseItem(tr, holder.id);
            tr.insertAfter(holder.id, [moved]);
            return at(tr.model.edgeLeaf(moved.id).id, 0);
        }
        tr.splice(list.id, index, after.length + 1);
        const checkbox = tree.kind === 'text' && S.isCheckbox(tree.content[0]);
        const content = checkbox ? tree.content.slice(1) : tree.content;
        const lines = tree.kind === 'text'
            ? [{ id: tree.id, kind: 'text', tag: 'p', attrs: lineAttrs(tree.attrs), content, ...(!content.length && tree.em ? { em: tree.em } : {}) }]
            : tree.children.map(child => (child.kind === 'text' && !child.tag ? { ...child, tag: 'p' } : child));
        const trees = [...lines, ...(after.length ? [S.boxNode(list.tag, after, withoutId(list.attrs))] : [])];
        const kept = tr.get(list.id).children.length > 0;
        if (kept) tr.insertAfter(list.id, trees); else tr.replace(list.id, trees);
        return at(tr.get(leafId) ? leafId : lines[0].id, offset);
    }
    function withNested(tree, list) {
        const children = tree.kind === 'text' ? [{ ...S.textNode('', tree.content, {}, tree.em) }] : [...tree.children];
        const last = children[children.length - 1];
        if (last && last.tag === list.tag && isList(last)) children[children.length - 1] = { ...last, children: [...last.children, ...list.children] };
        else children.push(list);
        return { id: tree.id, kind: 'box', tag: tree.tag, attrs: tree.attrs, children };
    }
    // An item left with a single bare line goes back to being a plain text item.
    function collapseItem(tr, id) {
        const node = tr.get(id);
        if (node?.kind !== 'box' || node.tag !== 'li' || node.children.length !== 1) return;
        const line = tr.get(node.children[0]);
        if (line.kind === 'text' && !line.tag) tr.replace(id, [{ id, kind: 'text', tag: 'li', attrs: node.attrs, content: line.content, ...(line.em ? { em: line.em } : {}) }]);
    }
    function indentItem(tr, itemId) {
        const { model } = tr, list = model.parent(itemId), index = model.index(itemId);
        if (index < 1) return false;
        const previous = model.tree(list.children[index - 1]), tree = model.tree(itemId);
        if (previous.tag !== 'li') return false;
        const next = withNested(previous, S.boxNode(list.tag, [tree], withoutId(list.attrs)));
        tr.splice(list.id, index - 1, 2, [next]);
        return true;
    }
    const itemsOf = (model, leaves) => leaves.map(id => listItem(model, id)?.id).filter((id, index, list) => id && list.indexOf(id) === index);
    function toggleList(tr, leaves, tag, { checklist = false } = {}) {
        const { model } = tr;
        const lines = leaves.filter(id => tr.get(id).kind === 'text');
        if (!lines.length) return false;
        const items = itemsOf(model, lines);
        const inList = items.length && lines.every(id => listItem(model, id));
        const checked = id => S.isChecklistItem(tr.get(model.edgeLeaf(id).id));
        if (inList) {
            const same = items.every(id => model.parent(id).tag === tag);
            if (checklist) {
                const off = items.every(checked);
                for (const id of items) {
                    let leaf = tr.get(model.edgeLeaf(id).id);
                    if (leaf.kind !== 'text') {
                        // The item starts with a divider or player: its checkbox gets a line of its own above it.
                        const line = emptyLine('');
                        tr.insertBefore(tr.get(id).children[0], [line]);
                        leaf = line;
                    }
                    if (off) {
                        const index = leaf.content.findIndex(S.isCheckbox);
                        tr.set(leaf.id, { content: leaf.content.filter((_, position) => position !== index) });
                        const item = tr.get(id);
                        tr.set(id, { attrs: S.withStyle(item.attrs, { 'text-decoration': null, opacity: null }) });
                    } else if (!checked(id)) tr.set(leaf.id, { content: [freshCheckbox(), ...leaf.content] });
                }
                return true;
            }
            if (same) { for (const id of [...items].reverse()) if (tr.get(id)) outdentItem(tr, id, model.edgeLeaf(id).id); return true; }
            for (const listId of new Set(items.map(id => model.parentId(id)))) {
                const list = model.tree(listId);
                tr.replace(listId, [{ ...list, tag }]);
                joinLists(tr, listId);
            }
            return true;
        }
        // Consecutive lines with the same parent become one list.
        const groups = [];
        for (const id of lines) {
            if (listItem(model, id)) continue;
            let target = id;
            if (S.CELL_TAGS.has(tr.get(id).tag) || ['blockquote', 'figcaption', 'caption', 'dd', 'summary'].includes(tr.get(id).tag)) target = toBox(tr, id, '');
            const group = groups[groups.length - 1], parentId = model.parentId(target);
            if (group && group.parentId === parentId && model.index(target) === model.index(group.ids[group.ids.length - 1]) + 1) group.ids.push(target);
            else groups.push({ parentId, ids: [target] });
        }
        for (const { parentId, ids } of groups) {
            const children = ids.map(id => {
                const node = tr.get(id);
                const text = S.convertBreaks(node.content, node.tag, 'li'), content = checklist ? [freshCheckbox(), ...text] : text;
                return { id, kind: 'text', tag: 'li', attrs: lineAttrs(S.withStyle(node.attrs, { 'margin-left': null, 'margin-right': null })), content, ...(!content.length && node.em ? { em: node.em } : {}) };
            });
            const list = S.boxNode(tag, children);
            tr.splice(parentId, model.index(ids[0]), ids.length, [list]);
            joinLists(tr, list.id);
        }
        return true;
    }

    /* ------------------------------------------------------------ line settings */
    const INDENT = 40;
    function indentBlocks(tr, leaves, direction) {
        const { model } = tr;
        const items = itemsOf(model, leaves);
        let changed = false;
        if (items.length) {
            // Items inside a selected item move with it.
            const tops = items.filter(id => !items.some(other => other !== id && model.contains(other, id)));
            for (const id of direction > 0 ? tops : [...tops].reverse()) {
                if (!tr.get(id)) continue;
                if (direction > 0) changed = indentItem(tr, id) || changed;
                else { outdentItem(tr, id, model.edgeLeaf(id).id); changed = true; }
            }
        }
        for (const id of leaves) {
            const node = tr.get(id);
            if (!node || node.kind !== 'text' || listItem(model, id) || S.CELL_TAGS.has(node.tag)) continue;
            const quote = model.parent(id);
            if (direction < 0 && quote.tag === 'blockquote' && /border:\s*none/.test(quote.attrs.style || '')) {
                // Indents saved by earlier versions are borderless quotes around the line.
                const lines = quote.children.map(child => model.tree(child));
                tr.replace(quote.id, lines); changed = true; continue;
            }
            const side = node.attrs.dir === 'rtl' ? 'margin-right' : 'margin-left';
            const current = parseFloat(S.styleOf(node.attrs, side)) || 0, next = Math.max(0, current + direction * INDENT);
            if (next === current) continue;
            const target = wrapped(tr, id);
            tr.set(target, { attrs: S.withStyle(tr.get(target).attrs, { [side]: next ? next + 'px' : null }) });
            changed = true;
        }
        return changed;
    }
    // A bare line needs an element of its own before it can carry settings.
    function wrapped(tr, id) {
        const node = tr.get(id);
        if (node.kind === 'text' && !node.tag) tr.replace(id, [{ ...node, tag: 'div' }]);
        return id;
    }
    function setLineStyle(tr, leaves, changes) {
        for (const id of leaves) if (tr.get(id)?.kind === 'text') { wrapped(tr, id); tr.set(id, { attrs: S.withStyle(tr.get(id).attrs, changes) }); }
    }
    function setLineAttribute(tr, leaves, name, value) {
        for (const id of leaves) if (tr.get(id)?.kind === 'text') {
            wrapped(tr, id);
            const attrs = { ...tr.get(id).attrs };
            if (value === null) delete attrs[name]; else attrs[name] = value;
            tr.set(id, { attrs });
        }
    }
    function setLineType(tr, leaves, tag, attrs = {}) {
        for (const id of leaves) {
            const node = tr.get(id);
            if (node?.kind !== 'text') continue;
            if (node.tag === 'li' || S.CELL_TAGS.has(node.tag) || ['figcaption', 'caption', 'dd', 'dt', 'summary'].includes(node.tag)) {
                if (tag === 'p') continue;
                const line = toBox(tr, id, tag);
                tr.set(line, { attrs: { ...attrs } });
                continue;
            }
            const content = S.convertBreaks(node.content, node.tag, tag);
            tr.replace(id, [{ id, kind: 'text', tag, attrs: { ...lineAttrs(node.attrs), ...attrs }, content, ...(!content.length && node.em && !S.HEADINGS.has(tag) ? { em: node.em } : {}) }]);
        }
    }

    /* ------------------------------------------------------------ inserting blocks */
    // Puts block nodes at a position and leaves the cursor on a line after them.
    function insertBlocks(tr, position, trees, { select = 'after' } = {}) {
        if (!trees.length) return position;
        const { model } = tr;
        let node = tr.get(position.id);
        let anchorId;
        if (node.kind === 'atom') {
            if (position.offset) tr.insertAfter(node.id, trees); else tr.insertBefore(node.id, trees);
        } else {
            let { id, offset } = position;
            if (node.tag === 'li' || S.CELL_TAGS.has(node.tag) || ['blockquote', 'figcaption', 'caption', 'dd', 'dt', 'summary'].includes(node.tag) || (node.tag === 'div' && node.attrs.class)) {
                id = toBox(tr, id, node.tag === 'li' ? '' : 'div'); node = tr.get(id);
            }
            const size = S.contentSize(node.content);
            if (!size) tr.replace(id, trees);
            else if (offset === 0) tr.insertBefore(id, trees);
            else if (offset === size) tr.insertAfter(id, trees);
            else {
                const next = S.textNode(node.tag || 'div', S.sliceContent(node.content, offset), withoutId(node.attrs));
                tr.set(id, { content: S.sliceContent(node.content, 0, offset) });
                tr.insertAfter(id, [...trees, next]);
            }
        }
        anchorId = trees[trees.length - 1].id;
        if (select === 'inside') { const leaf = model.edgeLeaf(trees[0].id); return at(leaf.id, 0); }
        const last = tr.get(anchorId);
        if (last.kind === 'text') return at(last.id, S.contentSize(last.content));
        const parent = model.parent(anchorId), following = tr.get(parent.children[model.index(anchorId) + 1]);
        if (following?.kind === 'text') return at(following.id, 0);
        const line = emptyLine();
        tr.insertAfter(anchorId, [line]);
        return at(line.id);
    }
    // Pastes a parsed fragment: its first and last lines join the text around the cursor.
    function insertFragment(tr, position, trees) {
        if (!trees.length) return position;
        const target = textPosition(tr, position), node = tr.get(target.id);
        const plain = tree => tree.kind === 'text' && ['', 'p', 'div'].includes(tree.tag);
        if (trees.length === 1 && (plain(trees[0]) || (trees[0].kind === 'text' && (S.contentSize(node.content) || node.tag === 'pre')))) return replaceInline(tr, target.id, target.offset, target.offset, S.convertBreaks(trees[0].content, trees[0].tag, node.tag));
        if (!node.content.length || node.tag === 'pre') {
            if (node.tag !== 'pre') return insertBlocks(tr, target, trees);
        }
        const rest = S.sliceContent(node.content, target.offset), work = [...trees];
        let id = target.id, tail = null;
        if (work[0].kind === 'text' && S.contentSize(S.sliceContent(node.content, 0, target.offset))) {
            tr.set(id, { content: [...S.sliceContent(node.content, 0, target.offset), ...work.shift().content] });
            if (work.length && rest.length && plain(work[work.length - 1])) { tail = work.pop(); tail = { ...tail, content: S.normalizeContent([...tail.content, ...rest]) }; }
            else if (rest.length) tail = S.textNode(node.tag === 'li' ? 'p' : node.tag || 'div', rest, node.tag === 'li' ? {} : withoutId(node.attrs));
            const end = S.contentSize(tr.get(id).content);
            const blocks = [...work, ...(tail ? [tail] : [])];
            if (!blocks.length) return at(id, end);
            const position2 = insertBlocks(tr, at(id, end), blocks);
            return tail ? at(tail.id, S.contentSize(tail.content) - S.contentSize(rest)) : position2;
        }
        return insertBlocks(tr, target, trees);
    }
    // The selected part of the document as standalone trees.
    function sliceRange(model, from, to) {
        const first = model.get(from.id), last = model.get(to.id);
        const inside = new Set(model.leaves(from.id, to.id).map(leaf => leaf.id));
        const cut = node => {
            if (!inside.has(node.id)) return null;
            if (node.kind === 'atom') return (node.id === first.id && from.offset === 1) || (node.id === last.id && to.offset === 0) ? null : node;
            return { ...node, content: S.sliceContent(node.content, node.id === first.id ? from.offset : 0, node.id === last.id ? to.offset : Infinity) };
        };
        const visit = id => {
            const node = model.get(id);
            if (model.isLeaf(node)) return cut(node);
            const children = node.children.map(visit).filter(Boolean);
            return children.length ? { ...node, children } : null;
        };
        // Start from the smallest container that holds the whole range, keeping lists and tables whole.
        let rootNode = model.closest(from.id, node => !model.isLeaf(node) && model.contains(node.id, to.id));
        while (rootNode.kind === 'box' && ['tr', 'tbody', 'thead', 'tfoot', 'ul', 'ol'].includes(rootNode.tag)) rootNode = model.parent(rootNode.id);
        const table = first.id !== last.id && model.closest(from.id, node => node.tag === 'table');
        if (rootNode.tag === 'table' || (table && table.id === rootNode.id)) rootNode = model.parent(rootNode.id);
        const children = rootNode.kind === 'doc' ? rootNode.children.flatMap(id => model.get(id).children) : rootNode.children;
        return children.map(visit).filter(Boolean);
    }

    O.editing = {
        at, caret, ordered, collapsed, isolatingRoot, listItem, isList, lineAttrs, prune, toBox, joinLists, replaceInline, textPosition, insertText,
        deleteRange, clearCell, removeLeaf, splitBlock, joinBackward, joinForward, outdentItem, indentItem, toggleList, indentBlocks, wrapped,
        setLineStyle, setLineAttribute, setLineType, insertBlocks, insertFragment, sliceRange, freshCheckbox
    };
    if (typeof module === 'object' && module.exports) module.exports = O;
})(typeof globalThis !== 'undefined' ? globalThis : self);
