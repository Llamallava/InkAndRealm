// Ink & Realm ink-and-wash drawing kit: reusable "brushes" for drawing assets from code.
// Everything is in meters (y down, light from the top-left). Every function takes its randomness from the
// seeded rng it is given, so the same seed always draws the same thing.
//
// The look: flat watercolour washes (2-3 tones per material), sepia ink linework whose weight follows the
// light (thin on the lit upper-left, heavy on the shaded lower-right), scalloped leaf edges, and hatching
// clipped to the shaded areas. These are things code does better than a hand: perfectly consistent light,
// line weight and hatch angle across every asset.

export const INK = "#34281c"; // the terrain's ink (rgb 52, 40, 28 in the editor), so objects and terrain match

// The light comes from the top-left. LIGHT points toward it.
export const LIGHT = norm([-0.6, -0.8]);

export function norm(v) { const l = Math.hypot(v[0], v[1]) || 1; return [v[0] / l, v[1] / l]; }
export const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export function smooth(e0, e1, x) { const t = clamp((x - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t); }
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1];

// Number formatting: centimeter precision keeps files small and is far below a pixel at the closest zoom.
// Leading zeros are dropped (".25", "-.5"): valid SVG, and about a tenth smaller.
export const f = (v) => { const s = String(Math.round(v * 100) / 100); return s === "-0" ? "0" : s.replace(/^(-?)0\./, "$1."); };
export const P = (p) => `${f(p[0])} ${f(p[1])}`;
export const polyD = (pts) => "M" + pts.map(P).join("L") + "Z";

const hexRgb = (c) => [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16));
export const mix = (a, b, t) => "#" + hexRgb(a).map((v, i) => Math.round(v + (hexRgb(b)[i] - v) * clamp(t, 0, 1)).toString(16).padStart(2, "0")).join("");

// Smooth periodic noise on an angle (a few random sine harmonics): irregular but closed outlines.
export function ringNoise(r, terms = 4) {
    const k = Array.from({ length: terms }, (_, i) => ({ f: i + 2, a: (r() * 2 - 1) / (i + 2), p: r() * Math.PI * 2 }));
    return (th) => k.reduce((s, t) => s + t.a * Math.sin(t.f * th + t.p), 0);
}

