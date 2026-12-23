import sqlite3InitModule from "@sqlite.org/sqlite-wasm";
import { again, cache } from "./again.ts";
import { FullstaticError, type SqlDriver, type SqlStatement } from "../core/types.ts";

export interface Storage {
  /** `pageKB`: larger pages make large writes much faster, because every page costs the browser about the same. */
  open(name: string, pageKB: 16 | 64): SqlDriver;
  persistent: boolean;
  replace(name: string, bytes: Uint8Array): Promise<void>;
  wipe(): Promise<void>;
  /** An empty database in memory. */
  scratch(): SqlDriver;
}

const pause = () => new Promise((r) => setTimeout(r, 50));
const busy = (e: any) => /NoModificationAllowed|InvalidState|access handle/i.test(`${e?.name} ${e?.message}`);
/** Never go on without the visitor's data: an empty app would look as if everything was lost. */
const WAIT = 30_000;
const taken = () => new FullstaticError("The app's database is still in use.", "Close the other tabs of this app, and reload the page.");

/**
 * Waits until a stopped worker has let go of the files. That takes a moment, and about two seconds
 * in Chrome when it was stopped in the middle of a query.
 */
async function released(directory: string): Promise<void> {
  let at: any;
  try {
    at = await navigator.storage.getDirectory();
    for (const part of [...directory.split("/"), ".opaque"]) if (part) at = await at.getDirectoryHandle(part);
  } catch { return; } // the first visit, or a browser without this storage
  for await (const file of at.values()) {
    for (const start = performance.now();; await pause()) {
      try { (await file.createSyncAccessHandle()).close(); return; }
      catch (e) {
        if (!busy(e)) return;
        if (performance.now() - start > WAIT) throw taken();
      }
    }
  }
}

/**
 * SQLite compiled to WebAssembly over OPFS access handles: the fastest durable
 * storage a browser has, and it needs no special response headers.
 */
export async function openStorage(url: string, directory: string): Promise<Storage> {
  const first = fetch(url), free = released(directory);
  first.catch(() => {});
  free.catch(() => {});
  let failed!: (e: unknown) => void;
  const failure = new Promise<never>((_, bad) => { failed = bad; });
  const sqlite3: any = await Promise.race([failure, (sqlite3InitModule as any)({
    print() {}, printErr() {},
    // Compiles while it downloads and unpacks.
    instantiateWasm(imports: any, done: (i: WebAssembly.Instance, m: WebAssembly.Module) => void) {
      void again(async (n) => {
        const r = await (n ? fetch(url, { cache: cache(n) }) : first);
        if (!r.ok) throw new Error(`sqlite3.wasm.gz: HTTP ${r.status}`);
        return WebAssembly.instantiateStreaming(
          new Response(r.body!.pipeThrough(new DecompressionStream("gzip")) as any, { headers: { "content-type": "application/wasm" } }),
          imports
        );
      }).then((r) => done(r.instance, r.module), failed);
      return {};
    },
  })]);
  let pool: any;
  await free;
  for (let i = 0; !pool; i++) {
    try {
      pool = await sqlite3.installOpfsSAHPoolVfs({ name: `fullstatic-${i}`, directory, initialCapacity: 8, verbosity: 0 });
    } catch (e) {
      if (!busy(e)) { console.warn("fullstatic: no persistent storage here, keeping data in memory.", e); break; }
      if (i >= 40) throw taken();
      await pause();
    }
  }
  return {
    persistent: !!pool,
    open(name, pageKB) {
      const db = pool ? new pool.OpfsSAHPoolDb(`/${name}`) : new sqlite3.oo1.DB(":memory:");
      // One connection owns the file, so the log needs no shared memory.
      if (pool)
        db.exec(
          `pragma page_size = ${pageKB * 1024}; pragma locking_mode = exclusive; pragma journal_mode = wal; pragma synchronous = normal; pragma wal_autocheckpoint = ${4096 / pageKB}`
        );
      db.exec("pragma foreign_keys = on; pragma cache_size = -32000; pragma temp_store = memory;");
      return driver(sqlite3, db);
    },
    async replace(name, bytes) { await pool?.importDb(`/${name}`, bytes); },
    scratch: () => driver(sqlite3, new sqlite3.oo1.DB(":memory:")),
    async wipe() { await pool?.wipeFiles(); },
  };
}

function driver(sqlite3: any, db: any): SqlDriver {
  const { capi, wasm } = sqlite3;
  const step = wasm.xGet?.("sqlite3_step") ?? wasm.exports.sqlite3_step;
  const x = wasm.exports;
  const MAX = Number.MAX_SAFE_INTEGER;
  const blob = (p: number, i: number) => {
    const at = x.sqlite3_column_blob(p, i), n = x.sqlite3_column_bytes(p, i);
    return wasm.heap8u().slice(at, at + n);
  };
  return {
    prepare(text): SqlStatement {
      const st = db.prepare(text), p = st.pointer;
      const columns: string[] = st.columnCount ? st.getColumnNames([]) : [];
      const n = columns.length;
      return {
        columns,
        all(params) {
          try {
            if (params.length) st.bind(params);
            const rows: any[] = [];
            for (;;) {
              const rc = step(p);
              if (rc === 101) return rows; // SQLITE_DONE
              if (rc !== 100) { capi.sqlite3_reset(p); throw new Error(capi.sqlite3_errmsg(db.pointer)); }
              const row: any = {};
              for (let i = 0; i < n; i++) {
                switch (x.sqlite3_column_type(p, i)) {
                  case 1: {
                    const v = x.sqlite3_column_double(p, i);
                    row[columns[i]!] = v >= -MAX && v <= MAX ? v : BigInt(x.sqlite3_column_int64(p, i));
                    break;
                  }
                  case 2: row[columns[i]!] = x.sqlite3_column_double(p, i); break;
                  case 3: row[columns[i]!] = capi.sqlite3_column_text(p, i); break;
                  case 4: row[columns[i]!] = blob(p, i); break;
                  default: row[columns[i]!] = null;
                }
              }
              rows.push(row);
            }
          } finally { capi.sqlite3_reset(p); if (params.length) capi.sqlite3_clear_bindings(p); }
        },
        finalize() { st.finalize(); },
      };
    },
    exec(script) { db.exec(script); },
    changes: () => capi.sqlite3_changes(db.pointer),
    dump() { return capi.sqlite3_js_db_export(db.pointer); },
    close() { db.close(); },
  };
}
