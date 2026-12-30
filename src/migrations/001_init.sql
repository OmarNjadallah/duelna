create extension if not exists btree_gist;

-- A city brings its own time zone, currency and dialling code, so opening in a new
-- place means adding a row here.
create table cities (
  id bigint generated always as identity primary key,
  slug text not null unique,
  name_en text not null,
  name_ar text,
  country text not null,
  tz text not null,
  currency text not null,
  dial text not null,
  created_at timestamptz not null default now()
);
insert into cities (slug,name_en,name_ar,country,tz,currency,dial) values ('amman','Amman','عمّان','JO','Asia/Amman','JOD','962');

create table users (
  id bigint generated always as identity primary key,
  phone text not null unique,
  name text not null default '',
  gender text check (gender in ('woman','man')),
  lang text not null default 'en',
  city_id bigint references cities,
  xp int not null default 0,
  is_admin boolean not null default false,
  created_at timestamptz not null default now()
);

create table login_codes (
  id bigint generated always as identity primary key,
  phone text not null,
  code_hash text not null,
  attempts int not null default 0,
  used boolean not null default false,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index login_codes_phone on login_codes (phone, created_at);

create table sessions (
  token_hash text primary key,
  user_id bigint not null references users on delete cascade,
  expires_at timestamptz not null
);

-- level runs 1 (new) to 5 (competitive)
create table user_sports (
  user_id bigint not null references users on delete cascade,
  sport text not null,
  level int not null check (level between 1 and 5),
  primary key (user_id, sport)
);

-- 'listed' venues show contact details only. 'live' venues have agreed to take
-- bookings here, so they alone show times, prices and a booking button.
create table venues (
  id bigint generated always as identity primary key,
  city_id bigint not null references cities,
  slug text not null unique,
  name_en text not null,
  name_ar text,
  area text,
  address text,
  lat double precision,
  lng double precision,
  phones text[] not null default '{}',
  whatsapp text,
  instagram text,
  website text,
  booking_url text,
  sports text[] not null default '{}',
  -- What we were told rather than what the booking engine uses.
  hours_note text,
  courts_note text,
  public_booking text not null default 'yes' check (public_booking in ('yes','likely','unconfirmed','members')),
  email text,
  facebook text,
  sources text[] not null default '{}',
  checked_on date,
  status text not null default 'listed' check (status in ('listed','live','hidden')),
  auto_confirm boolean not null default true,
  -- Players can cancel a confirmed booking themselves until this many hours before.
  cancel_hours int not null default 6 check (cancel_hours between 0 and 72),
  hold_minutes int not null default 120,
  -- Percent of tax already inside the prices, for the accounts page.
  tax_percent numeric not null default 0 check (tax_percent between 0 and 50),
  feed_token text unique,
  is_sample boolean not null default false,
  created_at timestamptz not null default now()
);

create table venue_staff (
  venue_id bigint not null references venues on delete cascade,
  user_id bigint not null references users on delete cascade,
  primary key (venue_id, user_id)
);

create table venue_claims (
  id bigint generated always as identity primary key,
  venue_id bigint not null references venues on delete cascade,
  user_id bigint not null references users on delete cascade,
  note text not null default '',
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  created_at timestamptz not null default now()
);
create unique index one_pending_claim on venue_claims (venue_id, user_id) where status = 'pending';

-- Opening hours are minutes from midnight of the day they belong to, so a court
-- that closes at 1:30 am has close_min = 1530. Money is a whole number
-- of the currency's smallest unit: fils for JOD, cents for USD.
create table courts (
  id bigint generated always as identity primary key,
  venue_id bigint not null references venues on delete cascade,
  name text not null,
  sport text not null,
  open_min int not null default 540 check (open_min between 0 and 1439),
  close_min int not null default 1440,
  price_minor int not null check (price_minor >= 0),
  peak_price_minor int check (peak_price_minor >= 0),
  peak_from_min int,
  active boolean not null default true,
  -- Where the court sits on the venue's map, in map squares.
  map_x int, map_y int, map_w int, map_h int,
  -- A calendar from other booking software. Its events close this court.
  calendar_url text,
  calendar_synced_at timestamptz,
  calendar_error text,
  check (close_min > open_min and close_min <= 1800)
);

create table bookings (
  id bigint generated always as identity primary key,
  court_id bigint not null references courts on delete cascade,
  during tstzrange not null,
  kind text not null default 'booking' check (kind in ('booking','block')),
  status text not null check (status in ('pending','confirmed','completed','no_show','cancelled','declined','expired')),
  source text not null check (source in ('web','assistant','venue','calendar')),
  user_id bigint references users,
  customer_name text not null default '',
  customer_phone text,
  note text not null default '',
  price_minor int not null default 0,
  -- Always the sum of this booking's payments.
  paid_minor int not null default 0 check (paid_minor >= 0),
  series_id text,
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  -- The database, not the app, is what makes a double booking impossible.
  constraint no_double_booking exclude using gist (court_id with =, during with &&)
    where (status in ('pending','confirmed','completed','no_show'))
);
create index bookings_court on bookings (court_id, lower(during));
create table payments (
  id bigint generated always as identity primary key,
  booking_id bigint not null references bookings on delete cascade,
  -- Negative for a refund.
  amount_minor int not null check (amount_minor <> 0),
  method text not null,
  taken_by bigint references users,
  created_at timestamptz not null default now()
);
create index payments_booking on payments (booking_id);
create table expenses (
  id bigint generated always as identity primary key,
  venue_id bigint not null references venues on delete cascade,
  spent_on date not null,
  category text not null,
  amount_minor int not null check (amount_minor > 0),
  note text not null default '',
  added_by bigint references users,
  created_at timestamptz not null default now()
);
create index expenses_venue on expenses (venue_id, spent_on);
create index bookings_user on bookings (user_id);

create table teams (
  id bigint generated always as identity primary key,
  name text not null,
  sport text not null,
  level int not null check (level between 1 and 5),
  area text,
  city_id bigint not null references cities,
  mu double precision not null default 25,
  sigma double precision not null default 8.3333,
  played int not null default 0,
  won int not null default 0,
  captain_id bigint not null references users,
  invite_code text not null unique,
  created_at timestamptz not null default now()
);
create table team_members (
  team_id bigint not null references teams on delete cascade,
  user_id bigint not null references users on delete cascade,
  primary key (team_id, user_id)
);

-- One table for every kind of match: 'players' fills individual spots,
-- 'teams' waits for a second team to accept.
create table matches (
  id bigint generated always as identity primary key,
  city_id bigint not null references cities,
  -- ranked moves ratings. arcade deals power cards to use during the match.
  mode text not null default 'casual' check (mode in ('casual','ranked','arcade')),
  boosted_until timestamptz,
  kind text not null check (kind in ('players','teams')),
  sport text not null,
  host_id bigint not null references users,
  home_team_id bigint references teams,
  away_team_id bigint references teams,
  booking_id bigint references bookings,
  -- Where the host plans to play when the court is not booked through us. Any listed venue can be named.
  venue_id bigint references venues,
  host_booked boolean not null default false,
  starts_at timestamptz not null,
  minutes int not null check (minutes between 30 and 240),
  area text,
  spots int not null check (spots between 2 and 40),
  guests int not null default 0 check (guests >= 0),
  level_min int not null default 1,
  level_max int not null default 5,
  who text not null default 'anyone' check (who in ('anyone','women','men')),
  share_minor int not null default 0 check (share_minor >= 0),
  note text not null default '',
  status text not null default 'open' check (status in ('open','cancelled')),
  is_sample boolean not null default false,
  created_at timestamptz not null default now(),
  check (level_min <= level_max),
  check (kind <> 'teams' or home_team_id is not null),
  -- A ranked game needs a real account in every place and two even sides.
  check (mode <> 'ranked' or kind = 'teams' or (guests = 0 and spots % 2 = 0))
);
create index matches_when on matches (starts_at) where status = 'open';

create table match_players (
  match_id bigint not null references matches on delete cascade,
  user_id bigint not null references users on delete cascade,
  state text not null check (state in ('in','waiting','invited')),
  side text check (side in ('a','b')),
  double_xp boolean not null default false,
  joined_at timestamptz not null default clock_timestamp(),
  primary key (match_id, user_id)
);

-- "I want to play": how one player asks to be found.
create table player_posts (
  id bigint generated always as identity primary key,
  city_id bigint not null references cities,
  user_id bigint not null references users on delete cascade,
  sport text not null,
  days int[] not null,
  from_min int not null,
  to_min int not null,
  area text,
  note text not null default '',
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  unique (user_id, sport)
);

create table oauth_clients (
  id text primary key,
  name text not null,
  redirect_uris text[] not null,
  created_at timestamptz not null default now()
);
create table oauth_grants (
  id bigint generated always as identity primary key,
  client_id text not null references oauth_clients on delete cascade,
  user_id bigint not null references users on delete cascade,
  revoked boolean not null default false,
  created_at timestamptz not null default now()
);
create table oauth_tokens (
  token_hash text primary key,
  kind text not null check (kind in ('code','access','refresh')),
  grant_id bigint not null references oauth_grants on delete cascade,
  redirect_uri text,
  challenge text,
  used boolean not null default false,
  expires_at timestamptz not null
);

-- ---- Ranks, streaks and rewards ----

create table seasons (
  id int primary key,
  starts_at timestamptz not null
);
-- Season 0 is the preseason.
insert into seasons values (0, '2026-12-01T00:00:00Z'), (1, '2027-02-01T00:00:00Z');

create table ratings (
  user_id bigint not null references users on delete cascade,
  sport text not null,
  season int not null references seasons,
  mu double precision not null,
  sigma double precision not null,
  played int not null default 0,
  won int not null default 0,
  primary key (user_id, sport, season)
);
create index ratings_ladder on ratings (sport, season);

-- One result per match. It counts once someone from the other side confirms it.
create table results (
  match_id bigint primary key references matches on delete cascade,
  winner text not null check (winner in ('a','b','draw')),
  score text not null default '',
  reported_by bigint not null references users,
  reporter_side text not null check (reporter_side in ('a','b')),
  status text not null check (status in ('pending','confirmed','disputed')),
  confirmed_by bigint references users,
  counted_for_rank boolean not null default false,
  created_at timestamptz not null default now(),
  confirmed_at timestamptz
);
-- What each player got out of a confirmed match. Streaks and quests are read from here.
create table player_results (
  match_id bigint not null references matches on delete cascade,
  user_id bigint not null references users on delete cascade,
  sport text not null,
  outcome text not null check (outcome in ('won','lost','drew')),
  hosted boolean not null default false,
  new_people int not null default 0,
  xp int not null,
  points_before int,
  points_after int,
  week date not null,
  played_at timestamptz not null,
  primary key (match_id, user_id)
);
create index player_results_user on player_results (user_id, week);
create table shielded_weeks (
  user_id bigint not null references users on delete cascade,
  week date not null,
  primary key (user_id, week)
);
create table power_ups (
  user_id bigint not null references users on delete cascade,
  kind text not null check (kind in ('shield','double_xp','spotlight')),
  qty int not null default 0 check (qty >= 0),
  primary key (user_id, kind)
);
create table quests_done (
  user_id bigint not null references users on delete cascade,
  week date not null,
  quest text not null,
  primary key (user_id, week, quest)
);
create table match_cards (
  match_id bigint not null references matches on delete cascade,
  side text not null check (side in ('a','b')),
  card text not null,
  used_at timestamptz,
  primary key (match_id, side, card)
);

-- Quick match: people waiting to be grouped.
create table tickets (
  id bigint generated always as identity primary key,
  user_id bigint not null unique references users on delete cascade,
  city_id bigint not null references cities,
  sport text not null,
  mode text not null check (mode in ('casual','ranked','arcade')),
  who text not null default 'anyone' check (who in ('anyone','women','men')),
  day date not null,
  from_min int not null,
  to_min int not null,
  match_id bigint references matches on delete set null,
  created_at timestamptz not null default now()
);

-- ---- Getting in without a text message ----
create table invites (
  id bigint generated always as identity primary key,
  token_hash text not null unique,
  -- new: opens an account. admin: the same, with admin rights. device: signs an existing person in.
  kind text not null check (kind in ('new','admin','device')),
  user_id bigint references users on delete cascade,
  label text not null default '',
  created_by bigint references users on delete set null,
  used_by bigint references users on delete set null,
  used_at timestamptz,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create table visits (
  user_id bigint not null references users on delete cascade,
  day date not null,
  primary key (user_id, day)
);

-- What people tell us is wrong on a venue's page, or that it should come down.
create table venue_reports (
  id bigint generated always as identity primary key,
  venue_id bigint not null references venues on delete cascade,
  note text not null,
  contact text not null default '',
  done boolean not null default false,
  created_at timestamptz not null default now()
);
