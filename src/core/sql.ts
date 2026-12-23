import { FullstaticError, type Row, type SqlDriver, type SqlStatement, type SqlValue } from "./types.ts";

class Raw { constructor(readonly text: string) {} }

type Tag<T> = (strings: TemplateStringsArray, ...values: (SqlValue | readonly SqlValue[] | Raw)[]) => T;

/** The `sql` tag: synchronous, parameterised, statement-cached SQLite. */
export interface Sql extends Tag<any[]> {
  <T = Row>(strings: TemplateStringsArray, ...values: any[]): T[];
  /** The first row, or undefined. */
  one<T = Row>(strings: TemplateStringsArray, ...values: any[]): T | undefined;
  /** The first column of the first row, or undefined. */
  value<T = any>(strings: TemplateStringsArray, ...values: any[]): T | undefined;
  /** Run a query given as a string, with positional parameters. */
  query<T = Row>(text: string, params?: SqlValue[]): T[];
  /** Run a script of several statements, without parameters. */
  exec(script: string): void;
  /** Run `fn` in a transaction. It must be synchronous; a throw rolls back. Calls can nest. */
  tx<T>(fn: () => T): T;
  /** Insert text into a query as it is. Never pass user input. */
  raw(text: string): Raw;
  /** Rows changed by the last insert, update or delete. */
  readonly changes: number;
}

const bind = (v: unknown): any => {
  if (v === undefined || v === null) return null;
  if (typeof v === "boolean") return v ? 1 : 0;
  if (v instanceof Date) return v.toISOString();
  if (typeof v === "object" && !(v instanceof Uint8Array)) {
    throw new FullstaticError(
      `Cannot bind ${Array.isArray(v) ? "a nested array" : "an object"} to a SQL parameter.`,
      "Store it as JSON: ${JSON.stringify(value)}"
    );
  }
  return v;
};

const MAX_CACHED = 256;
/** Statements that change what a cached one would return, after any comments. */
const SCHEMA = /^(?:\s|--[^\n]*(?:\n|$)|\/\*[\s\S]*?\*\/)*(create|alter|drop|vacuum|attach|detach|reindex)\b/i;
/** Text and comments, where a semicolon means nothing. */
const QUIET = /'(?:[^']|'')*'|"(?:[^"]|"")*"|`[^`]*`|\[[^\]]*\]|--[^\n]*|\/\*[\s\S]*?\*\//g;
/** Whether something follows the first statement. SQLite would run the first one, and say nothing about the rest. */
function several(text: string): boolean {
  if (!text.includes(";")) return false;
  let bare = text.replace(QUIET, (m) => /^(--|\/\*)/.test(m) ? " " : "x");
  // The steps of a trigger end with semicolons of their own.
  if (/^\s*create\s+(temp(orary)?\s+)?trigger\b/i.test(bare)) bare = bare.replace(/^[\s\S]*?;\s*end\b/i, "");
  return /;[\s;]*[^\s;]/.test(bare);
}

