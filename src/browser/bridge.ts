/** Runs first in every page of the app, inside the shell's frame. */
import { FRAME_PARAM, PROFILE_PARAM } from "./protocol.ts";

const base = new URL("../", (document.currentScript as HTMLScriptElement).src).pathname;
const here = new URL(location.href);
if (here.searchParams.has(FRAME_PARAM)) {
  // The marker only makes the frame's URL differ from the shell's: browsers refuse a page that frames itself.
  history.replaceState(history.state, "", here.href.replace(/([?&])__fullstatic=1(&|$)/, (_, a, b) => (b ? a : "")));
}

const profile = here.searchParams.get(PROFILE_PARAM);
if (base !== "/" || profile) {
  // Apps are written for "/". On a site such as you.github.io/app/, keep their root-relative URLs inside it.
  // In a frame that shows another profile, keep the profile as well.
  const fix = (u: string | URL): string | undefined => {
    const t = new URL(u, location.href);
    if (t.origin !== location.origin || t.protocol !== location.protocol) return; // a blob: URL has the same origin
    let changed = false;
    if (!t.pathname.startsWith(base) && t.pathname !== base.slice(0, -1)) {
      t.pathname = base + t.pathname.slice(1);
      changed = true;
    }
    if (profile && !t.searchParams.has(PROFILE_PARAM)) { t.searchParams.set(PROFILE_PARAM, profile); changed = true; }
    return changed ? t.pathname + t.search + t.hash : undefined;
  };
  addEventListener("click", (e) => {
    const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
    const to = a && fix(a.href);
    if (to) a.href = to;
  }, true);
  addEventListener("submit", (e) => { const f = e.target as HTMLFormElement, to = fix(f.action); if (to) f.action = to; }, true);
  for (const k of ["pushState", "replaceState"] as const) {
    const native = history[k];
    history[k] = function (s: any, t: string, u?: string | URL | null) {
      return native.call(this, s, t, u == null ? u : fix(u) ?? u);
    };
  }
  // The browser asks the service worker about a worker's script only if the address is inside the site.
  globalThis.Worker = new Proxy(Worker, { construct: (Native, [u, ...more]) => new Native(fix(u) ?? u, ...more) });
  // Frames too, whether the page's HTML has them or a script makes them.
  const src = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, "src")!;
  Object.defineProperty(HTMLIFrameElement.prototype, "src", { ...src, set(v) { src.set!.call(this, fix(v) ?? v); } });
  const frames = (n: Node) => { if (n instanceof Element) for (const f of [n, ...n.getElementsByTagName("iframe")]) {
    const v = f instanceof HTMLIFrameElement && f.getAttribute("src"), to = v && fix(v);
    if (to) (f as HTMLIFrameElement).src = to;
  } };
  new MutationObserver((l) => {
    for (const m of l) m.addedNodes.forEach(frames);
  }).observe(document, { childList: true, subtree: true });
  (globalThis as any).navigation?.addEventListener("navigate", (e: any) => {
    const to = e.cancelable && !e.formData && !e.hashChange && e.navigationType !== "traverse" && fix(e.destination.url);
    if (to) { e.preventDefault(); location.href = to; }
  });
}

