// Rivers (refactor-plan.md, section G). Drag from source to mouth, or click points (Enter or a
// double click finishes, Backspace removes the last point, Escape cancels). Starting at a river's
// end extends it; ending on another river makes this one its tributary; a mouth that reaches the
// sea or a lake is carried a little into the water. Clicking a river selects it, and the selected
// river gets handles: drag a point, drag the width handle beside the chosen point, drag a midpoint
// to add a point, double-click or right-click a point to remove it. The whole path goes to C#,
// which checks and applies it (Pages/Editor/Tools/EditorTools.cs, RiverTool).

import {
  JOIN_WIDTH, MIN_WIDTH, SOURCE_RATIO, STRIDE, centerline, isWater, nearestOn, outline, riverAt, riverPoints,
  samplesOf, simplify, taper,
} from "../shared/rivers";
import { HANDLE_ACTIVE, HANDLE_FILL, INK, PointerInfo, Tool, ToolHost } from "./tools";

export interface RiverToolOptions {
  widthPx: number;
  editing: {
    id: string;
    points: number[]; // x, y, width from source to mouth
    joinsRiver: string | null;
    selected: number | null;
    locked: boolean;
  } | null;
}

const DRAG_PX = 4;
const SNAP_PX = 12; // ends and joins snap within this many screen px
const SPACING_PX = 4; // freehand sampling
const SIMPLIFY_PX = 1.5;
const MAX_POINTS = 2000;
const WIDTH_HANDLE_GAP_PX = 10; // the width handle sits this far outside the bank
const WATER = "rgba(70, 132, 176, 0.8)";
const WATER_LINE = "#2f5d89";

interface Extend {
  id: string;
  atMouth: boolean; // true: continue downstream from the mouth; false: upstream from the source
}

interface Drawing {
  points: number[]; // ground x, y pairs as drawn
  freehand: boolean;
  extend: Extend | null;
  last: { sx: number; sy: number };
}

type Handle = { kind: "point" | "mid" | "width"; index: number };

interface Join {
  id: string;
  x: number;
  y: number;
  width: number;
}

export class RiverTool implements Tool {
  readonly name = "river";
  private drawing: Drawing | null = null;
  private press: { p: PointerInfo; x: number; y: number; extend: Extend | null; hit: string | null; adding: boolean } | null = null;
  private cursor: { x: number; y: number } | null = null; // ground
  private hovered: string | null = null;
  private pending: number[] | null = null; // centerline samples sent to C#, drawn until it answers
  private points: number[] | null; // the edited river (x, y, width)
  private joins: string | null;
  private selected: number;
  private drag: { handle: Handle; original: number[]; moved: boolean } | null = null;
  private hoverHandle: Handle | null = null;

  constructor(private readonly host: ToolHost, private readonly options: RiverToolOptions) {
    this.points = options.editing ? options.editing.points.slice() : null;
    this.joins = options.editing?.joinsRiver ?? null;
    this.selected = options.editing?.selected ?? -1;
  }

  private get zoom(): number {
    return this.host.camera.zoom;
  }

  private z(x: number, y: number): number {
    return this.host.scene.heightAt(x, y);
  }

  private screen(x: number, y: number): { x: number; y: number } {
    return this.host.camera.toScreen(x, y - this.z(x, y));
  }

  private get editable(): boolean {
    return !!this.points && !this.options.editing?.locked && !this.host.readOnly;
  }

  // ── Finding rivers ────────────────────────────────────────────────────────────

  private editableRiver(id: string): boolean {
    const river = this.host.scene.mirror.rivers.get(id);
    return !!river && this.host.scene.isSelectable(river.layerId);
  }

  // A river end (of an editable river) within SNAP_PX of a screen point.
  private endAt(sx: number, sy: number): Extend | null {
    let best: Extend | null = null;
    let bestD = SNAP_PX;
    for (const river of this.host.scene.mirror.rivers.values()) {
      if (!this.editableRiver(river.id)) continue;
      const pts = riverPoints(river.path);
      const n = pts.length / STRIDE;
      if (n < 2) continue;
      for (const atMouth of [false, true]) {
        const i = atMouth ? n - 1 : 0;
        const s = this.screen(pts[i * 3], pts[i * 3 + 1]);
        const d = Math.hypot(s.x - sx, s.y - sy);
        if (d < bestD) { bestD = d; best = { id: river.id, atMouth }; }
      }
    }
    return best;
  }

