-- What a venue sells ahead: a package of games paid upfront, or a membership with a lower price for some months.
create table plans (
  id bigint generated always as identity primary key,
  venue_id bigint not null references venues on delete cascade,
  kind text not null check (kind in ('package','membership')),
  name text not null,
  price_minor int not null check (price_minor >= 0),
  -- How many games are in it, and how long one of them is. A longer booking uses more than one.
  games int check (games between 1 and 500),
  minutes int not null default 60 check (minutes between 30 and 480),
  -- What a member pays less for every court.
  off_percent int check (off_percent between 1 and 100),
  months int not null check (months between 1 and 24),
  -- Empty means every sport of the venue.
  sport text,
  -- For lessons with a coach, and not for the court alone.
  lessons boolean not null default false,
  closed_at timestamptz,
  created_at timestamptz not null default now(),
  check ((kind='package' and games is not null and off_percent is null) or (kind='membership' and games is null and off_percent is not null))
);
create index plans_venue on plans (venue_id);
-- What a customer bought. It keeps the terms of that day, so a plan that changes later changes nothing here. The phone number says whose it is.
create table passes (
  id bigint generated always as identity primary key,
  venue_id bigint not null references venues on delete cascade,
  plan_id bigint references plans on delete set null,
  kind text not null check (kind in ('package','membership')),
  name text not null,
  customer_name text not null,
  phone text not null,
  price_minor int not null check (price_minor >= 0),
  games int, minutes int not null, off_percent int, sport text, lessons boolean not null default false,
  starts_on date not null,
  -- The last day it can be used.
  ends_on date not null,
  sold_by bigint references users on delete set null,
  cancelled_at timestamptz,
  created_at timestamptz not null default now(),
  check (ends_on >= starts_on)
);
create index passes_holder on passes (venue_id, phone);
create table pass_payments (
  id bigint generated always as identity primary key,
  pass_id bigint not null references passes on delete cascade,
  -- Negative when it was given back.
  amount_minor int not null check (amount_minor <> 0),
  method text not null,
  taken_by bigint references users,
  cash_count_id bigint references cash_counts on delete set null,
  created_at timestamptz not null default now()
);
create index pass_payments_pass on pass_payments (pass_id);
-- A game of a package that a booking used. In the booking it is a payment with the method 'pass', which is no money: that came in when the package was sold.
create table pass_uses (
  id bigint generated always as identity primary key,
  pass_id bigint not null references passes on delete cascade,
  booking_id bigint not null references bookings on delete cascade,
  payment_id bigint not null references payments on delete cascade,
  games int not null check (games > 0),
  undone_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index pass_uses_booking on pass_uses (booking_id) where undone_at is null;
create index pass_uses_pass on pass_uses (pass_id) where undone_at is null;

-- All money a venue took, for games and for what it sold ahead. Everything that adds up income reads this.
create view money_in as
  select c.venue_id, p.id payment_id, null::bigint pass_payment_id, p.booking_id, null::bigint pass_id, c.id court_id, b.customer_name, p.amount_minor, p.method, p.created_at, p.undoes, p.cash_count_id
    from payments p join bookings b on b.id=p.booking_id join courts c on c.id=b.court_id where p.method <> 'pass'
  union all
  select s.venue_id, null, m.id, null, s.id, null, s.customer_name, m.amount_minor, m.method, m.created_at, null, m.cash_count_id
    from pass_payments m join passes s on s.id=m.pass_id;

-- However a booking ends or changes, its package follows: a game comes back when the booking is called off, and another price or length is covered again as long as games are left.
create function pass_follows() returns trigger language plpgsql as $$
declare u record; need int; used int; rest int; keep boolean;
begin
  if isempty(new.during) then return new; end if;
  if new.status = old.status and new.price_minor = old.price_minor and new.during = old.during then return new; end if;
  select x.id, x.games, x.pass_id, x.payment_id, p.amount_minor amount into u from pass_uses x join payments p on p.id=x.payment_id where x.booking_id=new.id and x.undone_at is null;
  if not found then return new; end if;
  rest := new.paid_minor - u.amount;
  keep := new.status not in ('cancelled','declined','expired') and new.price_minor > rest;
  if keep then
    perform 1 from passes where id=u.pass_id for update;
    select ceil(extract(epoch from upper(new.during)-lower(new.during)) / 60 / s.minutes)::int, s.games - coalesce((select sum(o.games) from pass_uses o where o.pass_id=s.id and o.undone_at is null and o.id <> u.id), 0) into need, used from passes s where s.id=u.pass_id;
    if need <> u.games and need > used then keep := false; end if;
  end if;
  if keep then
    if need <> u.games then update pass_uses set games=need where id=u.id; end if;
    update payments set amount_minor=new.price_minor-rest where id=u.payment_id and amount_minor <> new.price_minor-rest;
    new.paid_minor := new.price_minor;
  else
    update pass_uses set undone_at=now() where id=u.id;
    insert into payments (booking_id, amount_minor, method, undoes) values (new.id, -u.amount, 'pass', u.payment_id);
    new.paid_minor := rest;
  end if;
  return new;
end $$;
create trigger pass_follows before update of status, price_minor, during on bookings for each row execute function pass_follows();

-- Who teaches at a venue, what an hour with them costs with the court, and what they get of it.
create table coaches (
  id bigint generated always as identity primary key,
  venue_id bigint not null references venues on delete cascade,
  name text not null,
  phone text,
  price_minor int not null check (price_minor >= 0),
  -- A part of the price of a lesson, or so much for every hour.
  pay_percent int check (pay_percent between 0 and 100),
  pay_minor int check (pay_minor >= 0),
  -- In the private address of their own page.
  token text not null unique,
  closed_at timestamptz,
  created_at timestamptz not null default now(),
  check ((pay_percent is null) <> (pay_minor is null))
);
create index coaches_venue on coaches (venue_id);
-- Days a coach doesn't work.
create table coach_off (
  coach_id bigint not null references coaches on delete cascade,
  day date not null,
  primary key (coach_id, day)
);
-- A lesson is a booking with a coach. What the coach gets is kept as it was agreed on that day.
alter table bookings add column coach_id bigint references coaches on delete set null, add column coach_percent int, add column coach_minor int;
alter table bookings add constraint no_double_coach exclude using gist (coach_id with =, during with &&) where (coach_id is not null and status in ('pending','confirmed','completed','no_show'));
-- Money given to a coach is an expense like any other. Deleting it there makes it owed again.
alter table expenses add column coach_id bigint references coaches on delete set null;
create index expenses_coach on expenses (coach_id) where coach_id is not null;
