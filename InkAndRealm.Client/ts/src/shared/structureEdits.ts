// Edits to a structure's shape made on the canvas (editor/structureTool.ts): new lines, rectangles
// and circles, inserting and removing corners (keeping each arc's curve and every per-vertex and
// per-segment setting in step), extending and moving. C# (StructureShape) checks and stores the result.

import { NodeData, SegData, Shape, arcOf, segmentCount } from "./structures";

export function newShape(pts: number[], closed: boolean, h: number, t: number, bulge: number[] = [], corners: string | null = null): Shape {
  const n = pts.length / 2;
  const segs = closed ? n : Math.max(0, n - 1);
  return {
    pts: pts.slice(),
    closed,
    h,
    t,
    bulge: Array.from({ length: segs }, (_, i) => bulge[i] ?? 0),
    segs: Array.from({ length: segs }, () => null),
    nodes: Array.from({ length: n }, () => (corners ? { k: corners } : null)),
    flip: false,
  };
}

export function cloneShape(s: Shape): Shape {
  return {
    ...s,
    pts: s.pts.slice(),
    bulge: s.bulge.slice(),
    segs: s.segs.map((x) => (x ? { ...x } : null)),
    nodes: s.nodes.map((x) => (x ? { ...x } : null)),
    skin: s.skin ? Object.fromEntries(Object.entries(s.skin).map(([k, v]) => [k, { ...v }])) : undefined,
  };
}

// Every per-segment and per-vertex array the length the shape needs.
export function padShape(s: Shape): Shape {
  const n = s.pts.length / 2, segs = segmentCount(s);
  const out = cloneShape(s);
  out.bulge = Array.from({ length: segs }, (_, i) => out.bulge[i] ?? 0);
  out.segs = Array.from({ length: segs }, (_, i) => out.segs[i] ?? null);
  out.nodes = Array.from({ length: n }, (_, i) => out.nodes[i] ?? null);
  return out;
}

const round = (v: number) => Math.round(v * 1000) / 1000;

// The JSON C# stores (StructureShape.ToJson's fields; C# normalizes it).
export function shapeJson(s: Shape): string {
  const out: Record<string, unknown> = { pts: s.pts.map(round), h: round(s.h), t: round(s.t) };
  if (s.closed) out.closed = true;
  if (s.bulge.some((b) => Math.abs(b) > 1e-4)) out.bulge = s.bulge.map((b) => Math.round(b * 1e5) / 1e5);
  if (s.segs.some((x) => x && (x.gap || x.h !== undefined))) out.segs = s.segs.map((x) => (x && (x.gap || x.h !== undefined) ? clean(x) : null));
  if (s.nodes.some((x) => x)) out.nodes = s.nodes.map((x) => (x ? clean(x) : null));
  if (s.flip) out.flip = true;
  if (s.skin && Object.keys(s.skin).length) {
    // Sorted by material, as C# writes it.
    out.skin = Object.fromEntries(Object.keys(s.skin).sort().map((k) => [k, s.skin![k].v ? { s: s.skin![k].s, v: s.skin![k].v } : { s: s.skin![k].s }]));
  }
  return JSON.stringify(out);
}

function clean<T extends object>(o: T): T {
  const r: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== null && v !== false) r[k] = v;
  return r as T;
}

// The bulges of the two parts of an arc split at (px, py), a point on it.
export function splitBulge(ax: number, ay: number, bx: number, by: number, bulge: number, px: number, py: number): [number, number] {
  const a = arcOf(ax, ay, bx, by, bulge);
  if (!a) return [0, 0];
  const angA = Math.atan2(ay - a.cy, ax - a.cx), angP = Math.atan2(py - a.cy, px - a.cx);
  let sweep1 = (angP - angA) * a.dir;
  while (sweep1 < 0) sweep1 += Math.PI * 2;
  while (sweep1 > Math.PI * 2) sweep1 -= Math.PI * 2;
  sweep1 = Math.min(sweep1, a.sweep);
  const sweep2 = Math.max(0, a.sweep - sweep1);
  const sign = Math.sign(bulge);
  return [sign * Math.tan(sweep1 / 4), sign * Math.tan(sweep2 / 4)];
}

// The point on segment seg's arc (or chord) nearest (x, y).
export function projectOnSegment(s: Shape, seg: number, x: number, y: number): { x: number; y: number } {
  const n = s.pts.length / 2, j = (seg + 1) % n;
  const ax = s.pts[seg * 2], ay = s.pts[seg * 2 + 1], bx = s.pts[j * 2], by = s.pts[j * 2 + 1];
  const a = arcOf(ax, ay, bx, by, s.bulge[seg] ?? 0);
  if (!a) {
    const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
    const t = l2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l2)) : 0;
    return { x: ax + dx * t, y: ay + dy * t };
  }
  // Clamp the angle to the arc's span.
  const angA = Math.atan2(ay - a.cy, ax - a.cx);
  let rel = (Math.atan2(y - a.cy, x - a.cx) - angA) * a.dir;
  while (rel < 0) rel += Math.PI * 2;
  while (rel >= Math.PI * 2) rel -= Math.PI * 2;
  if (rel > a.sweep) rel = rel - a.sweep < Math.PI * 2 - rel ? a.sweep : 0;
  const ang = angA + rel * a.dir;
  return { x: a.cx + Math.cos(ang) * a.r, y: a.cy + Math.sin(ang) * a.r };
}

