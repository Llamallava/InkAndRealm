// Walls and fences (InkAndRealm.Shared/Structures; the shape is drawn here, C# checks and stores it:
// Pages/Editor/Tools/EditorTools.cs, StructureTool). Everything is in true meters, and the preview is
// the real thing, drawn as the map will draw it.
//
// Drawing. Line mode: click corner after corner, or drag freehand. Clicking the first point again
// closes the ring; Enter or a double click ends an open line; Backspace takes back the last corner;
// Escape cancels. Shift keeps each run at a multiple of 15 degrees; typing a number then Enter puts
// the next corner exactly that many meters toward the cursor. Points snap to the corners and lines of
// other walls (hold Alt to place freely). Starting on the open end of a wall extends it, and ending
// on its other end closes it. Rectangle mode: drag corner to corner (Shift: a square). Circle mode:
// drag from the centre (made of arcs, about a corner each 35 m).
//
// Editing (the selected wall): drag a corner; drag a midpoint to add a corner there; Alt-drag a
// midpoint to bend that run into an arc; drag the wall itself to move it all; double-click or
// right-click a corner (or Delete with it chosen) to remove it. Clicking a corner or a run chooses it
// for the inspector. With a node kind chosen to place (towers, gatehouses, gates), clicking a wall
// puts one there, and clicking one of that kind again takes it away.

import { simplify } from "../shared/rivers";
import {
  closeShape, cloneShape, circlePoints, extendShape, insertVertex, moveShape, newShape, padShape, projectOnSegment,
  rectPoints, removeVertex, shapeJson,
} from "../shared/structureEdits";
import { paintDrawable, paintStructureShadows } from "../shared/structurePaint";
import { SkinSource, registrySkins } from "../shared/structureSkins";
import {
  BuiltStructure, Shape, arcOf, bulgeThrough, buildShape, nearestOnShape, parseShape, segmentCount,
  segmentLength,
} from "../shared/structures";
import { StructureStyle, evalExpr, structureStyle } from "../shared/structureStyles";
import { drawHandleDot, strokeWithHalo } from "./contrast";
import { drawLabel, strokeStructurePlan } from "./structureOverlay";
import { formatArea, formatLength, inputToMeters, inputUnit } from "../shared/units";
import { HANDLE_ACTIVE, HANDLE_FILL, INK, PointerInfo, Tool, ToolHost } from "./tools";

export interface StructureToolOptions {
  style: string;
  styleVersion: number;
  height: number;
  thickness: number;
  mode: "path" | "rect" | "circle";
  corners: string | null; // node kind put at each corner drawn (a tower kind), or none
  place: string | null;   // node kind a click on a wall places (towers, gatehouses, gates)
  editing: {
    id: string;
    data: string;
    style: string;
    styleVersion: number;
    seed: number;
    vertex: number | null;
    segment: number | null;
    locked: boolean;
  } | null;
}

const DRAG_PX = 4;
const SNAP_PX = 12;
const HANDLE_PX = 7;
const SPACING_PX = 4;
const FREEHAND_SIMPLIFY_PX = 4;
const MAX_POINTS = 1000; // StructureRules.MaxPoints
const MIN_MID_PX = 26;   // runs shorter than this on screen get no midpoint handle
const EXTEND_PX = 22;    // the "+" handles sit this far beyond an open wall's ends
const FREEHAND_CORNER = (25 * Math.PI) / 180;
const ANGLE_STEP = (15 * Math.PI) / 180;
const PREVIEW_ALPHA = 0.82;
const PLAN = "rgba(43, 58, 74, 0.55)";

type Pt = { x: number; y: number };
type Snap = Pt & { kind: "none" | "vertex" | "edge" | "angle" | "first" | "end" };

interface Extend { id: string; atEnd: boolean }

interface Drawing {
  pts: number[]; // ground x, y pairs
  freehand: boolean;
  extend: Extend | null;
  last: { sx: number; sy: number };
}

interface Box { x0: number; y0: number; x1: number; y1: number; dragged: boolean }

type Handle = { kind: "vertex" | "mid" | "extend"; index: number }; // extend: 0 the start, 1 the end

type Drag =
  | { kind: "vertex"; index: number; original: Shape; moved: boolean; inserted: boolean }
  | { kind: "mid"; index: number; original: Shape; startS: { sx: number; sy: number }; bend: boolean; moved: boolean }
  | { kind: "body"; original: Shape; from: Pt; startS: { sx: number; sy: number }; moved: boolean; segment: number };

// The footprint a node of this kind takes (its widest extent, m), for spacing towers apart.
function nodeSpan(style: StructureStyle, kind: string, h: number, t: number): number {
  const def = style.nodes.find((n) => n.kind === kind);
  if (!def) return 0;
  if (def.r !== undefined) return 2 * Math.max(t / 2 + 0.3, evalExpr(def.r, h, t, 4));
  return Math.max(evalExpr(def.w, h, t, 6), evalExpr(def.d, h, t, 6));
}

// Puts a node of `kind` at the given vertices, skipping any that would crowd a node already there.
export function addCorners(shape: Shape, style: StructureStyle, kind: string | null, vertices: number[]): void {
  if (!kind || !style.nodes.some((n) => n.kind === kind)) return;
  const span = nodeSpan(style, kind, shape.h, shape.t);
  const taken: Pt[] = [];
  shape.nodes.forEach((n, v) => { if (n) taken.push({ x: shape.pts[v * 2], y: shape.pts[v * 2 + 1] }); });
  for (const v of vertices) {
    if (shape.nodes[v]) continue;
    const x = shape.pts[v * 2], y = shape.pts[v * 2 + 1];
    if (taken.some((p) => Math.hypot(p.x - x, p.y - y) < span + 1)) continue;
    shape.nodes[v] = { k: kind };
    taken.push({ x, y });
  }
}

// Vertices of a polyline where it turns by more than `limit` (and its two ends, if open).
function cornersOf(pts: number[], closed: boolean, limit: number): number[] {
  const n = pts.length / 2, out: number[] = [];
  for (let i = 0; i < n; i++) {
    if (!closed && (i === 0 || i === n - 1)) { out.push(i); continue; }
    const a = (i - 1 + n) % n, b = (i + 1) % n;
    const d1 = Math.atan2(pts[i * 2 + 1] - pts[a * 2 + 1], pts[i * 2] - pts[a * 2]);
    const d2 = Math.atan2(pts[b * 2 + 1] - pts[i * 2 + 1], pts[b * 2] - pts[i * 2]);
    let turn = Math.abs(d2 - d1);
    if (turn > Math.PI) turn = Math.PI * 2 - turn;
    if (turn >= limit) out.push(i);
  }
  return out;
}

