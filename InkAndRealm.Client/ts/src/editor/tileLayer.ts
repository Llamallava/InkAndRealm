// One tiled layer of the map (ground or objects) on the main thread: a cache of tile bitmaps drawn
// by tiles.worker instances, what to ask them for, and drawing the visible tiles every frame.
// Missing tiles are covered by scaled tiles from neighboring levels until they arrive; changed
// (stale) tiles keep showing until their replacement arrives, so nothing flickers.
//
// Keeping redraws calm while the view moves:
//   - During a zoom gesture the level on screen is kept and scaled (within limits) instead of
//     asking for a new level at every power-of-two crossing; the right level is asked for once the
//     view settles.
//   - A new level replaces the old one as a whole: the old one stays on screen until the new one
//     has every visible tile (or a short timeout passes), so hachures, contours and line weights
//     never show as a patchwork of two levels.
//   - New tiles fade in over what covered them, instead of popping in.
//   - Panning asks for an extra ring of tiles on the side the view is moving toward.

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
  born: number; // when it started fading in (performance.now())
}

// How long a new tile or level takes to fade in.
const FADE_MS = 160;
// How long a new level may take to arrive before it is shown anyway, tile by tile.
const HOLD_MS = 450;
// While zooming, the level on screen is kept while its tiles are drawn at this many device pixels
// per tile pixel (below 1 they are sharp; above it slightly soft, which motion hides).
const HOLD_MIN_SCALE = 0.35;
const HOLD_MAX_SCALE = 1.6;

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
  // The level on screen, the one shown before it (covers tiles while they fade in), and a level
  // waiting for its tiles before it replaces the one on screen.
  private shown: number | null = null;
  private previous: number | null = null;
  private pendingLevel: number | null = null;
  private pendingSince = 0;
  private lastView: { x: number; y: number } | null = null;
  // A fade or a level change is in progress: the renderer should draw another frame.
  animating = false;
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
        // A replacement for a changed tile shows at once (edits must feel immediate); a tile that
        // wasn't there fades in.
        const born = old ? old.born : performance.now();
        if (old) {
          old.bitmap.close();
          this.tiles.delete(key);
        }
        this.tiles.set(key, { key, level: message.level, tx: message.tx, ty: message.ty, bitmap: message.bitmap, stale: false, born });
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

  // The visible tile range at a level, or null when the map is out of view.
  private range(camera: Camera, level: number): [number, number, number, number] | null {
    const size = tileSize(level);
    const [bx0, by0, bx1, by1] = this.bounds;
    const minX = Math.max(camera.x, bx0), minY = Math.max(camera.y, by0);
    const maxX = Math.min(camera.x + camera.width / camera.zoom, bx1), maxY = Math.min(camera.y + camera.height / camera.zoom, by1);
    if (maxX <= minX || maxY <= minY) return null;
    return [Math.floor(minX / size), Math.floor(minY / size), Math.floor((maxX - 1e-9) / size), Math.floor((maxY - 1e-9) / size)];
  }

  // Whether every visible tile at a level is cached and current.
  private levelReady(camera: Camera, level: number): boolean {
    const r = this.range(camera, level);
    if (!r) return true;
    for (let ty = r[1]; ty <= r[3]; ty++) {
      for (let tx = r[0]; tx <= r[2]; tx++) {
        const tile = this.tiles.get(tileKey(level, tx, ty));
        if (!tile || tile.stale) return false;
      }
    }
    return true;
  }

  // Draws the visible tiles and asks the workers for missing or stale ones. moving: the view
  // changed within the last moments (a pan or zoom gesture is under way).
  draw(ctx: CanvasRenderingContext2D, camera: Camera, moving = false): boolean {
    const now = performance.now();
    const k = camera.k;
    const target = TileLayer.levelFor(k);
    // The level to fetch: during a gesture, keep the one on screen while it still looks right.
    let fetch = target;
    if (moving && this.shown !== null && this.shown !== target) {
      const scale = k / Math.pow(2, this.shown);
      if (scale > HOLD_MIN_SCALE && scale <= HOLD_MAX_SCALE) fetch = this.shown;
    }
    if (this.shown === null) this.shown = fetch;
    let holding = false;
    if (fetch !== this.shown) {
      // The timeout runs from the start of the wait, even if the level wanted changes meanwhile
      // (a long fast zoom), so the screen never stays on a far-off level for long.
      if (this.pendingLevel === null) this.pendingSince = now;
      this.pendingLevel = fetch;
      if (this.levelReady(camera, fetch) || now - this.pendingSince > HOLD_MS) {
        // Swap levels: the new one fades in over the old.
        this.previous = this.shown;
        this.shown = fetch;
        this.pendingLevel = null;
        const r = this.range(camera, fetch);
        if (r) {
          for (let ty = r[1]; ty <= r[3]; ty++) {
            for (let tx = r[0]; tx <= r[2]; tx++) {
              const tile = this.tiles.get(tileKey(fetch, tx, ty));
              if (tile) tile.born = now;
            }
          }
        }
      } else {
        holding = true;
      }
    } else {
      this.pendingLevel = null;
    }
    const level = this.shown;

    // Which way the view is panning (for prefetch).
    const last = this.lastView;
    const dx = moving && last ? camera.x - last.x : 0;
    const dy = moving && last ? camera.y - last.y : 0;
    this.lastView = { x: camera.x, y: camera.y };

    let complete = !holding;
    let fading = false;
    const want: number[] = [];
    const usedKeys: string[] = [];
    const r = this.range(camera, level);
    if (r) {
      const [tx0, ty0, tx1, ty1] = r;
      const visibleCount = (tx1 - tx0 + 1) * (ty1 - ty0 + 1);
      this.cap = Math.max(160, visibleCount * 6);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "medium";
      const missing: [number, number][] = [];
      // Pass 1: cover under missing and fading tiles; pass 2: the tiles themselves.
      for (let ty = ty0; ty <= ty1; ty++) {
        for (let tx = tx0; tx <= tx1; tx++) {
          const tile = this.tiles.get(tileKey(level, tx, ty));
          if (!tile) {
            complete = false;
            missing.push([tx, ty]);
            this.drawCover(ctx, camera, level, tx, ty, usedKeys);
          } else if (tile.stale) {
            complete = false;
            missing.push([tx, ty]);
          } else if (now - tile.born < FADE_MS) {
            fading = true;
            this.drawCover(ctx, camera, level, tx, ty, usedKeys);
          }
        }
      }
      for (let ty = ty0; ty <= ty1; ty++) {
        for (let tx = tx0; tx <= tx1; tx++) {
          const tile = this.tiles.get(tileKey(level, tx, ty));
          if (!tile) continue;
          const alpha = tile.stale ? 1 : Math.min(1, (now - tile.born) / FADE_MS);
          if (alpha <= 0) continue;
          ctx.globalAlpha = alpha < 1 ? alpha * alpha * (3 - 2 * alpha) : 1;
          this.blit(ctx, camera, tile, level, tx, ty, 0, 0, TILE_PX);
          usedKeys.push(tile.key);
        }
      }
      ctx.globalAlpha = 1;

      // Ask for the fetch level: missing tiles from the center out, then a ring around the view
      // (two deep on the side a pan is heading).
      const f = fetch === level ? r : this.range(camera, fetch);
      if (f) {
        const [fx0, fy0, fx1, fy1] = f;
        const fetchMissing: [number, number][] = fetch === level ? missing : [];
        if (fetch !== level) {
          for (let ty = fy0; ty <= fy1; ty++) {
            for (let tx = fx0; tx <= fx1; tx++) {
              const tile = this.tiles.get(tileKey(fetch, tx, ty));
              if (!tile || tile.stale) fetchMissing.push([tx, ty]);
              else usedKeys.push(tile.key);
            }
          }
        }
        const cx = (fx0 + fx1) / 2, cy = (fy0 + fy1) / 2;
        fetchMissing.sort((a, b) => Math.hypot(a[0] - cx, a[1] - cy) - Math.hypot(b[0] - cx, b[1] - cy));
        for (const [tx, ty] of fetchMissing) want.push(fetch, tx, ty);
        const size = tileSize(fetch);
        const [bx0, by0, bx1, by1] = this.bounds;
        const btx0 = Math.floor(bx0 / size), btx1 = Math.floor((bx1 - 1e-9) / size);
        const bty0 = Math.floor(by0 / size), bty1 = Math.floor((by1 - 1e-9) / size);
        const left = dx < 0 ? 2 : 1, right = dx > 0 ? 2 : 1, up = dy < 0 ? 2 : 1, down = dy > 0 ? 2 : 1;
        for (let ty = fy0 - up; ty <= fy1 + down; ty++) {
          for (let tx = fx0 - left; tx <= fx1 + right; tx++) {
            if (tx >= fx0 && tx <= fx1 && ty >= fy0 && ty <= fy1) continue;
            if (tx < btx0 || tx > btx1 || ty < bty0 || ty > bty1) continue;
            const tile = this.tiles.get(tileKey(fetch, tx, ty));
            if (!tile || tile.stale) want.push(fetch, tx, ty);
            else usedKeys.push(tile.key);
          }
        }
      }
    }
    this.animating = holding || fading;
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

  // What shows under a missing or fading tile: the level shown before (when it covers the whole
  // tile), else the nearest cached level around it.
  private drawCover(ctx: CanvasRenderingContext2D, camera: Camera, level: number, tx: number, ty: number, used: string[]): void {
    const previous = this.previous;
    if (previous !== null && previous !== level && this.drawFromLevel(ctx, camera, previous, level, tx, ty, used)) return;
    this.drawFallback(ctx, camera, level, tx, ty, used);
  }

  // Draws tile (level, tx, ty)'s area from another level's tiles if they cover all of it.
  private drawFromLevel(ctx: CanvasRenderingContext2D, camera: Camera, from: number, level: number, tx: number, ty: number, used: string[]): boolean {
    const d = from - level;
    if (d < 0) {
      // Coarser: part of one tile.
      if (-d > 6) return false;
      const factor = Math.pow(2, -d);
      const ax = Math.floor(tx / factor), ay = Math.floor(ty / factor);
      const ancestor = this.tiles.get(tileKey(from, ax, ay));
      if (!ancestor) return false;
      const part = TILE_PX / factor;
      this.blit(ctx, camera, ancestor, level, tx, ty, (tx - ax * factor) * part, (ty - ay * factor) * part, part);
      used.push(ancestor.key);
      return true;
    }
    // Finer: every tile inside (up to two levels down).
    if (d > 2) return false;
    const n = Math.pow(2, d);
    const parts: Tile[] = [];
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        const tile = this.tiles.get(tileKey(from, tx * n + x, ty * n + y));
        if (!tile) return false;
        parts.push(tile);
      }
    }
    for (const tile of parts) {
      this.blit(ctx, camera, tile, from, tile.tx, tile.ty, 0, 0, TILE_PX);
      used.push(tile.key);
    }
    return true;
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
