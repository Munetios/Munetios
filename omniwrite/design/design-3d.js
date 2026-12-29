/*
 * OmniWrite Design: 3D engine (window.OmniDesign3D)
 *
 * Implements omniwrite/design/ENGINE-CONTRACT.md. No libraries, no network requests.
 * Units are millimeters, Z is up, and the build plate is centered at x = y = 0 on z = 0.
 *
 * Object fields shared by every type:
 *   x, y, z     center of the object's own (unrotated) bounding box
 *   w, d, h     size along the object's own X, Y, and Z axes
 *   rx, ry, rz  rotation in degrees, applied X, then Y, then Z (world axes)
 *   fx, fy, fz  mirrored along the object's own axis
 *   color       '#rrggbb'; opacity 0.05-1
 * 'group' and 'bool' hold children in a shared local space. An object without w/d/h is "unresolved":
 * its geometry is used exactly as given (children and contours are in the parent's millimeters) until
 * resolve() measures it and fills in x, y, z, w, d, and h.
 */
(function () {
'use strict';

/* ------------------------------------------------------------------ math */
const RAD = Math.PI / 180, TAU = Math.PI * 2;
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const round = (v, n = 1e4) => { const r = Math.round(v * n) / n; return r === 0 ? 0 : r; };
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const madd = (a, b, s) => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
const len = a => Math.hypot(a[0], a[1], a[2]);
const norm = a => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

// Exact values at right angles keep faces perfectly flat for the solid operations.
function sinCos(deg) {
    const q = ((deg % 360) + 360) % 360;
    if (q === 0) return [0, 1];
    if (q === 90) return [1, 0];
    if (q === 180) return [0, -1];
    if (q === 270) return [-1, 0];
    return [Math.sin(q * RAD), Math.cos(q * RAD)];
}
// 3x3 matrices are row-major arrays of 9 numbers.
function mul3(a, b) {
    const r = new Array(9);
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++)
        r[i * 3 + j] = a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j];
    return r;
}
const apply3 = (m, v) => [m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[3] * v[0] + m[4] * v[1] + m[5] * v[2], m[6] * v[0] + m[7] * v[1] + m[8] * v[2]];
const det3 = m => m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6]);
const diag3 = (x, y, z) => [x, 0, 0, 0, y, 0, 0, 0, z];
function eulerToMat(rx, ry, rz) {
    const [sx, cx] = sinCos(rx || 0), [sy, cy] = sinCos(ry || 0), [sz, cz] = sinCos(rz || 0);
    return [cz * cy, cz * sy * sx - sz * cx, cz * sy * cx + sz * sx,
        sz * cy, sz * sy * sx + cz * cx, sz * sy * cx - cz * sx,
        -sy, cy * sx, cy * cx];
}
function matToEuler(m) {
    const s = clamp(-m[6], -1, 1);
    let rx, rz;
    const ry = Math.asin(s) / RAD;
    if (Math.abs(s) > 0.9999999) { rz = 0; rx = Math.atan2(-m[5], m[4]) / RAD; }
    else { rx = Math.atan2(m[7], m[8]) / RAD; rz = Math.atan2(m[3], m[0]) / RAD; }
    return [round(rx), round(Math.abs(s) > 0.9999999 ? 90 * Math.sign(s) : ry), round(rz)];
}
function axisRotation(axis, deg) {
    return eulerToMat(axis === 0 ? deg : 0, axis === 1 ? deg : 0, axis === 2 ? deg : 0);
}
// Affine transforms are { m: 3x3, t: [x, y, z] }.
const IDENTITY = { m: [1, 0, 0, 0, 1, 0, 0, 0, 1], t: [0, 0, 0] };
const mulA = (a, b) => ({ m: mul3(a.m, b.m), t: madd(apply3(a.m, b.t), a.t, 1) });
const applyA = (a, v) => { const p = apply3(a.m, v); p[0] += a.t[0]; p[1] += a.t[1]; p[2] += a.t[2]; return p; };
function inverseA(a) {
    const m = a.m, d = det3(m) || 1e-30;
    const inv = [(m[4] * m[8] - m[5] * m[7]) / d, (m[2] * m[7] - m[1] * m[8]) / d, (m[1] * m[5] - m[2] * m[4]) / d,
        (m[5] * m[6] - m[3] * m[8]) / d, (m[0] * m[8] - m[2] * m[6]) / d, (m[2] * m[3] - m[0] * m[5]) / d,
        (m[3] * m[7] - m[4] * m[6]) / d, (m[1] * m[6] - m[0] * m[7]) / d, (m[0] * m[4] - m[1] * m[3]) / d];
    const t = apply3(inv, a.t);
    return { m: inv, t: [-t[0], -t[1], -t[2]] };
}

/* ---------------------------------------------------------------- meshes
 * mesh = { pos: number[] | Float64Array (x, y, z), tri: number[] | Uint32Array (a, b, c), src?: per-triangle palette index }
 * Faces are counterclockwise seen from outside. "Closed" means every directed edge has its reverse. */
function boundsOfPositions(pos, aff, into) {
    const b = into || { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
    const m = aff && aff.m, t = aff && aff.t;
    for (let i = 0; i < pos.length; i += 3) {
        let x = pos[i], y = pos[i + 1], z = pos[i + 2];
        if (m) {
            const X = m[0] * x + m[1] * y + m[2] * z + t[0], Y = m[3] * x + m[4] * y + m[5] * z + t[1];
            z = m[6] * x + m[7] * y + m[8] * z + t[2]; x = X; y = Y;
        }
        if (x < b.min[0]) b.min[0] = x; if (x > b.max[0]) b.max[0] = x;
        if (y < b.min[1]) b.min[1] = y; if (y > b.max[1]) b.max[1] = y;
        if (z < b.min[2]) b.min[2] = z; if (z > b.max[2]) b.max[2] = z;
    }
    return b;
}
const emptyBounds = b => !(b.max[0] >= b.min[0]);
const sizeOfBounds = b => emptyBounds(b) ? [0, 0, 0] : sub(b.max, b.min);
const centerOfBounds = b => emptyBounds(b) ? [0, 0, 0] : [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2];

function transformMesh(mesh, aff) {
    const n = mesh.pos.length, pos = new Float64Array(n), m = aff.m, t = aff.t;
    for (let i = 0; i < n; i += 3) {
        const x = mesh.pos[i], y = mesh.pos[i + 1], z = mesh.pos[i + 2];
        pos[i] = m[0] * x + m[1] * y + m[2] * z + t[0];
        pos[i + 1] = m[3] * x + m[4] * y + m[5] * z + t[1];
        pos[i + 2] = m[6] * x + m[7] * y + m[8] * z + t[2];
    }
    let tri = mesh.tri;
    if (det3(m) < 0) {
        tri = new Uint32Array(tri.length);
        for (let i = 0; i < tri.length; i += 3) { tri[i] = mesh.tri[i]; tri[i + 1] = mesh.tri[i + 2]; tri[i + 2] = mesh.tri[i + 1]; }
    }
    return { pos, tri, src: mesh.src };
}
function volumeOf(mesh) {
    const p = mesh.pos, t = mesh.tri;
    let v = 0;
    if (!t.length) return 0;
    const ox = p[t[0] * 3], oy = p[t[0] * 3 + 1], oz = p[t[0] * 3 + 2];
    for (let i = 0; i < t.length; i += 3) {
        const a = t[i] * 3, b = t[i + 1] * 3, c = t[i + 2] * 3;
        const ax = p[a] - ox, ay = p[a + 1] - oy, az = p[a + 2] - oz, bx = p[b] - ox, by = p[b + 1] - oy, bz = p[b + 2] - oz, cx = p[c] - ox, cy = p[c + 1] - oy, cz = p[c + 2] - oz;
        v += ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx);
    }
    return v / 6;
}
// Joins vertices closer than tol. Any merge keeps a closed mesh closed.
function weld(mesh, tol) {
    const pos = mesh.pos, n = pos.length / 3, cell = tol * 4;
    let size = 16;
    while (size < n * 2) size *= 2;
    const heads = new Int32Array(size).fill(-1), next = new Int32Array(n), map = new Uint32Array(n), out = [], mask = size - 1, tol2 = tol * tol;
    const hash = (a, b, c) => (Math.imul(a, 73856093) ^ Math.imul(b, 19349663) ^ Math.imul(c, 83492791)) & mask;
    let count = 0;
    for (let i = 0; i < n; i++) {
        const x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2];
        const x0 = Math.floor((x - tol) / cell), x1 = Math.floor((x + tol) / cell), y0 = Math.floor((y - tol) / cell), y1 = Math.floor((y + tol) / cell), z0 = Math.floor((z - tol) / cell), z1 = Math.floor((z + tol) / cell);
        let found = -1;
        for (let a = x0; a <= x1 && found < 0; a++) for (let b = y0; b <= y1 && found < 0; b++) for (let c = z0; c <= z1 && found < 0; c++) {
            for (let k = heads[hash(a, b, c)]; k >= 0; k = next[k]) {
                const dx = out[k * 3] - x, dy = out[k * 3 + 1] - y, dz = out[k * 3 + 2] - z;
                if (dx * dx + dy * dy + dz * dz <= tol2) { found = k; break; }
            }
        }
        if (found < 0) {
            found = count++;
            out.push(x, y, z);
            const h = hash(Math.floor(x / cell), Math.floor(y / cell), Math.floor(z / cell));
            next[found] = heads[h]; heads[h] = found;
        }
        map[i] = found;
    }
    const tri = [], src = mesh.src ? [] : undefined;
    for (let i = 0; i < mesh.tri.length; i += 3) {
        const a = map[mesh.tri[i]], b = map[mesh.tri[i + 1]], c = map[mesh.tri[i + 2]];
        if (a === b || b === c || c === a) continue;
        tri.push(a, b, c);
        if (src) src.push(mesh.src[i / 3]);
    }
    return { pos: out, tri, src };
}
// Removes pairs of identical triangles that face each other and unused vertices.
function cancelOpposites(mesh) {
    const seen = new Map(), t = mesh.tri, dead = new Uint8Array(t.length / 3);
    let removed = false;
    for (let i = 0; i < t.length; i += 3) {
        let a = t[i], b = t[i + 1], c = t[i + 2];
        if (b < a && b < c) { const x = a; a = b; b = c; c = x; } else if (c < a && c < b) { const x = c; c = b; b = a; a = x; }
        const same = a + ',' + b + ',' + c, other = a + ',' + c + ',' + b, list = seen.get(other);
        if (list && list.length) { dead[list.pop()] = 1; dead[i / 3] = 1; removed = true; }
        else if (seen.has(same)) seen.get(same).push(i / 3);
        else seen.set(same, [i / 3]);
    }
    return removed ? compact(mesh, dead) : mesh;
}
function compact(mesh, dead) {
    const map = new Int32Array(mesh.pos.length / 3).fill(-1), pos = [], tri = [], src = mesh.src ? [] : undefined;
    for (let i = 0; i < mesh.tri.length; i++) {
        if (dead && dead[(i / 3) | 0]) continue;
        const v = mesh.tri[i];
        if (map[v] < 0) { map[v] = pos.length / 3; pos.push(mesh.pos[v * 3], mesh.pos[v * 3 + 1], mesh.pos[v * 3 + 2]); }
        tri.push(map[v]);
        if (src && i % 3 === 0) src.push(mesh.src[i / 3]);
    }
    return { pos, tri, src };
}
// Turns triangles with no area (three points on a line) into real ones by flipping their longest edge.
function flipSlivers(mesh, tol) {
    const p = mesh.pos, t = mesh.tri, n = p.length / 3;
    for (let pass = 0; pass < 6; pass++) {
        const edges = new Map();
        for (let i = 0; i < t.length; i++) {
            const a = t[i], b = t[i % 3 === 2 ? i - 2 : i + 1], k = a * n + b;
            edges.set(k, edges.has(k) ? -1 : i);
        }
        let changed = 0;
        const touched = new Uint8Array(t.length / 3);
        for (let f = 0; f < t.length; f += 3) {
            if (touched[f / 3]) continue;
            let best = -1, bestLen = -1;
            for (let e = 0; e < 3; e++) {
                const a = t[f + e] * 3, b = t[f + (e + 1) % 3] * 3, l = (p[a] - p[b]) ** 2 + (p[a + 1] - p[b + 1]) ** 2 + (p[a + 2] - p[b + 2]) ** 2;
                if (l > bestLen) { bestLen = l; best = e; }
            }
            const a = t[f + best], b = t[f + (best + 1) % 3], c = t[f + (best + 2) % 3];
            const ab = [p[b * 3] - p[a * 3], p[b * 3 + 1] - p[a * 3 + 1], p[b * 3 + 2] - p[a * 3 + 2]], ac = [p[c * 3] - p[a * 3], p[c * 3 + 1] - p[a * 3 + 1], p[c * 3 + 2] - p[a * 3 + 2]];
            if (len(cross(ab, ac)) > tol * Math.sqrt(bestLen)) continue;
            const j = edges.get(b * n + a);
            if (j === undefined || j < 0) continue;
            const g = j - j % 3, d = t[g + (j % 3 + 2) % 3];
            if (g === f || touched[g / 3] || d === c || edges.has(c * n + d) || edges.has(d * n + c)) continue;
            t[f] = a; t[f + 1] = d; t[f + 2] = c;
            t[g] = d; t[g + 1] = b; t[g + 2] = c;
            touched[f / 3] = touched[g / 3] = 1;
            edges.set(c * n + d, -1); edges.set(d * n + c, -1);
            changed++;
        }
        if (!changed) break;
    }
    return mesh;
}
// { open, extra, volume, triangles }: open = directed edges without a partner, extra = edges shared by more than two faces.
function inspect(mesh) {
    const n = mesh.pos.length / 3, t = mesh.tri, count = new Map();
    for (let i = 0; i < t.length; i++) {
        const k = t[i] * n + t[i % 3 === 2 ? i - 2 : i + 1];
        count.set(k, (count.get(k) || 0) + 1);
    }
    let open = 0, extra = 0;
    for (const [k, c] of count) {
        const a = Math.floor(k / n), r = count.get((k - a * n) * n + a) || 0;
        if (c > r) open += c - r;
        if (c > 1) extra++;
    }
    return { open, extra, volume: volumeOf(mesh), triangles: t.length / 3 };
}
function concatMeshes(list) {
    let nv = 0, nt = 0;
    for (const m of list) { nv += m.pos.length; nt += m.tri.length; }
    const pos = new Float64Array(nv), tri = new Uint32Array(nt), src = new Uint32Array(nt / 3);
    let v = 0, t = 0;
    for (const m of list) {
        pos.set(m.pos, v);
        for (let i = 0; i < m.tri.length; i++) tri[t + i] = m.tri[i] + v / 3;
        if (m.src) src.set(m.src, t / 3);
        v += m.pos.length; t += m.tri.length;
    }
    return { pos, tri, src };
}

/* --------------------------------------------------------- triangulation
 * Triangulates loops of point indices (outer loops counterclockwise, holes clockwise). Every loop edge is used
 * exactly once and every inner edge twice, whatever the shape is, so closed solids stay closed. */
function loopArea(loop, px, py) {
    let a = 0;
    const ox = px[loop[0]], oy = py[loop[0]];
    for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) a += (px[loop[j]] - ox) * (py[loop[i]] - oy) - (px[loop[i]] - ox) * (py[loop[j]] - oy);
    return a / 2;
}
function insideLoop(loop, px, py, x, y) {
    let inside = false;
    for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
        const xi = px[loop[i]], yi = py[loop[i]], xj = px[loop[j]], yj = py[loop[j]];
        if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
}
// How much of `inner` lies inside `outer`: a majority vote, so shared corners do not matter.
function loopContains(outer, inner, px, py) {
    let yes = 0, total = 0;
    const step = Math.max(1, Math.floor(inner.length / 7));
    for (let i = 0; i < inner.length; i += step) {
        const a = inner[i], b = inner[(i + 1) % inner.length];
        total++;
        if (insideLoop(outer, px, py, (px[a] + px[b]) / 2, (py[a] + py[b]) / 2)) yes++;
    }
    return yes * 2 > total;
}
function triangulateLoops(loops, px, py, out) {
    const outers = [], holes = [];
    for (const loop of loops) {
        if (loop.length < 3) continue;
        const area = loopArea(loop, px, py);
        (area > 0 ? outers : holes).push({ loop, area: Math.abs(area), holes: [] });
    }
    if (holes.length) {
        for (const o of [...outers, ...holes]) {
            o.x0 = o.y0 = Infinity; o.x1 = o.y1 = -Infinity;
            for (const i of o.loop) { o.x0 = Math.min(o.x0, px[i]); o.x1 = Math.max(o.x1, px[i]); o.y0 = Math.min(o.y0, py[i]); o.y1 = Math.max(o.y1, py[i]); }
        }
        for (const hole of holes) {
            let owner = null;
            for (const o of outers) {
                if (o.x0 > hole.x0 || o.x1 < hole.x1 || o.y0 > hole.y0 || o.y1 < hole.y1 || (owner && o.area >= owner.area) || o.area < hole.area) continue;
                if (loopContains(o.loop, hole.loop, px, py)) owner = o;
            }
            if (owner) owner.holes.push(hole); else outers.push(hole);
        }
    }
    for (const o of outers) earClip(o.loop, o.holes, px, py, out);
}
function earClip(loop, holes, px, py, out) {
    if (!holes.length && loop.length === 3) { out.push(loop[0], loop[1], loop[2]); return; }
    const id = [], prev = [], next = [];
    const area = (a, b, c) => (px[id[b]] - px[id[a]]) * (py[id[c]] - py[id[b]]) - (py[id[b]] - py[id[a]]) * (px[id[c]] - px[id[b]]);
    const addLoop = list => {
        const start = id.length, n = list.length;
        for (let i = 0; i < n; i++) { id.push(list[i]); prev.push(start + (i + n - 1) % n); next.push(start + (i + 1) % n); }
        return start;
    };
    const head = addLoop(loop);
    let extent = 0;
    for (const i of loop) extent = Math.max(extent, Math.abs(px[i] - px[loop[0]]), Math.abs(py[i] - py[loop[0]]));
    const eps = extent * extent * 1e-13;
    const X = i => px[id[i]], Y = i => py[id[i]];
    const inTriangle = (ax, ay, bx, by, cx, cy, x, y) => (cx - x) * (ay - y) >= (ax - x) * (cy - y) && (ax - x) * (by - y) >= (bx - x) * (ay - y) && (bx - x) * (cy - y) >= (cx - x) * (by - y);
    const locallyInside = (a, b) => area(prev[a], a, next[a]) > 0 ? area(a, b, next[a]) <= 0 && area(a, prev[a], b) <= 0 : area(a, b, prev[a]) > 0 || area(a, next[a], b) > 0;
    const starts = holes.map(h => {
        const s = addLoop(h.loop);
        let left = s;
        for (let i = s; i < id.length; i++) if (X(i) < X(left) || (X(i) === X(left) && Y(i) < Y(left))) left = i;
        return left;
    }).sort((a, b) => X(a) - X(b) || Y(a) - Y(b));
    for (const h of starts) {
        const hx = X(h), hy = Y(h);
        let qx = -Infinity, m = -1, p = head, exact = false;
        do {
            const n = next[p];
            if (hy <= Y(p) && hy >= Y(n) && Y(n) !== Y(p)) {
                const x = X(p) + (hy - Y(p)) * (X(n) - X(p)) / (Y(n) - Y(p));
                if (x <= hx && x > qx) { qx = x; m = X(p) < X(n) ? p : n; if (x === hx) { exact = true; break; } }
            }
            p = n;
        } while (p !== head);
        if (m < 0) {
            // Not really inside: join at the closest corner so the edges still pair up.
            let best = Infinity;
            p = head;
            do { const q = (X(p) - hx) ** 2 + (Y(p) - hy) ** 2; if (q < best) { best = q; m = p; } p = next[p]; } while (p !== head);
        } else if (!exact) {
            const stop = m, mx = X(m), my = Y(m);
            let tanMin = Infinity;
            p = m;
            do {
                const x = X(p), y = Y(p);
                if (hx >= x && x >= mx && hx !== x && inTriangle(hy < my ? hx : qx, hy, mx, my, hy < my ? qx : hx, hy, x, y)) {
                    const tan = Math.abs(hy - y) / (hx - x);
                    if (locallyInside(p, h) && (tan < tanMin || (tan === tanMin && x > X(m)))) { m = p; tanMin = tan; }
                }
                p = next[p];
            } while (p !== stop);
        }
        const m2 = id.length, h2 = m2 + 1;
        id.push(id[m], id[h]); prev.push(0, 0); next.push(0, 0);
        const mn = next[m], hp = prev[h];
        next[m] = h; prev[h] = m;
        next[m2] = mn; prev[mn] = m2;
        next[h2] = m2; prev[m2] = h2;
        next[hp] = h2; prev[h2] = hp;
    }
    // mode 0: clean ears; 1: ears touched by other corners; anything else is cut at the flattest corner.
    const isEar = (b, strict) => {
        const a = prev[b], c = next[b];
        if (area(a, b, c) <= eps) return false;
        const ax = X(a), ay = Y(a), bx = X(b), by = Y(b), cx = X(c), cy = Y(c);
        const x0 = Math.min(ax, bx, cx), x1 = Math.max(ax, bx, cx), y0 = Math.min(ay, by, cy), y1 = Math.max(ay, by, cy);
        for (let p = next[c]; p !== a; p = next[p]) {
            const x = X(p), y = Y(p);
            if (x < x0 || x > x1 || y < y0 || y > y1 || (x === ax && y === ay) || (x === bx && y === by) || (x === cx && y === cy)) continue;
            const s0 = (bx - ax) * (y - ay) - (by - ay) * (x - ax), s1 = (cx - bx) * (y - by) - (cy - by) * (x - bx), s2 = (ax - cx) * (y - cy) - (ay - cy) * (x - cx);
            if (strict ? s0 >= -eps && s1 >= -eps && s2 >= -eps && area(prev[p], p, next[p]) <= eps : s0 > eps && s1 > eps && s2 > eps) return false;
        }
        return true;
    };
    let count = 0, ear = head, misses = 0;
    { let p = head; do { count++; p = next[p]; } while (p !== head); }
    const cut = b => {
        const a = prev[b], c = next[b];
        out.push(id[a], id[b], id[c]);
        next[a] = c; prev[c] = a;
        count--;
        return c;
    };
    while (count > 3) {
        if (isEar(ear, true)) { ear = next[cut(ear)]; misses = 0; continue; }
        ear = next[ear];
        if (++misses <= count) continue;
        let pick = -1, p = ear, flat = Infinity;
        do { if (isEar(p, false)) { pick = p; break; } p = next[p]; } while (p !== ear);
        if (pick < 0) { p = ear; do { const v = Math.abs(area(prev[p], p, next[p])); if (v < flat) { flat = v; pick = p; } p = next[p]; } while (p !== ear); }
        ear = cut(pick);
        misses = 0;
    }
    out.push(id[prev[ear]], id[ear], id[next[ear]]);
}

/* ------------------------------------------------------ building solids */
// Cleans contours and orients them by nesting depth: islands counterclockwise, holes clockwise.
function nestContours(contours) {
    const px = [], py = [], loops = [];
    for (const contour of contours) {
        const pts = [];
        for (const q of contour) {
            const x = +q[0], y = +q[1], l = pts[pts.length - 1];
            if (!Number.isFinite(x) || !Number.isFinite(y) || (l && Math.abs(l[0] - x) < 1e-7 && Math.abs(l[1] - y) < 1e-7)) continue;
            pts.push([x, y]);
        }
        while (pts.length > 1 && Math.abs(pts[0][0] - pts[pts.length - 1][0]) < 1e-7 && Math.abs(pts[0][1] - pts[pts.length - 1][1]) < 1e-7) pts.pop();
        if (pts.length < 3) continue;
        const loop = pts.map(q => { px.push(q[0]); py.push(q[1]); return px.length - 1; });
        const area = loopArea(loop, px, py);
        if (Math.abs(area) < 1e-9) { px.length -= loop.length; py.length -= loop.length; continue; }
        let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
        for (const q of pts) { x0 = Math.min(x0, q[0]); x1 = Math.max(x1, q[0]); y0 = Math.min(y0, q[1]); y1 = Math.max(y1, q[1]); }
        loops.push({ loop, area, x0, x1, y0, y1 });
    }
    for (const a of loops) {
        let depth = 0;
        for (const b of loops) if (a !== b && Math.abs(b.area) > Math.abs(a.area) && b.x0 <= a.x0 && b.x1 >= a.x1 && b.y0 <= a.y0 && b.y1 >= a.y1 && loopContains(b.loop, a.loop, px, py)) depth++;
        if ((a.area > 0) !== (depth % 2 === 0)) a.loop.reverse();
    }
    return { px, py, loops: loops.map(l => l.loop) };
}
function extrude(contours, z0, z1) {
    const { px, py, loops } = nestContours(contours), n = px.length, pos = [], tri = [], caps = [];
    for (let i = 0; i < n; i++) pos.push(px[i], py[i], z0);
    for (let i = 0; i < n; i++) pos.push(px[i], py[i], z1);
    triangulateLoops(loops, px, py, caps);
    for (let i = 0; i < caps.length; i += 3) tri.push(caps[i], caps[i + 2], caps[i + 1], caps[i] + n, caps[i + 1] + n, caps[i + 2] + n);
    for (const loop of loops) for (let i = 0; i < loop.length; i++) {
        const a = loop[i], b = loop[(i + 1) % loop.length];
        tri.push(a, b, b + n, a, b + n, a + n);
    }
    return { pos, tri };
}
// Skins a stack of rings (same point count, counterclockwise from above, bottom to top). Closed stacks wrap around.
function loft(rings, closed) {
    const n = rings[0].length, k = rings.length, pos = [], tri = [];
    for (const ring of rings) for (const q of ring) pos.push(q[0], q[1], q[2]);
    for (let i = 0; i < (closed ? k : k - 1); i++) {
        const a = i * n, b = ((i + 1) % k) * n;
        for (let j = 0; j < n; j++) { const j1 = (j + 1) % n; tri.push(a + j, a + j1, b + j1, a + j, b + j1, b + j); }
    }
    if (!closed) for (const [ring, base, flip] of [[rings[0], 0, true], [rings[k - 1], (k - 1) * n, false]]) {
        const caps = [], loop = ring.map((q, i) => i);
        if (ring.some((q, i) => i && Math.abs(q[2] - ring[0][2]) > 1e-9)) for (let i = 1; i < n - 1; i++) caps.push(0, i, i + 1);
        else triangulateLoops([loop], ring.map(q => q[0]), ring.map(q => q[1]), caps);
        for (let i = 0; i < caps.length; i += 3) flip ? tri.push(base + caps[i], base + caps[i + 2], base + caps[i + 1]) : tri.push(base + caps[i], base + caps[i + 1], base + caps[i + 2]);
    }
    return weld({ pos, tri }, 1e-7);
}
// profile: [[radius X, radius Y, z], ...]
function revolve(profile, segs, closed) {
    const rings = profile.map(([rx, ry, z]) => {
        const ring = [];
        for (let j = 0; j < segs; j++) { const [s, c] = sinCos(j * 360 / segs); ring.push([rx * c, ry * s, z]); }
        return ring;
    });
    return loft(rings, closed);
}
function fitMesh(mesh, w, d, h) {
    const b = boundsOfPositions(mesh.pos), s = sizeOfBounds(b), c = centerOfBounds(b), want = [w, d, h];
    for (let i = 0; i < mesh.pos.length; i++) {
        const a = i % 3;
        mesh.pos[i] = (mesh.pos[i] - c[a]) * (s[a] > 1e-9 ? want[a] / s[a] : 1);
    }
    return mesh;
}
function fitPoints(pts, w, d) {
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const [x, y] of pts) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    return pts.map(([x, y]) => [(x - (x0 + x1) / 2) * w / (x1 - x0), (y - (y0 + y1) / 2) * d / (y1 - y0)]);
}
const circlePoints = (r, segs, cx = 0, cy = 0) => Array.from({ length: segs }, (_, j) => { const [s, c] = sinCos(j * 360 / segs); return [cx + r * c, cy + r * s]; });
function polygonPoints(sides) {
    // One flat side faces the front.
    return Array.from({ length: sides }, (_, j) => { const a = -90 + 180 / sides + j * 360 / sides, [s, c] = sinCos(a); return [c, s]; });
}
function roundedRect(w, d, r, segs) {
    r = clamp(r, 0, Math.min(w, d) / 2);
    if (r < 0.01) return [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]];
    const n = Math.max(2, Math.round(segs / 4)), pts = [];
    for (let q = 0; q < 4; q++) for (let j = 0; j <= n; j++) {
        const [s, c] = sinCos(q * 90 + j * 90 / n);
        pts.push([(q === 0 || q === 3 ? 1 : -1) * (w / 2 - r) + r * c, (q < 2 ? 1 : -1) * (d / 2 - r) + r * s]);
    }
    return pts;
}
// Triangle wave used by screw threads: 0 at the root, 1 at the crest.
const threadWave = p => { p -= Math.floor(p); return clamp((p < 0.5 ? p : 1 - p) * 2 * 1.35 - 0.15, 0, 1); };
const roundRing = (radius, z) => Array.from({ length: 48 }, (_, j) => { const a = j * TAU / 48, r = radius(a), [s, c] = sinCos(j * 7.5); return [r * c, r * s, z]; });
// A hexagon with the same 48 points; w is corner to corner, d is flat to flat.
const hexRing = (w, d, z) => roundRing(a => 0.5 / Math.cos(((a / RAD + 1e-9) % 60 - 30) * RAD), z).map(([x, y]) => [x * w * Math.cos(30 * RAD), y * d, z]);
const evenSegs = (o, min = 3) => Math.max(min, Math.round(o.segs || 48));

