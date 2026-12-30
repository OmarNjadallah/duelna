-- Customers can book a lesson themselves. A coach can teach some of the venue's sports only (empty means all), and can be left out of the booking page.
alter table coaches add column sports text[] not null default '{}', add column online boolean not null default true;
