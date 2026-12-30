-- Every cashier has a PIN of their own for the counter that others share, so nobody works there under a colleague's name. Managers see it in Settings and pass it on.
alter table cashiers add column pin text, add column pin_tries int not null default 0, add column pin_tried_at timestamptz,
  -- Wrong numbers typed at a link that is for one phone number.
  add column link_tries int not null default 0;
update cashiers set pin = (1000 + floor(random() * 9000))::int::text where closed_at is null;
create index cashiers_phone on cashiers (phone) where phone is not null and closed_at is null;
-- Who took over at a shared counter with their PIN, and when. It ends by itself after half a day.
alter table desk_devices add column person_id bigint references cashiers on delete set null, add column person_at timestamptz;
