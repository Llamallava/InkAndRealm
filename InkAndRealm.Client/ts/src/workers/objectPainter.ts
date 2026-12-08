// Placed objects and characters, drawn into tiles in tiles.worker. Each tile draws every object
// whose image overlaps it, front to back by where it stands (the 45-degree camera: further south
// is nearer), all shadows first. Objects stand on the ground: drawn at y - height.

import { AssetRegistry, lodIndexFor } from "../shared/assets";
import { TerrainModel, EMPTY_TERRAIN, buildTerrain } from "../shared/heightField";
import { AnyEntity, Change, MapMirror } from "../shared/mirror";
import { PlaceIndex, PlaceItem, WorldRect, mergeIfMany } from "../shared/placeIndex";
import {
  drawCharacterHalo, drawPlaceable, drawPlaceholder, fromCharacter, fromObject, resolvePlaceable,
} from "../shared/placement";
import type { Character, PlacedObject } from "../shared/types";
import { WorkerImages } from "./images";

type Ctx = OffscreenCanvasRenderingContext2D;

// Objects under this many device pixels tall are not drawn.
const MIN_DRAW_PX = 1.5;

export class ObjectPainter {
  private terrain: TerrainModel = EMPTY_TERRAIN;
  private terrainVersion = -1;
  readonly index: PlaceIndex;
  hidden = new Set<string>();
  highlightCharacters = false;

  constructor(
    private readonly mirror: MapMirror,
    private readonly registry: AssetRegistry,
    private readonly images: WorkerImages,
    public dpr: number,
  ) {
    this.index = new PlaceIndex(registry, () => this.model);
  }

  get model(): TerrainModel {
    if (this.terrainVersion !== this.mirror.elevationVersion) {
      this.terrain = buildTerrain(this.mirror.elevation.values(), (layerId) => this.mirror.isLayerVisible(layerId), this.mirror.elevationVersion);
      this.terrainVersion = this.mirror.elevationVersion;
    }
    return this.terrain;
  }

  reset(): void {
    const settings = this.mirror.settings;
    this.index.reset(settings?.width ?? 1000, settings?.height ?? 1000);
    for (const o of this.mirror.objects.values()) this.index.add(fromObject(o));
    for (const c of this.mirror.characters.values()) this.index.add(fromCharacter(c));
  }

  refreshRects(): void {
    this.index.refreshRects();
  }

  renderTile(ctx: Ctx, w: number, h: number, viewX: number, viewY: number, k: number): void {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const cssK = k / this.dpr;
    const halo = this.highlightCharacters ? Math.max(1.6, 15 / cssK) + 1 : 0;
    const minHeight = MIN_DRAW_PX / k;
    const visible: PlaceItem[] = [];
    this.index.query(viewX, viewY, viewX + w / k, viewY + h / k, halo, (item) => {
      if (this.hidden.has(item.p.id) || !this.mirror.isLayerVisible(item.p.layerId)) return;
      const rect = item.rect!;
      if (rect.y1 - rect.y0 < minHeight) return;
      visible.push(item);
    });
    if (visible.length === 0) return;
    visible.sort((a, b) => a.p.y - b.p.y || (a.p.id < b.p.id ? -1 : a.p.id > b.p.id ? 1 : 0));

    ctx.setTransform(k, 0, 0, k, -viewX * k, -viewY * k);
    const image = (url: string) => this.images.get(url);
    const peek = (url: string) => this.images.peek(url);
    for (const item of visible) {
      drawPlaceable(ctx, resolvePlaceable(this.registry, item.p), item.p, item.p.y - item.z, "shadow", 0, image);
    }
    for (const item of visible) {
      const p = item.p;
      const drawnY = p.y - item.z;
      if (halo > 0 && p.isCharacter) drawCharacterHalo(ctx, p.x, drawnY, cssK);
      const resolved = resolvePlaceable(this.registry, p);
      const lod = resolved ? lodIndexFor(resolved, p.size, cssK) : 0;
      if (!drawPlaceable(ctx, resolved, p, drawnY, "body", lod, image, 1, peek)) drawPlaceholder(ctx, p.x, drawnY, k);
    }
  }

  // Applies changes (after the mirror applied them) and returns the world rects to redraw (null: all).
  apply(changes: Change<AnyEntity>[], visibilityBefore: Map<string, boolean>): WorldRect[] | null {
    const rects: WorldRect[] = [];
    let all = false;
    for (const change of changes) {
      switch (change.kind) {
        case "object":
        case "character": {
          const old = this.index.remove(change.id);
          if (old) rects.push(this.index.drawnRect(old));
          if (change.after) {
            const p = change.kind === "object" ? fromObject(change.after as PlacedObject) : fromCharacter(change.after as Character);
            rects.push(this.index.drawnRect(this.index.add(p)));
          }
          break;
        }
        case "elevation":
          all = true;
          break;
        case "settings": {
          // A resize re-sizes the spatial index; other settings (style, background) are not drawn here.
          const before = change.before as { width: number; height: number } | null;
          const after = change.after as { width: number; height: number } | null;
          if (!before || !after || before.width !== after.width || before.height !== after.height) {
            this.reset();
            all = true;
          }
          break;
        }
        case "layer": {
          let elevationLayer = false;
          const flipped = new Set<string>();
          for (const [id, wasVisible] of visibilityBefore) {
            if (this.mirror.isLayerVisible(id) !== wasVisible) flipped.add(id);
          }
          if (flipped.size === 0) break;
          for (const source of this.mirror.elevation.values()) if (flipped.has(source.layerId)) elevationLayer = true;
          if (elevationLayer) { all = true; break; }
          for (const item of this.index.items.values()) if (flipped.has(item.p.layerId)) rects.push(this.index.drawnRect(item));
          break;
        }
        default:
          break;
      }
    }
    if (all) return null;
    return mergeIfMany(rects);
  }

  setHidden(ids: string[]): WorldRect[] {
    const next = new Set(ids);
    const rects: WorldRect[] = [];
    const add = (id: string) => {
      const item = this.index.items.get(id);
      if (item) rects.push(this.index.drawnRect(item));
    };
    for (const id of this.hidden) if (!next.has(id)) add(id);
    for (const id of next) if (!this.hidden.has(id)) add(id);
    this.hidden = next;
    return mergeIfMany(rects);
  }
}
