// Raised and lowered ground for one ground tile (ported from the former wwwroot/js/terrain.js).
//
//   1. Each tile column is scanned from south to north. A ground point is visible when its drawn
//      row is above everything already drawn in that column (the "frontier"). This gives, per
//      pixel, the ground point it shows (or a point on a wall face), with partial coverage at
//      edges for anti-aliasing.
//   2. The flat ground paint is rendered again for just the ground rows those pixels show,
//      together with hachures and outlines (drawn on the ground so the warp bends them).
//   3. The pixels are composed from that ground (and the wall style for wall faces) into an
//      overlay covering only raised and lowered ground.
//   4. Lines found by the scan (wall tops and feet, horizons, contours) are stroked on top.
// Water, rivers and biomes are part of the flat paint, so they follow elevation automatically.

import {
  CLIFF_SLOPE, DEG, Region, TerrainModel, ResolvedDisplay, resolveDisplay, slopeWidth, DEFAULT_DISPLAY,
} from "../shared/heightField";
import type { ElevationDisplay } from "../shared/types";

type Ctx2D = OffscreenCanvasRenderingContext2D;

export interface WallTexture {
  data: { width: number; height: number; pixels: Uint8ClampedArray };
  tileMeters: number;
}

export interface TileView {
  viewX: number;
  viewY: number;
  k: number; // device px per meter
  W: number;
  H: number;
  dpr: number;
}

export type PaintGround = (gctx: Ctx2D, w: number, h: number, viewX: number, viewY: number, k: number) => void;

const INK = [52, 40, 28];
const ROCK = [168, 152, 128];

const LINE_LIP = 1;
const LINE_FOOT = 2;
const LINE_HORIZON = 3;
const LINE_CONTOUR = 4;
const LINE_CONTOUR_INDEX = 5;

