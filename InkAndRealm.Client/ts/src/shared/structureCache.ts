// Built structures for the map mirror (structures.ts), rebuilt when a structure changes or the
// ground under it moves. Used by the objects tile worker, map images and the editor (picking).

import type { TerrainModel } from "./heightField";
import type { MapMirror } from "./mirror";
import { BuiltStructure, Drawable, buildStructure } from "./structures";
import type { Structure } from "./types";

export type WorldRect = [number, number, number, number];

export class StructureCache {
  private readonly built = new Map<string, BuiltStructure | null>();
  private readonly source = new Map<string, Structure>();
  private terrainVersion = -1;

  constructor(private readonly mirror: MapMirror, private readonly terrain: () => TerrainModel, private readonly version: () => number) {}

  private sync(): void {
    const v = this.version();
    if (v !== this.terrainVersion) {
      this.terrainVersion = v;
      this.built.clear();
      this.source.clear();
    }
  }

  get(id: string): BuiltStructure | null {
    this.sync();
    const st = this.mirror.structures.get(id);
    if (!st) return null;
    if (this.source.get(id) !== st) {
      const model = this.terrain();
      this.built.set(id, buildStructure(st, { ground: (x, y) => model.heightAt(x, y) }));
      this.source.set(id, st);
    }
    return this.built.get(id) ?? null;
  }

  all(): BuiltStructure[] {
    const out: BuiltStructure[] = [];
    for (const id of this.mirror.structures.keys()) {
      const b = this.get(id);
      if (b) out.push(b);
    }
    return out;
  }

  // Forget a structure's build (call after the mirror changed it) and return the area it covered.
  invalidate(id: string): WorldRect | null {
    const old = this.built.get(id);
    this.built.delete(id);
    this.source.delete(id);
    return old ? old.bounds : null;
  }

  clear(): void {
    this.built.clear();
    this.source.clear();
  }

  // Drawables of visible structures whose drawn area meets the rect.
  query(x0: number, y0: number, x1: number, y1: number, visible: (b: BuiltStructure) => boolean, out: { built: BuiltStructure; drawable: Drawable }[]): void {
    for (const b of this.all()) {
      const [bx0, by0, bx1, by1] = b.bounds;
      if (bx1 < x0 || bx0 > x1 || by1 < y0 || by0 > y1) continue;
      if (!visible(b)) continue;
      for (const d of b.drawables) {
        const [dx0, dy0, dx1, dy1] = d.bounds;
        if (dx1 < x0 || dx0 > x1 || dy1 < y0 || dy0 > y1) continue;
        out.push({ built: b, drawable: d });
      }
    }
  }

  // How far drawn structures reach outside the map (heights and shadows), for tile bounds.
  reach(width: number, height: number): WorldRect {
    let x0 = 0, y0 = 0, x1 = 0, y1 = 0;
    for (const b of this.all()) {
      x0 = Math.max(x0, -b.bounds[0]);
      y0 = Math.max(y0, -b.bounds[1]);
      x1 = Math.max(x1, b.bounds[2] - width);
      y1 = Math.max(y1, b.bounds[3] - height);
    }
    return [x0, y0, x1, y1];
  }
}
