-- A part of the price a customer sends beforehand. The venue records it; this app never holds money.
alter table venues
  add column deposit_percent int not null default 0 check (deposit_percent between 0 and 100),
  -- Where to send it, in the venue's own words, such as a CliQ name.
  add column pay_to text not null default '';
alter table bookings
  -- What this booking was asked for, so a later change of the rule does not touch it.
  add column deposit_minor int not null default 0 check (deposit_minor >= 0),
  -- When the venue last opened a reminder for this customer.
  add column reminded_at timestamptz;
