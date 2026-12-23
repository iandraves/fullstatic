// How the starter app, or the demo, feels on a weak device: slow processor cores, slow 4G.
//   node bench/weak.mjs [--demo] [--json] [--check]
//   SLOW=5 node bench/weak.mjs    stops the browser more of the time
// Chromium's own throttling leaves workers alone, and the server runs in one. So this stops and continues all of the
// browser's processes many times a second, and on macOS keeps them on the efficiency cores. It measures how much slower
// that makes the browser than this computer at full speed, and prints it. It is an imitation of a weak device, not one.
import { execFileSync, spawn } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { cpus, platform, tmpdir } from "node:os";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { chromium } from "playwright-core";
import { findChromium } from "../test/chromium.mjs";

const cli = fileURLToPath(new URL("../dist/cli.js", import.meta.url)), tmp = mkdtempSync(join(tmpdir(), "fullstatic-weak-"));
const RTT = 150, BYTES_PER_MS = 1.6e6 / 8 / 1000; // Lighthouse's slow 4G
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".wasm": "application/wasm", ".css": "text/css", ".svg": "image/svg+xml" };
const demo = process.argv.includes("--demo"), dir = demo ? fileURLToPath(new URL("../examples/platform", import.meta.url)) : join(tmp, "app"), run = (...a) => execFileSync(process.execPath, [cli, ...a], { stdio: "ignore" });
if (!demo) run("init", dir);
run("build", "--dir", dir);

// A static host at the far end of one slow connection. Text is gzipped, as GitHub Pages does.
let free = 0, sent = 0, slow = true; const log = [];
const site = createServer(async (q, r) => {
  let f = join(dir, "dist", new URL(q.url, "http://x").pathname); if (f.endsWith("/")) f += "index.html";
  const ok = existsSync(f) && statSync(f).isFile(), type = TYPES[extname(f)] ?? "application/octet-stream";
  let body = ok ? readFileSync(f) : Buffer.from("no"), code = ok ? 200 : 404; const h = { "content-type": type, "cache-control": "max-age=600", "accept-ranges": "bytes" };
  const m = /^bytes=(\d+)-(\d*)$/.exec(q.headers.range ?? "");
  if (m && ok) { const to = Math.min(m[2] ? +m[2] : body.length - 1, body.length - 1); h["content-range"] = `bytes ${m[1]}-${to}/${body.length}`; body = body.subarray(+m[1], to + 1); code = 206; }
  else if (/text|javascript|svg/.test(type)) { body = gzipSync(body); h["content-encoding"] = "gzip"; }
  sent += body.length; log.push([Math.round(performance.now()), q.url, body.length]);
  if (slow) await new Promise((s) => setTimeout(s, RTT));
  r.writeHead(code, { ...h, "content-length": body.length });
  for (let i = 0; i < body.length; i += 4096) { const c = body.subarray(i, i + 4096); if (slow) { const now = performance.now(); free = Math.max(free, now) + c.length / BYTES_PER_MS; if (free - now > 5) await new Promise((s) => setTimeout(s, free - now)); } if (r.destroyed) return; r.write(c); }
  r.end();
}).listen(0);
const url = `http://localhost:${site.address().port}/`;

