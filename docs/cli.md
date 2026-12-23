# Command line and configuration

| Command | |
| --- | --- |
| `fullstatic init [dir]` | Creates an app. |
| `fullstatic dev` | Runs it in the browser, and reloads when a file changes. |
| `fullstatic build` | Writes a static site to `dist/`. |
| `fullstatic preview` | Serves `dist/` the way GitHub Pages does. `--base /my-repo/` serves it under a path. |
| `fullstatic start` | Runs the app as a normal server, on Node, with one database for everyone. |
| `fullstatic fetch <path>` | Sends one request to the app. |
| `fullstatic sql <query>` | Queries the database. |
| `fullstatic sh [command]` | Runs a command in the app's Linux. Without one, it opens a shell, or runs the script on standard input. |
| `fullstatic import <file>` | Loads data exported from a browser. |

`fetch`, `sql`, `sh` and `start` run the app on Node, and share one database in `.fullstatic/data`. That is separate from the one in your browser.

| Option | |
| --- | --- |
| `--dir <dir>` | The app's directory. The default is the current one. |
| `--out <dir>` | Where `build` writes the site, and `preview` reads it. |
| `--port`, `--host` | For `dev`, `preview` and `start`. The default is 127.0.0.1:4321, or the next free port. |
| `--data <dir>` | Where `fetch`, `sql`, `sh`, `start` and `import` keep data. |
| `--fresh` | Start with empty data, and keep nothing. |
| `-X`, `-H`, `-d`, `-i` | For `fetch`: method, header, body, show headers, as in curl. |
| `--as <name>` | For `fetch`: a set of cookies of its own, so you can act as several users. |
| `--json` | Machine-readable output. |

`fetch` exits with 1 when the status is 400 or above, and `sh` with the command's own exit code.

```sh
fullstatic fetch /api/sign-in -d '{"email":"maya@example.com","password":"…"}' --as maya
fullstatic fetch /api/me --as maya --json
```

## Updating

An app stays on the version in its `package.json`. To move it to a newer one, install the package of a [release](https://github.com/iandraves/fullstatic/releases):

```sh
npm install https://github.com/iandraves/fullstatic/releases/download/v<version>/fullstatic-<version>.tgz
```

`npx` keeps the program that it has once downloaded, so `init` may start new apps with an older version. `npm cache npx rm` lets it forget.

## Files

```
server.js         or server.ts. Optional
public/           static files. .ts, .tsx and .jsx are bundled into .js files
migrations/*.sql  run once each, in name order
data/             what a new app starts with in /data
Linuxfile         the Linux machine. Optional
fullstatic.json   settings. Optional
```

Already have a front-end build? Point `public` at its output, and run it before `fullstatic build`.

## fullstatic.json

| | |
| --- | --- |
| `name` | The app's title, and part of where its data is kept. **Changing it on a published site starts everyone with an empty database.** The default is the name in package.json. |
| `server` | The server's file. |
| `public` | The directory of static files. |
| `inspector` | `true` shows the inspector button on the published site. <kbd>Ctrl</kbd>+<kbd>`</kbd> works either way. |
| `icon` | The tab icon, a path in `public/`. |
| `background` | The page's colour while the app starts. Any CSS colour. |
| `wisp` | A proxy that gives Linux [network access](linuxfile.md#network). |
