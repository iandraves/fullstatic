// The website, served under a path as GitHub Pages does: what it shows has to be true.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { createApp } from "../dist/test.js";
import { EXCERPT, RESULTS, ROWS, SHELL } from "../site/layers.js";
import { findChromium } from "./chromium.mjs";

const path = (p) => fileURLToPath(new URL(p, import.meta.url));
const cli = path("../dist/cli.js");
const dispatch = path("../examples/dispatch");
const url = "http://localhost:4740/fullstatic/";
let server, browser;
before(async () => {
  execFileSync(process.execPath, [path("../site/build.mjs")], { stdio: "ignore" });
  server = spawn(
    process.execPath,
    [cli, "preview", "--out", path("../site/dist"), "--base", "/fullstatic/", "--port", "4740"],
    { stdio: ["ignore", "ignore", "pipe"] }
  );
  await new Promise((r) => server.stderr.once("data", r));
  browser = await chromium.launch({ executablePath: findChromium() });
});
after(async () => { await browser?.close(); server?.kill(); });

/** A page, and everything that went wrong in it. */
async function open(options) {
  const context = await browser.newContext({ reducedMotion: "reduce", ...options });
  const page = await context.newPage();
  const problems = [];
  context.setDefaultTimeout(15_000);
  page.on("pageerror", (e) => problems.push(e.message));
  page.on("console", (m) => {
    if (["error", "warning"].includes(m.type()) && !m.text().includes("GL Driver Message")) problems.push(m.text());
  });
  await page.goto(url);
  const running = () => page.waitForFunction(
    () => [...document.querySelectorAll("#names > button span")].every((s) => s.textContent === "Running")
  );
  const layer = async (name) => { await page.locator("#names > button", { hasText: name }).click(); };
  return { page, problems, running, layer, hint: () => page.locator("#hint").textContent() };
}

/** How many parcels the app has, from its own server. */
const parcels = (page) => page.evaluate(async () => {
  const app = document.querySelector("iframe.engine").contentWindow.frames[0];
  const map = await (await app.fetch(new URL("demo/api/map", location.href))).json();
  return map.delivered + map.parcels.length;
});

test("the samples show what the example really answers", async () => {
  const app = await createApp(dispatch);
  try {
    assert.equal(await (await app.fetch("/api/map")).text(), RESULTS["server.js"][0][1]);
    assert.deepEqual(app.sql`select id, x, y, van from parcels limit 6`, ROWS);
    const inside = ([command, output]) => [command.match(/ sh "(.*)"$/)[1].replaceAll('\\"', '"'), output];
    const commands = [...RESULTS.Linuxfile, RESULTS["jobs/plan.py"][0]].map(inside);
    for (const [command, output] of [...SHELL, ...commands]) assert.equal((await app.sh(command)).stdout.trim(), output, command);
    const table = execFileSync(process.execPath, [cli, "sql", RESULTS["migrations/001_parcels.sql"][0][0].match(/"(.*)"/)[1]], { cwd: dispatch, encoding: "utf8" });
    assert.ok(table.includes(RESULTS["migrations/001_parcels.sql"][0][1]), table);
    const lines = (code) => code.split("\n").map((line) => line.trim());
    const server = lines(readFileSync(join(dispatch, "server.js"), "utf8")).join(" ");
    for (const part of EXCERPT.split("\n\n")) assert.ok(server.includes(lines(part).join(" ").replace("` .input", "`.input")), part);
  } finally { await app.close(); }
});

test("Deploy starts the real app, and every layer can be used", { timeout: 60_000 }, async () => {
  const { page, problems, running, layer, hint } = await open({ viewport: { width: 1280, height: 900 } });
  // What does not run yet cannot be opened.
  for (const name of await page.locator("#names > button").all()) await name.click({ force: true });
  assert.equal(await page.locator(".live").count(), 0);
  await page.click("#deploy");
  await running();
  await page.getByRole("heading", { name: "This page is the server." }).waitFor();
  assert.match(await hint(), /^Started in [\d.]+ (ms|seconds), in this tab/);

  await layer("Your app");
  // The slab is the app: a click on it sends a parcel.
  await page.frameLocator(".live.app iframe").getByText(/^104,0\d\d$/).waitFor();
  await page.waitForTimeout(400);
  const before = await parcels(page);
  await page.frameLocator(".live.app iframe").locator("#map").click();
  await page.waitForFunction(() => document.querySelector(".live.app iframe").contentDocument.querySelector("#note").textContent.startsWith("Planned by Python"));
  assert.ok(await parcels(page) > before);
  await layer("Server");
  await page.getByRole("button", { name: "POST /api/parcels" }).click();
  await page.locator(".live.server .took", { hasText: "201" }).waitFor();
  await layer("Database");
  await page.fill(".live textarea", "insert into parcels (x, y) values (6, 3)");
  await page.click(".live.database button");
  await page.getByText(/^1 changed/).waitFor();
  await layer("Linux");
  await page.locator(".live .xterm-rows", { hasText: "/" }).waitFor();
  // The prompt can be read: it starts inside of the panel, in letters of a normal size.
  const [x, y, size] = await page.evaluate(() => {
    const rows = document.querySelector(".live .xterm-rows");
    let x = 0, y = 0;
    for (let e = rows; !e.classList.contains("live"); e = e.offsetParent) { x += e.offsetLeft; y += e.offsetTop; }
    return [x, y, rows.firstElementChild.offsetHeight];
  });
  assert.ok(x >= 10 && y >= 10 && size >= 14, `the shell starts at ${x}, ${y}, with lines of ${size} px`);
  await page.keyboard.type("echo $((6 * 7)) > /data/answer; cat /data/answer\n");
  await page.locator(".live .xterm-rows", { hasText: "42" }).waitFor();
  await page.keyboard.press("Escape");
  await page.click("#back");

  // A crash loses nothing.
  const kept = await parcels(page);
  await page.click("#crash");
  await page.locator("#hint", { hasText: /All 104,0\d\d deliveries are still there/ }).waitFor();
  await running();
  assert.ok(await parcels(page) >= kept);
  assert.deepEqual(problems, []);
  await page.context().close();
});

