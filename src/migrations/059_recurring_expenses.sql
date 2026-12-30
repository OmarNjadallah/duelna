-- An expense that comes back every month, such as rent. Each month it is written among the expenses by itself, until somebody stops it.
create table recurring_expenses (
  id bigint generated always as identity primary key,
  venue_id bigint not null references venues on delete cascade,
  category text not null,
  amount_minor int not null check (amount_minor > 0),
  note text not null default '',
  -- The day it was paid the first time. A shorter month takes its last day.
  day smallint not null check (day between 1 and 31),
  next_on date not null,
  stopped_at timestamptz,
  added_by bigint references users on delete set null,
  created_at timestamptz not null default now()
);
create index recurring_expenses_venue on recurring_expenses (venue_id);
create index recurring_expenses_due on recurring_expenses (next_on) where stopped_at is null;
alter table expenses add column recurring_id bigint references recurring_expenses on delete set null;
create index expenses_recurring on expenses (recurring_id) where recurring_id is not null;
