/// <reference lib="webworker" />
/**
 * Compiles and links a module without running it. The service worker puts an import that throws in front of the
 * entry: what comes back is either that, or what is wrong with the code. Runs in a worker of its own, started by
 * the page, because a worker that is older than the service worker cannot load files from it.
 */
onmessage = async ({ data: url }: MessageEvent<string>) => {
  try { await import(/* @vite-ignore */ url); }
  catch (e) { postMessage(e === "checked" ? "" : (e as Error)?.message ?? String(e)); }
};
