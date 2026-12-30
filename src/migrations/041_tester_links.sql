-- On the test site a tester gets a link, and an account of their own that runs the sample venues.
alter table testers add column user_id bigint references users on delete set null;
-- Empty until they open their link and press Start.
alter table testers add column started_at timestamptz;
update testers set started_at = at;
