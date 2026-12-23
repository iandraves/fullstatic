import type { SqlDriver, SqlStatement } from "./types.ts";

const errno = (code: string, path: string) => Object.assign(new Error(`${code}: ${path}`), { code });
const enc = new TextEncoder(), dec = new TextDecoder();
const EMPTY = new Uint8Array(0);
const CHUNK = 1 << 16, KEYS = 2 ** 20; // up to 64 GB for one file

interface Node {
  type: "file" | "dir" | "symlink";
  mode: number; uid: number; gid: number;
  mtime: number; ino: number; version: number;
  name: string; parent?: Node;
  size: number;
  /** The contents in pieces. A missing piece, or the missing end of one, is zeros. */
  chunks: Uint8Array[];
  children?: Map<string, Node>;
  target?: string;
  /** What the disk does not have yet: some chunks, a cut at the end, or the removal of it all. */
  unsaved: Set<number>; cut?: boolean; gone?: boolean;
  /** The file that took this one's name: this one stays on disk until that one is there completely. */
  by?: Node;
  saved?: boolean;
}

/**
 * The `/data` volume. It lives in memory, so reads and writes are plain memory
 * copies for the server and for Linux alike. Changes are written behind to
 * SQLite, a few milliseconds at a time, and only the parts that changed.
 */
export class Volume {
  #ino = 0;
  #clock = 0;
  #root = this.#node("dir", 0o755, "");
  #dirty = new Set<Node>();
  #timer: any;
  #delay = 20; #commitMs = 0;
  #store?: { driver: SqlDriver; put: SqlStatement; remove: SqlStatement; putChunk: SqlStatement; removeChunks: SqlStatement };
  #watchers = new Set<(path: string) => void>();
  #news = new Set<string>();
  /** Why the last attempt to save failed. It is tried again until it works. */
  error?: Error;
  /** Counts the server's own changes. Linux remembers names and sizes for a moment, and has to be told. */
  changes = 0;
  onChange?: () => void;

