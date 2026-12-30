-- One booking paid by several people, or in several ways. Every part is a payment of its own, as before,
-- so everything that adds up money stays the same. This only remembers the plan and what a payment was for.
alter table bookings
  -- How many people share the price. Empty when nobody asked to split it.
  add column split_n int check (split_n between 2 and 20);
alter table payments
  -- One person's share of a split booking.
  add column share boolean not null default false,
  -- The payment this one takes back. Each can be taken back once.
  add column undoes bigint unique references payments on delete cascade;
