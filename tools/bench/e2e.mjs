// End-to-end walk through the editor in the locally installed Chrome: registers a fresh user, makes a
// map from My Maps and edits it with the real tools (mouse and keyboard on the canvas), then checks
// what the server saved, reloads, and opens the viewer, My Maps and Explore.
//
//   node e2e.mjs [--client http://localhost:5216] [--api http://localhost:5072] [--headful] [--shots <dir>]
//
// Needs the server and client running (Development environment). Exits non-zero on any failure.
import puppeteer from "puppeteer-core";
import { existsSync, mkdirSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";

const args = Object.fromEntries(
  process.argv.slice(2).reduce((pairs, value, index, all) => {
    if (value.startsWith("--")) pairs.push([value.slice(2), all[index + 1]?.startsWith("--") ? true : all[index + 1] ?? true]);
    return pairs;
  }, []));
const client = args.client ?? "http://localhost:5216";
const api = args.api ?? "http://localhost:5072";
const shots = resolve(args.shots ?? "e2e-shots");
mkdirSync(shots, { recursive: true });
const downloads = join(shots, "downloads");
mkdirSync(downloads, { recursive: true });

const executablePath = ["C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"].find(existsSync);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const failures = [];
const problems = []; // console errors and page errors
let step = 0;
function check(condition, message) {
  console.log(`${condition ? "  ok  " : "  FAIL"} ${message}`);
  if (!condition) failures.push(message);
}

// ── A fresh user ─────────────────────────────────────────────────────────────────
const username = `e2e${Date.now().toString(36)}`;
// Real sign-up waits for an emailed confirmation link, so use the Development-only shortcut.
const register = await fetch(`${api}/api/dev/test-user?username=${encodeURIComponent(username)}`, { method: "POST" });
if (!register.ok) throw new Error(`test user failed: ${register.status} ${await register.text()}`);
const auth = await register.json();
const apiGet = async (path) => {
  const r = await fetch(`${api}${path}`, { headers: { authorization: `Bearer ${auth.sessionToken}` } });
  return r.ok ? r.json() : { status: r.status };
};

const browser = await puppeteer.launch({
  executablePath, headless: !args.headful, defaultViewport: { width: 1600, height: 960 },
  args: ["--window-size=1600,1080"],
});
const page = await browser.newPage();
page.on("console", (m) => { if (m.type() === "error") problems.push(`console: ${m.text().slice(0, 400)}`); });
page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
await page.evaluateOnNewDocument((value) => localStorage.setItem("inkAndRealm.auth", value), JSON.stringify(auth));
const cdp = await page.createCDPSession();
await cdp.send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: downloads });

