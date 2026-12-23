// The website, served under a path as GitHub Pages does: what it shows has to be true.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { createApp } from "../dist/test.js";
import { CLOUDS, dollars, rent, send } from "../site/prices.js";
import { SAMPLES } from "../site/snippets.js";
import { findChromium, slow } from "./chromium.mjs";

const path = (p) => fileURLToPath(new URL(p, import.meta.url));
const cli = path("../dist/cli.js"), site = path("../site/dist");
const url = "http://localhost:4740/fullstatic/";
const long = { timeout: 90_000 * slow };
let server, browser;
before(async () => {
  execFileSync(process.execPath, [path("../site/build.mjs")], { stdio: ["ignore", "ignore", "inherit"] });
  server = spawn(process.execPath, [cli, "preview", "--out", site, "--base", "/fullstatic/", "--port", "4740"], { stdio: ["ignore", "ignore", "pipe"] });
  await new Promise((r) => server.stderr.once("data", r));
  browser = await chromium.launch({ executablePath: findChromium() });
});
after(async () => { await browser?.close(); server?.kill(); });

/** The page, and everything that went wrong in it. */
async function open(options) {
  const context = await browser.newContext({ reducedMotion: "reduce", viewport: { width: 1280, height: 900 }, ...options });
  const page = await context.newPage(), problems = [];
  context.setDefaultTimeout(15_000 * slow);
  page.on("pageerror", (e) => problems.push(e.message));
  page.on("console", (m) => {
    if (["error", "warning"].includes(m.type()) && !m.text().includes("GL Driver Message")) problems.push(`${m.text()} ${m.location().url}`);
  });
  await page.goto(url);
  return {
    page,
    problems,
    live: () => page.waitForFunction(() => [...document.querySelectorAll("#names > button span")].every((s) => s.textContent === "live")),
    layer: (name) => page.locator("#names > button", { hasText: name }).click(),
  };
}
/** Where something is, once it has stopped moving. */
async function still(locator) {
  for (let box = await locator.boundingBox(); ;) {
    await locator.page().waitForTimeout(150);
    const now = await locator.boundingBox();
    if (box && now && ["x", "y", "width", "height"].every((k) => Math.abs(now[k] - box[k]) < 0.5)) return now;
    box = now;
  }
}
/** Asks the server of the app on the page. */
const ask = (page, path) => page.evaluate(async (path) => {
  const app = document.querySelector("iframe.live").contentWindow.frames[0];
  return (await app.fetch(new URL(`demo/${path}`, location.href))).json();
}, path);

test("Deploy starts the real app, and every layer can be used", long, async () => {
  const { page, problems, live, layer } = await open();
  assert.ok(await page.locator("#after").evaluate((e) => e.inert));
  await page.click("#deploy");
  await live();
  await page.getByRole("heading", { name: "This page is the server." }).waitFor();
  await page.locator("#news", { hasText: /^Started in [\d.]+ m?s\./ }).waitFor();

  await layer("Your app");
  const app = page.frameLocator("iframe.live").frameLocator("iframe");
  await app.locator("#status", { hasText: /^Compiled and ran in \d+ ms$/ }).waitFor();
  // One number is changed in the editor, and the picture follows.
  const picture = await app.locator("#picture").getAttribute("src");
  await app.locator("#text").evaluate((e) => { e.focus(); e.setSelectionRange(...[0, 1].map((i) => e.value.indexOf("6;") + i)); });
  await page.keyboard.type("3");
  await app.locator(`#picture:not([src="${picture}"])`).waitFor();
  assert.equal(await app.locator("#versions li").count(), 2);
  await layer("Server");
  await page.getByRole("button", { name: "POST /api/change" }).click();
  await page.locator(".live.server .out", { hasText: '"next": "morning"' }).waitFor();
  await page.locator(".live.server .took", { hasText: "200" }).waitFor();
  await layer("Database");
  await page.locator(".live.database .took", { hasText: /^3 rows/ }).waitFor();
  await page.fill(".live textarea", "delete from versions where id = 1");
  await page.click(".live.database button");
  await page.locator(".live.database .took", { hasText: /^1 changed/ }).waitFor();
  await layer("Linux");
  await page.locator(".live.linux.on .xterm-rows", { hasText: "code $" }).waitFor();
  // What is typed goes to the shell, without a click into it.
  await page.waitForFunction(() => document.activeElement?.closest(".live.linux"));
  await page.keyboard.type("echo $((6 * 7)) > answer; cat answer\n");
  await page.locator(".live .xterm-rows", { hasText: "42" }).waitFor();
  await page.click("#back");

  // One button, and a change goes through all four layers.
  await page.click("#change:text('Make it morning')");
  await page.locator("#news", { hasText: /^The code has changed\. Linux compiled it and drew the picture in \d+ ms\.$/ }).waitFor();
  await page.locator("#change", { hasText: "Make it noon" }).waitFor();

  // A crash loses nothing.
  await page.click("#crash");
  await page.waitForFunction(() => [...document.querySelectorAll("#names > button span")].some((s) => s.textContent === "killed"));
  await live();
  assert.equal((await ask(page, "api/versions")).length, 3);
  await page.locator("#change", { hasText: "Make it noon" }).waitFor();
  assert.deepEqual(problems, []);
  await page.context().close();
});

