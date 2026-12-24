// Canvas tools: small controllers that preview locally and emit intents (intents.ts). C# decides
// what an intent does to the document and sends the resulting delta back.

import { lodIndexFor } from "../shared/assets";
import { PlaceItem } from "../shared/placeIndex";
import { Placeable, drawPlaceable, drawPlaceholder, hitRectOf, resolvePlaceable } from "../shared/placement";
import { Camera } from "./camera";
import { drawBrushCursor, drawHandleDot, strokeWithHalo } from "./contrast";
import type { GeometryClient } from "./geometry";
import { AssetImages } from "./images";
import { Intent } from "./intents";
import { Scene } from "./scene";
import { strokeStructurePlan } from "./structureOverlay";
import { isReadable, paintTitle, titleBox } from "./titleShape";
import type { Title } from "../shared/types";

export interface Ground {
  x: number;
  y: number;
  z: number;
  onWall: boolean;
}

export interface PointerInfo {
  sx: number; // CSS px in the canvas
  sy: number;
  wx: number; // drawn (flat) world meters
  wy: number;
  button: number;
  shift: boolean;
  ctrl: boolean;
  alt: boolean;
  detail: number;
  coalesced: { wx: number; wy: number }[];
  ground(): Ground;
}

export interface ToolHost {
  camera: Camera;
  scene: Scene;
  images: AssetImages;
  readOnly: boolean;
  selection: Set<string>;
  emit(intent: Intent): Promise<unknown>;
  invalidateOverlay(): void;
  setDragHidden(ids: string[]): void;
  pick(wx: number, wy: number): Ground;
  beginPan(p: PointerInfo): void;
  setCursor(cursor: string): void;
  // The title or pin drawn at a world point (see Scene.titleAt).
  titleAt(wx: number, wy: number, includeLocked?: boolean, accept?: (title: Title) => boolean): Title | null;
  measureTitle(title: Title): number;
  setTitlesHidden(ids: string[]): void;
  onFrame(callback: () => void): void;
  geometry: GeometryClient;
  // Resolves once every visible tile shows the current document (or after a timeout).
  afterTiles(): Promise<void>;
}

export interface Tool {
  readonly name: string;
  down?(p: PointerInfo): boolean; // true: the tool captures this pointer
  move?(p: PointerInfo): void;
  up?(p: PointerInfo): void;
  hover?(p: PointerInfo | null): void;
  key?(e: KeyboardEvent): boolean; // true: handled
  draw?(ctx: CanvasRenderingContext2D): void;
  cancel?(): void;
  dispose?(): void;
}

const DRAG_THRESHOLD_PX = 4;
export const HANDLE_FILL = "#f7f4ef";
export const HANDLE_ACTIVE = "#f6c343";
export const INK = "#2b3a4a";

const kindOf = (item: PlaceItem) => (item.p.isCharacter ? "character" : "object");

// Outline of a title or pin, in world space (it is screen-sized), optionally moved by dx, dy.
export function outlineTitle(ctx: CanvasRenderingContext2D, host: ToolHost, title: Title, color: string, dx = 0, dy = 0): void {
  const zoom = host.camera.zoom;
  const b = titleBox(title, host.measureTitle(title));
  const pad = 3;
  ctx.beginPath();
  ctx.rect(title.x + dx + (b.x0 - pad) / zoom, title.y + dy + (b.y0 - pad) / zoom, (b.x1 - b.x0 + 2 * pad) / zoom, (b.y1 - b.y0 + 2 * pad) / zoom);
  strokeWithHalo(ctx, color, 1.5, zoom, [4, 3]);
}

// Outline of a placed thing's image rect, in drawn world space.
export function outlineItem(ctx: CanvasRenderingContext2D, host: ToolHost, item: PlaceItem, color: string, x?: number, drawnY?: number): void {
  const r = hitRectOf(host.scene.registry, item.p);
  const px = x ?? item.p.x;
  const py = drawnY ?? item.p.y - item.z;
  ctx.beginPath();
  ctx.rect(px + r.x0, py + r.y0, r.x1 - r.x0, r.y1 - r.y0);
  strokeWithHalo(ctx, color, 1.5, host.camera.zoom, [4, 3]);
}

export function drawGhost(ctx: CanvasRenderingContext2D, host: ToolHost, p: Placeable, drawnY: number, alpha: number): void {
  const resolved = resolvePlaceable(host.scene.registry, p);
  const lod = resolved ? lodIndexFor(resolved, p.size, host.camera.zoom) : 0;
  const image = (url: string) => host.images.get(url);
  const peek = (url: string) => host.images.peek(url);
  drawPlaceable(ctx, resolved, p, drawnY, "shadow", lod, image, alpha);
  if (!drawPlaceable(ctx, resolved, p, drawnY, "body", lod, image, alpha, peek)) drawPlaceholder(ctx, p.x, drawnY, host.camera.zoom);
}

