# fullstatic

**Ship the full stack. Host none of it.**

Server, database and real Linux, running in the browser. Deploy it as static files, even on GitHub Pages.

[![The four layers of an app, all running in one browser tab](docs/images/stack.png)](https://iandraves.github.io/fullstatic/)

**[Try it live](https://iandraves.github.io/fullstatic/)**: press Deploy, and a delivery service starts inside the page: a server, a SQLite database with 104,000 parcels, and a Linux machine where Python plans the routes. Send a parcel, query the database, open a shell, crash the server, turn off your Wi-Fi. It keeps working, because there is no backend.

## Start

You need [Node](https://nodejs.org) 24.20 or newer.

```sh
npx https://iandraves.github.io/fullstatic/cli init my-app
cd my-app
npm install
npm run dev
```

You now have an app with a server, a database and Linux. Edit a file and the page reloads. `npm run build` writes the site to `dist/`, and the included workflow publishes it to GitHub Pages when you push.

fullstatic is not on npm yet, so this installs it from this repository. npm 12 blocks that unless you write `npx --allow-remote=all https://…`.

## What it looks like

A server is one function, with the web's own `Request` and `Response`:

```js
// server.js
import { sql, sh } from "fullstatic/server";

export default {
  async fetch(request) {
    const { pathname } = new URL(request.url);

    if (pathname === "/api/parcels")
      return Response.json(sql`select * from parcels where arrives > ${Date.now()}`);

    if (pathname === "/api/plan")
      return Response.json(await sh`python3 /srv/plan.py`.input(await request.text()).json());

    return new Response("Not found", { status: 404 });
  },
};
```

The machine is described in a `Linuxfile`, with the Dockerfile instructions you know:

```dockerfile
FROM alpine
RUN apk add --no-cache python3
COPY jobs/ /srv/
```

It is booted and set up when you build, then saved *while it runs*. The browser resumes that machine instead of booting one, so it is ready in about a quarter of a second.

Also included: files that the server and Linux share, live updates, accounts with roles and an audit log, terminals for your pages, and tests that run the whole app on Node. The [Server API](docs/server.md) has all of it on one page.

## Real programs run in it

It is a real Linux kernel with ordinary Alpine packages: git, Python, compilers, servers, full-screen terminal programs. Coding agents too:

![Claude Code running in a browser tab](docs/images/claude-code.png)

<sub>Claude Code 2.1, unchanged, in Chromium. For this picture, a stand-in answered instead of the model.</sub>

| Example | |
| --- | --- |
| [dispatch](examples/dispatch) | The app from the website: a live delivery map, with routes planned by Python. [Live](https://iandraves.github.io/fullstatic/demo/) |
| [countersign](examples/countersign) | A company's approval app: four roles, 40,000 expenses, an audit log. [Live](https://iandraves.github.io/fullstatic/countersign/) |
| [claude-code](examples/claude-code) | Claude Code in a tab, with your own API key |
| [opencode](examples/opencode) | opencode in a tab, resumed while its server is running |

## How fast

On an idle laptop, in Chromium, over localhost. Measure your own with `npm run bench`.

| | |
| --- | ---: |
| Later visits: page shown | 29 ms |
| Later visits: server and database answering | 63 ms |
| First visit: server answering, after creating 100,000 rows | 130 ms |
| Request with a database query, median | 0.2 ms |
| Requests per second | 7,500 |
| Reads by key per second | 567,000 |
| Linux: resume the machine | 261 ms |
| Linux: run a program | 1 ms |

The app needs about 500 KB. Linux (13 MB for the starter app, 30 MB with Python) follows in the background, once.

`npm run bench:weak` imitates a weak phone: the same computer slowed down 8 times, with 1.6 Mbit/s and 150 ms of delay. There, the starter app shows its page after 1.5 s and its server answers after 3.6 s. On later visits, that is 0.5 s and 0.8 s. We have not measured a real one yet.

Your server's JavaScript runs directly on the browser's own engine, at full speed. Programs inside Linux are 6 to 24 times slower than native when they only compute. Keep hot paths in the server, and use Linux for what needs Linux.

## Is it for you?

Each visitor gets their own copy of the app: their own server and database, on their own device.

**Good for** tools where the data belongs to one person, demos and training of real multi-user software, internal tools that must not send data anywhere, apps that work offline, and things that agents build.

**Not for** data that visitors share, secrets, or jobs that run while nobody has the page open. Two people on two computers have two databases, and each of them can read everything in the app. When people have to share data, run the same app, unchanged, on one server with `npx fullstatic start`.

[Security and limits](docs/security-and-limits.md) has the details. Read it before you decide.

## Built for agents

Every part of an app can be checked from a terminal, with no browser and nothing to start or stop:

```sh
npx fullstatic fetch /api/parcels --as maya    # a request, with maya's cookies
npx fullstatic sql "select count(*) from parcels"
npx fullstatic sh "python3 --version"
npm test                                       # the whole app, in about a second
```

Each takes `--json`, uses exit codes, and explains errors with what to do next. New apps come with an [AGENTS.md](template/AGENTS.md) that teaches the API in one page.

## Browsers

fullstatic is young, and its tests run in Chromium only. The server and the database need a current browser. Linux needs Chrome or Edge 137, Firefox 153 or Safari 27, according to [unkernel](https://github.com/pithings/unkernel), the engine it uses. We have not tested Firefox and Safari ourselves, so reports are very welcome.

## Documentation

[Getting started](docs/getting-started.md) · [Server API](docs/server.md) · [Linuxfile](docs/linuxfile.md) · [Command line](docs/cli.md) · [Deploying](docs/deploying.md) · [How it works](docs/how-it-works.md) · [Security and limits](docs/security-and-limits.md)

To work on fullstatic itself, start with [CONTRIBUTING.md](CONTRIBUTING.md).

## Thanks

fullstatic stands on [unkernel](https://github.com/pithings/unkernel), which compiles the real Linux kernel to WebAssembly, and on [SQLite](https://sqlite.org), [esbuild](https://esbuild.github.io), [xterm.js](https://xtermjs.org) and [Alpine Linux](https://alpinelinux.org).

[MIT licensed](LICENSE). A site with a `Linuxfile` also contains a Linux kernel, which is GPL-2.0; see [THIRD-PARTY.md](THIRD-PARTY.md).
