/*
 * Combines two people's changes to one design (live collaboration, collab.js) and carries other people's
 * changes through the undo history (design.js). No DOM, so Node can test it.
 *
 * A three-way merge against the version both sides started from:
 *  - pages and objects are matched by id, so two people can edit different objects, or different
 *    properties of the same object, at the same time;
 *  - something either person deleted stays deleted; new objects from both people are kept;
 *  - when both changed the same property, `mine` wins (text can be merged letter by letter).
 */
(() => {
    'use strict';
    const isList = value => Array.isArray(value);
    const json = value => JSON.stringify(value === undefined ? null : value);
    function pick(base, mine, theirs) {
        const jb = json(base);
        return json(mine) === jb ? theirs : mine;
    }
    // Order of ids after both sides moved, added, or removed some. The side that reordered wins, and the
    // other side's additions keep their place next to the neighbor they were added after.
    function mergeOrder(base, mine, theirs, keep) {
        const inMine = new Set(mine), inTheirs = new Set(theirs), inBase = new Set(base);
        const common = list => list.filter(id => inBase.has(id) && inMine.has(id) && inTheirs.has(id)).join('\n');
        const moved = common(mine) !== common(base);
        const lead = moved ? mine : theirs, other = moved ? theirs : mine;
        const order = lead.filter(id => keep.has(id)), placed = new Set(order);
        other.forEach((id, index) => {
            if (!keep.has(id) || placed.has(id)) return;
            let at = 0;
            for (let i = index - 1; i >= 0; i--) if (placed.has(other[i])) { at = order.indexOf(other[i]) + 1; break; }
            // Two new objects in the same place: the later one goes on top of the ones already there.
            while (at < order.length && !other.includes(order[at])) at++;
            order.splice(at, 0, id);
            placed.add(id);
        });
        return order;
    }
    function mergeList(base, mine, theirs, mergeItem) {
        const index = list => new Map((isList(list) ? list : []).filter(item => item && item.id).map(item => [item.id, item]));
        const b = index(base), m = index(mine), th = index(theirs), merged = new Map();
        for (const id of new Set([...m.keys(), ...th.keys()])) {
            const inMine = m.has(id), inTheirs = th.has(id);
            if (b.has(id) && (!inMine || !inTheirs)) continue; // deleted by someone
            merged.set(id, inMine && inTheirs ? mergeItem(b.get(id), m.get(id), th.get(id)) : m.get(id) || th.get(id));
        }
        return mergeOrder([...b.keys()], [...m.keys()], [...th.keys()], new Set(merged.keys())).map(id => merged.get(id));
    }
    function mergeFields(base, mine, theirs, skip, options) {
        const out = {};
        for (const key of new Set([...Object.keys(theirs), ...Object.keys(mine)])) {
            if (skip.includes(key)) { out[key] = null; continue; }
            const b = base?.[key], m = mine[key], th = theirs[key];
            const value = key === 'text' && options.text && [b, m, th].every(part => typeof part === 'string') && m !== b && th !== b && m !== th
                ? options.text(b, m, th) : pick(b, m, th);
            if (value !== undefined) out[key] = value;
        }
        return out;
    }
    function mergeObject(base, mine, theirs, options) {
        if (json(mine) === json(theirs) || json(theirs) === json(base)) return mine;
        if (json(mine) === json(base)) return theirs;
        // One side turned it into something else (an outline, a group): properties no longer line up.
        if (mine.type !== theirs.type) return pick(base?.type, mine.type, theirs.type) === mine.type ? mine : theirs;
        const nested = isList(mine.children) && isList(theirs.children);
        const out = mergeFields(base, mine, theirs, nested ? ['children'] : [], options);
        if (nested) out.children = mergeList(base?.children, mine.children, theirs.children, (b, m, th) => mergeObject(b, m, th, options));
        return out;
    }
    // Grouping an object on one side while the other side edits it must not leave it in two places.
    function tidy(objects, seen = new Set()) {
        return objects.filter(object => {
            if (seen.has(object.id)) return false;
            seen.add(object.id);
            return true;
        }).map(object => {
            if (!isList(object.children)) return object;
            const children = tidy(object.children, seen);
            return children.length === object.children.length && children.every((child, i) => child === object.children[i]) ? object : { ...object, children };
        }).filter(object => !isList(object.children) || object.children.length);
    }
    function mergePage(base, mine, theirs, options = {}) {
        if (json(mine) === json(theirs) || json(theirs) === json(base)) return mine;
        if (json(mine) === json(base)) return theirs;
        // 2D and 3D pages share nothing. A replaced page wins over edits to the page it replaced.
        if (mine.kind !== theirs.kind) return base && mine.kind === base.kind ? theirs : mine;
        const same = base?.kind === mine.kind ? base : null;
        const out = mergeFields(same, mine, theirs, ['objects'], options);
        out.objects = tidy(mergeList(same?.objects, mine.objects, theirs.objects, (b, m, th) => mergeObject(b, m, th, options)));
        return out;
    }
    function merge(base, mine, theirs, options = {}) {
        let pages = mergeList(base?.pages, mine.pages, theirs.pages, (b, m, th) => mergePage(b, m, th, options));
        if (!pages.length) pages = theirs.pages?.length ? theirs.pages : mine.pages;
        const used = json(pages), assets = {};
        for (const [id, value] of [...Object.entries(mine.assets || {}), ...Object.entries(theirs.assets || {})]) {
            // A reference to the uploaded copy replaces the full picture or model.
            if (used.includes(id) && (!(id in assets) || !isReference(assets[id]))) assets[id] = value;
        }
        return { title: pick(base ? base.title : theirs.title, mine.title, theirs.title), pages, assets };
    }
    const REFERENCE = /^omni-shared:([A-Za-z0-9_-]{22}\.[a-z0-9]{1,12})$/;
    const isReference = value => REFERENCE.test(value);

    // What a suggestion changes: [{ page, object, change: 'added' | 'removed' | 'changed' }]. Labels are up to the caller.
    function changes(base, proposed) {
        const list = [], before = new Map((base.pages || []).map(page => [page.id, page])), after = new Set((proposed.pages || []).map(page => page.id));
        const bare = page => json({ ...page, objects: null });
        (proposed.pages || []).forEach((page, index) => {
            const was = before.get(page.id);
            if (!was) { list.push({ page, index, change: 'added' }); return; }
            if (json(was) === json(page)) return;
            if (bare(was) !== bare(page)) list.push({ page, index, change: 'changed' });
            const old = new Map(was.objects.map(object => [object.id, object])), now = new Set(page.objects.map(object => object.id));
            page.objects.forEach(object => {
                if (!old.has(object.id)) list.push({ page, index, object, change: 'added' });
                else if (json(old.get(object.id)) !== json(object)) list.push({ page, index, object, was: old.get(object.id), change: 'changed' });
            });
            was.objects.forEach(object => { if (!now.has(object.id)) list.push({ page, index, object, change: 'removed' }); });
            const kept = objects => objects.filter(object => old.has(object.id) && now.has(object.id)).map(object => object.id).join();
            if (kept(page.objects) !== kept(was.objects)) list.push({ page, index, change: 'changed' });
        });
        (base.pages || []).forEach((page, index) => { if (!after.has(page.id)) list.push({ page, index, change: 'removed' }); });
        return list.filter((entry, i) => entry.object || list.findIndex(other => !other.object && other.page.id === entry.page.id && other.change === entry.change) === i);
    }

    const API = { merge, mergePage, mergeList, changes, REFERENCE, isReference };
    if (typeof window !== 'undefined') window.OmniDesignMerge = API;
    if (typeof module === 'object' && module.exports) module.exports = API;
})();
