-- Each venue's own logo. Small, and only ever a checked PNG, JPEG or WebP.
create table venue_logos (
  venue_id bigint primary key references venues on delete cascade,
  type text not null check (type in ('image/png','image/jpeg','image/webp')),
  bytes bytea not null check (octet_length(bytes) <= 307200),
  updated timestamptz not null default now()
);
-- Instagram, Facebook and the website are there already. TikTok is a name like they are, the place on Google Maps a whole address.
alter table venues add column tiktok text, add column maps_url text;
-- Two more places where a booking link can stand.
alter table bookings drop constraint bookings_channel_check;
alter table bookings add constraint bookings_channel_check check (channel in ('link','whatsapp','instagram','google','website','qr','facebook','tiktok'));
