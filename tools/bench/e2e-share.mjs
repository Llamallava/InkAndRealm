// End-to-end check of sharing with players in the locally installed Chrome, as three people: a GM, a
// player with an account, and a visitor without one. The GM marks a layer GM only (and still sees
// it), then shares the map by player link and by username; neither may ever receive that layer. Also
// turning the link off, on and replacing it, revealing the layer, leaving a map, and likes, which
// need an account and count once.
//
//   node e2e-share.mjs [--client http://localhost:5216] [--api http://localhost:5072] [--headful] [--shots <dir>]
//
// Needs the server and client running (Development API). Exits non-zero on any failure.
import puppeteer from "puppeteer-core";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";

const args = Object.fromEntries(
  process.argv.slice(2).reduce((pairs, value, index, all) => {
    if (value.startsWith("--")) pairs.push([value.slice(2), all[index + 1]?.startsWith("--") ? true : all[index + 1] ?? true]);
    return pairs;
  }, []));
const client = args.client ?? "http://localhost:5216";
const api = args.api ?? "http://localhost:5072";
const shots = resolve(args.shots ?? "e2e-shots/share");
mkdirSync(shots, { recursive: true });

const executablePath = ["C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"].find(existsSync);
const failures = [];
const problems = [];
let expected = null; // the browser logs the refusals this script provokes, such as "404"
let step = 0;
function check(condition, message) {
  console.log(`${condition ? "  ok  " : "  FAIL"} ${message}`);
  if (!condition) failures.push(message);
}

// ── People ─────────────────────────────────────────────────────────────────────
const stamp = Date.now().toString(36);
async function person(prefix) {
  const reply = await fetch(`${api}/api/dev/test-user?username=${prefix}${stamp}`, { method: "POST" });
  if (!reply.ok) throw new Error(`test user failed: ${reply.status} ${await reply.text()}`);
  const auth = await reply.json();
  const call = (path, method = "GET", body) => fetch(`${api}${path}`, {
    method, headers: { authorization: `Bearer ${auth.sessionToken}`, "content-type": "application/json" }, body: body && JSON.stringify(body),
  });
  return { auth, call, name: auth.username };
}
const gm = await person("gm");
const player = await person("player");

const browser = await puppeteer.launch({
  executablePath, headless: !args.headful, defaultViewport: { width: 1400, height: 900 },
  args: ["--window-size=1400,1020", "--ignore-certificate-errors"],
});
async function open(who, auth) {
  const context = await browser.createBrowserContext();
  await context.overridePermissions(new URL(client).origin, ["clipboard-read", "clipboard-write", "clipboard-sanitized-write"]);
  const page = await context.newPage();
  page.on("console", (m) => { if (m.type() === "error" && !(expected && m.text().includes(expected))) problems.push(`${who} console: ${m.text().slice(0, 400)}`); });
  page.on("pageerror", (e) => problems.push(`${who} pageerror: ${e.message}`));
  if (auth) await page.evaluateOnNewDocument((value) => { if (!sessionStorage.seeded) { sessionStorage.seeded = 1; localStorage.setItem("inkAndRealm.auth", value); } }, JSON.stringify(auth));
  return page;
}

// ── A map with a villager players may see and a bandit they may not ────────────
const map = await (await gm.call("/api/maps", "POST", { name: `Share ${stamp}`, baseIsLand: true })).json();
const start = await (await gm.call(`/api/maps/${map.id}`)).json();
const layer = (name) => start.layers.find((l) => l.name === name).id;
const character = (layerId, name, dx) => ({
  $t: "character", id: randomUUID(), layerId, style: "villager", assetVersion: 1, x: start.settings.width / 2 + dx, y: start.settings.height / 2,
  size: 1, seed: 1, name, background: `${name} background`, occupation: "", personality: "",
});
const saved = await gm.call(`/api/maps/${map.id}/changes`, "PATCH", {
  baseRevision: start.revision, deletes: [],
  upserts: [character(layer("Settlements"), "Villager", -5), character(layer("Characters"), "SECRET bandit", 5)],
});
if (!saved.ok) throw new Error(`saving the characters failed: ${saved.status} ${await saved.text()}`);

