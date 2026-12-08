// Images in a worker: asked for from the main thread by URL, received as ImageBitmaps. A tile that
// was drawn while an image was missing is remembered, so it can be redrawn when the image arrives.

export class WorkerImages {
  private readonly bitmaps = new Map<string, ImageBitmap | null>();
  private readonly requested = new Set<string>();
  private readonly waiting = new Map<string, Set<string>>();
  private readonly pixels = new Map<string, { width: number; height: number; pixels: Uint8ClampedArray } | null>();
  currentTile: string | null = null;

  constructor(private readonly request: (url: string) => void) {}

  get(url: string | null | undefined): ImageBitmap | null {
    if (!url) return null;
    const bitmap = this.bitmaps.get(url);
    if (bitmap !== undefined) return bitmap;
    if (!this.requested.has(url)) {
      this.requested.add(url);
      this.request(url);
    }
    if (this.currentTile) {
      let set = this.waiting.get(url);
      if (!set) { set = new Set(); this.waiting.set(url, set); }
      set.add(this.currentTile);
    }
    return null;
  }

  has(url: string): boolean {
    return this.bitmaps.get(url) != null;
  }

  // The bitmap if it has already arrived; never asks for it.
  peek(url: string): ImageBitmap | null {
    return this.bitmaps.get(url) ?? null;
  }

  // The image's pixels (for per-pixel sampling, such as wall textures).
  pixelsOf(url: string): { width: number; height: number; pixels: Uint8ClampedArray } | null {
    const cached = this.pixels.get(url);
    if (cached !== undefined) return cached;
    const bitmap = this.get(url);
    if (!bitmap) return null;
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(bitmap, 0, 0);
    const data = { width: bitmap.width, height: bitmap.height, pixels: ctx.getImageData(0, 0, bitmap.width, bitmap.height).data };
    this.pixels.set(url, data);
    return data;
  }

  // Stores an arrived image; returns the tiles that were drawn without it.
  receive(url: string, bitmap: ImageBitmap | null): string[] {
    this.bitmaps.set(url, bitmap);
    this.pixels.delete(url);
    const tiles = this.waiting.get(url);
    this.waiting.delete(url);
    return tiles ? Array.from(tiles) : [];
  }

  forgetTile(key: string): void {
    // Cheap enough: waiting sets are small and short-lived.
    for (const set of this.waiting.values()) set.delete(key);
  }
}
