import { Events } from "./events.ts";
import { CookieJar } from "./cookies.ts";
import { Linux, ShellCommand, quote, type MachineLoader } from "./linux.ts";
import { createSql, migrate, type Sql } from "./sql.ts";
import { FullstaticError, type AppServer, type Manifest, type Sites, type SqlDriver, type TraceEvent } from "./types.ts";
import { Terminals, type TerminalOptions } from "./terminal.ts";
import { Volume } from "./volume.ts";

export const RUNTIME = Symbol.for("fullstatic.runtime");

export interface Host {
  manifest: Manifest;
  /** The app's database, and fullstatic's own (files and cookies). */
  app: SqlDriver;
  system: SqlDriver;
  loadMachine: MachineLoader | null;
  /** Import the bundled server module. `globalThis[RUNTIME]` is set while it runs. */
  importServer: (() => Promise<any>) | null;
  /** Serve /__fullstatic/*: the inspector and tooling API. */
  devtools: boolean;
  persistent: boolean;
  sites?: Sites;
  reset?: () => Promise<void>;
  /** Replace everything with an exported file, and start again from it. */
  restore?: (app: { app: Uint8Array; system: Uint8Array }) => Promise<void>;
}

/** For pages, which would round a large integer: they get it as text. */
const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data, (_, v) => typeof v === "bigint" ? String(v) : v), { status, headers: { "content-type": "application/json" } });

/** One running app: a server, a database, a volume, and a Linux machine on demand. */
export class Runtime {
  readonly sql: Sql;
  /** For the tooling API: the same database, without a trace of each query. */
  readonly #quiet: Sql;
  readonly files: Volume;
  readonly linux: Linux;
  readonly terminals: Terminals;
  readonly events = new Events();
  readonly cookies: CookieJar;
  readonly manifest: Manifest;
  readonly trace: TraceEvent[] = [];
  server?: AppServer;
  bootMs = 0;
  requests = 0;
  #host: Host;
  #listeners = new Set<(e: TraceEvent) => void>();
  #timers = new Set<any>();
  #started = performance.now();

  constructor(host: Host) {
    this.#host = host; this.manifest = host.manifest;
    this.sql = createSql(host.app, (text, rows, ms) => {
      if (!text.startsWith("select name from _migrations")) this.record({ type: "sql", at: Date.now(), text, rows, ms });
    });
    this.#quiet = createSql(host.app);
    this.files = new Volume(host.system);
    this.cookies = new CookieJar(host.system);
    this.linux = new Linux(
      host.manifest.linux, host.loadMachine, this.files, this.#commands(),
      (state, ms) => this.record({ type: "linux", at: Date.now(), state, ms }),
      (cmd, exitCode, ms) => this.record({ type: "sh", at: Date.now(), cmd, exitCode, ms }),
      (request) => this.handle(request, "linux"),
    );
    this.terminals = new Terminals(this.linux);
  }

