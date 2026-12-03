// Elevation: the ground's height and how raised or lowered ground is drawn.
//
// The ground model is the same as InkAndRealm.Shared/ElevationModel.cs (keep the two in step):
// an elevation region is a polygon (its footprint) with a height h relative to the ground it
// sits on. Inside it, with d = distance to the outline and w = slope width
// (1.5 * |h| / tan(angle), the angle blended between vertices), the region adds
// h * smoothstep(clamp(d / w)). Regions may nest on another region's flat top.
//
// The view is the map's 45-degree camera at 1:1 vertical scale: ground point (x, y) at height z
// is drawn where flat ground (x, y - z) would be. Nothing is shaded; raised and lowered ground
// reads through wall faces, hatching (hachures), contour lines and outlines, each switchable
// map-wide and per region.
//
// How a frame is drawn (render):
//   1. Each screen column is scanned from south to north. A ground point is visible when its
//      drawn row is above everything already drawn in that column (the "frontier"). This gives,
//      per screen pixel, the ground point it shows (or a point on a wall face), with partial
//      coverage at edges for anti-aliasing.
//   2. The flat ground (background, grid, land, water) is painted again for just the ground rows
//      those pixels show, together with the hachures and outlines, which are drawn on the ground
//      itself so the warp bends and hides them correctly.
//   3. The pixels are composed from that ground (and the wall style for wall faces) into an
//      overlay that covers only raised and lowered ground; flat ground shows the main canvas.
//   4. Lines found by the scan (wall tops and feet, horizons, contours) are drawn as smooth
//      strokes on top.
(function () {
    "use strict";

    const MIN_HEIGHT = 0.5;
    const MAX_HEIGHT = 2000;
    const MIN_ANGLE = 5;
    const MAX_ANGLE = 90;
    const PROFILE_MAX_SLOPE = 1.5;
    const CLIFF_SLOPE = Math.tan(60 * Math.PI / 180);
    const DEG = Math.PI / 180;
    const MIN_CONTOUR = 1;
    const MAX_CONTOUR = 1000;

    // Most overlay pixels one frame computes at full resolution; larger frames use half resolution.
    const FULL_RES_PIXEL_BUDGET = 2_500_000;

    const INK = [52, 40, 28];
    const ROCK = [168, 152, 128];

    const DEFAULT_DISPLAY = Object.freeze({
        showWallFaces: true,
        showHatching: true,
        showContours: false,
        showRimOutline: true,
        contourIntervalMeters: 10
    });

    const isElevation = (polygon) => !!polygon
        && typeof polygon.featureType === "string"
        && polygon.featureType.toLowerCase() === "elevation";

    const clampAngle = (angle) => Number.isFinite(angle) ? Math.min(MAX_ANGLE, Math.max(MIN_ANGLE, angle)) : 45;

    const clampHeight = (height) => {
        if (!Number.isFinite(height)) return 10;
        let clamped = Math.max(-MAX_HEIGHT, Math.min(MAX_HEIGHT, height));
        if (Math.abs(clamped) < MIN_HEIGHT) clamped = clamped < 0 ? -MIN_HEIGHT : MIN_HEIGHT;
        return clamped;
    };

    const clampInterval = (value) => Number.isFinite(value) ? Math.min(MAX_CONTOUR, Math.max(MIN_CONTOUR, value)) : 10;

    const slopeWidth = (height, angle) => angle >= MAX_ANGLE - 1e-4
        ? 0
        : PROFILE_MAX_SLOPE * Math.abs(height) / Math.tan(angle * DEG);

    const profile = (distance, width) => {
        if (width <= 1e-6) return distance > 0 ? 1 : 0;
        let t = distance / width;
        if (t <= 0) return 0;
        if (t >= 1) return 1;
        return t * t * (3 - 2 * t);
    };

    // Small deterministic hash -> [0, 1).
    const hash2 = (a, b) => {
        let h = Math.imul(a | 0, 0x27d4eb2d) ^ Math.imul(b | 0, 0x165667b1);
        h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
        h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
        h ^= h >>> 16;
        return (h >>> 0) / 4294967296;
    };

    // ── Regions and the ground model ──────────────────────────────────────────────

    class Region {
        constructor(polygon, index) {
            const points = polygon.points;
            const settings = polygon.elevation || {};
            const n = points.length;
            this.index = index;
            this.id = polygon.id;
            this.n = n;
            this.h = clampHeight(settings.heightMeters);
            this.defaultAngle = clampAngle(settings.slopeAngle);
            this.settings = settings;
            this.xs = new Float64Array(n);
            this.ys = new Float64Array(n);
            this.angles = new Float64Array(n);
            this.widths = new Float64Array(n);
            const vertexAngles = Array.isArray(settings.vertexSlopeAngles) ? settings.vertexSlopeAngles : [];
            let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity, maxWidth = 0;
            for (let i = 0; i < n; i += 1) {
                const x = +points[i].x;
                const y = +points[i].y;
                this.xs[i] = x;
                this.ys[i] = y;
                const angle = vertexAngles[i];
                this.angles[i] = Number.isFinite(angle) ? clampAngle(angle) : this.defaultAngle;
                this.widths[i] = slopeWidth(this.h, this.angles[i]);
                maxWidth = Math.max(maxWidth, this.widths[i]);
                if (x < minX) minX = x;
                if (x > maxX) maxX = x;
                if (y < minY) minY = y;
                if (y > maxY) maxY = y;
            }
            this.minX = minX; this.minY = minY; this.maxX = maxX; this.maxY = maxY;
            this.maxWidth = maxWidth;

            let signed = 0;
            this.cumulative = new Float64Array(n + 1);
            for (let i = 0; i < n; i += 1) {
                const j = i + 1 === n ? 0 : i + 1;
                signed += this.xs[i] * this.ys[j] - this.xs[j] * this.ys[i];
                this.cumulative[i + 1] = this.cumulative[i] + Math.hypot(this.xs[j] - this.xs[i], this.ys[j] - this.ys[i]);
            }
            this.signedArea = signed * 0.5;
            this.area = Math.abs(this.signedArea);
            // Identifies the shape (outline, height, angles) for the distance-grid cache.
            this.gridKey = [this.h, Array.from(this.angles).join(","), Array.from(this.xs).join(","), Array.from(this.ys).join(",")].join("|");
            this.parent = null;
            this.children = [];
            this.depth = 1;
            this.base = 0;
            this.top = this.h;
        }

        contains(x, y) {
            if (x < this.minX || x > this.maxX || y < this.minY || y > this.maxY) return false;
            const xs = this.xs, ys = this.ys, n = this.n;
            let inside = false;
            for (let i = 0, j = n - 1; i < n; j = i++) {
                const yi = ys[i], yj = ys[j];
                if ((yi > y) !== (yj > y)) {
                    const crossX = (xs[j] - xs[i]) * (y - yi) / (yj - yi) + xs[i];
                    if (x < crossX) inside = !inside;
                }
            }
            return inside;
        }

        distance(x, y) {
            const xs = this.xs, ys = this.ys, n = this.n;
            let best = Infinity;
            for (let i = 0; i < n; i += 1) {
                const j = i + 1 === n ? 0 : i + 1;
                const ax = xs[i], ay = ys[i];
                const dx = xs[j] - ax, dy = ys[j] - ay;
                const len2 = dx * dx + dy * dy;
                let u = len2 > 0 ? ((x - ax) * dx + (y - ay) * dy) / len2 : 0;
                u = u < 0 ? 0 : (u > 1 ? 1 : u);
                const px = ax + u * dx - x, py = ay + u * dy - y;
                const d2 = px * px + py * py;
                if (d2 < best) best = d2;
            }
            return Math.sqrt(best);
        }

        // Distance to the outline and the slope width there (inverse-distance^4 blend of each
        // edge's width at its nearest point). Matches ElevationModel.Region.Field.
        field(x, y, out) {
            const xs = this.xs, ys = this.ys, angles = this.angles, widths = this.widths, n = this.n, h = this.h;
            let best = Infinity, weightSum = 0, widthSum = 0;
            for (let i = 0; i < n; i += 1) {
                const j = i + 1 === n ? 0 : i + 1;
                const ax = xs[i], ay = ys[i];
                const dx = xs[j] - ax, dy = ys[j] - ay;
                const len2 = dx * dx + dy * dy;
                let u = len2 > 0 ? ((x - ax) * dx + (y - ay) * dy) / len2 : 0;
                u = u < 0 ? 0 : (u > 1 ? 1 : u);
                const px = ax + u * dx - x, py = ay + u * dy - y;
                const d2 = px * px + py * py;
                if (d2 < best) best = d2;
                const a0 = angles[i], a1 = angles[j];
                const edgeWidth = a0 === a1 ? widths[i] : slopeWidth(h, a0 + (a1 - a0) * u);
                const falloff = d2 + 1e-6;
                const weight = 1 / (falloff * falloff);
                weightSum += weight;
                widthSum += weight * edgeWidth;
            }
            out.d = Math.sqrt(best);
            out.w = weightSum > 0 ? widthSum / weightSum : 0;
            return out;
        }

        local(x, y) {
            const f = this.field(x, y, scratchField);
            return this.h * profile(f.d, f.w);
        }

        // Where a vertical line at x crosses the outline, sorted north to south: inside between
        // entries 0-1, 2-3, ...
        columnCrossings(x, out) {
            out.length = 0;
            if (x < this.minX || x > this.maxX) return out;
            const xs = this.xs, ys = this.ys, n = this.n;
            for (let i = 0; i < n; i += 1) {
                const j = i + 1 === n ? 0 : i + 1;
                const xi = xs[i], xj = xs[j];
                if ((xi > x) !== (xj > x)) {
                    out.push(ys[i] + (x - xi) * (ys[j] - ys[i]) / (xj - xi));
                }
            }
            out.sort((a, b) => a - b);
            return out;
        }

        // Inward unit normal of edge i.
        inwardNormal(i) {
            const j = i + 1 === this.n ? 0 : i + 1;
            const dx = this.xs[j] - this.xs[i];
            const dy = this.ys[j] - this.ys[i];
            const len = Math.hypot(dx, dy) || 1;
            return this.signedArea > 0 ? { x: -dy / len, y: dx / len } : { x: dy / len, y: -dx / len };
        }
    }

    const scratchField = { d: 0, w: 0 };

    const insideCrossings = (crossings, y) => {
        let inside = false;
        for (let i = 0; i < crossings.length; i += 1) {
            if (crossings[i] < y) inside = !inside;
            else break;
        }
        return inside;
    };

    const containsRegion = (outer, inner) => {
        let strictlyInside = 0;
        for (let i = 0; i < inner.n; i += 1) {
            const j = (i + 1) % inner.n;
            const samples = [
                [inner.xs[i], inner.ys[i]],
                [(inner.xs[i] + inner.xs[j]) * 0.5, (inner.ys[i] + inner.ys[j]) * 0.5]
            ];
            for (const [x, y] of samples) {
                if (outer.distance(x, y) <= 1e-3) continue;
                if (!outer.contains(x, y)) return false;
                strictlyInside += 1;
            }
        }
        return strictlyInside > 0;
    };

    // Same rules as ElevationModel.BuildHierarchy: each region's parent is the smallest region
    // that contains it.
    const buildHierarchy = (regions) => {
        const byArea = regions.slice().sort((a, b) => b.area - a.area);
        const roots = [];
        for (let i = 0; i < byArea.length; i += 1) {
            const region = byArea[i];
            let parent = null;
            for (let j = i - 1; j >= 0; j -= 1) {
                const candidate = byArea[j];
                if (candidate.area <= region.area) continue;
                if (region.minX < candidate.minX - 1e-3 || region.maxX > candidate.maxX + 1e-3
                    || region.minY < candidate.minY - 1e-3 || region.maxY > candidate.maxY + 1e-3) continue;
                if (!containsRegion(candidate, region)) continue;
                parent = candidate;
                break;
            }
            region.parent = parent;
            if (parent) parent.children.push(region);
            else roots.push(region);
        }
        byArea.forEach(region => {
            region.depth = region.parent ? region.parent.depth + 1 : 1;
            region.base = region.parent ? region.parent.top : 0;
            region.top = region.base + region.h;
        });
        return roots;
    };

    const modelKeyOf = (polygons) => {
        const parts = [];
        polygons.forEach(polygon => {
            const e = polygon.elevation || {};
            const coords = polygon.points.map(p => `${p.x},${p.y}`).join(";");
            parts.push([
                polygon.id, coords, e.heightMeters, e.slopeAngle,
                (e.vertexSlopeAngles || []).join(","), e.wallStyle || "",
                e.showWallFaces, e.showHatching, e.showContours, e.showRimOutline, e.contourIntervalMeters
            ].join("|"));
        });
        return parts.join("#");
    };

    class TerrainModel {
        constructor(polygons, key) {
            this.key = key;
            this.regions = polygons.map((polygon, index) => new Region(polygon, index));
            this.roots = buildHierarchy(this.regions);
            this.minZ = 0;
            this.maxZ = 0;
            this.regions.forEach(region => {
                this.minZ = Math.min(this.minZ, region.base, region.top);
                this.maxZ = Math.max(this.maxZ, region.base, region.top);
            });
            this.heightCache = new Map();
        }

        regionAt(x, y) {
            let found = null;
            let candidates = this.roots;
            for (;;) {
                let hit = null;
                for (let i = 0; i < candidates.length; i += 1) {
                    if (candidates[i].contains(x, y)) { hit = candidates[i]; break; }
                }
                if (!hit) return found;
                found = hit;
                candidates = hit.children;
            }
        }

        heightAt(x, y) {
            let z = 0;
            let candidates = this.roots;
            for (;;) {
                let hit = null;
                for (let i = 0; i < candidates.length; i += 1) {
                    if (candidates[i].contains(x, y)) { hit = candidates[i]; break; }
                }
                if (!hit) return z;
                z += hit.local(x, y);
                candidates = hit.children;
            }
        }

        // heightAt with a small cache, for placed objects drawn every frame.
        cachedHeightAt(x, y) {
            const key = x + "," + y;
            let z = this.heightCache.get(key);
            if (z === undefined) {
                if (this.heightCache.size > 50000) this.heightCache.clear();
                z = this.heightAt(x, y);
                this.heightCache.set(key, z);
            }
            return z;
        }
    }

    let lastModel = null;
    const getModel = (areaPolygons) => {
        const polygons = Array.isArray(areaPolygons)
            ? areaPolygons.filter(p => isElevation(p) && Array.isArray(p.points) && p.points.length >= 3)
            : [];
        if (polygons.length === 0) return null;
        const key = modelKeyOf(polygons);
        if (lastModel && lastModel.key === key) return lastModel;
        lastModel = new TerrainModel(polygons, key);
        return lastModel;
    };

    const resolveDisplay = (region, mapDisplay) => {
        const s = region.settings || {};
        const pick = (value, fallback) => typeof value === "boolean" ? value : fallback;
        return {
            walls: pick(s.showWallFaces, mapDisplay.showWallFaces),
            hatching: pick(s.showHatching, mapDisplay.showHatching),
            contours: pick(s.showContours, mapDisplay.showContours),
            rim: pick(s.showRimOutline, mapDisplay.showRimOutline),
            interval: clampInterval(Number.isFinite(s.contourIntervalMeters) ? s.contourIntervalMeters : mapDisplay.contourIntervalMeters),
            wallStyle: typeof s.wallStyle === "string" && s.wallStyle ? s.wallStyle : null
        };
    };

    const normalizeDisplay = (display) => {
        const d = display || {};
        return {
            showWallFaces: typeof d.showWallFaces === "boolean" ? d.showWallFaces : DEFAULT_DISPLAY.showWallFaces,
            showHatching: typeof d.showHatching === "boolean" ? d.showHatching : DEFAULT_DISPLAY.showHatching,
            showContours: typeof d.showContours === "boolean" ? d.showContours : DEFAULT_DISPLAY.showContours,
            showRimOutline: typeof d.showRimOutline === "boolean" ? d.showRimOutline : DEFAULT_DISPLAY.showRimOutline,
            contourIntervalMeters: clampInterval(Number.isFinite(d.contourIntervalMeters) ? d.contourIntervalMeters : DEFAULT_DISPLAY.contourIntervalMeters)
        };
    };

    // ── Distance grids ────────────────────────────────────────────────────────────
    // For drawing, each region's distance (signed: negative outside) and slope width are sampled
    // on a grid over the part of the region the frame can show, and interpolated in between.
    // Distance is linear along straight edges, so the interpolation is exact there; the outline
    // itself comes from exact crossings.

    const GRID_MAX_X = 256;
    const GRID_MAX_Y = 512;

    const buildGrid = (region, x0, y0, csx, csy, nx, ny) => {
        const size = nx * ny;
        const d = new Float32Array(size);
        const w = new Float32Array(size);
        const flat = new Uint8Array(size);
        const xs = region.xs, ys = region.ys, n = region.n;
        const sheer = region.maxWidth < 1e-6;
        const margin = 2 * Math.max(csx, csy);
        const near = region.maxWidth + 3 * Math.max(csx, csy);
        const crossings = [];
        const out = { d: 0, w: 0 };
        // Distance changes by at most the distance moved, so a coarse cell whose corners are all
        // far from the outline holds only nodes that are far too: those skip the exact distance.
        const STEP = 8;
        const cnx = Math.ceil((nx - 1) / STEP) + 1;
        const cny = Math.ceil((ny - 1) / STEP) + 1;
        const coarse = new Float32Array(cnx * cny);
        for (let cj = 0; cj < cny; cj += 1) {
            for (let ci = 0; ci < cnx; ci += 1) {
                coarse[cj * cnx + ci] = region.distance(x0 + Math.min(ci * STEP, nx - 1) * csx, y0 + Math.min(cj * STEP, ny - 1) * csy);
            }
        }
        const coarseReach = STEP * Math.SQRT2 * Math.max(csx, csy);
        for (let j = 0; j < ny; j += 1) {
            const y = y0 + j * csy;
            crossings.length = 0;
            for (let i = 0; i < n; i += 1) {
                const k = i + 1 === n ? 0 : i + 1;
                if ((ys[i] > y) !== (ys[k] > y)) {
                    crossings.push(xs[i] + (y - ys[i]) * (xs[k] - xs[i]) / (ys[k] - ys[i]));
                }
            }
            crossings.sort((a, b) => a - b);
            let ci = 0;
            let inside = false;
            for (let i = 0; i < nx; i += 1) {
                const x = x0 + i * csx;
                while (ci < crossings.length && crossings[ci] < x) { inside = !inside; ci += 1; }
                const idx = j * nx + i;
                const cci = Math.max(0, Math.min(cnx - 2, Math.floor(i / STEP)));
                const ccj = Math.max(0, Math.min(cny - 2, Math.floor(j / STEP)));
                const ca = ccj * cnx + cci;
                const nearest = Math.min(coarse[ca], coarse[ca + 1], coarse[ca + cnx], coarse[ca + cnx + 1]);
                if (cnx > 1 && cny > 1 && nearest - coarseReach > near) {
                    const tx = Math.min(1, (i - cci * STEP) / STEP);
                    const ty = Math.min(1, (j - ccj * STEP) / STEP);
                    const approx = (coarse[ca] * (1 - tx) + coarse[ca + 1] * tx) * (1 - ty)
                        + (coarse[ca + cnx] * (1 - tx) + coarse[ca + cnx + 1] * tx) * ty;
                    d[idx] = inside ? approx : -approx;
                    w[idx] = region.maxWidth;
                    flat[idx] = inside ? 1 : 0;
                    continue;
                }
                const dist = region.distance(x, y);
                let width = region.maxWidth;
                if (dist < near) {
                    region.field(x, y, out);
                    width = out.w;
                }
                d[idx] = inside ? dist : -dist;
                w[idx] = width;
                flat[idx] = inside && (sheer || dist - width > margin) ? 1 : 0;
            }
        }
        return { x0, y0, csx, csy, nx, ny, d, w, flat };
    };

    const gridCache = new Map();
    const getGrid = (region, needed, k) => {
        const minX = Math.max(region.minX, needed.minX);
        const maxX = Math.min(region.maxX, needed.maxX);
        const minY = Math.max(region.minY, needed.minY);
        const maxY = Math.min(region.maxY, needed.maxY);
        if (maxX < minX || maxY < minY) return null;
        const key = region.gridKey;
        const minCell = 3 / k;
        const wantX = Math.max((maxX - minX) / (GRID_MAX_X - 4), minCell);
        const wantY = Math.max((maxY - minY) / (GRID_MAX_Y - 4), minCell);
        const cached = gridCache.get(key);
        if (cached && cached.x0 <= minX && cached.y0 <= minY
            && cached.x0 + (cached.nx - 1) * cached.csx >= maxX
            && cached.y0 + (cached.ny - 1) * cached.csy >= maxY
            && cached.csx <= wantX * 1.6 && cached.csy <= wantY * 1.6
            && cached.csx >= wantX * 0.4 && cached.csy >= wantY * 0.4) {
            return cached;
        }
        // Build with headroom so small pans reuse it.
        const padX = (maxX - minX) * 0.5 + 4 * wantX;
        const padY = (maxY - minY) * 0.25 + 4 * wantY;
        const gx0 = Math.max(region.minX - 2 * wantX, minX - padX);
        const gx1 = Math.min(region.maxX + 2 * wantX, maxX + padX);
        const gy0 = Math.max(region.minY - 2 * wantY, minY - padY);
        const gy1 = Math.min(region.maxY + 2 * wantY, maxY + padY);
        const csx = Math.max((gx1 - gx0) / (GRID_MAX_X - 1), minCell);
        const csy = Math.max((gy1 - gy0) / (GRID_MAX_Y - 1), minCell);
        const nx = Math.min(GRID_MAX_X, Math.max(2, Math.ceil((gx1 - gx0) / csx) + 1));
        const ny = Math.min(GRID_MAX_Y, Math.max(2, Math.ceil((gy1 - gy0) / csy) + 1));
        const grid = buildGrid(region, gx0, gy0, csx, csy, nx, ny);
        if (gridCache.size > 64) gridCache.clear();
        gridCache.set(key, grid);
        return grid;
    };

    // ── Wall styles ───────────────────────────────────────────────────────────────
    // Wall faces use the registry type "cliff" (kind "texture") when the region names a style
    // and its image has loaded; otherwise the built-in inked cliff below. See ASSET_GUIDE.md.

    const textureDataCache = new Map();
    const getWallTexture = (style) => {
        const assets = window.inkAndRealmAssets;
        if (!style || !assets) return null;
        const resolved = assets.resolve("cliff", style);
        if (!resolved || !resolved.entry || !resolved.entry.texture) return null;
        const url = resolved.entry.texture.url;
        const tileMeters = resolved.entry.texture.tileMeters || 8;
        let data = textureDataCache.get(url);
        if (!data) {
            const image = assets.image(url);
            if (!image || !(image.naturalWidth > 0)) return null;
            const c = document.createElement("canvas");
            c.width = image.naturalWidth;
            c.height = image.naturalHeight;
            const cctx = c.getContext("2d", { willReadFrequently: true });
            cctx.drawImage(image, 0, 0);
            data = { width: c.width, height: c.height, pixels: cctx.getImageData(0, 0, c.width, c.height).data };
            textureDataCache.set(url, data);
        }
        return { data, tileMeters };
    };

    // ── Rendering ─────────────────────────────────────────────────────────────────

    const LINE_LIP = 1;
    const LINE_FOOT = 2;
    const LINE_HORIZON = 3;
    const LINE_CONTOUR = 4;
    const LINE_CONTOUR_INDEX = 5;

    let assetGeneration = 0;
    if (window.inkAndRealmAssets && typeof window.inkAndRealmAssets.onChange === "function") {
        window.inkAndRealmAssets.onChange(() => { assetGeneration += 1; });
    }

    const overlayCache = new Map();
    let lastTimings = null;

    // A round world length (power of two meters) about targetPx device pixels long.
    const worldStep = (targetPx, k) => Math.pow(2, Math.round(Math.log2(targetPx / k)));

    // Draws the region outlines and hachures onto flat ground (a ground band or the main canvas).
    // The context's transform maps meters to its pixels at k device px per meter.
    const drawGroundInk = (gctx, model, displays, k, dpr, rect, withHachures) => {
        gctx.save();
        gctx.lineCap = "round";
        gctx.lineJoin = "round";
        model.regions.forEach(region => {
            const display = displays[region.index];
            if (region.maxX < rect.minX - region.maxWidth || region.minX > rect.maxX + region.maxWidth
                || region.maxY < rect.minY - region.maxWidth || region.minY > rect.maxY + region.maxWidth) {
                return;
            }
            if (withHachures && display.hatching) {
                drawHachures(gctx, region, k, dpr, rect);
            }
            if (display.rim) {
                gctx.strokeStyle = `rgba(${INK[0]}, ${INK[1]}, ${INK[2]}, 0.85)`;
                gctx.lineWidth = 1.3 * dpr / k;
                gctx.beginPath();
                gctx.moveTo(region.xs[0], region.ys[0]);
                for (let i = 1; i < region.n; i += 1) gctx.lineTo(region.xs[i], region.ys[i]);
                gctx.closePath();
                gctx.stroke();
            }
        });
        gctx.restore();
    };

    // Hachures: short strokes down the fall line, from the top of the slope, spaced evenly along
    // the outline, heavier where the slope is steeper (the classic map convention).
    const drawHachures = (gctx, region, k, dpr, rect) => {
        const spacing = worldStep(6 * dpr, k);
        const minWidth = 1.5 / k;
        const raised = region.h > 0;
        const n = region.n;
        gctx.fillStyle = `rgba(${INK[0]}, ${INK[1]}, ${INK[2]}, 0.55)`;

        const stroke = (px, py, nx, ny, width, steepness, isShort) => {
            if (width < minWidth) return;
            // Slope progress t runs 0 at the outline to 1 at the flat top.
            let t0, t1;
            if (raised) { t0 = isShort ? 0.55 : 0.1; t1 = 1; }
            else { t0 = 0.04; t1 = isShort ? 0.45 : 0.92; }
            let end = t1 * width;
            // Stop where another edge is closer (the slope's ridge or valley line).
            const ex = px + nx * end, ey = py + ny * end;
            if (region.distance(ex, ey) < end * 0.92) {
                let lo = 0, hi = end;
                for (let i = 0; i < 7; i += 1) {
                    const mid = (lo + hi) * 0.5;
                    if (region.distance(px + nx * mid, py + ny * mid) >= mid * 0.92) lo = mid; else hi = mid;
                }
                end = lo;
            }
            const start = t0 * width;
            if (end - start < minWidth) return;
            const topWidth = (0.55 + 0.75 * Math.min(1, steepness / CLIFF_SLOPE)) * dpr / k;
            const footWidth = topWidth * 0.3;
            // The top of the slope is inward for raised ground, at the outline for lowered ground.
            const wStart = raised ? footWidth : topWidth;
            const wEnd = raised ? topWidth : footWidth;
            const sx = px + nx * start, sy = py + ny * start;
            const fx = px + nx * end, fy = py + ny * end;
            const ox = -ny, oy = nx;
            gctx.beginPath();
            gctx.moveTo(sx + ox * wStart * 0.5, sy + oy * wStart * 0.5);
            gctx.lineTo(fx + ox * wEnd * 0.5, fy + oy * wEnd * 0.5);
            gctx.lineTo(fx - ox * wEnd * 0.5, fy - oy * wEnd * 0.5);
            gctx.lineTo(sx - ox * wStart * 0.5, sy - oy * wStart * 0.5);
            gctx.closePath();
            gctx.fill();
        };

        for (let i = 0; i < n; i += 1) {
            const j = i + 1 === n ? 0 : i + 1;
            const ax = region.xs[i], ay = region.ys[i];
            const bx = region.xs[j], by = region.ys[j];
            const edgeLength = region.cumulative[i + 1] - region.cumulative[i];
            if (edgeLength <= 0) continue;
            const maxW = Math.max(region.widths[i], region.widths[j]);
            if (maxW < minWidth) continue;
            // Only the part of the edge whose strokes can reach the rect.
            const pad = maxW + spacing;
            let u0 = 0, u1 = 1;
            const clip = (p, q) => {
                if (p === 0) return q >= 0;
                const r = q / p;
                if (p < 0) { if (r > u1) return false; if (r > u0) u0 = r; }
                else { if (r < u0) return false; if (r < u1) u1 = r; }
                return true;
            };
            const dx = bx - ax, dy = by - ay;
            if (!(clip(-dx, ax - (rect.minX - pad)) && clip(dx, (rect.maxX + pad) - ax)
                && clip(-dy, ay - (rect.minY - pad)) && clip(dy, (rect.maxY + pad) - ay))) continue;
            const normal = region.inwardNormal(i);
            const s0 = region.cumulative[i] + u0 * edgeLength;
            const s1 = region.cumulative[i] + u1 * edgeLength;
            const first = Math.ceil(s0 / spacing);
            const last = Math.floor(s1 / spacing);
            if (last - first > 20000) continue;
            for (let m = first; m <= last; m += 1) {
                const u = (m * spacing - region.cumulative[i]) / edgeLength;
                if (u < 0 || u > 1) continue;
                const angle = region.angles[i] + (region.angles[j] - region.angles[i]) * u;
                const width = slopeWidth(region.h, angle);
                stroke(ax + dx * u, ay + dy * u, normal.x, normal.y, width, Math.tan(angle * DEG), (m & 1) === 1);
            }

            // Concave corner: fan strokes around the vertex to fill the gap between the normals.
            const prev = (j + 1) % n;
            const n2 = region.inwardNormal(j);
            const ex1 = bx - ax, ey1 = by - ay;
            const ex2 = region.xs[prev] - bx, ey2 = region.ys[prev] - by;
            const cross = ex1 * ey2 - ey1 * ex2;
            if (cross * region.signedArea < 0) {
                const a1 = Math.atan2(normal.y, normal.x);
                let a2 = Math.atan2(n2.y, n2.x);
                let span = a2 - a1;
                while (span > Math.PI) span -= 2 * Math.PI;
                while (span < -Math.PI) span += 2 * Math.PI;
                const width = region.widths[j];
                const count = Math.floor(Math.abs(span) * width * 0.5 / spacing);
                for (let f = 1; f <= count && f < 400; f += 1) {
                    const a = a1 + span * f / (count + 1);
                    stroke(bx, by, Math.cos(a), Math.sin(a), width, Math.tan(region.angles[j] * DEG), (f & 1) === 1);
                }
            }
        }
    };

    // Joins per-column line points into polylines (same key, neighbouring columns, nearest row).
    const linkLines = (points, linkMax, joinMax) => {
        const byKey = new Map();
        for (let i = 0; i < points.length; i += 1) {
            const p = points[i];
            let list = byKey.get(p.key);
            if (!list) { list = []; byKey.set(p.key, list); }
            list.push(p);
        }
        const result = [];
        byKey.forEach((list, key) => {
            list.sort((a, b) => a.c - b.c || a.o - b.o);
            const open = [];
            const done = [];
            let i = 0;
            while (i < list.length) {
                const c = list[i].c;
                const column = [];
                while (i < list.length && list[i].c === c) column.push(list[i++]);
                for (let q = open.length - 1; q >= 0; q -= 1) {
                    if (open[q].lastC < c - 1) { done.push(open[q]); open.splice(q, 1); }
                }
                const used = new Set();
                column.forEach(p => {
                    let best = null, bestDistance = linkMax;
                    open.forEach(line => {
                        if (line.lastC !== c - 1 || used.has(line)) return;
                        const distance = Math.abs(line.lastO - p.o);
                        if (distance < bestDistance) { bestDistance = distance; best = line; }
                    });
                    if (best) {
                        best.pts.push(p.c + 0.5, p.o);
                        best.lastC = c; best.lastO = p.o;
                        used.add(best);
                    } else {
                        const line = { pts: [p.c + 0.5, p.o], firstC: c, firstO: p.o, lastC: c, lastO: p.o, key };
                        open.push(line);
                        used.add(line);
                    }
                });
            }
            open.forEach(line => done.push(line));
            // Close the turn of a loop: two lines ending (or starting) in the same column.
            const join = (atEnd) => {
                for (let a = 0; a < done.length; a += 1) {
                    const A = done[a];
                    if (!A) continue;
                    for (let b = a + 1; b < done.length; b += 1) {
                        const B = done[b];
                        if (!B) continue;
                        const cA = atEnd ? A.lastC : A.firstC;
                        const cB = atEnd ? B.lastC : B.firstC;
                        if (cA !== cB) continue;
                        const oA = atEnd ? A.lastO : A.firstO;
                        const oB = atEnd ? B.lastO : B.firstO;
                        if (Math.abs(oA - oB) > joinMax) continue;
                        const reversed = [];
                        for (let p = B.pts.length - 2; p >= 0; p -= 2) reversed.push(B.pts[p], B.pts[p + 1]);
                        if (atEnd) {
                            A.pts = A.pts.concat(reversed);
                            A.lastC = B.firstC; A.lastO = B.firstO;
                        } else {
                            A.pts = reversed.concat(A.pts);
                            A.firstC = B.lastC; A.firstO = B.lastO;
                        }
                        done[b] = null;
                        break;
                    }
                }
            };
            join(true);
            join(false);
            done.forEach(line => { if (line && line.pts.length >= 4) result.push(line); });
        });
        return result;
    };

    const strokeLines = (ctx, lines, scale, dpr) => {
        if (!lines || lines.length === 0) return;
        const styleOf = (type) => {
            switch (type) {
                case LINE_LIP: return { width: 1.6, alpha: 0.9 };
                case LINE_HORIZON: return { width: 1.6, alpha: 0.9 };
                case LINE_FOOT: return { width: 1.1, alpha: 0.65 };
                case LINE_CONTOUR_INDEX: return { width: 1.2, alpha: 0.6 };
                default: return { width: 0.8, alpha: 0.45 };
            }
        };
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        const groups = new Map();
        lines.forEach(line => {
            const type = line.key % 8;
            let group = groups.get(type);
            if (!group) { group = []; groups.set(type, group); }
            group.push(line);
        });
        Array.from(groups.keys()).sort((a, b) => b - a).forEach(type => {
            const style = styleOf(type);
            ctx.strokeStyle = `rgba(${INK[0]}, ${INK[1]}, ${INK[2]}, ${style.alpha})`;
            ctx.lineWidth = style.width * dpr;
            ctx.beginPath();
            groups.get(type).forEach(line => {
                const pts = line.pts;
                ctx.moveTo(pts[0] / scale, pts[1] / scale);
                for (let p = 2; p < pts.length; p += 2) ctx.lineTo(pts[p] / scale, pts[p + 1] / scale);
            });
            ctx.stroke();
        });
        ctx.restore();
    };

    // Draws raised and lowered ground for one frame onto ctx (already holding the flat map).
    // options: { canvasId, ctx, width, height (device px), dpr, zoom, viewX, viewY, model,
    //            display, groundKey, paintGround(gctx, w, h, viewX, viewY, k), exporting }
    const render = (options) => {
        const { ctx, width, height, dpr, zoom, viewX, viewY, model } = options;
        if (!model || model.regions.length === 0 || width <= 0 || height <= 0) return;
        const mapDisplay = normalizeDisplay(options.display);
        const displays = model.regions.map(region => resolveDisplay(region, mapDisplay));
        const kFull = zoom * dpr;

        // The flat outlines go on the main canvas too: where the ground around a region is flat,
        // the overlay leaves the main canvas showing, with the outer half of the outline.
        ctx.save();
        ctx.setTransform(kFull, 0, 0, kFull, -viewX * kFull, -viewY * kFull);
        drawGroundInk(ctx, model, displays, kFull, dpr, {
            minX: viewX, minY: viewY, maxX: viewX + width / kFull, maxY: viewY + height / kFull
        }, false);
        ctx.restore();

        // Columns that any region can affect.
        const viewMaxX = viewX + width / kFull;
        let affectedColumns = 0;
        model.regions.forEach(region => {
            if (region.parent) return;
            const left = Math.max(viewX, region.minX);
            const right = Math.min(viewMaxX, region.maxX);
            if (right > left) affectedColumns += (right - left) * kFull;
        });
        if (affectedColumns <= 0) return;
        const affectedPixels = Math.min(width, affectedColumns) * height;
        const scale = (!options.exporting && affectedPixels > FULL_RES_PIXEL_BUDGET) ? 0.5 : 1;

        const cacheKey = [
            model.key.length, model.key, options.groundKey, width, height, dpr, zoom, viewX, viewY,
            JSON.stringify(mapDisplay), assetGeneration, scale
        ].join("~");
        const cached = options.canvasId ? overlayCache.get(options.canvasId) : null;
        if (cached && cached.key === cacheKey) {
            drawOverlay(ctx, cached, width, height, dpr);
            return;
        }

        const result = computeOverlay(options, model, displays, scale);
        if (!result) return;
        result.key = cacheKey;
        if (options.canvasId && !options.exporting) overlayCache.set(options.canvasId, result);
        drawOverlay(ctx, result, width, height, dpr);
    };

    const drawOverlay = (ctx, result, width, height, dpr) => {
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.imageSmoothingEnabled = true;
        ctx.drawImage(result.canvas, 0, 0, result.canvas.width / result.scale, result.canvas.height / result.scale);
        ctx.restore();
        strokeLines(ctx, result.lines, result.scale, dpr);
    };

    const computeOverlay = (options, model, displays, scale) => {
        const { width, height, dpr, zoom, viewX, viewY } = options;
        const k = zoom * dpr * scale;
        const W = Math.max(1, Math.ceil(width * scale));
        const H = Math.max(1, Math.ceil(height * scale));
        const regions = model.regions;
        const R = regions.length;

        const neededRect = {
            minX: viewX - 2 / k,
            maxX: viewX + W / k + 2 / k,
            minY: viewY + model.minZ - 4 / k,
            maxY: viewY + H / k + model.maxZ + 4 / k
        };
        const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());
        const timings = { start: now() };
        lastTimings = timings;
        const grids = regions.map(region => getGrid(region, neededRect, k));
        timings.grids = now() - timings.start;

        // Per-pixel results. Each pixel holds up to two ground samples with coverage fractions;
        // whatever is left uncovered is flat ground (the main canvas shows through).
        const size = W * H;
        const cov1 = new Float32Array(size);
        const cov2 = new Float32Array(size);
        const src1 = new Float32Array(size);
        const src2 = new Float32Array(size);
        const z1 = new Float32Array(size);
        const z2 = new Float32Array(size);
        const kind1 = new Uint8Array(size);
        const kind2 = new Uint8Array(size);
        const reg1 = new Int16Array(size);
        const reg2 = new Int16Array(size);
        const linePoints = [];

        const contourStep = regions.map((region, i) => {
            let interval = displays[i].interval;
            // Keep contour lines at least ~3 device px apart where the ground is at 45 degrees.
            while (interval * k < 3 * scale * dpr && interval < 1e6) interval *= 2;
            return { interval, every: Math.round(interval / displays[i].interval) };
        });

        const crossingsByRegion = regions.map(() => []);
        const columnRegions = [];
        const silhouetteGap = 3 / k;
        const yBottom = viewY + H / k;

        for (let c = 0; c < W; c += 1) {
            const x = viewX + (c + 0.5) / k;
            columnRegions.length = 0;
            let zLow = 0, zHigh = 0;
            for (let r = 0; r < R; r += 1) {
                const region = regions[r];
                if (x < region.minX || x > region.maxX || !grids[r]) continue;
                region.columnCrossings(x, crossingsByRegion[r]);
                if (crossingsByRegion[r].length < 2) continue;
                columnRegions.push(region);
                zLow = Math.min(zLow, region.base, region.top);
                zHigh = Math.max(zHigh, region.base, region.top);
            }
            if (columnRegions.length === 0) continue;

            const yStart = yBottom + zHigh + 2 / k;
            const yEnd = viewY + zLow - 2 / k;
            const breaks = [yStart];
            columnRegions.forEach(region => {
                const list = crossingsByRegion[region.index];
                for (let i = 0; i < list.length; i += 1) {
                    if (list[i] < yStart && list[i] > yEnd) breaks.push(list[i]);
                }
            });
            breaks.push(yEnd);
            breaks.sort((a, b) => b - a);

            const regionAt = (y) => {
                let best = null;
                for (let i = 0; i < columnRegions.length; i += 1) {
                    const region = columnRegions[i];
                    if (insideCrossings(crossingsByRegion[region.index], y) && (!best || region.depth > best.depth)) best = region;
                }
                return best;
            };

            // Column scan state.
            let curMin = H;           // frontier: rows below it are already drawn (float)
            let frontierY = Infinity; // ground y at the frontier
            let frontierReg = -1;
            let lastWall = false;     // the visible segment just below the frontier
            let lastKind = 0;
            let lastReg = -1;
            let py = yStart, pz = 0, po = 0;

            // Ground sample at y within region (or flat ground).
            let sampleSlope = 0;
            const heightIn = (region, grid, y) => {
                sampleSlope = 0;
                if (!region) return 0;
                let fy = (y - grid.y0) / grid.csy;
                let fx = (x - grid.x0) / grid.csx;
                let i0 = Math.floor(fx), j0 = Math.floor(fy);
                if (i0 < 0) { i0 = 0; fx = 0; } else if (i0 >= grid.nx - 1) { i0 = grid.nx - 2; fx = grid.nx - 1; }
                if (j0 < 0) { j0 = 0; fy = 0; } else if (j0 >= grid.ny - 1) { j0 = grid.ny - 2; fy = grid.ny - 1; }
                const tx = fx - i0, ty = fy - j0;
                const a = j0 * grid.nx + i0, b = a + grid.nx;
                const d = (grid.d[a] * (1 - tx) + grid.d[a + 1] * tx) * (1 - ty) + (grid.d[b] * (1 - tx) + grid.d[b + 1] * tx) * ty;
                const w = (grid.w[a] * (1 - tx) + grid.w[a + 1] * tx) * (1 - ty) + (grid.w[b] * (1 - tx) + grid.w[b + 1] * tx) * ty;
                if (w <= 1e-6) return region.top;
                let t = d / w;
                if (t <= 0) t = 0; else if (t >= 1) t = 1;
                sampleSlope = Math.abs(region.h) * 6 * t * (1 - t) / w;
                return region.base + region.h * t * t * (3 - 2 * t);
            };

            const write = (row, fraction, sy, sz, kind, reg) => {
                const idx = row * W + c;
                if (cov1[idx] === 0) {
                    cov1[idx] = fraction; src1[idx] = sy; z1[idx] = sz; kind1[idx] = kind; reg1[idx] = reg;
                } else if (cov2[idx] === 0) {
                    cov2[idx] = fraction; src2[idx] = sy; z2[idx] = sz; kind2[idx] = kind; reg2[idx] = reg;
                } else {
                    cov2[idx] += fraction;
                }
            };

            const addLine = (type, o, reg, level) => {
                linePoints.push({ c, o, key: ((level + 1000000) * 1024 + (reg + 1)) * 8 + type });
            };

            // One segment of the column, from the previous sample (south) to (ny, nz) (north).
            const segment = (ny, nz, kind, reg, wall) => {
                const no = (ny - nz - viewY) * k;
                if (no < curMin) {
                    const bottom = po < curMin ? po : curMin;
                    const regDisplay = reg >= 0 ? displays[reg] : null;
                    if (po > curMin + 1e-3) {
                        // Comes out from behind nearer ground: a horizon line where ground was skipped.
                        const u = (curMin - no) / (po - no);
                        const emergeY = ny + u * (py - ny);
                        if (frontierY - emergeY > silhouetteGap) {
                            const owner = (reg >= 0 && (frontierReg < 0 || regions[reg].depth >= regions[frontierReg].depth)) ? reg : frontierReg;
                            if (owner >= 0 && displays[owner].rim) addLine(LINE_HORIZON, curMin, owner, 0);
                        }
                    } else if (wall !== lastWall) {
                        if (lastWall && lastReg >= 0 && displays[lastReg].walls) addLine(LINE_LIP, po, lastReg, 0);
                        else if (wall && reg >= 0 && displays[reg].walls) addLine(LINE_FOOT, po, reg, 0);
                    }
                    if (kind !== 0) {
                        const drawKind = wall && regDisplay && regDisplay.walls ? 2 : 1;
                        const span = po - no;
                        let rowTop = Math.floor(no);
                        let rowBottom = Math.ceil(bottom) - 1;
                        if (rowTop < 0) rowTop = 0;
                        if (rowBottom > H - 1) rowBottom = H - 1;
                        for (let row = rowTop; row <= rowBottom; row += 1) {
                            const lo = row > no ? row : no;
                            const hi = row + 1 < bottom ? row + 1 : bottom;
                            const fraction = hi - lo;
                            if (fraction <= 0) continue;
                            const u = span > 0 ? (po - (lo + hi) * 0.5) / span : 0;
                            write(row, fraction, py + u * (ny - py), pz + u * (nz - pz), drawKind, reg);
                        }
                        if (regDisplay && regDisplay.contours && !(wall && regDisplay.walls) && py !== ny) {
                            const step = contourStep[reg];
                            const ub = span > 0 ? (po - bottom) / span : 0;
                            const zb = pz + ub * (nz - pz);
                            const lowZ = Math.min(zb, nz), highZ = Math.max(zb, nz);
                            const first = Math.ceil(lowZ / step.interval);
                            const last = Math.floor(highZ / step.interval);
                            for (let m = first; m <= last && m - first < 64; m += 1) {
                                if (m === 0) continue;
                                const level = m * step.interval;
                                if (level === zb || level === nz) continue;
                                const u = (level - zb) / (nz - zb);
                                const major = Math.round(m * step.every) % (5 * step.every) === 0;
                                addLine(major ? LINE_CONTOUR_INDEX : LINE_CONTOUR, bottom + u * (no - bottom), reg, m);
                            }
                        }
                    }
                    curMin = no;
                    frontierY = ny;
                    frontierReg = reg;
                    lastWall = wall;
                    lastKind = kind;
                    lastReg = reg;
                }
                py = ny; pz = nz; po = no;
            };

            // Starting sample.
            {
                const region = regionAt(yStart);
                pz = region ? heightIn(region, grids[region.index], yStart) : 0;
                po = (yStart - pz - viewY) * k;
            }

            // A sheer drop at an outline is the wall of the deeper of the two regions it separates.
            const deeperOf = (a, b) => {
                if (a < 0) return b;
                if (b < 0) return a;
                return regions[a].depth >= regions[b].depth ? a : b;
            };
            let pieceReg = -1;
            {
                const startRegion = regionAt(yStart);
                pieceReg = startRegion ? startRegion.index : -1;
            }

            for (let b = 0; b < breaks.length - 1 && curMin > 0; b += 1) {
                const ySouth = breaks[b];
                const yNorth = breaks[b + 1];
                if (ySouth - yNorth <= 0) continue;
                const region = regionAt((ySouth + yNorth) * 0.5);
                const leftReg = pieceReg;
                pieceReg = region ? region.index : -1;
                if (!region) {
                    // Flat ground.
                    if (Math.abs(pz) * k > 0.25) {
                        segment(ySouth, 0, 1, deeperOf(leftReg, -1), true);
                    } else {
                        pz = 0; po = (ySouth - viewY) * k;
                    }
                    segment(yNorth, 0, 0, -1, false);
                    continue;
                }

                const grid = grids[region.index];
                const reg = region.index;
                // Entering the piece: a jump at the outline (a sheer wall), or a seamless join.
                const zEnter = heightIn(region, grid, ySouth);
                const slopeEnter = sampleSlope;
                if (Math.abs(zEnter - pz) * k > 0.25) {
                    segment(ySouth, zEnter, 1, deeperOf(leftReg, reg), true);
                } else {
                    pz = zEnter; po = (ySouth - zEnter - viewY) * k;
                }
                let prevSlope = slopeEnter;

                // Walk the piece one grid row at a time.
                let y = ySouth;
                while (y > yNorth && curMin > 0) {
                    const j = Math.floor((y - grid.y0) / grid.csy - 1e-9);
                    let rowNorth = grid.y0 + j * grid.csy;
                    if (!(rowNorth < y)) rowNorth = y - grid.csy;
                    const chunkNorth = Math.max(yNorth, rowNorth);
                    let i0 = Math.floor((x - grid.x0) / grid.csx);
                    if (i0 < 0) i0 = 0; else if (i0 > grid.nx - 2) i0 = grid.nx - 2;
                    let jj = j < 0 ? 0 : (j > grid.ny - 2 ? grid.ny - 2 : j);
                    const a = jj * grid.nx + i0, bIdx = a + grid.nx;
                    const flat = grid.flat[a] && grid.flat[a + 1] && grid.flat[bIdx] && grid.flat[bIdx + 1];
                    if (flat) {
                        // Extend over every following flat row: flat ground is one straight segment.
                        let runNorth = chunkNorth;
                        let jr = j - 1;
                        while (runNorth > yNorth && jr >= 0 && jr <= grid.ny - 2) {
                            const ra = jr * grid.nx + i0, rb = ra + grid.nx;
                            if (!(grid.flat[ra] && grid.flat[ra + 1] && grid.flat[rb] && grid.flat[rb + 1])) break;
                            runNorth = Math.max(yNorth, grid.y0 + jr * grid.csy);
                            jr -= 1;
                        }
                        segment(runNorth, region.top, 1, reg, false);
                        prevSlope = 0;
                        y = runNorth;
                        continue;
                    }
                    // Hidden for certain? Then skip the chunk without stepping through it.
                    const zMax = Math.max(region.base, region.top);
                    if ((chunkNorth - zMax - viewY) * k >= curMin) {
                        const zN = heightIn(region, grid, chunkNorth);
                        prevSlope = sampleSlope;
                        py = chunkNorth; pz = zN; po = (chunkNorth - zN - viewY) * k;
                        y = chunkNorth;
                        continue;
                    }
                    const steps = Math.max(1, Math.ceil((y - chunkNorth) * k));
                    const dy = (y - chunkNorth) / steps;
                    for (let s = 1; s <= steps; s += 1) {
                        const sy = s === steps ? chunkNorth : y - s * dy;
                        const sz = heightIn(region, grid, sy);
                        const slope = sampleSlope;
                        const segmentSlope = Math.abs(sz - pz) / Math.max(1e-9, py - sy);
                        const wall = slope > CLIFF_SLOPE || segmentSlope > CLIFF_SLOPE;
                        segment(sy, sz, 1, reg, wall);
                        prevSlope = slope;
                        if (curMin <= 0) break;
                    }
                    y = chunkNorth;
                }
            }
        }

        timings.scan = now() - timings.start;
        // Which ground rows the pixels show (plus the row below each, for interpolation).
        let minRow = Infinity, maxRow = -Infinity;
        for (let idx = 0; idx < size; idx += 1) {
            if (cov1[idx] > 0) {
                const r1 = (src1[idx] - viewY) * k - 0.5;
                if (r1 < minRow) minRow = r1;
                if (r1 > maxRow) maxRow = r1;
                if (cov2[idx] > 0) {
                    const r2 = (src2[idx] - viewY) * k - 0.5;
                    if (r2 < minRow) minRow = r2;
                    if (r2 > maxRow) maxRow = r2;
                }
            }
        }
        if (!Number.isFinite(minRow)) {
            return { canvas: document.createElement("canvas"), lines: linkLines(linePoints, 48 * scale * dpr, 16 * scale * dpr), scale };
        }
        const rowOrigin = Math.floor(minRow) - 1;
        const rowCount = Math.floor(maxRow) - rowOrigin + 3;
        const used = new Uint8Array(rowCount);
        const markRow = (sy) => {
            const r = Math.floor((sy - viewY) * k - 0.5) - rowOrigin;
            if (r >= 0 && r < rowCount) used[r] = 1;
            if (r + 1 >= 0 && r + 1 < rowCount) used[r + 1] = 1;
        };
        for (let idx = 0; idx < size; idx += 1) {
            if (cov1[idx] > 0) {
                markRow(src1[idx]);
                if (cov2[idx] > 0) markRow(src2[idx]);
            }
        }

        // Group the rows into bands and paint the flat ground (plus hachures and outlines) for each.
        const bands = [];
        const MAX_BAND_ROWS = 4096;
        let r = 0;
        while (r < rowCount) {
            if (!used[r]) { r += 1; continue; }
            let end = r;
            let gap = 0;
            let scan = r;
            while (scan < rowCount && scan - r < MAX_BAND_ROWS) {
                if (used[scan]) { end = scan; gap = 0; }
                else if (++gap > 48) break;
                scan += 1;
            }
            bands.push({ r0: rowOrigin + r, rows: end - r + 1 });
            r = end + 1;
        }
        let totalRows = 0;
        bands.forEach(band => { totalRows += band.rows; });
        if (totalRows > H * 8 && scale === 1 && !options.exporting) {
            return computeOverlay(options, model, displays, 0.5);
        }

        const rowBand = new Int32Array(rowCount).fill(-1);
        bands.forEach((band, index) => {
            const bandViewY = viewY + band.r0 / k;
            const canvas = document.createElement("canvas");
            canvas.width = W;
            canvas.height = band.rows;
            const bctx = canvas.getContext("2d", { willReadFrequently: true });
            options.paintGround(bctx, W, band.rows, viewX, bandViewY, k);
            bctx.setTransform(k, 0, 0, k, -viewX * k, -bandViewY * k);
            drawGroundInk(bctx, model, displays, k, dpr * scale, {
                minX: viewX, maxX: viewX + W / k, minY: bandViewY, maxY: bandViewY + band.rows / k
            }, true);
            band.pixels = bctx.getImageData(0, 0, W, band.rows).data;
            for (let q = 0; q < band.rows; q += 1) {
                const rr = band.r0 - rowOrigin + q;
                if (rr >= 0 && rr < rowCount) rowBand[rr] = index;
            }
        });

        timings.bands = now() - timings.start;
        timings.bandRows = totalRows;
        // Compose the overlay.
        const overlay = document.createElement("canvas");
        overlay.width = W;
        overlay.height = H;
        const octx = overlay.getContext("2d");
        const image = octx.createImageData(W, H);
        const out = image.data;
        const color = [0, 0, 0];
        const ground = [0, 0, 0];
        const bandPixels = bands.map(band => band.pixels);
        const bandRow0 = bands.map(band => band.r0);

        // Ground colour for a pixel showing ground y = sy in column c (vertical interpolation).
        const sampleGround = (c, sy, target) => {
            const fr = (sy - viewY) * k - 0.5;
            const r0 = Math.floor(fr);
            const t = fr - r0;
            const rr0 = r0 - rowOrigin;
            const b0 = rr0 >= 0 && rr0 < rowCount ? rowBand[rr0] : -1;
            const b1 = rr0 + 1 >= 0 && rr0 + 1 < rowCount ? rowBand[rr0 + 1] : -1;
            if (b0 >= 0 && b1 >= 0) {
                const p0 = ((r0 - bandRow0[b0]) * W + c) * 4;
                const p1 = ((r0 + 1 - bandRow0[b1]) * W + c) * 4;
                const x0 = bandPixels[b0], x1 = bandPixels[b1];
                target[0] = x0[p0] + (x1[p1] - x0[p0]) * t;
                target[1] = x0[p0 + 1] + (x1[p1 + 1] - x0[p0 + 1]) * t;
                target[2] = x0[p0 + 2] + (x1[p1 + 2] - x0[p0 + 2]) * t;
            } else if (b0 >= 0 || b1 >= 0) {
                const band = b0 >= 0 ? b0 : b1;
                const row = b0 >= 0 ? r0 : r0 + 1;
                const p = ((row - bandRow0[band]) * W + c) * 4;
                const px = bandPixels[band];
                target[0] = px[p]; target[1] = px[p + 1]; target[2] = px[p + 2];
            } else {
                target[0] = ROCK[0]; target[1] = ROCK[1]; target[2] = ROCK[2];
            }
        };

        const wallStep = worldStep(6 * dpr * scale, k);
        const wallTextures = displays.map(display => display.wallStyle ? getWallTexture(display.wallStyle) : null);

        // Each region's walls take one flat tone from the average ground around them (sampling
        // per pixel would streak, picking up the outline ink and texture detail).
        const tint = new Float64Array(R * 4);
        for (let idx = 0; idx < size; idx += 1) {
            if (kind1[idx] !== 2 || cov1[idx] <= 0) continue;
            const reg = reg1[idx];
            if (reg < 0) continue;
            sampleGround(idx % W, src1[idx], ground);
            tint[reg * 4] += ground[0]; tint[reg * 4 + 1] += ground[1]; tint[reg * 4 + 2] += ground[2]; tint[reg * 4 + 3] += 1;
        }
        const wallTone = regions.map((region, i) => {
            const count = tint[i * 4 + 3];
            const base = count > 0 ? [tint[i * 4] / count, tint[i * 4 + 1] / count, tint[i * 4 + 2] / count] : ROCK;
            return [base[0] * 0.4 + ROCK[0] * 0.6, base[1] * 0.4 + ROCK[1] * 0.6, base[2] * 0.4 + ROCK[2] * 0.6];
        });

        // The inked cliff's strokes per screen column: which stroke, how far from its centre.
        const strokeIndex = new Int32Array(W);
        const strokeDistance = new Float32Array(W);
        const strokeLength = new Float32Array(W);
        const strokeOffset = new Float32Array(W);
        for (let c = 0; c < W; c += 1) {
            const ux = (viewX + (c + 0.5) / k) / wallStep;
            const column = Math.floor(ux);
            const center = 0.5 + (hash2(column, 17) - 0.5) * 0.5;
            strokeIndex[c] = column;
            strokeDistance[c] = Math.abs(ux - column - center) * wallStep * k;
            strokeLength[c] = wallStep * (2.5 + hash2(column, 29) * 3);
            strokeOffset[c] = hash2(column, 41);
        }
        const strokeHalf = 0.45 * dpr * scale;
        const strokeVary = 0.35 * dpr * scale;

        const wallColor = (c, z, reg, target) => {
            const texture = reg >= 0 ? wallTextures[reg] : null;
            if (texture) {
                const xw = viewX + (c + 0.5) / k;
                const tw = texture.data.width, th = texture.data.height;
                let u = Math.floor((xw / texture.tileMeters) * tw) % tw;
                let v = Math.floor((-z / texture.tileMeters) * th) % th;
                if (u < 0) u += tw;
                if (v < 0) v += th;
                const p = (v * tw + u) * 4;
                target[0] = texture.data.pixels[p]; target[1] = texture.data.pixels[p + 1]; target[2] = texture.data.pixels[p + 2];
                return;
            }
            // Inked cliff: a flat rock tone taken from the ground, with broken vertical strokes.
            const tone = reg >= 0 ? wallTone[reg] : ROCK;
            let r = tone[0], g = tone[1], b = tone[2];
            const distancePx = strokeDistance[c];
            if (distancePx < strokeHalf + strokeVary + 0.5) {
                const along = z / strokeLength[c] + strokeOffset[c];
                const piece = Math.floor(along);
                const inPiece = along - piece;
                if (inPiece > 0.12 && inPiece < 0.88 && hash2(strokeIndex[c], piece) > 0.3) {
                    const half = strokeHalf + hash2(strokeIndex[c], piece + 7) * strokeVary;
                    let coverage = half + 0.5 - distancePx;
                    coverage = (coverage < 0 ? 0 : (coverage > 1 ? 1 : coverage)) * 0.75;
                    r += (INK[0] - r) * coverage; g += (INK[1] - g) * coverage; b += (INK[2] - b) * coverage;
                }
            }
            target[0] = r; target[1] = g; target[2] = b;
        };

        const isWallAt = (c, row) => c >= 0 && c < W && row >= 0 && row < H
            && kind1[row * W + c] === 2 && cov1[row * W + c] > 0.5;

        for (let row = 0; row < H; row += 1) {
            for (let c = 0; c < W; c += 1) {
                const idx = row * W + c;
                const a1 = cov1[idx];
                if (a1 <= 0) continue;
                const a2 = cov2[idx];
                const k1 = kind1[idx];
                if (k1 === 2) wallColor(c, z1[idx], reg1[idx], color);
                else sampleGround(c, src1[idx], color);
                let rr = color[0] * a1, gg = color[1] * a1, bb = color[2] * a1;
                let total = a1;
                if (a2 > 0) {
                    if (kind2[idx] === 2) wallColor(c, z2[idx], reg2[idx], color);
                    else sampleGround(c, src2[idx], color);
                    rr += color[0] * a2; gg += color[1] * a2; bb += color[2] * a2;
                    total += a2;
                }
                // Ink the sides of wall faces (vertical edges the column scan can't see as lines).
                if (k1 === 2 && isWallAt(c, row - 2) && isWallAt(c, row + 2)
                    && ((!isWallAt(c - 1, row) && !isWallAt(c - 1, row - 2) && !isWallAt(c - 1, row + 2))
                        || (!isWallAt(c + 1, row) && !isWallAt(c + 1, row - 2) && !isWallAt(c + 1, row + 2)))) {
                    const reg = reg1[idx];
                    if (reg >= 0 && displays[reg].walls) {
                        rr = rr * 0.3 + INK[0] * 0.7 * total;
                        gg = gg * 0.3 + INK[1] * 0.7 * total;
                        bb = bb * 0.3 + INK[2] * 0.7 * total;
                    }
                }
                const p = idx * 4;
                out[p] = rr / total;
                out[p + 1] = gg / total;
                out[p + 2] = bb / total;
                out[p + 3] = (total > 1 ? 1 : total) * 255;
            }
        }
        octx.putImageData(image, 0, 0);
        timings.compose = now() - timings.start;

        return { canvas: overlay, lines: linkLines(linePoints, 48 * scale * dpr, 16 * scale * dpr), scale };
    };

    window.inkAndRealmTerrain = {
        isElevation,
        getModel,
        render,
        heightAt: (model, x, y) => model ? model.cachedHeightAt(x, y) : 0,
        slopeWidth,
        timings: () => lastTimings,
        clearCache: (canvasId) => { if (canvasId) overlayCache.delete(canvasId); else overlayCache.clear(); }
    };
})();
