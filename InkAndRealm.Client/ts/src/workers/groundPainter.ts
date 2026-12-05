// The ground: the flat paint (background, base land or water, the land/water mask, biomes, grid,
// border) and the elevation overlay that lifts it. Runs in tiles.worker.

import { AssetRegistry } from "../shared/assets";
import { displaceEdge } from "../shared/coast";
import { decode } from "../shared/geometryBlob";
import { EMPTY_TERRAIN, TerrainModel, buildTerrain, parseRegion } from "../shared/heightField";
import { Change, MapMirror, AnyEntity } from "../shared/mirror";
import { bounds as riverBounds, outline as riverOutline, samplesOf } from "../shared/rivers";
import type { ElevationSource, MapSettings, RegionChunk, River } from "../shared/types";
import { WorkerImages } from "./images";
import { renderElevationTile, clearTerrainCaches, WallTexture } from "./terrainOverlay";

type Ctx = OffscreenCanvasRenderingContext2D;

export const DESK_COLOR = "#0c0e13";
const PARCHMENT_BACKGROUND = "#d4bc8c";
const GRID_COLOR = "#e1ddd4";
const BORDER_COLOR = "#c9c2b6";
const LAND_FALLBACK = "#d9c5a1";
const WATER_FALLBACK = "#7fb7d9";
const LAND_EDGE = "#8a6a4d";
const WATER_EDGE = "#5a86a1";
const TEXTURE_ALPHA = 0.77; // the former renderer: 0.85 per polygon, layer composited at 0.9
// Coast ripples: distance from the coast in device px per dpr, and opacity (fading outward).
const RIPPLES: [number, number][] = [[4, 0.5], [8.5, 0.32], [14, 0.16]];
const RIPPLE_RGB = "47, 93, 128";
// Biome colors while (or if) a texture is missing.
const BIOME_FALLBACK: Record<string, string> = {
  forest: "#7d9a5c", desert: "#e0c98f", plains: LAND_FALLBACK, swamp: "#61735a", "deep-ocean": "#3f6a86",
};

// Whether canvas filters work in this worker (OffscreenCanvas `filter` is missing in some browsers).
let blurOk: boolean | null = null;
function blurSupported(): boolean {
  if (blurOk !== null) return blurOk;
  try {
    const g = new OffscreenCanvas(16, 16).getContext("2d");
    if (!g || !("filter" in g)) return (blurOk = false);
    g.filter = "blur(2px)";
    g.fillStyle = "#000";
    g.fillRect(6, 6, 4, 4);
    blurOk = g.getImageData(3, 8, 1, 1).data[3] > 0; // blurred past the square's edge
  } catch {
    blurOk = false;
  }
  return blurOk;
}

interface DecodedChunk {
  chunk: RegionChunk;
  rings: Float32Array[];
}

export type Rect = [number, number, number, number];

export class GroundPainter {
  private terrain: TerrainModel = EMPTY_TERRAIN;
  private terrainVersion = -1;
  private readonly decoded = new Map<string, DecodedChunk>();
  private readonly chunksByOwner = new Map<string, Set<string>>();

  constructor(
    private readonly mirror: MapMirror,
    private readonly registry: AssetRegistry,
    private readonly images: WorkerImages,
    public dpr: number,
  ) {}

  reset(): void {
    this.decoded.clear();
    this.chunksByOwner.clear();
    this.riverOutlines.clear();
    for (const chunk of this.mirror.chunks.values()) this.indexChunk(chunk);
    this.terrainVersion = -1;
    clearTerrainCaches();
  }

  private indexChunk(chunk: RegionChunk): void {
    let set = this.chunksByOwner.get(chunk.ownerId);
    if (!set) { set = new Set(); this.chunksByOwner.set(chunk.ownerId, set); }
    set.add(chunk.id);
  }

  private unindexChunk(chunk: RegionChunk): void {
    this.chunksByOwner.get(chunk.ownerId)?.delete(chunk.id);
    this.decoded.delete(chunk.id);
  }

  private decodedChunk(id: string): DecodedChunk | null {
    const cached = this.decoded.get(id);
    if (cached) return cached;
    const chunk = this.mirror.chunks.get(id);
    if (!chunk) return null;
    const result = { chunk, rings: decode(chunk.geometry).rings };
    this.decoded.set(id, result);
    return result;
  }

