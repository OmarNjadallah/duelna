-- Hours and prices that differ from a court's own, on a weekday or between two dates. Whatever is empty stays as it was.
create table court_rules (
  id bigint generated always as identity primary key,
  court_id bigint not null references courts on delete cascade,
  -- Rows made together, so they can be taken back together.
  batch text not null,
  name text not null default '',
  weekday int check (weekday between 0 and 6),
  from_day date,
  to_day date,
  closed boolean not null default false,
  open_min int check (open_min between 0 and 1439),
  close_min int,
  price_minor int check (price_minor >= 0),
  peak_price_minor int check (peak_price_minor >= 0),
  peak_from_min int,
  check ((weekday is null) <> (from_day is null) and (from_day is null) = (to_day is null) and from_day <= to_day),
  check ((open_min is null) = (close_min is null) and close_min > open_min and close_min <= 1800),
  check (peak_price_minor is null or (price_minor is not null and peak_from_min is not null)),
  constraint one_period_at_a_time exclude using gist (court_id with =, daterange(from_day, to_day, '[]') with &&) where (from_day is not null)
);
create unique index one_rule_a_weekday on court_rules (court_id, weekday) where weekday is not null;

-- The venue gave this booking another time, so the customer may cancel it until it starts.
alter table bookings add column moved boolean not null default false;
alter table bookings drop constraint bookings_tell_check;
alter table bookings add constraint bookings_tell_check check (tell in ('yes','no','off','moved'));
