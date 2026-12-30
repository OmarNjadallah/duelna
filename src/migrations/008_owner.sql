-- What the owner says about the place, in their own words.
alter table venues add column about text not null default '';
-- Somebody added this venue here, rather than it coming from our own research.
alter table venues add column added_by bigint references users on delete set null;
-- The venue's own people have corrected its details, so a new import leaves them alone.
alter table venues add column details_by_venue boolean not null default false;

-- A price for one day only. The court's normal price is untouched and comes back by itself.
create table day_prices (
  court_id bigint not null references courts on delete cascade,
  day date not null,
  price_minor int not null check (price_minor >= 0),
  peak_price_minor int check (peak_price_minor >= 0),
  primary key (court_id, day)
);

-- What was agreed when the booking was made, kept once the venue lowers it.
alter table bookings add column first_price_minor int;

-- Who changed what, and when. Names are looked up, never copied in, so a deleted account leaves no name behind.
create table history (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  venue_id bigint not null references venues on delete cascade,
  user_id bigint references users on delete set null,
  via text not null check (via in ('site','assistant','desk','system')),
  action text not null,
  booking_id bigint references bookings on delete set null,
  data jsonb not null default '{}'
);
create index history_venue on history (venue_id, id desc);
create index history_booking on history (booking_id) where booking_id is not null;
-- The record can be added to and never rewritten, not even by our own code.
create function history_is_final() returns trigger language plpgsql as $$
begin
  -- Only forgetting a deleted person or booking is allowed.
  if tg_op = 'UPDATE' and (new.id, new.at, new.venue_id, new.via, new.action, new.data) is not distinct from (old.id, old.at, old.venue_id, old.via, old.action, old.data)
    and (new.user_id is null or new.user_id is not distinct from old.user_id) and (new.booking_id is null or new.booking_id is not distinct from old.booking_id) then return new; end if;
  raise exception 'The history cannot be changed';
end $$;
create trigger history_final before update or delete on history for each row execute function history_is_final();

-- Problems and ideas people send us.
create table feedback (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  user_id bigint references users on delete set null,
  kind text not null check (kind in ('bug','idea','praise')),
  note text not null,
  -- The page they came from and the kind of phone or computer, so a problem can be found again.
  page text not null default '',
  device text not null default '',
  lang text not null default 'en',
  via text not null default 'site' check (via in ('site','assistant')),
  done boolean not null default false
);
