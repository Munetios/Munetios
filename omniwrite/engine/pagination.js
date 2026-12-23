/*
 * OmniWrite Editor Engine: where pages break (no DOM).
 *
 * Takes the document as one continuous column and returns the breaks. Coordinates are "natural": as if there were no
 * page gaps. Breaks never change the document; a paragraph that continues on the next page is still one paragraph.
 *
 * flow item: { top, bottom, keepNext?, keepLines?, breakBefore?, breakAfter?, parts? }
 *   parts() returns the places the block can be cut: { kind:'lines'|'rows', header?, list:[{ top, bottom, group }] }
 *   or null when it cannot be cut (pictures, players, side-by-side columns).
 * break: { y, item, part?, header?, height } where y is the natural position the next page starts from and
 *   height is how tall the finished page's content area has to be.
 */
(function (root) {
    'use strict';
    const O = root.OmniEngine = root.OmniEngine || {};
    const SLACK = 1.5;

    function paginate(flow, { height, orphans = 2, widows = 2 }) {
        const breaks = [];
        let start = 0, limit = height, first = 0, header = 0;
        // Every pass moves the start of the page forward, so this always ends.
        const cut = (y, item, extra = {}) => {
            breaks.push({ y, item, height: Math.max(height, y - start + header), ...extra });
            start = y; header = extra.header || 0; limit = start + height - header;
        };
        for (let index = 0; index < flow.length; index += 1) {
            const item = flow[index];
            if (index > first && (item.breakBefore || flow[index - 1].breakAfter) && item.top > start) { cut(item.top, index); first = index; }
            let after = -Infinity;
            while (item.bottom > limit + SLACK) {
                const parts = item.bottom - item.top > height || !item.keepLines ? item.parts?.() : null;
                const place = parts && choose(parts, { start, limit, after, orphans, widows, atTop: first === index });
                if (place) {
                    after = place.y;
                    cut(place.y, index, { part: place.index, kind: parts.kind, ...(parts.kind === 'rows' && parts.header ? { header: parts.header } : {}) });
                    first = index;
                    continue;
                }
                // Nothing on this page yet: a block taller than the page makes the page taller instead of being clipped.
                if (first === index) { limit = item.bottom + SLACK; break; }
                let from = index;
                while (from - 1 > first && flow[from - 1].keepNext) from -= 1;
                if (flow[first].keepNext && from - 1 === first && from !== index) from = index;
                cut(flow[from].top, from);
                first = from;
                if (from < index) { index = from - 1; break; }
            }
        }
        return breaks;
    }
    // Picks the last allowed cut that still fits the page.
    function choose(parts, { start, limit, after, orphans, widows, atTop }) {
        const { list } = parts;
        let best = null;
        for (let index = 1; index < list.length; index += 1) {
            const before = list[index - 1], next = list[index], y = (before.bottom + next.top) / 2;
            if (y <= after || y <= start + SLACK) continue;
            if (before.bottom > limit + SLACK) break;
            if (next.joined) continue;
            if (parts.kind === 'lines' && before.group === next.group) {
                let head = 0, tail = 0;
                for (let i = index - 1; i >= 0 && list[i].group === next.group; i -= 1) head += 1;
                for (let i = index; i < list.length && list[i].group === next.group; i += 1) tail += 1;
                if (head < Math.min(orphans, head + tail) || tail < widows) { if (!(atTop && !best)) continue; best = { y, index, weak: true }; continue; }
            }
            if (!best || best.weak || y > best.y) best = { y, index };
        }
        return best;
    }

    O.paginate = paginate;
    if (typeof module === 'object' && module.exports) module.exports = O;
})(typeof globalThis !== 'undefined' ? globalThis : self);
