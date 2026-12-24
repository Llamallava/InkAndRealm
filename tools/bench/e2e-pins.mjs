// End-to-end check of pins and notes in the locally installed Chrome: a GM drops a pin with the N key,
// names it and writes a note for players and one for themselves, then drags it somewhere else. A
// visitor opens the player link, clicks the pin and reads the players' note; the GM's note must never
// reach their browser.
//
//   node e2e-pins.mjs [--client http://localhost:5216] [--api http://localhost:5072] [--headful] [--shots <dir>]
//
// Needs the server and client running (Development API). Exits non-zero on any failure.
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
const shots = resolve(args.shots ?? "e2e-shots/pins");
mkdirSync(shots, { recursive: true });

const executablePath = ["C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"].find(existsSync);
const failures = [];
const problems = [];
let step = 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function check(condition, message) {
  console.log(`${condition ? "  ok  " : "  FAIL"} ${message}`);
  if (!condition) failures.push(message);
}

const stamp = Date.now().toString(36);
const reply = await fetch(`${api}/api/dev/test-user?username=pins${stamp}`, { method: "POST" });
if (!reply.ok) throw new Error(`test user failed: ${reply.status} ${await reply.text()}`);
const auth = await reply.json();
const call = (path, method = "GET", body) => fetch(`${api}${path}`, {
  method, headers: { authorization: `Bearer ${auth.sessionToken}`, "content-type": "application/json" }, body: body && JSON.stringify(body),
});
const map = await (await call("/api/maps", "POST", { name: `Pins ${stamp}`, baseIsLand: true })).json();
const titles = async () => (await (await call(`/api/maps/${map.id}`)).json()).titles;

const PLAYER_NOTE = "The water smells of iron.";
const GM_NOTE = "SECRET mimic at the bottom";

const browser = await puppeteer.launch({
  executablePath, headless: !args.headful, defaultViewport: { width: 1400, height: 900 },
  args: ["--window-size=1400,1020", "--ignore-certificate-errors"],
});
async function open(who, withAuth) {
  const context = await browser.createBrowserContext();
  const page = await context.newPage();
  page.on("console", (m) => { if (m.type() === "error") problems.push(`${who} console: ${m.text().slice(0, 400)}`); });
  page.on("pageerror", (e) => problems.push(`${who} pageerror: ${e.message}`));
  if (withAuth) await page.evaluateOnNewDocument((value) => localStorage.setItem("inkAndRealm.auth", value), JSON.stringify(auth));
  return page;
}
const shot = async (page, n) => page.screenshot({ path: join(shots, `${String(++step).padStart(2, "0")}-${n}.png`) });
const ready = async (page) => {
  await page.waitForFunction(() => window.inkAndRealmEditor?.scene?.settings, { timeout: 60000 });
  await page.evaluate(() => window.inkAndRealmEditor.whenSettled(30000));
};
// A world point on screen (titles are drawn at their flat position).
const at = (page, wx, wy) => page.evaluate((x, y) => {
  const e = window.inkAndRealmEditor;
  const p = e.camera.toScreen(x, y);
  const r = e.renderer.overlayCanvas.getBoundingClientRect();
  return { x: r.left + p.x, y: r.top + p.y };
}, wx, wy);
const clickAt = async (page, p) => { await page.mouse.move(p.x, p.y); await sleep(40); await page.mouse.click(p.x, p.y); await sleep(300); };
// Polls the saved map until a test passes.
async function savedUntil(test, ms = 15000) {
  for (let t = 0; t < ms; t += 250) {
    const list = await titles();
    if (test(list)) return list;
    await sleep(250);
  }
  return titles();
}

