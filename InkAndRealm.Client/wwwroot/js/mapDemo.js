// Map rendering. World units are meters: zoom = CSS pixels per meter.
//
// Placed objects and land textures are drawn from the asset registry (assetRegistry.js,
// wwwroot/assets/registry.json, see ASSET_GUIDE.md). The images and procedural shapes declared
// below are FALLBACKS, drawn only while the registry or an image is still loading, or if the
// registry fails to load. They are drawn at the placeholders' natural size in meters.

// Shadow-layer opacity. tools/assets/lib/review.mjs uses the same value; change both together.
const ASSET_SHADOW_ALPHA = 0.35;

// Fallback sizes in meters (match the v0 placeholders in the registry).
const FALLBACK_TREE_HEIGHT_M = 15;
const FALLBACK_HOUSE_HEIGHT_M = 10;
const FALLBACK_CHARACTER_FRAME_M = 4.8;
const FALLBACK_SHAPE_SCALE = 0.5;   // procedural tree/house shapes were ~26 units tall
const FALLBACK_TEXTURE_TILE_M = 16;

// Fallback lookups are keyed "Oak", "Villager"...; stored style ids are now "oak", "villager".
const findFallbackKey = (map, styleKey) => {
    const wanted = String(styleKey || "").toLowerCase();
    return Object.keys(map).find(key => key.toLowerCase() === wanted) || null;
};

// Identifies everything the flat ground paint depends on, so the elevation overlay (terrain.js)
// can be reused across frames where only objects or handles changed.
const groundKeyOf = (() => {
    const f32 = new Float32Array(1);
    const u32 = new Uint32Array(f32.buffer);
    return (renderState, bgColor, showGrid, mapWidth, mapHeight, mapStyle) => {
        let h = 2166136261;
        const mix = (v) => { h ^= v; h = Math.imul(h, 16777619); };
        const mixNumber = (n) => { f32[0] = Number.isFinite(n) ? n : 0; mix(u32[0]); };
        const mixString = (s) => { const text = String(s || ""); for (let i = 0; i < text.length; i += 1) mix(text.charCodeAt(i)); mix(0); };
        const polygons = renderState && Array.isArray(renderState.areaPolygons) ? renderState.areaPolygons : [];
        let count = 0;
        polygons.forEach(polygon => {
            if (!polygon || !Array.isArray(polygon.points)) return;
            if (window.inkAndRealmTerrain && window.inkAndRealmTerrain.isElevation(polygon)) return;
            count += 1;
            mixString(polygon.featureType);
            mixString(polygon.style);
            mixNumber(polygon.layerIndex);
            mix(polygon.useCurves === false ? 0 : 1);
            polygon.points.forEach(point => { mixNumber(point.x); mixNumber(point.y); });
        });
        const fallbacks = [landPlainsTexReady, landForestTexReady, landDesertTexReady].map(ready => ready ? 1 : 0).join("");
        return [h >>> 0, count, bgColor, showGrid ? 1 : 0, mapWidth, mapHeight, mapStyle, fallbacks].join(":");
    };
})();

// Last render state per canvas, so a canvas can be redrawn when an asset image finishes loading.
const lastRenderStates = new Map();
if (window.inkAndRealmAssets) {
    window.inkAndRealmAssets.onChange(() => {
        lastRenderStates.forEach((state, canvasId) => {
            if (document.getElementById(canvasId)) {
                window.inkAndRealmDemo.drawMap(canvasId, state);
            } else {
                lastRenderStates.delete(canvasId);
            }
        });
    });
}

const treeImages = {
    Oak:   new Image(),
    Pine:  new Image(),
    Birch: new Image(),
    Palm:  new Image()
};
const treeImageReady = { Oak: false, Pine: false, Birch: false, Palm: false };
treeImages.Oak.onload   = () => { treeImageReady.Oak   = true; };
treeImages.Pine.onload  = () => { treeImageReady.Pine  = true; };
treeImages.Birch.onload = () => { treeImageReady.Birch = true; };
treeImages.Palm.onload  = () => { treeImageReady.Palm  = true; };
treeImages.Oak.src   = "/assets/vendor/summer-set/tree_1.png";
treeImages.Pine.src  = "/assets/vendor/summer-set/tree_4.png";
treeImages.Birch.src = "/assets/vendor/summer-set/tree_7.png";
treeImages.Palm.src  = "/assets/vendor/summer-set/tree_14.png";

const characterSpriteNames = ["Villager", "Noble", "Peasant", "Princess", "Worker", "Queen"];
const characterImages = {};
const characterImageReady = {};
characterImages["Villager"]  = new Image(); characterImages["Villager"].src  = "/assets/vendor/minifolks-villagers/outline/MiniVillagerMan.png";
characterImages["Noble"]     = new Image(); characterImages["Noble"].src     = "/assets/vendor/minifolks-villagers/outline/MiniNobleMan.png";
characterImages["Peasant"]   = new Image(); characterImages["Peasant"].src   = "/assets/vendor/minifolks-villagers/outline/MiniPeasant.png";
characterImages["Princess"]  = new Image(); characterImages["Princess"].src  = "/assets/vendor/minifolks-villagers/outline/MiniPrincess.png";
characterImages["Worker"]    = new Image(); characterImages["Worker"].src    = "/assets/vendor/minifolks-villagers/outline/MiniWorker.png";
characterImages["Queen"]     = new Image(); characterImages["Queen"].src     = "/assets/vendor/minifolks-villagers/outline/MiniQueen.png";
characterSpriteNames.forEach(key => {
    characterImageReady[key] = false;
    characterImages[key].onload = () => { characterImageReady[key] = true; };
});

const buildingImage = new Image();
let buildingImageReady = false;
buildingImage.onload = () => { buildingImageReady = true; };
buildingImage.onerror = () => { buildingImageReady = false; };
buildingImage.src = "/assets/vendor/summer-set/building_2.png";

const landPlainsTex = new Image();
let landPlainsTexReady = false;
landPlainsTex.onload = () => { landPlainsTexReady = true; };
landPlainsTex.src = "/assets/vendor/summer-set/land_6.png";

const landForestTex = new Image();
let landForestTexReady = false;
landForestTex.onload = () => { landForestTexReady = true; };
landForestTex.src = "/assets/vendor/summer-set/road_5.png";

const landDesertTex = new Image();
let landDesertTexReady = false;
landDesertTex.onload = () => { landDesertTexReady = true; };
landDesertTex.src = "/assets/vendor/summer-set/road_18.png";

