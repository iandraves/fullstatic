/** HTTP/1.1 over a stream of bytes: how programs in Linux reach the app's server at http://app. */

export interface Connection {
  readable: ReadableStream<Uint8Array>;
  writable: WritableStream<any>;
  closed?: Promise<unknown>;
  close(): void
}

const enc = new TextEncoder(), dec = new TextDecoder("latin1");
const HOP = /^(connection|keep-alive|transfer-encoding|content-length|upgrade|te|trailer)$/i;

/** A Request whose headers may carry Cookie, Host and Origin, which browsers drop from every Request that a script makes. */
export function makeRequest(url: string, init: { method: string; headers: Headers; body?: any; signal: AbortSignal }): Request {
  const r = new Request(url, init);
  Object.defineProperty(r, "headers", { value: init.headers });
  return r;
}

/**
 * Whether a header of a response goes on to whoever asked. `fetch()` unpacks what it gets, but keeps the header
 * that says it is packed.
 */
export const passes = (name: string, res: Response): boolean => !HOP.test(name) && !(name === "content-encoding" && !!res.url);

export async function serveHttp(conn: Connection, handle: (request: Request) => Promise<Response>): Promise<void> {
  const input = new Input(conn.readable.getReader());
  const out = conn.writable.getWriter();
  const gone = new AbortController();
  conn.closed?.then(() => gone.abort(), () => gone.abort());
  try {
    for (let open = true; open;) {
      const head = await input.head();
      if (head === undefined) break;
      const [first = "", ...lines] = head.split("\r\n");
      const [, method, target, minor] = /^([A-Z]+) (\S+) HTTP\/1\.([01])$/.exec(first) ?? [];
      if (!method) {
        await out.write(enc.encode("HTTP/1.1 400 Bad Request\r\ncontent-length: 0\r\nconnection: close\r\n\r\n"));
        break;
      }
      const headers = new Headers();
      for (const l of lines) {
        const i = l.indexOf(":");
        try { headers.append(l.slice(0, i).trim(), l.slice(i + 1).trim()); } catch { /* not a header */ }
      }
      const wants = headers.get("connection") ?? "";
      const length = Number(headers.get("content-length") ?? 0);
      const chunked = /chunked/i.test(headers.get("transfer-encoding") ?? "");
      open = minor === "1" ? !/close/i.test(wants) : /keep-alive/i.test(wants);
      if (/100-continue/i.test(headers.get("expect") ?? "")) await out.write(enc.encode("HTTP/1.1 100 Continue\r\n\r\n"));
      const body = chunked ? await input.chunked() : length ? await input.take(length) : undefined;
      for (const h of ["connection", "keep-alive", "transfer-encoding", "expect"]) headers.delete(h);
      const url = new URL(target!, "http://app");
      const res = await handle(
        makeRequest(
          `http://app${url.pathname}${url.search}`,
          { method, headers, body: method === "GET" || method === "HEAD" ? undefined : body, signal: gone.signal }
        )
      );
      const none = res.status === 204 || res.status === 304;
      const empty = none || method === "HEAD" || !res.body;
      const stream = !empty && minor === "1";
      if (!empty && !stream) open = false; // HTTP/1.0 has no chunks: the answer ends with the connection
      let text = `HTTP/1.1 ${res.status} ${res.statusText}\r\n`;
      res.headers.forEach((v, k) => { if (k !== "set-cookie" && passes(k, res)) text += `${k}: ${v}\r\n`; });
      for (const c of res.headers.getSetCookie()) text += `set-cookie: ${c}\r\n`;
      if (stream) text += "transfer-encoding: chunked\r\n"; else if (empty && !none) text += "content-length: 0\r\n";
      await out.write(enc.encode(`${text}connection: ${open ? "keep-alive" : "close"}\r\n\r\n`));
      if (empty) { void res.body?.cancel().catch(() => {}); continue; }
      const reader = res.body!.getReader();
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!stream) await out.write(value);
          else if (value.length) {
            const size = enc.encode(`${value.length.toString(16)}\r\n`);
            const part = new Uint8Array(size.length + value.length + 2);
            part.set(size); part.set(value, size.length); part.set([13, 10], part.length - 2);
            await out.write(part);
          }
        }
        if (stream) await out.write(enc.encode("0\r\n\r\n"));
      } catch (e) { void reader.cancel(e).catch(() => {}); throw e; }
    }
    await out.close();
  } catch { conn.close(); } finally { input.cancel(); }
}

class Input {
  #rest: Uint8Array = new Uint8Array(0);
  constructor(private reader: ReadableStreamDefaultReader<Uint8Array>) {}
  async #more(): Promise<boolean> {
    const { done, value } = await this.reader.read();
    if (done) return false;
    if (!this.#rest.length) { this.#rest = value; return true; }
    const b = new Uint8Array(this.#rest.length + value.length);
    b.set(this.#rest);
    b.set(value, this.#rest.length);
    this.#rest = b;
    return true;
  }
  /** Text up to `end`, or undefined at the end of the input. */
  async #until(end: string, limit: number): Promise<string | undefined> {
    for (;;) {
      const text = dec.decode(this.#rest.subarray(0, limit)), i = text.indexOf(end);
      if (i >= 0) { this.#rest = this.#rest.subarray(i + end.length); return text.slice(0, i); }
      if (this.#rest.length >= limit) throw new Error("too long");
      if (!await this.#more()) return;
    }
  }
  head() { return this.#until("\r\n\r\n", 1 << 16); }
  async take(length: number): Promise<Uint8Array> {
    const out = new Uint8Array(length);
    for (let at = 0; at < length;) {
      if (!this.#rest.length && !await this.#more()) throw new Error("cut off");
      const part = this.#rest.subarray(0, length - at);
      out.set(part, at); at += part.length; this.#rest = this.#rest.subarray(part.length);
    }
    return out;
  }
  async chunked(): Promise<Uint8Array> {
    const parts: Uint8Array[] = [];
    for (;;) {
      const size = parseInt(await this.#until("\r\n", 1024) ?? "", 16);
      if (!(size >= 0)) throw new Error("not a chunk");
      if (!size) { while (await this.#until("\r\n", 1 << 16)); break; }
      parts.push(await this.take(size)); await this.take(2);
    }
    return new Uint8Array(await new Blob(parts as BlobPart[]).arrayBuffer());
  }
  cancel() { void this.reader.cancel().catch(() => {}); }
}
