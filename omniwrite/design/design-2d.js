/*
 * OmniWrite Design: 2D engine (window.OmniDesign2D). See ENGINE-CONTRACT.md.
 *
 * Every object becomes a small tree of draw nodes (buildNode). Two thin back ends read that tree:
 * SVG markup (live view and SVG export) and Canvas 2D (PNG, JPG, WebP, PDF, thumbnails).
 *
 * Object fields:
 *   all     id, type, name, locked, hidden, x, y, w, h (page px, box before rotation), rotation (degrees), opacity (0-1),
 *           shadow: null | { color, opacity, blur, distance, angle }
 *   paint   fill: '#RRGGBB' | 'none' | { type: 'linear', from, to, angle }, stroke, strokeWidth, strokeStyle, radius
 *   words   text, font, fontSize, weight, italic, align, valign, lineHeight, letterSpacing, color
 *   shape   shape, points, inner, flipX, flipY + words      line   startHead, endHead (w = length, h = 0)
 *   stroke  points: [x, y, pressure, ...] (0-1 of the box), highlighter
 *   image   asset, naturalWidth, naturalHeight, fit         icon   glyph
 *   table   cells: [[string]], header, headerFill, headerColor
 *   chart   chart: 'bar' | 'line' | 'pie', data ("A, 10" lines)      qr   text
 *   group   children (coordinates start at the group's own top left corner)
 */
