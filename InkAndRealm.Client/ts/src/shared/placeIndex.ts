// A spatial index of placed objects and characters by where they stand, for drawing tiles (worker)
// and hit testing (main thread). Each item caches its drawn rect (from the registry) and its
// ground height (per height-field version).

import { AssetRegistry, LocalRect } from "./assets";
import { TerrainModel } from "./heightField";
import { Placeable, localRectOf } from "./placement";

export interface PlaceItem {
  p: Placeable;
  cell: number;
  rect: LocalRect | null;
  z: number;
  zVersion: number;
  stamp: number;
}

export type WorldRect = [number, number, number, number];

const OFFSET = 32;

export class PlaceIndex {
  readonly items = new Map<string, PlaceItem>();
  private readonly cells = new Map<number, PlaceItem[]>();
  private cellSize = 32;
  private cols = 1;
  private stamp = 0;
  // How far any item's drawn rect reaches from its ground point (grows, never shrinks).
  reach: LocalRect = { x0: -2, y0: -4, x1: 2, y1: 1 };

  constructor(private readonly registry: AssetRegistry, private readonly terrain: () => TerrainModel) {}

  reset(mapWidth: number, mapHeight: number): void {
    this.items.clear();
    this.cells.clear();
    this.cellSize = Math.max(16, Math.max(mapWidth, mapHeight) / 256);
    this.cols = Math.ceil(mapWidth / this.cellSize) + 2 * OFFSET;
  }

  refreshRects(): void {
    this.reach = { x0: -2, y0: -4, x1: 2, y1: 1 };
    for (const item of this.items.values()) {
      item.rect = null;
      this.rectOf(item);
    }
  }

  private cellOf(x: number, y: number): number {
    const cx = Math.max(0, Math.min(this.cols - 1, Math.floor(x / this.cellSize) + OFFSET));
    const cy = Math.floor(y / this.cellSize) + OFFSET;
    return cy * this.cols + cx;
  }

  add(p: Placeable): PlaceItem {
    this.remove(p.id);
    const item: PlaceItem = { p, cell: this.cellOf(p.x, p.y), rect: null, z: 0, zVersion: -1, stamp: 0 };
    this.items.set(p.id, item);
    let list = this.cells.get(item.cell);
    if (!list) { list = []; this.cells.set(item.cell, list); }
    list.push(item);
    this.rectOf(item);
    return item;
  }

  remove(id: string): PlaceItem | null {
    const item = this.items.get(id);
    if (!item) return null;
    this.items.delete(id);
    const list = this.cells.get(item.cell);
    if (list) {
      const index = list.indexOf(item);
      if (index >= 0) {
        list[index] = list[list.length - 1];
        list.pop();
      }
      if (list.length === 0) this.cells.delete(item.cell);
    }
    return item;
  }

  rectOf(item: PlaceItem): LocalRect {
    if (!item.rect) {
      item.rect = localRectOf(this.registry, item.p);
      const r = item.rect;
      if (r.x0 < this.reach.x0) this.reach.x0 = r.x0;
      if (r.y0 < this.reach.y0) this.reach.y0 = r.y0;
      if (r.x1 > this.reach.x1) this.reach.x1 = r.x1;
      if (r.y1 > this.reach.y1) this.reach.y1 = r.y1;
    }
    return item.rect;
  }

  zOf(item: PlaceItem): number {
    const model = this.terrain();
    if (item.zVersion !== model.version) {
      item.z = model.isEmpty ? 0 : model.heightAt(item.p.x, item.p.y);
      item.zVersion = model.version;
    }
    return item.z;
  }

  drawnRect(item: PlaceItem): WorldRect {
    const r = this.rectOf(item);
    const z = this.zOf(item);
    return [item.p.x + r.x0, item.p.y - z + r.y0, item.p.x + r.x1, item.p.y - z + r.y1];
  }

  // Items whose drawn rect (grown by pad meters) overlaps the drawn-space rect.
  query(minX: number, minY: number, maxX: number, maxY: number, pad: number, visit: (item: PlaceItem) => void): void {
    if (this.items.size === 0) return;
    const model = this.terrain();
    const reach = this.reach;
    const gx0 = minX - reach.x1 - pad, gx1 = maxX - reach.x0 + pad;
    const gy0 = minY - reach.y1 + Math.min(0, model.minZ) - pad;
    const gy1 = maxY - reach.y0 + Math.max(0, model.maxZ) + pad;
    const c0 = Math.max(0, Math.floor(gx0 / this.cellSize) + OFFSET);
    const c1 = Math.min(this.cols - 1, Math.floor(gx1 / this.cellSize) + OFFSET);
    const r0 = Math.floor(gy0 / this.cellSize) + OFFSET;
    const r1 = Math.floor(gy1 / this.cellSize) + OFFSET;
    const stamp = ++this.stamp;
    // Wide queries (zoomed far out) walk the items instead of empty cells.
    if ((c1 - c0 + 1) * (r1 - r0 + 1) > this.items.size * 2) {
      for (const item of this.items.values()) this.test(item, stamp, minX, minY, maxX, maxY, pad, visit);
      return;
    }
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        const list = this.cells.get(r * this.cols + c);
        if (!list) continue;
        for (let i = 0; i < list.length; i++) this.test(list[i], stamp, minX, minY, maxX, maxY, pad, visit);
      }
    }
  }

  private test(item: PlaceItem, stamp: number, minX: number, minY: number, maxX: number, maxY: number, pad: number, visit: (item: PlaceItem) => void): void {
    if (item.stamp === stamp) return;
    item.stamp = stamp;
    const rect = this.rectOf(item);
    const z = this.zOf(item);
    const x = item.p.x, y = item.p.y - z;
    if (x + rect.x1 + pad < minX || x + rect.x0 - pad > maxX || y + rect.y1 + pad < minY || y + rect.y0 - pad > maxY) return;
    visit(item);
  }
}

// Many small rects (a bulk change) become their bounding rect.
export function mergeIfMany(rects: WorldRect[], max = 256): WorldRect[] {
  if (rects.length <= max) return rects;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const r of rects) {
    if (r[0] < x0) x0 = r[0];
    if (r[1] < y0) y0 = r[1];
    if (r[2] > x1) x1 = r[2];
    if (r[3] > y1) y1 = r[3];
  }
  return [[x0, y0, x1, y1]];
}