const GENERATORS = {
    box(o) {
        const { w, d, h } = o, r = Math.min(o.radius || 0, w / 2, d / 2, h / 2);
        if (r < 0.01) return extrude([roundedRect(w, d, 0)], -h / 2, h / 2);
        const n = clamp(Math.round(evenSegs(o) / 4), 2, 32), rings = [];
        for (let half = 0; half < 2; half++) for (let i = 0; i <= n; i++) {
            const [s, c] = sinCos(-90 + half * 90 + i * 90 / n), z = (half ? 1 : -1) * (h / 2 - r) + r * s;
            rings.push(ringOfCorners(w / 2 - r, d / 2 - r, r * c, n, z));
        }
        return loft(rings);
    },
    sphere(o) {
        const segs = evenSegs(o, 6), rows = Math.max(4, Math.round(segs / 2)), p = [];
        for (let i = 0; i <= rows; i++) { const [s, c] = sinCos(-90 + i * 180 / rows); p.push([o.w / 2 * c, o.d / 2 * c, o.h / 2 * s]); }
        return revolve(p, segs);
    },
    cylinder: o => revolve([[o.w / 2, o.d / 2, -o.h / 2], [o.w / 2, o.d / 2, o.h / 2]], evenSegs(o, 6)),
    cone(o) { const t = clamp(o.top || 0, 0, 100) / 100; return revolve([[o.w / 2, o.d / 2, -o.h / 2], [o.w / 2 * t, o.d / 2 * t, o.h / 2]], evenSegs(o, 6)); },
    torus(o) {
        const segs = evenSegs(o, 6), n = Math.max(8, Math.round(segs / 2)), tube = Math.min(o.h / 2, o.w / 4.02, o.d / 4.02), p = [];
        for (let i = 0; i < n; i++) { const [s, c] = sinCos(i * 360 / n); p.push([o.w / 2 - tube + tube * c, o.d / 2 - tube + tube * c, o.h / 2 * s]); }
        return revolve(p, segs, true);
    },
    pyramid(o) { return loft([-1, 1].map(s => polygonPoints(4).map(([x, y]) => [s < 0 ? Math.sign(x) * o.w / 2 : 0, s < 0 ? Math.sign(y) * o.d / 2 : 0, s * o.h / 2]))); },
    wedge(o) {
        const m = extrude([[[-o.d / 2, -o.h / 2], [o.d / 2, -o.h / 2], [o.d / 2, o.h / 2]]], -o.w / 2, o.w / 2);
        // Profile (depth, height) extruded along X.
        for (let i = 0; i < m.pos.length; i += 3) { const y = m.pos[i], z = m.pos[i + 1], x = m.pos[i + 2]; m.pos[i] = x; m.pos[i + 1] = y; m.pos[i + 2] = z; }
        return m;
    },
    tube(o) {
        const a = o.w / 2, b = o.d / 2, h = o.h / 2, t = clamp(o.wall || 2, 0.05, Math.min(a, b) * 0.98);
        return revolve([[a, b, -h], [a, b, h], [a - t, b - t, h], [a - t, b - t, -h]], evenSegs(o, 6), true);
    },
    ring(o) {
        const a = o.w / 2, b = o.d / 2, t = clamp(o.wall || 2, 0.05, Math.min(a, b) * 0.98), n = 6, r = Math.min(t, o.h) / 2 * 0.98, p = [];
        for (const [q, x, z] of [[0, -r, 1], [1, r - t, 1], [2, r - t, -1], [3, -r, -1]]) for (let i = 0; i <= n; i++) {
            const [s, c] = sinCos(q * 90 + i * 90 / n);
            p.push([a + x + r * c, b + x + r * c, z * (o.h / 2 - r) + r * s]);
        }
        return revolve(p, evenSegs(o, 6), true);
    },
    capsule(o) {
        const segs = evenSegs(o, 6), n = Math.max(2, Math.round(segs / 4)), rz = Math.min(o.w / 2, o.d / 2, o.h / 2), p = [];
        for (let half = 0; half < 2; half++) for (let i = 0; i <= n; i++) {
            const [s, c] = sinCos(-90 + half * 90 + i * 90 / n);
            p.push([o.w / 2 * c, o.d / 2 * c, (half ? 1 : -1) * (o.h / 2 - rz) + rz * s]);
        }
        return revolve(p, segs);
    },
    halfsphere(o) {
        const segs = evenSegs(o, 6), n = Math.max(2, Math.round(segs / 4)), p = [];
        for (let i = 0; i <= n; i++) { const [s, c] = sinCos(i * 90 / n); p.push([o.w / 2 * c, o.d / 2 * c, -o.h / 2 + o.h * s]); }
        return revolve(p, segs);
    },
    prism: o => extrude([fitPoints(polygonPoints(o.sides || 6), o.w, o.d)], -o.h / 2, o.h / 2),
    star(o) {
        const n = Math.max(3, Math.round(o.points || 5)), inner = clamp(o.inner || 45, 5, 95) / 100, pts = [];
        for (let i = 0; i < n * 2; i++) { const [s, c] = sinCos(90 + i * 180 / n), r = i % 2 ? inner : 1; pts.push([r * c, r * s]); }
        return extrude([fitPoints(pts, o.w, o.d)], -o.h / 2, o.h / 2);
    },
    heart(o) {
        const n = Math.max(8, Math.round(evenSegs(o) / 2)) * 2, pts = [];
        for (let i = 0; i < n; i++) { const a = (i + 0.5) * TAU / n, s = Math.sin(a); pts.push([-16 * s * s * s, 13 * Math.cos(a) - 5 * Math.cos(2 * a) - 2 * Math.cos(3 * a) - Math.cos(4 * a)]); }
        // The two halves meet at the notch and the tip.
        pts.splice(n / 2, 0, [0, -17]); pts.unshift([0, 5]);
        return extrude([fitPoints(pts, o.w, o.d)], -o.h / 2, o.h / 2);
    },
    gear(o) {
        const n = Math.max(4, Math.round(o.teeth || 16)), depth = clamp(2.25 * 2 / (n + 2), 0.06, 0.4), root = 1 - depth, pts = [], pitch = TAU / n;
        const steps = Math.max(1, Math.round(96 / n));
        for (let i = 0; i < n; i++) {
            const a = i * pitch;
            for (let k = 0; k <= steps; k++) { const b = a - pitch * (0.7 - 0.4 * k / steps); pts.push([root * Math.cos(b), root * Math.sin(b)]); }
            for (const [f, r] of [[-0.23, root + depth * 0.45], [-0.13, 1], [0, 1], [0.13, 1], [0.23, root + depth * 0.45], [0.3, root]]) pts.push([r * Math.cos(a + f * pitch), r * Math.sin(a + f * pitch)]);
        }
        const contours = [fitPoints(pts, o.w, o.d)], hole = Math.min(o.hole || 0, Math.min(o.w, o.d) * root * 0.94);
        if (hole > 0.05) contours.push(circlePoints(hole / 2, evenSegs(o, 12)));
        return extrude(contours, -o.h / 2, o.h / 2);
    },
    stairs(o) {
        const n = Math.max(1, Math.round(o.steps || 5)), pts = [[o.d / 2, -o.h / 2], [o.d / 2, o.h / 2]];
        for (let i = n; i > 0; i--) { const y = -o.d / 2 + (i - 1) * o.d / n; pts.push([y, -o.h / 2 + i * o.h / n], [y, -o.h / 2 + (i - 1) * o.h / n]); }
        const m = extrude([pts], -o.w / 2, o.w / 2);
        for (let i = 0; i < m.pos.length; i += 3) { const y = m.pos[i], z = m.pos[i + 1], x = m.pos[i + 2]; m.pos[i] = x; m.pos[i + 1] = y; m.pos[i + 2] = z; }
        return m;
    },
    plate(o) {
        const segs = evenSegs(o, 8), r = clamp(o.radius || 0, 0, Math.min(o.w, o.d) / 2), contours = [roundedRect(o.w, o.d, r, segs)];
        const hole = Math.min(o.hole || 0, Math.min(o.w, o.d) / 2 - 2);
        if (hole > 0.05) {
            const inset = Math.max(r, hole / 2 + 1) * (r > hole / 2 + 1 ? 1 : 1.2), x = Math.max(o.w / 2 - inset, 0), y = Math.max(o.d / 2 - inset, 0);
            const spots = [];
            for (const sx of x > hole / 2 + 0.2 ? [-1, 1] : [0]) for (const sy of y > hole / 2 + 0.2 ? [-1, 1] : [0]) spots.push([sx * x, sy * y]);
            for (const [cx, cy] of spots) contours.push(circlePoints(hole / 2, Math.max(12, Math.round(segs / 2)), cx, cy));
        }
        return extrude(contours, -o.h / 2, o.h / 2);
    },
    arrow: o => extrude([fitPoints([[-1, -0.3], [0.15, -0.3], [0.15, -0.8], [1, 0], [0.15, 0.8], [0.15, 0.3], [-1, 0.3]], o.w, o.d)], -o.h / 2, o.h / 2),
    cross(o) {
        const a = o.w / 2, b = o.d / 2, t = clamp(o.wall || Math.min(o.w, o.d) / 3, 0.1, Math.min(o.w, o.d) * 0.98) / 2;
        return extrude([[[-t, -b], [t, -b], [t, -t], [a, -t], [a, t], [t, t], [t, b], [-t, b], [-t, t], [-a, t], [-a, -t], [-t, -t]]], -o.h / 2, o.h / 2);
    },
    moon(o) {
        const n = Math.max(12, evenSegs(o)), pts = [], cx = 0.42, r = 0.8, x = (1 - r * r + cx * cx) / (2 * cx), a0 = Math.acos(x), b0 = Math.acos((x - cx) / r);
        for (let i = 0; i <= n; i++) { const a = a0 + (TAU - 2 * a0) * i / n; pts.push([Math.cos(a), Math.sin(a)]); }
        for (let i = 1; i < n; i++) { const a = TAU - b0 - (TAU - 2 * b0) * i / n; pts.push([cx + r * Math.cos(a), r * Math.sin(a)]); }
        return extrude([fitPoints(pts, o.w, o.d)], -o.h / 2, o.h / 2);
    },
    bolt(o) {
        const head = clamp(o.head || o.h * 0.25, 0.2, o.h * 0.9), R = clamp(o.shaft || o.w * 0.55, 0.2, Math.min(o.w * 0.86, o.d) * 0.95) / 2, pitch = Math.max(o.pitch || 2, 0.3), depth = Math.min(pitch * 0.6, R * 0.4);
        const z0 = -o.h / 2, z1 = z0 + head, z2 = o.h / 2, c = Math.min(head * 0.15, o.w * 0.04), steps = Math.max(2, Math.ceil((z2 - z1) / pitch * 8));
        const rings = [hexRing(o.w - 2 * c, o.d - 2 * c, z0), hexRing(o.w, o.d, z0 + c), hexRing(o.w, o.d, z1), roundRing(() => R - depth, z1)];
        for (let i = 1; i <= steps; i++) {
            const z = z1 + (z2 - z1) * i / steps, fade = clamp(Math.min(z2 - z, z - z1) / depth, 0, 1);
            rings.push(roundRing(a => R - depth + depth * fade * threadWave(z / pitch - a / TAU), z));
        }
        return loft(rings);
    },
    nut(o) {
        const pitch = Math.max(o.pitch || 2, 0.3), R = clamp(o.hole || o.w * 0.55, 0.2, Math.min(o.w * 0.86, o.d) * 0.95) / 2, depth = Math.min(pitch * 0.6, R * 0.4), c = Math.min(o.h * 0.1, o.w * 0.04), steps = Math.max(2, Math.ceil(o.h / pitch * 8));
        const rings = [hexRing(o.w - 2 * c, o.d - 2 * c, -o.h / 2), hexRing(o.w, o.d, -o.h / 2 + c), hexRing(o.w, o.d, o.h / 2 - c), hexRing(o.w - 2 * c, o.d - 2 * c, o.h / 2)];
        for (let i = steps; i >= 0; i--) { const z = -o.h / 2 + o.h * i / steps; rings.push(roundRing(a => R - depth + depth * threadWave(z / pitch - a / TAU), z)); }
        return loft(rings, true);
    },
    spring(o) {
        const N = 16, turns = clamp(o.turns || 5, 0.5, 200), wire = clamp(o.wall || 3, 0.1, Math.min(o.w / 2.2, o.h * 0.9)) / 2, R = o.w / 2 - wire, steps = Math.max(8, Math.round(turns * evenSegs(o, 12))), rise = o.h - 2 * wire, rings = [];
        const slope = rise / (turns * TAU * R), l = Math.hypot(1, slope);
        for (let i = 0; i <= steps; i++) {
            const a = turns * TAU * i / steps, c = Math.cos(a), s = Math.sin(a), z = wire + rise * i / steps, ring = [];
            const u = [c, s, 0], v = [-slope * s / l, slope * c / l, -1 / l];
            for (let j = 0; j < N; j++) { const [q, p] = sinCos(j * 360 / N); ring.push(madd(madd([R * c, R * s, z], u, wire * p), v, wire * q)); }
            rings.push(ring);
        }
        return loft(rings);
    },
    vase(o) {
        const N = Math.max(24, evenSegs(o)), lobes = Math.round(clamp(o.waves === undefined ? 8 : o.waves, 0, 60)), twist = o.twist === undefined ? 60 : o.twist, wall = clamp(o.wall === undefined ? 2 : o.wall, 0, Math.min(o.w, o.d) * 0.3), top = clamp(o.top === undefined ? 100 : o.top, 20, 200) / 100;
        const segs = Math.max(N, lobes * 8), steps = Math.max(12, Math.round(N / 3)), rings = [], R = 1 / Math.max(1, top);
        const ring = (u, inset) => Array.from({ length: segs }, (_, j) => {
            const a = j * TAU / segs, r = R * (1 + (top - 1) * u) * (1 + 0.16 * Math.sin(u * Math.PI)) * (1 + (lobes ? 0.05 : 0) * Math.cos(lobes * (a - twist * RAD * u)));
            return [(r * o.w / 2 / 1.1 - inset) * Math.cos(a), (r * o.d / 2 / 1.1 - inset) * Math.sin(a), -o.h / 2 + o.h * u];
        });
        for (let i = 0; i <= steps; i++) rings.push(ring(i / steps, 0));
        if (wall > 0.05) {
            const floor = Math.min(Math.max(wall, 1) / o.h, 0.5);
            for (let i = steps; i >= 0; i--) rings.push(ring(floor + (1 - floor) * i / steps, wall));
        }
        return loft(rings);
    }
};
function flipTriangles(tri) {
    const out = new Uint32Array(tri.length);
    for (let i = 0; i < tri.length; i += 3) { out[i] = tri[i]; out[i + 1] = tri[i + 2]; out[i + 2] = tri[i + 1]; }
    return out;
}
function ringOfCorners(x, y, r, n, z) {
    const ring = [];
    for (let q = 0; q < 4; q++) for (let j = 0; j <= n; j++) {
        const [s, c] = sinCos(q * 90 + j * 90 / n);
        ring.push([(q === 0 || q === 3 ? x : -x) + r * c, (q < 2 ? y : -y) + r * s, z]);
    }
    return ring;
}

/* ------------------------------------------------ bounding volume tree */
// boxes: Float64Array of [minX, minY, minZ, maxX, maxY, maxZ] per item. Built and searched without recursion.
function buildTree(boxes) {
    const n = boxes.length / 6, order = new Uint32Array(n), nodes = [], bounds = [];
    for (let i = 0; i < n; i++) order[i] = i;
    const stack = n ? [[0, n, -1, 0]] : [];
    while (stack.length) {
        const [from, to, parent, side] = stack.pop(), node = nodes.length / 2;
        nodes.push(0, 0);
        if (parent >= 0) nodes[parent * 2 + side] = node;
        const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity], c = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
        for (let i = from; i < to; i++) {
            const o = order[i] * 6;
            for (let a = 0; a < 3; a++) {
                const lo = boxes[o + a], hi = boxes[o + a + 3], mid = lo + hi;
                if (lo < b[a]) b[a] = lo; if (hi > b[a + 3]) b[a + 3] = hi;
                if (mid < c[a]) c[a] = mid; if (mid > c[a + 3]) c[a + 3] = mid;
            }
        }
        for (let a = 0; a < 6; a++) bounds.push(b[a]);
        if (to - from <= 4) { nodes[node * 2] = -1 - from; nodes[node * 2 + 1] = to - from; continue; }
        let axis = 0;
        for (let a = 1; a < 3; a++) if (c[a + 3] - c[a] > c[axis + 3] - c[axis]) axis = a;
        const split = (c[axis] + c[axis + 3]) / 2;
        let i = from, j = to - 1;
        while (i <= j) {
            const o = order[i] * 6;
            if (boxes[o + axis] + boxes[o + axis + 3] < split) i++;
            else { const s = order[i]; order[i] = order[j]; order[j--] = s; }
        }
        if (i === from || i === to) i = (from + to) >> 1;
        stack.push([i, to, node, 1], [from, i, node, 0]);
    }
    const nodeList = Int32Array.from(nodes), box = Float64Array.from(bounds), pending = [];
    return {
        order, nodes: nodeList, bounds: box, boxes,
        query(x0, y0, z0, x1, y1, z1, visit) {
            if (!n) return;
            pending.length = 0; pending.push(0);
            while (pending.length) {
                const k = pending.pop(), o = k * 6;
                if (box[o] > x1 || box[o + 3] < x0 || box[o + 1] > y1 || box[o + 4] < y0 || box[o + 2] > z1 || box[o + 5] < z0) continue;
                const a = nodeList[k * 2];
                if (a >= 0) { pending.push(a, nodeList[k * 2 + 1]); continue; }
                for (let i = -1 - a, e = i + nodeList[k * 2 + 1]; i < e; i++) {
                    const q = order[i], p = q * 6;
                    if (boxes[p] <= x1 && boxes[p + 3] >= x0 && boxes[p + 1] <= y1 && boxes[p + 4] >= y0 && boxes[p + 2] <= z1 && boxes[p + 5] >= z0) visit(q);
                }
            }
        }
    };
}
function triangleBoxes(mesh) {
    const n = mesh.tri.length / 3, boxes = new Float64Array(n * 6), p = mesh.pos, t = mesh.tri;
    for (let i = 0; i < n; i++) for (let a = 0; a < 3; a++) {
        const u = p[t[i * 3] * 3 + a], v = p[t[i * 3 + 1] * 3 + a], w = p[t[i * 3 + 2] * 3 + a];
        boxes[i * 6 + a] = Math.min(u, v, w); boxes[i * 6 + 3 + a] = Math.max(u, v, w);
    }
    return boxes;
}
// Nearest hit along a ray: distance in units of dir, or Infinity.
function rayMesh(mesh, tree, o, d) {
    const p = mesh.pos, t = mesh.tri, inv = [1 / d[0], 1 / d[1], 1 / d[2]], stack = t.length ? [0] : [];
    let best = Infinity;
    while (stack.length) {
        const k = stack.pop(), b = k * 6;
        let near = 0, far = best;
        for (let a = 0; a < 3 && near <= far; a++) {
            const l = tree.bounds[b + a], h = tree.bounds[b + a + 3];
            if (d[a] === 0) { if (o[a] < l || o[a] > h) far = -1; continue; }
            const t0 = (l - o[a]) * inv[a], t1 = (h - o[a]) * inv[a];
            near = Math.max(near, Math.min(t0, t1)); far = Math.min(far, Math.max(t0, t1));
        }
        if (near > far + 1e-9) continue;
        const c = tree.nodes[k * 2];
        if (c >= 0) { stack.push(c, tree.nodes[k * 2 + 1]); continue; }
        for (let i = -1 - c, e = i + tree.nodes[k * 2 + 1]; i < e; i++) {
            const f = tree.order[i] * 3, A = t[f] * 3, B = t[f + 1] * 3, C = t[f + 2] * 3;
            const e1 = [p[B] - p[A], p[B + 1] - p[A + 1], p[B + 2] - p[A + 2]], e2 = [p[C] - p[A], p[C + 1] - p[A + 1], p[C + 2] - p[A + 2]];
            const q = cross(d, e2), det = dot(e1, q);
            if (Math.abs(det) < 1e-14) continue;
            const s = [o[0] - p[A], o[1] - p[A + 1], o[2] - p[A + 2]], u = dot(s, q) / det;
            if (u < -1e-9 || u > 1 + 1e-9) continue;
            const r = cross(s, e1), v = dot(d, r) / det;
            if (v < -1e-9 || u + v > 1 + 1e-9) continue;
            const dist = dot(e2, r) / det;
            if (dist > 0 && dist < best) best = dist;
        }
    }
    return best;
}

/* ---------------------------------------------------- solid operations
 * Mesh booleans after Julian Smith's "Towards topologically guaranteed boolean operations": every sign test is
 * resolved with the same symbolic nudge, so touching and coplanar faces give a closed result by construction. */
const UNION = 0, SUBTRACT = 1, INTERSECT = 2;

// Pairs every directed edge with its reverse. Holes in the surface are filled first.
function halfedges(mesh) {
    for (let attempt = 0; ; attempt++) {
        const t = mesh.tri, count = t.length, n = mesh.pos.length / 3, open = new Map(), pair = new Int32Array(count).fill(-1);
        let unpaired = count;
        const end = i => t[i % 3 === 2 ? i - 2 : i + 1];
        for (let i = 0; i < count; i++) {
            const a = t[i], b = end(i), back = open.get(b * n + a);
            if (back !== undefined && back.length) { const j = back.pop(); pair[i] = j; pair[j] = i; unpaired -= 2; }
            else { const k = a * n + b, list = open.get(k); if (list) list.push(i); else open.set(k, [i]); }
        }
        if (!unpaired || attempt) {
            const start = Uint32Array.from(t), stop = new Uint32Array(count);
            for (let i = 0; i < count; i++) stop[i] = end(i);
            return { mesh, start, stop, pair, closed: !unpaired };
        }
        // The rim of any surface is a set of closed loops; cap each with a fan.
        const from = new Map(), tri = Array.from(t), src = mesh.src ? Array.from(mesh.src) : undefined;
        for (let i = 0; i < count; i++) if (pair[i] < 0) { const list = from.get(end(i)); if (list) list.push(t[i]); else from.set(end(i), [t[i]]); }
        for (const [first] of from) {
            for (;;) {
                const loop = [first];
                let at = first;
                for (;;) { const list = from.get(at); if (!list || !list.length) break; at = list.pop(); if (at === first) break; loop.push(at); }
                if (loop.length < 2) break;
                for (let i = 1; i < loop.length - 1; i++) { tri.push(loop[0], loop[i], loop[i + 1]); if (src) src.push(0); }
            }
        }
        mesh = { pos: mesh.pos, tri, src };
    }
}
function vertexNormals(mesh) {
    const p = mesh.pos, t = mesh.tri, out = new Float64Array(p.length);
    for (let i = 0; i < t.length; i += 3) {
        const v = [0, 1, 2].map(k => [p[t[i + k] * 3], p[t[i + k] * 3 + 1], p[t[i + k] * 3 + 2]]), n = cross(sub(v[1], v[0]), sub(v[2], v[0])), l = len(n);
        if (!l) continue;
        for (let k = 0; k < 3; k++) {
            const a = norm(sub(v[(k + 1) % 3], v[k])), b = norm(sub(v[(k + 2) % 3], v[k])), angle = Math.acos(clamp(dot(a, b), -1, 1)) / l;
            for (let q = 0; q < 3; q++) out[t[i + k] * 3 + q] += n[q] * angle;
        }
    }
    return out;
}
const shadows = (p, q, dir) => p === q ? dir < 0 : p < q;
function interpolate(aL, aR, x) {
    const dl = x - aL[0], dr = x - aR[0], left = Math.abs(dl) < Math.abs(dr), k = (left ? dl : dr) / (aR[0] - aL[0]), dy = aR[1] - aL[1], dz = aR[2] - aL[2];
    if (!Number.isFinite(k) || !Number.isFinite(dy) || !Number.isFinite(dz)) return [aL[1], aL[2]];
    const s = left ? aL : aR;
    return [k * dy + s[1], k * dz + s[2]];
}
function crossing(aL, aR, bL, bR) {
    const dl = bL[1] - aL[1], dr = bR[1] - aR[1], left = Math.abs(dl) < Math.abs(dr);
    let k = (left ? dl : dr) / (dl - dr);
    if (!Number.isFinite(k)) k = 0;
    const ady = aR[1] - aL[1], bdy = bR[1] - bL[1], useA = Math.abs(ady) < Math.abs(bdy), a = left ? aL : aR, b = left ? bL : bR;
    return [a[0] + k * (aR[0] - aL[0]), k * (useA ? ady : bdy) + (useA ? a[1] : b[1]), k * (aR[2] - aL[2]) + a[2], k * (bR[2] - bL[2]) + b[2]];
}
function csgPair(P, Q, op) {
    const empty = { pos: [], tri: [], src: [] };
    if (!P.tri.length) return op === UNION ? Q : empty;
    if (!Q.tri.length) return op === INTERSECT ? empty : P;
    const bp = boundsOfPositions(P.pos), bq = boundsOfPositions(Q.pos);
    if ([0, 1, 2].some(a => bp.min[a] > bq.max[a] || bq.min[a] > bp.max[a])) return op === UNION ? concatMeshes([P, Q]) : op === SUBTRACT ? P : empty;
    const hp = halfedges(P), hq = halfedges(Q);
    if (!hp.closed || !hq.closed) throw new Error('open mesh');
    P = hp.mesh; Q = hq.mesh;
    const vp = P.pos, vq = Q.pos, normals = vertexNormals(P), expand = op === UNION ? 1 : -1;
    const at = (v, i) => [v[i * 3], v[i * 3 + 1], v[i * 3 + 2]];
    const dist2 = (v, i, x, y, z) => (v[i * 3] - x) ** 2 + (v[i * 3 + 1] - y) ** 2 + (v[i * 3 + 2] - z) ** 2;
    const nx = i => expand * normals[i * 3], ny = i => expand * normals[i * 3 + 1], nz = i => expand * normals[i * 3 + 2];

    // Point p0 of one solid against edge q1 of the other, along Y. Returns [sign, y, z] or null when they do not overlap.
    const shadow01 = (p0, q1, forward) => {
        const vA = forward ? vp : vq, vB = forward ? vq : vp, h = forward ? hq : hp, s = h.start[q1], e = h.stop[q1], x = vA[p0 * 3], y = vA[p0 * 3 + 1], sx = vB[s * 3], ex = vB[e * 3];
        let sign = forward ? shadows(x, ex, nx(p0)) - shadows(x, sx, nx(p0)) : shadows(sx, x, nx(s)) - shadows(ex, x, nx(e));
        if (!sign) return null;
        const yz = interpolate(at(vB, s), at(vB, e), x);
        if (forward) { if (!shadows(y, yz[0], ny(p0))) sign = 0; }
        else {
            const near = dist2(vq, p0, vp[s * 3], vp[s * 3 + 1], vp[s * 3 + 2]) < dist2(vq, p0, vp[e * 3], vp[e * 3 + 1], vp[e * 3 + 2]) ? s : e;
            if (!shadows(yz[0], y, ny(near))) sign = 0;
        }
        return [sign, yz[0], yz[1]];
    };
    // Edge p1 of P against edge q1 of Q, along Z. Returns [sign, x, y, zP, zQ] or null.
    const kernel11 = (p1, q1) => {
        const a = [], b = [];
        let sign = 0, shade = false;
        for (let i = 0; i < 2; i++) {
            const v = i ? hp.stop[p1] : hp.start[p1], r = shadow01(v, q1, true);
            if (!r) continue;
            sign += r[0] * (i ? 1 : -1);
            if (a.length < 2 && (!a.length || (r[0] !== 0) !== shade)) { shade = r[0] !== 0; a.push(at(vp, v)); b.push([vp[v * 3], r[1], r[2]]); }
        }
        for (let i = 0; i < 2; i++) {
            const v = i ? hq.stop[q1] : hq.start[q1], r = shadow01(v, p1, false);
            if (!r) continue;
            sign += r[0] * (i ? 1 : -1);
            if (a.length < 2 && (!a.length || (r[0] !== 0) !== shade)) { shade = r[0] !== 0; b.push(at(vq, v)); a.push([vq[v * 3], r[1], r[2]]); }
        }
        if (!sign || a.length < 2) return null;
        const c = crossing(a[0], a[1], b[0], b[1]), s = hp.start[p1], e = hp.stop[p1], near = dist2(vp, s, c[0], c[1], c[2]) < dist2(vp, e, c[0], c[1], c[2]) ? s : e;
        if (!shadows(c[2], c[3], nz(near))) sign = 0;
        return [sign, c[0], c[1], c[2], c[3]];
    };
    // Point p0 against face q2, along Z. Returns [sign, z] or null.
    const kernel02 = (p0, q2, forward) => {
        const vA = forward ? vp : vq, vB = forward ? vq : vp, h = forward ? hq : hp, lr = [];
        let sign = 0, shade = false, near = -1, best = Infinity;
        for (let i = 0; i < 3; i++) {
            const e = q2 * 3 + i, fwd = h.start[e] < h.stop[e], e1 = fwd ? e : h.pair[e];
            if (!forward) { const v = h.start[e1], q = dist2(vB, v, vA[p0 * 3], vA[p0 * 3 + 1], vA[p0 * 3 + 2]); if (q < best) { best = q; near = v; } }
            const r = shadow01(p0, e1, forward);
            if (!r) continue;
            sign += r[0] * (forward === fwd ? -1 : 1);
            if (lr.length < 2 && (!lr.length || (r[0] !== 0) !== shade)) { shade = r[0] !== 0; lr.push([r[1], r[2], r[2]]); }
        }
        if (!sign || lr.length < 2) return null;
        const z = interpolate(lr[0], lr[1], vA[p0 * 3 + 1])[1];
        if (forward ? !shadows(vA[p0 * 3 + 2], z, nz(p0)) : !shadows(z, vA[p0 * 3 + 2], nz(near))) sign = 0;
        return [sign, z];
    };
    // Edge p1 against face q2. Returns [sign, x, y, z] or null.
    const kernel12 = (p1, q2, forward) => {
        const hA = forward ? hp : hq, hB = forward ? hq : hp, vA = forward ? vp : vq, a = [], b = [];
        let sign = 0, shade = false;
        for (let i = 0; i < 2; i++) {
            const v = i ? hA.stop[p1] : hA.start[p1], r = kernel02(v, q2, forward);
            if (!r) continue;
            sign += r[0] * ((i === 0) === forward ? 1 : -1);
            if (a.length < 2 && (!a.length || (r[0] !== 0) !== shade)) { shade = r[0] !== 0; a.push([vA[v * 3], vA[v * 3 + 2], vA[v * 3 + 1]]); b.push([vA[v * 3], r[1], vA[v * 3 + 1]]); }
        }
        for (let i = 0; i < 3; i++) {
            const e = q2 * 3 + i, fwd = hB.start[e] < hB.stop[e], e1 = fwd ? e : hB.pair[e], r = forward ? kernel11(p1, e1) : kernel11(e1, p1);
            if (!r) continue;
            sign -= r[0] * (fwd ? 1 : -1);
            if (a.length < 2 && (!a.length || (r[0] !== 0) !== shade)) { shade = r[0] !== 0; a.push([r[1], forward ? r[3] : r[4], r[2]]); b.push([r[1], forward ? r[4] : r[3], r[2]]); }
        }
        if (!sign || a.length < 2) return null;
        const c = crossing(a[0], a[1], b[0], b[1]);
        return [sign, c[0], c[2], c[1]];
    };

    const treeP = buildTree(triangleBoxes(P)), treeQ = buildTree(triangleBoxes(Q));
    const intersections = (h, v, tree, forward) => {
        const list = [];
        for (let e = 0; e < h.start.length; e++) {
            const s = h.start[e], t = h.stop[e];
            if (s >= t) continue;
            const a = s * 3, b = t * 3;
            tree.query(Math.min(v[a], v[b]), Math.min(v[a + 1], v[b + 1]), Math.min(v[a + 2], v[b + 2]), Math.max(v[a], v[b]), Math.max(v[a + 1], v[b + 1]), Math.max(v[a + 2], v[b + 2]), f => {
                const r = kernel12(e, f, forward);
                if (r && r[0]) list.push([e, f, r[0], r[1], r[2], r[3]]);
            });
        }
        return list;
    };
    const winding = (v, tree, forward) => {
        const w = new Int32Array(v.length / 3);
        for (let i = 0; i < w.length; i++) {
            let sum = 0;
            tree.query(v[i * 3], v[i * 3 + 1], -Infinity, v[i * 3], v[i * 3 + 1], Infinity, f => { const r = kernel02(i, f, forward); if (r) sum += r[0]; });
            w[i] = forward ? sum : -sum;
        }
        return w;
    };
    const x12 = intersections(hp, vp, treeQ, true), x21 = intersections(hq, vq, treeP, false), w03 = winding(vp, treeQ, true), w30 = winding(vq, treeP, false);
    const c1 = op === INTERSECT ? 0 : 1, c2 = op === UNION ? 1 : 0, c3 = op === INTERSECT ? 1 : -1;
    const pos = [], addPoint = (x, y, z, times) => { const first = pos.length / 3; for (let i = 0; i < times; i++) pos.push(x, y, z); return first; };
    const keep = (w, c, v) => {
        const inc = new Int32Array(w.length), map = new Int32Array(w.length);
        for (let i = 0; i < w.length; i++) { inc[i] = c + c3 * w[i]; map[i] = addPoint(v[i * 3], v[i * 3 + 1], v[i * 3 + 2], Math.abs(inc[i])); }
        return { inc, map };
    };
    const kp = keep(w03, c1, vp), kq = keep(w30, c2, vq), np = P.tri.length / 3, nq = Q.tri.length / 3;
    const cutP = new Map(), cutQ = new Map(), fresh = new Map(), faces = new Array(np + nq);
    const bucket = (map, key) => { let list = map.get(key); if (!list) map.set(key, list = []); return list; };
    const place = (list, h, cuts, forward) => {
        for (const [e, f, sign, x, y, z] of list) {
            const inc = c3 * sign, first = addPoint(x, y, z, Math.abs(inc)), dir = inc < 0, right = (h.pair[e] / 3) | 0, left = (e / 3) | 0;
            const key = g => forward ? g * nq + f : f * nq + g;
            for (const [target, start] of [[bucket(cuts, e), dir], [bucket(fresh, key(right)), dir !== !forward], [bucket(fresh, key(left)), dir !== forward]])
                for (let i = 0; i < Math.abs(inc); i++) target.push({ v: first + i, start, at: 0 });
        }
    };
    place(x12, hp, cutP, true);
    place(x21, hq, cutQ, false);
    const addEdge = (f, a, b) => { if (faces[f]) faces[f].push(a, b); else faces[f] = [a, b]; };
    const pairUp = (points, left, right) => {
        const order = (a, b) => a.at - b.at || a.v - b.v, starts = points.filter(p => p.start).sort(order), stops = points.filter(p => !p.start).sort(order);
        for (let i = 0; i < Math.min(starts.length, stops.length); i++) { addEdge(left, starts[i].v, stops[i].v); addEdge(right, stops[i].v, starts[i].v); }
    };
    const oldEdges = (h, v, k, cuts, base) => {
        for (let e = 0; e < h.start.length; e++) {
            const s = h.start[e], t = h.stop[e];
            if (s >= t) continue;
            const left = base + ((e / 3) | 0), right = base + ((h.pair[e] / 3) | 0), list = cuts.get(e);
            if (list) {
                const dir = [v[t * 3] - v[s * 3], v[t * 3 + 1] - v[s * 3 + 1], v[t * 3 + 2] - v[s * 3 + 2]];
                const add = (vert, inc, start) => { for (let i = 0; i < Math.abs(inc); i++) list.push({ v: k.map[vert] + i, start, at: 0 }); };
                add(s, k.inc[s], k.inc[s] > 0);
                add(t, k.inc[t], k.inc[t] < 0);
                for (const p of list) p.at = pos[p.v * 3] * dir[0] + pos[p.v * 3 + 1] * dir[1] + pos[p.v * 3 + 2] * dir[2];
                pairUp(list, left, right);
            } else {
                const inc = k.inc[s];
                for (let i = 0; i < Math.abs(inc); i++) {
                    const a = (inc < 0 ? k.map[t] : k.map[s]) + i, b = (inc < 0 ? k.map[s] : k.map[t]) + i;
                    addEdge(left, a, b); addEdge(right, b, a);
                }
            }
        }
    };
    oldEdges(hp, vp, kp, cutP, 0);
    oldEdges(hq, vq, kq, cutQ, np);
    for (const [key, list] of fresh) {
        const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
        for (const p of list) for (let a = 0; a < 3; a++) { const c = pos[p.v * 3 + a]; lo[a] = Math.min(lo[a], c); hi[a] = Math.max(hi[a], c); }
        const s = sub(hi, lo), axis = s[0] > s[1] && s[0] > s[2] ? 0 : s[1] > s[2] ? 1 : 2;
        for (const p of list) p.at = pos[p.v * 3 + axis];
        pairUp(list, Math.floor(key / nq), np + key % nq);
    }
    // Every face now has a balanced set of edges: join them into loops and fill them in.
    const tri = [], src = [], px = [], py = [];
    for (let f = 0; f < faces.length; f++) {
        const edges = faces[f];
        if (!edges) continue;
        const fromP = f < np, m = fromP ? P : Q, g = (fromP ? f : f - np) * 3, colour = m.src ? m.src[g / 3] : 0, before = tri.length;
        if (edges.length === 6 && edges[1] === edges[2] && edges[3] === edges[4] && edges[5] === edges[0]) tri.push(edges[0], edges[2], edges[4]);
        else {
            const next = new Map(), loops = [];
            for (let i = 0; i < edges.length; i += 2) bucket(next, edges[i]).push(edges[i + 1]);
            for (const [first, list] of next) while (list.length) {
                const loop = [];
                let v = first;
                do { loop.push(v); const out = next.get(v); if (!out || !out.length) break; v = out.pop(); } while (v !== first);
                loops.push(loop);
            }
            const A = at(m.pos, m.tri[g]), B = at(m.pos, m.tri[g + 1]), C = at(m.pos, m.tri[g + 2]), nrm = cross(sub(B, A), sub(C, A));
            let axis = 2;
            if (Math.abs(nrm[0]) > Math.abs(nrm[1]) && Math.abs(nrm[0]) > Math.abs(nrm[2])) axis = 0; else if (Math.abs(nrm[1]) > Math.abs(nrm[2])) axis = 1;
            const flip = (nrm[axis] < 0) !== (!fromP && op === SUBTRACT), u = (axis + 1) % 3, v = (axis + 2) % 3;
            for (const loop of loops) for (const i of loop) { px[i] = pos[i * 3 + u]; py[i] = pos[i * 3 + v]; if (flip) { const s = px[i]; px[i] = py[i]; py[i] = s; } }
            triangulateLoops(loops, px, py, tri);
        }
        for (let i = before; i < tri.length; i += 3) src.push(colour);
    }
    return tidy({ pos, tri, src });
}
const WELD = 1e-4;
function tidy(mesh) {
    let m = cancelOpposites(weld(mesh, WELD));
    m = flipSlivers({ pos: m.pos, tri: Array.from(m.tri), src: m.src }, WELD / 4);
    return compact(cancelOpposites(m));
}
// Coordinates on a fine binary grid make faces that should be flush exactly flush.
function snapMesh(mesh) {
    const pos = new Float64Array(mesh.pos.length);
    for (let i = 0; i < pos.length; i++) pos[i] = Math.round(mesh.pos[i] * 131072) / 131072;
    return { pos, tri: mesh.tri, src: mesh.src };
}
// Joins many solids, smallest first, so large meshes are visited as rarely as possible.
function unionAll(meshes) {
    const list = meshes.filter(m => m.tri.length);
    while (list.length > 1) {
        list.sort((a, b) => b.tri.length - a.tri.length);
        const a = list.pop(), b = list.pop();
        list.push(csgPair(b, a, UNION));
    }
    return list[0] || { pos: [], tri: [], src: [] };
}

/* ------------------------------------------------- drawing data */
// Per-corner normals: faces meeting at less than ~32 degrees look round, sharper edges stay crisp.
function cornerData(mesh) {
    const p = mesh.pos, t = mesh.tri, nt = t.length / 3, nv = p.length / 3, fn = new Float32Array(nt * 3), area = new Float32Array(nt), start = new Uint32Array(nv + 1), limit = Math.cos(32 * RAD);
    for (let f = 0; f < nt; f++) {
        const a = t[f * 3] * 3, b = t[f * 3 + 1] * 3, c = t[f * 3 + 2] * 3;
        const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2], vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
        const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx, l = Math.hypot(x, y, z);
        area[f] = l;
        if (l > 1e-12) { fn[f * 3] = x / l; fn[f * 3 + 1] = y / l; fn[f * 3 + 2] = z / l; }
        start[t[f * 3] + 1]++; start[t[f * 3 + 1] + 1]++; start[t[f * 3 + 2] + 1]++;
    }
    for (let i = 0; i < nv; i++) start[i + 1] += start[i];
    const fill = start.slice(), at = new Uint32Array(nt * 3);
    for (let i = 0; i < t.length; i++) at[fill[t[i]]++] = (i / 3) | 0;
    const data = new Float32Array(nt * 18);
    for (let i = 0; i < t.length; i++) {
        const f = (i / 3) | 0, v = t[i], nx = fn[f * 3], ny = fn[f * 3 + 1], nz = fn[f * 3 + 2];
        let x = 0, y = 0, z = 0;
        for (let k = start[v]; k < start[v + 1]; k++) {
            const g = at[k];
            if (fn[g * 3] * nx + fn[g * 3 + 1] * ny + fn[g * 3 + 2] * nz < limit) continue;
            x += fn[g * 3] * area[g]; y += fn[g * 3 + 1] * area[g]; z += fn[g * 3 + 2] * area[g];
        }
        const l = Math.hypot(x, y, z) || 1, o = i * 6;
        data[o] = p[v * 3]; data[o + 1] = p[v * 3 + 1]; data[o + 2] = p[v * 3 + 2];
        data[o + 3] = x / l; data[o + 4] = y / l; data[o + 5] = z / l;
    }
    return { data, faceNormals: fn, faceAreas: area, count: nt * 3 };
}