const real = findChromium(), mac = platform() === "darwin", wrapper = join(tmp, "chromium");
writeFileSync(wrapper, `#!/bin/sh\necho $$ > "${tmp}/pid"\nexec ${mac ? "taskpolicy -b " : ""}"${real}" "$@"\n`); chmodSync(wrapper, 0o755);
const LOOP = "(() => { const t = performance.now(); let x = 0; for (let i = 0; i < 4e7; i++) x = (x * 31 + i) | 0; return performance.now() - t + (x & 0); })()";
const speed = async (page) => ({ page: await page.evaluate(LOOP), worker: await page.evaluate((l) => new Promise((ok) => { const w = new Worker(URL.createObjectURL(new Blob([`postMessage(${l})`]))); w.onmessage = (e) => ok(e.data); }), LOOP) });
const launch = (weak) => chromium.launch({ executablePath: weak ? wrapper : real, args: ["--enable-precise-memory-info"] });
const SLOW = Number(process.env.SLOW ?? 3);
function brake() {
  const code = `
    const { execFileSync } = require("node:child_process"), root = Number(process.argv[1]), slow = Number(process.argv[2]);
    const nap = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
    const tree = () => { const rows = execFileSync("ps", ["-axo", "pid=,ppid="], { encoding: "utf8" }).trim().split("\\n").map((l) => l.trim().split(/\\s+/).map(Number)), all = new Set([root]); for (let n = 0; n !== all.size;) { n = all.size; for (const [p, q] of rows) if (all.has(q)) all.add(p); } return [...all]; };
    const send = (sig) => { for (const p of pids) try { process.kill(p, sig); } catch {} };
    let pids = tree(), i = 0;
    for (;;) { if (++i % 60 === 0) pids = tree(); send("SIGSTOP"); nap(4 * (slow - 1)); send("SIGCONT"); nap(4); if (process.ppid === 1) break; }`;
  return spawn(process.execPath, ["-e", code, readFileSync(join(tmp, "pid"), "utf8").trim(), String(SLOW)], { stdio: "ignore" });
}
const memory = () => { const out = execFileSync("ps", ["-axo", "rss,command"], { encoding: "utf8" }).split("\n").filter((l) => l.includes(real.split("/").at(-1)) && l.includes("type=renderer")); return Math.max(0, ...out.map((l) => parseInt(l, 10))) / 1024; };

