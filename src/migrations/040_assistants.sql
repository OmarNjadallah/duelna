-- What an assistant may do for the person who let it in.
-- look: read only. ask: small things at once, big changes wait for a yes on our own page. run: everything at once.
alter table oauth_grants add column level text not null default 'ask' check (level in ('look','ask','run'));
-- Whether it sees customers' phone numbers. Connections from before this choice existed start without them.
alter table oauth_grants add column phones boolean not null default false;
-- The address it was let in to: 'all' is /mcp, 'venue' is /mcp/venue. A key for one does not open the other.
alter table oauth_grants add column place text not null default 'all' check (place in ('all','venue'));
alter table oauth_grants add column used_at timestamptz;

-- Every call an assistant makes: which tool and how it ended. Never what was in it, because that can be about customers.
create table assistant_calls (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  grant_id bigint not null references oauth_grants on delete cascade,
  tool text not null,
  -- 'started', 'ok', 'asked', 'repeat', or the reason it was refused
  outcome text not null default 'started',
  -- A fingerprint of the request, so the same payment sent twice counts once.
  same text not null default ''
);
create index assistant_calls_grant on assistant_calls (grant_id, at);
create index assistant_calls_at on assistant_calls (at);

-- Big changes waiting for the person's own yes.
create table assistant_asks (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  grant_id bigint not null references oauth_grants on delete cascade,
  user_id bigint not null references users on delete cascade,
  venue_id bigint not null references venues on delete cascade,
  tool text not null,
  args jsonb not null,
  same text not null,
  status text not null default 'waiting' check (status in ('waiting','done','no','failed')),
  reason text not null default '',
  answered_at timestamptz
);
create unique index one_ask on assistant_asks (grant_id, same) where status = 'waiting';
create index assistant_asks_user on assistant_asks (user_id, id desc);

-- What assistants were asked for and could not do. This is text from outside: people read it, and nothing acts on it.
create table assistant_reports (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  user_id bigint references users on delete set null,
  app text not null default '',
  wanted text not null,
  missing text not null default '',
  got_around boolean not null default false,
  done boolean not null default false
);
