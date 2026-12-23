import { files, publish, sql, subscribe } from "fullstatic/server";
import { FileError, readCSV, SEPARATOR_NAMES, tableName } from "./lib/csv.js";
import { ask, download, QueryError } from "./lib/question.js";
import { shape } from "./lib/shape.js";

const MAX_BYTES = 100 * 1024 * 1024;
const RECENT = 30; // queries that are kept without a name

const EXAMPLE = "expenses.csv"; // in data/
const EXAMPLE_QUERIES = [
  {
    name: "Largest payments",
    sql: "select date, payee, amount\nfrom expenses\nwhere category <> 'Rent'\norder by amount desc\nlimit 12",
    chart: { kind: "bars", x: "payee", y: "amount" },
  },
  {
    name: "Spending by category",
    sql: "select category,\n       count(*) as payments,\n       round(sum(amount), 2) as spent\nfrom expenses\ngroup by category\norder by spent desc",
    chart: { kind: "bars", x: "category", y: "spent" },
  },
  {
    name: "Spending by month",
    sql: "select strftime('%Y-%m', date) as month,\n       round(sum(amount), 2) as spent\nfrom expenses\ngroup by month\norder by month",
    chart: { kind: "line", x: "month", y: "spent" },
  },
];

export default {
  async fetch(request) {
    try {
      return await route(request);
    } catch (e) {
      if (e instanceof FileError || e instanceof QueryError) return failure(422, e.message);
      if (e instanceof SyntaxError) return failure(400, "This request is not JSON.");
      console.error(e);
      return failure(500, `The app made a mistake: ${String(e?.message ?? e).split("\n")[0]}`);
    }
  },
};

