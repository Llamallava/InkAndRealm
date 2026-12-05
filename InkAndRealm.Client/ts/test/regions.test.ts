// Land, water and biome operations on the chunk grid (src/shared/regions.ts).
import { describe, expect, it } from "vitest";
import { Paths64, area } from "clipper2-ts";
import {
  ChunkEdit, RegionWorld, SCALE, applyShape, cellRect, componentAt, encodePaths, fingerprint, minAreaFor, pathsToRings,
  polygonShape, ringsToPaths, starterLandMass, strokeShape,
} from "../src/shared/regions";

const MASK = "mask";

// A world held in memory: chunks keyed "owner|cx|cy" as stored geometry (base64), like the mirror.
class TestWorld implements RegionWorld {
  readonly chunks = new Map<string, string>();
  readonly waterStyles = new Set<string>();
  constructor(public baseIsLand: boolean, public grid = { chunkSize: 100, width: 400, height: 300 }, public landMaskId = MASK) {}

  isWaterStyle(biomeId: string): boolean {
    return this.waterStyles.has(biomeId);
  }

  read(ownerId: string, cx: number, cy: number) {
    const geometry = this.chunks.get(`${ownerId}|${cx}|${cy}`) ?? null;
    if (!geometry) return { paths: [] as Paths64, fingerprint: 0 };
    return { paths: ringsToPaths(decodeRings(geometry)), fingerprint: fingerprint(geometry) };
  }

  biomesAt(cx: number, cy: number): string[] {
    const ids = new Set<string>();
    for (const key of this.chunks.keys()) {
      const [owner, x, y] = key.split("|");
      if (owner !== this.landMaskId && Number(x) === cx && Number(y) === cy) ids.add(owner);
    }
    return Array.from(ids);
  }

  cellsOf(ownerId: string): [number, number][] {
    const cells: [number, number][] = [];
    for (const key of this.chunks.keys()) {
      const [owner, x, y] = key.split("|");
      if (owner === ownerId) cells.push([Number(x), Number(y)]);
    }
    return cells;
  }

  commit(edits: ChunkEdit[]): void {
    for (const e of edits) {
      const key = `${e.ownerId}|${e.cx}|${e.cy}`;
      expect(e.before).toBe(fingerprint(this.chunks.get(key)));
      const geometry = encodePaths(e.paths);
      if (geometry) this.chunks.set(key, geometry); else this.chunks.delete(key);
    }
  }

  // Square meters of an owner's chunks.
  area(ownerId: string): number {
    let sum = 0;
    for (const [key, geometry] of this.chunks) {
      if (key.startsWith(ownerId + "|")) for (const p of ringsToPaths(decodeRings(geometry))) sum += area(p);
    }
    return Math.abs(sum) / (SCALE * SCALE);
  }
}

import { decode } from "../src/shared/geometryBlob";
const decodeRings = (geometry: string) => decode(geometry).rings;

const square = (x0: number, y0: number, x1: number, y1: number) => [x0, y0, x1, y0, x1, y1, x0, y1];
const tiny = minAreaFor(0.5);