// ── Select ───────────────────────────────────────────────────────────────────────

export class SelectTool implements Tool {
  readonly name = "select";
  private hovered: PlaceItem | null = null;
  private hoveredWall: string | null = null;
  private hoveredTitle: Title | null = null;
  private press: { p: PointerInfo; hit: PlaceItem | null; ground: Ground; wall?: string; title?: Title } | null = null;
  // A title or pin being dragged (they move on their own, not with a selection).
  private titleDrag: { title: Title; dx: number; dy: number } | null = null;
  private pendingTitle: { title: Title; dx: number; dy: number } | null = null;
  private dragging = false;
  private box: { x0: number; y0: number; x1: number; y1: number } | null = null;
  private drag: { dx: number; dy: number; items: PlaceItem[] } | null = null;
  private pendingMove: { items: PlaceItem[]; dx: number; dy: number } | null = null;

  constructor(private readonly host: ToolHost) {}

  down(p: PointerInfo): boolean {
    if (p.button !== 0) return false;
    const tolerance = 3 / this.host.camera.zoom;
    // Titles and pins are drawn over everything, so they are found first.
    const title = this.host.titleAt(p.wx, p.wy);
    if (title) {
      this.press = { p, hit: null, ground: { x: p.wx, y: p.wy, z: 0, onWall: false }, title };
      this.dragging = false;
      if (p.detail >= 2) {
        this.press = null;
        void this.host.emit({ type: "open", id: title.id, kind: "title" });
      }
      return true;
    }
    const hit = this.host.scene.hitTest(p.wx, p.wy, tolerance);
    // Walls and fences: a click selects one, a double click opens it, a drag still pans the map.
    const wall = hit ? null : this.host.scene.structureAt(p.wx, p.wy, tolerance)?.built.id ?? null;
    if (wall) {
      if (p.detail >= 2) {
        this.press = null;
        void this.host.emit({ type: "open", id: wall, kind: "structure" });
        return true;
      }
      const ground = { x: p.wx, y: p.wy, z: 0, onWall: false };
      if (!p.shift) this.host.beginPan(p);
      this.press = { p, hit: null, ground, wall };
      this.dragging = false;
      return !!p.shift;
    }
    if (!hit && !p.shift) {
      this.host.beginPan(p);
      this.press = { p, hit: null, ground: { x: p.wx, y: p.wy, z: 0, onWall: false } };
      return false;
    }
    this.press = { p, hit, ground: hit ? p.ground() : { x: p.wx, y: p.wy, z: 0, onWall: false } };
    this.dragging = false;
    if (hit && p.detail >= 2) {
      void this.host.emit({ type: "open", id: hit.p.id, kind: kindOf(hit) });
      return true;
    }
    return true;
  }

  move(p: PointerInfo): void {
    if (!this.press) return;
    const start = this.press.p;
    if (!this.dragging && Math.hypot(p.sx - start.sx, p.sy - start.sy) < DRAG_THRESHOLD_PX) return;
    if (!this.dragging && this.press.title) {
      this.dragging = true;
      if (!this.host.readOnly) {
        this.titleDrag = { title: this.press.title, dx: 0, dy: 0 };
        this.host.setTitlesHidden([this.press.title.id]);
      }
    }
    if (this.titleDrag) {
      this.titleDrag.dx = p.wx - start.wx;
      this.titleDrag.dy = p.wy - start.wy;
      this.host.invalidateOverlay();
      return;
    }
    if (!this.dragging) {
      this.dragging = true;
      const hit = this.press.hit;
      if (hit && !this.host.readOnly) {
        const ids = this.host.selection.has(hit.p.id) ? Array.from(this.host.selection) : [hit.p.id];
        if (!this.host.selection.has(hit.p.id)) void this.select([hit.p.id], "replace");
        const items = ids.map((id) => this.host.scene.index.items.get(id)).filter((i): i is PlaceItem => !!i);
        this.drag = { dx: 0, dy: 0, items };
        this.host.setDragHidden(items.map((i) => i.p.id));
      }
    }
    if (this.drag) {
      const ground = p.ground();
      this.drag.dx = ground.x - this.press.ground.x;
      this.drag.dy = ground.y - this.press.ground.y;
      this.host.invalidateOverlay();
    } else if (!this.press.hit && !this.press.wall) {
      this.box = { x0: start.wx, y0: start.wy, x1: p.wx, y1: p.wy };
      this.host.invalidateOverlay();
    }
  }

