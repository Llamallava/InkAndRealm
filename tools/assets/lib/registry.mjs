// Scans, validates and builds the map asset registry.
//
// Source of truth: one folder per asset version under
//   InkAndRealm.Client/wwwroot/assets/map/<type>/<style>/<variant>/v<N>/asset.json
// plus one type.json per asset type. `build` turns all of it into a single
//   InkAndRealm.Client/wwwroot/assets/registry.json
// that the app loads at runtime. Approved versions are frozen: their file hashes live in
// tools/assets/approved.lock.json and `check` fails if any approved file changes.

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(here, "..", "..", "..");
export const WWWROOT = path.join(REPO_ROOT, "InkAndRealm.Client", "wwwroot");
export const MAP_ASSET_ROOT = path.join(WWWROOT, "assets", "map");
export const REGISTRY_PATH = path.join(WWWROOT, "assets", "registry.json");
export const LOCK_PATH = path.join(REPO_ROOT, "tools", "assets", "approved.lock.json");
export const OUT_DIR = path.join(REPO_ROOT, "tools", "assets", "out");

export const ID_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const VERSION_RE = /^v(0|[1-9]\d*)$/;
const STATUSES = ["placeholder", "draft", "approved"];
const KINDS = ["object", "texture"];
const TOOLS = ["point", "brush", "polygon"];
const LEGACY_FEATURES = ["Tree", "House", "Character", "Land", "Water"];
const MAX_SVG_BYTES = 256 * 1024;

const TYPE_KEYS = ["displayName", "description", "kind", "tools", "legacyFeature", "fixedSize", "styleOrder"];
const OBJECT_KEYS = ["schema", "kind", "status", "displayName", "description", "size", "image", "lods", "shadow", "generator", "source"];
const TEXTURE_KEYS = ["schema", "kind", "status", "displayName", "description", "texture", "source"];

export function assetKey(type, style, variant, version) {
    return `${type}/${style}/${variant}/v${version}`;
}

export function parseAssetKey(key) {
    const parts = String(key || "").replace(/\\/g, "/").replace(/^\/+|\/+$/g, "").split("/");
    if (parts.length !== 4 || !VERSION_RE.test(parts[3])) {
        return null;
    }
    const [type, style, variant] = parts;
    if (![type, style, variant].every(p => ID_RE.test(p))) {
        return null;
    }
    return { type, style, variant, version: Number(parts[3].slice(1)) };
}

export function assetDir(type, style, variant, version) {
    return path.join(MAP_ASSET_ROOT, type, style, variant, `v${version}`);
}

export function sha256(filePath) {
    return crypto.createHash("sha256").update(fs.readFileSync(filePath)).digest("hex");
}

export function readJson(filePath) {
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

export function writeJson(filePath, value) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, stableStringify(value) + "\n", "utf8");
}

// JSON with object keys in a fixed order so generated files diff cleanly.
export function stableStringify(value) {
    const sortKeys = (v) => {
        if (Array.isArray(v)) return v.map(sortKeys);
        if (v && typeof v === "object") {
            return Object.keys(v).sort().reduce((acc, k) => { acc[k] = sortKeys(v[k]); return acc; }, {});
        }
        return v;
    };
    return JSON.stringify(sortKeys(value), null, 2);
}

export function readLock() {
    return fs.existsSync(LOCK_PATH) ? readJson(LOCK_PATH) : {};
}

const listDirs = (dir) => fs.existsSync(dir)
    ? fs.readdirSync(dir, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name).sort()
    : [];

const rel = (p) => path.relative(REPO_ROOT, p).replace(/\\/g, "/");
const isPositive = (n) => typeof n === "number" && Number.isFinite(n) && n > 0;
const isNonNegative = (n) => typeof n === "number" && Number.isFinite(n) && n >= 0;

function checkKeys(obj, allowed, where, errors) {
    Object.keys(obj).forEach(k => {
        if (!allowed.includes(k)) errors.push(`${where}: unknown key "${k}" (allowed: ${allowed.join(", ")})`);
    });
}

// ── File inspection ──────────────────────────────────────────────────────────

