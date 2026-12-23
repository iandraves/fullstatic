// Builds fullstatic itself into dist/.
import { build, transformSync } from "esbuild";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { join } from "node:path";
import { gzipSync } from "node:zlib";

const require = createRequire(import.meta.url);
process.chdir(new URL("..", import.meta.url).pathname.replaceAll("%20", " "));
rmSync("dist", { recursive: true, force: true });
mkdirSync("dist/browser", { recursive: true });
cpSync("src/gateway/gateway", "dist/gateway");
const unkernel = "node_modules/unkernel";
const common = { bundle: true, format: "esm", target: "es2024", logLevel: "warning", legalComments: "none" };

await Promise.all([
  build(
    {
      ...common,
      entryPoints: { main: "src/cli/main.ts", test: "src/test.ts" },
      outdir: "dist",
      platform: "node",
      packages: "external",
      splitting: true,
      chunkNames: "node-[hash]",
      banner: { js: "" },
    }
  ),
  build(
    {
      ...common,
      entryPoints: { server: "src/server.ts", client: "src/client.ts", auth: "src/auth.ts" },
      outdir: "dist",
      platform: "neutral",
      external: ["fullstatic/server"],
    }
  ),
  build(
    { ...common, entryPoints: { terminal: "src/terminal.ts" }, outdir: "dist", platform: "browser", loader: { ".css": "text" } }
  ),
  build(
    {
      ...common,
      entryPoints: { worker: "src/browser/worker.ts" },
      outdir: "dist/browser",
      platform: "browser",
      splitting: true,
      minify: true,
      chunkNames: "linux-[hash]",
      mainFields: ["browser", "module", "main"],
      conditions: ["browser"],
    }
  ),
  // The same modules for apps that are deployed inside a browser, where nothing bundles them.
  build({ ...common, entryPoints: {
    server: "src/server.ts",
    client: "src/client.ts",
    auth: "src/auth.ts",
  }, outdir: "dist/browser/lib", platform: "neutral", minify: true, plugins: [{ name: "lib", setup(b) {
    b.onResolve({ filter: /^fullstatic\/server$/ }, () => ({ path: "./server.js", external: true }));
  } }] }),
  build(
    {
      ...common,
      format: "iife",
      entryPoints: { sw: "src/browser/sw.ts", bridge: "src/browser/bridge.ts", direct: "src/browser/direct.ts" },
      outdir: "dist/browser",
      platform: "browser",
      minify: true,
    }
  ),
  build(
    {
      ...common,
      entryPoints: {
        page: "src/browser/page.ts",
        check: "src/browser/check.ts",
        inspector: "src/browser/inspector.ts",
        terminal: "src/terminal.ts",
      },
      outdir: "dist/browser",
      platform: "browser",
      minify: true,
      loader: { ".css": "text" },
    }
  ),
]);
// Every visitor loads the shell first, so it goes out without comments and indentation.
for (const f of ["shell.html", "screen.html", "404.html", "frame.html"])
  writeFileSync(
    `dist/browser/${f}`,
    readFileSync(
      `src/browser/${f}`,
      "utf8"
    ).replace(/(?<=<script>\n).*?(?=<\/script>)/gs, (js) => transformSync(js, { minify: true, target: "es2022" }).code)
      .replace(/\/\*.*?\*\//gs, "").replace(/^\s*\/\/.*$/gm, "").replace(/^\s+/gm, "").replace(
      /([{;:,]) (?=[^\n]*\}$)/gm,
      "$1"
    )
  );
// Not every host compresses .wasm, and this is most of what a first visit waits for.
writeFileSync(
  "dist/browser/sqlite3.wasm.gz",
  gzipSync(readFileSync(join(require.resolve("@sqlite.org/sqlite-wasm/package.json"), "../dist/sqlite3.wasm")), { level: 9 })
);
// The licenses of what ends up in a built site, which writeSite() puts next to it.
const root = (p) => join(require.resolve(`${p}/package.json`), "..");
const section = (title, text) => `${"=".repeat(78)}\n${title}\n${"=".repeat(78)}\n\n${text.trim()}\n\n`;
const license = (title, ...path) => section(title, readFileSync(join(...path), "utf8"));
writeFileSync(
  "dist/browser/LICENSES.txt",
  `This site runs on fullstatic. These are the licenses of the software in it.\nThe app itself belongs to its authors.\n\n${license("fullstatic (MIT)", "LICENSE")}${license("SQLite Wasm (SQLite itself is in the public domain)", root("@sqlite.org/sqlite-wasm"), "LICENSE.md")}${license("xterm.js (MIT)", root("@xterm/xterm"), "LICENSE")}`
);
writeFileSync("dist/browser/LICENSES-linux.txt", `${section("Linux", `This site includes a Linux kernel and an Alpine Linux system. The kernel and
BusyBox are GPL-2.0. fullstatic ships them unmodified, as built by the unkernel
project, version ${JSON.parse(readFileSync(join(unkernel, "package.json"), "utf8")).version}.

Complete source for the kernel, its patches and its build scripts:
  https://github.com/pithings/unkernel
Sources and build recipes of Alpine's packages, each under its own license:
  https://gitlab.alpinelinux.org/alpine/aports`)}${license("unkernel's SDK (MIT)", unkernel, "LICENSE-MIT")}${license("Third-party software in unkernel", unkernel, "THIRD-PARTY.md")}${license("GNU General Public License", unkernel, "LICENSE")}`);
const h = createHash("sha256");
for (const f of readdirSync("dist/browser", { recursive: true }).sort())
  if (f !== "lib") h.update(f).update(readFileSync(`dist/browser/${f}`));
writeFileSync("dist/browser/build-id", h.digest("hex"));
// Checks the version before anything that an old Node cannot load.
writeFileSync("dist/cli.js", `#!/usr/bin/env node
const [major, minor] = process.versions.node.split(".").map(Number);
if (major < 24 || (major === 24 && minor < 20)) {
  console.error("✗ fullstatic needs Node 24.20 or newer. This is Node " + process.versions.node + ".\\n  → https://nodejs.org");
  process.exit(1);
}
await import("./main.js");
`, { mode: 0o755 });
if (!process.argv.includes("--no-types"))
  execFileSync("node_modules/.bin/tsc", ["-p", "tsconfig.build.json"], { stdio: "inherit" });
for (const f of readdirSync("dist/browser", { recursive: true }))
  if (f !== "lib") console.log(String(readFileSync(`dist/browser/${f}`).length).padStart(9), f);