/* ------------------------------------------------------------- strings */
const STRINGS = {
    design_width: 'Width', design_height: 'Height', design_depth: 'Depth', design_rotation: 'Rotation', design_color: 'Color', design_opacity: 'Opacity',
    design_position: 'Position', design_size: 'Size', design_shape: 'Shape', design_text: 'Text', design_background: 'Background', design_page: 'Page',
    design_group: 'Group', design_heart: 'Heart', design_star: 'Star', design_gear: 'Gear',
    design_x: 'X', design_y: 'Y', design_z: 'Z', design_above_plate: 'Above plate',
    design_box: 'Box', design_sphere: 'Sphere', design_cylinder: 'Cylinder', design_cone: 'Cone', design_torus: 'Torus', design_pyramid: 'Pyramid', design_wedge: 'Wedge',
    design_tube: 'Tube', design_capsule: 'Capsule', design_half_sphere: 'Half sphere', design_prism: 'Prism', design_stairs: 'Stairs', design_ring: 'Ring', design_plate: 'Plate',
    design_arrow: 'Arrow', design_cross: 'Cross', design_moon: 'Moon', design_bolt: 'Bolt', design_nut: 'Nut', design_spring: 'Spring', design_vase: 'Vase', design_model: '3D model',
    design_parts: 'Parts',
    design_radius: 'Corner radius', design_smoothness: 'Smoothness', design_sides: 'Sides', design_points: 'Points', design_inner: 'Inner size', design_teeth: 'Teeth',
    design_hole_size: 'Hole size', design_wall: 'Wall thickness', design_top_size: 'Top size', design_steps: 'Steps', design_shaft: 'Shaft size', design_head: 'Head height',
    design_pitch: 'Thread pitch', design_turns: 'Turns', design_waves: 'Waves', design_twist: 'Twist', design_font: 'Font', design_weight: 'Weight', design_light: 'Light', design_regular: 'Regular', design_bold: 'Bold', design_keep_proportions: 'Keep proportions', design_cut_colors: 'Color the cuts',
    design_plate_size: 'Build plate', design_custom: 'Custom', design_show_grid: 'Show grid',
    design_select: 'Select', design_rotate: 'Rotate', design_scale: 'Scale', design_pan: 'Pan',
    design_union: 'Combine', design_subtract: 'Subtract', design_intersect: 'Intersect', design_separate: 'Separate', design_drop_plate: 'Drop to plate', design_center_plate: 'Center on plate',
    design_move: 'Move', design_image_empty: 'No shape was found in this image. Try another style.', design_mirror_x: 'Mirror X', design_mirror_y: 'Mirror Y', design_mirror_z: 'Mirror Z', design_lay_flat: 'Lay flat', design_lock: 'Lock', design_unlock: 'Unlock', design_arrange: 'Arrange on plate',
    design_view_home: 'Home view', design_view_top: 'Top view', design_view_front: 'Front view', design_view_right: 'Right view', design_perspective: 'Perspective',
    design_check_ok: 'Ready to print', design_check_empty: 'There is nothing to print', design_check_outside: 'Outside the printable area', design_check_floating: 'Floating above the plate',
    design_check_below: 'Below the plate', design_check_thin: 'Thinner than 0.8 mm', design_check_open: 'The model has holes in its surface', design_check_missing: 'The model file is missing',
    design_import_type: 'Choose an OBJ or STL file', design_import_read: 'Could not read this 3D file', design_import_empty: 'This file has no 3D shapes', design_no_overlap: 'These objects do not overlap',
    design_tpl_name_tag: 'Name tag', design_tpl_key_tag: 'Key tag', design_tpl_phone_stand: 'Phone stand', design_tpl_pen_cup: 'Pen cup', design_tpl_trophy: 'Trophy', design_tpl_dice: 'Dice',
    design_tpl_planter: 'Planter', design_tpl_coaster: 'Coaster', design_tpl_bracket: 'Bracket', design_tpl_puzzle_cube: 'Puzzle cube', design_tpl_rocket: 'Rocket', design_tpl_snowman: 'Snowman',
    design_tpl_house: 'House', design_tpl_pawn: 'Chess pawn'
};

/* --------------------------------------------------------------- types */
const UI_FONT = "'Munetios UI v4 Font', sans-serif";
const FONTS = [
    { value: UI_FONT, label: 'Munetios UI v4 Font' }, { value: "'Google Sans Flex', sans-serif", label: 'Google Sans Flex' }, { value: 'Arial, sans-serif', label: 'Arial' }, { value: 'Verdana, sans-serif', label: 'Verdana' }, { value: 'Impact, sans-serif', label: 'Impact' },
    { value: 'Georgia, serif', label: 'Georgia' }, { value: "'Times New Roman', serif", label: 'Times New Roman' }, { value: "'Courier New', monospace", label: 'Courier New' }, { value: "'Comic Sans MS', cursive", label: 'Comic Sans MS' },
    { value: "'Lato', sans-serif", label: 'Lato' }, { value: "'Montserrat', sans-serif", label: 'Montserrat' }, { value: "'Oswald', sans-serif", label: 'Oswald' }, { value: "'Raleway', sans-serif", label: 'Raleway' },
    { value: "'Nunito', sans-serif", label: 'Nunito' }, { value: "'Merriweather', serif", label: 'Merriweather' }, { value: "'Playfair Display', serif", label: 'Playfair Display' }, { value: "'Lora', serif", label: 'Lora' },
    { value: "'DM Sans', sans-serif", label: 'DM Sans' }, { value: "'Work Sans', sans-serif", label: 'Work Sans' }, { value: "'Rubik', sans-serif", label: 'Rubik' }, { value: "'Noto Sans', sans-serif", label: 'Noto Sans' },
    { value: "'Bebas Neue', cursive", label: 'Bebas Neue' }, { value: "'Dancing Script', cursive", label: 'Dancing Script' }, { value: "'Roboto Mono', monospace", label: 'Roboto Mono' }
];
// Text without a weight is regular (400), so only other weights are stored.
const WEIGHTS = [300, 400, 500, 600, 700];
const weightOf = o => o.weight || 400;
function setWeight(o, value) { const w = Math.round(Number(value) / 100) * 100; if (w !== 400 && WEIGHTS.includes(w)) o.weight = w; else delete o.weight; }
// Shape fields: [labelKey, control, min, max, step, unit]. Lengths marked "mm" follow uniform scaling.
const FIELDS = {
    radius: ['design_radius', 'number', 0, 10000, 0.5, 'mm'], sides: ['design_sides', 'number', 3, 1000, 1], points: ['design_points', 'number', 3, 1000, 1], inner: ['design_inner', 'range', 5, 95, 1, '%'],
    teeth: ['design_teeth', 'number', 4, 1000, 1], hole: ['design_hole_size', 'number', 0, 10000, 0.5, 'mm'], wall: ['design_wall', 'number', 0, 10000, 0.2, 'mm'], top: ['design_top_size', 'range', 0, 200, 1, '%'],
    steps: ['design_steps', 'number', 1, 1000, 1], shaft: ['design_shaft', 'number', 0.2, 10000, 0.5, 'mm'], head: ['design_head', 'number', 0.2, 10000, 0.5, 'mm'], pitch: ['design_pitch', 'number', 0.3, 1000, 0.1, 'mm'],
    turns: ['design_turns', 'number', 0.5, 200, 0.5], waves: ['design_waves', 'number', 0, 60, 1], twist: ['design_twist', 'range', -360, 360, 5, '\u00b0'], segs: ['design_smoothness', 'range', 8, 256, 4]
};
const WHOLE = { sides: 1, points: 1, teeth: 1, steps: 1, waves: 1, segs: 1 };
const TYPES = {
    box: { icon: 'deployed_code', label: 'design_box', color: '#8f5cff', size: [20, 20, 20], fields: { radius: 0, segs: 48 }, uses: o => o.radius > 0 ? ['radius', 'segs'] : ['radius'] },
    sphere: { icon: 'circle', label: 'design_sphere', color: '#ff5c8a', size: [20, 20, 20], fields: { segs: 64 } },
    cylinder: { icon: 'database', label: 'design_cylinder', color: '#2f9bff', size: [20, 20, 20], fields: { segs: 64 } },
    cone: { icon: 'change_history', label: 'design_cone', color: '#ff9f2e', size: [20, 20, 24], fields: { top: 0, segs: 64 } },
    torus: { icon: 'donut_large', label: 'design_torus', color: '#16b8a6', size: [30, 30, 8], fields: { segs: 64 } },
    pyramid: { icon: 'details', label: 'design_pyramid', color: '#f2b705', size: [20, 20, 18], fields: {} },
    wedge: { icon: 'signal_cellular_4_bar', label: 'design_wedge', color: '#7a8cff', size: [20, 20, 15], fields: {} },
    tube: { icon: 'join', label: 'design_tube', color: '#22a7f0', size: [20, 20, 24], fields: { wall: 2.4, segs: 64 } },
    capsule: { icon: 'pill', label: 'design_capsule', color: '#ff6f61', size: [14, 14, 30], fields: { segs: 64 } },
    halfsphere: { icon: 'water_full', label: 'design_half_sphere', color: '#c04df9', size: [24, 24, 12], fields: { segs: 64 } },
    prism: { icon: 'hexagon', label: 'design_prism', color: '#3fae5a', size: [20, 20, 18], fields: { sides: 6 } },
    star: { icon: 'star', label: 'design_star', color: '#ffc233', size: [30, 30, 5], fields: { points: 5, inner: 45 } },
    heart: { icon: 'favorite', label: 'design_heart', color: '#f0386b', size: [28, 26, 6], fields: { segs: 64 } },
    stairs: { icon: 'stairs', label: 'design_stairs', color: '#b0805a', size: [20, 30, 20], fields: { steps: 5 } },
    ring: { icon: 'radio_button_unchecked', label: 'design_ring', color: '#e5a93c', size: [22, 22, 6], fields: { wall: 2.4, segs: 96 } },
    plate: { icon: 'rounded_corner', label: 'design_plate', color: '#5f7cff', size: [60, 40, 3], fields: { radius: 6, hole: 0, segs: 48 } },
    arrow: { icon: 'arrow_right_alt', label: 'design_arrow', color: '#00a88f', size: [34, 22, 5], fields: {} },
    cross: { icon: 'add', label: 'design_cross', color: '#e54848', size: [24, 24, 5], fields: { wall: 8 } },
    moon: { icon: 'bedtime', label: 'design_moon', color: '#f4c95d', size: [24, 28, 5], fields: { segs: 64 } },
    gear: { icon: 'settings', label: 'design_gear', color: '#8a94a6', size: [40, 40, 8], fields: { teeth: 16, hole: 8, segs: 48 } },
    bolt: { icon: 'hardware', label: 'design_bolt', color: '#9aa4b5', size: [18.5, 16, 34], fields: { shaft: 10, head: 7, pitch: 1.8 } },
    nut: { icon: 'build', label: 'design_nut', color: '#b2bac8', size: [18.5, 16, 8], fields: { hole: 10.5, pitch: 1.8 } },
    spring: { icon: 'cable', label: 'design_spring', color: '#6d7a90', size: [20, 20, 34], fields: { wall: 2.6, turns: 6, segs: 40 } },
    vase: { icon: 'local_florist', label: 'design_vase', color: '#4dbd8b', size: [50, 50, 70], fields: { wall: 2, waves: 8, twist: 60, top: 100, segs: 96 } },
    text: { icon: 'title', label: 'design_text', color: '#8f5cff' },
    extrude: { icon: 'category', label: 'design_shape', color: '#8f5cff' },
    mesh: { icon: 'package', label: 'design_model', color: '#9aa4b5' },
    bool: { icon: 'join_full', label: 'design_shape', color: '#8f5cff' },
    group: { icon: 'select_all', label: 'design_group', color: '#8f5cff' }
};
const hasType = t => typeof t === 'string' && Object.prototype.hasOwnProperty.call(TYPES, t);
const INSERTS = [
    ...['box', 'sphere', 'cylinder', 'cone', 'torus', 'pyramid', 'wedge', 'capsule', 'halfsphere', 'prism', 'star', 'heart', 'moon', 'arrow', 'cross', 'stairs'].map(id => ({ id, icon: TYPES[id].icon, labelKey: TYPES[id].label, group: 'design_shape' })),
    ...['plate', 'tube', 'ring', 'gear', 'bolt', 'nut', 'spring', 'vase'].map(id => ({ id, icon: TYPES[id].icon, labelKey: TYPES[id].label, group: 'design_parts' })),
    { id: 'text', icon: 'title', labelKey: 'design_text', group: 'design_text' }
];

function hashText(text) {
    let a = 0xdeadbeef, b = 0x41c6ce57;
    for (let i = 0; i < text.length; i++) { const c = text.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
    a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
    b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
    return (b >>> 0).toString(36) + (a >>> 0).toString(36) + text.length.toString(36);
}
function uid() {
    const c = typeof crypto === 'object' && crypto && crypto.getRandomValues ? crypto : null;
    if (!c) return 'o' + Math.random().toString(36).slice(2, 12) + Math.random().toString(36).slice(2, 6);
    return 'o' + Array.from(c.getRandomValues(new Uint8Array(12)), v => (v % 36).toString(36)).join('');
}
const clone = v => v === undefined ? undefined : JSON.parse(JSON.stringify(v));
const lookup = assets => typeof assets === 'function' ? assets : id => assets && Object.prototype.hasOwnProperty.call(assets, id) ? assets[id] : assets instanceof Map ? assets.get(id) : undefined;

/* ---------------------------------------------------- text to outlines */
const fontStates = new Map(), fontListeners = new Set();
function fontReady(font, weight = 400) {
    if (typeof document === 'undefined' || !document.fonts || !document.fonts.check) return true;
    const id = weight + ' ' + font, state = fontStates.get(id);
    if (state) return state === true;
    const spec = weight + ' 100px ' + font;
    let ok = true;
    try { ok = document.fonts.check(spec, 'Ag'); } catch { /* an unusable font name draws with the fallback */ }
    if (ok) { fontStates.set(id, true); return true; }
    const done = () => { fontStates.set(id, true); for (const f of fontListeners) f(); };
    fontStates.set(id, Promise.race([document.fonts.load(spec, 'Ag'), new Promise(r => setTimeout(r, 8000))]).then(done, done));
    return false;
}
async function loadFonts(objects) {
    const wait = [];
    const visit = list => { for (const o of list) { if (o.type === 'text' && !fontReady(o.font, weightOf(o))) wait.push(fontStates.get(weightOf(o) + ' ' + o.font)); if (o.children) visit(o.children); } };
    visit(objects);
    await Promise.all(wait);
}
// Closed outlines around alpha > 50%, with sub-pixel accuracy.
function marchingSquares(alpha, W, H) {
    const next = new Int32Array(W * H * 2).fill(-1), T = 127.5, contours = [];
    const v = (x, y) => alpha[y * W + x];
    for (let y = 0; y < H - 1; y++) for (let x = 0; x < W - 1; x++) {
        const a = v(x, y), b = v(x + 1, y), c = v(x + 1, y + 1), d = v(x, y + 1), code = (a > T ? 1 : 0) | (b > T ? 2 : 0) | (c > T ? 4 : 0) | (d > T ? 8 : 0);
        if (!code || code === 15) continue;
        const o = (y * W + x) * 2, edges = [o, o + 3, o + W * 2, o + 1], corner = [a, b, c, d], starts = [], stops = [];
        for (let i = 0; i < 4; i++) { const p = corner[i] > T, q = corner[(i + 1) % 4] > T; if (p && !q) starts.push(i); else if (!p && q) stops.push(i); }
        if (starts.length === 1) next[edges[starts[0]]] = edges[stops[0]];
        else {
            const joined = (a + b + c + d) / 4 > T;
            for (const s of starts) next[edges[s]] = edges[(s + (joined ? 1 : 3)) % 4];
        }
    }
    for (let i = 0; i < next.length; i++) {
        if (next[i] < 0) continue;
        const pts = [];
        let e = i;
        while (next[e] >= 0) {
            const x = (e >> 1) % W, y = Math.floor((e >> 1) / W), down = e & 1, p = v(x, y), q = down ? v(x, y + 1) : v(x + 1, y), k = (T - p) / (q - p);
            pts.push(down ? [x, y + k] : [x + k, y]);
            const n = next[e]; next[e] = -1; e = n;
        }
        if (pts.length > 3) contours.push(pts);
    }
    return contours;
}
function simplifyLoop(pts, tol) {
    const n = pts.length;
    if (n < 5) return pts;
    let far = 0, best = -1;
    for (let i = 1; i < n; i++) { const q = (pts[i][0] - pts[0][0]) ** 2 + (pts[i][1] - pts[0][1]) ** 2; if (q > best) { best = q; far = i; } }
    const keep = new Uint8Array(n + 1), stack = [[0, far], [far, n]];
    keep[0] = keep[far] = 1;
    while (stack.length) {
        const [a, b] = stack.pop(), A = pts[a], B = pts[b % n], dx = B[0] - A[0], dy = B[1] - A[1], l = Math.hypot(dx, dy) || 1;
        let worst = tol, at = -1;
        for (let i = a + 1; i < b; i++) { const q = Math.abs((pts[i][0] - A[0]) * dy - (pts[i][1] - A[1]) * dx) / l; if (q > worst) { worst = q; at = i; } }
        if (at > 0) { keep[at] = 1; stack.push([a, at], [at, b]); }
    }
    return pts.filter((p, i) => keep[i]);
}
// Outlines of text in units where the font size is 100, y up, centered on the origin.
function textContours(text, font, weight = 400) {
    const lines = text.replace(/\r\n?/g, '\n').replace(/\t/g, '    ').split('\n'), out = [];
    if (!text.trim()) return out;
    if (typeof document === 'undefined') {
        lines.forEach((line, row) => [...line].forEach((ch, i) => { if (ch.trim()) { const x = (i - line.length / 2) * 60, y = -row * 120; out.push([[x + 5, y], [x + 55, y], [x + 55, y + 70], [x + 5, y + 70]]); } }));
        return out;
    }
    const canvas = document.createElement('canvas');
    let g = canvas.getContext('2d', { willReadFrequently: true }), px = 240;
    const setup = () => { g.font = weight + ' ' + px + 'px ' + font; g.textBaseline = 'alphabetic'; g.textAlign = 'left'; };
    const measure = () => { setup(); return Math.max(1, ...lines.map(l => { const m = g.measureText(l); return m.width + Math.max(0, m.actualBoundingBoxLeft) + Math.max(0, m.actualBoundingBoxRight - m.width); })); };
    let width = measure();
    const need = Math.max(width / 8000, (lines.length * 1.25 + 1) * px / 8000);
    if (need > 1) { px = Math.max(1, px / need); width = measure(); }
    const pad = Math.ceil(px * 0.5), step = px * 1.25;
    canvas.width = Math.ceil(width + pad * 2); canvas.height = Math.ceil(step * lines.length + pad * 2);
    g = canvas.getContext('2d', { willReadFrequently: true });
    setup();
    lines.forEach((l, i) => { g.textAlign = 'center'; g.fillText(l, canvas.width / 2, pad + px * 0.95 + i * step); });
    const image = g.getImageData(0, 0, canvas.width, canvas.height), W = image.width, H = image.height, alpha = new Uint8Array(W * H);
    for (let i = 0; i < alpha.length; i++) alpha[i] = image.data[i * 4 + 3];
    for (let x = 0; x < W; x++) alpha[x] = alpha[(H - 1) * W + x] = 0;
    for (let y = 0; y < H; y++) alpha[y * W] = alpha[y * W + W - 1] = 0;
    canvas.width = canvas.height = 0;
    const k = 100 / px;
    for (const c of marchingSquares(alpha, W, H)) {
        const pts = simplifyLoop(c, 0.28).map(([x, y]) => [(x - W / 2) * k, (H / 2 - y) * k]);
        if (pts.length > 2) out.push(pts);
    }
    return out;
}

/* ------------------------------------------------------------- shapes */
const shapeCache = new Map(), contourHashes = new WeakMap(), assetHashes = new Map(), assetMeshes = new Map();
let cachedTriangles = 0;
const CACHE_TRIANGLES = 3e6;

function assetKey(id, get) {
    const text = get(id);
    if (typeof text !== 'string') return null;
    let known = assetHashes.get(id);
    if (!known || known.text !== text) { if (assetHashes.size > 200) assetHashes.clear(); known = { text, hash: hashText(text) }; assetHashes.set(id, known); }
    return known.hash;
}
function shapeKey(o, get) {
    switch (o.type) {
    case 'text': return 't|' + (fontReady(o.font, weightOf(o)) ? 1 : 0) + '|' + weightOf(o) + '|' + o.font + '|' + o.text;
    case 'extrude': { let h = contourHashes.get(o.contours); if (!h) { h = hashText(JSON.stringify(o.contours)); contourHashes.set(o.contours, h); } return 'e|' + h; }
    case 'mesh': { const h = assetKey(o.asset, get); return h ? 'm|' + h : 'missing|' + [o.w, o.d, o.h].join(); }
    case 'bool': return 'b|' + o.op + '|' + hashText(o.children.map(c => placedKey(c, get)).join(';'));
    case 'group': return 'g|' + hashText(o.children.map(c => placedKey(c, get)).join(';'));
    default: { let k = o.type + '|' + o.w + '|' + o.d + '|' + o.h; for (const f in TYPES[o.type].fields) k += '|' + o[f]; return k; }
    }
}
const placedKey = (o, get) => shapeKey(o, get) + '@' + [o.x, o.y, o.z, o.w, o.d, o.h, o.size, o.rx, o.ry, o.rz, o.fx ? 1 : 0, o.fy ? 1 : 0, o.fz ? 1 : 0].join();

function shapeOf(o, get) {
    const key = shapeKey(o, get), hit = shapeCache.get(key);
    if (hit) { shapeCache.delete(key); shapeCache.set(key, hit); return hit; }
    let mesh = null, missing = false;
    if (o.type === 'text') { const c = textContours(o.text, o.font, weightOf(o)); mesh = c.length ? extrude(c, -0.5, 0.5) : { pos: [], tri: [] }; }
    else if (o.type === 'extrude') mesh = extrude(o.contours, -0.5, 0.5);
    else if (o.type === 'mesh') {
        const text = get(o.asset);
        mesh = typeof text === 'string' ? decodeMesh(text) : null;
        if (!mesh) { missing = true; mesh = GENERATORS.box({ w: o.w || 20, d: o.d || 20, h: o.h || 20 }); }
    } else if (o.type === 'bool') mesh = evaluateBool(o, get);
    else if (o.type !== 'group') mesh = fitMesh(GENERATORS[o.type](o), o.w, o.d, o.h);
    const bounds = mesh ? boundsOfPositions(mesh.pos) : { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
    if (!mesh) for (const p of flatten(o.children, get, true)) boundsOfPositions(p.shape.mesh.pos, p.aff, bounds);
    const shape = { key, mesh, missing, bounds, size: sizeOfBounds(bounds), center: centerOfBounds(bounds), triangles: mesh ? mesh.tri.length / 3 : 0 };
    shapeCache.set(key, shape);
    cachedTriangles += shape.triangles;
    for (const [k, s] of shapeCache) { if (cachedTriangles <= CACHE_TRIANGLES || s === shape) break; shapeCache.delete(k); cachedTriangles -= s.triangles; }
    return shape;
}
const treeOf = shape => shape.tree || (shape.tree = buildTree(triangleBoxes(shape.mesh)));
const drawDataOf = shape => shape.draw || (shape.draw = cornerData(shape.mesh));

// The colors a shape's triangles point into.
function paletteOf(o) {
    if (o.type === 'group') return o.children.flatMap(paletteOf);
    if (o.type !== 'bool') return [o.color];
    const all = o.children.map(paletteOf);
    if (o.op === 'subtract' && !o.cutColor) for (let i = 1; i < all.length; i++) all[i] = all[i].map(() => all[0][0]);
    return all.flat();
}
function evaluateBool(o, get) {
    let offset = 0;
    const operands = o.children.map(child => {
        const meshes = flatten([child], get, true).map(p => {
            const m = snapMesh(transformMesh(p.shape.mesh, p.aff)), n = m.tri.length / 3, src = new Uint32Array(n);
            for (let i = 0; i < n; i++) src[i] = (m.src ? m.src[i] : 0) + offset;
            offset += p.palette.length;
            return { pos: m.pos, tri: m.tri, src };
        });
        return meshes;
    });
    try {
        if (o.op === 'union') return unionAll(operands.flat());
        let result = unionAll(operands[0]);
        if (o.op === 'subtract') { const cut = unionAll(operands.slice(1).flat()); return cut.tri.length ? csgPair(result, cut, SUBTRACT) : result; }
        for (const m of operands.slice(1)) result = csgPair(result, unionAll(m), INTERSECT);
        return result;
    } catch {
        return concatMeshes(operands[0]);
    }
}
// Where an object's own geometry goes in its parent's space.
function scaleOf(o, shape) {
    const one = (want, have) => want === undefined || !(have > 1e-9) ? 1 : want / have;
    if (o.w === undefined) { const k = o.type === 'text' ? (o.size || 20) / 100 : 1; return [k, k, one(o.h, shape.size[2])]; }
    return [one(o.w, shape.size[0]), one(o.d, shape.size[1]), one(o.h, shape.size[2])];
}
const flipOf = o => diag3(o.fx ? -1 : 1, o.fy ? -1 : 1, o.fz ? -1 : 1);
const rotationOf = o => eulerToMat(o.rx, o.ry, o.rz);
function affineOf(o, shape) {
    const s = scaleOf(o, shape), rf = mul3(rotationOf(o), flipOf(o)), m = mul3(rf, diag3(s[0], s[1], s[2]));
    if (o.w === undefined && o.type !== 'text') return { m, t: [o.x, o.y, o.z] };
    const c = apply3(m, shape.center);
    return { m, t: [o.x - c[0], o.y - c[1], o.z - c[2]] };
}
// Every visible solid inside a list of objects, with its transform, opacity, and colors.
function flatten(objects, get, all, parent = IDENTITY, opacity = 1, out = [], root) {
    for (const o of objects) {
        if (o.hidden && !all) continue;
        const shape = shapeOf(o, get), aff = mulA(parent, affineOf(o, shape)), alpha = opacity * (o.opacity === undefined ? 1 : o.opacity);
        if (o.type === 'group') flatten(o.children, get, all, aff, alpha, out, root || o);
        else out.push({ object: o, root: root || o, shape, aff, opacity: alpha, palette: paletteOf(o) });
    }
    return out;
}
// Measures objects that were given only by their content. Returns false while a font is still loading.
function resolve(o, get) {
    let done = true;
    if (o.children) for (const c of o.children) done = resolve(c, get) && done;
    if (o.w !== undefined && o.d !== undefined && o.h !== undefined) return done;
    if (!done || (o.type === 'text' && !fontReady(o.font, weightOf(o)))) return false;
    delete o.w; delete o.d;
    const shape = shapeOf(o, get), s = scaleOf(o, shape);
    if (o.type !== 'text') {
        const c = apply3(mul3(rotationOf(o), flipOf(o)), [shape.center[0] * s[0], shape.center[1] * s[1], shape.center[2] * s[2]]);
        o.x = round(o.x + c[0], 1e6); o.y = round(o.y + c[1], 1e6); o.z = round(o.z + c[2], 1e6);
    }
    const size = shape.size.map((v, i) => Math.max(round(v * s[i], 1e6), 0.01));
    o.w = size[0]; o.d = size[1]; o.h = size[2];
    delete o.size;
    return true;
}
const boundsCache = new WeakMap();
function worldBounds(o, get) {
    const key = placedKey(o, get), hit = boundsCache.get(o);
    if (hit && hit.key === key) return hit.bounds;
    const b = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
    for (const p of flatten([o], get, true)) boundsOfPositions(p.shape.mesh.pos, p.aff, b);
    if (emptyBounds(b)) { const w = (o.w || 1) / 2, d = (o.d || 1) / 2, h = (o.h || 1) / 2; b.min = [o.x - w, o.y - d, o.z - h]; b.max = [o.x + w, o.y + d, o.z + h]; }
    boundsCache.set(o, { key, bounds: b });
    return b;
}
function boundsOfAll(objects, get) {
    const b = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
    for (const o of objects) { const q = worldBounds(o, get); for (let a = 0; a < 3; a++) { b.min[a] = Math.min(b.min[a], q.min[a]); b.max[a] = Math.max(b.max[a], q.max[a]); } }
    return b;
}

/* ---------------------------------------------------- imported meshes */
// Asset text: "omni-mesh:1:<vertices>:<triangles>:<base64 of Float32 positions, then Uint32 indices>" (little endian).
function bytesToBase64(bytes) {
    let s = '';
    for (let i = 0; i < bytes.length; i += 32766) s += btoa(String.fromCharCode.apply(null, bytes.subarray(i, i + 32766)));
    return s;
}
function encodeMesh(mesh) {
    const nv = mesh.pos.length / 3, nt = mesh.tri.length / 3, bytes = new Uint8Array(nv * 12 + nt * 12), view = new DataView(bytes.buffer);
    for (let i = 0; i < nv * 3; i++) view.setFloat32(i * 4, mesh.pos[i], true);
    for (let i = 0; i < nt * 3; i++) view.setUint32(nv * 12 + i * 4, mesh.tri[i], true);
    return 'omni-mesh:1:' + nv + ':' + nt + ':' + bytesToBase64(bytes);
}
function decodeMesh(text) {
    const hash = hashText(text);
    if (assetMeshes.has(hash)) return assetMeshes.get(hash);
    let mesh = null;
    try {
        const head = /^omni-mesh:1:(\d{1,9}):(\d{1,9}):/.exec(text.slice(0, 60));
        if (head) {
            const nv = +head[1], nt = +head[2], raw = atob(text.slice(head[0].length));
            if (raw.length === (nv + nt) * 12 && nt > 0) {
                const bytes = new Uint8Array(raw.length);
                for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
                const view = new DataView(bytes.buffer), pos = new Float64Array(nv * 3), tri = new Uint32Array(nt * 3);
                let ok = true;
                for (let i = 0; i < pos.length; i++) { pos[i] = view.getFloat32(i * 4, true); if (!(Math.abs(pos[i]) <= 1e7)) ok = false; }
                for (let i = 0; i < tri.length; i++) { tri[i] = view.getUint32(nv * 12 + i * 4, true); if (tri[i] >= nv) ok = false; }
                if (ok) mesh = { pos, tri };
            }
        }
    } catch { mesh = null; }
    if (assetMeshes.size > 16) assetMeshes.delete(assetMeshes.keys().next().value);
    assetMeshes.set(hash, mesh);
    return mesh;
}
function importError(key) { const e = new Error(STRINGS[key]); e.key = key; return e; }
function parseSTL(buffer) {
    const bytes = new Uint8Array(buffer);
    const binary = () => {
        const view = new DataView(buffer), n = view.getUint32(80, true), pos = [], tri = [];
        for (let i = 0; i < n; i++) for (let k = 0; k < 9; k++) pos.push(view.getFloat32(84 + i * 50 + 12 + k * 4, true));
        for (let i = 0; i < n * 3; i++) tri.push(i);
        return { pos, tri };
    };
    if (bytes.length >= 84) {
        const n = new DataView(buffer).getUint32(80, true);
        if (84 + n * 50 === bytes.length) return binary();
    }
    const start = new TextDecoder().decode(bytes.subarray(0, 1024));
    if (/^\s*solid\b/i.test(start) && !start.includes('\0')) {
        const text = new TextDecoder().decode(bytes), pos = [], tri = [], re = /\bvertex\s+(\S+)\s+(\S+)\s+(\S+)/gi;
        for (let m; (m = re.exec(text));) pos.push(Number(m[1]), Number(m[2]), Number(m[3]));
        if (pos.length % 9) throw importError('design_import_read');
        for (let i = 0; i < pos.length / 3; i++) tri.push(i);
        return { pos, tri };
    }
    // Some programs add bytes after the triangles.
    if (bytes.length >= 134) { const n = new DataView(buffer).getUint32(80, true); if (n > 0 && 84 + n * 50 < bytes.length) return binary(); }
    throw importError('design_import_read');
}
function parseOBJ(text) {
    const pos = [], tri = [];
    for (const raw of text.replace(/\\\r?\n/g, ' ').split(/\r\n?|\n/)) {
        const line = raw.split('#')[0].trim();
        if (line[0] === 'v' && (line[1] === ' ' || line[1] === '\t')) {
            const p = line.split(/\s+/);
            pos.push(Number(p[1]), Number(p[2]), Number(p[3]));
        } else if (line[0] === 'f' && (line[1] === ' ' || line[1] === '\t')) {
            const count = pos.length / 3, face = line.split(/\s+/).slice(1).map(token => {
                const m = /^(-?\d+)(\/-?\d*)*$/.exec(token), i = m ? Number(m[1]) : 0, v = i < 0 ? count + i : i - 1;
                if (!i || v < 0) throw importError('design_import_read');
                return v;
            });
            if (face.length < 3) throw importError('design_import_read');
            if (face.length === 3) { tri.push(face[0], face[1], face[2]); continue; }
            // Newell's normal picks the plane, then the ear clipper handles concave faces.
            if (face.some(v => v >= count)) throw importError('design_import_read');
            const n = [0, 0, 0];
            for (let i = 0; i < face.length; i++) { const a = face[i] * 3, b = face[(i + 1) % face.length] * 3; n[0] += (pos[a + 1] - pos[b + 1]) * (pos[a + 2] + pos[b + 2]); n[1] += (pos[a + 2] - pos[b + 2]) * (pos[a] + pos[b]); n[2] += (pos[a] - pos[b]) * (pos[a + 1] + pos[b + 1]); }
            const axis = Math.abs(n[0]) > Math.abs(n[1]) && Math.abs(n[0]) > Math.abs(n[2]) ? 0 : Math.abs(n[1]) > Math.abs(n[2]) ? 1 : 2;
            let u = (axis + 1) % 3, v = (axis + 2) % 3;
            if (n[axis] < 0) { const s = u; u = v; v = s; }
            const out = [];
            triangulateLoops([face.map((q, i) => i)], face.map(q => pos[q * 3 + u]), face.map(q => pos[q * 3 + v]), out);
            for (const i of out) tri.push(face[i]);
        }
    }
    for (const i of tri) if (i * 3 >= pos.length) throw importError('design_import_read');
    return { pos, tri };
}
function importModel(fileName, buffer) {
    const kind = (/\.([a-z0-9]+)$/i.exec(String(fileName || '')) || [])[1];
    if (ArrayBuffer.isView(buffer)) buffer = buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
    let mesh;
    try {
        if (/^obj$/i.test(kind || '')) mesh = parseOBJ(new TextDecoder().decode(new Uint8Array(buffer)));
        else if (/^stl$/i.test(kind || '')) mesh = parseSTL(buffer);
        else throw importError('design_import_type');
    } catch (e) { throw e && e.key ? e : importError('design_import_read'); }
    if (!mesh.tri.length) throw importError('design_import_empty');
    for (const v of mesh.pos) if (!Number.isFinite(v) || Math.abs(v) > 1e6) throw importError('design_import_read');
    const extent = Math.max(...sizeOfBounds(boundsOfPositions(mesh.pos)));
    mesh = compact(weld(mesh, Math.max(extent * 1e-7, 1e-9)));
    if (!mesh.tri.length) throw importError('design_import_empty');
    const b = boundsOfPositions(mesh.pos), c = centerOfBounds(b), size = sizeOfBounds(b);
    for (let i = 0; i < mesh.pos.length; i++) mesh.pos[i] = Math.fround(mesh.pos[i] - c[i % 3]);
    if (volumeOf(mesh) < 0) mesh.tri = flipTriangles(mesh.tri);
    return { assetString: encodeMesh(mesh), size: { w: Math.max(round(size[0]), 0.01), d: Math.max(round(size[1]), 0.01), h: Math.max(round(size[2]), 0.01) }, triangles: mesh.tri.length / 3 };
}

/* -------------------------------------------------------------- pages */
const PLATES = [[220, 220, 250], [256, 256, 256], [180, 180, 180], [300, 300, 400]];
const isObject = v => !!v && typeof v === 'object' && !Array.isArray(v);
const num = (v, fallback, min, max) => typeof v === 'number' && Number.isFinite(v) ? clamp(v, min, max) + 0 : fallback; // + 0 turns -0 into 0
function hexColor(v, fallback) {
    if (typeof v !== 'string') return fallback;
    const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(v.trim());
    if (!m) return fallback;
    const h = m[1].toLowerCase();
    return '#' + (h.length === 3 ? h.replace(/./g, '$&$&') : h);
}
const validId = v => typeof v === 'string' && /^[\w-]{1,80}$/.test(v) && v !== '__proto__';
const safeName = v => typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ') : undefined;
const safeFont = v => typeof v === 'string' && v.trim() && !/[^\p{L}\p{N} ,'"._-]/u.test(v) && (v.match(/'/g) || []).length % 2 === 0 && (v.match(/"/g) || []).length % 2 === 0 ? v.trim() : UI_FONT;
const NEST_LIMIT = 48; // deep enough for any real design; keeps damaged files from exhausting the call stack

function normalizeObject(raw, ids, depth) {
    if (!isObject(raw) || !hasType(raw.type) || depth > NEST_LIMIT) return null;
    const type = TYPES[raw.type], o = { id: '', type: raw.type };
    let id = validId(raw.id) && !ids.has(raw.id) ? raw.id : uid();
    while (ids.has(id)) id = uid();
    ids.add(id); o.id = id;
    const name = safeName(raw.name);
    if (name) o.name = name;
    if (raw.locked === true) o.locked = true;
    if (raw.hidden === true) o.hidden = true;
    o.x = num(raw.x, 0, -1e5, 1e5); o.y = num(raw.y, 0, -1e5, 1e5); o.z = num(raw.z, 0, -1e5, 1e5);
    const sized = ['w', 'd', 'h'].map(k => num(raw[k], undefined, 0.01, 1e5));
    if (type.size) [o.w, o.d, o.h] = sized.map((v, i) => v === undefined ? type.size[i] : v);
    else {
        if (sized[2] === undefined && (o.type === 'text' || o.type === 'extrude')) sized[2] = num(raw.height, 3, 0.01, 1e5);
        if (sized.every(v => v !== undefined)) [o.w, o.d, o.h] = sized;
        else if (sized[2] !== undefined && !raw.children) o.h = sized[2];
    }
    for (const k of ['rx', 'ry', 'rz']) { const v = num(raw[k], 0, -1e6, 1e6); o[k] = Math.abs(v) > 360 ? v % 360 : v; }
    for (const k of ['fx', 'fy', 'fz']) if (raw[k] === true) o[k] = true;
    o.color = hexColor(raw.color, type.color);
    const opacity = num(raw.opacity, 1, 0.05, 1);
    if (opacity !== 1) o.opacity = opacity;
    for (const f in type.fields || {}) { const v = num(raw[f], type.fields[f], FIELDS[f][2], FIELDS[f][3]); o[f] = WHOLE[f] ? Math.round(v) : v; }
    if (o.type === 'text') {
        o.text = typeof raw.text === 'string' ? raw.text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '') : '';
        o.font = safeFont(raw.font);
        setWeight(o, raw.weight);
        if (o.w === undefined) o.size = num(raw.size, 20, 0.1, 1e4);
    } else if (o.type === 'extrude') {
        if (!Array.isArray(raw.contours)) return null;
        o.contours = raw.contours.filter(Array.isArray).map(c => c.filter(p => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]) && Math.abs(p[0]) < 1e6 && Math.abs(p[1]) < 1e6).map(p => [p[0], p[1]])).filter(c => c.length > 2);
        if (!nestContours(o.contours).loops.length) return null;
    } else if (o.type === 'mesh') {
        if (typeof raw.asset !== 'string' || !raw.asset) return null;
        o.asset = raw.asset;
    } else if (o.type === 'bool' || o.type === 'group') {
        if (!Array.isArray(raw.children)) return null;
        o.children = raw.children.map(c => normalizeObject(c, ids, depth + 1)).filter(Boolean);
        if (!o.children.length) return null;
        if (o.type === 'bool') { o.op = ['union', 'subtract', 'intersect'].includes(raw.op) ? raw.op : 'union'; if (raw.cutColor === true) o.cutColor = true; }
    }
    return o;
}
function normalizeCamera(raw) {
    if (!isObject(raw)) return undefined;
    const c = { yaw: num(raw.yaw, HOME.yaw, -1e6, 1e6) % 360, pitch: num(raw.pitch, HOME.pitch, -90, 90), dist: num(raw.dist, 400, 1, 1e5), x: num(raw.x, 0, -1e5, 1e5), y: num(raw.y, 0, -1e5, 1e5), z: num(raw.z, 0, -1e5, 1e5) };
    if (raw.ortho === true) c.ortho = true;
    return c;
}
function normalizePage(raw) {
    const p = isObject(raw) ? raw : {}, plate = isObject(p.plate) ? p.plate : {}, ids = new Set();
    const page = {
        id: validId(p.id) ? p.id : uid(), name: safeName(p.name) || '', kind: '3d',
        plate: { w: num(plate.w, 220, 10, 5000), d: num(plate.d, 220, 10, 5000), h: num(plate.h, 250, 10, 5000) },
        background: hexColor(p.background, 'auto'), objects: []
    };
    if (p.grid === false) page.grid = false;
    if (Array.isArray(p.objects)) for (const o of p.objects) { const n = normalizeObject(o, ids, 0); if (n) page.objects.push(n); }
    const camera = normalizeCamera(p.camera);
    if (camera) page.camera = camera;
    return page;
}
const createPage = opts => normalizePage({ ...(isObject(opts) ? opts : {}) });

