// The editor canvas: scene, renderer, input and tools, driven by C# (EditorPage via SceneBridge).
// C# calls the methods below; intents go back through the sink (one DotNetObjectReference method).

import { AssetRegistry, RegistryJson } from "../shared/assets";
import { decodeBytes } from "../shared/geometryBlob";
import type { Delta, MapSnapshot } from "../shared/types";
import { Camera } from "./camera";
import { strokeWithHalo } from "./contrast";
import { cursorCss } from "./cursors";
import { AssetImages } from "./images";
import { Intent, IntentSink } from "./intents";
import { GeometryClient } from "./geometry";
import { downloadCanvas, renderMapImage } from "./mapImage";
import { RegionTool, RegionToolOptions } from "./regionTool";
import { RiverTool, RiverToolOptions } from "./riverTool";
import { strokeStructurePlan } from "./structureOverlay";
import { StructureTool, StructureToolOptions } from "./structureTool";
import { isWater, riverPoints, samplesOf } from "../shared/rivers";
import { starterLandMass } from "../shared/regions";
import { Renderer } from "./renderer";
import { Scene } from "./scene";
import {
  BrushOptions, BrushTool, Ground, HANDLE_ACTIVE, PanTool, PlaceOptions, PlaceTool, PointTool, PointerInfo,
  PolygonOptions, PolygonTool, SelectTool, ShapeEditOptions, ShapeEditTool, Tool, ToolHost, outlineItem,
} from "./tools";

export interface EditorOptions {
  baseUri?: string;
  readOnly?: boolean;
  highlightCharacters?: boolean;
  // Viewer: clicking a character opens it.
  clickableCharacters?: boolean;
}

export interface OverlayShape {
  points: number[];
  closed?: boolean;
  flat?: boolean;
  baseZ?: number;
  stroke?: string;
  fill?: string;
  width?: number; // CSS px
  dash?: number[];
}

interface DotNetRef {
  invokeMethodAsync(method: string, ...args: unknown[]): Promise<unknown>;
}

const DRAG_PX = 4;

export class Editor {
  readonly camera = new Camera();
  readonly scene: Scene;
  readonly renderer: Renderer;
  readonly images: AssetImages;
  readonly registry: AssetRegistry;
  readonly geometry: GeometryClient;
  private readonly host: ToolHost;
  private tool: Tool;
  private readonly selection = new Set<string>();
  private shapes: OverlayShape[] = [];
  private dragHidden: string[] = [];
  private frameCallbacks: (() => void)[] = [];
  private pan: { pointerId: number; sx: number; sy: number; moved: boolean; info: PointerInfo } | null = null;
  private captured: number | null = null;
  private lastPointer: PointerInfo | null = null;
  private spaceDown = false;
  private cursorName = "";
  private viewTimer = 0;
  private loaded = false;
  private sink: IntentSink;
  private readonly cleanup: (() => void)[] = [];

  constructor(readonly element: HTMLElement, private readonly options: EditorOptions, registryJson: RegistryJson | null, sink: IntentSink) {
    const baseUri = options.baseUri ?? document.baseURI;
    this.sink = sink;
    this.registry = new AssetRegistry(baseUri);
    this.registry.set(registryJson);
    this.images = new AssetImages(baseUri);
    this.scene = new Scene(this.registry);
    this.geometry = new GeometryClient(this.scene.mirror);
    this.renderer = new Renderer(element, this.camera, this.scene, this.images, baseUri, registryJson, this.registry);
    this.renderer.drawOverlay = (ctx) => this.drawOverlay(ctx);
    this.renderer.beforeFrame = () => this.runFrameCallbacks();
    this.renderer.onResize = () => {
      if (this.loaded && this.scene.settings) this.camera.minZoom = Math.min(this.camera.fitZoom(this.scene.settings.width, this.scene.settings.height) * 0.5, 64);
    };
    this.images.onLoad(() => this.renderer.invalidateOverlay());
    if (options.highlightCharacters) this.renderer.objects.setOptions({ hiddenIds: [], highlightCharacters: true });

    this.host = {
      camera: this.camera,
      scene: this.scene,
      images: this.images,
      readOnly: !!options.readOnly,
      selection: this.selection,
      emit: (intent) => this.emit(intent),
      invalidateOverlay: () => this.renderer.invalidateOverlay(),
      setDragHidden: (ids) => this.setDragHidden(ids),
      pick: (wx, wy) => this.pick(wx, wy),
      beginPan: (p) => this.beginPan(p),
      setCursor: (cursor) => this.setCursor(cursor),
      onFrame: (callback) => {
        if (!this.frameCallbacks.includes(callback)) this.frameCallbacks.push(callback);
        this.renderer.requestFrame();
      },
      geometry: this.geometry,
      afterTiles: async () => { await this.whenSettled(3000); },
    };
    this.tool = options.readOnly ? new PanTool(this.host, !!options.clickableCharacters) : new SelectTool(this.host);
    this.attachInput();
  }