// ── The tool ─────────────────────────────────────────────────────────────────────

export class StructureTool implements Tool {
  readonly name = "structure";
  private drawing: Drawing | null = null;
  private box: Box | null = null;
  private press: { p: PointerInfo; at: Snap; extend: Extend | null; hit: string | null; hitSegment: number; adding: boolean } | null = null;
  private cursor: Pt | null = null;     // ground, raw
  private snapped: Snap | null = null;  // ground, snapped
  private typed = "";                   // a length being typed while drawing
  private hovered: string | null = null;
  private hoverHandle: Handle | null = null;
  private hoverEnd: Extend | null = null;
  private shape: Shape | null;          // the edited structure, as edited so far
  private vertex: number;
  private segment: number;
  private drag: Drag | null = null;
  private pending: { shape: Shape; style: StructureStyle; seed: number } | null = null;
  private hidden = false;
  private disposed = false;
  private previewKey = "";
  private previewBuilt: BuiltStructure | null = null;

  constructor(private readonly host: ToolHost, private readonly options: StructureToolOptions) {
    const editing = options.editing;
    this.shape = editing ? (() => { const s = parseShape(editing.data); return s ? padShape(s) : null; })() : null;
    this.vertex = editing?.vertex ?? -1;
    this.segment = editing?.segment ?? -1;
  }

  private get zoom(): number { return this.host.camera.zoom; }

  private z(x: number, y: number): number { return this.host.scene.heightAt(x, y); }
  // Lengths in the map's units; a typed length is in them too.
  private get units(): string | undefined { return this.host.scene.settings?.units; }
  private len(m: number): string { return formatLength(m, this.units); }
  private typedMeters(): number { return inputToMeters(parseFloat(this.typed), this.units); }

  private screen(x: number, y: number): Pt { return this.host.camera.toScreen(x, y - this.z(x, y)); }

  private get editable(): boolean {
    return !!this.shape && !!this.options.editing && !this.options.editing.locked && !this.host.readOnly;
  }

  private get drawStyle(): StructureStyle { return structureStyle(this.options.style, this.options.styleVersion); }

  private get editStyle(): StructureStyle {
    const e = this.options.editing;
    return e ? structureStyle(e.style, e.styleVersion) : this.drawStyle;
  }

  private get h(): number {
    const r = this.drawStyle.height;
    return Math.max(r.min, Math.min(r.max, this.options.height || r.default));
  }

  private get t(): number {
    const r = this.drawStyle.thickness;
    return Math.max(r.min, Math.min(r.max, this.options.thickness || r.default));
  }

  // Structures a pointer may act on (visible, unlocked layers), as built.
  private *selectable(): Iterable<BuiltStructure> {
    const scene = this.host.scene;
    for (const st of scene.mirror.structures.values()) {
      if (!scene.isSelectable(st.layerId)) continue;
      const b = scene.structures.get(st.id);
      if (b) yield b;
    }
  }

  // ── Snapping ──────────────────────────────────────────────────────────────────

  // Where a pointer lands: on a corner or line of a wall, at a 15-degree step from `from` (Shift), or
  // where it is. `skip`: the edited wall's vertex being dragged (its live shape stands in for it).
  private snap(p: PointerInfo, from: Pt | null, skip: number | null = null): Snap {
    const g = p.ground();
    if (p.alt) return { x: g.x, y: g.y, kind: "none" };
    const editId = this.options.editing?.id ?? null;
    let best: Snap | null = null;
    let bestD = SNAP_PX;
    const tryVertex = (x: number, y: number, kind: Snap["kind"]) => {
      const s = this.screen(x, y);
      const d = Math.hypot(s.x - p.sx, s.y - p.sy);
      if (d < bestD) { bestD = d; best = { x, y, kind }; }
    };
    const d = this.drawing;
    if (d && !d.freehand && d.pts.length >= 6) tryVertex(d.pts[0], d.pts[1], "first");
    if (d && d.extend) {
      const other = this.otherEnd(d.extend);
      if (other) tryVertex(other.x, other.y, "end");
    }
    const tol = SNAP_PX / this.zoom;
    const gy = g.y - this.z(g.x, g.y);
    for (const b of this.selectable()) {
      if (b.id === editId && this.shape) continue;
      const [x0, y0, x1, y1] = b.bounds;
      if (g.x < x0 - tol || g.x > x1 + tol || gy < y0 - tol || gy > y1 + tol) continue;
      const pts = b.shape.pts;
      for (let i = 0; i < pts.length; i += 2) tryVertex(pts[i], pts[i + 1], "vertex");
    }
    if (this.shape) {
      const pts = this.shape.pts;
      for (let i = 0; i < pts.length / 2; i++) if (i !== skip) tryVertex(pts[i * 2], pts[i * 2 + 1], "vertex");
    }
    if (best) return best;
    if (p.shift && from) {
      const dx = g.x - from.x, dy = g.y - from.y;
      const ang = Math.round(Math.atan2(dy, dx) / ANGLE_STEP) * ANGLE_STEP;
      const len = dx * Math.cos(ang) + dy * Math.sin(ang);
      return { x: from.x + Math.cos(ang) * len, y: from.y + Math.sin(ang) * len, kind: "angle" };
    }
    // Onto a wall's line (its centre).
    let edge: Snap | null = null;
    let edgeD = tol;
    for (const b of this.selectable()) {
      if (b.id === editId && this.shape) continue;
      const [x0, y0, x1, y1] = b.bounds;
      if (g.x < x0 - tol || g.x > x1 + tol || gy < y0 - tol || gy > y1 + tol) continue;
      const n = nearestOnShape(b.shape, g.x, g.y);
      if (n && n.dist < edgeD) { edgeD = n.dist; edge = { x: n.x, y: n.y, kind: "edge" }; }
    }
    return edge ?? { x: g.x, y: g.y, kind: "none" };
  }

  // An open end of a selectable wall under a screen point.
  private endAt(sx: number, sy: number): Extend | null {
    let best: Extend | null = null;
    let bestD = SNAP_PX;
    for (const b of this.selectable()) {
      const shape = b.id === this.options.editing?.id && this.shape ? this.shape : b.shape;
      const n = shape.pts.length / 2;
      if (shape.closed || n < 2) continue;
      for (const atEnd of [false, true]) {
        const i = atEnd ? n - 1 : 0;
        const s = this.screen(shape.pts[i * 2], shape.pts[i * 2 + 1]);
        const d = Math.hypot(s.x - sx, s.y - sy);
        if (d < bestD) { bestD = d; best = { id: b.id, atEnd }; }
      }
    }
    return best;
  }

