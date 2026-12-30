-- Customers book from a venue's link without an account.
alter table bookings
  -- Where the link was opened from, as far as the link says.
  add column channel text check (channel in ('link','whatsapp','instagram','google','website','qr')),
  -- Whoever holds this sees and cancels this one booking.
  add column guest_token text unique,
  add column guest_lang text,
  -- News the venue still has to pass on, because a guest gets no alerts.
  add column tell text check (tell in ('yes','no','off'));
create index bookings_guest_phone on bookings (customer_phone) where guest_token is not null;
-- Nobody has checked a guest's number, so the venue answers each one unless it says otherwise.
alter table venues add column guest_auto boolean not null default false;
alter table history drop constraint history_via_check;
alter table history add constraint history_via_check check (via in ('site','assistant','desk','system','guest'));