  get model(): TerrainModel {
    if (this.terrainVersion !== this.mirror.elevationVersion) {
      this.terrain = buildTerrain(this.mirror.elevation.values(), (layerId) => this.mirror.isLayerVisible(layerId), this.mirror.elevationVersion);
      this.terrainVersion = this.mirror.elevationVersion;
    }
    return this.terrain;
  }

  private chunkRect(chunk: RegionChunk): Rect {
    const size = this.mirror.settings?.chunkSize ?? 1;
    return [chunk.cx * size, chunk.cy * size, (chunk.cx + 1) * size, (chunk.cy + 1) * size];
  }

  // How far a chunk can show: coast detail and biome blur reach past its cell.
  private reachRect(chunk: RegionChunk): Rect {
    const r = this.chunkRect(chunk);
    const biome = this.mirror.biomes.get(chunk.ownerId);
    const pad = (this.mirror.settings?.chunkSize ?? 0) * 0.3 + (biome ? biome.edgeSoftness * 2 : 0);
    return [r[0] - pad, r[1] - pad, r[2] + pad, r[3] + pad];
  }

  // ── Paint ──────────────────────────────────────────────────────────────────────

  private pattern(ctx: Ctx, typeId: string, style: string | null): CanvasPattern | null {
    const resolved = this.registry.resolve(typeId, style);
    const texture = resolved?.entry.texture;
    if (!texture) return null;
    const bitmap = this.images.get(texture.url);
    if (!bitmap || bitmap.width === 0) return null;
    const pattern = ctx.createPattern(bitmap, "repeat");
    if (pattern) {
      const scale = texture.tileMeters / bitmap.width;
      pattern.setTransform(new DOMMatrix().scale(scale, scale));
    }
    return pattern;
  }

  private fillTexturedPath(ctx: Ctx, path: Path2D, typeId: string, style: string | null, fallback: string, background: string): void {
    const pattern = this.pattern(ctx, typeId, style);
    if (pattern) {
      ctx.fillStyle = background;
      ctx.fill(path, "nonzero");
      ctx.globalAlpha = TEXTURE_ALPHA;
      ctx.fillStyle = pattern;
      ctx.fill(path, "nonzero");
      ctx.globalAlpha = 1;
    } else {
      ctx.fillStyle = fallback;
      ctx.fill(path, "nonzero");
    }
  }

  // Fills the current path with a texture (over the background color) or a fallback color.
  private fillTextured(ctx: Ctx, typeId: string, style: string | null, fallback: string, background: string, rule: CanvasFillRule): void {
    const pattern = this.pattern(ctx, typeId, style);
    if (pattern) {
      ctx.fillStyle = background;
      ctx.fill(rule);
      ctx.globalAlpha = TEXTURE_ALPHA;
      ctx.fillStyle = pattern;
      ctx.fill(rule);
      ctx.globalAlpha = 1;
    } else {
      ctx.fillStyle = fallback;
      ctx.fill(rule);
    }
  }

  // The owner's chunks near a world rect. Chunk pieces are clipped to their cell (and the map), so
  // edges lying on the cell's border are seams between chunks, not coast.
  private ownerRegion(ownerId: string, minX: number, minY: number, maxX: number, maxY: number): DecodedChunk[] {
    const ids = this.chunksByOwner.get(ownerId);
    const result: DecodedChunk[] = [];
    if (!ids) return result;
    // Coast detail can reach a little past a chunk's own cell.
    const pad = (this.mirror.settings?.chunkSize ?? 0) * 0.3;
    for (const id of ids) {
      const decoded = this.decodedChunk(id);
      if (!decoded) continue;
      const r = this.chunkRect(decoded.chunk);
      if (r[2] + pad < minX || r[0] - pad > maxX || r[3] + pad < minY || r[1] - pad > maxY) continue;
      if (decoded.rings.some((ring) => ring.length >= 6)) result.push(decoded);
    }
    return result;
  }

