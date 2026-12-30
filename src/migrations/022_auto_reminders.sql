-- A venue can have its customers reminded by itself, one or two hours before they play. It starts switched off.
alter table venues
  add column remind_auto boolean not null default false,
  add column remind_hours int not null default 2 check (remind_hours in (1, 2));
alter table bookings
  -- Set when it is time to remind this customer and only the venue can send the message.
  add column remind_due_at timestamptz,
  -- How the app reminded them by itself. Empty when a person did it.
  add column reminded_how text check (reminded_how in ('app','message','practice')),
  -- When the customer last heard the time of this booking, because it was accepted or moved. A reminder right after that says nothing new.
  add column told_at timestamptz;
create index bookings_to_remind on bookings (lower(during)) where kind = 'booking' and status = 'confirmed' and reminded_at is null and remind_due_at is null;
