-- When this person proved the number is theirs, by signing in with a code sent to it.
-- Numbers typed on an invite stay empty here.
alter table users add column phone_checked_at timestamptz;
create index invites_user on invites (user_id) where used_at is null;
