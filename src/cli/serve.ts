import { closeSync, createReadStream, fstatSync, openSync, readFileSync, statSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { join, normalize } from "node:path";
import { pipeline, Readable } from "node:stream";
import { passes } from "../core/http.ts";
import { FullstaticError } from "../core/types.ts";
import type { App } from "../node/app.ts";
import { staticFile } from "../node/app.ts";
import { typeOf } from "./project.ts";

export async function listen(
  handler: (req: IncomingMessage, res: ServerResponse) => void,
  port: number,
  host: string,
  strict: boolean
): Promise<{
  server: Server;
  port: number
}> {
  for (let p = port; ; p++) {
    const server = createServer(handler);
    try {
      await new Promise<void>((ok, bad) => { server.once("error", bad); server.listen(p, host, ok); });
      return { server, port: p };
    } catch (e: any) {
      if (e.code !== "EADDRINUSE") throw e;
      if (strict || p > port + 20)
        throw new FullstaticError(
          `Port ${p} is already in use.`,
          "Stop the program that uses it, or choose another port with --port."
        );
    }
  }
}

/** Serve a built site as GitHub Pages does: ranges, 404.html, a base path, no special headers. */
export function siteHandler(dir: () => string, base = "/", dev?: {
  clients: Set<ServerResponse>;
  error: () => string | undefined
}) {
  return (req: IncomingMessage, res: ServerResponse) => {
    let path: string;
    try { path = decodeURIComponent(new URL(req.url!, "http://x").pathname); } catch { res.writeHead(400).end(); return; }
    if (dev && path === `${base}__dev`) {
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store" }); res.write("retry: 300\n\n");
      const e = dev.error(); if (e) res.write(`event: error-build\ndata: ${JSON.stringify(e)}\n\n`);
      dev.clients.add(res); req.on("close", () => dev.clients.delete(res)); return;
    }
    if (base !== "/" && path === base.slice(0, -1)) { res.writeHead(301, { location: base }).end(); return; }
    const root = dir();
    let file = path.startsWith(base) ? join(root, normalize(`/${path.slice(base.length)}`)) : "", code = 200;
    if (file && statSync(file, { throwIfNoEntry: false })?.isDirectory()) file = join(file, "index.html");
    // A build may replace the files at any moment. One that is open can be read to its end all the same.
    const open = (f: string) => { try { return openSync(f, "r"); } catch { return; } };
    let fd = file.startsWith(root) ? open(file) : undefined;
    if (fd === undefined && path.startsWith(base)) { code = 404; fd = open(file = join(root, "404.html")); }
    if (fd === undefined) { res.writeHead(404, { "content-type": "text/plain" }).end("Not found"); return; }
    const { size } = fstatSync(fd);
    const send = (range = {}) => {
      if (req.method === "HEAD") { closeSync(fd); res.end(); }
      else pipeline(createReadStream("", { fd, ...range }), res, () => { /* the visitor has left */ });
    };
    const headers: Record<string, string | number> = {
      "content-type": typeOf(file),
      "accept-ranges": "bytes",
      "cache-control": dev
        ? (path.includes("/_fullstatic/") && req.url!.includes("?v=") ? "max-age=3600" : "no-cache")
        : "max-age=600",
    };
    const m = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? "");
    if (m && code === 200) {
      const from = Number(m[1]), to = Math.min(m[2] ? Number(m[2]) : size - 1, size - 1);
      if (from >= size) { closeSync(fd); res.writeHead(416, { "content-range": `bytes */${size}` }).end(); return; }
      res.writeHead(206, { ...headers, "content-range": `bytes ${from}-${to}/${size}`, "content-length": to - from + 1 });
      send({ start: from, end: to }); return;
    }
    res.writeHead(code, { ...headers, "content-length": size });
    send();
  };
}

/** Serve an app that runs on Node to real browsers, over real HTTP. */
export function appHandler(app: App) {
  return async (req: IncomingMessage, res: ServerResponse) => {
    const ac = new AbortController();
    res.on("close", () => ac.abort());
    try {
      const url = new URL(req.url!, `http://${req.headers.host ?? "localhost"}`);
      const file = req.method === "GET" || req.method === "HEAD" ? staticFile(app.project, url.pathname) : undefined;
      if (file) {
        res.writeHead(200, { "content-type": file.type, "content-length": file.body.length, "cache-control": "no-cache" });
        res.end(req.method === "HEAD" ? undefined : file.body);
        return;
      }
      const headers = new Headers();
      for (let i = 0; i < req.rawHeaders.length; i += 2)
        if (!req.rawHeaders[i]!.startsWith(":")) headers.append(req.rawHeaders[i]!, req.rawHeaders[i + 1]!);
      // A profile (fullstatic/client's profileURL) is a separate set of cookies: here, one with a prefix of its own.
      const from = (u?: string | null) => { try {
        return new URL(u ?? "").searchParams.get("__profile");
      } catch { return null; } };
      const profile = from(url.href) ?? from(headers.get("referer"));
      const prefix = profile ? `${profile.replace(/\W/g, "_")}.` : "";
      url.searchParams.delete("__profile");
      if (prefix)
        headers.set(
          "cookie",
          (headers.get("cookie") ?? "").split(/;\s*/).filter((c) => c.startsWith(prefix)).map(
            (c) => c.slice(prefix.length)
          ).join("; ")
        );
      const body = req.method === "GET" || req.method === "HEAD" ? undefined : Readable.toWeb(req) as any;
      const r = await app.runtime.handle(
        new Request(url, { method: req.method, headers, body, duplex: "half", signal: ac.signal } as any)
      );
      const out: Record<string, string | string[]> = {};
      r.headers.forEach((v, k) => { if (k !== "set-cookie" && (passes(k, r) || k === "content-length" && !r.url)) out[k] = v; });
      const cookies = r.headers.getSetCookie(); if (cookies.length) out["set-cookie"] = cookies.map((c) => prefix + c);
      res.writeHead(r.status, out);
      if (r.body && req.method !== "HEAD") { for await (const c of r.body as any) {
        if (!res.write(c)) await new Promise((ok) => { res.once("drain", ok); res.once("close", ok); });
        if (ac.signal.aborted) break;
      } }
      res.end();
    } catch (e) { if (!res.headersSent) res.writeHead(500); res.end(); if (!ac.signal.aborted) console.error(e); }
  };
}

export const readText = (f: string) => readFileSync(f, "utf8");
