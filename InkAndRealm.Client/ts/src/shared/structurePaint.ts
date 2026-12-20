// Draws structure drawables (structures.ts) in the house style (ASSET_GUIDE.md, section 5a): flat
// washes in three tones by which way a face turns (west lit, south mid, east shade), sepia ink that
// is heavier on the lower-right, and drawn detail that appears as you zoom in: stone courses and
// joints, planks, wattle, roof courses, hatching in the shade. Everything is in projected world
// meters; k is device pixels per meter (the tile's scale).

import type { BandOp, CylinderOp, DecalOp, Drawable, Face, LinePt, Op, PrismOp, RoofOp, Tone } from "./structures";
import type { SkinImage, SkinSource } from "./structureSkins";
import type { Material } from "./structureStyles";

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

export const STRUCTURE_INK = "#34281c";
export const STRUCTURE_SHADOW_ALPHA = 0.18;
const OPENING = "#2a2119";
const LIT_LIMIT = 0.38;

// Line weight in meters: about a device pixel far away, 3.5 cm close up (the buildings' lod0 weight).
export function inkWidth(k: number): number {
  return Math.max(0.035, 0.9 / k);
}

const toneColor = (m: Material, t: Tone) => (t === 0 ? m.lit : t === 1 ? m.mid : m.shade);
const toneOf = (nx: number): Tone => (nx < -LIT_LIMIT ? 0 : nx > LIT_LIMIT ? 2 : 1);