/* ------------------------------------------------- measuring and checks */
const visibleObjects = (page, ids) => { const set = ids && ids.length ? new Set(ids) : null; return (page.objects || []).filter(o => !o.hidden && (!set || set.has(o.id))); };
function stats(page, assets) {
    const get = lookup(assets), parts = flatten(visibleObjects(page), get), all = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
    let triangles = 0;
    for (const p of parts) { triangles += p.shape.triangles; boundsOfPositions(p.shape.mesh.pos, p.aff, all); }
    const s = sizeOfBounds(all);
    return { triangles, volume: solidVolume(parts) / 1000, size: { w: round(s[0], 100), d: round(s[1], 100), h: round(s[2], 100) } };
}
const volumeCache = new Map();
// Overlapping solids count once. Very large scenes fall back to a plain sum to stay responsive.
function solidVolume(parts) {
    const solid = parts.filter(p => p.shape.triangles), key = hashText(solid.map(p => p.shape.key + p.aff.m.join() + p.aff.t.join()).join('|'));
    if (volumeCache.has(key)) return volumeCache.get(key);
    let total = 0, triangles = 0;
    const meshes = solid.map(p => { const m = transformMesh(p.shape.mesh, p.aff); triangles += m.tri.length / 3; total += Math.abs(volumeOf(m)); return m; });
    if (meshes.length > 1 && triangles < 60000) { try { total = Math.abs(volumeOf(unionAll(meshes.map(snapMesh)))); } catch { /* keep the sum */ } }
    if (volumeCache.size > 30) volumeCache.delete(volumeCache.keys().next().value);
    volumeCache.set(key, total);
    return total;
}
function printCheck(page, assets) {
    const get = lookup(assets), objects = visibleObjects(page), out = [], plate = page.plate || { w: 220, d: 220, h: 250 }, E = 0.05;
    const add = (level, key, ids, vars) => { if (ids.length) out.push({ level, key, vars: { count: ids.length, ...vars }, ids }); };
    const solid = objects.filter(o => flatten([o], get).some(p => p.shape.triangles));
    if (!solid.length) return [{ level: 'warning', key: 'design_check_empty', vars: { count: 0 }, ids: [] }];
    const boxes = solid.map(o => worldBounds(o, get)), group = solid.map((o, i) => i), find = i => { while (group[i] !== i) i = group[i]; return i; };
    for (let i = 0; i < solid.length; i++) for (let j = 0; j < i; j++)
        if ([0, 1, 2].every(a => boxes[i].min[a] <= boxes[j].max[a] + E && boxes[j].min[a] <= boxes[i].max[a] + E)) group[find(i)] = find(j);
    const low = new Map();
    boxes.forEach((b, i) => { const r = find(i); low.set(r, Math.min(low.has(r) ? low.get(r) : Infinity, b.min[2])); });
    const pick = test => solid.filter((o, i) => test(boxes[i], i, o)).map(o => o.id);
    const missing = pick((b, i, o) => flatten([o], get).some(p => p.shape.missing));
    add('error', 'design_check_missing', missing);
    add('error', 'design_check_outside', pick(b => b.min[0] < -plate.w / 2 - E || b.max[0] > plate.w / 2 + E || b.min[1] < -plate.d / 2 - E || b.max[1] > plate.d / 2 + E || b.max[2] > plate.h + E));
    add('error', 'design_check_below', pick(b => b.min[2] < -E));
    add('warning', 'design_check_floating', pick((b, i) => low.get(find(i)) > E));
    add('warning', 'design_check_open', pick((b, i, o) => flatten([o], get).some(p => { const s = p.shape; if (p.object.type !== 'mesh' || s.missing) return false; if (s.open === undefined) s.open = inspect(s.mesh).open; return s.open > 0; })));
    add('warning', 'design_check_thin', pick((b, i, o) => flatten([o], get).some(p => {
        if (!p.shape.triangles) return false;
        const m = p.aff.m, s = [0, 1, 2].map(a => p.shape.size[a] * Math.hypot(m[a], m[a + 3], m[a + 6]));
        return Math.min(...s) < 0.8 - 1e-6 || (['tube', 'ring', 'spring', 'cross', 'vase'].includes(p.object.type) && p.object.wall > 0 && p.object.wall < 0.8 - 1e-6);
    })));
    return out.length ? out : [{ level: 'ok', key: 'design_check_ok', vars: { count: solid.length }, ids: [] }];
}

/* ------------------------------------------------- pictures into 3D */
// picture: { data: RGBA bytes, width, height }. Works on the device; nothing is sent anywhere.
// style 'cutout': the subject's outline in one color. 'layers': one raised solid per color. 'relief': brighter is higher.
// Returns { objects, assetString? }. The relief is a mesh whose asset id the caller fills in.
const pictureLongSide = style => style === 'relief' ? 180 : 360;
function pictureInfo(picture) {
    const { data, width: W, height: H } = picture, edge = [];
    let clear = 0;
    for (let i = 3; i < data.length; i += 4) if (data[i] < 128) clear++;
    for (let x = 0; x < W; x++) edge.push(x, (H - 1) * W + x);
    for (let y = 1; y < H - 1; y++) edge.push(y * W, y * W + W - 1);
    const sorted = c => edge.map(i => data[i * 4 + c]).sort((a, b) => a - b)[edge.length >> 1], back = [sorted(0), sorted(1), sorted(2)];
    const plain = edge.filter(i => Math.hypot(data[i * 4] - back[0], data[i * 4 + 1] - back[1], data[i * 4 + 2] - back[2]) < 40).length / edge.length;
    // Drawings and logos have an empty or even background; photos look best as a relief.
    const transparent = clear / (W * H) > 0.01;
    return { transparent, back, suggested: transparent || plain > 0.85 ? 'layers' : 'relief' };
}
function smooth(field, W, H) {
    const out = new Float32Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        let sum = 0, n = 0;
        for (let j = Math.max(0, y - 1); j <= Math.min(H - 1, y + 1); j++) for (let i = Math.max(0, x - 1); i <= Math.min(W - 1, x + 1); i++) { sum += field[j * W + i]; n++; }
        out[y * W + x] = sum / n;
    }
    return out;
}
// Outlines of a 0-255 field in pixels, y up. Specks smaller than minArea pixels are left out.
function traceField(field, W, H, minArea) {
    const w = W + 2, h = H + 2, padded = new Float32Array(w * h);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) padded[(y + 1) * w + x + 1] = field[y * W + x];
    const area = pts => { let s = 0; for (let i = 0; i < pts.length; i++) { const a = pts[i], b = pts[(i + 1) % pts.length]; s += a[0] * b[1] - b[0] * a[1]; } return Math.abs(s / 2); };
    return marchingSquares(padded, w, h).filter(c => area(c) >= minArea).map(c => simplifyLoop(c, 0.3)).filter(c => c.length > 2)
        .map(c => c.map(([x, y]) => [x, -y]));
}
const toHex = c => '#' + c.map(v => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0')).join('');
function fromImage(picture, options) {
    const opt = options || {}, { data, width: W, height: H } = picture, style = opt.style, longest = num(opt.size, 80, 1, 1e4), height = num(opt.height, 4, 0.4, 1e4), minArea = Math.max(4, W * H * 0.0002);
    if (!(W > 1 && H > 1) || data.length < W * H * 4) throw importError('design_import_read');
    if (style === 'relief') {
        const base = Math.min(0.8, height / 2), scale = longest / (Math.max(W, H) - 1);
        let light = new Float32Array(W * H), low = 255, high = 0;
        for (let i = 0; i < light.length; i++) {
            const a = data[i * 4 + 3] / 255;
            let v = 0.2126 * data[i * 4] + 0.7152 * data[i * 4 + 1] + 0.0722 * data[i * 4 + 2];
            if (opt.invert) v = 255 - v;
            light[i] = v * a;
        }
        light = smooth(light, W, H);
        for (const v of light) { low = Math.min(low, v); high = Math.max(high, v); }
        const pos = [], tri = [], span = Math.max(high - low, 1), at = (x, y) => y * W + x, ring = [];
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) pos.push((x - (W - 1) / 2) * scale, ((H - 1) / 2 - y) * scale, base + (light[at(x, y)] - low) / span * (height - base));
        for (let y = 0; y < H - 1; y++) for (let x = 0; x < W - 1; x++) { const a = at(x, y), b = at(x + 1, y), c = at(x + 1, y + 1), d = at(x, y + 1); tri.push(a, d, c, a, c, b); }
        // The outer edge goes straight down to a flat bottom.
        for (let y = 0; y < H - 1; y++) ring.push(at(0, y));
        for (let x = 0; x < W - 1; x++) ring.push(at(x, H - 1));
        for (let y = H - 1; y > 0; y--) ring.push(at(W - 1, y));
        for (let x = W - 1; x > 0; x--) ring.push(at(x, 0));
        const first = pos.length / 3, n = ring.length;
        for (const i of ring) pos.push(pos[i * 3], pos[i * 3 + 1], 0);
        pos.push(0, 0, 0);
        for (let i = 0; i < n; i++) { const j = (i + 1) % n; tri.push(ring[i], first + i, first + j, ring[i], first + j, ring[j], first + n, first + j, first + i); }
        const b = boundsOfPositions(pos), c = centerOfBounds(b), size = sizeOfBounds(b);
        for (let i = 0; i < pos.length; i++) pos[i] = Math.fround(pos[i] - c[i % 3]);
        return { objects: [{ type: 'mesh', asset: 'picture', w: round(size[0]), d: round(size[1]), h: round(size[2]), x: 0, y: 0, z: round(size[2] / 2), color: '#d9ccff' }], assetString: encodeMesh({ pos, tri }) };
    }
    const info = pictureInfo(picture), keep = num(opt.background, 20, 0, 100) * 2.2, inside = new Uint8Array(W * H), field = new Float32Array(W * H);
    for (let i = 0; i < inside.length; i++) {
        const j = i * 4, far = info.transparent ? data[j + 3] >= 128 : Math.hypot(data[j] - info.back[0], data[j + 1] - info.back[1], data[j + 2] - info.back[2]) > keep;
        inside[i] = far !== !!opt.invert ? 1 : 0;
        field[i] = inside[i] * 255;
    }
    const traced = traceField(smooth(field, W, H), W, H, minArea);
    if (!traced.length) throw importError('design_image_empty');
    // The size is that of the finished object, without the empty space around it.
    const xs = traced.flat().map(p => p[0]), ys = traced.flat().map(p => p[1]), span = list => list.reduce((r, v) => [Math.min(r[0], v), Math.max(r[1], v)], [Infinity, -Infinity]), [x0, x1] = span(xs), [y0, y1] = span(ys), scale = longest / Math.max(x1 - x0, y1 - y0);
    const place = list => list.map(c => c.map(([x, y]) => [round((x - (x0 + x1) / 2) * scale), round((y - (y0 + y1) / 2) * scale)])), outline = place(traced);
    const solid = (contours, h, color) => ({ type: 'extrude', contours, h: round(h), x: 0, y: 0, z: round(h / 2), color });
    const pixels = [];
    for (let i = 0; i < inside.length; i++) if (inside[i]) pixels.push(i);
    const mean = list => { const s = [0, 0, 0]; for (const i of list) for (let c = 0; c < 3; c++) s[c] += data[i * 4 + c]; return s.map(v => v / Math.max(1, list.length)); };
    if (style !== 'layers' || !pixels.length) return { objects: [solid(outline, height, toHex(mean(pixels)))] };
    // Colors: start from colors that are far apart, then settle on the averages (the same picture always gives the same result).
    const count = Math.round(num(opt.colors, 4, 2, 32)), away = (i, c) => (data[i * 4] - c[0]) ** 2 + (data[i * 4 + 1] - c[1]) ** 2 + (data[i * 4 + 2] - c[2]) ** 2, step = Math.max(1, Math.floor(pixels.length / 12000)), sample = pixels.filter((_, k) => k % step === 0);
    // Edge pixels blend two colors: start only from pixels that match their neighbors.
    const flat = sample.filter(i => [1, -1, W, -W].every(k => { const q = i + k; return q >= 0 && q < inside.length && inside[q] && away(i, [data[q * 4], data[q * 4 + 1], data[q * 4 + 2]]) < 900; })), seeds = flat.length > 20 ? flat : sample;
    const nearest = (i, list) => { let best = 0, d = Infinity; list.forEach((c, k) => { const q = away(i, c); if (q < d) { d = q; best = k; } }); return [best, d]; };
    let centers = [mean(seeds)];
    { const [i] = seeds.reduce((m, i) => { const d = away(i, centers[0]); return d > m[1] ? [i, d] : m; }, [seeds[0], -1]); centers = [[data[i * 4], data[i * 4 + 1], data[i * 4 + 2]]]; }
    while (centers.length < count) { const [i, d] = seeds.reduce((m, i) => { const q = nearest(i, centers)[1]; return q > m[1] ? [i, q] : m; }, [seeds[0], -1]); if (d < 500) break; centers.push([data[i * 4], data[i * 4 + 1], data[i * 4 + 2]]); }
    for (let round = 0; round < 8; round++) { const groups = centers.map(() => []); for (const i of seeds) groups[nearest(i, centers)[0]].push(i); centers = centers.map((c, k) => groups[k].length ? mean(groups[k]) : c); }
    let label = new Int16Array(W * H).fill(-1);
    for (const i of pixels) label[i] = nearest(i, centers)[0];
    // Majority filter: thin blended edges join the color next to them.
    for (let pass = 0; pass < 3; pass++) {
        const next = label.slice();
        for (const i of pixels) { const x = i % W, y = (i - x) / W, votes = new Array(centers.length).fill(0); for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) { const p = x + a, q = y + b; if (p >= 0 && q >= 0 && p < W && q < H && label[q * W + p] >= 0) votes[label[q * W + p]]++; } let best = label[i]; votes.forEach((v, k) => { if (v > votes[best]) best = k; }); next[i] = best; }
        label = next;
    }
    const sizes = centers.map(() => 0);
    for (const i of pixels) sizes[label[i]]++;
    const order = centers.map((_, k) => k).filter(k => sizes[k]).sort((a, b) => sizes[b] - sizes[a]);
    // The most common color is the base; the others rise a little above it.
    const objects = [solid(outline, height, toHex(centers[order[0]]))], raise = Math.max(0.6, height * 0.25);
    for (const k of order.slice(1)) {
        const mask = new Float32Array(W * H);
        for (const i of pixels) if (label[i] === k) mask[i] = 255;
        const contours = place(traceField(smooth(mask, W, H), W, H, minArea));
        if (contours.length) objects.push(solid(contours, height + raise, toHex(centers[k])));
    }
    return { objects: objects.length > 1 ? [{ type: 'group', children: objects, x: 0, y: 0, z: 0 }] : objects };
}

/* ---------------------------------------------------- 2D into 3D */
// outlines: [{ contours, color } | { text, font, x, y, width, height, rotation, color, size }] in page pixels, y down.
// Everything stands on the plate. Artwork that lies on other artwork is taller, so each color stays visible.
function fromOutline(outlines, options) {
    const opt = options || {}, height = num(opt.height, 3, 0.1, 1e4), target = num(opt.targetSize, 100, 1, 1e5), items = [], all = [Infinity, Infinity, -Infinity, -Infinity];
    const grow = (b, x, y) => { b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y); b[2] = Math.max(b[2], x); b[3] = Math.max(b[3], y); };
    for (const raw of Array.isArray(outlines) ? outlines : []) {
        if (!isObject(raw)) continue;
        const color = hexColor(raw.color, '#8f5cff'), box = [Infinity, Infinity, -Infinity, -Infinity];
        if (Array.isArray(raw.contours)) {
            const contours = raw.contours.filter(Array.isArray).map(c => c.filter(p => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]) && Math.abs(p[0]) < 1e6 && Math.abs(p[1]) < 1e6)).filter(c => c.length > 2);
            if (!nestContours(contours).loops.length) continue;
            for (const c of contours) for (const [x, y] of c) grow(box, x, y);
            items.push({ contours, color, box, name: safeName(raw.name) });
        } else if (typeof raw.text === 'string' && raw.text.trim()) {
            const x = num(raw.x, 0, -1e6, 1e6), y = num(raw.y, 0, -1e6, 1e6), w = num(raw.width, 100, 0.1, 1e6), h = num(raw.height, 30, 0.1, 1e6), angle = num(raw.rotation, 0, -1e6, 1e6), font = safeFont(raw.font), bold = {};
            setWeight(bold, Math.max(400, num(raw.weight, 400, 1, 1000))); // light words stay regular, so they are thick enough to print
            const size = num(raw.size, h, 0.1, 1e5), shape = shapeOf({ type: 'text', text: raw.text, font, ...bold }, () => undefined), k = shape.size[0] ? Math.min(size / 100, w / shape.size[0]) : 0;
            if (!k) continue;
            const tw = shape.size[0] * k, th = shape.size[1] * k, [s, c] = sinCos(angle), cx = x + w / 2, cy = y + h / 2;
            for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) grow(box, cx + a * tw / 2 * c - b * th / 2 * s, cy + a * tw / 2 * s + b * th / 2 * c);
            items.push({ text: raw.text, font, bold, color, box, cx, cy, tw, th, angle, name: safeName(raw.name) });
        }
    }
    for (const i of items) { grow(all, i.box[0], i.box[1]); grow(all, i.box[2], i.box[3]); }
    if (!items.length) return [];
    const scale = target / Math.max(all[2] - all[0], all[3] - all[1], 1e-6), mx = (all[0] + all[2]) / 2, my = (all[1] + all[3]) / 2, objects = [];
    items.forEach((item, i) => {
        item.level = 1;
        for (let j = 0; j < i; j++) { const b = items[j].box; if (b[0] < item.box[2] && b[2] > item.box[0] && b[1] < item.box[3] && b[3] > item.box[1]) item.level = Math.max(item.level, items[j].level + 1); }
        const h = round(height * item.level), o = { id: uid(), color: item.color, h, z: h / 2, rx: 0, ry: 0, rz: 0 };
        if (item.name) o.name = item.name;
        if (item.text !== undefined) Object.assign(o, { type: 'text', text: item.text, font: item.font, ...item.bold, x: round((item.cx - mx) * scale), y: round((my - item.cy) * scale), w: Math.max(round(item.tw * scale), 0.01), d: Math.max(round(item.th * scale), 0.01), rz: round(-item.angle) });
        else {
            const b = item.box, cx = (b[0] + b[2]) / 2, cy = (b[1] + b[3]) / 2;
            Object.assign(o, { type: 'extrude', x: round((cx - mx) * scale), y: round((my - cy) * scale), w: Math.max(round((b[2] - b[0]) * scale), 0.01), d: Math.max(round((b[3] - b[1]) * scale), 0.01), contours: item.contours.map(c => c.map(([x, y]) => [round((x - cx) * scale), round((cy - y) * scale)])) });
        }
        const safe = normalizeObject(o, new Set(), 0);
        if (safe) objects.push(safe);
    });
    return objects;
}

/* -------------------------------------------------------------- camera */
const HOME = { yaw: 32, pitch: 28 };
const FOV_TAN = Math.tan(17.5 * RAD);
function cameraAxes(cam) {
    const [sy, cy] = sinCos(cam.yaw), [sp, cp] = sinCos(cam.pitch);
    return { right: [cy, sy, 0], fwd: [-sy * cp, cy * cp, -sp], up: [-sy * sp, cy * sp, cp], back: [sy, -cy, 0] };
}
// Everything needed to draw or pick from a camera in a w by h viewport.
function viewOf(cam, w, h, radius) {
    const { right, up, fwd, back } = cameraAxes(cam), target = [cam.x, cam.y, cam.z], eye = madd(target, fwd, -cam.dist), ortho = !!cam.ortho, half = h / 2 / FOV_TAN;
    const near = ortho ? cam.dist - radius : Math.max(cam.dist - radius, cam.dist * 0.008, 0.05), far = cam.dist + radius + 1;
    const er = -dot(eye, right), eu = -dot(eye, up), ef = -dot(eye, fwd), aspect = w / h;
    const sx = ortho ? 1 / (FOV_TAN * cam.dist * aspect) : 1 / (FOV_TAN * aspect), sy = ortho ? 1 / (FOV_TAN * cam.dist) : 1 / FOV_TAN;
    const za = ortho ? 2 / (far - near) : (far + near) / (far - near), zb = ortho ? -(far + near) / (far - near) : -2 * far * near / (far - near);
    // Column-major clip matrix.
    const rows = [[right[0] * sx, right[1] * sx, right[2] * sx, er * sx], [up[0] * sy, up[1] * sy, up[2] * sy, eu * sy], [fwd[0] * za, fwd[1] * za, fwd[2] * za, ef * za + zb], ortho ? [0, 0, 0, 1] : [fwd[0], fwd[1], fwd[2], ef]];
    return {
        cam, w, h, right, up, fwd, back, eye, target, ortho, near, far, rows,
        depth: p => fwd[0] * p[0] + fwd[1] * p[1] + fwd[2] * p[2] + ef,
        scaleAt(p) { return half / (ortho ? cam.dist : Math.max(this.depth(p), near)); },
        project(p) {
            const d = this.depth(p), f = half / (ortho ? cam.dist : d > near ? d : near);
            return [w / 2 + (dot(p, right) + er) * f, h / 2 - (dot(p, up) + eu) * f, d];
        },
        ray(x, y) {
            const u = (x - w / 2) / half, v = (h / 2 - y) / half;
            if (ortho) return { o: madd(madd(madd(target, right, u * cam.dist), up, v * cam.dist), fwd, -cam.dist - radius * 2), d: fwd.slice() };
            return { o: eye.slice(), d: norm(madd(madd(fwd, right, u), up, v)) };
        },
        toEye: p => ortho ? [-fwd[0], -fwd[1], -fwd[2]] : norm(sub(eye, p))
    };
}
function clipMatrix(view, tile) {
    const r = view.rows, x = r[0].slice(), y = r[1].slice();
    if (tile) for (let i = 0; i < 4; i++) { x[i] = x[i] * tile.sx + r[3][i] * tile.ox; y[i] = y[i] * tile.sy + r[3][i] * tile.oy; }
    const m = new Float32Array(16);
    for (let c = 0; c < 4; c++) { m[c * 4] = x[c]; m[c * 4 + 1] = y[c]; m[c * 4 + 2] = r[2][c]; m[c * 4 + 3] = r[3][c]; }
    return m;
}
const cornersOf = b => [0, 1, 2, 3, 4, 5, 6, 7].map(i => [i & 1 ? b.max[0] : b.min[0], i & 2 ? b.max[1] : b.min[1], i & 4 ? b.max[2] : b.min[2]]);
// Points the camera at a box so that all of it fits.
function fitCamera(cam, bounds, w, h, margin) {
    const { right, up, fwd } = cameraAxes(cam), c = centerOfBounds(bounds), my = FOV_TAN * margin, mx = my * w / h;
    let dist = 5;
    const corners = cornersOf(bounds);
    // Center the box on screen, not just in space.
    let target = c;
    for (let pass = 0; pass < 4; pass++) {
        dist = 5;
        for (const p of corners) {
            const r = sub(p, target), x = Math.abs(dot(r, right)), y = Math.abs(dot(r, up)), z = cam.ortho ? 0 : dot(r, fwd);
            dist = Math.max(dist, x / mx - z, y / my - z);
        }
        if (cam.ortho) { let lx = Infinity, hx = -Infinity, ly = Infinity, hy = -Infinity; for (const p of corners) { const r = sub(p, target); lx = Math.min(lx, dot(r, right)); hx = Math.max(hx, dot(r, right)); ly = Math.min(ly, dot(r, up)); hy = Math.max(hy, dot(r, up)); } target = madd(madd(target, right, (lx + hx) / 2), up, (ly + hy) / 2); continue; }
        let lx = Infinity, hx = -Infinity, ly = Infinity, hy = -Infinity;
        for (const p of corners) { const r = sub(p, target), z = dist + dot(r, fwd), x = dot(r, right) / z, y = dot(r, up) / z; lx = Math.min(lx, x); hx = Math.max(hx, x); ly = Math.min(ly, y); hy = Math.max(hy, y); }
        target = madd(madd(target, right, (lx + hx) / 2 * dist), up, (ly + hy) / 2 * dist);
    }
    return { ...cam, dist, x: target[0], y: target[1], z: target[2] };
}
function sceneRadius(cam, plate, bounds) {
    const t = [cam.x, cam.y, cam.z];
    let r = Math.max(len(sub([plate.w / 2, plate.d / 2, 0], t)), len(sub([-plate.w / 2, plate.d / 2, 0], t)), len(sub([plate.w / 2, -plate.d / 2, 0], t)), len(sub([-plate.w / 2, -plate.d / 2, 0], t)));
    if (!emptyBounds(bounds)) for (const p of cornersOf(bounds)) r = Math.max(r, len(sub(p, t)));
    return r * 1.02 + 1;
}

/* ------------------------------------------------------------ lighting */
const parseColor = hex => { const n = parseInt(hex.slice(1), 16); return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255]; };
const LIGHT = { sky: 0.60, ground: 0.30, key: 0.66, fill: 0.22, spec: 0.16, rim: 0.10 };
function lightsFor(view) {
    const mix = (r, b, z) => norm([view.right[0] * r + view.back[0] * b, view.right[1] * r + view.back[1] * b, z]);
    return { key: mix(-0.55, 0.5, 0.95), fill: mix(0.9, 0.45, 0.15) };
}
// Same formula as the fragment shader, for flat faces.
function shadeFace(n, v, lights, color) {
    const up = 0.5 + 0.5 * n[2], k = Math.max(dot(n, lights.key), 0), f = Math.max(dot(n, lights.fill), 0), half = norm([lights.key[0] + v[0], lights.key[1] + v[1], lights.key[2] + v[2]]);
    const light = LIGHT.ground + (LIGHT.sky - LIGHT.ground) * up + LIGHT.key * k + LIGHT.fill * f, shine = LIGHT.spec * Math.pow(Math.max(dot(n, half), 0), 48) + LIGHT.rim * Math.pow(1 - Math.max(dot(n, v), 0), 4) * up;
    return color.map(c => Math.min(255, Math.round(255 * Math.pow(Math.min(1, Math.pow(c, 2.2) * light + shine), 1 / 2.2))));
}
const MISSING = '#ff6b5e';
function partColors(part) { return part.shape.missing ? [MISSING] : part.palette; }

/* ---------------------------------------------------- software drawing */
// Projects and shades every front-facing triangle. Depth values grow toward the viewer.
function collectTriangles(parts, view) {
    // One viewing direction for everything keeps each flat area a single color.
    const lights = lightsFor(view), toward = view.fwd.map(v => -v), list = { count: 0, xy: [], z: [], rgb: [], part: [], tri: [], normal: [] };
    parts.forEach((part, index) => {
        const mesh = part.shape.mesh, m = part.aff.m, t = part.aff.t, n = mesh.pos.length / 3, flip = det3(m) < 0, colors = partColors(part).map(parseColor);
        const world = new Float64Array(n * 3), sx = new Float32Array(n), sy = new Float32Array(n), sz = new Float32Array(n);
        for (let i = 0; i < n; i++) {
            const x = mesh.pos[i * 3], y = mesh.pos[i * 3 + 1], z = mesh.pos[i * 3 + 2];
            const p = [m[0] * x + m[1] * y + m[2] * z + t[0], m[3] * x + m[4] * y + m[5] * z + t[1], m[6] * x + m[7] * y + m[8] * z + t[2]], q = view.project(p);
            world[i * 3] = p[0]; world[i * 3 + 1] = p[1]; world[i * 3 + 2] = p[2];
            sx[i] = q[0]; sy[i] = q[1]; sz[i] = view.ortho ? -q[2] : q[2] > view.near ? 1 / q[2] : NaN;
        }
        for (let f = 0; f < mesh.tri.length; f += 3) {
            const a = mesh.tri[f], b = mesh.tri[f + (flip ? 2 : 1)], c = mesh.tri[f + (flip ? 1 : 2)];
            if (!((sx[b] - sx[a]) * (sy[c] - sy[a]) - (sy[b] - sy[a]) * (sx[c] - sx[a]) < 0)) continue;
            if (Number.isNaN(sz[a] + sz[b] + sz[c])) continue;
            const A = [world[a * 3], world[a * 3 + 1], world[a * 3 + 2]], nrm = norm(cross([world[b * 3] - A[0], world[b * 3 + 1] - A[1], world[b * 3 + 2] - A[2]], [world[c * 3] - A[0], world[c * 3 + 1] - A[1], world[c * 3 + 2] - A[2]]));
            const rgb = shadeFace(nrm, toward, lights, colors[mesh.src && colors.length > 1 ? mesh.src[f / 3] : 0] || colors[0]);
            list.xy.push(sx[a], sy[a], sx[b], sy[b], sx[c], sy[c]); list.z.push(sz[a], sz[b], sz[c]); list.rgb.push(rgb[0], rgb[1], rgb[2]); list.normal.push(nrm); list.part.push(index); list.tri.push(f / 3);
            list.count++;
        }
    });
    return list;
}
// Calls visit(pixel, depth) for every pixel center inside a screen triangle.
function rasterize(xy, z, i, scale, W, H, visit) {
    const x0 = xy[i * 6] * scale, y0 = xy[i * 6 + 1] * scale, x1 = xy[i * 6 + 2] * scale, y1 = xy[i * 6 + 3] * scale, x2 = xy[i * 6 + 4] * scale, y2 = xy[i * 6 + 5] * scale;
    const area = (x1 - x0) * (y2 - y0) - (y1 - y0) * (x2 - x0);
    if (!area) return;
    const minX = Math.max(0, Math.ceil(Math.min(x0, x1, x2) - 0.5)), maxX = Math.min(W - 1, Math.floor(Math.max(x0, x1, x2) - 0.5)), minY = Math.max(0, Math.ceil(Math.min(y0, y1, y2) - 0.5)), maxY = Math.min(H - 1, Math.floor(Math.max(y0, y1, y2) - 0.5));
    const z0 = z[i * 3], z1 = z[i * 3 + 1], z2 = z[i * 3 + 2], ia = 1 / area;
    for (let y = minY; y <= maxY; y++) for (let x = minX; x <= maxX; x++) {
        const px = x + 0.5, py = y + 0.5, a = ((x1 - px) * (y2 - py) - (y1 - py) * (x2 - px)) * ia, b = ((x2 - px) * (y0 - py) - (y2 - py) * (x0 - px)) * ia, c = 1 - a - b;
        if (a < -1e-7 || b < -1e-7 || c < -1e-7) continue;
        visit(y * W + x, a * z0 + b * z1 + c * z2);
    }
}
// Draws solids onto a 2D canvas without WebGL. Returns a canvas of W by H pixels.
function softwareSolids(parts, view, W, H, scale) {
    const canvas = document.createElement('canvas'), list = collectTriangles(parts, view);
    canvas.width = W; canvas.height = H;
    const g = canvas.getContext('2d'), image = g.createImageData(W, H), data = image.data, zbuf = new Float32Array(W * H).fill(-Infinity), glass = [];
    for (let i = 0; i < list.count; i++) {
        if (parts[list.part[i]].opacity < 1) { glass.push(i); continue; }
        const r = list.rgb[i * 3], gr = list.rgb[i * 3 + 1], b = list.rgb[i * 3 + 2];
        rasterize(list.xy, list.z, i, scale, W, H, (p, z) => { if (z > zbuf[p]) { zbuf[p] = z; data[p * 4] = r; data[p * 4 + 1] = gr; data[p * 4 + 2] = b; data[p * 4 + 3] = 255; } });
    }
    const depth = i => list.z[i * 3] + list.z[i * 3 + 1] + list.z[i * 3 + 2];
    glass.sort((a, b) => depth(a) - depth(b));
    for (const i of glass) {
        const o = parts[list.part[i]].opacity;
        rasterize(list.xy, list.z, i, scale, W, H, (p, z) => {
            if (z <= zbuf[p]) return;
            const under = data[p * 4 + 3] / 255 * (1 - o), a = o + under;
            for (let k = 0; k < 3; k++) data[p * 4 + k] = (list.rgb[i * 3 + k] * o + data[p * 4 + k] * under) / a;
            data[p * 4 + 3] = a * 255;
        });
    }
    g.putImageData(image, 0, 0);
    return canvas;
}