  constructor(driver?: SqlDriver) {
    if (!driver) return;
    driver.exec(`create table if not exists nodes (id integer primary key, parent integer not null, name text not null, type text not null, mode integer not null, uid integer not null, gid integer not null, mtime real not null, size integer not null, target text);
      create table if not exists chunks (key integer primary key, data blob not null);`);
    this.#store = {
      driver,
      put: driver.prepare(
        "insert or replace into nodes (id, parent, name, type, mode, uid, gid, mtime, size, target) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
      ),
      remove: driver.prepare("delete from nodes where id = ?"),
      putChunk: driver.prepare("insert or replace into chunks (key, data) values (?, ?)"),
      removeChunks: driver.prepare("delete from chunks where key >= ? and key < ?"),
    };
    const nodes = new Map<number, Node>([[this.#root.ino, this.#root]]);
    const rows = driver.prepare("select * from nodes order by id").all([]);
    for (const r of rows)
      nodes.set(
        r.id,
        {
          ...this.#node(r.type, r.mode, r.name),
          ino: r.id,
          uid: r.uid,
          gid: r.gid,
          mtime: r.mtime,
          size: r.size,
          target: r.target ?? undefined,
          saved: true,
        }
      );
    for (const r of rows) { const dir = nodes.get(r.parent); if (dir?.children) this.#link(nodes.get(r.id)!, dir); }
    this.#ino = Math.max(this.#ino, rows.at(-1)?.id ?? 0);
    // Contents without a name are left over from a save that was cut short.
    for (const r of driver.prepare("select key, data from chunks").all([])) {
      const n = nodes.get(Math.floor(r.key / KEYS));
      if (n) n.chunks[r.key % KEYS] = r.data; else this.#store.removeChunks.all([r.key, r.key + 1]);
    }
  }

  // ── What the server uses ───────────────────────────────────────────────

  /** A file's bytes. */
  read(path: string): Uint8Array { const n = this.#file(path); return new Uint8Array(this.#bytes(n, 0, n.size)); }
  /** A file's text. */
  text(path: string): string { const n = this.#file(path); return dec.decode(this.#bytes(n, 0, n.size)); }
  json<T = any>(path: string): T { return JSON.parse(this.text(path)); }
  /**
   * Create or replace a file, and its directories. Objects are written as JSON. After a crash the file has the old
   * contents or the new ones, never a mix.
   */
  write(path: string, content: string | Uint8Array | ArrayBuffer | object): void {
    const bytes = toBytes(content);
    const p = norm(path);
    const { dir, name } = this.#parent(p, true);
    const old = dir.children!.get(name);
    if (old?.children) throw errno("EISDIR", p);
    const n = this.#node("file", old?.mode ?? 0o644, name);
    if (old) { n.uid = old.uid; n.gid = old.gid; this.#unlink(old); old.by = n; }
    n.size = bytes.length;
    for (let i = 0; i * CHUNK < bytes.length; i++) {
      n.chunks.push(bytes.subarray(i * CHUNK, (i + 1) * CHUNK));
      n.unsaved.add(i);
    }
    this.#link(n, dir); this.#touch(n); this.#tellLinux();
  }
  /** Add to the end of a file, or create it. */
  append(path: string, content: string | Uint8Array | ArrayBuffer): void {
    if (!this.exists(path)) return this.write(path, content);
    const n = this.#file(path);
    this.#put(n, n.size, toBytes(content)); this.#touch(n); this.#tellLinux();
  }
  exists(path: string): boolean { return !!this.#find(norm(path)); }
  /** Names in a directory; with `recursive`, the paths of every file under it. */
  list(path = "/", opts: { recursive?: boolean } = {}): string[] {
    const p = norm(path), n = this.#get(p);
    if (!n.children) throw errno("ENOTDIR", p);
    if (!opts.recursive) return [...n.children.keys()].sort();
    const out: string[] = [];
    const walk = (d: Node, at: string) => {
      for (const [k, c] of d.children!) c.children ? walk(c, `${at}${k}/`) : out.push(at + k);
    };
    walk(n, p === "/" ? "/" : `${p}/`);
    return out.sort();
  }
  stat(path: string): { type: string; size: number; modified: Date } {
    const n = this.#get(norm(path));
    return { type: n.type, size: n.size, modified: new Date(n.mtime) };
  }
  /** Remove a file or a whole directory. A missing path is not an error. */
  delete(path: string): void {
    const n = this.#find(norm(path));
    if (!n || n === this.#root) return;
    this.#unlink(n); this.#tellLinux();
  }
  /** Called with the path of every change, whoever made it. Returns the function that stops it. */
  watch(fn: (path: string) => void): () => void { this.#watchers.add(fn); return () => this.#watchers.delete(fn); }

  /** Write every pending change to disk now. */
  flush(): void {
    clearTimeout(this.#timer); this.#timer = undefined;
    this.#save(Infinity); this.error = undefined;
  }

  // ── What Linux uses (the engine's `Fs` interface, served over 9p) ──────

  getattr(path: string) { return this.#attr(this.#get(path)); }
  readdir(path: string) {
    const n = this.#get(path);
    if (!n.children) throw errno("ENOTDIR", path);
    return [...n.children].map(([name, c]) => ({ name, type: c.type, ino: c.ino }));
  }
  open(path: string, flags: { truncate: boolean }) {
    const n = this.#get(path);
    if (n.type === "dir") throw errno("EISDIR", path);
    if (flags.truncate && n.size) { this.#resize(n, 0); this.#touch(n); }
    return this.#handle(n);
  }
  create(path: string, mode: number) { return this.#handle(this.#add(path, this.#node("file", mode, ""))); }
  mkdir(path: string, mode: number) { this.#add(path, this.#node("dir", mode, "")); }
  symlink(path: string, target: string) { this.#add(path, { ...this.#node("symlink", 0o777, ""), target }); }
  readlink(path: string) { const n = this.#get(path); if (n.type !== "symlink") throw errno("EINVAL", path); return n.target!; }
  remove(path: string, isDir: boolean) {
    const n = this.#get(path);
    if (isDir && !n.children) throw errno("ENOTDIR", path);
    if (!isDir && n.children) throw errno("EISDIR", path);
    if (n.children?.size) throw errno("ENOTEMPTY", path);
    this.#unlink(n);
  }
  rename(from: string, to: string) {
    const n = this.#get(from), { dir, name } = this.#parent(to), old = dir.children!.get(name);
    if (old === n) return;
    if (n.children && `${to}/`.startsWith(`${from}/`)) throw errno("EINVAL", to);
    if (old?.children && !n.children) throw errno("EISDIR", to);
    if (old && !old.children && n.children) throw errno("ENOTDIR", to);
    if (old?.children?.size) throw errno("ENOTEMPTY", to);
    this.#notify(n);
    if (old) { this.#unlink(old); old.by = n; }
    n.parent!.children!.delete(n.name); n.name = name; n.version = ++this.#clock;
    this.#link(n, dir); this.#dirty.add(n); this.#notify(n); this.#schedule();
  }
  setattr(path: string, a: any) { this.#set(this.#get(path), a); }
  statfs() { return { bsize: 4096, blocks: 1 << 22, bfree: 1 << 21, files: 1 << 20, ffree: 1 << 19 }; }

  // ── Contents ───────────────────────────────────────────────────────────

  /** Bytes of a file: a view where they lie in one piece, else a copy. */
  #bytes(n: Node, from: number, to: number): Uint8Array {
    if (to <= from) return EMPTY;
    const first = Math.floor(from / CHUNK), at = from - first * CHUNK, one = n.chunks[first];
    if (one && at + to - from <= one.length) return one.subarray(at, at + to - from);
    const out = new Uint8Array(to - from);
    for (let i = first; i * CHUNK < to; i++) {
      const c = n.chunks[i], start = i * CHUNK, a = Math.max(0, from - start);
      if (c && a < c.length) out.set(c.subarray(a, Math.min(c.length, to - start)), start + a - from);
    }
    return out;
  }
  #put(n: Node, off: number, d: Uint8Array) {
    for (let done = 0; done < d.length;) {
      const i = Math.floor((off + done) / CHUNK);
      const start = off + done - i * CHUNK;
      const len = Math.min(CHUNK - start, d.length - done);
      const end = start + len;
      let c = n.chunks[i];
      if (!c || c.length < end) {
        const g = new Uint8Array(Math.min(CHUNK, Math.max(end, (c?.length ?? 0) * 2)));
        if (c) g.set(c);
        n.chunks[i] = c = g;
      }
      c.set(d.subarray(done, done + len), start); n.unsaved.add(i); done += len;
    }
    n.size = Math.max(n.size, off + d.length);
  }
  #resize(n: Node, size: number) {
    if (size < n.size) {
      const keep = Math.ceil(size / CHUNK), last = n.chunks[keep - 1];
      n.chunks.length = Math.min(n.chunks.length, keep); n.cut = true;
      for (const i of n.unsaved) if (i >= keep) n.unsaved.delete(i);
      if (last) { n.chunks[keep - 1] = last.slice(0, size - (keep - 1) * CHUNK); n.unsaved.add(keep - 1); }
    }
    n.size = size;
  }
  /** Open files keep working after a rename or an unlink. */
  #handle(n: Node) {
    return {
      read: (off: number, len: number) => this.#bytes(n, off, Math.min(off + len, n.size)),
      write: (off: number, d: Uint8Array) => { this.#put(n, off, d); this.#touch(n); return d.length; },
      getattr: () => this.#attr(n),
      setattr: (a: any) => this.#set(n, a),
      fsync: () => this.flush(),
    };
  }
  #set(n: Node, a: any) {
    if (a.mode !== undefined) n.mode = a.mode & 0o7777;
    if (a.uid !== undefined) n.uid = a.uid;
    if (a.gid !== undefined) n.gid = a.gid;
    if (a.size !== undefined && a.size !== n.size) this.#resize(n, a.size);
    this.#touch(n);
    if (a.mtimeMs !== undefined) n.mtime = a.mtimeMs;
  }
  #attr(n: Node) {
    return {
      type: n.type,
      mode: n.mode,
      size: n.type === "symlink" ? enc.encode(n.target).length : n.size,
      uid: n.uid,
      gid: n.gid,
      mtimeMs: n.mtime,
      ino: n.ino,
      version: n.version,
    };
  }

  // ── The tree ───────────────────────────────────────────────────────────

  #node(type: Node["type"], mode: number, name: string): Node {
    return {
      type,
      mode,
      name,
      uid: 0,
      gid: 0,
      mtime: Date.now(),
      ino: ++this.#ino,
      version: ++this.#clock,
      size: 0,
      chunks: [],
      unsaved: new Set(),
      ...(type === "dir" ? { children: new Map() } : {}),
    };
  }
  #link(n: Node, dir: Node): Node { n.parent = dir; dir.children!.set(n.name, n); return n; }
  #add(path: string, n: Node): Node {
    const { dir, name } = this.#parent(path);
    if (dir.children!.has(name)) throw errno("EEXIST", path);
    n.name = name; this.#link(n, dir); this.#touch(n);
    return n;
  }
  #unlink(n: Node) {
    this.#notify(n); n.parent!.children!.delete(n.name);
    const drop = (x: Node) => {
      x.gone = true;
      this.#dirty.add(x);
      if (x.children) for (const c of x.children.values()) drop(c);
    };
    drop(n); this.#schedule();
  }
  #find(path: string): Node | undefined {
    let n: Node | undefined = this.#root;
    for (const part of path.split("/")) if (part) { n = n?.children?.get(part); if (!n) return; }
    return n;
  }
  #get(path: string) { const n = this.#find(path); if (!n) throw errno("ENOENT", path); return n; }
  #file(path: string) { const p = norm(path), n = this.#get(p); if (n.type !== "file") throw errno("EISDIR", p); return n; }
  #parent(path: string, make = false): { dir: Node; name: string } {
    const parts = path.split("/").filter(Boolean), name = parts.pop();
    if (!name) throw errno("EINVAL", path);
    let dir = this.#root;
    for (const part of parts) {
      let next = dir.children!.get(part);
      if (!next) {
        if (!make) throw errno("ENOENT", path);
        next = this.#link(this.#node("dir", 0o755, part), dir); this.#touch(next);
      }
      if (!next.children) throw errno("ENOTDIR", path);
      dir = next;
    }
    return { dir, name };
  }
  #path(n: Node): string { let p = ""; for (let x = n; x.parent; x = x.parent) p = `/${x.name}${p}`; return p; }

  // ── Telling others ─────────────────────────────────────────────────────

  #touch(n: Node) {
    n.mtime = Date.now(); n.version = ++this.#clock;
    if (n.gone) return; // open, but it has no name any more
    this.#dirty.add(n); this.#notify(n); this.#schedule();
  }
  #notify(n: Node) {
    if (!this.#watchers.size) return;
    // Changes come in bursts: tell once per burst.
    if (!this.#news.size) setTimeout(() => {
      const news = [...this.#news];
      this.#news.clear();
      for (const p of news) for (const w of this.#watchers) w(p);
    }, 0);
    this.#news.add(this.#path(n));
  }
  #tellLinux() { this.changes++; this.onChange?.(); }

  // ── The disk ───────────────────────────────────────────────────────────

  #schedule() {
    if (!this.#store) { this.#dirty.clear(); return; }
    this.#timer ??= setTimeout(() => {
      this.#timer = undefined;
      const t = performance.now();
      // Large changes are saved a little at a time, so that the server keeps answering. Where a commit takes long,
      // each one takes more with it.
      try {
        this.#save(t + Math.min(100, Math.max(12, this.#commitMs))); this.error = undefined;
        this.#delay = Math.min(60, Math.max(20, performance.now() - t));
      }
      catch (e) {
        if (!this.error)
          console.error(`Changes in /data could not be saved. They are kept in memory and tried again. ${(e as Error).message}`);
        this.error = e as Error; this.#delay = Math.min(30_000, Math.max(500, this.#delay * 2));
      }
      if (this.#dirty.size) this.#schedule();
    }, this.#delay);
  }

  /** Save contents until the time is up, then the names and sizes of the files that are complete with them. */
  #save(until: number) {
    const s = this.#store;
    if (!s || !this.#dirty.size) return;
    const wrote = new Map<Node, number[]>(), done: Node[] = [];
    const complete = (n: Node) => n.unsaved.size === (wrote.get(n)?.length ?? 0);
    s.driver.exec("begin");
    try {
      for (const n of this.#dirty) {
        if (n.gone || !n.unsaved.size) continue;
        const list: number[] = []; wrote.set(n, list);
        for (const i of n.unsaved) {
          if (wrote.size + list.length > 1 && performance.now() > until) break;
          const data = n.chunks[i]!.subarray(0, n.size - i * CHUNK);
          s.putChunk.all([n.ino * KEYS + i, data]); list.push(i);
        }
      }
      for (const n of this.#dirty) {
        const first = n.ino * KEYS;
        if (n.gone) {
          let heir = n.by; while (heir?.gone) heir = heir.by;
          if (heir && !complete(heir)) continue;
          if (n.saved) { s.remove.all([n.ino]); s.removeChunks.all([first, first + KEYS]); }
        } else {
          if (!complete(n)) continue;
          if (n.cut) s.removeChunks.all([first + Math.ceil(n.size / CHUNK), first + KEYS]);
          s.put.all([n.ino, n.parent?.ino ?? 0, n.name, n.type, n.mode, n.uid, n.gid, n.mtime, n.size, n.target ?? null]);
        }
        done.push(n);
      }
      const t = performance.now(); s.driver.exec("commit"); this.#commitMs = performance.now() - t;
    } catch (e) { try { s.driver.exec("rollback"); } catch { /* the engine did it already */ } throw e; }
    for (const [n, list] of wrote) { n.saved = true; for (const i of list) n.unsaved.delete(i); }
    for (const n of done) { this.#dirty.delete(n); n.cut = false; n.saved = true; }
  }
}

function toBytes(content: string | Uint8Array | ArrayBuffer | object): Uint8Array {
  return typeof content === "string" ? enc.encode(content)
    : content instanceof ArrayBuffer ? new Uint8Array(content.slice(0))
    : content instanceof Uint8Array ? new Uint8Array(content) : enc.encode(JSON.stringify(content, null, 2));
}
function norm(path: string): string {
  const out: string[] = [];
  for (const p of path.replace(/^\/data(?=\/|$)/, "").split("/")) {
    if (!p || p === ".") continue;
    if (p === "..") out.pop();
    else out.push(p);
  }
  return `/${out.join("/")}`;
}
