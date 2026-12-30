-- A venue's loyalty card: so many games played, and the next one is free. (064 is taken by a branch that is open at the same time.)
create table loyalty (
  venue_id bigint primary key references venues on delete cascade,
  -- Which game is the free one: with 10, nine are played and the tenth is free.
  goal int not null check (goal between 3 and 20),
  -- The longest booking the free game pays for.
  minutes int not null default 90 check (minutes between 30 and 480),
  -- The colour of the card, by name.
  look text not null default 'blue',
  -- Empty while the venue hands out cards. Whoever has one keeps it.
  closed_at timestamptz,
  created_at timestamptz not null default now()
);
-- One card for each number at each venue. How many games are on it is never stored: it is counted from the bookings after `after_at`.
create table loyalty_cards (
  id bigint generated always as identity primary key,
  venue_id bigint not null references venues on delete cascade,
  phone text not null,
  customer_name text not null,
  -- The rule this round of the card was started with.
  goal int not null check (goal between 3 and 20),
  -- In the private address of the card.
  token text not null unique,
  -- In the picture that the front desk scans. It opens nothing for anybody else.
  code text not null unique,
  after_at timestamptz not null,
  after_id bigint not null default 0,
  created_at timestamptz not null default now(),
  unique (venue_id, phone)
);
-- A free game is a package with one game that cost nothing, so it is used, given back and counted like any other.
alter table passes add column gift boolean not null default false;