// Deterministic 0..1 noise from integers (stone joints stay put across tiles and redraws).
function hash(a: number, b: number, c: number): number {
  let h = Math.imul(a | 0, 0x27d4eb2d) ^ Math.imul(b | 0, 0x165667b1) ^ Math.imul(c | 0, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

// All shadows of the given drawables as one fill, so overlaps don't darken twice.
export function paintStructureShadows(ctx: Ctx, drawables: Drawable[], alpha = STRUCTURE_SHADOW_ALPHA): void {
  if (drawables.length === 0) return;
  ctx.beginPath();
  for (const d of drawables) {
    const s = d.shadow;
    if (s.length < 6) continue;
    ctx.moveTo(s[0], s[1]);
    for (let i = 2; i < s.length; i += 2) ctx.lineTo(s[i], s[i + 1]);
    ctx.closePath();
  }
  ctx.fillStyle = `rgba(0, 0, 0, ${alpha})`;
  ctx.fill("nonzero");
}

// skins: resolves surface assets (structureSkins.ts); without it, or until a texture loads,
// materials draw their own pattern.
export function paintDrawable(ctx: Ctx, d: Drawable, k: number, seed: number, skins?: SkinSource): void {
  for (const op of d.ops) paintOp(ctx, op, k, seed, skins);
}

function paintOp(ctx: Ctx, op: Op, k: number, seed: number, skins?: SkinSource): void {
  switch (op.type) {
    case "band": return paintBand(ctx, op, k, seed, skins);
    case "cylinder": return paintCylinder(ctx, op, k, seed, skins);
    case "prism": return paintPrism(ctx, op, k, seed, skins);
    case "roof": return paintRoof(ctx, op, k);
    case "arch": return paintArch(ctx, op, k);
    case "leaf": return paintLeaf(ctx, op, k);
  }
}

const NEAR_PX = 2.5;

// ── Helpers ───────────────────────────────────────────────────────────────────

function poly(ctx: Ctx, pts: number[], close = true): void {
  ctx.moveTo(pts[0], pts[1]);
  for (let i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i], pts[i + 1]);
  if (close) ctx.closePath();
}

function strokeInk(ctx: Ctx, lines: { pts: number[]; w: number; closed?: boolean }[], lw: number): void {
  if (lines.length === 0) return;
  ctx.strokeStyle = STRUCTURE_INK;
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  // Batched by weight.
  const byW = new Map<number, typeof lines>();
  for (const l of lines) {
    if (l.pts.length < 4) continue;
    const w = Math.round(l.w * 20) / 20;
    let list = byW.get(w);
    if (!list) { list = []; byW.set(w, list); }
    list.push(l);
  }
  for (const [w, list] of byW) {
    ctx.beginPath();
    for (const l of list) poly(ctx, l.pts, !!l.closed);
    ctx.lineWidth = lw * w;
    ctx.stroke();
  }
}

// A point on a face: u (0..1 along its base) at height z.
function faceAt(f: Face, u: number, z: number): [number, number] {
  return [f.x0 + (f.x1 - f.x0) * u, f.y0 + (f.y1 - f.y0) * u - (f.g0 + (f.g1 - f.g0) * u) - z];
}

function facePatterns(ctx: Ctx, faces: Face[], mat: Material, k: number, seed: number, lw: number): void {
  const pattern = mat.pattern;
  if (pattern === "none") return;
  const rowPx = (mat.course || mat.block) * k;
  if (rowPx < 4) return;
  ctx.save();
  ctx.strokeStyle = STRUCTURE_INK;
  ctx.globalAlpha = 0.32;
  ctx.lineWidth = lw * 0.55;
  ctx.lineCap = "butt";
  for (const f of faces) {
    ctx.save();
    ctx.beginPath();
    poly(ctx, f.q);
    ctx.clip();
    ctx.beginPath();
    const sMin = Math.min(f.s0, f.s1), sMax = Math.max(f.s0, f.s1), span = f.s1 - f.s0;
    const uOf = (s: number) => (Math.abs(span) < 1e-9 ? 0.5 : (s - f.s0) / span);
    if (pattern === "ashlar" || pattern === "rubble" || pattern === "flags") {
      const rough = pattern === "rubble";
      let z = Math.floor(f.z0 / mat.course) * mat.course;
      for (let row = Math.floor(f.z0 / mat.course); z < f.z1; row++) {
        const hRow = rough ? mat.course * (0.75 + 0.5 * hash(seed, row, 7)) : mat.course;
        const zTop = z + hRow;
        if (zTop > f.z0 && zTop < f.z1 - 0.01) {
          const a = faceAt(f, 0, zTop), b = faceAt(f, 1, zTop);
          ctx.moveTo(a[0], a[1]);
          ctx.lineTo(b[0], b[1]);
        }
        // Upright joints, staggered row to row.
        const offset = (row & 1) * 0.5 * mat.block;
        const j0 = Math.floor((sMin - offset) / mat.block) - 1, j1 = Math.ceil((sMax - offset) / mat.block) + 1;
        for (let j = j0; j <= j1; j++) {
          const w = rough ? mat.block * (0.6 + 0.8 * hash(seed, row, j)) : mat.block;
          const s = offset + j * mat.block + (rough ? (hash(seed, j, row) - 0.5) * w * 0.4 : (hash(seed, j, row) - 0.5) * mat.block * 0.12);
          if (s <= sMin || s >= sMax) continue;
          const u = uOf(s);
          const a = faceAt(f, u, Math.max(z, f.z0)), b = faceAt(f, u, Math.min(zTop, f.z1));
          ctx.moveTo(a[0], a[1]);
          ctx.lineTo(b[0], b[1]);
        }
        z = zTop;
      }
    } else if (pattern === "planks" || pattern === "logs") {
      const j0 = Math.floor(sMin / mat.block), j1 = Math.ceil(sMax / mat.block);
      for (let j = j0; j <= j1; j++) {
        const s = j * mat.block;
        if (s <= sMin || s >= sMax) continue;
        const u = uOf(s);
        const a = faceAt(f, u, f.z0), b = faceAt(f, u, f.z1);
        ctx.moveTo(a[0], a[1]);
        ctx.lineTo(b[0], b[1]);
      }
    } else if (pattern === "wattle") {
      // Woven rods: each row a run of dashes, every other row shifted half a weave.
      ctx.stroke();
      ctx.beginPath();
      ctx.globalAlpha = 0.45;
      const len = Math.hypot(f.x1 - f.x0, f.y1 - f.y0) || 1;
      let row = 0;
      for (let z = f.z0 + mat.course / 2; z < f.z1; z += mat.course, row++) {
        ctx.setLineDash([mat.block * 0.5, mat.block * 0.5]);
        ctx.lineDashOffset = (row & 1) * mat.block * 0.5 + (f.s0 % mat.block);
        const a = faceAt(f, 0, z), b = faceAt(f, 1, z);
        ctx.beginPath();
        ctx.moveTo(a[0], a[1]);
        ctx.lineTo(b[0], b[1]);
        ctx.lineWidth = Math.min(mat.course * 0.6, lw * 1.2) * (len > 0 ? 1 : 1);
        ctx.stroke();
      }
      ctx.setLineDash([]);
      ctx.beginPath();
    }
    ctx.stroke();
    ctx.restore();
  }
  ctx.restore();
}

// Hatching in the shade (ASSET_GUIDE.md, section 5a: shaded areas only, at -0.95 rad).
function hatchFaces(ctx: Ctx, faces: Face[], k: number, lw: number): void {
  if (k < 10) return;
  const shade = faces.filter((f) => f.tone === 2);
  if (shade.length === 0) return;
  const spacing = Math.max(0.16, 6 / k);
  const dx = Math.cos(-0.95), dy = Math.sin(-0.95);
  const nx = -dy, ny = dx;
  ctx.save();
  ctx.beginPath();
  for (const f of shade) poly(ctx, f.q);
  ctx.clip();
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const f of shade) for (let i = 0; i < 8; i += 2) { x0 = Math.min(x0, f.q[i]); x1 = Math.max(x1, f.q[i]); y0 = Math.min(y0, f.q[i + 1]); y1 = Math.max(y1, f.q[i + 1]); }
  const corners = [[x0, y0], [x1, y0], [x0, y1], [x1, y1]];
  const proj = corners.map(([x, y]) => x * nx + y * ny);
  const lo = Math.min(...proj), hi = Math.max(...proj);
  const reach = Math.hypot(x1 - x0, y1 - y0);
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  const c0 = cx * nx + cy * ny;
  ctx.beginPath();
  for (let s = Math.ceil(lo / spacing) * spacing; s < hi; s += spacing) {
    const ox = cx + nx * (s - c0), oy = cy + ny * (s - c0);
    ctx.moveTo(ox - dx * reach, oy - dy * reach);
    ctx.lineTo(ox + dx * reach, oy + dy * reach);
  }
  ctx.strokeStyle = STRUCTURE_INK;
  ctx.globalAlpha = 0.4;
  ctx.lineWidth = lw * 0.5;
  ctx.stroke();
  ctx.restore();
}

