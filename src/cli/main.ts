import { existsSync, mkdirSync, readFileSync, readdirSync, watch, writeFileSync } from "node:fs";
import type { ServerResponse } from "node:http";
import { basename, dirname, join, relative, resolve } from "node:path";
import { parseArgs, styleText } from "node:util";
import { OUT_OF_MEMORY } from "../core/linux.ts";
import { FullstaticError } from "../core/types.ts";
import { table, toJSON } from "../core/runtime.ts";
import { createApp, importData } from "../node/app.ts";
import type { Progress } from "./image.ts";
import { here, loadProject, packageVersion, writeSite, type Project } from "./project.ts";
import { appHandler, listen, siteHandler } from "./serve.ts";

/** A path as one would type it from here: relative, unless it is far away. */
const near = (path: string) => {
  const short = relative(process.cwd(), path) || ".";
  return short.startsWith(join("..", "..", "..")) ? path : short;
};

const color = (c: any, s: string) => styleText(c, s, { stream: process.stderr });
const dim = (s: string) => color("dim", s);
const bold = (s: string) => color("bold", s);
const orange = (s: string) => color("yellow", s);
const green = (s: string) => color("green", s);
const red = (s: string) => color("red", s);
const say = (s = "") => process.stderr.write(`${s}\n`);
const ms = (n: number) => (n < 1000 ? `${Math.round(n)} ms` : `${(n / 1000).toFixed(1)} s`);
const mb = (n: number) => (n < 1e6 ? `${Math.max(1, Math.round(n / 1000))} KB` : `${(n / 1e6).toFixed(1)} MB`);

const HELP = `${bold("fullstatic")} ${packageVersion}  Full-stack apps that run entirely in the browser.

  ${bold("fullstatic init")} [dir]             Create an app
  ${bold("fullstatic dev")}                    Run it in the browser, and rebuild when files change
  ${bold("fullstatic build")}                  Write a static site to dist/, for any web host
  ${bold("fullstatic preview")}                Serve dist/ the way GitHub Pages does
  ${bold("fullstatic start")}                  Run the same app as a normal server, on Node

  ${bold("fullstatic fetch")} <path>           Send one request to the app and print the answer
  ${bold("fullstatic sql")} <query>            Query the app's database
  ${bold("fullstatic sh")} [command]           Run a command in the app's Linux, or open a shell
  ${bold("fullstatic import")} <file>          Load data exported from a browser

Options
  --dir <dir>          The app's directory (default: .)
  --out <dir>          build, preview: the site's directory (default: dist)
  --port <n>           dev, preview, start (default: 4321)
  --host <address>     dev, preview, start (default: 127.0.0.1)
  --base <path>        preview: serve under a path, such as /my-repo/
  --data <dir>         fetch, sql, sh, start: where data is kept (default: .fullstatic/data)
  --fresh              fetch, sql, sh: start with empty data and keep nothing
  -X, -H, -d           fetch: method, header, body, as in curl. A body that is JSON is sent as JSON
  --as <profile>       fetch: use this profile's cookies, to act as several users
  -i                   fetch: print the status and headers too
  --json               Machine-readable output

fetch, sql and sh run the app on Node, so they need no browser.`;

const OPTIONS = {
  dir: { type: "string" }, out: { type: "string" }, port: { type: "string" }, host: { type: "string" }, base: { type: "string" }, data: { type: "string" }, fresh: { type: "boolean" },
  method: { type: "string", short: "X" }, header: {
    type: "string",
    short: "H",
    multiple: true,
  }, body: { type: "string", short: "d" }, as: { type: "string" }, include: { type: "boolean", short: "i" },
  json: { type: "boolean" }, help: { type: "boolean", short: "h" }, version: { type: "boolean", short: "v" },
} as const;

