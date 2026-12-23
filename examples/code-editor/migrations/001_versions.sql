-- Every version of the program that worked
create table versions (
  id integer primary key,
  code text not null,
  picture text not null, -- what it printed
  ms integer not null,   -- how long Linux took to compile and run it
  at integer not null
);
