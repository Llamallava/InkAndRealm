// Polygon boolean operations for land, water and biome edits (refactor-plan.md, section F2), off
// the main thread. Holds the chunks and biomes (kept in step by deltas) and answers jobs with the
// chunks to write; C# turns those into one undoable change.

import { MapMirror } from "../shared/mirror";
import {
  ChunkRead, RegionWorld, applyShape, componentAt, encodePaths, fingerprint, minAreaFor, polygonShape, ringsToPaths,
  strokeShape,
} from "../shared/regions";
import { decode } from "../shared/geometryBlob";
import type { Paths64 } from "clipper2-ts";
import type { FromGeometry, GeometryEdit, GeometryJob, ToGeometry } from "./geometryProtocol";

const mirror = new MapMirror();

class MirrorWorld implements RegionWorld {
  private readonly byCell = new Map<string, string>(); // owner|cx|cy -> chunk id
  private readonly ownersByCell = new Map<string, Set<string>>(); // cx|cy -> owners
  private readonly decoded = new Map<string, { geometry: string; read: ChunkRead }>();

  get grid() {
    const s = mirror.settings;
    return { chunkSize: s?.chunkSize ?? 1, width: s?.width ?? 1, height: s?.height ?? 1 };
  }
  get baseIsLand() { return mirror.settings?.baseIsLand ?? true; }
  get landMaskId() { return mirror.settings?.landMaskId ?? ""; }

  rebuild(): void {
    this.byCell.clear();
    this.ownersByCell.clear();
    this.decoded.clear();
    for (const chunk of mirror.chunks.values()) this.add(chunk.id, chunk.ownerId, chunk.cx, chunk.cy);
  }

  add(id: string, ownerId: string, cx: number, cy: number): void {
    this.byCell.set(`${ownerId}|${cx}|${cy}`, id);
    let owners = this.ownersByCell.get(`${cx}|${cy}`);
    if (!owners) { owners = new Set(); this.ownersByCell.set(`${cx}|${cy}`, owners); }
    owners.add(ownerId);
  }

  remove(id: string, ownerId: string, cx: number, cy: number): void {
    if (this.byCell.get(`${ownerId}|${cx}|${cy}`) === id) this.byCell.delete(`${ownerId}|${cx}|${cy}`);
    this.ownersByCell.get(`${cx}|${cy}`)?.delete(ownerId);
    this.decoded.delete(id);
  }

  read(ownerId: string, cx: number, cy: number): ChunkRead {
    const id = this.byCell.get(`${ownerId}|${cx}|${cy}`);
    const chunk = id ? mirror.chunks.get(id) : undefined;
    if (!chunk || !chunk.geometry) return { paths: [] as Paths64, fingerprint: 0 };
    const cached = this.decoded.get(chunk.id);
    if (cached && cached.geometry === chunk.geometry) return { paths: cached.read.paths.map((p) => p.slice()), fingerprint: cached.read.fingerprint };
    const read = { paths: ringsToPaths(decode(chunk.geometry).rings), fingerprint: fingerprint(chunk.geometry) };
    this.decoded.set(chunk.id, { geometry: chunk.geometry, read });
    return { paths: read.paths.map((p) => p.slice()), fingerprint: read.fingerprint };
  }

  biomesAt(cx: number, cy: number): string[] {
    const owners = this.ownersByCell.get(`${cx}|${cy}`);
    if (!owners) return [];
    return Array.from(owners).filter((id) => id !== this.landMaskId && mirror.biomes.has(id));
  }

  isWaterStyle(biomeId: string): boolean {
    return mirror.biomes.get(biomeId)?.onWater === true;
  }

  cellsOf(ownerId: string): [number, number][] {
    const cells: [number, number][] = [];
    for (const key of this.byCell.keys()) {
      const [owner, cx, cy] = key.split("|");
      if (owner === ownerId) cells.push([Number(cx), Number(cy)]);
    }
    return cells;
  }
}

const world = new MirrorWorld();

function run(job: GeometryJob): { edits: GeometryEdit[]; message?: string } {
  const minArea = minAreaFor(job.minSize);
  let shape: Paths64;
  switch (job.kind) {
    case "stroke":
      shape = strokeShape(job.points, job.radius);
      break;
    case "polygon":
      shape = polygonShape(job.points);
      break;
    case "fill": {
      // Adding land fills the water under the click, a water style covers it; everything else
      // works on the land there.
      const waterStyle = job.op.kind === "biome" && !!job.op.onWater;
      const target = job.op.kind === "land" || waterStyle ? "water" : "land";
      const component = componentAt(world, target, job.x, job.y);
      if (!component) {
        return {
          edits: [],
          message: waterStyle ? "Click on water to cover it." : target === "water" ? "Click inside a lake to fill it with land." : "Click on land to fill it.",
        };
      }
      if (component.open && job.op.kind === "land") {
        return { edits: [], message: "That water runs off the map edge, so it isn't a lake. Use the brush or lasso for the open sea." };
      }
      shape = component.paths;
      break;
    }
  }
  const edits = applyShape(world, job.op, shape, minArea).map((e) => ({
    ownerId: e.ownerId, cx: e.cx, cy: e.cy, before: e.before, geometry: encodePaths(e.paths),
  }));
  return { edits };
}

self.onmessage = (event: MessageEvent<ToGeometry>) => {
  const message = event.data;
  switch (message.t) {
    case "load":
      mirror.load({ settings: message.subset.settings ?? undefined, layers: message.subset.layers, chunks: message.subset.chunks, biomes: message.subset.biomes });
      world.rebuild();
      break;
    case "delta": {
      const changes = mirror.apply(message.delta);
      for (const change of changes) {
        if (change.kind === "settings") { world.rebuild(); continue; }
        if (change.kind !== "regionChunk") continue;
        const before = change.before as { id: string; ownerId: string; cx: number; cy: number } | null;
        const after = change.after as { id: string; ownerId: string; cx: number; cy: number } | null;
        if (before) world.remove(before.id, before.ownerId, before.cx, before.cy);
        if (after) world.add(after.id, after.ownerId, after.cx, after.cy);
      }
      break;
    }
    case "job": {
      const start = performance.now();
      let reply: FromGeometry;
      try {
        const result = run(message.job);
        reply = { t: "result", id: message.id, edits: result.edits, ms: performance.now() - start, message: result.message };
      } catch (err) {
        console.error("geometry job failed", err);
        reply = { t: "result", id: message.id, edits: [], ms: performance.now() - start, message: "That edit couldn't be computed." };
      }
      (self as unknown as Worker).postMessage(reply);
      break;
    }
  }
};
