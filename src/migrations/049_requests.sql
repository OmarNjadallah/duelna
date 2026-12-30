-- What public sources say about the courts of a venue that hasn't joined, to draw them on the map. Never used for free times or prices.
alter table venues add column draft jsonb;
-- "Is this time free?", asked from somebody's own WhatsApp at a venue that hasn't joined. The link in that message opens it. It is a question and never a booking.
create table court_requests (
  id bigint generated always as identity primary key,
  token text not null unique,
  venue_id bigint not null references venues(id) on delete cascade,
  sport text not null,
  starts timestamptz not null,
  ends timestamptz not null,
  name text not null default '',
  created_at timestamptz not null default now(),
  -- Whoever has the link can answer, so this is what the link was told and not a promise of the venue.
  answer text check (answer in ('yes','no')),
  note text not null default '',
  answered_at timestamptz
);
create index court_requests_venue on court_requests (venue_id, created_at);
