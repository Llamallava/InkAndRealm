// How a title (a map label) or a pin is drawn around its anchor point, shared by the live canvas, the
// image export, hit testing and selection outlines so they always agree. Everything here is in
// screen pixels: titles read the same at any zoom. basePx is the font size at title size 1 (16 on
// screen; exports scale it to the image).
//
// A title's text sits on its anchor. A pin's marker stands on it (the tip is the spot) with the
// name underneath. A title with notes for players gets a dotted underline, so players know they
// can click it.

import type { Title } from "../shared/types";

export interface TitleBox { x0: number; y0: number; x1: number; y1: number }

type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

const FONT = "'Segoe UI', system-ui, sans-serif";
const INK = "#2b3a4a";
const HALO = "rgba(255, 255, 255, 0.8)";
const PIN_FILL = "#b5452f";
const PIN_LINE = "#3a2418";
const PIN_EYE = "#f4ecd8";

export const titleFontPx = (title: Title, basePx = 16): number => Math.max(8, basePx * title.size);
export const titleFont = (px: number): string => `${px}px ${FONT}`;
const pinHeightPx = (title: Title, basePx: number): number => Math.max(14, 1.7 * basePx * title.size);
const hasNote = (title: Title): boolean => !!title.note && title.note.trim().length > 0;

// Clickable in the viewer: pins, and titles with something for players to read.
export const isReadable = (title: Title): boolean => !!title.pin || hasNote(title);

// The drawn area around the anchor, for a text this wide (measured at the same font size).
export function titleBox(title: Title, textWidth: number, basePx = 16): TitleBox {
  const font = titleFontPx(title, basePx);
  const half = textWidth / 2;
  if (!title.pin) return { x0: -half, y0: -font, x1: half, y1: 3 };
  const h = pinHeightPx(title, basePx);
  const w = Math.max(half, h * 0.38);
  return { x0: -w, y0: -h, x1: w, y1: title.name ? 3 + font + 2 : 2 };
}

// Draws the title at the origin of the context's current transform.
export function paintTitle(ctx: Ctx2D, title: Title, basePx = 16, alpha = 1): void {
  const font = titleFontPx(title, basePx);
  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.lineJoin = "round";
  ctx.textAlign = "center";
  ctx.font = titleFont(font);
  let textY = 0;
  if (title.pin) {
    paintPin(ctx, pinHeightPx(title, basePx));
    ctx.textBaseline = "top";
    textY = 3;
  } else {
    ctx.textBaseline = "bottom";
  }
  if (title.name) {
    ctx.strokeStyle = HALO;
    ctx.lineWidth = Math.max(2, font * 0.19);
    ctx.strokeText(title.name, 0, textY);
    ctx.fillStyle = INK;
    ctx.fillText(title.name, 0, textY);
    if (!title.pin && hasNote(title)) {
      const half = ctx.measureText(title.name).width / 2;
      ctx.beginPath();
      ctx.moveTo(-half, 2);
      ctx.lineTo(half, 2);
      ctx.setLineDash([1.5, 2.5]);
      ctx.lineWidth = Math.max(1, font / 14);
      ctx.strokeStyle = INK;
      ctx.stroke();
    }
  }
  ctx.restore();
}

// An ink-outlined teardrop with its tip on the origin.
function paintPin(ctx: Ctx2D, h: number): void {
  const r = h * 0.36;
  const cy = -h + r;
  const spread = Math.asin(0.7); // where the sides leave the circle
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(-r * Math.cos(spread), cy + r * Math.sin(spread));
  ctx.arc(0, cy, r, Math.PI - spread, spread);
  ctx.closePath();
  ctx.fillStyle = PIN_FILL;
  ctx.fill();
  ctx.lineWidth = Math.max(1.2, h / 16);
  ctx.strokeStyle = PIN_LINE;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(0, cy, r * 0.42, 0, Math.PI * 2);
  ctx.fillStyle = PIN_EYE;
  ctx.fill();
}