  up(p: PointerInfo): void {
    const press = this.press;
    this.press = null;
    if (!press) return;
    if (this.titleDrag) {
      const drag = this.titleDrag;
      this.titleDrag = null;
      if (Math.abs(drag.dx) > 1e-6 || Math.abs(drag.dy) > 1e-6) {
        this.pendingTitle = drag;
        const t = drag.title;
        void this.host.emit({ type: "move", moves: [{ id: t.id, kind: "title", x: t.x + drag.dx, y: t.y + drag.dy }] }).finally(() => {
          this.pendingTitle = null;
          this.host.setTitlesHidden([]);
          this.host.invalidateOverlay();
        });
      } else {
        this.host.setTitlesHidden([]);
      }
      this.host.invalidateOverlay();
      return;
    }
    if (press.title) {
      if (!this.dragging) void this.select([press.title.id], p.shift ? "toggle" : "replace");
      return;
    }
    if (this.drag) {
      const drag = this.drag;
      this.drag = null;
      if (Math.abs(drag.dx) > 1e-6 || Math.abs(drag.dy) > 1e-6) {
        // Keep drawing them at the new place until C# answers (its delta moves them for real).
        this.pendingMove = { items: drag.items, dx: drag.dx, dy: drag.dy };
        const moves = drag.items.map((item) => ({ id: item.p.id, kind: kindOf(item), x: item.p.x + drag.dx, y: item.p.y + drag.dy }));
        void this.host.emit({ type: "move", moves }).finally(() => {
          this.pendingMove = null;
          this.host.setDragHidden([]);
          this.host.invalidateOverlay();
        });
      } else {
        this.host.setDragHidden([]);
      }
      this.host.invalidateOverlay();
      return;
    }
    if (this.box) {
      const b = this.box;
      this.box = null;
      const items = this.host.scene.inRect(Math.min(b.x0, b.x1), Math.min(b.y0, b.y1), Math.max(b.x0, b.x1), Math.max(b.y0, b.y1));
      void this.select(items.map((i) => i.p.id), p.shift ? "add" : "replace");
      this.host.invalidateOverlay();
      return;
    }
    if (this.dragging) return; // a pan
    if (press.wall) void this.select([press.wall], p.shift ? "toggle" : "replace");
    else if (press.hit) void this.select([press.hit.p.id], p.shift ? "toggle" : "replace");
    else if (!p.shift) void this.select([], "replace");
  }

  private select(ids: string[], mode: "replace" | "add" | "toggle"): Promise<unknown> {
    // Show it at once; C# confirms with setSelection.
    const selection = this.host.selection;
    if (mode === "replace") selection.clear();
    for (const id of ids) {
      if (mode === "toggle" && selection.has(id)) selection.delete(id);
      else selection.add(id);
    }
    this.host.invalidateOverlay();
    return this.host.emit({ type: "select", ids, mode });
  }

  hover(p: PointerInfo | null): void {
    const tolerance = 3 / this.host.camera.zoom;
    const title = p ? this.host.titleAt(p.wx, p.wy) : null;
    const hit = p && !title ? this.host.scene.hitTest(p.wx, p.wy, tolerance) : null;
    const wall = p && !hit && !title ? this.host.scene.structureAt(p.wx, p.wy, tolerance)?.built.id ?? null : null;
    if (hit !== this.hovered || wall !== this.hoveredWall || title?.id !== this.hoveredTitle?.id) {
      this.hovered = hit;
      this.hoveredWall = wall;
      this.hoveredTitle = title;
      this.host.setCursor(hit || wall || title ? "pointer" : "default");
      this.host.invalidateOverlay();
    }
  }

