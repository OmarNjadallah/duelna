-- Courts and fields that belong to everybody. Nobody can reserve one here: people only say when they will be there, and others join them.
create table public_courts (
  id bigint generated always as identity primary key,
  city_id bigint not null references cities,
  slug text not null unique,
  name_en text not null,
  name_ar text,
  area text,
  sports text[] not null,
  courts int not null default 1 check (courts between 1 and 40),
  lat double precision,
  lng double precision,
  surface text,
  lights boolean,
  -- yes: a report has people playing there. book: the city wants a booking first. ask: a public court, but nobody says how it may be used.
  open text not null default 'ask' check (open in ('yes','book','ask')),
  -- Where to book it, the hours of the park, whether a source says it is free, and days for families only.
  facts jsonb not null default '{}',
  -- The same place on the list of venues to call. It shows once, as a public court.
  venue_slug text,
  sources text[] not null default '{}',
  checked_on date,
  is_sample boolean not null default false,
  -- Taken off the list, while old games still point at it.
  hidden boolean not null default false
);
create index public_courts_city on public_courts (city_id) where not hidden;

alter table matches add column public_id bigint references public_courts;
create index matches_public on matches (public_id, starts_at) where public_id is not null;

-- Somebody who said they would play and did not come.
alter table match_players drop constraint match_players_state_check;
alter table match_players add constraint match_players_state_check check (state in ('in','waiting','invited','asking','absent'));

-- The score while a game is on: one letter for every point, so the last one can be taken back. One person counts, the others watch.
create table live_scores (
  match_id bigint primary key references matches on delete cascade,
  keeper_id bigint references users,
  log text not null default '',
  started_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- "Who played better?", answered by the people who were in that game. Nobody is ever shown who answered what.
create table peer_votes (
  match_id bigint not null references matches on delete cascade,
  voter_id bigint not null references users,
  a_id bigint not null references users,
  b_id bigint not null references users,
  better text not null check (better in ('a','b','same','skip')),
  created_at timestamptz not null default now(),
  primary key (match_id, voter_id, a_id, b_id),
  check (a_id < b_id and voter_id not in (a_id, b_id))
);
-- One row for each person who answered, with whether they would play with these people again.
create table match_feels (
  match_id bigint not null references matches on delete cascade,
  user_id bigint not null references users,
  again boolean,
  created_at timestamptz not null default now(),
  primary key (match_id, user_id)
);
-- When the answers of a game went into the levels. They do so once, all together.
alter table results add column votes_at timestamptz;
