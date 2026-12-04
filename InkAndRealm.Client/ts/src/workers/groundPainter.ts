// The ground: the flat paint (background, base land or water, the land/water mask, biomes, grid,
// border) and the elevation overlay that lifts it. Runs in tiles.worker.

import { AssetRegistry } from "../shared/assets";
import { decode } from "../shared/geometryBlob";
import { EMPTY_TERRAIN, TerrainModel, buildTerrain, parseRegion } from "../shared/heightField";
import { Change, MapMirror, AnyEntity } from "../shared/mirror";
import type { ElevationSource, RegionChunk } from "../shared/types";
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

  private ownerPath(ctx: Ctx, ownerId: string, minX: number, minY: number, maxX: number, maxY: number): { edges: Float32Array[]; any: boolean } {
    const ids = this.chunksByOwner.get(ownerId);
    const edges: Float32Array[] = [];
    let any = false;
    ctx.beginPath();
    if (!ids) return { edges, any };
    for (const id of ids) {
      const decoded = this.decodedChunk(id);
      if (!decoded) continue;
      const r = this.chunkRect(decoded.chunk);
      if (r[2] < minX || r[0] > maxX || r[3] < minY || r[1] > maxY) continue;
      const stride = 2;
      for (const ring of decoded.rings) {
        if (ring.length < 6) continue;
        any = true;
        ctx.moveTo(ring[0], ring[1]);
        for (let i = stride; i < ring.length; i += stride) ctx.lineTo(ring[i], ring[i + 1]);
        ctx.closePath();
        edges.push(ring);
      }
    }
    return { edges, any };
  }

  // Coast lines: ring edges except those lying on their chunk's border (internal seams).
  private strokeCoast(ctx: Ctx, ownerId: string, rings: Float32Array[], color: string, k: number): void {
    const size = this.mirror.settings?.chunkSize ?? 1;
    const eps = size * 1e-4;
    const onGrid = (v: number) => Math.abs(v / size - Math.round(v / size)) * size < eps;
    ctx.strokeStyle = color;
    ctx.lineWidth = this.dpr / k;
    ctx.beginPath();
    for (const ring of rings) {
      const n = ring.length / 2;
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        const ax = ring[i * 2], ay = ring[i * 2 + 1], bx = ring[j * 2], by = ring[j * 2 + 1];
        if ((ax === bx && onGrid(ax)) || (ay === by && onGrid(ay))) continue;
        ctx.moveTo(ax, ay);
        ctx.lineTo(bx, by);
      }
    }
    ctx.stroke();
    void ownerId;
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
    const mask = this.ownerPath(ctx, settings.landMaskId, minX - pad, minY - pad, maxX + pad, maxY + pad);
    if (mask.any) {
      if (settings.baseIsLand) this.fillTextured(ctx, "water", "lake", WATER_FALLBACK, background, "evenodd");
      else this.fillTextured(ctx, "land", "plains", LAND_FALLBACK, background, "evenodd");
    }

    // Biomes in layer order (phase 4 adds feathered edges and coast detail).
    const biomes = Array.from(this.mirror.biomes.values()).filter((b) => this.mirror.isLayerVisible(b.layerId));
    if (biomes.length > 0) {
      const rank = this.layerRanks();
      biomes.sort((a, b) => (rank.get(a.layerId) ?? 0) - (rank.get(b.layerId) ?? 0) || a.order - b.order);
      for (const biome of biomes) {
        const path = this.ownerPath(ctx, biome.id, minX - pad, minY - pad, maxX + pad, maxY + pad);
        if (path.any) this.fillTextured(ctx, "land", biome.style, LAND_FALLBACK, background, "evenodd");
      }
    }

    if (mask.any) {
      this.strokeCoast(ctx, settings.landMaskId, mask.edges, settings.baseIsLand ? WATER_EDGE : LAND_EDGE, k);
    }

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
          if (before) { this.unindexChunk(before); rects.push(this.chunkRect(before)); }
          if (after) { this.decoded.delete(after.id); this.indexChunk(after); rects.push(this.chunkRect(after)); }
          break;
        }
        case "biome": {
          const id = change.id;
          this.addOwnerRects(rects, id);
          break;
        }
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
      if (chunk) rects.push(this.chunkRect(chunk));
    }
  }
}
