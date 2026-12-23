// What goes wrong in real use: crashes, races, runaway programs, large files, lost connections.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { slow } from "./chromium.mjs";
import { createApp } from "../dist/test.js";

const dir = fileURLToPath(new URL("fixtures/kitchen", import.meta.url));
let app;
before(async () => { app = await createApp(dir); });
after(() => app.close());
const sh = (c) => app.sh(c);
const out = async (c) => (await sh(c)).stdout.trim();
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test("sql: a second statement is refused, not dropped", () => {
  const { sql } = app;
  sql.exec("create table two (a)");
  assert.throws(() => sql`insert into two values (1); insert into two values (2)`, /one statement/);
  assert.equal(sql.value`select count(*) from two`, 0);
  assert.equal(sql.value`select ${"x"} || '; y' -- a comment; here`, "x; y");
  assert.deepEqual(sql`select 1 as n;`, [{ n: 1 }]);
});
test("sql: a cached query sees columns added after a comment", () => {
  const { sql } = app;
  sql.exec("create table late (a); insert into late values (1)");
  const all = () => sql`select * from late`;
  assert.deepEqual(all(), [{ a: 1 }]);
  sql`-- why
    /* and more */ alter table late add column b default 2`;
  assert.deepEqual(all(), [{ a: 1, b: 2 }]);
});
test("Linux sees what the server wrote, at once", async () => {
  for (let i = 0; i < 20; i++) {
    app.files.write("fresh.txt", "x".repeat(i + 1)); app.files.write(`fresh-${i}`, "");
    assert.equal(await out(`cat /data/fresh.txt; ls /data/fresh-${i}`), `${"x".repeat(i + 1)}/data/fresh-${i}`);
  }
});
test("also after a program killed everything it could", async () => {
  await sh("pkill -9 gateway"); app.files.write("fresh.txt", "still"); assert.equal(await out("cat /data/fresh.txt"), "still");
  assert.match(await out("wget -qO- --post-data=again http://app/api/echo"), /again/);
});
test("programs call the server at http://app", async () => {
  assert.deepEqual(
    JSON.parse(await out("wget -qO- --post-data='from linux' http://app/api/echo")),
    { host: "app", body: "from linux" }
  );
  assert.equal(await out("seq 50 | xargs -P 50 -I{} wget -qO- --post-data={} http://app/api/echo | grep -o body | wc -l"), "50");
  assert.equal(await out("wget -qO- http://app/api/endless | head -c 20000000 | wc -c"), "20000000");
});
test("Linux comes back after a crash and after poweroff, with its files", async () => {
  for (const end of ["echo c > /proc/sysrq-trigger", "poweroff -f; sleep 5"]) {
    app.files.write("kept.txt", end);
    await assert.rejects(sh(end), /Linux stopped while this was running/);
    assert.equal(app.runtime.linux.state, "off");
    assert.equal(await out("cat /data/kept.txt"), end);
  }
});
test("a program that takes all the memory does not take the machine", async () => {
  await sh("touch /tmp/same");
  assert.equal((await sh("timeout 5 tail /dev/zero")).exitCode, 137); assert.equal(await out("ls /tmp/same"), "/tmp/same");
});
test("a machine that kills whatever starts is replaced, and the next command does not pay for it", { timeout: 60_000 * slow }, async () => {
  // Ends as soon as Linux has killed a program for its memory. The shell does all of this by itself, for nothing else may start.
  const killed = `while :; do while read k n; do [ "$k" = oom_kill ] && [ "$n" -gt 0 ] && kill -9 $$; done < /proc/vmstat; done`;
  const bomb = `printf 'sh /tmp/f & sh /tmp/f & wait' > /tmp/f; sh /tmp/f > /dev/null 2>&1 & ${killed}`;
  for (const run of [() => sh(bomb), async () => { for await (const _ of app.runtime.sh(["sh -c ", ""], [bomb]).lines()); }]) {
    await assert.rejects(run(), /Linux stopped while this was running/);
    for (let i = 0; i < 5; i++) assert.equal(await out("echo alive; ls /tmp/same 2>/dev/null"), "alive");
  }
});
test("a fork bomb costs one machine, not the app", { timeout: 60_000 * slow }, async () => {
  app.files.write("kept.txt", "bomb");
  await sh("printf 'sh /tmp/f & sh /tmp/f & wait' > /tmp/f; timeout 5 sh /tmp/f; sleep 1").catch((e) => assert.match(e.message, /Linux stopped while this was running/));
  assert.equal(await out("cat /data/kept.txt"), "bomb");
});
test("a machine without the program that starts all others is replaced at once", async () => {
  await assert.rejects(sh("kill -9 $(pgrep kwbox); sleep 5"), /Linux stopped while this was running/);
  assert.equal(await out("echo alive"), "alive");
  await assert.rejects(app.runtime.sh(["true"], []).cwd("/nowhere"), (e) => !/Linux stopped/.test(e.message));
  assert.equal(app.runtime.linux.state, "running");
});
test("breaking out of lines() ends the command", async () => {
  for await (const l of app.runtime.sh(["sh -c ", ""], ["echo $$; while true; do echo x; done"]).lines()) {
    assert.match(l, /^\d+$/);
    var pid = l;
    break;
  }
  await wait(100); assert.equal(await out(`kill -0 ${pid} 2>/dev/null && echo runs || echo gone`), "gone");
});
test("more output than fits says what to do", async () => {
  await assert.rejects(sh("yes | head -c 80000000"), /more than 64 MB[\s\S]*lines\(\)/);
});
test("terminal: type, resize, lose the connection, come back, exit", async () => {
  const at = (q) => `/api/terminal?${q}`, send = (q, body) => app.fetch(at(q), { method: "POST", body });
  const { id } = await (await send("cols=80&rows=24")).json();
  const read = async (from, until) => {
    const r = await app.fetch(at(`id=${id}&from=${from}`)), reader = r.body.getReader(); let s = "";
    while (!until.test(s)) { const { done, value } = await reader.read(); if (done) break; s += new TextDecoder().decode(value); }
    await reader.cancel(); return s;
  };
  const first = await read(0, /ready\r\n/); await send(`id=${id}`, "one\n");
  assert.match(await read(first.length, /got one/), /got one/); assert.match(await read(0, /got one/), /^ready[\s\S]*got one/);
  assert.equal((await send(`id=${id}&cols=100&rows=30`)).status, 200);
  await send(`id=${id}`, "\x04"); const r = await app.fetch(at(`id=${id}&from=0`)); assert.match(await r.text(), /got one/);
  assert.equal((await app.fetch(at(`id=${id}`), { method: "DELETE" })).status, 200);
  assert.equal((await app.fetch(at(`id=${id}`))).status, 204);
});
test("files from both sides are there after a restart, large ones too", async () => {
  const data = mkdtempSync(join(tmpdir(), "fullstatic-"));
  try {
    let a = await createApp(dir, { data });
    a.files.write("host/a.txt", "host"); const big = new Uint8Array(20e6).map((_, i) => i * 7); a.files.write("big.bin", big);
    await a.sh(
      "mkdir -p /data/guest; echo guest > /data/guest/b.txt; dd if=/dev/zero of=/data/zeros bs=1M count=30 2>/dev/null; mv /data/host/a.txt /data/guest/a.txt; rmdir /data/host"
    );
    await a.close(); a = await createApp(dir, { data });
    assert.equal(a.files.text("guest/a.txt"), "host");
    assert.equal(a.files.text("guest/b.txt"), "guest\n");
    assert.equal(a.files.exists("host"), false);
    assert.equal(a.files.stat("zeros").size, 30 << 20); assert.deepEqual(Buffer.compare(a.files.read("big.bin"), big), 0);
    await a.close();
  } finally { rmSync(data, { recursive: true, force: true }); }
});
