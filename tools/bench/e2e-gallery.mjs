// End-to-end check of gallery pictures and account deletion in the locally installed Chrome: a fresh
// user publishes a map from the editor, and Explore must show its stored picture without downloading
// the map. Once the map changes, the old picture must no longer be served (it could show something
// the author has since hidden) until My Maps draws a new one. Then the user deletes the account from
// the settings page, which must take the map, its picture and the session with it.
//
//   node e2e-gallery.mjs [--client http://localhost:5216] [--api http://localhost:5072] [--headful] [--shots <dir>]
//
// Needs the server and client running (Development API). It uses up the gallery rate limit for a
// minute, so run it on its own. Exits non-zero on any failure.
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
const shots = resolve(args.shots ?? "e2e-shots/gallery");
mkdirSync(shots, { recursive: true });

const executablePath = ["C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"].find(existsSync);
const failures = [];
const problems = [];
let step = 0;
function check(condition, message) {
  console.log(`${condition ? "  ok  " : "  FAIL"} ${message}`);
  if (!condition) failures.push(message);
}

const username = `gallery${Date.now().toString(36)}`;
const password = "dev-password-123"; // the default of api/dev/test-user
const register = await fetch(`${api}/api/dev/test-user?username=${username}`, { method: "POST" });
if (!register.ok) throw new Error(`test user failed: ${register.status} ${await register.text()}`);
const auth = await register.json();
const headers = { authorization: `Bearer ${auth.sessionToken}`, "content-type": "application/json" };
const call = (path, method = "GET", body) => fetch(`${api}${path}`, { method, headers, body: body && JSON.stringify(body) });
const listed = async (id) => (await (await fetch(`${api}/api/gallery`)).json()).find((m) => m.id === id);

const name = `Gallery ${username}`;
const map = await (await call("/api/maps", "POST", { name, baseIsLand: true })).json();

const browser = await puppeteer.launch({
  executablePath, headless: !args.headful, defaultViewport: { width: 1400, height: 900 },
  args: ["--window-size=1400,1020", "--ignore-certificate-errors"],
});
const page = await browser.newPage();
let expected = null; // the browser logs the refusals this script provokes, such as "404"
page.on("console", (m) => { if (m.type() === "error" && !(expected && m.text().includes(expected))) problems.push(`console: ${m.text().slice(0, 400)}`); });
page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
let downloads = 0; // whole-map downloads from the gallery
page.on("request", (r) => { if (r.method() === "GET" && r.url().endsWith(`/api/gallery/${map.id}`)) downloads++; });
await page.evaluateOnNewDocument((value) => localStorage.setItem("inkAndRealm.auth", value), JSON.stringify(auth));

const shot = async (n) => page.screenshot({ path: join(shots, `${String(++step).padStart(2, "0")}-${n}.png`) });
// Found and clicked in one go: the ribbon re-renders while the editor starts.
const clickText = (selector, text) => page.waitForFunction((sel, t) => {
  const el = [...document.querySelectorAll(sel)].find((e) => e.textContent.includes(t) && !e.disabled);
  el?.click();
  return !!el;
}, { timeout: 15000 }, selector, text);
const uploaded = () => page.waitForResponse((r) => r.request().method() === "PUT" && r.url().includes(`/api/maps/${map.id}/thumbnail`), { timeout: 30000 });
// The card in Explore: how it is drawn, once it shows.
const card = async () => {
  downloads = 0;
  await page.goto(`${client}/explore`, { waitUntil: "load" });
  await page.waitForFunction((id) => document.getElementById(id)?.closest(".realm-card-media")?.classList.contains("is-ready"), { timeout: 30000 }, `explore-thumb-${map.id}`);
  return page.$eval(`#explore-thumb-${map.id}`, (el) => ({ tag: el.tagName, width: el.naturalWidth, height: el.naturalHeight }));
};

