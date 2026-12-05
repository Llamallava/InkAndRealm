// Marks on the overlay (brush rings, outlines, previews, handles) are drawn over a map of any color:
// sea, snow, forest, desert sand, and over the stroke a brush is previewing. A line of one color
// disappears over ground of its own color or brightness, so every mark gets a halo of the opposite
// brightness under it: one of the two always stands out.

const DARK_HALO = "rgb(14, 18, 24)";
const LIGHT_HALO = "rgb(255, 255, 255)";
const DARK_HALO_ALPHA = 0.75;
const LIGHT_HALO_ALPHA = 0.9;
const HALO_PX = 1.25; // the halo shows this far on each side of the line (CSS px)
const EDGE_PX = 0.75; // and the edge this far outside the halo
const EDGE_ALPHA = 0.55;
// Relative luminance where black and white text contrast equally with a color (WCAG).
const SPLIT = 0.179;

interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

const parsed = new Map<string, Rgba | null>();

function parse(color: string): Rgba | null {
  const cached = parsed.get(color);
  if (cached !== undefined) return cached;
  let result: Rgba | null = null;
  const s = color.trim().toLowerCase();
  const hex = /^#([0-9a-f]{3,8})$/.exec(s);
  if (hex) {
    const h = hex[1];
    if (h.length === 3 || h.length === 4) {
      const v = h.split("").map((c) => parseInt(c + c, 16));
      result = { r: v[0], g: v[1], b: v[2], a: h.length === 4 ? v[3] / 255 : 1 };
    } else if (h.length === 6 || h.length === 8) {
      const v = [0, 2, 4, 6].map((i) => parseInt(h.slice(i, i + 2), 16));
      result = { r: v[0], g: v[1], b: v[2], a: h.length === 8 ? v[3] / 255 : 1 };
    }
  } else {
    const fn = /^rgba?\(([^)]*)\)$/.exec(s);
    if (fn) {
      const parts = fn[1].split(/[\s,/]+/).filter((p) => p.length > 0);
      if (parts.length >= 3) {
        const channel = (p: string) => (p.endsWith("%") ? (parseFloat(p) * 255) / 100 : parseFloat(p));
        const alpha = parts.length >= 4 ? (parts[3].endsWith("%") ? parseFloat(parts[3]) / 100 : parseFloat(parts[3])) : 1;
        result = { r: channel(parts[0]), g: channel(parts[1]), b: channel(parts[2]), a: alpha };
        if ([result.r, result.g, result.b, result.a].some((v) => Number.isNaN(v))) result = null;
      }
    } else if (s === "white") result = { r: 255, g: 255, b: 255, a: 1 };
    else if (s === "black") result = { r: 0, g: 0, b: 0, a: 1 };
  }
  parsed.set(color, result);
  return result;
}

// Relative luminance (0 black .. 1 white); colors it cannot read count as mid gray.
export function luminance(color: string): number {
  const c = parse(color);
  if (!c) return 0.5;
  const lin = (v: number) => {
    const x = v / 255;
    return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(c.r) + 0.7152 * lin(c.g) + 0.0722 * lin(c.b);
}

export function alphaOf(color: string): number {
  return parse(color)?.a ?? 1;
}

// The halo for a mark of this color: dark under light marks, light under dark ones.
export function haloFor(color: string): { color: string; alpha: number } {
  return luminance(color) > SPLIT
    ? { color: DARK_HALO, alpha: DARK_HALO_ALPHA }
    : { color: LIGHT_HALO, alpha: LIGHT_HALO_ALPHA };
}

type Ctx = CanvasRenderingContext2D;

// Strokes the current path (or the one given) with a halo under it, and a thin edge of the other
// brightness outside the halo: a mid-tone line (land green) with a dark halo still shows on dark
// ground. The halo is solid under a dashed line, so the gaps show the halo rather than the ground.
// Widths and dashes are CSS px.
export function strokeWithHalo(ctx: Ctx, color: string, widthPx: number, zoom: number, dashPx?: number[] | null, path?: Path2D): void {
  const halo = haloFor(color);
  const edge = halo.color === DARK_HALO ? { color: LIGHT_HALO, alpha: EDGE_ALPHA } : { color: DARK_HALO, alpha: EDGE_ALPHA };
  const alpha = alphaOf(color);
  ctx.save();
  ctx.setLineDash([]);
  const base = ctx.globalAlpha;
  ctx.globalAlpha = base * edge.alpha * alpha;
  ctx.strokeStyle = edge.color;
  ctx.lineWidth = (widthPx + (HALO_PX + EDGE_PX) * 2) / zoom;
  if (path) ctx.stroke(path); else ctx.stroke();
  ctx.globalAlpha = base * halo.alpha * alpha;
  ctx.strokeStyle = halo.color;
  ctx.lineWidth = (widthPx + HALO_PX * 2) / zoom;
  if (path) ctx.stroke(path); else ctx.stroke();
  ctx.restore();
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = widthPx / zoom;
  if (dashPx && dashPx.length > 0) ctx.setLineDash(dashPx.map((d) => d / zoom));
  if (path) ctx.stroke(path); else ctx.stroke();
  ctx.restore();
}

// A round handle (a vertex, a midpoint): light fill and a dark edge, with a light rim outside the
// edge so it still reads on dark ground.
export function drawHandleDot(ctx: Ctx, x: number, y: number, radiusPx: number, fill: string, edge: string, zoom: number): void {
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, (radiusPx + 1) / zoom, 0, Math.PI * 2);
  ctx.globalAlpha *= LIGHT_HALO_ALPHA * 0.8;
  ctx.fillStyle = LIGHT_HALO;
  ctx.fill();
  ctx.restore();
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, radiusPx / zoom, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.strokeStyle = edge;
  ctx.lineWidth = 1.25 / zoom;
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

// The brush outline. Its color says what the stroke does (add, erase, a biome); a dark edge and a
// white band keep it visible on every ground, and over the stroke's own preview, which has the
// same color as the ring. The cross marks the exact point under the pointer at any brush size.
export function drawBrushCursor(ctx: Ctx, x: number, y: number, radius: number, color: string, zoom: number): void {
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.globalAlpha = DARK_HALO_ALPHA;
  ctx.strokeStyle = DARK_HALO;
  ctx.lineWidth = 5 / zoom;
  ctx.stroke();
  ctx.globalAlpha = 1;
  ctx.strokeStyle = LIGHT_HALO;
  ctx.lineWidth = 3 / zoom;
  ctx.stroke();
  ctx.strokeStyle = color;
  ctx.setLineDash([7 / zoom, 5 / zoom]);
  ctx.stroke();
  ctx.restore();
  drawCross(ctx, x, y, zoom);
}

// A small cross at a point: white with a dark edge.
export function drawCross(ctx: Ctx, x: number, y: number, zoom: number, armPx = 5): void {
  const a = armPx / zoom;
  ctx.save();
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(x - a, y);
  ctx.lineTo(x + a, y);
  ctx.moveTo(x, y - a);
  ctx.lineTo(x, y + a);
  ctx.globalAlpha = DARK_HALO_ALPHA;
  ctx.strokeStyle = DARK_HALO;
  ctx.lineWidth = 3.5 / zoom;
  ctx.stroke();
  ctx.globalAlpha = 1;
  ctx.strokeStyle = LIGHT_HALO;
  ctx.lineWidth = 1.5 / zoom;
  ctx.stroke();
  ctx.restore();
}
