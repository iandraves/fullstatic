import { again } from "./again.ts";
import { FRAME_PARAM, siteIndex, sitesCache } from "./protocol.ts";
import type { Manifest } from "../core/types.ts";
import type {} from "./direct.ts";

/**
 * The shell: the only thing a visitor's browser loads by itself. One tab at a
 * time runs the app; the others use it through the service worker, and the next
 * one takes over when that tab closes.
 */
const base = new URL("../", import.meta.url).pathname;
const manifest: Manifest & { dev?: boolean } = JSON.parse(document.getElementById("fullstatic")!.textContent!);
// A deployed app runs on the files of the site that deployed it.
const host = manifest.host ?? base, build = manifest.runtime ?? manifest.version;
/** From shell.html: the screen that people see until the app's first page is there, or when something is wrong. */
declare const say: (title: string, detail: number | string, action?: () => void) => void;
const fail = (title: string, detail = "") => {
  // The first problem is the cause; what follows from it would only hide it.
  if (document.documentElement.classList.contains("failed")) return;
  // Point at the app's own lines, and leave out the engine's.
  detail = detail.split("\n").filter(
    (l) => !/^\s*at .*_fullstatic\/\w+\.js|^\w*@.*_fullstatic\/\w+\.js/.test(l)
  ).join("\n").replace(/https?:\/\/\S*?\/_fullstatic\/app\/(?:\w+\/)?/g, "");
  report("failed", { title, detail });
  say(title, detail, () => reload());
};

// Linux is a large download and a few hundred megabytes of memory. A device or a connection that is short of
// either gets it when the app first uses it, instead of ahead of time.
const { connection: net, deviceMemory = 8 } = navigator as any;
const lazy = !!manifest.linuxOnDemand
  || deviceMemory <= 4
  || !!net?.saveData
  || /2g|3g/.test(net?.effectiveType ?? "")
  || (net?.downlink ?? 10) < 2;

let worker: Worker | undefined, serverId = "", used = false, leaving = false;
/** The browser's service worker, or what takes its place where the browser refuses one. */
let reg: ServiceWorkerRegistration | undefined, pages: ReturnType<NonNullable<Window["fullstaticDirect"]>["open"]> | undefined;

// Load the shell again, also when it is in a frame, where the same address would give the app's page.
const reload = () => { const u = new URL(location.href); u.searchParams.set(FRAME_PARAM, "shell"); location.replace(u); };
if (new URL(location.href).searchParams.has(FRAME_PARAM)) {
  const u = new URL(location.href);
  u.searchParams.delete(FRAME_PARAM);
  history.replaceState(history.state, "", u);
}
/** Tell a page that shows this app in a frame how it is doing. */
const framed = (() => { try {
  return parent !== window && parent.location.origin === location.origin;
} catch { return false; } })();
const report = (state: string, detail: object = {}) => {
  if (framed) parent.postMessage({ fullstatic: "state", base, version: manifest.version, state, ...detail }, location.origin);
};
/** The tab that runs the app may be another one: it passes on how the app is doing, and hears when to restart it. */
const tabs = new BroadcastChannel(`fullstatic ${base}`);
const announce = (state: string, detail: object = {}) => { report(state, detail); tabs.postMessage({ state, detail }); };

function sendPort(to: ServiceWorker | null | undefined) {
  if (!worker || !to) return;
  const ch = new MessageChannel();
  worker.postMessage({ t: "port", port: ch.port1 }, [ch.port1]);
  to.postMessage({ fullstatic: "port", id: serverId, base }, [ch.port2]);
}

/** Tabs without a service worker reach the app's server through the tab that runs it. */
const guests = new Map<string, MessagePort>(), relay = new BroadcastChannel(`fullstatic ${base} direct`);
relay.onmessage = ({ data: { hello, from, m } }) => {
  if (!worker) return;
  if (hello) return relay.postMessage({ lead: serverId });
  if (!from) return;
  let port = guests.get(from);
  if (!port) {
    const ch = new MessageChannel();
    worker.postMessage({ t: "port", port: ch.port1 }, [ch.port1]);
    guests.set(from, port = ch.port2);
    port.onmessage = (e) => relay.postMessage({ to: from, m: e.data });
  }
  port.postMessage(m);
  if (m.t === "bye") guests.delete(from);
};

