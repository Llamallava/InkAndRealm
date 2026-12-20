// Structures: walls, fences and other built lines (InkAndRealm.Shared/Structures). This turns a
// structure's shape (its Data JSON) and style (structureStyles.ts) into drawables: short pieces of
// wall, towers, gates. Each is sorted by where it stands, like a placed object (further south is
// nearer), so trees and houses interleave with the wall correctly. Everything here is geometry in
// projected world coordinates (x, y - height): the same at every zoom, built once per structure and
// terrain version. structurePaint.ts draws it; the editor hit-tests it.
//
// The camera is the terrain's (ASSET_GUIDE.md, section 3 and 7): the ground plan is exact and top
// down, and height rises straight up the screen. So a wall's footprint is where it really stands,
// at true thickness, and its faces show only as far as they turn toward the viewer (south).

import { Material, NodeDef, StructureStyle, evalExpr, materialOf, structureStyle } from "./structureStyles";
import type { Structure } from "./types";

// ── Shape data (the JSON StructureShape.cs writes) ─────────────────────────────

export interface NodeData { k: string; r?: number; w?: number; d?: number; h?: number; gw?: number; gh?: number; roof?: string }
export interface SegData { h?: number; gap?: boolean }
// A surface asset on one of the style's materials: a style of the registry texture type that the
// material names (Material.texture, e.g. "masonry"), pinned to its version (0: the latest).
export interface SkinData { s: string; v: number }

export interface Shape {
  pts: number[];
  closed: boolean;
  h: number;
  t: number;
  bulge: number[];
  segs: (SegData | null)[];
  nodes: (NodeData | null)[];
  flip: boolean;
  skin?: Record<string, SkinData>; // by material name
}

const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

function parseSkin(v: unknown): Record<string, SkinData> | undefined {
  if (!v || typeof v !== "object" || Array.isArray(v)) return undefined;
  const out: Record<string, SkinData> = {};
  for (const [material, raw] of Object.entries(v as Record<string, unknown>)) {
    const r = raw as { s?: unknown; v?: unknown } | null;
    if (!r || typeof r.s !== "string" || !r.s) continue;
    out[material] = { s: r.s, v: Math.max(0, Math.round(num(r.v) ?? 0)) };
  }
  return Object.keys(out).length ? out : undefined;
}

// The style with the shape's surface assets on its materials (a material without a texture type
// can't take one). The style object itself is shared and never changed.
export function skinnedStyle(style: StructureStyle, skin: Record<string, SkinData> | undefined): StructureStyle {
  if (!skin) return style;
  let materials: Record<string, Material> | null = null;
  for (const [name, data] of Object.entries(skin)) {
    const mat = style.materials[name];
    if (!mat?.texture) continue;
    materials ??= { ...style.materials };
    materials[name] = { ...mat, skin: { type: mat.texture, style: data.s, version: data.v } };
  }
  return materials ? { ...style, materials } : style;
}

export function parseShape(data: string | null | undefined): Shape | null {
  if (!data) return null;
  let j: Record<string, unknown>;
  try { j = JSON.parse(data); } catch { return null; }
  if (!j || !Array.isArray(j.pts) || j.pts.length % 2 !== 0) return null;
  const pts = (j.pts as unknown[]).map(Number);
  if (pts.some((v) => !Number.isFinite(v))) return null;
  const arr = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
  return {
    pts,
    closed: j.closed === true,
    h: num(j.h) ?? 3,
    t: num(j.t) ?? 0.5,
    bulge: arr<unknown>(j.bulge).map((b) => num(b) ?? 0),
    segs: arr<SegData | null>(j.segs).map((s) => (s && typeof s === "object" ? { h: num(s.h), gap: s.gap === true } : null)),
    nodes: arr<NodeData | null>(j.nodes).map((n) => (n && typeof n === "object" && typeof n.k === "string"
      ? { k: n.k, r: num(n.r), w: num(n.w), d: num(n.d), h: num(n.h), gw: num(n.gw), gh: num(n.gh), roof: typeof n.roof === "string" ? n.roof : undefined }
      : null)),
    flip: j.flip === true,
    skin: parseSkin(j.skin),
  };
}

export function segmentCount(shape: { pts: number[]; closed: boolean }): number {
  const n = shape.pts.length / 2;
  return n === 0 ? 0 : shape.closed ? n : n - 1;
}

// ── Arcs (same formulas as StructureShape.Arc) ─────────────────────────────────
// bulge = tan(sweep / 4); positive bulges toward the segment's left, (-dy, dx).

export interface Arc { cx: number; cy: number; r: number; sweep: number; start: number; dir: number; mx: number; my: number }

export function arcOf(ax: number, ay: number, bx: number, by: number, bulge: number): Arc | null {
  if (Math.abs(bulge) < 1e-6) return null;
  const dx = bx - ax, dy = by - ay, c = Math.hypot(dx, dy);
  if (c < 1e-6) return null;
  const sweep = 4 * Math.atan(Math.abs(bulge));
  const r = (c * (1 + bulge * bulge)) / (4 * Math.abs(bulge));
  const nx = -dy / c, ny = dx / c, sag = (bulge * c) / 2;
  const toC = sag - Math.sign(bulge) * r;
  const cx = (ax + bx) / 2 + nx * toC, cy = (ay + by) / 2 + ny * toC;
  const mx = (ax + bx) / 2 + nx * sag, my = (ay + by) / 2 + ny * sag;
  const cross = (ax - cx) * (my - cy) - (ay - cy) * (mx - cx);
  return { cx, cy, r, sweep, start: Math.atan2(ay - cy, ax - cx), dir: cross >= 0 ? 1 : -1, mx, my };
}

// The bulge whose arc from a to b passes through (px, py) (0 when it is on the chord).
export function bulgeThrough(ax: number, ay: number, bx: number, by: number, px: number, py: number): number {
  const dx = bx - ax, dy = by - ay, c = Math.hypot(dx, dy);
  if (c < 1e-6) return 0;
  // Sagitta of the circle through a, b and p, measured along (-dy, dx).
  const nx = -dy / c, ny = dx / c;
  const h = (px - (ax + bx) / 2) * nx + (py - (ay + by) / 2) * ny;
  return Math.max(-1, Math.min(1, (2 * h) / c));
}

// Points along one segment after its start, up to and including its end. tol: how far the
// chords may stray from the arc; maxStep: longest step (terrain is sampled at every point).
export function segmentPoints(ax: number, ay: number, bx: number, by: number, bulge: number, tol = 0.04, maxStep = 4): number[] {
  const out: number[] = [];
  const a = arcOf(ax, ay, bx, by, bulge);
  if (!a) {
    const steps = Math.max(1, Math.min(512, Math.ceil(Math.hypot(bx - ax, by - ay) / maxStep)));
    for (let k = 1; k <= steps; k++) out.push(ax + ((bx - ax) * k) / steps, ay + ((by - ay) * k) / steps);
    return out;
  }
  const byTol = tol < a.r ? 2 * Math.acos(1 - tol / a.r) : Math.PI / 4;
  const steps = Math.max(1, Math.min(512, Math.ceil(Math.max(a.sweep / Math.max(byTol, 1e-3), (a.sweep * a.r) / maxStep))));
  for (let k = 1; k < steps; k++) {
    const ang = a.start + (a.dir * a.sweep * k) / steps;
    out.push(a.cx + Math.cos(ang) * a.r, a.cy + Math.sin(ang) * a.r);
  }
  out.push(bx, by);
  return out;
}

