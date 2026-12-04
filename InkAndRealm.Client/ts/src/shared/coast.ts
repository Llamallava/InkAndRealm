// Coast detail at render time (refactor-plan.md, section F3): each coast edge is refined by
// recursive midpoint displacement until its pieces are shorter than about two screen pixels.
// The random offset comes from a hash of the map seed, the edge's endpoints and the depth, so
// neighboring tiles agree at their shared edges and zooming in refines the same coastline instead
// of drawing a new one. Edges are treated without direction, so two rings sharing an edge (a
// biome along the coast) displace it the same way.

const QUANT = 1000; // hash positions to the millimeter
const MAX_DEPTH = 18;
export const MAX_ROUGHNESS = 0.5; // offsets stay under 25% of a segment, so rings don't cross themselves

function hash01(seed: number, ax: number, ay: number, bx: number, by: number, depth: number): number {
  let h = (seed ^ 0x9e3779b9) >>> 0;
  const mix = (v: number) => {
    h = Math.imul(h ^ (v | 0), 0x85ebca6b) >>> 0;
    h = (h ^ (h >>> 13)) >>> 0;
    h = Math.imul(h, 0xc2b2ae35) >>> 0;
    h = (h ^ (h >>> 16)) >>> 0;
  };
  mix(Math.round(ax * QUANT));
  mix(Math.round(ay * QUANT));
  mix(Math.round(bx * QUANT));
  mix(Math.round(by * QUANT));
  mix(depth);
  return h / 4294967296;
}

// Appends the points strictly between a and b (in a → b order).
export function displaceEdge(out: number[], ax: number, ay: number, bx: number, by: number,
  seed: number, roughness: number, minLength: number, depth = 0): void {
  const dx = bx - ax, dy = by - ay;
  const length = Math.hypot(dx, dy);
  if (length < minLength || depth >= MAX_DEPTH || roughness <= 0) return;
  // The same answer whichever way the edge is walked.
  const flip = ax > bx || (ax === bx && ay > by);
  const px = flip ? bx : ax, py = flip ? by : ay, qx = flip ? ax : bx, qy = flip ? ay : by;
  const offset = (hash01(seed, px, py, qx, qy, depth) - 0.5) * Math.min(roughness, MAX_ROUGHNESS) * length;
  const nx = -(qy - py) / length, ny = (qx - px) / length;
  const mx = (ax + bx) / 2 + nx * offset, my = (ay + by) / 2 + ny * offset;
  displaceEdge(out, ax, ay, mx, my, seed, roughness, minLength, depth + 1);
  out.push(mx, my);
  displaceEdge(out, mx, my, bx, by, seed, roughness, minLength, depth + 1);
}

export interface DetailOptions {
  seed: number;
  roughness: number;
  minLength: number; // meters: stop below this (about 2 device px)
  // Edges that are not coast (on a chunk or map border) stay straight.
  isInternal(ax: number, ay: number, bx: number, by: number): boolean;
  // Only edges near this world rect are refined (the rest can't be seen in the tile).
  near?: [number, number, number, number];
}

// A ring (flat x/y pairs) with its coast edges refined.
export function detailRing(ring: ArrayLike<number>, o: DetailOptions): number[] {
  const n = ring.length / 2;
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const ax = ring[i * 2], ay = ring[i * 2 + 1];
    const j = (i + 1) % n;
    const bx = ring[j * 2], by = ring[j * 2 + 1];
    out.push(ax, ay);
    if (o.isInternal(ax, ay, bx, by)) continue;
    if (o.near) {
      const pad = Math.hypot(bx - ax, by - ay) * 0.25;
      const [x0, y0, x1, y1] = o.near;
      if (Math.max(ax, bx) + pad < x0 || Math.min(ax, bx) - pad > x1 || Math.max(ay, by) + pad < y0 || Math.min(ay, by) - pad > y1) continue;
    }
    displaceEdge(out, ax, ay, bx, by, o.seed, o.roughness, o.minLength);
  }
  return out;
}