/**
 * Run the app in one tab. The lock is released when that tab goes away, however it goes. Tells whether this one
 * runs it, and when it has started.
 */
async function lead(): Promise<[boolean, Promise<void>]> {
  let mine!: () => void;
  const leading = new Promise<void>((r) => { mine = r; });
  void navigator.locks.request(`fullstatic ${base}${manifest.name}`, async () => { mine(); await new Promise(() => {}); });
  const first = await Promise.race([leading.then(() => true), new Promise<false>((r) => setTimeout(r, 30, false))]);
  const boot = leading.then(() => start());
  if (first) boot.catch(() => {});
  return [first, boot];
}

/** This browser refuses service workers. So the app's pages ask its server themselves. */
async function direct() {
  const load = (name: string) => new Promise<void>((ok, bad) => document.head.append(Object.assign(
    document.createElement("script"),
    { src: `${base}_fullstatic/${name}?v=${build}`, onload: () => ok(), onerror: () => bad(new Error(`${name} did not load.`)) }
  )));
  // Browsers keep a page for a while. A service worker would look for a new version of the app, so do that here.
  const { version, assets } = await again(() => fetch(`${base}_fullstatic/assets.json`, { cache: "no-cache" }).then((r) => r.json()));
  const key = `fullstatic ${base} version`;
  if (version !== manifest.version && sessionStorage.getItem(key) !== version) { sessionStorage.setItem(key, version); return reload(); }
  const [[first, boot]] = await Promise.all([lead(), again(() => load("direct.js"))]);
  pages = window.fullstaticDirect!.open({ base, version: manifest.version, assets, shown });
  if (worker) pages.lead(worker, serverId);
  show(window.fullstaticDoor!.frame(location.href));
  if (first) await boot;
}

async function main() {
  // A page of the app went to an address that the web host answers, with this shell: back to the app.
  for (let w: Window = window; w !== w.parent;) {
    w = w.parent;
    try { if (w.fullstaticDoor?.base === base) return location.replace(w.fullstaticDoor.frame(location.href)); } catch { break; }
  }
  if (!isSecureContext || !navigator.locks) return fail(
    "This address is not secure.",
    "Browsers keep what the app needs, such as storage, for secure addresses. Open it over https:// or on localhost."
  );
  if (!("serviceWorker" in navigator)) return direct();
  const sw = navigator.serviceWorker;
  sw.addEventListener("message", ({ data: m, source }) => {
    if (m?.base !== base) return;
    if (m.fullstatic === "port?") sendPort(source as ServiceWorker);
    // Another version of this deployed app is live, or it was taken down.
    else if (m.fullstatic === "version" && m.version !== manifest.version) { worker?.terminate(); reload(); }
  });
  sw.startMessages();

  // The page may have another service worker: one that a site above this one has set up.
  const ours = () => sw.controller?.scriptURL === new URL(`${host}fullstatic-sw.js`, location.href).href;
  let had = ours(), claim!: () => void;
  const claimed = new Promise<void>((r) => { claim = r; });
  let old = false;
  sw.addEventListener("controllerchange", () => {
    sendPort(sw.controller);
    if (!ours()) return;
    if (had) { old = true; sessionStorage.removeItem(`fullstatic ${base}`); renew(); } else { had = true; claim(); }
  });
  // In a page of the same site, that page decides.
  const inner = framed && parent.location.pathname.startsWith(host);
  /** A new version of the app starts at once if nobody has touched this one, else on the next visit. */
  const renew = () => {
    const free = !used || manifest.dev;
    // Another tab has changed to it: follow as soon as nobody is looking.
    if (old) { if (free || leaving || document.hidden) reload(); }
    else if (free && !leaving && !inner && reg?.waiting && reg.active) void change(reg.active, reg.waiting);
  };
  document.addEventListener("visibilitychange", renew);

  const file = `${host}fullstatic-sw.js`, register = () => sw.register(file, { scope: host, updateViaCache: "none" });
  let refused = false;
  try {
    reg = await again(() => register().catch(async (e) => {
      // A TypeError may mean that the file did not arrive. If it arrives here, and still not there, the browser refuses.
      const here = e.name !== "TypeError" || await fetch(file, { cache: "no-cache" }).then((r) => r.ok && /javascript/.test(r.headers.get("content-type") ?? ""), () => false);
      return here ? register().catch((e) => { refused = true; throw e; }) : Promise.reject(e);
    }), () => refused);
  } catch (e: any) {
    if (!refused) return fail("A part of the app did not load.", `Check the connection, and try again.\n\n${e.message.replace(/^.*\): /s, "")}`);
  }
  if (!reg) return direct();
  const [first, boot] = await lead();

  // A forced reload leaves the page uncontrolled although the worker is there: ask it to take the page.
  if (!had) { reg.active?.postMessage({ fullstatic: "claim" }); await claimed; }
  // Browsers look for a new version a few seconds after a visit. Look now, before the old one is in use.
  else void reg.update().catch(() => { /* no network */ });
  const arriving = () => reg!.installing?.addEventListener("statechange", renew);
  reg.addEventListener("updatefound", arriving); arriving(); renew();
  // A forced reload goes past the service worker, so a deployed app's address gives this site: load it again.
  if (!manifest.host) {
    const apps = await (await caches.match(siteIndex(base), { cacheName: sitesCache(base) }))?.json();
    if (apps && Object.hasOwn(apps, location.pathname.slice(base.length).split("/")[0]!)) return reload();
  }
  if (worker) sendPort(sw.controller);
  const url = new URL(location.href);
  url.searchParams.set(FRAME_PARAM, "1");
  show(url.href);
  if (first) await boot;
}

