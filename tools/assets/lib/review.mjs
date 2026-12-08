// Renders the one-PNG review sheet that the owner approves assets from (ASSET_GUIDE.md §1).
// Everything is composed as a single SVG and rasterized with resvg, so no browser is needed.

import fs from "node:fs";
import path from "node:path";
import { Resvg } from "@resvg/resvg-js";
import { WWWROOT, OUT_DIR, scan, buildRegistry, parseAssetKey, readPngSize } from "./registry.mjs";

// Must match mapDemo.js. If the app's values change, change them here too.
const APP = {
    shadowAlpha: 0.35,
    parchmentBackground: "#d4bc8c",
    defaultBackground: "#b8d4e8",
    snowGround: "#eef1f4"
};

const SHEET_WIDTH = 1800;
const FONT = "Segoe UI, Arial, sans-serif";

function lookup(registry, key) {
    const k = parseAssetKey(key);
    if (!k) return null;
    const v = registry.types[k.type]?.styles[k.style]?.variants[k.variant]?.versions[k.version];
    return v ? { ...v, key, typeId: k.type } : null;
}

const fileCache = new Map();
function dataUri(url) {
    if (fileCache.has(url)) return fileCache.get(url);
    const filePath = path.join(WWWROOT, ...url.split("/").filter(Boolean));
    const buf = fs.readFileSync(filePath);
    const ext = path.extname(filePath).toLowerCase();
    const mime = ext === ".svg" ? "image/svg+xml" : "image/png";
    const size = ext === ".png" ? readPngSize(filePath) : null;
    const value = { uri: `data:${mime};base64,${buf.toString("base64")}`, size };
    fileCache.set(url, value);
    return value;
}

// The file as the app sees it: an SVG rasterized once at its own canvas size (a PNG for the sheet), so
// enlarging it shows the same softness the app shows. resvg would otherwise redraw nested SVG as vectors.
const rasterCache = new Map();
function rasterUri(url) {
    if (rasterCache.has(url)) return rasterCache.get(url);
    const filePath = path.join(WWWROOT, ...url.split("/").filter(Boolean));
    let uri;
    if (path.extname(filePath).toLowerCase() === ".svg") {
        const png = new Resvg(fs.readFileSync(filePath, "utf8"), { fitTo: { mode: "original" } }).render().asPng();
        uri = `data:image/png;base64,${png.toString("base64")}`;
    } else {
        uri = dataUri(url).uri;
    }
    rasterCache.set(url, uri);
    return uri;
}

const esc = (s) => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

// One image of an asset, anchored at (0,0), drawn at pxPerMeter. raster: draw the app's bitmap of it.
function imageAt(entry, url, pxPerMeter, extraAttrs = "", raster = false) {
    const img = entry.image;
    const s = pxPerMeter / img.unitsPerMeter;
    const w = img.width * s;
    const h = img.height * s;
    const x = -img.anchor[0] * s;
    const y = -img.anchor[1] * s;
    if (raster && !img.crop) {
        return `<image href="${rasterUri(url)}" x="${x}" y="${y}" width="${w}" height="${h}" preserveAspectRatio="none" ${extraAttrs}/>`;
    }
    const file = dataUri(url);
    const rendering = img.pixelArt ? ` image-rendering="optimizeSpeed"` : "";
    if (img.crop) {
        const [cx, cy, cw, ch] = img.crop;
        return `<svg x="${x}" y="${y}" width="${w}" height="${h}" viewBox="${cx} ${cy} ${cw} ${ch}" overflow="hidden" ${extraAttrs}>`
            + `<image href="${file.uri}" width="${file.size.width}" height="${file.size.height}"${rendering}/></svg>`;
    }
    return `<image href="${file.uri}" x="${x}" y="${y}" width="${w}" height="${h}" preserveAspectRatio="none"${rendering} ${extraAttrs}/>`;
}

