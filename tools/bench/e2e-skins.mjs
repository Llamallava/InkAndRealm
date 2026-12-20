// End-to-end check of surface assets on walls (ASSET_GUIDE.md, section 11a) in the locally installed
// Chrome: a fresh user draws a castle wall with towers and a gatehouse, then in the inspector puts a
// masonry texture on its stone, swaps it for another and back to the drawn stonework. Each time the
// wall's shape (points, curves, size, towers, gates) must stay exactly as it was while the pixels
// change; undo, save and reload must keep the choice.
//
//   node e2e-skins.mjs [--client http://localhost:5216] [--api http://localhost:5072] [--surface weathered-ashlar]
//                      [--other blackstone] [--gallery] [--headful] [--shots <dir>]
//   --gallery also shoots every masonry style on the same stretch of wall (gallery-<style>.png), for review.
//
// Needs the server and client running (Development API) and a registry with at least two masonry styles
// (`npm run build:drafts` in tools/assets to include new drafts). Exits non-zero on any failure.
import puppeteer from "puppeteer-core";
import { existsSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";

const args = Object.fromEntries(
  process.argv.slice(2).reduce((pairs, value, index, all) => {
    if (value.startsWith("--")) pairs.push([value.slice(2), all[index + 1]?.startsWith("--") ? true : all[index + 1] ?? true]);
    return pairs;
  }, []));
const client = args.client ?? "http://localhost:5216";
const api = args.api ?? "http://localhost:5072";
const surface = args.surface ?? "weathered-ashlar";
const other = args.other ?? "blackstone";
const shots = resolve(args.shots ?? "e2e-skins-shots");
mkdirSync(shots, { recursive: true });

const executablePath = ["C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"].find(existsSync);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const failures = [];
const problems = [];
let step = 0;
function check(condition, message) {
  console.log(`${condition ? "  ok  " : "  FAIL"} ${message}`);
  if (!condition) failures.push(message);
}

const username = `skins${Date.now().toString(36)}`;
const register = await fetch(`${api}/api/dev/test-user?username=${encodeURIComponent(username)}`, { method: "POST" });
if (!register.ok) throw new Error(`test user failed: ${register.status} ${await register.text()}`);
const auth = await register.json();

const browser = await puppeteer.launch({
  executablePath, headless: !args.headful, defaultViewport: { width: 1600, height: 960 },
  args: ["--window-size=1600,1080", "--ignore-certificate-errors"],
});
const page = await browser.newPage();
page.on("console", (m) => { if (m.type() === "error") problems.push(`console: ${m.text().slice(0, 400)}`); });
page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
await page.evaluateOnNewDocument((value) => localStorage.setItem("inkAndRealm.auth", value), JSON.stringify(auth));

const shot = async (name) => page.screenshot({ path: join(shots, `${String(++step).padStart(2, "0")}-${name}.png`) });
const clickText = async (selector, text) => {
  const handle = await page.waitForFunction((sel, t) => [...document.querySelectorAll(sel)].find((el) => el.textContent.includes(t) && !el.disabled), { timeout: 15000 }, selector, text);
  await handle.asElement().click();
  await sleep(300);
};
const editor = (fn, ...a) => page.evaluate(fn, ...a);
const settled = () => editor(() => window.inkAndRealmEditor.whenSettled(30000));
const at = (wx, wy) => editor((x, y) => {
  const e = window.inkAndRealmEditor;
  const p = e.camera.toScreen(x, y - e.scene.heightAt(x, y));
  const r = e.renderer.overlayCanvas.getBoundingClientRect();
  return { x: r.left + p.x, y: r.top + p.y };
}, wx, wy);
const key = async (k, mods = []) => {
  for (const m of mods) await page.keyboard.down(m);
  await page.keyboard.press(k);
  for (const m of mods.reverse()) await page.keyboard.up(m);
  await sleep(250);
};
const clickAt = async (p) => { await page.mouse.move(p.x, p.y); await sleep(30); await page.mouse.click(p.x, p.y); await sleep(250); };
const setValue = (selector, value) => page.$eval(selector, (el, v) => { el.value = v; el.dispatchEvent(new Event("change", { bubbles: true })); }, String(value));
const walls = () => editor(() => [...window.inkAndRealmEditor.scene.mirror.structures.values()]
  .map((s) => ({ id: s.id, style: s.style, data: JSON.parse(s.data) })));
const wallsAfter = async (before, ms = 8000) => {
  const sig = (list) => JSON.stringify(list);
  for (let t = 0; t < ms; t += 100) {
    const now = await walls();
    if (sig(now) !== sig(before)) { await settled(); return walls(); }
    await sleep(100);
  }
  return walls();
};
// Everything about the wall but its surface.
const geometry = (d) => JSON.stringify({ ...d, skin: undefined });
const saveChip = () => page.$eval(".save-chip-text", (el) => el.textContent.trim()).catch(() => null);
const waitSaved = async () => {
  for (let i = 0; i < 100; i++) { if ((await saveChip()) === "Saved") return true; await sleep(200); }
  return false;
};
// The share of pixels that differ between two screenshots of the same region (0..1).
const region = { x: 640, y: 380, width: 680, height: 400 }; // map only: right of the inspector, below the Layers panel
const grab = async () => (await page.screenshot({ clip: region, encoding: "base64" }));
const differ = (a, b) => editor(async (pa, pb) => {
  const load = async (b64) => createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
  const [ia, ib] = await Promise.all([load(pa), load(pb)]);
  const c = new OffscreenCanvas(ia.width, ia.height), x = c.getContext("2d");
  x.drawImage(ia, 0, 0);
  const da = x.getImageData(0, 0, ia.width, ia.height).data;
  x.clearRect(0, 0, ia.width, ia.height);
  x.drawImage(ib, 0, 0);
  const db = x.getImageData(0, 0, ia.width, ia.height).data;
  let n = 0;
  for (let i = 0; i < da.length; i += 4) if (Math.abs(da[i] - db[i]) + Math.abs(da[i + 1] - db[i + 1]) + Math.abs(da[i + 2] - db[i + 2]) > 24) n++;
  return n / (da.length / 4);
}, a, b);

try {
  console.log("New map");
  await page.goto(`${client}/my-maps`, { waitUntil: "load" });
  await clickText("button", "Create your first map");
  await page.waitForSelector("#new-map-name");
  await page.type("#new-map-name", "E2E Wall Surfaces");
  await clickText("button", "Create map");
  await page.waitForFunction(() => location.pathname.startsWith("/editor/"), { timeout: 20000 });
  const mapId = page.url().split("/editor/")[1];
  await page.waitForFunction(() => window.inkAndRealmEditor?.scene?.settings, { timeout: 30000 });
  await settled();
  const masonry = await editor(() => Object.keys(window.inkAndRealmEditor.registry.raw?.types?.masonry?.styles ?? {}));
  check(masonry.includes(surface) && masonry.includes(other), `the registry has the masonry styles (${masonry.join(", ") || "none"})`);
  const { w, h } = await editor(() => ({ w: window.inkAndRealmEditor.scene.settings.width, h: window.inkAndRealmEditor.scene.settings.height }));
  const cx = w / 2, cy = h / 2;
  await editor((x, y) => window.inkAndRealmEditor.centerOn(x, y, 2.5), cx, cy);
  await settled();

  // ── A castle wall: four corners, round towers, then a gatehouse on the south run ──────────
  console.log("Castle");
  await page.mouse.move(800, 500);
  await key("w");
  await setValue(".tool-options-bar select[aria-label='Wall or fence style']", "castle-wall");
  await sleep(200);
  await setValue(".tool-options-bar select[aria-label='Towers at corners']", "tower-round");
  await sleep(300);
  const corners = [[-60, -40], [60, -40], [60, 40], [-60, 40]].map(([dx, dy]) => [cx + dx, cy + dy]);
  for (const [x, y] of corners) await clickAt(await at(x, y));
  await clickAt(await at(corners[0][0], corners[0][1]));
  let list = await wallsAfter([]);
  check(list.length === 1 && list[0].data.closed, "the castle wall is drawn and closed");
  await clickText(".structure-inspector button", "Gatehouse");
  await clickAt(await at(cx, cy + 40 - 3));
  list = await wallsAfter(list);
  await clickText(".structure-inspector button", "Gatehouse"); // done placing
  const original = list[0].data;
  check((original.nodes ?? []).some((n) => n?.k === "gatehouse"), "with a gatehouse on the south run");
  check(original.skin === undefined, "it starts with the style's drawn stonework (no surface asset)");

  // Close on the south front: gatehouse, wall and a tower, at about 14 px a meter.
  await editor((x, y) => window.inkAndRealmEditor.centerOn(x, y, 14), cx + 25, cy + 30);
  await settled();
  await sleep(500);
  await shot("drawn-stonework");
  const drawn = await grab();

  // ── The surface picker ─────────────────────────────────────────────────────────────────
  console.log("Surface");
  const options = await page.$$eval(".structure-skins .structure-skin-name", (els) => els.map((e) => e.textContent.trim()));
  check(options[0] === "Drawn" && options.length === 1 + masonry.length, `the inspector offers Drawn plus every masonry style (${options.join(", ")})`);
  const label = await editor((t, s) => window.inkAndRealmEditor.registry.raw.types[t].styles[s].displayName, "masonry", surface);
  await clickText(".structure-skins .structure-skin", label);
  list = await wallsAfter(list);
  let d = list[0].data;
  check(d.skin?.stone?.s === surface && d.skin.stone.v >= 1, `choosing ${label} puts it on the wall's stone, pinned to its version (${JSON.stringify(d.skin)})`);
  check(geometry(d) === geometry(original), "the wall's shape, size, towers and gates are exactly as they were");
  check(list[0].style === "castle-wall", "and it is still a castle wall");
  await settled();
  await sleep(800); // the texture image arrives, tiles redraw
  await settled();
  await shot(`surface-${surface}`);
  const skinned = await grab();
  const changed = await differ(drawn, skinned);
  check(changed > 0.05, `the wall looks different (${(changed * 100).toFixed(1)}% of the view changed)`);
  check(await page.$eval(".structure-skin.active .structure-skin-name", (e) => e.textContent.trim()) === label, "its swatch is marked as chosen");

  // A closer look at the texture on the wall, tower and gatehouse.
  await editor((x, y) => window.inkAndRealmEditor.centerOn(x, y, 40), cx + 6, cy + 34);
  await settled();
  await sleep(800);
  await settled();
  await shot(`surface-${surface}-close`);
  // And far away: flat tones of the texture's own colour, no shimmer.
  await editor((x, y) => window.inkAndRealmEditor.centerOn(x, y, 3), cx, cy);
  await settled();
  await shot(`surface-${surface}-far`);
  await editor((x, y) => window.inkAndRealmEditor.centerOn(x, y, 14), cx + 25, cy + 30);
  await settled();
  await sleep(500);

  // ── Another surface, undo, back to drawn ───────────────────────────────────────────────
  const otherLabel = await editor((t, s) => window.inkAndRealmEditor.registry.raw.types[t].styles[s].displayName, "masonry", other);
  await clickText(".structure-skins .structure-skin", otherLabel);
  list = await wallsAfter(list);
  d = list[0].data;
  check(d.skin?.stone?.s === other && geometry(d) === geometry(original), `${otherLabel} replaces it, shape unchanged`);
  await settled();
  await sleep(800);
  await settled();
  await shot(`surface-${other}`);
  check(await differ(skinned, await grab()) > 0.05, "and looks different again");

  // A gallery for review: every masonry style on the same stretch of wall, tower and gatehouse.
  if (args.gallery) {
    console.log("Gallery");
    await page.mouse.move(1590, 950); // no hover outline
    for (const style of masonry) {
      const name = await editor((t, s) => window.inkAndRealmEditor.registry.raw.types[t].styles[s].displayName, "masonry", style);
      await clickText(".structure-skins .structure-skin", name);
      list = await wallsAfter(list);
      await settled();
      await sleep(800);
      await settled();
      await page.screenshot({ path: join(shots, `gallery-${style}.png`), clip: { x: 640, y: 300, width: 940, height: 480 } });
    }
    await clickText(".structure-skins .structure-skin", "Drawn");
    list = await wallsAfter(list);
    await settled();
    await sleep(500);
    await page.screenshot({ path: join(shots, "gallery-drawn.png"), clip: { x: 640, y: 300, width: 940, height: 480 } });
    // Back where the checks below expect it: the first surface, then the other on top.
    for (const name of [label, otherLabel]) {
      await clickText(".structure-skins .structure-skin", name);
      list = await wallsAfter(list);
    }
  }

  await key("z", ["Control"]);
  list = await wallsAfter(list);
  check(list[0].data.skin?.stone?.s === surface, "Ctrl+Z goes back to the first surface");

  await clickText(".structure-skins .structure-skin", "Drawn");
  list = await wallsAfter(list);
  check(JSON.stringify(list[0].data) === JSON.stringify(original), "Drawn takes the surface off: the wall's data is exactly the original");
  await settled();
  await sleep(500);
  const back = await differ(drawn, await grab());
  check(back < 0.01, `and it looks exactly as before (${(back * 100).toFixed(2)}% differs)`);

  // ── Save and reload with a surface on ──────────────────────────────────────────────────
  console.log("Save and reload");
  await clickText(".structure-skins .structure-skin", label);
  list = await wallsAfter(list);
  await key("s", ["Control"]);
  check(await waitSaved(), "the map saves");
  const saved = await (await fetch(`${api}/api/maps/${mapId}`, { headers: { authorization: `Bearer ${auth.sessionToken}` } })).json().catch(() => null);
  const savedWall = saved?.structures?.[0] ?? saved?.document?.structures?.[0] ?? null;
  if (savedWall) check(JSON.parse(savedWall.data).skin?.stone?.s === surface, "the server stored the surface");
  await page.reload({ waitUntil: "load" });
  await page.waitForFunction(() => window.inkAndRealmEditor?.scene?.settings, { timeout: 30000 });
  await settled();
  const reloaded = await walls();
  check(reloaded.length === 1 && reloaded[0].data.skin?.stone?.s === surface && geometry(reloaded[0].data) === geometry(original), "after a reload the wall has the same shape and surface");
  await editor((x, y) => window.inkAndRealmEditor.centerOn(x, y, 14), cx + 25, cy + 30);
  await settled();
  await sleep(800);
  await settled();
  await shot("reloaded");
} catch (err) {
  failures.push(`error: ${err.message}`);
  console.error(err);
  await shot("error").catch(() => {});
} finally {
  await browser.close();
}

for (const p of problems) console.log(`  note ${p}`);
console.log(failures.length ? `\n${failures.length} FAILED` : "\nall passed");
console.log(`screenshots: ${shots}`);
process.exit(failures.length ? 1 : 0);
