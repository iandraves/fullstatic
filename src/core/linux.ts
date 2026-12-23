import type { LinuxImage } from "./types.ts";
import { FullstaticError } from "./types.ts";
import type { Volume } from "./volume.ts";
import { serveHttp, type Connection } from "./http.ts";

/** The part of an unkernel machine fullstatic uses. */
export interface Machine {
  exec(file: string, args: string[], opts?: any): Promise<{
    stdout: string;
    stderr: string;
    exitCode: number | null;
    signal: number | null
  }>;
  spawn(file: string | undefined, args: string[], opts?: any): Promise<any>;
  fetch(url: string, init?: RequestInit): Promise<Response>;
  /** Resolves when the machine has stopped, for whatever reason. */
  readonly exited: Promise<unknown>;
  readonly vsock: {
    listen(port: number): { accept(): Promise<Connection | null> };
    connect(port: number, opts?: { timeout?: number }): Promise<Connection>
  };
  stop(): Promise<unknown>;
}
export type MachineLoader = (opts: {
  mounts: Record<string, any>;
  commands: Record<string, any>;
  received: (bytes: number) => void
}) => Promise<Machine>;

export interface ShellOptions { cwd?: string; env?: Record<string, string>; input?: string | Uint8Array; signal?: AbortSignal }
export interface ShellResult { stdout: string; stderr: string; exitCode: number }

/** Said for exit code 137: the kernel ends a program with signal 9 when the memory is full. */
export const OUT_OF_MEMORY = "Killed, most likely because the machine ran out of memory. MEMORY in the Linuxfile gives it more.";

export class ShellError extends Error {
  constructor(readonly command: string, readonly result: ShellResult) {
    const killed = result.exitCode === 137 ? `${OUT_OF_MEMORY}\n` : "";
    super(`Command failed with exit code ${result.exitCode}: ${command}\n${killed}${(result.stderr || result.stdout).trim().slice(-2000)}`);
    this.name = "ShellError";
  }
}

/** The exit code as a shell gives it: 128 and the number of the signal for a program that a signal ended. */
const exitCodeOf = (code: number | null | undefined, signal?: number | null) => code ?? 128 + (signal ?? 0);

