// Ink & Realm art generator: draws the SVGs for map assets from code (ASSET_GUIDE.md, sections 1 and 9).
// Each asset is drawn in meters with a fixed random seed, so the same code always produces the same files.
// It reproduces every approved v1 byte for byte.
//
// Run from tools/assets:
//   npm run art -- <asset> [<asset> ...]          write into the asset's newest version folder, which must be a draft
//   npm run art -- <asset> --out <dir>            write a copy under <dir>/<type>/<style>/<variant>/ instead (experiments)
//   npm run art -- <asset> --outline 1,3,5        multiply outline widths per LOD (LOD0,LOD1,LOD2) for comparisons
// Assets: oak, cottage, villager, plains, lake, swamp, deep-ocean.
//
// Approved versions are frozen. To change one, run `npm run new -- <type> <style>` first (it copies the
// approved files into a new draft version), edit the drawing code below, then run this.
import fs from "node:fs";
import path from "node:path";
import { MAP_ASSET_ROOT, readJson } from "../lib/registry.mjs";

const argv = process.argv.slice(2);
const flag = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : null; };
const OUT = flag("--out");
const OUTLINE = (flag("--outline") || "1,1,1").split(",").map(Number); // outline width multiplier per LOD
const n = (v) => String(Math.round(v * 1000) / 1000);
const pt = (p) => `${n(p[0])} ${n(p[1])}`;

function rng(seed) {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6D2B79F5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}
const hex = (c) => [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16));
const mix = (a, b, t) => "#" + hex(a).map((v, i) => Math.round(v + (hex(b)[i] - v) * t).toString(16).padStart(2, "0")).join("");
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

function doc(c, body, defs = "") {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${c.w}" height="${c.h}" viewBox="0 0 ${c.w} ${c.h}">\n`
        + (defs ? `<defs>\n${defs}\n</defs>\n` : "")
        + `<g transform="translate(${n(c.ax)} ${n(c.ay)}) scale(${c.upm})" stroke-linejoin="round" stroke-linecap="round">\n${body}\n</g>\n</svg>\n`;
}
const poly = (pts) => "M" + pts.map(pt).join("L") + "Z";

// Leafy "cloud" blob: notch points near 0.9R joined by round outward arcs. sy squashes it.
function blob(r, cx, cy, R, bumps, jitter = 0.14, sy = 1) {
    const a0 = r() * Math.PI * 2;
    const step = (Math.PI * 2) / bumps;
    const pts = [], arcs = [];
    for (let i = 0; i < bumps; i++) {
        const a = a0 + i * step + (r() - 0.5) * 0.3 * step;
        const rad = R * (0.9 + (r() - 0.5) * jitter);
        pts.push([cx + Math.cos(a) * rad, cy + Math.sin(a) * rad * sy]);
        arcs.push(0.56 + r() * 0.14); // arc radius as a fraction of the chord: smaller = rounder bump
    }
    let d = "M" + pt(pts[0]);
    for (let i = 0; i < bumps; i++) {
        const a = pts[i], b = pts[(i + 1) % bumps];
        const rr = Math.hypot(b[0] - a[0], b[1] - a[1]) * arcs[i];
        d += `A${n(rr)} ${n(rr)} 0 0 1 ${pt(b)}`;
    }
    return d + "Z";
}

// Helpers for seamless ground textures, drawn in meters on a TILE x TILE square. Anything near an edge is
// repeated at the neighbouring tile offsets so it continues across the seam.
function tileKit(TILE, r) {
    const m = (v) => String(Math.round(v * 100) / 100);
    const mp = (p) => `${m(p[0])} ${m(p[1])}`;
    // Neighbour offsets at which something at (x, y) with the given reach is (partly) inside the tile.
    const offsets = (x, y, reach) => {
        const out = [];
        for (const ox of [-TILE, 0, TILE]) for (const oy of [-TILE, 0, TILE]) {
            const px = x + ox, py = y + oy;
            if (px + reach >= 0 && px - reach <= TILE && py + reach >= 0 && py - reach <= TILE) out.push([ox, oy]);
        }
        return out;
    };
    // One path element per needed offset (for shapes whose path is built once, like blobs).
    const wrap = (d, attrs, x, y, reach) => offsets(x, y, reach)
        .map(([ox, oy]) => `<path transform="translate(${n(ox)} ${n(oy)})" d="${d}" ${attrs}/>`).join("");
    // Jittered grid of points: even coverage, no clumps that read as a repeating stamp.
    const scatter = (cell) => {
        const pts = [];
        for (let gx = 0; gx < TILE; gx += cell) for (let gy = 0; gy < TILE; gy += cell) pts.push([gx + r() * cell, gy + r() * cell]);
        return pts;
    };
    return { m, mp, offsets, wrap, scatter };
}

function write(dir, files) {
    for (const [name, content] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), content);
}