  // ── C# API ─────────────────────────────────────────────────────────────────────

  load(bytes: Uint8Array): void {
    const snapshot = JSON.parse(new TextDecoder().decode(bytes)) as MapSnapshot;
    this.scene.load(snapshot);
    this.geometry.load();
    this.renderer.ground.load(bytes);
    this.renderer.objects.load(bytes);
    this.renderer.updateBounds();
    if (!this.loaded) {
      this.loaded = true;
      this.fit();
    }
    this.renderer.invalidateAll();
  }

  applyDelta(json: string | Delta): void {
    const delta = typeof json === "string" ? (JSON.parse(json) as Delta) : json;
    if (delta.upserts.length === 0 && delta.deletes.length === 0) return;
    this.scene.apply(delta);
    this.geometry.applyDelta(delta);
    this.renderer.ground.applyDelta(delta);
    this.renderer.objects.applyDelta(delta);
    this.renderer.updateBounds();
    // Selected things that were deleted are no longer selected here (C# does the same).
    for (const d of delta.deletes) this.selection.delete(d.id);
    this.renderer.invalidateAll();
  }

  setTool(name: string, optionsJson?: string | null): void {
    const options = optionsJson ? JSON.parse(optionsJson) : {};
    this.tool.cancel?.();
    this.tool.dispose?.();
    switch (name) {
      case "place": this.tool = new PlaceTool(this.host, options as PlaceOptions); break;
      case "brush": this.tool = new BrushTool(this.host, options as BrushOptions); break;
      case "polygon": this.tool = new PolygonTool(this.host, options as PolygonOptions); break;
      case "point": this.tool = new PointTool(this.host, options.cursor); break;
      case "shapeEdit": this.tool = new ShapeEditTool(this.host, options as ShapeEditOptions); break;
      case "region": this.tool = new RegionTool(this.host, options as RegionToolOptions); break;
      case "river": this.tool = new RiverTool(this.host, options as RiverToolOptions); break;
      case "structure": this.tool = new StructureTool(this.host, options as StructureToolOptions); break;
      case "pan": this.tool = new PanTool(this.host, !!options.clickable); break;
      default: this.tool = new SelectTool(this.host); break;
    }
    if (this.lastPointer) this.tool.hover?.(this.lastPointer);
    else this.setCursor("default");
    this.renderer.invalidateOverlay();
  }

  // A starter land mass around the middle of the view, sized to what is on screen (the former
  // editor's generator). Sent to C# like a lasso of land.
  async generateLand(seed: number): Promise<boolean> {
    const s = this.scene.settings;
    if (!s) return false;
    const center = this.camera.toWorld(this.camera.width / 2, this.camera.height / 2);
    const span = Math.min(this.camera.width, this.camera.height) / this.camera.zoom;
    const rng = ((seed >>> 0) % 1000) / 1000;
    const radius = Math.min(span * (0.18 + rng * 0.09), Math.min(s.width, s.height) * 0.45);
    const points = starterLandMass(seed, center.x, center.y, radius, s.width, s.height);
    const result = await this.geometry.run({ kind: "polygon", points, op: { kind: "land" }, minSize: 2 / this.camera.zoom });
    if (result.edits.length === 0) return false;
    await this.emit({ type: "region", op: "land", biomeId: null, shape: "generate", edits: result.edits });
    return true;
  }