/** Quote a value so that the shell sees it as one word. */
export const quote = (v: unknown): string => {
  const s = String(v);
  return s !== "" && /^[\w@%+=:,./-]+$/.test(s) ? s : `'${s.replaceAll("'", `'\\''`)}'`;
};

/** A command that starts when it is awaited (or read), as in Bun's shell and zx. */
export class ShellCommand implements PromiseLike<ShellResult> {
  #opts: ShellOptions = {};
  #throws = true;
  #promise?: Promise<ShellResult>;
  constructor(private linux: Linux, readonly command: string) {}
  cwd(dir: string) { this.#opts.cwd = dir; return this; }
  env(vars: Record<string, string>) { this.#opts.env = { ...this.#opts.env, ...vars }; return this; }
  /** Text or bytes for the command's standard input. */
  input(data: string | Uint8Array | ArrayBuffer) {
    this.#opts.input = data instanceof ArrayBuffer ? new Uint8Array(data) : data;
    return this;
  }
  signal(signal: AbortSignal) { this.#opts.signal = signal; return this; }
  /** Resolve on a non-zero exit code instead of throwing. */
  nothrow() { this.#throws = false; return this; }
  run(): Promise<ShellResult> {
    return this.#promise ??= this.linux.sh(this.command, this.#opts).then((r) => {
      if (r.exitCode !== 0 && this.#throws) throw new ShellError(this.command, r);
      return r;
    });
  }
  then<A = ShellResult, B = never>(
    ok?: ((r: ShellResult) => A | PromiseLike<A>) | null,
    bad?: ((e: any) => B | PromiseLike<B>) | null
  ): Promise<A | B> {
    return this.run().then(ok, bad);
  }
  catch<B>(bad: (e: any) => B | PromiseLike<B>) { return this.run().catch(bad); }
  /** Standard output, without the final newline. */
  async text(): Promise<string> { return (await this.run()).stdout.replace(/\n$/, ""); }
  async json<T = any>(): Promise<T> { return JSON.parse((await this.run()).stdout); }
  /** Standard output as it is: a picture, an archive. */
  async bytes(): Promise<Uint8Array<ArrayBuffer>> { return new Uint8Array(await new Response(this.stream()).arrayBuffer()); }
  /** Each line of output (stdout and stderr together) as the command prints it. */
  async *lines(): AsyncGenerator<string> {
    const { output, ended, kill } = await this.linux.stream(this.command, this.#opts);
    let rest = "", all = "";
    const dec = new TextDecoder();
    let read = false;
    try {
      for await (const chunk of iterate(output)) {
        const t = dec.decode(chunk, { stream: true });
        rest += t; all = (all + t).slice(-4000);
        const parts = rest.split("\n"); rest = parts.pop()!;
        yield* parts;
      }
      read = true;
    } finally { if (!read) kill(); } // whoever read the lines has stopped: so does the command
    if (rest) yield rest;
    const exitCode = await ended;
    if (exitCode !== 0 && this.#throws) throw new ShellError(this.command, { stdout: "", stderr: all, exitCode });
  }
  /**
   * Standard output as bytes, while the command prints them: `new Response(sh`…`.stream())`.
   * The command waits for its reader, and is stopped when the reader leaves.
   */
  stream(): ReadableStream<Uint8Array> {
    let left = false;
    const running = lazy(async () => {
      const p = await this.linux.stream(this.command, this.#opts, true);
      if (left) p.kill();
      return { ...p, reader: p.output.getReader() };
    });
    return new ReadableStream({
      pull: async (c) => {
        const { reader, ended, errors } = await running();
        const { done, value } = await reader.read();
        if (!done) return c.enqueue(value);
        const exitCode = await ended;
        if (exitCode !== 0 && this.#throws) throw new ShellError(this.command, { stdout: "", stderr: await errors, exitCode });
        c.close();
      },
      cancel: async () => { left = true; if (running.called) (await running()).kill(); },
    }, { highWaterMark: 0 });
  }
}

/** A function that does its work once, at the first call. */
function lazy<T>(work: () => Promise<T>) {
  let result: Promise<T> | undefined;
  const get = () => { get.called = true; return result ??= work(); };
  get.called = false;
  return get;
}
/** The end of what a program says. */
async function tail(s: ReadableStream<Uint8Array> | undefined) {
  const dec = new TextDecoder();
  let all = "";
  try { if (s) for await (const chunk of iterate(s)) all = (all + dec.decode(chunk, { stream: true })).slice(-4000); }
  catch { /* the machine has stopped */ }
  return all;
}

async function* iterate(s: ReadableStream<Uint8Array>) {
  const r = s.getReader();
  try { for (;;) {
    const { done, value } = await r.read();
    if (done) return;
    yield value;
  } } finally { r.cancel().catch(() => {}); }
}

class NeverStarted extends FullstaticError {
  constructor() {
    super("Linux cannot start programs.", "It was restarted, and still cannot. If it runs out of memory, raise MEMORY in the Linuxfile.");
  }
}

const stopped = () => new FullstaticError(
  "Linux stopped while this was running.",
  "The next command starts it again. Files in /data are kept. If it ran out of memory, raise MEMORY in the Linuxfile."
);
/** The exit code of a program that was killed */
const KILLED = 137;

export type LinuxState = "none" | "off" | "starting" | "running" | "failed";

/** The Linux machine: resumed from its snapshot the first time something needs it. */
export class Linux {
  state: LinuxState;
  startMs = 0;
  /** Bytes downloaded so far, of image.download. */
  received = 0;
  error?: Error;
  #machine?: Promise<Machine>; #current?: Machine;
  /** How many commands run, and when to see whether the machine still answers. */
  #working = 0; #checking?: ReturnType<typeof setTimeout>;
  /** The last of the server's changes to /data that Linux has been told about, and the connection that tells it. */
  #told = 0; #telling?: Promise<void>; #control?: { write(b: Uint8Array): Promise<void>; read(): Promise<{ done: boolean }> };

  constructor(
    readonly image: LinuxImage | null,
    private load: MachineLoader | null,
    private volume: Volume,
    private commands: Record<string, any>,
    private onState: (state: LinuxState, ms: number) => void,
    private onCommand: (cmd: string, exitCode: number | null, ms: number) => void,
    /** Answers programs that ask http://app. */
    private onRequest: (request: Request) => Promise<Response>,
  ) { this.state = image && load ? "off" : "none"; }

  start(): Promise<Machine> {
    if (!this.image || !this.load) {
      return Promise.reject(
        new FullstaticError(
          "This app has no Linux machine.",
          "Add a Linuxfile next to server.js. `FROM alpine` on its own is enough."
        )
      );
    }
    if (this.#machine) return this.#machine;
    const starting: Promise<Machine> = (async () => {
      const t = performance.now();
      this.state = "starting"; this.received = 0; this.onState("starting", 0);
      try {
        const m = await this.load!({ mounts: {
          "/data": { fs: this.volume, inodes: "path" },
        }, commands: this.commands, received: (n) => {
          this.received += n;
        } });
        // The first exec waits for the mounts, so "running" means ready to use.
        await m.exec("true", [], { user: "root" });
        this.#told = this.volume.changes;
        this.volume.onChange = () => { if (!this.#telling) void this.#tell(m).catch(() => {}); };
        void this.#serve(m);
        this.#current = m;
        const stopped = () => this.#lost(m);
        m.exited.then(stopped, stopped);
        this.startMs = performance.now() - t;
        this.state = "running";
        this.error = undefined;
        this.onState("running", this.startMs);
        return m;
      } catch (e) {
        this.state = "failed"; this.error = e as Error; this.#forget(); this.onState("failed", performance.now() - t);
        throw e;
      }
    })();
    return this.#machine = starting;
  }

  /** It crashed, or a program turned it off. The next command starts it again. */
  #lost(m: Machine) {
    if (m !== this.#current) return;
    this.#forget(); this.state = "off"; this.onState("off", 0); void m.stop().catch(() => {});
  }

  #forget() { this.#machine = this.#current = undefined; this.#control = undefined; this.#telling = undefined; this.volume.onChange = undefined; }

  /** Programs in Linux call the app's server at http://app. The gateway in the machine brings their connections here. */
  async #serve(m: Machine) {
    const port = m.vsock.listen(80);
    for (;;) { const c = await port.accept().catch(() => null); if (!c) return; void serveHttp(c, this.onRequest); }
  }

  /** Linux remembers names and sizes in /data for up to a second. After a change from outside, make it look again. */
  async #tell(m: Machine): Promise<void> {
    for (const want = this.volume.changes; this.#told < want;) await (this.#telling ??= this.#tellOnce(m));
  }
  async #tellOnce(m: Machine): Promise<void> {
    const now = this.volume.changes;
    try { await this.#ring(m); } catch {
      // A program may have killed the gateway: start it again, and do its work here this once.
      this.#control = undefined;
      await this.#during(
        m,
        m.exec("sh", ["-c", "/usr/lib/fullstatic/gateway; echo 2 > /proc/sys/vm/drop_caches"], { user: "root" })
      );
    } finally { this.#telling = undefined; }
    this.#told = now;
    if (this.volume.changes > now) void this.#tell(m).catch(() => {});
  }
  async #ring(m: Machine) {
    if (!this.#control) {
      const c = await m.vsock.connect(81, { timeout: 2000 });
      const w = c.writable.getWriter();
      const r = c.readable.getReader();
      this.#control = { write: (b) => w.write(b), read: () => r.read() };
    }
    await this.#control.write(new Uint8Array(1));
    if ((await this.#control.read()).done) throw new Error("The gateway has gone.");
  }

  /** The machine, once it runs and has seen every change that the server made to /data. */
  async #ready(): Promise<Machine> {
    const m = await this.start();
    if (this.#told < this.volume.changes) await this.#tell(m);
    return m;
  }

  /**
   * After a fork bomb, for example, the machine runs but cannot start a program any more. While something
   * takes long, try now and then, and stop a machine that is stuck: the next command starts a new one.
   */
  async #check(m: Machine) {
    clearTimeout(this.#checking);
    const starts = m.exec("true", [], { user: "root" }).then(async (r: any) => r.exitCode === 0 || !await this.#starved(m), () => false);
    const late = new Promise<false>((r) => setTimeout(r, 30_000, false));
    if (!(await Promise.race([starts, late]))) return this.#lost(m);
    if (this.#working) this.#checkLater(m);
  }
  /**
   * Linux kills a program when its memory is full. One that was too large is gone then, and all is well. But after a
   * fork bomb, for example, it goes on and kills whatever starts next.
   */
  async #starved(m: Machine): Promise<boolean> {
    const look = async () => {
      const r = await Promise.race([m.exec("cat", ["/proc/vmstat", "/proc/meminfo"], { user: "root" }), new Promise<never>((_, no) => setTimeout(no, 5000))]);
      if (r.exitCode !== 0) throw r;
      const n = (name: string) => Number(new RegExp(`^${name}:? +(\\d+)`, "m").exec(r.stdout)?.[1] ?? 0);
      return { kills: n("oom_kill"), full: n("MemAvailable") < n("MemTotal") / 4 };
    };
    try {
      const { kills } = await look();
      // Look longer while the memory is full: a slow computer may take a while until the next program dies.
      for (let i = 0, calm = 0; kills && i < 30 && calm < 4; i++) {
        await new Promise((r) => setTimeout(r, 100));
        const now = await look();
        if (now.kills > kills) return true;
        calm = now.full ? 0 : calm + 1;
      }
      return false;
    } catch { return true; }
  }
  #checkLater(m: Machine) {
    clearTimeout(this.#checking);
    this.#checking = setTimeout(() => this.#check(m), 10_000);
  }

  /** Run something in the machine, and explain it if the machine stops meanwhile. */
  async #during<T>(m: Machine, work: Promise<T>): Promise<T> {
    if (!this.#working++) this.#checkLater(m);
    try { return await work; } catch (e) {
      if ((e as any)?.name === "AbortError" || e instanceof FullstaticError) throw e;
      if ((e as any)?.code === "ENOBUFS")
        throw new FullstaticError(
          "The command printed more than 64 MB.",
          "Read it line by line with .lines(), or write it to a file in /data."
        );
      // Without the program that starts all others, the machine is of no use, even if it still runs.
      const message = `${(e as Error)?.message}`, never = /^kwtty: .*(before OPENED|no terminal server)/.test(message);
      const lost = never || /^kwtty: .*session was lost/.test(message);
      if (lost) this.#lost(m);
      if (never) throw new NeverStarted();
      const over = lost || await Promise.race(
        [m.exited.then(() => true, () => true), new Promise<false>((r) => setTimeout(r, 20, false))]
      );
      throw over ? stopped() : e;
    } finally { if (!--this.#working) clearTimeout(this.#checking); }
  }

  /** Run something in the machine. If that one could not even start it, use a new one. */
  async #run<T>(work: (m: Machine) => Promise<T>): Promise<T> {
    for (let last = false; ; last = true) {
      const m = await this.#ready();
      try { return await this.#during(m, work(m)); } catch (e) { if (last || !(e instanceof NeverStarted)) throw e; }
    }
  }

  #opts(o: ShellOptions) {
    const { env, workdir, user } = this.image!;
    return {
      cwd: o.cwd ?? workdir,
      env: { ...env, ...o.env },
      user,
      signal: o.signal,
      ...(o.input !== undefined ? { input: o.input } : {}),
    };
  }

  async sh(command: string, opts: ShellOptions = {}): Promise<ShellResult> {
    let t = 0;
    return this.#run(async (m) => {
      t = performance.now();
      const { stdout, stderr, ...r } = await m.exec("sh", ["-c", command], this.#opts(opts)), exitCode = exitCodeOf(r.exitCode, r.signal);
      this.onCommand(command, exitCode, performance.now() - t);
      if (exitCode === KILLED && await this.#starved(m)) { this.#lost(m); throw stopped(); }
      return { stdout, stderr, exitCode };
    });
  }

  /** Starts a command. "apart" keeps its errors out of the output. */
  async stream(command: string, opts: ShellOptions = {}, apart = false): Promise<{
    output: ReadableStream<Uint8Array>;
    errors: Promise<string>;
    ended: Promise<number>;
    kill: () => void
  }> {
    const { input, signal } = opts;
    let t = 0, machine: Machine, ours = false;
    const p = await this.#run((m) => {
      t = performance.now(); machine = m;
      return m.spawn("sh", ["-c", apart ? command : `exec 2>&1\n${command}`], { ...this.#opts({ ...opts, input: undefined, signal: undefined }), pty: false });
    });
    const errors = tail(p.stderr);
    const w = p.stdin.getWriter();
    if (input !== undefined) w.write(typeof input === "string" ? new TextEncoder().encode(input) : input).catch(() => {});
    w.close().catch(() => {});
    const kill = () => { ours = true; try { p.kill("KILL"); } catch { /* it has ended */ } };
    if (signal?.aborted) kill(); else signal?.addEventListener("abort", kill, { once: true });
    const ended = p.ended.then(async (e: any) => {
      if (e.type === "lost") { this.#lost(machine); throw stopped(); }
      const code = exitCodeOf(e.code, e.signal);
      this.onCommand(command, code, performance.now() - t);
      if (code === KILLED && !ours && await this.#starved(machine)) { this.#lost(machine); throw stopped(); }
      return code;
    });
    ended.catch(() => {});
    return { output: p.stdout, errors, ended, kill };
  }

  /** A program on a terminal of its own; without a command, a login shell. */
  async terminal(cols: number, rows: number, opts: {
    command?: string;
    cwd?: string;
    env?: Record<string, string>
  } = {}): Promise<any> {
    const env = { TERM: "xterm-256color", COLORTERM: "truecolor", PS1: "\\[\\e[1m\\]linux\\[\\e[0m\\]:\\w# ", ...opts.env };
    return this.#run(async (m) => {
      const p = await m.spawn(
        "sh",
        opts.command ? ["-lc", opts.command] : ["-l"],
        { ...this.#opts({ cwd: opts.cwd, env }), signal: undefined, cols, rows }
      );
      p.ended.then((e: any) => { if (e.type === "lost") this.#lost(m); }, () => {});
      return p;
    });
  }

  async fetch(request: Request | string, port?: number): Promise<Response> {
    const m = await this.#ready();
    const req = typeof request === "string" ? new Request(new URL(request, "http://localhost")) : request;
    const u = new URL(req.url);
    const target = port ?? (Number(u.port) || this.image!.port);
    if (!target) throw new FullstaticError("No port to connect to.", "Add EXPOSE to the Linuxfile, or put the port in the URL.");
    const headers = new Headers(req.headers);
    const body = req.method === "GET" || req.method === "HEAD" ? undefined : new Uint8Array(await req.arrayBuffer());
    return this.#during(
      m,
      m.fetch(
        `http://localhost:${target}${u.pathname}${u.search}`,
        { method: req.method, headers, body, redirect: "manual", signal: req.signal } as any
      )
    );
  }

  async stop() {
    const m = this.#machine;
    this.#forget();
    if (this.state !== "none") this.state = "off";
    if (m) await (await m).stop();
  }
}