test("the windows behind an open one can be clicked, at every size", long, async () => {
  await Promise.all([[1017, 1080], [870, 750], [1440, 900]].map(async ([width, height]) => {
    const { page, problems, live, layer } = await open({ viewport: { width, height } });
    await page.click("#deploy");
    await live();
    await layer("Linux");
    const title = page.locator("#names [aria-expanded=true] b");
    // The one right behind it, by its upper edge: from the bottom layer to the top one, which comes to the front.
    for (const name of ["Your app", "Server"]) {
      const box = await still(page.locator(".live.on"));
      await page.mouse.click(box.x + box.width * 0.4, box.y - 16);
      await title.filter({ hasText: name }).waitFor();
      await page.locator(".live.on").waitFor();
    }
    assert.deepEqual(problems, []);
    await page.context().close();
  }));
});

test("the whole page works with the keyboard", long, async () => {
  const { page, live } = await open();
  for (let i = 0; i < 12 && await page.evaluate(() => document.activeElement.id) !== "deploy"; i++) await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await live();
  const server = page.locator("#names > button", { hasText: "Server" });
  await server.focus();
  await page.keyboard.press("Enter");
  assert.equal(await server.getAttribute("aria-expanded"), "true");
  await page.locator(".live.server.on").waitFor();
  await page.keyboard.press("Escape");
  assert.equal(await server.getAttribute("aria-expanded"), "false");
  assert.ok(await server.evaluate((b) => b === document.activeElement), "the focus is back where it was");
  await page.context().close();
});

test("everything works again without a network", long, async () => {
  const { page, live } = await open(), context = page.context();
  await page.click("#deploy");
  await live();
  await page.evaluate(async () => {
    while (!await caches.match(new URL("demo/_fullstatic/offline-ready", location.href))) await new Promise((r) => setTimeout(r, 50));
  });
  await context.setOffline(true);
  await page.reload();
  await page.click("#deploy");
  await live();
  await context.close();
});

test("the thousand apps go live in view, and are live for whoever jumps past them", long, async () => {
  for (const [to, counts] of [["#wall", true], [".proof", false]]) {
    const { page } = await open({ reducedMotion: "no-preference" });
    const first = await page.evaluate(async (to) => {
      document.querySelector(to).scrollIntoView({ block: to === "#wall" ? "center" : "start", behavior: "instant" });
      await new Promise((r) => setTimeout(r, 700));
      return document.querySelector("#apps").textContent;
    }, to);
    if (counts) assert.ok(parseInt(first) < 1000 && first !== "1,000", first); else assert.equal(first, "1,000");
    await page.locator("#apps", { hasText: "1,000" }).waitFor();
    await page.context().close();
  }
});

test("the page keeps its own files, and leaves the demos to their own service workers", long, async () => {
  const { page } = await open(), demos = ["demo/", "opencode/", "csv/"];
  await page.evaluate(async () => {
    if (!navigator.serviceWorker.controller) await new Promise((r) => { navigator.serviceWorker.oncontrollerchange = r; setTimeout(r, 1000); });
  });
  await page.reload();
  const kept = await page.evaluate(async (demos) => {
    for (const d of demos) if (!(await fetch(d)).ok) throw new Error(`${d} is missing`);
    await fetch("docs.html"); await new Promise((r) => setTimeout(r, 300));
    if (!navigator.serviceWorker.controller) throw new Error("no service worker");
    return (await (await caches.open("page")).keys()).map((r) => new URL(r.url).pathname.replace("/fullstatic/", ""));
  }, demos);
  assert.ok(kept.includes("docs.html"));
  assert.deepEqual(kept.filter((path) => demos.some((d) => path.startsWith(d))), []);
  await page.context().close();
});