  setSelection(ids: string[]): void {
    this.selection.clear();
    for (const id of ids) this.selection.add(id);
    this.renderer.invalidateOverlay();
  }

  setOverlayShapes(json: string | OverlayShape[]): void {
    this.shapes = typeof json === "string" ? (JSON.parse(json) as OverlayShape[]) : json;
    this.renderer.invalidateOverlay();
  }

  setHighlightCharacters(on: boolean): void {
    this.options.highlightCharacters = on;
    this.renderer.objects.setOptions({ hiddenIds: this.dragHidden, highlightCharacters: on });
  }

  fit(): void {
    const s = this.scene.settings;
    if (!s) return;
    this.camera.fit(s.width, s.height);
    this.viewChanged();
  }

  zoomBy(factor: number): void {
    this.camera.zoomAt(this.camera.width / 2, this.camera.height / 2, factor);
    this.viewChanged();
  }

  centerOn(x: number, y: number, zoom?: number | null): void {
    const z = this.scene.heightAt(x, y);
    this.camera.centerOn(x, y - z, zoom ?? undefined);
    this.viewChanged();
  }

  getView(): { x: number; y: number; zoom: number; width: number; height: number } {
    return { x: this.camera.x, y: this.camera.y, zoom: this.camera.zoom, width: this.camera.width, height: this.camera.height };
  }

  focus(): void {
    this.renderer.overlayCanvas.focus({ preventScroll: true });
  }

  stats(): Record<string, unknown> {
    return {
      frame: { ...this.renderer.stats },
      ground: { ...this.renderer.ground.stats, cached: this.renderer.ground.cachedCount },
      objects: { ...this.renderer.objects.stats, cached: this.renderer.objects.cachedCount },
    };
  }

  // Rivers with their centerline samples and whether each mouth is in the sea or a lake
  // (diagnostics and the end-to-end checks).
  riverInfo(): { id: string; joinsRiver: string | null; points: number[]; samples: number[]; mouthInWater: boolean }[] {
    const mirror = this.scene.mirror;
    return Array.from(mirror.rivers.values()).map((r) => {
      const points = Array.from(riverPoints(r.path));
      const n = points.length / 3;
      return {
        id: r.id,
        joinsRiver: r.joinsRiver,
        points,
        samples: samplesOf(r.id, r.path),
        mouthInWater: n > 0 && isWater(mirror, points[(n - 1) * 3], points[(n - 1) * 3 + 1]),
      };
    });
  }

  // Resolves when every visible tile is drawn and current.
  whenSettled(timeoutMs = 30000): Promise<boolean> {
    const start = performance.now();
    return new Promise((resolve) => {
      const check = () => {
        const done = this.renderer.ground.isComplete(this.camera) && this.renderer.objects.isComplete(this.camera);
        if (done) resolve(true);
        else if (performance.now() - start > timeoutMs) resolve(false);
        else setTimeout(check, 50);
      };
      check();
    });
  }

  // The whole map as a PNG download, longSide px on its longest side.
  async exportPng(longSide: number, fileName: string): Promise<boolean> {
    const s = this.scene.settings;
    if (!s) return false;
    const scale = Math.max(16, Math.min(16384, longSide)) / Math.max(s.width, s.height);
    const width = Math.max(1, Math.round(s.width * scale));
    const height = Math.max(1, Math.round(s.height * scale));
    const canvas = await renderMapImage(this.scene.mirror, this.registry, this.images, {
      width, height, titles: true, titlePx: 16 * Math.max(width, height) / 1600,
    });
    if (!canvas) return false;
    return downloadCanvas(canvas, fileName || "map.png");
  }

  dispose(): void {
    window.clearTimeout(this.viewTimer);
    for (const fn of this.cleanup) fn();
    this.renderer.dispose();
    this.geometry.dispose();
    this.sink = () => Promise.resolve();
  }

  // ── Internals ──────────────────────────────────────────────────────────────────