// ---------------------------------------------------------------- OAK
function oak(dir) {
    const c = { upm: 48, w: 864, h: 1074, ax: 324, ay: 750 }; // x -6.75..11.25 m, y -15.625..6.75 m
    const r = rng(1207);
    let OL = 0.05;

    const pal = {
        interior: "#1a2818",
        shade: "#2c4426", shade2: "#35512c",
        mid: ["#4a6b30", "#59793a"],
        lit: ["#6e8f42", "#86a44f"],
        hi: "#a2b965",
        fleck: "#1d2f1a",
        outline: "#182616",
        trunkLit: "#8d6f4f", trunkMid: "#695036", trunkShade: "#3c2d1f", trunkLine: "#2f2319"
    };

    // Major masses of the crown, back (top) to front (bottom).
    const lobes = [
        { x: 0.1, y: -12.15, R: 2.75 },
        { x: 2.75, y: -10.6, R: 2.95 },
        { x: -2.7, y: -10.3, R: 2.9 },
        { x: 0.2, y: -8.3, R: 2.8 },
        { x: -3.55, y: -6.55, R: 2.55 },
        { x: 3.55, y: -6.25, R: 2.6 }
    ];
    const cx = 0, cy = -9.2;
    lobes.forEach((L, i) => {
        L.id = `l${i}`;
        L.t = clamp(0.5 + 0.5 * (-(L.x - cx) / 6 * 0.6 - (L.y - cy) / 5.5 * 0.8), 0, 1);
        L.shape = blob(r, L.x, L.y, L.R, 15 + Math.floor(r() * 4), 0.16);
        L.shade2 = [0, 1, 2].map(() => {
            const a = Math.PI * (0.05 + r() * 0.5), d = L.R * (0.5 + r() * 0.15);
            return blob(r, L.x + Math.cos(a) * d, L.y + Math.sin(a) * d, L.R * (0.26 + r() * 0.08), 7);
        });
        // mid clumps on the upper-left two thirds
        L.mids = [0, 1, 2, 3, 4].map(k => {
            const a = Math.PI * (0.85 + k * 0.2 + (r() - 0.5) * 0.12), d = L.R * (0.18 + r() * 0.3);
            return { d: blob(r, L.x + Math.cos(a) * d, L.y + Math.sin(a) * d, L.R * (0.4 + r() * 0.1), 8 + Math.floor(r() * 2)), k };
        });
        L.lits = [0, 1, 2].map(k => {
            const a = Math.PI * (1.05 + k * 0.17 + (r() - 0.5) * 0.1), d = L.R * (0.42 + r() * 0.12);
            return { d: blob(r, L.x + Math.cos(a) * d, L.y + Math.sin(a) * d, L.R * (0.22 + r() * 0.07), 7), k };
        });
        L.hi = [0, 1].map(() => {
            const a = Math.PI * (1.1 + r() * 0.3), d = L.R * (0.6 + r() * 0.1);
            return blob(r, L.x + Math.cos(a) * d, L.y + Math.sin(a) * d, L.R * (0.07 + r() * 0.03), 5);
        });
        L.flecks = Array.from({ length: 7 }, () => {
            const a = Math.PI * (-0.05 + r() * 0.7), d = L.R * (0.45 + r() * 0.4);
            const x = L.x + Math.cos(a) * d, y = L.y + Math.sin(a) * d, s = 0.22 + r() * 0.1;
            return `M${pt([x - s, y - s * 0.25])}Q${pt([x, y + s * 0.6])} ${pt([x + s, y - s * 0.25])}`;
        });
    });
    const interior = blob(r, 0, -8.4, 4.6, 14, 0.1, 0.95);

    const trunk = "M-0.95 0.05C-0.62 -0.2 -0.6 -0.8 -0.6 -1.6L-0.57 -2.55"
        + "C-1.2 -3.35 -2.15 -4.15 -2.95 -4.95L-2.55 -5.35C-1.85 -4.65 -1.0 -3.95 -0.42 -3.35"
        + "C-0.38 -4.3 -0.34 -5.6 -0.28 -7.2L0.24 -7.2C0.28 -5.6 0.3 -4.4 0.36 -3.3"
        + "C0.95 -3.8 1.85 -4.35 2.7 -4.75L2.98 -4.32C2.1 -3.85 1.15 -3.1 0.62 -2.5"
        + "L0.64 -1.6C0.66 -0.8 0.7 -0.2 1.05 0.05L1.38 0.12L0.72 0.16Q0 0.25 -0.72 0.16L-1.32 0.12Z";
    const bark = ["M-0.3 -0.25C-0.36 -1.0 -0.26 -1.9 -0.33 -2.7", "M0.22 -0.2C0.27 -0.9 0.18 -1.8 0.26 -2.5",
        "M-0.04 -0.9C-0.06 -1.6 0.02 -2.3 -0.04 -3.0", "M-0.45 -0.15Q-0.62 0.0 -0.9 0.08", "M0.48 -0.12Q0.7 0.02 1.0 0.09",
        "M-1.1 -3.55Q-1.6 -4.0 -2.1 -4.5", "M1.1 -3.6Q1.6 -3.95 2.2 -4.3"];
    const knot = "M0.12 -1.55q0.12 -0.12 0.14 0.02q-0.02 0.14 -0.14 -0.02z";

    const trunkGrad = `<linearGradient id="tg" gradientUnits="userSpaceOnUse" x1="-0.7" y1="0" x2="0.7" y2="0">`
        + `<stop offset="0" stop-color="${pal.trunkLit}"/><stop offset="0.42" stop-color="${pal.trunkMid}"/><stop offset="1" stop-color="${pal.trunkShade}"/></linearGradient>`;
    const shapeDefs = lobes.map(L => `<path id="${L.id}" d="${L.shape}"/>`).join("\n") + `\n<path id="ci" d="${interior}"/>`;

    const trunkSvg = (detail) => `<path d="${trunk}" fill="url(#tg)" stroke="${pal.trunkLine}" stroke-width="${n(OL)}"/>`
        + (detail ? `\n<g fill="none" stroke="${pal.trunkLine}" stroke-width="0.05" opacity="0.6">${bark.map(d => `<path d="${d}"/>`).join("")}<path d="${knot}"/></g>` : "");

    function lodFull(level) {
        OL = 0.05 * OUTLINE[level];
        let s = `<use href="#ci" fill="${pal.interior}"/>\n`;
        s += trunkSvg(level === 0) + "\n";
        for (const L of lobes) {
            s += `<use href="#${L.id}" fill="${pal.shade}" stroke="${pal.outline}" stroke-width="${n(OL)}"/>`;
            if (level === 0) s += `<path d="${L.shade2.join("")}" fill="${pal.shade2}"/>`;
            const mids = level === 0 ? L.mids : L.mids.filter(m => m.k % 2 === 0);
            s += `<path d="${mids.map(m => m.d).join("")}" fill="${mix(pal.mid[0], pal.mid[1], L.t)}"/>`;
            const lits = level === 0 ? L.lits : L.lits.filter(m => m.k === 1);
            s += `<path d="${lits.map(m => m.d).join("")}" fill="${mix(pal.lit[0], pal.lit[1], L.t)}"/>`;
            if (level === 0) {
                if (L.t > 0.3) s += `<path d="${L.hi.join("")}" fill="${pal.hi}"/>`;
                s += `<path d="${L.flecks.join("")}" fill="none" stroke="${pal.fleck}" stroke-width="0.06" opacity="0.75"/>`;
            }
            s += "\n";
        }
        return doc(c, s, trunkGrad + "\n" + shapeDefs);
    }
    function lod2() {
        OL = 0.05 * OUTLINE[2];
        const all = ["ci", ...lobes.map(L => L.id)].map(id => `<use href="#${id}"/>`).join("");
        const defs = trunkGrad + "\n" + shapeDefs + `\n<clipPath id="cc">${all}</clipPath>`
            + `\n<radialGradient id="cg" gradientUnits="userSpaceOnUse" cx="-2.8" cy="-12" r="10.5">`
            + `<stop offset="0" stop-color="${pal.lit[0]}"/><stop offset="0.4" stop-color="${pal.mid[0]}"/><stop offset="0.85" stop-color="${pal.shade}"/></radialGradient>`;
        let s = trunkSvg(false) + "\n";
        s += `<g fill="${pal.outline}" stroke="${pal.outline}" stroke-width="${n(OL * 2)}">${all}</g>\n`;
        s += `<rect x="-7" y="-16" width="14" height="13" fill="url(#cg)" clip-path="url(#cc)"/>\n`;
        return doc(c, s, defs);
    }
    function shadow() {
        const defs = `<radialGradient id="sg"><stop offset="0" stop-color="#000" stop-opacity="0.9"/><stop offset="0.6" stop-color="#000" stop-opacity="0.82"/><stop offset="1" stop-color="#000" stop-opacity="0"/></radialGradient>`
            + `<radialGradient id="ag"><stop offset="0" stop-color="#000" stop-opacity="1"/><stop offset="1" stop-color="#000" stop-opacity="0"/></radialGradient>`;
        const band = poly([[-0.65, 0.05], [0.75, -0.05], [2.9, 1.0], [2.1, 1.55]]);
        const s = `<ellipse cx="4.9" cy="2.6" rx="5.4" ry="3.3" fill="url(#sg)"/>\n`
            + `<ellipse cx="3.6" cy="2.0" rx="4.2" ry="2.6" fill="url(#sg)" opacity="0.6"/>\n`
            + `<ellipse cx="6.6" cy="3.1" rx="3.6" ry="2.3" fill="url(#sg)" opacity="0.6"/>\n`
            + `<g fill="#000" stroke="#000"><path d="${band}" opacity="0.3" stroke-width="0.5"/><path d="${band}" opacity="0.5" stroke-width="0.15"/></g>\n`
            + `<ellipse cx="0.15" cy="0.1" rx="1.6" ry="0.55" fill="url(#ag)"/>\n`;
        return doc(c, s, defs);
    }
    write(dir, { "lod0.svg": lodFull(0), "lod1.svg": lodFull(1), "lod2.svg": lod2(), "shadow.svg": shadow() });
    const json = JSON.parse(fs.readFileSync(path.join(dir, "asset.json"), "utf8"));
    Object.assign(json, {
        displayName: "Oak",
        description: "Broad, spreading deciduous oak: 15 m tall with a 12 m crown on a short, thick trunk.",
        size: { width: 12, depth: 12, height: 15 },
        image: { width: c.w, height: c.h, unitsPerMeter: c.upm, anchor: [c.ax, c.ay] }
    });
    fs.writeFileSync(path.join(dir, "asset.json"), JSON.stringify(json, null, 2) + "\n");
}