test("a browser that refuses service workers runs all of it", long, async () => {
  const context = await browser.newContext({ viewport: { width: 1017, height: 1080 } });
  // Browsers inside other apps say this, for example.
  await context.addInitScript(() => { ServiceWorkerContainer.prototype.register = () => Promise.reject(new TypeError("Failed to register a ServiceWorker: An unknown error occurred when fetching the script.")); });
  context.setDefaultTimeout(30_000 * slow);
  const page = await context.newPage(), problems = [];
  page.on("pageerror", (e) => problems.push(e.message));
  // The app's page comes long after its server is ready, as on a slow connection.
  await page.route("**/demo/_fullstatic/frame.html*", async (r) => { await new Promise((ok) => setTimeout(ok, 1500)); await r.continue(); });
  await page.goto(url);
  await page.click("#deploy");
  await page.locator("#news", { hasText: "Started in" }).waitFor();
  await page.click("#change");
  await page.locator("#news", { hasText: "The code has changed" }).waitFor();
  assert.equal(await page.textContent("#trouble"), "");
  for (const [app, text] of [["demo/", "Compiled and ran"], ["csv/", "CSV"]]) {
    await page.goto(url + app);
    await page.frameLocator("iframe").getByText(text).first().waitFor();
  }
  assert.deepEqual(problems, []);
  await context.close();
});

test("the CSV app shows what is in each column, and never breaks a query", long, async () => {
  const { page } = await open();
  await page.goto(`${url}csv/`);
  const app = page.frameLocator("iframe"), columns = app.locator(".columns button");
  await app.locator("tbody tr").first().waitFor();
  for (const [i, title] of ["month", "payee", "category", "account", "amount"].entries()) {
    await columns.nth(i).click();
    await app.locator("#status", { hasText: /^\d+ rows/ }).waitFor();
    await app.locator("thead th", { hasText: title }).first().waitFor();
    assert.equal(await app.locator("#name").inputValue(), `Rows by ${title}`);
    assert.equal(await app.locator("#error").textContent(), "");
    assert.ok(await app.locator("#plot :is(.line, .bar)").count());
  }
  await page.context().close();
});

test("the code editor has room for its code and its picture, at every size", long, async () => {
  const { page } = await open();
  await page.goto(`${url}demo/`);
  const app = page.frameLocator("iframe"), box = (id) => app.locator(id).boundingBox();
  await app.locator("#status", { hasText: "Compiled and ran" }).waitFor();
  // The slab of the website is as small as the first ones, and on a phone it only has the picture.
  for (const [width, height] of [[525, 348], [537, 356], [704, 470], [1050, 700], [350, 230], [390, 844], [844, 390], [870, 750], [1000, 620], [1017, 1080], [1440, 900], [2560, 1300]]) {
    await page.setViewportSize({ width, height });
    const picture = await box("#stage"), code = await box(".editor"), at = `${width}x${height}`;
    assert.ok(picture.width * picture.height > width * height * 0.2, `the picture at ${at} is ${picture.width} by ${picture.height}`);
    assert.ok(picture.height > 120, `the picture at ${at} is ${picture.height} high`);
    if (height > 300) assert.ok(code.width * code.height > width * height * 0.25, `the code at ${at} is ${code.width} by ${code.height}`);
    assert.ok(await app.locator("body").evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.documentElement.scrollHeight <= innerHeight), at);
  }
  await page.context().close();
});

test("the code editor's terminal: vim, an unknown command, and a machine that is deleted", long, async () => {
  const { page } = await open();
  await page.goto(`${url}demo/`);
  const app = page.frameLocator("iframe"), shell = app.locator("#shell"), status = (hasText) => app.locator("#status", { hasText }).waitFor();
  const shows = (hasText) => shell.filter({ hasText }).waitFor(), type = async (line) => { await page.keyboard.type(line); await page.keyboard.press("Enter"); };
  await status("Compiled and ran");
  await app.locator("[data-type^='vim']").click();
  await shows(/include <math/);
  await type(":%s/hour = 19/hour = 12/"); await type(":wq");
  await app.locator("#change", { hasText: "Make it evening" }).waitFor();
  await type("git status");
  await shows(/git: not found/);
  assert.doesNotMatch(await shell.innerText(), /apk|WARNING/);
  await app.locator("[data-type^='rm']").click();
  await status("A new machine took over");
  // The new terminal has the keyboard.
  await type("grep hour mountains.c");
  await shows(/double hour = 12;/);
  await page.context().close();
});

