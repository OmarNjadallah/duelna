-- Women-only games: the host lets each person in. Until then they are 'asking', and nobody sees a number.
alter table match_players drop constraint match_players_state_check;
alter table match_players add constraint match_players_state_check check (state in ('in','waiting','invited','asking'));
-- The host chose this person, by inviting them or by letting them in.
alter table match_players add column approved boolean not null default false;
-- In a team match, the team whose captain is asking.
alter table match_players add column team_id bigint references teams;

-- People the host took out of a game, who cannot come back unless the host changes their mind.
create table match_removed (
  match_id bigint not null references matches on delete cascade,
  user_id bigint not null references users on delete cascade,
  primary key (match_id, user_id)
);
-- Keeps two people out of each other's games.
create table blocks (
  user_id bigint not null references users on delete cascade,
  blocked_id bigint not null references users on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, blocked_id),
  check (user_id <> blocked_id)
);
create index blocks_other on blocks (blocked_id);

-- Women-only and men-only games rest on this answer. The first one is free, a later change waits for an admin.
alter table users add column gender_set boolean not null default false;
update users set gender_set = true where gender is not null;
create table gender_requests (
  user_id bigint primary key references users on delete cascade,
  wanted text not null check (wanted in ('woman','man')),
  created_at timestamptz not null default now()
);
