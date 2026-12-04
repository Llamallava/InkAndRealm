// Rivers (refactor-plan.md, section G): a path of (x, y, width) points from source to mouth. Pure
// functions shared by the river tool (drawing, snapping, editing) and the ground painter (outline).
// Covered by ts/test/rivers.test.ts.

import { decode } from "./geometryBlob";
import type { MapMirror } from "./mirror";

export const STRIDE = 3;
// A new river's source is this fraction of its mouth width.
export const SOURCE_RATIO = 0.25;
// A tributary's mouth takes this fraction of the width where it meets the river it joins.
export const JOIN_WIDTH = 0.7;
export const MIN_WIDTH = 0.2; // meters

// The river's points (flat x, y, width), or an empty array.
export function riverPoints(path: string | null | undefined): Float32Array {
  const rings = decode(path).rings;
  return rings.length > 0 ? rings[0] : new Float32Array(0);
}

// ── Drawing ──────────────────────────────────────────────────────────────────────

// Ramer-Douglas-Peucker on flat x/y pairs (keeps the ends).
export function simplify(points: ArrayLike<number>, tolerance: number): number[] {
  const n = points.length / 2;
  if (n <= 2) return Array.from(points);
  const keep = new Uint8Array(n);
  keep[0] = keep[n - 1] = 1;
  const stack: [number, number][] = [[0, n - 1]];
  while (stack.length > 0) {
    const [a, b] = stack.pop()!;
    const ax = points[a * 2], ay = points[a * 2 + 1], bx = points[b * 2], by = points[b * 2 + 1];
    const dx = bx - ax, dy = by - ay, len = Math.hypot(dx, dy);
    let worst = -1, worstD = tolerance;
    for (let i = a + 1; i < b; i++) {
      const px = points[i * 2] - ax, py = points[i * 2 + 1] - ay;
      const d = len > 0 ? Math.abs(px * dy - py * dx) / len : Math.hypot(px, py);
      if (d > worstD) { worstD = d; worst = i; }
    }
    if (worst >= 0) {
      keep[worst] = 1;
      stack.push([a, worst], [worst, b]);
    }
  }
  const out: number[] = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push(points[i * 2], points[i * 2 + 1]);
  return out;
}

// Widths along a drawn line (flat x/y pairs): from `source` at the first point to `mouth` at the
// last, by distance along the line (eased, so most of the widening happens downstream).
export function taper(points: ArrayLike<number>, source: number, mouth: number): number[] {
  const n = points.length / 2;
  const along = new Float64Array(n);
  for (let i = 1; i < n; i++) {
    along[i] = along[i - 1] + Math.hypot(points[i * 2] - points[i * 2 - 2], points[i * 2 + 1] - points[i * 2 - 1]);
  }
  const total = along[n - 1] || 1;
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const t = Math.pow(along[i] / total, 0.8);
    out.push(points[i * 2], points[i * 2 + 1], Math.max(MIN_WIDTH, source + (mouth - source) * t));
  }
  return out;
}

// ── Centerline and outline ───────────────────────────────────────────────────────

