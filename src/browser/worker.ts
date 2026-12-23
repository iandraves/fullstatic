import { RAW } from "./web-types.ts";
import { makeRequest, passes } from "../core/http.ts";
import { CookieJar } from "../core/cookies.ts";
import { Runtime } from "../core/runtime.ts";
import type { MachineLoader } from "../core/linux.ts";
import { FullstaticError, PART, type Manifest } from "../core/types.ts";
import { again, cache } from "./again.ts";
import { AHEAD, type FromServer, type ToServer, type WireRequest } from "./protocol.ts";
import { createSites } from "./sites.ts";
import { openStorage, type Storage } from "./sqlite.ts";

interface Start {
  base: string;
  manifest: Manifest;
  devtools: boolean;
  /** Leave Linux until something needs it. */
  lazy: boolean;
  /** There is no service worker. */
  direct: boolean;
}

const scope = self as unknown as DedicatedWorkerGlobalScope;
let runtime: Runtime, base = "/", storage: Storage;
let booted!: () => void, broken!: (e: unknown) => void;
const ready = new Promise<void>((ok, bad) => { booted = ok; broken = bad; });
ready.catch(() => {}); // the shell shows the error; waiting requests get it too

for (const level of ["log", "info", "warn", "error"] as const) {
  const native = console[level].bind(console);
  console[level] = (...args: any[]) => {
    native(...args);
    runtime?.record(
      {
        type: "log",
        at: Date.now(),
        level,
        text: args.map(
          (a) => typeof a === "string" ? a : a instanceof Error ? a.stack ?? a.message : JSON.stringify(a)
        ).join(" "),
      }
    );
  };
}

scope.onmessage = async (e: MessageEvent) => {
  const m = e.data;
  if (m.t === "port") { serve(m.port); return; }
  if (m.t === "flush") { runtime?.files.flush(); m.port?.postMessage("done"); return; }
  if (m.t === "checked") { checks.get(m.url)?.(m.message); checks.delete(m.url); return; }
  if (m.t !== "start") return;
  try { await start(m); booted(); scope.postMessage({ t: "ready", bootMs: runtime.bootMs, persistent: storage.persistent }); }
  catch (err) {
    broken(err);
    scope.postMessage({ t: "failed", message: (err as Error)?.message ?? String(err), stack: (err as Error)?.stack });
  }
};

const checks = new Map<string, (message: string) => void>();
const check = (url: string) => new Promise<string>((r) => { checks.set(url, r); scope.postMessage({ t: "check", url }); });

async function start({ base: b, manifest, devtools, lazy, direct }: Start) {
  base = b;
  const assets = `${location.origin}${base}_fullstatic/`, v = `?v=${manifest.runtime ?? manifest.version}`;
  // Deployed versions have an address of their own, so that the modules they import do too.
  const server = manifest.server ? assets + manifest.server : `${assets}server.js${v}`;
  if (manifest.hasServer) fetch(server).catch(() => {}); // warm the cache while SQLite starts
  storage = await openStorage(`${assets}sqlite3.wasm.gz${v}`, `/fullstatic${base}${manifest.name}`);
  // Without a network, a shell should not look for unknown commands among Alpine's packages.
  if (manifest.linux && !manifest.wisp) manifest.linux.env = { KW_AUTO_APK: "0", ...manifest.linux.env };
  runtime = new Runtime({
    manifest, devtools, persistent: storage.persistent,
    app: storage.open("app.db", 16), system: storage.open("system.db", 64),
    loadMachine: manifest.linux ? loadMachine(assets, manifest) : null,
    // Browsers may remember that a module did not load, so ask for it at another address.
    importServer: manifest.hasServer ? () => again(
      (n) => import(/* @vite-ignore */ n ? `${server}${server.includes("?") ? "&" : "?"}again=${n}` : server),
      (e) => !(e instanceof TypeError && /import/i.test(e.message))
    ) : null,
    sites: manifest.host ? undefined : createSites({ base, manifest, direct, scratch: storage.scratch, check, changed: () => {
      for (const p of ports) p.postMessage({ t: "sites" } satisfies FromServer);
    } }),
    reset: async () => { await runtime.close(); await storage.wipe(); scope.postMessage({ t: "reload" }); },
    restore: async (b) => {
      await runtime.close();
      await storage.wipe();
      await storage.replace("app.db", b.app);
      await storage.replace("system.db", b.system);
      scope.postMessage({ t: "reload" });
    },
  });
  await runtime.boot();
  if (manifest.linux && !(lazy && manifest.hasServer))
    setTimeout(() => runtime.linux.start().catch((e) => console.error("Linux did not start:", e)), manifest.hasServer ? 300 : 0);
}