function fillFaces(ctx: Ctx, faces: Face[], mat: Material): void {
  for (const tone of [0, 1, 2] as Tone[]) {
    let any = false;
    ctx.beginPath();
    for (const f of faces) {
      if (f.tone !== tone) continue;
      poly(ctx, f.q);
      any = true;
    }
    if (!any) continue;
    ctx.fillStyle = toneColor(mat, tone);
    ctx.fill();
    // A hairline of the same wash closes antialiasing seams between neighbouring faces.
    ctx.strokeStyle = toneColor(mat, tone);
    ctx.lineWidth = 0.02;
    ctx.stroke();
  }
}

// ── Surface assets (ASSET_GUIDE.md, section 11a) ──────────────────────────────
// A skin is drawn as seen straight on and lit like a front (mid) face. Lit and shaded faces get a
// wash over it: the same mix the flat tones below use, so a far wall (flat tones from the tile's
// average colour) and a near one (the tile itself) agree.

const LIT_RGB: [number, number, number] = [255, 248, 232];
const INK_RGB: [number, number, number] = [52, 40, 28];
const LIT_WASH = 0.3;
const SHADE_WASH = 0.36;
// Device pixels per meter below which a skin is drawn as flat tones of its average colour.
export const SKIN_TEXTURE_MIN_K = 8;

const rgbHex = (c: number[]) => "#" + c.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, "0")).join("");
const mixRgb = (a: number[], b: number[], t: number) => a.map((v, i) => v + (b[i] - v) * t);

const flatSkins = new WeakMap<Material, { avg: number[]; mat: Material }>();

function flatSkinMaterial(mat: Material, avg: [number, number, number]): Material {
  const hit = flatSkins.get(mat);
  if (hit && hit.avg[0] === avg[0] && hit.avg[1] === avg[1] && hit.avg[2] === avg[2]) return hit.mat;
  const flat: Material = {
    ...mat,
    lit: rgbHex(mixRgb(avg, LIT_RGB, LIT_WASH)),
    mid: rgbHex(avg),
    shade: rgbHex(mixRgb(avg, INK_RGB, SHADE_WASH)),
  };
  flatSkins.set(mat, { avg, mat: flat });
  return flat;
}

// The material's skin when it has one that has loaded.
function skinOf(mat: Material, skins: SkinSource | undefined): SkinImage | null {
  return mat.skin && skins ? skins(mat.skin) : null;
}

// Faces filled with a skin. The tile is laid in wall space, like cliff wall textures (section 9.8):
// across by distance along the line (s), up by height above the ground (z), the top of the image
// higher, one tile per tileMeters. Faces whose s runs right to left use -s, so the light baked into
// the tile always comes from the upper left. Joints carry on across corners and between pieces.
function fillSkinnedFaces(ctx: Ctx, faces: Face[], mat: Material, skin: SkinImage, k: number): void {
  // Flat tones underneath: the far look, and no seams between faces filled one at a time.
  fillFaces(ctx, faces, flatSkinMaterial(mat, skin.avg));
  if (k < SKIN_TEXTURE_MIN_K) return;
  const pattern = ctx.createPattern(skin.image as CanvasImageSource, "repeat");
  if (!pattern) return;
  const sc = skin.tileMeters / skin.image.width; // meters per tile pixel
  for (const f of faces) {
    const span = f.s1 - f.s0;
    if (Math.abs(span) < 1e-6) continue;
    const dx = f.x1 - f.x0, dyg = (f.y1 - f.g1) - (f.y0 - f.g0);
    const sigma = dx / span < 0 ? -1 : 1;
    pattern.setTransform(new DOMMatrix([
      (dx * sigma * sc) / span, (dyg * sigma * sc) / span,
      0, sc,
      f.x0 - (dx * f.s0) / span, f.y0 - f.g0 - (dyg * f.s0) / span,
    ]));
    ctx.beginPath();
    poly(ctx, f.q);
    ctx.fillStyle = pattern;
    ctx.fill();
  }
  for (const [tone, color, alpha] of [[0, LIT_RGB, LIT_WASH], [2, INK_RGB, SHADE_WASH]] as [Tone, number[], number][]) {
    let any = false;
    ctx.beginPath();
    for (const f of faces) {
      if (f.tone !== tone) continue;
      poly(ctx, f.q);
      any = true;
    }
    if (!any) continue;
    ctx.fillStyle = `rgba(${color[0]}, ${color[1]}, ${color[2]}, ${alpha})`;
    ctx.fill();
  }
}