/* ------------------------------------------------------ WebGL drawing */
const GLSL = {
    solidV: 'attribute vec3 aPos;attribute vec3 aNor;attribute vec4 aCol;uniform mat4 uClip;uniform mat4 uModel;uniform mat3 uNormal;varying vec3 vN;varying vec3 vP;varying vec3 vC;' +
        'void main(){vec4 p=uModel*vec4(aPos,1.);vP=p.xyz;vN=uNormal*aNor;vC=aCol.rgb;gl_Position=uClip*p;}',
    solidF: 'varying vec3 vN;varying vec3 vP;varying vec3 vC;uniform vec3 uEye;uniform vec3 uFwd;uniform float uOrtho;uniform vec3 uKey;uniform vec3 uFill;uniform float uAlpha;' +
        'void main(){vec3 n=vN;float l=length(n);n=l>0.?n/l:vec3(0.,0.,1.);if(!gl_FrontFacing)n=-n;vec3 v=uOrtho>.5?-uFwd:normalize(uEye-vP);' +
        'float up=.5+.5*n.z;float k=max(dot(n,uKey),0.);float f=max(dot(n,uFill),0.);' +
        'float light=mix(' + LIGHT.ground.toFixed(3) + ',' + LIGHT.sky.toFixed(3) + ',up)+' + LIGHT.key.toFixed(3) + '*k+' + LIGHT.fill.toFixed(3) + '*f;' +
        'float shine=' + LIGHT.spec.toFixed(3) + '*pow(max(dot(n,normalize(uKey+v)),0.),48.)+' + LIGHT.rim.toFixed(3) + '*pow(1.-max(dot(n,v),0.),4.)*up;' +
        'vec3 c=pow(min(pow(vC,vec3(2.2))*light+shine,vec3(1.)),vec3(1./2.2));gl_FragColor=vec4(c*uAlpha,uAlpha);}',
    flatV: 'attribute vec3 aPos;uniform mat4 uClip;uniform mat4 uModel;varying float vZ;void main(){vec4 p=uModel*vec4(aPos,1.);vZ=p.z;gl_Position=uClip*p;}',
    flatF: 'uniform vec4 uColor;void main(){gl_FragColor=uColor;}',
    shadeF: 'varying float vZ;uniform float uReach;void main(){float a=exp(-max(vZ,0.)/uReach);gl_FragColor=vec4(a,a,a,a);}',
    lineV: 'attribute vec3 aPos;attribute vec3 aB;attribute vec2 aSide;uniform mat4 uClip;uniform vec2 uView;uniform float uWidth;uniform float uNear;' +
        'void main(){vec4 a=uClip*vec4(aPos,1.),b=uClip*vec4(aB,1.);if(a.w<uNear&&b.w<uNear){gl_Position=vec4(2.,2.,2.,1.);return;}' +
        'if(a.w<uNear)a=mix(a,b,(uNear-a.w)/(b.w-a.w));else if(b.w<uNear)b=mix(b,a,(uNear-b.w)/(a.w-b.w));' +
        'vec2 d=(b.xy/b.w-a.xy/a.w)*uView;float l=length(d);d=l>0.?d/l:vec2(1.,0.);vec4 p=aSide.x>.5?b:a;p.xy+=vec2(-d.y,d.x)*aSide.y*uWidth/uView*p.w;gl_Position=p;}',
    screenV: 'attribute vec3 aPos;varying vec2 vT;void main(){vT=aPos.xy*.5+.5;gl_Position=vec4(aPos.xy,0.,1.);}',
    blurF: 'varying vec2 vT;uniform sampler2D uTex;uniform vec2 uStep;void main(){vec4 s=texture2D(uTex,vT)*.16;s+=(texture2D(uTex,vT+uStep)+texture2D(uTex,vT-uStep))*.15;s+=(texture2D(uTex,vT+uStep*2.)+texture2D(uTex,vT-uStep*2.))*.12;' +
        's+=(texture2D(uTex,vT+uStep*3.)+texture2D(uTex,vT-uStep*3.))*.08;s+=(texture2D(uTex,vT+uStep*4.)+texture2D(uTex,vT-uStep*4.))*.045;s+=(texture2D(uTex,vT+uStep*5.)+texture2D(uTex,vT-uStep*5.))*.025;gl_FragColor=s;}',
    groundV: 'attribute vec3 aPos;uniform mat4 uClip;uniform vec4 uRect;varying vec2 vT;void main(){vT=aPos.xy*.5+.5;gl_Position=uClip*vec4(uRect.xy+aPos.xy*uRect.zw,0.,1.);}',
    groundF: 'varying vec2 vT;uniform sampler2D uTex;uniform vec4 uColor;uniform float uUse;void main(){float a=uUse>.5?texture2D(uTex,vT).a:1.;gl_FragColor=uColor*a;}',
    outlineF: 'varying vec2 vT;uniform sampler2D uTex;uniform vec2 uStep;uniform vec4 uColor;void main(){float c=texture2D(uTex,vT).a;float m=0.;for(int i=0;i<16;i++){float a=float(i)*.39269908;vec2 d=vec2(cos(a),sin(a));m+=texture2D(uTex,vT+d*uStep).a+texture2D(uTex,vT+d*uStep*.55).a;}' +
        'gl_FragColor=uColor*(clamp(m/6.,0.,1.)*(1.-c));}'
};
function createGL(canvas) {
    const options = { alpha: true, antialias: true, depth: true, stencil: false, premultipliedAlpha: true, preserveDrawingBuffer: false };
    let gl = null;
    try { gl = canvas.getContext('webgl2', options) || canvas.getContext('webgl', options) || canvas.getContext('experimental-webgl', options); } catch { gl = null; }
    if (!gl || gl.isContextLost()) return null;
    let programs = {}, meshes = new Map(), colors = new Map(), lines = new Map(), targets = {}, quad = null, frame = 0, shadowKey = null, highp = true;
    const compile = (name, vs, fs) => {
        if (programs[name]) return programs[name];
        const make = (type, text) => {
            const s = gl.createShader(type);
            gl.shaderSource(s, 'precision ' + (highp ? 'highp' : 'mediump') + ' float;\n' + text); gl.compileShader(s);
            if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error('shader ' + name + ': ' + gl.getShaderInfoLog(s));
            return s;
        };
        const p = gl.createProgram(), a = make(gl.VERTEX_SHADER, vs), b = make(gl.FRAGMENT_SHADER, fs);
        gl.attachShader(p, a); gl.attachShader(p, b);
        ['aPos', 'aNor', 'aCol'].forEach((n, i) => gl.bindAttribLocation(p, i, n));
        gl.bindAttribLocation(p, 3, 'aB'); gl.bindAttribLocation(p, 4, 'aSide');
        gl.linkProgram(p);
        if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error('program ' + name + ': ' + gl.getProgramInfoLog(p));
        gl.deleteShader(a); gl.deleteShader(b);
        const u = {}, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS) || 0;
        for (let i = 0; i < n; i++) { const info = gl.getActiveUniform(p, i); if (info) u[info.name] = gl.getUniformLocation(p, info.name); }
        return programs[name] = { p, u };
    };
    const enable = list => { for (let i = 0; i < 5; i++) list.includes(i) ? gl.enableVertexAttribArray(i) : gl.disableVertexAttribArray(i); };
    const upload = data => { const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW); return b; };
    const meshOf = shape => {
        let m = meshes.get(shape.key);
        if (!m) { const d = drawDataOf(shape); m = { buffer: upload(d.data), count: d.count }; meshes.set(shape.key, m); }
        m.used = frame;
        return m;
    };
    const colorsOf = part => {
        const palette = partColors(part), src = part.shape.mesh.src;
        if (!src || palette.every(c => c === palette[0])) return null;
        const key = part.shape.key + '|' + palette.join();
        let c = colors.get(key);
        if (!c) {
            const data = new Uint8Array(src.length * 12), rgb = palette.map(h => parseColor(h).map(v => Math.round(v * 255)));
            for (let i = 0; i < src.length; i++) { const q = rgb[src[i]] || rgb[0]; for (let k = 0; k < 3; k++) { const o = i * 12 + k * 4; data[o] = q[0]; data[o + 1] = q[1]; data[o + 2] = q[2]; data[o + 3] = 255; } }
            c = { buffer: upload(data) }; colors.set(key, c);
        }
        c.used = frame;
        return c;
    };
    const target = (name, w, h, depth) => {
        let t = targets[name];
        if (t && t.w === w && t.h === h) return t;
        if (t) { gl.deleteTexture(t.tex); gl.deleteFramebuffer(t.fbo); if (t.rb) gl.deleteRenderbuffer(t.rb); }
        t = targets[name] = { w, h, tex: gl.createTexture(), fbo: gl.createFramebuffer(), rb: null };
        gl.bindTexture(gl.TEXTURE_2D, t.tex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
        gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t.tex, 0);
        if (depth) { t.rb = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, t.rb); gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, w, h); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, t.rb); }
        return t;
    };
    const modelMatrix = a => new Float32Array([a.m[0], a.m[3], a.m[6], 0, a.m[1], a.m[4], a.m[7], 0, a.m[2], a.m[5], a.m[8], 0, a.t[0], a.t[1], a.t[2], 1]);
    const normalMatrix = a => { const i = inverseA(a).m; return new Float32Array([i[0], i[1], i[2], i[3], i[4], i[5], i[6], i[7], i[8]]); };
    const bindPositions = m => { gl.bindBuffer(gl.ARRAY_BUFFER, m.buffer); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 24, 0); };
    const drawQuad = () => { if (!quad) quad = upload(new Float32Array([-1, -1, 0, 1, -1, 0, -1, 1, 0, 1, 1, 0])); enable([0]); gl.bindBuffer(gl.ARRAY_BUFFER, quad); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); };
    const useTexture = (u, tex) => { gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tex); gl.uniform1i(u, 0); };

    function drawSolid(part, view, clip, lights) {
        const m = meshOf(part.shape);
        if (!m.count) return;
        const { p, u } = compile('solid', GLSL.solidV, GLSL.solidF), c = colorsOf(part), flip = det3(part.aff.m) < 0;
        gl.useProgram(p);
        enable(c ? [0, 1, 2] : [0, 1]);
        bindPositions(m); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 24, 12);
        if (c) { gl.bindBuffer(gl.ARRAY_BUFFER, c.buffer); gl.vertexAttribPointer(2, 4, gl.UNSIGNED_BYTE, true, 0, 0); }
        else { const q = parseColor(partColors(part)[0]); gl.vertexAttrib4f(2, q[0], q[1], q[2], 1); }
        gl.uniformMatrix4fv(u.uClip, false, clip); gl.uniformMatrix4fv(u.uModel, false, modelMatrix(part.aff)); gl.uniformMatrix3fv(u.uNormal, false, normalMatrix(part.aff));
        gl.uniform3fv(u.uEye, view.eye); gl.uniform3fv(u.uFwd, view.fwd); gl.uniform1f(u.uOrtho, view.ortho ? 1 : 0); gl.uniform3fv(u.uKey, lights.key); gl.uniform3fv(u.uFill, lights.fill); gl.uniform1f(u.uAlpha, part.opacity);
        gl.frontFace(flip ? gl.CW : gl.CCW);
        gl.enable(gl.CULL_FACE);
        if (part.opacity < 1) { gl.cullFace(gl.FRONT); gl.drawArrays(gl.TRIANGLES, 0, m.count); }
        gl.cullFace(gl.BACK); gl.drawArrays(gl.TRIANGLES, 0, m.count);
        gl.disable(gl.CULL_FACE); gl.frontFace(gl.CCW);
    }
    function drawFlat(name, fs, parts, clip, setup) {
        const { p, u } = compile(name, GLSL.flatV, fs);
        gl.useProgram(p); enable([0]); gl.uniformMatrix4fv(u.uClip, false, clip); setup(u);
        for (const part of parts) { const m = meshOf(part.shape); if (!m.count) continue; bindPositions(m); gl.uniformMatrix4fv(u.uModel, false, modelMatrix(part.aff)); gl.drawArrays(gl.TRIANGLES, 0, m.count); }
    }
    // Looks up from below, keeps the lowest surface, and blurs it: dark where objects touch the plate, fading with height.
    function updateShadow(scene) {
        const size = 512, g = scene.ground, key = scene.sceneKey + '|' + [g.x, g.y, g.w, g.d].join(), a = target('shadowA', size, size, true), b = target('shadowB', size, size, false);
        if (key === shadowKey) return a;
        shadowKey = key;
        const reach = 9, top = 2000, clip = new Float32Array([2 / g.w, 0, 0, 0, 0, 2 / g.d, 0, 0, 0, 0, 1 / top, 0, -2 * g.x / g.w, -2 * g.y / g.d, 0, 1]);
        gl.bindFramebuffer(gl.FRAMEBUFFER, a.fbo); gl.viewport(0, 0, size, size); gl.clearColor(0, 0, 0, 0); gl.clearDepth(1); gl.depthMask(true); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.disable(gl.BLEND);
        drawFlat('shade', GLSL.shadeF, scene.parts, clip, u => gl.uniform1f(u.uReach, reach));
        gl.disable(gl.DEPTH_TEST);
        const { p, u } = compile('blur', GLSL.screenV, GLSL.blurF), mm = 5.5 / 5;
        for (const spread of [2, 0.8]) for (const [from, to, dx, dy] of [[a, b, mm / g.w * spread, 0], [b, a, 0, mm / g.d * spread]]) {
            gl.bindFramebuffer(gl.FRAMEBUFFER, to.fbo); gl.useProgram(p); useTexture(u.uTex, from.tex); gl.uniform2f(u.uStep, dx, dy); drawQuad();
        }
        return a;
    }
    function drawLines(key, build, clip, view, W, H, width, color) {
        let l = lines.get(key);
        if (!l) {
            const segments = build(), data = new Float32Array(segments.length / 6 * 48);
            let o = 0;
            for (let i = 0; i < segments.length; i += 6) for (const [e, s] of [[0, -1], [0, 1], [1, -1], [1, -1], [0, 1], [1, 1]]) { for (let k = 0; k < 6; k++) data[o++] = segments[i + k]; data[o++] = e; data[o++] = s; }
            l = { buffer: upload(data), count: data.length / 8 }; lines.set(key, l);
        }
        l.used = frame;
        const { p, u } = compile('line', GLSL.lineV, GLSL.flatF);
        gl.useProgram(p); enable([0, 3, 4]); gl.bindBuffer(gl.ARRAY_BUFFER, l.buffer);
        gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 32, 0); gl.vertexAttribPointer(3, 3, gl.FLOAT, false, 32, 12); gl.vertexAttribPointer(4, 2, gl.FLOAT, false, 32, 24);
        gl.uniformMatrix4fv(u.uClip, false, clip); gl.uniform2f(u.uView, W, H); gl.uniform1f(u.uWidth, width); gl.uniform1f(u.uNear, view.ortho ? -1e9 : view.near); gl.uniform4fv(u.uColor, color);
        gl.drawArrays(gl.TRIANGLES, 0, l.count);
    }
    const premultiplied = (rgb, a) => [rgb[0] * a, rgb[1] * a, rgb[2] * a, a];
    function drawGround(scene, view, clip, shadow, W, H, below) {
        const plate = scene.plate, { p, u } = compile('ground', GLSL.groundV, GLSL.groundF), g = scene.ground, light = scene.light;
        const fill = (x, y, w, d, color, tex) => { gl.useProgram(p); gl.uniformMatrix4fv(u.uClip, false, clip); gl.uniform4f(u.uRect, x, y, w / 2, d / 2); gl.uniform4fv(u.uColor, color); gl.uniform1f(u.uUse, tex ? 1 : 0); useTexture(u.uTex, tex || targets.shadowA.tex); drawQuad(); };
        gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false);
        if (below) { gl.enable(gl.DEPTH_TEST); gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(1, 2); } else gl.disable(gl.DEPTH_TEST);
        if (plate) fill(0, 0, plate.w, plate.d, light ? premultiplied([1, 1, 1], 0.62) : premultiplied([1, 1, 1], 0.09));
        if (shadow && !below) fill(g.x, g.y, g.w, g.d, premultiplied(light ? [0.10, 0.10, 0.24] : [0.02, 0, 0.07], light ? 0.42 : 0.62), shadow.tex);
        if (plate) for (const l of scene.plateLines) drawLines(l.key, l.build, clip, view, W, H, l.width * scene.dpr, premultiplied(l.color, l.alpha));
        gl.disable(gl.POLYGON_OFFSET_FILL); gl.depthMask(true);
    }
    return {
        canvas,
        lost: () => gl.isContextLost(),
        reset() { programs = {}; meshes = new Map(); colors = new Map(); lines = new Map(); targets = {}; quad = null; shadowKey = null; },
        counts: () => ({ meshes: meshes.size, colors: colors.size, lines: lines.size }),
        draw(scene, view, W, H, tile) {
            if (gl.isContextLost()) return false;
            frame++;
            const f = gl.getShaderPrecisionFormat(gl.FRAGMENT_SHADER, gl.HIGH_FLOAT);
            highp = !f || f.precision > 0;
            const clip = clipMatrix(view, tile), lights = lightsFor(view), shadow = scene.shadow ? updateShadow(scene) : null, below = view.ortho ? view.fwd[2] > 0 : view.eye[2] < 0;
            if (!targets.shadowA) target('shadowA', 512, 512, true);
            const parts = scene.parts, solid = parts.filter(p => p.opacity >= 1), glass = parts.filter(p => p.opacity < 1);
            let mask = null;
            const chosen = scene.selected ? parts.filter(p => scene.selected.has(p.root.id)) : [];
            if (chosen.length) {
                mask = target('mask', W, H, false);
                gl.bindFramebuffer(gl.FRAMEBUFFER, mask.fbo); gl.viewport(0, 0, W, H); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND);
                drawFlat('flat', GLSL.flatF, chosen, clip, u => gl.uniform4f(u.uColor, 1, 1, 1, 1));
            }
            gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, W, H);
            const bg = scene.background ? parseColor(scene.background) : null;
            gl.clearColor(bg ? bg[0] : 0, bg ? bg[1] : 0, bg ? bg[2] : 0, bg ? 1 : 0); gl.clearDepth(1); gl.depthMask(true); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
            if (!below && (scene.plate || shadow)) drawGround(scene, view, clip, shadow, W, H, false);
            gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
            for (const p of solid) drawSolid(p, view, clip, lights);
            const depth = p => view.depth(applyA(p.aff, p.shape.center));
            gl.depthMask(false);
            for (const p of glass.sort((a, b) => depth(b) - depth(a))) drawSolid(p, view, clip, lights);
            gl.depthMask(true);
            if (below && scene.plate) drawGround(scene, view, clip, null, W, H, true);
            if (mask) {
                gl.disable(gl.DEPTH_TEST);
                const { p, u } = compile('outline', GLSL.screenV, GLSL.outlineF), r = 2.6 * scene.dpr;
                gl.useProgram(p); useTexture(u.uTex, mask.tex); gl.uniform2f(u.uStep, r / W, r / H); gl.uniform4fv(u.uColor, premultiplied(scene.accent, 1)); drawQuad();
            }
            // Free buffers of objects that are gone.
            for (const map of [meshes, colors, lines]) for (const [k, v] of map) if (v.used !== frame) { gl.deleteBuffer(v.buffer); map.delete(k); }
            return !gl.isContextLost();
        },
        dispose() {
            for (const map of [meshes, colors, lines]) for (const v of map.values()) gl.deleteBuffer(v.buffer);
            for (const t of Object.values(targets)) { gl.deleteTexture(t.tex); gl.deleteFramebuffer(t.fbo); if (t.rb) gl.deleteRenderbuffer(t.rb); }
            for (const p of Object.values(programs)) gl.deleteProgram(p.p);
            if (quad) gl.deleteBuffer(quad);
            this.reset();
            const ext = gl.getExtension('WEBGL_lose_context');
            if (ext && !gl.isContextLost()) ext.loseContext();
        }
    };
}
const sceneKeyOf = parts => hashText(parts.map(p => p.shape.key + p.aff.m.join() + p.aff.t.join()).join('|'));

// Build plate lines for a scene. Finer lines appear as you zoom in.
function plateLinesFor(plate, view, light, grid, accent) {
    const w = plate.w / 2, d = plate.d / 2, id = plate.w + 'x' + plate.d, ink = light ? [0.22, 0.24, 0.42] : [1, 1, 1], out = [];
    const spacing = view.scaleAt(view.target), every = (step, skip) => () => {
        const s = [];
        for (let x = Math.ceil(-w / step) * step; x <= w; x += step) if (!skip || Math.round(x) % skip) s.push(x, -d, 0, x, d, 0);
        for (let y = Math.ceil(-d / step) * step; y <= d; y += step) if (!skip || Math.round(y) % skip) s.push(-w, y, 0, w, y, 0);
        return s;
    };
    if (grid) {
        const fine = clamp((spacing - 6) / 8, 0, 1), mid = clamp((spacing * 10 - 5) / 14, 0, 1);
        if (fine > 0) out.push({ key: 'fine' + id, build: every(1, 10), width: 1, color: ink, alpha: (light ? 0.10 : 0.07) * fine });
        if (mid > 0) out.push({ key: 'mid' + id, build: every(10, 50), width: 1, color: ink, alpha: (light ? 0.16 : 0.12) * mid });
        out.push({ key: 'major' + id, build: every(50), width: 1.2, color: ink, alpha: light ? 0.28 : 0.24 });
        out.push({ key: 'ax' + id, build: () => [0, 0, 0, w, 0, 0], width: 1.8, color: AXIS_RGB[0], alpha: 0.75 }, { key: 'ay' + id, build: () => [0, 0, 0, 0, d, 0], width: 1.8, color: AXIS_RGB[1], alpha: 0.75 });
    }
    out.push({ key: 'rim' + id, build: () => [-w, -d, 0, w, -d, 0, w, -d, 0, w, d, 0, w, d, 0, -w, d, 0, -w, d, 0, -w, -d, 0], width: 1.8, color: accent, alpha: 0.7 });
    return out;
}
const AXIS_COLORS = ['#f0506e', '#2fb573', '#3d8bff'], AXIS_RGB = AXIS_COLORS.map(parseColor);