  // A path through the region's rings (non-zero: chunk pieces are clean, holes run the other way).
  // With detail, coast edges get render-time detail (F3) and are collected for the coast line.
  private regionPath(chunks: DecodedChunk[], detail: { seed: number; roughness: number; minLength: number; near: Rect } | null,
    coast: Path2D | null): Path2D {
    const path = new Path2D();
    const settings = this.mirror.settings;
    const mapW = settings?.width ?? Infinity, mapH = settings?.height ?? Infinity;
    for (const { chunk, rings } of chunks) {
      const r = this.chunkRect(chunk);
      const x0 = Math.max(0, r[0]), y0 = Math.max(0, r[1]), x1 = Math.min(mapW, r[2]), y1 = Math.min(mapH, r[3]);
      const eps = Math.max(1e-4, (r[2] - r[0]) * 1e-4);
      const onX = (v: number) => Math.abs(v - x0) < eps || Math.abs(v - x1) < eps;
      const onY = (v: number) => Math.abs(v - y0) < eps || Math.abs(v - y1) < eps;
      for (const ring of rings) {
        const n = ring.length / 2;
        if (n < 3) continue;
        path.moveTo(ring[0], ring[1]);
        let open = false; // a coast run is being drawn into `coast`
        for (let i = 0; i < n; i++) {
          const ax = ring[i * 2], ay = ring[i * 2 + 1];
          const j = (i + 1) % n;
          const bx = ring[j * 2], by = ring[j * 2 + 1];
          const internal = (Math.abs(ax - bx) < eps && onX(ax) && onX(bx)) || (Math.abs(ay - by) < eps && onY(ay) && onY(by));
          if (!internal && detail) {
            const [nx0, ny0, nx1, ny1] = detail.near;
            const reach = Math.hypot(bx - ax, by - ay) * 0.25;
            if (!(Math.max(ax, bx) + reach < nx0 || Math.min(ax, bx) - reach > nx1 || Math.max(ay, by) + reach < ny0 || Math.min(ay, by) - reach > ny1)) {
              const pts: number[] = [];
              displaceEdge(pts, ax, ay, bx, by, detail.seed, detail.roughness, detail.minLength);
              for (let p = 0; p < pts.length; p += 2) {
                path.lineTo(pts[p], pts[p + 1]);
                if (coast) {
                  if (!open) { coast.moveTo(ax, ay); open = true; }
                  coast.lineTo(pts[p], pts[p + 1]);
                }
              }
            }
          }
          path.lineTo(bx, by);
          if (coast) {
            if (internal) open = false;
            else {
              if (!open) { coast.moveTo(ax, ay); open = true; }
              coast.lineTo(bx, by);
            }
          }
        }
        path.closePath();
      }
    }
    return path;
  }

  // ── Biome edges (F1, decision 4): a blurred mask, textured, trimmed to the coast ──────

  private scratch: OffscreenCanvas | null = null;

  private scratchContext(w: number, h: number): Ctx | null {
    if (!this.scratch) this.scratch = new OffscreenCanvas(w, h);
    if (this.scratch.width !== w) this.scratch.width = w;
    if (this.scratch.height !== h) this.scratch.height = h;
    return this.scratch.getContext("2d");
  }

  private drawBiome(ctx: Ctx, biomePath: Path2D, style: string, onWater: boolean, softnessMeters: number, w: number, h: number,
    viewX: number, viewY: number, k: number, water: { path: Path2D; isWater: boolean } | null, background: string): void {
    // A water style with no water on the map has nothing to cover.
    if (onWater && !water) return;
    const g = this.scratchContext(w, h);
    if (!g) return;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalCompositeOperation = "source-over";
    g.globalAlpha = 1;
    g.clearRect(0, 0, w, h);
    g.setTransform(k, 0, 0, k, -viewX * k, -viewY * k);
    const softPx = Math.min(40 * this.dpr, Math.max(3 * this.dpr, softnessMeters * k));
    g.fillStyle = "#fff";
    if (blurSupported()) {
      g.filter = `blur(${(softPx / 2).toFixed(2)}px)`;
      g.fill(biomePath, "nonzero");
      g.filter = "none";
    } else {
      // Fallback: a hard mask with its rim faded by a few concentric strokes.
      g.fill(biomePath, "nonzero");
      g.globalCompositeOperation = "destination-out";
      g.strokeStyle = "#000";
      for (let i = 0; i < 5; i++) {
        g.globalAlpha = 0.22;
        g.lineWidth = (softPx * (1 - i / 5)) / k;
        g.stroke(biomePath);
      }
      g.globalAlpha = 1;
    }
    // The texture where the mask is.
    g.globalCompositeOperation = "source-in";
    g.fillStyle = background;
    g.fillRect(viewX, viewY, w / k, h / k);
    const pattern = this.pattern(g, onWater ? "water" : "land", style);
    g.globalCompositeOperation = "source-atop";
    if (pattern) {
      g.globalAlpha = TEXTURE_ALPHA;
      g.fillStyle = pattern;
    } else {
      g.fillStyle = BIOME_FALLBACK[style] ?? (onWater ? WATER_FALLBACK : LAND_FALLBACK);
    }
    g.fillRect(viewX, viewY, w / k, h / k);
    g.globalAlpha = 1;
    // Land biomes not over water, water styles not over land: cut along the same (detailed) coast
    // the land fill uses.
    if (water) {
      g.globalCompositeOperation = water.isWater !== onWater ? "destination-out" : "destination-in";
      g.fillStyle = "#000";
      g.fill(water.path, "nonzero");
    }
    g.globalCompositeOperation = "source-over";
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(this.scratch!, 0, 0);
    ctx.restore();
  }

