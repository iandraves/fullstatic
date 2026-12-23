import { describe, test, before, after } from "node:test";
import assert from "node:assert/strict";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync, spawn } from "node:child_process";
import { chromium } from "playwright-core";
import { QUERIES } from "./queries.mjs";
import { findChromium, slow } from "./chromium.mjs";

// direct.test.mjs runs all of this in a browser that refuses service workers.
const direct = !!process.env.FULLSTATIC_DIRECT, port = (n) => (direct ? 4750 : 4710) + n, withWorker = { skip: direct && "only a service worker can do this" };
const fixture = fileURLToPath(new URL("fixtures/kitchen", import.meta.url));
const dir = direct ? join(mkdtempSync(join(tmpdir(), "fullstatic-direct-")), "kitchen") : fixture;
const cli = fileURLToPath(new URL("../dist/cli.js", import.meta.url));
let server, browser, url;
async function preview(port, out = "dist") {
  const p = spawn(
    process.execPath,
    [cli, "preview", "--dir", dir, "--base", "/repo/", "--port", String(port), "--out", out],
    { stdio: ["ignore", "ignore", "pipe"] }
  );
  await new Promise((r) => p.stderr.once("data", r));
  return [p, `http://localhost:${port}/repo/`];
}
/** What browsers say that are inside other apps, for example */
const refuse = () => { ServiceWorkerContainer.prototype.register = () => Promise.reject(new TypeError("Failed to register a ServiceWorker: An unknown error occurred when fetching the script.")); };
before(async () => {
  if (direct) cpSync(fixture, dir, { recursive: true, filter: (f) => !/dist2?$|\.fullstatic$/.test(f) });
  execFileSync(process.execPath, [cli, "build", "--dir", dir], { stdio: "ignore" });
  execFileSync(process.execPath, [cli, "build", "--dir", dir, "--out", "dist2"], { stdio: "ignore" });
  [server, url] = await preview(port(0));
  browser = await chromium.launch({ executablePath: findChromium() });
  if (direct) {
    const make = browser.newContext.bind(browser);
    browser.newContext = async (options) => { const ctx = await make(options); await ctx.addInitScript(refuse); return ctx; };
  }
});
after(async () => { await browser?.close(); server?.kill(); if (direct) rmSync(join(dir, ".."), { recursive: true }); });

async function open(ctx, at = "", site = url) {
  ctx.setDefaultTimeout(8000 * slow);
  const page = await ctx.newPage();
  page.on("pageerror", (e) => console.log("pageerror", e.message));
  page.on("console", (m) => { if (m.type() === "error" && !/status of 4/.test(m.text())) console.log("console:", m.text()); });
  await page.goto(site + at);
  await page.waitForSelector(".ready");
  const frame = await (await page.waitForSelector("iframe")).contentFrame();
  await frame.waitForLoadState();
  return { page, frame };
}
const api = (frame, path, init) => frame.evaluate(async ([p, i]) => {
  const r = await fetch(p, i);
  return { status: r.status, text: await r.text() };
}, [path, init]);
const post = (body) => ({ method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } });

