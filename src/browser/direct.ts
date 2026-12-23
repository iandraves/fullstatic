/**
 * For browsers that refuse service workers: some private windows, and browsers inside other apps. Then nothing
 * stands between the app's pages and the network, so the pages ask the app's server themselves. The shell and every
 * page of the app load this, before anything else. It replaces what pages use to reach a server, and what the
 * browser loads by itself, such as images, gets addresses that it can load from.
 */
import type { Manifest } from "../core/types.ts";
import { Calls, type Port } from "./calls.ts";
import { fileFor, PROFILE_PARAM, type FromServer, type ToServer } from "./protocol.ts";

interface Visit { html: string; url: string; client: string }
/** What the shell has for the app's pages. They are of the same site, so they can call it. */
export interface Door {
  base: string; version: string; assets: Manifest["assets"];
  /** Connects a page to the app's server, also when that starts again later. Gives what ends it. */
  join(calls: Calls): () => void;
  /** Pages that were asked for by the page before them. */
  visits: Map<string, Visit>;
  /** The app's first page is there. */
  shown(): void;
  /** The address of a frame that shows a page of the app. */
  frame(url: string): string;
}
/** What this module offers to the shell. */
export interface Direct {
  open(o: { base: string; version: string; assets: Manifest["assets"]; shown(): void }): {
    /** This tab runs the app now: in this worker. */
    lead(worker: Worker, id: string): void;
  };
}
declare global { interface Window { fullstaticDoor?: Door; fullstaticDirect?: Direct } }

const native = { fetch: window.fetch.bind(window), EventSource, XMLHttpRequest, Worker, beacon: navigator.sendBeacon.bind(navigator) };
const HERE = location.origin, me = { client: crypto.randomUUID() as string };
let door: Door, calls: Calls;

// ── Addresses ────────────────────────────────────────────────────────────

/** What a path of this site is from the app's point of view, which thinks it is at "/". */
const inner = (u: URL) => (u.pathname.startsWith(door.base) ? u.pathname.slice(door.base.length - 1) : u.pathname);
/** Does the app answer this? Else the web host does, or another site. */
const ours = (u: URL) => u.origin === HERE && u.protocol === location.protocol && !/^\/(_fullstatic\/|__dev$)/.test(inner(u));
/** Where the web host has a static file of the app */
const stored = (file: string, search = "") => `${HERE}${door.base}_fullstatic/public${encodeURI(file)}?v=${door.version}${search.replace("?", "&")}`;
const frame = (url: string) => `${door.base}_fullstatic/frame.html?v=${door.version}&to=${encodeURIComponent(url)}`;
const parse = (url: string | URL, from: string = document.baseURI) => { try { return new URL(url, from); } catch { return; } };

// ── Requests ─────────────────────────────────────────────────────────────

