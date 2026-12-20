// A read-only copy of the map document in TypeScript, kept in step by the deltas C# sends after
// every applied change. The main thread and each worker hold one (workers only the kinds they draw).

import type {
  BiomeRegion, Character, Delta, ElevationSource, Entity, EntityKind, Layer, MapSettings, MapSnapshot,
  PlacedObject, RegionChunk, Relationship, River, Structure, Title, TreeNodePosition,
} from "./types";

export const KIND_OF_TAG: Record<Entity["$t"], EntityKind> = {
  settings: "settings",
  layer: "layer",
  object: "object",
  character: "character",
  relationship: "relationship",
  title: "title",
  chunk: "regionChunk",
  biome: "biome",
  river: "river",
  elevation: "elevation",
  treeNode: "treeNode",
  structure: "structure",
};

export interface Change<T> {
  kind: EntityKind;
  id: string;
  before: T | null;
  after: T | null;
}

export type AnyEntity = MapSettings | Layer | PlacedObject | Character | Relationship | Title | RegionChunk
  | BiomeRegion | River | ElevationSource | TreeNodePosition | Structure;

export class MapMirror {
  settings: MapSettings | null = null;
  readonly layers = new Map<string, Layer>();
  readonly objects = new Map<string, PlacedObject>();
  readonly characters = new Map<string, Character>();
  readonly relationships = new Map<string, Relationship>();
  readonly titles = new Map<string, Title>();
  readonly chunks = new Map<string, RegionChunk>();
  readonly biomes = new Map<string, BiomeRegion>();
  readonly rivers = new Map<string, River>();
  readonly elevation = new Map<string, ElevationSource>();
  readonly treeNodes = new Map<string, TreeNodePosition>();
  readonly structures = new Map<string, Structure>();

  private visibility: Map<string, boolean> | null = null;
  private lockState: Map<string, boolean> | null = null;

  // Bumped whenever an elevation source or layer visibility changes (the height field's version).
  elevationVersion = 1;

  private table(kind: EntityKind): Map<string, AnyEntity> | null {
    switch (kind) {
      case "layer": return this.layers as Map<string, AnyEntity>;
      case "object": return this.objects as Map<string, AnyEntity>;
      case "character": return this.characters as Map<string, AnyEntity>;
      case "relationship": return this.relationships as Map<string, AnyEntity>;
      case "title": return this.titles as Map<string, AnyEntity>;
      case "regionChunk": return this.chunks as Map<string, AnyEntity>;
      case "biome": return this.biomes as Map<string, AnyEntity>;
      case "river": return this.rivers as Map<string, AnyEntity>;
      case "elevation": return this.elevation as Map<string, AnyEntity>;
      case "treeNode": return this.treeNodes as Map<string, AnyEntity>;
      case "structure": return this.structures as Map<string, AnyEntity>;
      default: return null;
    }
  }

  load(snapshot: Partial<MapSnapshot>): void {
    this.settings = snapshot.settings ?? null;
    const fill = <T extends { id: string }>(map: Map<string, T>, list: T[] | undefined) => {
      map.clear();
      if (list) for (const item of list) map.set(item.id, item);
    };
    fill(this.layers, snapshot.layers);
    fill(this.objects, snapshot.objects);
    fill(this.characters, snapshot.characters);
    fill(this.relationships, snapshot.relationships);
    fill(this.titles, snapshot.titles);
    fill(this.chunks, snapshot.chunks);
    fill(this.biomes, snapshot.biomes);
    fill(this.rivers, snapshot.rivers);
    fill(this.elevation, snapshot.elevation);
    fill(this.treeNodes, snapshot.treeNodes);
    fill(this.structures, snapshot.structures);
    this.visibility = null;
    this.lockState = null;
    this.elevationVersion++;
  }

  // Applies a delta and returns what changed (with the previous values).
  apply(delta: Delta): Change<AnyEntity>[] {
    const changes: Change<AnyEntity>[] = [];
    for (const d of delta.deletes) {
      if (d.kind === "settings") continue;
      const map = this.table(d.kind);
      if (!map) continue;
      const before = map.get(d.id) ?? null;
      if (!before) continue;
      map.delete(d.id);
      changes.push({ kind: d.kind, id: d.id, before, after: null });
    }
    for (const entity of delta.upserts) {
      const kind = KIND_OF_TAG[entity.$t];
      if (!kind) continue;
      const { $t: _tag, ...value } = entity as Entity & Record<string, unknown>;
      if (kind === "settings") {
        const before = this.settings;
        this.settings = value as unknown as MapSettings;
        changes.push({ kind, id: this.settings.id, before, after: this.settings });
        continue;
      }
      const map = this.table(kind);
      if (!map) continue;
      const after = value as unknown as AnyEntity;
      const before = map.get(after.id) ?? null;
      map.set(after.id, after);
      changes.push({ kind, id: after.id, before, after });
    }
    let elevationChanged = false;
    for (const change of changes) {
      if (change.kind === "layer") {
        this.visibility = null;
        this.lockState = null;
        elevationChanged = true;
      } else if (change.kind === "elevation") {
        elevationChanged = true;
      }
    }
    if (elevationChanged) this.elevationVersion++;
    return changes;
  }

  isLayerVisible(layerId: string): boolean {
    if (!this.visibility) this.visibility = new Map();
    const cached = this.visibility.get(layerId);
    if (cached !== undefined) return cached;
    let visible = true;
    let id: string | null = layerId;
    for (let guard = 0; id && guard < 64; guard++) {
      const layer = this.layers.get(id);
      if (!layer) break;
      if (!layer.visible) { visible = false; break; }
      id = layer.parentId;
    }
    this.visibility.set(layerId, visible);
    return visible;
  }

  isLayerLocked(layerId: string): boolean {
    if (!this.lockState) this.lockState = new Map();
    const cached = this.lockState.get(layerId);
    if (cached !== undefined) return cached;
    let locked = false;
    let id: string | null = layerId;
    for (let guard = 0; id && guard < 64; guard++) {
      const layer = this.layers.get(id);
      if (!layer) break;
      if (layer.locked) { locked = true; break; }
      id = layer.parentId;
    }
    this.lockState.set(layerId, locked);
    return locked;
  }

  // The previous visibility of every layer, to see which layers a delta showed or hid.
  visibilitySnapshot(): Map<string, boolean> {
    const result = new Map<string, boolean>();
    for (const id of this.layers.keys()) result.set(id, this.isLayerVisible(id));
    return result;
  }
}
