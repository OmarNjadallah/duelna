-- A practice venue of somebody who opened the demo link. It belongs to them alone, is on no list, and goes after this moment with everything in it.
alter table venues add column demo_until timestamptz;
create index venues_demo on venues (demo_until) where demo_until is not null;
-- How often we wrote to a venue that never heard of us. Two is the most.
alter table outreach add column hellos smallint not null default 0;
-- The record of a practice venue goes with it, because people type names there and were told it is deleted. Every other venue's record stays as final as it was.
create or replace function history_is_final() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' and exists (select 1 from venues v where v.id = old.venue_id and v.is_sample and v.demo_until <= now()) then return old; end if;
  -- Only forgetting a deleted person or booking is allowed.
  if tg_op = 'UPDATE' and (new.id, new.at, new.venue_id, new.via, new.action, new.data) is not distinct from (old.id, old.at, old.venue_id, old.via, old.action, old.data)
    and (new.user_id is null or new.user_id is not distinct from old.user_id) and (new.booking_id is null or new.booking_id is not distinct from old.booking_id) then return new; end if;
  raise exception 'The history cannot be changed';
end $$;