async function main() {
  let args: ReturnType<typeof parseArgs<{ options: typeof OPTIONS; allowPositionals: true }>>;
  try { args = parseArgs({ options: OPTIONS, allowPositionals: true }); } catch (e) {
    throw new FullstaticError((e as Error).message, "See `fullstatic --help`.");
  }
  const { values: o, positionals: [command, ...rest] } = args;
  if (o.version) return console.log(packageVersion);
  if (o.help || !command) return console.log(HELP);
  const dir = resolve(o.dir ?? ".");
  const data = o.fresh ? undefined : resolve(o.data ?? join(dir, ".fullstatic/data"));
  const port = Number(o.port ?? 4321);
  const host = o.host ?? "127.0.0.1";
  const at = (p: number, base = "/") => `http://localhost:${p}${base}`;

  switch (command) {
    case "init": return init(rest[0] ?? ".");
    case "build": {
      const t = performance.now();
      const out = resolve(dir, o.out ?? "dist");
      const p = await loadProject(dir, { minify: true, progress: o.json ? undefined : steps });
      const { bytes, linux } = writeSite(p, out);
      if (o.json)
        return console.log(JSON.stringify({ out, version: p.manifest.version, bytes, ms: Math.round(performance.now() - t) }));
      say(
        `${green("✓")} Built ${bold(p.manifest.name)} in ${ms(performance.now() - t)}: ${near(out)}/, ${mb(bytes)}${linux ? dim(` (${mb(linux)} is Linux, loaded in the background)`) : ""}`
      );
      return say(dim("  Host it anywhere that serves static files. Try it first with `fullstatic preview`."));
    }
    case "dev": return dev(dir, port, host, !!o.port);
    case "preview": {
      const out = resolve(dir, o.out ?? "dist");
      const base = `/${(o.base ?? "").replace(/^\/|\/$/g, "")}/`.replace("//", "/");
      if (!existsSync(join(out, "index.html")))
        throw new FullstaticError(`No build in ${near(out)}.`, "Run `fullstatic build` first.");
      const s = await listen(siteHandler(() => out, base), port, host, !!o.port);
      return say(`${green("✓")} Serving ${near(out)}/ as a static host would: ${orange(at(s.port, base))}`);
    }
    case "start": {
      const app = await createApp(
        dir,
        { data, devtools: false, project: await loadProject(dir, { minify: true, progress: steps }) }
      );
      const s = await listen(appHandler(app), port, host, !!o.port);
      say(
        `${green("✓")} ${bold(app.project.manifest.name)} is running on Node: ${orange(at(s.port))}\n${dim(`  Data: ${data}`)}`
      );
      for (const sig of ["SIGINT", "SIGTERM"] as const) process.once(sig, () => {
        s.server.close();
        s.server.closeAllConnections();
        void app.close().then(() => process.exit(0));
      });
      return;
    }
    case "fetch": {
      if (!rest[0]) throw new FullstaticError("fetch needs a path.", "fullstatic fetch /api/todos");
      return withApp(dir, data, async (app) => {
        const headers = new Headers((o.header ?? []).map((h) => {
          const i = h.indexOf(":");
          return [h.slice(0, i).trim(), h.slice(i + 1).trim()] as [string, string];
        }));
        if (o.body !== undefined && !headers.has("content-type")) { try {
          JSON.parse(o.body);
          headers.set("content-type", "application/json");
        } catch { headers.set("content-type", "application/x-www-form-urlencoded"); } }
        const r = await app.as(o.as ?? "default").fetch(
          rest[0]!,
          { method: o.method ?? (o.body !== undefined ? "POST" : "GET"), headers, body: o.body }
        );
        const streaming = r.headers.get("content-type")?.startsWith("text/event-stream");
        if (o.json)
          console.log(JSON.stringify({ status: r.status, headers: Object.fromEntries(r.headers), body: streaming ? null : await r.text().then((t) => { try {
          return JSON.parse(t);
        } catch { return t; } }) }));
        else {
          if (o.include) {
            console.log(`HTTP ${r.status}`);
            r.headers.forEach((v, k) => console.log(`${k}: ${v}`));
            console.log();
          }
          if (streaming) say(dim("(an event stream; not followed)"));
          else if (!r.headers.has("x-fullstatic-error")) {
            const b = new Uint8Array(await r.arrayBuffer());
            process.stdout.write(b);
            if (b.length && b.at(-1) !== 10) (process.stdout.isTTY ? process.stdout : process.stderr).write("\n");
          }
        }
        if (r.status >= 400) { if (!o.json && !o.include) say(red(`HTTP ${r.status}`)); process.exitCode = 1; }
      }, false);
    }
    case "sql": {
      const q = rest.join(" ") || (process.stdin.isTTY ? "" : readFileSync(0, "utf8"));
      if (!q.trim()) throw new FullstaticError("sql needs a query.", 'fullstatic sql "select * from todos"');
      return withApp(dir, data, async (app) => {
        const rows = app.sql.query(q);
        if (o.json) console.log(toJSON(rows));
        else { process.stdout.write(table(rows)); say(dim(`${rows.length} row${rows.length === 1 ? "" : "s"}`)); }
      }, false);
    }
    case "sh": return withApp(dir, data, async (app) => {
      const script = rest.length ? rest.join(" ") : process.stdin.isTTY ? "" : readFileSync(0, "utf8");
      if (script.trim()) {
        const r = await app.sh(script);
        if (o.json) console.log(JSON.stringify(r)); else { process.stdout.write(r.stdout); process.stderr.write(r.stderr); }
        if (r.exitCode === 137) console.error(OUT_OF_MEMORY);
        process.exitCode = r.exitCode; return;
      }
      if (!process.stdin.isTTY)
        throw new FullstaticError("sh needs a command when it is not in a terminal.", 'fullstatic sh "ls /data"');
      const pty = await app.runtime.linux.terminal(process.stdout.columns, process.stdout.rows);
      process.stdin.setRawMode(true);
      process.stdin.on("data", (d) => pty.write(new Uint8Array(d as Buffer)));
      process.stdout.on("resize", () => pty.resize(process.stdout.columns, process.stdout.rows));
      for await (const c of pty.output) process.stdout.write(c);
      process.stdin.setRawMode(false); process.stdin.pause();
    }, true);
    case "import": {
      if (!rest[0] || !data) throw new FullstaticError("import needs a file.", "fullstatic import my-app.fullstatic");
      if (existsSync(join(data, "app.db")))
        throw new FullstaticError(
          `There is data in ${near(data)} already.`,
          "Import into another place with --data, or move the old data away first."
        );
      importData(new Uint8Array(readFileSync(rest[0])), data);
      return say(`${green("✓")} Imported into ${near(data)}`);
    }
    default: throw new FullstaticError(`Unknown command: ${command}`, "See `fullstatic --help`.");
  }
}

