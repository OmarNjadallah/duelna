-- One count of the cash a venue holds. It covers the cash taken since the count before it, so nothing has to be opened in the morning.
create table cash_counts (
  id bigint generated always as identity primary key,
  venue_id bigint not null references venues on delete cascade,
  user_id bigint references users on delete set null,
  at timestamptz not null default now(),
  -- Cash taken from here on is in this count.
  since timestamptz not null,
  -- Change that was in the drawer before.
  float_minor int not null check (float_minor >= 0),
  -- Cash from bookings, less what was given back.
  taken_minor int not null,
  -- Cash somebody took out of the drawer, for example to buy water.
  out_minor int not null check (out_minor >= 0),
  counted_minor int not null check (counted_minor >= 0),
  note text not null default '',
  -- Taken back after a mistake. The row stays, so the cash it covered is not forgotten.
  undone_at timestamptz
);
create index cash_counts_venue on cash_counts (venue_id, id desc);
-- Each payment belongs to one count at most, so none is counted twice or left out.
alter table payments add column cash_count_id bigint references cash_counts on delete set null;
create index payments_cash_count on payments (cash_count_id);
