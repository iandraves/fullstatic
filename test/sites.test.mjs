// Apps that deploy other apps, inside one browser.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { findChromium, slow } from "./chromium.mjs";

const cli = fileURLToPath(new URL("../dist/cli.js", import.meta.url));
const dir = fileURLToPath(new URL("fixtures/host", import.meta.url));
const url = "http://localhost:4730/repo/";
let server, browser;
before(async () => {
  execFileSync(process.execPath, [cli, "build", "--dir", dir], { stdio: "ignore" });
  server = spawn(
    process.execPath,
    [cli, "preview", "--dir", dir, "--base", "/repo/", "--port", "4730"],
    { stdio: ["ignore", "ignore", "pipe"] }
  );
  await new Promise((r) => server.stderr.once("data", r));
  browser = await chromium.launch({ executablePath: findChromium() });
});
after(async () => { await browser?.close(); server?.kill(); });

const app = (greeting, more = {}) => ({
  "server.js": `import { sql, publish, subscribe } from "fullstatic/server";
import { createAuth } from "fullstatic/auth";
import { hello } from "./lib/hello.js";
const auth = createAuth({ roles: { member: [] } });
export default {
  async fetch(request) {
    const { pathname } = new URL(request.url);
    if (pathname === "/api/add") { sql\`insert into notes (text) values (\${"note"})\`; publish("note", 1); }
    if (pathname === "/api/up") { const { cookie } = await auth.signIn("a@b.co", "long enough").catch(async () => { await auth.signUp({ email: "a@b.co", password: "long enough" }); return auth.signIn("a@b.co", "long enough"); }); return new Response("in", { headers: { "set-cookie": cookie } }); }
    if (pathname === "/api/events") return subscribe("note");
    if (pathname === "/other") return new Response("<!doctype html><title>other</title>", { headers: { "content-type": "text/html" } });
    if (pathname.startsWith("/deep")) return new Response("<!doctype html><h1>deep</h1>", { headers: { "content-type": "text/html" } });
    return Response.json({ hello: hello(), notes: sql.one\`select count(*) n from notes\`.n, me: (await auth.user(request))?.email ?? null, path: pathname });
  }
};`,
  "lib/hello.js": `export const hello = () => ${JSON.stringify(greeting)};\n`,
  "migrations/001.sql": "create table notes (id integer primary key, text text);",
  "public/index.html": `<!doctype html><html><head><title>${greeting}</title><script type="module" src="/main.js"></script></head><body><h1>${greeting}</h1><a href="/other">other</a></body></html>`,
  "public/main.js": `import { listen, inBrowser } from "fullstatic/client";\nlisten("/api/events", { note: () => { document.body.dataset.notes = 1 + Number(document.body.dataset.notes ?? 0); } });\ndocument.body.dataset.ready = String(inBrowser);`,
  ...more,
});

async function host() {
  const ctx = await browser.newContext(); ctx.setDefaultTimeout(5000 * slow);
  const page = await ctx.newPage(); page.on("pageerror", (e) => console.log("pageerror", e.message));
  await page.goto(url);
  const frame = await (await page.waitForSelector("iframe")).contentFrame(); await frame.waitForSelector("h1");
  const call = (op, name, body) => frame.evaluate(
    async ([o, n, b]) => (await fetch(`/api/${o}/${n ?? ""}`, b ? { method: "POST", body: JSON.stringify(b) } : {})).json(),
    [op, name, body]
  );
  /** Open a deployed app in a tab of its own. */
  const open = async (path) => {
    const p = await ctx.newPage();
    p.on("pageerror", (e) => console.log("pageerror", e.message));
    await p.goto(url + path);
    return p;
  };
  return { ctx, page, frame, call, open };
}
const inner = async (page, sel = "h1") => {
  const f = await (await page.waitForSelector("iframe")).contentFrame();
  await f.waitForSelector(sel);
  return f;
};
const state = (f) => f.evaluate(async () => (await fetch("/api/state")).json());

