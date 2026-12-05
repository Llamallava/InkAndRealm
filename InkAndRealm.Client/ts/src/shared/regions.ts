// Land, water and biome editing on the chunk grid (refactor-plan.md, section F). Pure functions over
// clipper2-ts integer paths in centimeters, so chunk borders are exact and results repeatable.
// Runs in geometry.worker; ts/test/regions.test.ts covers it.
//
// The land mask holds the opposite of the map's base: water areas on a land map, land areas on a
// water map. "Add land" therefore subtracts from the mask on a land map and adds to it on a water
// map. Biomes are kept inside land, water styles (swamp, deep ocean) inside water.

import {
  ClipType, EndType, FillRule, JoinType, Path64, Paths64, PointInPolygonResult, PolyPath64, PolyTree64, Rect64,
  area, booleanOp, booleanOpWithPolyTree, getBoundsPaths, inflatePaths, pointInPolygon, ramerDouglasPeucker, rectClip,
} from "clipper2-ts";
import { bytesToBase64, encodeBytes } from "./geometryBlob";

export const SCALE = 100; // integer units per meter

export interface Grid {
  chunkSize: number;
  width: number;
  height: number;
}

export interface ChunkRead {
  paths: Paths64;
  fingerprint: number; // of the stored geometry (0: no chunk)
}

// What the operations read: the current chunks.
export interface RegionWorld {
  grid: Grid;
  baseIsLand: boolean;
  landMaskId: string;
  read(ownerId: string, cx: number, cy: number): ChunkRead;
  biomesAt(cx: number, cy: number): string[];
  // Whether a biome is a water style (kept on water) rather than a land biome.
  isWaterStyle(biomeId: string): boolean;
  // Cells that hold a chunk of the owner (for fills).
  cellsOf(ownerId: string): [number, number][];
}

export type RegionOp =
  | { kind: "land" }
  | { kind: "water" }
  // onWater: a water style, painted only on water.
  | { kind: "biome"; biomeId: string; onWater?: boolean }
  | { kind: "biomeErase"; biomeId: string };

export interface ChunkEdit {
  ownerId: string;
  cx: number;
  cy: number;
  before: number;
  paths: Paths64; // empty: delete the chunk
}

// ── Conversions ──────────────────────────────────────────────────────────────────

export function toPath(points: ArrayLike<number>, stride = 2): Path64 {
  const path: Path64 = [];
  for (let i = 0; i + 1 < points.length; i += stride) {
    const x = Math.round(points[i] * SCALE), y = Math.round(points[i + 1] * SCALE);
    const last = path[path.length - 1];
    if (!last || last.x !== x || last.y !== y) path.push({ x, y });
  }
  return path;
}

export function ringsToPaths(rings: ArrayLike<number>[]): Paths64 {
  const paths: Paths64 = [];
  for (const ring of rings) {
    const path = toPath(ring);
    if (path.length >= 3) paths.push(path);
  }
  return paths;
}

export function pathsToRings(paths: Paths64): Float32Array[] {
  return paths.map((path) => {
    const ring = new Float32Array(path.length * 2);
    for (let i = 0; i < path.length; i++) {
      ring[i * 2] = path[i].x / SCALE;
      ring[i * 2 + 1] = path[i].y / SCALE;
    }
    return ring;
  });
}

// Geometry blob (base64) for a chunk, or null when the chunk is empty.
export function encodePaths(paths: Paths64): string | null {
  return paths.length === 0 ? null : bytesToBase64(encodeBytes(pathsToRings(paths), 2));
}

