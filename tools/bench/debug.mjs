// Opens one page with the bench auth and reports what happened (for debugging bench.mjs).
import puppeteer from "puppeteer-core";
const [url, token, user, shot] = process.argv.slice(2);
const browser = await puppeteer.launch({ executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe", headless: true, defaultViewport: { width: 1600, height: 960 } });
const page = await browser.newPage();
page.on("console", (m) => console.log("console:", m.type(), m.text().slice(0, 300)));
page.on("pageerror", (e) => console.log("pageerror:", e.message));
await page.evaluateOnNewDocument((value) => localStorage.setItem("inkAndRealm.auth", value),
  JSON.stringify({ userId: Number(user), username: "benchmark", sessionToken: token }));
await page.evaluateOnNewDocument(() => {
  window.__dbg = { sets: 0, draws: 0, sizes: [] };
  let demo;
  Object.defineProperty(window, "inkAndRealmDemo", {
    configurable: true, get: () => demo,
    set: (v) => {
      demo = v; window.__dbg.sets++;
      const o = v.drawMap;
      v.drawMap = function (...a) { window.__dbg.draws++; window.__dbg.sizes.push(Object.entries(a[1] ?? {}).filter(([, x]) => Array.isArray(x)).map(([k, x]) => k + ":" + x.length).join(",")); return o.apply(this, a); };
    },
  });
});
await page.goto(url, { waitUntil: "load" });
await new Promise((r) => setTimeout(r, 15000));
console.log("location:", page.url());
console.log("demo:", await page.evaluate(() => typeof window.inkAndRealmDemo));
console.log("dbg:", JSON.stringify(await page.evaluate(() => ({ ...window.__dbg, sizes: window.__dbg.sizes.slice(0, 3) }))));
if (shot) await page.screenshot({ path: shot });
await browser.close();
