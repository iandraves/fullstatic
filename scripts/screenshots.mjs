// Takes the pictures for the website and the README from the built website: npm run build && node site/build.mjs && node scripts/screenshots.mjs
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { chromium } from "playwright-core";
import { findChromium } from "../test/chromium.mjs";

const url = "http://localhost:4748/fullstatic/";
const options = ["--out", "site/dist", "--base", "/fullstatic/", "--port", "4748"];
const server = spawn(process.execPath, ["dist/cli.js", "preview", ...options], { stdio: ["ignore", "ignore", "pipe"] });
await new Promise((ready) => server.stderr.once("data", ready));
const browser = await chromium.launch({ executablePath: findChromium() });
mkdirSync("site/pictures", { recursive: true });

const open = async (path, viewport, deviceScaleFactor) => {
  const page = await browser.newPage({ viewport, deviceScaleFactor, colorScheme: "dark" });
  await page.goto(url + path);
  return page;
};
/** Saves what the page shows as WebP, which browsers can write but Playwright cannot. */
async function picture(page, name) {
  const png = (await page.screenshot()).toString("base64");
  const webp = await page.evaluate(async (png) => {
    const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob());
    const canvas = Object.assign(document.createElement("canvas"), { width: image.width, height: image.height });
    canvas.getContext("2d").drawImage(image, 0, 0);
    return canvas.toDataURL("image/webp", 0.86).split(",")[1];
  }, png);
  writeFileSync(`site/pictures/${name}.webp`, Buffer.from(webp, "base64"));
}

for (const [path, name] of [["demo/", "dispatch"], ["countersign/", "countersign"]]) {
  const page = await open(path, { width: 1280, height: 800 }, 1.25);
  await page.waitForTimeout(9000);
  await picture(page, name);
}

const page = await open("", { width: 1280, height: 720 }, 1.5);
await page.click("#deploy");
await page.waitForFunction(
  () => [...document.querySelectorAll("#names > button span")].every((s) => s.textContent === "Running")
);
await page.mouse.move(0, 0);
await page.waitForTimeout(6000);
await page.screenshot({ path: "docs/images/stack.png" });

await browser.close();
server.kill();