describe("regions on a land map (the mask holds water)", () => {
  it("water across a chunk border splits into both chunks, and land puts it back", () => {
    const world = new TestWorld(true);
    world.commit(applyShape(world, { kind: "water" }, polygonShape(square(50, 50, 150, 120)), tiny));
    expect(world.cellsOf(MASK).sort()).toEqual([[0, 0], [1, 0], [0, 1], [1, 1]].sort());
    expect(world.area(MASK)).toBeCloseTo(100 * 70, 1);
    // Every piece stays inside its own cell.
    for (const [cx, cy] of world.cellsOf(MASK)) {
      const r = cellRect(world.grid, cx, cy);
      for (const p of world.read(MASK, cx, cy).paths) for (const v of p) {
        expect(v.x).toBeGreaterThanOrEqual(r.left);
        expect(v.x).toBeLessThanOrEqual(r.right);
        expect(v.y).toBeGreaterThanOrEqual(r.top);
        expect(v.y).toBeLessThanOrEqual(r.bottom);
      }
    }
    world.commit(applyShape(world, { kind: "land" }, polygonShape(square(40, 40, 160, 130)), tiny));
    expect(world.cellsOf(MASK)).toEqual([]);
  });

  it("a brush stroke covers its swept area", () => {
    const world = new TestWorld(true);
    world.commit(applyShape(world, { kind: "water" }, strokeShape([20, 150, 380, 150], 10), tiny));
    // A 360 m stroke 20 m wide with round ends: 360·20 + π·10².
    expect(world.area(MASK)).toBeGreaterThan(360 * 20 + Math.PI * 100 * 0.97);
    expect(world.area(MASK)).toBeLessThan(360 * 20 + Math.PI * 100 * 1.01);
  });

  it("biomes stay on land: painting skips water, water trims them", () => {
    const world = new TestWorld(true);
    world.commit(applyShape(world, { kind: "water" }, polygonShape(square(0, 0, 100, 300)), tiny));
    world.commit(applyShape(world, { kind: "biome", biomeId: "forest" }, polygonShape(square(50, 50, 250, 150)), tiny));
    expect(world.area("forest")).toBeCloseTo(150 * 100, 1);
    world.commit(applyShape(world, { kind: "water" }, polygonShape(square(100, 0, 150, 300)), tiny));
    expect(world.area("forest")).toBeCloseTo(100 * 100, 1);
    world.commit(applyShape(world, { kind: "biomeErase", biomeId: "forest" }, polygonShape(square(0, 0, 400, 300)), tiny));
    expect(world.cellsOf("forest")).toEqual([]);
  });

  it("drops slivers smaller than the minimum area", () => {
    const world = new TestWorld(true);
    world.commit(applyShape(world, { kind: "water" }, polygonShape(square(10, 10, 60, 60)), tiny));
    // Leave a 0.2 m strip of water: removed as a sliver.
    world.commit(applyShape(world, { kind: "land" }, polygonShape(square(10, 10, 60, 59.8)), minAreaFor(2)));
    expect(world.cellsOf(MASK)).toEqual([]);
  });

  it("keeps small islands a big stroke passes by", () => {
    const world = new TestWorld(false);
    world.commit(applyShape(world, { kind: "land" }, polygonShape(square(10, 10, 11, 11)), minAreaFor(0.1))); // 1 m²
    world.commit(applyShape(world, { kind: "land" }, strokeShape([40, 10, 90, 10], 20), minAreaFor(5)));
    expect(world.area(MASK)).toBeGreaterThan(50 * 40 + 1);
    expect(world.area(MASK)).toBeLessThan(50 * 40 + Math.PI * 400 + 1.5);
    const island = world.read(MASK, 0, 0).paths.filter((p) => Math.abs(area(p)) / SCALE ** 2 < 2);
    expect(island.length).toBe(1);
  });

  it("keeps the corner of a big shape that a cell only just contains", () => {
    // The 5 x 5 m corner in cell (1, 1) is under the 100 m² minimum, but it's part of a big piece.
    const world = new TestWorld(false);
    world.commit(applyShape(world, { kind: "land" }, polygonShape(square(0, 0, 105, 105)), minAreaFor(10)));
    expect(world.area(MASK)).toBeCloseTo(105 * 105, 1);
    expect(world.cellsOf(MASK).length).toBe(4);
    // A thin strip a stroke cuts into a neighbouring cell is kept too, and erasing takes all of it.
    world.commit(applyShape(world, { kind: "land" }, polygonShape(square(150, 0, 200.3, 50)), minAreaFor(10)));
    expect(world.read(MASK, 2, 0).paths.length).toBe(1);
    world.commit(applyShape(world, { kind: "water" }, polygonShape(square(0, 0, 400, 300)), minAreaFor(10)));
    expect(world.cellsOf(MASK)).toEqual([]);
  });

  it("still drops a small piece split across cells", () => {
    // 4 m² of land straddling a cell corner: small as a whole, so none of its four parts stays.
    const world = new TestWorld(false);
    world.commit(applyShape(world, { kind: "land" }, polygonShape(square(99, 99, 101, 101)), minAreaFor(10)));
    expect(world.cellsOf(MASK)).toEqual([]);
  });

  it("is fast on a ragged 50k-vertex coastline (phase 4 spike)", () => {
    const world = new TestWorld(true, { chunkSize: 1000, width: 1000, height: 1000 });
    // A ragged lake outline with 50,000 vertices.
    const n = 50000;
    const ring: number[] = [];
    for (let i = 0; i < n; i++) {
      const t = (i / n) * Math.PI * 2;
      const r = 350 + 40 * Math.sin(t * 37) + 15 * Math.sin(t * 411) + 4 * Math.sin(t * 3001);
      ring.push(500 + r * Math.cos(t), 500 + r * Math.sin(t));
    }
    world.commit(applyShape(world, { kind: "water" }, polygonShape(ring), minAreaFor(0.05)));
    // A 300-point wiggly stroke across the coast.
    const stroke: number[] = [];
    for (let i = 0; i < 300; i++) stroke.push(100 + i * 2.6, 500 + 60 * Math.sin(i / 9));
    const start = performance.now();
    const edits = applyShape(world, { kind: "land" }, strokeShape(stroke, 12), minAreaFor(3));
    const ms = performance.now() - start;
    console.log(`spike: 300-point stroke into a 50k-vertex coast: ${ms.toFixed(1)} ms, ${edits.length} chunk(s)`);
    expect(edits.length).toBe(1);
    expect(ms).toBeLessThan(500);
  });

  it("makes no edits when nothing changes", () => {
    const world = new TestWorld(true);
    expect(applyShape(world, { kind: "land" }, polygonShape(square(10, 10, 60, 60)), tiny)).toEqual([]);
    expect(applyShape(world, { kind: "biomeErase", biomeId: "x" }, polygonShape(square(10, 10, 60, 60)), tiny)).toEqual([]);
  });
});