// FNV-1a over the stored base64 text; C# computes the same (RegionTool) to detect stale edits.
export function fingerprint(geometry: string | null | undefined): number {
  if (!geometry) return 0;
  let h = 0x811c9dc5;
  for (let i = 0; i < geometry.length; i++) {
    h ^= geometry.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0 || 1;
}

// ── Shapes ───────────────────────────────────────────────────────────────────────

// A brush stroke: the polyline (meters, flat x/y pairs) widened by radius.
export function strokeShape(points: ArrayLike<number>, radius: number): Paths64 {
  const r = Math.max(1, radius * SCALE);
  let path = toPath(points);
  if (path.length === 0) return [];
  if (path.length > 2) path = ramerDouglasPeucker(path, r / 8);
  return inflatePaths([path], r, JoinType.Round, EndType.Round, 2, Math.max(1, r * 0.004));
}

// A lasso or clicked polygon (meters). Self-crossings count as inside (non-zero).
export function polygonShape(points: ArrayLike<number>): Paths64 {
  const path = toPath(points);
  if (path.length < 3) return [];
  return booleanOp(ClipType.Union, [path], null, FillRule.NonZero);
}

// ── Cells ────────────────────────────────────────────────────────────────────────

export function cellRect(grid: Grid, cx: number, cy: number): Rect64 {
  const s = grid.chunkSize;
  return {
    left: Math.round(Math.max(0, cx * s) * SCALE),
    top: Math.round(Math.max(0, cy * s) * SCALE),
    right: Math.round(Math.min(grid.width, (cx + 1) * s) * SCALE),
    bottom: Math.round(Math.min(grid.height, (cy + 1) * s) * SCALE),
  };
}

function rectPath(r: Rect64): Path64 {
  return [{ x: r.left, y: r.top }, { x: r.right, y: r.top }, { x: r.right, y: r.bottom }, { x: r.left, y: r.bottom }];
}

export function cellCount(grid: Grid): [number, number] {
  return [Math.max(1, Math.ceil(grid.width / grid.chunkSize - 1e-9)), Math.max(1, Math.ceil(grid.height / grid.chunkSize - 1e-9))];
}

// Cells a shape (or any bounds in integer units) touches, inside the map.
export function cellsIn(grid: Grid, bounds: Rect64): [number, number][] {
  const [nx, ny] = cellCount(grid);
  const unit = grid.chunkSize * SCALE;
  const x0 = Math.max(0, Math.floor(bounds.left / unit)), x1 = Math.min(nx - 1, Math.floor((bounds.right - 1) / unit));
  const y0 = Math.max(0, Math.floor(bounds.top / unit)), y1 = Math.min(ny - 1, Math.floor((bounds.bottom - 1) / unit));
  const cells: [number, number][] = [];
  for (let cy = y0; cy <= y1; cy++) for (let cx = x0; cx <= x1; cx++) cells.push([cx, cy]);
  return cells;
}

// ── Operations ───────────────────────────────────────────────────────────────────

const union = (a: Paths64, b: Paths64) => booleanOp(ClipType.Union, a, b, FillRule.NonZero);
const difference = (a: Paths64, b: Paths64) => booleanOp(ClipType.Difference, a, b, FillRule.NonZero);
const intersect = (a: Paths64, b: Paths64) => booleanOp(ClipType.Intersection, a, b, FillRule.NonZero);

// Drops pieces and pinholes smaller than minArea (integer units squared), and slivers: pieces
// whose mean width (2·area / perimeter) is under a quarter of that size, such as the thin strip a
// stroke leaves along an edge it almost covered.
export function clean(paths: Paths64, minArea: number, before: Paths64 = []): Paths64 {
  const minWidth = Math.sqrt(minArea) / 4;
  // Pieces the edit did not touch are kept whatever their size.
  const untouched = new Set(before.map((p) => `${p.length}:${area(p)}`));
  return paths.filter((p) => {
    if (p.length < 3) return false;
    if (untouched.has(`${p.length}:${area(p)}`)) return true;
    const a = Math.abs(area(p));
    if (a < minArea) return false;
    let perimeter = 0;
    for (let i = 0; i < p.length; i++) {
      const q = p[(i + 1) % p.length];
      perimeter += Math.hypot(q.x - p[i].x, q.y - p[i].y);
    }
    return (2 * a) / perimeter >= minWidth;
  });
}

function totalArea(paths: Paths64): number {
  let sum = 0;
  for (const p of paths) sum += area(p);
  return sum;
}

function vertexCount(paths: Paths64): number {
  let n = 0;
  for (const p of paths) n += p.length;
  return n;
}

function unchanged(before: Paths64, after: Paths64): boolean {
  return Math.abs(totalArea(before) - totalArea(after)) < 1 && vertexCount(before) === vertexCount(after);
}

function landIn(world: RegionWorld, mask: Paths64, rect: Rect64): Paths64 {
  return world.baseIsLand ? difference([rectPath(rect)], mask) : mask;
}

function waterIn(world: RegionWorld, mask: Paths64, rect: Rect64): Paths64 {
  return world.baseIsLand ? mask : difference([rectPath(rect)], mask);
}

// Smallest piece kept, in square meters, for a stroke of the given radius (or a screen tolerance).
export function minAreaFor(meters: number): number {
  const side = Math.max(0.01, meters) * SCALE;
  return side * side;
}

// The touched cells as one block: an edit works on an owner's pieces merged across the block, so a
// piece a cell only just contains (the corner of a big stroke) is judged by the whole piece, not by
// the bit inside that cell.
interface Block {
  grid: Grid;
  cells: [number, number][];
  rect: Rect64;
  mapRect: Rect64;
}

function blockFor(world: RegionWorld, shape: Paths64): Block | null {
  const cells = cellsIn(world.grid, getBoundsPaths(shape)).filter(([cx, cy]) => {
    const r = cellRect(world.grid, cx, cy);
    return r.right > r.left && r.bottom > r.top;
  });
  if (cells.length === 0) return null;
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const [cx, cy] of cells) {
    const r = cellRect(world.grid, cx, cy);
    left = Math.min(left, r.left); top = Math.min(top, r.top);
    right = Math.max(right, r.right); bottom = Math.max(bottom, r.bottom);
  }
  const mapRect = { left: 0, top: 0, right: Math.round(world.grid.width * SCALE), bottom: Math.round(world.grid.height * SCALE) };
  return { grid: world.grid, cells, rect: { left, top, right, bottom }, mapRect };
}