interface More { next?: string; navigate?: boolean }
/** Answers a request as the service worker would, and follows redirects, which browsers do on their own there. */
async function ask(req: Request, more: More = {}): Promise<Response> {
  let url = new URL(req.url), { method } = req, headers = new Headers(req.headers);
  let body = method === "GET" || method === "HEAD" ? undefined : await req.arrayBuffer();
  if (!headers.has("accept")) headers.set("accept", more.navigate ? "text/html,application/xhtml+xml,*/*;q=0.8" : "*/*");
  const { hash } = url;
  for (let hops = 0; ; hops++) {
    const shown = new URL(url);
    const profile = url.searchParams.get(PROFILE_PARAM) ?? undefined;
    if (profile) url.searchParams.delete(PROFILE_PARAM);
    const path = inner(url), file = body ? undefined : fileFor(door.assets, path);
    let r: Response | undefined;
    if (file && (method === "GET" || method === "HEAD")) {
      if (more.navigate) await calls.tell({ t: "nav", client: me.client, next: more.next ?? "", profile });
      const range = headers.get("range");
      r = await native.fetch(stored(file), { method, signal: req.signal, headers: range ? { range } : {} });
      const type = new Headers(range ? r.headers : {});
      type.set("content-type", door.assets[file]!.type);
      if (r.ok) r = new Response(method === "HEAD" ? null : r.body, { status: r.status, headers: type });
    } else r = await calls.send(
      { method, url: `${HERE}${path}${url.search}`, headers: [...headers], body, client: me.client, next: more.next ?? "", profile },
      req.signal
    );
    if (req.signal.aborted) throw req.signal.reason;
    if (!r) r = new Response("The app is starting again.", { status: 503, headers: { "retry-after": "1" } });
    if (r.type === "error") throw new TypeError("Failed to fetch");
    const to = [301, 302, 303, 307, 308].includes(r.status) && r.headers.get("location");
    if (!to || req.redirect === "manual") {
      if (hash && !shown.hash) shown.hash = hash;
      // Whoever stops a request is told so, instead of that it failed.
      const { signal } = req, answer: any = r;
      for (const read of ["text", "json", "arrayBuffer", "blob", "bytes", "formData"]) {
        const own = answer[read];
        answer[read] = () => own.call(answer).catch((e: unknown) => { throw signal.aborted ? signal.reason : e; });
      }
      return Object.defineProperties(r, { url: { value: shown.href }, redirected: { value: hops > 0 } });
    }
    if (req.redirect === "error" || hops === 20) throw new TypeError("Failed to fetch");
    url = new URL(to, shown);
    if (profile && !url.searchParams.has(PROFILE_PARAM)) url.searchParams.set(PROFILE_PARAM, profile);
    if (r.status === 303 || (r.status < 303 && method === "POST")) {
      if (method !== "HEAD") method = "GET";
      body = undefined;
      headers = new Headers([...headers].filter(([k]) => !k.startsWith("content-")));
    }
    if (!ours(url)) {
      // Pages go to other sites by themselves.
      if (more.navigate) return Object.defineProperty(new Response(null, { status: 204 }), "away", { value: url.href });
      return native.fetch(url, { method, headers, body, signal: req.signal, credentials: req.credentials });
    }
  }
}

const direct: typeof fetch = async (input, init) => {
  const req = new Request(input, init), url = new URL(req.url);
  if (ours(url)) return ask(req);
  // The app's own copy of a library, asked for as if the site were at "/"
  return url.origin === HERE && !url.pathname.startsWith(door.base) && inner(url).startsWith("/_fullstatic/")
    ? native.fetch(door.base + url.pathname.slice(1) + url.search, init)
    : native.fetch(input, init);
};

