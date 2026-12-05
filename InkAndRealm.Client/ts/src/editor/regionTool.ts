// Land, water and biome painting (refactor-plan.md, section F2). The stroke is previewed on the
// overlay while the pointer moves; on release geometry.worker computes the changed chunks, and
// C# applies them as one undoable change. Input never waits on a boolean operation.

import type { RegionOp } from "../shared/regions";
import type { GeometryJob } from "../workers/geometryProtocol";
import { PointerInfo, PolygonTool, Tool, ToolHost } from "./tools";

export type RegionShape = "brush" | "lasso" | "fill";
export type RegionKind = "land" | "water" | "biome";

export interface RegionToolOptions {
  shape: RegionShape;
  op: RegionKind;
  biomeId?: string | null; // the biome region a biome stroke paints into
  onWater?: boolean; // the biome is a water style (painted only on water)
  radiusPx: number;
  color?: string; // preview of adding (land, or the biome's color)
  eraseColor?: string; // preview of the inverted stroke (Shift or right button)
}

const PREVIEW_ALPHA = 0.45;

export class RegionTool implements Tool {
  readonly name = "region";
  private cursor: { x: number; y: number } | null = null;
  private stroke: { points: number[]; drawn: number[]; invert: boolean; last: { sx: number; sy: number } } | null = null;
  // Strokes sent off, drawn until C#'s change arrives (or nothing changed).
  private pending: { drawn: number[]; radius: number; invert: boolean; polygon: boolean }[] = [];
  private readonly polygon: PolygonTool | null;
  private shift = false;

  constructor(private readonly host: ToolHost, private readonly options: RegionToolOptions) {
    this.polygon = options.shape === "lasso"
      ? new PolygonTool(host, { mode: "both", flat: false, color: options.color ?? "#2f5d89", minPoints: 3 }, (points) => this.submitPolygon(points))
      : null;
  }

  private get radius(): number {
    return this.options.radiusPx / this.host.camera.zoom;
  }

  // Pieces smaller than about two screen pixels are dropped (a quarter of the brush for brushes).
  private minSize(radius?: number): number {
    const px = 2 / this.host.camera.zoom;
    return radius ? Math.max(px, radius / 4) : px;
  }

  private opFor(invert: boolean): RegionOp | null {
    switch (this.options.op) {
      case "land": return { kind: invert ? "water" : "land" };
      case "water": return { kind: invert ? "land" : "water" };
      case "biome":
        if (!this.options.biomeId) return null;
        return invert
          ? { kind: "biomeErase", biomeId: this.options.biomeId }
          : { kind: "biome", biomeId: this.options.biomeId, onWater: !!this.options.onWater };
    }
  }

  private async submit(job: GeometryJob, preview: { drawn: number[]; radius: number; invert: boolean; polygon: boolean } | null): Promise<void> {
    if (preview) this.pending.push(preview);
    this.host.invalidateOverlay();
    try {
      const result = await this.host.geometry.run(job);
      if (result.message) await this.host.emit({ type: "notice", message: result.message });
      if (result.edits.length > 0) {
        await this.host.emit({
          type: "region",
          op: job.op.kind,
          biomeId: "biomeId" in job.op ? job.op.biomeId : null,
          shape: job.kind,
          edits: result.edits,
        });
        await this.host.afterTiles();
      }
    } finally {
      if (preview) this.pending = this.pending.filter((p) => p !== preview);
      this.host.invalidateOverlay();
    }
  }

  private submitPolygon(points: number[]): void {
    const op = this.opFor(this.shift);
    if (!op) return;
    const drawn: number[] = [];
    for (let i = 0; i < points.length; i += 2) drawn.push(points[i], points[i + 1] - this.host.scene.heightAt(points[i], points[i + 1]));
    void this.submit({ kind: "polygon", points, op, minSize: this.minSize() }, { drawn, radius: 0, invert: this.shift, polygon: true });
  }

  // Land and water edits wait for the Coastline row to be unlocked.
  private refuseLocked(): boolean {
    if (this.options.op === "biome" || !this.host.scene.settings?.coastLocked) return false;
    void this.host.emit({ type: "notice", message: "The coastline is locked. Unlock it in the layer panel to change land and water." });
    return true;
  }