export function createSql(driver: SqlDriver, onQuery?: (text: string, rows: number, ms: number) => void): Sql {
  const cache = new Map<string, SqlStatement>();
  // Tagged templates hand us the same `strings` object on every call from one call site,
  // so the joined text of a query without lists or raw parts is only ever built once.
  const texts = new WeakMap<TemplateStringsArray, string>();
  let depth = 0;

  // A schema change can alter the columns of a cached `select *`, so start over after one.
  const forget = () => { for (const st of cache.values()) st.finalize(); cache.clear(); };

  const run = (text: string, params: any[]): Row[] => {
    const t = onQuery ? performance.now() : 0;
    let st = cache.get(text);
    if (st) { cache.delete(text); cache.set(text, st); }
    else {
      if (several(text))
        throw new FullstaticError("A query has one statement.", "Run several with sql.exec(script), or in separate queries.");
      const schema = SCHEMA.test(text);
      if (schema) forget();
      try { st = driver.prepare(text); } catch (e) { throw sqlError(e, text); }
      if (schema) {
        try { return st.all(params); } catch (e) { throw sqlError(e, text); } finally { st.finalize(); }
      }
      cache.set(text, st);
      if (cache.size > MAX_CACHED) { const [k, old] = cache.entries().next().value!; cache.delete(k); old.finalize(); }
    }
    try {
      const rows = st.all(params);
      onQuery?.(text, rows.length, performance.now() - t);
      return rows;
    } catch (e) { throw sqlError(e, text); }
  };

  const tag = (strings: TemplateStringsArray, values: any[]): Row[] => {
    const simple = texts.get(strings);
    if (simple !== undefined) {
      for (let i = 0; i < values.length; i++) {
        const v = values[i];
        if (typeof v === "object" && v !== null && (Array.isArray(v) || v instanceof Raw)) return build(strings, values);
      }
      return run(simple, values.map(bind));
    }
    if (values.some((v) => Array.isArray(v) || v instanceof Raw)) return build(strings, values);
    const text = strings.join("?").trim();
    texts.set(strings, text);
    return run(text, values.map(bind));
  };

  const build = (strings: TemplateStringsArray, values: any[]): Row[] => {
    let text = strings[0]!;
    const params: any[] = [];
    values.forEach((v, i) => {
      if (v instanceof Raw) text += v.text;
      else if (Array.isArray(v)) { text += `(${v.map(() => "?").join(", ")})`; params.push(...v.map(bind)); }
      else { text += "?"; params.push(bind(v)); }
      text += strings[i + 1];
    });
    return run(text.trim(), params);
  };

  const sql = ((strings: TemplateStringsArray, ...values: any[]) => {
    if (!Array.isArray(strings) || !("raw" in strings))
      throw new FullstaticError("sql is a template tag.", "Write sql`select …` without parentheses, or sql.query(text, params).");
    return tag(strings, values);
  }) as any;
  sql.one = (s: TemplateStringsArray, ...v: any[]) => tag(s, v)[0];
  sql.value = (s: TemplateStringsArray, ...v: any[]) => { const r = tag(s, v)[0]; return r && Object.values(r)[0]; };
  sql.query = (text: string, params: any[] = []) => run(text.trim(), params.map(bind));
  sql.exec = (script: string) => { forget(); try { driver.exec(script); } catch (e) { throw sqlError(e, script); } };
  sql.raw = (text: string) => new Raw(text);
  sql.tx = <T>(fn: () => T): T => {
    const name = `tx_${depth++}`;
    driver.exec(depth === 1 ? "begin immediate" : `savepoint ${name}`);
    try {
      const out = fn();
      if (out && typeof (out as any).then === "function") {
        (out as any).then(undefined, () => {});
        throw new FullstaticError(
          "sql.tx() got an async function.",
          "Do the async work first, then write its result in a synchronous transaction."
        );
      }
      driver.exec(depth === 1 ? "commit" : `release ${name}`);
      return out;
    } catch (e) {
      try {
        driver.exec(depth === 1 ? "rollback" : `rollback to ${name}; release ${name}`);
      } catch { /* the engine already rolled back */ }
      throw e;
    } finally { depth--; }
  };
  Object.defineProperty(sql, "changes", { get: () => driver.changes() });
  return sql as Sql;
}

function sqlError(e: unknown, text: string): Error {
  const msg = String((e as Error)?.message ?? e).replace(/^SQLITE_\w+: sqlite3 result code \d+: /, "");
  return new FullstaticError(`SQL: ${msg}\n  in: ${text.replace(/\s+/g, " ").slice(0, 200)}`);
}

/** Apply every migration that has not run yet, each in its own transaction. */
export function migrate(sql: Sql, migrations: { name: string; sql: string }[]): string[] {
  if (!migrations.length) return [];
  sql.exec("create table if not exists _migrations (name text primary key, applied_at text not null default current_timestamp)");
  const done = new Set(sql.query("select name from _migrations").map((r) => r.name));
  const ran: string[] = [];
  for (const m of migrations) {
    if (done.has(m.name)) continue;
    sql.tx(() => { sql.exec(m.sql); sql.query("insert into _migrations (name) values (?)", [m.name]); });
    ran.push(m.name);
  }
  return ran;
}
