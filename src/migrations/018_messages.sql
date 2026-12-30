-- When the venue opened the message that asks for the money, and the one that says it arrived.
alter table bookings add column pay_asked_at timestamptz, add column receipt_at timestamptz;
