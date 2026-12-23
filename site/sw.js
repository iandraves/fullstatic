// Keeps this page for visits without a network. The demos have service workers of their own, made by fullstatic.
const CACHE = "page";
// build.mjs lists the files here.
const FILES = [];

addEventListener("install", (e) => {
  skipWaiting();
  const requests = FILES.map((f) => new Request(f, { cache: "reload" }));
  e.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(requests)));
});

/** The network first, so that a new version of the page shows at once. */
async function answer(e) {
  const cache = await caches.open(CACHE);
  try {
    const response = await fetch(e.request);
    if (response.ok) e.waitUntil(cache.put(e.request.url, response.clone()));
    return response;
  } catch (error) {
    const kept = await cache.match(e.request.url, { ignoreSearch: true });
    if (kept) return kept;
    throw error;
  }
}

addEventListener("fetch", (e) => {
  const home = new URL("./", location.href), { method, url } = e.request;
  if (method !== "GET" || !url.startsWith(home.href)) return;
  // The demos and the package are not part of the page.
  if (!/^(demo\/|opencode\/|countersign\/|cli$)/.test(url.slice(home.href.length))) e.respondWith(answer(e));
});
