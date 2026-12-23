// A build server: it tests every commit, keeps the results, and tells the page about them.
import { files, linux, publish, sh, sql, subscribe, terminal } from "fullstatic/server";
import { ask, npm } from "./agents.js";

const CODE = "roman/roman.c";
const newest = () => sql.one`select * from runs order by id desc limit 1`;

/** Compiles a commit in a folder of its own, and runs its tests. */
async function test(hash, message) {
  const start = performance.now(), folder = `/tmp/${hash}`;
  publish("start", { hash, message });
  const { stdout, stderr, exitCode } = await sh`
    trap "rm -r ${folder}" EXIT
    mkdir -p ${folder} && cd ${folder} && git -C /data/roman archive ${hash} | tar x
    tcc -o test test.c && timeout 3 ./test`.nothrow();
  const passed = stdout.split(".").length - 1, failed = stdout.split("x").length - 1;
  const error = stderr.trim() || (exitCode ? `The tests ended with code ${exitCode}` : "");
  sql`insert into runs (hash, message, passed, failed, ms, at, result, error)
    values (${hash}, ${message}, ${passed}, ${failed}, ${Math.round(performance.now() - start)}, ${Date.now()}, ${stdout}, ${error})`;
  publish("run", newest());
  return newest();
}

/** Commits the code. git then calls /api/test, as it does for a commit from the terminal. */
async function commit(code, message) {
  files.write(CODE, code);
  await sh`cd /data/roman && git commit -qam ${message}`.nothrow();
  return newest();
}

/** Takes a line out of the code, or puts the last code that worked back. */
async function bug() {
  if (newest()?.error) {
    const good = sql.value`select hash from runs where error = '' order by id desc limit 1`;
    await sh`cd /data/roman && git checkout -q ${good ?? "none"} -- roman.c || cp /srv/roman/roman.c .`;
    return commit(files.text(CODE), `Go back to ${good ?? "the start"}`);
  }
  const all = ["CD", "IX", "XL", "IV", "CM", "XC"], part = all[Math.floor(sql.value`select count(*) from runs` / 2) % all.length];
  return commit(files.text(CODE).replace(new RegExp(`.*"${part}".*\n`), ""), `Remove ${part}, nobody needs it`);
}

/** The repository is in /data. The first time it gets a history, and later it comes back out of the database. */
async function prepare() {
  const bundle = sql.value`select bundle from backup`;
  if (!bundle) return sh`first-commits`;
  files.write("backup", bundle);
  await sh`cd /data && rm -rf roman && git clone -q --template= backup roman && rm backup`;
}
let ready = files.exists(CODE) ? undefined : prepare();

/** A new machine takes the place of a broken one. */
let healing;
const heal = () => healing ??= (async () => {
  publish("gone", {});
  await new Promise((ok) => setTimeout(ok, 900)); // so that the end can be seen
  const start = performance.now();
  await linux.stop();
  await (ready = prepare());
  publish("back", { ms: performance.now() - start });
})().finally(() => healing = undefined);

// Programs in Linux change the code as well: vim, an agent, or rm.
let pause;
files.watch((path) => {
  if (path !== `/${CODE}`) return;
  clearTimeout(pause);
  pause = setTimeout(() => {
    if (files.exists(CODE)) publish("code", files.text(CODE));
    else if (!files.exists("roman") && !healing) void heal();
  }, 60);
});

export default {
  async fetch(request) {
    const { pathname } = new URL(request.url);

    if (pathname === "/api/test") {
      const [, hash, message] = /^(\w+) (.*)/.exec(await request.text());
      const { passed, failed, error, ms } = await test(hash, message);
      const bundle = await sh`git -C /data/roman bundle create -q - main`.bytes();
      sql`insert or replace into backup values (1, ${bundle})`;
      return new Response(`${error ? `${failed || "All"} tests fail: ${error}` : `${passed} tests pass`}, after ${ms} ms\n`);
    }
    if (pathname === "/api/runs") return Response.json(sql`select id, hash, message, passed, failed, ms from runs order by id desc limit 100`);
    if (pathname.startsWith("/api/runs/")) return Response.json(sql.one`select * from runs where id = ${pathname.split("/").pop()}` ?? null);
    if (pathname === "/api/events") return subscribe(["start", "run", "code", "gone", "back"]);

    // Everything from here on needs the repository.
    await ready;
    if (pathname === "/api/code") return new Response(files.text(CODE));
    if (pathname === "/api/commit") {
      const { code, message } = await request.json();
      return Response.json(await commit(code, message));
    }
    if (pathname === "/api/bug") return Response.json(await bug());
    if (pathname === "/api/terminal") return terminal(request);
    return await npm(request) ?? await ask(request) ?? new Response("Not found", { status: 404 });
  },
};
