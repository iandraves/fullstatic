<div align="center">

<img src="site/icon.svg" width="80" height="80" alt="">

# fullstatic

**Ship the full stack. Host none of it.**

[Website](https://iandraves.github.io/fullstatic/) · [Docs](https://iandraves.github.io/fullstatic/docs.html) · [Examples](#examples)

<a href="https://iandraves.github.io/fullstatic/">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="site/pictures/card.png">
    <img src="docs/images/fullstatic.webp" width="900" alt="A page is deployed in the browser. Its app, server, database and Linux go live. The app is a code editor: a program draws mountains at sunset. With each change of the code, the picture turns to night, morning and noon. Then commands and htop run in the page's Linux.">
  </picture>
</a>

<sub>One browser tab, recorded without cuts. [Try it yourself](https://iandraves.github.io/fullstatic/).</sub>

</div>

Your server code, a SQL database and a real Linux run inside the browser tab of whoever opens your app. All you publish is a folder of files, for example on GitHub Pages.

- **Nothing to operate.** No server to rent, scale, patch or watch. A million visitors need no more servers than one.
- **Nothing to wait for.** The server is in the page, so a request takes 0.2 ms instead of a trip around the world. The app also works offline.
- **Nothing leaves the device.** Each visitor's data stays in their own browser, and is kept between visits.
- **Nothing to rewrite.** The same app runs on a server of your own with `fullstatic start`, once people have to share data.

## Start with your agent

Paste this into Claude Code, Codex, Cursor or another coding agent, and end it with your idea:

```text
Make a new app with fullstatic: run npx https://iandraves.github.io/fullstatic/cli init my-app,
and read my-app/AGENTS.md before you write any code. Then build this:
```

Every new app has an [AGENTS.md](template/AGENTS.md) with the whole API on one page. An agent can check all of its work in a terminal, with no browser and nothing to start or stop:

```sh
npx fullstatic fetch /api/notes --as maya    # one request, with maya's cookies
npx fullstatic sql "select * from notes"
npx fullstatic sh "python3 --version"        # in the app's Linux
npm test                                     # the whole app, in about a second
```

<details>
<summary><b>Or start by hand</b></summary>

<br>

You need [Node](https://nodejs.org) 24.20 or newer. `bun install` and `bun run` work too.

```sh
npx https://iandraves.github.io/fullstatic/cli init my-app
cd my-app && npm install
npm run dev     # opens it, and reloads as you type
npm run build   # dist/ is all you publish
```

The starter app publishes itself to GitHub Pages when you push. fullstatic is not on npm yet, so this installs it from this repository. npm 12 blocks that unless you write `npx --allow-remote=all https://…`.

</details>

Agents can write a thousand apps, and somebody has to host them. These need only a file host: each app is a folder that brings its own server, database and Linux. There is no cloud account to set up and no key to hand to the agent, and Linux commands run in the app's own machine, apart from your computer.

**[The CSV explorer](https://iandraves.github.io/fullstatic/csv/)** is one of them. You drop in a spreadsheet file, ask it questions in SQL, and get tables and charts. The file never leaves your computer. Claude wrote the app from one prompt, in 17 minutes: [the prompt, the code and what has changed since](examples/csv-explorer).

## What it saves

Code editors, AI agents and data tools need a Linux machine for each person who uses them. In a cloud, you rent all of these machines by the hour. With fullstatic, each person's own computer does the work, and you pay only for sending them the files.

This is what 10,000 people cost who each use the [code editor](#examples) for 10 hours a month:

| US dollars a month | Rent 100,000 hours of machines | fullstatic: send 260 GB of files |
| --- | ---: | ---: |
| AWS | $3,950 | $15 |
| Azure | $4,940 | $14 |
| Google Cloud | $7,915 | $19 |

These are list prices of 23 December 2026 in the eastern US, after free allowances, for machines with 1 processor and 2 GB of memory. [The website](https://iandraves.github.io/fullstatic/#cost) has the services, the sources and other numbers of people. You save much less with an ordinary web app, which can share one small server among many people. Data that people share still needs a server, and fullstatic has no connection with these clouds.

## What an app looks like

A server is one function, with the web's own `Request` and `Response`. This one lists notes, and shrinks photos with ImageMagick:

```js
// server.js
import { sql, sh } from "fullstatic/server";

export default {
  async fetch(request) {
    const { pathname } = new URL(request.url);

    if (pathname === "/api/notes")
      return Response.json(sql`select * from notes`);

    if (pathname === "/api/shrink") {
      const photo = await request.arrayBuffer();
      return new Response(sh`magick jpeg:- -resize 800 webp:-`.input(photo).stream());
    }

    return new Response("Not found", { status: 404 });
  },
};
```

The machine is described in a `Linuxfile`, with the Dockerfile instructions you know:

```dockerfile
FROM alpine
RUN apk add --no-cache imagemagick imagemagick-jpeg imagemagick-webp
```

It is booted and set up when you build, and saved *while it runs*. Browsers resume it from there, so your visitors never wait for it to boot. It is ordinary Alpine: [PostgreSQL, nginx, ffmpeg, Java, pandas and others](docs/linuxfile.md#what-runs-in-it) run as they are.

Also included: [files](docs/server.md#files) that the server and Linux share, [live updates](docs/server.md#publish-and-subscribe), [accounts](docs/server.md#accounts-fullstaticauth) with roles and an audit log, [terminals](docs/server.md#terminal) for your pages, and [tests](docs/server.md#tests-fullstatictest) that run the whole app on Node.

## Examples

Each one is a folder of files on GitHub Pages. Click a picture to use it.

<a href="https://iandraves.github.io/fullstatic/demo/"><img src="site/pictures/code-editor.webp" alt="A program on the left, the picture of mountains that it draws on the right, and a terminal below"></a>

**[A code editor](examples/code-editor).** The C program on the left draws the picture on the right. Change a number, and Linux compiles and runs it again as you type, in about a tenth of a second. Type `rm -rf /*` in the terminal: a new machine takes over, and the code comes back out of the database.

<table>
<tr>
<td width="50%" valign="top">
<a href="https://iandraves.github.io/fullstatic/demo/?run=claude"><img src="site/pictures/claude-code.webp" alt="Claude Code in a terminal in the browser"></a>
<b><a href="examples/code-editor/agents.js">Claude Code</a></b><br>
Unchanged, from npm, with your own key. Ask it to let it snow, and watch the picture.
</td>
<td width="50%" valign="top">
<a href="https://iandraves.github.io/fullstatic/opencode/"><img src="site/pictures/opencode.webp" alt="opencode in a terminal in the browser"></a>
<b><a href="examples/opencode">opencode</a></b><br>
Saved while it was running, and on the screen in seconds. A 157 MB download.
</td>
</tr>
</table>

We have tested both agents with a stand-in for the AI model, not yet with a real key.

## How it works

| In the tab | What it is |
| --- | --- |
| Your page | Ordinary HTML, CSS and TypeScript. It calls `fetch("/api/…")` as always. |
| Your server | Each request goes to `server.js`, which runs in a worker of the browser at full speed. |
| Your database | SQLite, compiled to WebAssembly, in a file on the visitor's disk. |
| Your Linux | A Linux 7.3 kernel, compiled to WebAssembly, with Alpine's packages. It shares `/data` with the server. |

Several tabs share one server. If that tab closes or crashes, another one takes over, with all its data. [How it works](docs/how-it-works.md) has the rest.

## How fast

On an idle laptop, in Chromium, over localhost. Measure your own with `npm run bench`.

| | |
| --- | ---: |
| Later visits: page shown | 29 ms |
| Later visits: server and database answering | 63 ms |
| Request with a database query, median | 0.2 ms |
| Requests per second | 7,500 |
| Reads by key per second | 567,000 |
| Linux: resume the machine | 261 ms |
| Linux: run a program | 1 ms |

An app starts at about 500 KB. Linux follows in the background, once: 13 MB for the starter app, 30 MB with Python.

`npm run bench:weak` imitates a weak phone: the same computer slowed down 8 times, with 1.6 Mbit/s and 150 ms of delay. There, the server of the starter app answers after 3.6 s on the first visit, and after 0.8 s on later ones. We have not measured a real one yet.

Your server's JavaScript runs directly on the browser's own engine. Programs inside Linux are 6 to 24 times slower than native when they only compute, so keep hot paths in the server, and use Linux for what needs Linux.

## Is it for you?

Each visitor gets their own copy of the app: their own server and database, on their own device.

| Good for | Not for |
| --- | --- |
| Tools for one person's data: analysis, finance, notes, design | Data that visitors share. Two people on two computers have two databases |
| Demos and training: the whole product, ready at once | Secrets. Visitors can read everything in the app |
| Private tools that must not send data anywhere | Jobs that run while nobody has the page open |
| Apps for planes, field work and bad connections | |
| Apps that agents build, with nothing to operate | |

When people have to share data, run the same app, unchanged, on one server with `npx fullstatic start`. [Security and limits](docs/security-and-limits.md) has the details. Read it before you decide.

**Browsers.** fullstatic is young, and its tests run in Chromium only. Linux needs Chrome or Edge 137, Firefox 153 or Safari 27, according to [unkernel](https://github.com/pithings/unkernel), the engine it uses. We have not tested Firefox and Safari ourselves, so reports are very welcome.

## Documentation

[Getting started](docs/getting-started.md) · [Server API](docs/server.md) · [Linuxfile](docs/linuxfile.md) · [Command line](docs/cli.md) · [Deploying](docs/deploying.md) · [How it works](docs/how-it-works.md) · [Security and limits](docs/security-and-limits.md)

For agents: [all of it as one text file](https://iandraves.github.io/fullstatic/llms-full.txt).

## Contributing

`npm ci && npm run build && npm test`, and you are set. [CONTRIBUTING.md](CONTRIBUTING.md) has the rest, and [AGENTS.md](AGENTS.md) is the map of the code. The most useful help right now is testing in Firefox, Safari and on real phones.

## Thanks

fullstatic stands on [unkernel](https://github.com/pithings/unkernel), which compiles the real Linux kernel to WebAssembly, and on [SQLite](https://sqlite.org), [esbuild](https://esbuild.github.io), [xterm.js](https://xtermjs.org) and [Alpine Linux](https://alpinelinux.org).

[MIT licensed](LICENSE). A site with a `Linuxfile` also contains a Linux kernel, which is GPL-2.0; see [THIRD-PARTY.md](THIRD-PARTY.md).