// ── Bands (wall courses, parapets, merlons, posts, rails, pickets) ────────────

function lineAtS(line: LinePt[], s: number): LinePt | null {
  if (line.length === 0) return null;
  if (s <= line[0].s) return line[0];
  for (let i = 1; i < line.length; i++) {
    if (line[i].s >= s) {
      const a = line[i - 1], b = line[i], f = (s - a.s) / ((b.s - a.s) || 1);
      return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, g: a.g + (b.g - a.g) * f, s };
    }
  }
  return line[line.length - 1];
}

function paintBand(ctx: Ctx, op: BandOp, k: number, seed: number, skins?: SkinSource): void {
  if (op.near !== undefined && op.near * k < (op.nearPx ?? NEAR_PX)) return;
  if (op.far !== undefined && op.far * k >= (op.nearPx ?? NEAR_PX)) return;
  let lw = inkWidth(k);
  if (op.near !== undefined) lw = Math.min(lw, Math.max(0.6 / k, op.near * 0.16));

  const skin = skinOf(op.mat, skins);
  if (skin) {
    fillSkinnedFaces(ctx, op.faces, op.mat, skin, k);
  } else {
    fillFaces(ctx, op.faces, op.mat);
    facePatterns(ctx, op.faces, op.mat, k, seed, lw);
  }
  hatchFaces(ctx, op.faces, k, lw);

  // The top.
  if (op.top.length >= 6) {
    ctx.beginPath();
    poly(ctx, op.top);
    ctx.fillStyle = op.topMat.top;
    ctx.fill();
    ctx.strokeStyle = op.topMat.top;
    ctx.lineWidth = 0.02;
    ctx.stroke();
    if (op.topMat.pattern === "flags" && op.topMat.block * k >= 6) {
      const A = op.topA, B = op.topB;
      const s0 = Math.max(A[0].s, B[0].s), s1 = Math.min(A[A.length - 1].s, B[B.length - 1].s);
      ctx.save();
      ctx.beginPath();
      for (let s = Math.ceil(s0 / op.topMat.block) * op.topMat.block; s < s1; s += op.topMat.block) {
        const a = lineAtS(A, s), b = lineAtS(B, s);
        if (!a || !b) continue;
        ctx.moveTo(a.x, a.y - a.g - op.topZ);
        ctx.lineTo(b.x, b.y - b.g - op.topZ);
      }
      ctx.strokeStyle = STRUCTURE_INK;
      ctx.globalAlpha = 0.22;
      ctx.lineWidth = lw * 0.5;
      ctx.stroke();
      ctx.restore();
    }
  }

  // Pointed tops (pickets): a triangle over each visible face.
  if (op.shape === "picket" && op.tip > 0) {
    for (const f of op.faces) {
      const a = faceAt(f, 0, f.z1), b = faceAt(f, 1, f.z1), c = faceAt(f, 0.5, f.z1 + op.tip);
      ctx.beginPath();
      ctx.moveTo(a[0], a[1]); ctx.lineTo(c[0], c[1]); ctx.lineTo(b[0], b[1]); ctx.closePath();
      ctx.fillStyle = toneColor(skin ? flatSkinMaterial(op.mat, skin.avg) : op.mat, f.tone);
      ctx.fill();
      ctx.strokeStyle = STRUCTURE_INK;
      ctx.lineWidth = lw;
      ctx.stroke();
    }
  }

  strokeInk(ctx, op.ink, lw);
}

// ── Cylinders: round towers and palisade logs ──────────────────────────────────

