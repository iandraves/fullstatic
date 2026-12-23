// Measures fullstatic in a real browser: node bench/run.mjs [--json]. Needs a Chromium (CHROMIUM=/path) and python3.
import { execFileSync, spawn } from "node:child_process";
import { readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { cpus } from "node:os";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { chromium } from "playwright-core";
import { findChromium } from "../test/chromium.mjs";

const dir = fileURLToPath(new URL("app", import.meta.url)), cli = fileURLToPath(new URL("../dist/cli.js", import.meta.url)), out = {};
const median = (a) => a.sort((x, y) => x - y)[a.length >> 1];
const build = () => { const t = performance.now(); execFileSync(process.execPath, [cli, "build", "--dir", dir], { stdio: "ignore" }); return performance.now() - t; };
rmSync(`${dir}/.fullstatic`, { recursive: true, force: true });
out["Build an image with Python, cold (ms)"] = build(); out["The same build, nothing changed (ms)"] = build();
const site = (f) => `${dir}/dist/${f}`;
out["Transferred before the app shows, gzipped (KB)"] = ["index.html", "fullstatic-sw.js", "_fullstatic/page.js", "_fullstatic/worker.js", "_fullstatic/sqlite3.wasm.gz", "_fullstatic/server.js", "_fullstatic/bridge.js"].reduce((n, f) => n + (f.endsWith(".gz") ? statSync(site(f)).size : gzipSync(readFileSync(site(f))).length), 0) / 1000;
out["Linux image, loaded in the background (MB)"] = readdirSync(site("_fullstatic")).filter((f) => /^linux\.|^unkernel|^alpine/.test(f)).reduce((n, f) => n + statSync(site(`_fullstatic/${f}`)).size, 0) / 1e6;

const server = spawn(process.execPath, [cli, "preview", "--dir", dir, "--port", "4730"], { stdio: ["ignore", "ignore", "pipe"] });
await new Promise((r) => server.stderr.once("data", r));
const url = "http://localhost:4730/", browser = await chromium.launch({ executablePath: findChromium() });
const visit = async (page) => {
  const t = performance.now(); await page.goto(url, { waitUntil: "commit" });
  const frame = await (await page.waitForSelector("iframe", { state: "attached" })).contentFrame(); await frame.waitForSelector("#up");
  const shown = performance.now() - t; await frame.evaluate(() => fetch("/hello").then((r) => r.text())); return { frame, shown, served: performance.now() - t };
};
try {
  const first = [], again = [];
  let ctx, page, frame;
  for (let i = 0; i < 5; i++) { await ctx?.close(); ctx = await browser.newContext(); page = await ctx.newPage(); const v = await visit(page); frame = v.frame; first.push(v); }
  for (let i = 0; i < 7; i++) { const v = await visit(page); frame = v.frame; again.push(v); }
  out["First visit: page shown (ms)"] = median(first.map((v) => v.shown)); out["First visit: server answered, 100,000 rows created (ms)"] = median(first.map((v) => v.served));
  out["Later visits: page shown (ms)"] = median(again.map((v) => v.shown)); out["Later visits: server answered (ms)"] = median(again.map((v) => v.served));
  const http = await frame.evaluate(async () => {
    const lat = []; for (let i = 0; i < 1500; i++) { const t = performance.now(); await (await fetch("/row")).json(); if (i > 300) lat.push(performance.now() - t); }
    const t = performance.now(); let n = 0; await Promise.all(Array.from({ length: 32 }, async () => { while (n < 8000) { n++; await (await fetch("/row")).json(); } }));
    lat.sort((a, b) => a - b); return { p50: lat[600], p99: lat[1188], rps: n / ((performance.now() - t) / 1000) };
  });
  out["HTTP request with a SQL query, median (ms)"] = http.p50; out["HTTP request with a SQL query, 99th percentile (ms)"] = http.p99; out["HTTP requests per second, 32 at a time"] = http.rps;
  const get = (p) => frame.evaluate((p) => fetch(p).then((r) => r.json()), p);
  const s = await get("/sql");
  out["SQL: reads by key, per second"] = s.select; out["SQL: inserts committed one by one, per second"] = s.insertEach; out["SQL: inserts in one transaction, per second"] = s.insertInTx; out["SQL: group by over all rows (ms)"] = s.scan;
  await get("/exec"); out["Linux: run a program (ms)"] = await get("/exec");
  out["Linux: resume from the snapshot (ms)"] = (await get("/__fullstatic/status")).linux.startMs;
  const guest = await get("/cpu"), native = JSON.parse(execFileSync("python3", [`${dir}/cpu.py`], { encoding: "utf8" }));
  for (const k of Object.keys(guest)) out[`Linux CPU, times slower than native: ${k}`] = guest[k] / native[k];
} finally { await browser.close(); server.kill(); }
if (process.argv.includes("--json")) console.log(JSON.stringify(out));
else { console.log(`${cpus()[0].model}, Node ${process.version}, Chromium ${browser.version()}\n`); for (const [k, v] of Object.entries(out)) console.log(`${k.padEnd(64)}${(v >= 100 ? Math.round(v).toLocaleString("en-US") : v.toFixed(v < 10 ? 2 : 1)).padStart(10)}`); }
