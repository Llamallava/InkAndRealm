// The ground's height from elevation sources of kind "region". Same model and formulas as
// InkAndRealm.Shared/ElevationModel.cs (keep the two in step; a shared fixture checks parity):
// a region is a polygon raised by h relative to the ground it sits on; inside it, with
// d = distance to the outline and w = slope width (M * |h| / tan(angle), the angle blended along
// edges, M the profile's steepest part over its average), it adds h * e(clamp(d / w)) where e is
// the slope profile (slopeProfile.ts; mirrored for lowered regions). Regions may nest on another
// region's flat top.
//
// The view is the 45-degree camera at 1:1 vertical scale: ground point (x, y, z) is drawn where
// flat ground (x, y - z) would be.

import { SlopeProfile } from "./slopeProfile";
import type { ElevationDisplay, ElevationSource } from "./types";

export const MIN_HEIGHT = 0.5;
export const MAX_HEIGHT = 2000;
export const MIN_ANGLE = 5;
export const MAX_ANGLE = 90;
export const PROFILE_MAX_SLOPE = 1.5;
export const CLIFF_SLOPE = Math.tan((60 * Math.PI) / 180);
export const DEG = Math.PI / 180;
export const MIN_CONTOUR = 1;
export const MAX_CONTOUR = 1000;

export const clampAngle = (angle: number | null | undefined): number =>
  Number.isFinite(angle) ? Math.min(MAX_ANGLE, Math.max(MIN_ANGLE, angle as number)) : 45;

export const clampHeight = (height: number | null | undefined): number => {
  if (!Number.isFinite(height)) return 10;
  let clamped = Math.max(-MAX_HEIGHT, Math.min(MAX_HEIGHT, height as number));
  if (Math.abs(clamped) < MIN_HEIGHT) clamped = clamped < 0 ? -MIN_HEIGHT : MIN_HEIGHT;
  return clamped;
};

export const clampInterval = (value: number | null | undefined): number =>
  Number.isFinite(value) ? Math.min(MAX_CONTOUR, Math.max(MIN_CONTOUR, value as number)) : 10;

export const slopeWidth = (height: number, angle: number, maxSlope = PROFILE_MAX_SLOPE): number =>
  angle >= MAX_ANGLE - 1e-4 ? 0 : (maxSlope * Math.abs(height)) / Math.tan(angle * DEG);

export const profile = (distance: number, width: number): number => {
  if (width <= 1e-6) return distance > 0 ? 1 : 0;
  const t = distance / width;
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  return t * t * (3 - 2 * t);
};

// Elevation source data of kind "region" (InkAndRealm.Shared/Elevation/RegionSource.cs).
export interface RegionData {
  points: number[];
  height: number;
  angle: number;
  vertexAngles?: (number | null)[];
  wallStyle?: string | null;
  showWallFaces?: boolean | null;
  showHatching?: boolean | null;
  showContours?: boolean | null;
  showRimOutline?: boolean | null;
  contourInterval?: number | null;
  profile?: number[] | null;
}

export function parseRegion(source: ElevationSource): RegionData | null {
  if (source.sourceKind !== "region") return null;
  try {
    const data = JSON.parse(source.data) as RegionData;
    if (!Array.isArray(data.points) || data.points.length < 6) return null;
    return data;
  } catch {
    return null;
  }
}

export interface Field {
  d: number;
  w: number;
}

const scratchField: Field = { d: 0, w: 0 };

export class Region {
  readonly index: number;
  readonly id: string;
  readonly n: number;
  readonly h: number;
  readonly defaultAngle: number;
  readonly shape: SlopeProfile;
  readonly data: RegionData;
  readonly xs: Float64Array;
  readonly ys: Float64Array;
  readonly angles: Float64Array;
  readonly widths: Float64Array;
  readonly cumulative: Float64Array;
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
  readonly maxWidth: number;
  readonly signedArea: number;
  readonly area: number;
  readonly gridKey: string;
  parent: Region | null = null;
  children: Region[] = [];
  depth = 1;
  base = 0;
  top: number;

