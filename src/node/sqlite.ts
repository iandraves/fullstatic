import { mkdirSync, readFileSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { SqlDriver } from "../core/types.ts";

export function openNodeSqlite(path: string): SqlDriver {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(
    "pragma journal_mode = wal; pragma synchronous = normal; pragma foreign_keys = on; pragma cache_size = -32000; pragma temp_store = memory; pragma busy_timeout = 5000;"
  );
  return {
    prepare(text) {
      const st = db.prepare(text);
      return {
        columns: st.columns().map((c) => c.name ?? ""),
        // Plain objects, as in the browser: node:sqlite's rows have no prototype.
        all: (p) => st.all(...p).map((r) => ({ ...(r as any) })),
        finalize() {},
      };
    },
    exec(script) { db.exec(script); },
    changes: () => Number((db.prepare("select changes() c").get() as any).c),
    dump() {
      const dir = mkdtempSync(join(tmpdir(), "fullstatic-"));
      try {
        const f = join(dir, "db");
        db.exec(`vacuum into '${f.replaceAll("'", "''")}'`);
        return new Uint8Array(readFileSync(f));
      } finally { rmSync(dir, { recursive: true }); }
    },
    close() { db.close(); },
  };
}
export const restoreNodeSqlite = (path: string, bytes: Uint8Array) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, bytes);
};
