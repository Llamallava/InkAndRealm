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
const register = await fetch(`${api}/api/auth/register`, {
  method: "POST", headers: { "content-type": "application/json" },
  body: JSON.stringify({ username, password: "e2e-password-123" }),
});
if (!register.ok) throw new Error(`register failed: ${register.status} ${await register.text()}`);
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
  await shot("reloaded");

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
  check(viewed.objects === local.objects, `viewer shows the map (${viewed.objects} objects)`);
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
