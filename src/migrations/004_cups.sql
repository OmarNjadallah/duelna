-- Small knockout tournaments between teams.
create table cups (
  id bigint generated always as identity primary key,
  city_id bigint not null references cities,
  host_id bigint not null references users,
  name text not null,
  sport text not null,
  size int not null check (size in (4, 8, 16)),
  who text not null default 'anyone' check (who in ('anyone','women','men')),
  -- The first round. Later rounds follow gap days apart, or straight after each other when it is 0.
  starts_on date not null,
  start_min int not null check (start_min between 0 and 1799),
  minutes int not null check (minutes between 30 and 240),
  gap int not null check (gap between 0 and 14),
  courts int not null check (courts between 1 and 16),
  venue_id bigint references venues,
  area text,
  note text not null default '',
  status text not null default 'open' check (status in ('open','running','done','cancelled')),
  winner_id bigint references teams,
  created_at timestamptz not null default now()
);
create table cup_teams (
  cup_id bigint not null references cups on delete cascade,
  team_id bigint not null references teams,
  withdrawn boolean not null default false,
  joined_at timestamptz not null default clock_timestamp(),
  primary key (cup_id, team_id)
);
-- One row per place in the bracket. Its game is an ordinary team match, made once both teams are known.
create table cup_games (
  cup_id bigint not null references cups on delete cascade,
  round int not null,
  slot int not null,
  team_a bigint references teams,
  team_b bigint references teams,
  winner_id bigint references teams,
  -- True when the organiser decided it, or a team had nobody to play.
  walkover boolean not null default false,
  match_id bigint references matches,
  primary key (cup_id, round, slot)
);
alter table matches add column cup_id bigint references cups;
alter table alerts add column cup_id bigint references cups on delete cascade;
