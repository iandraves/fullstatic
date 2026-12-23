import { files, linux, publish, sh, sql, subscribe, terminal } from "fullstatic/server";
import { ask, npm } from "./agents.js";

const FILE = "flight.c";
const newest = () => sql.one`select id, code, at from versions order by id desc limit 1`;
/** The program that runs now. */
let code = files.exists(FILE) ? files.text(FILE) : newest()?.code;

/** Compiles the program, which takes Linux about 40 ms. What works is kept. */
async function compile(text) {
  const start = performance.now();
  code = text;
  if (!files.exists(FILE) || files.text(FILE) !== text) files.write(FILE, text);
  const { exitCode, stderr } = await sh`tcc -o /tmp/next flight.c -lm && mv /tmp/next /tmp/flight`.nothrow();
  if (exitCode) {
    const [, line, error] = /^flight\.c:(\d+): error: (.*)/m.exec(stderr) ?? [, 0, stderr.trim()];
    return { error, line: Number(line) };
  }

  const last = newest();
  // Changes in quick succession, as from dragging, are one version. The first one stays.
  if (last?.id > 1 && Date.now() - last.at < 2000) sql`update versions set code = ${text}, at = ${Date.now()} where id = ${last.id}`;
  else if (last?.code !== text) sql`insert into versions (code, at) values (${text}, ${Date.now()})`;
  return { ms: performance.now() - start, version: newest().id };
}

/** A new machine takes the place of the broken one. The program comes back out of the database. */
let healing;
const heal = () => healing ??= (async () => {
  publish("gone", {});
  await new Promise((ok) => setTimeout(ok, 900)); // so that the end can be seen
  const start = performance.now();
  await linux.stop();
  await compile(newest().code);
  publish("back", { ms: performance.now() - start });
})().finally(() => healing = undefined);

// Programs in Linux can change the file as well: vim, sed, an agent, or rm.
let pause;
files.watch((path) => {
  if (path !== `/${FILE}`) return;
  clearTimeout(pause);
  pause = setTimeout(async () => {
    if (healing) return;
    if (!files.exists(FILE)) return heal();
    const text = files.text(FILE);
    if (text !== code) publish("program", { code: text, ...await compile(text) });
  }, 60);
});

export default {
  async fetch(request) {
    const { pathname } = new URL(request.url), { method } = request;

    if (pathname === "/api/program") {
      if (method !== "PUT") return Response.json({ code, version: newest()?.id ?? 1 });
      const result = await compile(await request.text());
      if (!result.error) publish("program", { code, ...result, from: request.headers.get("x-page") });
      return Response.json(result);
    }
    if (pathname.startsWith("/api/versions/"))
      return Response.json(sql.one`select * from versions where id = ${pathname.split("/").pop()}` ?? {});

    // The program prints pictures. They go to the page as they come.
    if (pathname === "/api/picture") {
      if ((await sh`test -x /tmp/flight`.nothrow()).exitCode) await compile(code);
      return new Response(sh`exec nice -n 10 /tmp/flight`.stream(), { headers: { "cache-control": "no-store" } });
    }
    if (pathname === "/api/pointer") files.write("pointer", (await request.text()).slice(0, 30));
    else if (pathname === "/api/heal") await heal();
    else if (pathname === "/api/events") return subscribe(["program", "gone", "back"]);
    else if (pathname === "/api/terminal") return terminal(request);
    else return await npm(request) ?? await ask(request) ?? new Response("Not found", { status: 404 });
    return new Response(null, { status: 204 });
  },
};
