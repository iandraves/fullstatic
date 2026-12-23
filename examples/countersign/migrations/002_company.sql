-- A company of 400 and two years of its spending: 40,000 expenses, made from arithmetic
-- so that everyone gets the same ones. Dates count back from the first visit.
insert into people values
  (1, 'Maya Okafor', 'Field engineer', 'Field Operations'),
  (2, 'Theo Lindqvist', 'Operations manager', 'Field Operations'),
  (3, 'Priya Raman', 'Financial controller', 'Finance'),
  (4, 'Sam Whitlock', 'IT administrator', 'IT');

with recursive
  first(i, v) as (values (0,'Ana'),(1,'Ben'),(2,'Carla'),(3,'Dev'),(4,'Elif'),(5,'Farid'),(6,'Grace'),(7,'Hugo'),(8,'Ines'),(9,'Jonas'),(10,'Keiko'),(11,'Leo'),(12,'Mina'),(13,'Noor'),(14,'Oscar'),(15,'Paula'),(16,'Quinn'),(17,'Rosa'),(18,'Stefan'),(19,'Tara')),
  last(i, v) as (values (0,'Abbott'),(1,'Bauer'),(2,'Castillo'),(3,'Dubois'),(4,'Eriksen'),(5,'Fontana'),(6,'Garcia'),(7,'Haddad'),(8,'Ito'),(9,'Jensen'),(10,'Kowalski'),(11,'Larsen'),(12,'Mbeki'),(13,'Novak'),(14,'Osei'),(15,'Petrov'),(16,'Quiroga'),(17,'Rossi'),(18,'Silva')),
  dept(i, v, t) as (values (0,'Field Operations','Field engineer'),(1,'Sales','Account manager'),(2,'Engineering','Engineer'),(3,'Marketing','Campaign lead'),(4,'Support','Support specialist'),(5,'People','Recruiter'),(6,'Finance','Accountant'),(7,'Logistics','Planner')),
  n(n) as (select 5 union all select n + 1 from n where n < 400)
insert into people
select n, first.v || ' ' || last.v, dept.t, dept.v
from n join first on first.i = n % 20 join last on last.i = n % 19 join dept on dept.i = (n * 7) % 8;

with recursive
  shop(i, m, c, scale) as (values
    (0,'Northline Rail','Travel',4.6),(1,'Hotel Adler','Lodging',5.4),(2,'Skyway Air','Travel',6.0),(3,'Corner Kitchen','Meals',3.4),(4,'Bento Bar','Meals',3.0),(5,'Office Depotis','Supplies',4.1),
    (6,'Bolt & Beam Tools','Equipment',5.6),(7,'Cabway','Travel',3.1),(8,'Cloudrack','Software',5.2),(9,'Paper & Pine','Supplies',3.5),(10,'Harbor Conference','Events',6.4),(11,'Fuelstop','Travel',4.0),(12,'Lumen Displays','Equipment',6.3)),
  r(n, x) as (select 1, 48271 union all select n + 1, (x * 48271) % 2147483647 from r where n < 40000),
  e as (
    select n, x, (x * 48271) % 2147483647 as y, ((x % 65521) * 32719) % 65537 as z,
      cast(strftime('%s', 'now') as integer) * 1000 - 3600000 - cast((40000 - n) * 1576800.0 as integer) as at
    from r)
insert into expenses (id, person_id, merchant, category, cents, status, submitted_at)
select n, 1 + (y % 400), m, c,
  max(180, cast(100 * exp(scale + 0.9 * ((x % 10007) / 10007.0 + (y % 10009) / 10009.0 + z / 65537.0 - 1.5) * 2) as integer)),
  case when n < 38800 then case when z % 23 = 0 then 'rejected' else 'paid' end
    when z % 19 = 0 then 'rejected' when z % 5 < 2 then 'approved' when z % 5 = 2 then 'paid' else 'submitted' end,
  at
from e join shop on shop.i = (x / 1000) % 13
order by n;

-- Large expenses that a manager has signed wait for finance.
update expenses set status = 'countersign' where id > 38800 and status = 'submitted' and cents > 100000 and id % 2 = 0;

-- A few things for month-end close to find.
insert into expenses (person_id, merchant, category, cents, note, status, submitted_at)
select person_id, merchant, category, cents, note, status, submitted_at + 5400000 from expenses where id in (39111, 39222, 39407, 39533);

-- Indexes come last: filling a table is faster without them.
create index expenses_by_status on expenses (status, submitted_at desc);
create index expenses_by_person on expenses (person_id, submitted_at desc);
create index expenses_by_date on expenses (submitted_at desc);