window.inkAndRealmDemo = {
    drawMap: (canvasId, renderState) => {
        const canvas = document.getElementById(canvasId);
        if (!canvas) {
            return;
        }
        lastRenderStates.set(canvasId, renderState);

        const assets = window.inkAndRealmAssets || null;
        const ctx = canvas.getContext("2d");
        const getNumber = (value, fallback) => (Number.isFinite(value) ? value : fallback);
        const getFeatureScale = (feature) => {
            const raw = feature && Number.isFinite(feature.size) ? feature.size : 1;
            return raw > 0 ? raw : 1;
        };
        const viewState = renderState && renderState.viewState ? renderState.viewState : null;
        // Zoom = CSS pixels per meter. Limits are enforced by the pages (InkAndRealm.Shared/MapScale.cs).
        const zoom = viewState ? Math.max(1e-7, getNumber(viewState.zoom, 1)) : 1;
        const viewX = viewState ? getNumber(viewState.viewX, 0) : 0;
        const viewY = viewState ? getNumber(viewState.viewY, 0) : 0;
        const mapWidth = viewState ? getNumber(viewState.mapWidth, canvas.width) : canvas.width;
        const mapHeight = viewState ? getNumber(viewState.mapHeight, canvas.height) : canvas.height;
        // Canvases sized by syncCanvasSize carry their device-pixel ratio; everything else
        // (thumbnails, exports) draws 1:1 exactly as before.
        const dpr = parseFloat(canvas.dataset.dpr) || 1;
        const deskColor = canvas.dataset.desk || "#0c0e13";

        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.fillStyle = deskColor;
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        ctx.setTransform(zoom * dpr, 0, 0, zoom * dpr, -viewX * zoom * dpr, -viewY * zoom * dpr);

        // The map is a sheet lying on the desk: give it a soft drop shadow when the
        // viewport extends past its edges.
        if (viewX < 0 || viewY < 0 || (viewX + canvas.width / (zoom * dpr)) > mapWidth || (viewY + canvas.height / (zoom * dpr)) > mapHeight) {
            ctx.save();
            ctx.shadowColor = "rgba(0, 0, 0, 0.55)";
            ctx.shadowBlur = 28 * dpr;
            ctx.shadowOffsetY = 10 * dpr;
            ctx.fillStyle = "#000";
            ctx.fillRect(0, 0, mapWidth, mapHeight);
            ctx.restore();
        }

        const mapStyle = (renderState && renderState.mapStyle) ? renderState.mapStyle : "FullColor";
        const isParchment = mapStyle === "Parchment";

        canvas.style.transition = "filter 0.4s ease";
        canvas.style.filter = isParchment
            ? "sepia(50%) saturate(70%) brightness(110%) contrast(108%)"
            : "";

        const bgColor = isParchment ? "#d4bc8c"
            : (renderState && renderState.backgroundColor) ? renderState.backgroundColor : "#b8d4e8";
        const showGrid = !(renderState && renderState.showGrid === false);

        // Elevation (terrain.js): raised and lowered ground. Without regions everything below
        // draws exactly as flat ground.
        const terrain = window.inkAndRealmTerrain || null;
        const terrainModel = terrain && renderState ? terrain.getModel(renderState.areaPolygons) : null;
        const groundZ = (x, y) => terrainModel ? terrain.heightAt(terrainModel, x, y) : 0;
        // Where a ground point is drawn: 1:1 vertical scale, so height z moves it z meters up.
        const projectPoint = (point) => terrainModel
            ? { x: point.x, y: point.y - groundZ(point.x, point.y) }
            : point;
        // A polyline over the ground, split so it follows raised and lowered ground.
        const projectPath = (points, closed) => {
            if (!terrainModel || !Array.isArray(points)) {
                return points;
            }
            const result = [];
            const count = points.length;
            const segments = closed ? count : count - 1;
            for (let i = 0; i < segments; i += 1) {
                const a = points[i];
                const b = points[(i + 1) % count];
                const lengthPx = Math.hypot(b.x - a.x, b.y - a.y) * zoom;
                const steps = Math.max(1, Math.min(64, Math.ceil(lengthPx / 6)));
                for (let s = 0; s < steps; s += 1) {
                    const t = s / steps;
                    result.push(projectPoint({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }));
                }
            }
            if (!closed && count > 0) {
                result.push(projectPoint(points[count - 1]));
            }
            return result;
        };
        // Outlines being drawn follow the ground, except title areas, which stay flat like titles.
        const previewPath = (polygon, closed) => polygon.featureType === "Title"
            ? polygon.points
            : projectPath(polygon.points, closed);
        // An elevation region's outline lies on the ground it sits on (its parent's top, or 0).
        const elevationBaseOf = (polygon) => {
            if (!terrainModel || !polygon) {
                return 0;
            }
            const points = polygon.points || [];
            const region = terrainModel.regions.find(r => polygon.id
                ? r.id === polygon.id
                : (points.length === r.n && r.xs[0] === points[0].x && r.ys[0] === points[0].y));
            if (region) {
                return region.base;
            }
            return points.length > 0 ? groundZ(points[0].x, points[0].y) : 0;
        };

        // Offscreen layer canvases match the visible canvas (never the whole map, which can be
        // thousands of kilometers) and use the same world transform.
        const createViewportLayer = () => {
            const layerCanvas = document.createElement("canvas");
            layerCanvas.width = canvas.width;
            layerCanvas.height = canvas.height;
            const layerCtx = layerCanvas.getContext("2d");
            if (layerCtx) {
                layerCtx.setTransform(zoom * dpr, 0, 0, zoom * dpr, -viewX * zoom * dpr, -viewY * zoom * dpr);
            }
            return { layerCanvas, layerCtx };
        };
        const compositeViewportLayer = (layerCanvas, alpha) => {
            ctx.save();
            ctx.setTransform(1, 0, 0, 1, 0, 0);
            ctx.globalAlpha = alpha;
            ctx.drawImage(layerCanvas, 0, 0);
            ctx.restore();
        };

        const getLayerColor = (featureType) => {
            switch (featureType) {
                case "Water":
                    return "#7fb7d9";
                case "Tree":
                    return "#9bc97c";
                case "House":
                    return "#d6c2a4";
                case "Land":
                    return "#d9c5a1";
                default:
                    return "#c9d8b6";
            }
        };

        const drawSmoothPolygon = (targetCtx, points, color, alpha = 1, strokeColor = null) => {
            if (!Array.isArray(points) || points.length < 3) {
                return;
            }

            const getMidpoint = (left, right) => ({
                x: (left.x + right.x) / 2,
                y: (left.y + right.y) / 2
            });

            targetCtx.save();
            targetCtx.globalAlpha = alpha;
            targetCtx.fillStyle = color;
            if (strokeColor) {
                targetCtx.strokeStyle = strokeColor;
                targetCtx.lineWidth = 1 / zoom;
            }

            const last = points[points.length - 1];
            const first = points[0];
            const start = getMidpoint(last, first);

            targetCtx.beginPath();
            targetCtx.moveTo(start.x, start.y);

            for (let i = 0; i < points.length; i += 1) {
                const current = points[i];
                const next = points[(i + 1) % points.length];
                const mid = getMidpoint(current, next);
                targetCtx.quadraticCurveTo(current.x, current.y, mid.x, mid.y);
            }

            targetCtx.closePath();
            targetCtx.fill();
            if (strokeColor) {
                targetCtx.stroke();
            }
            targetCtx.restore();
        };

        const drawPolygon = (targetCtx, points, color, alpha = 1, strokeColor = null) => {
            if (!Array.isArray(points) || points.length < 3) {
                return;
            }

            targetCtx.save();
            targetCtx.globalAlpha = alpha;
            targetCtx.fillStyle = color;
            if (strokeColor) {
                targetCtx.strokeStyle = strokeColor;
                targetCtx.lineWidth = 1 / zoom;
            }

            targetCtx.beginPath();
            targetCtx.moveTo(points[0].x, points[0].y);
            for (let i = 1; i < points.length; i += 1) {
                targetCtx.lineTo(points[i].x, points[i].y);
            }
            targetCtx.closePath();
            targetCtx.fill();
            if (strokeColor) {
                targetCtx.stroke();
            }
            targetCtx.restore();
        };

        // Repeating fill for a registry ground texture (kind "texture"): one tile covers texture.tileMeters
        // on the map. Returns null until the registry and the image have loaded, so callers keep a fallback.
        const getRegistryTexturePattern = (targetCtx, typeId, style) => {
            const resolved = assets ? assets.resolve(typeId, style) : null;
            if (!resolved || !resolved.entry.texture) {
                return null;
            }
            const texImg = assets.image(resolved.entry.texture.url);
            if (!texImg || !(texImg.naturalWidth > 0)) {
                return null;
            }
            const pattern = targetCtx.createPattern(texImg, "repeat");
            if (pattern && typeof DOMMatrix !== "undefined") {
                const tileScale = resolved.entry.texture.tileMeters / texImg.naturalWidth;
                pattern.setTransform(new DOMMatrix().scale(tileScale, tileScale));
            }
            return pattern;
        };

        const drawLandPolygon = (targetCtx, points, color, alpha = 1, strokeColor = null, style = null) => {
            if (!Array.isArray(points) || points.length < 3) {
                return;
            }

            // Registry texture first: one tile covers texture.tileMeters on the map.
            let texImg = null;
            let tileMeters = FALLBACK_TEXTURE_TILE_M;
            const resolvedLand = (style && assets) ? assets.resolve("land", style) : null;
            if (resolvedLand && resolvedLand.entry.texture) {
                texImg = assets.image(resolvedLand.entry.texture.url);
                tileMeters = resolvedLand.entry.texture.tileMeters;
            }
            if (!texImg) {
                const fallbackStyle = String(style || "").toLowerCase();
                if (fallbackStyle === "plains" && landPlainsTexReady) texImg = landPlainsTex;
                else if (fallbackStyle === "forest" && landForestTexReady) texImg = landForestTex;
                else if (fallbackStyle === "desert" && landDesertTexReady) texImg = landDesertTex;
            }

            targetCtx.save();
            targetCtx.globalAlpha = alpha;

            targetCtx.beginPath();
            targetCtx.moveTo(points[0].x, points[0].y);
            for (let i = 1; i < points.length; i += 1) {
                targetCtx.lineTo(points[i].x, points[i].y);
            }
            targetCtx.closePath();

            if (texImg) {
                const pattern = targetCtx.createPattern(texImg, "repeat");
                if (pattern && texImg.naturalWidth > 0 && typeof DOMMatrix !== "undefined") {
                    const tileScale = tileMeters / texImg.naturalWidth;
                    pattern.setTransform(new DOMMatrix().scale(tileScale, tileScale));
                }
                targetCtx.fillStyle = pattern || color;
            } else {
                targetCtx.fillStyle = color;
            }
            targetCtx.fill();

            if (strokeColor) {
                targetCtx.strokeStyle = strokeColor;
                targetCtx.lineWidth = 1 / zoom;
                targetCtx.stroke();
            }

            targetCtx.restore();
        };

        const drawPolygonHandles = (targetCtx, points, selectedIndex = null) => {
            if (!Array.isArray(points) || points.length === 0) {
                return;
            }

            const handleRadius = 5 / zoom;
            points.forEach((point, index) => {
                targetCtx.beginPath();
                targetCtx.fillStyle = index === selectedIndex ? "#f6c343" : "#f7f4ef";
                targetCtx.strokeStyle = "#2b3a4a";
                targetCtx.lineWidth = 1 / zoom;
                targetCtx.arc(point.x, point.y, handleRadius, 0, Math.PI * 2);
                targetCtx.fill();
                targetCtx.stroke();
            });
        };

        const drawPolygonEdgeHandles = (targetCtx, points, activeEdgeIndex = null) => {
            if (!Array.isArray(points) || points.length < 2) {
                return;
            }

            const handleRadius = 4 / zoom;
            points.forEach((point, index) => {
                const next = points[(index + 1) % points.length];
                const midX = (point.x + next.x) / 2;
                const midY = (point.y + next.y) / 2;
                targetCtx.beginPath();
                targetCtx.fillStyle = index === activeEdgeIndex ? "#ffd28a" : "#d8e4ef";
                targetCtx.strokeStyle = "#2b3a4a";
                targetCtx.lineWidth = 1 / zoom;
                targetCtx.arc(midX, midY, handleRadius, 0, Math.PI * 2);
                targetCtx.fill();
                targetCtx.stroke();
            });
        };

        const getPolygonCentroid = (points) => {
            if (!Array.isArray(points) || points.length === 0) {
                return null;
            }

            if (points.length === 1) {
                return { x: points[0].x, y: points[0].y };
            }

            let area = 0;
            let cx = 0;
            let cy = 0;

            for (let i = 0; i < points.length; i += 1) {
                const j = (i + 1) % points.length;
                const p1 = points[i];
                const p2 = points[j];
                const cross = (p1.x * p2.y) - (p2.x * p1.y);
                area += cross;
                cx += (p1.x + p2.x) * cross;
                cy += (p1.y + p2.y) * cross;
            }

            area *= 0.5;
            if (Math.abs(area) < 0.001) {
                const sum = points.reduce((acc, point) => ({
                    x: acc.x + point.x,
                    y: acc.y + point.y
                }), { x: 0, y: 0 });
                return {
                    x: sum.x / points.length,
                    y: sum.y / points.length
                };
            }

            const factor = 1 / (6 * area);
            return { x: cx * factor, y: cy * factor };
        };

        const drawPolygonCenterHandle = (targetCtx, points, isActive = false) => {
            const center = getPolygonCentroid(points);
            if (!center) {
                return;
            }

            const handleRadius = 7 / zoom;
            targetCtx.save();
            targetCtx.fillStyle = isActive ? "#f6c343" : "#9fc2de";
            targetCtx.strokeStyle = "#2f5d89";
            targetCtx.lineWidth = 1.5 / zoom;
            targetCtx.beginPath();
            targetCtx.arc(center.x, center.y, handleRadius, 0, Math.PI * 2);
            targetCtx.fill();
            targetCtx.stroke();
            targetCtx.restore();
        };

        const drawPointEditHandle = (targetCtx, feature) => {
            if (!feature || !Number.isFinite(feature.x) || !Number.isFinite(feature.y)) {
                return;
            }

            const handleRadius = 10 / zoom;
            targetCtx.save();
            targetCtx.fillStyle = "rgba(111, 174, 211, 0.2)";
            targetCtx.strokeStyle = "#2f5d89";
            targetCtx.lineWidth = 2 / zoom;
            targetCtx.beginPath();
            targetCtx.arc(feature.x, feature.y, handleRadius, 0, Math.PI * 2);
            targetCtx.fill();
            targetCtx.stroke();
            targetCtx.restore();
        };

        const drawTitles = (titles) => {
            if (!Array.isArray(titles) || titles.length === 0) {
                return;
            }

            ctx.save();
            ctx.textAlign = "center";
            ctx.textBaseline = "bottom";
            // Titles keep a constant size on screen (16 px x their size), whatever the zoom.
            ctx.font = `${16 / zoom}px 'Segoe UI', sans-serif`;

            titles.forEach(title => {
                if (!title || !title.name) {
                    return;
                }

                const sizeScale = Number.isFinite(title.size) ? title.size : 1;
                const fontSize = Math.max(8, 16 * sizeScale) / zoom;
                ctx.font = `${fontSize}px 'Segoe UI', sans-serif`;
                ctx.lineWidth = 3 / zoom;
                ctx.strokeStyle = "rgba(255, 255, 255, 0.8)";
                ctx.fillStyle = "#2b3a4a";
                ctx.strokeText(title.name, title.x, title.y);
                ctx.fillText(title.name, title.x, title.y);
            });

            ctx.restore();
        };

        const drawTitleOutlines = (titles) => {
            if (!Array.isArray(titles) || titles.length === 0) {
                return;
            }

            ctx.save();
            ctx.strokeStyle = "rgba(43, 58, 74, 0.35)";
            ctx.lineWidth = 1 / zoom;
            ctx.setLineDash([6 / zoom, 4 / zoom]);

            titles.forEach(title => {
                const points = title && Array.isArray(title.points) ? title.points : null;
                if (!points || points.length < 3) {
                    return;
                }

                ctx.beginPath();
                ctx.moveTo(points[0].x, points[0].y);
                for (let i = 1; i < points.length; i += 1) {
                    ctx.lineTo(points[i].x, points[i].y);
                }
                ctx.closePath();
                ctx.stroke();
            });

            ctx.restore();
        };

        const drawBrushCursor = (targetCtx, brushPreview) => {
            if (!brushPreview || !Number.isFinite(brushPreview.x) || !Number.isFinite(brushPreview.y)) {
                return;
            }

            const radius = Number.isFinite(brushPreview.radius) ? brushPreview.radius : 0;
            if (radius <= 0) {
                return;
            }

            targetCtx.save();
            targetCtx.globalAlpha = brushPreview.isActive ? 0.35 : 0.25;
            targetCtx.fillStyle = "rgba(111, 174, 211, 0.2)";
            targetCtx.strokeStyle = "#2f5d89";
            targetCtx.lineWidth = 2 / zoom;
            targetCtx.setLineDash([5 / zoom, 4 / zoom]);
            targetCtx.beginPath();
            targetCtx.arc(brushPreview.x, brushPreview.y, radius, 0, Math.PI * 2);
            targetCtx.fill();
            targetCtx.stroke();
            targetCtx.restore();
        };

        const drawTree = (x, y, canopyColor, trunkColor, outlineColor) => {
            ctx.fillStyle = trunkColor;
            ctx.fillRect(x - 3, y + 6, 6, 10);

            ctx.beginPath();
            ctx.fillStyle = canopyColor;
            ctx.arc(x, y, 10, 0, Math.PI * 2);
            ctx.fill();

            if (outlineColor) {
                ctx.strokeStyle = outlineColor;
                ctx.beginPath();
                ctx.arc(x, y, 12, 0, Math.PI * 2);
                ctx.stroke();
            }
        };

        const drawPalm = (x, y, canopyColor, trunkColor, outlineColor) => {
            ctx.fillStyle = trunkColor;
            ctx.fillRect(x - 2, y + 2, 4, 16);

            ctx.strokeStyle = canopyColor;
            ctx.lineWidth = 3;
            ctx.lineCap = "round";
            ctx.beginPath();
            ctx.moveTo(x, y + 2);
            ctx.lineTo(x - 12, y - 6);
            ctx.moveTo(x, y + 2);
            ctx.lineTo(x - 4, y - 10);
            ctx.moveTo(x, y + 2);
            ctx.lineTo(x + 4, y - 10);
            ctx.moveTo(x, y + 2);
            ctx.lineTo(x + 12, y - 6);
            ctx.stroke();

            if (outlineColor) {
                ctx.strokeStyle = outlineColor;
                ctx.lineWidth = 1;
                ctx.beginPath();
                ctx.arc(x, y - 2, 12, 0, Math.PI * 2);
                ctx.stroke();
            }
        };

        const drawTilesetTree = (x, y, styleKey, isStaged) => {
            const key = findFallbackKey(treeImages, styleKey) || "Oak";
            if (!treeImageReady[key]) {
                return false;
            }

            const img = treeImages[key];
            const targetHeight = FALLBACK_TREE_HEIGHT_M;
            const scale = targetHeight / img.naturalHeight;
            const targetWidth = img.naturalWidth * scale;

            ctx.save();
            ctx.globalAlpha = 1;
            ctx.imageSmoothingEnabled = true;
            ctx.drawImage(
                img,
                x - targetWidth * 0.5,
                y - targetHeight,
                targetWidth,
                targetHeight
            );
            ctx.restore();

            return true;
        };

        const treeStylePalette = {
            Oak: { canopy: "#4a8f5a", trunk: "#5c4b32", outline: null },
            Pine: { canopy: "#3b7a4a", trunk: "#4c3c2a", outline: null },
            Birch: { canopy: "#6aa84f", trunk: "#c9c0b0", outline: null },
            Palm: { canopy: "#6f9f4a", trunk: "#7a5a3a", outline: null }
        };

        const getTreePalette = (styleKey) => {
            return treeStylePalette[findFallbackKey(treeStylePalette, styleKey)] || treeStylePalette.Oak;
        };

        const drawHouse = (x, y, baseColor, roofColor, outlineColor) => {
            if (buildingImageReady) {
                const targetHeight = FALLBACK_HOUSE_HEIGHT_M;
                const scale = targetHeight / buildingImage.naturalHeight;
                const targetWidth = buildingImage.naturalWidth * scale;

                ctx.save();
                ctx.globalAlpha = 1;
                ctx.imageSmoothingEnabled = true;
                ctx.drawImage(
                    buildingImage,
                    x - targetWidth * 0.5,
                    y - targetHeight,
                    targetWidth,
                    targetHeight
                );
                ctx.restore();
                return;
            }

            // Procedural shape, scaled from its original ~26-unit size to meters.
            ctx.save();
            ctx.translate(x, y);
            ctx.scale(FALLBACK_SHAPE_SCALE, FALLBACK_SHAPE_SCALE);
            ctx.translate(-x, -y);
            ctx.fillStyle = baseColor;
            ctx.fillRect(x - 10, y - 2, 20, 14);

            ctx.beginPath();
            ctx.fillStyle = roofColor;
            ctx.moveTo(x - 12, y - 2);
            ctx.lineTo(x, y - 14);
            ctx.lineTo(x + 12, y - 2);
            ctx.closePath();
            ctx.fill();

            if (outlineColor) {
                ctx.strokeStyle = outlineColor;
                ctx.strokeRect(x - 12, y - 16, 24, 28);
            }
            ctx.restore();
        };

        const drawWithScale = (feature, draw) => {
            const scale = getFeatureScale(feature);
            if (scale === 1) {
                draw(feature.x, feature.y);
                return;
            }

            ctx.save();
            ctx.translate(feature.x, feature.y);
            ctx.scale(scale, scale);
            draw(0, 0);
            ctx.restore();
        };

        const drawTreeAt = (x, y, styleKey, isStaged) => {
            const palette = getTreePalette(styleKey);
            if (drawTilesetTree(x, y, styleKey, isStaged)) {
                return;
            }

            // Procedural shape, scaled from its original ~26-unit size to meters.
            ctx.save();
            ctx.translate(x, y);
            ctx.scale(FALLBACK_SHAPE_SCALE, FALLBACK_SHAPE_SCALE);
            if (String(styleKey || "").toLowerCase() === "palm") {
                drawPalm(0, 0, palette.canopy, palette.trunk, palette.outline);
            } else {
                drawTree(0, 0, palette.canopy, palette.trunk, palette.outline);
            }
            ctx.restore();
        };

        const drawHouseAt = (x, y, isStaged) => {
            drawHouse(x, y, "#d7b894", "#7f5a3b", null);
        };

        const drawCharacterAt = (x, y, styleKey, isStaged) => {
            const key = findFallbackKey(characterImages, styleKey) || "Villager";
            const img = characterImages[key];
            if (img && characterImageReady[key]) {
                const frame = FALLBACK_CHARACTER_FRAME_M;
                ctx.save();
                if (isStaged) ctx.globalAlpha = 0.5;
                ctx.imageSmoothingEnabled = false;
                ctx.drawImage(img, 0, 0, 32, 32, x - frame / 2, y - frame, frame, frame);
                ctx.restore();
            } else {
                const stroke = "#2b3a4a";
                const fill = "rgba(43, 58, 74, 0.05)";
                const lineWidth = 2 / zoom;
                ctx.save();
                // The stick figure was ~30 units tall; scale it to about 1.8 m.
                ctx.translate(x, y);
                ctx.scale(0.06, 0.06);
                ctx.translate(-x, -y);
                ctx.strokeStyle = stroke;
                ctx.fillStyle = fill;
                ctx.lineWidth = lineWidth / 0.06;
                ctx.lineCap = "round";
                ctx.beginPath();
                ctx.arc(x, y - 24, 6, 0, Math.PI * 2);
                ctx.fill();
                ctx.stroke();
                ctx.beginPath();
                ctx.moveTo(x, y - 16);
                ctx.lineTo(x, y - 6);
                ctx.moveTo(x - 6, y - 12);
                ctx.lineTo(x + 6, y - 12);
                ctx.moveTo(x, y - 6);
                ctx.lineTo(x - 6, y);
                ctx.moveTo(x, y - 6);
                ctx.lineTo(x + 6, y);
                ctx.stroke();
                ctx.restore();
            }
        };

        // In the read-only viewer, characters carry stories; a soft gold halo makes them findable
        // even when the whole map is in view (opt-in via data-highlight-characters on the canvas).
        const highlightCharacters = canvas.dataset.highlightCharacters === "1";
        const drawCharacterHalo = (x, y) => {
            // At least ~15 screen px so characters stay findable when the whole map is in view;
            // never smaller than the 1.8 m figure it surrounds.
            const radius = Math.max(1.6, 15 / zoom);
            const cx = x;
            const cy = y - 0.9;
            ctx.save();
            const glow = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius);
            glow.addColorStop(0, "rgba(246, 230, 191, 0.6)");
            glow.addColorStop(0.6, "rgba(216, 173, 92, 0.25)");
            glow.addColorStop(1, "rgba(216, 173, 92, 0)");
            ctx.fillStyle = glow;
            ctx.beginPath();
            ctx.arc(cx, cy, radius, 0, Math.PI * 2);
            ctx.fill();
            ctx.strokeStyle = "rgba(216, 173, 92, 0.9)";
            ctx.lineWidth = 1.5 / zoom;
            ctx.beginPath();
            ctx.arc(cx, cy, radius * 0.78, 0, Math.PI * 2);
            ctx.stroke();
            ctx.restore();
        };

        const pointRenderers = {
            Tree: (feature) => {
                const isStaged = !!feature.isStaged;
                drawWithScale(feature, (x, y) => drawTreeAt(x, y, feature.styleKey, isStaged));
            },
            House: (feature) => {
                const isStaged = !!feature.isStaged;
                drawWithScale(feature, (x, y) => drawHouseAt(x, y, isStaged));
            },
            Character: (feature) => {
                const isStaged = !!feature.isStaged;
                drawWithScale(feature, (x, y) => drawCharacterAt(x, y, feature.styleKey, isStaged));
            }
        };

        // ── Registry assets ─────────────────────────────────────────────────────
        // Registry type of a placed feature: built-in features map by name, generic assets carry it.
        const getAssetTypeId = (feature) => feature.featureType === "Asset"
            ? feature.assetType
            : String(feature.featureType || "").toLowerCase();

        // Draws one pass ("shadow" or "body") of a placed feature from the registry: natural size in
        // meters x the feature's size multiplier, LOD chosen by on-screen size (the same measure the
        // review sheet uses), rotated and mirrored about the anchor. Returns false if it could not
        // draw (registry or image not loaded yet), so the caller can draw a fallback.
        const drawRegistryAsset = (feature, pass) => {
            if (!assets) {
                return false;
            }
            const typeId = getAssetTypeId(feature);
            const resolved = typeId ? assets.resolve(typeId, feature.styleKey, feature.variant, feature.assetVersion) : null;
            if (!resolved || !Array.isArray(resolved.entry.lods) || resolved.entry.lods.length === 0) {
                return false;
            }

            const { type, entry } = resolved;
            const scale = type.fixedSize ? 1 : getFeatureScale(feature);
            const objectPx = Math.max(entry.size.width, entry.size.height) * scale * zoom;
            const lodIndex = Math.max(0, entry.lods.findIndex(level => objectPx >= level.minScreenPx));
            const lod = entry.lods[lodIndex] || entry.lods[entry.lods.length - 1];
            const url = pass === "shadow" ? entry.shadowUrl : lod.url;
            const generator = entry.generator && window.inkAndRealmGenerators
                ? window.inkAndRealmGenerators.get(entry.generator.id, entry.generator.version)
                : null;
            if (!url && !generator) {
                return pass === "shadow";
            }
            const img = url ? assets.image(url) : null;
            if (url && !img) {
                return false;
            }

            const im = entry.image;
            const s = scale / im.unitsPerMeter;
            ctx.save();
            ctx.translate(feature.x, feature.y);
            if (Number.isFinite(feature.rotation) && feature.rotation !== 0) {
                ctx.rotate(feature.rotation * Math.PI / 180);
            }
            if (feature.mirrorX) {
                ctx.scale(-1, 1);
            }
            if (pass === "shadow") {
                ctx.globalAlpha = ASSET_SHADOW_ALPHA;
            } else if (feature.isStaged && feature.featureType === "Character") {
                ctx.globalAlpha = 0.5;
            }
            ctx.imageSmoothingEnabled = !im.pixelArt;
            if (img) {
                const dx = -im.anchor[0] * s;
                const dy = -im.anchor[1] * s;
                const dw = im.width * s;
                const dh = im.height * s;
                if (Array.isArray(im.crop) && pass !== "shadow") {
                    ctx.drawImage(img, im.crop[0], im.crop[1], im.crop[2], im.crop[3], dx, dy, dw, dh);
                } else {
                    ctx.drawImage(img, dx, dy, dw, dh);
                }
            }
            if (generator) {
                // Procedural detail: local space in meters, randomness only from the object's saved seed.
                ctx.scale(scale, scale);
                generator.draw({
                    ctx,
                    rng: window.inkAndRealmGenerators.createRng(feature.seed),
                    pass,
                    feature,
                    entry,
                    lod: lodIndex
                });
            }
            ctx.restore();
            return true;
        };

        // The flat ground: map background, grid, border and the area layers (land, water), drawn
        // into gctx (gWidth x gHeight device px, gk device px per meter, top-left at gViewX/gViewY).
        // The main canvas uses it once; elevation calls it again for the ground rows that raised
        // or lowered ground shows. Elevation regions are not ground paint and are skipped here.
        const paintGround = (gctx, gWidth, gHeight, gViewX, gViewY, gk, layerCanvasesOut) => {
            const isMain = gctx === ctx;
            if (!isMain) {
                gctx.setTransform(1, 0, 0, 1, 0, 0);
                gctx.fillStyle = deskColor;
                gctx.fillRect(0, 0, gWidth, gHeight);
            }
            gctx.setTransform(gk, 0, 0, gk, -gViewX * gk, -gViewY * gk);

            gctx.fillStyle = bgColor;
            gctx.fillRect(0, 0, mapWidth, mapHeight);

            // Visible part of the map, in meters.
            const visibleLeft = Math.max(0, gViewX);
            const visibleTop = Math.max(0, gViewY);
            const visibleRight = Math.min(mapWidth, gViewX + gWidth / gk);
            const visibleBottom = Math.min(mapHeight, gViewY + gHeight / gk);

            if (showGrid && visibleRight > visibleLeft && visibleBottom > visibleTop) {
                // A round number of meters (1, 2, 5 x 10^n) at least ~40 px apart on screen, so the grid
                // reads at any zoom from a single house to a whole continent.
                const minStep = 40 / zoom;
                const magnitude = Math.pow(10, Math.floor(Math.log10(minStep)));
                const step = [1, 2, 5, 10].map(m => m * magnitude).find(s => s >= minStep) || 10 * magnitude;
                gctx.strokeStyle = "#e1ddd4";
                gctx.lineWidth = 1 / zoom;
                gctx.beginPath();
                for (let x = Math.ceil(visibleLeft / step) * step; x <= visibleRight; x += step) {
                    gctx.moveTo(x, visibleTop);
                    gctx.lineTo(x, visibleBottom);
                }
                for (let y = Math.ceil(visibleTop / step) * step; y <= visibleBottom; y += step) {
                    gctx.moveTo(visibleLeft, y);
                    gctx.lineTo(visibleRight, y);
                }
                gctx.stroke();
            }

            gctx.strokeStyle = "#c9c2b6";
            gctx.lineWidth = 2 / zoom;
            gctx.strokeRect(0, 0, mapWidth, mapHeight);

            if (!renderState || !Array.isArray(renderState.areaPolygons)) {
                return;
            }

            const polygonsByLayer = new Map();
            renderState.areaPolygons.forEach(polygon => {
                if (!polygon || !Array.isArray(polygon.points) || polygon.points.length < 3) {
                    return;
                }
                if (terrain && terrain.isElevation(polygon)) {
                    return;
                }

                const layerIndex = Number.isFinite(polygon.layerIndex) ? polygon.layerIndex : 0;
                if (!polygonsByLayer.has(layerIndex)) {
                    polygonsByLayer.set(layerIndex, []);
                }
                polygonsByLayer.get(layerIndex).push(polygon);
            });

            Array.from(polygonsByLayer.entries())
                .sort((left, right) => left[0] - right[0])
                .forEach(([layerIndex, polygons]) => {
                    const layerCanvas = document.createElement("canvas");
                    layerCanvas.width = gWidth;
                    layerCanvas.height = gHeight;
                    const layerCtx = layerCanvas.getContext("2d");
                    if (!layerCtx) {
                        return;
                    }
                    layerCtx.setTransform(gk, 0, 0, gk, -gViewX * gk, -gViewY * gk);

                    polygons.forEach(polygon => {
                        const color = getLayerColor(polygon.featureType);
                        if (polygon.featureType === "Water") {
                            const drawWater = polygon.useCurves !== false ? drawSmoothPolygon : drawPolygon;
                            // Registry water texture when loaded (no style saved yet: the type's first style), else flat color.
                            const waterFill = getRegistryTexturePattern(layerCtx, "water", polygon.style) || color;
                            drawWater(layerCtx, polygon.points, waterFill, 0.85, "#5a86a1");
                        } else if (polygon.featureType === "Land") {
                            drawLandPolygon(layerCtx, polygon.points, color, 0.85, "#8a6a4d", polygon.style);
                        } else {
                            drawPolygon(layerCtx, polygon.points, color, 0.85, "#7b6b4a");
                        }
                    });

                    gctx.save();
                    gctx.setTransform(1, 0, 0, 1, 0, 0);
                    gctx.globalAlpha = 0.9;
                    gctx.drawImage(layerCanvas, 0, 0);
                    gctx.restore();
                    if (layerCanvasesOut) {
                        layerCanvasesOut.set(layerIndex, layerCanvas);
                    }
                });
        };

        const layerCanvases = new Map();
        paintGround(ctx, canvas.width, canvas.height, viewX, viewY, zoom * dpr, layerCanvases);
        ctx.setTransform(zoom * dpr, 0, 0, zoom * dpr, -viewX * zoom * dpr, -viewY * zoom * dpr);

        if (terrainModel) {
            terrain.render({
                canvasId,
                ctx,
                width: canvas.width,
                height: canvas.height,
                dpr,
                zoom,
                viewX,
                viewY,
                model: terrainModel,
                display: renderState.elevationDisplay,
                groundKey: groundKeyOf(renderState, bgColor, showGrid, mapWidth, mapHeight, mapStyle),
                exporting: renderState.__exporting === true,
                paintGround: (gctx, gWidth, gHeight, gViewX, gViewY, gk) => paintGround(gctx, gWidth, gHeight, gViewX, gViewY, gk, null)
            });
            ctx.setTransform(zoom * dpr, 0, 0, zoom * dpr, -viewX * zoom * dpr, -viewY * zoom * dpr);
        }

        // Elevation region outlines and handles while the Elevation or Edit tool is active.
        const drawElevationOutlines = () => {
            if (!renderState || !renderState.showElevationOutlines || !Array.isArray(renderState.areaPolygons)) {
                return;
            }
            const selectedId = Number.isFinite(renderState.selectedElevationId) ? renderState.selectedElevationId : null;
            ctx.save();
            ctx.lineJoin = "round";
            renderState.areaPolygons.forEach(polygon => {
                if (!terrain || !terrain.isElevation(polygon) || !Array.isArray(polygon.points) || polygon.points.length < 3) {
                    return;
                }
                if (renderState.editPolygon && renderState.editPolygon.id === polygon.id && polygon.id) {
                    return;
                }
                const base = elevationBaseOf(polygon);
                const isSelected = selectedId !== null && polygon.id === selectedId;
                ctx.strokeStyle = isSelected ? "#f6c343" : "rgba(47, 93, 137, 0.75)";
                ctx.lineWidth = (isSelected ? 2.5 : 1.5) / zoom;
                ctx.setLineDash(isSelected ? [] : [5 / zoom, 4 / zoom]);
                ctx.beginPath();
                ctx.moveTo(polygon.points[0].x, polygon.points[0].y - base);
                for (let i = 1; i < polygon.points.length; i += 1) {
                    ctx.lineTo(polygon.points[i].x, polygon.points[i].y - base);
                }
                ctx.closePath();
                ctx.stroke();
            });
            ctx.restore();
        };

        if (renderState && Array.isArray(renderState.activePolygons) && renderState.activePolygons.length > 0) {
            const activeByLayer = new Map();
            renderState.activePolygons.forEach(polygon => {
                if (!polygon || !Array.isArray(polygon.points) || polygon.points.length < 2) {
                    return;
                }

                const layerIndex = Number.isFinite(polygon.layerIndex) ? polygon.layerIndex : 0;
                if (!activeByLayer.has(layerIndex)) {
                    activeByLayer.set(layerIndex, []);
                }
                activeByLayer.get(layerIndex).push(polygon);
            });

            activeByLayer.forEach((polygons, layerIndex) => {
                const { layerCanvas: previewCanvas, layerCtx: previewCtx } = createViewportLayer();
                if (!previewCtx) {
                    return;
                }

                polygons.forEach(polygon => {
                    if (polygon.points.length < 2) {
                        return;
                    }

                    if (polygon.points.length >= 3) {
                        const area = previewPath(polygon, true);
                        if (polygon.featureType === "Water") {
                            const drawWater = polygon.useCurves !== false && !terrainModel ? drawSmoothPolygon : drawPolygon;
                            drawWater(previewCtx, area, "#7fb7d9", 0.25, "#5a86a1");
                        } else if (polygon.featureType === "Land") {
                            drawLandPolygon(previewCtx, area, "#d9c5a1", 0.2, "#8a6a4d");
                        } else if (terrain && terrain.isElevation(polygon)) {
                            drawPolygon(previewCtx, area, "#c9a86a", 0.22, null);
                        }
                    }

                    const line = previewPath(polygon, false);
                    previewCtx.save();
                    previewCtx.globalAlpha = 0.55;
                    previewCtx.strokeStyle = polygon.featureType === "Land" ? "#8a6a4d"
                        : (terrain && terrain.isElevation(polygon) ? "#7a5a2a" : "#5a86a1");
                    previewCtx.lineWidth = 2 / zoom;
                    previewCtx.setLineDash([6 / zoom, 4 / zoom]);
                    previewCtx.beginPath();
                    previewCtx.moveTo(line[0].x, line[0].y);
                    for (let i = 1; i < line.length; i += 1) {
                        previewCtx.lineTo(line[i].x, line[i].y);
                    }
                    previewCtx.stroke();
                    previewCtx.restore();
                });

                const existingLayer = layerCanvases.get(layerIndex);
                if (existingLayer) {
                    // Both canvases are viewport-sized, so they line up pixel for pixel.
                    previewCtx.save();
                    previewCtx.setTransform(1, 0, 0, 1, 0, 0);
                    previewCtx.globalCompositeOperation = "destination-out";
                    previewCtx.drawImage(existingLayer, 0, 0);
                    previewCtx.restore();
                }

                compositeViewportLayer(previewCanvas, 0.75);
            });
        } else if (renderState && renderState.activePolygon && Array.isArray(renderState.activePolygon.points)) {
            const preview = renderState.activePolygon;
            const previewIsElevation = !!(terrain && terrain.isElevation(preview));
            if (preview.points.length === 1) {
                const first = preview.featureType === "Title" ? preview.points[0] : projectPoint(preview.points[0]);
                ctx.save();
                ctx.globalAlpha = 0.6;
                ctx.fillStyle = previewIsElevation ? "#7a5a2a" : "#5a86a1";
                ctx.beginPath();
                ctx.arc(first.x, first.y, 4 / zoom, 0, Math.PI * 2);
                ctx.fill();
                ctx.restore();
            }

            if (preview.points.length >= 3) {
                const area = previewPath(preview, true);
                if (preview.featureType === "Water") {
                    const drawWater = preview.useCurves !== false && !terrainModel ? drawSmoothPolygon : drawPolygon;
                    drawWater(ctx, area, "#7fb7d9", 0.25, "#5a86a1");
                } else if (preview.featureType === "Land") {
                    drawLandPolygon(ctx, area, "#d9c5a1", 0.2, "#8a6a4d");
                } else if (previewIsElevation) {
                    drawPolygon(ctx, area, "#c9a86a", 0.22, null);
                }
            }

            if (preview.points.length >= 2) {
                const line = previewPath(preview, false);
                ctx.save();
                ctx.globalAlpha = previewIsElevation ? 0.8 : 0.55;
                ctx.strokeStyle = preview.featureType === "Land" ? "#8a6a4d" : (previewIsElevation ? "#7a5a2a" : "#5a86a1");
                ctx.lineWidth = 2 / zoom;
                ctx.setLineDash([6 / zoom, 4 / zoom]);
                ctx.beginPath();
                ctx.moveTo(line[0].x, line[0].y);
                for (let i = 1; i < line.length; i += 1) {
                    ctx.lineTo(line[i].x, line[i].y);
                }
                ctx.stroke();
                ctx.restore();
            }

            if (previewIsElevation) {
                // Point handles, so the outline being drawn is easy to follow on raised ground.
                ctx.save();
                ctx.fillStyle = "#f7f4ef";
                ctx.strokeStyle = "#7a5a2a";
                ctx.lineWidth = 1 / zoom;
                preview.points.forEach(point => {
                    const p = projectPoint(point);
                    ctx.beginPath();
                    ctx.arc(p.x, p.y, 3.5 / zoom, 0, Math.PI * 2);
                    ctx.fill();
                    ctx.stroke();
                });
                ctx.restore();
            }
        }

        drawElevationOutlines();

        if (renderState && renderState.editPolygon && Array.isArray(renderState.editPolygon.points)) {
            const editPolygon = renderState.editPolygon;
            const selectedIndex = Number.isFinite(renderState.editPolygonPointIndex)
                ? renderState.editPolygonPointIndex
                : null;
            const activeEdgeIndex = Number.isFinite(renderState.editPolygonEdgeIndex)
                ? renderState.editPolygonEdgeIndex
                : null;
            const centerHandleActive = renderState.editPolygonCenterActive === true;
            const editIsElevation = !!(terrain && terrain.isElevation(editPolygon));
            // Screen positions of the outline: an elevation region's outline sits on the ground
            // it is raised from; other areas follow the ground.
            // Title areas stay flat, like titles themselves.
            const editFollowsGround = !!terrainModel && !editIsElevation && editPolygon.featureType !== "Title";
            const editBase = !editIsElevation ? 0
                : (Number.isFinite(renderState.editElevationBase) ? renderState.editElevationBase : elevationBaseOf(editPolygon));
            const toScreen = (point) => editIsElevation
                ? { x: point.x, y: point.y - editBase }
                : (editFollowsGround ? projectPoint(point) : point);
            const screenPoints = editPolygon.points.map(toScreen);
            const screenOutline = editIsElevation
                ? screenPoints
                : (editFollowsGround ? projectPath(editPolygon.points, true) : editPolygon.points);

            if (editPolygon.points.length >= 3) {
                if (editPolygon.featureType === "Water") {
                    const drawWater = editPolygon.useCurves !== false && !terrainModel ? drawSmoothPolygon : drawPolygon;
                    drawWater(ctx, screenOutline, "#6faed3", 0.18, "#2f5d89");
                } else if (editPolygon.featureType === "Land") {
                    drawLandPolygon(ctx, screenOutline, "#d9c5a1", 0.16, "#8a6a4d");
                } else if (!editIsElevation) {
                    drawPolygon(ctx, screenOutline, "#d9c5a1", 0.16, "#7b6b4a");
                }
            }

            if (editPolygon.points.length >= 2) {
                ctx.save();
                ctx.globalAlpha = editIsElevation ? 0.9 : 0.7;
                ctx.strokeStyle = editPolygon.featureType === "Land" ? "#8a6a4d" : (editIsElevation ? "#f6c343" : "#2f5d89");
                ctx.lineWidth = (editIsElevation ? 2.5 : 2) / zoom;
                ctx.setLineDash(editIsElevation ? [] : [4 / zoom, 3 / zoom]);
                ctx.beginPath();
                ctx.moveTo(screenOutline[0].x, screenOutline[0].y);
                for (let i = 1; i < screenOutline.length; i += 1) {
                    ctx.lineTo(screenOutline[i].x, screenOutline[i].y);
                }
                ctx.closePath();
                ctx.stroke();
                ctx.restore();
            }

            drawPolygonHandles(ctx, screenPoints, selectedIndex);
            if (editIsElevation || editFollowsGround) {
                // Edge handles at each edge's midpoint on the ground.
                const midpoints = editPolygon.points.map((point, index) => {
                    const next = editPolygon.points[(index + 1) % editPolygon.points.length];
                    return toScreen({ x: (point.x + next.x) / 2, y: (point.y + next.y) / 2 });
                });
                const handleRadius = 4 / zoom;
                midpoints.forEach((mid, index) => {
                    ctx.beginPath();
                    ctx.fillStyle = index === activeEdgeIndex ? "#ffd28a" : "#d8e4ef";
                    ctx.strokeStyle = "#2b3a4a";
                    ctx.lineWidth = 1 / zoom;
                    ctx.arc(mid.x, mid.y, handleRadius, 0, Math.PI * 2);
                    ctx.fill();
                    ctx.stroke();
                });
                const center = getPolygonCentroid(editPolygon.points);
                if (center) {
                    const c = editIsElevation ? { x: center.x, y: center.y - editBase } : projectPoint(center);
                    drawPolygonCenterHandle(ctx, [c], centerHandleActive);
                }
            } else {
                drawPolygonEdgeHandles(ctx, editPolygon.points, activeEdgeIndex);
                drawPolygonCenterHandle(ctx, editPolygon.points, centerHandleActive);
            }
        }

        if (renderState && Array.isArray(renderState.pointFeatures)) {
            // Front-to-back order for the high front camera: things further south (larger y) are
            // nearer the viewer and drawn later. All shadows go down first so none falls on top of
            // an object.
            // Objects stand on the ground: on raised or lowered ground they are drawn at its height
            // (sorted by where they stand, not where they are drawn).
            const points = renderState.pointFeatures
                .filter(feature => feature && feature.featureType)
                .slice()
                .sort((a, b) => a.y - b.y)
                .map(feature => {
                    if (!terrainModel) {
                        return feature;
                    }
                    const z = groundZ(feature.x, feature.y);
                    return z === 0 ? feature : Object.assign({}, feature, { y: feature.y - z });
                });

            points.forEach(feature => drawRegistryAsset(feature, "shadow"));

            points.forEach(feature => {
                if (highlightCharacters && feature.featureType === "Character") {
                    drawCharacterHalo(feature.x, feature.y);
                }
                if (drawRegistryAsset(feature, "body")) {
                    return;
                }
                const renderer = pointRenderers[feature.featureType];
                if (renderer) {
                    renderer(feature);
                }
            });
        }

        if (renderState && Array.isArray(renderState.titleFeatures)) {
            drawTitleOutlines(renderState.titleFeatures);
            drawTitles(renderState.titleFeatures);
        }

        if (renderState && renderState.editPointFeature) {
            const feature = renderState.editPointFeature;
            drawPointEditHandle(ctx, Number.isFinite(feature.x) && Number.isFinite(feature.y)
                ? Object.assign({}, feature, projectPoint(feature))
                : feature);
        }

        if (renderState && renderState.brushPreview) {
            const brush = renderState.brushPreview;
            drawBrushCursor(ctx, Number.isFinite(brush.x) && Number.isFinite(brush.y)
                ? Object.assign({}, brush, projectPoint(brush))
                : brush);
        }

    },
    // Matches the canvas backing store to its on-screen size × devicePixelRatio so the map is
    // never stretched or blurry. Returns the CSS size, which .NET uses as its "canvas pixels".
    syncCanvasSize: (canvasId) => {
        const canvas = document.getElementById(canvasId);
        if (!canvas) {
            return null;
        }

        const rect = canvas.getBoundingClientRect();
        const dpr = Math.min(window.devicePixelRatio || 1, 3);
        const width = Math.max(1, Math.round(rect.width * dpr));
        const height = Math.max(1, Math.round(rect.height * dpr));
        if (canvas.width !== width || canvas.height !== height) {
            canvas.width = width;
            canvas.height = height;
        }
        canvas.dataset.dpr = String(dpr);
        return { width: rect.width, height: rect.height };
    },
    observeCanvasResize: (canvasId, dotNetRef) => {
        const canvas = document.getElementById(canvasId);
        if (!canvas || !dotNetRef || typeof ResizeObserver === "undefined") {
            return;
        }

        window.__inkAndRealmResizeObservers = window.__inkAndRealmResizeObservers || new Map();
        const existing = window.__inkAndRealmResizeObservers.get(canvasId);
        if (existing) {
            existing.disconnect();
        }

        let frame = 0;
        const observer = new ResizeObserver(() => {
            cancelAnimationFrame(frame);
            frame = requestAnimationFrame(() => {
                const size = window.inkAndRealmDemo.syncCanvasSize(canvasId);
                if (size) {
                    dotNetRef.invokeMethodAsync("HandleCanvasResized", size.width, size.height).catch(() => { });
                }
            });
        });
        observer.observe(canvas);
        window.__inkAndRealmResizeObservers.set(canvasId, observer);
    },
    unobserveCanvasResize: (canvasId) => {
        const observers = window.__inkAndRealmResizeObservers;
        const observer = observers && observers.get(canvasId);
        if (observer) {
            observer.disconnect();
            observers.delete(canvasId);
        }
    },
    getCanvasClientSize: (canvasId) => {
        const canvas = document.getElementById(canvasId);
        if (!canvas) {
            return null;
        }

        const rect = canvas.getBoundingClientRect();
        return {
            width: rect.width,
            height: rect.height
        };
    },
    getSvgScreenScale: (svgId) => {
        const svg = document.getElementById(svgId);
        if (!svg) {
            return null;
        }

        const ctm = svg.getScreenCTM();
        if (!ctm || ctm.a === 0) {
            return null;
        }

        // ctm.a is CSS pixels per SVG unit; inverse is SVG units per CSS pixel
        return { scaleX: 1 / ctm.a, scaleY: 1 / ctm.d };
    },
    registerUndoShortcut: (key, dotNetRef) => {
        if (!key || !dotNetRef) {
            return;
        }

        if (!window.__inkAndRealmUndoHandlers) {
            window.__inkAndRealmUndoHandlers = new Map();
        }

        const existing = window.__inkAndRealmUndoHandlers.get(key);
        if (existing) {
            window.removeEventListener("keydown", existing);
        }

        const isEditableTarget = (target) => {
            if (!target) {
                return false;
            }

            if (target.isContentEditable) {
                return true;
            }

            const tag = (target.tagName || "").toLowerCase();
            return tag === "input" || tag === "textarea" || tag === "select";
        };

        const handler = (event) => {
            if (!event || event.repeat && !(event.ctrlKey || event.metaKey)) {
                return;
            }

            const ctrl = event.ctrlKey || event.metaKey;
            const key = event.key || "";

            if (isEditableTarget(event.target)) {
                return;
            }

            if (ctrl) {
                const lower = key.toLowerCase();
                if (lower === "z" && !event.shiftKey) {
                    event.preventDefault();
                    dotNetRef.invokeMethodAsync("HandleUndoShortcut");
                    return;
                }

                // Redo (Ctrl+Shift+Z / Ctrl+Y) and Save now (Ctrl+S).
                if (lower === "z" || lower === "y" || lower === "s") {
                    event.preventDefault();
                    dotNetRef.invokeMethodAsync("HandleEditorShortcut", key, true, event.shiftKey).catch(() => { });
                }
                return;
            }

            if (event.altKey) {
                return;
            }

            // Tool keys (H P B L T E V D), zoom (+ - 0) and Escape. .NET decides whether they apply.
            if (key === "Escape" || /^[a-zA-Z0-9=+\-_]$/.test(key)) {
                dotNetRef.invokeMethodAsync("HandleEditorShortcut", key, false, event.shiftKey).catch(() => { });
            }
        };

        window.addEventListener("keydown", handler);
        window.__inkAndRealmUndoHandlers.set(key, handler);
    },
    unregisterUndoShortcut: (key) => {
        if (!window.__inkAndRealmUndoHandlers || !key) {
            return;
        }

        const handler = window.__inkAndRealmUndoHandlers.get(key);
        if (handler) {
            window.removeEventListener("keydown", handler);
            window.__inkAndRealmUndoHandlers.delete(key);
        }
    },
    focusElement: (element) => {
        if (element) {
            element.focus();
            if (typeof element.select === 'function') {
                element.select();
            }
        }
    },
    exportFullMap: async (renderState, fileName) => {
        const viewState = renderState && renderState.viewState ? renderState.viewState : {};
        const mapWidth = (viewState.mapWidth && viewState.mapWidth > 0) ? viewState.mapWidth : 2000;
        const mapHeight = (viewState.mapHeight && viewState.mapHeight > 0) ? viewState.mapHeight : 1200;

        // The map is in meters and can be continent-sized: export at a fixed resolution
        // (longest side EXPORT_LONG_SIDE_PX) rather than one pixel per meter.
        const EXPORT_LONG_SIDE_PX = 4096;
        const exportZoom = EXPORT_LONG_SIDE_PX / Math.max(mapWidth, mapHeight);

        const tempId = "__ink_realm_export_canvas__";
        const offscreen = document.createElement("canvas");
        offscreen.id = tempId;
        offscreen.width = Math.max(1, Math.round(mapWidth * exportZoom));
        offscreen.height = Math.max(1, Math.round(mapHeight * exportZoom));
        offscreen.style.position = "fixed";
        offscreen.style.left = "-9999px";
        offscreen.style.top = "-9999px";
        document.body.appendChild(offscreen);

        const exportState = Object.assign({}, renderState, {
            viewState: { viewX: 0, viewY: 0, zoom: exportZoom, mapWidth, mapHeight },
            brushPreview: null,
            activePolygon: null,
            activePolygons: [],
            editPolygon: null,
            editPointFeature: null,
            showElevationOutlines: false,
            selectedElevationId: null,
            __exporting: true
        });

        // Draw once to request every image, wait for them, then draw the final frame.
        window.inkAndRealmDemo.drawMap(tempId, exportState);
        if (window.inkAndRealmAssets) {
            await window.inkAndRealmAssets.whenIdle();
            window.inkAndRealmDemo.drawMap(tempId, exportState);
        }
        lastRenderStates.delete(tempId);

        const safeName = (fileName || "map").replace(/[/\\?%*:|"<>]/g, "_");

        if (window.showSaveFilePicker) {
            // Native Save As dialog (Chrome / Edge)
            let fileHandle;
            try {
                fileHandle = await window.showSaveFilePicker({
                    suggestedName: safeName + ".png",
                    types: [{ description: "PNG Image", accept: { "image/png": [".png"] } }]
                });
            } catch (err) {
                document.body.removeChild(offscreen);
                if (err.name !== "AbortError") throw err;
                return; // user cancelled
            }

            const blob = await new Promise(resolve => offscreen.toBlob(resolve, "image/png"));
            document.body.removeChild(offscreen);
            const writable = await fileHandle.createWritable();
            await writable.write(blob);
            await writable.close();
        } else {
            // Fallback: auto-download (Firefox / Safari)
            const dataUrl = offscreen.toDataURL("image/png");
            document.body.removeChild(offscreen);
            const link = document.createElement("a");
            link.href = dataUrl;
            link.download = safeName + ".png";
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
        }
    }
};

