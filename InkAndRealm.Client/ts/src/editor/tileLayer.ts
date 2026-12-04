// One tiled layer of the map (ground or objects) on the main thread: a cache of tile bitmaps drawn
// by tiles.worker instances, what to ask them for, and drawing the visible tiles every frame.
// Missing tiles are covered by scaled tiles from neighboring levels until they arrive; changed
// (stale) tiles keep showing until their replacement arrives, so nothing flickers.

import type { RegistryJson } from "../shared/assets";
import type { Delta } from "../shared/types";
import { AssetImages } from "./images";
import { Camera } from "./camera";
import {
  FromWorker, MAX_LEVEL, MIN_LEVEL, ObjectOptions, TILE_PX, TileRole, ToWorker, tileKey, tileSize,
} from "../workers/protocol";

interface Tile {
  key: string;
  level: number;
  tx: number;
  ty: number;
  bitmap: ImageBitmap;
  stale: boolean;
}

export interface TileStats {
  delivered: number;
  renderMs: number;
  maxMs: number;
}

export class TileLayer {
  private readonly workers: Worker[] = [];
  private readonly tiles = new Map<string, Tile>();
  private evicted: string[] = [];
  private lastWant = "";
  private cap = 256;
  private wantDirty = true;
  // Images a worker asked for that haven't been answered: tiles drawn without them will be redrawn.
  private pendingImages = 0;
  readonly stats: TileStats = { delivered: 0, renderMs: 0, maxMs: 0 };
  // World rect tiles may cover (map bounds grown by elevation lift and object reach).
  bounds: [number, number, number, number] = [0, 0, 1, 1];
  onChange: () => void = () => {};

  constructor(
    readonly role: TileRole,
    workerUrl: URL,
    count: number,
    baseUri: string,
    dpr: number,
    registry: RegistryJson | null,
    private readonly images: AssetImages,
  ) {
    for (let i = 0; i < count; i++) {
      const worker = new Worker(workerUrl, { type: "module", name: `tiles-${role}-${i}` });
      worker.onmessage = (event: MessageEvent<FromWorker>) => this.receive(worker, event.data);
      worker.onerror = (event) => console.error(`tiles.worker (${role}) failed`, event.message ?? event);
      this.post(worker, { t: "init", role, baseUri, dpr, registry });
      this.workers.push(worker);
    }
  }

  private post(worker: Worker, message: ToWorker, transfer: Transferable[] = []): void {
    worker.postMessage(message, transfer);
  }

  private broadcast(message: ToWorker): void {
    for (const worker of this.workers) this.post(worker, message);
  }

  private workerFor(tx: number, ty: number): number {
    const n = this.workers.length;
    if (n === 1) return 0;
    // Interleave neighbors so a pan's new row spreads across workers.
    return (((tx % n) + n) % n + (((ty * 7) % n) + n) % n) % n;
  }

  load(bytes: Uint8Array): void {
    // Each worker parses its own copy (copying bytes is much cheaper than cloning objects).
    for (const worker of this.workers) this.post(worker, { t: "load", bytes: bytes.slice() });
  }

  applyDelta(delta: Delta): void {
    this.broadcast({ t: "delta", delta });
  }

  setRegistry(registry: RegistryJson | null): void {
    this.broadcast({ t: "registry", registry });
  }

  setOptions(options: ObjectOptions): void {
    this.broadcast({ t: "options", options });
  }

  setDpr(dpr: number): void {
    this.broadcast({ t: "dpr", dpr });
  }

  dispose(): void {
    for (const worker of this.workers) worker.terminate();
    this.workers.length = 0;
    for (const tile of this.tiles.values()) tile.bitmap.close();
    this.tiles.clear();
  }