  private shapeOf(id: string): Shape | null {
    if (id === this.options.editing?.id && this.shape) return this.shape;
    const st = this.host.scene.mirror.structures.get(id);
    const s = st ? parseShape(st.data) : null;
    return s ? padShape(s) : null;
  }

  private endPoint(e: Extend): Pt | null {
    const s = this.shapeOf(e.id);
    if (!s) return null;
    const i = e.atEnd ? s.pts.length / 2 - 1 : 0;
    return { x: s.pts[i * 2], y: s.pts[i * 2 + 1] };
  }

  private otherEnd(e: Extend): Pt | null {
    const s = this.shapeOf(e.id);
    if (!s || s.pts.length / 2 < 2) return null;
    return this.endPoint({ id: e.id, atEnd: !e.atEnd });
  }

  // ── Handles of the edited wall ────────────────────────────────────────────────

  private midOf(shape: Shape, seg: number): Pt {
    const n = shape.pts.length / 2, j = (seg + 1) % n;
    const ax = shape.pts[seg * 2], ay = shape.pts[seg * 2 + 1], bx = shape.pts[j * 2], by = shape.pts[j * 2 + 1];
    const a = arcOf(ax, ay, bx, by, shape.bulge[seg] ?? 0);
    return a ? { x: a.mx, y: a.my } : { x: (ax + bx) / 2, y: (ay + by) / 2 };
  }

  private showsMid(shape: Shape, seg: number): boolean {
    return segmentLength(shape, seg) * this.zoom >= MIN_MID_PX;
  }

  // Where the "+" handle beyond an open wall's start (0) or end (1) is, on screen.
  private extendHandle(shape: Shape, which: number): Pt | null {
    const n = shape.pts.length / 2;
    if (shape.closed || n < 2) return null;
    const i = which === 1 ? n - 1 : 0, j = which === 1 ? n - 2 : 1;
    const a = this.screen(shape.pts[i * 2], shape.pts[i * 2 + 1]), b = this.screen(shape.pts[j * 2], shape.pts[j * 2 + 1]);
    const len = Math.hypot(a.x - b.x, a.y - b.y) || 1;
    return { x: a.x + ((a.x - b.x) / len) * EXTEND_PX, y: a.y + ((a.y - b.y) / len) * EXTEND_PX };
  }

  private handleAt(sx: number, sy: number): Handle | null {
    const shape = this.shape;
    if (!shape) return null;
    const n = shape.pts.length / 2;
    if (!this.options.place) {
      for (const which of [0, 1]) {
        const e = this.extendHandle(shape, which);
        if (e && Math.hypot(e.x - sx, e.y - sy) <= HANDLE_PX) return { kind: "extend", index: which };
      }
    }
    for (let i = 0; i < n; i++) {
      const s = this.screen(shape.pts[i * 2], shape.pts[i * 2 + 1]);
      if (Math.hypot(s.x - sx, s.y - sy) <= HANDLE_PX) return { kind: "vertex", index: i };
    }
    const segs = segmentCount(shape);
    for (let i = 0; i < segs; i++) {
      if (!this.showsMid(shape, i)) continue;
      const m = this.midOf(shape, i);
      const s = this.screen(m.x, m.y);
      if (Math.hypot(s.x - sx, s.y - sy) <= HANDLE_PX - 1) return { kind: "mid", index: i };
    }
    return null;
  }

  // The edited wall under a pointer: its drawn body or its plan line.
  private onEdited(p: PointerInfo): number {
    const shape = this.shape, id = this.options.editing?.id;
    if (!shape || !id) return -1;
    const hit = this.host.scene.structureAt(p.wx, p.wy, 3 / this.zoom);
    const g = p.ground();
    const near = nearestOnShape(shape, g.x, g.y);
    if (hit?.built.id === id) return near?.seg ?? 0;
    if (near && near.dist <= Math.max(shape.t / 2, 5 / this.zoom)) return near.seg;
    return -1;
  }

  // ── Input ─────────────────────────────────────────────────────────────────────

  down(p: PointerInfo): boolean {
    if (p.button === 2) {
      if (this.drawing && !this.drawing.freehand) { this.removeLast(); return true; }
      if (this.box) { this.box = null; this.host.invalidateOverlay(); return true; }
      const handle = this.editable ? this.handleAt(p.sx, p.sy) : null;
      if (handle?.kind === "vertex") { this.deleteVertex(handle.index); return true; }
      return false;
    }
    if (p.button !== 0) return false;
    if (this.host.readOnly) return false;

    // Second click of a click-click rectangle or circle.
    if (this.box && !this.box.dragged) {
      const at = this.snap(p, null);
      this.box.x1 = at.x; this.box.y1 = at.y;
      this.finishBox(p.shift);
      return true;
    }

    if (this.drawing && !this.drawing.freehand) {
      const last = this.lastPoint();
      this.press = { p, at: this.snap(p, last), extend: null, hit: null, hitSegment: -1, adding: true };
      return true;
    }

    if (this.editable) {
      const handle = this.handleAt(p.sx, p.sy);
      if (handle?.kind === "extend") {
        // Continue the wall from that end: click on for corners, or drag on freehand.
        const extend = { id: this.options.editing!.id, atEnd: handle.index === 1 };
        const from = this.endPoint(extend)!;
        this.press = { p, at: { ...from, kind: "end" }, extend, hit: null, hitSegment: -1, adding: false };
        return true;
      }
      if (handle) {
        if (this.options.place) {
          // In placing mode a corner click places on it (handled on release).
        } else if (handle.kind === "vertex" && p.detail >= 2) {
          this.deleteVertex(handle.index);
          return true;
        } else {
          const original = cloneShape(this.shape!);
          this.drag = handle.kind === "vertex"
            ? { kind: "vertex", index: handle.index, original, moved: false, inserted: false }
            : { kind: "mid", index: handle.index, original, startS: { sx: p.sx, sy: p.sy }, bend: p.alt, moved: false };
          this.host.invalidateOverlay();
          return true;
        }
      }
      if (!this.options.place && this.options.mode === "path") {
        const end = this.endAt(p.sx, p.sy);
        if (!end) {
          const seg = this.onEdited(p);
          if (seg >= 0) {
            const g = p.ground();
            this.drag = { kind: "body", original: cloneShape(this.shape!), from: { x: g.x, y: g.y }, startS: { sx: p.sx, sy: p.sy }, moved: false, segment: seg };
            return true;
          }
        }
      } else if (!this.options.place) {
        const seg = this.onEdited(p);
        if (seg >= 0) {
          const g = p.ground();
          this.drag = { kind: "body", original: cloneShape(this.shape!), from: { x: g.x, y: g.y }, startS: { sx: p.sx, sy: p.sy }, moved: false, segment: seg };
          return true;
        }
      }
    }

    const hit = this.host.scene.structureAt(p.wx, p.wy, 3 / this.zoom);
    const extend = this.options.mode === "path" && !this.options.place ? this.endAt(p.sx, p.sy) : null;
    this.press = {
      p, at: extend ? { ...(this.endPoint(extend) ?? p.ground()), kind: "end" } : this.snap(p, null), extend,
      hit: hit?.built.id ?? null, hitSegment: hit?.drawable.segment ?? -1, adding: false,
    };
    return true;
  }

