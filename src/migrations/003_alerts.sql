-- What each person should hear about. The page lists them, and phones that asked get a push.
create table alerts (
  id bigint generated always as identity primary key,
  user_id bigint not null references users on delete cascade,
  kind text not null,
  match_id bigint references matches on delete cascade,
  booking_id bigint references bookings on delete cascade,
  -- Names and times for the sentence. The words themselves come from the translations.
  vars jsonb not null default '{}',
  pushed boolean not null default false,
  read_at timestamptz,
  created_at timestamptz not null default now()
);
create index alerts_user on alerts (user_id, id);
create index alerts_to_push on alerts (id) where not pushed;
-- Reminders go out once per game.
create unique index one_reminder on alerts (user_id, match_id, kind) where kind in ('soon', 'how');

create table push_devices (
  endpoint text primary key,
  user_id bigint not null references users on delete cascade,
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now()
);
create table settings (key text primary key, value text not null);

-- A new time or venue waits here until everyone in the game agrees.
create table match_changes (
  match_id bigint primary key references matches on delete cascade,
  starts_at timestamptz not null,
  minutes int not null,
  venue_id bigint references venues,
  area text,
  host_booked boolean not null default false,
  booking_id bigint references bookings,
  created_at timestamptz not null default now()
);
create table match_change_votes (
  match_id bigint not null references match_changes on delete cascade,
  user_id bigint not null references users on delete cascade,
  primary key (match_id, user_id)
);
-- Who caused it. Read through the account, so the name goes when the account does.
alter table alerts add column from_id bigint references users on delete set null;

-- Football: where each person wants to play.
alter table match_players add column pos text check (pos in ('keeper','defence','midfield','attack'));
-- Padel: the 0 to 7 level somebody already has elsewhere, which gives a closer first guess.
alter table user_sports add column outside numeric(3,2) check (outside between 0 and 7);