(function () {
    'use strict';

    // ---------------------------------------------------------------- helpers
    const UI_FONT = "'Munetios UI v4 Font', sans-serif";
    const ICON_FONT = "'Material Symbols Rounded'";
    const FAR = 1e6;
    const RAD = Math.PI / 180;
    const K = 0.5522847498;
    const clone = value => JSON.parse(JSON.stringify(value));
    const isObject = value => !!value && typeof value === 'object' && !Array.isArray(value);
    const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
    const round = (v, digits = 2) => { const k = 10 ** digits; return Math.round(v * k) / k || 0; };
    const fmt = v => String(round(Number.isFinite(v) ? v : 0, 3));
    function num(value, fallback, lo = -FAR, hi = FAR) {
        const v = typeof value === 'string' && value.trim() ? Number(value) : value;
        return typeof v === 'number' && Number.isFinite(v) ? clamp(v, lo, hi) : fallback;
    }
    const oneOf = (value, list, fallback) => list.includes(value) ? value : fallback;
    const str = (value, fallback = '') => typeof value === 'string' ? value : typeof value === 'number' ? String(value) : fallback;
    const cleanText = value => str(value).replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
        .replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(^|[^\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '$1');
    const esc = value => cleanText(String(value)).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    function hex(value, fallback) {
        if (typeof value !== 'string') return fallback;
        const v = value.trim();
        if (/^#[0-9a-f]{6}$/i.test(v)) return v.toUpperCase();
        if (/^#[0-9a-f]{3}$/i.test(v)) return ('#' + v.slice(1).replace(/./g, '$&$&')).toUpperCase();
        return fallback;
    }
    function paint(value, fallback) {
        if (value === 'none' || value === 'transparent') return 'none';
        if (isObject(value)) {
            const from = hex(value.from, null), to = hex(value.to, null);
            return from && to ? { type: 'linear', from, to, angle: num(value.angle, 90, -3600, 3600) } : fallback;
        }
        return hex(value, fallback);
    }
    const solid = value => isObject(value) ? value.from : value;
    const fontName = (value, fallback = UI_FONT) => {
        const v = typeof value === 'string' ? value.replace(/[^\p{L}\p{N}\s'",-]/gu, '').replace(/"/g, "'").trim() : '';
        return v && (v.match(/'/g) || []).length % 2 === 0 ? v : fallback;
    };
    const ASSET = /^data:image\/(png|jpeg|gif|webp|avif|svg\+xml)[;,]/i;
    const safeAsset = value => typeof value === 'string' && ASSET.test(value) ? value : '';
    function assetReader(assets) {
        return id => safeAsset(typeof assets === 'function' ? assets(id) : assets instanceof Map ? assets.get(id) : assets && Object.prototype.hasOwnProperty.call(assets, id) ? assets[id] : '');
    }
    let idSeed = 0;
    function newId() {
        idSeed++;
        const random = typeof crypto !== 'undefined' && crypto.getRandomValues ? crypto.getRandomValues(new Uint32Array(2)) : [Math.random() * 2 ** 32, Math.random() * 2 ** 32];
        return 'd' + Math.floor(random[0]).toString(36) + Math.floor(random[1]).toString(36) + idSeed.toString(36);
    }

    // ---------------------------------------------------------------- matrices [a, b, c, d, e, f]
    const IDENTITY = [1, 0, 0, 1, 0, 0];
    const mul = (m, n) => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
    const apply = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
    function invert(m) {
        const d = m[0] * m[3] - m[1] * m[2] || 1e-12;
        return [m[3] / d, -m[1] / d, -m[2] / d, m[0] / d, (m[2] * m[5] - m[3] * m[4]) / d, (m[1] * m[4] - m[0] * m[5]) / d];
    }
    const spin = (x, y, degrees) => { const c = Math.cos(degrees * RAD), s = Math.sin(degrees * RAD); return [x * c - y * s, x * s + y * c]; };
    const angleOf = v => { const a = ((v % 360) + 360) % 360; return a > 180 ? a - 360 : a; };
    function objectMatrix(o) {
        const c = Math.cos(o.rotation * RAD), s = Math.sin(o.rotation * RAD), w = o.w / 2, h = o.h / 2;
        return [c, s, -s, c, o.x + w - (w * c - h * s), o.y + h - (w * s + h * c)];
    }
    const corners = (m, w, h) => [apply(m, 0, 0), apply(m, w, 0), apply(m, w, h), apply(m, 0, h)];
    function boundsOf(points) {
        let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
        for (const [x, y] of points) { if (x < x1) x1 = x; if (y < y1) y1 = y; if (x > x2) x2 = x; if (y > y2) y2 = y; }
        return x1 > x2 ? { x: 0, y: 0, w: 0, h: 0 } : { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
    }

    // ---------------------------------------------------------------- paths: [['M', x, y], ['L', x, y], ['C', ...6], ['Z']]
    const polygon = points => points.map(([x, y], i) => [i ? 'L' : 'M', x, y]).concat([['Z']]);
    function roundPolygon(points, radius) {
        if (!(radius > 0)) return polygon(points);
        const out = [], n = points.length;
        points.forEach((p, i) => {
            const a = points[(i + n - 1) % n], b = points[(i + 1) % n];
            const la = Math.hypot(a[0] - p[0], a[1] - p[1]) || 1, lb = Math.hypot(b[0] - p[0], b[1] - p[1]) || 1;
            const r = Math.min(radius, la / 2, lb / 2);
            const s = [p[0] + (a[0] - p[0]) * r / la, p[1] + (a[1] - p[1]) * r / la], e = [p[0] + (b[0] - p[0]) * r / lb, p[1] + (b[1] - p[1]) * r / lb];
            out.push([i ? 'L' : 'M', ...s], ['C', s[0] + (p[0] - s[0]) * .6, s[1] + (p[1] - s[1]) * .6, e[0] + (p[0] - e[0]) * .6, e[1] + (p[1] - e[1]) * .6, ...e]);
        });
        return out.concat([['Z']]);
    }
    function arc(cx, cy, rx, ry, from, to, first) {
        const steps = Math.max(1, Math.ceil(Math.abs(to - from) / 90 - 1e-9)), step = (to - from) / steps * RAD, k = 4 / 3 * Math.tan(step / 4), out = [];
        let a = from * RAD;
        if (first) out.push([first, cx + rx * Math.cos(a), cy + ry * Math.sin(a)]);
        for (let i = 0; i < steps; i++) {
            const b = a + step, ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b);
            out.push(['C', cx + rx * (ca - k * sa), cy + ry * (sa + k * ca), cx + rx * (cb + k * sb), cy + ry * (sb - k * cb), cx + rx * cb, cy + ry * sb]);
            a = b;
        }
        return out;
    }
    const ellipse = (cx, cy, rx, ry, reverse) => arc(cx, cy, rx, ry, 0, reverse ? -360 : 360, 'M').concat([['Z']]);
    function roundRect(x, y, w, h, radius) {
        const r = clamp(radius || 0, 0, Math.min(w, h) / 2);
        if (!(r > 0)) return polygon([[x, y], [x + w, y], [x + w, y + h], [x, y + h]]);
        const k = r * (1 - K);
        return [['M', x + r, y], ['L', x + w - r, y], ['C', x + w - k, y, x + w, y + k, x + w, y + r], ['L', x + w, y + h - r], ['C', x + w, y + h - k, x + w - k, y + h, x + w - r, y + h],
            ['L', x + r, y + h], ['C', x + k, y + h, x, y + h - k, x, y + h - r], ['L', x, y + r], ['C', x, y + k, x + k, y, x + r, y], ['Z']];
    }
    const regular = (n, w, h, offset = -90, inner) => {
        const count = inner == null ? n : n * 2, raw = [];
        for (let i = 0; i < count; i++) {
            const a = (offset + i * 360 / count) * RAD, r = inner != null && i % 2 ? inner : 1;
            raw.push([Math.cos(a) * r, Math.sin(a) * r]);
        }
        const b = boundsOf(raw);
        return raw.map(([x, y]) => [(x - b.x) / b.w * w, (y - b.y) / b.h * h]);
    };
    const scalePath = (d, w, h, x0 = 0, y0 = 0, x1 = 1, y1 = 1) => d.map(c => c.map((v, i) => i === 0 ? v : i % 2 ? (v - x0) / (x1 - x0) * w : (v - y0) / (y1 - y0) * h));
    const CRESCENT = [Math.hypot(.05, Math.sqrt(.75) / 2), Math.atan2(Math.sqrt(.75) / 2, -.05) / RAD];
    // box: the area for words inside the shape, as fractions [x, y, w, h].
    const SHAPES = {
        rect: { path: (w, h, o) => roundRect(0, 0, w, h, o.radius), round: true },
        ellipse: { path: (w, h) => ellipse(w / 2, h / 2, w / 2, h / 2), box: [.15, .15, .7, .7] },
        triangle: { points: (w, h) => [[w / 2, 0], [w, h], [0, h]], round: true, box: [.25, .45, .5, .5] },
        diamond: { points: (w, h) => [[w / 2, 0], [w, h / 2], [w / 2, h], [0, h / 2]], round: true, box: [.22, .22, .56, .56] },
        pentagon: { points: (w, h) => regular(5, w, h), round: true, box: [.16, .22, .68, .68] },
        hexagon: { points: (w, h) => regular(6, w, h, 0), round: true, box: [.16, .1, .68, .8] },
        octagon: { points: (w, h) => regular(8, w, h, 22.5), round: true, box: [.1, .1, .8, .8] },
        star: { points: (w, h, o) => regular(o.points, w, h, -90, o.inner), round: true, box: [.25, .3, .5, .45] },
        heart: { path: (w, h) => scalePath([['M', .5, .24], ['C', .46, .1, .36, 0, .25, 0], ['C', .1, 0, 0, .12, 0, .3], ['C', 0, .56, .24, .76, .5, 1], ['C', .76, .76, 1, .56, 1, .3], ['C', 1, .12, .9, 0, .75, 0], ['C', .64, 0, .54, .1, .5, .24], ['Z']], w, h), box: [.15, .15, .7, .5] },
        bubble: {
            path(w, h, o) {
                const b = h * .8, r = clamp(o.radius || 0, 0, Math.min(w, b) / 2), k = r * (1 - K), t = Math.min(w * .16, h * .3), x = Math.min(Math.max(r, w * .16), w - r - t);
                return [['M', r, 0], ['L', w - r, 0], ['C', w - k, 0, w, k, w, r], ['L', w, b - r], ['C', w, b - k, w - k, b, w - r, b], ['L', x + t, b], ['L', x, h], ['L', x, b], ['L', r, b], ['C', k, b, 0, b - k, 0, b - r], ['L', 0, r], ['C', 0, k, k, 0, r, 0], ['Z']];
            }, round: true, box: [.06, .05, .88, .7]
        },
        cloud: { path: (w, h) => scalePath([['M', .22, .9], ['C', .09, .9, 0, .79, 0, .65], ['C', 0, .51, .09, .41, .2, .4], ['C', .2, .2, .33, .05, .5, .05], ['C', .64, .05, .75, .15, .79, .3], ['C', .91, .31, 1, .44, 1, .6], ['C', 1, .77, .91, .9, .78, .9], ['Z']], w, h, 0, .05, 1, .9), box: [.15, .35, .7, .55] },
        arrow: { points: (w, h) => { const n = Math.min(w * .6, h * .6); return [[0, h * .27], [w - n, h * .27], [w - n, 0], [w, h / 2], [w - n, h], [w - n, h * .73], [0, h * .73]]; }, round: true, box: [.05, .3, .75, .4] },
        ring: { path: (w, h, o) => ellipse(w / 2, h / 2, w / 2, h / 2).concat(ellipse(w / 2, h / 2, w / 2 * o.inner, h / 2 * o.inner, true)), box: [.25, .25, .5, .5] },
        cross: { points: (w, h) => { const a = 1 / 3, b = 2 / 3; return [[a, 0], [b, 0], [b, a], [1, a], [1, b], [b, b], [b, 1], [a, 1], [a, b], [0, b], [0, a], [a, a]].map(([x, y]) => [x * w, y * h]); }, round: true, box: [.05, .34, .9, .32] },
        parallelogram: { points: (w, h) => { const s = Math.min(w * .25, h * .6); return [[s, 0], [w, 0], [w - s, h], [0, h]]; }, round: true, box: [.18, .05, .64, .9] },
        trapezoid: { points: (w, h) => { const s = Math.min(w * .22, h * .6); return [[s, 0], [w - s, 0], [w, h], [0, h]]; }, round: true, box: [.18, .1, .64, .85] },
        crescent: { path: (w, h) => scalePath(arc(.5, .5, .5, .5, -60, -300, 'M').concat(arc(.8, .5, CRESCENT[0], CRESCENT[0], CRESCENT[1], 360 - CRESCENT[1]), [['Z']]), w, h, 0, 0, .75, 1), box: [.02, .3, .4, .4] },
        gear: {
            path(w, h, o) {
                const n = Math.max(5, o.points), pts = [], step = 360 / n;
                for (let i = 0; i < n; i++) for (const [at, r] of [[-.32, .39], [-.19, .5], [.19, .5], [.32, .39]]) {
                    const a = (-90 + (i + at) * step) * RAD;
                    pts.push([w * (.5 + r * Math.cos(a)), h * (.5 + r * Math.sin(a))]);
                }
                return polygon(pts).concat(ellipse(w / 2, h / 2, w * .5 * o.inner, h * .5 * o.inner, true));
            }, box: [.3, .3, .4, .4]
        },
        drop: { path: (w, h) => scalePath([['M', .5, 0], ['C', .56, .1, 1, .42, 1, .67], ['C', 1, .86, .78, 1, .5, 1], ['C', .22, 1, 0, .86, 0, .67], ['C', 0, .42, .44, .1, .5, 0], ['Z']], w, h), box: [.15, .45, .7, .4] },
        lightning: { points: (w, h) => [[.28, 0], [.78, 0], [.6, .36], [1, .36], [.22, 1], [.4, .55], [0, .55]].map(([x, y]) => [x * w, y * h]), round: true, box: [.25, .35, .5, .25] },
        check: { points: (w, h) => [[0, .53], [.15, .35], [.37, .62], [.85, 0], [1, .17], [.37, 1]].map(([x, y]) => [x * w, y * h]), round: true, box: [.1, .4, .8, .4] }
    };
    function shapePath(o) {
        const def = SHAPES[o.shape] || SHAPES.rect;
        return def.path ? def.path(o.w, o.h, o) : roundPolygon(def.points(o.w, o.h, o), o.radius);
    }
    function flatten(d, m = IDENTITY) {
        const contours = [];
        let current = null, x = 0, y = 0;
        const add = (px, py) => {
            const p = apply(m, px, py), last = current[current.length - 1];
            if (!last || Math.hypot(last[0] - p[0], last[1] - p[1]) > 1e-3) current.push(p);
        };
        for (const c of d) {
            if (c[0] === 'M') { if (current && current.length > 1) contours.push(current); current = []; add(c[1], c[2]); [x, y] = [c[1], c[2]]; }
            else if (c[0] === 'L') { add(c[1], c[2]); [x, y] = [c[1], c[2]]; }
            else if (c[0] === 'C') {
                const length = Math.hypot(c[1] - x, c[2] - y) + Math.hypot(c[3] - c[1], c[4] - c[2]) + Math.hypot(c[5] - c[3], c[6] - c[4]);
                const n = clamp(Math.ceil(Math.sqrt(length) * 1.1), 4, 48);
                for (let i = 1; i <= n; i++) {
                    const t = i / n, u = 1 - t, a = u * u * u, b = 3 * u * u * t, e = 3 * u * t * t, f = t * t * t;
                    add(a * x + b * c[1] + e * c[3] + f * c[5], a * y + b * c[2] + e * c[4] + f * c[6]);
                }
                [x, y] = [c[5], c[6]];
            } else if (c[0] === 'Z' && current) {
                const a = current[0], b = current[current.length - 1];
                if (current.length > 2 && Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-3) current.pop();
                current.closed = true;
                if (current.length > 1) contours.push(current);
                current = null;
            }
        }
        if (current && current.length > 1) contours.push(current);
        return contours;
    }
    function insideContours(contours, x, y) {
        let inside = false;
        for (const c of contours) for (let i = 0, j = c.length - 1; i < c.length; j = i++) {
            if ((c[i][1] > y) !== (c[j][1] > y) && x < (c[j][0] - c[i][0]) * (y - c[i][1]) / (c[j][1] - c[i][1]) + c[i][0]) inside = !inside;
        }
        return inside;
    }
    function segmentDistance(px, py, a, b) {
        const dx = b[0] - a[0], dy = b[1] - a[1], l = dx * dx + dy * dy, t = l ? clamp(((px - a[0]) * dx + (py - a[1]) * dy) / l, 0, 1) : 0;
        return Math.hypot(px - a[0] - t * dx, py - a[1] - t * dy);
    }
    function contourDistance(contours, x, y) {
        let best = Infinity;
        for (const c of contours) for (let i = 1; i <= c.length; i++) {
            if (i === c.length && !c.closed) break;
            best = Math.min(best, segmentDistance(x, y, c[i - 1], c[i % c.length]));
        }
        return best;
    }

    // ---------------------------------------------------------------- pen strokes: a line with width becomes simple closed outlines
    // The line is cut into gently bending runs with round ends. Each run is a simple contour (good for 3D),
    // and together they fill the whole stroke without gaps at sharp corners.
    function strokeRuns(points, widthAt, closed) {
        const pts = [];
        for (const p of points) {
            const last = pts[pts.length - 1];
            if (!last || Math.hypot(p[0] - last[0], p[1] - last[1]) > .05) pts.push(p);
        }
        if (!pts.length) return [];
        if (closed && pts.length > 2) pts.push(pts[0]);
        const half = i => Math.max(.05, widthAt(pts[i][2] == null ? .5 : pts[i][2]) / 2);
        if (pts.length === 1) return [flatten(ellipse(pts[0][0], pts[0][1], half(0), half(0)))[0]];
        const heading = [];
        for (let i = 1; i < pts.length; i++) heading.push(Math.atan2(pts[i][1] - pts[i - 1][1], pts[i][0] - pts[i - 1][0]));
        const turn = i => { let d = heading[i] - heading[i - 1]; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return d; };
        const size = i => Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
        const runs = [];
        let start = 0, total = 0;
        const flush = end => {
            const left = [], right = [], ha = heading[start], hb = heading[end - 1];
            for (let i = start; i <= end; i++) {
                const a = i === start ? ha : i === end ? hb : heading[i - 1] + turn(i) / 2, r = half(i), nx = -Math.sin(a) * r, ny = Math.cos(a) * r;
                left.push([pts[i][0] + nx, pts[i][1] + ny]);
                right.push([pts[i][0] - nx, pts[i][1] - ny]);
            }
            const cap = (i, a) => { const r = half(i), n = 8, out = []; for (let s = 1; s < n; s++) { const b = a - Math.PI * s / n; out.push([pts[i][0] + Math.cos(b) * r, pts[i][1] + Math.sin(b) * r]); } return out; };
            runs.push([...left, ...cap(end, hb + Math.PI / 2), ...right.reverse(), ...cap(start, ha - Math.PI / 2)]);
            start = end; total = 0;
        };
        for (let i = 1; i < pts.length - 1; i++) {
            const t = Math.abs(turn(i));
            total += t;
            if (total > 1.2 || t * half(i) * 1.1 > Math.min(size(i - 1), size(i))) flush(i);
        }
        flush(pts.length - 1);
        return runs;
    }
    function smooth(points) {
        if (points.length < 3) return points;
        const out = [points[0]];
        for (let i = 1; i < points.length - 1; i++) {
            const p = points[i], a = i === 1 ? points[0] : points[i - 1].map((v, k) => (v + p[k]) / 2), b = i === points.length - 2 ? points[i + 1] : points[i + 1].map((v, k) => (v + p[k]) / 2);
            const n = clamp(Math.ceil(Math.sqrt(Math.hypot(b[0] - a[0], b[1] - a[1]))), 2, 12);
            for (let s = 1; s <= n; s++) { const t = s / n, u = 1 - t; out.push([0, 1, 2].map(k => u * u * a[k] + 2 * u * t * p[k] + t * t * b[k])); }
        }
        return out;
    }
    const strokeCache = new WeakMap();
    function penRuns(o) {
        const key = [o.w, o.h, o.strokeWidth, o.highlighter].join(), saved = strokeCache.get(o.points);
        if (saved && saved.key === key) return saved.runs;
        const pts = [];
        for (let i = 0; i + 2 < o.points.length; i += 3) pts.push([o.points[i] * o.w, o.points[i + 1] * o.h, o.points[i + 2]]);
        const runs = strokeRuns(smooth(pts), p => o.highlighter ? o.strokeWidth : o.strokeWidth * (.35 + 1.3 * p));
        strokeCache.set(o.points, { key, runs });
        return runs;
    }

    // ---------------------------------------------------------------- QR codes: byte mode, level M, versions 1 to 40
    const QR_EC = [10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28];
    const QR_BLOCKS = [1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49];
    const qrRaw = v => { let n = (16 * v + 128) * v + 64; if (v > 1) { const a = Math.floor(v / 7) + 2; n -= (25 * a - 10) * a - 55; if (v > 6) n -= 36; } return n; };
    const gfMul = (a, b) => { let z = 0; for (let i = 7; i >= 0; i--) { z = z << 1 ^ (z >>> 7) * 0x11d; z ^= (b >>> i & 1) * a; } return z; };
    function qrMatrix(text, forcedMask) {
        const data = [...new TextEncoder().encode(String(text))];
        let version = 1, capacity = 0;
        for (; version <= 40; version++) {
            capacity = Math.floor(qrRaw(version) / 8) - QR_EC[version - 1] * QR_BLOCKS[version - 1];
            if (4 + (version < 10 ? 8 : 16) + data.length * 8 <= capacity * 8) break;
        }
        if (version > 40) return null;
        const bits = [], push = (value, n) => { for (let i = n - 1; i >= 0; i--) bits.push(value >>> i & 1); };
        push(4, 4); push(data.length, version < 10 ? 8 : 16); data.forEach(b => push(b, 8));
        push(0, Math.min(4, capacity * 8 - bits.length));
        while (bits.length % 8) bits.push(0);
        for (let pad = 0xEC; bits.length < capacity * 8; pad ^= 0xEC ^ 0x11) push(pad, 8);
        const bytes = [];
        for (let i = 0; i < bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8).join(''), 2));
        const ecLength = QR_EC[version - 1], blockCount = QR_BLOCKS[version - 1], raw = Math.floor(qrRaw(version) / 8);
        const shortBlocks = blockCount - raw % blockCount, shortData = Math.floor(raw / blockCount) - ecLength;
        const divisor = Array(ecLength).fill(0); divisor[ecLength - 1] = 1;
        for (let i = 0, root = 1; i < ecLength; i++, root = gfMul(root, 2)) for (let j = 0; j < ecLength; j++) { divisor[j] = gfMul(divisor[j], root); if (j + 1 < ecLength) divisor[j] ^= divisor[j + 1]; }
        const blocks = [];
        for (let i = 0, k = 0; i < blockCount; i++) {
            const part = bytes.slice(k, k += shortData + (i < shortBlocks ? 0 : 1)), rest = Array(ecLength).fill(0);
            for (const b of part) { const f = b ^ rest.shift(); rest.push(0); divisor.forEach((c, n) => { rest[n] ^= gfMul(c, f); }); }
            blocks.push({ part, rest });
        }
        const stream = [];
        for (let i = 0; i <= shortData; i++) for (const b of blocks) if (i < b.part.length) stream.push(b.part[i]);
        for (let i = 0; i < ecLength; i++) for (const b of blocks) stream.push(b.rest[i]);

        const size = version * 4 + 17, grid = Array.from({ length: size }, () => Array(size).fill(false)), fixed = Array.from({ length: size }, () => Array(size).fill(false));
        const set = (x, y, on) => { grid[y][x] = !!on; fixed[y][x] = true; };
        for (let i = 0; i < size; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
        for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]]) for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
            const d = Math.max(Math.abs(dx), Math.abs(dy)), x = cx + dx, y = cy + dy;
            if (x >= 0 && x < size && y >= 0 && y < size) set(x, y, d !== 2 && d !== 4);
        }
        if (version > 1) {
            const n = Math.floor(version / 7) + 2, step = version === 32 ? 26 : Math.ceil((version * 4 + 4) / (n * 2 - 2)) * 2, at = [6];
            for (let p = size - 7; at.length < n; p -= step) at.splice(1, 0, p);
            at.forEach((cx, i) => at.forEach((cy, j) => {
                if ((!i && !j) || (!i && j === n - 1) || (i === n - 1 && !j)) return;
                for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
            }));
        }
        const format = mask => {
            let rem = mask; // level M is 00
            for (let i = 0; i < 10; i++) rem = rem << 1 ^ (rem >>> 9) * 0x537;
            const b = (mask << 10 | rem) ^ 0x5412, bit = i => b >>> i & 1;
            for (let i = 0; i <= 5; i++) set(8, i, bit(i));
            set(8, 7, bit(6)); set(8, 8, bit(7)); set(7, 8, bit(8));
            for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i));
            for (let i = 0; i < 8; i++) set(size - 1 - i, 8, bit(i));
            for (let i = 8; i < 15; i++) set(8, size - 15 + i, bit(i));
            set(8, size - 8, 1);
        };
        format(0);
        if (version > 6) {
            let rem = version;
            for (let i = 0; i < 12; i++) rem = rem << 1 ^ (rem >>> 11) * 0x1F25;
            const b = version << 12 | rem;
            for (let i = 0; i < 18; i++) { const a = size - 11 + i % 3, c = Math.floor(i / 3); set(a, c, b >>> i & 1); set(c, a, b >>> i & 1); }
        }
        let index = 0;
        for (let right = size - 1; right >= 1; right -= 2) {
            if (right === 6) right = 5;
            for (let v = 0; v < size; v++) for (let j = 0; j < 2; j++) {
                const x = right - j, y = (right + 1 & 2) === 0 ? size - 1 - v : v;
                if (!fixed[y][x] && index < stream.length * 8) { grid[y][x] = !!(stream[index >>> 3] >>> (7 - (index & 7)) & 1); index++; }
            }
        }
        const rules = [(x, y) => (x + y) % 2, (x, y) => y % 2, x => x % 3, (x, y) => (x + y) % 3, (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2, (x, y) => x * y % 2 + x * y % 3, (x, y) => (x * y % 2 + x * y % 3) % 2, (x, y) => ((x + y) % 2 + x * y % 3) % 2];
        const applyMask = mask => { for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (!fixed[y][x] && rules[mask](x, y) === 0) grid[y][x] = !grid[y][x]; };
        const penalty = () => {
            let score = 0, dark = 0;
            const line = get => {
                let run = 0, color = null, history = '';
                for (let i = 0; i < size; i++) {
                    const c = get(i);
                    history += c ? 1 : 0;
                    if (c === color) { run++; if (run === 5) score += 3; else if (run > 5) score++; } else { color = c; run = 1; }
                }
                for (let i = 0; i + 11 <= size; i++) { const part = history.slice(i, i + 11); if (part === '10111010000' || part === '00001011101') score += 40; }
            };
            for (let i = 0; i < size; i++) { line(x => grid[i][x]); line(y => grid[y][i]); }
            for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
                if (grid[y][x]) dark++;
                if (x && y && grid[y][x] === grid[y - 1][x] && grid[y][x] === grid[y][x - 1] && grid[y][x] === grid[y - 1][x - 1]) score += 3;
            }
            return score + Math.floor(Math.abs(dark * 20 - size * size * 10) / (size * size)) * 10;
        };
        let best = forcedMask;
        if (best == null) {
            let low = Infinity;
            for (let mask = 0; mask < 8; mask++) { applyMask(mask); format(mask); const p = penalty(); if (p < low) { low = p; best = mask; } applyMask(mask); }
        }
        applyMask(best); format(best);
        return grid;
    }
    let qrSaved = {};
    function qrGrid(text) {
        if (qrSaved.text !== text) qrSaved = { text, grid: qrMatrix(text) };
        return qrSaved.grid;
    }
    // Dark modules merged into rectangles: [x, y, w, h].
    function qrRects(grid) {
        const n = grid.length, used = grid.map(row => row.map(() => false)), out = [];
        for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
            if (!grid[y][x] || used[y][x]) continue;
            let w = 1, h = 1;
            while (x + w < n && grid[y][x + w] && !used[y][x + w]) w++;
            grow: while (y + h < n) { for (let i = 0; i < w; i++) if (!grid[y + h][x + i] || used[y + h][x + i]) break grow; h++; }
            for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) used[y + j][x + i] = true;
            out.push([x, y, w, h]);
        }
        return out;
    }

    // ---------------------------------------------------------------- text
    let measureContext = null;
    const widths = new Map(), metrics = new Map();
    function resetMeasurements() { widths.clear(); metrics.clear(); }
    function measurer() {
        if (!measureContext && typeof document !== 'undefined') measureContext = document.createElement('canvas').getContext('2d');
        return measureContext;
    }
    const fontSpec = (s, size = s.fontSize) => (s.italic ? 'italic ' : '') + s.weight + ' ' + size + 'px ' + s.font;
    const graphemes = text => typeof Intl !== 'undefined' && Intl.Segmenter ? Array.from(new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text), s => s.segment) : Array.from(text);
    function setFont(c, s) {
        c.font = fontSpec(s);
        if ('textRendering' in c) c.textRendering = 'geometricPrecision';
        if ('letterSpacing' in c) c.letterSpacing = '0px';
    }
    function textWidth(text, s) {
        if (!text) return 0;
        const key = fontSpec(s) + '|' + text;
        let w = widths.get(key);
        if (w == null) {
            const c = measurer();
            if (c) { setFont(c, s); w = c.measureText(text).width; } else w = Array.from(text).length * s.fontSize * .55;
            if (widths.size > 20000) widths.clear();
            widths.set(key, w);
        }
        return s.letterSpacing ? w + graphemes(text).length * s.letterSpacing : w;
    }
    function fontMetrics(s) {
        const key = fontSpec(s);
        let m = metrics.get(key);
        if (!m) {
            const c = measurer();
            if (c) {
                setFont(c, s);
                const t = c.measureText('Mg');
                m = { up: t.fontBoundingBoxAscent ?? s.fontSize * .95, down: t.fontBoundingBoxDescent ?? s.fontSize * .25 };
            } else m = { up: s.fontSize * .95, down: s.fontSize * .25 };
            metrics.set(key, m);
        }
        return m;
    }
    const NO_SPACES = /[\u0E00-\u0EFF\u1000-\u109F\u1780-\u17FF]/, WIDE = /[\u2E80-\u9FFF\uAC00-\uD7AF\uF900-\uFAFF\uFF00-\uFFEF]/;
    function tokens(text) {
        const out = [];
        for (const part of text.match(/\s+|[^\s]+/g) || []) {
            if (NO_SPACES.test(part) && typeof Intl !== 'undefined' && Intl.Segmenter) out.push(...Array.from(new Intl.Segmenter(undefined, { granularity: 'word' }).segment(part), s => s.segment));
            else if (WIDE.test(part)) out.push(...part.match(/[^\u2E80-\u9FFF\uAC00-\uD7AF\uF900-\uFAFF\uFF00-\uFFEF]+|[\u2E80-\u9FFF\uAC00-\uD7AF\uF900-\uFAFF\uFF00-\uFFEF][\u3001\u3002\uFF0C\uFF01\uFF1F\uFF1A\uFF1B\u300D\u300F\uFF09]*/g));
            else out.push(...part.split(/(?<=[^\s-]-)(?=[^\s-])/));
        }
        return out;
    }
    function layoutText(text, s, maxWidth) {
        const lines = [], width = Math.max(1, maxWidth);
        for (const paragraph of text.split('\n')) {
            let line = '', used = 0;
            const end = () => { const t = line.replace(/\s+$/, ''); lines.push({ text: t, width: textWidth(t, s) }); line = ''; used = 0; };
            for (const token of tokens(paragraph)) {
                const w = textWidth(token, s), blank = /^\s+$/.test(token);
                if (blank) { line += token; used += w; continue; }
                if (used + w <= width + .01) { line += token; used += w; continue; }
                if (line.trim()) end();
                if (used + w <= width + .01) { line += token; used += w; continue; }
                for (const g of graphemes(token)) {
                    const gw = textWidth(g, s);
                    if (line && used + gw > width + .01) end();
                    line += g; used += gw;
                }
            }
            end();
        }
        return { lines, height: lines.length * s.fontSize * s.lineHeight };
    }
    const RTL = /^[^A-Za-z\u00C0-\u02AF\u0370-\u058F\u0900-\uFAFF]*[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/;
    function textOp(text, s, x, y, width, color, clip) {
        const layout = layoutText(text, s, width), step = s.fontSize * s.lineHeight, f = fontMetrics(s);
        const base = (step - f.up - f.down) / 2 + f.up;
        const left = s.align === 'center' ? x + width / 2 : s.align === 'right' ? x + width : x;
        return {
            kind: 'text', align: s.align, font: s.font, fontSize: s.fontSize, weight: s.weight, italic: s.italic, letterSpacing: s.letterSpacing, color, clip,
            lines: layout.lines.map((l, i) => ({ text: l.text, x: left, y: y + base + i * step, width: l.width, rtl: RTL.test(l.text) })), height: layout.height
        };
    }

    // ---------------------------------------------------------------- normalizing untrusted data
    const HEADS = ['none', 'arrow', 'dot'], STYLES = ['solid', 'dashed', 'dotted'], CHARTS = ['bar', 'line', 'pie'];
    const WEIGHTS = [300, 400, 500, 600, 700];
    const TYPES = ['shape', 'line', 'text', 'stroke', 'image', 'icon', 'sticky', 'table', 'chart', 'qr', 'group'];
    const HAS_WORDS = ['text', 'shape', 'sticky', 'table', 'chart'];
    function shadowOf(value) {
        if (value === true) value = {};
        return isObject(value) ? { color: hex(value.color, '#1B1238'), opacity: num(value.opacity, .25, 0, 1), blur: num(value.blur, 24, 0, 2000), distance: num(value.distance, 10, 0, 5000), angle: num(value.angle, 90, -3600, 3600) } : null;
    }
    function words(o, s, size, weight, color, align, valign) {
        o.font = fontName(s.font);
        o.fontSize = num(s.fontSize, size, 1, 20000);
        o.weight = oneOf(Math.round(num(s.weight, weight) / 100) * 100, WEIGHTS, weight);
        o.italic = s.italic === true;
        o.align = oneOf(s.align, ['left', 'center', 'right'], align);
        if (valign) o.valign = oneOf(s.valign, ['top', 'middle', 'bottom'], valign);
        o.lineHeight = num(s.lineHeight, 1.25, .5, 5);
        o.letterSpacing = num(s.letterSpacing, 0, -1000, 1000);
        o.color = hex(s.color, color);
    }
    function outlineStyle(o, s, color, width) {
        o.stroke = s.stroke === 'none' ? 'none' : hex(s.stroke, color);
        o.strokeWidth = num(s.strokeWidth, width, 0, 5000);
        o.strokeStyle = oneOf(s.strokeStyle, STYLES, 'solid');
    }
    function normalizeObject(s, used, depth = 0) {
        if (!isObject(s) || depth > 60) return null;
        let type = str(s.type);
        if (type === 'arrow') { type = 'line'; s = { endHead: 'arrow', ...s }; }
        const shapeType = Object.prototype.hasOwnProperty.call(SHAPES, type);
        if (shapeType) type = 'shape';
        if (!TYPES.includes(type)) return null;
        let id = typeof s.id === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(s.id) ? s.id : '';
        if (!id || used.has(id)) id = newId();
        used.add(id);
        const o = { id, type, x: num(s.x, 0), y: num(s.y, 0), w: num(s.w, 200, 0), h: num(s.h, 200, 0), rotation: angleOf(num(s.rotation, 0, -1e5, 1e5)), opacity: num(s.opacity, 1, 0, 1) };
        if (typeof s.name === 'string' && s.name.trim()) o.name = cleanText(s.name).trim();
        if (s.locked === true) o.locked = true;
        if (s.hidden === true) o.hidden = true;
        o.shadow = shadowOf(s.shadow);
        if (type !== 'line' && type !== 'stroke' && type !== 'group') { o.w = Math.max(1, o.w); o.h = Math.max(1, o.h); }
        if (type === 'shape' || type === 'image' || type === 'icon' || type === 'stroke') { o.flipX = s.flipX === true; o.flipY = s.flipY === true; }
        if (type === 'shape') {
            o.shape = shapeType ? s.type : Object.prototype.hasOwnProperty.call(SHAPES, str(s.shape)) ? s.shape : 'rect';
            o.fill = paint(s.fill, '#8F5CFF');
            outlineStyle(o, s, 'none', 4);
            o.radius = num(s.radius, 0, 0);
            o.points = Math.round(num(s.points, o.shape === 'gear' ? 10 : 5, 3, 1000));
            o.inner = num(s.inner, o.shape === 'ring' ? .62 : o.shape === 'gear' ? .36 : .45, .05, .98);
            o.text = cleanText(s.text);
            words(o, s, 32, 400, '#FFFFFF', 'center', 'middle');
        } else if (type === 'line') {
            o.h = 0;
            outlineStyle(o, s, '#1D2433', 4);
            if (o.stroke === 'none') o.stroke = '#1D2433';
            o.strokeWidth = Math.max(.1, o.strokeWidth);
            o.startHead = oneOf(s.startHead, HEADS, 'none');
            o.endHead = oneOf(s.endHead, HEADS, 'none');
        } else if (type === 'text') {
            o.text = cleanText(s.text);
            o.fill = paint(s.fill, 'none');
            o.radius = num(s.radius, 0, 0);
            words(o, s, 40, 400, '#1D2433', 'left');
        } else if (type === 'stroke') {
            const p = Array.isArray(s.points) ? s.points : [];
            o.points = [];
            for (let i = 0; i + 2 < p.length; i += 3) {
                const x = num(p[i], null, 0, 1), y = num(p[i + 1], null, 0, 1);
                if (x != null && y != null) o.points.push(x, y, num(p[i + 2], .5, 0, 1));
            }
            if (!o.points.length) return null;
            o.stroke = hex(s.stroke, '#1D2433');
            o.strokeWidth = num(s.strokeWidth, 8, .1, 5000);
            o.highlighter = s.highlighter === true;
        } else if (type === 'image') {
            o.asset = str(s.asset);
            if (!o.asset) return null;
            o.naturalWidth = num(s.naturalWidth, o.w, 1); o.naturalHeight = num(s.naturalHeight, o.h, 1);
            o.fit = oneOf(s.fit, ['cover', 'contain'], 'cover');
            o.radius = num(s.radius, 0, 0);
            outlineStyle(o, s, 'none', 4);
        } else if (type === 'icon') {
            o.glyph = /^[a-z0-9_]+$/.test(str(s.glyph)) ? s.glyph : 'star_shine';
            o.color = hex(s.color, '#8F5CFF');
        } else if (type === 'sticky') {
            o.text = cleanText(s.text);
            o.fill = paint(s.fill, '#FFE58A');
            o.radius = num(s.radius, 12, 0);
            words(o, s, 32, 400, '#3A2F0B', 'left', 'top');
        } else if (type === 'table') {
            const rows = Array.isArray(s.cells) ? s.cells.filter(Array.isArray) : [], cols = rows.reduce((n, r) => Math.max(n, r.length), 0);
            o.cells = rows.length && cols ? rows.map(r => Array.from({ length: cols }, (_, i) => cleanText(r[i]))) : [['']];
            o.header = s.header !== false;
            o.fill = paint(s.fill, '#FFFFFF');
            o.headerFill = hex(s.headerFill, '#E9E0FF');
            o.headerColor = hex(s.headerColor, '#2A1760');
            o.radius = num(s.radius, 0, 0);
            outlineStyle(o, s, '#CFC6E6', 2);
            words(o, s, 28, 400, '#1D2433', 'left');
        } else if (type === 'chart') {
            o.chart = oneOf(s.chart, CHARTS, 'bar');
            o.data = cleanText(s.data);
            o.fill = hex(solid(s.fill), '#8F5CFF');
            words(o, s, 28, 400, '#1D2433', 'center');
        } else if (type === 'qr') {
            o.text = cleanText(s.text);
            o.color = hex(s.color, '#1D2433');
            o.fill = hex(solid(s.fill), s.fill === 'none' ? 'none' : '#FFFFFF');
            o.w = o.h = Math.min(o.w, o.h);
        } else if (type === 'group') {
            o.children = (Array.isArray(s.children) ? s.children : []).map(c => normalizeObject(c, used, depth + 1)).filter(Boolean);
            if (!o.children.length) return null;
        }
        return o;
    }
    const PRESETS = { presentation: [1920, 1080], square: [1080, 1080], story: [1080, 1920], a4: [794, 1123], letter: [816, 1056], card: [1050, 600], poster: [1728, 2304], banner: [1500, 500] };
    function normalizePage(page) {
        const s = isObject(page) ? page : {}, used = new Set();
        const bg = s.background === 'transparent' || s.background === 'none' ? 'transparent' : paint(s.background, '#FFFFFF');
        return {
            id: typeof s.id === 'string' && s.id ? s.id : newId(), name: cleanText(s.name), kind: '2d',
            width: num(s.width, 1920, 1, 1e5), height: num(s.height, 1080, 1, 1e5), background: bg,
            objects: (Array.isArray(s.objects) ? s.objects : []).map(o => normalizeObject(o, used)).filter(Boolean)
        };
    }
    function createPage(opts) {
        const s = isObject(opts) ? opts : {}, size = PRESETS[s.preset] || [];
        return normalizePage({ width: size[0], height: size[1], ...s, id: s.id || newId() });
    }

    // ---------------------------------------------------------------- sizes that follow the content
    function growHeight(o, h) {
        if (Math.abs(h - o.h) < .01) return false;
        const [dx, dy] = spin(0, (h - o.h) / 2, o.rotation), cy = o.y + o.h / 2 + dy;
        o.x += dx; o.h = h; o.y = cy - h / 2;
        return true;
    }
    const stickyPad = o => Math.min(o.w * .09, o.fontSize * .9);
    const cellPad = o => o.fontSize * .5;
    function tableRows(o) {
        const colW = o.w / o.cells[0].length, need = o.cells.map(r => Math.max(...r.map(c => layoutText(c, o, colW - 2 * cellPad(o)).height)) + 2 * cellPad(o));
        const total = need.reduce((a, b) => a + b, 0);
        if (total >= o.h) return need;
        // Raise the shortest rows first, so rows stay equal while there is room.
        const order = need.map((_, i) => i).sort((a, b) => need[b] - need[a]);
        let left = o.h, count = need.length;
        const out = [];
        for (const i of order) { out[i] = Math.max(need[i], left / count); left -= out[i]; count--; }
        return out;
    }
    function fitContent(o) {
        if (o.type === 'text') return growHeight(o, layoutText(o.text, o, o.w).height);
        if (o.type === 'sticky') { const p = stickyPad(o), h = layoutText(o.text, o, o.w - 2 * p).height + 2 * p; return h > o.h + .01 && growHeight(o, h); }
        if (o.type === 'table') { const h = tableRows(o).reduce((a, b) => a + b, 0); return h > o.h + .01 && growHeight(o, h); }
        if (o.type === 'group') {
            let changed = false;
            for (const child of o.children) changed = fitContent(child) || changed;
            if (changed) fitGroup(o);
            return changed;
        }
        return false;
    }
    // Shrinks or grows a group to its children without moving them on the page.
    function fitGroup(group) {
        const b = boundsOf(group.children.flatMap(c => corners(objectMatrix(c), c.w, c.h)));
        const [cx, cy] = apply(objectMatrix(group), b.x + b.w / 2, b.y + b.h / 2);
        for (const c of group.children) { c.x -= b.x; c.y -= b.y; }
        Object.assign(group, { x: cx - b.w / 2, y: cy - b.h / 2, w: b.w, h: b.h });
    }
    function bakeChild(child, group) {
        const c = clone(child), [x, y] = apply(objectMatrix(group), c.x + c.w / 2, c.y + c.h / 2);
        c.x = x - c.w / 2; c.y = y - c.h / 2; c.rotation = angleOf(c.rotation + group.rotation); c.opacity *= group.opacity;
        return c;
    }
    // Scales an object around the origin of its parent. k scales type, lines, and corners.
    function scaleObject(o, sx, sy, k = Math.min(sx, sy)) {
        const cx = (o.x + o.w / 2) * sx, cy = (o.y + o.h / 2) * sy;
        if (o.type === 'line') {
            const c = Math.cos(o.rotation * RAD) * o.w * sx, s = Math.sin(o.rotation * RAD) * o.w * sy;
            o.w = Math.hypot(c, s); if (o.w > 1e-6) o.rotation = Math.atan2(s, c) / RAD;
            o.strokeWidth = Math.max(.1, o.strokeWidth * k);
        } else {
            const c = Math.cos(o.rotation * RAD), s = Math.sin(o.rotation * RAD);
            const kw = Math.hypot(c * sx, s * sy), kh = Math.hypot(s * sx, c * sy);
            sizeObject(o, o.w * kw, o.h * kh, Math.abs(kw - kh) < 1e-9 ? kw : k);
        }
        o.x = cx - o.w / 2; o.y = cy - o.h / 2;
    }
    function sizeObject(o, w, h, k = 1) {
        const sx = o.w ? w / o.w : 1, sy = o.h ? h / o.h : 1;
        if (o.type === 'group') for (const c of o.children) scaleObject(c, sx, sy, k);
        if (o.type === 'icon' || o.type === 'qr') w = h = Math.min(w, h);
        const least = o.type === 'group' || o.type === 'stroke' ? 0 : 1;
        o.w = Math.max(least, w); o.h = Math.max(least, h);
        for (const key of ['fontSize', 'strokeWidth', 'radius', 'letterSpacing']) if (typeof o[key] === 'number') o[key] = key === 'letterSpacing' ? o[key] * k : Math.max(key === 'radius' ? 0 : .1, o[key] * k);
        if (o.shadow) { o.shadow.blur *= k; o.shadow.distance *= k; }
    }

    // ---------------------------------------------------------------- draw nodes
    // node = { m, opacity, shadow, clip: { w, h, radius }, items: [op | node] }
    const strokeOf = o => o.stroke && o.stroke !== 'none' && o.strokeWidth > 0 ? {
        color: o.stroke, width: o.strokeWidth,
        dash: o.strokeStyle === 'dashed' ? [o.strokeWidth * 3, o.strokeWidth * 2] : o.strokeStyle === 'dotted' ? [.01, o.strokeWidth * 2] : null,
        cap: o.strokeStyle === 'dotted' ? 'round' : 'butt'
    } : null;
    const pathOp = (d, fill, box, extra) => ({ kind: 'path', d, fill: fill || 'none', stroke: null, box, ...extra });
    function buildNode(o, env) {
        const node = { m: objectMatrix(o), opacity: o.opacity, shadow: o.shadow, items: [], id: o.id }, box = [0, 0, o.w, o.h], flip = o.flipX || o.flipY ? [o.flipX ? -1 : 1, 0, 0, o.flipY ? -1 : 1, o.flipX ? o.w : 0, o.flipY ? o.h : 0] : null;
        const editing = env.editing && env.editing.id === o.id ? env.editing : null, add = (...ops) => node.items.push(...ops);
        if (o.type === 'group') { for (const c of o.children) if (!c.hidden) add(buildNode(c, env)); }
        else if (o.type === 'shape') {
            add(pathOp(shapePath(o), o.fill, box, { stroke: strokeOf(o), flip, evenodd: true }));
            if (o.text && !editing) { const b = wordBox(o); add(textOp(o.text, o, b.x, b.y, b.w, o.color)); }
        } else if (o.type === 'line') add(...lineOps(o));
        else if (o.type === 'text') {
            if (o.fill !== 'none') { const p = o.fontSize * .35; add(pathOp(roundRect(-p, -p * .6, o.w + 2 * p, o.h + 1.2 * p, o.radius), o.fill, [-p, -p * .6, o.w + 2 * p, o.h + 1.2 * p])); }
            if (o.text && !editing) add(textOp(o.text, o, 0, 0, o.w, o.color));
        } else if (o.type === 'stroke') {
            add(pathOp(penRuns(o).flatMap(polygon), o.stroke, box, { flip }));
            if (o.highlighter) node.opacity *= .5;
        } else if (o.type === 'image') {
            const known = env.asset(o.asset), k = Math[o.fit === 'cover' ? 'max' : 'min'](o.w / o.naturalWidth, o.h / o.naturalHeight), w = o.naturalWidth * k, h = o.naturalHeight * k;
            if (known) add({ kind: 'image', asset: o.asset, w: o.w, h: o.h, dest: [(o.w - w) / 2, (o.h - h) / 2, w, h], radius: o.radius, flip });
            else { const s = Math.min(o.w, o.h) * .4; add(pathOp(roundRect(0, 0, o.w, o.h, o.radius), '#E6E1F2', box), { kind: 'icon', glyph: 'image', x: (o.w - s) / 2, y: (o.h - s) / 2, size: s, color: '#7A6F99' }); }
            const line = strokeOf(o);
            if (line) add(pathOp(roundRect(0, 0, o.w, o.h, o.radius), 'none', box, { stroke: line }));
        } else if (o.type === 'icon') { const s = Math.min(o.w, o.h); add({ kind: 'icon', glyph: o.glyph, x: (o.w - s) / 2, y: (o.h - s) / 2, size: s, color: o.color, flip }); }
        else if (o.type === 'sticky') {
            const f = Math.min(o.w, o.h) * .14, r = Math.min(o.radius, Math.min(o.w, o.h) / 2 - f / 2), k = r * (1 - K);
            add(pathOp([['M', r, 0], ['L', o.w - r, 0], ['C', o.w - k, 0, o.w, k, o.w, r], ['L', o.w, o.h - f], ['L', o.w - f, o.h], ['L', r, o.h], ['C', k, o.h, 0, o.h - k, 0, o.h - r], ['L', 0, r], ['C', 0, k, k, 0, r, 0], ['Z']], o.fill, box));
            add(pathOp(polygon([[o.w, o.h - f], [o.w - f, o.h - f], [o.w - f, o.h]]), shade(solid(o.fill), -.16), box));
            if (o.text && !editing) { const b = wordBox(o); add(textOp(o.text, o, b.x, b.y, b.w, o.color)); }
        } else if (o.type === 'table') tableItems(o, node, editing);
        else if (o.type === 'chart') chartItems(o, node);
        else if (o.type === 'qr') {
            const grid = o.text ? qrGrid(o.text) : null;
            if (o.fill !== 'none') add(pathOp(roundRect(0, 0, o.w, o.h, 0), o.fill, box));
            if (grid) { const s = o.w / (grid.length + 8), e = s * .01; add(pathOp(qrRects(grid).flatMap(([x, y, w, h]) => roundRect((x + 4) * s, (y + 4) * s, w * s + e, h * s + e, 0)), o.color, box)); }
            else add({ kind: 'icon', glyph: 'qr_code_2', x: o.w * .15, y: o.h * .15, size: o.w * .7, color: '#8A829E' });
        }
        return node;
    }
    function wordBox(o) {
        let x, y, w, h;
        if (o.type === 'shape') {
            const b = (SHAPES[o.shape] || SHAPES.rect).box, p = Math.min(o.fontSize * .5, o.w * .08, o.h * .1);
            [x, y, w, h] = b ? [b[0] * o.w, b[1] * o.h, b[2] * o.w, b[3] * o.h] : [p, p, o.w - 2 * p, o.h - 2 * p];
        } else if (o.type === 'sticky') { const p = stickyPad(o); [x, y, w, h] = [p, p, o.w - 2 * p, o.h - 2 * p]; } else [x, y, w, h] = [0, 0, o.w, o.h];
        const height = layoutText(o.text, o, w).height;
        if (o.valign === 'middle') y += (h - height) / 2; else if (o.valign === 'bottom') y += h - height;
        return { x, y, w, h: height };
    }
    function shade(color, amount) {
        const n = parseInt(color.slice(1), 16), f = v => clamp(Math.round(amount < 0 ? v * (1 + amount) : v + (255 - v) * amount), 0, 255);
        return '#' + [n >> 16, n >> 8 & 255, n & 255].map(v => f(v).toString(16).padStart(2, '0')).join('').toUpperCase();
    }
    function lineOps(o) {
        const s = o.strokeWidth, size = Math.min(Math.max(s * 3.6, 8), Math.max(o.w, s * 3.6)), box = [0, -s / 2, o.w, s], ops = [], stroke = strokeOf(o) || { color: o.stroke, width: s, dash: null, cap: 'butt' };
        const trim = head => head === 'arrow' ? size * .7 : 0;
        const a = trim(o.startHead), b = Math.max(a, o.w - trim(o.endHead));
        if (b > a) ops.push(pathOp([['M', a, 0], ['L', b, 0]], 'none', box, { stroke: { ...stroke, cap: stroke.dash && stroke.cap !== 'round' ? 'butt' : o.startHead === 'none' && o.endHead === 'none' ? 'round' : stroke.cap } }));
        const head = (x, dir, kind) => {
            if (kind === 'arrow') ops.push(pathOp(polygon([[x, 0], [x - dir * size, -size * .5], [x - dir * size * .78, 0], [x - dir * size, size * .5]]), o.stroke, box));
            if (kind === 'dot') ops.push(pathOp(ellipse(x, 0, s * 1.5, s * 1.5), o.stroke, box));
        };
        head(0, -1, o.startHead); head(o.w, 1, o.endHead);
        return ops;
    }
    function tableCells(o) {
        const heights = tableRows(o), colW = o.w / o.cells[0].length, p = cellPad(o), out = [];
        let y = 0;
        o.cells.forEach((row, r) => { row.forEach((text, c) => out.push({ r, c, text, x: c * colW, y, w: colW, h: heights[r], pad: p, head: o.header && r === 0 })); y += heights[r]; });
        return out;
    }
    function tableItems(o, node, editing) {
        const cells = tableCells(o), cols = o.cells[0].length, box = [0, 0, o.w, o.h], inner = { m: IDENTITY, opacity: 1, items: [], clip: { w: o.w, h: o.h, radius: o.radius } }, line = strokeOf(o);
        if (o.fill !== 'none') inner.items.push(pathOp(roundRect(0, 0, o.w, o.h, 0), o.fill, box));
        if (o.header) inner.items.push(pathOp(roundRect(0, 0, o.w, cells[0].h, 0), o.headerFill, box));
        if (line) {
            const d = [];
            for (let c = 1; c < cols; c++) d.push(['M', c * o.w / cols, 0], ['L', c * o.w / cols, o.h]);
            for (let r = 1; r < o.cells.length; r++) { const y = cells[r * cols].y; d.push(['M', 0, y], ['L', o.w, y]); }
            if (d.length) inner.items.push(pathOp(d, 'none', box, { stroke: line }));
        }
        for (const cell of cells) {
            if (!cell.text || (editing && editing.r === cell.r && editing.c === cell.c)) continue;
            const w = cell.w - 2 * cell.pad, h = layoutText(cell.text, o, w).height;
            inner.items.push(textOp(cell.text, o, cell.x + cell.pad, cell.y + (cell.h - h) / 2, w, cell.head ? o.headerColor : o.color));
        }
        node.items.push(inner);
        if (line) node.items.push(pathOp(roundRect(0, 0, o.w, o.h, o.radius), 'none', box, { stroke: line }));
    }

    // Charts: one hue for one series; pies use a fixed, color-blind checked order with names beside the colors.
    const SERIES = ['#257DE0', '#F47230', '#00B894', '#F2A600', '#EE7FAC', '#008A17', '#6A4CE2', '#EC4647'];
    function chartData(text) {
        return text.split('\n').map(line => {
            const m = line.match(/^(.*?)[\s]*[,;:\t][\s]*([^,;:\t]*)$/), raw = m ? m[2] : line, value = Number(raw.replace(/[^0-9.+\-e]/gi, '') || NaN);
            return Number.isFinite(value) && Math.abs(value) < 1e15 ? { label: m ? m[1].trim() : '', value } : null;
        }).filter(Boolean);
    }
    function niceStep(range, count) {
        const raw = range / count || 1, p = 10 ** Math.floor(Math.log10(raw)), f = raw / p;
        return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p;
    }
    const valueLabel = v => { const a = Math.abs(v); return a >= 1e9 ? round(v / 1e9, 1) + 'B' : a >= 1e6 ? round(v / 1e6, 1) + 'M' : a >= 1e4 ? round(v / 1e3, 1) + 'K' : String(round(v, 2)); };
    function shorten(text, s, width) {
        if (textWidth(text, s) <= width) return text;
        const parts = graphemes(text);
        while (parts.length > 1 && textWidth(parts.join('') + '\u2026', s) > width) parts.pop();
        return textWidth(parts.join('') + '\u2026', s) <= width ? parts.join('').trimEnd() + '\u2026' : '';
    }
    function chartItems(o, node) {
        const data = chartData(o.data), box = [0, 0, o.w, o.h], fs = o.fontSize, ink = { ...o, lineHeight: 1.2 }, row = fs * 1.2, add = op => node.items.push(op);
        const label = (text, x, y, w, align) => { const s = { ...ink, align }, t = shorten(text, s, w); if (t) add(textOp(t, s, x, y, w + 1, o.color)); };
        if (!data.length) { const s = Math.min(o.w, o.h) * .5; add({ kind: 'icon', glyph: 'bar_chart', x: (o.w - s) / 2, y: (o.h - s) / 2, size: s, color: '#8A829E' }); return; }
        if (o.chart === 'pie') {
            const slices = data.filter(d => d.value > 0), total = slices.reduce((a, d) => a + d.value, 0);
            if (!total) return;
            const legendW = Math.min(o.w * .5, Math.max(...slices.map(d => textWidth(d.label + '  100%', ink))) + fs * 1.6), side = o.w - legendW > fs * 2;
            const size = Math.max(1, Math.min(o.h, side ? o.w - legendW - fs : o.w)), r = size / 2, cx = r, cy = o.h / 2, gap = Math.max(2, size * .008);
            let a = -90;
            slices.forEach((d, i) => {
                const sweep = d.value / total * 360, color = i < SERIES.length ? SERIES[i] : shade(SERIES[i % SERIES.length], Math.floor(i / SERIES.length) % 2 ? .35 : -.35);
                const cut = slices.length > 1 ? Math.min(sweep / 3, gap / 2 / r / RAD) : 0, cutIn = slices.length > 1 ? Math.min(sweep / 3, gap / 2 / (r * .58) / RAD) : 0;
                if (slices.length === 1) add(pathOp(ellipse(cx, cy, r, r).concat(ellipse(cx, cy, r * .58, r * .58, true)), color, box, { evenodd: true }));
                else add(pathOp(arc(cx, cy, r, r, a + cut, a + sweep - cut, 'M').concat(arc(cx, cy, r * .58, r * .58, a + sweep - cutIn, a + cutIn, 'L'), [['Z']]), color, box));
                a += sweep;
                if (side) {
                    const step = Math.min(fs * 1.7, o.h / slices.length), y = cy + (i - slices.length / 2) * step, x = size + fs, dot = fs * .6, share = round(d.value / total * 100, 0) + '%', sw = textWidth(share, ink);
                    if (step < fs * .7) return;
                    add(pathOp(roundRect(x, y + (step - dot) / 2, dot, dot, dot * .3), color, box));
                    const left = x + dot * 1.6, room = o.w - left - sw - fs * .4;
                    label(d.label, left, y + (step - row) / 2, Math.max(0, room), 'left');
                    label(share, o.w - sw - 1, y + (step - row) / 2, sw + 1, 'right');
                }
            });
            return;
        }
        const top = Math.max(0, ...data.map(d => d.value)), low = Math.min(0, ...data.map(d => d.value)), step = niceStep(top - low || 1, 4);
        const max = Math.ceil(top / step - 1e-9) * step || (low < 0 ? 0 : step), min = Math.floor(low / step + 1e-9) * step, ticks = [];
        for (let i = Math.round(min / step); i <= Math.round(max / step); i++) ticks.push(i * step);
        const axisW = Math.max(...ticks.map(v => textWidth(valueLabel(v), ink))) + fs * .6, plotX = axisW, plotY = row * 1.2, plotW = Math.max(1, o.w - axisW), plotH = Math.max(1, o.h - row * (low < 0 ? 3.6 : 2.6)), yOf = v => plotY + plotH * (max - v) / (max - min || 1), thin = Math.max(1, fs * .05);
        const grid = ticks.flatMap(v => [['M', plotX, yOf(v)], ['L', o.w, yOf(v)]]);
        node.items.push({ m: IDENTITY, opacity: .16, items: [pathOp(grid, 'none', box, { stroke: { color: o.color, width: thin, cap: 'butt' } })] });
        ticks.forEach(v => label(valueLabel(v), 0, yOf(v) - row / 2, axisW - fs * .55, 'right'));
        const band = plotW / data.length, centers = data.map((_, i) => plotX + band * (i + .5));
        if (o.chart === 'bar') data.forEach((d, i) => {
            const w = Math.max(1, Math.min(band * .62, fs * 4)), x = centers[i] - w / 2, y0 = yOf(0), y = yOf(d.value), h = Math.abs(y - y0), r = Math.min(w / 2, h, fs * .3), k = r * (1 - K), up = d.value >= 0 ? 1 : -1;
            if (h > .01) add(pathOp([['M', x, y0], ['L', x, y + up * r], ['C', x, y + up * k, x + k, y, x + r, y], ['L', x + w - r, y], ['C', x + w - k, y, x + w, y + up * k, x + w, y + up * r], ['L', x + w, y0], ['Z']], o.fill, box));
            label(valueLabel(d.value), centers[i] - band / 2, up > 0 ? y - row * 1.05 : y + row * .05, band, 'center');
        });
        else {
            const w = Math.max(2, fs * .14), pts = data.map((d, i) => [centers[i], yOf(d.value)]);
            if (pts.length > 1) add(pathOp(pts.map((p, i) => [i ? 'L' : 'M', ...p]), 'none', box, { stroke: { color: o.fill, width: w, cap: 'round', join: 'round' } }));
            pts.forEach((p, i) => { add(pathOp(ellipse(p[0], p[1], w * 1.9, w * 1.9), o.fill, box)); label(valueLabel(data[i].value), p[0] - band / 2, p[1] - row * 1.05 - w * 1.9, band, 'center'); });
        }
        data.forEach((d, i) => label(d.label, centers[i] - band * .48, plotY + plotH + row * (low < 0 ? 1.3 : .3), band * .96, 'center'));
    }
    const lineEnds = (angle, [x, y, w, h]) => {
        const c = Math.cos(angle * RAD), s = Math.sin(angle * RAD), l = (Math.abs(w * c) + Math.abs(h * s)) / 2, cx = x + w / 2, cy = y + h / 2;
        return [cx - c * l, cy - s * l, cx + c * l, cy + s * l];
    };
    const iconBaseline = op => [op.x + op.size / 2, op.y + op.size];

    // ---------------------------------------------------------------- SVG back end
    const pathData = d => d.map(c => c[0] + c.slice(1).map(fmt).join(' ')).join('');
    const matrixText = m => 'matrix(' + m.map((v, i) => String(round(v, i < 4 ? 6 : 3))).join(',') + ')';
    function svgPaint(value, box, env, defs) {
        if (!isObject(value)) return esc(value);
        const id = env.prefix + (env.count++), [x1, y1, x2, y2] = lineEnds(value.angle, box);
        defs.push(`<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${fmt(x1)}" y1="${fmt(y1)}" x2="${fmt(x2)}" y2="${fmt(y2)}"><stop offset="0" stop-color="${esc(value.from)}"/><stop offset="1" stop-color="${esc(value.to)}"/></linearGradient>`);
        return `url(#${id})`;
    }
    function svgOp(op, env) {
        const defs = [], flip = op.flip ? ` transform="${matrixText(op.flip)}"` : '';
        let out = '';
        if (op.kind === 'path') {
            const s = op.stroke;
            out = `<path d="${pathData(op.d)}" fill="${svgPaint(op.fill, op.box, env, defs)}"${op.evenodd ? ' fill-rule="evenodd"' : ''}${s ? ` stroke="${esc(s.color)}" stroke-width="${fmt(s.width)}" stroke-miterlimit="4"${s.dash ? ` stroke-dasharray="${s.dash.map(fmt).join(' ')}"` : ''} stroke-linecap="${s.cap || 'butt'}" stroke-linejoin="${s.join || 'miter'}"` : ''}${flip}/>`;
        } else if (op.kind === 'text') {
            const spans = op.lines.filter(l => l.text).map(l => {
                const anchor = op.align === 'center' ? 'middle' : (op.align === 'right') !== l.rtl ? 'end' : 'start';
                return `<tspan x="${fmt(l.x)}" y="${fmt(l.y)}"${anchor === 'start' ? '' : ` text-anchor="${anchor}"`}${l.rtl ? ' direction="rtl"' : ''}>${esc(l.text)}</tspan>`;
            }).join('');
            // direction has no effect on tspan in some browsers, so right-to-left lines get their own text element.
            const attrs = `xml:space="preserve" font-family="${esc(op.font)}" font-size="${fmt(op.fontSize)}" font-weight="${op.weight}"${op.italic ? ' font-style="italic"' : ''}${op.letterSpacing ? ` letter-spacing="${fmt(op.letterSpacing)}"` : ''} fill="${esc(op.color)}" text-rendering="geometricPrecision" style="white-space:pre"`;
            out = op.lines.some(l => l.rtl)
                ? op.lines.filter(l => l.text).map(l => `<text ${attrs} x="${fmt(l.x)}" y="${fmt(l.y)}" text-anchor="${op.align === 'center' ? 'middle' : (op.align === 'right') !== l.rtl ? 'end' : 'start'}"${l.rtl ? ' direction="rtl"' : ''}>${esc(l.text)}</text>`).join('')
                : spans ? `<text ${attrs}>${spans}</text>` : '';
        } else if (op.kind === 'icon') {
            const picture = env.icon && env.icon(op);
            if (picture) out = `<image xlink:href="${esc(picture)}" x="${fmt(op.x)}" y="${fmt(op.y)}" width="${fmt(op.size)}" height="${fmt(op.size)}"/>`;
            else { const [x, y] = iconBaseline(op); out = `<text x="${fmt(x)}" y="${fmt(y)}" text-anchor="middle" font-family="${esc(ICON_FONT)}" font-size="${fmt(op.size)}" font-weight="400" fill="${esc(op.color)}" text-rendering="geometricPrecision" style="font-feature-settings:'liga'">${esc(op.glyph)}</text>`; }
            if (op.flip) out = `<g${flip}>${out}</g>`;
        } else if (op.kind === 'image') {
            const id = env.prefix + (env.count++), [x, y, w, h] = op.dest;
            defs.push(`<clipPath id="${id}"><path d="${pathData(roundRect(0, 0, op.w, op.h, op.radius))}"/></clipPath>`);
            out = `<g clip-path="url(#${id})"${flip}><image xlink:href="${esc(env.href(op.asset))}" x="${fmt(x)}" y="${fmt(y)}" width="${fmt(w)}" height="${fmt(h)}" preserveAspectRatio="none"/></g>`;
        }
        return (defs.length ? `<defs>${defs.join('')}</defs>` : '') + out;
    }
    const shadowOffset = s => [Math.cos(s.angle * RAD) * s.distance, Math.sin(s.angle * RAD) * s.distance];
    function svgNode(node, env) {
        let inner = node.items.map(item => item.items ? svgNode(item, env) : svgOp(item, env)).join(''), before = '';
        if (node.clip) {
            const id = env.prefix + (env.count++);
            before = `<defs><clipPath id="${id}"><path d="${pathData(roundRect(0, 0, node.clip.w, node.clip.h, node.clip.radius))}"/></clipPath></defs>`;
            inner = `<g clip-path="url(#${id})">${inner}</g>`;
        }
        const opacity = node.opacity < 1 ? ` opacity="${fmt(node.opacity)}"` : '';
        const body = `<g${node.m === IDENTITY ? '' : ` transform="${matrixText(node.m)}"`}${node.shadow ? '' : opacity}>${before}${inner}</g>`;
        if (!node.shadow) return body;
        const s = node.shadow, id = env.prefix + (env.count++), [dx, dy] = shadowOffset(s), b = nodeBounds(node, node.m), pad = s.blur * 2 + 2;
        const x = Math.min(b.x, b.x + dx - pad), y = Math.min(b.y, b.y + dy - pad), x2 = Math.max(b.x + b.w, b.x + b.w + dx + pad), y2 = Math.max(b.y + b.h, b.y + b.h + dy + pad);
        return `<defs><filter id="${id}" filterUnits="userSpaceOnUse" x="${fmt(x)}" y="${fmt(y)}" width="${fmt(x2 - x)}" height="${fmt(y2 - y)}" color-interpolation-filters="sRGB"><feDropShadow dx="${fmt(dx)}" dy="${fmt(dy)}" stdDeviation="${fmt(s.blur / 2)}" flood-color="${esc(s.color)}" flood-opacity="${fmt(s.opacity)}"/></filter></defs><g filter="url(#${id})"${opacity}>${body}</g>`;
    }
    // Generous bounds of everything a node draws, through matrix m.
    function nodeBounds(node, m) {
        const pts = [];
        const box = (n, x, y, w, h) => { for (const [px, py] of [[x, y], [x + w, y], [x + w, y + h], [x, y + h]]) pts.push(apply(n, px, py)); };
        const visit = (item, n) => {
            if (item.items) { for (const child of item.items) visit(child, child.items ? mul(n, child.m) : n); return; }
            if (item.kind === 'text') { for (const l of item.lines) { const x = l.x - (item.align === 'center' ? l.width / 2 : item.align === 'right' ? l.width : 0), f = item.fontSize; box(n, x - f * .3, l.y - f * 1.3, l.width + f * .6, f * 1.9); } }
            else if (item.kind === 'icon') box(n, item.x, item.y, item.size, item.size);
            else if (item.kind === 'image') box(n, 0, 0, item.w, item.h);
            else {
                const f = item.flip ? mul(n, item.flip) : n, p = item.stroke ? item.stroke.width * 2 : 0;
                let b = { x: 0, y: 0, w: 0, h: 0 };
                const at = []; for (const c of item.d) for (let i = 1; i < c.length; i += 2) at.push([c[i], c[i + 1]]);
                b = boundsOf(at); box(f, b.x - p, b.y - p, b.w + 2 * p, b.h + 2 * p);
            }
        };
        visit(node, m);
        return boundsOf(pts);
    }

    // ---------------------------------------------------------------- Canvas back end
    function tracePath(c, d) {
        c.beginPath();
        for (const p of d) {
            if (p[0] === 'M') c.moveTo(p[1], p[2]); else if (p[0] === 'L') c.lineTo(p[1], p[2]);
            else if (p[0] === 'C') c.bezierCurveTo(p[1], p[2], p[3], p[4], p[5], p[6]); else c.closePath();
        }
    }
    function canvasPaint(c, value, box) {
        if (!isObject(value)) return value;
        const g = c.createLinearGradient(...lineEnds(value.angle, box));
        g.addColorStop(0, value.from); g.addColorStop(1, value.to);
        return g;
    }
    function canvasOp(c, op, env) {
        c.save();
        if (op.flip) c.transform(...op.flip);
        if (op.kind === 'path') {
            tracePath(c, op.d);
            if (op.fill !== 'none') { c.fillStyle = canvasPaint(c, op.fill, op.box); c.fill(op.evenodd ? 'evenodd' : 'nonzero'); }
            if (op.stroke) {
                c.strokeStyle = op.stroke.color; c.lineWidth = op.stroke.width; c.miterLimit = 4; c.lineCap = op.stroke.cap || 'butt'; c.lineJoin = op.stroke.join || 'miter';
                c.setLineDash(op.stroke.dash || []); c.stroke();
            }
        } else if (op.kind === 'text') {
            setFont(c, op); c.fillStyle = op.color; c.textBaseline = 'alphabetic';
            const native = 'letterSpacing' in c;
            if (native) c.letterSpacing = op.letterSpacing + 'px';
            for (const l of op.lines) {
                if (!l.text) continue;
                c.direction = l.rtl ? 'rtl' : 'ltr';
                if (native || !op.letterSpacing) { c.textAlign = op.align; c.fillText(l.text, l.x, l.y); continue; }
                let x = l.x - (op.align === 'center' ? l.width / 2 : op.align === 'right' ? l.width : 0);
                c.textAlign = 'left';
                for (const g of graphemes(l.text)) { c.fillText(g, x, l.y); x += c.measureText(g).width + op.letterSpacing; }
            }
        } else if (op.kind === 'icon') {
            c.font = '400 ' + op.size + 'px ' + ICON_FONT; c.fillStyle = op.color; c.textAlign = 'center'; c.textBaseline = 'alphabetic'; c.direction = 'ltr';
            if ('letterSpacing' in c) c.letterSpacing = '0px';
            if ('textRendering' in c) c.textRendering = 'geometricPrecision';
            c.fillText(op.glyph, ...iconBaseline(op));
        } else if (op.kind === 'image') {
            const image = env.images.get(op.asset);
            tracePath(c, roundRect(0, 0, op.w, op.h, op.radius)); c.clip();
            c.imageSmoothingQuality = 'high';
            if (image) c.drawImage(image, ...op.dest);
        }
        c.restore();
    }
    function canvasNode(c, node, base, env) {
        const m = mul(base, node.m), s = node.shadow;
        const content = (target, at) => {
            target.save(); target.setTransform(...at);
            if (node.clip) { tracePath(target, roundRect(0, 0, node.clip.w, node.clip.h, node.clip.radius)); target.clip(); }
            for (const item of node.items) if (item.items) canvasNode(target, item, at, env); else { target.setTransform(...at); canvasOp(target, item, env); }
            target.restore();
        };
        if (!s && !(node.opacity < 1)) return content(c, m);
        const scale = Math.hypot(base[0], base[1]), off = s ? shadowOffset(s) : [0, 0];
        const dx = off[0] * base[0] + off[1] * base[2], dy = off[0] * base[1] + off[1] * base[3], pad = s ? s.blur * scale * 2 + 2 : 0;
        const b = nodeBounds(node, m), W = c.canvas.width, H = c.canvas.height;
        // Keep the parts outside the picture whose shadow falls inside it.
        const x1 = Math.floor(Math.max(b.x - 2, Math.min(0, -dx) - pad)), y1 = Math.floor(Math.max(b.y - 2, Math.min(0, -dy) - pad));
        const x2 = Math.ceil(Math.min(b.x + b.w + 2, Math.max(W, W - dx) + pad)), y2 = Math.ceil(Math.min(b.y + b.h + 2, Math.max(H, H - dy) + pad));
        if (x2 <= x1 || y2 <= y1) return;
        const layer = newCanvas(x2 - x1, y2 - y1), l = layer.getContext('2d');
        content(l, mul([1, 0, 0, 1, -x1, -y1], m));
        const draw = (target, x, y) => {
            target.save(); target.setTransform(1, 0, 0, 1, 0, 0);
            if (s) { target.shadowColor = rgba(s.color, s.opacity); target.shadowBlur = s.blur * scale; target.shadowOffsetX = dx; target.shadowOffsetY = dy; }
            target.drawImage(layer, x, y); target.restore();
        };
        if (node.opacity >= 1) draw(c, x1, y1);
        else {
            let source = layer, x = x1, y = y1;
            if (s) { source = newCanvas(W, H); draw(source.getContext('2d'), x1, y1); x = y = 0; }
            c.save(); c.setTransform(1, 0, 0, 1, 0, 0); c.globalAlpha *= node.opacity; c.drawImage(source, x, y); c.restore();
            if (source !== layer) source.width = source.height = 0;
        }
        layer.width = layer.height = 0;
    }
    const rgba = (color, a) => { const n = parseInt(color.slice(1), 16); return `rgba(${n >> 16},${n >> 8 & 255},${n & 255},${a})`; };
    function newCanvas(w, h) { const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c; }

    // ---------------------------------------------------------------- loading what a picture needs
    const pictures = new Map();
    function loadImage(source) {
        if (pictures.has(source)) return pictures.get(source);
        const task = new Promise(resolve => { const image = new Image(); image.onload = () => resolve(image); image.onerror = () => resolve(null); image.src = source; });
        if (pictures.size >= 60) pictures.delete(pictures.keys().next().value);
        pictures.set(source, task);
        return task;
    }
    const walk = (objects, visit) => { for (const o of objects) { if (o.hidden) continue; visit(o); if (o.children) walk(o.children, visit); } };
    async function loadImages(page, asset) {
        const images = new Map(), ids = new Set();
        walk(page.objects, o => { if (o.type === 'image') ids.add(o.asset); });
        await Promise.all([...ids].map(async id => { const source = asset(id), image = source && await loadImage(source); if (image) images.set(id, image); }));
        return images;
    }
    const withTimeout = (task, ms) => new Promise(resolve => { const timer = setTimeout(resolve, ms); Promise.resolve(task).catch(() => {}).then(() => { clearTimeout(timer); resolve(); }); });
    function fontRequests(objects) {
        const needs = new Map(), need = (spec, text) => needs.set(spec, (needs.get(spec) || '') + text);
        walk(objects, o => {
            if (HAS_WORDS.includes(o.type)) need((o.italic ? 'italic ' : '') + o.weight + ' 20px ' + o.font, (o.text || o.data || (o.cells || []).flat().join(' ') || 'A') + ' 0123456789%');
            if (['icon', 'image', 'qr', 'chart'].includes(o.type)) need('400 24px ' + ICON_FONT, o.glyph || 'image');
        });
        return needs;
    }
    async function loadFonts(objects) {
        if (!document.fonts || !document.fonts.load) return;
        const before = document.fonts.size;
        await withTimeout(Promise.all([...fontRequests(objects)].map(([spec, text]) => document.fonts.load(spec, [...new Set(text)].join('')).catch(() => {}))), 8000);
        await withTimeout(document.fonts.ready, 8000);
        if (before >= 0) resetMeasurements();
    }

    // ---------------------------------------------------------------- exports
    function pickObjects(page, ids) {
        const wanted = new Set(ids), out = [];
        const visit = (objects, wrap) => { for (const o of objects) { if (wanted.has(o.id)) out.push(wrap(o)); else if (o.children) visit(o.children, c => wrap(bakeChild(c, o))); } };
        visit(page.objects, clone);
        return out.map(o => { delete o.hidden; return o; });
    }
    // Returns a clean copy that is ready to draw, plus the area to draw.
    async function prepare(page, assets, ids) {
        const p = normalizePage(clone(page || {})), asset = assetReader(assets);
        let region = { x: 0, y: 0, w: p.width, h: p.height };
        if (Array.isArray(ids)) { p.objects = pickObjects(p, ids); p.background = 'transparent'; }
        await loadFonts(p.objects);
        p.objects.forEach(fitContent);
        const env = { asset, images: await loadImages(p, asset) };
        const nodes = p.objects.filter(o => !o.hidden).map(o => buildNode(o, env));
        if (Array.isArray(ids) && nodes.length) {
            const all = nodes.map(n => {
                const b = nodeInk(n);
                if (!n.shadow) return b;
                const [dx, dy] = shadowOffset(n.shadow), r = n.shadow.blur;
                return { x: Math.min(b.x, b.x + dx - r), y: Math.min(b.y, b.y + dy - r), x2: Math.max(b.x + b.w, b.x + b.w + dx + r), y2: Math.max(b.y + b.h, b.y + b.h + dy + r) };
            });
            const x = Math.floor(Math.min(...all.map(b => b.x))), y = Math.floor(Math.min(...all.map(b => b.y)));
            region = { x, y, w: Math.max(1, Math.ceil(Math.max(...all.map(b => b.x2 ?? b.x + b.w))) - x), h: Math.max(1, Math.ceil(Math.max(...all.map(b => b.y2 ?? b.y + b.h))) - y) };
        }
        return { page: p, nodes, env, region };
    }
    // Tighter than nodeBounds: half of the outline instead of room for sharp corners.
    function nodeInk(node) {
        const slim = item => item.items ? { ...item, items: item.items.map(slim) } : item.stroke ? { ...item, stroke: { width: item.stroke.width / 4 } } : item;
        return nodeBounds(slim(node), node.m);
    }
    function drawPage(ready, scale, background) {
        const { page, nodes, env, region } = ready;
        // Browsers refuse canvases above these sizes, so very large pictures use the biggest scale that works.
        const k = Math.min(scale, 16000 / region.w, 16000 / region.h, Math.sqrt(2.2e8 / (region.w * region.h)));
        const canvas = newCanvas(region.w * k, region.h * k), c = canvas.getContext('2d'), base = [canvas.width / region.w, 0, 0, canvas.height / region.h, 0, 0];
        base[4] = -region.x * base[0]; base[5] = -region.y * base[3];
        if (background !== 'transparent') { c.save(); c.setTransform(...base); c.fillStyle = canvasPaint(c, background, [0, 0, page.width, page.height]); c.fillRect(region.x, region.y, region.w, region.h); c.restore(); }
        for (const node of nodes) canvasNode(c, node, base, env);
        return canvas;
    }
    function iconPicture(op) {
        const px = clamp(Math.ceil(op.size * 3), 256, 2048), canvas = newCanvas(px, px), c = canvas.getContext('2d');
        c.scale(px / op.size, px / op.size); c.translate(-op.x, -op.y);
        canvasOp(c, { ...op, flip: null }, {});
        return canvas.toDataURL('image/png');
    }
    function pageSvg(ready, { title, transparent, icon }) {
        const { page, nodes, env, region: r } = ready, out = { prefix: 'd', count: 0, href: env.asset, icon }, defs = [];
        const bg = transparent ? 'transparent' : page.background;
        const paper = bg === 'transparent' ? '' : `<rect x="${fmt(r.x)}" y="${fmt(r.y)}" width="${fmt(r.w)}" height="${fmt(r.h)}" fill="${svgPaint(bg, [0, 0, page.width, page.height], out, defs)}"/>`;
        const body = nodes.map(n => svgNode(n, out)).join('\n');
        return `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${fmt(r.w)}" height="${fmt(r.h)}" viewBox="${[r.x, r.y, r.w, r.h].map(fmt).join(' ')}" overflow="hidden">\n<title>${esc(title || page.name || '')}</title>\n${defs.length ? `<defs>${defs.join('')}</defs>` : ''}${paper}\n${body}\n</svg>\n`;
    }
    const EXPORTS = [
        { id: 'svg', label: 'SVG', ext: 'svg', mime: 'image/svg+xml', raster: false },
        { id: 'png', label: 'PNG', ext: 'png', mime: 'image/png', raster: true },
        { id: 'jpg', label: 'JPG', ext: 'jpg', mime: 'image/jpeg', raster: true },
        { id: 'webp', label: 'WebP', ext: 'webp', mime: 'image/webp', raster: true },
        { id: 'pdf', label: 'PDF', ext: 'pdf', mime: 'application/pdf', raster: true }
    ];
    const toBlob = (canvas, mime, quality) => new Promise((resolve, reject) => canvas.toBlob(blob => blob && blob.type === mime ? resolve(blob) : reject(new Error('This browser cannot save ' + mime)), mime, quality));
    async function exportPage(page, options = {}) {
        const format = EXPORTS.find(f => f.id === options.format);
        if (!format) throw new Error('Unknown format: ' + options.format);
        if (format.id === 'pdf') return exportPdf([page], options);
        const ready = await prepare(page, options.assets, options.ids);
        if (format.id === 'svg') return new Blob([pageSvg(ready, { title: options.title, transparent: options.transparent, icon: iconPicture })], { type: format.mime });
        const solidOnly = format.id === 'jpg', bg = options.transparent && !solidOnly ? 'transparent' : ready.page.background;
        const canvas = drawPage(ready, num(options.scale, 1, .01, 100), bg === 'transparent' && solidOnly ? '#FFFFFF' : bg);
        const blob = await toBlob(canvas, format.mime, .95);
        canvas.width = canvas.height = 0;
        return blob;
    }
    async function thumbnail(page, assets, maxWidth, maxHeight) {
        const ready = await prepare(page, assets), scale = Math.min(num(maxWidth, 320, 1) / ready.region.w, num(maxHeight, 320, 1) / ready.region.h);
        return drawPage(ready, scale, ready.page.background);
    }
    // sheets: [{ jpeg: Uint8Array, width, height (pixels), pageWidth, pageHeight (points) }]
    function buildPdf(sheets, title) {
        const encoder = new TextEncoder(), parts = [], offsets = [];
        let size = 0;
        const write = data => { const b = typeof data === 'string' ? encoder.encode(data) : data; parts.push(b); size += b.length; };
        const object = (n, ...body) => { offsets[n] = size; write(n + ' 0 obj\n'); body.forEach(write); write('\nendobj\n'); };
        write('%PDF-1.4\n'); write(new Uint8Array([37, 226, 227, 207, 211, 10]));
        const name = String(title || ''), utf16 = 'FEFF' + Array.from({ length: name.length }, (_, i) => name.charCodeAt(i).toString(16).padStart(4, '0')).join('').toUpperCase();
        object(1, '<< /Type /Catalog /Pages 2 0 R >>');
        object(2, `<< /Type /Pages /Count ${sheets.length} /Kids [${sheets.map((_, i) => 4 + i * 3 + ' 0 R').join(' ')}] >>`);
        object(3, `<< /Title <${utf16}> /Producer (Munetios OmniWrite) >>`);
        sheets.forEach((s, i) => {
            const n = 4 + i * 3, k = Math.min(1, 14400 / s.pageWidth, 14400 / s.pageHeight), w = fmt(s.pageWidth * k), h = fmt(s.pageHeight * k), content = `q ${w} 0 0 ${h} 0 0 cm /Im0 Do Q`;
            object(n, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /XObject << /Im0 ${n + 2} 0 R >> >> /Contents ${n + 1} 0 R >>`);
            object(n + 1, `<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
            object(n + 2, `<< /Type /XObject /Subtype /Image /Width ${s.width} /Height ${s.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${s.jpeg.length} >>\nstream\n`, s.jpeg, '\nendstream');
        });
        const start = size, count = 4 + sheets.length * 3;
        write(`xref\n0 ${count}\n0000000000 65535 f \n`);
        for (let n = 1; n < count; n++) write(String(offsets[n]).padStart(10, '0') + ' 00000 n \n');
        write(`trailer\n<< /Size ${count} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${start}\n%%EOF\n`);
        const out = new Uint8Array(size);
        let at = 0;
        for (const p of parts) { out.set(p, at); at += p.length; }
        return out;
    }
    // An entry can also be { canvas, width, height }, so the shell can add pictures of 3D pages.
    async function exportPdf(pages, options = {}) {
        const sheets = [];
        for (const page of pages) {
            let canvas = page && page.canvas, w, h;
            if (canvas) {
                const flat = newCanvas(canvas.width, canvas.height), c = flat.getContext('2d');
                c.fillStyle = '#FFFFFF'; c.fillRect(0, 0, flat.width, flat.height); c.drawImage(canvas, 0, 0);
                w = num(page.width, canvas.width, 1); h = num(page.height, canvas.height, 1); canvas = flat;
            } else {
                const ready = await prepare(page, options.assets, options.ids);
                canvas = drawPage(ready, num(options.scale, 2, .01, 100), ready.page.background === 'transparent' ? '#FFFFFF' : ready.page.background);
                w = ready.region.w; h = ready.region.h;
            }
            const blob = await toBlob(canvas, 'image/jpeg', .95);
            sheets.push({ jpeg: new Uint8Array(await blob.arrayBuffer()), width: canvas.width, height: canvas.height, pageWidth: w * .75, pageHeight: h * .75 });
            canvas.width = canvas.height = 0;
        }
        return new Blob([buildPdf(sheets, options.title)], { type: 'application/pdf' });
    }

    // ---------------------------------------------------------------- outlines for the 3D engine
    function outline(object, page, matrix = IDENTITY, turn = 0) {
        const o = matrix === IDENTITY ? normalizeObject(clone(object), new Set()) : object;
        if (!o || o.hidden) return [];
        if (matrix === IDENTITY) fitContent(o);
        const m = mul(matrix, objectMatrix(o)), rotation = angleOf(turn + o.rotation), out = [];
        const flip = o.flipX || o.flipY ? mul(m, [o.flipX ? -1 : 1, 0, 0, o.flipY ? -1 : 1, o.flipX ? o.w : 0, o.flipY ? o.h : 0]) : m;
        const wordsEntry = (b, text, extra) => {
            const [cx, cy] = apply(m, b.x + b.w / 2, b.y + b.h / 2);
            return { text, font: o.font, x: cx - b.w / 2, y: cy - b.h / 2, width: b.w, height: b.h, rotation, color: o.color, size: o.fontSize, ...extra };
        };
        const textEntry = b => wordsEntry(b, o.text, { weight: o.weight, italic: o.italic, align: o.align, lineHeight: o.lineHeight, letterSpacing: o.letterSpacing, lines: layoutText(o.text, o, b.w).lines.map(l => l.text) });
        const contours = (d, color, at = m) => { const c = flatten(d, at).filter(k => k.length > 2).map(k => k.map(p => [p[0], p[1]])); if (c.length) out.push({ contours: c, color }); };
        if (o.type === 'group') for (const c of o.children) out.push(...outline(c, page, m, rotation));
        else if (o.type === 'shape') {
            const d = shapePath(o);
            if (o.fill !== 'none') contours(d, solid(o.fill), flip);
            else if (o.stroke !== 'none' && o.strokeWidth > 0) for (const c of flatten(d)) for (const run of strokeRuns(c, () => o.strokeWidth, true)) contours(polygon(run), o.stroke, flip);
            if (o.text) out.push(textEntry(wordBox(o)));
        } else if (o.type === 'line') for (const op of lineOps(o)) {
            if (op.fill !== 'none') contours(op.d, op.fill);
            else for (const run of strokeRuns(op.d.map(p => [p[1], p[2]]), () => o.strokeWidth)) contours(polygon(run), o.stroke);
        } else if (o.type === 'stroke') for (const run of penRuns(o)) contours(polygon(run), o.stroke, flip);
        else if (o.type === 'sticky') { contours(roundRect(0, 0, o.w, o.h, o.radius), solid(o.fill)); if (o.text) out.push(textEntry(wordBox(o))); }
        else if (o.type === 'text') { if (o.text) out.push(textEntry({ x: 0, y: 0, w: o.w, h: o.h })); }
        else if (o.type === 'icon') out.push(wordsEntry({ x: 0, y: 0, w: o.w, h: o.h }, o.glyph, { font: ICON_FONT, size: Math.min(o.w, o.h), weight: 400, italic: false, align: 'center', lineHeight: 1, letterSpacing: 0, lines: [o.glyph], icon: true, flipX: o.flipX, flipY: o.flipY }));
        else if (o.type === 'qr') { const grid = o.text && qrGrid(o.text), s = grid && o.w / (grid.length + 8); if (grid) contours(qrRects(grid).flatMap(([x, y, w, h]) => roundRect((x + 4) * s, (y + 4) * s, w * s, h * s, 0)), o.color); }
        return out;
    }

    // ---------------------------------------------------------------- words, inserts
    const STRINGS = {
        design_x: 'X', design_y: 'Y',
        design_width: 'Width', design_height: 'Height', design_rotation: 'Rotation', design_color: 'Color', design_opacity: 'Opacity', design_position: 'Position', design_size: 'Size',
        design_shape: 'Shape', design_text: 'Text', design_background: 'Background', design_page: 'Page', design_group: 'Group', design_heart: 'Heart', design_star: 'Star', design_gear: 'Gear', design_image: 'Image',
        design_shapes: 'Shapes', design_lines: 'Lines', design_elements: 'Elements', design_charts: 'Charts',
        design_heading: 'Heading', design_body: 'Body text', design_sample: 'Add your text here',
        design_rectangle: 'Rectangle', design_rounded: 'Rounded rectangle', design_ellipse: 'Ellipse', design_triangle: 'Triangle', design_diamond: 'Diamond', design_pentagon: 'Pentagon', design_hexagon: 'Hexagon', design_octagon: 'Octagon',
        design_bubble: 'Speech bubble', design_cloud: 'Cloud', design_block_arrow: 'Block arrow', design_ring: 'Ring', design_cross: 'Cross', design_parallelogram: 'Parallelogram', design_trapezoid: 'Trapezoid',
        design_crescent: 'Crescent', design_drop: 'Drop', design_lightning: 'Lightning', design_check: 'Check mark',
        design_line: 'Line', design_arrow: 'Arrow', design_double_arrow: 'Double arrow',
        design_icon: 'Icon', design_sticky: 'Sticky note', design_table: 'Table', design_chart: 'Chart', design_bar: 'Bar chart', design_line_chart: 'Line chart', design_pie: 'Pie chart', design_qr: 'QR code', design_qr_text: 'Link or text',
        design_select: 'Select', design_pan: 'Pan', design_pen: 'Pen', design_highlighter: 'Highlighter', design_eraser: 'Eraser',
        design_edit_text: 'Edit text', design_flip_h: 'Flip horizontal', design_flip_v: 'Flip vertical', design_lock: 'Lock', design_unlock: 'Unlock', design_locked: 'Locked', design_copy_style: 'Copy style', design_paste_style: 'Paste style', design_fit_image: 'Fit image',
        design_add_row: 'Add row', design_remove_row: 'Remove row', design_add_column: 'Add column', design_remove_column: 'Remove column', design_rows: 'Rows', design_columns: 'Columns', design_header: 'Header row',
        design_fill: 'Fill', design_solid: 'Solid', design_gradient: 'Gradient', design_none: 'None', design_second_color: 'Second color', design_angle: 'Angle',
        design_outline: 'Outline', design_style: 'Style', design_dashed: 'Dashed', design_dotted: 'Dotted', design_start: 'Start', design_end: 'End', design_dot: 'Dot', design_shadow: 'Shadow', design_blur: 'Blur', design_distance: 'Distance', design_radius: 'Corner radius',
        design_font: 'Font', design_font_size: 'Font size', design_weight: 'Weight', design_light: 'Light', design_regular: 'Regular', design_bold: 'Bold', design_italic: 'Italic',
        design_align: 'Align', design_left: 'Left', design_center: 'Center', design_right: 'Right', design_top: 'Top', design_middle: 'Middle', design_bottom: 'Bottom', design_line_height: 'Line height', design_letter_spacing: 'Letter spacing',
        design_points: 'Points', design_inner: 'Inner size', design_fill_frame: 'Fill frame', design_show_all: 'Show all', design_data: 'Data', design_qr_long: 'This text is too long for a QR code.',
        design_custom: 'Custom', design_presentation: 'Presentation', design_square: 'Square post', design_story: 'Story', design_letter: 'Letter', design_card: 'Business card', design_poster: 'Poster', design_banner: 'Banner',
        design_flyer: 'Flyer', design_certificate: 'Certificate', design_invitation: 'Invitation', design_infographic: 'Infographic', design_menu: 'Menu', design_logo: 'Logo', design_mood: 'Mood board', design_flowchart: 'Flowchart', design_resume: 'Resume', design_calendar: 'Calendar', design_thanks: 'Thank you', design_welcome: 'Welcome',
        design_coffee: 'Coffee', design_tea: 'Tea', design_cake: 'Cake'
    };
    const SHAPE_LABELS = {
        rect: ['design_rectangle', 'rectangle'], ellipse: ['design_ellipse', 'circle'], triangle: ['design_triangle', 'change_history'], diamond: ['design_diamond', 'diamond'], pentagon: ['design_pentagon', 'pentagon'], hexagon: ['design_hexagon', 'hexagon'], octagon: ['design_octagon', 'dangerous'],
        star: ['design_star', 'star'], heart: ['design_heart', 'favorite'], bubble: ['design_bubble', 'chat_bubble'], cloud: ['design_cloud', 'cloud'], arrow: ['design_block_arrow', 'arrow_shape_up'], ring: ['design_ring', 'trip_origin'], cross: ['design_cross', 'add'],
        parallelogram: ['design_parallelogram', 'shape_line'], trapezoid: ['design_trapezoid', 'eject'], crescent: ['design_crescent', 'dark_mode'], gear: ['design_gear', 'settings'], drop: ['design_drop', 'water_drop'], lightning: ['design_lightning', 'bolt'], check: ['design_check', 'check']
    };
    const INSERTS = [
        ['heading', 'title', 'design_heading', 'design_text'], ['body', 'text_fields', 'design_body', 'design_text'], ['sticky', 'sticky_note_2', 'design_sticky', 'design_text'],
        ['rect', 'rectangle', 'design_rectangle', 'design_shapes'], ['rounded', 'crop_square', 'design_rounded', 'design_shapes'],
        ...Object.keys(SHAPES).slice(1).map(id => [id === 'arrow' ? 'block-arrow' : id, SHAPE_LABELS[id][1], SHAPE_LABELS[id][0], 'design_shapes']),
        ['line', 'horizontal_rule', 'design_line', 'design_lines'], ['arrow', 'arrow_right_alt', 'design_arrow', 'design_lines'], ['double-arrow', 'arrow_range', 'design_double_arrow', 'design_lines'],
        ['icon', 'emoji_symbols', 'design_icon', 'design_elements'], ['table', 'table', 'design_table', 'design_elements'], ['qr', 'qr_code_2', 'design_qr', 'design_elements'],
        ['bar-chart', 'bar_chart', 'design_bar', 'design_charts'], ['line-chart', 'show_chart', 'design_line_chart', 'design_charts'], ['pie-chart', 'pie_chart', 'design_pie', 'design_charts']
    ].map(([id, icon, labelKey, group]) => ({ id, icon, labelKey, group }));
    const SAMPLE_DATA = 'A, 24\nB, 42\nC, 31\nD, 56';
    // Default objects for a 1080 px page; the stage scales them to the page.
    function insertDefaults(id, t) {
        if (id === 'heading') return { type: 'text', w: 700, text: t('design_heading'), fontSize: 96, weight: 300, lineHeight: 1.15 };
        if (id === 'body') return { type: 'text', w: 520, text: t('design_sample'), fontSize: 40 };
        if (id === 'sticky') return { type: 'sticky', w: 320, h: 320, text: t('design_sample'), shadow: { opacity: .2, blur: 24, distance: 10, angle: 90 } };
        if (id === 'rounded') return { type: 'shape', shape: 'rect', w: 420, h: 280, radius: 48 };
        if (id === 'line' || id === 'arrow' || id === 'double-arrow') return { type: 'line', w: 460, h: 0, strokeWidth: 8, endHead: id === 'line' ? 'none' : 'arrow', startHead: id === 'double-arrow' ? 'arrow' : 'none' };
        if (id === 'icon') return { type: 'icon', w: 240, h: 240, glyph: 'star_shine' };
        if (id === 'table') return { type: 'table', w: 720, h: 320, cells: [['A', 'B', 'C'], ['1', '2', '3'], ['4', '5', '6'], ['7', '8', '9']], radius: 20 };
        if (id === 'qr') return { type: 'qr', w: 320, h: 320, text: 'https://www.munetios.com' };
        if (id === 'image') return { type: 'image', w: 640, h: 640 };
        if (/-chart$/.test(id)) return { type: 'chart', chart: id.split('-')[0], w: 760, h: 480, data: SAMPLE_DATA };
        if (id === 'block-arrow') id = 'arrow';
        if (!Object.prototype.hasOwnProperty.call(SHAPES, id)) return null;
        const size = { rect: [420, 280], bubble: [440, 320], cloud: [440, 280], arrow: [440, 260], parallelogram: [440, 260], trapezoid: [440, 260], lightning: [240, 340], crescent: [240, 320], drop: [240, 320], heart: [330, 300], check: [330, 260], hexagon: [360, 312], triangle: [360, 312] }[id] || [320, 320];
        return { type: 'shape', shape: id, w: size[0], h: size[1], radius: id === 'bubble' ? 40 : 0 };
    }

    // ---------------------------------------------------------------- templates
    function sheet(width, height, background) {
        const objects = [], put = o => { objects.push({ id: 'o' + (objects.length + 1), ...o }); return objects[objects.length - 1]; };
        return {
            page: { width, height, background, objects }, put,
            shape: (shape, x, y, w, h, fill, extra) => put({ type: 'shape', shape, x, y, w, h, fill, ...extra }),
            text: (text, x, y, w, fontSize, color, extra) => { const lineHeight = extra && extra.lineHeight || (fontSize > 60 ? 1.1 : 1.3); return put({ type: 'text', text, x, y, w, h: fontSize * lineHeight, fontSize, color, weight: fontSize > 60 ? 300 : 400, lineHeight, ...extra }); },
            line: (x1, y1, x2, y2, stroke, strokeWidth, extra) => { const w = Math.hypot(x2 - x1, y2 - y1); return put({ type: 'line', x: (x1 + x2) / 2 - w / 2, y: (y1 + y2) / 2, w, h: 0, rotation: Math.atan2(y2 - y1, x2 - x1) / RAD, stroke, strokeWidth, ...extra }); },
            icon: (glyph, x, y, size, color) => put({ type: 'icon', glyph, x, y, w: size, h: size, color })
        };
    }
    const blend = (from, to, angle = 90) => ({ type: 'linear', from, to, angle });
    const CENTER = { align: 'center' }, RIGHT = { align: 'right' };
    function calendarWords() {
        const lang = typeof document !== 'undefined' && document.documentElement.lang || 'en-US';
        const list = l => ({ month: new Intl.DateTimeFormat(l, { month: 'long', timeZone: 'UTC' }).format(Date.UTC(2027, 0, 1)), days: Array.from({ length: 7 }, (_, i) => new Intl.DateTimeFormat(l, { weekday: 'short', timeZone: 'UTC' }).format(Date.UTC(2027, 0, 3 + i))) });
        try { return list(lang); } catch { return list('en-US'); }
    }
    const TEMPLATES = [
        { id: 'presentation', icon: 'slideshow', titleKey: 'design_presentation', build(t) {
            const s = sheet(1920, 1080, blend('#1A0B45', '#3B1A8F', 35));
            s.shape('ellipse', 1140, 90, 900, 900, blend('#FF7AC6', '#8F5CFF', 60), { opacity: .95 });
            s.shape('ring', 1010, 420, 560, 560, '#FFD166', { inner: .8 });
            s.shape('ellipse', 1390, 250, 250, 250, blend('#FFE9B8', '#FFB74A', 60));
            s.shape('rect', 1560, 640, 260, 260, blend('#4ADEDE', '#2A6BF2', 60), { radius: 70, rotation: 18 });
            s.shape('rect', 140, 280, 120, 12, '#FFD166', { radius: 6 });
            s.text(t('design_presentation'), 140, 330, 860, 132, '#FFFFFF');
            s.text(t('design_sample'), 140, 640, 760, 44, '#DCD0FF');
            s.text('2027', 140, 900, 400, 40, '#FFD166', { letterSpacing: 6 });
            return s.page;
        } },
        { id: 'square', icon: 'crop_square', titleKey: 'design_square', build(t) {
            const s = sheet(1080, 1080, '#FFF3E4');
            s.shape('ellipse', -180, -200, 720, 720, '#FF8A5C');
            s.shape('ellipse', 700, 660, 620, 620, '#6A4CE2');
            s.shape('star', 790, 60, 210, 210, '#F2A600', { points: 12, inner: .74, rotation: 8 });
            s.shape('rect', 120, 300, 840, 480, '#FFFFFF', { radius: 56, shadow: { color: '#4A2A12', opacity: .18, blur: 60, distance: 24, angle: 90 } });
            s.text(t('design_welcome'), 170, 390, 740, 140, '#2A1760', CENTER);
            s.text(t('design_sample'), 190, 590, 700, 42, '#5A4A78', CENTER);
            s.shape('ellipse', 440, 700, 44, 44, '#FF8A5C'); s.shape('ellipse', 518, 700, 44, 44, '#F2A600'); s.shape('ellipse', 596, 700, 44, 44, '#6A4CE2');
            return s.page;
        } },
        { id: 'story', icon: 'smartphone', titleKey: 'design_story', build(t) {
            const s = sheet(1080, 1920, blend('#2B1055', '#FF8E72', 90));
            for (const [x, y, r] of [[140, 180, 10], [330, 90, 7], [860, 150, 11], [960, 330, 7], [90, 420, 7], [700, 70, 6]]) s.shape('ellipse', x, y, r * 2, r * 2, '#FFFFFF', { opacity: .85 });
            s.shape('ellipse', 290, 860, 500, 500, blend('#FFF1B8', '#FFC45C'));
            s.shape('ellipse', -420, 1290, 1300, 900, '#7B2D6B'); s.shape('ellipse', 340, 1370, 1300, 900, '#5A1F5E'); s.shape('ellipse', -260, 1530, 1500, 900, '#34114A');
            s.text(t('design_story'), 90, 330, 900, 190, '#FFFFFF', CENTER);
            s.text(t('design_sample'), 140, 600, 800, 52, '#FFFFFF', CENTER);
            s.shape('rect', 340, 1660, 400, 110, '#FFFFFF', { radius: 55, text: '2027', color: '#34114A', fontSize: 48 });
            return s.page;
        } },
        { id: 'poster', icon: 'campaign', titleKey: 'design_poster', build(t) {
            const s = sheet(1728, 2304, '#0F0B26');
            const colors = ['#6A4CE2', '#EE7FAC', '#F47230', '#F2A600'];
            colors.forEach((c, i) => s.shape('ring', 164 + i * 150, 500 + i * 150, 1400 - i * 300, 1400 - i * 300, c, { inner: [.89, .86, .81, .7][i] }));
            s.shape('ellipse', 784, 1120, 160, 160, '#FFFFFF');
            s.text(t('design_poster'), 140, 130, 1100, 230, '#FFFFFF');
            s.shape('star', 1330, 130, 270, 270, '#F2A600', { points: 16, inner: .8, text: '2027', color: '#0F0B26', fontSize: 50, rotation: -10 });
            s.line(140, 2000, 1588, 2000, '#FFFFFF', 4);
            s.text('12 / 31', 140, 2050, 700, 120, '#FFFFFF');
            s.text('8:00 PM', 888, 2050, 700, 120, '#F2A600', RIGHT);
            return s.page;
        } },
        { id: 'flyer', icon: 'newspaper', titleKey: 'design_flyer', build(t) {
            const s = sheet(794, 1123, '#F4FBF8');
            s.shape('rect', 0, 0, 794, 500, blend('#005C4C', '#008F74', 60));
            s.shape('ellipse', 510, -120, 420, 420, '#FFFFFF', { opacity: .12 }); s.shape('ellipse', 520, 170, 220, 220, '#FFD166', { opacity: .95 });
            s.icon('rocket_launch', 560, 210, 140, '#00705C');
            s.text(t('design_flyer'), 64, 130, 450, 110, '#FFFFFF');
            s.text(t('design_sample'), 64, 290, 440, 30, '#FFFFFF');
            [['schedule', '9:00 AM', '#F47230'], ['location_on', '24 / 7', '#6A4CE2'], ['call', '555-0100', '#257DE0']].forEach(([glyph, text, color], i) => {
                const x = 64 + i * 232;
                s.shape('rect', x, 440, 202, 230, '#FFFFFF', { radius: 32, shadow: { color: '#003D32', opacity: .16, blur: 30, distance: 12, angle: 90 } });
                s.icon(glyph, x + 61, 474, 80, color); s.text(text, x + 6, 588, 190, 32, '#143A33', CENTER);
            });
            s.text(t('design_welcome'), 64, 735, 660, 62, '#143A33');
            s.text(t('design_sample'), 64, 825, 660, 28, '#3E5F58');
            s.shape('rect', 64, 930, 666, 116, '#143A33', { radius: 58, text: 'example.com', color: '#FFFFFF', fontSize: 40 });
            return s.page;
        } },
        { id: 'card', icon: 'badge', titleKey: 'design_card', build() {
            const s = sheet(1050, 600, '#FFFFFF');
            s.shape('rect', 0, 0, 360, 600, blend('#2A1760', '#6A4CE2', 70));
            s.shape('hexagon', 90, 222, 180, 156, '#FFFFFF', { radius: 18 }); s.icon('bolt', 126, 246, 108, '#6A4CE2');
            s.text('Alex Rivera', 430, 110, 560, 76, '#2A1760');
            s.shape('rect', 430, 220, 90, 8, '#F47230', { radius: 4 });
            [['call', '+1 555-0100'], ['mail', 'alex@example.com'], ['language', 'example.com']].forEach(([glyph, text], i) => { s.icon(glyph, 430, 290 + i * 74, 40, '#6A4CE2'); s.text(text, 492, 289 + i * 74, 500, 32, '#3A3358'); });
            return s.page;
        } },
        { id: 'certificate', icon: 'workspace_premium', titleKey: 'design_certificate', build(t) {
            const s = sheet(1123, 794, '#FFFDF6'), serif = { font: "'Georgia', serif", align: 'center' };
            s.shape('rect', 28, 28, 1067, 738, 'none', { stroke: '#1F3A5F', strokeWidth: 10 }); s.shape('rect', 48, 48, 1027, 698, 'none', { stroke: '#C9A03D', strokeWidth: 3 });
            for (const [x, y] of [[28, 28], [1035, 28], [28, 706], [1035, 706]]) s.shape('diamond', x + 6, y + 6, 48, 48, '#C9A03D');
            s.text(t('design_certificate'), 140, 116, 843, 88, '#1F3A5F', { ...serif, weight: 400 });
            s.line(441, 246, 681, 246, '#C9A03D', 3);
            s.text('Alex Rivera', 140, 290, 843, 68, '#8A6514', { ...serif, weight: 400, italic: true });
            s.text(t('design_sample'), 200, 400, 723, 28, '#44536A', serif);
            s.shape('star', 491, 506, 140, 140, '#C9A03D', { points: 18, inner: .86 }); s.icon('star', 526, 541, 70, '#FFFFFF');
            s.line(160, 640, 400, 640, '#1F3A5F', 2); s.text('01 / 01 / 2027', 160, 652, 240, 24, '#44536A', serif);
            s.line(723, 640, 963, 640, '#1F3A5F', 2); s.text('A. Rivera', 723, 652, 240, 24, '#44536A', serif);
            return s.page;
        } },
        { id: 'invitation', icon: 'celebration', titleKey: 'design_invitation', build(t) {
            const s = sheet(1050, 1470, '#FBE9EC');
            const petals = (cx, cy, r, color, middle) => { for (let i = 0; i < 6; i++) { const [x, y] = spin(0, -r * .62, i * 60); s.shape('ellipse', cx + x - r * .3, cy + y - r * .48, r * .6, r * .96, color, { rotation: i * 60, opacity: .9 }); } s.shape('ellipse', cx - r * .24, cy - r * .24, r * .48, r * .48, middle); };
            petals(130, 150, 210, '#EE7FAC', '#FFD166'); petals(950, 90, 160, '#F6A98B', '#FFF1C9'); petals(930, 1340, 220, '#EE7FAC', '#FFD166'); petals(90, 1390, 160, '#F6A98B', '#FFF1C9');
            s.shape('rect', 125, 235, 800, 1000, '#FFFFFF', { radius: 400, shadow: { color: '#7A2540', opacity: .16, blur: 60, distance: 20, angle: 90 } });
            s.shape('rect', 153, 263, 744, 944, 'none', { radius: 372, stroke: '#E0A5B5', strokeWidth: 3 });
            s.icon('favorite', 475, 350, 100, '#D8527E');
            s.text(t('design_invitation'), 195, 500, 660, 104, '#7A2540', { align: 'center', font: "'Georgia', serif", weight: 400 });
            s.text(t('design_sample'), 245, 680, 560, 38, '#7E5563', CENTER);
            s.line(425, 800, 625, 800, '#E0A5B5', 3);
            s.text('06 / 20 / 2027', 225, 840, 600, 60, '#7A2540', CENTER); s.text('5:00 PM', 225, 940, 600, 44, '#7E5563', CENTER);
            return s.page;
        } },
        { id: 'infographic', icon: 'monitoring', titleKey: 'design_infographic', build(t) {
            const s = sheet(1080, 1920, '#F3F6FC');
            s.shape('rect', 0, 0, 1080, 400, blend('#123A78', '#257DE0', 30));
            s.text(t('design_infographic'), 80, 96, 920, 116, '#FFFFFF'); s.text(t('design_sample'), 80, 262, 920, 40, '#DCEAFF');
            [['groups', '12K', '#257DE0'], ['public', '48', '#00866C'], ['trending_up', '+36%', '#C44E12']].forEach(([glyph, value, color], i) => {
                const x = 80 + i * 320;
                s.shape('rect', x, 350, 280, 280, '#FFFFFF', { radius: 40, shadow: { color: '#123A78', opacity: .14, blur: 36, distance: 14, angle: 90 } });
                s.icon(glyph, x + 95, 385, 90, color); s.text(value, x + 10, 495, 260, 76, '#16233D', CENTER);
            });
            s.shape('rect', 80, 690, 920, 560, '#FFFFFF', { radius: 40 });
            s.put({ type: 'chart', chart: 'bar', x: 120, y: 730, w: 840, h: 480, data: '2023, 18\n2024, 27\n2025, 35\n2026, 52\n2027, 68', fill: '#257DE0', color: '#33415C', fontSize: 30 });
            s.shape('rect', 80, 1300, 920, 520, '#FFFFFF', { radius: 40 });
            s.put({ type: 'chart', chart: 'pie', x: 140, y: 1360, w: 800, h: 400, data: 'A, 45\nB, 25\nC, 18\nD, 12', color: '#33415C', fontSize: 36 });
            return s.page;
        } },
        { id: 'menu', icon: 'restaurant', titleKey: 'design_menu', build(t) {
            const s = sheet(816, 1056, '#23302B');
            s.shape('rect', 40, 40, 736, 976, 'none', { stroke: '#D9B877', strokeWidth: 3, radius: 28 });
            s.icon('restaurant', 363, 84, 90, '#D9B877');
            s.text(t('design_menu'), 100, 186, 616, 104, '#FFF6E3', { align: 'center', font: "'Georgia', serif", weight: 400 });
            s.line(308, 326, 508, 326, '#D9B877', 3);
            [['local_cafe', 'design_coffee', '$4'], ['emoji_food_beverage', 'design_tea', '$3'], ['cake', 'design_cake', '$6']].forEach(([glyph, key, price], i) => {
                const y = 390 + i * 170;
                s.icon(glyph, 104, y + 4, 72, '#D9B877'); s.text(t(key), 206, y, 380, 46, '#FFF6E3'); s.text(price, 590, y, 122, 46, '#D9B877', RIGHT);
                s.text(t('design_sample'), 206, y + 64, 500, 26, '#C6D1C9');
                if (i < 2) s.line(104, y + 134, 712, y + 134, '#D9B877', 2, { strokeStyle: 'dotted', opacity: .6 });
            });
            s.text('7:00 AM \u2013 9:00 PM', 100, 922, 616, 32, '#FFF6E3', CENTER);
            return s.page;
        } },
        { id: 'logo', icon: 'token', titleKey: 'design_logo', build(t) {
            const s = sheet(1080, 1080, '#FFFFFF');
            s.shape('hexagon', 300, 170, 480, 416, blend('#8F5CFF', '#4B2FD6', 60), { radius: 56, rotation: 30 });
            s.shape('crescent', 400, 243, 200, 268, '#FFFFFF', { rotation: -28 }); s.shape('star', 560, 270, 120, 120, '#FFD166', { points: 4, inner: .4, radius: 8 });
            s.text(t('design_logo'), 90, 690, 900, 170, '#2A1760', CENTER);
            s.line(390, 910, 690, 910, '#FFD166', 10);
            return s.page;
        } },
        { id: 'banner', icon: 'panorama', titleKey: 'design_banner', build(t) {
            const s = sheet(1500, 500, blend('#0B4A6F', '#12A3B4', 20));
            s.shape('ellipse', 1010, -130, 560, 560, '#FFFFFF', { opacity: .1 }); s.shape('ellipse', 1180, 90, 520, 520, '#FFFFFF', { opacity: .12 });
            s.shape('triangle', 930, 190, 420, 310, '#0B3550'); s.shape('triangle', 1110, 110, 520, 390, '#083048'); s.shape('triangle', 1322, 110, 96, 72, '#FFFFFF');
            s.shape('ellipse', 1000, 60, 100, 100, '#FFD166');
            s.text(t('design_banner'), 90, 120, 780, 120, '#FFFFFF'); s.text(t('design_sample'), 90, 290, 780, 40, '#DDF6FA');
            return s.page;
        } },
        { id: 'mood', icon: 'palette', titleKey: 'design_mood', build(t) {
            const s = sheet(1600, 1200, '#EFE9E1'), card = { shadow: { color: '#3B2F22', opacity: .16, blur: 30, distance: 12, angle: 90 } };
            s.text(t('design_mood'), 80, 66, 900, 110, '#3B2F22');
            s.shape('rect', 80, 240, 560, 560, blend('#E8B48A', '#B5654A', 70), { radius: 36, ...card }); s.shape('ellipse', 240, 400, 240, 240, '#F7E3CF');
            s.shape('rect', 80, 760, 560, 40, '#B5654A', { opacity: 0 });
            s.shape('rect', 680, 240, 400, 260, '#5E7460', { radius: 36, ...card }); s.icon('potted_plant', 800, 290, 160, '#E4EBDD');
            s.shape('rect', 680, 540, 400, 260, '#2F3E46', { radius: 36, ...card }); s.shape('crescent', 836, 590, 110, 160, '#F2CC8F', { rotation: -20 });
            s.put({ type: 'sticky', x: 1140, y: 240, w: 360, h: 340, rotation: 4, fill: '#F2CC8F', text: t('design_sample'), color: '#3B2F22', fontSize: 40, ...card });
            s.shape('rect', 1140, 640, 380, 480, '#FFFFFF', { radius: 24, rotation: -3, ...card }); s.shape('rect', 1168, 668, 324, 330, blend('#8AB0AB', '#3E6B6B', 80), { rotation: -3, radius: 12 }); s.text('01', 1190, 1026, 300, 48, '#3B2F22', { align: 'center', rotation: -3 });
            ['#B5654A', '#E8B48A', '#F2CC8F', '#5E7460', '#2F3E46'].forEach((c, i) => { s.shape('ellipse', 80 + i * 204, 870, 150, 150, c, card); s.text(c, 70 + i * 204, 1050, 170, 30, '#3B2F22', CENTER); });
            s.page.objects = s.page.objects.filter(o => o.opacity !== 0);
            return s.page;
        } },
        { id: 'flowchart', icon: 'account_tree', titleKey: 'design_flowchart', build(t) {
            const s = sheet(1600, 1000, '#F7F8FD'), link = (...a) => s.line(...a, '#5B6485', 6, { endHead: 'arrow' });
            s.text(t('design_flowchart'), 80, 56, 1200, 88, '#1D2433');
            s.shape('rect', 80, 300, 280, 140, '#4B2FD6', { radius: 70, text: t('design_start'), fontSize: 40 });
            s.shape('rect', 480, 300, 280, 140, '#1C66C4', { radius: 28, text: '1', fontSize: 56 });
            s.shape('diamond', 880, 250, 300, 240, '#F2A600', { radius: 16, text: '?', color: '#1D2433', fontSize: 72 });
            s.shape('rect', 1280, 300, 240, 140, '#00705C', { radius: 28, text: '2', fontSize: 56 });
            s.shape('rect', 890, 660, 280, 140, '#B4460E', { radius: 28, text: '3', fontSize: 56 });
            s.shape('rect', 1280, 660, 240, 140, '#4B2FD6', { radius: 70, text: t('design_end'), fontSize: 40 });
            link(372, 370, 468, 370); link(772, 370, 868, 370); link(1192, 370, 1268, 370); link(1030, 502, 1030, 648); link(1400, 452, 1400, 648); link(878, 730, 620, 730); link(620, 730, 620, 452);
            s.page.objects[s.page.objects.length - 2].endHead = 'none';
            s.icon('check_circle', 1202, 296, 56, '#00705C'); s.icon('cancel', 1050, 548, 56, '#B4460E');
            s.text(t('design_sample'), 80, 880, 900, 32, '#5B6485');
            return s.page;
        } },
        { id: 'resume', icon: 'person', titleKey: 'design_resume', build(t) {
            const s = sheet(816, 1056, '#FFFFFF');
            s.shape('rect', 0, 0, 280, 1056, '#1F3A5F'); s.shape('ellipse', 60, 60, 160, 160, '#F2CC8F'); s.icon('person', 85, 82, 110, '#1F3A5F');
            [['call', '555-0100'], ['mail', 'a@example.com'], ['location_on', '10001']].forEach(([glyph, text], i) => { s.icon(glyph, 36, 270 + i * 52, 30, '#F2CC8F'); s.text(text, 78, 270 + i * 52, 190, 21, '#FFFFFF'); });
            ['draw', 'code', 'translate', 'groups'].forEach((glyph, i) => { const y = 500 + i * 74; s.icon(glyph, 36, y, 38, '#F2CC8F'); s.shape('rect', 92, y + 12, 152, 14, '#41608A', { radius: 7 }); s.shape('rect', 92, y + 12, [130, 96, 116, 144][i], 14, '#F2CC8F', { radius: 7 }); });
            s.text('Alex Rivera', 330, 62, 440, 72, '#1F3A5F'); s.text(t('design_sample'), 330, 158, 440, 26, '#51607A');
            s.shape('rect', 330, 218, 440, 4, '#F2CC8F');
            [['work', '2024 \u2013 2027'], ['work', '2021 \u2013 2024'], ['school', '2017 \u2013 2021']].forEach(([glyph, years], i) => {
                const y = 268 + i * 248;
                s.icon(glyph, 330, y, 44, '#1F3A5F'); s.text(years, 392, y + 3, 370, 30, '#1F3A5F'); s.text(t('design_sample'), 392, y + 58, 370, 24, '#51607A');
                [360, 330, 250].forEach((w, n) => s.shape('rect', 392, y + 112 + n * 28, w, 10, '#DDE3EC', { radius: 5 }));
            });
            return s.page;
        } },
        { id: 'calendar', icon: 'calendar_month', titleKey: 'design_calendar', build() {
            const s = sheet(1123, 794, '#FFFFFF'), { month, days } = calendarWords();
            s.shape('rect', 0, 0, 1123, 210, blend('#5A3BD6', '#C2427E', 0)); s.shape('ellipse', 900, -90, 280, 280, '#FFFFFF', { opacity: .18 }); s.shape('ellipse', 800, 90, 160, 160, '#FFFFFF', { opacity: .14 });
            s.text(month, 56, 54, 640, 92, '#FFFFFF'); s.text('2027', 787, 68, 280, 72, '#FFFFFF', RIGHT);
            const cells = [days]; // January 1, 2027 is a Friday.
            for (let week = 0; week < 6; week++) cells.push(Array.from({ length: 7 }, (_, i) => { const d = week * 7 + i - 4; return d > 0 && d < 32 ? String(d) : ''; }));
            s.put({ type: 'table', x: 56, y: 246, w: 1011, h: 500, cells, fontSize: 27, align: 'center', radius: 24, stroke: '#D9D2EE', strokeWidth: 2, headerFill: '#EFE9FF', headerColor: '#4B2FD6' });
            return s.page;
        } },
        { id: 'thanks', icon: 'favorite', titleKey: 'design_thanks', build(t) {
            const s = sheet(1500, 1050, '#FFF8EC');
            [['#F47230', 90, 90, 150], ['#6A4CE2', 1240, 70, 180], ['#00B894', 70, 780, 180], ['#EE7FAC', 1230, 770, 190], ['#F2A600', 420, 60, 100], ['#257DE0', 1000, 880, 110]].forEach(([c, x, y, r], i) => s.shape(['heart', 'star', 'drop', 'heart', 'star', 'ellipse'][i], x, y, r, r, c, { rotation: [-14, 12, 10, 16, -8, 0][i], radius: 10 }));
            s.text(t('design_thanks'), 200, 350, 1100, 180, '#2A1760', CENTER); s.text(t('design_sample'), 300, 600, 900, 46, '#5A4A78', CENTER);
            s.shape('rect', 690, 710, 120, 12, '#F47230', { radius: 6 });
            return s.page;
        } }
    ];

    // ---------------------------------------------------------------- the stage
    const FONTS = ['Munetios UI v4 Font', 'Google Sans Flex', 'Abel', 'Archivo', 'Arimo', 'Asap', 'Barlow', 'Bebas Neue|cursive', 'Cabin', 'Comic Neue|cursive', 'Comic Relief|cursive', 'Comic Sans MS|cursive', 'Cormorant Garamond|serif', 'Courier New|monospace', 'Crimson Text|serif', 'DM Sans', 'Dancing Script|cursive', 'Dosis', 'EB Garamond|serif', 'Exo 2', 'Fira Sans', 'Georgia|serif', 'Google Sans', 'Google Sans Code|monospace', 'Heebo', 'Hind', 'IBM Plex Sans', 'Indie Flower|cursive', 'Inter', 'Josefin Sans', 'Karla', 'Lato', 'Lexend', 'Lora|serif', 'Manrope', 'Merriweather|serif', 'Mona Sans', 'Montserrat', 'Mukta', 'Noto Sans', 'Nunito', 'Open Sans', 'Oswald', 'Overpass', 'PT Sans', 'Pacifico|cursive', 'Playfair Display|serif', 'Poppins', 'Questrial', 'Quicksand', 'Raleway', 'Roboto', 'Roboto Mono|monospace', 'Rubik', 'Shadows Into Light|cursive', 'Signika', 'Source Sans Pro', 'Tajawal', 'Times New Roman|serif', 'Titillium Web', 'Work Sans']
        .map(f => { const [name, kind = 'sans-serif'] = f.split('|'), value = `'${name}', ${kind}`; return { value, label: name, font: value }; });
    const TOOLS = [
        { id: 'select', icon: 'arrow_selector_tool', labelKey: 'design_select' }, { id: 'pan', icon: 'pan_tool', labelKey: 'design_pan' }, { id: 'pen', icon: 'draw', labelKey: 'design_pen' },
        { id: 'highlighter', icon: 'ink_highlighter', labelKey: 'design_highlighter' }, { id: 'eraser', icon: 'ink_eraser', labelKey: 'design_eraser' }
    ];
    const STYLE_KEYS = ['opacity', 'shadow', 'fill', 'stroke', 'strokeWidth', 'strokeStyle', 'radius', 'font', 'fontSize', 'weight', 'italic', 'align', 'valign', 'lineHeight', 'letterSpacing', 'color', 'headerFill', 'headerColor', 'startHead', 'endHead'];
    const TYPE_INFO = { line: ['design_line', 'horizontal_rule'], text: ['design_text', 'text_fields'], stroke: ['design_pen', 'draw'], image: ['design_image', 'image'], icon: ['design_icon', 'emoji_symbols'], sticky: ['design_sticky', 'sticky_note_2'], table: ['design_table', 'table'], qr: ['design_qr', 'qr_code_2'], group: ['design_group', 'group_work'] };
    const CHART_INFO = { bar: ['design_bar', 'bar_chart'], line: ['design_line_chart', 'show_chart'], pie: ['design_pie', 'pie_chart'] };
    const layerName = (o, t) => o.name || (['text', 'sticky', 'shape'].includes(o.type) && String(o.text || '').trim().split('\n')[0]) || t(describe(o)[0]);
    const describe = o => o.type === 'shape' ? SHAPE_LABELS[o.shape] : o.type === 'chart' ? CHART_INFO[o.chart] : o.type === 'stroke' && o.highlighter ? ['design_highlighter', 'ink_highlighter'] : TYPE_INFO[o.type];
    const FLIPS = ['shape', 'line', 'stroke', 'image', 'icon', 'group'];
    let copiedStyle = null, stageSeed = 0;
    const STYLE = `
.omni-design-2d{position:absolute;inset:0;overflow:hidden;touch-action:none;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;outline:none;font:400 18px/1.4 'Munetios UI v4 Font',sans-serif;color:var(--mu-text,#1d2433)}
.omni-design-2d .od2-paper{position:absolute;left:0;top:0;transform-origin:0 0;box-shadow:0 12px 40px rgba(12,6,40,.22),0 1px 4px rgba(12,6,40,.18)}
.omni-design-2d .od2-paper.od2-clear{background:repeating-conic-gradient(#dcdce4 0% 25%,#ffffff 0% 50%) 0 0/24px 24px}
.omni-design-2d svg{position:absolute;left:0;top:0;width:100%;height:100%;overflow:hidden;pointer-events:none}
.omni-design-2d .od2-edit{position:absolute;left:0;top:0;width:0;height:0;transform-origin:0 0}
.omni-design-2d .od2-edit textarea{position:absolute;box-sizing:content-box;margin:0;padding:0;border:0;border-radius:0;outline:0;background:none;box-shadow:none;resize:none;overflow:hidden;min-width:0;min-height:0;max-width:none;max-height:none;white-space:pre-wrap;overflow-wrap:anywhere;word-break:normal;text-rendering:geometricPrecision;text-transform:none;text-indent:0;user-select:text;-webkit-user-select:text;touch-action:auto;appearance:none;-webkit-appearance:none;transition:none}
.omni-design-2d .od2-chip{position:absolute;left:0;top:0;padding:4px 14px;border-radius:999px;border:1px solid var(--mu-border,rgba(29,36,51,.11));background:rgba(20,8,52,.5);-webkit-backdrop-filter:blur(2px);backdrop-filter:blur(2px);color:#fff;font-size:18px;white-space:nowrap;pointer-events:none;text-shadow:0 0 3px rgba(0,0,0,.9)}
.omni-design-2d .od2-chip[hidden]{display:none}
.omni-design-2d .od2-frame{fill:none;stroke:var(--mu-accent,#8f5cff);stroke-width:2}
.omni-design-2d .od2-halo{fill:none;stroke:#fff;stroke-opacity:.8;stroke-width:4}
.omni-design-2d .od2-dash{stroke-dasharray:7 5}
.omni-design-2d .od2-handle{fill:#fff;stroke:var(--mu-accent,#8f5cff);stroke-width:2}
.omni-design-2d .od2-turn{fill:none;stroke:var(--mu-accent,#8f5cff);stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
.omni-design-2d .od2-guide{stroke:#ec3d8f;stroke-width:1.5}
.omni-design-2d .od2-marquee{fill:var(--mu-accent,#8f5cff);fill-opacity:.12;stroke:var(--mu-accent,#8f5cff);stroke-width:1.5}`;

    function createStage(host, ctx) {
        const t = (key, vars) => ctx.t(key, vars), svgNs = 'http://www.w3.org/2000/svg', uid = 'od2' + (++stageSeed);
        const make = (tag, name, ns) => { const el = ns ? document.createElementNS(svgNs, tag) : document.createElement(tag); if (name) el.setAttribute('class', name); return el; };
        const root = make('div', 'omni-design-2d'), style = make('style'), paper = make('div', 'od2-paper'), scene = make('svg', 'od2-scene', true), view = make('g', '', true), backdrop = make('g', '', true), content = make('g', '', true), draft = make('g', '', true), overlay = make('svg', 'od2-overlay', true), editLayer = make('div'), chip = make('div', 'od2-chip');
        root.tabIndex = -1; root.setAttribute('role', 'application'); root.setAttribute('aria-label', t('design_page'));
        style.textContent = STYLE; chip.hidden = true; overlay.setAttribute('aria-hidden', 'true');
        view.append(backdrop, content, draft); scene.append(view); root.append(style, paper, scene, overlay, editLayer, chip); host.append(root);

        let page = null, zoom = 1, panX = 0, panY = 0, fitted = false, autoFit = true, width = 0, height = 0;
        let selected = [], scope = [], tool = 'select', drag = null, editor = null, hover = null, active = false, destroyed = false, pinch = null, pressTimer = 0, touchBlocked = false;
        let guides = [], lastTap = null, lastType = 'mouse', cell = null;
        const pointers = new Map(), drawn = new Map(), urls = new Map();
        const pens = { pen: { color: '#6A4CE2', width: 0 }, highlighter: { color: '#FFD84A', width: 0 } };
        const readOnly = () => !!ctx.readOnly();
        const coarse = () => lastType === 'touch' || typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
        const unit = () => page ? Math.min(page.width, page.height) / 1080 : 1;

        // ---- finding objects. A frame is the place of the parent group on the page (it can turn, never stretch).
        function find(id, list = page ? page.objects : [], parents = []) {
            for (const o of list) {
                if (o.id === id) return { o, list, parents };
                if (o.children) { const found = find(id, o.children, [...parents, o]); if (found) return found; }
            }
            return null;
        }
        const frameOf = parents => ({ m: parents.reduce((m, g) => mul(m, objectMatrix(g)), IDENTITY), rot: parents.reduce((a, g) => a + g.rotation, 0) });
        const scopeGroups = () => scope.length ? (f => f ? [...f.parents, f.o] : [])(find(scope[scope.length - 1])) : [];
        const scopeList = () => { const g = scopeGroups(); return g.length ? g[g.length - 1].children : page ? page.objects : []; };
        const frame = () => frameOf(scopeGroups());
        const items = () => { const list = scopeList(); return list.filter(o => selected.includes(o.id)); };
        const movable = () => items().filter(o => !o.locked);
        const center = o => [o.x + o.w / 2, o.y + o.h / 2];
        function worldBox(o, f) { const [cx, cy] = apply(f.m, ...center(o)); return { cx, cy, w: o.w, h: o.h, rot: o.rotation + f.rot }; }
        function setCenter(o, f, cx, cy) { const [x, y] = apply(invert(f.m), cx, cy); o.x = x - o.w / 2; o.y = y - o.h / 2; }
        const boxPoint = (b, x, y) => { const [dx, dy] = spin(x * b.w / 2, y * b.h / 2, b.rot); return [b.cx + dx, b.cy + dy]; };
        const boxCorners = b => [boxPoint(b, -1, -1), boxPoint(b, 1, -1), boxPoint(b, 1, 1), boxPoint(b, -1, 1)];
        const worldBounds = (list, f) => boundsOf(list.flatMap(o => boxCorners(worldBox(o, f))));
        function selectionBox(list = items(), f = frame()) {
            if (!list.length) return null;
            if (list.length === 1) return worldBox(list[0], f);
            const b = worldBounds(list, f);
            return { cx: b.x + b.w / 2, cy: b.y + b.h / 2, w: b.w, h: b.h, rot: 0 };
        }
        function restore(o, saved) { for (const key of Object.keys(o)) delete o[key]; Object.assign(o, clone(saved)); }
        function refitScope() { const groups = scopeGroups(); for (const g of groups.reverse()) if (g.children.length) fitGroup(g); }
        function dropEmptyGroups(list = page.objects) {
            for (let i = list.length - 1; i >= 0; i--) if (list[i].children) { dropEmptyGroups(list[i].children); if (!list[i].children.length) list.splice(i, 1); }
            while (scope.length && !find(scope[scope.length - 1])) scope.pop();
        }

        // ---- drawing
        function assetUrl(id) {
            if (urls.has(id)) return urls.get(id);
            const source = safeAsset(ctx.asset(id));
            if (!source) return '';
            let url = source;
            try {
                const comma = source.indexOf(','), head = source.slice(5, comma), body = source.slice(comma + 1);
                const bytes = /;base64/i.test(head) ? Uint8Array.from(atob(body), c => c.charCodeAt(0)) : new TextEncoder().encode(decodeURIComponent(body));
                url = URL.createObjectURL(new Blob([bytes], { type: head.split(';')[0] }));
            } catch { /* Keep the data URL. */ }
            urls.set(id, url);
            return url;
        }
        function markup(o) {
            const asset = id => safeAsset(ctx.asset(id));
            return svgNode(buildNode(o, { asset, editing: editor && { id: editor.id, ...editor.cell } }), { prefix: uid + '-' + o.id + '-', count: 0, href: assetUrl });
        }
        function drawObject(o) {
            let entry = drawn.get(o.id);
            if (!entry) { entry = { g: make('g', '', true), html: '' }; entry.g.setAttribute('data-id', o.id); drawn.set(o.id, entry); }
            const html = o.hidden ? '' : markup(o);
            if (html !== entry.html) { entry.g.innerHTML = html; entry.html = html; }
            return entry.g;
        }
        function render() {
            if (destroyed || !page) return;
            const keep = new Set();
            let next = content.firstChild;
            for (const o of page.objects) {
                fitContent(o);
                keep.add(o.id);
                const g = drawObject(o);
                if (g === next) next = next.nextSibling; else content.insertBefore(g, next);
            }
            for (const [id, entry] of drawn) if (!keep.has(id)) { entry.g.remove(); drawn.delete(id); }
            const env = { prefix: uid + '-page-', count: 0 }, defs = [];
            const fill = page.background === 'transparent' ? '' : `<rect width="${fmt(page.width)}" height="${fmt(page.height)}" fill="${svgPaint(page.background, [0, 0, page.width, page.height], env, defs)}"/>`;
            const html = (defs.length ? `<defs>${defs.join('')}</defs>` : '') + fill;
            if (backdrop.dataset.html !== html) { backdrop.innerHTML = html; backdrop.dataset.html = html; }
            paper.classList.toggle('od2-clear', !fill);
            drawView();
        }
        // Redraws only the changed parts while dragging.
        function drawSelection() {
            const top = scope.length ? scopeGroups().slice(0, 1) : items();
            for (const o of top) drawObject(o);
            drawOverlay();
        }
        function drawView() {
            if (!page) return;
            view.setAttribute('transform', `matrix(${zoom} 0 0 ${zoom} ${panX} ${panY})`);
            paper.style.width = page.width * zoom + 'px'; paper.style.height = page.height * zoom + 'px'; paper.style.transform = `translate(${panX}px,${panY}px)`;
            placeEditor(); drawOverlay();
        }
        const toScreen = ([x, y]) => [x * zoom + panX, y * zoom + panY];
        const toPage = (x, y) => [(x - panX) / zoom, (y - panY) / zoom];
        function pointOf(e) { const r = root.getBoundingClientRect(), k = r.width ? root.offsetWidth / r.width : 1; return [(e.clientX - r.left) * k, (e.clientY - r.top) * k]; }

        const lineEndsWorld = (o, f) => { const b = worldBox(o, f); return [boxPoint(b, -1, 0), boxPoint(b, 1, 0)]; };
        function handles() {
            const list = items();
            if (!list.length || readOnly() || editor || tool !== 'select' || list.some(o => o.locked) || drag && drag.type === 'marquee') return [];
            const f = frame();
            if (list.length === 1 && list[0].type === 'line') return lineEndsWorld(list[0], f).map((p, i) => ({ id: i ? 'end' : 'start', at: toScreen(p), end: i }));
            const b = selectionBox(list, f), sw = b.w * zoom, sh = b.h * zoom, only = list.length === 1 ? list[0].type : '', room = coarse() ? 60 : 36, out = [];
            // Tiny selections keep their handles a little outside, so the object can still be grabbed.
            const px = sw < room ? (room - sw) / 2 : 0, py = sh < room ? (room - sh) / 2 : 0;
            const at = (x, y, extra = 0) => { const [cx, cy] = toScreen([b.cx, b.cy]), [dx, dy] = spin(x * (sw / 2 + px), y * (sh / 2 + py + extra), b.rot); return [cx + dx, cy + dy]; };
            const sides = !['icon', 'qr'].includes(only);
            if (sides && sh + 2 * py >= room * 1.4) out.push({ id: 'e', x: 1, y: 0 }, { id: 'w', x: -1, y: 0 });
            if (sides && only !== 'text' && sw + 2 * px >= room * 1.4) out.push({ id: 'n', x: 0, y: -1 }, { id: 's', x: 0, y: 1 });
            if (only === 'text' && !out.length) out.push({ id: 'e', x: 1, y: 0 });
            out.push({ id: 'nw', x: -1, y: -1 }, { id: 'ne', x: 1, y: -1 }, { id: 'se', x: 1, y: 1 }, { id: 'sw', x: -1, y: 1 });
            for (const h of out) h.at = at(h.x, h.y);
            const gap = coarse() ? 46 : 34, above = at(0, -1, gap), below = at(0, 1, gap), fits = p => p[0] > 12 && p[1] > 12 && p[0] < width - 12 && p[1] < height - 12;
            out.push(fits(above) || !fits(below) ? { id: 'rotate', at: above, from: at(0, -1) } : { id: 'rotate', at: below, from: at(0, 1) });
            return out;
        }
        function drawOverlay() {
            if (!page) { overlay.innerHTML = ''; chip.hidden = true; return; }
            const poly = (points, name) => `<polygon class="${name}" points="${points.map(p => p.map(fmt).join(',')).join(' ')}"/>`, outline2 = (points, extra = '') => poly(points, 'od2-halo') + poly(points, 'od2-frame' + extra);
            let html = '';
            const f = frame(), list = items();
            for (const g of scopeGroups()) { const parent = find(g.id).parents; html += outline2(boxCorners(worldBox(g, frameOf(parent))).map(toScreen), ' od2-dash'); }
            if (hover && !drag && !selected.includes(hover) && !editor) { const h = find(hover); if (h) html += outline2(boxCorners(worldBox(h.o, frameOf(h.parents))).map(toScreen)); }
            for (const o of list) if (!editor || editor.id !== o.id) html += outline2(boxCorners(worldBox(o, f)).map(toScreen), o.locked ? ' od2-dash' : '');
            if (editor) { const e = find(editor.id); if (e) html += outline2(boxCorners(worldBox(e.o, frameOf(e.parents))).map(toScreen)); }
            if (list.length > 1) html += poly(boxCorners(selectionBox(list, f)).map(toScreen), 'od2-frame');
            for (const g of guides) { const [x1, y1] = toScreen([g.x1, g.y1]), [x2, y2] = toScreen([g.x2, g.y2]); html += `<line class="od2-guide" x1="${fmt(x1)}" y1="${fmt(y1)}" x2="${fmt(x2)}" y2="${fmt(y2)}"/>`; }
            if (drag && drag.type === 'marquee' && drag.moved) { const [x1, y1] = drag.from, [x2, y2] = drag.to; html += `<rect class="od2-marquee" x="${fmt(Math.min(x1, x2))}" y="${fmt(Math.min(y1, y2))}" width="${fmt(Math.abs(x2 - x1))}" height="${fmt(Math.abs(y2 - y1))}"/>`; }
            const busy = drag && drag.moved && ['move', 'rotate'].includes(drag.type), r = coarse() ? 10 : 7;
            if (!busy) for (const h of handles()) {
                const [x, y] = h.at.map(fmt);
                if (h.id === 'rotate') html += `<line class="od2-frame" x1="${fmt(h.from[0])}" y1="${fmt(h.from[1])}" x2="${x}" y2="${y}"/><circle class="od2-handle" data-handle="rotate" cx="${x}" cy="${y}" r="${r + 5}"/><path class="od2-turn" transform="translate(${x} ${y})" d="M4.6 -2.4A5.2 5.2 0 1 0 5 1.6M5 -5.6V-2H1.4"/>`;
                else html += `<circle class="od2-handle" data-handle="${h.id}" cx="${x}" cy="${y}" r="${r}"/>`;
            }
            overlay.innerHTML = html;
            ctx.drawn?.();
            const label = drag && drag.moved && drag.label;
            chip.hidden = !label;
            if (label) {
                if (chip.textContent !== label) chip.textContent = label;
                const pts = list.length ? boxCorners(selectionBox(list, f)).map(toScreen) : [[0, 0]], b = boundsOf(pts);
                const x = clamp(b.x + b.w / 2 - chip.offsetWidth / 2, 8, Math.max(8, width - chip.offsetWidth - 8)), y = clamp(b.y + b.h + 16, 8, Math.max(8, height - chip.offsetHeight - 8));
                chip.style.transform = `translate(${x}px,${y}px)`;
            }
        }

        // ---- view
        function measure() { width = root.clientWidth; height = root.clientHeight; }
        function zoomFit() {
            measure();
            if (!page) return;
            if (!width || !height) { fitted = false; return; }
            const pad = Math.min(48, width * .06);
            zoom = clamp(Math.min((width - 2 * pad) / page.width, (height - 2 * pad) / page.height), .005, 64);
            panX = (width - page.width * zoom) / 2; panY = (height - page.height * zoom) / 2;
            fitted = true; autoFit = true;
            drawView(); ctx.viewChanged();
        }
        function zoomAt(next, x, y) {
            next = clamp(Number.isFinite(next) ? next : zoom, .005, 64);
            const [px, py] = toPage(x, y);
            zoom = next; panX = x - px * zoom; panY = y - py * zoom; autoFit = false;
            drawView(); ctx.viewChanged();
        }
        function panBy(dx, dy) {
            panX += dx; panY += dy; autoFit = false;
            // Part of the page always stays in reach.
            const edge = 60;
            panX = clamp(panX, edge - page.width * zoom - width / 2, width * 1.5 - edge); panY = clamp(panY, edge - page.height * zoom - height / 2, height * 1.5 - edge);
            drawView(); ctx.viewChanged();
        }
        function resize() {
            if (destroyed) return;
            const w = width, h = height;
            measure();
            if (!page || !width || !height) return;
            if (!fitted || autoFit) return zoomFit();
            if (w !== width || h !== height) { panX += (width - w) / 2; panY += (height - h) / 2; }
            drawView();
        }

        // ---- selection
        function setSelection(ids, nextScope = scope) {
            const same = ids.length === selected.length && ids.every(id => selected.includes(id)) && nextScope.join() === scope.join();
            scope = nextScope; selected = ids;
            if (cell && !ids.includes(cell.id)) cell = null;
            drawOverlay();
            if (!same) ctx.selectionChanged();
        }
        function select(ids) {
            if (editor) stopEditing();
            const found = (Array.isArray(ids) ? ids : [ids]).map(id => find(id)).filter(Boolean);
            if (!found.length) return setSelection([], []);
            const list = found[0].list;
            setSelection([...new Set(found.filter(f => f.list === list).map(f => f.o.id))], found[0].parents.map(g => g.id));
        }
        function hitObject(o, x, y, tolerance) {
            const [lx, ly] = apply(invert(objectMatrix(o)), x, y);
            if (o.type === 'group') return o.children.some(c => !c.hidden && hitObject(c, lx, ly, tolerance));
            const half = o.stroke && o.stroke !== 'none' ? (o.strokeWidth || 0) / 2 : 0, fx = o.flipX ? o.w - lx : lx, fy = o.flipY ? o.h - ly : ly;
            if (o.type === 'line') return segmentDistance(lx, ly, [0, 0], [o.w, 0]) <= Math.max(half, o.startHead !== 'none' || o.endHead !== 'none' ? half * 2 : 0) + tolerance;
            if (lx < -half - tolerance || ly < -half - tolerance || lx > o.w + half + tolerance || ly > o.h + half + tolerance) {
                if (o.type !== 'stroke') return false;
            }
            if (o.type === 'stroke') {
                const pts = []; for (let i = 0; i + 2 < o.points.length; i += 3) pts.push([o.points[i] * o.w, o.points[i + 1] * o.h]);
                return pts.length === 1 ? Math.hypot(fx - pts[0][0], fy - pts[0][1]) <= half + tolerance : contourDistance([pts], fx, fy) <= half + tolerance;
            }
            if (o.type === 'shape') {
                const contours = flatten(shapePath(o));
                if (o.fill !== 'none' && insideContours(contours, fx, fy)) return true;
                if (o.text) { const b = wordBox(o); if (lx >= b.x && lx <= b.x + b.w && ly >= b.y && ly <= b.y + b.h) return true; }
                return contourDistance(contours, fx, fy) <= half + (o.fill === 'none' ? tolerance : tolerance / 2);
            }
            return true;
        }
        function hitTest([x, y], list = scopeList(), f = frame()) {
            const [lx, ly] = apply(invert(f.m), x, y), tolerance = (coarse() ? 12 : 5) / zoom;
            for (let i = list.length - 1; i >= 0; i--) if (!list[i].hidden && hitObject(list[i], lx, ly, tolerance)) return list[i];
            return null;
        }
        function hitHandle([x, y]) {
            const list = handles(), reach = coarse() ? 22 : 11;
            let best = null, low = Infinity;
            for (const h of list) { const d = Math.hypot(h.at[0] - x, h.at[1] - y); if (d <= (h.id === 'rotate' ? reach + 3 : reach) && d < low) { low = d; best = h; } }
            return best;
        }
        function cursorFor(h) {
            if (!h) return '';
            if (h.id === 'rotate') return 'grab';
            if (h.end != null) return 'move';
            const b = selectionBox(), a = ((Math.atan2(h.y, h.x) / RAD + (b ? b.rot : 0)) % 180 + 180) % 180;
            return ['ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize'][Math.round(a / 45) % 4];
        }

        // ---- guides
        function snapLines() {
            const xs = [[0, 0, page.height], [page.width / 2, 0, page.height], [page.width, 0, page.height]], ys = [[0, 0, page.width], [page.height / 2, 0, page.width], [page.height, 0, page.width]], f = frame();
            for (const o of scopeList()) {
                if (o.hidden || selected.includes(o.id)) continue;
                const b = worldBounds([o], f);
                xs.push([b.x, b.y, b.y + b.h], [b.x + b.w / 2, b.y, b.y + b.h], [b.x + b.w, b.y, b.y + b.h]);
                ys.push([b.y, b.x, b.x + b.w], [b.y + b.h / 2, b.x, b.x + b.w], [b.y + b.h, b.x, b.x + b.w]);
            }
            return { xs, ys };
        }
        function closest(lines, values) {
            let best = null;
            for (const v of values) for (const line of lines) { const d = line[0] - v; if (Math.abs(d) <= 7 / zoom && (!best || Math.abs(d) < Math.abs(best.d) - 1e-9)) best = { d, line }; }
            return best;
        }
        const guideX = (hit, b) => ({ x1: hit.line[0], x2: hit.line[0], y1: Math.min(hit.line[1], b.y), y2: Math.max(hit.line[2], b.y + b.h) });
        const guideY = (hit, b) => ({ y1: hit.line[0], y2: hit.line[0], x1: Math.min(hit.line[1], b.x), x2: Math.max(hit.line[2], b.x + b.w) });

        // ---- drags
        function beginDrag(type, e, extra) {
            const list = movable();
            drag = { type, id: e.pointerId, from: pointOf(e), to: pointOf(e), start: toPage(...pointOf(e)), moved: false, saved: list.map(o => ({ o, copy: clone(o) })), before: [...selected], ...extra };
        }
        function moveDrag(e) {
            drag.to = pointOf(e);
            if (!drag.moved) {
                if (Math.hypot(drag.to[0] - drag.from[0], drag.to[1] - drag.from[1]) < (e.pointerType === 'touch' ? 8 : 3) && !drag.instant) return;
                drag.moved = true; clearTimeout(pressTimer); hover = null;
                if (drag.type === 'move' && drag.copy) startCopy();
                if (['move', 'resize', 'end'].includes(drag.type)) drag.lines = snapLines();
            }
            const p = toPage(...drag.to), free = (e.altKey && !drag.copy) || e.ctrlKey || e.metaKey || drag.copy && e.altKey;
            guides = [];
            if (drag.type === 'pan') { panX = drag.panX + drag.to[0] - drag.from[0]; panY = drag.panY + drag.to[1] - drag.from[1]; panBy(0, 0); }
            else if (drag.type === 'marquee') marquee(p);
            else if (drag.type === 'move') moveItems(p, free, e.shiftKey);
            else if (drag.type === 'resize') resizeItems(p, free, e.shiftKey);
            else if (drag.type === 'rotate') rotateItems(p, free, e.shiftKey);
            else if (drag.type === 'end') moveEnd(p, free, e.shiftKey);
        }
        function startCopy() {
            const list = scopeList(), copies = [];
            for (const { o } of drag.saved) { const c = fresh(o); list.splice(list.indexOf(o) + 1, 0, c); copies.push(c); }
            drag.copies = copies; drag.saved = copies.map(o => ({ o, copy: clone(o) }));
            selected = copies.map(o => o.id); render(); ctx.selectionChanged();
        }
        function moveItems(p, free, straight) {
            let dx = p[0] - drag.start[0], dy = p[1] - drag.start[1];
            if (straight) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }
            const b = drag.bounds || (drag.bounds = worldBounds(drag.saved.map(s => s.copy), frame()));
            if (!free) {
                const sx = straight && !dx ? null : closest(drag.lines.xs, [b.x + dx, b.x + b.w / 2 + dx, b.x + b.w + dx]), sy = straight && !dy ? null : closest(drag.lines.ys, [b.y + dy, b.y + b.h / 2 + dy, b.y + b.h + dy]);
                if (sx) dx += sx.d; if (sy) dy += sy.d;
                const now = { x: b.x + dx, y: b.y + dy, w: b.w, h: b.h };
                if (sx) guides.push(guideX(sx, now)); if (sy) guides.push(guideY(sy, now));
            }
            const [lx, ly] = spin(dx, dy, -frame().rot);
            for (const { o, copy } of drag.saved) { o.x = copy.x + lx; o.y = copy.y + ly; }
            drag.label = Math.round(b.x + dx) + ', ' + Math.round(b.y + dy);
            drawSelection();
        }
        function resizeItems(p, free, shift) {
            const { handle: h, box: b, saved } = drag, f = frame(), only = saved.length === 1 ? saved[0].copy : null, corner = h.x && h.y;
            let [dx, dy] = spin(p[0] - drag.start[0], p[1] - drag.start[1], -b.rot);
            const fixedRatio = only && ['text', 'icon', 'qr'].includes(only.type), usual = !only || ['image', 'group', 'stroke'].includes(only.type);
            const ratio = corner && (fixedRatio || (usual ? !shift : shift));
            if (!free && !ratio && Math.abs(b.rot % 360) < .01) {
                const ex = h.x && closest(drag.lines.xs, [b.cx + h.x * b.w / 2 + dx]), ey = h.y && closest(drag.lines.ys, [b.cy + h.y * b.h / 2 + dy]), area = { x: b.cx - b.w / 2, y: b.cy - b.h / 2, w: b.w, h: b.h };
                if (ex) { dx += ex.d; guides.push(guideX(ex, area)); }
                if (ey) { dy += ey.d; guides.push(guideY(ey, area)); }
            }
            const least = Math.max(1, 4 / zoom);
            let w = Math.max(Math.min(least, b.w || least), b.w + h.x * dx), hh = Math.max(Math.min(least, b.h || least), b.h + h.y * dy);
            if (ratio) {
                const d = b.w * b.w + b.h * b.h || 1, k = Math.max(1 + (h.x * dx * b.w + h.y * dy * b.h) / d, least / Math.max(b.w, b.h, least));
                w = b.w * k; hh = b.h * k;
            } else if (only && (only.type === 'icon' || only.type === 'qr')) w = hh = Math.max(w, hh);
            const anchor = boxPoint(b, -h.x, -h.y);
            if (only) {
                const o = saved[0].o;
                restore(o, only);
                if (only.type === 'text' && !corner) o.w = Math.max(o.fontSize * .5, w);
                else sizeObject(o, w, hh, ratio && (only.type !== 'image') ? (b.w ? w / b.w : hh / (b.h || 1)) : only.type === 'group' ? Math.min(b.w ? w / b.w : 1, b.h ? hh / b.h : 1) : 1);
                fitContent(o);
                // The side opposite the handle stays where it was, whatever size the content asked for.
                const [ax, ay] = spin(-h.x * o.w / 2, (only.type === 'text' && !h.y ? -1 : -h.y) * o.h / 2, b.rot), fixed = only.type === 'text' && !h.y ? boxPoint(b, -h.x, -1) : anchor;
                setCenter(o, f, fixed[0] - ax, fixed[1] - ay);
                drag.label = Math.round(o.w) + ' \u00D7 ' + Math.round(o.h);
            } else {
                const sx = b.w ? w / b.w : 1, sy = b.h ? hh / b.h : 1;
                for (const { o, copy } of saved) {
                    const c = clone(copy), [cx, cy] = apply(f.m, ...center(copy));
                    c.x = cx - anchor[0] - c.w / 2; c.y = cy - anchor[1] - c.h / 2; c.rotation += f.rot;
                    scaleObject(c, sx, sy);
                    c.x += anchor[0]; c.y += anchor[1];
                    const [wx, wy] = center(c);
                    c.rotation = angleOf(c.rotation - f.rot);
                    restore(o, c); setCenter(o, f, wx, wy); fitContent(o);
                }
                drag.label = Math.round(w) + ' \u00D7 ' + Math.round(hh);
            }
            drawSelection();
        }
        function rotateItems(p, free, shift) {
            const { box: b, saved } = drag, f = frame();
            let turn = (Math.atan2(p[1] - b.cy, p[0] - b.cx) - Math.atan2(drag.start[1] - b.cy, drag.start[0] - b.cx)) / RAD;
            let to = b.rot + turn;
            if (shift) to = Math.round(to / 15) * 15;
            else if (!free && Math.abs(to / 90 - Math.round(to / 90)) * 90 < 2) to = Math.round(to / 90) * 90;
            turn = to - b.rot;
            for (const { o, copy } of saved) {
                const [cx, cy] = apply(f.m, ...center(copy)), [dx, dy] = spin(cx - b.cx, cy - b.cy, turn);
                o.rotation = angleOf(copy.rotation + turn);
                setCenter(o, f, b.cx + dx, b.cy + dy);
            }
            drag.label = Math.round(angleOf(to)) + '\u00B0';
            drawSelection();
        }
        function placeLine(o, f, a, b) {
            o.w = Math.hypot(b[0] - a[0], b[1] - a[1]);
            if (o.w > .01) o.rotation = angleOf(Math.atan2(b[1] - a[1], b[0] - a[0]) / RAD - f.rot);
            setCenter(o, f, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
        }
        function moveEnd(p, free, shift) {
            const { o, copy } = drag.saved[0], f = frame(), ends = lineEndsWorld(copy, f), other = ends[1 - drag.end];
            let q = [ends[drag.end][0] + p[0] - drag.start[0], ends[drag.end][1] + p[1] - drag.start[1]];
            if (shift) {
                const a = Math.round(Math.atan2(q[1] - other[1], q[0] - other[0]) / RAD / 15) * 15, l = Math.hypot(q[0] - other[0], q[1] - other[1]);
                q = [other[0] + Math.cos(a * RAD) * l, other[1] + Math.sin(a * RAD) * l];
            } else if (!free) {
                const lines = { xs: [...drag.lines.xs, [other[0], other[1], other[1]]], ys: [...drag.lines.ys, [other[1], other[0], other[0]]] };
                const sx = closest(lines.xs, [q[0]]), sy = closest(lines.ys, [q[1]]);
                if (sx) q[0] += sx.d; if (sy) q[1] += sy.d;
                const b = { x: q[0], y: q[1], w: 0, h: 0 };
                if (sx) guides.push(guideX(sx, b)); if (sy) guides.push(guideY(sy, b));
            }
            placeLine(o, f, ...(drag.end ? [other, q] : [q, other]));
            drag.label = Math.round(o.w) + ' px, ' + Math.round(o.rotation + f.rot) + '\u00B0';
            drawSelection();
        }
        function marquee(p) {
            const x1 = Math.min(p[0], drag.start[0]), y1 = Math.min(p[1], drag.start[1]), x2 = Math.max(p[0], drag.start[0]), y2 = Math.max(p[1], drag.start[1]), f = frame();
            const inside = scopeList().filter(o => { if (o.hidden || o.locked) return false; const b = worldBounds([o], f); return b.x < x2 && b.x + b.w > x1 && b.y < y2 && b.y + b.h > y1; }).map(o => o.id);
            const next = drag.add ? [...new Set([...drag.before, ...inside])] : inside;
            setSelection(next);
        }

        // ---- pen, highlighter, eraser
        function penPoint(e) {
            const [x, y] = toPage(...pointOf(e)), last = drag.points[drag.points.length - 1], pressure = e.pointerType === 'pen' && e.pressure > 0 ? e.pressure : .5;
            if (last && Math.hypot(x - last[0], y - last[1]) * zoom < 1.5) return;
            // A light pull toward the last point removes hand jitter.
            drag.points.push(last ? [last[0] + (x - last[0]) * .7, last[1] + (y - last[1]) * .7, last[2] + (pressure - last[2]) * .5] : [x, y, pressure]);
            drag.tip = [x, y, pressure];
        }
        function penObject(points) {
            const b = boundsOf(points), pen = pens[drag.tool];
            return { id: newId(), type: 'stroke', x: b.x, y: b.y, w: b.w, h: b.h, stroke: pen.color, strokeWidth: pen.width, highlighter: drag.tool === 'highlighter', points: points.flatMap(p => [round(b.w ? (p[0] - b.x) / b.w : 0, 5), round(b.h ? (p[1] - b.y) / b.h : 0, 5), round(p[2], 3)]) };
        }
        function drawPen(e) {
            for (const step of e.getCoalescedEvents && e.getCoalescedEvents().length ? e.getCoalescedEvents() : [e]) penPoint(step);
            drag.moved = true;
            draft.innerHTML = markup(normalizeObject(penObject(drag.points), new Set()));
        }
        function erase(e) {
            const p = toPage(...pointOf(e)), last = drag.last || p, steps = Math.max(1, Math.ceil(Math.hypot(p[0] - last[0], p[1] - last[1]) * zoom / 6)), tolerance = (coarse() ? 14 : 8) / zoom;
            let removed = false;
            for (let s = 0; s <= steps; s++) {
                const x = last[0] + (p[0] - last[0]) * s / steps, y = last[1] + (p[1] - last[1]) * s / steps;
                for (let i = page.objects.length - 1; i >= 0; i--) { const o = page.objects[i]; if (o.type === 'stroke' && !o.locked && !o.hidden && hitObject(o, x, y, tolerance)) { page.objects.splice(i, 1); removed = drag.erased = true; } }
            }
            drag.last = p;
            if (removed) render();
        }

        // Ends the current drag. keep = false puts everything back (Escape, lost pointer, second finger).
        function endDrag(keep) {
            clearTimeout(pressTimer);
            const d = drag;
            if (!d) return;
            drag = null; guides = []; draft.innerHTML = '';
            let changed = false;
            if (!keep) {
                if (d.copies) { const list = scopeList(); for (const c of d.copies) { const i = list.indexOf(c); if (i >= 0) list.splice(i, 1); } selected = d.before; ctx.selectionChanged(); }
                else if (['move', 'resize', 'rotate', 'end'].includes(d.type)) for (const { o, copy } of d.saved) restore(o, copy);
                if (d.objects) page.objects.splice(0, page.objects.length, ...d.objects);
                if (d.type === 'marquee') setSelection(d.before);
            } else if (d.type === 'draw') {
                if (d.tip && d.points.length > 1) d.points.push(d.tip);
                drag = d;
                const o = normalizeObject(penObject(d.points), new Set());
                drag = null;
                if (o) { page.objects.push(o); changed = true; }
            } else if (d.type === 'erase') changed = !!d.erased;
            else if (d.moved && ['move', 'resize', 'rotate', 'end'].includes(d.type)) { refitScope(); changed = true; }
            render(); updateCursor(null);
            if (changed) ctx.commit();
            if (changed) ctx.selectionChanged();
        }

        // ---- pointer events
        function down(e) {
            if (!page || destroyed) return;
            if (editor && editor.wrap.contains(e.target)) return;
            lastType = e.pointerType || 'mouse';
            if (editor) stopEditing();
            root.focus({ preventScroll: true });
            const at = pointOf(e);
            pointers.set(e.pointerId, at);
            try { root.setPointerCapture(e.pointerId); } catch { /* A synthetic pointer has no capture. */ }
            if (e.pointerType === 'touch' && pointers.size > 1) {
                endDrag(false); touchBlocked = true; lastTap = null;
                const [a, b] = [...pointers.values()];
                if (pointers.size === 2) pinch = { distance: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, zoom, middle: toPage((a[0] + b[0]) / 2, (a[1] + b[1]) / 2) };
                return;
            }
            if (drag || touchBlocked) return;
            const pan = () => beginDrag('pan', e, { panX, panY, saved: [], instant: true });
            if (e.button === 1) { e.preventDefault(); pan(); root.style.cursor = 'grabbing'; return; }
            if (e.button !== 0) return;
            if (e.pointerType === 'touch' && (tool === 'select' || readOnly())) pressTimer = setTimeout(() => {
                // On a slow device a movement can still be waiting for a frame. It counts as a drag, not a long press.
                const press = drag, held = () => press && drag === press && !press.moved;
                if (held()) requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(() => { if (held()) { endDrag(false); touchBlocked = true; lastTap = null; chooseAt(at); ctx.contextMenu(e.clientX, e.clientY); } })));
            }, 520);
            if (tool === 'pan') { pan(); root.style.cursor = 'grabbing'; return; }
            const locked = readOnly();
            if (!locked && (tool === 'pen' || tool === 'highlighter')) { beginDrag('draw', e, { tool, points: [], saved: [] }); drawPen(e); return; }
            if (!locked && tool === 'eraser') { beginDrag('erase', e, { objects: [...page.objects], saved: [] }); erase(e); return; }
            const p = toPage(...at), handle = locked ? null : hitHandle(at), extend = e.shiftKey || e.ctrlKey || e.metaKey;
            if (handle) {
                const box = selectionBox();
                if (handle.id === 'rotate') beginDrag('rotate', e, { box }); else if (handle.end != null) beginDrag('end', e, { end: handle.end }); else beginDrag('resize', e, { handle, box });
                return;
            }
            let hit = hitTest(p);
            if (!hit && scope.length) { setSelection([], []); hit = hitTest(p); }
            if (!hit) {
                if (locked) { setSelection([]); pan(); drag.instant = false; return; }
                beginDrag('marquee', e, { add: extend });
                if (!extend) setSelection([]);
                return;
            }
            const was = selected.includes(hit.id);
            if (extend) { if (!was) setSelection([...selected, hit.id]); } else if (!was) setSelection([hit.id]);
            if (locked) { beginDrag('pan', e, { panX, panY, saved: [], hit: hit.id }); return; }
            beginDrag(movable().length ? 'move' : 'none', e, { hit: hit.id, toggle: extend && was, narrow: !extend && was, copy: e.altKey });
        }
        function move(e) {
            if (!page || destroyed) return;
            if (pointers.has(e.pointerId)) pointers.set(e.pointerId, pointOf(e));
            if (pinch && pointers.size === 2) {
                const [a, b] = [...pointers.values()], x = (a[0] + b[0]) / 2, y = (a[1] + b[1]) / 2;
                zoom = clamp(pinch.zoom * Math.hypot(a[0] - b[0], a[1] - b[1]) / pinch.distance, .005, 64);
                panX = x - pinch.middle[0] * zoom; panY = y - pinch.middle[1] * zoom;
                panBy(0, 0);
                return;
            }
            if (drag) {
                if (e.pointerId !== drag.id) return;
                if (e.pointerType === 'mouse' && e.buttons === 0) return endDrag(false); // The button went up where this page could not see it.
                if (drag.type === 'draw') drawPen(e); else if (drag.type === 'erase') erase(e); else moveDrag(e);
                return;
            }
            if (e.pointerType !== 'touch') updateCursor(e);
        }
        function up(e) {
            if (!pointers.delete(e.pointerId)) return;
            clearTimeout(pressTimer);
            if (pointers.size < 2) pinch = null;
            if (!pointers.size && touchBlocked) { touchBlocked = false; return; }
            if (!drag || drag.id !== e.pointerId) return;
            const d = drag, at = pointOf(e);
            if (d.moved && !['draw', 'erase'].includes(d.type) && Math.hypot(at[0] - d.to[0], at[1] - d.to[1]) > .5) moveDrag(e); // The last move can be missing.
            if (d.moved || !['move', 'none', 'marquee', 'pan', 'resize', 'rotate', 'end'].includes(d.type)) { endDrag(true); lastTap = null; return; }
            endDrag(true);
            if (d.toggle) setSelection(selected.filter(id => id !== d.hit)); else if (d.narrow) setSelection([d.hit]);
            const now = Date.now(), tap = { time: now, at };
            if (e.shiftKey || e.ctrlKey || e.metaKey) lastTap = null;
            else if (lastTap && now - lastTap.time < 420 && Math.hypot(lastTap.at[0] - at[0], lastTap.at[1] - at[1]) < (coarse() ? 26 : 7) && tool === 'select') { lastTap = null; doubleTap(toPage(...at)); } else lastTap = tap;
        }
        function cancel(e) {
            if (!pointers.delete(e.pointerId)) return;
            if (pointers.size < 2) pinch = null;
            if (!pointers.size) touchBlocked = false;
            if (drag && drag.id === e.pointerId) endDrag(false);
        }
        function cancelAll() { pointers.clear(); pinch = null; touchBlocked = false; clearTimeout(pressTimer); if (drag) endDrag(false); }
        function doubleTap(p) {
            if (readOnly()) return;
            const o = hitTest(p);
            if (!o || o.locked) return;
            if (o.type === 'group') {
                scope = [...scope, o.id];
                const child = hitTest(p);
                selected = child ? [child.id] : [];
                drawOverlay(); ctx.selectionChanged();
            } else if (o.type === 'table') {
                const [x, y] = apply(invert(objectMatrix(o)), ...apply(invert(frame().m), ...p)), at = tableCells(o).find(c => x >= c.x && x <= c.x + c.w && y >= c.y && y <= c.y + c.h);
                if (at) startEditing(o.id, { r: at.r, c: at.c });
            } else if (['text', 'shape', 'sticky'].includes(o.type)) startEditing(o.id);
        }
        function chooseAt(at) {
            const p = toPage(...at);
            let hit = hitTest(p);
            if (!hit && scope.length) { scope = []; hit = hitTest(p); }
            if (!hit) setSelection([], []); else if (!selected.includes(hit.id)) setSelection([hit.id]); else drawOverlay();
        }
        function menu(e) {
            if (editor && editor.wrap.contains(e.target)) { e.stopPropagation(); return; }
            e.preventDefault();
            if (!page || e.pointerType === 'touch' || drag && drag.type === 'draw') return;
            if (drag) { pointers.clear(); endDrag(false); }
            chooseAt(pointOf(e)); ctx.contextMenu(e.clientX, e.clientY);
        }
        function updateCursor(e) {
            if (!page) return;
            let cursor = { pan: 'grab', pen: 'crosshair', highlighter: 'crosshair', eraser: 'cell' }[tool] || 'default';
            const old = hover; hover = null;
            if (e && tool === 'select' && !(editor && editor.wrap.contains(e.target))) {
                const at = pointOf(e), h = readOnly() ? null : hitHandle(at);
                if (h) cursor = cursorFor(h);
                else { const o = hitTest(toPage(...at)); if (o) { hover = o.id; cursor = readOnly() || o.locked ? 'default' : 'move'; } }
            }
            if (root.style.cursor !== cursor) root.style.cursor = cursor;
            if (old !== hover) drawOverlay();
        }
        function wheel(e) {
            e.preventDefault();
            if (!page || drag && drag.type !== 'pan') return;
            const k = e.deltaMode === 1 ? 20 : e.deltaMode === 2 ? height : 1, [x, y] = pointOf(e);
            if (e.ctrlKey || e.metaKey) zoomAt(zoom * Math.exp(-clamp(e.deltaY * k, -120, 120) * (Math.abs(e.deltaY * k) < 40 ? .01 : .0022)), x, y);
            else if (e.shiftKey && !e.deltaX) panBy(-e.deltaY * k, 0); else panBy(-e.deltaX * k, -e.deltaY * k);
        }
        let gesture = null;
        const gestureStart = e => { e.preventDefault(); gesture = pointers.size ? null : { zoom, at: pointOf(e) }; }; // Trackpad pinch in Safari.
        const gestureChange = e => { e.preventDefault(); if (gesture && page) zoomAt(gesture.zoom * e.scale, ...gesture.at); };
        const leave = () => { if (hover && !drag) { hover = null; drawOverlay(); } };

        // ---- typing in place
        function startEditing(id, at) {
            if (readOnly()) return;
            const found = find(id);
            if (!found || found.o.locked || found.o.hidden) return;
            stopEditing();
            const o = found.o;
            if (!['text', 'shape', 'sticky', 'table'].includes(o.type)) return;
            if (o.type === 'table') at = at && o.cells[at.r] && at.c < o.cells[0].length ? at : { r: 0, c: 0 }; else at = null;
            selected = [id]; scope = found.parents.map(g => g.id); hover = null;
            const wrap = make('div', 'od2-edit'), area = make('textarea');
            area.value = at ? o.cells[at.r][at.c] : o.text;
            area.spellcheck = true; area.dir = 'auto'; area.setAttribute('aria-label', t('design_edit_text')); area.setAttribute('autocomplete', 'off');
            wrap.append(area); editLayer.append(wrap);
            editor = { id, cell: at, before: area.value, wrap, area };
            if (at) cell = { id, ...at };
            area.addEventListener('input', () => {
                const e = find(id);
                if (!e) return;
                const text = cleanText(area.value);
                if (at) e.o.cells[at.r][at.c] = text; else e.o.text = text;
                fitContent(e.o);
                drawObject(e.parents[0] || e.o); placeEditor(); drawOverlay();
            });
            area.addEventListener('keydown', e => {
                e.stopPropagation();
                if (e.isComposing) return;
                if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'b') { e.preventDefault(); toggleBold(); return; }
                if (e.key === 'Escape') { e.preventDefault(); stopEditing(); root.focus({ preventScroll: true }); }
                else if (e.key === 'Tab') {
                    e.preventDefault();
                    if (!at) { stopEditing(); root.focus({ preventScroll: true }); return; }
                    const cols = o.cells[0].length, index = at.r * cols + at.c + (e.shiftKey ? -1 : 1);
                    stopEditing();
                    if (index >= 0 && index < o.cells.length * cols) startEditing(id, { r: Math.floor(index / cols), c: index % cols }); else root.focus({ preventScroll: true });
                }
            });
            for (const type of ['keyup', 'keypress', 'copy', 'cut', 'paste', 'beforeinput', 'dblclick']) area.addEventListener(type, e => e.stopPropagation());
            area.addEventListener('blur', () => { if (editor && editor.area === area && !editor.starting) stopEditing(); });
            render();
            editor.starting = true; area.focus({ preventScroll: true }); area.select(); editor.starting = false;
            ctx.selectionChanged();
        }
        function placeEditor() {
            if (!editor) return;
            const found = find(editor.id);
            if (!found) return;
            const o = found.o, m = mul([zoom, 0, 0, zoom, panX, panY], mul(frameOf(found.parents).m, objectMatrix(o))), a = editor.area.style;
            let box, color = o.color;
            if (editor.cell) {
                const c = tableCells(o).find(x => x.r === editor.cell.r && x.c === editor.cell.c), w = c.w - 2 * c.pad, h = layoutText(c.text, o, w).height;
                box = { x: c.x + c.pad, y: c.y + (c.h - h) / 2, w, h };
                if (c.head) color = o.headerColor;
            } else box = o.type === 'text' ? { x: 0, y: 0, w: o.w, h: o.h } : wordBox(o);
            editor.wrap.style.transform = matrixText(m);
            // One extra pixel, on the side that does not move the words, keeps browser rounding from wrapping early.
            Object.assign(a, { left: box.x - (o.align === 'center' ? .5 : o.align === 'right' ? 1 : 0) + 'px', top: box.y + 'px', width: box.w + 1 + 'px', height: box.h + 2 + 'px', color, caretColor: color, fontFamily: o.font, fontSize: o.fontSize + 'px', fontWeight: o.weight, fontStyle: o.italic ? 'italic' : 'normal', letterSpacing: o.letterSpacing ? o.letterSpacing + 'px' : 'normal', lineHeight: o.fontSize * o.lineHeight + 'px', textAlign: o.align });
            editor.area.scrollTop = 0;
        }
        function stopEditing() {
            if (!editor) return;
            const e = editor, found = find(e.id);
            editor = null;
            e.wrap.remove();
            if (!found) { render(); return; }
            const now = e.cell ? found.o.cells[e.cell.r][e.cell.c] : found.o.text, empty = found.o.type === 'text' && !now.trim();
            if (empty) { found.list.splice(found.list.indexOf(found.o), 1); dropEmptyGroups(); selected = []; }
            refitScope(); render();
            if (now !== e.before || empty) ctx.commit();
            ctx.selectionChanged();
        }

        // ---- changing objects
        const changed = () => { refitScope(); render(); ctx.commit(); ctx.selectionChanged(); };
        // Bold on or off for the selected words, also while typing. Off brings back the weight they had before.
        const plainWeights = new WeakMap();
        function toggleBold() {
            if (!allowed()) return;
            const list = movable().filter(o => HAS_WORDS.includes(o.type)), bold = list.some(o => o.weight < 600);
            if (!list.length) return;
            for (const o of list) {
                if (!bold) o.weight = plainWeights.get(o) || 400;
                else if (o.weight < 600) { plainWeights.set(o, o.weight); o.weight = 700; }
                fitContent(o);
            }
            changed();
        }
        const allowed = () => page && !readOnly() && !destroyed;
        const ready = () => { if (drag) endDrag(false); stopEditing(); return allowed(); };
        function fresh(o) { const c = clone(o), visit = x => { x.id = newId(); if (x.children) x.children.forEach(visit); }; visit(c); return c; }
        function visibleCenter() {
            if (!width || !height) return [page.width / 2, page.height / 2];
            const [ax, ay] = toPage(0, 0), [bx, by] = toPage(width, height), x1 = Math.max(0, ax), y1 = Math.max(0, ay), x2 = Math.min(page.width, bx), y2 = Math.min(page.height, by);
            return x2 > x1 && y2 > y1 ? [(x1 + x2) / 2, (y1 + y2) / 2] : [(ax + bx) / 2, (ay + by) / 2];
        }
        function insert(id, props) {
            if (!ready()) return null;
            const base = insertDefaults(id, t), given = isObject(props) ? props : {};
            if (!base) return null;
            const o = normalizeObject({ ...base, ...(id === 'image' ? { asset: given.asset } : null) }, new Set());
            if (!o) return null;
            let u = unit();
            // Stays inside the page, whatever its shape.
            if (o.w * u > page.width * .86) u = page.width * .86 / o.w;
            sizeObject(o, o.w * u, o.h * u, u);
            if (id === 'image') {
                const w = num(given.naturalWidth, 1000, 1), h = num(given.naturalHeight, 1000, 1), k = Math.min(1, page.width * .6 / w, page.height * .6 / h);
                Object.assign(o, { w: Math.max(1, w * k), h: Math.max(1, h * k), naturalWidth: w, naturalHeight: h, radius: 0 });
            }
            const all = normalizeObject({ ...o, ...given, id: o.id, type: o.type }, new Set());
            if (!all) return null;
            if (all.type === 'qr' && all.text && !qrGrid(all.text)) { ctx.toast(t('design_qr_long'), 'error'); return null; }
            fitContent(all);
            const [cx, cy] = visibleCenter();
            if (given.x == null) all.x = cx - all.w / 2;
            if (given.y == null) all.y = cy - all.h / 2;
            const step = 28 * unit();
            if (given.x == null && given.y == null) {
                // Each new item sits a step below the last one; every ninth starts a new row, so items stay on the page.
                const { x, y } = all, taken = () => page.objects.some(p => Math.hypot(p.x + p.w / 2 - all.x - all.w / 2, p.y + p.h / 2 - all.y - all.h / 2) < step / 4);
                for (let n = 1; taken(); n++) { all.x = x + step * (n % 9 - Math.floor(n / 9) * .4); all.y = y + step * (n % 9); }
            }
            page.objects.push(all);
            scope = []; selected = [all.id];
            if (tool !== 'select') setTool('select');
            changed();
            return all.id;
        }
        function addObjects(objects) {
            if (!ready()) return [];
            const used = new Set(), added = (Array.isArray(objects) ? objects : []).map(o => normalizeObject(o, used)).filter(Boolean).map(fresh);
            if (!added.length) return [];
            added.forEach(fitContent);
            const b = worldBounds(added, frameOf([])), step = 28 * unit();
            let dx = step, dy = step;
            if (b.x + dx > page.width || b.y + dy > page.height || b.x + b.w + dx < 0 || b.y + b.h + dy < 0) { const [cx, cy] = visibleCenter(); dx = cx - b.x - b.w / 2; dy = cy - b.y - b.h / 2; }
            else while (page.objects.some(p => p.type === added[0].type && Math.hypot(p.x - added[0].x - dx, p.y - added[0].y - dy) < .5)) { dx += step; dy += step; }
            for (const o of added) { o.x += dx; o.y += dy; }
            page.objects.push(...added);
            scope = []; selected = added.map(o => o.id);
            changed();
            return [...selected];
        }
        const copySelection = () => { const groups = scopeGroups(); return items().map(o => groups.reduceRight((c, g) => bakeChild(c, { ...g, opacity: 1 }), clone(o))); };
        function deleteSelection() {
            if (!ready()) return;
            const gone = movable(), list = scopeList();
            if (!gone.length) return;
            for (const o of gone) list.splice(list.indexOf(o), 1);
            selected = selected.filter(id => list.some(o => o.id === id));
            dropEmptyGroups(); changed();
        }
        function duplicateSelection() {
            if (!ready() || !items().length) return [];
            const list = scopeList(), step = spin(28 * unit(), 28 * unit(), -frame().rot), copies = items().map(o => { const c = fresh(o); c.x += step[0]; c.y += step[1]; delete c.locked; return c; });
            list.push(...copies); selected = copies.map(o => o.id);
            changed();
            return [...selected];
        }
        function shift(o, dx, dy) { const [x, y] = spin(dx, dy, -frame().rot); o.x += x; o.y += y; }
        function nudge(dx, dy, big) {
            if (!ready() || !movable().length) return;
            const k = big ? 10 : 1;
            movable().forEach(o => shift(o, dx * k, dy * k)); changed();
        }
        const canGroup = () => allowed() && movable().length > 1;
        const canUngroup = () => allowed() && movable().some(o => o.type === 'group');
        function group() {
            if (!ready() || !canGroup()) return;
            const list = scopeList(), members = movable(), at = list.indexOf(members[members.length - 1]);
            const g = { id: newId(), type: 'group', x: 0, y: 0, w: 0, h: 0, rotation: 0, opacity: 1, shadow: null, children: members };
            list.splice(at + 1, 0, g);
            for (const o of members) list.splice(list.indexOf(o), 1);
            fitGroup(g); selected = [g.id]; changed();
        }
        function ungroup() {
            if (!ready() || !canUngroup()) return;
            const list = scopeList(), out = [];
            for (const g of movable()) {
                if (g.type !== 'group') { out.push(g.id); continue; }
                const children = g.children.map(c => bakeChild(c, g));
                list.splice(list.indexOf(g), 1, ...children); out.push(...children.map(c => c.id));
            }
            selected = out; changed();
        }
        function align(how) {
            if (!ready() || !movable().length) return;
            const list = movable(), f = frame(), all = list.length > 1 ? worldBounds(list, f) : { x: 0, y: 0, w: page.width, h: page.height };
            for (const o of list) {
                const b = worldBounds([o], f);
                const dx = how === 'left' ? all.x - b.x : how === 'center' ? all.x + all.w / 2 - b.x - b.w / 2 : how === 'right' ? all.x + all.w - b.x - b.w : 0;
                const dy = how === 'top' ? all.y - b.y : how === 'middle' ? all.y + all.h / 2 - b.y - b.h / 2 : how === 'bottom' ? all.y + all.h - b.y - b.h : 0;
                shift(o, dx, dy);
            }
            changed();
        }
        function distribute(axis) {
            if (!ready() || movable().length < 3) return;
            const f = frame(), y = axis === 'y' || axis === 'vertical', at = y ? 'y' : 'x', size = y ? 'h' : 'w';
            const list = movable().map(o => ({ o, b: worldBounds([o], f) })).sort((a, b) => a.b[at] + a.b[size] / 2 - b.b[at] - b.b[size] / 2);
            const first = list[0].b, last = list[list.length - 1].b, gap = (last[at] + last[size] - first[at] - list.reduce((n, i) => n + i.b[size], 0)) / (list.length - 1);
            let next = first[at];
            for (const { o, b } of list) { const d = next - b[at]; shift(o, y ? 0 : d, y ? d : 0); next += b[size] + gap; }
            changed();
        }
        function order(how) {
            if (!ready() || !items().length) return;
            const list = scopeList(), mine = items(), before = list.map(o => o.id).join();
            if (how === 'front' || how === 'back') { const rest = list.filter(o => !mine.includes(o)); list.splice(0, list.length, ...(how === 'front' ? [...rest, ...mine] : [...mine, ...rest])); }
            else if (how === 'forward') { for (let i = list.length - 2; i >= 0; i--) if (mine.includes(list[i]) && !mine.includes(list[i + 1])) [list[i], list[i + 1]] = [list[i + 1], list[i]]; }
            else if (how === 'backward') for (let i = 1; i < list.length; i++) if (mine.includes(list[i]) && !mine.includes(list[i - 1])) [list[i], list[i - 1]] = [list[i - 1], list[i]];
            if (list.map(o => o.id).join() !== before) changed();
        }

        // ---- commands
        const can = (o, key) => key === 'fill' ? 'fill' in o : key in o;
        function actions() {
            const list = items();
            if (!list.length || !page || readOnly()) return [];
            if (list.every(o => o.locked)) return [{ id: 'unlock', icon: 'lock_open', labelKey: 'design_unlock' }];
            const only = list.length === 1 ? list[0] : null, out = [];
            if (only && ['text', 'shape', 'sticky', 'table'].includes(only.type)) out.push({ id: 'editText', icon: 'edit', labelKey: 'design_edit_text' });
            if (only && only.type === 'image') out.push({ id: 'fitImage', icon: 'fit_screen', labelKey: 'design_fit_image' });
            if (only && only.type === 'table') out.push({ id: 'addRow', icon: 'add_row_below', labelKey: 'design_add_row' }, { id: 'removeRow', icon: 'playlist_remove', labelKey: 'design_remove_row', disabled: only.cells.length < 2 }, { id: 'addColumn', icon: 'add_column_right', labelKey: 'design_add_column' }, { id: 'removeColumn', icon: 'variable_remove', labelKey: 'design_remove_column', disabled: only.cells[0].length < 2 });
            if (list.every(o => FLIPS.includes(o.type))) out.push({ id: 'flipH', icon: 'flip', labelKey: 'design_flip_h' }, { id: 'flipV', icon: 'swap_vert', labelKey: 'design_flip_v' });
            out.push({ id: 'copyStyle', icon: 'format_paint', labelKey: 'design_copy_style', disabled: !only }, { id: 'pasteStyle', icon: 'content_paste', labelKey: 'design_paste_style', disabled: !copiedStyle }, { id: 'lock', icon: 'lock', labelKey: 'design_lock' });
            return out;
        }
        // Mirrors inside the parent. Words, tables, charts, and codes move but are never written backwards.
        function mirror(o, horizontal) {
            if (o.type === 'group') for (const c of o.children) { mirror(c, horizontal); if (horizontal) c.x = o.w - c.x - c.w; else c.y = o.h - c.y - c.h; }
            else if ('flipX' in o) { const key = horizontal ? 'flipX' : 'flipY'; o[key] = !o[key]; }
            o.rotation = angleOf(o.type === 'line' && horizontal ? 180 - o.rotation : -o.rotation);
        }
        function runAction(id) {
            const possible = actions().find(a => a.id === id);
            if (!possible || possible.disabled || !ready()) return;
            const list = id === 'unlock' ? items() : movable(), only = list[0];
            if (!only) return;
            if (id === 'editText') return startEditing(only.id, cell);
            if (id === 'copyStyle') { copiedStyle = clone(Object.fromEntries(STYLE_KEYS.filter(k => k in only).map(k => [k, only[k]]))); copiedStyle.type = only.type; return ctx.selectionChanged(); }
            if (id === 'pasteStyle') for (const o of list) setFields(o, Object.fromEntries(Object.entries(copiedStyle).filter(([k]) => k !== 'type' && can(o, k))));
            else if (id === 'lock') list.forEach(o => { o.locked = true; });
            else if (id === 'unlock') list.forEach(o => { delete o.locked; });
            else if (id === 'flipH' || id === 'flipV') {
                const f = frame(), b = list.length > 1 ? worldBounds(list, f) : null;
                for (const o of list) {
                    const [cx, cy] = apply(f.m, ...center(o));
                    // Mirror as seen on the page, also inside a turned group.
                    const world = o.rotation + f.rot; o.rotation = world; mirror(o, id === 'flipH'); o.rotation = angleOf(o.rotation - f.rot);
                    if (b) setCenter(o, f, id === 'flipH' ? 2 * b.x + b.w - cx : cx, id === 'flipV' ? 2 * b.y + b.h - cy : cy);
                }
            } else if (id === 'fitImage') {
                const [cx, cy] = center(only), k = Math.sqrt(only.w * only.h / (only.naturalWidth * only.naturalHeight));
                only.w = only.naturalWidth * k; only.h = only.naturalHeight * k; only.x = cx - only.w / 2; only.y = cy - only.h / 2;
            } else {
                const at = cell && cell.id === only.id ? cell : { r: only.cells.length - 1, c: only.cells[0].length - 1 }, r = Math.min(at.r, only.cells.length - 1), c = Math.min(at.c, only.cells[0].length - 1), rows = only.cells.length, cols = only.cells[0].length;
                if (id === 'addRow') { only.cells.splice(r + 1, 0, Array(cols).fill('')); growHeight(only, only.h * (rows + 1) / rows); }
                if (id === 'removeRow') { only.cells.splice(r, 1); growHeight(only, only.h * (rows - 1) / rows); }
                if (id === 'addColumn') only.cells.forEach(row => row.splice(c + 1, 0, ''));
                if (id === 'removeColumn') only.cells.forEach(row => row.splice(c, 1));
            }
            changed();
        }

        // ---- properties
        const option = (value, labelKey) => ({ value, labelKey });
        const fillOptions = none => [option('solid', 'design_solid'), option('gradient', 'design_gradient'), ...(none ? [option('none', 'design_none')] : [])];
        const kindOf = v => isObject(v) ? 'gradient' : v === 'none' || v === 'transparent' ? 'none' : 'solid';
        function paintFields(prefix, value, section, none) {
            const kind = kindOf(value), out = [{ key: prefix + 'Kind', labelKey: 'design_style', section, type: 'select', value: kind, options: fillOptions(none) }];
            if (kind !== 'none') out.push({ key: prefix + 'Color', labelKey: 'design_color', section, type: 'color', value: solid(value) });
            if (kind === 'gradient') out.push({ key: prefix + 'Color2', labelKey: 'design_second_color', section, type: 'color', value: value.to }, { key: prefix + 'Angle', labelKey: 'design_angle', section, type: 'range', min: 0, max: 360, step: 1, unit: '\u00B0', value: round(((value.angle % 360) + 360) % 360, 0) });
            return out;
        }
        function setPaint(value, part, next, last = '#8F5CFF') {
            const from = value === 'none' || value === 'transparent' ? last : solid(value);
            if (part === 'Kind') return next === 'gradient' ? { type: 'linear', from, to: isObject(value) ? value.to : shade(from, .45), angle: isObject(value) ? value.angle : 90 } : next === 'solid' ? from : 'none';
            if (part === 'Color') return isObject(value) && next !== 'none' ? { ...value, from: next } : next;
            const g = isObject(value) ? value : { type: 'linear', from, to: from, angle: 90 };
            return part === 'Color2' ? { ...g, to: next } : { ...g, angle: next };
        }
        const PRESET_KEYS = { presentation: 'design_presentation', square: 'design_square', story: 'design_story', a4: 'A4', letter: 'design_letter', card: 'design_card', poster: 'design_poster', banner: 'design_banner' };
        function pageProperties() {
            const preset = Object.keys(PRESETS).find(k => PRESETS[k][0] === page.width && PRESETS[k][1] === page.height) || 'custom', section = 'design_page';
            return [
                { key: 'preset', labelKey: 'design_size', section, type: 'select', value: preset, options: [...Object.entries(PRESET_KEYS).map(([value, key]) => key.startsWith('design_') ? option(value, key) : { value, label: key }), option('custom', 'design_custom')] },
                { key: 'width', labelKey: 'design_width', section, type: 'number', value: round(page.width), min: 1, max: 1e5, step: 10, unit: 'px' }, { key: 'height', labelKey: 'design_height', section, type: 'number', value: round(page.height), min: 1, max: 1e5, step: 10, unit: 'px' },
                ...paintFields('bg', page.background, 'design_background', true)
            ];
        }
        const px = (key, labelKey, section, value, min, max, step = 1) => ({ key, labelKey, section, type: 'number', value: round(value), min, max, step, unit: 'px' });
        function objectProperties(o, f) {
            const b = worldBox(o, f), out = [px('x', 'design_x', 'design_position', b.cx - b.w / 2, -FAR, FAR), px('y', 'design_y', 'design_position', b.cy - b.h / 2, -FAR, FAR), px('w', 'design_width', 'design_position', o.w, 1, FAR)];
            const square = o.type === 'icon' || o.type === 'qr';
            if (square) out[2].labelKey = 'design_size';
            if (!square && o.type !== 'text' && o.type !== 'line') out.push(px('h', 'design_height', 'design_position', o.h, 1, FAR));
            out.push({ key: 'rotation', labelKey: 'design_rotation', section: 'design_position', type: 'number', value: round(angleOf(b.rot), 1), min: -360, max: 360, step: 1, unit: '\u00B0' });
            out.push({ key: 'opacity', labelKey: 'design_opacity', section: 'design_position', type: 'range', value: Math.round(o.opacity * 100), min: 0, max: 100, step: 1, unit: '%' });
            const choice = (key, labelKey, section, options) => ({ key, labelKey, section, type: 'select', value: o[key], options }), color = (key, section, labelKey = 'design_color') => ({ key, labelKey, section, type: 'color', value: o[key] });
            if (o.type === 'shape') {
                out.push(choice('shape', 'design_shape', 'design_shape', Object.keys(SHAPES).map(id => option(id, SHAPE_LABELS[id][0]))));
                if (o.shape === 'star' || o.shape === 'gear') out.push({ key: 'points', labelKey: 'design_points', section: 'design_shape', type: 'number', value: o.points, min: o.shape === 'gear' ? 5 : 3, max: 1000, step: 1 });
                if (['star', 'gear', 'ring'].includes(o.shape)) out.push({ key: 'inner', labelKey: 'design_inner', section: 'design_shape', type: 'range', value: Math.round(o.inner * 100), min: 5, max: o.shape === 'gear' ? 70 : 98, step: 1, unit: '%' });
            }
            if (o.type === 'chart') out.push(choice('chart', 'design_style', 'design_chart', Object.entries(CHART_INFO).map(([v, [key]]) => option(v, key))), { key: 'data', labelKey: 'design_data', section: 'design_chart', type: 'text', multiline: true, value: o.data }, ...(o.chart === 'pie' ? [] : [{ key: 'chartColor', labelKey: 'design_color', section: 'design_chart', type: 'color', value: o.fill }]));
            if (o.type === 'qr') out.push({ key: 'qrText', labelKey: 'design_qr_text', section: 'design_qr', type: 'text', multiline: true, value: o.text }, color('color', 'design_qr'), { key: 'qrBack', labelKey: 'design_background', section: 'design_qr', type: 'color', allowNone: true, value: o.fill });
            if (o.type === 'icon') out.push({ key: 'glyph', labelKey: 'design_icon', section: 'design_icon', type: 'text', value: o.glyph }, color('color', 'design_icon'));
            if (o.type === 'image') out.push({ key: 'fit', labelKey: 'design_style', section: 'design_image', type: 'segmented', value: o.fit, options: [{ value: 'cover', icon: 'crop', labelKey: 'design_fill_frame' }, { value: 'contain', icon: 'fit_screen', labelKey: 'design_show_all' }] });
            if (o.type === 'table') out.push({ key: 'rows', labelKey: 'design_rows', section: 'design_table', type: 'number', value: o.cells.length, min: 1, max: 100000, step: 1 }, { key: 'columns', labelKey: 'design_columns', section: 'design_table', type: 'number', value: o.cells[0].length, min: 1, max: 100000, step: 1 }, { key: 'header', labelKey: 'design_header', section: 'design_table', type: 'toggle', value: o.header }, ...(o.header ? [color('headerFill', 'design_table', 'design_background'), color('headerColor', 'design_table')] : []));
            if (HAS_WORDS.includes(o.type)) {
                const section = 'design_text';
                if (['text', 'shape', 'sticky'].includes(o.type)) out.push({ key: 'text', labelKey: 'design_text', section, type: 'text', multiline: true, value: o.text });
                const fonts = FONTS.some(x => x.value === o.font) ? FONTS : [...FONTS, { value: o.font, label: o.font.split(',')[0].replace(/'/g, ''), font: o.font }];
                out.push({ key: 'font', labelKey: 'design_font', section, type: 'select', value: o.font === UI_FONT ? FONTS[0].value : o.font, options: fonts }, { key: 'fontSize', labelKey: 'design_font_size', section, type: 'number', value: round(o.fontSize, 1), min: 1, max: 20000, step: 1, unit: 'px' }, { ...color('color', section) },
                    { key: 'weight', labelKey: 'design_weight', section, type: 'select', value: o.weight, options: [option(300, 'design_light'), option(400, 'design_regular'), { value: 500, label: '500' }, { value: 600, label: '600' }, option(700, 'design_bold')] },
                    { key: 'italic', labelKey: 'design_italic', section, type: 'toggle', value: o.italic });
                if (o.type !== 'chart') out.push({ key: 'align', labelKey: 'design_align', section, type: 'segmented', value: o.align, options: ['left', 'center', 'right'].map(v => ({ value: v, icon: 'format_align_' + v, labelKey: 'design_' + v })) });
                if (o.valign) out.push({ key: 'valign', labelKey: 'design_position', section, type: 'segmented', value: o.valign, options: [['top', 'top'], ['middle', 'center'], ['bottom', 'bottom']].map(([v, i]) => ({ value: v, icon: 'vertical_align_' + i, labelKey: 'design_' + v })) });
                if (o.type !== 'chart') out.push({ key: 'lineHeight', labelKey: 'design_line_height', section, type: 'number', value: round(o.lineHeight), min: .5, max: 5, step: .05 });
                out.push({ key: 'letterSpacing', labelKey: 'design_letter_spacing', section, type: 'number', value: round(o.letterSpacing), min: -1000, max: 1000, step: .5, unit: 'px' });
            }
            if (['shape', 'text', 'sticky', 'table'].includes(o.type)) out.push(...paintFields('fill', o.fill, 'design_fill', o.type !== 'sticky'));
            if (['shape', 'image', 'table', 'line', 'stroke'].includes(o.type)) {
                const section = 'design_outline';
                out.push({ key: 'stroke', labelKey: 'design_color', section, type: 'color', allowNone: !['line', 'stroke'].includes(o.type), value: o.stroke });
                if (o.stroke !== 'none') out.push({ key: 'strokeWidth', labelKey: 'design_width', section, type: 'number', value: round(o.strokeWidth), min: 0, max: 5000, step: 1, unit: 'px' });
                if (o.strokeStyle && o.stroke !== 'none') out.push(choice('strokeStyle', 'design_style', section, [option('solid', 'design_solid'), option('dashed', 'design_dashed'), option('dotted', 'design_dotted')]));
                if (o.type === 'line') { const heads = [option('none', 'design_none'), option('arrow', 'design_arrow'), option('dot', 'design_dot')]; out.push(choice('startHead', 'design_start', section, heads), choice('endHead', 'design_end', section, heads)); }
            }
            if (o.type === 'shape' && (SHAPES[o.shape].round) || o.type === 'image' || o.type === 'table' || o.type === 'sticky' || o.type === 'text' && o.fill !== 'none') out.push({ key: 'radius', labelKey: 'design_radius', section: 'design_outline', type: 'range', value: round(Math.min(o.radius, Math.max(o.w, o.h) / 2), 1), min: 0, max: Math.max(1, Math.ceil(Math.max(o.w, o.h) / 2)), step: 1, unit: 'px' });
            out.push({ key: 'shadow', labelKey: 'design_shadow', section: 'design_shadow', type: 'toggle', value: !!o.shadow });
            if (o.shadow) {
                const s = o.shadow, section = 'design_shadow', top = Math.max(100, Math.ceil(100 * unit()), Math.ceil(s.blur), Math.ceil(s.distance));
                out.push({ key: 'shadowColor', labelKey: 'design_color', section, type: 'color', value: s.color }, { key: 'shadowOpacity', labelKey: 'design_opacity', section, type: 'range', value: Math.round(s.opacity * 100), min: 0, max: 100, step: 1, unit: '%' }, { key: 'shadowBlur', labelKey: 'design_blur', section, type: 'range', value: round(s.blur, 1), min: 0, max: top, step: 1, unit: 'px' }, { key: 'shadowDistance', labelKey: 'design_distance', section, type: 'range', value: round(s.distance, 1), min: 0, max: top, step: 1, unit: 'px' }, { key: 'shadowAngle', labelKey: 'design_angle', section, type: 'range', value: round((s.angle % 360 + 360) % 360, 0), min: 0, max: 360, step: 1, unit: '\u00B0' });
            }
            return out;
        }
        function getProperties() {
            if (!page) return [];
            const list = items();
            if (!list.length) {
                const pen = pens[tool];
                return pen ? [{ key: 'penColor', labelKey: 'design_color', section: 'design_' + tool, type: 'color', value: pen.color }, { key: 'penWidth', labelKey: 'design_width', section: 'design_' + tool, type: 'range', min: 1, max: Math.max(100, Math.ceil(100 * unit()), Math.ceil(pen.width)), step: 1, unit: 'px', value: round(pen.width, 1) }] : pageProperties();
            }
            const free = list.filter(o => !o.locked), f = frame();
            if (!free.length) return [{ key: 'locked', labelKey: 'design_locked', section: 'design_position', type: 'toggle', value: true }];
            if (free.length === 1) return objectProperties(free[0], f);
            const all = free.map(o => new Map(objectProperties(o, f).map(d => [d.key, d]))), b = worldBounds(free, f);
            return [...all[0].values()].filter(d => !['w', 'h', 'rotation'].includes(d.key) && all.every(m => m.has(d.key))).map(d => {
                if (d.key === 'x') return { ...d, value: round(b.x) };
                if (d.key === 'y') return { ...d, value: round(b.y) };
                const same = all.every(m => m.get(d.key).value === d.value), max = d.max == null ? {} : { max: Math.max(...all.map(m => m.get(d.key).max)) };
                return { ...d, ...max, value: same ? d.value : undefined };
            });
        }
        // Everything set on an object goes through the same checks as imported data.
        function setFields(o, fields) { const next = normalizeObject({ ...o, ...fields, id: o.id, type: o.type }, new Set()); if (next) { for (const k of Object.keys(o)) delete o[k]; Object.assign(o, next); } }
        function setObject(o, key, value, f) {
            const b = worldBox(o, f), left = boxPoint(b, -1, -1), n = Number(value);
            const paintPart = /^fill(Kind|Color|Color2|Angle)$/.exec(key);
            if (paintPart) return setFields(o, { fill: setPaint(o.fill, paintPart[1], value) });
            if (key === 'w' || key === 'h') {
                if (!(n > 0)) return;
                if (o.type === 'text') { o.w = n; o.h = b.h; } else if (o.type === 'line') o.w = n; else sizeObject(o, key === 'w' ? n : o.type === 'qr' || o.type === 'icon' ? n : o.w, key === 'h' ? n : o.type === 'qr' || o.type === 'icon' ? n : o.h);
                const now = worldBox(o, f), [dx, dy] = spin(-now.w / 2, -now.h / 2, b.rot);
                setCenter(o, f, left[0] - dx, left[1] - dy); fitContent(o);
                return;
            }
            if (key === 'rotation') { if (Number.isFinite(n)) o.rotation = angleOf(n - f.rot); return; }
            if (key === 'opacity' || key === 'inner') return setFields(o, { [key]: n / 100 });
            if (key === 'shadow') return setFields(o, { shadow: value ? { blur: 24 * unit(), distance: 10 * unit(), ...(isObject(value) ? value : null) } : null });
            if (/^shadow/.test(key)) { const part = key.slice(6).toLowerCase(); return o.shadow && setFields(o, { shadow: { ...o.shadow, [part]: part === 'color' ? value : part === 'opacity' ? n / 100 : n } }); }
            if (key === 'chartColor' || key === 'qrBack') return setFields(o, { fill: value });
            if (key === 'qrText') { if (value && !qrGrid(cleanText(value))) { ctx.toast(t('design_qr_long'), 'error'); return; } return setFields(o, { text: value }); }
            if (key === 'glyph') { if (/^[a-z0-9_]+$/.test(value)) setFields(o, { glyph: value }); return; }
            if (key === 'shape') { const d = insertDefaults(value === 'arrow' ? 'block-arrow' : value, t); return d && setFields(o, { shape: value, inner: undefined, points: undefined }); }
            if (key === 'stroke' && value !== 'none' && o.stroke === 'none') return setFields(o, { stroke: value, strokeWidth: o.strokeWidth || 4 * unit() });
            if (key === 'rows' || key === 'columns') {
                const count = Math.round(n), rows = o.cells.length, cols = o.cells[0].length;
                if (!(count >= 1)) return;
                if (key === 'rows') { const h = o.h * count / rows; o.cells = Array.from({ length: count }, (_, i) => o.cells[i] || Array(cols).fill('')); growHeight(o, h); } else o.cells = o.cells.map(r => Array.from({ length: count }, (_, i) => r[i] || ''));
                return;
            }
            if (key in o || key === 'text') setFields(o, { [key]: value });
        }
        function setProperty(key, value, options) {
            const live = !!(options && options.live);
            if (!allowed()) return;
            if (drag) endDrag(false);
            stopEditing();
            const pen = pens[tool];
            if (pen && !items().length && (key === 'penColor' || key === 'penWidth')) { if (key === 'penColor') pen.color = hex(value, pen.color); else pen.width = num(value, pen.width, .1, 5000); if (!live) ctx.selectionChanged(); return; }
            if (!items().length) {
                const part = /^bg(Kind|Color|Color2|Angle)$/.exec(key);
                if (key === 'preset') { if (PRESETS[value]) [page.width, page.height] = PRESETS[value]; else return; }
                else if (key === 'width' || key === 'height') page[key] = num(value, page[key], 1, 1e5);
                else if (part) { const next = setPaint(page.background, part[1], value, '#FFFFFF'); page.background = next === 'none' ? 'transparent' : paint(next, '#FFFFFF'); } else return;
                render();
                if (!part && !live) zoomFit();
            } else if (key === 'locked') { if (!value) items().forEach(o => { delete o.locked; }); }
            else {
                const list = movable(), f = frame();
                if ((key === 'x' || key === 'y') && Number.isFinite(Number(value))) {
                    const b = list.length === 1 ? (w => ({ x: w.cx - w.w / 2, y: w.cy - w.h / 2 }))(worldBox(list[0], f)) : worldBounds(list, f), d = clamp(Number(value), -FAR, FAR) - b[key];
                    list.forEach(o => shift(o, key === 'x' ? d : 0, key === 'y' ? d : 0));
                } else for (const o of list) { setObject(o, key, value, f); fitContent(o); }
                if (!live) refitScope();
            }
            render();
            if (live) return;
            ctx.commit(); ctx.selectionChanged();
        }

        // ---- layers
        function layers() {
            const out = [], visit = (list, depth) => { for (let i = list.length - 1; i >= 0; i--) { const o = list[i], [, icon] = describe(o); out.push({ id: o.id, name: layerName(o, t), icon, locked: !!o.locked, hidden: !!o.hidden, depth }); if (o.children) visit(o.children, depth + 1); } };
            if (page) visit(page.objects, 0);
            return out;
        }
        function setLayer(id, change) {
            const found = ready() && find(id);
            if (!found || !isObject(change)) return;
            const o = found.o;
            if ('name' in change) { const name = cleanText(change.name).trim(); if (name) o.name = name; else delete o.name; }
            for (const key of ['locked', 'hidden']) if (key in change) { if (change[key]) o[key] = true; else delete o[key]; }
            if (o.hidden) { selected = selected.filter(x => x !== id); if (scope.includes(id)) { scope = []; selected = []; } }
            render(); ctx.commit(); ctx.selectionChanged();
        }
        // 'before' = above the target in the list (closer to the front).
        function moveLayer(id, targetId, where) {
            if (!ready() || id === targetId) return;
            const a = find(id), b = find(targetId);
            if (!a || !b || b.parents.includes(a.o)) return;
            const from = frameOf(a.parents), to = frameOf(b.parents), [cx, cy] = apply(from.m, ...center(a.o));
            a.list.splice(a.list.indexOf(a.o), 1);
            b.list.splice(b.list.indexOf(b.o) + (where === 'before' ? 1 : 0), 0, a.o);
            if (a.list !== b.list) {
                a.o.rotation = angleOf(a.o.rotation + from.rot - to.rot); setCenter(a.o, to, cx, cy);
                for (const parents of [a.parents, b.parents]) for (const g of [...parents].reverse()) if (g.children.length) fitGroup(g);
            }
            dropEmptyGroups();
            const now = find(id);
            selected = [id]; scope = now.parents.map(g => g.id);
            changed();
        }

        // ---- life cycle
        function setTool(next) {
            if (!TOOLS.some(x => x.id === next) || next === tool) return;
            if (drag) endDrag(false);
            stopEditing();
            tool = next; hover = null;
            if (tool !== 'select' && tool !== 'pan') setSelection([], []);
            updateCursor(null); drawOverlay();
            ctx.toolChanged(tool); ctx.selectionChanged();
        }
        function setPage(next) {
            // Undo can arrive in the middle of a drag or while typing: the old page is simply left alone.
            clearTimeout(pressTimer); drag = null; guides = []; draft.innerHTML = ''; hover = null; pinch = null; pointers.clear(); touchBlocked = false; lastTap = null;
            if (editor) { const e = editor; editor = null; e.wrap.remove(); }
            if (!next) { page = null; selected = []; scope = []; content.textContent = ''; backdrop.textContent = ''; delete backdrop.dataset.html; drawn.clear(); paper.style.width = paper.style.height = '0'; drawOverlay(); return; }
            const same = page && page.id === next.id && page.width === next.width && page.height === next.height;
            page = next;
            const clean = normalizePage(next);
            for (const key of ['width', 'height', 'background', 'kind', 'objects']) page[key] = clean[key];
            if (!page.id) page.id = clean.id;
            for (const pen of Object.keys(pens)) if (!pens[pen].width) pens[pen].width = Math.max(1, Math.round((pen === 'pen' ? 8 : 36) * unit()));
            const before = selected.join() + '|' + scope.join();
            while (scope.length && !(find(scope[scope.length - 1]) || {}).o?.children) scope.pop();
            const list = scopeList(); selected = selected.filter(id => list.some(o => o.id === id));
            render();
            if (!same || !fitted) zoomFit();
            if (before !== selected.join() + '|' + scope.join()) ctx.selectionChanged();
        }
        const fontsReady = () => { if (!destroyed) { resetMeasurements(); if (!drag) render(); } };
        const listeners = [[root, 'pointerdown', down], [root, 'pointermove', move], [root, 'pointerup', up], [root, 'pointercancel', cancel], [root, 'lostpointercapture', cancel], [root, 'pointerleave', leave], [root, 'contextmenu', menu], [root, 'wheel', wheel], [root, 'gesturestart', gestureStart], [root, 'gesturechange', gestureChange], [root, 'dragstart', e => e.preventDefault()], [root, 'mousedown', e => { if (e.button === 1) e.preventDefault(); }]];
        for (const [target, type, fn] of listeners) target.addEventListener(type, fn, { passive: false });
        function setActive(on) {
            on = !!on && !destroyed;
            if (on === active) return;
            active = on;
            if (on) {
                window.addEventListener('blur', cancelAll);
                if (document.fonts && document.fonts.addEventListener) document.fonts.addEventListener('loadingdone', fontsReady);
                resetMeasurements(); render(); resize();
            } else {
                cancelAll(); stopEditing();
                window.removeEventListener('blur', cancelAll);
                if (document.fonts && document.fonts.removeEventListener) document.fonts.removeEventListener('loadingdone', fontsReady);
            }
        }
        function destroy() {
            if (destroyed) return;
            if (page) setActive(false);
            destroyed = true; clearTimeout(pressTimer);
            for (const [target, type, fn] of listeners) target.removeEventListener(type, fn);
            for (const url of urls.values()) if (url.startsWith('blob:')) URL.revokeObjectURL(url);
            urls.clear(); drawn.clear(); root.remove(); page = null;
        }
        measure(); updateCursor(null);
        const stage = {
            setPage, render, resize, setActive, destroy, getSelection: () => items().map(o => o.id), select, selectAll: () => { if (page) { stopEditing(); setSelection(scopeList().filter(o => !o.locked && !o.hidden).map(o => o.id)); } },
            insert, addObjects, copySelection, deleteSelection, duplicateSelection, nudge, group, ungroup, canGroup, canUngroup, align, distribute, order,
            getProperties, setProperty, runAction, actions, setTool, getTool: () => tool, TOOLS, getZoom: () => zoom, setZoom: z => { if (page) zoomAt(z, width / 2, height / 2); }, zoomFit,
            isEditing: () => !!editor, stopEditing, toggleBold, layers, setLayer, moveLayer,
            isBusy: () => !!drag || pointers.size > 0,
            // Where objects are on the canvas, in pixels: used for other people's selections and comment marks.
            boxOf(ids) {
                const points = page ? ids.map(id => find(id)).filter(Boolean).flatMap(({ o, parents }) => boxCorners(worldBox(o, frameOf(parents))).map(toScreen)) : [];
                return points.length ? boundsOf(points) : null;
            },
            cancel: () => { const busy = !!drag; cancelAll(); return busy; }, // Escape while dragging: true when there was something to undo.
            startEditing: id => startEditing(id)
        };
        setActive(true);
        return stage;
    }

    const API = {
        STRINGS, INSERTS, TEMPLATES, EXPORTS, TOOLS, PRESETS, createPage, normalizePage, exportPage, exportPdf, thumbnail, createStage, outline, layerName,
        kit: { sheet, blend }, // used by design-templates.js
        test: { SHAPES: Object.keys(SHAPES), qrMatrix, qrRects, buildPdf, layoutText, strokeRuns, chartData, normalizeObject, svg(page, assets) { const p = normalizePage(clone(page)), asset = assetReader(assets), env = { asset, images: new Map() }; p.objects.forEach(fitContent); return pageSvg({ page: p, env, nodes: p.objects.filter(o => !o.hidden).map(o => buildNode(o, env)), region: { x: 0, y: 0, w: p.width, h: p.height } }, {}); } }
    };
    if (typeof window !== 'undefined') window.OmniDesign2D = API;
    if (typeof module === 'object' && module.exports) module.exports = API;
})();
