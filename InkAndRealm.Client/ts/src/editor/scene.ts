// The main thread's copy of the map: the document mirror, the height field (for picking and for
// drawing previews on the ground) and an index of placed things for hit testing.

import { AssetRegistry } from "../shared/assets";
import { EMPTY_TERRAIN, TerrainModel, buildTerrain } from "../shared/heightField";
import { AnyEntity, Change, MapMirror } from "../shared/mirror";
import { PlaceIndex, PlaceItem } from "../shared/placeIndex";
import { fromCharacter, fromObject, hitRectOf } from "../shared/placement";
import { StructureCache } from "../shared/structureCache";
import { BuiltStructure, Drawable, hitStructures } from "../shared/structures";
import type { Character, Delta, MapSnapshot, PlacedObject, Title } from "../shared/types";
import { titleBox } from "./titleShape";

export interface Hit {
  id: string;
  kind: "object" | "character" | "title" | "structure";
}

export class Scene {
  readonly mirror = new MapMirror();
  readonly index: PlaceIndex;
  readonly structures: StructureCache;
  private terrain: TerrainModel = EMPTY_TERRAIN;
  private terrainVersion = -1;
  revision = 0;
  access: "owner" | "viewer" = "owner";

  constructor(readonly registry: AssetRegistry) {
    this.index = new PlaceIndex(registry, () => this.model);
    this.structures = new StructureCache(this.mirror, () => this.model, () => this.mirror.elevationVersion);
  }

  get model(): TerrainModel {
    if (this.terrainVersion !== this.mirror.elevationVersion) {
      this.terrain = buildTerrain(this.mirror.elevation.values(), (id) => this.mirror.isLayerVisible(id), this.mirror.elevationVersion);
      this.terrainVersion = this.mirror.elevationVersion;
    }
    return this.terrain;
  }

  get settings() {
    return this.mirror.settings;
  }

  load(snapshot: MapSnapshot): void {
    this.revision = snapshot.revision;
    this.access = snapshot.access;
    this.mirror.load(snapshot);
    this.reindex();
  }

  reindex(): void {
    const s = this.mirror.settings;
    this.index.reset(s?.width ?? 1000, s?.height ?? 1000);
    for (const o of this.mirror.objects.values()) this.index.add(fromObject(o));
    for (const c of this.mirror.characters.values()) this.index.add(fromCharacter(c));
    this.structures.clear();
  }

  apply(delta: Delta): Change<AnyEntity>[] {
    const changes = this.mirror.apply(delta);
    for (const change of changes) {
      if (change.kind === "object") {
        if (change.after) this.index.add(fromObject(change.after as PlacedObject));
        else this.index.remove(change.id);
      } else if (change.kind === "character") {
        if (change.after) this.index.add(fromCharacter(change.after as Character));
        else this.index.remove(change.id);
      } else if (change.kind === "structure") {
        this.structures.invalidate(change.id);
      } else if (change.kind === "settings" && change.before) {
        const before = change.before as { width: number; height: number };
        const after = change.after as { width: number; height: number };
        if (before.width !== after.width || before.height !== after.height) this.reindex();
      }
    }
    return changes;
  }

  // The ground point under a drawn (screen-projected) point.
  pick(x: number, y: number, pxInMeters: number): { x: number; y: number; z: number; onWall: boolean } {
    return this.model.pick(x, y, pxInMeters);
  }

  heightAt(x: number, y: number): number {
    const model = this.model;
    return model.isEmpty ? 0 : model.heightAt(x, y);
  }

  isSelectable(layerId: string): boolean {
    return this.mirror.isLayerVisible(layerId) && !this.mirror.isLayerLocked(layerId);
  }

  // The front-most placed thing at a drawn point (the nearest, i.e. southmost, wins).
  hitTest(x: number, y: number, tolerance: number, includeLocked = false): PlaceItem | null {
    let best: PlaceItem | null = null;
    this.index.query(x, y, x, y, tolerance, (item) => {
      const layerOk = includeLocked ? this.mirror.isLayerVisible(item.p.layerId) : this.isSelectable(item.p.layerId);
      if (!layerOk) return;
      const r = hitRectOf(this.registry, item.p);
      const dx = item.p.x, dy = item.p.y - item.z;
      if (x < dx + r.x0 - tolerance || x > dx + r.x1 + tolerance || y < dy + r.y0 - tolerance || y > dy + r.y1 + tolerance) return;
      if (!best || item.p.y > best.p.y) best = item;
    });
    return best;
  }

  // The front-most structure piece at a drawn point.
  structureAt(x: number, y: number, tolerance: number, includeLocked = false): { built: BuiltStructure; drawable: Drawable } | null {
    return hitStructures(this.structures.all(), x, y, tolerance, (b) =>
      includeLocked ? this.mirror.isLayerVisible(b.layerId) : this.isSelectable(b.layerId));
  }

  // Placed things whose ground point lies in a drawn-space rect.
  inRect(x0: number, y0: number, x1: number, y1: number): PlaceItem[] {
    const result: PlaceItem[] = [];
    this.index.query(x0, y0, x1, y1, 0, (item) => {
      if (!this.isSelectable(item.p.layerId)) return;
      const dx = item.p.x, dy = item.p.y - item.z;
      if (dx >= x0 && dx <= x1 && dy >= y0 && dy <= y1) result.push(item);
    });
    return result;
  }

  // The title or pin drawn at a point (titles are screen-sized, hence zoom); the southmost wins,
  // as it is drawn in front.
  titleAt(x: number, y: number, zoom: number, measure: (title: Title) => number, includeLocked = false, accept?: (title: Title) => boolean): Title | null {
    let best: Title | null = null;
    const slack = 2 / zoom;
    for (const title of this.mirror.titles.values()) {
      if (includeLocked ? !this.mirror.isLayerVisible(title.layerId) : !this.isSelectable(title.layerId)) continue;
      if (accept && !accept(title)) continue;
      const b = titleBox(title, measure(title));
      if (x >= title.x + b.x0 / zoom - slack && x <= title.x + b.x1 / zoom + slack
        && y >= title.y + b.y0 / zoom - slack && y <= title.y + b.y1 / zoom + slack
        && (!best || title.y > best.y)) best = title;
    }
    return best;
  }
}
