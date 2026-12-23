// A code editor. Linux compiles and runs the program each time that it changes, and the database keeps every version.
import { files, linux, publish, sh, sql, subscribe, terminal } from "fullstatic/server";
import { ask, npm } from "./agents.js";

const FILE = "code/mountains.c";
const newest = () => sql.one`select * from versions order by id desc limit 1`;

/** What the exit codes of "head" and "timeout" mean here */
const ENDS = { 141: "It printed more than 1 MB", 143: "It ran for more than 3 seconds" };
let ran, queue = Promise.resolve();
/** Compiles and runs the program. What it prints is the picture. */
const run = (code) => queue = queue.then(async () => {
  ran = code;
  if (!files.exists(FILE) || files.text(FILE) !== code) files.write(FILE, code);
  publish("start", { code });
  await linux.start();
  const start = performance.now();
  const { stdout: picture, stderr, exitCode } = await sh`
    set -o pipefail; cd /data/code
    tcc -o /tmp/program mountains.c -lm && timeout 3 /tmp/program | head -c 1000000`.nothrow();
  const ms = Math.round(performance.now() - start);
  const error = exitCode ? ENDS[exitCode] ?? (stderr.trim() || `It ended with code ${exitCode}`) : "";
  if (!error) {
    // The same code again is not a new version.
    sql`delete from versions where code = ${code}`;
    sql`insert into versions (code, picture, ms, at) values (${code}, ${picture}, ${ms}, ${Date.now()})`;
    sql`delete from versions where id <= (select max(id) from versions) - 200`;
  }
  const result = { id: error ? null : newest().id, code, picture, ms, error, next: later(code).name };
  publish("run", result);
  return result;
});

const TIMES = [[6.5, "morning"], [12, "noon"], [19, "evening"], [22, "night"]], HOUR = /hour = ([\d.]+)/;
/** The same program at the next time of the day. */
function later(code) {
  const now = Number(HOUR.exec(code)?.[1]), [hour, name] = TIMES.find(([h]) => h > now) ?? TIMES[0];
  return { name, code: code.replace(HOUR, `hour = ${hour}`) };
}

/** A new machine takes the place of a broken one. The code comes back out of the database. */
let healing;
const heal = () => healing ??= (async () => {
  publish("gone", {});
  await new Promise((ok) => setTimeout(ok, 900)); // so that the end can be seen
  const start = performance.now();
  await linux.stop();
  const result = await run(newest()?.code ?? ran);
  publish("back", { ...result, ms: performance.now() - start });
})().finally(() => healing = undefined);

// Programs in Linux change the code as well: vim, an agent, or rm.
let pause;
files.watch((path) => {
  if (!path.startsWith("/code")) return;
  clearTimeout(pause);
  pause = setTimeout(() => {
    if (!files.exists("code")) void heal();
    else if (!healing && files.exists(FILE) && files.text(FILE) !== ran) void run(files.text(FILE));
  }, 60);
});

export default {
  async fetch(request) {
    const { pathname } = new URL(request.url);
    // Nothing at first. The page then starts with public/mountains.c.
    if (pathname === "/api/code") return new Response(files.exists(FILE) ? files.text(FILE) : "");
    if (pathname === "/api/run") return Response.json(await run(await request.text()));
    if (pathname === "/api/change") return Response.json(await run(later(newest().code).code));
    if (pathname === "/api/versions") return Response.json(sql`select id, picture, ms from versions order by id desc limit 30`);
    if (pathname.startsWith("/api/versions/")) return new Response(sql.value`select code from versions where id = ${pathname.split("/").pop()}`);
    if (pathname === "/api/events") return subscribe(["start", "run", "gone", "back"]);
    if (pathname === "/api/terminal") return terminal(request);
    return await npm(request) ?? await ask(request) ?? new Response("Not found", { status: 404 });
  },
};
