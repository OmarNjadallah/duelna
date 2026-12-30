-- The people who try the site for us. Each one comments under their own name, and the admin reads a report.
create table testers (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  name text not null,
  -- What the browser holds, as a fingerprint, so that nobody can write under another name.
  key_hash text not null unique,
  role text not null check (role in ('venue','customer')),
  -- How each task went: {"accept": "done", "move": "stuck"}
  tasks jsonb not null default '{}',
  -- From 1, hard, to 5, easy.
  ease smallint check (ease between 1 and 5),
  stops text not null default '',
  ended_at timestamptz
);
-- A comment without a tester comes from whoever runs the site.
alter table feedback add column tester_id bigint references testers on delete cascade;
create index feedback_tester on feedback (tester_id) where tester_id is not null;
