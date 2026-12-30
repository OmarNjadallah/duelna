-- Friends pay for a booking together before it is confirmed. The court is held while their shares come in.
create table pools (
  id bigint generated always as identity primary key,
  -- In the address that friends open.
  token text not null unique,
  people int not null check (people between 2 and 20),
  sum_minor int not null check (sum_minor > 0),
  -- When everything was in and the booking was confirmed.
  done_at timestamptz,
  created_at timestamptz not null default now()
);
create table pool_shares (
  id bigint generated always as identity primary key,
  pool_id bigint not null references pools on delete cascade,
  name text not null,
  -- Whoever booked can pay for those who are missing.
  people int not null default 1 check (people between 1 and 20),
  amount_minor int not null check (amount_minor > 0),
  method text not null check (method in ('cliq','online')),
  -- sent: they say so, and the venue has not seen it yet. in: it is there. gone: it never arrived. back: the venue gave it back.
  state text not null check (state in ('sent','in','gone','back')),
  -- Paid by whoever booked, on any of their devices.
  own boolean not null default false,
  -- Known only to the browser that paid.
  key text not null unique,
  created_at timestamptz not null default now()
);
create index pool_shares_pool on pool_shares (pool_id);
-- Courts booked in one go share one pool.
alter table bookings add column pool_id bigint references pools on delete set null;
create index bookings_pool on bookings (pool_id) where pool_id is not null;