  draw(ctx: CanvasRenderingContext2D): void {
    const zoom = this.host.camera.zoom;
    const movingTitle = this.titleDrag ?? this.pendingTitle;
    if (movingTitle) {
      const t = movingTitle.title;
      ctx.save();
      ctx.translate(t.x + movingTitle.dx, t.y + movingTitle.dy);
      ctx.scale(1 / zoom, 1 / zoom);
      paintTitle(ctx, t, 16, 0.9);
      ctx.restore();
      outlineTitle(ctx, this.host, t, HANDLE_ACTIVE, movingTitle.dx, movingTitle.dy);
    } else if (this.hoveredTitle && !this.host.selection.has(this.hoveredTitle.id)) {
      outlineTitle(ctx, this.host, this.hoveredTitle, "#ffffff");
    }
    const moving = this.drag ?? this.pendingMove;
    if (moving) {
      for (const item of moving.items) {
        const x = item.p.x + moving.dx, y = item.p.y + moving.dy;
        const z = this.host.scene.heightAt(x, y);
        const ghost = { ...item.p, x, y };
        drawGhost(ctx, this.host, ghost, y - z, 0.9);
        outlineItem(ctx, this.host, item, HANDLE_ACTIVE, x, y - z);
      }
    }
    if (this.hovered && !this.host.selection.has(this.hovered.p.id) && !moving) {
      outlineItem(ctx, this.host, this.hovered, "#ffffff");
    }
    if (this.hoveredWall && !this.host.selection.has(this.hoveredWall) && !moving) {
      const wall = this.host.scene.structures.get(this.hoveredWall);
      if (wall) strokeStructurePlan(ctx, this.host.scene, wall.shape, "#ffffff", zoom, [5, 4]);
    }
    if (this.box) {
      const b = this.box;
      ctx.save();
      ctx.fillStyle = "rgba(246, 195, 67, 0.15)";
      ctx.beginPath();
      ctx.rect(Math.min(b.x0, b.x1), Math.min(b.y0, b.y1), Math.abs(b.x1 - b.x0), Math.abs(b.y1 - b.y0));
      ctx.fill();
      strokeWithHalo(ctx, HANDLE_ACTIVE, 1.25, zoom, [5, 4]);
      ctx.restore();
    }
  }

  cancel(): void {
    this.press = null;
    this.box = null;
    if (this.drag) this.host.setDragHidden([]);
    this.drag = null;
    this.host.invalidateOverlay();
  }

  isMoving(): boolean {
    return !!(this.drag || this.pendingMove);
  }
}

// ── Place ────────────────────────────────────────────────────────────────────────

export interface PlaceOptions {
  assetType: string;
  style: string;
  variant?: string;
  assetVersion?: number;
  size?: number;
  rotation?: number;
  mirrorX?: boolean;
}

export class PlaceTool implements Tool {
  readonly name = "place";
  private at: Ground | null = null;
  private onCliff = false;

  constructor(private readonly host: ToolHost, private readonly options: PlaceOptions) {}

  down(p: PointerInfo): boolean {
    if (p.button !== 0) return false;
    const ground = p.ground();
    void this.host.emit({ type: "place", x: ground.x, y: ground.y, onCliff: this.host.scene.model.isCliff(ground.x, ground.y) });
    return true;
  }

  hover(p: PointerInfo | null): void {
    this.at = p ? p.ground() : null;
    this.onCliff = !!this.at && this.host.scene.model.isCliff(this.at.x, this.at.y);
    this.host.setCursor(this.onCliff ? "not-allowed" : "crosshair");
    this.host.invalidateOverlay();
  }

  move(p: PointerInfo): void {
    this.hover(p);
  }

  draw(ctx: CanvasRenderingContext2D): void {
    if (!this.at) return;
    const o = this.options;
    const ghost: Placeable = {
      id: "ghost", isCharacter: o.assetType === "character", layerId: "", assetType: o.assetType, style: o.style,
      variant: o.variant ?? "default", assetVersion: o.assetVersion ?? 0, x: this.at.x, y: this.at.y,
      size: o.size ?? 1, rotation: o.rotation ?? 0, mirrorX: !!o.mirrorX, seed: 1,
    };
    drawGhost(ctx, this.host, ghost, this.at.y - this.at.z, this.onCliff ? 0.35 : 0.6);
    if (this.onCliff) {
      const zoom = this.host.camera.zoom;
      ctx.beginPath();
      ctx.arc(this.at.x, this.at.y - this.at.z, 8 / zoom, 0, Math.PI * 2);
      ctx.moveTo(this.at.x - 5.6 / zoom, this.at.y - this.at.z - 5.6 / zoom);
      ctx.lineTo(this.at.x + 5.6 / zoom, this.at.y - this.at.z + 5.6 / zoom);
      strokeWithHalo(ctx, "#d23f31", 2, zoom);
    }
  }
}

// ── Brush (scatter, erase, and later land/water/biome painting) ─────────────────────

export interface BrushOptions {
  radiusPx: number;
  erase?: boolean;
  spacingPx?: number;
  color?: string;
}

export class BrushTool implements Tool {
  readonly name = "brush";
  private cursor: { x: number; y: number } | null = null;
  private active = false;
  private pending: number[] = [];
  private lastScreen: { sx: number; sy: number } | null = null;
  private eraseStroke = false;

