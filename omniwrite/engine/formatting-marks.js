/*
 * OmniWrite Editor Engine: character formatting (no DOM).
 * Reads and changes formatting on lists of marks, whatever mix of tags and styles the document already uses.
 */
(function (root) {
    'use strict';
    const O = root.OmniEngine = root.OmniEngine || {};
    const S = O.schema;
    const TOGGLES = {
        bold: { tag: 'b', tags: ['b', 'strong'], styles: ['font-weight'] },
        italic: { tag: 'i', tags: ['i', 'em'], styles: ['font-style'] },
        underline: { tag: 'u', tags: ['u', 'ins'], line: 'underline' },
        strike: { tag: 's', tags: ['s', 'strike', 'del'], line: 'line-through' },
        superscript: { tag: 'sup', tags: ['sup'], styles: ['vertical-align'], value: 'super' },
        subscript: { tag: 'sub', tags: ['sub'], styles: ['vertical-align'], value: 'sub' }
    };
    const FONT_ATTRIBUTES = { 'font-family': 'face', 'font-size': 'size', color: 'color' };
    const LEGACY_SIZES = ['', '10px', '13px', '16px', '18px', '24px', '32px', '48px'];
    const plainSpan = mark => mark.tag === 'span' && Object.keys(mark.attrs).every(name => name === 'style');

    function readToggle(marks, name) {
        const spec = TOGGLES[name];
        let on = false;
        for (const mark of marks) {
            if (spec.tags.includes(mark.tag)) on = true;
            const styles = mark.attrs.style ? S.parseStyle(mark.attrs.style) : null;
            if (!styles) continue;
            if (name === 'bold' && styles.has('font-weight')) { const weight = styles.get('font-weight'); on = /^bold/.test(weight) || parseInt(weight, 10) >= 600; }
            if (name === 'italic' && styles.has('font-style')) on = /italic|oblique/.test(styles.get('font-style'));
            if (spec.line && new RegExp(spec.line).test((styles.get('text-decoration') || '') + ' ' + (styles.get('text-decoration-line') || ''))) on = true;
            if (spec.value && styles.has('vertical-align')) on = styles.get('vertical-align') === spec.value;
        }
        return on;
    }
    function readStyle(marks, property) {
        for (let index = marks.length - 1; index >= 0; index -= 1) {
            const { tag, attrs } = marks[index];
            const value = S.styleOf(attrs, property) || (property === 'background-color' ? S.styleOf(attrs, 'background') : undefined);
            if (value) return value;
            if (tag === 'font' && FONT_ATTRIBUTES[property] && attrs[FONT_ATTRIBUTES[property]]) return property === 'font-size' ? LEGACY_SIZES[attrs.size] || attrs.size : attrs[FONT_ATTRIBUTES[property]];
        }
        return '';
    }
    const readLink = marks => marks.find(mark => mark.tag === 'a' && mark.attrs.href)?.attrs || null;

    // Drops wrappers that no longer do anything.
    const compact = marks => marks.filter(mark => !((mark.tag === 'span' || mark.tag === 'font') && !Object.keys(mark.attrs).length));
    function stripStyle(mark, names) {
        if (!mark.attrs.style) return mark;
        const attrs = S.withStyle(mark.attrs, Object.fromEntries(names.map(name => [name, null])));
        return attrs.style === mark.attrs.style ? mark : { ...mark, attrs };
    }
    // New styles go on the innermost plain wrapper, so repeated changes do not nest deeper and deeper.
    function addStyle(marks, property, value) {
        const output = [...marks], last = output[output.length - 1];
        if (last && plainSpan(last) && !last.k) {
            const styles = S.parseStyle(last.attrs.style);
            styles.set(property, value);
            output[output.length - 1] = { tag: 'span', attrs: { style: S.stringifyStyle(new Map([...styles].sort(([a], [b]) => (a < b ? -1 : 1)))) } };
        } else output.push({ tag: 'span', attrs: { style: S.stringifyStyle(new Map([[property, value]])) } });
        return output;
    }
    function setStyle(marks, property, value) {
        const names = property === 'background-color' ? ['background-color', 'background'] : [property];
        const attribute = FONT_ATTRIBUTES[property];
        const cleaned = compact(marks.map(mark => {
            // The look of a badge, code chip, or other named wrapper stays; only its text settings change.
            let next = mark.k && property === 'background-color' ? mark : stripStyle(mark, names);
            if (mark.tag === 'font' && attribute && attribute in next.attrs) { const { [attribute]: _, ...attrs } = next.attrs; next = { ...next, attrs }; }
            return next;
        }));
        return value ? addStyle(cleaned, property, value) : cleaned;
    }
    function setToggle(marks, name, on, base = false) {
        const spec = TOGGLES[name];
        let output = marks.filter(mark => !(spec.tags.includes(mark.tag) && !Object.keys(mark.attrs).length));
        output = output.map(mark => {
            if (spec.tags.includes(mark.tag)) return { ...mark, tag: 'span' };
            if (spec.line && mark.attrs.style) {
                const changes = {};
                for (const property of ['text-decoration', 'text-decoration-line']) {
                    const value = S.styleOf(mark.attrs, property);
                    if (value?.includes(spec.line)) changes[property] = value.replace(spec.line, '').replace(/\s+/g, ' ').trim() || null;
                }
                return Object.keys(changes).length ? { ...mark, attrs: S.withStyle(mark.attrs, changes) } : mark;
            }
            return spec.styles ? stripStyle(mark, spec.styles) : mark;
        });
        output = compact(output);
        if (on && (name === 'superscript' || name === 'subscript')) output = setToggle(output, name === 'superscript' ? 'subscript' : 'superscript', false);
        if (on && !base) {
            // Insert before the plain style wrapper so both keep merging with their neighbors.
            const last = output[output.length - 1];
            if (last && plainSpan(last) && !last.k) output.splice(output.length - 1, 0, { tag: spec.tag, attrs: {} });
            else output.push({ tag: spec.tag, attrs: {} });
        }
        if (!on && base) output = addStyle(output, name === 'bold' ? 'font-weight' : 'font-style', name === 'bold' ? '400' : 'normal');
        return output;
    }
    const setLink = (marks, attrs) => {
        const rest = marks.filter(mark => mark.tag !== 'a');
        return attrs ? [{ tag: 'a', attrs }, ...rest] : rest;
    };
    // Clear formatting keeps links and named wrappers that carry meaning (comments, bookmarks).
    const clear = marks => marks.filter(mark => mark.tag === 'a' || mark.attrs.id || Object.keys(mark.attrs).some(name => /^data-omni-(?:comment|bookmark|suggestion)/.test(name)));

    function describe(marks) {
        const state = {};
        for (const name of Object.keys(TOGGLES)) state[name] = readToggle(marks, name);
        state.fontFamily = readStyle(marks, 'font-family');
        state.fontSize = readStyle(marks, 'font-size');
        state.color = readStyle(marks, 'color');
        state.highlight = readStyle(marks, 'background-color');
        state.letterSpacing = readStyle(marks, 'letter-spacing');
        state.link = readLink(marks)?.href || '';
        return state;
    }

    function changeMarks(tr, spans, change) {
        for (const { id, from, to } of spans) {
            const node = tr.get(id);
            if (node?.kind !== 'text') continue;
            if (!node.content.length) { tr.set(id, { em: change(node.em || [], node) }); continue; }
            const middle = S.sliceContent(node.content, from, to).map(item => ({ ...item, m: change(item.m, node) }));
            tr.set(id, { content: [...S.sliceContent(node.content, 0, from), ...middle, ...S.sliceContent(node.content, to)] });
        }
    }

    O.marks = { TOGGLES, readToggle, readStyle, readLink, setStyle, setToggle, setLink, clear, describe, changeMarks };
    if (typeof module === 'object' && module.exports) module.exports = O;
})(typeof globalThis !== 'undefined' ? globalThis : self);
