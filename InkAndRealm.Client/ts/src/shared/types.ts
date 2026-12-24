// JSON shapes of the map document as C# sends them (InkAndRealm.Shared/Document, MapJson options:
// camelCase, enums as camelCase strings, geometry as base64).

export type Guid = string;

export interface ElevationDisplay {
  showWallFaces: boolean;
  showHatching: boolean;
  showContours: boolean;
  showRimOutline: boolean;
  contourIntervalMeters: number;
}

export interface MapSettings {
  id: Guid;
  name: string;
  width: number;
  height: number;
  background: string;
  showGrid: boolean;
  mapStyle: "FullColor" | "Parchment" | string;
  baseIsLand: boolean;
  coastRoughness: number;
  seed: number;
  landMaskId: Guid;
  chunkSize: number;
  elevation: ElevationDisplay;
  // The fixed "Coastline" row of the layer panel (the land mask).
  coastVisible?: boolean;
  coastLocked?: boolean;
  // "Imperial" (feet and miles) or "Metric": how distances are shown (see shared/units.ts).
  units?: string;
}

export interface Layer {
  id: Guid;
  parentId: Guid | null;
  name: string;
  order: number;
  visible: boolean;
  locked: boolean;
  gmOnly?: boolean; // drawn as usual for the owner; never sent to viewers
}

export interface PlacedObject {
  id: Guid;
  layerId: Guid;
  assetType: string;
  style: string;
  variant: string;
  assetVersion: number;
  x: number;
  y: number;
  size: number;
  rotation: number;
  mirrorX: boolean;
  seed: number;
}

export interface Character {
  id: Guid;
  layerId: Guid;
  style: string;
  assetVersion: number;
  x: number;
  y: number;
  size: number;
  seed: number;
  name: string;
  background: string;
  occupation: string;
  personality: string;
}

export interface Relationship {
  id: Guid;
  sourceId: Guid;
  targetId: Guid;
  type: string;
  description: string;
}

export interface Title {
  id: Guid;
  layerId: Guid;
  name: string;
  x: number;
  y: number;
  size: number;
  targetId: Guid | null;
  area: string | null;
  note?: string; // players can read it
  gmNote?: string; // the owner's only; viewers get ""
  pin?: boolean; // drawn as a map pin standing on the point
}

export interface RegionChunk {
  id: Guid;
  ownerId: Guid;
  cx: number;
  cy: number;
  geometry: string;
}

export interface BiomeRegion {
  id: Guid;
  layerId: Guid;
  style: string;
  seed: number;
  edgeSoftness: number;
  order: number;
  // A water style (swamp, deep ocean) kept on water; otherwise a land biome.
  onWater?: boolean;
}

export interface River {
  id: Guid;
  layerId: Guid;
  path: string;
  style: string;
  seed: number;
  joinsRiver: Guid | null;
}

export interface ElevationSource {
  id: Guid;
  layerId: Guid;
  sourceKind: string;
  kindVersion: number;
  data: string;
}

export interface TreeNodePosition {
  id: Guid;
  entityId: Guid;
  x: number;
  y: number;
}

// A wall, fence or other built line (see shared/structures.ts; data is its shape as JSON).
export interface Structure {
  id: Guid;
  layerId: Guid;
  style: string;
  styleVersion: number;
  seed: number;
  data: string;
}

export type EntityKind =
  | "settings" | "layer" | "object" | "character" | "relationship" | "title"
  | "regionChunk" | "biome" | "river" | "elevation" | "treeNode" | "structure";

// Polymorphic entity as it appears in deltas ("$t" discriminator).
export type Entity =
  | ({ $t: "settings" } & MapSettings)
  | ({ $t: "layer" } & Layer)
  | ({ $t: "object" } & PlacedObject)
  | ({ $t: "character" } & Character)
  | ({ $t: "relationship" } & Relationship)
  | ({ $t: "title" } & Title)
  | ({ $t: "chunk" } & RegionChunk)
  | ({ $t: "biome" } & BiomeRegion)
  | ({ $t: "river" } & River)
  | ({ $t: "elevation" } & ElevationSource)
  | ({ $t: "treeNode" } & TreeNodePosition)
  | ({ $t: "structure" } & Structure);

export interface MapSnapshot {
  revision: number;
  access: "owner" | "viewer";
  ownerName: string;
  settings: MapSettings;
  layers: Layer[];
  objects: PlacedObject[];
  characters: Character[];
  relationships: Relationship[];
  titles: Title[];
  chunks: RegionChunk[];
  biomes: BiomeRegion[];
  rivers: River[];
  elevation: ElevationSource[];
  treeNodes: TreeNodePosition[];
  structures?: Structure[];
}

// What C# sends after each applied change: the new values and the deleted ids.
export interface Delta {
  upserts: Entity[];
  deletes: { kind: EntityKind; id: Guid }[];
}