// ------------------------------------------------------------------ scalloped rings (foliage clumps)
// A closed outline made of outward bulges ("scallops") meeting in small cusps: the way an illustrator
// draws a mass of leaves. size = typical scallop chord in meters; height = bulge height / chord.
export function scallopRing(r, { cx, cy, R, sy = 1, size = 0.7, height = 0.24, irregular = 0.1, soft = 0.14 }) {
    const noise = ringNoise(r);
    const perim = Math.PI * R * (1 + sy);
    const N = Math.max(5, Math.round(perim / size));
    const w = Array.from({ length: N }, () => 0.55 + r() * 0.9);
    const total = w.reduce((a, b) => a + b, 0);
    const angles = [];
    let acc = r() * Math.PI * 2;
    for (const wi of w) { angles.push(acc); acc += (wi / total) * Math.PI * 2; }
    const at = (th) => { const rad = R * (1 + irregular * noise(th)); return [cx + Math.cos(th) * rad, cy + Math.sin(th) * rad * sy]; };
    const notches = angles.map(at);
    const segs = [];
    for (let i = 0; i < N; i++) {
        const A = notches[i], B = notches[(i + 1) % N];
        const thA = angles[i], thB = i + 1 < N ? angles[i + 1] : angles[0] + Math.PI * 2;
        const tm = (thA + thB) / 2;
        const d = norm([Math.cos(tm), Math.sin(tm) * sy]);
        const chord = Math.hypot(B[0] - A[0], B[1] - A[1]);
        const t = norm([B[0] - A[0], B[1] - A[1]]);
        const k = 1.33 * chord * height * (0.75 + r() * 0.55);
        segs.push({
            A, B,
            C1: [A[0] + d[0] * k + t[0] * chord * soft, A[1] + d[1] * k + t[1] * chord * soft],
            C2: [B[0] + d[0] * k - t[0] * chord * soft, B[1] + d[1] * k - t[1] * chord * soft]
        });
    }
    return { cx, cy, R, sy, segs };
}
// A scalloped ring whose lower lobes hang: on the lower half the bulges lean downward and grow longer (by up
// to `drip` times, varied per lobe), so the outline reads as leaves drooping from a clump (birch, weeping
// sprays). Same shape object as scallopRing, so ringD, ringPoly and shadedArc work on it.
export function dripRing(r, { cx, cy, R, sy = 1, size = 0.7, height = 0.24, irregular = 0.1, soft = 0.14, drip = 1, lean = 0.6 }) {
    const noise = ringNoise(r);
    const perim = Math.PI * R * (1 + sy);
    const N = Math.max(5, Math.round(perim / size));
    const w = Array.from({ length: N }, () => 0.55 + r() * 0.9);
    const total = w.reduce((a, b) => a + b, 0);
    const angles = [];
    let acc = r() * Math.PI * 2;
    for (const wi of w) { angles.push(acc); acc += (wi / total) * Math.PI * 2; }
    const at = (th) => { const rad = R * (1 + irregular * noise(th)); return [cx + Math.cos(th) * rad, cy + Math.sin(th) * rad * sy]; };
    const notches = angles.map(at);
    const segs = [];
    for (let i = 0; i < N; i++) {
        const A = notches[i], B = notches[(i + 1) % N];
        const thA = angles[i], thB = i + 1 < N ? angles[i + 1] : angles[0] + Math.PI * 2;
        const tm = (thA + thB) / 2;
        const down = Math.max(0, Math.sin(tm)) ** 1.5;
        const d = norm([Math.cos(tm) * (1 - lean * down), Math.sin(tm) * sy + lean * down]);
        const chord = Math.hypot(B[0] - A[0], B[1] - A[1]);
        const t = norm([B[0] - A[0], B[1] - A[1]]);
        const k = 1.33 * chord * height * (0.75 + r() * 0.55) * (1 + drip * down * (0.4 + r() * 0.9));
        const sft = soft * (1 - 0.6 * down);
        segs.push({
            A, B,
            C1: [A[0] + d[0] * k + t[0] * chord * sft, A[1] + d[1] * k + t[1] * chord * sft],
            C2: [B[0] + d[0] * k - t[0] * chord * sft, B[1] + d[1] * k - t[1] * chord * sft]
        });
    }
    return { cx, cy, R, sy, segs };
}
export const ringD = (ring) => "M" + P(ring.segs[0].A) + ring.segs.map(s => `C${P(s.C1)} ${P(s.C2)} ${P(s.B)}`).join("") + "Z";

const cubic = (s, t) => {
    const u = 1 - t;
    return [0, 1].map(i => u * u * u * s.A[i] + 3 * u * u * t * s.C1[i] + 3 * u * t * t * s.C2[i] + t * t * t * s.B[i]);
};
// The ring as a polygon (for hit tests and hatching).
export function ringPoly(ring, per = 6) {
    const pts = [];
    for (const s of ring.segs) for (let i = 0; i < per; i++) pts.push(cubic(s, i / per));
    return pts;
}

// ------------------------------------------------------------------ geometry helpers
export function inPoly(p, poly) {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const a = poly[i], b = poly[j];
        if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]) inside = !inside;
    }
    return inside;
}