const shot = async (page, n) => page.screenshot({ path: join(shots, `${String(++step).padStart(2, "0")}-${n}.png`) });
const clickText = (page, selector, text) => page.waitForFunction((sel, t) => {
  const el = [...document.querySelectorAll(sel)].find((e) => e.textContent.includes(t) && !e.disabled);
  el?.click();
  return !!el;
}, { timeout: 15000 }, selector, text);
const says = (page, text) => page.waitForFunction((t) => document.body.innerText.includes(t), { timeout: 15000 }, text).then(() => true, () => false);
const has = (page, selector) => page.waitForSelector(selector, { timeout: 15000 }).then(() => true, () => false);
const characters = (page) => page.evaluate(() => [...window.inkAndRealmEditor.scene.mirror.characters.values()].map((c) => c.name).sort().join(", "));
// Opens a map page and reports who is on it, with the raw reply the browser received.
async function view(page, url, endpoint) {
  const reply = page.waitForResponse((r) => r.url().includes(endpoint) && r.request().method() === "GET", { timeout: 30000 });
  await page.goto(url, { waitUntil: "load" });
  const response = await reply;
  if (response.status() !== 200) return { status: response.status() };
  const text = await response.text();
  await page.waitForFunction(() => window.inkAndRealmEditor?.scene?.settings, { timeout: 30000 });
  await page.evaluate(() => window.inkAndRealmEditor.whenSettled(30000));
  return { status: 200, people: await characters(page), leaks: text.includes("SECRET") || text.includes("gmOnly\":true") };
}
const linkShown = (page) => page.$eval(".share-link-display", (el) => el.value);

