import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync, copyFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { gzipSync } from "node:zlib";
import { build as esbuild, type Plugin } from "esbuild";
import { FullstaticError, type LinuxImage, type Manifest } from "../core/types.ts";
import { typeOf } from "../core/mime.ts";
import { parseLinuxfile } from "./linuxfile.ts";
import { buildImage, walk, type BuiltImage, type Progress } from "./image.ts";

export const here = dirname(fileURLToPath(import.meta.url)); // fullstatic's own dist/
export const packageVersion: string = JSON.parse(readFileSync(join(here, "../package.json"), "utf8")).version;

export interface Config {
  name?: string;
  server?: string;
  public?: string;
  inspector?: boolean;
  wisp?: string;
  icon?: string;
  background?: string;
  linux?: "ready" | "on-demand"
}
export interface Project {
  root: string; config: Config; manifest: Manifest; cache: string;
  /** Absolute path of each static file, by URL path. */
  files: Map<string, string | Uint8Array>;
  serverCode?: string; image?: BuiltImage;
}

export { typeOf } from "../core/mime.ts";
const CONFIG_KEYS = ["$schema", "name", "server", "public", "inspector", "wisp", "icon", "background", "linux"];

/** Resolve fullstatic/* to this installation, and turn Node built-ins into an explanation. */
const plugin: Plugin = {
  name: "fullstatic",
  setup(b) {
    b.onResolve(
      { filter: /^fullstatic\/(server|client|auth|terminal)$/ },
      (a) => ({ path: join(here, `${a.path.slice("fullstatic/".length)}.js`) })
    );
    b.onResolve({ filter: /^(node:|(fs|path|child_process|http|https|net|os|crypto|stream|worker_threads|sqlite)$)/ }, (a) => ({
      errors: [
        {
          text: `"${a.path}" is a Node.js module, and server.js runs in the browser. Use files, sql and sh from "fullstatic/server", web APIs such as crypto.subtle, or run the program in Linux.`,
        },
      ],
    }));
  },
};