// ---------------------------------------------------------------- COTTAGE
function cottage(dir) {
    const c = { upm: 64, w: 736, h: 696, ax: 304, ay: 592 }; // x -4.75..6.75 m, y -9.25..1.625 m
    const r = rng(2207);
    let OL = 0.045;
    const P = (X, Y, Z) => [X, -Z - 0.5 * Y];

    const pal = {
        plaster: "#d3c6a8", plasterShade: "#a3957a", wallLine: "#6e6351",
        stone: "#8c877b", stoneLit: "#a9a496", stoneLine: "#625e55",
        thatchLit: "#c4a064", thatchMid: "#a5824b", thatchShade: "#735730", thatchLip: "#8b6c3d", thatchDark: "#4e3a22",
        thatchLine: "#4c3920", strand: "#866841", strandLit: "#d6b97d",
        ridge: "#8d6c3c", ridgeLit: "#a9864e",
        wood: "#6c4b2f", woodDark: "#47321f", woodLine: "#33241a",
        pane: "#2f3841", glint: "#71828f", shutter: "#5c7355", shutterLine: "#3a4a36", sill: "#a8a294"
    };

    const eaveZ = 2.9, ridgeZ = 6.3, ov = 0.5;
    const FL = P(-4 - ov, -ov, eaveZ), FR = P(4 + ov, -ov, eaveZ);
    const BL = P(-4 - ov, 6 + ov, eaveZ), BR = P(4 + ov, 6 + ov, eaveZ);
    const RL = P(-1.8, 3, ridgeZ), RR = P(1.8, 3, ridgeZ);
    const LIP = 0.38;
    // control point bulging a segment outward (thatch is rounded)
    const bulge = (a, b, amt) => {
        const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2, dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy);
        return [mx + dy / L * amt, my - dx / L * amt];
    };
    // Rounded shoulders: one convex curve from the front eave corner, round the back corner, to the ridge end.
    const sideL = `C${pt([BL[0] - 0.12, FL[1] - 1.6])} ${pt([BL[0] + 0.25, BL[1] - 1.0])} ${pt(RL)}`;
    const sideR = `C${pt([BR[0] - 0.25, BR[1] - 1.0])} ${pt([BR[0] + 0.12, FR[1] - 1.6])} ${pt(FR)}`;

    const front = poly([FL, FR, RR, RL]);
    const hipL = `M${pt(FL)}${sideL}Z`;
    const hipR = `M${pt(RR)}${sideR}Z`;
    const lipPath = `M${pt(FL)}L${pt(FR)}Q${pt([4.66, FR[1] + LIP * 0.6])} ${pt([4.35, FR[1] + LIP])}L${pt([-4.35, FL[1] + LIP])}Q${pt([-4.66, FL[1] + LIP * 0.6])} ${pt(FL)}Z`;
    const roofOutline = `M${pt(FL)}${sideL}L${pt(RR)}${sideR}`
        + `Q${pt([4.66, FR[1] + LIP * 0.6])} ${pt([4.35, FR[1] + LIP])}L${pt([-4.35, FL[1] + LIP])}Q${pt([-4.66, FL[1] + LIP * 0.6])} ${pt(FL)}Z`;

    const wallTop = FL[1] + LIP;
    const zAt = (Y) => eaveZ + (Y + ov) / (3 + ov) * (ridgeZ - eaveZ);

    const chX = [1.3, 2.1], chY = 2.6, chTopZ = 7.4;
    const chBase = P(0, chY, zAt(chY))[1] + 0.12;
    const chTop = P(0, chY, chTopZ)[1];
    const chBack = P(0, 3.4, chTopZ)[1];

    const defs = [
        `<linearGradient id="wg" gradientUnits="userSpaceOnUse" x1="0" y1="${n(wallTop)}" x2="0" y2="${n(wallTop + 0.6)}"><stop offset="0" stop-color="${pal.plasterShade}"/><stop offset="1" stop-color="${pal.plaster}"/></linearGradient>`,
        `<clipPath id="kf"><path d="${front}"/></clipPath>`,
        `<clipPath id="kl"><path d="${hipL}"/></clipPath>`,
        `<clipPath id="kr"><path d="${hipR}"/></clipPath>`,
        `<clipPath id="kroof"><path d="${front}"/><path d="${hipR}"/></clipPath>`
    ].join("\n");

    // Thatch: horizontal layers with soft scalloped lower edges, plus sparse long strands.
    const slopeH = FL[1] - RL[1];
    const courseYs = [0.2, 0.4, 0.6, 0.8].map(f => FL[1] - slopeH * f);
    const courseEdges = courseYs.map(y => {
        let d = `M${pt([-4.7, y])}`;
        for (let x = -4.7; x < 4.7;) {
            const w = 0.55 + r() * 0.35;
            d += `Q${pt([x + w / 2, y + 0.12 + r() * 0.06])} ${pt([x + w, y + (r() - 0.5) * 0.04])}`;
            x += w;
        }
        return d;
    });
    const courseBands = courseYs.map(y => `M-4.7 ${n(y - 0.32)}H4.7V${n(y)}H-4.7Z`);
    const strandsFront = [];
    for (const y of [FL[1], ...courseYs]) {
        for (let x = -4.4 + r() * 0.4; x < 4.4; x += 0.45 + r() * 0.45) {
            const yb = y - 0.08 - r() * 0.15, len = 0.45 + r() * 0.45;
            strandsFront.push(`M${pt([x, yb])}L${pt([x + (r() - 0.5) * 0.05, yb - len])}`);
        }
    }
    const hipStrands = (side) => {
        const out = [];
        for (let i = 0; i < 7; i++) {
            const t = 0.1 + i * 0.13 + r() * 0.03;
            const edge = side < 0 ? [-4.6, FL[1] + (BL[1] - FL[1]) * t] : [4.6, FR[1] + (BR[1] - FR[1]) * t];
            const top = side < 0 ? RL : RR;
            const s0 = 0.06 + r() * 0.05, s1 = 0.3 + r() * 0.25;
            out.push(`M${pt([edge[0] + (top[0] - edge[0]) * s0, edge[1] + (top[1] - edge[1]) * s0])}L${pt([edge[0] + (top[0] - edge[0]) * s1, edge[1] + (top[1] - edge[1]) * s1])}`);
        }
        return out;
    };
    const strandsL = hipStrands(-1), strandsR = hipStrands(1);
    const plinthJoints = [];
    for (let x = -3.5; x < 3.6; x += 0.45 + r() * 0.35) plinthJoints.push(`M${pt([x, 0])}L${pt([x + (r() - 0.5) * 0.08, -0.2])}`);
    for (let x = -3.3; x < 3.6; x += 0.5 + r() * 0.3) plinthJoints.push(`M${pt([x, -0.2])}L${pt([x, -0.42])}`);

    function wall(level) {
        let s = `<rect x="-4" y="${n(wallTop - 0.05)}" width="8" height="${n(-wallTop + 0.05)}" fill="${level < 2 ? "url(#wg)" : pal.plaster}" stroke="${pal.wallLine}" stroke-width="${n(OL)}"/>\n`;
        s += `<rect x="-4" y="-0.42" width="8" height="0.42" fill="${pal.stone}" stroke="${pal.stoneLine}" stroke-width="${n(OL)}"/>\n`;
        if (level === 0) s += `<path d="M-4 -0.2L4 -0.2${plinthJoints.join("")}" fill="none" stroke="${pal.stoneLine}" stroke-width="0.035"/>\n`;
        if (level < 2) {
            let q = "", y = -0.42, i = 0;
            while (y > wallTop + 0.1) {
                const wide = i % 2 === 0 ? 0.5 : 0.32, top = Math.max(y - 0.34, wallTop);
                q += `M-4 ${n(y)}H${n(-4 + wide)}V${n(top)}H-4Z M4 ${n(y)}H${n(4 - wide)}V${n(top)}H4Z`;
                y -= 0.34; i++;
            }
            s += `<path d="${q}" fill="${pal.stoneLit}" stroke="${pal.stoneLine}" stroke-width="${n(level === 0 ? 0.035 : OL)}"/>\n`;
        }
        const dx0 = -0.95, dx1 = 0.05, dTop = -1.85;
        const door = `M${n(dx0)} 0V${n(dTop + 0.3)}Q${n(dx0)} ${n(dTop)} ${n((dx0 + dx1) / 2)} ${n(dTop)}Q${n(dx1)} ${n(dTop)} ${n(dx1)} ${n(dTop + 0.3)}V0Z`;
        s += `<path d="${door}" fill="${level < 2 ? pal.wood : pal.woodDark}" stroke="${pal.woodLine}" stroke-width="${n(OL * 1.6)}"/>\n`;
        if (level === 0) {
            s += `<path d="M-0.7 -0.05V-1.75M-0.45 -0.05V-1.84M-0.2 -0.05V-1.78M-0.95 -0.55H0.05M-0.95 -1.35H0.05" fill="none" stroke="${pal.woodDark}" stroke-width="0.04"/>\n`;
            s += `<circle cx="-0.15" cy="-0.95" r="0.07" fill="none" stroke="${pal.woodLine}" stroke-width="0.035"/>\n`;
        }
        s += `<path d="M-1.15 -0.12H0.25V0.2H-1.15Z" fill="${pal.stoneLit}" stroke="${pal.stoneLine}" stroke-width="${n(OL)}"/>\n`;
        if (level < 2) s += `<path d="M-1.15 0.03H0.25" stroke="${pal.stoneLine}" stroke-width="0.03" fill="none"/>\n`;
        for (const wx of [-3.05, 1.55]) {
            const ww = 0.85, wy0 = -1.75, wy1 = -0.85;
            if (level < 2) {
                s += `<rect x="${n(wx - 0.34)}" y="${n(wy0)}" width="0.3" height="${n(wy1 - wy0)}" fill="${pal.shutter}" stroke="${pal.shutterLine}" stroke-width="${n(OL)}"/>`;
                s += `<rect x="${n(wx + ww + 0.04)}" y="${n(wy0)}" width="0.3" height="${n(wy1 - wy0)}" fill="${pal.shutter}" stroke="${pal.shutterLine}" stroke-width="${n(OL)}"/>`;
            }
            s += `<rect x="${n(wx)}" y="${n(wy0)}" width="${ww}" height="${n(wy1 - wy0)}" fill="${pal.pane}" stroke="${level < 2 ? pal.woodLine : pal.wood}" stroke-width="${n(OL * 1.8)}"/>`;
            if (level < 2) {
                s += `<path d="M${n(wx + ww / 2)} ${n(wy0)}V${n(wy1)}M${n(wx)} ${n((wy0 + wy1) / 2)}H${n(wx + ww)}" stroke="${pal.wood}" stroke-width="0.07" fill="none"/>`;
                s += `<path d="M${n(wx + 0.08)} ${n(wy0 + 0.3)}L${n(wx + 0.3)} ${n(wy0 + 0.08)}" stroke="${pal.glint}" stroke-width="0.06" fill="none"/>`;
                s += `<rect x="${n(wx - 0.08)}" y="${n(wy1)}" width="${n(ww + 0.16)}" height="0.1" fill="${pal.sill}" stroke="${pal.stoneLine}" stroke-width="${n(OL * 0.8)}"/>`;
            }
            s += "\n";
        }
        return s;
    }

    function roof(level) {
        let s = `<path d="${hipL}" fill="${pal.thatchLit}"/>\n<path d="${hipR}" fill="${pal.thatchShade}"/>\n<path d="${front}" fill="${pal.thatchMid}"/>\n`;
        if (level < 2) {
            // each layer darkens slightly toward its lower edge
            s += `<g clip-path="url(#kf)"><path d="${courseBands.join("")}" fill="${pal.thatchDark}" opacity="0.08"/>`;
            s += `<path d="${courseEdges.join("")}" fill="none" stroke="${pal.thatchDark}" stroke-width="${level === 0 ? 0.045 : 0.06}" opacity="0.55"/>`;
            if (level === 0) s += `<path d="${strandsFront.join("")}" fill="none" stroke="${pal.strand}" stroke-width="0.04" opacity="0.8"/>`;
            s += `</g>\n`;
        }
        if (level === 0) {
            s += `<g clip-path="url(#kl)" fill="none"><path d="${strandsL.join("")}" stroke="${pal.strandLit}" stroke-width="0.045"/></g>\n`;
            s += `<g clip-path="url(#kr)" fill="none"><path d="${strandsR.join("")}" stroke="${pal.thatchDark}" stroke-width="0.04" opacity="0.55"/></g>\n`;
        }
        if (level < 2) s += `<path d="M${pt(FL)}L${pt(FR)}L${pt([4.25, FR[1] - 0.22])}L${pt([-4.25, FL[1] - 0.22])}Z" fill="${pal.thatchLit}" opacity="0.4"/>\n`;
        s += `<path d="${lipPath}" fill="${level < 2 ? pal.thatchLip : pal.thatchShade}"/>\n`;
        if (level < 2) s += `<path d="M${pt([-4.35, FL[1] + LIP])}H4.35" stroke="${pal.thatchDark}" stroke-width="0.07" fill="none"/>\n`;
        s += `<path d="M${pt(FL)}L${pt(RL)}M${pt(FR)}L${pt(RR)}" stroke="${pal.thatchLine}" stroke-width="${n(OL)}" fill="none" opacity="0.8"/>\n`;
        s += `<path d="${roofOutline}" fill="none" stroke="${pal.thatchLine}" stroke-width="${n(OL)}"/>\n`;
        // ridge cap with scalloped lower edge
        const y0 = RL[1] - 0.22, y1 = RL[1] + 0.4;
        let cap = `M${pt([RL[0] - 0.45, y0 + 0.05])}L${pt([RR[0] + 0.45, y0 + 0.05])}L${pt([RR[0] + 0.6, y1 - 0.05])}`;
        const sc = 12, x0 = RR[0] + 0.6, x1 = RL[0] - 0.6;
        if (level < 2) {
            for (let i = 0; i < sc; i++) {
                const a = x0 + (x1 - x0) * i / sc, b = x0 + (x1 - x0) * (i + 1) / sc;
                cap += `Q${pt([(a + b) / 2, y1 + 0.22])} ${pt([b, y1])}`;
            }
            cap += "Z";
        } else cap += `L${pt([x1, y1])}Z`;
        s += `<path d="${cap}" fill="${pal.ridge}" stroke="${pal.thatchLine}" stroke-width="${n(OL)}"/>\n`;
        if (level < 2) s += `<path d="M${pt([RL[0] - 0.4, y0 + 0.12])}H${n(RR[0] + 0.4)}" stroke="${pal.ridgeLit}" stroke-width="0.09" fill="none"/>\n`;
        if (level === 0) {
            let zig = `M${pt([RL[0] - 0.35, y0 + 0.4])}`;
            for (let x = RL[0] - 0.35, k = 0; x < RR[0] + 0.35; x += 0.22, k++) zig += `L${pt([x + 0.22, k % 2 ? y0 + 0.4 : y0 + 0.22])}`;
            s += `<path d="M${pt([RL[0] - 0.45, y0 + 0.22])}H${n(RR[0] + 0.45)}M${pt([RL[0] - 0.5, y0 + 0.4])}H${n(RR[0] + 0.5)}${zig}" stroke="${pal.thatchDark}" stroke-width="0.035" fill="none"/>\n`;
        }
        return s;
    }

    function chimney(level) {
        let s = "";
        if (level < 2) s += `<path d="M${n(chX[1] - 0.2)} ${n(chBase + 0.1)}L${n(chX[1] + 0.75)} ${n(chBase + 0.45)}L${n(chX[1] + 0.75)} ${n(chTop + 0.8)}L${n(chX[1] - 0.2)} ${n(chTop + 0.4)}Z" fill="#000" opacity="0.16" clip-path="url(#kroof)"/>\n`;
        s += `<rect x="${chX[0]}" y="${n(chTop)}" width="${n(chX[1] - chX[0])}" height="${n(chBase - chTop)}" fill="${pal.stone}" stroke="${pal.stoneLine}" stroke-width="${n(OL)}"/>\n`;
        s += `<rect x="${chX[0]}" y="${n(chBack)}" width="${n(chX[1] - chX[0])}" height="${n(chTop - chBack)}" fill="${pal.stoneLit}" stroke="${pal.stoneLine}" stroke-width="${n(OL)}"/>\n`;
        s += `<rect x="${n(chX[0] + 0.14)}" y="${n(chBack + 0.08)}" width="${n(chX[1] - chX[0] - 0.28)}" height="${n(chTop - chBack - 0.16)}" fill="#2a2420"/>\n`;
        if (level === 0) {
            let j = "";
            for (let y = chTop + 0.28, k = 0; y < chBase - 0.1; y += 0.28, k++) {
                j += `M${n(chX[0])} ${n(y)}H${n(chX[1])}M${n(chX[0] + (k % 2 ? 0.27 : 0.53))} ${n(y - 0.28)}V${n(y)}`;
            }
            s += `<path d="${j}" stroke="${pal.stoneLine}" stroke-width="0.03" fill="none"/>\n`;
            s += `<rect x="${chX[0]}" y="${n(chTop)}" width="0.14" height="${n(chBase - chTop)}" fill="#fff" opacity="0.12"/>\n`;
        }
        // thatch wrapped up around the chimney foot
        const [x0, x1] = chX, b = chBase, m = (x0 + x1) / 2;
        s += `<path d="M${n(x0 - 0.2)} ${n(b + 0.04)}Q${n(x0 - 0.05)} ${n(b - 0.06)} ${n(x0)} ${n(b - 0.12)}H${n(x1)}Q${n(x1 + 0.05)} ${n(b - 0.06)} ${n(x1 + 0.2)} ${n(b + 0.04)}Q${n(m)} ${n(b + 0.12)} ${n(x0 - 0.2)} ${n(b + 0.04)}Z" fill="${pal.thatchLip}" stroke="${pal.thatchLine}" stroke-width="${n(OL)}"/>\n`;
        return s;
    }

    const lod = (level) => (OL = 0.045 * OUTLINE[level], doc(c, wall(level) + roof(level) + chimney(level), defs));

    function shadow() {
        // ground shadow of walls + roof, sun offset (0.5, 0.25) per meter of height
        const sh = (X, Yg, Z) => [X + 0.5 * Z, -0.5 * Yg + 0.25 * Z];
        const hull = poly([[-3.3, -2.6], [-3.3, 0.1], [-2.6, 0.95], [3.4, 1.0], sh(4.5, -0.5, eaveZ), sh(4.5, 6.5, eaveZ), [4.2, -3.1]]);
        const s = `<g fill="#000" stroke="#000">`
            + Array.from({ length: 12 }, (_, i) => 1.4 - i * 0.12).map(w => `<path d="${w > 0.01 ? hull : hull}" opacity="0.06" stroke-width="${n(Math.max(w, 0.02))}"/>`).join("")
            + `<path d="${hull}" opacity="0.4" stroke="none"/>`
            + `</g>\n<rect x="-3.95" y="-0.1" width="8.1" height="0.26" rx="0.13" fill="#000" opacity="0.45"/>\n`;
        return doc(c, s);
    }

    write(dir, { "lod0.svg": lod(0), "lod1.svg": lod(1), "lod2.svg": lod(2), "shadow.svg": shadow() });
    const json = JSON.parse(fs.readFileSync(path.join(dir, "asset.json"), "utf8"));
    Object.assign(json, {
        displayName: "Cottage",
        description: "Small thatched cottage with a hipped roof, plastered walls and a stone chimney.",
        size: { width: 8, depth: 6, height: 7.4 },
        image: { width: c.w, height: c.h, unitsPerMeter: c.upm, anchor: [c.ax, c.ay] }
    });
    fs.writeFileSync(path.join(dir, "asset.json"), JSON.stringify(json, null, 2) + "\n");
}

