// Asks the database a question that a person wrote, without letting it change anything.
import { sql } from "fullstatic/server";
import { RESERVED } from "./csv.js";

const MAX_ROWS = 1000; // on the page; the download has them all
const MAX_CELLS = 60_000;
const MAX_COUNT = 1_000_000;

/** An error that is meant to be read by the person who wrote the query. */
export class QueryError extends Error {}

const BLANK_OR_COMMENT = /^(?:\s|--[^\n]*(?:\n|$)|\/\*[\s\S]*?(?:\*\/|$))*/;

/** Splits SQL at the semicolons that are not in a string, a name or a comment. */
export function statements(text) {
  const found = [], token = /'(?:[^']|'')*(?:'|$)|"(?:[^"]|"")*(?:"|$)|`(?:[^`]|``)*(?:`|$)|\[[^\]]*(?:\]|$)|--[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|;/g;
  let from = 0;
  for (const m of text.matchAll(token)) {
    if (m[0] !== ";") continue;
    found.push(text.slice(from, m.index));
    from = m.index + 1;
  }
  found.push(text.slice(from));
  return found.filter((s) => s.replace(BLANK_OR_COMMENT, "")).map((s) => s.trim());
}

/**
 * The query becomes a temporary view. SQLite takes nothing but a SELECT, WITH or VALUES there, so whatever is written,
 * it can only read. A view also gives the names of the columns in their order, for an empty answer too.
 */
function prepare(text) {
  const [query, more] = statements(text);
  if (!query) throw new QueryError("Write a query first.");
  if (more) throw new QueryError("These are several queries. Run them one at a time.");
  const verb = /^[a-z]+/i.exec(query.replace(BLANK_OR_COMMENT, ""))?.[0].toUpperCase();
  if (/^(INSERT|UPDATE|DELETE|REPLACE|CREATE|DROP|ALTER|PRAGMA|ATTACH|DETACH|VACUUM|BEGIN|COMMIT|EXPLAIN)$/.test(verb))
    throw new QueryError(`${verb} does not work here: tables can only be read. Start with SELECT, WITH or VALUES.`);
  sql.exec("drop view if exists temp.app_answer");
  sql.query(`create temp view app_answer as\n${query}`);
  return sql.query("select name from pragma_table_info('app_answer') order by cid").map((c) => c.name);
}

function read(columns, limit) {
  const keys = columns.map((_, i) => `c${i}`); // rows are objects, and two columns may have the same name
  const rows = sql.query(`with answer(${keys}) as (select * from temp.app_answer) select * from answer limit ?`, [limit]);
  return rows.map((r) => keys.map((k) => r[k]));
}

/** What JSON can carry. */
function plain(v) {
  if (typeof v === "bigint" || (typeof v === "number" && !Number.isFinite(v))) return String(v);
  if (v instanceof Uint8Array) return `x'${v.toHex?.() ?? Array.from(v, (b) => b.toString(16).padStart(2, "0")).join("")}'`;
  return v;
}

/** Runs a query. Gives the first rows, and how many there are. */
export function ask(text) {
  const started = performance.now();
  try {
    const columns = prepare(text);
    const limit = Math.min(MAX_ROWS, Math.max(50, Math.floor(MAX_CELLS / columns.length)));
    const rows = read(columns, limit + 1);
    let total = rows.length;
    if (total > limit) {
      rows.pop();
      total = sql.query("select count(*) n from (select 1 from temp.app_answer limit ?)", [MAX_COUNT + 1])[0].n;
    }
    return {
      columns,
      rows: rows.map((r) => r.map(plain)),
      total: Math.min(total, MAX_COUNT),
      more: total > MAX_COUNT, // there are more than `total`
      ms: performance.now() - started,
    };
  } catch (e) {
    throw explain(e);
  }
}

/** Runs a query, and gives all its rows as a CSV file. */
export function download(text) {
  try {
    const columns = prepare(text);
    const rows = read(columns, MAX_COUNT + 1);
    if (rows.length > MAX_COUNT) throw new QueryError("This is more than a million rows. Add a limit to download a part of them.");
    const cell = (v) => {
      const s = v === null ? "" : String(plain(v));
      return /[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
    };
    return [columns, ...rows].map((r) => `${r.map(cell).join(",")}\r\n`).join("");
  } catch (e) {
    throw explain(e);
  }
}

// --- Errors

/** SQLite's message, and what to do about it where that is clear. */
function explain(error) {
  if (error instanceof QueryError) return error;
  const message = String(error?.message ?? error).replace(/^SQL: /, "").replace(/\n {2}in: [\s\S]*$/, "");
  const tables = sql`select name, columns from app_tables`;
  const columns = tables.flatMap((t) => JSON.parse(t.columns).map((c) => ({ name: c.name, table: t.name })));
  const guess = (word, names) => {
    const name = closest(word, names);
    return name ? ` Did you mean ${name}?` : "";
  };
  let m;
  if ((m = /^no such table: (.+)$/.exec(message))) {
    const names = tables.map((t) => t.name);
    const loaded = names.length ? ` Your tables: ${names.join(", ")}.` : " Drop a CSV file on the page to make one.";
    return new QueryError(`There is no table ${m[1]}.${guess(m[1], names) || loaded}`);
  }
  if ((m = /^no such column: (.+)$/.exec(message))) {
    const word = m[1].split(".").pop();
    const quoted = /^"(.*?)"( - should|$)/.exec(m[1])?.[1];
    if (quoted !== undefined) return new QueryError(`There is no column "${quoted}". Text stands in single quotes: '${quoted}'.`);
    const elsewhere = columns.filter((c) => c.name.toLowerCase() === word.toLowerCase()).map((c) => c.table);
    if (elsewhere.length) return new QueryError(`There is no column ${m[1]} in this query. It is in ${elsewhere.join(" and in ")}.`);
    return new QueryError(`There is no column ${m[1]}.${guess(word, [...new Set(columns.map((c) => c.name))])}`);
  }
  if ((m = /^near "(.+)": syntax error$/.exec(message))) {
    const word = m[1].toLowerCase();
    if (RESERVED.has(word) && columns.some((c) => c.name.toLowerCase() === word))
      return new QueryError(`Syntax error near ${m[1]}. The column with that name needs double quotes: "${m[1]}".`);
    return new QueryError(`Syntax error near ${m[1]}.`);
  }
  if (message === "incomplete input") return new QueryError("The query stops too early: something is missing at the end.");
  if ((m = /^unrecognized token: "(['"`[])/.exec(message))) return new QueryError(`A ${m[1]} is opened and never closed.`);
  if ((m = /^no such function: (.+)$/.exec(message))) return new QueryError(`SQLite has no function ${m[1]}.`);
  if (/^parameters are not allowed/.test(message)) return new QueryError("Write the values into the query. ? and :name do not work here.");
  return new QueryError(`${message[0].toUpperCase()}${message.slice(1)}${/[.!?]$/.test(message) ? "" : "."}`);
}

function closest(word, names) {
  let best, bestDistance = Math.max(1, Math.floor(word.length / 3)) + 1;
  for (const name of names) {
    const d = distance(word.toLowerCase(), name.toLowerCase());
    if (d < bestDistance) [best, bestDistance] = [name, d];
  }
  return best;
}

/** How many letters to change, add or remove to get from one word to the other. */
function distance(a, b) {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
}