test("everything works again without a network", { timeout: 60_000 }, async () => {
  const { page, running } = await open(), context = page.context();
  await page.click("#deploy");
  await running();
  // At once, as the page suggests: the app works, and Linux too if it has been kept by then.
  await context.setOffline(true);
  await page.reload();
  await page.click("#deploy");
  await page.locator("#hint", { hasText: "Started in" }).waitFor();
  await context.setOffline(false);
  await page.evaluate(async () => {
    while (!await caches.match(new URL("demo/_fullstatic/offline-ready", location.href)))
      await new Promise((r) => setTimeout(r, 50));
  });
  await context.setOffline(true);
  await page.reload();
  await page.click("#deploy");
  await running();
  await context.close();
});

test("a browser that refuses service workers gets a reason, in the page and in every app", { timeout: 60_000 }, async () => {
  const { page, hint } = await open({ serviceWorkers: "block", viewport: { width: 1280, height: 800 } });
  await page.click("#deploy");
  await page.locator("#hint.bad", { hasText: "This browser blocks service workers here." }).waitFor();
  assert.match(await hint(), /ordinary browser window/);
  await page.locator("#deploy", { hasText: /^Deploy$/ }).waitFor();
  assert.ok(await page.evaluate(() => document.querySelector("#hint").getBoundingClientRect().bottom <= innerHeight));
  await page.goto(`${url}demo/`);
  await page.getByText("This browser blocks service workers here.").waitFor();
  await page.context().close();
});

test("the demos tune in, and the server moves into the page", { timeout: 60_000 }, async () => {
  const { page, problems } = await open({ viewport: { width: 1280, height: 900 }, reducedMotion: "no-preference" });
  const shows = (name) => page.waitForFunction((name) => document.querySelector("#screen img").currentSrc.endsWith(`${name}.webp`), name);
  await page.locator("#screen").scrollIntoViewIfNeeded();
  await shows("dispatch");
  for (const [name, image] of [["opencode", "opencode"], ["Claude Code", "claude-code"], ["Expense approvals", "countersign"]]) {
    await page.locator("#channels button", { hasText: name }).click();
    await shows(image);
  }
  assert.equal(await page.locator("#screen").getAttribute("href"), "countersign/");
  await page.locator("#world").scrollIntoViewIfNeeded();
  // Quick changes of mind end where the last one points.
  for (const to of ["inside", "usual", "inside"]) await page.click(`#switch [data-to=${to}]`);
  await page.locator("#world[data-where=inside]:not(.moving)").waitFor();
  assert.deepEqual(problems, []);
  await page.context().close();
});

test("the first screen shows only the stack", async () => {
  const { page } = await open();
  for (const [width, height] of [[1017, 1079], [1280, 720], [1440, 900], [2000, 1043], [2560, 1300]]) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(150);
    const top = await page.evaluate(() => document.querySelector("#demos h2").getBoundingClientRect().top);
    assert.ok(top >= height, `${width} x ${height}: the next section starts at ${top}`);
  }
  await page.context().close();
});

test("nothing is cut off, at any width", { timeout: 60_000 }, async () => {
  const { page, problems } = await open();
  for (const [width, height] of [[320, 640], [390, 844], [768, 1024], [870, 1000], [1017, 1079], [1280, 720], [1920, 1080]]) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(150);
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    assert.ok(wide <= 0, `${width} px: the page is ${wide} px too wide`);
  }
  await page.goto(`${url}docs.html#linuxfile`);
  await page.getByRole("heading", { name: "Linuxfile", level: 1 }).waitFor();
  assert.deepEqual(problems, []);
  await page.context().close();
});

test("the package on the site creates an app", { timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "fullstatic-site-"));
  execFileSync("npx", ["--yes", "--allow-remote=all", `${url}cli`, "init", "my-app"], { cwd: dir, stdio: "ignore" });
  const { name, devDependencies } = JSON.parse(readFileSync(join(dir, "my-app/package.json"), "utf8"));
  assert.equal(name, "my-app");
  assert.match(
    devDependencies.fullstatic,
    /^https:\/\/github\.com\/iandraves\/fullstatic\/releases\/download\/v[\d.]+\/fullstatic-[\d.]+\.tgz$/
  );
});
