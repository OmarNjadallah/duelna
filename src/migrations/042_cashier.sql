-- The cashier: who stands at a front desk, who has arrived, and who counted a drawer there.
-- Whoever is at the counter now, as they typed it. It is a name for History, not a sign-in.
alter table desk_devices add column person text not null default '';
-- When somebody at the counter saw the customer come in.
alter table bookings add column arrived_at timestamptz;
-- A count made at the front desk has no user, so it keeps the name of who made it.
alter table cash_counts add column counted_by text;
