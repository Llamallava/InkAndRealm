// Placed objects, characters and structures (walls, fences), drawn into tiles in tiles.worker. Each
// tile draws everything whose image overlaps it, back to front by where it stands (the 45-degree
// camera: further south is nearer), all shadows first. Objects stand on the ground: drawn at
// y - height. A structure is drawn as short pieces (structures.ts), each sorted like an object.

import { AssetRegistry, lodIndexFor } from "../shared/assets";
import { TerrainModel, EMPTY_TERRAIN, buildTerrain } from "../shared/heightField";
import { AnyEntity, Change, MapMirror } from "../shared/mirror";
import { PlaceIndex, PlaceItem, WorldRect, mergeIfMany } from "../shared/placeIndex";
import {
  drawCharacterHalo, drawPlaceable, drawPlaceholder, fromCharacter, fromObject, resolvePlaceable,
} from "../shared/placement";
import { StructureCache } from "../shared/structureCache";
import { paintDrawable, paintStructureShadows } from "../shared/structurePaint";
import { SkinSource, registrySkins } from "../shared/structureSkins";
import type { BuiltStructure, Drawable } from "../shared/structures";
import type { Character, PlacedObject } from "../shared/types";
import { WorkerImages } from "./images";

type Ctx = OffscreenCanvasRenderingContext2D;

// Objects under this many device pixels tall are not drawn.
const MIN_DRAW_PX = 1.5;

export class ObjectPainter {
  private terrain: TerrainModel = EMPTY_TERRAIN;
  private terrainVersion = -1;
  readonly index: PlaceIndex;
  readonly structures: StructureCache;
  hidden = new Set<string>();
  highlightCharacters = false;

  constructor(
    private readonly mirror: MapMirror,
    private readonly registry: AssetRegistry,
    private readonly images: WorkerImages,
    public dpr: number,
  ) {
    this.index = new PlaceIndex(registry, () => this.model);
    this.structures = new StructureCache(mirror, () => this.model, () => this.mirror.elevationVersion);
    // A tile drawn before a wall's texture arrived is redrawn when it does (WorkerImages).
    this.skins = registrySkins(registry, (url) => images.get(url));
  }

  private readonly skins: SkinSource;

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
    this.structures.clear();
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
    const x1 = viewX + w / k, y1 = viewY + h / k;
    this.index.query(viewX, viewY, x1, y1, halo, (item) => {
      if (this.hidden.has(item.p.id) || !this.mirror.isLayerVisible(item.p.layerId)) return;
      const rect = item.rect!;
      if (rect.y1 - rect.y0 < minHeight) return;
      visible.push(item);
    });
    const pieces: { built: BuiltStructure; drawable: Drawable }[] = [];
    this.structures.query(viewX, viewY, x1, y1, (b) => !this.hidden.has(b.id) && this.mirror.isLayerVisible(b.layerId), pieces);
    if (visible.length === 0 && pieces.length === 0) return;

    // Objects and structure pieces in one back-to-front order.
    type Entry = { y: number; id: string; item?: PlaceItem; piece?: { built: BuiltStructure; drawable: Drawable } };
    const entries: Entry[] = [];
    for (const item of visible) entries.push({ y: item.p.y, id: item.p.id, item });
    for (const piece of pieces) entries.push({ y: piece.drawable.key, id: piece.built.id, piece });
    entries.sort((a, b) => a.y - b.y || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

    ctx.setTransform(k, 0, 0, k, -viewX * k, -viewY * k);
    const image = (url: string) => this.images.get(url);
    const peek = (url: string) => this.images.peek(url);
    for (const item of visible) {
      drawPlaceable(ctx, resolvePlaceable(this.registry, item.p), item.p, item.p.y - item.z, "shadow", 0, image);
    }
    paintStructureShadows(ctx, pieces.map((p) => p.drawable));
    for (const entry of entries) {
      if (entry.piece) {
        ctx.save();
        paintDrawable(ctx, entry.piece.drawable, k, this.mirror.structures.get(entry.id)?.seed ?? 0, this.skins);
        ctx.restore();
        continue;
      }
      const item = entry.item!;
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
        case "structure": {
          const old = this.structures.invalidate(change.id);
          if (old) rects.push(rectOf(old));
          if (change.after) {
            const built = this.structures.get(change.id);
            if (built) rects.push(rectOf(built.bounds));
          }
          break;
        }
        case "elevation":
          this.structures.clear();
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
          for (const st of this.mirror.structures.values()) {
            if (!flipped.has(st.layerId)) continue;
            const built = this.structures.get(st.id);
            if (built) rects.push(rectOf(built.bounds));
          }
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
    const addStructure = (id: string) => {
      const built = this.mirror.structures.has(id) ? this.structures.get(id) : null;
      if (built) rects.push(rectOf(built.bounds));
    };
    for (const id of this.hidden) if (!next.has(id)) { add(id); addStructure(id); }
    for (const id of next) if (!this.hidden.has(id)) addStructure(id);
    for (const id of next) if (!this.hidden.has(id)) add(id);
    this.hidden = next;
    return mergeIfMany(rects);
  }
}

const rectOf = (b: [number, number, number, number]): WorldRect => [b[0], b[1], b[2], b[3]];