function paintCylinder(ctx: Ctx, op: CylinderOp, k: number, seed: number, skins?: SkinSource): void {
  if (op.near !== undefined && op.near * k < (op.nearPx ?? NEAR_PX)) return;
  const r = op.r;
  if (r * k < 0.4) return;
  let lw = inkWidth(k);
  const small = op.near !== undefined;
  if (small) lw = Math.min(lw, Math.max(0.6 / k, r * 0.3));
  const base = op.cy - op.g;
  const N = small ? 12 : Math.max(16, Math.min(72, Math.round(r * k * 0.8)));
  const at = (a: number, z: number): [number, number] => [op.cx + Math.cos(a) * r, base + Math.sin(a) * r - z];

  // Front half: angles 0 (east) through PI/2 (south) to PI (west); three tones by facing.
  const faces: Face[] = [];
  for (let i = 0; i < N; i++) {
    const a0 = (Math.PI * i) / N, a1 = (Math.PI * (i + 1)) / N, am = (a0 + a1) / 2;
    const p0 = at(a1, op.z0), p1 = at(a0, op.z0), p2 = at(a0, op.z1), p3 = at(a1, op.z1);
    faces.push({
      q: [...p0, ...p1, ...p2, ...p3], tone: toneOf(Math.cos(am)),
      x0: op.cx + Math.cos(a1) * r, y0: op.cy + Math.sin(a1) * r, g0: op.g,
      x1: op.cx + Math.cos(a0) * r, y1: op.cy + Math.sin(a0) * r, g1: op.g,
      z0: op.z0, z1: op.z1, s0: (Math.PI - a1) * r, s1: (Math.PI - a0) * r,
    });
  }
  const skin = skinOf(op.mat, skins);
  if (skin) fillSkinnedFaces(ctx, faces, op.mat, skin, k);
  else fillFaces(ctx, faces, op.mat);
  if (!small) {
    // Courses follow the curve: draw each as an arc of the front half.
    const mat = op.mat;
    if (!skin && mat.pattern !== "none" && mat.course * k >= 4) {
      ctx.save();
      ctx.strokeStyle = STRUCTURE_INK;
      ctx.globalAlpha = 0.32;
      ctx.lineWidth = lw * 0.55;
      ctx.beginPath();
      const rough = mat.pattern === "rubble";
      let z = op.z0, row = 0;
      while (z < op.z1 - 0.01) {
        const hRow = rough ? mat.course * (0.75 + 0.5 * hash(seed, row, 11)) : mat.course;
        const zt = Math.min(op.z1, z + hRow);
        if (zt < op.z1 - 0.01) {
          for (let i = 0; i <= N; i++) { const p = at(Math.PI - (Math.PI * i) / N, zt); if (i === 0) ctx.moveTo(p[0], p[1]); else ctx.lineTo(p[0], p[1]); }
        }
        const circ = Math.PI * r;
        const off = (row & 1) * 0.5 * mat.block;
        for (let s = off + mat.block * (0.5 + (hash(seed, row, 3) - 0.5) * 0.2); s < circ; s += rough ? mat.block * (0.6 + 0.8 * hash(seed, row, Math.round(s * 10))) : mat.block) {
          const a = Math.PI - s / r;
          const p = at(a, z), q = at(a, zt);
          ctx.moveTo(p[0], p[1]); ctx.lineTo(q[0], q[1]);
        }
        z = zt;
        row++;
      }
      ctx.stroke();
      ctx.restore();
    }
    hatchFaces(ctx, faces, k, lw);
  }

  // Top: a flat disc, or a cone for a sharpened log.
  if (op.tip > 0) {
    const apex: [number, number] = [op.cx, base - op.z1 - op.tip];
    for (const [a0, a1, tone] of [[Math.PI, Math.PI * 0.62, 0], [Math.PI * 0.62, Math.PI * 0.38, 1], [Math.PI * 0.38, 0, 2]] as [number, number, Tone][]) {
      ctx.beginPath();
      ctx.moveTo(apex[0], apex[1]);
      for (let i = 0; i <= 4; i++) { const p = at(a0 + ((a1 - a0) * i) / 4, op.z1); ctx.lineTo(p[0], p[1]); }
      ctx.closePath();
      ctx.fillStyle = toneColor(skin ? flatSkinMaterial(op.mat, skin.avg) : op.mat, tone);
      ctx.fill();
    }
  } else {
    ctx.beginPath();
    ctx.arc(op.cx, base - op.z1, r, 0, Math.PI * 2);
    ctx.fillStyle = op.topMat.top;
    ctx.fill();
  }

  // Ink: both sides, the foot, and the top's outline (or the cone's).
  ctx.strokeStyle = STRUCTURE_INK;
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.beginPath();
  const l0 = at(Math.PI, op.z0), l1 = at(Math.PI, op.z1);
  ctx.moveTo(l0[0], l0[1]); ctx.lineTo(l1[0], l1[1]);
  ctx.lineWidth = lw;
  ctx.stroke();
  ctx.beginPath();
  const r0 = at(0, op.z0), r1 = at(0, op.z1);
  ctx.moveTo(r0[0], r0[1]); ctx.lineTo(r1[0], r1[1]);
  ctx.lineWidth = lw * 1.5;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(op.cx, base - op.z0, r, 0, Math.PI);
  ctx.lineWidth = lw * (op.z0 <= 0.01 ? 1.6 : 1);
  ctx.stroke();
  ctx.beginPath();
  if (op.tip > 0) {
    const apexY = base - op.z1 - op.tip;
    ctx.moveTo(l1[0], l1[1]); ctx.lineTo(op.cx, apexY); ctx.lineTo(r1[0], r1[1]);
    ctx.arc(op.cx, base - op.z1, r, 0, Math.PI);
  } else {
    ctx.arc(op.cx, base - op.z1, r, 0, Math.PI * 2);
  }
  ctx.lineWidth = lw;
  ctx.stroke();
}

