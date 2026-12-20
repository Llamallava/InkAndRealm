// Overlay drawing for walls and fences, shared by the structure tool, the select tool and the
// editor's selection outlines.

import { Shape, centreLine } from "../shared/structures";
import { strokeWithHalo } from "./contrast";
import type { Scene } from "./scene";

const LABEL_INK = "#2b3a4a";

// A structure's centre line as the plan sees it (on the ground), stroked with a halo.
export function strokeStructurePlan(ctx: CanvasRenderingContext2D, scene: Scene, shape: Shape, color: string, zoom: number, dash: number[] | null, widthPx = 1.5): void {
  const line = centreLine(shape, 0.1, 6);
  if (line.length < 4) return;
  ctx.beginPath();
  for (let i = 0; i < line.length; i += 2) {
    const y = line[i + 1] - scene.heightAt(line[i], line[i + 1]);
    if (i === 0) ctx.moveTo(line[i], y); else ctx.lineTo(line[i], y);
  }
  if (shape.closed) ctx.closePath();
  strokeWithHalo(ctx, color, widthPx, zoom, dash);
}

export function formatMeters(m: number): string {
  if (m >= 1000) return `${(m / 1000).toFixed(2)} km`;
  if (m >= 100) return `${Math.round(m)} m`;
  return `${m.toFixed(1)} m`;
}

export function formatArea(m2: number): string {
  if (m2 >= 10000) return `${(m2 / 10000).toFixed(m2 >= 1e6 ? 0 : 2)} ha`;
  return `${Math.round(m2).toLocaleString()} m²`;
}

// A text label (screen px) at a drawn point, dyPx below it.
export function drawLabel(ctx: CanvasRenderingContext2D, x: number, y: number, text: string, zoom: number, dyPx = 0): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(1 / zoom, 1 / zoom);
  ctx.font = "600 11px system-ui, -apple-system, Segoe UI, sans-serif";
  const w = ctx.measureText(text).width;
  ctx.fillStyle = "rgba(255, 255, 255, 0.9)";
  ctx.strokeStyle = "rgba(43, 58, 74, 0.45)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.rect(-w / 2 - 5, dyPx - 9, w + 10, 18);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = LABEL_INK;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, 0, dyPx + 0.5);
  ctx.restore();
}
