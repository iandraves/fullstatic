/** fullstatic/client: small helpers for the pages of an app. They work the same when the app runs on Node. */

/** True when the app runs in the visitor's browser, false when `fullstatic start` serves it from Node. */
export const inBrowser: boolean = typeof document !== "undefined"
  && !!document.querySelector('script[src$="/_fullstatic/bridge.js"]');

/** Listen to topics that the server publishes, on an endpoint that returns subscribe(...). Returns the function that stops it. */
export function listen<T = any>(url: string, on: Record<string, (data: T) => void>): () => void {
  const es = new EventSource(url);
  for (const [topic, fn] of Object.entries(on)) es.addEventListener(topic, (e) => fn(JSON.parse((e as MessageEvent).data)));
  return () => es.close();
}

/**
 * The URL that opens a page as another browser profile, with cookies of its own: for showing several signed-in
 * users side by side.
 */
export function profileURL(path: string, profile: string): string {
  const u = new URL(path, location.href);
  u.searchParams.set("__profile", profile);
  return u.pathname + u.search + u.hash;
}

/** The window that runs this app: the nearest one above this page. */
function shell(): Window {
  for (let w: Window = window; w !== w.parent;) {
    w = w.parent;
    try { if (w.document.querySelector("script#fullstatic")) return w; } catch { break; }
  }
  return window;
}

/** Open or close the app inspector: requests, SQL, terminal, files. */
export function toggleInspector(tab?: "requests" | "database" | "terminal" | "files"): void {
  shell().postMessage({ fullstatic: "inspect", tab }, location.origin);
}

/**
 * Stop the app as a crash would, and start it again from what is on disk. Resolves when it answers, with the
 * milliseconds that took.
 */
export async function restartServer(): Promise<number> {
  const t = performance.now();
  shell().postMessage({ fullstatic: "restart" }, location.origin);
  await new Promise((r) => setTimeout(r, 5));
  await fetch("/__fullstatic/status");
  return performance.now() - t;
}
