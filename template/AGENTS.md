# Working on this app

This is a [fullstatic](https://iandraves.github.io/fullstatic/) app: a full-stack app that runs entirely in the visitor's browser. There is no backend to deploy or call. `server.js` runs in a worker in the page, SQLite is the database, and an Alpine Linux machine is there for everything else. `npm run build` turns it into static files.

The full reference is in `node_modules/fullstatic/docs/`. This page is enough for most apps.

## Check your work

You need no browser and no running server. Each of these runs the real app on Node, and prints what to do next when something is wrong:

```sh
npx fullstatic fetch /api/notes                         # one request
npx fullstatic fetch /api/notes -d '{"text":"hi"}' -i   # POST JSON; show status and headers
npx fullstatic fetch /api/me --as maya                  # with maya's own cookies: test several users
npx fullstatic sql "select * from notes"
npx fullstatic sh "python3 --version"                   # in the app's Linux
npm test                                                # node --test
npm run build                                           # finds imports that cannot run in a browser
```

`--json` prints JSON, `--fresh` starts with an empty database and keeps nothing. The exit code is 1 for HTTP errors. Do not start `npm run dev` to check something: it does not end.

Only a browser runs the scripts of your pages. Keep what can go wrong in modules that do not touch `document`, and test those with `npm test`. If you have a browser tool, start `npx fullstatic preview --port 4000` in the background after a build. The app is in an iframe of that page.

## Layout

| | |
|---|---|
| `server.js` or `server.ts` | `export default { fetch(request) {} }`, with the web's `Request` and `Response`. It may import other files and npm packages. A router with a `fetch` method, such as Hono, can be the default export. |
| `public/` | Static files, served first. Everything else goes to the server. Scripts may be `.ts`, `.tsx` or `.jsx`, and may import npm packages; link them as `.js`. |
| `migrations/*.sql` | Run once each, in name order. Change or delete `001_notes.sql` freely until the app is published; after that, only add files. |
| `data/` | Files that a new app starts with in `/data`. |
| `Linuxfile` | The Linux machine, in Dockerfile syntax: FROM alpine, RUN, COPY, WORKDIR, ENV, USER, EXPOSE, CMD, HEALTHCHECK, MEMORY. |
| `test/` | Tests, with `createApp()` from `fullstatic/test`. |

## Server API

```js
import { sql, sh, files, linux, terminal, publish, subscribe, every } from "fullstatic/server";

sql`select * from users where id = ${id}`           // an array of rows. SYNCHRONOUS: no await
sql.one`…`   sql.value`…`                           // the first row, the first value
sql`… where id in ${[1, 2, 3]}`                     // an array becomes a list
sql.query(text, [18])                               // a query in a string, with ? parameters. One statement
sql.tx(() => { … })                                 // a transaction. The function must not be async

await sh`python3 report.py ${name}`.text()          // runs in Linux. Values are quoted. Throws when it fails
await sh`magick - webp:-`.input(bytes).bytes()      // text, a Uint8Array or an ArrayBuffer goes in. Also .json(), .nothrow(), .cwd(dir), .env({ A: "b" })
for await (const line of sh`make`.lines()) {}       // while it runs
new Response(sh`magick - webp:-`.input(bytes).stream())

files.write("out/a.json", data); files.text("x")    // the /data directory, shared with Linux and kept
publish("note", data)                               // to every open tab
return subscribe("note", { filter })                // server-sent events. filter(topic, data) must return true
every("5 minutes", fn)                              // while the app is open
return terminal(request, { command: "htop" })       // a program on a page
```

In pages: `listen(url, { note: fn })` and `restartServer()`, which also stops an endless query, from `fullstatic/client`; `terminal(element, url)` from `fullstatic/terminal`.
Accounts, sessions, roles and an audit log: `createAuth` from `fullstatic/auth`.

## Patterns

**An upload that a Linux program works on.** Nothing leaves the device. Name the format of what you read (`jpeg:-`, `png:-`), so that a file cannot choose the decoder. In the Linuxfile: `RUN apk add --no-cache imagemagick imagemagick-jpeg imagemagick-webp`, and `MEMORY 512`.

```js
if (pathname === "/api/photo" && request.method === "POST") {
  const photo = new Uint8Array(await request.arrayBuffer());
  const type = photo[0] === 0xff ? "jpeg" : photo[0] === 0x89 ? "png" : undefined;
  if (!type) return new Response("Send a JPEG or a PNG.", { status: 415 });
  return new Response(sh`magick ${`${type}:-`} -resize 800 webp:-`.input(photo).stream(), { headers: { "content-type": "image/webp" } });
}
```

**A long job with progress.** Answer at once, publish while it runs.

```js
if (pathname === "/api/build") {
  (async () => {
    for await (const line of sh`make -C /data/project`.lines()) publish("build", { line });
    publish("build", { done: true });
  })().catch((e) => publish("build", { error: e.message }));
  return new Response(null, { status: 202 });
}
```

**Several users.** Check permissions in the server, and take the user from the session, never from the request body.

```js
const auth = createAuth({ roles: { admin: ["*"], member: ["notes:create"] } });
export default { fetch: auth.guard(async (request) => {
  if (new URL(request.url).pathname === "/api/sign-in") {
    const { email, password } = await request.json();
    const { user, cookie } = await auth.signIn(email, password);   // a wrong password is a 401 by itself
    return Response.json(user, { headers: { "set-cookie": cookie } });
  }
  const user = await auth.require(request, "notes:create");        // a 401 or 403 by itself
}) };
```

The first account: `auth.signUp({ email, password, role: "admin" })` while `users` is empty, with a password that the visitor chooses.

**A test.**

```js
const app = await createApp(), maya = app.as("maya");
const live = await maya.events("/api/events");
await maya.fetch("/api/notes", { method: "POST", body: JSON.stringify({ text: "hi" }) });
assert.equal((await live.next()).data.text, "hi");
app.sql`select * from notes`;  (await app.sh("ls /data")).stdout;   // look behind the scenes
await app.close();
```

## Rules

- **Each visitor has their own private copy of the app and its data.** Nothing is shared between visitors, so there are no leaderboards, chats or invitations, unless the app runs on a server with `npx fullstatic start`.
- **Visitors can read everything in the app.** Never put a password, token or API key in it. Ask the visitor for theirs.
- `server.js` runs in a browser: no `node:fs`, `process.env`, Express or raw sockets. Use `files`, `sql` and `sh`.
- `fetch()` to other sites from `server.js` follows the browser's CORS rules. Linux has no network in the browser. Its programs reach this server at `http://app`.
- Work with much computing belongs in `server.js`: there it runs at full speed. Programs in Linux compute 6 to 24 times slower than native.
- Alpine's packages work unchanged, also servers: start one with `CMD`, and it is already running when the visitor comes. `node_modules/fullstatic/docs/linuxfile.md` has a recipe for PostgreSQL.
- `RUN` steps have the network, visitors do not. Install everything in the `Linuxfile`. What you install is part of the download: 13 MB for Alpine, 30 MB with Python, 60 MB with ImageMagick, Ghostscript and fonts.
- Paths in pages are absolute (`/api/notes`). They also work when the site is published under a path.
- Nothing checks types while building. Run `npx -p typescript tsc --noEmit` if you want that.

## When something fails

| It says | Do this |
|---|---|
| `"node:…" is a Node.js module` | The package needs Node. Use one that runs in browsers, or run it in Linux with `sh`. |
| `sql is a template tag` | Write `` sql`select …` ``, not `sql("select …")`. |
| `sql.tx() got an async function` | Do the async work first, then write its result in the transaction. |
| `Cannot bind an object to a SQL parameter` | Store `JSON.stringify(value)`. |
| `fetch() returned nothing` | Return a `Response` from every branch. |
| `No space left on device` in a `RUN` step | Raise `MEMORY`: what is installed has to fit into half of it. |
| `not found` from `sh` | Add the package to `RUN apk add --no-cache …`. The names are Alpine's. |
| `Killed, most likely because the machine ran out of memory`, or `Linux stopped while this was running` | Raise `MEMORY` in the `Linuxfile`; the default is 256. |
| `Unexpected token … is not valid JSON` in a page or a test | The server threw, and answered 500 with the error as text. `npx fullstatic fetch` shows it. |
| ImageMagick: `unable to read font`, `no decode delegate` | Add `font-dejavu`, or the format's package: `imagemagick-jpeg`, `-webp`, `-heic`, `-pdf` (with `ghostscript`). |
| A changed migration has no effect | It already ran. Add another file, or use `--fresh`. |