test("an app that does not load says so, and Deploy can be pressed again", long, async () => {
  const { page } = await open();
  await page.route("**/demo/**", (r) => r.abort());
  await page.click("#deploy");
  await page.locator("#trouble", { hasText: /\w/ }).waitFor();
  await page.locator("#deploy", { hasText: /^Deploy$/ }).waitFor();
  assert.ok(await page.evaluate(() => document.querySelector("#trouble").getBoundingClientRect().bottom <= innerHeight));
  await page.context().close();
});

test("without WebGL, the page is plain and works", long, async () => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: "reduce" }), page = await context.newPage();
  await page.addInitScript(() => {
    const get = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type, ...more) { return /webgl/.test(type) ? null : get.call(this, type, ...more); };
  });
  context.setDefaultTimeout(15_000 * slow);
  await page.goto(url);
  assert.ok(await page.evaluate(() => document.body.classList.contains("flat")));
  await page.click("#deploy");
  await page.locator("#news", { hasText: "Started in" }).waitFor();
  await page.locator("#names > button", { hasText: "Database" }).click();
  await page.locator(".live.database .took", { hasText: /row/ }).waitFor();
  await context.close();
});

test("the demos tune in, and the server moves into the page", long, async () => {
  const { page, problems } = await open({ reducedMotion: "no-preference" });
  const shows = (name) => page.waitForFunction((name) => document.querySelector("#screen img").currentSrc.endsWith(`${name}.webp`), name);
  await page.locator("#screen").scrollIntoViewIfNeeded();
  await shows("code-editor");
  for (const [name, image] of [["opencode", "opencode"], ["Claude Code", "claude-code"]]) {
    await page.locator("#channels button", { hasText: name }).click();
    await shows(image);
  }
  for (const button of await page.locator("#channels button").all()) {
    const { pathname } = new URL(await button.getAttribute("data-href"), "http://site/");
    assert.ok(existsSync(join(site, pathname, "index.html")), `${pathname} is not on the site`);
  }
  await page.locator("#world").scrollIntoViewIfNeeded();
  // Quick changes of mind end where the last one points.
  for (const to of ["inside", "usual", "inside"]) await page.click(`#switch [data-to=${to}]`);
  await page.locator("#world[data-where=inside]:not(.moving)").waitFor();
  assert.deepEqual(problems, []);
  await page.context().close();
});

test("the first screen shows only the stack", long, async () => {
  const { page } = await open();
  for (const [width, height] of [[900, 740], [1017, 1079], [1024, 768], [1130, 800], [1210, 908], [1280, 720], [1290, 800], [1440, 900], [2000, 1043], [2560, 1300]]) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(150);
    const top = await page.evaluate(() => document.querySelector(".band").getBoundingClientRect().top);
    assert.ok(top >= height - 1, `${width} x ${height}: the next section starts at ${top}`);
    const stack = await page.evaluate(() => document.querySelector("#names > button:last-child").getBoundingClientRect().bottom);
    assert.ok(stack <= height, `${width} x ${height}: the stack ends at ${stack}`);
    // Side by side, the words keep off the stack.
    const [words, slabs] = await page.evaluate(() => {
      const range = document.createRange();
      range.selectNodeContents(document.querySelector("#before h1"));
      return [range.getBoundingClientRect().right, document.querySelector("#scene").getBoundingClientRect()].map((v) => v.left ?? v);
    });
    if (slabs > 100) assert.ok(words <= slabs, `${width} x ${height}: the headline ends at ${words}, the stack starts at ${slabs}`);
  }
  await page.context().close();
});