// The asset as the app would draw it: shadow layer, then the chosen LOD, rotated/mirrored about the anchor.
function placed(entry, x, y, pxPerMeter, { lod = 0, shadow = true, rotate = 0, mirror = false, raster = false } = {}) {
    const lodUrl = entry.lods[Math.min(lod, entry.lods.length - 1)].url;
    const shadowSvg = shadow && entry.shadowUrl ? imageAt(entry, entry.shadowUrl, pxPerMeter, `opacity="${APP.shadowAlpha}"`, raster) : "";
    return `<g transform="translate(${x} ${y}) rotate(${rotate}) scale(${mirror ? -1 : 1} 1)">${shadowSvg}${imageAt(entry, lodUrl, pxPerMeter, "", raster)}</g>`;
}

// LOD thresholds and sheet scaling use the object's size, not its canvas: the on-screen length of its
// largest natural dimension (mapDemo.js picks LODs the same way).
const objectMeters = (entry) => Math.max(entry.size.width, entry.size.height);
const pxPerMeterForObject = (entry, objectPx) => objectPx / objectMeters(entry);
const label = (x, y, text, size = 15, weight = 400, fill = "#22262e") =>
    `<text x="${x}" y="${y}" font-family="${FONT}" font-size="${size}" font-weight="${weight}" fill="${fill}">${esc(text)}</text>`;

// A 1.8 m standing person, drawn in neutral grey, for human scale.
function personAt(x, y, pxPerMeter) {
    const m = pxPerMeter;
    return `<g transform="translate(${x} ${y})" fill="#5b6270">`
        + `<circle cx="0" cy="${-1.62 * m}" r="${0.12 * m}"/>`
        + `<rect x="${-0.2 * m}" y="${-1.48 * m}" width="${0.4 * m}" height="${0.7 * m}" rx="${0.08 * m}"/>`
        + `<rect x="${-0.17 * m}" y="${-0.8 * m}" width="${0.14 * m}" height="${0.8 * m}"/>`
        + `<rect x="${0.03 * m}" y="${-0.8 * m}" width="${0.14 * m}" height="${0.8 * m}"/></g>`;
}

function ruler(x, y, meters, pxPerMeter) {
    let out = `<g stroke="#22262e" stroke-width="1.5"><line x1="${x}" y1="${y}" x2="${x + meters * pxPerMeter}" y2="${y}"/>`;
    for (let i = 0; i <= meters; i += 1) {
        const tall = i % 5 === 0 ? 8 : 4;
        out += `<line x1="${x + i * pxPerMeter}" y1="${y - tall}" x2="${x + i * pxPerMeter}" y2="${y}"/>`;
    }
    return out + `</g>` + label(x, y + 18, `${meters} m`, 12);
}

// CSS filter functions as SVG filter primitives (Filter Effects spec), applied in sRGB like browsers do.
function sepiaMatrix(a) {
    const k = 1 - a;
    return [
        0.393 + 0.607 * k, 0.769 - 0.769 * k, 0.189 - 0.189 * k, 0, 0,
        0.349 - 0.349 * k, 0.686 + 0.314 * k, 0.168 - 0.168 * k, 0, 0,
        0.272 - 0.272 * k, 0.534 - 0.534 * k, 0.131 + 0.869 * k, 0, 0,
        0, 0, 0, 1, 0
    ].map(n => +n.toFixed(4)).join(" ");
}
const linear = (slope, intercept = 0) =>
    ["R", "G", "B"].map(c => `<feFunc${c} type="linear" slope="${slope}" intercept="${intercept}"/>`).join("");
const FILTERS = `
<filter id="parchment" color-interpolation-filters="sRGB" x="0" y="0" width="100%" height="100%">
  <feColorMatrix type="matrix" values="${sepiaMatrix(0.5)}"/>
  <feColorMatrix type="saturate" values="0.7"/>
  <feComponentTransfer>${linear(1.1)}</feComponentTransfer>
  <feComponentTransfer>${linear(1.08, -0.5 * 1.08 + 0.5)}</feComponentTransfer>
</filter>
<filter id="grayscale" color-interpolation-filters="sRGB" x="0" y="0" width="100%" height="100%">
  <feColorMatrix type="saturate" values="0"/>
</filter>`;

