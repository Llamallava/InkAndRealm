// Draws the map every animation frame something changed. Layers, bottom to top:
//   desk (the host's background) and the map sheet's shadow (a CSS box-shadow, composited for free)
//   map canvas: ground tiles, object tiles, titles (CSS filter for the parchment style)
//   overlay canvas: hover, selection, tool previews, outlines (never filtered)

import { AssetRegistry, RegistryJson } from "../shared/assets";
import type { Title } from "../shared/types";
import { Camera } from "./camera";
import { AssetImages } from "./images";
import { Scene } from "./scene";
import { TileLayer } from "./tileLayer";

const DESK_COLOR = "#0c0e13";
// A view that hasn't moved for this long has settled.
const VIEW_SETTLE_MS = 160;
import { PARCHMENT_FILTER } from "./mapImage";
import { paintTitle, titleFont, titleFontPx } from "./titleShape";

export interface FrameStats {
  frames: number;
  mapDraws: number;
  overlayDraws: number;
  lastMapMs: number;
  maxMapMs: number;
}

export class Renderer {
  readonly root: HTMLDivElement;
  readonly sheet: HTMLDivElement;
  readonly mapCanvas: HTMLCanvasElement;
  readonly overlayCanvas: HTMLCanvasElement;
  private readonly mapCtx: CanvasRenderingContext2D;
  private readonly overlayCtx: CanvasRenderingContext2D;
  readonly ground: TileLayer;
  readonly objects: TileLayer;
  private mapDirty = true;
  private overlayDirty = true;
  private frameRequested = false;
  private disposed = false;
  private readonly resizeObserver: ResizeObserver;
  private titleFonts = new Map<number, string>();
  // When the view last moved, and a timer that draws once it has settled (tile levels wait for it).
  private lastViewChange = -Infinity;
  private settleTimer = 0;
  private filter = "";
  readonly stats: FrameStats = { frames: 0, mapDraws: 0, overlayDraws: 0, lastMapMs: 0, maxMapMs: 0 };
  // Called on each frame before drawing (input coalescing), and to draw the overlay.
  beforeFrame: () => void = () => {};
  drawOverlay: (ctx: CanvasRenderingContext2D) => void = () => {};
  onResize: () => void = () => {};

  constructor(
    readonly host: HTMLElement,
    readonly camera: Camera,
    readonly scene: Scene,
    images: AssetImages,
    baseUri: string,
    registry: RegistryJson | null,
    private readonly registryRef: AssetRegistry,
  ) {
    this.root = document.createElement("div");
    this.root.style.cssText = `position:absolute;inset:0;overflow:hidden;background:${DESK_COLOR};touch-action:none;user-select:none;`;
    this.sheet = document.createElement("div");
    this.sheet.style.cssText = "position:absolute;left:0;top:0;transform-origin:0 0;box-shadow:0 10px 28px rgba(0,0,0,0.55);pointer-events:none;will-change:transform;";
    this.mapCanvas = document.createElement("canvas");
    this.overlayCanvas = document.createElement("canvas");
    for (const canvas of [this.mapCanvas, this.overlayCanvas]) {
      canvas.style.cssText = "position:absolute;left:0;top:0;width:100%;height:100%;display:block;";
    }
    this.overlayCanvas.tabIndex = 0;
    this.overlayCanvas.style.outline = "none";
    this.root.append(this.sheet, this.mapCanvas, this.overlayCanvas);
    if (getComputedStyle(host).position === "static") host.style.position = "relative";
    host.appendChild(this.root);
    this.mapCtx = this.mapCanvas.getContext("2d", { alpha: true })!;
    this.overlayCtx = this.overlayCanvas.getContext("2d")!;

    const hc = navigator.hardwareConcurrency || 4;
    const workerUrl = new URL("./tiles.worker.js", import.meta.url);
    this.camera.dpr = window.devicePixelRatio || 1;
    this.ground = new TileLayer("ground", workerUrl, Math.max(1, Math.min(3, Math.floor(hc / 3))), baseUri, this.camera.dpr, registry, images);
    this.objects = new TileLayer("objects", workerUrl, Math.max(1, Math.min(2, Math.floor(hc / 4))), baseUri, this.camera.dpr, registry, images);
    this.ground.onChange = () => this.invalidateMap();
    this.objects.onChange = () => this.invalidateMap();

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(this.root);
    this.resize();
    this.watchDpr();
  }