test("nothing is cut off, at any width", long, async () => {
  const { page, problems } = await open();
  const sizes = [[320, 640], [390, 844], [768, 1024], [870, 1000], [1017, 1079], [1280, 720], [1920, 1080]];
  const fits = async (what) => {
    for (const [width, height] of sizes) {
      await page.setViewportSize({ width, height });
      await page.waitForTimeout(150);
      const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      assert.ok(wide <= 0, `${what} at ${width} px is ${wide} px too wide`);
    }
  };
  await fits("the page");
  for (const name of ["getting-started", "server", "linuxfile", "cli"]) {
    await page.goto(`${url}docs.html#${name}`);
    await page.locator("h1:visible").first().waitFor();
    await fits(`docs.html#${name}`);
  }
  assert.deepEqual(problems, []);
  await page.context().close();
});

test("the costs add up, on the page and in the README", long, async () => {
  // By hand: 10,000 people for 10 hours each, and 260 GB in 350,000 requests.
  const hours = 100_000, sums = {
    AWS: [hours * (0.03238 + 2 * 0.00356), 160 * 0.09 + 0.14],
    Azure: [hours * (0.0405 + 2 * 0.00445), 160 * 0.087 + 0.14],
    "Google Cloud": [(hours - 240_000 / 3600) * 0.0648 + (2 * hours - 450_000 / 3600) * 0.0072, 160 * 0.12 + 0.14],
  };
  const { page, problems } = await open(), readme = readFileSync(path("../README.md"), "utf8");
  const row = (name) => page.locator("#bars li", { has: page.locator("h3", { hasText: name }) }).locator("b").allTextContents();
  for (const cloud of CLOUDS) {
    const [machines, files] = sums[cloud.name].map(dollars);
    assert.deepEqual([rent(cloud, 10_000, 10), send(cloud, 10_000)].map(dollars), [machines, files]);
    assert.deepEqual(await row(cloud.name), [machines]);
    assert.ok(readme.includes(`| ${cloud.name} | ${machines} | ${files} |`), `${cloud.name} in the README`);
  }
  // The page's own row has the highest of the three.
  assert.deepEqual(await row("fullstatic"), [dollars(sums["Google Cloud"][1])]);
  await page.locator("#cost button", { hasText: "100,000" }).click();
  await page.locator("#cost button", { hasText: "40" }).click();
  assert.deepEqual([await row("AWS"), await row("fullstatic")], [["$158,000"], ["$301"]]);
  // How a sum comes about: 4,000,000 hours at 0.0395, and 158,000 is 524 times 301.4.
  assert.deepEqual(await page.locator("#bars .why").allTextContents(), ["$0.0395", "$0.0494", "$0.0792"].map((price) => `You rent machines for 4,000,000 hours, at ${price} an hour`).concat("You rent nothing, and send 2,600 GB of files"));
  assert.equal(await page.locator("#bars .less").textContent(), "524 times less than AWS");
  await page.locator("#cost summary").click();
  assert.equal(await page.locator("#prices a").count(), 6);
  assert.equal(await page.locator("#apps").textContent(), "1,000");
  assert.deepEqual(problems, []);
  await page.context().close();
});

test("the prompt takes in the idea, and copies all of it", long, async () => {
  const { page } = await open();
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  const copied = async () => {
    await page.click("#copy-prompt");
    await page.locator("#copy-prompt", { hasText: "Copied" }).waitFor();
    return page.evaluate(() => navigator.clipboard.readText());
  };
  const start = "Make a new app with fullstatic: run npx https://iandraves.github.io/fullstatic/cli init my-app, and read my-app/AGENTS.md before you write any code. ";
  assert.equal(await copied(), `${start}Then ask me what to build.`);
  await page.fill("#idea", "  A quiz\nabout <b>birds</b> ");
  assert.equal(await copied(), `${start}Then build this: A quiz\nabout <b>birds</b>`);
  await page.context().close();
});

test("both sides of the demos end at the same height, at every width", long, async () => {
  const { page } = await open();
  for (const width of [960, 1017, 1290, 1920]) {
    await page.setViewportSize({ width, height: 900 });
    const [a, b] = await page.evaluate(() => ["#screen", "#channels"].map((q) => { const { top, bottom } = document.querySelector(q).getBoundingClientRect(); return [top, bottom].map(Math.round); }));
    assert.deepEqual(a, b, `${width}`);
  }
  await page.context().close();
});

