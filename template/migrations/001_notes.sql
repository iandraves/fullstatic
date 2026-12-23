create table notes (
  id integer primary key,
  text text not null,
  created_at text not null default current_timestamp
);