const hash2 = (a: number, b: number): number => {
  let h = Math.imul(a | 0, 0x27d4eb2d) ^ Math.imul(b | 0, 0x165667b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
};

const insideCrossings = (crossings: number[], y: number): boolean => {
  let inside = false;
  for (let i = 0; i < crossings.length; i++) {
    if (crossings[i] < y) inside = !inside;
    else break;
  }
  return inside;
};

// A round world length (power of two meters) about targetPx device pixels long.
const worldStep = (targetPx: number, k: number) => Math.pow(2, Math.round(Math.log2(targetPx / k)));

// ── Distance grids ──────────────────────────────────────────────────────────────
// Each region's signed distance (negative outside) and slope width, sampled on a grid over the part
// of the region a tile can show and interpolated in between.

interface Grid {
  x0: number; y0: number; csx: number; csy: number; nx: number; ny: number;
  d: Float32Array; w: Float32Array; flat: Uint8Array;
}

const GRID_MAX_X = 256;
const GRID_MAX_Y = 512;

const buildGrid = (region: Region, x0: number, y0: number, csx: number, csy: number, nx: number, ny: number): Grid => {
  const size = nx * ny;
  const d = new Float32Array(size);
  const w = new Float32Array(size);
  const flat = new Uint8Array(size);
  const xs = region.xs, ys = region.ys, n = region.n;
  const sheer = region.maxWidth < 1e-6;
  const margin = 2 * Math.max(csx, csy);
  const near = region.maxWidth + 3 * Math.max(csx, csy);
  const crossings: number[] = [];
  const out = { d: 0, w: 0 };
  const STEP = 8;
  const cnx = Math.ceil((nx - 1) / STEP) + 1;
  const cny = Math.ceil((ny - 1) / STEP) + 1;
  const coarse = new Float32Array(cnx * cny);
  for (let cj = 0; cj < cny; cj++) {
    for (let ci = 0; ci < cnx; ci++) {
      coarse[cj * cnx + ci] = region.distance(x0 + Math.min(ci * STEP, nx - 1) * csx, y0 + Math.min(cj * STEP, ny - 1) * csy);
    }
  }
  const coarseReach = STEP * Math.SQRT2 * Math.max(csx, csy);
  for (let j = 0; j < ny; j++) {
    const y = y0 + j * csy;
    crossings.length = 0;
    for (let i = 0; i < n; i++) {
      const k = i + 1 === n ? 0 : i + 1;
      if ((ys[i] > y) !== (ys[k] > y)) crossings.push(xs[i] + ((y - ys[i]) * (xs[k] - xs[i])) / (ys[k] - ys[i]));
    }
    crossings.sort((a, b) => a - b);
    let ci = 0;
    let inside = false;
    for (let i = 0; i < nx; i++) {
      const x = x0 + i * csx;
      while (ci < crossings.length && crossings[ci] < x) { inside = !inside; ci++; }
      const idx = j * nx + i;
      const cci = Math.max(0, Math.min(cnx - 2, Math.floor(i / STEP)));
      const ccj = Math.max(0, Math.min(cny - 2, Math.floor(j / STEP)));
      const ca = ccj * cnx + cci;
      const nearest = Math.min(coarse[ca], coarse[ca + 1], coarse[ca + cnx], coarse[ca + cnx + 1]);
      if (cnx > 1 && cny > 1 && nearest - coarseReach > near) {
        const tx = Math.min(1, (i - cci * STEP) / STEP);
        const ty = Math.min(1, (j - ccj * STEP) / STEP);
        const approx = (coarse[ca] * (1 - tx) + coarse[ca + 1] * tx) * (1 - ty)
          + (coarse[ca + cnx] * (1 - tx) + coarse[ca + cnx + 1] * tx) * ty;
        d[idx] = inside ? approx : -approx;
        w[idx] = region.maxWidth;
        flat[idx] = inside ? 1 : 0;
        continue;
      }
      const dist = region.distance(x, y);
      let width = region.maxWidth;
      if (dist < near) {
        region.field(x, y, out);
        width = out.w;
      }
      d[idx] = inside ? dist : -dist;
      w[idx] = width;
      flat[idx] = inside && (sheer || dist - width > margin) ? 1 : 0;
    }
  }
  return { x0, y0, csx, csy, nx, ny, d, w, flat };
};

const gridCache = new Map<string, Grid>();

const getGrid = (region: Region, needed: { minX: number; maxX: number; minY: number; maxY: number }, k: number): Grid | null => {
  const minX = Math.max(region.minX, needed.minX);
  const maxX = Math.min(region.maxX, needed.maxX);
  const minY = Math.max(region.minY, needed.minY);
  const maxY = Math.min(region.maxY, needed.maxY);
  if (maxX < minX || maxY < minY) return null;
  const minCell = 3 / k;
  const wantX = Math.max((maxX - minX) / (GRID_MAX_X - 4), minCell);
  const wantY = Math.max((maxY - minY) / (GRID_MAX_Y - 4), minCell);
  // Tiles at one zoom level share a cache entry per region and level.
  const key = region.gridKey + "@" + Math.round(Math.log2(k) * 4);
  const cached = gridCache.get(key);
  if (cached && cached.x0 <= minX && cached.y0 <= minY
    && cached.x0 + (cached.nx - 1) * cached.csx >= maxX
    && cached.y0 + (cached.ny - 1) * cached.csy >= maxY
    && cached.csx <= wantX * 1.6 && cached.csy <= wantY * 1.6) {
    return cached;
  }
  // Build with headroom so neighbouring tiles reuse it.
  const padX = (maxX - minX) * 1.5 + 4 * wantX;
  const padY = (maxY - minY) * 1.5 + 4 * wantY;
  const gx0 = Math.max(region.minX - 2 * wantX, minX - padX);
  const gx1 = Math.min(region.maxX + 2 * wantX, maxX + padX);
  const gy0 = Math.max(region.minY - 2 * wantY, minY - padY);
  const gy1 = Math.min(region.maxY + 2 * wantY, maxY + padY);
  const csx = Math.max((gx1 - gx0) / (GRID_MAX_X - 1), minCell);
  const csy = Math.max((gy1 - gy0) / (GRID_MAX_Y - 1), minCell);
  const nx = Math.min(GRID_MAX_X, Math.max(2, Math.ceil((gx1 - gx0) / csx) + 1));
  const ny = Math.min(GRID_MAX_Y, Math.max(2, Math.ceil((gy1 - gy0) / csy) + 1));
  const grid = buildGrid(region, gx0, gy0, csx, csy, nx, ny);
  if (gridCache.size > 256) gridCache.clear();
  gridCache.set(key, grid);
  return grid;
};

export function clearTerrainCaches(): void {
  gridCache.clear();
}

// ── Ground ink: outlines and hachures, drawn on flat ground ─────────────────────

// Number of trailing zero bits of a non-zero integer.
const trailingZeros = (m: number): number => {
  m = Math.abs(m);
  let count = 0;
  while (m > 0 && m % 2 === 0 && count < 60) { m /= 2; count++; }
  return count;
};

// Hachure m sits at m * 2^exponent meters along the outline. It first appears at the zoom level
// whose spacing is 2^(exponent + trailing zeros of m), and its length depends only on that, so
// zooming in adds strokes between the existing ones without changing any stroke already drawn.
const isShortHachure = (m: number, exponent: number): boolean =>
  m !== 0 && (((exponent + trailingZeros(m)) % 2) + 2) % 2 === 1;

const drawHachures = (gctx: Ctx2D, region: Region, k: number, dpr: number, rect: { minX: number; maxX: number; minY: number; maxY: number }) => {
  const spacing = worldStep(6 * dpr, k);
  const exponent = Math.round(Math.log2(spacing));
  const minWidth = 1.5 / k;
  const raised = region.h > 0;
  const n = region.n;
  // Rounded and even slopes draw one tapered wedge per hachure; other profiles draw it in pieces
  // weighted by the local steepness, leaving out shelves and terraces.
  const shaped = !region.shape.isRounded && !region.shape.isEven;
  const absH = Math.abs(region.h);
  gctx.fillStyle = `rgba(${INK[0]}, ${INK[1]}, ${INK[2]}, 0.55)`;

  const weight = (steepness: number) => ((0.55 + 0.75 * Math.min(1, steepness / CLIFF_SLOPE)) * dpr) / k;

  const quad = (px: number, py: number, nx: number, ny: number, a: number, b: number, wa: number, wb: number) => {
    const ox = -ny, oy = nx;
    const sx = px + nx * a, sy = py + ny * a;
    const fx = px + nx * b, fy = py + ny * b;
    gctx.beginPath();
    gctx.moveTo(sx + ox * wa * 0.5, sy + oy * wa * 0.5);
    gctx.lineTo(fx + ox * wb * 0.5, fy + oy * wb * 0.5);
    gctx.lineTo(fx - ox * wb * 0.5, fy - oy * wb * 0.5);
    gctx.lineTo(sx - ox * wa * 0.5, sy - oy * wa * 0.5);
    gctx.closePath();
    gctx.fill();
  };

  const strokeShaped = (px: number, py: number, nx: number, ny: number, width: number, start: number, end: number) => {
    const PIECES = 8;
    const step = (end - start) / PIECES;
    // Thin at the foot, full at the top (as the single wedge).
    const taper = (d: number) => {
      const t = d / width;
      return 0.3 + 0.7 * (raised ? t : 1 - t);
    };
    for (let p = 0; p < PIECES; p++) {
      const a = start + p * step, b = a + step;
      const steepness = (absH * region.fractionSlope((a + b) / (2 * width))) / width;
      if (steepness < 0.06) continue;
      const w = weight(steepness);
      quad(px, py, nx, ny, a, b, w * taper(a), w * taper(b));
    }
  };

  const stroke = (px: number, py: number, nx: number, ny: number, width: number, steepness: number, isShort: boolean) => {
    if (width < minWidth) return;
    let t0: number, t1: number;
    if (raised) { t0 = isShort ? 0.55 : 0.1; t1 = 1; } else { t0 = 0.04; t1 = isShort ? 0.45 : 0.92; }
    let end = t1 * width;
    const ex = px + nx * end, ey = py + ny * end;
    if (region.distance(ex, ey) < end * 0.92) {
      let lo = 0, hi = end;
      for (let i = 0; i < 7; i++) {
        const mid = (lo + hi) * 0.5;
        if (region.distance(px + nx * mid, py + ny * mid) >= mid * 0.92) lo = mid; else hi = mid;
      }
      end = lo;
    }
    const start = t0 * width;
    if (end - start < minWidth) return;
    if (shaped) {
      strokeShaped(px, py, nx, ny, width, start, end);
      return;
    }
    const topWidth = weight(steepness);
    const footWidth = topWidth * 0.3;
    quad(px, py, nx, ny, start, end, raised ? footWidth : topWidth, raised ? topWidth : footWidth);
  };

  for (let i = 0; i < n; i++) {
    const j = i + 1 === n ? 0 : i + 1;
    const ax = region.xs[i], ay = region.ys[i];
    const bx = region.xs[j], by = region.ys[j];
    const edgeLength = region.cumulative[i + 1] - region.cumulative[i];
    if (edgeLength <= 0) continue;
    const maxW = Math.max(region.widths[i], region.widths[j]);
    if (maxW < minWidth) continue;
    const pad = maxW + spacing;
    let u0 = 0, u1 = 1;
    const clip = (p: number, q: number) => {
      if (p === 0) return q >= 0;
      const r = q / p;
      if (p < 0) { if (r > u1) return false; if (r > u0) u0 = r; } else { if (r < u0) return false; if (r < u1) u1 = r; }
      return true;
    };
    const dx = bx - ax, dy = by - ay;
    if (!(clip(-dx, ax - (rect.minX - pad)) && clip(dx, rect.maxX + pad - ax)
      && clip(-dy, ay - (rect.minY - pad)) && clip(dy, rect.maxY + pad - ay))) continue;
    const normal = region.inwardNormal(i);
    const s0 = region.cumulative[i] + u0 * edgeLength;
    const s1 = region.cumulative[i] + u1 * edgeLength;
    const first = Math.ceil(s0 / spacing);
    const last = Math.floor(s1 / spacing);
    if (last - first > 20000) continue;
    for (let m = first; m <= last; m++) {
      const u = (m * spacing - region.cumulative[i]) / edgeLength;
      if (u < 0 || u > 1) continue;
      const angle = region.angles[i] + (region.angles[j] - region.angles[i]) * u;
      const width = slopeWidth(region.h, angle, region.shape.maxSlope);
      stroke(ax + dx * u, ay + dy * u, normal.x, normal.y, width, Math.tan(angle * DEG), isShortHachure(m, exponent));
    }

    // Concave corner: fan strokes around the vertex to fill the gap between the normals.
    const prev = (j + 1) % n;
    const n2 = region.inwardNormal(j);
    const ex1 = bx - ax, ey1 = by - ay;
    const ex2 = region.xs[prev] - bx, ey2 = region.ys[prev] - by;
    const cross = ex1 * ey2 - ey1 * ex2;
    if (cross * region.signedArea < 0) {
      const a1 = Math.atan2(normal.y, normal.x);
      const a2 = Math.atan2(n2.y, n2.x);
      let span = a2 - a1;
      while (span > Math.PI) span -= 2 * Math.PI;
      while (span < -Math.PI) span += 2 * Math.PI;
      const width = region.widths[j];
      const count = Math.floor((Math.abs(span) * width * 0.5) / spacing);
      for (let f = 1; f <= count && f < 400; f++) {
        const a = a1 + (span * f) / (count + 1);
        stroke(bx, by, Math.cos(a), Math.sin(a), width, Math.tan(region.angles[j] * DEG), (f & 1) === 1);
      }
    }
  }
};

// Region outlines (and hachures) on flat ground. The context maps meters to its pixels at k px/m.
export function drawGroundInk(gctx: Ctx2D, model: TerrainModel, displays: ResolvedDisplay[], k: number, dpr: number,
  rect: { minX: number; maxX: number; minY: number; maxY: number }, withHachures: boolean): void {
  gctx.save();
  gctx.lineCap = "round";
  gctx.lineJoin = "round";
  for (const region of model.regions) {
    const display = displays[region.index];
    if (region.maxX < rect.minX - region.maxWidth || region.minX > rect.maxX + region.maxWidth
      || region.maxY < rect.minY - region.maxWidth || region.minY > rect.maxY + region.maxWidth) continue;
    if (withHachures && display.hatching) drawHachures(gctx, region, k, dpr, rect);
    if (display.rim) {
      gctx.strokeStyle = `rgba(${INK[0]}, ${INK[1]}, ${INK[2]}, 0.85)`;
      gctx.lineWidth = (1.3 * dpr) / k;
      gctx.beginPath();
      gctx.moveTo(region.xs[0], region.ys[0]);
      for (let i = 1; i < region.n; i++) gctx.lineTo(region.xs[i], region.ys[i]);
      gctx.closePath();
      gctx.stroke();
    }
  }
  gctx.restore();
}

// ── Lines found by the column scan ──────────────────────────────────────────────

interface LinePoint { c: number; o: number; key: number }
interface Line { pts: number[]; firstC: number; firstO: number; lastC: number; lastO: number; key: number }

const linkLines = (points: LinePoint[], linkMax: number, joinMax: number): Line[] => {
  const byKey = new Map<number, LinePoint[]>();
  for (const p of points) {
    let list = byKey.get(p.key);
    if (!list) { list = []; byKey.set(p.key, list); }
    list.push(p);
  }
  const result: Line[] = [];
  byKey.forEach((list, key) => {
    list.sort((a, b) => a.c - b.c || a.o - b.o);
    const open: Line[] = [];
    const done: (Line | null)[] = [];
    let i = 0;
    while (i < list.length) {
      const c = list[i].c;
      const column: LinePoint[] = [];
      while (i < list.length && list[i].c === c) column.push(list[i++]);
      for (let q = open.length - 1; q >= 0; q--) {
        if (open[q].lastC < c - 1) { done.push(open[q]); open.splice(q, 1); }
      }
      const used = new Set<Line>();
      for (const p of column) {
        let best: Line | null = null, bestDistance = linkMax;
        for (const line of open) {
          if (line.lastC !== c - 1 || used.has(line)) continue;
          const distance = Math.abs(line.lastO - p.o);
          if (distance < bestDistance) { bestDistance = distance; best = line; }
        }
        if (best) {
          best.pts.push(p.c + 0.5, p.o);
          best.lastC = c; best.lastO = p.o;
          used.add(best);
        } else {
          const line: Line = { pts: [p.c + 0.5, p.o], firstC: c, firstO: p.o, lastC: c, lastO: p.o, key };
          open.push(line);
          used.add(line);
        }
      }
    }
    for (const line of open) done.push(line);
    const join = (atEnd: boolean) => {
      for (let a = 0; a < done.length; a++) {
        const A = done[a];
        if (!A) continue;
        for (let b = a + 1; b < done.length; b++) {
          const B = done[b];
          if (!B) continue;
          const cA = atEnd ? A.lastC : A.firstC;
          const cB = atEnd ? B.lastC : B.firstC;
          if (cA !== cB) continue;
          const oA = atEnd ? A.lastO : A.firstO;
          const oB = atEnd ? B.lastO : B.firstO;
          if (Math.abs(oA - oB) > joinMax) continue;
          const reversed: number[] = [];
          for (let p = B.pts.length - 2; p >= 0; p -= 2) reversed.push(B.pts[p], B.pts[p + 1]);
          if (atEnd) { A.pts = A.pts.concat(reversed); A.lastC = B.firstC; A.lastO = B.firstO; }
          else { A.pts = reversed.concat(A.pts); A.firstC = B.lastC; A.firstO = B.lastO; }
          done[b] = null;
          break;
        }
      }
    };
    join(true);
    join(false);
    for (const line of done) if (line && line.pts.length >= 4) result.push(line);
  });
  return result;
};

const strokeLines = (ctx: Ctx2D, lines: Line[], dpr: number) => {
  if (lines.length === 0) return;
  const styleOf = (type: number) => {
    switch (type) {
      case LINE_LIP: return { width: 1.6, alpha: 0.9 };
      case LINE_HORIZON: return { width: 1.6, alpha: 0.9 };
      case LINE_FOOT: return { width: 1.1, alpha: 0.65 };
      case LINE_CONTOUR_INDEX: return { width: 1.2, alpha: 0.6 };
      default: return { width: 0.8, alpha: 0.45 };
    }
  };
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  const groups = new Map<number, Line[]>();
  for (const line of lines) {
    const type = line.key % 8;
    let group = groups.get(type);
    if (!group) { group = []; groups.set(type, group); }
    group.push(line);
  }
  Array.from(groups.keys()).sort((a, b) => b - a).forEach((type) => {
    const style = styleOf(type);
    ctx.strokeStyle = `rgba(${INK[0]}, ${INK[1]}, ${INK[2]}, ${style.alpha})`;
    ctx.lineWidth = style.width * dpr;
    ctx.beginPath();
    for (const line of groups.get(type)!) {
      const pts = line.pts;
      ctx.moveTo(pts[0], pts[1]);
      for (let p = 2; p < pts.length; p += 2) ctx.lineTo(pts[p], pts[p + 1]);
    }
    ctx.stroke();
  });
  ctx.restore();
};

// ── The tile overlay ────────────────────────────────────────────────────────────

// Draws raised and lowered ground for one tile onto ctx, which already holds the tile's flat ground.
export function renderElevationTile(ctx: Ctx2D, model: TerrainModel, display: ElevationDisplay | null, view: TileView,
  paintGround: PaintGround, wallTexture: (style: string) => WallTexture | null): void {
  if (model.regions.length === 0) return;
  const mapDisplay = display ?? DEFAULT_DISPLAY;
  const displays = model.regions.map((region) => resolveDisplay(region, mapDisplay));
  const { viewX, viewY, k, W, H, dpr } = view;

  // Outlines on the flat paint: where the ground around a region is flat, the overlay leaves it showing.
  ctx.save();
  ctx.setTransform(k, 0, 0, k, -viewX * k, -viewY * k);
  drawGroundInk(ctx, model, displays, k, dpr, { minX: viewX, minY: viewY, maxX: viewX + W / k, maxY: viewY + H / k }, false);
  ctx.restore();

  const viewMaxX = viewX + W / k;
  let affected = false;
  for (const region of model.regions) {
    if (!region.parent && region.maxX > viewX && region.minX < viewMaxX) { affected = true; break; }
  }
  if (!affected) return;

  const result = computeOverlay(model, displays, view, paintGround, wallTexture);
  if (!result) return;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  if (result.canvas) ctx.drawImage(result.canvas, 0, 0);
  ctx.restore();
  strokeLines(ctx, result.lines, dpr);
}

// Per-pixel scratch buffers, reused across tiles (only the coverage arrays need clearing: the
// others are read only where coverage was written).
interface Scratch {
  size: number;
  cov1: Float32Array; cov2: Float32Array; src1: Float32Array; src2: Float32Array;
  z1: Float32Array; z2: Float32Array; kind1: Uint8Array; kind2: Uint8Array; reg1: Int16Array; reg2: Int16Array;
}
let scratch: Scratch | null = null;
const scratchFor = (size: number): Scratch => {
  if (!scratch || scratch.size !== size) {
    scratch = {
      size,
      cov1: new Float32Array(size), cov2: new Float32Array(size),
      src1: new Float32Array(size), src2: new Float32Array(size),
      z1: new Float32Array(size), z2: new Float32Array(size),
      kind1: new Uint8Array(size), kind2: new Uint8Array(size),
      reg1: new Int16Array(size), reg2: new Int16Array(size),
    };
  } else {
    scratch.cov1.fill(0);
    scratch.cov2.fill(0);
  }
  return scratch;
};

function computeOverlay(model: TerrainModel, displays: ResolvedDisplay[], view: TileView, paintGround: PaintGround,
  wallTexture: (style: string) => WallTexture | null): { canvas: OffscreenCanvas | null; lines: Line[] } | null {
  const { viewX, viewY, k, W, H, dpr } = view;
  const regions = model.regions;
  const R = regions.length;
  const neededRect = {
    minX: viewX - 2 / k,
    maxX: viewX + W / k + 2 / k,
    minY: viewY + model.minZ - 4 / k,
    maxY: viewY + H / k + model.maxZ + 4 / k,
  };
  const grids = regions.map((region) => getGrid(region, neededRect, k));

  const size = W * H;
  const { cov1, cov2, src1, src2, z1, z2, kind1, kind2, reg1, reg2 } = scratchFor(size);
  const linePoints: LinePoint[] = [];

  const contourStep = regions.map((_, i) => {
    let interval = displays[i].interval;
    while (interval * k < 3 * dpr && interval < 1e6) interval *= 2;
    return { interval, every: Math.round(interval / displays[i].interval) };
  });

  const crossingsByRegion: number[][] = regions.map(() => []);
  const columnRegions: Region[] = [];
  const silhouetteGap = 3 / k;
  const yBottom = viewY + H / k;

  for (let c = 0; c < W; c++) {
    const x = viewX + (c + 0.5) / k;
    columnRegions.length = 0;
    let zLow = 0, zHigh = 0;
    for (let r = 0; r < R; r++) {
      const region = regions[r];
      if (x < region.minX || x > region.maxX || !grids[r]) continue;
      region.columnCrossings(x, crossingsByRegion[r]);
      if (crossingsByRegion[r].length < 2) continue;
      columnRegions.push(region);
      zLow = Math.min(zLow, region.base, region.top);
      zHigh = Math.max(zHigh, region.base, region.top);
    }
    if (columnRegions.length === 0) continue;

    const yStart = yBottom + zHigh + 2 / k;
    const yEnd = viewY + zLow - 2 / k;
    const breaks = [yStart];
    for (const region of columnRegions) {
      const list = crossingsByRegion[region.index];
      for (let i = 0; i < list.length; i++) if (list[i] < yStart && list[i] > yEnd) breaks.push(list[i]);
    }
    breaks.push(yEnd);
    breaks.sort((a, b) => b - a);

    const regionAt = (y: number): Region | null => {
      let best: Region | null = null;
      for (let i = 0; i < columnRegions.length; i++) {
        const region = columnRegions[i];
        if (insideCrossings(crossingsByRegion[region.index], y) && (!best || region.depth > best.depth)) best = region;
      }
      return best;
    };

    let curMin = H;
    let frontierY = Infinity;
    let frontierReg = -1;
    let lastWall = false;
    let lastReg = -1;
    let py = yStart, pz = 0, po = 0;

    let sampleSlope = 0;
    const heightIn = (region: Region | null, grid: Grid | null, y: number): number => {
      sampleSlope = 0;
      if (!region || !grid) return 0;
      let fy = (y - grid.y0) / grid.csy;
      let fx = (x - grid.x0) / grid.csx;
      let i0 = Math.floor(fx), j0 = Math.floor(fy);
      if (i0 < 0) { i0 = 0; fx = 0; } else if (i0 >= grid.nx - 1) { i0 = grid.nx - 2; fx = grid.nx - 1; }
      if (j0 < 0) { j0 = 0; fy = 0; } else if (j0 >= grid.ny - 1) { j0 = grid.ny - 2; fy = grid.ny - 1; }
      const tx = fx - i0, ty = fy - j0;
      const a = j0 * grid.nx + i0, b = a + grid.nx;
      const d = (grid.d[a] * (1 - tx) + grid.d[a + 1] * tx) * (1 - ty) + (grid.d[b] * (1 - tx) + grid.d[b + 1] * tx) * ty;
      const w = (grid.w[a] * (1 - tx) + grid.w[a + 1] * tx) * (1 - ty) + (grid.w[b] * (1 - tx) + grid.w[b + 1] * tx) * ty;
      if (w <= 1e-6) return region.top;
      let t = d / w;
      if (t <= 0) t = 0; else if (t >= 1) t = 1;
      sampleSlope = (Math.abs(region.h) * region.fractionSlope(t)) / w;
      return region.base + region.h * region.fraction(t);
    };

    const write = (row: number, fraction: number, sy: number, sz: number, kind: number, reg: number) => {
      const idx = row * W + c;
      if (cov1[idx] === 0) {
        cov1[idx] = fraction; src1[idx] = sy; z1[idx] = sz; kind1[idx] = kind; reg1[idx] = reg;
      } else if (cov2[idx] === 0) {
        cov2[idx] = fraction; src2[idx] = sy; z2[idx] = sz; kind2[idx] = kind; reg2[idx] = reg;
      } else {
        cov2[idx] += fraction;
      }
    };

    const addLine = (type: number, o: number, reg: number, level: number) => {
      linePoints.push({ c, o, key: ((level + 1000000) * 1024 + (reg + 1)) * 8 + type });
    };

    const segment = (ny: number, nz: number, kind: number, reg: number, wall: boolean) => {
      const no = (ny - nz - viewY) * k;
      if (no < curMin) {
        const bottom = po < curMin ? po : curMin;
        const regDisplay = reg >= 0 ? displays[reg] : null;
        if (po > curMin + 1e-3) {
          const u = (curMin - no) / (po - no);
          const emergeY = ny + u * (py - ny);
          if (frontierY - emergeY > silhouetteGap) {
            const owner = reg >= 0 && (frontierReg < 0 || regions[reg].depth >= regions[frontierReg].depth) ? reg : frontierReg;
            if (owner >= 0 && displays[owner].rim) addLine(LINE_HORIZON, curMin, owner, 0);
          }
        } else if (wall !== lastWall) {
          if (lastWall && lastReg >= 0 && displays[lastReg].walls) addLine(LINE_LIP, po, lastReg, 0);
          else if (wall && reg >= 0 && displays[reg].walls) addLine(LINE_FOOT, po, reg, 0);
        }
        if (kind !== 0) {
          const drawKind = wall && regDisplay && regDisplay.walls ? 2 : 1;
          const span = po - no;
          let rowTop = Math.floor(no);
          let rowBottom = Math.ceil(bottom) - 1;
          if (rowTop < 0) rowTop = 0;
          if (rowBottom > H - 1) rowBottom = H - 1;
          for (let row = rowTop; row <= rowBottom; row++) {
            const lo = row > no ? row : no;
            const hi = row + 1 < bottom ? row + 1 : bottom;
            const fraction = hi - lo;
            if (fraction <= 0) continue;
            const u = span > 0 ? (po - (lo + hi) * 0.5) / span : 0;
            write(row, fraction, py + u * (ny - py), pz + u * (nz - pz), drawKind, reg);
          }
          if (regDisplay && regDisplay.contours && !(wall && regDisplay.walls) && py !== ny) {
            const step = contourStep[reg];
            const ub = span > 0 ? (po - bottom) / span : 0;
            const zb = pz + ub * (nz - pz);
            const lowZ = Math.min(zb, nz), highZ = Math.max(zb, nz);
            const first = Math.ceil(lowZ / step.interval);
            const last = Math.floor(highZ / step.interval);
            for (let m = first; m <= last && m - first < 64; m++) {
              if (m === 0) continue;
              const level = m * step.interval;
              if (level === zb || level === nz) continue;
              const uu = (level - zb) / (nz - zb);
              const major = Math.round(m * step.every) % (5 * step.every) === 0;
              addLine(major ? LINE_CONTOUR_INDEX : LINE_CONTOUR, bottom + uu * (no - bottom), reg, m);
            }
          }
        }
        curMin = no;
        frontierY = ny;
        frontierReg = reg;
        lastWall = wall;
        lastReg = reg;
      }
      py = ny; pz = nz; po = no;
    };

    {
      const region = regionAt(yStart);
      pz = region ? heightIn(region, grids[region.index], yStart) : 0;
      po = (yStart - pz - viewY) * k;
    }

    const deeperOf = (a: number, b: number) => {
      if (a < 0) return b;
      if (b < 0) return a;
      return regions[a].depth >= regions[b].depth ? a : b;
    };
    let pieceReg = -1;
    {
      const startRegion = regionAt(yStart);
      pieceReg = startRegion ? startRegion.index : -1;
    }

    for (let b = 0; b < breaks.length - 1 && curMin > 0; b++) {
      const ySouth = breaks[b];
      const yNorth = breaks[b + 1];
      if (ySouth - yNorth <= 0) continue;
      const region = regionAt((ySouth + yNorth) * 0.5);
      const leftReg = pieceReg;
      pieceReg = region ? region.index : -1;
      if (!region) {
        if (Math.abs(pz) * k > 0.25) segment(ySouth, 0, 1, deeperOf(leftReg, -1), true);
        else { pz = 0; po = (ySouth - viewY) * k; }
        segment(yNorth, 0, 0, -1, false);
        continue;
      }

      const grid = grids[region.index]!;
      const reg = region.index;
      const zEnter = heightIn(region, grid, ySouth);
      if (Math.abs(zEnter - pz) * k > 0.25) segment(ySouth, zEnter, 1, deeperOf(leftReg, reg), true);
      else { pz = zEnter; po = (ySouth - zEnter - viewY) * k; }

      let y = ySouth;
      while (y > yNorth && curMin > 0) {
        const j = Math.floor((y - grid.y0) / grid.csy - 1e-9);
        let rowNorth = grid.y0 + j * grid.csy;
        if (!(rowNorth < y)) rowNorth = y - grid.csy;
        const chunkNorth = Math.max(yNorth, rowNorth);
        let i0 = Math.floor((x - grid.x0) / grid.csx);
        if (i0 < 0) i0 = 0; else if (i0 > grid.nx - 2) i0 = grid.nx - 2;
        const jj = j < 0 ? 0 : j > grid.ny - 2 ? grid.ny - 2 : j;
        const a = jj * grid.nx + i0, bIdx = a + grid.nx;
        const flat = grid.flat[a] && grid.flat[a + 1] && grid.flat[bIdx] && grid.flat[bIdx + 1];
        if (flat) {
          let runNorth = chunkNorth;
          let jr = j - 1;
          while (runNorth > yNorth && jr >= 0 && jr <= grid.ny - 2) {
            const ra = jr * grid.nx + i0, rb = ra + grid.nx;
            if (!(grid.flat[ra] && grid.flat[ra + 1] && grid.flat[rb] && grid.flat[rb + 1])) break;
            runNorth = Math.max(yNorth, grid.y0 + jr * grid.csy);
            jr--;
          }
          segment(runNorth, region.top, 1, reg, false);
          y = runNorth;
          continue;
        }
        const zMax = Math.max(region.base, region.top);
        if ((chunkNorth - zMax - viewY) * k >= curMin) {
          const zN = heightIn(region, grid, chunkNorth);
          py = chunkNorth; pz = zN; po = (chunkNorth - zN - viewY) * k;
          y = chunkNorth;
          continue;
        }
        const steps = Math.max(1, Math.ceil((y - chunkNorth) * k));
        const dy = (y - chunkNorth) / steps;
        for (let s = 1; s <= steps; s++) {
          const sy = s === steps ? chunkNorth : y - s * dy;
          const sz = heightIn(region, grid, sy);
          const slope = sampleSlope;
          const segmentSlope = Math.abs(sz - pz) / Math.max(1e-9, py - sy);
          const wall = slope > CLIFF_SLOPE || segmentSlope > CLIFF_SLOPE;
          segment(sy, sz, 1, reg, wall);
          if (curMin <= 0) break;
        }
        y = chunkNorth;
      }
    }
  }

  // Which ground rows the pixels show (plus the row below each, for interpolation).
  let minRow = Infinity, maxRow = -Infinity;
  for (let idx = 0; idx < size; idx++) {
    if (cov1[idx] > 0) {
      const r1 = (src1[idx] - viewY) * k - 0.5;
      if (r1 < minRow) minRow = r1;
      if (r1 > maxRow) maxRow = r1;
      if (cov2[idx] > 0) {
        const r2 = (src2[idx] - viewY) * k - 0.5;
        if (r2 < minRow) minRow = r2;
        if (r2 > maxRow) maxRow = r2;
      }
    }
  }
  const lines = linkLines(linePoints, 48 * dpr, 16 * dpr);
  if (!Number.isFinite(minRow)) return { canvas: null, lines };

  const rowOrigin = Math.floor(minRow) - 1;
  const rowCount = Math.floor(maxRow) - rowOrigin + 3;
  const used = new Uint8Array(rowCount);
  const markRow = (sy: number) => {
    const r = Math.floor((sy - viewY) * k - 0.5) - rowOrigin;
    if (r >= 0 && r < rowCount) used[r] = 1;
    if (r + 1 >= 0 && r + 1 < rowCount) used[r + 1] = 1;
  };
  for (let idx = 0; idx < size; idx++) {
    if (cov1[idx] > 0) {
      markRow(src1[idx]);
      if (cov2[idx] > 0) markRow(src2[idx]);
    }
  }

  // Group the rows into bands and paint the flat ground (plus hachures and outlines) for each.
  const bands: { r0: number; rows: number; pixels?: Uint8ClampedArray }[] = [];
  const MAX_BAND_ROWS = 4096;
  let r = 0;
  while (r < rowCount) {
    if (!used[r]) { r++; continue; }
    let end = r;
    let gap = 0;
    let scan = r;
    while (scan < rowCount && scan - r < MAX_BAND_ROWS) {
      if (used[scan]) { end = scan; gap = 0; } else if (++gap > 48) break;
      scan++;
    }
    bands.push({ r0: rowOrigin + r, rows: end - r + 1 });
    r = end + 1;
  }

  const rowBand = new Int32Array(rowCount).fill(-1);
  bands.forEach((band, index) => {
    const bandViewY = viewY + band.r0 / k;
    const canvas = new OffscreenCanvas(W, band.rows);
    const bctx = canvas.getContext("2d", { willReadFrequently: true })!;
    paintGround(bctx, W, band.rows, viewX, bandViewY, k);
    bctx.setTransform(k, 0, 0, k, -viewX * k, -bandViewY * k);
    drawGroundInk(bctx, model, displays, k, dpr, { minX: viewX, maxX: viewX + W / k, minY: bandViewY, maxY: bandViewY + band.rows / k }, true);
    band.pixels = bctx.getImageData(0, 0, W, band.rows).data;
    for (let q = 0; q < band.rows; q++) {
      const rr = band.r0 - rowOrigin + q;
      if (rr >= 0 && rr < rowCount) rowBand[rr] = index;
    }
  });

  const overlay = new OffscreenCanvas(W, H);
  const octx = overlay.getContext("2d")!;
  const image = octx.createImageData(W, H);
  const out = image.data;
  const color = [0, 0, 0];
  const ground = [0, 0, 0];
  const bandPixels = bands.map((band) => band.pixels!);
  const bandRow0 = bands.map((band) => band.r0);

  const sampleGround = (c: number, sy: number, target: number[]) => {
    const fr = (sy - viewY) * k - 0.5;
    const r0 = Math.floor(fr);
    const t = fr - r0;
    const rr0 = r0 - rowOrigin;
    const b0 = rr0 >= 0 && rr0 < rowCount ? rowBand[rr0] : -1;
    const b1 = rr0 + 1 >= 0 && rr0 + 1 < rowCount ? rowBand[rr0 + 1] : -1;
    if (b0 >= 0 && b1 >= 0) {
      const p0 = ((r0 - bandRow0[b0]) * W + c) * 4;
      const p1 = ((r0 + 1 - bandRow0[b1]) * W + c) * 4;
      const x0 = bandPixels[b0], x1 = bandPixels[b1];
      target[0] = x0[p0] + (x1[p1] - x0[p0]) * t;
      target[1] = x0[p0 + 1] + (x1[p1 + 1] - x0[p0 + 1]) * t;
      target[2] = x0[p0 + 2] + (x1[p1 + 2] - x0[p0 + 2]) * t;
    } else if (b0 >= 0 || b1 >= 0) {
      const band = b0 >= 0 ? b0 : b1;
      const row = b0 >= 0 ? r0 : r0 + 1;
      const p = ((row - bandRow0[band]) * W + c) * 4;
      const px = bandPixels[band];
      target[0] = px[p]; target[1] = px[p + 1]; target[2] = px[p + 2];
    } else {
      target[0] = ROCK[0]; target[1] = ROCK[1]; target[2] = ROCK[2];
    }
  };

  const wallStep = worldStep(6 * dpr, k);
  const wallTextures = displays.map((d) => (d.wallStyle ? wallTexture(d.wallStyle) : null));

  // Each region's walls take one flat tone from the average ground around them.
  const tint = new Float64Array(R * 4);
  for (let idx = 0; idx < size; idx++) {
    if (kind1[idx] !== 2 || cov1[idx] <= 0) continue;
    const reg = reg1[idx];
    if (reg < 0) continue;
    sampleGround(idx % W, src1[idx], ground);
    tint[reg * 4] += ground[0]; tint[reg * 4 + 1] += ground[1]; tint[reg * 4 + 2] += ground[2]; tint[reg * 4 + 3] += 1;
  }
  const wallTone = regions.map((_, i) => {
    const count = tint[i * 4 + 3];
    const base = count > 0 ? [tint[i * 4] / count, tint[i * 4 + 1] / count, tint[i * 4 + 2] / count] : ROCK;
    return [base[0] * 0.4 + ROCK[0] * 0.6, base[1] * 0.4 + ROCK[1] * 0.6, base[2] * 0.4 + ROCK[2] * 0.6];
  });

  // The inked cliff's strokes per column (world-anchored, so tiles agree at their seams).
  const strokeIndex = new Int32Array(W);
  const strokeDistance = new Float32Array(W);
  const strokeLength = new Float32Array(W);
  const strokeOffset = new Float32Array(W);
  for (let c = 0; c < W; c++) {
    const ux = (viewX + (c + 0.5) / k) / wallStep;
    const column = Math.floor(ux);
    const center = 0.5 + (hash2(column, 17) - 0.5) * 0.5;
    strokeIndex[c] = column;
    strokeDistance[c] = Math.abs(ux - column - center) * wallStep * k;
    strokeLength[c] = wallStep * (2.5 + hash2(column, 29) * 3);
    strokeOffset[c] = hash2(column, 41);
  }
  const strokeHalf = 0.45 * dpr;
  const strokeVary = 0.35 * dpr;

  const wallColor = (c: number, z: number, reg: number, target: number[]) => {
    const texture = reg >= 0 ? wallTextures[reg] : null;
    if (texture) {
      const xw = viewX + (c + 0.5) / k;
      const tw = texture.data.width, th = texture.data.height;
      let u = Math.floor((xw / texture.tileMeters) * tw) % tw;
      let v = Math.floor((-z / texture.tileMeters) * th) % th;
      if (u < 0) u += tw;
      if (v < 0) v += th;
      const p = (v * tw + u) * 4;
      target[0] = texture.data.pixels[p]; target[1] = texture.data.pixels[p + 1]; target[2] = texture.data.pixels[p + 2];
      return;
    }
    const tone = reg >= 0 ? wallTone[reg] : ROCK;
    let rr = tone[0], gg = tone[1], bb = tone[2];
    const distancePx = strokeDistance[c];
    if (distancePx < strokeHalf + strokeVary + 0.5) {
      const along = z / strokeLength[c] + strokeOffset[c];
      const piece = Math.floor(along);
      const inPiece = along - piece;
      if (inPiece > 0.12 && inPiece < 0.88 && hash2(strokeIndex[c], piece) > 0.3) {
        const half = strokeHalf + hash2(strokeIndex[c], piece + 7) * strokeVary;
        let coverage = half + 0.5 - distancePx;
        coverage = (coverage < 0 ? 0 : coverage > 1 ? 1 : coverage) * 0.75;
        rr += (INK[0] - rr) * coverage; gg += (INK[1] - gg) * coverage; bb += (INK[2] - bb) * coverage;
      }
    }
    target[0] = rr; target[1] = gg; target[2] = bb;
  };

  const isWallAt = (c: number, row: number) => c >= 0 && c < W && row >= 0 && row < H
    && kind1[row * W + c] === 2 && cov1[row * W + c] > 0.5;

  for (let row = 0; row < H; row++) {
    for (let c = 0; c < W; c++) {
      const idx = row * W + c;
      const a1 = cov1[idx];
      if (a1 <= 0) continue;
      const a2 = cov2[idx];
      const k1 = kind1[idx];
      if (k1 === 2) wallColor(c, z1[idx], reg1[idx], color);
      else sampleGround(c, src1[idx], color);
      let rr = color[0] * a1, gg = color[1] * a1, bb = color[2] * a1;
      let total = a1;
      if (a2 > 0) {
        if (kind2[idx] === 2) wallColor(c, z2[idx], reg2[idx], color);
        else sampleGround(c, src2[idx], color);
        rr += color[0] * a2; gg += color[1] * a2; bb += color[2] * a2;
        total += a2;
      }
      if (k1 === 2 && isWallAt(c, row - 2) && isWallAt(c, row + 2)
        && ((!isWallAt(c - 1, row) && !isWallAt(c - 1, row - 2) && !isWallAt(c - 1, row + 2))
          || (!isWallAt(c + 1, row) && !isWallAt(c + 1, row - 2) && !isWallAt(c + 1, row + 2)))) {
        const reg = reg1[idx];
        if (reg >= 0 && displays[reg].walls) {
          rr = rr * 0.3 + INK[0] * 0.7 * total;
          gg = gg * 0.3 + INK[1] * 0.7 * total;
          bb = bb * 0.3 + INK[2] * 0.7 * total;
        }
      }
      const p = idx * 4;
      out[p] = rr / total;
      out[p + 1] = gg / total;
      out[p + 2] = bb / total;
      out[p + 3] = (total > 1 ? 1 : total) * 255;
    }
  }
  octx.putImageData(image, 0, 0);
  return { canvas: overlay, lines };
}