describe("in a browser", { concurrency: slow > 1 ? 1 : 4, timeout: 40_000 * slow }, () => {
test("first visit: static files, server, database, cookies", async () => {
  const ctx = await browser.newContext(), { page, frame } = await open(ctx);
  assert.equal(await frame.textContent("h1"), "Kitchen sink");
  assert.equal(await frame.evaluate(() => getComputedStyle(document.querySelector("h1")).color), "rgb(1, 2, 3)");
  assert.equal(await frame.evaluate(() => document.body.dataset.ts), "1");
  assert.equal(await page.title(), "Kitchen sink"); assert.equal(page.url(), url);
  assert.equal(JSON.parse((await api(frame, "/api/notes")).text)[0].text, "first");
  await api(frame, "/api/signup", post({ email: "a@b.co", password: "long enough", role: "admin" }));
  assert.equal((await api(frame, "/api/me")).text, "null");
  await api(frame, "/api/login", post({ email: "a@b.co", password: "long enough" }));
  assert.equal(JSON.parse((await api(frame, "/api/me")).text).email, "a@b.co");
  assert.equal(await frame.evaluate(() => document.cookie), "");
  assert.deepEqual(await frame.evaluate(async () => {
    const r = await fetch("/style.css", { headers: { range: "bytes=0-1" } });
    return [r.status, await r.text()];
  }), [206, "h1"]);
  await ctx.close();
});

test("queries give what they give on Node", async () => {
  const ctx = await browser.newContext(), { frame } = await open(ctx);
  const ask = (query, params) => frame.evaluate(async (body) => (await fetch("/__fullstatic/sql", { method: "POST", body })).json(), JSON.stringify({ query, params }));
  for (const [text, params, gives] of QUERIES) {
    // JSON has no large integers: they come as text, and go into the query itself.
    const [big] = params.filter((p) => typeof p === "bigint"), answer = await (big ? ask(text.replace("?", big), []) : ask(text, params));
    if (gives instanceof RegExp) assert.match(answer.error, gives, text);
    else assert.deepEqual(answer.rows, JSON.parse(JSON.stringify(gives, (_, v) => typeof v === "bigint" ? String(v) : v)), text);
  }
  await ctx.close();
});

test("everything that a page can load: pictures, styles, scripts, frames, older requests", async () => {
  const ctx = await browser.newContext(), { page, frame } = await open(ctx, "loads");
  await frame.waitForFunction(() => document.readyState === "complete" && document.body.dataset.done);
  // What the page's HTML has: files of the site, and answers of the server
  assert.deepEqual(await frame.evaluate(() => [...document.images].map((i) => [i.id, i.naturalWidth])), [["file", 8], ["set", 8], ["server", 16], ["made", 8], ["html", 8], ["html-server", 16]]);
  assert.deepEqual(await frame.evaluate(() => ({ ...document.body.dataset })), { done: "yes", classic: "server script", root: "lib", map: "lib", late: "lib", worker: "worker" });
  assert.equal(await frame.evaluate(() => getComputedStyle(document.querySelector("#styled")).color), "rgb(4, 5, 6)");
  // A picture that a stylesheet names from the root of the site
  assert.equal(await frame.evaluate(async () => {
    const i = new Image(); i.src = /url\("(.+)"\)/.exec(getComputedStyle(document.querySelector("#styled")).backgroundImage)[1]; await i.decode(); return i.naturalWidth;
  }), 8);
  assert.equal(await (await (await frame.waitForSelector("iframe")).contentFrame()).textContent("#q"), "?framed=1");
  const old = (method, path, { type = "", body, headers = {}, stop } = {}) => frame.evaluate(([method, path, type, body, headers, stop]) => new Promise((done) => {
    const x = new XMLHttpRequest(), seen = [];
    x.open(method, path); x.responseType = type;
    for (const [k, v] of Object.entries(headers)) x.setRequestHeader(k, v);
    x.onreadystatechange = () => seen.push(x.readyState);
    for (const e of ["load", "error", "abort", "timeout"]) x.addEventListener(e, () => seen.push(e));
    x.onloadend = () => done({ seen: [...new Set(seen)], status: x.status, type: x.getResponseHeader("content-type"), body: x.response instanceof ArrayBuffer ? x.response.byteLength : x.response, url: x.responseURL });
    if (stop === "timeout") x.timeout = 200;
    x.send(body);
    if (stop === "abort") setTimeout(() => x.abort(), 100);
  }), [method, path, type, body, headers, stop]);
  const echo = await old("POST", "/api/echo", { type: "json", body: "hello", headers: { "x-a": "1" } });
  assert.equal(echo.body.body, "hello"); assert.deepEqual(echo.seen, [2, 3, 4, "load"]); assert.equal(echo.status, 200);
  assert.equal((await old("GET", "/style.css")).body.trim(), "h1 { color: rgb(1, 2, 3); }");
  assert.equal((await old("GET", "/pixel.svg", { type: "arraybuffer" })).body, readFileSync(join(dir, "public/pixel.svg")).length);
  assert.equal((await old("GET", "/nothing")).status, 404);
  assert.equal((await old("GET", "/old")).body.includes("?moved=1"), true);
  assert.deepEqual((await old("GET", "/api/events", { stop: "abort" })).seen.at(-1), "abort");
  assert.deepEqual((await old("GET", "/api/events", { stop: "timeout" })).seen.at(-1), "timeout");
  // fetch: redirects, stopping, a body that streams, and what an answer says about itself
  assert.deepEqual(await frame.evaluate(async () => {
    const moved = await fetch("/old"), stopped = await fetch("/api/endless", { signal: AbortSignal.timeout(100) }).then((r) => r.text()).catch((e) => /^(Abort|Timeout)Error$/.test(e.name));
    const head = await fetch("/pixel.svg", { method: "HEAD" }), form = new FormData(); form.set("x", "from a form");
    return [moved.redirected, new URL(moved.url).search, stopped, head.headers.get("content-type"), (await (await fetch("/form", { method: "POST", body: form })).text()).includes("from a form")];
  }), [true, "?moved=1", true, "image/svg+xml", true]);
  assert.equal(await frame.evaluate(async () => {
    const sent = navigator.sendBeacon("/api/notes", '{"text":"beacon"}');
    for (let i = 0; i < 40; i++) { if ((await (await fetch("/api/notes")).text()).includes("beacon")) return sent; await new Promise((r) => setTimeout(r, 50)); }
  }), true);
  // Back and forth, and a page that a script opens
  await frame.evaluate(() => { location.assign("/page?second=1"); }); await page.waitForURL(`${url}page?second=1`);
  await page.goBack(); await page.waitForURL(`${url}loads`); await frame.waitForSelector("#file");
  await page.goForward(); await page.waitForURL(`${url}page?second=1`); await frame.waitForSelector("#q", { state: "attached" });
  await frame.evaluate(() => { location.reload(); }); await page.waitForTimeout(300); await frame.waitForSelector("#q", { state: "attached" });
  assert.equal(await frame.textContent("#q"), "?second=1");
  await ctx.close();
});

test("tabs with and without a service worker share one server", { skip: direct && "covered by the other run" }, async () => {
  for (const first of [true, false]) {
    const ctx = await browser.newContext(), tab = async (worker) => {
      const page = await ctx.newPage(); ctx.setDefaultTimeout(8000 * slow);
      if (!worker) await page.addInitScript(refuse);
      await page.goto(url); await page.waitForSelector(".ready");
      return { page, frame: await (await page.waitForSelector("iframe")).contentFrame() };
    };
    const a = await tab(first), b = await tab(!first);
    await b.frame.evaluate(() => new Promise((ok) => { window.got = []; const es = new EventSource("/api/events"); es.addEventListener("notes", (e) => got.push(JSON.parse(e.data).text)); es.onopen = ok; }));
    await api(a.frame, "/api/notes", post({ text: "from a" }));
    await b.frame.waitForFunction(() => got.includes("from a"));
    await api(b.frame, "/api/notes", post({ text: "from b" }));
    assert.match((await api(a.frame, "/api/notes")).text, /from a.*from b/);
    // The tab that runs the app goes, and the other one takes over.
    await a.page.close();
    assert.match((await api(b.frame, "/api/notes")).text, /from a.*from b/);
    await b.frame.waitForFunction(() => { void fetch("/api/notes", { method: "POST", body: '{"text":"later"}' }); return got.includes("later"); }, null, { polling: 200 });
    await ctx.close();
  }
});

test("downloads: links to the server, answers that are attachments, and blobs", async () => {
  const ctx = await browser.newContext(), { page, frame } = await open(ctx);
  const get = async (start) => {
    const [d] = await Promise.all([page.waitForEvent("download"), frame.evaluate(start)]);
    return [d.suggestedFilename(), readFileSync(await d.path(), "utf8")];
  };
  await frame.evaluate(() => {
    globalThis.link = (props) => Object.assign(document.createElement("a"), props);
    document.body.append(link({ id: "kept", href: "/report.csv", download: "" }), link({ id: "sent", href: "/report.csv?attach" }));
  });
  assert.deepEqual(await get(() => document.querySelector("#kept").click()), ["report.csv", "a,b\n1,2\n"]);
  assert.deepEqual(await get(() => document.querySelector("#sent").click()), ["säles.csv", "a,b\n1,2\n"]);
  assert.deepEqual(await get(() => link({ href: "/report.csv", download: "mine.csv" }).click()), ["mine.csv", "a,b\n1,2\n"]);
  assert.deepEqual(await get(() => link({ href: URL.createObjectURL(new Blob(["made here"])), download: "blob.txt" }).click()), ["blob.txt", "made here"]);
  assert.equal(page.url(), url);
  await ctx.close();
});

test("scripts in a page may import packages and TypeScript", async () => {
  const ctx = await browser.newContext(), { frame } = await open(ctx, "inline.html");
  await frame.waitForFunction(() => document.body.dataset.inline === "function" && document.body.dataset.ts === "1");
  await ctx.close();
});

test("an endless answer waits for its reader", async () => {
  const ctx = await browser.newContext(), { frame } = await open(ctx);
  const made = await frame.evaluate(async () => {
    const r = (await fetch("/api/endless")).body.getReader(); for (let i = 0; i < 5; i++) await r.read();
    await new Promise((ok) => setTimeout(ok, 700)); const n = await (await fetch("/api/sent")).json(); await r.cancel(); return n;
  });
  assert.ok(made < 3000, `${made} chunks of 64 KB were made for 5 that were read`);
  await ctx.close();
});

test("a terminal: type, reload, go on with the same program while another tab runs the app", async () => {
  const ctx = await browser.newContext(), other = await open(ctx); let { page, frame } = await open(ctx, "terminal.html");
  const shows = (text) => frame.waitForFunction((t) => {
    const b = globalThis.view?.xterm.buffer.active;
    for (let i = 0; i < (b?.length ?? 0); i++) if (b.getLine(i).translateToString(true) === t) return true;
  }, text);
  await shows("ready"); await frame.evaluate(() => view.type("one\r")); await shows("got one");
  await page.reload(); frame = await (await page.waitForSelector("iframe")).contentFrame();
  await shows("got one"); await frame.evaluate(() => view.type("two\r")); await shows("got two");
  // The tab that ran the app goes, and Linux with it: the program starts again.
  await other.page.close(); await page.reload(); frame = await (await page.waitForSelector("iframe")).contentFrame();
  await shows("ready"); await frame.evaluate(() => view.type("three\r")); await shows("got three");
  assert.ok(
    await frame.evaluate(
      () => document.querySelector(".xterm-screen").getBoundingClientRect().bottom <= document.querySelector("#t").getBoundingClientRect().bottom - 10
    )
  );
  await ctx.close();
});

test("Linux and its files survive a crash and a reload", async () => {
  const ctx = await browser.newContext();
  const { page, frame } = await open(ctx);
  const sh = (f, c) => api(f, "/api/sh", { method: "POST", body: c });
  await sh(frame, "echo mine > /data/mine.txt; dd if=/dev/zero of=/data/zeros bs=1M count=20 conv=fsync");
  assert.match((await sh(frame, "poweroff -f; sleep 5")).text, /Linux stopped/);
  assert.match((await sh(frame, "cat /data/mine.txt")).text, /mine/);
  await page.waitForTimeout(500);
  await page.reload();
  const again = await (await page.waitForSelector("iframe")).contentFrame();
  await again.waitForLoadState();
  assert.match((await sh(again, "cat /data/mine.txt; ls -l /data/zeros")).text, /mine[\s\S]*20971520/);
  await ctx.close();
});

test("navigation: redirects, forms, the address bar, deep links, reload", async () => {
  const ctx = await browser.newContext(), { page, frame } = await open(ctx);
  await frame.click("#go"); await frame.waitForSelector("#q", { state: "attached" });
  await page.waitForURL(`${url}page?moved=1`); assert.equal(await page.title(), "page");
  assert.equal(await frame.textContent("#q"), "?moved=1");
  await frame.click("#home"); await frame.waitForSelector("form"); await page.waitForURL(url);
  await frame.click("button"); assert.equal(await (await frame.waitForSelector("#out")).textContent(), "posted");
  await frame.evaluate(() => { location.href = "/away"; });
  await frame.waitForSelector("#q", { state: "attached" });
  await page.waitForURL(`${url}page`);
  await page.reload();
  await (await (await page.waitForSelector("iframe")).contentFrame()).waitForSelector("#q", { state: "attached" });
  await ctx.close();
  // A visitor whose very first page is a deep link gets the host's 404 page.
  const fresh = await browser.newContext(), deep = await open(fresh, "page?x=1");
  await deep.frame.waitForSelector("#q", { state: "attached" });
  assert.equal(await deep.frame.textContent("#q"), "?x=1");
  assert.equal(deep.page.url(), `${url}page?x=1`);
  await fresh.close();
});

test("linux: resumes, runs programs, shares files, streams", async () => {
  const ctx = await browser.newContext(), { frame } = await open(ctx);
  assert.deepEqual(JSON.parse((await api(frame, "/api/linux")).text), { kernel: "Linux aarch64", python: "42" });
  assert.match((await api(frame, "/api/python")).text, /python says hi/);
  assert.equal((await api(frame, "/api/shared")).text, "from the server\nfrom linux\n");
  assert.equal((await api(frame, "/api/lines")).text, "1\n2\n3\n");
  await ctx.close();
});

test("two tabs share one server, live; the second takes over; data survives; works offline", async () => {
  const [own, at] = await preview(port(2));
  const ctx = await browser.newContext();
  const a = await open(ctx, "", at);
  const b = await open(ctx, "", at);
  await b.frame.evaluate(() => new Promise((ok) => {
    window.got = [];
    const es = new EventSource("/api/events");
    es.addEventListener("notes", (e) => window.got.push(JSON.parse(e.data).text));
    es.onopen = ok;
  }));
  await api(a.frame, "/api/notes", post({ text: "from a" }));
  await b.frame.waitForFunction(() => window.got.includes("from a"));
  await api(a.frame, "/api/shared");
  await a.page.close();
  const after = JSON.parse((await api(b.frame, "/api/notes")).text);
  assert.deepEqual(after.map((n) => n.text), ["first", "from a"]);
  await b.frame.waitForFunction(() => {
    void fetch("/api/notes", { method: "POST", body: '{"text":"again"}' });
    return window.got.includes("again");
  }, null, { polling: 200 });
  if (direct) { own.kill(); return ctx.close(); }
  // Everything the site needs is kept once the app has been open for a moment.
  await b.page.evaluate(async () => { for (
    const end = Date.now() + 10000; !(await caches.match("/repo/_fullstatic/offline-ready"));
  ) {
    if (Date.now() > end) throw new Error("not ready for offline use");
    await new Promise((r) => setTimeout(r, 50));
  } });
  await ctx.setOffline(true); own.kill();
  try {
    const { frame } = await open(ctx, "page", at); await frame.waitForSelector("#q", { state: "attached" });
    assert.equal(JSON.parse((await api(frame, "/api/linux")).text).python, "42");
  } finally { await ctx.setOffline(false); }
  await ctx.close();
});

test("the browser stops the service worker: requests and event streams recover", async () => {
  const ctx = await browser.newContext(), { page, frame } = await open(ctx);
  await frame.evaluate(() => new Promise((ok) => {
    window.got = [];
    window.opened = 0;
    const es = new EventSource("/api/events");
    es.addEventListener("notes", (e) => window.got.push(JSON.parse(e.data).text));
    es.onopen = () => { window.opened++; ok(); };
  }));
  const cdp = await ctx.newCDPSession(page);
  await cdp.send("ServiceWorker.enable"); await cdp.send("ServiceWorker.stopAllWorkers");
  assert.equal((await api(frame, "/api/notes")).status, 200);
  await frame.waitForFunction(() => {
    void fetch("/api/notes", { method: "POST", body: '{"text":"later"}' });
    return window.got.includes("later");
  }, null, { polling: 200 });
  await ctx.close();
});

test("the app crashes: it restarts with its data", async () => {
  const ctx = await browser.newContext(), { page, frame } = await open(ctx);
  await api(frame, "/api/notes", post({ text: "committed" }));
  await frame.evaluate(() => top.postMessage({ fullstatic: "restart" }, location.origin));
  await page.waitForTimeout(5);
  assert.match((await api(frame, "/api/notes")).text, /committed/);
  await ctx.close();
});

test("the app is stopped in the middle of an endless query, and starts with its data", async () => {
  const ctx = await browser.newContext(), { page, frame } = await open(ctx), errors = [];
  await frame.evaluate(() => fetch("/api/notes", { method: "POST", body: JSON.stringify({ text: "still here" }) }));
  page.on("console", (m) => /removeVfs|in memory/.test(m.text()) && errors.push(m.text()));
  await frame.evaluate(() => {
    fetch("/__fullstatic/sql", { method: "POST", body: JSON.stringify({ query: "with recursive x(i) as (select 1 union all select i + 1 from x) select count(*) from x" }) }).catch(() => {});
    setTimeout(() => parent.postMessage({ fullstatic: "restart" }, location.origin), 300);
  });
  await page.waitForTimeout(400);
  const notes = () => frame.evaluate(async () => (await fetch("/api/notes")).text());
  let text = ""; for (let i = 0; i < 40 && !text.includes("still here"); i++) { text = await notes().catch(() => ""); await page.waitForTimeout(250); }
  assert.match(text, /still here/); assert.deepEqual(errors, []);
  await page.close();

  // The files stay taken for longer than usual. The app waits, instead of starting without its data.
  const other = await ctx.newPage(); await other.goto(`${url}_fullstatic/LICENSES.txt`);
  const held = await other.evaluate(() => new Promise((done) => {
    const hold = async () => {
      const files = async (dir, list = []) => { for await (const e of dir.values()) e.kind === "file" ? list.push(e) : await files(e, list); return list; };
      const all = [];
      for (const f of await files(await navigator.storage.getDirectory())) for (let i = 0; i < 60; i++) {
        try { all.push(await f.createSyncAccessHandle()); break; } catch { await new Promise((r) => setTimeout(r, 50)); }
      }
      postMessage(all.length); setTimeout(() => { for (const h of all) h.close(); }, 4000);
    };
    const w = new Worker(URL.createObjectURL(new Blob([`(${hold})()`]))); w.onmessage = (e) => done(e.data);
  }));
  assert.ok(held > 0, "the test holds the files");
  const again = await open(ctx);
  assert.match(await again.frame.evaluate(async () => (await fetch("/api/notes")).text()), /still here/);
  await ctx.close();
});

test("a new version replaces the old one and keeps the data", async () => {
  const [own, at] = await preview(port(3), "dist2");
  const ctx = await browser.newContext();
  const { page, frame } = await open(ctx, "", at);
  await api(frame, "/api/notes", post({ text: "from v1" }));
  writeFileSync(join(dir, "public/style.css"), "h1 { color: rgb(9, 9, 9); }\n");
  try {
    execFileSync(process.execPath, [cli, "build", "--dir", dir, "--out", "dist2"], { stdio: "ignore" });
  } finally { writeFileSync(join(dir, "public/style.css"), "h1 { color: rgb(1, 2, 3); }\n"); }
  await page.goto(at);
  await page.waitForFunction(() => {
    const f = document.querySelector("iframe")?.contentDocument, h = f?.querySelector("h1");
    return h && f.defaultView.getComputedStyle(h).color === "rgb(9, 9, 9)";
  });
  assert.match((await api(await (await page.waitForSelector("iframe")).contentFrame(), "/api/notes")).text, /from v1/);
  own.kill(); await ctx.close();
});

test("a new version that takes long to arrive never interrupts, and never waits without a reason", withWorker, async () => {
  const next = join(mkdtempSync(join(tmpdir(), "fullstatic-next-")), "kitchen");
  cpSync(dir, next, { recursive: true, filter: (f) => !/dist2?$|\.fullstatic$/.test(f) });
  writeFileSync(join(next, "public/style.css"), "h1 { color: rgb(7, 7, 7); }\n");
  await new Promise((r) => spawn(process.execPath, [cli, "build", "--dir", next], { stdio: "ignore" }).on("exit", r));
  const at = (version) => join(version === 1 ? dir : next, "dist"), types = { html: "text/html", js: "text/javascript", css: "text/css" };
  let version = 1, delay = 0;
  const own = createServer(async (req, res) => {
    const path = new URL(req.url, "http://x").pathname.replace("/repo/", "/").replace(/\/$/, "/index.html"), from = at(version);
    if (path === "/fullstatic-sw.js") await new Promise((r) => setTimeout(r, delay));
    try { res.writeHead(200, { "content-type": types[path.split(".").pop()] ?? "application/octet-stream" }).end(readFileSync(join(from, path))); }
    catch { res.writeHead(404).end(); }
  }).listen(port(5));
  const marks = [1, 2].map((v) => /__VERSION__ = "(\w+)"/.exec(readFileSync(join(at(v), "fullstatic-sw.js"), "utf8"))[1]);
  assert.notEqual(marks[0], marks[1]);
  const shows = (page, v) => page.waitForFunction((v) => document.querySelector("iframe") && JSON.parse(document.querySelector("#fullstatic").textContent).version === v, marks[v - 1]);
  try {
    for (const touched of [false, true]) {
      version = 1; delay = 0;
      const ctx = await browser.newContext(), { page, frame } = await open(ctx, "", `http://localhost:${port(5)}/repo/`);
      await api(frame, "/api/notes", post({ text: "kept" }));
      // The old version has to be complete: its files are gone from the server from now on.
      await page.evaluate(async () => { while (!(await caches.match("/repo/_fullstatic/offline-ready"))) await new Promise((r) => setTimeout(r, 50)); });
      version = 2; delay = 5000;
      await page.reload(); await shows(page, 1);
      // Neither an open stream nor a request without an end may hold the new version back.
      await (await (await page.waitForSelector("iframe")).contentFrame()).evaluate(() => { new EventSource("/api/events"); fetch("/api/sh", { method: "POST", body: "sleep 100" }).catch(() => {}); });
      if (touched) {
        await page.frameLocator("iframe").locator("h1").click();
        await page.waitForTimeout(6500);
        await shows(page, 1);
        delay = 0; await page.reload();
      }
      await shows(page, 2);
      assert.match((await api(await (await page.waitForSelector("iframe")).contentFrame(), "/api/notes")).text, /kept/);
      await ctx.close();
    }
  } finally { own.close(); own.closeAllConnections(); rmSync(join(next, ".."), { recursive: true }); }
});

test("dev: reloads on a change, shows a build error, recovers when it is undone", async () => {
  const root = mkdtempSync(join(tmpdir(), "fullstatic-dev-"));
  const write = (f, s) => { mkdirSync(join(root, f, ".."), { recursive: true }); writeFileSync(join(root, f), s); };
  const good = 'export default { fetch: () => new Response("api") };';
  write("server.js", good); write("public/index.html", "<!doctype html><p id=v>one</p>");
  const p = spawn(process.execPath, [cli, "dev", "--dir", root, "--port", String(port(4))], { stdio: ["ignore", "ignore", "pipe"] });
  await new Promise((r) => p.stderr.on("data", (d) => /ready/.test(d) && r()));
  const ctx = await browser.newContext(), page = await ctx.newPage(); ctx.setDefaultTimeout(8000 * slow);
  try {
    await page.goto(`http://localhost:${port(4)}/`);
    const shows = (t) => page.waitForFunction(
      (t) => document.querySelector("iframe")?.contentDocument?.querySelector("#v")?.textContent === t
        && !document.documentElement.classList.contains("failed"),
      t
    );
    await shows("one"); write("public/index.html", "<!doctype html><p id=v>two</p>"); await shows("two");
    write("server.js", "export default {");
    await page.waitForFunction(() => /server\.js:1:\d+/.test(document.getElementById("status").textContent));
    write("server.js", good); await shows("two");
  } finally { p.kill(); await ctx.close(); rmSync(root, { recursive: true, force: true }); }
});

test("profiles: separate cookies side by side", async () => {
  const ctx = await browser.newContext(), { page, frame } = await open(ctx);
  await api(frame, "/api/signup", post({ email: "p@b.co", password: "long enough" }));
  await frame.evaluate(() => { for (const p of ["one", "two"]) {
    const f = document.createElement("iframe");
    f.name = p;
    f.src = `/page?__profile=${p}`;
    document.body.append(f);
  } });
  const inner = async (n) => {
    for (const end = Date.now() + 8000; Date.now() < end;) {
      const f = page.frame({ name: n });
      if (f && await f.$("#q").catch(() => null)) return f;
      await new Promise((r) => setTimeout(r, 30));
    } throw new Error(`frame ${n} did not load`);
  };
  const one = await inner("one"), two = await inner("two");
  assert.equal(await one.textContent("#q"), "");
  await api(one, "/api/login", post({ email: "p@b.co", password: "long enough" }));
  assert.match((await api(one, "/api/me")).text, /p@b\.co/);
  assert.equal((await api(two, "/api/me")).text, "null");
  assert.equal((await api(frame, "/api/me")).text, "null");
  await one.click("#home"); await one.waitForSelector("h1"); assert.match((await api(one, "/api/me")).text, /p@b\.co/);
  await ctx.close();
});

test("export, reset, import: an app moves, and a bad file changes nothing", async () => {
  const ctx = await browser.newContext(), { page, frame } = await open(ctx);
  const texts = (f) => f.evaluate(async () => (await (await fetch("/api/notes")).json()).map((n) => n.text));
  await api(frame, "/api/notes", post({ text: "precious" })); await api(frame, "/api/shared");
  await page.keyboard.press("Control+Backquote"); await page.click("text=Files");
  await page.waitForSelector('text="/data/out.txt"');
  const [download] = await Promise.all([page.waitForEvent("download"), page.click("text=Export data")]);
  assert.match(download.suggestedFilename(), /\.fullstatic$/);
  const file = join(mkdtempSync(join(tmpdir(), "fullstatic-")), "a.fullstatic"); await download.saveAs(file);

  const reloaded = async (act) => {
    const l = page.waitForEvent("load");
    await act();
    await l;
    const f = await (await page.waitForSelector("iframe")).contentFrame();
    await f.waitForLoadState();
    return f;
  };
  let f = await reloaded(async () => { await page.click("text=Erase data"); await page.click("text=Erase all data?"); });
  assert.deepEqual(await texts(f), ["first"]);

  await page.keyboard.press("Control+Backquote"); await page.click("text=Files");
  await page.setInputFiles(
    "input[type=file]",
    { name: "cut.fullstatic", mimeType: "", buffer: readFileSync(file).subarray(0, 9000) }
  );
  await page.waitForSelector("text=incomplete"); assert.deepEqual(await texts(f), ["first"]);
  f = await reloaded(() => page.setInputFiles("input[type=file]", file));
  assert.ok((await texts(f)).includes("precious"));
  assert.equal(
    await f.evaluate(async () => (await (await fetch("/__fullstatic/files")).json()).some((x) => x.path === "/out.txt")),
    true
  );

  // The same file opens on Node.
  const data = mkdtempSync(join(tmpdir(), "fullstatic-"));
  const run = (...a) => execFileSync(
    process.execPath,
    [cli, ...a, "--dir", dir, "--data", data],
    { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }
  );
  run("import", file); assert.match(run("sql", "select text from notes"), /precious/);
  await ctx.close();
});

test("plain hosts: no range requests, index.html for every path", async () => {
  const root = join(dir, "dist");
  const types = { ".html": "text/html", ".js": "text/javascript", ".wasm": "application/wasm" };
  const host = createServer((q, r) => {
    let f = join(root, new URL(q.url, "http://x").pathname);
    if (!existsSync(f) || statSync(f).isDirectory()) f = join(root, "index.html");
    r.writeHead(200, { "content-type": types[extname(f)] ?? "application/octet-stream" }); r.end(readFileSync(f));
  });
  await new Promise((r) => host.listen(0, r));
  const ctx = await browser.newContext();
  ctx.setDefaultTimeout(8000 * slow);
  const page = await ctx.newPage(), site = `http://localhost:${host.address().port}/`;
  await page.goto(`${site}some/deep/link?x=1`);
  await page.waitForSelector(".ready");
  const frame = await (await page.waitForSelector("iframe")).contentFrame(); await frame.waitForLoadState();
  assert.equal(page.url(), `${site}some/deep/link?x=1`);
  assert.equal(JSON.parse((await api(frame, "/api/linux")).text).python, "42");
  await ctx.close(); host.closeAllConnections(); host.close();
});
});