// The centre line as points (arcs split), closed lines without the repeated first point.
export function centreLine(shape: { pts: number[]; closed: boolean; bulge: number[] }, tol = 0.04, maxStep = 4): number[] {
  const n = shape.pts.length / 2;
  if (n === 0) return [];
  const out = [shape.pts[0], shape.pts[1]];
  const segs = segmentCount(shape);
  for (let s = 0; s < segs; s++) {
    const j = (s + 1) % n;
    out.push(...segmentPoints(shape.pts[s * 2], shape.pts[s * 2 + 1], shape.pts[j * 2], shape.pts[j * 2 + 1], shape.bulge[s] ?? 0, tol, maxStep));
  }
  if (shape.closed && out.length > 2) out.length -= 2;
  return out;
}

export function segmentLength(shape: Shape, s: number): number {
  const n = shape.pts.length / 2, j = (s + 1) % n;
  const ax = shape.pts[s * 2], ay = shape.pts[s * 2 + 1], bx = shape.pts[j * 2], by = shape.pts[j * 2 + 1];
  const a = arcOf(ax, ay, bx, by, shape.bulge[s] ?? 0);
  return a ? a.r * a.sweep : Math.hypot(bx - ax, by - ay);
}

// ── Paths: a centre line with lengths, normals and ground heights ─────────────

export interface Path {
  xs: number[];
  ys: number[];
  gs: number[];      // ground height at each point
  s: number[];       // distance along the line at each point (closed: one more, the total)
  n: number;
  edges: number;
  closed: boolean;
  total: number;
  tx: number[]; ty: number[]; // unit tangent per edge
  nx: number[]; ny: number[]; // unit outer normal per edge
  vertexOf: number[];         // the original vertex at each point, or -1
  vtxAt: number[];            // the point index of each original vertex
  edgeSeg: number[];          // the original segment of each edge
  turn: number[];             // turn angle at each point (0 at open ends)
}

export function buildPath(xy: number[], closed: boolean, vertexOf: number[], edgeSeg: number[], ground: (x: number, y: number) => number, flip: boolean, outerHint: number | null = null): Path | null {
  const n = xy.length / 2;
  if (n < 2) return null;
  const xs: number[] = [], ys: number[] = [], gs: number[] = [];
  for (let i = 0; i < n; i++) { xs.push(xy[i * 2]); ys.push(xy[i * 2 + 1]); gs.push(ground(xy[i * 2], xy[i * 2 + 1])); }
  const edges = closed ? n : n - 1;
  const tx: number[] = [], ty: number[] = [], s = [0];
  for (let i = 0; i < edges; i++) {
    const j = (i + 1) % n;
    const dx = xs[j] - xs[i], dy = ys[j] - ys[i], len = Math.hypot(dx, dy) || 1e-9;
    tx.push(dx / len); ty.push(dy / len);
    s.push(s[i] + len);
  }
  let outer: number;
  if (outerHint !== null) outer = outerHint;
  else if (closed) {
    let a = 0;
    for (let i = 0; i < n; i++) { const j = (i + 1) % n; a += xs[i] * ys[j] - xs[j] * ys[i]; }
    outer = a > 0 ? -1 : 1; // positive area: the left normal points inside
  } else {
    // An open line faces its outer side toward the viewer (south), so its battlements show.
    let sum = 0;
    for (let i = 0; i < edges; i++) sum += tx[i] * (s[i + 1] - s[i]);
    outer = sum >= 0 ? 1 : -1;
  }
  if (flip) outer = -outer;
  const nx = tx.map((_, i) => -ty[i] * outer), ny = tx.map((_, i) => tx[i] * outer);
  const turn: number[] = [];
  for (let i = 0; i < n; i++) {
    if (!closed && (i === 0 || i === n - 1)) { turn.push(0); continue; }
    const a = (i - 1 + edges) % edges, b = i % edges;
    const d = tx[a] * tx[b] + ty[a] * ty[b];
    turn.push(Math.acos(Math.max(-1, Math.min(1, d))));
  }
  const vtxAt: number[] = [];
  vertexOf.forEach((v, i) => { if (v >= 0) vtxAt[v] = i; });
  return { xs, ys, gs, s, n, edges, closed, total: s[edges], tx, ty, nx, ny, vertexOf, vtxAt, edgeSeg, turn };
}

// The edge containing distance s (wrapped on closed lines), the fraction along it, and the point
// index when s is (within eps) a point.
function locate(p: Path, sIn: number): { e: number; f: number; at: number } {
  let s = sIn;
  if (p.closed) { s %= p.total; if (s < 0) s += p.total; } else s = Math.max(0, Math.min(p.total, s));
  let lo = 0, hi = p.edges - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (p.s[mid] <= s) lo = mid; else hi = mid - 1;
  }
  const len = p.s[lo + 1] - p.s[lo];
  const f = len > 0 ? (s - p.s[lo]) / len : 0;
  const eps = 1e-6;
  const at = s - p.s[lo] < eps ? lo : p.s[lo + 1] - s < eps ? (lo + 1) % p.n : -1;
  return { e: lo, f: Math.max(0, Math.min(1, f)), at };
}

// The offset direction at a point: the mitre of its two edges (limited), or the edge normal at ends.
function mitre(p: Path, i: number): { mx: number; my: number } {
  if (!p.closed && (i === 0 || i === p.n - 1)) {
    const e = i === 0 ? 0 : p.edges - 1;
    return { mx: p.nx[e], my: p.ny[e] };
  }
  const a = (i - 1 + p.edges) % p.edges, b = i % p.edges;
  let mx = p.nx[a] + p.nx[b], my = p.ny[a] + p.ny[b];
  const len = Math.hypot(mx, my);
  if (len < 1e-6) return { mx: p.nx[b], my: p.ny[b] };
  mx /= len; my /= len;
  const k = 1 / Math.max(0.3, mx * p.nx[b] + my * p.ny[b]);
  return { mx: mx * k, my: my * k };
}

export interface LinePt { x: number; y: number; g: number; s: number }

export function pointAt(p: Path, s: number, a: number): LinePt {
  const L = locate(p, s);
  if (L.at >= 0) {
    const m = mitre(p, L.at);
    return { x: p.xs[L.at] + m.mx * a, y: p.ys[L.at] + m.my * a, g: p.gs[L.at], s };
  }
  const i = L.e, j = (i + 1) % p.n;
  return {
    x: p.xs[i] + (p.xs[j] - p.xs[i]) * L.f + p.nx[i] * a,
    y: p.ys[i] + (p.ys[j] - p.ys[i]) * L.f + p.ny[i] * a,
    g: p.gs[i] + (p.gs[j] - p.gs[i]) * L.f,
    s,
  };
}

export function edgeAt(p: Path, s: number): number {
  return locate(p, s).e;
}

// The offset line at across a from s0 to s1 (s1 may pass the end of a closed line and wrap).
export function offsetLine(p: Path, s0: number, s1: number, a: number): LinePt[] {
  const out = [pointAt(p, s0, a)];
  if (s1 > s0) {
    const eps = 1e-6;
    const lapBase = p.closed ? Math.floor(s0 / p.total) * p.total : 0;
    const limit = p.closed ? p.n * 3 : p.n;
    for (let idx = locate(p, s0).e + 1; idx < limit; idx++) {
      const k = idx % p.n;
      const si = lapBase + Math.floor(idx / p.n) * p.total + p.s[k];
      if (si >= s1 - eps) break;
      if (si > s0 + eps) {
        const m = mitre(p, k);
        out.push({ x: p.xs[k] + m.mx * a, y: p.ys[k] + m.my * a, g: p.gs[k], s: si });
      }
    }
    out.push(pointAt(p, s1, a));
  }
  return out;
}

// ── Drawables ─────────────────────────────────────────────────────────────────

export type Tone = 0 | 1 | 2; // lit, mid, shade

export interface Face {
  // Projected quad: base start, base end, top end, top start.
  q: number[];
  tone: Tone;
  // For patterns: ground ends, heights, distance along the line at each end.
  x0: number; y0: number; g0: number; x1: number; y1: number; g1: number;
  z0: number; z1: number; s0: number; s1: number;
}

