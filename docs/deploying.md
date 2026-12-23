# Deploying

`fullstatic build` writes `dist/`: plain files that need no server code, no special headers and no configuration. It works at the root of a domain and under any path, such as `you.github.io/my-app/`.

## GitHub Pages

Apps made with `fullstatic init` have the workflow already. Turn Pages on once, in the repository's **Settings → Pages → Source: GitHub Actions**, then push to `main`.

By hand, publish the contents of `dist/`, including the files whose names start with a dot. Visitors need HTTPS, which Pages provides.

## Other static hosts

Upload `dist/`. No file in it is larger than 25 MB: a larger Linux image is split into parts, so it fits the limits of hosts such as GitHub Pages and Cloudflare Pages. If the host asks, there is no single-page fallback to set up: `404.html` handles deep links, as it does on GitHub Pages. Hosts that send unknown paths to `index.html` work as well, and so do simple ones that do not support range requests, such as `python3 -m http.server`.

Caching: do not let a CDN keep `fullstatic-sw.js`, `index.html` or `404.html` for long, because they are how visitors find a new version. The files in `_fullstatic/` have their version in the address, so they can be cached for as long as you like.

Content security policies must allow WebAssembly and workers: `script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'; worker-src 'self' blob:; connect-src 'self' blob:`.

## New versions

Publish the new files. Visitors who open the site get the new version at once. A page that is already in use is never interrupted: it changes on the next visit or reload. Their data stays, and new [migrations](server.md#sql) run on it. A visitor who comes back after a year goes through all the migrations they missed.

Only what has changed is downloaded. Linux is saved anew when it is built, so keep `.fullstatic/cache` between builds, as the starter app's workflow does. Then a change to your app does not make anyone download Linux again.

## Your own server

When everyone should share one database, run the same app on a machine you control:

```sh
npx fullstatic start --port 8080 --data /var/lib/my-app
```

The code does not change. Requests come over the network instead of from the tab, the tooling API is off, and server errors no longer show their details.

- Put a reverse proxy with HTTPS in front of it, with limits on body size and request rate, and set `secure: true` in `createAuth`.
- Run one process per data directory.
- Back up the data directory, or use SQLite's own tools on `app.db`.
- `sh` runs in the same virtual machine as in a browser, not on your server.

## Moving data

The inspector's **Files** tab exports everything, the database and the files, as one `.fullstatic` file, and imports one. That moves a visitor's data to another browser. `fullstatic import file.fullstatic` loads it on Node, where you can look at it with `fullstatic sql`.