  private emit(intent: Intent): Promise<unknown> {
    try {
      return this.sink(intent).catch((err) => {
        console.error("Editor intent failed", intent.type, err);
      });
    } catch (err) {
      console.error(err);
      return Promise.resolve();
    }
  }

  private runFrameCallbacks(): void {
    if (this.frameCallbacks.length === 0) return;
    const callbacks = this.frameCallbacks;
    this.frameCallbacks = [];
    for (const fn of callbacks) {
      try { fn(); } catch (err) { console.error(err); }
    }
  }

  private setDragHidden(ids: string[]): void {
    if (ids.length === 0 && this.dragHidden.length === 0) return;
    this.dragHidden = ids;
    this.renderer.objects.setOptions({ hiddenIds: ids, highlightCharacters: !!this.options.highlightCharacters });
  }

  private pick(wx: number, wy: number): Ground {
    const model = this.scene.model;
    if (model.isEmpty) return { x: wx, y: wy, z: 0, onWall: false };
    const tolerance = Math.max(0.5 / this.camera.zoom, (model.maxZ - model.minZ) / 400);
    return this.scene.pick(wx, wy, tolerance);
  }

  private viewChanged(): void {
    const s = this.scene.settings;
    if (s) this.camera.clamp(s.width, s.height);
    this.renderer.viewChanged();
    // Tell C# when the view settles (for the zoom readout); never per frame.
    window.clearTimeout(this.viewTimer);
    this.viewTimer = window.setTimeout(() => {
      void this.emit({ type: "view", x: this.camera.x, y: this.camera.y, zoom: this.camera.zoom, width: this.camera.width / this.camera.zoom });
    }, 200);
  }

  // Tools name a CSS cursor; the canvas shows the high-contrast one drawn for it (cursors.ts).
  // Hover calls this on every pointer move; the style is only touched when the cursor changes.
  private setCursor(name: string): void {
    if (name === this.cursorName) return;
    this.cursorName = name;
    this.renderer.overlayCanvas.style.cursor = cursorCss(name);
  }

  private beginPan(p: PointerInfo): void {
    this.pan = { pointerId: -1, sx: p.sx, sy: p.sy, moved: false, info: p };
  }

  private drawOverlay(ctx: CanvasRenderingContext2D): void {
    const zoom = this.camera.zoom;
    for (const shape of this.shapes) {
      const pts = shape.points;
      if (pts.length < 4) continue;
      const z = shape.flat ? 0 : shape.baseZ ?? 0;
      ctx.save();
      ctx.beginPath();
      for (let i = 0; i < pts.length; i += 2) {
        if (i === 0) ctx.moveTo(pts[i], pts[i + 1] - z); else ctx.lineTo(pts[i], pts[i + 1] - z);
      }
      if (shape.closed !== false) ctx.closePath();
      if (shape.fill) {
        ctx.fillStyle = shape.fill;
        ctx.fill();
      }
      if (shape.stroke !== "") strokeWithHalo(ctx, shape.stroke ?? HANDLE_ACTIVE, shape.width ?? 1.5, zoom, shape.dash);
      ctx.restore();
    }
    const moving = this.tool instanceof SelectTool && this.tool.isMoving();
    if (!moving) {
      for (const id of this.selection) {
        const item = this.scene.index.items.get(id);
        if (item) {
          this.scene.index.zOf(item);
          outlineItem(ctx, this.host, item, HANDLE_ACTIVE);
        } else {
          const title = this.scene.mirror.titles.get(id);
          if (title) this.outlineTitle(ctx, title.id);
          else if (!(this.tool instanceof StructureTool)) {
            const wall = this.scene.structures.get(id);
            if (wall) strokeStructurePlan(ctx, this.scene, wall.shape, HANDLE_ACTIVE, zoom, [4, 3]);
          }
        }
      }
    }
    this.tool.draw?.(ctx);
  }

