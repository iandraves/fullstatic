# Linuxfile

A `Linuxfile` next to `server.js` gives the app a Linux machine. If you have written a Dockerfile, you know it already.

```dockerfile
FROM alpine
RUN apk add --no-cache python3 git
WORKDIR /app
COPY jobs/ .
ENV LANG=C.UTF-8
```

| Instruction | |
| --- | --- |
| `FROM alpine` | The only base for now. |
| `RUN command` | Runs in a shell while you build. The network is available. |
| `COPY from… to` | Copies files or directories from your project. |
| `WORKDIR dir` | Where commands run, here and in `sh`. |
| `ENV NAME=value` | For later steps and for `sh`. |
| `USER name` | For later steps and for `sh`. The default is root. |
| `CMD command` | A program that is already running when the machine resumes. |
| `EXPOSE port` | The port `CMD` listens on. The build waits until it answers. |
| `HEALTHCHECK CMD command` | The build also waits until this command succeeds. Use it to warm the program up. |
| `MEMORY 512` | Megabytes, from 64 to 2032. The default is 256. What you install and write outside of `/data` has to fit into half of it. |

Lines can continue with `\`, and `#` starts a comment. Volumes, stages and other bases are not supported; the build names the line if you use one.

## Built once, resumed everywhere

The build starts the machine on your computer, runs the steps, and saves the *running* machine: its memory, its disk and its processes. Browsers resume it from there. So a server that takes seconds to start costs a visitor nothing:

```dockerfile
COPY app/ /app/
CMD python3 -m http.server 8000 -d /app   # already listening when the machine resumes
EXPOSE 8000
```

`HEALTHCHECK` can do more than check. Its command runs before the machine is saved, so what it warms up stays warm.

Programs in a terminal can be saved running as well. Start them in `tmux`, and have the terminal of the page [join them](server.md#terminal):

```dockerfile
RUN apk add --no-cache tmux
CMD tmux new-session -s main -x 120 -y 36 -d opencode && sleep infinity
HEALTHCHECK CMD tmux capture-pane -p -t main | grep -q commands
```

```js
terminal(request, { command: "tmux new-session -A -s main opencode" })
```

The [opencode example](https://github.com/iandraves/fullstatic/tree/main/examples/opencode) does this. opencode takes half a minute to start in a browser, and is on the screen in three seconds.

Before you publish a program that is saved running, look at what it does when nobody uses it: `npx fullstatic sh top`. What keeps working there works in every visitor's browser, and makes the download larger.

Do slow preparation in a `RUN` step too, such as compiling Python files with `python3 -m compileall`.

Each step is cached in `.fullstatic/cache`, and a build only repeats what comes after the first change.

What the steps leave in memory is part of the download. Use `--no-cache` with `apk add`, and delete what you do not need in the same step. A bare Alpine is about 13 MB, Python makes it 30 MB, and ImageMagick with Ghostscript and fonts 60 MB. The build prints the size.

**Images and PDFs.** ImageMagick needs a package for each format, a font to write text, and Ghostscript to read PDFs:

```dockerfile
RUN apk add --no-cache imagemagick imagemagick-jpeg imagemagick-webp imagemagick-pdf ghostscript font-dejavu
MEMORY 512
```

Photos of phones have 12 megapixels and more, which take about 100 MB each while ImageMagick works on them, so give the machine 512 MB.

## An app with only a Linuxfile

Without a `server.js`, requests go to the port in `EXPOSE`. An existing server in any language works, at Linux speed: slower than a `server.js`, and visitors wait for the whole machine to download.

## What runs in it

Alpine's packages, unchanged. We have tried these, and the size is what a visitor downloads once:

| Packages | Size |
| --- | ---: |
| `valkey` (Redis) · `php84` · `nginx` · `ruby` | 16 to 21 MB |
| `imagemagick` with JPEG and WebP | 25 MB |
| `typst` · `python3` | 30 MB |
| `postgresql17` · `nodejs` | 37 to 41 MB |
| `tesseract-ocr` · `ffmpeg` · `py3-pandas` | 51 to 65 MB |
| `gcc` · `openjdk21-jre-headless` | 78 to 81 MB |
| `go` · `rust`, with `MEMORY 2032` | 134 to 215 MB |

Compilers work, but large ones are slow: the first `go run` takes minutes. Compile on your computer instead, for Linux on ARM (`GOOS=linux GOARCH=arm64`), and `COPY` the program.

PostgreSQL, for example, is running before the visitor's first query:

```dockerfile
FROM alpine
RUN apk add --no-cache postgresql17 postgresql17-client
RUN mkdir -p /run/postgresql /pg && chown postgres /run/postgresql /pg && su postgres -c "initdb -D /pg"
CMD su postgres -c "postgres -D /pg"
HEALTHCHECK CMD su postgres -c "psql -c 'select 1'"
MEMORY 512
```

```js
await sh`psql -U postgres --csv -c ${"select version()"}`.text();
```

It starts over on every visit, because `/pg` is not in `/data`. Data that has to stay belongs in [`sql`](server.md#sql) or [`files`](server.md#files).

## What is kept

`/data` is kept between visits and shared with the server. Everything else in the machine starts from the saved state each time, as a container does.

If the machine crashes, for example because it runs out of memory, the command that was running fails, and the next one starts the machine again.

SQLite databases in `/data` work in the default journal mode. For a write-ahead log, set `pragma locking_mode = exclusive` first, because programs cannot share memory through `/data`.

## Your server, from Linux

Programs reach the app's own server at `http://app`:

```sh
curl http://app/api/notes
```

That is also the way to give one program access to one site: let it call `http://app/…`, and send the request on with `fetch()` in `server.js`. The [build server example](https://github.com/iandraves/fullstatic/tree/main/examples/build-server/agents.js) does that: it adds an API key that Linux never sees, and gets programs from npm while the page is open.

## Network

While you build, Linux can reach the internet. In the browser it cannot, because browsers do not let pages open network connections of their own. If your app needs it, run a [Wisp](https://github.com/MercuryWorkshop/wisp-protocol) proxy and put its address in [fullstatic.json](cli.md#fullstaticjson) as `"wisp": "wss://…"`. The proxy sees that traffic and pays for it. This setting is passed to the engine as it is, and fullstatic's tests do not cover it yet. For HTTP requests to sites that allow them, use `fetch()` in `server.js` instead; it needs no proxy.

## Architecture

The machine is 64-bit ARM (`aarch64`), with one processor. Alpine uses musl instead of glibc, so prebuilt binaries for other distributions may not run. `node`, `bun`, `uv`, `claude` and `opencode` are downloaded when they are first used, so call them once in a `RUN` step.

Compilers work, and are slow: `go build` takes more than a minute the first time.
