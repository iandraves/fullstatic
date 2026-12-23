import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createApp } from "fullstatic/test";
import { look } from "../public/sql.js";

async function start(t) {
  const app = await createApp();
  t.after(() => app.close());
  const call = async (method, path, body) => {
    const r = await app.fetch(`/api/${path}`, { method, body: body && JSON.stringify(body) });
    return { status: r.status, ...(r.status === 204 ? {} : await r.json()) };
  };
  return {
    app,
    call,
    ask: (sql, id) => call("POST", "ask", { sql, id }),
    drop: async (name, text) => (await app.fetch("/api/tables", { method: "POST", headers: { "x-file-name": encodeURIComponent(name) }, body: text })).json(),
  };
}

test("the first visit has an example, and every example query works", async (t) => {
  const { call, ask } = await start(t);
  const state = await call("GET", "state");
  assert.deepEqual(state.tables.map((x) => [x.name, x.rows]), [["expenses", 145]]);
  assert.equal(state.saved.length, 3);
  for (const q of state.saved) {
    const a = await ask(q.sql, q.id);
    assert.equal(a.status, 200);
    assert.ok(a.rows.length > 5);
    assert.ok(a.columns.includes(q.chart.x) && a.columns.includes(q.chart.y));
    assert.equal(a.query.id, q.id);
  }
  assert.equal((await call("GET", "state")).recent.length, 0, "a saved query does not become a recent one");
});

test("a file becomes a table, and a newer file with the same name replaces it", async (t) => {
  const { drop, ask, call } = await start(t);
  const table = await drop("Käse & Co.csv", "Sorte;Preis\nBrie;3,50\nGouda;2,25\n");
  assert.equal(table.name, "Käse_Co");
  assert.deepEqual((await ask("select Sorte, Preis * 2 as doppelt from Käse_Co order by 2")).rows, [["Gouda", 4.5], ["Brie", 7]]);
  assert.equal((await drop("Käse & Co.csv", "Sorte;Preis\nBrie;4\n")).replaced, 2);
  assert.deepEqual((await ask("select * from käse_co")).rows, [["Brie", 4]]);
  assert.equal((await call("GET", "state")).tables.length, 2);

  assert.match((await drop("Käse & Co.csv", 'a,b\n"open')).error, /never closed/);
  assert.deepEqual((await ask("select * from käse_co")).rows, [["Brie", 4]], "a file that cannot be read changes nothing");

  assert.equal((await call("DELETE", `tables/${encodeURIComponent("Käse_Co")}`)).status, 204);
  assert.match((await ask("select * from Käse_Co")).error, /There is no table Käse_Co/);
});

test("a large file, with more rows than a page shows", async (t) => {
  const { drop, ask, app } = await start(t);
  const lines = Array.from({ length: 5003 }, (_, i) => `${i},"row ${i}"`);
  assert.equal((await drop("big.csv", `n,text\n${lines.join("\n")}`)).rows, 5003);
  const a = await ask("select * from big order by n desc");
  assert.deepEqual([a.rows.length, a.total, a.more, a.rows[0][0]], [1000, 5003, false, 5002]);
  const csv = await (await app.fetch("/api/download", { method: "POST", body: JSON.stringify({ sql: "select * from big" }) })).text();
  assert.equal(csv.split("\r\n").length, 5003 + 2);
});

test("columns keep their order and their names, also without rows", async (t) => {
  const { ask } = await start(t);
  const a = await ask(`select 1 as "2025", 2 as "2024", 3 as "2024"`);
  assert.deepEqual(a.columns.slice(0, 2), ["2025", "2024"]);
  assert.deepEqual(a.rows, [[1, 2, 3]]);
  const none = await ask("select date, amount from expenses where 0");
  assert.deepEqual([none.columns, none.rows], [["date", "amount"], []]);
  assert.deepEqual((await ask("select x'00ff', 9e999, null")).rows, [["x'00ff'", "Infinity", null]]);
  assert.deepEqual((await ask("select ';' as a -- one; statement\n;")).rows, [[";"]]);
});

test("a query without an end is cut off", async (t) => {
  const { ask } = await start(t);
  const a = await ask("with recursive c(x) as (select 1 union all select x + 1 from c) select x from c");
  assert.deepEqual([a.rows.length, a.total, a.more], [1000, 1_000_000, true]);
});

test("a query can only read", async (t) => {
  const { ask, app } = await start(t);
  for (const sql of [
    "delete from expenses",
    "drop table expenses",
    "with x as (select 1) delete from expenses",
    "select 1; drop table expenses",
    "select 1 /* ; */ ; delete from app_queries",
    "/* select */ update expenses set amount = 0",
    "pragma user_version = 7",
    "attach 'x' as y",
  ]) assert.equal((await ask(sql)).status, 422, sql);
  assert.equal(app.sql.value`select count(*) from expenses`, 145);
  assert.equal(app.sql.value`select count(*) from app_queries`, 3);
});

test("errors say what to do", async (t) => {
  const { ask, drop } = await start(t);
  await drop("x.csv", "group,n\na,1\n");
  const error = async (sql) => (await ask(sql)).error;
  assert.equal(await error("select amonut from expenses"), "There is no column amonut. Did you mean amount?");
  assert.equal(await error("select n from expenses"), "There is no column n in this query. It is in x.");
  assert.equal(await error("select * from expense"), "There is no table expense. Did you mean expenses?");
  assert.match(await error("select group from x"), /double quotes: "group"/);
  assert.match(await error('select * from expenses where payee = "Ferry"'), /single quotes: 'Ferry'/);
  assert.match(await error("select * from expenses where"), /stops too early/);
  assert.match(await error("select 'a"), /never closed/);
  assert.match(await error(" ; "), /Write a query first/);
});