  private outlineTitle(ctx: CanvasRenderingContext2D, id: string): void {
    const title = this.scene.mirror.titles.get(id);
    if (!title) return;
    const zoom = this.camera.zoom;
    const width = this.renderer.measureTitle(title) / zoom;
    const height = Math.max(8, 16 * title.size) / zoom;
    ctx.beginPath();
    ctx.rect(title.x - width / 2 - 3 / zoom, title.y - height - 2 / zoom, width + 6 / zoom, height + 4 / zoom);
    strokeWithHalo(ctx, HANDLE_ACTIVE, 1.5, zoom, [4, 3]);
  }

  // ── Input ──────────────────────────────────────────────────────────────────────

  // Clicks in a row (a double click is 2). Pointer events always report detail 0 in Chrome, so the
  // count is kept here: a press soon after the last one, near it, with the same button, counts on.
  private clicks = { n: 0, t: 0, sx: 0, sy: 0, button: -1 };
  private static readonly DOUBLE_CLICK_MS = 500;
  private static readonly DOUBLE_CLICK_PX = 6;

  private countClick(e: PointerEvent, sx: number, sy: number): void {
    const c = this.clicks;
    const again = e.button === c.button && e.timeStamp - c.t <= Editor.DOUBLE_CLICK_MS && Math.hypot(sx - c.sx, sy - c.sy) <= Editor.DOUBLE_CLICK_PX;
    this.clicks = { n: again ? c.n + 1 : 1, t: e.timeStamp, sx, sy, button: e.button };
  }

  private pointerInfo(e: PointerEvent | MouseEvent, coalesced: PointerEvent[] = []): PointerInfo {
    const rect = this.renderer.overlayCanvas.getBoundingClientRect();
    const sx = e.clientX - rect.left, sy = e.clientY - rect.top;
    const w = this.camera.toWorld(sx, sy);
    let ground: Ground | null = null;
    return {
      sx, sy, wx: w.x, wy: w.y,
      button: e.button,
      shift: e.shiftKey, ctrl: e.ctrlKey || e.metaKey, alt: e.altKey,
      detail: e.detail || (e.type === "pointerdown" || e.type === "pointerup" ? this.clicks.n : 0),
      coalesced: coalesced.map((c) => this.camera.toWorld(c.clientX - rect.left, c.clientY - rect.top)).map((p) => ({ wx: p.x, wy: p.y })),
      ground: () => (ground ??= this.pick(w.x, w.y)),
    };
  }

