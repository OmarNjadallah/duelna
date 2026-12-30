-- A weekly hour a venue gives to open games. Each week it becomes a game anyone can join,
-- and the court goes back on sale if too few people joined a day before.
create table open_hours (
  id bigint generated always as identity primary key,
  court_id bigint not null references courts on delete cascade,
  added_by bigint not null references users,
  weekday int not null check (weekday between 0 and 6),
  start_min int not null,
  minutes int not null check (minutes between 30 and 240),
  mode text not null default 'casual' check (mode in ('casual','ranked','arcade')),
  spots int not null check (spots between 2 and 40),
  min_players int not null check (min_players between 1 and spots),
  -- What each player pays the venue.
  share_minor int not null check (share_minor >= 0),
  active boolean not null default true,
  created_at timestamptz not null default now()
);
alter table matches add column open_hour_id bigint references open_hours;
alter table matches add column open_day date;
-- True once the day-before check has let the game go ahead.
alter table matches add column open_kept boolean not null default false;
create unique index one_open_game_a_day on matches (open_hour_id, open_day);

-- A private link the front desk can use to answer requests without an account.
alter table venues add column desk_token text unique;