  move(p: PointerInfo): void {
    const g = p.ground();
    this.cursor = { x: g.x, y: g.y };

    if (this.drag) { this.moveDrag(p); return; }

    if (this.box) {
      const at = this.snap(p, null);
      this.box.x1 = at.x; this.box.y1 = at.y;
      this.snapped = at;
      this.host.invalidateOverlay();
      return;
    }

    const press = this.press;
    if (press && !press.adding && Math.hypot(p.sx - press.p.sx, p.sy - press.p.sy) >= DRAG_PX && !this.options.place) {
      this.press = null;
      if (this.options.mode === "path") {
        this.drawing = { pts: [press.at.x, press.at.y], freehand: true, extend: press.extend, last: { sx: press.p.sx, sy: press.p.sy } };
      } else {
        this.box = { x0: press.at.x, y0: press.at.y, x1: press.at.x, y1: press.at.y, dragged: true };
      }
    }

    const d = this.drawing;
    if (d && d.freehand) {
      const camera = this.host.camera;
      for (const c of p.coalesced.length > 0 ? p.coalesced : [{ wx: p.wx, wy: p.wy }]) {
        const s = camera.toScreen(c.wx, c.wy);
        if (Math.hypot(s.x - d.last.sx, s.y - d.last.sy) < SPACING_PX) continue;
        d.last = { sx: s.x, sy: s.y };
        const cg = this.host.pick(c.wx, c.wy);
        d.pts.push(cg.x, cg.y);
      }
    } else if (d) {
      this.snapped = this.snap(p, this.lastPoint());
    }
    this.host.invalidateOverlay();
  }

  private moveDrag(p: PointerInfo): void {
    const drag = this.drag!;
    const shape = this.shape!;
    if (drag.kind === "vertex") {
      const n = shape.pts.length / 2, i = drag.index;
      const prev = i > 0 || shape.closed ? (i - 1 + n) % n : -1;
      const from = prev >= 0 ? { x: shape.pts[prev * 2], y: shape.pts[prev * 2 + 1] } : null;
      const at = this.snap(p, from, i);
      shape.pts[i * 2] = at.x;
      shape.pts[i * 2 + 1] = at.y;
      this.snapped = at;
      drag.moved = true;
      this.hide();
    } else if (drag.kind === "mid") {
      if (!drag.moved && Math.hypot(p.sx - drag.startS.sx, p.sy - drag.startS.sy) < DRAG_PX) return;
      const g = p.ground();
      if (drag.bend || p.alt) {
        const n = shape.pts.length / 2, i = drag.index, j = (i + 1) % n;
        shape.bulge[i] = bulgeThrough(shape.pts[i * 2], shape.pts[i * 2 + 1], shape.pts[j * 2], shape.pts[j * 2 + 1], g.x, g.y);
        drag.moved = true;
      } else {
        // Becomes a new corner, dragged from here on.
        const inserted = insertVertex(shape, drag.index, g.x, g.y);
        this.shape = inserted;
        this.drag = { kind: "vertex", index: drag.index + 1, original: drag.original, moved: true, inserted: true };
        this.moveDrag(p);
        return;
      }
      this.hide();
    } else {
      if (!drag.moved && Math.hypot(p.sx - drag.startS.sx, p.sy - drag.startS.sy) < DRAG_PX) return;
      const g = p.ground();
      this.shape = moveShape(drag.original, g.x - drag.from.x, g.y - drag.from.y);
      drag.moved = true;
      this.hide();
    }
    this.host.invalidateOverlay();
  }

  up(p: PointerInfo): void {
    if (this.drag) { this.endDrag(); return; }

    if (this.box) {
      if (this.box.dragged) this.finishBox(p.shift);
      return;
    }

    if (this.drawing?.freehand) { this.finishLine(false); return; }

    const press = this.press;
    this.press = null;
    if (!press) return;

    if (press.adding) {
      const d = this.drawing!;
      if (p.detail >= 2) { this.finishLine(false); return; }
      if (press.at.kind === "first") { this.finishLine(true); return; }
      if (press.at.kind === "end" && d.extend) { d.pts.push(press.at.x, press.at.y); this.finishLine(false, true); return; }
      d.pts.push(press.at.x, press.at.y);
      this.typed = "";
      this.host.invalidateOverlay();
      return;
    }

    if (this.options.place) {
      this.placeNode(press.p);
      return;
    }

    if (press.extend) {
      this.drawing = { pts: [press.at.x, press.at.y], freehand: false, extend: press.extend, last: { sx: press.p.sx, sy: press.p.sy } };
      this.host.invalidateOverlay();
      return;
    }
    if (press.hit && press.hit !== this.options.editing?.id) {
      void this.host.emit({ type: "click", x: press.at.x, y: press.at.y, hitId: press.hit, hitKind: "structure" });
      return;
    }
    if (this.shape) {
      // Clicking away from the edited wall lets it go (the next click starts a new one).
      void this.host.emit({ type: "click", x: press.at.x, y: press.at.y, hitId: null, hitKind: null });
      return;
    }
    if (this.options.mode === "path") {
      this.drawing = { pts: [press.at.x, press.at.y], freehand: false, extend: null, last: { sx: press.p.sx, sy: press.p.sy } };
    } else {
      this.box = { x0: press.at.x, y0: press.at.y, x1: press.at.x, y1: press.at.y, dragged: false };
    }
    this.host.invalidateOverlay();
  }

  private endDrag(): void {
    const drag = this.drag!;
    this.drag = null;
    if (!drag.moved) {
      if (drag.kind === "vertex") {
        this.vertex = drag.index;
        this.segment = -1;
        void this.host.emit({ type: "vertex", index: drag.index });
      } else {
        this.segment = drag.kind === "mid" ? drag.index : drag.segment;
        this.vertex = -1;
        void this.host.emit({ type: "segment", index: this.segment });
      }
      this.host.invalidateOverlay();
      return;
    }
    if (drag.kind === "vertex") { this.vertex = drag.index; this.segment = -1; }
    if (drag.kind === "mid") { this.segment = drag.index; this.vertex = -1; }
    this.sendEdit();
  }

