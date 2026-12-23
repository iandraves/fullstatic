// Builds the website into site/dist/: the page, the docs, the package, and the examples as live demos.
// `npm run site` builds it and serves it under a path, as GitHub Pages does.
import { build } from "esbuild";
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { docs, GITHUB, text } from "./docs.mjs";
import { logo } from "./logos.js";

process.chdir(fileURLToPath(new URL("..", import.meta.url)));
const out = "site/dist", DEMOS = { "build-server": "demo", opencode: "opencode", "question-a-csv": "csv" };
const FILES = ["home.css", "site.css", "docs.css", "docs.js", "static.png", "grain.png", "fullstatic.woff2", "icon.svg", "icon.png"];
mkdirSync(out, { recursive: true });

// "page" as an argument leaves out what takes long, for work on the page itself.
const all = !process.argv.includes("page");
if (all) for (const [example, name] of Object.entries(DEMOS)) {
  const target = fileURLToPath(new URL(`dist/${name}`, import.meta.url));
  execFileSync(process.execPath, ["dist/cli.js", "build", "--dir", `examples/${example}`, "--out", target], { stdio: "inherit" });
}
// The large files of the first demo, under the addresses that it loads them from. The page fetches them ahead of time.
const { version, linux: { files } } = JSON.parse(/id="fullstatic">(.*?)<\/script>/.exec(readFileSync(`${out}/demo/index.html`, "utf8"))[1]);
writeFileSync(`${out}/files.json`, JSON.stringify([`sqlite3.wasm.gz?v=${version}`, files.kernel, files.disk, ...files.parts].map((f) => `_fullstatic/${f}`)));
// The package itself, so that `npx https://…/cli` works.
if (all) {
  const [{ filename }] = JSON.parse(execFileSync("npm", ["pack", "--json", "--ignore-scripts", "--pack-destination", out], { encoding: "utf8" }));
  renameSync(`${out}/${filename}`, `${out}/cli`);
}

const common = { outdir: out, minify: true, format: "esm", target: "es2024", logLevel: "warning" };
await build({ ...common, entryPoints: ["site/page.js"], bundle: true, external: ["./terminal.js"] });
await build({ ...common, entryPoints: ["dist/terminal.js"] });

for (const f of FILES) cpSync(`site/${f}`, `${out}/${f}`);
cpSync("site/pictures", `${out}/pictures`, { recursive: true });
mkdirSync(`${out}/docs`, { recursive: true });
const plain = text();
for (const [name, content] of Object.entries(plain)) writeFileSync(`${out}/${name}`, content);
writeFileSync(`${out}/index.html`, readFileSync("site/index.html", "utf8").replaceAll("%GITHUB%", GITHUB).replace(/%logo (\w+)%/g, (_, name) => logo(name)));
writeFileSync(`${out}/docs.html`, docs());

const offline = ["./", "docs.html", "page.js", "terminal.js", ...FILES, ...Object.keys(plain), ...readdirSync("site/pictures").map((f) => `pictures/${f}`)];
const worker = readFileSync("site/sw.js", "utf8").replace("const FILES = [];", `const FILES = ${JSON.stringify(offline)};`)
  .replace("const OTHERS = [];", `const OTHERS = ${JSON.stringify([...Object.values(DEMOS), "cli"])};`);
writeFileSync(`${out}/sw.js`, worker);
