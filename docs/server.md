# Server API

`server.js` (or `server.ts`) exports a `fetch` function that takes a [Request](https://developer.mozilla.org/docs/Web/API/Request) and returns a [Response](https://developer.mozilla.org/docs/Web/API/Response):

```js
export default {
  fetch(request) { return new Response("Hello"); },
};
```

TypeScript is compiled, but nothing checks the types: run `npx -p typescript tsc --noEmit` for that. HTML pages get one small script from the site itself, so a content security policy of yours has to allow `script-src 'self'`.

Anything with a `fetch(request)` method can be the default export, which is how routers such as Hono are used on other platforms. You can split it into files that import each other, and import npm packages that run in a browser. Node's built-in modules are not available, and the build says so if you import one.

Files in `public/` are served first. `/about` finds `about`, `about.html` or `about/index.html`. Everything else goes to your server.

Downloads work as on any site: `<a href="/api/report.csv" download>`, or an answer with `content-disposition: attachment`. If `fetch` throws, the answer has status 500 and is plain text, not JSON: the error while you develop, `Internal Server Error` for visitors.

- [`sql`](#sql) · [`files`](#files) · [`sh` and `linux`](#sh-and-linux) · [`terminal`](#terminal) · [`publish` and `subscribe`](#publish-and-subscribe) · [`every`](#every) · [`sites`](#sites)
- [Accounts: `fullstatic/auth`](#accounts-fullstaticauth)
- [In pages: `fullstatic/client`](#in-pages-fullstaticclient)
- [Tests: `fullstatic/test`](#tests-fullstatictest)

## `sql`

SQLite. Values are always sent as parameters, so a query cannot be injected into. Queries are **synchronous**: there is nothing to await.

```js
import { sql } from "fullstatic/server";

const users = sql`select * from users where age > ${18}`;        // an array of rows
const user = sql.one`select * from users where id = ${id}`;      // the first row, or undefined
const total = sql.value`select count(*) from users`;             // the first column of the first row
const some = sql`select * from users where id in ${[1, 2, 3]}`;  // an array becomes a list
const [added] = sql`insert into users (name) values (${name}) returning *`;
```

| | |
| --- | --- |
| `sql.tx(fn)` | Runs `fn` in a transaction. If it throws, everything in it is undone. It must not be async. Calls can nest. |
| `sql.query(text, params)` | A query in a string, with `?` parameters. One statement. |
| `sql.exec(script)` | Several statements, without parameters. |
| `sql.raw(text)` | Puts text into a query as it is. Never pass user input to it. |
| `sql.changes` | How many rows the last insert, update or delete changed. |

Dates are stored as ISO text, booleans as 0 and 1, `Uint8Array` as a blob. Store other objects with `JSON.stringify`. Integers beyond 2^53 come back as a `BigInt`. Rows are objects, so give two columns with the same name different ones: `select a.id, b.id as b_id`. A backslash in a query is written twice, as in any template string: `` like ${text} escape '\\' ``. In TypeScript, give the row type: `` sql<User>`select * from users` ``.

**Migrations.** Files in `migrations/` run once each, in name order, before the server starts. Each one runs in a transaction. When you publish a new version, every visitor's database is migrated on their next visit, so never edit a file that has shipped. Add another one.

**Many writes?** Put them in one `sql.tx`. That is about 60 times faster than committing one by one.

## `files`

The `/data` directory. The server and Linux see the same files, and they are kept between visits.

```js
import { files } from "fullstatic/server";

files.write("reports/may.json", { total: 42 });  // text, bytes, or an object as JSON
files.append("log.txt", "one more line\n");
files.text("reports/may.json");
files.json("reports/may.json");
files.read("photo.jpg");                         // Uint8Array
files.list("reports");                           // names; { recursive: true } gives every path under it
files.exists("x"); files.delete("reports");
files.stat("x");                                 // { type, size, modified }
const stop = files.watch((path) => {});          // also when a Linux program made the change
```

Paths are relative to `/data`. Reading a file that does not exist throws an error with the code `ENOENT`. `files.flush()` writes changes to disk at once instead of a moment later.

Files in your project's `data/` directory are what a new app starts with. The whole volume is held in memory while the app is open, so it suits megabytes, not gigabytes.

## `sh` and `linux`

Runs a shell command in the app's Linux. This needs a [Linuxfile](linuxfile.md).

```js
import { sh } from "fullstatic/server";

const { stdout, stderr, exitCode } = await sh`git -C /data/repo status`;
const version = await sh`python3 --version`.text();
const data = await sh`python3 analyse.py ${userInput}`.json();   // values are quoted for you
for await (const line of sh`make -C /data/project`.lines()) {}   // as it is printed
const small = await sh`magick - -resize 800 webp:-`.input(photo).bytes();   // a Uint8Array
return new Response(sh`tar c -C /data .`.stream());              // sent while it runs
```

`.lines()` and `.stream()` wait for the reader: a command that prints faster than you read is held back, and it is stopped when you leave the loop or the visitor goes away. Otherwise, a command may print up to 64 MB.

A command that fails throws a `ShellError`, with the output in `error.result`. Add `.nothrow()` to get the result instead. The other options chain in the same way: `.cwd("/srv")`, `.env({ KEY: "value" })`, `.input(textOrBytes)` (also an `ArrayBuffer`, as from `request.arrayBuffer()`), `.signal(abortSignal)`.

The machine resumes shortly after the page has loaded, or at the first command if that comes sooner. On weak devices and slow connections it waits for the first command. `linux.start()` does it now, `linux.stop()` frees its memory (about 200 MB), `linux.state` tells how far it is, and `linux.fetch("/path", { port: 8000 })` sends a request to a server that listens inside Linux.

**From Linux back to the app.** Programs in Linux have two extra commands:

```sh
sql "select name from users"          # the app's database; --json for JSON; reads stdin without an argument
publish report '{"ready": true}'      # sends an event to open pages
```

They can also call the server at [`http://app`](linuxfile.md#your-server-from-linux).

## `terminal`

Puts a program from Linux on a page, with colors, the mouse and full-screen programs. The server needs one line:

```js
import { terminal } from "fullstatic/server";

if (pathname === "/api/terminal") return terminal(request, { command: "htop" });   // also cwd and env; default: a shell
```

And the page two:

```ts
import { terminal } from "fullstatic/terminal";

const view = terminal(document.querySelector("#terminal"), "/api/terminal");
```

It fills the element, and follows its size. `view.type("ls\r")` types, `view.focus()` and `view.close()` do what they say, and `view.xterm` is the [xterm.js](https://xtermjs.org) terminal behind it. The third argument takes any option of xterm.js, such as `fontSize` and `theme`, and `fetch`, a function to send its requests with.

The program belongs to the server, not to the page. If the page is reloaded while another tab keeps the app open, it goes on where it was. When nobody looks at it for a minute, it is stopped.

## `publish` and `subscribe`

Live updates, to every open tab.

```js
if (pathname === "/api/events") {
  const { id } = await auth.require(request);
  return subscribe(["order", "report"], {
    filter: async (topic, data) => data.owner === id || auth.can(await auth.user(request), "orders:read-all"),
  });
}
publish("order", { id: 7, status: "paid" });
```

Events reach the pages of this site in the visitor's own browser. They reach other people only when the app runs on a server with `fullstatic start`.

In the page, `listen("/api/events", { order: (o) => {} })` from `fullstatic/client`, or a plain `EventSource`. The filter runs for every event and may be async. An event passes only if the filter gives `true`; if it throws, nothing is sent. Look the user up inside the filter, as above, and a changed role applies to streams that are already open.

These are [server-sent events](https://developer.mozilla.org/docs/Web/API/Server-sent_events). WebSockets do not reach a server in the browser, so use events for one direction and `fetch` for the other.

## `every`

```js
const stop = every("5 minutes", () => sql`delete from sessions where expires < ${Date.now()}`);
```

Runs while the app is open, for the first time after one interval. It never overlaps itself. There is no server to run it when no tab is open, so do catch-up work when the server starts.

## `sites`

Deploys other apps from this one, for example apps that an agent has written. Each gets an address below this one, and a server, a database and versions of its own.

```js
import { sites } from "fullstatic/server";

const { url } = await sites.deploy("shop", {
  "server.js": "export default { fetch: () => new Response('Hello') };",
  "public/index.html": "<h1>Shop</h1>",
}, { note: "First version" });
```

| | |
| --- | --- |
| `deploy(name, files, { note, onLog })` | Checks the files, and makes them the live version. If they do not work, it throws, and the old version stays. |
| `list()` | The apps, with their addresses. |
| `versions(name)` | Every version that is kept, newest first. |
| `files(name, version)` | The files of a version. The default is the live one. |
| `rollback(name, version)` | Makes an earlier version live again. The data stays. |
| `remove(name)` | Deletes the app, its versions and its data. |

Only in browsers, and only for this visitor. The apps share the host's origin, so [do not deploy code that you do not trust](security-and-limits.md#who-is-protected-from-whom) next to data that matters.

## Accounts: `fullstatic/auth`

Accounts, sessions, roles and an audit log, in three tables of your database: `users`, `sessions` and `audit`.

```js
import { createAuth } from "fullstatic/auth";

const auth = createAuth({
  roles: {
    admin: ["*"],
    manager: ["orders:*"],
    employee: ["orders:create"],       // the last one is what new accounts get
  },
});

export default {
  fetch: auth.guard(async (request) => {
    const { pathname } = new URL(request.url);
    if (pathname === "/api/sign-in") {
      const { email, password } = await request.json();
      const { user, cookie } = await auth.signIn(email, password);
      return Response.json(user, { headers: { "set-cookie": cookie } });
    }
    const user = await auth.require(request, "orders:approve", 42);
    if (ownerOf(42) === user.id) auth.deny(user, "orders:approve", 42, "You cannot approve your own order.");
    return Response.json({ ok: true });
  }),
};
```

| | |
| --- | --- |
| `signUp({ email, password, name, role })` | Creates an account. Passwords have 8 characters or more. Never pass a `role` that came from the request. |
| `signIn(email, password)` | Returns `{ user, cookie }`. A wrong password is an error that `guard` turns into a 401. |
| `startSession(user)` | A cookie for someone you identified in another way. |
| `signOut(request)` | Ends the session. Returns the cookie that clears it. |
| `user(request)` | The signed-in user, or null. |
| `require(request, permission, target)` | The user, or an error that `guard` turns into a 401 or 403. |
| `can(user, permission)` | True or false. |
| `deny(user, action, target, reason)` | Refuses with a 403, and records it. For rules that depend on the data. |
| `setRole(userId, role)` | Applies to open sessions at once. |
| `log(user, action, target)` | Adds a line to the audit log. Refusals and sign-ins are added for you. |
| `guard(handler)` | Turns the errors above into responses. |

Options: `defaultRole`, `sessionDays` (30), `cookie` (the cookie's name), `secure` (turn it on when `fullstatic start` runs behind HTTPS), and `onLog`.

**The first admin.** Give the role to the first account: `signUp({ email, password, role: sql.value`select count(*) from users` ? undefined : "admin" })`. Do not write a password into the app: every visitor can read it. If the app has fixed accounts, let the first visit choose the passwords:

```js
if (pathname === "/api/set-up" && !sql.value`select count(*) from users`) {
  const { owner, viewer } = await request.json();   // two passwords
  await auth.signUp({ email: "owner@app", password: owner, role: "owner" });
  await auth.signUp({ email: "viewer@app", password: viewer, role: "viewer" });
}
```

The cookie signs in every tab, but a tab that shows the sign-in form does not hear of it by itself. Tell it with a [BroadcastChannel](https://developer.mozilla.org/docs/Web/API/BroadcastChannel).

**The tables.** `users`: `id`, `email`, `name`, `role`, `password`, `created_at` (text). `audit`: `id`, `at` (milliseconds since 1970), `user_id`, `action`, `target`, `allowed` (0 or 1), `detail`. Your own tables can reference `users(id)`; foreign keys are enforced.

Passwords are hashed with PBKDF2-SHA512 and 210,000 rounds. Session tokens are stored as hashes. What roles can and cannot protect in a browser is explained in [Security and limits](security-and-limits.md).

## In pages: `fullstatic/client`

Import it in any module script in `public/`, also in one that is written in the HTML page itself:

```html
<script type="module">
  import { listen } from "fullstatic/client";
  listen("/api/events", { note: console.log });
</script>
```

Scripts that import packages are bundled, and `.ts`, `.tsx` and `.jsx` files are compiled. Link those as `.js`.

| | |
| --- | --- |
| `listen(url, { topic: fn })` | Follows events. Returns the function that stops it. |
| `profileURL(path, name)` | The URL of a page with cookies of its own, so that several signed-in users can be shown side by side in iframes. |
| `toggleInspector(tab)` | Opens the inspector. |
| `restartServer()` | Stops the server as a crash would, even in an endless query, and starts it again. Requests that were running are answered with a 503. What was committed is kept. |
| `inBrowser` | False when the app is served by `fullstatic start`. |

## Tests: `fullstatic/test`

Runs the whole app on Node, Linux included. Use any test runner.

```js
import { createApp } from "fullstatic/test";

const app = await createApp();                       // or createApp("path/to/app")
const maya = app.as("maya"), theo = app.as("theo");  // cookies of their own
await maya.fetch("/api/sign-in", { method: "POST", body: JSON.stringify({ email, password }) });
app.sql`select * from audit`;                        // look behind the scenes
const { stdout, exitCode } = await app.sh("ls /data"); app.files.list();
const live = await maya.events("/api/events");       // follow live updates
await live.next();                                   // { topic, data }, or an error after 2 seconds
await live.all();                                    // what else has arrived; [] proves that nothing leaked
await app.close();                                   // ends the streams too
```

The database is in memory unless you pass `{ data: "directory" }`.
