-- A big pitch that is made of smaller ones. Booking the big one takes its parts, and booking a part takes the big one.
create table court_parts (
  whole_id bigint not null references courts on delete cascade,
  part_id bigint not null references courts on delete cascade,
  primary key (whole_id, part_id),
  check (whole_id <> part_id)
);
create index court_parts_part on court_parts (part_id);
-- Courts that cannot be used at the same time: a whole and its parts, and two wholes that share a part.
create view court_ties as
  select whole_id court_id, part_id other_id from court_parts
  union select part_id, whole_id from court_parts
  union select a.whole_id, b.whole_id from court_parts a join court_parts b on b.part_id=a.part_id and b.whole_id<>a.whole_id;

-- Like the rule for one court, this holds in the database whoever writes the booking. It answers with the same error.
create function booking_ties() returns trigger language plpgsql as $$
begin
  if new.status not in ('pending','confirmed','completed','no_show') then return new; end if;
  if tg_op = 'UPDATE' then
    if old.court_id = new.court_id and old.during = new.during and old.status in ('pending','confirmed','completed','no_show') then return new; end if;
  end if;
  if not exists (select 1 from court_ties where court_id=new.court_id) then return new; end if;
  -- Two people booking a half and the whole at once take turns.
  perform pg_advisory_xact_lock(20260014, (select venue_id::int from courts where id=new.court_id));
  if exists (select 1 from bookings b join court_ties t on t.other_id=b.court_id where t.court_id=new.court_id and b.during && new.during and b.status in ('pending','confirmed','completed','no_show')) then
    raise exception 'a court that shares this space is taken' using errcode = '23P01';
  end if;
  return new;
end $$;
create trigger booking_ties before insert or update on bookings for each row execute function booking_ties();