  hover(p: PointerInfo | null): void {
    if (!p) {
      this.cursor = null;
      this.snapped = null;
      this.hovered = null;
      this.hoverHandle = null;
      this.hoverEnd = null;
      this.host.invalidateOverlay();
      return;
    }
    const g = p.ground();
    this.cursor = { x: g.x, y: g.y };
    const busy = !!(this.drawing || this.box);
    this.hoverHandle = this.editable && !busy ? this.handleAt(p.sx, p.sy) : null;
    this.hoverEnd = !busy && !this.hoverHandle && this.options.mode === "path" && !this.options.place ? this.endAt(p.sx, p.sy) : null;
    const hit = busy ? null : this.host.scene.structureAt(p.wx, p.wy, 3 / this.zoom);
    this.hovered = hit?.built.id ?? null;
    if (this.drawing && !this.drawing.freehand) this.snapped = this.snap(p, this.lastPoint());
    else if (this.box) this.snapped = this.snap(p, null);
    else this.snapped = busy || this.hoverHandle || this.hoverEnd || this.options.place ? null : this.snap(p, null);
    const onEdited = this.editable && !busy && !this.hoverHandle && !this.hoverEnd && this.onEdited(p) >= 0;
    this.host.setCursor(
      this.options.place ? (this.hovered ? "copy" : "default")
        : this.hoverHandle?.kind === "extend" ? "copy"
        : this.hoverHandle ? "grab"
          : this.hoverEnd ? "copy"
            : onEdited ? "move"
              : this.hovered && this.hovered !== this.options.editing?.id ? "pointer"
                : "crosshair");
    this.host.invalidateOverlay();
  }

  key(e: KeyboardEvent): boolean {
    if (this.drag && e.key === "Escape") {
      this.shape = this.drag.original;
      this.drag = null;
      this.unhide();
      this.host.invalidateOverlay();
      return true;
    }
    if (this.box) {
      if (e.key === "Escape") { this.box = null; this.host.invalidateOverlay(); return true; }
      return false;
    }
    if (this.drawing) {
      if (!this.drawing.freehand && /^[0-9.]$/.test(e.key)) {
        if (e.key !== "." || !this.typed.includes(".")) this.typed += e.key;
        this.host.invalidateOverlay();
        return true;
      }
      switch (e.key) {
        case "Escape":
          if (this.typed) { this.typed = ""; this.host.invalidateOverlay(); return true; }
          this.cancel();
          return true;
        case "Enter":
          if (this.typed) this.placeTyped();
          else this.finishLine(false);
          return true;
        case "Backspace":
          if (this.typed) { this.typed = this.typed.slice(0, -1); this.host.invalidateOverlay(); return true; }
          this.removeLast();
          return true;
        default:
          return false;
      }
    }
    if (this.editable && this.vertex >= 0 && (e.key === "Delete" || e.key === "Backspace")) {
      this.deleteVertex(this.vertex);
      return true;
    }
    return false;
  }

  cancel(): void {
    if (this.drag) { this.shape = this.drag.original; this.unhide(); }
    this.drag = null;
    this.drawing = null;
    this.box = null;
    this.press = null;
    this.typed = "";
    this.host.invalidateOverlay();
  }

  dispose(): void {
    this.disposed = true;
    if (this.hidden && !this.pending) this.host.setDragHidden([]);
  }

  private hide(): void {
    const id = this.options.editing?.id;
    if (!id || this.hidden) return;
    this.hidden = true;
    this.host.setDragHidden([id]);
  }

  private unhide(): void {
    if (!this.hidden) return;
    this.hidden = false;
    this.host.setDragHidden([]);
  }

  private lastPoint(): Pt | null {
    const d = this.drawing;
    if (!d || d.pts.length < 2) return null;
    return { x: d.pts[d.pts.length - 2], y: d.pts[d.pts.length - 1] };
  }

  private removeLast(): void {
    const d = this.drawing;
    if (!d) return;
    if (d.pts.length > 2) d.pts.length -= 2;
    else this.drawing = null;
    this.host.invalidateOverlay();
  }

  // The next corner exactly the typed length (in the map's units) from the last one, toward the
  // (snapped) cursor.
  private placeTyped(): void {
    const d = this.drawing, last = this.lastPoint();
    const len = this.typedMeters();
    this.typed = "";
    const toward = this.snapped ?? this.cursor;
    if (!d || !last || !toward || !(len > 0)) { this.host.invalidateOverlay(); return; }
    let dx = toward.x - last.x, dy = toward.y - last.y;
    const l = Math.hypot(dx, dy);
    if (l < 1e-9) { dx = 1; dy = 0; } else { dx /= l; dy /= l; }
    d.pts.push(last.x + dx * len, last.y + dy * len);
    this.host.invalidateOverlay();
  }

  // ── Building shapes ───────────────────────────────────────────────────────────

  private finishLine(close: boolean, joinedEnd = false): void {
    const d = this.drawing;
    this.drawing = null;
    this.press = null;
    this.typed = "";
    this.host.invalidateOverlay();
    if (!d) return;
    let pts = d.freehand ? simplify(d.pts, FREEHAND_SIMPLIFY_PX / this.zoom) : d.pts.slice();
    for (let tol = FREEHAND_SIMPLIFY_PX * 2; pts.length / 2 > MAX_POINTS; tol *= 2) pts = simplify(pts, tol / this.zoom);
    pts = dedupe(pts);
    if (pts.length < 4) return;
    let length = 0;
    for (let i = 2; i < pts.length; i += 2) length += Math.hypot(pts[i] - pts[i - 2], pts[i + 1] - pts[i - 1]);
    if (length * this.zoom < 6) return; // a twitch, not a wall

    if (d.extend) {
      const base = this.shapeOf(d.extend.id);
      if (!base || base.closed) return;
      const st = this.host.scene.mirror.structures.get(d.extend.id);
      const style = st ? structureStyle(st.style, st.styleVersion) : this.drawStyle;
      const oldN = base.pts.length / 2;
      // A freehand stroke that ends near the other end closes the wall too.
      const other = this.otherEnd(d.extend);
      let closing = joinedEnd;
      if (!closing && other) {
        const s = this.screen(pts[pts.length - 2], pts[pts.length - 1]), o = this.screen(other.x, other.y);
        closing = Math.hypot(s.x - o.x, s.y - o.y) <= SNAP_PX && oldN + pts.length / 2 - 1 >= 3;
      }
      if (closing) pts = pts.slice(0, -2);
      let shape = extendShape(base, d.extend.atEnd, pts, null);
      const added = pts.length / 2 - 1;
      const newVerts = d.extend.atEnd ? range(oldN, oldN + added) : range(0, added);
      const eligible = d.freehand ? newVerts.filter((v) => cornersOf(shape.pts, false, FREEHAND_CORNER).includes(v)) : newVerts;
      addCorners(shape, style, this.options.corners, eligible);
      if (closing) shape = closeShape(shape);
      this.submit(d.extend.id, shape, style, null, null);
      return;
    }

    if (close && pts.length >= 6) {
      // The closing click lands on the first point; dedupe dropped any repeat of it.
      const n = pts.length / 2;
      if (Math.hypot(pts[0] - pts[(n - 1) * 2], pts[1] - pts[(n - 1) * 2 + 1]) < 1e-6) pts = pts.slice(0, -2);
    }
    const closed = close && pts.length >= 6;
    const shape = newShape(pts, closed, this.h, this.t);
    const vertices = d.freehand ? cornersOf(pts, closed, FREEHAND_CORNER) : range(0, pts.length / 2);
    addCorners(shape, this.drawStyle, this.options.corners, vertices);
    this.submit(null, shape, this.drawStyle, null, null);
  }