/**
 * Let the new service worker take over from the old one. Browsers lose track of the change when requests
 * come in at that moment, so this tab goes quiet first. If it did not work, a reload with nothing left to
 * hold the old one back does it; after three of those, the old version just goes on.
 */
async function change(from: ServiceWorker, to: ServiceWorker) {
  const key = `fullstatic ${base}`, tries = Number(sessionStorage.getItem(key));
  if (tries >= 3) { sessionStorage.removeItem(key); return; }
  sessionStorage.setItem(key, `${tries + 1}`);
  leaving = true;
  /** Send a message with a port, and wait for the answer, but not for long. */
  const ask = (send: (port: MessagePort) => void) => new Promise((r) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = r; setTimeout(r, 500); send(port2);
  });
  document.querySelector("iframe")?.remove();
  if (worker) { await ask((port) => worker!.postMessage({ t: "flush", port }, [port])); worker.terminate(); worker = undefined; }
  await ask((port) => from.postMessage({ fullstatic: "retire" }, [port]));
  to.postMessage({ fullstatic: "start" });
  setTimeout(reload, 400);
}

function start(tries = 0): Promise<void> {
  return new Promise((resolve, reject) => {
    if (leaving) return;
    serverId = crypto.randomUUID();
    const mine = worker = new Worker(`${base}_fullstatic/worker.js?v=${build}${tries ? `&again=${tries}` : ""}`, { type: "module", name: "app" });
    worker.onerror = (e) => {
      // Without a message, it did not load.
      if (!e.message && tries < 3) {
        mine.terminate();
        setTimeout(() => { if (worker === mine) start(tries + 1).then(resolve, reject); }, 300 * 4 ** tries);
        return;
      }
      const message = e.message || "worker.js did not load. If a new version was just published, try again in a minute.";
      fail("The app did not start.", message); reject(new Error(message));
    };
    worker.onmessage = async ({ data: m }) => {
      if (m.t === "ready") {
        Object.assign(globalThis, { __fullstaticReady: performance.now() });
        say("", 0.8);
        resolve(); announce("ready", { bootMs: m.bootMs, persistent: m.persistent });
        navigator.storage?.persist?.().catch(() => {});
        precache(!lazy);
      } else if (m.t === "failed") {
        fail("The app did not start.", m.stack?.includes(m.message) ? m.stack : m.message);
        reject(new Error(m.message));
      }
      else if (m.t === "linux" && lazy) precache(true);
      else if (m.t === "reload") reload();
      else if (m.t === "check") {
        const w = new Worker(`${base}_fullstatic/check.js?v=${build}`, { type: "module" });
        const done = (message: string) => { w.terminate(); worker?.postMessage({ t: "checked", url: m.url, message }); };
        w.onmessage = (e) => done(e.data); w.onerror = () => done("The code could not be checked."); w.postMessage(m.url);
      }
    };
    worker.postMessage({ t: "start", base, manifest, devtools: true, lazy, direct: !reg });
    sendPort(navigator.serviceWorker?.controller);
    pages?.lead(worker, serverId);
    guests.clear();
    relay.postMessage({ lead: serverId });
  });
}
/** Keep the app for visits without a network. Only a service worker can. */
const precache = (linux: boolean) => {
  if (reg) (navigator.serviceWorker.controller ?? reg.active)?.postMessage({ fullstatic: "precache", linux });
};

