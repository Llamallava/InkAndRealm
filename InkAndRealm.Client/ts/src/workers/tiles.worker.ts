// Renders map tiles off the main thread (see protocol.ts). One worker draws one role: "ground"
// (flat paint lifted by elevation) or "objects" (placed objects and characters). It holds a copy
// of the map data it needs, kept in step by deltas.

import { AssetRegistry } from "../shared/assets";
import { MapMirror } from "../shared/mirror";
import type { MapSnapshot } from "../shared/types";
import { GroundPainter, Rect } from "./groundPainter";
import { WorkerImages } from "./images";
import { ObjectPainter } from "./objectPainter";
import { FromWorker, TILE_PX, TileRole, ToWorker, tileKey, tileSize } from "./protocol";

declare const self: DedicatedWorkerGlobalScope;

const post = (message: FromWorker, transfer: Transferable[] = []) => self.postMessage(message, transfer);

let role: TileRole = "ground";
let registry = new AssetRegistry(self.location.href);
const mirror = new MapMirror();
const images = new WorkerImages((url) => post({ t: "need", url }));
let ground: GroundPainter | null = null;
let objects: ObjectPainter | null = null;
let dpr = 1;

// Tiles delivered and not changed since (the main thread has them).
const delivered = new Set<string>();
let queue: number[] = [];
let queueIndex = 0;
let scheduled = false;
const canvas = new OffscreenCanvas(TILE_PX, TILE_PX);
const ctx = canvas.getContext("2d")!;

const channel = new MessageChannel();
channel.port1.onmessage = () => {
  scheduled = false;
  renderNext();
};
const schedule = () => {
  if (scheduled) return;
  scheduled = true;
  channel.port2.postMessage(0);
};

function renderNext(): void {
  while (queueIndex + 2 < queue.length) {
    const level = queue[queueIndex], tx = queue[queueIndex + 1], ty = queue[queueIndex + 2];
    queueIndex += 3;
    const key = tileKey(level, tx, ty);
    if (delivered.has(key)) continue;
    const start = performance.now();
    const size = tileSize(level);
    const k = Math.pow(2, level);
    images.currentTile = key;
    try {
      if (role === "ground") ground!.renderTile(ctx, TILE_PX, TILE_PX, tx * size, ty * size, k);
      else objects!.renderTile(ctx, TILE_PX, TILE_PX, tx * size, ty * size, k);
    } catch (err) {
      post({ t: "error", message: String((err as Error)?.stack ?? err) });
    } finally {
      images.currentTile = null;
    }
    const bitmap = canvas.transferToImageBitmap();
    delivered.add(key);
    post({ t: "tile", level, tx, ty, bitmap, ms: performance.now() - start }, [bitmap]);
    // One tile per task, so new messages (a newer want list, deltas) are handled between tiles.
    if (queueIndex < queue.length) schedule();
    return;
  }
}

function forgetRects(rects: Rect[] | null): void {
  if (rects === null) {
    delivered.clear();
    post({ t: "invalidate", rects: null });
    return;
  }
  if (rects.length === 0) return;
  const flat: number[] = [];
  for (const r of rects) flat.push(r[0], r[1], r[2], r[3]);
  for (const key of Array.from(delivered)) {
    const [level, tx, ty] = key.split("/").map(Number);
    const size = tileSize(level);
    const pad = 4 / Math.pow(2, level);
    const x0 = tx * size - pad, y0 = ty * size - pad, x1 = x0 + size + 2 * pad, y1 = y0 + size + 2 * pad;
    for (const r of rects) {
      if (r[2] >= x0 && r[0] <= x1 && r[3] >= y0 && r[1] <= y1) { delivered.delete(key); break; }
    }
  }
  post({ t: "invalidate", rects: flat });
}

function painterReset(): void {
  if (role === "ground") ground!.reset();
  else objects!.reset();
}

self.onmessage = (event: MessageEvent<ToWorker>) => {
  const message = event.data;
  switch (message.t) {
    case "init": {
      role = message.role;
      dpr = message.dpr;
      registry = new AssetRegistry(message.baseUri);
      registry.set(message.registry);
      if (role === "ground") ground = new GroundPainter(mirror, registry, images, dpr);
      else objects = new ObjectPainter(mirror, registry, images, dpr);
      break;
    }
    case "load": {
      mirror.load(JSON.parse(new TextDecoder().decode(message.bytes)) as Partial<MapSnapshot>);
      painterReset();
      forgetRects(null);
      break;
    }
    case "delta": {
      const visibilityBefore = mirror.visibilitySnapshot();
      const modelBefore = role === "ground" ? ground!.model : objects!.model;
      const changes = mirror.apply(message.delta);
      if (changes.length === 0) break;
      const rects = role === "ground"
        ? ground!.changedRects(changes, visibilityBefore, modelBefore)
        : objects!.apply(changes, visibilityBefore);
      forgetRects(rects);
      break;
    }
    case "registry": {
      registry.set(message.registry);
      objects?.refreshRects();
      forgetRects(null);
      break;
    }
    case "image": {
      const keys = images.receive(message.url, message.bitmap);
      const stale = keys.filter((key) => delivered.delete(key));
      // Always answered, so the main thread knows the image is in (see TileLayer.isComplete).
      post({ t: "invalidateTiles", keys: stale, image: true });
      break;
    }
    case "options": {
      if (objects) {
        const haloChanged = objects.highlightCharacters !== message.options.highlightCharacters;
        objects.highlightCharacters = message.options.highlightCharacters;
        const rects = objects.setHidden(message.options.hiddenIds);
        forgetRects(haloChanged ? null : rects);
      }
      break;
    }
    case "dpr": {
      dpr = message.dpr;
      if (ground) ground.dpr = dpr;
      if (objects) objects.dpr = dpr;
      forgetRects(null);
      break;
    }
    case "want": {
      for (const key of message.evicted) delivered.delete(key);
      queue = message.tiles;
      queueIndex = 0;
      schedule();
      break;
    }
  }
};