// ---------------------------------------------------------------- VILLAGER
function villager(dir) {
    const c = { upm: 64, w: 108, h: 164, ax: 26, ay: 120 }; // x -0.406..1.28 m, y -1.875..0.6875 m
    const pal = {
        skin: "#d9b08c", skinShade: "#b48862", skinLine: "#7a5a40",
        hair: "#5a3f28", hairLit: "#7a5a3a", hairShade: "#43301f", hairLine: "#33241a",
        tunic: "#5d6f86", tunicLit: "#7487a0", tunicShade: "#46556a", tunicLine: "#2f3a4a",
        hood: "#6e5034", hoodLit: "#8a6a48", hoodShade: "#523a25", hoodLine: "#3a291a",
        hose: "#544a3c", hoseShade: "#3f372c", hoseLine: "#2b251d",
        boot: "#3e2d1f", bootLit: "#5a4330", bootLine: "#231910",
        belt: "#3a2a1c", buckle: "#a39a7a"
    };
    function figure(level) {
        const OL = level === 2 ? 0.03 : 0.022;
        const st = (col) => `stroke="${col}" stroke-width="${n(OL)}"`;
        let s = "";
        // boots (toes come slightly forward/down on screen)
        for (const bx of [-0.1, 0.1]) {
            s += `<path d="M${n(bx - 0.075)} -0.14V-0.02Q${n(bx - 0.08)} 0.04 ${n(bx)} 0.045Q${n(bx + 0.08)} 0.04 ${n(bx + 0.075)} -0.02V-0.14Z" fill="${pal.boot}" ${st(pal.bootLine)}/>`;
            if (level < 2) s += `<path d="M${n(bx - 0.06)} -0.12V-0.03" stroke="${pal.bootLit}" stroke-width="0.025" fill="none"/>`;
        }
        // legs (hose)
        s += `<path d="M-0.16 -0.62L-0.165 -0.13H-0.035L-0.02 -0.58H0.02L0.035 -0.13H0.165L0.16 -0.62Z" fill="${pal.hose}" ${st(pal.hoseLine)}/>`;
        if (level < 2) s += `<path d="M0.06 -0.58L0.07 -0.14H0.16L0.16 -0.58Z" fill="${pal.hoseShade}"/>`;
        // arms behind the body edge: sleeves + hands
        const sleeve = (sx) => `M${n(sx * 0.2)} -1.36Q${n(sx * 0.3)} -1.3 ${n(sx * 0.315)} -1.05L${n(sx * 0.325)} -0.88H${n(sx * 0.215)}L${n(sx * 0.2)} -1.1Z`;
        s += `<path d="${sleeve(-1)}" fill="${level < 2 ? pal.tunicLit : pal.tunic}" ${st(pal.tunicLine)}/>`;
        s += `<path d="${sleeve(1)}" fill="${level < 2 ? pal.tunicShade : pal.tunic}" ${st(pal.tunicLine)}/>`;
        for (const hx of [-0.27, 0.27]) s += `<ellipse cx="${n(hx)}" cy="-0.835" rx="0.055" ry="0.06" fill="${hx < 0 ? pal.skin : pal.skinShade}" ${st(pal.skinLine)}/>`;
        // tunic body: shoulders -> waist -> flared hem
        const tunic = "M-0.21 -1.38Q-0.23 -1.2 -0.2 -1.0Q-0.23 -0.8 -0.27 -0.57Q0 -0.52 0.27 -0.57Q0.23 -0.8 0.2 -1.0Q0.23 -1.2 0.21 -1.38Q0 -1.44 -0.21 -1.38Z";
        s += `<path d="${tunic}" fill="${pal.tunic}" ${st(pal.tunicLine)}/>`;
        if (level < 2) {
            s += `<path d="M0.06 -1.4Q0.17 -1.39 0.21 -1.38Q0.23 -1.2 0.2 -1.0Q0.23 -0.8 0.27 -0.57Q0.17 -0.54 0.08 -0.53Q0.1 -1.0 0.06 -1.4Z" fill="${pal.tunicShade}"/>`;
            s += `<path d="M-0.17 -1.3Q-0.18 -1.15 -0.15 -1.02L-0.1 -1.02Q-0.12 -1.18 -0.1 -1.32Z" fill="${pal.tunicLit}"/>`;
        }
        if (level === 0) s += `<path d="M-0.08 -0.92L-0.12 -0.57M0.05 -0.92L0.09 -0.56M-0.01 -0.93V-0.54" stroke="${pal.tunicLine}" stroke-width="0.015" fill="none" opacity="0.7"/>`;
        // belt
        s += `<path d="M-0.205 -1.0Q0 -0.97 0.205 -1.0L0.21 -0.95Q0 -0.92 -0.21 -0.95Z" fill="${pal.belt}"/>`;
        if (level === 0) s += `<rect x="-0.035" y="-0.985" width="0.05" height="0.045" fill="none" stroke="${pal.buckle}" stroke-width="0.014"/>`;
        // hood / cowl draped over the shoulders (seen a little from above)
        const cowl = "M-0.25 -1.33Q-0.24 -1.47 -0.12 -1.5L0.12 -1.5Q0.24 -1.47 0.25 -1.33Q0.13 -1.22 0 -1.24Q-0.13 -1.22 -0.25 -1.33Z";
        s += `<path d="${cowl}" fill="${pal.hood}" ${st(pal.hoodLine)}/>`;
        if (level < 2) {
            s += `<path d="M-0.22 -1.36Q-0.2 -1.45 -0.1 -1.47L-0.05 -1.42Q-0.15 -1.38 -0.2 -1.31Z" fill="${pal.hoodLit}"/>`;
            s += `<path d="M0.08 -1.3Q0.18 -1.3 0.25 -1.33Q0.13 -1.22 0 -1.24Z" fill="${pal.hoodShade}"/>`;
        }
        // back hair: volume behind the head, showing past the cheeks down to ear level
        const backHair = "M-0.128 -1.53Q-0.158 -1.64 -0.13 -1.73Q-0.08 -1.805 0.005 -1.805Q0.09 -1.8 0.132 -1.73Q0.162 -1.64 0.13 -1.53Q0.115 -1.505 0.095 -1.54H-0.095Q-0.112 -1.505 -0.128 -1.53Z";
        s += `<path d="${backHair}" fill="${level < 2 ? pal.hairShade : pal.hair}" ${st(pal.hairLine)}/>`;
        // ears, neck, head
        for (const ex of [-0.11, 0.11]) s += `<ellipse cx="${n(ex)}" cy="-1.6" rx="0.024" ry="0.036" fill="${ex < 0 ? pal.skin : pal.skinShade}" ${st(pal.skinLine)}/>`;
        s += `<rect x="-0.045" y="-1.53" width="0.09" height="0.06" fill="${pal.skinShade}"/>`;
        s += `<ellipse cx="0" cy="-1.605" rx="0.106" ry="0.122" fill="${pal.skin}" ${st(pal.skinLine)}/>`;
        if (level < 2) s += `<path d="M0.035 -1.66Q0.11 -1.62 0.1 -1.57Q0.085 -1.5 0.025 -1.485Q0.075 -1.56 0.035 -1.66Z" fill="${pal.skinShade}"/>`;
        // front hair: domed top (the camera sees it from above) and a fringe of locks swept to the right
        const frontHair = "M-0.13 -1.585Q-0.15 -1.72 -0.075 -1.778Q0.0 -1.82 0.085 -1.79Q0.148 -1.755 0.135 -1.585"
            + "Q0.12 -1.62 0.118 -1.65Q0.1 -1.635 0.08 -1.615Q0.075 -1.645 0.065 -1.668Q0.045 -1.64 0.02 -1.628"
            + "Q0.018 -1.655 0.008 -1.675Q-0.015 -1.648 -0.045 -1.636Q-0.045 -1.66 -0.052 -1.678Q-0.08 -1.652 -0.105 -1.645"
            + "Q-0.11 -1.62 -0.13 -1.585Z";
        s += `<path d="${frontHair}" fill="${pal.hair}" ${st(pal.hairLine)}/>`;
        if (level < 2) {
            s += `<path d="M0.05 -1.79Q0.14 -1.75 0.135 -1.6Q0.12 -1.63 0.118 -1.66Q0.115 -1.72 0.05 -1.79Z" fill="${pal.hairShade}"/>`;
            s += `<path d="M-0.105 -1.7Q-0.085 -1.765 -0.02 -1.785Q-0.065 -1.75 -0.085 -1.69Z" fill="${pal.hairLit}"/>`;
        }
        if (level === 0) s += `<path d="M-0.02 -1.79Q0.0 -1.72 -0.03 -1.66M0.035 -1.79Q0.06 -1.72 0.045 -1.665M-0.075 -1.75Q-0.07 -1.7 -0.09 -1.66" stroke="${pal.hairLine}" stroke-width="0.012" fill="none" opacity="0.8"/>`;
        // No facial features: at map scale eyes are 1-2 px dots. Character detail lives in the character menu art.
        return doc(c, s);
    }
    function shadow() {
        const defs = `<radialGradient id="sg"><stop offset="0" stop-color="#000" stop-opacity="0.9"/><stop offset="0.55" stop-color="#000" stop-opacity="0.75"/><stop offset="1" stop-color="#000" stop-opacity="0"/></radialGradient>`;
        // body shadow cast along the sun direction (0.5, 0.25) per meter of height
        const s = `<ellipse cx="0" cy="0" rx="0.58" ry="0.18" fill="url(#sg)" transform="translate(0.44 0.22) rotate(26.6)"/>\n`
            + `<ellipse cx="0" cy="0" rx="0.2" ry="0.15" fill="url(#sg)" transform="translate(0.8 0.4) rotate(26.6)"/>\n`
            + `<ellipse cx="0.02" cy="0.01" rx="0.26" ry="0.09" fill="url(#sg)"/>\n`;
        return doc(c, s, defs);
    }
    write(dir, { "lod0.svg": figure(0), "lod1.svg": figure(1), "lod2.svg": figure(2), "shadow.svg": shadow() });
    const json = JSON.parse(fs.readFileSync(path.join(dir, "asset.json"), "utf8"));
    Object.assign(json, {
        displayName: "Villager",
        description: "Common villager: blue-grey wool tunic, brown hood, hose and boots. 1.8 m tall.",
        size: { width: 0.6, depth: 0.4, height: 1.8 },
        image: { width: c.w, height: c.h, unitsPerMeter: c.upm, anchor: [c.ax, c.ay] }
    });
    fs.writeFileSync(path.join(dir, "asset.json"), JSON.stringify(json, null, 2) + "\n");
}