export function readPngSize(filePath) {
    const buf = fs.readFileSync(filePath);
    if (buf.length < 24 || buf.toString("ascii", 1, 4) !== "PNG") return null;
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

export function inspectSvg(filePath) {
    const text = fs.readFileSync(filePath, "utf8");
    const problems = [];
    const root = /<svg\b([^>]*)>/i.exec(text);
    if (!root) {
        return { problems: ["no <svg> root element"] };
    }
    const attr = (name) => {
        const m = new RegExp(`\\s${name}\\s*=\\s*["']([^"']*)["']`, "i").exec(root[1]);
        return m ? m[1].trim() : null;
    };
    const width = Number((attr("width") || "").replace(/px$/, ""));
    const height = Number((attr("height") || "").replace(/px$/, ""));
    const viewBox = (attr("viewBox") || "").split(/[\s,]+/).map(Number);
    if (!isPositive(width) || !isPositive(height)) {
        problems.push("root <svg> needs numeric width and height attributes (unitless, equal to the viewBox size); the canvas rasterizes SVG at this size");
    }
    if (viewBox.length !== 4 || viewBox.some(n => !Number.isFinite(n))) {
        problems.push("root <svg> needs a viewBox");
    } else if (viewBox[0] !== 0 || viewBox[1] !== 0 || viewBox[2] !== width || viewBox[3] !== height) {
        problems.push(`viewBox must be "0 0 ${width} ${height}" (origin 0,0 and the same size as width/height)`);
    }

    const forbidden = [
        [/<script\b/i, "<script>"],
        [/<foreignObject\b/i, "<foreignObject>"],
        [/<image\b/i, "<image> (no embedded or linked images)"],
        [/<filter\b/i, "<filter> (filters and blur are too expensive on Canvas)"],
        [/\sfilter\s*=/i, "filter= attribute"],
        [/<text\b/i, "<text> (text breaks when mirrored; labels are a separate app feature)"],
        [/<style\b/i, "<style> (use presentation attributes such as fill= and stroke=)"],
        [/\son[a-z]+\s*=/i, "event handler attributes"],
        [/(?:\s|:)href\s*=\s*["'](?!#)/i, "external href (only same-file #id references are allowed)"],
        [/url\(\s*["']?(?!#)/i, "external url() (only url(#id) is allowed)"]
    ];
    forbidden.forEach(([re, label]) => { if (re.test(text)) problems.push(`contains ${label}`); });

    const bytes = Buffer.byteLength(text);
    return { width, height, bytes, problems };
}

// ── Scan + validate ──────────────────────────────────────────────────────────

function resolveFile(ref, dir, isPlaceholder, where, errors) {
    if (typeof ref !== "string" || ref.length === 0) {
        errors.push(`${where}: file reference must be a non-empty string`);
        return null;
    }
    if (ref.startsWith("/")) {
        if (!isPlaceholder || !ref.startsWith("/assets/vendor/")) {
            errors.push(`${where}: "${ref}" — only placeholder assets may point outside their own folder (to /assets/vendor/...)`);
            return null;
        }
        const filePath = path.join(WWWROOT, ...ref.split("/").filter(Boolean));
        if (!fs.existsSync(filePath)) {
            errors.push(`${where}: "${ref}" does not exist`);
            return null;
        }
        return { filePath, url: ref };
    }
    if (ref.includes("/") || ref.includes("\\") || ref.startsWith(".")) {
        errors.push(`${where}: "${ref}" must be a plain file name in the asset's own folder`);
        return null;
    }
    const filePath = path.join(dir, ref);
    if (!fs.existsSync(filePath)) {
        errors.push(`${where}: "${ref}" does not exist in ${rel(dir)}`);
        return null;
    }
    const url = "/" + path.relative(WWWROOT, filePath).replace(/\\/g, "/");
    return { filePath, url };
}

function checkImageFile(resolved, expect, isPlaceholder, where, errors, warnings) {
    if (!resolved) return;
    const ext = path.extname(resolved.filePath).toLowerCase();
    if (ext === ".svg") {
        const info = inspectSvg(resolved.filePath);
        info.problems.forEach(p => errors.push(`${where}: ${p}`));
        if (expect && info.width && (info.width !== expect.width || info.height !== expect.height)) {
            errors.push(`${where}: SVG is ${info.width}x${info.height} but must be ${expect.width}x${expect.height} (every LOD and the shadow share the image canvas, times the LOD's scale)`);
        }
        if (info.bytes > MAX_SVG_BYTES) {
            warnings.push(`${where}: ${Math.round(info.bytes / 1024)} KB — keep SVGs lean (target well under ${MAX_SVG_BYTES / 1024} KB)`);
        }
        return info;
    }
    if (ext === ".png" && isPlaceholder) {
        return readPngSize(resolved.filePath);
    }
    errors.push(`${where}: ${isPlaceholder ? "placeholder files must be .png or .svg" : "asset files must be .svg"}`);
    return null;
}

function validateObjectAsset(json, dir, where, errors, warnings, files) {
    const isPlaceholder = json.status === "placeholder";
    checkKeys(json, OBJECT_KEYS, where, errors);

    const size = json.size;
    if (!size || !isPositive(size.width) || !isPositive(size.depth) || !isPositive(size.height)) {
        errors.push(`${where}: size needs positive width, depth and height in meters (footprint width x depth, and height)`);
    }

    const img = json.image;
    if (!img || !isPositive(img.width) || !isPositive(img.height) || !isPositive(img.unitsPerMeter)) {
        errors.push(`${where}: image needs positive width, height (canvas size in image units) and unitsPerMeter`);
    } else {
        if (!Array.isArray(img.anchor) || img.anchor.length !== 2 || !img.anchor.every(isNonNegative)
            || img.anchor[0] > img.width || img.anchor[1] > img.height) {
            errors.push(`${where}: image.anchor must be [x, y] inside the image: the bottom-center of the footprint, where the object meets the ground`);
        }
        if (img.crop !== undefined && (!Array.isArray(img.crop) || img.crop.length !== 4 || !img.crop.every(isNonNegative))) {
            errors.push(`${where}: image.crop must be [x, y, width, height] (sprite sheets only)`);
        }
        if (img.crop !== undefined && !isPlaceholder) {
            errors.push(`${where}: image.crop is only for third-party sprite sheets; give each asset its own SVG`);
        }
        Object.keys(img).forEach(k => {
            if (!["width", "height", "unitsPerMeter", "anchor", "crop", "pixelArt"].includes(k)) {
                errors.push(`${where}: unknown image key "${k}"`);
            }
        });
    }

    if (!Array.isArray(json.lods) || json.lods.length === 0 || json.lods.length > 4) {
        errors.push(`${where}: lods must list 1 to 4 levels, most detailed first (an optional close-up level, then LOD0, LOD1, LOD2)`);
    } else {
        let previous = Infinity;
        json.lods.forEach((lod, i) => {
            const lw = `${where} lods[${i}]`;
            if (!lod || typeof lod !== "object") { errors.push(`${lw}: must be an object`); return; }
            Object.keys(lod).forEach(k => {
                if (!["file", "minScreenPx", "scale"].includes(k)) errors.push(`${lw}: unknown key "${k}"`);
            });
            if (!isNonNegative(lod.minScreenPx) || lod.minScreenPx >= previous) {
                errors.push(`${lw}: minScreenPx must be >= 0 and smaller than the previous level's`);
            }
            previous = lod.minScreenPx;
            // scale: this level's SVG is rasterized at scale x the image canvas (same frame, more pixels), so a
            // close-up level stays sharp at the closest zoom without making the far levels any bigger.
            const scale = lod.scale === undefined ? 1 : lod.scale;
            let expect = img && isPositive(img.width) ? { width: img.width, height: img.height } : null;
            if (!(typeof scale === "number" && scale > 0 && scale <= 4)) {
                errors.push(`${lw}: scale must be a number above 0 and at most 4`);
            } else if (expect && scale !== 1) {
                const sw = img.width * scale, sh = img.height * scale;
                if (!Number.isInteger(sw) || !Number.isInteger(sh)) {
                    errors.push(`${lw}: scale ${scale} must make a whole-pixel canvas (image ${img.width}x${img.height} gives ${sw}x${sh})`);
                }
                expect = { width: Math.round(sw), height: Math.round(sh) };
            }
            const resolved = resolveFile(lod.file, dir, isPlaceholder, lw, errors);
            const info = checkImageFile(resolved, img && img.crop ? null : expect, isPlaceholder, lw, errors, warnings);
            if (resolved) files.push({ role: `lod${i}`, ...resolved, minScreenPx: lod.minScreenPx });
            if (info && isPlaceholder && img && !img.crop && (info.width !== img.width || info.height !== img.height)) {
                errors.push(`${lw}: file is ${info.width}x${info.height} but image says ${img.width}x${img.height}`);
            }
        });
        if (json.lods.length && json.lods[json.lods.length - 1].minScreenPx !== 0) {
            errors.push(`${where}: the last LOD must have minScreenPx 0 so something is always drawn`);
        }
        if (!isPlaceholder && json.lods.length < 3) {
            warnings.push(`${where}: only ${json.lods.length} LOD level(s); the guide asks for LOD0, LOD1 and LOD2`);
        }
    }

    if (json.shadow !== null && json.shadow !== undefined) {
        const resolved = resolveFile(json.shadow, dir, isPlaceholder, `${where} shadow`, errors);
        checkImageFile(resolved, img && isPositive(img.width) ? { width: img.width, height: img.height } : null, isPlaceholder, `${where} shadow`, errors, warnings);
        if (resolved) files.push({ role: "shadow", ...resolved });
    } else if (!isPlaceholder) {
        warnings.push(`${where}: no shadow layer`);
    }

    if (json.generator !== null && json.generator !== undefined) {
        const g = json.generator;
        if (!g || typeof g.id !== "string" || !ID_RE.test(g.id) || !Number.isInteger(g.version) || g.version < 1) {
            errors.push(`${where}: generator must be { "id": "kebab-id", "version": 1 } or null`);
        }
    }
}

function validateTextureAsset(json, dir, where, errors, warnings, files) {
    const isPlaceholder = json.status === "placeholder";
    checkKeys(json, TEXTURE_KEYS, where, errors);
    const tex = json.texture;
    if (!tex || !isPositive(tex.tileMeters)) {
        errors.push(`${where}: texture needs file and tileMeters (how many meters one tile covers on the map)`);
        return;
    }
    const resolved = resolveFile(tex.file, dir, isPlaceholder, `${where} texture`, errors);
    checkImageFile(resolved, null, isPlaceholder, `${where} texture`, errors, warnings);
    if (resolved) files.push({ role: "texture", ...resolved });
}

// Reads every type.json and asset.json. Never throws for content problems: they land in errors.
export function scan() {
    const errors = [];
    const warnings = [];
    const types = {};
    const entries = [];

    for (const type of listDirs(MAP_ASSET_ROOT)) {
        const typeDir = path.join(MAP_ASSET_ROOT, type);
        if (!ID_RE.test(type)) { errors.push(`${rel(typeDir)}: folder name must be lowercase kebab-case`); continue; }
        const typeJsonPath = path.join(typeDir, "type.json");
        if (!fs.existsSync(typeJsonPath)) { errors.push(`${rel(typeDir)}: missing type.json`); continue; }

        let typeJson;
        try { typeJson = readJson(typeJsonPath); } catch (e) { errors.push(`${rel(typeJsonPath)}: invalid JSON (${e.message})`); continue; }
        const tw = rel(typeJsonPath);
        checkKeys(typeJson, TYPE_KEYS, tw, errors);
        if (typeof typeJson.displayName !== "string" || !typeJson.displayName.trim()) errors.push(`${tw}: displayName is required`);
        if (!KINDS.includes(typeJson.kind)) errors.push(`${tw}: kind must be one of ${KINDS.join(", ")}`);
        if (typeJson.kind === "object") {
            if (!Array.isArray(typeJson.tools) || typeJson.tools.length === 0 || typeJson.tools.some(t => !TOOLS.includes(t))) {
                errors.push(`${tw}: tools must list one or more of ${TOOLS.join(", ")}`);
            }
        }
        if (typeJson.legacyFeature !== undefined && !LEGACY_FEATURES.includes(typeJson.legacyFeature)) {
            errors.push(`${tw}: legacyFeature must be one of ${LEGACY_FEATURES.join(", ")} (only for the built-in feature types)`);
        }
        if (typeJson.styleOrder !== undefined && (!Array.isArray(typeJson.styleOrder) || typeJson.styleOrder.some(s => !ID_RE.test(s)))) {
            errors.push(`${tw}: styleOrder must be a list of style ids`);
        }
        types[type] = typeJson;

        for (const style of listDirs(typeDir)) {
            const styleDir = path.join(typeDir, style);
            if (!ID_RE.test(style)) { errors.push(`${rel(styleDir)}: folder name must be lowercase kebab-case`); continue; }
            for (const variant of listDirs(styleDir)) {
                const variantDir = path.join(styleDir, variant);
                if (!ID_RE.test(variant)) { errors.push(`${rel(variantDir)}: folder name must be lowercase kebab-case`); continue; }
                for (const vName of listDirs(variantDir)) {
                    const dir = path.join(variantDir, vName);
                    if (!VERSION_RE.test(vName)) { errors.push(`${rel(dir)}: version folders are v0 (placeholder), v1, v2, ...`); continue; }
                    const version = Number(vName.slice(1));
                    const assetJsonPath = path.join(dir, "asset.json");
                    const where = rel(assetJsonPath);
                    if (!fs.existsSync(assetJsonPath)) { errors.push(`${rel(dir)}: missing asset.json`); continue; }

                    let json;
                    try { json = readJson(assetJsonPath); } catch (e) { errors.push(`${where}: invalid JSON (${e.message})`); continue; }
                    if (json.schema !== 1) errors.push(`${where}: schema must be 1`);
                    if (!STATUSES.includes(json.status)) errors.push(`${where}: status must be one of ${STATUSES.join(", ")}`);
                    if (json.kind !== typeJson.kind) errors.push(`${where}: kind "${json.kind}" must match type.json kind "${typeJson.kind}"`);
                    if (version === 0 && json.status !== "placeholder") errors.push(`${where}: v0 is reserved for placeholders`);
                    if (version > 0 && json.status === "placeholder") errors.push(`${where}: placeholders live in v0; real art starts at v1`);
                    if (typeof json.displayName !== "string" || !json.displayName.trim()) errors.push(`${where}: displayName is required`);
                    if (json.status === "placeholder" && (!json.source || typeof json.source.license !== "string")) {
                        errors.push(`${where}: placeholders must record source.author and source.license`);
                    }

                    const files = [{ role: "asset.json", filePath: assetJsonPath, url: null }];
                    if (json.kind === "texture") validateTextureAsset(json, dir, where, errors, warnings, files);
                    else if (json.kind === "object") validateObjectAsset(json, dir, where, errors, warnings, files);

                    // Stray files in an approved/draft folder are usually leftovers; flag them.
                    const referenced = new Set(files.map(f => path.resolve(f.filePath)));
                    fs.readdirSync(dir).forEach(name => {
                        if (!referenced.has(path.resolve(path.join(dir, name)))) {
                            warnings.push(`${rel(path.join(dir, name))}: not referenced by asset.json`);
                        }
                    });

                    entries.push({ type, style, variant, version, key: assetKey(type, style, variant, version), dir, json, files });
                }
            }
        }
    }

    return { types, entries, errors, warnings };
}

// Hash every file of an approved version (asset.json + referenced files in its own folder).
export function hashEntry(entry) {
    const hashes = {};
    entry.files
        .filter(f => path.dirname(path.resolve(f.filePath)) === path.resolve(entry.dir))
        .forEach(f => { hashes[path.basename(f.filePath)] = sha256(f.filePath); });
    return hashes;
}

// Approved versions must match the lock exactly; locked versions must still exist and stay approved.
export function verifyLock(scanResult) {
    const errors = [];
    const lock = readLock();
    const byKey = new Map(scanResult.entries.map(e => [e.key, e]));

    for (const [key, hashes] of Object.entries(lock)) {
        const entry = byKey.get(key);
        if (!entry) { errors.push(`${key}: approved and locked, but its folder is gone. Approved versions must never be deleted (maps use them).`); continue; }
        if (entry.json.status !== "approved") { errors.push(`${key}: locked as approved, but asset.json says "${entry.json.status}"`); continue; }
        const actual = hashEntry(entry);
        const names = new Set([...Object.keys(hashes), ...Object.keys(actual)]);
        names.forEach(name => {
            if (hashes[name] !== actual[name]) {
                errors.push(`${key}/${name}: changed after approval. Approved assets are frozen; make a new version with "npm run new" instead.`);
            }
        });
    }
    scanResult.entries
        .filter(e => e.json.status === "approved" && !lock[e.key])
        .forEach(e => errors.push(`${e.key}: status is "approved" but it is not in approved.lock.json. Only "npm run approve" may approve an asset.`));
    return errors;
}

// ── Registry output ──────────────────────────────────────────────────────────

function toRegistryEntry(entry) {
    const j = entry.json;
    const base = {
        id: entry.key,
        version: entry.version,
        status: j.status,
        displayName: j.displayName
    };
    if (j.kind === "texture") {
        const tex = entry.files.find(f => f.role === "texture");
        return { ...base, texture: { url: tex.url, tileMeters: j.texture.tileMeters } };
    }
    const lods = entry.files.filter(f => f.role.startsWith("lod")).map(f => ({ url: f.url, minScreenPx: f.minScreenPx }));
    const shadow = entry.files.find(f => f.role === "shadow");
    const out = {
        ...base,
        size: j.size,
        image: j.image,
        lods,
        shadowUrl: shadow ? shadow.url : null,
        generator: j.generator || null
    };
    return out;
}

export function buildRegistry(scanResult, { includeDrafts = false } = {}) {
    const visible = scanResult.entries.filter(e => e.json.status !== "draft" || includeDrafts);
    const registry = { schema: 1, units: "meters", includesDrafts: includeDrafts, types: {} };

    for (const [type, typeJson] of Object.entries(scanResult.types)) {
        const typeOut = {
            displayName: typeJson.displayName,
            kind: typeJson.kind,
            tools: typeJson.tools || [],
            legacyFeature: typeJson.legacyFeature || null,
            fixedSize: typeJson.fixedSize === true,
            styleOrder: [],
            styles: {}
        };

        for (const e of visible.filter(v => v.type === type)) {
            const style = (typeOut.styles[e.style] ||= { displayName: "", variants: {} });
            const variant = (style.variants[e.variant] ||= { latest: null, versions: {} });
            variant.versions[e.version] = toRegistryEntry(e);
        }

        for (const [styleId, style] of Object.entries(typeOut.styles)) {
            for (const variant of Object.values(style.variants)) {
                const nums = Object.keys(variant.versions).map(Number);
                const real = nums.filter(n => n > 0);
                variant.latest = real.length ? Math.max(...real) : Math.max(...nums);
            }
            const def = style.variants.default || Object.values(style.variants)[0];
            style.displayName = def.versions[def.latest].displayName;
            if (!style.variants.default) {
                // Every style needs a default variant; scan reports it, keep the build usable meanwhile.
                style.displayName = style.displayName || styleId;
            }
        }

        const order = (typeJson.styleOrder || []).filter(s => typeOut.styles[s]);
        const rest = Object.keys(typeOut.styles).filter(s => !order.includes(s))
            .sort((a, b) => typeOut.styles[a].displayName.localeCompare(typeOut.styles[b].displayName));
        typeOut.styleOrder = [...order, ...rest];
        registry.types[type] = typeOut;
    }
    return registry;
}

export function checkDefaults(scanResult) {
    const errors = [];
    const seen = new Map();
    scanResult.entries.forEach(e => {
        const k = `${e.type}/${e.style}`;
        if (!seen.has(k)) seen.set(k, new Set());
        seen.get(k).add(e.variant);
    });
    seen.forEach((variants, k) => {
        if (!variants.has("default")) errors.push(`${k}: every style needs a "default" variant (biome/season variants sit beside it)`);
    });
    return errors;
}