// ── Prisms: square towers and gatehouses ──────────────────────────────────────

function paintPrism(ctx: Ctx, op: PrismOp, k: number, seed: number, skins?: SkinSource): void {
  const lw = inkWidth(k);
  const pts = op.pts, n = pts.length / 2;
  let area = 0;
  for (let i = 0; i < n; i++) { const j = (i + 1) % n; area += pts[i * 2] * pts[j * 2 + 1] - pts[j * 2] * pts[i * 2 + 1]; }
  const faces: Face[] = [];
  const ink: { pts: number[]; w: number; closed?: boolean }[] = [];
  const P = (i: number, z: number) => [pts[i * 2], pts[i * 2 + 1] - op.g - z];
  let s = 0;
  const vis: boolean[] = [];
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const dx = pts[j * 2] - pts[i * 2], dy = pts[j * 2 + 1] - pts[i * 2 + 1], len = Math.hypot(dx, dy) || 1;
    // Outward normal.
    const nx = (area > 0 ? dy : -dy) / len, ny = (area > 0 ? -dx : dx) / len;
    const v = ny > 0.02;
    vis.push(v);
    if (v) {
      faces.push({
        q: [...P(i, op.z0), ...P(j, op.z0), ...P(j, op.z1), ...P(i, op.z1)], tone: toneOf(nx),
        x0: pts[i * 2], y0: pts[i * 2 + 1], g0: op.g, x1: pts[j * 2], y1: pts[j * 2 + 1], g1: op.g,
        z0: op.z0, z1: op.z1, s0: s, s1: s + len,
      });
      ink.push({ pts: [...P(i, op.z0), ...P(j, op.z0)], w: 1.6 });
    }
    s += len;
  }
  for (let i = 0; i < n; i++) {
    const before = vis[(i - 1 + n) % n], after = vis[i];
    if (before || after) ink.push({ pts: [...P(i, op.z0), ...P(i, op.z1)], w: before && !after ? 1.5 : 1 });
  }
  const skin = skinOf(op.mat, skins);
  if (skin) {
    fillSkinnedFaces(ctx, faces, op.mat, skin, k);
  } else {
    fillFaces(ctx, faces, op.mat);
    facePatterns(ctx, faces, op.mat, k, seed, lw);
  }
  hatchFaces(ctx, faces, k, lw);
  const top: number[] = [];
  for (let i = 0; i < n; i++) top.push(...P(i, op.z1));
  ctx.beginPath();
  poly(ctx, top);
  ctx.fillStyle = op.topMat.top;
  ctx.fill();
  ink.push({ pts: top, w: 1, closed: true });
  strokeInk(ctx, ink, lw);
}

// ── Roofs: cones and pyramids ─────────────────────────────────────────────────