  constructor(id: string, data: RegionData, index: number) {
    const pts = data.points;
    const n = Math.floor(pts.length / 2);
    this.index = index;
    this.id = id;
    this.n = n;
    this.data = data;
    this.h = clampHeight(data.height);
    this.defaultAngle = clampAngle(data.angle);
    this.shape = SlopeProfile.from(data.profile);
    this.xs = new Float64Array(n);
    this.ys = new Float64Array(n);
    this.angles = new Float64Array(n);
    this.widths = new Float64Array(n);
    const vertexAngles = Array.isArray(data.vertexAngles) ? data.vertexAngles : [];
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity, maxWidth = 0;
    for (let i = 0; i < n; i++) {
      const x = +pts[i * 2];
      const y = +pts[i * 2 + 1];
      this.xs[i] = x;
      this.ys[i] = y;
      const angle = vertexAngles[i];
      this.angles[i] = Number.isFinite(angle) ? clampAngle(angle) : this.defaultAngle;
      this.widths[i] = slopeWidth(this.h, this.angles[i], this.shape.maxSlope);
      maxWidth = Math.max(maxWidth, this.widths[i]);
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    this.minX = minX; this.minY = minY; this.maxX = maxX; this.maxY = maxY;
    this.maxWidth = maxWidth;
    let signed = 0;
    this.cumulative = new Float64Array(n + 1);
    for (let i = 0; i < n; i++) {
      const j = i + 1 === n ? 0 : i + 1;
      signed += this.xs[i] * this.ys[j] - this.xs[j] * this.ys[i];
      this.cumulative[i + 1] = this.cumulative[i] + Math.hypot(this.xs[j] - this.xs[i], this.ys[j] - this.ys[i]);
    }
    this.signedArea = signed * 0.5;
    this.area = Math.abs(this.signedArea);
    this.gridKey = id + "|" + this.h + "|" + this.shape.key + "|" + Array.from(this.angles).join(",") + "|" + pts.join(",");
    this.top = this.h;
  }

  contains(x: number, y: number): boolean {
    if (x < this.minX || x > this.maxX || y < this.minY || y > this.maxY) return false;
    const xs = this.xs, ys = this.ys, n = this.n;
    let inside = false;
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const yi = ys[i], yj = ys[j];
      if ((yi > y) !== (yj > y)) {
        const crossX = ((xs[j] - xs[i]) * (y - yi)) / (yj - yi) + xs[i];
        if (x < crossX) inside = !inside;
      }
    }
    return inside;
  }

  distance(x: number, y: number): number {
    const xs = this.xs, ys = this.ys, n = this.n;
    let best = Infinity;
    for (let i = 0; i < n; i++) {
      const j = i + 1 === n ? 0 : i + 1;
      const ax = xs[i], ay = ys[i];
      const dx = xs[j] - ax, dy = ys[j] - ay;
      const len2 = dx * dx + dy * dy;
      let u = len2 > 0 ? ((x - ax) * dx + (y - ay) * dy) / len2 : 0;
      u = u < 0 ? 0 : u > 1 ? 1 : u;
      const px = ax + u * dx - x, py = ay + u * dy - y;
      const d2 = px * px + py * py;
      if (d2 < best) best = d2;
    }
    return Math.sqrt(best);
  }

  // Distance to the outline and the slope width there (inverse-distance^4 blend of each edge's
  // width at its nearest point). Matches ElevationModel.Region.Field.
  field(x: number, y: number, out: Field): Field {
    const xs = this.xs, ys = this.ys, angles = this.angles, widths = this.widths, n = this.n, h = this.h, maxSlope = this.shape.maxSlope;
    let best = Infinity, weightSum = 0, widthSum = 0;
    for (let i = 0; i < n; i++) {
      const j = i + 1 === n ? 0 : i + 1;
      const ax = xs[i], ay = ys[i];
      const dx = xs[j] - ax, dy = ys[j] - ay;
      const len2 = dx * dx + dy * dy;
      let u = len2 > 0 ? ((x - ax) * dx + (y - ay) * dy) / len2 : 0;
      u = u < 0 ? 0 : u > 1 ? 1 : u;
      const px = ax + u * dx - x, py = ay + u * dy - y;
      const d2 = px * px + py * py;
      if (d2 < best) best = d2;
      const a0 = angles[i], a1 = angles[j];
      const edgeWidth = a0 === a1 ? widths[i] : slopeWidth(h, a0 + (a1 - a0) * u, maxSlope);
      const falloff = d2 + 1e-6;
      const weight = 1 / (falloff * falloff);
      weightSum += weight;
      widthSum += weight * edgeWidth;
    }
    out.d = Math.sqrt(best);
    out.w = weightSum > 0 ? widthSum / weightSum : 0;
    return out;
  }

  local(x: number, y: number): number {
    const f = this.field(x, y, scratchField);
    if (f.w <= 1e-6) return f.d > 0 ? this.h : 0;
    const t = f.d / f.w;
    return this.h * this.fraction(t < 0 ? 0 : t > 1 ? 1 : t);
  }

  // Share of the height reached at slope progress t (0 at the outline, 1 on the flat top), as
  // ElevationModel.Region.Fraction.
  fraction(t: number): number {
    if (this.shape.isRounded || this.h >= 0) return this.shape.evaluate(t);
    return 1 - this.shape.evaluate(1 - t);
  }

