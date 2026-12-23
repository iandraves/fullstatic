import { typeOf } from "../core/mime.ts";
import { createSql, migrate } from "../core/sql.ts";
import { FullstaticError, type Manifest, type Site, type Sites, type SqlDriver } from "../core/types.ts";
import { siteFiles, siteIndex, sitesCache, type SiteIndex } from "./protocol.ts";

interface Options {
  /** The site that hosts the apps. */
  base: string; manifest: Manifest;
  /** There is no service worker, which the apps need for an address of their own. */
  direct: boolean;
  scratch(): SqlDriver;
  /** Compile and link a module without running it. Gives what is wrong, or "". */
  check(url: string): Promise<string>;
  /** Tell the service worker that the list has changed. It hears this before the answer to the current request. */
  changed(): void;
}

const KEEP = 20;
const enc = new TextEncoder(), dec = new TextDecoder();
const kb = (n: number) => `${(n / 1024).toFixed(1)} KB`;
const plural = (n: number, what: string) => `${n} ${what}${n === 1 ? "" : "s"}`;
const lineOf = (text: string, at: number) => text.slice(0, at).split("\n").length;
const SCRIPT = /\.m?js$/;
// `import x from "y"`, `import "y"` and `export … from "y"`, over several lines too, and `import("y")`.
const IMPORT = /(?<=^|[;}\n])(\s*(?:import\s*(?:[^"'`;()]*?\bfrom\s*)?|export\b[^"'`;()=]*?\bfrom\s*))(["'])([^"'\n]+)\2|(\bimport\(\s*)(["'])([^"'\n]+)\5/g;

/** Deploys apps inside the browser: no bundler, because browsers load modules by themselves. */
export function createSites({ base, manifest: host, direct, scratch, check, changed }: Options): Sites {
  const cache = () => caches.open(sitesCache(base)), url = (path: string) => location.origin + path;
  const read = async (): Promise<SiteIndex> => (await (await (await cache()).match(url(siteIndex(base))))?.json()) ?? {};
  const write = async (index: SiteIndex) => { await (await cache()).put(url(siteIndex(base)), Response.json(index)); changed(); };
  // One change at a time, in the order they were asked for.
  let last: Promise<unknown> = Promise.resolve();
  const turn = <T>(fn: () => Promise<T>): Promise<T> => { const p = last.then(fn, fn); last = p.catch(() => {}); return p; };
  const known = async (name: string) => {
    const i = await read();
    if (!Object.hasOwn(i, name)) throw new FullstaticError(`No app called "${name}" is deployed.`);
    return i;
  };
  const drop = async (name: string, version?: string) => {
    const c = await cache();
    const at = url(version ? siteFiles(base, name, version) : `${base}_fullstatic/sites/${name}/`);
    for (const r of await c.keys()) if (r.url.startsWith(at)) await c.delete(r);
  };
  const site = (name: string, i: SiteIndex): Site => (
    { name, url: `/${name}/`, version: i[name]!.current, at: i[name]!.versions.find((v) => v.version === i[name]!.current)!.at }
  );

  async function deploy(name: string, input: Record<string, string | Uint8Array>, { note, onLog = () => {} }: {
    note?: string;
    onLog?: (line: string) => void
  } = {}) {
    if (direct) throw new FullstaticError("This browser blocks service workers, so it cannot give other apps an address.", "Open this site in an ordinary browser window.");
    if (!/^[a-z][a-z0-9-]{0,39}$/.test(name))
      throw new FullstaticError(
        `"${name}" cannot be an address.`,
        "Use up to 40 lowercase letters, digits and dashes, starting with a letter."
      );
    if (name === "api" || Object.keys(host.assets).some((p) => p.split("/")[1]!.replace(/\.html$/, "") === name))
      throw new FullstaticError(`The address /${name} is in use by this site.`);
    const files = new Map(
      Object.entries(input).map(
        ([p, v]) => [p.replace(/^\.?\//, ""), typeof v === "string" ? enc.encode(v) : v] as const
      ).sort(([a], [b]) => (a < b ? -1 : 1))
    );
    const bytes = [...files.values()].reduce((n, b) => n + b.length, 0);
    onLog(`Reading ${plural(files.size, "file")}, ${kb(bytes)}`);

    const assets: Manifest["assets"] = {};
    const migrations: Manifest["migrations"] = [];
    const seed: Manifest["seed"] = {};
    const modules = new Map<string, string>();
    const store = new Map<string, Uint8Array | string>();
    for (const [path, body] of files) {
      if (/(^|\/)\.\.?(\/|$)|\\|[?#]/.test(path)) throw new FullstaticError(`Not a usable path: ${path}`);
      if (/\.(tsx?|jsx)$/.test(path))
        throw new FullstaticError(
          `${path}: TypeScript and JSX need the command line.`,
          "Deploy JavaScript here, or build the app with `fullstatic build`."
        );
      if (path === "Linuxfile")
        throw new FullstaticError("A Linuxfile needs the command line.", "Apps deployed here use this site's Linux machine.");
      if (path.startsWith("public/")) assets[path.slice(6)] = { type: typeOf(path), size: body.length };
      else if (/^migrations\/[^/]+\.sql$/.test(path)) migrations.push({ name: path.slice(11), sql: dec.decode(body) });
      else if (path.startsWith("data/")) seed[path.slice(4)] = btoa(Array.from(body, (b) => String.fromCharCode(b)).join(""));
      else if (SCRIPT.test(path)) modules.set(path, dec.decode(body));
      else if (path !== "package.json" && !path.endsWith(".md")) onLog(`Leaving out ${path}`);
    }
    const entry = ["server.js", "server.mjs"].find((f) => modules.has(f));
    if (!entry && !assets["/index.html"])
      throw new FullstaticError("Nothing to deploy.", "Add a server.js or a public/index.html.");

    const digest = new Uint8Array(
      await crypto.subtle.digest("SHA-256", enc.encode(JSON.stringify([...files].map(([p, b]) => [p, dec.decode(b)]))))
    );
    const version = Array.from(digest.slice(0, 6), (b) => b.toString(16).padStart(2, "0")).join("");
    const index = await read(), record = index[name] ??= { current: "", versions: [] };
    const old = record.versions.find((v) => v.version === version);
    if (old) {
      onLog(`Nothing has changed since version ${version}`);
      const live = record.current !== version;
      if (live) { record.current = version; await write(index); }
      return { ...site(name, index), changed: live };
    }

    // Module workers have no import maps, so the addresses are written into the code.
    const at = `${base}_fullstatic/`;
    const link = (path: string, text: string) => text.replace(IMPORT, (all, a, q, from, b, q2, dynamic) => {
      const to: string = from ?? dynamic, lib = /^fullstatic\/(server|auth|client)$/.exec(to);
      if (lib) return `${a ?? b}${q ?? q2}${at}lib/${lib[1]}.js${q ?? q2}`;
      const fail = (what: string, hint?: string) => new FullstaticError(
        `${path}:${lineOf(text, text.indexOf(all) + all.lastIndexOf(to))}: ${what}`,
        hint
      );
      if (/^\.\.?\//.test(to)) {
        const target = new URL(to, `file:///${path}`).pathname.slice(1);
        if (!files.has(decodeURI(target))) throw fail(`imports "${to}", which is not one of the files.`);
      } else if (!/^(https?:|data:|\/)/.test(to)) throw fail(
        `imports the package "${to}".`,
        "Import it from a URL, or build the app with the command line."
      );
      return all;
    });
    for (const [p, text] of modules) store.set(`app/${version}/${p}`, link(p, text));
    for (const p of Object.keys(assets))
      store.set(
        `public${p}`,
        SCRIPT.test(p) ? link(`public${p}`, dec.decode(files.get(`public${p}`)!)) : files.get(`public${p}`)!
      );

    if (migrations.length) {
      const db = scratch();
      try {
        for (const m of migrations) try { migrate(createSql(db), [m]); } catch (e) {
          throw new FullstaticError(`migrations/${m.name}: ${(e as Error).message.replace(/^SQL: /, "").split("\n")[0]}`);
        }
        const tables = createSql(db).query(
          "select count(*) n from sqlite_master where type = 'table' and name not in ('_migrations') and name not like 'sqlite_%'"
        )[0]!.n;
        onLog(`Trying ${plural(migrations.length, "migration")} on an empty database: ${plural(tables, "table")}`);
      } finally { db.close(); }
    }

    const c = await cache(), to = siteFiles(base, name, version);
    const manifest: Manifest = {
      name,
      version,
      assets,
      hasServer: !!entry,
      server: entry && `app/${version}/${entry}`,
      linux: null,
      migrations,
      seed,
      inspector: false,
    };
    store.set("site.json", JSON.stringify(manifest));
    store.set("source.json", JSON.stringify(Object.fromEntries([...files].map(([p, b]) => [p, dec.decode(b)]))));
    await Promise.all(
      [...store].map(
        ([p, body]) => c.put(url(encodeURI(to + p)), new Response(body as any, { headers: { "content-type": typeOf(p) } }))
      )
    );
    try {
      if (entry) {
        const t = performance.now();
        await compile(`${to}app/${version}/`, entry, modules);
        onLog(`Compiling ${entry}: ${plural(modules.size, "module")} in ${(performance.now() - t).toFixed(1)} ms`);
      }
    } catch (e) { await drop(name, version); throw e; }

    record.versions.unshift({ version, at: Date.now(), files: files.size, bytes, note });
    record.current = version;
    for (const v of record.versions.splice(KEEP)) await drop(name, v.version);
    await write(index);
    onLog(`Version ${version} is live at /${name}/`);
    return { ...site(name, index), changed: true };
  }

  async function compile(dir: string, entry: string, modules: Map<string, string>) {
    const message = await check(`${dir}${entry}?check`);
    if (message) {
      for (const [path, text] of modules) {
        const line = await locate(text, message);
        if (line) throw new FullstaticError(`${path}:${line}: ${message}\n    ${text.split("\n")[line - 1]!.trim()}`);
      }
      throw new FullstaticError(
        message.replace(
          /[^\s'"]*\/_fullstatic\/(?:lib\/(\w+)\.js|sites\/[\w-]+\/\w+\/app\/\w+\/)/g,
          (_, lib) => (lib ? `fullstatic/${lib}` : "")
        )
      );
    }
  }

  return {
    deploy: (...a) => turn(() => deploy(...a)),
    async list() { const i = await read(); return Object.keys(i).map((n) => site(n, i)); },
    async versions(name) {
      const r = (await known(name))[name]!;
      return r.versions.map((v) => ({ ...v, live: v.version === r.current }));
    },
    async files(name, version) {
      const r = (await known(name))[name]!;
      const res = await (await cache()).match(url(`${siteFiles(base, name, version ?? r.current)}source.json`));
      if (!res) throw new FullstaticError(`"${name}" has no version ${version}.`);
      return res.json();
    },
    rollback: (name, version) => turn(async () => {
      const i = await known(name);
      if (!i[name]!.versions.some((v) => v.version === version))
        throw new FullstaticError(`"${name}" has no version ${version}.`);
      i[name]!.current = version; await write(i);
    }),
    remove: (name) => turn(async () => {
      const i = await known(name); delete i[name]; await write(i); await drop(name);
      // Its pages let go of the database once they hear that it is gone.
      const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle("fullstatic").catch(() => undefined);
      let at: FileSystemDirectoryHandle | undefined = dir;
      for (const p of base.split("/").filter(Boolean)) at = await at?.getDirectoryHandle(p).catch(() => undefined);
      for (let n = 0; at && n < 40; n++) try { await at.removeEntry(name, { recursive: true }); break; } catch (e) {
        if ((e as Error).name === "NotFoundError") break;
        await new Promise((r) => setTimeout(r, 50));
      }
    }),
  };
}

/** A failed import() does not say where. A classic script does, so give it the same code without its imports and exports. */
function locate(text: string, message: string): Promise<number | undefined> {
  const blank = (s: string) => s.replace(/[^\n]/g, " ");
  const script = text.replace(IMPORT, (all, a) => (a ? blank(all) : all)).replace(
    /^(\s*)export\s+default\b/gm,
    "$1void      "
  ).replace(
    /^(\s*)export(?=\s+(async|function|const|let|var|class)\b)/gm,
    "$1"
  ).replace(/^\s*export\s*\{[^}]*\}/gm, blank);
  const w = new Worker(URL.createObjectURL(new Blob([`throw 0;(async()=>{${script}\n})`], { type: "text/javascript" })));
  return new Promise((resolve) => {
    const done = (n?: number) => { w.terminate(); resolve(n); };
    w.onerror = (e) => { e.preventDefault(); done(e.message?.includes(message) ? e.lineno : undefined); };
    setTimeout(done, 1000);
  });
}