try {
  // ── The GM drops a pin and writes on it ────────────────────────────────────────
  console.log("Drop a pin");
  const gm = await open("gm", true);
  await gm.goto(`${client}/editor/${map.id}`, { waitUntil: "load" });
  await ready(gm);
  const settings = await gm.evaluate(() => window.inkAndRealmEditor.scene.settings);
  const spot = { x: settings.width / 2, y: settings.height / 2 };
  await clickAt(gm, await at(gm, spot.x - 40, spot.y - 40)); // keyboard to the map
  await gm.keyboard.press("n");
  await sleep(300);
  await clickAt(gm, await at(gm, spot.x, spot.y));
  check(await gm.waitForSelector("#pfe-title-note", { timeout: 10000 }).then(() => true, () => false), "N picks the pin tool; a click drops a pin and opens it");
  check(await gm.$eval(".inspector-kicker", (el) => el.textContent.trim()) === "Pin", "the inspector calls it a pin");
  await gm.keyboard.type("Old well"); // the name is selected for typing
  await gm.keyboard.press("Enter");
  await gm.click("#pfe-title-note");
  await gm.keyboard.type(PLAYER_NOTE);
  await gm.click("#pfe-title-gm-note");
  await gm.keyboard.type(GM_NOTE);
  let saved = await savedUntil((l) => l.length === 1 && l[0].gmNote === GM_NOTE && l[0].note === PLAYER_NOTE);
  const pin = saved[0];
  check(pin?.pin === true && pin.name === "Old well" && pin.note === PLAYER_NOTE && pin.gmNote === GM_NOTE, `the pin and both notes are saved (${JSON.stringify(pin)})`);
  check(Math.abs(pin.x - spot.x) < 1 && Math.abs(pin.y - spot.y) < 1, "it stands where it was dropped");
  await shot(gm, "pin-inspector");

  // ── Moving it ──────────────────────────────────────────────────────────────────
  console.log("Drag it");
  await gm.click(".point-feature-editor-header .btn-primary"); // Done
  await gm.keyboard.press("v");
  await sleep(300);
  const from = await at(gm, pin.x, pin.y);
  from.y -= 15; // on the marker, above the tip
  const to = { x: from.x + 120, y: from.y + 60 };
  await gm.mouse.move(from.x, from.y);
  await gm.mouse.down();
  for (let i = 1; i <= 12; i++) { await gm.mouse.move(from.x + (to.x - from.x) * i / 12, from.y + (to.y - from.y) * i / 12); await sleep(16); }
  await gm.mouse.up();
  saved = await savedUntil((l) => l[0] && Math.abs(l[0].x - pin.x) > 1);
  const zoom = await gm.evaluate(() => window.inkAndRealmEditor.camera.zoom);
  const moved = saved[0];
  check(Math.abs(moved.x - pin.x - 120 / zoom) < 2 && Math.abs(moved.y - pin.y - 60 / zoom) < 2, `dragging the pin moves it (${(moved.x - pin.x).toFixed(1)}, ${(moved.y - pin.y).toFixed(1)} m)`);
  check(moved.gmNote === GM_NOTE && moved.note === PLAYER_NOTE, "and keeps its notes");
  await gm.keyboard.down("Control");
  await gm.keyboard.press("z");
  await gm.keyboard.up("Control");
  saved = await savedUntil((l) => l[0] && Math.abs(l[0].x - pin.x) < 0.01);
  check(Math.abs(saved[0].x - pin.x) < 0.01, "undo puts it back");
  await shot(gm, "pin-on-map");

  // ── A player reads it ──────────────────────────────────────────────────────────
  console.log("Player");
  const share = await (await call(`/api/maps/${map.id}/share/open`, "POST")).json();
  const visitor = await open("visitor", false);
  const received = visitor.waitForResponse((r) => r.url().includes("/api/shared/") && r.request().method() === "GET", { timeout: 30000 });
  await visitor.goto(`${client}/m/${share.shareCode}`, { waitUntil: "load" });
  const raw = await (await received).text();
  await ready(visitor);
  check(raw.includes(PLAYER_NOTE) && !raw.includes("SECRET"), "players are sent the players' note, never the GM's");
  check(await visitor.waitForFunction(() => document.body.innerText.includes("Click a pin"), { timeout: 10000 }).then(() => true, () => false), "the viewer tells players they can click pins");
  const marker = await at(visitor, pin.x, pin.y);
  marker.y -= 15;
  await clickAt(visitor, marker);
  check(await visitor.waitForFunction((t) => document.querySelector(".point-feature-editor-panel")?.innerText.includes(t), { timeout: 10000 }, PLAYER_NOTE).then(() => true, () => false),
    "clicking the pin shows its note");
  check(await visitor.$eval(".point-feature-editor-panel", (el) => el.innerText.includes("Old well") && !el.innerText.includes("SECRET")), "with its name and nothing secret");
  await shot(visitor, "player-reads-pin");
  await visitor.keyboard.press("Escape");
  check(await visitor.waitForFunction(() => !document.querySelector(".point-feature-editor-panel"), { timeout: 5000 }).then(() => true, () => false), "Escape closes it");
} catch (err) {
  failures.push(`exception: ${err.stack ?? err}`);
  console.log("  FAIL", err.stack ?? err);
  for (const context of browser.browserContexts()) for (const page of await context.pages()) await shot(page, "exception").catch(() => {});
} finally {
  await call(`/api/maps/${map.id}/delete`, "POST", { confirmName: map.name }).catch(() => {});
  await browser.close();
}

if (problems.length) {
  console.log("\nConsole problems:");
  for (const p of problems) console.log("  " + p);
}
console.log(failures.length === 0 && problems.length === 0 ? "\nPINS E2E PASSED" : `\nPINS E2E FAILED: ${failures.length} check(s), ${problems.length} console problem(s)`);
process.exit(failures.length === 0 && problems.length === 0 ? 0 : 1);
