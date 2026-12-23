# Contributing

You need [Node](https://nodejs.org) 24.20 or newer, and a Chromium for the browser tests.

```sh
npm ci
npm run build                      # builds dist/, which everything below uses
npm run dev examples/code-editor   # an example, in your browser
npm test                           # everything
```

If you have no Chrome or Chromium, run `npx playwright-core install chromium-headless-shell` once, or set `CHROMIUM` to the path of one.

| | |
| --- | --- |
| `npm run test:node` | The runtime, the Linuxfile, the command line and the examples, on Node |
| `npm run test:browser` | The browser runtime, new versions, crashes and recovery, and apps that deploy apps |
| `npm run test:direct` | The browser runtime again, in a browser that refuses service workers |
| `npm run test:site` | The website: Deploy, every layer, offline use and small screens |
| `npm run typecheck` | |
| `npm run site` | Builds the website and serves it as GitHub Pages does |
| `npm run bench` | The numbers in the README |

[AGENTS.md](AGENTS.md) is the map of the code, with its rules and traps. [How it works](docs/how-it-works.md) explains the design.

## Pull requests

- Add a test for a bug you fix. It should fail without the fix.
- Tests that need a browser go in `test/browser.test.mjs`, everything else in `test/node.test.mjs` or, for crashes and floods, `test/robust.test.mjs`.
- When the API changes, update `docs/`, `template/AGENTS.md` and `llms.txt` with it.
- For a larger change, open an issue first, so that nobody works for nothing.

Testing in Firefox, Safari and on real phones is the most useful help right now.

## Name and tagline

The name is always written `fullstatic`, in lowercase, also in headings and at the start of a sentence. Only identifiers such as `FullstaticError` follow the rules of the language. The tagline is "Ship the full stack. Host none of it."

## Releasing

Change the version in `package.json` with `npm version`, then push the tag. The release workflow tests it, and attaches the package that new apps install.

`unkernel` is pinned to an exact version, because it cannot open snapshots made by another one. Builds notice and start again, so nothing needs to be migrated.
