/// <reference lib="webworker" />
import { AHEAD, FRAME_PARAM, PROFILE_PARAM, siteFiles, siteIndex, sitesCache, type FromServer, type SiteIndex, type WireRequest } from "./protocol.ts";

/** Filled in by the CLI. The text changes with every build, which is what makes browsers update the worker. */
declare const __ASSETS__: Record<string, { type: string; size: number }>;
declare const __VERSION__: string;
/** Every file under _fullstatic/, and the start of its SHA-256. */
declare const __PRECACHE__: Record<string, string>;

const sw = self as unknown as ServiceWorkerGlobalScope;
const BASE = new URL("./", sw.location.href).pathname;
const PREFIX = `fullstatic ${BASE} `;
const CACHE = PREFIX + __VERSION__;
const older = async () => (await caches.keys()).filter((k) => k.startsWith(PREFIX) && k !== CACHE);
/** The large files of Linux have a hash of their content in the name. The others get the version into the query, which makes the URL new for each build. */
const NAMED = /^_fullstatic\/[^/]+\.[\w-]{8}\.(gz|wasm\.gz|erofs)$/;
const address = (path: string) => `${BASE}${path}${NAMED.test(path) ? "" : `?v=${__VERSION__}`}`;

/** The first 8 characters in base64url, as the CLI writes them */
const sha = async (b: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest("SHA-256", b), 0, 6))).replaceAll("+", "-").replaceAll("/", "_");

sw.addEventListener("activate", (e) => e.waitUntil((async () => {
  // Of older versions, keep what this one has too: the kernel, for example. precache() takes it over.
  for (const name of await older()) {
    const cache = await caches.open(name);
    for (const { url } of await cache.keys()) {
      const path = new URL(url).pathname.slice(BASE.length);
      if (!NAMED.test(path) || !Object.hasOwn(__PRECACHE__, path)) await cache.delete(url);
    }
  }
  await sw.clients.claim();
})()));

interface Pending {
  req: WireRequest;
  resolve: (r: Response) => void;
  stream?: ReadableStreamDefaultController<Uint8Array>;
  /** Chunks of the answer that came, and how many the app may have sent. */
  got: number;
  allowed?: number
}
let nextId = 1;

/** One app: the site itself, or one that it deployed under an address of its own. */
class Site {
  #pending = new Map<number, Pending>();
  #port?: MessagePort; #portId = ""; #waiting: (() => void)[] = []; #asked = 0;
  constructor(readonly base: string, public assets: Record<string, { type: string; size: number }>, public deployed?: {
    files: string;
    manifest: any
  }) {}

  // ── The app, on the other end of a MessagePort ─────────────────────────