// ---------------------------------------------------------------- PLAINS (ground texture)
function plains(dir) {
    const TILE = 24, UPM = 64, SIZE = TILE * UPM; // 1536 units = 24 m
    const r = rng(3301);
    const pal = {
        base: "#8c9b5f",
        light: "#9aa967", dark: "#7d8e53", dry: "#a8a66c",
        tuftDark: "#6c7e46", tuftLight: "#a9b675", fleck: "#b9b27a"
    };
    const { wrap, scatter, offsets, mp } = tileKit(TILE, r);
    let s =`<rect x="0" y="0" width="${TILE}" height="${TILE}" fill="${pal.base}"/>\n`;
    // 1. Broad, soft mottling: large low-opacity blobs, several overlapping layers.
    for (const [col, cell, R, op] of [[pal.light, 6, 2.6, 0.22], [pal.dark, 6, 2.4, 0.22], [pal.dry, 8, 2.0, 0.14], [pal.light, 4, 1.3, 0.18], [pal.dark, 4, 1.2, 0.18]]) {
        for (const [x, y] of scatter(cell)) {
            const d = blob(r, x, y, R * (0.7 + r() * 0.6), 9, 0.3, 0.75 + r() * 0.5);
            s += wrap(d, `fill="${col}" opacity="${op}"`, x, y, R * 1.6);
        }
    }
    s += "\n";
    // 2. Grass tufts: a few short blades each, dark on the shaded (lower-right) side, light on the lit side.
    // Offsets are baked into the coordinates so each colour is a single path.
    let dDark = "", dLight = "";
    for (const [x, y] of scatter(1.25)) {
        const blades = 3 + Math.floor(r() * 3), h = 0.18 + r() * 0.16;
        const bl = [];
        for (let b = 0; b < blades; b++) {
            bl.push({ bx: x + (b - blades / 2) * 0.05 + (r() - 0.5) * 0.04, lean: (b - blades / 2) * 0.05 + (r() - 0.5) * 0.05, k: 0.8 + r() * 0.3, lit: b < blades / 2 });
        }
        for (const [ox, oy] of offsets(x, y, 0.5)) for (const b of bl) {
            const seg = `M${mp([b.bx + ox, y + oy])}q${mp([b.lean * 0.4, -h * 0.6])} ${mp([b.lean, -h * b.k])}`;
            if (b.lit) dLight += seg; else dDark += seg;
        }
    }
    s += `<path d="${dDark}" fill="none" stroke="${pal.tuftDark}" stroke-width="0.035" opacity="0.7"/>\n`;
    s += `<path d="${dLight}" fill="none" stroke="${pal.tuftLight}" stroke-width="0.03" opacity="0.55"/>\n`;
    // 3. Sparse pale flecks (dry seed heads), tiny and evenly spread.
    let dF = "";
    for (const [x, y] of scatter(2.2)) {
        for (const [ox, oy] of offsets(x, y, 0.1)) dF += `M${mp([x + ox - 0.05, y + oy])}a.05 .05 0 1 0 .1 0a.05 .05 0 1 0 -.1 0`;
    }
    s += `<path d="${dF}" fill="${pal.fleck}" opacity="0.5"/>\n`;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 ${SIZE} ${SIZE}">\n`
        + `<g transform="scale(${UPM})" stroke-linecap="round">\n${s}</g>\n</svg>\n`;
    write(dir, { "texture.svg": svg });
    const json = JSON.parse(fs.readFileSync(path.join(dir, "asset.json"), "utf8"));
    Object.assign(json, {
        displayName: "Plains",
        description: "Open grassland seen from directly above: soft mottled meadow with short grass tufts.",
        texture: { file: "texture.svg", tileMeters: TILE }
    });
    fs.writeFileSync(path.join(dir, "asset.json"), JSON.stringify(json, null, 2) + "\n");
}