  // d(fraction)/dt at t (the steepness is |h| times this, over the slope width).
  fractionSlope(t: number): number {
    if (this.shape.isRounded || this.h >= 0) return this.shape.derivative(t);
    return this.shape.derivative(1 - t);
  }

  // Where a vertical line at x crosses the outline, sorted north to south.
  columnCrossings(x: number, out: number[]): number[] {
    out.length = 0;
    if (x < this.minX || x > this.maxX) return out;
    const xs = this.xs, ys = this.ys, n = this.n;
    for (let i = 0; i < n; i++) {
      const j = i + 1 === n ? 0 : i + 1;
      const xi = xs[i], xj = xs[j];
      if ((xi > x) !== (xj > x)) out.push(ys[i] + ((x - xi) * (ys[j] - ys[i])) / (xj - xi));
    }
    out.sort((a, b) => a - b);
    return out;
  }

  inwardNormal(i: number): { x: number; y: number } {
    const j = i + 1 === this.n ? 0 : i + 1;
    const dx = this.xs[j] - this.xs[i];
    const dy = this.ys[j] - this.ys[i];
    const len = Math.hypot(dx, dy) || 1;
    return this.signedArea > 0 ? { x: -dy / len, y: dx / len } : { x: dy / len, y: -dx / len };
  }
}

const containsRegion = (outer: Region, inner: Region): boolean => {
  let strictlyInside = 0;
  for (let i = 0; i < inner.n; i++) {
    const j = (i + 1) % inner.n;
    const samples: [number, number][] = [
      [inner.xs[i], inner.ys[i]],
      [(inner.xs[i] + inner.xs[j]) * 0.5, (inner.ys[i] + inner.ys[j]) * 0.5],
    ];
    for (const [x, y] of samples) {
      if (outer.distance(x, y) <= 1e-3) continue;
      if (!outer.contains(x, y)) return false;
      strictlyInside += 1;
    }
  }
  return strictlyInside > 0;
};

// Same rules as ElevationModel.BuildHierarchy: each region's parent is the smallest region that contains it.
const buildHierarchy = (regions: Region[]): Region[] => {
  const byArea = regions.slice().sort((a, b) => b.area - a.area);
  const roots: Region[] = [];
  for (let i = 0; i < byArea.length; i++) {
    const region = byArea[i];
    let parent: Region | null = null;
    for (let j = i - 1; j >= 0; j--) {
      const candidate = byArea[j];
      if (candidate.area <= region.area) continue;
      if (region.minX < candidate.minX - 1e-3 || region.maxX > candidate.maxX + 1e-3
        || region.minY < candidate.minY - 1e-3 || region.maxY > candidate.maxY + 1e-3) continue;
      if (!containsRegion(candidate, region)) continue;
      parent = candidate;
      break;
    }
    region.parent = parent;
    if (parent) parent.children.push(region);
    else roots.push(region);
  }
  for (const region of byArea) {
    region.depth = region.parent ? region.parent.depth + 1 : 1;
    region.base = region.parent ? region.parent.top : 0;
    region.top = region.base + region.h;
  }
  return roots;
};

export interface GroundPick {
  x: number;
  y: number;
  z: number;
  onWall: boolean;
}

export interface ResolvedDisplay {
  walls: boolean;
  hatching: boolean;
  contours: boolean;
  rim: boolean;
  interval: number;
  wallStyle: string | null;
}

export const DEFAULT_DISPLAY: ElevationDisplay = Object.freeze({
  showWallFaces: true,
  showHatching: true,
  showContours: false,
  showRimOutline: true,
  contourIntervalMeters: 10,
});

export function resolveDisplay(region: Region, map: ElevationDisplay): ResolvedDisplay {
  const s = region.data;
  const pick = (value: boolean | null | undefined, fallback: boolean) => (typeof value === "boolean" ? value : fallback);
  return {
    walls: pick(s.showWallFaces, map.showWallFaces),
    hatching: pick(s.showHatching, map.showHatching),
    contours: pick(s.showContours, map.showContours),
    rim: pick(s.showRimOutline, map.showRimOutline),
    interval: clampInterval(Number.isFinite(s.contourInterval) ? s.contourInterval : map.contourIntervalMeters),
    wallStyle: typeof s.wallStyle === "string" && s.wallStyle ? s.wallStyle : null,
  };
}

// IHeightField in TypeScript (see InkAndRealm.Shared/Elevation/IHeightField.cs).
export class TerrainModel {
  readonly regions: Region[];
  readonly roots: Region[];
  readonly minZ: number;
  readonly maxZ: number;
  readonly version: number;