  private receive(worker: Worker, message: FromWorker): void {
    switch (message.t) {
      case "tile": {
        const key = tileKey(message.level, message.tx, message.ty);
        const old = this.tiles.get(key);
        if (old) {
          old.bitmap.close();
          this.tiles.delete(key);
        }
        this.tiles.set(key, { key, level: message.level, tx: message.tx, ty: message.ty, bitmap: message.bitmap, stale: false });
        this.stats.delivered++;
        this.stats.renderMs += message.ms;
        this.stats.maxMs = Math.max(this.stats.maxMs, message.ms);
        this.onChange();
        break;
      }
      case "invalidate": {
        if (message.rects === null) {
          for (const tile of this.tiles.values()) tile.stale = true;
        } else {
          const r = message.rects;
          for (const tile of this.tiles.values()) {
            if (tile.stale) continue;
            const size = tileSize(tile.level);
            const pad = 4 / Math.pow(2, tile.level);
            const x0 = tile.tx * size - pad, y0 = tile.ty * size - pad, x1 = x0 + size + 2 * pad, y1 = y0 + size + 2 * pad;
            for (let i = 0; i < r.length; i += 4) {
              if (r[i + 2] >= x0 && r[i] <= x1 && r[i + 3] >= y0 && r[i + 1] <= y1) { tile.stale = true; break; }
            }
          }
        }
        this.wantDirty = true;
        this.onChange();
        break;
      }
      case "invalidateTiles": {
        // The worker's answer to an image (sent even when no tile needs redrawing).
        if (message.image) this.pendingImages = Math.max(0, this.pendingImages - 1);
        for (const key of message.keys) {
          const tile = this.tiles.get(key);
          if (tile) tile.stale = true;
        }
        this.wantDirty = true;
        this.onChange();
        break;
      }
      case "need": {
        this.pendingImages++;
        const send = (bitmap: ImageBitmap | null) => this.post(worker, { t: "image", url: message.url, bitmap }, bitmap ? [bitmap] : []);
        this.images.load(message.url)
          // Each worker gets its own copy (a bitmap can only be transferred once).
          .then((bitmap) => (bitmap ? createImageBitmap(bitmap) : null))
          .then(send, () => send(null));
        break;
      }
      case "error":
        console.error(`tiles.worker (${this.role}):`, message.message);
        break;
    }
  }

  static levelFor(k: number): number {
    return Math.max(MIN_LEVEL, Math.min(MAX_LEVEL, Math.ceil(Math.log2(k) - 1e-9)));
  }

  // Draws the visible tiles and asks the workers for missing or stale ones.
  draw(ctx: CanvasRenderingContext2D, camera: Camera): boolean {
    const k = camera.k;
    const level = TileLayer.levelFor(k);
    const size = tileSize(level);
    const viewW = camera.width / camera.zoom, viewH = camera.height / camera.zoom;
    const [bx0, by0, bx1, by1] = this.bounds;
    const minX = Math.max(camera.x, bx0), minY = Math.max(camera.y, by0);
    const maxX = Math.min(camera.x + viewW, bx1), maxY = Math.min(camera.y + viewH, by1);
    let complete = true;
    const want: number[] = [];
    const usedKeys: string[] = [];
    if (maxX > minX && maxY > minY) {
      const tx0 = Math.floor(minX / size), tx1 = Math.floor((maxX - 1e-9) / size);
      const ty0 = Math.floor(minY / size), ty1 = Math.floor((maxY - 1e-9) / size);
      const visibleCount = (tx1 - tx0 + 1) * (ty1 - ty0 + 1);
      this.cap = Math.max(160, visibleCount * 4);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "medium";
      const missing: [number, number][] = [];
      // Pass 1: fallbacks under missing tiles; pass 2: the tiles themselves.
      for (let ty = ty0; ty <= ty1; ty++) {
        for (let tx = tx0; tx <= tx1; tx++) {
          const tile = this.tiles.get(tileKey(level, tx, ty));
          if (!tile) {
            complete = false;
            missing.push([tx, ty]);
            this.drawFallback(ctx, camera, level, tx, ty, usedKeys);
          } else if (tile.stale) {
            complete = false;
            missing.push([tx, ty]);
          }
        }
      }
      for (let ty = ty0; ty <= ty1; ty++) {
        for (let tx = tx0; tx <= tx1; tx++) {
          const tile = this.tiles.get(tileKey(level, tx, ty));
          if (tile) {
            this.blit(ctx, camera, tile, level, tx, ty, 0, 0, TILE_PX);
            usedKeys.push(tile.key);
          }
        }
      }
      // Ask for missing tiles from the center out, then a ring around the view.
      const cx = (tx0 + tx1) / 2, cy = (ty0 + ty1) / 2;
      missing.sort((a, b) => Math.hypot(a[0] - cx, a[1] - cy) - Math.hypot(b[0] - cx, b[1] - cy));
      for (const [tx, ty] of missing) want.push(level, tx, ty);
      const btx0 = Math.floor(bx0 / size), btx1 = Math.floor((bx1 - 1e-9) / size);
      const bty0 = Math.floor(by0 / size), bty1 = Math.floor((by1 - 1e-9) / size);
      for (let ty = ty0 - 1; ty <= ty1 + 1; ty++) {
        for (let tx = tx0 - 1; tx <= tx1 + 1; tx++) {
          if (tx >= tx0 && tx <= tx1 && ty >= ty0 && ty <= ty1) continue;
          if (tx < btx0 || tx > btx1 || ty < bty0 || ty > bty1) continue;
          const tile = this.tiles.get(tileKey(level, tx, ty));
          if (!tile || tile.stale) want.push(level, tx, ty);
          else usedKeys.push(tile.key);
        }
      }
    }
    // Recently used tiles move to the end of the LRU order.
    for (const key of usedKeys) {
      const tile = this.tiles.get(key);
      if (tile) {
        this.tiles.delete(key);
        this.tiles.set(key, tile);
      }
    }
    this.evict();
    this.sendWant(want);
    return complete;
  }