/* ------------------------------------------------------ still pictures */
let stillGL = null;
function sharedGL() {
    if (typeof document === 'undefined') return null;
    if (stillGL && stillGL.lost()) stillGL = null;
    if (stillGL === null) stillGL = createGL(document.createElement('canvas')) || false;
    return stillGL || null;
}
function stillCamera(page, parts, w, h, margin) {
    const saved = page.camera || HOME, cam = { yaw: saved.yaw, pitch: saved.pitch, dist: 100, x: 0, y: 0, z: 0, ortho: !!saved.ortho }, b = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
    for (const p of parts) boundsOfPositions(p.shape.mesh.pos, p.aff, b);
    if (emptyBounds(b)) { b.min = [-page.plate.w / 2, -page.plate.d / 2, 0]; b.max = [page.plate.w / 2, page.plate.d / 2, 1]; }
    return { cam: fitCamera(cam, b, w, h, margin), bounds: b };
}
// Renders the objects of a page to a new canvas, in tiles, at twice the final resolution.
function renderStill(page, parts, W, H, options) {
    const out = document.createElement('canvas'), g = (out.width = W, out.height = H, out.getContext('2d')), { cam, bounds } = stillCamera(page, parts, W, H, options.margin || 0.86), plate = page.plate, view = viewOf(cam, W, H, sceneRadius(cam, plate, bounds));
    if (options.background) { g.fillStyle = options.background; g.fillRect(0, 0, W, H); }
    if (!parts.length) return out;
    const gl = sharedGL();
    let drawn = false;
    if (gl) {
        const c = centerOfBounds(bounds), s = sizeOfBounds(bounds), pad = 30, scene = { parts, plate: null, plateLines: [], shadow: options.shadow, ground: { x: c[0], y: c[1], w: s[0] + pad * 2, d: s[1] + pad * 2 }, background: null, light: true, dpr: 1, selected: null, accent: [0, 0, 0], sceneKey: sceneKeyOf(parts) }, T = 1024;
        try {
            drawn = true;
            for (let y = 0; y < H && drawn; y += T) for (let x = 0; x < W && drawn; x += T) {
                const w = Math.min(T, W - x), h = Math.min(T, H - y);
                if (gl.canvas.width !== w * 2 || gl.canvas.height !== h * 2) { gl.canvas.width = w * 2; gl.canvas.height = h * 2; }
                drawn = gl.draw(scene, view, w * 2, h * 2, { sx: W / w, sy: H / h, ox: (W - 2 * x - w) / w, oy: -(H - 2 * y - h) / h });
                if (drawn) { g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high'; g.drawImage(gl.canvas, 0, 0, w * 2, h * 2, x, y, w, h); }
            }
        } catch { drawn = false; }
        if (!drawn) { stillGL = false; g.clearRect(0, 0, W, H); if (options.background) g.fillRect(0, 0, W, H); }
    }
    if (!drawn) {
        const k = W * H > 6e6 ? 1 : 2, c = softwareSolids(parts, view, W * k, H * k, k);
        g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high'; g.drawImage(c, 0, 0, W, H);
    }
    return out;
}

/* -------------------------------------------------------------- export */
const EXPORTS = [
    { id: 'stl', label: 'STL', ext: 'stl', mime: 'model/stl', raster: false },
    { id: '3mf', label: '3MF', ext: '3mf', mime: 'model/3mf', raster: false },
    { id: 'obj', label: 'OBJ', ext: 'obj', mime: 'model/obj', raster: false },
    { id: 'glb', label: 'GLB', ext: 'glb', mime: 'model/gltf-binary', raster: false },
    { id: 'png', label: 'PNG', ext: 'png', mime: 'image/png', raster: true },
    { id: 'jpg', label: 'JPG', ext: 'jpg', mime: 'image/jpeg', raster: true },
    { id: 'webp', label: 'WebP', ext: 'webp', mime: 'image/webp', raster: true },
    { id: 'svg', label: 'SVG', ext: 'svg', mime: 'image/svg+xml', raster: false }
];
const escapeXML = s => String(s).replace(/[^\t\n\r\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu, '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const fixed = v => String(round(v, 1e5));
function objectName(o, index) { return (o.name || (o.type === 'text' && o.text ? o.text.replace(/\s+/g, ' ').trim() : '') || STRINGS[TYPES[o.type].label] || 'Object') + ' ' + (index + 1); }
// Triangles of each visible object in plate space.
function solidsOf(page, get, ids) {
    return visibleObjects(page, ids).map((o, i) => ({
        object: o, name: objectName(o, i),
        parts: flatten([o], get).filter(p => p.shape.triangles && !p.shape.missing).map(p => { const m = transformMesh(p.shape.mesh, p.aff); return { mesh: m, colors: p.palette, opacity: p.opacity, colorAt: f => p.palette[m.src && p.palette.length > 1 ? m.src[f] : 0] || p.palette[0] }; })
    })).filter(s => s.parts.length);
}
function writeSTL(solids) {
    let count = 0;
    for (const s of solids) for (const p of s.parts) count += p.mesh.tri.length / 3;
    const buffer = new ArrayBuffer(84 + count * 50), view = new DataView(buffer), head = 'OmniWrite Design, millimeters, Z up';
    for (let i = 0; i < head.length; i++) view.setUint8(i, head.charCodeAt(i));
    view.setUint32(80, count, true);
    let o = 84;
    for (const s of solids) for (const { mesh: { pos, tri } } of s.parts) for (let f = 0; f < tri.length; f += 3) {
        const v = [0, 1, 2].map(k => [0, 1, 2].map(a => Math.fround(pos[tri[f + k] * 3 + a]))), n = norm(cross(sub(v[1], v[0]), sub(v[2], v[0])));
        for (const q of [n, ...v]) for (const c of q) { view.setFloat32(o, c, true); o += 4; }
        o += 2;
    }
    return new Uint8Array(buffer);
}
function writeOBJ(solids, title) {
    const lines = ['# ' + String(title || 'OmniWrite Design').replace(/[\u0000-\u001f]/g, ' '), '# Units: millimeters, Z up'];
    let base = 1;
    for (const s of solids) {
        const name = s.name.replace(/[\u0000-\u0020\u007f#\\]+/g, '_');
        lines.push('o ' + name);
        s.parts.forEach((p, k) => {
            const { pos, tri } = p.mesh, groups = new Map();
            for (let f = 0; f < tri.length / 3; f++) { const c = p.colorAt(f), list = groups.get(c); if (list) list.push(f); else groups.set(c, [f]); }
            // Vertices are listed once, so the solid stays closed; a shared vertex takes the color of its first face.
            const tint = new Array(pos.length / 3);
            for (let i = 0; i < tri.length; i++) if (!tint[tri[i]]) tint[tri[i]] = p.colorAt((i / 3) | 0);
            for (let i = 0; i < pos.length; i += 3) { const c = parseColor(tint[i / 3] || p.colors[0]); lines.push('v ' + fixed(pos[i]) + ' ' + fixed(pos[i + 1]) + ' ' + fixed(pos[i + 2]) + ' ' + c.map(v => v.toFixed(4)).join(' ')); }
            for (const [color, list] of groups) {
                lines.push('g ' + name + (s.parts.length > 1 ? '_' + (k + 1) : '') + '_' + color.slice(1));
                for (const f of list) lines.push('f ' + (tri[f * 3] + base) + ' ' + (tri[f * 3 + 1] + base) + ' ' + (tri[f * 3 + 2] + base));
            }
            base += pos.length / 3;
        });
    }
    return lines.join('\n') + '\n';
}
const CRC = (() => { const t = new Uint32Array(256); for (let i = 0; i < 256; i++) { let c = i; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[i] = c >>> 0; } return t; })();
function crc32(bytes) { let c = 0xffffffff; for (let i = 0; i < bytes.length; i++) c = CRC[(c ^ bytes[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
// A ZIP archive without compression.
function writeZip(files) {
    const enc = new TextEncoder(), list = files.map(([name, text]) => ({ name: enc.encode(name), data: typeof text === 'string' ? enc.encode(text) : text })), size = list.reduce((s, f) => s + 76 + f.name.length * 2 + f.data.length, 22);
    const out = new Uint8Array(size), view = new DataView(out.buffer), DATE = 0x5a21;
    let o = 0;
    for (const f of list) {
        f.crc = crc32(f.data); f.at = o;
        view.setUint32(o, 0x04034b50, true); view.setUint16(o + 4, 20, true); view.setUint16(o + 6, 0x0800, true); view.setUint16(o + 12, DATE, true); view.setUint32(o + 14, f.crc, true); view.setUint32(o + 18, f.data.length, true); view.setUint32(o + 22, f.data.length, true); view.setUint16(o + 26, f.name.length, true);
        out.set(f.name, o + 30); out.set(f.data, o + 30 + f.name.length);
        o += 30 + f.name.length + f.data.length;
    }
    const start = o;
    for (const f of list) {
        view.setUint32(o, 0x02014b50, true); view.setUint16(o + 4, 20, true); view.setUint16(o + 6, 20, true); view.setUint16(o + 8, 0x0800, true); view.setUint16(o + 14, DATE, true); view.setUint32(o + 16, f.crc, true); view.setUint32(o + 20, f.data.length, true); view.setUint32(o + 24, f.data.length, true); view.setUint16(o + 28, f.name.length, true); view.setUint32(o + 42, f.at, true);
        out.set(f.name, o + 46);
        o += 46 + f.name.length;
    }
    view.setUint32(o, 0x06054b50, true); view.setUint16(o + 8, list.length, true); view.setUint16(o + 10, list.length, true); view.setUint32(o + 12, o - start, true); view.setUint32(o + 16, start, true);
    return out;
}
function write3MF(solids, page, title) {
    const colors = [], index = new Map(), xml = [], items = [];
    const colorId = c => { if (!index.has(c)) { index.set(c, colors.length); colors.push(c); } return index.get(c); };
    let id = 2;
    for (const s of solids) {
        const ids = [];
        for (const p of s.parts) {
            const { pos, tri } = p.mesh, main = colorId(p.colors[0]), v = [], t = [];
            for (let i = 0; i < pos.length; i += 3) v.push('<vertex x="' + fixed(pos[i]) + '" y="' + fixed(pos[i + 1]) + '" z="' + fixed(pos[i + 2]) + '"/>');
            for (let f = 0; f < tri.length / 3; f++) { const c = colorId(p.colorAt(f)); t.push('<triangle v1="' + tri[f * 3] + '" v2="' + tri[f * 3 + 1] + '" v3="' + tri[f * 3 + 2] + '"' + (c === main ? '' : ' pid="1" p1="' + c + '"') + '/>'); }
            xml.push('<object id="' + id + '" type="model" pid="1" pindex="' + main + '" name="' + escapeXML(s.name) + '"><mesh><vertices>' + v.join('') + '</vertices><triangles>' + t.join('') + '</triangles></mesh></object>');
            ids.push(id++);
        }
        if (ids.length > 1) { xml.push('<object id="' + id + '" type="model" name="' + escapeXML(s.name) + '"><components>' + ids.map(i => '<component objectid="' + i + '"/>').join('') + '</components></object>'); ids[0] = id++; }
        items.push('<item objectid="' + ids[0] + '" transform="1 0 0 0 1 0 0 0 1 ' + fixed(page.plate.w / 2) + ' ' + fixed(page.plate.d / 2) + ' 0"/>');
    }
    const model = '<?xml version="1.0" encoding="UTF-8"?>\n<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"><metadata name="Title">' + escapeXML(title || 'OmniWrite Design') + '</metadata><metadata name="Application">OmniWrite Design</metadata><resources>' +
        (colors.length ? '<basematerials id="1">' + colors.map(c => '<base name="' + c.toUpperCase() + '" displaycolor="' + c.toUpperCase() + 'FF"/>').join('') + '</basematerials>' : '') + xml.join('') + '</resources><build>' + items.join('') + '</build></model>';
    return writeZip([
        ['[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>'],
        ['_rels/.rels', '<?xml version="1.0" encoding="UTF-8"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>'],
        ['3D/3dmodel.model', model]
    ]);
}
function writeGLB(solids, title) {
    const chunks = [], json = { asset: { version: '2.0', generator: 'OmniWrite Design' }, scene: 0, scenes: [{ name: String(title || 'Design'), nodes: [] }], nodes: [], meshes: [], materials: [], accessors: [], bufferViews: [], buffers: [] }, materials = new Map();
    let size = 0;
    const addView = (array, target) => { const bytes = new Uint8Array(array.buffer, array.byteOffset, array.byteLength); json.bufferViews.push({ buffer: 0, byteOffset: size, byteLength: bytes.length, target }); chunks.push(bytes); size += bytes.length; return json.bufferViews.length - 1; };
    const material = (color, opacity) => {
        const key = color + opacity;
        if (!materials.has(key)) {
            const m = { name: color, pbrMetallicRoughness: { baseColorFactor: [...parseColor(color).map(c => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4), opacity], metallicFactor: 0, roughnessFactor: 0.55 } };
            if (opacity < 1) m.alphaMode = 'BLEND';
            materials.set(key, json.materials.push(m) - 1);
        }
        return materials.get(key);
    };
    for (const s of solids) {
        const primitives = [];
        for (const p of s.parts) {
            const draw = cornerData(p.mesh), groups = new Map(), nt = p.mesh.tri.length / 3;
            for (let f = 0; f < nt; f++) { if (draw.faceAreas[f] < 1e-12) continue; const c = p.colorAt(f), list = groups.get(c); if (list) list.push(f); else groups.set(c, [f]); }
            for (const [color, list] of groups) {
                const pos = [], nor = [], idx = new Uint32Array(list.length * 3), seen = new Map(), min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
                list.forEach((f, i) => {
                    for (let k = 0; k < 3; k++) {
                        const o = (f * 3 + k) * 6, d = draw.data, n = norm([d[o + 3], d[o + 5], -d[o + 4]]), key = p.mesh.tri[f * 3 + k] + '/' + n.map(v => Math.round(v * 1000)).join();
                        let at = seen.get(key);
                        if (at === undefined) {
                            at = pos.length / 3; seen.set(key, at);
                            // Millimeters with Z up become meters with Y up.
                            const q = [d[o] / 1000, d[o + 2] / 1000, -d[o + 1] / 1000].map(Math.fround);
                            pos.push(...q); nor.push(...n);
                            for (let a = 0; a < 3; a++) { min[a] = Math.min(min[a], q[a]); max[a] = Math.max(max[a], q[a]); }
                        }
                        idx[i * 3 + k] = at;
                    }
                });
                const P = json.accessors.push({ bufferView: addView(new Float32Array(pos), 34962), componentType: 5126, count: pos.length / 3, type: 'VEC3', min, max }) - 1;
                const N = json.accessors.push({ bufferView: addView(new Float32Array(nor), 34962), componentType: 5126, count: nor.length / 3, type: 'VEC3' }) - 1;
                const I = json.accessors.push({ bufferView: addView(idx, 34963), componentType: 5125, count: idx.length, type: 'SCALAR' }) - 1;
                primitives.push({ attributes: { POSITION: P, NORMAL: N }, indices: I, material: material(color, p.opacity), mode: 4 });
            }
        }
        if (!primitives.length) continue;
        json.meshes.push({ name: s.name, primitives });
        json.scenes[0].nodes.push(json.nodes.push({ name: s.name, mesh: json.meshes.length - 1 }) - 1);
    }
    // glTF does not allow empty lists.
    for (const k of ['meshes', 'materials', 'accessors', 'bufferViews', 'nodes']) if (!json[k].length) delete json[k];
    if (!json.scenes[0].nodes.length) delete json.scenes[0].nodes;
    if (size) json.buffers.push({ byteLength: size }); else delete json.buffers;
    let text = new TextEncoder().encode(JSON.stringify(json));
    const padded = new Uint8Array(Math.ceil(text.length / 4) * 4).fill(32);
    padded.set(text); text = padded;
    const out = new Uint8Array(20 + text.length + (size ? 8 + size : 0)), view = new DataView(out.buffer);
    view.setUint32(0, 0x46546c67, true); view.setUint32(4, 2, true); view.setUint32(8, out.length, true); view.setUint32(12, text.length, true); view.setUint32(16, 0x4e4f534a, true); out.set(text, 20);
    if (size) { let o = 20 + text.length; view.setUint32(o, size, true); view.setUint32(o + 4, 0x004e4942, true); o += 8; for (const c of chunks) { out.set(c, o); o += c.length; } }
    return out;
}

/* Shaded vector picture: flat areas become one path each, hidden ones are dropped, and the drawing order comes
 * from the surfaces actually seen behind each other at every sampled pixel instead of a guess by distance. */
// Joins overlapping solids, so that they meet along real edges.
function mergeParts(parts) {
    if (parts.length < 2 || parts.some(p => p.opacity < 1 || p.shape.missing) || parts.reduce((n, p) => n + p.shape.triangles, 0) > 150000) return parts;
    const palette = [];
    try {
        const mesh = unionAll(parts.map(p => {
            const m = snapMesh(transformMesh(p.shape.mesh, p.aff)), from = palette.length;
            palette.push(...p.palette);
            return { pos: m.pos, tri: m.tri, src: Uint32Array.from({ length: m.tri.length / 3 }, (_, i) => from + (m.src ? m.src[i] : 0)) };
        }));
        return [{ ...parts[0], shape: { key: 'merged', mesh, triangles: mesh.tri.length / 3 }, aff: IDENTITY, palette }];
    } catch { return parts; }
}
function writeSVG(page, parts, W, H, options) {
    parts = mergeParts(parts);
    const { cam, bounds } = stillCamera(page, parts, W, H, 0.86), view = viewOf(cam, W, H, sceneRadius(cam, page.plate, bounds)), list = collectTriangles(parts, view), n = list.count;
    const head = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + W + ' ' + H + '" width="' + W + '" height="' + H + '" role="img"><title>' + escapeXML(options.title || page.name || 'Design') + '</title>' + (options.background ? '<rect width="' + W + '" height="' + H + '" fill="' + options.background + '"/>' : '');
    // Join neighbors that share an edge, a plane, and a color.
    const parent = Int32Array.from({ length: n }, (_, i) => i), find = i => { while (parent[i] !== i) i = parent[i] = parent[parent[i]]; return i; }, edges = new Map();
    const hex = i => '#' + [0, 1, 2].map(k => list.rgb[i * 3 + k].toString(16).padStart(2, '0')).join('');
    const vertex = (i, k) => { const p = parts[list.part[i]], t = p.shape.mesh.tri, f = list.tri[i] * 3, flip = det3(p.aff.m) < 0; return t[f + (k && flip ? 3 - k : k)]; };
    for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) {
        const a = vertex(i, k), b = vertex(i, (k + 1) % 3), key = list.part[i] + '/' + (a < b ? a + '/' + b : b + '/' + a), other = edges.get(key);
        if (other === undefined) edges.set(key, i);
        else if (dot(list.normal[i], list.normal[other]) > 0.999999 && hex(i) === hex(other)) parent[find(i)] = find(other);
    }
    const groups = new Map();
    for (let i = 0; i < n; i++) { const r = find(i); if (groups.has(r)) groups.get(r).push(i); else groups.set(r, [i]); }
    const faces = [...groups.values()], scale = Math.min(1, 900 / Math.max(W, H)), w = Math.max(1, Math.round(W * scale)), h = Math.max(1, Math.round(H * scale));
    const headAt = new Int32Array(w * h).fill(-1), next = [], face = [], depth = [];
    const put = (g, p, z) => { next.push(headAt[p]); headAt[p] = face.length; face.push(g); depth.push(z); };
    const mean = new Float64Array(faces.length);
    faces.forEach((tris, g) => {
        const before = face.length;
        let sum = 0;
        for (const i of tris) { rasterize(list.xy, list.z, i, scale, w, h, (p, z) => put(g, p, z)); sum += (list.z[i * 3] + list.z[i * 3 + 1] + list.z[i * 3 + 2]) / 3; }
        mean[g] = sum / tris.length;
        // Too small to cover a pixel center: sample the middle instead.
        if (face.length === before) for (const i of tris) { const x = Math.floor((list.xy[i * 6] + list.xy[i * 6 + 2] + list.xy[i * 6 + 4]) / 3 * scale), y = Math.floor((list.xy[i * 6 + 1] + list.xy[i * 6 + 3] + list.xy[i * 6 + 5]) / 3 * scale); if (x >= 0 && y >= 0 && x < w && y < h) put(g, y * w + x, (list.z[i * 3] + list.z[i * 3 + 1] + list.z[i * 3 + 2]) / 3); }
    });
    const opaque = faces.map(t => parts[list.part[t[0]]].opacity >= 1), seen = new Uint8Array(faces.length), votes = new Map(), N = faces.length;
    for (let p = 0; p < headAt.length; p++) {
        const stack = [];
        for (let i = headAt[p]; i >= 0; i = next[i]) stack.push(i);
        if (!stack.length) continue;
        stack.sort((a, b) => depth[b] - depth[a]);
        let last = -1;
        const slack = view.ortho ? 0.05 : Math.abs(depth[stack[0]]) * 2e-4;
        for (const i of stack) {
            seen[face[i]] = 1;
            if (last >= 0 && face[last] !== face[i] && depth[last] - depth[i] > slack * 0.2) { const key = face[i] * N + face[last]; votes.set(key, (votes.get(key) || 0) + 1); }
            if (opaque[face[i]] && depth[stack[0]] - depth[i] >= slack) break;
            last = i;
        }
    }
    const after = new Map(), waiting = new Int32Array(N);
    for (const [key, count] of votes) { const back = Math.floor(key / N), front = key % N; if (count > (votes.get(front * N + back) || 0) || (count === votes.get(front * N + back) && back < front)) { if (after.has(back)) after.get(back).push(front); else after.set(back, [front]); waiting[front]++; } }
    // Back to front: always take the farthest face that has nothing left behind it.
    const heap = [], less = (a, b) => mean[a] < mean[b] || (mean[a] === mean[b] && a < b);
    const push = v => { let i = heap.push(v) - 1; while (i) { const p = (i - 1) >> 1; if (!less(heap[i], heap[p])) break; [heap[i], heap[p]] = [heap[p], heap[i]]; i = p; } };
    const pop = () => { const top = heap[0], end = heap.pop(); if (heap.length) { heap[0] = end; let i = 0; for (;;) { let c = i * 2 + 1; if (c >= heap.length) break; if (c + 1 < heap.length && less(heap[c + 1], heap[c])) c++; if (!less(heap[c], heap[i])) break; [heap[i], heap[c]] = [heap[c], heap[i]]; i = c; } } return top; };
    const visible = faces.map((f, g) => g).filter(g => seen[g]), done = new Uint8Array(N), order = [], fallback = visible.slice().sort((a, b) => mean[a] - mean[b]);
    for (const g of visible) if (!waiting[g]) push(g);
    for (let f = 0; order.length < visible.length;) {
        let g;
        if (heap.length) g = pop(); else { while (done[fallback[f]]) f++; g = fallback[f]; }
        if (done[g]) continue;
        done[g] = 1; order.push(g);
        for (const o of after.get(g) || []) if (--waiting[o] === 0 && !done[o]) push(o);
    }
    const body = order.map(g => {
        // The outline is every edge used by only one triangle of the face.
        const tris = faces[g], rim = new Map(), at = new Map();
        for (const i of tris) for (let k = 0; k < 3; k++) {
            const a = vertex(i, k), b = vertex(i, (k + 1) % 3);
            at.set(a, round(list.xy[i * 6 + k * 2], 100) + ' ' + round(list.xy[i * 6 + k * 2 + 1], 100));
            const back = rim.get(b), j = back ? back.indexOf(a) : -1;
            if (j >= 0) back.splice(j, 1); else if (rim.has(a)) rim.get(a).push(b); else rim.set(a, [b]);
        }
        let d = '';
        for (const [first, out] of rim) while (out.length) {
            let v = first, path = '';
            do { path += (path ? 'L' : 'M') + at.get(v); const o = rim.get(v); if (!o || !o.length) break; v = o.pop(); } while (v !== first);
            d += path + 'Z';
        }
        const c = hex(tris[0]), o = parts[list.part[tris[0]]].opacity;
        return '<path d="' + d + '" fill="' + c + '"' + (o < 1 ? ' fill-opacity="' + round(o, 100) + '"' : ' stroke="' + c + '"') + '/>';
    });
    return head + '<g fill-rule="evenodd" stroke-width="0.8" stroke-linejoin="round">' + body.join('') + '</g></svg>';
}
function canvasBlob(canvas, mime, quality) {
    return new Promise((done, fail) => canvas.toBlob(b => b ? done(b) : fail(new Error('Could not create the image')), mime, quality));
}
async function exportPage(rawPage, options) {
    const o = options || {}, format = String(o.format || '').toLowerCase(), info = EXPORTS.find(e => e.id === format), page = normalizePage(rawPage), get = lookup(o.assets);
    if (!info) throw new Error('Unknown format: ' + format);
    await loadFonts(page.objects);
    const title = o.title || page.name, wrap = data => new Blob([data], { type: info.mime });
    if (!info.raster && format !== 'svg') {
        const solids = solidsOf(page, get, o.ids);
        return wrap(format === 'stl' ? writeSTL(solids) : format === 'obj' ? writeOBJ(solids, title) : format === '3mf' ? write3MF(solids, page, title) : writeGLB(solids, title));
    }
    const parts = flatten(visibleObjects(page, o.ids), get), background = o.transparent && format !== 'jpg' ? null : page.background === 'auto' ? '#f3f4fb' : page.background;
    if (format === 'svg') return wrap(writeSVG(page, parts, 1600, 1200, { title, background }));
    const scale = num(o.scale, 1, 0.05, 10), canvas = renderStill(page, parts, Math.round(1600 * scale), Math.round(1200 * scale), { background, shadow: !!background });
    return canvasBlob(canvas, info.mime, format === 'png' ? undefined : 0.92);
}
async function thumbnail(rawPage, assets, maxWidth, maxHeight) {
    const page = normalizePage(rawPage);
    await loadFonts(page.objects);
    const W = Math.max(1, Math.round(Math.min(num(maxWidth, 320, 1, 8192), num(maxHeight, 240, 1, 8192) * 4 / 3))), H = Math.max(1, Math.round(W * 3 / 4));
    return renderStill({ ...page, camera: undefined }, flatten(visibleObjects(page), lookup(assets)), W, H, { background: page.background === 'auto' ? '#f3f4fb' : page.background, shadow: true, margin: 0.84 });
}

/* ----------------------------------------------------------- templates */
// make('box', { x, y, b: bottom, w, d, h, ... }) builds an object from its bottom height.
function builder() {
    let n = 0;
    const id = () => 'o' + (++n);
    const make = (type, p) => {
        const { b, ...rest } = p, t = TYPES[type], h = rest.h !== undefined ? rest.h : t.size ? t.size[2] : 3, o = { id: id(), type, x: 0, y: 0, rx: 0, ry: 0, rz: 0, ...rest };
        if (t.size || type === 'text' || type === 'extrude') { o.h = h; o.z = rest.z !== undefined ? rest.z : (b || 0) + h / 2; }
        return o;
    };
    const join = (type, children, p) => ({ id: id(), type, x: 0, y: 0, z: 0, rx: 0, ry: 0, rz: 0, children, ...p });
    return { make, cut: (children, p) => join('bool', children, { op: 'subtract', ...p }), fuse: (children, p) => join('bool', children, { op: 'union', ...p }), group: (children, p) => join('group', children, p) };
}
const TEMPLATES = [
    { id: 'name-tag', icon: 'badge', titleKey: 'design_tpl_name_tag', build() {
        const { make, cut } = builder();
        return { objects: [
            cut([make('plate', { w: 90, d: 34, h: 3, radius: 9, segs: 64, color: '#4b2fd6' }), make('plate', { w: 84, d: 28, h: 2, radius: 6.5, segs: 64, b: 2.2, color: '#4b2fd6' }), make('cylinder', { w: 5, d: 5, h: 10, x: -37, b: -2, color: '#4b2fd6' })]),
            make('tube', { w: 9, d: 9, h: 3.4, wall: 2, x: -37, color: '#ffc233' }),
            make('text', { text: 'Alex', font: UI_FONT, h: 2, b: 2, x: 3, color: '#ffffff', size: 22 }),
            make('star', { w: 9, d: 9, h: 2, b: 2, x: 34, color: '#ffc233' })
        ] };
    } },
    { id: 'key-tag', icon: 'key', titleKey: 'design_tpl_key_tag', build() {
        const { make, cut } = builder();
        return { objects: [
            cut([make('plate', { w: 62, d: 28, h: 3, radius: 14, segs: 96, color: '#f0386b' }), make('cylinder', { w: 7, d: 7, h: 12, x: -22, b: -3, color: '#f0386b' })]),
            make('ring', { w: 13, d: 13, h: 2, wall: 2, b: 2.4, x: -22, segs: 64, color: '#ffffff' }),
            make('text', { text: 'HOME', font: UI_FONT, h: 1.6, b: 2.8, x: 7.5, color: '#ffffff', size: 10.5 })
        ] };
    } },
    { id: 'phone-stand', icon: 'smartphone', titleKey: 'design_tpl_phone_stand', build() {
        const { make, cut } = builder(), c = '#8f5cff';
        // Side profile (front to back, up), 70 mm wide.
        const body = { ...make('extrude', { h: 70, color: c, z: 0 }), contours: [[[-42, 0], [44, 0], [44, 6], [30, 6], [8, 74], [1, 74], [-20, 12], [-34, 12], [-34, 20], [-42, 20]]], rx: 90, rz: 90 };
        return { objects: [cut([body, make('box', { w: 14, d: 32, h: 40, radius: 3, y: -32, b: 5, color: c }), make('capsule', { w: 34, d: 34, h: 80, rx: 90, y: 10, z: 36, color: c })])] };
    } },
    { id: 'pen-cup', icon: 'ink_pen', titleKey: 'design_tpl_pen_cup', build() {
        const { make, cut } = builder(), c = '#16b8a6';
        return { objects: [cut([
            make('box', { w: 90, d: 64, h: 92, radius: 8, x: 0, color: c }),
            make('box', { w: 50, d: 56, h: 110, radius: 5, x: -16, b: 3, color: c }), make('box', { w: 27, d: 26, h: 90, radius: 5, x: 26.5, y: 14.5, b: 38, color: c }), make('box', { w: 27, d: 26, h: 90, radius: 5, x: 26.5, y: -14.5, b: 58, color: c }),
            make('box', { w: 60, d: 90, h: 40, radius: 6, x: 42, y: -62, b: 74, color: c })
        ])] };
    } },
    { id: 'gear', icon: 'settings', titleKey: 'design_gear', build() {
        const { make, cut, group } = builder(), hole = (r, n, size) => Array.from({ length: n }, (_, i) => { const [s, c] = sinCos(i * 360 / n); return make('cylinder', { w: size, d: size, h: 30, b: -5, x: round(r * c), y: round(r * s) }); });
        const wheel = (d, teeth, holes, color, x, y, rz) => group([cut([make('gear', { w: d, d, h: 10, teeth, hole: 0, color }), ...hole(d * 0.27, holes, d * 0.17), make('cylinder', { w: 8, d: 8, h: 30, b: -5 })]), make('tube', { w: 16, d: 16, h: 14, wall: 4, color })], { x, y, rz });
        return { objects: [wheel(72, 24, 6, '#5f7cff', -26, 0, 0), wheel(42, 13, 4, '#ff9f2e', 28.5, 0, 180 / 13)] };
    } },
    { id: 'trophy', icon: 'emoji_events', titleKey: 'design_tpl_trophy', build() {
        const { make, cut } = builder(), gold = '#f2b705';
        return { objects: [
            make('box', { w: 50, d: 50, h: 14, radius: 3, color: '#3b3f52' }), make('box', { w: 38, d: 38, h: 6, radius: 2, b: 13, color: '#3b3f52' }),
            make('cone', { w: 30, d: 30, h: 10, top: 30, b: 18, color: gold }), make('cylinder', { w: 9, d: 9, h: 14, b: 26, color: gold }), make('sphere', { w: 14, d: 14, h: 10, b: 30, color: gold }),
            ...[-1, 1].map(s => make('torus', { w: 30, d: 26, h: 5, rx: 90, x: s * 21, z: 66, color: gold })),
            cut([make('halfsphere', { w: 50, d: 50, h: 46, b: 38, rx: 180, color: gold, segs: 96 }), make('halfsphere', { w: 44, d: 44, h: 42, b: 43, rx: 180, color: gold, segs: 96 })]),
            make('ring', { w: 53, d: 53, h: 4, wall: 4.5, b: 81, color: gold }),
            make('star', { w: 20, d: 20, h: 5, rx: 90, y: -24, z: 66, color: '#fff3c4' })
        ] };
    } },
    { id: 'dice', icon: 'casino', titleKey: 'design_tpl_dice', build() {
        const { make, cut } = builder(), pips = [], half = 12, g = 6, faces = { 1: [[0, 0]], 2: [[-1, -1], [1, 1]], 3: [[-1, -1], [0, 0], [1, 1]], 4: [[-1, -1], [1, -1], [-1, 1], [1, 1]], 5: [[-1, -1], [1, -1], [0, 0], [-1, 1], [1, 1]], 6: [[-1, -1], [-1, 0], [-1, 1], [1, -1], [1, 0], [1, 1]] };
        const at = { 1: (u, v) => [u, v, half], 6: (u, v) => [u, v, -half], 2: (u, v) => [u, -half, v], 5: (u, v) => [u, half, v], 3: (u, v) => [half, u, v], 4: (u, v) => [-half, u, v] };
        for (let n = 1; n <= 6; n++) for (const [u, v] of faces[n]) { const [x, y, z] = at[n](u * g, v * g), s = n === 1 ? 6.4 : 4.8; pips.push(make('sphere', { x, y, z: z + half, w: s, d: s, h: s, segs: 32, color: '#ffffff' })); }
        return { objects: [cut([make('box', { w: 24, d: 24, h: 24, radius: 3.5, segs: 48, color: '#e5383b' }), ...pips], { cutColor: true })] };
    } },
    { id: 'planter', icon: 'potted_plant', titleKey: 'design_tpl_planter', build() {
        const { make, cut } = builder(), drain = [[0, 0], [16, 0], [-16, 0], [0, 16], [0, -16]].map(([x, y]) => make('cylinder', { w: 6, d: 6, h: 20, b: -5, x, y }));
        return { objects: [
            cut([make('vase', { w: 92, d: 92, h: 78, b: 8, wall: 2.6, waves: 12, twist: 45, top: 125, segs: 144, color: '#e07a5f' }), ...drain]),
            cut([make('cylinder', { w: 92, d: 92, h: 8, segs: 96, color: '#81b29a' }), make('cylinder', { w: 84, d: 84, h: 12, b: 2.4, segs: 96 })]),
            ...[45, 135, 225, 315].map(a => { const [s, c] = sinCos(a); return make('box', { w: 7, d: 7, h: 7, b: 1.2, x: round(24 * c), y: round(24 * s), rz: a, color: '#81b29a' }); })
        ] };
    } },
    { id: 'coaster', icon: 'local_cafe', titleKey: 'design_tpl_coaster', build() {
        const { make, cut } = builder(), rays = Array.from({ length: 12 }, (_, i) => { const [s, c] = sinCos(i * 30); return make('capsule', { w: 5, d: 4, h: 22, ry: 90, rz: i * 30, x: round(26 * c), y: round(26 * s), z: 5, segs: 24, color: '#ffd9a0' }); });
        return { objects: [cut([make('cylinder', { w: 94, d: 94, h: 5, segs: 128, color: '#d9793d' }), make('cylinder', { w: 86, d: 86, h: 4, b: 3.4, segs: 128, color: '#ffd9a0' }), ...rays.map(r => ({ ...r, z: 3.6 })), make('sphere', { w: 18, d: 18, h: 4, z: 3.4, color: '#ffd9a0' })], { cutColor: true })] };
    } },
    { id: 'bracket', icon: 'architecture', titleKey: 'design_tpl_bracket', build() {
        const { make, cut, fuse } = builder(), c = '#5f7cff', screw = p => make('cylinder', { w: 5, d: 5, h: 20, ...p }), sink = p => make('cone', { w: 10, d: 10, h: 3, top: 50, ...p });
        return { objects: [cut([
            fuse([make('plate', { w: 40, d: 60, h: 5, radius: 5, color: c }), make('plate', { w: 40, d: 55, h: 5, radius: 5, rx: 90, y: 27.5, z: 27.5, color: c }), make('box', { w: 40, d: 5, h: 8, y: 27.5, color: c }),
                ...[-1, 1].map(s => make('wedge', { w: 4, d: 34, h: 34, x: s * 18, y: 10, b: 3, color: c }))]),
            ...[-1, 1].flatMap(s => [screw({ x: s * 8, y: -17, b: -5 }), sink({ x: s * 8, y: -17, b: 2.1, rx: 180 }), screw({ x: s * 8, y: 27, z: 41, rx: 90 }), sink({ x: s * 8, y: 26.4, z: 41, rx: 90, ry: 0 })])
        ])] };
    } },
    { id: 'puzzle-cube', icon: 'extension', titleKey: 'design_tpl_puzzle_cube', build() {
        const { make, fuse } = builder(), S = 14, pieces = [
            ['#e5383b', [[0, 0, 0], [1, 0, 0], [2, 0, 0], [0, 1, 0]]], ['#ff9f2e', [[0, 0, 0], [1, 0, 0], [2, 0, 0], [1, 1, 0]]], ['#ffd23f', [[0, 0, 0], [1, 0, 0], [1, 1, 0], [2, 1, 0]]],
            ['#3fae5a', [[0, 0, 0], [1, 0, 0], [0, 1, 0]]], ['#2f9bff', [[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1]]], ['#8f5cff', [[0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 0, 1]]], ['#ff5c8a', [[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 1, 1]]]
        ], spots = [[-66, 24], [-14, 24], [38, 24], [-66, -28], [-28, -28], [10, -28], [48, -28]];
        return { objects: pieces.map(([color, cells], i) => fuse(cells.map(([x, y, z]) => make('box', { w: S, d: S, h: S, x: spots[i][0] + x * S, y: spots[i][1] + y * S, b: z * S, color })))) };
    } },
    { id: 'rocket', icon: 'rocket_launch', titleKey: 'design_tpl_rocket', build() {
        const { make } = builder(), white = '#eef1f8', red = '#e5383b', fins = Array.from({ length: 4 }, (_, i) => { const a = i * 90, [s, c] = sinCos(a); return { ...make('extrude', { h: 3.4, color: red, z: 0 }), contours: [[[0, 0], [16, 0], [18, 6], [8, 32], [0, 40]]], rx: 90, rz: a, x: round(12 * c), y: round(12 * s) }; });
        return { objects: [
            make('cylinder', { w: 34, d: 34, h: 58, b: 10, color: white }), make('cone', { w: 34, d: 34, h: 34, top: 8, b: 68, color: red }), make('sphere', { w: 5, d: 5, h: 5, b: 99, color: red }),
            make('cone', { w: 24, d: 24, h: 10, top: 85, color: '#3b3f52' }), make('ring', { w: 36, d: 36, h: 4, wall: 3, b: 24, color: red }), ...fins,
            make('cylinder', { w: 15, d: 15, h: 6, rx: 90, y: -16, z: 52, color: '#3b3f52' }), make('cylinder', { w: 11, d: 11, h: 7, rx: 90, y: -16, z: 52, color: '#7fd0ff' })
        ] };
    } },
    { id: 'snowman', icon: 'ac_unit', titleKey: 'design_tpl_snowman', build() {
        const { make, cut } = builder(), snow = '#f4f7ff', coal = '#2b2d42', dot3 = (x, z, r, y) => make('sphere', { w: r, d: r, h: r, x, y, z, color: coal, segs: 24 });
        return { objects: [
            cut([make('sphere', { w: 44, d: 44, h: 42, b: -3, color: snow }), make('box', { w: 80, d: 80, h: 20, b: -20, color: snow })]), make('sphere', { w: 32, d: 32, h: 30, b: 33, color: snow }), make('sphere', { w: 24, d: 24, h: 23, b: 58, color: snow }),
            make('torus', { w: 25, d: 25, h: 5, b: 58, color: '#e5383b' }), make('box', { w: 5, d: 3.5, h: 16, x: 7, y: -14.4, b: 45, radius: 1, ry: 12, color: '#e5383b' }),
            make('cylinder', { w: 28, d: 28, h: 2.4, b: 77.4, color: coal }), make('cylinder', { w: 18, d: 18, h: 15, b: 78, color: coal }), make('cylinder', { w: 18.6, d: 18.6, h: 3, b: 79.8, color: '#e5383b' }),
            make('cone', { w: 4.4, d: 4.4, h: 12, top: 12, rx: 90, y: -16, z: 69, color: '#ff8c2e' }), dot3(-4.2, 73, 2.8, -10.4), dot3(4.2, 73, 2.8, -10.4), dot3(0, 53, 2.8, -15.4), dot3(0, 46, 2.8, -15.8), dot3(0, 27, 3, -20.6)
        ] };
    } },
    { id: 'house', icon: 'house', titleKey: 'design_tpl_house', build() {
        const { make, cut } = builder(), wall = '#f3dfc1', roof = '#c8553d', wood = '#7a4a2b', glass = '#8ecae6';
        return { objects: [
            make('plate', { w: 90, d: 76, h: 3, radius: 8, color: '#6cbf6c' }),
            cut([make('box', { w: 60, d: 46, h: 34, b: 2.6, color: wall }), make('box', { w: 12, d: 3, h: 20, y: -23, x: 0, b: 2.6, color: wood }), ...[-19, 19].map(x => make('box', { w: 12, d: 3, h: 11, x, y: -23, b: 16, color: glass })), ...[-1, 1].flatMap(s => [-10, 10].map(y => make('box', { w: 3, d: 11, h: 11, x: s * 30, y, b: 16, color: glass })))], { cutColor: true }),
            { ...make('extrude', { h: 68, color: roof, z: 0 }), contours: [[[-28, 0], [28, 0], [28, 2], [0, 27], [-28, 2]]], rx: 90, rz: 90, z: 36 },
            make('box', { w: 9, d: 9, h: 24, x: 17, y: 8, b: 42, color: '#a44a3f' }), make('box', { w: 11, d: 11, h: 3, x: 17, y: 8, b: 65, radius: 0.6, color: wall }),
            make('sphere', { w: 2.6, d: 2.6, h: 2.6, x: 3.6, y: -22, z: 12, segs: 24, color: '#ffc233' }), make('plate', { w: 12, d: 16, h: 1.2, radius: 1, y: -29.6, b: 2.6, color: '#cbb79a' }),
            ...[[-36, -26], [36, -26]].flatMap(([x, y]) => [make('cylinder', { w: 3, d: 3, h: 7, x, y, b: 2, color: wood }), make('cone', { w: 13, d: 13, h: 20, top: 6, x, y, b: 7, color: '#2f8f4e' })])
        ] };
    } },
    { id: 'pawn', icon: 'chess', titleKey: 'design_tpl_pawn', build() {
        const { make, fuse } = builder(), c = '#e9dcc3';
        return { objects: [fuse([
            make('cylinder', { w: 32, d: 32, h: 5, segs: 96, color: c }), make('torus', { w: 32, d: 32, h: 5, b: 3.4, segs: 96, color: c }), make('cone', { w: 27, d: 27, h: 6, top: 74, b: 5.6, segs: 96, color: c }),
            make('cone', { w: 20, d: 20, h: 27, top: 52, b: 11, segs: 96, color: c }), make('torus', { w: 19, d: 19, h: 4, b: 35.6, segs: 96, color: c }), make('cylinder', { w: 15.5, d: 15.5, h: 4, b: 35.6, segs: 96, color: c }), make('sphere', { w: 19, d: 19, h: 19, b: 37.4, segs: 96, color: c })
        ])] };
    } }
];

/* --------------------------------------------------------------- stage */
const TOOLS = [
    { id: 'select', icon: 'arrow_selector_tool', labelKey: 'design_select' },
    { id: 'move', icon: 'open_with', labelKey: 'design_move' },
    { id: 'rotate', icon: '3d_rotation', labelKey: 'design_rotate' },
    { id: 'scale', icon: 'open_in_full', labelKey: 'design_scale' },
    { id: 'pan', icon: 'pan_tool', labelKey: 'design_pan' }
];
const VIEWS = [
    { id: 'view-home', icon: 'home', labelKey: 'design_view_home' }, { id: 'view-top', icon: 'border_top', labelKey: 'design_view_top' },
    { id: 'view-front', icon: 'border_bottom', labelKey: 'design_view_front' }, { id: 'view-right', icon: 'border_right', labelKey: 'design_view_right' },
    { id: 'view-perspective', icon: 'view_in_ar', labelKey: 'design_perspective' }
];
const ACTIONS = [
    { id: 'union', icon: 'join_full', labelKey: 'design_union' }, { id: 'subtract', icon: 'join_left', labelKey: 'design_subtract' }, { id: 'intersect', icon: 'join_inner', labelKey: 'design_intersect' }, { id: 'separate', icon: 'layers_clear', labelKey: 'design_separate' },
    { id: 'drop', icon: 'vertical_align_bottom', labelKey: 'design_drop_plate' }, { id: 'center', icon: 'filter_center_focus', labelKey: 'design_center_plate' }, { id: 'lay-flat', icon: 'landscape', labelKey: 'design_lay_flat' },
    { id: 'mirror-x', icon: 'flip', labelKey: 'design_mirror_x' }, { id: 'mirror-y', icon: 'flip', labelKey: 'design_mirror_y' }, { id: 'mirror-z', icon: 'flip', labelKey: 'design_mirror_z' },
    { id: 'lock', icon: 'lock', labelKey: 'design_lock' }, { id: 'unlock', icon: 'lock_open', labelKey: 'design_unlock' }, { id: 'arrange', icon: 'grid_view', labelKey: 'design_arrange' }, ...VIEWS
];
const MM_FIELDS = Object.keys(FIELDS).filter(f => FIELDS[f][5] === 'mm');
const TRANSFORM = ['x', 'y', 'z', 'w', 'd', 'h', 'rx', 'ry', 'rz', 'fx', 'fy', 'fz', ...MM_FIELDS];
const CSS = `.omni-design-3d{position:absolute;inset:0;overflow:hidden;outline:none;-webkit-user-select:none;user-select:none;-webkit-touch-callout:none;font:400 18px/1.35 'Munetios UI v4 Font',sans-serif;color:var(--mu-text,#1d2433)}
.omni-design-3d canvas{position:absolute;left:0;top:0;width:100%;height:100%;display:block}
.omni-design-3d .od3-surface{touch-action:none}
.omni-design-3d .od3-views{position:absolute;top:16px;right:16px;display:flex;flex-direction:column;gap:2px;padding:4px;border-radius:999px;background:var(--mu-glass,rgba(255,255,255,.4));border:1px solid var(--mu-border,rgba(29,36,51,.11));-webkit-backdrop-filter:blur(2px);backdrop-filter:blur(2px);box-shadow:var(--mu-shadow,0 12px 30px rgba(86,104,150,.14))}
.omni-design-3d.od3-short .od3-views{flex-direction:row}
.omni-design-3d .od3-view{appearance:none;box-sizing:border-box;width:48px;height:48px;margin:0;padding:0;border:0;border-radius:50%;background:transparent;color:var(--mu-icon,#3a4157);display:grid;place-items:center;cursor:pointer;font:inherit;transition:background-color .16s ease;-webkit-tap-highlight-color:transparent}
.omni-design-3d .od3-view:hover{background:var(--mu-hover,rgba(29,36,51,.06))}
.omni-design-3d .od3-view[aria-pressed=true]{background:var(--mu-current-bg,rgba(109,74,255,.13));color:var(--mu-current-text,#4b2fd6)}
.omni-design-3d .od3-view:focus-visible{outline:2px solid var(--mu-accent,#8f5cff);outline-offset:-2px}
.omni-design-3d .od3-icon{font:normal 400 24px/1 'Material Symbols Rounded';letter-spacing:normal;text-transform:none;white-space:nowrap;direction:ltr;font-feature-settings:'liga';-webkit-font-smoothing:antialiased;width:24px;height:24px;overflow:hidden}
.omni-design-3d .od3-readout{position:absolute;left:0;top:0;padding:6px 16px;border-radius:999px;white-space:pre;direction:ltr;pointer-events:none;background:var(--mu-glass,rgba(255,255,255,.5));border:1px solid var(--mu-border,rgba(29,36,51,.11));-webkit-backdrop-filter:blur(2px);backdrop-filter:blur(2px);color:var(--mu-text,#1d2433);font-size:18px;font-weight:400}
.omni-design-3d [hidden]{display:none!important}
@media (prefers-reduced-motion:reduce){.omni-design-3d .od3-view{transition:none}}`;
const mmText = v => String(round(v, 100));

function createStage(host, ctx) {
    const doc = host.ownerDocument, win = doc.defaultView, get = id => ctx.asset(id), t = (k, v) => ctx.t(k, v), readOnly = () => !!ctx.readOnly();
    const make = (tag, cls, parent) => { const e = doc.createElement(tag); if (cls) e.className = cls; if (parent) parent.append(e); return e; };
    const root = make('div', 'omni-design-3d');
    make('style', '', root).textContent = CSS;
    let solidCanvas = make('canvas', 'od3-solid', root);
    const surface = make('canvas', 'od3-surface', root), readout = make('div', 'od3-readout', root), controls = make('div', 'od3-views', root);
    root.tabIndex = -1;
    surface.setAttribute('role', 'img');
    solidCanvas.setAttribute('aria-hidden', 'true');
    readout.hidden = true;
    const viewButtons = VIEWS.map(v => {
        const b = make('button', 'od3-view', controls), i = make('span', 'od3-icon', b);
        b.type = 'button'; i.textContent = v.icon; i.setAttribute('aria-hidden', 'true'); i.setAttribute('translate', 'no');
        b.addEventListener('click', () => runAction(v.id));
        return b;
    });
    host.append(root);

    let page = createPage({}), selection = [], tool = 'select', cam = null, goal = null, cameraTouched = false, active = true, destroyed = false, W = 0, H = 0, dpr = 1, raf = 0, tween = null;
    let gl = createGL(solidCanvas), software = !gl, glCanvas = solidCanvas, waitingForContext = false, view = null, drag = null, hover = null, keepRatio = false, liveBase = null, lastContextMenu = 0, longPress = 0, hoverFrame = 0, listening = false, dprQuery = null;
    const pointers = new Map(), G = surface.getContext('2d'), probe = doc.createElement('canvas').getContext('2d');

    /* objects */
    const byId = id => page.objects.find(o => o.id === id);
    const selected = () => selection.map(byId).filter(Boolean);
    const editable = () => selected().filter(o => !o.locked && !o.hidden && o.w !== undefined);
    const rootIdOf = id => { const has = o => o.id === id || (o.children && o.children.some(has)), o = page.objects.find(has); return o && o.id; };
    const findDeep = (id, list = page.objects) => { for (const o of list) { if (o.id === id) return { object: o, list }; const q = o.children && findDeep(id, o.children); if (q) return q; } return null; };
    const allIds = () => { const ids = new Set(), add = o => { ids.add(o.id); if (o.children) o.children.forEach(add); }; page.objects.forEach(add); return ids; };
    const adopt = raw => { const strip = o => { if (!isObject(o)) return o; const c = { ...o }; delete c.id; if (Array.isArray(c.children)) c.children = c.children.map(strip); return c; }; return normalizeObject(strip(raw), allIds(), 0); };
    const commit = () => { liveBase = null; ctx.commit(); render(); };
    const sameIds = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
    function setSelection(ids, silent) {
        const next = [...new Set(ids.map(rootIdOf).filter(Boolean))], changed = !sameIds(next, selection);
        selection = next;
        if (changed) { liveBase = null; if (!silent) ctx.selectionChanged(); }
        render();
        return changed;
    }
    const resolveAll = () => { for (const o of page.objects) resolve(o, get); };
    const bottomOf = o => worldBounds(o, get).min[2];
    const settle = (o, bottom) => { o.z = round(o.z + bottom - bottomOf(o)); };

    /* camera */
    const contentBounds = () => { const list = page.objects.filter(o => !o.hidden); return list.length ? boundsOfAll(list, get) : null; };
    const plateBounds = () => ({ min: [-page.plate.w / 2, -page.plate.d / 2, 0], max: [page.plate.w / 2, page.plate.d / 2, 1] });
    const roomy = b => { const c = centerOfBounds(b), s = sizeOfBounds(b), pad = Math.max(...s, 20) * 0.22, hw = Math.max(s[0] / 2 + pad, 50), hd = Math.max(s[1] / 2 + pad, 50); return { min: [c[0] - hw, c[1] - hd, Math.min(0, b.min[2])], max: [c[0] + hw, c[1] + hd, Math.max(b.max[2], b.min[2] + 1)] }; };
    const homeCamera = (angles, ortho) => { const b = contentBounds(); return fitCamera({ x: 0, y: 0, z: 0, dist: 100, ortho: !!ortho, ...angles }, b ? roomy(b) : plateBounds(), W || 800, H || 600, 0.88); };
    let baseKey = '', baseDist = 400;
    function fullDistance() {
        const key = [W, H, page.plate.w, page.plate.d].join();
        if (key !== baseKey) { baseKey = key; baseDist = fitCamera({ ...HOME, x: 0, y: 0, z: 0, dist: 100 }, plateBounds(), W || 800, H || 600, 0.88).dist; }
        return baseDist;
    }
    function storeCamera() {
        cameraTouched = true;
        if (!readOnly()) { const c = goal || cam; page.camera = { yaw: round(((c.yaw % 360) + 360) % 360, 100), pitch: round(c.pitch, 100), dist: round(c.dist, 100), x: round(c.x, 100), y: round(c.y, 100), z: round(c.z, 100), ...(c.ortho ? { ortho: true } : {}) }; }
        syncControls();
        ctx.viewChanged();
    }
    function moveCamera(next, animate) {
        const calm = !animate || !W || (win.matchMedia && win.matchMedia('(prefers-reduced-motion: reduce)').matches);
        if (calm) { tween = goal = null; cam = next; }
        else { let turn = ((next.yaw - cam.yaw) % 360 + 540) % 360 - 180; goal = next; cam = { ...cam, ortho: next.ortho }; tween = { from: { ...cam }, turn, start: 0 }; }
        storeCamera(); render();
    }
    function stopTween() { if (tween) { cam = { ...goal }; tween = goal = null; } }
    function stepTween(now) {
        if (!tween) return;
        if (!tween.start) tween.start = now;
        const k = Math.min(1, (now - tween.start) / 260), e = 1 - Math.pow(1 - k, 3), a = tween.from, b = goal;
        if (k >= 1) { cam = { ...goal }; tween = goal = null; return; }
        cam = { ...b, yaw: a.yaw + tween.turn * e, pitch: a.pitch + (b.pitch - a.pitch) * e, dist: Math.exp(Math.log(a.dist) + (Math.log(b.dist) - Math.log(a.dist)) * e), x: a.x + (b.x - a.x) * e, y: a.y + (b.y - a.y) * e, z: a.z + (b.z - a.z) * e };
        schedule();
    }
    const freshView = () => { view = viewOf(cam, W, H, sceneRadius(cam, page.plate, contentBounds() || plateBounds())); return view; };
    function panBy(dx, dy) { const k = 1 / view.scaleAt(view.target), p = madd(madd(view.target, view.right, -dx * k), view.up, dy * k); cam = { ...cam, x: p[0], y: p[1], z: p[2] }; freshView(); }
    function zoomAt(x, y, factor) {
        const dist = clamp(cam.dist * factor, 3, 20000), f = dist / cam.dist, r = view.ray(x, y), k = dot(sub(view.target, r.o), view.fwd) / dot(r.d, view.fwd), p = madd(r.o, r.d, k), c = madd(p, sub(view.target, p), f);
        cam = { ...cam, dist, x: c[0], y: c[1], z: c[2] }; freshView();
    }

    /* drawing */
    const render = () => { if (active && !destroyed) schedule(); };
    function schedule() { if (!raf && !destroyed) raf = win.requestAnimationFrame(now => { raf = 0; draw(now); }); }
    const isLight = () => doc.body.classList.contains('omni-light-mode');
    function cssColor(name, fallback) {
        const v = win.getComputedStyle(root).getPropertyValue(name).trim();
        probe.fillStyle = fallback; if (v) probe.fillStyle = v;
        if (/^#[0-9a-f]{6}$/i.test(probe.fillStyle)) return probe.fillStyle;
        // Mixed and wide-gamut colors: read back what they look like.
        probe.canvas.width = probe.canvas.height = 1; probe.fillStyle = v; probe.fillRect(0, 0, 1, 1);
        const p = probe.getImageData(0, 0, 1, 1).data;
        return p[3] ? '#' + [0, 1, 2].map(i => p[i].toString(16).padStart(2, '0')).join('') : fallback;
    }
    function measure() {
        const w = host.clientWidth, h = host.clientHeight, ratio = win.devicePixelRatio || 1;
        if (w === W && h === H && ratio === dpr) return false;
        W = w; H = h; dpr = ratio;
        root.classList.toggle('od3-short', H < 330);
        if (W && H) { surface.width = Math.round(W * dpr); surface.height = Math.round(H * dpr); if (!software) sizeSolid(dpr); }
        return true;
    }
    function sizeSolid(k) { const w = Math.max(1, Math.round(W * k)), h = Math.max(1, Math.round(H * k)); if (solidCanvas.width !== w || solidCanvas.height !== h) { solidCanvas.width = w; solidCanvas.height = h; } }
    function useSoftware() {
        if (software) return;
        software = true;
        const c = doc.createElement('canvas'); c.className = 'od3-solid'; c.setAttribute('aria-hidden', 'true');
        solidCanvas.replaceWith(c); solidCanvas = c;
    }
    function useWebGL() { if (!software || !gl) return; software = false; solidCanvas.replaceWith(glCanvas); solidCanvas = glCanvas; sizeSolid(dpr); }
    function draw(now) {
        if (destroyed || !active) return;
        measure();
        if (!W || !H) return;
        if (!cam || (!cameraTouched && !tween)) cam = page.camera ? normalizeCamera(page.camera) : homeCamera(HOME);
        stepTween(now);
        freshView();
        const light = isLight(), accent = parseColor(cssColor('--mu-accent', '#8f5cff')), parts = flatten(page.objects, get), plate = page.plate;
        const scene = {
            parts, plate, plateLines: plateLinesFor(plate, view, light, page.grid !== false, accent), shadow: true, ground: { x: 0, y: 0, w: plate.w * 1.3, d: plate.d * 1.3 }, sceneKey: sceneKeyOf(parts),
            background: page.background === 'auto' ? null : page.background, light: page.background === 'auto' ? light : luminance(page.background) > 0.45, dpr, selected: new Set(selection), accent
        };
        if (!software) {
            sizeSolid(dpr);
            let ok = false;
            try { ok = gl.draw(scene, view, solidCanvas.width, solidCanvas.height); } catch (e) { ok = false; if (!gl.lost()) { waitingForContext = false; gl = null; } }
            if (!ok) { waitingForContext = !!gl; useSoftware(); }
        }
        if (software) drawSoftware(scene);
        drawOverlay(scene);
        placeReadout();
        ctx.drawn?.();
    }
    const luminance = hex => { const c = parseColor(hex); return c[0] * 0.299 + c[1] * 0.587 + c[2] * 0.114; };
    // A segment in front of the camera, in pixels, or null.
    function screenLine(a, b) {
        if (!view.ortho) {
            const da = view.depth(a), db = view.depth(b), n = view.near;
            if (da < n && db < n) return null;
            if (da < n) a = madd(a, sub(b, a), (n - da) / (db - da)); else if (db < n) b = madd(b, sub(a, b), (n - db) / (da - db));
        }
        return [view.project(a), view.project(b)];
    }
    function drawSoftware(scene) {
        const k = drag || tween ? Math.min(1, 900 / Math.max(W, H)) : Math.min(dpr, 1800 / Math.max(W, H));
        sizeSolid(k);
        const g = solidCanvas.getContext('2d'), rgba = (c, a) => 'rgba(' + c.map(v => Math.round(v * 255)).join() + ',' + a + ')', { plate } = scene, below = view.ortho ? view.fwd[2] > 0 : view.eye[2] < 0;
        g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, solidCanvas.width, solidCanvas.height);
        if (scene.background) { g.fillStyle = scene.background; g.fillRect(0, 0, solidCanvas.width, solidCanvas.height); }
        const ground = () => {
            g.setTransform(k, 0, 0, k, 0, 0);
            const rim = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) => [x * plate.w / 2, y * plate.d / 2, 0]);
            g.beginPath(); let started = false;
            for (let i = 0; i < 4; i++) { const s = screenLine(rim[i], rim[(i + 1) % 4]); if (s) for (const p of s) { started ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1]); started = true; } }
            g.closePath(); g.fillStyle = scene.light ? 'rgba(255,255,255,.62)' : 'rgba(255,255,255,.09)'; g.fill();
            for (const l of scene.plateLines) {
                const s = l.build(); g.beginPath();
                for (let i = 0; i < s.length; i += 6) { const q = screenLine([s[i], s[i + 1], s[i + 2]], [s[i + 3], s[i + 4], s[i + 5]]); if (q) { g.moveTo(q[0][0], q[0][1]); g.lineTo(q[1][0], q[1][1]); } }
                g.strokeStyle = rgba(l.color, l.alpha); g.lineWidth = l.width; g.stroke();
            }
            g.setTransform(1, 0, 0, 1, 0, 0);
        };
        if (!below) ground();
        g.drawImage(softwareSolids(scene.parts, view, solidCanvas.width, solidCanvas.height, k), 0, 0);
        if (below) ground();
        // Without WebGL a frame of corner lines marks the selection.
        g.setTransform(k, 0, 0, k, 0, 0); g.strokeStyle = rgba(scene.accent, 1); g.lineWidth = 2;
        for (const o of selected()) { const c = cornersOf(worldBounds(o, get)); g.beginPath(); for (let i = 0; i < 8; i++) for (const b of [1, 2, 4]) if (!(i & b)) { const s = screenLine(c[i], c[i | b]); if (s) { g.moveTo(s[0][0], s[0][1]); g.lineTo(s[1][0], s[1][1]); } } g.stroke(); }
        g.setTransform(1, 0, 0, 1, 0, 0);
    }
    const coarse = () => win.matchMedia && win.matchMedia('(pointer: coarse)').matches;
    function drawOverlay(scene) {
        G.setTransform(dpr, 0, 0, dpr, 0, 0); G.clearRect(0, 0, W, H);
        fontReady(UI_FONT); // draws again once the interface font has loaded
        G.font = '400 18px ' + UI_FONT;
        const above = view.ortho ? view.fwd[2] < -0.05 : view.eye[2] > 1;
        if (page.grid !== false && above) drawMarks(scene.light);
        if (!drag || drag.mode === 'press' || drag.mode === 'orbit' || drag.mode === 'gizmo') drawHandles(handles());
    }
    // Millimeter marks along the two plate edges closest to the viewer.
    function drawMarks(light) {
        G.fillStyle = light ? 'rgba(29,36,51,.68)' : 'rgba(246,243,255,.72)'; G.textAlign = 'center'; G.textBaseline = 'middle';
        for (const axis of [0, 1]) {
            const other = 1 - axis, half = [page.plate.w / 2, page.plate.d / 2], side = view.back[other] >= 0 ? 1 : -1, at = v => { const p = [0, 0, 0]; p[axis] = v; p[other] = side * half[other]; return p; };
            if (Math.abs(view.back[other]) < 0.12) continue;
            const scale = view.scaleAt(at(0)), a = view.project(at(0)), b = view.project(at(10));
            const px = Math.hypot(b[0] - a[0], b[1] - a[1]) / 10, step = [10, 20, 50, 100, 200, 500, 1000].find(s => s * px >= 58);
            if (!step || view.depth(at(0)) <= view.near && !view.ortho || !scale) continue;
            const last = Math.floor(half[axis] / step) * step;
            for (let v = -last; v <= last; v += step) {
                const p = at(v);
                if (!view.ortho && view.depth(p) <= view.near) continue;
                const q = at(v); q[other] += side * 10;
                const s = view.project(p), e = view.project(q), l = Math.hypot(e[0] - s[0], e[1] - s[1]) || 1;
                const X = s[0] + (e[0] - s[0]) / l * 24, Y = s[1] + (e[1] - s[1]) / l * 20;
                // Leave room for the view buttons.
                if (X > controls.offsetLeft - 44 && Y < controls.offsetTop + controls.offsetHeight + 18) continue;
                G.fillText(v === last ? v + ' mm' : String(v), X, Y);
            }
        }
    }

    /* handles: drawn on the overlay, all with the same shape { kind, axis, x, y, near(px, py) } */
    function handles() {
        const list = editable(), out = [];
        if (!list.length || readOnly() || tool === 'pan' || !view) return out;
        const b = boundsOfAll(list, get), c = centerOfBounds(b), half = sizeOfBounds(b).map(v => v / 2), eye = view.toEye(c), k = view.scaleAt(c), inside = p => p[0] > 24 && p[1] > 24 && p[0] < W - 24 && p[1] < H - 24;
        const axisOf = i => [i === 0 ? 1 : 0, i === 1 ? 1 : 0, i === 2 ? 1 : 0], dist = (x, y) => (px, py) => Math.hypot(px - x, py - y);
        // Select has everything at once: size dots and corners, a lift arrow, and a turn handle. Dragging the object moves it.
        const all = tool === 'select';
        if (all || tool === 'move') {
            for (let a = all ? 2 : 0; a < 3; a++) {
                const s = a === 2 || eye[a] >= -0.35 ? 1 : -1, dir = axisOf(a).map(v => v * s);
                let from, to;
                // Long objects can reach past the screen: pull the arrow back in.
                for (let f = 1; f >= 0; f -= 0.1) { const base = madd(c, dir, half[a] * f + (all ? 44 : 14) / k); from = view.project(base); to = view.project(madd(base, dir, (all ? 30 : 44) / k)); if (inside(to)) break; }
                const l = Math.hypot(to[0] - from[0], to[1] - from[1]);
                if (l < 13) continue;
                const near = (px, py) => { const u = clamp(((px - from[0]) * (to[0] - from[0]) + (py - from[1]) * (to[1] - from[1])) / (l * l), 0.4, 1.15); return Math.hypot(px - from[0] - (to[0] - from[0]) * u, py - from[1] - (to[1] - from[1]) * u); };
                out.push({ kind: 'move', axis: a, dir, center: c, from, to, x: to[0], y: to[1], near });
            }
        }
        if (all) {
            // One knob beside the object turns it on the plate. It sits at the corner farthest to the left.
            const r = Math.hypot(half[0], half[1]) + 26 / k, low = [c[0], c[1], c[2] - half[2]], l = Math.hypot(half[0], half[1]) || 1;
            let best = null;
            for (const i of [-1, 1]) for (const j of [-1, 1]) {
                const spot = [i * half[0] / l, j * half[1] / l, 0], p = view.project(madd(low, spot, r));
                if (inside(p) && (!best || p[0] < best.p[0])) best = { p, spot };
            }
            if (best) {
                const pts = [], tip = view.project(madd(madd(low, best.spot, r), cross([0, 0, 1], best.spot), r * 0.05));
                for (let i = 0; i <= 72; i++) { const [s, q] = sinCos(i * 5); pts.push([...view.project([low[0] + r * q, low[1] + r * s, low[2]]), true]); }
                out.push({ kind: 'rotate', turn: true, axis: 2, center: low, radius: r, pts, x: best.p[0], y: best.p[1], slide: norm([tip[0] - best.p[0], tip[1] - best.p[1], 0]), near: dist(best.p[0], best.p[1]) });
            }
        }
        if (tool === 'rotate') {
            const r = Math.min(Math.max(len(half), 34 / k) + 16 / k, 0.42 * Math.min(W, H) / k);
            for (let a = 0; a < 3; a++) {
                const u = (a + 1) % 3, v = (a + 2) % 3, pts = [], spot = [0, 0, 0], l = Math.hypot(eye[u], eye[v]);
                for (let i = 0; i <= 72; i++) { const [s, q] = sinCos(i * 5), p = c.slice(); p[u] += r * q; p[v] += r * s; const n = [0, 0, 0]; n[u] = q; n[v] = s; pts.push([...view.project(p), dot(n, eye) >= -0.02]); }
                if (l > 0.05) { spot[u] = eye[u] / l; spot[v] = eye[v] / l; } else spot[a === 2 ? 1 : 2] = 1;
                const knob = view.project(madd(c, spot, r)), tangent = cross(axisOf(a), spot), tip = view.project(madd(madd(c, spot, r), tangent, r * 0.05));
                const near = (px, py) => { let best = Math.hypot(px - knob[0], py - knob[1]); for (let i = 1; i < pts.length; i++) { if (!pts[i][3] || !pts[i - 1][3]) continue; const A = pts[i - 1], B = pts[i], dx = B[0] - A[0], dy = B[1] - A[1], q = clamp(((px - A[0]) * dx + (py - A[1]) * dy) / (dx * dx + dy * dy || 1), 0, 1); best = Math.min(best, Math.hypot(px - A[0] - dx * q, py - A[1] - dy * q) + 3); } return best; };
                out.push({ kind: 'rotate', axis: a, center: c, radius: r, pts, x: knob[0], y: knob[1], slide: norm([tip[0] - knob[0], tip[1] - knob[1], 0]), near });
            }
        } else if (all || tool === 'scale') {
            const one = list.length === 1 ? list[0] : null, m = one ? mul3(rotationOf(one), flipOf(one)) : diag3(1, 1, 1), center = one ? [one.x, one.y, one.z] : c, h = one ? [one.w / 2, one.d / 2, one.h / 2] : half;
            const col = i => [m[i], m[i + 3], m[i + 6]], up = Math.abs(col(2)[2]) > 0.05 ? Math.sign(col(2)[2]) : 1, mid = view.project(center);
            // Small objects: keep handles far enough from the middle that the object can still be grabbed.
            const apart = (p, min) => { const x = p[0] - mid[0], y = p[1] - mid[1], l = Math.hypot(x, y); return l >= min || l < 1 ? p : [mid[0] + x / l * min, mid[1] + y / l * min]; };
            for (const [i, j] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
                const p = apart(view.project(madd(madd(madd(center, col(0), i * h[0]), col(1), j * h[1]), col(2), up * h[2])), 40);
                out.push({ kind: 'resize', axis: -1, center, x: p[0], y: p[1], near: dist(p[0], p[1]) });
            }
            if (one) for (let a = 0; a < 3; a++) for (const s of [-1, 1]) {
                const dir = col(a).map(v => v * s);
                if (dir[2] < -0.9 || dot(dir, eye) < -0.15) continue;
                const raw = view.project(madd(center, dir, h[a] + (all && a === 2 ? 24 : 12) / k)), p = apart(raw, 26);
                // Seen end-on, this dot would cover the object.
                if (all && Math.hypot(raw[0] - mid[0], raw[1] - mid[1]) < 13) continue;
                out.push({ kind: 'stretch', axis: a, dir, center, x: p[0], y: p[1], near: dist(p[0], p[1]) });
            }
        }
        return out;
    }
    function handleAt(x, y, type) {
        let best = null, reach = type === 'touch' || coarse() ? 22 : 13;
        // A finger on the selected object moves it, unless it is right on a handle.
        if (reach > 13 && tool === 'select') { const hit = pick(x, y); if (hit && selection.includes(hit.object.id)) reach = 13; }
        for (const h of handles()) { const d = h.near(x, y) - (h.kind === 'resize' ? 1 : 0); if (d <= reach) { reach = d; best = h; } }
        return best;
    }
    function drawHandles(list) {
        const current = drag && drag.mode === 'gizmo' ? drag.handle : null, big = coarse() ? 11 : 9, ring = isLight() ? '#ffffff' : '#f6f3ff';
        const hot = h => (current ? current.kind === h.kind && current.axis === h.axis && (h.axis >= 0 || (h.x - current.x) ** 2 + (h.y - current.y) ** 2 < 1) : hover && hover.kind === h.kind && hover.axis === h.axis && Math.hypot(hover.x - h.x, hover.y - h.y) < 2);
        const knob = (x, y, r, color) => { G.beginPath(); G.arc(x, y, r, 0, TAU); G.fillStyle = color; G.shadowColor = 'rgba(20,10,50,.35)'; G.shadowBlur = 6; G.fill(); G.shadowBlur = 0; G.lineWidth = 2; G.strokeStyle = ring; G.stroke(); };
        G.lineCap = 'round'; G.lineJoin = 'round';
        for (const h of list) {
            if (current && h.kind !== current.kind) continue;
            const color = h.axis >= 0 ? AXIS_COLORS[h.axis] : cssColor('--mu-accent', '#8f5cff'), on = hot(h);
            G.globalAlpha = current && !on ? 0.25 : 1;
            if (h.kind === 'move') {
                const a = Math.atan2(h.to[1] - h.from[1], h.to[0] - h.from[0]), s = on ? 13 : 11;
                for (const [w, col] of [[7, ring], [4, color]]) { G.beginPath(); G.moveTo(h.from[0], h.from[1]); G.lineTo(h.to[0], h.to[1]); G.lineWidth = w; G.strokeStyle = col; G.stroke(); }
                G.beginPath(); G.moveTo(h.to[0] + Math.cos(a) * s * 1.35, h.to[1] + Math.sin(a) * s * 1.35); for (const q of [2.3, -2.3]) G.lineTo(h.to[0] + Math.cos(a + q) * s, h.to[1] + Math.sin(a + q) * s); G.closePath();
                G.lineWidth = 3; G.strokeStyle = ring; G.stroke(); G.fillStyle = color; G.fill();
            } else if (h.kind === 'rotate') {
                if (!h.turn || current) for (const front of [false, true]) {
                    G.beginPath();
                    for (let i = 1; i < h.pts.length; i++) if ((h.pts[i][3] && h.pts[i - 1][3]) === front) { G.moveTo(h.pts[i - 1][0], h.pts[i - 1][1]); G.lineTo(h.pts[i][0], h.pts[i][1]); }
                    G.strokeStyle = color; const base = G.globalAlpha; G.globalAlpha = base * (front ? 1 : 0.22); G.lineWidth = front ? (on ? 5 : 3.5) : 2; G.stroke(); G.globalAlpha = base;
                }
                if (!h.turn) knob(h.x, h.y, on ? big + 2 : big, color);
                else if (!current) {
                    // A curved arrow on a round button.
                    const r = big + (on ? 6 : 4), q = r * 0.5, e = -0.5;
                    knob(h.x, h.y, r, cssColor('--mu-accent', '#8f5cff'));
                    G.beginPath(); G.arc(h.x, h.y, q, e + 0.9, e + TAU - 0.25); G.lineWidth = 2.2; G.strokeStyle = '#ffffff'; G.stroke();
                    const X = h.x + Math.cos(e) * q, Y = h.y + Math.sin(e) * q;
                    G.beginPath(); G.moveTo(X + 3.4, Y - 2.6); G.lineTo(X + 2.2, Y + 3.6); G.lineTo(X - 3.8, Y + 1); G.closePath(); G.fillStyle = '#ffffff'; G.fill();
                }
            } else if (h.kind === 'stretch') knob(h.x, h.y, on ? big + 1 : big - 1, color);
            else { const s = on ? big + 1 : big - 1; G.beginPath(); if (G.roundRect) G.roundRect(h.x - s, h.y - s, s * 2, s * 2, 5); else G.rect(h.x - s, h.y - s, s * 2, s * 2); G.fillStyle = color; G.fill(); G.lineWidth = 2; G.strokeStyle = ring; G.stroke(); }
        }
        G.globalAlpha = 1;
    }
    let readoutAt = [0, 0];
    function showReadout(text, x, y) { readout.textContent = text; readout.hidden = !text; readoutAt = [x, y]; placeReadout(); }
    function placeReadout() {
        if (readout.hidden) return;
        const w = readout.offsetWidth, h = readout.offsetHeight, y = readoutAt[1] - h - 34;
        readout.style.transform = 'translate(' + Math.round(clamp(readoutAt[0] - w / 2, 8, Math.max(8, W - w - 8))) + 'px,' + Math.round(y < 8 ? Math.min(readoutAt[1] + 40, H - h - 8) : y) + 'px)';
    }

    /* picking and dragging */
    function pick(x, y) {
        const r = view.ray(x, y);
        let best = Infinity, found = null;
        for (const p of flatten(page.objects, get)) {
            if (!p.shape.triangles) continue;
            const inv = inverseA(p.aff), d = rayMesh(p.shape.mesh, treeOf(p.shape), applyA(inv, r.o), apply3(inv.m, r.d));
            if (d < best) { best = d; found = p.root; }
        }
        return found ? { object: found, point: madd(r.o, r.d, best) } : null;
    }
    const snapshot = list => new Map(list.map(o => { const s = {}; for (const k of TRANSFORM) if (o[k] !== undefined) s[k] = o[k]; return [o.id, s]; }));
    function restore(map) { for (const [id, s] of map) { const o = byId(id); if (!o) continue; for (const k of TRANSFORM) if (s[k] === undefined) { if (k !== 'w' || o.w !== undefined) delete o[k]; } else o[k] = s[k]; } }
    const changedSince = map => [...map].some(([id, s]) => { const o = byId(id); return o && TRANSFORM.some(k => (o[k] || 0) !== (s[k] || 0)); });
    function planeHit(x, y, point, normal) { const r = view.ray(x, y), q = dot(r.d, normal); if (Math.abs(q) < 1e-4) return null; const k = dot(sub(point, r.o), normal) / q; return k > 0 && k < 50000 ? madd(r.o, r.d, k) : null; }
    function lineHit(x, y, point, dir) { const r = view.ray(x, y), w = sub(point, r.o), a = dot(dir, r.d), q = 1 - a * a; return q < 1e-4 ? null : (a * dot(r.d, w) - dot(dir, w)) / q; }

    function beginMove(d) {
        const list = editable(), hit = d.hit;
        d.mode = 'move'; d.start = snapshot(list); d.lead = hit.object.locked ? list[0] : hit.object;
        d.normal = Math.abs(view.fwd[2]) > 0.2 ? [0, 0, 1] : [view.back[0], view.back[1], 0]; d.point = hit.point; d.grab = planeHit(d.x, d.y, hit.point, d.normal) || hit.point;
        d.low = bottomOf(d.lead);
    }
    function shift(d, move) { for (const [id, s] of d.start) { const o = byId(id); if (o) { o.x = round(s.x + move[0]); o.y = round(s.y + move[1]); o.z = round(s.z + move[2]); } } }
    const place = o => 'X ' + mmText(o.x) + '   Y ' + mmText(o.y) + ' mm';
    function dragMove(d, x, y, free) {
        const p = planeHit(x, y, d.point, d.normal);
        if (!p) return;
        const s = d.start.get(d.lead.id), move = sub(p, d.grab);
        if (d.normal[2]) move[2] = 0;
        if (!free) { for (const a of [0, 1]) { const from = a ? s.y : s.x; if (d.normal[2] || Math.abs(view.right[a]) > 0.3) move[a] = Math.round(from + move[a]) - from; else move[a] = 0; } if (!d.normal[2]) move[2] = Math.round(d.low + move[2]) - d.low; }
        shift(d, move);
        showReadout(d.normal[2] ? place(d.lead) : place(d.lead) + '   Z ' + mmText(d.low + move[2]), x, y);
    }
    function dragGizmo(d, x, y, free) {
        const h = d.handle, list = [...d.start.keys()].map(byId).filter(Boolean);
        if (h.kind === 'move') {
            const at = lineHit(x, y, h.center, h.dir);
            if (at === null) return;
            const move = h.dir.map(v => v * (at - d.at)), s = d.start.get(list[0].id), a = h.axis;
            if (!free) { const from = a === 0 ? s.x : a === 1 ? s.y : d.low; move[a] = Math.round(from + move[a]) - from; }
            shift(d, move);
            showReadout(a === 2 ? 'Z ' + mmText(d.low + move[2]) + ' mm' : place(list[0]), x, y);
        } else if (h.kind === 'rotate') {
            const axis = h.axis, u = (axis + 1) % 3, v = (axis + 2) % 3, normal = [0, 0, 0];
            normal[axis] = 1;
            let deg;
            if (d.flat) deg = ((x - d.x) * h.slide[0] + (y - d.y) * h.slide[1]) / (h.radius * view.scaleAt(h.center)) / RAD;
            else {
                const p = planeHit(x, y, h.center, normal);
                if (!p) return;
                const a = Math.atan2(p[v] - h.center[v], p[u] - h.center[u]) / RAD;
                d.turn += ((a - d.angle) % 360 + 540) % 360 - 180; d.angle = a; deg = d.turn;
            }
            deg = free ? round(deg, 10) : Math.round(deg / 15) * 15;
            restore(d.start);
            if (deg % 360) {
                const m = axisRotation(axis, deg);
                for (const o of list) {
                    const p = madd(h.center, apply3(m, sub([o.x, o.y, o.z], h.center)), 1);
                    [o.rx, o.ry, o.rz] = matToEuler(mul3(m, rotationOf(o)));
                    o.x = round(p[0]); o.y = round(p[1]); o.z = round(p[2]);
                }
                // Objects that stood on the plate keep standing on it.
                if (d.resting) { const low = boundsOfAll(list, get).min[2]; for (const o of list) o.z = round(o.z - low); }
            }
            showReadout(mmText(deg) + '\u00b0', x, y);
        } else {
            let f;
            const o = list[0], s = d.start.get(o.id);
            if (h.kind === 'resize') {
                f = clamp(Math.hypot(x - d.anchor2[0], y - d.anchor2[1]) / Math.max(d.reach, 4), 0.001, 1000);
                if (!free && s.w * f >= 1) f = Math.round(s.w * f) / s.w;
                f = Math.max(f, ...list.flatMap(q => { const z = d.start.get(q.id); return [0.1 / z.w, 0.1 / z.d, 0.1 / z.h].map(v => Math.min(v, 1)); }));
                resizeAll(d.start, f, d.anchor);
            } else {
                const at = lineHit(x, y, h.center, h.dir), key = ['w', 'd', 'h'][h.axis];
                if (at === null) return;
                let size = s[key] + at - d.at;
                size = free ? Math.max(size, 0.1) : Math.max(Math.round(size), Math.min(1, s[key]));
                f = size / s[key];
                const back = madd([s.x, s.y, s.z], h.dir, -s[key] / 2);
                restore(d.start);
                if (keepRatio) resizeAll(d.start, f, back); else { o[key] = round(size); const p = madd(back, h.dir, size / 2); o.x = round(p[0]); o.y = round(p[1]); o.z = round(p[2]); }
            }
            showReadout(list.length === 1 ? [o.w, o.d, o.h].map(mmText).join(' \u00d7 ') + ' mm' : mmText(f * 100) + '%', x, y);
        }
    }
    function scaleFields(o, s, f) { for (const k of MM_FIELDS) if (s[k] !== undefined) o[k] = clamp(round(s[k] * f), FIELDS[k][2], FIELDS[k][3]); }
    function resizeAll(start, f, anchor) {
        for (const [id, s] of start) {
            const o = byId(id);
            if (!o) continue;
            o.w = Math.max(round(s.w * f), 0.01); o.d = Math.max(round(s.d * f), 0.01); o.h = Math.max(round(s.h * f), 0.01); scaleFields(o, s, f);
            o.x = round(anchor[0] + (s.x - anchor[0]) * f); o.y = round(anchor[1] + (s.y - anchor[1]) * f); o.z = round(anchor[2] + (s.z - anchor[2]) * f);
        }
    }
    function beginGizmo(d) {
        const list = editable(), h = d.handle;
        d.mode = 'gizmo'; d.start = snapshot(list); d.low = Math.min(...list.map(bottomOf)); d.resting = Math.abs(d.low) < 0.02;
        if (h.kind === 'move' || h.kind === 'stretch') { d.at = lineHit(d.x, d.y, h.center, h.dir); if (d.at === null) d.at = 0; }
        else if (h.kind === 'rotate') {
            const n = [0, 0, 0], u = (h.axis + 1) % 3, v = (h.axis + 2) % 3; n[h.axis] = 1;
            const p = planeHit(d.x, d.y, h.center, n);
            d.flat = Math.abs(dot(n, view.toEye(h.center))) < 0.22 || !p; d.turn = 0;
            if (p) d.angle = Math.atan2(p[v] - h.center[v], p[u] - h.center[u]) / RAD;
        } else { const b = boundsOfAll(list, get), c = centerOfBounds(b); d.anchor = [c[0], c[1], b.min[2]]; d.anchor2 = view.project(d.anchor); d.reach = Math.hypot(d.x - d.anchor2[0], d.y - d.anchor2[1]); }
    }
    function endDrag(cancelled) {
        const d = drag;
        drag = null;
        win.clearTimeout(longPress);
        if (!d) return;
        if (d.id !== undefined && surface.hasPointerCapture && surface.hasPointerCapture(d.id)) try { surface.releasePointerCapture(d.id); } catch { /* already released */ }
        showReadout('', 0, 0);
        if (d.start) {
            if (cancelled) restore(d.start);
            else if (changedSince(d.start)) { commit(); surface.style.cursor = ''; return; }
        }
        if (d.camera) storeCamera();
        surface.style.cursor = '';
        render();
    }
    const local = e => { const r = surface.getBoundingClientRect(); return [(e.clientX - r.left) * (W / (r.width || 1)), (e.clientY - r.top) * (H / (r.height || 1))]; };
    const ready = () => { if (!cam || !W) { if (measure() || W) draw(0); } return !!(view && W && H); };
    const isMac = /Mac|iP(hone|ad|od)/.test(win.navigator.platform || '');
    const adds = e => e.shiftKey || e.metaKey || (e.ctrlKey && !isMac);
    function onDown(e) {
        if (!active || !ready()) return;
        root.focus({ preventScroll: true });
        stopTween(); freshView();
        const [x, y] = local(e);
        if (e.pointerType === 'mouse' && e.button > 2) return;
        if (e.button === 1) e.preventDefault();
        if (e.pointerType !== 'touch') pointers.clear();
        pointers.set(e.pointerId, [x, y]);
        try { surface.setPointerCapture(e.pointerId); } catch { /* synthetic pointers cannot be captured */ }
        if (pointers.size === 2) {
            endDrag(true);
            const [a, b] = [...pointers.values()];
            drag = { mode: 'pinch', camera: true, span: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, mid: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] };
            return;
        }
        if (pointers.size > 2) return;
        if (drag) endDrag(true);
        const right = e.button === 2 || (isMac && e.ctrlKey && e.button === 0), d = drag = { mode: 'press', id: e.pointerId, type: e.pointerType, button: right ? 2 : e.button, x, y, clientX: e.clientX, clientY: e.clientY, add: adds(e) };
        if (d.button === 0 && tool !== 'pan') {
            d.handle = handleAt(x, y, e.pointerType);
            if (d.handle) { beginGizmo(d); surface.style.cursor = 'grabbing'; render(); return; }
        }
        d.hit = pick(x, y);
        if (d.button === 0 && d.hit && !d.add && tool !== 'pan' && !selection.includes(d.hit.object.id)) { setSelection([d.hit.object.id]); d.fresh = true; }
        if (e.pointerType !== 'mouse' && d.button === 0) longPress = win.setTimeout(() => {
            // On a slow device a movement can still be waiting for a frame. It counts as a drag, not a long press.
            const held = () => drag === d && d.mode === 'press';
            const next = win.requestAnimationFrame.bind(win);
            if (held()) next(() => next(() => win.setTimeout(() => { if (!held()) return; endDrag(true); pointers.clear(); openMenu(d); })));
        }, 550);
    }
    function openMenu(d) {
        if (d.hit) { if (!selection.includes(d.hit.object.id)) setSelection([d.hit.object.id]); } else setSelection([]);
        lastContextMenu = Date.now();
        ctx.contextMenu(d.clientX, d.clientY);
    }
    function onMove(e) {
        if (!active) return;
        const known = pointers.get(e.pointerId);
        if (!known) { if (e.pointerType !== 'touch' && !drag) queueHover(e); return; }
        const [x, y] = local(e), d = drag;
        pointers.set(e.pointerId, [x, y]);
        if (!d) return;
        if (e.pointerType === 'mouse' && !e.buttons) { pointers.delete(e.pointerId); endDrag(true); return; }
        if (d.mode === 'pinch') {
            if (pointers.size < 2) return;
            const [a, b] = [...pointers.values()], span = Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
            panBy(mid[0] - d.mid[0], mid[1] - d.mid[1]); zoomAt(mid[0], mid[1], d.span / span);
            d.span = span; d.mid = mid; cameraTouched = true; render();
            return;
        }
        if (d.id !== e.pointerId) return;
        if (d.mode === 'press') {
            if (Math.hypot(x - d.x, y - d.y) < (e.pointerType === 'mouse' ? 4 : 9)) return;
            win.clearTimeout(longPress);
            if (d.button || tool === 'pan') { d.mode = 'pan'; d.camera = true; }
            else if (d.hit && !readOnly() && !d.hit.object.locked && !(d.add && !selection.includes(d.hit.object.id)) && editable().some(o => o.id === d.hit.object.id)) beginMove(d);
            else { d.mode = 'orbit'; d.camera = true; }
            d.lx = d.x; d.ly = d.y;
            surface.style.cursor = 'grabbing';
        }
        if (d.mode === 'orbit') { cam = { ...cam, yaw: cam.yaw - (x - d.lx) * 0.4, pitch: clamp(cam.pitch + (y - d.ly) * 0.4, -90, 90) }; cameraTouched = true; freshView(); }
        else if (d.mode === 'pan') { panBy(x - d.lx, y - d.ly); cameraTouched = true; }
        else if (d.mode === 'move') dragMove(d, x, y, e.altKey);
        else if (d.mode === 'gizmo') dragGizmo(d, x, y, e.altKey);
        d.lx = x; d.ly = y;
        render();
    }
    function onUp(e) {
        if (!pointers.delete(e.pointerId)) return;
        const d = drag;
        if (!d) return;
        if (d.mode === 'pinch') { if (pointers.size < 2) { drag = null; pointers.clear(); storeCamera(); render(); } return; }
        if (d.id !== e.pointerId) return;
        if (d.mode !== 'press') { endDrag(false); return; }
        endDrag(false);
        if (d.button === 2) { openMenu(d); return; }
        if (d.button) return;
        if (!d.hit) { if (!d.add) setSelection([]); return; }
        const id = d.hit.object.id;
        if (d.add) setSelection(selection.includes(id) ? selection.filter(i => i !== id) : [...selection, id]);
        else if (!d.fresh) setSelection([id]);
    }
    function onCancel(e) {
        if (!pointers.delete(e.pointerId)) return;
        if (drag && (drag.id === e.pointerId || drag.mode === 'pinch')) { const pinch = drag.mode === 'pinch'; endDrag(true); if (pinch) pointers.clear(); }
    }
    function cancelAll() { pointers.clear(); if (drag) endDrag(true); }
    function onWheel(e) {
        if (!active) return;
        e.preventDefault();
        if (!ready() || (drag && drag.mode !== 'press')) return;
        stopTween(); freshView();
        const [x, y] = local(e), unit = e.deltaMode === 1 ? 32 : e.deltaMode === 2 ? H : 1, delta = clamp(e.deltaY * unit, -240, 240) * (e.ctrlKey ? 4 : 1);
        if (!delta) return;
        zoomAt(x, y, Math.exp(clamp(delta, -400, 400) * 0.0016));
        storeCamera(); render();
    }
    function onContext(e) {
        e.preventDefault();
        // Keyboard menu key: open it at the selection. Mouse and touch are handled on release.
        if (e.button === 2 || e.pointerType || drag || Date.now() - lastContextMenu < 800 || !ready()) return;
        const b = selected().length ? centerOfBounds(boundsOfAll(selected(), get)) : view.target, p = view.project(b), r = surface.getBoundingClientRect();
        ctx.contextMenu(r.left + clamp(p[0], 0, W), r.top + clamp(p[1], 0, H));
    }
    function queueHover(e) {
        const [x, y] = local(e), type = e.pointerType;
        if (hoverFrame) return;
        hoverFrame = win.requestAnimationFrame(() => {
            hoverFrame = 0;
            if (destroyed || !active || drag || !view) return;
            const h = tool === 'pan' ? null : handleAt(x, y, type), before = hover;
            hover = h;
            surface.style.cursor = tool === 'pan' ? 'grab' : h ? 'grab' : pick(x, y) ? readOnly() ? 'pointer' : 'move' : '';
            if ((before && before.kind + before.axis + (before.axis < 0 ? Math.round(before.x) : '')) !== (h && h.kind + h.axis + (h.axis < 0 ? Math.round(h.x) : ''))) render();
        });
    }
    const onLeave = () => { if (hover) { hover = null; render(); } };

    /* listeners */
    const onLost = e => { e.preventDefault(); waitingForContext = true; if (gl) useSoftware(); render(); };
    const onRestored = () => { waitingForContext = false; if (gl) { gl.reset(); useWebGL(); } render(); };
    glCanvas.addEventListener('webglcontextlost', onLost);
    glCanvas.addEventListener('webglcontextrestored', onRestored);
    for (const [n, f, o] of [['pointerdown', onDown], ['pointermove', onMove], ['pointerup', onUp], ['pointercancel', onCancel], ['lostpointercapture', onCancel], ['pointerleave', onLeave], ['wheel', onWheel, { passive: false }], ['contextmenu', onContext], ['mousedown', e => { if (e.button === 1) e.preventDefault(); }], ['dragstart', e => e.preventDefault()]]) surface.addEventListener(n, f, o);
    const onFonts = () => { if (destroyed) return; resolveAll(); ctx.selectionChanged(); render(); };
    const themeWatch = new win.MutationObserver(render), sizeWatch = win.ResizeObserver ? new win.ResizeObserver(() => { if (host.clientWidth !== W || host.clientHeight !== H) resize(); }) : null;
    const onDpr = () => { watchDpr(); resize(); };
    function watchDpr() { if (dprQuery) dprQuery.removeEventListener('change', onDpr); dprQuery = win.matchMedia ? win.matchMedia('(resolution: ' + (win.devicePixelRatio || 1) + 'dppx)') : null; if (dprQuery) dprQuery.addEventListener('change', onDpr); }
    function listen(on) {
        if (on === listening) return;
        listening = on;
        if (on) { win.addEventListener('blur', cancelAll); themeWatch.observe(doc.body, { attributes: true, attributeFilter: ['class', 'style'] }); themeWatch.observe(doc.documentElement, { attributes: true, attributeFilter: ['class', 'style', 'data-theme'] }); if (sizeWatch) sizeWatch.observe(host); watchDpr(); fontListeners.add(onFonts); }
        else { win.removeEventListener('blur', cancelAll); themeWatch.disconnect(); if (sizeWatch) sizeWatch.disconnect(); if (dprQuery) dprQuery.removeEventListener('change', onDpr); dprQuery = null; fontListeners.delete(onFonts); }
    }
    listen(true);

    function syncControls() {
        VIEWS.forEach((v, i) => { const b = viewButtons[i], label = t(v.labelKey); if (b.getAttribute('aria-label') !== label) { b.setAttribute('aria-label', label); b.title = label; } if (v.id === 'view-perspective') b.setAttribute('aria-pressed', String(!((goal || cam || page.camera || {}).ortho))); });
        surface.setAttribute('aria-label', page.name || t('design_page'));
    }

    /* editing */
    function findSpot(w, d) {
        const p = page.plate, hw = Math.max(0, (p.w - w) / 2), hd = Math.max(0, (p.d - d) / 2);
        let cx = 0, cy = 0;
        if (page.objects.length && ready() && Math.abs(view.fwd[2]) > 0.1) { const q = planeHit(W / 2, H / 2, [0, 0, 0], [0, 0, 1]); if (q) { cx = q[0]; cy = q[1]; } }
        cx = Math.round(clamp(cx, -hw, hw)); cy = Math.round(clamp(cy, -hd, hd));
        const boxes = page.objects.filter(o => !o.hidden).map(o => worldBounds(o, get)), free = (x, y) => boxes.every(b => x + w / 2 + 2 <= b.min[0] || x - w / 2 - 2 >= b.max[0] || y + d / 2 + 2 <= b.min[1] || y - d / 2 - 2 >= b.max[1]);
        const step = Math.max(2, Math.min(w, d) / 3), spots = [];
        for (let i = -20; i <= 20; i++) for (let j = -20; j <= 20; j++) { const x = Math.round(cx + i * step), y = Math.round(cy + j * step); if (Math.abs(x) <= hw && Math.abs(y) <= hd) spots.push([x, y, (x - cx) ** 2 + (y - cy) ** 2]); }
        spots.sort((a, b) => a[2] - b[2]);
        return spots.find(s => free(s[0], s[1])) || [cx, cy];
    }
    function insert(id, props) {
        if (readOnly() || !hasType(id)) return null;
        const p = isObject(props) ? props : {}, o = adopt({ ...(id === 'text' ? { text: t('design_text') } : {}), ...p, ...(p.height !== undefined && p.h === undefined ? { h: p.height } : {}), type: id });
        if (!o) return null;
        resolve(o, get);
        if (!p.keepPosition) { const b = worldBounds(o, get), s = sizeOfBounds(b), [x, y] = findSpot(s[0], s[1]), c = centerOfBounds(b); o.x = round(o.x + x - c[0]); o.y = round(o.y + y - c[1]); settle(o, 0); }
        page.objects.push(o);
        setSelection([o.id]);
        if (!cameraTouched && !page.camera && page.objects.length === 1) moveCamera(homeCamera(HOME), true);
        commit();
        return o.id;
    }
    function addObjects(list, options) {
        if (readOnly() || !Array.isArray(list)) return [];
        const keep = options && options.keepPosition, ids = [];
        for (const raw of list) { const o = adopt(raw); if (!o) continue; delete o.locked; resolve(o, get); if (!keep) { o.x = round(o.x + 10); o.y = round(o.y - 10); } page.objects.push(o); ids.push(o.id); }
        if (ids.length) { setSelection(ids); commit(); }
        return ids;
    }
    // Applies a parent's transform to one of its children, so it can stand on its own.
    function release(child, parent, opacity) {
        const o = clone(child), L = mul3(parent.m, mul3(rotationOf(o), flipOf(o))), cols = [0, 1, 2].map(i => [L[i], L[i + 3], L[i + 6]]), s = cols.map(len);
        const square = [[0, 1], [0, 2], [1, 2]].every(([a, b]) => Math.abs(dot(cols[a], cols[b])) < 1e-5 * s[a] * s[b]);
        const alpha = round((o.opacity === undefined ? 1 : o.opacity) * opacity);
        if (alpha < 1) o.opacity = Math.max(alpha, 0.05);
        if (!square && o.type === 'group') return { ...o, w: undefined, d: undefined, h: undefined, x: 0, y: 0, z: 0, rx: 0, ry: 0, rz: 0, fx: false, fy: false, fz: false, children: o.children.map(c => release(c, mulA(parent, affineOf(o, shapeOf(o, get))), 1)) };
        if (!square || o.w === undefined) {
            // A stretched, turned shape is no longer a simple solid: keep its exact form as a mesh.
            const mesh = transformMesh(shapeOf(o, get).mesh, mulA(parent, affineOf(o, shapeOf(o, get)))), b = boundsOfPositions(mesh.pos), c = centerOfBounds(b), z = sizeOfBounds(b);
            if (!mesh.tri.length) return null;
            return { type: 'mesh', name: o.name || t(TYPES[o.type].label), color: paletteOf(o)[0], ...(o.opacity ? { opacity: o.opacity } : {}), asset: ctx.addAsset(encodeMesh(transformMesh(mesh, { m: IDENTITY.m, t: [-c[0], -c[1], -c[2]] }))), x: c[0], y: c[1], z: c[2], w: z[0], d: z[1], h: z[2] };
        }
        const p = applyA(parent, [o.x, o.y, o.z]), R = [0, 1, 2].flatMap(r => cols.map((c, i) => c[r] / s[i])), mirrored = det3(R) < 0;
        delete o.fx; delete o.fy; delete o.fz;
        if (mirrored) { o.fx = true; for (const i of [0, 3, 6]) R[i] = -R[i]; }
        [o.rx, o.ry, o.rz] = matToEuler(R);
        o.x = round(p[0], 1e6); o.y = round(p[1], 1e6); o.z = round(p[2], 1e6);
        ['w', 'd', 'h'].forEach((k, i) => { o[k] = round(o[k] * s[i], 1e6); });
        const even = Math.cbrt(s[0] * s[1] * s[2]);
        if (Math.abs(even - 1) > 1e-6) scaleFields(o, clone(o), even);
        return o;
    }
    function breakUp(types) {
        const out = [], ids = [];
        for (const o of page.objects) {
            if (!selection.includes(o.id) || o.locked || !types.includes(o.type)) { out.push(o); if (selection.includes(o.id)) ids.push(o.id); continue; }
            const parent = affineOf(o, shapeOf(o, get));
            for (const c of o.children) {
                const raw = release(c, parent, o.opacity === undefined ? 1 : o.opacity), child = raw && normalizeObject(raw, new Set(), 0);
                if (!child) continue;
                if (o.hidden) child.hidden = true;
                resolve(child, get); out.push(child); ids.push(child.id);
            }
        }
        page.objects.splice(0, page.objects.length, ...out);
        setSelection(ids); commit();
    }
    function wrap(type, extra) {
        const list = editable(), at = Math.max(...list.map(o => page.objects.indexOf(o)));
        const o = { id: uid(), type, x: 0, y: 0, z: 0, rx: 0, ry: 0, rz: 0, color: list[0].color, ...extra, children: list.map(c => c) };
        resolve(o, get);
        return { o, apply() { const next = page.objects.flatMap((q, i) => i === at ? [o] : list.includes(q) ? [] : [q]); page.objects.splice(0, page.objects.length, ...next); setSelection([o.id]); commit(); } };
    }
    const canGroup = () => !readOnly() && editable().length > 1;
    const canUngroup = () => !readOnly() && editable().some(o => o.type === 'group' || o.type === 'bool');
    function combine(op) {
        const list = editable();
        if (list.length < 2 || readOnly()) return;
        const before = clone(list), { o, apply } = wrap('bool', { op }), shape = shapeOf(o, get), volume = m => Math.abs(volumeOf(m));
        const lost = !shape.triangles || (op === 'subtract' && Math.abs(volume(transformMesh(shape.mesh, affineOf(o, shape))) - flatten([list[0]], get, true).reduce((v, p) => v + volume(transformMesh(p.shape.mesh, p.aff)), 0)) < 1e-3 && !list.slice(1).some(b => overlaps(list[0], b)));
        if (lost) { list.forEach((q, i) => Object.assign(q, before[i])); ctx.toast(t('design_no_overlap'), 'info'); return; }
        for (const c of o.children) { delete c.locked; delete c.hidden; }
        apply();
    }
    const overlaps = (a, b) => { const p = worldBounds(a, get), q = worldBounds(b, get); return [0, 1, 2].every(i => p.min[i] < q.max[i] && q.min[i] < p.max[i]); };
    function mirror(axis) {
        const list = editable(), c = centerOfBounds(boundsOfAll(list, get)), F = [1, 1, 1], key = ['fx', 'fy', 'fz'][axis], pos = ['x', 'y', 'z'][axis];
        F[axis] = -1;
        const m = diag3(...F);
        for (const o of list) { [o.rx, o.ry, o.rz] = matToEuler(mul3(m, mul3(rotationOf(o), m))); if (o[key]) delete o[key]; else o[key] = true; o[pos] = round(2 * c[axis] - o[pos]); }
    }
    // Turns an object so that its largest flat side faces the plate.
    function layFlat(o) {
        const parts = flatten([o], get, true).map(p => transformMesh(p.shape.mesh, p.aff)), planes = new Map();
        for (const m of parts) for (let i = 0; i < m.tri.length; i += 3) {
            const [a, b, c] = [0, 1, 2].map(k => [0, 1, 2].map(q => m.pos[m.tri[i + k] * 3 + q])), n = cross(sub(b, a), sub(c, a)), l = len(n);
            if (l < 1e-6) continue;
            const u = n.map(v => v / l), key = u.map(v => Math.round(v * 200)).join() + ':' + Math.round(dot(u, a) * 20), e = planes.get(key);
            if (e) e.area += l; else planes.set(key, { u, at: dot(u, a), area: l });
        }
        const size = Math.max(...sizeOfBounds(worldBounds(o, get)));
        for (const p of [...planes.values()].sort((a, b) => b.area - a.area).slice(0, 200)) {
            if (!parts.every(m => { for (let i = 0; i < m.pos.length; i += 3) if (m.pos[i] * p.u[0] + m.pos[i + 1] * p.u[1] + m.pos[i + 2] * p.u[2] > p.at + size * 1e-3) return false; return true; })) continue;
            const down = [0, 0, -1], q = dot(p.u, down);
            if (q < 0.999999) {
                const axis = q < -0.999999 ? [1, 0, 0] : norm(cross(p.u, down)), s = Math.sqrt(Math.max(0, 1 - q * q)), [x, y, z] = axis, k = 1 - q;
                const m = [q + x * x * k, x * y * k - z * s, x * z * k + y * s, y * x * k + z * s, q + y * y * k, y * z * k - x * s, z * x * k - y * s, z * y * k + x * s, q + z * z * k];
                [o.rx, o.ry, o.rz] = matToEuler(mul3(m, rotationOf(o)));
            }
            break;
        }
        settle(o, 0);
    }
    // Objects that touch travel together, so assembled models stay assembled.
    function clusters(list) {
        const boxes = list.map(o => worldBounds(o, get)), sets = list.map(o => ({ items: [o] }));
        for (let i = 0; i < list.length; i++) for (let j = 0; j < i; j++) if (sets[i] !== sets[j] && [0, 1, 2].every(a => boxes[i].min[a] <= boxes[j].max[a] + 0.05 && boxes[j].min[a] <= boxes[i].max[a] + 0.05)) { const from = sets[i], to = sets[j]; to.items.push(...from.items); for (let k = 0; k < sets.length; k++) if (sets[k] === from) sets[k] = to; }
        return [...new Set(sets)].map(s => ({ items: s.items, bounds: boundsOfAll(s.items, get) }));
    }
    const slide = (items, dx, dy, dz) => { for (const o of items) { o.x = round(o.x + dx); o.y = round(o.y + dy); o.z = round(o.z + (dz || 0)); } };
    function arrange() {
        const groups = clusters(page.objects.filter(o => !o.hidden && !o.locked && o.w !== undefined)).map(g => ({ ...g, s: sizeOfBounds(g.bounds) })).sort((a, b) => b.s[1] - a.s[1]);
        if (!groups.length) return;
        const gap = 5, limit = Math.max(page.plate.w - gap * 2, ...groups.map(g => g.s[0])), area = groups.reduce((v, g) => v + (g.s[0] + gap) * (g.s[1] + gap), 0), wide = clamp(Math.sqrt(area) * 1.25, Math.max(...groups.map(g => g.s[0])), limit), rows = [];
        for (const g of groups) { let r = rows.find(q => q.w + gap + g.s[0] <= wide + 1e-6); if (!r) rows.push(r = { w: -gap, d: 0, items: [] }); r.items.push([g, r.w + gap]); r.w += gap + g.s[0]; r.d = Math.max(r.d, g.s[1]); }
        let y = (rows.reduce((v, r) => v + r.d, 0) + gap * (rows.length - 1)) / 2;
        for (const r of rows) { for (const [g, x] of r.items) slide(g.items, Math.round((x - r.w / 2 - g.bounds.min[0]) * 10) / 10, Math.round((y - r.d / 2 - g.s[1] / 2 - g.bounds.min[1]) * 10) / 10, -g.bounds.min[2]); y -= r.d + gap; }
    }
    function setView(id) {
        const c = goal || cam || homeCamera(HOME);
        if (id === 'view-perspective') { moveCamera({ ...c, ortho: !c.ortho }, false); return; }
        moveCamera(homeCamera({ 'view-home': HOME, 'view-top': { yaw: 0, pitch: 90 }, 'view-front': { yaw: 0, pitch: 0 }, 'view-right': { yaw: 90, pitch: 0 } }[id], c.ortho), true);
    }
    function runAction(id) {
        if (id.startsWith('view-')) { if (VIEWS.some(v => v.id === id)) { ready(); setView(id); } return; }
        if (readOnly() || !ACTIONS.some(a => a.id === id)) return;
        cancelAll();
        if (id === 'arrange') { if (page.objects.length) { arrange(); commit(); } return; }
        if (id === 'lock' || id === 'unlock') { const list = selected(); if (!list.length) return; for (const o of list) if (id === 'lock') o.locked = true; else delete o.locked; commit(); ctx.selectionChanged(); return; }
        const list = editable();
        if (!list.length) return;
        if (id === 'union' || id === 'subtract' || id === 'intersect') { combine(id); return; }
        if (id === 'separate') { if (list.some(o => o.type === 'bool')) breakUp(['bool']); return; }
        if (id === 'drop') for (const g of clusters(list)) slide(g.items, 0, 0, -g.bounds.min[2]);
        else if (id === 'center') { const c = centerOfBounds(boundsOfAll(list, get)); slide(list, -c[0], -c[1]); }
        else if (id === 'lay-flat') list.forEach(layFlat);
        else mirror({ 'mirror-x': 0, 'mirror-y': 1, 'mirror-z': 2 }[id]);
        commit();
    }
    function actions() {
        const list = selected(), one = id => { const a = ACTIONS.find(q => q.id === id); return { ...a }; };
        if (!list.length) return [...(readOnly() ? [] : [{ ...one('arrange'), disabled: !page.objects.length }]), ...VIEWS.map(v => v.id === 'view-perspective' ? { ...v, active: !(goal || cam || {}).ortho } : { ...v })];
        if (readOnly()) return [];
        const open = editable(), few = open.length < 2, none = !open.length;
        return [...['union', 'subtract', 'intersect'].map(id => ({ ...one(id), disabled: few })), ...(open.some(o => o.type === 'bool') ? [one('separate')] : []), ...['drop', 'center', 'lay-flat', 'mirror-x', 'mirror-y', 'mirror-z'].map(id => ({ ...one(id), disabled: none })), one(list.every(o => o.locked) ? 'unlock' : 'lock')];
    }

    /* properties */
    const paint = (o, color) => { o.color = color; if (o.children) for (const c of o.children) paint(c, color); };
    const fieldsOf = o => { const type = TYPES[o.type]; return type.uses ? type.uses(o) : Object.keys(type.fields || {}); };
    function getProperties() {
        const list = selected(), out = [], same = f => { const v = f(list[0]); return list.every(o => f(o) === v) ? v : undefined; };
        const add = (key, labelKey, section, type, value, extra) => out.push({ key, labelKey, section, type, value, ...extra });
        if (!list.length) {
            const p = page.plate, preset = PLATES.findIndex(q => q[0] === p.w && q[1] === p.d && q[2] === p.h), mm = { min: 10, max: 5000, step: 5, unit: 'mm' };
            add('platePreset', 'design_plate_size', 'design_plate_size', 'select', preset < 0 ? 'custom' : String(preset), { options: [...PLATES.map((q, i) => ({ value: String(i), label: q.join(' \u00d7 ') + ' mm' })), { value: 'custom', labelKey: 'design_custom' }] });
            add('plateW', 'design_width', 'design_plate_size', 'number', p.w, mm); add('plateD', 'design_depth', 'design_plate_size', 'number', p.d, mm); add('plateH', 'design_height', 'design_plate_size', 'number', p.h, mm);
            add('background', 'design_background', 'design_page', 'color', page.background === 'auto' ? 'none' : page.background, { allowNone: true });
            add('grid', 'design_show_grid', 'design_page', 'toggle', page.grid !== false);
            return out;
        }
        const type = same(o => o.type), far = { min: -100000, max: 100000, step: 1, unit: 'mm' }, size = { min: 0.1, max: 100000, step: 1, unit: 'mm' }, turn = { min: -360, max: 360, step: 15, unit: '\u00b0' }, mm = f => { const v = same(f); return v === undefined ? undefined : round(v, 100); };
        if (type === 'text') { add('text', 'design_text', 'design_text', 'text', same(o => o.text), { multiline: true }); add('font', 'design_font', 'design_text', 'select', same(o => o.font), { options: [...API.FONTS.map(f => ({ ...f, font: true })), ...(list.length === 1 && !API.FONTS.some(f => f.value === list[0].font) ? [{ value: list[0].font, label: list[0].font.split(',')[0].replace(/['"]/g, ''), font: true }] : [])] });
            add('weight', 'design_weight', 'design_text', 'select', same(weightOf), { options: [{ value: 300, labelKey: 'design_light' }, { value: 400, labelKey: 'design_regular' }, { value: 500, label: '500' }, { value: 600, label: '600' }, { value: 700, labelKey: 'design_bold' }] }); }
        add('x', 'design_x', 'design_position', 'number', mm(o => o.x), far); add('y', 'design_y', 'design_position', 'number', mm(o => o.y), far); add('bottom', 'design_above_plate', 'design_position', 'number', mm(bottomOf), far);
        add('w', 'design_width', 'design_size', 'number', mm(o => o.w), size); add('d', 'design_depth', 'design_size', 'number', mm(o => o.d), size); add('h', 'design_height', 'design_size', 'number', mm(o => o.h), size);
        add('keep', 'design_keep_proportions', 'design_size', 'toggle', keepRatio);
        for (const k of ['rx', 'ry', 'rz']) add(k, 'design_' + k[1], 'design_rotation', 'number', mm(o => o[k]), turn);
        if (type) for (const f of fieldsOf(list[0])) { const [labelKey, control, min, max, step, unit] = FIELDS[f]; add(f, labelKey, 'design_shape', control, same(o => o[f]), { min, max, step, ...(unit ? { unit } : {}) }); }
        if (type === 'bool' && list.every(o => o.op === 'subtract')) add('cutColor', 'design_cut_colors', 'design_color', 'toggle', same(o => !!o.cutColor));
        add('color', 'design_color', 'design_color', 'color', same(o => { const p = paletteOf(o); return p.every(c => c === p[0]) ? p[0] : undefined; }), { allowNone: false });
        add('opacity', 'design_opacity', 'design_color', 'range', same(o => Math.round((o.opacity === undefined ? 1 : o.opacity) * 100)), { min: 5, max: 100, step: 5, unit: '%' });
        return out;
    }
    function setProperty(key, value, options) {
        const live = !!(options && options.live);
        if (key === 'keep') { keepRatio = !!value; return; }
        if (readOnly()) return;
        const list = selected(), number = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : NaN;
        if (!list.length) {
            const p = page.plate;
            if (key === 'platePreset') { const q = PLATES[+value]; if (value === 'custom' || !q) return; [p.w, p.d, p.h] = q; }
            else if (key === 'plateW' || key === 'plateD' || key === 'plateH') { if (!Number.isFinite(number)) return; p[key.slice(-1).toLowerCase()] = clamp(number, 10, 5000); }
            else if (key === 'background') page.background = value === 'none' || value === 'auto' ? 'auto' : hexColor(value, page.background);
            else if (key === 'grid') { if (value) delete page.grid; else page.grid = false; }
            else return;
            if (live) render(); else commit();
            return;
        }
        // Dragging a slider always works from the starting values, so nothing drifts.
        const ids = selection.join();
        if (!liveBase || liveBase.key !== key || liveBase.ids !== ids) liveBase = { key, ids, start: snapshot(list), low: new Map(list.map(o => [o.id, bottomOf(o)])) };
        const base = liveBase;
        for (const o of list) {
            const s = base.start.get(o.id), low = base.low.get(o.id);
            if (key === 'color') { const c = hexColor(value, null); if (c) paint(o, c); }
            else if (key === 'opacity') { if (Number.isFinite(number)) { const a = clamp(number / 100, 0.05, 1); if (a === 1) delete o.opacity; else o.opacity = a; } }
            else if (key === 'cutColor') { if (o.type === 'bool') { if (value) o.cutColor = true; else delete o.cutColor; } }
            else if (key === 'text' || key === 'font' || key === 'weight') {
                if (o.type !== 'text' || (key === 'weight' && o.locked)) continue;
                const before = shapeOf(o, get), k = o.w !== undefined && before.size[0] ? [o.w / before.size[0], o.d / before.size[1]] : [s.k || 0.2, s.k || 0.2];
                if (key === 'text') o.text = String(value).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, ''); else if (key === 'font') o.font = safeFont(value); else setWeight(o, value);
                const next = fontReady(o.font, weightOf(o)) ? shapeOf(o, get) : null;
                if (!next) { o.size = round(k[1] * 100); delete o.w; delete o.d; }
                else if (next.size[0]) { s.k = k[1]; if (Math.abs(k[0] - k[1]) > 1e-6 && !before.size[0]) k[0] = k[1]; o.w = Math.max(round(next.size[0] * k[0]), 0.01); o.d = Math.max(round(next.size[1] * k[1]), 0.01); }
                else s.k = k[1];
            } else if (!Number.isFinite(number) || o.locked) continue;
            else if (key === 'x' || key === 'y') o[key] = clamp(number, -1e5, 1e5);
            else if (key === 'bottom') o.z = round(s.z + number - low);
            else if (key === 'w' || key === 'd' || key === 'h') {
                if (s[key] === undefined) continue;
                const size = clamp(number, 0.1, 1e5);
                if (keepRatio) { const f = size / s[key]; for (const k of ['w', 'd', 'h']) o[k] = clamp(round(s[k] * f), 0.01, 1e5); scaleFields(o, s, f); } else o[key] = size;
                o.z = s.z; settle(o, low);
            } else if (key === 'rx' || key === 'ry' || key === 'rz') { o[key] = number % 360; o.z = s.z; settle(o, low); }
            else if (FIELDS[key] && key in (TYPES[o.type].fields || {})) { const f = FIELDS[key], v = clamp(number, f[2], f[3]); o[key] = WHOLE[key] ? Math.round(v) : v; }
        }
        if (live) render(); else commit();
    }

    // Bold on or off for the selected text (Ctrl+B).
    function toggleBold() {
        const list = editable().filter(o => o.type === 'text');
        if (list.length && !readOnly()) setProperty('weight', list.some(o => weightOf(o) < 600) ? 700 : 400);
    }

    /* the rest of the contract */
    function align(how) {
        const list = editable();
        if (!list.length || readOnly()) return;
        const horizontal = { left: -1, center: 0, right: 1 }, vertical = { bottom: -1, middle: 0, top: 1 }, a = how in horizontal ? 0 : how in vertical ? 1 : -1;
        if (a < 0) return;
        const side = a ? vertical[how] : horizontal[how], half = a ? page.plate.d / 2 : page.plate.w / 2, area = list.length > 1 ? boundsOfAll(list, get) : { min: [-half, -half, 0], max: [half, half, 0] };
        for (const o of list) { const b = worldBounds(o, get), d = side < 0 ? area.min[a] - b.min[a] : side > 0 ? area.max[a] - b.max[a] : (area.min[a] + area.max[a] - b.min[a] - b.max[a]) / 2; slide([o], a ? 0 : d, a ? d : 0); }
        commit();
    }
    function distribute(axis) {
        const a = { x: 0, horizontal: 0, h: 0, y: 1, vertical: 1, v: 1, z: 2 }[axis], list = editable();
        if (a === undefined || list.length < 3 || readOnly()) return;
        const boxes = list.map(o => ({ o, b: worldBounds(o, get) })).sort((p, q) => p.b.min[a] + p.b.max[a] - q.b.min[a] - q.b.max[a]), first = boxes[0].b, last = boxes[boxes.length - 1].b;
        const gap = (last.max[a] - first.min[a] - boxes.reduce((v, q) => v + q.b.max[a] - q.b.min[a], 0)) / (boxes.length - 1);
        let at = first.min[a];
        for (const { o, b } of boxes) { const d = [0, 0, 0]; d[a] = at - b.min[a]; slide([o], ...d); at += b.max[a] - b.min[a] + gap; }
        commit();
    }
    function order(how) {
        if (readOnly() || !selection.length) return;
        const list = page.objects, on = o => selection.includes(o.id), before = list.map(o => o.id);
        let next = list.slice();
        if (how === 'front') next = [...list.filter(o => !on(o)), ...list.filter(on)];
        else if (how === 'back') next = [...list.filter(on), ...list.filter(o => !on(o))];
        else if (how === 'forward') { for (let i = next.length - 2; i >= 0; i--) if (on(next[i]) && !on(next[i + 1])) [next[i], next[i + 1]] = [next[i + 1], next[i]]; }
        else if (how === 'backward') { for (let i = 1; i < next.length; i++) if (on(next[i]) && !on(next[i - 1])) [next[i], next[i - 1]] = [next[i - 1], next[i]]; }
        if (sameIds(before, next.map(o => o.id))) return;
        list.splice(0, list.length, ...next); commit();
    }
    function nudge(dx, dy, big) {
        const list = editable();
        if (!list.length || readOnly()) return;
        // Follow the screen in quarter turns, so "right" always moves right.
        const turns = Math.round((((goal || cam || HOME).yaw % 360) + 360) % 360 / 90) % 4, [s, c] = sinCos(turns * 90), k = big ? 10 : 1;
        slide(list, (dx * c - dy * s) * k, (dx * s + dy * c) * k);
        commit();
    }
    function layers() {
        const out = [], walk = (list, depth) => { for (let i = list.length - 1; i >= 0; i--) { const o = list[i]; out.push({ id: o.id, name: layerName(o, t), icon: TYPES[o.type].icon, locked: !!o.locked, hidden: !!o.hidden, depth }); if (o.children) walk(o.children, depth + 1); } };
        walk(page.objects, 0);
        return out;
    }
    function setLayer(id, change) {
        const found = findDeep(id);
        if (!found || readOnly() || !change) return;
        const o = found.object;
        if (change.name !== undefined) { const n = safeName(String(change.name)).trim(); if (n) o.name = n; else delete o.name; }
        for (const k of ['locked', 'hidden']) if (change[k] !== undefined) { if (change[k]) o[k] = true; else delete o[k]; }
        commit(); ctx.selectionChanged();
    }
    function moveLayer(id, targetId, where) {
        const a = findDeep(id), b = findDeep(targetId);
        if (!a || !b || readOnly() || a.list !== b.list || a.object === b.object) return;
        const list = a.list;
        list.splice(list.indexOf(a.object), 1);
        // Layers are listed top-most first, so "before" in the list is above in the array.
        list.splice(list.indexOf(b.object) + (where === 'before' ? 1 : 0), 0, a.object);
        commit();
    }
    function setPage(next) {
        cancelAll();
        const same = page && next.id === page.id, camera = same && cam && cameraTouched ? { ...(goal || cam) } : null;
        page = next;
        if (!page.plate || !Array.isArray(page.objects)) Object.assign(page, normalizePage(page));
        liveBase = null; hover = null; baseKey = '';
        resolveAll();
        selection = selection.filter(id => byId(id));
        if (camera) { tween = goal = null; cam = camera; if (!readOnly()) storeCameraQuietly(); }
        else { tween = goal = null; cameraTouched = !!page.camera; cam = page.camera ? normalizeCamera(page.camera) : null; }
        syncControls(); render();
    }
    function storeCameraQuietly() { const c = cam; page.camera = { yaw: round(c.yaw, 100), pitch: round(c.pitch, 100), dist: round(c.dist, 100), x: round(c.x, 100), y: round(c.y, 100), z: round(c.z, 100), ...(c.ortho ? { ortho: true } : {}) }; }
    function resize() { if (measure()) { if (!cameraTouched) cam = null; if (active && W && H && !destroyed) { if (raf) { win.cancelAnimationFrame(raf); raf = 0; } draw(win.performance.now()); } } else render(); }
    function setActive(on) {
        active = !!on;
        listen(active);
        if (active) { render(); return; }
        cancelAll(); stopTween();
        if (raf) { win.cancelAnimationFrame(raf); raf = 0; }
    }
    function destroy() {
        if (destroyed) return;
        cancelAll(); listen(false); destroyed = true; active = false;
        win.cancelAnimationFrame(raf); win.cancelAnimationFrame(hoverFrame); win.clearTimeout(longPress);
        glCanvas.removeEventListener('webglcontextlost', onLost); glCanvas.removeEventListener('webglcontextrestored', onRestored);
        if (gl) gl.dispose();
        root.remove();
    }
    function setTool(id) { if (!TOOLS.some(q => q.id === id) || id === tool) return; cancelAll(); tool = id; hover = null; surface.style.cursor = id === 'pan' ? 'grab' : ''; ctx.toolChanged(id); render(); }
    syncControls();

    return {
        setPage, render() { syncControls(); render(); }, resize, setActive, destroy,
        getSelection: () => selection.slice(), select: ids => { setSelection(Array.isArray(ids) ? ids : []); }, selectAll() { setSelection(page.objects.filter(o => !o.hidden && !o.locked).map(o => o.id)); },
        insert, addObjects, copySelection: () => clone(selected()),
        deleteSelection() { const gone = selected().filter(o => !o.locked).map(o => o.id); if (!gone.length || readOnly()) return; cancelAll(); page.objects.splice(0, page.objects.length, ...page.objects.filter(o => !gone.includes(o.id))); setSelection(selection.filter(id => !gone.includes(id))); commit(); },
        duplicateSelection: () => addObjects(clone(selected())),
        nudge, group() { if (canGroup()) wrap('group').apply(); }, ungroup() { if (canUngroup()) breakUp(['group', 'bool']); }, canGroup, canUngroup, align, distribute, order,
        getProperties, setProperty, runAction, actions, setTool, getTool: () => tool, TOOLS,
        getZoom: () => { ready(); return (goal || cam) ? fullDistance() / (goal || cam).dist : 1; },
        setZoom(z) { if (!ready() || !(z > 0)) return; stopTween(); moveCamera({ ...cam, dist: clamp(fullDistance() / z, 3, 20000) }, false); },
        zoomFit() { if (!ready()) return; const list = selected().filter(o => !o.hidden), b = list.length ? boundsOfAll(list, get) : contentBounds() || plateBounds(); moveCamera(fitCamera(goal || cam, b, W, H, 0.8), true); },
        isEditing: () => false, stopEditing() {}, toggleBold, layers, setLayer, moveLayer,
        isBusy: () => !!drag || pointers.size > 0,
        // Where objects are on the canvas, in pixels: used for other people's selections and comment marks.
        boxOf(ids) {
            const list = ids.map(rootIdOf).map(byId).filter(Boolean);
            if (!view || !list.length) return null;
            const points = cornersOf(boundsOfAll(list, get)).map(p => view.project(p)).filter(p => view.ortho || p[2] > view.near);
            if (!points.length) return null;
            const xs = points.map(p => p[0]), ys = points.map(p => p[1]), x = Math.min(...xs), y = Math.min(...ys);
            return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
        }
    };
}

const layerName = (o, t) => o.name || (o.type === 'text' && o.text ? o.text.replace(/\s+/g, ' ').trim() : '') || t(TYPES[o.type].label);

const API = {
    layerName, STRINGS, INSERTS, TEMPLATES, EXPORTS, ACTIONS, TOOLS, FONTS, PLATES,
    createPage, normalizePage, exportPage, thumbnail, createStage, printCheck, stats, importModel, fromOutline, fromImage, pictureInfo, pictureLongSide,
    kit: { builder }, // used by design-templates.js
    // Building blocks, also used by the tests.
    core: { GENERATORS, TYPES, inspect, extrude, triangulateLoops, nestContours, csgPair, unionAll, snapMesh, transformMesh, volumeOf, boundsOfPositions, flatten, shapeOf, resolve, eulerToMat, matToEuler, mul3, encodeMesh, decodeMesh, crc32, solidsOf, writeSTL, writeOBJ, write3MF, writeGLB, simplifyLoop, marchingSquares, lookup, worldBounds, viewOf, fitCamera, affineOf }
};
if (typeof window !== 'undefined') window.OmniDesign3D = API;
if (typeof module === 'object' && module.exports) module.exports = API;
})();
