create table people (
  id integer primary key,
  name text not null,
  title text not null,
  department text not null
);

-- An expense goes submitted → countersign (over the limit only) → approved → paid, or it is rejected.
create table expenses (
  id integer primary key,
  person_id integer not null references people,
  merchant text not null,
  category text not null,
  cents integer not null check (cents > 0),
  note text not null default '',
  status text not null check (status in ('submitted', 'countersign', 'approved', 'paid', 'rejected')),
  flag text,
  submitted_at integer not null
);

create table signatures (
  id integer primary key,
  expense_id integer not null references expenses on delete cascade,
  person_id integer not null references people,
  action text not null,
  at integer not null
);
create index signatures_by_expense on signatures (expense_id);
