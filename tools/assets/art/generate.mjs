// Ink & Realm art generator: draws the SVGs for map assets from code (ASSET_GUIDE.md, sections 1 and 9).
// Each asset is drawn in meters with a fixed random seed, so the same code always produces the same files.
// It reproduces every approved v1 byte for byte.
//
// Run from tools/assets:
//   npm run art -- <asset> [<asset> ...]          write into the asset's newest version folder, which must be a draft
//   npm run art -- <asset> --out <dir>            write a copy under <dir>/<type>/<style>/<variant>/ instead (experiments)
//   npm run art -- <asset> --outline 1,3,5        multiply outline widths per LOD (LOD0,LOD1,LOD2) for comparisons
// Assets: oak, oak-ink, cottage, cottage-ink, villager, plains, plains-ink, lake, swamp, deep-ocean, desert, rocky, palm, jungle.
// oak-ink is the ink-and-wash style trial (tree/oak draft); its brushes live in art/ink.mjs.
//
// Approved versions are frozen. To change one, run `npm run new -- <type> <style>` first (it copies the
// approved files into a new draft version), edit the drawing code below, then run this.
import fs from "node:fs";
import path from "node:path";
import { MAP_ASSET_ROOT, readJson } from "../lib/registry.mjs";
import * as ink from "./ink.mjs";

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

// ---------------------------------------------------------------- shared helpers (2026-12-06 assets)
const TAU = Math.PI * 2;
// Upright projection (Decisions Log): X east, Y north, Z up, in meters -> screen meters.
const P3 = (X, Y, Z) => [X, -Z - 0.5 * Y];
// Ground shadow of a 3D point under the shared sun: 0.5*Z right and 0.25*Z down on screen.
const SUN3 = (X, Y, Z) => [X + 0.5 * Z, -0.5 * Y + 0.25 * Z];
const v3 = {
    add: (...vs) => vs.reduce((s, v) => s.map((x, i) => x + v[i])),
    mul: (v, k) => v.map(x => x * k),
    dot: (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
    cross: (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
    norm: (v) => { const l = Math.hypot(...v); return v.map(x => x / l); }
};
const SUN_DIR = v3.norm([-0.5, 0.5, 1]);  // toward the sun: north-west and high (light from the top-left)
const CAM_DIR = v3.norm([0, -1, 1]);      // toward the viewer: south and up, 45 degrees
const texSvg = (TILE, UPM, s) => `<svg xmlns="http://www.w3.org/2000/svg" width="${TILE * UPM}" height="${TILE * UPM}" viewBox="0 0 ${TILE * UPM} ${TILE * UPM}">\n`
    + `<g transform="scale(${UPM})" stroke-linecap="round" stroke-linejoin="round">\n${s}</g>\n</svg>\n`;
function writeJson(dir, fields) {
    const json = JSON.parse(fs.readFileSync(path.join(dir, "asset.json"), "utf8"));
    Object.assign(json, fields);
    fs.writeFileSync(path.join(dir, "asset.json"), JSON.stringify(json, null, 2) + "\n");
}

// ---------------------------------------------------------------- DESERT (ground texture)
function desert(dir) {
    const TILE = 24, UPM = 64;
    const r = rng(7713);
    const pal = {
        base: "#c9ad7a",
        light: "#d7bf8e", dark: "#b69866", warm: "#c59e6b", pale: "#dccb9e",
        crest: "#e7d6a8", trough: "#a0845a", pebble: "#7f6a4c", pebbleLit: "#cdb68a"
    };
    const { m, mp, offsets, wrap, scatter } = tileKit(TILE, r);
    let s = `<rect x="0" y="0" width="${TILE}" height="${TILE}" fill="${pal.base}"/>\n`;
    // 1. Broad, soft mottling stretched sideways, like low swells in the sand.
    for (const [col, cell, R, op] of [[pal.light, 8, 3.6, 0.2], [pal.dark, 8, 3.4, 0.18], [pal.warm, 6, 2.6, 0.15], [pal.pale, 5, 2.0, 0.12], [pal.dark, 4, 1.5, 0.08]]) {
        for (const [x, y] of scatter(cell)) {
            const d = blob(r, x, y, R * (0.7 + r() * 0.6), 9, 0.3, 0.35 + r() * 0.25);
            s += wrap(d, `fill="${col}" opacity="${op}"`, x, y, R * 1.6);
        }
    }
    s += "\n";
    // 2. Wind ripples: rows 0.5 m apart, broken into segments, all following one slow, tile-periodic
    // undulation so neighbouring rows stay parallel. Lit crest on top, soft shade just below it.
    const ph = [r() * TAU, r() * TAU, r() * TAU];
    const u = (x, y) => 0.45 * Math.sin(TAU * (x + y) / 24 + ph[0]) + 0.2 * Math.sin(TAU * (2 * x - y) / 24 + ph[1])
        + 0.08 * Math.sin(TAU * (3 * x + 2 * y) / 24 + ph[2]);
    const SP = 0.5, paths = { crest: ["", ""], trough: ["", ""] };
    for (let j = 0; j < TILE / SP; j++) {
        const y0 = j * SP + (r() - 0.5) * 0.08;
        // each row also gets its own small, tile-periodic sway so the rows are not ruled lines
        const wk = [5, 7, 9, 11][Math.floor(r() * 4)], wp = r() * TAU, wa = 0.05 + r() * 0.05;
        const row = (px) => u(px, y0) + wa * Math.sin(TAU * wk * px / TILE + wp);
        const first = r();
        let x = first;
        while (x < TILE) {
            let L = 0.8 + r() * 2.2;
            const gap = 0.15 + r() * 0.6, wob = (r() - 0.5) * 0.06, strong = r() < 0.6 ? 0 : 1;
            L = Math.min(L, TILE + first - 0.2 - x); // the last segment stops short of the row's first one
            if (L > 0.3) {
                const xs = [];
                for (let k = 0; k <= Math.ceil(L / 0.3); k++) xs.push(x + Math.min(L, k * 0.3));
                for (const [ox, oy] of offsets(x + L / 2, y0, L / 2 + 1)) {
                    const line = (dx, dy) => "M" + xs.map(px => mp([px + ox + dx, y0 + row(px) + wob + oy + dy])).join("L");
                    paths.crest[strong] += line(0, 0);
                    paths.trough[strong] += line(0.04, 0.09);
                }
            }
            x += L + gap;
        }
    }
    // the shade is a soft, wide band; the crest a thin bright line
    s += `<path d="${paths.trough[0]}" fill="none" stroke="${pal.trough}" stroke-width="0.12" opacity="0.2"/>\n`;
    s += `<path d="${paths.trough[1]}" fill="none" stroke="${pal.trough}" stroke-width="0.1" opacity="0.11"/>\n`;
    s += `<path d="${paths.crest[0]}" fill="none" stroke="${pal.crest}" stroke-width="0.035" opacity="0.5"/>\n`;
    s += `<path d="${paths.crest[1]}" fill="none" stroke="${pal.crest}" stroke-width="0.03" opacity="0.28"/>\n`;
    // 3. Sparse tiny pebbles, lit on the top-left.
    let dP = "", dL = "";
    for (const [x, y] of scatter(2.2)) {
        if (r() < 0.4) continue;
        const R = 0.03 + r() * 0.03;
        for (const [ox, oy] of offsets(x, y, 0.1)) {
            dP += `M${mp([x + ox - R, y + oy])}a${m(R)} ${m(R * 0.8)} 0 1 0 ${m(2 * R)} 0a${m(R)} ${m(R * 0.8)} 0 1 0 ${m(-2 * R)} 0`;
            dL += `M${mp([x + ox - R * 0.5, y + oy - R * 0.3])}h${m(R * 0.5)}`;
        }
    }
    s += `<path d="${dP}" fill="${pal.pebble}" opacity="0.45"/>\n`;
    s += `<path d="${dL}" fill="none" stroke="${pal.pebbleLit}" stroke-width="0.02" opacity="0.6"/>\n`;
    write(dir, { "texture.svg": texSvg(TILE, UPM, s) });
    writeJson(dir, {
        displayName: "Desert",
        description: "Sand desert seen from directly above: warm sand with soft swells, wind ripples and a few tiny pebbles.",
        texture: { file: "texture.svg", tileMeters: TILE }
    });
}

// ---------------------------------------------------------------- ROCKY (ground texture)
function rocky(dir) {
    const TILE = 24, UPM = 64;
    const r = rng(8819);
    const pal = {
        base: "#877f70",
        light: "#9a9282", dark: "#706a5e", earth: "#8b7964", moss: "#7a7f61",
        crack: "#4c473f", gravelDark: "#5e584e", gravelLight: "#aba394", shadow: "#2f2b25"
    };
    // stone body colours: grey, pale grey, dark grey, warm
    const stoneCols = ["#9c9586", "#aaa393", "#8d877a", "#a39684"];
    const { m, mp, offsets, wrap, scatter } = tileKit(TILE, r);
    let s = `<rect x="0" y="0" width="${TILE}" height="${TILE}" fill="${pal.base}"/>\n`;
    // 1. Soft mottling: grey, darker, earthy and faintly mossy patches.
    for (const [col, cell, R, op] of [[pal.light, 6, 2.4, 0.25], [pal.dark, 6, 2.2, 0.25], [pal.earth, 7, 2.0, 0.22], [pal.moss, 9, 1.8, 0.14], [pal.light, 4, 1.2, 0.16], [pal.dark, 4, 1.1, 0.16]]) {
        for (const [x, y] of scatter(cell)) {
            const d = blob(r, x, y, R * (0.7 + r() * 0.6), 9, 0.35, 0.7 + r() * 0.5);
            s += wrap(d, `fill="${col}" opacity="${op}"`, x, y, R * 1.6);
        }
    }
    s += "\n";
    const stonePts = (cx, cy, R) => {
        const k = 5 + Math.floor(r() * 4), a0 = r() * TAU, pts = [];
        for (let i = 0; i < k; i++) {
            const a = a0 + (i + (r() - 0.5) * 0.5) * TAU / k, rad = R * (0.72 + r() * 0.33);
            pts.push([cx + Math.cos(a) * rad, cy + Math.sin(a) * rad * 0.86]);
        }
        return pts;
    };
    const polyM = (pts, ox, oy) => "M" + pts.map(p => mp([p[0] + ox, p[1] + oy])).join("L") + "Z";
    // 2. Flat exposed bedrock: low, pale slabs with a faint crack edge.
    let dSlab = "";
    for (const [x, y] of scatter(7)) {
        if (r() < 0.3) continue;
        const pts = stonePts(x, y, 1.0 + r() * 0.8);
        for (const [ox, oy] of offsets(x, y, 2.2)) dSlab += polyM(pts, ox, oy);
    }
    s += `<path d="${dSlab}" fill="${pal.light}" opacity="0.3" stroke="${pal.crack}" stroke-width="0.025" stroke-opacity="0.5"/>\n`;
    // 3. Hairline cracks: short random walks.
    let dCrack = "";
    for (const [x, y] of scatter(3.2)) {
        const steps = 4 + Math.floor(r() * 4);
        let a = r() * TAU, px = x, py = y;
        const pts = [[px, py]];
        for (let i = 0; i < steps; i++) {
            a += (r() - 0.5) * 1.1;
            const L = 0.22 + r() * 0.25;
            px += Math.cos(a) * L; py += Math.sin(a) * L;
            pts.push([px, py]);
        }
        for (const [ox, oy] of offsets(x, y, 2.6)) dCrack += "M" + pts.map(p => mp([p[0] + ox, p[1] + oy])).join("L");
    }
    s += `<path d="${dCrack}" fill="none" stroke="${pal.crack}" stroke-width="0.03" opacity="0.38"/>\n`;
    // 4. Gravel: tiny angular chips, dark and light.
    let dGd = "", dGl = "";
    for (const [x, y] of scatter(0.6)) {
        if (r() < 0.2) continue;
        const pts = stonePts(x, y, 0.03 + r() * 0.04).slice(0, 4);
        const dark = r() < 0.6;
        for (const [ox, oy] of offsets(x, y, 0.1)) { if (dark) dGd += polyM(pts, ox, oy); else dGl += polyM(pts, ox, oy); }
    }
    s += `<path d="${dGd}" fill="${pal.gravelDark}" opacity="0.6"/>\n<path d="${dGl}" fill="${pal.gravelLight}" opacity="0.7"/>\n`;
    // 5. Stones in three sizes: a soft shadow to the lower-right, a body with a darkened outline,
    // and a lit facet toward the top-left. Grouped by colour so each colour is a few paths.
    const groups = stoneCols.map(() => ({ body: { 0: "", 1: "", 2: "" }, lit: { 0: "", 1: "", 2: "" } }));
    let dShadow = "";
    for (const [cell, R0, R1, keep, size] of [[1.25, 0.08, 0.18, 0.7, 0], [2.2, 0.2, 0.4, 0.7, 1], [5, 0.45, 0.72, 0.75, 2]]) {
        for (const [x, y] of scatter(cell)) {
            if (r() > keep) continue;
            const R = R0 + r() * (R1 - R0), ci = Math.floor(r() * stoneCols.length);
            const pts = stonePts(x, y, R);
            const q = [x - 0.3 * R, y - 0.3 * R]; // the lit facet is the body shrunk toward the upper-left
            const facet = pts.map(p => [q[0] + (p[0] - q[0]) * 0.58, q[1] + (p[1] - q[1]) * 0.58]);
            for (const [ox, oy] of offsets(x, y, R * 1.4)) {
                dShadow += polyM(pts, ox + 0.16 * R, oy + 0.13 * R);
                groups[ci].body[size] += polyM(pts, ox, oy);
                groups[ci].lit[size] += polyM(facet, ox, oy);
            }
        }
    }
    s += `<path d="${dShadow}" fill="${pal.shadow}" opacity="0.32"/>\n`;
    // small stones get a duller facet so they don't sprinkle bright dots at mid zoom
    stoneCols.forEach((col, ci) => {
        const line = mix(col, "#2a2620", 0.55), g = groups[ci];
        for (const [size, w, lift] of [[0, 0.015, 0.12], [1, 0.022, 0.28], [2, 0.03, 0.32]]) {
            if (!g.body[size]) continue;
            s += `<path d="${g.body[size]}" fill="${col}" stroke="${line}" stroke-width="${w}"/>\n`;
            s += `<path d="${g.lit[size]}" fill="${mix(col, "#e6e1d4", lift)}"/>\n`;
        }
    });
    write(dir, { "texture.svg": texSvg(TILE, UPM, s) });
    writeJson(dir, {
        displayName: "Rocky",
        description: "Stony ground seen from directly above: grey-brown earth with gravel, scattered stones, flat bedrock and hairline cracks.",
        texture: { file: "texture.svg", tileMeters: TILE }
    });
}

// ---------------------------------------------------------------- PALM
function palm(dir) {
    const c = { upm: 48, w: 828, h: 1020, ax: 216, ay: 732 }; // x -4.5..12.75 m, y -15.25..6 m
    const r = rng(9103);
    const pal = {
        frondLit: "#a2b45c", frondMid: "#6f8e3e", frondShade: "#3b5729", frondUnder: "#55703a",
        frondLine: "#1e2f17", vein: "#2e4622", rib: "#c4c682", ribShade: "#6d7d3f",
        trunkLit: "#a58e6c", trunkMid: "#806c53", trunkShade: "#4f4335", trunkLine: "#372e24", ring: "#4a3e31",
        boot: "#6b5838", nut: "#7a6833", nutLit: "#a28e4e", nutLine: "#3d3318"
    };
    const bounds = [Infinity, Infinity, -Infinity, -Infinity];
    const track = (p) => { bounds[0] = Math.min(bounds[0], p[0]); bounds[1] = Math.min(bounds[1], p[1]); bounds[2] = Math.max(bounds[2], p[0]); bounds[3] = Math.max(bounds[3], p[1]); return p; };

    // Trunk: leans east near the base and straightens toward the crown.
    const TH = 10.8, LEAN = 1.3;
    const tX = (s) => LEAN * (2 * s - s * s);
    const tR = (s) => 0.2 + 0.06 * (1 - s) + 0.16 * Math.pow(Math.max(0, 1 - s * 14), 2);
    const C = [tX(1), 0, TH + 0.25];

    // Fronds, in 3D: an arching rachis with leaflets hanging in a shallow V on both sides.
    const NF = 12, a0 = r() * TAU;
    const fronds = Array.from({ length: NF }, (_, i) => ({
        th: a0 + i * TAU / NF + (r() - 0.5) * 0.35, L: 4.0 + r() * 1.1, e: 0.2 + r() * 0.65, droop: 0.6 + r() * 0.3, w: 0.95 + r() * 0.2
    }));
    const spine = (f, t) => {
        const d = 0.15 + f.L * t * (1 - 0.1 * t), z = f.L * (f.e * t - 0.85 * t * t);
        return [C[0] + Math.cos(f.th) * d, C[1] + Math.sin(f.th) * d, C[2] + z];
    };
    const tangent = (f, t) => v3.norm([Math.cos(f.th) * (1 - 0.2 * t), Math.sin(f.th) * (1 - 0.2 * t), f.e - 1.7 * t]);
    const sideOf = (f) => [-Math.sin(f.th), Math.cos(f.th), 0];
    const wl = (t) => 0.9 * Math.pow(Math.sin(Math.PI * clamp(0.06 + 0.97 * t, 0, 1)), 0.65) * clamp((t - 0.06) / 0.12, 0, 1);
    // leaflets: long and narrow, swept toward the frond tip and hanging down
    const leaf = (f, t, sg) => v3.mul(v3.norm(v3.add(v3.mul(sideOf(f), sg * 0.8), v3.mul(tangent(f, t), 0.6), [0, 0, -f.droop])), wl(t) * f.w);
    const proj = (p) => track(P3(...p));
    // One half of a frond (one side of leaflets): out along the serrated leaflet edge, back along the rachis.
    function half(f, sg, N) {
        const edge = [], veins = [];
        for (let k = 0; k <= 2 * N; k++) {
            const t = 0.08 + 0.92 * k / (2 * N);
            const tip = k % 2 === 0;
            const p = v3.add(spine(f, t), v3.mul(leaf(f, t, sg), tip ? 1 : (N > 10 ? 0.16 : 0.45)));
            edge.push(p);
            if (tip && k > 0 && k < 2 * N) veins.push([spine(f, t), p]);
        }
        const back = [];
        for (let k = 16; k >= 0; k--) back.push(spine(f, k / 16));
        const pts3 = [spine(f, 0), ...edge, ...back];
        const n0 = v3.cross(tangent(f, 0.5), leaf(f, 0.5, sg));
        const n = v3.norm(n0[2] < 0 ? v3.mul(n0, -1) : n0);
        const b = v3.dot(n, SUN_DIR), under = v3.dot(n, CAM_DIR) < 0;
        const depth = pts3.reduce((a, p) => a + v3.dot(p, CAM_DIR), 0) / pts3.length;
        return { pts3, veins, b, under, depth };
    }
    const toneCol = (h) => {
        if (h.under) return mix(pal.frondShade, pal.frondUnder, clamp(h.b + 0.3, 0, 1));
        const t = clamp((h.b - 0.1) / 0.75, 0, 1);
        return t < 0.5 ? mix(pal.frondShade, pal.frondMid, t * 2) : mix(pal.frondMid, pal.frondLit, (t - 0.5) * 2);
    };
    // Coconuts hang just under the crown. They sort as if nearer the viewer than they are,
    // so only the fronds pointing most toward the viewer cover them.
    const nuts = [[-0.3, -0.3, -0.55], [0.25, -0.35, -0.6], [-0.02, -0.55, -0.85], [0.45, -0.05, -0.45], [-0.45, 0.0, -0.45]]
        .map(o => { const p = v3.add(C, o); return { p, depth: v3.dot(p, CAM_DIR) + 2.2 }; });

    function trunk(level, OL) {
        const K = 40, L = [], R = [], lit = [], shade = [];
        for (let k = 0; k <= K; k++) {
            const sv = k / K, x = tX(sv), rad = tR(sv), y = -TH * sv;
            L.push([x - rad, y]); R.push([x + rad, y]);
            lit.push([[x - rad * 0.86, y], [x - rad * 0.4, y]]);
            shade.push([[x + rad * 0.18, y], [x + rad, y]]);
        }
        const outline = "M" + L.map(pt).join("L") + "L" + R.slice().reverse().map(pt).join("L") + `Q${pt([0, 0.14])} ${pt(L[0])}Z`;
        const strip = (a) => "M" + a.map(p => pt(p[0])).join("L") + "L" + a.slice().reverse().map(p => pt(p[1])).join("L") + "Z";
        let s = `<path d="${outline}" fill="${pal.trunkMid}"/>`;
        if (level < 2) s += `<path d="${strip(lit)}" fill="${pal.trunkLit}"/>`;
        s += `<path d="${strip(shade)}" fill="${pal.trunkShade}"/>`;
        if (level < 2) {
            let rings = "";
            for (let z = 0.5; z < TH - 0.3; z += level === 0 ? 0.28 : 0.56) {
                const sv = z / TH, x = tX(sv), rad = tR(sv);
                rings += `M${pt([x - rad, -z])}Q${pt([x, -z + 0.09])} ${pt([x + rad, -z])}`;
            }
            s += `<path d="${rings}" fill="none" stroke="${pal.ring}" stroke-width="${level === 0 ? 0.03 : 0.045}" opacity="0.6"/>`;
        }
        s += `<path d="${outline}" fill="none" stroke="${pal.trunkLine}" stroke-width="${n(OL)}"/>\n`;
        // old frond bases (boots) just under the crown, and the crown's heart
        if (level < 2) {
            let boots = "";
            for (const [dx, z] of [[-0.2, TH - 0.35], [0.12, TH - 0.2], [-0.05, TH - 0.6], [0.2, TH - 0.5]]) {
                const p = P3(C[0] + dx, 0, z);
                boots += `M${pt([p[0] - 0.14, p[1]])}L${pt([p[0] + 0.02, p[1] + 0.38])}L${pt([p[0] + 0.16, p[1] - 0.02])}Z`;
            }
            s += `<path d="${boots}" fill="${pal.boot}" stroke="${pal.trunkLine}" stroke-width="${n(OL * 0.7)}"/>\n`;
        }
        const h = P3(C[0], 0, C[2] - 0.25);
        s += `<ellipse cx="${n(h[0])}" cy="${n(h[1])}" rx="0.34" ry="0.4" fill="${pal.boot}" stroke="${pal.trunkLine}" stroke-width="${n(OL)}"/>\n`;
        return s;
    }

    function lod(level) {
        const OL = [0.028, 0.035, 0.05][level], N = [30, 14, 8][level];
        let s = trunk(level, OL);
        const items = [];
        for (const f of fronds) {
            const halves = [half(f, 1, N), half(f, -1, N)].sort((a, b) => a.depth - b.depth);
            items.push({ depth: v3.dot(spine(f, 0.6), CAM_DIR), f, halves });
        }
        for (const nut of nuts) items.push({ depth: nut.depth, nut });
        items.sort((a, b) => a.depth - b.depth);
        for (const it of items) {
            if (it.nut) {
                const p = proj(it.nut.p);
                s += `<circle cx="${n(p[0])}" cy="${n(p[1])}" r="0.2" fill="${pal.nut}" stroke="${pal.nutLine}" stroke-width="${n(OL)}"/>`;
                if (level < 2) s += `<circle cx="${n(p[0] - 0.06)}" cy="${n(p[1] - 0.07)}" r="0.07" fill="${pal.nutLit}"/>`;
                s += "\n";
                continue;
            }
            for (const h of it.halves) {
                const d = "M" + h.pts3.map(p => pt(proj(p))).join("L") + "Z";
                const fill = toneCol(h); // outlined in a darkened version of its own fill
                s += `<path d="${d}" fill="${fill}" stroke="${mix(fill, pal.frondLine, 0.6)}" stroke-width="${n(OL)}"/>`;
                if (level === 0) {
                    const vd = h.veins.map(([a, b]) => `M${pt(P3(...a))}L${pt(P3(...b))}`).join("");
                    s += `<path d="${vd}" fill="none" stroke="${pal.vein}" stroke-width="0.018" opacity="0.35"/>`;
                }
            }
            if (level < 2) {
                const rib = "M" + Array.from({ length: 17 }, (_, k) => pt(P3(...spine(it.f, k / 16)))).join("L");
                const under = it.halves[1].under;
                s += `<path d="${rib}" fill="none" stroke="${under ? pal.ribShade : pal.rib}" stroke-width="${level === 0 ? 0.045 : 0.06}" opacity="0.75"/>`;
            }
            s += "\n";
        }
        return doc(c, s);
    }

    function shadow() {
        const defs = `<radialGradient id="ag"><stop offset="0" stop-color="#000" stop-opacity="1"/><stop offset="1" stop-color="#000" stop-opacity="0"/></radialGradient>`;
        // trunk: a band across the ground toward the lower-right
        const perp = [0.707, -0.354]; // ground offset of the trunk's width, across the sun direction
        const A = [], B = [];
        for (let k = 0; k <= 20; k++) {
            const sv = k / 20, rad = tR(sv) * 0.9, p = SUN3(tX(sv), 0, TH * sv);
            A.push([p[0] + perp[0] * rad, p[1] + perp[1] * rad]); B.push([p[0] - perp[0] * rad, p[1] - perp[1] * rad]);
        }
        const band = poly([...A, ...B.reverse()]);
        // fronds: each frond's outline thrown onto the ground
        let fd = "";
        for (const f of fronds) {
            const a = half(f, 1, 8), b = half(f, -1, 8);
            const edgeA = a.pts3.slice(0, 18), edgeB = b.pts3.slice(1, 18).reverse();
            fd += poly([...edgeA, ...edgeB].map(p => track(SUN3(...p))));
        }
        let s = `<g fill="#000" stroke="#000">`
            + [0.8, 0.68, 0.56, 0.45, 0.35, 0.25, 0.16, 0.08].map(w => `<path d="${fd}" opacity="0.07" stroke-width="${n(w)}"/>`).join("")
            + `<path d="${fd}" opacity="0.45" stroke="none"/>`
            + [0.3, 0.18, 0.08].map(w => `<path d="${band}" opacity="0.15" stroke-width="${n(w)}"/>`).join("")
            + `<path d="${band}" opacity="0.4" stroke="none"/></g>\n`;
        s += `<ellipse cx="0.1" cy="0.06" rx="0.65" ry="0.24" fill="url(#ag)"/>\n`;
        return doc(c, s, defs);
    }

    write(dir, { "lod0.svg": lod(0), "lod1.svg": lod(1), "lod2.svg": lod(2), "shadow.svg": shadow() });
    const ext = [-c.ax / c.upm, -c.ay / c.upm, (c.w - c.ax) / c.upm, (c.h - c.ay) / c.upm];
    if (bounds[0] < ext[0] || bounds[1] < ext[1] || bounds[2] > ext[2] || bounds[3] > ext[3]) {
        console.warn(`palm: drawing ${bounds.map(v => v.toFixed(2))} exceeds canvas ${ext.map(v => v.toFixed(2))}`);
    }
    writeJson(dir, {
        displayName: "Palm",
        description: "Coconut palm: 11 m tall with a slender, curving ringed trunk and a 9 m crown of arching fronds over a cluster of coconuts.",
        size: { width: 9, depth: 9, height: 11.5 },
        image: { width: c.w, height: c.h, unitsPerMeter: c.upm, anchor: [c.ax, c.ay] }
    });
}

// ---------------------------------------------------------------- JUNGLE TREE
function jungle(dir) {
    const c = { upm: 40, w: 1080, h: 1340, ax: 370, ay: 960 }; // x -9.25..17.75 m, y -24..9.5 m
    const r = rng(10441);
    let OL = 0.05;
    // Deeper and cooler greens than the oak, and pale, smooth rainforest bark.
    const pal = {
        interior: "#122016",
        shade: "#1f3924", shade2: "#284530",
        mid: ["#36572e", "#446a36"],
        lit: ["#5a7f40", "#73974b"],
        hi: "#91b062",
        fleck: "#12211a",
        outline: "#0f1d12",
        trunkLit: "#b4a78c", trunkMid: "#8a7d66", trunkShade: "#554c3e", trunkLine: "#3a3329", lichen: "#d2cbb5",
        vine: "#2a4126", vineLeaf: "#4f7539"
    };

    // Crown masses: a broad, flattened umbrella, plus two lower side clumps on their own limbs.
    const lobes = [
        { x: -3.6, y: -20.0, R: 3.0 }, { x: 0.9, y: -20.8, R: 3.3 }, { x: 4.9, y: -19.4, R: 2.8 },
        { x: -6.2, y: -17.6, R: 2.5 }, { x: -2.0, y: -17.9, R: 3.2 }, { x: 2.6, y: -17.6, R: 3.2 }, { x: 6.4, y: -16.6, R: 2.4 },
        { x: -4.2, y: -15.4, R: 2.6 }, { x: 0.3, y: -15.0, R: 3.0 }, { x: 4.4, y: -14.6, R: 2.5 },
        { x: -5.0, y: -12.3, R: 1.9 }, { x: 4.4, y: -11.8, R: 1.7 }
    ];
    const SY = 0.62, cx = 0, cy = -17;
    lobes.forEach((L, i) => {
        L.id = `l${i}`;
        L.t = clamp(0.5 + 0.5 * (-(L.x - cx) / 8.5 * 0.6 - (L.y - cy) / 5 * 0.8), 0, 1);
        L.shape = blob(r, L.x, L.y, L.R, 18 + Math.floor(r() * 5), 0.2, SY);
        L.shade2 = [0, 1, 2].map(() => {
            const a = Math.PI * (0.05 + r() * 0.55), d = L.R * (0.5 + r() * 0.15);
            return blob(r, L.x + Math.cos(a) * d, L.y + Math.sin(a) * d * SY, L.R * (0.24 + r() * 0.08), 7, 0.14, 0.8);
        });
        L.mids = Array.from({ length: 7 }, (_, k) => {
            const a = Math.PI * (0.8 + k * 0.16 + (r() - 0.5) * 0.12), d = L.R * (0.18 + r() * 0.35);
            return { d: blob(r, L.x + Math.cos(a) * d, L.y + Math.sin(a) * d * SY, L.R * (0.3 + r() * 0.1), 8 + Math.floor(r() * 3), 0.14, 0.8), k };
        });
        L.lits = [0, 1, 2, 3].map(k => {
            const a = Math.PI * (1.0 + k * 0.14 + (r() - 0.5) * 0.1), d = L.R * (0.42 + r() * 0.14);
            return { d: blob(r, L.x + Math.cos(a) * d, L.y + Math.sin(a) * d * SY, L.R * (0.17 + r() * 0.06), 7, 0.14, 0.85), k };
        });
        L.hi = [0, 1].map(() => {
            const a = Math.PI * (1.1 + r() * 0.3), d = L.R * (0.62 + r() * 0.1);
            return blob(r, L.x + Math.cos(a) * d, L.y + Math.sin(a) * d * SY, L.R * (0.06 + r() * 0.03), 5);
        });
        L.flecks = Array.from({ length: 9 }, () => {
            const a = Math.PI * (-0.05 + r() * 0.7), d = L.R * (0.45 + r() * 0.4);
            const x = L.x + Math.cos(a) * d, y = L.y + Math.sin(a) * d * SY, s = 0.22 + r() * 0.1;
            return `M${pt([x - s, y - s * 0.25])}Q${pt([x, y + s * 0.6])} ${pt([x + s, y - s * 0.25])}`;
        });
    });
    const order = lobes.slice().sort((a, b) => a.y - b.y); // back (top) to front (bottom)
    const interior = blob(r, 0, -17.4, 6.4, 16, 0.1, 0.5);

    // Trunk with buttress roots: wide fins to the west and east, and one coming toward the viewer.
    // The outline is open at the top, where the limbs carry on, so no flat trunk end shows at the fork.
    const trunkSides = "M0.6 -10.9L0.8 -3.5C0.98 -1.4 1.5 -0.3 2.45 0.14Q1.3 0.3 0.45 0.24L-0.45 0.26Q-1.5 0.3 -2.6 0.12"
        + "C-1.5 -0.1 -0.95 -1.3 -0.8 -3.6L-0.6 -10.9";
    const trunk = trunkSides + "Z";
    // A root fin coming toward the viewer: a lit west face and a shaded east face, outlined only below.
    const finFront = "M-0.3 -2.7C-0.45 -1.5 -0.85 -0.45 -0.72 0.3L0.08 0.78L0.72 0.26C0.8 -0.45 0.45 -1.5 0.3 -2.7Z";
    const finFrontLit = "M-0.3 -2.7C-0.45 -1.5 -0.85 -0.45 -0.72 0.3L0.08 0.78L0.02 -2.7Z";
    const finFrontEdge = "M-0.3 -2.7C-0.45 -1.5 -0.85 -0.45 -0.72 0.3L0.08 0.78L0.72 0.26C0.8 -0.45 0.45 -1.5 0.3 -2.7";
    const finEdges = "M-1.9 -0.02C-1.2 -0.5 -0.95 -1.6 -0.84 -2.8M1.8 0.04C1.2 -0.4 0.98 -1.5 0.88 -2.7";
    const barkLines = ["M-0.35 -3.4C-0.4 -5.5 -0.3 -7.5 -0.36 -10.6", "M0.28 -3.0C0.34 -5.2 0.25 -7.8 0.3 -10.7", "M-0.02 -4.4C-0.05 -6.2 0.03 -8.1 -0.02 -10.2"];
    const lichen = [blob(r, -0.4, -5.2, 0.18, 6), blob(r, -0.15, -7.9, 0.14, 6), blob(r, -0.45, -9.3, 0.12, 5), blob(r, 0.1, -4.1, 0.1, 5)];
    // Limbs: tapered quadratic curves from the fork into the crown.
    const limb = (x0, y0, qx, qy, x1, y1, w0, w1) => {
        const pts = [];
        for (let k = 0; k <= 12; k++) {
            const t = k / 12, u = 1 - t;
            const p = [u * u * x0 + 2 * u * t * qx + t * t * x1, u * u * y0 + 2 * u * t * qy + t * t * y1];
            const d = [2 * u * (qx - x0) + 2 * t * (x1 - qx), 2 * u * (qy - y0) + 2 * t * (y1 - qy)];
            const l = Math.hypot(...d), w = (w0 + (w1 - w0) * t) / 2;
            pts.push({ p, nx: -d[1] / l * w, ny: d[0] / l * w });
        }
        const A = pts.map(q => [q.p[0] + q.nx, q.p[1] + q.ny]), B = pts.map(q => [q.p[0] - q.nx, q.p[1] - q.ny]);
        const upperLeft = (A[6][1] + A[6][0] * 0.3) < (B[6][1] + B[6][0] * 0.3) ? A : B; // the edge facing the light
        const lit = upperLeft.map((p, i) => [p[0] * 0.65 + pts[i].p[0] * 0.35, p[1] * 0.65 + pts[i].p[1] * 0.35]);
        return { d: poly([...A, ...B.reverse()]), lit: "M" + lit.map(pt).join("L") };
    };
    const limbs = [
        limb(-0.3, -10.2, -2.3, -10.5, -4.7, -12.0, 0.8, 0.28),
        limb(0.3, -10.4, 2.3, -10.4, 4.2, -11.5, 0.76, 0.26),
        limb(-0.32, -10.4, -1.2, -12.8, -2.6, -15.2, 0.9, 0.38),
        limb(0.32, -10.4, 1.3, -13.0, 2.6, -15.4, 0.9, 0.38),
        limb(0, -10.6, 0.1, -12.8, 0.3, -15.2, 0.8, 0.34)
    ];
    // Lianas hanging from the crown, with small leaves.
    // Drawn behind the leaf masses, so their tops start hidden inside the crown.
    const vines = [[-2.8, -14.5, -2.5, -8.8, 0.3], [1.8, -14.4, 2.2, -7.4, -0.25], [5.6, -14.0, 5.9, -10.2, 0.2], [-5.6, -12.0, -5.4, -8.2, -0.2], [-1.0, -14.4, -1.1, -11.4, 0.15]];
    const vinePaths = vines.map(([x0, y0, x1, y1, b]) => {
        const qx = (x0 + x1) / 2 + b, qy = (y0 + y1) / 2;
        const leaves = [];
        const steps = Math.floor((y1 - y0) / 0.55);
        for (let k = 1; k <= steps; k++) {
            const t = k / (steps + 0.5), u = 1 - t;
            const x = u * u * x0 + 2 * u * t * qx + t * t * x1, y = u * u * y0 + 2 * u * t * qy + t * t * y1;
            const side = k % 2 ? -1 : 1;
            leaves.push(blob(r, x + side * 0.16, y + 0.05, 0.15, 5, 0.2, 0.7));
        }
        return { d: `M${pt([x0, y0])}Q${pt([qx, qy])} ${pt([x1, y1])}`, leaves: leaves.join("") };
    });

    const trunkGrad = `<linearGradient id="tg" gradientUnits="userSpaceOnUse" x1="-0.8" y1="0" x2="0.8" y2="0">`
        + `<stop offset="0" stop-color="${pal.trunkLit}"/><stop offset="0.45" stop-color="${pal.trunkMid}"/><stop offset="1" stop-color="${pal.trunkShade}"/></linearGradient>`;
    const shapeDefs = lobes.map(L => `<path id="${L.id}" d="${L.shape}"/>`).join("\n") + `\n<path id="ci" d="${interior}"/>`;

    function wood(level) {
        let s = `<path d="${limbs.map(l => l.d).join("")}" fill="${pal.trunkMid}" stroke="${pal.trunkLine}" stroke-width="${n(OL)}"/>\n`;
        if (level < 2) s += `<path d="${limbs.map(l => l.lit).join("")}" fill="none" stroke="${pal.trunkLit}" stroke-width="0.09" opacity="0.8"/>\n`;
        s += `<path d="${trunk}" fill="url(#tg)"/><path d="${trunkSides}" fill="none" stroke="${pal.trunkLine}" stroke-width="${n(OL)}"/>\n`;
        s += `<path d="${finFront}" fill="${pal.trunkMid}"/>`;
        s += `<path d="${finFrontLit}" fill="${level < 2 ? pal.trunkLit : pal.trunkMid}"/>`;
        s += `<path d="${finFrontEdge}" fill="none" stroke="${pal.trunkLine}" stroke-width="${n(OL)}"/>\n`;
        if (level < 2) s += `<path d="${finEdges}" fill="none" stroke="${pal.trunkLine}" stroke-width="0.05" opacity="0.5"/>\n`;
        if (level === 0) {
            s += `<path d="${barkLines.join("")}" fill="none" stroke="${pal.trunkLine}" stroke-width="0.045" opacity="0.35"/>`;
            s += `<path d="${lichen.join("")}" fill="${pal.lichen}" opacity="0.55"/>\n`;
        }
        return s;
    }
    function vinesSvg(level) {
        if (level === 2) return "";
        let s = `<path d="${vinePaths.map(v => v.d).join("")}" fill="none" stroke="${pal.vine}" stroke-width="${level === 0 ? 0.08 : 0.12}"/>`;
        if (level === 0) s += `<path d="${vinePaths.map(v => v.leaves).join("")}" fill="${pal.vineLeaf}" stroke="${pal.vine}" stroke-width="0.03"/>`;
        return s + "\n";
    }
    function lodFull(level) {
        OL = 0.05;
        let s = `<use href="#ci" fill="${pal.interior}"/>\n` + wood(level) + vinesSvg(level);
        for (const L of order) {
            s += `<use href="#${L.id}" fill="${pal.shade}" stroke="${pal.outline}" stroke-width="${n(OL)}"/>`;
            if (level === 0) s += `<path d="${L.shade2.join("")}" fill="${pal.shade2}"/>`;
            const mids = level === 0 ? L.mids : L.mids.filter(m => m.k % 2 === 0);
            s += `<path d="${mids.map(m => m.d).join("")}" fill="${mix(pal.mid[0], pal.mid[1], L.t)}"/>`;
            const lits = level === 0 ? L.lits : L.lits.filter(m => m.k % 2 === 1);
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
        OL = 0.07;
        const all = ["ci", ...order.map(L => L.id)].map(id => `<use href="#${id}"/>`).join("");
        const defs = trunkGrad + "\n" + shapeDefs + `\n<clipPath id="cc">${all}</clipPath>`
            + `\n<radialGradient id="cg" gradientUnits="userSpaceOnUse" cx="-4" cy="-21" r="15">`
            + `<stop offset="0" stop-color="${pal.lit[0]}"/><stop offset="0.4" stop-color="${pal.mid[0]}"/><stop offset="0.85" stop-color="${pal.shade}"/></radialGradient>`;
        let s = wood(2);
        s += `<g fill="${pal.outline}" stroke="${pal.outline}" stroke-width="${n(OL * 2)}">${all}</g>\n`;
        s += `<rect x="-9.5" y="-24.5" width="19" height="15" fill="url(#cg)" clip-path="url(#cc)"/>\n`;
        return doc(c, s, defs);
    }
    function shadow() {
        const defs = `<radialGradient id="sg"><stop offset="0" stop-color="#000" stop-opacity="0.9"/><stop offset="0.6" stop-color="#000" stop-opacity="0.82"/><stop offset="1" stop-color="#000" stop-opacity="0"/></radialGradient>`
            + `<radialGradient id="ag"><stop offset="0" stop-color="#000" stop-opacity="1"/><stop offset="1" stop-color="#000" stop-opacity="0"/></radialGradient>`;
        const top = SUN3(0, 0, 11);
        const band = poly([[-0.75, 0.1], [0.8, -0.1], [top[0] + 0.35, top[1] - 0.3], [top[0] - 0.35, top[1] + 0.3]]);
        const s = `<ellipse cx="8.7" cy="4.4" rx="8.4" ry="4.6" fill="url(#sg)"/>\n`
            + `<ellipse cx="6.6" cy="3.6" rx="6.2" ry="3.6" fill="url(#sg)" opacity="0.6"/>\n`
            + `<ellipse cx="11.2" cy="5.1" rx="5.4" ry="3.2" fill="url(#sg)" opacity="0.6"/>\n`
            + `<ellipse cx="1.2" cy="3.1" rx="2.3" ry="1.3" fill="url(#sg)" opacity="0.8"/>\n`
            + `<g fill="#000" stroke="#000"><path d="${band}" opacity="0.3" stroke-width="0.6"/><path d="${band}" opacity="0.5" stroke-width="0.2"/></g>\n`
            + `<ellipse cx="0.1" cy="0.15" rx="2.5" ry="0.8" fill="url(#ag)"/>\n`;
        return doc(c, s, defs);
    }
    write(dir, { "lod0.svg": lodFull(0), "lod1.svg": lodFull(1), "lod2.svg": lod2(), "shadow.svg": shadow() });
    writeJson(dir, {
        displayName: "Jungle",
        description: "Tall rainforest tree: 23 m with a broad, layered umbrella crown, pale buttressed trunk and hanging lianas.",
        size: { width: 17, depth: 17, height: 23.5 },
        image: { width: c.w, height: c.h, unitsPerMeter: c.upm, anchor: [c.ax, c.ay] }
    });
}

// ---------------------------------------------------------------- OAK, INK AND WASH (style trial)
// The oak redrawn in the ink-and-wash style (art/ink.mjs): sepia ink matching the terrain, line weight that
// follows the light, flat washes in three tones, hatching only in the shade. Same size, anchor and camera as
// the approved oak. The crown is built in two levels, as an illustrator draws one: a few big leaf masses give
// the silhouette and the inked separations; small leaf clusters inside them give the texture, each with a
// short ink mark under it.
function oakInk(dir) {
    const { INK, LIGHT, f, P, polyD, mix, clamp: cl, dot, scallopRing, ringD, ringPoly, hatch, segsD,
        bezier, band, alongLine, taperStroke, ellipseD, shadedArc } = ink;
    const c = { upm: 48, w: 936, h: 1104, ax: 336, ay: 758 }; // x -7..12.5 m, y -15.79..7.21 m
    const r = rng(4417);
    const pal = {
        deep: "#1f2b18", shade: "#3b552f", mid: "#64843c", lit: "#94ae57", glint: "#d3dc9c",
        castWash: "#16200f",
        barkLit: "#a3825c", barkMid: "#78593c", barkShade: "#4b3826"
    };
    const tr = (v) => `translate(${f(v[0])} ${f(v[1])})`;
    const SY = 0.92; // leaf masses are a little flatter than round

    // Big leaf masses [x, y, R], hand-placed for a broad, lobed oak crown. Drawn from the rim of the dome inward,
    // so the masses facing the viewer overlap those curving away. The low gap in the middle shows the limbs.
    const crownC = [0.1, -10.0], crownR = [5.8, 4.8];
    const spec = [
        [-1.6, -12.6, 2.5], [1.9, -12.8, 2.5], [0.2, -13.9, 1.2], [-4.2, -12.0, 1.55], [3.6, -12.9, 1.3],
        [-3.8, -10.0, 2.2], [4.1, -10.3, 2.1], [-5.2, -7.6, 1.2], [5.25, -8.6, 1.35],
        [-3.3, -7.3, 2.1], [3.4, -7.1, 2.1], [-1.8, -6.6, 1.5], [1.9, -6.5, 1.5], [0.1, -9.5, 2.7]
    ];
    const masses = spec.map(([x, y, R]) => {
        R *= 0.96 + r() * 0.08;
        const p = [(x - crownC[0]) / crownR[0], (y - crownC[1]) / crownR[1]];
        return { x, y, R, light: cl(0.5 + 0.6 * dot(p, LIGHT), 0, 1), depth: Math.hypot(p[0], p[1]) };
    }).sort((a, b) => b.depth - a.depth);

    masses.forEach((m, i) => {
        m.id = `m${i}`;
        m.ring = scallopRing(r, { cx: m.x, cy: m.y, R: m.R, sy: SY, size: 0.5 + m.R * 0.06, height: 0.27, irregular: 0.09 });
        m.poly = ringPoly(m.ring);
        // Leaf clusters: a jittered grid inside the mass, pulled toward the light so a shaded rim stays at the
        // lower-right. Each gets one of three flat tones from where it sits in the mass and in the crown.
        const shift = [LIGHT[0] * m.R * 0.14, LIGHT[1] * m.R * 0.14];
        const step = 0.95;
        m.subs = [];
        for (let gy = -m.R; gy <= m.R; gy += step * 0.87) {
            for (let gx = -m.R + (Math.round(gy / step) % 2 ? step / 2 : 0); gx <= m.R; gx += step) {
                const x = gx + (r() - 0.5) * 0.45, y = gy + (r() - 0.5) * 0.4;
                if (Math.hypot(x, y / SY) > m.R * 0.8) continue;
                const rel = [x / m.R, y / m.R];
                const v = 0.5 + 0.55 * dot(rel, LIGHT) + 0.95 * (m.light - 0.5) + (r() - 0.5) * 0.16;
                const tone = v > 0.64 ? "lit" : v > 0.3 ? "mid" : "shade";
                const R = 0.5 + r() * 0.3;
                const ring = scallopRing(r, { cx: m.x + shift[0] + x, cy: m.y + shift[1] + y * SY, R, sy: SY, size: 0.34, height: 0.3, irregular: 0.15 });
                m.subs.push({ ring, tone, x, y, R, poly: ringPoly(ring, 4) });
            }
        }
        // Back to front within the mass too: clusters near its lit face overlap the ones turning away.
        const face = [LIGHT[0] * m.R * 0.25, LIGHT[1] * m.R * 0.25];
        m.subs.sort((a, b) => Math.hypot(b.x - face[0], b.y - face[1]) - Math.hypot(a.x - face[0], a.y - face[1]));
        for (const s of m.subs) {
            const arc = shadedArc(s.ring, -0.15);
            s.mark = arc && r() < 0.85 ? taperStroke(arc, s.tone === "lit" ? 0.045 : 0.055) : "";
        }
        // Hatching: the shaded rim of the mass, outside every mid or lit cluster and outside a lit core.
        const q = [m.x + LIGHT[0] * m.R * 0.24, m.y + LIGHT[1] * m.R * 0.24];
        const core = ringPoly(scallopRing(r, { cx: q[0], cy: q[1], R: m.R * 0.78, sy: SY, size: 0.5 }));
        const bright = m.subs.filter(s => s.tone !== "shade").map(s => s.poly);
        m.hatch = m.light < 0.62 ? hatch(r, { inside: [m.poly], outside: [core, ...bright], angle: -0.95, spacing: 0.16, drop: 0.1 + m.light * 0.55 }) : [];
        const edge = ringPoly(scallopRing(r, { cx: m.x + LIGHT[0] * m.R * 0.1, cy: m.y + LIGHT[1] * m.R * 0.1, R: m.R * 0.92, sy: SY, size: 0.5 }));
        m.cross = m.light < 0.32 ? hatch(r, { inside: [m.poly], outside: [edge, ...bright], angle: 0.42, spacing: 0.18, drop: 0.25 }) : [];
        // Glints: a few light, upturned marks on the sunlit clusters.
        m.glints = [];
        for (const s of m.subs.filter(s => s.tone === "lit")) {
            if (r() < 0.45) continue;
            const p = [s.ring.cx + (r() - 0.6) * s.R * 0.8, s.ring.cy - r() * s.R * 0.4], k = 0.09 + r() * 0.05;
            m.glints.push(`M${P([p[0] - k, p[1] + k * 0.2])}Q${P([p[0], p[1] - k * 0.6])} ${P([p[0] + k, p[1] + k * 0.2])}`);
        }
    });
    const interior = scallopRing(r, { cx: 0.2, cy: -8.6, R: 4.0, sy: 0.8, size: 0.7 });
    // Far-zoom (LOD2) tones: one scalloped mid-tone and one light patch per mass, from their own random stream
    // so they never disturb the detailed layout above.
    const r2 = rng(991);
    for (const m of masses) {
        const at = (amt) => [m.x + LIGHT[0] * m.R * amt, m.y + LIGHT[1] * m.R * amt];
        m.farMid = ringD(scallopRing(r2, { cx: at(0.2)[0], cy: at(0.2)[1], R: m.R * 0.76, sy: SY, size: 0.7, height: 0.3, irregular: 0.12 }));
        m.farLit = m.light > 0.3 ? ringD(scallopRing(r2, { cx: at(0.45)[0], cy: at(0.45)[1], R: m.R * (0.25 + m.light * 0.25), sy: SY, size: 0.6, height: 0.3 })) : "";
    }

    // Trunk, limbs and root flare: ribbons along curves, widths in meters.
    const W = (w0, w1, flare = 0) => (t) => w0 + (w1 - w0) * t + flare * (1 - t) ** 5;
    // Painted in this order, so each piece covers the base of the ones it grows from: twigs start on their
    // limb's centerline, limbs and roots start inside the trunk, and the trunk is painted last.
    // The trunk ends exactly where the middle limb starts, at the same width and heading, so they join seamlessly.
    const trunk = { pts: bezier([0, 0.12], [-0.08, -1.1], [-0.06, -2.4], [0.0, -3.4], 16), w: W(1.05, 0.55, 0.95), main: true };
    const limbs = [
        { pts: bezier([-1.6, -4.86], [-2.0, -5.8], [-1.5, -6.6], [-1.8, -7.8], 8), w: W(0.26, 0.1) },
        { pts: bezier([1.8, -4.81], [2.5, -5.1], [3.5, -5.3], [4.3, -6.1], 8), w: W(0.24, 0.1) },
        { pts: bezier([-0.15, -3.0], [-0.55, -4.5], [-1.9, -4.5], [-2.9, -6.6], 12), w: W(0.62, 0.2), main: true },
        { pts: bezier([0.2, -3.1], [0.75, -4.4], [2.2, -4.3], [2.85, -6.9], 12), w: W(0.6, 0.2), main: true },
        { pts: bezier([0.0, -3.4], [0.35, -5.0], [-0.35, -6.3], [0.3, -8.4], 12), w: W(0.55, 0.18), main: true },
        { pts: bezier([-0.45, -0.25], [-0.75, -0.05], [-0.95, 0.12], [-1.2, 0.2], 8), w: W(0.5, 0.06), root: true },
        { pts: bezier([0.45, -0.25], [0.75, -0.06], [0.95, 0.1], [1.3, 0.17], 8), w: W(0.48, 0.06), root: true },
        { pts: bezier([0.05, 0.0], [0.12, 0.12], [0.2, 0.22], [0.3, 0.3], 6), w: W(0.4, 0.08), root: true },
        trunk
    ];
    for (const L of limbs) {
        L.ws = L.pts.map((_, i) => L.w(i / (L.pts.length - 1)));
        L.side = L.root ? [0, 1] : [1, 0.15];
        L.outline = polyD(band(L.pts, L.ws, -0.5, 0.5, L.side));
        L.shade = polyD(band(L.pts, L.ws, 0.1, 0.5, L.side));
        L.litBand = polyD(band(L.pts, L.ws, -0.44, -0.16, L.side));
    }
    // Bark furrows: broken, tapered strokes running along the wood, more of them on the shaded side.
    for (const L of limbs) {
        const furrows = L.furrows = [];
        if (!L.main) continue;
        const frs = L === trunk ? [-0.3, -0.1, 0.1, 0.27, 0.4] : [-0.12, 0.22];
        for (const fr of frs) {
            let i = Math.floor(r() * 3);
            while (i < L.pts.length - 2) {
                const i1 = Math.min(L.pts.length - 1, i + 2 + Math.floor(r() * 4));
                const ph = r() * 6;
                furrows.push(taperStroke(alongLine(L.pts, L.ws, fr, i, i1, L.side, (j) => Math.sin(j * 1.3 + ph) * 0.03), fr > 0 ? 0.065 : 0.045));
                i = i1 + 1 + Math.floor(r() * 2);
            }
        }
    }
    const trunkHatch = hatch(r, { inside: [band(trunk.pts, trunk.ws, 0.16, 0.5, trunk.side)], angle: -0.95, spacing: 0.12, drop: 0.15, minLen: 0.06 });

    // ---- Close-up detail, for the close.svg level only (seen from about 24 px per meter up to the closest
    // zoom). Its own random stream, so the LOD0 layout above never changes. Everything LOD0 has, plus:
    // individual lobed oak leaves on every cluster, an inked leaf fringe around the crown, finer bark, moss,
    // a knot and twigs in the crown's shade.
    const r3 = rng(7331);
    const leafIds = ["lfa", "lfb", "lfc"];
    const closeDefs = `<path id="lfa" d="${ink.leafD(r3, { lobes: 3, width: 0.3 })}"/>`
        + `<path id="lfb" d="${ink.leafD(r3, { lobes: 4, width: 0.26 })}"/>`
        + `<path id="lfc" d="${ink.leafD(r3, { lobes: 3, width: 0.36 })}"/>`
        + `<path id="lvn" d="M0 0L0.8 0"/>`;
    const pickLeaf = () => leafIds[Math.floor(r3() * leafIds.length)];
    // Each cluster's edge becomes leaves: rooted inside it and reaching past its outline, lighter where they
    // face the sun and darker where they turn away, each finely inked. A few darker leaves sit inside it.
    // Tones per cluster tone: [facing the light, side, turned away, inside].
    const leafTone = {
        lit: ["#b6c970", "#9ab35c", "#7f9c48", "#86a24c"],
        mid: ["#8aa84e", "#6a8a3f", "#52703a", "#55733b"],
        shade: ["#5d7d43", "#45633a", "#33502c", "#2d4426"]
    };
    for (const m of masses) for (const s of m.subs) {
        const groups = [[], [], [], []], veins = [];
        for (const p of ringPoly(s.ring, 2)) {
            if (r3() < 0.22) continue;
            const nrm = ink.norm([p[0] - s.ring.cx, (p[1] - s.ring.cy) / SY]);
            const facing = dot(nrm, LIGHT);
            const ang = Math.atan2(nrm[1], nrm[0]) + (r3() - 0.5) * 1.1, size = 0.22 + r3() * 0.1;
            const base = [p[0] - Math.cos(ang) * size * 0.6, p[1] - Math.sin(ang) * size * 0.6];
            groups[facing > 0.2 ? 0 : facing > -0.3 ? 1 : 2].push(ink.useAt(pickLeaf(), base[0], base[1], ang, size));
            if (facing > 0 && r3() < 0.4) veins.push(ink.useAt("lvn", base[0], base[1], ang, size));
        }
        for (let k = 0; k < 4; k++) {
            const a = r3() * Math.PI * 2, d = s.R * (0.1 + r3() * 0.5);
            const ang = 0.6 + (r3() - 0.5) * 2.4, size = 0.2 + r3() * 0.08; // hanging, turned toward the lower-right
            groups[3].push(ink.useAt(pickLeaf(), s.ring.cx + Math.cos(a) * d, s.ring.cy + Math.sin(a) * d, ang, size));
        }
        const tones = leafTone[s.tone];
        // inside leaves first, then the edge from the shaded side round to the lit side
        s.leafSvg = [3, 2, 1, 0].filter(g => groups[g].length).map(g => `<g fill="${tones[g]}">${groups[g].join("")}</g>`).join("");
        s.leafSvg = `<g stroke="${INK}" stroke-width="0.07" stroke-opacity="0.55">${s.leafSvg}</g>`
            + (veins.length ? `<g fill="none" stroke="${INK}" stroke-width="0.06" opacity="0.45">${veins.join("")}</g>` : "");
    }
    // Close-up hatching: finer and denser than LOD0's, since it is seen at up to 128 px per meter.
    for (const m of masses) {
        const q = [m.x + LIGHT[0] * m.R * 0.24, m.y + LIGHT[1] * m.R * 0.24];
        const core = ringPoly(scallopRing(r3, { cx: q[0], cy: q[1], R: m.R * 0.78, sy: SY, size: 0.5 }));
        m.hatchClose = m.light < 0.62 ? hatch(r3, { inside: [m.poly], outside: [core], angle: -0.95, spacing: 0.085, drop: 0.2 + m.light * 0.5, minLen: 0.08 }) : [];
    }
    // The crown's silhouette: leaves poking out past the outline, each inked, coloured by which way it faces.
    const fringe = { lit: [], mid: [], shade: [] };
    const blockers = masses.map(m => m.poly);
    masses.forEach((m, mi) => {
        for (const p of ringPoly(m.ring, 3)) {
            if (blockers.some((poly, j) => j !== mi && ink.inPoly(p, poly)) || r3() < 0.4) continue;
            const nrm = ink.norm([p[0] - m.x, (p[1] - m.y) / SY]);
            const facing = dot(nrm, LIGHT);
            const ang = Math.atan2(nrm[1], nrm[0]) + (r3() - 0.5) * 1.3, size = 0.22 + r3() * 0.1;
            const base = [p[0] - Math.cos(ang) * size * 0.45, p[1] - Math.sin(ang) * size * 0.45];
            fringe[facing > 0.25 ? "lit" : facing > -0.35 ? "mid" : "shade"].push(ink.useAt(pickLeaf(), base[0], base[1], ang, size));
        }
    });
    const fringeFill = { lit: "#a1b95d", mid: "#6a8a3f", shade: "#35512c" };
    // Each mass's own edge, leafy too: drawn right after the mass's wash, so they lap over the masses behind it
    // and the clusters painted next cover the ones inside.
    for (const m of masses) {
        const g = { lit: [], mid: [], shade: [] };
        for (const p of ringPoly(m.ring, 3)) {
            if (r3() < 0.3) continue;
            const nrm = ink.norm([p[0] - m.x, (p[1] - m.y) / SY]);
            const facing = dot(nrm, LIGHT);
            const ang = Math.atan2(nrm[1], nrm[0]) + (r3() - 0.5) * 1.2, size = 0.24 + r3() * 0.1;
            const base = [p[0] - Math.cos(ang) * size * 0.6, p[1] - Math.sin(ang) * size * 0.6];
            g[facing > 0.3 ? "lit" : facing > -0.25 ? "mid" : "shade"].push(ink.useAt(pickLeaf(), base[0], base[1], ang, size));
        }
        const fills = { lit: mix(pal.shade, pal.mid, 0.4 + m.light * 0.6), mid: mix(pal.deep, pal.shade, 0.5 + m.light), shade: mix(pal.deep, pal.shade, 0.25 + m.light * 0.6) };
        m.rimLeaves = `<g stroke="${INK}" stroke-width="0.07" stroke-opacity="0.6">`
            + Object.entries(g).filter(([, u]) => u.length).map(([t, u]) => `<g fill="${fills[t]}">${u.join("")}</g>`).join("") + "</g>";
    }
    // Finer bark: hairline furrows between the main ones, short cracks across them, a knot, and moss low on
    // the shaded side. Twigs reach from the limbs into the crown's shade.
    const fine = [], cracks = [], moss = [];
    for (const L of limbs.filter(l => l.main)) {
        const frs = L === trunk ? [-0.4, -0.2, 0.0, 0.18, 0.34, 0.46] : [-0.32, 0.05, 0.38];
        for (const fr of frs) {
            let i = Math.floor(r3() * 3);
            while (i < L.pts.length - 2) {
                const i1 = Math.min(L.pts.length - 1, i + 1 + Math.floor(r3() * 3));
                const ph = r3() * 6;
                fine.push(taperStroke(alongLine(L.pts, L.ws, fr, i, i1, L.side, (j) => Math.sin(j * 1.7 + ph) * 0.025), fr > 0.1 ? 0.035 : 0.025));
                i = i1 + 1 + Math.floor(r3() * 3);
            }
        }
    }
    const tn = ink.normals(trunk.pts, trunk.side);
    for (let k = 0; k < 34; k++) {
        const i = 1 + Math.floor(r3() * (trunk.pts.length - 3)), fr = -0.35 + r3() * 0.8;
        const c0 = [trunk.pts[i][0] + tn[i][0] * trunk.ws[i] * fr, trunk.pts[i][1] + tn[i][1] * trunk.ws[i] * fr];
        const len = 0.06 + r3() * 0.1, tilt = (r3() - 0.5) * 0.5;
        const dx = tn[i][0] * len + tilt * 0.05, dy = tn[i][1] * len + 0.02;
        cracks.push(taperStroke([[c0[0] - dx / 2, c0[1] - dy / 2], [c0[0], c0[1] + 0.012], [c0[0] + dx / 2, c0[1] + dy / 2]], 0.03));
    }
    // Moss: small, muted, low on the shaded side where the trunk flares into its roots.
    for (let k = 0; k < 11; k++) {
        const i = Math.floor(r3() * 3), fr = 0.18 + r3() * 0.3;
        const p = [trunk.pts[i][0] + tn[i][0] * trunk.ws[i] * fr, trunk.pts[i][1] + tn[i][1] * trunk.ws[i] * fr];
        moss.push(ringD(scallopRing(r3, { cx: p[0], cy: p[1], R: 0.04 + r3() * 0.05, sy: 0.6, size: 0.05, height: 0.35 })));
    }
    const knotAt = alongLine(trunk.pts, trunk.ws, -0.12, 7, 7, trunk.side)[0];

    const useAll = `<use href="#ci"/>` + masses.map(m => `<use href="#${m.id}"/>`).join("");
    const defs = `<path id="ci" d="${ringD(interior)}"/>\n`
        + masses.map(m => `<path id="${m.id}" d="${ringD(m.ring)}"/><clipPath id="k${m.id}"><use href="#${m.id}"/></clipPath>`).join("\n")
        + `\n<clipPath id="crown">${useAll}</clipPath>`;
    const toneFill = { shade: pal.shade, mid: pal.mid, lit: pal.lit };

    // level 0..2 = LOD0..LOD2; close = the close-up level (LOD0 plus the close-up detail above).
    function lod(level, close = false) {
        const lw = [0.055, 0.13, 0.3][level];                         // ink width on the lit side
        const sh = [[0.07, 0.09], [0.15, 0.18], [0.26, 0.32]][level]; // extra ink on the shaded side
        let s = "";
        // 1. Crown outline: every mass stroked under everything, so only the outer edge of the union shows.
        s += `<g fill="none" stroke="${INK}" stroke-width="${f(lw * 2)}">${useAll}</g>\n`;
        if (close) {
            // Fringe leaves sit over the outline; the masses painted later cover their inner halves.
            s += `<g stroke="${INK}" stroke-width="0.09">`
                + Object.entries(fringe).map(([t, uses]) => `<g fill="${fringeFill[t]}">${uses.join("")}</g>`).join("") + "</g>\n";
        }
        // 2. The dark inside of the crown, seen through the gap.
        s += `<use href="#ci" fill="${pal.deep}"/>\n`;
        // 3. Trunk and limbs: ink under all fills so they join without seams.
        s += `<g fill="${INK}" stroke="${INK}" stroke-width="${f(lw * 2)}">`
            + limbs.map(L => `<path d="${L.outline}"/><path transform="${tr([sh[0] * 0.8, sh[1] * 0.3])}" d="${L.outline}"/>`).join("") + "</g>\n";
        for (const L of limbs) {
            s += `<path d="${L.outline}" fill="${pal.barkMid}"/><path d="${L.shade}" fill="${pal.barkShade}"/>`;
            if (level < 2) s += `<path d="${L.litBand}" fill="${pal.barkLit}"/>`;
            if (level === 0 && L.furrows.length) s += `<path d="${L.furrows.join("")}" fill="${INK}" opacity="0.85"/>`;
            s += "\n";
        }
        if (level === 0) s += `<path d="${segsD(trunkHatch)}" fill="none" stroke="${INK}" stroke-width="0.03" opacity="0.7"/>\n`;
        if (close) {
            s += `<path d="${fine.join("")}" fill="${INK}" opacity="0.55"/><path d="${cracks.join("")}" fill="${INK}" opacity="0.6"/>\n`;
            s += `<ellipse cx="${f(knotAt[0])}" cy="${f(knotAt[1])}" rx=".07" ry=".11" fill="${pal.barkShade}" stroke="${INK}" stroke-width=".03"/>`
                + `<ellipse cx="${f(knotAt[0] + 0.01)}" cy="${f(knotAt[1] + 0.015)}" rx=".03" ry=".05" fill="${INK}"/>\n`;
            const mossD = moss.join("");
            s += `<path d="${mossD}" fill="#45522a" stroke="${INK}" stroke-width=".012" stroke-opacity=".5"/>`
                + `<path d="${mossD}" fill="#5f6d36" transform="translate(-.012 -.018)"/>\n`;
        }
        // 4. The crown's shade over the limbs inside it.
        s += `<use href="#ci" fill="${pal.deep}" opacity="0.6"/>\n`;
        // 5. Leaf masses, back to front: shadow cast on what's behind (clipped on a wrapper, since a clip on a
        //    translated element moves with it), ink edge heavier toward the lower-right, then the washes.
        for (const m of masses) {
            if (level < 2) s += `<g clip-path="url(#crown)"><use href="#${m.id}" transform="${tr([0.26, 0.36])}" fill="${pal.castWash}" opacity="0.45"/></g>`;
            s += `<use href="#${m.id}" transform="${tr(sh)}" fill="${INK}"/>`;
            s += `<use href="#${m.id}" fill="${mix(pal.deep, pal.shade, 0.4 + m.light)}"/>`;
            if (close) s += m.rimLeaves;
            if (level < 2) {
                // Clusters in painter order, tone by tone would lose the overlaps, so each is its own shape.
                s += `<g clip-path="url(#k${m.id})">`;
                let run = null, d = "";
                const flush = () => { if (run) s += `<path d="${d}" fill="${toneFill[run]}"/>`; d = ""; };
                for (const sub of m.subs) {
                    if (close) {
                        s += `<path d="${ringD(sub.ring)}" fill="${toneFill[sub.tone]}"/>${sub.leafSvg}`;
                        if (sub.mark) s += `<path d="${sub.mark}" fill="${INK}" opacity="0.85"/>`;
                        continue;
                    }
                    if (sub.tone !== run) { flush(); run = sub.tone; }
                    d += ringD(sub.ring);
                    if (level === 0 && sub.mark) { flush(); s += `<path d="${sub.mark}" fill="${INK}" opacity="0.85"/>`; run = null; }
                }
                flush();
                s += "</g>";
            } else {
                s += `<g clip-path="url(#k${m.id})"><path d="${m.farMid}" fill="${pal.mid}"/>`
                    + (m.farLit ? `<path d="${m.farLit}" fill="${pal.lit}"/>` : "") + "</g>";
            }
            if (close) {
                if (m.hatchClose.length) s += `<path d="${segsD(m.hatchClose)}" fill="none" stroke="${INK}" stroke-width="0.02" opacity="0.6"/>`;
                if (m.cross.length) s += `<path d="${segsD(m.cross)}" fill="none" stroke="${INK}" stroke-width="0.018" opacity="0.5"/>`;
            } else if (level === 0) {
                if (m.hatch.length) s += `<path d="${segsD(m.hatch)}" fill="none" stroke="${INK}" stroke-width="0.032" opacity="0.7"/>`;
                if (m.cross.length) s += `<path d="${segsD(m.cross)}" fill="none" stroke="${INK}" stroke-width="0.028" opacity="0.6"/>`;
                if (m.glints.length) s += `<path d="${m.glints.join("")}" fill="none" stroke="${pal.glint}" stroke-width="0.05"/>`;
            }
            s += "\n";
        }
        return close ? doc(cClose, s, defs + "\n" + closeDefs) : doc(c, s, defs);
    }
    // The close-up level: the same frame rasterized at 2.5x (120 px per meter), so it stays sharp at the
    // closest zoom (64 px/m) on a 2x screen. Used for objects of 360 px and up.
    const CLOSE_SCALE = 2.5;
    const cClose = { upm: c.upm * CLOSE_SCALE, w: c.w * CLOSE_SCALE, h: c.h * CLOSE_SCALE, ax: c.ax * CLOSE_SCALE, ay: c.ay * CLOSE_SCALE };

    // Cast shadow: each leaf mass projected by the shared sun (0.5 h right, 0.25 h down), plus the trunk's band,
    // as one union per layer, built up in many faint growing layers for a soft edge without banding.
    function shadow() {
        const blobs = masses.map(m => ({ x: m.x - 0.5 * m.y, y: -0.25 * m.y, rx: m.R * 0.92, ry: m.R * 0.5 }));
        // The trunk's shadow: a chain of small ellipses from its base to where the crown's shadow begins.
        for (let h = 0.3; h <= 5.4; h += 0.45) blobs.push({ x: 0.5 * h, y: 0.25 * h, rx: 0.55, ry: 0.4 });
        const layers = 20;
        let s = "";
        for (let i = 0; i < layers; i++) {
            const g = -0.45 + (i / (layers - 1)) * 1.0;
            const d = blobs.map(e => ellipseD(e.x, e.y, Math.max(0.08, e.rx + g * (e.rx < 1 ? 0.5 : 1)), Math.max(0.06, e.ry + g * (e.rx < 1 ? 0.35 : 0.6)))).join("");
            s += `<path d="${d}" fill="#000" fill-opacity="0.085"/>\n`;
        }
        s += `<ellipse cx="0.25" cy="0.1" rx="1.6" ry="0.55" fill="url(#ag)"/>\n`;
        const defs2 = `<radialGradient id="ag"><stop offset="0" stop-color="#000" stop-opacity="0.9"/><stop offset="1" stop-color="#000" stop-opacity="0"/></radialGradient>`;
        return doc(c, s, defs2);
    }

    write(dir, { "close.svg": lod(0, true), "lod0.svg": lod(0), "lod1.svg": lod(1), "lod2.svg": lod(2), "shadow.svg": shadow() });
    writeJson(dir, {
        displayName: "Oak",
        description: "Broad, spreading deciduous oak in ink and wash: 15 m tall with a 12 m crown on a short, thick trunk.",
        size: { width: 12, depth: 12, height: 15 },
        image: { width: c.w, height: c.h, unitsPerMeter: c.upm, anchor: [c.ax, c.ay] },
        lods: [{ file: "close.svg", minScreenPx: 360, scale: CLOSE_SCALE },
            { file: "lod0.svg", minScreenPx: 96 }, { file: "lod1.svg", minScreenPx: 24 }, { file: "lod2.svg", minScreenPx: 0 }],
        shadow: "shadow.svg",
        generator: null
    });
}

// ---------------------------------------------------------------- COTTAGE, INK AND WASH (style trial)
// The approved cottage's design (8 x 6 m hipped thatch, plastered walls, stone chimney; same canvas and anchor)
// redrawn in the ink-and-wash style of art/ink.mjs, with a close-up level for the closest zoom.
function cottageInk(dir) {
    const { INK, LIGHT, f, P, polyD, mix, dot, scallopRing, ringD, hatch, segsD, bezier, taperStroke, norm, inPoly } = ink;
    const c = { upm: 64, w: 736, h: 736, ax: 304, ay: 632 }; // v1's canvas plus 0.6 m on top for the chimney pot
    const CLOSE_SCALE = 2; // 128 px per meter: sharp at the closest zoom on a 2x screen
    const cClose = { upm: c.upm * CLOSE_SCALE, w: c.w * CLOSE_SCALE, h: c.h * CLOSE_SCALE, ax: c.ax * CLOSE_SCALE, ay: c.ay * CLOSE_SCALE };
    const r = rng(5213);   // LOD0..LOD2
    const r3 = rng(9127);  // close-up extras only
    const W3 = (X, Y, Z) => [X, -Z - 0.5 * Y]; // world (east, north, up) to screen
    const tr = (v) => `translate(${f(v[0])} ${f(v[1])})`;

    const pal = {
        plasterLit: "#ebe2ca", plaster: "#d9ccac", plasterShade: "#b1a283", plasterDeep: "#8f8165",
        stoneLit: "#bdb7a8", stone: "#9b9586", stoneShade: "#757062", mortar: "#5f5a50",
        thatchLit: "#d6b471", thatch: "#b8914f", thatchShade: "#86663a", thatchDeep: "#5a4423",
        woodLit: "#93693f", wood: "#6f4e30", woodShade: "#4a3320", iron: "#2d2925",
        glass: "#2c3742", glassLit: "#7d93a6", shutterLit: "#83a07b", shutter: "#5f7b59", shutterShade: "#435a40",
        pot: "#a8573a", potShade: "#7a3d28", flue: "#231d18",
        leaf: "#4f6e35", leafLit: "#6d8f46", flowers: ["#c8553d", "#e0a23c", "#d4789a", "#f0e2c0"]
    };

    // ---- Geometry (as v1)
    const eaveZ = 2.9, ridgeZ = 6.3, ov = 0.5, LIP = 0.38;
    const FL = W3(-4 - ov, -ov, eaveZ), FR = W3(4 + ov, -ov, eaveZ);
    const BL = W3(-4 - ov, 6 + ov, eaveZ), BR = W3(4 + ov, 6 + ov, eaveZ);
    const RL = W3(-1.8, 3, ridgeZ), RR = W3(1.8, 3, ridgeZ);
    const sideL = `C${P([BL[0] - 0.12, FL[1] - 1.6])} ${P([BL[0] + 0.25, BL[1] - 1.0])} ${P(RL)}`;
    const sideR = `C${P([BR[0] - 0.25, BR[1] - 1.0])} ${P([BR[0] + 0.12, FR[1] - 1.6])} ${P(FR)}`;
    const front = polyD([FL, FR, RR, RL]);
    const hipL = `M${P(FL)}${sideL}Z`, hipR = `M${P(RR)}${sideR}Z`;
    const lipCurve = `Q${P([4.66, FR[1] + LIP * 0.6])} ${P([4.35, FR[1] + LIP])}L${P([-4.35, FL[1] + LIP])}Q${P([-4.66, FL[1] + LIP * 0.6])} ${P(FL)}`;
    const lip = `M${P(FL)}L${P(FR)}${lipCurve}Z`;
    const roofOutline = `M${P(FL)}${sideL}L${P(RR)}${sideR}${lipCurve}Z`;
    const wallTop = FL[1] + LIP;
    const zAt = (Y) => eaveZ + (Y + ov) / (3 + ov) * (ridgeZ - eaveZ);
    const chX = [1.3, 2.1], chY = 2.6, chTopZ = 7.4;
    const chBase = W3(0, chY, zAt(chY))[1] + 0.12, chTop = W3(0, chY, chTopZ)[1], chBack = W3(0, 3.4, chTopZ)[1];
    const xOnEdge = (a, b, y) => a[0] + (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]);
    const slopeOf = (p) => p[0] < xOnEdge(FL, RL, p[1]) ? "L" : p[0] > xOnEdge(FR, RR, p[1]) ? "R" : "F";
    // Which way straw falls at a point on the roof: straight down the front slope, fanning from the ridge ends on the hips.
    const fallDir = (p) => { const s = slopeOf(p); return s === "F" ? [0, 1] : norm([p[0] - (s === "L" ? RL : RR)[0], p[1] - (s === "L" ? RL : RR)[1]]); };
    // Polygons for hit tests (the hips' rounded shoulders sampled).
    const hipLPoly = [FL, ...bezier(FL, [BL[0] - 0.12, FL[1] - 1.6], [BL[0] + 0.25, BL[1] - 1.0], RL, 12)];
    const hipRPoly = [RR, ...bezier(RR, [BR[0] - 0.25, BR[1] - 1.0], [BR[0] + 0.12, FR[1] - 1.6], FR, 12)];
    const frontPoly = [FL, FR, RR, RL];
    const onRoof = (p) => inPoly(p, frontPoly) || inPoly(p, hipLPoly) || inPoly(p, hipRPoly);
    const nearChimney = (p) => p[0] > chX[0] - 0.25 && p[0] < chX[1] + 0.25 && p[1] < chBase + 0.15;

    // ---- Thatch courses: true horizontal lines (constant height) that wrap from hip to hip.
    const courseZ = [3.5, 4.15, 4.8, 5.45, 6.0];
    // On the hips the line bows outward like the roof's rounded shoulders, so it is sampled as a polyline.
    const courseLine = (Z) => {
        const s = (Z - eaveZ) / (ridgeZ - eaveZ);
        const lerp3 = (a, b) => a.map((v, i) => v + (b[i] - v) * s);
        const fl = [-4.5, -0.5, eaveZ], fr = [4.5, -0.5, eaveZ], bl = [-4.5, 6.5, eaveZ], br = [4.5, 6.5, eaveZ];
        const rl = [-1.8, 3, ridgeZ], rr = [1.8, 3, ridgeZ];
        const hip = (a, b, out) => Array.from({ length: 9 }, (_, i) => {
            const t = i / 8, p = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], bow = 4 * t * (1 - t) * 0.35 * (1 - s);
            return [p[0] + out * bow, p[1] - bow * 0.6];
        });
        const pBL = W3(...lerp3(bl, rl)), pFL = W3(...lerp3(fl, rl)), pFR = W3(...lerp3(fr, rr)), pBR = W3(...lerp3(br, rr));
        return [...hip(pBL, pFL, -1), ...hip(pFR, pBR, 1)];
    };
    // A course's lower edge: small scallops hanging down the slope (the way the straw falls), with a few gaps.
    function scallopEdge(rr, pts, size, depth, gap = 0.12) {
        let d = "";
        let pen = false;
        for (let k = 0; k + 1 < pts.length; k++) {
            const a = pts[k], b = pts[k + 1], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
            const n = Math.max(1, Math.round(L / size));
            for (let i = 0; i < n; i++) {
                const t0 = i / n, t1 = (i + 1) / n;
                const p0 = [a[0] + (b[0] - a[0]) * t0, a[1] + (b[1] - a[1]) * t0], p1 = [a[0] + (b[0] - a[0]) * t1, a[1] + (b[1] - a[1]) * t1];
                if (rr() < gap) { pen = false; continue; }
                if (!pen) { d += `M${P(p0)}`; pen = true; }
                const m = [(p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2], fd = fallDir(m), dd = depth * (0.7 + rr() * 0.6);
                d += `Q${P([m[0] + fd[0] * dd * 2, m[1] + fd[1] * dd * 2])} ${P(p1)}`;
            }
        }
        return d;
    }
    const courses = courseZ.map(Z => {
        const line = courseLine(Z);
        // the shadow under each course's overhanging edge: a strip just down-slope of the line
        const strip = polyD([...line, ...line.slice().reverse().map(p => { const fd = fallDir(p); return [p[0] + fd[0] * 0.17, p[1] + fd[1] * 0.17]; })]);
        return { line, strip, edge: scallopEdge(r, line, 0.34, 0.045), edgeFar: scallopEdge(r, line, 0.6, 0.06, 0) };
    });
    // Straw: combed reed, one thin tapered strand after another along every course, each running up the
    // slope from just above the course edge. Mostly dark strokes per slope, some pale ones catching the light.
    function straw(rr, spacing, width) {
        const out = { L: [], F: [], R: [], lit: [] };
        const Zs = [eaveZ, ...courseZ, ridgeZ];
        const at = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
        const shape = (q) => Math.sin(Math.PI * Math.min(1, 0.08 + q * 1.0)) ** 0.4;
        for (let k = 0; k + 1 < Zs.length; k++) {
            const lo = courseLine(Zs[k]), hi = courseLine(Zs[k + 1]);
            for (let i = 0; i + 1 < lo.length; i++) {
                const n = Math.max(1, Math.round(Math.hypot(lo[i + 1][0] - lo[i][0], lo[i + 1][1] - lo[i][1]) / spacing));
                for (let j = 0; j < n; j++) {
                    const t = (j + 0.2 + rr() * 0.6) / n;
                    const base = at(lo[i], lo[i + 1], t), top = at(hi[i], hi[i + 1], t);
                    const h = Math.hypot(top[0] - base[0], top[1] - base[1]);
                    if (h < 0.08) continue;
                    const dir = [(top[0] - base[0]) / h, (top[1] - base[1]) / h], side = [-dir[1], dir[0]];
                    const lift = 0.02 + rr() * 0.05;
                    const end = [base[0] + dir[0] * lift, base[1] + dir[1] * lift];
                    let len = h * (0.35 + rr() * 0.7);
                    let start = [end[0] + dir[0] * len, end[1] + dir[1] * len];
                    if (!onRoof(end) || nearChimney(end)) continue;
                    if (!onRoof(start) || nearChimney(start)) { len *= 0.5; start = [end[0] + dir[0] * len, end[1] + dir[1] * len]; if (!onRoof(start) || nearChimney(start)) continue; }
                    const bend = (rr() - 0.5) * 0.05;
                    const mid = [(start[0] + end[0]) / 2 + side[0] * bend, (start[1] + end[1]) / 2 + side[1] * bend];
                    const slope = slopeOf(end);
                    const d = taperStroke([start, mid, end], width * (0.8 + rr() * 0.5), shape);
                    if (rr() < (slope === "R" ? 0.05 : 0.2)) out.lit.push(d); else out[slope].push(d);
                }
            }
        }
        return out;
    }
    const strawLod0 = straw(r, 0.13, 0.03);
    // Cut straw ends along the bottom of the eave roll.
    const lipTicks = [];
    for (let x = -4.3; x < 4.3; x += 0.06 + r() * 0.05) {
        const y = FL[1] + LIP - 0.02, len = 0.07 + r() * 0.12;
        lipTicks.push([[x, y - len], [x + (r() - 0.5) * 0.02, y]]);
    }
    // The right hip and the underside of the roll are in shade: hatching.
    const hatchR = hatch(r, { inside: [hipRPoly], angle: -0.95, spacing: 0.15, drop: 0.2 });
    // Ridge cap.
    const capY0 = RL[1] - 0.22, capY1 = RL[1] + 0.4;
    const capBottom = (() => {
        let d = "";
        const n = 12, x0 = RR[0] + 0.6, x1 = RL[0] - 0.6;
        for (let i = 0; i < n; i++) {
            const a = x0 + (x1 - x0) * i / n, b = x0 + (x1 - x0) * (i + 1) / n;
            d += `Q${P([(a + b) / 2, capY1 + 0.24])} ${P([b, capY1])}`;
        }
        return d;
    })();
    const cap = `M${P([RL[0] - 0.45, capY0 + 0.05])}L${P([RR[0] + 0.45, capY0 + 0.05])}L${P([RR[0] + 0.6, capY1 - 0.05])}${capBottom}Z`;
    let spars = `M${P([RL[0] - 0.45, capY0 + 0.2])}H${f(RR[0] + 0.45)}M${P([RL[0] - 0.5, capY0 + 0.42])}H${f(RR[0] + 0.5)}`;
    for (let x = RL[0] - 0.35, k = 0; x < RR[0] + 0.3; x += 0.24, k++) spars += `M${P([x, capY0 + 0.22])}L${P([x + 0.24, capY0 + 0.42])}M${P([x + 0.24, capY0 + 0.22])}L${P([x, capY0 + 0.42])}`;

    // ---- Walls
    const wallRect = `M-4 ${f(wallTop - 0.05)}H4V0H-4Z`;
    // the eave roll's shadow on the wall: falls a little to the right, with a scalloped lower edge
    const eaveShadow = (() => {
        let d = `M-4 ${f(wallTop - 0.05)}H4V${f(wallTop + 0.32)}`;
        for (let x = 4; x > -4;) { const w = 0.28 + r() * 0.2; d += `Q${P([x - w / 2, wallTop + 0.5 + r() * 0.08])} ${P([Math.max(-4, x - w), wallTop + 0.34 + r() * 0.04])}`; x -= w; }
        return d + "Z";
    })();
    const eaveHatch = hatch(r, { inside: [[[-4, wallTop], [4, wallTop], [4, wallTop + 0.36], [-4, wallTop + 0.36]]], angle: -0.95, spacing: 0.09, drop: 0.25, minLen: 0.05 });
    // quoins: alternating long and short stones up both corners
    const quoins = [];
    for (let y = -0.42, i = 0; y > wallTop + 0.08; y -= 0.34, i++) {
        const top = Math.max(y - 0.32, wallTop + 0.02), wide = i % 2 === 0 ? 0.52 : 0.32;
        quoins.push(polyD([[-4, y], [-4 + wide, y - 0.01], [-4 + wide - 0.01, top], [-4, top]]));
        quoins.push(polyD([[4, y], [4 - wide, y - 0.01], [4 - wide + 0.01, top], [4, top]]));
    }
    // plinth: two courses of rounded stones
    function stones(rr, x0, x1, y0, y1, rows) {
        const out = [];
        const rowH = (y1 - y0) / rows;
        for (let row = 0; row < rows; row++) {
            const yb = y1 - row * rowH, yt = yb - rowH;
            for (let x = x0 - (row % 2 ? 0.2 : 0); x < x1;) {
                const w = 0.32 + rr() * 0.32, xa = Math.max(x0, x + 0.025), xb = Math.min(x1, x + w - 0.025);
                if (xb - xa > 0.08) {
                    const j = () => (rr() - 0.5) * 0.02, rad = 0.05;
                    out.push({
                        d: `M${P([xa + rad, yt + 0.025 + j()])}H${f(xb - rad)}Q${P([xb, yt + 0.025])} ${P([xb + j(), yt + 0.025 + rad])}V${f(yb - 0.025 - rad)}`
                            + `Q${P([xb, yb - 0.025])} ${P([xb - rad, yb - 0.025 + j()])}H${f(xa + rad)}Q${P([xa, yb - 0.025])} ${P([xa + j(), yb - 0.025 - rad])}V${f(yt + 0.025 + rad)}Q${P([xa, yt + 0.025])} ${P([xa + rad, yt + 0.025])}Z`,
                        tone: rr(), box: [xa, yt, xb, yb]
                    });
                }
                x += w;
            }
        }
        return out;
    }
    const plinth = stones(r, -4, 4, -0.44, 0, 2);
    // fallen plaster showing the stone beneath, and a few hairline cracks
    const patches = [[3.05, -0.98, 0.28], [-1.55, -1.92, 0.22]].map(([x, y, R]) => {
        const ring = scallopRing(r, { cx: x, cy: y, R, sy: 0.6, size: 0.2, height: 0.16, irregular: 0.35 });
        const inner = stones(r, x - R * 1.1, x + R * 1.1, y - R * 0.75, y + R * 0.75, 3);
        return { ring, inner };
    });
    // Watercolour stains on the plaster: big, faint, soft-edged (own stream, so the rest stays put).
    const r4 = rng(6203);
    const stains = [[-3.0, -1.0, 0.7], [-1.6, -0.75, 0.5], [2.2, -1.75, 0.6], [3.3, -0.75, 0.55], [0.9, -0.8, 0.45]]
        .map(([x, y, R]) => ringD(scallopRing(r4, { cx: x, cy: y, R, sy: 0.55, size: 0.3, height: 0.2, irregular: 0.4 })));
    const cracks = [[[-2.2, -1.75], [-2.32, -1.95], [-2.28, -2.1]], [[2.4, -0.85], [2.55, -0.62], [2.5, -0.45], [2.62, -0.3]], [[-3.1, -0.85], [-3.25, -0.65]]]
        .map(pts => taperStroke(pts, 0.025));

    // Door: arched planks in a stone surround, recessed (shadow along its top and left).
    const dx0 = -0.95, dx1 = 0.05, dTop = -1.85;
    const arch = (x0, x1, top, bottom) => `M${f(x0)} ${f(bottom)}V${f(top + 0.3)}Q${f(x0)} ${f(top)} ${f((x0 + x1) / 2)} ${f(top)}Q${f(x1)} ${f(top)} ${f(x1)} ${f(top + 0.3)}V${f(bottom)}Z`;
    const door = arch(dx0, dx1, dTop, 0), surround = arch(dx0 - 0.13, dx1 + 0.13, dTop - 0.13, 0);
    const doorShade = `M${f(dx0)} 0V${f(dTop + 0.3)}Q${f(dx0)} ${f(dTop)} ${f((dx0 + dx1) / 2)} ${f(dTop)}Q${f(dx1)} ${f(dTop)} ${f(dx1)} ${f(dTop + 0.3)}V${f(dTop + 0.42)}`
        + `Q${f(dx1 - 0.05)} ${f(dTop + 0.14)} ${f((dx0 + dx1) / 2)} ${f(dTop + 0.14)}Q${f(dx0 + 0.13)} ${f(dTop + 0.14)} ${f(dx0 + 0.13)} ${f(dTop + 0.4)}V0Z`;
    const voussoirs = [];
    for (let i = 0; i <= 8; i++) {
        const a = Math.PI * (1 - i / 8), cx = (dx0 + dx1) / 2, cy = dTop + 0.3;
        const rx0 = (dx1 - dx0) / 2, rx1 = rx0 + 0.13;
        const ry0 = 0.3, ry1 = 0.43;
        voussoirs.push(`M${P([cx + Math.cos(a) * rx0, cy - Math.sin(a) * ry0])}L${P([cx + Math.cos(a) * rx1, cy - Math.sin(a) * ry1])}`);
    }
    // Windows.
    const windows = [-3.05, 1.55].map(wx => ({ wx, ww: 0.85, y0: -1.75, y1: -0.85 }));

    // Chimney stones.
    const chimStones = stones(r, chX[0], chX[1], chTop, chBase, Math.round((chBase - chTop) / 0.27));

    // ---- Close-up extras (own random stream): far more straw, moss on the shaded thatch, plaster grain,
    // wood grain and nails, leaded panes, flower petals.
    const strawClose = straw(r3, 0.045, 0.018);
    const moss = [];
    // moss grows where the thatch stays damp: mostly the shaded east hip and the lowest course
    for (let k = 0, tries = 0; k < 11 && tries < 2000; tries++) {
        const p = [-4.3 + r3() * 8.6, RL[1] + r3() * (FL[1] - RL[1])];
        if (!onRoof(p) || nearChimney(p)) continue;
        const want = slopeOf(p) === "R" ? 0.6 : p[1] > FL[1] - 1.0 ? 0.1 : 0.02;
        if (r3() > want) continue;
        moss.push(ringD(scallopRing(r3, { cx: p[0], cy: p[1], R: 0.07 + r3() * 0.1, sy: 0.55, size: 0.06, height: 0.35 })));
        k++;
    }
    const grain = [];
    for (let k = 0; k < 70; k++) {
        const p = [-3.9 + r3() * 7.8, wallTop + 0.4 + r3() * (-0.5 - wallTop - 0.4)];
        if (windows.some(w => p[0] > w.wx - 0.45 && p[0] < w.wx + w.ww + 0.45 && p[1] > w.y0 - 0.1 && p[1] < w.y1 + 0.45)) continue;
        if (p[0] > dx0 - 0.2 && p[0] < dx1 + 0.2) continue;
        const a = r3() * Math.PI, l = 0.02 + r3() * 0.05;
        grain.push(`M${P([p[0] - Math.cos(a) * l, p[1] - Math.sin(a) * l])}L${P([p[0] + Math.cos(a) * l, p[1] + Math.sin(a) * l])}`);
    }
    const woodGrain = [];
    for (const x of [-0.83, -0.58, -0.33, -0.08]) {
        for (let k = 0; k < 2; k++) {
            const xs = x + (r3() - 0.5) * 0.12, y0 = -0.08 - r3() * 0.4, y1 = y0 - 0.5 - r3() * 0.6, ph = r3() * 6;
            const pts = Array.from({ length: 7 }, (_, i) => [xs + Math.sin(i * 1.1 + ph) * 0.012, y0 + (y1 - y0) * i / 6]);
            woodGrain.push(taperStroke(pts, 0.012));
        }
    }
    const nails = [];
    for (const y of [-0.5, -1.4]) for (const x of [-0.85, -0.6, -0.35, -0.1]) nails.push(`<circle cx="${f(x)}" cy="${f(y)}" r=".018"/>`);

    // ---- Drawing
    function lod(level, close = false) {
        const lw = [0.035, 0.09, 0.2][level];
        const sh = [[0.05, 0.06], [0.1, 0.12], [0.18, 0.2]][level];
        const detail = level === 0;
        let s = "";

        // 1. Walls. Ink (thin, heavier toward the lower-right) under the plaster wash.
        s += `<path d="${wallRect}" fill="${INK}" stroke="${INK}" stroke-width="${f(lw * 2)}"/><path d="${wallRect}" transform="${tr(sh)}" fill="${INK}"/>`;
        s += `<path d="${wallRect}" fill="${pal.plaster}"/>`;
        if (level < 2) {
            // watercolour variation: lighter toward the sun, a little damp toward the ground
            s += `<path d="M-4 ${f(wallTop)}H1.2Q-0.6 -1.2 -4 -0.9Z" fill="${pal.plasterLit}" opacity="0.7"/>`;
            s += `<path d="M-4 -0.42Q-2 -0.75 0 -0.5Q2.2 -0.3 4 -0.68V-0.42Z" fill="${pal.plasterShade}" opacity="0.45"/>`;
        }
        s += "\n";
        // fallen plaster patches
        if (level < 2) s += `<path d="${stains.join("")}" fill="${pal.plasterShade}" opacity="${level === 0 ? 0.16 : 0.2}"/>`;
        // the stone wall showing through; the plaster's broken edge throws a shadow into the hole
        if (level === 1) for (const p of patches) s += `<path d="${ringD(p.ring)}" fill="${pal.plasterShade}" opacity=".7"/>`;
        if (detail) patches.forEach((p, i) => {
            const d = ringD(p.ring);
            s += `<clipPath id="pc${i}"><path d="${d}"/></clipPath><g clip-path="url(#pc${i})"><path d="${d}" fill="${pal.mortar}"/>`;
            s += p.inner.map(st => `<path d="${st.d}" fill="${mix(pal.stoneShade, pal.stone, st.tone)}" stroke="${INK}" stroke-width=".012" stroke-opacity=".6"/>`).join("");
            s += `<path d="${d}" transform="translate(.05 .06)" fill="none" stroke="#2e261d" stroke-width=".11" opacity=".7"/>`;
            s += `<path d="${d}" transform="translate(-.03 -.035)" fill="none" stroke="${pal.plasterLit}" stroke-width=".05"/></g>`;
            s += `<path d="${d}" fill="none" stroke="${pal.plasterDeep}" stroke-width=".016"/>`;
        });
        if (detail) s += `<path d="${cracks.join("")}" fill="${INK}" opacity="0.7"/>\n`;
        if (close) s += `<path d="${grain.join("")}" fill="none" stroke="${pal.plasterDeep}" stroke-width=".012" opacity=".55"/>\n`;
        // quoins
        if (level < 2) {
            s += `<g fill="${pal.stone}" stroke="${INK}" stroke-width="${f(level === 0 ? 0.025 : 0.05)}">${quoins.map(d => `<path d="${d}"/>`).join("")}</g>`;
            s += "\n";
        }
        // plinth
        s += `<rect x="-4" y="-.44" width="8" height=".44" fill="${level < 2 ? pal.mortar : pal.stoneShade}"/>`;
        if (level < 2) s += plinth.map(st => `<path d="${st.d}" fill="${mix(pal.stoneShade, pal.stoneLit, st.tone)}"${detail ? ` stroke="${INK}" stroke-width=".02"` : ""}/>`).join("");
        s += `<path d="M-4 -.44H4" stroke="${INK}" stroke-width="${f(lw)}"/>\n`;
        // the roof's shadow along the top of the wall
        s += `<path d="${eaveShadow}" fill="${pal.thatchDeep}" opacity="${level < 2 ? 0.42 : 0.5}"/>`;
        if (detail) s += `<path d="${segsD(eaveHatch)}" fill="none" stroke="${INK}" stroke-width=".02" opacity=".55"/>`;
        s += "\n";

        // 2. Door, step and windows.
        s += `<path d="${surround}" fill="${pal.stone}" stroke="${INK}" stroke-width="${f(lw * 1.3)}"/>`;
        if (level < 2) s += `<path d="${voussoirs.join("")}" stroke="${INK}" stroke-width="${f(level === 0 ? 0.02 : 0.035)}"/>`;
        s += `<path d="${door}" fill="${level < 2 ? pal.wood : pal.woodShade}" stroke="${INK}" stroke-width="${f(lw * 1.3)}"/>`;
        if (level < 2) {
            s += `<path d="${doorShade}" fill="${pal.woodShade}" opacity=".75"/>`;
            s += `<path d="M-.7 -.05V-1.78M-.45 -.05V-1.84M-.2 -.05V-1.8" stroke="${INK}" stroke-width="${f(level === 0 ? 0.02 : 0.035)}" opacity=".8"/>`;
        }
        if (detail) {
            s += `<g fill="${pal.iron}"><path d="M-.95 -.47H-.4Q-.34 -.5 -.4 -.53H-.95Z"/><path d="M-.95 -1.37H-.4Q-.34 -1.4 -.4 -1.43H-.95Z"/></g>`;
            s += `<circle cx="-.12" cy="-.95" r=".075" fill="none" stroke="${pal.iron}" stroke-width=".03"/><circle cx="-.12" cy="-1.03" r=".025" fill="${pal.iron}"/>`;
            if (close) s += `<path d="${woodGrain.join("")}" fill="${INK}" opacity=".45"/><g fill="${pal.iron}">${nails.join("")}</g>`;
        }
        s += `<path d="M-1.18 -.1H.28V.2H-1.18Z" fill="${pal.stoneLit}" stroke="${INK}" stroke-width="${f(lw)}"/>`;
        if (level < 2) s += `<path d="M-1.18 .2H.28V.26H-1.18Z" fill="${INK}" opacity=".5"/>`;
        s += "\n";
        for (const w of windows) {
            const { wx, ww, y0, y1 } = w;
            if (level < 2) {
                // shutters: two planks and a Z-brace each
                for (const sx of [wx - 0.36, wx + ww + 0.06]) {
                    s += `<rect x="${f(sx)}" y="${f(y0)}" width=".3" height="${f(y1 - y0)}" fill="${pal.shutter}" stroke="${INK}" stroke-width="${f(lw)}"/>`;
                    if (detail) {
                        s += `<path d="M${f(sx + 0.03)} ${f(y0 + 0.03)}V${f(y1 - 0.03)}" stroke="${pal.shutterLit}" stroke-width=".04"/>`;
                        s += `<path d="M${f(sx + 0.15)} ${f(y0)}V${f(y1)}M${f(sx)} ${f(y0 + 0.15)}H${f(sx + 0.3)}M${f(sx)} ${f(y1 - 0.15)}H${f(sx + 0.3)}M${f(sx)} ${f(y1 - 0.15)}L${f(sx + 0.3)} ${f(y0 + 0.15)}" stroke="${INK}" stroke-width=".018" opacity=".8"/>`;
                    }
                }
            }
            // frame, glass, recess shadow, glazing bars, reflection
            s += `<rect x="${f(wx - 0.05)}" y="${f(y0 - 0.05)}" width="${f(ww + 0.1)}" height="${f(y1 - y0 + 0.1)}" fill="${pal.wood}" stroke="${INK}" stroke-width="${f(lw * 1.2)}"/>`;
            s += `<rect x="${f(wx + 0.03)}" y="${f(y0 + 0.03)}" width="${f(ww - 0.06)}" height="${f(y1 - y0 - 0.06)}" fill="${pal.glass}"/>`;
            if (level < 2) {
                s += `<path d="M${f(wx + 0.03)} ${f(y1 - 0.03)}V${f(y0 + 0.03)}H${f(wx + ww - 0.03)}V${f(y0 + 0.11)}H${f(wx + 0.11)}V${f(y1 - 0.03)}Z" fill="#000" opacity=".35"/>`;
                s += `<path d="M${f(wx + ww / 2)} ${f(y0)}V${f(y1)}M${f(wx)} ${f((y0 + y1) / 2)}H${f(wx + ww)}" stroke="${pal.wood}" stroke-width=".06"/>`;
                s += `<path d="M${f(wx + 0.12)} ${f(y0 + 0.32)}L${f(wx + 0.32)} ${f(y0 + 0.12)}M${f(wx + ww / 2 + 0.1)} ${f(y1 - 0.08)}L${f(wx + ww / 2 + 0.3)} ${f(y1 - 0.28)}" stroke="${pal.glassLit}" stroke-width=".05" opacity=".8"/>`;
            }
            if (close) {
                // leaded diamond panes
                let lead = "";
                for (let k = -6; k <= 6; k++) {
                    const x = wx + ww / 2 + k * 0.14;
                    lead += `M${f(x - 0.6)} ${f(y1 + 0.1)}L${f(x + 0.6)} ${f(y0 - 0.1)}M${f(x - 0.6)} ${f(y0 - 0.1)}L${f(x + 0.6)} ${f(y1 + 0.1)}`;
                }
                s += `<clipPath id="g${Math.round(wx * 10)}"><rect x="${f(wx + 0.03)}" y="${f(y0 + 0.03)}" width="${f(ww - 0.06)}" height="${f(y1 - y0 - 0.06)}"/></clipPath>`;
                s += `<path d="${lead}" clip-path="url(#g${Math.round(wx * 10)})" stroke="#555a5c" stroke-width=".012" opacity=".8"/>`;
            }
            // sill and window box with flowers
            s += `<rect x="${f(wx - 0.1)}" y="${f(y1 + 0.02)}" width="${f(ww + 0.2)}" height=".09" fill="${pal.stoneLit}" stroke="${INK}" stroke-width="${f(lw)}"/>`;
            if (level < 2) {
                const by0 = y1 + 0.14, by1 = y1 + 0.36;
                s += w.flowers ? w.flowers.foliage : "";
                s += `<rect x="${f(wx - 0.06)}" y="${f(by0)}" width="${f(ww + 0.12)}" height="${f(by1 - by0)}" fill="${pal.wood}" stroke="${INK}" stroke-width="${f(lw)}"/>`;
                if (detail) s += `<path d="M${f(wx - 0.06)} ${f(by0 + 0.11)}H${f(wx + ww + 0.06)}" stroke="${INK}" stroke-width=".015" opacity=".6"/><path d="M${f(wx - 0.04)} ${f(by0 + 0.03)}H${f(wx + ww + 0.04)}" stroke="${pal.woodLit}" stroke-width=".03"/>`;
                s += w.flowers ? (close ? w.flowers.petals : w.flowers.dots) : "";
            }
            s += "\n";
        }

        // 3. Roof. Ink outline (heavier toward the lower-right), then washes: lit west hip, mid front, shaded east hip.
        s += `<path d="${roofOutline}" fill="${INK}" stroke="${INK}" stroke-width="${f(lw * 2.4)}"/><path d="${roofOutline}" transform="${tr(sh)}" fill="${INK}"/>`;
        s += `<path d="${hipL}" fill="${pal.thatchLit}"/><path d="${hipR}" fill="${pal.thatchShade}"/><path d="${front}" fill="${pal.thatch}"/>`;
        if (level < 2) s += `<path d="M${P(FL)}L${P(RL)}L${P([0.4, RL[1]])}Q-1.2 -4.8 ${P([-3.9, FL[1]])}Z" fill="${pal.thatchLit}" opacity=".55"/>`;
        s += "\n";
        if (level < 2) {
            s += `<g clip-path="url(#slopes)">`;
            if (detail) {
                const st = close ? strawClose : strawLod0;
                s += `<path d="${st.L.join("")}" fill="${pal.thatchShade}" opacity="${close ? 0.75 : 0.6}"/>`;
                s += `<path d="${st.F.join("")}" fill="${pal.thatchDeep}" opacity="${close ? 0.65 : 0.5}"/>`;
                s += `<path d="${st.R.join("")}" fill="${INK}" opacity="${close ? 0.5 : 0.4}"/>`;
                s += `<path d="${st.lit.join("")}" fill="#ecd394" opacity=".8"/>`;
            }
            s += `<path d="${courses.map(cs => cs.strip).join("")}" fill="${pal.thatchDeep}" opacity="${detail ? 0.3 : 0.22}"/>`;
            if (close && moss.length) s += `<path d="${moss.join("")}" fill="#5a6233" stroke="${INK}" stroke-width=".012" stroke-opacity=".5" opacity=".85"/><path d="${moss.join("")}" transform="translate(-.012 -.016) scale(1)" fill="#727a42" opacity=".7"/>`;
            s += `<path d="${courses.map(cs => detail ? cs.edge : cs.edgeFar).join("")}" fill="none" stroke="${INK}" stroke-width="${f(detail ? 0.028 : 0.06)}" opacity=".75"/>`;
            if (detail) s += `<path d="${segsD(hatchR)}" fill="none" stroke="${INK}" stroke-width=".022" opacity=".55"/>`;
            s += `</g>\n`;
            // hip edges: soft creases where the slopes meet
            s += `<path d="M${P(FL)}L${P(RL)}M${P(FR)}L${P(RR)}" stroke="${INK}" stroke-width="${f(lw * 0.8)}" opacity=".6"/>\n`;
        }
        // the eave roll: a thick rounded edge of cut straw, darker underneath
        s += `<path d="${lip}" fill="${level < 2 ? mix(pal.thatch, pal.thatchShade, 0.35) : pal.thatchShade}"/>`;
        if (level < 2) {
            s += `<path d="M${P([-4.35, FL[1] + LIP * 0.55])}H4.4Q4.62 ${f(FR[1] + LIP * 0.7)} 4.35 ${f(FR[1] + LIP)}H-4.35Q-4.62 ${f(FL[1] + LIP * 0.7)} -4.35 ${f(FL[1] + LIP * 0.55)}Z" fill="${pal.thatchShade}" opacity=".8"/>`;
            s += `<path d="M${P(FL)}L${P(FR)}" stroke="${pal.thatchLit}" stroke-width="${f(level === 0 ? 0.06 : 0.09)}" opacity=".8"/>`;
            if (detail) s += `<path d="${segsD(lipTicks)}" stroke="${INK}" stroke-width="${f(close ? 0.014 : 0.02)}" opacity=".65"/>`;
        }
        s += `<path d="M${P([-4.35, FL[1] + LIP])}H4.35" stroke="${INK}" stroke-width="${f(lw * 1.6)}"/>\n`;
        // ridge cap with crossed spars
        s += `<path d="${cap}" fill="${pal.thatchShade}" transform="${tr([sh[0] * 0.8, sh[1] * 0.8])}" opacity=".6"/>`;
        s += `<path d="${cap}" fill="${level < 2 ? mix(pal.thatch, pal.thatchLit, 0.5) : pal.thatch}" stroke="${INK}" stroke-width="${f(lw * 1.2)}"/>`;
        if (detail) s += `<path d="${spars}" stroke="${INK}" stroke-width=".022" opacity=".8"/>`;
        else if (level === 1) s += `<path d="M${P([RL[0] - 0.4, capY0 + 0.3])}H${f(RR[0] + 0.4)}" stroke="${INK}" stroke-width=".05" opacity=".6"/>`;
        s += "\n";

        // 4. Chimney: its shadow on the thatch, the stack (lit west edge), the flue, a pot and the straw tucked round its foot.
        if (level < 2) {
            const shd = `M${f(chX[1] - 0.05)} ${f(chBase - 0.05)}L${f(chX[1] + 0.85)} ${f(chBase + 0.38)}L${f(chX[1] + 0.85)} ${f(chTop + 1.0)}L${f(chX[1] - 0.05)} ${f(chTop + 0.5)}Z`;
            s += `<g clip-path="url(#slopes)"><path d="${shd}" fill="${pal.thatchDeep}" opacity=".45"/></g>`;
        }
        const stack = `M${f(chX[0])} ${f(chBack)}H${f(chX[1])}V${f(chBase)}H${f(chX[0])}Z`;
        s += `<path d="${stack}" fill="${INK}" stroke="${INK}" stroke-width="${f(lw * 2)}"/><path d="${stack}" transform="${tr(sh)}" fill="${INK}"/>`;
        s += `<rect x="${f(chX[0])}" y="${f(chTop)}" width="${f(chX[1] - chX[0])}" height="${f(chBase - chTop)}" fill="${level < 2 ? pal.mortar : pal.stone}"/>`;
        if (level < 2) s += chimStones.map(st => `<path d="${st.d}" fill="${mix(pal.stoneShade, pal.stoneLit, st.tone * 0.8 + (st.box[0] < chX[0] + 0.2 ? 0.25 : 0))}"${detail ? ` stroke="${INK}" stroke-width=".018"` : ""}/>`).join("");
        s += `<rect x="${f(chX[0])}" y="${f(chBack)}" width="${f(chX[1] - chX[0])}" height="${f(chTop - chBack)}" fill="${pal.stoneLit}" stroke="${INK}" stroke-width="${f(lw)}"/>`;
        s += `<rect x="${f(chX[0] + 0.12)}" y="${f(chBack + 0.07)}" width="${f(chX[1] - chX[0] - 0.24)}" height="${f(chTop - chBack - 0.14)}" fill="${pal.flue}"/>`;
        if (level < 2) {
            // a chimney pot standing in the flue
            const px0 = 1.55, px1 = 1.85, pTop = chBack - 0.38, pBot = chTop - 0.08;
            s += `<path d="M${f(px0)} ${f(pBot)}V${f(pTop)}H${f(px1)}V${f(pBot)}Z" fill="${pal.pot}" stroke="${INK}" stroke-width="${f(lw)}"/>`;
            s += `<path d="M${f(px0 + 0.17)} ${f(pBot)}V${f(pTop)}H${f(px1)}V${f(pBot)}Z" fill="${pal.potShade}"/>`;
            s += `<ellipse cx="${f((px0 + px1) / 2)}" cy="${f(pTop)}" rx="${f((px1 - px0) / 2 + 0.02)}" ry=".06" fill="${pal.flue}" stroke="${INK}" stroke-width="${f(lw * 0.8)}"/>`;
        }
        const [x0, x1] = chX, b = chBase, m = (x0 + x1) / 2;
        s += `<path d="M${f(x0 - 0.22)} ${f(b + 0.04)}Q${f(x0 - 0.05)} ${f(b - 0.08)} ${f(x0)} ${f(b - 0.14)}H${f(x1)}Q${f(x1 + 0.05)} ${f(b - 0.08)} ${f(x1 + 0.22)} ${f(b + 0.04)}Q${f(m)} ${f(b + 0.14)} ${f(x0 - 0.22)} ${f(b + 0.04)}Z" fill="${pal.thatch}" stroke="${INK}" stroke-width="${f(lw)}"/>\n`;
        const defs = `<clipPath id="slopes"><path d="${front}"/><path d="${hipL}"/><path d="${hipR}"/></clipPath>`;
        return close ? doc(cClose, s, defs) : doc(c, s, defs);
    }

    // Window boxes: a row of leafy clumps with flowers, drawn once and shared by the levels that show them.
    for (const w of windows) {
        const by0 = w.y1 + 0.14;
        let foliage = "", dots = "", petals = "";
        // two rows of leafy clumps: a darker back row, a lighter front row
        for (const [row, lift, col] of [[0, 0.1, pal.leaf], [1, 0.03, pal.leafLit]]) {
            for (let x = w.wx - 0.03 + row * 0.06; x < w.wx + w.ww + 0.05; x += 0.12 + r() * 0.05) {
                const cy = by0 - lift - r() * 0.04;
                foliage += `<path d="${ringD(scallopRing(r, { cx: x, cy, R: 0.09 + r() * 0.04, sy: 0.75, size: 0.055, height: 0.4, irregular: 0.2 }))}" fill="${col}" stroke="${INK}" stroke-width=".012"/>`;
            }
        }
        // trailing stems hanging over the front of the box, with small leaves
        let trail = "", trailLeaves = "";
        for (let k = 0; k < 4; k++) {
            const x = w.wx + 0.05 + r() * (w.ww - 0.1), len = 0.14 + r() * 0.18, sway = (r() - 0.5) * 0.08;
            const pts = bezier([x, by0 - 0.01], [x + sway * 0.3, by0 + len * 0.4], [x + sway, by0 + len * 0.8], [x + sway * 1.2, by0 + len], 6);
            trail += taperStroke(pts, 0.014, (q) => 1 - q * 0.6);
            for (let j = 1; j <= 6; j += 2) {
                const p = pts[j], side = j % 4 === 1 ? 1 : -1;
                trailLeaves += ringD(scallopRing(r, { cx: p[0] + side * 0.025, cy: p[1], R: 0.024, sy: 0.7, size: 0.03, height: 0.3 }));
            }
        }
        const hang = `<path d="${trail}" fill="${pal.leaf}"/><path d="${trailLeaves}" fill="${pal.leafLit}" stroke="${INK}" stroke-width=".008"/>`;
        let bigDots = "";
        for (let k = 0; k < 11; k++) {
            const x = w.wx + r() * w.ww, y = by0 - 0.1 - r() * 0.12, col = pal.flowers[Math.floor(r() * pal.flowers.length)];
            bigDots += `<circle cx="${f(x)}" cy="${f(y)}" r=".045" fill="${col}"/>`;
            let pet = "";
            for (let q = 0; q < 5; q++) {
                const a = q * Math.PI * 2 / 5 + r3(), px = x + Math.cos(a) * 0.032, py = y + Math.sin(a) * 0.032;
                pet += `<ellipse cx="${f(px)}" cy="${f(py)}" rx=".03" ry=".018" transform="rotate(${Math.round(a * 180 / Math.PI)} ${f(px)} ${f(py)})"/>`;
            }
            petals += `<g fill="${col}" stroke="${INK}" stroke-width=".007">${pet}</g><circle cx="${f(x)}" cy="${f(y)}" r=".015" fill="#e8c85a" stroke="${INK}" stroke-width=".005"/>`;
        }
        dots = hang + bigDots;
        petals = hang + petals;
        w.flowers = { foliage, dots, petals };
    }

    // Cast shadow: the house's outline thrown by the shared sun (0.5 h right, 0.25 h down), soft-edged.
    function shadow() {
        const sun = (X, Y, Z) => [X + 0.5 * Z, -0.5 * Y + 0.25 * Z];
        const pts = [];
        for (const X of [-4, 4]) for (const Y of [0, 6]) pts.push(sun(X, Y, 0));
        for (const X of [-4.5, 4.5]) for (const Y of [-0.5, 6.5]) pts.push(sun(X, Y, eaveZ));
        pts.push(sun(-1.8, 3, ridgeZ), sun(1.8, 3, ridgeZ), sun(2.1, 3.4, chTopZ), sun(2.1, chY, chTopZ), sun(1.3, 3.4, chTopZ));
        // convex hull (monotone chain)
        const sorted = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
        const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
        const lower = [], upper = [];
        for (const p of sorted) { while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop(); lower.push(p); }
        for (const p of sorted.slice().reverse()) { while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop(); upper.push(p); }
        const hull = polyD([...lower.slice(0, -1), ...upper.slice(0, -1)]);
        let s = `<g fill="#000" stroke="#000" stroke-linejoin="round">`;
        for (let i = 0; i < 10; i++) s += `<path d="${hull}" opacity=".08" stroke-width="${f(0.6 - i * 0.06)}"/>`;
        s += `<path d="${hull}" opacity=".45" stroke="none"/></g>\n<rect x="-4.05" y="-.12" width="8.2" height=".3" rx=".14" fill="#000" opacity=".5"/>\n`;
        return doc(c, s);
    }

    write(dir, { "close.svg": lod(0, true), "lod0.svg": lod(0), "lod1.svg": lod(1), "lod2.svg": lod(2), "shadow.svg": shadow() });
    writeJson(dir, {
        displayName: "Cottage",
        description: "Small thatched cottage in ink and wash: hipped roof, plastered walls on a stone plinth, a stone chimney and window boxes.",
        size: { width: 8, depth: 6, height: 7.8 },
        image: { width: c.w, height: c.h, unitsPerMeter: c.upm, anchor: [c.ax, c.ay] },
        lods: [{ file: "close.svg", minScreenPx: 360, scale: CLOSE_SCALE },
            { file: "lod0.svg", minScreenPx: 96 }, { file: "lod1.svg", minScreenPx: 24 }, { file: "lod2.svg", minScreenPx: 0 }],
        shadow: "shadow.svg",
        generator: null
    });
}

// ---------------------------------------------------------------- PLAINS, INK AND WASH (style trial)
// The approved plains' base colour and tile (24 m at 64 px/m) in the ink-and-wash style: soft watercolour
// washes with darker pooled edges, then sparse hand-inked grass tufts and stipple, heavier where the
// meadow is lusher. Everything near an edge is repeated at the neighbouring tile offsets, so it tiles.
function plainsInk(dir) {
    const { INK, f, P, taperStroke, bezier, scallopRing, ringD } = ink;
    const TILE = 24, UPM = 64, SIZE = TILE * UPM;
    const r = rng(3317);
    const pal = {
        base: "#8c9b5f", light: "#9cab68", dark: "#7c8d52", dry: "#a7a66b",
        pool: "#728449", poolDry: "#958f5c", lit: "#b4c07c", seed: "#d6d3a0"
    };
    const { offsets, scatter } = tileKit(TILE, r);
    // A seamless, slow field in about [-1, 1]: whole numbers of waves across the tile. It decides where the
    // grass is lusher (darker washes, more tufts) and where it is drier, so marks gather in drifts, not a grid.
    const waves = [[1, 0], [0, 1], [1, 1], [1, -1], [2, 1], [1, 2], [2, -1]].map(([kx, ky]) => ({ kx, ky, ph: r() * Math.PI * 2, a: 0.4 + r() * 0.6 }));
    const amp = waves.reduce((s, w) => s + w.a, 0) * 0.55;
    const field = (x, y) => Math.max(-1, Math.min(1, waves.reduce((s, w) => s + w.a * Math.sin(Math.PI * 2 * (w.kx * x + w.ky * y) / TILE + w.ph), 0) / amp));
    const shift = (pts, ox, oy) => pts.map(p => [p[0] + ox, p[1] + oy]);

    let s = `<rect x="0" y="0" width="${TILE}" height="${TILE}" fill="${pal.base}"/>\n`;

    // 1. Washes: loose, wobbly, elongated shapes, each with a slightly darker pooled edge, like watercolour
    //    drying. Lush (dark) washes go where the field is high, dry ones where it is low.
    const washes = [
        { col: pal.dark, edge: pal.pool, cell: 6, R: 3.0, op: 0.17, want: (v) => v > -0.15 },
        { col: pal.light, edge: pal.base, cell: 6, R: 2.8, op: 0.18, want: (v) => v < 0.3 },
        { col: pal.dry, edge: pal.poolDry, cell: 8, R: 2.4, op: 0.18, want: (v) => v < -0.3 },
        { col: pal.dark, edge: pal.pool, cell: 4, R: 1.4, op: 0.16, want: (v) => v > 0.25 },
        { col: pal.light, edge: pal.base, cell: 4, R: 1.3, op: 0.15, want: (v) => v < 0 }
    ];
    for (const w of washes) {
        let group = "";
        for (const [x, y] of scatter(w.cell)) {
            if (!w.want(field(x, y))) continue;
            const R = w.R * (0.7 + r() * 0.6), rot = Math.round(-30 + r() * 60);
            const d = ringD(scallopRing(r, { cx: 0, cy: 0, R, sy: 0.4 + r() * 0.3, size: R * 0.28, height: 0.07, irregular: 0.5, soft: 0.25 }));
            for (const [ox, oy] of offsets(x, y, R * 1.6)) group += `<path transform="translate(${f(x + ox)} ${f(y + oy)}) rotate(${rot})" d="${d}"/>`;
        }
        s += `<g fill="${w.col}" fill-opacity="${w.op}" stroke="${w.edge}" stroke-opacity="${f(w.op * 0.6)}" stroke-width=".06">${group}</g>\n`;
    }

    // 2. Grass tufts: a fan of 3-6 inked blades from one root, the middle ones tallest, thick at the root and
    //    tapering to a point. The left blades (toward the light) are pale, the rest inked, with a small
    //    shadow to the lower right. Sixteen shapes are drawn once and placed many times, gathered in drifts.
    const blade = (x, y, ang, len, bend) => {
        const tip = [x + Math.sin(ang) * len, y - Math.cos(ang) * len];
        const c1 = [x + Math.sin(ang) * len * 0.35, y - Math.cos(ang) * len * 0.35];
        const c2 = [tip[0] - Math.cos(ang) * bend, tip[1] - Math.sin(ang) * bend - len * 0.1];
        return bezier([x, y], c1, c2, tip, 4);
    };
    const bladeW = (q) => (1 - q) ** 0.6 * Math.min(1, q * 6 + 0.35);
    let defs = "";
    const VARIANTS = 16;
    for (let v = 0; v < VARIANTS; v++) {
        const n = 3 + Math.floor(r() * 4), h = 0.18 + r() * 0.16, spread = 0.32 + r() * 0.3;
        let dInk = "", dLit = "";
        for (let b = 0; b < n; b++) {
            const t = b / (n - 1) - 0.5;
            const ang = t * spread * 2 + (r() - 0.5) * 0.2;
            const len = h * (1 - Math.abs(t) * 0.65) * (0.8 + r() * 0.4);
            const d = taperStroke(blade(t * 0.07, 0, ang, len, (r() - 0.5) * 0.05 + t * 0.04), 0.026 + r() * 0.01, bladeW);
            if (t < -0.2) dLit += d; else dInk += d;
        }
        const shadow = taperStroke([[-0.04, 0.005], [0.07, 0.03], [0.17, 0.025]], 0.035);
        defs += `<g id="t${v}"><path d="${shadow}" fill="${pal.pool}" opacity=".6"/><path d="${dLit}" fill="${pal.lit}" opacity=".8"/><path d="${dInk}" fill="${INK}" opacity=".45"/></g>`;
    }
    let uses = "";
    for (const [cx, cy] of scatter(1.7)) {
        const v = field(cx, cy);
        if (r() > 0.35 + 0.45 * (v + 1) / 2) continue;
        const count = 1 + Math.floor(r() * (2 + 3 * (v + 1) / 2));
        for (let k = 0; k < count; k++) {
            const a = r() * Math.PI * 2, rad = k === 0 ? 0 : 0.18 + r() * 0.45;
            const x = cx + Math.cos(a) * rad, y = cy + Math.sin(a) * rad * 0.7, id = Math.floor(r() * VARIANTS);
            for (const [ox, oy] of offsets(x, y, 0.4)) uses += `<use href="#t${id}" x="${f(x + ox)}" y="${f(y + oy)}"/>`;
        }
    }
    // Between the drifts: small two- and three-blade flicks, sparse, so the meadow never goes blank up close.
    const FLICKS = 8;
    for (let v = 0; v < FLICKS; v++) {
        const n = 2 + Math.floor(r() * 2), h = 0.08 + r() * 0.06;
        let d = "";
        for (let b = 0; b < n; b++) {
            const t = b / (n - 1) - 0.5;
            d += taperStroke(blade(t * 0.04, 0, t * 0.7 + (r() - 0.5) * 0.2, h * (0.8 + r() * 0.4), (r() - 0.5) * 0.03), 0.02, bladeW);
        }
        defs += `<path id="k${v}" d="${d}"/>`;
    }
    let flicks = "";
    for (const [x, y] of scatter(0.75)) {
        if (r() > 0.3 + 0.15 * field(x, y)) continue;
        const id = Math.floor(r() * FLICKS);
        for (const [ox, oy] of offsets(x, y, 0.2)) flicks += `<use href="#k${id}" x="${f(x + ox)}" y="${f(y + oy)}"/>`;
    }
    s += `<g fill="${INK}" opacity=".32">${flicks}</g>\n`;
    s += uses + "\n";

    // 3. Stipple: tiny ink dots, gathered where the grass is lush, and a few pale seed heads where it is dry.
    let dDot = "", dSeed = "";
    for (const [x, y] of scatter(0.6)) {
        const v = field(x, y);
        if (r() < 0.2 + 0.3 * v) {
            const rad = 0.013 + r() * 0.01;
            for (const [ox, oy] of offsets(x, y, 0.05)) dDot += `M${P([x + ox - rad, y + oy])}a${f(rad)} ${f(rad)} 0 1 0 ${f(rad * 2)} 0a${f(rad)} ${f(rad)} 0 1 0 ${f(-rad * 2)} 0`;
        }
        if (r() < 0.1 - 0.08 * v) {
            const rad = 0.03 + r() * 0.015, px = x + (r() - 0.5) * 0.3, py = y + (r() - 0.5) * 0.3;
            for (const [ox, oy] of offsets(px, py, 0.06)) dSeed += `M${P([px + ox - rad, py + oy])}a${f(rad)} ${f(rad * 0.8)} 0 1 0 ${f(rad * 2)} 0a${f(rad)} ${f(rad * 0.8)} 0 1 0 ${f(-rad * 2)} 0`;
        }
    }
    s += `<path d="${dDot}" fill="${INK}" opacity=".3"/>\n`;
    s += `<path d="${dSeed}" fill="${pal.seed}" opacity=".55"/>\n`;

    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 ${SIZE} ${SIZE}">\n<defs>\n${defs}\n</defs>\n`
        + `<g transform="scale(${UPM})" stroke-linecap="round" stroke-linejoin="round">\n${s}</g>\n</svg>\n`;
    write(dir, { "texture.svg": svg });
    writeJson(dir, {
        displayName: "Plains",
        description: "Open grassland seen from directly above, in ink and wash: soft watercolour washes with sparse inked grass tufts.",
        texture: { file: "texture.svg", tileMeters: TILE }
    });
}

// ---------------------------------------------------------------- INK-AND-WASH GROUND HELPERS
// Shared by the ink-and-wash ground textures (plainsInk keeps its own copy, frozen with plains v2).
// A seamless, slow field in about [-1, 1]: whole numbers of waves across the tile, so marks gather in drifts.
function inkField(r, TILE) {
    const waves = [[1, 0], [0, 1], [1, 1], [1, -1], [2, 1], [1, 2], [2, -1]].map(([kx, ky]) => ({ kx, ky, ph: r() * Math.PI * 2, a: 0.4 + r() * 0.6 }));
    const amp = waves.reduce((s, w) => s + w.a, 0) * 0.55;
    return (x, y) => Math.max(-1, Math.min(1, waves.reduce((s, w) => s + w.a * Math.sin(Math.PI * 2 * (w.kx * x + w.ky * y) / TILE + w.ph), 0) / amp));
}
// Watercolour washes: loose, lumpy, rotated shapes with a slightly darker pooled edge. `layers` items:
// { col, edge, cell, R, op, sy: [min, max], rot: [min, max] degrees, want(fieldValue) }.
function inkWashes(r, { scatter, offsets }, field, layers) {
    const { f, scallopRing, ringD } = ink;
    let s = "";
    for (const w of layers) {
        let group = "";
        for (const [x, y] of scatter(w.cell)) {
            if (!w.want(field(x, y))) continue;
            const R = w.R * (0.7 + r() * 0.6), rot = Math.round(w.rot[0] + r() * (w.rot[1] - w.rot[0]));
            const d = ringD(scallopRing(r, { cx: 0, cy: 0, R, sy: w.sy[0] + r() * (w.sy[1] - w.sy[0]), size: R * 0.28, height: 0.07, irregular: 0.5, soft: 0.25 }));
            for (const [ox, oy] of offsets(x, y, R * 1.6)) group += `<path transform="translate(${f(x + ox)} ${f(y + oy)}) rotate(${rot})" d="${d}"/>`;
        }
        s += `<g fill="${w.col}" fill-opacity="${w.op}" stroke="${w.edge}" stroke-opacity="${f(w.op * 0.6)}" stroke-width=".06">${group}</g>\n`;
    }
    return s;
}
// A small dot as a path fragment (stipple, pebbles, seeds).
const inkDot = (x, y, rx, ry = rx) => {
    const { f, P } = ink;
    return `M${P([x - rx, y])}a${f(rx)} ${f(ry)} 0 1 0 ${f(rx * 2)} 0a${f(rx)} ${f(ry)} 0 1 0 ${f(-rx * 2)} 0`;
};
const texDoc = (TILE, UPM, defs, s) => `<svg xmlns="http://www.w3.org/2000/svg" width="${TILE * UPM}" height="${TILE * UPM}" viewBox="0 0 ${TILE * UPM} ${TILE * UPM}">\n`
    + (defs ? `<defs>\n${defs}\n</defs>\n` : "")
    + `<g transform="scale(${UPM})" stroke-linecap="round" stroke-linejoin="round">\n${s}</g>\n</svg>\n`;

// ---------------------------------------------------------------- DESERT, INK AND WASH
// Warm sand from directly above: long sideways washes like low swells, inked wind ripples with pale crests
// gathered in fields, fine stipple in the hollows, and a few pebbles and dry tufts. Same base and tile as v1.
function desertInk(dir) {
    const { INK, f, P, taperStroke, bezier } = ink;
    const TILE = 24, UPM = 64;
    const r = rng(7741);
    const pal = {
        base: "#c9ad7a", light: "#d8c290", dark: "#b49564", warm: "#c39c69",
        pool: "#a8895a", poolLight: "#c2a573", crest: "#eedfb4", trough: "#9e8257", pebble: "#8a7350", dry: "#d9c48f"
    };
    const kit = tileKit(TILE, r);
    const { offsets, scatter } = kit;
    const field = inkField(r, TILE);
    const shift = (pts, ox, oy) => pts.map(p => [p[0] + ox, p[1] + oy]);
    let s = `<rect x="0" y="0" width="${TILE}" height="${TILE}" fill="${pal.base}"/>\n`;

    // 1. Washes: long, low swells lying across the wind.
    s += inkWashes(r, kit, field, [
        { col: pal.dark, edge: pal.pool, cell: 7, R: 3.6, op: 0.17, sy: [0.28, 0.45], rot: [-12, 12], want: (v) => v > -0.2 },
        { col: pal.light, edge: pal.poolLight, cell: 7, R: 3.4, op: 0.2, sy: [0.28, 0.45], rot: [-12, 12], want: (v) => v < 0.3 },
        { col: pal.warm, edge: pal.pool, cell: 6, R: 2.4, op: 0.14, sy: [0.3, 0.5], rot: [-15, 15], want: () => true },
        { col: pal.light, edge: pal.poolLight, cell: 4, R: 1.4, op: 0.14, sy: [0.3, 0.5], rot: [-15, 15], want: (v) => v < 0 }
    ]);

    // 2. Wind ripples: rows 0.5 m apart following one slow, tile-periodic undulation, so neighbouring rows
    //    stay parallel. Each ripple is a tapered ink stroke with a pale crest just above it and a soft shade
    //    just below. Ripples gather where the field is high; elsewhere the sand lies smooth.
    const TAU = Math.PI * 2;
    const ph = [r() * TAU, r() * TAU, r() * TAU];
    const u = (x, y) => 0.45 * Math.sin(TAU * (x + y) / 24 + ph[0]) + 0.2 * Math.sin(TAU * (2 * x - y) / 24 + ph[1])
        + 0.08 * Math.sin(TAU * (3 * x + 2 * y) / 24 + ph[2]);
    const SP = 0.5;
    let dInk = "", dInkFaint = "", dCrest = "", dTrough = "";
    for (let j = 0; j < TILE / SP; j++) {
        const y0 = j * SP + (r() - 0.5) * 0.08;
        const wk = [5, 7, 9, 11][Math.floor(r() * 4)], wp = r() * TAU, wa = 0.05 + r() * 0.05;
        const row = (px) => u(px, y0) + wa * Math.sin(TAU * wk * px / TILE + wp);
        const first = r();
        let x = first;
        while (x < TILE) {
            let L = 0.7 + r() * 2.0;
            const gap = 0.2 + r() * 0.7;
            L = Math.min(L, TILE + first - 0.2 - x); // the last segment stops short of the row's first one
            const v = field(x + L / 2, y0);
            const keep = r() < 0.35 + 0.55 * (v + 1) / 2;
            if (L > 0.3 && keep) {
                const wob = (r() - 0.5) * 0.06, n = Math.max(3, Math.ceil(L / 0.35));
                const pts = Array.from({ length: n + 1 }, (_, k) => { const px = x + L * k / n; return [px, y0 + row(px) + wob]; });
                const strong = v > 0 && r() < 0.6;
                const w = strong ? 0.04 + r() * 0.015 : 0.028 + r() * 0.01;
                for (const [ox, oy] of offsets(x + L / 2, y0, L / 2 + 1)) {
                    const p = shift(pts, ox, oy);
                    const d = taperStroke(p, w);
                    if (strong) dInk += d; else dInkFaint += d;
                    dCrest += "M" + shift(p, -0.02, -0.05).map(P).join("L");
                    dTrough += "M" + shift(p, 0.03, 0.1).map(P).join("L");
                }
            }
            x += L + gap;
        }
    }
    s += `<path d="${dTrough}" fill="none" stroke="${pal.trough}" stroke-width=".13" opacity=".16"/>\n`;
    s += `<path d="${dCrest}" fill="none" stroke="${pal.crest}" stroke-width=".022" opacity=".6"/>\n`;
    s += `<path d="${dInkFaint}" fill="${INK}" opacity=".22"/>\n`;
    s += `<path d="${dInk}" fill="${INK}" opacity=".36"/>\n`;

    // 3. Stipple: fine ink grains, thick in the hollows (low field), sparse elsewhere.
    let dDot = "";
    for (const [x, y] of scatter(0.4)) {
        if (r() > 0.18 - 0.14 * field(x, y)) continue;
        const rad = 0.01 + r() * 0.008;
        for (const [ox, oy] of offsets(x, y, 0.05)) dDot += inkDot(x + ox, y + oy, rad);
    }
    s += `<path d="${dDot}" fill="${INK}" opacity=".3"/>\n`;

    // 4. Pebbles (inked, lit on the top-left) and a few dry tufts where the sand is firmer.
    let dPeb = "", dPebLit = "", dPebInk = "";
    for (const [x, y] of scatter(2.4)) {
        if (r() < 0.45) continue;
        const R = 0.03 + r() * 0.03;
        for (const [ox, oy] of offsets(x, y, 0.12)) {
            dPebInk += inkDot(x + ox + 0.012, y + oy + 0.012, R + 0.012, (R + 0.012) * 0.8);
            dPeb += inkDot(x + ox, y + oy, R, R * 0.8);
            dPebLit += inkDot(x + ox - R * 0.3, y + oy - R * 0.3, R * 0.4, R * 0.3);
        }
    }
    s += `<path d="${dPebInk}" fill="${INK}" opacity=".5"/><path d="${dPeb}" fill="${pal.pebble}"/><path d="${dPebLit}" fill="${pal.crest}" opacity=".7"/>\n`;
    const blade = (x, ang, len) => {
        const tip = [x + Math.sin(ang) * len, -Math.cos(ang) * len];
        return bezier([x, 0], [x + Math.sin(ang) * len * 0.35, -Math.cos(ang) * len * 0.35], [tip[0] - Math.cos(ang) * 0.02, tip[1] - len * 0.1], tip, 4);
    };
    const bladeW = (q) => (1 - q) ** 0.6 * Math.min(1, q * 6 + 0.35);
    let defs = "";
    for (let v = 0; v < 6; v++) {
        const n = 3 + Math.floor(r() * 3), h = 0.12 + r() * 0.08;
        let dI = "", dL = "";
        for (let b = 0; b < n; b++) {
            const t = b / (n - 1) - 0.5;
            const d = taperStroke(blade(t * 0.05, t * 1.1 + (r() - 0.5) * 0.25, h * (1 - Math.abs(t) * 0.5) * (0.8 + r() * 0.4)), 0.02, bladeW);
            if (t < -0.2) dL += d; else dI += d;
        }
        defs += `<g id="d${v}"><path d="${dL}" fill="${pal.dry}"/><path d="${dI}" fill="${INK}" opacity=".45"/></g>`;
    }
    let tufts = "";
    for (const [x, y] of scatter(2.6)) {
        if (r() > 0.18 + 0.15 * field(x, y)) continue;
        const id = Math.floor(r() * 6);
        for (const [ox, oy] of offsets(x, y, 0.3)) tufts += `<use href="#d${id}" x="${f(x + ox)}" y="${f(y + oy)}"/>`;
    }
    s += tufts + "\n";

    write(dir, { "texture.svg": texDoc(TILE, UPM, defs, s) });
    writeJson(dir, {
        displayName: "Desert",
        description: "Sand desert seen from directly above, in ink and wash: long swells, inked wind ripples with pale crests, stipple and a few pebbles.",
        texture: { file: "texture.svg", tileMeters: TILE }
    });
}

// ---------------------------------------------------------------- ROCKY, INK AND WASH
// Stony ground from directly above: grey-brown washes, pale bedrock slabs with broken inked edges and
// cracks, gravel, and stones gathered in drifts. Each stone is inked heavier on its lower-right, with a lit
// facet toward the light, a shaded one away from it and, on the larger ones, hatching. Same base and tile as v1.
function rockyInk(dir) {
    const { INK, f, P, taperStroke, hatch, segsD, polyD, mix } = ink;
    const TILE = 24, UPM = 64;
    const r = rng(8851);
    const pal = {
        base: "#877f70", light: "#9a9282", dark: "#706a5e", earth: "#8b7964", moss: "#7a7f61",
        pool: "#655f54", poolLight: "#8c8475", slab: "#a39b8b", slabLit: "#b7b0a1", gravelLight: "#aba394"
    };
    const stoneCols = ["#9c9586", "#aaa393", "#8d877a", "#a39684"];
    const kit = tileKit(TILE, r);
    const { offsets, scatter } = kit;
    const field = inkField(r, TILE);
    const TAU = Math.PI * 2;
    const shift = (pts, ox, oy) => pts.map(p => [p[0] + ox, p[1] + oy]);
    let s = `<rect x="0" y="0" width="${TILE}" height="${TILE}" fill="${pal.base}"/>\n`;

    // 1. Washes.
    s += inkWashes(r, kit, field, [
        { col: pal.dark, edge: pal.pool, cell: 6, R: 2.8, op: 0.22, sy: [0.5, 0.85], rot: [-40, 40], want: (v) => v > -0.2 },
        { col: pal.light, edge: pal.poolLight, cell: 6, R: 2.6, op: 0.22, sy: [0.5, 0.85], rot: [-40, 40], want: (v) => v < 0.3 },
        { col: pal.earth, edge: pal.pool, cell: 7, R: 2.2, op: 0.2, sy: [0.5, 0.85], rot: [-40, 40], want: () => true },
        { col: pal.moss, edge: pal.pool, cell: 9, R: 1.8, op: 0.14, sy: [0.5, 0.85], rot: [-40, 40], want: (v) => v < -0.2 },
        { col: pal.dark, edge: pal.pool, cell: 4, R: 1.2, op: 0.14, sy: [0.5, 0.85], rot: [-40, 40], want: (v) => v > 0.2 }
    ]);

    // An irregular stone outline: 5-8 corners round an ellipse.
    const stonePts = (cx, cy, R) => {
        const k = 5 + Math.floor(r() * 4), a0 = r() * TAU, pts = [];
        for (let i = 0; i < k; i++) {
            const a = a0 + (i + (r() - 0.5) * 0.5) * TAU / k, rad = R * (0.72 + r() * 0.33);
            pts.push([cx + Math.cos(a) * rad, cy + Math.sin(a) * rad * 0.86]);
        }
        return pts;
    };
    // Broken ink along a closed outline: tapered strokes along each edge, some edges skipped, heavier on the
    // edges that face away from the light (lower-right).
    // Returns the strokes as [points, width] so every tile copy gets the same ones.
    const brokenEdge = (pts, w, skip) => {
        const out = [];
        for (let i = 0; i < pts.length; i++) {
            const a = pts[i], b = pts[(i + 1) % pts.length];
            if (r() < skip) continue;
            const nrm = ink.norm([b[1] - a[1], -(b[0] - a[0])]); // outward: the corners run by increasing angle
            const away = Math.max(0, -ink.dot(nrm, ink.LIGHT));
            out.push([[a, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], b], w * (0.6 + away * 0.9)]);
        }
        return out;
    };

    // 2. Bedrock: low, pale slabs with a broken inked edge, a lit upper-left edge and a few cracks across.
    let dSlab = "", dSlabInk = "", dSlabLit = "", dCrack = "";
    for (const [x, y] of scatter(7)) {
        if (r() < 0.3) continue;
        const R = 1.0 + r() * 0.8, pts = stonePts(x, y, R);
        const edge = brokenEdge(pts, 0.035, 0.3);
        const lit = pts.filter(p => (p[0] - x) * ink.LIGHT[0] + (p[1] - y) * ink.LIGHT[1] > 0);
        const cracks = [];
        for (let k = 0; k < 2; k++) {
            let a = r() * TAU, px = x + (r() - 0.5) * R * 0.6, py = y + (r() - 0.5) * R * 0.5;
            const c = [[px, py]];
            for (let i = 0; i < 4; i++) { a += (r() - 0.5) * 1.0; px += Math.cos(a) * 0.25; py += Math.sin(a) * 0.25; c.push([px, py]); }
            cracks.push(c);
        }
        for (const [ox, oy] of offsets(x, y, 2.2)) {
            dSlab += polyD(shift(pts, ox, oy));
            for (const [e, w] of edge) dSlabInk += taperStroke(shift(e, ox, oy), w);
            if (lit.length > 1) dSlabLit += "M" + shift(lit, ox - 0.03, oy - 0.03).map(P).join("L");
            for (const c of cracks) dCrack += taperStroke(shift(c, ox, oy), 0.03);
        }
    }
    s += `<path d="${dSlab}" fill="${pal.slab}" opacity=".35"/><path d="${dSlabLit}" fill="none" stroke="${pal.slabLit}" stroke-width=".05" opacity=".6"/>`;
    s += `<path d="${dSlabInk}" fill="${INK}" opacity=".45"/>\n`;

    // 3. Hairline cracks in the ground: short random walks, tapered.
    for (const [x, y] of scatter(3.2)) {
        const steps = 4 + Math.floor(r() * 4);
        let a = r() * TAU, px = x, py = y;
        const pts = [[px, py]];
        for (let i = 0; i < steps; i++) { a += (r() - 0.5) * 1.1; const L = 0.22 + r() * 0.25; px += Math.cos(a) * L; py += Math.sin(a) * L; pts.push([px, py]); }
        for (const [ox, oy] of offsets(x, y, 2.6)) dCrack += taperStroke(shift(pts, ox, oy), 0.035);
    }
    s += `<path d="${dCrack}" fill="${INK}" opacity=".38"/>\n`;

    // 4. Gravel: ink stipple and pale chips, thicker where the ground is stonier.
    let dGd = "", dGl = "";
    for (const [x, y] of scatter(0.45)) {
        const v = field(x, y);
        if (r() > 0.4 + 0.3 * v) continue;
        const R = 0.012 + r() * 0.02, light = r() < 0.35;
        const pts = stonePts(x, y, R).slice(0, 4);
        for (const [ox, oy] of offsets(x, y, 0.06)) { if (light) dGl += polyD(shift(pts, ox, oy)); else dGd += polyD(shift(pts, ox, oy)); }
    }
    s += `<path d="${dGd}" fill="${INK}" opacity=".4"/><path d="${dGl}" fill="${pal.gravelLight}" opacity=".8"/>\n`;

    // 5. Stones: 30 shapes drawn once and placed many times, in three sizes, gathered in drifts.
    let defs = "";
    const sizes = [[0.08, 0.16], [0.18, 0.34], [0.38, 0.62]];
    const variants = [[], [], []];
    sizes.forEach(([R0, R1], si) => {
        const count = [12, 10, 8][si];
        for (let v = 0; v < count; v++) {
            const R = R0 + r() * (R1 - R0), col = stoneCols[Math.floor(r() * stoneCols.length)];
            const pts = stonePts(0, 0, R);
            const q = [-0.3 * R, -0.3 * R];
            const facet = pts.map(p => [q[0] + (p[0] - q[0]) * 0.58, q[1] + (p[1] - q[1]) * 0.58]);
            const lw = [0.016, 0.022, 0.03][si], sh = [[0.02, 0.025], [0.035, 0.045], [0.05, 0.065]][si];
            const id = `s${si}_${v}`;
            let g = `<path d="${polyD(shift(pts, R * 0.18, R * 0.15))}" fill="#2f2b25" opacity=".3"/>`;            // cast shadow
            g += `<path d="${polyD(pts)}" fill="${INK}" stroke="${INK}" stroke-width="${f(lw * 2)}"/><path d="${polyD(shift(pts, sh[0], sh[1]))}" fill="${INK}"/>`;
            g += `<path d="${polyD(pts)}" fill="${mix(col, "#4a453d", 0.28)}"/>`;                                // shade tone
            g += `<path d="${polyD(pts.map(p => [p[0] * 0.86 - R * 0.06, p[1] * 0.86 - R * 0.06]))}" fill="${col}"/>`; // mid
            g += `<path d="${polyD(facet)}" fill="${mix(col, "#ece7da", si === 0 ? 0.15 : 0.35)}"/>`;              // lit facet
            if (si > 0) {
                const hs = hatch(r, { inside: [pts], outside: [pts.map(p => [p[0] * 0.8 - R * 0.12, p[1] * 0.8 - R * 0.12])], angle: -0.95, spacing: si === 2 ? 0.05 : 0.045, drop: 0.15, minLen: 0.03, inset: 0.01 });
                if (hs.length) g += `<path d="${segsD(hs)}" fill="none" stroke="${INK}" stroke-width=".012" opacity=".6"/>`;
            }
            defs += `<g id="${id}">${g}</g>`;
            variants[si].push(id);
        }
    });
    let uses = "";
    for (const [cell, si, keep, spread, maxN] of [[1.0, 0, 0.55, 0.5, 4], [2.0, 1, 0.55, 0.7, 3], [4.2, 2, 0.6, 0.9, 2]]) {
        for (const [cx, cy] of scatter(cell)) {
            const v = field(cx, cy);
            if (r() > keep * (0.55 + 0.45 * (v + 1) / 2)) continue;
            const count = 1 + Math.floor(r() * maxN * (0.5 + 0.5 * (v + 1) / 2));
            for (let k = 0; k < count; k++) {
                const a = r() * TAU, d = k === 0 ? 0 : spread * (0.3 + r() * 0.7);
                const x = cx + Math.cos(a) * d, y = cy + Math.sin(a) * d * 0.8, id = variants[si][Math.floor(r() * variants[si].length)];
                for (const [ox, oy] of offsets(x, y, sizes[si][1] * 1.5)) uses += `<use href="#${id}" x="${f(x + ox)}" y="${f(y + oy)}"/>`;
            }
        }
    }
    s += uses + "\n";

    write(dir, { "texture.svg": texDoc(TILE, UPM, defs, s) });
    writeJson(dir, {
        displayName: "Rocky",
        description: "Stony ground seen from directly above, in ink and wash: grey-brown earth, pale bedrock slabs, cracks, gravel and stones in drifts.",
        texture: { file: "texture.svg", tileMeters: TILE }
    });
}

// ---------------------------------------------------------------- PALM, INK AND WASH
// The coconut palm's 3D design (same seed, trunk and fronds as the v1 draft) drawn in ink and wash: every
// frond inked heavier on its lower-right, flat washes in three tones plus the underside, inked leaflet
// separations and midribs, a ringed trunk with lit and shaded bands and hatching. Close-up level at 2.5x.
function palmInk(dir) {
    const { INK, f, P, polyD, mix, band, bezier, taperStroke, hatch, segsD, lineD } = ink;
    const c = { upm: 48, w: 828, h: 1020, ax: 216, ay: 732 }; // x -4.5..12.75 m, y -15.25..6 m
    const CLOSE_SCALE = 2.5;
    const cClose = { upm: c.upm * CLOSE_SCALE, w: c.w * CLOSE_SCALE, h: c.h * CLOSE_SCALE, ax: c.ax * CLOSE_SCALE, ay: c.ay * CLOSE_SCALE };
    const r = rng(9103);
    const pal = {
        frondLit: "#a9bb62", frondMid: "#6f8e3e", frondShade: "#405d2d", frondUnder: "#58733c", frondGlint: "#d0d88f",
        rib: "#bcc07a", ribShade: "#73823f",
        trunkLit: "#b59c77", trunkMid: "#86704f", trunkShade: "#55462f", ring: "#3e3326",
        boot: "#6f5b3a", bootLit: "#94794c", nut: "#7d6a33", nutLit: "#a99552", nutShade: "#544620"
    };
    const tr = (v) => `translate(${f(v[0])} ${f(v[1])})`;
    const bounds = [Infinity, Infinity, -Infinity, -Infinity];
    const track = (p) => { bounds[0] = Math.min(bounds[0], p[0]); bounds[1] = Math.min(bounds[1], p[1]); bounds[2] = Math.max(bounds[2], p[0]); bounds[3] = Math.max(bounds[3], p[1]); return p; };
    const proj = (p) => track(P3(...p));

    // ---- Geometry (as the v1 draft)
    const TH = 10.8, LEAN = 1.3;
    const tX = (s) => LEAN * (2 * s - s * s);
    const tR = (s) => 0.2 + 0.06 * (1 - s) + 0.16 * Math.pow(Math.max(0, 1 - s * 14), 2);
    const C = [tX(1), 0, TH + 0.25];
    const NF = 12, a0 = r() * TAU;
    const fronds = Array.from({ length: NF }, (_, i) => ({
        th: a0 + i * TAU / NF + (r() - 0.5) * 0.35, L: 4.0 + r() * 1.1, e: 0.2 + r() * 0.65, droop: 0.6 + r() * 0.3, w: 0.95 + r() * 0.2
    }));
    const spine = (fr, t) => {
        const d = 0.15 + fr.L * t * (1 - 0.1 * t), z = fr.L * (fr.e * t - 0.85 * t * t);
        return [C[0] + Math.cos(fr.th) * d, C[1] + Math.sin(fr.th) * d, C[2] + z];
    };
    const tangent = (fr, t) => v3.norm([Math.cos(fr.th) * (1 - 0.2 * t), Math.sin(fr.th) * (1 - 0.2 * t), fr.e - 1.7 * t]);
    const sideOf = (fr) => [-Math.sin(fr.th), Math.cos(fr.th), 0];
    const wl = (t) => 0.9 * Math.pow(Math.sin(Math.PI * clamp(0.06 + 0.97 * t, 0, 1)), 0.65) * clamp((t - 0.06) / 0.12, 0, 1);
    const leaf = (fr, t, sg) => v3.mul(v3.norm(v3.add(v3.mul(sideOf(fr), sg * 0.8), v3.mul(tangent(fr, t), 0.6), [0, 0, -fr.droop])), wl(t) * fr.w);
    // One side of a frond: out along the serrated leaflet edge, back along the rachis. Returns screen points,
    // each leaflet's midrib (rachis to tip), its lighting and whether the viewer sees its underside.
    function half(fr, sg, N) {
        const edge = [], ribs = [];
        for (let k = 0; k <= 2 * N; k++) {
            const t = 0.08 + 0.92 * k / (2 * N);
            const tip = k % 2 === 0;
            const p = v3.add(spine(fr, t), v3.mul(leaf(fr, t, sg), tip ? 1 : (N > 10 ? 0.16 : 0.45)));
            edge.push(p);
            if (tip && k > 0 && k < 2 * N) ribs.push([spine(fr, t), p]);
        }
        const back = [];
        for (let k = 16; k >= 0; k--) back.push(spine(fr, k / 16));
        const pts3 = [spine(fr, 0), ...edge, ...back];
        const n0 = v3.cross(tangent(fr, 0.5), leaf(fr, 0.5, sg));
        const nn = v3.norm(n0[2] < 0 ? v3.mul(n0, -1) : n0);
        const b = v3.dot(nn, SUN_DIR), under = v3.dot(nn, CAM_DIR) < 0;
        const depth = pts3.reduce((a, p) => a + v3.dot(p, CAM_DIR), 0) / pts3.length;
        return { pts: pts3.map(proj), ribs: ribs.map(([a, q]) => [proj(a), proj(q)]), b, under, depth };
    }
    const toneOf = (h) => h.under ? pal.frondUnder : h.b > 0.55 ? pal.frondLit : h.b > 0.22 ? pal.frondMid : pal.frondShade;
    const nuts = [[-0.3, -0.3, -0.55], [0.25, -0.35, -0.6], [-0.02, -0.55, -0.85], [0.45, -0.05, -0.45], [-0.45, 0.0, -0.45]]
        .map(o => { const p = v3.add(C, o); return { p, depth: v3.dot(p, CAM_DIR) + 2.2 }; });

    // ---- Trunk: a ribbon along the leaning centerline.
    const K = 40;
    const tPts = Array.from({ length: K + 1 }, (_, k) => [tX(k / K), -TH * k / K]);
    const tWs = tPts.map((_, k) => 2 * tR(k / K));
    const side = [1, 0];
    const tOutline = polyD(band(tPts, tWs, -0.5, 0.5, side)) ;
    const tShade = polyD(band(tPts, tWs, 0.12, 0.5, side));
    const tLit = polyD(band(tPts, tWs, -0.42, -0.12, side));
    const ringsAt = (step, rr) => {
        const out = [];
        for (let z = 0.45; z < TH - 0.35; z += step * (0.85 + rr() * 0.3)) {
            const sv = z / TH, x = tX(sv), rad = tR(sv) * 0.98;
            out.push(taperStroke(bezier([x - rad, -z], [x - rad * 0.3, -z + 0.07], [x + rad * 0.3, -z + 0.07], [x + rad, -z], 6), 0.035 + rr() * 0.02, (q) => Math.sin(Math.PI * q) ** 0.5 * (0.5 + q * 0.8)));
        }
        return out;
    };
    const rings0 = ringsAt(0.3, r);
    const rings1 = ringsAt(0.6, r);
    const trunkHatch = hatch(r, { inside: [band(tPts, tWs, 0.15, 0.5, side)], angle: -0.95, spacing: 0.1, drop: 0.2, minLen: 0.05 });
    // Old frond bases (boots) under the crown and the crown's heart.
    const bootsAt = [[-0.2, TH - 0.35], [0.12, TH - 0.2], [-0.05, TH - 0.6], [0.2, TH - 0.5], [-0.28, TH - 0.15]].map(([dx, z]) => {
        const p = P3(C[0] + dx, 0, z);
        return [[p[0] - 0.15, p[1]], [p[0] + 0.02, p[1] + 0.42], [p[0] + 0.17, p[1] - 0.02]];
    });
    const heart = P3(C[0], 0, C[2] - 0.25);

    // ---- Close-up extras (own stream): fibres between the rings, a few cracks in the boots.
    const r3 = rng(9131);
    const rings3 = ringsAt(0.15, r3);
    const fibres = [];
    for (let k = 0; k < 160; k++) {
        const z = 0.4 + r3() * (TH - 0.9), sv = z / TH, x = tX(sv), rad = tR(sv);
        const u = -0.85 + r3() * 1.7, len = 0.05 + r3() * 0.06;
        fibres.push(taperStroke([[x + u * rad, -z], [x + u * rad + 0.005, -z - len / 2], [x + u * rad, -z - len]], 0.014));
    }

    function trunkSvg(level, close) {
        const lw = [0.04, 0.09, 0.18][level], sh = [[0.05, 0.05], [0.1, 0.1], [0.18, 0.18]][level];
        let s = `<path d="${tOutline}" fill="${INK}" stroke="${INK}" stroke-width="${f(lw * 2)}"/><path d="${tOutline}" transform="${tr(sh)}" fill="${INK}"/>`;
        s += `<path d="${tOutline}" fill="${pal.trunkMid}"/><path d="${tShade}" fill="${pal.trunkShade}"/>`;
        if (level < 2) s += `<path d="${tLit}" fill="${pal.trunkLit}"/>`;
        if (level < 2) s += `<path d="${(close ? rings3 : level === 0 ? rings0 : rings1).join("")}" fill="${pal.ring}" opacity="${level === 0 ? 0.75 : 0.6}"/>`;
        if (level === 0) s += `<path d="${segsD(trunkHatch)}" fill="none" stroke="${INK}" stroke-width=".022" opacity=".55"/>`;
        if (close) s += `<path d="${fibres.join("")}" fill="${INK}" opacity=".4"/>`;
        s += "\n";
        if (level < 2) {
            const bootD = bootsAt.map(polyD).join("");
            s += `<path d="${bootD}" fill="${pal.boot}" stroke="${INK}" stroke-width="${f(lw)}"/>`;
            if (level === 0) s += `<path d="${bootsAt.map(b => lineD([b[0], [(b[0][0] + b[1][0]) / 2 + 0.02, (b[0][1] + b[1][1]) / 2]])).join("")}" fill="none" stroke="${pal.bootLit}" stroke-width=".03"/>`;
            s += "\n";
        }
        s += `<ellipse cx="${f(heart[0] + sh[0] * 0.6)}" cy="${f(heart[1] + sh[1] * 0.6)}" rx=".36" ry=".42" fill="${INK}"/>`;
        s += `<ellipse cx="${f(heart[0])}" cy="${f(heart[1])}" rx=".34" ry=".4" fill="${pal.boot}" stroke="${INK}" stroke-width="${f(lw)}"/>\n`;
        return s;
    }

    function lod(level, close = false) {
        const N = close ? 46 : [30, 14, 8][level];
        const lw = [0.02, 0.05, 0.11][level], sh = [[0.015, 0.02], [0.04, 0.05], [0.1, 0.12]][level];
        let s = trunkSvg(level, close), defs = "";
        const items = [];
        for (const fr of fronds) {
            const halves = [half(fr, 1, N), half(fr, -1, N)].sort((a, b) => a.depth - b.depth);
            items.push({ depth: v3.dot(spine(fr, 0.6), CAM_DIR), fr, halves });
        }
        for (const nut of nuts) items.push({ depth: nut.depth, nut });
        items.sort((a, b) => a.depth - b.depth);
        let hid = 0;
        for (const it of items) {
            if (it.nut) {
                const p = proj(it.nut.p), R = 0.2;
                s += `<circle cx="${f(p[0] + sh[0])}" cy="${f(p[1] + sh[1])}" r="${f(R)}" fill="${INK}"/>`;
                s += `<circle cx="${f(p[0])}" cy="${f(p[1])}" r="${f(R)}" fill="${pal.nut}" stroke="${INK}" stroke-width="${f(lw * 1.4)}"/>`;
                if (level < 2) {
                    s += `<path d="M${P([p[0] + R * 0.95, p[1] - R * 0.2])}A${f(R)} ${f(R)} 0 0 1 ${P([p[0] - R * 0.3, p[1] + R * 0.95])}Q${P([p[0] + R * 0.5, p[1] + R * 0.4])} ${P([p[0] + R * 0.95, p[1] - R * 0.2])}Z" fill="${pal.nutShade}"/>`;
                    s += `<ellipse cx="${f(p[0] - 0.07)}" cy="${f(p[1] - 0.08)}" rx=".07" ry=".05" fill="${pal.nutLit}"/>`;
                }
                s += "\n";
                continue;
            }
            for (const h of it.halves) {
                const id = `h${hid++}`;
                defs += `<path id="${id}" d="${polyD(h.pts)}"/>`;
                // ink round the half (heavier toward the lower-right), then its wash
                s += `<use href="#${id}" fill="${INK}" stroke="${INK}" stroke-width="${f(lw * 2)}"/><use href="#${id}" transform="${tr(sh)}" fill="${INK}"/>`;
                s += `<use href="#${id}" fill="${toneOf(h)}"/>`;
                if (level === 0) {
                    // leaflet midribs: inked on the shaded and under sides, pale on the lit side
                    const lit = !h.under && h.b > 0.55;
                    const d = h.ribs.map(([a, q]) => close ? taperStroke([a, [(a[0] + q[0]) / 2, (a[1] + q[1]) / 2], q], 0.022) : `M${P(a)}L${P(q)}`).join("");
                    if (close) s += `<path d="${d}" fill="${lit ? pal.frondGlint : INK}" opacity="${lit ? 0.7 : 0.45}"/>`;
                    else s += `<path d="${d}" fill="none" stroke="${lit ? pal.frondGlint : INK}" stroke-width="${lit ? 0.022 : 0.018}" opacity="${lit ? 0.6 : 0.4}"/>`;
                }
            }
            if (level < 2) {
                const rib = Array.from({ length: 17 }, (_, k) => proj(spine(it.fr, k / 16)));
                const under = it.halves[1].under;
                s += `<path d="${taperStroke(rib, level === 0 ? 0.085 : 0.11, (q) => 1 - q * 0.75)}" fill="${under ? pal.ribShade : pal.rib}" stroke="${INK}" stroke-width="${f(level === 0 ? 0.012 : 0.02)}" stroke-opacity=".6"/>`;
            }
            s += "\n";
        }
        return close ? doc(cClose, s, defs) : doc(c, s, defs);
    }

    // Cast shadow (as the v1 draft): each frond's outline and the trunk's band thrown by the shared sun.
    function shadow() {
        const defs = `<radialGradient id="ag"><stop offset="0" stop-color="#000" stop-opacity="1"/><stop offset="1" stop-color="#000" stop-opacity="0"/></radialGradient>`;
        const perp = [0.707, -0.354];
        const A = [], B = [];
        for (let k = 0; k <= 20; k++) {
            const sv = k / 20, rad = tR(sv) * 0.9, p = SUN3(tX(sv), 0, TH * sv);
            A.push([p[0] + perp[0] * rad, p[1] + perp[1] * rad]); B.push([p[0] - perp[0] * rad, p[1] - perp[1] * rad]);
        }
        const bandD = polyD([...A, ...B.reverse()]);
        const sideD = (fr, sg) => {
            const out = [];
            for (let k = 0; k <= 16; k++) { const t = 0.08 + 0.92 * k / 16; out.push(v3.add(spine(fr, t), v3.mul(leaf(fr, t, sg), k % 2 ? 0.45 : 1))); }
            return out;
        };
        let fd = "";
        for (const fr of fronds) fd += polyD([spine(fr, 0), ...sideD(fr, 1), ...sideD(fr, -1).reverse()].map(p => track(SUN3(...p))));
        let s = `<g fill="#000" stroke="#000">`
            + [0.8, 0.68, 0.56, 0.45, 0.35, 0.25, 0.16, 0.08].map(w => `<path d="${fd}" opacity="0.07" stroke-width="${f(w)}"/>`).join("")
            + `<path d="${fd}" opacity="0.45" stroke="none"/>`
            + [0.3, 0.18, 0.08].map(w => `<path d="${bandD}" opacity="0.15" stroke-width="${f(w)}"/>`).join("")
            + `<path d="${bandD}" opacity="0.4" stroke="none"/></g>\n`;
        s += `<ellipse cx="0.1" cy="0.06" rx="0.65" ry="0.24" fill="url(#ag)"/>\n`;
        return doc(c, s, defs);
    }

    write(dir, { "close.svg": lod(0, true), "lod0.svg": lod(0), "lod1.svg": lod(1), "lod2.svg": lod(2), "shadow.svg": shadow() });
    const ext = [-c.ax / c.upm, -c.ay / c.upm, (c.w - c.ax) / c.upm, (c.h - c.ay) / c.upm];
    if (bounds[0] < ext[0] || bounds[1] < ext[1] || bounds[2] > ext[2] || bounds[3] > ext[3]) {
        console.warn(`palm-ink: drawing ${bounds.map(v => v.toFixed(2))} exceeds canvas ${ext.map(v => v.toFixed(2))}`);
    }
    writeJson(dir, {
        displayName: "Palm",
        description: "Coconut palm in ink and wash: 11 m tall with a slender, curving ringed trunk and a 9 m crown of arching fronds over a cluster of coconuts.",
        size: { width: 9, depth: 9, height: 11.5 },
        image: { width: c.w, height: c.h, unitsPerMeter: c.upm, anchor: [c.ax, c.ay] },
        lods: [{ file: "close.svg", minScreenPx: 360, scale: CLOSE_SCALE },
            { file: "lod0.svg", minScreenPx: 96 }, { file: "lod1.svg", minScreenPx: 24 }, { file: "lod2.svg", minScreenPx: 0 }],
        shadow: "shadow.svg",
        generator: null
    });
}

// ---------------------------------------------------------------- JUNGLE TREE, INK AND WASH
// The rainforest tree's design (23.5 m, broad layered umbrella crown, pale buttressed trunk, hanging lianas;
// same canvas and anchor as the v1 draft) built on the oak's ink-and-wash recipe: leaf masses with
// sub-clusters, light-dependent ink, three flat tones, hatching in the shade. Close-up level at 3x.
function jungleInk(dir) {
    const { INK, LIGHT, f, P, polyD, mix, clamp: cl, dot, scallopRing, ringD, ringPoly, hatch, segsD,
        bezier, band, alongLine, taperStroke, ellipseD, shadedArc } = ink;
    const c = { upm: 40, w: 1080, h: 1340, ax: 370, ay: 960 }; // x -9.25..17.75 m, y -24..9.5 m
    const CLOSE_SCALE = 3; // 120 px per meter
    const cClose = { upm: c.upm * CLOSE_SCALE, w: c.w * CLOSE_SCALE, h: c.h * CLOSE_SCALE, ax: c.ax * CLOSE_SCALE, ay: c.ay * CLOSE_SCALE };
    const r = rng(10457);
    // Deeper and cooler greens than the oak, and pale, smooth rainforest bark.
    const pal = {
        deep: "#122016", shade: "#26422b", mid: "#456b37", lit: "#6e9448", glint: "#b3c985",
        castWash: "#0b150d",
        barkLit: "#c6b99b", barkMid: "#988c73", barkShade: "#635847", lichen: "#7f8c58",
        vine: "#2c4428", vineLeaf: "#5a7f3e", vineLeafLit: "#7c9f51"
    };
    const tr = (v) => `translate(${f(v[0])} ${f(v[1])})`;
    const SY = 0.66; // an umbrella crown: masses flatter than the oak's

    // Leaf masses [x, y, R]: a broad, flattened umbrella in layers, plus two lower side clumps on their own limbs.
    // Painted top (back) to bottom (front), so each layer laps over the one behind it.
    const crownC = [0, -17], crownR = [8.5, 5];
    const spec = [
        [-3.6, -20.0, 3.0], [0.9, -20.8, 3.3], [4.9, -19.4, 2.8],
        [-6.2, -17.6, 2.5], [-2.0, -17.9, 3.2], [2.6, -17.6, 3.2], [6.4, -16.6, 2.4],
        [-4.2, -15.4, 2.6], [0.3, -15.0, 3.0], [4.4, -14.6, 2.5],
        [-5.0, -12.3, 1.9], [4.4, -11.8, 1.7]
    ];
    const masses = spec.map(([x, y, R]) => {
        R *= 0.96 + r() * 0.08;
        const p = [(x - crownC[0]) / crownR[0], (y - crownC[1]) / crownR[1]];
        return { x, y, R, light: cl(0.5 + 0.6 * dot(p, LIGHT), 0, 1) };
    }).sort((a, b) => a.y - b.y);

    masses.forEach((m, i) => {
        m.id = `m${i}`;
        m.ring = scallopRing(r, { cx: m.x, cy: m.y, R: m.R, sy: SY, size: 0.6 + m.R * 0.07, height: 0.26, irregular: 0.08 });
        m.poly = ringPoly(m.ring);
        const shift = [LIGHT[0] * m.R * 0.14, LIGHT[1] * m.R * 0.14];
        const step = 1.25;
        m.subs = [];
        for (let gy = -m.R; gy <= m.R; gy += step * 0.87) {
            for (let gx = -m.R + (Math.round(gy / step) % 2 ? step / 2 : 0); gx <= m.R; gx += step) {
                const x = gx + (r() - 0.5) * 0.5, y = gy + (r() - 0.5) * 0.45;
                if (Math.hypot(x, y) > m.R * 0.82) continue;
                const rel = [x / m.R, y * SY / m.R];
                const v = 0.5 + 0.55 * dot(rel, LIGHT) + 0.95 * (m.light - 0.5) + (r() - 0.5) * 0.16;
                const tone = v > 0.64 ? "lit" : v > 0.3 ? "mid" : "shade";
                const R = 0.62 + r() * 0.35;
                const ring = scallopRing(r, { cx: m.x + shift[0] + x, cy: m.y + shift[1] + y * SY, R, sy: SY + 0.1, size: 0.42, height: 0.3, irregular: 0.15 });
                m.subs.push({ ring, tone, x, y, R, poly: ringPoly(ring, 4) });
            }
        }
        const face = [LIGHT[0] * m.R * 0.25, LIGHT[1] * m.R * 0.25];
        m.subs.sort((a, b) => Math.hypot(b.x - face[0], b.y - face[1]) - Math.hypot(a.x - face[0], a.y - face[1]));
        for (const s of m.subs) {
            const arc = shadedArc(s.ring, -0.15);
            s.mark = arc && r() < 0.85 ? taperStroke(arc, s.tone === "lit" ? 0.055 : 0.065) : "";
        }
        // Hatching on the shaded rim of each mass and the underside of the umbrella.
        const q = [m.x + LIGHT[0] * m.R * 0.24, m.y + LIGHT[1] * m.R * 0.24];
        const core = ringPoly(scallopRing(r, { cx: q[0], cy: q[1], R: m.R * 0.78, sy: SY, size: 0.6 }));
        const bright = m.subs.filter(s => s.tone !== "shade").map(s => s.poly);
        m.hatch = m.light < 0.66 ? hatch(r, { inside: [m.poly], outside: [core, ...bright], angle: -0.95, spacing: 0.18, drop: 0.1 + m.light * 0.5 }) : [];
        const edge = ringPoly(scallopRing(r, { cx: m.x + LIGHT[0] * m.R * 0.1, cy: m.y + LIGHT[1] * m.R * 0.1, R: m.R * 0.92, sy: SY, size: 0.6 }));
        m.cross = m.light < 0.36 ? hatch(r, { inside: [m.poly], outside: [edge, ...bright], angle: 0.42, spacing: 0.2, drop: 0.25 }) : [];
        m.glints = [];
        for (const s of m.subs.filter(s => s.tone === "lit")) {
            if (r() < 0.45) continue;
            const p = [s.ring.cx + (r() - 0.6) * s.R * 0.8, s.ring.cy - r() * s.R * 0.35], k = 0.11 + r() * 0.06;
            m.glints.push(`M${P([p[0] - k, p[1] + k * 0.2])}Q${P([p[0], p[1] - k * 0.6])} ${P([p[0] + k, p[1] + k * 0.2])}`);
        }
    });
    const interior = scallopRing(r, { cx: 0, cy: -16.8, R: 6.6, sy: 0.45, size: 0.9 });
    const r2 = rng(1063);
    for (const m of masses) {
        const at = (amt) => [m.x + LIGHT[0] * m.R * amt, m.y + LIGHT[1] * m.R * amt];
        m.farMid = ringD(scallopRing(r2, { cx: at(0.2)[0], cy: at(0.2)[1], R: m.R * 0.76, sy: SY, size: 0.8, height: 0.3, irregular: 0.12 }));
        m.farLit = m.light > 0.3 ? ringD(scallopRing(r2, { cx: at(0.45)[0], cy: at(0.45)[1], R: m.R * (0.25 + m.light * 0.25), sy: SY, size: 0.7, height: 0.3 })) : "";
    }

    // Trunk, limbs and buttress fins: ribbons along curves, widths in meters. Painted in this order, so each
    // piece covers the base of the ones it grows from; the trunk last. The trunk ends where the middle limb
    // starts, at the same width and heading.
    const W = (w0, w1, flare = 0) => (t) => w0 + (w1 - w0) * t + flare * (1 - t) ** 5;
    const quad = (p0, q, p1, n) => bezier(p0, [p0[0] + (q[0] - p0[0]) * 2 / 3, p0[1] + (q[1] - p0[1]) * 2 / 3], [p1[0] + (q[0] - p1[0]) * 2 / 3, p1[1] + (q[1] - p1[1]) * 2 / 3], p1, n);
    const trunk = { pts: bezier([0, 0.2], [0.05, -3.5], [-0.05, -7.5], [0, -10.6], 18), w: W(1.6, 1.05), main: true };
    const limbs = [
        { pts: quad([-0.3, -10.2], [-2.3, -10.5], [-4.7, -12.0], 10), w: W(0.8, 0.28), main: true },
        { pts: quad([0.3, -10.4], [2.3, -10.4], [4.2, -11.5], 10), w: W(0.76, 0.26), main: true },
        { pts: quad([-0.32, -10.4], [-1.2, -12.8], [-2.6, -15.2], 12), w: W(0.9, 0.38), main: true },
        { pts: quad([0.32, -10.4], [1.3, -13.0], [2.6, -15.4], 12), w: W(0.9, 0.38), main: true },
        { pts: quad([0, -10.6], [0.05, -12.8], [0.3, -15.2], 12), w: W(1.05, 0.34), main: true },
        trunk
    ];
    // Buttress fins: thin planks of wood flaring from the trunk to the ground. West and east fins show their
    // south face with a narrow top edge (lit on the west fin, shaded on the east); the front fin comes toward
    // the viewer, showing a lit west face and a shaded east face. Inked together with the trunk as one outline.
    const fins = (() => {
        const west ="M-0.6 -3.7C-0.95 -1.4 -1.5 -0.1 -2.6 0.12Q-1.5 0.32 -0.5 0.26Z";
        const westTop = "M-0.6 -3.7C-0.95 -1.4 -1.5 -0.1 -2.6 0.12C-1.6 -0.12 -1.0 -1.1 -0.7 -3.3Z";
        const east = "M0.6 -3.5C0.98 -1.4 1.5 -0.3 2.45 0.14Q1.3 0.32 0.5 0.24Z";
        const eastTop = "M0.6 -3.5C0.98 -1.4 1.5 -0.3 2.45 0.14C1.45 -0.02 1.08 -1.2 0.72 -3.1Z";
        const front = "M-0.32 -2.7C-0.47 -1.5 -0.85 -0.45 -0.72 0.3L0.08 0.8L0.72 0.26C0.8 -0.45 0.47 -1.5 0.32 -2.7Z";
        const frontLit = "M-0.32 -2.7C-0.47 -1.5 -0.85 -0.45 -0.72 0.3L0.08 0.8L0.02 -2.7Z";
        const frontEdge = "M0.02 -2.7C0.02 -1.4 0.05 -0.2 0.08 0.8";
        const westPoly = [[-0.6, -3.7], ...bezier([-0.6, -3.7], [-0.95, -1.4], [-1.5, -0.1], [-2.6, 0.12], 10), [-0.5, 0.26]];
        const eastPoly = [[0.6, -3.5], ...bezier([0.6, -3.5], [0.98, -1.4], [1.5, -0.3], [2.45, 0.14], 10), [0.5, 0.24]];
        return { west, westTop, east, eastTop, front, frontLit, frontEdge, westPoly, eastPoly };
    })();
    const finHatch = hatch(r, { inside: [fins.eastPoly], angle: -0.95, spacing: 0.12, drop: 0.15, minLen: 0.06 });
    for (const L of limbs) {
        L.ws = L.pts.map((_, i) => L.w(i / (L.pts.length - 1)));
        L.side = [1, 0.15];
        L.outline = polyD(band(L.pts, L.ws, -0.5, 0.5, L.side));
        L.shade = polyD(band(L.pts, L.ws, 0.1, 0.5, L.side));
        L.litBand = polyD(band(L.pts, L.ws, -0.44, -0.16, L.side));
    }
    // Smooth bark: only a few long, faint furrows, and small moss patches (pal.lichen).
    for (const L of limbs) {
        const furrows = L.furrows = [];
        if (!L.main) continue;
        const frs = L === trunk ? [-0.28, 0.05, 0.3] : [0.2];
        for (const fr of frs) {
            let i = 1 + Math.floor(r() * 3);
            while (i < L.pts.length - 2) {
                const i1 = Math.min(L.pts.length - 1, i + 3 + Math.floor(r() * 5));
                const ph = r() * 6;
                furrows.push(taperStroke(alongLine(L.pts, L.ws, fr, i, i1, L.side, (j) => Math.sin(j * 0.9 + ph) * 0.03), fr > 0 ? 0.055 : 0.04));
                i = i1 + 2 + Math.floor(r() * 3);
            }
        }
    }
    const tn = ink.normals(trunk.pts, trunk.side);
    const lichen = [];
    for (let k = 0; k < 9; k++) {
        const i = 3 + Math.floor(r() * (trunk.pts.length - 5)), fr = -0.38 + r() * 0.45;
        const p = [trunk.pts[i][0] + tn[i][0] * trunk.ws[i] * fr, trunk.pts[i][1] + tn[i][1] * trunk.ws[i] * fr];
        lichen.push(ringD(scallopRing(r, { cx: p[0], cy: p[1], R: 0.09 + r() * 0.1, sy: 1.2, size: 0.08, height: 0.35, irregular: 0.3 })));
    }
    const trunkHatch = hatch(r, { inside: [band(trunk.pts, trunk.ws, 0.18, 0.5, trunk.side)], angle: -0.95, spacing: 0.13, drop: 0.15, minLen: 0.06 });

    // Lianas hanging from the crown: tapered stems with small pointed leaves, painted behind the masses so
    // their tops start hidden inside the crown.
    const vines = [[-2.8, -14.5, -2.5, -8.8, 0.3], [1.8, -14.4, 2.2, -7.4, -0.25], [5.6, -14.0, 5.9, -10.2, 0.2], [-5.6, -12.0, -5.4, -8.2, -0.2], [-1.0, -14.4, -1.1, -11.4, 0.15]];
    const leafDefs = `<path id="vl" d="${ink.leafD(r, { lobes: 0, width: 0.32 })}"/>`;
    const vinePaths = vines.map(([x0, y0, x1, y1, b]) => {
        const pts = quad([x0, y0], [(x0 + x1) / 2 + b, (y0 + y1) / 2], [x1, y1], 14);
        const leaves = { lit: [], dark: [] };
        for (let k = 2; k < pts.length; k++) {
            const sideSign = k % 2 ? -1 : 1, ang = Math.PI / 2 + sideSign * (0.7 + r() * 0.4);
            (sideSign < 0 ? leaves.lit : leaves.dark).push(ink.useAt("vl", pts[k][0], pts[k][1], ang, 0.26 + r() * 0.08));
        }
        return { stem: taperStroke(pts, 0.085, (q) => 0.4 + 0.6 * Math.sin(Math.PI * Math.min(1, q * 0.9 + 0.1))), leaves };
    });

    // ---- Close-up detail (own stream): big smooth glossy leaves on every cluster edge and the crown's rim,
    // finer hatching, and lichen and furrow detail on the bark.
    const r3 = rng(7351);
    const leafIds = ["jla", "jlb", "jlc"];
    const closeDefs = `<path id="jla" d="${ink.leafD(r3, { lobes: 0, width: 0.3 })}"/>`
        + `<path id="jlb" d="${ink.leafD(r3, { lobes: 0, width: 0.24 })}"/>`
        + `<path id="jlc" d="${ink.leafD(r3, { lobes: 0, width: 0.36 })}"/>`
        + `<path id="jvn" d="M0 0L0.85 0"/>`;
    const pickLeaf = () => leafIds[Math.floor(r3() * leafIds.length)];
    const leafTone = {
        lit: ["#93b65c", "#7a9d4b", "#5f8340", "#678a42"],
        mid: ["#61873f", "#4b6f36", "#3b5b2f", "#3e5f31"],
        shade: ["#3e6034", "#2f4c2c", "#233c23", "#1d331e"]
    };
    for (const m of masses) for (const s of m.subs) {
        const groups = [[], [], [], []], veins = [];
        for (const p of ringPoly(s.ring, 2)) {
            if (r3() < 0.5) continue;
            const nrm = ink.norm([p[0] - s.ring.cx, (p[1] - s.ring.cy) / (SY + 0.1)]);
            const facing = dot(nrm, LIGHT);
            const ang = Math.atan2(nrm[1], nrm[0]) + (r3() - 0.5) * 1.0, size = 0.34 + r3() * 0.14;
            const base = [p[0] - Math.cos(ang) * size * 0.55, p[1] - Math.sin(ang) * size * 0.55];
            groups[facing > 0.2 ? 0 : facing > -0.3 ? 1 : 2].push(ink.useAt(pickLeaf(), base[0], base[1], ang, size));
            if (facing > -0.1 && r3() < 0.5) veins.push(ink.useAt("jvn", base[0], base[1], ang, size));
        }
        for (let k = 0; k < 3; k++) {
            const a = r3() * Math.PI * 2, d = s.R * (0.1 + r3() * 0.45);
            const ang = 0.9 + (r3() - 0.5) * 2.0, size = 0.3 + r3() * 0.1; // hanging, turned toward the lower-right
            groups[3].push(ink.useAt(pickLeaf(), s.ring.cx + Math.cos(a) * d, s.ring.cy + Math.sin(a) * d, ang, size));
        }
        const tones = leafTone[s.tone];
        s.leafSvg = `<g stroke="${INK}" stroke-width="0.06" stroke-opacity="0.55">`
            + [3, 2, 1, 0].filter(g => groups[g].length).map(g => `<g fill="${tones[g]}">${groups[g].join("")}</g>`).join("") + "</g>"
            + (veins.length ? `<g fill="none" stroke="${s.tone === "lit" ? pal.glint : INK}" stroke-width="0.05" opacity="0.5">${veins.join("")}</g>` : "");
    }
    for (const m of masses) {
        const q = [m.x + LIGHT[0] * m.R * 0.24, m.y + LIGHT[1] * m.R * 0.24];
        const core = ringPoly(scallopRing(r3, { cx: q[0], cy: q[1], R: m.R * 0.78, sy: SY, size: 0.6 }));
        m.hatchClose = m.light < 0.66 ? hatch(r3, { inside: [m.poly], outside: [core], angle: -0.95, spacing: 0.1, drop: 0.2 + m.light * 0.5, minLen: 0.08 }) : [];
    }
    const fringe = { lit: [], mid: [], shade: [] };
    const blockers = masses.map(m => m.poly);
    masses.forEach((m, mi) => {
        for (const p of ringPoly(m.ring, 3)) {
            if (blockers.some((poly, j) => j !== mi && ink.inPoly(p, poly)) || r3() < 0.45) continue;
            const nrm = ink.norm([p[0] - m.x, (p[1] - m.y) / SY]);
            const facing = dot(nrm, LIGHT);
            const ang = Math.atan2(nrm[1], nrm[0]) + (r3() - 0.5) * 1.2, size = 0.34 + r3() * 0.12;
            const base = [p[0] - Math.cos(ang) * size * 0.4, p[1] - Math.sin(ang) * size * 0.4];
            fringe[facing > 0.25 ? "lit" : facing > -0.35 ? "mid" : "shade"].push(ink.useAt(pickLeaf(), base[0], base[1], ang, size));
        }
    });
    const fringeFill = { lit: "#85a852", mid: "#4b6f36", shade: "#24402a" };
    for (const m of masses) {
        const g = { lit: [], mid: [], shade: [] };
        for (const p of ringPoly(m.ring, 3)) {
            if (r3() < 0.35) continue;
            const nrm = ink.norm([p[0] - m.x, (p[1] - m.y) / SY]);
            const facing = dot(nrm, LIGHT);
            const ang = Math.atan2(nrm[1], nrm[0]) + (r3() - 0.5) * 1.1, size = 0.36 + r3() * 0.12;
            const base = [p[0] - Math.cos(ang) * size * 0.55, p[1] - Math.sin(ang) * size * 0.55];
            g[facing > 0.3 ? "lit" : facing > -0.25 ? "mid" : "shade"].push(ink.useAt(pickLeaf(), base[0], base[1], ang, size));
        }
        const fills = { lit: mix(pal.shade, pal.mid, 0.4 + m.light * 0.6), mid: mix(pal.deep, pal.shade, 0.5 + m.light), shade: mix(pal.deep, pal.shade, 0.25 + m.light * 0.6) };
        m.rimLeaves = `<g stroke="${INK}" stroke-width="0.06" stroke-opacity="0.6">`
            + Object.entries(g).filter(([, u]) => u.length).map(([t, u]) => `<g fill="${fills[t]}">${u.join("")}</g>`).join("") + "</g>";
    }
    const fine = [];
    for (const L of limbs.filter(l => l.main)) {
        const frs = L === trunk ? [-0.4, -0.15, 0.15, 0.4] : [-0.25, 0.3];
        for (const fr of frs) {
            let i = Math.floor(r3() * 3);
            while (i < L.pts.length - 2) {
                const i1 = Math.min(L.pts.length - 1, i + 1 + Math.floor(r3() * 3));
                const ph = r3() * 6;
                fine.push(taperStroke(alongLine(L.pts, L.ws, fr, i, i1, L.side, (j) => Math.sin(j * 1.7 + ph) * 0.02), fr > 0.1 ? 0.03 : 0.022));
                i = i1 + 2 + Math.floor(r3() * 3);
            }
        }
    }
    const lichenDots = [];
    for (let k = 0; k < 60; k++) {
        const i = 2 + Math.floor(r3() * (trunk.pts.length - 4)), fr = -0.42 + r3() * 0.55;
        const p = [trunk.pts[i][0] + tn[i][0] * trunk.ws[i] * fr, trunk.pts[i][1] + tn[i][1] * trunk.ws[i] * fr];
        lichenDots.push(ellipseD(p[0], p[1], 0.015 + r3() * 0.02, 0.015 + r3() * 0.02));
    }

    const useAll = `<use href="#ci"/>` + masses.map(m => `<use href="#${m.id}"/>`).join("");
    const defs = `<path id="ci" d="${ringD(interior)}"/>\n`
        + masses.map(m => `<path id="${m.id}" d="${ringD(m.ring)}"/><clipPath id="k${m.id}"><use href="#${m.id}"/></clipPath>`).join("\n")
        + `\n<clipPath id="crown">${useAll}</clipPath>\n` + leafDefs;
    const toneFill = { shade: pal.shade, mid: pal.mid, lit: pal.lit };

    function lod(level, close = false) {
        const lw = [0.06, 0.15, 0.34][level];
        const sh = [[0.08, 0.1], [0.17, 0.2], [0.3, 0.36]][level];
        let s = "";
        s += `<g fill="none" stroke="${INK}" stroke-width="${f(lw * 2)}">${useAll}</g>\n`;
        if (close) {
            s += `<g stroke="${INK}" stroke-width="0.08">`
                + Object.entries(fringe).map(([t, uses]) => `<g fill="${fringeFill[t]}">${uses.join("")}</g>`).join("") + "</g>\n";
        }
        s += `<use href="#ci" fill="${pal.deep}"/>\n`;
        const finD = [fins.west, fins.east, fins.front];
        s += `<g fill="${INK}" stroke="${INK}" stroke-width="${f(lw * 2)}">`
            + limbs.map(L => `<path d="${L.outline}"/><path transform="${tr([sh[0] * 0.8, sh[1] * 0.3])}" d="${L.outline}"/>`).join("")
            + finD.map(d => `<path d="${d}"/><path transform="${tr([sh[0] * 0.8, sh[1] * 0.3])}" d="${d}"/>`).join("") + "</g>\n";
        for (const L of limbs) {
            s += `<path d="${L.outline}" fill="${pal.barkMid}"/><path d="${L.shade}" fill="${pal.barkShade}"/>`;
            if (level < 2) s += `<path d="${L.litBand}" fill="${pal.barkLit}"/>`;
            if (level === 0 && L.furrows.length) s += `<path d="${L.furrows.join("")}" fill="${INK}" opacity="0.6"/>`;
            s += "\n";
        }
        if (level === 0) {
            s += `<path d="${segsD(trunkHatch)}" fill="none" stroke="${INK}" stroke-width="0.035" opacity="0.6"/>\n`;
            s += `<path d="${lichen.join("")}" fill="${pal.lichen}" opacity=".75" stroke="${INK}" stroke-width=".015" stroke-opacity=".45"/>\n`;
        }
        // buttress fins, in front of the trunk's foot
        s += `<path d="${fins.west}" fill="${pal.barkMid}"/><path d="${fins.east}" fill="${pal.barkShade}"/>`;
        if (level < 2) s += `<path d="${fins.westTop}" fill="${pal.barkLit}"/><path d="${fins.eastTop}" fill="${pal.barkMid}"/>`;
        if (level === 0) s += `<path d="${segsD(finHatch)}" fill="none" stroke="${INK}" stroke-width="0.03" opacity="0.5"/>`;
        s += `<path d="${fins.front}" fill="${pal.barkShade}"/><path d="${fins.frontLit}" fill="${level < 2 ? pal.barkLit : pal.barkMid}"/>`;
        s += `<path d="${fins.frontEdge}" fill="none" stroke="${INK}" stroke-width="${f(lw * 0.8)}" opacity=".7"/>\n`;
        if (close) s += `<path d="${fine.join("")}" fill="${INK}" opacity="0.45"/><path d="${lichenDots.join("")}" fill="${pal.lichen}" opacity=".7"/>\n`;
        // lianas, behind the crown
        if (level < 2) {
            s += `<path d="${vinePaths.map(v => v.stem).join("")}" fill="${pal.vine}" stroke="${INK}" stroke-width="${f(level === 0 ? 0.02 : 0.04)}"/>`;
            if (level === 0) {
                s += `<g stroke="${INK}" stroke-width=".06" stroke-opacity=".6"><g fill="${pal.vineLeaf}">${vinePaths.map(v => v.leaves.dark.join("")).join("")}</g>`
                    + `<g fill="${pal.vineLeafLit}">${vinePaths.map(v => v.leaves.lit.join("")).join("")}</g></g>`;
            }
            s += "\n";
        }
        s += `<use href="#ci" fill="${pal.deep}" opacity="0.55"/>\n`;
        for (const m of masses) {
            if (level < 2) s += `<g clip-path="url(#crown)"><use href="#${m.id}" transform="${tr([0.3, 0.42])}" fill="${pal.castWash}" opacity="0.45"/></g>`;
            s += `<use href="#${m.id}" transform="${tr(sh)}" fill="${INK}"/>`;
            s += `<use href="#${m.id}" fill="${mix(pal.deep, pal.shade, 0.4 + m.light)}"/>`;
            if (close) s += m.rimLeaves;
            if (level < 2) {
                s += `<g clip-path="url(#k${m.id})">`;
                let run = null, d = "";
                const flush = () => { if (run) s += `<path d="${d}" fill="${toneFill[run]}"/>`; d = ""; };
                for (const sub of m.subs) {
                    if (close) {
                        s += `<path d="${ringD(sub.ring)}" fill="${toneFill[sub.tone]}"/>${sub.leafSvg}`;
                        if (sub.mark) s += `<path d="${sub.mark}" fill="${INK}" opacity="0.85"/>`;
                        continue;
                    }
                    if (sub.tone !== run) { flush(); run = sub.tone; }
                    d += ringD(sub.ring);
                    if (level === 0 && sub.mark) { flush(); s += `<path d="${sub.mark}" fill="${INK}" opacity="0.85"/>`; run = null; }
                }
                flush();
                s += "</g>";
            } else {
                s += `<g clip-path="url(#k${m.id})"><path d="${m.farMid}" fill="${pal.mid}"/>`
                    + (m.farLit ? `<path d="${m.farLit}" fill="${pal.lit}"/>` : "") + "</g>";
            }
            if (close) {
                if (m.hatchClose.length) s += `<path d="${segsD(m.hatchClose)}" fill="none" stroke="${INK}" stroke-width="0.022" opacity="0.6"/>`;
                if (m.cross.length) s += `<path d="${segsD(m.cross)}" fill="none" stroke="${INK}" stroke-width="0.02" opacity="0.5"/>`;
            } else if (level === 0) {
                if (m.hatch.length) s += `<path d="${segsD(m.hatch)}" fill="none" stroke="${INK}" stroke-width="0.036" opacity="0.7"/>`;
                if (m.cross.length) s += `<path d="${segsD(m.cross)}" fill="none" stroke="${INK}" stroke-width="0.032" opacity="0.6"/>`;
                if (m.glints.length) s += `<path d="${m.glints.join("")}" fill="none" stroke="${pal.glint}" stroke-width="0.06"/>`;
            }
            s += "\n";
        }
        return close ? doc(cClose, s, defs + "\n" + closeDefs) : doc(c, s, defs);
    }

    // Cast shadow: each leaf mass projected by the shared sun (0.5 h right, 0.25 h down), plus the trunk as a
    // chain of ellipses, in many faint growing layers for a soft edge without banding.
    function shadow() {
        const blobs = masses.map(m => ({ x: m.x - 0.5 * m.y, y: -0.25 * m.y, rx: m.R * 0.92, ry: m.R * 0.5 }));
        for (let h = 0.3; h <= 11; h += 0.5) blobs.push({ x: 0.5 * h, y: 0.25 * h, rx: 0.8, ry: 0.5 });
        const layers = 20;
        let s = "";
        for (let i = 0; i < layers; i++) {
            const g = -0.45 + (i / (layers - 1)) * 1.0;
            const d = blobs.map(e => ellipseD(e.x, e.y, Math.max(0.08, e.rx + g * (e.rx < 1 ? 0.5 : 1)), Math.max(0.06, e.ry + g * (e.rx < 1 ? 0.35 : 0.6)))).join("");
            s += `<path d="${d}" fill="#000" fill-opacity="0.085"/>\n`;
        }
        s += `<ellipse cx="0.2" cy="0.15" rx="2.8" ry="0.85" fill="url(#ag)"/>\n`;
        const defs2 = `<radialGradient id="ag"><stop offset="0" stop-color="#000" stop-opacity="0.9"/><stop offset="1" stop-color="#000" stop-opacity="0"/></radialGradient>`;
        return doc(c, s, defs2);
    }

    write(dir, { "close.svg": lod(0, true), "lod0.svg": lod(0), "lod1.svg": lod(1), "lod2.svg": lod(2), "shadow.svg": shadow() });
    writeJson(dir, {
        displayName: "Jungle",
        description: "Tall rainforest tree in ink and wash: 23 m with a broad, layered umbrella crown, pale buttressed trunk and hanging lianas.",
        size: { width: 17, depth: 17, height: 23.5 },
        image: { width: c.w, height: c.h, unitsPerMeter: c.upm, anchor: [c.ax, c.ay] },
        lods: [{ file: "close.svg", minScreenPx: 360, scale: CLOSE_SCALE },
            { file: "lod0.svg", minScreenPx: 96 }, { file: "lod1.svg", minScreenPx: 24 }, { file: "lod2.svg", minScreenPx: 0 }],
        shadow: "shadow.svg",
        generator: null
    });
}

// ---------------------------------------------------------------- TREE KIT (2026-12-08)
// Shared by the trees drawn on 2026-12-08: pine, birch, willow, cherry blossom, dead, gnarled and stump.
// Same recipe as the oak (ASSET_GUIDE.md section 5a); these only save repeating the plumbing.
const SHADE_SIDE = [0.6, 0.8]; // a ribbon's + side faces away from the light, so shade bands go there
const closeOf = (c, k) => ({ upm: c.upm * k, w: c.w * k, h: c.h * k, ax: c.ax * k, ay: c.ay * k });
function boundsOf() {
    const b = [Infinity, Infinity, -Infinity, -Infinity];
    const t = (p) => { b[0] = Math.min(b[0], p[0]); b[1] = Math.min(b[1], p[1]); b[2] = Math.max(b[2], p[0]); b[3] = Math.max(b[3], p[1]); return p; };
    t.b = b;
    return t;
}
// Warn when the drawing (or its shadow) runs off the canvas.
function canvasCheck(name, c, b) {
    const ext = [-c.ax / c.upm, -c.ay / c.upm, (c.w - c.ax) / c.upm, (c.h - c.ay) / c.upm];
    const msg = `drawing ${b.map(v => v.toFixed(2)).join(",")} canvas ${ext.map(v => v.toFixed(2)).join(",")}`;
    if (b[0] < ext[0] || b[1] < ext[1] || b[2] > ext[2] || b[3] > ext[3]) console.warn(`${name}: ${msg} EXCEEDS`);
    else if (argv.includes("--bounds")) console.log(`${name}: ${msg}`);
}
// Writes the five files and asset.json of a four-level tree. px = the minScreenPx of close, LOD0 and LOD1.
function writeTree(dir, c, closeScale, files, fields, px = [360, 96, 24]) {
    write(dir, files);
    writeJson(dir, {
        ...fields,
        image: { width: c.w, height: c.h, unitsPerMeter: c.upm, anchor: [c.ax, c.ay] },
        lods: [{ file: "close.svg", minScreenPx: px[0], scale: closeScale },
            { file: "lod0.svg", minScreenPx: px[1] }, { file: "lod1.svg", minScreenPx: px[2] }, { file: "lod2.svg", minScreenPx: 0 }],
        shadow: "shadow.svg",
        generator: null
    });
}
// A soft cast shadow from one path of shapes (all wound clockwise, so overlaps don't double): a solid core
// plus faint strokes of decreasing width round it.
// The path is defined once and reused, so the file stays small.
function softShadow(d, core = 0.42, widths = [0.9, 0.75, 0.6, 0.47, 0.36, 0.26, 0.17, 0.09], step = 0.06) {
    return `<defs><path id="sd" d="${d}"/></defs><g fill="#000" stroke="#000">`
        + widths.map(w => `<use href="#sd" opacity="${step}" stroke-width="${ink.f(w)}"/>`).join("")
        + `<use href="#sd" opacity="${core}" stroke="none"/></g>\n`;
}
const contactShadow = (rx, ry, cx = 0.15, cy = 0.08) =>
    `<ellipse cx="${ink.f(cx)}" cy="${ink.f(cy)}" rx="${ink.f(rx)}" ry="${ink.f(ry)}" fill="url(#ag)"/>\n`;
const AG_DEFS = `<radialGradient id="ag"><stop offset="0" stop-color="#000" stop-opacity="0.85"/><stop offset="1" stop-color="#000" stop-opacity="0"/></radialGradient>`;

// Wood as ribbons (trunks, limbs, roots). Each limb: { pts, w: (t) => width, ... }. Adds ws, outline, shade and
// lit band, with the shade on the side away from the light whichever way the limb runs.
function woodRibbons(limbs) {
    for (const L of limbs) {
        L.ws = L.pts.map((_, i) => L.w(i / (L.pts.length - 1)));
        L.side = L.side || SHADE_SIDE;
        L.outline = ink.polyD(ink.band(L.pts, L.ws, -0.5, 0.5, L.side));
        L.shadeBand = ink.polyD(ink.band(L.pts, L.ws, L.shadeFrom ?? 0.1, 0.5, L.side));
        L.litBand = ink.polyD(ink.band(L.pts, L.ws, -0.44, L.litTo ?? -0.14, L.side));
    }
    return limbs;
}
// Broken, tapered strokes along a ribbon at the given width fractions (bark furrows, grain).
function woodFurrows(r, L, fracs, { len = [2, 4], gap = [1, 2], wob = 0.03, width = (fr) => fr > 0 ? 0.06 : 0.042, freq = 1.3 } = {}) {
    const out = [];
    for (const fr of fracs) {
        let i = Math.floor(r() * 3);
        while (i < L.pts.length - 2) {
            const i1 = Math.min(L.pts.length - 1, i + len[0] + Math.floor(r() * (len[1] - len[0] + 1)));
            const ph = r() * 6;
            out.push(ink.taperStroke(ink.alongLine(L.pts, L.ws, fr, i, i1, L.side, (j) => Math.sin(j * freq + ph) * wob), width(fr)));
            i = i1 + gap[0] + Math.floor(r() * (gap[1] - gap[0] + 1));
        }
    }
    return out;
}
// Point on a ribbon at centerline index i (fractional allowed) and width fraction fr.
function woodAt(L, i, fr) {
    const k = Math.max(0, Math.min(L.pts.length - 1, Math.round(i)));
    const ns = L._ns || (L._ns = ink.normals(L.pts, L.side));
    return [L.pts[k][0] + ns[k][0] * L.ws[k] * fr, L.pts[k][1] + ns[k][1] * L.ws[k] * fr];
}

// ---------------------------------------------------------------- FOLIAGE KIT (2026-12-08)
// The oak's crown recipe (leaf masses filled with toned sub-clusters, an ink mark under each cluster, hatching
// in the shade, glints; close-up leaves round every cluster edge and the crown's rim) with its numbers as
// options, so each tree can shape its own crown. spec = [[x, y, R, extra?], ...]; o = options:
//   prefix (ids), crownC/crownR (for light), SY, step (sub-cluster grid), subR [min, max], subSize, subSY,
//   massSize(m), massHeight, massIrregular, hatchSpacing, crossBelow, glintP, markP, order(a, b)
function foliageKit(r, spec, o) {
    const { LIGHT, P, dot, clamp: cl, scallopRing, ringPoly, shadedArc, taperStroke, hatch } = ink;
    const SY = o.SY ?? 0.92;
    const masses = spec.map(([x, y, R, extra = {}]) => {
        R *= 0.96 + r() * 0.08;
        const p = [(x - o.crownC[0]) / o.crownR[0], (y - o.crownC[1]) / o.crownR[1]];
        return { x, y, R, ...extra, light: cl(0.5 + 0.6 * dot(p, LIGHT) + (extra.light ?? 0), 0, 1), depth: Math.hypot(p[0], p[1]) };
    }).sort(o.order || ((a, b) => b.depth - a.depth));
    masses.forEach((m, i) => {
        m.id = `${o.prefix}${i}`;
        m.sy = m.sy ?? SY;
        m.ring = (o.ring || scallopRing)(r, { cx: m.x, cy: m.y, R: m.R, sy: m.sy, size: o.massSize ? o.massSize(m) : 0.5 + m.R * 0.06, height: o.massHeight ?? 0.27, irregular: o.massIrregular ?? 0.09 });
        m.poly = ringPoly(m.ring);
        const shift = [LIGHT[0] * m.R * 0.14, LIGHT[1] * m.R * 0.14];
        const step = o.step ?? 0.95;
        m.subs = [];
        for (let gy = -m.R; gy <= m.R; gy += step * 0.87) {
            for (let gx = -m.R + (Math.round(gy / step) % 2 ? step / 2 : 0); gx <= m.R; gx += step) {
                const x = gx + (r() - 0.5) * step * 0.47, y = gy + (r() - 0.5) * step * 0.42;
                if (Math.hypot(x, y / m.sy) > m.R * 0.8) continue;
                const rel = [x / m.R, y / m.R];
                const v = 0.5 + 0.55 * dot(rel, LIGHT) + 0.95 * (m.light - 0.5) + (r() - 0.5) * 0.16;
                const tone = v > 0.64 ? "lit" : v > 0.3 ? "mid" : "shade";
                const R = o.subR[0] + r() * (o.subR[1] - o.subR[0]);
                const ring = (o.subRing || scallopRing)(r, { cx: m.x + shift[0] + x, cy: m.y + shift[1] + y * m.sy, R, sy: o.subSY ?? m.sy, size: o.subSize ?? 0.34, height: 0.3, irregular: 0.15 });
                m.subs.push({ ring, tone, x, y, R, poly: ringPoly(ring, 4) });
            }
        }
        const face = [LIGHT[0] * m.R * 0.25, LIGHT[1] * m.R * 0.25];
        m.subs.sort((a, b) => Math.hypot(b.x - face[0], b.y - face[1]) - Math.hypot(a.x - face[0], a.y - face[1]));
        for (const s of m.subs) {
            const arc = shadedArc(s.ring, -0.15, o.markPer ?? 5);
            s.mark = arc && r() < (o.markP ?? 0.85) ? taperStroke(arc, (s.tone === "lit" ? 0.045 : 0.055) * (o.markScale ?? 1)) : "";
        }
        const q = [m.x + LIGHT[0] * m.R * 0.24, m.y + LIGHT[1] * m.R * 0.24];
        const core = ringPoly(scallopRing(r, { cx: q[0], cy: q[1], R: m.R * 0.78, sy: m.sy, size: 0.5 }));
        const bright = m.subs.filter(s => s.tone !== "shade").map(s => s.poly);
        m.hatch = m.light < 0.62 ? hatch(r, { inside: [m.poly], outside: [core, ...bright], angle: -0.95, spacing: o.hatchSpacing ?? 0.16, drop: 0.1 + m.light * 0.55 }) : [];
        const edge = ringPoly(scallopRing(r, { cx: m.x + LIGHT[0] * m.R * 0.1, cy: m.y + LIGHT[1] * m.R * 0.1, R: m.R * 0.92, sy: m.sy, size: 0.5 }));
        m.cross = m.light < (o.crossBelow ?? 0.32) ? hatch(r, { inside: [m.poly], outside: [edge, ...bright], angle: 0.42, spacing: (o.hatchSpacing ?? 0.16) + 0.02, drop: 0.25 }) : [];
        m.glints = [];
        for (const s of m.subs.filter(s => s.tone === "lit")) {
            if (r() > (o.glintP ?? 0.55)) continue;
            const p = [s.ring.cx + (r() - 0.6) * s.R * 0.8, s.ring.cy - r() * s.R * 0.4], k = (0.09 + r() * 0.05) * (o.glintScale ?? 1);
            m.glints.push(`M${P([p[0] - k, p[1] + k * 0.2])}Q${P([p[0], p[1] - k * 0.6])} ${P([p[0] + k, p[1] + k * 0.2])}`);
        }
    });
    // Far-zoom (LOD2) tones: one mid and one lit patch per mass, from their own stream.
    const r2 = rng(o.farSeed ?? 991);
    for (const m of masses) {
        const at = (amt) => [m.x + LIGHT[0] * m.R * amt, m.y + LIGHT[1] * m.R * amt];
        m.farMid = ink.ringD(scallopRing(r2, { cx: at(0.2)[0], cy: at(0.2)[1], R: m.R * 0.76, sy: m.sy, size: 0.7, height: 0.3, irregular: 0.12 }));
        m.farLit = m.light > 0.3 ? ink.ringD(scallopRing(r2, { cx: at(0.45)[0], cy: at(0.45)[1], R: m.R * (0.25 + m.light * 0.25), sy: m.sy, size: 0.6, height: 0.3 })) : "";
    }
    return masses;
}
// Close-up decoration of a crown made by foliageKit: leaves (any <defs> shapes) round every cluster's edge
// and a few inside it, finer hatching, and a leafy fringe on each mass and on the crown's outline.
// c = { ids, tones: {lit|mid|shade: [facing, side, away, inside]}, size: [min, range], skip, inner, root,
//       veinId, veinTone(tone), rimFills(m), fringeFill, hatchSpacing, blockers }
function foliageClose(r3, masses, c) {
    const { LIGHT, dot, scallopRing, ringPoly, hatch, norm, useAt, mix, INK } = ink;
    const pick = () => c.ids[Math.floor(r3() * c.ids.length)];
    const sz = () => c.size[0] + r3() * c.size[1];
    for (const m of masses) for (const s of m.subs) {
        const groups = [[], [], [], []], veins = [];
        for (const p of ringPoly(s.ring, 2)) {
            if (r3() < (c.skip ?? 0.22)) continue;
            const nrm = norm([p[0] - s.ring.cx, (p[1] - s.ring.cy) / m.sy]);
            const facing = dot(nrm, LIGHT);
            const ang = (c.angle ? c.angle(nrm, r3) : Math.atan2(nrm[1], nrm[0]) + (r3() - 0.5) * 1.1), size = sz();
            const base = [p[0] - Math.cos(ang) * size * (c.root ?? 0.6), p[1] - Math.sin(ang) * size * (c.root ?? 0.6)];
            groups[facing > 0.2 ? 0 : facing > -0.3 ? 1 : 2].push(useAt(pick(), base[0], base[1], ang, size));
            if (c.veinId && facing > -0.1 && r3() < 0.4) veins.push(useAt(c.veinId, base[0], base[1], ang, size));
        }
        for (let k = 0; k < (c.inner ?? 4); k++) {
            const a = r3() * Math.PI * 2, d = s.R * (0.1 + r3() * 0.5);
            const ang = c.angle ? c.angle([Math.cos(a), Math.sin(a)], r3) : 0.6 + (r3() - 0.5) * 2.4;
            groups[3].push(useAt(pick(), s.ring.cx + Math.cos(a) * d, s.ring.cy + Math.sin(a) * d, ang, sz() * 0.92));
        }
        const tones = c.tones[s.tone];
        s.leafSvg = `<g stroke="${INK}" stroke-width="${c.strokeW ?? 0.07}" stroke-opacity="0.55">`
            + [3, 2, 1, 0].filter(g => groups[g].length).map(g => `<g fill="${tones[g]}">${groups[g].join("")}</g>`).join("") + "</g>"
            + (veins.length ? `<g fill="none" stroke="${c.veinTone ? c.veinTone(s.tone) : INK}" stroke-width="0.06" opacity="0.45">${veins.join("")}</g>` : "");
    }
    for (const m of masses) {
        const q = [m.x + LIGHT[0] * m.R * 0.24, m.y + LIGHT[1] * m.R * 0.24];
        const core = ringPoly(scallopRing(r3, { cx: q[0], cy: q[1], R: m.R * 0.78, sy: m.sy, size: 0.5 }));
        m.hatchClose = m.light < 0.62 ? hatch(r3, { inside: [m.poly], outside: [core], angle: -0.95, spacing: c.hatchSpacing ?? 0.085, drop: 0.2 + m.light * 0.5, minLen: 0.08 }) : [];
    }
    const blockers = c.blockers || masses.map(m => m.poly);
    for (const [mi, m] of masses.entries()) {
        // the crown's own outline: leaves poking out where no other mass covers it
        m.fringe = { lit: [], mid: [], shade: [] };
        for (const p of ringPoly(m.ring, 3)) {
            if (blockers.some((poly) => poly !== m.poly && ink.inPoly(p, poly)) || r3() < 0.4) continue;
            const nrm = norm([p[0] - m.x, (p[1] - m.y) / m.sy]);
            const facing = dot(nrm, LIGHT);
            const ang = c.angle ? c.angle(nrm, r3) : Math.atan2(nrm[1], nrm[0]) + (r3() - 0.5) * 1.3, size = sz();
            const base = [p[0] - Math.cos(ang) * size * 0.45, p[1] - Math.sin(ang) * size * 0.45];
            m.fringe[facing > 0.25 ? "lit" : facing > -0.35 ? "mid" : "shade"].push(useAt(pick(), base[0], base[1], ang, size));
        }
        // the mass's own edge, painted right after its wash
        const g = { lit: [], mid: [], shade: [] };
        for (const p of ringPoly(m.ring, 3)) {
            if (r3() < 0.3) continue;
            const nrm = norm([p[0] - m.x, (p[1] - m.y) / m.sy]);
            const facing = dot(nrm, LIGHT);
            const ang = c.angle ? c.angle(nrm, r3) : Math.atan2(nrm[1], nrm[0]) + (r3() - 0.5) * 1.2, size = sz() * 1.05;
            const base = [p[0] - Math.cos(ang) * size * 0.6, p[1] - Math.sin(ang) * size * 0.6];
            g[facing > 0.3 ? "lit" : facing > -0.25 ? "mid" : "shade"].push(useAt(pick(), base[0], base[1], ang, size));
        }
        const fills = c.rimFills(m);
        m.rimLeaves = `<g stroke="${INK}" stroke-width="${c.strokeW ?? 0.07}" stroke-opacity="0.6">`
            + Object.entries(g).filter(([, u]) => u.length).map(([t, u]) => `<g fill="${fills[t]}">${u.join("")}</g>`).join("") + "</g>";
    }
}
// <defs> for a set of masses: each mass's outline and its clip, plus one clip of all of them (`clipId`).
function foliageDefs(masses, clipId, extraUses = "") {
    return masses.map(m => `<path id="${m.id}" d="${ink.ringD(m.ring)}"/><clipPath id="k${m.id}"><use href="#${m.id}"/></clipPath>`).join("\n")
        + `\n<clipPath id="${clipId}">${extraUses}${masses.map(m => `<use href="#${m.id}"/>`).join("")}</clipPath>`;
}
// Paints a set of masses back to front at one level (0..2; close = LOD0 plus close-up detail). o = { pal:
// {deep, shade, mid, lit, glint, castWash}, lw, sh, clipId, cast: [dx, dy], fringeFill, strokeW }
function foliagePaint(masses, level, close, o) {
    const { INK, f, mix, segsD, ringD } = ink;
    const tr = (v) => `translate(${f(v[0])} ${f(v[1])})`;
    const pal = o.pal, lw = o.lw[level], sh = o.sh[level];
    const toneFill = { shade: pal.shade, mid: pal.mid, lit: pal.lit };
    let s = `<g fill="none" stroke="${INK}" stroke-width="${f(lw * 2)}">${masses.map(m => `<use href="#${m.id}"/>`).join("")}</g>\n`;
    if (close && o.fringeFill) {
        s += `<g stroke="${INK}" stroke-width="${o.strokeW ?? 0.09}">`
            + ["lit", "mid", "shade"].map(t => { const u = masses.map(m => m.fringe[t].join("")).join(""); return u ? `<g fill="${o.fringeFill[t]}">${u}</g>` : ""; }).join("") + "</g>\n";
    }
    for (const m of masses) {
        if (level < 2 && o.clipId) s += `<g clip-path="url(#${o.clipId})"><use href="#${m.id}" transform="${tr(o.cast ?? [0.26, 0.36])}" fill="${pal.castWash}" opacity="0.45"/></g>`;
        s += `<use href="#${m.id}" transform="${tr(sh)}" fill="${INK}"/>`;
        s += `<use href="#${m.id}" fill="${m.fill || mix(pal.deep, pal.shade, 0.4 + m.light)}"/>`;
        if (close) s += m.rimLeaves;
        if (level < 2) {
            s += `<g clip-path="url(#k${m.id})">`;
            let run = null, d = "";
            const flush = () => { if (run) s += `<path d="${d}" fill="${(m.toneFill || toneFill)[run]}"/>`; d = ""; };
            for (const sub of m.subs) {
                if (close) {
                    s += `<path d="${ringD(sub.ring)}" fill="${(m.toneFill || toneFill)[sub.tone]}"/>${sub.leafSvg}`;
                    if (sub.mark) s += `<path d="${sub.mark}" fill="${INK}" opacity="0.85"/>`;
                    continue;
                }
                if (sub.tone !== run) { flush(); run = sub.tone; }
                d += ringD(sub.ring);
                if (level === 0 && sub.mark) { flush(); s += `<path d="${sub.mark}" fill="${INK}" opacity="0.85"/>`; run = null; }
            }
            flush();
            s += "</g>";
        } else {
            s += `<g clip-path="url(#k${m.id})"><path d="${m.farMid}" fill="${(m.toneFill || toneFill).mid}"/>`
                + (m.farLit ? `<path d="${m.farLit}" fill="${(m.toneFill || toneFill).lit}"/>` : "") + "</g>";
        }
        if (close) {
            if (m.hatchClose.length) s += `<path d="${segsD(m.hatchClose)}" fill="none" stroke="${INK}" stroke-width="0.02" opacity="0.6"/>`;
            if (m.cross.length) s += `<path d="${segsD(m.cross)}" fill="none" stroke="${INK}" stroke-width="0.018" opacity="0.5"/>`;
        } else if (level === 0) {
            if (m.hatch.length) s += `<path d="${segsD(m.hatch)}" fill="none" stroke="${INK}" stroke-width="0.032" opacity="0.7"/>`;
            if (m.cross.length) s += `<path d="${segsD(m.cross)}" fill="none" stroke="${INK}" stroke-width="0.028" opacity="0.6"/>`;
            if (m.glints.length) s += `<path d="${m.glints.join("")}" fill="none" stroke="${pal.glint}" stroke-width="0.05"/>`;
        }
        s += "\n";
    }
    return s;
}
// Paints wood ribbons (woodRibbons) at one level: ink under all of them, then each one's washes in order.
// o = { pal: {lit, mid, shade}, lw, sh, extra(L, level) => svg after each ribbon's washes }
function woodPaint(limbs, level, o) {
    const { INK, f } = ink;
    const tr = (v) => `translate(${f(v[0])} ${f(v[1])})`;
    const lw = o.lw[level], sh = o.sh[level];
    let s = `<g fill="${INK}" stroke="${INK}" stroke-width="${f(lw * 2)}">`
        + limbs.map(L => `<path d="${L.outline}"/><path transform="${tr([sh[0] * 0.8, sh[1] * 0.3])}" d="${L.outline}"/>`).join("") + "</g>\n";
    for (const L of limbs) {
        const p = L.pal || o.pal;
        s += `<path d="${L.outline}" fill="${p.mid}"/><path d="${L.shadeBand}" fill="${p.shade}"/>`;
        if (level < 2) s += `<path d="${L.litBand}" fill="${p.lit}"/>`;
        if (o.extra) s += o.extra(L, level);
        s += "\n";
    }
    return s;
}

// ---------------------------------------------------------------- PINE (2026-12-08)
// A tall conifer: whorls of drooping needle sprays built in 3D around the trunk and lit by the shared sun, so
// each spray's tone comes from which way it faces. Each whorl is inked as one skirt (heavier toward the
// lower-right), each spray shows a dark underside lip, and every whorl throws a wash onto the one below.
// Close-up: combed needle tufts along every spray edge, hanging cones and plated bark.
function pineInk(dir) {
    const { INK, f, P, polyD, mix, hatch, segsD, taperStroke, bezier, clamp: cl, lerp, inPoly, clockwise } = ink;
    const c = { upm: 40, w: 640, h: 960, ax: 180, ay: 744 };
    const CLOSE = 3, cClose = closeOf(c, CLOSE);
    const r = rng(18211);
    const pal = {
        deep: "#15221a", under: "#1f3327", shade: "#2e4a37", mid: "#4a6d48", lit: "#759757", glint: "#b6cb8b",
        castWash: "#0b150e",
        barkLit: "#a9784f", barkMid: "#7c5237", barkShade: "#4b3123", plate: "#93653f",
        cone: "#76512f", coneLit: "#a67b4b", coneShade: "#4a321e"
    };
    const tr = (v) => `translate(${f(v[0])} ${f(v[1])})`;
    const track = boundsOf();
    const proj = (p) => track(P3(p[0], p[1], p[2]));
    const H = 18, Z0 = 4.0, RMAX = 3.55;

    // ---- Whorls, bottom to top. Spacing tightens and radius shrinks toward the apex.
    const tiers = [];
    for (let z = Z0; z < H - 1.05;) {
        const u = (z - Z0) / (H - Z0);
        const R = RMAX * Math.pow(1 - u, 1.0) * (0.93 + r() * 0.12) + 0.22;
        tiers.push({ z, R, u });
        z += lerp(1.5, 0.62, u) * (0.88 + r() * 0.24);
    }
    let sprayId = 0;
    for (const t of tiers) {
        const n = Math.round(lerp(11, 6, t.u));
        const a0 = r() * TAU;
        t.sprays = [];
        for (let i = 0; i < n; i++) {
            if (t.u > 0.1 && r() < 0.07) continue; // the odd missing branch keeps the whorls from looking stamped
            const th = a0 + (i + (r() - 0.5) * 0.45) * TAU / n;
            const L = t.R * (0.82 + r() * 0.26);
            t.sprays.push({
                id: `s${sprayId++}`, tier: t, th, L, z: t.z,
                rise: 0.1 + r() * 0.08, droop: 0.34 + r() * 0.12 + t.u * 0.05,
                W: 0.22 * L + 0.2 * Math.min(1, L / 2), small: Math.min(1, L / 1.6), bend: (r() - 0.5) * 0.4, seed: Math.floor(r() * 1e9)
            });
        }
        // Back (north) sprays first, so the ones facing the viewer lap over them.
        t.sprays.sort((a, b) => Math.sin(b.th) - Math.sin(a.th));
    }
    const allSprays = tiers.flatMap(t => t.sprays);

    // 3D along a spray: centerline, horizontal side vector and half-width.
    const sp3 = (b, s) => {
        const d = 0.12 + b.L * s, bend = Math.sin(Math.PI * s) * b.bend;
        return [Math.cos(b.th) * d - Math.sin(b.th) * bend, Math.sin(b.th) * d + Math.cos(b.th) * bend, b.z + b.L * (b.rise * s - b.droop * s * s)];
    };
    const side3 = (b) => [-Math.sin(b.th), Math.cos(b.th), 0];
    // A frond: narrow at the trunk, widest about two-thirds out, then drawing in to a blunt, ragged point.
    const wAt = (b, s) => s <= 0.64
        ? b.W * (0.18 + 0.82 * Math.pow(Math.max(0, s) / 0.64, 0.7))
        : b.W * Math.max(0, 1 - ((s - 0.64) / 0.4) ** 1.5);
    // The spray's top as a 3D outline: forward-swept needle teeth along both edges and round the end, each
    // tooth hanging a little (needle tips droop). `pitch` = tooth spacing in meters.
    function spray3(b, pitch, rr, droopTip = 0.12) {
        const teeth = Math.max(3, Math.round(b.L / pitch));
        const K = teeth * 2, sv = side3(b), left = [], right = [];
        for (let k = 0; k <= K; k++) {
            const tooth = k % 2 === 1;
            const s = Math.min(1, k / K + (tooth ? 0.45 / K : 0) + (rr() - 0.5) * 0.25 / K);
            for (const [arr, sg] of [[left, 1], [right, -1]]) {
                // teeth of uneven length: now and then a longer side branchlet
                const out = tooth ? 0.98 + rr() ** 2 * 0.22 + (rr() < 0.14 ? 0.2 : 0) : 0.76 + rr() * 0.08;
                const p = sp3(b, s);
                const w = Math.max(wAt(b, s), 0.06) * out * sg;
                arr.push([p[0] + sv[0] * w, p[1] + sv[1] * w, p[2] - (tooth ? droopTip : 0)]);
            }
        }
        const tip = sp3(b, 1.03);
        tip[2] -= droopTip;
        return { left, right, tip, ring: [sp3(b, 0), ...left, tip, ...right.reverse()] };
    }
    // Tone from the sun: the spray's top slopes down and outward along its branch.
    for (const b of allSprays) {
        const nrm = v3.norm([Math.cos(b.th) * 0.55, Math.sin(b.th) * 0.55, 1]);
        b.sun = v3.dot(nrm, SUN_DIR) + (r() - 0.5) * 0.05 - b.tier.u * 0.0;
    }
    const sunVals = allSprays.map(b => b.sun).sort((a, b) => a - b);
    const q = (p) => sunVals[Math.floor(p * (sunVals.length - 1))];
    const litCut = q(0.58), midCut = q(0.26);
    for (const b of allSprays) b.tone = b.sun > litCut ? "lit" : b.sun > midCut ? "mid" : "shade";
    const toneFill = { lit: pal.lit, mid: pal.mid, shade: pal.shade };

    // Per-level geometry: tooth pitch (m) and the underside lip's depth. The lip is its own shape with a
    // different, coarser fringe, hanging below the top: the needles under the branch.
    const LV = {
        close: { pitch: 0.17, lip: 0.24 }, 0: { pitch: 0.21, lip: 0.24 }, 1: { pitch: 0.42, lip: 0.28 }, 2: { pitch: 0.9, lip: 0.34 }
    };
    function geometry(key) {
        const g = {};
        for (const b of allSprays) {
            const rr = rng(b.seed + (key === 2 ? 7 : key === 1 ? 5 : 0));
            const s3 = spray3(b, LV[key].pitch, rr, 0.12 * b.small);
            const pts = s3.ring.map(proj);
            const lip3 = spray3(b, LV[key === "close" ? 0 : key].pitch * 1.45, rng(b.seed + 11), 0.2 * b.small);
            const lipPts = lip3.ring.map(p => proj([p[0], p[1], p[2] - LV[key].lip * (0.4 + 0.6 * b.small)]));
            // The edge turned away from the light: where the ink mark goes.
            const lp = s3.left.map(proj), rp = s3.right.map(proj);
            const score = (ps) => ps.reduce((a, p) => a + p[0] * 0.6 + p[1] * 0.8, 0) / ps.length;
            const shadeEdge = score(lp) > score(rp) ? lp : rp;
            g[b.id] = { pts, d: polyD(pts), lip: polyD(lipPts), lipPts, shadeEdge };
        }
        return g;
    }
    const G = { close: geometry("close"), 0: geometry(0), 1: geometry(1), 2: geometry(2) };

    // ---- Trunk, the dark heart of the crown, the leader.
    const trunk = woodRibbons([{ pts: bezier([0, 0.12], [0.02, -4], [-0.02, -10], [0, -H + 1.3], 24), w: (t) => lerp(0.6, 0.1, t) + 0.5 * (1 - t) ** 14 }])[0];
    const roots = woodRibbons([
        { pts: bezier([-0.2, -0.25], [-0.45, -0.05], [-0.62, 0.08], [-0.85, 0.12], 6), w: (t) => lerp(0.3, 0.05, t) },
        { pts: bezier([0.22, -0.25], [0.45, -0.04], [0.62, 0.06], [0.9, 0.1], 6), w: (t) => lerp(0.3, 0.05, t) }
    ]);
    const wood = [...roots, trunk];
    const plates = woodFurrows(r, trunk, [-0.3, -0.05, 0.2, 0.38], { len: [1, 2], gap: [1, 1], width: (fr) => fr > 0 ? 0.06 : 0.04 });
    const trunkHatch = hatch(r, { inside: [ink.band(trunk.pts.slice(0, 6), trunk.ws.slice(0, 6), 0.14, 0.5, trunk.side)], angle: -0.95, spacing: 0.1, drop: 0.15, minLen: 0.05 });
    // The crown's dark core: a narrow cone inside the whorls, seen through the gaps between sprays.
    const coreL = [], coreR = [];
    for (let k = 0; k <= 12; k++) {
        const z = lerp(Z0 - 0.1, H - 0.6, k / 12), rad = (RMAX * 0.55) * Math.pow(1 - k / 12, 0.9) + 0.12;
        coreL.push([-rad, -z]); coreR.push([rad, -z + 0.12]);
    }
    const core = [...coreL, ...coreR.reverse()];
    // The leader: a slender top shoot with a few short tufts.
    const leader = (() => {
        const top = [0.03, -H], base = -H + 1.5, pts = [], N = 10;
        const wl = (k) => 0.2 * (1 - k / N) ** 0.8 * (k % 2 ? 1 : 0.4);
        for (let k = 0; k <= N; k++) pts.push([-wl(k) + 0.03 * k / N, lerp(base, top[1], k / N) + (k % 2 ? 0.1 : 0)]);
        const right = [];
        for (let k = 0; k <= N; k++) right.push([wl(k) * 1.1 + 0.03 * k / N, lerp(base, top[1], k / N) + (k % 2 ? 0.13 : 0.03)]);
        const all = [...pts, top, ...right.reverse()];
        all.forEach(track);
        const litHalf = [...pts, top, [0.04, base + 0.1]];
        return { d: polyD(all), lit: polyD(litHalf) };
    })();

    // Hatching per whorl: its shade sprays, outside its lit and mid ones (LOD0 and close-up spacing).
    for (const t of tiers) {
        const shadePolys = t.sprays.filter(b => b.tone === "shade").map(b => G[0][b.id].pts);
        const brightPolys = t.sprays.filter(b => b.tone !== "shade").map(b => G[0][b.id].pts);
        t.hatch = shadePolys.length ? hatch(r, { inside: shadePolys, outside: brightPolys, angle: -0.95, spacing: 0.16, drop: 0.2, minLen: 0.12 }) : [];
        t.cross = shadePolys.length && t.u < 0.6 ? hatch(r, { inside: shadePolys.filter((_, i) => i % 2 === 0), outside: brightPolys, angle: 0.42, spacing: 0.2, drop: 0.45, minLen: 0.15 }) : [];
    }
    // Glints: short pale strokes along the lit sprays' upper edges.
    const glints = [];
    for (const b of allSprays.filter(b => b.tone === "lit")) {
        for (const s of [0.45, 0.7]) {
            if (r() < 0.5) continue;
            const a = proj(sp3(b, s - 0.04)), e = proj(sp3(b, s + 0.04));
            const off = [-0.08, -0.1];
            glints.push(`M${P([a[0] + off[0], a[1] + off[1]])}L${P([e[0] + off[0], e[1] + off[1]])}`);
        }
    }
    // Cones: hanging under the front sprays of the upper-middle whorls.
    const cones = [];
    for (const t of tiers.filter(t => t.u > 0.45 && t.u < 0.85)) {
        for (const b of t.sprays) {
            if (Math.sin(b.th) > -0.5 || r() < 0.6) continue;
            const p = proj(sp3(b, 0.88 + r() * 0.08));
            cones.push({ tier: t, x: p[0] + (r() - 0.5) * 0.25, y: p[1] + 0.42, a: (r() - 0.5) * 0.4 });
        }
    }

    // ---- Close-up: needle tufts (one fan shape in <defs>), plated bark, scales on the cones. Own stream.
    const r3 = rng(18233);
    const tuftDef = (() => {
        let d = "";
        for (const a of [-0.5, -0.25, 0, 0.22, 0.48]) d += `M0 0L${f(Math.cos(a))} ${f(Math.sin(a))}`;
        return `<path id="pn" d="${d}"/>`;
    })();
    const later = (t) => tiers.filter(o => o.z > t.z).flatMap(o => o.sprays.map(b => G.close[b.id].pts));
    for (const t of tiers) {
        const above = later(t);
        for (const [bi, b] of t.sprays.entries()) {
            // hidden under a whorl above, or a spray of this whorl painted later: not drawn
            const cover = [...above, ...t.sprays.slice(bi + 1).map(o => G.close[o.id].pts)];
            const light = [], dark = [];
            const sv = side3(b);
            for (let s = 0.1; s < 1; s += 0.034 + r3() * 0.014) {
                for (const sg of [1, -1]) {
                    const w = wAt(b, s);
                    const c0 = sp3(b, s), e3 = sp3(b, Math.min(1, s + 0.06));
                    const base3 = [c0[0] + sv[0] * w * sg * 0.3, c0[1] + sv[1] * w * sg * 0.3, c0[2]];
                    const tip3 = [e3[0] + sv[0] * w * sg * 0.95, e3[1] + sv[1] * w * sg * 0.95, e3[2]];
                    const a = P3(...base3), e = P3(...tip3);
                    if (cover.some(poly => inPoly(a, poly))) continue;
                    const ang = Math.atan2(e[1] - a[1], e[0] - a[0]), len = Math.hypot(e[0] - a[0], e[1] - a[1]);
                    if (len < 0.08) continue;
                    const use = ink.useAt("pn", a[0], a[1], ang, len * (0.9 + r3() * 0.2));
                    (b.tone === "lit" ? (r3() < 0.4 ? light : dark) : b.tone === "mid" ? (r3() < 0.22 ? light : dark) : (r3() < 0.08 ? light : dark)).push(use);
                }
            }
            b.tufts = { light: light.join(""), dark: dark.join("") };
        }
    }
    const platesClose = woodFurrows(r3, trunk, [-0.4, -0.25, -0.1, 0.05, 0.2, 0.33, 0.45], { len: [1, 1], gap: [0, 1], width: (fr) => fr > 0.1 ? 0.045 : 0.03, wob: 0.04 });
    const barkCracks = [];
    const tn = ink.normals(trunk.pts, trunk.side);
    for (let k = 0; k < 40; k++) {
        const i = Math.floor(r3() * 9), fr = -0.4 + r3() * 0.85;
        const p = woodAt(trunk, i, fr), len = 0.07 + r3() * 0.1;
        barkCracks.push(taperStroke([[p[0] - tn[i][0] * len / 2, p[1] - tn[i][1] * len / 2 + 0.01], [p[0], p[1] + 0.02], [p[0] + tn[i][0] * len / 2, p[1] + tn[i][1] * len / 2]], 0.028));
    }

    const coneSvg = (cn, level, close) => {
        const rx = 0.1, ry = 0.21;
        let s = `<g transform="translate(${f(cn.x)} ${f(cn.y)})rotate(${Math.round(cn.a * 57.3)})">`;
        s += `<ellipse cx=".03" cy=".04" rx="${rx}" ry="${ry}" fill="${INK}"/><ellipse rx="${rx}" ry="${ry}" fill="${pal.cone}" stroke="${INK}" stroke-width=".03"/>`;
        if (level === 0) {
            s += `<path d="M.02 -.22A.12 .24 0 0 1 .02 .23Q.11 0 .02 -.22Z" fill="${pal.coneShade}"/><ellipse cx="-.05" cy="-.06" rx=".04" ry=".09" fill="${pal.coneLit}"/>`;
            if (close) {
                let d = "";
                for (let k = -3; k <= 3; k++) { const y = k * 0.06; d += `M${f(-rx * 0.9 * Math.sqrt(1 - (y / ry) ** 2))} ${f(y - 0.02)}Q0 ${f(y + 0.04)} ${f(rx * 0.9 * Math.sqrt(1 - (y / ry) ** 2))} ${f(y - 0.02)}`; }
                s += `<path d="${d}" fill="none" stroke="${INK}" stroke-width=".018" opacity=".7"/>`;
            }
        }
        return s + "</g>";
    };

    // level 0..2 = LOD0..LOD2; close = LOD0 plus the close-up detail.
    function lod(level, close = false) {
        const g = G[close ? "close" : level];
        const lip = LV[close ? "close" : level].lip;
        const lw = [0.05, 0.12, 0.28][level];
        const sh = [[0.06, 0.08], [0.13, 0.16], [0.24, 0.3]][level];
        let defs = allSprays.map(b => `<path id="${b.id}" d="${g[b.id].d}"/><path id="l${b.id}" d="${g[b.id].lip}"/>`).join("\n");
        defs += `\n<path id="core" d="${polyD(core)}"/>`;
        defs += `\n<clipPath id="crown"><use href="#core"/>${allSprays.map(b => `<use href="#${b.id}"/>`).join("")}</clipPath>`;
        if (close) defs += "\n" + tuftDef;
        let s = "";
        // 0. LOD2: one ink pass round the whole silhouette, under everything.
        if (level === 2) {
            s += `<g fill="none" stroke="${INK}" stroke-width="${f(lw * 2)}">${allSprays.map(b => `<use href="#${b.id}"/><use href="#l${b.id}"/>`).join("")}<path d="${leader.d}"/></g>\n`;
            s += `<g fill="${INK}" transform="${tr(sh)}">${allSprays.map(b => `<use href="#${b.id}"/><use href="#l${b.id}"/>`).join("")}</g>\n`;
        }
        // 1. The dark core, the trunk through it, then the core's shade over the trunk.
        s += `<use href="#core" fill="${pal.deep}"/>\n`;
        s += `<g fill="${INK}" stroke="${INK}" stroke-width="${f(lw * 1.6)}">` + wood.map(L => `<path d="${L.outline}"/><path transform="${tr([sh[0] * 0.8, sh[1] * 0.3])}" d="${L.outline}"/>`).join("") + "</g>\n";
        for (const L of wood) {
            s += `<path d="${L.outline}" fill="${pal.barkMid}"/><path d="${L.shadeBand}" fill="${pal.barkShade}"/>`;
            if (level < 2) s += `<path d="${L.litBand}" fill="${pal.barkLit}"/>`;
        }
        if (level === 0) {
            s += `<path d="${(close ? platesClose : plates).join("")}" fill="${INK}" opacity=".8"/>`;
            s += `<path d="${segsD(trunkHatch)}" fill="none" stroke="${INK}" stroke-width=".025" opacity=".6"/>`;
            if (close) s += `<path d="${barkCracks.join("")}" fill="${INK}" opacity=".6"/>`;
        }
        s += `\n<use href="#core" fill="${pal.deep}" opacity=".55"/>\n`;
        // 2. Whorls, bottom to top.
        for (const t of tiers) {
            const ids = t.sprays.map(b => b.id);
            if (level < 2) {
                // the whorl's wash thrown onto the whorls below
                s += `<g clip-path="url(#crown)"><g transform="${tr([0.22, 0.42])}" fill="${pal.castWash}" opacity=".45">${ids.map(id => `<use href="#${id}"/>`).join("")}</g></g>`;
                // ink: lit-side width all round, then the heavy copy toward the lower-right, under the whorl's fills
                s += `<g fill="none" stroke="${INK}" stroke-width="${f(lw * 2)}">${ids.map(id => `<use href="#${id}"/><use href="#l${id}"/>`).join("")}</g>`;
                s += `<g fill="${INK}" transform="${tr(sh)}">${ids.map(id => `<use href="#${id}"/><use href="#l${id}"/>`).join("")}</g>`;
            }
            // All the whorl's undersides first, so they show only along its outer fringe, not between its sprays.
            s += `<g fill="${pal.under}">${t.sprays.map(b => `<use href="#l${b.id}"/>`).join("")}</g>`;
            if (close) s += cones.filter(cn => cn.tier === t).map(cn => coneSvg(cn, level, close)).join("");
            for (const b of t.sprays) {
                s += `<use href="#${b.id}" fill="${toneFill[b.tone]}"/>`;
                if (level === 0) {
                    const e = g[b.id].shadeEdge, n0 = Math.floor(e.length * 0.3), n1 = Math.ceil(e.length * 0.9);
                    if (b.tone === "shade" || (b.tone === "mid" && Math.sin(b.th) < 0)) s += `<path d="${taperStroke(e.slice(n0, n1), 0.045)}" fill="${INK}" opacity=".7"/>`;
                    if (close && b.tufts.dark) s += `<g fill="none" stroke="${INK}" stroke-width=".055" opacity="${b.tone === "shade" ? 0.6 : 0.5}">${b.tufts.dark}</g>`;
                    if (close && b.tufts.light) s += `<g fill="none" stroke="${b.tone === "lit" ? mix(pal.lit, pal.glint, 0.55) : mix(pal.mid, pal.lit, 0.8)}" stroke-width=".055" opacity=".8">${b.tufts.light}</g>`;
                }
            }
            if (level === 0) {
                if (t.hatch.length) s += `<path d="${segsD(t.hatch)}" fill="none" stroke="${INK}" stroke-width="${close ? 0.022 : 0.03}" opacity=".6"/>`;
                if (t.cross.length) s += `<path d="${segsD(t.cross)}" fill="none" stroke="${INK}" stroke-width="${close ? 0.02 : 0.026}" opacity=".5"/>`;
            }
            s += "\n";
        }
        if (level === 0 && !close && glints.length) s += `<path d="${glints.join("")}" fill="none" stroke="${pal.glint}" stroke-width=".05" opacity=".85"/>\n`;
        // 3. The leader.
        s += `<path d="${leader.d}" fill="${INK}" stroke="${INK}" stroke-width="${f(lw * 1.3)}"/><path d="${leader.d}" transform="${tr([sh[0] * 0.6, sh[1] * 0.6])}" fill="${INK}"/>`;
        s += `<path d="${leader.d}" fill="${pal.mid}"/><path d="${leader.lit}" fill="${pal.lit}"/>\n`;
        return doc(close ? cClose : c, s, defs);
    }

    // Cast shadow: every spray outline thrown by the shared sun, the trunk as a band, a contact shadow.
    function shadow() {
        let d = "";
        for (const b of allSprays) {
            const s3 = spray3(b, 5, rng(b.seed + 3));
            d += polyD(clockwise(s3.ring.map(p => track(SUN3(p[0], p[1], p[2])))));
        }
        const A = [], B = [];
        for (let k = 0; k <= 16; k++) {
            const z = (H - 2) * k / 16, rad = lerp(0.3, 0.06, k / 16), p = SUN3(0, 0, z);
            A.push([p[0] + 0.7 * rad, p[1] - 0.35 * rad]); B.push([p[0] - 0.7 * rad, p[1] + 0.35 * rad]);
        }
        d += polyD(clockwise([...A, ...B.reverse()]));
        return doc(c, softShadow(d) + contactShadow(1.1, 0.4), AG_DEFS);
    }

    const files = { "close.svg": lod(0, true), "lod0.svg": lod(0), "lod1.svg": lod(1), "lod2.svg": lod(2), "shadow.svg": shadow() };
    canvasCheck("pine", c, track.b);
    writeTree(dir, c, CLOSE, files, {
        displayName: "Pine",
        description: "Tall conifer in ink and wash: 18 m, a narrow cone of drooping needle whorls over a short, plated red-brown trunk.",
        size: { width: 7, depth: 7, height: 18 }
    });
}

// ---------------------------------------------------------------- BIRCH (2026-12-08)
// A silver birch: two slender white stems from one foot, ringed with black lenticels and black and fissured at
// the base; a narrow, airy crown of small leaf clumps that follow the branches, with gaps between them, and
// short leafy pendants hanging from the outer clumps (the weeping habit). Some clumps sit behind the stems
// and some in front, so the white wood threads through the crown.
function birchInk(dir) {
    const { INK, f, polyD, mix, hatch, segsD, taperStroke, bezier, lerp, ellipseD, scallopRing, ringD, ringPoly, clockwise, LIGHT, dot } = ink;
    const c = { upm: 48, w: 792, h: 1008, ax: 232, ay: 760 };
    const CLOSE = 2.5, cClose = closeOf(c, CLOSE);
    const r = rng(23017);
    const pal = {
        deep: "#2a3b1f", shade: "#4f6c33", mid: "#83a046", lit: "#b4c867", glint: "#e4ebb0", castWash: "#1b2610",
        barkLit: "#f2ede1", barkMid: "#d9d2c2", barkShade: "#a59e90", dark: "#3d3833", darkLit: "#6b635a"
    };
    const tr = (v) => `translate(${f(v[0])} ${f(v[1])})`;
    const track = boundsOf();

    // ---- Stems and branches. Each stem branches outward, away from the other; branches climb and droop at
    // the tip, the low ones more.
    const W = (w0, w1, flare = 0, k = 10) => (t) => lerp(w0, w1, t) + flare * (1 - t) ** k;
    // Both stems rise from one shared footprint and lean apart, so below the crotch they are one trunk.
    const stemA = { pts: bezier([0.1, 0.12], [0.2, -4.4], [0.0, -9.6], [0.55, -14.4], 80), w: (t) => W(0.44, 0.05, 0.26, 8)(t) + 0.15 * (1 - t) ** 30, stem: true };
    const stemB = { pts: bezier([-0.08, 0.12], [-0.3, -3.2], [-1.25, -6.6], [-2.15, -11.4], 64), w: (t) => W(0.34, 0.05, 0.2, 8)(t) + 0.15 * (1 - t) ** 24, stem: true };
    const branches = [];
    for (const [stem, top, out] of [[stemA, 13.6, 1], [stemB, 11.0, -1]]) {
        let side = out;
        for (let h = 4.6 + r() * 0.5; h < top; h += 0.8 + r() * 0.45) {
            const i = stem.pts.reduce((best, p, k) => Math.abs(-p[1] - h) < Math.abs(-stem.pts[best][1] - h) ? k : best, 0);
            const u = (h - 4.6) / (top - 4.6);
            // toward the other stem only high up, and short
            const inward = side !== out;
            if (inward && stem === stemB && h < 9.5) { side = -side; continue; }
            const th = side * (0.62 + r() * 0.4 - u * 0.3);
            const len = lerp(2.9, 1.3, u) * (0.8 + r() * 0.4) * (inward && h < 10.2 ? 0.45 : 1);
            const p0 = stem.pts[i], dirv = [Math.sin(th), -Math.cos(th)];
            const p3 = [p0[0] + dirv[0] * len, p0[1] + dirv[1] * len + 0.3 + (1 - u) * 0.45];
            const p1 = [p0[0] + dirv[0] * len * 0.3, p0[1] + dirv[1] * len * 0.45];
            const p2 = [p3[0] - dirv[0] * len * 0.25, p3[1] - len * 0.24];
            const tw = stem.w(i / (stem.pts.length - 1));
            branches.push({ pts: bezier(p0, p1, p2, p3, 10), w: W(tw * 0.5, 0.025), u, side, parent: stem, len });
            side = -side;
        }
    }
    woodRibbons([...branches, stemA, stemB]);
    // Centre, width and index of a stem at height h, interpolated.
    const atH = (S, h) => {
        const P = S.pts;
        for (let i = 1; i < P.length; i++) {
            const h0 = -P[i - 1][1], h1 = -P[i][1];
            if (h1 >= h) { const t = Math.max(0, (h - h0) / (h1 - h0 || 1)); return { x: lerp(P[i - 1][0], P[i][0], t), w: lerp(S.ws[i - 1], S.ws[i], t), i: i - 1 + t }; }
        }
        return { x: P[P.length - 1][0], w: S.ws[P.length - 1], i: P.length - 1 };
    };
    // The crotch: the lowest height at which the two stems no longer overlap.
    let hC = 0;
    while (hC < 6) { const a = atH(stemA, hC), b = atH(stemB, hC); if (a.x - a.w / 2 - (b.x + b.w / 2) > 0) break; hC += 0.01; }
    const aC = atH(stemA, hC), apex = [aC.x - aC.w / 2, -hC];
    // A point on stem B that lies under stem A (below the crotch) is hidden.
    const underA = (p) => { const h = -p[1]; if (h > hC + 0.05) return false; const a = atH(stemA, h); return p[0] > a.x - a.w / 2 - 0.02; };
    const wood =[...branches.filter(b => b.parent === stemB), ...branches.filter(b => b.parent === stemA), stemB, stemA];

    // ---- Leaf clumps, small and following the branches: one at each branch's end and one over the middle of
    // the longer ones, plus the stem tops and a few behind. About two in five sit behind the stems.
    // Clumps strung along each branch's outer part (bigger toward the tip), so the inked union of a branch's
    // clumps is one hanging spray rather than a ball.
    const spec = [];
    for (const b of branches) {
        const back = r() < 0.38;
        const ts = b.len > 1.8 ? [0.42, 0.72, 1] : b.len > 1.1 ? [0.6, 1] : [1];
        for (const t of ts) {
            const q = b.pts[Math.round(t * 10)];
            const R = lerp(0.88, 0.62, b.u) * lerp(0.6, 1, t) * (0.85 + r() * 0.3);
            spec.push([q[0] - b.side * 0.04, q[1] - 0.22 - R * 0.2, R, { back, side: b.side }]);
        }
    }
    spec.push([0.5, -14.55, 0.7, { side: 0 }], [0.62, -13.7, 0.6, { side: 1 }], [-2.15, -11.55, 0.68, { side: -1 }],
        [-0.55, -10.6, 0.75, { back: true, side: 0 }], [0.65, -11.9, 0.75, { back: true, side: 1 }],
        [-1.3, -8.7, 0.65, { back: true, side: -1 }], [0.9, -9.3, 0.7, { back: true, side: 1 }]);
    for (const s of spec) if (s[3].back) s[3].light = -0.16;
    const masses = foliageKit(r, spec, {
        prefix: "m", crownC: [-0.4, -10.2], crownR: [3.2, 4.6], SY: 0.86, step: 0.58, subR: [0.24, 0.36], subSize: 0.17, subSY: 0.9,
        massSize: (m) => 0.22 + m.R * 0.04, massHeight: 0.36, massIrregular: 0.2, hatchSpacing: 0.15, glintP: 0, markScale: 0.8, markPer: 3,
        ring: (rr, o) => ink.dripRing(rr, { ...o, drip: 2.6, lean: 0.9 }),
        subRing: (rr, o) => ink.dripRing(rr, { ...o, drip: 0.6, lean: 0.5 }),
        order: (a, b) => (b.back ? 1 : 0) - (a.back ? 1 : 0) || a.y - b.y
    });
    const back = masses.filter(m => m.back), front = masses.filter(m => !m.back);
    for (const m of back) m.fill = mix(pal.deep, pal.shade, 0.2 + m.light * 0.6);

    // ---- Pendants: short hanging twigs strung with small overlapping leaf tufts under the outer clumps,
    // toned by which way they face. Each is one path (its tufts) plus a path of its lit tufts.
    const pendants = [];
    for (const m of masses) {
        const outer = Math.abs(m.side) > 0 && r() < 0.42;
        const n = outer ? 1 : 0;
        for (let k = 0; k < n; k++) {
            const a = Math.PI / 2 + (m.side || (r() - 0.5)) * (0.35 + r() * 0.5) * (k ? -0.6 : 1);
            const top = [m.x + Math.cos(a) * m.R * 0.6, m.y + Math.sin(a) * m.R * 0.6 * m.sy];
            const len = 0.75 + r() * 0.8, sway = (r() - 0.5) * 0.3 + (m.side || 0) * 0.12;
            const twig = bezier(top, [top[0] + sway * 0.2, top[1] + len * 0.35], [top[0] + sway * 0.8, top[1] + len * 0.7], [top[0] + sway, top[1] + len], 8);
            const facing = dot([top[0] + 0.4, (top[1] + 10.2) * 0.7], LIGHT) / 3;
            const tone = m.back ? "shade" : facing > 0.2 ? "lit" : facing > -0.35 ? "mid" : "shade";
            let all = "", lit = "";
            const tufts = [];
            for (let y = 0.12; y < len - 0.02; y += 0.11 + r() * 0.03) {
                const t = y / len, q = twig[Math.min(8, Math.round(t * 8))], sg = tufts.length % 2 ? 1 : -1;
                const R = (0.13 - t * 0.05) * (0.85 + r() * 0.3);
                const ring = scallopRing(r, { cx: q[0] + sg * 0.05, cy: q[1], R, sy: 0.9, size: 0.11, height: 0.4, irregular: 0.18 });
                all += ringD(ring);
                if (sg < 0 && r() < 0.8) lit += ringD(scallopRing(r, { cx: q[0] - 0.06, cy: q[1] - 0.02, R: R * 0.6, sy: 0.9, size: 0.07, height: 0.35 }));
                tufts.push({ x: q[0] + sg * 0.05, y: q[1], R, sg });
                ringPoly(ring, 2).forEach(track);
            }
            pendants.push({ m, twig, tufts, tone, top, len, d: all, lit, id: `p${pendants.length}` });
        }
    }

    // ---- Bark: lenticels (short dark dashes across the stem), the black fissured foot with dark patches
    // climbing above it, and a dark chevron under each branch.
    const lenticels = (rr, n, scale) => {
        const out = [];
        for (const S of [stemA, stemB, ...branches.filter(b => b.ws[0] > 0.09)]) {
            const ns = ink.normals(S.pts, S.side);
            const count = Math.round(n * (S.stem ? 1 : 0.08) * (S === stemB ? 0.7 : 1));
            for (let k = 0; k < count; k++) {
                const i = Math.floor((rr() ** (S.stem ? 0.85 : 1)) * (S.pts.length - 2)) + 1;
                const fr = -0.42 + rr() * 0.84, w = S.ws[i];
                const p = [S.pts[i][0] + ns[i][0] * w * fr, S.pts[i][1] + ns[i][1] * w * fr];
                const len = Math.min(w * (0.2 + rr() * 0.5), 0.3) * scale, n0 = ns[i];
                if (S === stemB && underA(p)) { rr(); continue; }
                out.push(taperStroke([[p[0] - n0[0] * len / 2, p[1] - n0[1] * len / 2], [p[0], p[1] + 0.012 * scale], [p[0] + n0[0] * len / 2, p[1] + n0[1] * len / 2]], (0.03 + rr() * 0.035) * scale));
            }
        }
        return out.join("");
    };
    const lent0 = lenticels(r, 110, 1), lent1 = lenticels(r, 34, 1.6);
    // One black foot for the shared trunk: its left edge is stem B's, its right edge stem A's, with a ragged
    // top (higher on the shaded right), fissures running up both stems and dark patches climbing above it.
    const foot = (top, rr) => {
        const hs = []; for (let h = -0.16; h < top; h += 0.08) hs.push(h);
        const left = hs.map(h => { const b = atH(stemB, Math.max(0, h)); return [b.x - b.w * 0.53, -h]; });
        const right = hs.map(h => { const a = atH(stemA, Math.max(0, h)); return [a.x + a.w * 0.53, -h]; });
        const a = left[left.length - 1], b = right[right.length - 1], rag = [];
        for (let k = 1; k < 11; k++) { const t = k / 11; rag.push([lerp(a[0], b[0], t), lerp(a[1], b[1] - 0.25, t) + (k % 2 ? 0.25 + rr() * 0.45 : rr() * 0.1)]); }
        const poly = [...left, ...rag, ...right.reverse()];
        const fiss = [];
        for (const [S, n, frs] of [[stemB, 6, [-0.45, 0.1]], [stemA, 8, [-0.3, 0.45]]]) {
            const iTop = atH(S, top).i;
            for (let k = 0; k < n; k++) {
                const fr = frs[0] + rr() * (frs[1] - frs[0]), i1 = Math.max(1, Math.floor(atH(S, top - 0.4 - rr() * 0.35).i));
                const ph = rr() * 6, i0 = Math.floor(rr() * iTop * 0.3);
                fiss.push(taperStroke(ink.alongLine(S.pts, S.ws, fr, i0, i1, S.side, (j) => Math.sin(j * 0.6 + ph) * 0.02), 0.035 + rr() * 0.02));
            }
        }
        // a worn, lit strip down the left of the foot, ending in a point below the ragged top
        const litTop = top - 0.2, lh = hs.filter(h => h > -0.1 && h < litTop - 0.25);
        const lit = lh.map(h => { const q = atH(stemB, Math.max(0, h)); return [q.x - q.w * 0.42, -h]; });
        const lit2 = lh.map(h => { const q = atH(stemB, Math.max(0, h)); return [q.x - q.w * (0.2 + 0.06 * Math.sin(h * 7)), -h]; });
        { const q = atH(stemB, litTop); lit.push([q.x - q.w * 0.38, -litTop]); }
        // dark patches higher up, thinning out with height and gathered on the shaded side
        const dabs = [];
        for (const [S, n] of [[stemA, 14], [stemB, 10]]) {
            const ns = ink.normals(S.pts, S.side);
            for (let k = 0; k < n; k++) {
                const h = top + 0.1 + rr() ** 1.6 * 2.6, q = atH(S, h), i = Math.round(q.i);
                const fr = -0.2 + rr() * 0.65, w = q.w, p = [q.x + ns[i][0] * w * fr, -h + ns[i][1] * w * fr];
                const sx = w * (0.12 + rr() * 0.2), sy = 0.04 + rr() * 0.08;
                if (S === stemB && underA(p)) continue;
                dabs.push(polyD([[p[0] - sx, p[1]], [p[0] - sx * 0.2, p[1] - sy], [p[0] + sx, p[1] - sy * 0.2], [p[0] + sx * 0.3, p[1] + sy]]));
            }
        }
        return { d: polyD(poly), lit: polyD([...lit, ...lit2.reverse()]), fiss: fiss.join(""), dabs: dabs.join("") };
    };
    const feet = [foot(1.15, r)];
    // The fork: below the crotch stem A's lit edge is toned down to mid so the two stems read as one trunk,
    // and a bark crease runs down from the crotch, which holds a dark chevron as birch crotches do.
    const iCA = atH(stemA, hC).i, iLow = atH(stemA, Math.max(0.3, hC - 1.1)).i;
    const coverPoly = [];
    for (let i = 0; i <= Math.ceil(iCA); i++) coverPoly.push(woodAt(stemA, i, -0.47));
    for (let i = Math.ceil(iCA) - 1; i >= 0; i--) coverPoly.push(woodAt(stemA, i, i > iCA - 4 ? -0.3 : -0.1));
    const crease = (scale) => {
        const pts = ink.alongLine(stemA.pts, stemA.ws, -0.46, Math.floor(iLow), Math.ceil(iCA), stemA.side, (j) => Math.sin(j * 0.7) * 0.012).reverse();
        return taperStroke(pts, 0.065 * scale, (q) => 1 - q * 0.85);
    };
    const chevron = polyD([[apex[0] - 0.13, apex[1] - 0.05], [apex[0] - 0.02, apex[1] - 0.02], [apex[0] + 0.11, apex[1] - 0.08],
        [apex[0] + 0.03, apex[1] + 0.1], [apex[0] - 0.01, apex[1] + 0.32], [apex[0] - 0.05, apex[1] + 0.08]]);
    const forkExtra = (L, level) => {
        if (L !== stemA) return "";
        let s = level < 2 ? `<path d="${polyD(coverPoly)}" fill="${pal.barkMid}"/>` : "";
        s += `<path d="${crease(level === 2 ? 2.2 : level === 1 ? 1.5 : 1)}" fill="${INK}" opacity="${level ? 0.75 : 0.85}"/>`;
        if (level < 2) s += `<path d="${chevron}" fill="${pal.dark}"/>`;
        return s;
    };
    const scars = branches.filter(b => b.ws[0] > 0.07).map(b => {
        const p = b.pts[0], sg = b.side;
        return taperStroke([[p[0] - sg * 0.02, p[1] + 0.06], [p[0] - sg * 0.12, p[1] + 0.17], [p[0] - sg * 0.25, p[1] + 0.13]], 0.06);
    }).join("");
    const stemHatch = hatch(r, { inside: [stemA, stemB].map(S => { const i0 = S === stemB ? Math.ceil(atH(stemB, hC + 0.1).i) : 0; return ink.band(S.pts.slice(i0), S.ws.slice(i0), 0.16, 0.5, S.side); }), angle: -0.95, spacing: 0.11, drop: 0.25, minLen: 0.05 });
    // A small ink mark under the shaded tufts of each pendant.
    const pendMarks = pendants.flatMap(p => p.tufts.filter(t => t.sg > 0 || p.tone === "shade").map(t =>
        taperStroke([[t.x + t.R * 0.9, t.y - t.R * 0.1], [t.x + t.R * 0.6, t.y + t.R * 0.75], [t.x - t.R * 0.2, t.y + t.R * 0.95]], 0.03))).join("");

    // ---- Close-up (own stream): small triangular, toothed birch leaves that hang; leaves all down every
    // pendant; finer lenticels; papery curls of peeling bark.
    const r3 = rng(23041);
    const birchLeaf = (rr, wid) => {
        const top = [], bot = [], N = 22;
        for (let k = 0; k <= N; k++) {
            const t = k / N, tooth = k % 2 ? 1 : 0.86;
            const hw = wid * Math.sin(Math.PI * Math.pow(t, 0.62)) ** 0.9 * (t > 0.08 ? tooth : 1);
            top.push([t, -hw]); bot.push([t, hw * (0.94 + rr() * 0.06)]);
        }
        return polyD([[-0.1, 0], ...top, ...bot.reverse()]);
    };
    const closeDefs = `<path id="bla" d="${birchLeaf(r3, 0.4)}"/><path id="blb" d="${birchLeaf(r3, 0.34)}"/><path id="blc" d="${birchLeaf(r3, 0.46)}"/><path id="bvn" d="M0 0L.85 0"/>`;
    const hang = (nrm, rr) => { const a = Math.atan2(nrm[1], nrm[0]); return a + (Math.PI / 2 - a) * 0.35 + (rr() - 0.5) * 1.0; };
    const leafTones = {
        lit: ["#c5d781", "#adc46a", "#93ac53", "#98b158"], mid: ["#9ab757", "#7e9b47", "#66833b", "#68863e"],
        shade: ["#6a8744", "#557039", "#415c2f", "#385229"]
    };
    foliageClose(r3, masses, {
        ids: ["bla", "blb", "blc"], size: [0.17, 0.07], skip: 0.5, inner: 2, angle: hang, strokeW: 0.055,
        veinTone: (t) => t === "lit" ? pal.glint : INK, tones: leafTones,
        rimFills: (m) => ({ lit: mix(pal.shade, pal.mid, 0.4 + m.light * 0.6), mid: mix(pal.deep, pal.shade, 0.5 + m.light), shade: mix(pal.deep, pal.shade, 0.25 + m.light * 0.6) }),
        hatchSpacing: 0.08
    });
    for (const p of pendants) {
        const g = [[], [], []];
        for (const t of p.tufts) {
            for (const sg of [-1, 1]) {
                if (r3() < 0.2) continue;
                const ang = Math.PI / 2 - sg * (0.6 + r3() * 0.7);
                g[sg < 0 ? 0 : 1].push(ink.useAt(["bla", "blb", "blc"][Math.floor(r3() * 3)], t.x + sg * t.R * 0.2, t.y - t.R * 0.3, ang, 0.13 + r3() * 0.05));
            }
        }
        const t = leafTones[p.tone];
        p.leaves = `<g stroke="${INK}" stroke-width=".05" stroke-opacity=".55"><g fill="${t[1]}">${g[1].join("")}</g><g fill="${t[0]}">${g[0].join("")}</g></g>`;
    }
    const lentClose = lenticels(r3, 150, 0.75);
    const curls = [];
    for (const S of [stemA, stemB]) {
        const ns = ink.normals(S.pts, S.side);
        for (let k = 0; k < 16; k++) {
            const i = Math.round(S.pts.length * 0.1) + Math.floor(r3() * S.pts.length * 0.67), fr = -0.35 + r3() * 0.6, w = S.ws[i];
            const p = [S.pts[i][0] + ns[i][0] * w * fr, S.pts[i][1] + ns[i][1] * w * fr], len = Math.min(0.22, w * 0.5) * (0.6 + r3() * 0.6);
            if (S === stemB && underA(p)) continue;
            curls.push({ p, len, n: ns[i] });
        }
    }
    const curlLight = curls.map(({ p, len, n }) => polyD([[p[0] - n[0] * len / 2, p[1] - 0.025], [p[0] + n[0] * len / 2, p[1] - 0.035], [p[0] + n[0] * len / 2, p[1] + 0.01], [p[0] - n[0] * len / 2, p[1] + 0.02]])).join("");
    const curlShadow = curls.map(({ p, len, n }) => taperStroke([[p[0] - n[0] * len / 2, p[1] + 0.03], [p[0], p[1] + 0.045], [p[0] + n[0] * len / 2, p[1] + 0.02]], 0.028)).join("");

    const lw = [0.055, 0.13, 0.3], sh = [[0.07, 0.09], [0.15, 0.18], [0.26, 0.32]];
    const woodLw = [0.04, 0.1, 0.22], woodSh = [[0.05, 0.06], [0.11, 0.13], [0.2, 0.24]];
    const pendantDefs = pendants.map(p => `<path id="${p.id}" d="${p.d}"/>`).join("");
    const defs = foliageDefs([...back, ...front], "crown") + `\n<clipPath id="cb">${back.map(m => `<use href="#${m.id}"/>`).join("")}</clipPath><clipPath id="cf">${front.map(m => `<use href="#${m.id}"/>`).join("")}</clipPath>\n`;
    const toneFill = { lit: pal.lit, mid: pal.mid, shade: pal.shade };
    const opts = (clipId) => ({ pal, lw, sh, clipId, fringeFill: { lit: "#a9c163", mid: "#779543", shade: "#435f31" } });
    // The pendants of one layer: ink round them (heavier toward the lower-right), their washes, a lit strip,
    // then their leaves up close.
    const pendantsSvg = (list, level, close) => {
        if (level === 2 || !list.length) return "";
        const plw = [0.03, 0.07][level], psh = [[0.035, 0.045], [0.07, 0.09]][level];
        let s = `<path d="${list.map(p => taperStroke(p.twig, plw * 1.6, (q) => 1 - q * 0.5)).join("")}" fill="${INK}"/>`;
        s += `<g fill="${INK}" stroke="${INK}" stroke-width="${f(plw * 2)}">${list.map(p => `<use href="#${p.id}"/>`).join("")}</g>`;
        s += `<g fill="${INK}" transform="${tr(psh)}">${list.map(p => `<use href="#${p.id}"/>`).join("")}</g>`;
        for (const t of ["shade", "mid", "lit"]) {
            const u = list.filter(p => p.tone === t);
            if (u.length) s += `<g fill="${toneFill[t]}">${u.map(p => `<use href="#${p.id}"/>`).join("")}</g>`;
        }
        const lits = list.filter(p => p.tone !== "shade" && p.lit);
        if (lits.length && !close) s += `<path d="${lits.map(p => p.lit).join("")}" fill="${mix(pal.mid, pal.lit, 0.75)}"/>`;
        if (close) s += list.map(p => p.leaves).join("");
        return s + "\n";
    };

    function lod(level, close = false) {
        let s = "";
        // 1. Behind the stems: pendants, then clumps.
        s += pendantsSvg(pendants.filter(p => p.m.back), level, close);
        s += foliagePaint(back, level, close, opts("cb"));
        // 2. Branches and stems.
        const shown = wood.filter(L => L.stem || L.ws[0] > [0, 0.05, 0.12][level]);
        s += woodPaint(shown, level, { pal: { lit: pal.barkLit, mid: pal.barkMid, shade: pal.barkShade }, lw: woodLw, sh: woodSh, extra: forkExtra });
        for (const ft of feet) {
            s += `<path d="${ft.d}" fill="${pal.dark}"/>`;
            if (level < 2) s += `<path d="${ft.lit}" fill="${pal.darkLit}" opacity=".8"/><path d="${ft.dabs}" fill="${pal.dark}"/>`;
            if (level === 0) s += `<path d="${ft.fiss}" fill="${INK}"/>`;
        }
        if (level === 0) {
            s += `<path d="${segsD(stemHatch)}" fill="none" stroke="${INK}" stroke-width=".022" opacity=".45"/>`;
            s += `<path d="${close ? lentClose : lent0}" fill="${INK}" opacity=".88"/><path d="${scars}" fill="${INK}" opacity=".85"/>`;
            if (close) s += `<path d="${curlShadow}" fill="${INK}" opacity=".5"/><path d="${curlLight}" fill="#faf7ef"/>`;
        } else if (level === 1) s += `<path d="${lent1}" fill="${INK}" opacity=".8"/>`;
        s += "\n";
        // 3. In front: pendants, then clumps.
        s += pendantsSvg(pendants.filter(p => !p.m.back), level, close);
        s += foliagePaint(front, level, close, opts("cf"));
        if (level === 0 && !close && pendMarks) s += `<path d="${pendMarks}" fill="${INK}" opacity=".6"/>`;
        return doc(close ? cClose : c, s, defs + (level < 2 ? pendantDefs : "") + (close ? "\n" + closeDefs : ""));
    }

    // Cast shadow: clumps and pendants thrown by the shared sun, the stems as bands, one soft union.
    function shadow() {
        let d = "";
        const ell = (x, y, rx, ry) => { track([x + rx + 0.9, y + ry + 0.9]); d += ellipseD(x, y, rx, ry); };
        for (const m of masses) { const h = -m.y; ell(m.x + 0.5 * h, 0.25 * h, m.R * 0.88, m.R * 0.5); }
        for (const p of pendants) for (const t of p.tufts) { const h = -t.y; ell(t.x + 0.5 * h, 0.25 * h, t.R * 0.9, t.R * 0.55); }
        for (const S of [stemA, stemB]) {
            const A = [], B = [];
            S.pts.forEach((p, k) => {
                const h = -p[1], q = [p[0] + 0.5 * h, 0.25 * h], w = S.ws[k] * 0.45;
                A.push([q[0] - 0.45 * w, q[1] + 0.9 * w]); B.push([q[0] + 0.45 * w, q[1] - 0.9 * w]);
            });
            d += polyD(clockwise([...A, ...B.reverse()]));
        }
        return doc(c, softShadow(d, 0.4) + contactShadow(0.9, 0.32), AG_DEFS);
    }

    for (const m of masses) { track([m.x - m.R - 0.3, m.y - m.R - 0.3]); track([m.x + m.R + 0.3, m.y + m.R + 0.3]); }
    const files = { "close.svg": lod(0, true), "lod0.svg": lod(0), "lod1.svg": lod(1), "lod2.svg": lod(2), "shadow.svg": shadow() };
    canvasCheck("birch", c, track.b);
    writeTree(dir, c, CLOSE, files, {
        displayName: "Birch",
        description: "Silver birch in ink and wash: 15 m, two slender white stems with black lenticels and a dark fissured foot, an airy crown of small leaf clumps with short hanging pendants.",
        size: { width: 7, depth: 7, height: 15 }
    });
}

// ---------------------------------------------------------------- WILLOW (2026-12-08)
// A weeping willow: a broad low dome built of overlapping drapes. Each drape is a rounded top of arching
// strands over a long curtain that falls nearly to the ground and ends in a ragged fringe of narrow leaf
// tongues. Back drapes arch highest and darkest; the two front drapes part in the middle, so the short,
// fissured trunk shows under a pair of shorter drapes. Light streaks hang down the lit (left) side of each
// drape; strand lines fan from its crown and fall straight down its face.
function willowInk(dir) {
    const { INK, f, P, polyD, mix, hatch, segsD, taperStroke, bezier, lerp, clamp, clockwise, inPoly } = ink;
    const c = { upm: 48, w: 1032, h: 960, ax: 360, ay: 648 };
    const CLOSE = 2.5, cClose = closeOf(c, CLOSE);
    const r = rng(31337);
    const pal = {
        deep: "#1b2614", core: "#26341d",
        barkLit: "#9c8b70", barkMid: "#6f604b", barkShade: "#463b2e"
    };
    // tones per row: back, middle, front: [shade, mid, lit]
    const rowTone = [
        ["#34482a", "#56703a", "#7f9a4a"],
        ["#435b30", "#6f8c42", "#9fb75c"],
        ["#4c6533", "#7e9b47", "#b3c768"]
    ];
    const track = boundsOf();

    // ---- The drapes, in screen meters (x right, y down, ground at 0): crown top, half width, mean hem.
    // The curtain splays outward as it falls (more on a drape's outer side than toward the parting).
    const drapes = [
        { x: -3.5, top: -10.7, hw: 2.7, hem: -2.3, row: 0, Y: 2.8 },
        { x: 3.9, top: -10.5, hw: 2.5, hem: -2.1, row: 0, Y: 2.8 },
        { x: 0.3, top: -12.0, hw: 3.1, hem: -2.8, row: 0, Y: 3.2 },
        { x: -5.0, top: -8.9, hw: 1.45, hem: -0.5, row: 1, Y: 0.4 },
        { x: 5.05, top: -8.7, hw: 1.35, hem: -0.4, row: 1, Y: 0.4 },
        { x: -1.5, top: -10.6, hw: 2.35, hem: -4.6, row: 1, Y: 0.6 },
        { x: 2.0, top: -10.2, hw: 2.15, hem: -4.2, row: 1, Y: 0.6 },
        { x: -3.25, top: -8.3, hw: 2.45, hem: 1.4, row: 2, Y: -2.6 },
        { x: 2.85, top: -8.0, hw: 2.25, hem: 1.6, row: 2, Y: -2.6 }
    ];
    drapes.forEach((d, k) => {
        d.id = `d${k}`; d.dh = d.hw * 0.58; d.sh = d.top + d.dh; d.seed = Math.floor(r() * 1e9);
        d.splay = (sg) => (Math.sign(d.x) === sg || Math.abs(d.x) < 0.5 ? 0.45 : 0.08) * (d.row === 0 ? 0.5 : 1);
    });

    // A hanging fringe from xa (right) to xb (left), its tongues hanging from base(x): the points of the
    // lower edge, right to left. Tongues stay full width most of their length, then pinch to a point.
    const TW = [0.46, 0.7, 1.15];
    function fringe(rr, xa, xb, base, { tw, len, notch, teeth = 0 }) {
        const n = Math.max(2, Math.round((xa - xb) / tw));
        const xs = [xa];
        for (let k = 1; k < n; k++) xs.push(lerp(xa, xb, (k + (rr() - 0.5) * 0.55) / n));
        xs.push(xb);
        const ny = xs.map((x, k) => base(x) - (k === 0 || k === n ? 0 : notch(rr)));
        const pts = [[xa, ny[0]]];
        for (let k = 0; k < n; k++) {
            const xr = xs[k], xl = xs[k + 1], yr = ny[k], yl = ny[k + 1], xm = (xr + xl) / 2;
            const tipX = xm + (rr() - 0.5) * (xr - xl) * 0.35;
            const tipY = Math.max(base(xm) + len(rr, xm), Math.max(yr, yl) + 0.3);
            const edge = (x0, y0, side) => {
                const m = Math.max(2, Math.round((tipY - y0) / 0.2)), out = [];
                for (let j = 1; j < m; j++) {
                    const t = j / m, x = tipX + (x0 - tipX) * (1 - t ** 2.4), y = lerp(y0, tipY, t);
                    const tooth = teeth && j % 2 ? teeth * (1 - t * 0.5) : 0;
                    out.push([x + side * tooth, y + tooth * 0.8]);
                }
                return out;
            };
            pts.push(...edge(xr, yr, 1), [tipX, tipY], ...edge(xl, yl, -1).reverse(), [xl, yl]);
        }
        return pts;
    }
    const lenNoise = (seed) => { const a = rng(seed); const p = [a() * 6, a() * 6]; return (x) => 0.5 + 0.3 * Math.sin(x * 1.3 + p[0]) + 0.2 * Math.sin(x * 2.9 + p[1]); };

    // The outline of a drape at a level: a dome of small arches (the strands' tops), the curtain's sides
    // (with a few strand gaps notched in), and the fringe.
    function drapeShape(d, level) {
        const rr = rng(d.seed + level * 101), ln = lenNoise(d.seed + 7);
        const { x, hw, dh, sh } = d;
        // The dome: a row of arches (bundles of strands arching over), of uneven heights, its crown leaning
        // toward the tree's middle, where the strands come from.
        const dome = [], bumps = [1.05, 1.5, 2.4][level], N = Math.max(4, Math.round(Math.PI * hw / bumps));
        const per = level === 2 ? 3 : 5, dr = rng(d.seed + 3);
        const bh = Array.from({ length: N }, () => 0.1 + dr() ** 1.5 * 0.26);
        const skew = -Math.sign(x) * 0.12 * hw * Math.min(1, Math.abs(x) / 3);
        for (let k = 0; k <= N * per; k++) {
            const t = k / (N * per), th = Math.PI * (1 - t), seg = Math.min(N - 1, Math.floor(t * N)), fr = t * N - seg;
            const bump = (level === 2 ? 0.5 : 1) * bh[seg] * Math.sin(Math.PI * fr) ** 0.7;
            dome.push([x + (hw + bump) * Math.cos(th) + skew * Math.sin(th) ** 2, sh - (dh + bump) * Math.sin(th)]);
        }
        // The hem follows the curtain's round footprint: in front it hangs lowest at the middle, behind highest.
        const foot = (xx) => 0.5 * Math.sqrt(Math.max(0, 42 - xx * xx));
        const curve = [-1, 0.5, 1][d.row];
        const base = (xx) => d.hem - 0.95 + curve * (foot(xx) - foot(x)) + 0.2 * Math.sin(xx * 0.9 + d.seed % 7);
        const side = (sg) => {
            const sp = d.splay(sg), x0 = x + sg * hw, y0 = sh, y1 = base(x0 + sg * (sp - 0.12)), out = [];
            // The side is a sheaf of strands: each bows out to a point and the next starts a little inside it.
            const seg = [0.75, 1.1, 99][level], m = Math.max(2, Math.round((y1 - y0) / seg));
            const sx = (t) => x0 + sg * (sp * t ** 1.3 + 0.08 * Math.sin(Math.PI * t) - 0.12 * t ** 3);
            for (let j = 1; j < m; j++) {
                const t = j / m, y = lerp(y0, y1, t), xx = sx(t);
                if (level < 2 && t > 0.08) {
                    const dep = (0.1 + rr() * 0.14) * (level ? 1.4 : 1), tm = (j - 0.45) / m;
                    out.push([sx(tm) + sg * dep * 0.5, lerp(y0, y1, tm)], [xx + sg * dep * 0.35, y - 0.06], [xx - sg * dep, y - 0.02]);
                } else out.push([xx, y]);
            }
            return { pts: out, end: [x0 + sg * (sp - 0.12), y1] };
        };
        const R = side(1), L = side(-1);
        const fr = fringe(rr, R.end[0], L.end[0], base, {
            tw: TW[level], teeth: [0.045, 0.03, 0][level],
            len: (q, xx) => (0.35 + q() ** 1.7 * 1.6) * (0.6 + 0.8 * ln(xx)),
            notch: (q) => 0.05 + q() ** 2.5 * 1.3
        });
        const outline = [...dome, ...R.pts, ...fr, ...L.pts.reverse()];
        outline.forEach(track);
        // Tone regions (clipped to the drape), lit as one mass: the light falls on the tree's upper left, so
        // the mid tone covers all but its lower right and the lit tone its upper left; each drape also turns
        // into shade down its own right edge. Both regions end in hanging streaks, so the light runs down the
        // curtain in strands.
        const streak = { tw: TW[level] * 0.8, teeth: 0, len: (q) => 0.3 + q() ** 1.5 * [1.5, 1.2, 0.9][level], notch: (q) => q() ** 2 * 0.6 };
        const xr = x + hw + d.splay(1);
        const turn = (x0, x1, yy) => (xx) => lerp(6, yy, ink.smooth(x0, x1, xx));
        const region = (base2) => [[x - hw - 1, d.top - 1.5], [xr + 0.6, d.top - 1.5], ...fringe(rr, xr + 0.6, x - hw - 1, base2, streak)];
        const gMid = (xx) => lerp(3.2, -9.2, clamp((xx + 6.5) / 13, 0, 1) ** 1.6), gLit = (xx) => lerp(-0.5, -13.5, clamp((xx + 6.8) / 10.5, 0, 1) ** 1.15);
        const sMid = turn(x + hw * 0.25, x + hw * 0.85, sh + 0.3), sLit = turn(x - hw * 0.3, x + hw * 0.45, d.top - 0.5);
        const mid = region((xx) => Math.min(gMid(xx), sMid(xx)));
        const lit = region((xx) => Math.min(gLit(xx), sLit(xx)));
        return { outline, mid, lit, base, d: polyD(outline) };
    }
    const S = [0, 1, 2].map(level => drapes.map(d => drapeShape(d, level)));

    // Strand lines: each fans out from the drape's crown, arches over its dome and falls straight down its
    // face into the fringe.
    function strandLines(d, level) {
        const rr = rng(d.seed + 999 + level), shape = S[level][drapes.indexOf(d)];
        const n = Math.max(2, Math.round(2 * d.hw / [0.62, 1.05, 9][level])), out = [];
        const domeAt = (th, k) => [d.x + d.hw * k * Math.cos(th), d.sh - d.dh * k * Math.sin(th)];
        for (let i = 0; i < n; i++) {
            const th = lerp(0.08 * Math.PI, 0.92 * Math.PI, (i + 0.5 + (rr() - 0.5) * 0.8) / n);
            if (rr() < 0.18) continue;
            const th0 = Math.PI / 2 + (th - Math.PI / 2) * (0.55 + rr() * 0.15);
            const A = domeAt(th0, 0.7 + rr() * 0.15), E = domeAt(th, 0.9), C = domeAt((th + th0) / 2, 1.05);
            const pts = [];
            for (let k = 0; k <= 6; k++) { const t = k / 6, q = 1 - t; pts.push([q * q * A[0] + 2 * q * t * C[0] + t * t * E[0], q * q * A[1] + 2 * q * t * C[1] + t * t * E[1]]); }
            const yEnd = lerp(E[1] + 1.6, shape.base(E[0]) + 0.6, 0.3 + rr() * 0.7), sway = (rr() - 0.5) * 0.3;
            const cs = Math.cos(th), out0 = cs * d.splay(Math.sign(cs) || 1) * Math.abs(cs);
            const m = Math.max(3, Math.round((yEnd - E[1]) / 0.35));
            for (let k = 1; k <= m; k++) { const t = k / m; pts.push([E[0] + out0 * t ** 1.3 + sway * t * t, lerp(E[1], yEnd, t)]); }
            const na = 7 / pts.length;
            out.push({ pts, d: taperStroke(pts, [0.065, 0.11, 0][level], (t) => t < na ? 0.3 + 0.7 * t / na : 1 - 0.75 * (t - na) / (1 - na)) });
        }
        return out;
    }
    const SL = [0, 1].map(level => drapes.map(d => strandLines(d, level)));

    // ---- Trunk and four limbs arching up into the crown (mostly hidden; seen through the parting).
    const W = (w0, w1, flare = 0, k = 8) => (t) => lerp(w0, w1, t) + flare * (1 - t) ** k;
    const trunk = { pts: bezier([0.05, 0.15], [-0.2, -1.2], [0.15, -2.4], [-0.1, -3.5], 12), w: W(1.05, 0.8, 0.6), main: true };
    const limbs = woodRibbons([
        { pts: bezier([-0.35, -3.2], [-1.2, -4.5], [-2.6, -5.8], [-3.4, -8.6], 12), w: W(0.52, 0.2) },
        { pts: bezier([0.25, -3.2], [1.2, -4.4], [2.6, -5.6], [3.5, -8.4], 12), w: W(0.5, 0.2) },
        { pts: bezier([-0.15, -3.4], [-0.6, -5.3], [-1.0, -7.1], [-1.2, -9.4], 12), w: W(0.5, 0.18) },
        { pts: bezier([0.0, -3.5], [0.4, -5.4], [0.8, -7.3], [1.3, -9.6], 12), w: W(0.5, 0.18) },
        trunk
    ]);
    for (const L of limbs) L.furrows = woodFurrows(r, L, L === trunk ? [-0.34, -0.16, 0.02, 0.18, 0.32, 0.44] : [-0.1, 0.25], { len: [2, 4], gap: [1, 1], width: (fr) => fr > 0 ? 0.075 : 0.05, wob: 0.05, freq: 1.1 });
    const trunkHatch = hatch(r, { inside: [ink.band(trunk.pts, trunk.ws, 0.15, 0.5, trunk.side)], angle: -0.95, spacing: 0.12, drop: 0.15, minLen: 0.06 });

    // The dark inside of the tree, seen through the gaps between tongues and under the parting.
    const coreShape = (level) => {
        const rr = rng(4242 + level), dome = [];
        for (let k = 0; k <= 24; k++) { const th = Math.PI * (1 - k / 24); dome.push([0.1 + 5.5 * Math.cos(th), -8.2 - 2.4 * Math.sin(th)]); }
        const fr = fringe(rr, 5.4, -5.2, (xx) => -2.6 + Math.abs(xx) * 0.12, { tw: TW[level], len: (q) => 0.3 + q() * 0.9, notch: (q) => q() ** 2 * 0.8 });
        return [...dome, [5.6, -6], ...fr, [-5.4, -6]];
    };
    const core = [0, 1, 2].map(coreShape);

    // Hatching in each drape's shade (outside its mid region), at two spacings.
    const H = [0, 1].map(level => drapes.map((d, k) => {
        const sp = [0.15, 0.3][level];
        const segs = hatch(rng(d.seed + 5 + level), { inside: [S[level][k].outline], outside: [S[level][k].mid], angle: -0.95, spacing: sp, drop: 0.12, minLen: sp * 0.8 });
        const cross = d.row === 0 ? hatch(rng(d.seed + 9 + level), { inside: [S[level][k].outline], outside: [S[level][k].mid], angle: 0.42, spacing: sp * 1.3, drop: 0.3, minLen: sp }) : [];
        return segsD(segs) + segsD(cross);
    }));

    // ---- Close-up (own stream): narrow willow leaves along the fringe, the dome's edge and down the strand
    // lines, culled where a later drape covers them; finer bark.
    const r3 = rng(31459);
    const willowLeaf = (wid) => {
        const top = [], bot = [], Nn = 12;
        for (let k = 0; k <= Nn; k++) { const t = k / Nn, hw = wid * Math.sin(Math.PI * Math.pow(t, 0.75)); top.push([t, -hw]); bot.push([t, hw * 0.9]); }
        return polyD([[-0.06, 0], ...top, ...bot.reverse()]);
    };
    const leafString = (rs) => {
        let s = "";
        for (let y = 0.05, sg = 1; y < 1; y += 0.16 + rs() * 0.06, sg = -sg) s += ink.useAt(rs() < 0.5 ? "wl" : "wm", sg * 0.03, y, Math.PI / 2 + sg * (0.4 + rs() * 0.35), 0.24 + rs() * 0.08);
        return s;
    };
    const rs = rng(31477);
    const closeDefs = `<path id="wl" d="${willowLeaf(0.15)}"/><path id="wm" d="${willowLeaf(0.11)}"/>`
        + `<g id="ls1">${leafString(rs)}</g><g id="ls2">${leafString(rs)}</g>`;
    const closeLeaves = drapes.map((d, k) => {
        const later = S[0].slice(k + 1).map(s => s.outline), sh = S[0][k];
        const buckets = { lit: [], mid: [], shade: [] };
        const put = (p, ang, size) => {
            if (later.some(poly => inPoly(p, poly))) return;
            const tone = inPoly(p, sh.lit) ? "lit" : inPoly(p, sh.mid) ? "mid" : "shade";
            buckets[tone].push(ink.useAt(r3() < 0.5 ? "wl" : "wm", p[0], p[1], ang, size));
        };
        // along the outline (dome and fringe), every ~0.17 m, leaves hanging off the edge
        const o = sh.outline;
        let acc = 0;
        for (let i = 0; i < o.length; i++) {
            const a = o[i], b = o[(i + 1) % o.length], seg = Math.hypot(b[0] - a[0], b[1] - a[1]);
            for (acc += seg; acc >= 0.17; acc -= 0.17) {
                if (r3() < 0.15) continue;
                const t = 1 - (acc - 0.17) / seg, p = [lerp(a[0], b[0], t), lerp(a[1], b[1], t)];
                const onDome = p[1] < d.sh;
                const outA = onDome ? Math.atan2((p[1] - d.sh) / d.dh, (p[0] - d.x) / d.hw) : Math.PI / 2;
                const ang = onDome ? outA + (Math.PI / 2 - outA) * 0.75 + (r3() - 0.5) * 0.5 : Math.PI / 2 + (r3() - 0.5) * 0.7;
                put([p[0] - Math.cos(ang) * 0.12, p[1] - Math.sin(ang) * 0.12], ang, 0.3 + r3() * 0.12);
            }
        }
        // down the strand lines, alternating sides
        for (const s of SL[0][k]) {
            for (let i = 7; i < s.pts.length; i++) {
                const p = s.pts[i];
                for (const sg of [-1, 1]) if (r3() < 0.75) put([p[0] + sg * 0.04, p[1] - 0.1 + r3() * 0.2], Math.PI / 2 + sg * (0.35 + r3() * 0.4), 0.28 + r3() * 0.1);
            }
        }
        // between them, fainter strings of leaves (a meter of string defined once, placed down each column)
        const strings = { lit: [], mid: [], shade: [] };
        for (let xx = d.x - d.hw + 0.15 + r3() * 0.2; xx < d.x + d.hw; xx += 0.3 + r3() * 0.12) {
            const u = (xx - d.x) / d.hw, y0 = d.sh - d.dh * Math.sqrt(Math.max(0, 1 - u * u)) + 0.25 + r3() * 0.3;
            const y1 = sh.base(xx) + r3() * 0.6, spl = u * d.splay(Math.sign(u) || 1);
            for (let y = y0; y < y1 - 0.3; y += 1) {
                const t = (y - d.sh) / Math.max(1, sh.base(xx) - d.sh), px = xx + spl * clamp(t, 0, 1) ** 1.3;
                const p = [px, y + 0.5];
                if (!inPoly(p, o) || later.some(poly => inPoly(p, poly))) continue;
                const tone = inPoly(p, sh.lit) ? "lit" : inPoly(p, sh.mid) ? "mid" : "shade";
                strings[tone].push(`<use href="#ls${r3() < 0.5 ? 1 : 2}" transform="translate(${f(px)} ${f(y)})"/>`);
            }
        }
        buckets.strings = strings;
        return buckets;
    });
    const fineBark = [];
    for (const L of limbs) fineBark.push(...woodFurrows(r3, L, L === trunk ? [-0.42, -0.25, -0.08, 0.1, 0.26, 0.4] : [-0.3, 0.05, 0.35], { len: [1, 2], gap: [1, 2], width: () => 0.03, wob: 0.03 }));

    const lw = [0.055, 0.13, 0.3], sh = [[0.07, 0.09], [0.15, 0.18], [0.26, 0.32]];
    const woodLw = [0.05, 0.11, 0.24], woodSh = [[0.06, 0.07], [0.12, 0.14], [0.22, 0.26]];
    const leafTone = (t, row) => { const [s, m, l] = rowTone[row]; return t === "lit" ? [mix(l, "#e4e9b8", 0.25), l] : t === "mid" ? [mix(m, l, 0.4), m] : [mix(s, m, 0.4), s]; };

    function drapeSvg(k, level, close) {
        const d = drapes[k], s = S[level][k], [shade, midT, litT] = rowTone[d.row];
        let o = `<use href="#${d.id}" fill="${INK}" stroke="${INK}" stroke-width="${f(lw[level] * 2)}"/>`
            + `<use href="#${d.id}" transform="translate(${f(sh[level][0])} ${f(sh[level][1])})" fill="${INK}"/>`
            + `<use href="#${d.id}" fill="${shade}"/>`
            + `<g clip-path="url(#c${d.id})"><path d="${polyD(s.mid)}" fill="${midT}"/><path d="${polyD(s.lit)}" fill="${litT}"/>`;
        if (level < 2) {
            o += `<path d="${H[level][k]}" fill="none" stroke="${INK}" stroke-width="${f([0.03, 0.06][level])}" opacity=".55"/>`;
            o += `<path d="${SL[level][k].map(x => x.d).join("")}" fill="${mix(shade, pal.deep, 0.5)}" opacity=".7"/>`;
        }
        if (close) {
            const b = closeLeaves[k];
            const strT = { lit: mix(litT, midT, 0.45), mid: mix(midT, shade, 0.45), shade: mix(shade, pal.deep, 0.35) };
            o += `<g stroke="${INK}" stroke-width=".03" stroke-opacity=".25">`;
            for (const t of ["shade", "mid", "lit"]) if (b.strings[t].length) o += `<g fill="${strT[t]}">${b.strings[t].join("")}</g>`;
            o += `</g><g stroke="${INK}" stroke-width=".035" stroke-opacity=".45">`;
            for (const t of ["shade", "mid", "lit"]) {
                const [a, b2] = leafTone(t, d.row), half = Math.ceil(b[t].length / 2);
                o += `<g fill="${b2}">${b[t].slice(0, half).join("")}</g><g fill="${a}">${b[t].slice(half).join("")}</g>`;
            }
            o += `</g>`;
        }
        return o + `</g>\n`;
    }

    function lod(level, close = false) {
        const defs = drapes.map((d, k) => `<path id="${d.id}" d="${S[level][k].d}"/><clipPath id="c${d.id}"><use href="#${d.id}"/></clipPath>`).join("\n") + (close ? "\n" + closeDefs : "");
        let s = `<path d="${polyD(core[level])}" fill="${pal.deep}" stroke="${INK}" stroke-width="${f(lw[level] * 2)}"/>\n`;
        drapes.forEach((d, k) => { if (d.row === 0) s += drapeSvg(k, level, close); });
        s += woodPaint(limbs, level, {
            pal: { lit: pal.barkLit, mid: pal.barkMid, shade: pal.barkShade }, lw: woodLw, sh: woodSh,
            extra: (L, lv) => lv === 0 && L.furrows.length ? `<path d="${L.furrows.join("")}" fill="${INK}" opacity=".8"/>` : ""
        });
        if (level === 0) s += `<path d="${segsD(trunkHatch)}" fill="none" stroke="${INK}" stroke-width=".028" opacity=".6"/>`;
        if (close) s += `<path d="${fineBark.join("")}" fill="${INK}" opacity=".5"/>`;
        s += "\n";
        drapes.forEach((d, k) => { if (d.row > 0) s += drapeSvg(k, level, close); });
        return doc(close ? cClose : c, s, defs);
    }

    // Cast shadow: each drape's coarse outline stood up as a sheet at its depth and thrown by the shared sun,
    // so the domes land far out and the fringes near the foot. One soft union.
    function shadow() {
        let d = "";
        drapes.forEach((dr, k) => {
            const pts = S[2][k].outline.map(([sx, sy]) => SUN3(sx, dr.Y, -sy - 0.5 * dr.Y));
            pts.forEach(p => track([p[0] + 0.6, p[1] + 0.6]));
            d += polyD(clockwise(pts));
        });
        for (let h = 0.3; h <= 3.4; h += 0.5) d += ink.ellipseD(0.5 * h, 0.25 * h, 0.7, 0.45);
        // the crown's body between the drapes, so the shadow is one mass and not a set of lobes
        for (const [z, rx, ry] of [[3, 5.6, 2.9], [6.5, 5.6, 2.9], [9.5, 4.8, 2.5]]) { const p = SUN3(0.2, 0.5, z); d += ink.ellipseD(p[0], p[1], rx, ry); }
        return doc(c, softShadow(d, 0.38) + contactShadow(1.6, 0.55), AG_DEFS);
    }

    const files = { "close.svg": lod(0, true), "lod0.svg": lod(0), "lod1.svg": lod(1), "lod2.svg": lod(2), "shadow.svg": shadow() };
    canvasCheck("willow", c, track.b);
    writeTree(dir, c, CLOSE, files, {
        displayName: "Willow",
        description: "Weeping willow in ink and wash: 12 m, a broad low dome of drapes whose strands fall in a curtain of narrow leaves nearly to the ground, parted over a short, fissured trunk.",
        size: { width: 13, depth: 13, height: 12 }
    });
}

// ---------------------------------------------------------------- CHERRY (2026-12-08)
// A flowering cherry: a short dark trunk splitting low into crooked limbs that spread wide, carrying the
// blossom in flat-bottomed tiers of puffy cloud. Between the tiers the dark limbs show; the bark has the
// cherry's horizontal lenticel bands; fallen petals lie scattered on the ground. Built in 3D (clouds and limbs
// share one space), so the cast shadow comes from the same shapes.
function cherryInk(dir) {
    const { INK, f, P, polyD, mix, hatch, segsD, taperStroke, lerp, clamp, clockwise, inPoly, ellipseD, LIGHT, dot } = ink;
    const c = { upm: 48, w: 816, h: 704, ax: 312, ay: 480 };
    const CLOSE = 2.5, cClose = closeOf(c, CLOSE);
    const r = rng(41017);
    const pal = {
        deep: "#8a4a60", shade: "#bf7890", mid: "#e2a0b4", lit: "#f4c9d5", top: "#fde6ec",
        floret: "#fff4f6", eye: "#b04f6c", petal: "#efb9c8", petal2: "#e49fb3",
        barkLit: "#7d5d58", barkMid: "#4e3636", barkShade: "#2f2021", lenti: "#a88e86"
    };
    const tr = (v) => `translate(${f(v[0])} ${f(v[1])})`;
    const track = boundsOf();
    const proj = (p) => P3(p[0], p[1], p[2]);

    // ---- Limbs in 3D: crooked polylines (straight runs between kinks), each ending under a cloud.
    const kink = (pts) => pts.map((p, i) => i === 0 ? p : [p[0] + (r() - 0.5) * 0.3, p[1] + (r() - 0.5) * 0.3, p[2] + (r() - 0.5) * 0.25]);
    const F = [0.2, 0, 1.75];
    const limbSpec = [
        { pts: [[0, 0, -0.1], [0.08, 0, 0.9], F], w: [0.8, 0.62], flare: 0.55, trunk: true },
        { pts: [F, [-1.1, -0.2, 2.3], [-2.4, -0.3, 2.65], [-3.9, -0.5, 3.0]], w: [0.4, 0.13] },
        { pts: [F, [1.3, 0.2, 2.4], [2.6, 0.3, 2.85], [4.0, 0.3, 3.2]], w: [0.38, 0.13] },
        { pts: [F, [-0.55, 0.3, 3.1], [-1.7, 0.6, 4.2], [-2.9, 0.8, 4.8]], w: [0.36, 0.12] },
        { pts: [F, [0.85, 0.1, 3.2], [1.9, 0.4, 4.1], [3.1, 0.6, 4.6]], w: [0.35, 0.12] },
        { pts: [F, [0.1, -0.8, 2.6], [-0.4, -1.1, 3.7], [-0.6, -1.2, 4.6]], w: [0.3, 0.11] },
        { pts: [F, [0.4, 1.1, 3.3], [0.7, 1.9, 4.6], [0.9, 2.1, 5.3]], w: [0.32, 0.11] }
    ];
    const subSpec = [
        { from: [3, 2], pts: [[-1.9, 0.5, 5.4], [-1.6, 0.3, 6.5]], w: [0.17, 0.07] },
        { from: [4, 2], pts: [[1.9, 0.2, 5.4], [1.6, 0.0, 6.6]], w: [0.17, 0.07] },
        { start: [0.0, -0.15, 1.15], pts: [[-0.9, -1.1, 2.0], [-2.0, -2.2, 3.0]], w: [0.2, 0.07] },
        { start: [0.15, -0.15, 1.35], pts: [[1.0, -1.0, 2.2], [2.0, -2.0, 3.1]], w: [0.19, 0.07] },
        { from: [6, 2], pts: [[0.3, 2.4, 4.4], [0.1, 2.6, 3.7]], w: [0.15, 0.07] },
        { from: [6, 2], pts: [[0.5, 1.8, 6.4], [0.1, 1.5, 7.2]], w: [0.15, 0.07] },
        { from: [1, 2], pts: [[-3.0, 0.4, 3.6], [-4.3, 1.3, 4.3]], w: [0.15, 0.06] },
        { from: [2, 2], pts: [[3.4, -0.6, 3.1], [4.6, -1.2, 3.0]], w: [0.14, 0.06] }
    ];
    for (const L of limbSpec) if (!L.trunk) L.pts = [L.pts[0], ...kink(L.pts.slice(1))];
    for (const s of subSpec) { s.pts = [s.start || limbSpec[s.from[0]].pts[s.from[1]], ...kink(s.pts)]; }
    // every tip ends inside its cloud, not at its underside
    for (const s of [...limbSpec.filter(L => !L.trunk), ...subSpec]) { const e = s.pts[s.pts.length - 1]; s.pts[s.pts.length - 1] = [e[0], e[1], e[2] + 0.45]; }
    subSpec.push(
        { from: [3, 3], pts: [[-4.0, 0.6, 5.3], [-4.7, 0.4, 5.9]], w: [0.12, 0.05] },
        { from: [4, 3], pts: [[4.1, 0.6, 5.1], [4.8, 0.5, 5.8]], w: [0.12, 0.05] },
        { from: [2, 2], pts: [[3.4, 1.3, 3.6], [4.0, 2.0, 4.4]], w: [0.12, 0.05] }
    );
    for (const s of subSpec.slice(-3)) s.pts = [limbSpec[s.from[0]].pts[s.from[1]], ...s.pts];
    // Each 3D polyline to a screen ribbon: every straight run subdivided, so the kinks stay sharp.
    const toRibbon = (spec, depth) => {
        const pts3 = [];
        for (let i = 0; i < spec.pts.length - 1; i++) for (let k = 0; k < 4; k++) { const a = spec.pts[i], b = spec.pts[i + 1], t = k / 4; pts3.push(a.map((v, j) => lerp(v, b[j], t))); }
        pts3.push(spec.pts[spec.pts.length - 1]);
        const flare = spec.flare || 0;
        return { pts3, pts: pts3.map(proj), w: (t) => lerp(spec.w[0], spec.w[1], t) + flare * (1 - t) ** 7, depth, trunk: spec.trunk };
    };
    const wood = woodRibbons([...limbSpec.map(s => toRibbon(s, 0)), ...subSpec.map(s => toRibbon(s, 1))]);
    for (const L of wood) L.pts.forEach(track);
    // Lenticels: short light dashes across the bark, perpendicular to the limb, in loose bands.
    const lenticels = (rr, L, step, len) => {
        let d = "";
        for (let i = 1; i < L.pts.length - 1; i++) {
            if (rr() < 0.25) continue;
            for (let k = 0; k < 3; k++) {
                // straight across the limb at one point along it (woodAt rounds the index, so pick it once)
                const fr = -0.38 + rr() * 0.6, at = i + (k === 0 ? 0 : rr() < 0.5 ? -0.5 : 0.5), ln = len * (0.6 + rr() * 0.8);
                const a = woodAt(L, at, fr - ln), b = woodAt(L, at, fr + ln);
                if (Math.hypot(b[0] - a[0], b[1] - a[1]) > 0.02) d += taperStroke([a, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], b], L.trunk ? 0.055 : 0.04);
            }
        }
        return d;
    };
    for (const L of wood) L.lent = L.ws[0] > 0.25 ? lenticels(r, L, 1, 0.13) : "";

    // ---- Blossom clouds in 3D (center of the underside, half width w, height h), three tiers.
    const cloudSpec = [
        [-4.3, -0.3, 3.1, 2.0, 1.2], [4.3, 0.2, 3.3, 2.0, 1.2], [-2.2, -2.1, 2.9, 1.85, 1.15], [2.05, -2.0, 3.0, 1.85, 1.15],
        [0.1, 2.6, 3.6, 2.2, 1.2], [-4.3, 1.6, 4.1, 1.6, 1.1], [4.7, -1.3, 2.95, 1.3, 1.0], [4.0, 2.0, 4.0, 1.5, 1.05],
        [-3.0, 0.8, 4.8, 2.0, 1.3], [3.2, 0.6, 4.65, 1.95, 1.3], [-0.6, -1.3, 4.45, 1.95, 1.25], [1.0, 2.1, 5.25, 2.0, 1.25],
        [-1.9, 0.3, 6.3, 1.85, 1.25], [1.95, 0.1, 6.4, 1.85, 1.25], [0.1, 1.5, 7.05, 1.6, 1.2], [-4.8, 0.4, 5.6, 1.1, 0.95], [4.9, 0.5, 5.4, 1.05, 0.95]
    ];
    const clouds = cloudSpec.map(([X, Y, Z, w, h], k) => {
        const s = proj([X, Y, Z]);
        const p = [s[0] / 5.5, (s[1] + 5.2) / 3.2];
        const light = clamp(0.5 + 0.55 * dot(p, LIGHT) - (Y > 1.2 ? 0.18 : 0) + (Z > 6 ? 0.15 : 0), 0, 1);
        // outer clouds droop at their outer end, like the limb carrying them
        const tilt = Math.sign(X) * (0.05 + r() * 0.2) * Math.min(1, Math.abs(X) / 3) + (r() - 0.5) * 0.12;
        return { X, Y, Z, w, h, sx: s[0], sy: s[1], light, tilt, hump: (r() - 0.5) * 0.6, id: `b${k}`, seed: Math.floor(r() * 1e9) };
    }).sort((a, b) => b.Y - a.Y || a.Z - b.Z);
    clouds.forEach((cl, k) => { cl.id = `b${k}`; });

    // A cloud is the union of puffs: a row of big ones over the top, small ones along the flat underside,
    // and a few inside. Its outline is traced by rays from its middle.
    function puffs(cl, level) {
        const rr = rng(cl.seed + level * 31), out = [];
        const big = [0.5, 0.68, 0.95][level], small = [0.3, 0.42, 0.6][level];
        // each cloud tilts a little with its limb, and its crown is lopsided (the hump off center)
        const tilt = cl.tilt, hump = cl.hump;
        const nT = Math.max(2, Math.round(2 * cl.w / (big * 1.25)));
        for (let i = 0; i < nT; i++) {
            const u = lerp(-0.86, 0.86, (i + 0.5 + (rr() - 0.5) * 0.4) / nT), R = big * (0.75 + rr() * 0.45) * (1 - 0.25 * Math.abs(u));
            const prof = Math.sqrt(Math.max(0, 1 - ((u - hump) / (1 + Math.abs(hump))) ** 2));
            out.push({ x: cl.sx + u * cl.w, y: cl.sy + tilt * u - cl.h * 0.62 * prof - rr() * 0.22 + R * 0.35, R, top: true });
        }
        const nB = Math.max(2, Math.round(2 * cl.w / (small * 1.5)));
        for (let i = 0; i < nB; i++) {
            const u = lerp(-0.92, 0.92, (i + 0.5 + (rr() - 0.5) * 0.3) / nB), R = small * (0.8 + rr() * 0.4);
            out.push({ x: cl.sx + u * cl.w, y: cl.sy + tilt * u - R * 0.55 + Math.abs(u) ** 2 * -0.15, R });
        }
        for (let i = 0; i < 3; i++) out.push({ x: cl.sx + (i - 1) * cl.w * 0.5, y: cl.sy + tilt * (i - 1) * 0.5 - cl.h * 0.35, R: cl.h * 0.42, inner: true });
        return out;
    }
    function trace(ps, cx, cy, n) {
        const pts = [];
        for (let k = 0; k < n; k++) {
            const a = (k / n) * TAU, d = [Math.cos(a), Math.sin(a)];
            let best = 0;
            for (const p of ps) {
                const o = [cx - p.x, cy - p.y], b = dot(o, d), cc = dot(o, o) - p.R * p.R, disc = b * b - cc;
                if (disc >= 0) best = Math.max(best, -b + Math.sqrt(disc));
            }
            pts.push([cx + d[0] * best, cy + d[1] * best]);
        }
        return pts;
    }
    const circlesD = (ps, k = 1, dx = 0, dy = 0) => ps.map(p => ellipseD(p.x + dx * p.R, p.y + dy * p.R, p.R * k, p.R * k)).join("");
    const G = [0, 1, 2].map(level => clouds.map(cl => {
        const ps = puffs(cl, level), cy = cl.sy - cl.h * 0.4;
        const outline = trace(ps, cl.sx, cy, [200, 120, 64][level]);
        outline.forEach(track);
        return { ps, outline, d: polyD(outline) };
    }));
    const tones = (cl) => ({
        under: mix(pal.deep, pal.shade, cl.light * 0.35), shade: mix(pal.deep, pal.shade, 0.55 + cl.light * 0.45),
        mid: mix(pal.shade, pal.mid, 0.5 + cl.light * 0.5), lit: mix(pal.mid, pal.lit, 0.45 + cl.light * 0.55)
    });
    // Shade hatching: inside the cloud, outside its puffs' lit-side copies.
    const H0 = clouds.map((cl, k) => {
        const g = G[0][k], rr = rng(cl.seed + 77);
        const bright = g.ps.filter(p => !p.inner).map(p => ink.ringPoly(ink.scallopRing(rr, { cx: p.x - p.R * 0.12, cy: p.y - p.R * 0.3, R: p.R * 0.95, size: 9, height: 0, irregular: 0 }), 2));
        return segsD(hatch(rr, { inside: [g.outline], outside: bright, angle: -0.95, spacing: 0.13, drop: 0.15 + cl.light * 0.4, minLen: 0.08 }));
    });
    // Florets: tiny five-petal flowers, pale over the lit puffs and rosy in the shade.
    const floretD = (() => {
        let d = "";
        for (let i = 0; i < 5; i++) { const a = -Math.PI / 2 + i * TAU / 5; d += ellipseD(Math.cos(a) * 0.55, Math.sin(a) * 0.55, 0.42, 0.42); }
        return d;
    })();
    const florets = (level, scale, perM2, close) => clouds.map((cl, k) => {
        const g = G[level][k], rr = rng(cl.seed + 131 + (close ? 7 : 0)), later = G[level].slice(k + 1).map(x => x.outline);
        const out = { pale: [], rose: [] };
        const n = Math.round(cl.w * 2 * cl.h * perM2);
        for (let i = 0; i < n; i++) {
            const p = [cl.sx + (rr() * 2 - 1) * cl.w * 1.05, cl.sy - rr() * cl.h * 1.25 + 0.15];
            if (!inPoly(p, g.outline) || later.some(o => inPoly(p, o))) continue;
            const lit = g.ps.some(q => q.top && Math.hypot(p[0] - (q.x - q.R * 0.15), p[1] - (q.y - q.R * 0.3)) < q.R * 0.8);
            const s = scale * (0.8 + rr() * 0.4);
            (lit || rr() < 0.25 ? out.pale : out.rose).push(`<use href="#fl" transform="translate(${f(p[0])} ${f(p[1])})rotate(${Math.round(rr() * 72)})scale(${f(s)})"/>`);
        }
        if (close) {
            // flowers standing out round the cloud's top edge
            for (let i = 0; i < g.outline.length; i += 2) {
                const p = g.outline[i];
                if (p[1] > cl.sy - 0.15 || later.some(o => inPoly(p, o)) || rr() < 0.25) continue;
                out.pale.push(`<use href="#fl" transform="translate(${f(p[0] + (rr() - 0.5) * 0.06)} ${f(p[1] + 0.03)})rotate(${Math.round(rr() * 72)})scale(${f(scale * (1 + rr() * 0.3))})"/>`);
            }
        }
        return out;
    });
    const F0 = florets(0, 0.085, 7, false), FC = florets(0, 0.1, 26, true);

    // Twigs poking out of the clouds' sides and underside.
    const twigs = clouds.map(cl => {
        const rr = rng(cl.seed + 9), out = [];
        // one or two short crooked twigs, out of a side low down, with a kink and a bud at the end
        for (const sg of [-1, 1]) {
            if (rr() < 0.35) continue;
            const a = [cl.sx + sg * cl.w * 0.8, cl.sy - cl.h * (0.15 + rr() * 0.2)];
            const m = [a[0] + sg * (0.2 + rr() * 0.12), a[1] + (rr() - 0.6) * 0.18];
            const b = [m[0] + sg * (0.12 + rr() * 0.12), m[1] - 0.05 - rr() * 0.15];
            out.push(taperStroke([a, m, b], 0.05, (t) => 1 - t * 0.8));
            [a, b].forEach(track);
        }
        return out.join("");
    });

    // ---- Fallen petals on the ground under and around the crown.
    const petals = (level) => {
        const rr = rng(5150 + level), n = [110, 45, 0][level], out = [[], []];
        for (let i = 0; i < n; i++) {
            const a = rr() * TAU, d = Math.sqrt(rr()) * 4.8 + (rr() < 0.3 ? rr() * 1.2 : 0);
            const X = Math.cos(a) * d, Y = Math.sin(a) * d;
            if (Math.hypot(X, Y) < 0.7) continue;
            const p = track(P3(X, Y, 0));
            out[rr() < 0.6 ? 0 : 1].push(ellipseD(p[0], p[1], 0.07, 0.04));
        }
        return out;
    };

    // ---- Close-up flower (own defs): five notched petals and a rosy eye.
    const flowerClose = (() => {
        let d = "";
        for (let i = 0; i < 5; i++) {
            const a = -Math.PI / 2 + i * TAU / 5, rot = (p) => [p[0] * Math.cos(a) - p[1] * Math.sin(a), p[0] * Math.sin(a) + p[1] * Math.cos(a)];
            const petal = [[0.1, 0], [0.45, -0.38], [0.92, -0.3], [1.0, -0.06], [0.86, 0], [1.0, 0.06], [0.92, 0.3], [0.45, 0.38]].map(rot);
            d += polyD(petal);
        }
        return d;
    })();

    const lw = [0.05, 0.12, 0.28], sh = [[0.06, 0.08], [0.13, 0.16], [0.24, 0.3]];
    const woodLw = [0.045, 0.1, 0.22], woodSh = [[0.05, 0.06], [0.1, 0.12], [0.2, 0.24]];

    function cloudSvg(k, level, close) {
        const cl = clouds[k], g = G[level][k], t = tones(cl);
        let s = `<use href="#${cl.id}" transform="${tr(sh[level])}" fill="${INK}"/><use href="#${cl.id}" fill="${t.under}"/>`
            + `<g clip-path="url(#k${cl.id})"><use href="#${cl.id}" transform="translate(-.05 -.2)" fill="${t.shade}"/>`;
        const top = g.ps.filter(p => p.top), rest = g.ps.filter(p => !p.top && !p.inner);
        s += `<path d="${circlesD([...top, ...rest], 0.92, -0.1, -0.22)}" fill="${t.mid}"/>`;
        s += `<path d="${circlesD(top.filter(p => p.x < cl.sx + cl.w * (0.2 + cl.light * 0.6)), 0.62, -0.22, -0.4)}" fill="${t.lit}"/>`;
        if (level === 0) {
            s += `<path d="${H0[k]}" fill="none" stroke="${INK}" stroke-width="${close ? ".022" : ".03"}" opacity=".5"/>`;
            const fl = close ? FC[k] : F0[k];
            s += `<g fill="${pal.floret}">${fl.pale.join("")}</g><g fill="${mix(t.mid, pal.lit, 0.3)}">${fl.rose.join("")}</g>`;
        }
        s += `</g>`;
        if (level === 0 && twigs[k]) s += `<path d="${twigs[k]}" fill="${pal.barkMid}" stroke="${INK}" stroke-width=".02"/>`;
        return s + "\n";
    }

    function lod(level, close = false) {
        const defs = clouds.map((cl, k) => `<path id="${cl.id}" d="${G[level][k].d}"/><clipPath id="k${cl.id}"><use href="#${cl.id}"/></clipPath>`).join("\n")
            + (level === 0 ? `\n<g id="fl"><path d="${close ? flowerClose : floretD}"/>${close ? `<circle r=".22" fill="${pal.eye}"/>` : ""}</g>` : "");
        const pet = petals(level);
        let s = "";
        if (pet[0].length) s += `<path d="${pet[0].join("")}" fill="${pal.petal}"/><path d="${pet[1].join("")}" fill="${pal.petal2}"/>\n`;
        // ink under every cloud at once, then the clouds behind the wood, the wood, the rest
        s += `<g fill="none" stroke="${INK}" stroke-width="${f(lw[level] * 2)}">${clouds.map(cl => `<use href="#${cl.id}"/>`).join("")}</g>\n`;
        const behind = (cl) => cl.Y > 1.8 && cl.Z < 6;
        clouds.forEach((cl, k) => { if (behind(cl)) s += cloudSvg(k, level, close); });
        s += woodPaint(wood, level, {
            pal: { lit: pal.barkLit, mid: pal.barkMid, shade: pal.barkShade }, lw: woodLw, sh: woodSh,
            extra: (L, lv) => lv === 0 && L.lent ? `<path d="${L.lent}" fill="${pal.lenti}" opacity=".85"/>` : ""
        });
        clouds.forEach((cl, k) => { if (!behind(cl)) s += cloudSvg(k, level, close); });
        return doc(close ? cClose : c, s, defs);
    }

    // Cast shadow: each cloud as a soft ellipse thrown from its height, the limbs and trunk as strips.
    function shadow() {
        let d = "";
        for (const cl of clouds) {
            const p = SUN3(cl.X, cl.Y, cl.Z + cl.h * 0.45);
            d += ellipseD(p[0], p[1], cl.w * 1.05, cl.h * 0.55 + 0.25);
            track([p[0] + cl.w + 1, p[1] + cl.h + 1]);
        }
        for (const L of wood) {
            const pts = L.pts3.map(q => SUN3(q[0], q[1], q[2]));
            const ws = L.pts3.map((_, i) => L.w(i / (L.pts3.length - 1)) * 0.9);
            d += polyD(clockwise(ink.band(pts, ws, -0.5, 0.5, [0, 1])));
        }
        return doc(c, softShadow(d, 0.36) + contactShadow(1.2, 0.45), AG_DEFS);
    }

    const files = { "close.svg": lod(0, true), "lod0.svg": lod(0), "lod1.svg": lod(1), "lod2.svg": lod(2), "shadow.svg": shadow() };
    canvasCheck("cherry", c, track.b);
    writeTree(dir, c, CLOSE, files, {
        displayName: "Cherry Blossom",
        description: "Flowering cherry in ink and wash: 8 m, crooked dark limbs spreading wide under flat-bottomed tiers of pink blossom, banded bark and fallen petals on the ground.",
        size: { width: 11, depth: 10, height: 8 }
    });
}
// ---------------------------------------------------------------- DEAD (2026-12-08)
// A dead tree: a tall bare snag of silver, weathered wood. The trunk snaps off in splinters near the top; the
// limbs go up in crooked, angular runs, some broken off short with pale splintered ends, the rest ending in
// fine forked twigs. Low on the trunk a few patches of dark bark still cling, a long split runs up the front,
// and there is a knot hole; a fallen limb lies on the ground. Built in 3D, so the shadow is the same skeleton.
function deadInk(dir) {
    const { INK, f, P, polyD, mix, segsD, taperStroke, lerp, clamp, clockwise, ellipseD, LIGHT, dot } = ink;
    const c = { upm: 40, w: 660, h: 660, ax: 252, ay: 500 };
    const CLOSE = 3, cClose = closeOf(c, CLOSE);
    const r = rng(60013);
    const pal = {
        lit: "#cdc7b8", mid: "#9e988b", shade: "#676156", twig: "#55504a", twigMid: "#8a8478", inner: "#e4dbc6", innerShade: "#b9ae96",
        bark: "#6c5b4a", barkLit: "#86735f", barkDark: "#3e3329", hole: "#1d1712", fallen: "#8f897d"
    };
    const track = boundsOf();
    const proj = (p) => track(P3(p[0], p[1], p[2]));
    const dirOf = (az, el) => [Math.cos(el) * Math.cos(az), Math.cos(el) * Math.sin(az), Math.sin(el)];
    const deg = Math.PI / 180;

    // ---- The skeleton in 3D. A ribbon spec: { pts3, w0, w1, broken, group } (group: back|trunk|front).
    const ribbons = [], twigs = [], caps = [];
    const sub = (pts, per = 3) => {
        const out = [];
        for (let i = 0; i < pts.length - 1; i++) for (let k = 0; k < per; k++) out.push(pts[i].map((v, j) => lerp(v, pts[i + 1][j], k / per)));
        out.push(pts[pts.length - 1]);
        return out;
    };
    // Twigs: forked thin strokes from a tip, two levels, mostly upward.
    // Three levels of forks, each crooked (a kink partway), spreading and mostly climbing.
    function twigSpray(p, d, len, rr, depth = 0) {
        const n = depth === 0 ? 3 + Math.floor(rr() * 2) : 2 + (rr() < 0.3 ? 1 : 0);
        for (let i = 0; i < n; i++) {
            const az = Math.atan2(d[1], d[0]) + (i - (n - 1) / 2) * 0.7 + (rr() - 0.5) * 0.6;
            const el = clamp(Math.asin(clamp(d[2], -1, 1)) * 0.7 + (rr() - 0.4) * 0.9, -0.5, 1.1);
            const dd = dirOf(az, el), L = len * (0.6 + rr() * 0.5);
            const kink = dirOf(az + (rr() - 0.5) * 0.7, el + (rr() - 0.5) * 0.5);
            const mid = [p[0] + dd[0] * L * 0.5, p[1] + dd[1] * L * 0.5, p[2] + dd[2] * L * 0.5];
            const end = [mid[0] + kink[0] * L * 0.5, mid[1] + kink[1] * L * 0.5, mid[2] + kink[2] * L * 0.5];
            twigs.push({ pts3: [p, mid, end], w: [0.06, 0.04, 0.025][depth], depth });
            if (depth < 2 && rr() < 0.85) twigSpray(end, kink, len * 0.6, rr, depth + 1);
        }
    }
    // A limb: crooked straight runs; forks at its kinks; a broken end or a spray of twigs.
    function limb(start, az, el, L, w0, { broken = false, forks = 1, depth = 0 } = {}) {
        const pts = [start];
        let p = start, a = az, e = el;
        const runs = 3;
        for (let k = 0; k < runs; k++) {
            const d = dirOf(a, e), l = L / runs * (0.8 + r() * 0.4);
            p = [p[0] + d[0] * l, p[1] + d[1] * l, p[2] + d[2] * l];
            pts.push(p);
            a += (r() - 0.5) * 1.2;
            e = clamp(e + (r() - 0.4) * 0.5, -0.2, 1.3);
        }
        const w1 = Math.max(0.05, w0 * 0.28);
        const spec = { pts3: sub(pts), w0, w1, broken, collar: true, group: "back" };
        ribbons.push(spec);
        if (broken) caps.push({ spec });
        else twigSpray(p, dirOf(a, e), 0.8 + L * 0.1, r);
        // side twigs along the outer part of the limb
        const sp = sub(pts);
        for (const u of [0.45, 0.7, 0.88]) {
            if (r() < 0.3 || broken) continue;
            const q = sp[Math.round(u * (sp.length - 1))], az2 = a + (r() < 0.5 ? -1 : 1) * (0.7 + r() * 0.6);
            twigSpray(q, dirOf(az2, e * 0.5 + 0.3), 0.6, r, 1);
        }
        for (let k = 1; k <= runs - 1 && depth < 1; k++) {
            if (r() > forks * 0.6) continue;
            const t = k / runs, w = lerp(w0, w1, t) * 0.65;
            if (w < 0.06) continue;
            limb(pts[k], a + (r() < 0.5 ? -1 : 1) * (0.5 + r() * 0.5), e + 0.2, L * (0.4 + r() * 0.2), w, { depth: 1, broken: r() < 0.25 });
        }
    }
    // Trunk: a slow S up to a snapped top.
    const trunkPts = sub([[0, 0, -0.1], [0.12, 0.05, 2.4], [-0.1, 0.02, 5.2], [0.15, -0.05, 7.6], [0.05, 0, 8.7]], 6);
    const trunk = { pts3: trunkPts, w0: 1.0, w1: 0.36, flare: 0.9, group: "trunk", trunk: true };
    ribbons.push(trunk);
    const tAt = (z) => { const i = trunkPts.findIndex(p => p[2] >= z); return trunkPts[Math.max(0, i)]; };
    limb(tAt(3.0), 188 * deg, 20 * deg, 4.6, 0.44, { forks: 1.6 });
    limb(tAt(3.6), 12 * deg, 26 * deg, 2.5, 0.36, { broken: true, forks: 0 });
    limb(tAt(4.5), 140 * deg, 42 * deg, 3.8, 0.36, { forks: 1.3 });
    limb(tAt(5.2), -25 * deg, 28 * deg, 4.8, 0.36, { forks: 1.6 });
    limb(tAt(6.2), 80 * deg, 55 * deg, 2.8, 0.27, { forks: 1 });
    limb(tAt(6.7), 222 * deg, 28 * deg, 2.6, 0.25, { broken: true, forks: 0.9 });
    limb(tAt(7.4), -5 * deg, 45 * deg, 2.7, 0.21, { forks: 1 });
    limb(tAt(8.1), 165 * deg, 58 * deg, 1.9, 0.18, { forks: 0.6 });
    // the fallen limb on the ground, in front and to the right
    const fallen = { pts3: sub([[1.6, -2.2, 0.12], [2.7, -2.5, 0.14], [3.9, -2.4, 0.12]]), w0: 0.24, w1: 0.12, broken: true, group: "ground" };
    const fallenFork = { pts3: sub([[2.7, -2.5, 0.14], [3.3, -3.1, 0.1], [3.8, -3.3, 0.1]]), w0: 0.1, w1: 0.05, group: "ground" };
    ribbons.push(fallen, fallenFork); caps.push({ spec: fallen, start: true });

    // To screen ribbons.
    for (const s of ribbons) {
        s.pts = s.pts3.map(proj);
        // a limb grows out of the trunk: narrower where it starts inside it, with a collar at the bark
        const len = s.pts3.slice(1).reduce((a, q, i) => a + Math.hypot(...q.map((v, j) => v - s.pts3[i][j])), 0), tc = Math.min(0.35, 0.4 / len);
        const col = (t) => !s.collar ? 1 : (t < tc ? 0.55 + 0.45 * t / tc : 1) + 0.18 * Math.max(0, 1 - Math.abs(t - tc) / tc);
        s.w = (t) => lerp(s.w0, s.w1, t) * col(t) + (s.flare || 0) * (1 - t) ** 8;
    }
    woodRibbons(ribbons);
    // Close-up only: one or two fine twiglets off the end of each finest twig (own stream).
    const r4 = rng(60089);
    for (const t of twigs.filter(t => t.depth === 2)) {
        const [m, e] = [t.pts3[1], t.pts3[2]], dl = Math.hypot(e[0] - m[0], e[1] - m[1], e[2] - m[2]) || 1;
        const d = [(e[0] - m[0]) / dl, (e[1] - m[1]) / dl, (e[2] - m[2]) / dl];
        for (let k = 0; k < (r4() < 0.55 ? 2 : 1); k++) {
            const s = [lerp(m[0], e[0], 0.55 + r4() * 0.4), lerp(m[1], e[1], 0.55 + r4() * 0.4), lerp(m[2], e[2], 0.55 + r4() * 0.4)];
            const az = Math.atan2(d[1], d[0]) + (r4() < 0.5 ? -1 : 1) * (0.4 + r4() * 0.6), el = Math.asin(clamp(d[2], -1, 1)) * 0.6 + (r4() - 0.3) * 0.7;
            const dd = dirOf(az, el), L = 0.1 + r4() * 0.12, kk = dirOf(az + (r4() - 0.5) * 0.8, el + 0.15);
            const mid = [s[0] + dd[0] * L * 0.5, s[1] + dd[1] * L * 0.5, s[2] + dd[2] * L * 0.5];
            twigs.push({ pts3: [s, mid, [mid[0] + kk[0] * L * 0.5, mid[1] + kk[1] * L * 0.5, mid[2] + kk[2] * L * 0.5]], w: 0.015, depth: 3 });
        }
    }
    for (const t of twigs) { t.pts = t.pts3.map(proj); }
    const groups = { ground: [], back: [], trunk: [], front: [] };
    for (const s of ribbons) groups[s.group].push(s);
    const tw = { back: [], front: [] };
    for (const t of twigs) tw[t.pts3[0][1] > 0.4 || t.pts3[2][1] > 0.8 ? "back" : "front"].push(t);

    // Splintered ends: a jagged pale cross-section, its spikes along the limb's direction.
    function splinter(s, start = false) {
        const n = s.pts.length, i = start ? 0 : n - 1, j = start ? 1 : n - 2;
        const a = s.pts[i], b = s.pts[j], dir = ink.norm([a[0] - b[0], a[1] - b[1]]), nrm = [-dir[1], dir[0]];
        const w = s.ws[i] / 2, k = Math.max(3, Math.round(w / 0.07)), pts = [];
        const rr = rng(Math.floor(a[0] * 1000 + a[1] * 77));
        for (let q = 0; q <= k; q++) {
            const u = -1 + 2 * q / k, h = (q % 2 ? (0.1 + rr() * 0.3) * Math.min(1, 0.4 + w * 5) : rr() * 0.05);
            pts.push([a[0] + nrm[0] * u * w + dir[0] * h, a[1] + nrm[1] * u * w + dir[1] * h]);
        }
        pts.push([a[0] + nrm[0] * w - dir[0] * 0.04, a[1] + nrm[1] * w - dir[1] * 0.04]);
        pts.unshift([a[0] + nrm[0] * -w - dir[0] * 0.04, a[1] + nrm[1] * -w - dir[1] * 0.04]);
        pts.forEach(track);
        return polyD(pts);
    }
    for (const cp of caps) cp.d = splinter(cp.spec, cp.start);
    // The snapped top. The trunk's own outline and tone bands run on up into a crown of splinters, so the break
    // is part of the trunk, not a cap on it. Broken wood shows pale from a jagged rim up to the tips, shaded on
    // each splinter's right face, with fibres up each splinter and dark crevices down from the valleys.
    trunk.top = (() => {
        const n = trunk.pts.length, a = trunk.pts[n - 1], b = trunk.pts[n - 2];
        const dir = ink.norm([a[0] - b[0], a[1] - b[1]]), nrm = [-dir[1], dir[0]];
        const w = trunk.ws[n - 1] / 2;
        const at = (u, h) => [a[0] + nrm[0] * (u * w + h * u * 0.1) + dir[0] * h, a[1] + nrm[1] * (u * w + h * u * 0.1) + dir[1] * h];
        const rt = rng(60031);
        // the profile across the break, u from -1 (left edge) to 1 (right edge): peaks and valleys in turn
        const prof = [[-1, 0.0], [-0.7, 0.48], [-0.42, 0.14], [-0.12, 1.1], [0.2, 0.3], [0.5, 0.72], [0.78, 0.08], [1, -0.02]]
            .map(([u, h], k, all) => [u + (k && k < all.length - 1 ? (rt() - 0.5) * 0.06 : 0), h + (k % 2 ? (rt() - 0.5) * 0.12 : rt() * 0.04)]);
        const H = (u) => { for (let k = 1; k < prof.length; k++) if (prof[k][0] >= u) { const [u0, h0] = prof[k - 1], [u1, h1] = prof[k]; return lerp(h0, h1, (u - u0) / (u1 - u0)); } return prof[prof.length - 1][1]; };
        const B = -0.45;   // where the top's fills start, inside the trunk
        // from a lower boundary lo(u) up to the profile, between u0 and u1
        const region = (u0, u1, lo) => {
            const top = [[u0, H(u0)], ...prof.filter(([u]) => u > u0 && u < u1), [u1, H(u1)]];
            const bot = []; for (let k = 0; k <= 10; k++) { const u = lerp(u1, u0, k / 10); bot.push([u, lo(u)]); }
            return [...top, ...bot].map(([u, h]) => at(u, h));
        };
        const all = region(-1, 1, () => B);
        all.forEach(track);
        // the rim of the break: jagged, a little below the valleys
        const rim = (u) => Math.min(H(u) - 0.03, 0.04 + 0.08 * Math.sin(u * 11 + 1) - 0.14 * (1 - Math.abs(u)));
        const face = region(-0.86, 0.9, rim);
        // the right-hand face of each splinter, from its peak down to the next valley, in shade
        const faceShade = [];
        for (let k = 1; k < prof.length - 1; k += 2) {
            const [up, hp] = prof[k], [uv, hv] = prof[k + 1];
            if (up < -0.9 || uv > 0.95) continue;
            const um = lerp(up, uv, 0.45);
            faceShade.push([at(up, hp), at(uv, hv), at(uv, Math.max(rim(uv), hv - 0.12)), at(um, rim(um) + 0.05), at(lerp(up, uv, 0.2), (hp + rim(up)) / 2)]);
        }
        // fibres up each splinter, and crevices down from the valleys into the trunk
        const fibres = [], crevices = [];
        for (let k = 1; k < prof.length - 1; k += 2) {
            const [up, hp] = prof[k];
            for (let q = 0; q < 3; q++) {
                const u = up + (q - 1) * 0.1 + (rt() - 0.5) * 0.03, h0 = rim(u) + 0.03, h1 = Math.min(H(u), hp) - 0.06 - rt() * 0.12;
                if (h1 - h0 > 0.1) fibres.push(taperStroke([at(u, h0), at(u + 0.01, (h0 + h1) / 2), at(up + (u - up) * 0.4, h1)], 0.012));
            }
        }
        for (let k = 2; k < prof.length - 1; k += 2) {
            const [uv, hv] = prof[k], d = 0.25 + rt() * 0.3;
            crevices.push(taperStroke([at(uv, hv), at(uv + 0.03, hv - d * 0.5), at(uv - 0.02, hv - d)], 0.04, (q) => 1 - q * 0.9));
        }
        // the trunk's tone bands carried up into the splinters (u = 2 * the width fraction woodRibbons uses)
        const lit = region(-0.88, -0.28, () => B), shade = region(0.2, 1, () => B);
        const rimPts = []; for (let k = 0; k <= 18; k++) { const u = lerp(-0.86, 0.9, k / 18); rimPts.push(at(u, rim(u))); }
        return {
            d: polyD(all), lit: polyD(lit), shade: polyD(shade), face: polyD(face), faceShade: faceShade.map(polyD).join(""),
            fibres: fibres.join(""), crevices: crevices.join(""), rim: taperStroke(rimPts, 0.028, () => 1)
        };
    })();

    // ---- Surface: long grain cracks (weathered wood), a split up the front, bark remnants, a knot hole.
    const grain = (rr, fine) => ribbons.filter(s => s.ws[0] > 0.15).map(s => woodFurrows(rr, s, s.trunk ? (fine ? [-0.4, -0.3, -0.18, -0.05, 0.08, 0.2, 0.32, 0.42] : [-0.3, -0.1, 0.12, 0.3]) : (fine ? [-0.25, 0.05, 0.3] : [0.1]), {
        len: fine ? [3, 7] : [4, 8], gap: [1, 3], width: () => fine ? 0.022 : 0.035, wob: 0.025, freq: 0.6
    }).join("")).join("");
    const grain0 = grain(r, false);
    const split = ink.taperStroke(ink.alongLine(trunk.pts, trunk.ws, 0.06, 2, 9, trunk.side, (j) => Math.sin(j * 1.7) * 0.03), 0.09);
    // bark patches: ragged pieces of the trunk band between two heights
    function patch(rr, i0, i1, f0, f1) {
        const L = [], R = [];
        for (let i = i0; i <= i1; i++) {
            L.push(woodAt(trunk, i, f0 + (rr() - 0.5) * 0.08));
            R.push(woodAt(trunk, i, f1 + (rr() - 0.5) * 0.08));
        }
        const top = [], bot = [];
        for (let q = 1; q < 5; q++) {
            const fr = lerp(f1, f0, q / 5), fb = lerp(f0, f1, q / 5);
            top.push(woodAt(trunk, i1 + (q % 2 ? 0.6 : -0.4) * rr() * 2, fr));
            bot.push(woodAt(trunk, i0 + (q % 2 ? -0.6 : 0.4) * rr() * 2, fb));
        }
        return [...L, ...top, ...R.reverse(), ...bot.reverse()];
    }
    const patches = [patch(r, 0, 5, -0.5, -0.05), patch(r, 1, 4, 0.2, 0.5), patch(r, 7, 10, -0.5, -0.2), patch(r, 12, 14, 0.25, 0.5)];
    const plates = (rr, step) => {
        let d = "";
        for (const p of patches) {
            const xs = p.map(q => q[0]), ys = p.map(q => q[1]);
            for (let y = Math.min(...ys) + rr() * step; y < Math.max(...ys); y += step * (0.8 + rr() * 0.4)) {
                for (let x = Math.min(...xs); x < Math.max(...xs); x += 0.18) {
                    const q = [x + rr() * 0.1, y], e = [q[0] + 0.1 + rr() * 0.08, y + (rr() - 0.5) * 0.04];
                    if (ink.inPoly(q, p) && ink.inPoly(e, p) && rr() < 0.7) d += taperStroke([q, [(q[0] + e[0]) / 2, (q[1] + e[1]) / 2], e], 0.03);
                }
            }
        }
        return d;
    };
    const plates0 = plates(r, 0.2);
    const holeAt = woodAt(trunk, 10, -0.1);
    // Two old knots where limbs fell long ago, flush with the wood: a slim dark slit with the grain bowing
    // round it on both sides.
    const scars = [[2.15, 0.1, 0.2], [6.4, -0.18, 0.16]].map(([z, fr, R]) => {
        const c0 = woodAt(trunk, trunkPts.findIndex(p => p[2] >= z), fr);
        const lens = (hw, hh, dx = 0) => { const pts = []; for (let k = 0; k <= 20; k++) { const t = -1 + 2 * k / 20; pts.push([c0[0] + dx + hw * (1 - t * t) ** 0.8, c0[1] + t * hh]); } return pts; };
        const slitR = lens(R * 0.16, R * 0.62), slit = [...slitR, ...slitR.slice(1, -1).reverse().map(p => [2 * c0[0] - p[0], p[1]])];
        const bow = (sg, k) => { const pts = lens(R * (0.32 + k * 0.16), R * (0.95 + k * 0.3)).map(p => [c0[0] + (p[0] - c0[0]) * sg, p[1]]); return taperStroke(pts, 0.022, (q) => Math.sin(Math.PI * q) ** 0.6); };
        return { slit: polyD(slit), grain: [bow(-1, 0), bow(-1, 1), bow(1, 0), bow(1, 1)].join("") };
    });

    // ---- Close-up (own stream): finer grain, more plates, twig buds.
    const r3 = rng(60077);
    const grainC = grain(r3, true), platesC = plates(r3, 0.12);
    // Grain on the thinner limbs too, out to their tips (own streams, so the bark above keeps its shapes).
    const grainThin = (rr, fine) => ribbons.filter(s => !s.trunk && s.ws[0] <= 0.15).map(s => woodFurrows(rr, s,
        s.w0 > 0.15 ? (fine ? [-0.22, 0.04, 0.28] : [-0.12, 0.22]) : (fine ? [-0.1, 0.22] : [0.1]),
        { len: [3, 6], gap: [1, 2], width: () => fine ? 0.013 : 0.018, wob: 0.01, freq: 0.8 }).join("")).join("");
    const grainThin0 = grainThin(rng(60051), false), grainThinC = grainThin(rng(60053), true);

    const lw = [0.04, 0.09, 0.2], sh = [[0.05, 0.06], [0.1, 0.12], [0.2, 0.24]];
    // Twigs. Far off they are dark strokes. At LOD0 and up close they are silver wood like the limbs: inked
    // edge, a mid body, and a lit edge on the sunward side of the thicker ones; the finest stay nearly dark.
    const twigFill = (list, level, close = false) => {
        const keep = list.filter(t => (t.depth < 3 || close) && (level === 0 || (level === 1 && t.depth === 0)));
        if (level === 2 || !keep.length) return "";
        if (level === 1) {
            const d = keep.map(t => taperStroke(t.pts, t.w * 1.6, (u) => 1 - u * 0.85)).join("");
            return `<path d="${d}" fill="${pal.twig}" stroke="${INK}" stroke-width="${f(0.03)}"/>\n`;
        }
        const body = keep.map(t => taperStroke(t.pts, t.w * (close ? 1 : 1.15), (u) => 1 - u * 0.75)).join("");
        const litD = keep.filter(t => t.depth < (close ? 2 : 1)).map(t => {
            const a = t.pts[0], b = t.pts[t.pts.length - 1], d = ink.norm([b[0] - a[0], b[1] - a[1]]);
            let nn = [-d[1], d[0]]; if (dot(nn, LIGHT) < 0) nn = [-nn[0], -nn[1]];
            const off = t.w * 0.2;
            return taperStroke(t.pts.map(p => [p[0] + nn[0] * off, p[1] + nn[1] * off]), t.w * 0.36, (u) => 1 - u * 0.9);
        }).join("");
        return `<path d="${body}" fill="${pal.twigMid}" stroke="${INK}" stroke-width="${f(close ? 0.013 : 0.016)}"/><path d="${litD}" fill="${pal.lit}"/>\n`;
    };
    const capsOf = (g, level) => caps.filter(cp => cp.spec.group === g && (level < 2 || cp.spec.ws[0] > 0.18))
        .map(cp => `<path d="${cp.d}" fill="${mix(pal.inner, pal.lit, 0.25)}" stroke="${INK}" stroke-width="${f(lw[level] * 1.2)}"/>`).join("");

    function lod(level, close = false) {
        const P0 = { pal: { lit: pal.lit, mid: pal.mid, shade: pal.shade }, lw: [lw[0], lw[1], lw[2]].map(x => x), sh };
        let s = "";
        s += woodPaint(groups.ground, level, { ...P0, pal: { lit: pal.lit, mid: pal.fallen, shade: pal.shade } }) + capsOf("ground", level);
        s += twigFill(tw.back, level, close) + woodPaint(groups.back, level, P0) + capsOf("back", level);
        if (level === 0) s += `<path d="${close ? grainThinC : grainThin0}" fill="${INK}" opacity=".5"/>`;
        // the snapped top: its ink goes under the trunk's fills, so its outline is the trunk's outline
        const T = trunk.top, shv = `translate(${f(sh[level][0] * 0.8)} ${f(sh[level][1] * 0.3)})`;
        s += `<g fill="${INK}" stroke="${INK}" stroke-width="${f(lw[level] * 2)}" stroke-linejoin="round"><path d="${T.d}"/><path transform="${shv}" d="${T.d}"/></g>`;
        s += woodPaint(groups.trunk, level, P0);
        s += `<path d="${T.d}" fill="${pal.mid}"/><path d="${T.shade}" fill="${pal.shade}"/>`;
        if (level < 2) s += `<path d="${T.lit}" fill="${pal.lit}"/>`;
        s += `<path d="${T.face}" fill="${level === 2 ? pal.lit : pal.inner}"/>`;
        if (level < 2) s += `<path d="${T.faceShade}" fill="${pal.innerShade}"/><path d="${T.crevices}" fill="${INK}"/>`;
        if (level === 0) s += `<path d="${T.fibres}" fill="${INK}" opacity=".45"/><path d="${T.rim}" fill="${INK}" opacity=".7"/>`;
        if (level < 2) {
            s += `<g stroke="${INK}" stroke-width="${f(lw[level] * 1.2)}">` + patches.map(p => `<path d="${polyD(p)}" fill="${pal.bark}"/>`).join("") + "</g>";
            if (level === 0) {
                s += `<path d="${close ? grainC : grain0}" fill="${INK}" opacity=".55"/>`;
                s += `<path d="${close ? platesC : plates0}" fill="${pal.barkDark}"/>`;
                s += `<path d="${split}" fill="${INK}"/>`;
            }
            s += `<path d="${ellipseD(holeAt[0], holeAt[1], 0.16, 0.24)}" fill="${pal.hole}" stroke="${pal.lit}" stroke-width="${f(lw[level])}"/>`;
            s += `<path d="${ellipseD(holeAt[0] + 0.02, holeAt[1] + 0.02, 0.16, 0.24)}" fill="none" stroke="${INK}" stroke-width="${f(lw[level] * 1.4)}"/>`;
            s += `<path d="${scars.map(k => k.slit).join("")}" fill="${pal.barkDark}"/>`;
            if (level === 0) s += `<path d="${scars.map(k => k.grain).join("")}" fill="${INK}" opacity=".55"/>`;
        }
        s += capsOf("trunk", level);
        s += woodPaint(groups.front, level, P0) + capsOf("front", level) + twigFill(tw.front, level, close);
        return doc(close ? cClose : c, s);
    }

    // Cast shadow: every limb and twig thrown by the sun, thin and soft.
    function shadow() {
        let d = "";
        for (const s of ribbons) {
            if (s.group === "ground") continue;
            const pts = s.pts3.map(q => SUN3(q[0], q[1], q[2]));
            pts.forEach(p => track([p[0] + 0.4, p[1] + 0.4]));
            const ws = s.pts3.map((_, i) => s.w(i / (s.pts3.length - 1)));
            d += polyD(clockwise(ink.band(pts, ws, -0.5, 0.5, [0, 1])));
        }
        for (const t of twigs.filter(t => t.depth === 0)) {
            const pts = t.pts3.map(q => SUN3(q[0], q[1], q[2]));
            d += polyD(clockwise(ink.band(pts, [0.07, 0.05, 0.03], -0.5, 0.5, [0, 1])));
        }
        const g = fallen.pts3.map(q => SUN3(q[0], q[1], q[2] + 0.12));
        d += polyD(clockwise(ink.band(g, g.map(() => 0.22), -0.5, 0.5, [0, 1])));
        return doc(c, softShadow(d, 0.4, [0.3, 0.22, 0.15, 0.09, 0.04], 0.08) + contactShadow(1.1, 0.42), AG_DEFS);
    }

    const files = { "close.svg": lod(0, true), "lod0.svg": lod(0), "lod1.svg": lod(1), "lod2.svg": lod(2), "shadow.svg": shadow() };
    canvasCheck("dead", c, track.b);
    writeTree(dir, c, CLOSE, files, {
        displayName: "Dead Tree",
        description: "Dead tree in ink and wash: an 11 m snag of bare silver wood with a snapped top, crooked limbs (some broken short, the rest ending in fine twigs), clinging bark, a knot hole and a fallen limb.",
        size: { width: 7, depth: 7, height: 11 }
    });
}
// ---------------------------------------------------------------- GNARLED (2026-12-08)
// A gnarled old tree, withered and half decayed: a thick, knotted trunk that leans one way and twists back,
// its bark in spiralling furrows, with burls, a hollow at its foot and shelf fungus on its flank, roots clawing
// over the ground. Its contorted limbs reach out sideways in elbows and droop at the ends, carrying only a few
// sparse, ragged tufts of dry olive and brown leaves, and grey moss hangs from them in beards.
function gnarledInk(dir) {
    const { INK, f, P, polyD, mix, segsD, taperStroke, lerp, clamp, clockwise, ellipseD, inPoly } = ink;
    const c = { upm: 48, w: 880, h: 672, ax: 344, ay: 504 };
    const CLOSE = 2.5, cClose = closeOf(c, CLOSE);
    const r = rng(70913);
    const pal = {
        barkLit: "#8b7a62", barkMid: "#5d4f3e", barkShade: "#362c22",
        hole: "#140f0b", holeWall: "#3b2f24", lip: "#a8977a",
        fungus: "#d0ad6c", fungusLit: "#e6cb92", fungusUnder: "#8a6738",
        deep: "#2e2d17", shade: "#535026", mid: "#7b7336", lit: "#a39752", glint: "#c9bd7d", castWash: "#1c1b0d",
        moss: "#adb194", mossMid: "#8b9077", mossShade: "#62674f"
    };
    const track = boundsOf();
    const proj = (p) => track(P3(p[0], p[1], p[2]));
    // Catmull-Rom through 3D points: sinuous, every knot passed through.
    const spline = (pts, per = 5) => {
        const out = [];
        for (let i = 0; i < pts.length - 1; i++) {
            const p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(pts.length - 1, i + 2)];
            for (let k = 0; k < per; k++) {
                const t = k / per, t2 = t * t, t3 = t2 * t;
                out.push([0, 1, 2].map(j => 0.5 * (2 * p1[j] + (-p0[j] + p2[j]) * t + (2 * p0[j] - 5 * p1[j] + 4 * p2[j] - p3[j]) * t2 + (-p0[j] + 3 * p1[j] - 3 * p2[j] + p3[j]) * t3)));
            }
        }
        out.push(pts[pts.length - 1]);
        return out;
    };

    // ---- Wood in 3D. The trunk leans left, twists back right and runs on up as the leader.
    const bumps = (t, ph) => 1 + 0.09 * Math.sin(t * 19 + ph) + 0.06 * Math.sin(t * 37 + ph * 2);
    const trunk = { pts3: spline([[0, 0, -0.1], [-0.55, 0, 1.4], [-0.9, 0.1, 2.9], [-0.4, 0, 4.1], [0.45, -0.1, 4.9], [0.9, 0, 5.8], [1.0, 0.3, 6.9], [0.45, 0.6, 7.7], [1.1, 0.4, 8.6]], 5),
        w: (t) => lerp(1.5, 0.14, t ** 0.65) * bumps(t, 0.6) + 0.6 * (1 - t) ** 12, trunk: true };
    const limbSpec = [
        { pts: [[-0.9, 0.1, 3.0], [-2.2, -0.3, 3.7], [-3.3, -0.2, 3.3], [-4.5, 0.3, 4.0], [-5.4, 0.2, 3.5]], w: [0.55, 0.11] },
        { pts: [[-0.5, 0, 4.1], [-1.4, 0.8, 5.5], [-1.0, 1.2, 6.5], [-2.2, 1.0, 7.3], [-2.9, 1.1, 7.0]], w: [0.45, 0.1] },
        { pts: [[0.8, 0, 5.6], [2.2, -0.3, 6.1], [3.0, 0.2, 5.4], [4.2, -0.2, 5.9], [5.3, 0.1, 5.1]], w: [0.48, 0.1] },
        { pts: [[0.4, -0.1, 4.9], [1.6, -1.0, 4.3], [2.6, -0.8, 3.5], [3.4, -1.2, 3.9], [3.9, -1.0, 3.5]], w: [0.4, 0.09] },
        { pts: [[-3.3, -0.2, 3.35], [-3.0, -0.9, 4.4], [-3.6, -1.1, 5.1]], w: [0.2, 0.06] },
        { pts: [[3.0, 0.2, 5.45], [3.3, 0.6, 6.5], [2.8, 0.7, 7.0]], w: [0.2, 0.06] },
        { pts: [[-1.2, 1.0, 6.1], [-0.3, 1.5, 6.9], [0.1, 1.7, 6.6]], w: [0.16, 0.05] },
        { pts: [[0.0, -0.05, 1.2], [-0.4, -0.6, 1.9], [-0.25, -0.9, 2.15]], w: [0.3, 0.2], broken: true }
    ];
    const limbs = limbSpec.map((s, k) => ({ pts3: spline(s.pts, 6), w: (t) => lerp(s.w[0], s.w[1], t) * bumps(t, k * 1.7), broken: s.broken }));
    // Buttress roots. Each begins as a ridge high on the trunk (a point inside it), swells as it runs down
    // and out, arches a little over the ground and dives back in. The roots in front and at the sides are
    // painted over the trunk with their ink under its fills, so trunk and roots share one outline and each
    // root grows out of the bark; the ones behind sit behind the trunk. The middle is left to the hollow,
    // with one small root coming out beneath it.
    const roots = [[205, 2.0, 0.72, 1.3], [284, 1.05, 0.62, 0.45], [318, 1.8, 0.64, 1.2], [350, 1.45, 0.52, 1.0], [165, 1.9, 0.6, 1.1], [28, 1.4, 0.46, 0.9], [128, 1.6, 0.5, 1.0]]
        .map(([az, L0, wmax, z0], k) => {
            // two draws from the shared stream, as before, so everything after keeps its shapes
            const a = az * Math.PI / 180, L = L0 * (0.9 + r() * 0.2), sw = (r() - 0.5) * 0.45, hump = 0.06 + rng(7100 + k)() * 0.1;
            const at = (d, z) => [Math.cos(a + sw * d / L) * d, Math.sin(a + sw * d / L) * d, z];
            const pts3 = spline([at(0.3, z0), at(0.62, z0 * 0.45), at(L * 0.5, 0.16 + hump * 0.5), at(L * 0.78, 0.05 + hump), at(L, -0.1)], 6);
            const w = (t) => wmax * (t < 0.22 ? lerp(0.06, 1, (t / 0.22) ** 0.6) : lerp(1, 0.2, ((t - 0.22) / 0.78) ** 0.85)) * bumps(t, k);
            return { pts3, w, front: Math.sin(a) < 0.35, az };
        });
    const rootsBack = roots.filter(q => !q.front), rootsFront = roots.filter(q => q.front).sort((p, q) => q.pts3[2][1] - p.pts3[2][1]);
    const ribbonsAll = [trunk, ...limbs, ...roots];
    for (const s of ribbonsAll) s.pts = s.pts3.map(proj);
    woodRibbons(ribbonsAll);
    // The trunk's foot meets the ground in a curve (the front half of its footprint) instead of its ribbon's
    // slanted end.
    // Each edge of the trunk runs on down to the ground line, flaring a little, and a shallow curve joins them.
    const footPoly = (() => {
        const gY = 0.1;
        const edge = (fr, sg) => {
            const pts = []; for (let i = 6; i >= 0; i--) pts.push(woodAt(trunk, i, fr));
            const a = pts[pts.length - 2], b = pts[pts.length - 1], dl = Math.hypot(b[0] - a[0], b[1] - a[1]), d = [(b[0] - a[0]) / dl, (b[1] - a[1]) / dl];
            const dx = clamp(d[0] * Math.max(0, gY - b[1]) / Math.max(0.3, d[1]), -0.18, 0.18);
            pts.push([b[0] + dx * 0.5 + sg * 0.04, b[1] + (gY - b[1]) * 0.5], [b[0] + dx + sg * 0.1, Math.max(gY, b[1])]);
            return pts;
        };
        const left = edge(-0.5, -1), right = edge(0.5, 1).reverse(), a = left[left.length - 1], b = right[0], bottom = [];
        for (let k = 1; k < 12; k++) { const t = k / 12; bottom.push([lerp(a[0], b[0], t), lerp(a[1], b[1], t) + 0.12 * Math.sin(Math.PI * t)]); }
        return [...left, ...bottom, ...right];
    })();
    // The trunk's lit and shade bands carried on down into the foot, so there is no seam at the ribbon's end.
    const footBand = (fr0, fr1) => {
        const a = trunk.pts[0], b = trunk.pts[2], dl = Math.hypot(a[0] - b[0], a[1] - b[1]), dd = [(a[0] - b[0]) / dl * 1.6, (a[1] - b[1]) / dl * 1.6];
        const p0 = woodAt(trunk, 0, fr0), p1 = woodAt(trunk, 0, fr1);
        return polyD([woodAt(trunk, 3, fr0), woodAt(trunk, 3, fr1), [p1[0] + dd[0], p1[1] + dd[1]], [p0[0] + dd[0], p0[1] + dd[1]]]);
    };
    const footLit = footBand(-0.44, trunk.litTo ?? -0.14), footShade = footBand(0.1, 0.6);
    const rootFurrows = (rr, scale) => rootsFront.map(q => woodFurrows(rr, q, [-0.18, 0.12], { len: [3, 6], gap: [1, 2], width: () => 0.035 * scale, wob: 0.02, freq: 0.9 }).join("")).join("");

    // Spiral furrows: each runs up the trunk drifting across it, as the grain twists.
    function spiralFurrows(rr, L, n, { width = 0.06, drift = 0.04, len = [3, 6] } = {}) {
        let d = "";
        for (let k = 0; k < n; k++) {
            let i = Math.floor(rr() * (L.pts.length - 4)), fr = -0.45 + rr() * 0.9;
            const i1 = Math.min(L.pts.length - 1, i + len[0] + Math.floor(rr() * (len[1] - len[0])));
            const pts = [];
            for (; i <= i1 && Math.abs(fr) < 0.47; i++, fr += drift) pts.push(woodAt(L, i, fr + Math.sin(i * 1.3 + k) * 0.03));
            if (pts.length >= 3) d += taperStroke(pts, width);
        }
        return d;
    }
    const furrow0 = spiralFurrows(r, trunk, 64, { width: 0.09 }) + limbs.slice(0, 4).map(L => spiralFurrows(r, L, 6, { width: 0.045, drift: 0.05 })).join("");
    // Burls: knobs on the trunk's edge with rings inked round them.
    // Knots: lens-shaped scars along the grain with a dark eye and a ring round them.
    const burls = [[9, 0.25, 0.3], [17, -0.22, 0.24], [24, 0.2, 0.18]].map(([i, fr, R]) => {
        const p = woodAt(trunk, i, fr), q = woodAt(trunk, i + 1, fr), dir = ink.norm([q[0] - p[0], q[1] - p[1]]), nrm = [-dir[1], dir[0]];
        const lens = (k, w) => { const out = []; for (let j = 0; j <= 16; j++) { const a = j / 16 * TAU, u = Math.cos(a) * R * k, v = Math.sin(a) * R * w * k; out.push([p[0] + dir[0] * u + nrm[0] * v, p[1] + dir[1] * u + nrm[1] * v]); } return polyD(out); };
        return { outer: lens(1, 0.55), mid: lens(0.62, 0.5), eye: lens(0.3, 0.55) };
    });
    // The hollow at the foot: a ragged dark mouth inside rolled lips of callus wood.
    const holeC = woodAt(trunk, 4, -0.06);
    const blob = (cx, cy, rx, ry, rr, n = 22, j = 0.12) => Array.from({ length: n }, (_, k) => {
        const a = k / n * TAU, q = 1 + (rr() - 0.5) * j * 2;
        return [cx + Math.cos(a) * rx * q, cy + Math.sin(a) * ry * q * (Math.sin(a) < 0 ? 1.15 : 1)];
    });
    const hole = blob(holeC[0], holeC[1], 0.3, 0.55, r), lips = blob(holeC[0] - 0.02, holeC[1] + 0.02, 0.42, 0.68, r, 22, 0.08);
    const wall = [...hole.filter((_, k) => k <= 6 || k >= 20)];
    // Shelf fungus: half-disc brackets stacked on the trunk's right flank. Each wraps the round trunk, so its
    // back edge curves into the bark instead of stopping in a straight cut; it casts a soft shadow on the bark
    // under it, its dark underside and lit top taper into the join, and growth bands follow its rim.
    const fungi = [[8, 0.5, 0.42], [9.5, 0.47, 0.32], [11, 0.5, 0.26], [27, -0.5, 0.25]].map(([i, fr, R]) => {
        const a = woodAt(trunk, i, fr), sg = fr > 0 ? 1 : -1;
        const rim = (t, s = 1, dy = 0) => [a[0] + sg * Math.sin(t) * R * s, a[1] - Math.cos(t) * R * 0.3 * s + dy];
        const back = (u) => [a[0] - sg * R * 0.26 * Math.sin(Math.PI * u), a[1] + R * 0.3 * Math.cos(Math.PI * u)];
        const span = (f, t0, t1, n, ...o) => Array.from({ length: n + 1 }, (_, k) => f(lerp(t0, t1, k / n), ...o));
        const pts = [...span(rim, 0, Math.PI, 20), ...span(back, 0.05, 0.95, 12)];
        pts.forEach(track);
        // the dark underside: a crescent along the lower rim, thinning to nothing up the front and into the join
        const under = [...span(rim, 0.45 * Math.PI, Math.PI, 10), ...span(back, 0.04, 0.3, 4),
            ...span((t) => rim(t, 0.88, -R * 0.1 * Math.sin(t) ** 0.5), Math.PI * 0.97, 0.45 * Math.PI, 10)];
        // the lit top: a crescent along the upper rim that tapers to a point toward the trunk
        const lit = [...span(back, 0.72, 0.96, 4).map(p => [lerp(p[0], a[0], 0.35), p[1] + R * 0.03]), ...span((t) => rim(t, 0.9, R * 0.02), 0.04 * Math.PI, 0.62 * Math.PI, 10),
            ...span((t) => rim(t, 0.55, R * 0.05), 0.5 * Math.PI, 0.12 * Math.PI, 6)];
        const shadow = [...span(back, 0, 0.42, 5), [a[0] - sg * R * 0.36, a[1] + R * 0.12], [a[0] - sg * R * 0.22, a[1] + R * 0.5], [a[0] + sg * R * 0.06, a[1] + R * 0.46]];
        const bands = [0.72, 0.48].map(s => "M" + span(rim, 0.14 * Math.PI, 0.9 * Math.PI, 10, s).map(P).join("L")).join("");
        return { d: polyD(pts), under: polyD(under), lit: polyD(lit), shadow: polyD(shadow), bands };
    });

    // ---- Withered tufts: a few small ragged masses at the limb ends, drooping, olive and brown.
    const tuftPts = [
        [[-5.35, 0.2, 3.9], 1.15], [[-3.5, -1.1, 5.4], 0.95], [[-2.9, 1.1, 7.4], 1.05], [[-0.2, 1.6, 7.1], 0.8], [[1.15, 0.4, 8.9], 0.9],
        [[2.8, 0.7, 7.3], 0.85], [[5.25, 0.1, 5.5], 1.1], [[4.0, -0.2, 6.25], 0.8], [[3.9, -1.0, 3.9], 1.0], [[-4.4, 0.3, 4.4], 0.85]
    ];
    // Each tuft is a few small, ragged clumps with gaps between them; about two in five have gone brown.
    const spec = [];
    tuftPts.forEach(([p3, R], k) => {
        const s = P3(...p3), n = 3 + Math.floor(r() * 3);
        for (let q = 0; q < n; q++) {
            const a = (q / n) * TAU + r() * 0.8, d = R * (q === 0 ? 0.1 : 0.55 + r() * 0.35);
            const extra = { Y: p3[1], back: p3[1] > 0.6 };
            const tone = r();
            if (tone < 0.3) extra.toneFill = { shade: "#6a4f27", mid: "#8d6c35", lit: "#ae8d50" }, extra.fill = "#4f3b1d";
            else if (tone < 0.42) extra.toneFill = { shade: "#76662c", mid: "#9c8a3e", lit: "#bfab5d" }, extra.fill = "#4e4419";
            spec.push([s[0] + Math.cos(a) * d, s[1] - R * 0.15 + Math.sin(a) * d * 0.6, R * (0.36 + r() * 0.18), extra]);
        }
    });
    const masses = foliageKit(r, spec, {
        prefix: "g", crownC: [0, -6.2], crownR: [5.6, 2.8], SY: 0.82, step: 0.42, subR: [0.17, 0.26], subSize: 0.17, subSY: 0.85,
        massSize: () => 0.24, massHeight: 0.5, massIrregular: 0.32, hatchSpacing: 0.15, glintP: 0.15, glintScale: 0.8, markPer: 3,
        ring: (rr, o) => ink.dripRing(rr, { ...o, drip: 1.3, lean: 0.55, irregular: 0.3 }),
        subRing: (rr, o) => ink.dripRing(rr, { ...o, drip: 0.6, lean: 0.4, irregular: 0.25 }),
        order: (a, b) => (b.back ? 1 : 0) - (a.back ? 1 : 0) || a.y - b.y
    });
    for (const m of masses) for (const p of m.poly) track(p);
    const back = masses.filter(m => m.back), front = masses.filter(m => !m.back);
    // bare dead twigs poking out of the tufts
    const deadTwigs = masses.map((m, k) => {
        const rr = rng(900 + k);
        let d = "";
        for (let q = 0; q < (rr() < 0.5 ? 1 : 0); q++) {
            const a = -Math.PI / 2 + (rr() - 0.5) * 2.6, L = m.R * (1.6 + rr() * 0.6);
            const p0 = [m.x + Math.cos(a) * m.R * 0.5, m.y + Math.sin(a) * m.R * 0.4];
            const p1 = [m.x + Math.cos(a + 0.3) * L * 0.8, m.y + Math.sin(a + 0.3) * L * 0.7];
            const p2 = [m.x + Math.cos(a - 0.2) * L * 1.1, m.y + Math.sin(a - 0.2) * L * 0.95];
            [p1, p2].forEach(track);
            d += taperStroke([p0, p1, p2], 0.06, (t) => 1 - t * 0.85);
        }
        return d;
    });

    // ---- Moss: grey beards hanging under the fairly level parts of the limbs.
    const mossFor = (rr, level) => {
        const beards = [];
        for (const L of limbs.slice(0, 6)) {
            for (let i = 3; i < L.pts.length - 2; i += 3) {
                const a = L.pts[i - 1], b = L.pts[i + 1];
                if (Math.abs(b[1] - a[1]) > Math.abs(b[0] - a[0]) * 0.8 || rr() < 0.45) continue;
                // one beard: a body hanging from the limb that splits into wispy, wavy tails of uneven length
                const top = woodAt(L, i, -0.1), W = 0.26 + rr() * 0.18, Lt = 0.9 + rr() * 1.0, Lb = Lt * (0.15 + rr() * 0.15), ph = rr() * 6;
                const wave = (y) => Math.sin((y - top[1]) * 5 + ph) * 0.07;
                const left = [], right = [];
                for (let j = 0; j <= 3; j++) {
                    const tt = j / 3, y = top[1] + tt * Lb, hw = W / 2 * (1 - 0.3 * tt);
                    left.push([top[0] - hw + wave(y), y]); right.push([top[0] + hw + wave(y), y]);
                }
                const nT = level === 2 ? 2 : 3 + Math.floor(rr() * 3), x0 = left[3][0], x1 = right[3][0], yb = top[1] + Lb, tails = [];
                const strands = [];
                for (let q = 0; q < nT; q++) {
                    const xa = lerp(x0, x1, q / nT), xb = lerp(x0, x1, (q + 1) / nT), tl = (Lt - Lb) * (0.35 + rr() * 0.75);
                    const tipY = yb + Math.max(0.25, tl), tipX = (xa + xb) / 2 + (q - (nT - 1) / 2) * 0.06 + Math.sin(ph + q * 2) * 0.1;
                    const notch = [xa, yb - (q ? rr() * 0.18 : 0)];
                    if (q) tails.push(notch);
                    tails.push([lerp(xa, tipX, 0.55) + wave(yb + 0.3), lerp(yb, tipY, 0.55)], [tipX, tipY], [lerp(xb, tipX, 0.6) + wave(yb + 0.4), lerp(yb, tipY, 0.5)]);
                    strands.push(`M${P([(xa + xb) / 2 + wave(top[1]), top[1] + 0.08])}Q${P([(xa + xb) / 2, yb])} ${P([tipX, tipY - 0.15])}`);
                }
                const outline = [...left, ...tails, ...right.reverse()];
                outline.forEach(track);
                const tone = top[0] < -1.5 || rr() < 0.3 ? "lit" : rr() < 0.6 ? "mid" : "shade";
                beards.push({ d: polyD(outline), tone, strands: strands.join("") });
            }
        }
        return beards;
    };
    const moss = [0, 1, 2].map(level => mossFor(rng(4411), level));

    // ---- Close-up (own stream): small curled, withered leaves; finer spiral bark.
    const r3 = rng(70977);
    const closeDefs = `<path id="gla" d="${ink.leafD(r3, { lobes: 0, width: 0.24 })}"/><path id="glb" d="${ink.leafD(r3, { lobes: 2, width: 0.28 })}"/>`;
    const droop = (nrm, rr) => { const a = Math.atan2(nrm[1], nrm[0]); return a + (Math.PI / 2 - a) * 0.3 + (rr() - 0.5) * 1.4; };
    foliageClose(r3, masses, {
        ids: ["gla", "glb"], size: [0.2, 0.08], skip: 0.5, inner: 2, angle: droop, strokeW: 0.05,
        tones: { lit: ["#c0b06a", "#a69853", "#8c8040", "#93873f"], mid: ["#948a44", "#7b7336", "#625b2a", "#696230"], shade: ["#5f5a2b", "#4b4722", "#39361a", "#34321a"] },
        rimFills: (m) => ({ lit: mix(pal.shade, pal.mid, 0.4 + m.light * 0.6), mid: mix(pal.deep, pal.shade, 0.5 + m.light), shade: mix(pal.deep, pal.shade, 0.25 + m.light * 0.6) }),
        hatchSpacing: 0.08
    });
    const furrowC = furrow0 + spiralFurrows(r3, trunk, 70, { width: 0.045, drift: 0.035, len: [2, 5] }) + limbs.slice(0, 4).map(L => spiralFurrows(r3, L, 10, { width: 0.035, drift: 0.05 })).join("");

    const lw = [0.055, 0.13, 0.3], sh = [[0.07, 0.09], [0.15, 0.18], [0.26, 0.32]];
    const woodLw = [0.05, 0.11, 0.24], woodSh = [[0.06, 0.07], [0.12, 0.14], [0.22, 0.26]];
    const bark = { lit: pal.barkLit, mid: pal.barkMid, shade: pal.barkShade };

    function mossSvg(level) {
        const list = moss[level], fill = { lit: pal.moss, mid: pal.mossMid, shade: pal.mossShade };
        let s = `<g fill="none" stroke="${INK}" stroke-width="${f(lw[level] * 1.3)}">${list.map(b => `<path d="${b.d}"/>`).join("")}</g>`;
        for (const t of ["shade", "mid", "lit"]) s += `<path d="${list.filter(b => b.tone === t).map(b => b.d).join("")}" fill="${fill[t]}"/>`;
        if (level === 0) {
            // a few dark strands down each beard
            s += `<path d="${list.map(b => b.strands).join("")}" stroke="${pal.mossShade}" stroke-width=".022" fill="none" opacity=".8"/>`;
        }
        return s + "\n";
    }

    function lod(level, close = false) {
        const defs = foliageDefs(masses, "crown") + `\n<clipPath id="cb">${back.map(m => `<use href="#${m.id}"/>`).join("")}</clipPath><clipPath id="cf">${front.map(m => `<use href="#${m.id}"/>`).join("")}</clipPath><clipPath id="foot"><path d="${polyD(footPoly)}"/></clipPath>` + (close ? "\n" + closeDefs : "");
        const opts = (clipId) => ({ pal, lw, sh, clipId, fringeFill: { lit: "#a69853", mid: "#7b7336", shade: "#4b4722" } });
        let s = "";
        if (level < 2) s += `<path d="${back.map(m => deadTwigs[masses.indexOf(m)]).join("")}" fill="${pal.barkShade}"/>`;
        s += foliagePaint(back, level, close, opts("cb"));
        s += mossSvg(level); // under the wood, so each limb covers the top of its beard
        s += woodPaint([...limbs, ...rootsBack], level, { pal: bark, lw: woodLw, sh: woodSh });
        // Trunk, foot and the front roots share one ink underlay; then the foot, the trunk and the roots' fills.
        const shv = `translate(${f(woodSh[level][0] * 0.8)} ${f(woodSh[level][1] * 0.3)})`, footD = polyD(footPoly);
        s += `<g fill="${INK}" stroke="${INK}" stroke-width="${f(woodLw[level] * 2)}" stroke-linejoin="round">`
            + [footD, trunk.outline, ...rootsFront.map(q => q.outline)].map(d => `<path d="${d}"/><path transform="${shv}" d="${d}"/>`).join("") + "</g>\n";
        const fills = (L) => `<path d="${L.outline}" fill="${bark.mid}"/><path d="${L.shadeBand}" fill="${bark.shade}"/>` + (level < 2 ? `<path d="${L.litBand}" fill="${bark.lit}"/>` : "");
        s += `<path d="${footD}" fill="${bark.mid}"/><g clip-path="url(#foot)"><path d="${footShade}" fill="${bark.shade}"/>` + (level < 2 ? `<path d="${footLit}" fill="${bark.lit}"/>` : "") + "</g>" + fills(trunk);
        s += level === 0 ? `<path d="${close ? furrowC : furrow0}" fill="${INK}" opacity=".75"/>` : level === 1 ? `<path d="${spiralFurrows(rng(5), trunk, 10, { width: 0.1 })}" fill="${INK}" opacity=".6"/>` : "";
        s += rootsFront.map(fills).join("");
        if (level === 0) s += `<path d="${rootFurrows(rng(close ? 7203 : 7201), close ? 0.8 : 1)}" fill="${INK}" opacity=".7"/>`;
        s += "\n";
        // burls, hollow, fungus
        if (level < 2) {
            for (const b of burls) {
                s += `<path d="${b.outer}" fill="${pal.barkMid}" stroke="${INK}" stroke-width="${f(woodLw[level] * 0.6)}" stroke-opacity=".7"/><path d="${b.mid}" fill="${pal.barkShade}"/>`;
            }
        }
        s += `<path d="${polyD(lips)}" fill="${pal.lip}" stroke="${INK}" stroke-width="${f(woodLw[level] * 2)}"/><path d="${polyD(hole)}" fill="${pal.hole}"/>`;
        if (level < 2) s += `<path d="${polyD(wall)}" fill="${pal.holeWall}"/>`;
        if (level < 2) {
            s += `<path d="${fungi.map(fg => fg.shadow).join("")}" fill="${INK}" opacity=".4"/>`;
            for (const fg of fungi) s += `<path d="${fg.d}" fill="${pal.fungus}" stroke="${INK}" stroke-width="${f(woodLw[level] * 1.5)}" stroke-linejoin="round"/><path d="${fg.under}" fill="${pal.fungusUnder}"/><path d="${fg.lit}" fill="${pal.fungusLit}"/>`
                + (level === 0 ? `<path d="${fg.bands}" fill="none" stroke="${INK}" stroke-width=".018" stroke-linecap="round" opacity=".32"/>` : "");
        }
        s += "\n";
        if (level < 2) s += `<path d="${front.map(m => deadTwigs[masses.indexOf(m)]).join("")}" fill="${pal.barkShade}"/>`;
        s += foliagePaint(front, level, close, opts("cf"));
        return doc(close ? cClose : c, s, defs);
    }

    // Cast shadow: wood strips, tufts and beards thrown by the sun.
    function shadow() {
        let d = "";
        for (const s of [trunk, ...limbs]) {
            const pts = s.pts3.map(q => SUN3(q[0], q[1], q[2]));
            pts.forEach(p => track([p[0] + 0.5, p[1] + 0.5]));
            const ws = s.pts3.map((_, i) => s.w(i / (s.pts3.length - 1)) * 0.9);
            d += polyD(clockwise(ink.band(pts, ws, -0.5, 0.5, [0, 1])));
        }
        for (const [p3, R] of tuftPts) { const p = SUN3(p3[0], p3[1], p3[2]); d += ellipseD(p[0], p[1], R * 1.05, R * 0.6); track([p[0] + R + 0.6, p[1] + R]); }
        return doc(c, softShadow(d, 0.4, [0.5, 0.38, 0.27, 0.17, 0.09], 0.08) + contactShadow(1.9, 0.7, -0.2, 0.1), AG_DEFS);
    }

    const files = { "close.svg": lod(0, true), "lod0.svg": lod(0), "lod1.svg": lod(1), "lod2.svg": lod(2), "shadow.svg": shadow() };
    canvasCheck("gnarled", c, track.b);
    writeTree(dir, c, CLOSE, files, {
        displayName: "Gnarled Tree",
        description: "Gnarled old tree in ink and wash, withered and half decayed: a thick twisting trunk with burls, a hollow and shelf fungus, roots clawing the ground, contorted limbs with sparse dry tufts and hanging moss.",
        size: { width: 11, depth: 8, height: 9 }
    });
}
// ---------------------------------------------------------------- STUMP (2026-12-08)
// A felled tree's stump: a short drum of furrowed bark flaring into buttress roots at its foot, the axe's
// notch in its front, and on its cut top the growth rings round an off-center pith, checked by radial cracks,
// with a torn splinter standing up at the back where the trunk broke away as it fell. Small things have moved
// in: a cluster of mushrooms at its foot, a sapling sprout and moss. It is small (under 2 m), so its levels
// switch at smaller sizes than a tree's (see writeTree's px below).
function stumpInk(dir) {
    const { INK, f, P, polyD, mix, segsD, taperStroke, lerp, clamp, clockwise, ellipseD, ringNoise, hatch } = ink;
    const c = { upm: 64, w: 248, h: 176, ax: 112, ay: 104 };
    const CLOSE = 2, cClose = closeOf(c, CLOSE);
    const r = rng(81181);
    const pal = {
        barkLit: "#8a7558", barkMid: "#5f4d39", barkShade: "#3b2f23",
        wood: "#d4b383", woodLit: "#e6cc9f", woodShade: "#b08e5e", ring: "#9c7b4e", sap: "#e3c896", crack: "#3a2a1b",
        splinter: "#c9a675", splinterShade: "#8f7048",
        cap: "#9a6a3c", capLit: "#c4925a", gill: "#e6d6b4", stem: "#eadcc0",
        leaf: "#7f9c45", leafLit: "#a8c063", moss: "#748a3f", mossLit: "#9db05a"
    };
    const track = boundsOf();
    const tr = (v) => `translate(${f(v[0])} ${f(v[1])})`;
    const H = 0.62, RT = 0.5, RB = 0.64; // top height, top radius, foot radius
    // A point on the drum at azimuth a (0 = right, -90° = toward the camera) and height z; radius flares at the
    // foot, and more in lobes, the buttress roots, which swell out over the last 0.4 m to the ground. They are
    // part of the drum, so they share its outline, bark bands and furrows. The front right, where the
    // mushrooms grow, sits in a hollow between two of them.
    // (Only roots toward the sides and front: one behind would rise up the screen from the drum like a shelf.)
    // Each root's profile is a fillet down the drum that ends in a rounded, root-thick nose at the ground.
    const lobes = [[190, 0.42, 0.15], [252, 0.26, 0.12], [350, 0.4, 0.15]].map(([d, A, W]) => [d * Math.PI / 180, A, W]);
    const lobe = (a) => lobes.reduce((s, [c, A, W]) => { let d = Math.abs((((a - c) % TAU) + TAU) % TAU); d = Math.min(d, TAU - d); return s + A * Math.exp(-((d / W) ** 2)); }, 0);
    const lobeZ = (z) => Math.max(Math.max(0, 1 - z / 0.38) ** 2.4, Math.sqrt(Math.max(0, 1 - (z / 0.13) ** 2)));
    const rad = (z, a) => lerp(RB, RT, clamp(z / H, 0, 1) ** 0.5) + lobe(a) * lobeZ(z);
    const bark = ringNoise(r, 5);
    const at = (a, z, k = 1) => { const R = rad(z, a) * k * (1 + 0.03 * bark(a)); return P3(Math.cos(a) * R, Math.sin(a) * R, z); };
    const front = (z, n = 24, k = 1) => Array.from({ length: n + 1 }, (_, i) => at(Math.PI + i / n * Math.PI, z, k));
    // front(z) runs left to right across the near side (azimuths 180°..360°)

    // ---- Body: left side down, the foot's near arc, right side up, the top's far arc.
    const topRing = (k, n = 48) => Array.from({ length: n }, (_, i) => at(i / n * TAU, H, k));
    // (near foot arc left->right, then the top's far arc right->left)
    const bodyPoly = [at(Math.PI, H), ...front(0, 56), at(0, H), ...Array.from({ length: 23 }, (_, i) => at((i + 1) / 24 * Math.PI, H))];
    // With the lobes the drum is no longer a simple cylinder: its silhouette is the union of its rings at
    // every height through the flare, plus the cylinder above.
    const bodyRings = Array.from({ length: 22 }, (_, i) => 0.4 * (i / 21) ** 1.3).map(z => Array.from({ length: 96 }, (_, i) => at(i / 96 * TAU, z)));
    const bodyD = [bodyPoly, ...bodyRings].map(p => polyD(clockwise(p))).join("");
    [bodyPoly, ...bodyRings].forEach(p => p.forEach(track));
    // side shading: a lit band on the left, a shade band on the right (cylinder-ish)
    // (its edges follow the drum down through the flare)
    const band = (a0, a1, z0 = 0, z1 = H) => {
        const n = 16, zs = [1, 0.7, 0.5, 0.35, 0.22, 0.12, 0.05, 0].map(u => lerp(z0, z1, u)), pts = [];
        for (let i = 0; i <= n; i++) pts.push(at(lerp(a0, a1, i / n), z1));
        for (const z of zs.slice(1)) pts.push(at(a1, z));
        for (let i = n - 1; i >= 0; i--) pts.push(at(lerp(a0, a1, i / n), z0));
        for (const z of zs.slice(1, -1).reverse()) pts.push(at(a0, z));
        return pts;
    };
    const litBand = band(Math.PI * 1.04, Math.PI * 1.3), shadeBand = band(Math.PI * 1.62, Math.PI * 2.0);
    // bark furrows: vertical strokes down the near side, wavy, broken
    const furrows = (rr, n, w) => {
        let d = "";
        for (let k = 0; k < n; k++) {
            const a = Math.PI * (1.06 + rr() * 0.9), z0 = H * (0.05 + rr() * 0.3), z1 = Math.min(H - 0.04, z0 + 0.15 + rr() * 0.35);
            const pts = [];
            for (let j = 0; j <= 4; j++) pts.push(at(a + Math.sin(j + k) * 0.03, lerp(z0, z1, j / 4), 1.002));
            d += taperStroke(pts, w);
        }
        return d;
    };
    const furrow0 = furrows(r, 18, 0.035);

    // ---- Axe notch on the near left: the dark gap under the overhang, the cut's lower face lit below it.
    const notchA = [Math.PI * 1.18, Math.PI * 1.5];
    // the lips meet at both ends, so the notch is a lens: wide in the middle, pinched where the cut ends
    const notchArc = (dz, k) => Array.from({ length: 13 }, (_, i) => { const u = i / 12; return at(lerp(notchA[0], notchA[1], u), 0.38 + dz * Math.sin(Math.PI * u) ** 0.8, lerp(1, k, Math.sin(Math.PI * u) ** 0.6)); });
    const notchTop = notchArc(0.11, 1.0), notchApex = notchArc(-0.02, 0.75), notchBot = notchArc(-0.09, 1.0);
    const notchGap = [...notchTop, ...notchApex.slice().reverse()];
    const notchFace = [...notchApex, ...notchBot.slice().reverse()];

    // ---- The cut top: bark rim, sapwood, rings round an off-center pith, radial cracks.
    const pith = [0.07, 0.03];
    const ringPts = (k, rr, n = 40) => {
        const noise = ringNoise(rr, 3);
        return Array.from({ length: n }, (_, i) => {
            const a = i / n * TAU, R = RT * k * (1 + 0.04 * noise(a) * k);
            const X = pith[0] * (1 - k) + Math.cos(a) * R, Y = pith[1] * (1 - k) + Math.sin(a) * R;
            return P3(X, Y, H);
        });
    };
    const rings = (rr, n, from = 0.12) => Array.from({ length: n }, (_, i) => ringPts(lerp(from, 0.84, (i / (n - 1)) ** 0.85), rr));
    const ringD = (list) => list.map(p => "M" + p.map(P).join("L") + "Z").join("");
    const rings0 = ringD(rings(r, 9)), rings1 = ringD(rings(r, 4, 0.3));
    const cracks = (rr, n) => {
        let d = "";
        for (let k = 0; k < n; k++) {
            const a = rr() * TAU, pts = [];
            const t0 = 0.35 + rr() * 0.3;
            for (let j = 0; j <= 4; j++) {
                const t = lerp(t0, 0.9, j / 4), aa = a + Math.sin(j * 2 + k) * 0.06;
                pts.push(P3(pith[0] * (1 - t) + Math.cos(aa) * RT * t, pith[1] * (1 - t) + Math.sin(aa) * RT * t, H));
            }
            d += taperStroke(pts, 0.022 + rr() * 0.012, (t) => 0.15 + 0.85 * t);
        }
        return d;
    };
    const cracks0 = cracks(r, 3);
    // The torn hinge: splinters standing up along the far rim.
    const hinge = (() => {
        const pts = [], n = 7, a0 = Math.PI * 0.3, a1 = Math.PI * 0.68, hs = [0, 0.07, 0.02, 0.19, 0.05, 0.11, 0.01, 0];
        for (let i = 0; i <= n; i++) {
            const a = lerp(a1, a0, i / n), base = at(a, H, 0.86), h = hs[i] * (0.8 + r() * 0.4);
            pts.push([base[0] + h * 0.25, base[1] - h]);
        }
        const baseLine = Array.from({ length: n + 1 }, (_, i) => at(lerp(a0, a1, i / n), H, 0.86)).map(p => [p[0], p[1] + 0.01]);
        const poly = [...pts, ...baseLine];
        poly.forEach(track);
        const shade = [...pts.slice(Math.floor(n / 2)), ...baseLine.slice(0, Math.ceil(n / 2) + 1)];
        return { d: polyD(poly), shade: polyD(shade) };
    })();

    // Each front lobe gets its own form: a lit strip on its left flank and a shaded one on its right.
    // Where a root's front flank rises out of the drum an ink crease runs down it, from high on the drum to
    // the ground just short of the root's nose.
    const lobeLit = [], lobeShade = [], creases = [];
    for (const [c0, A, W] of lobes) {
        lobeLit.push(band(c0 - W * 1.1, c0 - W * 0.35, 0, 0.3));
        lobeShade.push(band(c0 + W * 0.1, c0 + W * 1.2, 0, 0.34));
        for (const sg of [-1, 1]) {
            if (Math.sin(c0 + sg * W) > Math.sin(c0) + 0.02) continue;   // only the flank toward the camera
            const pts = [0.4, 0.3, 0.21, 0.13, 0.07, 0.025].map((z, j) => at(c0 + sg * W * lerp(1.5, 0.75, j / 5), z, 1.004));
            creases.push(taperStroke(pts, 0.04, (q) => Math.sin(Math.PI * Math.min(1, q * 1.4)) ** 0.5));
        }
    }
    // the old separate roots drew 24 numbers from the shared stream here; drawing them still keeps the
    // mushrooms, sprout and moss below exactly as they were
    for (let k = 0; k < 24; k++) r();

    // ---- Life: mushrooms at the foot (front right), a sprout on the left, moss on the rim and a root.
    const mush = [[0.44, -0.46, 0.13, 0.17], [0.6, -0.3, 0.1, 0.12], [0.33, -0.6, 0.07, 0.08]].map(([X, Y, R, h]) => {
        const b = P3(X, Y, 0), t = [b[0] + (r() - 0.5) * 0.02, b[1] - h];
        const stem = [[b[0] - R * 0.34, b[1]], [t[0] - R * 0.24, t[1]], [t[0] + R * 0.24, t[1]], [b[0] + R * 0.34, b[1]]];
        const cap = []; for (let i = 0; i <= 12; i++) { const a = Math.PI + i / 12 * Math.PI; cap.push([t[0] + Math.cos(a) * R, t[1] + Math.sin(a) * R * 0.75]); }
        cap.push([t[0] + R * 0.85, t[1] + R * 0.12], [t[0] - R * 0.85, t[1] + R * 0.12]);
        const gill = [[t[0] - R * 0.9, t[1] + 0.005], [t[0] + R * 0.9, t[1] + 0.005], [t[0] + R * 0.8, t[1] + R * 0.15], [t[0] - R * 0.8, t[1] + R * 0.15]];
        const lit = ellipseD(t[0] - R * 0.3, t[1] - R * 0.42, R * 0.38, R * 0.22);
        cap.forEach(track);
        return { stem: polyD(stem), cap: polyD(cap), gill: polyD(gill), lit, R, t };
    });
    const sprout = (() => {
        const b = at(Math.PI * 1.08, 0.12), stem = ink.bezier(b, [b[0] - 0.12, b[1] - 0.15], [b[0] - 0.08, b[1] - 0.35], [b[0] - 0.16, b[1] - 0.5], 8);
        stem.forEach(track);
        const leaves = [[3, -1], [5, 1], [6, -1], [8, 1], [8, -1]].map(([i, sg]) => {
            const p = stem[i], ang = -Math.PI / 2 + sg * (0.7 + r() * 0.4);
            return { p, ang, size: 0.13 + r() * 0.05, sg };
        });
        return { stem, leaves };
    })();
    const sproutLeaf = polyD(Array.from({ length: 17 }, (_, i) => { const t = i < 9 ? i / 8 : (16 - i) / 8, s = i < 9 ? -1 : 1; return [t, s * 0.32 * Math.sin(Math.PI * t ** 0.8)]; }));
    const mossBlobs = (rr, list) => list.map(([a, z, k, R]) => { const p = at(a, z, k); return ink.ringD(ink.scallopRing(rr, { cx: p[0], cy: p[1], R, sy: 0.55, size: 0.05, height: 0.3, irregular: 0.2 })); }).join("");
    const mossRim = mossBlobs(r, [[Math.PI * 0.85, H, 0.96, 0.12], [Math.PI * 1.1, H - 0.02, 1.0, 0.09]]), mossFoot = mossBlobs(r, [[Math.PI * 1.08, 0.08, 1.05, 0.1]]);
    const mossLit = mossBlobs(r, [[Math.PI * 0.86, H + 0.02, 0.94, 0.07], [Math.PI * 1.08, H, 0.98, 0.05]]);

    // ---- Close-up (own stream): finer rings and bark, gill lines.
    const r3 = rng(81223);
    const ringsC = ringD(rings(r3, 16, 0.06)), furrowC = furrows(r3, 34, 0.022), cracksC = cracks(r3, 3);

    const lw = [0.022, 0.045, 0.09], sh = [[0.025, 0.03], [0.05, 0.06], [0.08, 0.1]];

    function lod(level, close = false) {
        const L = lw[level], S = sh[level];
        const defs = `<path id="sb" d="${bodyD}"/><clipPath id="sbc"><use href="#sb"/></clipPath><path id="sl" d="${sproutLeaf}"/>`;
        // body (the drum and its root lobes: one outline, as its rings' ink all goes under their fills)
        let s = `<use href="#sb" fill="none" stroke="${INK}" stroke-width="${f(L * 2)}" stroke-linejoin="round"/><use href="#sb" transform="${tr(S)}" fill="${INK}"/><use href="#sb" fill="${pal.barkMid}"/>`;
        s += `<g clip-path="url(#sbc)"><path d="${polyD(shadeBand)}" fill="${pal.barkShade}"/>`;
        if (level < 2) s += `<path d="${lobeShade.map(polyD).join("")}" fill="${pal.barkShade}" opacity=".75"/><path d="${polyD(litBand)}" fill="${pal.barkLit}"/><path d="${lobeLit.map(polyD).join("")}" fill="${pal.barkLit}" opacity=".7"/>`;
        if (level === 0) s += `<path d="${close ? furrowC : furrow0}" fill="${INK}" opacity=".7"/>`;
        if (level < 2) s += `<path d="${creases.join("")}" fill="${INK}" opacity="${level ? 0.7 : 0.85}"/>`;
        s += `</g>`;
        // notch
        s += `<path d="${polyD(notchFace)}" fill="${pal.wood}" stroke="${INK}" stroke-width="${f(L)}"/><path d="${polyD(notchGap)}" fill="${pal.crack}" stroke="${INK}" stroke-width="${f(L)}"/>`;
        // top: bark rim, sapwood, heartwood, rings, cracks
        s += `<path d="${polyD(topRing(1))}" fill="${pal.barkShade}" stroke="${INK}" stroke-width="${f(L * 1.6)}"/>`;
        s += `<path d="${polyD(topRing(0.9))}" fill="${pal.sap}"/><path d="${polyD(ringPts(0.8, rng(3)))}" fill="${pal.wood}"/>`;
        if (level < 2) {
            // light falls on the cut from the top-left: the far-right half of the face a touch darker
            s += `<path d="${polyD(ringPts(0.8, rng(3)).filter((_, i) => i < 20).concat([P3(pith[0], pith[1], H)]))}" fill="${pal.woodShade}" opacity=".35"/>`;
            s += `<path d="${close ? ringsC : level === 0 ? rings0 : rings1}" fill="none" stroke="${pal.ring}" stroke-width="${f(level ? 0.02 : close ? 0.008 : 0.012)}"/>`;
            s += `<path d="${ellipseD(...P3(pith[0], pith[1], H), 0.025, 0.014)}" fill="${pal.crack}"/>`;
            if (level === 0) s += `<path d="${close ? cracks0 + cracksC : cracks0}" fill="${pal.crack}"/>`;
        }
        // hinge splinters at the back
        s += `<path d="${hinge.d}" fill="${pal.splinter}" stroke="${INK}" stroke-width="${f(L * 1.3)}"/>`;
        if (level < 2) s += `<path d="${hinge.shade}" fill="${pal.splinterShade}"/>`;
        // moss on the rim
        if (level < 2) s += `<path d="${mossRim + mossFoot}" fill="${pal.moss}" stroke="${INK}" stroke-width="${f(L * 0.7)}"/><path d="${mossLit}" fill="${pal.mossLit}"/>`;
        // sprout
        if (level < 2) {
            s += `<path d="${taperStroke(sprout.stem, 0.03, (t) => 1 - t * 0.6)}" fill="#5d6b2e"/>`;
            s += `<g stroke="${INK}" stroke-width="${f(0.012 / 0.15)}">` + sprout.leaves.map(l => ink.useAt("sl", l.p[0], l.p[1], l.ang, l.size, `fill="${l.sg < 0 ? pal.leafLit : pal.leaf}"`)).join("") + "</g>";
        }
        // mushrooms
        for (const m of mush) {
            s += `<path d="${m.stem}" fill="${pal.stem}" stroke="${INK}" stroke-width="${f(L)}"/>`;
            s += `<path d="${m.cap}" fill="${pal.cap}" stroke="${INK}" stroke-width="${f(L)}"/>`;
            if (level < 2) s += `<path d="${m.gill}" fill="${pal.gill}"/><path d="${m.lit}" fill="${pal.capLit}"/>`;
        }
        return doc(close ? cClose : c, s, defs);
    }

    // Cast shadow: the drum thrown by the sun (its top rim and its lobed foot joined).
    function shadow() {
        let d = "";
        const hull = [];
        for (let i = 0; i < 64; i++) { const a = i / 64 * TAU, R0 = rad(0, a); hull.push(SUN3(Math.cos(a) * RT, Math.sin(a) * RT, H), SUN3(Math.cos(a) * R0, Math.sin(a) * R0, 0)); }
        // convex hull of the two rings
        const pts = hull.sort((p, q) => p[0] - q[0] || p[1] - q[1]);
        const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
        const lower = [], upper = [];
        for (const p of pts) { while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop(); lower.push(p); }
        for (const p of pts.slice().reverse()) { while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop(); upper.push(p); }
        const h = [...lower.slice(0, -1), ...upper.slice(0, -1)];
        h.forEach(p => track([p[0] + 0.15, p[1] + 0.15]));
        d += polyD(clockwise(h));
        return doc(c, softShadow(d, 0.42, [0.2, 0.15, 0.1, 0.06, 0.03], 0.08) + contactShadow(0.75, 0.32, 0.05, 0.02), AG_DEFS);
    }

    const files = { "close.svg": lod(0, true), "lod0.svg": lod(0), "lod1.svg": lod(1), "lod2.svg": lod(2), "shadow.svg": shadow() };
    canvasCheck("stump", c, track.b);
    writeTree(dir, c, CLOSE, files, {
        displayName: "Stump",
        description: "Tree stump in ink and wash: a short flared drum of furrowed bark with an axe notch, growth rings and cracks on its cut top, a torn splinter, buttress roots, mushrooms, a sprout and moss.",
        size: { width: 1.9, depth: 1.9, height: 0.75 }
    }, [100, 48, 16]);
}
// ---------------------------------------------------------------- VEGETATION (2026-12-08)
// Small plants share the tree recipe scaled down: the foliage kit with smaller masses, clusters and marks, and
// line weights between a tree's and the stump's. Small objects switch levels sooner (Decisions Log).
const SMALL_LW = [0.026, 0.055, 0.11], SMALL_SH = [[0.03, 0.036], [0.06, 0.07], [0.1, 0.12]];

// Catmull-Rom through 3D points: every knot passed through.
function catmull3(pts, per = 5) {
    const out = [];
    for (let i = 0; i < pts.length - 1; i++) {
        const p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(pts.length - 1, i + 2)];
        for (let k = 0; k < per; k++) {
            const t = k / per, t2 = t * t, t3 = t2 * t;
            out.push([0, 1, 2].map(j => 0.5 * (2 * p1[j] + (-p0[j] + p2[j]) * t + (2 * p0[j] - 5 * p1[j] + 4 * p2[j] - p3[j]) * t2 + (-p0[j] + 3 * p1[j] - 3 * p2[j] + p3[j]) * t3)));
        }
    }
    out.push(pts[pts.length - 1]);
    return out;
}
// Cubic Bezier through 3D control points (ink.bezier is 2D only).
const bez3 = (p0, p1, p2, p3, n) => Array.from({ length: n + 1 }, (_, i) => {
    const t = i / n, u = 1 - t;
    return [0, 1, 2].map(j => u * u * u * p0[j] + 3 * u * u * t * p1[j] + 3 * u * t * t * p2[j] + t * t * t * p3[j]);
});
// Convex hull of 2D points (clockwise on screen).
function hull2(points) {
    const pts = points.slice().sort((p, q) => p[0] - q[0] || p[1] - q[1]);
    const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const lower = [], upper = [];
    for (const p of pts) { while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop(); lower.push(p); }
    for (const p of pts.reverse()) { while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop(); upper.push(p); }
    return ink.clockwise([...lower.slice(0, -1), ...upper.slice(0, -1)]);
}
// A scalloped outline that follows any closed polygon (a clipped hedge face, a cactus pad): outward bulges
// meeting in cusps every `size` meters along it. Same shape object as scallopRing (ringD, ringPoly work on it).
function scallopAlong(r, pts0, { size = 0.2, height = 0.3, jitter = 0.02, soft = 0.14 } = {}) {
    const pts = ink.clockwise(pts0), n = pts.length, cum = [0];
    for (let i = 0; i < n; i++) { const a = pts[i], b = pts[(i + 1) % n]; cum.push(cum[i] + Math.hypot(b[0] - a[0], b[1] - a[1])); }
    const L = cum[n], N = Math.max(5, Math.round(L / size));
    const at = (s) => {
        s = ((s % L) + L) % L;
        let i = 0;
        while (i < n - 1 && cum[i + 1] < s) i++;
        const a = pts[i], b = pts[(i + 1) % n], t = (s - cum[i]) / ((cum[i + 1] - cum[i]) || 1);
        return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    };
    const w = Array.from({ length: N }, () => 0.6 + r() * 0.8), tot = w.reduce((a, b) => a + b, 0);
    let s = r() * L / N;
    const notches = w.map(wi => {
        const p = at(s), q0 = at(s - 0.01), q1 = at(s + 0.01), t = ink.norm([q1[0] - q0[0], q1[1] - q0[1]]), k = (r() - 0.5) * 2 * jitter;
        s += wi / tot * L;
        return [p[0] + t[1] * k, p[1] - t[0] * k];
    });
    const segs = notches.map((A, i) => {
        const B = notches[(i + 1) % N], chord = Math.hypot(B[0] - A[0], B[1] - A[1]), t = ink.norm([B[0] - A[0], B[1] - A[1]]);
        const d = [t[1], -t[0]], k = 1.33 * chord * height * (0.75 + r() * 0.55);
        return { A, B, C1: [A[0] + d[0] * k + t[0] * chord * soft, A[1] + d[1] * k + t[1] * chord * soft], C2: [B[0] + d[0] * k - t[0] * chord * soft, B[1] + d[1] * k - t[1] * chord * soft] };
    });
    const cx = pts.reduce((a, p) => a + p[0], 0) / n, cy = pts.reduce((a, p) => a + p[1], 0) / n;
    return { cx, cy, R: Math.max(...pts.map(p => Math.hypot(p[0] - cx, p[1] - cy))), sy: 1, segs };
}
// A tapered stroke as a polygon (ink.taperStroke's shape), for shapes that must be wound one way (shadows).
function taperPts(pts, width, weight = (t) => Math.sin(Math.PI * t) ** 0.6) {
    const ns = ink.normals(pts, [0, 1]), L = pts.length - 1, left = [], right = [];
    pts.forEach((p, i) => { const w = width * weight(i / L) / 2; left.push([p[0] + ns[i][0] * w, p[1] + ns[i][1] * w]); right.push([p[0] - ns[i][0] * w, p[1] - ns[i][1] * w]); });
    return [...left, ...right.reverse()];
}
// A flat foliage face (a clipped hedge's top or front) as a "mass" that foliagePaint and foliageClose can
// paint: a scalloped outline round `poly`, filled with toned leaf clusters on a jittered grid.
//   o = { light, tone(p, r) -> "lit"|"mid"|"shade", step, subR, subSize, edge, shadeOutside: [polys], fill,
//         farMid, farLit, hatchSpacing, markScale }
function faceMass(r, id, poly, o) {
    const { LIGHT, dot, scallopRing, ringPoly, ringD, shadedArc, taperStroke, hatch, inPoly } = ink;
    const ring = scallopAlong(r, poly, { size: o.edge, height: o.edgeHeight ?? 0.32, jitter: o.jitter ?? 0.025 });
    const m = { id, ring, poly: ringPoly(ring), x: ring.cx, y: ring.cy, R: ring.R, sy: 1, light: o.light, fill: o.fill, subs: [], glints: [], cross: [] };
    const xs = poly.map(p => p[0]), ys = poly.map(p => p[1]), step = o.step;
    for (let gy = Math.min(...ys); gy <= Math.max(...ys) + step; gy += step * 0.85) {
        for (let gx = Math.min(...xs) + (Math.round(gy / step) % 2 ? step / 2 : 0); gx <= Math.max(...xs) + step; gx += step) {
            const p = [gx + (r() - 0.5) * step * 0.5, gy + (r() - 0.5) * step * 0.45];
            if (!inPoly(p, poly)) continue;
            const tone = o.tone(p, r), R = o.subR[0] + r() * (o.subR[1] - o.subR[0]);
            const sr = scallopRing(r, { cx: p[0], cy: p[1], R, sy: 0.88, size: o.subSize, height: 0.3, irregular: 0.15 });
            m.subs.push({ ring: sr, tone, x: p[0] - m.x, y: p[1] - m.y, R, poly: ringPoly(sr, 4) });
        }
    }
    m.subs.sort((a, b) => dot([a.x, a.y], LIGHT) - dot([b.x, b.y], LIGHT));
    for (const sb of m.subs) {
        const arc = shadedArc(sb.ring, -0.15, 4);
        sb.mark = arc && r() < 0.85 ? taperStroke(arc, (sb.tone === "lit" ? 0.045 : 0.055) * (o.markScale ?? 0.45)) : "";
    }
    const bright = m.subs.filter(sb => sb.tone !== "shade").map(sb => sb.poly);
    m.hatchZone = o.shadeOutside;
    m.hatch = o.shadeOutside ? hatch(r, { inside: [m.poly], outside: [...o.shadeOutside, ...bright], angle: -0.95, spacing: o.hatchSpacing, drop: 0.25, minLen: 0.05 }) : [];
    for (const sb of m.subs.filter(sb => sb.tone === "lit")) {
        if (r() > 0.4) continue;
        const p = [sb.ring.cx + (r() - 0.6) * sb.R * 0.8, sb.ring.cy - r() * sb.R * 0.4], k = 0.04 + r() * 0.02;
        m.glints.push(`M${ink.P([p[0] - k, p[1] + k * 0.2])}Q${ink.P([p[0], p[1] - k * 0.6])} ${ink.P([p[0] + k, p[1] + k * 0.2])}`);
    }
    m.farMid = o.farMid ?? ringD(ring);
    m.farLit = o.farLit ?? "";
    return m;
}

// ---------------------------------------------------------------- HEDGE
// A clipped hedge, 3 m long: a box of small leaves seen from the high front, its lit top face rolling over
// onto the front face (mid), shade gathering low down and at the right-hand end, a dark band of bare twigs
// at the foot. Placed end to end with the brush it makes a hedgerow.
function hedgeInk(dir) {
    const { INK, f, polyD, mix, ellipseD, hatch, lerp, clamp, smooth } = ink;
    const c = { upm: 64, w: 288, h: 176, ax: 112, ay: 124 };
    const CLOSE = 2, cClose = closeOf(c, CLOSE);
    const r = rng(91307);
    const pal = {
        deep: "#1b2816", shade: "#34502b", mid: "#56763a", lit: "#86a24f", glint: "#cbd78f", castWash: "#121b0d",
        twig: "#3b2f22"
    };
    const track = boundsOf();
    const HL = 1.5, D = 0.45, H = 1.5; // half length, half depth (m), height
    const yFrontTop = -H + 0.5 * D, yBackTop = -H - 0.5 * D, yFoot = 0.5 * D;
    // rounded rectangle, corners of radius rad (rx, ry), as a polygon
    const rrect = (x0, y0, x1, y1, rx, ry, rxB = rx, ryB = ry) => {
        const pts = [], arc = (cx, cy, ax, ay, a0, a1) => { for (let i = 0; i <= 6; i++) { const a = lerp(a0, a1, i / 6); pts.push([cx + Math.cos(a) * ax, cy + Math.sin(a) * ay]); } };
        arc(x0 + rx, y0 + ry, rx, ry, Math.PI, Math.PI * 1.5); arc(x1 - rx, y0 + ry, rx, ry, Math.PI * 1.5, Math.PI * 2);
        arc(x1 - rxB, y1 - ryB, rxB, ryB, 0, Math.PI * 0.5); arc(x0 + rxB, y1 - ryB, rxB, ryB, Math.PI * 0.5, Math.PI);
        return pts;
    };
    const topPoly = rrect(-HL, yBackTop, HL, yFrontTop + 0.08, 0.22, 0.14, 0.18, 0.1);
    const frontPoly = rrect(-HL - 0.02, yFrontTop - 0.04, HL + 0.02, yFoot, 0.16, 0.14, 0.04, 0.03);
    // tones: the top is lit, darker toward the back and the right end; the front is mid, shade low and right
    const top = faceMass(r, "ht", topPoly, {
        light: 0.85, step: 0.17, subR: [0.08, 0.12], subSize: 0.075, edge: 0.15, hatchSpacing: 0.06, fill: mix(pal.shade, pal.mid, 0.6),
        tone: (p, rr) => { const v = 0.85 - 0.35 * smooth(0.6, 1.5, p[0]) + 0.1 * smooth(0.8, 1.5, -p[0]) - 0.2 * smooth(yFrontTop - 0.2, yBackTop, p[1]) + (rr() - 0.5) * 0.3; return v > 0.5 ? "lit" : v > 0.22 ? "mid" : "shade"; },
        shadeOutside: [rrect(-HL - 0.3, yBackTop - 0.3, 0.9, yFrontTop + 0.3, 0.01, 0.01)],
        farLit: ink.ringD(scallopAlong(rng(91311), rrect(-HL + 0.15, yBackTop + 0.1, 0.6, yFrontTop - 0.04, 0.15, 0.1), { size: 0.22, height: 0.35 }))
    });
    const front = faceMass(r, "hf", frontPoly, {
        light: 0.45, step: 0.17, subR: [0.08, 0.12], subSize: 0.075, edge: 0.15, hatchSpacing: 0.06, fill: mix(pal.deep, pal.shade, 0.6),
        tone: (p, rr) => {
            const low = smooth(-0.45, yFoot, p[1]), right = smooth(0.7, HL, p[0]), left = smooth(-0.9, -HL, p[0]);
            const v = 0.42 - 0.5 * low - 0.4 * right + 0.25 * left + (rr() - 0.5) * 0.3;
            return v > 0.66 ? "lit" : v > 0.2 ? "mid" : "shade";
        },
        shadeOutside: [rrect(-HL - 0.3, yFrontTop - 0.3, 0.85, -0.35, 0.01, 0.01)],
        farLit: ink.ringD(scallopAlong(rng(91313), rrect(-HL + 0.1, yFrontTop + 0.12, -0.65, -0.3, 0.1, 0.1), { size: 0.22, height: 0.35 }))
    });
    const masses = [front, top];
    for (const m of masses) for (const p of m.poly) track(p);
    // bare twigs in the dark band at the foot
    const twigs = (rr, n) => {
        let d = "";
        for (let k = 0; k < n; k++) {
            const x = -HL + 0.15 + rr() * (HL * 2 - 0.3), y0 = yFoot + 0.01, h = 0.12 + rr() * 0.18, lean = (rr() - 0.5) * 0.12;
            d += ink.taperStroke([[x, y0], [x + lean * 0.5, y0 - h * 0.5], [x + lean, y0 - h]], 0.03, (t) => 1 - t * 0.7);
        }
        return d;
    };
    const twig0 = twigs(r, 16);
    // (its top edge scalloped, so it reads as the shade under the lowest leaves, not a stripe)
    const footBand = ink.ringD(scallopAlong(r, rrect(-HL - 0.1, yFoot - 0.16, HL + 0.1, yFoot + 0.1, 0.02, 0.02), { size: 0.14, height: 0.4, jitter: 0.03 }));

    const r3 = rng(91355);
    const closeDefs = `<path id="hla" d="${ink.leafD(r3, { lobes: 0, width: 0.36 })}"/><path id="hlb" d="${ink.leafD(r3, { lobes: 0, width: 0.28 })}"/>`;
    foliageClose(r3, masses, {
        ids: ["hla", "hlb"], size: [0.065, 0.025], skip: 0.5, inner: 2, strokeW: 0.06,
        tones: { lit: ["#adc269", "#92ab56", "#7a9644", "#809b48"], mid: ["#7f9d48", "#627f3b", "#4b6835", "#4f6b37"], shade: ["#52713d", "#3e5a34", "#2e4728", "#283f22"] },
        rimFills: (m) => ({ lit: mix(pal.shade, pal.mid, 0.4 + m.light * 0.6), mid: mix(pal.deep, pal.shade, 0.5 + m.light), shade: mix(pal.deep, pal.shade, 0.25 + m.light * 0.6) }),
        hatchSpacing: 0.03
    });
    // close-up hatching only in the faces' shade zones
    for (const m of masses) m.hatchClose = hatch(r3, { inside: [m.poly], outside: m.hatchZone, angle: -0.95, spacing: 0.032, drop: 0.3, minLen: 0.04 });

    function lod(level, close = false) {
        const defs = foliageDefs(masses, "crown") + (close ? "\n" + closeDefs : "");
        let s = foliagePaint(masses, level, close, {
            pal, lw: SMALL_LW, sh: SMALL_SH, clipId: "crown", cast: [0.03, 0.12], strokeW: 0.06,
            fringeFill: { lit: "#92ab56", mid: "#627f3b", shade: "#3e5a34" }
        });
        // the foot: a dark band with bare twigs, under the lowest leaves
        s += `<g clip-path="url(#k${front.id})"><path d="${footBand}" fill="${pal.deep}" opacity="${level < 2 ? 0.6 : 0.5}"/>`;
        if (level < 2) s += `<path d="${twig0}" fill="${pal.twig}" opacity=".9"/>`;
        s += "</g>";
        return doc(close ? cClose : c, s, defs);
    }
    function shadow() {
        // the box thrown by the sun: its footprint and its top, joined
        const pts = [];
        for (const X of [-HL, HL]) for (const Y of [-D * 2, D * 2]) for (const Z of [0, H * 0.95]) pts.push(SUN3(X, Y * 0.5, Z));
        const h = hull2(pts);
        h.forEach(p => track([p[0] + 0.15, p[1] + 0.15]));
        return doc(c, softShadow(polyD(h), 0.42, [0.24, 0.18, 0.12, 0.07, 0.03], 0.08) + contactShadow(1.55, 0.3, 0.05, 0.12), AG_DEFS);
    }
    const files = { "close.svg": lod(0, true), "lod0.svg": lod(0), "lod1.svg": lod(1), "lod2.svg": lod(2), "shadow.svg": shadow() };
    canvasCheck("hedge", c, track.b);
    writeTree(dir, c, CLOSE, files, {
        displayName: "Hedge",
        description: "Clipped hedge in ink and wash: a 3 m length of box-cut leaves, 1.5 m tall, lit on top, shade gathering low and at the right-hand end, bare twigs at its foot. Place end to end for a hedgerow.",
        size: { width: 3.0, depth: 0.9, height: 1.5 }
    }, [150, 64, 20]);
}

// ---------------------------------------------------------------- TALL GRASS
// A clump of tall meadow grass: long tapered blades fanning and arching out of a dense dark base, lit where
// they lean toward the light, with feathery seed plumes on taller stalks. Built in 3D, so the shadow is
// thrown from the same blades.
function tallGrassInk(dir) {
    const { INK, f, polyD, mix, lerp, clamp, clockwise, ellipseD, LIGHT, dot, hatch, segsD, scallopRing, ringD, ringPoly } = ink;
    const c = { upm: 64, w: 192, h: 168, ax: 80, ay: 112 };
    const CLOSE = 2, cClose = closeOf(c, CLOSE);
    const r = rng(92401);
    const pal = {
        deep: "#3d4b2a", shade: "#5a6c3a", mid: "#7d9046", lit: "#a8b563", pale: "#cfcb86",
        straw: "#bda968", strawShade: "#8a7740", plume: "#dccb92", plumeShade: "#a99561"
    };
    const track = boundsOf();
    const proj = (p) => P3(p[0], p[1], p[2]);
    // One blade in 3D: from its root, up and out along a lean that grows with height, the tip drooping.
    function blade(rr, scale = 1) {
        const a = rr() * TAU, d = Math.sqrt(rr()) * 0.34;
        const X = Math.cos(a) * d, Y = Math.sin(a) * d * 0.8;
        const out = a + (rr() - 0.5) * 1.0, lean = 0.25 + d * 1.3 + rr() * 0.4, Hb = (0.7 + rr() * 0.6) * (1 - d * 0.4) * scale;
        const lx = Math.cos(out) * lean, ly = Math.sin(out) * lean * 0.8, droop = rr() < 0.35 ? 0.25 + rr() * 0.3 : rr() * 0.1;
        const pts3 = bez3([X, Y, 0], [X + lx * 0.12, Y + ly * 0.12, Hb * 0.4], [X + lx * 0.55, Y + ly * 0.55, Hb * 0.98], [X + lx, Y + ly, Hb * (1 - droop)], 9);
        const pts = pts3.map(proj);
        const sx = pts[pts.length - 1][0] - pts[0][0];
        // lean toward the light = lit; away = shade; blades at the back darker
        const v = 0.5 + 0.5 * clamp(-sx / 0.6, -1, 1) * 0.8 - Y * 0.6 + (rr() - 0.5) * 0.5;
        return { pts3, pts, Y, w: 0.05 + rr() * 0.03, tone: v > 0.68 ? "lit" : v > 0.32 ? "mid" : "shade", pale: rr() < 0.12 };
    }
    const blades = Array.from({ length: 80 }, () => blade(r)).sort((a, b) => b.Y - a.Y);
    blades.forEach(b => b.pts.forEach(track));
    // seed stalks: taller, thin, a plume at the top bending over
    const stalks = Array.from({ length: 11 }, () => {
        const a = r() * TAU, d = Math.sqrt(r()) * 0.3, X = Math.cos(a) * d, Y = Math.sin(a) * d * 0.8;
        const Hs = 1.15 + r() * 0.4, lx = (r() - 0.45) * 0.7, ly = (r() - 0.5) * 0.4;
        const pts3 = bez3([X, Y, 0], [X, Y, Hs * 0.5], [X + lx * 0.5, Y + ly * 0.5, Hs], [X + lx, Y + ly, Hs * (0.92 - r() * 0.12)], 10);
        const pts = pts3.map(proj);
        pts.forEach(track);
        return { pts3, pts, Y, lit: lx < 0 };
    }).sort((a, b) => b.Y - a.Y);
    // A plume: a feathery spindle along the top 30% of the stalk.
    const plume = (s, k = 1) => {
        const top = s.pts.slice(6), ws = top.map((_, i) => 0.05 * k * Math.sin(Math.PI * Math.min(1, (i + 0.8) / (top.length + 0.3))) ** 0.8);
        return polyD(ink.band(top, ws, -0.5, 0.5, [1, 0]));
    };
    const bladeD = (b, k = 1) => polyD(taperPts(b.pts, b.w * k, (t) => (1 - t ** 1.3) * (0.55 + 0.45 * Math.sin(Math.PI * Math.min(1, t * 2.2 + 0.1)))));
    // dense base: a dark scalloped tuft at the foot
    const base = scallopRing(r, { cx: 0, cy: -0.1, R: 0.36, sy: 0.45, size: 0.09, height: 0.45, irregular: 0.12 });
    const baseHatch = hatch(r, { inside: [ringPoly(base)], outside: [ringPoly(scallopRing(r, { cx: -0.18, cy: -0.2, R: 0.36, sy: 0.5, size: 0.3 }))], angle: -0.95, spacing: 0.05, drop: 0.2, minLen: 0.04 });

    // close-up (own stream): extra fine blades between, midribs on the lit blades, seeds on the plumes
    const r3 = rng(92455);
    const fine = Array.from({ length: 50 }, () => blade(r3, 0.9)).map(b => ({ ...b, w: b.w * 0.6 }));
    const seeds = (s, rr) => {
        let d = "";
        for (let i = 6; i < s.pts.length; i++) for (const sg of [-1, 1]) {
            const p = s.pts[i], a = -Math.PI / 2 + sg * (0.6 + rr() * 0.5), L = 0.05 + rr() * 0.03;
            d += ink.taperStroke([p, [p[0] + Math.cos(a) * L * 0.5, p[1] + Math.sin(a) * L * 0.5 + 0.01], [p[0] + Math.cos(a) * L, p[1] + Math.sin(a) * L + 0.025]], 0.018);
        }
        return d;
    };

    const fills = { lit: pal.lit, mid: pal.mid, shade: pal.shade };
    function lod(level, close = false) {
        // blades are thin, so their ink is lighter than a bush's or it swallows them
        const lw = SMALL_LW[level] * 0.5, k = [1, 1.2, 1.7][level];
        const list = level === 2 ? blades.filter((_, i) => i % 2 === 0) : level === 1 ? blades.filter((_, i) => i % 5 !== 0) : blades;
        let s = `<path d="${ringD(base)}" fill="none" stroke="${INK}" stroke-width="${f(lw * 2)}"/><path d="${ringD(base)}" fill="${pal.deep}"/>`;
        if (level === 0) s += `<path d="${segsD(baseHatch)}" stroke="${INK}" stroke-width=".016" opacity=".5"/>`;
        // back to front in four layers: ink under the layer, then its washes
        const layers = [0, 1, 2, 3].map(q => list.filter((_, i) => Math.floor(i / list.length * 4) === q));
        const stalkLayer = (q) => stalks.filter((_, i) => Math.floor(i / stalks.length * 4) === q);
        layers.forEach((L, q) => {
            const fineL = close ? fine.filter((_, i) => i % 4 === q) : [];
            const all = [...L.map(b => bladeD(b, k)), ...fineL.map(b => bladeD(b))];
            const st = stalkLayer(q);
            s += `<g fill="${INK}" stroke="${INK}" stroke-width="${f(lw * 1.1)}"><path d="${all.join("")}"/>`
                + (level < 2 ? st.map(sk => `<path d="${polyD(taperPts(sk.pts, 0.028, (t) => 1 - t * 0.5))}${plume(sk)}"/>`).join("") : "") + "</g>";
            for (const t of ["shade", "mid", "lit"]) {
                const d = [...L, ...fineL].filter(b => b.tone === t && !b.pale).map(b => bladeD(b, fineL.includes(b) ? 1 : k)).join("");
                if (d) s += `<path d="${d}" fill="${fills[t]}"/>`;
            }
            const pale = L.filter(b => b.pale).map(b => bladeD(b, k)).join("");
            if (pale) s += `<path d="${pale}" fill="${pal.straw}"/>`;
            if (level < 2) for (const sk of st) {
                s += `<path d="${polyD(taperPts(sk.pts, 0.028, (t) => 1 - t * 0.5))}" fill="${sk.lit ? pal.straw : pal.strawShade}"/>`;
                s += `<path d="${plume(sk)}" fill="${sk.lit ? pal.plume : pal.plumeShade}"/>`;
                if (close) s += `<path d="${seeds(sk, rng(Math.round(sk.pts[0][0] * 1000) + 5))}" fill="${pal.strawShade}" opacity=".9"/>`;
            }
            // midribs: a pale line up each lit blade
            if (level === 0) {
                const ribs = L.filter(b => b.tone !== "shade").map(b => "M" + b.pts.slice(0, 7).map(ink.P).join("L")).join("");
                s += `<path d="${ribs}" fill="none" stroke="${pal.pale}" stroke-width="${close ? ".008" : ".01"}" opacity=".7"/>`;
            }
        });
        return doc(close ? cClose : c, s);
    }
    function shadow() {
        let d = "";
        for (const b of blades) {
            const pts = b.pts3.map(q => SUN3(q[0], q[1], q[2]));
            pts.forEach(p => track([p[0] + 0.1, p[1] + 0.1]));
            d += polyD(clockwise(taperPts(pts, b.w * 3.5, (t) => 1 - t * 0.7)));
        }
        return doc(c, softShadow(d, 0.26, [0.2, 0.14, 0.09, 0.05], 0.07) + contactShadow(0.6, 0.24, 0.05, 0.02), AG_DEFS);
    }
    const files = { "close.svg": lod(0, true), "lod0.svg": lod(0), "lod1.svg": lod(1), "lod2.svg": lod(2), "shadow.svg": shadow() };
    canvasCheck("tall-grass", c, track.b);
    writeTree(dir, c, CLOSE, files, {
        displayName: "Tall Grass",
        description: "Clump of tall meadow grass in ink and wash: about 1.3 m, long tapered blades arching out of a dense dark base, lit where they lean toward the light, with feathery seed plumes.",
        size: { width: 1.6, depth: 1.2, height: 1.4 }
    }, [80, 40, 14]);
}

// A leafy shrub: a low dome of small leaf masses over a dark interior, a few woody stems showing at its foot.
function shrubInk(dir) {
    const { INK, f, polyD, mix, taperStroke, ellipseD, clockwise } = ink;
    const c = { upm: 64, w: 216, h: 192, ax: 92, ay: 132 };
    const CLOSE = 2, cClose = closeOf(c, CLOSE);
    const r = rng(90211);
    const pal = {
        deep: "#1d2a17", shade: "#38522d", mid: "#5f7f3a", lit: "#8fa954", glint: "#cfd994", castWash: "#141d0e",
        stemLit: "#7d6448", stemMid: "#584431", stemShade: "#3a2c20"
    };
    const track = boundsOf();
    const spec = [
        [-0.5, -1.28, 0.42], [0.14, -1.42, 0.46], [0.7, -1.16, 0.38],
        [-0.92, -0.82, 0.38], [-0.36, -0.98, 0.46], [0.3, -0.98, 0.46], [0.9, -0.74, 0.36],
        [-0.62, -0.42, 0.36], [0.02, -0.44, 0.42], [0.64, -0.4, 0.35]
    ];
    const masses = foliageKit(r, spec, {
        prefix: "s", crownC: [0, -0.9], crownR: [1.1, 0.8], step: 0.3, subR: [0.12, 0.17], subSize: 0.11,
        massSize: (m) => 0.16 + m.R * 0.08, massHeight: 0.3, massIrregular: 0.12, hatchSpacing: 0.07,
        markScale: 0.45, glintScale: 0.4, markPer: 4, farSeed: 90233
    });
    for (const m of masses) for (const p of m.poly) track(p);
    // stems: from the foot up into the interior, seen in the gaps under the front masses
    const stems = [[-0.08, -0.5, -0.45], [0.02, 0.1, -0.55], [0.1, 0.55, -0.42], [-0.04, -0.2, -0.7], [0.06, 0.3, -0.68]]
        .map(([x0, x1, y1]) => taperStroke([[x0, 0.02], [ink.lerp(x0, x1, 0.45), y1 * 0.45], [x1, y1]], 0.07, (t) => 1 - t * 0.6)).join("");
    const interior = ellipseD(0, -0.78, 0.92, 0.7) + ellipseD(0, -0.2, 0.62, 0.22);

    const r3 = rng(90277);
    const closeDefs = `<path id="sla" d="${ink.leafD(r3, { lobes: 0, width: 0.34 })}"/><path id="slb" d="${ink.leafD(r3, { lobes: 0, width: 0.26 })}"/>`;
    foliageClose(r3, masses, {
        ids: ["sla", "slb"], size: [0.075, 0.03], skip: 0.28, inner: 3, strokeW: 0.06,
        tones: { lit: ["#b2c66d", "#97b05a", "#7e9a47", "#84a04b"], mid: ["#84a24b", "#66863d", "#4f6c37", "#537039"], shade: ["#56763f", "#425f37", "#314c2a", "#2b4224"] },
        rimFills: (m) => ({ lit: mix(pal.shade, pal.mid, 0.4 + m.light * 0.6), mid: mix(pal.deep, pal.shade, 0.5 + m.light), shade: mix(pal.deep, pal.shade, 0.25 + m.light * 0.6) }),
        hatchSpacing: 0.04
    });

    function lod(level, close = false) {
        const defs = foliageDefs(masses, "crown") + (close ? "\n" + closeDefs : "");
        let s = `<path d="${interior}" fill="${pal.deep}"/>`;
        if (level < 2) s += `<path d="${stems}" fill="${pal.stemMid}" stroke="${INK}" stroke-width="${f(SMALL_LW[level] * 0.6)}"/>`;
        s += foliagePaint(masses, level, close, {
            pal, lw: SMALL_LW, sh: SMALL_SH, clipId: "crown", cast: [0.07, 0.1], strokeW: 0.06,
            fringeFill: { lit: "#97b05a", mid: "#66863d", shade: "#425f37" }
        });
        return doc(close ? cClose : c, s, defs);
    }
    function shadow() {
        const p = SUN3(0, 0, 0.7);
        const d = ellipseD(p[0], p[1], 1.05, 0.62);
        track([p[0] + 1.05 + 0.12, p[1] + 0.62 + 0.12]);
        return doc(c, softShadow(d, 0.42, [0.24, 0.18, 0.12, 0.07, 0.03], 0.08) + contactShadow(0.95, 0.36, 0.05, 0.02), AG_DEFS);
    }
    const files = { "close.svg": lod(0, true), "lod0.svg": lod(0), "lod1.svg": lod(1), "lod2.svg": lod(2), "shadow.svg": shadow() };
    canvasCheck("shrub", c, track.b);
    writeTree(dir, c, CLOSE, files, {
        displayName: "Shrub",
        description: "Leafy shrub in ink and wash: a low, rounded bush about 1.5 m tall, small leaf masses over a dark interior, woody stems at its foot.",
        size: { width: 2.2, depth: 1.6, height: 1.5 }
    }, [100, 48, 16]);
}

// ---------------------------------------------------------------- BRAMBLE THICKET
// A low, tangled mound of dark bramble leaves with thorny purple canes arching up out of it and down to the
// ground round its edge, blackberries ripening (black, red and green) and a few white flowers.
function brambleInk(dir) {
    const { INK, f, P, polyD, mix, lerp, clamp, clockwise, ellipseD, inPoly, useAt } = ink;
    const c = { upm: 64, w: 336, h: 208, ax: 160, ay: 120 };
    const CLOSE = 2, cClose = closeOf(c, CLOSE);
    const r = rng(93113);
    const pal = {
        deep: "#18231a", shade: "#2f4630", mid: "#4c6a3e", lit: "#7a9555", glint: "#c3d08f", castWash: "#101a10",
        caneLit: "#a3645c", caneMid: "#74404a", caneShade: "#4a2630", thorn: "#d9b9a0",
        leafLit: "#86a25a", leafMid: "#5d7c44",
        ripe: "#2a1a2b", red: "#932f38", green: "#a3ad5c", shine: "#e2d2e2", petal: "#f3eee2", eye: "#d6c260"
    };
    const track = boundsOf();
    // ---- The mound: rows of small, spiky leaf masses.
    const spec = [];
    for (const [y, hw, n, R] of [[-1.2, 0.9, 4, 0.36], [-0.85, 1.3, 6, 0.38], [-0.45, 1.55, 7, 0.37], [-0.05, 1.45, 6, 0.35], [0.25, 1.0, 4, 0.3]]) {
        for (let i = 0; i < n; i++) spec.push([lerp(-hw, hw, (i + 0.5) / n) + (r() - 0.5) * 0.2, y + (r() - 0.5) * 0.14, R * (0.85 + r() * 0.3)]);
    }
    const masses = foliageKit(r, spec, {
        prefix: "m", crownC: [0, -0.5], crownR: [1.6, 0.95], step: 0.26, subR: [0.1, 0.15], subSize: 0.1,
        massSize: () => 0.15, massHeight: 0.4, massIrregular: 0.16, hatchSpacing: 0.07,
        markScale: 0.45, glintScale: 0.4, glintP: 0.3, markPer: 4, farSeed: 93127
    });
    for (const m of masses) for (const p of m.poly) track(p);

    // ---- Canes in 3D: from the mound's top, up in an arch and down to the ground (or into the air).
    const mound = (X, Y) => 1.0 * Math.sqrt(Math.max(0, 1 - (X / 1.6) ** 2 - (Y / 1.2) ** 2));
    // Each leaves the mound a little way in from its edge, rises a short way above it and arcs outward and down,
    // wandering as it goes; long ones reach the ground beyond the mound, short ones hang in the air. They go
    // out every way, so they cross. Those heading north are painted behind the mound.
    // Most are short loops over the top (out of the mound and back into it), a tangle; a few at the edge
    // reach out and down to the ground just beyond it.
    const rc = rng(93141), canes = [];
    for (let k = 0; k < 18; k++) {
        const edge = k % 3 === 0;
        const a = rc() * TAU, d0 = edge ? 0.75 + rc() * 0.15 : 0.15 + rc() * 0.6;
        const s3 = [Math.cos(a) * d0 * 1.5, Math.sin(a) * d0 * 1.1, 0];
        s3[2] = mound(s3[0], s3[1]) * 0.85;
        const out = edge ? a + (rc() - 0.5) * 0.8 : rc() * TAU, len = edge ? 0.5 + rc() * 0.45 : 0.6 + rc() * 0.6;
        const e = [s3[0] + Math.cos(out) * len * 1.2, s3[1] + Math.sin(out) * len * 0.9, 0];
        e[2] = edge ? 0.05 + rc() * 0.2 : mound(e[0], e[1]) * 0.85;
        const z = Math.max(s3[2], e[2], 0.4) + 0.2 + rc() * 0.35;
        const raw = bez3(s3, [lerp(s3[0], e[0], 0.2), lerp(s3[1], e[1], 0.2), z + 0.1], [lerp(s3[0], e[0], 0.75), lerp(s3[1], e[1], 0.75), z], e, 18);
        // wander: a slow sideways wave across the cane's run
        const side = [-Math.sin(out), Math.cos(out)], ph = rc() * TAU, amp = 0.06 + rc() * 0.08;
        const pts3 = raw.map((p, i) => { const w = Math.sin(i / 18 * Math.PI * 2 + ph) * amp * Math.sin(Math.PI * i / 18); return [p[0] + side[0] * w, p[1] + side[1] * w, p[2]]; });
        canes.push({ pts3, pts: pts3.map(p => P3(...p)), w: (t) => lerp(0.042, 0.022, Math.sin(Math.PI * t * 0.5)), back: edge && Math.sin(out) > 0.25 });
    }
    // front canes in order of their reach toward the viewer, so nearer ones cross over
    canes.sort((p, q) => (q.back - p.back) || (q.pts3[18][1] - p.pts3[18][1]));
    woodRibbons(canes);
    canes.forEach(L => L.pts.forEach(track));
    // thorns: small hooked triangles along both edges, leaning back toward the cane's root
    const thorns = (L, rr, k = 1) => {
        let d = "";
        for (let i = 1; i < L.pts.length - 1; i++) {
            const sg = i % 2 ? 0.5 : -0.5, b = woodAt(L, i, sg), a = L.pts[i - 1], q = L.pts[i + 1];
            const t = ink.norm([q[0] - a[0], q[1] - a[1]]), n = ink.norm([b[0] - L.pts[i][0], b[1] - L.pts[i][1]]);
            const len = (0.035 + rr() * 0.02) * k, half = 0.012 * k;
            d += polyD([[b[0] - t[0] * half, b[1] - t[1] * half], [b[0] + n[0] * len - t[0] * len * 0.55, b[1] + n[1] * len - t[1] * len * 0.55], [b[0] + t[0] * half, b[1] + t[1] * half]]);
        }
        return d;
    };
    const thorn0 = canes.map(L => thorns(L, rng(931))), thornC = canes.map(L => thorns(L, rng(932), 0.85));
    // trifoliate leaves at a few nodes of each cane
    const caneLeaves = canes.map((L, k) => {
        const rr = rng(940 + k), out = { lit: [], mid: [] };
        for (const i of [4, 8, 12, 16]) {
            if (rr() < 0.35) continue;
            const p = L.pts[i], a = L.pts[i - 1], q = L.pts[i + 1], ang = Math.atan2(q[1] - a[1], q[0] - a[0]) + (rr() < 0.5 ? -1 : 1) * Math.PI / 2 * 0.8;
            for (const da of [-0.75, 0, 0.75]) {
                const aa = ang + da, size = 0.11 + rr() * 0.04;
                (Math.cos(aa) < 0.1 && Math.sin(aa) < 0.3 ? out.lit : out.mid).push(useAt("bl", p[0], p[1], aa, size));
                track([p[0] + Math.cos(aa) * size, p[1] + Math.sin(aa) * size]);
            }
        }
        return out;
    });

    // ---- Berries and flowers on the masses' lit sides (not where a later mass covers them).
    const r2 = rng(93177), berries = [], flowers = [];
    masses.forEach((m, k) => {
        const later = masses.slice(k + 1).map(q => q.poly);
        for (let q = 0; q < 3; q++) {
            const a = -2.2 + r2() * 1.6, d = m.R * (0.3 + r2() * 0.45), p = [m.x + Math.cos(a) * d, m.y + Math.sin(a) * d * 0.9];
            if (later.some(pl => inPoly(p, pl)) || !inPoly(p, m.poly)) continue;
            if (r2() < 0.28) { flowers.push(p); continue; }
            const n = 2 + Math.floor(r2() * 3);
            for (let j = 0; j < n; j++) {
                const kind = r2(), bp = [p[0] + (r2() - 0.5) * 0.12, p[1] + (r2() - 0.5) * 0.1];
                berries.push({ p: bp, kind: kind < 0.55 ? "ripe" : kind < 0.85 ? "red" : "green", R: 0.04 + r2() * 0.012 });
            }
        }
    });
    berries.sort((a, b) => a.p[1] - b.p[1]);
    const flowerD = (() => { let d = ""; for (let i = 0; i < 5; i++) { const a = -Math.PI / 2 + i * TAU / 5; d += ellipseD(Math.cos(a) * 0.55, Math.sin(a) * 0.55, 0.45, 0.45); } return d; })();
    // close-up berry: a knot of drupelets
    const druD = (() => { let d = ellipseD(0, 0, 0.42, 0.42); for (let i = 0; i < 7; i++) { const a = i * TAU / 7; d += ellipseD(Math.cos(a) * 0.62, Math.sin(a) * 0.62, 0.4, 0.4); } return d; })();

    const r3 = rng(93199);
    const closeDefs = `<path id="ola" d="${ink.leafD(r3, { lobes: 3, width: 0.36 })}"/><path id="olb" d="${ink.leafD(r3, { lobes: 2, width: 0.3 })}"/>`;
    foliageClose(r3, masses, {
        ids: ["ola", "olb"], size: [0.085, 0.035], skip: 0.4, inner: 2, strokeW: 0.06,
        tones: { lit: ["#99b064", "#7f9a52", "#668244", "#6c8848"], mid: ["#6c8a4b", "#557540", "#405c35", "#446037"], shade: ["#476638", "#36502f", "#283f25", "#233720"] },
        rimFills: (m) => ({ lit: mix(pal.shade, pal.mid, 0.4 + m.light * 0.6), mid: mix(pal.deep, pal.shade, 0.5 + m.light), shade: mix(pal.deep, pal.shade, 0.25 + m.light * 0.6) }),
        hatchSpacing: 0.04
    });
    const blD = ink.leafD(rng(93101), { lobes: 4, width: 0.34 });

    // (thin canes take light ink, or at far zoom they turn to black hoops)
    const caneLw = [0.014, 0.025, 0.04], caneSh = [[0.016, 0.02], [0.03, 0.035], [0.04, 0.05]];
    function caneSvg(list, level, close) {
        if (level === 2) list = list.filter((_, i) => i % 2 === 0);
        const idx = list.map(L => canes.indexOf(L));
        let s = woodPaint(list, level, { pal: { lit: pal.caneLit, mid: pal.caneMid, shade: pal.caneShade }, lw: caneLw, sh: caneSh });
        if (level === 0) s += `<path d="${idx.map(k => (close ? thornC : thorn0)[k]).join("")}" fill="${pal.thorn}" stroke="${INK}" stroke-width=".01"/>`;
        if (level < 2) {
            const lv = idx.map(k => caneLeaves[k]);
            s += `<g stroke="${INK}" stroke-width="${f(0.012 / 0.16)}"><g fill="${pal.leafMid}">${lv.map(x => x.mid.join("")).join("")}</g><g fill="${pal.leafLit}">${lv.map(x => x.lit.join("")).join("")}</g></g>`;
        }
        return s;
    }
    function lod(level, close = false) {
        const defs = foliageDefs(masses, "crown") + `\n<path id="bl" d="${blD}"/><path id="bf" d="${flowerD}"/><path id="bd" d="${druD}"/>` + (close ? "\n" + closeDefs : "");
        let s = caneSvg(canes.filter(L => L.back), level, close) + "\n";
        s += foliagePaint(masses, level, close, {
            pal, lw: SMALL_LW, sh: SMALL_SH, clipId: "crown", cast: [0.07, 0.1], strokeW: 0.06,
            fringeFill: { lit: "#7f9a52", mid: "#557540", shade: "#36502f" }
        });
        if (level < 2) {
            // berries: ink rim, body, a glint; drupelets close up
            const fill = { ripe: pal.ripe, red: pal.red, green: pal.green };
            for (const kind of ["green", "red", "ripe"]) {
                const list = berries.filter(b => b.kind === kind);
                if (close) s += `<g fill="${fill[kind]}" stroke="${INK}" stroke-width="${f(0.008 / 0.03)}">${list.map(b => `<use href="#bd" transform="translate(${P(b.p)})scale(${f(b.R * 0.62)})"/>`).join("")}</g>`;
                else s += `<path d="${list.map(b => ellipseD(b.p[0], b.p[1], b.R, b.R)).join("")}" fill="${fill[kind]}" stroke="${INK}" stroke-width="${f(level ? 0.02 : 0.012)}"/>`;
            }
            if (level === 0) s += `<path d="${berries.filter(b => b.kind !== "green").map(b => ellipseD(b.p[0] - b.R * 0.35, b.p[1] - b.R * 0.4, b.R * 0.28, b.R * 0.2)).join("")}" fill="${pal.shine}" opacity=".75"/>`;
            s += `<g fill="${pal.petal}" stroke="${INK}" stroke-width="${f(0.008 / 0.06)}">${flowers.map(p => `<use href="#bf" transform="translate(${P(p)})scale(${level ? 0.08 : 0.065})"/>`).join("")}</g>`;
            if (level === 0) s += `<path d="${flowers.map(p => ellipseD(p[0], p[1], 0.022, 0.022)).join("")}" fill="${pal.eye}"/>`;
        }
        s += "\n" + caneSvg(canes.filter(L => !L.back), level, close);
        return doc(close ? cClose : c, s, defs);
    }
    function shadow() {
        const p = SUN3(0, 0.1, 0.55);
        let d = ellipseD(p[0], p[1], 1.75, 0.95);
        track([p[0] + 1.9, p[1] + 1.1]);
        for (const L of canes) {
            const pts = L.pts3.map(q => SUN3(q[0], q[1], q[2]));
            pts.forEach(q => track([q[0] + 0.15, q[1] + 0.15]));
            d += polyD(clockwise(ink.band(pts, pts.map(() => 0.09), -0.5, 0.5, [0, 1])));
        }
        return doc(c, softShadow(d, 0.4, [0.3, 0.22, 0.15, 0.09, 0.04], 0.08) + contactShadow(1.5, 0.55, 0.05, 0.05), AG_DEFS);
    }
    const files = { "close.svg": lod(0, true), "lod0.svg": lod(0), "lod1.svg": lod(1), "lod2.svg": lod(2), "shadow.svg": shadow() };
    canvasCheck("bramble", c, track.b);
    writeTree(dir, c, CLOSE, files, {
        displayName: "Bramble Thicket",
        description: "Bramble thicket in ink and wash: a low tangled mound of dark leaves about 3 m across, thorny purple canes arching out of it to the ground, blackberries ripening black, red and green, and a few white flowers.",
        size: { width: 3.6, depth: 2.6, height: 1.9 }
    }, [160, 64, 20]);
}

// ---------------------------------------------------------------- CACTUS
// A saguaro: a tall ribbed column with two arms that turn up at the elbow, round-topped, rows of pale spines
// along every rib, white blooms on the crowns and a few stones at its foot. Built in 3D (columns with
// rounded tops), so the shadow is thrown from the same columns.
function cactusInk(dir) {
    const { INK, f, P, polyD, mix, lerp, clockwise, ellipseD, hatch, segsD } = ink;
    const c = { upm: 48, w: 256, h: 320, ax: 72, ay: 240 };
    const CLOSE = 2.5, cClose = closeOf(c, CLOSE);
    const r = rng(94207);
    const pal = {
        lit: "#a2b87c", mid: "#6f8d5a", shade: "#46613f", ridge: "#c3d29b",
        spine: "#ece1bc", petal: "#f4f0e1", petalShade: "#d6ceb5", eye: "#e0b33f", fruit: "#c25a68",
        stoneLit: "#c8bca4", stoneMid: "#a3967e", stoneShade: "#776b57"
    };
    const track = boundsOf();
    // Resample a 3D polyline every `step` m, so a column's rounded top has enough points.
    const resample = (pts, step) => {
        const out = [pts[0]];
        let carry = 0;
        for (let i = 0; i < pts.length - 1; i++) {
            const a = pts[i], b = pts[i + 1], L = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
            let s = step - carry;
            while (s < L) { out.push(a.map((v, j) => lerp(v, b[j], s / L))); s += step; }
            carry = L - (s - step);
        }
        out.push(pts[pts.length - 1]);
        return out;
    };
    // A column: radius r0 at its foot to r1 at its top, rounded off over its last radius.
    const column = (knots, r0, r1) => {
        const pts3 = resample(catmull3(knots, 8), 0.05), cum = [0];
        for (let i = 1; i < pts3.length; i++) cum.push(cum[i - 1] + Math.hypot(...[0, 1, 2].map(j => pts3[i][j] - pts3[i - 1][j])));
        const Lt = cum[cum.length - 1];
        const rad = cum.map(s => { const base = lerp(r0, r1, s / Lt), e = Lt - s; return e < base ? base * Math.sqrt(Math.max(0, 1 - ((base - e) / base) ** 2)) : base; });
        return { pts3, pts: pts3.map(p => P3(...p)), rad, w: (t) => 2 * rad[Math.round(t * (pts3.length - 1))] };
    };
    const armL = column([[0, 0, 1.5], [-0.55, 0, 1.42], [-0.85, 0, 1.62], [-0.95, 0, 2.3], [-0.95, 0, 3.1]], 0.22, 0.2);
    const armR = column([[0, 0, 2.15], [0.5, 0.05, 2.06], [0.78, 0.05, 2.32], [0.84, 0.05, 3.0], [0.82, 0.05, 3.62]], 0.21, 0.19);
    const trunk = column([[0, 0, -0.05], [0.04, 0, 1.5], [0, 0, 3.0], [-0.03, 0, 4.55]], 0.34, 0.3);
    const cols = woodRibbons([armL, armR, trunk]);
    cols.forEach(L => L.pts.forEach(track));
    // ribs: lines along each column at fixed fractions of its width; spines in rows along them
    const FR = [-0.4, -0.27, -0.13, 0, 0.13, 0.27, 0.4];
    const ribLines = (L, fracs) => fracs.map(fr => "M" + ink.alongLine(L.pts, L.ws, fr, 0, L.pts.length - 1, L.side).map(P).join("L")).join("");
    const ridges = (L, fracs, dfr) => fracs.filter(fr => fr < 0.2).map(fr => "M" + ink.alongLine(L.pts, L.ws, fr + dfr, 0, L.pts.length - 2, L.side).map(P).join("L")).join("");
    const areoles = (L, every, rr) => {
        const out = [];
        FR.forEach((fr, k) => { for (let i = (k % 2) + 1; i < L.pts.length - 1; i += every) if (L.ws[i] > 0.05) out.push(woodAt(L, i, fr + 0.015)); });
        return out;
    };
    const spineDot = (pts, R) => pts.map(p => ellipseD(p[0], p[1], R, R)).join("");
    const spineStar = (pts, rr) => pts.map(p => {
        let d = "";
        for (let k = 0; k < 4; k++) { const a = -Math.PI / 2 + (rr() - 0.5) * 2.6 + (k - 1.5) * 0.7, L = 0.035 + rr() * 0.03; d += `M${P(p)}L${P([p[0] + Math.cos(a) * L, p[1] + Math.sin(a) * L])}`; }
        return d;
    }).join("");
    const ar0 = cols.map(L => areoles(L, 4)), arC = cols.map(L => areoles(L, 2));
    const r3 = rng(94255);
    const starsC = arC.map(list => spineStar(list, r3));
    // shade hatching on each column's shaded side, below its rounded top
    const hatch0 = cols.map(L => segsD(hatch(rng(94300 + cols.indexOf(L)), { inside: [ink.band(L.pts, L.ws, 0.22, 0.5, L.side)], angle: -0.95, spacing: 0.07, drop: 0.25, minLen: 0.04 })));
    // ---- Blooms on the crowns: six-petal flowers and a red fruit or two.
    // (round the top of each crown's dome, like a ring of blooms seen from above and in front)
    const blooms = [];
    for (const [k, L] of cols.entries()) {
        const tp = L.pts[L.pts.length - 1], R = L.rad[Math.floor(L.rad.length * 0.8)], cx = [tp[0], tp[1] + R];
        const n = k === 2 ? 5 : 3;
        for (let i = 0; i < n; i++) {
            const a = lerp(-2.75, -0.4, i / (n - 1)) + (r() - 0.5) * 0.2;
            blooms.push({ p: [cx[0] + Math.cos(a) * R * 0.82, cx[1] + Math.sin(a) * R * 0.7], fruit: r() < 0.25 });
        }
    }
    blooms.forEach(b => track([b.p[0], b.p[1] - 0.1]));
    const bloomD = (() => { let d = ""; for (let i = 0; i < 6; i++) { const a = -Math.PI / 2 + i * TAU / 6; d += polyD([[0, 0], [Math.cos(a - 0.35) * 0.8, Math.sin(a - 0.35) * 0.8], [Math.cos(a) * 1.0, Math.sin(a) * 1.0], [Math.cos(a + 0.35) * 0.8, Math.sin(a + 0.35) * 0.8]]); } return d; })();
    // ---- Stones at the foot.
    const stones = [[-0.5, -0.35, 0.17], [0.42, -0.42, 0.13], [0.62, -0.18, 0.09], [-0.32, -0.55, 0.08]].map(([X, Y, R]) => {
        const p = P3(X, Y, 0), pts = Array.from({ length: 12 }, (_, i) => { const a = i / 12 * TAU, q = 0.85 + r() * 0.3; return [p[0] + Math.cos(a) * R * q, p[1] - R * 0.45 + Math.sin(a) * R * 0.6 * q]; });
        pts.forEach(track);
        const lit = pts.filter((_, i) => i >= 6 && i <= 10).concat([[p[0], p[1] - R * 0.45]]);
        return { d: polyD(pts), lit: polyD(lit) };
    });

    const lw = [0.035, 0.085, 0.18], sh = [[0.05, 0.06], [0.1, 0.12], [0.18, 0.2]];
    function lod(level, close = false) {
        const defs = `<path id="cf" d="${bloomD}"/>`;
        let s = "";
        s += woodPaint(cols, level, {
            pal: { lit: pal.lit, mid: pal.mid, shade: pal.shade }, lw, sh,
            extra: (L, lv) => {
                const k = cols.indexOf(L);
                if (lv === 2) return "";
                let e = `<path d="${ribLines(L, lv === 1 ? [-0.27, 0, 0.27] : FR)}" fill="none" stroke="${INK}" stroke-width="${lv === 1 ? ".03" : close ? ".012" : ".016"}" opacity="${lv === 1 ? 0.45 : 0.55}"/>`;
                if (lv === 0) {
                    e += `<path d="${hatch0[k]}" fill="none" stroke="${INK}" stroke-width="${close ? ".012" : ".016"}" opacity=".5"/>`;
                    e += `<path d="${ridges(L, FR, -0.05)}" fill="none" stroke="${pal.ridge}" stroke-width="${close ? ".014" : ".02"}" opacity=".7"/>`;
                    e += close ? `<path d="${starsC[k]}" fill="none" stroke="${pal.spine}" stroke-width=".006"/><path d="${spineDot(arC[k], 0.011)}" fill="${INK}" opacity=".7"/>`
                        : `<path d="${spineDot(ar0[k], 0.012)}" fill="${pal.spine}" opacity=".8"/>`;
                }
                return e;
            }
        });
        // stones
        s += `<g stroke="${INK}" stroke-width="${f(lw[level])}">${stones.map(st => `<path d="${st.d}" fill="${pal.stoneMid}"/>`).join("")}</g>`;
        if (level < 2) s += `<path d="${stones.map(st => st.lit).join("")}" fill="${pal.stoneLit}"/>`;
        // blooms
        if (level < 2) {
            const sc = level ? 0.11 : 0.085;
            s += `<g fill="${pal.petal}" stroke="${INK}" stroke-width="${f(0.01 / sc)}">${blooms.filter(b => !b.fruit).map(b => `<use href="#cf" transform="translate(${P(b.p)})scale(${f(sc)})"/>`).join("")}</g>`;
            s += `<path d="${blooms.filter(b => !b.fruit).map(b => ellipseD(b.p[0], b.p[1], 0.025, 0.025)).join("")}" fill="${pal.eye}"/>`;
            s += `<path d="${blooms.filter(b => b.fruit).map(b => ellipseD(b.p[0], b.p[1], 0.05, 0.065)).join("")}" fill="${pal.fruit}" stroke="${INK}" stroke-width=".012"/>`;
        }
        return doc(close ? cClose : c, s, defs);
    }
    function shadow() {
        let d = "";
        for (const L of cols) {
            const pts = L.pts3.map(q => SUN3(...q));
            pts.forEach(q => track([q[0] + 0.3, q[1] + 0.3]));
            d += polyD(clockwise(ink.band(pts, L.rad.map(x => x * 2 * 0.95), -0.5, 0.5, [0, 1])));
        }
        return doc(c, softShadow(d, 0.42, [0.24, 0.17, 0.11, 0.06], 0.08) + contactShadow(0.5, 0.2, 0.05, 0.02), AG_DEFS);
    }
    const files = { "close.svg": lod(0, true), "lod0.svg": lod(0), "lod1.svg": lod(1), "lod2.svg": lod(2), "shadow.svg": shadow() };
    canvasCheck("cactus", c, track.b);
    writeTree(dir, c, CLOSE, files, {
        displayName: "Cactus",
        description: "Saguaro cactus in ink and wash: 4.6 m, a ribbed column with two arms turning up at the elbow, rows of pale spines along the ribs, white blooms on the crowns and stones at its foot.",
        size: { width: 2.3, depth: 0.8, height: 4.6 }
    }, [240, 80, 24]);
}

// ---------------------------------------------------------------- GIANT MUSHROOM (tree type)
// A toadstool the size of a tree, 7 m: a pale fibrous stem on a swollen bulb, a hanging skirt (ring) part way
// up, and a broad red dome of a cap scattered with raised white warts, its curled rim showing a dark line of
// gills. Built in 3D: the cap is lit per facet by the shared sun, so its lit, mid and shade washes, the warts'
// foreshortening and the cast shadow all come from one shape. Baby toadstools, grass and moss at its foot.
function giantMushroomInk(dir) {
    const { INK, f, P, polyD, mix, lerp, clamp, clockwise, ellipseD, hatch, segsD, taperStroke, ringNoise } = ink;
    const c = { upm: 48, w: 528, h: 528, ax: 184, ay: 368 };
    const CLOSE = 2.5, cClose = closeOf(c, CLOSE);
    const r = rng(95101);
    const pal = {
        lit: "#cf7655", mid: "#a8473a", shade: "#73302a", deep: "#4a1d1b", glint: "#f0b58f",
        spot: "#f2eadb", spotShade: "#cbbd9e", gill: "#dccaa6",
        stemLit: "#f1e9d5", stemMid: "#d8caa9", stemShade: "#a69675", ring: "#ebe0c6", ringShade: "#b9a883",
        moss: "#6f8240", mossLit: "#98aa58", grass: "#7f9046", grassLit: "#a7b263"
    };
    const track = boundsOf();
    // ---- Stem: a column of screen half-widths along a gently curved axis, rounded at the foot.
    const axis = catmull3([[0, 0, 0], [0.12, 0, 1.5], [-0.05, 0, 3.1], [0.15, 0, 4.9]], 8);
    const hw = (t) => 0.55 + (1 - t) * 0.12 + 0.62 * (1 - t) ** 5; // half width (m): a bulb at the foot
    const stemAt = (t, fr) => { const i = t * (axis.length - 1), k = Math.min(axis.length - 2, Math.floor(i)), u = i - k, a = axis[k], b = axis[k + 1]; const X = lerp(a[0], b[0], u), Z = lerp(a[2], b[2], u); return [X + fr * 2 * hw(t), -Z]; };
    const N = 40, ts = Array.from({ length: N + 1 }, (_, i) => i / N);
    const footArc = Array.from({ length: 17 }, (_, i) => { const a = Math.PI * (1 - i / 16), R = hw(0); return [Math.cos(a) * R, Math.sin(a) * R * 0.5]; });
    const stemPoly = [...ts.map(t => stemAt(t, -0.5)), ...ts.slice().reverse().map(t => stemAt(t, 0.5)), ...footArc.slice().reverse()];
    stemPoly.forEach(track);
    const stemBand = (f0, f1) => [...ts.map(t => stemAt(t, f0)), ...ts.slice().reverse().map(t => stemAt(t, f1)), [stemAt(0, f1)[0], 0.8], [stemAt(0, f0)[0], 0.8]];
    const fibrils = (rr, n, w) => {
        let d = "";
        for (let k = 0; k < n; k++) {
            const fr = -0.45 + rr() * 0.9, t0 = rr() * 0.75, t1 = Math.min(0.98, t0 + 0.1 + rr() * 0.25), pts = [];
            for (let j = 0; j <= 6; j++) pts.push(stemAt(lerp(t0, t1, j / 6), fr + Math.sin(j + k) * 0.01));
            d += taperStroke(pts, w * (fr > 0.1 ? 1.3 : 0.8));
        }
        return d;
    };
    const fib0 = fibrils(r, 26, 0.03);
    // ---- The ring: a skirt hanging from the stem, its lower edge in soft folds.
    const ringZ = 3.6, tR = ringZ / 4.9;
    const skirtTop = Array.from({ length: 25 }, (_, i) => { const a = Math.PI + i / 24 * Math.PI, R = hw(tR) + 0.03; return P3(axis[0][0] + 0.02 + Math.cos(a) * R, Math.sin(a) * R, ringZ + 0.12); });
    const skirtBot = Array.from({ length: 49 }, (_, i) => { const a = Math.PI + i / 48 * Math.PI, R = hw(tR) + 0.32 + 0.05 * Math.sin(a * 11); return P3(Math.cos(a) * R + 0.03, Math.sin(a) * R, ringZ - 0.5 + 0.07 * Math.cos(a * 11)); });
    const skirt = [...skirtTop, ...skirtBot.slice().reverse()];
    skirt.forEach(track);
    const skirtShade = [...skirtTop.slice(15), ...skirtBot.slice(30).reverse()];
    const pleats = (rr, n) => { let d = ""; for (let k = 0; k < n; k++) { const u = (k + 0.5 + (rr() - 0.5) * 0.4) / n, a = skirtTop[Math.round(u * 24)], b = skirtBot[Math.round(u * 48)]; d += taperStroke([a, [lerp(a[0], b[0], 0.5) + 0.02, lerp(a[1], b[1], 0.5)], b], 0.025); } return d; };
    const pleat0 = pleats(r, 9);

    // ---- Cap: a dome over a rim at Z0, the rim curling down. Surface S(rho, theta).
    const CX = 0.15, Z0 = 4.75, RC = 3.05, HC = 2.05;
    const capNoise = ringNoise(r, 4);
    const S = (rho, th) => { const R = RC * (1 + 0.025 * capNoise(th)), x = clamp(rho / RC, 0, 1); return [CX + Math.cos(th) * rho * R / RC, Math.sin(th) * rho * R / RC, Z0 + HC * (1 - x * x) ** 0.62]; };
    const normalAt = (rho, th) => {
        const e = 0.01, p = S(rho, th), a = S(Math.min(RC, rho + e), th), b = S(rho, th + e);
        const da = v3.add(a, v3.mul(p, -1)), db = v3.add(b, v3.mul(p, -1));
        let n = v3.norm(v3.cross(da, db));
        if (n[2] < 0) n = v3.mul(n, -1);
        return n;
    };
    const samples = [];
    for (let i = 0; i <= 16; i++) for (let j = 0; j < 72; j++) {
        const rho = RC * Math.min(0.999, Math.sqrt(i / 16) + 0.0001), th = j / 72 * TAU, n = normalAt(Math.max(0.02, rho), th), p = S(rho, th);
        samples.push({ q: P3(...p), l: v3.dot(n, SUN_DIR), cam: v3.dot(n, CAM_DIR), p });
    }
    const capHull = hull2(samples.map(s => s.q));
    capHull.forEach(track);
    // Washes as an illustrator lays them on a dome: copies of the cap's outline slid toward the light, so the
    // shade is a crescent along the lower-right rim and the lit patch a cap-shaped blob up on the left.
    // (The sun's iso-lines on this dome project almost straight, which read as a hard diagonal.)
    const C0 = [capHull.reduce((a, p) => a + p[0], 0) / capHull.length, capHull.reduce((a, p) => a + p[1], 0) / capHull.length];
    const slide = (k, ky, dx, dy) => capHull.map(p => [C0[0] + (p[0] - C0[0]) * k + dx, C0[1] + (p[1] - C0[1]) * ky + dy]);
    const midHull = slide(0.95, 0.93, -0.32, -0.3), darkHull = slide(0.99, 0.985, -0.12, -0.1), litHull = slide(0.5, 0.42, -1.0, -0.95);
    // the curled rim seen from in front: a dark band of gills under the front edge
    const rimFront = Array.from({ length: 41 }, (_, i) => P3(...S(RC * 0.999, Math.PI + i / 40 * Math.PI)));
    const rimUnder = Array.from({ length: 41 }, (_, i) => { const th = Math.PI + i / 40 * Math.PI, p = S(RC * 0.93, th); return P3(p[0], p[1], Z0 - 0.2 - 0.05 * Math.sin(Math.PI * i / 40)); });
    const lip = [...rimFront, ...rimUnder.slice().reverse()];
    lip.forEach(track);
    const gills = (rr, n) => { let d = ""; for (let k = 0; k < n; k++) { const i = Math.floor(1 + rr() * 38), a = rimFront[i], b = rimUnder[i]; d += `M${P([lerp(a[0], b[0], 0.15), lerp(a[1], b[1], 0.15)])}L${P([lerp(a[0], b[0], 0.9), lerp(a[1], b[1], 0.9)])}`; } return d; };
    // warts: raised white flecks on the cap, each shaped in the surface's own tangent plane
    const warts = [];
    for (let tries = 0; tries < 400 && warts.length < 30; tries++) {
        const rho = RC * Math.sqrt(0.02 + r() * 0.93), th = r() * TAU, p = S(rho, th), n = normalAt(Math.max(0.05, rho), th);
        if (v3.dot(n, CAM_DIR) < 0.2 || warts.some(w => Math.hypot(w.p[0] - p[0], w.p[1] - p[1], w.p[2] - p[2]) < 0.62)) continue;
        const R = lerp(0.36, 0.17, rho / RC) * (0.75 + r() * 0.4);
        const t1 = v3.norm(v3.cross(n, [0, 0, 1].map((v, i) => v + (i === 0 ? 0.01 : 0)))), t2 = v3.cross(n, t1), wob = ringNoise(r, 3);
        const ring = (k, dl = 0) => Array.from({ length: 18 }, (_, i) => { const a = i / 18 * TAU, q = R * k * (1 + 0.18 * wob(a)); return P3(...v3.add(p, v3.mul(t1, Math.cos(a) * q), v3.mul(t2, Math.sin(a) * q), v3.mul(n, 0.04 + dl))); });
        const out = ring(1), top = ring(0.72, 0.03).map(q => [q[0] + ink.LIGHT[0] * R * 0.12, q[1] + ink.LIGHT[1] * R * 0.12]);
        warts.push({ p, R, lit: ink.inPoly(P3(...p), midHull), d: polyD(out), top: polyD(top), q: P3(...p) });
    }
    // radial streaks in the cap's skin (close-up)
    const streaks = (rr, n) => { let d = ""; for (let k = 0; k < n; k++) { const th = rr() * TAU, r0 = RC * (0.3 + rr() * 0.3), r1 = Math.min(RC * 0.97, r0 + RC * (0.2 + rr() * 0.3)); if (v3.dot(normalAt(r1, th), CAM_DIR) < 0.1) continue; d += taperStroke(Array.from({ length: 6 }, (_, j) => P3(...S(lerp(r0, r1, j / 5), th + Math.sin(j + k) * 0.01))), 0.03); } return d; };
    const cap0 = { hatch: segsD(hatch(r, { inside: [capHull], outside: [midHull], angle: -0.95, spacing: 0.17, drop: 0.2, minLen: 0.1 })), cross: segsD(hatch(r, { inside: [capHull], outside: [darkHull], angle: 0.42, spacing: 0.19, drop: 0.3, minLen: 0.1 })) };
    // under-cap shade on the stem
    const underCap = ellipseD(CX + 0.25, -4.85, 1.5, 1.05);
    const underHatch = segsD(hatch(r, { inside: [stemPoly], outside: [], angle: -0.95, spacing: 0.15, drop: 0.2, minLen: 0.1 }).filter(([a, b]) => Math.min(a[1], b[1]) < -3.95));
    // ---- Foot: baby toadstools, grass tufts, moss on the bulb.
    const babies = [[-1.45, -0.75, 0.24, 0.4], [-1.0, -1.2, 0.16, 0.28], [1.5, -0.7, 0.2, 0.33], [-1.75, -0.35, 0.12, 0.2]].map(([X, Y, R, h]) => {
        const b = P3(X, Y, 0), t = [b[0] + (r() - 0.5) * 0.04, b[1] - h];
        const stem = [[b[0] - R * 0.3, b[1]], [t[0] - R * 0.22, t[1]], [t[0] + R * 0.22, t[1]], [b[0] + R * 0.3, b[1]]];
        const cap = []; for (let i = 0; i <= 12; i++) { const a = Math.PI + i / 12 * Math.PI; cap.push([t[0] + Math.cos(a) * R, t[1] + Math.sin(a) * R * 0.75]); }
        cap.push([t[0] + R * 0.9, t[1] + R * 0.12], [t[0] - R * 0.9, t[1] + R * 0.12]);
        cap.forEach(track);
        const dots = [[-0.4, -0.35, 0.13], [0.15, -0.5, 0.11], [0.45, -0.2, 0.09], [-0.1, -0.15, 0.08]].map(([dx, dy, k]) => ellipseD(t[0] + dx * R, t[1] + dy * R, k * R, k * R * 0.75)).join("");
        return { stem: polyD(stem), cap: polyD(cap), lit: ellipseD(t[0] - R * 0.35, t[1] - R * 0.4, R * 0.35, R * 0.2), dots };
    });
    const tufts = (rr, list) => list.map(([X, Y, n]) => { const b = P3(X, Y, 0); let d = ""; for (let k = 0; k < n; k++) { const a = -Math.PI / 2 + (k - (n - 1) / 2) * 0.32 + (rr() - 0.5) * 0.2, L = 0.25 + rr() * 0.2; d += taperStroke([b, [b[0] + Math.cos(a) * L * 0.5, b[1] + Math.sin(a) * L * 0.55], [b[0] + Math.cos(a) * L + Math.cos(a) * 0.05, b[1] + Math.sin(a) * L]], 0.045, (t) => 1 - t); } return d; }).join("");
    const grass0 = tufts(r, [[-1.2, -1.1, 5], [0.95, -1.15, 4], [1.85, -0.3, 4], [-0.35, -1.35, 3]]);
    const moss = [[-0.85, -0.3, 0.32], [0.95, -0.15, 0.22], [-0.2, -0.55, 0.18]].map(([x, y, R]) => ink.ringD(ink.scallopRing(r, { cx: x, cy: y, R, sy: 0.45, size: 0.09, height: 0.35, irregular: 0.2 }))).join("");
    // close-up (own stream)
    const r3 = rng(95177);
    const fibC = fib0 + fibrils(r3, 40, 0.018), gillC = gills(r3, 70), streakC = streaks(r3, 140);
    const capC = { hatch: segsD(hatch(r3, { inside: [capHull], outside: [midHull], angle: -0.95, spacing: 0.09, drop: 0.25, minLen: 0.06 })), cross: cap0.cross };

    const lw = [0.05, 0.12, 0.27], sh = [[0.06, 0.08], [0.13, 0.16], [0.24, 0.3]];
    function lod(level, close = false) {
        const L = lw[level], Sh = sh[level], tr = `translate(${f(Sh[0])} ${f(Sh[1])})`;
        const defs = `<path id="ms" d="${polyD(stemPoly)}"/><clipPath id="msc"><use href="#ms"/></clipPath><path id="mc" d="${polyD(capHull)}"/><clipPath id="mcc"><use href="#mc"/></clipPath>`;
        let s = "";
        // stem
        s += `<use href="#ms" fill="none" stroke="${INK}" stroke-width="${f(L * 2)}"/><use href="#ms" transform="${tr}" fill="${INK}"/><use href="#ms" fill="${pal.stemMid}"/>`;
        s += `<g clip-path="url(#msc)"><path d="${polyD(stemBand(0.18, 0.5))}" fill="${pal.stemShade}"/>`;
        if (level < 2) s += `<path d="${polyD(stemBand(-0.47, -0.2))}" fill="${pal.stemLit}"/>`;
        if (level === 0) s += `<path d="${close ? fibC : fib0}" fill="${INK}" opacity=".3"/>`;
        s += `<path d="${underCap}" fill="${pal.deep}" opacity="${level < 2 ? 0.45 : 0.35}"/>`;
        if (level === 0) s += `<path d="${underHatch}" stroke="${INK}" stroke-width="${close ? ".018" : ".026"}" opacity=".5"/>`;
        s += `</g>`;
        if (level < 2) s += `<path d="${moss}" fill="${pal.moss}" stroke="${INK}" stroke-width="${f(L * 0.6)}"/>`;
        // ring (skirt)
        s += `<path d="${polyD(skirt)}" fill="${pal.ring}" stroke="${INK}" stroke-width="${f(L * 1.3)}"/>`;
        if (level < 2) s += `<path d="${polyD(skirtShade)}" fill="${pal.ringShade}"/>`;
        if (level === 0) s += `<path d="${pleat0}" fill="${INK}" opacity=".5"/>`;
        // the gill line under the front rim, then the cap over it
        s += `<path d="${polyD(lip)}" fill="${pal.deep}" stroke="${INK}" stroke-width="${f(L * 1.2)}"/>`;
        if (close) s += `<path d="${gillC}" stroke="${pal.gill}" stroke-width=".018" opacity=".7"/>`;
        else if (level === 0) s += `<path d="${gills(rng(95150), 26)}" stroke="${pal.gill}" stroke-width=".03" opacity=".55"/>`;
        s += `<use href="#mc" fill="none" stroke="${INK}" stroke-width="${f(L * 2)}"/><use href="#mc" transform="${tr}" fill="${INK}"/><use href="#mc" fill="${pal.shade}"/>`;
        s += `<g clip-path="url(#mcc)"><path d="${polyD(midHull)}" fill="${pal.mid}"/>`;
        if (level < 2) s += `<path d="${polyD(litHull)}" fill="${pal.lit}"/>`;
        if (close) s += `<path d="${streakC}" fill="${pal.deep}" opacity=".18"/>`;
        if (level === 0) s += `<path d="${(close ? capC : cap0).hatch}" stroke="${INK}" stroke-width="${close ? ".02" : ".03"}" opacity=".6"/><path d="${cap0.cross}" stroke="${INK}" stroke-width="${close ? ".018" : ".026"}" opacity=".45"/>`;
        // warts
        const ws = level === 2 ? warts.filter(w => w.R > 0.24) : warts;
        s += `<g fill="${INK}">${ws.map(w => `<path transform="translate(${f(Sh[0] * 0.5)} ${f(Sh[1] * 0.5)})" d="${w.d}"/>`).join("")}</g>`;
        s += `<path d="${ws.map(w => w.d).join("")}" fill="${pal.spotShade}" stroke="${INK}" stroke-width="${f(L * 0.45)}"/>`;
        if (level < 2) s += `<path d="${ws.filter(w => w.lit).map(w => w.top).join("")}" fill="${pal.spot}"/><path d="${ws.filter(w => !w.lit).map(w => w.top).join("")}" fill="${mix(pal.spotShade, pal.spot, 0.45)}"/>`;
        s += `</g>`;
        // foot: grass and baby toadstools
        if (level < 2) s += `<path d="${grass0}" fill="${pal.grass}" stroke="${INK}" stroke-width="${f(L * 0.35)}"/>`;
        for (const b of babies) {
            s += `<path d="${b.stem}" fill="${pal.stemMid}" stroke="${INK}" stroke-width="${f(L * 0.6)}"/><path d="${b.cap}" fill="${pal.mid}" stroke="${INK}" stroke-width="${f(L * 0.6)}"/>`;
            if (level < 2) s += `<path d="${b.lit}" fill="${pal.lit}"/><path d="${b.dots}" fill="${pal.spot}"/>`;
        }
        return doc(close ? cClose : c, s, defs);
    }
    function shadow() {
        const capPts = hull2(samples.map(sm => SUN3(...sm.p)));
        capPts.forEach(q => track([q[0] + 0.4, q[1] + 0.4]));
        const stemSh = [...ts.map(t => { const a = stemAt(t, -0.4); return SUN3(a[0], 0, t * 4.9); }), ...ts.slice().reverse().map(t => { const a = stemAt(t, 0.4); return SUN3(a[0], 0, t * 4.9); })];
        return doc(c, softShadow(polyD(clockwise(capPts)) + polyD(clockwise(stemSh)), 0.42, [0.6, 0.45, 0.32, 0.2, 0.1], 0.07) + contactShadow(1.5, 0.6, 0.1, 0.05), AG_DEFS);
    }
    const files = { "close.svg": lod(0, true), "lod0.svg": lod(0), "lod1.svg": lod(1), "lod2.svg": lod(2), "shadow.svg": shadow() };
    canvasCheck("giant-mushroom", c, track.b);
    writeTree(dir, c, CLOSE, files, {
        displayName: "Giant Mushroom",
        description: "Giant toadstool in ink and wash: 7 m, a pale fibrous stem on a swollen bulb with a hanging skirt, a broad red dome of a cap scattered with raised white warts, a dark line of gills under its curled rim, baby toadstools and grass at its foot.",
        size: { width: 6.2, depth: 6.2, height: 7.0 }
    });
}

// ---------------------------------------------------------------- ENCHANTED TREE
// A glowing tree from a fairy wood: a pale, silvery trunk that twists up into a broad crown of deep teal and
// blue leaves; luminous veins run up its bark, lantern-like fruit hang glowing from the crown, motes of light
// drift round it, small glowing mushrooms grow among its roots and a faint pool of light lies on the ground.
// The glow is built from flat layers of pale colour at low opacity (no filters or gradients). Roots and limbs
// as the gnarled tree's: ribbons in 3D, the front roots sharing the trunk's ink.
function enchantedInk(dir) {
    const { INK, f, P, polyD, mix, lerp, clamp, clockwise, ellipseD, taperStroke } = ink;
    const c = { upm: 48, w: 848, h: 848, ax: 336, ay: 648 };
    const CLOSE = 2.5, cClose = closeOf(c, CLOSE);
    const r = rng(96113);
    const pal = {
        deep: "#152030", shade: "#27455e", mid: "#387780", lit: "#68b2a2", glint: "#c8f6e4", castWash: "#0c1220",
        barkLit: "#d9d4e2", barkMid: "#a59eb8", barkShade: "#675f7e",
        orb: "#fffbe2", orbRim: "#f2d878", orbHalo: "#ffdf7e",
        vein: "#c4fff0", veinHalo: "#7fe6d2", mote: "#ebfff8", moteHalo: "#bff7e8",
        shroom: "#7fd3ec", shroomLit: "#d2f6fc", shroomStem: "#d9eef0", pool: "#a8f0de",
        bloom: "#eefff8", bloomEye: "#7fe6d2", bloomHalo: "#9ff5e0", spark: "#f6fffb", vine: "#24525a"
    };
    const track = boundsOf();
    const proj = (p) => track(P3(p[0], p[1], p[2]));
    const bumps = (t, ph) => 1 + 0.06 * Math.sin(t * 17 + ph) + 0.04 * Math.sin(t * 31 + ph * 2);
    // ---- Wood in 3D: a trunk that sways left and right as it rises and runs on up into the crown as a
    // tapering leader. The limbs leave it one at a time at different heights, each starting on its centerline
    // and rising alongside it before it curves out, so the trunk thins gradually instead of splitting at a point.
    const trunk = { pts3: catmull3([[0, 0, -0.1], [0.35, 0, 1.3], [-0.15, 0.1, 2.8], [0.3, 0, 4.2], [0.12, 0.15, 5.6], [-0.05, 0.35, 7.0], [0.05, 0.5, 8.7]], 5), w: (t) => lerp(1.25, 0.16, t ** 0.85) * bumps(t, 0.4) + 0.75 * (1 - t) ** 10, trunk: true };
    const T = (z) => trunk.pts3.reduce((b, p) => Math.abs(p[2] - z) < Math.abs(b[2] - z) ? p : b);
    const limbSpec = [
        { pts: [T(5.3), [-0.55, 0.1, 6.15], [-1.8, 0.0, 6.75], [-3.0, -0.2, 7.1], [-4.3, 0.1, 7.6]], w: [0.34, 0.11] },
        { pts: [T(5.7), [0.75, 0.2, 6.4], [1.9, 0.1, 6.85], [3.1, -0.2, 7.1], [4.4, 0.2, 7.45]], w: [0.32, 0.11] },
        { pts: [T(6.3), [-0.45, 0.6, 7.2], [-1.5, 0.9, 8.4]], w: [0.24, 0.09] },
        { pts: [T(6.8), [0.55, 0.6, 7.7], [1.6, 0.8, 8.6]], w: [0.22, 0.09] },
        { pts: [T(6.0), [0.25, -0.3, 6.8], [0.2, -1.0, 7.5]], w: [0.2, 0.08] }
    ];
    const limbs = limbSpec.map((s, k) => ({ pts3: catmull3(s.pts, 6), w: (t) => lerp(s.w[0], s.w[1], t ** 0.7) * bumps(t, k * 1.3) }));
    const roots = [[205, 1.9, 0.62, 1.1], [284, 1.0, 0.52, 0.45], [318, 1.7, 0.56, 1.0], [352, 1.35, 0.46, 0.85], [160, 1.7, 0.5, 0.95], [30, 1.25, 0.4, 0.75], [125, 1.4, 0.42, 0.85]]
        .map(([az, L0, wmax, z0], k) => {
            const rr = rng(9600 + k), a = az * Math.PI / 180, L = L0 * (0.9 + rr() * 0.2), sw = (rr() - 0.5) * 0.45, hump = 0.06 + rr() * 0.1;
            const at = (d, z) => [Math.cos(a + sw * d / L) * d, Math.sin(a + sw * d / L) * d, z];
            const pts3 = catmull3([at(0.3, z0), at(0.6, z0 * 0.45), at(L * 0.5, 0.15 + hump * 0.5), at(L * 0.78, 0.05 + hump), at(L, -0.1)], 6);
            const w = (t) => wmax * (t < 0.22 ? lerp(0.06, 1, (t / 0.22) ** 0.6) : lerp(1, 0.2, ((t - 0.22) / 0.78) ** 0.85)) * bumps(t, k);
            return { pts3, w, front: Math.sin(a) < 0.35, az };
        });
    const rootsBack = roots.filter(q => !q.front), rootsFront = roots.filter(q => q.front).sort((p, q) => q.pts3[2][1] - p.pts3[2][1]);
    const ribbons = [trunk, ...limbs, ...roots];
    for (const s of ribbons) s.pts = s.pts3.map(proj);
    woodRibbons(ribbons);
    const foot = { d: ellipseD(trunk.pts[0][0], 0.02, trunk.ws[0] * 0.5, 0.32) };
    foot.shade = polyD([[trunk.pts[0][0] + trunk.ws[0] * 0.1, -0.5], [trunk.pts[0][0] + 1.2, -0.5], [trunk.pts[0][0] + 1.2, 0.5], [trunk.pts[0][0] + trunk.ws[0] * 0.1, 0.5]]);
    // Spiral strokes up the trunk: bark furrows (ink) and glowing veins.
    function spiral(rr, L, n, { width = 0.06, drift = 0.04, len = [3, 6] } = {}) {
        const out = [];
        for (let k = 0; k < n; k++) {
            let i = Math.floor(rr() * (L.pts.length - 4)), fr = -0.45 + rr() * 0.9;
            const i1 = Math.min(L.pts.length - 1, i + len[0] + Math.floor(rr() * (len[1] - len[0]))), pts = [];
            for (; i <= i1 && Math.abs(fr) < 0.47; i++, fr += drift) pts.push(woodAt(L, i, fr + Math.sin(i * 1.3 + k) * 0.03));
            if (pts.length >= 3) out.push(pts);
        }
        return out;
    }
    const furrow0 = spiral(r, trunk, 46, { width: 0.07 }).map(p => taperStroke(p, 0.07)).join("") + limbs.slice(0, 5).map(L => spiral(r, L, 5, { drift: 0.05 }).map(p => taperStroke(p, 0.045)).join("")).join("");
    const veinLines = [...spiral(rng(9611), trunk, 7, { drift: 0.06, len: [8, 14] }), ...rootsFront.slice(0, 3).map(q => q.pts.slice(1, -2).map((_, i) => woodAt(q, i + 1, -0.05)))]
        .map(p => "M" + p.map(P).join("L")).join("");

    // ---- Crown: deep teal leaf masses, the top ones behind the limbs.
    const spec = [
        [-2.6, -9.6, 1.6, { back: true }], [0.1, -10.5, 1.8, { back: true }], [2.7, -9.5, 1.6, { back: true }], [-1.4, -10.95, 1.2, { back: true }], [1.5, -10.9, 1.2, { back: true }],
        [-4.5, -7.7, 1.5], [4.6, -7.6, 1.5], [-1.3, -8.3, 1.6], [1.4, -8.2, 1.6], [-3.4, -6.5, 1.15], [3.5, -6.4, 1.15], [0.1, -7.1, 1.25], [-3.8, -8.9, 1.2], [3.9, -8.8, 1.2],
        // two low masses either side of the trunk, so the limbs leave it inside the leaves
        [-1.35, -6.55, 0.95, { light: 0.18 }], [1.45, -6.45, 0.9, { light: 0.18 }]
    ];
    const masses = foliageKit(r, spec, { prefix: "e", crownC: [0, -8.4], crownR: [5.6, 2.8], subR: [0.42, 0.6], order: (a, b) => (b.back ? 1 : 0) - (a.back ? 1 : 0) || b.depth - a.depth });
    for (const m of masses) for (const p of m.poly) track(p);
    const back = masses.filter(m => m.back), front = masses.filter(m => !m.back);

    // ---- Light: hanging lantern fruit, drifting motes, glowing mushrooms, a pool on the ground.
    const rl = rng(96151);
    const orbs = [];
    for (const m of front.filter(m => m.y > -9)) {
        for (let q = 0; q < (m.R > 1.1 ? 2 : 1); q++) {
            const top = [m.x + (rl() - 0.5) * m.R * 1.1, m.y + m.R * 0.62], L = 0.35 + rl() * 0.7;
            orbs.push({ top, x: top[0] + (rl() - 0.5) * 0.08, y: top[1] + L, R: 0.13 + rl() * 0.07 });
        }
    }
    orbs.forEach(o => track([o.x, o.y + o.R]));
    const motes = Array.from({ length: 36 }, () => ({ x: (rl() - 0.5) * 10.5, y: -0.6 - rl() * 9.5, R: 0.045 + rl() * 0.04 })).filter(m => Math.abs(m.x) > 1.0 || m.y > -5.5);

    // ---- Magic in the crown's upper half (own stream, so nothing above moves).
    const rm = rng(96203);
    // Paint order of the masses is their order in `masses`; a mark on one must not sit under a later one.
    const covered = (p, k) => masses.slice(k + 1).some(q => ink.inPoly(p, q.poly));
    // Star-blossoms: clusters of small glowing five-point flowers on the leaves' lit and mid clusters, thick
    // over the top of the crown and thinning toward its underside.
    const blossomClusters = [], blossoms = [];
    masses.forEach((m, k) => {
        const subs = m.subs.filter(sb => sb.tone !== "shade");
        const n = Math.round(clamp((-m.y - 7.2) / 3, 0.15, 1) * m.R * 4.5);
        for (let q = 0; q < n && subs.length; q++) {
            const sb = subs[Math.floor(rm() * subs.length)], cx = sb.ring.cx, cy = sb.ring.cy;
            if (covered([cx, cy], k) || blossomClusters.some(b => Math.hypot(b.x - cx, b.y - cy) < 0.55)) continue;
            blossomClusters.push({ x: cx, y: cy, R: 0.32 });
            const nf = 3 + Math.floor(rm() * 3);
            for (let i = 0; i < nf; i++) {
                const a = rm() * TAU, d = i === 0 ? 0 : 0.1 + rm() * 0.16, p = [cx + Math.cos(a) * d, cy + Math.sin(a) * d * 0.8];
                if (!covered(p, k)) blossoms.push({ x: p[0], y: p[1], R: 0.11 + rm() * 0.06, rot: Math.round(rm() * 72) });
            }
        }
    });
    blossoms.sort((a, b) => a.y - b.y);
    const starD = (() => { const pts = []; for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + i * Math.PI / 5, R = i % 2 ? 0.42 : 1; pts.push([Math.cos(a) * R, Math.sin(a) * R]); } return polyD(pts); })();
    // Glowing fruit nestled in the top leaves (no thread: they sit in the crown).
    const topOrbs = [];
    masses.forEach((m, k) => {
        if (m.y > -8.6) return;
        for (const sb of m.subs.filter(sb => sb.tone === "lit" || sb.tone === "mid")) {
            if (topOrbs.length >= 9 || rm() > 0.07) continue;
            const p = [sb.ring.cx + (rm() - 0.5) * 0.2, sb.ring.cy + 0.1];
            if (covered(p, k) || topOrbs.some(o => Math.hypot(o.x - p[0], o.y - p[1]) < 1.2)) continue;
            topOrbs.push({ x: p[0], y: p[1], R: 0.11 + rm() * 0.04 });
        }
    });
    // Sparkles: four-pointed twinkles over the crown's top edge, and motes drifting above it.
    const crownTop = masses.filter(m => m.y < -8);
    const sparkles = Array.from({ length: 24 }, () => {
        const m = crownTop[Math.floor(rm() * crownTop.length)], a = -Math.PI + rm() * Math.PI;
        const d = m.R * (0.85 + rm() * 0.55);
        return { x: m.x + Math.cos(a) * d, y: m.y + Math.sin(a) * d * 0.92 - rm() * 0.4, R: 0.2 + rm() * 0.28 };
    });
    sparkles.forEach(sp => track([sp.x, sp.y - sp.R]));
    const sparkD = (list) => list.map(sp => { const pts = []; for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4, R = i % 2 ? sp.R * 0.17 : sp.R * (i % 4 ? 0.7 : 1); pts.push([sp.x + Math.cos(a - Math.PI / 2) * R, sp.y + Math.sin(a - Math.PI / 2) * R]); } return polyD(pts); }).join("");
    motes.push(...Array.from({ length: 22 }, () => ({ x: (rm() - 0.5) * 11, y: -8.2 - rm() * 4.8, R: 0.04 + rm() * 0.04 })));
    motes.forEach(m => track([m.x, m.y - 0.2]));
    // Glowing vines hanging from the crown's underside round the trunk, beaded with light: they veil the place
    // where the limbs leave the trunk.
    const vines = [-2.3, -1.6, -0.9, -0.35, 0.55, 1.1, 1.8, 2.5].map((x0, k) => {
        const m = masses.filter(q => !q.back && Math.abs(q.x - x0) < q.R).sort((a, b) => (b.y + b.R) - (a.y + a.R))[0];
        if (!m) return null;
        const y0 = m.y + Math.sqrt(Math.max(0, m.R * m.R - (x0 - m.x) ** 2)) * 0.8, L = 0.9 + rm() * 1.1, ph = rm() * 6;
        const pts = Array.from({ length: 9 }, (_, i) => [x0 + Math.sin(i * 0.7 + ph) * 0.08 + i * 0.01 * (k % 2 ? 1 : -1), y0 + L * i / 8]);
        pts.forEach(track);
        return { pts, beads: pts.filter((_, i) => i > 1 && i % 2 === 0).map(p => ({ x: p[0], y: p[1], R: 0.045 + rm() * 0.02 })) };
    }).filter(Boolean);
    const shrooms = [[-1.25, -0.9, 0.17, 0.3], [-0.95, -1.25, 0.12, 0.22], [1.3, -0.95, 0.15, 0.26], [0.55, -1.5, 0.1, 0.18], [-1.75, -0.55, 0.1, 0.17]].map(([X, Y, R, h]) => {
        const b = P3(X, Y, 0), t = [b[0], b[1] - h];
        const cap = []; for (let i = 0; i <= 10; i++) { const a = Math.PI + i / 10 * Math.PI; cap.push([t[0] + Math.cos(a) * R, t[1] + Math.sin(a) * R * 0.8]); }
        cap.push([t[0] + R * 0.85, t[1] + R * 0.15], [t[0] - R * 0.85, t[1] + R * 0.15]);
        return { x: t[0], y: t[1], R, stem: polyD([[b[0] - R * 0.22, b[1]], [t[0] - R * 0.16, t[1]], [t[0] + R * 0.16, t[1]], [b[0] + R * 0.22, b[1]]]), cap: polyD(cap), lit: ellipseD(t[0] - R * 0.3, t[1] - R * 0.35, R * 0.35, R * 0.18) };
    });
    const glow = (list, color, mults, op) => mults.map(k => `<path d="${list.map(g => ellipseD(g.x, g.y, g.R * k, g.R * k)).join("")}" fill="${color}" opacity="${op}"/>`).join("");

    // ---- Close-up (own stream): slender leaves round every cluster, finer bark.
    const r3 = rng(96177);
    const closeDefs = `<path id="ela" d="${ink.leafD(r3, { lobes: 0, width: 0.2 })}"/><path id="elb" d="${ink.leafD(r3, { lobes: 0, width: 0.26 })}"/>`;
    foliageClose(r3, masses, {
        ids: ["ela", "elb"], size: [0.2, 0.08], skip: 0.25,
        tones: { lit: ["#84c6b0", "#6aad9c", "#559489", "#5b9a8d"], mid: ["#4f8f8c", "#3e7579", "#305d68", "#33626b"], shade: ["#335a6c", "#294a5e", "#1e3a4f", "#1b3346"] },
        rimFills: (m) => ({ lit: mix(pal.shade, pal.mid, 0.4 + m.light * 0.6), mid: mix(pal.deep, pal.shade, 0.5 + m.light), shade: mix(pal.deep, pal.shade, 0.25 + m.light * 0.6) }),
        veinId: "ela", veinTone: () => pal.glint
    });
    const furrowC = furrow0 + spiral(r3, trunk, 60, { len: [2, 5], drift: 0.035 }).map(p => taperStroke(p, 0.04)).join("");

    const lw = [0.055, 0.13, 0.3], sh = [[0.07, 0.09], [0.15, 0.18], [0.26, 0.32]];
    const woodLw = [0.05, 0.11, 0.24], woodSh = [[0.06, 0.07], [0.12, 0.14], [0.22, 0.26]];
    const bark = { lit: pal.barkLit, mid: pal.barkMid, shade: pal.barkShade };

    function lod(level, close = false) {
        const defs = foliageDefs(masses, "crown") + `\n<clipPath id="cb">${back.map(m => `<use href="#${m.id}"/>`).join("")}</clipPath><clipPath id="cf">${front.map(m => `<use href="#${m.id}"/>`).join("")}</clipPath><clipPath id="foot"><path d="${foot.d}"/></clipPath><path id="es" d="${starD}"/>` + (close ? "\n" + closeDefs : "");
        const opts = (clipId) => ({ pal, lw, sh, clipId, fringeFill: { lit: "#6aad9c", mid: "#3e7579", shade: "#294a5e" } });
        // a pool of light on the ground
        let s = [3.4, 2.6, 1.8].map(k => `<path d="${ellipseD(0.2, 0.25, k, k * 0.42)}" fill="${pal.pool}" opacity=".13"/>`).join("") + "\n";
        s += foliagePaint(back, level, close, opts("cb"));
        s += woodPaint([...limbs, ...rootsBack], level, { pal: bark, lw: woodLw, sh: woodSh });
        // trunk, foot and front roots under one ink, then their washes
        const shv = `translate(${f(woodSh[level][0] * 0.8)} ${f(woodSh[level][1] * 0.3)})`;
        s += `<g fill="${INK}" stroke="${INK}" stroke-width="${f(woodLw[level] * 2)}">` + [foot.d, trunk.outline, ...rootsFront.map(q => q.outline)].map(d => `<path d="${d}"/><path transform="${shv}" d="${d}"/>`).join("") + "</g>\n";
        const fills = (L) => `<path d="${L.outline}" fill="${bark.mid}"/><path d="${L.shadeBand}" fill="${bark.shade}"/>` + (level < 2 ? `<path d="${L.litBand}" fill="${bark.lit}"/>` : "");
        s += `<path d="${foot.d}" fill="${bark.mid}"/><g clip-path="url(#foot)"><path d="${foot.shade}" fill="${bark.shade}"/></g>` + fills(trunk);
        if (level === 0) s += `<path d="${close ? furrowC : furrow0}" fill="${INK}" opacity=".55"/>`;
        s += rootsFront.map(fills).join("");
        // glowing veins
        if (level < 2) s += `<path d="${veinLines}" fill="none" stroke="${pal.veinHalo}" stroke-width="${level ? 0.36 : 0.32}" opacity=".18"/><path d="${veinLines}" fill="none" stroke="${pal.veinHalo}" stroke-width="${level ? 0.2 : 0.15}" opacity=".4"/><path d="${veinLines}" fill="none" stroke="${pal.vein}" stroke-width="${level ? 0.08 : 0.05}"/>`;
        s += "\n";
        // glowing mushrooms among the roots
        if (level < 2) s += glow(shrooms, pal.shroom, [3.2, 2.3, 1.6], 0.13);
        s += `<g stroke="${INK}" stroke-width="${f(woodLw[level] * 0.4)}">${shrooms.map(m => `<path d="${m.stem}" fill="${pal.shroomStem}"/><path d="${m.cap}" fill="${pal.shroom}"/>`).join("")}</g>`;
        if (level < 2) s += `<path d="${shrooms.map(m => m.lit).join("")}" fill="${pal.shroomLit}"/>`;
        s += "\n" + foliagePaint(front, level, close, opts("cf"));
        // the crown's magic: blossoms with their glow, fruit nestled in the top, vines, sparkles
        s += glow(blossomClusters, pal.bloomHalo, level === 2 ? [1.3] : [1.9, 1.35, 0.95], level === 2 ? 0.3 : 0.16);
        if (level < 2) {
            const bl = level ? blossoms.filter((_, i) => i % 2 === 0) : blossoms, k = level ? 1.3 : 1;
            s += `<g fill="${pal.bloom}"${close ? ` stroke="${INK}" stroke-width="${f(0.012 / 0.1)}" stroke-opacity=".5"` : ""}>${bl.map(b => `<use href="#es" transform="translate(${P([b.x, b.y])})rotate(${b.rot})scale(${f(b.R * k)})"/>`).join("")}</g>`;
            if (level === 0) s += `<path d="${blossoms.map(b => ellipseD(b.x, b.y, b.R * 0.28, b.R * 0.28)).join("")}" fill="${pal.bloomEye}"/>`;
        }
        s += glow(topOrbs, pal.orbHalo, level === 2 ? [2.2] : [3.0, 2.2, 1.6], level === 2 ? 0.35 : 0.16);
        s += `<path d="${topOrbs.map(o => ellipseD(o.x, o.y, o.R, o.R * 1.1)).join("")}" fill="${pal.orbRim}"/><path d="${topOrbs.map(o => ellipseD(o.x - o.R * 0.15, o.y - o.R * 0.18, o.R * 0.6, o.R * 0.66)).join("")}" fill="${pal.orb}"/>`;
        if (level < 2) {
            s += `<path d="${vines.map(v => taperStroke(v.pts, level ? 0.09 : 0.06, (t) => 1 - t * 0.6)).join("")}" fill="${pal.vine}" stroke="${INK}" stroke-width="${f(lw[level] * 0.25)}"/>`;
            const beads = vines.flatMap(v => v.beads);
            s += glow(beads, pal.moteHalo, level ? [2.4] : [3.0, 1.9], 0.22) + `<path d="${beads.map(b => ellipseD(b.x, b.y, b.R, b.R)).join("")}" fill="${pal.mote}"/>`;
            s += glow(sparkles.map(sp => ({ ...sp, R: sp.R * 0.45 })), pal.moteHalo, level ? [2.2] : [2.6, 1.6], 0.2) + `<path d="${sparkD(level ? sparkles.filter((_, i) => i % 2 === 0) : sparkles)}" fill="${pal.spark}"/>`;
        }
        // hanging lantern fruit: thread, halo, rim, bright core
        if (level < 2) s += `<path d="${orbs.map(o => `M${P(o.top)}L${P([o.x, o.y - o.R])}`).join("")}" stroke="${INK}" stroke-width="${level ? 0.04 : 0.02}" opacity=".6"/>`;
        s += glow(orbs, pal.orbHalo, level === 2 ? [2.4] : [3.4, 2.5, 1.8, 1.35], level === 2 ? 0.35 : 0.16);
        s += `<path d="${orbs.map(o => ellipseD(o.x, o.y, o.R, o.R * 1.15)).join("")}" fill="${pal.orbRim}"` + (level < 2 ? ` stroke="${INK}" stroke-width="${f(lw[level] * 0.35)}" stroke-opacity=".6"` : "") + `/>`;
        s += `<path d="${orbs.map(o => ellipseD(o.x - o.R * 0.15, o.y - o.R * 0.18, o.R * 0.62, o.R * 0.72)).join("")}" fill="${pal.orb}"/>`;
        // drifting motes
        if (level < 2) s += glow(motes, pal.moteHalo, level ? [2.6] : [3.2, 2.0], 0.22) + `<path d="${motes.map(m => ellipseD(m.x, m.y, m.R, m.R)).join("")}" fill="${pal.mote}"/>`;
        return doc(close ? cClose : c, s, defs);
    }
    function shadow() {
        let d = "";
        for (const s of [trunk, ...limbs]) {
            const pts = s.pts3.map(q => SUN3(q[0], q[1], q[2]));
            pts.forEach(p => track([p[0] + 0.5, p[1] + 0.5]));
            d += polyD(clockwise(ink.band(pts, s.pts3.map((_, i) => s.w(i / (s.pts3.length - 1)) * 0.9), -0.5, 0.5, [0, 1])));
        }
        // the crown as one broad shape thrown from its height
        const crown = hull2(masses.flatMap(m => [[m.x - m.R, m.y], [m.x + m.R, m.y], [m.x, m.y - m.R * 0.9], [m.x, m.y + m.R * 0.9]]).map(([x, y]) => {
            const Z = -y - 0.5; return SUN3(x, 1, Z);
        }));
        crown.forEach(p => track([p[0] + 0.6, p[1] + 0.6]));
        d += polyD(clockwise(crown));
        return doc(c, softShadow(d, 0.38, [0.6, 0.45, 0.32, 0.2, 0.1], 0.07) + contactShadow(1.9, 0.7, -0.1, 0.1), AG_DEFS);
    }
    const files = { "close.svg": lod(0, true), "lod0.svg": lod(0), "lod1.svg": lod(1), "lod2.svg": lod(2), "shadow.svg": shadow() };
    canvasCheck("enchanted", c, track.b);
    writeTree(dir, c, CLOSE, files, {
        displayName: "Enchanted Tree",
        description: "Enchanted glowing tree in ink and wash: 12 m, a pale silvery twisting trunk with luminous veins running up into a broad crown of deep teal leaves, glowing star-blossoms and sparkles over its top, glowing fruit nestled in it and hanging from it, beaded vines of light under it, drifting motes of light, glowing mushrooms among its roots and a faint pool of light on the ground.",
        size: { width: 12, depth: 9, height: 12 }
    });
}

// ---------------------------------------------------------------- BUILDING KIT (2026-12-08)
// Shared parts for ink-and-wash buildings (the cottage's recipe, made reusable). Everything is in meters: X east,
// Y north, Z up, projected with P3 (or a building's own warped projection, for a sagging hovel). Roof slopes are
// planar 3D polygons; their courses (tiles, slates, shingles, thatch) run at constant height, so they wrap
// round the hips as on the cottage. Walls, windows and doors sit in the front plane, so they are drawn in 2D.
const BLD_LW = [0.035, 0.09, 0.2], BLD_SH = [[0.05, 0.06], [0.1, 0.12], [0.18, 0.2]];
const BPAL = {
    plaster: { lit: "#ebe2ca", mid: "#d9ccac", shade: "#b1a283", deep: "#8f8165" },
    daub: { lit: "#c8b48e", mid: "#ad9872", shade: "#857254", deep: "#5f503b" },
    stone: { lit: "#bdb7a8", mid: "#9b9586", shade: "#757062", mortar: "#5f5a50" },
    thatch: { lit: "#d6b471", mid: "#b8914f", shade: "#86663a", deep: "#5a4423", pale: "#ecd394" },
    oldThatch: { lit: "#b5a273", mid: "#917f55", shade: "#675a3c", deep: "#463c28", pale: "#cfbf8c" },
    slate: { lit: "#9aa1a8", mid: "#737b84", shade: "#51585f", deep: "#363b41", pale: "#c0c5c9" },
    clay: { lit: "#c98a62", mid: "#a86545", shade: "#7b462f", deep: "#522e1f", pale: "#dcab88" },
    shingle: { lit: "#a68c68", mid: "#826a4b", shade: "#5b4935", deep: "#3c3024", pale: "#c4ad87" },
    wood: { lit: "#93693f", mid: "#6f4e30", shade: "#4a3320", deep: "#33241a" },
    timber: { lit: "#6e5236", mid: "#523c29", shade: "#38291c" },
    oldWood: { lit: "#9c8c74", mid: "#786950", shade: "#534737", deep: "#3a3227" },
    shutter: { lit: "#83a07b", mid: "#5f7b59", shade: "#435a40" },
    iron: "#2d2925", ironLit: "#5d5852", glass: "#2c3742", glassLit: "#7d93a6", flue: "#231d18",
    leaf: "#4f6e35", leafLit: "#6d8f46", flowers: ["#c8553d", "#e0a23c", "#d4789a", "#f0e2c0"],
    moss: "#5a6233", mossLit: "#727a42", weed: "#5b6a37", weedLit: "#7e8c48",
    ember: "#e0843a", emberHot: "#f6c75e", emberDeep: "#a3442a", water: "#56707e", waterLit: "#8ea6b2"
};
const lerp3 = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const add3 = (a, b, k = 1) => a.map((v, i) => v + b[i] * k);
const bTr = (v) => `translate(${ink.f(v[0])} ${ink.f(v[1])})`;
const rectD = (x0, y0, x1, y1) => `M${ink.f(x0)} ${ink.f(y0)}H${ink.f(x1)}V${ink.f(y1)}H${ink.f(x0)}Z`;
// A form inked under its fill: stroked all round at the lit-side width, plus a filled copy shifted to the lower-right.
const bInk = (d, lw, sh, k = 2) => `<path d="${d}" fill="${ink.INK}" stroke="${ink.INK}" stroke-width="${ink.f(lw * k)}"/><path d="${d}" transform="${bTr(sh)}" fill="${ink.INK}"/>`;

// A planar roof slope from its 3D corners. tone: "lit" (faces west), "mid" (faces south), "shade" (faces east).
function bSlope(pts3, tone, pj = P3) {
    const e1 = pts3[1].map((v, i) => v - pts3[0][i]), e2 = pts3[2].map((v, i) => v - pts3[0][i]);
    let nrm = v3.norm(v3.cross(e1, e2));
    if (nrm[2] < 0) nrm = nrm.map(v => -v);
    const u = v3.norm([-nrm[0] * nrm[2], -nrm[1] * nrm[2], 1 - nrm[2] * nrm[2]]); // straight up the slope
    const zs = pts3.map(p => p[2]);
    // a warped projection bends straight edges, so its outline is sampled along each edge
    const n = pj === P3 ? 1 : 10, outline = [];
    pts3.forEach((a, i) => { const b = pts3[(i + 1) % pts3.length]; for (let k = 0; k < n; k++) outline.push(pj(...lerp3(a, b, k / n))); });
    return { pts3, u, tone, pj, poly: ink.clockwise(outline), z0: Math.min(...zs), z1: Math.max(...zs) };
}
// Where the level plane Z = z cuts a slope: its two 3D end points, or null.
function slopeCut(s, z) {
    const out = [];
    for (let i = 0; i < s.pts3.length; i++) {
        const a = s.pts3[i], b = s.pts3[(i + 1) % s.pts3.length];
        if ((a[2] < z) !== (b[2] < z)) out.push(lerp3(a, b, (z - a[2]) / (b[2] - a[2])));
    }
    if (out.length < 2) return null;
    out.sort((p, q) => p[0] - q[0] || q[1] - p[1]);
    return [out[0], out[out.length - 1]];
}
// Stones in courses, as rounded rectangles (the cottage's plinth stones). Returns [{ d, tone, box }].
function stoneCourses(rr, x0, x1, y0, y1, rows, wMin = 0.32, wRand = 0.32, gap = 0.025) {
    const { f, P } = ink, out = [], rowH = (y1 - y0) / rows;
    for (let row = 0; row < rows; row++) {
        const yb = y1 - row * rowH, yt = yb - rowH;
        for (let x = x0 - (row % 2 ? wMin * 0.6 : 0); x < x1;) {
            const w = wMin + rr() * wRand, xa = Math.max(x0, x + gap), xb = Math.min(x1, x + w - gap);
            if (xb - xa > 0.08) {
                const j = () => (rr() - 0.5) * 0.02, rad = Math.min(0.05, (yb - yt) * 0.3), t = yt + gap, b = yb - gap;
                out.push({
                    d: `M${P([xa + rad, t + j()])}H${f(xb - rad)}Q${P([xb, t])} ${P([xb + j(), t + rad])}V${f(b - rad)}Q${P([xb, b])} ${P([xb - rad, b + j()])}H${f(xa + rad)}Q${P([xa, b])} ${P([xa + j(), b - rad])}V${f(t + rad)}Q${P([xa, t])} ${P([xa + rad, t])}Z`,
                    tone: rr(), box: [xa, yt, xb, yb]
                });
            }
            x += w;
        }
    }
    return out;
}
// Stones toned randomly between shade and lit, merged into five fills to keep files small.
function stonesSvg(list, pal, level, k = 1, lit = 0) {
    const buckets = [[], [], [], [], []];
    for (const st of list) buckets[Math.min(4, Math.floor(ink.clamp(st.tone * k + lit, 0, 0.999) * 5))].push(st.d);
    return `<g${level === 0 ? ` stroke="${ink.INK}" stroke-width=".018"` : ""}>` + buckets.map((b, i) => b.length ? `<path d="${b.join("")}" fill="${mix(pal.shade, pal.lit, (i + 0.5) / 5)}"/>` : "").join("") + "</g>";
}

// A roof: slopes laid with courses of one material. o = { id, kind: "thatch"|"clay"|"slate"|"shingle", gauge (course
// height along the slope, m), tileW, zBase (height of the first course), pj, hatchSpacing, moss (count, close-up),
// holes: [{ ring }] (rotten thatch, screen space), lwK }.
function bRoof(rr, rr3, slopes, mat, o) {
    const { INK, f, P, polyD, hatch, segsD, taperStroke, scallopRing, ringD, inPoly, norm, shadedArc } = ink;
    const pj = o.pj || P3, gauge = o.gauge, thatch = o.kind === "thatch";
    const front = slopes.find(s => s.tone === "mid") || slopes[0];
    const dz = gauge * front.u[2];
    const zs = [];
    for (let z = o.zBase + 0.004; z < Math.max(...slopes.map(s => s.z1)) - 0.03; z += dz) zs.push(z);
    const roofD = slopes.map(s => polyD(s.poly)).join("");
    const downAt = (s, p3) => { const a = pj(...p3), b = pj(...add3(p3, s.u, -0.1)); return norm([b[0] - a[0], b[1] - a[1]]); };
    for (const s of slopes) {
        s.courses = [];
        for (const z of zs) {
            const cut = slopeCut(s, z);
            if (!cut) continue;
            const top = Math.min(z + dz, s.z1), rise = (top - z) / s.u[2];
            const [p, q] = cut, L = Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]);
            const c = { z, p, q, L, rise, line: [pj(...p), pj(...q)], tiles: [] };
            c.down = downAt(s, lerp3(p, q, 0.5));
            // the shadow under the course's lower edge, on the course below
            const h = Math.min(gauge * 0.3, rise);
            c.strip = polyD([pj(...p), pj(...q), pj(...add3(q, s.u, -h)), pj(...add3(p, s.u, -h))]);
            if (!thatch) {
                const stag = (s.courses.length % 2) * 0.5;
                for (let x = -stag * o.tileW; x < L;) {
                    const w = o.tileW * (0.8 + rr() * 0.4), a = Math.max(0, x), b = Math.min(L, x + w);
                    if (b - a > 0.04) {
                        const A = lerp3(p, q, a / L), B = lerp3(p, q, b / L), off = o.kind === "shingle" ? (rr() - 0.5) * 0.05 : o.kind === "slate" ? (rr() - 0.5) * 0.02 : 0;
                        const A1 = add3(A, s.u, off), B1 = add3(B, s.u, off);
                        c.tiles.push({ tone: rr(), pts: [pj(...A1), pj(...B1), pj(...add3(B, s.u, rise)), pj(...add3(A, s.u, rise))], A: pj(...A1), B: pj(...B1), chip: rr() });
                    }
                    x += w;
                }
            }
            s.courses.push(c);
        }
        // a course's lower edge at full detail: scallops (thatch, round clay tiles) or a slightly broken line
        for (const c of s.courses) {
            const dn = c.down;
            if (thatch) {
                let d = "", pen = false;
                const n = Math.max(2, Math.round(Math.hypot(c.line[1][0] - c.line[0][0], c.line[1][1] - c.line[0][1]) / 0.34));
                for (let i = 0; i < n; i++) {
                    const a = lerp3(c.p, c.q, i / n), b = lerp3(c.p, c.q, (i + 1) / n), A = pj(...a), B = pj(...b);
                    if (rr() < 0.12) { pen = false; continue; }
                    if (!pen) { d += `M${P(A)}`; pen = true; }
                    const m = [(A[0] + B[0]) / 2, (A[1] + B[1]) / 2], dd = 0.045 * (0.7 + rr() * 0.6) * 2;
                    d += `Q${P([m[0] + dn[0] * dd, m[1] + dn[1] * dd])} ${P(B)}`;
                }
                c.edge = d;
            } else if (o.kind === "clay") {
                c.edge = c.tiles.map(t => { const m = [(t.A[0] + t.B[0]) / 2, (t.A[1] + t.B[1]) / 2], dd = gauge * 0.22; return `M${P(t.A)}Q${P([m[0] + dn[0] * dd, m[1] + dn[1] * dd])} ${P(t.B)}`; }).join("");
            } else c.edge = c.tiles.map(t => `M${P(t.A)}L${P(t.B)}`).join("");
            c.joints = c.tiles.slice(1).map(t => `M${P(t.pts[0])}L${P(t.pts[3])}`).join("");
        }
        // hatching in the shade (LOD0, and finer close up)
        s.hatch = s.tone === "shade" ? hatch(rr, { inside: [s.poly], angle: -0.95, spacing: o.hatchSpacing ?? 0.15, drop: 0.2 }) : [];
        s.hatchClose = s.tone === "shade" ? hatch(rr3, { inside: [s.poly], angle: -0.95, spacing: (o.hatchSpacing ?? 0.15) * 0.55, drop: 0.25, minLen: 0.06 }) : [];
        // a broad second wash: lighter toward the light on lit and mid slopes, darker low on the shade slope
        const xs = s.poly.map(p => p[0]), ys = s.poly.map(p => p[1]);
        const bx = [Math.min(...xs), Math.max(...xs)], by = [Math.min(...ys), Math.max(...ys)];
        s.wash = ringD(scallopRing(rr, { cx: bx[0] + (bx[1] - bx[0]) * (s.tone === "shade" ? 0.65 : 0.3), cy: by[0] + (by[1] - by[0]) * (s.tone === "shade" ? 0.7 : 0.35), R: Math.max(bx[1] - bx[0], by[1] - by[0]) * 0.4, sy: 0.6, size: 0.9, height: 0.2, irregular: 0.35 }));
    }
    // Thatch: combed reed strands running up the slope from just above every course edge.
    function straw(r0, spacing, width) {
        const out = { lit: [], mid: [], shade: [], pale: [] };
        const shape = (t) => Math.sin(Math.PI * Math.min(1, 0.08 + t)) ** 0.4;
        for (const s of slopes) for (const c of s.courses) {
            const n = Math.max(1, Math.round(c.L / spacing));
            for (let j = 0; j < n; j++) {
                const base = lerp3(c.p, c.q, (j + 0.2 + r0() * 0.6) / n), lift = 0.02 + r0() * 0.05;
                let len = c.rise * (0.35 + r0() * 0.7);
                const end = pj(...add3(base, s.u, lift));
                let start = pj(...add3(base, s.u, lift + len));
                if (!inPoly(end, s.poly)) continue;
                if (!inPoly(start, s.poly)) { len *= 0.5; start = pj(...add3(base, s.u, lift + len)); if (!inPoly(start, s.poly)) continue; }
                if (o.skip && (o.skip(end) || o.skip(start))) continue;
                const side = [c.down[1], -c.down[0]], bend = (r0() - 0.5) * 0.05;
                const mid = [(start[0] + end[0]) / 2 + side[0] * bend, (start[1] + end[1]) / 2 + side[1] * bend];
                const d = taperStroke([start, mid, end], width * (0.8 + r0() * 0.5), shape);
                (r0() < (s.tone === "shade" ? 0.05 : 0.2) ? out.pale : out[s.tone]).push(d);
            }
        }
        return out;
    }
    const st0 = thatch ? straw(rr, 0.13, 0.03) : null, stC = thatch ? straw(rr3, 0.045, 0.018) : null;
    // close-up: moss and lichen where the roof stays damp (mostly the shade side and low courses)
    const moss = [], lichen = [];
    for (let k = 0, tries = 0; k < (o.moss ?? 8) && tries < 3000; tries++) {
        const s = slopes[Math.floor(rr3() * slopes.length)], xs = s.poly.map(p => p[0]), ys = s.poly.map(p => p[1]);
        const p = [Math.min(...xs) + rr3() * (Math.max(...xs) - Math.min(...xs)), Math.min(...ys) + rr3() * (Math.max(...ys) - Math.min(...ys))];
        if (!inPoly(p, s.poly) || (o.skip && o.skip(p))) continue;
        if (rr3() > (s.tone === "shade" ? 0.7 : s.tone === "mid" ? 0.18 : 0.06)) continue;
        moss.push(ringD(scallopRing(rr3, { cx: p[0], cy: p[1], R: 0.07 + rr3() * 0.1 * (o.mossSize ?? 1), sy: 0.55, size: 0.06, height: 0.35 })));
        k++;
    }
    if (!thatch) for (const s of slopes) for (const c of s.courses) for (const t of c.tiles) if (t.chip < 0.05) {
        const m = [(t.pts[0][0] + t.pts[2][0]) / 2, (t.pts[0][1] + t.pts[2][1]) / 2];
        lichen.push(`<circle cx="${f(m[0] + (rr3() - 0.5) * 0.1)}" cy="${f(m[1] + (rr3() - 0.5) * 0.05)}" r="${f(0.015 + rr3() * 0.02)}"/>`);
    }
    // rotten holes (thatch): dark gaps with rafters and battens showing, the straw's broken edge round them
    const holes = (o.holes || []).map(h => {
        const d = ringD(h.ring), poly = ink.ringPoly(h.ring), xs = poly.map(p => p[0]), ys = poly.map(p => p[1]);
        let rafters = "", battens = "";
        for (let x = Math.min(...xs) + 0.08 + rr() * 0.2; x < Math.max(...xs); x += 0.42 + rr() * 0.1) rafters += taperStroke([[x, Math.min(...ys) - 0.1], [x + 0.01, (Math.min(...ys) + Math.max(...ys)) / 2], [x - 0.01, Math.max(...ys) + 0.1]], 0.09, () => 1);
        for (let y = Math.min(...ys) + 0.1 + rr() * 0.1; y < Math.max(...ys); y += 0.3) battens += taperStroke([[Math.min(...xs) - 0.1, y], [Math.max(...xs) + 0.1, y + (rr() - 0.5) * 0.04]], 0.045, () => 1);
        const fringe = [];
        for (const p of ink.ringPoly(h.ring, 3)) {
            if (rr() < 0.35) continue;
            const L = 0.1 + rr() * 0.16, a = Math.PI / 2 + (rr() - 0.5) * 0.7;
            fringe.push(taperStroke([p, [p[0] + Math.cos(a) * L * 0.5, p[1] + Math.sin(a) * L * 0.5], [p[0] + Math.cos(a) * L, p[1] + Math.sin(a) * L]], 0.025));
        }
        return { d, rafters, battens, fringe: fringe.join(""), arc: shadedArc(h.ring, -0.2) };
    });

    const defs = slopes.map((s, i) => `<clipPath id="${o.id}${i}"><path d="${polyD(s.poly)}"/></clipPath>`).join("")
        + `<clipPath id="${o.id}"><path d="${roofD}"/></clipPath>`;
    function paint(level, close, lwk = 1) {
        const lw = BLD_LW[level] * (o.lwK ?? 1) * lwk, sh = BLD_SH[level], detail = level === 0;
        let s = bInk(roofD, lw * 2.4, sh, 1);
        for (const sl of slopes) s += `<path d="${polyD(sl.poly)}" fill="${mat[sl.tone]}"/>`;
        s += "\n";
        slopes.forEach((sl, i) => {
            if (level === 2) return;
            s += `<g clip-path="url(#${o.id}${i})">`;
            s += `<path d="${sl.wash}" fill="${sl.tone === "shade" ? mat.deep : mat.lit}" opacity="${sl.tone === "shade" ? 0.25 : sl.tone === "lit" ? 0.45 : 0.4}"/>`;
            if (detail && !thatch) {
                // tiles toned randomly round the slope's own tone: four fills per slope keep the file small
                const darker = sl.tone === "lit" ? mat.mid : sl.tone === "mid" ? mat.shade : mat.deep;
                const lighter = sl.tone === "lit" ? mat.pale : sl.tone === "mid" ? mat.lit : mat.mid;
                const cols = [mix(mat[sl.tone], darker, 0.38), mix(mat[sl.tone], darker, 0.14), mix(mat[sl.tone], lighter, 0.12), mix(mat[sl.tone], lighter, 0.32)];
                const buckets = [[], [], [], []];
                for (const c of sl.courses) for (const t of c.tiles) buckets[Math.min(3, Math.floor(t.tone * 4))].push(polyD(t.pts));
                buckets.forEach((b, k) => { if (b.length) s += `<path d="${b.join("")}" fill="${cols[k]}"/>`; });
            }
            if (detail && thatch) {
                const st = close ? stC : st0;
                if (st.lit.length) s += `<path d="${st.lit.join("")}" fill="${mat.shade}" opacity="${close ? 0.75 : 0.6}"/>`;
                if (st.mid.length) s += `<path d="${st.mid.join("")}" fill="${mat.deep}" opacity="${close ? 0.65 : 0.5}"/>`;
                if (st.shade.length) s += `<path d="${st.shade.join("")}" fill="${INK}" opacity="${close ? 0.5 : 0.4}"/>`;
                if (st.pale.length) s += `<path d="${st.pale.join("")}" fill="${mat.pale}" opacity=".8"/>`;
            }
            s += `<path d="${sl.courses.map(c => c.strip).join("")}" fill="${mat.deep}" opacity="${detail ? (thatch ? 0.3 : 0.4) : 0.3}"/>`;
            if (detail && !thatch) s += `<path d="${sl.courses.map(c => c.joints).join("")}" stroke="${INK}" stroke-width="${close ? ".012" : ".018"}" opacity=".55"/>`;
            s += `<path d="${sl.courses.map(c => detail ? c.edge : `M${P(c.line[0])}L${P(c.line[1])}`).join("")}" fill="none" stroke="${INK}" stroke-width="${f(detail ? (close ? 0.022 : 0.028) : 0.06)}" opacity="${detail ? 0.75 : 0.6}"/>`;
            if (detail) {
                const hs = close ? sl.hatchClose : sl.hatch;
                if (hs.length) s += `<path d="${segsD(hs)}" stroke="${INK}" stroke-width="${close ? ".016" : ".022"}" opacity=".55"/>`;
            }
            s += `</g>`;
        });
        if (level < 2) {
            if (close && lichen.length) s += `<g clip-path="url(#${o.id})" fill="${mat.pale}" opacity=".4">${lichen.join("")}</g>`;
            if ((close || (detail && o.mossLod0)) && moss.length) s += `<g clip-path="url(#${o.id})"><path d="${moss.join("")}" fill="${BPAL.moss}" stroke="${INK}" stroke-width=".012" stroke-opacity=".5" opacity=".75"/><path d="${moss.join("")}" transform="translate(-.012 -.016)" fill="${BPAL.mossLit}" opacity=".45"/></g>`;
            for (const h of holes) {
                s += `<g clip-path="url(#${o.id})"><path d="${h.d}" fill="#211a13"/>`;
                s += `<g clip-path="url(#h${o.id}${holes.indexOf(h)})"><path d="${h.rafters}" fill="${mat.shade}"/>${detail ? `<path d="${h.battens}" fill="${mat.deep}"/>` : ""}`;
                s += `<path d="${h.d}" transform="translate(.07 .09)" fill="none" stroke="#120e0a" stroke-width=".2" opacity=".75"/></g>`;
                if (detail) s += `<path d="${h.fringe}" fill="${mat.shade}"/>`;
                s += `<path d="${h.d}" fill="none" stroke="${INK}" stroke-width="${f(lw * 1.2)}"/></g>`;
            }
            // creases where slopes meet
            s += `<path d="${slopes.map(sl => polyD(sl.poly)).join("")}" fill="none" stroke="${INK}" stroke-width="${f(lw * 0.8)}" opacity=".55"/>`;
        }
        return s + "\n";
    }
    const holeDefs = holes.map((h, i) => `<clipPath id="h${o.id}${i}"><path d="${h.d}"/></clipPath>`).join("");
    return { defs: defs + holeDefs, paint, roofD, dz, zs };
}

// A window in the front wall (2D): frame, dark glass with the recess's shadow at its upper-left, glazing bars, a
// reflection and a sill. o = { x, y0, w, h, cols, rows, frame: {lit, mid, shade}, shutters: pal, box (flowerBox),
// id (for the close-up lead clip), arch, noSill }
function bWindow(o, level, close, lw) {
    const { INK, f } = ink, { x, y0, w, h } = o, y1 = y0 + h, detail = level === 0, fr = o.frame || BPAL.wood;
    let s = "";
    if (o.shutters && level < 2) {
        const sw = Math.min(0.32, w * 0.42);
        for (const sx of [x - sw - 0.06, x + w + 0.06]) {
            s += `<rect x="${f(sx)}" y="${f(y0)}" width="${f(sw)}" height="${f(h)}" fill="${o.shutters.mid}" stroke="${INK}" stroke-width="${f(lw)}"/>`;
            if (detail) {
                s += `<path d="M${f(sx + 0.03)} ${f(y0 + 0.03)}V${f(y1 - 0.03)}" stroke="${o.shutters.lit}" stroke-width=".04"/>`;
                s += `<path d="M${f(sx + sw / 2)} ${f(y0)}V${f(y1)}M${f(sx)} ${f(y0 + 0.15)}H${f(sx + sw)}M${f(sx)} ${f(y1 - 0.15)}H${f(sx + sw)}M${f(sx)} ${f(y1 - 0.15)}L${f(sx + sw)} ${f(y0 + 0.15)}" stroke="${INK}" stroke-width=".018" opacity=".8"/>`;
            }
        }
    }
    const top = o.arch ? `M${f(x - 0.05)} ${f(y1 + 0.05)}V${f(y0 + w * 0.35)}Q${f(x - 0.05)} ${f(y0 - 0.05)} ${f(x + w / 2)} ${f(y0 - 0.05)}Q${f(x + w + 0.05)} ${f(y0 - 0.05)} ${f(x + w + 0.05)} ${f(y0 + w * 0.35)}V${f(y1 + 0.05)}Z` : rectD(x - 0.05, y0 - 0.05, x + w + 0.05, y1 + 0.05);
    const glass = o.arch ? `M${f(x + 0.03)} ${f(y1 - 0.03)}V${f(y0 + w * 0.35)}Q${f(x + 0.03)} ${f(y0 + 0.03)} ${f(x + w / 2)} ${f(y0 + 0.03)}Q${f(x + w - 0.03)} ${f(y0 + 0.03)} ${f(x + w - 0.03)} ${f(y0 + w * 0.35)}V${f(y1 - 0.03)}Z` : rectD(x + 0.03, y0 + 0.03, x + w - 0.03, y1 - 0.03);
    s += `<path d="${top}" fill="${fr.mid}" stroke="${INK}" stroke-width="${f(lw * 1.2)}"/><path d="${glass}" fill="${o.glow || BPAL.glass}"/>`;
    if (level < 2) {
        s += `<path d="M${f(x + 0.03)} ${f(y1 - 0.03)}V${f(y0 + 0.03)}H${f(x + w - 0.03)}V${f(y0 + 0.11)}H${f(x + 0.11)}V${f(y1 - 0.03)}Z" fill="#000" opacity=".35"/>`;
        let bars = "";
        const cols = o.cols ?? 2, rows = o.rows ?? 2;
        for (let i = 1; i < cols; i++) bars += `M${f(x + w * i / cols)} ${f(y0)}V${f(y1)}`;
        for (let i = 1; i < rows; i++) bars += `M${f(x)} ${f(y0 + h * i / rows)}H${f(x + w)}`;
        if (bars) s += `<path d="${bars}" stroke="${fr.mid}" stroke-width="${f(level === 0 ? 0.06 : 0.08)}"/>`;
        s += `<path d="M${f(x + 0.1)} ${f(y0 + Math.min(0.32, h * 0.4))}L${f(x + Math.min(0.3, w * 0.4))} ${f(y0 + 0.1)}" stroke="${BPAL.glassLit}" stroke-width=".05" opacity=".8"/>`;
    }
    if (close && o.id) {
        let lead = "";
        for (let k = -Math.ceil(w / 0.14) - 6; k <= Math.ceil(w / 0.14) + 6; k++) {
            const xx = x + w / 2 + k * 0.14;
            lead += `M${f(xx - h * 0.7)} ${f(y1 + 0.1)}L${f(xx + h * 0.7)} ${f(y0 - 0.1)}M${f(xx - h * 0.7)} ${f(y0 - 0.1)}L${f(xx + h * 0.7)} ${f(y1 + 0.1)}`;
        }
        s += `<clipPath id="${o.id}"><path d="${glass}"/></clipPath><path d="${lead}" clip-path="url(#${o.id})" stroke="#555a5c" stroke-width=".012" opacity=".8"/>`;
    }
    if (!o.noSill) s += `<rect x="${f(x - 0.1)}" y="${f(y1 + 0.02)}" width="${f(w + 0.2)}" height=".09" fill="${BPAL.stone.lit}" stroke="${INK}" stroke-width="${f(lw)}"/>`;
    if (o.box && level < 2) {
        const by0 = y1 + 0.14, by1 = y1 + 0.36;
        s += o.box.foliage + `<rect x="${f(x - 0.06)}" y="${f(by0)}" width="${f(w + 0.12)}" height="${f(by1 - by0)}" fill="${BPAL.wood.mid}" stroke="${INK}" stroke-width="${f(lw)}"/>`;
        if (detail) s += `<path d="M${f(x - 0.04)} ${f(by0 + 0.03)}H${f(x + w + 0.04)}" stroke="${BPAL.wood.lit}" stroke-width=".03"/>`;
        s += close ? o.box.petals : o.box.dots;
    }
    return s;
}
// The cottage's window box: two rows of leafy clumps, trailing stems and flowers (petals close up).
function flowerBox(rr, rr3, x, w, by0) {
    const { INK, f, ringD, scallopRing, bezier, taperStroke } = ink;
    let foliage = "", trail = "", trailLeaves = "", dots = "", pet = "";
    for (const [row, lift, col] of [[0, 0.1, BPAL.leaf], [1, 0.03, BPAL.leafLit]])
        for (let xx = x - 0.03 + row * 0.06; xx < x + w + 0.05; xx += 0.12 + rr() * 0.05)
            foliage += `<path d="${ringD(scallopRing(rr, { cx: xx, cy: by0 - lift - rr() * 0.04, R: 0.09 + rr() * 0.04, sy: 0.75, size: 0.055, height: 0.4, irregular: 0.2 }))}" fill="${col}" stroke="${INK}" stroke-width=".012"/>`;
    for (let k = 0; k < Math.max(2, Math.round(w * 4)); k++) {
        const xx = x + 0.05 + rr() * (w - 0.1), len = 0.14 + rr() * 0.18, sway = (rr() - 0.5) * 0.08;
        const pts = bezier([xx, by0 - 0.01], [xx + sway * 0.3, by0 + len * 0.4], [xx + sway, by0 + len * 0.8], [xx + sway * 1.2, by0 + len], 6);
        trail += taperStroke(pts, 0.014, (q) => 1 - q * 0.6);
        for (let j = 1; j <= 6; j += 2) trailLeaves += ringD(scallopRing(rr, { cx: pts[j][0] + (j % 4 === 1 ? 0.025 : -0.025), cy: pts[j][1], R: 0.024, sy: 0.7, size: 0.03, height: 0.3 }));
    }
    const hang = `<path d="${trail}" fill="${BPAL.leaf}"/><path d="${trailLeaves}" fill="${BPAL.leafLit}" stroke="${INK}" stroke-width=".008"/>`;
    for (let k = 0; k < Math.round(w * 13); k++) {
        const xx = x + rr() * w, y = by0 - 0.1 - rr() * 0.12, col = BPAL.flowers[Math.floor(rr() * BPAL.flowers.length)];
        dots += `<circle cx="${f(xx)}" cy="${f(y)}" r=".045" fill="${col}"/>`;
        let p5 = "";
        for (let q = 0; q < 5; q++) {
            const a = q * Math.PI * 2 / 5 + rr3(), px = xx + Math.cos(a) * 0.032, py = y + Math.sin(a) * 0.032;
            p5 += `<ellipse cx="${f(px)}" cy="${f(py)}" rx=".03" ry=".018" transform="rotate(${Math.round(a * 180 / Math.PI)} ${f(px)} ${f(py)})"/>`;
        }
        pet += `<g fill="${col}" stroke="${INK}" stroke-width=".007">${p5}</g><circle cx="${f(xx)}" cy="${f(y)}" r=".015" fill="#e8c85a" stroke="${INK}" stroke-width=".005"/>`;
    }
    return { foliage, dots: hang + dots, petals: hang + pet };
}
// A planked door in the front wall, square or arched, recessed (shadow along its top and left), iron strap
// hinges and a ring pull. o = { x0, x1, top, bottom, arch, pal, planks, surround: stone pal | null, gap (a missing
// bottom plank), noStep }
function bDoor(rr3, o, level, close, lw) {
    const { INK, f, taperStroke } = ink, { x0, x1, top } = o, bot = o.bottom ?? 0, pal = o.pal || BPAL.wood, detail = level === 0;
    const shape = (a, b, t) => o.arch ? `M${f(a)} ${f(bot)}V${f(t + (b - a) * 0.32)}Q${f(a)} ${f(t)} ${f((a + b) / 2)} ${f(t)}Q${f(b)} ${f(t)} ${f(b)} ${f(t + (b - a) * 0.32)}V${f(bot)}Z` : rectD(a, t, b, bot);
    let s = "";
    if (o.surround) s += `<path d="${shape(x0 - 0.13, x1 + 0.13, top - 0.13)}" fill="${o.surround.mid}" stroke="${INK}" stroke-width="${f(lw * 1.3)}"/>`;
    if (o.surround && level < 2 && o.arch) {
        let v = "";
        for (let i = 0; i <= 8; i++) {
            const a = Math.PI * (1 - i / 8), cx = (x0 + x1) / 2, rx0 = (x1 - x0) / 2, ry0 = (x1 - x0) * 0.32, cy = top + ry0;
            v += `M${f(cx + Math.cos(a) * rx0)} ${f(cy - Math.sin(a) * ry0)}L${f(cx + Math.cos(a) * (rx0 + 0.13))} ${f(cy - Math.sin(a) * (ry0 + 0.13))}`;
        }
        s += `<path d="${v}" stroke="${INK}" stroke-width="${f(level === 0 ? 0.02 : 0.035)}"/>`;
    }
    s += `<path d="${shape(x0, x1, top)}" fill="${level < 2 ? pal.mid : pal.shade}" stroke="${INK}" stroke-width="${f(lw * 1.3)}"/>`;
    if (level < 2) {
        // recess shadow: the top and the left jamb
        s += `<path d="M${f(x0)} ${f(bot)}V${f(top + 0.05)}H${f(x1)}V${f(top + 0.16)}H${f(x0 + 0.12)}V${f(bot)}Z" fill="${pal.shade}" opacity=".75"/>`;
        const n = o.planks ?? 4;
        let pl = "";
        for (let i = 1; i < n; i++) { const x = x0 + (x1 - x0) * i / n; pl += `M${f(x)} ${f(bot - 0.05)}V${f(top + (o.arch ? 0.12 : 0.04))}`; }
        s += `<path d="${pl}" stroke="${INK}" stroke-width="${f(detail ? 0.02 : 0.035)}" opacity=".8"/>`;
    }
    if (o.gap && level < 2) s += `<path d="M${f(o.gap[0])} ${f(bot)}V${f(bot - o.gap[2])}L${f(o.gap[1])} ${f(bot - o.gap[2] - 0.05)}V${f(bot)}Z" fill="#1d1711"/>`;
    if (detail) {
        const h = bot - top, xs = x1 - x0;
        s += `<g fill="${BPAL.iron}">${[0.25, 0.75].map(t => { const y = bot - h * t; return `<path d="M${f(x0)} ${f(y + 0.03)}H${f(x0 + xs * 0.55)}Q${f(x0 + xs * 0.6)} ${f(y)} ${f(x0 + xs * 0.55)} ${f(y - 0.03)}H${f(x0)}Z"/>`; }).join("")}</g>`;
        if (!o.noRing) s += `<circle cx="${f(x1 - 0.16)}" cy="${f(bot - h * 0.52)}" r=".075" fill="none" stroke="${BPAL.iron}" stroke-width=".03"/><circle cx="${f(x1 - 0.16)}" cy="${f(bot - h * 0.56)}" r=".025" fill="${BPAL.iron}"/>`;
        if (close) {
            let g = "";
            const n = o.planks ?? 4;
            for (let i = 0; i < n; i++) for (let k = 0; k < 2; k++) {
                const xs0 = x0 + (x1 - x0) * (i + 0.3 + rr3() * 0.4) / n, ya = bot - 0.08 - rr3() * 0.4, yb = ya - 0.5 - rr3() * 0.6, ph = rr3() * 6;
                g += taperStroke(Array.from({ length: 7 }, (_, j) => [xs0 + Math.sin(j * 1.1 + ph) * 0.012, ya + (yb - ya) * j / 6]), 0.012);
            }
            s += `<path d="${g}" fill="${INK}" opacity=".45"/>`;
        }
    }
    if (!o.noStep) {
        s += `<path d="M${f(x0 - 0.22)} -.1H${f(x1 + 0.22)}V.2H${f(x0 - 0.22)}Z" fill="${BPAL.stone.lit}" stroke="${INK}" stroke-width="${f(lw)}"/>`;
        if (level < 2) s += `<path d="M${f(x0 - 0.22)} .2H${f(x1 + 0.22)}V.26H${f(x0 - 0.22)}Z" fill="${INK}" opacity=".5"/>`;
    }
    return s;
}
// A stone chimney stack standing on a roof: front face of stones, lit top, dark flue, a pot. o = { x0, x1, y (north
// position of its front face), zBase, zTop, depth, pot, ragged, pal }
function bChimney(rr, o) {
    const { INK, f, polyD } = ink, pal = o.pal || BPAL.stone;
    const base = P3(0, o.y, o.zBase)[1] + 0.12, top = P3(0, o.y, o.zTop)[1], back = P3(0, o.y + o.depth, o.zTop)[1];
    const stones = stoneCourses(rr, o.x0, o.x1, top, base, Math.max(2, Math.round((base - top) / 0.27)), 0.2, 0.24);
    // a ragged top: some stones gone (a ruin's stack)
    const kept = o.ragged ? stones.filter(st => st.box[1] > top + 0.3 || rr() > 0.5) : stones;
    const h = o.zTop - o.zBase, w = 0.5 * h * 0.5;
    const cast = polyD([[o.x1, base], [o.x1, top + h * 0.4], [o.x1 + w, top + h * 0.4 + w * 0.45], [o.x1 + w, base + w * 0.45]]);
    function paint(level, close, clipId) {
        const lw = BLD_LW[level], sh = BLD_SH[level], detail = level === 0;
        let s = "";
        if (level < 2 && clipId) s += `<g clip-path="url(#${clipId})"><path d="${cast}" fill="#000" opacity=".28"/></g>`;
        const stack = rectD(o.x0, back, o.x1, base);
        s += bInk(stack, lw, sh);
        s += `<path d="${rectD(o.x0, top, o.x1, base)}" fill="${level < 2 ? pal.mortar : pal.mid}"/>`;
        if (level < 2) s += kept.map(st => `<path d="${st.d}" fill="${mix(pal.shade, pal.lit, st.tone * 0.8 + (st.box[0] < o.x0 + 0.2 ? 0.25 : 0))}"${detail ? ` stroke="${INK}" stroke-width=".018"` : ""}/>`).join("");
        s += `<path d="${rectD(o.x0, back, o.x1, top)}" fill="${pal.lit}" stroke="${INK}" stroke-width="${f(lw)}"/>`;
        s += `<path d="${rectD(o.x0 + 0.12, back + 0.07, o.x1 - 0.12, top - 0.07)}" fill="${BPAL.flue}"/>`;
        if (o.pot && level < 2) {
            const cx = (o.x0 + o.x1) / 2 + 0.05, px0 = cx - 0.15, px1 = cx + 0.15, pTop = back - 0.38, pBot = top - 0.08;
            s += `<path d="M${f(px0)} ${f(pBot)}V${f(pTop)}H${f(px1)}V${f(pBot)}Z" fill="#a8573a" stroke="${INK}" stroke-width="${f(lw)}"/><path d="M${f(px0 + 0.17)} ${f(pBot)}V${f(pTop)}H${f(px1)}V${f(pBot)}Z" fill="#7a3d28"/>`;
            s += `<ellipse cx="${f(cx)}" cy="${f(pTop)}" rx=".17" ry=".06" fill="${BPAL.flue}" stroke="${INK}" stroke-width="${f(lw * 0.8)}"/>`;
        }
        // flashing where it meets the roof
        s += `<path d="M${f(o.x0 - 0.12)} ${f(base + 0.03)}Q${f(o.x0)} ${f(base - 0.1)} ${f(o.x0)} ${f(base - 0.13)}H${f(o.x1)}Q${f(o.x1)} ${f(base - 0.1)} ${f(o.x1 + 0.12)} ${f(base + 0.03)}Z" fill="${o.collar || pal.shade}" stroke="${INK}" stroke-width="${f(lw)}"/>`;
        return s;
    }
    return { paint, top3: [[o.x0, o.y, o.zTop], [o.x1, o.y, o.zTop], [o.x1, o.y + o.depth, o.zTop]] };
}
// Timber framing in the front plane: beams as thick strokes, inked a little wider underneath, with a lit edge.
// beams = [[x0, y0, x1, y1, width], ...]
function bBeams(beams, level, close, pal = BPAL.timber, lwk = 1) {
    const { INK, f, P } = ink, lw = BLD_LW[level] * lwk;
    const groups = {};
    for (const b of beams) (groups[b[4]] ||= []).push(`M${P([b[0], b[1]])}L${P([b[2], b[3]])}`);
    let s = "";
    for (const [w, ds] of Object.entries(groups)) s += `<path d="${ds.join("")}" stroke="${INK}" stroke-width="${f(+w + lw * 2)}" stroke-linecap="square"/><path d="${ds.join("")}" transform="${bTr([BLD_SH[level][0] * 0.5, BLD_SH[level][1] * 0.5])}" stroke="${INK}" stroke-width="${f(+w)}" stroke-linecap="square"/>`;
    for (const [w, ds] of Object.entries(groups)) s += `<path d="${ds.join("")}" stroke="${pal.mid}" stroke-width="${f(+w)}" stroke-linecap="square"/>`;
    if (level < 2) for (const b of beams) {
        // lit edge on the beam's upper-left side
        const d = ink.norm([b[2] - b[0], b[3] - b[1]]), n = [-d[1], d[0]], side = n[0] + n[1] < 0 ? 1 : -1, o = b[4] * 0.3 * side;
        s += `<path d="M${P([b[0] + n[0] * o, b[1] + n[1] * o])}L${P([b[2] + n[0] * o, b[3] + n[1] * o])}" stroke="${pal.lit}" stroke-width="${f(b[4] * 0.3)}"/>`;
    }
    return s;
}
// Weeds and nettles along a wall's foot: little fans of tapered blades, ink-edged.
function bWeeds(rr, spots) {
    const { taperStroke } = ink;
    const out = { mid: "", lit: "" };
    for (const [x, y, k] of spots) {
        const n = 4 + Math.floor(rr() * 4);
        for (let i = 0; i < n; i++) {
            const a = -Math.PI / 2 + (i / (n - 1) - 0.5) * 1.6 + (rr() - 0.5) * 0.3, L = (0.18 + rr() * 0.22) * k;
            const tip = [x + Math.cos(a) * L, y + Math.sin(a) * L];
            out[i < n / 2 ? "lit" : "mid"] += taperStroke([[x, y], [x + Math.cos(a) * L * 0.5 + (rr() - 0.5) * 0.03, y + Math.sin(a) * L * 0.5], tip], 0.05 * k, (t) => (1 - t) ** 0.7);
        }
    }
    return (level) => level === 2 ? "" : `<g stroke="${ink.INK}" stroke-width="${level === 0 ? ".012" : ".03"}"><path d="${out.mid}" fill="${BPAL.weed}"/><path d="${out.lit}" fill="${BPAL.weedLit}"/></g>`;
}
// A barrel standing on the ground, seen from the high front: bulging staves, iron hoops, its lid an ellipse.
// (cx, by) = base center on screen; r = radius; h = height. Shaded lit-left, shade-right. id for its clip.
function bBarrel(rr3, cx, by, r, h, id) {
    const { INK, f, P } = ink, ry = r * 0.5, top = by - h, bulge = r * 0.12;
    const body = `M${P([cx - r, by])}C${P([cx - r - bulge, by - h * 0.35])} ${P([cx - r - bulge, top + h * 0.35])} ${P([cx - r, top])}A${f(r)} ${f(ry)} 0 0 0 ${P([cx + r, top])}C${P([cx + r + bulge, top + h * 0.35])} ${P([cx + r + bulge, by - h * 0.35])} ${P([cx + r, by])}A${f(r)} ${f(ry)} 0 0 1 ${P([cx - r, by])}Z`;
    const lid = ink.ellipseD(cx, top, r, ry);
    const hoops = [0.14, 0.34, 0.66, 0.86].map(t => { const y = by - h * t, rx = r + bulge * Math.sin(Math.PI * t) * 1.3; return `M${P([cx - rx, y])}A${f(rx)} ${f(ry)} 0 0 0 ${P([cx + rx, y])}`; }).join("");
    let staves = "";
    for (let k = -3; k <= 3; k++) { const x = cx + r * Math.sin(k * 0.42); staves += `M${P([x, by + ry * Math.cos(k * 0.42) - 0.02])}L${P([x, top + ry * Math.cos(k * 0.42)])}`; }
    return (level, close) => {
        const lw = BLD_LW[level], sh = BLD_SH[level], wd = BPAL.wood;
        let s = bInk(body, lw, [sh[0] * 0.7, sh[1] * 0.5]) + `<path d="${body}" fill="${wd.mid}"/>`;
        if (level < 2) s += `<clipPath id="${id}"><path d="${body}"/></clipPath><g clip-path="url(#${id})"><path d="${rectD(cx - r * 2, top - r, cx - r * 0.35, by + r)}" fill="${wd.lit}" opacity=".8"/><path d="${rectD(cx + r * 0.4, top - r, cx + r * 2, by + r)}" fill="${wd.shade}"/>${level === 0 ? `<path d="${staves}" stroke="${INK}" stroke-width=".014" opacity=".5"/>` : ""}</g>`;
        s += `<path d="${hoops}" fill="none" stroke="${BPAL.iron}" stroke-width="${f(level === 0 ? 0.045 : 0.07)}"/>`;
        s += `<path d="${lid}" fill="${mix(wd.lit, "#b8945f", 0.5)}" stroke="${INK}" stroke-width="${f(lw)}"/>`;
        if (level < 2) s += `<ellipse cx="${f(cx)}" cy="${f(top)}" rx="${f(r * 0.82)}" ry="${f(ry * 0.8)}" fill="none" stroke="${BPAL.iron}" stroke-width="${level === 0 ? ".03" : ".05"}"/>`;
        if (close) s += `<path d="M${P([cx - r * 0.6, top - ry * 0.3])}L${P([cx + r * 0.6, top - ry * 0.3])}M${P([cx - r * 0.7, top + ry * 0.2])}L${P([cx + r * 0.7, top + ry * 0.2])}" stroke="${INK}" stroke-width=".012" opacity=".5"/>`;
        return s;
    };
}
// A building's cast shadow: the hull of its key points thrown by the shared sun, soft-edged, and a dark contact
// strip along the front wall's foot.
function bShadow(c, pts3, foot) {
    const hull = hull2(pts3.map(p => SUN3(...p)));
    let s = `<g fill="#000" stroke="#000" stroke-linejoin="round">`;
    for (let i = 0; i < 10; i++) s += `<path d="${ink.polyD(hull)}" opacity=".08" stroke-width="${ink.f(0.6 - i * 0.06)}"/>`;
    s += `<path d="${ink.polyD(hull)}" opacity=".45" stroke="none"/></g>\n`;
    for (const [x0, x1] of foot) s += `<rect x="${ink.f(x0 - 0.05)}" y="-.12" width="${ink.f(x1 - x0 + 0.15)}" height=".3" rx=".14" fill="#000" opacity=".5"/>`;
    return { svg: doc(c, s + "\n"), hull };
}
function writeBuilding(dir, c, closeScale, files, fields, px = [360, 96, 24]) { writeTree(dir, c, closeScale, files, fields, px); }

// ---------------------------------------------------------------- HOVEL (2026-12-08)
// A run-down peasant's hovel: a low wattle-and-daub hut whose walls lean, under a sagging, rotten thatch with
// holes showing the rafters, moss and weeds on it; daub fallen away to the woven wattle, a crooked door with a
// missing plank, a boarded-up window, a pole propping the eave and a crumbling chimney.
function hovelInk(dir) {
    const { INK, f, P, polyD, ringD, scallopRing, taperStroke, hatch, segsD } = ink;
    const c = { upm: 64, w: 544, h: 480, ax: 224, ay: 384 };
    const CLOSE = 2, cClose = closeOf(c, CLOSE);
    const r = rng(71101), r3 = rng(71177), r4 = rng(71143);
    const track = boundsOf();
    const LEAN = 0.035;
    // The walls lean right as they rise and the ridge sags in the middle.
    const pj = (X, Y, Z) => {
        const p = P3(X, Y, Z), sag = Z > eaveZ + 0.01 ? 0.32 * Math.min(1, (Z - eaveZ) / 2.1) * Math.cos(Math.min(1, Math.abs(X) / 2.6) * Math.PI / 2) ** 2 : 0;
        return track([p[0] - LEAN * p[1], p[1] + sag]);
    };
    const skew = `matrix(1 0 ${-LEAN} 1 0 0)`;
    // True scale: 5.4 x 4.4 m, eaves at 2.35 m, a low door 0.85 x 1.78 m, the window's sill at 0.95 m.
    const HW = 2.7, D = 4.4, eaveZ = 2.35, ridgeZ = 4.5, ov = 0.4, LIP = 0.3;
    const FL = [-HW - ov, -ov, eaveZ], FR = [HW + ov, -ov, eaveZ], BL = [-HW - ov, D + ov, eaveZ], BR = [HW + ov, D + ov, eaveZ];
    const RL = [-1.0, D / 2, ridgeZ], RR = [1.0, D / 2, ridgeZ];
    const slopes = [bSlope([BL, FL, RL], "lit", pj), bSlope([FR, BR, RR], "shade", pj), bSlope([FL, FR, RR, RL], "mid", pj)];
    const mat = BPAL.oldThatch;
    // chimney: a crude stack on the right, its top fallen in
    const chY = 1.3, chZ = eaveZ + (chY + ov) / (D / 2 + ov) * (ridgeZ - eaveZ);
    const ch = { x0: 0.75, x1: 1.4, y: chY, zBase: chZ, zTop: 5.2, depth: 0.6 };
    const chimney = bChimney(r, { ...ch, ragged: true, collar: mat.shade });
    const chBase = P3(0, chY, chZ)[1] + 0.12;
    const nearCh = (p) => p[0] > ch.x0 - 0.25 + 0.15 && p[0] < ch.x1 + 0.35 && p[1] < chBase + 0.2;
    // two rotten holes and a newer patch of paler straw
    const holes = [
        { ring: scallopRing(r, { cx: -1.25, cy: -3.75, R: 0.42, sy: 0.6, size: 0.14, height: 0.3, irregular: 0.35 }) },
        { ring: scallopRing(r, { cx: 2.55, cy: -3.6, R: 0.26, sy: 0.75, size: 0.12, height: 0.3, irregular: 0.3 }) }
    ];
    const roof = bRoof(r, r3, slopes, mat, { id: "rf", kind: "thatch", gauge: 0.62, zBase: eaveZ, pj, moss: 18, mossSize: 1.3, mossLod0: true, skip: nearCh, holes });
    const patch = ringD(scallopRing(r, { cx: -0.2, cy: -2.95, R: 0.75, sy: 0.45, size: 0.3, height: 0.25, irregular: 0.3 }));
    // the eave roll: thin and ragged, straws hanging out of it
    const lipY = (x) => pj(x, -ov, eaveZ)[1];
    let lipBottom = "";
    const lipPts = [];
    for (let x = HW + ov - 0.25; x > -HW - ov + 0.25; x -= 0.18 + r() * 0.15) lipPts.push([x - LEAN * (lipY(x) + LIP), lipY(x) + LIP + (r() - 0.5) * 0.1]);
    lipBottom = lipPts.map(p => `L${P(p)}`).join("");
    const pFL = pj(...FL), pFR = pj(...FR);
    const lip = `M${P(pFL)}L${P(pFR)}Q${P([pFR[0] + 0.12, pFR[1] + LIP * 0.6])} ${P([pFR[0] - 0.25, pFR[1] + LIP])}${lipBottom}Q${P([pFL[0] - 0.1, pFL[1] + LIP * 0.6])} ${P(pFL)}Z`;
    const straggle = [];
    for (let k = 0; k < 26; k++) {
        const p = lipPts[Math.floor(r() * lipPts.length)], L = 0.1 + r() * 0.3;
        straggle.push(taperStroke([[p[0], p[1] - 0.05], [p[0] + (r() - 0.5) * 0.05, p[1] + L * 0.5], [p[0] + (r() - 0.5) * 0.12, p[1] + L]], 0.03, (t) => 1 - t * 0.8));
    }
    const lipTicks = [];
    for (const p of lipPts) for (let k = 0; k < 3; k++) { const x = p[0] + (r() - 0.5) * 0.2, len = 0.07 + r() * 0.12; lipTicks.push([[x, p[1] - len], [x + (r() - 0.5) * 0.03, p[1] - 0.01]]); }
    // grass and a weed growing on the ridge, where dirt has gathered
    const ridgeWeeds = bWeeds(r, [[-0.6, pj(-0.6, D / 2, ridgeZ)[1] + 0.12, 0.8], [0.1, pj(0.1, D / 2, ridgeZ)[1] + 0.12, 0.7], [0.55, pj(0.55, D / 2, ridgeZ)[1] + 0.1, 0.9], [-2.3, -2.55, 0.8], [2.35, -2.45, 0.7]]);

    // ---- Walls (front plane; leaned by `skew`)
    const wallTop = -eaveZ + 0.5 * ov + LIP - 0.12;
    const wallRect = rectD(-HW, wallTop, HW, 0);
    // daub fallen away, showing the woven wattle
    const patches = [[-2.0, -0.75, 0.42], [1.85, -0.55, 0.36], [-0.95, -1.45, 0.25], [2.2, -1.5, 0.2]].map(([x, y, R]) => {
        const ring = scallopRing(r, { cx: x, cy: y, R, sy: 0.75, size: 0.18, height: 0.22, irregular: 0.4 });
        let stakes = "", withies = "";
        for (let sx = x - R * 1.3; sx < x + R * 1.3; sx += 0.2) stakes += taperStroke([[sx, y - R], [sx + 0.01, y], [sx - 0.01, y + R]], 0.05, () => 1);
        for (let k = 0, wy = y - R; wy < y + R; wy += 0.075, k++) {
            const pts = [];
            for (let sx = x - R * 1.3, i = 0; sx < x + R * 1.3 + 0.2; sx += 0.1, i++) pts.push([sx, wy + ((i + k) % 2 ? 0.018 : -0.018)]);
            withies += taperStroke(pts, 0.055, () => 1);
        }
        return { d: ringD(ring), stakes, withies };
    });
    const stains = [[-2.2, -1.2, 0.6], [0.6, -0.6, 0.55], [2.0, -1.0, 0.5], [-0.6, -0.5, 0.45], [1.2, -1.45, 0.4]]
        .map(([x, y, R]) => ringD(scallopRing(r4, { cx: x, cy: y, R, sy: 0.6, size: 0.3, height: 0.2, irregular: 0.45 })));
    const cracks = [[[-1.5, -1.5], [-1.62, -1.2], [-1.55, -0.95], [-1.7, -0.7]], [[0.65, -1.6], [0.78, -1.35], [0.72, -1.15]], [[2.45, -0.9], [2.32, -0.6], [2.4, -0.35]], [[-2.5, -1.4], [-2.4, -1.2]]]
        .map(pts => taperStroke(pts, 0.03)).join("");
    // rough corner posts, a post by the door, a rotting sill beam, the wall plate under the eave
    const post = (x0, x1, top) => polyD([[x0, 0], [x0 + 0.02, top], [x1 + 0.01, top], [x1 - 0.015, 0]]);
    const posts = [post(-HW - 0.04, -HW + 0.2, wallTop), post(HW - 0.2, HW + 0.04, wallTop), post(0.42, 0.6, wallTop)].join("");
    const sill = polyD([[-HW, -0.22], [HW, -0.2], [HW, 0], [-HW, 0]]);
    const plate = polyD([[-HW, wallTop], [HW, wallTop], [HW, wallTop + 0.16], [-HW, wallTop + 0.17]]);
    const grainW = [];
    for (let k = 0; k < 40; k++) { const x = -HW + r3() * HW * 2, y = wallTop + 0.3 + r3() * (-wallTop - 0.6), a = r3() * Math.PI, l = 0.02 + r3() * 0.05; grainW.push(`M${P([x - Math.cos(a) * l, y - Math.sin(a) * l])}L${P([x + Math.cos(a) * l, y + Math.sin(a) * l])}`); }
    // boarded window: an unglazed hole with two boards nailed across, a broken shutter hanging off one hinge
    const win = { x0: 1.05, x1: 1.75, y0: -1.55, y1: -0.95 };
    const boards = [[[win.x0 - 0.12, win.y0 + 0.12], [win.x1 + 0.12, win.y1 - 0.18]], [[win.x0 - 0.1, win.y1 - 0.08], [win.x1 + 0.1, win.y0 + 0.2]]]
        .map(([a, b]) => { const d = ink.norm([b[0] - a[0], b[1] - a[1]]), n = [-d[1] * 0.07, d[0] * 0.07]; return polyD([[a[0] + n[0], a[1] + n[1]], [b[0] + n[0], b[1] + n[1]], [b[0] - n[0], b[1] - n[1]], [a[0] - n[0], a[1] - n[1]]]); });
    const shutter = polyD([[win.x1 + 0.05, win.y0 + 0.02], [win.x1 + 0.36, win.y0 + 0.1], [win.x1 + 0.3, win.y1 + 0.12], [win.x1 + 0.0, win.y1 + 0.03]]);
    // woodpile against the left wall: log ends facing out
    const logs = [];
    for (const [row, n, y] of [[0, 6, -0.14], [1, 5, -0.36], [2, 4, -0.57], [3, 3, -0.77], [4, 1, -0.96]])
        for (let i = 0; i < n; i++) logs.push({ x: -2.42 + row * 0.11 + i * 0.22 + (r() - 0.5) * 0.03, y: y + 0.15 + (r() - 0.5) * 0.03, R: 0.1 + r() * 0.025 });
    // a pole propping the sagging eave at the right
    const pole = { pts: ink.bezier([3.05, 0.32], [3.0, -0.6], [2.95, -1.2], [2.75 - LEAN * 2.1, -2.1], 8), w: (t) => 0.13 - t * 0.03 };
    woodRibbons([pole]);
    const weeds = bWeeds(r, [[-2.75, 0.05, 1.3], [-0.85, 0.08, 0.9], [0.95, 0.05, 1.1], [2.0, 0.06, 1.4], [2.7, 0.1, 1.0], [-1.6, 0.12, 0.8], [3.2, 0.3, 1.2]]);
    // ---- Drawing
    function lod(level, close = false) {
        const lw = BLD_LW[level], sh = BLD_SH[level], detail = level === 0, d = BPAL.daub;
        let s = `<g transform="${skew}">`;
        s += bInk(wallRect, lw, sh) + `<path d="${wallRect}" fill="${d.mid}"/>`;
        if (level < 2) {
            s += `<path d="M${f(-HW)} ${f(wallTop)}H.9Q-.9 -1.0 ${f(-HW)} -.75Z" fill="${d.lit}" opacity=".6"/>`;
            s += `<path d="${stains.join("")}" fill="${d.shade}" opacity=".3"/>`;
            s += `<path d="M${f(-HW)} -.55Q-1.2 -.85 .2 -.6Q1.6 -.4 ${f(HW)} -.75V0H${f(-HW)}Z" fill="${d.deep}" opacity=".35"/>`;
        }
        if (level === 1) s += `<path d="${patches.map(p => p.d).join("")}" fill="${BPAL.wood.shade}" opacity=".8"/>`;
        if (detail) patches.forEach((p, i) => {
            s += `<clipPath id="wp${i}"><path d="${p.d}"/></clipPath><g clip-path="url(#wp${i})"><path d="${p.d}" fill="#2a2018"/><path d="${p.stakes}" fill="${BPAL.oldWood.shade}"/><path d="${p.withies}" fill="${BPAL.oldWood.mid}" stroke="${INK}" stroke-width=".012"/>`;
            s += `<path d="${p.d}" transform="translate(.05 .06)" fill="none" stroke="#21190f" stroke-width=".12" opacity=".7"/><path d="${p.d}" transform="translate(-.03 -.035)" fill="none" stroke="${d.lit}" stroke-width=".05"/></g>`;
            s += `<path d="${p.d}" fill="none" stroke="${d.deep}" stroke-width=".02"/>`;
        });
        if (detail) s += `<path d="${cracks}" fill="${INK}" opacity=".7"/>`;
        if (close) s += `<path d="${grainW.join("")}" stroke="${d.deep}" stroke-width=".014" opacity=".6"/>`;
        // timber: posts, sill beam, wall plate (grey, weathered)
        const ow = BPAL.oldWood;
        s += `<path d="${posts}${sill}${plate}" fill="${level < 2 ? ow.mid : ow.shade}" stroke="${INK}" stroke-width="${f(lw)}"/>`;
        if (level < 2) s += `<path d="M${f(-HW)} ${f(wallTop + 0.02)}H${f(HW)}M${f(-HW + 0.01)} -.2H${f(HW)}" stroke="${ow.lit}" stroke-width="${level === 0 ? ".04" : ".06"}" opacity=".8"/>`;
        if (detail) s += `<path d="M${f(-HW + 0.05)} -.08L${f(-1.6)} -.12M-.4 -.1L.9 -.07M1.8 -.12L${f(HW - 0.1)} -.09M${f(-HW + 0.08)} ${f(wallTop + 0.4)}V-.5M${f(HW - 0.1)} ${f(wallTop + 0.3)}V-.6M.5 ${f(wallTop + 0.5)}V-.4" stroke="${INK}" stroke-width=".018" opacity=".6"/>`;
        // the boarded window
        s += `<path d="${rectD(win.x0, win.y0, win.x1, win.y1)}" fill="#1f1913" stroke="${INK}" stroke-width="${f(lw * 1.2)}"/>`;
        if (level < 2) {
            s += `<path d="${shutter}" fill="${ow.mid}" stroke="${INK}" stroke-width="${f(lw)}"/>`;
            if (detail) s += `<path d="M${f(win.x1 + 0.18)} ${f(win.y0 + 0.07)}L${f(win.x1 + 0.15)} ${f(win.y1 + 0.08)}" stroke="${INK}" stroke-width=".018" opacity=".7"/><path d="M${f(win.x1 + 0.03)} ${f(win.y0 + 0.08)}H${f(win.x1 + 0.2)}" stroke="${BPAL.iron}" stroke-width=".04"/>`;
            s += `<path d="${boards.join("")}" fill="${ow.lit}" stroke="${INK}" stroke-width="${f(lw)}"/>`;
            if (detail) s += `<g fill="${BPAL.iron}"><circle cx="${f(win.x0 - 0.05)}" cy="${f(win.y0 + 0.13)}" r=".022"/><circle cx="${f(win.x1 + 0.06)}" cy="${f(win.y1 - 0.18)}" r=".022"/><circle cx="${f(win.x0 - 0.04)}" cy="${f(win.y1 - 0.09)}" r=".022"/><circle cx="${f(win.x1 + 0.05)}" cy="${f(win.y0 + 0.2)}" r=".022"/></g>`;
        }
        s += `<path d="${rectD(win.x0 - 0.08, win.y1, win.x1 + 0.08, win.y1 + 0.08)}" fill="${ow.mid}" stroke="${INK}" stroke-width="${f(lw)}"/>`;
        // the crooked door: hung a little askew, a plank broken off at the bottom
        s += `<g transform="rotate(-2.5 -.55 -1.7)">` + bDoor(r3, { x0: -0.55, x1: 0.3, top: -1.78, bottom: -0.02, pal: ow, planks: 4, gap: [-0.12, 0.12, 0.32], noStep: true, noRing: true }, level, close, lw) + `</g>`;
        if (detail) s += `<path d="M.32 -1.8V-.04" stroke="#1d1711" stroke-width=".05"/>`;
        // the eave's shadow on the wall
        s += `<path d="M${f(-HW)} ${f(wallTop)}H${f(HW)}V${f(wallTop + 0.3)}Q1.4 ${f(wallTop + 0.48)} .2 ${f(wallTop + 0.36)}Q-1.2 ${f(wallTop + 0.5)} ${f(-HW)} ${f(wallTop + 0.34)}Z" fill="${mat.deep}" opacity="${level < 2 ? 0.45 : 0.5}"/>`;
        if (detail) s += `<path d="${segsD(hatch(rng(71151), { inside: [[[-HW, wallTop], [HW, wallTop], [HW, wallTop + 0.36], [-HW, wallTop + 0.36]]], angle: -0.95, spacing: 0.09, drop: 0.25, minLen: 0.05 }))}" stroke="${INK}" stroke-width=".02" opacity=".55"/>`;
        s += `</g>\n`;
        // woodpile
        if (level < 2) {
            for (const L of logs) s += `<circle cx="${f(L.x)}" cy="${f(L.y)}" r="${f(L.R)}" fill="${BPAL.wood.shade}" stroke="${INK}" stroke-width="${f(lw)}"/><circle cx="${f(L.x - 0.01)}" cy="${f(L.y - 0.01)}" r="${f(L.R * 0.72)}" fill="#c2a273"/>`;
            if (detail) s += `<g fill="none" stroke="#8a6b45" stroke-width=".012">${logs.map(L => `<circle cx="${f(L.x - 0.01)}" cy="${f(L.y - 0.01)}" r="${f(L.R * 0.4)}"/>`).join("")}</g>`;
        }
        // the prop
        s += woodPaint([pole], level, { pal: BPAL.oldWood, lw: BLD_LW, sh: BLD_SH });
        // ---- Roof
        s += roof.paint(level, close);
        if (level < 2) s += `<g clip-path="url(#rf)"><path d="${patch}" fill="${mat.lit}" opacity=".55"/>${detail ? `<path d="${patch}" fill="none" stroke="${INK}" stroke-width=".02" opacity=".5" stroke-dasharray=".25 .12"/>` : ""}</g>`;
        if (level < 2) s += ridgeWeeds(level);
        // the eave roll
        s += `<path d="${lip}" fill="${level < 2 ? mix(mat.mid, mat.shade, 0.35) : mat.shade}"/>`;
        if (level < 2) {
            s += `<path d="M${P(pFL)}L${P(pFR)}" stroke="${mat.lit}" stroke-width="${level === 0 ? ".06" : ".09"}" opacity=".7"/>`;
            if (detail) s += `<path d="${segsD(lipTicks)}" stroke="${INK}" stroke-width="${close ? ".014" : ".02"}" opacity=".6"/><path d="${straggle.join("")}" fill="${mat.shade}" stroke="${INK}" stroke-width=".008"/>`;
        }
        s += `<path d="M${P(pFR)}Q${P([pFR[0] + 0.12, pFR[1] + LIP * 0.6])} ${P([pFR[0] - 0.25, pFR[1] + LIP])}${lipBottom}" fill="none" stroke="${INK}" stroke-width="${f(lw * 1.6)}"/>\n`;
        // ridge: a lumpy roll of straw along the sagging ridge
        const ridge = [];
        for (let i = 0; i <= 10; i++) ridge.push(pj(RL[0] - 0.25 + (RR[0] - RL[0] + 0.5) * i / 10, D / 2, ridgeZ));
        s += `<g fill="none"><path d="M${ridge.map(P).join("L")}" stroke="${INK}" stroke-width="${f(0.24 + lw * 2)}"/><path d="M${ridge.map(P).join("L")}" stroke="${mat.mid}" stroke-width=".24"/>`;
        if (level < 2) s += `<path d="M${ridge.map(p => P([p[0], p[1] - 0.06])).join("L")}" stroke="${mat.lit}" stroke-width=".07"/>`;
        s += `</g>`;
        // ---- Chimney
        // the chimney leans further than the walls (its shadow on the thatch stays put)
        const cb = chBase - 0.1, k = 0.07;
        s += `<g transform="translate(${f(k * cb)} 0) matrix(1 0 ${-k} 1 0 0)">${chimney.paint(level, close, "rf")}</g>`;
        s += weeds(level);
        return doc(close ? cClose : c, s, roof.defs);
    }
    const sh = bShadow(c, [[-HW, 0, 0], [HW, 0, 0], [-HW, D, 0], [HW, D, 0], FL, FR, BL, BR, RL, RR, ...chimney.top3], [[-HW, HW]]);
    sh.hull.forEach(p => track([p[0] + 0.6, p[1] + 0.6]));
    const files = { "close.svg": lod(0, true), "lod0.svg": lod(0), "lod1.svg": lod(1), "lod2.svg": lod(2), "shadow.svg": sh.svg };
    canvasCheck("hovel", c, track.b);
    writeBuilding(dir, c, CLOSE, files, {
        displayName: "Hovel",
        description: "Run-down peasant's hovel in ink and wash: leaning wattle-and-daub walls with the daub fallen away, a sagging rotten thatch with holes, moss and weeds, a boarded window, a crooked door, a propped eave and a crumbling chimney.",
        size: { width: 5.4, depth: 4.4, height: 5.2 }
    });
}

// A front-facing gable set into a roof's front slope: its gable wall (in the front plane) and its two small slopes,
// which run back to valleys on the main roof. mainZ(Y) = the main front slope's height at north position Y.
// The gable wall stands at north position wy (0 = the front wall; a jettied storey or a dormer further back), its
// roof's front edge at -ov. A dormer's eave sits above the main roof, so its slopes are quads running back to it.
function bCrossGable({ cx, g, ovg, ov, eaveZ, apexZ, mainZ, wy = 0 }) {
    const back = (z) => { let lo = -ov, hi = 40; for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; if (mainZ(m) < z) lo = m; else hi = m; } return lo; };
    const yc = back(apexZ), yd = back(eaveZ);
    const A = [cx - g - ovg, -ov, eaveZ], B = [cx, -ov, apexZ], C = [cx, yc, apexZ], A2 = [cx + g + ovg, -ov, eaveZ];
    const D = [A[0], yd, eaveZ], D2 = [A2[0], yd, eaveZ], dormer = yd > -ov + 0.01;
    const left = bSlope(dormer ? [A, B, C, D] : [A, B, C], "lit"), right = bSlope(dormer ? [B, A2, D2, C] : [B, A2, C], "shade");
    const off = -0.5 * wy, wallApex = -apexZ + off - 0.12;
    return { left, right, A, B, A2, C, apexY: wallApex, eaveY: -eaveZ + off + 0.1, g, cx,
        wall: (topY) => ink.polyD([[cx - g, topY], [cx - g, -eaveZ + off + 0.1], [cx, wallApex], [cx + g, -eaveZ + off + 0.1], [cx + g, topY]]) };
}
// Bargeboards under a gable's roof edges, a finial at the apex.
function bBarge(gb, level, close, pal = BPAL.wood) {
    const { INK, f, P, polyD } = ink, lw = BLD_LW[level], sh = BLD_SH[level], t = 0.16;
    const a = P3(...gb.A), b = P3(...gb.B), a2 = P3(...gb.A2);
    const boards = polyD([a, b, a2, [a2[0], a2[1] + t], [b[0], b[1] + t * 1.2], [a[0], a[1] + t]]);
    let s = bInk(boards, lw, sh) + `<path d="${boards}" fill="${pal.mid}"/>`;
    if (level < 2) s += `<path d="${polyD([[b[0], b[1] + 0.02], [a2[0], a2[1] + 0.02], [a2[0], a2[1] + t], [b[0], b[1] + t * 1.2]])}" fill="${pal.shade}"/><path d="M${P([a[0] + 0.05, a[1] + 0.04])}L${P([b[0], b[1] + 0.05])}" stroke="${pal.lit}" stroke-width=".05" fill="none"/>`;
    if (level === 0) s += `<path d="M${P([a[0], a[1] + t * 0.55])}L${P([b[0], b[1] + t * 0.65])}L${P([a2[0], a2[1] + t * 0.55])}" fill="none" stroke="${INK}" stroke-width=".015" opacity=".6"/>`;
    // finial
    s += `<path d="M${P([b[0] - 0.06, b[1] + 0.1])}V${f(b[1] - 0.45)}L${P([b[0], b[1] - 0.6])}L${P([b[0] + 0.06, b[1] - 0.45])}V${f(b[1] + 0.1)}Z" fill="${pal.mid}" stroke="${INK}" stroke-width="${f(lw)}"/>`;
    return s;
}
// A signboard hanging from an iron arm on the wall, facing the viewer, with a painted emblem (no lettering).
// o = { x (wall end of the arm), y (arm height), dir (-1 = arm points west), len, bw, bh, board, emblem(cx, cy, level) }
function bSign(o, level, close) {
    const { INK, f, P } = ink, lw = BLD_LW[level], sh = BLD_SH[level];
    const x1 = o.x + o.dir * o.len, cx = (o.x + x1) / 2, top = o.y + 0.22, bx0 = cx - o.bw / 2, bx1 = cx + o.bw / 2;
    let s = `<path d="M${P([o.x, o.y])}H${f(x1)}M${P([o.x, o.y + 0.45])}Q${P([o.x + o.dir * o.len * 0.35, o.y + 0.08])} ${P([o.x + o.dir * o.len * 0.75, o.y])}" fill="none" stroke="${INK}" stroke-width="${f(0.05 + lw * 2)}"/><path d="M${P([o.x, o.y])}H${f(x1)}M${P([o.x, o.y + 0.45])}Q${P([o.x + o.dir * o.len * 0.35, o.y + 0.08])} ${P([o.x + o.dir * o.len * 0.75, o.y])}" fill="none" stroke="${BPAL.iron}" stroke-width=".05"/>`;
    if (level < 2) s += `<path d="M${P([bx0 + 0.08, o.y])}V${f(top)}M${P([bx1 - 0.08, o.y])}V${f(top)}" stroke="${BPAL.iron}" stroke-width="${level === 0 ? ".02" : ".04"}"${level === 0 ? ` stroke-dasharray=".05 .025"` : ""}/>`;
    const board = rectD(bx0, top, bx1, top + o.bh);
    s += bInk(board, lw, sh) + `<path d="${board}" fill="${o.board.mid}"/>`;
    if (level < 2) s += `<path d="${rectD(bx0 + 0.06, top + 0.06, bx1 - 0.06, top + o.bh - 0.06)}" fill="none" stroke="${o.board.lit}" stroke-width=".04"/><path d="${rectD(bx1 - 0.09, top + 0.03, bx1 - 0.03, top + o.bh - 0.03)}" fill="${o.board.shade}"/>`;
    s += o.emblem(cx, top + o.bh / 2, level, close);
    return s;
}
// A small lantern on a wall bracket, its glass warm.
function bLantern(x, y, dir, level) {
    const { INK, f, P } = ink, lw = BLD_LW[level], cx = x + dir * 0.28;
    let s = `<path d="M${P([x, y])}H${f(cx)}V${f(y + 0.08)}" fill="none" stroke="${INK}" stroke-width="${f(0.035 + lw)}"/>`;
    const body = `M${P([cx - 0.1, y + 0.14])}H${f(cx + 0.1)}L${P([cx + 0.08, y + 0.42])}H${f(cx - 0.08)}Z`;
    s += `<path d="${body}" fill="#e7bf63" stroke="${INK}" stroke-width="${f(lw * 1.2)}"/><path d="M${P([cx - 0.13, y + 0.14])}L${P([cx, y + 0.04])}L${P([cx + 0.13, y + 0.14])}Z" fill="${BPAL.iron}"/>`;
    if (level < 2) s += `<path d="M${P([cx, y + 0.14])}V${f(y + 0.42)}" stroke="${BPAL.iron}" stroke-width=".02"/><path d="M${P([cx - 0.09, y + 0.42])}H${f(cx + 0.09)}V${f(y + 0.46)}H${f(cx - 0.09)}Z" fill="${BPAL.iron}"/><circle cx="${f(cx - 0.03)}" cy="${f(y + 0.27)}" r=".03" fill="#fff3c4"/>`;
    return s;
}
// A plank bench standing against a wall: seat, front legs, a little shadow under it.
function bBench(x0, x1, yFoot, level) {
    const { INK, f } = ink, lw = BLD_LW[level], w = BPAL.wood, seat = yFoot - 0.45;
    let s = "";
    for (const x of [x0 + 0.15, x1 - 0.23]) s += `<path d="${rectD(x, seat, x + 0.08, yFoot)}" fill="${w.shade}" stroke="${INK}" stroke-width="${f(lw)}"/>`;
    const top = rectD(x0, seat - 0.2, x1, seat - 0.08), front = rectD(x0, seat - 0.08, x1, seat + 0.02);
    s += `<path d="${top}" fill="${w.lit}" stroke="${INK}" stroke-width="${f(lw)}"/><path d="${front}" fill="${w.mid}" stroke="${INK}" stroke-width="${f(lw)}"/>`;
    return s;
}

// ---------------------------------------------------------------- TAVERN (2026-12-08)
// A village tavern: a two-storey timber-framed house, 12 x 8 m at true scale, on a stone plinth under a hipped roof of clay tiles, with a gable
// over the door, wide many-paned windows, a hanging sign with a painted tankard, a lantern, ale barrels stacked
// by the door and a bench under the window.
function tavernInk(dir) {
    const { INK, f, P, polyD, ringD, scallopRing, hatch, segsD } = ink;
    const c = { upm: 64, w: 1168, h: 1000, ax: 500, ay: 840 };
    const CLOSE = 2, cClose = closeOf(c, CLOSE);
    const r = rng(72203), r3 = rng(72277), r4 = rng(72241);
    const track = boundsOf();
    // True scale: 12 x 8 m, two storeys (ground floor 3.2 m), eaves at 5.9 m; door 1.1 x 2.25 m, windows 1.2 x 1.25 m.
    const HW = 6, D = 8, eaveZ = 5.9, ridgeZ = 9.7, ov = 0.5, RX = 2.0, FLOOR = 3.2;
    const FL = [-HW - ov, -ov, eaveZ], FR = [HW + ov, -ov, eaveZ], BL = [-HW - ov, D + ov, eaveZ], BR = [HW + ov, D + ov, eaveZ];
    const RL = [-RX, D / 2, ridgeZ], RR = [RX, D / 2, ridgeZ];
    const mainZ = (Y) => eaveZ + (Y + ov) / (D / 2 + ov) * (ridgeZ - eaveZ);
    const mat = BPAL.clay;
    const roof = bRoof(r, r3, [bSlope([BL, FL, RL], "lit"), bSlope([FR, BR, RR], "shade"), bSlope([FL, FR, RR, RL], "mid")], mat,
        { id: "rf", kind: "clay", gauge: 0.34, tileW: 0.3, zBase: eaveZ, moss: 12, hatchSpacing: 0.15 });
    const G = 2.2, apexZ = 8.7;
    const gb = bCrossGable({ cx: 0, g: G, ovg: 0.3, ov, eaveZ, apexZ, mainZ });
    const groof = bRoof(r, r3, [gb.left, gb.right], mat, { id: "rg", kind: "clay", gauge: 0.34, tileW: 0.3, zBase: eaveZ, moss: 3, hatchSpacing: 0.15 });
    const chY = 2.6, chimney = bChimney(r, { x0: 3.4, x1: 4.2, y: chY, zBase: mainZ(chY), zTop: 10.8, depth: 0.7, pot: true });
    for (const p of [...roof.roofD.match(/-?[\d.]+ -?[\d.]+/g)]) track(p.split(" ").map(Number));
    track(P3(4.2, chY + 0.7, 10.8 + 0.45));

    // ---- Walls
    const wallTop = P3(0, -ov, eaveZ)[1] + 0.12;
    const wallRect = rectD(-HW, wallTop, HW, 0);
    const plinth = stoneCourses(r, -HW, HW, -0.5, 0, 2, 0.32, 0.32);
    const stains = [[-5.0, -1.0, 0.6], [-1.6, -1.9, 0.5], [3.4, -0.9, 0.55], [5.0, -4.6, 0.5], [1.6, -4.0, 0.45], [-4.2, -4.8, 0.5]]
        .map(([x, y, R]) => ringD(scallopRing(r4, { cx: x, cy: y, R, sy: 0.55, size: 0.3, height: 0.2, irregular: 0.4 })));
    // timber frame: sill rail, the beam carrying the upper floor, top rail; posts between the window bays; braces
    const girt = -FLOOR, head = -2.45, upSill = girt - 0.85;
    const beams = [
        [-HW + 0.1, -0.56, HW - 0.1, -0.56, 0.18], [-HW + 0.1, girt, HW - 0.1, girt, 0.24], [-HW + 0.1, wallTop + 0.1, HW - 0.1, wallTop + 0.1, 0.2],
        ...[-HW + 0.1, -3.85, -2.2, 2.2, 3.85, HW - 0.1].map(x => [x, -0.56, x, wallTop + 0.1, 0.2]),
        [-HW + 0.1, head, -2.2, head, 0.15], [2.2, head, HW - 0.1, head, 0.15],
        [-HW + 0.1, upSill, -2.2, upSill, 0.15], [2.2, upSill, HW - 0.1, upSill, 0.15],
        [-HW + 0.15, head - 0.05, -HW + 0.6, girt + 0.1, 0.13], [HW - 0.15, head - 0.05, HW - 0.6, girt + 0.1, 0.13],
        [-2.35, head - 0.05, -2.8, girt + 0.1, 0.13], [2.35, head - 0.05, 2.8, girt + 0.1, 0.13],
        [-HW + 0.15, upSill - 0.05, -HW + 0.55, wallTop + 0.2, 0.13], [HW - 0.15, upSill - 0.05, HW - 0.55, wallTop + 0.2, 0.13],
        [-HW + 0.15, -0.62, -HW + 0.5, -1.0, 0.12], [HW - 0.15, -0.62, HW - 0.5, -1.0, 0.12]
    ];
    // the gable: posts, a collar beam and braces
    const eY = gb.eaveY, gH = eY - gb.apexY, half = (y) => G * (1 - (eY - y) / gH);
    const gbeams = [
        [-G + 0.05, eY + 0.12, G - 0.05, eY + 0.12, 0.18],
        [-1.3, eY + 0.1, -1.3, eY - (1 - 1.3 / G) * gH + 0.1, 0.16], [1.3, eY + 0.1, 1.3, eY - (1 - 1.3 / G) * gH + 0.1, 0.16],
        [-half(-8.0) + 0.12, -8.0, half(-8.0) - 0.12, -8.0, 0.15],
        [-G + 0.1, eY - 0.05, -1.4, -6.6, 0.12], [G - 0.1, eY - 0.05, 1.4, -6.6, 0.12]
    ];
    const gWall = gb.wall(wallTop + 0.05);
    const gStains = ringD(scallopRing(r4, { cx: -0.6, cy: -6.9, R: 0.6, sy: 0.6, size: 0.3, height: 0.2, irregular: 0.4 }));
    // windows: ground-floor bays of three lights, upper-floor casements (boxes on the outer two), one in the gable
    const wins = [-5.3, -3.6, 2.4, 4.1].map((x, i) => ({ x, y0: -2.25, w: 1.2, h: 1.25, cols: 3, rows: 2, id: `w${i}` }));
    const upWins = [-5.25, -3.55, 2.45, 4.15, -0.6].map((x, i) => ({ x, y0: upSill - 1.2, w: i === 4 ? 1.2 : 1.1, h: 1.1, cols: 2, rows: 2, id: `u${i}` }));
    for (const i of [0, 3]) upWins[i].box = flowerBox(r, r3, upWins[i].x, upWins[i].w, upWins[i].y0 + upWins[i].h + 0.14);
    const gWin = { x: -0.45, y0: -7.6, w: 0.9, h: 0.7, cols: 2, rows: 2, id: "gw" };
    // props
    const barrels = [bBarrel(r3, 1.15, 0.28, 0.3, 0.85, "b1"), bBarrel(r3, 1.8, 0.3, 0.3, 0.85, "b2"), bBarrel(r3, 1.47, -0.54, 0.29, 0.8, "b3")];
    const tankard = (cx, cy, level, close) => {
        const gold = "#d8b45c", goldS = "#a5833a";
        let s = `<path d="M${P([cx - 0.17, cy - 0.12])}H${f(cx + 0.1)}V${f(cy + 0.2)}Q${f(cx - 0.035)} ${f(cy + 0.25)} ${f(cx - 0.17)} ${f(cy + 0.2)}Z" fill="${gold}" stroke="${INK}" stroke-width="${f(BLD_LW[level] * 0.8)}"/>`;
        s += `<path d="M${P([cx + 0.1, cy - 0.04])}Q${P([cx + 0.24, cy - 0.04])} ${P([cx + 0.22, cy + 0.06])}Q${P([cx + 0.2, cy + 0.15])} ${P([cx + 0.1, cy + 0.14])}" fill="none" stroke="${gold}" stroke-width=".05"/>`;
        if (level < 2) s += `<path d="${ringD(scallopRing(rng(72299), { cx: cx - 0.035, cy: cy - 0.15, R: 0.16, sy: 0.45, size: 0.07, height: 0.4 }))}" fill="#f4ecd2" stroke="${INK}" stroke-width=".012"/><path d="M${P([cx + 0.03, cy - 0.1])}V${f(cy + 0.19)}" stroke="${goldS}" stroke-width=".05"/>`;
        return s;
    };
    const weeds = bWeeds(r, [[-HW + 0.1, 0.05, 0.9], [-1.0, 0.04, 0.7], [HW - 0.2, 0.05, 1.0], [3.3, 0.06, 0.7]]);
    // ---- Drawing
    function lod(level, close = false) {
        const lw = BLD_LW[level], sh = BLD_SH[level], detail = level === 0, pl = BPAL.plaster;
        let s = bInk(wallRect, lw, sh) + `<path d="${wallRect}" fill="${pl.mid}"/>`;
        if (level < 2) {
            s += `<path d="M${f(-HW)} ${f(wallTop)}H1Q-2.5 -2.6 ${f(-HW)} -1.4Z" fill="${pl.lit}" opacity=".7"/>`;
            s += `<path d="${stains.join("")}" fill="${pl.shade}" opacity="${detail ? 0.18 : 0.22}"/>`;
        }
        s += `<path d="${rectD(-HW, -0.5, HW, 0)}" fill="${level < 2 ? BPAL.stone.mortar : BPAL.stone.shade}"/>`;
        if (level < 2) s += stonesSvg(plinth, BPAL.stone, level);
        s += `<path d="M${f(-HW)} -.5H${f(HW)}" stroke="${INK}" stroke-width="${f(lw)}"/>\n`;
        s += bBeams(level === 2 ? beams.filter(b => b[4] >= 0.18) : beams, level, close);
        for (const w of [...wins, ...upWins]) s += bWindow(w, level, close, lw);
        s += "\n";
        // the roof's shadow along the top of the wall
        s += `<path d="${rectD(-HW, wallTop, HW, wallTop + 0.32)}" fill="${mat.deep}" opacity="${level < 2 ? 0.38 : 0.45}"/>`;
        if (detail) s += `<path d="${segsD(hatch(rng(72251), { inside: [[[-HW, wallTop], [HW, wallTop], [HW, wallTop + 0.3], [-HW, wallTop + 0.3]]], angle: -0.95, spacing: 0.09, drop: 0.25, minLen: 0.05 }))}" stroke="${INK}" stroke-width=".02" opacity=".5"/>`;
        // ---- Main roof, with a fascia board under its eave
        s += roof.paint(level, close);
        const fa = P3(-HW - ov, -ov, eaveZ), fb = P3(HW + ov, -ov, eaveZ);
        const fascia = rectD(fa[0], fa[1], fb[0], fa[1] + 0.14);
        s += bInk(fascia, lw, sh, 1.5) + `<path d="${fascia}" fill="${BPAL.wood.mid}"/>`;
        if (level < 2) s += `<path d="M${P([fa[0], fa[1] + 0.03])}H${f(fb[0])}" stroke="${BPAL.wood.lit}" stroke-width=".04"/>`;
        // ---- The gable over the door
        s += bInk(gWall, lw, sh) + `<path d="${gWall}" fill="${pl.mid}"/>`;
        if (level < 2) s += `<path d="${gStains}" fill="${pl.lit}" opacity=".7"/><path d="${rectD(-G, wallTop + 0.05, G, wallTop - 0.25)}" fill="${pl.shade}" opacity=".35"/>`;
        s += bBeams(level === 2 ? gbeams.slice(0, 1) : gbeams, level, close);
        s += bWindow(gWin, level, close, lw);
        // the gable roof's shadow on its own wall, under the bargeboards
        if (level < 2) s += `<path d="M${f(-G)} ${f(eY)}L0 ${f(gb.apexY)}L${f(G)} ${f(eY)}V${f(eY + 0.35)}L0 ${f(gb.apexY + 0.45)}L${f(-G)} ${f(eY + 0.35)}Z" fill="${mat.deep}" opacity=".35"/>`;
        s += groof.paint(level, close);
        s += bBarge(gb, level, close);
        s += "\n";
        // door under the gable, a lantern beside it
        s += bDoor(r3, { x0: -0.55, x1: 0.55, top: -2.25, arch: true, planks: 5, surround: BPAL.stone }, level, close, lw);
        s += bLantern(0.85, -2.55, 1, level);
        // ---- Chimney
        s += chimney.paint(level, close, "rf");
        // ---- Sign, bench, barrels
        s += bSign({ x: -HW, y: -2.95, dir: -1, len: 1.2, bw: 0.9, bh: 0.72, board: { lit: "#6d8058", mid: "#4f5f3f", shade: "#35412a" }, emblem: tankard }, level, close);
        s += bBench(-5.3, -2.5, 0.22, level);
        for (const b of barrels) s += b(level, close);
        s += weeds(level);
        return doc(close ? cClose : c, s, roof.defs + groof.defs);
    }
    const sh = bShadow(c, [[-HW, 0, 0], [HW, 0, 0], [-HW, D, 0], [HW, D, 0], FL, FR, BL, BR, RL, RR, ...chimney.top3], [[-HW, HW]]);
    sh.hull.forEach(p => track([p[0] + 0.6, p[1] + 0.6]));
    track([-HW - 1.2 - 0.1, -3]);
    const files = { "close.svg": lod(0, true), "lod0.svg": lod(0), "lod1.svg": lod(1), "lod2.svg": lod(2), "shadow.svg": sh.svg };
    canvasCheck("tavern", c, track.b);
    writeBuilding(dir, c, CLOSE, files, {
        displayName: "Tavern",
        description: "Village tavern in ink and wash: a two-storey timber-framed house, 12 x 8 m, on a stone plinth under a hipped clay-tile roof with a gable over the door, many-paned windows, a hanging sign with a painted tankard, a lantern, ale barrels and a bench.",
        size: { width: 12, depth: 8, height: 10.8 }
    });
}

// ---------------------------------------------------------------- INN (2026-12-08)
// A coaching inn: a long two-storey house, its stone ground floor under a jettied, timber-framed upper storey, a
// tall slate roof with dormers and a chimney at each end, a gable over the carriage arch into the yard, flower
// boxes, a hanging sign painted with a sun, a lantern by the door and a hitching rail.
function innInk(dir) {
    const { INK, f, P, polyD, ringD, scallopRing, hatch, segsD } = ink;
    const c = { upm: 48, w: 1404, h: 928, ax: 576, ay: 784 };
    const CLOSE = 2.5, cClose = closeOf(c, CLOSE);
    const r = rng(73307), r3 = rng(73377), r4 = rng(73341);
    const track = boundsOf();
    // True scale: 20 x 10 m; a 3.9 m stone ground floor (door 1.2 x 2.4 m, carriage arch 3.2 m wide, 3.5 m clear),
    // a 3 m timber upper floor jettied 0.45 m, eaves at 7 m, ridge at 11.5 m.
    const HW = 10, D = 10, JY = -0.45, upZ = 4.0, eaveZ = 7.0, ridgeZ = 11.5, ov = 0.95, RY = D / 2;
    const mainZ = (Y) => eaveZ + (Y + ov) / (RY + ov) * (ridgeZ - eaveZ);
    const mat = BPAL.slate, pl = BPAL.plaster;
    const E = HW + 0.35;
    const main = bSlope([[-E, -ov, eaveZ], [E, -ov, eaveZ], [E, RY, ridgeZ], [-E, RY, ridgeZ]], "mid");
    const roof = bRoof(r, r3, [main], mat, { id: "rf", kind: "slate", gauge: 0.34, tileW: 0.46, zBase: eaveZ, moss: 20, hatchSpacing: 0.15 });
    main.poly.forEach(track);
    // the gable over the carriage arch and three dormers
    const GX = 5.2, GG = 2.2;
    const gb = bCrossGable({ cx: GX, g: GG, ovg: 0.35, ov, eaveZ, apexZ: 10.3, mainZ, wy: JY });
    const groof = bRoof(r, r3, [gb.left, gb.right], mat, { id: "rg", kind: "slate", gauge: 0.34, tileW: 0.46, zBase: eaveZ, moss: 3 });
    const DG = 0.85;
    const dormers = [-7.0, -3.6, -0.2].map((cx, i) => {
        const wy = 1.2, d = bCrossGable({ cx, g: DG, ovg: 0.2, ov: -1.05, eaveZ: 9.7, apexZ: 10.6, mainZ, wy });
        d.roof = bRoof(r, r3, [d.left, d.right], mat, { id: `rd${i}`, kind: "slate", gauge: 0.34, tileW: 0.46, zBase: 9.7, moss: 1 });
        d.bottom = -mainZ(wy) - 0.5 * wy + 0.1;
        d.win = { x: cx - 0.4, y0: d.eaveY + 0.12, w: 0.8, h: 0.75, cols: 2, rows: 2, id: `dw${i}`, noSill: true };
        return d;
    });
    const chimneys = [[-9.75, -8.8], [8.8, 9.75]].map(([x0, x1]) => bChimney(r, { x0, x1, y: 4.0, zBase: mainZ(4.0), zTop: 13.2, depth: 0.8, pot: true }));
    track(P3(9.75, 4.8, 13.65));

    // ---- Ground floor: coursed stone, quoins, a carriage arch, the door and windows
    const gTop = -(upZ - 0.1);
    const stones = stoneCourses(r, -HW, HW, gTop, -0.05, 11, 0.38, 0.45);
    const quoins = [];
    for (let y = -0.05, i = 0; y > gTop + 0.1; y -= 0.42, i++) {
        const top = Math.max(y - 0.4, gTop), wide = i % 2 ? 0.42 : 0.7;
        quoins.push(polyD([[-HW, y], [-HW + wide, y - 0.01], [-HW + wide - 0.01, top], [-HW, top]]), polyD([[HW, y], [HW - wide, y - 0.01], [HW - wide + 0.01, top], [HW, top]]));
    }
    const ax0 = 3.6, ax1 = 6.8, aSpring = -2.5, aCrown = -3.5;
    const archD = (a, b, spring, crown) => `M${f(a)} 0V${f(spring)}C${f(a)} ${f(crown + 0.05)} ${f(a + (b - a) * 0.2)} ${f(crown)} ${f((a + b) / 2)} ${f(crown)}C${f(b - (b - a) * 0.2)} ${f(crown)} ${f(b)} ${f(crown + 0.05)} ${f(b)} ${f(spring)}V0Z`;
    const arch = archD(ax0, ax1, aSpring, aCrown), archOuter = archD(ax0 - 0.3, ax1 + 0.3, aSpring, aCrown - 0.32);
    const vouss = [];
    for (let i = 0; i <= 12; i++) {
        const t = i / 12, a = Math.PI * (1 - t), cx = (ax0 + ax1) / 2, rx = (ax1 - ax0) / 2, ry = aSpring - aCrown;
        vouss.push(`M${P([cx + Math.cos(a) * rx, aSpring - Math.sin(a) * ry])}L${P([cx + Math.cos(a) * (rx + 0.3), aSpring - Math.sin(a) * (ry + 0.32)])}`);
    }
    // cobbles running back into the passage
    const cobbles = [];
    for (let row = 0; row < 8; row++) {
        const y = -0.08 - row * 0.2, k = 1 - row * 0.08;
        for (let x = ax0 + 0.05 + (row % 2) * 0.12; x < ax1 - 0.05; x += 0.24 * k + r() * 0.04) cobbles.push({ x, y, rx: 0.1 * k, ry: 0.06 * k, t: row / 8 });
    }
    // ---- Upper floor: jettied (its wall stands 0.45 m further south), timber-framed, flower boxes
    const uBot = -upZ - 0.5 * JY, uTop = P3(0, -ov, eaveZ)[1] + 0.12;
    const upper = rectD(-HW, uTop, HW, uBot);
    const uwins = [-8.8, -6.8, -4.8, -2.8, -0.8, 1.0, 4.2, 6.2, 8.4].map((cx, i) => ({ x: cx - 0.475, y0: uTop + 0.6, w: 0.95, h: 1.25, cols: 2, rows: 3, id: `uw${i}`, frame: BPAL.wood, boxed: i % 2 === 0 }));
    for (const w of uwins) if (w.boxed) w.box = flowerBox(r, r3, w.x, w.w, w.y0 + w.h + 0.14);
    const posts = [-HW + 0.1, -7.8, -5.8, -3.8, -1.8, 0.1, 2.0, 3.0, 5.2, 7.3, HW - 0.1];
    const sillY = uwins[0].y0 + uwins[0].h + 0.42;
    const ubeams = [
        [-HW + 0.1, uTop + 0.1, HW - 0.1, uTop + 0.1, 0.2], [-HW + 0.1, sillY, HW - 0.1, sillY, 0.16],
        ...posts.map(x => [x, uBot - 0.15, x, uTop + 0.1, 0.2]),
        [2.1, sillY - 0.1, 2.9, uTop + 0.25, 0.13], [2.9, sillY - 0.1, 2.1, uTop + 0.25, 0.13],
        [-HW + 0.2, sillY - 0.1, -HW + 0.45, uTop + 0.6, 0.12], [HW - 0.2, sillY - 0.1, HW - 0.45, uTop + 0.6, 0.12]
    ];
    const bress = rectD(-HW - 0.05, uBot - 0.26, HW + 0.05, uBot);
    const joists = [];
    for (let x = -HW + 0.25; x < HW - 0.1; x += 0.56) joists.push(rectD(x, uBot, x + 0.15, uBot + 0.13));
    const ustains = [[-8.0, -5.2, 0.5], [-3.6, -5.6, 0.45], [0.6, -4.9, 0.4], [3.6, -5.3, 0.45], [7.4, -5.1, 0.5]]
        .map(([x, y, R]) => ringD(scallopRing(r4, { cx: x, cy: y, R, sy: 0.55, size: 0.3, height: 0.2, irregular: 0.4 })));
    // the gable: plaster, a tie beam, a collar, posts and braces kept inside its slopes, a window
    const gWall = gb.wall(uTop + 0.05);
    const eY = gb.eaveY, gH = eY - gb.apexY, gx = (y) => GG * (1 - (eY - y) / gH);
    const postTop = (dx) => eY - (1 - dx / GG) * gH + 0.12, collarY = eY - 0.52 * gH;
    const gbeams = [[GX - GG + 0.05, eY + 0.05, GX + GG - 0.05, eY + 0.05, 0.18], [GX - gx(collarY) + 0.12, collarY, GX + gx(collarY) - 0.12, collarY, 0.15],
        [GX - 1.1, eY, GX - 1.1, postTop(1.1), 0.15], [GX + 1.1, eY, GX + 1.1, postTop(1.1), 0.15],
        [GX - GG + 0.2, eY - 0.1, GX - 1.2, eY - 0.33 * gH, 0.12], [GX + GG - 0.2, eY - 0.1, GX + 1.2, eY - 0.33 * gH, 0.12]];
    const gwin = { x: GX - 0.55, y0: collarY + 0.25, w: 1.1, h: 0.95, cols: 2, rows: 2, id: "gw" };
    const sun = (cx, cy, level, close) => {
        const gold = "#e0b552";
        let rays = "";
        for (let i = 0; i < 12; i++) { const a = i * Math.PI / 6, r0 = 0.15, r1 = i % 2 ? 0.25 : 0.3; rays += `M${P([cx + Math.cos(a - 0.12) * r0, cy + Math.sin(a - 0.12) * r0])}L${P([cx + Math.cos(a) * r1, cy + Math.sin(a) * r1])}L${P([cx + Math.cos(a + 0.12) * r0, cy + Math.sin(a + 0.12) * r0])}Z`; }
        let s = `<path d="${rays}" fill="${gold}"${level === 0 ? ` stroke="${INK}" stroke-width=".01"` : ""}/><circle cx="${f(cx)}" cy="${f(cy)}" r=".15" fill="${gold}" stroke="${INK}" stroke-width="${f(BLD_LW[level] * 0.8)}"/>`;
        if (level < 2) s += `<path d="M${P([cx - 0.12, cy + 0.04])}A.15 .15 0 0 0 ${P([cx + 0.12, cy + 0.04])}" fill="none" stroke="#a87e2e" stroke-width=".035"/>`;
        return s;
    };
    const hitch = [[-8.7, -6.7]];
    const weeds = bWeeds(r, [[-HW + 0.1, 0.05, 0.9], [-3.9, 0.05, 0.7], [HW - 0.2, 0.05, 1.0], [3.0, 0.06, 0.8], [-6.4, 0.05, 0.6]]);
    // ---- Drawing
    function lod(level, close = false) {
        const lw = BLD_LW[level], sh = BLD_SH[level], detail = level === 0, st = BPAL.stone;
        // ground floor
        const gRect = rectD(-HW, gTop, HW, 0);
        let s = bInk(gRect, lw, sh) + `<path d="${gRect}" fill="${level < 2 ? st.mortar : st.mid}"/>`;
        if (level < 2) {
            s += stonesSvg(stones, st, level, 0.85, 0.08);
            s += `<path d="M${f(-HW)} ${f(gTop)}H1Q-4 -1.5 ${f(-HW)} -1.1Z" fill="${st.lit}" opacity=".25"/><path d="M${f(-HW)} -.5Q-3 -.8 1 -.55Q5 -.35 ${f(HW)} -.7V0H${f(-HW)}Z" fill="${st.mortar}" opacity=".3"/>`;
            s += `<g fill="${st.lit}" stroke="${INK}" stroke-width="${f(level === 0 ? 0.025 : 0.05)}">${quoins.map(d => `<path d="${d}"/>`).join("")}</g>`;
        }
        s += "\n";
        // carriage arch: a dark passage, cobbles running back into it
        s += `<path d="${archOuter}" fill="${st.mid}" stroke="${INK}" stroke-width="${f(lw * 1.3)}"/>`;
        if (level < 2) s += `<path d="${vouss.join("")}" stroke="${INK}" stroke-width="${f(level === 0 ? 0.025 : 0.04)}"/>`;
        s += `<path d="${arch}" fill="#241d16" stroke="${INK}" stroke-width="${f(lw * 1.3)}"/>`;
        if (level < 2) {
            s += `<clipPath id="ac"><path d="${arch}"/></clipPath><g clip-path="url(#ac)"><path d="${rectD(ax0, -1.65, ax1, 0)}" fill="#5d564b"/>`;
            if (detail) s += cobbles.map(cb => `<ellipse cx="${f(cb.x)}" cy="${f(cb.y)}" rx="${f(cb.rx)}" ry="${f(cb.ry)}" fill="${mix("#8f897b", "#4a453d", cb.t)}" stroke="${INK}" stroke-width=".012" stroke-opacity=".6"/>`).join("");
            s += `<path d="${rectD(ax0, -4, ax1, -0.85)}" fill="#1a140f" opacity=".55"/><path d="${rectD(ax0, -4, ax1, -1.3)}" fill="#1a140f" opacity=".6"/><path d="${rectD(ax0, -4, ax0 + 0.4, 0)}" fill="#1a140f" opacity=".5"/></g>`;
        }
        s += bDoor(r3, { x0: -2.6, x1: -1.4, top: -2.4, arch: true, planks: 4, surround: st }, level, close, lw);
        s += bLantern(-1.12, -2.65, 1, level);
        for (const [i, x] of [-9.0, -7.3, -5.6, -4.0, -0.4, 1.2, 7.9].entries()) s += bWindow({ x, y0: -2.4, w: 1.0, h: 1.4, cols: 2, rows: 3, id: `gw${i}`, shutters: BPAL.shutter }, level, close, lw);
        // the jetty's shadow on the stone below it
        s += `<path d="${rectD(-HW, gTop, HW, uBot + 0.42)}" fill="#1e1a15" opacity="${level < 2 ? 0.35 : 0.4}"/>`;
        if (detail) s += `<path d="${segsD(hatch(rng(73351), { inside: [[[-HW, uBot], [HW, uBot], [HW, uBot + 0.4], [-HW, uBot + 0.4]]], angle: -0.95, spacing: 0.09, drop: 0.25, minLen: 0.05 }))}" stroke="${INK}" stroke-width=".02" opacity=".5"/>`;
        s += "\n";
        // upper floor
        s += bInk(upper, lw, sh) + `<path d="${upper}" fill="${pl.mid}"/>`;
        if (level < 2) s += `<path d="M${f(-HW)} ${f(uTop)}H1Q-4 -5.2 ${f(-HW)} -4.4Z" fill="${pl.lit}" opacity=".65"/><path d="${ustains.join("")}" fill="${pl.shade}" opacity=".2"/>`;
        s += bBeams(level === 2 ? ubeams.filter(b => b[4] >= 0.2) : ubeams, level, close);
        for (const w of uwins) s += bWindow(w, level, close, lw);
        s += bInk(bress, lw, sh) + `<path d="${bress}" fill="${BPAL.timber.mid}"/>`;
        if (level < 2) s += `<path d="M${f(-HW)} ${f(uBot - 0.22)}H${f(HW)}" stroke="${BPAL.timber.lit}" stroke-width=".05"/><path d="${joists.join("")}" fill="${BPAL.timber.lit}" stroke="${INK}" stroke-width="${f(lw)}"/>`;
        if (level < 2) s += `<path d="${rectD(-HW, uTop, HW, uTop + 0.34)}" fill="${mat.deep}" opacity=".35"/>`;
        s += "\n";
        // ---- Roof: slates, verges at the gable ends, a fascia under the eave
        s += roof.paint(level, close);
        const fa = P3(-E, -ov, eaveZ), fb = P3(E, -ov, eaveZ), rt = P3(0, RY, ridgeZ)[1];
        const fascia = rectD(fa[0], fa[1], fb[0], fa[1] + 0.14);
        s += bInk(fascia, lw, sh, 1.5) + `<path d="${fascia}" fill="${BPAL.wood.mid}"/>`;
        s += `<path d="${rectD(-E, rt, -E + 0.16, fa[1] + 0.14)}" fill="${BPAL.wood.lit}" stroke="${INK}" stroke-width="${f(lw)}"/><path d="${rectD(E - 0.16, rt, E, fa[1] + 0.14)}" fill="${BPAL.wood.shade}" stroke="${INK}" stroke-width="${f(lw)}"/>`;
        // ridge tiles
        s += `<path d="${rectD(-E, rt - 0.12, E, rt + 0.1)}" fill="${mat.shade}" stroke="${INK}" stroke-width="${f(lw * 1.2)}"/>`;
        if (level < 2) s += `<path d="M${f(-E)} ${f(rt - 0.06)}H${f(E)}" stroke="${mat.lit}" stroke-width=".05"/>`;
        s += chimneys.map(ch => ch.paint(level, close, "rf")).join("");
        // dormers: each throws a shadow onto the slates to its lower-right
        for (const d of dormers) {
            const sil = d.wall(d.bottom) + polyD(d.left.poly) + polyD(d.right.poly);
            if (level < 2) s += `<g clip-path="url(#rf)"><path d="${sil}" transform="translate(.3 .1)" fill="#000" opacity=".2"/></g>`;
            s += bInk(d.wall(d.bottom), lw, sh) + `<path d="${d.wall(d.bottom)}" fill="${pl.mid}"/>`;
            s += bWindow(d.win, level, close, lw);
            if (level < 2) s += `<path d="M${f(d.cx - DG)} ${f(d.eaveY)}L${f(d.cx)} ${f(d.apexY)}L${f(d.cx + DG)} ${f(d.eaveY)}V${f(d.eaveY + 0.25)}L${f(d.cx)} ${f(d.apexY + 0.25)}L${f(d.cx - DG)} ${f(d.eaveY + 0.25)}Z" fill="${mat.deep}" opacity=".35"/>`;
            s += d.roof.paint(level, close);
            s += bBarge(d, level, close);
        }
        // the gable over the arch
        s += bInk(gWall, lw, sh) + `<path d="${gWall}" fill="${pl.mid}"/>`;
        if (level < 2) s += `<path d="${ringD(scallopRing(rng(73399), { cx: GX - 0.8, cy: eY - 0.9, R: 0.8, sy: 0.6, size: 0.3, height: 0.2, irregular: 0.4 }))}" fill="${pl.lit}" opacity=".7"/>`;
        s += bBeams(level === 2 ? gbeams.slice(0, 1) : gbeams, level, close);
        s += bWindow(gwin, level, close, lw);
        if (level < 2) s += `<path d="M${f(GX - GG)} ${f(eY)}L${f(GX)} ${f(gb.apexY)}L${f(GX + GG)} ${f(eY)}V${f(eY + 0.45)}L${f(GX)} ${f(gb.apexY + 0.45)}L${f(GX - GG)} ${f(eY + 0.45)}Z" fill="${mat.deep}" opacity=".35"/>`;
        s += groof.paint(level, close);
        s += bBarge(gb, level, close);
        s += "\n";
        // ---- Sign, hitching rail
        s += bSign({ x: -HW, y: -3.2, dir: -1, len: 1.3, bw: 0.95, bh: 0.78, board: { lit: "#5c7290", mid: "#3e5068", shade: "#2b3849" }, emblem: sun }, level, close);
        for (const [x0, x1] of hitch) {
            const y0 = 0.6, wd = BPAL.wood;
            for (const x of [x0, x1]) s += `<path d="${rectD(x - 0.08, y0 - 1.0, x + 0.08, y0)}" fill="${wd.mid}" stroke="${INK}" stroke-width="${f(lw * 1.2)}"/>` + (level < 2 ? `<path d="${rectD(x - 0.08, y0 - 1.0, x - 0.02, y0)}" fill="${wd.lit}"/>` : "");
            s += `<path d="${rectD(x0 - 0.15, y0 - 0.92, x1 + 0.15, y0 - 0.8)}" fill="${wd.lit}" stroke="${INK}" stroke-width="${f(lw * 1.2)}"/>`;
            if (level === 0) s += `<circle cx="${f((x0 + x1) / 2)}" cy="${f(y0 - 0.7)}" r=".07" fill="none" stroke="${BPAL.iron}" stroke-width=".025"/>`;
        }
        s += weeds(level);
        return doc(close ? cClose : c, s, roof.defs + groof.defs + dormers.map(d => d.roof.defs).join(""));
    }
    const sh = bShadow(c, [[-HW, 0, 0], [HW, 0, 0], [-HW, D, 0], [HW, D, 0], [-E, -ov, eaveZ], [E, -ov, eaveZ], [-E, D + ov, eaveZ], [E, D + ov, eaveZ],
        [-E, RY, ridgeZ], [E, RY, ridgeZ], ...chimneys.flatMap(ch => ch.top3)], [[-HW, HW]]);
    sh.hull.forEach(p => track([p[0] + 0.6, p[1] + 0.6]));
    track([-HW - 1.3 - 0.1, -3.3]);
    const files = { "close.svg": lod(0, true), "lod0.svg": lod(0), "lod1.svg": lod(1), "lod2.svg": lod(2), "shadow.svg": sh.svg };
    canvasCheck("inn", c, track.b);
    writeBuilding(dir, c, CLOSE, files, {
        displayName: "Inn",
        description: "Coaching inn in ink and wash, 20 x 10 m: a stone ground floor with a carriage arch under a jettied timber-framed upper floor with flower boxes, a tall slate roof with three dormers and end chimneys, a gable over the arch, a sun sign, a lantern and a hitching rail.",
        size: { width: 20, depth: 10, height: 13.2 }
    });
}

// An anvil in side view, standing at (x, y) on screen, scaled by k: horn to the west, lit top face.
function bAnvil(x, y, k, level) {
    const { INK, f, P, polyD } = ink, lw = BLD_LW[level], sh = BLD_SH[level];
    const T = (pts) => pts.map(([a, b]) => [x + a * k, y + b * k]);
    const body = `M${P(T([[-0.52, -0.36]])[0])}Q${P(T([[-0.3, -0.42]])[0])} ${P(T([[-0.18, -0.42]])[0])}L${T([[0.38, -0.42], [0.38, -0.31], [0.16, -0.26], [0.13, -0.12], [0.27, -0.06], [0.27, 0], [-0.24, 0], [-0.24, -0.06], [-0.1, -0.12], [-0.13, -0.26]]).map(P).join("L")}Q${P(T([[-0.3, -0.3]])[0])} ${P(T([[-0.52, -0.36]])[0])}Z`;
    const top = polyD(T([[-0.18, -0.42], [0.38, -0.42], [0.4, -0.47], [-0.15, -0.47]]));
    let s = bInk(body, lw, [sh[0] * 0.6, sh[1] * 0.5]) + `<path d="${body}" fill="#3b3734"/>`;
    s += `<path d="${top}" fill="#9a958c" stroke="${INK}" stroke-width="${f(lw)}"/>`;
    if (level < 2) s += `<path d="${polyD(T([[-0.5, -0.36], [-0.18, -0.41], [0.38, -0.41], [0.38, -0.37], [-0.2, -0.37]]))}" fill="#6f6a64"/><path d="${polyD(T([[0.16, -0.26], [0.38, -0.31], [0.38, -0.36], [0.2, -0.33]]))}" fill="#232120"/>`;
    return s;
}

// ---------------------------------------------------------------- SMITHY (2026-12-08)
// A village smithy: a rubble-stone workshop under a hipped roof of wooden shingles, with an open forge shed
// beside it under a low lean-to, the hearth's coals glowing in its shade, bellows and a workbench behind, an
// anvil on a stump and a quench tub at the front, the forge's tall chimney rising through the shed roof, a
// cart wheel against the wall, a horseshoe over the door and a sign painted with an anvil.
function smithyInk(dir) {
    const { INK, f, P, polyD, ringD, scallopRing, hatch, segsD, ellipseD } = ink;
    const c = { upm: 64, w: 968, h: 688, ax: 416, ay: 570 };
    const CLOSE = 2, cClose = closeOf(c, CLOSE);
    const r = rng(74401), r3 = rng(74477), r4 = rng(74443);
    const track = boundsOf();
    // True scale: a 6 x 6 m workshop, eaves at 3.5 m, door 1.0 x 2.2 m; the forge shed 4.75 m wide, its front eave at 2.7 m.
    const X0 = -4.8, X1 = 1.2, D = 6, eaveZ = 3.5, ridgeZ = 6.4, ov = 0.45;
    const FL = [X0 - ov, -ov, eaveZ], FR = [X1 + ov, -ov, eaveZ], BL = [X0 - ov, D + ov, eaveZ], BR = [X1 + ov, D + ov, eaveZ];
    const RL = [-2.7, D / 2, ridgeZ], RR = [-0.9, D / 2, ridgeZ];
    const mat = BPAL.shingle;
    const roof = bRoof(r, r3, [bSlope([BL, FL, RL], "lit"), bSlope([FR, BR, RR], "shade"), bSlope([FL, FR, RR, RL], "mid")], mat,
        { id: "rf", kind: "shingle", gauge: 0.32, tileW: 0.26, zBase: eaveZ, moss: 9, hatchSpacing: 0.15 });
    // the forge shed's lean-to roof, low at the front
    const S0 = 1.15, S1 = 5.9, SD = 3.4, sFront = 2.7, sBack = 3.25;
    const lean = bSlope([[S0, -0.5, sFront], [S1, -0.5, sFront], [S1, SD + 0.2, sBack], [S0, SD + 0.2, sBack]], "mid");
    const lroof = bRoof(r, r3, [lean], mat, { id: "rl", kind: "shingle", gauge: 0.32, tileW: 0.26, zBase: sFront, moss: 5 });
    const leanZ = (Y) => sFront + (Y + 0.5) / (SD + 0.7) * (sBack - sFront);
    const chimney = bChimney(r, { x0: 3.3, x1: 4.25, y: 2.2, zBase: leanZ(2.2), zTop: 7.2, depth: 0.8 });
    for (const p of [...roof.roofD.match(/-?[\d.]+ -?[\d.]+/g)]) track(p.split(" ").map(Number));
    track(P3(4.25, 3.0, 7.2));

    // ---- Workshop wall: rubble stone, a planked door with a horseshoe over it, a shuttered window
    const wallTop = P3(0, -ov, eaveZ)[1] + 0.12;
    const wall = rectD(X0, wallTop, X1, 0);
    const stones = stoneCourses(r, X0, X1, wallTop, 0, 9, 0.26, 0.42, 0.03);
    const quoins = [];
    for (let y = 0, i = 0; y > wallTop + 0.1; y -= 0.38, i++) {
        const top = Math.max(y - 0.36, wallTop), wide = i % 2 ? 0.36 : 0.58;
        quoins.push(polyD([[X0, y], [X0 + wide, y - 0.01], [X0 + wide - 0.01, top], [X0, top]]), polyD([[X1, y], [X1 - wide, y - 0.01], [X1 - wide + 0.01, top], [X1, top]]));
    }
    const lintel = rectD(-2.75, -2.4, -1.45, -2.2);
    // a cart wheel leaning on the wall
    const wh = { cx: 0.45, cy: -0.66, R: 0.62 };
    const spokes = Array.from({ length: 10 }, (_, i) => { const a = i * Math.PI / 5 + 0.15; return `M${P([wh.cx + Math.cos(a) * 0.1, wh.cy + Math.sin(a) * 0.1])}L${P([wh.cx + Math.cos(a) * (wh.R - 0.1), wh.cy + Math.sin(a) * (wh.R - 0.1)])}`; }).join("");
    // ---- The forge shed: back wall and floor in the roof's shade, hearth, bellows, workbench
    const backY = -SD * 0.5;
    const shedBack = stoneCourses(r, X1, 5.5, -2.9, backY, 4, 0.3, 0.4);
    const hx0 = 2.8, hx1 = 4.5, hFront = -0.7, hTop = -1.5, hBack = -2.1;
    const hearthStones = stoneCourses(r, hx0, hx1, hTop, hFront, 3, 0.3, 0.3);
    const coals = ringD(scallopRing(r, { cx: 3.65, cy: -1.8, R: 0.62, sy: 0.38, size: 0.14, height: 0.35, irregular: 0.2 }));
    const coalsHot = ringD(scallopRing(r, { cx: 3.6, cy: -1.82, R: 0.4, sy: 0.38, size: 0.1, height: 0.35, irregular: 0.25 }));
    const coalsCore = ringD(scallopRing(r, { cx: 3.56, cy: -1.84, R: 0.2, sy: 0.4, size: 0.07, height: 0.35, irregular: 0.3 }));
    const lumps = [];
    for (let k = 0; k < 30; k++) { const a = r() * Math.PI * 2, d = Math.sqrt(r()) * 0.55; lumps.push(`<circle cx="${f(3.65 + Math.cos(a) * d)}" cy="${f(-1.8 + Math.sin(a) * d * 0.38)}" r="${f(0.018 + r() * 0.022)}" fill="${d < 0.25 ? BPAL.emberHot : d < 0.42 ? BPAL.ember : BPAL.emberDeep}"/>`); }
    const sparks = [];
    for (let k = 0; k < 14; k++) sparks.push(`<circle cx="${f(3.2 + r3() * 0.9)}" cy="${f(-1.95 - r3() * 0.2)}" r="${f(0.01 + r3() * 0.014)}"/>`);
    const bellows = `M4.65 -1.05L5.25 -1.22Q5.3 -1.4 5.25 -1.55L4.65 -1.62Q4.55 -1.35 4.65 -1.05Z`;
    const interior = rectD(X1, -2.9, 5.5, 0);
    // ---- Front of the shed: anvil on a stump, quench tub, posts, a coal heap outside
    const tub = bBarrel(r3, 4.75, 0.32, 0.36, 0.5, "tb");
    const heap = ringD(scallopRing(r, { cx: 6.25, cy: 0.05, R: 0.55, sy: 0.45, size: 0.16, height: 0.35, irregular: 0.25 }));
    const heapLumps = [];
    for (let k = 0; k < 22; k++) { const a = r() * Math.PI * 2, d = Math.sqrt(r()) * 0.45; heapLumps.push(`<circle cx="${f(6.25 + Math.cos(a) * d)}" cy="${f(0.05 + Math.sin(a) * d * 0.45)}" r="${f(0.03 + r() * 0.04)}"/>`); }
    const anvilEmblem = (cx, cy, level) => bAnvil(cx, cy + 0.17, 0.55, level);
    const weeds = bWeeds(r, [[X0 + 0.1, 0.05, 0.9], [-0.6, 0.05, 0.6], [5.6, 0.3, 0.8]]);
    // ---- Drawing
    function lod(level, close = false) {
        const lw = BLD_LW[level], sh = BLD_SH[level], detail = level === 0, st = BPAL.stone, wd = BPAL.wood;
        let s = bInk(wall, lw, sh) + `<path d="${wall}" fill="${level < 2 ? st.mortar : st.mid}"/>`;
        if (level < 2) {
            s += stonesSvg(stones, st, level, 0.85, 0.06);
            s += `<path d="M${f(X0)} ${f(wallTop)}H-1Q-2.5 -1.2 ${f(X0)} -.8Z" fill="${st.lit}" opacity=".25"/>`;
            s += `<g fill="${st.lit}" stroke="${INK}" stroke-width="${f(level === 0 ? 0.025 : 0.05)}">${quoins.map(d => `<path d="${d}"/>`).join("")}</g>`;
        }
        s += bDoor(r3, { x0: -2.6, x1: -1.6, top: -2.2, planks: 4, pal: wd }, level, close, lw);
        s += `<path d="${lintel}" fill="${wd.mid}" stroke="${INK}" stroke-width="${f(lw)}"/>`;
        if (level < 2) s += `<path d="M-2.22 -2.67A.1 .12 0 1 0 -1.98 -2.67" fill="none" stroke="${INK}" stroke-width=".08"/><path d="M-2.22 -2.67A.1 .12 0 1 0 -1.98 -2.67" fill="none" stroke="${BPAL.ironLit}" stroke-width=".04"/>`;
        s += bWindow({ x: -4.3, y0: -2.2, w: 0.9, h: 1.1, cols: 2, rows: 2, id: "w1", shutters: BPAL.shutter }, level, close, lw);
        s += `<path d="${rectD(X0, wallTop, X1, wallTop + 0.3)}" fill="${mat.deep}" opacity="${level < 2 ? 0.38 : 0.45}"/>`;
        if (detail) s += `<path d="${segsD(hatch(rng(74451), { inside: [[[X0, wallTop], [X1, wallTop], [X1, wallTop + 0.28], [X0, wallTop + 0.28]]], angle: -0.95, spacing: 0.09, drop: 0.25, minLen: 0.05 }))}" stroke="${INK}" stroke-width=".02" opacity=".5"/>`;
        // cart wheel
        s += `<circle cx="${f(wh.cx)}" cy="${f(wh.cy)}" r="${f(wh.R)}" fill="none" stroke="${INK}" stroke-width="${f(0.12 + lw * 2)}"/><circle cx="${f(wh.cx)}" cy="${f(wh.cy)}" r="${f(wh.R)}" fill="none" stroke="${wd.mid}" stroke-width=".12"/>`;
        if (level < 2) s += `<path d="${spokes}" stroke="${INK}" stroke-width="${f(0.06 + lw * 2)}"/><path d="${spokes}" stroke="${wd.lit}" stroke-width=".06"/><circle cx="${f(wh.cx)}" cy="${f(wh.cy)}" r="${f(wh.R)}" fill="none" stroke="${BPAL.iron}" stroke-width=".035" transform="translate(0 .01)"/>`;
        s += `<circle cx="${f(wh.cx)}" cy="${f(wh.cy)}" r=".13" fill="${wd.shade}" stroke="${INK}" stroke-width="${f(lw)}"/>\n`;
        // ---- forge shed interior
        s += `<path d="${interior}" fill="#4f4134"/>`;
        s += `<path d="${rectD(X1, -2.9, 5.5, backY)}" fill="${st.mortar}"/>`;
        if (level < 2) s += stonesSvg(shedBack, st, level, 0.6);
        s += `<path d="M${f(X1)} ${f(backY)}H5.5" stroke="${INK}" stroke-width="${f(lw)}"/>`;
        // workbench with tools against the back wall
        s += `<path d="${rectD(1.55, -1.62, 2.6, -1.12)}" fill="${wd.shade}" stroke="${INK}" stroke-width="${f(lw)}"/><path d="${rectD(1.5, -1.78, 2.65, -1.62)}" fill="${wd.lit}" stroke="${INK}" stroke-width="${f(lw)}"/>`;
        if (level < 2) s += `<path d="M1.7 -1.78L2.0 -1.92M1.85 -1.86H1.92M2.25 -1.78L2.5 -1.95M2.43 -1.98L2.57 -1.9" stroke="${BPAL.iron}" stroke-width=".05"/>`;
        // hearth
        const hearthFront = rectD(hx0, hTop, hx1, hFront);
        s += bInk(hearthFront + rectD(hx0, hBack, hx1, hTop), lw, sh) + `<path d="${hearthFront}" fill="${st.mortar}"/>`;
        if (level < 2) s += stonesSvg(hearthStones, st, level, 0.8);
        s += `<path d="${rectD(hx0, hBack, hx1, hTop)}" fill="${st.lit}" stroke="${INK}" stroke-width="${f(lw)}"/>`;
        s += `<path d="${bellows}" fill="#5a3f2c" stroke="${INK}" stroke-width="${f(lw)}"/>`;
        if (level < 2) s += `<path d="M4.7 -1.25L5.2 -1.33M4.7 -1.42L5.2 -1.44" stroke="${INK}" stroke-width=".02" opacity=".7"/><path d="M5.25 -1.38H5.45" stroke="${BPAL.iron}" stroke-width=".05"/>`;
        // the roof's shade over the shed, lighter only at the front edge
        s += `<path d="${rectD(X1, -2.9, 5.5, -0.35)}" fill="#120d09" opacity="${level < 2 ? 0.42 : 0.5}"/>`;
        // the coals' glow: on the back wall and round the hearth, then the coals themselves
        if (level < 2) for (const [rx, ry, o] of [[1.5, 0.75, 0.1], [1.1, 0.55, 0.12], [0.75, 0.38, 0.14]]) s += `<path d="${ellipseD(3.65, -1.95, rx, ry)}" fill="${BPAL.ember}" opacity="${o}"/>`;
        s += `<path d="${coals}" fill="${level < 2 ? "#2a211b" : BPAL.emberDeep}"/>`;
        if (level < 2) s += `<path d="${coalsHot}" fill="${BPAL.emberDeep}"/><path d="${coalsCore}" fill="${BPAL.ember}"/>`;
        if (detail) s += `<g stroke="${INK}" stroke-width=".008" stroke-opacity=".5">${lumps.join("")}</g><path d="${coals}" fill="none" stroke="${INK}" stroke-width=".02" opacity=".6"/>`;
        else if (level === 1) s += `<path d="${coalsCore}" transform="translate(-.02 0) scale(1)" fill="${BPAL.emberHot}" opacity=".6"/>`;
        if (close) s += `<g fill="${BPAL.emberHot}">${sparks.join("")}</g>`;
        // anvil on its stump and the quench tub, in the light at the front
        s += `<path d="M2.02 .02V-.38A.3 .14 0 0 1 2.62 -.38V.02A.3 .14 0 0 1 2.02 .02Z" fill="${wd.mid}" stroke="${INK}" stroke-width="${f(lw * 1.2)}"/><ellipse cx="2.32" cy="-.38" rx=".3" ry=".14" fill="#b39468" stroke="${INK}" stroke-width="${f(lw)}"/>`;
        if (level < 2) s += `<path d="M2.02 .02V-.38A.3 .14 0 0 0 2.15 -.26V.12A.3 .14 0 0 1 2.02 .02Z" fill="${wd.lit}"/><path d="M2.52 -.28V.1" stroke="${wd.shade}" stroke-width=".12"/>`;
        s += bAnvil(2.3, -0.4, 1.0, level);
        s += tub(level, close);
        s += `<ellipse cx="4.75" cy="-.18" rx=".3" ry=".15" fill="${BPAL.water}"/>`;
        if (level < 2) s += `<path d="M4.55 -.2Q4.7 -.25 4.82 -.21" fill="none" stroke="${BPAL.waterLit}" stroke-width=".03"/><path d="M4.8 -.2L5.15 -.62" stroke="${BPAL.iron}" stroke-width=".04"/>`;
        // posts holding the shed roof
        for (const x of [1.28, 5.42]) {
            const p = rectD(x - 0.1, -2.35, x + 0.1, 0.18);
            s += bInk(p, lw, sh) + `<path d="${p}" fill="${wd.mid}"/>` + (level < 2 ? `<path d="${rectD(x - 0.1, -2.35, x - 0.04, 0.18)}" fill="${wd.lit}"/>` : "");
        }
        if (level < 2) s += `<path d="M1.38 -1.85L1.85 -2.35M5.32 -1.85L4.85 -2.35" stroke="${INK}" stroke-width="${f(0.08 + lw * 2)}"/><path d="M1.38 -1.85L1.85 -2.35M5.32 -1.85L4.85 -2.35" stroke="${wd.mid}" stroke-width=".08"/>`;
        s += "\n";
        // ---- roofs: the shed's lean-to first, the workshop's roof over its end
        s += lroof.paint(level, close);
        const lf = P3(S0, -0.5, sFront);
        const lfascia = rectD(S0, lf[1], S1, lf[1] + 0.14);
        s += bInk(lfascia, lw, sh, 1.5) + `<path d="${lfascia}" fill="${wd.mid}"/>`;
        s += roof.paint(level, close);
        const fa = P3(FL[0], -ov, eaveZ), fb = P3(FR[0], -ov, eaveZ);
        const fascia = rectD(fa[0] + 0.3, fa[1], fb[0] - 0.3, fa[1] + 0.12);
        s += bInk(fascia, lw, sh, 1.5) + `<path d="${fascia}" fill="${wd.mid}"/>`;
        // the forge chimney through the shed roof
        s += chimney.paint(level, close, "rl");
        // ---- sign, coal heap, weeds
        s += bSign({ x: X0, y: -2.5, dir: -1, len: 1.05, bw: 0.82, bh: 0.62, board: { lit: "#a38a64", mid: "#7c6446", shade: "#574530" }, emblem: anvilEmblem }, level, close);
        s += bInk(heap, lw, sh) + `<path d="${heap}" fill="#2c2825"/>`;
        if (level < 2) s += `<g fill="#4a4541">${heapLumps.join("")}</g>`;
        s += weeds(level);
        return doc(close ? cClose : c, s, roof.defs + lroof.defs);
    }
    const sh = bShadow(c, [[X0, 0, 0], [X1, 0, 0], [X0, D, 0], [X1, D, 0], FL, FR, BL, BR, RL, RR, [S1, -0.5, sFront], [S1, SD + 0.2, sBack], [S1, -0.5, 0], [S1, SD, 0], ...chimney.top3], [[X0, X1]]);
    sh.hull.forEach(p => track([p[0] + 0.6, p[1] + 0.6]));
    track([X0 - 1.05 - 0.45, -2.2]);
    const files = { "close.svg": lod(0, true), "lod0.svg": lod(0), "lod1.svg": lod(1), "lod2.svg": lod(2), "shadow.svg": sh.svg };
    canvasCheck("smithy", c, track.b);
    writeBuilding(dir, c, CLOSE, files, {
        displayName: "Smithy",
        description: "Village smithy in ink and wash, 10.7 x 6 m: a rubble-stone workshop under a shingled hip roof and an open forge shed beside it, coals glowing on the hearth, bellows, an anvil on a stump, a quench tub, a tall forge chimney, a cart wheel and an anvil sign.",
        size: { width: 10.7, depth: 6, height: 7.2 }
    });
}

// ---------------------------------------------------------------- WHEAT (2026-12-08)
// A patch of ripe standing wheat, 4 x 3 m and about 1.05 m tall: its top a sea of ears leaning in the wind with
// broad lighter waves through it, ears standing up along its back edge, and the front a face of straw-gold
// stalks darkening toward the ground. The outline is rounded and ragged, so patches brushed side by side or
// scattered over a polygon join into a field.
function wheatInk(dir) {
    const { INK, f, P, polyD, taperStroke } = ink;
    const c = { upm: 64, w: 324, h: 204, ax: 148, ay: 124 };
    const CLOSE = 2, cClose = closeOf(c, CLOSE);
    const r = rng(75501), r3 = rng(75577);
    const track = boundsOf();
    const pal = { pale: "#f3e3a4", lit: "#e4c46d", mid: "#c9a14e", shade: "#9b7a3a", deep: "#6a5329", green: "#8a8c46" };
    const HX = 1.95, HY = 1.4, H = 1.0;
    const nz = ink.ringNoise(r);
    // how far out a plan point lies: 0 at the centre, 1 on the patch's lumpy rim
    const edge = (X, Y) => {
        const k = 1 + 0.12 * nz(Math.atan2(Y / HY, X / HX)), n = 3.2;
        return ((Math.abs(X) / (HX * k)) ** n + (Math.abs(Y) / (HY * k)) ** n) ** (1 / n);
    };
    const wind = (X, Y) => 0.5 + 0.5 * Math.sin(X * 1.7 + Y * 1.1 + 0.6) * Math.cos(X * 0.6 - Y * 1.9);
    const toneOf = (v) => v > 0.8 ? "pale" : v > 0.52 ? "lit" : v > 0.28 ? "mid" : "shade";
    // Tufts: clumps of stalks scattered over the footprint, spaced wider and dropping out toward the rim, so the
    // patch breaks up into separate clumps with ground showing between them at its edges.
    function layout(rr, dMin, dEdge) {
        const pts = [];
        for (let k = 0; k < 9000; k++) {
            const X = (rr() * 2 - 1) * HX * 1.15, Y = (rr() * 2 - 1) * HY * 1.15, e = edge(X, Y);
            if (e > 1 || (e > 0.7 && rr() < (e - 0.7) * 1.7)) continue;
            const d = dMin + (dEdge - dMin) * Math.max(0, e - 0.45) / 0.55;
            if (pts.some(p => Math.hypot(p.X - X, p.Y - Y) < d)) continue;
            pts.push({ X, Y, e });
        }
        return pts.sort((a, b) => b.Y - a.Y);
    }
    // One clump: stalks fanning out of a pinched foot, leaning with the wind, each ending in an ear. Its stalks
    // are lit on the left and shaded on the right; a faint dark core behind them gives the clump some body.
    function tuft(rr, t, o) {
        const h = H * (0.8 + rr() * 0.28) * (1 - 0.2 * Math.max(0, t.e - 0.6));
        const lean = 0.05 + (wind(t.X, t.Y) - 0.5) * 0.14 + (rr() - 0.5) * 0.08;
        const b = P3(t.X, t.Y, 0), w0 = o.w0 * (0.8 + rr() * 0.4), w1 = o.w1 * (0.8 + rr() * 0.4), yTop = b[1] - h * 0.94;
        const core = polyD([[b[0] - w0 * 0.8, b[1]], [b[0] + lean - w1 * 0.55, yTop + 0.12], [b[0] + lean + w1 * 0.55, yTop + 0.12], [b[0] + w0 * 0.8, b[1]]]);
        // the far levels' simple shape: a fan with a ragged top
        const tips = [];
        const nt = Math.max(4, Math.round(w1 * 2 / 0.06));
        for (let i = 0; i <= nt; i++) { const q = i / nt; tips.push([b[0] + lean - w1 + 2 * w1 * q, yTop - Math.sin(Math.PI * q) * 0.05 - (i % 2 ? 0.02 + rr() * 0.08 : 0)]); }
        const fan = polyD([[b[0] - w0, b[1]], ...tips, [b[0] + w0, b[1]]]);
        tips.forEach(track); track(b);
        const v = 0.5 - 0.2 * t.X / HX + 0.3 * (wind(t.X, t.Y) - 0.5) + (rr() - 0.5) * 0.25;
        return { ...t, b, h, lean, w0, w1, yTop, core, fan, tone: v > 0.6 ? "lit" : v > 0.33 ? "mid" : "shade" };
    }
    // a clump's stalks, back ones first, each with its ear
    function stalks(rr, T, n, len) {
        const out = [];
        const order = Array.from({ length: n }, (_, i) => i).sort(() => rr() - 0.5);
        for (const i of order) {
            const q = (i + 0.2 + rr() * 0.6) / n, x0 = T.b[0] + (q - 0.5) * 2 * T.w0, x1 = T.b[0] + T.lean + (q - 0.5) * 2 * T.w1 * 1.1;
            const y1 = T.yTop + 0.08 - rr() * 0.16, cx = (x0 + x1) / 2 + (q - 0.5) * 0.04 + T.lean * 0.3, cy = (T.b[1] + y1) / 2;
            const a = Math.atan2(y1 - cy, x1 - cx) + 0.08 + (rr() - 0.5) * 0.25, L = len * (0.8 + rr() * 0.4);
            const v = 0.55 - 0.2 * T.X / HX + 0.1 * T.Y / HY + 0.4 * (wind(T.X, T.Y) - 0.5) + (q < 0.4 ? 0.15 : q > 0.65 ? -0.15 : 0) + (rr() - 0.5) * 0.3;
            out.push({ d: `M${P([x0, T.b[1]])}Q${P([cx, cy])} ${P([x1, y1])}`, st: q < 0.4 ? "lit" : q > 0.65 ? "shade" : "mid", ear: { p: [x1, y1], a, L, t: toneOf(v) } });
            track([x1 + Math.cos(a) * L, y1 + Math.sin(a) * L]);
        }
        return out;
    }
    function leaves(rr, T) {
        let d = "";
        for (let k = 0; k < 2; k++) {
            if (rr() < 0.4) continue;
            const sg = k ? 1 : -1, x = T.b[0] + sg * T.w0 * 0.5, y = T.b[1] - 0.1 - rr() * 0.15, Lf = 0.22 + rr() * 0.12;
            d += taperStroke([[x, y + 0.08], [x + sg * 0.07, y - Lf * 0.55], [x + sg * 0.2, y - Lf * 0.75]], 0.03, (q) => 1 - q * 0.8);
        }
        return d;
    }
    const spindle = (e, w) => taperStroke([e.p, [e.p[0] + Math.cos(e.a) * e.L * 0.5, e.p[1] + Math.sin(e.a) * e.L * 0.5], [e.p[0] + Math.cos(e.a) * e.L, e.p[1] + Math.sin(e.a) * e.L]], w, (q) => Math.sin(Math.PI * Math.min(1, 0.12 + q * 0.92)) ** 0.55);

    // the detailed levels share one layout (so switching between them doesn't jump); the far levels use fewer,
    // bigger clumps
    const near = layout(r, 0.34, 0.52).map(t => tuft(r, t, { w0: 0.065, w1: 0.2 }));
    for (const T of near) { T.s0 = stalks(r, T, 7, 0.2); T.lv = leaves(r, T); T.sC = stalks(r3, T, 10, 0.19); }
    const far = layout(rng(75533), 0.5, 0.7).map(t => tuft(r, t, { w0: 0.09, w1: 0.28 }));
    for (const T of far) T.s1 = stalks(r, T, 5, 0.26);
    // painted in bands from back to front
    const bands = (list) => { const m = new Map(); for (const T of list) { const k = Math.floor(T.Y / 0.15); if (!m.has(k)) m.set(k, []); m.get(k).push(T); } return [...m.entries()].sort((a, b) => b[0] - a[0]).map(e => e[1]); };
    const nearBands = bands(near), farBands = bands(far);

    // close-up ear: a spindle with its grain rows ticked in, awns streaming from it (defined once, coloured per use)
    let ticks = "", awns = "";
    for (let i = 0; i < 6; i++) {
        const x = 0.22 + i * 0.12, hw = 0.15 * Math.sin(Math.PI * Math.min(1, 0.12 + x * 0.92)) ** 0.55;
        ticks += `M${P([x, 0])}L${P([x - 0.07, -hw * 0.9])}M${P([x, 0])}L${P([x - 0.07, hw * 0.9])}`;
        awns += `M${P([x, -hw * 0.8])}L${P([x + 0.55, -hw * 0.8 - 0.12])}M${P([x + 0.03, hw * 0.8])}L${P([x + 0.58, hw * 0.8 + 0.1])}`;
    }
    const unit = taperStroke([[0, 0], [0.5, 0], [1, 0]], 0.3, (q) => Math.sin(Math.PI * Math.min(1, 0.12 + q * 0.92)) ** 0.55);
    const closeDefs = `<g id="ea"><path d="${awns}" fill="none" stroke="#d2b976" stroke-width=".025" opacity=".55"/><path d="${unit}" stroke="${INK}" stroke-width=".04" stroke-opacity=".5"/><path d="${ticks}" fill="none" stroke="${INK}" stroke-width=".03" opacity=".25"/></g>`;
    const earFill = { pale: pal.pale, lit: pal.lit, mid: pal.mid, shade: pal.shade };
    const stalkCol = { lit: pal.lit, mid: pal.mid, shade: pal.shade };
    const fanFill = { lit: pal.lit, mid: pal.mid, shade: pal.shade };

    function lod(level, close = false) {
        const list = level === 0 ? near : far;
        // stalk width and the ink showing either side of it, per level
        const sw = close ? 0.018 : level === 0 ? 0.024 : 0.042, iw = close ? 0.016 : level === 0 ? 0.02 : 0.032;
        let s = "";
        // each clump's shadow on the ground at its foot
        if (level < 2) s += `<path d="${list.map(T => ink.ellipseD(T.b[0] + 0.12, T.b[1] + 0.02, 0.2, 0.06)).join("")}" fill="#000" opacity=".09"/>`;
        if (level === 2) {
            // far away: each clump a simple fan, inked as one silhouette
            s += `<path d="${far.map(T => T.fan).join("")}" fill="${INK}" stroke="${INK}" stroke-width="${f(SMALL_LW[2] * 0.9)}"/>`;
            for (const band of farBands) for (const t of ["lit", "mid", "shade"]) { const g = band.filter(T => T.tone === t); if (g.length) s += `<path d="${g.map(T => T.fan).join("")}" fill="${fanFill[t]}"/>`; }
            return doc(c, s, "");
        }
        for (const band of level === 0 ? nearBands : farBands) {
            const sts = band.flatMap(T => close ? T.sC : level === 0 ? T.s0 : T.s1);
            s += `<path d="${band.map(T => T.core).join("")}" fill="${pal.deep}" opacity=".45"/>`;
            if (level === 0) { const lv = band.map(T => T.lv).join(""); if (lv) s += `<path d="${lv}" fill="${pal.green}" stroke="${INK}" stroke-width=".008" stroke-opacity=".5"/>`; }
            s += `<path d="${sts.map(x => x.d).join("")}" fill="none" stroke="${INK}" stroke-width="${f(sw + iw)}" stroke-linecap="round"/>`;
            for (const t of ["shade", "mid", "lit"]) { const d = sts.filter(x => x.st === t).map(x => x.d).join(""); if (d) s += `<path d="${d}" fill="none" stroke="${stalkCol[t]}" stroke-width="${f(sw)}" stroke-linecap="round"/>`; }
            const es = sts.map(x => x.ear);
            if (close) {
                for (const t of ["shade", "mid", "lit", "pale"]) {
                    const u = es.filter(e => e.t === t).map(e => ink.useAt("ea", e.p[0], e.p[1], e.a, e.L)).join("");
                    if (u) s += `<g fill="${earFill[t]}">${u}</g>`;
                }
            } else {
                const w = level === 0 ? 0.055 : 0.08;
                s += `<path d="${es.map(e => spindle(e, w)).join("")}" fill="${INK}" stroke="${INK}" stroke-width="${f(iw)}"/>`;
                for (const t of ["shade", "mid", "lit", "pale"]) { const d = es.filter(e => e.t === t).map(e => spindle(e, w)).join(""); if (d) s += `<path d="${d}" fill="${earFill[t]}"/>`; }
            }
            s += "\n";
        }
        return doc(close ? cClose : c, s, close ? closeDefs : "");
    }
    function shadow() {
        const pts = [...near.map(T => SUN3(T.X, T.Y, T.h)), ...near.map(T => SUN3(T.X, T.Y, 0))];
        const h = hull2(pts);
        h.forEach(p => track([p[0] + 0.3, p[1] + 0.3]));
        return doc(c, softShadow(polyD(h), 0.3, [0.24, 0.18, 0.12, 0.07, 0.03], 0.07), AG_DEFS);
    }
    const files = { "close.svg": lod(0, true), "lod0.svg": lod(0), "lod1.svg": lod(1), "lod2.svg": lod(2), "shadow.svg": shadow() };
    canvasCheck("wheat", c, track.b);
    writeTree(dir, c, CLOSE, files, {
        displayName: "Wheat",
        description: "Patch of ripe standing wheat in ink and wash: about 4 x 3 m and 1 m tall, loose clumps of straw-gold stalks fanning from the ground, each stalk ending in an ear leaning a little in the wind, thinning out to separate clumps at the edge. Brush or fill side by side for a field.",
        size: { width: 4, depth: 3, height: 1.1 }
    }, [200, 80, 24]);
}

// ---------------------------------------------------------------- PUMPKIN PATCH (2026-12-08)
// A pumpkin patch on a bed of dark soil: big lobed leaves on stalks over trailing vines, a few yellow blossoms,
// and ribbed pumpkins of different sizes (orange, one green, one pale) lying among them.
function pumpkinInk(dir) {
    const { INK, f, P, polyD, mix, scallopRing, ringD, ringPoly, taperStroke, ellipseD, bezier, hatch, segsD } = ink;
    const c = { upm: 64, w: 288, h: 136, ax: 128, ay: 64 };
    const CLOSE = 2, cClose = closeOf(c, CLOSE);
    const r = rng(76601), r3 = rng(76677);
    const track = boundsOf();
    const pal = {
        soil: "#6b5238", soilDark: "#4b3926", soilLit: "#8a6d4d",
        leafDeep: "#2f4424", leafShade: "#46632f", leaf: "#5f7f39", leafLit: "#88a24d", vein: "#a9bd6e", vine: "#5b7432",
        orange: { lit: "#e8a04a", mid: "#c9772d", shade: "#92521f", deep: "#653615" },
        green: { lit: "#9aa75a", mid: "#6e7d3b", shade: "#4b5829", deep: "#33401c" },
        cream: { lit: "#f0e4c2", mid: "#d6c597", shade: "#a8966a", deep: "#7a6a47" },
        stem: "#6e6a33", flower: "#f0bf3a", flowerShade: "#c98d22"
    };
    const G = (X, Y) => [X, -0.5 * Y]; // ground plane
    // soil bed
    const bed = scallopRing(r, { cx: 0, cy: 0, R: 1.75, sy: 0.36, size: 0.3, height: 0.15, irregular: 0.18 });
    const bedD = ringD(bed);
    ringPoly(bed).forEach(track);
    const clods = [];
    for (let k = 0; k < 40; k++) { const a = r() * TAU, d = Math.sqrt(r()) * 1.6; clods.push([Math.cos(a) * d, Math.sin(a) * d * 0.34, 0.02 + r() * 0.03]); }
    // vines from the crown out along the ground
    const vines = [[0.1, 0.05, -1.5, 0.25], [0.1, 0.05, 1.55, -0.1], [0.1, 0.05, -0.5, 0.5], [0.1, 0.05, 0.9, 0.5], [0.1, 0.05, 0.2, -0.55]].map(([x0, y0, x1, y1]) => {
        const m = [(x0 + x1) / 2 + (r() - 0.5) * 0.4, (y0 + y1) / 2 + (r() - 0.5) * 0.2];
        return bezier([x0, y0], [m[0] - 0.2, m[1] + 0.1], [m[0] + 0.2, m[1] - 0.1], [x1, y1], 10);
    });
    const vineD = vines.map(v => taperStroke(v, 0.04, (t) => 1 - t * 0.6)).join("");
    // leaves: palmate, five shallow lobes, serrated; each on a stalk, tilted toward the sky
    const leafShape = (rr, cx, cy, R, rot) => {
        const pts = [];
        for (let i = 0; i < 40; i++) {
            const th = i / 40 * TAU, lobe = 0.7 + 0.3 * Math.abs(Math.cos(2.5 * (th - Math.PI / 2))) ** 1.5, notch = 1 - 0.4 * Math.exp(-((Math.cos(th - Math.PI / 2) - 1) ** 2) * 40);
            const rad = R * lobe * notch * (1 + (rr() - 0.5) * 0.05), a = th + rot;
            pts.push([cx + Math.cos(a) * rad, cy + Math.sin(a) * rad * 0.62]);
        }
        return pts;
    };
    const leafSpec = [];
    for (const v of vines) for (const t of [0.3, 0.6, 0.9]) { const p = v[Math.round(t * 10)]; leafSpec.push([p[0] + (r() - 0.5) * 0.15, p[1] + (r() - 0.5) * 0.1]); }
    leafSpec.push([-0.2, 0.3], [0.45, 0.32], [-0.9, -0.15], [0.95, 0.15], [-0.5, -0.75], [0.75, -0.65], [-1.35, -0.3]);
    const leaves = leafSpec.map(([X, Y]) => {
        const Z = 0.22 + r() * 0.22, R = 0.2 + r() * 0.11, rot = (r() - 0.5) * 0.7;
        const base = G(X, Y), ctr = [base[0] + (r() - 0.5) * 0.06, base[1] - Z];
        const poly = leafShape(r, ctr[0], ctr[1], R, rot);
        const ring = scallopAlong(r, poly, { size: 0.045, height: 0.28, jitter: 0.006 });
        const tilt = r() - 0.5 + rot * 0.6;
        const tone = tilt < -0.15 ? "lit" : tilt > 0.25 ? "shade" : "mid";
        const stalk = taperStroke([base, [base[0] + (ctr[0] - base[0]) * 0.5 + 0.02, base[1] + (ctr[1] - base[1]) * 0.5], [ctr[0], ctr[1] + R * 0.5]], 0.03, () => 1);
        const veins = Array.from({ length: 5 }, (_, i) => { const a = -Math.PI / 2 + (i - 2) * 0.62 + rot, L = R * 0.8; return `M${P([ctr[0], ctr[1] + R * 0.3])}L${P([ctr[0] + Math.cos(a) * L, ctr[1] + R * 0.3 + Math.sin(a) * L * 0.62])}`; }).join("");
        const litPatch = ringD(scallopAlong(r, poly.map(p => [ctr[0] - 0.03 + (p[0] - ctr[0]) * 0.62, ctr[1] - 0.025 + (p[1] - ctr[1]) * 0.62]), { size: 0.06, height: 0.25 }));
        ringPoly(ring).forEach(track);
        return { Y, d: ringD(ring), poly: ringPoly(ring), tone, stalk, veins, litPatch, ctr, R, Z };
    });
    // pumpkins: [X, Y, R, palette]
    const pumpkins = [[-0.7, -0.2, 0.34, "orange"], [0.6, 0.05, 0.4, "orange"], [0.05, -0.75, 0.27, "orange"], [-1.2, 0.45, 0.22, "green"], [1.2, -0.55, 0.21, "cream"], [-0.15, 0.7, 0.2, "orange"]].map(([X, Y, R, k]) => {
        const base = G(X, Y), rx = R, ry = R * 0.74, cx = base[0], cy = base[1] - ry * 0.92;
        const body = ellipseD(cx, cy, rx, ry);
        const ribs = [-2, -1, 0, 1, 2].map(j => `M${P([cx, cy - ry * 0.78])}Q${P([cx + j * rx * 0.55, cy])} ${P([cx + j * rx * 0.1, cy + ry * 0.96])}`).join("");
        const lit = ellipseD(cx - rx * 0.42, cy - ry * 0.05, rx * 0.42, ry * 0.88), shade = ellipseD(cx + rx * 0.5, cy + ry * 0.05, rx * 0.45, ry * 0.9);
        const stem = taperStroke([[cx, cy - ry * 0.72], [cx + 0.02, cy - ry * 0.72 - 0.06], [cx + 0.07 * (r() < 0.5 ? -1 : 1), cy - ry * 0.72 - 0.11]], 0.05, (t) => 1 - t * 0.4);
        [[cx - rx, cy - ry], [cx + rx, cy + ry]].forEach(track);
        return { Y, X, R, k, cx, cy, rx, ry, body, ribs, lit, shade, stem, glint: `M${P([cx - rx * 0.62, cy - ry * 0.25])}Q${P([cx - rx * 0.55, cy - ry * 0.6])} ${P([cx - rx * 0.3, cy - ry * 0.72])}` };
    });
    // a few blossoms: five-pointed yellow trumpets
    const blossoms = [[-0.45, 0.1], [1.0, 0.32], [0.35, -0.4]].map(([X, Y]) => {
        const p = G(X, Y), cy = p[1] - 0.18;
        let d = "";
        for (let i = 0; i < 5; i++) { const a = i * TAU / 5 - Math.PI / 2; d += `${i ? "L" : "M"}${P([p[0] + Math.cos(a) * 0.07, cy + Math.sin(a) * 0.05])}L${P([p[0] + Math.cos(a + TAU / 10) * 0.035, cy + Math.sin(a + TAU / 10) * 0.025])}`; }
        return { Y, d: d + "Z", cx: p[0], cy };
    });
    // close-up: curling tendrils and straw mulch on the soil
    const tendrils = [];
    for (const v of vines) for (const t of [0.45, 0.8]) {
        const p = v[Math.round(t * 10)], pts = [];
        for (let i = 0; i <= 14; i++) { const a = i * 0.7, rad = 0.07 * (1 - i / 16); pts.push([p[0] + 0.05 + Math.cos(a) * rad + i * 0.004, p[1] - 0.03 + Math.sin(a) * rad * 0.6]); }
        tendrils.push("M" + pts.map(P).join("L"));
    }
    const mulch = [];
    for (let k = 0; k < 70; k++) { const a = r3() * TAU, d = Math.sqrt(r3()) * 1.6, x = Math.cos(a) * d, y = Math.sin(a) * d * 0.34, b = r3() * Math.PI, L = 0.04 + r3() * 0.05; mulch.push(`M${P([x - Math.cos(b) * L, y - Math.sin(b) * L * 0.5])}L${P([x + Math.cos(b) * L, y + Math.sin(b) * L * 0.5])}`); }
    const items = [...leaves.map(l => ({ Y: l.Y, kind: "leaf", o: l })), ...pumpkins.map(p => ({ Y: p.Y - 0.12, kind: "pumpkin", o: p })), ...blossoms.map(b => ({ Y: b.Y - 0.05, kind: "flower", o: b }))].sort((a, b) => b.Y - a.Y);

    function lod(level, close = false) {
        const lw = SMALL_LW[level] * 0.7, sh = SMALL_SH[level];
        const tr = (v) => `translate(${f(v[0])} ${f(v[1])})`;
        let s = `<path d="${bedD}" fill="${pal.soil}" stroke="${INK}" stroke-width="${f(lw)}" stroke-opacity=".5"/>`;
        if (level < 2) s += `<path d="${ringD(scallopRing(rng(76611), { cx: 0.25, cy: 0.06, R: 1.35, sy: 0.3, size: 0.3, height: 0.15, irregular: 0.25 }))}" fill="${pal.soilDark}" opacity=".5"/>`;
        if (level === 0) s += `<g fill="${pal.soilLit}">${clods.map(([x, y, rr]) => `<ellipse cx="${f(x)}" cy="${f(y)}" rx="${f(rr * 1.4)}" ry="${f(rr)}"/>`).join("")}</g>`;
        if (close) s += `<path d="${mulch.join("")}" stroke="#c7ad73" stroke-width=".012" opacity=".8"/>`;
        s += `<path d="${vineD}" fill="${pal.vine}" stroke="${INK}" stroke-width="${f(lw * 0.6)}"/>`;
        if (close) s += `<path d="${tendrils.join("")}" fill="none" stroke="${pal.vine}" stroke-width=".012"/>`;
        const leafFill = { lit: pal.leafLit, mid: pal.leaf, shade: pal.leafShade };
        for (const it of items) {
            const o = it.o;
            if (it.kind === "leaf") {
                if (level === 2 && o.R < 0.24) continue;
                if (level < 2) s += `<path d="${o.stalk}" fill="${pal.vine}" stroke="${INK}" stroke-width="${f(lw * 0.5)}"/>`;
                s += `<path d="${o.d}" fill="${INK}" stroke="${INK}" stroke-width="${f(lw * 2)}"/><path d="${o.d}" transform="${tr([sh[0] * 0.6, sh[1] * 0.6])}" fill="${INK}"/>`;
                s += `<path d="${o.d}" fill="${leafFill[o.tone]}"/>`;
                if (level < 2) s += `<path d="${o.litPatch}" fill="${o.tone === "shade" ? pal.leaf : pal.leafLit}" opacity="${o.tone === "lit" ? 0.5 : 0.45}"/>`;
                if (level === 0) s += `<path d="${o.veins}" stroke="${o.tone === "shade" ? pal.leafLit : pal.vein}" stroke-width="${close ? ".01" : ".014"}" opacity=".8"/>`;
                if (level === 0 && o.tone === "shade") s += `<path d="${segsD(hatch(rng(Math.round(o.ctr[0] * 999) + 7), { inside: [o.poly], angle: -0.95, spacing: close ? 0.025 : 0.04, drop: 0.3, minLen: 0.03 }))}" stroke="${INK}" stroke-width=".01" opacity=".45"/>`;
            } else if (it.kind === "pumpkin") {
                const pk = pal[o.k];
                s += `<ellipse cx="${f(o.cx + 0.03)}" cy="${f(o.cy + o.ry * 0.85)}" rx="${f(o.rx * 0.95)}" ry="${f(o.ry * 0.3)}" fill="#000" opacity=".3"/>`;
                s += `<path d="${o.body}" fill="${INK}" stroke="${INK}" stroke-width="${f(lw * 2.2)}"/><path d="${o.body}" transform="${tr([sh[0] * 0.7, sh[1] * 0.7])}" fill="${INK}"/><path d="${o.body}" fill="${pk.mid}"/>`;
                if (level < 2) {
                    s += `<clipPath id="pk${pumpkins.indexOf(o)}"><path d="${o.body}"/></clipPath><g clip-path="url(#pk${pumpkins.indexOf(o)})"><path d="${o.lit}" fill="${pk.lit}"/><path d="${o.shade}" fill="${pk.shade}"/></g>`;
                    s += `<path d="${o.ribs}" fill="none" stroke="${pk.deep}" stroke-width="${level === 0 ? ".018" : ".03"}" opacity=".8"/>`;
                    if (level === 0) s += `<path d="${o.glint}" fill="none" stroke="#fff3d6" stroke-width=".02" opacity=".7"/>`;
                }
                s += `<ellipse cx="${f(o.cx)}" cy="${f(o.cy - o.ry * 0.74)}" rx="${f(o.rx * 0.18)}" ry="${f(o.ry * 0.08)}" fill="${pk.deep}"/>`;
                s += `<path d="${o.stem}" fill="${pal.stem}" stroke="${INK}" stroke-width="${f(lw * 0.7)}"/>`;
            } else if (level < 2) {
                s += `<path d="${o.d}" fill="${pal.flower}" stroke="${INK}" stroke-width="${f(lw * 0.6)}"/><circle cx="${f(o.cx + 0.008)}" cy="${f(o.cy + 0.006)}" r=".018" fill="${pal.flowerShade}"/>`;
            }
        }
        return doc(close ? cClose : c, s + "\n");
    }
    function shadow() {
        let d = "";
        for (const l of leaves) { const p = SUN3(l.ctr[0], -2 * (l.ctr[1] + l.Z), l.Z); d += ellipseD(p[0], p[1], l.R * 0.9, l.R * 0.5); track([p[0] + l.R + 0.15, p[1] + l.R * 0.5 + 0.15]); }
        for (const pk of pumpkins) { const p = SUN3(pk.X, pk.Y, pk.ry); d += ellipseD(p[0], p[1], pk.rx * 1.05, pk.ry * 0.7); track([p[0] + pk.rx + 0.15, p[1] + pk.ry + 0.15]); }
        return doc(c, softShadow(d, 0.36, [0.14, 0.1, 0.06, 0.03], 0.08), AG_DEFS);
    }
    const files = { "close.svg": lod(0, true), "lod0.svg": lod(0), "lod1.svg": lod(1), "lod2.svg": lod(2), "shadow.svg": shadow() };
    canvasCheck("pumpkin-patch", c, track.b);
    writeTree(dir, c, CLOSE, files, {
        displayName: "Pumpkin Patch",
        description: "Pumpkin patch in ink and wash: a bed of dark soil, big lobed leaves on stalks over trailing vines, yellow blossoms, and ribbed pumpkins (orange, one green, one pale) lying among them.",
        size: { width: 3.5, depth: 2.5, height: 0.6 }
    }, [160, 64, 20]);
}

// ---------------------------------------------------------------- VILLAGE AND FARM KIT (2026-12-11)
// Shared by the market stall, gallows, watchtower, arena, barn, silo, windmill, watermill, stable and scarecrow.
// All at true scale in meters (Decisions Log 2026-12-09), drawn with the building kit above.

// A soft ground shadow from several screen polygons (already thrown by SUN3): one path, so overlaps never
// double, with faint strokes round it for the soft edge. foot = dark contact strips [[x0, x1, y]].
// blur = the widest soft stroke (m); smaller for small objects.
function shadowDoc(c, polys, foot = [], { blur = 0.6, core = 0.45, wrap = "" } = {}) {
    const { f, polyD, clockwise } = ink;
    const d = polys.filter(p => p.length > 2).map(p => polyD(clockwise(p))).join("");
    let s = `<g fill="#000" stroke="#000" stroke-linejoin="round">`;
    for (let i = 0; i < 10; i++) s += `<path d="${d}" opacity=".08" stroke-width="${f(blur * (1 - i / 10))}"/>`;
    s += `<path d="${d}" opacity="${core}" stroke="none"/></g>\n`;
    for (const [x0, x1, y = 0, hgt = 0.3] of foot) s += `<rect x="${f(x0 - 0.05)}" y="${f(y - hgt * 0.4)}" width="${f(x1 - x0 + 0.15)}" height="${f(hgt)}" rx="${f(hgt * 0.45)}" fill="#000" opacity=".5"/>`;
    return doc(c, wrap ? `<g transform="${wrap}">${s}</g>` : s);
}
const sunHull = (pts3) => hull2(pts3.map(p => SUN3(...p)));
const sunPoly = (pts3) => pts3.map(p => SUN3(...p));
// A box's three visible faces (front, top, and the lit west or shaded east side is edge-on, so none) as screen
// polygons: front = the south face, top = the lid. x0..x1 east-west, y0..y1 north, z0..z1 up.
const boxFaces = (x0, x1, y0, y1, z0, z1) => ({
    front: [P3(x0, y0, z0), P3(x1, y0, z0), P3(x1, y0, z1), P3(x0, y0, z1)],
    top: [P3(x0, y0, z1), P3(x1, y0, z1), P3(x1, y1, z1), P3(x0, y1, z1)]
});
// Tone from how far a surface turns west (+1, lit) or east (-1, shade); south-facing is mid.
const toneOf = (t, lit = 0.38, shade = -0.3) => t > lit ? "lit" : t < shade ? "shade" : "mid";
// A surface of revolution about a vertical axis at plan point (cx, cy): profile = [[r, z], ...] from the bottom
// up. Returns the patches that face the camera (for a convex shape they cover its whole silhouette), each with
// its screen polygon, its tone value t (-cos of its plan angle: +1 west, -1 east), and its ring/segment index.
function revolve(profile, cx, cy, n = 48, pj = P3) {
    const out = [];
    for (let i = 0; i + 1 < profile.length; i++) {
        const [r0, z0] = profile[i], [r1, z1] = profile[i + 1], dr = r1 - r0, dz = z1 - z0;
        for (let j = 0; j < n; j++) {
            const a0 = j / n * TAU, a1 = (j + 1) / n * TAU, am = (a0 + a1) / 2;
            if (-Math.sin(am) * dz - dr <= 1e-6) continue;
            const pts = [[r0, z0, a0], [r0, z0, a1], [r1, z1, a1], [r1, z1, a0]].map(([rr, z, a]) => pj(cx + rr * Math.cos(a), cy + rr * Math.sin(a), z));
            out.push({ poly: pts, t: -Math.cos(am), i, j, a0, a1, am });
        }
    }
    return out;
}
// Points along a horizontal ring (plan center cx, cy; radius rr; height z) between plan angles a0..a1.
const ringArc = (cx, cy, rr, z, a0, a1, n = 24, pj = P3) => Array.from({ length: n + 1 }, (_, k) => { const a = a0 + (a1 - a0) * k / n; return pj(cx + rr * Math.cos(a), cy + rr * Math.sin(a), z); });
// Stones laid in courses round a cylinder (or a cone frustum: radius rAt(z)), on its front half only.
// Returns [{ d, tone, t }] where t is the stone's west-east tone value.
function roundStones(rr, cx, cy, rAt, z0, z1, rows, { len = 0.55, lenRand = 0.35, gap = 0.03, a0 = Math.PI, a1 = TAU } = {}) {
    const { P } = ink, out = [], rowH = (z1 - z0) / rows;
    for (let row = 0; row < rows; row++) {
        const zb = z0 + row * rowH + gap, zt = z0 + (row + 1) * rowH - gap;
        const R = rAt((zb + zt) / 2);
        let a = a0 + (row % 2 ? len / R * 0.5 : 0) - len / R;
        while (a < a1) {
            const da = (len + rr() * lenRand) / R, s0 = Math.max(a0, a + gap / R), s1 = Math.min(a1, a + da - gap / R);
            if (s1 - s0 > 0.02) {
                const top = ringArc(cx, cy, rAt(zt), zt, s0, s1, 4), bot = ringArc(cx, cy, rAt(zb), zb, s1, s0, 4);
                out.push({ d: "M" + [...top, ...bot].map(P).join("L") + "Z", tone: rr(), t: -Math.cos((s0 + s1) / 2) });
            }
            a += da;
        }
    }
    return out;
}
// Stones toned by the side they face plus a random spread, merged into five fills.
function roundStonesSvg(list, pal, level, k = 0.55) {
    const buckets = [[], [], [], [], []];
    for (const st of list) buckets[Math.min(4, Math.max(0, Math.floor((0.5 + st.t * 0.42 + (st.tone - 0.5) * k) * 5)))].push(st.d);
    return `<g${level === 0 ? ` stroke="${ink.INK}" stroke-width=".018"` : ""}>` + buckets.map((b, i) => b.length ? `<path d="${b.join("")}" fill="${mix(pal.shade, pal.lit, (i + 0.5) / 5)}"/>` : "").join("") + "</g>";
}
// A crow perched or standing at (x, y) (feet), facing west (dir -1) or east, k = scale (1 = a 0.45 m bird).
function bCrow(x, y, dir, k, level, LW = BLD_LW) {
    const { INK, f, P } = ink, T = (pts) => pts.map(([a, b]) => P([x + a * k * dir, y + b * k])).join("L");
    const body = `M${T([[-0.2, -0.17], [-0.12, -0.23], [0.02, -0.21], [0.16, -0.14], [0.3, -0.1], [0.34, -0.07], [0.22, -0.07], [0.06, -0.05], [-0.08, -0.06], [-0.16, -0.1]])}Z`;
    const head = `M${T([[-0.12, -0.21], [-0.17, -0.28], [-0.23, -0.29], [-0.3, -0.26], [-0.23, -0.24], [-0.19, -0.18]])}Z`;
    let s = `<path d="${body}${head}" fill="#2b2724" stroke="${INK}" stroke-width="${f(LW[level] * 0.6)}"/>`;
    s += `<path d="M${T([[-0.02, -0.06], [-0.03, 0]])}M${T([[0.06, -0.05], [0.07, 0]])}" stroke="${INK}" stroke-width="${f(0.018 * k + LW[level] * 0.3)}"/>`;
    if (level < 2) s += `<path d="M${T([[-0.06, -0.2], [0.08, -0.19], [0.2, -0.13]])}" fill="none" stroke="#5a5550" stroke-width="${f(0.03 * k)}"/><circle cx="${f(x - 0.2 * k * dir)}" cy="${f(y - 0.265 * k)}" r="${f(0.012 * k + 0.004)}" fill="#c9c2b0"/>`;
    return s;
}
// A sack of grain or meal: a lumpy burlap bag standing at (x, y), tied at the top. h = height.
function bSack(rr, x, y, w, h, level, pal = { lit: "#cdb487", mid: "#ad9467", shade: "#7d6a49" }) {
    const { INK, f, P } = ink, lw = BLD_LW[level], sh = BLD_SH[level];
    const body = `M${P([x - w * 0.5, y])}Q${P([x - w * 0.62, y - h * 0.55])} ${P([x - w * 0.18, y - h * 0.86])}L${P([x - w * 0.1, y - h])}L${P([x + w * 0.12, y - h * 0.98])}L${P([x + w * 0.2, y - h * 0.84])}Q${P([x + w * 0.62, y - h * 0.5])} ${P([x + w * 0.5, y])}Q${P([x, y + h * 0.06])} ${P([x - w * 0.5, y])}Z`;
    let s = bInk(body, lw, [sh[0] * 0.6, sh[1] * 0.5]) + `<path d="${body}" fill="${pal.mid}"/>`;
    if (level < 2) s += `<path d="M${P([x - w * 0.48, y - h * 0.05])}Q${P([x - w * 0.56, y - h * 0.5])} ${P([x - w * 0.18, y - h * 0.82])}L${P([x - w * 0.12, y - h * 0.6])}Q${P([x - w * 0.3, y - h * 0.3])} ${P([x - w * 0.2, y])}Z" fill="${pal.lit}"/><path d="M${P([x + w * 0.22, y - h * 0.02])}Q${P([x + w * 0.38, y - h * 0.45])} ${P([x + w * 0.16, y - h * 0.8])}Q${P([x + w * 0.58, y - h * 0.48])} ${P([x + w * 0.48, y - h * 0.02])}Z" fill="${pal.shade}"/>`;
    s += `<path d="M${P([x - w * 0.2, y - h * 0.83])}H${f(x + w * 0.22)}" stroke="#6b5636" stroke-width="${f(0.035 + lw)}"/>`;
    if (level === 0) s += `<path d="M${P([x - w * 0.05, y - h * 0.2])}Q${P([x + w * 0.05, y - h * 0.45])} ${P([x - w * 0.02, y - h * 0.7])}M${P([x + w * 0.3, y - h * 0.15])}Q${P([x + w * 0.36, y - h * 0.4])} ${P([x + w * 0.25, y - h * 0.6])}" fill="none" stroke="${INK}" stroke-width=".014" opacity=".5"/>`;
    return s;
}
// A small hay bale (a rectangular block seen from the high front): straw ends on the front, a lit top, two twine bands.
function bBale(rr, x0, x1, yFoot, h, depth, level) {
    const { INK, f, P, taperStroke } = ink, lw = BLD_LW[level], sh = BLD_SH[level], th = BPAL.thatch;
    const front = rectD(x0, yFoot - h, x1, yFoot), top = rectD(x0, yFoot - h - depth * 0.5, x1, yFoot - h);
    let s = bInk(front + top, lw, sh) + `<path d="${front}" fill="${th.mid}"/><path d="${top}" fill="${th.lit}"/>`;
    if (level < 2) {
        s += `<path d="M${f(x0 + (x1 - x0) * 0.3)} ${f(yFoot - h - depth * 0.5)}V${f(yFoot)}M${f(x0 + (x1 - x0) * 0.7)} ${f(yFoot - h - depth * 0.5)}V${f(yFoot)}" stroke="#6b4f2a" stroke-width="${level === 0 ? ".025" : ".04"}"/>`;
        s += `<path d="${rectD(x1 - (x1 - x0) * 0.22, yFoot - h, x1, yFoot)}" fill="${th.shade}" opacity=".6"/>`;
    }
    if (level === 0) {
        let st = "";
        for (let k = 0; k < Math.round((x1 - x0) * 22); k++) { const x = x0 + 0.03 + rr() * (x1 - x0 - 0.06), y = yFoot - 0.04 - rr() * (h - 0.08); st += taperStroke([[x, y], [x + (rr() - 0.5) * 0.06, y + 0.04 + rr() * 0.04]], 0.016); }
        s += `<path d="${st}" fill="${th.deep}" opacity=".55"/>`;
    }
    return s;
}

// ---------------------------------------------------------------- MARKET STALL (2026-12-11)
// A market stall, 3 x 2 m at true scale: a striped canvas awning on four posts, sagging between its rafters, a
// dagged valance along the front; under it a counter (0.9 m) draped with a cloth, baskets of apples and pears,
// cabbages and loaves on it, a crate of carrots and a sack in front.
function marketStallInk(dir) {
    const { INK, f, P, polyD, ringD, scallopRing, hatch, segsD, taperStroke, ellipseD } = ink;
    const c = { upm: 64, w: 368, h: 352, ax: 124, ay: 260 };
    const CLOSE = 2, cClose = closeOf(c, CLOSE);
    const r = rng(76601), r3 = rng(76677);
    const track = boundsOf();
    const CX0 = -1.65, CX1 = 1.65, FY = -0.45, FZ = 2.15, BY = 2.15, BZ = 2.75;
    const red = { lit: "#c46a55", mid: "#a8473a", shade: "#7a3329" }, cream = { lit: "#f0e6cc", mid: "#ded0ac", shade: "#b3a382" };
    const cloth = { lit: "#c9a44f", mid: "#a9853a", shade: "#7c5f28" };
    const wd = BPAL.wood;
    // the canvas: 12 stripes, three bays between rafters; it sags in each bay, so the bay's west half turns a
    // little east (darker) and its east half a little west (lighter)
    const NS = 12, sw = (CX1 - CX0) / NS;
    const sagF = (x) => 0.08 * Math.sin(Math.PI * (((x - CX0) / ((CX1 - CX0) / 3)) % 1));
    const sagB = (x) => 0.35 * sagF(x);
    const front = (x) => { const p = P3(x, FY, FZ); return [p[0], p[1] + sagF(x)]; };
    const back = (x) => { const p = P3(x, BY, BZ); return [p[0], p[1] + sagB(x)]; };
    const stripes = [];
    for (let k = 0; k < NS; k++) {
        const xa = CX0 + k * sw, xb = xa + sw, xs = [0, 0.5, 1].map(t => xa + sw * t);
        const pts = [...xs.map(front), ...xs.slice().reverse().map(back)];
        const u = ((k % 4) + 0.5) / 4;
        stripes.push({ pts, col: k % 2 ? cream : red, tone: u < 0.3 ? "shade" : u > 0.7 ? "lit" : "mid", xa, xb });
    }
    const canopy = [...Array.from({ length: 25 }, (_, i) => front(CX0 + (CX1 - CX0) * i / 24)), ...Array.from({ length: 25 }, (_, i) => back(CX1 - (CX1 - CX0) * i / 24))];
    canopy.forEach(track);
    // the valance: each stripe ends in a rounded tab
    const VAL = 0.26;
    const tabs = stripes.map(st => {
        const a = front(st.xa), b = front(st.xb), m = front((st.xa + st.xb) / 2);
        return { d: `M${P(a)}L${P(m)}L${P(b)}V${f(b[1] + VAL)}Q${P([b[0] - 0.01, m[1] + VAL + 0.12])} ${P([(a[0] + b[0]) / 2, m[1] + VAL + 0.12])}Q${P([a[0] + 0.01, m[1] + VAL + 0.12])} ${P([a[0], a[1] + VAL])}Z`, col: st.col };
    });
    const valBottom = front(0)[1] + VAL + 0.12;
    // folds: soft creases near the rafters, running back up the canvas
    const folds = [];
    for (const xr of [CX0 + 1.1, CX0 + 2.2]) for (const dx of [-0.12, 0.1]) { const x = xr + dx; folds.push(taperStroke([front(x), [(front(x)[0] + back(x)[0]) / 2 + dx * 0.2, (front(x)[1] + back(x)[1]) / 2], back(x)], 0.05)); }
    const canvasHatch = hatch(r, { inside: stripes.filter(s => s.tone === "shade").map(s => s.pts), angle: -0.95, spacing: 0.12, drop: 0.3 });
    const canvasHatchC = hatch(r3, { inside: stripes.filter(s => s.tone === "shade").map(s => s.pts), angle: -0.95, spacing: 0.07, drop: 0.3, minLen: 0.05 });
    // counter: 0.9 m high, X -1.32..1.32, 0.7 m deep; cloth hanging 0.45 m over its front, fringed
    const KX0 = -1.32, KX1 = 1.32, KZ = 0.9, KD = 0.7;
    const kb = boxFaces(KX0, KX1, 0, KD, 0, KZ);
    const clothD = `M${P([KX0 - 0.03, -KZ - 0.02])}H${f(KX1 + 0.03)}V${f(-KZ + 0.42)}` + Array.from({ length: 22 }, (_, i) => { const x = KX1 + 0.03 - (KX1 - KX0 + 0.06) * (i + 1) / 22; return `L${P([x + (KX1 - KX0 + 0.06) / 44, -KZ + 0.47 + (i % 2) * 0.02])}L${P([x, -KZ + 0.42])}`; }).join("") + "Z";
    const fringe = Array.from({ length: 60 }, (_, i) => { const x = KX0 + 0.02 + i * (KX1 - KX0 - 0.04) / 59; return `M${f(x)} ${f(-KZ + 0.44)}V${f(-KZ + 0.51 + r() * 0.03)}`; }).join("");
    // goods on the counter
    const topY = (Y) => -KZ - 0.5 * Y;
    const apples = [], pears = [], cabbages = [], loaves = [];
    const basket = (cx, Y, rx, hgt) => ({ cx, y: topY(Y), rx, h: hgt, ry: rx * 0.42 });
    const baskets = [basket(-0.95, 0.38, 0.27, 0.2), basket(1.0, 0.36, 0.25, 0.19)];
    for (const [b, out, col] of [[baskets[0], apples, 0], [baskets[1], pears, 1]]) {
        const rim = b.y - b.h;
        for (let k = 0; k < 16; k++) {
            const a = r() * Math.PI * 2, d = Math.sqrt(r());
            const x = b.cx + Math.cos(a) * d * b.rx * 0.8, y = rim + Math.sin(a) * d * b.ry * 0.8 - (1 - d) * 0.07;
            out.push([x, y, col ? 0.05 : 0.048, r()]);
        }
        out.sort((p, q) => p[1] - q[1]);
    }
    for (const [x, Y, R] of [[-0.42, 0.55, 0.12], [-0.18, 0.6, 0.11], [-0.53, 0.25, 0.13], [-0.27, 0.22, 0.13], [-0.36, 0.42, 0.11]].sort((p, q) => q[1] - p[1]))
        cabbages.push({ x, y: topY(Y) - R * 0.85, R, ring: scallopRing(r, { cx: x, cy: topY(Y) - R * 0.85, R, sy: 0.9, size: 0.07, height: 0.3, irregular: 0.12 }) });
    for (const [x, Y, L] of [[0.42, 0.55, 0.34], [0.32, 0.3, 0.3], [0.62, 0.22, 0.28]].sort((p, q) => q[1] - p[1])) loaves.push({ x, y: topY(Y) - 0.06, L });
    const jug = { x: 1.4, y: 0, h: 0.42 };
    // crate of carrots and a sack on the ground in front
    const crate = boxFaces(-1.3, -0.78, -0.45, -0.07, 0, 0.36);
    const carrots = [];
    for (let k = 0; k < 14; k++) { const x = -1.26 + r() * 0.44, y = crate.top[0][1] - 0.04 - r() * 0.15, a = -0.5 + r() * 1.0; carrots.push(taperStroke([[x, y], [x + Math.cos(a) * 0.13, y + Math.sin(a) * 0.05]], 0.05, (t) => 1 - t * 0.85)); }
    const tops = [];
    for (let k = 0; k < 10; k++) { const x = -1.26 + r() * 0.44, y = crate.top[0][1] - 0.08 - r() * 0.12; tops.push(taperStroke([[x, y], [x - 0.03 + r() * 0.06, y - 0.08 - r() * 0.06]], 0.035)); }
    const weeds = bWeeds(r, [[-1.5, 0.04, 0.6], [1.55, 0.05, 0.5]]);
    function lod(level, close = false) {
        const lw = BLD_LW[level], sh = BLD_SH[level], detail = level === 0;
        let s = "";
        // under the awning: the back cloth in deep shade, the back posts
        const inside = rectD(KX0 - 0.1, valBottom - 0.2, KX1 + 0.1, topY(KD));
        s += `<path d="${inside}" fill="${mix(cream.shade, "#3a2e22", 0.55)}"/>`;
        for (const x of [-1.42, 1.42]) s += `<path d="${rectD(x - 0.05, P3(0, 2, 2.75)[1], x + 0.05, P3(0, 2, 0)[1])}" fill="${wd.shade}" stroke="${INK}" stroke-width="${f(lw)}"/>`;
        if (level < 2) {
            // a shelf of jars at the back
            s += `<path d="${rectD(-1.0, -1.55, 1.0, -1.5)}" fill="${wd.mid}"/>`;
            for (let k = 0; k < 7; k++) { const x = -0.9 + k * 0.28; s += `<path d="${rectD(x, -1.7, x + 0.12, -1.55)}" fill="${["#7a4a3a", "#6b6a4a", "#8a6a3a"][k % 3]}" stroke="${INK}" stroke-width=".012"/>`; }
        }
        // front posts
        for (const x of [-1.42, 1.42]) { const p = rectD(x - 0.05, -2.3, x + 0.05, 0); s += bInk(p, lw, sh) + `<path d="${p}" fill="${wd.mid}"/>` + (level < 2 ? `<path d="${rectD(x - 0.05, -2.3, x - 0.02, 0)}" fill="${wd.lit}"/>` : ""); }
        // counter: top (lit), front cloth over planks
        s += bInk(polyD(kb.front) + polyD(kb.top), lw, sh) + `<path d="${polyD(kb.front)}" fill="${wd.shade}"/><path d="${polyD(kb.top)}" fill="${wd.lit}"/>`;
        if (level < 2) s += `<path d="M${f(KX0 + 0.66)} ${f(-KZ + 0.5)}V0M${f(KX0 + 1.32)} ${f(-KZ + 0.5)}V0M${f(KX0 + 1.98)} ${f(-KZ + 0.5)}V0" stroke="${INK}" stroke-width="${detail ? ".02" : ".035"}" opacity=".7"/>`;
        s += `<path d="${clothD}" fill="${cloth.mid}" stroke="${INK}" stroke-width="${f(lw)}"/>`;
        if (level < 2) {
            s += `<path d="${rectD(KX0 - 0.03, -KZ - 0.02, KX0 + 0.5, -KZ + 0.42)}" fill="${cloth.lit}" opacity=".6"/><path d="${rectD(KX1 - 0.45, -KZ - 0.02, KX1 + 0.03, -KZ + 0.42)}" fill="${cloth.shade}" opacity=".6"/>`;
            s += `<path d="M${f(KX0)} ${f(-KZ + 0.08)}H${f(KX1)}M${f(KX0)} ${f(-KZ + 0.34)}H${f(KX1)}" stroke="#7a3329" stroke-width="${detail ? ".04" : ".06"}"/>`;
            if (detail) s += `<path d="${fringe}" stroke="${cloth.shade}" stroke-width=".018"/><path d="${segsD(hatch(rng(76651), { inside: [[[KX1 - 0.45, -KZ], [KX1, -KZ], [KX1, -KZ + 0.42], [KX1 - 0.45, -KZ + 0.42]]], angle: -0.95, spacing: close ? 0.05 : 0.09, drop: 0.25, minLen: 0.04 }))}" stroke="${INK}" stroke-width=".016" opacity=".5"/>`;
        }
        // goods: baskets, apples and pears, cabbages, loaves, a jug
        for (const b of baskets) {
            const rim = b.y - b.h, body = `M${P([b.cx - b.rx, rim])}L${P([b.cx - b.rx * 0.8, b.y])}A${f(b.rx * 0.8)} ${f(b.ry * 0.8)} 0 0 0 ${P([b.cx + b.rx * 0.8, b.y])}L${P([b.cx + b.rx, rim])}A${f(b.rx)} ${f(b.ry)} 0 0 1 ${P([b.cx - b.rx, rim])}Z`;
            s += bInk(body, lw, [sh[0] * 0.5, sh[1] * 0.5]) + `<path d="${body}" fill="#a9874f"/>`;
            if (level < 2) s += `<path d="M${P([b.cx + b.rx * 0.35, rim + 0.05])}L${P([b.cx + b.rx * 0.3, b.y + 0.05])}L${P([b.cx + b.rx * 0.8, b.y])}L${P([b.cx + b.rx, rim])}Z" fill="#7d6238" opacity=".8"/>`;
            if (detail) { let w = ""; for (let k = 1; k < 4; k++) { const y = rim + b.h * k / 4; w += `M${P([b.cx - b.rx * (1 - 0.2 * k / 4), y])}A${f(b.rx)} ${f(b.ry)} 0 0 0 ${P([b.cx + b.rx * (1 - 0.2 * k / 4), y])}`; } s += `<path d="${w}" fill="none" stroke="${INK}" stroke-width=".014" opacity=".55"/>`; }
            s += `<path d="${ellipseD(b.cx, rim, b.rx, b.ry)}" fill="#3b2c1c"/>`;
        }
        for (const [list, lit, mid, shd] of [[apples, "#d0644a", "#a93b2c", "#76261d"], [pears, "#d8c35a", "#b19a3c", "#7e6c27"]]) {
            if (level === 2) { s += `<path d="${list.map(([x, y, R]) => ellipseD(x, y, R, R)).join("")}" fill="${mid}"/>`; continue; }
            for (const [x, y, R, t] of list) {
                s += `<circle cx="${f(x)}" cy="${f(y)}" r="${f(R)}" fill="${mid}" stroke="${INK}" stroke-width="${f(lw * 0.5)}"/>`;
                s += `<circle cx="${f(x - R * 0.3)}" cy="${f(y - R * 0.3)}" r="${f(R * 0.45)}" fill="${lit}"/>`;
                if (detail) s += `<path d="M${f(x + R * 0.1)} ${f(y + R * 0.7)}A${f(R)} ${f(R)} 0 0 0 ${f(x + R * 0.85)} ${f(y - R * 0.2)}" fill="none" stroke="${shd}" stroke-width="${f(R * 0.35)}"/>`;
                if (close && t < 0.6) s += `<path d="M${f(x)} ${f(y - R * 0.85)}l.012 -.03" stroke="${INK}" stroke-width=".01"/>`;
            }
        }
        for (const cb of cabbages) {
            s += `<path d="${ringD(cb.ring)}" fill="#6f8a45" stroke="${INK}" stroke-width="${f(lw * 0.7)}"/>`;
            if (level < 2) s += `<path d="${ellipseD(cb.x - cb.R * 0.25, cb.y - cb.R * 0.25, cb.R * 0.5, cb.R * 0.45)}" fill="#9fb86a"/>`;
            if (detail) s += `<path d="M${P([cb.x - cb.R * 0.6, cb.y + cb.R * 0.1])}Q${P([cb.x, cb.y - cb.R * 0.5])} ${P([cb.x + cb.R * 0.55, cb.y + cb.R * 0.2])}M${P([cb.x, cb.y - cb.R * 0.15])}V${f(cb.y + cb.R * 0.6)}" fill="none" stroke="#4a6030" stroke-width=".014"/>`;
        }
        for (const lf of loaves) {
            const d = ellipseD(lf.x, lf.y, lf.L / 2, 0.075);
            s += bInk(d, lw * 0.7, [sh[0] * 0.4, sh[1] * 0.4]) + `<path d="${d}" fill="#c08a4c"/>`;
            if (level < 2) s += `<path d="${ellipseD(lf.x - 0.03, lf.y - 0.025, lf.L * 0.36, 0.04)}" fill="#dcae6e"/>`;
            if (detail) s += `<path d="M${f(lf.x - lf.L * 0.25)} ${f(lf.y + 0.02)}l.05 -.06M${f(lf.x - 0.02)} ${f(lf.y + 0.025)}l.05 -.06M${f(lf.x + lf.L * 0.22)} ${f(lf.y + 0.02)}l.05 -.06" stroke="#7d5429" stroke-width=".018"/>`;
        }
        // jug standing on the ground at the right
        const jb = `M1.66 -.02Q1.58 -.22 1.62 -.3Q1.66 -.38 1.66 -.42H1.84Q1.84 -.38 1.88 -.3Q1.92 -.22 1.84 -.02Z`;
        s += bInk(jb, lw, [sh[0] * 0.5, sh[1] * 0.5]) + `<path d="${jb}" fill="#a8705a"/>`;
        if (level < 2) s += `<path d="M1.66 -.04Q1.6 -.22 1.66 -.36H1.71Q1.66 -.22 1.71 -.04Z" fill="#c99278"/><path d="M1.86 -.36Q1.98 -.34 1.9 -.2" fill="none" stroke="${INK}" stroke-width=".03"/><ellipse cx="1.75" cy="-.42" rx=".09" ry=".03" fill="#3b2c1c"/>`;
        // the awning, its valance and folds
        s += bInk(polyD(canopy), lw * 1.4, sh, 1);
        for (const st of stripes) s += `<path d="${polyD(st.pts)}" fill="${level === 2 ? st.col.mid : st.col[st.tone]}"/>`;
        if (level < 2) {
            s += `<path d="${folds.join("")}" fill="#000" opacity=".12"/>`;
            if (detail) s += `<path d="${segsD(close ? canvasHatchC : canvasHatch)}" stroke="${INK}" stroke-width="${close ? ".014" : ".02"}" opacity=".4"/>`;
            s += `<path d="M${P(back(CX0))}L${P(back(CX1))}" stroke="${cream.lit}" stroke-width=".04" opacity=".7"/>`;
        }
        for (const t of tabs) s += `<path d="${t.d}" fill="${level === 2 ? t.col.mid : t.col.mid}" stroke="${INK}" stroke-width="${f(lw * (level === 0 ? 0.8 : 1.2))}"/>`;
        if (level < 2) s += `<path d="M${P(front(CX0))}${Array.from({ length: 24 }, (_, i) => `L${P(front(CX0 + (CX1 - CX0) * (i + 1) / 24))}`).join("")}" fill="none" stroke="${INK}" stroke-width="${f(lw * 1.6)}"/>`;
        if (detail) s += `<path d="${Array.from({ length: 24 }, (_, i) => { const a = front(CX0 + (CX1 - CX0) * i / 24), b = front(CX0 + (CX1 - CX0) * (i + 1) / 24); return `M${P([a[0], a[1] + 0.05])}L${P([b[0], b[1] + 0.05])}`; }).join("")}" stroke="${INK}" stroke-width=".012" stroke-dasharray=".04 .03" opacity=".6"/>`;
        // crate of carrots, a sack
        s += bInk(polyD(crate.front) + polyD(crate.top), lw, sh) + `<path d="${polyD(crate.front)}" fill="${wd.mid}"/><path d="${polyD(crate.top)}" fill="#3b2c1c"/>`;
        if (level < 2) s += `<path d="${tops.join("")}" fill="#6d8f46"/><path d="${carrots.join("")}" fill="#d8782e" stroke="${INK}" stroke-width=".008"/><path d="M-1.3 ${f(crate.front[2][1] + 0.12)}H-.78M-1.3 ${f(crate.front[2][1] + 0.25)}H-.78" stroke="${INK}" stroke-width="${detail ? ".02" : ".035"}" opacity=".7"/><path d="${rectD(-1.3, crate.front[2][1], -1.24, crate.front[0][1])}" fill="${wd.lit}"/>`;
        s += bSack(r3, 1.2, 0.12, 0.36, 0.5, level);
        s += weeds(level);
        return doc(close ? cClose : c, s);
    }
    const sh = shadowDoc(c, [sunHull([[CX0, FY, FZ], [CX1, FY, FZ], [CX1, BY, BZ], [CX0, BY, BZ], [KX0, 0, 0], [KX1, 0, 0], [-1.45, 2, 0], [1.45, 2, 0]])], [[KX0, KX1], [-1.3, -0.78, 0.2, 0.2]], { blur: 0.4, core: 0.42 });
    sunHull([[CX1, BY, BZ], [CX1, FY, FZ]]).forEach(p => track([p[0] + 0.4, p[1] + 0.4]));
    const files = { "close.svg": lod(0, true), "lod0.svg": lod(0), "lod1.svg": lod(1), "lod2.svg": lod(2), "shadow.svg": sh };
    canvasCheck("market-stall", c, track.b);
    writeBuilding(dir, c, CLOSE, files, {
        displayName: "Market Stall",
        description: "Market stall in ink and wash, 3 x 2 m: a striped canvas awning on four posts with a dagged valance, a cloth-draped counter with baskets of apples and pears, cabbages and loaves, a crate of carrots, a sack and a jug.",
        size: { width: 3.3, depth: 2.6, height: 2.75 }
    }, [160, 64, 20]);
}

// ---------------------------------------------------------------- SCARECROW (2026-12-11)
// A scarecrow, 2.2 m to the hat: a pole and crossbar dressed in a patched, ragged coat with straw spilling from
// the cuffs, hem and neck, a stitched burlap head under a battered straw hat, and a crow on one arm.
function scarecrowInk(dir) {
    const { INK, f, P, polyD, hatch, segsD, taperStroke, ellipseD, ringD, scallopRing } = ink;
    const c = { upm: 64, w: 188, h: 208, ax: 56, ay: 156 };
    const CLOSE = 2, cClose = closeOf(c, CLOSE);
    const r = rng(77701), r3 = rng(77777);
    const coat = { lit: "#8796a0", mid: "#6b7a86", shade: "#4c5862" }, patchC = ["#9a6a48", "#7d8a4a"], burlap = { lit: "#d3bb8a", mid: "#b69d6e", shade: "#86714c" };
    const th = BPAL.thatch, wd = BPAL.oldWood;
    // pole and crossbar
    const pole = { pts: ink.bezier([0, 0.02], [0.005, -0.7], [-0.005, -1.4], [0, -1.9], 8), w: () => 0.085, pal: wd };
    const bar = { pts: ink.bezier([-0.74, -1.63], [-0.3, -1.64], [0.3, -1.6], [0.74, -1.62], 8), w: () => 0.06, pal: wd };
    woodRibbons([pole, bar]);
    // coat: body with a ragged hem, two sleeves along the bar, ragged cuffs
    const hem = [];
    for (let i = 0; i <= 9; i++) { const x = 0.33 - i * 0.66 / 9; hem.push([x, -0.86 + (i % 2 ? 0.06 + r() * 0.05 : -0.02 + r() * 0.03)]); }
    const body = [[-0.23, -1.66], [0.23, -1.66], [0.27, -1.3], [0.33, -0.86], ...hem, [-0.33, -0.86], [-0.27, -1.3]];
    const sleeve = (s) => {
        const x1 = 0.62 * s;
        const cuff = [];
        for (let i = 0; i <= 4; i++) cuff.push([x1 + s * ((i % 2) ? 0.04 : 0) , -1.73 + i * 0.05 + (i % 2 ? 0.01 : 0)]);
        return [[0.18 * s, -1.68], [0.4 * s, -1.73], ...cuff, [0.4 * s, -1.52], [0.2 * s, -1.42]];
    };
    const sleeves = [sleeve(-1), sleeve(1)];
    const coatD = polyD(body) + sleeves.map(polyD).join("");
    // straw: from the cuffs, the hem and the neck
    const strawStrands = (x, y, a0, spread, n, L) => Array.from({ length: n }, () => {
        const a = a0 + (r() - 0.5) * spread, l = L * (0.5 + r() * 0.6), mx = x + (r() - 0.5) * 0.04, my = y + (r() - 0.5) * 0.06;
        return taperStroke([[mx, my], [mx + Math.cos(a) * l * 0.5, my + Math.sin(a) * l * 0.5 + 0.01], [mx + Math.cos(a) * l, my + Math.sin(a) * l + 0.02]], 0.022, (t) => 1 - t * 0.85);
    });
    const straw = { mid: [], lit: [] };
    for (const [x, y, a, sp, n, L] of [[-0.66, -1.63, Math.PI, 1.1, 14, 0.16], [0.66, -1.63, 0, 1.1, 14, 0.16], [0, -0.85, Math.PI / 2, 1.2, 22, 0.2], [0, -1.68, -Math.PI / 2, 1.6, 10, 0.1]])
        strawStrands(x, y, a, sp, n, L).forEach((d, i) => straw[i % 3 ? "mid" : "lit"].push(d));
    // patches and a rope belt
    const patches = [[-0.2, -1.36, 0.13, 0.12, 0], [0.08, -1.08, 0.12, 0.13, 1], [0.44, -1.66, 0.1, 0.09, 0]];
    // head: a burlap sack tied at the neck, a battered straw hat
    const head = scallopRing(r, { cx: 0, cy: -1.86, R: 0.16, sy: 1.08, size: 0.08, height: 0.12, irregular: 0.08 });
    const headD = ringD(head);
    const brim = `M-.32 -2.0Q-.3 -2.1 0 -2.11Q.3 -2.1 .33 -1.99Q.3 -1.93 0 -1.92Q-.3 -1.93 -.32 -2.0Z`;
    const crown = `M-.15 -2.03Q-.16 -2.2 -.08 -2.25Q0 -2.21 .08 -2.25Q.16 -2.2 .15 -2.03Q0 -1.99 -.15 -2.03Z`;
    const weeds = bWeeds(r, [[-0.12, 0.03, 0.6], [0.14, 0.04, 0.5]]);
    function lod(level, close = false) {
        const lw = SMALL_LW[level], sh = SMALL_SH[level], detail = level === 0;
        let s = woodPaint([pole, bar], level, { pal: wd, lw: SMALL_LW, sh: SMALL_SH });
        // straw behind the coat (hem, cuffs)
        if (level < 2) s += `<path d="${straw.mid.join("")}" fill="${th.mid}" stroke="${INK}" stroke-width=".006"/><path d="${straw.lit.join("")}" fill="${th.pale}"/>`;
        else s += `<path d="M-.2 -.88L0 -.68L.2 -.88Z" fill="${th.mid}"/>`;
        s += bInk(coatD, lw, sh) + `<path d="${coatD}" fill="${coat.mid}"/>`;
        if (level < 2) {
            s += `<clipPath id="ct"><path d="${coatD}"/></clipPath><g clip-path="url(#ct)">`;
            s += `<path d="${rectD(-0.8, -1.8, -0.12, -0.7)}" fill="${coat.lit}" opacity=".75"/><path d="${rectD(0.14, -1.6, 0.8, -0.7)}" fill="${coat.shade}"/>`;
            s += `<path d="M-.8 -1.55H.8V-1.5H-.8Z" fill="${coat.shade}" opacity=".6"/>`;
            if (detail) s += `<path d="${segsD(hatch(rng(77751), { inside: [[[0.14, -1.6], [0.4, -1.6], [0.4, -0.8], [0.14, -0.8]], [[0.42, -1.55], [0.75, -1.55], [0.75, -1.45], [0.42, -1.45]]], angle: -0.95, spacing: close ? 0.04 : 0.07, drop: 0.25, minLen: 0.03 }))}" stroke="${INK}" stroke-width=".012" opacity=".55"/>`;
            for (const [x, y, w, h, k] of patches) s += `<path d="${rectD(x - w / 2, y - h / 2, x + w / 2, y + h / 2)}" transform="rotate(${k ? 6 : -5} ${f(x)} ${f(y)})" fill="${patchC[k]}" stroke="${INK}" stroke-width="${f(lw * 0.6)}"${detail ? ` stroke-dasharray=".025 .015"` : ""}/>`;
            // creases and the front opening
            s += `<path d="M.01 -1.62L-.02 -1.2L.02 -.9" fill="none" stroke="${INK}" stroke-width="${detail ? ".016" : ".03"}" opacity=".7"/>`;
            if (detail) s += `<path d="M-.5 -1.68Q-.45 -1.6 -.48 -1.52M.35 -1.7Q.3 -1.6 .32 -1.5M-.2 -1.0L-.24 -.88M.18 -1.1L.22 -.92" fill="none" stroke="${INK}" stroke-width=".012" opacity=".55"/><g fill="#2d2925"><circle cx="-.03" cy="-1.45" r=".018"/><circle cx="-.035" cy="-1.3" r=".018"/></g>`;
            s += `</g>`;
            // rope belt
            s += `<path d="M-.29 -1.16Q0 -1.12 .3 -1.17" fill="none" stroke="${INK}" stroke-width="${f(0.04 + lw)}"/><path d="M-.29 -1.16Q0 -1.12 .3 -1.17M.08 -1.14L.05 -1.0M.1 -1.14L.14 -1.02" fill="none" stroke="#b39a68" stroke-width=".035"/>`;
        }
        // head
        s += bInk(headD, lw, [sh[0] * 0.5, sh[1] * 0.5]) + `<path d="${headD}" fill="${burlap.mid}"/>`;
        if (level < 2) {
            s += `<path d="${ellipseD(-0.05, -1.9, 0.09, 0.1)}" fill="${burlap.lit}" opacity=".8"/><path d="M.07 -1.73A.16 .17 0 0 0 .16 -1.9Q.12 -1.78 .07 -1.73Z" fill="${burlap.shade}"/>`;
            s += `<path d="M-.11 -1.72Q0 -1.69 .11 -1.72" fill="none" stroke="#6b5636" stroke-width=".04"/>`;
            if (detail) s += `<path d="M-.09 -1.9l.05 .04M-.04 -1.9l-.05 .04M.04 -1.9l.05 .04M.09 -1.9l-.05 .04M-.07 -1.8Q0 -1.77 .07 -1.8" fill="none" stroke="${INK}" stroke-width=".014"/>`;
            if (close) { let wv = ""; for (let k = 0; k < 9; k++) { const y = -2.0 + k * 0.03; wv += `M-.13 ${f(y)}H.13`; } for (let k = 0; k < 9; k++) { const x = -0.12 + k * 0.03; wv += `M${f(x)} -2.0V-1.72`; } s += `<clipPath id="hd"><path d="${headD}"/></clipPath><path d="${wv}" clip-path="url(#hd)" stroke="${burlap.shade}" stroke-width=".006" opacity=".7"/>`; }
        }
        // hat
        s += bInk(brim + crown, lw, [sh[0] * 0.5, sh[1] * 0.5]) + `<path d="${brim}" fill="${th.lit}"/><path d="${crown}" fill="${th.mid}"/>`;
        if (level < 2) s += `<path d="M-.15 -2.05Q0 -2.01 .15 -2.05V-2.09Q0 -2.05 -.15 -2.09Z" fill="#7a3329"/><path d="M.05 -2.23Q.12 -2.2 .14 -2.06L.15 -2.03Q.1 -2.02 .08 -2.08Z" fill="${th.shade}"/><path d="M.12 -1.99Q.25 -1.98 .32 -2.0Q.28 -1.94 .12 -1.94Z" fill="${th.shade}"/>`;
        if (detail) { let fr = ""; for (let k = 0; k < 16; k++) { const a = Math.PI * (0.05 + k * 0.9 / 15), x = Math.cos(a) * -0.325, y = -2.0 + Math.sin(a) * 0.09; fr += `M${f(x)} ${f(y)}l${f(Math.cos(a) * -0.03)} ${f(Math.sin(a) * 0.025)}`; } s += `<path d="${fr}" stroke="${th.deep}" stroke-width=".012"/>`; }
        // the crow on the right arm
        s += bCrow(0.5, -1.72, -1, 0.85, level, SMALL_LW);
        s += weeds(level);
        return doc(close ? cClose : c, s);
    }
    const toW = (pts) => pts.map(([x, y]) => SUN3(x, 0, -y));
    const sh = shadowDoc(c, [toW([[-0.045, 0], [0.045, 0], [0.045, -1.9], [-0.045, -1.9]]), toW(body), ...sleeves.map(toW), toW(ink.ringPoly(head, 3)), toW([[-0.32, -2.0], [0.33, -2.0], [0.15, -2.24], [-0.15, -2.24]]), toW([[0.4, -1.72], [0.75, -1.72], [0.62, -1.98], [0.35, -1.95]])], [[-0.06, 0.06, 0.02, 0.12]], { blur: 0.2, core: 0.42 });
    const files = { "close.svg": lod(0, true), "lod0.svg": lod(0), "lod1.svg": lod(1), "lod2.svg": lod(2), "shadow.svg": sh };
    const track = boundsOf();
    toW([[0.75, -2.0], [0.33, -2.24]]).forEach(p => track([p[0] + 0.2, p[1] + 0.2])); track([-0.82, -2.26]);
    canvasCheck("scarecrow", c, track.b);
    writeBuilding(dir, c, CLOSE, files, {
        displayName: "Scarecrow",
        description: "Scarecrow in ink and wash, 2.2 m tall: a patched, ragged coat on a pole and crossbar, straw spilling from the cuffs and hem, a stitched burlap head under a battered straw hat, and a crow on one arm.",
        size: { width: 1.5, depth: 0.3, height: 2.25 }
    }, [120, 48, 16]);
}

// ---------------------------------------------------------------- TIMBER KIT (2026-12-11)
// Squared timbers in 3D, for frames whose members cross and join (the gallows). A timber runs from centerline
// point a to b with a section su x sv: for a post su is along X and sv along Y; for a level beam su is its depth
// (across) and sv its height; for a brace in a wall plane su is across the wall. Only faces turned toward the
// viewer are kept, toned by the sun; cut ends show end grain.
const VIEW3 = v3.norm([0, -2, 1]);  // the projection's line of sight, toward the viewer
const woodTone = (n) => { const k = v3.dot(n, SUN_DIR); return k > 0.55 ? "lit" : k < -0.6 ? "shade" : "mid"; };
function bTimber(a, b, su, sv) {
    const len = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const d = [(b[0] - a[0]) / len, (b[1] - a[1]) / len, (b[2] - a[2]) / len];
    const vert = Math.abs(d[2]) > 0.9;
    const u = vert ? [1, 0, 0] : v3.norm(v3.cross(d, [0, 0, 1]));
    const v = vert ? [0, 1, 0] : v3.norm(v3.cross(d, u));
    const at = (t, i, j) => v3.add(a, v3.mul(d, t * len), v3.mul(u, i * su / 2), v3.mul(v, j * sv / 2));
    const faces = [];
    for (const [i, j] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) {
        const n = v3.add(v3.mul(u, i), v3.mul(v, j));
        if (v3.dot(n, VIEW3) < 0.03) continue;
        const e0 = i ? [i, -1] : [-1, j], e1 = i ? [i, 1] : [1, j];
        // pt(t, s): t along the timber, s across the face
        const pt = (t, s) => at(t, e0[0] + (e1[0] - e0[0]) * s, e0[1] + (e1[1] - e0[1]) * s);
        faces.push({ n, pt, poly: [pt(0, 0), pt(1, 0), pt(1, 1), pt(0, 1)].map(p => P3(...p)), tone: woodTone(n) });
    }
    for (const t of [0, 1]) {
        const n = v3.mul(d, t ? 1 : -1);
        if (v3.dot(n, VIEW3) < 0.03) continue;
        const pt = (s, w) => at(t, -1 + 2 * s, -1 + 2 * w);
        faces.push({ n, end: true, pt, poly: [[0, 0], [1, 0], [1, 1], [0, 1]].map(([s, w]) => P3(...pt(s, w))) });
    }
    return { a, b, d, len, faces };
}
// A timber inked and washed: hewn arrises (a light strip on the upper-left long edge, a dark one on the other),
// grain and a check close up, growth rings on its cut ends, oak pegs (3D points on its faces).
function paintTimber(tb, level, close, pal, { lw, sh, pegs = [], seed = 1, grain = true } = {}) {
    const { INK, f, P, polyD, taperStroke } = ink;
    const rr = rng(seed), detail = level === 0, prj = (p) => P3(...p);
    let s = bInk(tb.faces.map(fc => polyD(fc.poly)).join(""), lw, sh);
    for (const fc of tb.faces) s += `<path d="${polyD(fc.poly)}" fill="${fc.end ? pal.end : pal[fc.tone]}"/>`;
    if (level === 2) return s;
    for (const fc of tb.faces.filter(fc => !fc.end)) {
        const a0 = prj(fc.pt(0.5, 0)), a1 = prj(fc.pt(0.5, 1)), width = Math.hypot(a1[0] - a0[0], a1[1] - a0[1]);
        if (width < 0.05) continue;
        const strip = (s0, s1) => polyD([fc.pt(0, s0), fc.pt(1, s0), fc.pt(1, s1), fc.pt(0, s1)].map(prj));
        const k = Math.min(0.3, 0.012 / width + 0.1), litFirst = a0[0] + a0[1] < a1[0] + a1[1];
        s += `<path d="${litFirst ? strip(0, k) : strip(1 - k, 1)}" fill="${fc.tone === "lit" ? "#fff" : pal.lit}" opacity="${fc.tone === "lit" ? 0.2 : 0.55}"/>`;
        s += `<path d="${litFirst ? strip(1 - k, 1) : strip(0, k)}" fill="${pal.deep}" opacity=".35"/>`;
        if (detail && grain) {
            let g = "";
            const n = Math.max(2, Math.round(tb.len * width * 14));
            for (let i = 0; i < n; i++) {
                const sc = 0.2 + rr() * 0.6, t0 = rr() * 0.75, t1 = Math.min(0.98, t0 + 0.12 + rr() * 0.4), ph = rr() * 6;
                g += taperStroke(Array.from({ length: 6 }, (_, q) => prj(fc.pt(t0 + (t1 - t0) * q / 5, sc + Math.sin(q * 1.2 + ph) * 0.04))), 0.012);
            }
            s += `<path d="${g}" fill="${INK}" opacity=".35"/>`;
            if (close && tb.len > 0.8 && width > 0.1) {
                const sc = 0.35 + rr() * 0.3, t0 = 0.1 + rr() * 0.35;
                s += `<path d="${taperStroke(Array.from({ length: 7 }, (_, q) => prj(fc.pt(t0 + 0.4 * q / 6, sc + (rr() - 0.5) * 0.08))), 0.022)}" fill="${pal.deep}" opacity=".8"/>`;
            }
        }
    }
    for (const fc of tb.faces.filter(fc => fc.end)) {
        const c0 = 0.42 + rr() * 0.16, c1 = 0.42 + rr() * 0.16;
        let d = "";
        for (const k of detail ? [0.1, 0.21, 0.32] : [0.22]) d += "M" + Array.from({ length: 16 }, (_, q) => { const a = q / 16 * TAU; return P(prj(fc.pt(c0 + Math.cos(a) * k, c1 + Math.sin(a) * k))); }).join("L") + "Z";
        s += `<path d="${d}" fill="none" stroke="${pal.ring}" stroke-width="${detail ? ".012" : ".022"}"/>`;
        if (detail) s += `<path d="M${P(prj(fc.pt(c0, c1)))}L${P(prj(fc.pt(c0 + 0.45, c1 - 0.3)))}" stroke="${pal.deep}" stroke-width=".012"/>`;
    }
    if (detail) for (const p of pegs) { const q = prj(p); s += `<circle cx="${f(q[0])}" cy="${f(q[1])}" r=".028" fill="${pal.deep}"/><circle cx="${f(q[0] - 0.008)}" cy="${f(q[1] - 0.008)}" r=".011" fill="${pal.lit}"/>`; }
    return s;
}
// A flat iron strap along screen points, inked, with bolt heads close up.
function ironStrap(pts, w, level, lw, bolts = []) {
    const { INK, f, P } = ink;
    if (level === 2) return "";
    const d = "M" + pts.map(P).join("L");
    let s = `<path d="${d}" fill="none" stroke="${INK}" stroke-width="${f(w + lw * 2)}" stroke-linecap="butt" stroke-linejoin="miter"/><path d="${d}" fill="none" stroke="${BPAL.iron}" stroke-width="${f(w)}" stroke-linecap="butt" stroke-linejoin="miter"/>`;
    if (level === 0) s += bolts.map(([x, y]) => `<circle cx="${f(x)}" cy="${f(y)}" r="${f(w * 0.3)}" fill="${BPAL.ironLit}"/>`).join("");
    return s;
}

// ---------------------------------------------------------------- GALLOWS (2026-12-11)
// A gallows at true scale, framed in squared oak: a 3.2 x 3.3 m plank scaffold 1.8 m high on three rows of posts
// standing on stone pads, girders carrying joists whose cut ends show past the front, half-lapped X-braces bolted
// across the front bays; a stair on the west with housed treads, pegged stringers and a handrail on newel posts.
// On the deck two uprights stand on sole plates with raking struts at their feet and knee braces under a
// crossbeam 3 m up, their tenons wedged through its top and iron straps over the joints; the noose rope is wound
// round the beam and hangs over a double trapdoor with strap hinges and a bolt, worked by a lever.
function gallowsInk(dir) {
    const { INK, f, P, polyD } = ink;
    const c = { upm: 64, w: 528, h: 464, ax: 178, ay: 392 };
    const CLOSE = 2, cClose = closeOf(c, CLOSE);
    const r = rng(78801);
    const track = boundsOf();
    const pal = { lit: "#a8957a", mid: "#7f6d55", shade: "#5a4b3a", deep: "#3b3127", end: "#c4ae8a", ring: "#8c7758" };
    const rope = { lit: "#c9b27e", mid: "#a68d5d", shade: "#77643f" }, iron = BPAL.iron, st = BPAL.stone;
    let seed = 79000;
    const T = (a, b, su, sv, o = {}) => ({ tb: bTimber(a, b, su, sv), o: { seed: seed++, ...o } });
    // ---- the scaffold
    const DX0 = -0.62, DX1 = 2.62, DY0 = -0.17, DY1 = 3.17, DZ = 1.8, PZ = 1.74;
    const postX = [-0.38, 1.0, 2.38];
    const pads = (Y) => postX.map(x => boxFaces(x - 0.18, x + 0.18, Y - 0.18, Y + 0.18, 0, 0.12));
    const midPosts = postX.map(x => T([x, 1.5, 0.12], [x, 1.5, 1.3], 0.22, 0.22));
    const frontPosts = postX.map(x => T([x, 0.12, 0.12], [x, 0.12, 1.3], 0.22, 0.22));
    const braces = [], bolts = [];
    for (let k = 0; k < 2; k++) {
        const xa = postX[k] + 0.03, xb = postX[k + 1] - 0.03, Y = -0.035;
        braces.push(T([xa, Y, 0.3], [xb, Y, 1.2], 0.07, 0.13), T([xa, Y, 1.2], [xb, Y, 0.3], 0.07, 0.13));
        bolts.push(P3(xa + 0.07, -0.07, 0.36), P3(xb - 0.07, -0.07, 1.14), P3(xa + 0.07, -0.07, 1.14), P3(xb - 0.07, -0.07, 0.36), P3((xa + xb) / 2, -0.07, 0.75));
    }
    const girder = T([DX0, 0.12, 1.43], [DX1, 0.12, 1.43], 0.24, 0.26, { pegs: postX.flatMap(x => [[x - 0.05, 0, 1.36], [x + 0.05, 0, 1.36]]) });
    const joists = Array.from({ length: 6 }, (_, k) => T([-0.38 + k * 0.552, -0.15, 1.65], [-0.38 + k * 0.552, 3.15, 1.65], 0.12, 0.18));
    const deck = boxFaces(DX0, DX1, DY0, DY1, PZ, DZ);
    deck.top.forEach(track);
    const NP = 14, pw = (DY1 - DY0) / NP, planks = [];
    for (let k = 0; k < NP; k++) {
        const y0 = DY0 + k * pw, y1 = y0 + pw, jx = -0.38 + (1 + Math.floor(r() * 4)) * 0.552;
        planks.push({ d: polyD([P3(DX0, y0, DZ), P3(DX1, y0, DZ), P3(DX1, y1, DZ), P3(DX0, y1, DZ)]), tone: 0.1 + r() * 0.4, seam: P3(0, y1, DZ)[1], joint: [P3(jx, y0, DZ), P3(jx, y1, DZ)], y0, y1 });
    }
    let nails = "";
    for (const p of planks) for (let k = 0; k < 6; k++) for (const t of [0.28, 0.72]) { const q = P3(-0.38 + k * 0.552, p.y0 + pw * t, DZ); nails += `<circle cx="${f(q[0])}" cy="${f(q[1])}" r=".01"/>`; }
    // the trapdoor: two leaves meeting under the noose, strap hinges at their outer edges, a bolt across the seam
    const TX0 = 0.64, TX1 = 1.36, TY0 = 1.08, TY1 = 1.92, TM = 1.0;
    const dq = (x0, y0, x1, y1) => polyD([P3(x0, y0, DZ), P3(x1, y0, DZ), P3(x1, y1, DZ), P3(x0, y1, DZ)]);
    // ---- the stair: 8 treads housed in two stringers, a handrail on three posts
    const SX0 = -2.5, SY0 = 0.1, SY1 = 1.0, NT = 8, rise = DZ / (NT + 1), run = (DX0 - SX0) / NT, slope = rise / run;
    const ztop = (x) => 0.3 + (x - SX0) * slope, xc = SX0 + 1.5 / slope, xg = SX0 + 0.1 / slope;
    const stringer = (Y) => {
        const yf = Y - 0.035, yb = Y + 0.035;
        const front = [[SX0 - 0.04, 0], [SX0 - 0.04, ztop(SX0 - 0.04)], [xc, DZ], [DX0, DZ], [DX0, ztop(DX0) - 0.4], [xg, 0]].map(([x, z]) => P3(x, yf, z));
        const topEdge = [[SX0 - 0.04, ztop(SX0 - 0.04)], [xc, DZ], [DX0, DZ]];
        const top = [...topEdge.map(([x, z]) => P3(x, yf, z)), ...topEdge.reverse().map(([x, z]) => P3(x, yb, z))];
        return { front: polyD(front), top: polyD(top) };
    };
    const strB = stringer(SY1), strF = stringer(SY0);
    const treads = Array.from({ length: NT }, (_, k) => { const x0 = SX0 + k * run - 0.03, z1 = rise * (k + 1); return boxFaces(x0, Math.min(x0 + run + 0.05, DX0), SY0 - 0.02, SY1 + 0.02, z1 - 0.045, z1); });
    const stairPegs = Array.from({ length: NT }, (_, k) => P3(SX0 + (k + 0.45) * run, SY0 - 0.035, rise * (k + 1) - 0.03));
    const RY = SY0 - 0.085, zr = (x) => ztop(x) + 0.8, nx0 = SX0 + 0.06, nx1 = -0.72, nxm = -1.58;
    const rail = T([nx0, RY, zr(nx0)], [nx1, RY, zr(nx1)], 0.07, 0.08);
    const newels = [T([nx0, RY, 0], [nx0, RY, zr(nx0) + 0.1], 0.09, 0.09, { pegs: [[nx0, RY - 0.045, zr(nx0) - 0.02]] }), T([nx1, RY, ztop(nx1) - 0.35], [nx1, RY, zr(nx1) + 0.1], 0.09, 0.09, { pegs: [[nx1, RY - 0.045, zr(nx1) - 0.02], [nx1, RY - 0.045, 1.6]] })];
    const midRail = T([nxm, RY, ztop(nxm) - 0.25], [nxm, RY, zr(nxm) - 0.02], 0.08, 0.08, { pegs: [[nxm, RY - 0.04, ztop(nxm) - 0.15]] });
    // ---- the hanging frame
    const UY = 1.5, UX = [0.1, 1.9], BZ0 = 4.7, BZ1 = 5.02;
    const soles = UX.map(x => T([x - 0.36, UY, 1.9], [x + 0.36, UY, 1.9], 0.26, 0.2, { pegs: [[x - 0.25, UY - 0.13, 1.9], [x + 0.25, UY - 0.13, 1.9]] }));
    const struts = UX.flatMap(x => [-1, 1].map(sd => T([x + sd * 0.28, UY, 2.04], [x + sd * 0.06, UY, 2.66], 0.15, 0.13)));
    const knees = UX.flatMap((x, i) => { const sd = i ? -1 : 1; return [T([x + sd * 0.06, UY, 3.95], [x + sd * 0.72, UY, 4.76], 0.15, 0.13), T([x - sd * 0.06, UY, 4.2], [x - sd * 0.44, UY, 4.76], 0.15, 0.12)]; });
    const uprights = UX.map((x, i) => { const sd = i ? -1 : 1; return T([x, UY, 2.0], [x, UY, BZ0], 0.26, 0.26, { pegs: [[x + sd * 0.07, UY - 0.13, 4.06], [x - sd * 0.07, UY - 0.13, 4.3], [x - 0.07, UY - 0.13, 2.55], [x + 0.07, UY - 0.13, 2.55]] }); });
    const beam = T([-0.42, UY, (BZ0 + BZ1) / 2], [2.42, UY, (BZ0 + BZ1) / 2], 0.3, BZ1 - BZ0, { pegs: UX.flatMap((x, i) => { const sd = i ? -1 : 1; return [[x + sd * 0.6, UY - 0.15, 4.77], [x - sd * 0.33, UY - 0.15, 4.77]]; }) });
    const tenons = UX.map(x => T([x, UY, BZ1], [x, UY, BZ1 + 0.04], 0.14, 0.17));
    const straps = UX.map(x => ({ v: [P3(x, UY - 0.13, BZ0 + 0.02), P3(x, UY - 0.13, 4.3)], h: [P3(x - 0.27, UY - 0.15, 4.8), P3(x + 0.27, UY - 0.15, 4.8)] }));
    // the lever: a handle pinned between two cheeks, an iron rod along the deck to the trapdoor's bolt
    const LX = 2.3, LY = 0.45;
    const cheeks = [LX - 0.08, LX + 0.08].map(x => T([x, LY, DZ], [x, LY, 2.16], 0.05, 0.12));
    const handle = T([LX, LY, 1.95], [LX + 0.08, LY, 2.78], 0.06, 0.06);
    // the rope: three turns round the beam, down to the hangman's knot and the loop
    const NX = 1.0, NY = UY - 0.15, yN = (z) => -z - 0.5 * NY;
    const turns = [0, 1, 2].map(i => { const x = NX - 0.08 + i * 0.055; return { front: [P3(x, NY, BZ1), P3(x + 0.035, NY, BZ0)], top: [P3(x, NY, BZ1), P3(x - 0.02, UY + 0.15, BZ1)] }; });
    const knotTop = yN(3.98), knotBot = yN(3.64);
    let coils = "";
    for (let k = 0; k < 7; k++) { const y = knotTop + (knotBot - knotTop) * (k + 0.5) / 7; coils += `M${f(NX - 0.045)} ${f(y - 0.015)}Q${f(NX)} ${f(y + 0.02)} ${f(NX + 0.045)} ${f(y - 0.015)}`; }
    const loop = `M${f(NX - 0.02)} ${f(knotBot)}C${f(NX - 0.2)} ${f(knotBot + 0.08)} ${f(NX - 0.16)} ${f(knotBot + 0.42)} ${f(NX)} ${f(knotBot + 0.42)}C${f(NX + 0.16)} ${f(knotBot + 0.42)} ${f(NX + 0.2)} ${f(knotBot + 0.08)} ${f(NX + 0.02)} ${f(knotBot)}`;
    const weeds = bWeeds(r, [[DX0 + 0.25, 0.05, 0.8], [1.25, 0.06, 0.7], [DX1 - 0.1, 0.06, 0.9], [SX0 + 0.25, 0.04, 0.6], [-1.3, 0.05, 0.5]]);
    function lod(level, close = false) {
        const lw = SMALL_LW[level], sh = SMALL_SH[level], detail = level === 0;
        const paint = ({ tb, o }, k = 1) => paintTimber(tb, level, close, pal, { lw: lw * k, sh: sh.map(v => v * k), ...o });
        const pad = (b) => bInk(polyD(b.front) + polyD(b.top), lw, sh) + `<path d="${polyD(b.top)}" fill="${st.lit}"/><path d="${polyD(b.front)}" fill="${st.mid}"/>`;
        let s = "";
        // under the deck: the middle row of posts, in the shade of the deck
        if (level < 2) for (const p of pads(1.5)) s += pad(p);
        if (level < 2) for (const p of midPosts) s += paint(p, 0.7);
        s += `<path d="${rectD(DX0, P3(0, 0, 1.3)[1], DX1, 0.02)}" fill="#1c150f" opacity="${level < 2 ? 0.42 : 0.5}"/>`;
        // the stair
        s += bInk(strB.front + strB.top, lw, sh) + `<path d="${strB.front}" fill="${pal.shade}"/><path d="${strB.top}" fill="${pal.mid}"/>`;
        for (const t of treads) s += bInk(polyD(t.front) + polyD(t.top), lw * 0.8, sh.map(v => v * 0.6)) + `<path d="${polyD(t.top)}" fill="${pal.lit}"/><path d="${polyD(t.front)}" fill="${pal.mid}"/>`;
        s += bInk(strF.front + strF.top, lw, sh) + `<path d="${strF.front}" fill="${pal.mid}"/><path d="${strF.top}" fill="${pal.lit}"/>`;
        if (level < 2) s += `<path d="${strF.front}" fill="none" stroke="${pal.deep}" stroke-width="${detail ? ".02" : ".035"}" opacity=".5" transform="translate(0 .05)"/>`;
        if (detail) s += `<g fill="${pal.deep}">${stairPegs.map(([x, y]) => `<circle cx="${f(x)}" cy="${f(y)}" r=".026"/>`).join("")}</g>`;
        // the front bays: pads, posts, X-braces bolted across them
        for (const p of pads(0.12)) s += pad(p);
        for (const p of frontPosts) s += paint(p);
        for (const b of braces) s += paint(b, 0.8);
        if (detail) s += bolts.map(([x, y]) => `<rect x="${f(x - 0.035)}" y="${f(y - 0.035)}" width=".07" height=".07" fill="${iron}"/><circle cx="${f(x)}" cy="${f(y)}" r=".016" fill="${BPAL.ironLit}"/>`).join("");
        // the deck: the dark gap under the planks, the girder, the joists' cut ends, the planks
        s += `<path d="${rectD(DX0, P3(0, DY0, PZ)[1], DX1, P3(0, 0, 1.56)[1])}" fill="#1c150f"/>`;
        s += paint(girder);
        for (const j of joists) s += paint(j, 0.8);
        s += bInk(polyD(deck.front) + polyD(deck.top), lw, sh) + `<path d="${polyD(deck.top)}" fill="${pal.lit}"/><path d="${polyD(deck.front)}" fill="${pal.mid}"/>`;
        if (level < 2) {
            s += planks.map(p => `<path d="${p.d}" fill="${mix(pal.lit, pal.mid, p.tone)}"/>`).join("");
            s += `<path d="${planks.slice(0, -1).map(p => `M${f(DX0)} ${f(p.seam)}H${f(DX1)}`).join("")}" stroke="${INK}" stroke-width="${detail ? ".016" : ".03"}" opacity=".7"/>`;
            if (detail) s += `<path d="${planks.map(p => `M${P(p.joint[0])}L${P(p.joint[1])}`).join("")}" stroke="${INK}" stroke-width=".016" opacity=".7"/>`;
            if (close) s += `<g fill="${pal.deep}" opacity=".55">${nails}</g>`;
            s += `<path d="${polyD(deck.front)}" fill="none" stroke="${pal.lit}" stroke-width=".02" opacity=".6" transform="translate(0 -.01)"/>`;
            // the trapdoor
            s += `<path d="${dq(TX0 - 0.03, TY0 - 0.03, TX1 + 0.03, TY1 + 0.03)}" fill="#1d1711"/>`;
            for (const [x0, x1] of [[TX0, TM - 0.012], [TM + 0.012, TX1]]) {
                s += `<path d="${dq(x0, TY0, x1, TY1)}" fill="${mix(pal.lit, pal.mid, 0.45)}"/>`;
                if (level === 0) s += `<path d="${[1, 2].map(i => { const x = x0 + (x1 - x0) * i / 3; return `M${P(P3(x, TY0, DZ))}L${P(P3(x, TY1, DZ))}`; }).join("")}" stroke="${INK}" stroke-width=".014" opacity=".6"/>`;
            }
            s += ironStrap([P3(TX0 - 0.03, TY0 + 0.2, DZ), P3(TX0 + 0.22, TY0 + 0.2, DZ)], 0.035, level, lw * 0.5, [P3(TX0 + 0.1, TY0 + 0.2, DZ), P3(TX0 + 0.18, TY0 + 0.2, DZ)]);
            s += ironStrap([P3(TX0 - 0.03, TY1 - 0.2, DZ), P3(TX0 + 0.22, TY1 - 0.2, DZ)], 0.035, level, lw * 0.5, [P3(TX0 + 0.1, TY1 - 0.2, DZ), P3(TX0 + 0.18, TY1 - 0.2, DZ)]);
            s += ironStrap([P3(TX1 + 0.03, TY0 + 0.2, DZ), P3(TX1 - 0.22, TY0 + 0.2, DZ)], 0.035, level, lw * 0.5, [P3(TX1 - 0.1, TY0 + 0.2, DZ), P3(TX1 - 0.18, TY0 + 0.2, DZ)]);
            s += ironStrap([P3(TX1 + 0.03, TY1 - 0.2, DZ), P3(TX1 - 0.22, TY1 - 0.2, DZ)], 0.035, level, lw * 0.5, [P3(TX1 - 0.1, TY1 - 0.2, DZ), P3(TX1 - 0.18, TY1 - 0.2, DZ)]);
            s += ironStrap([P3(TM - 0.14, TY0 + 0.1, DZ), P3(TM + 0.14, TY0 + 0.1, DZ)], 0.05, level, lw * 0.5, [P3(TM - 0.09, TY0 + 0.1, DZ), P3(TM + 0.09, TY0 + 0.1, DZ)]);
            if (detail) { const q = P3(TX1 - 0.16, (TY0 + TY1) / 2, DZ); s += `<ellipse cx="${f(q[0])}" cy="${f(q[1])}" rx=".06" ry=".035" fill="none" stroke="${iron}" stroke-width=".022"/>`; }
            // the rod from the lever to the bolt
            s += `<path d="M${P(P3(LX - 0.04, LY + 0.06, DZ + 0.01))}L${P(P3(TM + 0.16, TY0 + 0.1, DZ + 0.01))}" stroke="${INK}" stroke-width="${f(0.03 + lw * 2)}"/><path d="M${P(P3(LX - 0.04, LY + 0.06, DZ + 0.01))}L${P(P3(TM + 0.16, TY0 + 0.1, DZ + 0.01))}" stroke="${BPAL.ironLit}" stroke-width=".03"/>`;
        } else s += `<path d="${dq(TX0, TY0, TX1, TY1)}" fill="${pal.mid}" stroke="#1d1711" stroke-width=".06"/>`;
        // the handrail
        s += paint(midRail, 0.8) + paint(rail, 0.8);
        for (const n of newels) s += paint(n, 0.8);
        // the hanging frame: braces behind, sole plates, uprights, the crossbeam over them
        for (const k of [...knees, ...struts]) s += paint(k, 0.9);
        for (const p of soles) s += paint(p);
        for (const p of uprights) s += paint(p);
        s += paint(beam);
        for (const t of tenons) s += paint(t, 0.7);
        if (level < 2) for (const x of UX) { const a = P3(x - 0.05, UY, BZ1 + 0.04), b = P3(x + 0.05, UY, BZ1 + 0.04); s += `<path d="M${P(a)}L${P(b)}" stroke="${pal.deep}" stroke-width="${detail ? ".025" : ".04"}"/>`; }
        for (const { v, h } of straps) s += ironStrap(v, 0.07, level, lw, [v[1], [v[0][0], (v[0][1] + v[1][1]) / 2]]) + ironStrap(h, 0.07, level, lw, [h[0], h[1]]);
        // the lever
        s += paint(handle, 0.7);
        if (level < 2) { const g = handle.tb; const q0 = P3(...v3.add(g.a, v3.mul(g.d, g.len * 0.72))), q1 = P3(...g.b); s += `<path d="M${P(q0)}L${P(q1)}" stroke="${pal.deep}" stroke-width=".05" opacity=".6"/>`; }
        for (const ch of cheeks) s += paint(ch, 0.7);
        if (level < 2) { const q = P3(LX, LY - 0.07, 2.08); s += `<path d="M${P([q[0] - 0.1, q[1]])}H${f(q[0] + 0.1)}" stroke="${INK}" stroke-width="${f(0.03 + lw * 2)}"/><path d="M${P([q[0] - 0.1, q[1]])}H${f(q[0] + 0.1)}" stroke="${BPAL.ironLit}" stroke-width=".03"/>`; }
        // the rope: turns round the beam, the drop, the knot and the loop
        const rs = (d, w) => `<path d="${d}" fill="none" stroke="${INK}" stroke-width="${f(w + lw * 2)}"/><path d="${d}" fill="none" stroke="${rope.mid}" stroke-width="${f(w)}"/>`;
        s += rs(turns.map(t => `M${P(t.top[1])}L${P(t.top[0])}L${P(t.front[1])}`).join(""), 0.04);
        if (level < 2) s += `<path d="${turns.map(t => `M${P([t.front[0][0] - 0.012, t.front[0][1]])}L${P([t.front[1][0] - 0.012, t.front[1][1]])}`).join("")}" stroke="${rope.lit}" stroke-width=".012"/>`;
        const ropeD = `M${f(NX)} ${f(yN(BZ0) - 0.02)}V${f(knotTop)}`;
        s += rs(ropeD, 0.035);
        const knot = rectD(NX - 0.05, knotTop, NX + 0.05, knotBot);
        s += bInk(knot, lw * 0.8, [sh[0] * 0.4, sh[1] * 0.4]) + `<path d="${knot}" fill="${rope.mid}"/>`;
        if (level < 2) s += `<path d="${coils}" fill="none" stroke="${rope.shade}" stroke-width=".014"/><path d="${rectD(NX - 0.05, knotTop, NX - 0.02, knotBot)}" fill="${rope.lit}"/>`;
        s += rs(loop, 0.032);
        if (close) s += `<path d="${ropeD}" stroke="${rope.shade}" stroke-width=".012" stroke-dasharray=".03 .03"/>`;
        s += weeds(level);
        return doc(close ? cClose : c, s);
    }
    const plane = (x0, x1, Y, z0, z1) => sunPoly([[x0, Y, z0], [x1, Y, z0], [x1, Y, z1], [x0, Y, z1]]);
    const segs = [...knees, ...struts, rail, ...newels, handle].map(({ tb }) => segShadow(tb.a, tb.b, 0.12));
    const sh = shadowDoc(c, [
        sunHull([[DX0, DY0, 0], [DX1, DY0, 0], [DX0, DY1, 0], [DX1, DY1, 0], [DX0, DY0, DZ], [DX1, DY0, DZ], [DX0, DY1, DZ], [DX1, DY1, DZ]]),
        sunHull([[SX0, SY0, 0], [SX0, SY1, 0], [DX0, SY0, DZ], [DX0, SY1, DZ], [DX0, SY0, 0], [DX0, SY1, 0]]),
        ...UX.map(x => plane(x - 0.13, x + 0.13, UY, DZ, BZ0)), plane(-0.42, 2.42, UY, BZ0, BZ1 + 0.04),
        segShadow([NX, NY, BZ0], [NX, NY, 3.25], 0.05), ...segs
    ], [[DX0, DX1, 0.12], [SX0, DX0, 0.05, 0.2]], { blur: 0.4 });
    sunHull([[2.42, UY, BZ1], [DX1, DY1, DZ], [DX1, DY0, DZ]]).forEach(p => track([p[0] + 0.4, p[1] + 0.4]));
    track([SX0 - 0.1, 0.1]); track(P3(0, UY, BZ1 + 0.1)); track([DX1 + 0.1, 0.15]);
    const files = { "close.svg": lod(0, true), "lod0.svg": lod(0), "lod1.svg": lod(1), "lod2.svg": lod(2), "shadow.svg": sh };
    canvasCheck("gallows", c, track.b);
    writeBuilding(dir, c, CLOSE, files, {
        displayName: "Gallows",
        description: "Gallows in ink and wash, framed in squared oak: a 3.2 x 3.3 m plank scaffold 1.8 m high on posts and stone pads, with girders, joist ends and half-lapped X-braces bolted across the front; a stair with housed treads and a handrail; two uprights on sole plates with raking struts and knee braces under a crossbeam 3 m above the deck, wedged tenons and iron straps at the joints; the noose rope wound round the beam over a double trapdoor with strap hinges, a bolt and a lever.",
        size: { width: 5.2, depth: 3.4, height: 5.1 }
    });
}

// A louvred vent (cupola) astride a ridge that runs east-west at height ridgeZ, its front face at north
// position y: a small box with slatted openings, a pyramid roof and a weathervane arrow. roofZ(x) = the main
// roof's height at the cupola's front face (so its foot follows the slopes). Returns { paint, pts3 }.
function bCupola({ x = 0, y, w, depth, ridgeZ, roofZ, boxH, capH, mat, pal = BPAL.wood, vane = true }) {
    const { INK, f, P, polyD } = ink;
    const x0 = x - w / 2, x1 = x + w / 2, zTop = ridgeZ + boxH, o = 0.15;
    const foot = [P3(x0, y, roofZ(x0)), P3(x, y, ridgeZ), P3(x1, y, roofZ(x1))];
    const face = [foot[0], foot[1], foot[2], P3(x1, y, zTop), P3(x0, y, zTop)];
    const FL = [x0 - o, y - o, zTop], FR = [x1 + o, y - o, zTop], BL = [x0 - o, y + depth + o, zTop], BR = [x1 + o, y + depth + o, zTop], A = [x, y + depth / 2, zTop + capH];
    const sl = { lit: [BL, FL, A].map(p => P3(...p)), mid: [FL, FR, A].map(p => P3(...p)), shade: [FR, BR, A].map(p => P3(...p)) };
    const apex = P3(...A);
    function paint(level, close) {
        const lw = BLD_LW[level], sh = BLD_SH[level];
        let s = bInk(polyD(face), lw, sh) + `<path d="${polyD(face)}" fill="${pal.mid}"/>`;
        if (level < 2) {
            const yt = P3(0, y, zTop)[1] + 0.12, yb = Math.max(foot[0][1], foot[2][1]) - 0.15;
            s += `<path d="${rectD(x0 + 0.12, yt, x1 - 0.12, yb)}" fill="#241b14"/>`;
            let sl2 = "";
            for (let yy = yt + 0.08; yy < yb - 0.02; yy += level === 0 ? 0.13 : 0.2) sl2 += `M${f(x0 + 0.12)} ${f(yy)}H${f(x1 - 0.12)}`;
            s += `<path d="${sl2}" stroke="${pal.lit}" stroke-width="${level === 0 ? ".05" : ".08"}"/>`;
            s += `<path d="${rectD(x0, P3(0, y, zTop)[1], x0 + 0.1, foot[0][1])}" fill="${pal.lit}" opacity=".7"/>`;
        }
        const roofD = polyD(sl.lit) + polyD(sl.mid) + polyD(sl.shade);
        s += bInk(roofD, lw, sh, 1.6) + `<path d="${polyD(sl.lit)}" fill="${mat.lit}"/><path d="${polyD(sl.mid)}" fill="${mat.mid}"/><path d="${polyD(sl.shade)}" fill="${mat.shade}"/>`;
        if (level < 2) s += `<path d="${roofD}" fill="none" stroke="${INK}" stroke-width="${f(lw * 0.8)}" opacity=".6"/>`;
        if (level === 0) {
            let c2 = "";
            for (let k = 1; k < 4; k++) { const t = k / 4, a = [FL[0] + (A[0] - FL[0]) * t, FL[1] + (A[1] - FL[1]) * t, FL[2] + (A[2] - FL[2]) * t], b = [FR[0] + (A[0] - FR[0]) * t, FR[1] + (A[1] - FR[1]) * t, FR[2] + (A[2] - FR[2]) * t]; c2 += `M${P(P3(...a))}L${P(P3(...b))}`; }
            s += `<path d="${c2}" stroke="${INK}" stroke-width=".02" opacity=".55"/>`;
        }
        if (vane) {
            const top = [apex[0], apex[1] - 0.9];
            s += `<path d="M${P(apex)}V${f(top[1])}M${f(apex[0] - 0.42)} ${f(top[1] + 0.2)}H${f(apex[0] + 0.42)}" fill="none" stroke="${INK}" stroke-width="${f(0.035 + lw)}"/>`;
            s += `<path d="M${f(apex[0] - 0.48)} ${f(top[1] + 0.2)}l.14 -.08v.16ZM${f(apex[0] + 0.3)} ${f(top[1] + 0.12)}h.18v.16h-.18Z" fill="${INK}"/><circle cx="${f(apex[0])}" cy="${f(top[1] + 0.2)}" r=".05" fill="${BPAL.ironLit}" stroke="${INK}" stroke-width=".02"/>`;
        }
        return s;
    }
    return { paint, pts3: [FL, FR, BL, BR, A, [x, y + depth / 2, zTop + capH + 0.9]], top: apex[1] - 0.9 };
}
// A pitchfork leaning on a wall: handle from (x, yFoot) up to the tines.
function bPitchfork(x, yFoot, lean, len, level) {
    const { INK, f, P } = ink, lw = BLD_LW[level], a = [x, yFoot], b = [x + lean, yFoot - len];
    const d = ink.norm([b[0] - a[0], b[1] - a[1]]), n = [-d[1], d[0]];
    let tines = "";
    for (const k of [-1, 0, 1]) { const base = [b[0] + n[0] * k * 0.07, b[1] + n[1] * k * 0.07]; tines += `M${P(base)}L${P([base[0] + d[0] * 0.32 + n[0] * k * 0.02, base[1] + d[1] * 0.32])}`; }
    let s = `<path d="M${P(a)}L${P(b)}" stroke="${INK}" stroke-width="${f(0.045 + lw * 2)}"/><path d="M${P(a)}L${P(b)}" stroke="${BPAL.wood.lit}" stroke-width=".045"/>`;
    s += `<path d="${tines}M${P([b[0] - n[0] * 0.08, b[1] - n[1] * 0.08])}L${P([b[0] + n[0] * 0.08, b[1] + n[1] * 0.08])}" fill="none" stroke="${BPAL.iron}" stroke-width="${level === 0 ? ".028" : ".05"}"/>`;
    return s;
}

// ---------------------------------------------------------------- BARN (2026-12-11)
// A large timber barn, 10 x 16 m at true scale, its gable end to the front: dark board-and-batten walls on a
// stone plinth, a steep shingled roof (eaves 4.6 m, ridge 9.4 m) with a louvred cupola and a weathervane, great
// double doors 3.8 x 4 m with one leaf swung open on a hay-filled bay, a hayloft door with hay spilling out and
// a hoist beam with a pulley above it, a shuttered window, hay bales and a pitchfork.
function barnInk(dir) {
    const { INK, f, P, polyD, ringD, scallopRing, hatch, segsD, taperStroke } = ink;
    const c = { upm: 48, w: 672, h: 960, ax: 278, ay: 859 };
    const CLOSE = 2.5, cClose = closeOf(c, CLOSE);
    const r = rng(79901), r3 = rng(79977), r4 = rng(79941);
    const track = boundsOf();
    const HW = 5, D = 16, eaveZ = 4.6, ridgeZ = 9.4, ov = 0.45, ovf = 0.45, pitch = (ridgeZ - eaveZ) / HW;
    const ez = eaveZ - ov * pitch;
    const L0 = [-HW - ov, -ovf, ez], A0 = [0, -ovf, ridgeZ], A1 = [0, D + ovf, ridgeZ], L1 = [-HW - ov, D + ovf, ez];
    const R0 = [HW + ov, -ovf, ez], R1 = [HW + ov, D + ovf, ez];
    const mat = BPAL.shingle, bw = { lit: "#7d6a55", mid: "#5e4d3c", shade: "#3f3328", deep: "#2b231b" }, wd = BPAL.wood, th = BPAL.thatch;
    const roof = bRoof(r, r3, [bSlope([L1, L0, A0, A1], "lit"), bSlope([R0, R1, A1, A0], "shade")], mat,
        { id: "rf", kind: "shingle", gauge: 0.38, tileW: 0.42, zBase: ez, moss: 16, hatchSpacing: 0.15 });
    for (const p of [L0, A0, A1, L1, R0, R1]) track(P3(...p));
    const roofZ = (x) => ridgeZ - Math.abs(x) * pitch;
    const cup = bCupola({ y: 7.4, w: 1.3, depth: 1.3, ridgeZ, roofZ, boxH: 1.25, capH: 1.0, mat });
    track([0, cup.top - 0.1]);
    // ---- the gable wall: boards and battens on a stone plinth
    const topAt = (x) => -(eaveZ + (ridgeZ - eaveZ) * (1 - Math.abs(x) / HW));
    const wall = polyD([[-HW, 0], [HW, 0], [HW, -eaveZ], [0, -ridgeZ + 0.1], [-HW, -eaveZ]]);
    const plinth = stoneCourses(r, -HW, HW, -0.7, 0, 2, 0.34, 0.34);
    let battens = "", grain = "";
    for (let x = -HW + 0.15; x < HW; x += 0.34) battens += `M${f(x)} -.7V${f(topAt(x) + 0.05)}`;
    for (let k = 0; k < 140; k++) { const x = -HW + r3() * 2 * HW, y = -0.8 - r3() * (-topAt(x) - 1.0), L = 0.2 + r3() * 0.5; grain += `M${f(x)} ${f(y)}q${f((r3() - 0.5) * 0.03)} ${f(-L / 2)} 0 ${f(-L)}`; }
    const stains = [[-3.6, -2.5, 0.9], [2.8, -3.2, 0.8], [-1.2, -6.2, 0.7], [4.0, -1.4, 0.6]].map(([x, y, R]) => ringD(scallopRing(r4, { cx: x, cy: y, R, sy: 0.7, size: 0.4, height: 0.2, irregular: 0.4 })));
    // the roof's shadow under the verges
    const vergeShadow = polyD([[-HW, -eaveZ], [0, -ridgeZ + 0.1], [HW, -eaveZ], [HW, -eaveZ + 0.45], [0, -ridgeZ + 0.65], [-HW, -eaveZ + 0.45]]);
    // ---- doors: a frame, the closed left leaf, the right leaf swung open 65 degrees
    const DX = 1.9, DH = 4.0, phi = 65 * Math.PI / 180;
    const ox = DX - DX * Math.cos(phi), oy = 0.5 * DX * Math.sin(phi);
    const openLeaf = [[DX, 0], [ox, oy], [ox, oy - DH], [DX, -DH]];
    const hay = ringD(scallopRing(r, { cx: 0.95, cy: -0.25, R: 1.1, sy: 0.85, size: 0.3, height: 0.25, irregular: 0.2 }));
    const hayStrands = [];
    for (let k = 0; k < 60; k++) { const x = 0.05 + r() * 1.8, y = -0.1 - r() * 1.1, a = -Math.PI / 2 + (r() - 0.5) * 2.4, L = 0.12 + r() * 0.2; hayStrands.push(taperStroke([[x, y], [x + Math.cos(a) * L, y + Math.sin(a) * L]], 0.025)); }
    // ---- hayloft door, hay spilling over its sill; the hoist beam and pulley
    const HX = 0.75, H0 = -6.9, H1 = -5.3;
    const spill = [];
    for (let k = 0; k < 40; k++) { const x = -HX + 0.05 + r() * (2 * HX - 0.1), a = Math.PI / 2 + (r() - 0.5) * 1.2, L = 0.12 + r() * 0.25; spill.push(taperStroke([[x, H1 - 0.05], [x + Math.cos(a) * L * 0.5, H1 + Math.sin(a) * L * 0.5], [x + Math.cos(a) * L, H1 + Math.sin(a) * L]], 0.03, (t) => 1 - t * 0.8)); }
    const loftHay = ringD(scallopRing(r, { cx: 0, cy: H1 - 0.2, R: 0.7, sy: 0.5, size: 0.18, height: 0.3, irregular: 0.15 }));
    const BZ = 8.0, BY = -1.5;
    const beamTop = polyD([P3(-0.13, 0, BZ + 0.26), P3(0.13, 0, BZ + 0.26), P3(0.13, BY, BZ + 0.26), P3(-0.13, BY, BZ + 0.26)]);
    const beamEnd = rectD(-0.13, P3(0, BY, BZ + 0.26)[1], 0.13, P3(0, BY, BZ)[1]);
    const pul = [0, P3(0, BY, BZ)[1] + 0.2];
    const hookY = P3(0, BY, 4.6)[1];
    // ---- props: a shuttered window, hay bales, a pitchfork, weeds
    const wins = { x: -4.05, y0: -2.6, w: 0.95, h: 1.05, cols: 1, rows: 1, id: "w1", shutters: BPAL.shutter, frame: bw };
    const weeds = bWeeds(r, [[-HW + 0.1, 0.05, 1.0], [-2.3, 0.05, 0.8], [2.2, 0.06, 0.7], [HW - 0.1, 0.05, 1.1]]);
    function lod(level, close = false) {
        const lw = BLD_LW[level], sh = BLD_SH[level], detail = level === 0;
        let s = bInk(wall, lw, sh) + `<path d="${wall}" fill="${bw.mid}"/>`;
        if (level < 2) {
            s += `<path d="M${f(-HW)} ${f(-eaveZ)}L-1.2 ${f(topAt(-1.2))}Q-2.6 -2.6 ${f(-HW)} -1.2Z" fill="${bw.lit}" opacity=".55"/>`;
            s += `<path d="${stains.join("")}" fill="${bw.shade}" opacity=".35"/>`;
            s += `<path d="${battens}" stroke="${bw.deep}" stroke-width="${level === 0 ? ".09" : ".12"}"/>`;
            if (detail) s += `<path d="${battens}" transform="translate(-.035 0)" stroke="${bw.lit}" stroke-width=".025" opacity=".6"/>`;
            if (close) s += `<path d="${grain}" fill="none" stroke="${bw.deep}" stroke-width=".014" opacity=".6"/>`;
        }
        s += `<path d="${rectD(-HW, -0.7, HW, 0)}" fill="${level < 2 ? BPAL.stone.mortar : BPAL.stone.shade}"/>`;
        if (level < 2) s += stonesSvg(plinth, BPAL.stone, level);
        s += `<path d="M${f(-HW)} -.7H${f(HW)}" stroke="${INK}" stroke-width="${f(lw)}"/>`;
        // the bay behind the open leaf: dark, hay heaped inside
        s += `<path d="${rectD(0, -DH, DX, -0.02)}" fill="#211912"/>`;
        if (level < 2) {
            s += `<g clip-path="url(#bay)"><path d="${hay}" fill="${th.mid}"/><path d="${hay}" transform="translate(-.12 -.12) scale(1)" fill="${th.lit}" opacity=".5"/>${detail ? `<path d="${hayStrands.join("")}" fill="${th.shade}"/>` : ""}<path d="${rectD(0, -DH, DX, -DH + 1.4)}" fill="#000" opacity=".35"/></g>`;
        }
        // door frame and the closed leaf with its Z-brace
        s += bBeams([[-DX - 0.12, 0, -DX - 0.12, -DH - 0.1, 0.22], [DX + 0.12, 0, DX + 0.12, -DH - 0.1, 0.22], [-DX - 0.25, -DH - 0.12, DX + 0.25, -DH - 0.12, 0.26]], level, close, bw);
        const leaf = rectD(-DX, -DH, 0, -0.02);
        s += `<path d="${leaf}" fill="${wd.mid}" stroke="${INK}" stroke-width="${f(lw * 1.2)}"/>`;
        if (level < 2) {
            s += `<path d="${rectD(-DX, -DH, -DX + 0.35, -0.02)}" fill="${wd.lit}" opacity=".5"/>`;
            let pl = "";
            for (let x = -DX + 0.32; x < -0.05; x += 0.32) pl += `M${f(x)} -.05V${f(-DH + 0.04)}`;
            s += `<path d="${pl}" stroke="${INK}" stroke-width="${detail ? ".02" : ".035"}" opacity=".7"/>`;
        }
        s += bBeams([[-DX + 0.1, -0.35, -0.1, -0.35, 0.2], [-DX + 0.1, -DH + 0.35, -0.1, -DH + 0.35, 0.2], [-DX + 0.2, -0.45, -0.2, -DH + 0.45, 0.18]], level, close, wd);
        // the open leaf, standing out from its hinge
        s += bInk(polyD(openLeaf), lw, sh) + `<path d="${polyD(openLeaf)}" fill="${mix(wd.mid, wd.lit, 0.35)}"/>`;
        if (level < 2) {
            let pl = "";
            for (let k = 1; k < 6; k++) { const t = k / 6, x = DX + (ox - DX) * t, y = oy * t; pl += `M${f(x)} ${f(y - 0.05)}V${f(y - DH + 0.04)}`; }
            s += `<path d="${pl}" stroke="${INK}" stroke-width="${detail ? ".02" : ".035"}" opacity=".7"/>`;
            const at = (t, h) => [DX + (ox - DX) * t, oy * t - h];
            s += `<path d="M${P(at(0.06, 0.35))}L${P(at(0.94, 0.35))}M${P(at(0.06, DH - 0.35))}L${P(at(0.94, DH - 0.35))}M${P(at(0.1, 0.45))}L${P(at(0.9, DH - 0.45))}" stroke="${INK}" stroke-width="${f(0.18 + lw * 2)}"/><path d="M${P(at(0.06, 0.35))}L${P(at(0.94, 0.35))}M${P(at(0.06, DH - 0.35))}L${P(at(0.94, DH - 0.35))}M${P(at(0.1, 0.45))}L${P(at(0.9, DH - 0.45))}" stroke="${wd.lit}" stroke-width=".18"/>`;
            if (detail) s += `<g fill="${BPAL.iron}"><path d="M${P(at(0, 0.3))}L${P(at(0.45, 0.28))}L${P(at(0.45, 0.4))}L${P(at(0, 0.42))}Z"/><path d="M${P(at(0, DH - 0.42))}L${P(at(0.45, DH - 0.44))}L${P(at(0.45, DH - 0.32))}L${P(at(0, DH - 0.3))}Z"/></g>`;
        }
        // hayloft door: an open hatch, hay over the sill, its two leaves folded back against the wall
        s += `<path d="${rectD(-HX, H0, HX, H1)}" fill="#211912" stroke="${INK}" stroke-width="${f(lw * 1.2)}"/>`;
        if (level < 2) s += `<path d="${loftHay}" fill="${th.mid}"/><path d="${spill.join("")}" fill="${th.lit}" stroke="${INK}" stroke-width=".008"/>`;
        for (const sx of [-HX - 0.78, HX + 0.04]) s += `<path d="${rectD(sx, H0, sx + 0.74, H1)}" fill="${wd.mid}" stroke="${INK}" stroke-width="${f(lw)}"/>` + (level < 2 ? `<path d="M${f(sx + 0.37)} ${f(H0)}V${f(H1)}M${f(sx)} ${f(H0 + 0.3)}H${f(sx + 0.74)}M${f(sx)} ${f(H1 - 0.3)}H${f(sx + 0.74)}" stroke="${INK}" stroke-width="${detail ? ".02" : ".035"}" opacity=".7"/>` : "");
        s += bBeams([[-HX - 0.1, H1 + 0.08, HX + 0.1, H1 + 0.08, 0.16]], level, close, bw);
        s += bWindow(wins, level, close, lw);
        // shadow of the verges on the wall, hatched
        s += `<path d="${vergeShadow}" fill="${mat.deep}" opacity="${level < 2 ? 0.4 : 0.45}"/>`;
        if (detail) s += `<path d="${segsD(hatch(rng(79951), { inside: [[[-HW, -eaveZ], [0, -ridgeZ + 0.1], [HW, -eaveZ], [HW, -eaveZ + 0.42], [0, -ridgeZ + 0.62], [-HW, -eaveZ + 0.42]]], angle: -0.95, spacing: close ? 0.05 : 0.09, drop: 0.25, minLen: 0.05 }))}" stroke="${INK}" stroke-width=".02" opacity=".5"/>`;
        // ---- roof, bargeboards, cupola
        s += roof.paint(level, close);
        s += bBarge({ A: L0, B: A0, A2: R0 }, level, close, bw);
        s += cup.paint(level, close);
        // ---- hoist beam, pulley, rope and hook
        s += bInk(beamTop + beamEnd, lw, sh) + `<path d="${beamTop}" fill="${wd.lit}"/><path d="${beamEnd}" fill="${wd.mid}"/>`;
        s += `<path d="M${f(-0.1)} ${f(pul[1])}V${f(hookY)}M.1 ${f(pul[1])}V${f(H0 + 0.25)}" stroke="${INK}" stroke-width="${f(0.03 + lw * 2)}"/><path d="M-.1 ${f(pul[1])}V${f(hookY)}M.1 ${f(pul[1])}V${f(H0 + 0.25)}" stroke="#a68d5d" stroke-width=".03"/>`;
        s += `<circle cx="0" cy="${f(pul[1])}" r=".13" fill="${wd.mid}" stroke="${INK}" stroke-width="${f(lw * 1.2)}"/><path d="M0 ${f(pul[1] - 0.13)}V${f(P3(0, BY, BZ)[1])}" stroke="${BPAL.iron}" stroke-width=".05"/>`;
        s += `<path d="M-.1 ${f(hookY)}q0 .14 .1 .14q.1 0 .1 -.09" fill="none" stroke="${INK}" stroke-width="${f(0.045 + lw)}"/><path d="M-.1 ${f(hookY)}q0 .14 .1 .14q.1 0 .1 -.09" fill="none" stroke="${BPAL.ironLit}" stroke-width=".03"/>`;
        // ---- bales, pitchfork, weeds
        s += bBale(r3, 2.45, 3.45, 0.32, 0.46, 0.5, level) + bBale(r3, 3.5, 4.5, 0.36, 0.46, 0.5, level) + bBale(r3, 2.95, 3.95, -0.16, 0.46, 0.5, level);
        s += bPitchfork(4.75, 0.05, 0.28, 1.75, level);
        s += weeds(level);
        return doc(close ? cClose : c, s, roof.defs + `<clipPath id="bay"><path d="${rectD(0, -DH, DX, -0.02)}"/></clipPath>`);
    }
    const sh = shadowDoc(c, [sunHull([[-HW, 0, 0], [HW, 0, 0], [-HW, D, 0], [HW, D, 0], L0, A0, A1, L1, R0, R1, ...cup.pts3]), sunPoly([[-0.13, BY, BZ], [0.13, BY, BZ], [0.13, 0, BZ], [-0.13, 0, BZ]])], [[-HW, HW], [2.45, 4.5, 0.36, 0.25]]);
    sunHull([R0, R1, A1, ...cup.pts3]).forEach(p => track([p[0] + 0.6, p[1] + 0.6]));
    sunHull([R0]).forEach(p => track([p[0] + 0.6, p[1] + 0.6]));
    const files = { "close.svg": lod(0, true), "lod0.svg": lod(0), "lod1.svg": lod(1), "lod2.svg": lod(2), "shadow.svg": sh };
    canvasCheck("barn", c, track.b);
    writeBuilding(dir, c, CLOSE, files, {
        displayName: "Barn",
        description: "Large timber barn in ink and wash, 10 x 16 m with its gable to the front: dark board-and-batten walls on a stone plinth, a shingled roof with a louvred cupola and weathervane, great double doors with one leaf open on a bay of hay, a hayloft door with a hoist beam and pulley, a shuttered window, hay bales and a pitchfork.",
        size: { width: 10.9, depth: 16.9, height: 11.6 }
    });
}

// A horse's head looking out over a stable door, in profile facing west: (x, y) = where its neck meets the top
// of the lower door leaf. pal = coat { lit, mid, shade }, mane colour, blaze (white face stripe) or not.
function bHorseHead(x, y, pal, mane, blaze, level, close) {
    const { INK, f, P } = ink, lw = BLD_LW[level];
    const T = (pts) => pts.map(([a, b]) => P([x + a, y + b]));
    const head = `M${T([[0.2, 0.02]])}C${T([[0.24, -0.28], [0.14, -0.52], [0.04, -0.64]]).join(" ")}L${T([[0.07, -0.8]])}L${T([[-0.01, -0.68]])}L${T([[-0.04, -0.79]])}L${T([[-0.08, -0.65]])}C${T([[-0.2, -0.6], [-0.4, -0.42], [-0.52, -0.3]]).join(" ")}C${T([[-0.6, -0.24], [-0.6, -0.13], [-0.51, -0.1]]).join(" ")}C${T([[-0.42, -0.08], [-0.3, -0.14], [-0.2, -0.19]]).join(" ")}C${T([[-0.11, -0.22], [-0.07, -0.12], [-0.12, 0.02]]).join(" ")}Z`;
    let s = `<path d="${head}" fill="${INK}" stroke="${INK}" stroke-width="${f(lw * 2)}"/><path d="${head}" fill="${pal.mid}"/>`;
    if (level === 2) return s;
    s += `<path d="M${T([[-0.08, -0.62]])}C${T([[-0.2, -0.57], [-0.38, -0.41], [-0.49, -0.3]]).join(" ")}L${T([[-0.4, -0.3]])}C${T([[-0.3, -0.38], [-0.15, -0.52], [-0.04, -0.58]]).join(" ")}Z" fill="${pal.lit}"/>`;
    s += `<path d="M${T([[0.2, 0.02]])}C${T([[0.23, -0.25], [0.15, -0.45], [0.06, -0.58]]).join(" ")}L${T([[0.02, -0.5]])}C${T([[0.08, -0.35], [0.1, -0.15], [0.08, 0.02]]).join(" ")}Z" fill="${pal.shade}"/>`;
    s += `<path d="M${T([[0.04, -0.66]])}C${T([[0.16, -0.5], [0.22, -0.3], [0.21, 0.0]]).join(" ")}" fill="none" stroke="${mane}" stroke-width=".07"/><path d="M${T([[-0.02, -0.7]])}Q${T([[-0.1, -0.68], [-0.14, -0.6]]).join(" ")}" fill="none" stroke="${mane}" stroke-width=".045"/>`;
    if (blaze) s += `<path d="M${T([[-0.12, -0.6]])}C${T([[-0.25, -0.5], [-0.4, -0.37], [-0.5, -0.24]]).join(" ")}" fill="none" stroke="#efe9dc" stroke-width=".045"/>`;
    s += `<circle cx="${f(x - 0.2)}" cy="${f(y - 0.47)}" r=".025" fill="#16110d"/><circle cx="${f(x - 0.53)}" cy="${f(y - 0.2)}" r=".015" fill="#16110d"/>`;
    if (level === 0) s += `<path d="M${T([[-0.36, -0.12]])}Q${T([[-0.25, -0.3], [-0.06, -0.5]]).join(" ")}M${T([[-0.27, -0.33]])}L${T([[-0.19, -0.16]])}" fill="none" stroke="#3a2a1e" stroke-width=".022"/>`;
    if (close) s += `<path d="M${T([[-0.05, -0.36]])}q.06 .08 .05 .2M${T([[0.12, -0.3]])}q.03 .15 .02 .28" fill="none" stroke="${pal.shade}" stroke-width=".012"/>`;
    return s;
}

// ---------------------------------------------------------------- STABLE (2026-12-11)
// A village stable, 14 x 6 m at true scale: weatherboarded walls on a low stone plinth under a hipped clay-tile
// roof (eaves 3 m) with a louvred ridge vent; four stalls with Dutch doors (1.2 x 2.2 m), their upper leaves
// folded back, two horses looking out, a saddle over one door, a water trough, a tack room with a window,
// a hay bale and a pitchfork.
function stableInk(dir) {
    const { INK, f, P, polyD, ringD, scallopRing, hatch, segsD, taperStroke } = ink;
    const c = { upm: 64, w: 1120, h: 784, ax: 490, ay: 672 };
    const CLOSE = 2, cClose = closeOf(c, CLOSE);
    const r = rng(80101), r3 = rng(80177), r4 = rng(80141);
    const track = boundsOf();
    const HW = 7, D = 6, eaveZ = 3.0, ridgeZ = 6.0, ov = 0.45, RX = 4.0;
    const FL = [-HW - ov, -ov, eaveZ], FR = [HW + ov, -ov, eaveZ], BL = [-HW - ov, D + ov, eaveZ], BR = [HW + ov, D + ov, eaveZ];
    const RL = [-RX, D / 2, ridgeZ], RR = [RX, D / 2, ridgeZ];
    const mat = BPAL.clay, wd = BPAL.wood, board = { lit: "#a07a52", mid: "#86633f", shade: "#5f452c", deep: "#3e2d1d" };
    const roof = bRoof(r, r3, [bSlope([BL, FL, RL], "lit"), bSlope([FR, BR, RR], "shade"), bSlope([FL, FR, RR, RL], "mid")], mat,
        { id: "rf", kind: "clay", gauge: 0.34, tileW: 0.3, zBase: eaveZ, moss: 12, hatchSpacing: 0.15 });
    for (const p of [FL, FR, BL, BR, RL, RR]) track(P3(...p));
    const mainZ = (Y) => eaveZ + (Y + ov) / (D / 2 + ov) * (ridgeZ - eaveZ);
    const cup = bCupola({ y: D / 2 - 0.5, w: 1.0, depth: 1.0, ridgeZ, roofZ: () => ridgeZ, boxH: 0.95, capH: 0.8, mat, pal: wd });
    track([0, cup.top - 0.1]);
    // ---- walls: weatherboards, corner and bay posts, a plinth
    const wallTop = P3(0, -ov, eaveZ)[1] + 0.12;
    const wall = rectD(-HW, wallTop, HW, 0);
    let boards = "", boardShadow = "";
    for (let y = -0.4; y > wallTop; y -= 0.24) { boards += `M${f(-HW)} ${f(y)}H${f(HW)}`; boardShadow += rectD(-HW, y, HW, y + 0.05); }
    const grain = [];
    for (let k = 0; k < 90; k++) { const y = -0.45 - r3() * (-wallTop - 0.5), x = -HW + r3() * (2 * HW - 0.95), L = 0.3 + r3() * 0.6; grain.push(`M${f(x)} ${f(y)}q${f(L / 2)} ${f((r3() - 0.5) * 0.03)} ${f(L)} 0`); }
    const plinth = stoneCourses(r, -HW, HW, -0.4, 0, 1, 0.34, 0.34);
    const stalls = [-5.5, -2.5, 0.5, 3.5];
    const posts = [-HW + 0.1, -4.0, -1.0, 2.0, 5.0, HW - 0.1].map(x => [x, -0.4, x, wallTop + 0.08, 0.2]);
    const beams = [...posts, [-HW + 0.1, wallTop + 0.1, HW - 0.1, wallTop + 0.1, 0.2]];
    const stains = [[-6.0, -1.0, 0.6], [-0.4, -1.8, 0.5], [4.2, -1.2, 0.55], [6.2, -2.0, 0.4]].map(([x, y, R]) => ringD(scallopRing(r4, { cx: x, cy: y, R, sy: 0.6, size: 0.3, height: 0.2, irregular: 0.4 })));
    const DW = 0.6, DT = -2.2, DM = -1.15;
    // ---- props
    const trough = boxFaces(-1.78, -0.22, -0.62, -0.08, 0, 0.55);
    const bucket = bBarrel(r3, 2.2, 0.22, 0.17, 0.3, "bk");
    const weeds = bWeeds(r, [[-HW + 0.1, 0.05, 0.9], [-4.0, 0.05, 0.7], [2.0, 0.05, 0.6], [HW - 0.1, 0.05, 1.0]]);
    function lod(level, close = false) {
        const lw = BLD_LW[level], sh = BLD_SH[level], detail = level === 0;
        let s = bInk(wall, lw, sh) + `<path d="${wall}" fill="${board.mid}"/>`;
        if (level < 2) {
            s += `<path d="M${f(-HW)} ${f(wallTop)}H0Q-3 -1.4 ${f(-HW)} -.9Z" fill="${board.lit}" opacity=".55"/><path d="${stains.join("")}" fill="${board.shade}" opacity=".35"/>`;
            s += `<path d="${boardShadow}" fill="${board.deep}" opacity="${detail ? 0.55 : 0.4}"/>`;
            if (detail) s += `<path d="${boards}" stroke="${INK}" stroke-width=".016" opacity=".6"/>`;
            if (close) s += `<path d="${grain.join("")}" fill="none" stroke="${board.deep}" stroke-width=".012" opacity=".55"/>`;
        }
        s += `<path d="${rectD(-HW, -0.4, HW, 0)}" fill="${level < 2 ? BPAL.stone.mortar : BPAL.stone.shade}"/>`;
        if (level < 2) s += stonesSvg(plinth, BPAL.stone, level);
        s += bBeams(beams, level, close, BPAL.timber);
        // stall doors: the dark stall beyond, the upper leaf folded back, the lower leaf shut
        stalls.forEach((x, i) => {
            const x0 = x - DW, x1 = x + DW;
            s += `<path d="${rectD(x0, DT, x1, DM)}" fill="#1e1710" stroke="${INK}" stroke-width="${f(lw * 1.2)}"/>`;
            if (level < 2) s += `<path d="${rectD(x0, DT, x1, DT + 0.35)}" fill="#000" opacity=".3"/>`;
            // upper leaf folded back against the wall to the east (the last one opens inward, clear of the window)
            const lx = x1 + 0.04, lW = (x1 - x0) * 0.92;
            if (i < 3) s += `<path d="${rectD(lx, DT, lx + lW, DM)}" fill="${wd.mid}" stroke="${INK}" stroke-width="${f(lw)}"/>`;
            if (level < 2 && i < 3) s += `<path d="M${f(lx + lW / 3)} ${f(DT)}V${f(DM)}M${f(lx + 2 * lW / 3)} ${f(DT)}V${f(DM)}M${f(lx)} ${f(DT + 0.18)}H${f(lx + lW)}M${f(lx)} ${f(DM - 0.18)}H${f(lx + lW)}" stroke="${INK}" stroke-width="${detail ? ".018" : ".03"}" opacity=".65"/>`;
            // lower leaf with a ledge
            s += `<path d="${rectD(x0, DM, x1, -0.02)}" fill="${wd.mid}" stroke="${INK}" stroke-width="${f(lw * 1.2)}"/>`;
            if (level < 2) {
                s += `<path d="${rectD(x0, DM, x0 + 0.2, -0.02)}" fill="${wd.lit}" opacity=".55"/><path d="M${f(x0 + 0.4)} ${f(DM + 0.05)}V-.05M${f(x0 + 0.8)} ${f(DM + 0.05)}V-.05" stroke="${INK}" stroke-width="${detail ? ".018" : ".03"}" opacity=".7"/>`;
                s += `<path d="M${f(x0 + 0.08)} ${f(DM + 0.2)}H${f(x1 - 0.08)}M${f(x0 + 0.08)} -.22H${f(x1 - 0.08)}M${f(x0 + 0.12)} -.28L${f(x1 - 0.12)} ${f(DM + 0.26)}" stroke="${INK}" stroke-width="${f(0.11 + lw * 2)}"/><path d="M${f(x0 + 0.08)} ${f(DM + 0.2)}H${f(x1 - 0.08)}M${f(x0 + 0.08)} -.22H${f(x1 - 0.08)}M${f(x0 + 0.12)} -.28L${f(x1 - 0.12)} ${f(DM + 0.26)}" stroke="${wd.lit}" stroke-width=".11"/>`;
            }
            s += `<path d="${rectD(x0 - 0.06, DM - 0.08, x1 + 0.06, DM + 0.02)}" fill="${wd.lit}" stroke="${INK}" stroke-width="${f(lw)}"/>`;
            if (detail) s += `<circle cx="${f(x1 - 0.12)}" cy="${f(DM + 0.45)}" r=".035" fill="${BPAL.iron}"/><path d="M${f(x1 - 0.12)} ${f(DM + 0.45)}h.14" stroke="${BPAL.iron}" stroke-width=".03"/>`;
            // a lintel over the door
            s += bBeams([[x0 - 0.12, DT - 0.1, x1 + 0.12, DT - 0.1, 0.18]], level, close, BPAL.timber);
        });
        // tack room window
        s += bWindow({ x: 5.55, y0: -2.15, w: 0.95, h: 1.05, cols: 2, rows: 2, id: "tw", shutters: BPAL.shutter }, level, close, lw);
        // the roof's shadow along the top of the wall
        s += `<path d="${rectD(-HW, wallTop, HW, wallTop + 0.3)}" fill="${mat.deep}" opacity="${level < 2 ? 0.38 : 0.45}"/>`;
        if (detail) s += `<path d="${segsD(hatch(rng(80151), { inside: [[[-HW, wallTop], [HW, wallTop], [HW, wallTop + 0.28], [-HW, wallTop + 0.28]]], angle: -0.95, spacing: close ? 0.05 : 0.09, drop: 0.25, minLen: 0.05 }))}" stroke="${INK}" stroke-width=".02" opacity=".5"/>`;
        // ---- horses looking out of the second and fourth stalls; a saddle over the first door
        s += bHorseHead(-2.45, DM - 0.02, { lit: "#a86f45", mid: "#8a5634", shade: "#5e3820" }, "#2f241b", true, level, close);
        s += bHorseHead(3.55, DM - 0.02, { lit: "#d6d0c6", mid: "#a9a39a", shade: "#77726a" }, "#5a554e", false, level, close);
        {
            const x = -5.5, y = DM;
            const seat = `M${f(x - 0.42)} ${f(y - 0.02)}Q${f(x - 0.38)} ${f(y - 0.2)} ${f(x - 0.2)} ${f(y - 0.14)}Q${f(x)} ${f(y - 0.08)} ${f(x + 0.22)} ${f(y - 0.16)}Q${f(x + 0.4)} ${f(y - 0.24)} ${f(x + 0.42)} ${f(y - 0.02)}Z`;
            const skirt = `M${f(x - 0.4)} ${f(y - 0.02)}H${f(x + 0.4)}L${f(x + 0.34)} ${f(y + 0.42)}Q${f(x)} ${f(y + 0.5)} ${f(x - 0.34)} ${f(y + 0.42)}Z`;
            s += bInk(seat + skirt, lw, [sh[0] * 0.5, sh[1] * 0.5]) + `<path d="${skirt}" fill="#7a4a2a"/><path d="${seat}" fill="#9a603a"/>`;
            if (level < 2) s += `<path d="M${f(x - 0.1)} ${f(y + 0.05)}V${f(y + 0.75)}" stroke="#3b2618" stroke-width=".05"/><path d="M${f(x - 0.2)} ${f(y + 0.75)}h.2v.12h-.2Z" fill="none" stroke="${BPAL.iron}" stroke-width=".03"/><path d="M${f(x - 0.34)} ${f(y + 0.05)}Q${f(x)} ${f(y + 0.12)} ${f(x + 0.34)} ${f(y + 0.05)}" fill="none" stroke="#c18a5a" stroke-width=".03"/>`;
        }
        // ---- roof, fascia, ridge vent
        s += roof.paint(level, close);
        const fa = P3(-HW - ov, -ov, eaveZ), fb = P3(HW + ov, -ov, eaveZ), fascia = rectD(fa[0], fa[1], fb[0], fa[1] + 0.14);
        s += bInk(fascia, lw, sh, 1.5) + `<path d="${fascia}" fill="${wd.mid}"/>`;
        if (level < 2) s += `<path d="M${P([fa[0], fa[1] + 0.03])}H${f(fb[0])}" stroke="${wd.lit}" stroke-width=".04"/>`;
        s += cup.paint(level, close);
        // ---- trough, bucket, bale, pitchfork
        s += bInk(polyD(trough.front) + polyD(trough.top), lw, sh) + `<path d="${polyD(trough.front)}" fill="${wd.mid}"/><path d="${polyD(trough.top)}" fill="${wd.shade}"/>`;
        s += `<path d="${rectD(-1.68, trough.top[2][1] + 0.05, -0.32, trough.top[0][1] - 0.05)}" fill="${BPAL.water}"/>`;
        if (level < 2) s += `<path d="M-1.5 ${f(trough.top[0][1] - 0.12)}H-.9" stroke="${BPAL.waterLit}" stroke-width=".035"/><path d="M-1.78 ${f(trough.front[2][1] + 0.18)}H-.22" stroke="${INK}" stroke-width="${detail ? ".018" : ".03"}" opacity=".6"/><path d="${rectD(-1.78, trough.front[2][1], -1.66, trough.front[0][1])}" fill="${wd.lit}"/>`;
        s += bucket(level, close);
        s += bBale(r3, 5.9, 6.9, 0.36, 0.46, 0.5, level);
        s += bPitchfork(-6.7, 0.1, 0.22, 1.7, level);
        s += weeds(level);
        return doc(close ? cClose : c, s, roof.defs);
    }
    const sh = shadowDoc(c, [sunHull([[-HW, 0, 0], [HW, 0, 0], [-HW, D, 0], [HW, D, 0], FL, FR, BL, BR, RL, RR, ...cup.pts3])], [[-HW, HW]]);
    sunHull([FR, BR, RR, ...cup.pts3]).forEach(p => track([p[0] + 0.6, p[1] + 0.6]));
    const files = { "close.svg": lod(0, true), "lod0.svg": lod(0), "lod1.svg": lod(1), "lod2.svg": lod(2), "shadow.svg": sh };
    canvasCheck("stable", c, track.b);
    writeBuilding(dir, c, CLOSE, files, {
        displayName: "Stable",
        description: "Village stable in ink and wash, 14 x 6 m: weatherboarded walls on a stone plinth under a hipped clay-tile roof with a louvred ridge vent, four stalls with Dutch doors, two horses looking out, a saddle over a door, a water trough, a tack room window, a hay bale and a pitchfork.",
        size: { width: 14.9, depth: 6.9, height: 7.75 }
    });
}

// ---------------------------------------------------------------- SILO (2026-12-11)
// A round stone granary tower, 5 m across and 9 m to the eaves at true scale, under a conical shingled roof
// rising to 12.6 m with a capped finial: an arched door at its foot, slit vents, a loading hatch high up with
// a hoist beam, pulley and a sack on the rope, and sacks and a barrel at its foot.
function siloInk(dir) {
    const { INK, f, P, polyD, hatch, segsD } = ink;
    const c = { upm: 48, w: 544, h: 872, ax: 154, ay: 716 };
    const CLOSE = 2.5, cClose = closeOf(c, CLOSE);
    const r = rng(80301), r3 = rng(80377);
    const track = boundsOf();
    const R = 2.5, CY = R, WZ = 9.0, ER = 2.95, EZ = 8.8, AZ = 12.6;
    const st = BPAL.stone, mat = BPAL.shingle, wd = BPAL.wood;
    // the visible front half of the wall
    const front = (z) => ringArc(0, CY, R, z, Math.PI, TAU, 40);
    const wallPoly = [...front(0), ...front(WZ).reverse()];
    const stones = roundStones(r, 0, CY, () => R, 0, WZ, 26, { len: 0.6, lenRand: 0.35, gap: 0.03 });
    const plinth = roundStones(r, 0, CY, () => R + 0.12, 0, 0.62, 1, { len: 0.95, lenRand: 0.4, gap: 0.035 });
    const litWash = [...ringArc(0, CY, R, 0, Math.PI, Math.PI + 0.9, 12), ...ringArc(0, CY, R, WZ, Math.PI + 0.9, Math.PI, 12)];
    const shadePoly = [...ringArc(0, CY, R, 0, TAU - 1.2, TAU, 12), ...ringArc(0, CY, R, WZ, TAU, TAU - 1.2, 12)];
    const eaveBand = [...ringArc(0, CY, R, WZ - 0.6, Math.PI, TAU, 40), ...ringArc(0, CY, R, WZ, TAU, Math.PI, 40)];
    // the cone: toned gores, shingles in courses, hatching on its shaded side
    const vis0 = Math.PI - Math.asin(ER / (AZ - EZ)), vis1 = TAU + Math.asin(ER / (AZ - EZ));
    const rCone = (z) => Math.max(0.001, ER * (AZ - z) / (AZ - EZ));
    const gores = revolve([[ER, EZ], [0.0001, AZ]], 0, CY, 48);
    const apex = P3(0, CY, AZ);
    const coneSil = [apex, ...ringArc(0, CY, ER, EZ, vis0, vis1, 48)];
    coneSil.forEach(track);
    const shingles = roundStones(r, 0, CY, rCone, EZ, AZ - 0.45, 13, { len: 0.34, lenRand: 0.12, gap: 0.012, a0: vis0, a1: vis1 });
    let courses = "";
    for (let k = 0; k <= 13; k++) { const z = EZ + k * (AZ - 0.45 - EZ) / 13; courses += "M" + ringArc(0, CY, rCone(z), z, vis0, vis1, 30).map(P).join("L"); }
    const coneShade = gores.filter(g => g.t < -0.3).map(g => g.poly);
    const coneHatch = hatch(r, { inside: coneShade, angle: -0.95, spacing: 0.15, drop: 0.2 });
    const coneHatchC = hatch(r3, { inside: coneShade, angle: -0.95, spacing: 0.08, drop: 0.25, minLen: 0.06 });
    const wallHatch = hatch(r, { inside: [shadePoly], angle: -0.95, spacing: 0.13, drop: 0.3 });
    // slit vents round the wall, and the hatch, beam and pulley at the front
    const slit = (a, z0, z1, w) => { const ca = Math.cos(a), sa = Math.abs(Math.sin(a)), x = R * ca, yo = -0.5 * (CY + R * Math.sin(a)); return rectD(x - w * sa / 2, -z1 + yo, x + w * sa / 2, -z0 + yo); };
    const slits = [[Math.PI * 1.5 - 0.75, 3.4, 4.3], [Math.PI * 1.5 + 0.75, 3.4, 4.3], [Math.PI * 1.5 - 0.9, 6.3, 7.1], [Math.PI * 1.5 + 0.9, 6.3, 7.1]].map(([a, z0, z1]) => slit(a, z0, z1, 0.16)).join("");
    const BZ = 8.15, BY = -1.3;
    const beamTop = polyD([P3(-0.12, 0, BZ + 0.24), P3(0.12, 0, BZ + 0.24), P3(0.12, BY, BZ + 0.24), P3(-0.12, BY, BZ + 0.24)]);
    const beamEnd = rectD(-0.12, P3(0, BY, BZ + 0.24)[1], 0.12, P3(0, BY, BZ)[1]);
    const pulY = P3(0, BY, BZ)[1] + 0.18, sackY = P3(0, BY, 4.9)[1];
    const weeds = bWeeds(r, [[-2.2, -0.25, 0.9], [1.9, -0.2, 0.8], [0.9, 0.03, 0.6]]);
    const barrel = bBarrel(r3, 1.95, 0.05, 0.3, 0.8, "br");
    function lod(level, close = false) {
        const lw = BLD_LW[level], sh = BLD_SH[level], detail = level === 0;
        let s = bInk(polyD(wallPoly), lw, sh) + `<path d="${polyD(wallPoly)}" fill="${level < 2 ? st.mortar : st.mid}"/>`;
        if (level < 2) s += roundStonesSvg(stones, st, level);
        else s += `<path d="${polyD(litWash)}" fill="${st.lit}"/><path d="${polyD(shadePoly)}" fill="${st.shade}"/>`;
        if (level < 2) {
            s += `<path d="${polyD(litWash)}" fill="${st.lit}" opacity=".2"/><path d="${polyD(shadePoly)}" fill="#1f1b16" opacity=".22"/>`;
            if (detail) s += `<path d="${segsD(wallHatch)}" stroke="${INK}" stroke-width=".02" opacity=".45"/>`;
            const pr = (z) => ringArc(0, CY, R + 0.12, z, Math.PI, TAU, 40);
            const pp = polyD([...pr(0), ...pr(0.62).reverse()]);
            s += bInk(pp, lw, [sh[0] * 0.6, sh[1] * 0.6]) + `<path d="${pp}" fill="${mix(st.mortar, "#000", 0.2)}"/>` + roundStonesSvg(plinth, { lit: mix(st.mid, "#b9ab8c", 0.4), shade: mix(st.shade, st.mortar, 0.4) }, level) + `<path d="M${pr(0.62).map(ink.P).join("L")}" fill="none" stroke="${st.lit}" stroke-width=".05"/>`;
        }
        s += `<path d="${slits}" fill="#1d1711" stroke="${INK}" stroke-width="${f(lw)}"/>`;
        // the eave's shadow on the wall
        s += `<path d="${polyD(eaveBand)}" fill="${mat.deep}" opacity="${level < 2 ? 0.45 : 0.5}"/>`;
        // the door and the loading hatch
        s += bDoor(r3, { x0: -0.55, x1: 0.55, top: -2.15, arch: true, planks: 4, surround: st }, level, close, lw);
        const h0 = -7.7, h1 = -6.5;
        s += `<path d="${rectD(-0.45, h0, 0.45, h1)}" fill="#1d1711" stroke="${INK}" stroke-width="${f(lw * 1.2)}"/>`;
        s += `<path d="${rectD(-1.3, h0, -0.5, h1)}" fill="${wd.mid}" stroke="${INK}" stroke-width="${f(lw)}"/>`;
        if (level < 2) s += `<path d="M-1.03 ${f(h0)}V${f(h1)}M-.76 ${f(h0)}V${f(h1)}M-1.3 ${f(h0 + 0.2)}H-.5M-1.3 ${f(h1 - 0.2)}H-.5" stroke="${INK}" stroke-width="${detail ? ".02" : ".035"}" opacity=".7"/><path d="${rectD(-0.55, h1, 0.55, h1 + 0.12)}" fill="${st.lit}" stroke="${INK}" stroke-width="${f(lw)}"/>`;
        // ---- the cone roof
        s += bInk(polyD(coneSil), lw * 2.4, sh, 1);
        for (const g of gores) s += `<path d="${polyD(g.poly)}" fill="${mat[toneOf(g.t)]}" stroke="${mat[toneOf(g.t)]}" stroke-width=".02"/>`;
        if (level < 2) {
            s += `<clipPath id="cn"><path d="${polyD(coneSil)}"/></clipPath><g clip-path="url(#cn)">`;
            if (detail) s += roundStonesSvg(shingles, { lit: mat.pale, shade: mat.deep }, 1, 0.45);
            s += `<path d="${courses}" fill="none" stroke="${INK}" stroke-width="${f(detail ? (close ? 0.022 : 0.028) : 0.05)}" opacity="${detail ? 0.75 : 0.5}"/>`;
            if (detail) s += `<path d="${segsD(close ? coneHatchC : coneHatch)}" stroke="${INK}" stroke-width="${close ? ".016" : ".022"}" opacity=".55"/>`;
            s += `</g>`;
        }
        // the eave's edge and a capped finial
        s += `<path d="M${ringArc(0, CY, ER, EZ, vis0, vis1, 48).map(P).join("L")}" fill="none" stroke="${INK}" stroke-width="${f(lw * 2)}"/>`;
        const cap = `M${f(-0.32)} ${f(apex[1] + 0.32)}L0 ${f(apex[1] - 0.25)}L.32 ${f(apex[1] + 0.32)}Q0 ${f(apex[1] + 0.42)} -.32 ${f(apex[1] + 0.32)}Z`;
        s += bInk(cap, lw, sh) + `<path d="${cap}" fill="${wd.mid}"/><path d="M0 ${f(apex[1] - 0.2)}V${f(apex[1] - 0.75)}" stroke="${INK}" stroke-width="${f(0.05 + lw * 2)}"/><path d="M0 ${f(apex[1] - 0.2)}V${f(apex[1] - 0.75)}" stroke="${BPAL.ironLit}" stroke-width=".05"/><circle cx="0" cy="${f(apex[1] - 0.78)}" r=".08" fill="${BPAL.iron}" stroke="${INK}" stroke-width="${f(lw)}"/>`;
        // ---- hoist beam, pulley, rope and a sack on its way up
        s += bInk(beamTop + beamEnd, lw, sh) + `<path d="${beamTop}" fill="${wd.lit}"/><path d="${beamEnd}" fill="${wd.mid}"/>`;
        s += `<path d="M-.1 ${f(pulY)}V${f(sackY - 0.55)}M.1 ${f(pulY)}V${f(h0 + 0.3)}" stroke="${INK}" stroke-width="${f(0.03 + lw * 2)}"/><path d="M-.1 ${f(pulY)}V${f(sackY - 0.55)}M.1 ${f(pulY)}V${f(h0 + 0.3)}" stroke="#a68d5d" stroke-width=".03"/>`;
        s += `<circle cx="0" cy="${f(pulY)}" r=".12" fill="${wd.mid}" stroke="${INK}" stroke-width="${f(lw * 1.2)}"/>`;
        s += bSack(r3, -0.1, sackY, 0.42, 0.6, level);
        // ---- sacks, a barrel, weeds at the foot
        s += bSack(r3, -1.75, 0.08, 0.45, 0.62, level) + bSack(r3, -1.25, 0.22, 0.42, 0.56, level);
        s += barrel(level, close);
        s += weeds(level);
        return doc(close ? cClose : c, s);
    }
    const pts = [];
    for (let k = 0; k < 24; k++) { const a = k / 24 * TAU; pts.push([R * Math.cos(a), CY + R * Math.sin(a), 0], [ER * Math.cos(a), CY + ER * Math.sin(a), EZ]); }
    pts.push([0, CY, AZ + 0.8]);
    const sh = shadowDoc(c, [sunHull(pts), sunPoly([[-0.12, BY, BZ], [0.12, BY, BZ], [0.12, 0, BZ], [-0.12, 0, BZ]])], [[-1.2, 1.2, 0.0, 0.25]]);
    sunHull(pts).forEach(p => track([p[0] + 0.6, p[1] + 0.6]));
    track([0, apex[1] - 0.9]);
    const files = { "close.svg": lod(0, true), "lod0.svg": lod(0), "lod1.svg": lod(1), "lod2.svg": lod(2), "shadow.svg": sh };
    canvasCheck("silo", c, track.b);
    writeBuilding(dir, c, CLOSE, files, {
        displayName: "Silo",
        description: "Round stone granary tower in ink and wash, 5 m across and 12.6 m to its finial: coursed rubble walls, a conical shingled roof, an arched door, slit vents, a loading hatch with a hoist beam, pulley and a sack on the rope, sacks and a barrel at its foot.",
        size: { width: 5.9, depth: 5.9, height: 13.4 }
    });
}

// The ground shadow of a thin straight member from 3D point a to b, as a screen quad of width w.
function segShadow(a, b, w) {
    const p = SUN3(...a), q = SUN3(...b), d = ink.norm([q[0] - p[0], q[1] - p[1]]), n = [-d[1] * w / 2, d[0] * w / 2];
    return [[p[0] + n[0], p[1] + n[1]], [q[0] + n[0], q[1] + n[1]], [q[0] - n[0], q[1] - n[1]], [p[0] - n[0], p[1] - n[1]]];
}
// A millstone leaning upright against a wall, seen face on: (cx, cy) its center, R its radius.
function bMillstone(cx, cy, R, level) {
    const { INK, f, P, ellipseD } = ink, lw = BLD_LW[level], sh = BLD_SH[level];
    const d = ellipseD(cx, cy, R, R * 0.96);
    let s = bInk(d, lw, sh) + `<path d="${d}" fill="#a39b8c"/>`;
    if (level < 2) {
        s += `<path d="${ellipseD(cx - R * 0.12, cy - R * 0.12, R * 0.7, R * 0.66)}" fill="#bdb6a8" opacity=".7"/><path d="M${P([cx + R * 0.2, cy + R * 0.92])}A${f(R)} ${f(R * 0.96)} 0 0 0 ${P([cx + R * 0.95, cy - R * 0.2])}L${P([cx + R * 0.78, cy - R * 0.1])}A${f(R * 0.8)} ${f(R * 0.78)} 0 0 1 ${P([cx + R * 0.15, cy + R * 0.75])}Z" fill="#7b7468"/>`;
        s += `<path d="${ellipseD(cx, cy, R * 0.16, R * 0.16)}" fill="#2a2622" stroke="${INK}" stroke-width="${f(lw)}"/>`;
    }
    if (level === 0) {
        let g = "";
        for (let k = 0; k < 10; k++) { const a = k * Math.PI / 5, b = a + 0.5; g += `M${P([cx + Math.cos(a) * R * 0.25, cy + Math.sin(a) * R * 0.25])}L${P([cx + Math.cos(b) * R * 0.92, cy + Math.sin(b) * R * 0.88])}`; }
        s += `<path d="${g}" stroke="${INK}" stroke-width=".02" opacity=".45"/>`;
    }
    return s;
}

// ---------------------------------------------------------------- WATCHTOWER (2026-12-11)
// A timber watchtower at true scale: four splayed log legs on stone pads, 4.4 m apart at the foot, braced with
// girts and crosses, carry a 3.8 m square fighting platform at 8 m; a plank parapet hung with two shields,
// corner posts, a pyramid roof of shingles to 13.3 m with a pennant, an alarm bell under the eave and a ladder
// rising to a hatch in the floor.
function watchtowerInk(dir) {
    const { INK, f, P, polyD, hatch, segsD, ellipseD } = ink;
    const c = { upm: 48, w: 552, h: 944, ax: 125, ay: 773 };
    const CLOSE = 2.5, cClose = closeOf(c, CLOSE);
    const r = rng(81101), r3 = rng(81177);
    const track = boundsOf();
    const B = 2.2, T = 1.5, CY = 2.2, PZ = 8.0, PH = 1.15, EZ = 11.0, AZ = 13.3, PX = 1.95, PY0 = 0.3, PY1 = 4.1;
    const wd = BPAL.wood, mat = BPAL.shingle, st = BPAL.stone;
    const legAt = (sx, sy, z) => { const k = B + (T - B) * z / PZ; return P3(sx * k, CY + sy * k, z); };
    const leg = (sx, sy) => { const a = legAt(sx, sy, 0), b = legAt(sx, sy, PZ); return { pts: ink.bezier(a, [a[0] + (b[0] - a[0]) / 3, a[1] + (b[1] - a[1]) / 3], [a[0] + (b[0] - a[0]) * 2 / 3, a[1] + (b[1] - a[1]) * 2 / 3], b, 8), w: (t) => 0.34 - 0.08 * t }; };
    const backLegs = woodRibbons([leg(-1, 1), leg(1, 1)]).map(L => ({ ...L, pal: { lit: wd.mid, mid: wd.shade, shade: wd.deep } }));
    const frontLegs = woodRibbons([leg(-1, -1), leg(1, -1)]);
    const levels = [0.35, 2.75, 5.4, 7.75];
    const frame = (sy) => {
        const bm = [];
        for (const z of levels.slice(1)) { const a = legAt(-1, sy, z), b = legAt(1, sy, z); bm.push([a[0], a[1], b[0], b[1], 0.2]); }
        for (let i = 0; i + 1 < levels.length; i++) {
            const a0 = legAt(-1, sy, levels[i] + 0.15), a1 = legAt(1, sy, levels[i + 1] - 0.15), b0 = legAt(1, sy, levels[i] + 0.15), b1 = legAt(-1, sy, levels[i + 1] - 0.15);
            bm.push([a0[0] + 0.12, a0[1], a1[0] - 0.12, a1[1], 0.14], [b0[0] - 0.12, b0[1], b1[0] + 0.12, b1[1], 0.14]);
        }
        return bm;
    };
    const pads = [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([sx, sy]) => { const p = legAt(sx, sy, 0); return { front: rectD(p[0] - 0.32, p[1] - 0.3, p[0] + 0.32, p[1] + 0.05), top: rectD(p[0] - 0.32, p[1] - 0.5, p[0] + 0.32, p[1] - 0.3), back: sy > 0 }; });
    // ladder
    const lb = (x) => P3(x, -0.95, 0), lt = (x) => P3(x, 0.55, PZ);
    const rungs = [];
    for (let z = 0.35; z < PZ - 0.1; z += 0.32) { const t = z / PZ, a = lb(-0.27), b = lt(-0.27); const y = a[1] + (b[1] - a[1]) * t; rungs.push([-0.27, y, 0.27, y, 0.06]); }
    // platform
    const yF = (Y, Z) => -Z - 0.5 * Y;
    const joist = rectD(-PX, yF(PY0, PZ), PX, yF(PY0, PZ - 0.3));
    const parapet = rectD(-PX, yF(PY0, PZ + PH), PX, yF(PY0, PZ));
    const backFace = rectD(-PX, yF(PY1, PZ + PH), PX, yF(PY1, PZ));
    const floor = rectD(-PX, yF(PY1, PZ), PX, yF(PY0, PZ + PH));
    let planks = "";
    for (let x = -PX + 0.22; x < PX - 0.1; x += 0.22) planks += `M${f(x)} ${f(yF(PY0, PZ + PH) + 0.08)}V${f(yF(PY0, PZ))}`;
    const shields = [[-0.95, "#a8473a", "#d8b45c"], [0.95, "#4f5f7a", "#d8d0b8"]];
    // the roof
    const FL = [-PX - 0.45, PY0 - 0.45, EZ], FR = [PX + 0.45, PY0 - 0.45, EZ], BL = [-PX - 0.45, PY1 + 0.45, EZ], BR = [PX + 0.45, PY1 + 0.45, EZ], A = [0, CY, AZ];
    const roof = bRoof(r, r3, [bSlope([BL, FL, A], "lit"), bSlope([FR, BR, A], "shade"), bSlope([FL, FR, A], "mid")], mat,
        { id: "rf", kind: "shingle", gauge: 0.3, tileW: 0.26, zBase: EZ, moss: 6, hatchSpacing: 0.15 });
    for (const p of [FL, FR, BL, BR, A]) track(P3(...p));
    const apex = P3(...A), poleTop = [apex[0], apex[1] - 1.5];
    const flag = `M${P([poleTop[0] + 0.03, poleTop[1] + 0.05])}Q${P([poleTop[0] + 0.5, poleTop[1] + 0.02])} ${P([poleTop[0] + 1.15, poleTop[1] + 0.3])}Q${P([poleTop[0] + 0.55, poleTop[1] + 0.38])} ${P([poleTop[0] + 0.03, poleTop[1] + 0.6])}Z`;
    track([poleTop[0] + 1.2, poleTop[1] - 0.1]);
    const bell = { x: 0, top: yF(PY0 + 0.3, EZ - 0.25), y: yF(PY0 + 0.3, 9.75) };
    const weeds = bWeeds(r, [[-2.3, 0.05, 0.8], [2.4, 0.06, 0.9], [-0.6, 0.0, 0.6], [1.2, -0.05, 0.7]]);
    function lod(level, close = false) {
        const lw = BLD_LW[level], sh = BLD_SH[level], detail = level === 0;
        const wpal = { pal: wd, lw: BLD_LW, sh: BLD_SH };
        let s = "";
        // stone pads, the back frame, the front frame
        for (const p of pads.filter(p => p.back)) s += `<path d="${p.front}" fill="${st.mid}" stroke="${INK}" stroke-width="${f(lw)}"/><path d="${p.top}" fill="${st.lit}" stroke="${INK}" stroke-width="${f(lw)}"/>`;
        s += woodPaint(backLegs, level, wpal);
        s += bBeams(frame(1), level, close, { lit: wd.mid, mid: wd.shade, shade: wd.deep });
        for (const p of pads.filter(p => !p.back)) s += `<path d="${p.front}" fill="${st.mid}" stroke="${INK}" stroke-width="${f(lw)}"/><path d="${p.top}" fill="${st.lit}" stroke="${INK}" stroke-width="${f(lw)}"/>`;
        s += woodPaint(frontLegs, level, wpal);
        s += bBeams(level === 2 ? frame(-1).filter(b => b[4] > 0.15) : frame(-1), level, close, wd);
        // the ladder
        s += bBeams([[lb(-0.27)[0], lb(-0.27)[1], lt(-0.27)[0], lt(-0.27)[1], 0.09], [lb(0.27)[0], lb(0.27)[1], lt(0.27)[0], lt(0.27)[1], 0.09], ...(level < 2 ? rungs : [])], level, close, wd);
        // ---- platform: floor, the back parapet's inner face, posts, bell
        s += bInk(floor + backFace, lw, sh) + `<path d="${floor}" fill="${wd.shade}"/><path d="${backFace}" fill="${wd.mid}"/>`;
        s += `<path d="${rectD(-PX, yF(PY1, PZ + PH), PX, yF(PY0, PZ + PH))}" fill="#120d09" opacity="${level < 2 ? 0.45 : 0.5}"/>`;
        for (const x of [-PX + 0.12, PX - 0.12]) s += `<path d="${rectD(x - 0.09, P3(0, PY1, EZ)[1], x + 0.09, yF(PY1, PZ + PH))}" fill="${wd.shade}" stroke="${INK}" stroke-width="${f(lw)}"/>`;
        // the bell on its yoke
        s += `<path d="M${f(-0.5)} ${f(bell.top)}H.5" stroke="${INK}" stroke-width="${f(0.14 + lw * 2)}"/><path d="M-.5 ${f(bell.top)}H.5" stroke="${wd.mid}" stroke-width=".14"/>`;
        const bd = `M-.07 ${f(bell.top + 0.06)}H.07Q.2 ${f(bell.top + 0.1)} .22 ${f(bell.y - 0.25)}Q.24 ${f(bell.y - 0.05)} .32 ${f(bell.y)}H-.32Q-.24 ${f(bell.y - 0.05)} -.22 ${f(bell.y - 0.25)}Q-.2 ${f(bell.top + 0.1)} -.07 ${f(bell.top + 0.06)}Z`;
        s += bInk(bd, lw, [sh[0] * 0.5, sh[1] * 0.5]) + `<path d="${bd}" fill="#a07a3a"/>`;
        if (level < 2) s += `<path d="M-.12 ${f(bell.top + 0.12)}Q-.2 ${f(bell.y - 0.3)} -.24 ${f(bell.y - 0.04)}H-.12Q-.1 ${f(bell.y - 0.3)} -.06 ${f(bell.top + 0.12)}Z" fill="#d8b45c"/><path d="M-.3 ${f(bell.y - 0.06)}H.3" stroke="#6b4f22" stroke-width=".03"/><circle cx="0" cy="${f(bell.y + 0.06)}" r=".05" fill="${BPAL.iron}"/>`;
        // joists and the front parapet with its shields
        s += bInk(joist + parapet, lw, sh) + `<path d="${joist}" fill="${wd.shade}"/><path d="${parapet}" fill="${wd.mid}"/>`;
        if (level < 2) {
            let ends = "";
            for (let x = -PX + 0.25; x < PX; x += 0.6) ends += rectD(x, yF(PY0, PZ) + 0.03, x + 0.16, yF(PY0, PZ - 0.3) - 0.03);
            s += `<path d="${ends}" fill="${wd.mid}" stroke="${INK}" stroke-width="${f(lw * 0.7)}"/>`;
            s += `<path d="${planks}" stroke="${INK}" stroke-width="${detail ? ".02" : ".035"}" opacity=".7"/><path d="${rectD(-PX, yF(PY0, PZ + PH), -PX + 0.7, yF(PY0, PZ))}" fill="${wd.lit}" opacity=".45"/><path d="${rectD(PX - 0.6, yF(PY0, PZ + PH), PX, yF(PY0, PZ))}" fill="${wd.shade}" opacity=".6"/>`;
            if (detail) s += `<path d="${segsD(hatch(rng(81151), { inside: [[[PX - 0.6, yF(PY0, PZ + PH)], [PX, yF(PY0, PZ + PH)], [PX, yF(PY0, PZ)], [PX - 0.6, yF(PY0, PZ)]]], angle: -0.95, spacing: close ? 0.05 : 0.09, drop: 0.25, minLen: 0.04 }))}" stroke="${INK}" stroke-width=".018" opacity=".5"/>`;
            for (const [x, col, rim] of shields) {
                const y = yF(PY0, PZ + PH * 0.5), sd = ellipseD(x, y, 0.36, 0.36);
                s += bInk(sd, lw, [sh[0] * 0.5, sh[1] * 0.5]) + `<path d="${sd}" fill="${col}"/><path d="${ellipseD(x, y, 0.36, 0.36)}" fill="none" stroke="${rim}" stroke-width=".05"/><circle cx="${f(x)}" cy="${f(y)}" r=".08" fill="${BPAL.ironLit}" stroke="${INK}" stroke-width="${f(lw * 0.6)}"/>`;
                if (detail) s += `<path d="M${f(x - 0.2)} ${f(y - 0.25)}A.36 .36 0 0 1 ${f(x + 0.25)} ${f(y - 0.2)}" fill="none" stroke="#fff" stroke-width=".03" opacity=".35"/>`;
            }
        }
        s += `<path d="${rectD(-PX - 0.05, yF(PY0, PZ + PH) - 0.1, PX + 0.05, yF(PY0, PZ + PH) + 0.02)}" fill="${wd.lit}" stroke="${INK}" stroke-width="${f(lw)}"/>`;
        // side rails and front corner posts
        s += `<path d="${rectD(-PX - 0.05, yF(PY1, PZ + PH), -PX + 0.07, yF(PY0, PZ + PH) - 0.1)}" fill="${wd.lit}" stroke="${INK}" stroke-width="${f(lw)}"/><path d="${rectD(PX - 0.07, yF(PY1, PZ + PH), PX + 0.05, yF(PY0, PZ + PH) - 0.1)}" fill="${wd.mid}" stroke="${INK}" stroke-width="${f(lw)}"/>`;
        for (const x of [-PX + 0.1, PX - 0.1]) { const p = rectD(x - 0.11, P3(0, PY0 + 0.1, EZ)[1], x + 0.11, yF(PY0, PZ + PH) - 0.1); s += bInk(p, lw, sh) + `<path d="${p}" fill="${wd.mid}"/>` + (level < 2 ? `<path d="${rectD(x - 0.11, P3(0, PY0 + 0.1, EZ)[1], x - 0.05, yF(PY0, PZ + PH) - 0.1)}" fill="${wd.lit}"/>` : ""); }
        // ---- roof, fascia, pole and pennant
        s += roof.paint(level, close);
        const fa = P3(...FL), fb = P3(...FR), fascia = rectD(fa[0], fa[1], fb[0], fa[1] + 0.13);
        s += bInk(fascia, lw, sh, 1.5) + `<path d="${fascia}" fill="${wd.mid}"/>`;
        s += `<path d="M${P(apex)}V${f(poleTop[1])}" stroke="${INK}" stroke-width="${f(0.07 + lw * 2)}"/><path d="M${P(apex)}V${f(poleTop[1])}" stroke="${wd.lit}" stroke-width=".07"/>`;
        s += bInk(flag, lw, [sh[0] * 0.5, sh[1] * 0.5]) + `<path d="${flag}" fill="#a8473a"/>`;
        if (level < 2) s += `<path d="M${P([poleTop[0] + 0.05, poleTop[1] + 0.12])}Q${P([poleTop[0] + 0.5, poleTop[1] + 0.12])} ${P([poleTop[0] + 1.0, poleTop[1] + 0.31])}" fill="none" stroke="#c46a55" stroke-width=".07"/>`;
        s += `<circle cx="${f(poleTop[0])}" cy="${f(poleTop[1])}" r=".07" fill="${BPAL.ironLit}" stroke="${INK}" stroke-width="${f(lw)}"/>`;
        s += weeds(level);
        return doc(close ? cClose : c, s, roof.defs);
    }
    const legSh = [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([sx, sy]) => { const k0 = B, k1 = T; return segShadow([sx * k0, CY + sy * k0, 0], [sx * k1, CY + sy * k1, PZ], 0.3); });
    const braceSh = [];
    for (const sy of [-1, 1]) for (let i = 0; i + 1 < levels.length; i++) {
        const k = (z) => B + (T - B) * z / PZ, z0 = levels[i], z1 = levels[i + 1];
        braceSh.push(segShadow([-k(z0), CY + sy * k(z0), z0], [k(z1), CY + sy * k(z1), z1], 0.13), segShadow([k(z0), CY + sy * k(z0), z0], [-k(z1), CY + sy * k(z1), z1], 0.13), segShadow([-k(z1), CY + sy * k(z1), z1], [k(z1), CY + sy * k(z1), z1], 0.18));
    }
    const sh = shadowDoc(c, [sunHull([[-PX, PY0, PZ - 0.3], [PX, PY0, PZ - 0.3], [-PX, PY1, PZ - 0.3], [PX, PY1, PZ - 0.3], FL, FR, BL, BR, A]), ...legSh, ...braceSh, segShadow(A, [0, CY, AZ + 1.5], 0.07), segShadow([-0.27, -0.95, 0], [-0.27, 0.55, PZ], 0.08), segShadow([0.27, -0.95, 0], [0.27, 0.55, PZ], 0.08)], [], { blur: 0.4 });
    sunHull([FR, BR, A, [0, CY, AZ + 1.5]]).forEach(p => track([p[0] + 0.4, p[1] + 0.4]));
    const files = { "close.svg": lod(0, true), "lod0.svg": lod(0), "lod1.svg": lod(1), "lod2.svg": lod(2), "shadow.svg": sh };
    canvasCheck("watchtower", c, track.b);
    writeBuilding(dir, c, CLOSE, files, {
        displayName: "Watchtower",
        description: "Timber watchtower in ink and wash: four splayed, braced log legs 4.4 m apart on stone pads carry a 3.8 m platform at 8 m with a plank parapet and two shields, an alarm bell, a shingled pyramid roof to 13.3 m with a red pennant, and a ladder up to the floor.",
        size: { width: 4.8, depth: 5.4, height: 14.8 }
    });
}

// ---------------------------------------------------------------- WINDMILL (2026-12-11)
// A tower mill at true scale: a whitewashed tower tapering from 6.8 m across at the foot to 4.9 m at 11 m, on
// a stone plinth, with an arched door and small windows; a boat-shaped shingled cap to 14.3 m; four sails 11 m
// long (a 22 m sweep) set in a saltire on a cast-iron poll end, two spread with canvas and two bare lattice; a
// millstone leaning by the door and sacks of flour.
function windmillInk(dir) {
    const { INK, f, P, polyD, hatch, segsD, ringD, scallopRing } = ink;
    const c = { upm: 32, w: 936, h: 904, ax: 307, ay: 698 };
    const CLOSE = 2.75, cClose = closeOf(c, CLOSE);
    const r = rng(81301), r3 = rng(81377), r4 = rng(81341);
    const track = boundsOf();
    const R0 = 3.4, R1 = 2.45, TZ = 11, CY = R0;
    const rAt = (z) => R0 + (R1 - R0) * z / TZ;
    const pl = BPAL.plaster, mat = BPAL.shingle, wd = BPAL.oldWood;
    // the tower: toned gores, a stone plinth, stains
    const tower = revolve([[R0, 0], [R1, TZ]], 0, CY, 64);
    const vis = Math.asin((R0 - R1) / TZ);
    const tArc = (z, a0 = Math.PI - vis, a1 = TAU + vis, n = 48) => ringArc(0, CY, rAt(z), z, a0, a1, n);
    const towerSil = [...tArc(0), ...tArc(TZ).reverse()];
    const plinth = roundStones(r, 0, CY, (z) => rAt(z) + 0.1, 0, 0.75, 1, { len: 1.0, lenRand: 0.4, gap: 0.04 });
    const pArc = (z) => ringArc(0, CY, rAt(z) + 0.1, z, Math.PI, TAU, 40);
    const plinthD = polyD([...pArc(0), ...pArc(0.75).reverse()]);
    const towerShade = tower.filter(g => g.t < -0.3).map(g => g.poly);
    const towerHatch = hatch(r, { inside: towerShade, angle: -0.95, spacing: 0.16, drop: 0.25 });
    const towerHatchC = hatch(r3, { inside: towerShade, angle: -0.95, spacing: 0.09, drop: 0.25, minLen: 0.06 });
    const at = (a, z) => P3(rAt(z) * Math.cos(a), CY + rAt(z) * Math.sin(a), z);
    const stains = [[-1.6, -5.0, 0.9], [1.4, -8.5, 0.8], [-0.4, -2.8, 0.7], [2.2, -3.6, 0.6], [-2.0, -9.5, 0.6]].map(([x, y, R]) => ringD(scallopRing(r4, { cx: x, cy: y, R, sy: 0.8, size: 0.35, height: 0.2, irregular: 0.4 })));
    let courses = "";
    for (let z = 0.95; z < TZ - 0.3; z += 0.3) courses += "M" + tArc(z, Math.PI, TAU, 40).map(P).join("L");
    const wins = [[Math.PI * 1.5, 4.4, 5.3, 0.75], [Math.PI * 1.5 - 0.55, 7.6, 8.4, 0.65], [Math.PI * 1.5 + 0.6, 2.6, 3.4, 0.65]].map(([a, z0, z1, w]) => {
        const p = at(a, z1), k = Math.abs(Math.sin(a));
        return { x: p[0] - w * k / 2, y0: p[1], w: w * k, h: z1 - z0, cols: 1, rows: 2, arch: true, id: `w${z0}` };
    });
    // the cap: a boat-shaped dome of shingles with ribs
    const capProf = [[2.72, 10.85], [2.78, 11.5], [2.55, 12.5], [1.95, 13.4], [1.05, 14.05], [0.001, 14.3]];
    const cap = revolve(capProf, 0, CY, 48);
    const capD = cap.map(g => polyD(g.poly)).join("");
    cap.forEach(g => g.poly.forEach(track));
    const capShade = cap.filter(g => g.t < -0.3).map(g => g.poly);
    const capHatch = hatch(r, { inside: capShade, angle: -0.95, spacing: 0.15, drop: 0.2 });
    let capLines = "";
    // each course only round its visible part: a ring at a vertex is seen where sin(angle) < -dr/dz of the slope there
    capProf.slice(1, -1).forEach(([rr, z], j) => {
        const [r0, z0] = capProf[j], [r2, z2] = capProf[j + 2], k = Math.asin(ink.clamp(-(r2 - r0) / (z2 - z0), -1, 1));
        capLines += "M" + ringArc(0, CY, rr, z, Math.PI - k, TAU + k, 40).map(P).join("L");
    });
    // only the visible part of each course: clip with the cap's own outline
    for (let k = 0; k < 16; k++) { const a = Math.PI + 0.1 + k * (Math.PI - 0.2) / 15; capLines += "M" + capProf.map(([rr, z]) => P(P3(rr * Math.cos(a), CY + rr * Math.sin(a), z))).join("L"); }
    // the poll end and the sails, in a plane 0.3 m in front of the cap
    const HUB = [0, P3(0, -0.3, 12.3)[1]], L = 11, SW = 2.0, LEAD = 0.35;
    const sails = [-Math.PI / 4, Math.PI / 4, Math.PI * 3 / 4, -Math.PI * 3 / 4].map((phi, i) => {
        const d = [Math.cos(phi), Math.sin(phi)], n = [-d[1], d[0]];
        const pt = (rr, s) => [HUB[0] + d[0] * rr + n[0] * s, HUB[1] + d[1] * rr + n[1] * s];
        const stock = polyD([pt(0.3, -0.17), pt(L + 0.3, -0.1), pt(L + 0.3, 0.1), pt(0.3, 0.17)]);
        const bars = [];
        for (let rr = 2.0; rr <= L - 0.2; rr += 0.55) bars.push([...pt(rr, -LEAD), ...pt(rr, SW), 0.08]);
        const rails = [[...pt(2.0, -LEAD), ...pt(L - 0.2, -LEAD), 0.1], [...pt(2.0, SW * 0.5), ...pt(L - 0.2, SW * 0.5), 0.08], [...pt(2.0, SW), ...pt(L - 0.2, SW), 0.11]];
        const cloth = polyD([pt(2.25, 0.12), pt(L - 0.45, 0.12), pt(L - 0.45, SW - 0.08), pt(2.25, SW - 0.08)]);
        const clothLit = polyD([pt(2.25, 0.12), pt(L - 0.45, 0.12), pt(L - 0.45, 0.62), pt(2.25, 0.62)]);
        let reef = "";
        for (let rr = 2.6; rr < L - 0.6; rr += 1.1) reef += `M${P(pt(rr, 0.15))}L${P(pt(rr, SW - 0.1))}`;
        const outline = [pt(0, -LEAD), pt(L + 0.3, -LEAD), pt(L + 0.3, SW), pt(2.0, SW)];
        outline.forEach(p => track(p));
        return { phi, d, n, pt, stock, bars, rails, cloth, clothLit, reef, outline, canvas: i % 2 === 0 };
    });
    const to3 = (p) => [p[0], -0.3, -p[1] - 0.15];
    const weeds = bWeeds(r, [[-3.0, -0.55, 1.0], [2.8, -0.45, 0.9], [0.9, 0.05, 0.7], [-1.0, 0.05, 0.6]]);
    function lod(level, close = false) {
        const lw = BLD_LW[level], sh = BLD_SH[level], detail = level === 0;
        let s = bInk(polyD(towerSil), lw * 1.3, sh);
        for (const g of tower) s += `<path d="${polyD(g.poly)}" fill="${pl[toneOf(g.t)]}" stroke="${pl[toneOf(g.t)]}" stroke-width=".03"/>`;
        if (level < 2) {
            s += `<clipPath id="tw"><path d="${polyD(towerSil)}"/></clipPath><g clip-path="url(#tw)"><path d="${stains.join("")}" fill="${pl.shade}" opacity=".25"/>`;
            if (detail) s += `<path d="${courses}" fill="none" stroke="${pl.deep}" stroke-width="${close ? ".012" : ".016"}" opacity=".35"/><path d="${segsD(close ? towerHatchC : towerHatch)}" stroke="${INK}" stroke-width="${close ? ".016" : ".022"}" opacity=".5"/>`;
            s += `</g>`;
            s += bInk(plinthD, lw, [sh[0] * 0.6, sh[1] * 0.6]) + `<path d="${plinthD}" fill="${mix(BPAL.stone.mortar, "#000", 0.15)}"/>` + roundStonesSvg(plinth, { lit: BPAL.stone.lit, shade: BPAL.stone.shade }, level);
        } else s += `<path d="${plinthD}" fill="${BPAL.stone.shade}"/>`;
        // the cap's shadow round the top of the tower
        s += `<path d="${polyD([...tArc(TZ - 0.7, Math.PI, TAU), ...tArc(TZ, Math.PI, TAU).reverse()])}" fill="${mat.deep}" opacity="${level < 2 ? 0.45 : 0.5}"/>`;
        for (const w of wins) s += bWindow(w, level, close, lw);
        s += bDoor(r3, { x0: -0.6, x1: 0.6, top: -2.35, arch: true, planks: 4, surround: BPAL.stone }, level, close, lw);
        // ---- the cap
        s += bInk(capD, lw * 2.4, sh, 1);
        for (const g of cap) s += `<path d="${polyD(g.poly)}" fill="${mat[toneOf(g.t)]}" stroke="${mat[toneOf(g.t)]}" stroke-width=".03"/>`;
        if (level < 2) {
            s += `<clipPath id="cp"><path d="${capD}"/></clipPath><g clip-path="url(#cp)"><path d="${capLines}" fill="none" stroke="${INK}" stroke-width="${detail ? ".03" : ".05"}" opacity=".6"/>`;
            if (detail) s += `<path d="${segsD(capHatch)}" stroke="${INK}" stroke-width=".022" opacity=".55"/>`;
            s += `</g>`;
        }
        const top = P3(0, CY, 14.3);
        s += `<path d="M${P(top)}V${f(top[1] - 0.45)}" stroke="${INK}" stroke-width="${f(0.12 + lw * 2)}"/><path d="M${P(top)}V${f(top[1] - 0.45)}" stroke="${wd.mid}" stroke-width=".12"/><circle cx="0" cy="${f(top[1] - 0.5)}" r=".14" fill="${wd.lit}" stroke="${INK}" stroke-width="${f(lw)}"/>`;
        // ---- sails: lattice, canvas on two, stocks, then the poll end
        for (const sl of sails) {
            s += bBeams(level === 2 ? sl.rails : [...sl.rails, ...sl.bars], level, close, wd, 0.8);
            if (sl.canvas) {
                s += `<path d="${sl.cloth}" fill="#ddd0ac" stroke="${INK}" stroke-width="${f(lw)}"/>`;
                if (level < 2) s += `<path d="${sl.clothLit}" fill="#efe6cc" opacity=".8"/><path d="${sl.reef}" stroke="${INK}" stroke-width="${detail ? ".025" : ".045"}" opacity=".45"/>`;
                if (detail) s += `<path d="${sl.bars.map(b => `M${P([b[0], b[1]])}L${P([b[2], b[3]])}`).join("")}" stroke="#b9a882" stroke-width=".03" opacity=".7"/>`;
            }
            s += bInk(sl.stock, lw, sh) + `<path d="${sl.stock}" fill="${wd.mid}"/>`;
            if (level < 2) s += `<path d="M${P(sl.pt(0.4, -0.1))}L${P(sl.pt(L + 0.2, -0.06))}" stroke="${wd.lit}" stroke-width=".06"/>`;
        }
        // the poll end: a cast-iron cross clasping the two stocks
        const hubD = sails.map(sl => polyD([sl.pt(-0.05, -0.3), sl.pt(0.95, -0.3), sl.pt(0.95, 0.3), sl.pt(-0.05, 0.3)])).join("") + ink.ellipseD(HUB[0], HUB[1], 0.42, 0.42);
        s += bInk(hubD, lw, sh) + `<path d="${hubD}" fill="${BPAL.iron}"/>`;
        if (level < 2) s += `<path d="${sails.slice(2).map(sl => polyD([sl.pt(0.1, -0.24), sl.pt(0.9, -0.24), sl.pt(0.9, -0.1), sl.pt(0.1, -0.1)])).join("")}" fill="${BPAL.ironLit}"/><circle cx="${f(HUB[0] - 0.06)}" cy="${f(HUB[1] - 0.06)}" r=".2" fill="${BPAL.ironLit}"/><circle cx="${f(HUB[0])}" cy="${f(HUB[1])}" r=".09" fill="${BPAL.iron}"/>`;
        if (level === 0) s += `<g fill="${INK}">${sails.map(sl => { const p = sl.pt(0.75, 0); return `<circle cx="${f(p[0])}" cy="${f(p[1])}" r=".05"/>`; }).join("")}</g>`;
        // ---- millstone, sacks, weeds
        s += bMillstone(-2.15, -0.72, 0.72, level);
        s += bSack(r3, 1.45, 0.12, 0.45, 0.62, level, { lit: "#ece4d2", mid: "#d6ccb4", shade: "#a99d82" }) + bSack(r3, 1.95, 0.0, 0.42, 0.58, level, { lit: "#ece4d2", mid: "#d6ccb4", shade: "#a99d82" });
        s += weeds(level);
        return doc(close ? cClose : c, s);
    }
    const pts = [];
    for (let k = 0; k < 24; k++) { const a = k / 24 * TAU; pts.push([R0 * Math.cos(a), CY + R0 * Math.sin(a), 0], [2.78 * Math.cos(a), CY + 2.78 * Math.sin(a), 11.5]); }
    pts.push([0, CY, 14.8]);
    const sailSh = [];
    for (const sl of sails) {
        if (sl.canvas) sailSh.push(sl.outline.map(p => SUN3(...to3(p))));
        else {
            sailSh.push([sl.pt(0.3, -0.17), sl.pt(L + 0.3, -0.1), sl.pt(L + 0.3, 0.1), sl.pt(0.3, 0.17)].map(p => SUN3(...to3(p))));
            for (const s0 of [-LEAD, SW * 0.5, SW]) sailSh.push([sl.pt(2.0, s0 - 0.06), sl.pt(L - 0.2, s0 - 0.06), sl.pt(L - 0.2, s0 + 0.06), sl.pt(2.0, s0 + 0.06)].map(p => SUN3(...to3(p))));
            for (let rr = 2.0; rr <= L - 0.2; rr += 1.1) sailSh.push([sl.pt(rr - 0.04, -LEAD), sl.pt(rr + 0.04, -LEAD), sl.pt(rr + 0.04, SW), sl.pt(rr - 0.04, SW)].map(p => SUN3(...to3(p))));
        }
    }
    const sh = shadowDoc(c, [sunHull(pts), ...sailSh], [[-1.6, 1.6, -0.1, 0.3]], { blur: 0.8 });
    [...sunHull(pts), ...sailSh.flat()].forEach(p => track([p[0] + 0.8, p[1] + 0.8]));
    const files = { "close.svg": lod(0, true), "lod0.svg": lod(0), "lod1.svg": lod(1), "lod2.svg": lod(2), "shadow.svg": sh };
    canvasCheck("windmill", c, track.b);
    writeBuilding(dir, c, CLOSE, files, {
        displayName: "Windmill",
        description: "Tower windmill in ink and wash: a whitewashed tower 6.8 m across tapering to 11 m on a stone plinth, an arched door and small windows, a boat-shaped shingled cap to 14.3 m and four 11 m sails in a saltire (two canvas, two bare lattice), a millstone and flour sacks at its foot.",
        size: { width: 18.4, depth: 6.8, height: 21.5 }
    });
}

// ---------------------------------------------------------------- WATERMILL (2026-12-11)
// A village watermill at true scale: a two-storey rubble-stone mill house, 10 x 8 m, eaves at 6.4 m under a
// hipped slate roof, with a door, windows and a loading door with a hoist beam upstairs; in front, a stone-lined
// mill race 2 m wide runs east-west (fading out at both ends, to meet a river) and turns a 4.8 m undershot
// wheel with floats, spokes, an iron hub and foam where it bites the water; a millstone and sacks by the door.
// The anchor is the race's south edge, so the house stands 2.6 m back from it.
function watermillInk(dir) {
    const { INK, f, P, polyD, ringD, scallopRing, hatch, segsD, taperStroke, ellipseD } = ink;
    const c = { upm: 48, w: 832, h: 744, ax: 370, ay: 677 };
    const CLOSE = 2.5, cClose = closeOf(c, CLOSE);
    const r = rng(81501), r3 = rng(81577), r4 = rng(81541);
    const track = boundsOf();
    const WY = 2.6, SHIFT = `translate(0 ${-0.5 * WY})`;
    const HW = 5, D = 8, eaveZ = 6.4, ridgeZ = 10.0, ov = 0.45, RX = 2.6;
    const FL = [-HW - ov, -ov, eaveZ], FR = [HW + ov, -ov, eaveZ], BL = [-HW - ov, D + ov, eaveZ], BR = [HW + ov, D + ov, eaveZ];
    const RL = [-RX, D / 2, ridgeZ], RR = [RX, D / 2, ridgeZ];
    const mat = BPAL.slate, st = BPAL.stone, wd = BPAL.wood;
    const roof = bRoof(r, r3, [bSlope([BL, FL, RL], "lit"), bSlope([FR, BR, RR], "shade"), bSlope([FL, FR, RR, RL], "mid")], mat,
        { id: "rf", kind: "slate", gauge: 0.28, tileW: 0.36, zBase: eaveZ, moss: 10, hatchSpacing: 0.15 });
    for (const p of [FL, FR, BL, BR, RL, RR]) { const q = P3(...p); track([q[0], q[1] - 0.5 * WY]); }
    const mainZ = (Y) => eaveZ + (Y + ov) / (D / 2 + ov) * (ridgeZ - eaveZ);
    const chY = 3.0, chimney = bChimney(r, { x0: -3.4, x1: -2.6, y: chY, zBase: mainZ(chY) - 0.6, zTop: 11.2, depth: 0.7, pot: true });
    // ---- the house front (house frame: wall at Y = 0)
    const wallTop = P3(0, -ov, eaveZ)[1] + 0.12;
    const wall = rectD(-HW, wallTop, HW, 0);
    const stones = stoneCourses(r, -HW, HW, wallTop, 0, 17, 0.28, 0.42, 0.03);
    const quoins = [];
    for (let y = 0, i = 0; y > wallTop + 0.1; y -= 0.4, i++) {
        const top = Math.max(y - 0.38, wallTop), wide = i % 2 ? 0.38 : 0.62;
        quoins.push(polyD([[-HW, y], [-HW + wide, y - 0.01], [-HW + wide - 0.01, top], [-HW, top]]), polyD([[HW, y], [HW - wide, y - 0.01], [HW - wide + 0.01, top], [HW, top]]));
    }
    const wins = [{ x: -1.55, y0: -2.25, w: 1.0, h: 1.2, cols: 2, rows: 3, id: "w0", shutters: BPAL.shutter }, ...[-0.6, 1.5, 3.4].map((x, i) => ({ x, y0: -5.55, w: 1.0, h: 1.2, cols: 2, rows: 3, id: `w${i + 1}` }))];
    const LD = { x0: -3.4, x1: -2.3, top: -5.6, bottom: -3.55 };
    const BZ = 6.0, BYb = -1.3;
    const beamTop = polyD([P3(-2.97, 0, BZ + 0.22), P3(-2.73, 0, BZ + 0.22), P3(-2.73, BYb, BZ + 0.22), P3(-2.97, BYb, BZ + 0.22)]);
    const beamEnd = rectD(-2.97, P3(0, BYb, BZ + 0.22)[1], -2.73, P3(0, BYb, BZ)[1]);
    const pulY = P3(0, BYb, BZ)[1] + 0.17;
    const weedsH = bWeeds(r, [[-HW + 0.1, 0.03, 0.9], [-0.3, 0.03, 0.6]]);
    // ---- the race (anchor frame): water at -0.5 m between stone banks; only its far half is seen over the near bank
    const RX0 = -6.2, RX1 = 6.2, WATER = -0.6, NEAR = -0.1;
    const bankFace = stoneCourses(r, RX0, RX1, -1.1, -0.6, 1, 0.42, 0.4, 0.03);
    const coping = stoneCourses(r, RX0, RX1, NEAR - 0.06, 0.04, 1, 0.5, 0.45, 0.025);
    const ripples = [];
    for (let k = 0; k < 26; k++) { const x = -7 + r() * 14, y = WATER + 0.08 + r() * 0.38, L = 0.4 + r() * 0.9; if (Math.abs(x - 2.6) < 2.2) continue; ripples.push(taperStroke([[x, y], [x + L / 2, y - 0.01], [x + L, y]], 0.03)); }
    // ---- the wheel: front rim plane 0.75 m north of the anchor, 1 m wide, hub 1.7 m up
    const WX = 2.6, WZ = 1.7, WR = 2.4, RIM = 0.26, yF = -WZ - 0.5 * 0.75, yB = -WZ - 0.5 * 1.75;
    const ann = (cy, ro, ri) => ellipseD(WX, cy, ro, ro) + `M${P([WX + ri, cy])}A${f(ri)} ${f(ri)} 0 1 0 ${P([WX - ri, cy])}A${f(ri)} ${f(ri)} 0 1 0 ${P([WX + ri, cy])}Z`;
    const NF = 20, floats = [];
    for (let k = 0; k < NF; k++) {
        const a = k / NF * TAU + 0.08, ca = Math.cos(a), sa = Math.sin(a);
        const fo = [WX + ca * (WR + 0.05), yF + sa * (WR + 0.05)], fi = [WX + ca * (WR - 0.6), yF + sa * (WR - 0.6)];
        floats.push({ a, d: polyD([fo, fi, [fi[0], fi[1] - 0.5], [fo[0], fo[1] - 0.5]]), up: sa < 0 });
    }
    const spokes = (cy, n, a0) => Array.from({ length: n }, (_, k) => { const a = a0 + k * TAU / n; return `M${P([WX + Math.cos(a) * 0.35, cy + Math.sin(a) * 0.35])}L${P([WX + Math.cos(a) * (WR - RIM + 0.02), cy + Math.sin(a) * (WR - RIM + 0.02)])}`; }).join("");
    const drips = [];
    for (let k = 0; k < 18; k++) { const a = -0.2 + r() * 1.3, x = WX + Math.cos(a) * (WR + 0.05) + (r() - 0.5) * 0.1, y = yF + Math.sin(a) * WR - 0.2; drips.push(taperStroke([[x, y], [x + 0.01, y + 0.15 + r() * 0.25]], 0.025)); }
    const foam = [ringD(scallopRing(r, { cx: WX + 0.3, cy: -0.3, R: 1.9, sy: 0.12, size: 0.22, height: 0.45, irregular: 0.2 })), ringD(scallopRing(r, { cx: WX + 2.4, cy: -0.36, R: 0.9, sy: 0.12, size: 0.2, height: 0.45, irregular: 0.3 }))];
    const spray = [];
    for (let k = 0; k < 24; k++) { const x = WX - 1.4 + r() * 3.6, y = -0.4 - r() * 0.4; spray.push(`<circle cx="${f(x)}" cy="${f(y)}" r="${f(0.02 + r() * 0.03)}"/>`); }
    const wet = { lit: "#7d6448", mid: "#5d4630", shade: "#3d2d1f" };
    const raceClip = `<clipPath id="rc"><path d="${rectD(-8, -16, 10, NEAR - 0.02)}"/></clipPath>`;
    const fade = `<linearGradient id="wf" gradientUnits="userSpaceOnUse" x1="-7.4" y1="0" x2="7.4" y2="0"><stop offset="0" stop-color="${BPAL.water}" stop-opacity="0"/><stop offset=".14" stop-color="${BPAL.water}"/><stop offset=".86" stop-color="${BPAL.water}"/><stop offset="1" stop-color="${BPAL.water}" stop-opacity="0"/></linearGradient>`;
    function lod(level, close = false) {
        const lw = BLD_LW[level], sh = BLD_SH[level], detail = level === 0;
        // ---- the house, set back behind the race
        let h = bInk(wall, lw, sh) + `<path d="${wall}" fill="${level < 2 ? st.mortar : st.mid}"/>`;
        if (level < 2) {
            h += stonesSvg(stones, st, level, 0.85, 0.06);
            h += `<path d="M${f(-HW)} ${f(wallTop)}H-1Q-2.5 -2.5 ${f(-HW)} -1.4Z" fill="${st.lit}" opacity=".22"/><path d="M${f(-HW)} -.9Q0 -1.3 ${f(HW)} -.8V0H${f(-HW)}Z" fill="#2c3a2a" opacity=".22"/>`;
            h += `<g fill="${st.lit}" stroke="${INK}" stroke-width="${f(level === 0 ? 0.025 : 0.05)}">${quoins.map(d => `<path d="${d}"/>`).join("")}</g>`;
        }
        for (const w of wins) h += bWindow(w, level, close, lw);
        h += bDoor(r3, { x0: -3.6, x1: -2.5, top: -2.25, planks: 4, pal: wd }, level, close, lw);
        h += `<path d="${rectD(-3.75, -2.48, -2.35, -2.25)}" fill="${wd.mid}" stroke="${INK}" stroke-width="${f(lw)}"/>`;
        h += bDoor(r3, { x0: LD.x0, x1: LD.x1, top: LD.top, bottom: LD.bottom, planks: 3, pal: wd, noStep: true, noRing: true }, level, close, lw);
        h += `<path d="${rectD(LD.x0 - 0.12, LD.bottom, LD.x1 + 0.12, LD.bottom + 0.12)}" fill="${st.lit}" stroke="${INK}" stroke-width="${f(lw)}"/>`;
        h += `<path d="${rectD(-HW, wallTop, HW, wallTop + 0.3)}" fill="${mat.deep}" opacity="${level < 2 ? 0.38 : 0.45}"/>`;
        if (detail) h += `<path d="${segsD(hatch(rng(81551), { inside: [[[-HW, wallTop], [HW, wallTop], [HW, wallTop + 0.28], [-HW, wallTop + 0.28]]], angle: -0.95, spacing: close ? 0.05 : 0.09, drop: 0.25, minLen: 0.05 }))}" stroke="${INK}" stroke-width=".02" opacity=".5"/>`;
        h += roof.paint(level, close);
        const fa = P3(-HW - ov, -ov, eaveZ), fb = P3(HW + ov, -ov, eaveZ), fascia = rectD(fa[0], fa[1], fb[0], fa[1] + 0.14);
        h += bInk(fascia, lw, sh, 1.5) + `<path d="${fascia}" fill="${wd.mid}"/>`;
        h += chimney.paint(level, close, "rf");
        // hoist beam with its pulley and a rope down to the loading door
        h += bInk(beamTop + beamEnd, lw, sh) + `<path d="${beamTop}" fill="${wd.lit}"/><path d="${beamEnd}" fill="${wd.mid}"/>`;
        h += `<path d="M-2.95 ${f(pulY)}V${f(LD.top + 0.9)}M-2.75 ${f(pulY)}V${f(LD.top + 0.3)}" stroke="${INK}" stroke-width="${f(0.03 + lw * 2)}"/><path d="M-2.95 ${f(pulY)}V${f(LD.top + 0.9)}M-2.75 ${f(pulY)}V${f(LD.top + 0.3)}" stroke="#a68d5d" stroke-width=".03"/><circle cx="-2.85" cy="${f(pulY)}" r=".12" fill="${wd.mid}" stroke="${INK}" stroke-width="${f(lw * 1.2)}"/>`;
        h += bMillstone(-4.35, -0.66, 0.62, level);
        h += bSack(r3, -1.95, 0.05, 0.42, 0.58, level, { lit: "#ece4d2", mid: "#d6ccb4", shade: "#a99d82" }) + bSack(r3, -1.5, 0.12, 0.4, 0.52, level, { lit: "#ece4d2", mid: "#d6ccb4", shade: "#a99d82" });
        h += weedsH(level);
        let s = `<g transform="${SHIFT}">${h}</g>\n`;
        // ---- the race: far bank wall, water, ripples
        s += bInk(rectD(RX0, -1.1, RX1, -0.6), lw, [sh[0] * 0.5, sh[1] * 0.4]) + `<path d="${rectD(RX0, -1.1, RX1, -0.6)}" fill="${st.mortar}"/>`;
        if (level < 2) s += stonesSvg(bankFace, st, level, 0.8);
        s += `<path d="M${f(RX0)} -1.1H${f(RX1)}" stroke="${st.lit}" stroke-width=".05"/>`;
        s += `<path d="${rectD(-7.4, WATER, 7.4, NEAR)}" fill="url(#wf)"/>`;
        if (level < 2) s += `<path d="${rectD(-7.4, WATER, 7.4, WATER + 0.12)}" fill="#2c3a44" opacity=".35"/><path d="${ripples.join("")}" fill="${BPAL.waterLit}" opacity=".7"/>`;
        // ---- the wheel, cut off where it dips into the water below the near bank
        s += `<g clip-path="url(#rc)">`;
        s += `<path d="${rectD(WX - 0.16, -WZ - 0.5 * WY, WX + 0.16, yF)}" fill="${wet.shade}" stroke="${INK}" stroke-width="${f(lw)}"/>`;
        s += bInk(ann(yB, WR, WR - RIM), lw, [sh[0] * 0.5, sh[1] * 0.5]) + `<path d="${ann(yB, WR, WR - RIM)}" fill="${wet.shade}" fill-rule="evenodd"/>`;
        if (level < 2) s += `<path d="${spokes(yB, 8, 0.2)}" stroke="${INK}" stroke-width="${f(0.12 + lw * 2)}"/><path d="${spokes(yB, 8, 0.2)}" stroke="${wet.shade}" stroke-width=".12"/>`;
        for (const fl of floats) s += `<path d="${fl.d}" fill="${fl.up ? wet.lit : wet.mid}" stroke="${INK}" stroke-width="${f(lw)}"/>`;
        s += bInk(ann(yF, WR, WR - RIM), lw, sh) + `<path d="${ann(yF, WR, WR - RIM)}" fill="${wet.mid}" fill-rule="evenodd"/>`;
        if (level < 2) s += `<path d="M${P([WX - WR + 0.06, yF])}A${f(WR - 0.06)} ${f(WR - 0.06)} 0 0 1 ${P([WX, yF - WR + 0.06])}" fill="none" stroke="${wet.lit}" stroke-width=".06"/>`;
        s += `<path d="${spokes(yF, 8, 0.2)}" stroke="${INK}" stroke-width="${f(0.14 + lw * 2)}"/><path d="${spokes(yF, 8, 0.2)}" stroke="${wet.mid}" stroke-width=".14"/>`;
        if (level < 2) s += `<path d="${spokes(yF, 8, 0.2)}" transform="translate(-.03 -.03)" stroke="${wet.lit}" stroke-width=".04"/>`;
        const hub = ellipseD(WX, yF, 0.42, 0.42);
        s += bInk(hub, lw, sh) + `<path d="${hub}" fill="${BPAL.iron}"/>`;
        if (level < 2) s += `<circle cx="${f(WX - 0.08)}" cy="${f(yF - 0.08)}" r=".2" fill="${BPAL.ironLit}"/><circle cx="${f(WX)}" cy="${f(yF)}" r=".1" fill="${BPAL.iron}"/>`;
        if (detail) s += `<g fill="${INK}">${Array.from({ length: 8 }, (_, k) => { const a = 0.2 + k * TAU / 8; return `<circle cx="${f(WX + Math.cos(a) * (WR - RIM / 2))}" cy="${f(yF + Math.sin(a) * (WR - RIM / 2))}" r=".035"/>`; }).join("")}</g>`;
        if (level < 2) s += `<path d="${drips.join("")}" fill="${BPAL.waterLit}" opacity=".85"/>`;
        s += `</g>`;
        // foam where the floats bite the water, then the near bank's coping
        s += `<path d="${foam.join("")}" fill="#e8eef0" opacity="${level < 2 ? 0.85 : 0.7}"/>`;
        if (level < 2) s += `<g fill="#f4f7f8" opacity=".9">${spray.join("")}</g>`;
        s += `<path d="${rectD(RX0, NEAR - 0.06, RX1, 0.04)}" fill="${st.mortar}"/>` + (level < 2 ? stonesSvg(coping, st, level, 0.7, 0.25) : "");
        s += `<path d="M${f(RX0)} ${f(NEAR - 0.06)}H${f(RX1)}" stroke="${INK}" stroke-width="${f(lw)}"/>`;
        for (const x of [RX0, RX1]) s += `<path d="${rectD(x - 0.3, -1.15, x + 0.3, 0.04)}" fill="${st.lit}" stroke="${INK}" stroke-width="${f(lw)}"/>` + (level < 2 ? `<path d="${rectD(x - 0.3, -1.15, x + 0.3, -0.95)}" fill="${mix(st.lit, "#fff", 0.2)}"/>` : "");
        return doc(close ? cClose : c, s, roof.defs + raceClip + fade);
    }
    const hp = [[-HW, 0, 0], [HW, 0, 0], [-HW, D, 0], [HW, D, 0], FL, FR, BL, BR, RL, RR, ...chimney.top3].map(([x, y, z]) => [x, y + WY, z]);
    const wheel = [];
    for (let k = 0; k < 24; k++) { const a = k / 24 * TAU, z = WZ + Math.sin(a) * WR; if (z > -0.2) wheel.push([WX + Math.cos(a) * WR, 1.25, Math.max(0, z)]); }
    const sh = shadowDoc(c, [sunHull(hp), sunHull(wheel)], [[-HW, HW, -1.3, 0.3]]);
    sunHull(hp).forEach(p => track([p[0] + 0.6, p[1] + 0.6]));
    track([-7.4, 0.1]); track([7.4, 0.1]);
    const files = { "close.svg": lod(0, true), "lod0.svg": lod(0), "lod1.svg": lod(1), "lod2.svg": lod(2), "shadow.svg": sh };
    canvasCheck("watermill", c, track.b);
    writeBuilding(dir, c, CLOSE, files, {
        displayName: "Watermill",
        description: "Village watermill in ink and wash: a two-storey rubble-stone mill house, 10 x 8 m, under a hipped slate roof with a chimney, a loading door and hoist beam, and in front a stone-lined mill race (its ends fade out to meet a river) turning a 4.8 m undershot wheel with foam at its foot; a millstone and flour sacks by the door.",
        size: { width: 10.9, depth: 10.6, height: 11.6 }
    });
}

// ---------------------------------------------------------------- ARENA (2026-12-11)
// A stone amphitheatre at true scale: an oval 48 x 38 m, its wall 12 m high in two arcaded storeys and an attic,
// a great gate in the front with its portcullis raised, banners hanging from the attic and pennants round the
// rim; inside, tiers of stone seats in two banks with a walkway and stairways between, a painted podium wall
// with a gate, and a raked sand floor 26 x 21 m.
function arenaInk(dir) {
    const { INK, f, P, polyD, hatch, segsD, taperStroke, ellipseD } = ink;
    const c = { upm: 16, w: 912, h: 624, ax: 392, ay: 552 };
    const CLOSE = 3.5, cClose = closeOf(c, CLOSE);
    const r = rng(81701), r3 = rng(81777);
    const track = boundsOf();
    const A = 24, B = 19, CY = B, H = 12;
    const sand = { lit: "#e2cc97", mid: "#d3b97f", shade: "#b39a62" };
    const stone = { lit: "#dccdaa", mid: "#c2b28d", shade: "#948363", deep: "#6d5f46" };
    const podium = { lit: "#b7684c", mid: "#9a5039", shade: "#6e3727" };
    const E = (s, z, a) => P3(A * s * Math.cos(a), CY + B * s * Math.sin(a), z);
    const eD = (s, z) => ellipseD(0, -z - 0.5 * CY, A * s, 0.5 * B * s);
    const eArc = (s, z, a0, a1, n = 64) => Array.from({ length: n + 1 }, (_, k) => E(s, z, a0 + (a1 - a0) * k / n));
    const localR = (a) => Math.hypot(A * Math.sin(a), B * Math.cos(a));
    // ---- the bowl: levels from the rim down; each paints its riser (from the level above) and its tread
    const lv = [{ s: 1, z: H, tread: stone.lit }];
    lv.push({ s: 0.965, z: 10.9, riser: stone.mid, tread: stone.lit });
    for (let k = 0; k < 6; k++) lv.push({ s: 0.94 - k * 0.024, z: 10.35 - k * 0.55, riser: stone.shade, tread: stone.lit, seat: true });
    lv.push({ s: 0.8, z: 6.75, riser: stone.shade, tread: stone.lit });
    lv.push({ s: 0.775, z: 5.8, riser: "#c9a86a", tread: stone.lit, balteus: true });
    for (let k = 0; k < 7; k++) lv.push({ s: 0.75 - k * 0.024, z: 5.25 - k * 0.55, riser: stone.shade, tread: stone.lit, seat: true });
    lv.push({ s: 0.585, z: 1.95, riser: stone.shade, tread: stone.mid });
    lv.push({ s: 0.555, z: 0, riser: podium.mid, tread: sand.mid, podium: true });
    const floor = lv[lv.length - 1];
    // stairways down the bowl's far side
    const aisles = [Math.PI / 2, Math.PI / 2 - 0.5, Math.PI / 2 + 0.5, Math.PI / 2 - 1.05, Math.PI / 2 + 1.05].map(a0 => {
        const half = (s) => 0.6 / (localR(a0) * s);
        const L = [], R = [];
        for (let i = 2; i < lv.length - 2; i++) {
            const { s, z } = lv[i], zp = lv[i - 1].z;
            L.push(E(s, zp, a0 - half(s)), E(s, z, a0 - half(s)));
            R.push(E(s, zp, a0 + half(s)), E(s, z, a0 + half(s)));
        }
        return polyD([...L, ...R.reverse()]);
    });
    const voms = [Math.PI / 2 - 0.25, Math.PI / 2 + 0.25, Math.PI / 2 - 0.78, Math.PI / 2 + 0.78].map(a => {
        const p = E(0.775, 5.8, a), w = 0.9 * Math.abs(Math.sin(a));
        return `M${P([p[0] - w, p[1]])}V${f(p[1] - 0.6)}Q${P([p[0] - w, p[1] - 0.95])} ${P([p[0], p[1] - 0.95])}Q${P([p[0] + w, p[1] - 0.95])} ${P([p[0] + w, p[1] - 0.6])}V${f(p[1])}Z`;
    });
    const rakes = [];
    for (let k = 1; k < 9; k++) { const s = floor.s * (k / 9.5); rakes.push(`M${eArc(s, 0, Math.PI * 0.05, Math.PI * 0.95, 30).map(P).join("L")}`); }
    const stains = [];
    for (let k = 0; k < 7; k++) { const a = r() * TAU, d = Math.sqrt(r()) * 0.8, p = E(floor.s * d, 0, a); stains.push(ink.ringD(ink.scallopRing(r, { cx: p[0], cy: p[1], R: 0.6 + r() * 1.2, sy: 0.5, size: 0.4, height: 0.2, irregular: 0.4 }))); }
    // ---- the facade (front half): three storeys of bays, toned by which way each strip faces
    const NB = 19, bay = Math.PI / NB;
    const strips = [];
    for (let k = 0; k < 76; k++) {
        const a0 = Math.PI + k * Math.PI / 76, a1 = a0 + Math.PI / 76, am = (a0 + a1) / 2;
        const nx = Math.cos(am) / A, ny = Math.sin(am) / B, t = -nx / Math.hypot(nx, ny);
        strips.push({ d: polyD([...eArc(1, 0, a0, a1, 2), ...eArc(1, H, a1, a0, 2)]), tone: toneOf(t, 0.42, -0.36) });
    }
    const facade = [...eArc(1, 0, Math.PI, TAU, 96), ...eArc(1, H, TAU, Math.PI, 96)];
    const shadeZone = polyD([...eArc(1, 0, TAU - 0.85, TAU, 24), ...eArc(1, H, TAU, TAU - 0.85, 24)]);
    const band = (z0, z1) => polyD([...eArc(1, z0, Math.PI, TAU, 96), ...eArc(1, z1, TAU, Math.PI, 96)]);
    const cornices = [band(4.45, 4.8), band(8.9, 9.25), band(H - 0.3, H)];
    const underCornice = [band(4.2, 4.45), band(8.65, 8.9)];
    // arches: a semicircle on the facade, at plan angle ac, half-width hw (m), sill z0, springing zs
    const arch = (ac, hw, z0, zs, rise) => {
        const da = hw / localR(ac), pts = [E(1, z0, ac - da)];
        for (let k = 0; k <= 12; k++) { const u = Math.PI * k / 12; pts.push(E(1, zs + rise * Math.sin(u), ac - da * Math.cos(u))); }
        pts.push(E(1, z0, ac + da));
        return pts;
    };
    const gateA = Math.PI * 1.5;
    const arches = [], archesUp = [], windows = [], piers = [];
    for (let k = 0; k < NB; k++) {
        const ac = Math.PI + (k + 0.5) * bay;
        if (k !== 9) arches.push(arch(ac, 1.25, 0, 2.6, 1.25));
        archesUp.push(arch(ac, 1.2, 5.3, 7.0, 1.2));
        if (k % 2 === 0) { const da = 0.45 / localR(ac); windows.push([E(1, 10.0, ac - da), E(1, 10.0, ac + da), E(1, 11.1, ac + da), E(1, 11.1, ac - da)]); }
        if (k > 0) { const ab = Math.PI + k * bay, dw = 0.32 / localR(ab); piers.push({ lit: polyD([...eArc(1, 0, ab - dw, ab - dw * 0.4, 1), ...eArc(1, H - 0.3, ab - dw * 0.4, ab - dw, 1)]), edge: [E(1, 0, ab + dw * 0.6), E(1, H - 0.3, ab + dw * 0.6)] }); }
    }
    const gate = arch(gateA, 2.1, 0, 2.7, 1.45);
    const gateGlow = arch(gateA, 0.9, 0, 0.7, 0.8).map(([x, y]) => [x, y - 0.6]);
    let grille = "";
    for (let k = -4; k <= 4; k++) { const x = k * 0.42; grille += `M${f(x)} ${f(-4.1 - 0.0)}V${f(-3.05)}`; }
    for (const y of [-3.95, -3.55, -3.15]) grille += `M-1.9 ${f(y)}H1.9`;
    // masonry joints
    let courses = "", joints = "";
    for (let z = 0.6; z < H - 0.3; z += 0.6) { if (Math.abs(z - 4.6) < 0.3 || Math.abs(z - 9.05) < 0.3) continue; courses += "M" + eArc(1, z, Math.PI, TAU, 96).map(P).join("L"); }
    for (let z = 0, row = 0; z < H - 0.4; z += 0.6, row++) for (let a = Math.PI + (row % 2) * 0.03; a < TAU; a += 1.25 / localR(a)) { const p = E(1, z, a), q = E(1, z + 0.6, a); joints += `M${P(p)}L${P(q)}`; }
    const hatchF = hatch(r, { inside: [[...eArc(1, 0, TAU - 0.85, TAU, 24), ...eArc(1, H, TAU, TAU - 0.85, 24)]], angle: -0.95, spacing: 0.3, drop: 0.25 });
    const hatchFC = hatch(r3, { inside: [[...eArc(1, 0, TAU - 0.85, TAU, 24), ...eArc(1, H, TAU, TAU - 0.85, 24)]], angle: -0.95, spacing: 0.16, drop: 0.25, minLen: 0.1 });
    // banners on the attic and the upper storey, pennants round the rim
    const banners = [-4.5, -1.5, 1.5, 4.5].map(k => {
        const ac = gateA + k * bay, da = 0.75 / localR(ac), top = H - 0.35, bot = 6.6;
        const tl = E(1, top, ac - da), tr = E(1, top, ac + da), bl = E(1, bot, ac - da), br = E(1, bot, ac + da), m = E(1, bot + 0.7, ac);
        return { d: polyD([tl, tr, br, m, bl]), stripe: polyD([E(1, top - 0.5, ac - da), E(1, top - 0.5, ac + da), E(1, top - 0.8, ac + da), E(1, top - 0.8, ac - da)]), rod: [E(1, top + 0.05, ac - da * 1.3), E(1, top + 0.05, ac + da * 1.3)] };
    });
    const masts = Array.from({ length: 16 }, (_, k) => { const a = k * TAU / 16 + TAU / 32, base = E(0.985, H, a), top = [base[0], base[1] - 3.2]; return { a, back: Math.sin(a) > 0, base, top, flag: `M${P([top[0] + 0.05, top[1] + 0.05])}L${P([top[0] + 1.6, top[1] + 0.35])}L${P([top[0] + 0.05, top[1] + 0.75])}Z`, col: k % 2 ? "#a8473a" : "#d8b45c" }; });
    masts.forEach(m => { track(m.top); track([m.top[0] + 1.7, m.top[1]]); });
    facade.forEach(track);
    const weeds = bWeeds(r, Array.from({ length: 14 }, (_, k) => { const p = E(1, 0, Math.PI + (k + 0.3) * Math.PI / 14); return [p[0], p[1] + 0.05, 1.4]; }));
    function lod(level, close = false) {
        const lw = BLD_LW[level] * 2.2, sh = BLD_SH[level].map(v => v * 2.2), detail = level === 0;
        let s = "";
        // ---- inside the bowl
        s += bInk(eD(1, H), lw, sh);
        lv.forEach((l, i) => {
            if (level === 2 && l.seat && i % 2) return;
            if (l.riser) s += `<path d="${eD(l.s, lv[i - 1].z)}" fill="${l.riser}"/>`;
            s += `<path d="${eD(l.s, l.z)}" fill="${l.tread}"/>`;
            if (l.seat && level < 2) s += `<path d="M${eArc(l.s, lv[i - 1].z, -0.15, Math.PI + 0.15, 48).map(P).join("L")}" fill="none" stroke="${INK}" stroke-width="${detail ? ".05" : ".09"}" opacity=".55"/>`;
            if (l.podium && level < 2) {
                // painted panels on the podium wall, a gate in its far side
                let pn = "";
                for (let a = 0.15; a < Math.PI - 0.1; a += 0.22) { const p = E(l.s, 1.95, a), q = E(l.s, 0.25, a); pn += `M${P(p)}L${P(q)}`; }
                s += `<path d="${pn}" stroke="${podium.shade}" stroke-width=".16"/><path d="M${eArc(l.s, 1.7, 0, Math.PI, 48).map(P).join("L")}" fill="none" stroke="#d8b45c" stroke-width=".1"/>`;
                const g = E(l.s, 0, Math.PI / 2);
                s += `<path d="M${P([g[0] - 1.1, g[1]])}V${f(g[1] - 1.2)}Q${P([g[0] - 1.1, g[1] - 1.85])} ${P([g[0], g[1] - 1.85])}Q${P([g[0] + 1.1, g[1] - 1.85])} ${P([g[0] + 1.1, g[1] - 1.2])}V${f(g[1])}Z" fill="#2a2118" stroke="${INK}" stroke-width="${f(lw)}"/>`;
            }
            if (l.balteus && level < 2) s += `<path d="${voms.join("")}" fill="#2a2118" stroke="${INK}" stroke-width="${f(lw * 0.6)}"/>`;
        });
        if (level < 2) {
            s += `<clipPath id="bw"><path d="${eD(1, H)}"/></clipPath><g clip-path="url(#bw)">`;
            s += `<path d="${aisles.join("")}" fill="${stone.shade}"/>`;
            if (detail) s += `<path d="${aisles.join("")}" fill="none" stroke="${INK}" stroke-width=".03" opacity=".5"/>`;
            // sand: rake marks and stains
            s += `<path d="${rakes.join("")}" fill="none" stroke="${sand.shade}" stroke-width="${detail ? ".05" : ".09"}" opacity=".6"/><path d="${stains.join("")}" fill="${sand.lit}" opacity=".5"/>`;
            // light and shade across the bowl: the east-facing (west) tiers in shade, the attic's shadow inside the rim
            s += `<path d="${eD(1, H)}${ellipseD(-6.5, -H - 0.5 * CY + 3.0, A * 1.05, 0.5 * B * 1.05)}" fill="#1c140d" fill-rule="evenodd" opacity=".32"/>`;
            s += `<path d="${rectD(-A - 1, -40, -A * 0.45, 0)}" fill="#1c140d" opacity=".14"/><path d="${rectD(A * 0.5, -40, A + 1, 0)}" fill="#fff6dc" opacity=".12"/>`;
            s += `</g>`;
        }
        // the far masts and pennants
        for (const m of masts.filter(m => m.back)) s += mast(m, level);
        // ---- the facade
        s += bInk(polyD(facade), lw, sh);
        for (const tone of ["mid", "lit", "shade"]) { const ds = strips.filter(q => q.tone === tone).map(q => q.d).join(""); if (ds) s += `<path d="${ds}" fill="${stone[tone]}" stroke="${stone[tone]}" stroke-width=".05"/>`; }
        if (level < 2) {
            s += `<clipPath id="fc"><path d="${polyD(facade)}"/></clipPath><g clip-path="url(#fc)">`;
            if (detail) s += `<path d="${courses}" fill="none" stroke="${stone.deep}" stroke-width=".035" opacity=".55"/><path d="${joints}" stroke="${stone.deep}" stroke-width=".035" opacity=".45"/>`;
            s += `<path d="${piers.map(p => p.lit).join("")}" fill="${stone.lit}" opacity=".7"/><path d="${piers.map(p => `M${P(p.edge[0])}L${P(p.edge[1])}`).join("")}" stroke="${stone.deep}" stroke-width="${detail ? ".09" : ".14"}" opacity=".7"/>`;
            s += `<path d="${underCornice.join("")}" fill="${stone.deep}" opacity=".45"/>`;
            if (detail) s += `<path d="${segsD(close ? hatchFC : hatchF)}" stroke="${INK}" stroke-width="${close ? ".035" : ".05"}" opacity=".45"/>`;
            s += `</g>`;
        }
        s += `<path d="${cornices.join("")}" fill="${stone.lit}" stroke="${INK}" stroke-width="${f(lw * 0.6)}"/>`;
        // openings
        const dark = "#2b2219";
        s += `<path d="${[...arches, ...archesUp].map(polyD).join("")}${windows.map(polyD).join("")}" fill="${dark}" stroke="${INK}" stroke-width="${f(lw * 0.7)}"/>`;
        if (level < 2) {
            s += `<path d="${archesUp.map(a => polyD([...a.slice(0, 1), ...a.slice(-1), [a[a.length - 1][0], a[a.length - 1][1] - 0.7], [a[0][0], a[0][1] - 0.7]])).join("")}" fill="${stone.mid}" stroke="${INK}" stroke-width="${f(lw * 0.5)}"/>`;
            s += `<path d="${[...arches, ...archesUp].map(a => `M${P([a[1][0], a[1][1] + 0.02])}${a.slice(2, 8).map(p => `L${P(p)}`).join("")}`).join("")}" fill="none" stroke="#5a4a36" stroke-width=".18" opacity=".8"/>`;
        }
        if (detail) {
            let vs = "";
            for (const a of [...arches, ...archesUp]) {
                const cx = (a[1][0] + a[13][0]) / 2, cy = a[1][1], out = (p) => { const d = ink.norm([p[0] - cx, p[1] - cy]); return [p[0] + d[0] * 0.45, p[1] + d[1] * 0.45]; };
                for (let k = 2; k <= 12; k += 2) vs += `M${P(a[k])}L${P(out(a[k]))}`;
                vs += "M" + a.slice(1, 14).map(p => P(out(p))).join("L");
            }
            s += `<path d="${vs}" fill="none" stroke="${stone.deep}" stroke-width=".04" opacity=".7"/>`;
        }
        // the great gate: a glimpse of the sunlit arena, the raised portcullis
        s += `<path d="${polyD(gate)}" fill="${dark}" stroke="${INK}" stroke-width="${f(lw)}"/>`;
        if (level < 2) {
            s += `<path d="${polyD(gateGlow)}" fill="${sand.mid}" opacity=".55"/><path d="M-1.9 -.02H1.9V-.35H-1.9Z" fill="${sand.shade}" opacity=".4"/>`;
            s += `<path d="${grille}" stroke="${INK}" stroke-width="${f(0.12 + lw)}"/><path d="${grille}" stroke="${BPAL.ironLit}" stroke-width=".1"/>`;
            s += `<path d="M-1.85 -2.98l.1 .3M-1.4 -2.98l.1 .3M-.95 -2.98l.1 .3M-.5 -2.98l.1 .3M-.05 -2.98l.1 .3M.4 -2.98l.1 .3M.85 -2.98l.1 .3M1.3 -2.98l.1 .3M1.75 -2.98l.1 .3" stroke="${BPAL.ironLit}" stroke-width=".08"/>`;
            let kv = "";
            for (let k = 0; k <= 12; k++) { const p = gate[k + 1], d = ink.norm([p[0], p[1] + 2.7]); kv += `M${P(p)}L${P([p[0] + d[0] * 0.6, p[1] + d[1] * 0.6])}`; }
            s += `<path d="${kv}" stroke="${stone.deep}" stroke-width="${detail ? ".05" : ".09"}"/><path d="M-.3 -4.15h.6l.1 -.75h-.8Z" fill="${stone.lit}" stroke="${INK}" stroke-width="${f(lw * 0.6)}"/>`;
        }
        // banners
        for (const b of banners) {
            s += `<path d="M${P(b.rod[0])}L${P(b.rod[1])}" stroke="${INK}" stroke-width="${f(0.12 + lw)}"/>`;
            s += bInk(b.d, lw * 0.6, sh.map(v => v * 0.5)) + `<path d="${b.d}" fill="#a8473a"/>`;
            if (level < 2) s += `<path d="${b.stripe}" fill="#d8b45c"/>`;
        }
        // the near masts and pennants, weeds round the foot
        for (const m of masts.filter(m => !m.back)) s += mast(m, level);
        s += weeds(level);
        return doc(close ? cClose : c, s);
    }
    function mast(m, level) {
        const lw = BLD_LW[level] * 2;
        let s = `<path d="M${P(m.base)}L${P(m.top)}" stroke="${INK}" stroke-width="${f(0.1 + lw)}"/><path d="M${P(m.base)}L${P(m.top)}" stroke="${BPAL.wood.mid}" stroke-width=".1"/>`;
        s += `<path d="${m.flag}" fill="${m.col}" stroke="${INK}" stroke-width="${f(lw * 0.5)}"/>`;
        return s;
    }
    const pts = [];
    for (let k = 0; k < 48; k++) { const a = k / 48 * TAU; pts.push([A * Math.cos(a), CY + B * Math.sin(a), 0], [A * Math.cos(a), CY + B * Math.sin(a), H]); }
    const sh = shadowDoc(c, [sunHull(pts), ...masts.map(m => segShadow([A * 0.985 * Math.cos(m.a), CY + B * 0.985 * Math.sin(m.a), H], [A * 0.985 * Math.cos(m.a), CY + B * 0.985 * Math.sin(m.a), H + 3.2], 0.15))], [], { blur: 1.2 });
    sunHull(pts).forEach(p => track([p[0] + 1.2, p[1] + 1.2]));
    const files = { "close.svg": lod(0, true), "lod0.svg": lod(0), "lod1.svg": lod(1), "lod2.svg": lod(2), "shadow.svg": sh };
    canvasCheck("arena", c, track.b);
    writeBuilding(dir, c, CLOSE, files, {
        displayName: "Arena",
        description: "Stone amphitheatre in ink and wash, an oval 48 x 38 m with a 12 m wall in two arcaded storeys and an attic: a great gate with a raised portcullis, banners and pennants, tiers of seats in two banks with stairways, a painted podium wall and a raked sand floor.",
        size: { width: 48, depth: 38, height: 15.2 }
    }, [640, 160, 40]);
}

// ---------------------------------------------------------------- MASONRY (wall surfaces), INK AND WASH
// Stone faces for walls, towers and gatehouses (structures, ASSET_GUIDE.md section 11a). Seen straight on:
// across is along the wall, the top of the image is higher. Lit from the upper left as a front (mid) face;
// the app washes lit and shaded faces over it, so nothing here is toned by which way the wall turns.
// Seamless both ways: courses divide the tile exactly and every stone is repeated at its neighbouring tile
// offsets. Each stone: inked under its fill (heavier on the lower-right), a darker arris rim showing at the
// lower-right, a pale lit edge on the upper-left, then the style's marks. No cast shadows.
function masonryInk(dir, o) {
    const { INK, f, P, polyD, mix, taperStroke, LIGHT } = ink;
    const TILE = o.tile, UPM = o.upm ?? 120;
    const r = rng(o.seed);
    const kit = tileKit(TILE, r);
    const { offsets, scatter } = kit;
    const field = inkField(r, TILE);
    const pal = o.pal;
    const jit = (a) => (r() - 0.5) * 2 * a;
    const shift = (pts, ox, oy) => pts.map(p => [p[0] + ox, p[1] + oy]);
    const TAU = Math.PI * 2;
    let s = `<rect x="0" y="0" width="${f(TILE)}" height="${f(TILE)}" fill="${pal.mortar}"/>\n`;
    // Washes without the pooled edge: on a wall an edge reads as a ring drawn across the stones.
    const softWashes = (layers) => inkWashes(r, kit, field, layers).replace(/ stroke="[^"]*" stroke-opacity="[^"]*" stroke-width="[^"]*"/g, "");

    // Mortar: a few soft washes and grit, seen only in the joints.
    s += softWashes([
        { col: mix(pal.mortar, "#ffffff", 0.18), edge: pal.mortar, cell: 1.6, R: 0.7, op: 0.3, sy: [0.5, 0.9], rot: [-30, 30], want: (v) => v < 0.2 },
        { col: mix(pal.mortar, INK, 0.25), edge: pal.mortar, cell: 1.6, R: 0.6, op: 0.25, sy: [0.5, 0.9], rot: [-30, 30], want: (v) => v > 0 }
    ]);
    let grit = "";
    for (const [x, y] of scatter(o.joint > 0.03 ? 0.09 : 0.16)) grit += `M${P([x, y])}h.01`;
    s += `<path d="${grit}" stroke="${mix(pal.mortar, INK, 0.45)}" stroke-width=".014" opacity=".5"/>\n`;

    // 1. Courses: heights that add up to the tile exactly.
    let heights;
    if (o.rows) {
        heights = [];
        let sum = 0;
        while (sum < TILE - o.rows[1] * 0.5) { const h = o.rows[0] + r() * (o.rows[1] - o.rows[0]); heights.push(h); sum += h; }
        heights = heights.map(h => h * TILE / sum);
    } else {
        const n = Math.round(TILE / o.course);
        heights = Array.from({ length: n }, () => TILE / n);
    }

    // 2. Stones along each course: lengths that add up to the tile, started where their joints fall
    // furthest from the joints of the course below (a proper bond; the rows wrap round the tile).
    const rows = [];
    let y = 0;
    const circ = (a, b) => { const d = Math.abs(((a - b) % TILE + TILE) % TILE); return Math.min(d, TILE - d); };
    for (const h of heights) {
        let best = null;
        for (let attempt = 0; attempt < 40; attempt++) {
            const lens = [];
            let sum = 0;
            while (sum < TILE - o.block[0]) { const L = o.block[0] + r() * (o.block[1] - o.block[0]); lens.push(L); sum += L; }
            const scaled = lens.map(L => L * TILE / sum);
            const start = r() * TILE;
            const joints = [];
            let x = start;
            for (const L of scaled) { joints.push(x); x += L; }
            const below = rows.length ? rows[rows.length - 1].joints : [];
            const above = rows.length === heights.length - 1 ? rows[0].joints : [];
            let score = Infinity;
            for (const j of joints) for (const k of below.concat(above)) score = Math.min(score, circ(j, k));
            if (!best || score > best.score) best = { score, joints, lens: scaled, start };
            if (score > o.block[0] * 0.3) break;
        }
        rows.push({ y, h, joints: best.joints, lens: best.lens, start: best.start });
        y += h;
    }

    // 3. Stone outlines. Corners rounded off by `chamfer`; rough stones get extra points along each edge,
    // pushed mostly inward, so the joints open and close like real rubble.
    const half = o.joint / 2;
    const stones = [];
    for (const row of rows) {
        let x = row.start;
        for (const L of row.lens) {
            const x0 = x + half, x1 = x + L - half, y0 = row.y + half, y1 = row.y + row.h - half;
            x += L;
            if (x1 - x0 < 0.05 || y1 - y0 < 0.05) continue;
            const w = x1 - x0, h = y1 - y0, rough = o.rough ?? 0;
            const c = () => Math.min(o.chamfer * (0.5 + r()), w * 0.3, h * 0.3);
            const e = () => jit(rough * 0.4);
            const edge = (a, b, nrm) => {
                const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
                const count = o.edgeStep ? Math.floor(len / o.edgeStep) : 0, out = [];
                for (let k = 1; k <= count; k++) {
                    const t = k / (count + 1) + jit(0.12 / (count + 1)), d = (r() - 0.72) * rough;
                    out.push([a[0] + (b[0] - a[0]) * t + nrm[0] * d, a[1] + (b[1] - a[1]) * t + nrm[1] * d]);
                }
                return out;
            };
            const tl = [x0 + c(), y0 + e()], tr = [x1 - c(), y0 + e()], rt = [x1 + e(), y0 + c()], rb = [x1 + e(), y1 - c()];
            const br = [x1 - c(), y1 + e()], bl = [x0 + c(), y1 + e()], lb = [x0 + e(), y1 - c()], lt = [x0 + e(), y0 + c()];
            const pts = [tl, ...edge(tl, tr, [0, -1]), tr, rt, ...edge(rt, rb, [1, 0]), rb, br, ...edge(br, bl, [0, 1]), bl, lb, ...edge(lb, lt, [-1, 0]), lt];
            const v = field((x0 + x1) / 2, (y0 + y1) / 2);
            // Tone: random, nudged by the slow field so neighbouring stones drift together a little.
            const ci = Math.max(0, Math.min(pal.stones.length - 1, Math.floor((r() * 0.75 + (v + 1) / 2 * 0.25) * pal.stones.length)));
            stones.push({ x0, y0, x1, y1, w, h, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, pts, ci, v });
        }
    }

    // 4. Paint every stone: ink, rim, body, lit edge. One path per colour.
    const lw = o.lw ?? 0.012, sh = [lw * 1.2, lw * 1.5];
    let dInk = "", dInkSh = "", dLit = "";
    const rim = pal.stones.map(() => ""), body = pal.stones.map(() => "");
    const bodies = [];
    for (const st of stones) {
        const bev = Math.min(o.bevel ?? 0.025, st.w * 0.15, st.h * 0.15);
        const sx = 1 - 2 * bev / st.w, sy = 1 - 2 * bev / st.h;
        const inner = st.pts.map(p => [st.cx + (p[0] - st.cx) * sx - bev * 0.6, st.cy + (p[1] - st.cy) * sy - bev * 0.6]);
        st.inner = inner;
        const lit = [];
        for (let i = 0; i < inner.length; i++) {
            const a = inner[i], b = inner[(i + 1) % inner.length];
            const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
            const nrm = [(b[1] - a[1]) / len, -(b[0] - a[0]) / len];
            if (nrm[0] * LIGHT[0] + nrm[1] * LIGHT[1] > 0.35) lit.push([a, b]);
        }
        const reach = Math.max(st.w, st.h) / 2 + 0.1;
        for (const [ox, oy] of offsets(st.cx, st.cy, reach)) {
            const pts = shift(st.pts, ox, oy);
            dInk += polyD(pts);
            dInkSh += polyD(shift(pts, sh[0], sh[1]));
            rim[st.ci] += polyD(pts);
            body[st.ci] += polyD(shift(inner, ox, oy));
            for (const [a, b] of lit) dLit += `M${P([a[0] + ox + 0.006, a[1] + oy + 0.006])}L${P([b[0] + ox + 0.006, b[1] + oy + 0.006])}`;
        }
        bodies.push(st);
    }
    s += `<path d="${dInk}" fill="none" stroke="${INK}" stroke-width="${f(lw * 2)}" opacity="${o.inkOp ?? 0.7}"/>`;
    s += `<path d="${dInkSh}" fill="${INK}" opacity="${o.inkOp ?? 0.7}"/>\n`;
    pal.stones.forEach((col, i) => {
        if (rim[i]) s += `<path d="${rim[i]}" fill="${mix(col, pal.deep, 0.5)}"/>`;
    });
    pal.stones.forEach((col, i) => {
        if (body[i]) s += `<path d="${body[i]}" fill="${col}"/>`;
    });
    s += `\n<path d="${dLit}" fill="none" stroke="${pal.lit}" stroke-width="${f(lw * 1.3)}" opacity=".75"/>\n`;

    // Marks drawn inside a stone's body, repeated with it at the tile offsets.
    const atStone = (st, d) => offsets(st.cx, st.cy, Math.max(st.w, st.h) / 2 + 0.1).map(([ox, oy]) => d(ox, oy)).join("");

    // 5. Broad watercolour patches over the stones: some stones lighter, some darker.
    s += softWashes([
        { col: pal.lit, edge: mix(pal.lit, pal.deep, 0.2), cell: 2.2, R: 0.8, op: o.washOp ?? 0.14, sy: [0.45, 0.8], rot: [-20, 20], want: (v) => v < 0.1 },
        { col: pal.deep, edge: mix(pal.deep, INK, 0.3), cell: 2.4, R: 0.8, op: (o.washOp ?? 0.14) * 0.8, sy: [0.45, 0.8], rot: [-20, 20], want: (v) => v > 0.2 }
    ]);

    // 6. The style's own marks.
    let dTool = "", dCrack = "", dChip = "", dChipInk = "", dBed = "", dPit = "", dSpeckD = "", dSpeckL = "";
    for (const st of bodies) {
        const [ix0, iy0] = [st.x0 + 0.03, st.y0 + 0.03], [ix1, iy1] = [st.x1 - 0.05, st.y1 - 0.05];
        // Tooling: fine slanting strokes inside a drafted margin (dressed stone).
        if (o.tooling && r() < o.tooling) {
            const m = 0.07, step = 0.035 + r() * 0.012, slant = 0.35 + r() * 0.2;
            const a0 = st.x0 + m, a1 = st.x1 - m - 0.02, b0 = st.y0 + m, b1 = st.y1 - m - 0.02;
            if (a1 > a0 && b1 > b0) {
                const marks = [];
                for (let x = a0; x < a1 - (b1 - b0) * slant * 0.3; x += step) {
                    const t0 = b0 + r() * 0.03, t1 = b1 - r() * 0.03;
                    marks.push([x + (t1 - t0) * slant * 0.3, t0, x, t1]);
                }
                dTool += atStone(st, (ox, oy) => marks.map(([xa, ya, xb, yb]) => `M${P([xa + ox, ya + oy])}L${P([xb + ox, yb + oy])}`).join(""));
            }
        }
        // Cracks: a short wandering line from an edge into the stone.
        if (o.cracks && r() < o.cracks) {
            let px = ix0 + r() * (ix1 - ix0), py = r() < 0.5 ? iy0 : iy1, a = py === iy0 ? Math.PI / 2 : -Math.PI / 2;
            a += jit(0.7);
            const pts = [[px, py]];
            const n = 3 + Math.floor(r() * 4);
            for (let i = 0; i < n; i++) {
                a += jit(0.8);
                px = Math.max(ix0, Math.min(ix1, px + Math.cos(a) * 0.06));
                py = Math.max(iy0, Math.min(iy1, py + Math.sin(a) * 0.06));
                pts.push([px, py]);
            }
            const w = 0.012 + r() * 0.01;
            dCrack += atStone(st, (ox, oy) => taperStroke(shift(pts, ox, oy), w));
        }
        // Chips: a corner knocked off, its broken face in shadow with ink round it.
        if (o.chips && r() < o.chips) {
            const corner = Math.floor(r() * 4);
            const cx = corner === 0 || corner === 3 ? st.inner[0][0] - 0.01 : st.x1 - 0.03;
            const cy = corner < 2 ? st.y0 + 0.005 : st.y1 - 0.03;
            const sxn = corner === 0 || corner === 3 ? 1 : -1, syn = corner < 2 ? 1 : -1;
            const a = 0.04 + r() * 0.06, b = 0.03 + r() * 0.05;
            const tri = [[cx, cy], [cx + sxn * a, cy], [cx + sxn * a * 0.35, cy + syn * b * 0.6], [cx, cy + syn * b]];
            dChip += atStone(st, (ox, oy) => polyD(shift(tri, ox, oy)));
            dChipInk += atStone(st, (ox, oy) => `M${P([tri[1][0] + ox, tri[1][1] + oy])}L${P([tri[2][0] + ox, tri[2][1] + oy])}L${P([tri[3][0] + ox, tri[3][1] + oy])}`);
        }
        // Bedding: faint wavering lines along the grain (sandstone).
        if (o.bedding) {
            const n = 2 + Math.floor(r() * 3);
            for (let k = 0; k < n; k++) {
                const yy = iy0 + (iy1 - iy0) * (k + 0.5 + jit(0.3)) / n, pts = [];
                if (r() < 0.35) continue;
                const xa = ix0 + r() * (ix1 - ix0) * 0.3, xb = ix1 - r() * (ix1 - ix0) * 0.3;
                for (let i = 0; i <= 5; i++) pts.push([xa + (xb - xa) * i / 5, yy + jit(0.012)]);
                dBed += atStone(st, (ox, oy) => taperStroke(shift(pts, ox, oy), 0.01));
            }
        }
        // Weathering pits, gathered on some stones (sandstone honeycomb).
        if (o.pits && r() < o.pits) {
            const cx = ix0 + r() * (ix1 - ix0), cy = iy0 + r() * (iy1 - iy0), R = 0.08 + r() * 0.12;
            const dots = [];
            for (let i = 0; i < 14; i++) {
                const a = r() * TAU, d = Math.sqrt(r()) * R;
                const x = Math.max(ix0, Math.min(ix1, cx + Math.cos(a) * d)), yy = Math.max(iy0, Math.min(iy1, cy + Math.sin(a) * d * 0.8));
                dots.push([x, yy, 0.008 + r() * 0.014]);
            }
            dPit += atStone(st, (ox, oy) => dots.map(([x, yy, rr]) => inkDot(x + ox, yy + oy, rr, rr * 0.8)).join(""));
        }
        // Speckle: crystals in granite, pale and dark, on the stone only.
        if (o.speckle) {
            const n = Math.round(st.w * st.h * o.speckle);
            const dk = [], lt = [];
            for (let i = 0; i < n; i++) (r() < 0.55 ? dk : lt).push([ix0 + r() * (ix1 - ix0), iy0 + r() * (iy1 - iy0)]);
            dSpeckD += atStone(st, (ox, oy) => dk.map(p => `M${P([p[0] + ox, p[1] + oy])}h.01`).join(""));
            dSpeckL += atStone(st, (ox, oy) => lt.map(p => `M${P([p[0] + ox, p[1] + oy])}h.01`).join(""));
        }
    }
    if (dSpeckD) s += `<path d="${dSpeckD}" stroke="${mix(pal.deep, INK, 0.5)}" stroke-width=".016" opacity=".55"/><path d="${dSpeckL}" stroke="${pal.lit}" stroke-width=".014" opacity=".6"/>\n`;
    if (dBed) s += `<path d="${dBed}" fill="${pal.deep}" opacity=".22"/>\n`;
    if (dTool) s += `<path d="${dTool}" fill="none" stroke="${INK}" stroke-width=".007" opacity=".22"/>\n`;
    if (dPit) s += `<path d="${dPit}" fill="${INK}" opacity=".4"/>\n`;
    if (dChip) s += `<path d="${dChip}" fill="${pal.deep}" opacity=".8"/><path d="${dChipInk}" fill="none" stroke="${INK}" stroke-width="${f(lw)}" opacity=".7"/>\n`;
    if (dCrack) s += `<path d="${dCrack}" fill="${INK}" opacity=".6"/>\n`;

    // 7. Rain streaks: tall, faint washes running down the face (weathered stone).
    if (o.streaks) {
        s += softWashes([
            { col: pal.stain, edge: mix(pal.stain, INK, 0.2), cell: 1.5, R: 0.32, op: o.streaks, sy: [2.2, 3.4], rot: [-4, 4], want: (v) => v > -0.1 },
            { col: pal.stain, edge: mix(pal.stain, INK, 0.2), cell: 2.2, R: 0.22, op: o.streaks * 0.8, sy: [2.5, 4], rot: [-3, 3], want: (v) => v > 0.3 }
        ]);
    }

    // 8. Moss in the joints, on the top of the stone below, where the field is damp.
    if (o.moss) {
        let dMossD = "", dMossL = "", dMossInk = "";
        for (const st of bodies) {
            if (st.v < 0.35 - o.moss || r() > 0.7) continue;
            const n = 3 + Math.floor(r() * 6), x0 = st.x0 + r() * st.w * 0.5;
            for (let i = 0; i < n; i++) {
                const x = x0 + i * (0.03 + r() * 0.03), yy = st.y0 + 0.004 + r() * 0.01, R = 0.016 + r() * 0.02;
                if (x > st.x1 - 0.02) break;
                for (const [ox, oy] of offsets(x, yy, 0.06)) {
                    dMossD += inkDot(x + ox + R * 0.25, yy + oy + R * 0.25, R, R * 0.75);
                    dMossL += inkDot(x + ox - R * 0.1, yy + oy - R * 0.15, R * 0.6, R * 0.45);
                    if (r() < 0.5) dMossInk += inkDot(x + ox + R * 0.5, yy + oy + R * 0.55, R * 0.25);
                }
            }
        }
        s += `<path d="${dMossD}" fill="#5a6233"/><path d="${dMossL}" fill="#727a42"/><path d="${dMossInk}" fill="${INK}" opacity=".5"/>\n`;
    }

    // 9. Lichen: crusty patches of tiny pale dots, thicker in the middle, gathered in drifts.
    if (o.lichen) {
        let dLa = "", dLb = "";
        for (const [cx, cy] of scatter(0.9)) {
            if (field(cx, cy) < 0.5 - o.lichen || r() < 0.4) continue;
            const R = 0.05 + r() * 0.09, n = Math.round(30 + R * 400), b = r() < 0.6;
            for (let i = 0; i < n; i++) {
                const a = r() * TAU, d = R * Math.pow(r(), 0.7), x = cx + Math.cos(a) * d, yy = cy + Math.sin(a) * d * 0.8;
                const rr = 0.004 + r() * 0.008 * (1 - d / R);
                for (const [ox, oy] of offsets(x, yy, 0.02)) {
                    const dot = inkDot(x + ox, yy + oy, rr);
                    if (b) dLa += dot; else dLb += dot;
                }
            }
        }
        s += `<path d="${dLa}" fill="${pal.lichenA ?? "#c9c6a4"}" opacity=".6"/><path d="${dLb}" fill="${pal.lichenB ?? "#b5a865"}" opacity=".55"/>\n`;
    }

    write(dir, { "texture.svg": texDoc(TILE, UPM, "", s) });
    writeJson(dir, { displayName: o.name, description: o.description, texture: { file: "texture.svg", tileMeters: TILE } });
}

// Pale dressed limestone in 0.55 m courses (the castle wall's drawn ashlar, as art): fine joints, tooled
// faces inside a smooth drafted margin, an odd chipped arris or hairline crack.
function dressedAshlarInk(dir) {
    masonryInk(dir, {
        seed: 7101, tile: 4.4, course: 0.55, block: [0.85, 1.6], joint: 0.018, chamfer: 0.012, bevel: 0.022,
        tooling: 0.8, chips: 0.18, cracks: 0.08, washOp: 0.12,
        pal: { mortar: "#8d8573", deep: "#6f6858", lit: "#d8d1bf", stones: ["#a39a85", "#aba28d", "#b0a792", "#b5ac97", "#bab29e"] },
        name: "Dressed Ashlar",
        description: "Pale dressed limestone in 0.55 m courses, seen straight on: fine joints, tooled faces inside a smooth margin, an odd chip or hairline crack."
    });
}

// The same coursing, centuries on: rounded arrises, replaced darker stones, rain streaks, moss along the
// joints and lichen rosettes.
function weatheredAshlarInk(dir) {
    masonryInk(dir, {
        seed: 7202, tile: 4.4, course: 0.55, block: [0.75, 1.5], joint: 0.024, chamfer: 0.045, bevel: 0.03,
        tooling: 0.15, chips: 0.4, cracks: 0.3, washOp: 0.18, streaks: 0.12, moss: 0.35, lichen: 0.35,
        pal: {
            mortar: "#7c7566", deep: "#5f5a4d", lit: "#cfc8b5", stain: "#5f5e50",
            stones: ["#8f8a7a", "#948c79", "#9e9683", "#a59a83", "#a9a18d", "#b1a995"]
        },
        name: "Weathered Ashlar",
        description: "Old dressed stone in 0.55 m courses: rounded edges, darker replaced stones, rain streaks, moss along the joints and lichen."
    });
}

// Rough stones laid in uneven courses in pale lime mortar: a town wall or an older keep.
function coursedRubbleInk(dir) {
    masonryInk(dir, {
        seed: 7303, tile: 4, rows: [0.22, 0.42], block: [0.28, 0.75], joint: 0.05, chamfer: 0.05, bevel: 0.022,
        rough: 0.04, edgeStep: 0.13, chips: 0.1, cracks: 0.06, washOp: 0.14, lichen: 0.1,
        pal: { mortar: "#b6ad98", deep: "#5f594c", lit: "#cdc4b0", stones: ["#8e8678", "#978d7c", "#9a9488", "#a19480", "#a39886", "#ab9f8a"] },
        name: "Coursed Rubble",
        description: "Rough stones in uneven courses with wide, pale lime mortar joints."
    });
}

// Warm red sandstone in 0.45 m courses: softened edges, bedding lines along the grain, honeycomb pits.
function redSandstoneInk(dir) {
    masonryInk(dir, {
        seed: 7404, tile: 3.6, course: 0.45, block: [0.9, 1.7], joint: 0.02, chamfer: 0.04, bevel: 0.026,
        bedding: true, pits: 0.3, chips: 0.25, cracks: 0.05, washOp: 0.16,
        pal: { mortar: "#9c8a7b", deep: "#674a3b", lit: "#d6bba8", stones: ["#9c7664", "#a07c69", "#a7836e", "#ad8a74", "#b4927b"] },
        name: "Red Sandstone",
        description: "Warm red sandstone in 0.45 m courses: softened edges, bedding lines along the grain and small weathering pits."
    });
}

// Dark granite in big 0.75 m courses: crisp arrises catching the light, crystal speckle, a little lichen.
function blackstoneInk(dir) {
    masonryInk(dir, {
        seed: 7505, tile: 4.5, course: 0.75, block: [1.2, 2.2], joint: 0.016, chamfer: 0.01, bevel: 0.024,
        speckle: 110, chips: 0.2, cracks: 0.1, washOp: 0.12, lichen: 0.15, inkOp: 0.85,
        pal: {
            mortar: "#4b4844", deep: "#363431", lit: "#a8a49b", stones: ["#5a5854", "#625f5b", "#6c6a66", "#6f6b64", "#77746f"],
            lichenA: "#a9a78e", lichenB: "#9a9060"
        },
        name: "Blackstone",
        description: "Dark granite in big 0.75 m courses: crisp edges catching the light, crystal speckle and a little lichen."
    });
}

// ---------------------------------------------------------------- CLI
const ASSETS = {
    "oak-ink": { key: "tree/oak/default", draw: oakInk },
    oak: { key: "tree/oak/default", draw: oak },
    "cottage-ink": { key: "house/cottage/default", draw: cottageInk },
    cottage: { key: "house/cottage/default", draw: cottage },
    villager: { key: "character/villager/default", draw: villager },
    "plains-ink": { key: "land/plains/default", draw: plainsInk },
    plains: { key: "land/plains/default", draw: plains },
    lake: { key: "water/lake/default", draw: lake },
    swamp: { key: "water/swamp/default", draw: swamp },
    "deep-ocean": { key: "water/deep-ocean/default", draw: deepOcean },
    "desert-ink": { key: "land/desert/default", draw: desertInk },
    desert: { key: "land/desert/default", draw: desert },
    "rocky-ink": { key: "land/rocky/default", draw: rockyInk },
    rocky: { key: "land/rocky/default", draw: rocky },
    "palm-ink": { key: "tree/palm/default", draw: palmInk },
    palm: { key: "tree/palm/default", draw: palm },
    "jungle-ink": { key: "tree/jungle/default", draw: jungleInk },
    jungle: { key: "tree/jungle/default", draw: jungle },
    pine: { key: "tree/pine/default", draw: pineInk },
    birch: { key: "tree/birch/default", draw: birchInk },
    willow: { key: "tree/willow/default", draw: willowInk },
    cherry: { key: "tree/cherry-blossom/default", draw: (dir) => cherryInk(dir) },
    dead: { key: "tree/dead/default", draw: (dir) => deadInk(dir) },
    gnarled: { key: "tree/gnarled/default", draw: (dir) => gnarledInk(dir) },
    stump: { key: "tree/stump/default", draw: (dir) => stumpInk(dir) },
    shrub: { key: "vegetation/shrub/default", draw: (dir) => shrubInk(dir) },
    hedge: { key: "vegetation/hedge/default", draw: (dir) => hedgeInk(dir) },
    "tall-grass": { key: "vegetation/tall-grass/default", draw: (dir) => tallGrassInk(dir) },
    bramble: { key: "vegetation/bramble/default", draw: (dir) => brambleInk(dir) },
    cactus: { key: "vegetation/cactus/default", draw: (dir) => cactusInk(dir) },
    "giant-mushroom": { key: "tree/giant-mushroom/default", draw: (dir) => giantMushroomInk(dir) },
    enchanted: { key: "tree/enchanted/default", draw: (dir) => enchantedInk(dir) },
    hovel: { key: "house/hovel/default", draw: (dir) => hovelInk(dir) },
    tavern: { key: "house/tavern/default", draw: (dir) => tavernInk(dir) },
    inn: { key: "house/inn/default", draw: (dir) => innInk(dir) },
    smithy: { key: "house/smithy/default", draw: (dir) => smithyInk(dir) },
    wheat: { key: "vegetation/wheat/default", draw: (dir) => wheatInk(dir) },
    "pumpkin-patch": { key: "vegetation/pumpkin-patch/default", draw: (dir) => pumpkinInk(dir) },
    "market-stall": { key: "prop/market-stall/default", draw: (dir) => marketStallInk(dir) },
    scarecrow: { key: "prop/scarecrow/default", draw: (dir) => scarecrowInk(dir) },
    gallows: { key: "prop/gallows/default", draw: (dir) => gallowsInk(dir) },
    barn: { key: "house/barn/default", draw: (dir) => barnInk(dir) },
    stable: { key: "house/stable/default", draw: (dir) => stableInk(dir) },
    silo: { key: "house/silo/default", draw: (dir) => siloInk(dir) },
    watchtower: { key: "house/watchtower/default", draw: (dir) => watchtowerInk(dir) },
    windmill: { key: "house/windmill/default", draw: (dir) => windmillInk(dir) },
    watermill: { key: "house/watermill/default", draw: (dir) => watermillInk(dir) },
    arena: { key: "house/arena/default", draw: (dir) => arenaInk(dir) },
    "dressed-ashlar": { key: "masonry/dressed-ashlar/default", draw: (dir) => dressedAshlarInk(dir) },
    "weathered-ashlar": { key: "masonry/weathered-ashlar/default", draw: (dir) => weatheredAshlarInk(dir) },
    "coursed-rubble": { key: "masonry/coursed-rubble/default", draw: (dir) => coursedRubbleInk(dir) },
    "red-sandstone": { key: "masonry/red-sandstone/default", draw: (dir) => redSandstoneInk(dir) },
    blackstone: { key: "masonry/blackstone/default", draw: (dir) => blackstoneInk(dir) }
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
