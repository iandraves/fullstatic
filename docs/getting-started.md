# Getting started

fullstatic builds web apps whose server, database and Linux machine run in the visitor's browser. You write an ordinary full-stack app, and publish it as a folder of static files.

You need [Node](https://nodejs.org) 24.20 or newer.

## With a coding agent

Paste this into Claude Code, Codex, Cursor or another agent, and end it with your idea:

```
Make a new app with fullstatic: run npx https://iandraves.github.io/fullstatic/cli init my-app,
and read my-app/AGENTS.md before you write any code. Then build this:
```

[AGENTS.md](../template/AGENTS.md) comes with every new app. It has the whole API on one page, and commands with which an agent checks its work without a browser. For questions about fullstatic itself, give your agent [llms-full.txt](https://iandraves.github.io/fullstatic/llms-full.txt): all of this documentation in one file.

The rest of this page does it by hand.

## Create an app

```sh
npx https://iandraves.github.io/fullstatic/cli init my-app
cd my-app
npm install
npm run dev
```

fullstatic is not on npm yet, so this installs it from its website. npm 12 blocks that unless you write `npx --allow-remote=all https://…`. Inside the app, the command is just `npx fullstatic`.

If you use [Bun](https://bun.sh), `bun install` and `bun run dev` work as well. fullstatic itself still runs on Node.

Open the address that it prints. The starter app saves notes in its database, and asks its Linux machine for its name. The page reloads when you change a file.

```
AGENTS.md          instructions for coding agents
server.js          the server
public/            the pages people open
migrations/*.sql   the database's tables
Linuxfile          the Linux machine
test/              tests of the whole app
```

## Add something to the server

Open `server.js`. It is one function that takes a request and returns a response. Add a line above the one for `/api/events`:

```js
if (pathname === "/api/count") return Response.json({ notes: sql.value`select count(*) from notes` });
```

Try it from the terminal. This runs the app on Node, so it needs no browser:

```sh
npx fullstatic fetch /api/notes -d '{"text":"Buy milk"}'
npx fullstatic fetch /api/count
```

The second command answers `{"notes":1}`. [Server API](server.md) lists everything a server can do.

## Look at the database

```sh
npx fullstatic sql "select id, text from notes"
```

To change the tables, add a new file to `migrations/`, such as `002_tags.sql`. Each file runs once, in every visitor's database.

These commands use a database of their own in `.fullstatic/data`, separate from the one in your browser. To see the browser's, press <kbd>Ctrl</kbd>+<kbd>`</kbd> in the app.

## Use Linux

Install programs in the `Linuxfile`:

```dockerfile
FROM alpine
RUN apk add --no-cache python3
```

Then run them from `server.js`:

```js
const version = await sh`python3 --version`.text();
```

You can also open a shell in the machine with `npx fullstatic sh`. [Linuxfile](linuxfile.md) has the details.

## Test it

```sh
npm test
```

The tests run the whole app on Node, with an empty database each time.

## Publish it

```sh
npm run build
npm run preview
```

`build` writes the site to `dist/`, and `preview` serves it the way GitHub Pages does. Upload `dist/` to any host for static files.

For GitHub Pages, the workflow is included. In your repository, choose **Settings → Pages → Source: GitHub Actions** once, then push to `main`. [Deploying](deploying.md) covers other hosts, and running the same app on a server of your own.

## Before you build something real

- **Each visitor has their own database.** Nothing is shared between people unless you run the app on a server.
- **Visitors can read everything in the app.** Never put a password or an API key in it.

[Security and limits](security-and-limits.md) explains both.