// Centripetal Catmull-Rom through the points (stride 3), sampled about every `step` meters (or
// finer for narrow water). Returns flat x, y, width samples, ends included.
export function centerline(points: ArrayLike<number>, step?: number): number[] {
  const n = points.length / STRIDE;
  if (n === 0) return [];
  if (n === 1) return [points[0], points[1], points[2]];
  const P = (i: number) => {
    const j = Math.max(0, Math.min(n - 1, i));
    return [points[j * 3], points[j * 3 + 1], points[j * 3 + 2]];
  };
  const out: number[] = [points[0], points[1], points[2]];
  for (let i = 0; i < n - 1; i++) {
    let p0 = P(i - 1);
    const p1 = P(i), p2 = P(i + 1);
    let p3 = P(i + 2);
    // Mirrored phantom points at the ends keep the end tangents along the first/last segment.
    if (i === 0) p0 = [2 * p1[0] - p2[0], 2 * p1[1] - p2[1], p1[2]];
    if (i === n - 2) p3 = [2 * p2[0] - p1[0], 2 * p2[1] - p1[1], p2[2]];
    const len = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
    const spacing = step ?? Math.max(0.5, Math.min(p1[2], p2[2]) * 0.6);
    const segments = Math.max(1, Math.min(48, Math.ceil(len / spacing)));
    // Knots by the square root of the distance (centripetal): no cusps or loops within a segment.
    const knot = (a: number[], b: number[]) => Math.max(1e-6, Math.sqrt(Math.hypot(b[0] - a[0], b[1] - a[1])));
    const t0 = 0, t1 = t0 + knot(p0, p1), t2 = t1 + knot(p1, p2), t3 = t2 + knot(p2, p3);
    for (let s = 1; s <= segments; s++) {
      const u = s / segments;
      const t = t1 + (t2 - t1) * u;
      const xy = [0, 1].map((k) => {
        const a1 = ((t1 - t) / (t1 - t0)) * p0[k] + ((t - t0) / (t1 - t0)) * p1[k];
        const a2 = ((t2 - t) / (t2 - t1)) * p1[k] + ((t - t1) / (t2 - t1)) * p2[k];
        const a3 = ((t3 - t) / (t3 - t2)) * p2[k] + ((t - t2) / (t3 - t2)) * p3[k];
        const b1 = ((t2 - t) / (t2 - t0)) * a1 + ((t - t0) / (t2 - t0)) * a2;
        const b2 = ((t3 - t) / (t3 - t1)) * a2 + ((t - t1) / (t3 - t1)) * a3;
        return ((t2 - t) / (t2 - t1)) * b1 + ((t - t1) / (t2 - t1)) * b2;
      });
      out.push(xy[0], xy[1], p1[2] + (p2[2] - p1[2]) * u);
    }
  }
  return out;
}

// The water's outline around centerline samples: left bank down, a rounded mouth, right bank up,
// a rounded source. Widths below minWidth are drawn at minWidth (about a pixel and a bit).
export function outline(samples: ArrayLike<number>, minWidth = 0): number[] {
  const n = samples.length / STRIDE;
  if (n < 2) return [];
  const left: number[] = [], right: number[] = [];
  const dir = (i: number) => {
    const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1);
    let dx = samples[b * 3] - samples[a * 3], dy = samples[b * 3 + 1] - samples[a * 3 + 1];
    const len = Math.hypot(dx, dy) || 1;
    dx /= len; dy /= len;
    return [dx, dy];
  };
  for (let i = 0; i < n; i++) {
    const [dx, dy] = dir(i);
    const r = Math.max(samples[i * 3 + 2], minWidth) / 2;
    const x = samples[i * 3], y = samples[i * 3 + 1];
    left.push(x - dy * r, y + dx * r);
    right.push(x + dy * r, y - dx * r);
  }
  const cap = (i: number, sign: number, out: number[]) => {
    // Half circle around sample i, from the left bank to the right (mouth) or back (source).
    const [dx, dy] = dir(i);
    const r = Math.max(samples[i * 3 + 2], minWidth) / 2;
    const x = samples[i * 3], y = samples[i * 3 + 1];
    const start = Math.atan2(dx, -dy); // angle of the left-bank offset (-dy, dx)
    for (let k = 1; k < 8; k++) {
      const a = start - sign * (Math.PI * k) / 8;
      out.push(x + Math.cos(a) * r, y + Math.sin(a) * r);
    }
  };
  const ring: number[] = [...left];
  cap(n - 1, 1, ring);
  for (let i = n - 1; i >= 0; i--) ring.push(right[i * 2], right[i * 2 + 1]);
  const source: number[] = [];
  cap(0, -1, source);
  // The source cap runs from the right bank back to the left: reverse the left-to-right half circle.
  for (let i = source.length - 2; i >= 0; i -= 2) ring.push(source[i], source[i + 1]);
  return ring;
}

