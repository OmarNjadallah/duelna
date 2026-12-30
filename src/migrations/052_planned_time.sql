-- A game may start before its time. This is the time people had agreed on, and the one they keep seeing. Empty when it started on time.
alter table matches add column planned_at timestamptz;
