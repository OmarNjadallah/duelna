-- What somebody without an account asks for: to run a venue on our list, to add one, or a new link to their own account. An admin answers.
create table venue_asks (
  id bigint generated always as identity primary key,
  kind text not null check (kind in ('claim','add','link')),
  venue_id bigint references venues(id) on delete cascade,
  venue_name text not null default '',
  sport text not null default '',
  place text not null default '',
  name text not null default '',
  phone text not null,
  lang text not null default 'en',
  created_at timestamptz not null default now(),
  done_at timestamptz,
  approved boolean,
  sent_at timestamptz
);
create index venue_asks_open on venue_asks (id) where done_at is null;
create index venue_asks_phone on venue_asks (phone, created_at);
-- How often one visitor used a form that is open to everybody. The visitor is a keyed hash of their address and is forgotten after two days.
create table visitor_tries (
  kind text not null,
  visitor text not null,
  at timestamptz not null default now()
);
create index visitor_tries_who on visitor_tries (kind, visitor, at);
-- A code for a booking and a code for signing in no longer get in each other's way.
alter table login_codes add column use text not null default '';
-- A sign-in link that also brings a venue. Whoever else was in the account is signed out first, because its number was never proven.
alter table invites add column takes_over bigint references venues(id) on delete cascade;
-- An admin's link into an account whose number nobody proved signs out whoever else is in it, because the number may have been typed by a stranger.
alter table invites add column alone boolean not null default false;
-- Which visitor asked for a time without an account, as the same keyed hash. It is forgotten with the counts above.
alter table bookings add column visitor text;