  constructor(private readonly host: ToolHost, private readonly options: BrushOptions) {}

  private get radius(): number {
    return this.options.radiusPx / this.host.camera.zoom;
  }

  down(p: PointerInfo): boolean {
    if (p.button !== 0 && p.button !== 2) return false;
    this.active = true;
    this.eraseStroke = !!this.options.erase !== (p.button === 2 || p.shift);
    this.pending = [];
    this.lastScreen = null;
    const g = p.ground();
    this.pending.push(g.x, g.y);
    this.lastScreen = { sx: p.sx, sy: p.sy };
    void this.host.emit({ type: "stroke", phase: "begin", points: this.pending.splice(0), radius: this.radius, erase: this.eraseStroke });
    this.host.onFrame(() => this.flush());
    return true;
  }

  move(p: PointerInfo): void {
    this.cursor = { x: p.wx, y: p.wy };
    this.host.invalidateOverlay();
    if (!this.active) return;
    const spacing = this.options.spacingPx ?? Math.max(2, this.options.radiusPx / 4);
    const camera = this.host.camera;
    for (const c of p.coalesced.length > 0 ? p.coalesced : [{ wx: p.wx, wy: p.wy }]) {
      const s = camera.toScreen(c.wx, c.wy);
      if (this.lastScreen && Math.hypot(s.x - this.lastScreen.sx, s.y - this.lastScreen.sy) < spacing) continue;
      this.lastScreen = { sx: s.x, sy: s.y };
      const g = this.host.pick(c.wx, c.wy);
      this.pending.push(g.x, g.y);
    }
    if (this.pending.length > 0) this.host.onFrame(() => this.flush());
  }

  private flush(): void {
    if (this.pending.length === 0) return;
    void this.host.emit({ type: "stroke", phase: "segment", points: this.pending.splice(0), radius: this.radius, erase: this.eraseStroke });
  }

  up(): void {
    if (!this.active) return;
    this.active = false;
    const points = this.pending.splice(0);
    void this.host.emit({ type: "stroke", phase: "end", points, radius: this.radius, erase: this.eraseStroke });
  }

  hover(p: PointerInfo | null): void {
    this.cursor = p ? { x: p.wx, y: p.wy } : null;
    this.host.setCursor("none");
    this.host.invalidateOverlay();
  }

  draw(ctx: CanvasRenderingContext2D): void {
    if (!this.cursor) return;
    const erase = this.active ? this.eraseStroke : !!this.options.erase;
    drawBrushCursor(ctx, this.cursor.x, this.cursor.y, this.radius, erase ? "#c0392b" : this.options.color ?? "#2f5d89", this.host.camera.zoom);
  }

  cancel(): void {
    if (this.active) this.up();
  }
}

// ── Polygon (click vertices) and lasso (freehand) ──────────────────────────────────

export interface PolygonOptions {
  mode?: "click" | "lasso" | "both";
  flat?: boolean; // points stay on flat ground (title areas), else follow the ground
  color?: string;
  minPoints?: number;
}

export class PolygonTool implements Tool {
  readonly name = "polygon";
  private points: number[] = [];
  private cursor: { x: number; y: number } | null = null;
  private lasso: number[] | null = null;
  private press: PointerInfo | null = null;
  private lastLasso: { sx: number; sy: number } | null = null;

  // onPolygon: receives the finished outline instead of a "polygon" intent (the region tool).
  constructor(private readonly host: ToolHost, private readonly options: PolygonOptions, private readonly onPolygon?: (points: number[]) => void) {}

  private complete(points: number[]): void {
    if (this.onPolygon) this.onPolygon(points);
    else void this.host.emit({ type: "polygon", points });
  }

  private groundOf(p: { wx: number; wy: number }): { x: number; y: number } {
    if (this.options.flat) return { x: p.wx, y: p.wy };
    const g = this.host.pick(p.wx, p.wy);
    return { x: g.x, y: g.y };
  }

  private get mode(): "click" | "lasso" | "both" {
    return this.options.mode ?? "both";
  }

  down(p: PointerInfo): boolean {
    if (p.button === 2) {
      this.removeLast();
      return true;
    }
    if (p.button !== 0) return false;
    this.press = p;
    if (this.mode === "lasso" && this.points.length === 0) {
      this.lasso = [];
      this.lastLasso = null;
      this.addLasso(p);
    }
    return true;
  }