  private watchDpr(): void {
    const query = matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
    const onChange = () => {
      if (this.disposed) return;
      this.resize();
      this.ground.setDpr(this.camera.dpr);
      this.objects.setDpr(this.camera.dpr);
      this.watchDpr();
    };
    query.addEventListener("change", onChange, { once: true });
  }

  private resize(): void {
    const rect = this.root.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const width = Math.max(1, rect.width), height = Math.max(1, rect.height);
    const changed = width !== this.camera.width || height !== this.camera.height || dpr !== this.camera.dpr;
    this.camera.width = width;
    this.camera.height = height;
    this.camera.dpr = dpr;
    const pw = Math.max(1, Math.round(width * dpr)), ph = Math.max(1, Math.round(height * dpr));
    for (const canvas of [this.mapCanvas, this.overlayCanvas]) {
      if (canvas.width !== pw) canvas.width = pw;
      if (canvas.height !== ph) canvas.height = ph;
    }
    if (changed) this.onResize();
    this.invalidateMap();
    this.invalidateOverlay();
  }

  invalidateMap(): void {
    this.mapDirty = true;
    this.requestFrame();
  }

  invalidateOverlay(): void {
    this.overlayDirty = true;
    this.requestFrame();
  }

  invalidateAll(): void {
    this.mapDirty = true;
    this.overlayDirty = true;
    this.requestFrame();
  }

  // The camera moved (pan or zoom). Tile layers keep their level while it keeps moving and pick
  // the right one once it has been still for VIEW_SETTLE_MS.
  viewChanged(): void {
    this.lastViewChange = performance.now();
    window.clearTimeout(this.settleTimer);
    this.settleTimer = window.setTimeout(() => this.invalidateMap(), VIEW_SETTLE_MS + 16);
    this.invalidateAll();
  }

  requestFrame(): void {
    if (this.frameRequested || this.disposed) return;
    this.frameRequested = true;
    requestAnimationFrame(() => this.frame());
  }