  private evict(): void {
    while (this.tiles.size > this.cap) {
      const first = this.tiles.keys().next().value as string;
      const tile = this.tiles.get(first)!;
      tile.bitmap.close();
      this.tiles.delete(first);
      this.evicted.push(first);
    }
  }

  private sendWant(want: number[]): void {
    const signature = want.join(",");
    if (!this.wantDirty && signature === this.lastWant && this.evicted.length === 0) return;
    this.wantDirty = false;
    this.lastWant = signature;
    const n = this.workers.length;
    const lists: number[][] = this.workers.map(() => []);
    for (let i = 0; i < want.length; i += 3) lists[this.workerFor(want[i + 1], want[i + 2])].push(want[i], want[i + 1], want[i + 2]);
    const evicted = this.evicted;
    this.evicted = [];
    for (let w = 0; w < n; w++) {
      this.post(this.workers[w], { t: "want", tiles: lists[w], evicted });
    }
  }

  // Draws the part (sx, sy, sSize in tile px) of a tile at `level` covering tile (tx, ty) of `atLevel`.
  private blit(ctx: CanvasRenderingContext2D, camera: Camera, tile: Tile, atLevel: number, tx: number, ty: number,
    sx: number, sy: number, sSize: number): void {
    const size = tileSize(atLevel);
    const k = camera.k;
    // Snap edges to device pixels so neighbors meet without seams.
    const x0 = Math.round((tx * size - camera.x) * k);
    const y0 = Math.round((ty * size - camera.y) * k);
    const x1 = Math.round(((tx + 1) * size - camera.x) * k);
    const y1 = Math.round(((ty + 1) * size - camera.y) * k);
    ctx.drawImage(tile.bitmap, sx, sy, sSize, sSize, x0, y0, x1 - x0, y1 - y0);
  }

  // A missing tile: use the four finer tiles if all are cached, else the nearest coarser ancestor.
  private drawFallback(ctx: CanvasRenderingContext2D, camera: Camera, level: number, tx: number, ty: number, used: string[]): void {
    if (level < MAX_LEVEL) {
      const children: Tile[] = [];
      for (let dy = 0; dy < 2; dy++) {
        for (let dx = 0; dx < 2; dx++) {
          const child = this.tiles.get(tileKey(level + 1, tx * 2 + dx, ty * 2 + dy));
          if (child) children.push(child);
        }
      }
      if (children.length === 4) {
        for (const child of children) {
          this.blit(ctx, camera, child, level + 1, child.tx, child.ty, 0, 0, TILE_PX);
          used.push(child.key);
        }
        return;
      }
    }
    for (let up = 1; up <= 6 && level - up >= MIN_LEVEL; up++) {
      const factor = Math.pow(2, up);
      const ax = Math.floor(tx / factor), ay = Math.floor(ty / factor);
      const ancestor = this.tiles.get(tileKey(level - up, ax, ay));
      if (!ancestor) continue;
      const part = TILE_PX / factor;
      this.blit(ctx, camera, ancestor, level, tx, ty, (tx - ax * factor) * part, (ty - ay * factor) * part, part);
      used.push(ancestor.key);
      return;
    }
  }

  // Whether every visible tile at the camera's level is cached and current.
  isComplete(camera: Camera): boolean {
    if (this.pendingImages > 0) return false;
    const level = TileLayer.levelFor(camera.k);
    const size = tileSize(level);
    const [bx0, by0, bx1, by1] = this.bounds;
    const minX = Math.max(camera.x, bx0), minY = Math.max(camera.y, by0);
    const maxX = Math.min(camera.x + camera.width / camera.zoom, bx1), maxY = Math.min(camera.y + camera.height / camera.zoom, by1);
    if (maxX <= minX || maxY <= minY) return true;
    for (let ty = Math.floor(minY / size); ty <= Math.floor((maxY - 1e-9) / size); ty++) {
      for (let tx = Math.floor(minX / size); tx <= Math.floor((maxX - 1e-9) / size); tx++) {
        const tile = this.tiles.get(tileKey(level, tx, ty));
        if (!tile || tile.stale) return false;
      }
    }
    return true;
  }

  get cachedCount(): number {
    return this.tiles.size;
  }
}
