# Working on fullstatic

For building an app *with* fullstatic, read [template/AGENTS.md](template/AGENTS.md) instead.

## Map

- `src/core/`: the runtime, with no browser or Node code in it. `runtime.ts` (requests, tooling API), `sql.ts`, `volume.ts` (`/data`), `linux.ts`, `terminal.ts`, `http.ts` (`http://app` for Linux), `events.ts`, `cookies.ts`.
- `src/browser/`: `page.ts` (the shell: elects the tab that runs the app), `sw.ts` (service worker: static files or the app), `direct.ts` (takes its place in each page where the browser refuses service workers), `calls.ts` (requests over a message channel, for both), `screen.html` (what people see while the app starts, and errors), `worker.ts` (the app), `sqlite.ts` (driver), `bridge.ts` (runs in every page of the app: base path, profiles, reconnecting events), `inspector.ts`.
- `src/node/`: the same runtime on Node, for `fullstatic/test`, `fullstatic start` and the CLI.
- `src/cli/`: `main.ts` (commands), `project.ts` (loads an app, writes a site), `linuxfile.ts` (parser), `image.ts` (snapshots), `serve.ts`.
- `src/gateway/`: a small C program in the machine that connects Linux to the app. `npm run gateway` compiles it, inside Linux.
- `src/server.ts`, `client.ts`, `terminal.ts`, `auth.ts`, `test.ts`: the public modules. Their comments are the API's documentation in editors.
- `template/`: what `fullstatic init` copies. A leading `_` becomes `.`, `.tmpl` is dropped, and `%NAME%` and `%FULLSTATIC%` are filled in.
- `site/`: the website, in plain HTML, CSS and JavaScript. `stack.js` is the top of the page, `scene.js` and `shaders.js` draw it with WebGL, `engine.js` runs `examples/build-server` in a frame that lies on the top slab, `type.mjs` draws the typeface, `docs.mjs` makes `docs.html` from `docs/`. `build.mjs` builds it.
- `test/`: `node`, `linuxfile`, `budget`, `docs` (links), `build-server` and `robust` (crashes, floods, fork bombs) run on Node. `browser` (also slow and broken networks, and new versions), `sites` and `site` run in Chromium.

## Rules

- Run `npm run build` before tests: they use `dist/`.
- Behaviour must be the same on Node and in the browser. Put it in `src/core/` if at all possible.
- User errors are `new FullstaticError(message, hint)`: what is wrong, then what to do.
- `unkernel` is pinned to an exact version, because snapshots only work with the kernel that made them.
- No response headers may be required. The site must work on GitHub Pages, under a path.
- The name is always written `fullstatic`, in lowercase, also in headings, titles, the logo and at the start of a sentence. Only identifiers such as `FullstaticError` follow the rules of the language.
- When the API changes, update `docs/`, `template/AGENTS.md` and `llms.txt`.
- The website shows code and results of `examples/build-server`, and `site/snippets.js` has the short samples. `test/site.test.mjs` runs them.

## Traps

- The service worker is stopped by the browser whenever it is idle, and restarted without its state. It must be able to ask the page for a new channel at any time.
- `Response` drops `Set-Cookie` in browsers. `web-types.ts` keeps it.
- A new service worker only starts when the old one has nothing left to do, and Chromium forgets about it when a request comes in at that moment. `change()` in `page.ts` makes the tab quiet first. An answer that never settles holds every later version back.
- Linux can wait for memory for ever instead of ending a program. `guard()` in the gateway notices.
- Unmount everything before taking a snapshot.
- Alpine's shell asks the terminal where the cursor is, and drops keys that follow a short answer. `src/terminal.ts` sends a long one.
- Playwright's `waitForFunction` takes the promise of an async function for `true`. Loop inside `evaluate` instead.
- In a base path such as `/repo/`, root-relative URLs from scripts are fixed by `bridge.ts`. Check any new kind of navigation there.
