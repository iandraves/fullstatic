// The build server from the website, without a browser: commits, tests, and a machine that is broken and replaced.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { createApp } from "../dist/test.js";
import { slow } from "./chromium.mjs";

const long = { timeout: 60_000 * slow };
let app;
before(async () => { app = await createApp(fileURLToPath(new URL("../examples/build-server", import.meta.url))); });
after(() => app.close());
const json = async (path, body) => (await app.fetch(path, body && { method: "POST", body: JSON.stringify(body) })).json();
const code = async () => (await app.fetch("/api/code")).text();
/** The next event of a topic. */
async function next(live, topic) {
  for (;;) {
    const event = await live.next(20_000 * slow);
    if (event.topic === topic) return event.data;
  }
}

test("the first commits are tested one by one, and the last one passes", long, async () => {
  await code();
  const runs = await json("/api/runs");
  assert.deepEqual(runs.map((r) => r.passed + r.failed), [3999, 3999, 3999, 3999]);
  assert.deepEqual(runs.map((r) => r.failed), [0, 800, 1440, 1952]);
  const { result } = await json(`/api/runs/${runs[0].id}`);
  assert.equal(result, ".".repeat(3999));
});

test("a bug is found, and the fix puts the code back", long, async () => {
  const good = await code(), broken = await json("/api/bug", {});
  assert.equal(broken.failed, 400);
  assert.match(broken.error, /^\d+ is [A-Z]+, not [A-Z]+$/);
  assert.equal(broken.result.length, 3999);
  assert.notEqual(await code(), good);
  assert.equal((await json("/api/bug", {})).failed, 0);
  assert.equal(await code(), good);
});

test("code that does not compile, never ends or crashes gets an answer", long, async () => {
  const good = await code();
  for (const [text, error] of [
    ["int", /error/],
    [good.replace("*out = 0;", "while (1);"), /./],
    [good.replace("*out = 0;", "*(volatile int *) 0 = 1;"), /./],
  ]) {
    const run = await json("/api/commit", { code: text, message: "It's \"broken\"; $(rm -rf /)" });
    assert.equal(run.message, "It's \"broken\"; $(rm -rf /)");
    assert.match(run.error, error);
    assert.ok(run.passed < 3999);
  }
  assert.equal((await json("/api/bug", {})).failed, 0);
});

test("a commit in the terminal is tested, and the terminal shows the result", long, async () => {
  const live = await app.events("/api/events");
  const { stdout, stderr } = await app.sh("cd /data/roman && sed -i '/\"IV\"/d' roman.c && git commit -qam 'From the shell'");
  assert.match(stdout + stderr, /400 tests fail: 4 is IV, not IIII, after \d+ ms/);
  assert.doesNotMatch(await next(live, "code"), /"IV"/);
  assert.equal((await json("/api/runs"))[0].message, "From the shell");
  await json("/api/bug", {});
});

test("rm -rf /* costs the machine, not the repository", long, async () => {
  const good = await code(), live = await app.events("/api/events");
  await app.sh("rm -rf /* 2>/dev/null").catch(() => {});
  await next(live, "back");
  assert.equal(await code(), good);
  const { stdout } = await app.sh("cd /data/roman && git log --format=%s | tail -1; git status --short");
  assert.equal(stdout, "Write numbers as Roman numerals\n");
  assert.equal((await json("/api/bug", {})).failed, 400);
});