export function bounds(samples: ArrayLike<number>, pad = 0): [number, number, number, number] {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, w = 0;
  for (let i = 0; i < samples.length; i += STRIDE) {
    x0 = Math.min(x0, samples[i]); x1 = Math.max(x1, samples[i]);
    y0 = Math.min(y0, samples[i + 1]); y1 = Math.max(y1, samples[i + 1]);
    w = Math.max(w, samples[i + 2]);
  }
  const p = w / 2 + pad;
  return [x0 - p, y0 - p, x1 + p, y1 + p];
}

// ── Snapping and hit testing ─────────────────────────────────────────────────────

export interface Nearest {
  distance: number;
  x: number;
  y: number;
  width: number;
  segment: number; // index of the sample segment
}

// Closest point on a polyline of samples (stride 3), widths interpolated.
export function nearestOn(samples: ArrayLike<number>, x: number, y: number): Nearest | null {
  const n = samples.length / STRIDE;
  if (n === 0) return null;
  let best: Nearest = { distance: Math.hypot(samples[0] - x, samples[1] - y), x: samples[0], y: samples[1], width: samples[2], segment: 0 };
  for (let i = 0; i + 1 < n; i++) {
    const ax = samples[i * 3], ay = samples[i * 3 + 1], bx = samples[i * 3 + 3], by = samples[i * 3 + 4];
    const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
    const t = l2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l2)) : 0;
    const px = ax + dx * t, py = ay + dy * t;
    const d = Math.hypot(px - x, py - y);
    if (d < best.distance) {
      best = { distance: d, x: px, y: py, width: samples[i * 3 + 2] + (samples[i * 3 + 5] - samples[i * 3 + 2]) * t, segment: i };
    }
  }
  return best;
}

// Centerline samples per river, cached by its stored path.
const sampleCache = new Map<string, { path: string; samples: number[] }>();

export function samplesOf(id: string, path: string): number[] {
  const cached = sampleCache.get(id);
  if (cached && cached.path === path) return cached.samples;
  const samples = centerline(riverPoints(path));
  if (sampleCache.size > 2000) sampleCache.clear();
  sampleCache.set(id, { path, samples });
  return samples;
}

// The visible river whose water (or a tolerance around its centerline) is under a point.
export function riverAt(mirror: MapMirror, x: number, y: number, tolerance: number, except?: string): { id: string; nearest: Nearest } | null {
  let best: { id: string; nearest: Nearest } | null = null;
  for (const river of mirror.rivers.values()) {
    if (river.id === except || !mirror.isLayerVisible(river.layerId)) continue;
    const nearest = nearestOn(samplesOf(river.id, river.path), x, y);
    if (!nearest || nearest.distance > Math.max(nearest.width / 2, tolerance)) continue;
    if (!best || nearest.distance < best.nearest.distance) best = { id: river.id, nearest };
  }
  return best;
}

// ── Water test (for a mouth reaching the sea or a lake) ────────────────────────────

// Non-zero winding of a point in rings (flat x/y).
function inside(rings: ArrayLike<number>[], x: number, y: number, stride: number): boolean {
  let winding = 0;
  for (const ring of rings) {
    const n = ring.length / stride;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const ax = ring[i * stride], ay = ring[i * stride + 1], bx = ring[j * stride], by = ring[j * stride + 1];
      if (ay <= y) {
        if (by > y && (bx - ax) * (y - ay) - (x - ax) * (by - ay) > 0) winding++;
      } else if (by <= y && (bx - ax) * (y - ay) - (x - ax) * (by - ay) < 0) {
        winding--;
      }
    }
  }
  return winding !== 0;
}

export function isWater(mirror: MapMirror, x: number, y: number): boolean {
  const s = mirror.settings;
  if (!s) return false;
  if (x < 0 || y < 0 || x > s.width || y > s.height) return true; // past the edge counts as sea
  const cx = Math.floor(x / s.chunkSize), cy = Math.floor(y / s.chunkSize);
  let inMask = false;
  for (const chunk of mirror.chunks.values()) {
    if (chunk.ownerId !== s.landMaskId || chunk.cx !== cx || chunk.cy !== cy) continue;
    const { rings, stride } = decode(chunk.geometry);
    inMask = inside(rings, x, y, stride);
    break;
  }
  return s.baseIsLand ? inMask : !inMask;
}
