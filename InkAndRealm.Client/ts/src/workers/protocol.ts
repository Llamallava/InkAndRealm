// Messages between the main thread and tiles.worker.
//
// Tiles are world-aligned squares of TILE_PX device pixels at power-of-two scales: at level L a
// tile covers TILE_PX / 2^L meters and is drawn at 2^L device px per meter. Tile (L, tx, ty)
// covers x in [tx, tx + 1) * size and y in [ty, ty + 1) * size.
//
// The worker keeps no bitmaps. It remembers which tiles it has delivered and, when data changes,
// forgets the ones that changed and tells the main thread (invalidate), which re-requests them
// while it keeps showing the stale ones. Messages arrive in order, so a tile rendered before a
// change always reaches the main thread before that change's invalidate.

import type { RegistryJson } from "../shared/assets";
import type { Delta } from "../shared/types";

export const TILE_PX = 256;
export const MIN_LEVEL = -16;
export const MAX_LEVEL = 9;

export type TileRole = "ground" | "objects";

export const tileKey = (level: number, tx: number, ty: number): string => `${level}/${tx}/${ty}`;
export const tileSize = (level: number): number => TILE_PX / Math.pow(2, level);

export interface ObjectOptions {
  hiddenIds: string[];
  highlightCharacters: boolean;
}

export type ToWorker =
  | { t: "init"; role: TileRole; baseUri: string; dpr: number; registry: RegistryJson | null }
  // The snapshot as the server sent it (JSON bytes), parsed in the worker.
  | { t: "load"; bytes: Uint8Array }
  | { t: "delta"; delta: Delta }
  | { t: "registry"; registry: RegistryJson | null }
  | { t: "image"; url: string; bitmap: ImageBitmap | null }
  | { t: "options"; options: ObjectOptions }
  | { t: "dpr"; dpr: number }
  // Tiles wanted, most important first (flat level, tx, ty triples), and tiles the main thread
  // dropped from its cache since the last request (so they can be delivered again).
  | { t: "want"; tiles: number[]; evicted: string[] };

export type FromWorker =
  | { t: "tile"; level: number; tx: number; ty: number; bitmap: ImageBitmap; ms: number }
  // World rects (minX, minY, maxX, maxY quads) whose tiles changed; null means everything.
  | { t: "invalidate"; rects: number[] | null }
  | { t: "invalidateTiles"; keys: string[]; image?: boolean }
  | { t: "need"; url: string }
  | { t: "error"; message: string };