// The texture file's pixel size, which the app uses for the tile's aspect ratio (naturalWidth/Height).
function textureSize(url) {
    const file = dataUri(url);
    if (file.size) return file.size;
    const text = Buffer.from(file.uri.split(",")[1], "base64").toString("utf8");
    const svgTag = text.match(/<svg\b[^>]*>/i)?.[0] || "";
    const attr = (name) => parseFloat(svgTag.match(new RegExp(`\\s${name}="([\\d.]+)"`))?.[1]);
    const width = attr("width") || 512;
    const height = attr("height") || width;
    return { width, height };
}

// Like mapDemo.js drawLandPolygon: one tile is tileMeters wide, the height keeps the image's aspect ratio,
// and the pattern is anchored at the map origin (here, the sheet origin).
function patternDef(id, texture, pxPerMeter) {
    const size = textureSize(texture.url);
    const tileW = texture.tileMeters * pxPerMeter;
    const tileH = tileW * size.height / size.width;
    return `<pattern id="${id}" patternUnits="userSpaceOnUse" width="${tileW}" height="${tileH}">`
        + `<image href="${dataUri(texture.url).uri}" width="${tileW}" height="${tileH}" preserveAspectRatio="none"/></pattern>`;
}

function groundTile(id, x, y, w, h, ground, pxPerMeter) {
    if (ground.color) {
        return { defs: "", body: `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${ground.color}"/>` };
    }
    const defs = patternDef(id, ground.texture, pxPerMeter);
    return { defs, body: `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="url(#${id})"/>` };
}

