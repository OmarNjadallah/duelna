-- What a venue sells next to its courts: water, balls, a racket for an hour. Customers add it to a booking and pay for it at the venue, together with the court.
create table shop_items (
  id bigint generated always as identity primary key,
  venue_id bigint not null references venues on delete cascade,
  -- What it is, which gives it its picture and, without a name of its own, its name in both languages.
  kind text not null check (kind in ('water','drink','coffee','snack','balls','racket','towel','bibs','other')),
  name text check (length(name) between 1 and 40),
  price_minor int not null check (price_minor >= 0),
  -- Sold out for now. The venue still sees it.
  sold_out boolean not null default false,
  closed_at timestamptz,
  created_at timestamptz not null default now(),
  check (kind <> 'other' or name is not null)
);
create index shop_items_venue on shop_items (venue_id);
-- The items of a booking, with the name and the price they had when they were added.
create table booking_items (
  booking_id bigint not null references bookings on delete cascade,
  item_id bigint not null references shop_items on delete cascade,
  kind text not null,
  name text,
  price_minor int not null check (price_minor >= 0),
  qty int not null check (qty between 1 and 40),
  created_at timestamptz not null default now(),
  primary key (booking_id, item_id)
);
create index booking_items_item on booking_items (item_id);
-- How much of price_minor is for items. The price of a booking stays everything it costs, so whatever takes money or counts debts, the version before this one too, asks for the right sum.
alter table bookings add column shop_minor int not null default 0 check (shop_minor >= 0), add column items_given_at timestamptz;

-- A package pays for the court and never for the items: the same as before, with the price of the court alone.
create or replace function pass_follows() returns trigger language plpgsql as $$
declare u record; need int; used int; rest int; court int; pays int; keep boolean;
begin
  if isempty(new.during) then return new; end if;
  court := new.price_minor - new.shop_minor;
  if new.status = old.status and court = old.price_minor - old.shop_minor and new.during = old.during then return new; end if;
  select x.id, x.games, x.pass_id, x.payment_id, p.amount_minor amount into u from pass_uses x join payments p on p.id=x.payment_id where x.booking_id=new.id and x.undone_at is null;
  if not found then return new; end if;
  rest := new.paid_minor - u.amount;
  -- Money that came in for the court beside the package. The rest of it was for items.
  pays := court - least(rest, greatest(old.price_minor - old.shop_minor - u.amount, 0));
  keep := new.status not in ('cancelled','declined','expired') and pays > 0;
  if keep then
    perform 1 from passes where id=u.pass_id for update;
    select ceil(extract(epoch from upper(new.during)-lower(new.during)) / 60 / s.minutes)::int, s.games - coalesce((select sum(o.games) from pass_uses o where o.pass_id=s.id and o.undone_at is null and o.id <> u.id), 0) into need, used from passes s where s.id=u.pass_id;
    if need <> u.games and need > used then keep := false; end if;
  end if;
  if keep then
    if need <> u.games then update pass_uses set games=need where id=u.id; end if;
    update payments set amount_minor=pays where id=u.payment_id and amount_minor <> pays;
    new.paid_minor := rest + pays;
  else
    update pass_uses set undone_at=now() where id=u.id;
    insert into payments (booking_id, amount_minor, method, undoes) values (new.id, -u.amount, 'pass', u.payment_id);
    new.paid_minor := rest;
  end if;
  return new;
end $$;

-- Several courts booked in one go keep their items on one of them. When that court is called off and another still stands, the items go there: the people still come.
create function items_follow() returns trigger language plpgsql as $$
declare other bigint; sum int;
begin
  select id into other from bookings where party=new.party and id<>new.id and kind='booking' and status in ('pending','confirmed') order by id limit 1;
  if other is null then return null; end if;
  insert into booking_items (booking_id, item_id, kind, name, price_minor, qty, created_at) select other, item_id, kind, name, price_minor, qty, created_at from booking_items where booking_id=new.id
    on conflict (booking_id, item_id) do update set qty=least(40, booking_items.qty + excluded.qty);
  delete from booking_items where booking_id=new.id;
  select coalesce(sum(price_minor * qty), 0) into sum from booking_items where booking_id=other;
  update bookings set price_minor=price_minor-shop_minor, first_price_minor=first_price_minor-shop_minor, shop_minor=0 where id=new.id;
  update bookings set price_minor=price_minor-shop_minor+sum, first_price_minor=first_price_minor-shop_minor+sum, shop_minor=sum, items_given_at=null where id=other;
  return null;
end $$;
create trigger items_follow after update of status on bookings for each row when (new.shop_minor > 0 and new.party is not null and new.status in ('cancelled','declined','expired') and old.status in ('pending','confirmed')) execute function items_follow();