  async boot(): Promise<this> {
    const { manifest, importServer } = this.#host;
    migrate(this.sql, manifest.migrations);
    for (const [path, base64] of Object.entries(manifest.seed)) {
      if (!this.files.exists(path)) this.files.write(path, Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)));
    }
    if (importServer) {
      (globalThis as any)[RUNTIME] = this;
      const mod = await importServer();
      const s = mod.default;
      this.server = typeof s === "function" ? { fetch: s } : s;
      if (typeof this.server?.fetch !== "function") {
        throw new FullstaticError(
          "server.js has no default export with a fetch() function.",
          "export default { fetch(request) { return new Response('hi') } }"
        );
      }
    } else if (!manifest.linux?.port && !Object.keys(manifest.assets).length) {
      throw new FullstaticError("Nothing to serve.", "Add a server.js, a public/ directory, or a Linuxfile with EXPOSE and CMD.");
    }
    this.bootMs = performance.now() - this.#started;
    return this;
  }

  record(e: TraceEvent) {
    this.trace.push(e);
    if (this.trace.length > 600) this.trace.splice(0, 200);
    for (const l of this.#listeners) l(e);
  }

  every(interval: string | number, fn: () => unknown): () => void {
    let busy = false;
    const t = setInterval(async () => {
      if (busy) return;
      busy = true;
      try { await fn(); } catch (e) { console.error("every():", e); } finally { busy = false; }
    }, duration(interval));
    (t as any).unref?.();
    this.#timers.add(t);
    return () => { clearInterval(t); this.#timers.delete(t); };
  }

  /** Answer one request. The request's cookies are already in its headers. */
  async handle(request: Request, profile = "default"): Promise<Response> {
    const { pathname, search } = new URL(request.url);
    if (pathname.startsWith("/__fullstatic/"))
      return this.#host.devtools
        ? this.#tool(request, pathname.slice("/__fullstatic".length))
        : new Response("Not found", { status: 404 });
    const t = performance.now(), id = ++this.requests;
    const lane = this.server ? "native" : "linux";
    let res: Response;
    try {
      res = this.server ? await this.server.fetch(request)
        : this.manifest.linux?.port ? await this.linux.fetch(request, this.manifest.linux.port)
        : new Response("Not found", { status: 404 });
      // Not instanceof: a bundled framework may carry its own Response class.
      if (typeof res?.status !== "number" || !res.headers)
        throw new FullstaticError(
          `fetch() returned ${res === undefined ? "nothing" : typeof res} for ${request.method} ${pathname}.`,
          "Return a Response from every branch."
        );
    } catch (e) {
      console.error(e);
      res = new Response(
        this.#host.devtools ? `${(e as Error)?.stack ?? e}` : "Internal Server Error",
        { status: 500, headers: { "content-type": "text/plain", ...(this.#host.devtools ? { "x-fullstatic-error": "1" } : {}) } }
      );
    }
    this.record(
      {
        type: "request",
        at: Date.now(),
        id,
        method: request.method,
        path: pathname + search,
        status: res.status,
        ms: performance.now() - t,
        profile,
        lane,
      }
    );
    return res;
  }

  status() {
    const { linux } = this;
    return {
      name: this.manifest.name, version: this.manifest.version, persistent: this.#host.persistent,
      bootMs: this.bootMs, uptimeMs: performance.now() - this.#started, requests: this.requests, subscribers: this.events.size,
      database: {
        bytes: this.#quiet.query("select page_count * page_size as n from pragma_page_count(), pragma_page_size()")[0]!.n,
      },
      files: { error: this.files.error?.message },
      linux: {
        state: linux.state,
        startMs: linux.startMs,
        memory: linux.image?.memory ?? 0,
        received: linux.received,
        download: linux.image?.download ?? 0,
        error: linux.error?.message,
      },
    };
  }

  /** Programs that Linux scripts can call and the app answers. */
  #commands() {
    const text = (s: ReadableStream<Uint8Array>) => new Response(s).text();
    return {
      sql: async (c: any) => {
        const args = [...c.args], asJson = args[0] === "--json" && !!args.shift();
        const q = args.length ? args.join(" ") : await text(c.stdin);
        try {
          const rows = this.sql.query(q);
          return asJson ? `${toJSON(rows)}\n` : table(rows);
        } catch (e) { await write(c.stderr, `${(e as Error).message}\n`); return 1; }
      },
      publish: async (c: any) => {
        const [topic, ...rest] = c.args;
        if (!topic) { await write(c.stderr, "usage: publish TOPIC [JSON]\n"); return 2; }
        const raw = rest.join(" ") || "null";
        let data: unknown = raw; try { data = JSON.parse(raw); } catch { /* plain text */ }
        this.events.publish(topic, data);
        return 0;
      },
    };
  }

  async #tool(req: Request, path: string): Promise<Response> {
    const body = async () => (await req.json()) as any;
    try {
      const route = `${req.method} ${path}`;
      if (route === "GET /status") return json(this.status());
      if (route === "GET /events") return this.#stream();
      if (route === "GET /tables") {
        const tables = this.#quiet.query(
          "select name from sqlite_master where type = 'table' and name not like 'sqlite_%' order by name"
        );
        return json(
          tables.map(
            ({ name }) => ({ name, rows: this.#quiet.query(`select count(*) n from "${name.replaceAll('"', '""')}"`)[0]!.n })
          )
        );
      }
      if (route === "POST /sql") {
        const { query, params } = await body(), t = performance.now();
        const rows = this.#quiet.query(query, params);
        return json({ rows, changes: this.#quiet.changes, ms: performance.now() - t });
      }
      if (route === "POST /sh") { const { command, ...o } = await body(); return json(await this.linux.sh(command, o)); }
      if (route === "GET /files")
        return json(this.files.list("/", { recursive: true }).map((p) => ({ path: p, ...this.files.stat(p) })));
      if (route === "POST /linux/start") { await this.linux.start(); return json(this.status()); }
      if (path === "/terminal") return await this.terminals.handle(req);
      if (route === "GET /export") {
        this.files.flush();
        return new Response(
          this.export() as any,
          {
            headers: {
              "content-type": "application/octet-stream",
              "content-disposition": `attachment; filename="${this.manifest.name}.fullstatic"`,
            },
          }
        );
      }
      if (route === "POST /reset" && this.#host.reset) { await this.#host.reset(); return json({}); }
      if (route === "POST /import" && this.#host.restore) {
        await this.#host.restore(readExport(new Uint8Array(await req.arrayBuffer())));
        return json({});
      }
      return json({ error: `No such tool: ${route}` }, 404);
    } catch (e) { return json({ error: (e as Error).message }, 400); }
  }

  /** The app's whole state, its database and its files, as one gzip-able blob. */
  export(): Uint8Array {
    this.files.flush();
    const parts = [this.#host.app.dump(), this.#host.system.dump()];
    const head = new TextEncoder().encode(
      `${JSON.stringify({ fullstatic: 1, name: this.manifest.name, sizes: parts.map((p) => p.length) })}\n`
    );
    const out = new Uint8Array(head.length + parts[0]!.length + parts[1]!.length);
    out.set(head); out.set(parts[0]!, head.length); out.set(parts[1]!, head.length + parts[0]!.length);
    return out;
  }

  #stream(): Response {
    const enc = new TextEncoder();
    let listener: any, beat: any;
    return new Response(new ReadableStream({
      start: (c) => {
        listener = (e: TraceEvent) => { try { c.enqueue(enc.encode(`data: ${JSON.stringify(e)}\n\n`)); } catch { stop(); } };
        const stop = () => { this.#listeners.delete(listener); clearInterval(beat); };
        c.enqueue(enc.encode("retry: 250\n\n"));
        for (const e of this.trace.slice(-200)) listener(e);
        beat = setInterval(() => { try { c.enqueue(enc.encode(": \n\n")); } catch { stop(); } }, 10_000);
        beat.unref?.();
        this.#listeners.add(listener);
      },
      cancel: () => { this.#listeners.delete(listener); clearInterval(beat); },
    }), { headers: { "content-type": "text/event-stream" } });
  }

  get sites(): Sites {
    if (!this.#host.sites)
      throw new FullstaticError(
        "sites only works in a browser.",
        "There it can deploy apps next to this one. On Node, run each app with `fullstatic start`."
      );
    return this.#host.sites;
  }

  sh(strings: TemplateStringsArray, values: unknown[]): ShellCommand {
    let cmd = strings[0]!;
    values.forEach((v, i) => { cmd += (Array.isArray(v) ? v.map(quote).join(" ") : quote(v)) + strings[i + 1]; });
    return new ShellCommand(this.linux, cmd);
  }

  async close(): Promise<void> {
    for (const t of this.#timers) clearInterval(t);
    this.events.close(); this.terminals.close();
    try { await this.linux.stop(); this.files.flush(); } finally { this.#host.app.close(); this.#host.system.close(); }
  }
}

/** Split an exported app back into its two databases. */
export function readExport(bytes: Uint8Array): { app: Uint8Array; system: Uint8Array } {
  const nl = bytes.indexOf(10);
  let head: any;
  try { head = JSON.parse(new TextDecoder().decode(bytes.subarray(0, nl))); } catch { /* below */ }
  if (head?.fullstatic !== 1) throw new FullstaticError("This file is not a fullstatic export.");
  const a = nl + 1, b = a + head.sizes[0], app = bytes.slice(a, b), system = bytes.slice(b, b + head.sizes[1]);
  // Check it all before anything is replaced: a cut-off download must not cost the data that is there.
  for (const [db, size] of [[app, head.sizes[0]], [system, head.sizes[1]]] as const) {
    if (db.length !== size || new TextDecoder().decode(db.subarray(0, 15)) !== "SQLite format 3")
      throw new FullstaticError("This export is incomplete.", "Export it again.");
  }
  return { app, system };
}

const UNITS: Record<string, number> = {
  ms: 1,
  s: 1e3,
  second: 1e3,
  m: 6e4,
  minute: 6e4,
  h: 36e5,
  hour: 36e5,
  d: 864e5,
  day: 864e5,
};
export function duration(v: string | number): number {
  if (typeof v === "number") return v;
  const m = /^\s*(\d+(?:\.\d+)?)?\s*([a-z]+?)s?\s*$/i.exec(v);
  const unit = m && (UNITS[m[2]!.toLowerCase()] ?? (v.trim().endsWith("ms") ? 1 : undefined));
  if (!m || !unit)
    throw new FullstaticError(
      `Not a duration: "${v}".`,
      'Use milliseconds or text such as "30 seconds", "5 minutes" or "1 hour".'
    );
  return Number(m[1] ?? 1) * unit;
}

async function write(s: WritableStream<any>, text: string) { const w = s.getWriter(); await w.write(text); w.releaseLock(); }

/** Rows as aligned text columns. */
/** Rows for other programs, with every digit of a large integer. */
export const toJSON = (rows: Record<string, any>[]): string =>
  JSON.stringify(rows, (_, v) => typeof v === "bigint" ? (JSON as any).rawJSON(String(v)) : v);
export function table(rows: Record<string, any>[]): string {
  if (!rows.length) return "";
  const cols = Object.keys(rows[0]!);
  const cell = (v: any) => v === null
    ? "∅"
    : v instanceof Uint8Array
    ? `<${v.length} bytes>`
    : String(v).replace(/\s+/g, " ").replace(/^(.{59}).{2,}$/, "$1…");
  const data = rows.map((r) => cols.map((c) => cell(r[c])));
  const w = cols.map((c, i) => Math.max(c.length, ...data.slice(0, 1000).map((r) => r[i]!.length)));
  const line = (r: string[]) => r.map((v, i) => v.padEnd(w[i]!)).join("  ").trimEnd();
  return `${[line(cols), w.map((n) => "─".repeat(n)).join("  "), ...data.map(line)].join("\n")}\n`;
}