// A new corner on segment seg at (x, y) (projected onto it). The new vertex is seg + 1; both halves
// keep the segment's settings, and an arc stays the same curve.
export function insertVertex(src: Shape, seg: number, x: number, y: number, node: NodeData | null = null): Shape {
  const s = padShape(src);
  const n = s.pts.length / 2, j = (seg + 1) % n;
  const p = projectOnSegment(s, seg, x, y);
  const [b1, b2] = splitBulge(s.pts[seg * 2], s.pts[seg * 2 + 1], s.pts[j * 2], s.pts[j * 2 + 1], s.bulge[seg] ?? 0, p.x, p.y);
  s.pts.splice((seg + 1) * 2, 0, p.x, p.y);
  s.bulge.splice(seg, 1, b1, b2);
  const segData: SegData | null = s.segs[seg] ? { ...s.segs[seg]! } : null;
  s.segs.splice(seg + 1, 0, segData);
  s.nodes.splice(seg + 1, 0, node);
  return s;
}

// Removes vertex v; its two segments become one straight segment with the first one's settings.
// Null when too few points would remain.
export function removeVertex(src: Shape, v: number): Shape | null {
  const s = padShape(src);
  const n = s.pts.length / 2;
  if (n - 1 < (s.closed ? 3 : 2)) return null;
  s.pts.splice(v * 2, 2);
  s.nodes.splice(v, 1);
  if (!s.closed && v === 0) {
    s.bulge.splice(0, 1);
    s.segs.splice(0, 1);
  } else if (!s.closed && v === n - 1) {
    s.bulge.splice(n - 2, 1);
    s.segs.splice(n - 2, 1);
  } else {
    const before = (v - 1 + n) % n;
    // Segment `before` now runs to the vertex after v; segment v goes.
    s.bulge[before] = 0;
    s.bulge.splice(v % s.bulge.length, 1);
    s.segs.splice(v % s.segs.length, 1);
    if (s.closed && v === 0) {
      // The closing segment was n-1 (now the last); nothing else moves.
    }
  }
  return padShape(s);
}

export function moveShape(src: Shape, dx: number, dy: number): Shape {
  const s = cloneShape(src);
  for (let i = 0; i < s.pts.length; i += 2) { s.pts[i] += dx; s.pts[i + 1] += dy; }
  return s;
}

// Adds drawn points to an open line's start or end (the first drawn point is that end itself).
export function extendShape(src: Shape, atEnd: boolean, drawn: number[], corners: string | null): Shape {
  const s = padShape(src);
  const added = drawn.slice(2);
  const k = added.length / 2;
  if (k === 0) return s;
  if (atEnd) {
    s.pts.push(...added);
    for (let i = 0; i < k; i++) { s.bulge.push(0); s.segs.push(null); s.nodes.push(corners ? { k: corners } : null); }
  } else {
    const rev: number[] = [];
    for (let i = added.length - 2; i >= 0; i -= 2) rev.push(added[i], added[i + 1]);
    s.pts.unshift(...rev);
    for (let i = 0; i < k; i++) { s.bulge.unshift(0); s.segs.unshift(null); s.nodes.unshift(corners ? { k: corners } : null); }
  }
  return s;
}

// Closes an open line (its last point joins its first).
export function closeShape(src: Shape): Shape {
  const s = padShape(src);
  if (s.closed || s.pts.length / 2 < 3) return s;
  s.closed = true;
  s.bulge.push(0);
  s.segs.push(null);
  return s;
}

export function rectPoints(x0: number, y0: number, x1: number, y1: number): number[] {
  const ax = Math.min(x0, x1), bx = Math.max(x0, x1), ay = Math.min(y0, y1), by = Math.max(y0, y1);
  return [ax, ay, bx, ay, bx, by, ax, by];
}

// A circle as arcs: about one corner per 35 m of wall, 4 to 16 of them.
export function circlePoints(cx: number, cy: number, r: number): { pts: number[]; bulge: number[] } {
  const n = Math.max(4, Math.min(16, Math.round((2 * Math.PI * r) / 35)));
  const pts: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = -Math.PI / 2 + (i * 2 * Math.PI) / n;
    pts.push(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
  }
  // Increasing angle runs clockwise on screen; the outward bulge is negative (see arcOf).
  const b = -Math.tan(Math.PI / (2 * n));
  return { pts, bulge: Array.from({ length: n }, () => b) };
}

// Length of a flat polyline.
export function polylineLength(pts: number[], closed = false): number {
  let L = 0;
  const n = pts.length / 2;
  for (let i = 1; i < n; i++) L += Math.hypot(pts[i * 2] - pts[i * 2 - 2], pts[i * 2 + 1] - pts[i * 2 - 1]);
  if (closed && n > 2) L += Math.hypot(pts[0] - pts[(n - 1) * 2], pts[1] - pts[(n - 1) * 2 + 1]);
  return L;
}