export async function renderReviewSheet(key, { compare = [] } = {}) {
    if (!parseAssetKey(key)) {
        throw new Error("usage: npm run review -- <type>/<style>/<variant>/v<N> [--compare <key> ...]");
    }
    const result = scan();
    if (result.errors.length) {
        result.errors.forEach(e => console.error(`error ${e}`));
        throw new Error("fix validation errors first (npm run check)");
    }
    const registry = buildRegistry(result, { includeDrafts: true });
    const entry = lookup(registry, key);
    if (!entry) throw new Error(`${key} not found`);
    if (entry.texture) return renderTextureSheet(entry, registry, compare);

    const others = compare.map(k => lookup(registry, k) || (() => { throw new Error(`compare asset ${k} not found`); })());
    if (others.length === 0) {
        // Default: up to 3 approved assets of the same type, else whatever stands in for it today.
        const sameType = Object.entries(registry.types[entry.typeId].styles)
            .flatMap(([, st]) => Object.values(st.variants).map(v => v.versions[v.latest]))
            .filter(v => v && v.id !== key);
        const approved = sameType.filter(v => v.status === "approved");
        (approved.length ? approved : sameType).slice(0, 3).forEach(v => others.push({ ...v, key: v.id }));
    }

    const defs = [FILTERS];
    const body = [];
    let y = 0;
    const section = (title, height) => {
        body.push(`<rect x="0" y="${y}" width="${SHEET_WIDTH}" height="${height}" fill="${body.length % 2 ? "#f4f2ee" : "#ffffff"}"/>`);
        body.push(label(24, y + 30, title, 19, 600));
        const top = y + 44;
        y += height;
        return top;
    };

    // Keeps each panel's content inside its panel.
    let clipCount = 0;
    const clipped = (x, y, w, h, content) => {
        const id = `clip${clipCount++}`;
        defs.push(`<clipPath id="${id}"><rect x="${x}" y="${y}" width="${w}" height="${h}"/></clipPath>`);
        return `<g clip-path="url(#${id})">${content}</g>`;
    };

    // Header
    body.push(`<rect x="0" y="0" width="${SHEET_WIDTH}" height="96" fill="#1b1f27"/>`);
    body.push(label(24, 42, `${entry.displayName}  —  ${key}`, 26, 600, "#f4efe4"));
    body.push(label(24, 74, `status: ${entry.status}   ·   footprint ${entry.size.width} × ${entry.size.depth} m, height ${entry.size.height} m   ·   ${entry.lods.length} LOD level(s)   ·   shadow: ${entry.shadowUrl ? "yes" : "none"}`, 15, 400, "#b9b3a6"));
    y = 96;

    // 1. LOD tiers at the on-screen size where each is used, and side by side at one size.
    {
        const top = section("1 · LOD tiers: at the screen size each is used (left) and at the same size (right)", 420);
        const n = entry.lods.length;
        // With four levels the first is the close-up level; it is named "close" and the rest LOD0..LOD2.
        const lodName = (i) => (n === 4 ? (i === 0 ? "Close" : `LOD${i - 1}`) : `LOD${i}`);
        const cellL = Math.min(260, 840 / n), cellR = Math.min(280, 880 / n);
        let x = 40;
        entry.lods.forEach((lod, i) => {
            const upper = i === 0 ? Infinity : entry.lods[i - 1].minScreenPx;
            let shown = i === 0 ? Math.max(lod.minScreenPx * 2, 200) : Math.max(8, Math.round((lod.minScreenPx + upper) / 2));
            shown = Math.min(shown, 300); // the close-up level has its own panel below
            body.push(clipped(x, top, cellL - 10, 330, placed(entry, x + (cellL - 10) / 2, top + 300, pxPerMeterForObject(entry, shown), { lod: i })));
            body.push(label(x, top + 352, `${lodName(i)}: ${shown}px (used ≥ ${lod.minScreenPx}px)`, 13));
            x += cellL;
        });
        x = 900;
        entry.lods.forEach((lod, i) => {
            body.push(clipped(x, top, cellR - 10, 330, placed(entry, x + (cellR - 10) / 2, top + 300, pxPerMeterForObject(entry, 200), { lod: i, shadow: false })));
            body.push(label(x + 40, top + 352, `${lodName(i)}, object at 200px`, 13));
            x += cellR;
        });
    }

    // 1b. Close-up: what the user sees at the closest zoom (64 px per meter) on a 2x screen, from the app's
    // bitmaps (each level rasterized at its own canvas size, then enlarged), so softness shows as it will.
    {
        const pxPerMeter = 128;
        const top = section("1b · Close-up: the closest zoom (64 px/m) on a 2× screen, from the app's bitmaps: most detailed level (left), next level (right)", 760);
        const levels = entry.lods.length > 1 ? [0, 1] : [0];
        const cw = (SHEET_WIDTH - 48 - 12 * (levels.length - 1)) / levels.length, ch = 680;
        const focusY = -0.6 * entry.size.height; // look at the upper part, where the detail is
        levels.forEach((lod, i) => {
            const x = 24 + i * (cw + 12);
            const ground = groundTile(`g-close${i}`, x, top, cw, ch, { color: "#e9e2cf" }, pxPerMeter);
            body.push(clipped(x, top, cw, ch, ground.body
                + placed(entry, x + cw / 2, top + ch / 2 - focusY * pxPerMeter, pxPerMeter, { lod, raster: true })));
            const lod0 = entry.lods[lod];
            body.push(label(x, top + ch + 22, `${entry.lods.length === 4 ? (lod === 0 ? "Close" : "LOD0") : `LOD${lod}`} (used ≥ ${lod0.minScreenPx}px)`, 13));
        });
    }

    // 2. Natural size against other assets and a person, all at one meters-to-pixels scale.
    {
        const largest = Math.max(...[entry, ...others].map(objectMeters), 2);
        const pxPerMeter = Math.min(260 / largest, 60);
        const top = section(`2 · Natural size: everything at ${pxPerMeter.toFixed(1)} px per meter`, 400);
        const base = top + 320;
        let x = 80;
        body.push(personAt(x, base, pxPerMeter));
        body.push(label(x - 20, base + 26, "1.8 m person", 12));
        x += 80;
        [entry, ...others].forEach(e => {
            const halfWidth = Math.max(e.size.width * 0.6, 1) * pxPerMeter;
            x += halfWidth + 30;
            body.push(placed(e, x, base, pxPerMeter));
            body.push(label(x - halfWidth, base + 26, `${e.displayName} (${e.status}${e === entry ? ", this asset" : ""})`, 12));
            x += halfWidth + 30;
        });
        body.push(ruler(SHEET_WIDTH - 60 - 10 * pxPerMeter, base + 48, 10, pxPerMeter));
    }

    // 3. On every ground the app has, plus snow and the plain map background.
    {
        const grounds = [
            ...Object.entries(registry.types.land?.styles || {}).map(([id, st]) => {
                const v = st.variants.default.versions[st.variants.default.latest];
                return { name: `${st.displayName} (land)`, texture: v.texture };
            }),
            { name: "Snow", color: APP.snowGround },
            { name: "Map background", color: APP.defaultBackground }
        ];
        const top = section("3 · Grounds: the app's land textures, snow, and the plain map background", 340);
        const w = (SHEET_WIDTH - 48) / grounds.length - 12;
        const pxPerMeter = pxPerMeterForObject(entry, 150);
        grounds.forEach((g, i) => {
            const x = 24 + i * (w + 12);
            const tile = groundTile(`ground${i}`, x, top, w, 250, g, pxPerMeter);
            defs.push(tile.defs);
            body.push(clipped(x, top, w, 250, tile.body + placed(entry, x + w / 2, top + 215, pxPerMeter)));
            body.push(label(x, top + 272, g.name, 13));
        });
    }

    // 4. Shadow on/off, and 5. rotation + mirroring (about the anchor, as the app does).
    {
        const ground = { color: "#c9c2a8" };
        const shPx = pxPerMeterForObject(entry, 150);
        const top = section("4 · Shadow on / off   |   5 · Rotated (0°, 90°, 180°, 270°) and mirrored, about the anchor", 420);
        body.push(groundTile("g-sh", 24, top, 440, 340, ground, shPx).body);
        body.push(clipped(24, top, 220, 340, placed(entry, 134, top + 290, shPx, { shadow: true })));
        body.push(clipped(244, top, 220, 340, placed(entry, 354, top + 290, shPx, { shadow: false })));
        body.push(label(104, top + 332, "shadow on", 13));
        body.push(label(324, top + 332, "shadow off", 13));

        const variants = [[0, false], [90, false], [180, false], [270, false], [0, true], [90, true]];
        const areaWidth = SHEET_WIDTH - 514;
        const reach = objectMeters(entry) * 1.15;
        const radiusPx = Math.min(140, (areaWidth / variants.length - 16) / 2);
        const rotPx = radiusPx / reach;
        body.push(groundTile("g-rot", 490, top, areaWidth, 340, ground, rotPx).body);
        variants.forEach(([r, m], i) => {
            const cx = 490 + (i + 0.5) * (areaWidth / variants.length);
            body.push(`<circle cx="${cx}" cy="${top + 160}" r="2.5" fill="#c0392b"/>`);
            const cw = areaWidth / variants.length;
            body.push(clipped(cx - cw / 2, top, cw, 310, placed(entry, cx, top + 160, rotPx, { rotate: r, mirror: m })));
            body.push(label(cx - 40, top + 332, `${r}°${m ? " mirrored" : ""}`, 13));
        });
    }

    // 6. Parchment mode (the app's exact filter and background) and a pure grayscale value check.
    {
        const top = section("6 · Parchment mode (exact app filter + background) and grayscale value check", 360);
        const pxPerMeter = pxPerMeterForObject(entry, 150);
        const plains = registry.types.land?.styles?.plains;
        const plainsTex = plains ? plains.variants.default.versions[plains.variants.default.latest].texture : null;
        const panels = [
            { name: "Parchment", ground: { color: APP.parchmentBackground }, filter: "parchment" },
            { name: "Parchment on plains", ground: plainsTex ? { texture: plainsTex } : { color: "#8fae6a" }, filter: "parchment" },
            { name: "Grayscale (values only)", ground: { color: "#9a9a9a" }, filter: "grayscale" },
            { name: "Full color (reference)", ground: { color: APP.parchmentBackground }, filter: null }
        ];
        const w = (SHEET_WIDTH - 48) / panels.length - 12;
        panels.forEach((p, i) => {
            const x = 24 + i * (w + 12);
            const tile = groundTile(`pg${i}`, x, top, w, 270, p.ground, pxPerMeter);
            defs.push(tile.defs);
            const content = clipped(x, top, w, 270, tile.body + placed(entry, x + w / 2, top + 235, pxPerMeter));
            body.push(p.filter ? `<g filter="url(#${p.filter})">${content}</g>` : content);
            body.push(label(x, top + 292, p.name, 13));
        });
    }

    return writeSheet(key, defs, body, y);
}

