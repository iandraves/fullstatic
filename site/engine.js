// The page's own copy of fullstatic: the app of examples/dispatch, built into demo/ and run in a hidden frame.
export const APP = new URL("demo/", import.meta.url);

let shell;
/** The app's page inside the shell. Its requests go to the app's server, as they would on the app's own site. */
const page = () => shell?.contentWindow?.frames[0];
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** Asks the app's server. */
export const request = (path, init) => page().fetch(
  path.startsWith(APP.pathname) ? path : new URL(path.replace(/^\//, ""), APP),
  init
);

/** One of the endpoints that the inspector uses as well: status, sql, linux/start … */
export async function tool(path, body) {
  const answer = await request(`__fullstatic/${path}`, body && { method: "POST", body: JSON.stringify(body) });
  const result = await answer.json();
  if (result.error) throw new Error(result.error);
  return result;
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

/** Waits until the server has answered a request that needs the database. Resolves with what the app draws. */
async function answered() {
  while (!page()?.document.querySelector("#total")) await wait(5);
  const answer = await request("api/map");
  if (!answer.ok) throw new Error(await answer.text());
  return answer.json();
}

let events;
/** Calls back with what the app draws whenever it changes. */
function follow(show) {
  events?.close();
  events = new (page().EventSource)(new URL("api/events", APP));
  events.addEventListener("map", ({ data }) => show(JSON.parse(data)));
}

/**
 * Starts the app. Calls report(layer, state, note) as things happen: a layer is "linux", "database", "server" or "app",
 * and a state is "off", "starting", "running" or "stopped"; and show(map) whenever the app draws something else.
 * Resolves, with the time it took, once the app can be used: Linux is a larger download, and follows.
 */
export async function deploy(report, show) {
  const start = performance.now(), ready = next("ready");
  for (const id of ["linux", "database", "server", "app"]) void report(id, "starting");
  shell?.remove();
  shell = Object.assign(
    document.createElement("iframe"),
    { src: APP.href, title: "The app", tabIndex: -1, className: "engine" }
  );
  shell.ariaHidden = "true";
  document.body.append(shell);
  try {
    await ready;
    show(await answered());
  } catch (e) {
    shell.remove();
    throw e;
  }
  follow(show);
  void report("database", "running");
  void report("server", "running");
  while (!page().document.querySelector("#total").textContent.trim()) await wait(5);
  const ms = performance.now() - start;
  void linux(report);
  await report("app", "running");
  return ms;
}

let turn = 0;
/** Resumes Linux, and tells how much of it has arrived. */
async function linux(report) {
  const mine = ++turn;
  let done = false;
  void report("linux", "starting");
  const started = tool("linux/start", {}).finally(() => {
    done = true;
  });
  void (async () => {
    while (!done && mine === turn) {
      const { linux: { received, download } } = await tool("status").catch(() => ({ linux: {} }));
      if (!done && received < download)
        void report("linux", "starting", `${Math.floor(received / download * 100)}% loaded`);
      await wait(200);
    }
  })();
  const failed = await started.then(() => false, () => true);
  if (mine !== turn) return;
  void report(
    "linux",
    failed ? "off" : "running",
    failed ? navigator.onLine ? "Not on this device" : "Not downloaded yet" : undefined
  );
}

/**
 * Kills the worker that the server, the database and Linux run in, and starts a new one.
 * Resolves with the time until the server answered again, and what the app draws then.
 */
export async function crash(report, show) {
  const start = performance.now(), ready = next("ready");
  shell.contentWindow.postMessage({ fullstatic: "restart" }, location.origin);
  await next("stopped");
  const seen = Promise.all(["server", "database", "linux"].map((id) => report(id, "stopped")));
  await ready;
  const map = await answered(), ms = performance.now() - start;
  follow(show);
  await seen;
  void linux(report);
  await Promise.all(["database", "server"].map((id) => report(id, "running")));
  return { ms, map };
}
