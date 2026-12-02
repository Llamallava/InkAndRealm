// Runtime side of the asset registry (see ASSET_GUIDE.md and tools/assets).
// Loads wwwroot/assets/registry.json once, resolves (type, style, variant, version) to an entry,
// loads images lazily, and tells listeners (mapDemo.js) to redraw when something new is ready.
// Asset URLs include their version folder (…/v1/lod0.svg) and approved files never change,
// so the browser can cache them forever.
window.inkAndRealmAssets = (() => {
    let registry = null;
    let loading = null;
    const images = new Map();       // url -> { img, ready, failed, promise }
    const listeners = new Set();
    let notifyScheduled = false;

    const notify = () => {
        if (notifyScheduled) {
            return;
        }
        notifyScheduled = true;
        requestAnimationFrame(() => {
            notifyScheduled = false;
            listeners.forEach(fn => {
                try { fn(); } catch (err) { console.error(err); }
            });
        });
    };

    const load = () => {
        if (!loading) {
            const url = new URL("assets/registry.json", document.baseURI);
            loading = fetch(url, { cache: "no-cache" })
                .then(response => (response.ok ? response.json() : null))
                .then(json => {
                    registry = json;
                    notify();
                    return json;
                })
                .catch(err => {
                    console.warn("Asset registry could not be loaded; built-in fallbacks will be drawn.", err);
                    return null;
                });
        }
        return loading;
    };

    // Same rule as AssetCatalog.NormalizeId in C#: "Oak", "oak", "Stone Farmhouse" -> kebab-case id.
    const normalizeId = (value) => String(value || "")
        .trim()
        .toLowerCase()
        .split(/[\s_-]+/)
        .filter(Boolean)
        .join("-");

    const getType = (typeId) => (registry && registry.types ? registry.types[typeId] || null : null);

    // Exact version when it exists, else the style's latest; unknown styles fall back to the first style.
    const resolve = (typeId, styleId, variantId, version) => {
        const type = getType(typeId);
        if (!type || !Array.isArray(type.styleOrder) || type.styleOrder.length === 0) {
            return null;
        }
        const style = type.styles[normalizeId(styleId)] || type.styles[type.styleOrder[0]];
        const variants = style.variants || {};
        const variant = variants[normalizeId(variantId || "default")] || variants.default || Object.values(variants)[0];
        if (!variant) {
            return null;
        }
        const exact = Number.isInteger(version) && version > 0 ? variant.versions[String(version)] : null;
        const entry = exact || variant.versions[String(variant.latest)];
        return entry ? { type, entry } : null;
    };

    const track = (url) => {
        let record = images.get(url);
        if (!record) {
            const img = new Image();
            record = { img, ready: false, failed: false, promise: null };
            record.promise = new Promise(resolvePromise => {
                img.onload = () => { record.ready = true; notify(); resolvePromise(); };
                img.onerror = () => { record.failed = true; resolvePromise(); };
            });
            img.decoding = "async";
            img.src = url;
            images.set(url, record);
        }
        return record;
    };

    // The loaded image, or null while it is still loading (callers draw a fallback meanwhile).
    const image = (url) => {
        if (!url) {
            return null;
        }
        const record = track(url);
        return record.ready ? record.img : null;
    };

    // Resolves when the registry and every image requested so far have finished loading.
    const whenIdle = async () => {
        await load();
        let pending;
        do {
            pending = Array.from(images.values()).filter(r => !r.ready && !r.failed).map(r => r.promise);
            await Promise.all(pending);
        } while (pending.length > 0);
    };

    load();

    return {
        load,
        whenIdle,
        resolve,
        image,
        normalizeId,
        getType,
        onChange: (fn) => listeners.add(fn),
        get isLoaded() { return registry !== null; }
    };
})();