  private boxShape(square: boolean): Shape | null {
    const b = this.box;
    if (!b) return null;
    if (this.options.mode === "circle") {
      const r = Math.hypot(b.x1 - b.x0, b.y1 - b.y0);
      if (r * this.zoom < 4 || r < 1) return null;
      const c = circlePoints(b.x0, b.y0, r);
      const shape = newShape(c.pts, true, this.h, this.t, c.bulge);
      addCorners(shape, this.drawStyle, this.options.corners, range(0, c.pts.length / 2));
      return shape;
    }
    let x1 = b.x1, y1 = b.y1;
    if (square) {
      const s = Math.max(Math.abs(x1 - b.x0), Math.abs(y1 - b.y0));
      x1 = b.x0 + Math.sign(x1 - b.x0 || 1) * s;
      y1 = b.y0 + Math.sign(y1 - b.y0 || 1) * s;
    }
    if (Math.abs(x1 - b.x0) * this.zoom < 4 || Math.abs(y1 - b.y0) * this.zoom < 4) return null;
    if (Math.abs(x1 - b.x0) < 0.5 || Math.abs(y1 - b.y0) < 0.5) return null;
    const shape = newShape(rectPoints(b.x0, b.y0, x1, y1), true, this.h, this.t);
    addCorners(shape, this.drawStyle, this.options.corners, [0, 1, 2, 3]);
    return shape;
  }

  private finishBox(square: boolean): void {
    const shape = this.boxShape(square);
    this.box = null;
    this.host.invalidateOverlay();
    if (shape) this.submit(null, shape, this.drawStyle, null, null);
  }

  // Placing mode: a node of the chosen kind where the click met a wall (a corner near it, or a new
  // corner on the run). The same kind again takes it away.
  private placeNode(p: PointerInfo): void {
    const kind = this.options.place!;
    const editId = this.options.editing?.id ?? null;
    const hit = this.host.scene.structureAt(p.wx, p.wy, 4 / this.zoom);
    let id = hit?.built.id ?? null;
    let shape: Shape | null = null;
    if (editId && this.shape && (id === editId || (!id && this.onEdited(p) >= 0))) { id = editId; shape = cloneShape(this.shape); }
    if (!id) { void this.host.emit({ type: "notice", message: "Click a wall or fence to put it there." }); return; }
    if (!shape) shape = this.shapeOf(id);
    const st = this.host.scene.mirror.structures.get(id);
    if (!shape || !st) return;
    if (this.host.scene.mirror.isLayerLocked(st.layerId)) return;
    const style = structureStyle(st.style, st.styleVersion);
    const def = style.nodes.find((n) => n.kind === kind);
    if (!def) {
      void this.host.emit({ type: "notice", message: `${style.name} has no ${kind.replace("-", " ")}.` });
      return;
    }
    // A node already there (a corner within reach, or the node under the click).
    const n = shape.pts.length / 2;
    let v = -1;
    if (hit && hit.built.id === id && hit.drawable.vertex >= 0) v = hit.drawable.vertex;
    if (v < 0) {
      for (let i = 0; i < n; i++) {
        const s = this.screen(shape.pts[i * 2], shape.pts[i * 2 + 1]);
        if (Math.hypot(s.x - p.sx, s.y - p.sy) <= HANDLE_PX + 3) { v = i; break; }
      }
    }
    if (v >= 0) {
      const had = shape.nodes[v];
      if (had && had.k === kind) {
        shape.nodes[v] = null;
        if (def.kind === "gate" || def.kind === "gatehouse") v = this.dropStraightVertex(shape, v);
      } else {
        if ((def.kind === "gate") && !shape.closed && (v === 0 || v === n - 1)) {
          void this.host.emit({ type: "notice", message: "A gate needs wall on both sides. Put it along the run." });
          return;
        }
        shape.nodes[v] = { k: kind };
      }
      this.submit(id, shape, style, v >= 0 && v < shape.pts.length / 2 ? v : null, null);
      return;
    }
    const g = p.ground();
    const near = nearestOnShape(shape, g.x, g.y);
    if (!near) return;
    const on = projectOnSegment(shape, near.seg, g.x, g.y);
    const next = insertVertex(shape, near.seg, on.x, on.y, { k: kind });
    this.submit(id, next, style, near.seg + 1, null);
  }

  // A corner that only held a gate, on a straight run, goes away with it. Returns the vertex chosen after.
  private dropStraightVertex(shape: Shape, v: number): number {
    const n = shape.pts.length / 2;
    if (!shape.closed && (v === 0 || v === n - 1)) return v;
    const a = (v - 1 + n) % n;
    if ((shape.bulge[a] ?? 0) !== 0 || (shape.bulge[v] ?? 0) !== 0) return v;
    const turns = cornersOf(shape.pts, shape.closed, (2 * Math.PI) / 180);
    if (turns.includes(v)) return v;
    const removed = removeVertex(shape, v);
    if (!removed) return v;
    Object.assign(shape, removed);
    return -1;
  }

  private deleteVertex(index: number): void {
    const shape = this.shape;
    if (!shape || !this.editable) return;
    const next = removeVertex(shape, index);
    if (!next) {
      void this.host.emit({ type: "notice", message: shape.closed ? "A closed wall needs at least three corners. Delete the wall instead." : "A wall needs at least two points. Delete the wall instead." });
      return;
    }
    this.shape = next;
    this.vertex = -1;
    this.sendEdit();
  }

  private sendEdit(): void {
    const editing = this.options.editing;
    if (!editing || !this.shape) return;
    this.submit(editing.id, this.shape, this.editStyle, this.vertex >= 0 ? this.vertex : null, this.segment >= 0 ? this.segment : null);
  }