  constructor(sources: { id: string; data: RegionData }[], version: number) {
    this.version = version;
    this.regions = sources.map((s, index) => new Region(s.id, s.data, index));
    this.roots = buildHierarchy(this.regions);
    let minZ = 0, maxZ = 0;
    for (const region of this.regions) {
      minZ = Math.min(minZ, region.base, region.top);
      maxZ = Math.max(maxZ, region.base, region.top);
    }
    this.minZ = minZ;
    this.maxZ = maxZ;
  }

  get isEmpty(): boolean {
    return this.regions.length === 0;
  }

  regionAt(x: number, y: number): Region | null {
    let found: Region | null = null;
    let candidates = this.roots;
    for (;;) {
      let hit: Region | null = null;
      for (let i = 0; i < candidates.length; i++) {
        if (candidates[i].contains(x, y)) { hit = candidates[i]; break; }
      }
      if (!hit) return found;
      found = hit;
      candidates = hit.children;
    }
  }

  heightAt(x: number, y: number): number {
    if (this.regions.length === 0) return 0;
    let z = 0;
    let candidates = this.roots;
    for (;;) {
      let hit: Region | null = null;
      for (let i = 0; i < candidates.length; i++) {
        if (candidates[i].contains(x, y)) { hit = candidates[i]; break; }
      }
      if (!hit) return z;
      z += hit.local(x, y);
      candidates = hit.children;
    }
  }

  slopeAt(x: number, y: number): number {
    if (this.regions.length === 0) return 0;
    const delta = 0.1;
    const gx = (this.heightAt(x + delta, y) - this.heightAt(x - delta, y)) / (2 * delta);
    const gy = (this.heightAt(x, y + delta) - this.heightAt(x, y - delta)) / (2 * delta);
    return Math.sqrt(gx * gx + gy * gy);
  }

  isCliff(x: number, y: number): boolean {
    return this.regions.length > 0 && this.slopeAt(x, y) > CLIFF_SLOPE;
  }

  // Screen to ground (ElevationModel.Pick): the southmost ground point in column x whose drawn
  // position (y - z) reaches projectedY. tolerance is about one screen pixel in meters.
  pick(x: number, projectedY: number, tolerance: number): GroundPick {
    if (this.regions.length === 0) return { x, y: projectedY, z: 0, onWall: false };
    let zLow = 0, zHigh = 0;
    for (const region of this.regions) {
      if (x < region.minX || x > region.maxX) continue;
      zLow = Math.min(zLow, region.base, region.top);
      zHigh = Math.max(zHigh, region.base, region.top);
    }
    const span = zHigh - zLow;
    if (span <= 0) return { x, y: projectedY, z: 0, onWall: false };
    tolerance = Math.max(tolerance, 1e-4);
    const steps = Math.min(4000, Math.max(1, Math.ceil(span / tolerance)));
    const step = span / steps;
    const projected = (y: number) => y - this.heightAt(x, y);
    let lo = NaN, hi = NaN;
    let previous = projectedY + zHigh;
    if (projected(previous) <= projectedY) {
      lo = previous; hi = previous;
    } else {
      for (let i = 1; i <= steps; i++) {
        const y = projectedY + zHigh - i * step;
        if (projected(y) <= projectedY) { lo = y; hi = previous; break; }
        previous = y;
      }
    }
    if (Number.isNaN(lo)) return { x, y: projectedY, z: 0, onWall: false };
    for (let i = 0; i < 48 && hi - lo > 1e-6; i++) {
      const mid = (lo + hi) * 0.5;
      if (projected(mid) <= projectedY) lo = mid; else hi = mid;
    }
    const z = this.heightAt(x, lo);
    return { x, y: lo, z, onWall: projectedY - (lo - z) > tolerance };
  }

  // The drawn area that changes when ground inside the rect changes height.
  affectedBounds(minX: number, minY: number, maxX: number, maxY: number): [number, number, number, number] {
    return [minX, minY - Math.max(0, this.maxZ), maxX, maxY - Math.min(0, this.minZ)];
  }
}

export const EMPTY_TERRAIN = new TerrainModel([], 0);

export function buildTerrain(sources: Iterable<ElevationSource>, isVisible: (layerId: string) => boolean, version: number): TerrainModel {
  const list: { id: string; data: RegionData }[] = [];
  for (const source of sources) {
    if (!isVisible(source.layerId)) continue;
    const data = parseRegion(source);
    if (data) list.push({ id: source.id, data });
  }
  return list.length === 0 ? new TerrainModel([], version) : new TerrainModel(list, version);
}
