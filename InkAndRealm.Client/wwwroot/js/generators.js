// Procedural asset generators (see ASSET_GUIDE.md, "Reproducibility").
//
// Some assets add detail at draw time (e.g. how a ridge blends into the land). To make sure a map
// always looks exactly the way the user left it:
//   • Every placed object stores a seed (assigned once at placement, saved with the map) and the
//     asset version that draws it. The asset version names a generator id + version in asset.json.
//   • Generators are registered here as (id, version). A registered version is NEVER edited or
//     removed: to change the behaviour, register version + 1 and point a new asset version at it.
//   • Generators may only get randomness from the rng they are given — never Math.random(),
//     Date, the zoom level or the screen size — so the same seed always produces the same shapes.
//   • Use rng.fork("purpose") for each independent decision so adding a new random choice to a
//     NEW generator version can't shift the numbers an older one consumed.
//
// Generator contract:
//   register("ridge-blend", 1, {
//       draw({ ctx, rng, pass, feature, entry, lod }) { ... }
//   });
// draw() is called once for pass "shadow" and once for pass "body", after the object's image for
// that pass, in the object's local space: origin at the anchor, 1 unit = 1 meter (already scaled
// by the object's size, rotation and mirroring). `lod` (0 = most detailed) may only change how much
// detail is drawn, never the random structure.
window.inkAndRealmGenerators = (() => {
    const generators = new Map();   // "id@version" -> generator
    const warned = new Set();

    // mulberry32: tiny, fast, identical in every browser (32-bit integer math only).
    const mulberry32 = (seed) => {
        let a = seed >>> 0;
        return () => {
            a = (a + 0x6D2B79F5) >>> 0;
            let t = a;
            t = Math.imul(t ^ (t >>> 15), t | 1);
            t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
            return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        };
    };

    // FNV-1a, to derive independent sub-seeds from (seed, label).
    const hashString = (seed, label) => {
        let h = (0x811C9DC5 ^ (seed >>> 0)) >>> 0;
        const text = String(label);
        for (let i = 0; i < text.length; i += 1) {
            h ^= text.charCodeAt(i);
            h = Math.imul(h, 0x01000193) >>> 0;
        }
        return h >>> 0;
    };

    // A seeded random source with helpers. Same seed -> same sequence, forever.
    const createRng = (seed) => {
        const base = Number.isFinite(seed) ? (seed >>> 0) : 0;
        const next = mulberry32(base);
        return {
            seed: base,
            next,                                                   // [0, 1)
            range: (min, max) => min + (max - min) * next(),
            int: (min, maxInclusive) => min + Math.floor(next() * (maxInclusive - min + 1)),
            pick: (items) => items[Math.floor(next() * items.length)],
            fork: (label) => createRng(hashString(base, label))
        };
    };

    const key = (id, version) => `${id}@${version}`;

    return {
        createRng,
        register: (id, version, generator) => {
            const k = key(id, version);
            if (generators.has(k)) {
                throw new Error(`Generator ${k} is already registered. Register a new version instead of replacing one.`);
            }
            if (!generator || typeof generator.draw !== "function") {
                throw new Error(`Generator ${k} needs a draw() function.`);
            }
            generators.set(k, Object.freeze({ ...generator }));
        },
        get: (id, version) => {
            const generator = generators.get(key(id, version)) || null;
            if (!generator && !warned.has(key(id, version))) {
                warned.add(key(id, version));
                console.warn(`Generator ${key(id, version)} is not registered; drawing the asset without it.`);
            }
            return generator;
        }
    };
})();