// ---------------------------------------------------------------- WATER: LAKE (ground texture)
function lake(dir) {
    const TILE = 24, UPM = 64, SIZE = TILE * UPM; // 1536 units = 24 m
    const r = rng(4409);
    // Blue-grey, darker and greyer than the map background (#b8d4e8) so water reads against open map.
    const pal = {
        base: "#6a8da1",
        light: "#7b9cae", dark: "#5b7f94",
        crest: "#a7c0cc", trough: "#4d7186", glint: "#c3d6de"
    };
    const { m, mp, offsets, wrap, scatter } = tileKit(TILE, r);
    let s = `<rect x="0" y="0" width="${TILE}" height="${TILE}" fill="${pal.base}"/>\n`;
    // 1. Broad, soft patches stretched sideways, like wind slicks on still water.
    for (const [col, cell, R, op] of [[pal.light, 6, 3.0, 0.2], [pal.dark, 6, 2.8, 0.2], [pal.light, 4, 1.6, 0.15], [pal.dark, 4, 1.5, 0.15]]) {
        for (const [x, y] of scatter(cell)) {
            const d = blob(r, x, y, R * (0.7 + r() * 0.6), 9, 0.3, 0.4 + r() * 0.2);
            s += wrap(d, `fill="${col}" opacity="${op}"`, x, y, R * 1.6);
        }
    }
    s += "\n";
    // 2. Ripples: a short lit crest (light from the top-left) with a darker trough just below it.
    let dCrest = "", dTrough = "";
    for (const [x, y] of scatter(1.6)) {
        const L = 0.45 + r() * 0.6, h = 0.05 + r() * 0.04, drop = 0.07 + r() * 0.03, shift = 0.08 + r() * 0.1;
        const withTrough = r() < 0.75;
        for (const [ox, oy] of offsets(x, y, L)) {
            const x0 = x + ox - L / 2, y0 = y + oy;
            dCrest += `M${mp([x0, y0])}q${mp([L / 2, -h])} ${mp([L, 0])}`;
            if (withTrough) dTrough += `M${mp([x0 + shift, y0 + drop])}q${mp([L * 0.4, -h * 0.8])} ${mp([L * 0.8, 0])}`;
        }
    }
    s += `<path d="${dTrough}" fill="none" stroke="${pal.trough}" stroke-width="0.04" opacity="0.4"/>\n`;
    s += `<path d="${dCrest}" fill="none" stroke="${pal.crest}" stroke-width="0.04" opacity="0.45"/>\n`;
    // 3. Sparse glints: tiny bright dashes.
    let dG = "";
    for (const [x, y] of scatter(3)) {
        const L = 0.12 + r() * 0.12;
        for (const [ox, oy] of offsets(x, y, L)) dG += `M${mp([x + ox, y + oy])}h${m(L)}`;
    }
    s += `<path d="${dG}" fill="none" stroke="${pal.glint}" stroke-width="0.05" opacity="0.6"/>\n`;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 ${SIZE} ${SIZE}">\n`
        + `<g transform="scale(${UPM})" stroke-linecap="round">\n${s}</g>\n</svg>\n`;
    write(dir, { "texture.svg": svg });
    const json = JSON.parse(fs.readFileSync(path.join(dir, "asset.json"), "utf8"));
    Object.assign(json, {
        displayName: "Lake",
        description: "Still freshwater seen from directly above: blue-grey with soft wind slicks, small ripples and glints.",
        texture: { file: "texture.svg", tileMeters: TILE }
    });
    fs.writeFileSync(path.join(dir, "asset.json"), JSON.stringify(json, null, 2) + "\n");
}