  private frame(): void {
    this.frameRequested = false;
    if (this.disposed) return;
    this.stats.frames++;
    this.beforeFrame();
    if (this.mapDirty) {
      this.mapDirty = false;
      const start = performance.now();
      this.drawMap();
      const ms = performance.now() - start;
      this.stats.mapDraws++;
      this.stats.lastMapMs = ms;
      this.stats.maxMapMs = Math.max(this.stats.maxMapMs, ms);
    }
    if (this.overlayDirty) {
      this.overlayDirty = false;
      this.stats.overlayDraws++;
      const ctx = this.overlayCtx;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, this.overlayCanvas.width, this.overlayCanvas.height);
      const k = this.camera.k;
      ctx.setTransform(k, 0, 0, k, -this.camera.x * k, -this.camera.y * k);
      this.drawOverlay(ctx);
    }
  }

  // World rects the tile layers may cover: the map, grown by elevation lift and object reach.
  updateBounds(): void {
    const settings = this.scene.settings;
    if (!settings) return;
    const model = this.scene.model;
    const up = Math.max(0, model.maxZ), down = Math.min(0, model.minZ);
    const pad = 4;
    this.ground.bounds = [-pad, -up - pad, settings.width + pad, settings.height - down + pad];
    const reach = this.scene.index.reach;
    const walls = this.scene.structures.reach(settings.width, settings.height);
    // How far drawn things reach past each edge of the map (positive distances).
    const left = Math.max(-reach.x0, walls[0]), top = Math.max(-reach.y0 + up, walls[1]);
    const right = Math.max(reach.x1, walls[2]), bottom = Math.max(reach.y1 - down, walls[3]);
    this.objects.bounds = [-left - pad - 40, -top - pad - 40, settings.width + right + pad + 40, settings.height + bottom + pad + 40];
  }

  private drawMap(): void {
    const camera = this.camera;
    const settings = this.scene.settings;
    const ctx = this.mapCtx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.mapCanvas.width, this.mapCanvas.height);
    if (!settings) {
      this.sheet.style.display = "none";
      return;
    }
    const filter = settings.mapStyle.toLowerCase() === "parchment" ? PARCHMENT_FILTER : "";
    if (filter !== this.filter) {
      this.filter = filter;
      this.mapCanvas.style.filter = filter;
    }
    // The sheet under the map gives it a drop shadow on the desk.
    const zoom = camera.zoom;
    const left = -camera.x * zoom, top = -camera.y * zoom;
    this.sheet.style.display = "block";
    this.sheet.style.width = `${settings.width * zoom}px`;
    this.sheet.style.height = `${settings.height * zoom}px`;
    this.sheet.style.transform = `translate(${left}px, ${top}px)`;
    this.sheet.style.background = settings.background || "#b8d4e8";

    const moving = performance.now() - this.lastViewChange < VIEW_SETTLE_MS;
    this.ground.draw(ctx, camera, moving);
    this.objects.draw(ctx, camera, moving);
    this.drawTitles(ctx);
    // Fades and level swaps finish over the next frames.
    if (this.ground.animating || this.objects.animating) this.invalidateMap();
  }

  titleFont(size: number): string {
    const px = Math.max(8, 16 * size);
    let font = this.titleFonts.get(px);
    if (!font) {
      font = titleFont(px);
      this.titleFonts.set(px, font);
    }
    return font;
  }

  // The width of a title's text on screen (titleShape.titleBox turns it into the drawn area).
  measureTitle(title: Title): number {
    const ctx = this.mapCtx;
    ctx.font = this.titleFont(title.size);
    return ctx.measureText(title.name).width;
  }

  // Titles and pins: screen-sized (they read the same at any zoom), drawn flat like a label on glass.
  // A title being dragged is drawn by the select tool instead.
  private drawTitles(ctx: CanvasRenderingContext2D): void {
    const titles = this.scene.mirror.titles;
    if (titles.size === 0) return;
    const camera = this.camera;
    const dpr = camera.dpr;
    ctx.save();
    const sorted = Array.from(titles.values()).filter((t) => this.scene.mirror.isLayerVisible(t.layerId) && !this.hiddenTitles.has(t.id));
    // Southern ones last, so a pin in front covers the one behind it.
    sorted.sort((a, b) => a.y - b.y);
    for (const title of sorted) {
      const p = camera.toScreen(title.x, title.y);
      if (p.x < -400 || p.y < -100 || p.x > camera.width + 400 || p.y > camera.height + 200) continue;
      ctx.setTransform(dpr, 0, 0, dpr, p.x * dpr, p.y * dpr);
      paintTitle(ctx, title, 16);
    }
    ctx.restore();
  }

  // Titles not to draw for now (being dragged).
  private hiddenTitles = new Set<string>();
  setHiddenTitles(ids: string[]): void {
    this.hiddenTitles = new Set(ids);
    this.invalidateMap();
  }

  titleFontPx(title: Title): number {
    return titleFontPx(title);
  }

  get registry(): AssetRegistry {
    return this.registryRef;
  }

  dispose(): void {
    this.disposed = true;
    window.clearTimeout(this.settleTimer);
    this.resizeObserver.disconnect();
    this.ground.dispose();
    this.objects.dispose();
    this.root.remove();
  }
}
