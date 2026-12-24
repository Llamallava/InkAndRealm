// End-to-end walk through the Walls & fences tool in the locally installed Chrome: a fresh user makes a
// map and, with the real mouse and keyboard, draws a castle with towers, reshapes it, puts a
// gatehouse in it, draws a town wall, a palisade ring and a fence of an exact length, edits one in the
// inspector, then checks what the server saved and that a reload shows the same walls.
//
//   node e2e-walls.mjs [--client http://localhost:5216] [--api http://localhost:5072] [--headful] [--shots <dir>]
//
// Needs the server and client running (Development environment). Exits non-zero on any failure.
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
const shots = resolve(args.shots ?? "e2e-walls-shots");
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

const username = `walls${Date.now().toString(36)}`;
const register = await fetch(`${api}/api/dev/test-user?username=${encodeURIComponent(username)}`, { method: "POST" });
if (!register.ok) throw new Error(`test user failed: ${register.status} ${await register.text()}`);
const auth = await register.json();
const apiGet = async (path) => {
  const r = await fetch(`${api}${path}`, { headers: { authorization: `Bearer ${auth.sessionToken}` } });
  return r.ok ? r.json() : { status: r.status };
};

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
const clickAt = async (p, button = "left") => { await page.mouse.move(p.x, p.y); await sleep(30); await page.mouse.click(p.x, p.y, { button }); await sleep(250); };
const drag = async (from, to, steps = 12) => {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  for (let i = 1; i <= steps; i++) { await page.mouse.move(from.x + ((to.x - from.x) * i) / steps, from.y + ((to.y - from.y) * i) / steps); await sleep(16); }
  await page.mouse.up();
  await sleep(400);
};
const setValue = (selector, value) => page.$eval(selector, (el, v) => { el.value = v; el.dispatchEvent(new Event("change", { bubbles: true })); }, String(value));
// The walls, as the canvas's copy of the document has them.
const walls = () => editor(() => [...window.inkAndRealmEditor.scene.mirror.structures.values()]
  .map((s) => ({ id: s.id, style: s.style, data: JSON.parse(s.data) }))
  .sort((a, b) => (a.id < b.id ? -1 : 1)));
const wallsAfter = async (before, ms = 8000) => {
  const sig = (list) => JSON.stringify(list);
  for (let t = 0; t < ms; t += 100) {
    const now = await walls();
    if (sig(now) !== sig(before)) { await settled(); return walls(); }
    await sleep(100);
  }
  return walls();
};
const length = (d) => {
  let L = 0;
  const n = d.pts.length / 2;
  const segs = d.closed ? n : n - 1;
  for (let s = 0; s < segs; s++) {
    const j = (s + 1) % n;
    const c = Math.hypot(d.pts[j * 2] - d.pts[s * 2], d.pts[j * 2 + 1] - d.pts[s * 2 + 1]);
    const b = d.bulge?.[s] ?? 0;
    L += b === 0 ? c : (c * (1 + b * b)) / (4 * Math.abs(b)) * 4 * Math.atan(Math.abs(b));
  }
  return L;
};
const nodes = (d, kind) => (d.nodes ?? []).filter((n) => n && (!kind || n.k === kind)).length;
const saveChip = () => page.$eval(".save-chip-text", (el) => el.textContent.trim()).catch(() => null);
const waitSaved = async () => {
  for (let i = 0; i < 100; i++) { if ((await saveChip()) === "Saved") return true; await sleep(200); }
  return false;
};

