// Procedural asset generators (see ASSET_GUIDE.md, "Reproducibility").
//
// Every placed object stores a seed and the asset version that draws it; the asset version names
// a generator id + version. A registered version is NEVER edited or removed: register version + 1
// instead. Generators may only take randomness from the rng they are given, so the same seed always
// produces the same shapes. draw() runs in the object's local space (origin at the anchor,
// 1 unit = 1 meter) once for pass "shadow" and once for "body".

export interface Rng {
  seed: number;
  next(): number;
  range(min: number, max: number): number;
  int(min: number, maxInclusive: number): number;
  pick<T>(items: T[]): T;
  fork(label: string): Rng;
}

export interface GeneratorContext {
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
  rng: Rng;
  pass: "shadow" | "body";
  feature: unknown;
  entry: unknown;
  lod: number;
}

export interface Generator {
  draw(context: GeneratorContext): void;
}

const generators = new Map<string, Generator>();
const warned = new Set<string>();

// mulberry32: tiny, fast, identical in every browser.
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// FNV-1a, to derive independent sub-seeds from (seed, label).
function hashString(seed: number, label: string): number {
  let h = (0x811c9dc5 ^ (seed >>> 0)) >>> 0;
  for (let i = 0; i < label.length; i++) {
    h ^= label.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

export function createRng(seed: number): Rng {
  const base = Number.isFinite(seed) ? seed >>> 0 : 0;
  const next = mulberry32(base);
  return {
    seed: base,
    next,
    range: (min, max) => min + (max - min) * next(),
    int: (min, maxInclusive) => min + Math.floor(next() * (maxInclusive - min + 1)),
    pick: (items) => items[Math.floor(next() * items.length)],
    fork: (label) => createRng(hashString(base, label)),
  };
}

const key = (id: string, version: number) => `${id}@${version}`;

export function registerGenerator(id: string, version: number, generator: Generator): void {
  const k = key(id, version);
  if (generators.has(k)) {
    throw new Error(`Generator ${k} is already registered. Register a new version instead of replacing one.`);
  }
  generators.set(k, Object.freeze({ ...generator }));
}

export function getGenerator(id: string, version: number): Generator | null {
  const generator = generators.get(key(id, version)) ?? null;
  if (!generator && !warned.has(key(id, version))) {
    warned.add(key(id, version));
    console.warn(`Generator ${key(id, version)} is not registered; drawing the asset without it.`);
  }
  return generator;
}