export interface Ink { pts: number[]; w: number; closed?: boolean }

export interface BandOp {
  type: "band";
  mat: Material;
  topMat: Material;
  faces: Face[];
  top: number[];        // projected top polygon
  topA: LinePt[];       // the top's two long edges, for patterns (flags)
  topB: LinePt[];
  topZ: number;
  ink: Ink[];
  shape: "box" | "log" | "picket";
  tip: number;
  y: number;            // sort key within a drawable
  z0: number;
  near?: number;        // a block this long: drawn only when it is at least nearPx on screen
  nearPx?: number;
  far?: number;         // a stand-in for blocks this long: drawn only when they are under nearPx
}

export interface CylinderOp {
  type: "cylinder";
  cx: number; cy: number; g: number; r: number; z0: number; z1: number;
  mat: Material; topMat: Material; tip: number;
  y: number; z: number;
  near?: number;
  nearPx?: number;
}

export interface PrismOp {
  type: "prism";
  pts: number[]; g: number; z0: number; z1: number;
  mat: Material; topMat: Material;
  y: number; z: number;
}

export interface RoofOp {
  type: "roof";
  ring: number[]; cx: number; cy: number; g: number; z: number; apex: number;
  mat: Material; smooth: boolean;
  y: number; zs: number;
}

// An opening (arch) or a gate leaf drawn on a vertical face from (x0, y0) to (x1, y1).
export interface DecalOp {
  type: "arch" | "leaf";
  x0: number; y0: number; x1: number; y1: number; g: number;
  w: number; h: number; z0: number;
  mat: Material; pattern: string;
  y: number;
}

export type Op = BandOp | CylinderOp | PrismOp | RoofOp | DecalOp;

export interface Drawable {
  id: string;           // the structure
  key: number;          // depth: ground y of its front-most point
  bounds: [number, number, number, number]; // projected, including everything drawn
  ops: Op[];
  shadow: number[];     // projected polygon on the ground
  hull: number[];       // projected silhouette, for picking
  segment: number;      // original segment it belongs to (-1: a node)
  vertex: number;       // original vertex of a node (-1: wall)
}

export interface BuiltStructure {
  id: string;
  layerId: string;
  shape: Shape;
  style: StructureStyle;
  path: Path;
  drawables: Drawable[];
  bounds: [number, number, number, number];
  maxGround: number; // highest ground under the line (m)
}

// The sun's offset for a height z (screen meters), as for every asset shadow (ASSET_GUIDE.md, section 4).
export const SUN_X = 0.5, SUN_Y = 0.25;

const LIT_LIMIT = 0.38;
// Blocks narrower than this on screen (px) give way: close-packed ones to a plain band, others vanish.
export const DENSE_PX = 2.5, SPARSE_PX = 0.8;
const toneOf = (nx: number): Tone => (nx < -LIT_LIMIT ? 0 : nx > LIT_LIMIT ? 2 : 1);
const VISIBLE = 0.02; // faces turned less than this toward the viewer are edge-on

// ── Building ──────────────────────────────────────────────────────────────────

interface ResolvedNode {
  v: number;
  def: NodeDef;
  kind: NodeDef["kind"];
  s: number; x: number; y: number; g: number;
  tx: number; ty: number; nx: number; ny: number;
  r: number; w: number; d: number; h: number; gw: number; gh: number;
  roof: "flat" | "cone" | "pyramid";
}

interface Run {
  s0: number; s1: number;
  h: number;
  seg0: number; segs: number[];
  trimStart: ((a: number) => number) | null;
  trimEnd: ((a: number) => number) | null;
  capStart: boolean; capEnd: boolean;
  loop: boolean;
  protect: [number, number][]; // ranges no piece boundary may cut (gates)
}

export interface BuildOptions {
  ground: (x: number, y: number) => number;
}

// Height of the line's main band at a segment.
export function segmentHeight(shape: Shape, seg: number): number {
  return shape.segs[seg]?.h ?? shape.h;
}

export function buildStructure(st: Structure, opts: BuildOptions): BuiltStructure | null {
  const shape = parseShape(st.data);
  if (!shape) return null;
  return buildShape(st.id, st.layerId, shape, structureStyle(st.style, st.styleVersion), opts);
}

export function buildShape(id: string, layerId: string, shape: Shape, baseStyle: StructureStyle, opts: BuildOptions): BuiltStructure | null {
  const style = skinnedStyle(baseStyle, shape.skin);
  const nPts = shape.pts.length / 2;
  if (nPts < 2 || (shape.closed && nPts < 3)) return null;
  const segs = segmentCount(shape);
  const t = shape.t;

  // The tessellated centre line, remembering vertices and segments.
  const xy = [shape.pts[0], shape.pts[1]];
  const vertexOf = [0];
  const edgeSeg: number[] = [];
  for (let sIdx = 0; sIdx < segs; sIdx++) {
    const j = (sIdx + 1) % nPts;
    const pts = segmentPoints(shape.pts[sIdx * 2], shape.pts[sIdx * 2 + 1], shape.pts[j * 2], shape.pts[j * 2 + 1], shape.bulge[sIdx] ?? 0);
    for (let k = 0; k < pts.length; k += 2) {
      const last = k === pts.length - 2;
      if (shape.closed && sIdx === segs - 1 && last) { edgeSeg.push(sIdx); break; }
      const px = xy[xy.length - 2], py = xy[xy.length - 1];
      if (Math.hypot(pts[k] - px, pts[k + 1] - py) < 1e-4) { if (last) vertexOf[vertexOf.length - 1] = j; continue; }
      xy.push(pts[k], pts[k + 1]);
      edgeSeg.push(sIdx);
      vertexOf.push(last ? j : -1);
    }
  }
  const path = buildPath(xy, shape.closed, vertexOf, edgeSeg, opts.ground, shape.flip);
  if (!path) return null;

  const nodes = resolveNodes(shape, style, path);
  const runs = buildRuns(shape, path, nodes, segs);

  const drawables: Drawable[] = [];
  for (const run of runs) buildRun(id, shape, style, path, run, nodes, drawables);
  for (const node of nodes) if (node) buildNode(id, shape, style, path, node, drawables);

  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, maxGround = 0;
  for (const d of drawables) {
    x0 = Math.min(x0, d.bounds[0]); y0 = Math.min(y0, d.bounds[1]);
    x1 = Math.max(x1, d.bounds[2]); y1 = Math.max(y1, d.bounds[3]);
  }
  for (let i = 0; i < path.n; i++) maxGround = Math.max(maxGround, path.gs[i]);
  if (!Number.isFinite(x0)) {
    // Nothing drawn (all gaps): bounds of the line itself.
    for (let i = 0; i < path.n; i++) {
      x0 = Math.min(x0, path.xs[i]); y0 = Math.min(y0, path.ys[i] - path.gs[i]);
      x1 = Math.max(x1, path.xs[i]); y1 = Math.max(y1, path.ys[i] - path.gs[i]);
    }
  }
  return { id, layerId, shape, style, path, drawables, bounds: [x0, y0, x1, y1], maxGround };
}