interface BlockRead {
  cells: Map<string, ChunkRead>;
  merged: Paths64;
}

function readBlock(world: RegionWorld, ownerId: string, block: Block): BlockRead {
  const cells = new Map<string, ChunkRead>();
  const pieces: Paths64 = [];
  for (const [cx, cy] of block.cells) {
    const read = world.read(ownerId, cx, cy);
    cells.set(`${cx},${cy}`, read);
    pieces.push(...read.paths);
  }
  return { cells, merged: pieces.length > 0 ? union(pieces, []) : [] };
}

// Whether a ring reaches the block's edge where the block doesn't end at the map's edge: the piece
// carries on into a cell outside the block, so its size here says nothing.
function continuesOutside(path: Path64, block: Block): boolean {
  const { rect, mapRect } = block;
  for (const p of path) {
    if ((p.x <= rect.left && rect.left > mapRect.left) || (p.x >= rect.right && rect.right < mapRect.right)
      || (p.y <= rect.top && rect.top > mapRect.top) || (p.y >= rect.bottom && rect.bottom < mapRect.bottom)) return true;
  }
  return false;
}

// Cleans the block's new geometry, cuts it back into cells, and returns the cells that changed.
function writeBlock(ownerId: string, block: Block, before: BlockRead, after: Paths64, minArea: number): { edits: ChunkEdit[]; merged: Paths64 } {
  const kept = after.filter((p) => continuesOutside(p, block));
  const judged = clean(after.filter((p) => !continuesOutside(p, block)), minArea, before.merged);
  // Re-merge with the rings' own winding (Clipper's outers are positive, holes negative): a dropped
  // pinhole fills in, and a hole whose outer was dropped stays empty.
  const rings = [...kept, ...judged];
  const merged = rings.length > 0 ? booleanOp(ClipType.Union, rings, null, FillRule.Positive) : [];
  const edits: ChunkEdit[] = [];
  for (const [cx, cy] of block.cells) {
    const old = before.cells.get(`${cx},${cy}`)!;
    const cell = merged.length > 0 ? intersect(merged, [rectPath(cellRect(block.grid, cx, cy))]) : [];
    if (sameArea(old.paths, cell)) continue;
    edits.push({ ownerId, cx, cy, before: old.fingerprint, paths: cell });
  }
  return { edits, merged };
}

