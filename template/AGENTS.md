# Working on this app

This is a [fullstatic](node_modules/fullstatic/README.md) app: a full-stack app that runs entirely in the visitor's browser. There is no backend to deploy. `server.js` runs in a worker, SQLite is the database, and an Alpine Linux machine is available for everything else.

## Layout

- `server.js` (or `.ts`): `export default { fetch(request) {} }`, with web-standard Request and Response. Any object with a `fetch(request)` method can be the default export, so fetch-style routers fit.
- `public/`: static files, served at `/`. `.ts`, `.tsx` and `.jsx` files are bundled to `.js`; reference them as `.js` in HTML.
- `migrations/*.sql`: applied once each, in name order. Never edit one that has shipped; add another.
- `data/`: files that a new app starts with in `/data`.
- `Linuxfile`: the Linux machine, in Dockerfile syntax (FROM alpine, RUN, COPY, WORKDIR, ENV, USER, EXPOSE, CMD, HEALTHCHECK, MEMORY).

## Server API

```js
import { sql, sh, files, linux, terminal, publish, subscribe, every } from "fullstatic/server";

sql`select * from users where id = ${id}`          // array of rows, SYNCHRONOUS: no await
sql.one`...`  sql.value`...`                        // first row, first value
sql`... where id in ${[1, 2, 3]}`                   // arrays expand to a list
sql.tx(() => { ... })                               // transaction; the function must not be async
await sh`python3 report.py ${name}`.text()          // runs in Linux; values are quoted; throws on a non-zero exit
for await (const line of sh`make`.lines()) {}       // live output
files.write("out/a.json", data); files.text("x")    // the /data directory, shared with Linux
publish("topic", data); return subscribe("topic", { filter })   // server-sent events; filter(topic, data) may be async, and must give true
every("5 minutes", fn)                              // while the app is open
return terminal(request, { command: "htop" })       // a program on a page: terminal(element, url) from "fullstatic/terminal"
```

Accounts, sessions, roles and an audit log: `import { createAuth } from "fullstatic/auth"`. Pages: `import { listen } from "fullstatic/client"`.
Full reference: `node_modules/fullstatic/docs/`.

## Check your work without a browser

```sh
npm test                                            # node --test, with createApp() from fullstatic/test
npx fullstatic fetch /api/notes                         # one request to the app
npx fullstatic fetch /api/notes -d '{"text":"hi"}' -i   # POST JSON; show status and headers
npx fullstatic fetch /api/me --as maya                  # with maya's cookies: test several users
npx fullstatic sql "select * from notes"
npx fullstatic sh "python3 --version"
```

Add `--json` for machine-readable output and `--fresh` for an empty database that is not kept. The exit code is 1 for HTTP errors.

## Things to know

- `server.js` runs in a browser: there is no `node:fs`, `process` or raw sockets in it. Use `files`, `sql` and `sh`.
- JavaScript in `server.js` runs at full speed. Programs in Linux run 6 to 24 times slower than native when they are CPU-bound, so keep hot paths in the server and use Linux for tools.
- Each visitor has their own private copy of the app and its data. Nothing is shared between visitors, and a visitor can read everything in it: never put secrets in the app.
- In tests, `const live = await app.as("maya").events("/api/events")`, then `await live.next()`; `await live.all()` is `[]` when nothing leaked.
- Nothing checks types while building. Run `npx -p typescript tsc --noEmit` if you want that.
- `fetch()` to other sites from `server.js` follows the browser's CORS rules. Linux has no network in the browser. Its programs reach this app's server at `http://app`.
