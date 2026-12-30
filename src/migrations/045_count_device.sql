-- Which device made a count at the front desk, so that only its cashier can undo it there. A manager can undo any.
alter table cash_counts add column device_id bigint references desk_devices on delete set null;
