-- What the customer wrote for the venue while booking, such as a birthday. The venue's own note stays apart, because customers never see that one.
alter table bookings add column customer_note text not null default '';