  down(p: PointerInfo): boolean {
    this.shift = p.shift;
    if ((p.button === 0 || p.button === 2) && this.refuseLocked()) return true;
    if (this.polygon) return this.polygon.down(p);
    if (p.button !== 0 && p.button !== 2) return false;
    const invert = p.button === 2 || p.shift;
    const g = p.ground();
    if (this.options.shape === "fill") {
      const op = this.opFor(invert);
      if (op) void this.submit({ kind: "fill", x: g.x, y: g.y, op, minSize: this.minSize() }, null);
      return true;
    }
    this.stroke = { points: [g.x, g.y], drawn: [g.x, g.y - g.z], invert, last: { sx: p.sx, sy: p.sy } };
    this.host.invalidateOverlay();
    return true;
  }

  move(p: PointerInfo): void {
    this.shift = p.shift;
    if (this.polygon) { this.polygon.move(p); return; }
    this.cursor = { x: p.wx, y: p.wy };
    const stroke = this.stroke;
    if (stroke) {
      const spacing = Math.max(2, this.options.radiusPx / 5);
      const camera = this.host.camera;
      for (const c of p.coalesced.length > 0 ? p.coalesced : [{ wx: p.wx, wy: p.wy }]) {
        const s = camera.toScreen(c.wx, c.wy);
        if (Math.hypot(s.x - stroke.last.sx, s.y - stroke.last.sy) < spacing) continue;
        stroke.last = { sx: s.x, sy: s.y };
        const g = this.host.pick(c.wx, c.wy);
        stroke.points.push(g.x, g.y);
        stroke.drawn.push(g.x, g.y - g.z);
      }
    }
    this.host.invalidateOverlay();
  }

  up(p: PointerInfo): void {
    this.shift = p.shift;
    if (this.polygon) { this.polygon.up(p); return; }
    const stroke = this.stroke;
    this.stroke = null;
    if (!stroke) return;
    const op = this.opFor(stroke.invert);
    if (!op) { this.host.invalidateOverlay(); return; }
    const radius = this.radius;
    void this.submit({ kind: "stroke", points: stroke.points, radius, op, minSize: this.minSize(radius) },
      { drawn: stroke.drawn, radius, invert: stroke.invert, polygon: false });
  }

  hover(p: PointerInfo | null): void {
    if (this.polygon) { this.polygon.hover(p); return; }
    this.cursor = p ? { x: p.wx, y: p.wy } : null;
    this.host.setCursor(this.options.shape === "fill" ? "cell" : "none");
    this.host.invalidateOverlay();
  }

  key(e: KeyboardEvent): boolean {
    return this.polygon?.key(e) ?? false;
  }

  draw(ctx: CanvasRenderingContext2D): void {
    const zoom = this.host.camera.zoom;
    const add = this.options.color ?? "#3d6b3a";
    const remove = this.options.eraseColor ?? "#2f5d89";
    for (const p of this.pending) this.drawPreview(ctx, p.drawn, p.radius, p.invert ? remove : add, p.polygon);
    if (this.stroke) this.drawPreview(ctx, this.stroke.drawn, this.radius, this.stroke.invert ? remove : add, false);
    this.polygon?.draw(ctx);
    if (this.cursor && this.options.shape === "brush") {
      ctx.save();
      ctx.strokeStyle = (this.stroke?.invert ?? this.shift) ? remove : add;
      ctx.lineWidth = 1.5 / zoom;
      ctx.setLineDash([6 / zoom, 4 / zoom]);
      ctx.beginPath();
      ctx.arc(this.cursor.x, this.cursor.y, this.radius, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
  }

  private drawPreview(ctx: CanvasRenderingContext2D, drawn: number[], radius: number, color: string, polygon: boolean): void {
    if (drawn.length < 2) return;
    ctx.save();
    ctx.globalAlpha = PREVIEW_ALPHA;
    ctx.beginPath();
    ctx.moveTo(drawn[0], drawn[1]);
    for (let i = 2; i < drawn.length; i += 2) ctx.lineTo(drawn[i], drawn[i + 1]);
    if (polygon) {
      ctx.closePath();
      ctx.fillStyle = color;
      ctx.fill("nonzero");
    } else {
      if (drawn.length === 2) ctx.lineTo(drawn[0] + 0.001, drawn[1]);
      ctx.strokeStyle = color;
      ctx.lineWidth = radius * 2;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.stroke();
    }
    ctx.restore();
  }

  cancel(): void {
    this.stroke = null;
    this.polygon?.cancel();
    this.host.invalidateOverlay();
  }
}