  private addLasso(p: { sx: number; sy: number; wx: number; wy: number }): void {
    if (!this.lasso) return;
    if (this.lastLasso && Math.hypot(p.sx - this.lastLasso.sx, p.sy - this.lastLasso.sy) < 4) return;
    this.lastLasso = { sx: p.sx, sy: p.sy };
    const g = this.groundOf(p);
    this.lasso.push(g.x, g.y);
  }

  move(p: PointerInfo): void {
    this.cursor = { x: p.wx, y: p.wy };
    if (this.press && !this.lasso && this.mode !== "click" && this.points.length === 0
      && Math.hypot(p.sx - this.press.sx, p.sy - this.press.sy) >= DRAG_THRESHOLD_PX) {
      this.lasso = [];
      this.lastLasso = null;
      this.addLasso(this.press);
    }
    if (this.lasso) {
      const camera = this.host.camera;
      for (const c of p.coalesced.length > 0 ? p.coalesced : [{ wx: p.wx, wy: p.wy }]) {
        const s = camera.toScreen(c.wx, c.wy);
        this.addLasso({ sx: s.x, sy: s.y, wx: c.wx, wy: c.wy });
      }
    }
    this.host.invalidateOverlay();
  }

  up(p: PointerInfo): void {
    const press = this.press;
    this.press = null;
    if (this.lasso) {
      const lasso = this.lasso;
      this.lasso = null;
      if (lasso.length / 2 >= (this.options.minPoints ?? 3)) this.complete(lasso);
      this.host.invalidateOverlay();
      return;
    }
    if (!press || this.mode === "lasso") return;
    // Closing: a double click, or a click on the first point.
    const minPoints = this.options.minPoints ?? 3;
    if (this.points.length / 2 >= minPoints) {
      const first = this.host.camera.toScreen(this.points[0], this.points[1] - this.zOf(this.points[0], this.points[1]));
      if (p.detail >= 2 || Math.hypot(first.x - p.sx, first.y - p.sy) < 8) {
        this.finish();
        return;
      }
    }
    const g = this.groundOf(p);
    this.points.push(g.x, g.y);
    this.host.invalidateOverlay();
  }

  private zOf(x: number, y: number): number {
    return this.options.flat ? 0 : this.host.scene.heightAt(x, y);
  }

  private finish(): void {
    const points = this.points;
    this.points = [];
    if (points.length / 2 >= (this.options.minPoints ?? 3)) this.complete(points);
    this.host.invalidateOverlay();
  }

  private removeLast(): void {
    if (this.points.length >= 2) this.points.length -= 2;
    this.host.invalidateOverlay();
  }

  key(e: KeyboardEvent): boolean {
    if (this.points.length === 0 && !this.lasso) return false;
    if (e.key === "Escape") {
      this.cancel();
      return true;
    }
    if (e.key === "Enter") {
      this.finish();
      return true;
    }
    if (e.key === "Backspace") {
      this.removeLast();
      return true;
    }
    return false;
  }

  hover(p: PointerInfo | null): void {
    this.cursor = p ? { x: p.wx, y: p.wy } : null;
    this.host.setCursor("crosshair");
    this.host.invalidateOverlay();
  }

  draw(ctx: CanvasRenderingContext2D): void {
    const zoom = this.host.camera.zoom;
    const color = this.options.color ?? HANDLE_ACTIVE;
    const pts = this.lasso ?? this.points;
    if (pts.length === 0) return;
    ctx.save();
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.beginPath();
    for (let i = 0; i < pts.length; i += 2) {
      const y = pts[i + 1] - this.zOf(pts[i], pts[i + 1]);
      if (i === 0) ctx.moveTo(pts[i], y); else ctx.lineTo(pts[i], y);
    }
    if (this.lasso) ctx.closePath();
    else if (this.cursor) ctx.lineTo(this.cursor.x, this.cursor.y);
    strokeWithHalo(ctx, color, 2, zoom);
    if (!this.lasso) {
      for (let i = 0; i < pts.length; i += 2) {
        const y = pts[i + 1] - this.zOf(pts[i], pts[i + 1]);
        drawHandleDot(ctx, pts[i], y, 5, i === 0 ? HANDLE_ACTIVE : HANDLE_FILL, INK, zoom);
      }
    }
    ctx.restore();
  }

  cancel(): void {
    this.points = [];
    this.lasso = null;
    this.press = null;
    this.host.invalidateOverlay();
  }
}

// ── Point (a click on the ground, e.g. placing a title) ───────────────────────────

export class PointTool implements Tool {
  readonly name = "point";
  constructor(private readonly host: ToolHost, private readonly cursor = "crosshair") {}

