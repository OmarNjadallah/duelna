-- A venue that types somebody's number asks them first. Whoever said no is not asked again for that entry.
alter table cashiers add column declined_at timestamptz;
-- The last press of somebody who is signed in at a counter that others share. Empty everywhere else, where a sign-in doesn't end by itself.
alter table sessions add column used_at timestamptz;