const gunzip = (r: Response) => r.body!.pipeThrough(new DecompressionStream("gzip"));

function loadMachine(assets: string, manifest: Manifest): MachineLoader {
  return (host) => resume(host).catch((e) => {
    throw e instanceof RangeError ? new FullstaticError(
      `This device does not have the memory that this app's Linux needs (${manifest.linux!.memory} MB).`,
      "Closing other tabs may help. The app's author can lower MEMORY in the Linuxfile."
    ) : e;
  });
  async function resume({ mounts, commands, received }: Parameters<MachineLoader>[0]): ReturnType<MachineLoader> {
    const image = manifest.linux!, { kernel, disk, parts } = image.files!;
    /** Download a file, and do something with it as it arrives. When that fails, for example because the connection breaks, start over. */
    const get = <T>(name: string, use: (r: Response) => Promise<T>): Promise<T> => again(async (n) => {
      let got = 0, silence: ReturnType<typeof setTimeout>;
      const stop = new AbortController(), alive = () => { clearTimeout(silence); silence = setTimeout(() => stop.abort(new Error(`${name}: the connection is silent`)), 30_000); };
      alive();
      try {
        const r = await fetch(assets + name, { cache: cache(n), signal: stop.signal });
        if (r.status === 404) throw new FullstaticError("A part of this app's Linux is not on the server.", "If a new version was just published, reload the page.");
        if (!r.ok) throw new Error(`${name}: HTTP ${r.status}`);
        return await use(new Response(r.body!.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({ transform(c, out) {
          alive();
          received(c.length);
          got += c.length;
          out.enqueue(c);
        } }))));
      } catch (e) { received(-got); throw e; } finally { clearTimeout(silence!); }
    }, (e) => e instanceof RangeError);
    const base = (r: Response) => r.arrayBuffer().then(async (b) => {
      const sha = [...new Uint8Array(await crypto.subtle.digest("SHA-256", b))].map((x) => x.toString(16).padStart(2, "0")).join("");
      if (sha !== image.baseSha256) throw new Error(`${disk} is damaged`);
      return URL.createObjectURL(new Blob([b]));
    });
    // The parts arrive side by side, and each is unpacked straight to its place.
    const saved = async () => {
      const all = new Uint8Array(image.size);
      await Promise.all(parts.map((name, i) => get(name, async (r) => {
        let at = i * PART;
        for await (const c of gunzip(r) as any) { all.set(c, at); at += c.length; }
      })));
      return all;
    };
    const [{ createKernel, decodeSnapshot, checkSupport }, module, snapshot, diskUrl] = await Promise.all([
      again(() => import("unkernel/web")),
      get(kernel, (r) => WebAssembly.compileStreaming(new Response(gunzip(r) as any, { headers: { "content-type": "application/wasm" } }))),
      saved(),
      get(disk, base),
    ]);
    const support = await checkSupport();
    if (!support.ok)
      throw new Error(
        `This browser cannot run Linux: ${support.problems.join("; ")}. Chrome or Edge 137+, Firefox 153+ and Safari 27+ can.`
      );
    return createKernel({
      worker: true, kernel: module, restore: decodeSnapshot(snapshot),
      distro: { kind: "http", url: diskUrl, sha256: image.baseSha256, ignoreValidator: true },
      net: { kind: "net", backend: { kind: "wisp", servers: manifest.wisp ?? "wss://no-network.invalid/" } },
      mounts, commands, log: () => {},
    } as any).finally(() => scope.postMessage({ t: "linux" })) as any;
  }
}

// ── HTTP, from the service worker ────────────────────────────────────────