async function visit(page) {
  const t = performance.now(), at = {}, s0 = sent;
  await page.goto(url, { waitUntil: "commit" });
  const frame = await (await page.waitForSelector("iframe", { state: "attached", timeout: 60_000 })).contentFrame();
  await frame.waitForSelector("form button", { timeout: 60_000 }); at.shown = performance.now() - t; at.shownKB = (sent - s0) / 1000;
  await frame.evaluate(() => fetch("/api/notes").then((r) => r.json())); at.served = performance.now() - t; at.servedKB = (sent - s0) / 1000;
  return { frame, at };
}
/** The demo: the opening, one press on Deploy, and the app that comes up. */
async function visitDemo(page) {
  const t = performance.now(), at = {}, s0 = sent;
  await page.goto(url, { waitUntil: "commit" });
  const frame = await (await page.waitForSelector("iframe", { state: "attached", timeout: 60_000 })).contentFrame();
  await frame.waitForSelector(".plate", { timeout: 60_000 }); at.shown = performance.now() - t;
  await frame.waitForSelector("body[data-ready]", { timeout: 60_000 }); at.served = performance.now() - t; at.servedKB = (sent - s0) / 1000;
  return { frame, at };
}
/** The longest task on the page's main thread, with the browser's own throttling: stopping the processes would count the stops. */
async function longest(rate) {
  const browser = await launch(false), page = await (await browser.newContext()).newPage(), cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate });
  await page.addInitScript(() => { globalThis.__long = []; new PerformanceObserver((l) => l.getEntries().forEach((e) => __long.push(Math.round(e.duration)))).observe({ type: "longtask", buffered: true }); });
  const read = async () => Math.max(0, ...(await Promise.all(page.frames().map((f) => f.evaluate(() => globalThis.__long ?? []).catch(() => [])))).flat());
  await page.goto(url, { waitUntil: "commit" }); await new Promise((r) => setTimeout(r, 5000));
  const start = await read(); let deploy;
  if (demo) { for (const f of page.frames()) await f.evaluate(() => { __long.length = 0; }); await page.frames()[1].evaluate(() => document.getElementById("deploy").click()); await new Promise((r) => setTimeout(r, 7000)); deploy = await read(); }
  await browser.close(); return { start, deploy };
}
const median = (a) => a.sort((x, y) => x - y)[a.length >> 1], out = {};
try {
  const fast = await launch(false), base = await speed(await fast.newPage()); await fast.close();
  const browser = await launch(true), brakes = brake(); let first, again = [], linux;
  if (demo) {
    const page = await (await browser.newContext()).newPage(), w = await speed(page); out["Slowdown: page (times)"] = w.page / base.page; out["Slowdown: worker (times)"] = w.worker / base.worker;
    const { frame, at } = await visitDemo(page); out["First visit: page shown (ms)"] = at.shown; out["First visit: server answered (ms)"] = at.served; out["First visit: downloaded by then (KB)"] = at.servedKB;
    const t = performance.now(); await frame.evaluate(() => document.getElementById("deploy").click());
    await frame.waitForFunction(() => /^Live after/.test(document.querySelector("#log li:last-child")?.textContent), null, { timeout: 60_000 }); out["Deploy: the app answers, as the page says (ms)"] = parseFloat((await frame.textContent("#log li:last-child")).slice(11)) * (/ s,/.test(await frame.textContent("#log li:last-child")) ? 1000 : 1);
    await frame.waitForSelector("#hud:not([hidden])", { timeout: 60_000 }); out["Deploy: from the press to the app pulled apart (ms)"] = performance.now() - t; out["Memory of the tab, two apps (MB)"] = memory();
    for (let i = 0; i < 5; i++) again.push((await visitDemo(page)).at);
  } else {
    const page = await (await browser.newContext()).newPage();
    const w = await speed(page); out["Slowdown: page (times)"] = w.page / base.page; out["Slowdown: worker (times)"] = w.worker / base.worker;
    const v = await visit(page); first = v.at;
    out["First visit: page shown (ms)"] = first.shown; out["First visit: server answered (ms)"] = first.served; out["First visit: downloaded by then (KB)"] = first.servedKB;
    const api = await v.frame.evaluate(async () => { const a = []; for (let i = 0; i < 120; i++) { const t = performance.now(); await (await fetch("/api/notes")).json(); a.push(performance.now() - t); } return a.slice(20).sort((x, y) => x - y); });
    out["API request with a query, median (ms)"] = api[50]; out["API request with a query, 95th percentile (ms)"] = api[95];
    out["Memory of the tab before Linux (MB)"] = memory();
    if (process.argv.includes("--log")) { const t0 = log[0][0]; for (const [t, u, n] of log) console.error(String(t - t0).padStart(6), String(n).padStart(9), u); }
    slow = false; // Linux is timed without waiting for 16 MB over slow 4G
    await v.frame.evaluate(() => fetch("/api/linux").then((r) => r.text()));
    const s = await v.frame.evaluate(() => fetch("/__fullstatic/status").then((r) => r.json())); linux = s.linux.startMs;
    out["Memory of the tab with Linux (MB)"] = memory();
    await page.waitForFunction(async () => (await caches.keys()).length && (await Promise.all((await caches.keys()).map(async (k) => (await (await caches.open(k)).keys()).some((r) => r.url.endsWith("offline-ready"))))).some(Boolean), null, { timeout: 30_000, polling: 300 });
    slow = true;
    for (let i = 0; i < 5; i++) again.push((await visit(page)).at);
  }
  out["Later visits: page shown (ms)"] = median(again.map((v) => v.shown)); out[demo ? "Later visits: the deployed app is back (ms)" : "Later visits: server answered (ms)"] = median(again.map((v) => v.served));
  if (linux) out["Linux: ready, once downloaded (ms)"] = linux;
  brakes.kill(); execFileSync("pkill", ["-CONT", "-f", real]); await browser.close();
  slow = false; const long = await longest(Math.round(out["Slowdown: page (times)"])); out["Longest main-thread task, first visit (ms)"] = long.start; if (demo) out["Longest main-thread task, during a deploy (ms)"] = long.deploy;
} finally { site.close(); site.closeAllConnections(); rmSync(tmp, { recursive: true, force: true }); }

const BUDGET = { "First visit: page shown (ms)": 2000, "Later visits: page shown (ms)": 1000, "Later visits: server answered (ms)": 1000, "API request with a query, 95th percentile (ms)": 50, "Longest main-thread task, first visit (ms)": 50, "Longest main-thread task, during a deploy (ms)": 50 };
if (process.argv.includes("--json")) console.log(JSON.stringify(out));
else { console.log(`${cpus()[0].model}, slowed down as measured below, 1.6 Mbit/s, ${RTT} ms round trip\n`); for (const [k, v] of Object.entries(out)) console.log(`${k.padEnd(52)}${(v >= 100 ? Math.round(v) : v.toFixed(1)).toString().padStart(8)}${BUDGET[k] ? `   budget ${BUDGET[k]}${v > BUDGET[k] ? "  OVER" : ""}` : ""}`); }
if (process.argv.includes("--check") && Object.entries(BUDGET).some(([k, v]) => out[k] > v)) process.exitCode = 1;
