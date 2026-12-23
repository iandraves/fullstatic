// The machine from the website, without a browser: the program, its versions, and a machine that is broken and replaced.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { createApp } from "../dist/test.js";
import { slow } from "./chromium.mjs";

let app;
before(async () => { app = await createApp(fileURLToPath(new URL("../examples/machine", import.meta.url))); });
after(() => app.close());
const json = async (path, init) => (await app.fetch(path, init)).json();
const put = (body) => json("/api/program", { method: "PUT", body });

/** The start of what the program prints: a header for each picture, and its points. */
async function picture(bytes = 200_000) {
  const reader = (await app.fetch("/api/picture")).body.getReader(), parts = [];
  for (let n = 0; n < bytes;) {
    const { value, done } = await reader.read();
    assert.ok(!done, "the program has ended");
    parts.push(value);
    n += value.length;
  }
  await reader.cancel();
  return Buffer.concat(parts);
}

test("the program that comes with the app paints", async () => {
  const { code, version } = await json("/api/program");
  assert.match(code, /#define SUN/);
  assert.equal(version, 1);
  assert.ok(new Set(await picture()).size > 50, "a picture has many shades");
});

test("a change is compiled and kept, a mistake is explained and is not", async () => {
  const { code } = await json("/api/program");
  const night = code.replace(/(#define SUN +)[-\d.]+/, "$1-0.40");
  const good = await put(night);
  assert.equal(good.version, 2);
  assert.ok(good.ms > 0);
  const bad = await put(night.replace("int main", "int main("));
  assert.ok(bad.line > 0 && bad.error, JSON.stringify(bad));
  assert.equal((await json("/api/versions/2")).code, night);
  assert.equal((await json("/api/versions/3")).code, undefined);
  await put(night);
});

test("a program in Linux changes the file, and the page hears of it", async () => {
  const live = await app.events("/api/events");
  await app.sh("sed -i 's/#define SUN .*/#define SUN 0.77/' /data/flight.c");
  const { topic, data } = await live.next(5000 * slow);
  assert.equal(topic, "program");
  assert.match(data.code, /#define SUN 0\.77/);
});

test("rm -rf /* costs the machine, not the program", { timeout: 60_000 * slow }, async () => {
  const { code } = await json("/api/program"), live = await app.events("/api/events");
  await app.sh("rm -rf /* 2>/dev/null").catch(() => {});
  assert.equal((await live.next(5000 * slow)).topic, "gone");
  assert.equal((await live.next(5000 * slow)).topic, "back");
  assert.equal((await json("/api/program")).code, code);
  assert.ok((await picture()).length > 0);
});
