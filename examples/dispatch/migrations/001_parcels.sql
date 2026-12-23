create table vans (
  id integer primary key,
  route text not null          -- [[x, y, when], …]
);

create table parcels (
  id integer primary key,
  x integer not null,
  y integer not null,
  van integer references vans,
  arrives integer              -- milliseconds since 1970
);

create index parcels_arrives on parcels (arrives);
