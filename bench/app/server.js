import { sql, sh } from "fullstatic/server";
sql.exec("create table if not exists t (id integer primary key, name text, n integer)");
if (!sql.value`select count(*) from t`)
  sql.exec(
    "with recursive c(i) as (select 1 union all select i + 1 from c where i < 100000) insert into t select i, 'row ' || i, i % 1000 from c"
  );
const rate = (ms, fn) => {
  const t = performance.now();
  let n = 0;
  while (performance.now() - t < ms) {
    for (let i = 0; i < 100; i++) fn(n++);
  } return Math.round(n / ((performance.now() - t) / 1000));
};
export default {
  async fetch(request) {
    const { pathname } = new URL(request.url);
    if (pathname === "/hello") return new Response("hello");
    if (pathname === "/row") return Response.json(sql.one`select * from t where id = ${1 + Math.floor(Math.random() * 100000)}`);
    if (pathname === "/sql") {
      return Response.json({
        select: rate(400, (i) => sql.one`select * from t where id = ${1 + (i * 7919) % 100000}`),
        insertEach: rate(400, (i) => sql`insert into t (name, n) values (${`new ${i}`}, ${i})`),
        insertInTx: (() => {
          const t = performance.now();
          sql.tx(() => { for (let i = 0; i < 50000; i++) sql`insert into t (name, n) values (${`new ${i}`}, ${i})`; });
          return Math.round(50000 / ((performance.now() - t) / 1000));
        })(),
        scan: (() => {
          const t = performance.now();
          sql`select n, count(*) c, avg(id) a from t group by n order by c desc limit 10`;
          return performance.now() - t;
        })(),
      });
    }
    if (pathname === "/exec") {
      const t = performance.now();
      for (let i = 0; i < 30; i++) await sh`true`;
      return Response.json((performance.now() - t) / 30);
    }
    if (pathname === "/cpu") return Response.json(JSON.parse((await sh`python3 /srv/cpu.py`.text())));
    return new Response("Not found", { status: 404 });
  },
};