/** Server-sent events, read from an answer that streams. */
class DirectEvents extends EventTarget {
  readyState = 0; readonly withCredentials = false;
  onopen: any = null; onmessage: any = null; onerror: any = null;
  #stop = new AbortController(); #last = ""; #wait = 100;
  constructor(readonly url: string) { super(); void this.#run(); }
  close() { this.readyState = 2; this.#stop.abort(); }
  #emit(e: Event) { (this as any)[`on${e.type}`]?.call(this, e); this.dispatchEvent(e); }
  async #run() {
    let opened = false;
    while (this.readyState < 2) {
      try {
        const headers: Record<string, string> = { accept: "text/event-stream", "cache-control": "no-cache" };
        if (this.#last) headers["last-event-id"] = this.#last;
        const r = await ask(new Request(this.url, { headers, signal: this.#stop.signal }));
        const fits = r.ok && r.headers.get("content-type")?.startsWith("text/event-stream");
        // A server that is just starting again may say 503.
        if (!fits && !(opened && r.status > 500)) { this.readyState = 2; this.#emit(new Event("error")); return; }
        if (fits) {
          opened = true; this.readyState = 1;
          this.#emit(new Event("open"));
          await this.#read(r.body!);
        }
      } catch { /* the connection is gone: connect again */ }
      if (this.readyState === 2) return;
      this.readyState = 0;
      this.#emit(new Event("error"));
      await new Promise((r) => setTimeout(r, this.#wait));
    }
  }
  async #read(body: ReadableStream<Uint8Array>) {
    let text = "", data: string[] = [], type = "", id = this.#last;
    for await (const part of body.pipeThrough(new TextDecoderStream() as any) as any) {
      text += part;
      const lines = text.split(/\r\n|\n|\r(?!$)/);
      text = lines.pop()!;
      for (const line of lines) {
        if (!line) {
          this.#last = id;
          if (data.length) this.#emit(new MessageEvent(type || "message", { data: data.join("\n"), lastEventId: id, origin: HERE }));
          data = []; type = "";
          if (this.readyState === 2) return;
          continue;
        }
        const [, field, value = ""] = /^([^:]*)(?:: ?(.*))?$/s.exec(line)!;
        if (field === "data") data.push(value);
        else if (field === "event") type = value;
        else if (field === "id" && !value.includes("\0")) id = value;
        else if (field === "retry" && /^\d+$/.test(value)) this.#wait = Number(value);
      }
    }
  }
}

/** The older way to send requests, which many libraries still use. Other sites get the browser's own. */
class DirectRequest extends (XMLHttpRequest as any) {
  #to?: { method: string; url: string; headers: Headers };
  #state = 0; #answer?: Response; #bytes: Uint8Array[] = []; #body: any; #stop?: AbortController; #text = ""; #type?: string;
  open(method: string, url: string | URL, async = true, ...rest: any[]) {
    this.#stop?.abort();
    this.#stop = this.#answer = this.#to = undefined;
    this.#bytes = []; this.#text = ""; this.#body = undefined;
    const to = parse(url)!, file = ours(to) && fileFor(door.assets, inner(to));
    if (!ours(to) || !async) return super.open(method, file ? stored(file) : url, async, ...rest);
    this.#to = { method, url: to.href, headers: new Headers() };
    this.#state = 0; this.#go(1);
  }
  get readyState() { return this.#to ? this.#state : super.readyState; }
  get status() { return this.#to ? this.#answer?.status ?? 0 : super.status; }
  get statusText() { return this.#to ? this.#answer?.statusText ?? "" : super.statusText; }
  get responseURL() { return this.#to ? this.#answer?.url.replace(/#.*/, "") ?? "" : super.responseURL; }
  get responseText() {
    if (!this.#to) return super.responseText;
    if (this.responseType && this.responseType !== "text") throw new DOMException("The response is not text.", "InvalidStateError");
    return this.#text;
  }
  get response() {
    if (!this.#to) return super.response;
    const kind = this.responseType;
    if (!kind || kind === "text") return this.#text;
    if (this.#state < 4 || !this.#answer) return null;
    return this.#body ??= this.#build(kind);
  }
  get responseXML() {
    return this.#to ? /xml/.test(this.#mime()) ? new DOMParser().parseFromString(this.#text, "application/xml") : null : super.responseXML;
  }
  #mime() { return this.#type ?? this.#answer?.headers.get("content-type") ?? ""; }
  #build(kind: string) {
    const blob = new Blob(this.#bytes as BlobPart[], { type: this.#mime() });
    if (kind === "blob") return blob;
    if (kind === "document") return new DOMParser().parseFromString(this.#text, /xml/.test(this.#mime()) ? "application/xml" : "text/html");
    if (kind === "json") { try { return JSON.parse(this.#text); } catch { return null; } }
    const all = new Uint8Array(blob.size);
    let at = 0;
    for (const b of this.#bytes) { all.set(b, at); at += b.length; }
    return all.buffer;
  }
  overrideMimeType(type: string) { this.#type = type; if (!this.#to) super.overrideMimeType(type); }
  setRequestHeader(name: string, value: string) { this.#to ? this.#to.headers.append(name, value) : super.setRequestHeader(name, value); }
  getResponseHeader(name: string) { return this.#to ? this.#answer?.headers.get(name) ?? null : super.getResponseHeader(name); }
  getAllResponseHeaders() {
    return this.#to ? [...this.#answer?.headers ?? []].map(([k, v]) => `${k}: ${v}\r\n`).join("") : super.getAllResponseHeaders();
  }
  abort() {
    if (!this.#to) return super.abort();
    const running = this.#stop && this.#state > 0 && this.#state < 4;
    this.#stop?.abort();
    if (running) this.#fail("abort");
    this.#state = 0;
  }
  #go(state: number) { this.#state = state; this.dispatchEvent(new Event("readystatechange")); }
  #fail(why: string) {
    this.#stop = this.#answer = undefined; this.#text = ""; this.#bytes = [];
    this.#go(4);
    for (const type of [why, "loadend"]) this.dispatchEvent(new ProgressEvent(type));
  }
  send(body?: any) {
    if (!this.#to) return super.send(body);
    const { method, url, headers } = this.#to, stop = this.#stop = new AbortController();
    const late = this.timeout && setTimeout(() => { if (this.#stop === stop) { stop.abort(); this.#fail("timeout"); } }, this.timeout);
    void (async () => {
      const plain = method === "GET" || method === "HEAD";
      const req = new Request(url, { method, headers, body: plain ? undefined : body instanceof Document ? body.documentElement.outerHTML : body, signal: stop.signal });
      const report = (to: EventTarget, type: string, loaded = 0, total = 0) => to.dispatchEvent(new ProgressEvent(type, { loaded, total, lengthComputable: total > 0 }));
      report(this as any, "loadstart");
      if (!plain && body != null) {
        const { byteLength: n } = await req.clone().arrayBuffer();
        for (const type of ["loadstart", "progress", "load", "loadend"]) report(this.upload, type, type === "loadstart" ? 0 : n, n);
      }
      const r = this.#answer = await ask(req);
      if (this.#stop !== stop) return;
      this.#go(2);
      const total = Number(r.headers.get("content-length") ?? 0), letters = new TextDecoder(/charset=["']?([\w-]+)/i.exec(this.#mime())?.[1] ?? "utf-8");
      const text = !/^(arraybuffer|blob)$/.test(this.responseType);
      let loaded = 0;
      if (r.body) for await (const part of r.body as any) {
        if (this.#stop !== stop) return;
        this.#bytes.push(part); loaded += part.length;
        if (text) this.#text += letters.decode(part, { stream: true });
        this.#go(3);
        report(this as any, "progress", loaded, total);
      }
      this.#text += letters.decode();
      this.#go(4);
      for (const type of ["load", "loadend"]) report(this as any, type, loaded, total);
    })().catch(() => { if (this.#stop === stop) this.#fail("error"); }).finally(() => clearTimeout(late));
  }
}

function patchRequests() {
  window.fetch = direct;
  window.XMLHttpRequest = DirectRequest as any;
  window.EventSource = new Proxy(native.EventSource, {
    construct: (Native, [url, init]) => { const to = parse(url); return to && ours(to) ? new DirectEvents(to.href) : new Native(url, init); },
  });
  navigator.sendBeacon = (url, data) => {
    const to = parse(url);
    if (!to || !ours(to)) return native.beacon(url, data);
    void ask(new Request(to, { method: "POST", body: data ?? null })).catch(() => {});
    return true;
  };
}

// ── What the browser loads by itself ─────────────────────────────────────

const blobs = new Map<string, Promise<string>>();
/** An answer of the app's server, at an address that the browser can load. */
const blob = (u: URL) => {
  const key = u.href;
  if (!blobs.has(key)) blobs.set(key, ask(new Request(u)).then(async (r) => (r.ok ? URL.createObjectURL(await r.blob()) : key)).catch(() => key));
  return blobs.get(key)!;
};
/** Where to load an address from: undefined if it is good as it is, and a promise if the server has to answer first. */
function source(value: string, from?: string): string | Promise<string> | undefined {
  if (!value || /^(data|blob|javascript|about):/i.test(value)) return;
  const u = parse(value, from);
  if (!u || !ours(u)) return;
  const file = fileFor(door.assets, inner(u));
  return file ? stored(file, u.search) + u.hash : blob(u).then((b) => b + u.hash);
}
const URLS = /url\(\s*(["']?)([^"')]+)\1\s*\)|(@import\s+)(["'])([^"']+)\4/g;
async function css(text: string, from: string): Promise<string> {
  const to = new Map<string, string>();
  for (const m of text.matchAll(URLS)) { const v = (m[2] ?? m[5])!; to.set(v, await source(v, from) ?? parse(v, from)?.href ?? v); }
  return to.size ? text.replace(URLS, (_, _q, u, at, _r, v) => (u ? `url("${to.get(u)}")` : `${at}"${to.get(v)}"`)) : text;
}

/** Elements that load something, and the attribute that says from where */
const LOADS = "img[src], img[srcset], source[src], source[srcset], script[src], link[href], video[src], video[poster], audio[src], track[src], embed[src], object[data], input[src], iframe[src], image[href], use[href]";
const ATTRIBUTES = ["src", "srcset", "poster", "data", "href"];
const loads = (el: Element, name: string) => (name === "href"
  ? el.localName === "link" ? !/\b(canonical|alternate|author|help|license|next|prev|search)\b/.test(el.getAttribute("rel") ?? "") : /^(image|use)$/.test(el.localName)
  : name === "data" ? el.localName === "object" : name === "poster" ? el.localName === "video" : !/^(a|form)$/.test(el.localName));
/** The new value of an attribute, if it needs one. */
function moved(el: Element, name: string, value: string, from?: string): string | Promise<string> | undefined {
  if (el.localName === "iframe") {
    const u = parse(value, from);
    return u && ours(u) && u.protocol !== "about:" ? frame(u.href) : undefined;
  }
  if (name !== "srcset") return source(value, from);
  const parts = value.split(/,\s+/).map((p) => p.trim().split(/\s+/)), all = parts.map(([u]) => source(u!, from));
  if (!all.some(Boolean)) return;
  const join = (to: (string | undefined)[]) => parts.map(([u, ...size], i) => [to[i] ?? u, ...size].join(" ")).join(", ");
  return all.some((a) => a instanceof Promise) ? Promise.all(all).then(join) : join(all as (string | undefined)[]);
}

function patchLoading() {
  const { setAttribute } = Element.prototype;
  const put = (el: Element, name: string, value: string, set: (v: string) => void) => {
    const to = ATTRIBUTES.includes(name) && loads(el, name) ? moved(el, name, value) : undefined;
    to instanceof Promise ? void to.then(set) : set(to ?? value);
  };
  Element.prototype.setAttribute = function (name, value) {
    put(this, name.toLowerCase(), `${value}`, (v) => setAttribute.call(this, name, v));
  };
  for (const [type, name] of [
    [HTMLImageElement, "src"], [HTMLImageElement, "srcset"], [HTMLSourceElement, "src"], [HTMLSourceElement, "srcset"], [HTMLScriptElement, "src"],
    [HTMLLinkElement, "href"], [HTMLMediaElement, "src"], [HTMLVideoElement, "poster"], [HTMLTrackElement, "src"], [HTMLEmbedElement, "src"],
    [HTMLObjectElement, "data"], [HTMLInputElement, "src"], [HTMLIFrameElement, "src"],
  ] as [any, string][]) {
    const own = Object.getOwnPropertyDescriptor(type.prototype, name)!;
    Object.defineProperty(type.prototype, name, { ...own, set(v) { put(this, name, `${v}`, (to) => own.set!.call(this, to)); } });
  }
  window.Worker = new Proxy(native.Worker, { construct: (Native, [url, ...more]) => {
    const u = parse(url), file = u && ours(u) && fileFor(door.assets, inner(u));
    return new Native(file ? stored(file) : url, ...more);
  } });
  /** HTML that a script makes: static files get their address before the browser looks for them. */
  const ready = (html: any) => {
    if (typeof html !== "string" || !/\s(src|srcset|poster|href|data)\s*=/i.test(html)) return html;
    const t = document.createElement("template");
    own.set!.call(t, html);
    let changed = false;
    for (const el of t.content.querySelectorAll(LOADS)) for (const name of ATTRIBUTES) {
      const value = el.getAttribute(name), to = value && loads(el, name) ? moved(el, name, value) : undefined;
      if (typeof to === "string") { setAttribute.call(el, name, to); changed = true; }
    }
    return changed ? t.innerHTML : html;
  };
  const own = Object.getOwnPropertyDescriptor(Element.prototype, "innerHTML")!, { insertAdjacentHTML } = Element.prototype;
  Object.defineProperty(Element.prototype, "innerHTML", { ...own, set(v) { own.set!.call(this, ready(v)); } });
  Element.prototype.insertAdjacentHTML = function (where, html) { insertAdjacentHTML.call(this, where, ready(html)); };
  return (n: Node) => {
    // What is left are addresses that only the server can answer.
    if (n instanceof Element) for (const el of [n, ...n.querySelectorAll(LOADS)]) if (el.matches(LOADS)) for (const name of ATTRIBUTES) {
      const value = el.getAttribute(name), to = value && loads(el, name) ? moved(el, name, value) : undefined;
      if (to) void Promise.resolve(to).then((v) => { if (v !== value) setAttribute.call(el, name, v); });
    }
  };
}

// ── Pages ────────────────────────────────────────────────────────────────

/** A page of the app, with addresses that work here for everything that it loads. */
async function prepare(html: string, url: string): Promise<string> {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const from = new URL(doc.querySelector("base[href]")?.getAttribute("href") ?? "", url).href;
  await Promise.all([...doc.querySelectorAll(LOADS)].flatMap((el) => ATTRIBUTES.map(async (name) => {
    const value = el.getAttribute(name);
    if (!value || !loads(el, name)) return;
    const to = await moved(el, name, value, from);
    if (to === undefined) return;
    el.setAttribute(name, to);
    el.removeAttribute("integrity");
    // A stylesheet from the web host has relative addresses that work. Others need a look.
    if (!el.matches("link[rel~=stylesheet]") || to.startsWith("blob:")) return;
    const text = await native.fetch(to).then((r) => r.text(), () => ""), mine = parse(value, from)!.href;
    if (/(url\(\s*["']?|@import\s+["'])\//.test(text)) el.setAttribute(name, URL.createObjectURL(new Blob([await css(text, mine)], { type: "text/css" })));
  })));
  for (const style of doc.querySelectorAll("style")) style.textContent = await css(style.textContent!, from);
  for (const el of doc.querySelectorAll("[style*='url(']")) el.setAttribute("style", await css(el.getAttribute("style")!, from));
  // Modules import each other by address. This also gives all of them the version, so that none comes from an older one.
  const imports: Record<string, string> = {};
  for (const [file, { type }] of Object.entries(door.assets)) if (/javascript/.test(type))
    for (const at of [file, door.base + file.slice(1), `${door.base}_fullstatic/public${file}`]) imports[at] = stored(file);
  const map: any = { imports };
  for (const own of doc.querySelectorAll("script[type=importmap]")) {
    try {
      const { imports: more = {}, ...rest } = JSON.parse(own.textContent!);
      for (const [name, to] of Object.entries<string>(more)) imports[name] = await source(to, from) ?? parse(to, from)?.href ?? to;
      Object.assign(map, rest);
    } catch { /* the browser would say so */ }
    own.remove();
  }
  const add = (props: object) => Object.assign(doc.createElement("script"), props);
  // First of all, before a policy of the page could forbid it
  doc.head.prepend(
    add({ type: "importmap", textContent: JSON.stringify(map).replaceAll("<", "\\u003c") }),
    add({ src: `${door.base}_fullstatic/bridge.js` })
  );
  return (doc.doctype ? "<!doctype html>" : "") + doc.documentElement.outerHTML;
}

/** What an answer is to a browser that goes there: a page, text, which it shows as a page, or something else at an address of its own */
async function shape(r: Response): Promise<{ html: string } | { at: string }> {
  const type = r.headers.get("content-type") ?? "";
  if (/^(text\/html|application\/xhtml)/.test(type)) return { html: await r.text() };
  if (type && !/^(text\/|application\/(json|javascript))/.test(type)) return { at: URL.createObjectURL(await r.blob()) };
  const text = (await r.text()).replace(/[&<]/g, (c) => `&#${c.charCodeAt(0)};`);
  return { html: `<!doctype html><meta name="color-scheme" content="light dark"><pre style="white-space: pre-wrap; overflow-wrap: anywhere">${text}</pre>` };
}

let turn = 0;
/** Goes to a page of the app: this page asks for it, and the next one shows it, as browsers do. */
async function visit(to: URL, { formData, sourceElement, navigationType }: { formData?: FormData; sourceElement?: any; navigationType?: string }) {
  // The app thinks that it is at "/", but its pages have to stay inside the site.
  if (!to.pathname.startsWith(door.base)) to.pathname = door.base + to.pathname.slice(1);
  const mine = ++turn, client = crypto.randomUUID(), form = sourceElement?.form ?? sourceElement;
  const files = formData && ([...formData.values()].some((v) => typeof v !== "string") || form?.enctype === "multipart/form-data");
  const r = await ask(
    new Request(to, formData ? { method: "POST", body: files ? formData : new URLSearchParams(formData as any) } : {}),
    { navigate: true, next: client }
  ).catch((e) => new Response(String(e?.message ?? e), { status: 502, headers: { "content-type": "text/plain" } }));
  if (mine !== turn) return;
  if ((r as any).away) { location.href = (r as any).away; return; }
  if (r.status === 204 || r.status === 205) return;
  const says = r.headers.get("content-disposition") ?? "";
  if (/^\s*attachment/i.test(says)) {
    const name = /filename\*=UTF-8''([^;]+)/i.exec(says), a = document.createElement("a"), url = URL.createObjectURL(await r.blob());
    Object.assign(a, { href: url, download: name ? decodeURIComponent(name[1]!) : /filename="?([^";]+)/i.exec(says)?.[1] ?? "" });
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 6e4);
    return;
  }
  const what = await shape(r), next = "at" in what ? what.at : `${frame(r.url)}&visit=${client}`;
  if ("html" in what) door.visits.set(client, { ...what, url: r.url, client });
  if (navigationType === "replace" || navigationType === "reload") location.replace(next); else location.assign(next);
}

/** In frame.html: become the page that this frame is for. */
async function show(leave: () => void) {
  const { searchParams } = new URL(location.href), key = searchParams.get("visit") ?? "", to = searchParams.get("to")!;
  let page = door.visits.get(key);
  door.visits.delete(key);
  if (page) me.client = page.client;
  else {
    const r = await ask(new Request(to), { navigate: true, next: me.client });
    const what = (r as any).away ? { at: (r as any).away as string } : await shape(r);
    if ("at" in what) { location.replace(what.at); door.shown(); return; }
    page = { ...what, url: r.url, client: me.client };
  }
  const html = await prepare(page.html, page.url);
  history.replaceState(history.state, "", page.url);
  document.open();
  // This removed all listeners, so they come now.
  addEventListener("pagehide", (e) => { if (!(e as PageTransitionEvent).persisted) leave(); });
  document.addEventListener("DOMContentLoaded", () => {
    door.shown();
    if (location.hash) document.getElementById(decodeURIComponent(location.hash.slice(1)))?.scrollIntoView();
  });
  const check = patchLoading();
  new MutationObserver((l) => { for (const m of l) m.addedNodes.forEach(check); }).observe(document, { childList: true, subtree: true });
  (window as any).navigation?.addEventListener("navigate", (e: any) => {
    const u = new URL(e.destination.url);
    if (!e.cancelable || e.hashChange || e.downloadRequest !== null || e.navigationType === "traverse" || e.destination.sameDocument || !ours(u)) return;
    e.preventDefault(); e.stopImmediatePropagation();
    void visit(u, e);
  });
  document.write(html);
  document.close();
}

// ── The shell ────────────────────────────────────────────────────────────

window.fullstaticDirect = { open({ base, version, assets, shown }) {
  const members = new Map<string, Calls>(), far = new Map<string, Port>();
  let near: Worker | undefined, id = "";
  // Another tab may run the app. Then every message goes there and back.
  const others = new BroadcastChannel(`fullstatic ${base} direct`);
  const connect = (name: string, c: Calls) => {
    if (near) {
      const { port1, port2 } = new MessageChannel();
      near.postMessage({ t: "port", port: port1 }, [port1]);
      c.connect(port2 as Port, id);
    } else if (id) {
      const port: Port = { onmessage: null, postMessage: (m: ToServer) => others.postMessage({ from: name, m }) };
      far.set(name, port);
      c.connect(port, id);
    }
  };
  others.onmessage = ({ data }: MessageEvent<{ lead?: string; to?: string; m?: FromServer }>) => {
    if (near) return;
    if (data.lead && data.lead !== id) { id = data.lead; for (const [name, c] of members) connect(name, c); }
    else if (data.to) far.get(data.to)?.onmessage?.({ data: data.m } as MessageEvent);
  };
  others.postMessage({ hello: true });
  door = window.fullstaticDoor = {
    base, version, assets, shown, frame, visits: new Map(),
    join(c) {
      const name = crypto.randomUUID();
      members.set(name, c);
      connect(name, c);
      return () => { members.delete(name); far.delete(name); void c.tell({ t: "bye" }); };
    },
  };
  calls = new Calls();
  door.join(calls);
  patchRequests();
  return { lead(worker, name) { near = worker; id = name; for (const [n, c] of members) connect(n, c); } };
} };

/** The door of the shell that this page is in */
const home = new URL("../", (document.currentScript as HTMLScriptElement).src).pathname;
for (let w: Window = window; w !== w.parent && !door!;) {
  w = w.parent;
  try { if (w.fullstaticDoor?.base === home) door = w.fullstaticDoor; } catch { break; }
}
if (door!) {
  calls = new Calls();
  const leave = door.join(calls);
  patchRequests();
  show(leave).catch((e) => { leave(); document.body?.append(String(e?.message ?? e)); door.shown(); });
}
