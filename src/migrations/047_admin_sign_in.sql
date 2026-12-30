-- How whoever runs the site signs in: a password and an authenticator app, apart from everybody's ordinary sessions.

create table admin_keys (
  user_id bigint primary key references users on delete cascade,
  -- scrypt, with its own salt.
  password_hash text not null,
  app_secret text not null,
  -- The time step of the last code that was accepted. A code never works twice.
  last_step bigint not null default 0,
  set_at timestamptz not null default now()
);
-- Each works once, instead of the app's code and never instead of the password.
create table admin_recovery (
  user_id bigint not null references admin_keys on delete cascade,
  code_hash text not null,
  used_at timestamptz,
  primary key (user_id, code_hash)
);
create table admin_sessions (
  token_hash text primary key,
  user_id bigint not null references admin_keys on delete cascade,
  created_at timestamptz not null default now(),
  seen_at timestamptz not null default now()
);
create index admin_sessions_of on admin_sessions (user_id);
-- Browsers that signed in as admin before. Their wrong tries are counted on their own, so nobody else can shut the admin out.
create table admin_browsers (
  token_hash text primary key,
  user_id bigint not null references users on delete cascade,
  created_at timestamptz not null default now()
);
create index admin_browsers_of on admin_browsers (user_id);
-- Opens the one page that sets a new password and app.
create table admin_links (
  token_hash text primary key,
  user_id bigint not null references users on delete cascade,
  app_secret text not null,
  expires_at timestamptz not null
);
create index admin_links_of on admin_links (user_id);

-- What happened with the sign-in. Lines are added, and old ones forgotten, but never changed.
create table admin_log (
  id bigint generated always as identity primary key,
  user_id bigint not null,
  at timestamptz not null default now(),
  what text not null check (what in ('link','set','in','in_recovery','wrong','out','out_all'))
);
create index admin_log_of on admin_log (user_id, id desc);
create function admin_log_stays() returns trigger language plpgsql as $$ begin
  if tg_op = 'DELETE' and old.at < now() - interval '300 days' then return old; end if;
  raise exception 'The list of admin sign-ins cannot be changed';
end $$;
create trigger admin_log_stays before update or delete on admin_log for each row execute function admin_log_stays();

-- Whoever stops being an admin loses the way in at the same moment, wherever that happens. It never comes back with the rights.
create function admin_rights_gone() returns trigger language plpgsql as $$ begin
  delete from admin_keys where user_id = new.id;
  delete from admin_links where user_id = new.id;
  delete from admin_browsers where user_id = new.id;
  return null;
end $$;
create trigger admin_rights_gone after update of is_admin on users for each row when (old.is_admin and not new.is_admin) execute function admin_rights_gone();