  // The flat ground for a w x h device-px area with top-left (viewX, viewY) at k device px per meter.
  // fillDesk: paint the desk color outside the map (for ground rows elevation lifts into view).
  paintFlat(ctx: Ctx, w: number, h: number, viewX: number, viewY: number, k: number, fillDesk: boolean): void {
    const settings = this.mirror.settings;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";
    if (fillDesk) {
      ctx.fillStyle = DESK_COLOR;
      ctx.fillRect(0, 0, w, h);
    } else {
      ctx.clearRect(0, 0, w, h);
    }
    if (!settings) return;
    const mapW = settings.width, mapH = settings.height;
    const minX = Math.max(0, viewX), minY = Math.max(0, viewY);
    const maxX = Math.min(mapW, viewX + w / k), maxY = Math.min(mapH, viewY + h / k);
    if (maxX <= minX || maxY <= minY) return;

    ctx.setTransform(k, 0, 0, k, -viewX * k, -viewY * k);
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, mapW, mapH);
    ctx.clip();

    const parchment = settings.mapStyle === "Parchment" || settings.mapStyle === "parchment";
    const background = parchment ? PARCHMENT_BACKGROUND : settings.background || "#b8d4e8";
    ctx.fillStyle = background;
    ctx.fillRect(minX, minY, maxX - minX, maxY - minY);

    // Base: land or water everywhere; the mask holds the other one.
    ctx.beginPath();
    ctx.rect(minX, minY, maxX - minX, maxY - minY);
    if (settings.baseIsLand) this.fillTextured(ctx, "land", "plains", LAND_FALLBACK, background, "nonzero");
    else this.fillTextured(ctx, "water", "lake", WATER_FALLBACK, background, "nonzero");

    const pad = 2 / k;
    // The land mask (the opposite of the base) with its coast detailed for this zoom.
    const coastShown = settings.coastVisible !== false;
    // Coast just outside the tile is detailed too: its ripples reach into the tile.
    const reach = pad + ((RIPPLES[RIPPLES.length - 1][0] + 2) * this.dpr) / k;
    const maskChunks = this.ownerRegion(settings.landMaskId, minX - reach, minY - reach, maxX + reach, maxY + reach);
    const coast = new Path2D();
    const maskPath = maskChunks.length > 0
      ? this.regionPath(maskChunks, {
        seed: settings.seed | 0,
        roughness: Math.max(0, settings.coastRoughness ?? 0),
        minLength: 2 / k,
        near: [minX - reach, minY - reach, maxX + reach, maxY + reach],
      }, coast)
      : null;
    if (maskPath && coastShown) {
      if (settings.baseIsLand) this.fillTexturedPath(ctx, maskPath, "water", "lake", WATER_FALLBACK, background);
      else this.fillTexturedPath(ctx, maskPath, "land", "plains", LAND_FALLBACK, background);
    }

    // Biomes in layer order, blended at their edges and kept off the water.
    const biomes = Array.from(this.mirror.biomes.values()).filter((b) => this.mirror.isLayerVisible(b.layerId));
    if (biomes.length > 0) {
      const rank = this.layerRanks();
      biomes.sort((a, b) => (rank.get(a.layerId) ?? 0) - (rank.get(b.layerId) ?? 0) || a.order - b.order);
      const water = settings.baseIsLand
        ? (maskPath ? { path: maskPath, isWater: true } : null)
        : { path: maskPath ?? new Path2D(), isWater: false };
      for (const biome of biomes) {
        const reach = Math.max(biome.edgeSoftness, 40 / k);
        const chunks = this.ownerRegion(biome.id, minX - reach, minY - reach, maxX + reach, maxY + reach);
        if (chunks.length === 0) continue;
        this.drawBiome(ctx, this.regionPath(chunks, null, null), biome.style, !!biome.onWater, biome.edgeSoftness, w, h, viewX, viewY, k, water, background);
      }
    }