function resolveNodes(shape: Shape, style: StructureStyle, path: Path): (ResolvedNode | null)[] {
  const nPts = shape.pts.length / 2;
  const segs = segmentCount(shape);
  const out: (ResolvedNode | null)[] = [];
  for (let v = 0; v < nPts; v++) {
    const data = shape.nodes[v];
    if (!data) { out.push(null); continue; }
    const def = style.nodes.find((n) => n.kind === data.k);
    const isEnd = !shape.closed && (v === 0 || v === nPts - 1);
    if (!def || ((def.kind === "gate" || def.kind === "gatehouse") && isEnd)) { out.push(null); continue; }
    const i = path.vtxAt[v];
    if (i === undefined) { out.push(null); continue; }
    const before = shape.closed || v > 0 ? (v - 1 + segs) % segs : -1;
    const after = shape.closed || v < nPts - 1 ? v % segs : -1;
    const h = Math.max(before >= 0 ? segmentHeight(shape, before) : 0, after >= 0 ? segmentHeight(shape, after) : 0);
    const t = shape.t;
    // The node faces along the wall: the mean of its edges' directions.
    const eA = !path.closed && i === 0 ? 0 : (i - 1 + path.edges) % path.edges;
    const eB = !path.closed && i === path.n - 1 ? path.edges - 1 : i % path.edges;
    let tx = path.tx[eA] + path.tx[eB], ty = path.ty[eA] + path.ty[eB];
    const tl = Math.hypot(tx, ty);
    if (tl < 1e-6) { tx = path.tx[eB]; ty = path.ty[eB]; } else { tx /= tl; ty /= tl; }
    let nx = path.nx[eA] + path.nx[eB], ny = path.ny[eA] + path.ny[eB];
    const nl = Math.hypot(nx, ny);
    if (nl < 1e-6) { nx = path.nx[eB]; ny = path.ny[eB]; } else { nx /= nl; ny /= nl; }
    const ev = (e: number | undefined, x: unknown, fallback: number) => (typeof e === "number" ? e : evalExpr(x as string | number | undefined, h, t, fallback));
    const r = Math.max(ev(data.r, def.r, 4), t / 2 + 0.3);
    const w = Math.max(ev(data.w, def.w, 6), t + 0.4);
    out.push({
      v, def, kind: def.kind,
      s: path.s[i], x: path.xs[i], y: path.ys[i], g: path.gs[i],
      tx, ty, nx, ny,
      r, w,
      d: Math.max(ev(data.d, def.d, w), t + 0.4),
      h: Math.max(0.5, ev(data.h, def.h, h + 4)),
      gw: Math.max(0.5, ev(data.gw, def.gw, 3)),
      gh: Math.max(0.5, ev(data.gh, def.gh, 4)),
      roof: (data.roof ?? def.roof ?? "flat") as "flat" | "cone" | "pyramid",
    });
  }
  return out;
}

// How far along a line leaving a node's centre (direction dir, offset a along normal n) it stays
// inside the node's footprint.
function exitDistance(node: ResolvedNode, dirX: number, dirY: number, nX: number, nY: number, a: number): number {
  if (node.kind === "tower-round") return Math.sqrt(Math.max(0, node.r * node.r - a * a));
  if (node.kind === "gate") {
    const post = node.def.post?.size ?? 0.3;
    return node.gw / 2 + post / 2;
  }
  const hw = node.w / 2, hd = (node.kind === "gatehouse" ? node.d : node.w) / 2;
  // Local coordinates along the node's tangent (half width hw) and normal (half depth hd).
  const p0x = a * (nX * node.tx + nY * node.ty), p0y = a * (nX * node.nx + nY * node.ny);
  const vx = dirX * node.tx + dirY * node.ty, vy = dirX * node.nx + dirY * node.ny;
  const axis = (p0: number, v: number, half: number) => {
    if (Math.abs(v) < 1e-9) return Math.abs(p0) > half ? 0 : Infinity;
    return (Math.sign(v) * half - p0) / v;
  };
  const u = Math.min(axis(p0x, vx, hw), axis(p0y, vy, hd));
  return Number.isFinite(u) ? Math.max(0, u) : 0;
}

function breaksAt(node: ResolvedNode | null): boolean {
  if (!node) return false;
  return node.kind !== "gate" || node.def.cut === true;
}

function buildRuns(shape: Shape, path: Path, nodes: (ResolvedNode | null)[], segs: number): Run[] {
  const nPts = shape.pts.length / 2;
  const gap = (sIdx: number) => shape.segs[sIdx]?.gap === true;
  const breakAt = (v: number): boolean => {
    if (breaksAt(nodes[v])) return true;
    if (!shape.closed && (v === 0 || v === nPts - 1)) return false;
    const before = (v - 1 + segs) % segs, after = v % segs;
    return Math.abs(segmentHeight(shape, before) - segmentHeight(shape, after)) > 1e-4;
  };
  const vS = (v: number) => path.s[path.vtxAt[v]];

  const runs: Run[] = [];
  let anyBreak = false;
  for (let sIdx = 0; sIdx < segs; sIdx++) if (gap(sIdx)) anyBreak = true;
  for (let v = 0; v < nPts && !anyBreak; v++) if (breakAt(v)) anyBreak = true;

  const protectFor = (vs: number[]): [number, number][] => {
    const out: [number, number][] = [];
    for (const v of vs) {
      const node = nodes[v];
      if (node && node.kind === "gate" && !node.def.cut) out.push([node.s - node.gw / 2 - 0.3, node.s + node.gw / 2 + 0.3]);
    }
    return out;
  };

  if (shape.closed && !anyBreak) {
    runs.push({
      s0: 0, s1: path.total, h: shape.h, seg0: 0, segs: Array.from({ length: segs }, (_, i) => i),
      trimStart: null, trimEnd: null, capStart: false, capEnd: false, loop: true,
      protect: protectFor(Array.from({ length: nPts }, (_, i) => i)),
    });
    return runs;
  }

  // Walk segments from a vertex where a run can start.
  let start = 0;
  if (shape.closed) {
    for (let v = 0; v < nPts; v++) {
      const prev = (v - 1 + segs) % segs;
      if (breakAt(v) || gap(prev)) { start = v; break; }
    }
  }
  let current: number[] = [];
  const flush = () => {
    if (current.length === 0) return;
    const firstV = current[0], lastV = (current[current.length - 1] + 1) % nPts;
    let s0 = vS(firstV), s1 = vS(lastV);
    if (shape.closed && s1 <= s0) s1 += path.total;
    const startNode = breaksAt(nodes[firstV]) ? nodes[firstV] : null;
    const endNode = breaksAt(nodes[lastV]) ? nodes[lastV] : null;
    const iFirst = path.vtxAt[firstV];
    const iLast = path.vtxAt[lastV];
    const eStart = iFirst % path.edges;
    const eEnd = ((iLast === 0 && shape.closed ? path.n : iLast) - 1 + path.edges) % path.edges;
    runs.push({
      s0, s1, h: segmentHeight(shape, current[0]), seg0: current[0], segs: current.slice(),
      trimStart: startNode ? (a) => exitDistance(startNode, path.tx[eStart], path.ty[eStart], path.nx[eStart], path.ny[eStart], a) : null,
      trimEnd: endNode ? (a) => exitDistance(endNode, -path.tx[eEnd], -path.ty[eEnd], path.nx[eEnd], path.ny[eEnd], a) : null,
      capStart: !startNode, capEnd: !endNode, loop: false,
      protect: protectFor(current.slice(1)),
    });
    current = [];
  };
  for (let k = 0; k < segs; k++) {
    const sIdx = (start + k) % segs;
    if (gap(sIdx)) { flush(); continue; }
    if (current.length > 0 && breakAt(sIdx)) flush();
    current.push(sIdx);
  }
  flush();
  return runs;
}