describe("deployed apps", { concurrency: slow > 1 ? 1 : 6, timeout: 25_000 * slow }, () => {
test("an app goes live at its own address, with its own server, database and accounts", async () => {
  const { ctx, frame, call, open } = await host();
  const { result, log, error } = await call("deploy", "potluck", { files: app("one"), note: "first" });
  assert.equal(error, undefined);
  assert.equal(result?.url, "/potluck/", log.join("\n"));
  assert.equal(result.changed, true);
  assert.match(log.join("\n"), /5 files.*\n.*1 migration.*1 table|5 files/);
  assert.match(log.at(-1), /is live at \/potluck\//);
  const page = await open("potluck/"), f = await inner(page, "body[data-ready=true]");
  assert.equal(await page.title(), "one"); assert.equal(page.url(), `${url}potluck/`);
  assert.deepEqual(await state(f), { hello: "one", notes: 0, me: null, path: "/api/state" });
  await f.evaluate(async () => { await fetch("/api/up"); await fetch("/api/add"); });
  await f.waitForSelector("body[data-notes='1']");
  assert.deepEqual(await state(f), { hello: "one", notes: 1, me: "a@b.co", path: "/api/state" });
  // The host does not see any of it, and still answers for itself.
  assert.equal(await frame.evaluate(async () => (await fetch("/elsewhere")).text()), "host: /elsewhere");
  // Links stay inside the app, and a reload finds everything again.
  await f.click("a"); await page.waitForURL(`${url}potluck/other`);
  await page.goto(`${url}potluck/`); assert.equal((await state(await inner(page))).notes, 1);
  await ctx.close();
});

test("open pages change to a new version, and back again, and keep their data", async () => {
  const { ctx, call, open } = await host();
  const one = (await call("deploy", "shop", { files: app("one") })).result.version;
  const page = await open("shop/"); await (await inner(page)).evaluate(() => fetch("/api/add"));
  await call("deploy", "shop", { files: app("two"), note: "second" });
  await page.waitForFunction(() => document.title === "two");
  assert.deepEqual(await state(await inner(page)), { hello: "two", notes: 1, me: null, path: "/api/state" });
  const v = (await call("versions", "shop")).result;
  assert.deepEqual(v.map((x) => [x.note ?? "", x.live]), [["second", true], ["", false]]);
  assert.match((await call("files", "shop", { version: one })).result["lib/hello.js"], /"one"/);
  await call("rollback", "shop", { version: one });
  await page.waitForFunction(() => document.title === "one");
  assert.deepEqual(await state(await inner(page)), { hello: "one", notes: 1, me: null, path: "/api/state" });
  assert.equal((await call("deploy", "shop", { files: app("one") })).result.changed, false);
  await ctx.close();
});

test("a build that fails says where, and the live version stays", async () => {
  const { ctx, call } = await host();
  await call("deploy", "a", { files: app("one") });
  const fails = async (more, want) => {
    const r = await call("deploy", "a", { files: app("one", more) });
    assert.match(r.error ?? "deployed", want);
  };
  await fails(
    { "lib/hello.js": "export const hello = () => {\n  return ;;)\n};" },
    /^lib\/hello\.js:2: Unexpected token '\)'\n {4}return ;;\)$/
  );
  await fails(
    { "server.js": 'import { sqll } from "fullstatic/server";\nexport default { fetch() {} }' },
    /'fullstatic\/server' does not provide an export named 'sqll'/
  );
  await fails(
    { "lib/hello.js": '// hello\nimport x from "./gone.js";\nexport const hello = x;' },
    /^lib\/hello\.js:2: imports "\.\/gone\.js", which is not one of the files\.$/
  );
  await fails(
    { "lib/hello.js": 'import _ from "lodash";\nexport const hello = _;' },
    /^lib\/hello\.js:1: imports the package "lodash"/
  );
  await fails({ "migrations/002.sql": "create tabel x (id);" }, /^migrations\/002\.sql: near "tabel": syntax error$/);
  await fails({ "server.ts": "export default 1" }, /TypeScript/);
  assert.match((await call("deploy", "API", { files: app("x") })).error, /cannot be an address/);
  assert.match((await call("deploy", "api", { files: app("x") })).error, /in use/);
  assert.equal((await call("versions", "a")).result.length, 1);
  await ctx.close();
});

test("in a frame of the host: starts, reports, crashes and comes back", async () => {
  const { ctx, frame, call } = await host();
  await call("deploy", "b", { files: app("one") });
  await frame.evaluate(() => {
    window.said = [];
    addEventListener("message", (e) => { if (e.data?.fullstatic === "state") window.said.push(e.data.state); });
    document.body.append(Object.assign(document.createElement("iframe"), { src: "/b/?__fullstatic=shell" }));
  });
  const shell = await (await frame.waitForSelector("iframe")).contentFrame(), f = await inner(shell);
  assert.equal((await state(f)).hello, "one");
  await frame.waitForFunction(() => window.said.includes("ready"));
  await f.evaluate(() => fetch("/api/add"));
  await frame.evaluate(
    () => document.querySelector("iframe").contentWindow.postMessage({ fullstatic: "restart" }, location.origin)
  );
  await frame.waitForFunction(() => window.said.join() === "ready,stopped,ready");
  assert.equal((await state(f)).notes, 1);
  await call("deploy", "b", { files: app("two") });
  await frame.waitForFunction(() => window.said.length === 4);
  assert.equal((await state(await inner(shell))).hello, "two");
  await ctx.close();
});

test("removing an app frees its address and deletes its data", async () => {
  const { ctx, call, open } = await host();
  await call("deploy", "c", { files: app("one") });
  const page = await open("c/"); await (await inner(page)).evaluate(() => fetch("/api/add"));
  await call("remove", "c"); assert.deepEqual((await call("list")).result, []);
  await page.goto(`${url}c/`); assert.equal(await (await inner(page, "body")).textContent("body"), "host: /c/");
  await call("deploy", "c", { files: app("one") });
  await page.goto(`${url}c/`); assert.equal((await state(await inner(page))).notes, 0);
  await ctx.close();
});

test("a forced reload, and an address that is not deployed here", async () => {
  const { ctx, call, open } = await host();
  await call("deploy", "e", { files: app("one") });
  const page = await open("e/deep/link"), cdp = await ctx.newCDPSession(page); await inner(page);
  await Promise.all([page.waitForEvent("load"), cdp.send("Page.reload", { ignoreCache: true })]);
  assert.equal((await state(await inner(page))).hello, "one"); assert.equal(page.url(), `${url}e/deep/link`);
  const other = await (await browser.newContext()).newPage(); await other.goto(`${url}e/`);
  assert.equal(await (await inner(other, "body")).textContent("body"), "host: /e/");
  await ctx.close();
});

test("without a network", async () => {
  const { ctx, page, call, open } = await host();
  await call("deploy", "d", { files: app("one") });
  await page.evaluate(async () => { for (
    const end = Date.now() + 8000; !(await caches.match("/repo/_fullstatic/offline-ready"));
  ) {
    if (Date.now() > end) throw new Error("not ready for offline use");
    await new Promise((r) => setTimeout(r, 50));
  } });
  await ctx.setOffline(true);
  const p = await open("d/"); assert.equal((await state(await inner(p))).hello, "one");
  await call("deploy", "d", { files: app("offline") });
  await p.waitForFunction(() => document.title === "offline");
  await ctx.close();
});
});