try {
  // ── GM only ────────────────────────────────────────────────────────────────────
  console.log("GM-only layer");
  const gmPage = await open("gm", gm.auth);
  await gmPage.goto(`${client}/editor/${map.id}`, { waitUntil: "load" });
  await gmPage.waitForFunction(() => window.inkAndRealmEditor?.scene?.settings, { timeout: 60000 });
  await gmPage.evaluate(() => window.inkAndRealmEditor.whenSettled(30000));
  const toggleGm = async () => {
    const patched = gmPage.waitForResponse((r) => r.request().method() === "PATCH", { timeout: 30000 });
    await gmPage.evaluate(() => {
      const row = [...document.querySelectorAll(".layer-panel-item")].find((e) => e.querySelector(".layer-panel-item-name")?.textContent.trim() === "Characters");
      row.querySelector(".layer-panel-gm-btn").click();
    });
    return (await patched).status();
  };
  if (!(await gmPage.$(".layer-panel-gm-btn"))) await gmPage.click(".layer-panel-toggle");
  await gmPage.waitForSelector(".layer-panel-gm-btn", { timeout: 10000 });
  check(await toggleGm() === 200, "marking a layer GM only is saved");
  check(await gmPage.$$eval(".layer-panel-gm-badge", (all) => all.length) === 1, "the layer has a GM badge");
  check(await characters(gmPage) === "SECRET bandit, Villager", "the GM still sees everything");
  await shot(gmPage, "gm-layer");

  // ── The player link ────────────────────────────────────────────────────────────
  console.log("Player link");
  await clickText(gmPage, ".map-ribbon-tab", "Share");
  await clickText(gmPage, "#share-link button", "Create a player link");
  await gmPage.waitForSelector(".share-link-display");
  const link = await linkShown(gmPage);
  check(/\/m\/[A-Z0-9]{12}$/.test(link), `the dialog shows a link (${link})`);
  await clickText(gmPage, "#share-link button", "Copy");
  check(await says(gmPage, "Link copied."), "it can be copied");
  const visitor = await open("visitor");
  const byLink = await view(visitor, link, "/api/shared/");
  check(byLink.status === 200 && byLink.people === "Villager" && !byLink.leaks, `a visitor sees the map without the GM layer (${JSON.stringify(byLink)})`);
  await shot(visitor, "visitor");

  console.log("Pasting the link on Explore");
  await visitor.goto(`${client}/explore`, { waitUntil: "load" });
  await clickText(visitor, "button", "Open a player link");
  await visitor.waitForSelector(".code-input");
  await visitor.type(".code-input", link);
  await clickText(visitor, ".code-modal-box button", "Open map");
  await visitor.waitForFunction(() => window.inkAndRealmEditor?.scene?.settings, { timeout: 30000 });
  check(new URL(visitor.url()).pathname === new URL(link).pathname, "a whole link can be pasted");

  // ── Inviting by username ───────────────────────────────────────────────────────
  console.log("Invite");
  expected = "400";
  await gmPage.type("#share-players input", `nobody-${stamp}`);
  await clickText(gmPage, "#share-players button", "Invite");
  check(await says(gmPage, "No account has that username."), "an unknown username is refused");
  expected = null;
  await gmPage.$eval("#share-players input", (el) => { el.value = ""; el.dispatchEvent(new Event("input", { bubbles: true })); });
  await gmPage.type("#share-players input", player.name.toUpperCase());
  await clickText(gmPage, "#share-players button", "Invite");
  await gmPage.waitForSelector(".share-player", { timeout: 10000 });
  check(await gmPage.$eval(".share-player-name", (el) => el.textContent) === player.name, "the player is listed");
  await shot(gmPage, "share-dialog");

  console.log("Link off, then on, then replaced");
  const status = (code) => fetch(`${api}/api/shared/${code}`).then((r) => r.status);
  const code = link.split("/").at(-1);
  await clickText(gmPage, "#share-link button", "Turn off");
  await says(gmPage, "The player link is off.");
  check(await status(code) === 404, "off: the link stops working");
  expected = "404";
  const refused = await view(visitor, link, "/api/shared/");
  check(refused.status === 404 && await says(visitor, "turned it off"), "and says why");
  expected = null;

  const playerPage = await open("player", player.auth);
  await playerPage.goto(`${client}/my-maps`, { waitUntil: "load" });
  check(await has(playerPage, ".invited-card"), "the invited player finds the map on My Maps");
  await playerPage.waitForFunction(() => document.querySelector(".invited-card .realm-card-media")?.classList.contains("is-ready"), { timeout: 20000 });
  await shot(playerPage, "my-maps");
  const invited = await view(playerPage, `${client}/play/${map.id}`, `/api/invited/${map.id}`);
  check(invited.status === 200 && invited.people === "Villager" && !invited.leaks, `and can open it while the link is off, without the GM layer (${JSON.stringify(invited)})`);
  check((await player.call(`/api/maps/${map.id}`)).status === 404, "but not as an editor");

  await clickText(gmPage, "#share-link button", "Turn on again");
  await gmPage.waitForSelector("#share-link .publish-active-badge");
  check(await linkShown(gmPage) === link && await status(code) === 200, "on again: the same link works");
  await clickText(gmPage, "#share-link button", "New link");
  await clickText(gmPage, "#share-link button", "Replace link");
  await gmPage.waitForFunction((old) => document.querySelector(".share-link-display").value !== old, { timeout: 10000 }, link);
  const fresh = await linkShown(gmPage);
  check(await status(code) === 404 && await status(fresh.split("/").at(-1)) === 200, "replaced: only the new link works");

  // ── Reveal ─────────────────────────────────────────────────────────────────────
  console.log("Reveal");
  await gmPage.click(".post-settings-modal .dialog-close");
  await toggleGm();
  const revealed = await view(playerPage, `${client}/play/${map.id}`, `/api/invited/${map.id}`);
  check(revealed.people === "SECRET bandit, Villager", `players see the layer once it isn't GM only (${revealed.people})`);

  // ── Likes ──────────────────────────────────────────────────────────────────────
  console.log("Likes");
  await gm.call(`/api/maps/${map.id}/publish`, "POST");
  const likes = async () => (await (await fetch(`${api}/api/gallery/${map.id}/engagement`)).json()).likeCount;
  const anonymous = await fetch(`${api}/api/gallery/${map.id}/like`, { method: "POST", headers: { "content-type": "application/json" }, body: '{"like":true}' });
  check(anonymous.status === 401 && await likes() === 0, `a like without an account is refused (${anonymous.status})`);
  const heart = `.explore-card:has(#explore-thumb-${map.id}) .like-btn`;
  await visitor.goto(`${client}/explore`, { waitUntil: "load" });
  await visitor.waitForSelector(heart, { timeout: 20000 });
  await visitor.$eval(heart, (el) => el.click());
  check(await has(visitor, ".login-panel-reason") && await likes() === 0, "clicking the heart asks a visitor to sign in");
  await shot(visitor, "like-signed-out");
  await playerPage.goto(`${client}/explore`, { waitUntil: "load" });
  await playerPage.waitForSelector(heart, { timeout: 20000 });
  await playerPage.$eval(heart, (el) => el.click());
  await playerPage.waitForFunction((sel) => document.querySelector(sel).classList.contains("is-liked"), {}, heart);
  await player.call(`/api/gallery/${map.id}/like`, "POST", { like: true });
  await playerPage.waitForNetworkIdle({ idleTime: 300 });
  check(await likes() === 1, `a player's like counts once (${await likes()})`);
  await playerPage.goto(`${client}/view/${map.id}`, { waitUntil: "load" });
  check(await playerPage.waitForFunction(() => [...document.querySelectorAll(".map-ribbon-tab--active")].some((e) => e.title === "You liked this realm"), { timeout: 20000 }).then(() => true, () => false),
    "the viewer shows it as liked");
  await clickText(playerPage, ".map-ribbon-tab--active", "1");
  await playerPage.waitForNetworkIdle({ idleTime: 300 });
  check(await likes() === 0, "and the like can be taken back there");

  // ── Leaving, and signing in from an invitation ─────────────────────────────────
  console.log("Leave");
  await playerPage.goto(`${client}/my-maps`, { waitUntil: "load" });
  await playerPage.waitForSelector(".invited-card .map-menu-btn", { timeout: 20000 });
  await playerPage.$eval(".invited-card .map-menu-btn", (el) => el.click());
  await clickText(playerPage, ".modal-custom button", "Leave map");
  await playerPage.waitForFunction(() => !document.querySelector(".invited-card"), { timeout: 10000 });
  check((await player.call(`/api/invited/${map.id}`)).status === 404, "a player who leaves can't open the map");
  check((await (await gm.call(`/api/maps/${map.id}/players`)).json()).length === 0, "and is gone from the GM's list");
  await visitor.goto(`${client}/play/${map.id}`, { waitUntil: "load" });
  check(await says(visitor, "Sign in with the account you were invited on"), "an invitation opened signed out asks to sign in");
} catch (err) {
  failures.push(`exception: ${err.stack ?? err}`);
  console.log("  FAIL", err.stack ?? err);
  for (const context of browser.browserContexts()) for (const page of await context.pages()) await shot(page, "exception").catch(() => {});
} finally {
  await gm.call(`/api/maps/${map.id}/delete`, "POST", { confirmName: map.name }).catch(() => {});
  await browser.close();
}

if (problems.length) {
  console.log("\nConsole problems:");
  for (const p of problems) console.log("  " + p);
}
console.log(failures.length === 0 && problems.length === 0 ? "\nSHARE E2E PASSED" : `\nSHARE E2E FAILED: ${failures.length} check(s), ${problems.length} console problem(s)`);
process.exit(failures.length === 0 && problems.length === 0 ? 0 : 1);