// Splits a run into pieces short enough to sort correctly against things standing near them.
function pieceBounds(path: Path, run: Run): number[] {
  const MAX_LEN = 10, MAX_DY = 1.5;
  const cands: number[] = [run.s0];
  const base = path.closed ? Math.floor(run.s0 / path.total) * path.total : 0;
  for (let lap = base; lap <= run.s1; lap += path.closed ? path.total : Infinity) {
    for (let i = 0; i <= path.edges; i++) {
      const si = lap + path.s[i];
      if (si > run.s0 + 1e-6 && si < run.s1 - 1e-6) cands.push(si);
    }
    if (!path.closed) break;
  }
  cands.push(run.s1);
  cands.sort((a, b) => a - b);
  // Split long edges.
  const fine: number[] = [cands[0]];
  for (let k = 1; k < cands.length; k++) {
    const a = cands[k - 1], b = cands[k];
    const pa = pointAt(path, a, 0), pb = pointAt(path, b, 0);
    const m = Math.max(1, Math.ceil(Math.max((b - a) / MAX_LEN, Math.abs(pb.y - pa.y) / MAX_DY)));
    for (let q = 1; q <= m; q++) fine.push(a + ((b - a) * q) / m);
  }
  const blocked = (s: number) => run.protect.some(([p0, p1]) => s > p0 && s < p1);
  const corner = (s: number) => cornerAt(path, s);
  // Merge short pieces back together while they stay small.
  const out: number[] = [fine[0]];
  let startS = fine[0], yMin = pointAt(path, startS, 0).y, yMax = yMin;
  for (let k = 1; k < fine.length; k++) {
    const s = fine[k];
    const p = pointAt(path, s, 0);
    const nyMin = Math.min(yMin, p.y), nyMax = Math.max(yMax, p.y);
    const last = k === fine.length - 1;
    if (last) { out.push(s); break; }
    const next = pointAt(path, fine[k + 1], 0);
    const grow = fine[k + 1] - startS <= MAX_LEN && Math.max(nyMax, next.y) - Math.min(nyMin, next.y) <= MAX_DY;
    if (blocked(s) || (grow && !corner(s))) { yMin = nyMin; yMax = nyMax; continue; }
    out.push(s);
    startS = s; yMin = p.y; yMax = p.y;
  }
  return out;
}

interface PartGeom {
  a: number; b: number; z0: number; z1: number;
  mat: Material; topMat: Material;
  repeat: boolean; length: number; spacing: number;
  shape: "box" | "log" | "picket"; tip: number;
}

function partsFor(style: StructureStyle, h: number, t: number): PartGeom[] {
  return style.parts.map((p) => {
    let a = evalExpr(p.across[0], h, t, -t / 2), b = evalExpr(p.across[1], h, t, t / 2);
    if (b < a) [a, b] = [b, a];
    let z0 = evalExpr(p.z[0], h, t, 0), z1 = evalExpr(p.z[1], h, t, h);
    if (z1 < z0) [z0, z1] = [z1, z0];
    return {
      a, b, z0, z1,
      mat: materialOf(style, p.material),
      topMat: materialOf(style, p.topMaterial ?? p.material),
      repeat: p.kind === "repeat",
      length: Math.max(0.02, evalExpr(p.length, h, t, 0.3)),
      spacing: Math.max(0.02, evalExpr(p.spacing, h, t, 1)),
      shape: p.shape ?? "box",
      tip: Math.max(0, evalExpr(p.tip, h, t, 0)),
    };
  });
}

// Centres of the blocks of a repeat part along [from, to]: fitted so both ends (corners) get one.
export function repeatCentres(from: number, to: number, length: number, spacing: number): number[] {
  const L = to - from;
  if (L < length * 0.5) return [];
  if (L <= length) return [(from + to) / 2];
  const n = Math.max(1, Math.round((L - length) / spacing));
  const step = (L - length) / n;
  const out: number[] = [];
  for (let k = 0; k <= n; k++) out.push(from + length / 2 + k * step);
  return out;
}

function buildRun(id: string, shape: Shape, style: StructureStyle, path: Path, run: Run, nodes: (ResolvedNode | null)[], out: Drawable[]): void {
  const t = shape.t;
  const parts = partsFor(style, run.h, t);
  const rangeFor = (a: number): [number, number] => [
    run.s0 + (run.trimStart ? run.trimStart(a) : 0),
    run.s1 - (run.trimEnd ? run.trimEnd(a) : 0),
  ];
  const bounds = pieceBounds(path, run);
  const pieces: { p0: number; p1: number; ops: Op[] }[] = [];
  for (let k = 0; k + 1 < bounds.length; k++) pieces.push({ p0: bounds[k], p1: bounds[k + 1], ops: [] });
  if (pieces.length === 0) return;
  const pieceAt = (s: number) => {
    let lo = 0, hi = pieces.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (pieces[mid].p0 <= s) lo = mid; else hi = mid - 1; }
    return pieces[lo];
  };

  // Corners (turns over 15 degrees at original vertices) split rows of blocks into fitted spans.
  const corners: number[] = [];
  for (const sIdx of run.segs.slice(1)) {
    const v = sIdx;
    const i = path.vtxAt[v];
    if (i !== undefined && path.turn[i] > 0.26) {
      let s = path.s[i];
      while (s < run.s0 - 1e-6 && path.closed) s += path.total;
      corners.push(s);
    }
  }
  corners.sort((a, b) => a - b);

  for (const part of parts) {
    if (part.repeat) {
      const dense = part.length / part.spacing >= 0.45;
      const ac = (part.a + part.b) / 2;
      const [r0, r1] = rangeFor(ac);
      const edges = [r0, ...corners.filter((c) => c > r0 && c < r1), r1];
      let last = -Infinity;
      const centres: number[] = [];
      for (let k = 0; k + 1 < edges.length; k++) {
        for (const c of repeatCentres(edges[k], edges[k + 1], part.length, part.spacing)) {
          if (c - last < part.length * 0.5) continue; // the corner block both spans share
          centres.push(c);
          last = c;
        }
      }
      if (run.loop && centres.length > 1 && centres[0] + path.total - centres[centres.length - 1] < part.length * 0.5) centres.pop();
      for (const c of centres) {
        const op = part.shape === "log"
          ? logOp(path, c, part)
          : bandOp(path, c - part.length / 2, c + part.length / 2, c - part.length / 2, c + part.length / 2, part, true, true, part.shape);
        if (op) { op.near = part.length; op.nearPx = dense ? DENSE_PX : SPARSE_PX; pieceAt(c).ops.push(op); }
      }
      // Close-packed blocks (palisade logs, pickets) become one band where they are too small to draw.
      if (dense) {
        const solid: PartGeom = { ...part, z1: part.z1 + part.tip * 0.5, repeat: false };
        const [a0, a1] = rangeFor(part.a), [b0, b1] = rangeFor(part.b);
        for (const piece of pieces) {
          const sa0 = Math.max(piece.p0, a0), sa1 = Math.min(piece.p1, a1);
          const sb0 = Math.max(piece.p0, b0), sb1 = Math.min(piece.p1, b1);
          if (sa1 - sa0 < 1e-4 && sb1 - sb0 < 1e-4) continue;
          const op = bandOp(path, Math.min(sa0, sa1), Math.max(sa0, sa1), Math.min(sb0, sb1), Math.max(sb0, sb1),
            solid, piece === pieces[0] && run.capStart, piece === pieces[pieces.length - 1] && run.capEnd, "box");
          if (op) { op.far = part.length; op.nearPx = DENSE_PX; piece.ops.push(op); }
        }
      }
    } else {
      const [a0, a1] = rangeFor(part.a);
      const [b0, b1] = rangeFor(part.b);
      for (const piece of pieces) {
        const sa0 = Math.max(piece.p0, a0), sa1 = Math.min(piece.p1, a1);
        const sb0 = Math.max(piece.p0, b0), sb1 = Math.min(piece.p1, b1);
        if (sa1 - sa0 < 1e-4 && sb1 - sb0 < 1e-4) continue;
        const first = piece === pieces[0], lastPiece = piece === pieces[pieces.length - 1];
        const op = bandOp(path,
          Math.min(sa0, sa1), Math.max(sa0, sa1), Math.min(sb0, sb1), Math.max(sb0, sb1),
          part, first && run.capStart, lastPiece && run.capEnd, "box");
        if (op) piece.ops.push(op);
      }
    }
  }

  // Gates in the wall (not cut): an opening drawn on the main band's visible face.
  for (const sIdx of run.loop ? run.segs : run.segs.slice(1)) {
    const node = nodes[sIdx];
    if (!node || node.kind !== "gate" || node.def.cut) continue;
    let s = node.s;
    while (s < run.s0 - 1e-6 && path.closed) s += path.total;
    const main = parts.find((p) => !p.repeat && p.z0 <= 0.01) ?? parts[0];
    if (!main) continue;
    const e = edgeAt(path, s);
    const side = path.ny[e] > VISIBLE ? main.b : -path.ny[e] > VISIBLE ? main.a : null;
    if (side === null) continue;
    const pa = pointAt(path, s - node.gw / 2, side), pb = pointAt(path, s + node.gw / 2, side);
    pieceAt(s).ops.push({
      type: "arch", x0: pa.x, y0: pa.y, x1: pb.x, y1: pb.y, g: (pa.g + pb.g) / 2,
      w: node.gw, h: Math.min(node.gh, Math.max(0.5, main.z1 - 0.2)), z0: 0,
      mat: materialOf(style, node.def.leaf), pattern: "planks", y: Math.max(pa.y, pb.y) + 0.01,
    });
  }

  for (const piece of pieces) {
    if (piece.ops.length === 0) continue;
    out.push(finishDrawable(id, piece.ops, path.edgeSeg[edgeAt(path, (piece.p0 + piece.p1) / 2)] ?? -1, -1));
  }
}

