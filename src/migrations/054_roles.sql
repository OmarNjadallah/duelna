-- One person, several roles. A cashier who opened their link while signed in finds the front desk in their account from then on.
alter table cashiers add column user_id bigint references users on delete set null;
create index cashiers_user on cashiers (user_id) where user_id is not null and closed_at is null;
-- A front desk opened from an account, not with a link. It answers only while that account is signed in in the same browser.
alter table desk_devices add column user_id bigint references users on delete cascade;
