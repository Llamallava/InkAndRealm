// Opens one page with the bench auth and reports what happened (for debugging bench.mjs, and for a
// quick look at a page: pass a screenshot path).
//   node debug.mjs <url> <token> <userId> [screenshot.png] [waitMs]
import puppeteer from "puppeteer-core";
const [url, token, user, shot, waitArg] = process.argv.slice(2);
const browser = await puppeteer.launch({ executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe", headless: true, defaultViewport: { width: 1600, height: 960 } });
const page = await browser.newPage();
page.on("console", (m) => console.log("console:", m.type(), m.text().slice(0, 300)));
page.on("pageerror", (e) => console.log("pageerror:", e.message));
page.on("requestfailed", (r) => console.log("requestfailed:", r.url(), r.failure()?.errorText));
await page.evaluateOnNewDocument((value) => localStorage.setItem("inkAndRealm.auth", value),
  JSON.stringify({ userId: Number(user), username: "benchmark", sessionToken: token }));
await page.goto(url, { waitUntil: "load" });
const settled = await page.evaluate(async (wait) => {
  const deadline = performance.now() + wait;
  while (!window.inkAndRealmEditor && performance.now() < deadline) await new Promise((r) => setTimeout(r, 100));
  if (!window.inkAndRealmEditor) return "no editor";
  return (await window.inkAndRealmEditor.whenSettled(Math.max(1000, deadline - performance.now()))) ? "settled" : "not settled";
}, Number(waitArg ?? 20000));
console.log("location:", page.url());
console.log("editor:", settled);
if (settled !== "no editor") console.log("stats:", JSON.stringify(await page.evaluate(() => window.inkAndRealmEditor.stats())));
if (shot) await page.screenshot({ path: shot });
await browser.close();