  down(p: PointerInfo): boolean {
    if (p.button !== 0) return false;
    const g = p.ground();
    const hit = this.host.scene.hitTest(p.wx, p.wy, 3 / this.host.camera.zoom);
    void this.host.emit({ type: "click", x: g.x, y: g.y, hitId: hit?.p.id ?? null, hitKind: hit ? kindOf(hit) : null });
    return true;
  }

  hover(): void {
    this.host.setCursor(this.cursor);
  }
}

// ── Shape edit (vertex handles for an outline C# is editing) ─────────────────────

export interface ShapeEditOptions {
  points: number[];
  flat?: boolean;
  color?: string;
  // The ground a shape lies on is the height at its first point (an elevation region sits on its parent).
  baseZ?: number;
  // The vertex chosen in the inspector (drawn highlighted).
  selected?: number | null;
}

export class ShapeEditTool implements Tool {
  readonly name = "shapeEdit";
  private points: number[];
  private drag: { kind: "vertex" | "center"; index: number; start: { x: number; y: number }; original: number[] } | null = null;
  private hoverIndex = -1;
  private selected: number;

  constructor(private readonly host: ToolHost, private readonly options: ShapeEditOptions) {
    this.points = options.points.slice();
    this.selected = options.selected ?? -1;
  }

  private z(): number {
    return this.options.flat ? 0 : this.options.baseZ ?? 0;
  }

  private screenOf(i: number): { x: number; y: number } {
    return this.host.camera.toScreen(this.points[i * 2], this.points[i * 2 + 1] - this.z());
  }

  private center(): { x: number; y: number } {
    let x = 0, y = 0;
    const n = this.points.length / 2;
    for (let i = 0; i < n; i++) { x += this.points[i * 2]; y += this.points[i * 2 + 1]; }
    return { x: x / n, y: y / n };
  }

  // Handle under a screen point: vertex i, midpoint of edge i (encoded n + i), center (-2), none (-1).
  private handleAt(sx: number, sy: number): number {
    const n = this.points.length / 2;
    for (let i = 0; i < n; i++) {
      const s = this.screenOf(i);
      if (Math.hypot(s.x - sx, s.y - sy) <= 7) return i;
    }
    for (let i = 0; i < n; i++) {
      const a = this.screenOf(i), b = this.screenOf((i + 1) % n);
      if (Math.hypot((a.x + b.x) / 2 - sx, (a.y + b.y) / 2 - sy) <= 6) return n + i;
    }
    const c = this.center();
    const cs = this.host.camera.toScreen(c.x, c.y - this.z());
    if (Math.hypot(cs.x - sx, cs.y - sy) <= 9) return -2;
    return -1;
  }

  private toGround(p: PointerInfo): { x: number; y: number } {
    return { x: p.wx, y: p.wy + this.z() };
  }

  down(p: PointerInfo): boolean {
    const n = this.points.length / 2;
    const handle = this.handleAt(p.sx, p.sy);
    if (handle === -1) {
      // Empty ground: a drag pans, a click (up without a drag) picks what is there.
      if (p.button === 0) this.host.beginPan(p);
      return false;
    }
    if (p.button === 2 || (p.button === 0 && p.detail >= 2)) {
      if (handle >= 0 && handle < n && n > 3) {
        this.points.splice(handle * 2, 2);
        void this.host.emit({ type: "shapeEdit", points: this.points.slice() });
        this.host.invalidateOverlay();
      }
      return true;
    }
    if (p.button !== 0) return false;
    const g = this.toGround(p);
    const original = this.points.slice();
    if (handle >= n) {
      const i = handle - n;
      this.points.splice((i + 1) * 2, 0, g.x, g.y);
      this.drag = { kind: "vertex", index: i + 1, start: g, original };
    } else if (handle >= 0) {
      this.drag = { kind: "vertex", index: handle, start: g, original };
    } else {
      this.drag = { kind: "center", index: -1, start: g, original };
    }
    return true;
  }

  move(p: PointerInfo): void {
    if (!this.drag) return;
    const g = this.toGround(p);
    if (this.drag.kind === "vertex") {
      this.points[this.drag.index * 2] = g.x;
      this.points[this.drag.index * 2 + 1] = g.y;
    } else {
      const dx = g.x - this.drag.start.x, dy = g.y - this.drag.start.y;
      for (let i = 0; i < this.points.length; i += 2) {
        this.points[i] = this.drag.original[i] + dx;
        this.points[i + 1] = this.drag.original[i + 1] + dy;
      }
    }
    this.host.invalidateOverlay();
  }

