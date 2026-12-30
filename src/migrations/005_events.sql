-- What people do in the app, so later versions can be guided by it. No free text, phone numbers or locations go in here.
create table events (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  -- Null for people who are not signed in. We do not try to tell them apart.
  user_id bigint references users on delete cascade,
  -- 'page', 'action', 'problem' or 'assistant'
  kind text not null check (kind in ('page','action','problem','assistant')),
  name text not null,
  props jsonb not null default '{}',
  -- Set once it has gone to an outside statistics service, if one is connected.
  sent_at timestamptz
);
create index events_at on events (at);
create index events_user on events (user_id, at);
create index events_unsent on events (id) where sent_at is null;
