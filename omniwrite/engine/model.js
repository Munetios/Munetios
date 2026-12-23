/*
 * OmniWrite Editor Engine: live document model, atomic transactions, and undo history (no DOM).
 *
 * The model keeps nodes in a map by id. Nodes are never changed in place: an edit replaces one, so history can
 * hold the previous version without copying the document. Two reversible steps cover every edit:
 *   set     { op:'set', id, before, after }                                one node's own data
 *   splice  { op:'splice', parent, index, prev, removed:[tree], inserted:[tree] }  children of one container
 */
(function (root) {
    'use strict';
    const O = root.OmniEngine = root.OmniEngine || {};
    const S = O.schema;

    class DocumentModel {
        constructor(tree) {
            this.nodes = new Map();
            this.parents = new Map();
            this.html = new Map();
            this.rootId = tree.id;
            this.insertTree(tree, null);
        }
        insertTree(tree, parentId) {
            const node = tree.children ? { ...tree, children: tree.children.map(child => child.id) } : tree;
            this.nodes.set(node.id, node);
            this.parents.set(node.id, parentId);
            tree.children?.forEach(child => this.insertTree(child, node.id));
        }
        removeTree(id) {
            const node = this.nodes.get(id);
            node?.children?.forEach(child => this.removeTree(child));
            this.nodes.delete(id); this.parents.delete(id); this.html.delete(id);
        }
        get root() { return this.nodes.get(this.rootId); }
        get(id) { return this.nodes.get(id); }
        has(id) { return this.nodes.has(id); }
        parentId(id) { return this.parents.get(id) ?? null; }
        parent(id) { return this.nodes.get(this.parents.get(id)); }
        index(id) { return this.parent(id)?.children.indexOf(id) ?? -1; }
        tree(id = this.rootId) {
            const node = this.nodes.get(id);
            return node.children ? { ...node, children: node.children.map(child => this.tree(child)) } : node;
        }
        closest(id, test) {
            for (let current = id; current; current = this.parentId(current)) if (test(this.nodes.get(current))) return this.nodes.get(current);
            return null;
        }
        path(id) {
            const path = [];
            for (let current = id; this.parentId(current); current = this.parentId(current)) path.unshift(this.index(current));
            return path;
        }
        contains(ancestor, id) {
            for (let current = id; current; current = this.parentId(current)) if (current === ancestor) return true;
            return false;
        }
        compare(left, right) {
            if (left === right) return 0;
            const a = this.path(left), b = this.path(right);
            for (let index = 0; index < Math.min(a.length, b.length); index += 1) if (a[index] !== b[index]) return a[index] - b[index];
            return a.length - b.length;
        }
        comparePositions(left, right) { return this.compare(left.id, right.id) || left.offset - right.offset; }

        /* A leaf is where a cursor can be: a text block or a block object. */
        isLeaf(node) { return node?.kind === 'text' || node?.kind === 'atom'; }
        size(id) { const node = this.nodes.get(id); return node.kind === 'text' ? S.contentSize(node.content) : 1; }
        edgeLeaf(id, last = false) {
            const node = this.nodes.get(id);
            if (!node || this.isLeaf(node)) return node || null;
            const children = last ? [...node.children].reverse() : node.children;
            for (const child of children) { const leaf = this.edgeLeaf(child, last); if (leaf) return leaf; }
            return null;
        }
        neighborLeaf(id, backward = false) {
            for (let current = id; ;) {
                const parent = this.parent(current);
                if (!parent) return null;
                const step = backward ? -1 : 1;
                for (let index = parent.children.indexOf(current) + step; index >= 0 && index < parent.children.length; index += step) {
                    const leaf = this.edgeLeaf(parent.children[index], backward);
                    if (leaf) return leaf;
                }
                current = parent.id;
            }
        }
        leaves(from, to) {
            const list = [];
            for (let leaf = this.nodes.get(from); leaf; leaf = this.neighborLeaf(leaf.id)) {
                list.push(leaf);
                if (leaf.id === to) break;
            }
            return list;
        }
        allLeaves(id = this.rootId) {
            const list = [];
            const visit = current => { const node = this.nodes.get(current); if (this.isLeaf(node)) list.push(node); else node.children.forEach(visit); };
            visit(id);
            return list;
        }
        section(id) { return this.closest(id, node => node.kind === 'section'); }

        /* Serialized HTML is cached for each node; an edit only drops the path above it. */
        touch(id) { for (let current = id; current; current = this.parentId(current)) this.html.delete(current); }
        toHtml(id) {
            let html = this.html.get(id);
            if (html === undefined) {
                const node = this.nodes.get(id);
                html = S.nodeHtml(node, child => this.toHtml(child));
                this.html.set(id, html);
            }
            return html;
        }
        documentHtml() {
            return this.root.children.map((id, index) => '<section class="omniwrite-page" data-page-index="' + (index + 1) + '">' + this.toHtml(id) + '</section>').join('');
        }

        apply(step) {
            if (step.op === 'set') {
                const current = this.nodes.get(step.id);
                if (!current) return false;
                let next = step.after;
                if (current !== step.before && step.before) next = rebase(current, step.before, step.after);
                if (!next) return false;
                if (next.children && current.children) next = { ...next, children: current.children };
                this.nodes.set(step.id, next);
                this.touch(step.id);
                return true;
            }
            const parent = this.nodes.get(step.parent);
            if (!parent?.children) return false;
            const children = [...parent.children];
            const removed = step.removed.map(tree => tree.id).filter(id => children.includes(id));
            if (step.removed.length && !removed.length && !step.inserted.length) return false;
            let index = removed.length ? children.indexOf(removed[0]) : step.prev ? children.indexOf(step.prev) + 1 : 0;
            if (!removed.length && step.prev && !children.includes(step.prev)) index = Math.min(step.index, children.length);
            for (const id of removed) { children.splice(children.indexOf(id), 1); this.removeTree(id); }
            children.splice(index, 0, ...step.inserted.map(tree => tree.id));
            step.inserted.forEach(tree => this.insertTree(tree, parent.id));
            this.nodes.set(parent.id, { ...parent, children });
            this.touch(parent.id);
            return true;
        }
        static invert(step) {
            return step.op === 'set'
                ? { op: 'set', id: step.id, before: step.after, after: step.before }
                : { ...step, removed: step.inserted, inserted: step.removed };
        }
    }

    /* Applies before -> after to a text block that someone else changed since. Null when both touched the same place. */
    function changedRange(before, after) {
        const left = expand(before), right = expand(after);
        let start = 0;
        while (start < left.length && start < right.length && S.sameItem(left[start], right[start])) start += 1;
        let end = 0;
        while (end < left.length - start && end < right.length - start && S.sameItem(left[left.length - 1 - end], right[right.length - 1 - end])) end += 1;
        return { start, end: left.length - end, insert: right.slice(start, right.length - end), delta: right.length - left.length, size: left.length };
    }
    const expand = content => content.flatMap(item => (S.isText(item) ? Array.from({ length: item.t.length }, (_, index) => ({ t: item.t[index], m: item.m })) : [item]));
    function rebase(current, before, after) {
        if (current.kind !== after.kind || after.kind !== 'text') return after;
        if (S.sameContent(current.content, before.content)) return { ...after };
        // Only objects were refreshed (for example, a picture finished loading): keep the refreshed ones.
        const fresh = new Map(current.content.filter(item => !S.isText(item)).map(item => [item.id, item]));
        const old = new Map(before.content.filter(item => !S.isText(item)).map(item => [item.id, item]));
        const refresh = content => content.map(item => (!S.isText(item) && fresh.has(item.id) && old.get(item.id)?.html === item.html ? { ...item, html: fresh.get(item.id).html } : item));
        if (S.contentText(current.content) === S.contentText(before.content) && S.sameContent(current.content, refresh(before.content))) return { ...after, content: refresh(after.content) };
        const mine = changedRange(before.content, after.content), theirs = changedRange(before.content, current.content);
        const shift = theirs.end <= mine.start ? theirs.delta : mine.end <= theirs.start ? 0 : null;
        if (shift === null) return null;
        return { ...current, content: S.spliceContent(current.content, mine.start + shift, mine.end + shift, mine.insert) };
    }

    /* Collects steps while applying them. If the edit throws, everything it did is rolled back. */
    class Transaction {
        constructor(model, selection) {
            this.model = model;
            this.steps = [];
            this.selection = selection;
            this.marks = undefined;
            this.set_ = new Set();
            this.spliced = new Set();
            this.placed = new Set();   // every node that was put in place by a splice, including unchanged ones that moved
        }
        get(id) { return this.model.get(id); }
        set(id, patch) {
            const before = this.model.get(id), after = { ...before, ...patch };
            if (after.kind === 'text') {
                after.content = S.convertBreaks(S.normalizeContent(after.content), after.tag, after.tag);
                if (after.content.length || !after.em?.length) delete after.em;
            }
            if (same(before, after)) return before;
            this.push({ op: 'set', id, before, after });
            return this.model.get(id);
        }
        splice(parentId, index, count, inserted = []) {
            const children = this.model.get(parentId).children;
            inserted = inserted.map(fitCode);
            this.push({
                op: 'splice', parent: parentId, index, prev: index > 0 ? children[index - 1] : null,
                removed: children.slice(index, index + count).map(id => this.model.tree(id)), inserted
            });
        }
        insertAfter(id, trees) { this.splice(this.model.parentId(id), this.model.index(id) + 1, 0, trees); }
        insertBefore(id, trees) { this.splice(this.model.parentId(id), this.model.index(id), 0, trees); }
        replace(id, trees) { this.splice(this.model.parentId(id), this.model.index(id), 1, trees); }
        remove(id) { this.splice(this.model.parentId(id), this.model.index(id), 1); }
        push(step) {
            if (!this.model.apply(step)) throw new Error('Edit could not be applied');
            this.steps.push(step);
            if (step.op === 'set') { this.set_.add(step.id); return; }
            this.spliced.add(step.parent);
            const place = tree => { this.placed.add(tree.id); tree.children?.forEach(place); };
            step.inserted.forEach(place);
        }
        rollback() {
            for (const step of [...this.steps].reverse()) this.model.apply(DocumentModel.invert(step));
            this.steps = [];
        }
        get changed() { return this.steps.length > 0; }
    }

    const same = (before, after) => before.kind === after.kind && before.tag === after.tag && before.html === after.html && S.sameAttrs(before.attrs, after.attrs)
        && (before.kind !== 'text' || (S.sameContent(before.content, after.content) && S.sameMarks(before.em || [], after.em || [])));
    const fitCode = tree => {
        if (tree.children) { const children = tree.children.map(fitCode); return children.some((child, index) => child !== tree.children[index]) ? { ...tree, children } : tree; }
        if (tree.tag !== 'pre' || tree.kind !== 'text') return tree;
        const content = S.convertBreaks(tree.content, 'pre', 'pre');
        return content === tree.content ? tree : { ...tree, content };
    };
    const stepSize = step => {
        const text = node => (node.kind === 'text' ? node.content.reduce((total, item) => total + 60 + (item.t || item.html).length * 2, 120) : node.kind === 'atom' ? 120 + node.html.length * 2 : 200);
        const tree = node => text(node) + (node.children || []).reduce((total, child) => total + (typeof child === 'object' ? tree(child) : 0), 0);
        return step.op === 'set' ? text(step.before) + text(step.after) : [...step.removed, ...step.inserted].reduce((total, node) => total + tree(node), 100);
    };

    /* Undo and redo. Memory is bounded by the size of what it holds, not by a number of edits. */
    class HistoryManager {
        constructor({ budget = 48 * 1024 * 1024, pause = 1000 } = {}) {
            this.budget = budget;
            this.pause = pause;
            this.clear();
        }
        clear() { this.done = []; this.undone = []; this.size = 0; this.open = false; }
        get canUndo() { return this.done.length > 0; }
        get canRedo() { return this.undone.length > 0; }
        // The next edit starts its own undo step (the cursor moved, or a command ran).
        seal() { this.open = false; }
        record(steps, { before, after, kind = 'edit', join = false, time = Date.now() }) {
            this.undone.forEach(entry => { this.size -= entry.size; });
            this.undone = [];
            const last = this.done[this.done.length - 1];
            const typing = ['typing', 'deleting'].includes(kind);
            if (last && ((join && time - last.time < 400) || (typing && this.open && last.kind === kind && time - last.time < this.pause))) {
                this.size -= last.size;
                for (const step of steps) {
                    const tail = last.steps[last.steps.length - 1];
                    if (step.op === 'set' && tail.op === 'set' && tail.id === step.id) last.steps[last.steps.length - 1] = { ...tail, after: step.after };
                    else last.steps.push(step);
                }
                last.after = after; last.time = time;
                last.size = last.steps.reduce((total, step) => total + stepSize(step), 0);
                this.size += last.size;
            } else {
                const entry = { steps: [...steps], before, after, kind, time, size: steps.reduce((total, step) => total + stepSize(step), 0) };
                this.done.push(entry);
                this.size += entry.size;
            }
            this.open = typing;
            while (this.size > this.budget && this.done.length > 1) this.size -= this.done.shift().size;
        }
        // run(steps) applies the steps in one transaction and returns those that still fit the document.
        undo(run) { return this.move(this.done, this.undone, entry => run([...entry.steps].reverse().map(DocumentModel.invert), entry.before)); }
        redo(run) { return this.move(this.undone, this.done, entry => run(entry.steps, entry.after)); }
        move(from, to, run) {
            const entry = from.pop();
            if (!entry) return false;
            this.open = false;
            run(entry);
            to.push(entry);
            return true;
        }
    }

    O.DocumentModel = DocumentModel;
    O.Transaction = Transaction;
    O.HistoryManager = HistoryManager;
    if (typeof module === 'object' && module.exports) module.exports = O;
})(typeof globalThis !== 'undefined' ? globalThis : self);
