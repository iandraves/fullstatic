// The page's own copy of fullstatic: the app of examples/build-server, built into demo/ and run in a frame that lies on the top layer.
export const APP = new URL("demo/", import.meta.url);

export let shell;
/** The app's page inside the shell. Its requests go to the app's server, as they would on the app's own site. */
const page = () => shell?.contentWindow?.frames[0];
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** Asks the app's server. */
export const request = (path, init) => page().fetch(
  path.startsWith(APP.pathname) ? path : new URL(path.replace(/^\//, ""), APP),
  init,
);

/** One of the endpoints that the inspector uses as well: status, sql, linux/start … */
export async function tool(path, body) {
  const answer = await request(`__fullstatic/${path}`, body && { method: "POST", body: JSON.stringify(body) });
  const result = await answer.json();
  if (result.error) throw new Error(result.error);
  return result;
}

/** What the build server has tested: all commits, newest first, and the light of each test in the last one. */
export const tested = { runs: [], result: "", at: 0 };
let events;
/** Keeps it up to date. Calls heard("start" or "run", its data) for each thing that the server tells. */
async function follow(heard) {
  events?.close();
  events = new (page().EventSource)(new URL("api/events", APP));
  events.addEventListener("start", () => heard("start"));
  events.addEventListener("run", ({ data }) => {
    const run = JSON.parse(data);
    tested.runs = [run, ...tested.runs.filter((r) => r.id !== run.id)];
    tested.result = run.result;
    tested.at = performance.now();
    heard("run", run);
  });
  const runs = await (await request("api/runs")).json();
  if (!runs.length) return;
  const { result } = await (await request(`api/runs/${runs[0].id}`)).json();
  Object.assign(tested, { runs, result, at: performance.now() });
  heard();
}

/** Resolves when the app says that it is "ready" or "stopped". */
function next(state) {
  return new Promise((resolve, reject) => {
    addEventListener("message", function listen({ origin, data }) {
      if (origin !== location.origin || data?.fullstatic !== "state" || data.base !== APP.pathname) return;
      if (data.state !== state && data.state !== "failed") return;
      removeEventListener("message", listen);
      if (data.state === state) resolve(data);
      else reject(new Error([data.title, data.detail].filter(Boolean).join("\n")));
    });
  });
}

/** Waits until the server has answered a request that needs the database. */
async function answered() {
  // A new frame starts with an empty page, which counts as complete: the shell says when the app's own is there.
  while (!shell.contentDocument?.documentElement.classList.contains("ready")) await wait(5);
  const answer = await request("api/runs");
  if (answer.ok) return;
  const text = await answer.text();
  throw new Error(/^\s*</.test(text) ? `The app's server did not answer: HTTP ${answer.status}.` : text);
}

/**
 * Starts the app in "place". Calls report(layer, state, detail) as things happen: a layer is "linux", "database", "server" or "app",
 * and a state is "off", "starting", "running" or "stopped". Resolves, with the time it took, once all tests pass.
 */
export async function deploy(report, place, heard) {
  const start = performance.now(), ready = next("ready");
  for (const id of ["linux", "database", "server", "app"]) void report(id, "starting");
  shell?.remove();
  shell = Object.assign(document.createElement("iframe"), { src: APP.href, title: "The app, running in this tab", className: "live app" });
  shell.inert = true;
  // Without the app's page, nobody would ever say "ready". GitHub Pages may miss it while a new version goes out.
  const missing = new Promise((_, reject) => {
    shell.onload = () => shell.contentDocument?.querySelector("#fullstatic") || reject(new Error("The app is not here right now. If a new version was just published, try again in a minute."));
  });
  place.append(shell);
  try {
    await Promise.race([ready, missing]);
    await answered();
  } catch (e) {
    shell.remove();
    throw e;
  }
  void report("database", "running");
  void report("server", "running");
  await follow(heard);
  await linux(report);
  // The first time, the app commits the history that it starts with, and tests all of it.
  await (await request("api/code")).text();
  void report("app", "running");
  return performance.now() - start;
}

let turn = 0;
/** Resumes Linux, and tells how much of it has arrived. */
async function linux(report) {
  const mine = ++turn;
  let done = false;
  const started = tool("linux/start", {}).finally(() => { done = true; });
  void (async () => {
    while (!done && mine === turn) {
      const { linux: { received, download } } = await tool("status").catch(() => ({ linux: {} }));
      if (!done && received < download) void report("linux", "starting", { part: received / download });
      await wait(120);
    }
  })();
  try {
    await started;
  } catch (e) {
    void report("linux", "off", { note: navigator.onLine ? "not on this device" : "not downloaded yet" });
    throw e;
  }
  if (mine === turn) void report("linux", "running");
}

/**
 * Kills the worker that the server, the database and Linux run in, and starts a new one.
 * Resolves with the time until everything ran again.
 */
export async function crash(report, heard) {
  const start = performance.now(), ready = next("ready");
  shell.contentWindow.postMessage({ fullstatic: "restart" }, location.origin);
  await next("stopped");
  for (const id of ["app", "server", "database", "linux"]) void report(id, "stopped");
  await ready;
  await answered();
  for (const id of ["database", "server"]) void report(id, "running");
  await follow(heard);
  await linux(report);
  const ms = performance.now() - start;
  void report("app", "running");
  return ms;
}

/** Brings the app's files into the browser's cache before anybody presses Deploy. */
export async function warm() {
  const { connection: net, deviceMemory = 8 } = navigator;
  if (net?.saveData || deviceMemory <= 4 || (net?.downlink ?? 10) < 5) return;
  const files = await fetch(new URL("files.json", import.meta.url)).then((r) => r.json(), () => []);
  for (const file of files) {
    if (shell) return;
    await fetch(new URL(file, APP), { priority: "low" }).then((r) => r.arrayBuffer(), () => {});
  }
}