/** Browser client id → the profile whose cookies it uses. */
const profiles = new Map<string, string>();
function profileOf(m: { client: string; next: string; profile?: string }): string {
  const p = m.profile ?? profiles.get(m.client) ?? "default";
  if (m.next && p !== "default") profiles.set(m.next, p);
  return p;
}

const ports = new Set<MessagePort>();
function serve(port: MessagePort) {
  ports.add(port);
  const running = new Map<number, Running>();
  const send = (m: FromServer, transfer: Transferable[] = []) => port.postMessage(m, transfer);
  port.onmessage = async ({ data: m }: MessageEvent<ToServer>) => {
    if (m.t === "abort") { running.get(m.id)?.ac.abort(); running.delete(m.id); return; }
    if (m.t === "more") { const r = running.get(m.id); if (r) { r.allowed += m.chunks; r.go?.(); } return; }
    if (m.t === "nav") { profileOf(m); return; }
    // Nobody waits for an answer any more. What changes something goes on to its end.
    if (m.t === "bye") { ports.delete(port); for (const r of running.values()) if (r.reads) { r.ac.abort(); r.go?.(); } return; }
    if (m.t !== "req") return;
    const ac = new AbortController(), run: Running = { ac, allowed: AHEAD, reads: m.method === "GET" || m.method === "HEAD" };
    running.set(m.id, run);
    try { await answer(m, run, send); }
    catch (e) { if (!ac.signal.aborted) send({ t: "fail", id: m.id, message: (e as Error)?.message ?? String(e) }); }
    finally { running.delete(m.id); }
  };
}

/** A request that is being answered, and how many more chunks the page has room for. */
interface Running { ac: AbortController; allowed: number; reads: boolean; go?: () => void }

async function answer(m: WireRequest, run: Running, send: (m: FromServer, t?: Transferable[]) => void) {
  await ready;
  const { ac } = run;
  const jar: CookieJar = runtime.cookies, profile = profileOf(m), headers = new Headers(m.headers);
  const cookie = jar.header(profile, new URL(m.url).pathname);
  if (cookie) headers.set("cookie", cookie);
  const res = await runtime.handle(makeRequest(m.url, { method: m.method, headers, body: m.body, signal: ac.signal }), profile);
  const out: [string, string][] = [];
  res.headers.forEach((v, k) => {
    if (k === "set-cookie") jar.store(profile, v);
    else if (k === "location") out.push([k, rebase(v)]);
    else if (passes(k, res) && !(k === "content-encoding" && PACKED.test(v))) out.push([k, v]);
  });
  const head = { t: "res" as const, id: m.id, status: res.status, headers: out };
  const raw = (res as any)[RAW];
  if (raw !== undefined && !res.bodyUsed && !res.headers.has("content-encoding"))
    return send({ ...head, body: raw, stream: false });
  if (!res.body) return send({ ...head, body: null, stream: false });
  send({ ...head, body: null, stream: true });
  // Nothing unpacks what a service worker answers with, so do it here.
  const packed = res.url ? "" : PACKED.exec(res.headers.get("content-encoding") ?? "")?.[0];
  const reader = (
    packed
      ? res.body.pipeThrough(new DecompressionStream(packed as CompressionFormat) as any) as ReadableStream<Uint8Array>
      : res.body
  ).getReader();
  ac.signal.addEventListener("abort", () => { run.go?.(); void reader.cancel().catch(() => {}); });
  for (;;) {
    if (run.allowed-- <= 0) {
      await new Promise<void>((ok) => { run.go = ok; });
      run.go = undefined;
      if (ac.signal.aborted) return;
    }
    const { done, value } = await reader.read();
    if (done) break;
    const data = value.slice(); // the app may go on using its own
    send({ t: "chunk", id: m.id, data }, [data.buffer]);
  }
  send({ t: "end", id: m.id });
}

const PACKED = /^(gzip|deflate)$/;

/** The server thinks it is at "/", wherever the site is hosted. */
function rebase(url: string): string {
  if (base === "/" || url.startsWith("//")) return url;
  if (url.startsWith("/")) return base + url.slice(1);
  if (url.startsWith(`${location.origin}/`) && !url.startsWith(location.origin + base))
    return location.origin + base + url.slice(location.origin.length + 1);
  return url;
}
