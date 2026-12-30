-- When each person agreed to the privacy notice, which version, and the language they read it in.
create table consents (
  user_id bigint not null references users on delete cascade,
  version text not null,
  lang text not null,
  agreed_at timestamptz not null default now(),
  primary key (user_id, version)
);