function paintRoof(ctx: Ctx, op: RoofOp, k: number): void {
  const lw = inkWidth(k);
  const ring = op.ring, n = ring.length / 2;
  const ax = op.cx, ay = op.cy, az = op.g + op.apex;
  const P = (x: number, y: number, z: number): [number, number] => [x, y - z];
  const apex = P(ax, ay, az);
  type Tri = { i: number; tone: Tone; vis: boolean };
  const tris: Tri[] = [];
  let area = 0;
  for (let i = 0; i < n; i++) { const j = (i + 1) % n; area += ring[i * 2] * ring[j * 2 + 1] - ring[j * 2] * ring[i * 2 + 1]; }
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const p = [ring[i * 2], ring[i * 2 + 1], op.g + op.z], q = [ring[j * 2], ring[j * 2 + 1], op.g + op.z];
    const e1 = [q[0] - p[0], q[1] - p[1], q[2] - p[2]], e2 = [ax - p[0], ay - p[1], az - p[2]];
    let N = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    if (N[2] < 0) N = N.map((v) => -v);
    const vis = N[1] + N[2] > 0 && Math.abs(N[1]) + Math.abs(N[0]) > 0;
    const hl = Math.hypot(N[0], N[1]) || 1;
    // Faces turned mostly toward the light (west, or up and north-west) are lit.
    tris.push({ i, tone: toneOf(N[0] / hl), vis: vis && (N[1] + N[2]) > 1e-6 });
  }
  void area;
  for (const tone of [0, 1, 2] as Tone[]) {
    ctx.beginPath();
    let any = false;
    for (const t of tris) {
      if (!t.vis || t.tone !== tone) continue;
      const j = (t.i + 1) % n;
      const p = P(ring[t.i * 2], ring[t.i * 2 + 1], op.g + op.z), q = P(ring[j * 2], ring[j * 2 + 1], op.g + op.z);
      ctx.moveTo(apex[0], apex[1]); ctx.lineTo(p[0], p[1]); ctx.lineTo(q[0], q[1]); ctx.closePath();
      any = true;
    }
    if (!any) continue;
    ctx.fillStyle = toneColor(op.mat, tone);
    ctx.fill();
    ctx.strokeStyle = toneColor(op.mat, tone);
    ctx.lineWidth = 0.02;
    ctx.stroke();
  }
  // Courses of tiles, slates or thatch, parallel to the eaves.
  const slant = Math.hypot(op.apex - op.z, Math.hypot(ring[0] - ax, ring[1] - ay));
  const course = op.mat.course || 0.3;
  if (course * k >= 4 && slant > 0) {
    ctx.save();
    ctx.beginPath();
    for (let f = course / slant; f < 0.97; f += course / slant) {
      for (const t of tris) {
        if (!t.vis) continue;
        const j = (t.i + 1) % n;
        const p = P(ring[t.i * 2] + (ax - ring[t.i * 2]) * f, ring[t.i * 2 + 1] + (ay - ring[t.i * 2 + 1]) * f, op.g + op.z + (op.apex - op.z) * f);
        const q = P(ring[j * 2] + (ax - ring[j * 2]) * f, ring[j * 2 + 1] + (ay - ring[j * 2 + 1]) * f, op.g + op.z + (op.apex - op.z) * f);
        ctx.moveTo(p[0], p[1]); ctx.lineTo(q[0], q[1]);
      }
    }
    ctx.strokeStyle = STRUCTURE_INK;
    ctx.globalAlpha = 0.3;
    ctx.lineWidth = lw * 0.5;
    ctx.stroke();
    ctx.restore();
  }
  // Ink: eaves of visible faces, hips (pyramids) and the silhouette.
  const ink: { pts: number[]; w: number }[] = [];
  for (let k2 = 0; k2 < n; k2++) {
    const t = tris[k2], prev = tris[(k2 - 1 + n) % n];
    const p = P(ring[t.i * 2], ring[t.i * 2 + 1], op.g + op.z);
    if (t.vis) {
      const j = (t.i + 1) % n;
      const q = P(ring[j * 2], ring[j * 2 + 1], op.g + op.z);
      ink.push({ pts: [...p, ...q], w: 1.5 });
    }
    if (t.vis !== prev.vis || (!op.smooth && t.vis)) ink.push({ pts: [...p, ...apex], w: t.vis !== prev.vis && prev.vis ? 1.4 : 1 });
  }
  strokeInk(ctx, ink, lw);
}

// ── Openings and gate leaves ──────────────────────────────────────────────────

function decalMap(op: DecalOp) {
  const w = Math.hypot(op.x1 - op.x0, op.y1 - op.y0) || 1;
  return (u: number, z: number): [number, number] => {
    const f = u / w;
    return [op.x0 + (op.x1 - op.x0) * f, op.y0 + (op.y1 - op.y0) * f - op.g - op.z0 - z];
  };
}

function archOutline(op: DecalOp, inset: number): [number, number][] {
  const m = decalMap(op);
  const w = Math.hypot(op.x1 - op.x0, op.y1 - op.y0);
  const half = w / 2 - inset;
  const rise = Math.min(half, Math.max(0.2, op.h - inset) * 0.5);
  const spring = Math.max(0, op.h - inset - rise);
  const out: [number, number][] = [m(w / 2 - half, 0), m(w / 2 - half, spring)];
  for (let i = 1; i < 16; i++) {
    const a = Math.PI - (Math.PI * i) / 16;
    out.push(m(w / 2 + Math.cos(a) * half, spring + Math.sin(a) * rise));
  }
  out.push(m(w / 2 + half, spring), m(w / 2 + half, 0));
  return out;
}