async function route(request) {
  const { pathname } = new URL(request.url);
  const [resource, key] = pathname.replace(/^\/api\//, "").split("/").map(decodeURIComponent);
  const action = `${request.method} ${resource}${key === undefined ? "" : "/…"}`;
  switch (action) {
    case "GET state":
      return Response.json(state());
    case "GET events":
      return subscribe("change");

    case "POST tables": {
      const file = decodeURIComponent(request.headers.get("x-file-name") ?? "file.csv");
      const bytes = new Uint8Array(await request.arrayBuffer());
      if (bytes.length > MAX_BYTES) return failure(413, "This file is larger than 100 MB, which is more than a browser tab can hold.");
      const table = addTable(file, bytes);
      changed();
      return Response.json(table, { status: 201 });
    }
    case "DELETE tables/…": {
      if (!removeTable(key)) return failure(404, `There is no table ${key}.`);
      changed();
      return new Response(null, { status: 204 });
    }
    case "POST example":
      addExample();
      changed();
      return Response.json(state(), { status: 201 });

    case "POST ask": {
      const { sql: text = "", id = null } = await request.json();
      const answer = ask(String(text));
      const query = remember(String(text).trim(), true, id);
      changed();
      return Response.json({ ...answer, query });
    }
    case "POST download":
      return new Response(download(String((await request.json()).sql ?? "")), { headers: { "content-type": "text/csv; charset=utf-8" } });

    case "POST queries":
      return saveQuery(await request.json());
    case "PATCH queries/…": {
      const { chart } = await request.json();
      const query = sql.one`update app_queries set chart = ${chart ? JSON.stringify(chart) : null} where id = ${Number(key)} returning *`;
      if (!query) return failure(404, "This query is gone.");
      changed();
      return Response.json(asQuery(query));
    }
    case "DELETE queries/…": {
      const query = sql.one`delete from app_queries where id = ${Number(key)} returning *`;
      if (!query) return failure(404, "This query is gone.");
      changed();
      return Response.json(asQuery(query));
    }
  }
  return failure(404, "Not found");
}

const failure = (status, error) => Response.json({ error }, { status });
const changed = () => publish("change");

// --- Tables

const quoted = (name) => `"${name.replaceAll('"', '""')}"`;
const asTable = (t) => ({ ...t, columns: JSON.parse(t.columns), notes: JSON.parse(t.notes), example: !!t.example });

function state() {
  return {
    tables: sql`select * from app_tables order by loaded_at desc, name`.map(asTable),
    saved: sql`select * from app_queries where name is not null order by id desc`.map(asQuery),
    recent: sql`select * from app_queries where name is null order by at desc, id desc`.map(asQuery),
    last: sql.value`select id from app_queries where worked = 1 order by at desc, id desc limit 1`,
  };
}

/** Makes a table of a file. A file with the same name takes the place of the earlier one, so saved queries see the new rows. */
function addTable(file, bytes, example = false) {
  const { separator, columns, rows, notes } = readCSV(bytes);
  if (separator !== ",") notes.unshift(`Cells are separated by a ${SEPARATOR_NAMES[separator] ?? separator}.`);
  columns.forEach((c, i) => (c.shape = shape(c.type, rows.map((r) => r[i]))));
  const name = tableName(file), table = quoted(name);
  const TYPES = { integer: "integer", number: "real", date: "text", text: "text" };
  const cells = `(${columns.map(() => "?").join(", ")})`;
  const batch = Math.max(1, Math.min(100, Math.floor(32_000 / columns.length)));
  const insert = (n) => `insert into ${table} values ${Array(n).fill(cells).join(", ")}`;
  const full = insert(batch);

  return sql.tx(() => {
    const before = sql.one`select rows, example from app_tables where name = ${name}`;
    sql.exec(`drop table if exists main.${table}`);
    sql.exec(`create table ${table} (${columns.map((c) => `${quoted(c.name)} ${TYPES[c.type]}`).join(", ")})`);
    for (let i = 0; i < rows.length; i += batch) {
      const part = rows.slice(i, i + batch);
      sql.query(part.length === batch ? full : insert(part.length), part.flat());
    }
    const row = sql.one`
      insert or replace into app_tables (name, file, rows, columns, notes, example, loaded_at)
      values (${name}, ${file}, ${rows.length}, ${JSON.stringify(columns)}, ${JSON.stringify(notes)}, ${example}, ${Date.now()})
      returning *`;
    return { ...asTable(row), replaced: before && !before.example ? before.rows : undefined };
  });
}

function removeTable(name) {
  return sql.tx(() => {
    const table = sql.one`delete from app_tables where name = ${name} returning *`;
    if (!table) return false;
    sql.exec(`drop table if exists main.${quoted(table.name)}`);
    // The example's queries go with it, unless they were changed.
    if (table.example) sql`delete from app_queries where example = 1`;
    return true;
  });
}

function addExample() {
  sql.tx(() => {
    addTable(EXAMPLE, files.read(EXAMPLE), true);
    EXAMPLE_QUERIES.forEach((q, i) => {
      sql`insert or ignore into app_queries (name, sql, chart, example, worked, at)
          values (${q.name}, ${q.sql}, ${JSON.stringify(q.chart)}, 1, 1, ${Date.now() - EXAMPLE_QUERIES.length + i})`; // the last one is the one that opens
    });
  });
}

// --- Queries

const asQuery = (q) => ({ id: q.id, name: q.name, sql: q.sql, chart: q.chart ? JSON.parse(q.chart) : null, example: !!q.example });

/** Notes that a query was used. One that is already in the list moves up, so that the list has every query once. */
function remember(text, worked, id = null) {
  const at = Date.now();
  const known = sql.one`select id from app_queries where sql = ${text} order by id is ${id} desc, name is null limit 1`;
  const query = known
    ? sql.one`update app_queries set at = ${at}, worked = max(worked, ${worked}) where id = ${known.id} returning *`
    : sql.one`insert into app_queries (sql, worked, at) values (${text}, ${worked}, ${at}) returning *`;
  sql`delete from app_queries where name is null and id not in
      (select id from app_queries where name is null order by at desc, id desc limit ${RECENT})`;
  return asQuery(query);
}

/** With a name, saves a query: `id` is the one to change. Without a name, keeps a draft among the recent ones. */
function saveQuery({ id, name, sql: text, chart }) {
  text = String(text ?? "").trim();
  name = String(name ?? "").trim().slice(0, 200);
  if (!text) return failure(422, "Write a query first.");
  if (!name) {
    const query = remember(text, false);
    changed();
    return Response.json(query, { status: 201 });
  }
  const other = sql.one`select id from app_queries where name = ${name}`;
  if (other && other.id !== id) return failure(409, `There is already a query called “${name}”. Choose another name.`);
  const kept = chart ? JSON.stringify(chart) : null;
  const query = sql.tx(() => {
    const saved = other
      ? sql.one`update app_queries set name = ${name}, sql = ${text}, chart = ${kept}, example = 0, at = ${Date.now()} where id = ${id} returning *`
      : sql.one`
          insert into app_queries (id, name, sql, chart, at)
          values ((select ${id ?? null} where not exists (select 1 from app_queries where id = ${id ?? null})), ${name}, ${text}, ${kept}, ${Date.now()})
          returning *`; // a deleted query comes back in its old place
    // It was recent until now. It is saved from here on, not both.
    sql`update app_queries set worked = 1 where id = ${saved.id} and exists (select 1 from app_queries where sql = ${text} and worked = 1 and id <> ${saved.id})`;
    sql`delete from app_queries where name is null and sql = ${text}`;
    return saved;
  });
  changed();
  return Response.json(asQuery(query), { status: other ? 200 : 201 });
}

// Tables from before columns had a picture get theirs now.
for (const t of sql`select name, columns from app_tables`) {
  const columns = JSON.parse(t.columns);
  if (columns.every((c) => "shape" in c)) continue;
  const rows = sql.query(`select * from ${quoted(t.name)} limit 100000`);
  for (const c of columns) c.shape = shape(c.type, rows.map((r) => r[c.name]));
  sql`update app_tables set columns = ${JSON.stringify(columns)} where name = ${t.name}`;
}

// The first visit starts with the example. Once it is removed, it stays away.
if (!sql.value`select count(*) from app_tables` && !sql.value`select count(*) from app_queries` && !files.exists(".started")) {
  addExample();
  files.write(".started", "");
}
