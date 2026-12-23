// The page's own copy of fullstatic: the app of examples/machine, built into demo/ and run in a frame that lies on the top layer.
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

/** What the program paints right now, if it does. */
export const picture = () => {
  const inside = page()?.document;
  return inside?.body?.matches(".on:not(.lost)") ? inside.getElementById("picture") : undefined;
};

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
  while (page()?.document.readyState !== "complete") await wait(5);
  const answer = await request("api/program");
  if (!answer.ok) throw new Error(await answer.text());
}

/**
 * Starts the app in "place". Calls report(layer, state, detail) as things happen: a layer is "linux", "database", "server" or "app",
 * and a state is "off", "starting", "running" or "stopped". Resolves, with the time it took, once the program paints.
 */
export async function deploy(report, place) {
  const start = performance.now(), ready = next("ready");
  for (const id of ["linux", "database", "server", "app"]) void report(id, "starting");
  shell?.remove();
  shell = Object.assign(document.createElement("iframe"), { src: APP.href, title: "The app, running in this tab", className: "live app" });
  shell.inert = true;
  place.append(shell);
  try {
    await ready;
    await answered();
  } catch (e) {
    shell.remove();
    throw e;
  }
  void report("database", "running");
  void report("server", "running");
  await linux(report);
  await report("app", "running");
  return performance.now() - start;
}

let turn = 0;
/** Resumes Linux, tells how much of it has arrived, and waits for the program's first picture. */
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
  if (mine !== turn) return;
  void report("linux", "running");
  while (!picture() && mine === turn) await wait(10);
}

/**
 * Kills the worker that the server, the database and Linux run in, and starts a new one.
 * Resolves with the time until the program painted again.
 */
export async function crash(report) {
  const start = performance.now(), ready = next("ready");
  shell.contentWindow.postMessage({ fullstatic: "restart" }, location.origin);
  await next("stopped");
  for (const id of ["app", "server", "database", "linux"]) void report(id, "stopped");
  await ready;
  await answered();
  for (const id of ["database", "server"]) void report(id, "running");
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