// ---------------------------------------------------------------- WATER: SWAMP (ground texture)
function swamp(dir) {
    const TILE = 24, UPM = 64, SIZE = TILE * UPM; // 1536 units = 24 m
    const r = rng(5521);
    // Murky olive water: greener and browner than the lake, still dark enough to read as water.
    const pal = {
        base: "#55695f",
        algae: "#6f8152", mud: "#55604d", dark: "#435a55",
        weed: "#8a9a55", pad: "#6f8a46", padLight: "#8fa65a", reed: "#47552f", reedLight: "#9aa268"
    };
    const { mp, offsets, wrap, scatter } = tileKit(TILE, r);
    let s = `<rect x="0" y="0" width="${TILE}" height="${TILE}" fill="${pal.base}"/>\n`;
    // 1. Mottled algae and mud patches, rounder than the lake's wind slicks.
    for (const [col, cell, R, op] of [[pal.algae, 6, 2.8, 0.28], [pal.mud, 6, 2.6, 0.25], [pal.dark, 5, 1.8, 0.22], [pal.algae, 4, 1.4, 0.2]]) {
        for (const [x, y] of scatter(cell)) {
            const d = blob(r, x, y, R * (0.7 + r() * 0.6), 9, 0.35, 0.7 + r() * 0.4);
            s += wrap(d, `fill="${col}" opacity="${op}"`, x, y, R * 1.6);
        }
    }
    s += "\n";
    // 2. Duckweed: clusters of tiny pale specks.
    let dW = "";
    for (const [x, y] of scatter(2)) {
        const count = 4 + Math.floor(r() * 6);
        for (let i = 0; i < count; i++) {
            const px = x + (r() - 0.5) * 0.9, py = y + (r() - 0.5) * 0.6;
            for (const [ox, oy] of offsets(px, py, 0.1)) dW += `M${mp([px + ox - 0.04, py + oy])}a.04 .04 0 1 0 .08 0a.04 .04 0 1 0 -.08 0`;
        }
    }
    s += `<path d="${dW}" fill="${pal.weed}" opacity="0.6"/>\n`;
    // 3. Lily pads: small discs with a notch, lit edge on the top-left.
    let dPad = "", dPadLit = "";
    for (const [x, y] of scatter(3.2)) {
        if (r() < 0.35) continue;
        const R = 0.14 + r() * 0.1, a = r() * Math.PI * 2, gap = 0.5;
        for (const [ox, oy] of offsets(x, y, R)) {
            const cx = x + ox, cy = y + oy;
            const p0 = [cx + Math.cos(a + gap / 2) * R, cy + Math.sin(a + gap / 2) * R];
            const p1 = [cx + Math.cos(a - gap / 2) * R, cy + Math.sin(a - gap / 2) * R];
            dPad += `M${mp([cx, cy])}L${mp(p0)}A${R.toFixed(3)} ${R.toFixed(3)} 0 1 1 ${mp(p1)}Z`;
            dPadLit += `M${mp([cx - R * 0.7, cy - R * 0.1])}a${(R * 0.75).toFixed(3)} ${(R * 0.75).toFixed(3)} 0 0 1 ${mp([R * 0.6, -R * 0.6])}`;
        }
    }
    s += `<path d="${dPad}" fill="${pal.pad}" stroke="${pal.reed}" stroke-width="0.02" opacity="0.85"/>\n`;
    s += `<path d="${dPadLit}" fill="none" stroke="${pal.padLight}" stroke-width="0.025" opacity="0.7"/>\n`;
    // 4. Reed clumps seen from above: short radiating strokes.
    let dReed = "", dReedLit = "";
    for (const [x, y] of scatter(4)) {
        if (r() < 0.4) continue;
        const blades = 5 + Math.floor(r() * 5);
        const bl = [];
        for (let b = 0; b < blades; b++) {
            const a = r() * Math.PI * 2, L = 0.15 + r() * 0.2;
            bl.push({ dx: Math.cos(a) * L, dy: Math.sin(a) * L, lit: Math.cos(a) + Math.sin(a) < 0 });
        }
        for (const [ox, oy] of offsets(x, y, 0.4)) for (const b of bl) {
            const seg = `M${mp([x + ox, y + oy])}l${mp([b.dx, b.dy])}`;
            if (b.lit) dReedLit += seg; else dReed += seg;
        }
    }
    s += `<path d="${dReed}" fill="none" stroke="${pal.reed}" stroke-width="0.035" opacity="0.8"/>\n`;
    s += `<path d="${dReedLit}" fill="none" stroke="${pal.reedLight}" stroke-width="0.03" opacity="0.6"/>\n`;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 ${SIZE} ${SIZE}">\n`
        + `<g transform="scale(${UPM})" stroke-linecap="round">\n${s}</g>\n</svg>\n`;
    write(dir, { "texture.svg": svg });
    const json = JSON.parse(fs.readFileSync(path.join(dir, "asset.json"), "utf8"));
    Object.assign(json, {
        displayName: "Swamp",
        description: "Murky, still marsh water seen from directly above: olive algae, duckweed, lily pads and reed clumps.",
        texture: { file: "texture.svg", tileMeters: TILE }
    });
    fs.writeFileSync(path.join(dir, "asset.json"), JSON.stringify(json, null, 2) + "\n");
}