  private attachInput(): void {
    const canvas = this.renderer.overlayCanvas;
    const on = <K extends keyof HTMLElementEventMap>(target: HTMLElement | Window, type: K, handler: (e: HTMLElementEventMap[K]) => void, opts?: AddEventListenerOptions) => {
      target.addEventListener(type, handler as EventListener, opts);
      this.cleanup.push(() => target.removeEventListener(type, handler as EventListener, opts));
    };

    on(canvas, "pointerdown", (e) => {
      if (!this.loaded) return;
      canvas.focus({ preventScroll: true });
      const r = this.renderer.overlayCanvas.getBoundingClientRect();
      this.countClick(e, e.clientX - r.left, e.clientY - r.top);
      const p = this.pointerInfo(e);
      this.lastPointer = p;
      if (e.button === 1 || (e.button === 0 && this.spaceDown)) {
        this.pan = { pointerId: e.pointerId, sx: p.sx, sy: p.sy, moved: false, info: p };
        canvas.setPointerCapture(e.pointerId);
        this.setCursor("grabbing");
        e.preventDefault();
        return;
      }
      this.pan = null;
      const captured = this.tool.down?.(p) ?? false;
      // The tool may have started a pan (select tool on empty ground).
      const pan = this.pan as { pointerId: number } | null;
      if (pan) {
        pan.pointerId = e.pointerId;
        canvas.setPointerCapture(e.pointerId);
      } else if (captured) {
        this.captured = e.pointerId;
        canvas.setPointerCapture(e.pointerId);
      }
      e.preventDefault();
    });

    on(canvas, "pointermove", (e) => {
      if (!this.loaded) return;
      const events = typeof e.getCoalescedEvents === "function" ? e.getCoalescedEvents() : [];
      const p = this.pointerInfo(e, events);
      this.lastPointer = p;
      if (this.pan && this.pan.pointerId === e.pointerId) {
        const dx = p.sx - this.pan.sx, dy = p.sy - this.pan.sy;
        if (!this.pan.moved && Math.hypot(dx, dy) < DRAG_PX) return;
        if (!this.pan.moved) this.setCursor("grabbing");
        this.pan.moved = true;
        this.camera.panBy(dx, dy);
        this.pan.sx = p.sx;
        this.pan.sy = p.sy;
        this.viewChanged();
        return;
      }
      if (this.captured === e.pointerId) this.tool.move?.(p);
      else {
        this.tool.hover?.(p);
        this.tool.move?.(p);
      }
    });

    const release = (e: PointerEvent) => {
      const p = this.pointerInfo(e);
      if (this.pan && this.pan.pointerId === e.pointerId) {
        const moved = this.pan.moved;
        this.pan = null;
        if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
        // A press that didn't move is a click for the tool (e.g. deselect on empty ground).
        if (!moved && e.type === "pointerup") this.tool.up?.(p);
        this.tool.hover?.(p);
        return;
      }
      if (this.captured === e.pointerId) {
        this.captured = null;
        if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
        if (e.type === "pointerup") this.tool.up?.(p);
        else this.tool.cancel?.();
      }
    };
    on(canvas, "pointerup", release);
    on(canvas, "pointercancel", release);
    on(canvas, "pointerleave", () => {
      if (this.captured === null && !this.pan) {
        this.lastPointer = null;
        this.tool.hover?.(null);
      }
    });
    on(canvas, "contextmenu", (e) => e.preventDefault());
    on(canvas, "dblclick", (e) => e.preventDefault());

    on(canvas, "wheel", (e) => {
      if (!this.loaded) return;
      e.preventDefault();
      const rect = canvas.getBoundingClientRect();
      // Pixel deltas (trackpads) zoom smoothly; line/page deltas step.
      const delta = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaMode === 2 ? e.deltaY * 400 : e.deltaY;
      const factor = Math.exp(-delta * (e.ctrlKey ? 0.01 : 0.0015));
      this.camera.zoomAt(e.clientX - rect.left, e.clientY - rect.top, factor);
      this.viewChanged();
      if (this.lastPointer) {
        const p = this.pointerInfo(e);
        this.lastPointer = p;
        this.tool.hover?.(p);
      }
    }, { passive: false });

    const isTyping = (target: EventTarget | null) => {
      const el = target as HTMLElement | null;
      if (!el || !el.tagName) return false;
      const tag = el.tagName;
      return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el.isContentEditable;
    };
    on(window, "keydown", (e) => {
      if (isTyping(e.target) || !this.element.isConnected) return;
      if (e.code === "Space") {
        if (!this.spaceDown) {
          this.spaceDown = true;
          this.setCursor("grab");
        }
        if (e.target === canvas || e.target === document.body) e.preventDefault();
        return;
      }
      if (this.tool.key?.(e)) {
        e.preventDefault();
        return;
      }
      if (["Shift", "Control", "Alt", "Meta"].includes(e.key) || e.repeat) return;
      const ctrl = e.ctrlKey || e.metaKey;
      // The editor's own shortcuts replace the browser's (save page, bookmark, select page text...).
      if (ctrl && ["s", "z", "y", "d", "a"].includes(e.key.toLowerCase())) e.preventDefault();
      if (e.key === "Delete" || e.key === "Backspace") e.preventDefault();
      void this.emit({ type: "key", key: e.key, code: e.code, ctrl, shift: e.shiftKey, alt: e.altKey });
    });
    on(window, "keyup", (e) => {
      if (e.code === "Space") {
        this.spaceDown = false;
        if (this.lastPointer) this.tool.hover?.(this.lastPointer);
      }
    });
  }

  // Raw geometry access for tools that need it later (land/water painting).
  static decodeGeometry(bytes: Uint8Array) {
    return decodeBytes(bytes);
  }
}

export function sinkFromDotNet(dotnet: DotNetRef | null | undefined): IntentSink {
  if (!dotnet) return () => Promise.resolve();
  return (intent) => dotnet.invokeMethodAsync("OnIntent", JSON.stringify(intent));
}
