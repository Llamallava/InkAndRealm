// Main-thread image loading for assets. Images decode through <img> (SVGs can't be decoded in
// workers) and are kept as ImageBitmaps, which draw without a decode and can be sent to workers.

interface ImageRecord {
  bitmap: ImageBitmap | null;
  ready: boolean;
  failed: boolean;
  promise: Promise<ImageBitmap | null>;
}

export class AssetImages {
  private readonly records = new Map<string, ImageRecord>();
  private readonly listeners = new Set<(url: string) => void>();

  constructor(private readonly baseUri: string) {}

  onLoad(listener: (url: string) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private track(url: string): ImageRecord {
    let record = this.records.get(url);
    if (record) return record;
    const created: ImageRecord = { bitmap: null, ready: false, failed: false, promise: Promise.resolve(null) };
    created.promise = new Promise<ImageBitmap | null>((resolve) => {
      const image = new Image();
      image.decoding = "async";
      image.onload = () => {
        createImageBitmap(image)
          .then((bitmap) => { created.bitmap = bitmap; })
          .catch(() => { created.failed = true; })
          .finally(() => {
            created.ready = true;
            resolve(created.bitmap);
            this.listeners.forEach((fn) => {
              try { fn(url); } catch (err) { console.error(err); }
            });
          });
      };
      image.onerror = () => {
        created.failed = true;
        created.ready = true;
        console.warn(`Asset image failed to load: ${url}`);
        resolve(null);
      };
      image.src = new URL(url, this.baseUri).toString();
    });
    this.records.set(url, created);
    return created;
  }

  // The bitmap, or null while it loads (callers draw a placeholder meanwhile).
  get(url: string | null | undefined): ImageBitmap | null {
    if (!url) return null;
    const record = this.track(url);
    return record.ready ? record.bitmap : null;
  }

  // The bitmap if it is already loaded; never starts a load.
  peek(url: string): ImageBitmap | null {
    const record = this.records.get(url);
    return record && record.ready ? record.bitmap : null;
  }

  load(url: string): Promise<ImageBitmap | null> {
    return this.track(url).promise;
  }

  async whenIdle(): Promise<void> {
    let pending: Promise<unknown>[];
    do {
      pending = Array.from(this.records.values()).filter((r) => !r.ready).map((r) => r.promise);
      await Promise.all(pending);
    } while (pending.length > 0);
  }
}
