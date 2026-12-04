// Scripted editor performance runs in the locally installed Chrome.
//
//   node bench.mjs --maps 4,5,6,7 --token <session token> --user <id> [--headful] [--route old|new]
//
// Needs the server (http://localhost:5072) and client (http://localhost:5216) running, ideally in
// Release, and benchmark maps from POST /api/dev/benchmark-map?objects=N (development only).
// For each map: initial load, a pan drag at the fitted view, a pan drag zoomed in, wheel zoom, and
// pointer hover. Reports frame rate, frame-time percentiles, long tasks and renderer calls.
import puppeteer from "puppeteer-core";
import { existsSync } from "node:fs";

const args = Object.fromEntries(
  process.argv.slice(2).reduce((pairs, value, index, all) => {
    if (value.startsWith("--")) pairs.push([value.slice(2), all[index + 1]?.startsWith("--") ? true : all[index + 1] ?? true]);
    return pairs;
  }, []));

const clientUrl = args.client ?? "http://localhost:5216";
const mapIds = String(args.maps ?? "").split(",").filter(Boolean);
const route = args.route ?? "old";
const chromePaths = [
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
];
const executablePath = args.chrome ?? chromePaths.find(existsSync);
if (!mapIds.length || !args.token) {
  console.error("usage: node bench.mjs --maps 4,5 --token <token> --user <id> [--username benchmark]");
  process.exit(1);
}

const auth = JSON.stringify({ userId: Number(args.user ?? 0), username: args.username ?? "benchmark", sessionToken: args.token });
const width = 1600, height = 960;

const browser = await puppeteer.launch({
  executablePath,
  headless: !args.headful,
  defaultViewport: { width, height },
  args: [`--window-size=${width},${height + 120}`, "--disable-background-timer-throttling", "--disable-renderer-backgrounding"],
  protocolTimeout: 600_000,
});

// Installed before any page script: wraps whichever renderer the page exposes and keeps stats.
const probe = () => {
  const stats = (window.__bench = { draws: [], longTasks: [], frames: [], recording: false, firstBigDraw: null, payloadBytes: 0 });
  const wrap = (holder, name) => {
    const original = holder[name];
    if (typeof original !== "function" || original.__wrapped) return;
    const wrapped = function (...a) {
      const start = performance.now();
      const result = original.apply(this, a);
      const end = performance.now();
      stats.draws.push(end - start);
      const state = a[1];
      if (stats.firstBigDraw === null && state && typeof state === "object"
          && Object.values(state).some((v) => Array.isArray(v) && v.length >= 500)) {
        stats.firstBigDraw = end;
        try { stats.payloadBytes = JSON.stringify(state).length; } catch { /* ignore */ }
      }
      return result;
    };
    wrapped.__wrapped = true;
    holder[name] = wrapped;
  };
  // Old editor (route old): one big drawMap per frame; the first with a full map ends the load.
  let demo;
  Object.defineProperty(window, "inkAndRealmDemo", {
    configurable: true,
    get: () => demo,
    set: (value) => { demo = value; wrap(demo, "drawMap"); },
  });
  // New editor (route new): drawMap composites cached tiles; the load ends when every visible tile
  // is drawn (whenSettled). Tile work happens in workers and is reported from editor.stats().
  let editor;
  Object.defineProperty(window, "inkAndRealmEditor", {
    configurable: true,
    get: () => editor,
    set: (value) => {
      editor = value;
      if (!editor || editor.__benched) return;
      editor.__benched = true;
      const renderer = editor.renderer;
      const draw = renderer.drawMap;
      renderer.drawMap = function (...a) {
        const start = performance.now();
        const result = draw.apply(this, a);
        stats.draws.push(performance.now() - start);
        return result;
      };
      const load = editor.load;
      editor.load = function (bytes) {
        stats.payloadBytes = bytes?.length ?? 0;
        const result = load.call(this, bytes);
        this.whenSettled(600_000).then(() => { stats.firstBigDraw = performance.now(); });
        return result;
      };
    },
  });
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) stats.longTasks.push({ start: entry.startTime, duration: entry.duration });
  }).observe({ type: "longtask", buffered: true });
  let last = 0;
  const tick = (t) => {
    if (stats.recording && last) stats.frames.push(t - last);
    last = t;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
};

