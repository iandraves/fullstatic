// Builds the website into site/dist/: the page, the docs, the package, and two examples as live demos.
// `npm run site` builds it and serves it under a path, as GitHub Pages does.
import { build } from "esbuild";
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { docs, GITHUB } from "./docs.mjs";

process.chdir(fileURLToPath(new URL("..", import.meta.url)));
const out = "site/dist", demo = "examples/dispatch";
const FILES = ["home.css", "site.css", "docs.css", "docs.js", "static.png"];
/** The samples on the page are the demo's own files. */
const SAMPLES = ["server.js", "Linuxfile", "public/main.js", "migrations/001_parcels.sql", "jobs/plan.py"];
mkdirSync(out, { recursive: true });

for (const [dir, name] of [[demo, "demo"], ["examples/countersign", "countersign"]]) {
  const target = fileURLToPath(new URL(`dist/${name}`, import.meta.url));
  execFileSync(process.execPath, ["dist/cli.js", "build", "--dir", dir, "--out", target], { stdio: "inherit" });
}
// The package itself, so that `npx https://…/cli` works.
const [{ filename }] = JSON.parse(execFileSync("npm", ["pack", "--json", "--ignore-scripts", "--pack-destination", out], { encoding: "utf8" }));
renameSync(`${out}/${filename}`, `${out}/cli`);

const common = { outdir: out, minify: true, format: "esm", target: "es2024", logLevel: "warning" };
await build({ ...common, entryPoints: ["site/page.js"], bundle: true, external: ["./terminal.js"] });
await build({ ...common, entryPoints: ["dist/terminal.js"] });

for (const f of FILES) cpSync(`site/${f}`, `${out}/${f}`);
cpSync("site/pictures", `${out}/pictures`, { recursive: true });
for (const f of SAMPLES) cpSync(`${demo}/${f}`, `${out}/example/${f}`);
writeFileSync(`${out}/index.html`, readFileSync("site/index.html", "utf8").replaceAll("%GITHUB%", GITHUB));
writeFileSync(`${out}/docs.html`, docs());

const offline = ["./", "docs.html", "page.js", "terminal.js", ...FILES, ...SAMPLES.map((f) => `example/${f}`), ...readdirSync("site/pictures").map((f) => `pictures/${f}`)];
const worker = readFileSync("site/sw.js", "utf8").replace("const FILES = [];", `const FILES = ${JSON.stringify(offline)};`);
writeFileSync(`${out}/sw.js`, worker);
