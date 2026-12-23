// The code editor from the website, without a browser: runs, mistakes, versions, and a machine that is broken and replaced.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { createApp } from "../dist/test.js";
import { slow } from "./chromium.mjs";

const long = { timeout: 60_000 * slow }, path = (p) => fileURLToPath(new URL(p, import.meta.url));
const FIRST = readFileSync(path("../examples/code-editor/public/mountains.c"), "utf8");
let app;
before(async () => { app = await createApp(path("../examples/code-editor")); });
after(() => app.close());
const json = async (path, body) => (await app.fetch(path, body === undefined ? undefined : { method: "POST", body })).json();
const code = async () => (await app.fetch("/api/code")).text();
/** The next event of a topic. */
async function next(live, topic) {
  for (;;) {
    const event = await live.next(20_000 * slow);
    if (event.topic === topic) return event.data;
  }
}

test("the program draws the picture that the website starts with", long, async () => {
  assert.equal(await code(), "");
  const run = await json("/api/run", FIRST);
  assert.equal(run.error, "");
  assert.equal(run.picture, readFileSync(path("../site/pictures/mountains.svg"), "utf8"));
  assert.equal(run.next, "night");
  assert.equal(await code(), FIRST);
});

test("the button goes through the day, and every version is kept once", long, async () => {
  const seen = [];
  for (let i = 0; i < 4; i++) seen.push((await json("/api/change", "")).next);
  assert.deepEqual(seen, ["morning", "noon", "evening", "night"]);
  assert.equal(await code(), FIRST);
  const versions = await json("/api/versions");
  assert.deepEqual([versions.length, versions[0].id], [4, 5]);
  assert.equal(await (await app.fetch(`/api/versions/${versions[0].id}`)).text(), FIRST);
});

test("programs that do not compile, never end, crash or print too much get an answer", long, async () => {
  const main = (body) => `#include <stdio.h>\nint main() { ${body} }\n`;
  for (const [text, error] of [
    [FIRST.replace("trees = 70;", "trees = 70"), /^mountains\.c:8: error: /],
    [main("while (1);"), /^It ran for more than 3 seconds$/],
    [main("*(volatile int *) 0 = 1;"), /./],
    [main("return 3;"), /^It ended with code 3$/],
    [main("while (1) puts(\"again\");"), /^It printed more than 1 MB$/],
  ]) {
    const run = await json("/api/run", text);
    assert.match(run.error, error);
    assert.equal(run.id, null);
  }
  assert.equal((await json("/api/versions")).length, 4);
  // The button always has a version to go on from.
  assert.equal((await json("/api/change", "")).error, "");
  // It does not have to be a picture.
  assert.equal((await json("/api/run", main("puts(\"It's <text>\");"))).picture, "It's <text>\n");
});

test("a program in Linux changes the code, and the page hears of it", long, async () => {
  await json("/api/run", FIRST);
  const live = await app.events("/api/events");
  await app.sh("sed -i 's/ridges = 6/ridges = 3/' /data/code/mountains.c");
  assert.match((await next(live, "start")).code, /ridges = 3/);
  assert.equal((await next(live, "run")).picture.match(/M0 500/g).length, 3);
});

test("rm -rf /* costs the machine, not the code", long, async () => {
  await json("/api/run", FIRST);
  const live = await app.events("/api/events");
  await app.sh("rm -rf /* 2>/dev/null").catch(() => {});
  assert.equal((await next(live, "back")).error, "");
  assert.equal(await code(), FIRST);
  assert.equal((await json("/api/change", "")).error, "");
});