// Parameter intervals [t0, t1] where the line o + t*d is inside the polygon (even-odd).
function lineIntervals(o, d, poly) {
    const ts = [];
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const a = poly[j], b = poly[i];
        const e = [b[0] - a[0], b[1] - a[1]];
        const den = d[0] * e[1] - d[1] * e[0];
        if (Math.abs(den) < 1e-12) continue;
        const w = [a[0] - o[0], a[1] - o[1]];
        const t = (w[0] * e[1] - w[1] * e[0]) / den;
        const s = (w[0] * d[1] - w[1] * d[0]) / den;
        if (s >= 0 && s < 1) ts.push(t);
    }
    ts.sort((x, y) => x - y);
    const out = [];
    for (let i = 0; i + 1 < ts.length; i += 2) out.push([ts[i], ts[i + 1]]);
    return out;
}
function subtractIntervals(keep, cut) {
    let out = keep;
    for (const [c0, c1] of cut) {
        const next = [];
        for (const [k0, k1] of out) {
            if (c1 <= k0 || c0 >= k1) { next.push([k0, k1]); continue; }
            if (c0 > k0) next.push([k0, c0]);
            if (c1 < k1) next.push([c1, k1]);
        }
        out = next;
    }
    return out;
}

// Hatch strokes: parallel lines at `angle` (radians, screen space), `spacing` apart, inside every polygon
// of `inside` and outside every polygon of `outside`. Ends are jittered and some strokes are dropped or
// shortened, so it reads as drawn by hand rather than ruled. Returns [[p0, p1], ...].
export function hatch(r, { inside, outside = [], angle, spacing, inset = 0.04, drop = 0.12, minLen = 0.1, wobble = 0.15 }) {
    const d = [Math.cos(angle), Math.sin(angle)];
    const nrm = [-d[1], d[0]];
    const all = inside.flat();
    const proj = all.map(p => dot(p, nrm));
    const lo = Math.min(...proj), hi = Math.max(...proj);
    const out = [];
    for (let s = lo + spacing * (0.3 + r() * 0.4); s < hi; s += spacing * (1 + (r() - 0.5) * wobble)) {
        const o = [nrm[0] * s, nrm[1] * s];
        let iv = [];
        for (const poly of inside) iv.push(...lineIntervals(o, d, poly));
        for (const poly of outside) iv = subtractIntervals(iv, lineIntervals(o, d, poly));
        for (let [t0, t1] of iv) {
            if (r() < drop) continue;
            t0 += inset + r() * spacing * 0.6;
            t1 -= inset + r() * spacing * 0.6;
            if (t1 - t0 < minLen) continue;
            out.push([[o[0] + d[0] * t0, o[1] + d[1] * t0], [o[0] + d[0] * t1, o[1] + d[1] * t1]]);
        }
    }
    return out;
}
export const segsD = (segs) => segs.map(([a, b]) => `M${P(a)}L${P(b)}`).join("");

// ------------------------------------------------------------------ ribbons (trunks, limbs, roots)
export function bezier(p0, p1, p2, p3, n) {
    return Array.from({ length: n + 1 }, (_, i) => cubic({ A: p0, C1: p1, C2: p2, B: p3 }, i / n));
}
// Unit normals along a centerline. The first points toward `side` (default: screen right); each next one
// keeps the same orientation as the one before, so a ribbon along a curve never twists.
export function normals(pts, side = [1, 0.15]) {
    const out = [];
    pts.forEach((p, i) => {
        const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
        let n = norm([-(b[1] - a[1]), b[0] - a[0]]);
        if (dot(n, i === 0 ? side : out[i - 1]) < 0) n = [-n[0], -n[1]];
        out.push(n);
    });
    return out;
}

