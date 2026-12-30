-- Booking news that goes out on WhatsApp by itself. One row for each booking and each side that hears about it.
create table messages (
  id bigint generated always as identity primary key,
  event text not null,
  dest text not null check (dest in ('customer','venue')),
  venue_id bigint not null references venues on delete cascade,
  booking_id bigint references bookings on delete set null,
  -- Courts booked in one go, and a weekly group that changes at once, make one message.
  bundle text not null,
  state text not null default 'queued' check (state in ('queued','sending','sent','delivered','read','failed','practice','joined','dropped')),
  -- Why it did not go out, or what WhatsApp answered.
  reason text not null default '',
  tries int not null default 0,
  -- Both are taken out after 30 days.
  phone text,
  body text not null default '',
  wamid text unique,
  -- The month it was counted in, so it can be taken off again when it never arrived.
  month text,
  send_after timestamptz not null,
  created_at timestamptz not null default now(),
  sent_at timestamptz
);
create index messages_queue on messages (send_after) where state in ('queued','sending');
create index messages_booking on messages (booking_id);
create index messages_phone on messages (phone, created_at) where phone is not null;
create index messages_venue on messages (venue_id, month) where month is not null;
-- The last word of whoever wrote back STOP or START, and when it was written: WhatsApp may bring an old one again.
-- Only a hash of the number, because a STOP outlives the account.
create table message_stops (phone_hash text primary key, stopped boolean not null, said_at timestamptz not null);
alter table venues
  -- The venue hears about requests, bookings and cancellations on WhatsApp. That is one of its managers: the chosen one, or the first.
  add column wa_on boolean not null default true,
  add column wa_user bigint references users on delete set null;
-- Both sides hear when a request ran out. What ran out before today is old news.
alter table bookings add column late_told boolean not null default false;
update bookings set late_told = true where status = 'expired';
create index bookings_late on bookings (id) where status = 'expired' and not late_told;
