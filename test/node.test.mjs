import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { createApp } from "../dist/test.js";
import { QUERIES } from "./queries.mjs";

const dir = fileURLToPath(new URL("fixtures/kitchen", import.meta.url));
let app;
before(async () => { app = await createApp(dir); });
after(() => app.close());
const get = async (p, c = app) => (await c.fetch(p)).text();
const post = (p, body, c = app) => c.fetch(
  p,
  { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } }
);

test("migrations, queries and writes", async () => {
  assert.equal(JSON.parse(await get("/api/notes"))[0].text, "first");
  const r = await post("/api/notes", { text: "it's" });
  assert.equal(r.status, 201); assert.equal((await r.json()).text, "it's");
});
test("static files, compiled TypeScript", async () => {
  assert.match(await get("/"), /Kitchen sink/);
  assert.match(await get("/main.js"), /dataset\.ts/);
  assert.equal((await app.fetch("/nope")).status, 404);
});
test("sql helpers", () => {
  const { sql } = app;
  assert.equal(sql.value`select 1 + ${1}`, 2);
  assert.deepEqual(sql`select value v from json_each('[1,2,3]') where value in ${[1, 3]}`, [{ v: 1 }, { v: 3 }]);
  assert.deepEqual(sql`select value v from json_each('[1,2]') where value in ${[]}`, []);
  assert.equal(sql.one`select ${true} a, ${null} b`.b, null);
  assert.throws(() => sql`select * from missing`, /no such table: missing/);
  assert.throws(() => sql`select ${{ a: 1 }}`, /Cannot bind an object/);
  assert.throws(() => sql("select 1"), /template tag/);
  sql.exec("create table t (n integer)");
  assert.throws(() => sql.tx(() => { sql`insert into t values (1)`; throw new Error("no"); }), /no/);
  assert.equal(sql.value`select count(*) from t`, 0);
  sql.tx(() => { sql`insert into t values (1)`; try { sql.tx(() => { sql`insert into t values (2)`; throw 1; }); } catch {} });
  assert.deepEqual(sql`select * from t`, [{ n: 1 }]);
  assert.throws(() => sql.tx(async () => {}), /async/);
  assert.deepEqual(sql`select * from t`, [{ n: 1 }]);
  sql.exec("alter table t add column m text default 'x'");
  assert.deepEqual(sql`select * from t`, [{ n: 1, m: "x" }]);
});
test("queries: one statement, all parameters, every digit", async () => {
  for (const [text, params, gives] of QUERIES) {
    if (gives instanceof RegExp) assert.throws(() => app.sql.query(text, params), gives, text);
    else assert.deepEqual(app.sql.query(text, params), gives, text);
  }
  const { stdout } = await app.sh('sql --json "select 9007199254740993 as big"');
  assert.equal(stdout, '[{"big":9007199254740993}]\n');
});
test("accounts, sessions, permissions, audit", async () => {
  const ann = app.as("ann"), bob = app.as("bob");
  assert.equal((await post("/api/signup", { email: "ann@x.co", password: "correct horse", role: "admin" })).status, 200);
  assert.equal((await post("/api/signup", { email: "bob@x.co", password: "correct horse" })).status, 200);
  assert.equal((await post("/api/signup", { email: "BOB@x.co", password: "correct horse" })).status, 409);
  assert.equal((await post("/api/login", { email: "ann@x.co", password: "wrong wrong" }, ann)).status, 401);
  await post("/api/login", { email: "ann@x.co", password: "correct horse" }, ann);
  await post("/api/login", { email: "bob@x.co", password: "correct horse" }, bob);
  assert.equal(JSON.parse(await get("/api/me", ann)).role, "admin");
  assert.equal(JSON.parse(await get("/api/me", bob)).role, "member");
  assert.equal(await get("/api/me"), "null");
  assert.equal((await app.fetch("/api/notes", { method: "DELETE" })).status, 401);
  assert.equal((await bob.fetch("/api/notes", { method: "DELETE" })).status, 403);
  assert.equal((await ann.fetch("/api/notes", { method: "DELETE" })).status, 200);
  assert.equal(app.sql.value`select count(*) from audit where allowed = 0`, 2);
  assert.ok(!JSON.stringify(app.sql`select * from users`).includes("correct horse"));
});
test("files", () => {
  const { files } = app;
  assert.deepEqual(files.json("seed.json"), { seeded: true });
  files.write("/data/a/b/c.txt", "x"); assert.deepEqual(files.list("a", { recursive: true }), ["/a/b/c.txt"]);
  files.delete("a"); assert.equal(files.exists("a/b/c.txt"), false); files.delete("a");
  files.write("../../etc/x", "contained"); assert.equal(files.text("etc/x"), "contained");
  assert.throws(() => files.text("missing"), /ENOENT/);
});
test("linux: commands, streaming, shared files, a server that was already running", async () => {
  assert.deepEqual(JSON.parse(await get("/api/linux")), { kernel: "Linux aarch64", python: "42" });
  assert.match(await get("/api/python"), /python says hi/);
  assert.equal(await get("/api/shared"), "from the server\nfrom linux\n");
  assert.equal(await get("/api/lines"), "1\n2\n3\n");
});
test("linux: errors, quoting, stdin, and calls back into the app", async () => {
  const { linux } = app.runtime, sh = (s, ...v) => app.runtime.sh(s, v);
  await assert.rejects(sh`echo oops >&2; exit 3`, (e) => e.result.exitCode === 3 && /oops/.test(e.message));
  assert.equal((await sh`exit 3`.nothrow()).exitCode, 3);
  const nasty = `a'b "c" $(id) \`id\`; rm -rf /`;
  assert.equal(await sh`echo ${nasty}`.text(), nasty);
  assert.equal(await sh`cat`.input("piped").text(), "piped");
  const bytes = Uint8Array.from({ length: 300_000 }, (_, i) => i * 7);
  assert.deepEqual(await sh`cat`.input(bytes).bytes(), bytes);
  assert.deepEqual(await sh`cat`.input(bytes.buffer).bytes(), bytes);
  assert.deepEqual(new Uint8Array(await new Response(sh`cat; echo noise >&2`.input(bytes).stream()).arrayBuffer()), bytes);
  await assert.rejects(new Response(sh`echo half; exit 4`.stream()).text(), /exit code 4/);
  await assert.rejects(sh`tail /dev/zero`, (e) => e.result.exitCode === 137 && /ran out of memory/.test(e.message));
  assert.equal(await sh`pwd`.text(), "/srv"); assert.equal(await sh`pwd`.cwd("/tmp").text(), "/tmp");
  assert.deepEqual(await sh`sql --json "select 6 * 7 as n"`.json(), [{ n: 42 }]);
  await sh`mkdir -p /data/d/e && echo 1 > /data/d/e/f && mv /data/d /data/g && ln -s e/f /data/g/l && cat /data/g/l && rm -r /data/g`;
  assert.equal(app.files.exists("g"), false);
  await sh`dd if=/dev/zero of=/data/big bs=1M count=8 2>/dev/null; printf X | dd of=/data/big bs=1 seek=100 conv=notrunc 2>/dev/null`;
  assert.equal(app.files.stat("big").size, 8 << 20); assert.equal(app.files.read("big")[100], 88);
  assert.equal(linux.state, "running");
});