// A band of one part over [sa0, sa1] on its inner line and [sb0, sb1] on its outer line.
function bandOp(path: Path, sa0: number, sa1: number, sb0: number, sb1: number, part: PartGeom, capStart: boolean, capEnd: boolean, shape: "box" | "log" | "picket"): BandOp | null {
  const A = offsetLine(path, sa0, sa1, part.a);
  const B = offsetLine(path, sb0, sb1, part.b);
  if (A.length < 1 || B.length < 1) return null;
  const z0 = part.z0, z1 = part.z1;
  const P = (p: LinePt, z: number) => [p.x, p.y - p.g - z];
  const faces: Face[] = [];
  const ink: Ink[] = [];
  const lw = 1;

  const faceOf = (p: LinePt, q: LinePt, nx: number): Face => ({
    q: [...P(p, z0), ...P(q, z0), ...P(q, z1), ...P(p, z1)],
    tone: toneOf(nx),
    x0: p.x, y0: p.y, g0: p.g, x1: q.x, y1: q.y, g1: q.g, z0, z1, s0: p.s, s1: q.s,
  });

  // Long faces: B faces outward (+normal), A inward (-normal). Visible ones turn toward the viewer.
  const side = (line: LinePt[], sign: number) => {
    const vis: boolean[] = [];
    for (let k = 0; k + 1 < line.length; k++) {
      const p = line[k], q = line[k + 1];
      if (Math.hypot(q.x - p.x, q.y - p.y) < 1e-5) { vis.push(vis[vis.length - 1] ?? false); continue; }
      const e = edgeAt(path, (p.s + q.s) / 2);
      const nx = path.nx[e] * sign, ny = path.ny[e] * sign;
      const v = ny > VISIBLE;
      vis.push(v);
      if (v) faces.push(faceOf(sign > 0 ? p : q, sign > 0 ? q : p, nx));
    }
    // Base line under visible faces, and upright edges at corners and silhouettes.
    let run: number[] = [];
    const flushBase = () => { if (run.length >= 4) ink.push({ pts: run, w: z0 <= 0.01 ? 1.6 * lw : 0.9 * lw }); run = []; };
    for (let k = 0; k + 1 < line.length; k++) {
      if (vis[k]) {
        if (run.length === 0) run.push(...P(line[k], z0));
        run.push(...P(line[k + 1], z0));
      } else flushBase();
    }
    flushBase();
    for (let k = 1; k + 1 < line.length; k++) {
      const a = vis[k - 1], b = vis[k];
      const p = line[k];
      if ((a !== b) || (a && b && cornerAt(path, p.s))) {
        // A silhouette on the shaded (right) side gets the heavier line.
        const right = a && !b;
        ink.push({ pts: [...P(p, z0), ...P(p, z1)], w: right ? 1.5 * lw : lw });
      }
    }
    return vis;
  };
  const visB = side(B, 1);
  const visA = side(A, -1);

  // End caps.
  const cap = (pA: LinePt, pB: LinePt, forward: boolean, visNext: boolean) => {
    // Normal of the cap: perpendicular to A->B, pointing away from the band.
    let cx = pB.y - pA.y, cy = -(pB.x - pA.x);
    const len = Math.hypot(cx, cy) || 1;
    cx /= len; cy /= len;
    const e = edgeAt(path, pA.s);
    const tdot = cx * path.tx[e] + cy * path.ty[e];
    if ((forward && tdot < 0) || (!forward && tdot > 0)) { cx = -cx; cy = -cy; }
    const v = cy > VISIBLE;
    if (v) faces.push(faceOf(forward ? pA : pB, forward ? pB : pA, cx));
    if (v || visNext) {
      ink.push({ pts: [...P(pA, z0), ...P(pA, z1)], w: lw });
      ink.push({ pts: [...P(pB, z0), ...P(pB, z1)], w: cx > 0 ? 1.5 * lw : lw });
    }
    if (v) ink.push({ pts: [...P(pA, z0), ...P(pB, z0)], w: z0 <= 0.01 ? 1.6 * lw : 0.9 * lw });
  };
  if (capStart) cap(A[0], B[0], false, visB[0] || visA[0]);
  if (capEnd) cap(A[A.length - 1], B[B.length - 1], true, visB[visB.length - 1] || visA[visA.length - 1]);

  // Top polygon: A forward, B backward.
  const top: number[] = [];
  for (const p of A) top.push(...P(p, z1));
  for (let k = B.length - 1; k >= 0; k--) top.push(...P(B[k], z1));
  const lineOf = (line: LinePt[]) => line.flatMap((p) => P(p, z1));
  ink.push({ pts: lineOf(B), w: visB.some((v) => v) ? 0.8 * lw : lw });
  ink.push({ pts: lineOf(A), w: visA.some((v) => v) ? 0.8 * lw : lw });
  if (capStart) ink.push({ pts: [...P(A[0], z1), ...P(B[0], z1)], w: 0.9 * lw });
  if (capEnd) ink.push({ pts: [...P(A[A.length - 1], z1), ...P(B[B.length - 1], z1)], w: 0.9 * lw });

  let y = -Infinity;
  for (const p of A) y = Math.max(y, p.y);
  for (const p of B) y = Math.max(y, p.y);
  return { type: "band", mat: part.mat, topMat: part.topMat, faces, top, topA: A, topB: B, topZ: z1, ink, shape, tip: part.tip, y, z0 };
}

function cornerAt(path: Path, s: number): boolean {
  const L = locate(path, s);
  return L.at >= 0 && path.turn[L.at] > 0.2;
}

function logOp(path: Path, c: number, part: PartGeom): CylinderOp {
  const p = pointAt(path, c, (part.a + part.b) / 2);
  const r = Math.min(part.length, part.b - part.a) / 2;
  return { type: "cylinder", cx: p.x, cy: p.y, g: p.g, r, z0: part.z0, z1: part.z1, mat: part.mat, topMat: part.topMat, tip: part.tip, y: p.y + r, z: part.z0 };
}

// ── Nodes ─────────────────────────────────────────────────────────────────────