test("queries are saved, changed, deleted and brought back", async (t) => {
  const { ask, call } = await start(t);
  const sql = "select payee, sum(amount) as s from expenses group by payee";
  const ran = await ask(sql);
  assert.equal((await call("GET", "state")).recent[0].sql, sql, "what ran is kept without asking");
  await ask(sql);
  assert.equal((await call("GET", "state")).recent.length, 1, "once");

  const chart = { kind: "bars", x: "payee", y: "s" };
  await call("PATCH", `queries/${ran.query.id}`, { chart });
  const saved = await call("POST", "queries", { name: "Shops", sql, chart });
  let state = await call("GET", "state");
  assert.deepEqual([state.recent.length, state.saved[0].name, state.last], [0, "Shops", saved.id], "it moves from recent to saved");

  assert.equal((await call("POST", "queries", { name: "shops", sql: "select 1" })).status, 409, "a name is not taken over");
  assert.equal((await call("POST", "queries", { id: saved.id, name: "Shops", sql: "select 2" })).sql, "select 2");
  const other = await call("POST", "queries", { id: saved.id, name: "Two", sql: "select 2" });
  assert.notEqual(other.id, saved.id, "another name is another query");

  const gone = await call("DELETE", `queries/${saved.id}`);
  assert.equal((await call("POST", "queries", gone)).id, saved.id, "undo puts it back in its place");
  state = await call("GET", "state");
  assert.deepEqual(state.saved.slice(0, 2).map((q) => q.name), ["Two", "Shops"]);
});

test("recent queries are the last thirty, and a draft is among them", async (t) => {
  const { ask, call } = await start(t);
  for (let i = 0; i < 35; i++) await ask(`select ${i}`);
  await call("POST", "queries", { sql: "selec oops" });
  const { recent, last } = await call("GET", "state");
  assert.equal(recent.length, 30);
  assert.equal(recent[0].sql, "selec oops");
  assert.equal(recent.find((q) => q.id === last).sql, "select 34", "the next visit opens a query that works");
});

test("without the example, its queries are gone and the changed ones stay", async (t) => {
  const { call } = await start(t);
  const { saved } = await call("GET", "state");
  await call("POST", "queries", { ...saved[0], sql: `${saved[0].sql} limit 3` });
  await call("DELETE", "tables/expenses");
  assert.deepEqual((await call("GET", "state")).saved.map((q) => q.name), [saved[0].name]);
  const again = await call("POST", "example");
  assert.deepEqual([again.tables.length, again.saved.length], [1, 3]);
});

test("other tabs hear of changes", async (t) => {
  const { app, ask } = await start(t);
  const live = await app.events("/api/events");
  await ask("select 1");
  assert.equal((await live.next()).topic, "change");
});

test("the page may only talk to itself", async (t) => {
  const { app } = await start(t);
  const page = await (await app.fetch("/")).text();
  assert.match(page, /Content-Security-Policy" content="default-src 'none'; .*connect-src 'self'/);
  assert.doesNotMatch(page, /https?:\/\//);
});

test("every column shows what is in it, whatever it is called", async (t) => {
  const { drop, ask, call } = await start(t);
  const file = "id,order,rows,price,when,date,month,note\n1,a,3,0.10,2019-01-02,2025-01-01,2024-01-01,x\n2,b,3,0.25,2020-05-06,2025-01-02,2025-02-01,\n3,a,9,-0.55,2025-11-12,2025-01-09,2025-03-01,x\n";
  const { columns } = await drop("odd.csv", file), rows = {};
  const example = (await call("GET", "state")).tables.find((x) => x.example).columns;
  for (const c of [...columns, ...example]) {
    const { sql, chart } = look(columns.includes(c) ? "odd" : "expenses", c), a = await ask(sql);
    assert.equal(a.status, 200, `${c.name}: ${a.error}\n${sql}`);
    assert.ok(a.columns.includes(chart.x) && a.columns.includes(chart.y), c.name);
    if (columns.includes(c)) rows[c.name] = a.rows;
  }
  assert.deepEqual(rows.order, [["a", 2], ["b", 1]]);
  assert.deepEqual(rows.price, [[-0.6, 1], [0.1, 1], [0.2, 1]]);
  assert.deepEqual(rows.when, [["2019", 1], ["2020", 1], ["2025", 1]]);
  assert.deepEqual(rows.date, [["2025-01-01", 1], ["2025-01-02", 1], ["2025-01-09", 1]]);
  assert.deepEqual(rows.month.map((r) => r[0]), ["2024-01", "2025-02", "2025-03"]);
  assert.deepEqual(rows.note, [["x", 2]]);
});

test("tables from before columns had a picture get theirs", async (t) => {
  const data = mkdtempSync(join(tmpdir(), "csv-"));
  t.after(() => rmSync(data, { recursive: true, force: true }));
  const columns = async (app) => (await (await app.fetch("/api/state")).json()).tables[0].columns;
  let app = await createApp(undefined, { data });
  const now = await columns(app);
  app.sql`update app_tables set columns = ${JSON.stringify(now.map(({ shape, ...c }) => c))}`;
  await app.close();
  app = await createApp(undefined, { data });
  assert.equal(now.length, 5);
  assert.deepEqual(await columns(app), now);
  await app.close();
});
