insert into vans values (1, '[[1,1,0]]'), (2, '[[11,1,0]]'), (3, '[[2,6,0]]'), (4, '[[10,6,0]]');

-- A year of deliveries: 104,000 parcels, more of them in the middle of the city.
with recursive n(i) as (select 0 union all select i + 1 from n where i < 103999)
insert into parcels (x, y, van, arrives)
select (i * 7 + i / 13) % 7 + (i * 11 + i / 7) % 7, (i * 5 + i / 11) % 5 + (i * 3 + i / 17) % 4, 1 + i % 4,
  unixepoch() * 1000 - (104000 - i) * 300000
from n;

-- And the first ones of today.
insert into parcels (x, y) values
  (4, 1), (9, 0), (12, 3), (0, 4), (7, 2), (5, 5), (3, 7), (11, 5), (8, 7), (1, 3), (6, 4), (10, 2), (4, 6), (12, 7);