function buildNode(id: string, shape: Shape, style: StructureStyle, path: Path, node: ResolvedNode, out: Drawable[]): void {
  const mat = materialOf(style, node.def.material);
  const walk = style.parts.find((p) => p.topMaterial) ? materialOf(style, style.parts.find((p) => p.topMaterial)!.topMaterial) : mat;
  const ops: Op[] = [];
  const crown = style.crown;
  const H = node.h;

  const crownOps = (ring: number[], corners: boolean) => {
    if (!crown) return;
    const vertexOf = ring.map((_, i) => (i % 2 === 0 && corners ? i / 2 : -1)).filter((_, i) => i % 2 === 0);
    const cpath = buildPath(ring, true, vertexOf, vertexOf.map(() => 0), () => node.g, false);
    if (!cpath) return;
    const cmat = materialOf(style, crown.material);
    const band: PartGeom = { a: -crown.thick, b: 0, z0: H, z1: H + crown.low, mat: cmat, topMat: cmat, repeat: false, length: 1, spacing: 1, shape: "box", tip: 0 };
    const pieces = Math.max(4, Math.round(cpath.total / 3));
    for (let k = 0; k < pieces; k++) {
      const s0 = (cpath.total * k) / pieces, s1 = (cpath.total * (k + 1)) / pieces;
      const op = bandOp(cpath, s0, s1, s0, s1, band, false, false, "box");
      if (op) ops.push(op);
    }
    if (crown.merlon > 0 && crown.high > crown.low) {
      const merlon: PartGeom = { ...band, z0: H + crown.low, z1: H + crown.high };
      const cornerS = corners ? cpath.vtxAt.map((i) => cpath.s[i]) : [];
      const edges = corners ? [...cornerS, cpath.total] : [0, cpath.total];
      let last = -Infinity;
      const centres: number[] = [];
      for (let k = 0; k + 1 < edges.length; k++) {
        for (const c of repeatCentres(edges[k], edges[k + 1], crown.merlon, crown.spacing)) {
          if (c - last < crown.merlon * 0.5) continue;
          centres.push(c); last = c;
        }
      }
      if (centres.length > 1 && centres[0] + cpath.total - centres[centres.length - 1] < crown.merlon * 0.5) centres.pop();
      for (const c of centres) {
        const op = bandOp(cpath, c - crown.merlon / 2, c + crown.merlon / 2, c - crown.merlon / 2, c + crown.merlon / 2, merlon, true, true, "box");
        if (op) { op.near = crown.merlon; op.nearPx = SPARSE_PX; ops.push(op); }
      }
    }
  };

  const roofMat = materialOf(style, node.def.roofMaterial);
  if (node.kind === "tower-round") {
    ops.push({ type: "cylinder", cx: node.x, cy: node.y, g: node.g, r: node.r, z0: 0, z1: H, mat, topMat: walk, tip: 0, y: node.y, z: 0 });
    const N = Math.max(24, Math.min(64, Math.round(node.r * 6)));
    if (node.roof === "cone") {
      const R = node.r + 0.35;
      const ring: number[] = [];
      for (let k = 0; k < N; k++) ring.push(node.x + Math.cos((k / N) * Math.PI * 2) * R, node.y + Math.sin((k / N) * Math.PI * 2) * R);
      ops.push({ type: "roof", ring, cx: node.x, cy: node.y, g: node.g, z: H, apex: H + node.r * 1.9, mat: roofMat, smooth: true, y: node.y + R, zs: H });
    } else {
      const ring: number[] = [];
      for (let k = 0; k < N; k++) ring.push(node.x + Math.cos((k / N) * Math.PI * 2) * node.r, node.y + Math.sin((k / N) * Math.PI * 2) * node.r);
      crownOps(ring, false);
    }
  } else if (node.kind === "tower-square" || node.kind === "gatehouse") {
    const hw = node.w / 2, hd = (node.kind === "gatehouse" ? node.d : node.w) / 2;
    const corner = (u: number, v: number) => [node.x + node.tx * u + node.nx * v, node.y + node.ty * u + node.ny * v];
    const ring = [...corner(-hw, -hd), ...corner(hw, -hd), ...corner(hw, hd), ...corner(-hw, hd)];
    ops.push({ type: "prism", pts: ring, g: node.g, z0: 0, z1: H, mat, topMat: walk, y: node.y, z: 0 });
    if (node.kind === "gatehouse") {
      // The passage through it: an arch on whichever side faces the viewer.
      for (const sgn of [1, -1]) {
        if (node.ny * sgn <= VISIBLE) continue;
        const a = corner(-node.gw / 2 * sgn, hd * sgn), b = corner(node.gw / 2 * sgn, hd * sgn);
        ops.push({
          type: "arch", x0: a[0], y0: a[1], x1: b[0], y1: b[1], g: node.g, w: node.gw, h: Math.min(node.gh, H - 0.5), z0: 0,
          mat: materialOf(style, node.def.leaf), pattern: "planks", y: Math.max(a[1], b[1]) + 0.01,
        });
      }
    }
    if (node.roof === "pyramid") {
      const o = 0.35;
      const eaves = [...corner(-hw - o, -hd - o), ...corner(hw + o, -hd - o), ...corner(hw + o, hd + o), ...corner(-hw - o, hd + o)];
      ops.push({ type: "roof", ring: eaves, cx: node.x, cy: node.y, g: node.g, z: H, apex: H + Math.min(hw, hd) * 1.5, mat: roofMat, smooth: false, y: node.y + hd, zs: H });
    } else {
      crownOps(ring, true);
    }
  } else if (node.kind === "gate" && node.def.cut) {
    // A gate across a gap: posts each side and the leaf between.
    const post = node.def.post;
    const size = post?.size ?? 0.25;
    const postH = evalExpr(post?.h, segmentHeight(shape, node.v % Math.max(1, segmentCount(shape))), shape.t, node.gh + 0.15);
    const pmat = materialOf(style, post?.material ?? node.def.leaf);
    for (const sgn of [-1, 1]) {
      const c = node.s + sgn * (node.gw / 2 + size / 2);
      const part: PartGeom = { a: -size / 2, b: size / 2, z0: 0, z1: postH, mat: pmat, topMat: pmat, repeat: true, length: size, spacing: size, shape: "box", tip: 0 };
      const op = bandOp(path, c - size / 2, c + size / 2, c - size / 2, c + size / 2, part, true, true, "box");
      if (op) out.push(finishDrawable(id, [op], -1, node.v));
    }
    const pa = pointAt(path, node.s - node.gw / 2, 0), pb = pointAt(path, node.s + node.gw / 2, 0);
    out.push(finishDrawable(id, [{
      type: "leaf", x0: pa.x, y0: pa.y, x1: pb.x, y1: pb.y, g: (pa.g + pb.g) / 2, w: node.gw, h: node.gh, z0: 0.08,
      mat: materialOf(style, node.def.leaf), pattern: node.def.leafPattern ?? "planks", y: Math.max(pa.y, pb.y),
    }], -1, node.v));
    return;
  } else {
    return;
  }
  out.push(finishDrawable(id, ops, -1, node.v));
}