  private submit(id: string | null, shape: Shape, style: StructureStyle, vertex: number | null, segment: number | null): void {
    const seed = id ? this.host.scene.mirror.structures.get(id)?.seed ?? 1 : 1;
    const pending = { shape, style, seed };
    this.pending = pending;
    if (id) {
      this.host.setDragHidden([id]);
      this.hidden = true;
    }
    this.host.invalidateOverlay();
    void this.host.emit({ type: "structure", id, op: id ? "edit" : "draw", data: shapeJson(shape), vertex, segment })
      .then(() => this.host.afterTiles())
      .finally(() => {
        if (this.pending === pending) this.pending = null;
        if (id && (this.disposed || !this.drag)) { this.hidden = false; this.host.setDragHidden([]); }
        this.host.invalidateOverlay();
      });
  }

  // ── Drawing ───────────────────────────────────────────────────────────────────

  private skins: SkinSource | null = null;

  private paintShape(ctx: CanvasRenderingContext2D, shape: Shape, style: StructureStyle, seed: number, alpha: number): void {
    const key = `${style.id}@${style.version}|${shapeJson(shape)}|${this.host.scene.mirror.elevationVersion}`;
    if (key !== this.previewKey) {
      this.previewKey = key;
      this.previewBuilt = buildShape("preview", "", shape, style, { ground: (x, y) => this.z(x, y) });
    }
    const built = this.previewBuilt;
    if (!built) return;
    ctx.save();
    ctx.globalAlpha = alpha;
    paintStructureShadows(ctx, built.drawables);
    const k = this.host.camera.k;
    this.skins ??= registrySkins(this.host.scene.registry, (url) => this.host.images.get(url));
    for (const d of built.drawables.slice().sort((a, b) => a.key - b.key)) paintDrawable(ctx, d, k, seed, this.skins);
    ctx.restore();
  }

  draw(ctx: CanvasRenderingContext2D): void {
    const zoom = this.zoom;
    const scene = this.host.scene;
    // An extension or drag that ended without an edit (cancelled, too short) shows the wall again.
    if (this.hidden && !this.drag && !this.pending && this.drawing?.extend?.id !== this.options.editing?.id) this.unhide();

    if (this.pending && !this.drag) this.paintShape(ctx, this.pending.shape, this.pending.style, this.pending.seed, 1);

    if (this.hovered && this.hovered !== this.options.editing?.id) {
      const b = scene.structures.get(this.hovered);
      if (b) strokeStructurePlan(ctx, scene, b.shape, "#ffffff", zoom, [5, 4]);
    }

    if (this.shape) this.drawEdited(ctx);

    // The line being drawn, as the wall it will be.
    const d = this.drawing;
    if (d) {
      const pts = d.pts.slice();
      const cur = this.snapped ?? this.cursor;
      if (!d.freehand && cur) {
        const typed = this.typedPoint();
        if (typed) pts.push(typed.x, typed.y); else pts.push(cur.x, cur.y);
      }
      const clean = dedupe(pts);
      if (clean.length >= 4) {
        const closing = !d.freehand && this.snapped?.kind === "first";
        const draft = this.draftShape(d, clean, closing);
        if (draft) this.paintShape(ctx, draft.shape, draft.style, draft.seed, PREVIEW_ALPHA);
        // The plan line and the length of the run being drawn.
        const plan = newShape(closing ? clean.slice(0, -2) : clean, closing && clean.length >= 8, 1, 1);
        strokeStructurePlan(ctx, scene, plan, PLAN, zoom, [4, 3], 1);
        if (!d.freehand && clean.length >= 4) {
          const n = clean.length / 2;
          const ax = clean[(n - 2) * 2], ay = clean[(n - 2) * 2 + 1], bx = clean[(n - 1) * 2], by = clean[(n - 1) * 2 + 1];
          const run = Math.hypot(bx - ax, by - ay);
          const mx = (ax + bx) / 2, my = (ay + by) / 2;
          drawLabel(ctx, mx, my - this.z(mx, my), this.typed ? `${this.typed} ${inputUnit(this.units)}` : this.len(run), zoom, 14);
          const total = lineLength(clean);
          if (n > 2) drawLabel(ctx, bx, by - this.z(bx, by), `total ${this.len(total)}`, zoom, 30);
        }
      }
      if (!d.freehand) for (let i = 0; i < d.pts.length; i += 2) this.dot(ctx, d.pts[i], d.pts[i + 1], i === 0 ? HANDLE_ACTIVE : HANDLE_FILL, 4.5);
    }

    // A rectangle or circle being dragged out.
    if (this.box) {
      const shape = this.boxShape(false);
      if (shape) {
        this.paintShape(ctx, shape, this.drawStyle, 1, PREVIEW_ALPHA);
        strokeStructurePlan(ctx, scene, shape, PLAN, zoom, [4, 3], 1);
        const b = this.box;
        if (this.options.mode === "circle") {
          const r = Math.hypot(b.x1 - b.x0, b.y1 - b.y0);
          drawLabel(ctx, b.x0, b.y0 - this.z(b.x0, b.y0), `r ${this.len(r)} · ${this.len(2 * Math.PI * r)} round`, zoom);
        } else {
          const w = Math.abs(shape.pts[2] - shape.pts[0]), h = Math.abs(shape.pts[5] - shape.pts[3]);
          const cx = (shape.pts[0] + shape.pts[4]) / 2, cy = (shape.pts[1] + shape.pts[5]) / 2;
          drawLabel(ctx, cx, cy - this.z(cx, cy), `${this.len(w)} × ${this.len(h)} · ${formatArea(w * h, this.units)}`, zoom);
        }
      }
    }

    // Where a click would land.
    const s = this.snapped;
    if (s && s.kind !== "none" && !this.drag?.moved) {
      this.ring(ctx, s.x, s.y, s.kind === "first" || s.kind === "end" ? HANDLE_ACTIVE : s.kind === "angle" ? "#9ecbff" : "#ffffff", s.kind === "edge" ? 6 : 9);
    }
    if (this.hoverEnd && !d) {
      const e = this.endPoint(this.hoverEnd);
      if (e) this.ring(ctx, e.x, e.y, "#ffffff", 9);
    }
  }

