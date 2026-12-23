-- Every commit that was tested
create table runs (
  id integer primary key,
  hash text not null,
  message text not null,
  passed integer not null,
  failed integer not null,
  ms integer not null,
  at integer not null,
  result text not null, -- a dot or an x for each test
  error text not null   -- what went wrong first
);
-- A copy of the repository, for the day when the machine is gone
create table backup (id integer primary key check (id = 1), bundle blob not null);