// The part of a closed ring's outline that faces away from the light (outward normal · LIGHT < limit),
// as one open polyline: where a hand-drawn mark sits under a cluster of leaves.
export function shadedArc(ring, limit = -0.2, per = 5) {
    const pts = ringPoly(ring, per);
    const facing = pts.map(p => dot(norm([p[0] - ring.cx, (p[1] - ring.cy) / ring.sy]), LIGHT) < limit);
    const start = facing.indexOf(false);
    if (start < 0) return null;
    let best = [], cur = [];
    for (let k = 1; k <= pts.length; k++) {
        const i = (start + k) % pts.length;
        if (facing[i]) cur.push(pts[i]);
        else { if (cur.length > best.length) best = cur; cur = []; }
    }
    if (cur.length > best.length) best = cur;
    return best.length >= 3 ? best : null;
}
// A band across a ribbon, from fraction f0 to f1 of its width (-0.5 = left/lit edge, 0.5 = right/shade edge).
// `widths` is one width per centerline point; `wob` optionally wobbles the band edges.
export function band(pts, widths, f0, f1, side, wob = null) {
    const ns = normals(pts, side);
    const at = (i, fr) => {
        const w = widths[i] * (fr + (wob ? wob(i, fr) : 0));
        return [pts[i][0] + ns[i][0] * w, pts[i][1] + ns[i][1] * w];
    };
    const left = pts.map((_, i) => at(i, f0)), right = pts.map((_, i) => at(i, f1));
    return [...left, ...right.reverse()];
}
// A line along a ribbon at fraction fr of its width, between centerline indices i0..i1.
export function alongLine(pts, widths, fr, i0, i1, side, jit = () => 0) {
    const ns = normals(pts, side);
    const out = [];
    for (let i = i0; i <= i1; i++) {
        const w = widths[i] * fr + jit(i);
        out.push([pts[i][0] + ns[i][0] * w, pts[i][1] + ns[i][1] * w]);
    }
    return out;
}
export const lineD = (pts) => "M" + pts.map(P).join("L");

// A tapered ink stroke along a polyline: a filled shape, thickest in the middle (or where weight() says).
export function taperStroke(pts, width, weight = (t) => Math.sin(Math.PI * t) ** 0.6) {
    const ns = normals(pts, [0, 1]);
    const L = pts.length - 1;
    const left = [], right = [];
    pts.forEach((p, i) => {
        const w = width * weight(i / L) / 2;
        left.push([p[0] + ns[i][0] * w, p[1] + ns[i][1] * w]);
        right.push([p[0] - ns[i][0] * w, p[1] - ns[i][1] * w]);
    });
    return polyD([...left, ...right.reverse()]);
}

// ------------------------------------------------------------------ leaves (close-up detail)
// A lobed leaf outline in unit space: stalk at (0,0), tip at (1,0). Define it once in <defs> and place it
// many times with useAt(), so a crown full of leaves stays small.
export function leafD(r, { lobes = 3, width = 0.3, pts = 26 } = {}) {
    const ph = r() * 0.4;
    const half = (t, side) => {
        const body = Math.sin(Math.PI * Math.pow(t, 0.85)) ** 0.75;
        const lobe = lobes ? 0.66 + 0.34 * Math.abs(Math.cos(lobes * Math.PI * t + ph)) ** 0.6 : 1;
        return width * body * lobe * (side > 0 ? 1 : 0.92);
    };
    const top = [], bottom = [];
    for (let i = 0; i <= pts; i++) {
        const t = i / pts;
        top.push([t, -half(t, 1)]);
        bottom.push([t, half(t, -1)]);
    }
    return polyD([[-0.08, 0], ...top, ...bottom.reverse()]);
}
// A <use> of a unit-space shape at (x, y), turned by `angle` radians and scaled to `size` meters.
export const useAt = (id, x, y, angle, size, attrs = "") =>
    `<use href="#${id}" transform="translate(${f(x)} ${f(y)})rotate(${Math.round(angle * 180 / Math.PI)})scale(${f(size)})"${attrs ? " " + attrs : ""}/>`;

// Union of ellipses as one path, all wound clockwise, so a nonzero fill never double-darkens overlaps.
export const ellipseD = (cx, cy, rx, ry) =>
    `M${P([cx + rx, cy])}A${f(rx)} ${f(ry)} 0 1 1 ${P([cx - rx, cy])}A${f(rx)} ${f(ry)} 0 1 1 ${P([cx + rx, cy])}Z`;
// A polygon wound the same way as ellipseD (clockwise on screen).
export function clockwise(pts) {
    let a = 0;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) a += pts[j][0] * pts[i][1] - pts[i][0] * pts[j][1];
    return a >= 0 ? pts : [...pts].reverse();
}