// The same area to the square centimeter: nothing to store.
function sameArea(before: Paths64, after: Paths64): boolean {
  if (before.length === 0 && after.length === 0) return true;
  if (unchanged(before, after)) return true;
  const xor = booleanOp(ClipType.Xor, before, after, FillRule.NonZero);
  return Math.abs(totalArea(xor)) < 1;
}

// Applies a shape (integer units) to every chunk it touches. Returns the changed chunks.
export function applyShape(world: RegionWorld, op: RegionOp, shape: Paths64, minArea: number): ChunkEdit[] {
  if (shape.length === 0) return [];
  const block = blockFor(world, shape);
  if (!block) return [];
  const s = rectClip(block.rect, shape);
  if (s.length === 0) return [];
  const maskId = world.landMaskId;
  const mask = readBlock(world, maskId, block);

  if (op.kind === "land" || op.kind === "water") {
    const addToMask = (op.kind === "water") === world.baseIsLand;
    const written = writeBlock(maskId, block, mask, addToMask ? union(mask.merged, s) : difference(mask.merged, s), minArea);
    const edits = written.edits;
    // Land biomes stay on land, water styles on water: painting one trims the other kind.
    const keep = op.kind === "water" ? landIn(world, written.merged, block.rect) : waterIn(world, written.merged, block.rect);
    const biomeIds = new Set<string>();
    for (const [cx, cy] of block.cells) for (const id of world.biomesAt(cx, cy)) biomeIds.add(id);
    for (const biomeId of biomeIds) {
      if (world.isWaterStyle(biomeId) !== (op.kind === "land")) continue;
      const biome = readBlock(world, biomeId, block);
      if (biome.merged.length === 0) continue;
      edits.push(...writeBlock(biomeId, block, biome, intersect(biome.merged, keep), minArea).edits);
    }
    return edits;
  }

  const biome = readBlock(world, op.biomeId, block);
  if (op.kind === "biome") {
    const ground = op.onWater ? waterIn(world, mask.merged, block.rect) : landIn(world, mask.merged, block.rect);
    const add = intersect(s, ground);
    if (add.length === 0) return [];
    return writeBlock(op.biomeId, block, biome, union(biome.merged, add), minArea).edits;
  }
  if (biome.merged.length === 0) return [];
  return writeBlock(op.biomeId, block, biome, difference(biome.merged, s), minArea).edits;
}

// ── Fill ─────────────────────────────────────────────────────────────────────────

export interface Component {
  paths: Paths64; // outer ring and its holes
  open: boolean; // touches the map edge (the open sea, or land running off the map)
}

// The whole map's land, merged across chunks.
export function landAll(world: RegionWorld): Paths64 {
  const [nx, ny] = cellCount(world.grid);
  const pieces: Paths64 = [];
  if (world.baseIsLand) {
    const water: Paths64 = [];
    for (const [cx, cy] of world.cellsOf(world.landMaskId)) water.push(...world.read(world.landMaskId, cx, cy).paths);
    const map = rectPath({ left: 0, top: 0, right: Math.round(world.grid.width * SCALE), bottom: Math.round(world.grid.height * SCALE) });
    return difference([map], union(water, []));
  }
  for (const [cx, cy] of world.cellsOf(world.landMaskId)) {
    if (cx < nx && cy < ny) pieces.push(...world.read(world.landMaskId, cx, cy).paths);
  }
  return union(pieces, []);
}