// Pages that are hidden may be closed at any time, without another word.
const flush = () => worker?.postMessage({ t: "flush" });
document.addEventListener("visibilitychange", () => { if (document.hidden) flush(); });
addEventListener("pagehide", flush);

const frame = document.createElement("iframe");
/** The app's first page is there. */
function shown() {
  if (document.documentElement.classList.contains("ready")) return;
  document.documentElement.classList.add("ready");
  frame.contentWindow?.focus();
  if (!worker) report("ready", { bootMs: 0 });
}
function show(url: string) {
  if (leaving) return;
  frame.src = url; frame.title = manifest.name; frame.allow = "clipboard-read; clipboard-write; fullscreen";
  if (!pages) frame.addEventListener("load", shown, { once: true });
  document.body.append(frame);

  let inspector: Promise<{ toggle(tab?: string): void; show(o: object): void; fell(): void }> | undefined;
  const inspect = (m: { tab?: string; open?: number }) => {
    (
      inspector ??= import(`${base}_fullstatic/inspector.js?v=${build}`).then((i) => i.create(base, manifest, frame, report))
    ).then((i) => (m.open === undefined ? i.toggle(m.tab) : i.show(m)));
  };
  const restart = () => {
    worker!.terminate();
    document.documentElement.classList.remove("failed");
    announce("stopped");
    void inspector?.then((i) => i.fell());
    start().catch(() => {});
  };
  tabs.onmessage = ({ data: m }) => {
    if (m === "restart") { if (worker) restart(); }
    else if (!worker) { report(m.state, m.detail); if (m.state === "stopped") void inspector?.then((i) => i.fell()); }
  };
  addEventListener("message", (e) => {
    if (e.origin !== location.origin) return;
    const m = e.data;
    if (m?.fullstatic === "used") used = true;
    else if (m?.fullstatic === "inspect") inspect(m);
    else if (m?.fullstatic === "restart") { if (worker) restart(); else tabs.postMessage("restart"); }
    else if (m?.fullstatic === "at" && e.source === frame.contentWindow) {
      if (m.title) document.title = m.title;
      if (m.href !== location.href) history.replaceState(null, "", m.href);
    }
  });
  addEventListener("keydown", (e: any) => { if (e.key === "`" && e.ctrlKey) { e.preventDefault(); inspect({}); } });
  if (manifest.inspector) {
    const b = Object.assign(
      document.createElement("button"),
      { id: "inspect", title: "Inspect the app (Ctrl+`)", ariaLabel: "Inspect the app" }
    );
    b.innerHTML = '<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round"><path d="M8 1.5l6.5 3.2L8 8 1.5 4.7zM1.5 8L8 11.2l6.5-3.2M1.5 11.2L8 14.5l6.5-3.3"/></svg>';
    b.onclick = () => inspect({}); document.body.append(b);
  }
}

if (manifest.dev) {
  const es = new EventSource(`${base}__dev`);
  es.addEventListener("rebuild", async (e) => {
    // Back to the version this page already has (an error was undone): there is no new worker to wait for.
    if (JSON.parse((e as MessageEvent).data) === manifest.version || !reg) { reload(); return; }
    await (await navigator.serviceWorker.getRegistration(host))?.update();
  });
  es.addEventListener("error-build", (e) => fail("Build failed", JSON.parse((e as MessageEvent).data)));
}
setTimeout(() => { if (!/ready|failed/.test(document.documentElement.className)) say(`Starting ${manifest.name}`, 0.4); }, 700);
main().catch((e) => fail("The app did not start.", e?.stack ?? String(e)));
