// Runtime side of the asset registry (see ASSET_GUIDE.md and tools/assets): loads
// wwwroot/assets/registry.json once and resolves (type, style, variant, version) to an entry.
// Works on the main thread and in workers (no DOM). Images are loaded by AssetImages (main thread)
// and handed to workers as ImageBitmaps (see workers/images.ts). Approved asset files never change.

export interface AssetImage {
  width: number;
  height: number;
  unitsPerMeter: number;
  anchor: [number, number];
  crop?: [number, number, number, number] | null;
  pixelArt?: boolean;
}

export interface AssetEntry {
  id: string;
  displayName?: string;
  image?: AssetImage;
  lods?: { url: string; minScreenPx: number }[];
  shadowUrl?: string | null;
  size?: { width: number; depth: number; height: number };
  generator?: { id: string; version: number } | null;
  texture?: { url: string; tileMeters: number };
  version: number;
}

export interface AssetType {
  kind?: string;
  displayName?: string;
  fixedSize?: boolean;
  tools?: string[];
  styleOrder: string[];
  styles: Record<string, { displayName?: string; variants: Record<string, { latest: number; versions: Record<string, AssetEntry> }> }>;
}

export interface Resolved {
  type: AssetType;
  entry: AssetEntry;
}

export interface RegistryJson {
  types: Record<string, AssetType>;
}

export function normalizeId(value: string | null | undefined): string {
  return String(value ?? "")
    .trim()
    .toLowerCase()
    .split(/[\s_-]+/)
    .filter(Boolean)
    .join("-");
}

export class AssetRegistry {
  private json: RegistryJson | null = null;
  private loading: Promise<void> | null = null;
  private readonly resolveCache = new Map<string, Resolved | null>();

  constructor(private readonly baseUri: string) {}

  get isLoaded(): boolean {
    return this.json !== null;
  }

  get raw(): RegistryJson | null {
    return this.json;
  }

  url(path: string): string {
    return new URL(path, this.baseUri).toString();
  }

  load(): Promise<void> {
    if (!this.loading) {
      this.loading = fetch(this.url("assets/registry.json"), { cache: "no-cache" })
        .then((response) => (response.ok ? response.json() : null))
        .then((json) => {
          this.json = json as RegistryJson | null;
          this.resolveCache.clear();
        })
        .catch((err) => console.warn("Asset registry could not be loaded; placeholders will be drawn.", err));
    }
    return this.loading;
  }

  // For workers: use a registry the main thread already loaded.
  set(json: RegistryJson | null): void {
    this.json = json;
    this.loading = Promise.resolve();
    this.resolveCache.clear();
  }

  getType(typeId: string): AssetType | null {
    return this.json?.types?.[typeId] ?? null;
  }

  // Exact version when it exists, else the style's latest; unknown styles fall back to the first style.
  resolve(typeId: string, styleId?: string | null, variantId?: string | null, version?: number): Resolved | null {
    const cacheKey = `${typeId}|${styleId}|${variantId}|${version}`;
    const cached = this.resolveCache.get(cacheKey);
    if (cached !== undefined) return cached;
    const result = this.resolveUncached(typeId, styleId, variantId, version);
    if (this.json) this.resolveCache.set(cacheKey, result);
    return result;
  }

  private resolveUncached(typeId: string, styleId?: string | null, variantId?: string | null, version?: number): Resolved | null {
    const type = this.getType(typeId);
    if (!type || !Array.isArray(type.styleOrder) || type.styleOrder.length === 0) return null;
    const style = type.styles[normalizeId(styleId)] ?? type.styles[type.styleOrder[0]];
    const variants = style?.variants ?? {};
    const variant = variants[normalizeId(variantId || "default")] ?? variants["default"] ?? Object.values(variants)[0];
    if (!variant) return null;
    const exact = Number.isInteger(version) && (version as number) > 0 ? variant.versions[String(version)] : undefined;
    const entry = exact ?? variant.versions[String(variant.latest)];
    return entry ? { type, entry } : null;
  }
}

// Where a placed object is drawn relative to its ground point, in meters (before rotation).
export interface LocalRect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export function bodyRect(resolved: Resolved, size: number): LocalRect | null {
  const im = resolved.entry.image;
  if (!im) return null;
  const scale = resolved.type.fixedSize ? 1 : size;
  const s = scale / im.unitsPerMeter;
  const x0 = -im.anchor[0] * s;
  const y0 = -im.anchor[1] * s;
  return { x0, y0, x1: x0 + im.width * s, y1: y0 + im.height * s };
}

// Bounds of a local rect rotated by degrees and optionally mirrored, around the origin.
export function rotatedBounds(rect: LocalRect, rotationDeg: number, mirrorX: boolean): LocalRect {
  let { x0, x1 } = rect;
  if (mirrorX) [x0, x1] = [-x1, -x0];
  if (!rotationDeg) return { x0, y0: rect.y0, x1, y1: rect.y1 };
  const a = (rotationDeg * Math.PI) / 180;
  const c = Math.cos(a), s = Math.sin(a);
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [x, y] of [[x0, rect.y0], [x1, rect.y0], [x0, rect.y1], [x1, rect.y1]]) {
    const rx = x * c - y * s, ry = x * s + y * c;
    if (rx < minX) minX = rx;
    if (rx > maxX) maxX = rx;
    if (ry < minY) minY = ry;
    if (ry > maxY) maxY = ry;
  }
  return { x0: minX, y0: minY, x1: maxX, y1: maxY };
}

// The LOD an object uses at k device px per meter (the same measure as the review sheet).
export function lodIndexFor(resolved: Resolved, size: number, cssPxPerMeter: number): number {
  const entry = resolved.entry;
  if (!entry.lods || entry.lods.length === 0 || !entry.size) return 0;
  const scale = resolved.type.fixedSize ? 1 : size;
  const objectPx = Math.max(entry.size.width, entry.size.height) * scale * cssPxPerMeter;
  const index = entry.lods.findIndex((level) => objectPx >= level.minScreenPx);
  return index < 0 ? entry.lods.length - 1 : index;
}