// The connected land ("land") or water ("water") area under a point, or null.
export function componentAt(world: RegionWorld, kind: "land" | "water", x: number, y: number): Component | null {
  const w = Math.round(world.grid.width * SCALE), h = Math.round(world.grid.height * SCALE);
  const land = landAll(world);
  const region = kind === "land" ? land : difference([rectPath({ left: 0, top: 0, right: w, bottom: h })], land);
  const tree = new PolyTree64();
  booleanOpWithPolyTree(ClipType.Union, region, null, tree, FillRule.NonZero);
  const pt = { x: Math.round(x * SCALE), y: Math.round(y * SCALE) };
  const inside = (path: Path64) => pointInPolygon(pt, path) !== PointInPolygonResult.IsOutside;
  // Outer rings sit at even depths; their children are holes, whose children are outers again.
  const search = (node: PolyPath64): Component | null => {
    for (let i = 0; i < node.count; i++) {
      const outer = node.child(i) as PolyPath64;
      if (!outer.poly || !inside(outer.poly)) continue;
      let inHole = false;
      for (let j = 0; j < outer.count; j++) {
        const hole = outer.child(j) as PolyPath64;
        if (hole.poly && inside(hole.poly)) {
          inHole = true;
          const deeper = search(hole);
          if (deeper) return deeper;
        }
      }
      if (inHole) continue;
      const paths: Paths64 = [outer.poly];
      for (let j = 0; j < outer.count; j++) {
        const hole = outer.child(j) as PolyPath64;
        if (hole.poly) paths.push(hole.poly);
      }
      const b = getBoundsPaths([outer.poly]);
      return { paths, open: b.left <= 0 || b.top <= 0 || b.right >= w || b.bottom >= h };
    }
    return null;
  };
  return search(tree);
}

// ── Starter land mass (the former editor's generator, made repeatable) ──────────

// A rounded, wavy island of about `radius` meters around (cx, cy), kept inside the map.
export function starterLandMass(seed: number, cx: number, cy: number, radius: number, width: number, height: number): number[] {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const pad = Math.min(width, height) * 0.01;
  const r = Math.max(1, Math.min(radius, width / 2 - pad, height / 2 - pad));
  const x0 = Math.min(Math.max(cx, r + pad), width - r - pad);
  const y0 = Math.min(Math.max(cy, r + pad), height - r - pad);
  const count = 22 + Math.floor(next() * 14);
  const step = (Math.PI * 2) / count;
  const phaseA = next() * Math.PI * 2, phaseB = next() * Math.PI * 2;
  const waveA = 0.16 + next() * 0.1, waveB = 0.06 + next() * 0.07;
  const raw: number[] = [];
  for (let i = 0; i < count; i++) {
    const base = i * step;
    const angle = base + (next() - 0.5) * step * 0.45;
    const scale = Math.min(1.32, Math.max(0.58, 1 + waveA * Math.sin(base * 2 + phaseA) + waveB * Math.sin(base * 5 + phaseB) + (next() - 0.5) * 0.26));
    raw.push(
      Math.min(width - pad, Math.max(pad, x0 + Math.cos(angle) * r * scale)),
      Math.min(height - pad, Math.max(pad, y0 + Math.sin(angle) * r * scale)));
  }
  // Two rounds of corner cutting (Chaikin) for a soft outline; the coast detail adds the rest.
  let points = raw;
  for (let round = 0; round < 2; round++) {
    const n = points.length / 2;
    const out: number[] = [];
    for (let i = 0; i < n; i++) {
      const ax = points[i * 2], ay = points[i * 2 + 1];
      const bx = points[((i + 1) % n) * 2], by = points[((i + 1) % n) * 2 + 1];
      out.push(ax * 0.75 + bx * 0.25, ay * 0.75 + by * 0.25, ax * 0.25 + bx * 0.75, ay * 0.25 + by * 0.75);
    }
    points = out;
  }
  return points;
}
