-- What whoever runs the site keeps for themselves: the venues they talk to, what the site costs, and the weekly emails.
-- Only admins see any of it. Nothing here writes to a venue by itself.

-- One line for each operator to talk to. The facts come from a file an admin loads; the stage, the notes and the next step are theirs.
create table outreach (
  id bigint generated always as identity primary key,
  -- Stays the same when a newer file is loaded: "amman/some-club".
  key text not null unique,
  city text not null,
  tier text not null default 'B' check (tier in ('A','B','C')),
  place int not null default 0,
  facts jsonb not null,
  stage text not null default 'new' check (stage in ('new','no_answer','talked','visit','interested','joined','no','wrong')),
  next_on date,
  touched_at timestamptz,
  created_at timestamptz not null default now()
);
create index outreach_city on outreach (city, tier, place);
create table outreach_log (
  id bigint generated always as identity primary key,
  outreach_id bigint not null references outreach on delete cascade,
  at timestamptz not null default now(),
  stage text not null,
  note text not null default ''
);
create index outreach_log_of on outreach_log (outreach_id, id desc);

-- A subscription, and every payment that was really made. A payment is only checked once somebody held it against the bill.
create table subscriptions (
  id bigint generated always as identity primary key,
  key text not null unique,
  what text not null,
  price_minor int check (price_minor >= 0),
  currency text not null check (currency in ('USD','JOD')),
  every text not null check (every in ('month','year')),
  status text not null check (status in ('paying','planned','undecided','stopped')),
  started_on date,
  category text not null default 'hosting',
  note text not null default ''
);
create table spending (
  id bigint generated always as identity primary key,
  key text not null unique,
  what text not null,
  amount_minor int not null check (amount_minor > 0),
  currency text not null check (currency in ('USD','JOD')),
  paid_on date not null,
  category text not null,
  note text not null default '',
  checked boolean not null default false,
  subscription_id bigint references subscriptions on delete set null
);
create index spending_day on spending (paid_on);
-- Costs that may come. Without a price they are only a name.
create table planned_costs (
  id bigint generated always as identity primary key,
  key text not null unique,
  what text not null,
  amount_minor int check (amount_minor > 0),
  currency text not null check (currency in ('USD','JOD')),
  needed_by date,
  note text not null default ''
);

-- Where a venue wants its weekly email, and whether it wants one.
create table weekly_to (
  venue_id bigint primary key references venues on delete cascade,
  email text not null default '',
  lang text not null default 'en',
  off boolean not null default false
);
-- What was sent, as it was sent. An admin sends it from their own mail and says so here.
create table weekly_sent (
  venue_id bigint not null references venues on delete cascade,
  week date not null,
  at timestamptz not null default now(),
  email text not null,
  body text not null,
  primary key (venue_id, week)
);
