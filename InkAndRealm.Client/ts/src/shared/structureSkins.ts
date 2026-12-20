// Surface assets on structures (ASSET_GUIDE.md, section 11a): a wall's material can show a registry
// texture (type "masonry" for stone, for example) in place of its drawn pattern. This resolves a
// material's SkinRef to the loaded tile image and the tile's average colour, which the painter uses
// when the wall is too small on screen for the texture to read (so zooming out never changes its
// colour). Works on the main thread and in workers: images come from whichever loader the caller has.

import type { AssetRegistry } from "./assets";
import type { SkinRef } from "./structureStyles";

export type SkinBitmap = ImageBitmap | HTMLImageElement | OffscreenCanvas | HTMLCanvasElement;

export interface SkinImage {
  image: SkinBitmap;
  tileMeters: number; // one tile's width on the wall, meters (the height follows the image's aspect)
  avg: [number, number, number];
}

// Null when the texture can't be resolved (not in the registry, e.g. a draft in a production build)
// or hasn't loaded yet; the material's drawn pattern is used meanwhile.
export type SkinSource = (ref: SkinRef) => SkinImage | null;

const averages = new WeakMap<object, [number, number, number]>();

// The tile's mean colour (opaque pixels only), computed once per image.
export function averageColor(image: SkinBitmap): [number, number, number] {
  const cached = averages.get(image);
  if (cached) return cached;
  let result: [number, number, number] = [160, 152, 136];
  const w = Math.max(1, Math.min(256, image.width)), h = Math.max(1, Math.min(256, Math.round((image.height * w) / Math.max(1, image.width))));
  try {
    const canvas = new OffscreenCanvas(w, h);
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (ctx) {
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(image as CanvasImageSource, 0, 0, w, h);
      const px = ctx.getImageData(0, 0, w, h).data;
      let r = 0, g = 0, b = 0, n = 0;
      for (let i = 0; i < px.length; i += 4) {
        const a = px[i + 3];
        if (a < 128) continue;
        r += px[i]; g += px[i + 1]; b += px[i + 2]; n++;
      }
      if (n > 0) result = [Math.round(r / n), Math.round(g / n), Math.round(b / n)];
    }
  } catch {
    // Keep the neutral stone colour.
  }
  averages.set(image, result);
  return result;
}

// A skin source over an asset registry and an image loader (WorkerImages.get or AssetImages.get).
export function registrySkins(registry: AssetRegistry, image: (url: string) => SkinBitmap | null): SkinSource {
  return (ref) => {
    if (!registry.getType(ref.type)?.styles?.[ref.style]) return null;
    const texture = registry.resolve(ref.type, ref.style, "default", ref.version)?.entry.texture;
    if (!texture) return null;
    const bitmap = image(texture.url);
    if (!bitmap || bitmap.width === 0) return null;
    return { image: bitmap, tileMeters: texture.tileMeters || 4, avg: averageColor(bitmap) };
  };
}