/** Browsers get what a download link points to without asking the service worker. The app's server is behind it, so get it here. */
const click = HTMLAnchorElement.prototype.click;
const ours = (a: HTMLAnchorElement | null) => !!a?.hasAttribute("download") && a.origin === location.origin && a.protocol === location.protocol;
async function save(a: HTMLAnchorElement) {
  const { href, download } = a, r = await fetch(href);
  if (!r.ok) throw new Error(`Download failed: ${r.status} ${href}`);
  const says = r.headers.get("content-disposition") ?? "", name = /filename\*=UTF-8''([^;]+)/i.exec(says);
  const to = document.createElement("a"), url = to.href = URL.createObjectURL(await r.blob());
  to.download = name ? decodeURIComponent(name[1]!) : /filename="?([^";]+)/i.exec(says)?.[1] || download || href.replace(/[?#].*/, "").split("/").pop()!;
  click.call(to);
  setTimeout(() => URL.revokeObjectURL(url), 6e4);
}
addEventListener("click", (e) => {
  const a = (e.target as Element | null)?.closest?.("a[download]") as HTMLAnchorElement | null;
  if (e.defaultPrevented || !ours(a)) return;
  e.preventDefault();
  void save(a!);
});
// A link that a script made, and that is not in the page
HTMLAnchorElement.prototype.click = function () {
  if (!this.isConnected && ours(this)) void save(this);
  else click.call(this);
};

const inShell = () => { try { return !!parent.document.querySelector("script#fullstatic"); } catch { return false; } };
if (parent !== window && inShell()) {
  const tell = () => { try {
    parent.postMessage({ fullstatic: "at", href: location.href, title: document.title }, location.origin);
  } catch { /* embedded elsewhere */ } };
  addEventListener("DOMContentLoaded", () => {
    tell();
    new MutationObserver(tell).observe(document.head, { subtree: true, childList: true, characterData: true });
  });
  (globalThis as any).navigation?.addEventListener("navigatesuccess", tell);
  addEventListener("popstate", tell); addEventListener("hashchange", tell);
  // From the first touch on, a new version of the app has to wait.
  for (const type of ["pointerdown", "keydown", "wheel", "touchstart"]) addEventListener(
    type,
    () => parent.postMessage({ fullstatic: "used" }, location.origin),
    { once: true, capture: true, passive: true }
  );
  addEventListener("keydown", (e: any) => { if (e.key === "`" && e.ctrlKey) {
    e.preventDefault();
    parent.postMessage({ fullstatic: "inspect" }, location.origin);
  } });
}

/**
 * A stream that goes through a service worker ends for good when the browser stops that worker:
 * EventSource takes it for a fatal error. Against a real server it would reconnect, so make it.
 */
const Native = globalThis.EventSource;
class AppEventSource extends EventTarget {
  static readonly CONNECTING = 0; static readonly OPEN = 1; static readonly CLOSED = 2;
  readonly CONNECTING = 0; readonly OPEN = 1; readonly CLOSED = 2;
  readonly url: string; readonly withCredentials: boolean;
  onopen: ((e: Event) => void) | null = null;
  onmessage: ((e: MessageEvent) => void) | null = null;
  onerror: ((e: Event) => void) | null = null;
  #es!: EventSource; #opened = false; #closed = false; #wait = 100; #types = new Set<string>(["message"]);
  constructor(url: string | URL, init?: EventSourceInit) {
    super();
    this.url = new URL(url, location.href).href;
    this.withCredentials = !!init?.withCredentials;
    this.#open(init);
  }
  get readyState() { return this.#closed ? 2 : this.#es.readyState === 2 && this.#opened ? 0 : this.#es.readyState; }
  #open(init?: EventSourceInit) {
    const es = this.#es = new Native(this.url, init);
    es.onopen = () => { this.#opened = true; this.#wait = 100; this.#emit(new Event("open")); };
    es.onerror = () => {
      if (es.readyState === 2 && this.#opened && !this.#closed) setTimeout(() => {
        if (!this.#closed) this.#open(init);
      }, this.#wait);
      this.#wait = Math.min(3000, this.#wait * 2);
      this.#emit(new Event("error"));
    };
    for (const t of this.#types) this.#forward(t);
  }
  #forward(type: string) {
    this.#es.addEventListener(
      type,
      (e: any) => this.#emit(new MessageEvent(type, { data: e.data, lastEventId: e.lastEventId, origin: e.origin }))
    );
  }
  #emit(e: Event) { (this as any)[`on${e.type}`]?.call?.(this, e); this.dispatchEvent(e); }
  override addEventListener(type: string, fn: any, opts?: any) {
    if (type !== "open" && type !== "error" && !this.#types.has(type)) { this.#types.add(type); this.#forward(type); }
    super.addEventListener(type, fn, opts);
  }
  close() { this.#closed = true; this.#es.close(); }
}
globalThis.EventSource = AppEventSource as any;