export async function loadProject(dir: string, opts: {
  minify?: boolean;
  image?: boolean;
  progress?: Progress;
  onOutput?: (t: string) => void
} = {}): Promise<Project> {
  const root = resolve(dir);
  if (!existsSync(root)) throw new FullstaticError(`No such directory: ${dir}`);
  const at = (p: string) => join(root, p), cache = at(".fullstatic/cache");
  let config: Config = {};
  if (existsSync(at("fullstatic.json"))) {
    try { config = JSON.parse(readFileSync(at("fullstatic.json"), "utf8")); } catch (e) {
      throw new FullstaticError(`fullstatic.json is not valid JSON: ${(e as Error).message}`);
    }
    for (const k of Object.keys(config))
      if (!CONFIG_KEYS.includes(k))
        throw new FullstaticError(
          `fullstatic.json: unknown setting "${k}".`,
          `Known settings: ${CONFIG_KEYS.slice(1).join(", ")}.`
        );
  }
  const server = config.server ? at(config.server) : ["server.ts", "server.js", "server.mjs"].map(at).find(existsSync);
  if (server && !existsSync(server)) throw new FullstaticError(`fullstatic.json: no such server: ${config.server}`);
  const publicDir = at(config.public ?? "public");
  const linuxfile = existsSync(at("Linuxfile")) ? parseLinuxfile(readFileSync(at("Linuxfile"), "utf8")) : undefined;
  if (!server && !linuxfile?.port && !existsSync(publicDir)) {
    throw new FullstaticError(
      `Nothing to run in ${root}.`,
      "Create an app with `npx fullstatic init`, or add a server.js, a public/ directory, or a Linuxfile."
    );
  }

  const bundle = async (entry: string, platform: "browser", inline?: string) => {
    try {
      const r = await esbuild(
        {
          ...(inline === undefined
            ? { entryPoints: [entry] }
            : { stdin: { contents: inline, resolveDir: dirname(entry), sourcefile: relative(root, entry), loader: "js" as const } }),
          bundle: true,
          write: false,
          format: "esm",
          platform,
          target: "es2024",
          minify: opts.minify,
          sourcemap: opts.minify ? false : "inline",
          sourceRoot: `${pathToFileURL(root).href}/`,
          jsx: "automatic",
          plugins: [plugin],
          logLevel: "silent",
          absWorkingDir: root,
          define: { "process.env.NODE_ENV": opts.minify ? '"production"' : '"development"' },
        }
      );
      return r.outputFiles![0]!.text;
    } catch (e: any) {
      if (!e.errors) throw e;
      throw new FullstaticError(
        e.errors.map(
          (x: any) => `${x.location ? `${x.location.file}:${x.location.line}:${x.location.column}: ` : ""}${x.text}${x.location ? `\n    ${x.location.lineText.trim()}` : ""}`
        ).join("\n\n")
      );
    }
  };
  const [serverCode, image] = await Promise.all([
    server ? bundle(server, "browser") : undefined,
    linuxfile && opts.image !== false ? buildImage(root, linuxfile, cache, opts.progress, opts.onOutput) : undefined,
  ]);

  // Browsers cannot find an import by the name of a package. Scripts without one are served as they are.
  const named = (code: string) => /^\s*(?:import|export)\b[^"';]*["'](?![./]|https?:|data:|blob:)/m.test(code);
  /** Scripts written in the page itself are bundled as well, and `src="main.ts"` finds the file that comes out of it. */
  const page = async (f: string) => {
    const html = readFileSync(f, "utf8"), parts: string[] = [];
    let at = 0;
    for (const m of html.matchAll(/<script\b([^>]*)>([^]*?)<\/script>/gi)) {
      const [all, attributes, code] = m as unknown as [string, string, string];
      const tag = attributes.replace(/(\bsrc\s*=\s*["']?(?!https?:|\/\/)[^"'\s>]+)\.(?:tsx?|jsx)(?=["'\s?]|$)/i, "$1.js");
      const own = /\btype\s*=\s*["']?module/i.test(tag) && !/\bsrc\s*=/i.test(tag) && named(code);
      if (tag === attributes && !own) continue;
      const body = own ? `\n${(await bundle(f, "browser", code)).replaceAll("</script", "<\\/script")}` : code;
      parts.push(html.slice(at, m.index), `<script${tag}>${body}</script>`);
      at = m.index + all.length;
    }
    return parts.length ? new TextEncoder().encode(parts.join("") + html.slice(at)) : f;
  };

  const files = new Map<string, string | Uint8Array>();
  if (existsSync(publicDir)) {
    for (const f of walk(publicDir, (rel) => /(^|\/)\.(DS_Store|git)/.test(rel))) {
      const url = `/${relative(publicDir, f).split("\\").join("/")}`;
      if (/\.(tsx?|jsx)$/.test(f) && !f.endsWith(".d.ts"))
        files.set(url.replace(/\.\w+$/, ".js"), new TextEncoder().encode(await bundle(f, "browser")));
      else if (/\.m?js$/.test(f) && named(readFileSync(f, "utf8"))) files.set(url, new TextEncoder().encode(await bundle(f, "browser")));
      else if (/\.html?$/.test(f)) files.set(url, await page(f));
      else files.set(url, f);
    }
  }
  const readDir = (d: string) => (existsSync(at(d)) ? walk(at(d)) : []);
  const migrations = readDir("migrations").filter((f) => f.endsWith(".sql")).map(
    (f) => ({ name: basename(f), sql: readFileSync(f, "utf8") })
  );
  const seed = Object.fromEntries(
    readDir("data").map((f) => [`/${relative(at("data"), f)}`, readFileSync(f).toString("base64")])
  );

  const h = createHash("sha256");
  const add = (x: string | Uint8Array) => { h.update(x); h.update("\0"); };
  add(readFileSync(join(here, "browser/build-id")));
  add(JSON.stringify(config));
  add(serverCode ?? "");
  add(image?.key ?? "");
  add(JSON.stringify([migrations, seed]));
  const assets: Manifest["assets"] = {};
  for (const [url, src] of files) {
    const bytes = typeof src === "string" ? readFileSync(src) : src;
    add(url); add(bytes); assets[url] = { type: typeOf(url), size: bytes.length };
  }
  let pkg: any = {};
  try { pkg = JSON.parse(readFileSync(at("package.json"), "utf8")); } catch { /* none */ }
  const manifest: Manifest = {
    name: config.name
      ?? pkg.name
      ?? basename(root), version: h.digest("hex").slice(0, 12), assets, hasServer: !!server, linux: image?.image
      ?? null, migrations, seed,
    inspector: config.inspector
      ?? false, wisp: config.wisp, icon: config.icon, background: config.background, linuxOnDemand: config.linux === "on-demand"
      || undefined,
  };
  return { root, config, manifest, cache, files, serverCode, image };
}

/** What the service worker compares a download with. */
const hash = (file: string) => createHash("sha256").update(readFileSync(file)).digest("base64url").slice(0, 8);
const escapeHtml = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

/** Write a project as a directory of static files that any web host can serve. */
export function writeSite(p: Project, out: string, opts: { dev?: boolean } = {}): { bytes: number; linux: number } {
  const { manifest } = p, runtimeDir = join(out, "_fullstatic");
  if (existsSync(out) && !existsSync(join(out, "fullstatic-sw.js")) && readdirSync(out).length) {
    throw new FullstaticError(
      `${out} has files in it that fullstatic did not make.`,
      "Pick another directory with --out, or empty it yourself."
    );
  }
  rmSync(out, { recursive: true, force: true });
  mkdirSync(join(runtimeDir, "public"), { recursive: true });
  const src = join(here, "browser");
  const runtime = readdirSync(src).filter(
    (f) => !/^(build-id|LICENSES-linux\.txt|sw\.js|(shell|404|frame)\.html)$/.test(f) && (manifest.linux || !f.startsWith("linux-"))
  );
  for (const f of runtime) cpSync(join(src, f), join(runtimeDir, f), { recursive: true });
  for (const [url, s] of p.files) {
    const to = join(runtimeDir, "public", url);
    mkdirSync(dirname(to), { recursive: true });
    typeof s === "string" ? copyFileSync(s, to) : writeFileSync(to, s);
  }
  if (p.serverCode !== undefined) writeFileSync(join(runtimeDir, "server.js"), p.serverCode);
  let machine: LinuxImage["files"];
  if (p.image) {
    // The kernel and the programs in the image are GPL and other licenses, which ask to travel with them.
    writeFileSync(
      join(runtimeDir, "LICENSES.txt"),
      readFileSync(join(src, "LICENSES.txt"), "utf8") + readFileSync(join(src, "LICENSES-linux.txt"), "utf8")
    );
    const gz = join(
      p.cache,
      `kernel-${createHash("sha256").update(readFileSync(join(dirname(fileURLToPath(`file://${p.image.kernel}`)), "../package.json"))).digest("hex").slice(0, 12)}.gz`
    );
    if (!existsSync(gz)) writeFileSync(gz, gzipSync(readFileSync(fileURLToPath(`file://${p.image.kernel}`)), { level: 9 }));
    const put = (from: string, name: string, type: string) => {
      const to = `${name}.${hash(from)}.${type}`;
      copyFileSync(from, join(runtimeDir, to));
      return to;
    };
    machine = {
      kernel: put(gz, "unkernel", "wasm.gz"),
      disk: put(p.image.base, "alpine", "erofs"),
      parts: p.image.parts.map((f, i) => put(f, `linux.${i}`, "gz")),
    };
  }
  const size = (files: string[]) => files.reduce((n, f) => n + statSync(f).size, 0);
  const linux = machine ? size([machine.kernel, machine.disk, ...machine.parts].map((f) => join(runtimeDir, f))) : 0;
  // The page only needs to know whether there are static files; the service worker has the list.
  const page = {
    ...manifest,
    assets: Object.fromEntries(Object.entries(manifest.assets).slice(0, 1)),
    linux: manifest.linux && { ...manifest.linux, download: linux, files: machine },
    dev: opts.dev || undefined,
    inspector: manifest.inspector || !!opts.dev,
  };
  const icon = manifest.icon
    ? `<link rel="icon" href="_fullstatic/public${manifest.icon.startsWith("/") ? "" : "/"}${escapeHtml(manifest.icon)}">`
    : '<link rel="icon" href="data:,">';
  const fill = (f: string) => readFileSync(join(src, f), "utf8")
    .replace("%SCREEN%", () => readFileSync(join(src, "screen.html"), "utf8"))
    .replace(/^#inspect.*\n/gm, page.inspector ? "$&" : "")
    .replaceAll(
      "%NAME%",
      () => escapeHtml(manifest.name)
    ).replaceAll("%VERSION%", manifest.version).replaceAll("%ICON%", () => icon)
    .replaceAll(
      "%BACKGROUND%",
      () => escapeHtml(manifest.background ?? "light-dark(#fff, #111)")
    ).replaceAll("%MANIFEST%", () => JSON.stringify(page).replaceAll("<", "\\u003c"));
  const shell = fill("shell.html");
  writeFileSync(join(out, "index.html"), shell);
  writeFileSync(join(runtimeDir, "shell.html"), shell);
  writeFileSync(join(out, "404.html"), fill("404.html"));
  writeFileSync(join(runtimeDir, "frame.html"), fill("frame.html"));
  writeFileSync(join(runtimeDir, "assets.json"), JSON.stringify({ version: manifest.version, assets: manifest.assets }));
  writeFileSync(join(out, ".nojekyll"), "");
  // Three files are only for browsers without a service worker.
  const all = Object.fromEntries(walk(runtimeDir).filter((f) => !/\/(direct\.js|frame\.html|assets\.json)$/.test(f) || f.includes("/public/")).map((f) => [`_fullstatic/${relative(runtimeDir, f).split("\\").join("/")}`, hash(f)]));
  writeFileSync(
    join(out, "fullstatic-sw.js"),
    `const __ASSETS__ = ${JSON.stringify(manifest.assets)}, __VERSION__ = ${JSON.stringify(manifest.version)}, __PRECACHE__ = ${JSON.stringify(all)};\n${readFileSync(join(src, "sw.js"), "utf8")}`
  );
  return { bytes: size(walk(out)), linux };
}
