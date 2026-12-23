// Keeps this page for visits without a network. The demos have service workers of their own, made by fullstatic.
const CACHE = "page";
// build.mjs lists the files of the page here, and what is not part of it: the demos and the package.
const FILES = [];
const OTHERS = [];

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
  if (!OTHERS.includes(url.slice(home.href.length).split(/[/?#]/)[0])) e.respondWith(answer(e));
});