  connect(p: MessagePort, id: string) {
    const replaced = this.#port && this.#portId !== id;
    this.#port = p; this.#portId = id;
    p.onmessage = (e: MessageEvent<FromServer>) => this.#receive(e.data);
    if (replaced) {
      // The tab that ran the app is gone and this is its successor. Requests that
      // cannot have changed anything run again; the page decides about the others.
      for (const [rid, q] of [...this.#pending]) {
        if (q.stream) { try { q.stream.close(); } catch { /* cancelled */ } this.#pending.delete(rid); }
        else if (q.req.method === "GET" || q.req.method === "HEAD") p.postMessage(q.req);
        else { this.#pending.delete(rid); q.resolve(new Response("The app restarted during this request.", { status: 503 })); }
      }
    }
    this.#waiting.splice(0).forEach((f) => f());
  }

  /** End what is open. Event streams connect again by themselves, to the next version. */
  end() {
    for (const [id, q] of this.#pending) {
      this.#port?.postMessage({ t: "abort", id });
      if (q.stream) { try { q.stream.close(); } catch { /* cancelled */ } }
      else q.resolve(updating());
    }
    this.#pending.clear();
    this.#waiting.splice(0).forEach((f) => f());
  }

  #receive(m: FromServer) {
    if (m.t === "sites") { refresh(); return; }
    const q = this.#pending.get(m.id);
    if (!q) return;
    if (m.t === "res") {
      let body: any = m.body;
      if (m.stream) {
        q.allowed = AHEAD;
        body = new ReadableStream<Uint8Array>({
          start: (c) => { q.stream = c; },
          // Allow as many more as there is room for, a few at a time.
          pull: (c) => {
            const more = q.allowed! - q.got > AHEAD / 2 ? 0 : q.got + c.desiredSize! - q.allowed!;
            if (more > 0) { q.allowed! += more; this.#port?.postMessage({ t: "more", id: m.id, chunks: more }); }
          },
          cancel: () => { this.#pending.delete(m.id); this.#port?.postMessage({ t: "abort", id: m.id }); },
        }, { highWaterMark: AHEAD });
      } else this.#pending.delete(m.id);
      q.resolve(new Response([204, 205, 304].includes(m.status) ? null : body, { status: m.status, headers: m.headers }));
    } else if (m.t === "chunk") { q.got++; try { q.stream?.enqueue(m.data); } catch { /* cancelled */ } }
    else if (m.t === "end") { this.#pending.delete(m.id); try { q.stream?.close(); } catch { /* cancelled */ } }
    else {
      this.#pending.delete(m.id);
      if (q.stream) q.stream.error(new Error(m.message));
      else q.resolve(new Response(m.message, { status: 502 }));
    }
  }

  /** The browser stops idle service workers, and the port goes with them: ask the pages for a new one. */
  async #server(): Promise<MessagePort | undefined> {
    if (this.#port) return this.#port;
    const got = new Promise<void>((r) => this.#waiting.push(r));
    if (Date.now() - this.#asked > 100) { this.#asked = Date.now(); await tell({ fullstatic: "port?", base: this.base }); }
    await got;
    return this.#port;
  }

  // ── Requests ───────────────────────────────────────────────────────────

  async route(e: FetchEvent, url: URL, path: string): Promise<Response> {
    const req = e.request;
    if (req.mode === "navigate" && !(await this.#inFrame(e, url))) return this.#shell();
    const profile = url.searchParams.get(PROFILE_PARAM) ?? undefined;
    if (url.searchParams.has(FRAME_PARAM) || profile) {
      url.searchParams.delete(FRAME_PARAM);
      url.searchParams.delete(PROFILE_PARAM);
    }

    if (req.method === "GET" || req.method === "HEAD") {
      const file = this.#find(path);
      if (file) {
        // Static pages do not reach the app, but it has to know which profile they belong to.
        if (req.mode === "navigate")
          (await this.#server())?.postMessage(
            { t: "nav", client: e.clientId || (e as any).replacesClientId || "", next: e.resultingClientId, profile }
          );
        return this.#html(await this.asset(req, `public${encodeURI(file)}`, this.assets[file]!.type), req);
      }
    }
    const id = nextId++, from = e.clientId || (e as any).replacesClientId || "";
    const body = req.method === "GET" || req.method === "HEAD" ? undefined : await req.arrayBuffer();
    const wire: WireRequest = {
      t: "req", id, method: req.method, url: `${url.origin}${path}${url.search}`, headers: [...req.headers], body,
      client: from, next: req.mode === "navigate" ? e.resultingClientId : "", profile,
    };
    const p = retired ? undefined : await this.#server();
    if (!p) return updating();
    return this.#html(await new Promise<Response>((resolve) => {
      this.#pending.set(id, { req: wire, resolve, got: 0 });
      req.signal.addEventListener("abort", () => {
        if (!this.#pending.delete(id)) return;
        this.#port?.postMessage({ t: "abort", id });
        resolve(Response.error()); // nobody waits for it, except the browser, before it lets this worker go
      });
      p.postMessage(wire); // the body is copied, not moved, so that a GET can be sent again
    }), req);
  }

  /** Is this navigation for the app inside the shell, or for a tab that still needs the shell? */
  async #inFrame(e: FetchEvent, url: URL): Promise<boolean> {
    if (e.request.destination === "document" || url.searchParams.get(FRAME_PARAM) === "shell") return false;
    if (url.searchParams.has(FRAME_PARAM) || url.searchParams.has(PROFILE_PARAM)) return true;
    // A frame of one of our own pages, or another site that embeds the app and needs the shell? Browsers
    // leave clientId empty for a frame's first load, so go by the referrer as well.
    const here = sw.location.origin + this.base;
    return e.request.referrer.startsWith(here) || !!(e.clientId && (await sw.clients.get(e.clientId))?.url.startsWith(here));
  }

  #find(path: string): string | undefined {
    let p: string;
    try { p = decodeURI(path); } catch { return; }
    if (Object.hasOwn(this.assets, p)) return p;
    for (const alt of p.endsWith("/") ? [`${p}index.html`] : [`${p}.html`, `${p}/index.html`])
      if (Object.hasOwn(this.assets, alt)) return alt;
    return;
  }

  async #shell(): Promise<Response> {
    let html = (
      await (await host.asset(new Request(`${BASE}_fullstatic/shell.html`), "shell.html")).text()
    ).replace('<base href="./">', `<base href="${this.base}">`);
    if (this.deployed) {
      const { manifest: m } = this.deployed;
      const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
      html = html.replace(/(<script type="application\/json" id="fullstatic">)(.*?)(<\/script>)/s, (_, a, own, b) => {
        const { linux } = JSON.parse(own);
        return a + JSON.stringify(
          {
            ...m,
            assets: Object.fromEntries(Object.entries(m.assets).slice(0, 1)),
            linux,
            linuxOnDemand: true,
            host: BASE,
            runtime: __VERSION__,
          }
        ).replaceAll("<", "\\u003c") + b;
      }).replace(
        /<title>.*?<\/title>/s,
        () => `<title>${esc(m.name)}</title>`
      ).replace(/<link rel="icon"[^>]*>/, '<link rel="icon" href="data:,">');
    }
    return new Response(html, { headers: { "content-type": "text/html; charset=utf-8" } });
  }

  /** Pages get one small script: it keeps links under the site's base path and tells the shell where it is. */
  #html(r: Response, req: Request): Response {
    if (req.mode !== "navigate" || !r.body || !r.headers.get("content-type")?.startsWith("text/html")) return r;
    const tag = new TextEncoder().encode(`<script src="${this.base}_fullstatic/bridge.js"></script>`);
    const dec = new TextDecoder(), enc = new TextEncoder();
    let head: string | undefined = "";
    const flush = (c: TransformStreamDefaultController, final: boolean) => {
      const m = /<head[^>]*>/i.exec(head!);
      const at = m
        ? m.index + m[0].length
        : final || head!.length > 4096
        ? (/^\s*<!doctype[^>]*>/i.exec(head!)?.[0].length ?? 0)
        : -1;
      if (at < 0) return;
      c.enqueue(enc.encode(head!.slice(0, at))); c.enqueue(tag); c.enqueue(enc.encode(head!.slice(at)));
      head = undefined;
    };
    const headers = new Headers(r.headers); headers.delete("content-length");
    return new Response(r.body.pipeThrough(new TransformStream({
      transform(chunk, c) {
        if (head === undefined) c.enqueue(chunk);
        else { head += dec.decode(chunk, { stream: true }); flush(c, false); }
      },
      flush(c) { if (head !== undefined) flush(c, true); },
    })), { status: r.status, headers });
  }

  /** A file under _fullstatic/: from this build, or from what was deployed. */
  async asset(req: Request, name: string, type?: string): Promise<Response> {
    if (this.deployed) {
      // A new Response: modules take their own address from it, and the original has the host's.
      if (!/^(public|app)\//.test(name)) {
        const r = await host.asset(req, name, type);
        return new Response(r.body, { status: r.status, headers: r.headers });
      }
      const r = await caches.match(sw.location.origin + this.deployed.files + name, { cacheName: sitesCache(BASE) });
      return r ? part(req, r, type) : new Response("Not found", { status: 404 });
    }
    const path = `_fullstatic/${name}`, cached = await kept(path);
    if (cached) return part(req, cached, type);
    const range = req.headers.get("range");
    const r = await fetch(address(path), { headers: range ? { range } : {}, signal: stop.signal, cache: req.cache === "reload" ? "reload" : "default" });
    if (!type) return r;
    const headers = new Headers(range ? r.headers : {}); headers.set("content-type", type);
    return new Response(r.body, { status: r.status, headers });
  }
}

const kept = async (path: string) => await (await caches.open(CACHE)).match(BASE + path) ?? (NAMED.test(path) ? caches.match(BASE + path) : undefined);

/** All of a stored file, or the bytes that the request asks for. */
async function part(req: Request, r: Response, type?: string): Promise<Response> {
  const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.get("range") ?? "");
  if (!range) return type ? new Response(r.body, { headers: { "content-type": type } }) : r;
  const blob = await r.blob();
  const from = Number(range[1]);
  const to = range[2] ? Math.min(Number(range[2]), blob.size - 1) : blob.size - 1;
  return new Response(
    blob.slice(from, to + 1),
    {
      status: 206,
      headers: {
        "content-range": `bytes ${from}-${to}/${blob.size}`,
        "content-type": type ?? "application/octet-stream",
        "accept-ranges": "bytes",
      },
    }
  );
}

const host = new Site(BASE, __ASSETS__);

// ── Apps that this site has deployed ─────────────────────────────────────

const deployed = new Map<string, Site>();
let listed = list();
/** Read the list again. Requests that arrive meanwhile wait for it. */
function refresh() { listed = listed.then(list, list); }

async function list(): Promise<void> {
  const from = (path: string) => caches.match(sw.location.origin + path, { cacheName: sitesCache(BASE) });
  const index: SiteIndex = (await (await from(siteIndex(BASE)))?.json()) ?? {};
  for (const [name, site] of deployed) if (!Object.hasOwn(index, name)) {
    deployed.delete(name);
    void tell({ fullstatic: "version", base: site.base, version: null });
  }
  for (const [name, { current }] of Object.entries(index)) {
    const site = deployed.get(name), files = siteFiles(BASE, name, current);
    if (site?.deployed!.files === files) continue;
    const manifest = await (await from(`${files}site.json`))?.json();
    if (!manifest) continue;
    if (!site) { deployed.set(name, new Site(`${BASE}${name}/`, manifest.assets, { files, manifest })); continue; }
    site.assets = manifest.assets; site.deployed = { files, manifest };
    void tell({ fullstatic: "version", base: site.base, version: current });
  }
}

/** Which app answers a request, and what the path is from its point of view. */
async function resolve(path: string, client = ""): Promise<[Site, string]> {
  await listed;
  const inner = path.startsWith(BASE) ? path.slice(BASE.length - 1) : path;
  if (!deployed.size || path.startsWith(`${BASE}_fullstatic/`)) return [host, inner];
  const named = deployed.get(inner.split("/")[1]!), rest = () => inner.slice(inner.indexOf("/", 1)) || "/";
  if (named && path.startsWith(named.base)) return [named, rest()];
  // Apps ask for "/api/things", wherever they are: the page that asks tells which one it is.
  const from = client && (await sw.clients.get(client))?.url;
  if (from) for (const s of deployed.values()) if (from.startsWith(sw.location.origin + s.base)) return [s, path];
  return named && inner.includes("/", 1) ? [named, rest()] : [host, inner];
}

async function tell(message: unknown) {
  for (const c of await sw.clients.matchAll({ type: "window", includeUncontrolled: true })) c.postMessage(message);
}

sw.addEventListener("message", (e) => {
  const m = e.data;
  if (m?.fullstatic === "port") e.waitUntil(resolve(m.base).then(([s]) => s.connect(e.ports[0]!, m.id)));
  else if (m?.fullstatic === "claim") e.waitUntil(sw.clients.claim());
  else if (m?.fullstatic === "precache") e.waitUntil(precache(m.linux));
  // A page sends these two to change to a new version: the first to the old worker, the second to the new one.
  else if (m?.fullstatic === "retire") { retire(); e.ports[0]?.postMessage("done"); }
  else if (m?.fullstatic === "start") void sw.skipWaiting();
});

/**
 * The browser starts a new worker when the old one has nothing left to do. An event stream or a
 * request of a page that has left would keep the old one busy without an end, so all of them end here.
 */
let retired: ReturnType<typeof setTimeout> | undefined, stop = new AbortController();
function retire() {
  stop.abort(); stop = new AbortController();
  for (const s of [host, ...deployed.values()]) s.end();
  // Still here? Then the new worker did not start, and this one goes on.
  clearTimeout(retired); retired = setTimeout(() => { retired = undefined; }, 1500);
}
const updating = () => new Response("A new version of the app is starting.", { status: 503, headers: { "retry-after": "1" } });

/**
 * Once the app is up, keep everything it is made of, so that it opens without a network: the app itself
 * at once, and Linux, which is much larger, when the first requests are through.
 */
async function precache(linux: boolean) {
  if (retired) return;
  const cache = await caches.open(CACHE), { signal } = stop;
  const all = Object.keys(__PRECACHE__), large = (p: string) => /linux[-.]|unkernel|alpine/.test(p.split("/")[1]!);
  const pause = (ms: number) => new Promise((r) => { setTimeout(r, ms); signal.addEventListener("abort", r); });
  /**
   * What is stored here is used until the next version, so make sure that it is right. A connection can break, and
   * right after a new version was published, a host may still send some of the old files. What the page has already
   * loaded comes from the HTTP cache.
   */
  const store = async (path: string) => {
    if (await cache.match(BASE + path)) return;
    const had = await kept(path);
    if (had) return cache.put(BASE + path, had);
    for (const wait of [1000, 5000, 20_000, 0]) {
      const r = await fetch(address(path), { signal, cache: wait === 1000 ? "default" : "reload" }).catch(() => undefined);
      const copy = r?.clone(), bytes = r?.ok ? await r.arrayBuffer().catch(() => undefined) : undefined;
      // Some hosts change files as they send them. Those do not have a hash in the name.
      if (bytes && (await sha(bytes) === __PRECACHE__[path] || (!wait && !NAMED.test(path)))) return cache.put(BASE + path, copy!);
      if (wait) await pause(wait);
      if (signal.aborted) break;
    }
    throw new Error(`${path} did not load`);
  };
  const keep = (paths: string[], atOnce: number) => Promise.all(Array.from({ length: atOnce }, async () => {
    for (let p; (p = paths.shift());) await store(p);
  }));
  await keep(all.filter((p) => !large(p)), 12);
  if (linux && !(await cache.match(`${BASE}_fullstatic/offline-ready`))) {
    await pause(1500);
    await keep(all.filter(large), 4);
  }
  if (!linux && all.some(large)) return;
  for (const name of await older()) await caches.delete(name);
  await cache.put(`${BASE}_fullstatic/offline-ready`, new Response("yes"));
}

sw.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url), path = url.pathname;
  if (url.origin !== sw.location.origin || path.startsWith(`${BASE}__dev`) || path === `${BASE}fullstatic-sw.js`) return;
  e.respondWith((async () => {
    const sites = `${BASE}_fullstatic/sites/`;
    if (path.startsWith(sites)) return staged(path, url.searchParams.has("check"));
    // a tab goes by its address alone
    const [site, inner] = await resolve(path, e.request.destination === "document" ? "" : e.clientId);
    if (site === host && deployed.has(inner.slice(1))) return Response.redirect(`${path}/${url.search}`);
    return inner.startsWith("/_fullstatic/") ? site.asset(e.request, inner.slice(13)) : site.route(e, url, inner);
  })());
});

/** Files of a version that is being checked: the entry throws before any of the code can run. */
async function staged(path: string, check: boolean): Promise<Response> {
  const r = await caches.match(sw.location.origin + path, { cacheName: sitesCache(BASE) });
  if (!r) return new Response("Not found", { status: 404 });
  return check ? new Response(`import "data:text/javascript,throw'checked'";${await r.text()}`, { headers: r.headers }) : r;
}
