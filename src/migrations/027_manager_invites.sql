-- Somebody who runs a venue asks another person to run it too. It counts only once the person with that number says yes.
create table manager_invites (
  id bigint generated always as identity primary key,
  venue_id bigint not null references venues on delete cascade,
  phone text not null,
  -- The link works only together with an account that has this number.
  token text not null unique,
  created_by bigint references users on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  -- Set when it was accepted or taken back.
  closed_at timestamptz
);
create unique index manager_invites_open on manager_invites (venue_id, phone) where closed_at is null;
create index manager_invites_by on manager_invites (created_by, created_at);