test("events: filters fail closed, async or not, in order, and close() ends streams", async () => {
  const { events } = app.runtime;
  const verdicts = { no: async () => false, late: (t, d) => new Promise(
    (r) => setTimeout(r, d.ms, true)
  ), truthy: () => 1, throws: () => {
    throw new Error("expected in this test");
  }, rejects: async () => { throw new Error("expected in this test"); } };
  const open = async (filter) => {
    const { readEvents } = await import("../src/core/events.ts");
    const got = [];
    void (async () => { for await (const e of readEvents(events.subscribe("t", { filter }))) got.push(e.data.n); })();
    return got;
  };
  const got = Object.fromEntries(
    await Promise.all(Object.entries({ ...verdicts, yes: () => true, none: undefined }).map(async ([k, f]) => [k, await open(f)]))
  );
  const quiet = console.error; console.error = () => {};
  events.publish("t", { n: 1, ms: 30 }); events.publish("t", { n: 2, ms: 0 });
  await new Promise((r) => setTimeout(r, 80)); console.error = quiet;
  assert.deepEqual(got, { no: [], late: [1, 2], truthy: [], throws: [], rejects: [], yes: [1, 2], none: [1, 2] });
  const live = await app.events("/api/events"); await post("/api/notes", { text: "live" });
  assert.equal((await live.next()).data.text, "live"); assert.deepEqual(await live.all(), []);
  await assert.rejects(live.next(10), /No event/); await assert.rejects(app.events("/api/notes"), /did not answer with events/);
});