const shot = async (name) => page.screenshot({ path: join(shots, `${String(++step).padStart(2, "0")}-${name}.png`) });
const clickText = async (selector, text) => {
  const handle = await page.waitForFunction((sel, t) => [...document.querySelectorAll(sel)].find((el) => el.textContent.includes(t) && !el.disabled), { timeout: 15000 }, selector, text);
  await handle.asElement().click();
};
const editor = (fn, ...a) => page.evaluate(fn, ...a);
const settled = () => editor(() => window.inkAndRealmEditor.whenSettled(30000));
const counts = () => editor(() => {
  const m = window.inkAndRealmEditor.scene.mirror;
  return { objects: m.objects.size, characters: m.characters.size, titles: m.titles.size, elevation: m.elevation.size, layers: m.layers.size };
});
// Screen position (page CSS px) of a world point on flat ground.
const at = (wx, wy) => editor((x, y) => {
  const e = window.inkAndRealmEditor;
  const p = e.camera.toScreen(x, y);
  const r = e.renderer.overlayCanvas.getBoundingClientRect();
  return { x: r.left + p.x, y: r.top + p.y };
}, wx, wy);
const mapSize = () => editor(() => ({ w: window.inkAndRealmEditor.scene.settings.width, h: window.inkAndRealmEditor.scene.settings.height }));
const key = async (k, mods = []) => {
  for (const m of mods) await page.keyboard.down(m);
  await page.keyboard.press(k);
  for (const m of mods.reverse()) await page.keyboard.up(m);
  await sleep(250);
};
const clickAt = async (p) => { await page.mouse.click(p.x, p.y); await sleep(300); };
const dragPath = async (points, button = "left") => {
  await page.mouse.move(points[0].x, points[0].y);
  await page.mouse.down({ button });
  for (const p of points.slice(1)) { await page.mouse.move(p.x, p.y, { steps: 3 }); await sleep(16); }
  await page.mouse.up({ button });
  await sleep(500);
};
// Land (on this water map: the mask's area), chunk and biome counts, read from the canvas's copy.
const regionState = () => editor(() => {
  const m = window.inkAndRealmEditor.scene.mirror;
  const maskId = window.inkAndRealmEditor.scene.settings.landMaskId;
  const areaOf = (b64) => {
    const bytes = Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));
    const view = new DataView(bytes.buffer);
    const stride = bytes[1], rings = view.getInt32(4, true);
    let offset = 8 + rings * 4, total = 0;
    for (let r = 0; r < rings; r++) {
      const n = view.getInt32(8 + r * 4, true);
      let a = 0;
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        const xi = view.getFloat32(offset + i * stride * 4, true), yi = view.getFloat32(offset + i * stride * 4 + 4, true);
        const xj = view.getFloat32(offset + j * stride * 4, true), yj = view.getFloat32(offset + j * stride * 4 + 4, true);
        a += xi * yj - xj * yi;
      }
      total += a / 2;
      offset += n * stride * 4;
    }
    return Math.abs(total);
  };
  let land = 0, maskChunks = 0, biomeChunks = 0, biomeArea = 0;
  for (const c of m.chunks.values()) {
    if (c.ownerId === maskId) { maskChunks++; land += areaOf(c.geometry); }
    else { biomeChunks++; biomeArea += areaOf(c.geometry); }
  }
  return { land, maskChunks, biomeChunks, biomeArea, biomes: m.biomes.size, chunks: m.chunks.size };
});
const status = () => page.$eval(".stage-hint-text", (el) => el.textContent.trim()).catch(() => "");
// Land-mask edges on a cell border (not the map's edge) with no land chunk across it, from a saved map.
const borderGaps = (snap) => {
  const s = snap.settings ?? snap.map ?? snap;
  const size = s.chunkSize, maskId = s.landMaskId, W = s.width, H = s.height, eps = size * 1e-4;
  const mask = (snap.chunks ?? []).filter((c) => c.ownerId === maskId);
  const has = new Set(mask.map((c) => `${c.cx},${c.cy}`));
  const gaps = [];
  for (const c of mask) {
    const bytes = Buffer.from(c.geometry, "base64");
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const stride = bytes[1], rings = view.getInt32(4, true);
    let offset = 8 + rings * 4;
    const x0 = c.cx * size, y0 = c.cy * size, x1 = x0 + size, y1 = y0 + size;
    for (let r = 0; r < rings; r++) {
      const n = view.getInt32(8 + r * 4, true);
      const pt = (i) => [view.getFloat32(offset + (i % n) * stride * 4, true), view.getFloat32(offset + (i % n) * stride * 4 + 4, true)];
      for (let i = 0; i < n; i++) {
        const [ax, ay] = pt(i), [bx, by] = pt(i + 1);
        const on = (a, b, v) => Math.abs(a - v) < eps && Math.abs(b - v) < eps;
        const across = on(ax, bx, x0) && x0 > eps ? [-1, 0] : on(ax, bx, x1) && x1 < W - eps ? [1, 0]
          : on(ay, by, y0) && y0 > eps ? [0, -1] : on(ay, by, y1) && y1 < H - eps ? [0, 1] : null;
        if (across && !has.has(`${c.cx + across[0]},${c.cy + across[1]}`)) gaps.push(`cell ${c.cx},${c.cy} edge ${ax.toFixed(1)},${ay.toFixed(1)}→${bx.toFixed(1)},${by.toFixed(1)}`);
      }
      offset += n * stride * 4;
    }
  }
  return gaps;
};
const waitStatus = async (text, ms = 5000) => {
  for (let t = 0; t < ms; t += 100) { if ((await status()).includes(text)) return true; await sleep(100); }
  return false;
};
// Region edits finish asynchronously (worker, then C#, then tiles): wait for the state to move.
const regionAfter = async (before, ms = 8000) => {
  for (let t = 0; t < ms; t += 100) {
    const now = await regionState();
    if (JSON.stringify(now) !== JSON.stringify(before)) { await settled(); return regionState(); }
    await sleep(100);
  }
  return regionState();
};
// Screen position of a ground point (lifted by the elevation under it).
const atGround = (wx, wy) => editor((x, y) => {
  const e = window.inkAndRealmEditor;
  const p = e.camera.toScreen(x, y - e.scene.heightAt(x, y));
  const r = e.renderer.overlayCanvas.getBoundingClientRect();
  return { x: r.left + p.x, y: r.top + p.y };
}, wx, wy);
const toPolyline = (samples, x, y) => {
  let best = Infinity;
  for (let i = 0; i + 3 < samples.length; i += 3) {
    const ax = samples[i], ay = samples[i + 1], dx = samples[i + 3] - ax, dy = samples[i + 4] - ay, l2 = dx * dx + dy * dy;
    const t = l2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l2)) : 0;
    best = Math.min(best, Math.hypot(ax + dx * t - x, ay + dy * t - y));
  }
  return best;
};
// The rivers, summarized (sorted by id so the comparison in riverAfter is stable).
const riverState = async () => {
  const info = await editor(() => window.inkAndRealmEditor.riverInfo());
  return info.sort((a, b) => (a.id < b.id ? -1 : 1)).map((r) => {
    const n = r.points.length / 3;
    const joined = r.joinsRiver ? info.find((o) => o.id === r.joinsRiver) : null;
    return {
      id: r.id, n, joinsRiver: r.joinsRiver,
      first: { x: r.points[0], y: r.points[1] }, firstW: r.points[2], lastW: r.points[n * 3 - 1],
      endsInWater: r.mouthInWater,
      distanceToMain: joined ? toPolyline(joined.samples, r.points[n * 3 - 3], r.points[n * 3 - 2]) : NaN,
      sig: r.points.join(","),
    };
  });
};
const riverAfter = async (before, ms = 8000) => {
  const sig = (list) => JSON.stringify(list.map((r) => [r.id, r.sig, r.joinsRiver]));
  for (let t = 0; t < ms; t += 100) {
    const now = await riverState();
    if (sig(now) !== sig(before)) { await settled(); return riverState(); }
    await sleep(100);
  }
  return riverState();
};
// A point a fraction of the way along a river's centerline.
const riverPointAt = async (id, fraction) => {
  const info = await editor(() => window.inkAndRealmEditor.riverInfo());
  const s = info.find((r) => r.id === id).samples;
  const i = Math.round((s.length / 3 - 1) * fraction);
  return { x: s[i * 3], y: s[i * 3 + 1] };
};
const near = (a, b, tolerance) => Math.abs(a - b) <= tolerance * Math.max(Math.abs(a), Math.abs(b), 1);
const saveChip = () => page.$eval(".save-chip-text", (el) => el.textContent.trim()).catch(() => null);
const waitSaved = async () => {
  for (let i = 0; i < 100; i++) { if ((await saveChip()) === "Saved") return true; await sleep(200); }
  return false;
};

