-- Every version of the program that worked
create table versions (
  id integer primary key,
  code text not null,
  at integer not null
);
