import type { Linux } from "./linux.ts";

export interface TerminalOptions {
  /** What runs in it. Default: a login shell. */
  command?: string;
  cwd?: string;
  env?: Record<string, string>;
}
interface Session {
  pty: any;
  parts: Uint8Array[];
  from: number;
  to: number;
  exit?: number;
  viewers: Set<{ at: number }>;
  wake: Set<() => void>;
  timer?: any
}

const KEEP = 1 << 18, AHEAD = 1 << 20, IDLE = 60_000;

/**
 * Programs on terminals, over plain HTTP: a POST starts one, a GET streams what
 * it prints from any point on, and more POSTs carry what is typed. A page that
 * loses the stream, or is reloaded while the app runs on in another tab, comes
 * back and goes on where it was.
 */
export class Terminals {
  #all = new Map<string, Session>();
  constructor(private linux: Linux) {}

  async handle(request: Request, opts: TerminalOptions = {}): Promise<Response> {
    const q = new URL(request.url).searchParams;
    const id = q.get("id");
    const num = (k: string, or: number) => Math.min(1000, Math.max(1, Number(q.get(k)) || or));
    if (!id) {
      if (request.method !== "POST") return Response.json({ error: "A terminal starts with a POST." }, { status: 405 });
      const pty = await this.linux.terminal(num("cols", 80), num("rows", 24), opts), key = crypto.randomUUID();
      const s: Session = { pty, parts: [], from: 0, to: 0, viewers: new Set(), wake: new Set() };
      this.#all.set(key, s); void this.#read(key, s); this.#idle(key, s);
      return Response.json({ id: key });
    }
    const s = this.#all.get(id);
    if (!s) return new Response(null, { status: 204 }); // It has ended. That is no error, and browsers would log a 404 as one.
    if (request.method === "GET") return this.#view(id, s, Number(q.get("from")) || 0);
    if (request.method === "DELETE") { this.#end(id, s); return Response.json({}); }
    if (q.has("cols")) s.pty.resize(num("cols", 80), num("rows", 24));
    const typed = new Uint8Array(await request.arrayBuffer());
    if (typed.length && s.exit === undefined) await s.pty.write(typed);
    return Response.json({});
  }

  async #read(id: string, s: Session) {
    const r = s.pty.output.getReader();
    try {
      for (;;) {
        const { done, value } = await r.read();
        if (done) break;
        s.parts.push(value.slice()); s.to += value.length;
        while (s.to - s.from - s.parts[0]!.length > KEEP) s.from += s.parts.shift()!.length;
        this.#wake(s);
        // A program that prints faster than its page can show waits for the page, as it would for a real terminal.
        while (s.viewers.size && s.to - Math.max(...[...s.viewers].map((v) => v.at)) > AHEAD)
          await new Promise<void>((ok) => s.wake.add(ok));
      }
    } catch { /* the machine has stopped */ }
    s.exit = (await s.pty.ended.catch(() => undefined))?.code ?? 1;
    this.#wake(s); this.#idle(id, s);
  }

  #view(id: string, s: Session, from: number): Response {
    const me = { at: Math.max(from, s.from) };
    s.viewers.add(me); clearTimeout(s.timer);
    const leave = () => { s.viewers.delete(me); this.#wake(s); this.#idle(id, s); };
    const body = new ReadableStream<Uint8Array>({
      pull: async (c) => {
        while (me.at >= s.to && s.exit === undefined) await new Promise<void>((ok) => s.wake.add(ok));
        me.at = Math.max(me.at, s.from);
        let at = s.from;
        for (const p of s.parts) { if (at + p.length > me.at) c.enqueue(p.slice(Math.max(0, me.at - at))); at += p.length; }
        me.at = s.to; this.#wake(s);
        if (s.exit !== undefined) { c.close(); leave(); }
      },
      cancel: leave,
    });
    // Where the stream starts, so that whoever reads it can count on from there.
    return new Response(
      body,
      {
        headers: {
          "content-type": "application/octet-stream",
          "cache-control": "no-store",
          "x-terminal-from": String(me.at),
          ...(s.exit !== undefined ? { "x-terminal-exit": String(s.exit) } : {}),
        },
      }
    );
  }

  #wake(s: Session) { for (const w of s.wake) w(); s.wake.clear(); }
  /** Nobody looks at it: give a page that is reloading the time to come back. */
  #idle(id: string, s: Session) {
    clearTimeout(s.timer);
    if (!s.viewers.size) { s.timer = setTimeout(() => this.#end(id, s), IDLE); s.timer.unref?.(); }
  }
  #end(id: string, s: Session) {
    clearTimeout(s.timer);
    this.#all.delete(id);
    if (s.exit === undefined) try { s.pty.kill("HUP"); s.pty.close?.(); } catch { /* it has ended */ }
  }
  close() { for (const [id, s] of this.#all) this.#end(id, s); }
}