// ---------------------------------------------------------------- WATER: DEEP OCEAN (ground texture)
function deepOcean(dir) {
    const TILE = 24, UPM = 64, SIZE = TILE * UPM; // 1536 units = 24 m
    const r = rng(6637);
    // Darker, bluer than the lake, with long swells instead of small ripples.
    const pal = {
        base: "#3f6a86",
        light: "#4b7792", dark: "#345d79", deep: "#2c536e",
        crest: "#7ea2b8", trough: "#284b63", glint: "#a9c4d3"
    };
    const { m, mp, offsets, wrap, scatter } = tileKit(TILE, r);
    let s = `<rect x="0" y="0" width="${TILE}" height="${TILE}" fill="${pal.base}"/>\n`;
    // 1. Large, soft depth patches, stretched sideways like long swells.
    for (const [col, cell, R, op] of [[pal.light, 8, 3.6, 0.2], [pal.deep, 8, 3.4, 0.25], [pal.dark, 6, 2.4, 0.2], [pal.light, 5, 1.8, 0.14]]) {
        for (const [x, y] of scatter(cell)) {
            const d = blob(r, x, y, R * (0.7 + r() * 0.6), 9, 0.3, 0.3 + r() * 0.15);
            s += wrap(d, `fill="${col}" opacity="${op}"`, x, y, R * 1.6);
        }
    }
    s += "\n";
    // 2. Swells: long, gently curved crests with a trough below, fewer and longer than lake ripples.
    let dCrest = "", dTrough = "";
    for (const [x, y] of scatter(2.4)) {
        const L = 0.9 + r() * 1.1, h = 0.08 + r() * 0.06, drop = 0.1 + r() * 0.05, shift = 0.1 + r() * 0.15;
        for (const [ox, oy] of offsets(x, y, L)) {
            const x0 = x + ox - L / 2, y0 = y + oy;
            dCrest += `M${mp([x0, y0])}q${mp([L / 2, -h])} ${mp([L, 0])}`;
            dTrough += `M${mp([x0 + shift, y0 + drop])}q${mp([L * 0.4, -h * 0.8])} ${mp([L * 0.8, 0])}`;
        }
    }
    s += `<path d="${dTrough}" fill="none" stroke="${pal.trough}" stroke-width="0.06" opacity="0.45"/>\n`;
    s += `<path d="${dCrest}" fill="none" stroke="${pal.crest}" stroke-width="0.05" opacity="0.4"/>\n`;
    // 3. Very sparse glints.
    let dG = "";
    for (const [x, y] of scatter(4.5)) {
        const L = 0.15 + r() * 0.15;
        for (const [ox, oy] of offsets(x, y, L)) dG += `M${mp([x + ox, y + oy])}h${m(L)}`;
    }
    s += `<path d="${dG}" fill="none" stroke="${pal.glint}" stroke-width="0.05" opacity="0.5"/>\n`;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 ${SIZE} ${SIZE}">\n`
        + `<g transform="scale(${UPM})" stroke-linecap="round">\n${s}</g>\n</svg>\n`;
    write(dir, { "texture.svg": svg });
    const json = JSON.parse(fs.readFileSync(path.join(dir, "asset.json"), "utf8"));
    Object.assign(json, {
        displayName: "Deep ocean",
        description: "Open deep sea seen from directly above: dark blue with long swells and sparse glints.",
        texture: { file: "texture.svg", tileMeters: TILE }
    });
    fs.writeFileSync(path.join(dir, "asset.json"), JSON.stringify(json, null, 2) + "\n");
}

// ---------------------------------------------------------------- CLI
const ASSETS = {
    oak: { key: "tree/oak/default", draw: oak },
    cottage: { key: "house/cottage/default", draw: cottage },
    villager: { key: "character/villager/default", draw: villager },
    plains: { key: "land/plains/default", draw: plains },
    lake: { key: "water/lake/default", draw: lake },
    swamp: { key: "water/swamp/default", draw: swamp },
    "deep-ocean": { key: "water/deep-ocean/default", draw: deepOcean }
};

// The newest version folder of an asset (v1, v2, ...), with its asset.json.
function newestVersion(key) {
    const variantDir = path.join(MAP_ASSET_ROOT, ...key.split("/"));
    const versions = fs.existsSync(variantDir)
        ? fs.readdirSync(variantDir).filter(d => /^v\d+$/.test(d)).map(d => Number(d.slice(1))).filter(v => v > 0)
        : [];
    if (!versions.length) return null;
    const version = Math.max(...versions);
    const dir = path.join(variantDir, `v${version}`);
    return { version, dir, json: readJson(path.join(dir, "asset.json")) };
}

const names = argv.filter((a, i) => !a.startsWith("--") && !(i > 0 && argv[i - 1].startsWith("--")));
if (!names.length || names.some(nm => !ASSETS[nm])) {
    console.error(`usage: npm run art -- <asset> [...] [--out <dir>] [--outline 1,1,1]\nassets: ${Object.keys(ASSETS).join(", ")}`);
    process.exit(1);
}
for (const name of names) {
    const { key, draw } = ASSETS[name];
    const [type, style] = key.split("/");
    const newest = newestVersion(key);
    if (!newest) {
        console.error(`${key}: no real version yet. Run \`npm run new -- ${type} ${style}\` first.`);
        process.exit(1);
    }
    let dir = newest.dir;
    if (OUT) {
        // Experiments go outside the asset folders; asset.json is copied so the drawing code can update it.
        dir = path.resolve(OUT, ...key.split("/"));
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, "asset.json"), JSON.stringify(newest.json, null, 2) + "\n");
    } else if (newest.json.status !== "draft") {
        console.error(`${key}/v${newest.version} is ${newest.json.status} and frozen. Run \`npm run new -- ${type} ${style}\` to start a new draft version, or use --out <dir>.`);
        process.exit(1);
    }
    draw(dir);
    console.log(`drew ${name} -> ${path.relative(process.cwd(), dir)}`);
}
