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
    jungle: { key: "tree/jungle/default", draw: jungle }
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