const percentile = (values, p) => {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))];
};
const round = (v) => Math.round(v * 10) / 10;

const tileStats = (page) => page.evaluate(() => {
  const e = window.inkAndRealmEditor;
  if (!e) return null;
  const s = e.stats();
  return { tiles: s.ground.delivered + s.objects.delivered, tileMs: s.ground.renderMs + s.objects.renderMs, tileMax: Math.max(s.ground.maxMs, s.objects.maxMs) };
});

async function measure(page, label, action) {
  await page.evaluate(() => {
    const s = window.__bench;
    s.frames.length = 0; s.draws.length = 0; s.longTasks.length = 0; s.recording = true; s.t0 = performance.now();
    const e = window.inkAndRealmEditor;
    if (e) { e.renderer.ground.stats.maxMs = 0; e.renderer.objects.stats.maxMs = 0; }
  });
  const tilesBefore = await tileStats(page);
  const started = Date.now();
  await action();
  // Let queued work drain so a lagging renderer is charged for it (new editor: until every
  // visible tile is current).
  const settleStart = Date.now();
  await page.evaluate(() => window.inkAndRealmEditor?.whenSettled(600_000));
  const settleMs = Date.now() - settleStart;
  await page.evaluate(() => new Promise((resolve) => {
    let quiet = 0;
    const check = () => {
      const s = window.__bench;
      const n = s.draws.length;
      setTimeout(() => { quiet = s.draws.length === n ? quiet + 1 : 0; quiet >= 3 ? resolve() : check(); }, 100);
    };
    check();
  }));
  const wall = Date.now() - started;
  const s = await page.evaluate(() => {
    const s = window.__bench; s.recording = false;
    return { frames: s.frames.slice(), draws: s.draws.slice(), longTasks: s.longTasks.filter((l) => l.start >= s.t0) };
  });
  const frameTotal = s.frames.reduce((a, b) => a + b, 0);
  const tilesAfter = await tileStats(page);
  const tiles = tilesBefore && tilesAfter
    ? { tiles: tilesAfter.tiles - tilesBefore.tiles, tileMsAvg: round((tilesAfter.tileMs - tilesBefore.tileMs) / Math.max(1, tilesAfter.tiles - tilesBefore.tiles)), tileMax: round(tilesAfter.tileMax), settleMs }
    : {};
  return {
    scenario: label,
    wallMs: wall,
    fps: round(frameTotal ? (s.frames.length * 1000) / frameTotal : 0),
    frameP50: round(percentile(s.frames, 0.5)),
    frameP95: round(percentile(s.frames, 0.95)),
    frameMax: round(Math.max(0, ...s.frames)),
    longTasks: s.longTasks.length,
    longestTask: round(Math.max(0, ...s.longTasks.map((l) => l.duration))),
    draws: s.draws.length,
    drawP50: round(percentile(s.draws, 0.5)),
    drawMax: round(Math.max(0, ...s.draws)),
    ...tiles,
  };
}

async function drag(page, x0, y0, dx, dy, ms) {
  await page.mouse.move(x0, y0);
  await page.mouse.down();
  const steps = Math.round(ms / 16);
  const start = Date.now();
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    await page.mouse.move(x0 + dx * Math.sin(t * Math.PI * 2) * 0.5 + dx * t * 0.5, y0 + dy * t);
    const due = start + i * 16;
    const wait = due - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  }
  await page.mouse.up();
}

async function hover(page, x0, y0, ms) {
  const steps = Math.round(ms / 16);
  const start = Date.now();
  for (let i = 1; i <= steps; i++) {
    await page.mouse.move(x0 + Math.cos(i / 10) * 200, y0 + Math.sin(i / 10) * 120);
    const wait = start + i * 16 - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  }
}