// Sort a drawable's ops (lower first, then back to front), and work out its key, bounds, shadow
// and silhouette.
function finishDrawable(id: string, ops: Op[], segment: number, vertex: number): Drawable {
  const zOf = (op: Op) => (op.type === "band" ? op.z0 : op.type === "cylinder" || op.type === "prism" ? op.z : op.type === "roof" ? op.zs + 0.001 : op.z0 + 0.0005);
  const isDecal = (op: Op) => op.type === "arch";
  ops.sort((a, b) => (isDecal(a) ? 1 : 0) - (isDecal(b) ? 1 : 0) || zOf(a) - zOf(b) || a.y - b.y);

  const ground: number[] = []; // footprint points: x, y, g, topZ
  // Small blocks (merlons, posts) cast no shadow of their own when there is a solid body to cast one.
  const solid = ops.some((op) => op.type !== "band" || op.near === undefined);
  let key = -Infinity;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const addScreen = (x: number, y: number) => {
    if (x < x0) x0 = x; if (x > x1) x1 = x;
    if (y < y0) y0 = y; if (y > y1) y1 = y;
  };
  for (const op of ops) {
    switch (op.type) {
      case "band":
        for (let i = 0; i < op.top.length; i += 2) addScreen(op.top[i], op.top[i + 1]);
        for (const f of op.faces) for (let i = 0; i < 8; i += 2) addScreen(f.q[i], f.q[i + 1]);
        for (const p of [...op.topA, ...op.topB]) {
          key = Math.max(key, p.y);
          if (op.far !== undefined || (solid && op.near !== undefined)) continue;
          ground.push(p.x, p.y, p.g, op.topZ + op.tip);
        }
        if (op.tip > 0) for (const p of [...op.topA, ...op.topB]) addScreen(p.x, p.y - p.g - op.topZ - op.tip);
        break;
      case "cylinder": {
        const top = op.z1 + op.tip;
        addScreen(op.cx - op.r, op.cy - op.g - top - op.r);
        addScreen(op.cx + op.r, op.cy - op.g - op.z0 + op.r);
        for (let k = 0; k < 12; k++) ground.push(op.cx + Math.cos(k * Math.PI / 6) * op.r, op.cy + Math.sin(k * Math.PI / 6) * op.r, op.g, top);
        key = Math.max(key, op.cy + op.r);
        break;
      }
      case "prism":
        for (let i = 0; i < op.pts.length; i += 2) {
          addScreen(op.pts[i], op.pts[i + 1] - op.g - op.z0);
          addScreen(op.pts[i], op.pts[i + 1] - op.g - op.z1);
          ground.push(op.pts[i], op.pts[i + 1], op.g, op.z1);
          key = Math.max(key, op.pts[i + 1]);
        }
        break;
      case "roof":
        for (let i = 0; i < op.ring.length; i += 2) {
          addScreen(op.ring[i], op.ring[i + 1] - op.g - op.z);
          ground.push(op.ring[i], op.ring[i + 1], op.g, op.z);
        }
        addScreen(op.cx, op.cy - op.g - op.apex);
        ground.push(op.cx, op.cy, op.g, op.apex);
        break;
      case "arch":
      case "leaf":
        addScreen(op.x0, op.y0 - op.g - op.z0); addScreen(op.x1, op.y1 - op.g - op.z0);
        addScreen(op.x0, op.y0 - op.g - op.z0 - op.h); addScreen(op.x1, op.y1 - op.g - op.z0 - op.h);
        ground.push(op.x0, op.y0, op.g, op.z0 + op.h, op.x1, op.y1, op.g, op.z0 + op.h);
        key = Math.max(key, op.y0, op.y1);
        break;
    }
  }
  // Shadow: the footprint and its copy thrown by the sun, as one hull.
  const shadowPts: number[] = [];
  const hullPts: number[] = [];
  for (let i = 0; i < ground.length; i += 4) {
    const x = ground[i], y = ground[i + 1], g = ground[i + 2], z = ground[i + 3];
    shadowPts.push(x, y - g, x + SUN_X * z, y - g + SUN_Y * z);
    hullPts.push(x, y - g, x, y - g - z);
  }
  const shadow = convexHull(shadowPts);
  for (let i = 0; i < shadow.length; i += 2) addScreen(shadow[i], shadow[i + 1]);
  const pad = 0.6;
  return {
    id, key: Number.isFinite(key) ? key : 0, ops, shadow, hull: convexHull(hullPts), segment, vertex,
    bounds: [x0 - pad, y0 - pad, x1 + pad, y1 + pad],
  };
}

// Andrew's monotone chain; returns x, y pairs, counter-clockwise in y-down screen terms.
export function convexHull(flat: number[]): number[] {
  const pts: [number, number][] = [];
  for (let i = 0; i < flat.length; i += 2) pts.push([flat[i], flat[i + 1]]);
  if (pts.length < 3) return flat.slice();
  pts.sort((p, q) => p[0] - q[0] || p[1] - q[1]);
  const cross = (o: number[], a: number[], b: number[]) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower: [number, number][] = [], upper: [number, number][] = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  upper.pop(); lower.pop();
  return [...lower, ...upper].flat();
}

export function pointInPolygon(x: number, y: number, poly: number[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 2; i < poly.length; j = i, i += 2) {
    const xi = poly[i], yi = poly[i + 1], xj = poly[j], yj = poly[j + 1];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

// The front-most drawable of any structure under a projected point.
export function hitStructures(built: Iterable<BuiltStructure>, x: number, y: number, tolerance: number, accept: (b: BuiltStructure) => boolean): { built: BuiltStructure; drawable: Drawable } | null {
  let best: { built: BuiltStructure; drawable: Drawable } | null = null;
  for (const b of built) {
    if (!accept(b)) continue;
    const [bx0, by0, bx1, by1] = b.bounds;
    if (x < bx0 - tolerance || x > bx1 + tolerance || y < by0 - tolerance || y > by1 + tolerance) continue;
    for (const d of b.drawables) {
      if (best && d.key <= best.drawable.key) continue;
      const [dx0, dy0, dx1, dy1] = d.bounds;
      if (x < dx0 - tolerance || x > dx1 + tolerance || y < dy0 - tolerance || y > dy1 + tolerance) continue;
      if (pointInPolygon(x, y, d.hull) || nearPolygon(x, y, d.hull, tolerance)) best = { built: b, drawable: d };
    }
  }
  return best;
}

function nearPolygon(x: number, y: number, poly: number[], tol: number): boolean {
  if (tol <= 0) return false;
  for (let i = 0, j = poly.length - 2; i < poly.length; j = i, i += 2) {
    if (distToSegment(x, y, poly[j], poly[j + 1], poly[i], poly[i + 1]) <= tol) return true;
  }
  return false;
}

export function distToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax, dy = by - ay;
  const l2 = dx * dx + dy * dy;
  const t = l2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2)) : 0;
  return Math.hypot(px - (ax + dx * t), py - (ay + dy * t));
}

// The nearest point of a shape's centre line (ground coordinates): segment, distance, the point and
// the distance along that segment's chord (0..1).
export function nearestOnShape(shape: { pts: number[]; closed: boolean; bulge: number[] }, x: number, y: number): { seg: number; dist: number; x: number; y: number } | null {
  const n = shape.pts.length / 2;
  const segs = segmentCount(shape);
  let best: { seg: number; dist: number; x: number; y: number } | null = null;
  for (let s = 0; s < segs; s++) {
    const j = (s + 1) % n;
    const ax = shape.pts[s * 2], ay = shape.pts[s * 2 + 1];
    const pts = [ax, ay, ...segmentPoints(ax, ay, shape.pts[j * 2], shape.pts[j * 2 + 1], shape.bulge[s] ?? 0, 0.05, 1e9)];
    for (let k = 0; k + 3 < pts.length; k += 2) {
      const dx = pts[k + 2] - pts[k], dy = pts[k + 3] - pts[k + 1];
      const l2 = dx * dx + dy * dy;
      const t = l2 > 0 ? Math.max(0, Math.min(1, ((x - pts[k]) * dx + (y - pts[k + 1]) * dy) / l2)) : 0;
      const px = pts[k] + dx * t, py = pts[k + 1] + dy * t;
      const d = Math.hypot(x - px, y - py);
      if (!best || d < best.dist) best = { seg: s, dist: d, x: px, y: py };
    }
  }
  return best;
}
