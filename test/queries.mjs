// What a query gives, on Node and in the browser alike: [query, parameters, rows or error]. They run in this order.
const BIG = 9007199254740993n;
export const QUERIES = [
  ["create table q (a integer, b text)", [], []],
  ["insert into q values (?, ?), (?, ?) returning a", [1, "x;y", 2, null], [{ a: 1 }, { a: 2 }]],
  // One statement is one statement, whatever it starts with.
  ["select 1; drop table q", [], /A query has one statement/],
  ["create temp view v as select 1; drop table q", [], /A query has one statement/],
  ["/* c */ create table r (a); drop table q", [], /A query has one statement/],
  ["create trigger t after insert on q begin delete from q; end; drop table q", [], /A query has one statement/],
  ["create trigger t after insert on q when new.a = 3 begin update q set b = 'one;'; update q set a = 9 where a = 1; end;", [], []],
  ["insert into q values (3, 'z')", [], []],
  ["select * from q where b = 'one;' -- ; nothing; here", [], [{ a: 9, b: "one;" }, { a: 2, b: "one;" }, { a: 3, b: "one;" }]],
  // Parameters count in every kind of statement.
  ["create table some as select a from q where a > ?", [2], []],
  ["select a from some order by a", [], [{ a: 3 }, { a: 9 }]],
  // Integers that a number cannot hold.
  [`select ${BIG} as big, ${BIG - 2n} as small`, [], [{ big: BIG, small: Number(BIG - 2n) }]],
  ["insert into some values (?) returning a", [-(2n ** 60n)], [{ a: -(2n ** 60n) }]],
  ["select count(*) as n from some", [], [{ n: 3 }]],
];
