// The editor's side of geometry.worker: keeps it fed with the region chunks and runs jobs.

import type { Delta } from "../shared/types";
import type { MapMirror } from "../shared/mirror";
import type { FromGeometry, GeometryEdit, GeometryJob, ToGeometry } from "../workers/geometryProtocol";

const REGION_KINDS = new Set(["settings", "layer", "regionChunk", "biome"]);
const REGION_TAGS = new Set(["settings", "layer", "chunk", "biome"]);

export interface GeometryResult {
  edits: GeometryEdit[];
  ms: number;
  message?: string;
}

export class GeometryClient {
  private worker: Worker | null = null;
  private nextId = 1;
  private readonly pending = new Map<number, (result: GeometryResult) => void>();

  constructor(private readonly mirror: MapMirror) {}

  // Started on first use: maps that are never painted don't pay for the worker.
  private ensure(): Worker {
    if (this.worker) return this.worker;
    const worker = new Worker(new URL("./geometry.worker.js", import.meta.url), { type: "module", name: "geometry" });
    worker.onmessage = (event: MessageEvent<FromGeometry>) => {
      const reply = event.data;
      const resolve = this.pending.get(reply.id);
      this.pending.delete(reply.id);
      resolve?.({ edits: reply.edits, ms: reply.ms, message: reply.message });
    };
    worker.onerror = (event) => console.error("geometry.worker failed", event.message ?? event);
    this.worker = worker;
    this.sendLoad();
    return worker;
  }

  private post(message: ToGeometry): void {
    this.worker?.postMessage(message);
  }

  private sendLoad(): void {
    const m = this.mirror;
    this.post({
      t: "load",
      subset: { settings: m.settings, layers: Array.from(m.layers.values()), chunks: Array.from(m.chunks.values()), biomes: Array.from(m.biomes.values()) },
    });
  }

  // After the mirror loaded a snapshot.
  load(): void {
    if (this.worker) this.sendLoad();
  }

  applyDelta(delta: Delta): void {
    if (!this.worker) return;
    const upserts = delta.upserts.filter((e) => REGION_TAGS.has(e.$t));
    const deletes = delta.deletes.filter((d) => REGION_KINDS.has(d.kind));
    if (upserts.length > 0 || deletes.length > 0) this.post({ t: "delta", delta: { upserts, deletes } });
  }

  run(job: GeometryJob): Promise<GeometryResult> {
    const worker = this.ensure();
    const id = this.nextId++;
    return new Promise((resolve) => {
      this.pending.set(id, resolve);
      worker.postMessage({ t: "job", id, job } satisfies ToGeometry);
    });
  }

  dispose(): void {
    this.worker?.terminate();
    this.worker = null;
    for (const resolve of this.pending.values()) resolve({ edits: [], ms: 0 });
    this.pending.clear();
  }
}
