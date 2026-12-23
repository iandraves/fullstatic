import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { gunzip } from "node:zlib";
import { promisify } from "node:util";
import { createHash } from "node:crypto";
import { loadProject, typeOf, type Project } from "../cli/project.ts";
import { Runtime, readExport } from "../core/runtime.ts";
import { readEvents } from "../core/events.ts";
import type { MachineLoader } from "../core/linux.ts";
import { FullstaticError } from "../core/types.ts";
import type { Sql } from "../core/sql.ts";
import type { Volume } from "../core/volume.ts";
import { openNodeSqlite, restoreNodeSqlite } from "./sqlite.ts";

export interface AppOptions {
  /** Where the app keeps its data. Default: in memory, gone when the app closes. */
  data?: string;
  /** Serve the /__fullstatic/ tooling API. Default true. */
  devtools?: boolean;
  project?: Project;
}

/** Events as they arrive. */
export interface EventReader {
  /** The next event. Rejects if none comes within `ms` (default 2000). */
  next(ms?: number): Promise<{ topic: string; data: any }>;
  /** Everything that has arrived and was not read yet, after giving it `ms` (default 20) to arrive. */
  all(ms?: number): Promise<{ topic: string; data: any }[]>;
  close(): void;
}
export interface Client {
  fetch(input: string | URL | Request, init?: RequestInit): Promise<Response>;
  events(path: string): Promise<EventReader>;
}

export interface App {
  /** Send a request to the app. A path is enough: app.fetch("/api/todos"). */
  fetch(input: string | URL | Request, init?: RequestInit): Promise<Response>;
  /** A client with its own cookies, as one browser would have. */
  as(profile: string): Client;
  /** Follow an endpoint that returns subscribe(...). */
  events(path: string): Promise<EventReader>;
  /** Run a shell command in the app's Linux. */
  sh(command: string): Promise<{ stdout: string; stderr: string; exitCode: number }>;
  sql: Sql;
  files: Volume;
  runtime: Runtime;
  project: Project;
  close(): Promise<void>;
}

/** Run an app on Node, exactly as a browser tab would: for tests, for scripts, and for `fullstatic start`. */
export async function createApp(dir = ".", opts: AppOptions = {}): Promise<App> {
  process.setSourceMapsEnabled(true); // errors point at the app's own files
  const project = opts.project ?? await loadProject(dir), { manifest } = project;
  const file = (name: string) => (opts.data ? join(resolve(opts.data), name) : ":memory:");
  let imported = 0;
  const runtime = new Runtime({
    manifest, devtools: opts.devtools ?? true, persistent: !!opts.data,
    app: openNodeSqlite(file("app.db")), system: openNodeSqlite(file("system.db")),
    loadMachine: project.image ? machineLoader(project) : null,
    importServer: project.serverCode === undefined ? null : async () => {
      const code = project.serverCode!, dirOut = join(project.root, ".fullstatic/node");
      mkdirSync(dirOut, { recursive: true });
      const f = join(dirOut, `server-${createHash("sha256").update(code).digest("hex").slice(0, 12)}.mjs`);
      if (!existsSync(f)) {
        for (const old of readdirSync(dirOut))
          if (Date.now() - statSync(join(dirOut, old)).mtimeMs > 864e5) rmSync(join(dirOut, old), { force: true });
        writeFileSync(f, code);
      }
      return import(`${pathToFileURL(f).href}?app=${Date.now()}-${imported++}-${Math.random()}`);
    },
  });
  await runtime.boot();

  const client = (profile: string) => ({
    async fetch(input: string | URL | Request, init?: RequestInit): Promise<Response> {
      const req = new Request(typeof input === "string" ? new URL(input, "http://app.localhost") : input, init);
      const url = new URL(req.url);
      const asset = req.method === "GET" ? staticFile(project, url.pathname) : undefined;
      if (asset) return new Response(asset.body as any, { headers: { "content-type": asset.type } });
      const cookie = runtime.cookies.header(profile, url.pathname);
      if (cookie && !req.headers.has("cookie")) req.headers.set("cookie", cookie);
      const res = await runtime.handle(req, profile);
      for (const c of res.headers.getSetCookie()) runtime.cookies.store(profile, c);
      return res;
    },
    async events(path: string): Promise<EventReader> {
      const ac = new AbortController(), res = await this.fetch(path, { signal: ac.signal });
      if (!res.headers.get("content-type")?.startsWith("text/event-stream"))
        throw new FullstaticError(`${path} did not answer with events: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
      const got: { topic: string; data: any }[] = [];
      const waiting: ((e: { topic: string; data: any }) => void)[] = [];
      const it = readEvents(res);
      void (async () => { try { for await (const e of it) {
        const w = waiting.shift();
        w ? w(e) : got.push(e);
      } } catch { /* closed */ } })();
      return {
        next: (ms = 2000) => got.length ? Promise.resolve(got.shift()!) : new Promise((ok, bad) => {
          const w = (e: { topic: string; data: any }) => { clearTimeout(t); ok(e); };
          const t = setTimeout(() => {
            waiting.splice(waiting.indexOf(w), 1);
            bad(new Error(`No event from ${path} within ${ms} ms.`));
          }, ms);
          waiting.push(w);
        }),
        all: async (ms = 20) => { await new Promise((r) => setTimeout(r, ms)); return got.splice(0); },
        close: () => { ac.abort(); void res.body?.cancel().catch(() => {}); },
      };
    },
  });
  return {
    ...client("default"), as: client, sh: (c) => runtime.linux.sh(c), sql: runtime.sql, files: runtime.files, runtime, project,
    close: () => runtime.close(),
  };
}

export function staticFile(p: Project, path: string): { body: Uint8Array; type: string } | undefined {
  let d: string;
  try { d = decodeURI(path); } catch { return; }
  for (const c of d.endsWith("/") ? [`${d}index.html`] : [d, `${d}.html`, `${d}/index.html`]) {
    const f = p.files.get(c);
    if (f !== undefined) return { body: typeof f === "string" ? new Uint8Array(readFileSync(f)) : f, type: typeOf(c) };
  }
  return;
}

function machineLoader(p: Project): MachineLoader {
  return async ({ mounts, commands }) => {
    const { createKernel, decodeSnapshot } = await import("unkernel/node");
    const image = p.image!;
    return createKernel({
      worker: true, restore: decodeSnapshot(
        Buffer.concat(await Promise.all(image.parts.map((f) => promisify(gunzip)(readFileSync(f)))))
      ),
      distro: { kind: "file", path: image.base, sha256: image.image.baseSha256 },
      net: { kind: "net", backend: { kind: "direct" } }, mounts, commands, log: () => {},
    }) as any;
  };
}

/** Load an app that was exported in the browser into a data directory. */
export function importData(bytes: Uint8Array, data: string): void {
  const { app, system } = readExport(bytes);
  for (const f of ["app.db", "system.db"]) for (const s of ["-wal", "-shm"]) rmSync(join(data, f + s), { force: true });
  restoreNodeSqlite(join(data, "app.db"), app); restoreNodeSqlite(join(data, "system.db"), system);
}