    if (maskPath && coastShown) {
      this.paintRipples(ctx, settings, w, h, viewX, viewY, k, coast, maskPath);
      ctx.strokeStyle = settings.baseIsLand ? WATER_EDGE : LAND_EDGE;
      ctx.lineWidth = this.dpr / k;
      ctx.lineJoin = "round";
      ctx.stroke(coast);
    }

    // Rivers over the coast line, so a mouth opens into the sea or a lake without a seam.
    this.paintRivers(ctx, settings, w, h, viewX, viewY, k, [minX - pad, minY - pad, maxX + pad, maxY + pad],
      coastShown ? maskPath : null, background);

    if (settings.showGrid) {
      // A round number of meters (1, 2, 5 x 10^n) at least ~40 CSS px apart.
      const cssK = k / this.dpr;
      const minStep = 40 / cssK;
      const magnitude = Math.pow(10, Math.floor(Math.log10(minStep)));
      const step = [1, 2, 5, 10].map((m) => m * magnitude).find((s) => s >= minStep) ?? 10 * magnitude;
      ctx.strokeStyle = GRID_COLOR;
      ctx.lineWidth = this.dpr / k;
      ctx.beginPath();
      for (let x = Math.ceil(minX / step) * step; x <= maxX; x += step) {
        ctx.moveTo(x, minY);
        ctx.lineTo(x, maxY);
      }
      for (let y = Math.ceil(minY / step) * step; y <= maxY; y += step) {
        ctx.moveTo(minX, y);
        ctx.lineTo(maxX, y);
      }
      ctx.stroke();
    }
    ctx.restore();