  // What the line being drawn will become (a new wall, or the wall it extends).
  private draftShape(d: Drawing, pts: number[], closing: boolean): { shape: Shape; style: StructureStyle; seed: number } | null {
    if (d.extend) {
      const base = this.shapeOf(d.extend.id);
      const st = this.host.scene.mirror.structures.get(d.extend.id);
      if (!base || !st) return null;
      const style = structureStyle(st.style, st.styleVersion);
      const shape = extendShape(base, d.extend.atEnd, pts, null);
      const oldN = base.pts.length / 2, added = pts.length / 2 - 1;
      if (!d.freehand) addCorners(shape, style, this.options.corners, d.extend.atEnd ? range(oldN, oldN + added - 1) : range(1, added));
      if (d.extend.id === this.options.editing?.id) this.hide();
      return { shape, style, seed: st.seed };
    }
    const own = closing ? pts.slice(0, -2) : pts;
    const closed = closing && own.length >= 6;
    const shape = newShape(own, closed, this.h, this.t);
    if (!d.freehand) {
      const n = own.length / 2;
      // The moving end gets its tower once it is placed.
      addCorners(shape, this.drawStyle, this.options.corners, range(0, closed ? n : n - 1));
    }
    return { shape, style: this.drawStyle, seed: 1 };
  }

  private typedPoint(): Pt | null {
    if (!this.typed) return null;
    const last = this.lastPoint(), toward = this.snapped ?? this.cursor;
    const len = this.typedMeters();
    if (!last || !toward || !(len > 0)) return null;
    let dx = toward.x - last.x, dy = toward.y - last.y;
    const l = Math.hypot(dx, dy);
    if (l < 1e-9) { dx = 1; dy = 0; } else { dx /= l; dy /= l; }
    return { x: last.x + dx * len, y: last.y + dy * len };
  }

  private drawEdited(ctx: CanvasRenderingContext2D): void {
    const shape = this.shape!;
    const zoom = this.zoom;
    const scene = this.host.scene;
    const n = shape.pts.length / 2;
    const segs = segmentCount(shape);
    if (this.drag?.moved) {
      const seed = this.options.editing?.seed ?? 1;
      this.paintShape(ctx, shape, this.editStyle, seed, 1);
    }
    strokeStructurePlan(ctx, scene, shape, HANDLE_ACTIVE, zoom, null, 1.5);
    if (this.segment >= 0 && this.segment < segs) {
      const one = newShape([], false, 1, 1);
      const j = (this.segment + 1) % n;
      one.pts = [shape.pts[this.segment * 2], shape.pts[this.segment * 2 + 1], shape.pts[j * 2], shape.pts[j * 2 + 1]];
      one.bulge = [shape.bulge[this.segment] ?? 0];
      strokeStructurePlan(ctx, scene, one, HANDLE_ACTIVE, zoom, null, 4);
    }
    if (this.editable && !this.options.place) {
      for (let i = 0; i < segs; i++) {
        if (!this.showsMid(shape, i)) continue;
        const m = this.midOf(shape, i);
        const hot = this.hoverHandle?.kind === "mid" && this.hoverHandle.index === i;
        this.dot(ctx, m.x, m.y, hot ? "#ffd28a" : "#e6dccb", 3.5);
      }
    }
    if (this.editable && !this.options.place && !this.drawing) {
      for (const which of [0, 1]) {
        const e = this.extendHandle(shape, which);
        if (e) this.plus(ctx, e, this.hoverHandle?.kind === "extend" && this.hoverHandle.index === which);
      }
    }
    for (let i = 0; i < n; i++) {
      const hot = (this.hoverHandle?.kind === "vertex" && this.hoverHandle.index === i) || this.vertex === i;
      const r = this.vertex === i ? 6 : shape.nodes[i] ? 5.5 : 4.5;
      this.dot(ctx, shape.pts[i * 2], shape.pts[i * 2 + 1], hot ? HANDLE_ACTIVE : HANDLE_FILL, r);
    }
    // Lengths of the runs beside a dragged corner, or of the hovered run.
    const drag = this.drag;
    const label = (seg: number) => {
      if (seg < 0 || seg >= segs) return;
      const m = this.midOf(shape, seg);
      drawLabel(ctx, m.x, m.y - this.z(m.x, m.y), this.len(segmentLength(shape, seg)), zoom, 14);
    };
    if (drag?.moved && drag.kind === "vertex") {
      const i = drag.index;
      label(i < segs ? i : -1);
      label(shape.closed ? (i - 1 + n) % n : i - 1);
    } else if (drag?.moved && drag.kind === "mid") {
      label(drag.index);
    } else if (this.hoverHandle?.kind === "mid") {
      label(this.hoverHandle.index);
    } else if (this.segment >= 0) {
      label(this.segment);
    }
  }

  private dot(ctx: CanvasRenderingContext2D, x: number, y: number, fill: string, radiusPx: number): void {
    drawHandleDot(ctx, x, y - this.z(x, y), radiusPx, fill, INK, this.zoom);
  }

  // A small "+" (an extend handle) at a screen point.
  private plus(ctx: CanvasRenderingContext2D, s: Pt, hot: boolean): void {
    const zoom = this.zoom;
    const w = this.host.camera.toWorld(s.x, s.y);
    ctx.save();
    ctx.beginPath();
    ctx.arc(w.x, w.y, 6.5 / zoom, 0, Math.PI * 2);
    ctx.fillStyle = hot ? HANDLE_ACTIVE : "rgba(247, 244, 239, 0.92)";
    ctx.fill();
    ctx.lineWidth = 1.25 / zoom;
    ctx.strokeStyle = INK;
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(w.x - 3.5 / zoom, w.y);
    ctx.lineTo(w.x + 3.5 / zoom, w.y);
    ctx.moveTo(w.x, w.y - 3.5 / zoom);
    ctx.lineTo(w.x, w.y + 3.5 / zoom);
    ctx.lineWidth = 1.5 / zoom;
    ctx.stroke();
    ctx.restore();
  }

  private ring(ctx: CanvasRenderingContext2D, x: number, y: number, color: string, radiusPx: number): void {
    ctx.beginPath();
    ctx.arc(x, y - this.z(x, y), radiusPx / this.zoom, 0, Math.PI * 2);
    strokeWithHalo(ctx, color, 2, this.zoom);
  }
}

function range(from: number, to: number): number[] {
  const out: number[] = [];
  for (let i = from; i < to; i++) out.push(i);
  return out;
}

// Drops consecutive repeats (a double click lands twice on one place).
function dedupe(pts: number[]): number[] {
  const out: number[] = [];
  for (let i = 0; i < pts.length; i += 2) {
    const n = out.length;
    if (n >= 2 && Math.hypot(out[n - 2] - pts[i], out[n - 1] - pts[i + 1]) < 1e-6) continue;
    out.push(pts[i], pts[i + 1]);
  }
  return out;
}

function lineLength(pts: number[]): number {
  let L = 0;
  for (let i = 2; i < pts.length; i += 2) L += Math.hypot(pts[i] - pts[i - 2], pts[i + 1] - pts[i - 1]);
  return L;
}
