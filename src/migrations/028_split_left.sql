-- One person can pay for several people of a split booking. How many shares one payment covers.
alter table payments add column people int not null default 1 check (people between 1 and 20);
-- The people who paid and those who still have to are counted together, and there is no reason for that to stop at 20.
alter table bookings drop constraint bookings_split_n_check, add constraint bookings_split_n_check check (split_n >= 2);
