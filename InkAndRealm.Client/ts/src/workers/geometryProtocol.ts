// Messages between the editor and geometry.worker (land, water and biome edits).

import type { RegionOp } from "../shared/regions";
import type { BiomeRegion, Delta, Layer, MapSettings, RegionChunk } from "../shared/types";

// minSize: meters; pieces and holes smaller than minSize² (or thinner than minSize / 4) are dropped.
export type GeometryJob =
  | { kind: "stroke"; points: number[]; radius: number; op: RegionOp; minSize: number }
  | { kind: "polygon"; points: number[]; op: RegionOp; minSize: number }
  | { kind: "fill"; x: number; y: number; op: RegionOp; minSize: number };

export interface GeometryEdit {
  ownerId: string;
  cx: number;
  cy: number;
  before: number; // fingerprint of the chunk the edit was computed from (0: none)
  geometry: string | null; // base64 geometry blob; null deletes the chunk
}

export interface RegionSubset {
  settings: MapSettings | null;
  layers: Layer[];
  chunks: RegionChunk[];
  biomes: BiomeRegion[];
}

export type ToGeometry =
  | { t: "load"; subset: RegionSubset }
  | { t: "delta"; delta: Delta }
  | { t: "job"; id: number; job: GeometryJob };

export type FromGeometry = { t: "result"; id: number; edits: GeometryEdit[]; ms: number; message?: string };