try {
  console.log("New map");
  await page.goto(`${client}/my-maps`, { waitUntil: "load" });
  await clickText("button", "Create your first map");
  await page.waitForSelector("#new-map-name");
  await page.type("#new-map-name", "E2E Walls");
  await clickText("button", "Create map");
  await page.waitForFunction(() => location.pathname.startsWith("/editor/"), { timeout: 20000 });
  const mapId = page.url().split("/editor/")[1];
  await page.waitForFunction(() => window.inkAndRealmEditor?.scene?.settings, { timeout: 30000 });
  await settled();
  check(await editor(() => window.inkAndRealmEditor.scene.settings.units) === "Imperial", "a new map is in feet and miles");
  // The walls below are checked in true meters: switch this map to meters in Map settings.
  await page.click('.map-ribbon-tab[title^="Map settings"]');
  await page.waitForSelector("#ms-units");
  await page.select("#ms-units", "Metric");
  check(await page.waitForFunction(() => window.inkAndRealmEditor.scene.settings.units === "Metric", { timeout: 10000 }).then(() => true, () => false)
    && await page.$eval("label[for=ms-width]", (el) => el.textContent.includes("(m)")), "Map settings switches it to meters");
  await page.click(".map-settings-modal .dialog-close");
  await settled();
  const { w, h } = await editor(() => ({ w: window.inkAndRealmEditor.scene.settings.width, h: window.inkAndRealmEditor.scene.settings.height }));
  const cx = w / 2, cy = h / 2;
  // About 2.5 px a meter: a 150 m castle fills a good part of the screen.
  await editor((x, y) => window.inkAndRealmEditor.centerOn(x, y, 2.5), cx, cy);
  await settled();

  // ── A castle: five corners clicked, closed on the first, round towers at the corners ──────
  console.log("Castle");
  await page.mouse.move(800, 500);
  await key("w");
  check(!!(await page.$(".tool-options-bar select[aria-label='Wall or fence style']")), "W opens the Walls & fences tool");
  await setValue(".tool-options-bar select[aria-label='Wall or fence style']", "castle-wall");
  await sleep(200);
  await setValue(".tool-options-bar select[aria-label='Towers at corners']", "tower-round");
  await sleep(300);
  const castle = [[-70, -50], [60, -60], [80, 30], [10, 70], [-75, 35]].map(([dx, dy]) => [cx + dx, cy + dy]);
  for (const [x, y] of castle) await clickAt(await at(x, y));
  await page.mouse.move((await at(castle[0][0] + 1, castle[0][1])).x, (await at(castle[0][0], castle[0][1])).y);
  await sleep(150);
  await shot("castle-drawing");
  await clickAt(await at(castle[0][0], castle[0][1]));
  let list = await wallsAfter([]);
  check(list.length === 1, `clicking the first corner closes and saves the castle (${list.length})`);
  const castleWall = list[0];
  check(castleWall?.data.closed === true && castleWall.data.pts.length === 10, `it is a closed ring of five corners (${castleWall?.data.pts.length / 2})`);
  check(nodes(castleWall?.data ?? {}, "tower-round") === 5, `with a round tower at each corner (${nodes(castleWall?.data ?? {}, "tower-round")})`);
  check(Math.abs(castleWall?.data.h - 10) < 1e-3 && Math.abs(castleWall?.data.t - 2.5) < 1e-3, `at the style's true size (${castleWall?.data.h} m high, ${castleWall?.data.t} m thick)`);
  check(!!(await page.$(".structure-inspector")), "the new castle is selected, its inspector open");
  await settled();
  await shot("castle");

  // ── Drag a corner 20 m east ──────────────────────────────────────────────────────────────
  console.log("Reshape");
  const [vx, vy] = [castleWall.data.pts[4], castleWall.data.pts[5]];
  await drag(await at(vx, vy), await at(vx + 20, vy));
  list = await wallsAfter(list);
  const moved = list[0].data;
  check(Math.abs(moved.pts[4] - (vx + 20)) < 0.6 && Math.abs(moved.pts[5] - vy) < 0.6, `dragging a corner moves it (${(moved.pts[4] - vx).toFixed(2)} m)`);

  // Alt-drag the north run's midpoint outward: it curves.
  const [ax, ay, bx, by] = [moved.pts[0], moved.pts[1], moved.pts[2], moved.pts[3]];
  await page.keyboard.down("Alt");
  await drag(await at((ax + bx) / 2, (ay + by) / 2), await at((ax + bx) / 2 + 2, (ay + by) / 2 - 18));
  await page.keyboard.up("Alt");
  list = await wallsAfter(list);
  check(Math.abs(list[0].data.bulge?.[0] ?? 0) > 0.1, `Alt-dragging a midpoint curves the run (bulge ${list[0].data.bulge?.[0]?.toFixed(3)})`);
  check(list[0].data.pts.length === 10, "without adding a corner");

  // ── A gatehouse on the south run ─────────────────────────────────────────────────────────
  console.log("Gatehouse");
  check(!(await page.$(".tool-options-bar")), "while a wall is open, its inspector replaces the tool's options");
  await clickText(".structure-inspector button", "Gatehouse");
  const d = list[0].data;
  const [sx, sy] = [(d.pts[6] + d.pts[8]) / 2, (d.pts[7] + d.pts[9]) / 2]; // corners 4 → 5
  await clickAt(await at(sx, sy - 3)); // on the wall's face, a little up
  list = await wallsAfter(list);
  check(nodes(list[0].data, "gatehouse") === 1 && list[0].data.pts.length === 12, `clicking the wall puts a gatehouse there (${nodes(list[0].data, "gatehouse")} gatehouses, ${list[0].data.pts.length / 2} corners)`);
  await settled();
  await editor((x, y) => window.inkAndRealmEditor.centerOn(x, y, 12), sx, sy);
  await settled();
  await shot("gatehouse-close");
  await key("z", ["Control"]);
  list = await wallsAfter(list);
  check(nodes(list[0].data, "gatehouse") === 0, "Ctrl+Z takes the gatehouse away");
  await key("y", ["Control"]);
  list = await wallsAfter(list);
  check(nodes(list[0].data, "gatehouse") === 1, "Ctrl+Y puts it back");
  await clickText(".structure-inspector button", "Gatehouse"); // done placing

  // ── Inspector: height 12 m ───────────────────────────────────────────────────────────────
  console.log("Inspector");
  await setValue("#structure-height", 12);
  list = await wallsAfter(list);
  check(Math.abs(list[0].data.h - 12) < 1e-3, `the inspector sets the height (${list[0].data.h} m)`);
  await editor((x, y) => window.inkAndRealmEditor.centerOn(x, y, 4), cx, cy + 40);
  await settled();
  await shot("castle-after-edits");

  // ── A town wall rectangle and a palisade ring ─────────────────────────────────────────────
  console.log("Rectangle and circle");
  await key("Escape");
  check(!!(await page.$(".tool-options-bar")), "Escape lets the wall go and the tool's options come back");
  await editor((x, y) => window.inkAndRealmEditor.centerOn(x, y, 1.6), cx + 50, cy + 160);
  await settled();
  await setValue(".tool-options-bar select[aria-label='Wall or fence style']", "town-wall");
  await sleep(300);
  await clickText(".tool-options-bar .map-ribbon-segment", "Rectangle");
  await drag(await at(cx + 130, cy + 120), await at(cx + 260, cy + 210));
  list = await wallsAfter(list);
  const town = list.find((s) => s.style === "town-wall");
  check(!!town && town.data.closed && town.data.pts.length === 8, `dragging a rectangle makes a closed town wall (${town?.data.pts.length / 2} corners)`);
  check(!!town && Math.abs(length(town.data) - 2 * (130 + 90)) < 2, `its length is true to the drag (${town ? length(town.data).toFixed(1) : "?"} m)`);

  await key("Escape");
  await setValue(".tool-options-bar select[aria-label='Wall or fence style']", "palisade");
  await sleep(300);
  await clickText(".tool-options-bar .map-ribbon-segment", "Circle");
  await drag(await at(cx - 200, cy + 170), await at(cx - 200 + 40, cy + 170));
  list = await wallsAfter(list);
  const ring = list.find((s) => s.style === "palisade");
  check(!!ring && ring.data.closed && Math.abs(length(ring.data) - 2 * Math.PI * 40) < 1, `dragging a circle makes a round palisade (${ring ? length(ring.data).toFixed(1) : "?"} m, ${ring?.data.pts.length / 2} arcs)`);
  await settled();
  await shot("town-and-palisade");

  // ── A picket fence exactly 30 m long, typed ──────────────────────────────────────────────
  console.log("Typed length");
  await key("Escape");
  await setValue(".tool-options-bar select[aria-label='Wall or fence style']", "picket-fence");
  await sleep(300);
  await clickText(".tool-options-bar .map-ribbon-segment", "Line");
  await editor((x, y) => window.inkAndRealmEditor.centerOn(x, y, 14), cx - 200, cy - 200);
  await settled();
  await clickAt(await at(cx - 215, cy - 200));
  await page.mouse.move((await at(cx - 190, cy - 200)).x, (await at(cx - 190, cy - 200)).y);
  await sleep(100);
  await page.keyboard.type("30");
  await shot("fence-typing");
  await key("Enter"); // places the corner 30 m on
  await key("Enter"); // ends the fence
  list = await wallsAfter(list);
  const fence = list.find((s) => s.style === "picket-fence");
  check(!!fence && Math.abs(length(fence.data) - 30) < 0.01, `typing 30 then Enter makes it exactly 30 m (${fence ? length(fence.data).toFixed(3) : "?"} m)`);
  check(!!fence && Math.abs(fence.data.h - 1.05) < 0.01, `a picket fence is hip high (${fence?.data.h} m)`);
  await settled();
  await shot("fence-close");

  // ── Extend it from its end, take a corner out, move it, choose a run ─────────────────────
  console.log("Extend, delete a corner, move, run");
  const end = { x: fence.data.pts[2], y: fence.data.pts[3] };
  const endS = await at(end.x, end.y), startS = await at(fence.data.pts[0], fence.data.pts[1]);
  const dl = Math.hypot(endS.x - startS.x, endS.y - startS.y);
  await clickAt({ x: endS.x + ((endS.x - startS.x) / dl) * 22, y: endS.y + ((endS.y - startS.y) / dl) * 22 }); // the "+" past the end
  await clickAt(await at(end.x, end.y + 10));      // a corner 10 m south
  await key("Enter");
  list = await wallsAfter(list);
  let f = list.find((s) => s.id === fence.id).data;
  check(f.pts.length === 6 && Math.abs(length(f) - 40) < 0.6, `clicking a fence's end extends it (${f.pts.length / 2} corners, ${length(f).toFixed(2)} m)`);
  await page.mouse.click((await at(f.pts[2], f.pts[3])).x, (await at(f.pts[2], f.pts[3])).y, { count: 2, delay: 40 });
  await sleep(400);
  list = await wallsAfter(list);
  f = list.find((s) => s.id === fence.id).data;
  check(f.pts.length === 4, `double-clicking a corner takes it out (${f.pts.length / 2} corners)`);
  const before = f.pts.slice();
  const mid = { x: (f.pts[0] + f.pts[2]) / 2, y: (f.pts[1] + f.pts[3]) / 2 };
  const along = { x: mid.x + (f.pts[2] - f.pts[0]) * 0.2, y: mid.y + (f.pts[3] - f.pts[1]) * 0.2 }; // off the midpoint handle
  await drag(await at(along.x, along.y), await at(along.x + 3, along.y + 4));
  list = await wallsAfter(list);
  f = list.find((s) => s.id === fence.id).data;
  check(f.pts.every((v, i) => Math.abs(v - before[i] - (i % 2 ? 4 : 3)) < 0.3), `dragging the fence moves all of it (${(f.pts[0] - before[0]).toFixed(2)}, ${(f.pts[1] - before[1]).toFixed(2)})`);
  const run = { x: f.pts[0] + (f.pts[2] - f.pts[0]) * 0.3, y: f.pts[1] + (f.pts[3] - f.pts[1]) * 0.3 };
  await clickAt(await at(run.x, run.y));
  const runLabel = await page.$eval(".structure-selected .elevation-label", (el) => el.textContent).catch(() => "");
  check(runLabel.includes("Run 1 of 1"), `clicking the fence chooses its run (${runLabel.trim()})`);
  await page.click("#structure-gap");
  list = await wallsAfter(list);
  check(list.find((s) => s.id === fence.id).data.segs?.[0]?.gap === true, "Gap leaves the run open");
  await key("z", ["Control"]);
  list = await wallsAfter(list);

  // ── Select tool picks walls ──────────────────────────────────────────────────────────────
  console.log("Select");
  await key("Escape");
  await key("v");
  await editor((x, y) => window.inkAndRealmEditor.centerOn(x, y, 2.5), cx, cy);
  await settled();
  const southFace = await at(cx - 30, cy + 55 - 6);
  await clickAt(await at((castle[3][0] + castle[4][0]) / 2, (castle[3][1] + castle[4][1]) / 2 - 4));
  check(!!(await page.$(".structure-inspector")), "the Select tool selects a wall and shows its inspector");
  void southFace;
  await shot("select-wall");

  // ── Save, server, reload ─────────────────────────────────────────────────────────────────
  console.log("Save and reload");
  await page.mouse.move(800, 500);
  await key("s", ["Control"]);
  check(await waitSaved(), `save chip says Saved (${await saveChip()})`);
  const local = await walls();
  const snap = await apiGet(`/api/maps/${mapId}`);
  const server = (snap.structures ?? []).map((s) => ({ id: s.id, style: s.style, data: JSON.parse(s.data) })).sort((a, b) => (a.id < b.id ? -1 : 1));
  check(server.length === 4 && JSON.stringify(server) === JSON.stringify(local), `the server has the same four walls (${server.length})`);
  await page.reload({ waitUntil: "load" });
  await page.waitForFunction(() => window.inkAndRealmEditor?.scene?.settings, { timeout: 30000 });
  await settled();
  check(JSON.stringify(await walls()) === JSON.stringify(local), "reload shows the same walls");
  await editor((x, y) => window.inkAndRealmEditor.centerOn(x, y, 1.2), cx, cy + 40);
  await settled();
  await shot("reloaded");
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
console.log(failures.length === 0 && problems.length === 0 ? "\nE2E WALLS PASSED" : `\nE2E WALLS FAILED: ${failures.length} check(s), ${problems.length} console problem(s)`);
console.log(`Screenshots: ${shots}`);
process.exit(failures.length === 0 && problems.length === 0 ? 0 : 1);