  // The river a mouth at (x, y) would join: the nearest visible centerline within reach.
  private joinAt(x: number, y: number, except: string | null): Join | null {
    let best: Join | null = null;
    let bestD = Infinity;
    for (const river of this.host.scene.mirror.rivers.values()) {
      if (river.id === except || !this.host.scene.mirror.isLayerVisible(river.layerId)) continue;
      const n = nearestOn(samplesOf(river.id, river.path), x, y);
      if (!n) continue;
      const reach = Math.max(n.width / 2, SNAP_PX / this.zoom);
      if (n.distance <= reach && n.distance < bestD) {
        bestD = n.distance;
        best = { id: river.id, x: n.x, y: n.y, width: n.width };
      }
    }
    return best;
  }

  // ── Handles of the edited river ───────────────────────────────────────────────

  private normalAt(pts: number[], i: number): { nx: number; ny: number } {
    const n = pts.length / STRIDE;
    const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1);
    let dx = pts[b * 3] - pts[a * 3], dy = pts[b * 3 + 1] - pts[a * 3 + 1];
    const len = Math.hypot(dx, dy) || 1;
    dx /= len; dy /= len;
    return { nx: -dy, ny: dx };
  }

  private widthHandle(pts: number[], i: number): { x: number; y: number } {
    const { nx, ny } = this.normalAt(pts, i);
    const r = pts[i * 3 + 2] / 2 + WIDTH_HANDLE_GAP_PX / this.zoom;
    return { x: pts[i * 3] + nx * r, y: pts[i * 3 + 1] + ny * r };
  }

  private handleAt(sx: number, sy: number): Handle | null {
    const pts = this.points;
    if (!pts) return null;
    const n = pts.length / STRIDE;
    if (this.selected >= 0 && this.selected < n) {
      const w = this.widthHandle(pts, this.selected);
      const s = this.screen(w.x, w.y);
      if (Math.hypot(s.x - sx, s.y - sy) <= 7) return { kind: "width", index: this.selected };
    }
    for (let i = 0; i < n; i++) {
      const s = this.screen(pts[i * 3], pts[i * 3 + 1]);
      if (Math.hypot(s.x - sx, s.y - sy) <= 7) return { kind: "point", index: i };
    }
    for (let i = 0; i + 1 < n; i++) {
      const mx = (pts[i * 3] + pts[i * 3 + 3]) / 2, my = (pts[i * 3 + 1] + pts[i * 3 + 4]) / 2;
      const s = this.screen(mx, my);
      if (Math.hypot(s.x - sx, s.y - sy) <= 6) return { kind: "mid", index: i };
    }
    return null;
  }

  // ── Input ─────────────────────────────────────────────────────────────────────

  down(p: PointerInfo): boolean {
    const g = p.ground();
    if (p.button === 2) {
      if (this.drawing && !this.drawing.freehand) { this.removeLast(); return true; }
      const handle = this.editable ? this.handleAt(p.sx, p.sy) : null;
      if (handle?.kind === "point") { this.deletePoint(handle.index); return true; }
      return false;
    }
    if (p.button !== 0) return false;

    if (this.drawing && !this.drawing.freehand) {
      this.press = { p, x: g.x, y: g.y, extend: null, hit: null, adding: true };
      return true;
    }

    if (this.editable) {
      const handle = this.handleAt(p.sx, p.sy);
      if (handle) {
        if (handle.kind === "point" && p.detail >= 2) { this.deletePoint(handle.index); return true; }
        const original = this.points!.slice();
        if (handle.kind === "mid") {
          // A new point in the middle of the segment, widths averaged.
          const i = handle.index, pts = this.points!;
          pts.splice((i + 1) * 3, 0, (pts[i * 3] + pts[i * 3 + 3]) / 2, (pts[i * 3 + 1] + pts[i * 3 + 4]) / 2, (pts[i * 3 + 2] + pts[i * 3 + 5]) / 2);
          this.drag = { handle: { kind: "point", index: i + 1 }, original, moved: true };
        } else {
          this.drag = { handle, original, moved: false };
        }
        this.host.invalidateOverlay();
        return true;
      }
    }

    const hit = riverAt(this.host.scene.mirror, g.x, g.y, 4 / this.zoom);
    this.press = { p, x: g.x, y: g.y, extend: this.endAt(p.sx, p.sy), hit: hit?.id ?? null, adding: false };
    return true;
  }

  move(p: PointerInfo): void {
    const g = p.ground();
    this.cursor = { x: g.x, y: g.y };

    if (this.drag) {
      const pts = this.points!;
      const i = this.drag.handle.index;
      if (this.drag.handle.kind === "width") {
        const { nx, ny } = this.normalAt(pts, i);
        const along = (g.x - pts[i * 3]) * nx + (g.y - pts[i * 3 + 1]) * ny;
        pts[i * 3 + 2] = Math.max(MIN_WIDTH, 2 * (Math.abs(along) - WIDTH_HANDLE_GAP_PX / this.zoom));
      } else {
        pts[i * 3] = g.x;
        pts[i * 3 + 1] = g.y;
      }
      this.drag.moved = true;
      this.host.invalidateOverlay();
      return;
    }

    const press = this.press;
    if (press && !press.adding && Math.hypot(p.sx - press.p.sx, p.sy - press.p.sy) >= DRAG_PX) {
      this.press = null;
      this.drawing = { points: this.startPoint(press), freehand: true, extend: press.extend, last: { sx: press.p.sx, sy: press.p.sy } };
    }

    const d = this.drawing;
    if (d && d.freehand) {
      const camera = this.host.camera;
      for (const c of p.coalesced.length > 0 ? p.coalesced : [{ wx: p.wx, wy: p.wy }]) {
        const s = camera.toScreen(c.wx, c.wy);
        if (Math.hypot(s.x - d.last.sx, s.y - d.last.sy) < SPACING_PX) continue;
        d.last = { sx: s.x, sy: s.y };
        const cg = this.host.pick(c.wx, c.wy);
        d.points.push(cg.x, cg.y);
      }
    }
    this.host.invalidateOverlay();
  }

  // Where a new drawing starts: the end of the river it extends, or where the press was.
  private startPoint(press: { x: number; y: number; extend: Extend | null }): number[] {
    if (press.extend) {
      const river = this.host.scene.mirror.rivers.get(press.extend.id);
      const pts = riverPoints(river?.path);
      const n = pts.length / STRIDE;
      if (n >= 2) {
        const i = press.extend.atMouth ? n - 1 : 0;
        return [pts[i * 3], pts[i * 3 + 1]];
      }
    }
    return [press.x, press.y];
  }

  up(p: PointerInfo): void {
    if (this.drag) {
      const drag = this.drag;
      this.drag = null;
      if (!drag.moved) {
        // A click on a point chooses it (its width handle appears, the inspector shows it).
        if (drag.handle.kind === "point") {
          this.selected = drag.handle.index;
          void this.host.emit({ type: "vertex", index: drag.handle.index });
        }
        this.host.invalidateOverlay();
        return;
      }
      if (drag.handle.kind === "point") this.selected = drag.handle.index;
      const n = this.points!.length / STRIDE;
      if (drag.handle.kind === "point" && drag.handle.index === n - 1) this.rejoin();
      this.sendEdit();
      return;
    }

    if (this.drawing?.freehand) {
      this.finish();
      return;
    }

    const press = this.press;
    this.press = null;
    if (!press) return;
    if (press.adding) {
      // Click-points drawing: a double click finishes (its first click added the point).
      if (p.detail >= 2) this.finish();
      else {
        this.drawing!.points.push(press.x, press.y);
        this.host.invalidateOverlay();
      }
      return;
    }
    if (press.hit && !press.extend) {
      void this.host.emit({ type: "click", x: press.x, y: press.y, hitId: press.hit, hitKind: "river" });
      return;
    }
    if (this.points && !press.extend) {
      // Clicking away from the edited river deselects it.
      void this.host.emit({ type: "click", x: press.x, y: press.y, hitId: null, hitKind: null });
      return;
    }
    this.drawing = { points: this.startPoint(press), freehand: false, extend: press.extend, last: { sx: press.p.sx, sy: press.p.sy } };
    this.host.invalidateOverlay();
  }

  hover(p: PointerInfo | null): void {
    if (!p) {
      this.cursor = null;
      this.hovered = null;
      this.hoverHandle = null;
      this.host.invalidateOverlay();
      return;
    }
    const g = p.ground();
    this.cursor = { x: g.x, y: g.y };
    this.hoverHandle = this.editable && !this.drawing ? this.handleAt(p.sx, p.sy) : null;
    this.hovered = this.drawing || this.hoverHandle ? null : riverAt(this.host.scene.mirror, g.x, g.y, 4 / this.zoom)?.id ?? null;
    const end = !this.drawing && !this.hoverHandle ? this.endAt(p.sx, p.sy) : null;
    this.host.setCursor(this.hoverHandle ? "grab" : end ? "copy" : this.hovered ? "pointer" : "crosshair");
    this.host.invalidateOverlay();
  }

  key(e: KeyboardEvent): boolean {
    if (this.drag && e.key === "Escape") {
      this.points = this.drag.original;
      this.drag = null;
      this.host.invalidateOverlay();
      return true;
    }
    if (!this.drawing) return false;
    switch (e.key) {
      case "Escape": this.cancel(); return true;
      case "Enter": this.finish(); return true;
      case "Backspace": this.removeLast(); return true;
      default: return false;
    }
  }

  cancel(): void {
    if (this.drag) this.points = this.drag.original;
    this.drag = null;
    this.drawing = null;
    this.press = null;
    this.host.invalidateOverlay();
  }

  private removeLast(): void {
    const d = this.drawing;
    if (!d) return;
    if (d.points.length > 2) d.points.length -= 2;
    else this.drawing = null;
    this.host.invalidateOverlay();
  }

  // ── Building the path ─────────────────────────────────────────────────────────

  private finish(): void {
    const d = this.drawing;
    this.drawing = null;
    this.press = null;
    this.host.invalidateOverlay();
    if (!d) return;
    let pts = d.freehand ? simplify(d.points, SIMPLIFY_PX / this.zoom) : d.points.slice();
    for (let tol = SIMPLIFY_PX * 2; pts.length / 2 > MAX_POINTS; tol *= 2) pts = simplify(pts, tol / this.zoom);
    if (pts.length < 4) return;
    let length = 0;
    for (let i = 2; i < pts.length; i += 2) length += Math.hypot(pts[i] - pts[i - 2], pts[i + 1] - pts[i - 1]);
    if (length * this.zoom < 6) return; // a twitch, not a river

    const mouth = this.options.widthPx / this.zoom;
    const mirror = this.host.scene.mirror;

    if (d.extend) {
      const river = mirror.rivers.get(d.extend.id);
      const existing = Array.from(riverPoints(river?.path));
      const n = existing.length / STRIDE;
      if (river && n >= 2) {
        const added = pts.slice(2); // the first drawn point is the river's end
        if (d.extend.atMouth) {
          const endWidth = existing[(n - 1) * 3 + 2];
          const join = this.joinAt(added[added.length - 2], added[added.length - 1], river.id);
          if (join) { added[added.length - 2] = join.x; added[added.length - 1] = join.y; }
          const target = join ? Math.max(MIN_WIDTH, join.width * JOIN_WIDTH) : Math.max(endWidth, mouth);
          const tapered = taper([existing[(n - 1) * 3], existing[(n - 1) * 3 + 1], ...added], endWidth, target).slice(3);
          let path = [...existing, ...tapered];
          if (!join) path = this.intoWater(path);
          this.submit({ type: "river", id: river.id, op: "extend", path, joinsRiver: join?.id ?? null });
        } else {
          const startWidth = existing[2];
          const reversed: number[] = [];
          for (let i = added.length - 2; i >= 0; i -= 2) reversed.push(added[i], added[i + 1]);
          const source = Math.max(MIN_WIDTH, Math.min(startWidth, mouth * SOURCE_RATIO));
          const tapered = taper([...reversed, existing[0], existing[1]], source, startWidth).slice(0, -3);
          this.submit({ type: "river", id: river.id, op: "extend", path: [...tapered, ...existing], joinsRiver: river.joinsRiver });
        }
        return;
      }
    }

    const join = this.joinAt(pts[pts.length - 2], pts[pts.length - 1], null);
    if (join) { pts[pts.length - 2] = join.x; pts[pts.length - 1] = join.y; }
    const end = join ? Math.max(MIN_WIDTH, Math.min(mouth, join.width * JOIN_WIDTH)) : mouth;
    let path = taper(pts, Math.max(MIN_WIDTH, end * SOURCE_RATIO), end);
    if (!join) path = this.intoWater(path);
    this.submit({ type: "river", id: null, op: "draw", path, joinsRiver: join?.id ?? null });
  }

  // A mouth at or just short of the sea or a lake is carried about its width into the water.
  private intoWater(path: number[]): number[] {
    const n = path.length / STRIDE;
    if (n < 2) return path;
    const mirror = this.host.scene.mirror;
    const ex = path[(n - 1) * 3], ey = path[(n - 1) * 3 + 1], w = path[(n - 1) * 3 + 2];
    let dx = ex - path[(n - 2) * 3], dy = ey - path[(n - 2) * 3 + 1];
    const len = Math.hypot(dx, dy) || 1;
    dx /= len; dy /= len;
    const reach = Math.max(w, SNAP_PX / this.zoom);
    for (let k = 0; k <= 6; k++) {
      const d = (reach * 2 * k) / 6;
      if (isWater(mirror, ex + dx * d, ey + dy * d)) {
        const step = d + Math.max(w, 2 / this.zoom);
        return [...path, ex + dx * step, ey + dy * step, w];
      }
    }
    return path;
  }

  // After the mouth point moved: snap it to a river it now ends on, or let go of the old one.
  private rejoin(): void {
    const pts = this.points!;
    const n = pts.length / STRIDE;
    const id = this.options.editing!.id;
    const join = this.joinAt(pts[(n - 1) * 3], pts[(n - 1) * 3 + 1], id);
    if (join) {
      pts[(n - 1) * 3] = join.x;
      pts[(n - 1) * 3 + 1] = join.y;
      if (join.id !== this.joins) pts[(n - 1) * 3 + 2] = Math.max(MIN_WIDTH, Math.min(pts[(n - 1) * 3 + 2], join.width * JOIN_WIDTH));
    }
    this.joins = join?.id ?? null;
  }

  private deletePoint(index: number): void {
    const pts = this.points;
    if (!pts || !this.editable) return;
    if (pts.length / STRIDE <= 2) {
      void this.host.emit({ type: "notice", message: "A river needs at least two points. Delete the river instead." });
      return;
    }
    const wasMouth = index === pts.length / STRIDE - 1;
    pts.splice(index * 3, 3);
    if (wasMouth) this.joins = null;
    this.selected = -1;
    this.sendEdit();
  }

  private sendEdit(): void {
    const editing = this.options.editing;
    if (!editing || !this.points) return;
    this.submit({ type: "river", id: editing.id, op: "edit", path: this.points.slice(), joinsRiver: this.joins });
  }

  private submit(intent: { type: "river"; id: string | null; op: "draw" | "extend" | "edit"; path: number[]; joinsRiver: string | null }): void {
    const samples = centerline(intent.path);
    this.pending = samples;
    this.host.invalidateOverlay();
    void this.host.emit(intent).then(() => this.host.afterTiles()).finally(() => {
      if (this.pending === samples) this.pending = null;
      this.host.invalidateOverlay();
    });
  }

  // ── Drawing ───────────────────────────────────────────────────────────────────

  draw(ctx: CanvasRenderingContext2D): void {
    const zoom = this.zoom;
    if (this.pending) this.fillWater(ctx, this.pending, 0.85);

    if (this.hovered && this.hovered !== this.options.editing?.id) {
      const river = this.host.scene.mirror.rivers.get(this.hovered);
      if (river) this.strokeOutline(ctx, samplesOf(river.id, river.path), "rgba(255, 255, 255, 0.9)", true);
    }

    if (this.points) this.drawEdited(ctx);

    const d = this.drawing;
    if (d) {
      const pts = d.points.slice();
      if (!d.freehand && this.cursor) pts.push(this.cursor.x, this.cursor.y);
      if (pts.length >= 4) {
        const mouth = this.options.widthPx / zoom;
        this.fillWater(ctx, centerline(taper(pts, mouth * SOURCE_RATIO, mouth)), 0.75);
      }
      if (!d.freehand) {
        for (let i = 0; i < d.points.length; i += 2) this.dot(ctx, d.points[i], d.points[i + 1], i === 0 ? HANDLE_ACTIVE : HANDLE_FILL, 4.5);
      }
    }

    // Where a press would extend a river, or where the mouth would join one.
    if (this.cursor && !this.drag) {
      if (d) {
        const join = this.joinAt(this.cursor.x, this.cursor.y, d.extend?.atMouth ? d.extend.id : null);
        if (join) this.ring(ctx, join.x, join.y, "#f6c343");
      } else if (!this.hoverHandle) {
        const s = this.screen(this.cursor.x, this.cursor.y);
        const end = this.endAt(s.x, s.y);
        if (end) {
          const pts = riverPoints(this.host.scene.mirror.rivers.get(end.id)?.path);
          const i = end.atMouth ? pts.length / STRIDE - 1 : 0;
          this.ring(ctx, pts[i * 3], pts[i * 3 + 1], "#ffffff");
        }
      }
    }
  }

  private drawEdited(ctx: CanvasRenderingContext2D): void {
    const pts = this.points!;
    const zoom = this.zoom;
    const n = pts.length / STRIDE;
    if (n < 2) return;
    if (this.drag?.moved) this.fillWater(ctx, centerline(pts), 0.85);
    const samples = centerline(pts);
    this.strokeOutline(ctx, samples, HANDLE_ACTIVE, false);
    ctx.save();
    ctx.lineWidth = 1 / zoom;
    ctx.strokeStyle = INK;
    if (this.editable) {
      for (let i = 0; i + 1 < n; i++) {
        const mx = (pts[i * 3] + pts[i * 3 + 3]) / 2, my = (pts[i * 3 + 1] + pts[i * 3 + 4]) / 2;
        const hot = this.hoverHandle?.kind === "mid" && this.hoverHandle.index === i;
        this.dot(ctx, mx, my, hot ? "#ffd28a" : "#d8e4ef", 3.5);
      }
    }
    for (let i = 0; i < n; i++) {
      const hot = (this.hoverHandle?.kind === "point" && this.hoverHandle.index === i) || this.selected === i;
      this.dot(ctx, pts[i * 3], pts[i * 3 + 1], hot ? HANDLE_ACTIVE : HANDLE_FILL, this.selected === i ? 6 : i === n - 1 || i === 0 ? 5.5 : 4.5);
    }
    if (this.editable && this.selected >= 0 && this.selected < n) {
      const i = this.selected;
      const h = this.widthHandle(pts, i);
      const a = { x: pts[i * 3], y: pts[i * 3 + 1] - this.z(pts[i * 3], pts[i * 3 + 1]) };
      const b = { x: h.x, y: h.y - this.z(h.x, h.y) };
      ctx.setLineDash([3 / zoom, 3 / zoom]);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
      ctx.setLineDash([]);
      const hot = this.hoverHandle?.kind === "width" || this.drag?.handle.kind === "width";
      const r = 5 / zoom;
      ctx.beginPath();
      ctx.moveTo(b.x, b.y - r);
      ctx.lineTo(b.x + r, b.y);
      ctx.lineTo(b.x, b.y + r);
      ctx.lineTo(b.x - r, b.y);
      ctx.closePath();
      ctx.fillStyle = hot ? HANDLE_ACTIVE : "#bfe0f5";
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  }

  // The water outline around centerline samples, lifted onto the ground it lies on.
  private outlinePath(samples: number[]): Path2D | null {
    const ring = outline(samples, 1.5 / this.zoom);
    if (ring.length < 6) return null;
    const path = new Path2D();
    for (let i = 0; i < ring.length; i += 2) {
      const y = ring[i + 1] - this.z(ring[i], ring[i + 1]);
      if (i === 0) path.moveTo(ring[i], y); else path.lineTo(ring[i], y);
    }
    path.closePath();
    return path;
  }

  private fillWater(ctx: CanvasRenderingContext2D, samples: number[], alpha: number): void {
    const path = this.outlinePath(samples);
    if (!path) return;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.fillStyle = WATER;
    ctx.fill(path, "nonzero");
    ctx.globalAlpha = 1;
    ctx.strokeStyle = WATER_LINE;
    ctx.lineWidth = 1 / this.zoom;
    ctx.stroke(path);
    ctx.restore();
  }

  private strokeOutline(ctx: CanvasRenderingContext2D, samples: number[], color: string, dashed: boolean): void {
    const path = this.outlinePath(samples);
    if (!path) return;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.5 / this.zoom;
    if (dashed) ctx.setLineDash([5 / this.zoom, 4 / this.zoom]);
    ctx.stroke(path);
    ctx.restore();
  }

  private dot(ctx: CanvasRenderingContext2D, x: number, y: number, fill: string, radiusPx: number): void {
    const zoom = this.zoom;
    ctx.save();
    ctx.beginPath();
    ctx.arc(x, y - this.z(x, y), radiusPx / zoom, 0, Math.PI * 2);
    ctx.fillStyle = fill;
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1 / zoom;
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  private ring(ctx: CanvasRenderingContext2D, x: number, y: number, color: string): void {
    const zoom = this.zoom;
    ctx.save();
    ctx.beginPath();
    ctx.arc(x, y - this.z(x, y), 9 / zoom, 0, Math.PI * 2);
    ctx.strokeStyle = color;
    ctx.lineWidth = 2 / zoom;
    ctx.stroke();
    ctx.restore();
  }
}