try {
  console.log("Publish");
  await page.goto(`${client}/editor/${map.id}`, { waitUntil: "load" });
  await page.waitForFunction(() => window.inkAndRealmEditor?.scene?.settings, { timeout: 60000 });
  await page.evaluate(() => window.inkAndRealmEditor.whenSettled(30000));
  await clickText(".map-ribbon-tab", "Share");
  const [put] = await Promise.all([uploaded(), clickText(".post-settings-modal button", "Publish")]);
  check(put.status() === 204, `publishing uploads a picture (${put.status()})`);
  const first = await listed(map.id);
  check(first?.thumbnailRevision > 0, `the gallery lists it with a picture (revision ${first?.thumbnailRevision})`);

  console.log("Explore");
  const picture = await card();
  check(picture.tag === "IMG" && picture.width === 1000 && picture.height === 600, `the card is the stored picture (${JSON.stringify(picture)})`);
  check(downloads === 0, `without downloading the map (${downloads} downloads)`);
  await shot("explore-picture");

  console.log("The map changes");
  const old = `${api}/api/gallery/${map.id}/thumbnail?v=${first.thumbnailRevision}`;
  check((await fetch(old)).status === 200, "the picture is served while it is current");
  await call(`/api/maps/${map.id}/rename`, "POST", { name: `${name} II` });
  check((await fetch(old)).status === 404, "the old picture is not served any more");
  const drawn = await card();
  check(drawn.tag === "CANVAS" && downloads === 1, `the card is drawn from the map instead (${drawn.tag}, ${downloads} download)`);
  const [again] = await Promise.all([uploaded(), page.goto(`${client}/my-maps`, { waitUntil: "load" })]);
  check(again.status() === 204, "My Maps draws a new picture");
  const renewed = await card();
  check(renewed.tag === "IMG" && downloads === 0, "Explore shows the new picture");

  console.log("A picture that disappears while Explore is open");
  expected = "404";
  await page.setCacheEnabled(false);
  await page.setRequestInterception(true);
  let refused = 0;
  const blockPicture = (r) => {
    if (!r.url().includes("/thumbnail")) return r.continue();
    refused++;
    return r.respond({ status: 404, headers: { "access-control-allow-origin": "*" } });
  };
  page.on("request", blockPicture);
  const fallback = await card();
  check(fallback.tag === "CANVAS" && refused > 0, `the card falls back to drawing the map (${fallback.tag}, ${refused} refused)`);
  page.off("request", blockPicture);
  await page.setRequestInterception(false);
  await page.setCacheEnabled(true);
  expected = null;

  console.log("Rate limit");
  const replies = await Promise.all(Array.from({ length: 40 }, () => call(`/api/gallery/${map.id}/like`, "POST", { like: true }).then((r) => r.status)));
  check(replies.includes(429) && replies.includes(200), `rapid likes are cut off (${replies.filter((s) => s === 429).length} of 40 refused)`);

  console.log("Delete the account");
  await page.goto(`${client}/account`, { waitUntil: "load" });
  await clickText("button", "Delete my account");
  await page.waitForSelector("#acct-delete-name");
  const forever = () => page.$$eval("button", (all) => all.find((b) => b.textContent.includes("Delete forever")).disabled);
  check(await forever(), "the button waits for the username");
  await page.type("#acct-delete-name", username);
  await page.type("#acct-delete-password", "wrong password");
  await page.keyboard.press("Tab"); // the field is read when it loses focus
  expected = "400";
  await clickText("button", "Delete forever");
  await page.waitForFunction(() => document.body.innerText.includes("Your password is incorrect."), { timeout: 10000 });
  check((await call("/api/auth/session")).status === 200, "a wrong password deletes nothing");
  await shot("delete-account");
  await page.$eval("#acct-delete-password", (el) => { el.value = ""; });
  await page.type("#acct-delete-password", password);
  await page.keyboard.press("Tab");
  await clickText("button", "Delete forever");
  await page.waitForFunction(() => location.pathname === "/", { timeout: 15000 });
  check(await page.evaluate(() => localStorage.getItem("inkAndRealm.auth")) === null, "signed out and back on the home page");
  check((await call("/api/auth/session")).status === 401, "the session is gone");
  check(!(await listed(map.id)), "the map left the gallery");
  check((await fetch(`${api}/api/gallery/${map.id}/thumbnail`)).status === 404, "and so did its picture");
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
console.log(failures.length === 0 && problems.length === 0 ? "\nGALLERY E2E PASSED" : `\nGALLERY E2E FAILED: ${failures.length} check(s), ${problems.length} console problem(s)`);
process.exit(failures.length === 0 && problems.length === 0 ? 0 : 1);
