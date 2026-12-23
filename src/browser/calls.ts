import { AHEAD, type FromServer, type ToServer, type WireRequest } from "./protocol.ts";

interface Pending {
  req: WireRequest;
  resolve: (r: Response) => void;
  stream?: ReadableStreamDefaultController<Uint8Array>;
  /** Chunks of the answer that came, and how many the app may have sent. */
  got: number;
  allowed?: number;
  /** Browsers forget a signal that nobody holds, also when somebody listens to it. */
  signal: AbortSignal
}
/** The part of a MessagePort that is needed here. Tabs without a service worker have one that goes through another tab. */
export interface Port { postMessage(m: ToServer): void; onmessage: ((e: MessageEvent<FromServer>) => void) | null }

/**
 * Requests to the app's server, on the other end of a port. The service worker has one of these for each app. Where
 * the browser refuses service workers, every page has its own.
 */
export class Calls {
  #pending = new Map<number, Pending>();
  #port?: Port; #portId = ""; #waiting: (() => void)[] = []; #nextId = 1;
  constructor(readonly on: {
    /** There is no port: ask for one, or wait until one comes. */
    missing?(): Promise<void>;
    /** The list of deployed apps has changed. */
    sites?(): void
  } = {}) {}

  connect(p: Port, id: string) {
    const replaced = this.#port && this.#portId !== id;
    this.#port = p; this.#portId = id;
    p.onmessage = (e) => this.#receive(e.data);
    if (replaced) {
      // The tab that ran the app is gone and this is its successor. Requests that
      // cannot have changed anything run again; the page decides about the others.
      for (const [rid, q] of [...this.#pending]) {
        if (q.stream) { try { q.stream.close(); } catch { /* cancelled */ } this.#pending.delete(rid); }
        else if (q.req.method === "GET" || q.req.method === "HEAD") p.postMessage(q.req);
        else { this.#pending.delete(rid); q.resolve(new Response("The app restarted during this request.", { status: 503 })); }
      }
    }
    this.#waiting.splice(0).forEach((f) => f());
  }

  /** End what is open. Event streams connect again by themselves. */
  end(answer: () => Response) {
    for (const [id, q] of this.#pending) {
      this.#port?.postMessage({ t: "abort", id });
      if (q.stream) { try { q.stream.close(); } catch { /* cancelled */ } }
      else q.resolve(answer());
    }
    this.#pending.clear();
    this.#waiting.splice(0).forEach((f) => f());
  }

  async tell(m: ToServer) { (await this.#server())?.postMessage(m); }

  /** Resolves with nothing when the app went away before it could be asked. */
  async send(ask: Omit<WireRequest, "t" | "id">, signal: AbortSignal): Promise<Response | undefined> {
    const p = await this.#server();
    if (!p) return;
    const id = this.#nextId++, req: WireRequest = { t: "req", id, ...ask };
    return new Promise<Response>((resolve) => {
      this.#pending.set(id, { req, resolve, signal, got: 0 });
      const abort = () => {
        const q = this.#pending.get(id);
        if (!this.#pending.delete(id)) return;
        this.#port?.postMessage({ t: "abort", id });
        try { q?.stream?.error(signal.reason); } catch { /* it has ended */ }
        resolve(Response.error()); // nobody waits for it, except the browser, before it lets a service worker go
      };
      if (signal.aborted) return abort();
      signal.addEventListener("abort", abort);
      p.postMessage(req); // the body is copied, not moved, so that a GET can be sent again
    });
  }

  #receive(m: FromServer) {
    if (m.t === "sites") { this.on.sites?.(); return; }
    const q = this.#pending.get(m.id);
    if (!q) return;
    if (m.t === "res") {
      let body: any = m.body;
      if (m.stream) {
        q.allowed = AHEAD;
        body = new ReadableStream<Uint8Array>({
          start: (c) => { q.stream = c; },
          // Allow as many more as there is room for, a few at a time.
          pull: (c) => {
            const more = q.allowed! - q.got > AHEAD / 2 ? 0 : q.got + c.desiredSize! - q.allowed!;
            if (more > 0) { q.allowed! += more; this.#port?.postMessage({ t: "more", id: m.id, chunks: more }); }
          },
          cancel: () => { this.#pending.delete(m.id); this.#port?.postMessage({ t: "abort", id: m.id }); },
        }, { highWaterMark: AHEAD });
      } else this.#pending.delete(m.id);
      q.resolve(new Response([204, 205, 304].includes(m.status) ? null : body, { status: m.status, headers: m.headers }));
    } else if (m.t === "chunk") { q.got++; try { q.stream?.enqueue(m.data); } catch { /* cancelled */ } }
    else if (m.t === "end") { this.#pending.delete(m.id); try { q.stream?.close(); } catch { /* cancelled */ } }
    else {
      this.#pending.delete(m.id);
      if (q.stream) q.stream.error(new Error(m.message));
      else q.resolve(new Response(m.message, { status: 502 }));
    }
  }

  async #server(): Promise<Port | undefined> {
    if (this.#port) return this.#port;
    const got = new Promise<void>((r) => this.#waiting.push(r));
    await this.on.missing?.();
    await got;
    return this.#port;
  }
}