  up(p: PointerInfo): void {
    if (!this.drag) {
      const g = p.ground();
      const hit = this.host.scene.hitTest(p.wx, p.wy, 3 / this.host.camera.zoom);
      void this.host.emit({ type: "click", x: g.x, y: g.y, hitId: hit?.p.id ?? null, hitKind: hit ? kindOf(hit) : null });
      return;
    }
    const drag = this.drag;
    this.drag = null;
    const unchanged = drag.original.length === this.points.length && drag.original.every((v, i) => v === this.points[i]);
    if (unchanged) {
      // A click on a point selects it (the inspector can give it its own slope).
      if (drag.kind === "vertex") {
        this.selected = drag.index;
        this.host.invalidateOverlay();
        void this.host.emit({ type: "vertex", index: drag.index });
      }
      return;
    }
    if (drag.kind === "vertex") this.selected = drag.index;
    void this.host.emit({ type: "shapeEdit", points: this.points.slice() });
  }

  hover(p: PointerInfo | null): void {
    const index = p ? this.handleAt(p.sx, p.sy) : -1;
    if (index !== this.hoverIndex) {
      this.hoverIndex = index;
      this.host.invalidateOverlay();
    }
    this.host.setCursor(index === -1 ? "default" : index === -2 ? "move" : "grab");
  }

  key(e: KeyboardEvent): boolean {
    if (e.key === "Escape" && this.drag) {
      this.points = this.drag.original;
      this.drag = null;
      this.host.invalidateOverlay();
      return true;
    }
    return false;
  }

  draw(ctx: CanvasRenderingContext2D): void {
    const zoom = this.host.camera.zoom;
    const z = this.z();
    const n = this.points.length / 2;
    if (n < 2) return;
    ctx.save();
    ctx.lineJoin = "round";
    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      const x = this.points[i * 2], y = this.points[i * 2 + 1] - z;
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.closePath();
    strokeWithHalo(ctx, this.options.color ?? HANDLE_ACTIVE, 2, zoom);
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const mx = (this.points[i * 2] + this.points[j * 2]) / 2;
      const my = (this.points[i * 2 + 1] + this.points[j * 2 + 1]) / 2 - z;
      drawHandleDot(ctx, mx, my, 4, this.hoverIndex === n + i ? "#ffd28a" : "#d8e4ef", INK, zoom);
    }
    for (let i = 0; i < n; i++) {
      const fill = this.hoverIndex === i || this.drag?.index === i || this.selected === i ? HANDLE_ACTIVE : HANDLE_FILL;
      drawHandleDot(ctx, this.points[i * 2], this.points[i * 2 + 1] - z, this.selected === i ? 6.5 : 5, fill, INK, zoom);
    }
    const c = this.center();
    ctx.beginPath();
    ctx.rect(c.x - 6 / zoom, c.y - z - 6 / zoom, 12 / zoom, 12 / zoom);
    ctx.fillStyle = "rgba(255, 255, 255, 0.72)";
    ctx.fill();
    ctx.beginPath();
    ctx.fillStyle = this.hoverIndex === -2 ? HANDLE_ACTIVE : HANDLE_FILL;
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.25 / zoom;
    ctx.rect(c.x - 5 / zoom, c.y - z - 5 / zoom, 10 / zoom, 10 / zoom);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  cancel(): void {
    this.drag = null;
  }
}

// ── Pan only (the viewer) ─────────────────────────────────────────────────────────

export class PanTool implements Tool {
  readonly name = "pan";
  constructor(private readonly host: ToolHost, private readonly clickable = false) {}

  down(p: PointerInfo): boolean {
    if (p.button !== 0) return false;
    if (this.clickable) {
      // Pins, and titles with notes for players.
      const title = this.host.titleAt(p.wx, p.wy, true, isReadable);
      if (title) {
        void this.host.emit({ type: "open", id: title.id, kind: "title" });
        return true;
      }
      const hit = this.host.scene.hitTest(p.wx, p.wy, 4 / this.host.camera.zoom, true);
      if (hit && hit.p.isCharacter) {
        void this.host.emit({ type: "open", id: hit.p.id, kind: "character" });
        return true;
      }
    }
    this.host.beginPan(p);
    return false;
  }

  hover(p: PointerInfo | null): void {
    if (!this.clickable || !p) { this.host.setCursor("grab"); return; }
    const readable = this.host.titleAt(p.wx, p.wy, true, isReadable);
    const hit = readable ? null : this.host.scene.hitTest(p.wx, p.wy, 4 / this.host.camera.zoom, true);
    this.host.setCursor(readable || (hit && hit.p.isCharacter) ? "pointer" : "grab");
  }
}