const steps: Progress = (e) => {
  if (e.state === "start") { if (process.stderr.isTTY) process.stderr.write(`${dim(`[${e.step}/${e.of}]`)} ${e.text}`); return; }
  if (process.stderr.isTTY && e.state === "done") process.stderr.write("\r\x1b[K");
  say(`${dim(`[${e.step}/${e.of}]`)} ${e.text.slice(0, 100)} ${e.state === "cached" ? dim("cached") : green(ms(e.ms!))}`);
};

async function withApp(
  dir: string,
  data: string | undefined,
  fn: (b: Awaited<ReturnType<typeof createApp>>) => Promise<void>,
  linux: boolean
) {
  const project = await loadProject(dir, { progress: linux ? (e) => { if (e.state !== "cached") steps(e); } : undefined });
  const app = await createApp(dir, { data, project });
  try { await fn(app); } finally { await app.close(); }
  await new Promise<void>((r) => process.stdout.write("", () => r()));
  process.exit(process.exitCode ?? 0);
}

async function dev(dir: string, port: number, host: string, strict: boolean) {
  const out = join(dir, ".fullstatic/site"), clients = new Set<ServerResponse>();
  let error: string | undefined, project: Project | undefined, building = false, again = false;
  const tell = (event: string, d: unknown) => {
    for (const c of clients) c.write(`event: ${event}\ndata: ${JSON.stringify(d)}\n\n`);
  };
  const rebuild = async (first: boolean) => {
    if (building) { again = true; return; }
    building = true;
    const t = performance.now(), old = project?.manifest.version;
    try {
      const p = await loadProject(dir, { progress: (e) => { if (first || e.state !== "cached") steps(e); } });
      if (p.manifest.version !== old || error) {
        project = p;
        writeSite(p, out, { dev: true });
        error = undefined;
        if (!first) { say(`${green("✓")} Rebuilt in ${ms(performance.now() - t)}`); tell("rebuild", p.manifest.version); }
      }
    } catch (e) {
      error = (e as Error).message;
      if (first && !(e instanceof FullstaticError)) throw e;
      say(`${red("✗")} ${error}`); tell("error-build", error);
      if (first && !existsSync(join(out, "index.html"))) throw new FullstaticError("Fix this, then run `fullstatic dev` again.");
    } finally { building = false; if (again) { again = false; void rebuild(false); } }
  };
  const t = performance.now();
  await rebuild(true);
  const s = await listen(siteHandler(() => out, "/", { clients, error: () => error }), port, host, strict);
  say(
    `\n${green("✓")} ${bold(project?.manifest.name ?? basename(dir))} is ready in ${ms(performance.now() - t)}: ${orange(`http://localhost:${s.port}/`)}\n${dim("  Ctrl+` in the page opens the inspector: requests, SQL, a Linux terminal, files.")}\n`
  );
  let timer: any;
  watch(dir, { recursive: true }, (_, f) => {
    if (!f || /(^|[\\/])(\.fullstatic|node_modules|dist|\.git)([\\/]|$)/.test(f)) return;
    clearTimeout(timer); timer = setTimeout(() => rebuild(false), 30);
  });
}