function paintArch(ctx: Ctx, op: DecalOp, k: number): void {
  const lw = inkWidth(k);
  const w = Math.hypot(op.x1 - op.x0, op.y1 - op.y0);
  if (w * k < 1.5) return;
  const outer = archOutline(op, 0);
  // The passage's shadow, then the door leaves set back in it.
  ctx.beginPath();
  poly(ctx, outer.flat());
  ctx.fillStyle = OPENING;
  ctx.fill();
  if (w * k >= 6) {
    const door = archOutline(op, Math.min(0.18, w * 0.06));
    ctx.beginPath();
    poly(ctx, door.flat());
    ctx.fillStyle = op.mat.shade;
    ctx.fill();
    const m = decalMap(op);
    ctx.save();
    ctx.beginPath();
    poly(ctx, door.flat());
    ctx.clip();
    ctx.beginPath();
    const plank = op.mat.block || 0.25;
    if (plank * k >= 3) for (let u = plank; u < w; u += plank) { const a = m(u, 0), b = m(u, op.h); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); }
    ctx.strokeStyle = STRUCTURE_INK;
    ctx.globalAlpha = 0.35;
    ctx.lineWidth = lw * 0.5;
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.beginPath();
    const a = m(w / 2, 0), b = m(w / 2, op.h);
    ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]);
    ctx.lineWidth = lw * 0.9;
    ctx.stroke();
    ctx.restore();
    // Voussoirs round the arch.
    if (k >= 8) {
      const half = w / 2, rise = Math.min(half, op.h * 0.5), spring = Math.max(0, op.h - rise);
      ctx.beginPath();
      for (let i = 1; i < 9; i++) {
        const ang = Math.PI - (Math.PI * i) / 9;
        const p = m(w / 2 + Math.cos(ang) * half, spring + Math.sin(ang) * rise);
        const q = m(w / 2 + Math.cos(ang) * (half + 0.45), spring + Math.sin(ang) * (rise + 0.45));
        ctx.moveTo(p[0], p[1]); ctx.lineTo(q[0], q[1]);
      }
      ctx.strokeStyle = STRUCTURE_INK;
      ctx.globalAlpha = 0.6;
      ctx.lineWidth = lw * 0.6;
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
  }
  ctx.beginPath();
  poly(ctx, outer.flat(), false);
  ctx.strokeStyle = STRUCTURE_INK;
  ctx.lineWidth = lw * 1.3;
  ctx.lineJoin = "round";
  ctx.stroke();
}

function paintLeaf(ctx: Ctx, op: DecalOp, k: number): void {
  const lw = Math.min(inkWidth(k), Math.max(0.6 / k, 0.02));
  const w = Math.hypot(op.x1 - op.x0, op.y1 - op.y0);
  if (w * k < 1.5) return;
  const m = decalMap(op);
  const ny = (op.x1 - op.x0) / (w || 1);
  // Edge-on: only the top rail shows.
  if (Math.abs(ny) < 0.05) {
    const a = m(0, op.h), b = m(w, op.h);
    ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]);
    ctx.strokeStyle = STRUCTURE_INK; ctx.lineWidth = lw * 2; ctx.stroke();
    return;
  }
  const quad = (u0: number, u1: number, z0: number, z1: number, tone: Tone) => {
    const pts = [...m(u0, z0), ...m(u1, z0), ...m(u1, z1), ...m(u0, z1)];
    ctx.beginPath(); poly(ctx, pts);
    ctx.fillStyle = toneColor(op.mat, tone); ctx.fill();
    ctx.strokeStyle = STRUCTURE_INK; ctx.lineWidth = lw; ctx.stroke();
  };
  const h = op.h;
  switch (op.pattern) {
    case "rails": {
      const bar = Math.min(0.11, h * 0.09);
      for (const f of [0.1, 0.38, 0.66, 0.93]) quad(0, w, h * f - bar / 2, h * f + bar / 2, 1);
      quad(0, 0.1, 0, h, 1);
      quad(w - 0.1, w, 0, h, 2);
      // The brace, from the hinge's foot to the far top.
      const a = m(0.1, h * 0.1), b = m(w - 0.1, h * 0.93);
      ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]);
      ctx.strokeStyle = STRUCTURE_INK; ctx.lineWidth = Math.max(lw * 3, 0.09); ctx.stroke();
      ctx.strokeStyle = op.mat.mid; ctx.lineWidth = Math.max(lw * 3, 0.09) - lw * 1.6; ctx.stroke();
      break;
    }
    case "pickets": {
      for (const f of [0.25, 0.75]) quad(0, w, h * f - 0.035, h * f + 0.035, 2);
      for (let u = 0.04; u < w - 0.05; u += 0.15) {
        const pts = [...m(u, 0), ...m(u + 0.075, 0), ...m(u + 0.075, h - 0.07), ...m(u + 0.0375, h), ...m(u, h - 0.07)];
        ctx.beginPath(); poly(ctx, pts);
        ctx.fillStyle = op.mat.mid; ctx.fill();
        ctx.strokeStyle = STRUCTURE_INK; ctx.lineWidth = lw; ctx.stroke();
      }
      break;
    }
    default: {
      quad(0, w, 0, h, 1);
      ctx.save();
      ctx.beginPath();
      const step = op.pattern === "wattle" ? 0.08 : op.mat.block || 0.2;
      if (step * k >= 3) {
        if (op.pattern === "wattle") for (let z = step; z < h; z += step) { const a = m(0, z), b = m(w, z); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); }
        else for (let u = step; u < w; u += step) { const a = m(u, 0), b = m(u, h); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); }
      }
      ctx.strokeStyle = STRUCTURE_INK; ctx.globalAlpha = 0.35; ctx.lineWidth = lw * 0.6; ctx.stroke();
      ctx.restore();
    }
  }
}
