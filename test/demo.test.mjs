// Countersign in a real browser: what the README promises, clicked through.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { findChromium, slow } from "./chromium.mjs";

const cli = fileURLToPath(new URL("../dist/cli.js", import.meta.url));
const dir = fileURLToPath(new URL("../examples/countersign", import.meta.url));
let server, browser;
before(async () => {
  execFileSync(process.execPath, [cli, "build", "--dir", dir], { stdio: "ignore" });
  server = spawn(
    process.execPath,
    [cli, "preview", "--dir", dir, "--base", "/countersign/", "--port", "4720"],
    { stdio: ["ignore", "ignore", "pipe"] }
  );
  await new Promise((r) => server.stderr.once("data", r));
  browser = await chromium.launch({ executablePath: findChromium() });
});
after(async () => { await browser?.close(); server?.kill(); });

test("four people, one app, no server", { timeout: 60_000 * slow }, async () => {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const errors = [];
  ctx.setDefaultTimeout(15_000 * slow);
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("http://localhost:4720/countersign/");
  const stage = await (await page.waitForSelector("iframe")).contentFrame();
  const who = async (name) => (await stage.waitForSelector(`iframe[src*="${name}"]`)).contentFrame();
  const [maya, theo, sam] = await Promise.all(["maya", "theo", "sam"].map(who));
  const log = (who, action) => sam.locator(".log").filter({ hasText: who }).filter({ hasText: action }).first().waitFor();
  await log("Sam Whitlock", "auth:sign-in");

  await stage.click('[data-move="submit"]');
  await theo.locator(".slip").filter({ hasText: "$4,800.00" }).getByText("Sign here").waitFor();
  await stage.click('[data-move="cheat"]');
  await log("Maya Okafor", /expenses:approve.*cannot sign your own/);
  await stage.click('[data-move="sign"]');
  await maya.locator(".slip").filter({ hasText: "$4,800.00" }).getByText("PAID").waitFor();
  assert.equal(await maya.locator(".slip svg").count(), 3, "three signatures");
  await log("Priya Raman", "expenses:pay");
  await stage.click('[data-move="close"]');
  await stage.getByText("Open the report").waitFor();
  await stage.click('[data-move="load"]');
  await stage.getByText(/per second/).first().waitFor();
  await stage.click('[data-move="crash"]');
  await stage.getByText(/40,005/).first().waitFor();
  assert.deepEqual(errors, []);
});