try {
  // ── My Maps: new map (water base) ──────────────────────────────────────────────
  console.log("My Maps → New map");
  await page.goto(`${client}/my-maps`, { waitUntil: "load" });
  await clickText("button", "Create your first map");
  await page.waitForSelector("#new-map-name");
  await page.type("#new-map-name", "E2E Isles");
  await page.click("input[name=newMapBase]:not(:checked)"); // Water
  await shot("new-map-dialog");
  await clickText("button", "Create map");
  await page.waitForFunction(() => location.pathname.startsWith("/editor/"), { timeout: 20000 });
  const mapId = page.url().split("/editor/")[1];
  await page.waitForFunction(() => window.inkAndRealmEditor?.scene?.settings, { timeout: 30000 });
  await settled();
  await shot("editor-empty");
  const start = await counts();
  check(start.layers === 5, `new map has five layers (${start.layers})`);
  const snap0 = await apiGet(`/api/maps/${mapId}`);
  check(snap0.settings?.baseIsLand === false, "water base was saved");
  const { w, h } = await mapSize();

  // ── Place three trees ──────────────────────────────────────────────────────────
  console.log("Place");
  await page.mouse.move(800, 500);
  await key("p");
  for (const f of [[0.3, 0.3], [0.35, 0.3], [0.4, 0.3]]) await clickAt(await at(w * f[0], h * f[1]));
  let c = await counts();
  check(c.objects === 3, `placed 3 objects (${c.objects})`);

  // ── Scatter a stroke ───────────────────────────────────────────────────────────
  console.log("Scatter");
  await key("b");
  const stroke = [];
  for (let i = 0; i <= 20; i++) stroke.push(await at(w * (0.2 + i * 0.02), h * 0.6));
  await dragPath(stroke);
  const afterScatter = (await counts()).objects;
  check(afterScatter > 3 + 5, `scatter added objects (${afterScatter - 3})`);

  // ── Undo / redo ────────────────────────────────────────────────────────────────
  console.log("Undo / redo");
  await key("z", ["Control"]);
  check((await counts()).objects === 3, "Ctrl+Z removed the whole stroke");
  await key("y", ["Control"]);
  check((await counts()).objects === afterScatter, "Ctrl+Y brought it back");

  // ── Erase part of the stroke ───────────────────────────────────────────────────
  console.log("Erase");
  await key("e");
  await dragPath([await at(w * 0.2, h * 0.6), await at(w * 0.3, h * 0.6)]);
  const afterErase = (await counts()).objects;
  check(afterErase < afterScatter && afterErase >= 3, `erase removed objects (${afterScatter - afterErase})`);

  // ── Select a tree, duplicate it from the inspector ─────────────────────────────
  console.log("Select + duplicate");
  await key("v");
  await clickAt(await at(w * 0.35, h * 0.3 - 2));
  const inspector = await page.$(".point-feature-editor-panel");
  check(!!inspector, "clicking a tree opens its inspector");
  if (inspector) {
    await shot("inspector");
    await clickText(".point-feature-editor-panel button", "Duplicate");
    await sleep(400);
    check((await counts()).objects === afterErase + 1, "Duplicate added one object");
    await key("d", ["Control"]);
    check((await counts()).objects === afterErase + 2, "Ctrl+D duplicated the selection");
  }
  await key("Escape");

  // ── Elevation: a lasso hill ────────────────────────────────────────────────────
  console.log("Elevation");
  await key("h");
  const loop = [];
  for (let i = 0; i <= 24; i++) {
    const a = (i / 24) * Math.PI * 2;
    loop.push(await at(w * (0.7 + 0.08 * Math.cos(a)), h * (0.5 + 0.1 * Math.sin(a))));
  }
  await dragPath(loop);
  c = await counts();
  check(c.elevation === 1, `lasso made an elevation region (${c.elevation})`);
  await settled();
  await shot("elevation");

  // ── Title ──────────────────────────────────────────────────────────────────────
  console.log("Title");
  await key("Escape");
  await key("t");
  await clickAt(await at(w * 0.5, h * 0.15));
  check((await counts()).titles === 1, "title tool made a title");
  // The new title's text is selected: typing names it, Enter hands the keyboard back to the map.
  await page.keyboard.type("Saltmere Bay");
  await page.keyboard.press("Enter");
  await sleep(300);
  const titleName = await editor(() => [...window.inkAndRealmEditor.scene.mirror.titles.values()][0]?.name);
  check(titleName === "Saltmere Bay", `typing names the new title (${titleName})`);
  await key("Escape");

  // ── Land & water (this is a water map: the mask holds the land) ────────────────
  console.log("Land & water");
  await page.mouse.move(800, 500);
  await key("l");
  let r0 = await regionState();
  check(r0.land === 0 && r0.chunks === 0, "a new water map has no land");
  // Land & water's options are in the Library panel, which opens with the tool.
  check(!!(await page.$(".terrain-library")), "the Land & water tool opens its options in the Library");
  await shot("land-library");
  await clickText(".terrain-library button", "Starter land mass");
  const r1 = await regionAfter(r0);
  check(r1.land > 0 && r1.maskChunks > 1, `starter land mass (${Math.round(r1.land)} m² in ${r1.maskChunks} chunks)`);
  await shot("starter-land");

  // A lake: Shift paints water with the land brush.
  await page.mouse.move(800, 500);
  await page.keyboard.down("Shift");
  await dragPath([await at(w * 0.49, h * 0.5), await at(w * 0.51, h * 0.5)]);
  await page.keyboard.up("Shift");
  const r2 = await regionAfter(r1);
  check(r2.land < r1.land, `Shift-drag painted a lake (${Math.round(r1.land - r2.land)} m² of water)`);

  // A plain drag adds land at the coast.
  const landBrush = [];
  for (let i = 0; i <= 8; i++) landBrush.push(await at(w * (0.1 + i * 0.01), h * 0.85));
  await dragPath(landBrush);
  const r3 = await regionAfter(r2);
  check(r3.land > r2.land, `the land brush added land (${Math.round(r3.land - r2.land)} m²)`);

  // Undo and redo the land stroke.
  await key("z", ["Control"]);
  const r4 = await regionAfter(r3);
  check(near(r4.land, r2.land, 1e-6), "Ctrl+Z took the land stroke back");
  await key("y", ["Control"]);
  const r5 = await regionAfter(r4);
  check(near(r5.land, r3.land, 1e-6), "Ctrl+Y put it back");

  // Fill: clicking the open sea is refused; clicking the lake fills it.
  await clickText(".terrain-library .terrain-shape", "Fill");
  await sleep(300);
  await clickAt(await at(w * 0.03, h * 0.03));
  check(await waitStatus("isn't a lake"), `fill on the open sea explains itself (${await status()})`);
  await clickAt(await at(w * 0.5, h * 0.5));
  const r6 = await regionAfter(r5);
  check(near(r6.land, r5.land + (r1.land - r2.land), 0.01), `fill closed the lake (${Math.round(r6.land - r5.land)} m²)`);
  await clickText(".terrain-library .terrain-shape", "Brush");

  // Locking the coastline stops edits.
  await page.hover(".layer-panel-item--fixed");
  await page.click(".layer-panel-item--fixed .layer-panel-action-btn[aria-label='Lock coastline']");
  await sleep(300);
  await page.mouse.move(800, 500);
  await dragPath([await at(w * 0.8, h * 0.15), await at(w * 0.85, h * 0.15)]);
  check(await waitStatus("coastline is locked"), "a locked coastline refuses edits");
  check((await regionState()).land === r6.land, "and the land didn't change");
  await page.hover(".layer-panel-item--fixed");
  await page.click(".layer-panel-item--fixed .layer-panel-action-btn[aria-label='Unlock coastline']");
  await sleep(300);

  // ── Biomes ─────────────────────────────────────────────────────────────────────
  console.log("Biomes");
  await page.mouse.move(800, 500);
  await key("f");
  check(!!(await page.$(".terrain-library [data-group=land] [data-style=forest]")), "the Biomes tool shows its biomes in the Library");
  await page.click(".terrain-library [data-style=forest]");
  await sleep(300);
  const forest = [];
  for (let i = 0; i <= 12; i++) forest.push(await at(w * (0.42 + i * 0.012), h * 0.47));
  await dragPath(forest);
  const b1 = await regionAfter(r6);
  check(b1.biomes === 1 && b1.biomeChunks > 0, `painting made one forest (${b1.biomes} biomes, ${b1.biomeChunks} chunks)`);
  check(b1.land === r6.land, "painting a biome leaves the land alone");
  // A second stroke reaching into the sea continues the same region and stays on land.
  const forest2 = [];
  for (let i = 0; i <= 30; i++) forest2.push(await at(w * (0.5 + i * 0.015), h * 0.53));
  await dragPath(forest2);
  const b2 = await regionAfter(b1);
  check(b2.biomes === 1 && b2.biomeArea > b1.biomeArea, `the next stroke grew the same forest (${b2.biomes} biomes)`);
  check(b2.biomeArea <= b2.land + 1, "the forest stays on land");
  await shot("biomes");
  await key("z", ["Control"]);
  await key("z", ["Control"]);
  const b3 = await regionAfter(b2);
  check(b3.biomes === 0 && b3.biomeChunks === 0, "undoing both strokes removes the forest");
  await key("y", ["Control"]);
  await key("y", ["Control"]);
  const b4 = await regionAfter(b3);
  check(b4.biomes === 1 && near(b4.biomeArea, b2.biomeArea, 1e-6), "redo brings it back");

  // A second biome overlapping the forest: a separate region, blended where they meet.
  await page.click(".terrain-library [data-style=desert]");
  await sleep(300);
  const desert = [];
  for (let i = 0; i <= 12; i++) desert.push(await at(w * (0.47 + i * 0.008), h * (0.42 + i * 0.012)));
  await dragPath(desert);
  const b5 = await regionAfter(b4);
  check(b5.biomes === 2, `a desert overlapping the forest is its own region (${b5.biomes} biomes)`);
  await shot("overlapping-biomes");

  // A water style (swamp) painted across the coast: its own region, flagged onWater, kept off the land.
  const waterOptions = await page.$$eval(".terrain-library [data-group=water] [data-style]", (os) => os.map((o) => o.dataset.style));
  check(waterOptions.includes("swamp"), `the biome list has water styles (${waterOptions.join(", ")})`);
  const swampAt = (s) => editor((s) => {
    const m = window.inkAndRealmEditor.scene.mirror;
    const b = [...m.biomes.values()].find((x) => x.style === s);
    return b ? { onWater: !!b.onWater, chunks: [...m.chunks.values()].filter((c) => c.ownerId === b.id).length } : null;
  }, s);
  // A water pixel near the coast: the land brush stroke was at y 0.85 from x 0.1, so its top edge is near 0.83.
  await page.click(".terrain-library [data-style=swamp]");
  await sleep(300);
  const swampStroke = [];
  for (let i = 0; i <= 16; i++) swampStroke.push(await at(w * (0.06 + i * 0.012), h * 0.9));
  await dragPath(swampStroke);
  const b6 = await regionAfter(b5);
  const swamp = await swampAt("swamp");
  check(b6.biomes === 3 && swamp?.onWater && swamp.chunks > 0, `the swamp is its own water region (${JSON.stringify(swamp)})`);
  check(b6.land === b5.land, "painting a swamp leaves the land alone");
  await shot("swamp");

  // Phase 4 exit: stroke-to-tile time, and the longest main-thread frame while it happens.
  await page.click(".terrain-library [data-style=forest]");
  await key("l");
  // Baseline: the longest frame with nothing happening (headless Chrome's frame clock is noisy).
  const idleMaxFrame = await editor(() => new Promise((resolve) => {
    const frames = [];
    let last = performance.now();
    const end = last + 1500;
    const tick = (t) => { frames.push(t - last); last = t; if (t < end) requestAnimationFrame(tick); else resolve(Math.max(...frames.slice(2))); };
    requestAnimationFrame(tick);
  }));
  // Measured in the page from the pointer release: when the change reaches the canvas's copy of
  // the map, and when every visible tile has been redrawn.
  await editor(() => {
    const e = window.inkAndRealmEditor;
    const maskId = e.scene.settings.landMaskId;
    const sig = () => { let n = 0, len = 0; for (const c of e.scene.mirror.chunks.values()) if (c.ownerId === maskId) { n++; len += c.geometry.length; } return `${n}:${len}`; };
    const probe = window.__strokeProbe = { up: 0, applied: 0, settled: 0, frames: [], last: performance.now(), running: true, done: false };
    const tick = (t) => { probe.frames.push(t - probe.last); probe.last = t; if (probe.running) requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
    window.addEventListener("pointerup", async () => {
      probe.up = performance.now();
      const before = sig();
      const deadline = probe.up + 10000;
      while (performance.now() < deadline && !probe.applied) {
        if (sig() !== before) probe.applied = performance.now();
        else await new Promise((r) => setTimeout(r, 2));
      }
      while (performance.now() < deadline && !(await e.whenSettled(20))) { /* keep waiting */ }
      probe.settled = performance.now();
      probe.running = false;
      probe.done = true;
    }, { capture: true, once: true });
  });
  const timed = [];
  for (let i = 0; i <= 30; i++) timed.push(await at(w * (0.2 + i * 0.01), h * (0.12 + 0.03 * Math.sin(i / 3))));
  const beforeTimed = await regionState();
  await dragPath(timed);
  await page.waitForFunction(() => window.__strokeProbe.done, { timeout: 15000 });
  const timing = await editor(() => {
    const p = window.__strokeProbe;
    const frames = p.frames.slice(2);
    return { applied: p.applied ? p.applied - p.up : NaN, tiles: p.settled - p.up, maxFrame: Math.max(...frames), frames: frames.length };
  });
  await regionAfter(beforeTimed);
  console.log(`  ...  stroke → change applied ${timing.applied.toFixed(0)} ms, → tiles settled ${timing.tiles.toFixed(0)} ms; longest frame ${timing.maxFrame.toFixed(1)} ms over ${timing.frames} frames (idle: ${idleMaxFrame.toFixed(1)} ms)`);
  check(timing.tiles < 1000, `a land stroke reaches the tiles quickly (${timing.tiles.toFixed(0)} ms)`);

  // Coast detail refines on zoom (same coastline, more detail).
  const coastPoint = await editor(() => {
    const e = window.inkAndRealmEditor, maskId = e.scene.settings.landMaskId;
    // A vertex of the mask that isn't on its cell's border: a point on the coast.
    const s = e.scene.settings.chunkSize;
    for (const c of e.scene.mirror.chunks.values()) {
      if (c.ownerId !== maskId) continue;
      const bytes = Uint8Array.from(atob(c.geometry), (ch) => ch.charCodeAt(0));
      const view = new DataView(bytes.buffer);
      const stride = bytes[1], rings = view.getInt32(4, true), n = view.getInt32(8, true);
      const offset = 8 + rings * 4;
      for (let i = 0; i < n; i++) {
        const x = view.getFloat32(offset + i * stride * 4, true), y = view.getFloat32(offset + i * stride * 4 + 4, true);
        const onBorder = Math.abs(x - c.cx * s) < 0.5 || Math.abs(x - (c.cx + 1) * s) < 0.5 || Math.abs(y - c.cy * s) < 0.5 || Math.abs(y - (c.cy + 1) * s) < 0.5;
        if (!onBorder) return { x, y };
      }
    }
    return null;
  });
  if (coastPoint) {
    for (const zoom of [4, 16]) {
      await editor((p, z) => window.inkAndRealmEditor.centerOn(p.x, p.y, z), coastPoint, zoom);
      await settled();
      await shot(`coast-zoom-${zoom}`);
    }
    await editor(() => window.inkAndRealmEditor.fit());
    await settled();
  }
  await key("Escape");

  // ── Rivers ─────────────────────────────────────────────────────────────────────
  console.log("Rivers");
  await page.mouse.move(800, 500);
  await key("r");
  // A main river from the middle of the land south into the sea.
  const mainLine = [];
  for (let i = 0; i <= 24; i++) mainLine.push(await at(w * (0.5 + 0.02 * Math.sin(i / 4)), h * (0.48 + i * 0.02)));
  await dragPath(mainLine);
  let rv = await riverAfter([]);
  check(rv.length === 1, `dragging drew a river (${rv.length})`);
  const main = rv[0];
  check(!!main && main.n >= 3 && main.lastW > main.firstW, `it narrows toward its source (${main?.firstW.toFixed(2)} → ${main?.lastW.toFixed(2)} m)`);
  check(!!main && main.endsInWater, "its mouth reaches the sea");
  check(!!(await page.$(".elevation-inspector[aria-label=River]")), "the new river is selected for editing");

  // A tributary from the hill joining it: snapped onto the main river, flowing into it.
  await key("Escape");
  // From the hill, gently curving, to a point on the main river's centerline.
  const target = await riverPointAt(main.id, 0.4);
  const tribLine = [];
  for (let i = 0; i <= 16; i++) {
    const t = i / 16;
    const x = w * 0.7 + (target.x - w * 0.7) * t, y = h * 0.47 + (target.y - h * 0.47) * t;
    tribLine.push(await atGround(x, y - Math.sin(t * Math.PI) * h * 0.04));
  }
  await dragPath(tribLine);
  rv = await riverAfter(rv);
  const trib = rv.find((r) => r.id !== main.id);
  check(rv.length === 2 && trib?.joinsRiver === main.id, `ending on a river makes a tributary (${rv.length} rivers, joins ${trib?.joinsRiver === main.id})`);
  check(!!trib && trib.distanceToMain < 0.01, `its mouth sits on the main river (${trib?.distanceToMain.toFixed(3)} m)`);
  await shot("rivers");
  // Up close, unselected: the junction has no bank line across it.
  await key("Escape");
  await editor((p) => window.inkAndRealmEditor.centerOn(p.x, p.y, 6), target);
  await settled();
  await shot("river-join");
  await editor(() => window.inkAndRealmEditor.fit());
  await settled();

  // Extending the tributary upstream from its source.
  await key("Escape");
  const src = await atGround(trib.first.x, trib.first.y);
  await dragPath([src, { x: src.x + 20, y: src.y - 25 }, { x: src.x + 45, y: src.y - 40 }]);
  rv = await riverAfter(rv);
  const extended = rv.find((r) => r.id === trib.id);
  check(rv.length === 2 && extended.n > trib.n && extended.joinsRiver === main.id, `dragging from a river's source extends it (${trib.n} → ${extended?.n} points)`);
  await key("z", ["Control"]);
  rv = await riverAfter(rv);
  check(rv.find((r) => r.id === trib.id)?.n === trib.n, "Ctrl+Z took the extension back");
  await key("y", ["Control"]);
  rv = await riverAfter(rv);
  check(rv.find((r) => r.id === trib.id)?.n === extended.n, "Ctrl+Y put it back");

  // Select the main river, change its mouth width in the inspector.
  await key("Escape");
  const mid = await riverPointAt(main.id, 0.7);
  await clickAt(await atGround(mid.x, mid.y));
  check(!!(await page.$(".elevation-inspector[aria-label=River]")), "clicking a river selects it");
  await page.$eval("#river-mouth", (el) => { el.value = "12"; el.dispatchEvent(new Event("change", { bubbles: true })); });
  rv = await riverAfter(rv);
  // New maps are in feet: 12 typed is 12 ft.
  check(Math.abs(rv.find((r) => r.id === main.id).lastW - 12 * 0.3048) < 1e-3, `the inspector sets the mouth width in feet (${rv.find((r) => r.id === main.id).lastW} m)`);
  check(/ft|mi/.test(await page.$eval(".zoom-value", (el) => el.textContent)), `the zoom readout is in feet or miles (${await page.$eval(".zoom-value", (el) => el.textContent)})`);

  // Choose a point in the middle and split there: the upper part flows into the lower one.
  const vertex = await editor((id) => {
    const e = window.inkAndRealmEditor;
    const r = e.scene.mirror.rivers.get(id);
    const bytes = Uint8Array.from(atob(r.path), (ch) => ch.charCodeAt(0));
    const view = new DataView(bytes.buffer);
    const n = view.getInt32(8, true), offset = 8 + 4;
    const i = Math.floor(n / 4); // upstream of where the tributary joins
    return { x: view.getFloat32(offset + i * 12, true), y: view.getFloat32(offset + i * 12 + 4, true) };
  }, main.id);
  await clickAt(await atGround(vertex.x, vertex.y));
  await clickText(".elevation-inspector button", "Split here");
  rv = await riverAfter(rv);
  const upper = rv.find((r) => r.id !== main.id && r.id !== trib.id);
  check(rv.length === 3 && upper?.joinsRiver === main.id, `split made an upper part flowing into the lower (${rv.length} rivers)`);
  // The tributary flows into whichever part its mouth is nearer.
  const split = await editor(() => window.inkAndRealmEditor.riverInfo());
  const tribInfo = split.find((r) => r.id === trib.id);
  const [mx, my] = tribInfo.points.slice(-3);
  const nearer = toPolyline(split.find((r) => r.id === upper.id).points, mx, my) < toPolyline(split.find((r) => r.id === main.id).points, mx, my) ? upper.id : main.id;
  check(tribInfo.joinsRiver === nearer, `the tributary flows into the part it meets (${nearer === main.id ? "lower" : "upper"})`);
  await shot("river-split");

  // Deleting the lower part: nothing flows into it any more.
  const joinsBefore = JSON.stringify(rv.map((r) => r.joinsRiver));
  await key("Delete");
  rv = await riverAfter(rv);
  check(rv.length === 2 && rv.every((r) => r.joinsRiver !== main.id), `deleting a river frees its tributaries (${JSON.stringify(rv.map((r) => r.joinsRiver))})`);
  await key("z", ["Control"]);
  rv = await riverAfter(rv);
  check(rv.length === 3 && JSON.stringify(rv.map((r) => r.joinsRiver)) === joinsBefore, "undo brings it back, joined again");
  await settled();
  await key("Escape");
  await key("v");

  // ── Layers: add one, hide it ───────────────────────────────────────────────────
  console.log("Layers");
  await page.click(".layer-panel-add-btn");
  await sleep(500);
  await page.keyboard.type("E2E layer");
  await page.keyboard.press("Enter");
  await sleep(300);
  c = await counts();
  check(c.layers === 6, `added a layer (${c.layers})`);
  const names = await page.$$eval(".layer-panel-item-name", (els) => els.map((e) => e.textContent.trim()));
  check(names.includes("E2E layer"), `layer renamed (${names.join(", ")})`);
  await shot("layers");

  // ── Save and verify on the server ──────────────────────────────────────────────
  console.log("Save");
  await page.mouse.move(800, 500);
  await key("s", ["Control"]);
  check(await waitSaved(), `save chip says Saved (${await saveChip()})`);
  const local = await counts();
  const snap = await apiGet(`/api/maps/${mapId}`);
  check(snap.objects?.length === local.objects, `server has ${snap.objects?.length} objects (editor ${local.objects})`);
  check(snap.elevation?.length === 1 && snap.titles?.length === 1, "server has the region and the title");
  check(snap.layers?.some((l) => l.name === "E2E layer"), "server has the new layer");
  const localRegions = await regionState();
  check(snap.chunks?.length === localRegions.chunks && snap.biomes?.length === localRegions.biomes,
    `server has the land and forest (${snap.chunks?.length} chunks, ${snap.biomes?.length} biomes; editor ${localRegions.chunks}, ${localRegions.biomes})`);
  check(snap.biomes?.some((b) => b.style === "swamp" && b.onWater) && snap.biomes.filter((b) => b.onWater).length === 1,
    "server keeps the swamp as a water style");
  // A land edge lying on a cell border always has land across it (else the coast there is hidden).
  const gaps = borderGaps(snap);
  check(gaps.length === 0, `no land stops at a cell border (${gaps.length ? gaps.slice(0, 3).join("; ") : "none"})`);
  const localRivers = await riverState();
  check(snap.rivers?.length === localRivers.length && snap.rivers.filter((r) => r.joinsRiver).length === localRivers.filter((r) => r.joinsRiver).length,
    `server has the rivers and their joins (${snap.rivers?.length}; editor ${localRivers.length})`);

  // ── Undo a delete across a save ────────────────────────────────────────────────
  console.log("Delete, save, undo, save");
  await key("v");
  await clickAt(await at(w * 0.4, h * 0.3 - 2));
  await key("Delete");
  check((await counts()).objects === local.objects - 1, "Delete removed the selected tree");
  await key("s", ["Control"]);
  await waitSaved();
  await key("z", ["Control"]);
  await key("s", ["Control"]);
  await waitSaved();
  const snap2 = await apiGet(`/api/maps/${mapId}`);
  check(snap2.objects?.length === local.objects, `undoing a saved delete restores it on the server (${snap2.objects?.length})`);

  // ── Reload ─────────────────────────────────────────────────────────────────────
  console.log("Reload");
  await page.reload({ waitUntil: "load" });
  await page.waitForFunction(() => window.inkAndRealmEditor?.scene?.settings, { timeout: 30000 });
  await settled();
  const reloaded = await counts();
  check(reloaded.objects === local.objects && reloaded.elevation === 1 && reloaded.titles === 1 && reloaded.layers === 6,
    `reload shows the same map (${JSON.stringify(reloaded)})`);
  const reloadedRegions = await regionState();
  check(near(reloadedRegions.land, localRegions.land, 1e-9) && near(reloadedRegions.biomeArea, localRegions.biomeArea, 1e-9)
    && reloadedRegions.chunks === localRegions.chunks && reloadedRegions.biomes === localRegions.biomes, `reload shows the same land and forest (${JSON.stringify(reloadedRegions)} vs ${JSON.stringify(localRegions)})`);
  check((await swampAt("swamp"))?.onWater === true, "reload keeps the swamp on water");
  const reloadedRivers = await riverState();
  check(JSON.stringify(reloadedRivers.map((r) => [r.id, r.n, r.joinsRiver])) === JSON.stringify(localRivers.map((r) => [r.id, r.n, r.joinsRiver])),
    "reload shows the same rivers");
  await shot("reloaded");

  // ── Conflict: another tab saves first ─────────────────────────────────────────
  console.log("Conflict");
  const other = await browser.newPage();
  await other.evaluateOnNewDocument((value) => localStorage.setItem("inkAndRealm.auth", value), JSON.stringify(auth));
  await other.goto(page.url(), { waitUntil: "load" });
  await other.waitForFunction(() => window.inkAndRealmEditor?.scene?.settings, { timeout: 30000 });
  await other.evaluate(() => window.inkAndRealmEditor.whenSettled(30000));
  const otherAt = (wx, wy) => other.evaluate((x, y) => {
    const e = window.inkAndRealmEditor;
    const p = e.camera.toScreen(x, y);
    const r = e.renderer.overlayCanvas.getBoundingClientRect();
    return { x: r.left + p.x, y: r.top + p.y };
  }, wx, wy);
  const otherSpot = await otherAt(w * 0.3, h * 0.92);
  await other.mouse.move(otherSpot.x, otherSpot.y);
  await other.keyboard.press("p");
  await sleep(300);
  await other.mouse.click(otherSpot.x, otherSpot.y);
  await sleep(300);
  await other.keyboard.down("Control"); await other.keyboard.press("s"); await other.keyboard.up("Control");
  let otherSaved = false;
  for (let i = 0; i < 100 && !otherSaved; i++) { otherSaved = (await other.$eval(".save-chip-text", (el) => el.textContent.trim()).catch(() => "")) === "Saved"; await sleep(200); }
  check(otherSaved, "the other tab saved a new tree");
  await other.close();

  await page.bringToFront();
  await page.mouse.move(800, 500);
  await key("p");
  await clickAt(await at(w * 0.35, h * 0.92));
  const before409 = problems.length;
  await key("s", ["Control"]);
  const banner = await page.waitForSelector(".conflict-banner", { timeout: 10000 }).catch(() => null);
  check(!!banner, "saving over the other tab's save shows the conflict banner");
  // The browser logs the 409 this save gets on purpose; any other problem still counts.
  for (let i = problems.length - 1; i >= before409; i--) if (problems[i].includes("409 (Conflict)")) problems.splice(i, 1);
  await shot("conflict");
  if (banner) {
    await clickText(".conflict-banner button", "Keep my changes");
    check(await waitSaved(), `keeping my changes saves them (${await saveChip()})`);
    const snap3 = await apiGet(`/api/maps/${mapId}`);
    check(snap3.objects?.length === local.objects + 2, `the server has both tabs' trees (${snap3.objects?.length}, expected ${local.objects + 2})`);
  }
  await key("Escape");
  await key("v");

  // ── Export ─────────────────────────────────────────────────────────────────────
  console.log("Export");
  await clickText(".map-ribbon-tab", "Export");
  await sleep(300);
  await shot("export-menu");
  const before = readdirSync(downloads).length;
  await clickText(".map-export-btn", "Export PNG");
  for (let i = 0; i < 60 && readdirSync(downloads).filter((f) => f.endsWith(".png")).length <= before; i++) await sleep(250);
  check(readdirSync(downloads).some((f) => f.endsWith(".png")), `export downloaded a PNG (${readdirSync(downloads).join(", ")})`);

  // ── Publish ────────────────────────────────────────────────────────────────────
  console.log("Publish");
  await clickText(".map-ribbon-tab", "Share");
  await clickText(".post-settings-modal button", "Publish");
  await page.waitForFunction(() => document.querySelector(".publish-active-badge"), { timeout: 10000 }).catch(() => null);
  check(!!(await page.$(".publish-active-badge")), "published");
  await page.click(".post-settings-modal .dialog-close");

  // ── Viewer ─────────────────────────────────────────────────────────────────────
  console.log("Viewer");
  await page.goto(`${client}/view/${mapId}`, { waitUntil: "load" });
  await page.waitForFunction(() => window.inkAndRealmEditor?.scene?.settings, { timeout: 30000 });
  await settled();
  const viewed = await counts();
  const served = (await apiGet(`/api/maps/${mapId}`)).objects?.length;
  check(viewed.objects === served, `viewer shows the map (${viewed.objects} objects, server ${served})`);
  await shot("viewer");

  // ── My Maps thumbnail and Explore ──────────────────────────────────────────────
  console.log("My Maps / Explore");
  await page.goto(`${client}/my-maps`, { waitUntil: "load" });
  await page.waitForSelector(`#thumb-${mapId}`, { timeout: 20000 });
  await sleep(2500);
  const thumbInk = await page.$eval(`#thumb-${mapId}`, (canvas) => {
    const ctx = canvas.getContext("2d");
    const d = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    let colored = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 0) colored++;
    return colored / (d.length / 4);
  });
  check(thumbInk > 0.5, `My Maps thumbnail is drawn (${Math.round(thumbInk * 100)}% covered)`);
  await shot("my-maps");
  await page.goto(`${client}/explore`, { waitUntil: "load" });
  await page.waitForFunction((name) => document.body.innerText.includes(name), { timeout: 20000 }, "E2E Isles").catch(() => null);
  check((await page.evaluate(() => document.body.innerText)).includes("E2E Isles"), "Explore lists the published map");
  const thumbReady = await page.waitForSelector(`#explore-thumb-${mapId}`, { timeout: 5000 })
    .then(() => page.waitForFunction((id) => document.getElementById(id)?.closest(".realm-card-media")?.classList.contains("is-ready"), { timeout: 20000 }, `explore-thumb-${mapId}`))
    .then(() => true, () => false);
  check(thumbReady, "Explore draws the map's thumbnail");
  await shot("explore");
} catch (err) {
  failures.push(`exception: ${err.stack ?? err}`);
  console.log("  FAIL", err.stack ?? err);
  await shot("exception").catch(() => {});
} finally {
  await browser.close();
}

if (problems.length) {
  console.log("\nConsole problems:");
  for (const p of problems) console.log("  " + p);
}
console.log(failures.length === 0 && problems.length === 0 ? "\nE2E PASSED" : `\nE2E FAILED: ${failures.length} check(s), ${problems.length} console problem(s)`);
console.log(`Screenshots: ${shots}`);
process.exit(failures.length === 0 && problems.length === 0 ? 0 : 1);
