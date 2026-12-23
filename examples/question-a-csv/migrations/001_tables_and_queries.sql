-- One row for every file that became a table. The table itself has the same name.
-- Names that begin with app_ belong to the app: a file never gets one.
create table app_tables (
  name      text primary key collate nocase,
  file      text not null,
  rows      integer not null,
  columns   text not null,               -- JSON: [{ name, label, type }]
  notes     text not null default '[]',  -- JSON: what was changed while reading the file
  example   integer not null default 0,
  loaded_at integer not null
);

-- Every query that ran. Those with a name were saved, the others are the recent ones.
create table app_queries (
  id      integer primary key,
  name    text collate nocase unique,
  sql     text not null,
  chart   text,                          -- JSON: { kind, x, y }, or null for the automatic one
  example integer not null default 0,
  worked  integer not null default 0,    -- 1 when it has run without an error
  at      integer not null               -- when it was last used, in milliseconds
);
