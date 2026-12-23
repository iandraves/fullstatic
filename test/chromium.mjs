import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/** The Chromium that Playwright installed, or $CHROMIUM. */
export function findChromium() {
  if (process.env.CHROMIUM) return process.env.CHROMIUM;
  for (const root of [join(homedir(), "Library/Caches/ms-playwright"), join(homedir(), ".cache/ms-playwright")]) {
    if (!existsSync(root)) continue;
    for (const f of readdirSync(root, { recursive: true }))
      if (/(chrome-headless-shell|headless_shell|chrome-linux\d*\/chrome)$/.test(f) && !/\.\w+$/.test(f)) return join(root, f);
  }
  return undefined;
}

/** Limits of time are for a laptop. The machines that run the tests on GitHub get five times as long. */
export const slow = process.env.CI ? 5 : 1;
