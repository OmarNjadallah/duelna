-- The steps of "Get found on Google" that somebody at the venue ticked, so everybody who runs it sees the same.
alter table venues add column found_done text[] not null default '{}';