const results = [];
for (const id of mapIds) {
  const page = await browser.newPage();
  await page.evaluateOnNewDocument(probe);
  await page.evaluateOnNewDocument((value) => localStorage.setItem("inkAndRealm.auth", value), auth);
  const path = route === "old" ? `/map-demo/${id}` : `/editor/${id}`;
  const navStart = Date.now();
  await page.goto(clientUrl + path, { waitUntil: "load" });
  await page.waitForFunction(() => window.__bench.firstBigDraw !== null, { timeout: 600_000, polling: 100 });
  const load = await page.evaluate(() => ({ firstDraw: window.__bench.firstBigDraw, payload: window.__bench.payloadBytes }));
  const loadMs = Math.round(load.firstDraw + (await page.evaluate(() => performance.timeOrigin)) - navStart);
  // Warm load: same page again with the browser cache filled (download excluded).
  await page.evaluate(() => { window.__bench.firstBigDraw = null; });
  const warmStart = Date.now();
  await page.reload({ waitUntil: "load" });
  await page.waitForFunction(() => window.__bench && window.__bench.firstBigDraw !== null, { timeout: 600_000, polling: 100 });
  const warmMs = Math.round((await page.evaluate(() => window.__bench.firstBigDraw + performance.timeOrigin)) - warmStart);
  await new Promise((r) => setTimeout(r, 1500));

  const canvas = await page.$("canvas");
  const box = await canvas.boundingBox();
  const cx = box.x + box.width / 2, cy = box.y + box.height / 2;

  const row = { map: id, loadMs, warmMs, payloadKB: Math.round(load.payload / 1024) };
  const scenarios = [];
  scenarios.push(await measure(page, "pan (fit)", () => drag(page, cx - 200, cy, 400, 150, 3000)));
  scenarios.push(await measure(page, "hover", () => hover(page, cx, cy, 2000)));
  scenarios.push(await measure(page, "zoom in x8 (wheel)", async () => {
    await page.mouse.move(cx, cy);
    for (let i = 0; i < 12; i++) { await page.mouse.wheel({ deltaY: -120 }); await new Promise((r) => setTimeout(r, 30)); }
  }));
  scenarios.push(await measure(page, "pan (zoomed in)", () => drag(page, cx - 200, cy, 400, 150, 3000)));
  // The scatter brush ("b") in both editors: the old one redrew the whole map per pointer move.
  await page.keyboard.press("Escape");
  await page.keyboard.press("b");
  await new Promise((r) => setTimeout(r, 300));
  scenarios.push(await measure(page, "brush hover", () => hover(page, cx, cy, 2000)));
  results.push({ ...row, scenarios });
  console.log(JSON.stringify({ ...row, scenarios }, null, 1));
  await page.close();
}

await browser.close();
const tileColumns = route !== "old";
console.log(`\n| Map | Load ms (cold) | Load ms (warm) | Payload KB | Scenario | FPS | p50 ms | p95 ms | max ms | long tasks | longest ms | draws | draw p50 ms | draw max ms | wall ms |${tileColumns ? " tiles | tile avg ms | tile max ms | settle ms |" : ""}`);
console.log(`|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|${tileColumns ? "---|---|---|---|" : ""}`);
for (const r of results) {
  for (const s of r.scenarios) {
    const extra = tileColumns ? ` ${s.tiles ?? ""} | ${s.tileMsAvg ?? ""} | ${s.tileMax ?? ""} | ${s.settleMs ?? ""} |` : "";
    console.log(`| ${r.map} | ${r.loadMs} | ${r.warmMs} | ${r.payloadKB} | ${s.scenario} | ${s.fps} | ${s.frameP50} | ${s.frameP95} | ${s.frameMax} | ${s.longTasks} | ${s.longestTask} | ${s.draws} | ${s.drawP50} | ${s.drawMax} | ${s.wallMs} |${extra}`);
  }
}