describe("regions on a water map (the mask holds land)", () => {
  it("land adds to the mask, water removes it, biomes follow", () => {
    const world = new TestWorld(false);
    world.commit(applyShape(world, { kind: "land" }, polygonShape(square(50, 50, 350, 250)), tiny));
    expect(world.area(MASK)).toBeCloseTo(300 * 200, 1);
    world.commit(applyShape(world, { kind: "biome", biomeId: "desert" }, polygonShape(square(0, 0, 400, 100)), tiny));
    expect(world.area("desert")).toBeCloseTo(300 * 50, 1);
    world.commit(applyShape(world, { kind: "water" }, polygonShape(square(150, 0, 250, 300)), tiny));
    expect(world.area(MASK)).toBeCloseTo(200 * 200, 1);
    expect(world.area("desert")).toBeCloseTo(200 * 50, 1);
  });
});

describe("water styles", () => {
  it("stay on water: painting skips land, land trims them, and they leave land biomes alone", () => {
    const world = new TestWorld(false); // a water map
    world.waterStyles.add("swamp");
    world.commit(applyShape(world, { kind: "land" }, polygonShape(square(0, 0, 200, 300)), tiny));
    world.commit(applyShape(world, { kind: "biome", biomeId: "forest" }, polygonShape(square(0, 0, 200, 100)), tiny));
    world.commit(applyShape(world, { kind: "biome", biomeId: "swamp", onWater: true }, polygonShape(square(150, 0, 350, 100)), tiny));
    expect(world.area("swamp")).toBeCloseTo(150 * 100, 1); // only the part on water
    // Land over part of the swamp trims it; the forest is untouched.
    world.commit(applyShape(world, { kind: "land" }, polygonShape(square(200, 0, 250, 300)), tiny));
    expect(world.area("swamp")).toBeCloseTo(100 * 100, 1);
    expect(world.area("forest")).toBeCloseTo(200 * 100, 1);
    // Water over the forest trims it but not the swamp.
    world.commit(applyShape(world, { kind: "water" }, polygonShape(square(0, 0, 50, 300)), tiny));
    expect(world.area("forest")).toBeCloseTo(150 * 100, 1);
    expect(world.area("swamp")).toBeCloseTo(100 * 100, 1);
  });
});

describe("fill", () => {
  it("finds a lake and the open sea", () => {
    const world = new TestWorld(true);
    world.commit(applyShape(world, { kind: "water" }, polygonShape(square(120, 120, 180, 180)), tiny)); // a lake
    world.commit(applyShape(world, { kind: "water" }, polygonShape(square(0, 0, 400, 40)), tiny)); // a coast
    const lake = componentAt(world, "water", 150, 150)!;
    expect(lake.open).toBe(false);
    expect(Math.abs(area(lake.paths[0])) / SCALE ** 2).toBeCloseTo(3600, 0);
    expect(componentAt(world, "water", 200, 20)!.open).toBe(true);
    expect(componentAt(world, "water", 300, 200)).toBeNull();
    // Filling the lake with land removes it.
    world.commit(applyShape(world, { kind: "land" }, lake.paths, tiny));
    expect(componentAt(world, "water", 150, 150)).toBeNull();
  });

  it("finds an island inside a lake inside land", () => {
    const world = new TestWorld(true);
    world.commit(applyShape(world, { kind: "water" }, polygonShape(square(100, 100, 300, 250)), tiny));
    world.commit(applyShape(world, { kind: "land" }, polygonShape(square(180, 160, 220, 200)), tiny));
    const island = componentAt(world, "land", 200, 180)!;
    expect(Math.abs(area(island.paths[0])) / SCALE ** 2).toBeCloseTo(1600, 0);
    expect(island.open).toBe(false);
    const mainland = componentAt(world, "land", 20, 20)!;
    expect(mainland.open).toBe(true);
    expect(mainland.paths.length).toBe(2); // the outline and the lake
  });
});

describe("shapes", () => {
  it("are repeatable", () => {
    expect(strokeShape([0, 0, 50, 10, 90, 60], 7)).toEqual(strokeShape([0, 0, 50, 10, 90, 60], 7));
    expect(starterLandMass(42, 200, 150, 80, 400, 300)).toEqual(starterLandMass(42, 200, 150, 80, 400, 300));
    expect(starterLandMass(42, 200, 150, 80, 400, 300)).not.toEqual(starterLandMass(43, 200, 150, 80, 400, 300));
  });

  it("keeps the starter land mass on the map", () => {
    const pts = starterLandMass(7, 5, 5, 500, 400, 300);
    for (let i = 0; i < pts.length; i += 2) {
      expect(pts[i]).toBeGreaterThanOrEqual(0);
      expect(pts[i]).toBeLessThanOrEqual(400);
      expect(pts[i + 1]).toBeGreaterThanOrEqual(0);
      expect(pts[i + 1]).toBeLessThanOrEqual(300);
    }
  });

  it("round-trips through stored rings", () => {
    const shape = polygonShape(square(10.25, 20.5, 30.75, 40));
    expect(ringsToPaths(pathsToRings(shape))).toEqual(shape);
  });

  it("fingerprints like C# (RegionEditsTests)", () => {
    expect(fingerprint("AQIAAAEAAAAEAAAA")).toBe(2611552677);
    expect(fingerprint(null)).toBe(0);
  });
});