// Shared sheet scaffolding: alternating section bands and per-panel clipping.
function sheetBuilder() {
    const defs = [FILTERS];
    const body = [];
    const state = { y: 0 };
    let clipCount = 0;
    return {
        defs, body, state,
        section(title, height) {
            body.push(`<rect x="0" y="${state.y}" width="${SHEET_WIDTH}" height="${height}" fill="${body.length % 2 ? "#f4f2ee" : "#ffffff"}"/>`);
            body.push(label(24, state.y + 30, title, 19, 600));
            const top = state.y + 44;
            state.y += height;
            return top;
        },
        clipped(x, y, w, h, content) {
            const id = `clip${clipCount++}`;
            defs.push(`<clipPath id="${id}"><rect x="${x}" y="${y}" width="${w}" height="${h}"/></clipPath>`);
            return `<g clip-path="url(#${id})">${content}</g>`;
        }
    };
}

// Review sheet for a ground texture (kind "texture"): seams, every zoom range, neighbours, objects on it,
// and the parchment/grayscale checks.
function renderTextureSheet(entry, registry, compare) {
    const key = entry.key;
    const { defs, body, state, section, clipped } = sheetBuilder();
    const tex = entry.texture;
    const size = textureSize(tex.url);
    const tileAspect = size.height / size.width;

    const latestOf = (styles) => Object.values(styles || {})
        .flatMap(st => Object.values(st.variants).map(v => v.versions[v.latest]))
        .filter(Boolean);

    // Other land textures to compare against: --compare keys, else approved ones, else whatever exists.
    let neighbours = compare.map(k => lookup(registry, k) || (() => { throw new Error(`compare asset ${k} not found`); })());
    if (neighbours.some(n => !n.texture)) throw new Error("--compare for a texture must name other textures");
    if (neighbours.length === 0) {
        const all = latestOf(registry.types[entry.typeId].styles).filter(v => v.id !== key && v.texture);
        const approved = all.filter(v => v.status === "approved");
        neighbours = (approved.length ? approved : all).slice(0, 3);
    }

    // Objects to stand on it: the latest tree, house and character, plus any generic object type.
    const objects = Object.entries(registry.types)
        .filter(([, t]) => t.kind === "object")
        .map(([, t]) => latestOf(t.styles)[0])
        .filter(Boolean)
        .slice(0, 5);

    // Header
    body.push(`<rect x="0" y="0" width="${SHEET_WIDTH}" height="96" fill="#1b1f27"/>`);
    body.push(label(24, 42, `${entry.displayName}  —  ${key}`, 26, 600, "#f4efe4"));
    body.push(label(24, 74, `status: ${entry.status}   ·   ground texture   ·   one tile = ${tex.tileMeters} m × ${+(tex.tileMeters * tileAspect).toFixed(2)} m   ·   file ${size.width} × ${size.height}`, 15, 400, "#b9b3a6"));
    state.y = 96;

    // 1. Seams: a 3 × 3 block of tiles, with and without tile edges marked.
    {
        const top = section("1 · Seams: 3 × 3 tiles with tile edges marked (left) and unmarked (right). No visible edge or repeated blotch.", 720);
        const tileW = 210;
        const pxPerMeter = tileW / tex.tileMeters;
        const tileH = tileW * tileAspect;
        const blockW = tileW * 3;
        const blockH = Math.min(tileH * 3, 630);
        [[60, true], [60 + blockW + 120, false]].forEach(([x, marked], i) => {
            // Shift the pattern so a tile corner sits exactly at the block corner.
            const id = `seam${i}`;
            defs.push(patternDef(id, tex, pxPerMeter).replace(`patternUnits="userSpaceOnUse"`, `patternUnits="userSpaceOnUse" x="${x}" y="${top}"`));
            let content = `<rect x="${x}" y="${top}" width="${blockW}" height="${blockH}" fill="url(#${id})"/>`;
            if (marked) {
                for (let k = 1; k < 3; k += 1) {
                    content += `<line x1="${x + k * tileW}" y1="${top}" x2="${x + k * tileW}" y2="${top + blockH}" stroke="#e0245e" stroke-width="1" stroke-dasharray="6 5"/>`;
                    if (k * tileH < blockH) content += `<line x1="${x}" y1="${top + k * tileH}" x2="${x + blockW}" y2="${top + k * tileH}" stroke="#e0245e" stroke-width="1" stroke-dasharray="6 5"/>`;
                }
            }
            body.push(clipped(x, top, blockW, blockH, content));
            body.push(label(x, top + blockH + 22, marked ? "tile edges marked" : "unmarked", 13));
        });
    }

    // 2. The zoom range: the closest zoom down to far out, where repetition and moiré show.
    {
        const zooms = [64, 8, 1, 0.1];
        const top = section("2 · Zoom range: as the app draws it at 64, 8, 1 and 0.1 px per meter", 380);
        const w = (SHEET_WIDTH - 48) / zooms.length - 12;
        zooms.forEach((z, i) => {
            const x = 24 + i * (w + 12);
            const tile = groundTile(`zoom${i}`, x, top, w, 290, { texture: tex }, z);
            defs.push(tile.defs);
            body.push(clipped(x, top, w, 290, tile.body));
            const across = w / z;
            body.push(label(x, top + 312, `${z} px/m   ·   view ${across >= 1000 ? (across / 1000).toFixed(1) + " km" : Math.round(across) + " m"} across   ·   tile ${+(tex.tileMeters * z).toFixed(1)} px`, 13));
        });
    }

    // 3. Next to the other land textures and the open map background, as land polygons.
    {
        const top = section("3 · Neighbours: this texture (centre) bordering the other land textures, on the map background", 420);
        const pxPerMeter = 2;
        const panelX = 24, panelW = SHEET_WIDTH - 48, panelH = 330;
        let content = `<rect x="${panelX}" y="${top}" width="${panelW}" height="${panelH}" fill="${APP.defaultBackground}"/>`;
        const blob = (cx, cy, rx, ry, seed) => {
            const pts = [];
            for (let a = 0; a < 24; a += 1) {
                const t = (a / 24) * Math.PI * 2;
                const wobble = 1 + 0.12 * Math.sin(t * 3 + seed) + 0.06 * Math.sin(t * 7 + seed * 2);
                pts.push(`${(cx + Math.cos(t) * rx * wobble).toFixed(1)},${(cy + Math.sin(t) * ry * wobble).toFixed(1)}`);
            }
            return pts.join(" ");
        };
        // Up to two neighbours, left and right, each overlapped by this texture in the middle.
        const slots = neighbours.slice(0, 2);
        const cy = top + panelH / 2;
        slots.forEach((n, i) => {
            const id = `nb${i}`;
            defs.push(patternDef(id, n.texture, pxPerMeter));
            const cx = panelX + panelW * (i === 0 ? 0.2 : 0.8);
            content +=`<polygon points="${blob(cx, cy, 300, 140, i + 1)}" fill="url(#${id})" stroke="#4b5563" stroke-width="1"/>`;
            content += label(cx - 60, cy + 4, n.displayName, 13, 600, "#111827");
        });
        defs.push(patternDef("nbself", tex, pxPerMeter));
        content += `<polygon points="${blob(panelX + panelW / 2, cy, 330, 130, 0.5)}" fill="url(#nbself)" stroke="#4b5563" stroke-width="1"/>`;
        content += label(panelX + panelW / 2 - 60, cy + 4, `${entry.displayName} (this)`, 13, 600, "#111827");
        body.push(clipped(panelX, top, panelW, panelH, content));
        body.push(label(panelX, top + panelH + 22, `2 px per meter (${Math.round(panelW / pxPerMeter)} m across). Neighbours: ${slots.map(n => `${n.displayName} (${n.status})`).join(", ") || "none"}`, 13));
    }

    // 4. Objects standing on it at their natural size: the ground must not overpower them.
    {
        const top = section("4 · Objects on it at natural size: the ground should stay calmer than what stands on it", 400);
        const panelX = 24, panelW = SHEET_WIDTH - 48, panelH = 310;
        const largest = Math.max(...objects.map(objectMeters), 2);
        const pxPerMeter = Math.min(220 / largest, 40);
        const tile = groundTile("objground", panelX, top, panelW, panelH, { texture: tex }, pxPerMeter);
        defs.push(tile.defs);
        let content = tile.body;
        const base = top + panelH - 50;
        let x = panelX + 80;
        content += personAt(x, base, pxPerMeter);
        x += 60;
        objects.forEach(o => {
            const half = Math.max(o.size.width * 0.6, 1) * pxPerMeter;
            x += half + 30;
            content += placed(o, x, base, pxPerMeter);
            x += half + 30;
        });
        body.push(clipped(panelX, top, panelW, panelH, content));
        body.push(label(panelX, top + panelH + 22, `${pxPerMeter.toFixed(1)} px per meter: 1.8 m person, ${objects.map(o => `${o.displayName} (${o.status})`).join(", ")}`, 13));
    }

    // 5. Parchment mode and the grayscale value check.
    {
        const top = section("5 · Parchment mode (exact app filter) and grayscale value check, with a neighbour for contrast", 360);
        const pxPerMeter = 8;
        const other = neighbours[0];
        const panels = [
            { name: "Full color (reference)", filter: null },
            { name: "Parchment", filter: "parchment" },
            { name: "Grayscale (values only)", filter: "grayscale" }
        ];
        const w = (SHEET_WIDTH - 48) / panels.length - 12;
        panels.forEach((p, i) => {
            const x = 24 + i * (w + 12);
            const self = groundTile(`pp${i}`, x, top, w, 270, { texture: tex }, pxPerMeter);
            defs.push(self.defs);
            let content = self.body;
            if (other) {
                const half = groundTile(`ppo${i}`, x + w * 0.62, top, w * 0.38, 270, { texture: other.texture }, pxPerMeter);
                defs.push(half.defs);
                content += half.body + `<line x1="${x + w * 0.62}" y1="${top}" x2="${x + w * 0.62}" y2="${top + 270}" stroke="#4b5563" stroke-width="1"/>`;
            }
            content = clipped(x, top, w, 270, content);
            body.push(p.filter ? `<g filter="url(#${p.filter})">${content}</g>` : content);
            body.push(label(x, top + 292, `${p.name}${other ? `   ·   right: ${other.displayName}` : ""}`, 13));
        });
    }

    return writeSheet(key, defs, body, state.y);
}

function writeSheet(key, defs, body, height) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${SHEET_WIDTH}" height="${height}" viewBox="0 0 ${SHEET_WIDTH} ${height}">`
        + `<defs>${defs.join("")}</defs>${body.join("")}</svg>`;

    fs.mkdirSync(OUT_DIR, { recursive: true });
    const base = key.replace(/\//g, "_");
    const png = new Resvg(svg, { font: { loadSystemFonts: true, defaultFontFamily: "Arial" }, background: "#ffffff" }).render().asPng();
    const outPath = path.join(OUT_DIR, `${base}_review.png`);
    fs.writeFileSync(outPath, png);
    console.log(`review sheet: ${outPath}`);
    return outPath;
}
