// Bad connections, and hosts that are in the middle of a publish: Linux starts, and what is kept for offline use is right.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { findChromium, slow } from "./chromium.mjs";

const cli = fileURLToPath(new URL("../dist/cli.js", import.meta.url)), tmp = mkdtempSync(join(tmpdir(), "fullstatic-net-"));
const types = { html: "text/html", js: "text/javascript", css: "text/css" };
let browser, server, root, seen, trouble;
before(async () => {
  const app = join(tmp, "app");
  cpSync(fileURLToPath(new URL("fixtures/kitchen", import.meta.url)), app, { recursive: true, filter: (f) => !/dist2?$/.test(f) });
  for (const v of [1, 2]) {
    writeFileSync(join(app, "public/style.css"), `h1 { color: rgb(${v}, ${v}, ${v}); }\n`);
    execFileSync(process.execPath, [cli, "build", "--dir", app, "--out", join(tmp, `v${v}`)], { stdio: "ignore" });
  }
  // Like GitHub Pages: a query makes no difference, and everything may be cached for ten minutes.
  server = createServer((req, res) => {
    const path = new URL(req.url, "http://x").pathname.replace("/repo/", "/").replace(/\/$/, "/index.html"), name = path.split("/").pop();
    let body;
    try { body = readFileSync(join(root, path)); } catch { return res.writeHead(404).end(); }
    const n = seen[name] = (seen[name] ?? 0) + 1, wrong = Object.entries(trouble).find(([start]) => name.startsWith(start))?.[1];
    const head = { "content-type": types[name.split(".").pop()] ?? "application/octet-stream", "cache-control": "max-age=600", "content-length": body.length };
    // "missing" lasts for three requests: the page asks for some files ahead of time.
    const now = n === 1 || (n < 4 && wrong === "missing") ? wrong : undefined;
    if (now === "missing" || wrong === "gone") return res.writeHead(404).end();
    if (now === "error") return res.writeHead(500, { "cache-control": "max-age=600" }).end("no");
    if (now === "cut") { res.writeHead(200, head).write(body.subarray(0, body.length / 2)); return setTimeout(() => res.destroy(), 50); }
    if (now === "damaged") { body = Buffer.from(body); body.fill(0, 1000, 3000); }
    if (now === "old") return res.writeHead(200, { ...head, "content-length": 13 }).end("// an old one");
    res.writeHead(200, head).end(body);
  }).listen(4730);
  browser = await chromium.launch({ executablePath: findChromium() });
});
after(async () => { await browser?.close(); server?.closeAllConnections(); server?.close(); rmSync(tmp, { recursive: true, force: true }); });

async function visit(ctx) {
  ctx.setDefaultTimeout(25_000 * slow);
  const page = await ctx.newPage();
  await page.goto("http://localhost:4730/repo/");
  const frame = await (await page.waitForSelector("iframe")).contentFrame();
  await frame.waitForLoadState();
  return { page, frame };
}
const uname = (frame) => frame.evaluate(async () => (await fetch("/api/sh", { method: "POST", body: "uname -s" })).text());
const kept = (page) => page.evaluate(async () => { while (!(await caches.match("/repo/_fullstatic/offline-ready"))) await new Promise((r) => setTimeout(r, 50)); });

