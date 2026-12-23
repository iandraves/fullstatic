import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const cli = fileURLToPath(new URL("../dist/cli.js", import.meta.url));
function app(files, fn) {
  const dir = mkdtempSync(join(tmpdir(), "fullstatic-"));
  try {
    for (const [f, s] of Object.entries(files)) {
      mkdirSync(join(dir, f, ".."), { recursive: true });
      writeFileSync(join(dir, f), s);
    }
    return fn((...a) => {
      const r = spawnSync(process.execPath, [cli, ...a, "--dir", dir], { encoding: "utf8", input: "" });
      return { code: r.status, out: r.stdout, err: r.stderr };
    }, dir);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
const server = "export default { fetch: () => new Response('ok') };";

test("Linuxfile errors say where and what to do", () => {
  for (
    const [text, want] of [
      ["RUN ls", /Linuxfile:1: The first instruction must be FROM/], ["FROM ubuntu", /Cannot start from "ubuntu"/],
      ["FROM alpine\nVOLUME /x", /Linuxfile:2: VOLUME is not supported/],
      ["FROM alpine\nCOPY ../x /y", /inside the project/],
      ["FROM alpine\nCOPY nope /y", /Linuxfile:2: COPY: no such file: nope/],
      ["FROM alpine\nEXPOSE 80", /EXPOSE but no CMD/], ["FROM alpine\nMEMORY 4096", /64 to 2032/],
      ["FROM alpine\nHEALTHCHECK CMD true", /HEALTHCHECK but no CMD/],
    ]
  ) {
    app({ Linuxfile: text, "server.js": server }, (run) => {
      const r = run("build");
      assert.equal(r.code, 1, text);
      assert.match(r.err, want);
    });
  }
});
test("COPY, ENV, WORKDIR and USER behave as in Docker", () => app({
  "server.js": server, "src/a.txt": "a", "src/sub/b.txt": "b", "c d.txt": "c",
  Linuxfile: 'FROM alpine\nENV GREETING="hello there" N=2\nWORKDIR /app\nCOPY src/ .\nCOPY src/a.txt renamed.txt\nCOPY ["c d.txt", "/x/"]\nRUN echo "$GREETING $N" \\\n  > made.txt\n',
}, (run) => {
  const r = run("sh", "cat a.txt sub/b.txt renamed.txt '/x/c d.txt'; echo; cat made.txt; pwd; echo $GREETING", "--fresh");
  assert.equal(r.out, "abac\nhello there 2\n/app\nhello there\n", r.err);
}));
test("a failing RUN shows its output and is not cached", () => app({
  "server.js": server,
  Linuxfile: "FROM alpine\nRUN echo before; ls /missing",
}, (run) => {
  for (let i = 0; i < 2; i++) {
    const r = run("build");
    assert.equal(r.code, 1);
    assert.match(r.err, /Linuxfile:2: the command failed with exit code 1/);
    assert.match(r.err, /before[\s\S]*\/missing/);
  }
}));
test("a RUN that fills the machine says what to change", () => app({
  "server.js": server,
  Linuxfile: "FROM alpine\nMEMORY 100\nRUN dd if=/dev/zero of=/big bs=1M count=200",
}, (run) => {
  assert.match(run("build").err, /No space left on device[\s\S]*MEMORY 200/);
}));
test("builds of one project side by side", async () => {
  const dir = mkdtempSync(join(tmpdir(), "fullstatic-"));
  try {
    writeFileSync(join(dir, "server.js"), server); writeFileSync(join(dir, "Linuxfile"), "FROM alpine\nRUN echo together > /x");
    const codes = await Promise.all(
      ["a", "b", "c"].map(
        (o) => new Promise(
          (ok) => spawn(process.execPath, [cli, "build", "--dir", dir, "--out", o], { stdio: "ignore" }).on("exit", ok)
        )
      )
    );
    assert.deepEqual(codes, [0, 0, 0]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
test("CMD is a shell command, and a build says at once why it failed", () => app({
  "server.js": server,
  Linuxfile: "FROM alpine\nEXPOSE 80\nCMD cd /tmp && echo no luck && exit 7",
}, (run) => {
  const t = performance.now(), r = run("build");
  assert.equal(r.code, 1);
  assert.match(r.err, /CMD stopped with exit code 7[\s\S]*no luck/);
  assert.ok(performance.now() - t < 20_000);
}));
test("the machine is saved once HEALTHCHECK succeeds", () => app({
  "server.js": server,
  Linuxfile: "FROM alpine\nCMD sleep 1; echo warm > /tmp/state; sleep 1000\nHEALTHCHECK --interval=1s CMD grep -q warm /tmp/state",
}, (run) => {
  assert.equal(run("sh", "cat /tmp/state", "--fresh").out, "warm\n");
}));
test("packages from all of Alpine", () => app({
  "server.js": server,
  Linuxfile: "FROM alpine\nRUN apk add --no-cache ripgrep",
}, (run) => {
  assert.match(run("sh", "rg --version | head -1", "--fresh").out, /^ripgrep/);
}));
test("an app can be Linux only: CMD serves the site", () => app({
  Linuxfile: "FROM alpine\nRUN mkdir /www && echo from-busybox > /www/index.html\nRUN apk add --no-cache busybox-extras\nEXPOSE 8080\nCMD busybox-extras httpd -f -p 8080 -h /www",
}, (run) => {
  const r = run("fetch", "/", "--fresh"); assert.equal(r.out, "from-busybox\n", r.err);
}));
test("cli: helpful errors, exit codes, JSON", () => app({
  "server.js": 'import fs from "node:fs"; export default { fetch: () => new Response("x") };',
}, (run, dir) => {
  assert.match(run("build").err, /server\.js:1:\d+: "node:fs" is a Node\.js module/);
  writeFileSync(
    join(dir, "server.js"),
    'export default { fetch: (r) => new URL(r.url).pathname === "/ok" ? Response.json({ a: 1 }) : new Response("no", { status: 404 }) };'
  );
  assert.deepEqual(JSON.parse(run("fetch", "/ok", "--json").out).body, { a: 1 });
  const bad = run("fetch", "/x"); assert.equal(bad.code, 1); assert.match(bad.err, /HTTP 404/);
  assert.match(run("nonsense").err, /Unknown command/);
  assert.match(run("sh", "ls").err, /no Linux machine/);
  assert.match(run("sql", "selec 1").err, /syntax error/);
  mkdirSync(join(dir, "mine")); writeFileSync(join(dir, "mine/keep.txt"), "x");
  assert.match(run("build", "--out", "mine").err, /files in it that fullstatic did not make/);
}));

test("preview goes on when a build replaces the files under it", async () => {
  const site = mkdtempSync(join(tmpdir(), "fullstatic-site-")), big = 30_000_000;
  const write = () => { writeFileSync(join(site, "index.html"), ""); writeFileSync(join(site, "big"), Buffer.alloc(big)); };
  write();
  const server = spawn(process.execPath, [cli, "preview", "--out", site, "--port", "4716"], { stdio: ["ignore", "ignore", "pipe"] });
  try {
    await new Promise((r) => server.stderr.once("data", r));
    const get = (path) => fetch(`http://localhost:4716/${path}`), size = async (r) => (await r.arrayBuffer()).byteLength;
    const reading = [get("big"), get("big"), fetch("http://localhost:4716/big", { headers: { range: "bytes=5-" } })].map(async (r) => size(await r));
    await get("");
    rmSync(site, { recursive: true });
    assert.deepEqual(await Promise.all(reading), [big, big, big - 5]);
    assert.equal((await get("")).status, 404);
    mkdirSync(site); write();
    assert.equal(await size(await get("big")), big);
    assert.equal(server.exitCode, null);
  } finally { server.kill(); rmSync(site, { recursive: true, force: true }); }
});