    ctx.strokeStyle = BORDER_COLOR;
    ctx.lineWidth = (2 * this.dpr) / k;
    ctx.strokeRect(0, 0, mapW, mapH);
  }

  // ── Coast ripples: thin lines following the coast out into the water ───────────────

  private paintRipples(ctx: Ctx, settings: MapSettings, w: number, h: number, viewX: number, viewY: number, k: number,
    coast: Path2D, maskPath: Path2D): void {
    const g = this.scratchContext(w, h);
    if (!g) return;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalCompositeOperation = "source-over";
    g.globalAlpha = 1;
    g.filter = "none";
    g.clearRect(0, 0, w, h);
    g.setTransform(k, 0, 0, k, -viewX * k, -viewY * k);
    g.lineJoin = "round";
    g.lineCap = "round";
    const px = this.dpr / k; // one device px in meters
    const line = 0.9 * px;
    // Outermost first: each ring's cut clears only the inside, where the next ring goes.
    for (let i = RIPPLES.length - 1; i >= 0; i--) {
      const [offsetCss, alpha] = RIPPLES[i];
      const d = offsetCss * px;
      g.globalCompositeOperation = "source-over";
      g.strokeStyle = `rgba(${RIPPLE_RGB}, ${alpha})`;
      g.lineWidth = 2 * d + line;
      g.stroke(coast);
      g.globalCompositeOperation = "destination-out";
      g.strokeStyle = "#000";
      g.lineWidth = Math.max(0, 2 * d - line);
      g.stroke(coast);
    }
    // Only on the water side.
    g.globalCompositeOperation = settings.baseIsLand ? "destination-in" : "destination-out";
    g.fillStyle = "#000";
    g.fill(maskPath, "nonzero");
    g.globalCompositeOperation = "source-over";
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(this.scratch!, 0, 0);
    ctx.restore();
  }

  // ── Rivers (section G): water fill, then bank lines cut away from all water ──────────

  private readonly riverOutlines = new Map<string, { path: string; minWidth: number; ring: Path2D; bounds: Rect }>();

  // The river's water outline at this zoom (cached by its path and the minimum drawn width).
  private riverRing(river: River, minWidth: number): { ring: Path2D; bounds: Rect } | null {
    const cached = this.riverOutlines.get(river.id);
    if (cached && cached.path === river.path && cached.minWidth === minWidth) return cached;
    const samples = samplesOf(river.id, river.path);
    const points = riverOutline(samples, minWidth);
    if (points.length < 6) return null;
    // Every ring the same way round, so overlapping rivers don't cancel under non-zero filling.
    let area = 0;
    for (let i = 0, n = points.length; i < n; i += 2) {
      const j = (i + 2) % n;
      area += points[i] * points[j + 1] - points[j] * points[i + 1];
    }
    const ring = new Path2D();
    const count = points.length / 2;
    for (let s = 0; s < count; s++) {
      const i = area >= 0 ? s : count - 1 - s;
      if (s === 0) ring.moveTo(points[i * 2], points[i * 2 + 1]);
      else ring.lineTo(points[i * 2], points[i * 2 + 1]);
    }
    ring.closePath();
    const entry = { path: river.path, minWidth, ring, bounds: riverBounds(samples, minWidth) };
    if (this.riverOutlines.size > 2000) this.riverOutlines.clear();
    this.riverOutlines.set(river.id, entry);
    return entry;
  }

  private paintRivers(ctx: Ctx, settings: MapSettings, w: number, h: number, viewX: number, viewY: number, k: number,
    near: Rect, maskPath: Path2D | null, background: string): void {
    if (this.mirror.rivers.size === 0) return;
    const minWidth = (1.2 * this.dpr) / k;
    const bank = this.dpr / k;
    const water = new Path2D();
    let any = false;
    for (const river of this.mirror.rivers.values()) {
      if (!this.mirror.isLayerVisible(river.layerId)) continue;
      const entry = this.riverRing(river, minWidth);
      if (!entry) continue;
      const b = entry.bounds;
      if (b[2] + bank < near[0] || b[0] - bank > near[2] || b[3] + bank < near[1] || b[1] - bank > near[3]) continue;
      water.addPath(entry.ring);
      any = true;
    }
    if (!any) return;

    this.fillTexturedPath(ctx, water, "water", "lake", WATER_FALLBACK, background);

    // Banks: no bank where the river meets the sea, a lake or another river.
    if (!settings.baseIsLand && !maskPath) return; // all water
    const g = this.scratchContext(w, h);
    if (!g) return;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalCompositeOperation = "source-over";
    g.globalAlpha = 1;
    g.filter = "none";
    g.clearRect(0, 0, w, h);
    g.setTransform(k, 0, 0, k, -viewX * k, -viewY * k);
    g.strokeStyle = WATER_EDGE;
    g.lineWidth = bank * 2;
    g.lineJoin = "round";
    g.stroke(water);
    g.globalCompositeOperation = "destination-out";
    g.fillStyle = "#000";
    g.fill(water, "nonzero");
    if (maskPath) {
      g.globalCompositeOperation = settings.baseIsLand ? "destination-out" : "destination-in";
      g.fill(maskPath, "nonzero");
    }
    g.globalCompositeOperation = "source-over";
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(this.scratch!, 0, 0);
    ctx.restore();
  }

  private addRiverRect(rects: Rect[], river: River | null): void {
    if (!river) return;
    const samples = samplesOf(river.id, river.path);
    if (samples.length === 0) return;
    // The minimum drawn width and the bank line, at the widest a tile draws them.
    rects.push(riverBounds(samples, 4));
  }

  private layerRanks(): Map<string, number> {
    const rank = new Map<string, number>();
    const children = new Map<string | null, { id: string; order: number }[]>();
    for (const layer of this.mirror.layers.values()) {
      const key = layer.parentId && this.mirror.layers.has(layer.parentId) ? layer.parentId : null;
      let list = children.get(key);
      if (!list) { list = []; children.set(key, list); }
      list.push({ id: layer.id, order: layer.order });
    }
    let next = 0;
    const visit = (parent: string | null, depth: number) => {
      const list = children.get(parent);
      if (!list || depth > 64) return;
      list.sort((a, b) => a.order - b.order);
      for (const item of list) {
        rank.set(item.id, next++);
        visit(item.id, depth + 1);
      }
    };
    visit(null, 0);
    return rank;
  }

  private wallTexture(style: string): WallTexture | null {
    const resolved = this.registry.resolve("cliff", style);
    const texture = resolved?.entry.texture;
    if (!texture) return null;
    const data = this.images.pixelsOf(texture.url);
    return data ? { data, tileMeters: texture.tileMeters || 8 } : null;
  }

  // Renders one tile into ctx (w x h device px).
  renderTile(ctx: Ctx, w: number, h: number, viewX: number, viewY: number, k: number): void {
    this.paintFlat(ctx, w, h, viewX, viewY, k, false);
    const model = this.model;
    if (model.isEmpty || !this.mirror.settings) return;
    renderElevationTile(ctx, model, this.mirror.settings.elevation, { viewX, viewY, k, W: w, H: h, dpr: this.dpr },
      (g, gw, gh, gx, gy, gk) => this.paintFlat(g, gw, gh, gx, gy, gk, true),
      (style) => this.wallTexture(style));
  }

  // ── Invalidation ──────────────────────────────────────────────────────────────

  // The world rects whose tiles a delta changed (null: all). Call after the mirror applied it,
  // with the layer visibility from before.
  changedRects(changes: Change<AnyEntity>[], visibilityBefore: Map<string, boolean>, modelBefore: TerrainModel): Rect[] | null {
    const rects: Rect[] = [];
    let elevation = false;
    for (const change of changes) {
      switch (change.kind) {
        case "settings": {
          const a = change.before as Record<string, unknown> | null;
          const b = change.after as Record<string, unknown> | null;
          if (!a || !b) return null;
          for (const key of Object.keys(b)) {
            if (key === "name") continue;
            if (JSON.stringify(a[key]) !== JSON.stringify(b[key])) return null;
          }
          break;
        }
        case "layer": {
          // Ground content of layers whose visibility (or order, for biomes) changed.
          const before = change.before as { order: number; parentId: string | null } | null;
          const after = change.after as { order: number; parentId: string | null } | null;
          const reordered = !before || !after || before.order !== after.order || before.parentId !== after.parentId;
          for (const [id, wasVisible] of visibilityBefore) {
            if (this.mirror.isLayerVisible(id) === wasVisible && !(reordered && id === change.id)) continue;
            for (const source of this.mirror.elevation.values()) {
              if (source.layerId === id) { elevation = true; this.addSourceRect(rects, source); }
            }
            for (const biome of this.mirror.biomes.values()) {
              if (biome.layerId === id) this.addOwnerRects(rects, biome.id);
            }
            for (const river of this.mirror.rivers.values()) {
              if (river.layerId === id) this.addRiverRect(rects, river);
            }
          }
          if (reordered && this.mirror.biomes.size > 0) {
            // Biome draw order follows the layer tree.
            for (const biome of this.mirror.biomes.values()) this.addOwnerRects(rects, biome.id);
          }
          break;
        }
        case "elevation":
          elevation = true;
          if (change.before) this.addSourceRect(rects, change.before as ElevationSource);
          if (change.after) this.addSourceRect(rects, change.after as ElevationSource);
          break;
        case "regionChunk": {
          const before = change.before as RegionChunk | null;
          const after = change.after as RegionChunk | null;
          if (before) { this.unindexChunk(before); rects.push(this.reachRect(before)); }
          if (after) { this.decoded.delete(after.id); this.indexChunk(after); rects.push(this.reachRect(after)); }
          break;
        }
        case "biome": {
          const id = change.id;
          this.addOwnerRects(rects, id);
          break;
        }
        case "river":
          this.addRiverRect(rects, change.before as River | null);
          this.addRiverRect(rects, change.after as River | null);
          break;
        default:
          break;
      }
    }
    if (elevation) clearTerrainCaches();
    if (rects.length === 0) return rects;
    // Lifted paint moves north (raised) or south (lowered): widen by both models' lift.
    const model = this.model;
    const up = Math.max(0, model.maxZ, modelBefore.maxZ);
    const down = Math.min(0, model.minZ, modelBefore.minZ);
    return rects.map(([x0, y0, x1, y1]) => [x0, y0 - up, x1, y1 - down] as Rect);
  }

  private addSourceRect(rects: Rect[], source: ElevationSource): void {
    const data = parseRegion(source);
    if (!data) return;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (let i = 0; i + 1 < data.points.length; i += 2) {
      const x = data.points[i], y = data.points[i + 1];
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    if (Number.isFinite(minX)) rects.push([minX, minY, maxX, maxY]);
  }

  private addOwnerRects(rects: Rect[], ownerId: string): void {
    const ids = this.chunksByOwner.get(ownerId);
    if (!ids) return;
    for (const id of ids) {
      const chunk = this.mirror.chunks.get(id);
      if (chunk) rects.push(this.reachRect(chunk));
    }
  }
}