test("downloads that break, are damaged or come from an older version are repeated", { timeout: 60_000 * slow }, async () => {
  root = join(tmp, "v1"); seen = {}; trouble = { "unkernel": "cut", "alpine": "damaged", "linux.0": "error", "linux.1": "cut", "terminal.js": "old" };
  const ctx = await browser.newContext(), { page, frame } = await visit(ctx);
  assert.match(await uname(frame), /Linux/);
  await kept(page);
  const stored = await page.evaluate(async () => {
    const [name] = await caches.keys(), cache = await caches.open(name), out = {};
    for (const { url } of await cache.keys()) {
      const sha = new Uint8Array(await crypto.subtle.digest("SHA-256", await (await cache.match(url)).arrayBuffer()));
      out[new URL(url).pathname.replace("/repo/", "")] = Array.from(sha, (x) => x.toString(16).padStart(2, "0")).join("");
    }
    return out;
  });
  delete stored["_fullstatic/offline-ready"];
  for (const [path, sha] of Object.entries(stored))
    assert.equal(sha, createHash("sha256").update(readFileSync(join(root, path))).digest("hex"), path);
  for (const f of readdirSync(join(root, "_fullstatic"), { withFileTypes: true })) if (f.isFile() && !/^(direct\.js|frame\.html|assets\.json)$/.test(f.name)) assert.ok(stored[`_fullstatic/${f.name}`], f.name);
  for (const start of Object.keys(trouble)) assert.ok(Object.entries(seen).some(([f, n]) => f.startsWith(start) && n > 1), start);
  await ctx.setOffline(true);
  const again = await visit(ctx);
  assert.match(await uname(again.frame), /Linux/);
  await ctx.close();
});

for (const file of ["page.js", "fullstatic-sw.js", "worker.js", "sqlite3.wasm.gz", "server.js"]) {
  test(`the app starts although ${file} is missing at first`, { timeout: 40_000 * slow }, async () => {
    root = join(tmp, "v1"); seen = {}; trouble = { [file]: "missing" };
    const ctx = await browser.newContext(), { frame } = await visit(ctx);
    assert.match(await frame.evaluate(async () => (await fetch("/api/notes")).text()), /first/);
    assert.ok(seen[file] > 3);
    await ctx.close();
  });
}

test("a file that stays away gets a message, in the page and for a page around it", { timeout: 60_000 * slow }, async () => {
  root = join(tmp, "v1");
  for (const [file, message] of [["page.js", /Some files of this site are missing/], ["fullstatic-sw.js", /A part of the app did not load\. Check the connection/], ["worker.js", /worker\.js did not load/]]) {
    seen = {}; trouble = { [file]: "gone" };
    const ctx = await browser.newContext(), page = await ctx.newPage();
    await page.goto("http://localhost:4730/repo/_fullstatic/public/style.css");
    const said = page.evaluate(() => new Promise((r) => {
      addEventListener("message", ({ data }) => data?.state === "failed" && r(`${data.base} ${data.title} ${data.detail}`));
      document.body.append(Object.assign(document.createElement("iframe"), { src: "/repo/" }));
    }));
    assert.match(await said, message);
    assert.match(await said, /^\/repo\/ /);
    await ctx.close();
  }
});

test("a machine is downloaded once, and an update brings only what changed", { timeout: 60_000 * slow }, async () => {
  root = join(tmp, "v1"); seen = {}; trouble = {};
  const ctx = await browser.newContext(), { page, frame } = await visit(ctx), large = () => Object.entries(seen).filter(([f]) => /^(linux\.|unkernel|alpine)/.test(f));
  assert.match(await uname(frame), /Linux/);
  await kept(page);
  assert.ok(large().length > 2);
  assert.deepEqual(large().filter(([, n]) => n > 1), []);

  root = join(tmp, "v2"); seen = {};
  await page.reload();
  await page.waitForFunction(() => {
    const d = document.querySelector("iframe")?.contentDocument, h1 = d?.querySelector("h1");
    return h1 && getComputedStyle(h1).color === "rgb(2, 2, 2)";
  });
  const next = await (await page.waitForSelector("iframe")).contentFrame();
  assert.match(await uname(next), /Linux/);
  await page.evaluate(async () => { while ((await caches.keys()).length !== 1 || !(await caches.match("/repo/_fullstatic/offline-ready"))) await new Promise((r) => setTimeout(r, 50)); });
  assert.ok(seen["page.js"]);
  assert.deepEqual(large(), []);
  await ctx.close();
});
