// Placed things (objects and characters) as the renderer and hit testing see them: what to draw,
// where it stands, and the rect it covers relative to its ground point.

import { AssetRegistry, LocalRect, Resolved, bodyRect, rotatedBounds } from "./assets";
import { createRng, getGenerator } from "./generators";
import type { Character, PlacedObject } from "./types";

export const SHADOW_ALPHA = 0.35; // tools/assets/lib/review.mjs uses the same value
export const CHARACTER_TYPE = "character";

export interface Placeable {
  id: string;
  isCharacter: boolean;
  layerId: string;
  assetType: string;
  style: string;
  variant: string;
  assetVersion: number;
  x: number;
  y: number;
  size: number;
  rotation: number;
  mirrorX: boolean;
  seed: number;
}

export const fromObject = (o: PlacedObject): Placeable => ({
  id: o.id, isCharacter: false, layerId: o.layerId, assetType: o.assetType, style: o.style, variant: o.variant,
  assetVersion: o.assetVersion, x: o.x, y: o.y, size: o.size, rotation: o.rotation, mirrorX: o.mirrorX, seed: o.seed,
});

export const fromCharacter = (c: Character): Placeable => ({
  id: c.id, isCharacter: true, layerId: c.layerId, assetType: CHARACTER_TYPE, style: c.style, variant: "default",
  assetVersion: c.assetVersion, x: c.x, y: c.y, size: c.size, rotation: 0, mirrorX: false, seed: c.seed,
});

export const resolvePlaceable = (registry: AssetRegistry, p: Placeable): Resolved | null =>
  registry.resolve(p.assetType, p.style, p.variant, p.assetVersion);

// Placeholder footprint while the registry is missing: about a 2 m wide, 3 m tall marker.
const PLACEHOLDER: LocalRect = { x0: -1, y0: -3, x1: 1, y1: 0.3 };

// The rect a placeable covers around its drawn ground point (shadow and body), in meters.
export function localRectOf(registry: AssetRegistry, p: Placeable): LocalRect {
  const resolved = resolvePlaceable(registry, p);
  const body = resolved ? bodyRect(resolved, p.size) : null;
  if (!body) return PLACEHOLDER;
  return rotatedBounds(body, p.rotation, p.mirrorX);
}

// Hit test against the drawn image's rect (not the shadow): the body rect without rotation is a
// good enough target for clicking.
export function hitRectOf(registry: AssetRegistry, p: Placeable): LocalRect {
  const resolved = resolvePlaceable(registry, p);
  const body = resolved ? bodyRect(resolved, p.size) : null;
  if (!body) return PLACEHOLDER;
  const r = rotatedBounds(body, p.rotation, p.mirrorX);
  // Trim transparent margins a little: most images have some air around them.
  const w = r.x1 - r.x0, h = r.y1 - r.y0;
  return { x0: r.x0 + w * 0.12, y0: r.y0 + h * 0.05, x1: r.x1 - w * 0.12, y1: r.y1 - h * 0.02 };
}

// Draws one pass of a placeable at the context's current transform (world meters; origin anywhere).
// Returns false if it couldn't draw the body (image not loaded), so a placeholder can be drawn.
export function drawPlaceable(
  ctx: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D,
  resolved: Resolved | null,
  p: Placeable,
  drawnY: number,
  pass: "shadow" | "body",
  lodIndex: number,
  image: (url: string) => CanvasImageSource | null,
  alpha = 1,
  // An image only if it is already loaded (never starts a load). When given, a finer LOD than the wanted
  // one is used as a stand-in only if it is already there, so a large close-up LOD is never fetched just
  // because the object was seen from far away.
  peek?: (url: string) => CanvasImageSource | null,
): boolean {
  const entry = resolved?.entry;
  if (!resolved || !entry || !entry.image || !entry.lods || entry.lods.length === 0) return pass === "shadow";
  const lods = entry.lods;
  let url: string | null | undefined;
  let img: CanvasImageSource | null = null;
  if (pass === "shadow") {
    url = entry.shadowUrl;
    if (!url) return true;
    img = image(url);
  } else {
    // The wanted LOD, else any loaded one (a coarser or finer image beats a blank).
    const wanted = Math.min(Math.max(0, lodIndex), lods.length - 1);
    url = lods[wanted].url;
    img = image(url);
    for (let i = 1; !img && i < lods.length; i++) {
      const a = wanted + i, b = wanted - i;
      if (a < lods.length) img = image(lods[a].url);
      if (!img && b >= 0) img = (peek ?? image)(lods[b].url);
    }
  }
  const generator = entry.generator ? getGenerator(entry.generator.id, entry.generator.version) : null;
  if (!img && !generator) return false;
  const im = entry.image;
  const scale = resolved.type.fixedSize ? 1 : p.size;
  const s = scale / im.unitsPerMeter;
  ctx.save();
  ctx.translate(p.x, drawnY);
  if (p.rotation) ctx.rotate((p.rotation * Math.PI) / 180);
  if (p.mirrorX) ctx.scale(-1, 1);
  ctx.globalAlpha = (pass === "shadow" ? SHADOW_ALPHA : 1) * alpha;
  ctx.imageSmoothingEnabled = !im.pixelArt;
  if (img) {
    const dx = -im.anchor[0] * s;
    const dy = -im.anchor[1] * s;
    const dw = im.width * s;
    const dh = im.height * s;
    if (Array.isArray(im.crop) && pass !== "shadow") {
      ctx.drawImage(img, im.crop[0], im.crop[1], im.crop[2], im.crop[3], dx, dy, dw, dh);
    } else {
      ctx.drawImage(img, dx, dy, dw, dh);
    }
  }
  if (generator) {
    // Procedural detail: local space in meters, randomness only from the object's saved seed.
    ctx.scale(scale, scale);
    generator.draw({ ctx, rng: createRng(p.seed), pass, feature: p, entry, lod: lodIndex });
  }
  ctx.restore();
  return true;
}

export function drawPlaceholder(ctx: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D, x: number, y: number, pxPerMeter: number): void {
  ctx.save();
  ctx.fillStyle = "rgba(43, 58, 74, 0.25)";
  ctx.strokeStyle = "rgba(43, 58, 74, 0.6)";
  ctx.lineWidth = 1 / pxPerMeter;
  ctx.beginPath();
  ctx.ellipse(x, y - 1.2, 0.9, 1.2, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

// The soft gold halo the viewer draws around characters, so they can be found at any zoom.
export function drawCharacterHalo(ctx: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D, x: number, y: number, cssPxPerMeter: number): void {
  const radius = Math.max(1.6, 15 / cssPxPerMeter);
  const cy = y - 0.9;
  ctx.save();
  const glow = ctx.createRadialGradient(x, cy, 0, x, cy, radius);
  glow.addColorStop(0, "rgba(246, 230, 191, 0.6)");
  glow.addColorStop(0.6, "rgba(216, 173, 92, 0.25)");
  glow.addColorStop(1, "rgba(216, 173, 92, 0)");
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(x, cy, radius, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "rgba(216, 173, 92, 0.9)";
  ctx.lineWidth = 1.5 / cssPxPerMeter;
  ctx.beginPath();
  ctx.arc(x, cy, radius * 0.78, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}