test("the files that the page fetches ahead are the ones that the app asks for", long, async () => {
  const { page, live } = await open(), asked = new Set();
  const files = await page.evaluate(async () => (await fetch("files.json")).json());
  page.context().on("request", (r) => asked.add(r.url()));
  await page.click("#deploy");
  await live();
  assert.ok(files.length > 5);
  for (const file of files) assert.ok(asked.has(`${url}demo/${file}`), file);
  await page.context().close();
});

test("every link inside the site has a target", async () => {
  const names = [...readFileSync(join(site, "llms.txt"), "utf8").matchAll(/\((https:\/\/iandraves\.github\.io\/fullstatic\/[^)#]*)/g)].map((m) => m[1].split("/fullstatic/")[1]);
  for (const page of ["index.html", "docs.html"])
    for (const [, to] of readFileSync(join(site, page), "utf8").matchAll(/(?:href|src|content)="([^"#?]+)[^"]*"/g)) {
      if (to.startsWith("https://iandraves.github.io/fullstatic/")) names.push(to.split("/fullstatic/")[1]);
      else if (!/^\w+:|^[^./]*$|\s/.test(to)) names.push(to);
    }
  assert.ok(names.length > 10);
  for (const name of new Set(names)) assert.ok(existsSync(join(site, name || "index.html")), `${name} is not on the site`);
});

test("the code samples do what they say", long, async () => {
  const [server, linux, machine, events] = SAMPLES.map((s) => s.code);
  const dir = mkdtempSync(path("sample-")), at = (p) => join(dir, p);
  let app;
  try {
    cpSync(path("../template/public"), at("public"), { recursive: true });
    for (const d of ["migrations", "jobs"]) mkdirSync(at(d));
    writeFileSync(at("migrations/001.sql"), "create table notes (id integer primary key, text text); insert into notes (text) values ('Buy milk');");
    writeFileSync(at("jobs/worker.py"), "import time\nopen('/data/worker', 'w').write('works')\nwhile True: time.sleep(60)\n");
    writeFileSync(at("Linuxfile"), `${machine}\nRUN apk add --no-cache imagemagick imagemagick-jpeg imagemagick-webp\nMEMORY 512\n`);
    writeFileSync(at("first.js"), server);
    const body = (code) => code.replace(/^import .*$/gm, "");
    writeFileSync(at("server.js"), `import { sh, publish, subscribe } from "fullstatic/server";
import first from "./first.js";
const photo = async (request) => { ${body(linux)} };
export default { fetch(request) {
  const { pathname } = new URL(request.url);
  if (pathname === "/photo") return photo(request);
  if (pathname === "/api/events") return subscribe("note");
  if (pathname === "/publish") { ${body(events.split("// in the page")[0])}; return new Response(); }
  return first.fetch(request);
} };`);
    app = await createApp(dir);
    assert.equal(await (await app.fetch("/all")).text(), SAMPLES[0].gives.split("\n")[1]);
    const jpeg = await app.runtime.sh(["magick -size 1200x800 gradient: -quality 100 jpeg:-"], []).bytes();
    const small = Buffer.from(await (await app.fetch("/photo", { method: "POST", body: jpeg })).arrayBuffer());
    assert.equal(small.toString("latin1", 0, 4) + small.toString("latin1", 8, 12), "RIFFWEBP");
    assert.ok(small.length < jpeg.length);
    assert.equal((await app.sh("pgrep -f worker.py")).exitCode, 0);
    const live = await app.events("/api/events");
    await app.fetch("/publish");
    assert.deepEqual(await live.next(), { topic: "note", data: { text: "Buy milk" } });
  } finally {
    await app?.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the package on the site creates an app", long, async () => {
  const dir = mkdtempSync(join(tmpdir(), "fullstatic-site-"));
  const more = Number(execFileSync("npm", ["--version"], { encoding: "utf8" }).split(".")[0]) >= 11 ? ["--allow-remote=all"] : [];
  execFileSync("npx", ["--yes", ...more, `${url}cli`, "init", "my-app"], { cwd: dir, stdio: "ignore" });
  const { name, devDependencies } = JSON.parse(readFileSync(join(dir, "my-app/package.json"), "utf8"));
  assert.equal(name, "my-app");
  assert.ok(existsSync(join(dir, "my-app/AGENTS.md")));
  assert.match(devDependencies.fullstatic, /^https:\/\/github\.com\/iandraves\/fullstatic\/releases\/download\/v[\d.]+\/fullstatic-[\d.]+\.tgz$/);
  rmSync(dir, { recursive: true });
});
