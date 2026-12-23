# Security and limits

Read this before you decide whether fullstatic fits.

## Who is protected from whom

**The visitor's data is protected from you and from everyone else.** It never leaves their device unless your code sends it somewhere. There is no server to breach.

**Your app is not protected from the visitor.** They run it, so they can read its code, open its database, change any row and act as any role. The inspector and `/__fullstatic/` make that easy, and hiding them would not prevent it. This is true of any software that runs on someone's own computer.

So, in a browser build:

- Never include API keys, passwords, private datasets or anything else a visitor should not see. This includes files in `data/`, `migrations/` and the Linuxfile's image.
- Roles and the audit log organise the work of the people who share the device or the demo. They do not enforce rules against the device's owner.
- Do not trust results from a visitor's browser in a system of yours without checking them again.

When rules must hold against users, as in a real company's approvals, run the app with `fullstatic start`. The same permission checks then run on a machine you control, and they are enforced.

**Other things on the same origin.** Browsers separate sites by origin, and `you.github.io/a/` and `you.github.io/b/` have the same one. Pages in any of your repositories can read the storage of the others. Do not host code you do not trust next to an app with real data. A custom domain gives an app an origin of its own.

**Cross-site scripting** matters as much as in any web app, and more: a script injected into your page can use `/__fullstatic/` to read the whole database. Escape what users enter. Do not show untrusted HTML.

**Linux** runs inside WebAssembly, inside the browser's sandbox. Programs in it cannot reach the visitor's files or network. They can reach the app's `/data`, its server at `http://app`, and its database through the `sql` command, so give untrusted code a machine without data you care about.

## Limits

| | |
| --- | --- |
| Shared data | None between visitors or devices. Export and import the data, sync it yourself, or use `fullstatic start`. |
| Running time | Only while a tab is open. No background jobs, and no incoming webhooks. |
| Storage | What the browser allows, often a share of the free disk space. Users can clear it, and Safari may delete it for sites that are not visited for a week. Offer an export for data that matters. |
| `/data` | Held in memory while the app is open. Keep it well below a gigabyte. |
| WebSockets | Do not reach the server. Use [events](server.md#publish-and-subscribe) and `fetch`. |
| Outgoing requests | `fetch()` in `server.js` follows the browser's cross-origin rules. Linux has no network without a [proxy](linuxfile.md#network). |
| Linux speed | 6 to 24 times slower than native for pure computation. One processor. |
| Linux memory | About 200 MB while the machine is running. `MEMORY` can give it up to 2032. |
| Linux software | Alpine packages for `aarch64`. No Docker images, no nested containers, no graphics. |
| First download | About 500 KB for the app, plus 13 MB or more if there is a Linuxfile (30 MB with Python): in the background, or at the first use on weak devices and slow connections. |
| Search engines | See a page that needs JavaScript. Put public content on ordinary pages. |

## Browsers

| | Server and database | Linux |
| --- | --- | --- |
| Chrome, Edge | Tested in Chromium 149 | 137 and later. Tested in Chromium 149 |
| Firefox | Not tested yet | 153 and later, according to unkernel |
| Safari | Not tested yet | 27 and later, according to unkernel |

In a browser that cannot run Linux, the rest of the app works and `sh` throws an error that explains why. The site has to be served over HTTPS, or from `localhost`.

Where a browser refuses service workers, as some private windows and the browsers inside other programs do, the app runs without one. Then it does not open without a network, `Content-Security-Policy` headers of your server have no effect (a `<meta>` tag does), modules that your server generates cannot be imported, and [`sites`](server.md#sites) cannot give other apps an address.

## Reporting a vulnerability

Please use the repository's **Security → Report a vulnerability** instead of a public issue.
