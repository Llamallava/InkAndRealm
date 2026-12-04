// The view onto the map. World units are meters; zoom is CSS pixels per meter; (x, y) is the world
// point at the canvas's top-left corner. The 45-degree camera draws ground point (x, y, z) where
// flat ground (x, y - z) is.

export const MAX_ZOOM = 64; // InkAndRealm.Shared/MapScale.MaxZoomPixelsPerMeter

export class Camera {
  x = 0;
  y = 0;
  zoom = 1;
  width = 1; // CSS px
  height = 1;
  dpr = 1;
  minZoom = 1e-6;

  get k(): number {
    return this.zoom * this.dpr;
  }

  toWorld(sx: number, sy: number): { x: number; y: number } {
    return { x: this.x + sx / this.zoom, y: this.y + sy / this.zoom };
  }

  toScreen(wx: number, wy: number): { x: number; y: number } {
    return { x: (wx - this.x) * this.zoom, y: (wy - this.y) * this.zoom };
  }

  // The zoom at which the map fits with a margin, and the furthest zoom allowed.
  fitZoom(mapWidth: number, mapHeight: number): number {
    const margin = 0.92;
    return Math.min((this.width * margin) / mapWidth, (this.height * margin) / mapHeight);
  }

  fit(mapWidth: number, mapHeight: number): void {
    this.minZoom = Math.min(this.fitZoom(mapWidth, mapHeight) * 0.5, MAX_ZOOM);
    this.zoom = Math.max(this.minZoom, Math.min(MAX_ZOOM, this.fitZoom(mapWidth, mapHeight)));
    this.x = mapWidth / 2 - this.width / (2 * this.zoom);
    this.y = mapHeight / 2 - this.height / (2 * this.zoom);
  }

  // Zooms by factor keeping the world point under screen point (sx, sy) fixed.
  zoomAt(sx: number, sy: number, factor: number): void {
    const before = this.toWorld(sx, sy);
    this.zoom = Math.max(this.minZoom, Math.min(MAX_ZOOM, this.zoom * factor));
    this.x = before.x - sx / this.zoom;
    this.y = before.y - sy / this.zoom;
  }

  panBy(dxCss: number, dyCss: number): void {
    this.x -= dxCss / this.zoom;
    this.y -= dyCss / this.zoom;
  }

  // Keeps at least part of the map in view.
  clamp(mapWidth: number, mapHeight: number): void {
    const viewW = this.width / this.zoom, viewH = this.height / this.zoom;
    const slackX = viewW * 0.5, slackY = viewH * 0.5;
    this.x = Math.min(Math.max(this.x, -slackX - Math.max(0, viewW - mapWidth)), mapWidth - viewW + slackX + Math.max(0, viewW - mapWidth));
    this.y = Math.min(Math.max(this.y, -slackY - Math.max(0, viewH - mapHeight)), mapHeight - viewH + slackY + Math.max(0, viewH - mapHeight));
  }

  centerOn(wx: number, wy: number, zoom?: number): void {
    if (zoom !== undefined) this.zoom = Math.max(this.minZoom, Math.min(MAX_ZOOM, zoom));
    this.x = wx - this.width / (2 * this.zoom);
    this.y = wy - this.height / (2 * this.zoom);
  }
}