const releases = "https://github.com/iandraves/fullstatic/releases";
/** The version that a new app starts with. npx keeps the first copy it ever got from an address, so this one may be old. */
async function newest(): Promise<string> {
  const parts = (v: string) => v.split(".").map(Number);
  try {
    const r = await fetch(`${releases}/latest`, { method: "HEAD", redirect: "manual", signal: AbortSignal.timeout(2000) });
    const found = r.headers.get("location")?.match(/\/v(\d+\.\d+\.\d+)$/)?.[1];
    if (!found) return packageVersion;
    const [a, b] = [parts(found), parts(packageVersion)], i = a.findIndex((n, i) => n !== b[i]);
    return i >= 0 && a[i]! > b[i]! ? found : packageVersion;
  } catch { return packageVersion; }
}

async function init(target: string) {
  const dir = resolve(target);
  const from = join(here, "../template");
  const name = basename(dir).toLowerCase().replace(/[^a-z0-9-]+/g, "-") || "app";
  const files = readdirSync(from, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map(
    (e) => relative(from, join(e.parentPath, e.name))
  );
  const clash = files.map((f) => f.replace(/(^|\/)_/, "$1.").replace(/\.tmpl$/, "")).filter((f) => existsSync(join(dir, f)));
  if (clash.length)
    throw new FullstaticError(
      `${relative(process.cwd(), dir) || "This directory"} already has ${clash.join(", ")}.`,
      "Choose another directory: fullstatic init my-app"
    );
  const version = await newest(), release = `${releases}/download/v${version}/fullstatic-${version}.tgz`;
  for (const f of files) {
    const to = join(dir, f.replace(/(^|\/)_/, "$1.").replace(/\.tmpl$/, ""));
    mkdirSync(dirname(to), { recursive: true });
    writeFileSync(to, readFileSync(join(from, f), "utf8").replaceAll("%NAME%", name).replaceAll("%FULLSTATIC%", release));
  }
  say(`${green("✓")} Created ${bold(name)} with ${files.length} files.\n`);
  if (dir !== process.cwd()) say(`  cd ${near(dir)}`);
  say("  npm install\n  npm run dev\n");
}

// Whoever read the output may stop early, as `head` does.
process.stdout.on("error", (e: any) => { if (e.code === "EPIPE") process.exit(0); throw e; });
main().catch((e) => {
  if (e instanceof FullstaticError || e?.name === "FullstaticError") say(`${red("✗")} ${e.message}`);
  else say(`${red("✗")} ${e?.stack ?? e}`);
  process.exit(1);
});
