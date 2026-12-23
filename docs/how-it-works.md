# How it works

```
 the tab                    service worker             the app (a worker)
┌──────────────────┐       ┌───────────────┐       ┌───────────────────────────┐
│ your pages       │ fetch │ static files  │       │ server.js ── SQLite       │
│ (in a frame)     ├──────►│ or the app?   ├──────►│     │          │          │
│                  │◄──────┤               │◄──────┤     │      disk (OPFS)    │
└──────────────────┘       └───────────────┘       │     │                     │
                                                   │   /data ── Linux (Wasm)   │
                                                   └───────────────────────────┘
```

## Requests

A service worker catches every request the pages make. Static files come from its cache. The rest goes over a message channel to a worker, where your `fetch` function answers. Responses stream, so events and large downloads work. An upload is read into memory first. To the page it is ordinary HTTP: `fetch`, forms, links, redirects, images and cookies behave as usual.

The page you see is a frame inside a small shell. The shell stays while you navigate, so the server keeps running from page to page, and it keeps the address bar in step.

Some browsers refuse service workers, for example those built into other programs. There, a script in each page answers its requests instead: `fetch`, `XMLHttpRequest`, links, forms, pictures and workers go to the same server. A few things need the service worker, and [the limits](security-and-limits.md#browsers) list them.

Pages cannot read cookies set by the server, and browsers do not let a service worker set them. So the app has a cookie jar of its own. Every cookie behaves as if it were `HttpOnly`.

## Two engines

This is the main idea. Most systems that put a server in the browser run Node inside an emulated or reimplemented operating system, so every line of your app pays for the emulation. In fullstatic, **your server is not in the Linux machine**. It is JavaScript, and it runs directly on the browser's JavaScript engine, next to SQLite compiled to WebAssembly. That part is as fast as the browser is.

Linux is there for everything else: Python, git, compilers, shell scripts. It is a [real kernel](https://github.com/pithings/unkernel) compiled to WebAssembly, and it translates the ARM code of ordinary Alpine programs to WebAssembly as they run. System calls and starting programs are quick. Pure computation is 6 to 24 times slower than native in our [benchmark](../bench/run.mjs).

## The machine is never booted

`fullstatic build` starts the machine on your computer, runs the Linuxfile, starts `CMD`, waits for its port, and takes a snapshot of memory. A visitor's browser loads that and carries on from the next instruction. Resuming takes about a quarter of a second for a machine with Python installed, and half of that without. The clock and the random number generator are renewed, so two visitors never share a random sequence.

The snapshot, the kernel and the base system load in the background after your page is up. Visitors who never use Linux do not wait for it. Devices with 4 GB of memory or less, slow connections, and browsers set to save data load it only when something first uses it, because the machine takes about 200 MB of memory.

## Storage

- **The database** is SQLite on the origin's private file system, through [synchronous access handles](https://sqlite.org/wasm/doc/trunk/persistence.md). One worker owns the file, which allows a write-ahead log in exclusive mode, and queries without any locking between processes.
- **`/data`** lives in memory, where the server and Linux both reach it without copying through a disk. Changes are written to a second SQLite database a moment later, in one transaction.
- **Durability.** A crash of the tab or the worker loses nothing that was committed to the database. As with any SQLite in this mode (`synchronous = normal`), losing power can undo the last few transactions, but does not corrupt the file. Files in `/data` are saved in the background, starting within 20 ms, so a crash can lose the last moment of changes, or the last seconds of a very large file. What a program has written with `fsync` is on disk.
- **Persistence.** fullstatic asks the browser to protect the storage from being cleared when the disk is full. If the browser has no such storage, as in some private windows, the app runs in memory and `/__fullstatic/status` says `"persistent": false`.

## Several tabs

One server per site, however many tabs are open. The first tab runs it, holding a lock, and the others reach it through the service worker, or through a broadcast channel where there is none. When that tab closes, another takes over from what is on disk. Live event streams reconnect by themselves.

## Offline

The app is kept as soon as it runs, and then opens and works without a network. Linux is kept too, once its background download has finished. On devices where Linux waits for its first use, it works offline after that use.

Every file is compared with its hash before it is kept, and a download that breaks, stalls or arrives damaged is repeated. The files of Linux have the hash in their name. So an update brings only what has changed, and a visitor who comes while you publish never gets half of the old machine and half of the new one.

## The tooling API

The inspector is built on requests that the app answers itself, under `/__fullstatic/`. They work from the browser console too:

| | |
| --- | --- |
| `GET /__fullstatic/status` | Version, timing, database size, state of Linux |
| `GET /__fullstatic/events` | A live stream of requests, queries, commands and logs |
| `POST /__fullstatic/sql` | `{ "query": "…", "params": [] }` |
| `POST /__fullstatic/sh` | `{ "command": "…" }` |
| `GET /__fullstatic/tables`, `GET /__fullstatic/files` | |
| `GET /__fullstatic/export`, `POST /__fullstatic/import`, `POST /__fullstatic/reset` | The whole app as one file, and back. `reset` erases it |

`fullstatic start` does not serve them.
